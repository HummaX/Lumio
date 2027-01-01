"""Admin Google Colab AI Account & GPU routes + Subtitle Generation & Transcript API."""

from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from backend.colab_ai_accounts import (
        check_colab_cli_status,
        complete_colab_oauth_session,
        delete_ai_account,
        list_ai_accounts_and_settings,
        refresh_ai_account,
        start_colab_oauth_session,
        update_ai_settings,
    )
    from backend.config import settings
    from backend.database import get_repository
    from backend.permissions import user_has_permission
    from backend.routes.media import _resolve_local_media_path
    from backend.subtitle_queue import (
        delete_subtitle_track,
        ensure_subtitle_track_on_disk,
        get_cu_usage_summary,
        get_subtitle_track_by_id,
        list_tracks_for_source,
        parse_subtitles_to_cues,
        purge_stale_subtitle_transfers,
        subtitle_queue_manager,
    )
except ImportError:  # pragma: no cover
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible  # type: ignore
    from colab_ai_accounts import (  # type: ignore
        check_colab_cli_status,
        complete_colab_oauth_session,
        delete_ai_account,
        list_ai_accounts_and_settings,
        refresh_ai_account,
        start_colab_oauth_session,
        update_ai_settings,
    )
    from config import settings  # type: ignore
    from database import get_repository  # type: ignore
    from permissions import user_has_permission  # type: ignore
    from routes.media import _resolve_local_media_path  # type: ignore
    from subtitle_queue import (  # type: ignore
        delete_subtitle_track,
        ensure_subtitle_track_on_disk,
        get_cu_usage_summary,
        get_subtitle_track_by_id,
        list_tracks_for_source,
        parse_subtitles_to_cues,
        purge_stale_subtitle_transfers,
        subtitle_queue_manager,
    )

admin_ai_router = APIRouter(prefix="/api/admin/ai-accounts", tags=["admin-ai"])
subtitles_router = APIRouter(prefix="/api/subtitles", tags=["subtitles"])


def _is_admin(user: Dict[str, Any], request: Request) -> bool:
    cfg = getattr(request.app.state, "settings", None) or settings
    return bool(user.get("role") == "admin" or user.get("username") == getattr(cfg, "ADMIN_USERNAME", "admin"))


def _require_admin(user: Dict[str, Any], request: Request) -> None:
    if not _is_admin(user, request):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required.")


def _assert_source_permission(user: Dict[str, Any], source_type: str) -> None:
    st = (source_type or "").strip().lower()
    if st == "drive" and not user_has_permission(user, "drive"):
        raise HTTPException(status_code=403, detail="Google Drive access required.")
    if st == "vault" and not user_has_permission(user, "vault"):
        raise HTTPException(status_code=403, detail="Private Vault access required.")
    if st == "local" and not user_has_permission(user, "library"):
        raise HTTPException(status_code=403, detail="Library access required.")
    if st not in ("drive", "vault", "local"):
        raise HTTPException(status_code=400, detail="Invalid source_type. Must be 'drive', 'vault', or 'local'.")


class OAuthCompleteRequest(BaseModel):
    session_id: str
    auth_code: str
    label: Optional[str] = ""


class UpdateAiSettingsRequest(BaseModel):
    gpu_preference: Optional[str] = None
    active_account_id: Optional[str] = None
    auto_fallback: Optional[bool] = None


class GenerateSubtitleRequest(BaseModel):
    source_type: str  # "drive" | "vault" | "local"
    source_id: str    # drive file_id or local/vault video_id
    account_id: Optional[str] = ""  # required for drive
    title: Optional[str] = ""
    language: str = "en"            # "en", "auto", or ISO code ("ja", "es", etc.)
    task: str = "transcribe"        # "transcribe" | "translate"
    engine: str = "auto"            # "auto" | "whisper" | "whisper-large-v3" | "whisperx"
    force: bool = False             # if False, return existing track when files exist on disk


def _track_files_exist(track: Dict[str, Any]) -> bool:
    return ensure_subtitle_track_on_disk(track)


# ====================================================================
# ADMIN GOOGLE COLAB AI ACCOUNTS & GPU SETTINGS
# ====================================================================


@admin_ai_router.get("/status")
async def get_colab_cli_readiness(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    st = await check_colab_cli_status()
    st["circuit_breaker"] = subtitle_queue_manager.get_circuit_breaker_status()
    return st


@admin_ai_router.post("/circuit-reset")
async def reset_colab_circuit_breaker(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    subtitle_queue_manager.reset_circuit_breaker()
    return {"reset": True, "circuit_breaker": subtitle_queue_manager.get_circuit_breaker_status()}


@admin_ai_router.post("/clear-stale-jobs")
async def clear_stale_colab_jobs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    broker = getattr(request.app.state, "transfer_broker", None)
    transfers = getattr(request.app.state, "transfers", None)
    purged = await purge_stale_subtitle_transfers(
        broker,
        transfers,
        keep_job_ids=subtitle_queue_manager.active_job_ids(),
    )
    return {"cleared": purged}


async def _enqueue_from_descriptor(
    request: Request,
    repo: Any,
    item: Dict[str, Any],
    fallback_username: str,
    *,
    skip_if_done: bool = True,
) -> tuple[str, Optional[Dict[str, Any]]]:
    """Resolve source media & enqueue a subtitle job from a usage-log or interrupted-batch entry."""
    app_settings = getattr(request.app.state, "settings", None) or settings
    st = str(item.get("source_type") or "local").strip().lower()
    if st not in ("drive", "vault", "local"):
        st = "local"
    source_id = str(item.get("source_id") or "").strip()
    title = str(item.get("video_title") or item.get("title") or "").strip()
    acct_id = str(item.get("drive_account_id") or item.get("account_id") or "").strip()
    owner = str(item.get("owner_username") or fallback_username or "admin").strip()
    local_path_str = ""

    if st in ("local", "vault"):
        video = await repo.get_by_id(source_id) if (repo is not None and source_id) else None
        # Back-compat lookup by exact title for older colab_usage_logs entries that predated source_id
        if video is None and repo is not None and title:
            try:
                try:
                    all_vids, _ = await repo.list_videos(skip=0, limit=2000, include_hidden=True)
                except TypeError:
                    all_vids, _ = await repo.list_videos(skip=0, limit=2000)
                clean_target = title.lower()
                for cand in all_vids:
                    if str(cand.get("title") or "").strip().lower() == clean_target:
                        video = cand
                        source_id = str(cand.get("video_id") or "")
                        break
            except Exception:
                pass
        if not video or not source_id:
            return "missing", None
        resolved = _resolve_local_media_path(video, app_settings)
        if not resolved or not resolved.is_file():
            return "missing", None
        local_path_str = str(resolved)
        title = str(video.get("title") or title or source_id)
        owner = str(video.get("owner_username") or owner)
        if video.get("is_hidden"):
            st = "vault"
    else:
        if not source_id:
            return "missing", None
        if not acct_id:
            acct_id = "primary"

    if skip_if_done:
        existing_tracks = await list_tracks_for_source(repo, source_type=st, source_id=source_id, is_admin=True)
        if any(_track_files_exist(t) for t in existing_tracks):
            return "already_done", None

    # Skip if already actively queued/running for the same video
    cur_jobs = subtitle_queue_manager.list_jobs_for_source(st, source_id, is_admin=True)
    if any(str(j.get("status") or "").upper() in ("QUEUED", "DOWNLOADING", "PROCESSING", "UPLOADING") for j in cur_jobs):
        return "already_queued", None

    job = await subtitle_queue_manager.enqueue_job(
        app=request.app,
        repo=repo,
        username=owner,
        source_type=st,
        source_id=source_id,
        account_id=acct_id,
        local_path=local_path_str,
        title=title or source_id,
        language="en",
        task="transcribe",
        engine="auto",
    )
    return "queued", job


@admin_ai_router.get("/interrupted-batch")
async def get_admin_interrupted_batch(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    items = subtitle_queue_manager.get_interrupted_batch()
    return {"count": len(items), "items": items}


@admin_ai_router.post("/interrupted-batch/resume")
async def resume_admin_interrupted_batch(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items = subtitle_queue_manager.get_interrupted_batch()
    if not items:
        return {"resumed": 0, "skipped_done": 0, "skipped_missing": 0}
    resumed = 0
    skipped_done = 0
    skipped_missing = 0
    try:
        for item in items:
            outcome, _ = await _enqueue_from_descriptor(
                request,
                repo,
                item,
                current_user["username"],
                skip_if_done=True,
            )
            if outcome == "queued":
                resumed += 1
            elif outcome in ("already_done", "already_queued"):
                skipped_done += 1
            else:
                skipped_missing += 1
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await subtitle_queue_manager.discard_interrupted_batch(repo)
    await subtitle_queue_manager._persist_pending_queue(repo)
    return {"resumed": resumed, "skipped_done": skipped_done, "skipped_missing": skipped_missing}


@admin_ai_router.post("/interrupted-batch/discard")
async def discard_admin_interrupted_batch(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    discarded = await subtitle_queue_manager.discard_interrupted_batch(repo)
    return {"discarded": discarded}


@admin_ai_router.post("/usage/retry-failed")
async def retry_all_failed_ai_jobs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    summary = await get_cu_usage_summary(repo, status_filter="failed", page=1, limit=100)
    failed_runs = summary.get("recent_runs") or []
    queued = 0
    skipped_done = 0
    skipped_missing = 0
    seen_keys: set[tuple[str, str]] = set()
    try:
        for run in failed_runs:
            key = (
                str(run.get("source_type") or "local").lower(),
                str(run.get("source_id") or run.get("video_title") or run.get("job_id") or "").lower(),
            )
            if key in seen_keys:
                continue
            seen_keys.add(key)
            outcome, _ = await _enqueue_from_descriptor(
                request,
                repo,
                run,
                current_user["username"],
                skip_if_done=True,
            )
            if outcome == "queued":
                queued += 1
                if queued >= 50:
                    break
            elif outcome in ("already_done", "already_queued"):
                skipped_done += 1
            else:
                skipped_missing += 1
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "queued": queued,
        "skipped_done": skipped_done,
        "skipped_missing": skipped_missing,
    }


@admin_ai_router.post("/usage/{job_id}/retry")
async def retry_single_ai_job(
    job_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    summary = await get_cu_usage_summary(repo, status_filter="all", page=1, limit=100)
    target = next((r for r in (summary.get("recent_runs") or []) if str(r.get("job_id") or "") == job_id), None)
    if target is None:
        col = getattr(repo, "colab_usage_col", None) if repo is not None else None
        if col is not None:
            try:
                target = await col.find_one({"job_id": job_id}, {"_id": 0})
            except Exception:
                target = None
    if not target:
        raise HTTPException(status_code=404, detail="Colab run record not found.")
    try:
        outcome, job = await _enqueue_from_descriptor(
            request,
            repo,
            target,
            current_user["username"],
            skip_if_done=False,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if outcome == "missing":
        raise HTTPException(status_code=404, detail="Source video is no longer available on disk or Drive.")
    if outcome == "already_queued":
        return {"status": "already_queued", "job": None}
    return {"status": "queued", "job": job}


@admin_ai_router.get("")
async def get_admin_ai_accounts(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await list_ai_accounts_and_settings(repo)


@admin_ai_router.get("/usage")
async def get_admin_ai_usage(
    request: Request,
    status_filter: str = Query("all", alias="status"),
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=100),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await get_cu_usage_summary(
        repo,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


@admin_ai_router.post("/oauth/start")
async def start_admin_ai_oauth(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    try:
        return await start_colab_oauth_session()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.post("/oauth/complete")
async def complete_admin_ai_oauth(
    payload: OAuthCompleteRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        account = await complete_colab_oauth_session(
            repo,
            payload.session_id,
            payload.auth_code,
            label=payload.label or "",
        )
        return {"account": account}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.post("/{account_id}/refresh")
async def refresh_admin_ai_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        account = await refresh_ai_account(repo, account_id)
        return {"account": account}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.patch("/settings")
async def patch_admin_ai_settings(
    payload: UpdateAiSettingsRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        return await update_ai_settings(
            repo,
            gpu_preference=payload.gpu_preference,
            active_account_id=payload.active_account_id,
            auto_fallback=payload.auto_fallback,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.delete("/{account_id}")
async def remove_admin_ai_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        return await delete_ai_account(
            repo,
            account_id,
            active_job_account_ids=subtitle_queue_manager.active_account_ids(),
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


# ====================================================================
# SUBTITLE GENERATION & INTERACTIVE TRANSCRIPT ENDPOINTS
# ====================================================================


def _attach_signed_track_urls(track: Dict[str, Any], username: str) -> Dict[str, Any]:
    tid = str(track["track_id"])
    sig = create_signed_media_params(tid, username, scope="media", ttl_seconds=7200)
    qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
    copy = {k: v for k, v in track.items() if k not in ("srt_path", "vtt_path", "srt_content", "vtt_content")}
    copy["vtt_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=vtt&{qs}"
    copy["srt_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=srt&{qs}"
    copy["json_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=json&{qs}"
    return copy


@subtitles_router.post("/generate")
async def generate_subtitles_job(
    payload: GenerateSubtitleRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue a GPU subtitle generation job for a Drive, Vault, or Local video."""
    st = (payload.source_type or "").strip().lower()
    _assert_source_permission(current_user, st)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    app_settings = getattr(request.app.state, "settings", None) or settings
    username = current_user["username"]
    is_admin = _is_admin(current_user, request)

    local_path = ""
    title = (payload.title or "").strip()
    clean_source_id = (payload.source_id or "").strip()
    if not clean_source_id:
        raise HTTPException(status_code=400, detail="source_id is required.")

    if st in ("local", "vault"):
        video = await repo.get_by_id(clean_source_id)
        if not video:
            raise HTTPException(status_code=404, detail="Video not found.")
        owner = str(video.get("owner_username") or "").strip()
        if not is_admin and (not owner or owner != username):
            raise HTTPException(status_code=404, detail="Video not found.")
        if video.get("is_hidden") and not user_has_permission(current_user, "vault"):
            raise HTTPException(status_code=403, detail="Private Vault access required.")
        st = "vault" if video.get("is_hidden") else "local"
        resolved = _resolve_local_media_path(video, app_settings)
        if resolved is None or not resolved.is_file():
            raise HTTPException(status_code=400, detail="Video file is not downloaded locally on the server.")
        local_path = str(resolved)
        title = title or str(video.get("title") or payload.source_id)
    else:
        title = title or payload.source_id

    # Strictly English-only deep-analysis transcription
    req_lang = "en"
    req_task = "transcribe"
    clean_source_id = payload.source_id.strip()

    # If an active job is already running for this exact video, return it instead of stacking duplicates
    cur_jobs = subtitle_queue_manager.list_jobs_for_source(
        st,
        clean_source_id,
        owner_username=username,
        is_admin=is_admin,
    )
    active_existing = next(
        (j for j in cur_jobs if str(j.get("status") or "").upper() in ("QUEUED", "DOWNLOADING", "PROCESSING", "UPLOADING")),
        None,
    )
    if active_existing is not None:
        return {"status": "queued", "already_exists": False, "job": active_existing}

    # Skip re-generation if a matching subtitle track already exists on disk (unless force=True)
    if not payload.force:
        existing_tracks = await list_tracks_for_source(
            repo,
            source_type=st,
            source_id=clean_source_id,
            owner_username=username,
            is_admin=is_admin,
        )
        for tr in existing_tracks:
            tr_task = str(tr.get("task") or "transcribe").strip().lower()
            tr_lang = str(tr.get("language") or "en").strip().lower()
            same_target = (tr_task == req_task) and (
                tr_lang == req_lang or req_lang == "auto" or (req_task == "translate" and tr_lang == "en")
            )
            if not same_target:
                continue
            if not _track_files_exist(tr):
                # Missing on disk -> remove stale index entry so we cleanly regenerate
                await delete_subtitle_track(repo, str(tr.get("track_id") or ""))
                continue
            return {
                "status": "already_exists",
                "already_exists": True,
                "track": _attach_signed_track_urls(tr, username),
                "job": None,
            }

    try:
        job = await subtitle_queue_manager.enqueue_job(
            app=request.app,
            repo=repo,
            username=username,
            source_type=st,
            source_id=clean_source_id,
            account_id=(payload.account_id or "primary").strip(),
            local_path=local_path,
            title=title,
            language=req_lang,
            task=req_task,
            engine=payload.engine,
        )
        return {"status": "queued", "already_exists": False, "job": job}
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@subtitles_router.get("/{track_id}/content")
async def get_subtitle_track_content(
    track_id: str,
    request: Request,
    format: str = Query("vtt"),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Any:
    """Serve subtitle content as WebVTT (.vtt), SubRip (.srt), or JSON cues [{start_ms, end_ms, text}]."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    track = await get_subtitle_track_by_id(repo, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Subtitle track not found.")

    _assert_source_permission(current_user, str(track.get("source_type") or "local"))
    track_owner = str(track.get("owner_username") or "").strip()
    if not _is_admin(current_user, request) and (not track_owner or track_owner != current_user["username"]):
        raise HTTPException(status_code=404, detail="Subtitle track not found.")

    ensure_subtitle_track_on_disk(track)
    fmt = (format or "vtt").strip().lower()
    vtt_p = Path(track.get("vtt_path") or "")
    srt_p = Path(track.get("srt_path") or "")

    if fmt == "json":
        src_p = vtt_p if vtt_p.is_file() else srt_p
        if not src_p.is_file():
            raise HTTPException(status_code=404, detail="Subtitle file missing on server.")
        cues = parse_subtitles_to_cues(src_p.read_text(encoding="utf-8", errors="replace"))
        return {
            "track_id": track_id,
            "language": track.get("language"),
            "task": track.get("task"),
            "gpu_tier": track.get("gpu_tier"),
            "engine": track.get("engine"),
            "cues": cues,
        }

    if fmt == "srt":
        if not srt_p.is_file():
            raise HTTPException(status_code=404, detail="SRT file missing on server.")
        return Response(
            content=srt_p.read_bytes(),
            media_type="application/x-subrip; charset=utf-8",
            headers={"Cache-Control": "private, max-age=3600"},
        )

    if not vtt_p.is_file():
        raise HTTPException(status_code=404, detail="VTT file missing on server.")
    return Response(
        content=vtt_p.read_bytes(),
        media_type="text/vtt; charset=utf-8",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@subtitles_router.get("/{source_type}/{source_id:path}")
async def list_subtitles_for_video(
    source_type: str,
    source_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List saved subtitle tracks & any active generation job for a Drive, Vault, or Local video."""
    st = (source_type or "").strip().lower()
    _assert_source_permission(current_user, st)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_admin = _is_admin(current_user, request)

    tracks = await list_tracks_for_source(
        repo,
        source_type=st,
        source_id=source_id.strip(),
        owner_username=username,
        is_admin=is_admin,
    )
    # Only surface tracks whose subtitle files still exist on disk
    valid_tracks = [t for t in tracks if _track_files_exist(t)]
    signed_tracks = [_attach_signed_track_urls(t, username) for t in valid_tracks]
    jobs = subtitle_queue_manager.list_jobs_for_source(
        st,
        source_id.strip(),
        owner_username=username,
        is_admin=is_admin,
    )
    active_job = next(
        (j for j in jobs if str(j.get("status") or "").upper() in ("QUEUED", "DOWNLOADING", "PROCESSING", "UPLOADING")),
        None,
    )
    return {"tracks": signed_tracks, "active_job": active_job}


@subtitles_router.delete("/{track_id}")
async def remove_subtitle_track(
    track_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    track = await get_subtitle_track_by_id(repo, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Subtitle track not found.")
    _assert_source_permission(current_user, str(track.get("source_type") or "local"))
    track_owner = str(track.get("owner_username") or "").strip()
    if not _is_admin(current_user, request) and (not track_owner or track_owner != current_user["username"]):
        raise HTTPException(status_code=404, detail="Subtitle track not found.")
    deleted = await delete_subtitle_track(repo, track_id)
    return {"deleted": deleted, "track_id": track_id}


@subtitles_router.post("/jobs/{job_id}/cancel")
async def cancel_subtitle_job(
    job_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    is_admin = _is_admin(current_user, request)
    try:
        job = subtitle_queue_manager.cancel_job(
            request.app,
            job_id,
            current_user["username"],
            is_admin=is_admin,
        )
        return {"cancelled": True, "job": job}
    except KeyError as exc:
        # Also allow dismissing orphaned stale `sub-*` entries left in Redis from before a restart
        broker = getattr(request.app.state, "transfer_broker", None)
        transfers = getattr(request.app.state, "transfers", None)
        stale = await broker.get_transfer(job_id) if broker is not None else None
        if stale is None and isinstance(transfers, dict):
            stale = transfers.get(job_id)
        if stale is not None and (is_admin or stale.get("owner_username") == current_user["username"]):
            if isinstance(transfers, dict):
                transfers.pop(job_id, None)
            if broker is not None and hasattr(broker, "delete_transfer"):
                await broker.delete_transfer(job_id)
            return {"cancelled": True, "job": None, "evicted_stale": True}
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
