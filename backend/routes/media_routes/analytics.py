"""Playback telemetry ingestion and Admin playback analytics routes."""

import os
from pathlib import Path
from typing import Any, Dict, Set, Tuple

from fastapi import APIRouter, Depends, Query, Request

try:
    from backend.analytics import playback_analytics
    from backend.auth import get_current_user, require_admin
    from backend.database import get_repository
except ImportError:
    from analytics import playback_analytics  # type: ignore
    from auth import get_current_user, require_admin
    from database import get_repository

from .helpers import _get_settings, _get_transfers
from .schemas import PlaybackTelemetryRequest

router = APIRouter()


async def _collect_admin_usernames(repo: Any, app_settings: Any) -> Set[str]:
    admins: Set[str] = {str(getattr(app_settings, "ADMIN_USERNAME", "admin") or "admin").strip().lower()}
    if repo is not None and hasattr(repo, "list_users"):
        try:
            for u in await repo.list_users():
                if str(u.get("role") or "").strip().lower() == "admin" and u.get("username"):
                    admins.add(str(u["username"]).strip().lower())
        except Exception:
            pass
    return admins


@router.post("/telemetry/playback")
async def record_playback_telemetry(
    payload: PlaybackTelemetryRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Record client playback startup latency, rebuffer count, or errors into MongoDB (skips admin)."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    if not getattr(app_settings, "DISABLE_AUTH", False):
        uname = str(current_user.get("username") or "").strip().lower()
        admin_name = str(getattr(app_settings, "ADMIN_USERNAME", "admin") or "admin").strip().lower()
        if str(current_user.get("role") or "").strip().lower() == "admin" or uname == admin_name:
            return {"recorded": False, "skipped": "admin"}
    event = await playback_analytics.record_event_persistent(
        repo,
        username=str(current_user.get("username") or "user"),
        video_id=payload.video_id,
        startup_ms=payload.startup_ms,
        rebuffer_count=payload.rebuffer_count,
        error_message=payload.error_message,
        quality=payload.quality,
        platform=payload.platform,
    )
    return {"recorded": True, "event": event}


async def _fetch_go_streamer_live_stats() -> Tuple[int, float]:
    """Query go-streamer /healthz via the shared helper in routes/health.py."""
    try:
        from backend.routes.health import fetch_go_streamer_health
    except ImportError:
        from routes.health import fetch_go_streamer_health  # type: ignore

    info = await fetch_go_streamer_health()
    return int(info.get("active_streams") or 0), max(0.0, float(info.get("bandwidth_mbs") or 0.0))


@router.get("/my-quota")
async def get_my_storage_quota(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return the authenticated user's personal storage quota usage and zero-cost shared cache stats."""
    from .cache_helpers import compute_user_storage_quotas

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = str(current_user.get("username") or "admin")
    rows = await compute_user_storage_quotas(repo, app_settings, username=username)
    return rows[0]


@router.get("/admin/analytics")
async def admin_playback_analytics(
    request: Request,
    days: int = Query(7, ge=0, le=90),
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return persisted playback health metrics, platform breakdown, daily trends, and storage quotas."""
    from .cache_helpers import compute_user_storage_quotas

    hls_mgr = getattr(request.app.state, "hls_manager", None)
    active_hls = len(getattr(hls_mgr, "sessions", {}) or {})
    go_active, go_bw_mbs = await _fetch_go_streamer_live_stats()
    py_active, py_bw_mbs = playback_analytics.live_stream_stats()
    total_active_streams = active_hls + go_active + py_active
    live_stream_bw_mbs = round(go_bw_mbs + py_bw_mbs, 2)
    broker = getattr(request.app.state, "transfer_broker", None)
    transfers: Dict[str, Dict[str, Any]] = {}
    if broker is not None and hasattr(broker, "list_transfers"):
        try:
            for item in await broker.list_transfers(None, True, include_hidden=True):
                if item.get("source") == "SUBTITLE_AI":
                    continue
                tid = str(item.get("video_id") or item.get("id") or "")
                if tid:
                    transfers[tid] = item
        except Exception:
            transfers = _get_transfers(request)
    else:
        transfers = _get_transfers(request)

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    if not getattr(app_settings, "DISABLE_AUTH", False):
        admin_names = await _collect_admin_usernames(repo, app_settings)
        await playback_analytics.purge_admin_events(repo, admin_names)
    summary = await playback_analytics.summary_persistent(
        repo,
        days=days,
        active_hls_streams=total_active_streams,
        transfers=transfers,
        extra_bandwidth_mbs=live_stream_bw_mbs,
    )
    user_storage = await compute_user_storage_quotas(repo, app_settings)
    return {**summary, "user_storage": user_storage}


@router.delete("/admin/analytics")
async def reset_admin_playback_analytics(
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Clear all historical playback telemetry events from MongoDB and memory."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    deleted_count = await playback_analytics.clear_events_persistent(repo)
    return {"cleared": True, "deleted_count": deleted_count}
