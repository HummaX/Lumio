"""Build metadata and storage breakdown calculation helpers."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Any, Dict, Optional

_BUILD_META_CACHE: Optional[Dict[str, str]] = None
_STORAGE_CACHE: Dict[str, tuple[float, Dict[str, int]]] = {}
_STORAGE_CACHE_TTL = 15.0


def _get_build_metadata() -> Dict[str, str]:
    """Return cached repository version, short git commit, and last-updated timestamp."""
    global _BUILD_META_CACHE
    if _BUILD_META_CACHE is not None:
        return dict(_BUILD_META_CACHE)

    repo_root = Path(__file__).resolve().parents[2]
    git_commit = (os.getenv("APP_GIT_COMMIT") or "").strip()
    last_updated = (os.getenv("APP_LAST_UPDATED") or "").strip()

    if not git_commit or not last_updated:
        try:
            proc = subprocess.run(
                ["git", "log", "-1", "--format=%h|%cI"],
                cwd=str(repo_root),
                capture_output=True,
                text=True,
                timeout=2,
            )
            if proc.returncode == 0 and "|" in proc.stdout:
                raw_commit, raw_date = proc.stdout.strip().split("|", 1)
                if not git_commit and raw_commit.strip():
                    git_commit = raw_commit.strip()
                if not last_updated and raw_date.strip():
                    last_updated = raw_date.strip()
        except Exception:
            pass

    if not git_commit:
        git_commit = "main"
    if not last_updated:
        try:
            last_updated = datetime.fromtimestamp(Path(__file__).stat().st_mtime, tz=timezone.utc).isoformat()
        except Exception:
            last_updated = datetime.now(timezone.utc).isoformat()

    _BUILD_META_CACHE = {
        "version": "2.1.0",
        "git_commit": git_commit,
        "last_updated": last_updated,
        "repo_name": "HummaX/lumio",
        "repo_url": "https://github.com/HummaX/lumio",
    }
    return dict(_BUILD_META_CACHE)


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for entry in path.rglob("*"):
        if entry.is_file():
            try:
                total += entry.stat().st_size
            except OSError:
                pass
    return total


def invalidate_storage_cache() -> None:
    """Clear cached storage breakdown and per-user quota snapshots after catalog or disk mutations."""
    _STORAGE_CACHE.clear()
    try:
        from backend.routes.media_routes.cache_helpers import invalidate_quota_cache
    except ImportError:
        try:
            from routes.media_routes.cache_helpers import invalidate_quota_cache  # type: ignore
        except ImportError:
            invalidate_quota_cache = None  # type: ignore
    if invalidate_quota_cache is not None:
        invalidate_quota_cache()


STORAGE_AUTO_EVICT_SETTING_KEY = "storage_auto_evict_v1"
DEFAULT_AUTO_EVICT_THRESHOLD_PCT = 85


def _normalize_evict_policy(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    doc = dict(raw) if isinstance(raw, dict) else {}
    threshold = int(doc.get("threshold_pct") or DEFAULT_AUTO_EVICT_THRESHOLD_PCT)
    threshold = max(50, min(95, threshold))
    target_default = max(45, threshold - 5)
    target = int(doc.get("target_pct") or target_default)
    target = max(40, min(threshold - 2, target))
    return {
        "enabled": bool(doc.get("enabled", False)),
        "threshold_pct": threshold,
        "target_pct": target,
        "last_evicted_at": str(doc.get("last_evicted_at") or ""),
        "last_evicted_count": int(doc.get("last_evicted_count") or 0),
        "last_freed_bytes": int(doc.get("last_freed_bytes") or 0),
    }


async def get_storage_evict_policy(repo: Any) -> Dict[str, Any]:
    """Read the persisted auto-evict disk guard policy (disabled by default)."""
    if repo is not None and hasattr(repo, "get_setting"):
        try:
            raw = await repo.get_setting(STORAGE_AUTO_EVICT_SETTING_KEY)
            return _normalize_evict_policy(raw)
        except Exception:
            pass
    return _normalize_evict_policy(None)


async def save_storage_evict_policy(
    repo: Any,
    *,
    enabled: Optional[bool] = None,
    threshold_pct: Optional[int] = None,
    last_evicted_at: Optional[str] = None,
    last_evicted_count: Optional[int] = None,
    last_freed_bytes: Optional[int] = None,
) -> Dict[str, Any]:
    """Update and persist the auto-evict disk guard policy."""
    current = await get_storage_evict_policy(repo)
    if enabled is not None:
        current["enabled"] = bool(enabled)
    if threshold_pct is not None:
        clamped = max(50, min(95, int(threshold_pct)))
        current["threshold_pct"] = clamped
        current["target_pct"] = max(40, min(clamped - 2, clamped - 5))
    if last_evicted_at is not None:
        current["last_evicted_at"] = str(last_evicted_at)
    if last_evicted_count is not None:
        current["last_evicted_count"] = max(0, int(last_evicted_count))
    if last_freed_bytes is not None:
        current["last_freed_bytes"] = max(0, int(last_freed_bytes))
    normalized = _normalize_evict_policy(current)
    if repo is not None and hasattr(repo, "save_setting"):
        try:
            await repo.save_setting(STORAGE_AUTO_EVICT_SETTING_KEY, normalized)
        except Exception:
            pass
    return normalized


async def _list_evictable_drive_backed_videos(repo: Any) -> list[Dict[str, Any]]:
    """Return oldest-first non-Vault LOCAL_READY videos that have a verified Google Drive backup."""
    if repo is None:
        return []
    try:
        if hasattr(repo, "list_videos_projected"):
            items = await repo.list_videos_projected(
                ("video_id", "local_path", "status", "drive_file_id", "is_hidden", "last_watched_at", "updated_at", "created_at"),
                limit=5000,
                include_hidden=True,
            )
        else:
            try:
                items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
            except TypeError:
                items, _ = await repo.list_videos(skip=0, limit=5000)
    except Exception:
        return []

    # Build a refcount map of local_path -> list of referencing items so we never unlink a file
    # still referenced by a Vault item or a non-Drive-backed copy.
    by_path: Dict[str, list[Dict[str, Any]]] = {}
    for it in items:
        lp = str(it.get("local_path") or "").strip()
        if not lp:
            continue
        try:
            key = str(Path(lp).resolve())
        except Exception:
            key = lp
        by_path.setdefault(key, []).append(it)

    candidates: list[Dict[str, Any]] = []
    for it in items:
        if it.get("is_hidden"):
            continue
        if str(it.get("status") or "").upper() not in {"LOCAL_READY", "READY"}:
            continue
        if not str(it.get("drive_file_id") or "").strip():
            continue
        lp = str(it.get("local_path") or "").strip()
        if not lp or not Path(lp).is_file():
            continue
        try:
            key = str(Path(lp).resolve())
        except Exception:
            key = lp
        # Safety check: skip if any sibling sharing this physical file is hidden (Vault) or lacks a Drive backup
        siblings = by_path.get(key, [])
        if any(s.get("is_hidden") or not str(s.get("drive_file_id") or "").strip() for s in siblings):
            continue
        candidates.append(it)

    candidates.sort(
        key=lambda x: str(
            x.get("last_watched_at")
            or x.get("updated_at")
            or x.get("created_at")
            or ""
        )
    )
    return candidates


async def get_storage_evict_status(repo: Any, app_settings: Any) -> Dict[str, Any]:
    """Return auto-evict policy, current disk usage %, and eligible Drive-backed copy summary."""
    policy = await get_storage_evict_policy(repo)
    storage_dir = app_settings.storage_dir
    used_pct = 0.0
    free_bytes = 0
    total_bytes = 0
    try:
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total_bytes, free_bytes = int(usage.total), int(usage.free)
            used_pct = round((usage.used / usage.total) * 100.0, 1) if usage.total > 0 else 0.0
    except OSError:
        pass

    candidates = await _list_evictable_drive_backed_videos(repo)
    seen_paths: set[str] = set()
    eligible_bytes = 0
    for it in candidates:
        lp = str(it.get("local_path") or "").strip()
        try:
            p = Path(lp).resolve()
            key = str(p)
            if key not in seen_paths and p.is_file():
                seen_paths.add(key)
                eligible_bytes += p.stat().st_size
        except OSError:
            pass

    return {
        **policy,
        "used_pct": used_pct,
        "free_bytes": free_bytes,
        "total_bytes": total_bytes,
        "eligible_count": len(candidates),
        "eligible_bytes": eligible_bytes,
    }


async def evict_oldest_drive_backed_local_files(
    repo: Any,
    app_settings: Any,
    *,
    force: bool = False,
    threshold_pct: Optional[int] = None,
    target_pct: Optional[int] = None,
    incoming_bytes: int = 0,
) -> Dict[str, Any]:
    """Convert oldest non-Vault Google-Drive-backed local copies back to REMOTE_ONLY to reclaim SSD space.

    Safety invariants:
    - NEVER touches Vault (`is_hidden=True`) items.
    - NEVER touches items without a verified `drive_file_id`.
    - Respects shared-cache reference counting before unlinking physical files.
    """
    try:
        from backend.metadata import validate_storage_path
        from backend.routes.media_routes.cache_helpers import safe_unlink_local_path_if_unreferenced
    except ImportError:
        from metadata import validate_storage_path  # type: ignore
        from routes.media_routes.cache_helpers import safe_unlink_local_path_if_unreferenced  # type: ignore

    policy = await get_storage_evict_policy(repo)
    eff_threshold = max(50, min(95, int(threshold_pct if threshold_pct is not None else policy["threshold_pct"])))
    eff_target = max(40, min(eff_threshold - 2, int(target_pct if target_pct is not None else policy["target_pct"])))

    storage_dir = app_settings.storage_dir
    used_pct_before = 0.0
    total_disk = 0
    used_disk = 0
    try:
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total_disk = int(usage.total)
            used_disk = int(usage.used)
            if total_disk > 0:
                used_pct_before = round(((used_disk + max(0, int(incoming_bytes or 0))) / total_disk) * 100.0, 1)
    except OSError:
        pass

    if not force:
        if not policy.get("enabled"):
            return {
                "triggered": False,
                "evicted_count": 0,
                "freed_bytes": 0,
                "used_pct_before": used_pct_before,
                "used_pct_after": used_pct_before,
            }
        if total_disk > 0 and used_pct_before < eff_threshold:
            return {
                "triggered": False,
                "evicted_count": 0,
                "freed_bytes": 0,
                "used_pct_before": used_pct_before,
                "used_pct_after": used_pct_before,
            }

    candidates = await _list_evictable_drive_backed_videos(repo)
    evicted_ids: list[str] = []
    freed_bytes = 0
    estimated_used = used_disk + max(0, int(incoming_bytes or 0))

    for item in candidates:
        if not force and total_disk > 0:
            current_pct = (estimated_used / total_disk) * 100.0
            if current_pct <= eff_target:
                break
        vid = str(item.get("video_id") or "")
        raw_lp = str(item.get("local_path") or "").strip()
        if not vid or not raw_lp:
            continue
        try:
            validated = validate_storage_path(raw_lp, storage_dir=storage_dir)
        except Exception:
            continue
        file_sz = 0
        if validated.is_file():
            try:
                file_sz = int(validated.stat().st_size)
            except OSError:
                file_sz = 0

        # Downgrade catalog record to REMOTE_ONLY first so refcount check sees it released
        await repo.update_video(
            vid,
            {
                "status": "REMOTE_ONLY",
                "local_path": None,
                "is_cached_copy": False,
            },
        )
        unlinked = await safe_unlink_local_path_if_unreferenced(
            repo,
            app_settings,
            deleted_video_id=vid,
            local_path=str(validated),
        )
        evicted_ids.append(vid)
        if unlinked and file_sz > 0:
            freed_bytes += file_sz
            estimated_used = max(0, estimated_used - file_sz)

    if evicted_ids:
        invalidate_storage_cache()
        await save_storage_evict_policy(
            repo,
            last_evicted_at=datetime.now(timezone.utc).isoformat(),
            last_evicted_count=len(evicted_ids),
            last_freed_bytes=freed_bytes,
        )

    used_pct_after = used_pct_before
    try:
        if storage_dir.exists():
            usage_after = shutil.disk_usage(storage_dir)
            if usage_after.total > 0:
                used_pct_after = round((usage_after.used / usage_after.total) * 100.0, 1)
    except OSError:
        pass

    return {
        "triggered": True,
        "evicted_count": len(evicted_ids),
        "evicted_video_ids": evicted_ids,
        "freed_bytes": freed_bytes,
        "used_pct_before": used_pct_before,
        "used_pct_after": used_pct_after,
    }


async def compute_storage_breakdown(app_settings: Any, repo: Any) -> Dict[str, Any]:
    """Compute disk breakdown across videos, metadata/sprites, database, and cloud cache."""
    storage_dir = app_settings.storage_dir

    def _measure_disk() -> Dict[str, int]:
        cache_key = str(storage_dir.resolve())
        now = time.monotonic()
        cached = _STORAGE_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _STORAGE_CACHE_TTL:
            return dict(cached[1])

        videos_bytes = _dir_size_bytes(app_settings.videos_dir)
        disk_video_count = 0
        if app_settings.videos_dir.exists():
            for entry in app_settings.videos_dir.rglob("*"):
                if (
                    entry.is_file()
                    and not entry.name.startswith(".")
                    and entry.suffix.lower() not in {".part", ".tmp", ".crdownload"}
                ):
                    disk_video_count += 1
        metadata_dir = app_settings.metadata_dir
        sprites_dir = app_settings.sprites_dir
        metadata_bytes = _dir_size_bytes(metadata_dir)
        try:
            sprites_resolved = sprites_dir.resolve()
            meta_resolved = metadata_dir.resolve()
            if sprites_resolved != meta_resolved and meta_resolved not in sprites_resolved.parents:
                metadata_bytes += _dir_size_bytes(sprites_dir)
        except OSError:
            pass
        total_disk = used_disk = free_disk = 0
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total_disk, used_disk, free_disk = usage.total, usage.used, usage.free
        result = {
            "videos_bytes": videos_bytes,
            "video_count": disk_video_count,
            "metadata_bytes": metadata_bytes,
            "db_bytes": 0,
            "total_bytes": total_disk,
            "used_bytes": used_disk,
            "free_bytes": free_disk,
        }
        _STORAGE_CACHE[cache_key] = (now, result)
        return dict(result)

    measured = await asyncio.to_thread(_measure_disk)
    if repo is not None and hasattr(repo, "db"):
        try:
            stats = await repo.db.command("dbStats")
            mongo_bytes = int(stats.get("storageSize") or 0) + int(stats.get("indexSize") or 0)
            if mongo_bytes <= 0:
                mongo_bytes = int(stats.get("dataSize") or 0) + int(stats.get("indexSize") or 0)
            if mongo_bytes > 0:
                measured["db_bytes"] = mongo_bytes
        except Exception:
            pass

    cloud_cached_bytes = 0
    cloud_cached_count = 0
    local_ready_count = 0
    local_only_count = 0
    if repo is not None:
        try:
            if hasattr(repo, "list_videos_projected"):
                items = await repo.list_videos_projected(
                    ("source", "local_path", "is_hidden"),
                    limit=5000,
                    include_hidden=True,
                )
            else:
                try:
                    items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
                except TypeError:
                    items, _ = await repo.list_videos(skip=0, limit=5000)

            def _stat_items() -> tuple[int, int, int, int]:
                c_bytes = 0
                c_count = 0
                l_ready = 0
                l_only = 0
                for item in items:
                    src = str(item.get("source") or "").upper()
                    lp = str(item.get("local_path") or "")
                    has_local = bool(lp) and Path(lp).is_file()
                    if has_local:
                        l_ready += 1
                        if src in ("GDRIVE", "DRIVE"):
                            c_count += 1
                            try:
                                c_bytes += Path(lp).stat().st_size
                            except OSError:
                                pass
                        else:
                            l_only += 1
                return c_bytes, c_count, l_ready, l_only

            cloud_cached_bytes, cloud_cached_count, local_ready_count, local_only_count = await asyncio.to_thread(_stat_items)
            measured["catalog_count"] = len([it for it in items if not it.get("is_hidden")])
        except Exception:
            pass

    measured["video_count"] = max(int(measured.get("video_count") or 0), local_ready_count)
    measured["local_only_count"] = local_only_count
    measured["cloud_cached_bytes"] = cloud_cached_bytes
    measured["cloud_cached_count"] = cloud_cached_count
    measured["storage_path"] = str(storage_dir)
    repo_cls = type(repo).__name__.lower() if repo is not None else "none"
    if "mongo" in repo_cls:
        measured["db_backend"] = "mongodb"
    elif "memory" in repo_cls:
        measured["db_backend"] = "memory"
    else:
        measured["db_backend"] = repo_cls
    return measured
