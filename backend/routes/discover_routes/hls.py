"""RAM-backed fMP4 HLS playback start, seek, stop, playlist, and segment endpoints."""

import asyncio
from datetime import datetime, timezone
import re
from typing import Any, Dict, List, Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, Response as PlainResponse
import httpx

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from backend.database import get_repository
    from backend.hls_manager import validate_hls_filename, validate_infohash, validate_session_id
    from backend.metadata import validate_video_id
except ImportError:
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from database import get_repository
    from hls_manager import validate_hls_filename, validate_infohash, validate_session_id
    from metadata import validate_video_id

from .helpers import (
    _assert_hls_session_owner,
    _get_hls_manager,
    _get_settings,
    _get_transfers,
)
from .schemas import HLSSeekRequest

router = APIRouter()
_HLS_SEG_LINE_RE = re.compile(r"^(seg_\d{4,6}\.m4s)$")


@router.post("/api/hls/{session_id}/seek")
async def seek_hls_stream(
    session_id: str,
    request: Request,
    start: Optional[float] = Query(None, ge=0.0),
    payload: Optional[HLSSeekRequest] = Body(None),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Kill active FFmpeg, wipe RAM folder, and restart HLS output from -ss <start>."""
    target_sec = start if start is not None else (payload.start if payload is not None else 0.0)
    app_settings = _get_settings(request)
    mgr = _get_hls_manager(request)
    existing_sess = mgr.sessions.get(validate_session_id(session_id))
    await _assert_hls_session_owner(existing_sess, _user, app_settings)
    session = await mgr.seek_session(session_id, max(0.0, float(target_sec)))
    ttl = max(int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900) or 900), 3600)
    sig_params = create_signed_media_params(
        session.session_id,
        str(_user.get("username") or getattr(app_settings, "ADMIN_USERNAME", "admin")),
        scope="hls",
        ttl_seconds=ttl,
    )
    qs = urlencode(sig_params)
    return {
        "session_id": session.session_id,
        "playlist_url": f"/api/hls/{session.session_id}/playlist.m3u8?{qs}",
        "stream_offset_sec": session.stream_offset_sec,
        "duration_seconds": session.duration_seconds,
    }


@router.api_route("/api/hls/{session_id}/stop", methods=["POST"])
@router.delete("/api/hls/{session_id}")
async def stop_hls_stream(
    session_id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Stop an active HLS FFmpeg process and delete its RAM segment folder."""
    clean_sid = validate_session_id(session_id)
    mgr = _get_hls_manager(request)
    await _assert_hls_session_owner(mgr.sessions.get(clean_sid), _user, _get_settings(request))
    stopped = await mgr.stop_session(clean_sid)
    transfers = _get_transfers(request)
    for entry in transfers.values():
        if entry.get("source") in {"DISCOVER_VPN", "STREMIO_VPN"} and entry.get("session_id") == clean_sid:
            pct = float(entry.get("percentage") or 0.0)
            entry.update({
                "status": "LOCAL_READY" if pct >= 99.9 else "STOPPED",
                "stage": "Buffered in cache" if pct >= 99.9 else "Playback stopped",
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
    return {"stopped": stopped, "session_id": clean_sid}


@router.get("/api/hls/{session_id}/playlist.m3u8")
async def get_hls_playlist(
    session_id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve live HLS playlist.m3u8 from tmpfs RAM storage."""
    mgr = _get_hls_manager(request)
    session = mgr.touch_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="HLS session not found.")
    await _assert_hls_session_owner(session, _user, _get_settings(request))

    playlist_path = session.session_dir / "playlist.m3u8"
    if not playlist_path.is_file():
        raise HTTPException(status_code=404, detail="HLS playlist is initializing.")

    content = await asyncio.to_thread(playlist_path.read_text, encoding="utf-8")
    sig = request.query_params.get("sig")
    exp = request.query_params.get("exp")
    u = request.query_params.get("u")
    if sig and exp and u:
        signed_qs = urlencode({"u": u, "exp": exp, "sig": sig})
        rewritten: List[str] = []
        for raw_line in content.splitlines():
            stripped = raw_line.strip()
            if 'URI="init.mp4"' in raw_line:
                rewritten.append(raw_line.replace('URI="init.mp4"', f'URI="init.mp4?{signed_qs}"'))
            elif _HLS_SEG_LINE_RE.match(stripped):
                rewritten.append(f"{stripped}?{signed_qs}")
            else:
                rewritten.append(raw_line)
        trailing = "\n" if content.endswith("\n") else ""
        content = "\n".join(rewritten) + trailing

    return PlainResponse(
        content=content,
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "no-cache, no-store"},
    )


@router.get("/api/hls/{session_id}/{filename}")
async def get_hls_segment(
    session_id: str,
    filename: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve init.mp4 or 5-second seg_XXXX.m4s HLS segments directly from RAM."""
    clean_file = validate_hls_filename(filename)
    mgr = _get_hls_manager(request)
    session = mgr.touch_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="HLS session not found.")
    await _assert_hls_session_owner(session, _user, _get_settings(request))

    target = (session.session_dir / clean_file).resolve()
    try:
        target.relative_to(session.session_dir.resolve())
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="Invalid HLS asset path") from exc

    if not target.is_file():
        raise HTTPException(status_code=404, detail="HLS segment not found.")

    media_type = "video/mp4" if clean_file == "init.mp4" else "video/iso.segment"
    return FileResponse(
        target,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=60"},
    )
