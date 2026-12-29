"""Google Drive File Manager CRUD, sharing, batch ops, direct upload, accelerated streaming & telemetry."""

import asyncio
from datetime import datetime
import os
from pathlib import Path
import tempfile
from typing import Any, Dict, List, Optional
from urllib.parse import quote
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from backend.database import VideoModel, get_repository
    import backend.drive_accounts as drive_accounts
    from backend.drive_manager import (
        batch_drive_action,
        copy_drive_item,
        delete_drive_item,
        delete_drive_permission,
        empty_drive_trash,
        fetch_drive_thumbnail,
        get_drive_item_details,
        list_drive_permissions,
        move_drive_item,
        rename_drive_item,
        restore_drive_item,
        set_drive_link_sharing,
        star_drive_item,
    )
    from backend.drive_stream_cache import drive_stream_accelerator
    from backend.permissions import user_has_permission
    from backend.streaming import UnsatisfiableRange, get_media_mime_type, select_byte_range
    from backend.transfer_jobs import run_download_drive_job
except ImportError:  # pragma: no cover
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible  # type: ignore
    from database import VideoModel, get_repository  # type: ignore
    import drive_accounts  # type: ignore
    from drive_manager import (  # type: ignore
        batch_drive_action,
        copy_drive_item,
        delete_drive_item,
        delete_drive_permission,
        empty_drive_trash,
        fetch_drive_thumbnail,
        get_drive_item_details,
        list_drive_permissions,
        move_drive_item,
        rename_drive_item,
        restore_drive_item,
        set_drive_link_sharing,
        star_drive_item,
    )
    from drive_stream_cache import drive_stream_accelerator  # type: ignore
    from permissions import user_has_permission  # type: ignore
    from streaming import UnsatisfiableRange, get_media_mime_type, select_byte_range  # type: ignore
    from transfer_jobs import run_download_drive_job  # type: ignore

from .helpers import _dep, _get_settings

router = APIRouter()
media_router = APIRouter(prefix="/api/sync", tags=["sync-media"])


class RenameDriveItemRequest(BaseModel):
    name: str


class StarDriveItemRequest(BaseModel):
    starred: bool


class CopyDriveItemRequest(BaseModel):
    name: Optional[str] = None
    target_folder_id: Optional[str] = None


class MoveDriveItemRequest(BaseModel):
    target_folder_id: str = "root"
    source_folder_id: Optional[str] = None


class BatchDriveActionRequest(BaseModel):
    action: str
    file_ids: List[str]
    target_folder_id: Optional[str] = None
    source_folder_id: Optional[str] = None
    permanent: bool = False


class DriveLinkSharingRequest(BaseModel):
    enabled: bool
    role: str = "reader"


class ImportDriveFileRequest(BaseModel):
    is_hidden: bool = False
    folder_path: str = ""


async def _get_cached_account_provider(request: Request, username: str, account_id: str):
    """Return a reusable pooled GoogleDriveProvider for (username, account_id) to keep streaming fast."""
    cache = getattr(request.app.state, "drive_file_providers", None)
    if cache is None:
        cache = {}
        request.app.state.drive_file_providers = cache
    key = f"{username}:{account_id.strip() or 'primary'}"
    if key in cache:
        return cache[key]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    acct = await da_mod.get_drive_account(repo, username, account_id)
    provider = da_mod.build_provider_for_account(acct)
    if len(cache) > 24:
        oldest_key = next(iter(cache))
        old_p = cache.pop(oldest_key, None)
        if old_p is not None:
            asyncio.create_task(old_p.close())
    cache[key] = provider
    return provider


def _assert_drive_perm(user: Dict[str, Any]) -> None:
    if not user_has_permission(user, "drive"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Google Drive access required.")


def _drive_telemetry_key(username: str, account_id: str, file_id: str) -> str:
    return f"drive:{(username or '').strip()}:{account_id.strip() or 'primary'}:{file_id.strip()}"


@router.get("/accounts/{account_id}/files/{file_id}/details")
async def get_account_drive_file_details(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return rich Drive metadata for the inspector drawer / details bottom sheet."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        meta = await get_drive_item_details(provider, file_id)
        meta.pop("thumbnail_link", None)
        if meta.get("has_thumbnail"):
            sig = create_signed_media_params(file_id, current_user["username"], scope="media", ttl_seconds=3600)
            qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
            aid = quote(account_id, safe="")
            meta["thumbnail_url"] = f"/api/sync/accounts/{aid}/files/{quote(file_id, safe='')}/thumbnail?{qs}"
        meta["account_id"] = account_id
        return meta
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/accounts/{account_id}/files/{file_id}/rename")
async def rename_account_drive_file(
    account_id: str,
    file_id: str,
    payload: RenameDriveItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Rename a file or folder inside a connected Google Drive account."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        updated = await rename_drive_item(provider, file_id, payload.name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    drive_stream_accelerator.invalidate_file(file_id)
    try:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        existing = await repo.get_by_drive_id(file_id, owner_username=current_user["username"])
        if existing:
            await repo.update_video(existing["video_id"], {"title": Path(updated["name"]).stem or updated["name"]})
    except Exception:
        pass
    return updated


@router.patch("/accounts/{account_id}/files/{file_id}/star")
async def star_account_drive_file(
    account_id: str,
    file_id: str,
    payload: StarDriveItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Star or unstar a file or folder in Google Drive."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await star_drive_item(provider, file_id, payload.starred)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/files/{file_id}/copy")
async def copy_account_drive_file(
    account_id: str,
    file_id: str,
    request: Request,
    payload: Optional[CopyDriveItemRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Duplicate a file inside the same Google Drive account."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await copy_drive_item(
            provider,
            file_id,
            name=payload.name if payload else None,
            target_folder_id=payload.target_folder_id if payload else None,
        )
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/files/{file_id}/move")
async def move_account_drive_file(
    account_id: str,
    file_id: str,
    payload: MoveDriveItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Move a file or folder to another folder inside the same Google Drive account."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await move_drive_item(
            provider,
            file_id,
            target_folder_id=payload.target_folder_id or "root",
            source_folder_id=payload.source_folder_id,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/files/{file_id}/restore")
async def restore_account_drive_file(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Restore a file or folder from Google Drive Trash."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await restore_drive_item(provider, file_id)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


async def _collect_drive_descendant_ids(
    provider: Any,
    file_ids: List[str],
    *,
    max_depth: int = 2,
    max_items: int = 400,
) -> List[str]:
    """Expand any Drive folder IDs into their descendant file IDs before trashing/deleting."""
    all_ids: List[str] = list(dict.fromkeys(str(f or "").strip() for f in file_ids if str(f or "").strip()))
    seen = set(all_ids)
    try:
        try:
            from backend.drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request, _escape_drive_q
        except ImportError:
            from drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request, _escape_drive_q  # type: ignore
    except Exception:
        return all_ids

    frontier = list(all_ids)
    for _depth in range(max_depth):
        if not frontier or len(all_ids) >= max_items:
            break
        next_folders: List[str] = []
        for parent_id in frontier[:20]:
            try:
                resp = await _drive_api_request(
                    provider,
                    "GET",
                    f"{provider.DRIVE_API_BASE}/files",
                    params={
                        "q": f"'{_escape_drive_q(parent_id)}' in parents and trashed = false",
                        "fields": "files(id, mimeType)",
                        "pageSize": 200,
                        "supportsAllDrives": "true",
                        "includeItemsFromAllDrives": "true",
                    },
                )
                children = (resp.json() or {}).get("files") or []
                for ch in children:
                    cid = str(ch.get("id") or "").strip()
                    if not cid or cid in seen:
                        continue
                    seen.add(cid)
                    all_ids.append(cid)
                    if ch.get("mimeType") == DRIVE_FOLDER_MIME:
                        next_folders.append(cid)
                    if len(all_ids) >= max_items:
                        break
            except Exception:
                continue
        frontier = next_folders
    return all_ids


async def _detach_deleted_drive_files_from_catalog(
    repo: Any,
    username: str,
    file_ids: List[str],
) -> int:
    """Immediately sync ALL matching local Library/Vault records & stream cache when Drive backups are deleted."""
    clean_ids = list(dict.fromkeys(str(fid or "").strip() for fid in (file_ids or []) if str(fid or "").strip()))
    if not clean_ids:
        return 0
    for fid in clean_ids:
        drive_stream_accelerator.invalidate_file(fid)
    if repo is None:
        return 0

    clean_set = set(clean_ids)
    matched_docs: List[Dict[str, Any]] = []
    videos_col = getattr(repo, "videos_col", None)
    if videos_col is not None:
        try:
            cursor = videos_col.find({"drive_file_id": {"$in": clean_ids}}, {"_id": 0})
            matched_docs = [dict(d) for d in await cursor.to_list(length=500)]
        except Exception:
            matched_docs = []
    else:
        try:
            all_vids, _ = await repo.list_videos(skip=0, limit=50000, include_hidden=True, include_unowned=True)
            matched_docs = [dict(v) for v in all_vids if str(v.get("drive_file_id") or "").strip() in clean_set]
        except Exception:
            for fid in clean_ids:
                existing = await repo.get_by_drive_id(fid, owner_username=username) or await repo.get_by_drive_id(fid, owner_username=None)
                if existing:
                    matched_docs.append(existing)

    updated = 0
    deleted_remote_ids: set[str] = set()
    for doc in matched_docs:
        vid = str(doc.get("video_id") or "")
        if not vid:
            continue
        try:
            if str(doc.get("status") or "").upper() == "REMOTE_ONLY":
                await repo.delete_video(vid)
                deleted_remote_ids.add(vid)
            else:
                await repo.update_video(
                    vid,
                    {
                        "source": "LOCAL",
                        "drive_file_id": None,
                        "drive_account_id": None,
                        "drive_account_email": None,
                    },
                )
            updated += 1
        except Exception:
            pass

    if deleted_remote_ids:
        try:
            from backend.routes.client_sessions import remove_videos_from_all_continue_watching
            await remove_videos_from_all_continue_watching(repo, deleted_remote_ids)
        except Exception:
            pass

    sub_col = getattr(repo, "subtitle_tracks_col", None)
    if sub_col is not None:
        try:
            await sub_col.update_many(
                {"drive_vtt_file_id": {"$in": clean_ids}},
                {"$unset": {"drive_vtt_file_id": "", "drive_folder": ""}},
            )
        except Exception:
            pass
    return updated


@router.delete("/accounts/{account_id}/files/{file_id}")
async def delete_account_drive_file(
    account_id: str,
    file_id: str,
    request: Request,
    permanent: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Trash (or permanently delete) a file or folder inside a connected Google Drive account."""
    _assert_drive_perm(current_user)
    expanded_ids = [file_id]
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        try:
            expanded_ids = await _collect_drive_descendant_ids(provider, [file_id])
        except Exception:
            expanded_ids = [file_id]
        result = await delete_drive_item(provider, file_id, permanent=permanent)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        await _detach_deleted_drive_files_from_catalog(repo, current_user["username"], expanded_ids)
    except Exception:
        pass
    return result


@router.delete("/accounts/{account_id}/trash")
async def empty_account_drive_trash(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Permanently empty all trashed files for this Google Drive account."""
    _assert_drive_perm(current_user)
    trashed_ids: List[str] = []
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        try:
            try:
                from backend.drive_transfer import _drive_api_request
            except ImportError:
                from drive_transfer import _drive_api_request  # type: ignore
            t_resp = await _drive_api_request(
                provider,
                "GET",
                f"{provider.DRIVE_API_BASE}/files",
                params={"q": "trashed = true", "fields": "files(id)", "pageSize": 500},
            )
            trashed_ids = [str(f.get("id") or "") for f in ((t_resp.json() or {}).get("files") or []) if f.get("id")]
        except Exception:
            trashed_ids = []
        res = await empty_drive_trash(provider)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if trashed_ids:
        try:
            repo = getattr(request.app.state, "repository", None) or get_repository()
            await _detach_deleted_drive_files_from_catalog(repo, current_user["username"], trashed_ids)
        except Exception:
            pass
    return res


@router.post("/accounts/{account_id}/batch")
async def run_account_drive_batch_action(
    account_id: str,
    payload: BatchDriveActionRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Execute a concurrent batch action (star, unstar, trash, restore, delete, move, copy)."""
    _assert_drive_perm(current_user)
    is_destructive = str(payload.action or "").strip().lower() in ("trash", "delete")
    expanded_ids = list(payload.file_ids or [])
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        if is_destructive and expanded_ids:
            try:
                expanded_ids = await _collect_drive_descendant_ids(provider, expanded_ids)
            except Exception:
                pass
        res = await batch_drive_action(
            provider,
            payload.action,
            payload.file_ids,
            target_folder_id=payload.target_folder_id,
            source_folder_id=payload.source_folder_id,
            permanent=payload.permanent,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if is_destructive:
        try:
            repo = getattr(request.app.state, "repository", None) or get_repository()
            await _detach_deleted_drive_files_from_catalog(repo, current_user["username"], expanded_ids)
        except Exception:
            pass
    return res


@router.get("/accounts/{account_id}/files/{file_id}/sharing")
async def get_account_drive_file_sharing(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Inspect sharing link and permissions on a Google Drive item."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await list_drive_permissions(provider, file_id)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/files/{file_id}/sharing")
async def update_account_drive_file_sharing(
    account_id: str,
    file_id: str,
    payload: DriveLinkSharingRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Toggle or update 'Anyone with the link' sharing on a Google Drive item."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await set_drive_link_sharing(provider, file_id, enabled=payload.enabled, role=payload.role)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/accounts/{account_id}/files/{file_id}/sharing/{permission_id}")
async def remove_account_drive_file_permission(
    account_id: str,
    file_id: str,
    permission_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Revoke a specific sharing permission on a Google Drive item."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await delete_drive_permission(provider, file_id, permission_id)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/upload")
async def upload_file_direct_to_drive(
    account_id: str,
    request: Request,
    file: UploadFile = File(...),
    parent_id: str = Form("root"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload a file directly from the user's device into a specific Google Drive folder."""
    _assert_drive_perm(current_user)
    raw_name = Path(file.filename or "upload.bin").name
    clean_parent = (parent_id or "root").strip() or "root"
    folder_arg = None if clean_parent.lower() == "root" else clean_parent
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    app_settings = _get_settings(request)
    temp_root = app_settings.storage_dir / "temp"
    temp_root.mkdir(parents=True, exist_ok=True)
    max_upload_bytes = 25 * 1024 * 1024 * 1024  # 25 GB safety ceiling
    tmp_fd, tmp_name = tempfile.mkstemp(dir=str(temp_root), prefix="lumio_drive_up_", suffix=Path(raw_name).suffix)
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    try:
        written = 0
        fh = await asyncio.to_thread(open, tmp_path, "wb")
        try:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_upload_bytes:
                    raise HTTPException(status_code=413, detail="Upload exceeds maximum allowed size.")
                if written % (64 * 1024 * 1024) < len(chunk):
                    if not app_settings.has_sufficient_ssd_reserve():
                        raise HTTPException(status_code=507, detail="Insufficient temporary disk space on server.")
                await asyncio.to_thread(fh.write, chunk)
        finally:
            await asyncio.to_thread(fh.close)

        uploaded = await provider.upload_file(
            tmp_path,
            filename=raw_name,
            folder_id=folder_arg,
            mime_type=file.content_type or get_media_mime_type(raw_name),
        )
        return {
            "uploaded": True,
            "id": str(uploaded.get("id") or ""),
            "name": str(uploaded.get("name") or raw_name),
            "size": int(uploaded.get("size") or tmp_path.stat().st_size),
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Drive upload failed: {exc}") from exc
    finally:
        tmp_path.unlink(missing_ok=True)


@router.get("/accounts/{account_id}/files/{file_id}/signed-urls")
async def create_signed_drive_file_urls(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Issue short-lived signed stream, download, and thumbnail URLs for a Google Drive file."""
    _assert_drive_perm(current_user)
    app_settings = _get_settings(request)
    ttl = int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900))
    sig = create_signed_media_params(file_id, current_user["username"], scope="media", ttl_seconds=max(ttl, 3600))
    qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
    aid = quote(account_id, safe="")
    fid = quote(file_id, safe="")
    return {
        "file_id": file_id,
        "account_id": account_id,
        "stream_url": f"/api/sync/accounts/{aid}/files/{fid}/stream?{qs}",
        "download_url": f"/api/sync/accounts/{aid}/files/{fid}/stream?download=1&{qs}",
        "thumbnail_url": f"/api/sync/accounts/{aid}/files/{fid}/thumbnail?{qs}",
        "telemetry_url": f"/api/sync/accounts/{aid}/files/{fid}/telemetry",
    }


@router.post("/accounts/{account_id}/files/{file_id}/prewarm")
async def prewarm_drive_file_stream(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Warm head + EOF blocks of a Drive video in RAM so playback starts on frame 1."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        warmed = await drive_stream_accelerator.prewarm_cloud_file(
            provider,
            file_id,
            video_id=_drive_telemetry_key(current_user["username"], account_id, file_id),
        )
        return {"warmed_bytes": warmed, "ready": warmed > 0}
    except Exception:
        return {"warmed_bytes": 0, "ready": False}


@router.get("/accounts/{account_id}/files/{file_id}/telemetry")
async def get_drive_file_stream_telemetry(
    account_id: str,
    file_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return live RAM-cache & parallel fetch telemetry for an active Drive stream."""
    _assert_drive_perm(current_user)
    return drive_stream_accelerator.get_stream_status(_drive_telemetry_key(current_user["username"], account_id, file_id))


@router.post("/accounts/{account_id}/files/{file_id}/import-to-server")
async def import_drive_file_to_server(
    account_id: str,
    file_id: str,
    request: Request,
    payload: Optional[ImportDriveFileRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Import/download a Google Drive video onto VPS local storage so it appears in Library or Vault."""
    _assert_drive_perm(current_user)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_hidden = bool(payload.is_hidden) if payload else False
    if is_hidden and not user_has_permission(current_user, "vault"):
        raise HTTPException(status_code=403, detail="Private Vault access required.")

    try:
        provider = await _get_cached_account_provider(request, username, account_id)
        meta = await get_drive_item_details(provider, file_id)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if meta.get("is_folder"):
        raise HTTPException(status_code=400, detail="Select a video file to import to server.")
    if meta.get("is_workspace_doc"):
        raise HTTPException(status_code=400, detail="Google Docs/Sheets/Slides cannot be imported as media files.")

    from backend.routes.media_routes.file_helpers import MEDIA_EXTENSIONS
    from backend.routes.media_routes.helpers import (
        _ensure_ssd_reserve_available,
        _maybe_auto_evict_before_write,
    )

    raw_name = str(meta.get("name") or file_id)
    raw_ext = Path(raw_name).suffix.lower()
    mime_str = str(meta.get("mime_type") or "").lower()
    if raw_ext and raw_ext not in MEDIA_EXTENSIONS and not mime_str.startswith("video/"):
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{raw_ext}'. Only video files can be imported to server.",
        )
    ext = raw_ext if raw_ext in MEDIA_EXTENSIONS else ".mp4"
    file_size = max(0, int(meta.get("size") or 0))

    # Match existing record with the same (drive_file_id, owner, is_hidden) so Library and Vault never overwrite each other
    existing: Optional[Dict[str, Any]] = None
    all_drive_cand = await repo.get_by_drive_id(file_id, owner_username=username)
    if all_drive_cand is not None and bool(all_drive_cand.get("is_hidden", False)) == is_hidden:
        existing = all_drive_cand
    elif all_drive_cand is not None:
        # Check if user already has another record with matching visibility
        try:
            u_items, _ = await repo.list_videos(skip=0, limit=5000, owner_username=username, include_hidden=True)
            existing = next(
                (
                    v
                    for v in u_items
                    if str(v.get("drive_file_id") or "").strip() == file_id
                    and bool(v.get("is_hidden", False)) == is_hidden
                ),
                None,
            )
        except Exception:
            existing = None

    # Cross-user shared cache hit for public Drive imports (0 quota used)
    if not is_hidden and (existing is None or str(existing.get("status") or "").upper() not in {"LOCAL_READY", "READY"}):
        from backend.routes.media_routes.cache_helpers import clone_cached_video_for_user, find_public_cached_video

        cached_src = await find_public_cached_video(repo, drive_file_id=file_id, exclude_owner=username)
        if cached_src is not None:
            vid_id = str(existing["video_id"]) if existing else str(uuid.uuid4())
            title_str = str((existing or {}).get("title") or Path(raw_name).stem or raw_name)
            cloned = await clone_cached_video_for_user(
                repo,
                cached_src,
                new_video_id=vid_id,
                owner_username=username,
                title=title_str,
                folder_path=(payload.folder_path.strip() if payload and payload.folder_path else ""),
                source_override="LOCAL",
                is_hidden=False,
            )
            return {
                "status": "ready",
                "already_ready": True,
                "cached": True,
                "message": "Instantly added from server cache (0 quota used).",
                "video": cloned,
            }

    broker = getattr(request.app.state, "transfer_broker", None)
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    if broker is None:
        from backend.redis_queue import TransferJobBroker

        broker = TransferJobBroker(redis_url="", transfers_mirror=transfers)
        request.app.state.transfer_broker = broker

    # Resolve account email so Redis worker can match the exact Drive account cleanly
    account_email = ""
    try:
        da_mod = _dep("drive_accounts", drive_accounts)
        acct_info = await da_mod.get_drive_account(repo, username, account_id)
        account_email = str(
            (acct_info.get("drive_account") or {}).get("email") or acct_info.get("email") or ""
        ).strip()
    except Exception:
        account_email = ""

    if existing is not None:
        video_id = str(existing["video_id"])
        existing_lp = str(existing.get("local_path") or "").strip()
        if (
            str(existing.get("status") or "").upper() in {"LOCAL_READY", "READY"}
            and existing_lp
            and Path(existing_lp).is_file()
        ):
            return {
                "status": "ready",
                "already_ready": True,
                "message": "Already saved on server.",
                "video": existing,
            }
        # Guard against duplicate concurrent imports (check both local memory and Redis broker)
        existing_tr = transfers.get(video_id) or (await broker.get_transfer(video_id) if broker else None)
        if existing_tr and str(existing_tr.get("status") or "").upper() in {"DOWNLOADING", "PROCESSING"}:
            return {
                "status": "already_downloading",
                "already_queued": True,
                "message": "Import already in progress.",
                "video": existing,
            }
        await _maybe_auto_evict_before_write(repo, app_settings, incoming_bytes=file_size)
        _ensure_ssd_reserve_available(app_settings, incoming_bytes=file_size)

        dest_path = app_settings.videos_dir / f"{video_id}{ext}"
        title_str = str(existing.get("title") or Path(raw_name).stem or raw_name)
        updates: Dict[str, Any] = {
            "source": "GDRIVE",
            "status": "DOWNLOADING",
            "drive_account_id": account_id,
            "is_hidden": is_hidden,
            "file_size_bytes": file_size or int(existing.get("file_size_bytes") or 0),
        }
        if account_email:
            updates["drive_account_email"] = account_email
        if payload and payload.folder_path:
            updates["folder_path"] = payload.folder_path.strip()
        created = await repo.update_video(video_id, updates) or {**existing, **updates}
    else:
        await _maybe_auto_evict_before_write(repo, app_settings, incoming_bytes=file_size)
        _ensure_ssd_reserve_available(app_settings, incoming_bytes=file_size)

        video_id = str(uuid.uuid4())
        dest_path = app_settings.videos_dir / f"{video_id}{ext}"
        title_str = Path(raw_name).stem or raw_name
        doc = VideoModel(
            video_id=video_id,
            title=title_str,
            source="GDRIVE",
            drive_file_id=file_id,
            drive_account_id=account_id,
            drive_account_email=account_email or None,
            file_size_bytes=file_size,
            status="DOWNLOADING",
            owner_username=username,
            is_hidden=is_hidden,
            folder_path=(payload.folder_path.strip() if payload and payload.folder_path else ""),
        ).model_dump()
        created = await repo.create_video(doc)

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": username,
        "title": title_str,
        "source": "GDRIVE",
        "is_hidden": is_hidden,
        "status": "DOWNLOADING",
        "stage": "Importing from Google Drive",
        "downloaded_bytes": 0,
        "total_bytes": file_size,
        "percentage": 0.0,
        "updated_at": datetime.utcnow().isoformat(),
    }
    job_payload = {
        "video_id": video_id,
        "owner_username": username,
        "drive_file_id": file_id,
        "drive_account_id": account_id,
        "drive_account_email": account_email or None,
        "is_hidden": is_hidden,
        "dest_path": str(dest_path),
        "title": title_str,
        "file_size_bytes": file_size,
    }
    await broker.set_transfer(video_id, transfers[video_id])
    await broker.enqueue_job(
        "download_drive",
        job_payload,
        local_runner=lambda: run_download_drive_job(
            repo, app_settings, broker, job_payload, provider_override=provider
        ),
    )
    return {"status": "queued", "video": created}


@media_router.get("/accounts/{account_id}/files/{file_id}/stream")
@media_router.head("/accounts/{account_id}/files/{file_id}/stream")
async def stream_drive_file_direct(
    account_id: str,
    file_id: str,
    request: Request,
    download: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Directly stream any Google Drive file using DriveStreamAccelerator (4x prefetch + RAM LRU cache)."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        cached_meta = await drive_stream_accelerator.get_metadata_cached(provider, file_id)
        file_size = int(getattr(cached_meta, "size", 0) or 0)
        filename = str(getattr(cached_meta, "name", "") or f"{file_id}.mp4")
        mime_type = str(getattr(cached_meta, "mime_type", "") or "") or get_media_mime_type(filename)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if file_size <= 0:
        raise HTTPException(status_code=404, detail="File has no streamable content.")
    if mime_type == "application/octet-stream":
        mime_type = get_media_mime_type(filename)

    range_header = request.headers.get("range")
    start, end = 0, file_size - 1
    status_code = 200
    if range_header:
        try:
            parsed = select_byte_range(
                range_header,
                file_size,
                max_range=file_size if download else (24 * 1024 * 1024),
            )
        except UnsatisfiableRange:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})
        if parsed is not None:
            start, end = parsed
            status_code = 206

    content_len = (end - start) + 1
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(content_len),
        "Content-Type": mime_type,
        "Cache-Control": "private, max-age=600",
    }
    if status_code == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    if download:
        safe_ascii = "".join(c if 32 <= ord(c) < 127 and c not in '"\\' else "_" for c in filename)
        headers["Content-Disposition"] = f"attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{quote(filename, safe='')}"

    if request.method == "HEAD":
        return Response(status_code=status_code, headers=headers)

    telemetry_key = _drive_telemetry_key(current_user["username"], account_id, file_id)
    try:
        from backend.analytics import playback_analytics
    except ImportError:
        from analytics import playback_analytics  # type: ignore

    async def _iter_bytes():
        playback_analytics.record_stream_activity(f"drive:{telemetry_key}", 0)
        if download:
            async for chunk in provider.read_range(file_id, start, end, chunk_size=512 * 1024):
                playback_analytics.record_stream_activity(f"drive:{telemetry_key}", len(chunk))
                yield chunk
        else:
            async for chunk in drive_stream_accelerator.stream_range_fast(
                provider,
                file_id,
                start,
                end,
                file_size,
                video_id=telemetry_key,
            ):
                playback_analytics.record_stream_activity(f"drive:{telemetry_key}", len(chunk))
                yield chunk

    return StreamingResponse(_iter_bytes(), status_code=status_code, headers=headers, media_type=mime_type)


@media_router.get("/accounts/{account_id}/files/{file_id}/thumbnail")
async def get_drive_file_thumbnail(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Proxy a Google Drive file's thumbnail image with private browser/app caching."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        result = await fetch_drive_thumbnail(provider, file_id)
    except Exception:
        result = None
    if not result:
        raise HTTPException(status_code=404, detail="Thumbnail unavailable")
    content, ctype = result
    return Response(
        content=content,
        media_type=ctype,
        headers={"Cache-Control": "private, max-age=3600"},
    )
