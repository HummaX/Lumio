"""Profile storage, IP logging, and Continue Watching persistence helpers."""

import asyncio
from datetime import datetime, timezone
import re
from typing import Any, Dict, List, Optional, Set
import uuid

from fastapi import Request

try:
    from backend.auth import extract_client_ip
    from backend.config import settings as global_settings
    from backend.database import get_repository
except ImportError:
    from auth import extract_client_ip
    from config import settings as global_settings
    from database import get_repository

_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_SCOPED_CLIENT_ID_RE = re.compile(r"^(?:[a-z0-9_.-]{3,32}:)?[A-Za-z0-9_-]{8,64}$", re.IGNORECASE)
_INDEX_KEY = "client_sessions_index"
_PROFILE_PREFIX = "client_profile:"
_MAX_PROFILES = 500
_MAX_IP_ENTRIES = 100
_MAX_CONTINUE_ITEMS = 30
_SESSION_LOCK = asyncio.Lock()


def _get_repo(request: Request) -> Any:
    return getattr(request.app.state, "repository", None) or get_repository()


def _sanitize_client_id(raw: Optional[str]) -> str:
    clean = (raw or "").strip()
    if _CLIENT_ID_RE.match(clean):
        return clean
    return str(uuid.uuid4())


def _resolve_requested_client_id(
    request: Request,
    body_id: Optional[str] = None,
    query_id: Optional[str] = None,
    current_user: Optional[Dict[str, Any]] = None,
) -> str:
    hdr_id = request.headers.get("X-Client-Id")
    base_id = _sanitize_client_id(hdr_id or body_id or query_id)
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", global_settings) if app_state else global_settings
    if not getattr(current_settings, "DISABLE_AUTH", False) and current_user and current_user.get("username"):
        return f"{current_user['username']}:{base_id}"
    return base_id


def _extract_client_ip(request: Request) -> str:
    return extract_client_ip(request)


def _parse_user_agent(ua: str) -> tuple[str, str]:
    text = (ua or "").strip()
    if not text:
        return "Browser", "Unknown OS"

    if "Edg/" in text or "Edge/" in text:
        browser = "Edge"
    elif "OPR/" in text or "Opera" in text:
        browser = "Opera"
    elif "Brave" in text:
        browser = "Brave"
    elif "Firefox/" in text:
        browser = "Firefox"
    elif "Chrome/" in text or "CriOS/" in text:
        browser = "Chrome"
    elif "Safari/" in text:
        browser = "Safari"
    else:
        browser = "Browser"

    if "Windows" in text:
        os_name = "Windows"
    elif "Android" in text:
        os_name = "Android"
    elif "iPhone" in text or "iPad" in text or "iOS" in text:
        os_name = "iOS"
    elif "Mac OS X" in text or "Macintosh" in text:
        os_name = "macOS"
    elif "Linux" in text:
        os_name = "Linux"
    else:
        os_name = "Unknown OS"

    return browser, os_name


def _record_browser_ip(profile: Dict[str, Any], ip: str, now_iso: str) -> bool:
    """Record client IP visit and append IP change event when IP changes on same browser."""
    prev_ip = profile.get("current_ip")
    ip_updated = bool(prev_ip and prev_ip != ip)

    change_log = list(profile.get("ip_change_log") or [])
    if not prev_ip:
        change_log.append({"event": "initial", "previous_ip": None, "ip": ip, "changed_at": now_iso})
    elif ip_updated:
        change_log.append({"event": "ip_changed", "previous_ip": prev_ip, "ip": ip, "changed_at": now_iso})
    if len(change_log) > _MAX_IP_ENTRIES:
        change_log = change_log[-_MAX_IP_ENTRIES:]

    ip_history = list(profile.get("ip_history") or [])
    existing = next((entry for entry in ip_history if entry.get("ip") == ip), None)
    if existing is not None:
        existing["last_seen"] = now_iso
        existing["seen_count"] = int(existing.get("seen_count") or 0) + 1
    else:
        ip_history.append({"ip": ip, "first_seen": now_iso, "last_seen": now_iso, "seen_count": 1})
        if len(ip_history) > _MAX_IP_ENTRIES:
            ip_history = ip_history[-_MAX_IP_ENTRIES:]

    profile["current_ip"] = ip
    profile["ip_change_log"] = change_log
    profile["ip_history"] = ip_history
    return ip_updated


def _active_continue_items(profile: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = list(profile.get("continue_watching") or [])
    active = [
        item
        for item in raw
        if not item.get("watched") and float(item.get("position_seconds") or 0.0) > 5.0
    ]
    active.sort(key=lambda item: str(item.get("updated_at") or ""), reverse=True)
    return active[:_MAX_CONTINUE_ITEMS]


async def _list_all_client_profile_keys(repo: Any) -> List[str]:
    """Return every client_profile:* key across both the index and direct repo storage (incl. admin profiles)."""
    keys: Set[str] = set()
    try:
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        for cid in idx_doc.get("client_ids") or []:
            if cid:
                keys.add(f"{_PROFILE_PREFIX}{cid}")
    except Exception:
        pass
    try:
        if hasattr(repo, "settings_col") and repo.settings_col is not None:
            cursor = repo.settings_col.find(
                {"key": {"$regex": f"^{re.escape(_PROFILE_PREFIX)}"}},
                {"key": 1},
            )
            docs = await cursor.to_list(length=1000)
            for d in docs:
                k = str(d.get("key") or "")
                if k.startswith(_PROFILE_PREFIX):
                    keys.add(k)
        elif hasattr(repo, "_settings") and isinstance(repo._settings, dict):
            for k in list(repo._settings.keys()):
                if str(k).startswith(_PROFILE_PREFIX):
                    keys.add(str(k))
    except Exception:
        pass
    return sorted(keys)


async def _is_continue_item_playable(repo: Any, entry: Dict[str, Any], app_settings: Optional[Any] = None) -> bool:
    """Return False when a library Continue Watching item no longer exists on this server."""
    src = str(entry.get("source_type") or "library").strip().lower()
    if src not in ("", "library"):
        return True
    item_id = str(entry.get("item_id") or "").strip()
    if not item_id or repo is None or not hasattr(repo, "get_by_id"):
        return False
    try:
        vid = await repo.get_by_id(item_id)
    except Exception:
        return True
    if not vid or vid.get("is_hidden"):
        return False
    is_drive = bool(vid.get("drive_file_id")) or str(vid.get("source") or "").upper() == "GDRIVE"
    if is_drive:
        return True
    cfg = app_settings or global_settings
    try:
        try:
            from backend.routes.media_routes.file_helpers import _resolve_local_media_path
        except ImportError:
            from routes.media_routes.file_helpers import _resolve_local_media_path  # type: ignore
        return _resolve_local_media_path(vid, cfg) is not None
    except Exception:
        return True


async def prune_stale_continue_items_for_profile(
    repo: Any,
    profile: Optional[Dict[str, Any]],
    app_settings: Optional[Any] = None,
    *,
    profile_key: Optional[str] = None,
) -> int:
    """Drop Continue Watching entries whose library videos no longer exist on disk, persisting cleanup."""
    if not isinstance(profile, dict) or repo is None:
        return 0
    raw = list(profile.get("continue_watching") or [])
    if not raw:
        return 0
    kept: List[Dict[str, Any]] = []
    for entry in raw:
        if await _is_continue_item_playable(repo, entry, app_settings):
            kept.append(entry)
    removed = len(raw) - len(kept)
    if removed > 0:
        profile["continue_watching"] = kept
        save_key = profile_key or (f"{_PROFILE_PREFIX}{profile.get('client_id')}" if profile.get("client_id") else None)
        if save_key:
            try:
                await repo.save_setting(save_key, dict(profile))
            except Exception:
                pass
    return removed


async def prune_all_stale_continue_watching(repo: Any, app_settings: Optional[Any] = None) -> int:
    """Sweep every browser profile (including admin profiles) and strip missing/deleted Continue Watching items."""
    if repo is None:
        return 0
    total_removed = 0
    async with _SESSION_LOCK:
        for pkey in await _list_all_client_profile_keys(repo):
            profile = await repo.get_setting(pkey)
            if isinstance(profile, dict):
                total_removed += await prune_stale_continue_items_for_profile(
                    repo, profile, app_settings, profile_key=pkey
                )
    return total_removed


async def remove_videos_from_all_continue_watching(repo: Any, video_ids: Set[str]) -> int:
    """Strip deleted video IDs from every client profile's Continue Watching list (including admin profiles)."""
    if not video_ids or repo is None:
        return 0
    removed_entries = 0
    async with _SESSION_LOCK:
        for pkey in await _list_all_client_profile_keys(repo):
            profile = await repo.get_setting(pkey)
            if not isinstance(profile, dict):
                continue
            raw = list(profile.get("continue_watching") or [])
            if not raw:
                continue
            kept = [entry for entry in raw if str(entry.get("item_id") or "") not in video_ids]
            diff = len(raw) - len(kept)
            if diff > 0:
                updated = dict(profile)
                updated["continue_watching"] = kept
                await repo.save_setting(pkey, updated)
                removed_entries += diff
    return removed_entries


async def clear_all_continue_watching(repo: Any) -> int:
    """Clear all Continue Watching entries across every recorded browser profile."""
    if repo is None:
        return 0
    cleared_entries = 0
    async with _SESSION_LOCK:
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        client_ids = list(idx_doc.get("client_ids") or [])
        for cid in client_ids:
            profile = await repo.get_setting(f"{_PROFILE_PREFIX}{cid}")
            if not isinstance(profile, dict):
                continue
            raw = list(profile.get("continue_watching") or [])
            if not raw:
                continue
            cleared_entries += len(raw)
            updated = dict(profile)
            updated["continue_watching"] = []
            await repo.save_setting(f"{_PROFILE_PREFIX}{cid}", updated)
    return cleared_entries


async def _load_or_create_profile(
    repo: Any,
    client_id: str,
    request: Request,
    meta: Any = None,
    count_visit: bool = False,
    skip_telemetry: bool = False,
) -> tuple[Dict[str, Any], bool, bool]:
    now_iso = datetime.now(timezone.utc).isoformat()
    stored = await repo.get_setting(f"{_PROFILE_PREFIX}{client_id}")
    is_new = stored is None

    if skip_telemetry:
        # Never log IP, user-agent, device, or visit metadata for admin profiles,
        # and never index admin client IDs in client_sessions_index.
        cw = list((stored or {}).get("continue_watching") or []) if isinstance(stored, dict) else []
        profile = {
            "client_id": client_id,
            "is_admin_profile": True,
            "browser_name": "",
            "os_name": "",
            "user_agent": "",
            "language": "",
            "timezone": "",
            "platform": "",
            "screen": "",
            "current_ip": None,
            "ip_history": [],
            "ip_change_log": [],
            "first_seen": None,
            "last_seen": None,
            "visit_count": 0,
            "continue_watching": cw,
        }
        if cw:
            await repo.save_setting(f"{_PROFILE_PREFIX}{client_id}", profile)
        elif stored is not None:
            # Scrub any previously persisted admin telemetry/IP record
            await repo.save_setting(f"{_PROFILE_PREFIX}{client_id}", profile)
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        raw_ids = [str(cid) for cid in (idx_doc.get("client_ids") or []) if _SCOPED_CLIENT_ID_RE.match(str(cid))]
        if client_id in raw_ids:
            cleaned_ids = [cid for cid in raw_ids if cid != client_id]
            await repo.save_setting(_INDEX_KEY, {"client_ids": cleaned_ids})
        return profile, is_new, False

    ua = (request.headers.get("User-Agent") or "").strip()
    browser_name, os_name = _parse_user_agent(ua)
    ip = _extract_client_ip(request)
    if is_new:
        profile: Dict[str, Any] = {
            "client_id": client_id,
            "browser_name": browser_name,
            "os_name": os_name,
            "user_agent": ua[:320],
            "language": (meta.language if meta else None) or "",
            "timezone": (meta.timezone if meta else None) or "",
            "platform": (meta.platform if meta else None) or "",
            "screen": (meta.screen if meta else None) or "",
            "current_ip": None,
            "ip_history": [],
            "ip_change_log": [],
            "continue_watching": [],
            "first_seen": now_iso,
            "last_seen": now_iso,
            "visit_count": 0,
        }
    else:
        profile = dict(stored)
        profile.pop("_id", None)
        profile["browser_name"] = browser_name or profile.get("browser_name") or "Browser"
        profile["os_name"] = os_name or profile.get("os_name") or "Unknown OS"
        if ua:
            profile["user_agent"] = ua[:320]
        if meta:
            if meta.language:
                profile["language"] = meta.language
            if meta.timezone:
                profile["timezone"] = meta.timezone
            if meta.platform:
                profile["platform"] = meta.platform
            if meta.screen:
                profile["screen"] = meta.screen

    ip_updated = _record_browser_ip(profile, ip, now_iso)
    profile["last_seen"] = now_iso
    if is_new or count_visit:
        profile["visit_count"] = int(profile.get("visit_count") or 0) + 1

    await repo.save_setting(f"{_PROFILE_PREFIX}{client_id}", profile)

    idx_doc = await repo.get_setting(_INDEX_KEY) or {}
    ids = [str(cid) for cid in (idx_doc.get("client_ids") or []) if _SCOPED_CLIENT_ID_RE.match(str(cid))]
    if client_id in ids:
        ids.remove(client_id)
    ids.append(client_id)
    if len(ids) > _MAX_PROFILES:
        ids = ids[-_MAX_PROFILES:]
    await repo.save_setting(_INDEX_KEY, {"client_ids": ids})

    return profile, is_new, ip_updated


def _serialize_profile(profile: Dict[str, Any], include_continue: bool = True) -> Dict[str, Any]:
    cw = _active_continue_items(profile)
    out = {
        "client_id": profile.get("client_id"),
        "browser_name": profile.get("browser_name") or "Browser",
        "os_name": profile.get("os_name") or "Unknown OS",
        "language": profile.get("language") or "",
        "timezone": profile.get("timezone") or "",
        "platform": profile.get("platform") or "",
        "screen": profile.get("screen") or "",
        "current_ip": profile.get("current_ip") or "unknown",
        "visit_count": int(profile.get("visit_count") or 1),
        "first_seen": profile.get("first_seen"),
        "last_seen": profile.get("last_seen"),
        "ip_history": list(profile.get("ip_history") or []),
        "ip_change_log": list(profile.get("ip_change_log") or []),
        "continue_watching_count": len(cw),
    }
    if include_continue:
        out["continue_watching"] = cw
    return out


async def purge_admin_client_profiles(repo: Any, admin_usernames: Set[str]) -> int:
    """Remove all admin browser/IP profiles from client_sessions_index and wipe stored IP/device logs."""
    if repo is None:
        return 0
    admins = {str(u).strip().lower() for u in (admin_usernames or set()) if str(u).strip()}
    purged = 0
    async with _SESSION_LOCK:
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        ids = [str(cid) for cid in (idx_doc.get("client_ids") or [])]
        kept_ids: List[str] = []
        for cid in ids:
            prefix_user = cid.split(":", 1)[0].strip().lower() if ":" in cid else ""
            doc = await repo.get_setting(f"{_PROFILE_PREFIX}{cid}")
            is_admin_doc = bool(
                (isinstance(doc, dict) and doc.get("is_admin_profile"))
                or (prefix_user and prefix_user in admins)
            )
            if is_admin_doc:
                purged += 1
                if isinstance(doc, dict):
                    cw = list(doc.get("continue_watching") or [])
                    await repo.save_setting(
                        f"{_PROFILE_PREFIX}{cid}",
                        {
                            "client_id": cid,
                            "is_admin_profile": True,
                            "browser_name": "",
                            "os_name": "",
                            "user_agent": "",
                            "language": "",
                            "timezone": "",
                            "platform": "",
                            "screen": "",
                            "current_ip": None,
                            "ip_history": [],
                            "ip_change_log": [],
                            "first_seen": None,
                            "last_seen": None,
                            "visit_count": 0,
                            "continue_watching": cw,
                        },
                    )
            else:
                kept_ids.append(cid)
        if len(kept_ids) != len(ids):
            await repo.save_setting(_INDEX_KEY, {"client_ids": kept_ids})
    return purged
