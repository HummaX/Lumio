"""Server-side persistent notifications stored in dedicated MongoDB `notifications` collection
with automatic Redis cross-process version sync (`INCR dc:notif_version` + Pub/Sub wakeup).

Strictly respects user ownership and Private Vault isolation:
- Non-admin users only see their own notifications.
- Vault notifications (`is_hidden=True`) are ONLY returned when `include_hidden=True` AND the caller is
  Admin or holds `vault` permission.
- Falls back cleanly to `app_settings` when running against an in-memory/mock repository.
"""

import asyncio
from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional
import uuid

logger = logging.getLogger("driveconnector.notifications")

_NOTIFICATIONS_SETTING_KEY = "server_notifications_v1"
_MAX_NOTIFICATIONS = 100
_NOTIF_LOCK = asyncio.Lock()
_NOTIF_VERSION = 0


def get_notifications_version() -> int:
    return _NOTIF_VERSION


async def _bump_version(app: Any = None, broker: Any = None) -> None:
    global _NOTIF_VERSION
    _NOTIF_VERSION += 1
    active_broker = broker or getattr(getattr(app, "state", None), "transfer_broker", None)
    if active_broker is not None:
        if hasattr(active_broker, "bump_notifications_version"):
            try:
                _NOTIF_VERSION = int(await active_broker.bump_notifications_version())
                return
            except Exception:
                pass
        if hasattr(active_broker, "_wake_subscribers"):
            try:
                active_broker._wake_subscribers()
            except Exception:
                pass


def _is_visible_to(
    item: Dict[str, Any],
    username: str,
    is_admin: bool,
    include_hidden: bool,
) -> bool:
    if item.get("is_hidden") and not include_hidden:
        return False
    if is_admin:
        return True
    owner = str(item.get("owner_username") or "").strip().lower()
    return bool(owner and owner == str(username or "").strip().lower())


def _mongo_visibility_query(username: str, is_admin: bool, include_hidden: bool) -> Dict[str, Any]:
    q: Dict[str, Any] = {}
    if not include_hidden:
        q["is_hidden"] = {"$ne": True}
    if not is_admin:
        q["owner_username"] = str(username or "").strip()
    return q


def _serialize_doc(doc: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: v for k, v in doc.items() if k not in ("_id", "created_at_dt")}
    return out


async def push_server_notification(
    repo: Any,
    *,
    owner_username: str,
    kind: str,
    title: str,
    message: str,
    source_type: str = "local",
    source_id: str = "",
    is_hidden: bool = False,
    gpu_tier: str = "",
    app: Any = None,
    broker: Any = None,
) -> Optional[Dict[str, Any]]:
    """Persist a server notification atomically to MongoDB and wake all cross-process SSE clients."""
    if repo is None:
        return None
    now_dt = datetime.now(timezone.utc)
    entry: Dict[str, Any] = {
        "id": f"ntf_{uuid.uuid4().hex[:12]}",
        "owner_username": str(owner_username or "").strip(),
        "kind": str(kind or "info").strip().lower(),
        "title": str(title or "Notification").strip()[:120],
        "message": str(message or "").strip()[:320],
        "source_type": str(source_type or "local").strip().lower(),
        "source_id": str(source_id or "").strip(),
        "is_hidden": bool(is_hidden or source_type == "vault"),
        "gpu_tier": str(gpu_tier or "").strip(),
        "read": False,
        "created_at": now_dt.isoformat(),
    }
    col = getattr(repo, "notifications_col", None)
    try:
        if col is not None:
            await col.insert_one({**entry, "created_at_dt": now_dt})
        else:
            async with _NOTIF_LOCK:
                doc = await repo.get_setting(_NOTIFICATIONS_SETTING_KEY) or {}
                items: List[Dict[str, Any]] = list(doc.get("items") or [])
                items.insert(0, entry)
                if len(items) > _MAX_NOTIFICATIONS:
                    items = items[:_MAX_NOTIFICATIONS]
                await repo.save_setting(_NOTIFICATIONS_SETTING_KEY, {"items": items})
        await _bump_version(app=app, broker=broker)
        return entry
    except Exception as exc:
        logger.debug("Failed to persist server notification: %s", exc)
        return None


async def list_server_notifications(
    repo: Any,
    *,
    username: str,
    is_admin: bool,
    include_hidden: bool = False,
    limit: int = 40,
) -> Dict[str, Any]:
    """Return visible server notifications and unread count for the requesting user."""
    if repo is None:
        return {"notifications": [], "unread_count": 0, "version": _NOTIF_VERSION}
    capped_limit = max(1, min(100, int(limit or 40)))
    col = getattr(repo, "notifications_col", None)
    if col is not None:
        try:
            q = _mongo_visibility_query(username, is_admin, include_hidden)
            cursor = col.find(q, {"_id": 0, "created_at_dt": 0}).sort("created_at", -1).limit(capped_limit)
            docs = await cursor.to_list(length=capped_limit)
            unread_count = int(await col.count_documents({**q, "read": {"$ne": True}}))
            return {
                "notifications": [_serialize_doc(d) for d in docs],
                "unread_count": unread_count,
                "version": _NOTIF_VERSION,
            }
        except Exception as exc:
            logger.debug("Falling back from notifications collection: %s", exc)

    try:
        doc = await repo.get_setting(_NOTIFICATIONS_SETTING_KEY) or {}
        raw_items: List[Dict[str, Any]] = list(doc.get("items") or [])
    except Exception:
        raw_items = []
    visible = [
        dict(it)
        for it in raw_items
        if _is_visible_to(it, username, is_admin, include_hidden)
    ]
    unread_count = sum(1 for it in visible if not it.get("read"))
    return {
        "notifications": visible[:capped_limit],
        "unread_count": unread_count,
        "version": _NOTIF_VERSION,
    }


async def mark_notifications_read(
    repo: Any,
    *,
    username: str,
    is_admin: bool,
    include_hidden: bool = False,
    ids: Optional[List[str]] = None,
    app: Any = None,
    broker: Any = None,
) -> Dict[str, Any]:
    """Atomically mark specific or all visible notifications as read."""
    if repo is None:
        return {"updated": 0, "unread_count": 0}
    target_ids = [str(x).strip() for x in (ids or []) if str(x).strip()] if ids else None
    updated = 0
    col = getattr(repo, "notifications_col", None)
    if col is not None:
        try:
            q = _mongo_visibility_query(username, is_admin, include_hidden)
            q["read"] = {"$ne": True}
            if target_ids is not None:
                q["id"] = {"$in": target_ids}
            res_u = await col.update_many(q, {"$set": {"read": True}})
            updated = int(getattr(res_u, "modified_count", 0) or 0)
            if updated > 0:
                await _bump_version(app=app, broker=broker)
            summary = await list_server_notifications(
                repo, username=username, is_admin=is_admin, include_hidden=include_hidden, limit=1
            )
            return {"updated": updated, "unread_count": summary["unread_count"]}
        except Exception as exc:
            logger.debug("Collection mark_notifications_read fallback: %s", exc)

    target_set = set(target_ids) if target_ids is not None else None
    async with _NOTIF_LOCK:
        doc = await repo.get_setting(_NOTIFICATIONS_SETTING_KEY) or {}
        items: List[Dict[str, Any]] = [dict(x) for x in (doc.get("items") or [])]
        for it in items:
            if not _is_visible_to(it, username, is_admin, include_hidden):
                continue
            if target_set is not None and it.get("id") not in target_set:
                continue
            if not it.get("read"):
                it["read"] = True
                updated += 1
        if updated > 0:
            await repo.save_setting(_NOTIFICATIONS_SETTING_KEY, {"items": items})
    if updated > 0:
        await _bump_version(app=app, broker=broker)
    res = await list_server_notifications(
        repo,
        username=username,
        is_admin=is_admin,
        include_hidden=include_hidden,
    )
    return {"updated": updated, "unread_count": res["unread_count"]}


async def clear_server_notifications(
    repo: Any,
    *,
    username: str,
    is_admin: bool,
    include_hidden: bool = False,
    app: Any = None,
    broker: Any = None,
) -> Dict[str, Any]:
    """Atomically delete all notifications visible to the caller (preserving other users' or hidden items)."""
    if repo is None:
        return {"cleared": 0}
    cleared = 0
    col = getattr(repo, "notifications_col", None)
    if col is not None:
        try:
            q = _mongo_visibility_query(username, is_admin, include_hidden)
            res_d = await col.delete_many(q)
            cleared = int(getattr(res_d, "deleted_count", 0) or 0)
            if cleared > 0:
                await _bump_version(app=app, broker=broker)
            return {"cleared": cleared}
        except Exception as exc:
            logger.debug("Collection clear_server_notifications fallback: %s", exc)

    async with _NOTIF_LOCK:
        doc = await repo.get_setting(_NOTIFICATIONS_SETTING_KEY) or {}
        items: List[Dict[str, Any]] = list(doc.get("items") or [])
        kept: List[Dict[str, Any]] = []
        for it in items:
            if _is_visible_to(it, username, is_admin, include_hidden):
                cleared += 1
            else:
                kept.append(it)
        if cleared > 0:
            await repo.save_setting(_NOTIFICATIONS_SETTING_KEY, {"items": kept})
    if cleared > 0:
        await _bump_version(app=app, broker=broker)
    return {"cleared": cleared}
