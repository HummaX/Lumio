"""Media listing, folder summaries, bulk actions, and Drive local cache clearing."""

import math
import re
import time
from typing import Any, Dict, List, Optional, Set
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request

try:
    from backend.auth import create_signed_media_params, get_current_user
    from backend.database import get_repository
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.permissions import user_has_permission
    from backend.routes.client_sessions import remove_videos_from_all_continue_watching
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from auth import create_signed_media_params, get_current_user
    from database import get_repository
    from metadata import validate_storage_path, validate_video_id
    from permissions import user_has_permission
    from routes.client_sessions import remove_videos_from_all_continue_watching  # type: ignore
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import _cleanup_video_disk_artifacts
from .helpers import _assert_can_write, _get_settings, _is_admin_user, _video_belongs_to_user
from .schemas import BulkActionRequest

router = APIRouter()

# Short per-user throttle so automatic live Drive checks on list_media stay instant (<20s cache),
# while manual refresh (`verify_drive=true`) always checks Google Drive live immediately.
_DRIVE_LIVE_CHECK_TS: Dict[str, float] = {}
_DRIVE_LIVE_CHECK_TTL = 20.0


async def _reconcile_live_drive_links(
    request: Request,
    repo: Any,
    items: List[Dict[str, Any]],
    username: str,
    *,
    scope: str = "main",
    force: bool = False,
) -> None:
    """Verify local items marked as GDRIVE against Google Drive LIVE and clear any deleted/trashed links."""
    if not items or not username or repo is None:
        return
    candidates = [
        it
        for it in items
        if str(it.get("status") or "").upper() in ("LOCAL_READY", "READY")
        and (str(it.get("source") or "").upper() == "GDRIVE" or bool(it.get("drive_file_id")))
    ]
    if not candidates:
        return

    now = time.monotonic()
    throttle_key = f"{username}:{scope}"
    last_ts = _DRIVE_LIVE_CHECK_TS.get(throttle_key, 0.0)
    if not force and (now - last_ts) < _DRIVE_LIVE_CHECK_TTL:
        return
    if len(_DRIVE_LIVE_CHECK_TS) > 500:
        _DRIVE_LIVE_CHECK_TS.clear()
    _DRIVE_LIVE_CHECK_TS[throttle_key] = now

    # Fix any corrupted local items marked GDRIVE with no drive_file_id
    with_id: List[Dict[str, Any]] = []
    for it in candidates:
        fid = str(it.get("drive_file_id") or "").strip()
        if not fid:
            it["source"] = "LOCAL"
            it["drive_file_id"] = None
            it["drive_account_id"] = None
            it["drive_account_email"] = None
            try:
                await repo.update_video(
                    it["video_id"],
                    {"source": "LOCAL", "drive_file_id": None, "drive_account_id": None, "drive_account_email": None},
                )
            except Exception:
                pass
        else:
            with_id.append(it)
    if not with_id:
        return

    try:
        from .helpers import _get_cloud_provider
        try:
            from backend.drive_manager import check_drive_files_alive_batch
            from backend import drive_accounts as _da
        except ImportError:
            from drive_manager import check_drive_files_alive_batch  # type: ignore
            import drive_accounts as _da  # type: ignore
    except Exception:
        return

    # Group by drive_account_id so multi-account setups verify against the right Google Drive account
    by_acct: Dict[str, List[Dict[str, Any]]] = {}
    for it in with_id[:40]:
        aid = str(it.get("drive_account_id") or "").strip()
        by_acct.setdefault(aid, []).append(it)

    for acct_id, group in by_acct.items():
        provider = None
        close_provider = False
        try:
            if acct_id and acct_id != "primary":
                acct = await _da.get_drive_account(repo, username, acct_id)
                provider = _da.build_provider_for_account(acct)
                close_provider = provider is not None
            else:
                provider = await _get_cloud_provider(request, username=username)
            if provider is None:
                continue
            fids = [str(it.get("drive_file_id") or "").strip() for it in group]
            statuses = await check_drive_files_alive_batch(provider, fids, max_concurrency=6, timeout_seconds=4.0)
            for it in group:
                fid = str(it.get("drive_file_id") or "").strip()
                if statuses.get(fid) is False:
                    it["source"] = "LOCAL"
                    it["drive_file_id"] = None
                    it["drive_account_id"] = None
                    it["drive_account_email"] = None
                    try:
                        await repo.update_video(
                            it["video_id"],
                            {
                                "source": "LOCAL",
                                "drive_file_id": None,
                                "drive_account_id": None,
                                "drive_account_email": None,
                            },
                        )
                    except Exception:
                        pass
        except Exception:
            pass
        finally:
            if close_provider and provider is not None and hasattr(provider, "close"):
                try:
                    await provider.close()
                except Exception:
                    pass


def sign_item_poster_url(item: Dict[str, Any], username: str) -> Dict[str, Any]:
    """Ensure local /metadata/{id}/poster.jpg URLs carry a signed query so Web/Mobile <img> tags never 401."""
    vid = str(item.get("video_id") or "").strip()
    if not vid or not username:
        return item
    raw_poster = str(item.get("poster_url") or "").strip()
    st = str(item.get("status") or "").upper()
    # Auto-assign on-demand poster endpoint for ready local videos that don't yet have poster_url stored
    if not raw_poster and (item.get("local_path") or st in ("LOCAL_READY", "READY")):
        raw_poster = f"/metadata/{vid}/poster.jpg"
    if raw_poster.startswith("/metadata/") and "sig=" not in raw_poster:
        sig = create_signed_media_params(vid, username, scope="media", ttl_seconds=3600)
        qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
        sep = "&" if "?" in raw_poster else "?"
        out = dict(item)
        out["poster_url"] = f"{raw_poster}{sep}{qs}"
        return out
    return item


async def list_media(
    request: Request,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=500),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    owner: Optional[str] = Query(None),
    include_hidden: bool = Query(False),
    only_hidden: bool = Query(False),
    exclude_source: Optional[str] = Query(None),
    verify_drive: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List cataloged media items for the current user (or all users for admins)."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    skip = (page - 1) * limit
    is_admin = _is_admin_user(current_user, app_settings)
    if is_admin:
        filter_owner = owner.strip() if owner and owner.strip() else None
        include_unowned = True
    else:
        filter_owner = current_user["username"]
        include_unowned = False
    can_vault = is_admin or user_has_permission(current_user, "vault")
    effective_include_hidden = bool(include_hidden and can_vault)
    effective_only_hidden = bool(only_hidden and can_vault)
    if only_hidden and not can_vault:
        return {"items": [], "page": page, "limit": limit, "total": 0, "total_pages": 1}
    try:
        items, total = await repo.list_videos(
            skip=skip,
            limit=limit,
            status=status,
            search=search,
            owner_username=filter_owner,
            include_unowned=include_unowned,
            include_hidden=effective_include_hidden,
            only_hidden=effective_only_hidden,
            exclude_source=exclude_source,
        )
    except TypeError:
        items, total = await repo.list_videos(
            skip=skip,
            limit=limit,
            status=status,
            search=search,
            owner_username=filter_owner,
            include_unowned=include_unowned,
            include_hidden=effective_include_hidden,
            only_hidden=effective_only_hidden,
        )
        if exclude_source:
            ex_src = exclude_source.strip().upper()
            items = [v for v in items if str(v.get("source") or "").upper() != ex_src]
            total = len(items)

    uname = str(current_user.get("username") or "")
    if items and (is_admin or user_has_permission(current_user, "drive")):
        try:
            await _reconcile_live_drive_links(
                request,
                repo,
                items,
                uname,
                scope="vault" if effective_only_hidden else "main",
                force=verify_drive,
            )
        except Exception:
            pass
    sub_ids: Set[str] = set()
    try:
        try:
            from backend.subtitle_queue import get_subtitled_source_ids
        except ImportError:
            from subtitle_queue import get_subtitled_source_ids  # type: ignore
        sub_ids = await get_subtitled_source_ids(
            repo,
            source_types=["vault"] if effective_only_hidden else (["local", "vault"] if effective_include_hidden else ["local"]),
            owner_username=uname,
            is_admin=is_admin,
        )
    except Exception:
        sub_ids = set()

    enriched: List[Dict[str, Any]] = []
    for it in items:
        signed = dict(sign_item_poster_url(it, uname))
        vid = str(signed.get("video_id") or "")
        signed["has_subtitles"] = bool(
            (vid and vid in sub_ids)
            or (isinstance(signed.get("subtitle_tracks"), list) and len(signed["subtitle_tracks"]) > 0)
        )
        enriched.append(signed)
    items = enriched
    total_pages = math.ceil(total / limit) if total > 0 else 1

    return {
        "items": items,
        "page": page,
        "limit": limit,
        "total": total,
        "total_pages": total_pages,
    }


@router.post("/bulk")
async def bulk_media_action(
    payload: BulkActionRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Apply a batch action (favorite, watched, delete, download) to selected videos."""
    from .cloud_download import download_cloud_media_to_local

    action = payload.action.strip().lower()
    allowed = {"delete", "favorite", "unfavorite", "watched", "unwatched", "download"}
    if action not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported bulk action: {action}")
    if action in {"delete", "download"}:
        from .helpers import _assert_can_write as _assert_bulk_write
        _assert_bulk_write(current_user)

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    processed = 0
    failed: List[str] = []
    deleted_ids: Set[str] = set()

    for raw_id in payload.video_ids:
        try:
            clean_id = validate_video_id(raw_id)
            item = await repo.get_by_id(clean_id)
            if not item or not _video_belongs_to_user(item, current_user, app_settings):
                failed.append(raw_id)
                continue
            if action == "delete":
                await repo.delete_video(clean_id)
                _cleanup_video_disk_artifacts(app_settings, clean_id)
                if item.get("local_path"):
                    from .cache_helpers import safe_unlink_local_path_if_unreferenced

                    await safe_unlink_local_path_if_unreferenced(
                        repo,
                        app_settings,
                        deleted_video_id=clean_id,
                        local_path=item.get("local_path"),
                    )
                deleted_ids.add(clean_id)
                processed += 1
            elif action in ("favorite", "unfavorite"):
                if await repo.update_video(clean_id, {"is_favorite": action == "favorite"}):
                    processed += 1
            elif action in ("watched", "unwatched"):
                if await repo.update_video(clean_id, {"watched": action == "watched"}):
                    processed += 1
            elif action == "download":
                await download_cloud_media_to_local(clean_id, request, current_user=current_user)
                processed += 1
        except Exception:
            failed.append(raw_id)

    if deleted_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, deleted_ids)
        except Exception:
            pass
        try:
            from backend.subtitle_queue import delete_tracks_for_source
            await delete_tracks_for_source(repo, deleted_ids)
        except Exception:
            pass
        invalidate_storage_cache()

    return {"action": action, "processed": processed, "failed": failed}


@router.post("/clear-cache")
async def clear_cloud_local_cache(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete locally cached video payloads for GDRIVE items belonging to current user."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    try:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
            include_hidden=True,
        )
    except TypeError:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
        )

    cleared_count = 0
    freed_bytes = 0
    from .cache_helpers import safe_unlink_local_path_if_unreferenced

    for item in items:
        if item.get("source") != "GDRIVE" or not item.get("local_path"):
            continue
        try:
            lp = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
            size_before = lp.stat().st_size if lp.is_file() else 0
            await repo.update_video(item["video_id"], {"status": "REMOTE_ONLY", "local_path": None})
            unlinked = await safe_unlink_local_path_if_unreferenced(
                repo,
                app_settings,
                deleted_video_id=item["video_id"],
                local_path=str(lp),
            )
            if unlinked:
                freed_bytes += size_before
            cleared_count += 1
        except Exception:
            pass

    if cleared_count > 0:
        invalidate_storage_cache()

    return {"cleared_count": cleared_count, "freed_bytes": freed_bytes}


@router.post("/vault/move-drive-to-vault", include_in_schema=False)
async def move_all_drive_videos_to_vault(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Move all currently public Google Drive videos into the Private Vault (is_hidden=True)."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    if not (is_admin or user_has_permission(current_user, "vault")):
        raise HTTPException(status_code=403, detail="Private Vault permission required.")
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
        include_hidden=False,
    )
    moved = 0
    try:
        from backend.subtitle_queue import migrate_tracks_source_type
    except ImportError:
        from subtitle_queue import migrate_tracks_source_type  # type: ignore
    for item in items:
        src = str(item.get("source") or "").upper()
        if src in ("GDRIVE", "DRIVE") or item.get("drive_file_id"):
            await repo.update_video(item["video_id"], {"is_hidden": True})
            try:
                await migrate_tracks_source_type(repo, str(item["video_id"]), "local", "vault")
            except Exception:
                pass
            moved += 1
    if moved > 0:
        invalidate_storage_cache()
    return {"moved_count": moved}
