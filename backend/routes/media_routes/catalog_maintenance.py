"""Catalog disk reconciliation and new-server auto-reset helpers."""

import asyncio
from datetime import datetime
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Set
import uuid

try:
    from backend.routes.client_sessions import (
        clear_all_continue_watching,
        prune_all_stale_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from routes.client_sessions import (  # type: ignore
        clear_all_continue_watching,
        prune_all_stale_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import MEDIA_EXTENSIONS, _resolve_local_media_path

logger = logging.getLogger("driveconnector.media")

SERVER_INSTANCE_FILE = ".server_instance_id"
SERVER_INSTANCE_SETTING_KEY = "server_instance_fingerprint"
VAULT_RESTORE_SETTING_KEY = "vault_drive_restore_state"
_LOCAL_RESTORE_SEMAPHORE = asyncio.Semaphore(2)


async def reconcile_catalog_with_disk(
    repo: Any,
    app_settings: Any,
    active_transfers: Optional[Dict[str, Any]] = None,
) -> Dict[str, int]:
    """Prune orphan non-Drive records missing on disk and downgrade missing Drive cache entries."""
    if repo is None:
        return {"pruned_orphans": 0, "downgraded_cloud": 0}

    active_statuses = {"DOWNLOADING", "PROCESSING", "UPLOADING", "QUEUED", "PAUSED"}
    active_ids: Set[str] = set()
    if isinstance(active_transfers, dict):
        for t in active_transfers.values():
            if not isinstance(t, dict):
                continue
            if str(t.get("status") or "").upper() in active_statuses:
                vid = str(t.get("video_id") or "").strip()
                if vid:
                    active_ids.add(vid)

    all_items: List[Dict[str, Any]] = []
    skip_idx = 0
    while True:
        try:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
        except TypeError:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
        if not page_items:
            break
        all_items.extend(page_items)
        skip_idx += len(page_items)
        if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
            break

    pruned_orphans = 0
    downgraded_cloud = 0
    removed_ids: Set[str] = set()

    for item in all_items:
        vid = str(item.get("video_id") or "").strip()
        if not vid or vid in active_ids:
            continue
        local_file = _resolve_local_media_path(item, app_settings)
        is_drive = bool(item.get("drive_file_id")) or str(item.get("source") or "").upper() == "GDRIVE"
        status_val = str(item.get("status") or "").upper()
        if is_drive:
            if local_file is None and (item.get("local_path") or status_val in {"LOCAL_READY", "READY"}):
                await repo.update_video(vid, {"status": "REMOTE_ONLY", "local_path": None})
                downgraded_cloud += 1
        else:
            has_declared_path = bool(str(item.get("local_path") or "").strip())
            if status_val in {"FAILED", "CANCELLED"} or (
                has_declared_path
                and local_file is None
                and status_val in {"LOCAL_READY", "READY", "DOWNLOADING", "PROCESSING"}
            ):
                if await repo.delete_video(vid):
                    pruned_orphans += 1
                    removed_ids.add(vid)

    if removed_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, removed_ids)
        except Exception as exc:
            logger.debug("Continue Watching cleanup after reconcile skipped: %s", exc)

    try:
        pruned_cw = await prune_all_stale_continue_watching(repo, app_settings)
        if pruned_cw:
            logger.info("Startup Continue Watching cleanup removed %d stale entries", pruned_cw)
    except Exception as exc:
        logger.debug("Stale Continue Watching sweep skipped: %s", exc)

    if pruned_orphans > 0 or downgraded_cloud > 0:
        invalidate_storage_cache()

    return {"pruned_orphans": pruned_orphans, "downgraded_cloud": downgraded_cloud}


async def auto_reset_catalog_on_new_server(
    repo: Any,
    app_settings: Any,
    transfers: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Auto-reset the media catalog when a database moves to a new server, keeping users & Drive data."""
    if repo is None:
        return {"status": "unavailable", "reset": False, "deleted_videos": 0, "cleared_continue_watching": 0}

    storage_dir = Path(app_settings.storage_dir)
    marker_path = storage_dir / SERVER_INSTANCE_FILE

    def _read_or_create_marker() -> str:
        storage_dir.mkdir(parents=True, exist_ok=True)
        if marker_path.is_file():
            existing_id = marker_path.read_text(encoding="utf-8").strip()
            if existing_id:
                return existing_id
        new_id = uuid.uuid4().hex
        tmp_path = storage_dir / f"{SERVER_INSTANCE_FILE}.tmp"
        tmp_path.write_text(new_id, encoding="utf-8")
        os.replace(str(tmp_path), str(marker_path))
        return new_id

    local_id = await asyncio.to_thread(_read_or_create_marker)
    stored = await repo.get_setting(SERVER_INSTANCE_SETTING_KEY)
    prev_id = str(stored.get("instance_id") or "").strip() if isinstance(stored, dict) else ""

    if not prev_id:
        await repo.save_setting(
            SERVER_INSTANCE_SETTING_KEY,
            {
                "instance_id": local_id,
                "storage_dir": str(storage_dir.resolve()),
                "registered_at": datetime.utcnow().isoformat(),
            },
        )
        return {
            "status": "registered",
            "reset": False,
            "instance_id": local_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    if prev_id == local_id:
        return {
            "status": "unchanged",
            "reset": False,
            "instance_id": local_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    # Safety guard: refuse destructive catalog wipe unless explicitly opted in via ALLOW_AUTO_CATALOG_RESET=true
    if not getattr(app_settings, "ALLOW_AUTO_CATALOG_RESET", False):
        logger.warning(
            "Server instance ID changed (%s -> %s) but ALLOW_AUTO_CATALOG_RESET is false; preserving catalog.",
            prev_id[:8],
            local_id[:8],
        )
        return {
            "status": "mismatch_preserved",
            "reset": False,
            "instance_id": local_id,
            "previous_instance_id": prev_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    deleted_videos = 0
    if hasattr(repo, "videos_col") and repo.videos_col is not None:
        res = await repo.videos_col.delete_many({})
        deleted_videos = int(getattr(res, "deleted_count", 0) or 0)
    else:
        all_ids: List[str] = []
        skip_idx = 0
        while True:
            try:
                page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
            except TypeError:
                page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
            if not page_items:
                break
            for it in page_items:
                vid = str(it.get("video_id") or "").strip()
                if vid:
                    all_ids.append(vid)
            skip_idx += len(page_items)
            if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
                break
        for vid in all_ids:
            if await repo.delete_video(vid):
                deleted_videos += 1

    cw_cleared = await clear_all_continue_watching(repo)
    if transfers is not None:
        transfers.clear()
    invalidate_storage_cache()

    await repo.save_setting(
        SERVER_INSTANCE_SETTING_KEY,
        {
            "instance_id": local_id,
            "previous_instance_id": prev_id,
            "storage_dir": str(storage_dir.resolve()),
            "registered_at": str(stored.get("registered_at") or datetime.utcnow().isoformat())
            if isinstance(stored, dict)
            else datetime.utcnow().isoformat(),
            "migrated_at": datetime.utcnow().isoformat(),
            "last_reset_deleted_videos": deleted_videos,
        },
    )
    return {
        "status": "migrated_reset",
        "reset": True,
        "previous_instance_id": prev_id,
        "instance_id": local_id,
        "deleted_videos": deleted_videos,
        "cleared_continue_watching": cw_cleared,
    }


def _read_local_server_instance_id(app_settings: Any) -> str:
    try:
        marker_path = Path(app_settings.storage_dir) / SERVER_INSTANCE_FILE
        if marker_path.is_file():
            return marker_path.read_text(encoding="utf-8").strip()
    except Exception:
        pass
    return ""


async def restore_vault_drive_videos_on_server_change(
    repo: Any,
    app_settings: Any,
    broker: Optional[Any] = None,
    transfers: Optional[Dict[str, Any]] = None,
    *,
    server_changed: bool = False,
    instance_id: str = "",
    previous_instance_id: str = "",
    owner_filter: Optional[str] = None,
    drive_provider_override: Optional[Any] = None,
) -> Dict[str, Any]:
    """Automatically pull Vault videos backed up to Google Drive back onto disk when moving to a new server."""
    if repo is None:
        return {"queued": 0, "skipped_no_drive": 0, "skipped_disk_full": 0, "pending": False}

    cur_instance = str(instance_id or "").strip() or _read_local_server_instance_id(app_settings)
    restore_doc = await repo.get_setting(VAULT_RESTORE_SETTING_KEY) or {}
    pending_instance = str(restore_doc.get("pending_instance_id") or "").strip() if isinstance(restore_doc, dict) else ""

    should_run = bool(server_changed or (cur_instance and pending_instance == cur_instance))
    if not should_run:
        return {"queued": 0, "skipped_no_drive": 0, "skipped_disk_full": 0, "pending": False}

    if server_changed and cur_instance and pending_instance != cur_instance:
        await repo.save_setting(
            VAULT_RESTORE_SETTING_KEY,
            {
                "pending_instance_id": cur_instance,
                "previous_instance_id": previous_instance_id or restore_doc.get("previous_instance_id") or "",
                "started_at": datetime.utcnow().isoformat(),
            },
        )

    try:
        from backend.transfer_jobs import build_cloud_provider, run_download_drive_job
    except ImportError:
        from transfer_jobs import build_cloud_provider, run_download_drive_job  # type: ignore

    all_items: List[Dict[str, Any]] = []
    skip_idx = 0
    while True:
        try:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
        except TypeError:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
        if not page_items:
            break
        all_items.extend(page_items)
        skip_idx += len(page_items)
        if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
            break

    active_statuses = {"DOWNLOADING", "PROCESSING", "UPLOADING", "QUEUED"}
    active_ids: Set[str] = set()
    if isinstance(transfers, dict):
        for t in transfers.values():
            if isinstance(t, dict) and str(t.get("status") or "").upper() in active_statuses:
                tid = str(t.get("video_id") or "").strip()
                if tid:
                    active_ids.add(tid)

    candidates: List[Dict[str, Any]] = []
    norm_owner_filter = str(owner_filter or "").strip().lower()
    for item in all_items:
        if not item.get("is_hidden"):
            continue
        drive_fid = str(item.get("drive_file_id") or "").strip()
        if not drive_fid:
            continue
        vid = str(item.get("video_id") or "").strip()
        if not vid or vid in active_ids:
            continue
        owner_u = str(item.get("owner_username") or getattr(app_settings, "ADMIN_USERNAME", "admin")).strip()
        if norm_owner_filter and owner_u.lower() != norm_owner_filter:
            continue
        if _resolve_local_media_path(item, app_settings) is not None:
            continue
        candidates.append(item)

    if not candidates:
        if not norm_owner_filter:
            await _mark_vault_restore_complete(repo, app_settings, cur_instance, previous_instance_id)
        return {"queued": 0, "skipped_no_drive": 0, "skipped_disk_full": 0, "pending": False}

    provider_available_cache: Dict[tuple[str, str, str], bool] = {}

    async def _owner_has_drive(owner_u: str, acct_id: str, acct_email: str) -> bool:
        if drive_provider_override is not None:
            return True
        ck = (owner_u.lower(), acct_id, acct_email.lower())
        if ck in provider_available_cache:
            return provider_available_cache[ck]
        prov = None
        try:
            prov = await build_cloud_provider(
                app_settings,
                owner_u,
                repo=repo,
                account_id=acct_id or None,
                account_email=acct_email or None,
            )
            ok = prov is not None
        except Exception:
            ok = False
        finally:
            if prov is not None and hasattr(prov, "close"):
                try:
                    await prov.close()
                except Exception:
                    pass
        provider_available_cache[ck] = ok
        return ok

    queued = 0
    skipped_no_drive = 0
    skipped_disk_full = 0
    app_settings.videos_dir.mkdir(parents=True, exist_ok=True)
    use_redis = bool(broker is not None and getattr(broker, "use_redis", False) and hasattr(broker, "enqueue_job"))

    for item in candidates:
        vid = str(item["video_id"])
        owner_u = str(item.get("owner_username") or getattr(app_settings, "ADMIN_USERNAME", "admin")).strip()
        drive_fid = str(item["drive_file_id"]).strip()
        acct_id = str(item.get("drive_account_id") or "").strip()
        acct_email = str(item.get("drive_account_email") or "").strip()
        file_size = max(0, int(item.get("file_size_bytes") or 0))

        if not await _owner_has_drive(owner_u, acct_id, acct_email):
            skipped_no_drive += 1
            continue

        if hasattr(app_settings, "has_sufficient_ssd_reserve") and not app_settings.has_sufficient_ssd_reserve(file_size):
            skipped_disk_full += 1
            continue

        raw_title = str(item.get("title") or vid)
        ext = Path(raw_title).suffix.lower()
        if ext not in MEDIA_EXTENSIONS:
            ext = ".mp4"
        dest_path = app_settings.videos_dir / f"{vid}{ext}"

        job_payload: Dict[str, Any] = {
            "video_id": vid,
            "owner_username": owner_u,
            "title": raw_title,
            "drive_file_id": drive_fid,
            "drive_account_id": acct_id or None,
            "drive_account_email": acct_email or None,
            "dest_path": str(dest_path),
            "file_size_bytes": file_size,
            "is_hidden": True,
            "stage": "Restoring Vault video from Google Drive...",
        }

        await repo.update_video(vid, {"status": "DOWNLOADING"})
        t_entry = {
            "video_id": vid,
            "owner_username": owner_u,
            "title": raw_title,
            "source": "GDRIVE",
            "is_hidden": True,
            "status": "DOWNLOADING",
            "stage": "Queued Vault restore from Google Drive...",
            "downloaded_bytes": 0,
            "total_bytes": file_size,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "eta_seconds": 0,
            "percentage": 0.0,
            "error": None,
            "updated_at": datetime.utcnow().isoformat(),
        }
        if isinstance(transfers, dict):
            transfers[vid] = t_entry
        if broker is not None and hasattr(broker, "set_transfer"):
            try:
                await broker.set_transfer(vid, t_entry)
            except Exception:
                pass

        if use_redis and drive_provider_override is None:
            await broker.enqueue_job("download_drive", job_payload)
        else:
            async def _run_bounded(pl: Dict[str, Any] = job_payload) -> None:
                async with _LOCAL_RESTORE_SEMAPHORE:
                    try:
                        await run_download_drive_job(
                            repo,
                            app_settings,
                            broker,
                            pl,
                            provider_override=drive_provider_override,
                        )
                    except Exception as dl_exc:
                        logger.warning("Vault Drive restore failed for %s: %s", pl["video_id"], dl_exc)

            asyncio.create_task(_run_bounded())
        queued += 1

    still_pending = skipped_no_drive > 0 or bool(norm_owner_filter and queued == 0 and skipped_no_drive > 0)
    if not still_pending and not norm_owner_filter:
        await _mark_vault_restore_complete(repo, app_settings, cur_instance, previous_instance_id)
    elif norm_owner_filter and skipped_no_drive == 0:
        # Check if any other owners still have missing Vault Drive videos before clearing pending flag
        remaining = [
            it for it in all_items
            if it.get("is_hidden")
            and str(it.get("drive_file_id") or "").strip()
            and str(it.get("owner_username") or "").strip().lower() != norm_owner_filter
            and _resolve_local_media_path(it, app_settings) is None
        ]
        if not remaining:
            await _mark_vault_restore_complete(repo, app_settings, cur_instance, previous_instance_id)

    if queued:
        logger.info(
            "Server-change Vault restore queued %d Drive-backed Vault video(s) (skipped_no_drive=%d, skipped_disk_full=%d)",
            queued,
            skipped_no_drive,
            skipped_disk_full,
        )
    return {
        "queued": queued,
        "skipped_no_drive": skipped_no_drive,
        "skipped_disk_full": skipped_disk_full,
        "pending": still_pending,
    }


async def _mark_vault_restore_complete(
    repo: Any,
    app_settings: Any,
    instance_id: str,
    previous_instance_id: str = "",
) -> None:
    try:
        await repo.save_setting(
            VAULT_RESTORE_SETTING_KEY,
            {
                "pending_instance_id": "",
                "completed_instance_id": instance_id,
                "completed_at": datetime.utcnow().isoformat(),
            },
        )
        if instance_id:
            prev_doc = await repo.get_setting(SERVER_INSTANCE_SETTING_KEY) or {}
            prev_registered = (
                str(prev_doc.get("registered_at") or datetime.utcnow().isoformat())
                if isinstance(prev_doc, dict)
                else datetime.utcnow().isoformat()
            )
            await repo.save_setting(
                SERVER_INSTANCE_SETTING_KEY,
                {
                    "instance_id": instance_id,
                    "previous_instance_id": previous_instance_id
                    or (str(prev_doc.get("instance_id") or "") if isinstance(prev_doc, dict) else ""),
                    "storage_dir": str(Path(app_settings.storage_dir).resolve()),
                    "registered_at": prev_registered,
                    "migrated_at": datetime.utcnow().isoformat(),
                },
            )
    except Exception as exc:
        logger.debug("Vault restore completion state save skipped: %s", exc)
