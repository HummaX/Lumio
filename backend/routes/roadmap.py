"""Interactive 1-Year Product Roadmap API — persisted custom items, status overrides, votes, and comments."""

import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

try:
    from backend.auth import get_current_user, require_admin
    from backend.database import get_repository
except ImportError:
    from auth import get_current_user, require_admin
    from database import get_repository

router = APIRouter(prefix="/api/roadmap", tags=["roadmap"])

ROADMAP_META_SETTING_KEY = "roadmap_meta_v1"
ROADMAP_COMMENTS_FALLBACK_KEY = "roadmap_comments_fallback_v1"

_META_LOCK: Optional[asyncio.Lock] = None
_META_LOCK_LOOP: Optional[asyncio.AbstractEventLoop] = None


def _get_meta_lock() -> asyncio.Lock:
    global _META_LOCK, _META_LOCK_LOOP
    loop = asyncio.get_running_loop()
    if _META_LOCK is None or _META_LOCK_LOOP is not loop:
        _META_LOCK = asyncio.Lock()
        _META_LOCK_LOOP = loop
    return _META_LOCK

VALID_QUARTERS = {"Q1", "Q2", "Q3", "Q4"}
VALID_TYPES = {"feature", "upgrade", "migration"}
VALID_PRIORITIES = {"P0", "P1", "P2", "Research"}
VALID_STATUSES = {"planned", "in_progress", "shipped", "under_review", "deferred"}
VALID_COMMENT_TAGS = {"note", "idea", "priority", "question", "blocker"}


class RoadmapItemCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=160)
    quarter: str = Field("Q1", max_length=8)
    month: int = Field(1, ge=1, le=12)
    track: str = Field("Streaming & Playback", min_length=2, max_length=80)
    type: str = Field("feature", max_length=24)
    priority: str = Field("P1", max_length=16)
    status: str = Field("planned", max_length=24)
    summary: str = Field("", max_length=800)
    deliverables: List[str] = Field(default_factory=list, max_length=25)


class RoadmapItemUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=160)
    quarter: Optional[str] = Field(None, max_length=8)
    month: Optional[int] = Field(None, ge=1, le=12)
    track: Optional[str] = Field(None, min_length=2, max_length=80)
    type: Optional[str] = Field(None, max_length=24)
    priority: Optional[str] = Field(None, max_length=16)
    status: Optional[str] = Field(None, max_length=24)
    summary: Optional[str] = Field(None, max_length=800)
    deliverables: Optional[List[str]] = Field(None, max_length=25)
    admin_note: Optional[str] = Field(None, max_length=500)


class RoadmapCommentCreateRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=1500)
    tag: str = Field("note", max_length=24)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _load_meta(repo: Any) -> Dict[str, Any]:
    raw = await repo.get_setting(ROADMAP_META_SETTING_KEY)
    doc = dict(raw) if isinstance(raw, dict) else {}
    return {
        "custom_items": list(doc.get("custom_items") or []) if isinstance(doc.get("custom_items"), list) else [],
        "overrides": dict(doc.get("overrides") or {}) if isinstance(doc.get("overrides"), dict) else {},
        "votes": dict(doc.get("votes") or {}) if isinstance(doc.get("votes"), dict) else {},
    }


async def _save_meta(repo: Any, meta: Dict[str, Any]) -> None:
    await repo.save_setting(
        ROADMAP_META_SETTING_KEY,
        {
            "custom_items": meta.get("custom_items", []),
            "overrides": meta.get("overrides", {}),
            "votes": meta.get("votes", {}),
        },
    )


async def _list_comments(repo: Any) -> List[Dict[str, Any]]:
    col = getattr(repo, "roadmap_comments_col", None)
    if col is not None:
        try:
            cursor = col.find({}, {"_id": 0}).sort("created_at", 1).limit(5000)
            return [dict(c) for c in await cursor.to_list(length=5000) if isinstance(c, dict)]
        except Exception:
            pass
    fallback = await repo.get_setting(ROADMAP_COMMENTS_FALLBACK_KEY)
    if isinstance(fallback, dict) and isinstance(fallback.get("items"), list):
        return [dict(c) for c in fallback["items"] if isinstance(c, dict)]
    return []


async def _insert_comment(repo: Any, comment: Dict[str, Any]) -> Dict[str, Any]:
    col = getattr(repo, "roadmap_comments_col", None)
    if col is not None:
        try:
            doc = dict(comment)
            await col.insert_one(doc)
            doc.pop("_id", None)
            return doc
        except Exception:
            pass
    existing = await _list_comments(repo)
    existing.append(dict(comment))
    await repo.save_setting(ROADMAP_COMMENTS_FALLBACK_KEY, {"items": existing[-5000:]})
    return dict(comment)


async def _delete_comment(repo: Any, comment_id: str, username: str, is_admin: bool) -> bool:
    col = getattr(repo, "roadmap_comments_col", None)
    if col is not None:
        try:
            found = await col.find_one({"comment_id": comment_id}, {"_id": 0})
            if not found:
                return False
            if not is_admin and str(found.get("author_username") or "").lower() != username.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only delete your own comments.",
                )
            res = await col.delete_one({"comment_id": comment_id})
            return bool(res.deleted_count)
        except HTTPException:
            raise
        except Exception:
            pass
    existing = await _list_comments(repo)
    target = next((c for c in existing if c.get("comment_id") == comment_id), None)
    if target is None:
        return False
    if not is_admin and str(target.get("author_username") or "").lower() != username.lower():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own comments.",
        )
    kept = [c for c in existing if c.get("comment_id") != comment_id]
    await repo.save_setting(ROADMAP_COMMENTS_FALLBACK_KEY, {"items": kept})
    return True


async def _delete_comments_for_item(repo: Any, item_id: str) -> None:
    col = getattr(repo, "roadmap_comments_col", None)
    if col is not None:
        try:
            await col.delete_many({"item_id": item_id})
            return
        except Exception:
            pass
    existing = await _list_comments(repo)
    kept = [c for c in existing if c.get("item_id") != item_id]
    await repo.save_setting(ROADMAP_COMMENTS_FALLBACK_KEY, {"items": kept})


@router.get("/state")
async def get_roadmap_state(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return custom roadmap items, admin status overrides, vote counts, and comments grouped by item_id."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    meta = await _load_meta(repo)
    comments = await _list_comments(repo)
    username = str(current_user.get("username") or "").strip().lower()

    comments_by_item: Dict[str, List[Dict[str, Any]]] = {}
    for c in comments:
        iid = str(c.get("item_id") or "")
        if iid:
            comments_by_item.setdefault(iid, []).append(c)

    votes_summary: Dict[str, Dict[str, Any]] = {}
    for iid, voters in (meta.get("votes") or {}).items():
        clean_voters = [str(v).strip().lower() for v in (voters or []) if str(v).strip()]
        votes_summary[str(iid)] = {
            "count": len(clean_voters),
            "voted": username in clean_voters,
        }

    return {
        "custom_items": meta.get("custom_items", []),
        "overrides": meta.get("overrides", {}),
        "votes": votes_summary,
        "comments_by_item": comments_by_item,
        "total_comments": len(comments),
    }


@router.post("/items")
async def create_roadmap_item(
    payload: RoadmapItemCreateRequest,
    request: Request,
    admin_user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Create a new custom feature, upgrade, or migration on the 1-Year Roadmap (Admin only)."""
    quarter = payload.quarter.strip().upper()
    if quarter not in VALID_QUARTERS:
        raise HTTPException(status_code=400, detail=f"Invalid quarter. Must be one of {sorted(VALID_QUARTERS)}.")
    item_type = payload.type.strip().lower()
    if item_type not in VALID_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid type. Must be one of {sorted(VALID_TYPES)}.")
    priority = payload.priority.strip()
    if priority not in VALID_PRIORITIES:
        raise HTTPException(status_code=400, detail=f"Invalid priority. Must be one of {sorted(VALID_PRIORITIES)}.")
    item_status = payload.status.strip().lower()
    if item_status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of {sorted(VALID_STATUSES)}.")

    repo = getattr(request.app.state, "repository", None) or get_repository()
    deliverables = [d.strip() for d in (payload.deliverables or []) if str(d).strip()][:25]
    item = {
        "id": f"custom-{uuid.uuid4().hex[:10]}",
        "title": payload.title.strip(),
        "quarter": quarter,
        "month": int(payload.month),
        "track": payload.track.strip(),
        "type": item_type,
        "priority": priority,
        "status": item_status,
        "summary": payload.summary.strip(),
        "deliverables": deliverables,
        "is_custom": True,
        "created_by": str(admin_user.get("username") or "admin"),
        "created_at": _now_iso(),
    }
    async with _get_meta_lock():
        meta = await _load_meta(repo)
        meta["custom_items"].insert(0, item)
        await _save_meta(repo, meta)
    return {"item": item}


@router.patch("/items/{item_id}")
async def update_roadmap_item(
    item_id: str,
    payload: RoadmapItemUpdateRequest,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Update status, target quarter/month, priority, or admin note on any seeded or custom roadmap item."""
    clean_id = item_id.strip()[:80]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid roadmap item_id.")

    patch: Dict[str, Any] = {}
    if payload.quarter is not None:
        q = payload.quarter.strip().upper()
        if q not in VALID_QUARTERS:
            raise HTTPException(status_code=400, detail="Invalid quarter.")
        patch["quarter"] = q
    if payload.month is not None:
        patch["month"] = int(payload.month)
    if payload.type is not None:
        t = payload.type.strip().lower()
        if t not in VALID_TYPES:
            raise HTTPException(status_code=400, detail="Invalid type.")
        patch["type"] = t
    if payload.priority is not None:
        p = payload.priority.strip()
        if p not in VALID_PRIORITIES:
            raise HTTPException(status_code=400, detail="Invalid priority.")
        patch["priority"] = p
    if payload.status is not None:
        s = payload.status.strip().lower()
        if s not in VALID_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid status.")
        patch["status"] = s
    if payload.title is not None:
        patch["title"] = payload.title.strip()
    if payload.track is not None:
        patch["track"] = payload.track.strip()
    if payload.summary is not None:
        patch["summary"] = payload.summary.strip()
    if payload.deliverables is not None:
        patch["deliverables"] = [d.strip() for d in payload.deliverables if str(d).strip()][:25]
    if payload.admin_note is not None:
        patch["admin_note"] = payload.admin_note.strip()

    if not patch:
        raise HTTPException(status_code=400, detail="No valid fields provided to update.")

    patch["updated_at"] = _now_iso()
    repo = getattr(request.app.state, "repository", None) or get_repository()
    async with _get_meta_lock():
        meta = await _load_meta(repo)

        # Update custom item directly if it's custom; otherwise save override for seeded roadmap item
        matched_custom = False
        for idx, ci in enumerate(meta["custom_items"]):
            if str(ci.get("id")) == clean_id:
                meta["custom_items"][idx] = {**ci, **patch}
                matched_custom = True
                break
        if not matched_custom:
            existing_override = dict(meta["overrides"].get(clean_id) or {})
            existing_override.update(patch)
            meta["overrides"][clean_id] = existing_override

        await _save_meta(repo, meta)
    return {"item_id": clean_id, "updated": patch}


@router.delete("/items/{item_id}")
async def delete_roadmap_item(
    item_id: str,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Delete a custom roadmap item and its comments (Admin only)."""
    clean_id = item_id.strip()[:80]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    async with _get_meta_lock():
        meta = await _load_meta(repo)
        before = len(meta["custom_items"])
        meta["custom_items"] = [ci for ci in meta["custom_items"] if str(ci.get("id")) != clean_id]
        if len(meta["custom_items"]) == before:
            raise HTTPException(status_code=404, detail="Custom roadmap item not found.")
        meta["votes"].pop(clean_id, None)
        await _save_meta(repo, meta)
    await _delete_comments_for_item(repo, clean_id)
    return {"deleted": True, "item_id": clean_id}


@router.post("/items/{item_id}/comments")
async def add_roadmap_comment(
    item_id: str,
    payload: RoadmapCommentCreateRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Post a comment, idea, or note on any roadmap item (persisted in MongoDB; zero IP/device tracking)."""
    clean_id = item_id.strip()[:80]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid roadmap item_id.")
    tag = payload.tag.strip().lower()
    if tag not in VALID_COMMENT_TAGS:
        tag = "note"
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Comment body cannot be empty.")

    repo = getattr(request.app.state, "repository", None) or get_repository()
    comment = {
        "comment_id": f"rc-{uuid.uuid4().hex[:12]}",
        "item_id": clean_id,
        "author_username": str(current_user.get("username") or "user"),
        "author_display_name": str(current_user.get("display_name") or current_user.get("username") or "User"),
        "author_role": str(current_user.get("role") or "member"),
        "author_avatar": str(current_user.get("avatar") or ""),
        "tag": tag,
        "body": body,
        "created_at": _now_iso(),
    }
    saved = await _insert_comment(repo, comment)
    return {"comment": saved}


@router.delete("/comments/{comment_id}")
async def remove_roadmap_comment(
    comment_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete a roadmap comment (comment author or Admin)."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = str(current_user.get("username") or "")
    is_admin = str(current_user.get("role") or "").lower() == "admin"
    deleted = await _delete_comment(repo, comment_id.strip(), username, is_admin)
    if not deleted:
        raise HTTPException(status_code=404, detail="Comment not found.")
    return {"deleted": True, "comment_id": comment_id}


@router.post("/items/{item_id}/vote")
async def toggle_roadmap_vote(
    item_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Toggle a priority upvote on a roadmap item for the signed-in user."""
    clean_id = item_id.strip()[:80]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid roadmap item_id.")
    username = str(current_user.get("username") or "").strip().lower()
    repo = getattr(request.app.state, "repository", None) or get_repository()
    async with _get_meta_lock():
        meta = await _load_meta(repo)
        voters = [str(v).strip().lower() for v in (meta["votes"].get(clean_id) or []) if str(v).strip()]
        if username in voters:
            voters = [v for v in voters if v != username]
            voted = False
        else:
            voters.append(username)
            voted = True
        meta["votes"][clean_id] = voters
        await _save_meta(repo, meta)
    return {"item_id": clean_id, "count": len(voters), "voted": voted}
