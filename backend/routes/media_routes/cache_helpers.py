"""Cross-user public cache reuse, reference-counted disk deletion, and fair user quota accounting."""

from pathlib import Path
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

_QUOTA_CACHE: Dict[Tuple[int, str, int], Tuple[float, List[Dict[str, Any]]]] = {}
_QUOTA_CACHE_TTL = 10.0


def invalidate_quota_cache() -> None:
    """Clear the cached per-user storage quota snapshot after library mutations."""
    _QUOTA_CACHE.clear()


async def _fetch_projected_videos(
    repo: Any,
    fields: Tuple[str, ...],
    *,
    limit: int = 5000,
    include_hidden: bool = True,
) -> List[Dict[str, Any]]:
    if hasattr(repo, "list_videos_projected"):
        return await repo.list_videos_projected(fields, limit=limit, include_hidden=include_hidden)
    try:
        items, _ = await repo.list_videos(skip=0, limit=limit, include_hidden=include_hidden)
    except TypeError:
        items, _ = await repo.list_videos(skip=0, limit=limit)
    return items

try:
    from backend.database import VideoModel
    from backend.metadata import validate_storage_path
except ImportError:
    from database import VideoModel
    from metadata import validate_storage_path


def _normalize_url_key(url: Optional[str]) -> str:
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
        if parsed.scheme in {"http", "https"} and parsed.netloc:
            return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}{parsed.path}"
    except Exception:
        pass
    return raw.lower()


def _extract_infohash_from_video(item: Dict[str, Any]) -> Tuple[str, Optional[int]]:
    vid = str(item.get("video_id") or "")
    url = str(item.get("url") or "").lower()
    ih = ""
    fidx: Optional[int] = None
    if "btih:" in url:
        after = url.split("btih:", 1)[1]
        ih = after.split("&", 1)[0].strip()
    if vid.startswith("discover-"):
        parts = vid.split("-")
        if len(parts) >= 3 and parts[-1].isdigit():
            fidx = int(parts[-1])
            if not ih and len(parts[-2]) >= 10:
                ih = parts[-2].lower()
    return ih, fidx


async def find_public_cached_video(
    repo: Any,
    *,
    imdb_key: str = "",
    title_key: str = "",
    infohash: str = "",
    file_idx: Optional[int] = None,
    drive_file_id: str = "",
    source_url: str = "",
    exclude_owner: str = "",
) -> Optional[Dict[str, Any]]:
    """Find an existing public (non-Vault) LOCAL_READY file on disk that can be shared as a cached copy."""
    from backend.routes.discover_routes.helpers import _canonical_media_key

    clean_hash = str(infohash or "").strip().lower()
    clean_drive_id = str(drive_file_id or "").strip()
    clean_url_key = _normalize_url_key(source_url)
    clean_exclude = str(exclude_owner or "").strip().lower()

    try:
        items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=False)
    except TypeError:
        items, _ = await repo.list_videos(skip=0, limit=5000)

    for item in items:
        if item.get("is_hidden"):
            continue
        item_owner = str(item.get("owner_username") or "").strip().lower()
        if clean_exclude and item_owner == clean_exclude:
            continue
        st = str(item.get("status") or "").upper()
        if st not in {"LOCAL_READY", "READY"}:
            continue
        lp = str(item.get("local_path") or "").strip()
        if not lp or not Path(lp).is_file():
            continue

        # 1. Exact Google Drive file ID match
        if clean_drive_id and str(item.get("drive_file_id") or "").strip() == clean_drive_id:
            return item

        # 2. Exact normalized external URL match
        if clean_url_key and _normalize_url_key(item.get("url")) == clean_url_key:
            return item

        # 3. Exact torrent infohash + file_idx match
        if clean_hash:
            it_hash, it_fidx = _extract_infohash_from_video(item)
            if it_hash and (it_hash == clean_hash or clean_hash.startswith(it_hash) or it_hash.startswith(clean_hash)):
                if file_idx is None or it_fidx is None or int(it_fidx) == int(file_idx):
                    return item

        # 4. Canonical IMDb / Title match
        if imdb_key or title_key:
            it_imdb_key, it_title_key = _canonical_media_key(
                item.get("title"),
                imdb_id=item.get("imdb_id"),
                season=item.get("season_number"),
                episode=item.get("episode_number"),
            )
            if (imdb_key and it_imdb_key == imdb_key) or (title_key and it_title_key == title_key):
                return item

    return None


async def clone_cached_video_for_user(
    repo: Any,
    source_item: Dict[str, Any],
    *,
    new_video_id: str,
    owner_username: str,
    title: Optional[str] = None,
    folder_path: str = "",
    source_override: Optional[str] = None,
    url_override: Optional[str] = None,
    is_hidden: bool = False,
) -> Dict[str, Any]:
    """Create a zero-quota cached library record for `owner_username` pointing to an existing public file."""
    existing = await repo.get_by_id(new_video_id)
    payload: Dict[str, Any] = {
        "title": (title or source_item.get("title") or "Cached Video").strip(),
        "source": source_override or source_item.get("source") or "LOCAL",
        "drive_file_id": source_item.get("drive_file_id"),
        "url": url_override or source_item.get("url"),
        "file_size_bytes": int(source_item.get("file_size_bytes") or 0),
        "local_path": source_item.get("local_path"),
        "status": "LOCAL_READY",
        "duration_seconds": float(source_item.get("duration_seconds") or 0.0),
        "width": source_item.get("width"),
        "height": source_item.get("height"),
        "resolution_tag": source_item.get("resolution_tag"),
        "poster_url": source_item.get("poster_url"),
        "preview_url": source_item.get("preview_url"),
        "vtt_url": source_item.get("vtt_url"),
        "subtitles_url": source_item.get("subtitles_url"),
        "codec": source_item.get("codec"),
        "audio_codec": source_item.get("audio_codec"),
        "media_type": source_item.get("media_type"),
        "series_name": source_item.get("series_name"),
        "season_number": source_item.get("season_number"),
        "episode_number": source_item.get("episode_number"),
        "release_year": source_item.get("release_year"),
        "imdb_id": source_item.get("imdb_id"),
        "tmdb_id": source_item.get("tmdb_id"),
        "imdb_rating": source_item.get("imdb_rating"),
        "network": source_item.get("network"),
        "genres": list(source_item.get("genres") or []),
        "overview": source_item.get("overview"),
        "audio_tracks": list(source_item.get("audio_tracks") or []),
        "subtitle_tracks": list(source_item.get("subtitle_tracks") or []),
        "folder_path": folder_path or source_item.get("folder_path") or "Downloads",
        "owner_username": owner_username,
        "is_hidden": bool(is_hidden),
        "is_cached_copy": True,
        "cached_from_video_id": str(source_item.get("video_id") or ""),
    }
    if existing:
        updated = await repo.update_video(new_video_id, payload)
        invalidate_quota_cache()
        return updated or {**existing, **payload}
    doc = VideoModel(video_id=new_video_id, **payload).model_dump()
    created = await repo.create_video(doc)
    invalidate_quota_cache()
    return created


async def safe_unlink_local_path_if_unreferenced(
    repo: Any,
    app_settings: Any,
    *,
    deleted_video_id: str,
    local_path: Optional[str],
) -> bool:
    """Unlink `local_path` from disk ONLY when zero other video records still reference that file."""
    raw_lp = str(local_path or "").strip()
    if not raw_lp:
        return False
    try:
        target = validate_storage_path(raw_lp, storage_dir=app_settings.storage_dir)
    except Exception:
        return False
    if not target.is_file():
        return False

    try:
        target_resolved = str(target.resolve())
    except Exception:
        target_resolved = str(target)

    try:
        all_items = await _fetch_projected_videos(
            repo,
            ("video_id", "local_path", "is_cached_copy", "created_at"),
            limit=5000,
            include_hidden=True,
        )
        remaining_refs: List[Dict[str, Any]] = []
        for other in all_items:
            if str(other.get("video_id") or "") == str(deleted_video_id):
                continue
            other_lp = str(other.get("local_path") or "").strip()
            if not other_lp:
                continue
            try:
                other_resolved = str(Path(other_lp).resolve())
            except Exception:
                other_resolved = other_lp
            if other_resolved == target_resolved:
                remaining_refs.append(other)
        if remaining_refs:
            # If the original owner deleted their copy and only cached clones remain, promote the oldest clone to own quota
            if all(bool(r.get("is_cached_copy")) for r in remaining_refs):
                remaining_refs.sort(key=lambda r: str(r.get("created_at") or ""))
                promote_id = str(remaining_refs[0].get("video_id") or "")
                if promote_id:
                    try:
                        await repo.update_video(
                            promote_id,
                            {"is_cached_copy": False, "cached_from_video_id": None},
                        )
                        invalidate_quota_cache()
                    except Exception:
                        pass
            return False
    except Exception:
        # Fail safe: do not delete a potentially shared file if lookup errored
        return False

    try:
        target.unlink()
        invalidate_quota_cache()
        return True
    except Exception:
        return False


async def compute_user_storage_quotas(
    repo: Any,
    app_settings: Any,
    username: Optional[str] = None,
    *,
    use_cache: bool = True,
) -> List[Dict[str, Any]]:
    """Compute per-user storage quota usage, counting shared cached copies as 0 quota (tracked under cached_bytes)."""
    default_quota = int(getattr(app_settings, "USER_STORAGE_QUOTA_BYTES", 50 * 1024 * 1024 * 1024) or (50 * 1024**3))
    cache_key = (id(repo), str(username or "").strip().lower(), default_quota)
    now = time.monotonic()
    if use_cache:
        cached = _QUOTA_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _QUOTA_CACHE_TTL:
            return [dict(row) for row in cached[1]]

    user_buckets: Dict[str, Dict[str, Any]] = {}

    def _bucket(owner: str) -> Dict[str, Any]:
        return user_buckets.setdefault(
            owner,
            {
                "username": owner,
                "video_count": 0,
                "local_bytes": 0,
                "cloud_bytes": 0,
                "total_bytes": 0,
                "cached_count": 0,
                "cached_bytes": 0,
                "quota_bytes": default_quota,
            },
        )

    if username:
        _bucket(str(username))

    try:
        items = await _fetch_projected_videos(
            repo,
            ("owner_username", "local_path", "status", "file_size_bytes", "is_cached_copy"),
            limit=5000,
            include_hidden=True,
        )
        for item in items:
            owner = str(item.get("owner_username") or "admin")
            if username and owner.lower() != str(username).lower():
                continue
            bucket = _bucket(owner)
            lp = str(item.get("local_path") or "")
            has_local = bool(lp) and Path(lp).is_file()
            is_cloud = str(item.get("status") or "").upper() == "REMOTE_ONLY"
            sz = max(0, int(item.get("file_size_bytes") or 0))
            if item.get("is_cached_copy") and has_local:
                # Shared cached copy: 0 quota cost; tracked separately under cache
                bucket["cached_count"] += 1
                bucket["cached_bytes"] += sz
            elif has_local:
                bucket["video_count"] += 1
                bucket["local_bytes"] += sz
                bucket["total_bytes"] += sz
            elif is_cloud:
                bucket["video_count"] += 1
                bucket["cloud_bytes"] += sz
                bucket["total_bytes"] += sz
    except Exception:
        pass

    result = sorted(user_buckets.values(), key=lambda x: x["total_bytes"], reverse=True)
    if use_cache:
        if len(_QUOTA_CACHE) > 128:
            _QUOTA_CACHE.clear()
        _QUOTA_CACHE[cache_key] = (now, [dict(row) for row in result])
    return result
