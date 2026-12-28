"""MongoDB, RAM-cache, and disk/Drive persistence store for AI-generated subtitle tracks & CU usage."""

import asyncio
from datetime import datetime, timezone
import logging
from pathlib import Path
import re
import time
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    from backend.config import settings
except ImportError:  # pragma: no cover
    from config import settings  # type: ignore

logger = logging.getLogger("driveconnector.subtitle_store")

_TRACKS_SETTING_KEY = "lumio_subtitle_tracks_v1"
_CU_USAGE_SETTING_KEY = "lumio_colab_cu_usage_v1"
_GPU_CU_PER_HOUR: Dict[str, float] = {
    "T4": 1.96,
    "L4": 4.82,
    "A100": 11.77,
    "G4": 11.77,
    "H100": 16.50,
}
_MEMORY_TRACKS: List[Dict[str, Any]] = []
_MEMORY_CU_USAGE: List[Dict[str, Any]] = []
_TS_LINE_RE = re.compile(
    r"(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})"
)


def get_subtitles_storage_dir(source_type: str = "") -> Path:
    base = Path(settings.STORAGE_DIR).resolve() / "subtitles"
    if source_type in ("drive", "vault", "local"):
        base = base / source_type
    base.mkdir(parents=True, exist_ok=True)
    return base


def _ts_parts_to_ms(h_str: Optional[str], m_str: str, s_str: str, ms_str: str) -> int:
    h = int(h_str.rstrip(":")) if h_str else 0
    return ((h * 3600) + (int(m_str) * 60) + int(s_str)) * 1000 + int(ms_str)


def parse_subtitles_to_cues(raw_text: str) -> List[Dict[str, Any]]:
    """Parse WebVTT or SRT text into normalized [{ start_ms, end_ms, text }] cues."""
    lines = (raw_text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    cues: List[Dict[str, Any]] = []
    i = 0
    n = len(lines)
    while i < n:
        m = _TS_LINE_RE.search(lines[i])
        if not m:
            i += 1
            continue
        start_ms = _ts_parts_to_ms(m.group(1), m.group(2), m.group(3), m.group(4))
        end_ms = _ts_parts_to_ms(m.group(5), m.group(6), m.group(7), m.group(8))
        i += 1
        text_lines: List[str] = []
        while i < n and lines[i].strip() != "":
            # Strip basic VTT tags like <i>, <c>, etc.
            cleaned = re.sub(r"<[^>]+>", "", lines[i]).strip()
            if cleaned:
                text_lines.append(cleaned)
            i += 1
        txt = "\n".join(text_lines).strip()
        if txt:
            cues.append({"start_ms": start_ms, "end_ms": max(start_ms + 200, end_ms), "text": txt})
    return cues


_CU_LOCK = asyncio.Lock()
_TRACKS_LOCK = asyncio.Lock()


def _public_job_view(job: Dict[str, Any]) -> Dict[str, Any]:
    """Return a sanitized copy of a subtitle job safe for API responses (strips server paths & internal IDs)."""
    return {
        k: v
        for k, v in job.items()
        if k not in ("local_path", "drive_account_id")
    }


async def record_cu_usage(repo: Any, entry: Dict[str, Any]) -> None:
    """Persist per-job Colab GPU runtime & estimated Compute Unit usage to MongoDB."""
    col = getattr(repo, "colab_usage_col", None) if repo is not None else None
    if col is not None:
        try:
            doc = dict(entry)
            doc.setdefault("timestamp", datetime.now(timezone.utc).isoformat())
            await col.insert_one(doc)
            return
        except Exception as exc:
            logger.debug("Falling back from colab_usage_logs collection: %s", exc)

    async with _CU_LOCK:
        rows: List[Dict[str, Any]] = []
        if repo is not None:
            try:
                doc = await repo.get_setting(_CU_USAGE_SETTING_KEY)
                if isinstance(doc, dict) and isinstance(doc.get("runs"), list):
                    rows = [dict(r) for r in doc["runs"] if isinstance(r, dict)]
            except Exception:
                rows = [dict(r) for r in _MEMORY_CU_USAGE]
        else:
            rows = [dict(r) for r in _MEMORY_CU_USAGE]

        rows.insert(0, dict(entry))
        rows = rows[:100]
        _MEMORY_CU_USAGE.clear()
        _MEMORY_CU_USAGE.extend(rows)
        if repo is not None:
            try:
                await repo.save_setting(_CU_USAGE_SETTING_KEY, {"runs": rows})
            except Exception as exc:
                logger.debug("Could not persist CU usage log: %s", exc)


async def get_cu_usage_summary(
    repo: Any,
    *,
    status_filter: str = "all",
    page: int = 1,
    limit: int = 10,
) -> Dict[str, Any]:
    """Aggregate Colab Compute Unit usage by GPU, account, and paginated/filtered recent runs."""
    rows: List[Dict[str, Any]] = []
    col = getattr(repo, "colab_usage_col", None) if repo is not None else None
    if col is not None:
        try:
            cursor = col.find({}, {"_id": 0}).sort("timestamp", -1).limit(2000)
            rows = [dict(r) for r in await cursor.to_list(length=2000) if isinstance(r, dict)]
        except Exception:
            rows = []
    if not rows and repo is not None:
        try:
            doc = await repo.get_setting(_CU_USAGE_SETTING_KEY)
            if isinstance(doc, dict) and isinstance(doc.get("runs"), list):
                rows = [dict(r) for r in doc["runs"] if isinstance(r, dict)]
        except Exception:
            rows = [dict(r) for r in _MEMORY_CU_USAGE]
    elif not rows:
        rows = [dict(r) for r in _MEMORY_CU_USAGE]

    total_runtime = 0.0
    total_cu = 0.0
    done_jobs = 0
    failed_jobs = 0
    by_gpu: Dict[str, Dict[str, Any]] = {}
    by_account: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        st = str(r.get("status") or "").strip().upper()
        if st == "COMPLETED":
            done_jobs += 1
        elif st in ("FAILED", "CANCELLED"):
            failed_jobs += 1
        rt = float(r.get("runtime_seconds") or 0.0)
        cu = float(r.get("cu_estimated") or 0.0)
        gpu = str(r.get("gpu_tier") or "T4").upper()
        acct = str(r.get("account_email") or r.get("account_id") or "default")
        total_runtime += rt
        total_cu += cu
        g = by_gpu.setdefault(gpu, {"gpu_tier": gpu, "jobs": 0, "runtime_seconds": 0.0, "cu_estimated": 0.0})
        g["jobs"] += 1
        g["runtime_seconds"] = round(g["runtime_seconds"] + rt, 1)
        g["cu_estimated"] = round(g["cu_estimated"] + cu, 4)
        a = by_account.setdefault(acct, {"account": acct, "jobs": 0, "runtime_seconds": 0.0, "cu_estimated": 0.0})
        a["jobs"] += 1
        a["runtime_seconds"] = round(a["runtime_seconds"] + rt, 1)
        a["cu_estimated"] = round(a["cu_estimated"] + cu, 4)

    raw_filter = (status_filter or "all").strip().lower()
    if raw_filter in ("done", "completed", "success"):
        norm_filter = "done"
        filtered_rows = [r for r in rows if str(r.get("status") or "").strip().upper() == "COMPLETED"]
    elif raw_filter in ("failed", "error", "cancelled"):
        norm_filter = "failed"
        filtered_rows = [
            r for r in rows if str(r.get("status") or "").strip().upper() in ("FAILED", "CANCELLED")
        ]
    else:
        norm_filter = "all"
        filtered_rows = rows

    safe_limit = max(1, min(100, int(limit or 10)))
    filtered_total = len(filtered_rows)
    total_pages = max(1, (filtered_total + safe_limit - 1) // safe_limit)
    safe_page = max(1, min(int(page or 1), total_pages))
    start_idx = (safe_page - 1) * safe_limit
    page_rows = filtered_rows[start_idx : start_idx + safe_limit]

    return {
        "total_jobs": len(rows),
        "done_jobs": done_jobs,
        "failed_jobs": failed_jobs,
        "total_runtime_seconds": round(total_runtime, 1),
        "total_cu_estimated": round(total_cu, 3),
        "gpu_rates_per_hour": dict(_GPU_CU_PER_HOUR),
        "by_gpu": sorted(by_gpu.values(), key=lambda x: x["cu_estimated"], reverse=True),
        "by_account": sorted(by_account.values(), key=lambda x: x["cu_estimated"], reverse=True),
        "status_filter": norm_filter,
        "page": safe_page,
        "limit": safe_limit,
        "filtered_total": filtered_total,
        "total_pages": total_pages,
        "recent_runs": page_rows,
    }


async def load_subtitle_tracks(repo: Any) -> List[Dict[str, Any]]:
    if repo is not None:
        try:
            doc = await repo.get_setting(_TRACKS_SETTING_KEY)
            if isinstance(doc, dict) and isinstance(doc.get("tracks"), list):
                return [dict(t) for t in doc["tracks"] if isinstance(t, dict)]
        except Exception as exc:
            logger.debug("Could not load subtitle tracks from DB: %s", exc)
    return [dict(t) for t in _MEMORY_TRACKS]


_SUBTITLED_IDS_CACHE: Dict[Tuple[int, Tuple[str, ...], str, bool], Tuple[float, Set[str]]] = {}
_SUBTITLED_IDS_CACHE_TTL = 60.0


def _invalidate_subtitled_ids_cache() -> None:
    _SUBTITLED_IDS_CACHE.clear()


async def save_subtitle_tracks(repo: Any, tracks: List[Dict[str, Any]]) -> None:
    clean = [dict(t) for t in tracks]
    _MEMORY_TRACKS.clear()
    _MEMORY_TRACKS.extend(clean)
    _invalidate_subtitled_ids_cache()
    if repo is not None:
        try:
            await repo.save_setting(_TRACKS_SETTING_KEY, {"tracks": clean})
        except Exception as exc:
            logger.warning("Could not persist subtitle tracks to MongoDB: %s", exc)


async def get_subtitled_source_ids(
    repo: Any,
    *,
    source_types: List[str],
    owner_username: Optional[str] = None,
    is_admin: bool = False,
) -> Set[str]:
    """Return the set of source_ids that have a valid subtitle track (RAM-cached + lightweight Atlas projection)."""
    clean_types = sorted({t for t in source_types if t in ("drive", "vault", "local")})
    if not clean_types:
        return set()

    cache_key = (id(repo), tuple(clean_types), "" if is_admin else str(owner_username or ""), bool(is_admin))
    now = time.monotonic()
    cached = _SUBTITLED_IDS_CACHE.get(cache_key)
    if cached is not None and (now - cached[0]) < _SUBTITLED_IDS_CACHE_TTL:
        return set(cached[1])

    docs: List[Dict[str, Any]] = []
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            q: Dict[str, Any] = {"source_type": {"$in": clean_types}}
            if not is_admin and owner_username:
                q["owner_username"] = owner_username
            # Exclude 1-2 MB vtt_content/srt_content blobs on Atlas list queries for <15ms lookups
            cursor = col.find(q, {"_id": 0, "source_id": 1, "vtt_path": 1, "srt_path": 1, "cue_count": 1})
            docs = [dict(d) for d in await cursor.to_list(length=5000)]
        except Exception:
            docs = []
    if not docs:
        all_tracks = await load_subtitle_tracks(repo)
        for t in all_tracks:
            st = t.get("source_type")
            if st not in clean_types:
                continue
            track_owner = str(t.get("owner_username") or "").strip()
            if not is_admin and owner_username and (not track_owner or track_owner != owner_username):
                continue
            docs.append(t)

    def _resolve_valid_ids(rows: List[Dict[str, Any]]) -> Set[str]:
        out: Set[str] = set()
        for d in rows:
            sid = str(d.get("source_id") or "").strip()
            if not sid or sid in out:
                continue
            if int(d.get("cue_count") or 0) > 0:
                out.add(sid)
                continue
            if str(d.get("vtt_content") or "").strip() or str(d.get("srt_content") or "").strip():
                out.add(sid)
                continue
            for key in ("vtt_path", "srt_path"):
                raw = str(d.get(key) or "").strip()
                if raw:
                    try:
                        p = Path(raw)
                        if p.is_file() and p.stat().st_size > 0:
                            out.add(sid)
                            break
                    except OSError:
                        pass
        return out

    result = await asyncio.to_thread(_resolve_valid_ids, docs)
    if len(_SUBTITLED_IDS_CACHE) > 200:
        _SUBTITLED_IDS_CACHE.clear()
    _SUBTITLED_IDS_CACHE[cache_key] = (now, set(result))
    return result


async def list_tracks_for_source(
    repo: Any,
    *,
    source_type: str,
    source_id: str,
    owner_username: Optional[str] = None,
    is_admin: bool = False,
) -> List[Dict[str, Any]]:
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            q: Dict[str, Any] = {"source_type": source_type, "source_id": source_id}
            if not is_admin and owner_username:
                q["owner_username"] = owner_username
            cursor = col.find(q, {"_id": 0}).sort("created_at", -1)
            return [dict(d) for d in await cursor.to_list(length=50)]
        except Exception as exc:
            logger.debug("subtitle_tracks_col list fallback: %s", exc)
    all_tracks = await load_subtitle_tracks(repo)
    out = []
    for t in all_tracks:
        if t.get("source_type") != source_type or t.get("source_id") != source_id:
            continue
        track_owner = str(t.get("owner_username") or "").strip()
        if not is_admin and owner_username and (not track_owner or track_owner != owner_username):
            continue
        out.append(t)
    out.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return out


async def get_subtitle_track_by_id(repo: Any, track_id: str) -> Optional[Dict[str, Any]]:
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            doc = await col.find_one({"track_id": track_id}, {"_id": 0})
            if doc:
                return dict(doc)
        except Exception:
            pass
    for t in await load_subtitle_tracks(repo):
        if t.get("track_id") == track_id:
            return t
    return None


async def delete_subtitle_track(repo: Any, track_id: str) -> bool:
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            target = await col.find_one({"track_id": track_id}, {"_id": 0})
            if not target:
                return False
            for key in ("srt_path", "vtt_path"):
                p = target.get(key)
                if p:
                    try:
                        Path(p).unlink(missing_ok=True)
                    except OSError:
                        pass
            await col.delete_one({"track_id": track_id})
            _invalidate_subtitled_ids_cache()
            return True
        except Exception as exc:
            logger.debug("subtitle_tracks_col delete fallback: %s", exc)
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        target = next((t for t in tracks if t.get("track_id") == track_id), None)
        if not target:
            return False
        for key in ("srt_path", "vtt_path"):
            p = target.get(key)
            if p:
                try:
                    Path(p).unlink(missing_ok=True)
                except OSError:
                    pass
        remaining = [t for t in tracks if t.get("track_id") != track_id]
        await save_subtitle_tracks(repo, remaining)
        return True


async def delete_tracks_for_source(repo: Any, source_ids: Set[str]) -> int:
    """Remove all saved subtitle tracks and disk files belonging to deleted video IDs."""
    clean_ids = {str(sid).strip() for sid in (source_ids or set()) if str(sid).strip()}
    if not clean_ids:
        return 0
    removed = 0
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            q = {"source_type": {"$in": ["local", "vault"]}, "source_id": {"$in": list(clean_ids)}}
            docs = await col.find(q, {"_id": 0}).to_list(length=500)
            for doc in docs:
                for key in ("srt_path", "vtt_path"):
                    p = doc.get(key)
                    if p:
                        try:
                            Path(p).unlink(missing_ok=True)
                        except OSError:
                            pass
            if docs:
                await col.delete_many(q)
                _invalidate_subtitled_ids_cache()
                removed = len(docs)
            return removed
        except Exception as exc:
            logger.debug("subtitle_tracks_col bulk delete fallback: %s", exc)
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        kept: List[Dict[str, Any]] = []
        for t in tracks:
            if t.get("source_type") in ("local", "vault") and str(t.get("source_id") or "") in clean_ids:
                for key in ("srt_path", "vtt_path"):
                    p = t.get(key)
                    if p:
                        try:
                            Path(p).unlink(missing_ok=True)
                        except OSError:
                            pass
                removed += 1
            else:
                kept.append(t)
        if removed:
            await save_subtitle_tracks(repo, kept)
    return removed


async def migrate_tracks_source_type(repo: Any, source_id: str, from_type: str, to_type: str) -> int:
    """Update subtitle tracks' source_type when a video moves between Library ('local') and Vault ('vault')."""
    clean_id = str(source_id or "").strip()
    if not clean_id or from_type == to_type or from_type not in ("local", "vault") or to_type not in ("local", "vault"):
        return 0
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            res = await col.update_many(
                {"source_type": from_type, "source_id": clean_id},
                {"$set": {"source_type": to_type}},
            )
            _invalidate_subtitled_ids_cache()
            return int(getattr(res, "modified_count", 0) or 0)
        except Exception as exc:
            logger.debug("subtitle_tracks_col migrate fallback: %s", exc)
    updated = 0
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        for t in tracks:
            if t.get("source_type") == from_type and str(t.get("source_id") or "") == clean_id:
                t["source_type"] = to_type
                updated += 1
        if updated:
            await save_subtitle_tracks(repo, tracks)
    return updated


_MAX_DB_SUBTITLE_BYTES = 2 * 1024 * 1024  # 2 MB safety cap per track in MongoDB


def ensure_subtitle_track_on_disk(track: Dict[str, Any]) -> bool:
    """Verify subtitle file exists on disk, auto-rehydrating from MongoDB vtt_content/srt_content on a new server."""
    if not isinstance(track, dict):
        return False
    has_existing = False
    for key in ("vtt_path", "srt_path"):
        raw = str(track.get(key) or "").strip()
        if raw:
            try:
                p = Path(raw)
                if p.is_file() and p.stat().st_size > 0:
                    has_existing = True
            except OSError:
                pass
    if has_existing:
        return True

    rehydrated = False
    for content_key, path_key, suffix in (
        ("vtt_content", "vtt_path", ".vtt"),
        ("srt_content", "srt_path", ".srt"),
    ):
        text = str(track.get(content_key) or "")
        if not text.strip():
            continue
        raw_path = str(track.get(path_key) or "").strip()
        if not raw_path:
            st = str(track.get("source_type") or "local").strip().lower()
            if st not in ("drive", "vault", "local"):
                st = "local"
            tid = str(track.get("track_id") or "track").strip()
            raw_path = str(Path(settings.storage_dir) / "subtitles" / st / f"{tid}{suffix}")
            track[path_key] = raw_path
        try:
            dest = Path(raw_path)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(text, encoding="utf-8")
            rehydrated = True
        except OSError as exc:
            logger.debug("Could not rehydrate %s to %s: %s", content_key, raw_path, exc)
    return rehydrated


def _attach_db_subtitle_content(track_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Attach .vtt/.srt text content onto track_doc before saving to MongoDB so subtitles survive server migrations."""
    doc = dict(track_doc)
    for content_key, path_key in (("vtt_content", "vtt_path"), ("srt_content", "srt_path")):
        if doc.get(content_key):
            continue
        raw_path = str(doc.get(path_key) or "").strip()
        if not raw_path:
            continue
        try:
            p = Path(raw_path)
            if p.is_file() and 0 < p.stat().st_size <= _MAX_DB_SUBTITLE_BYTES:
                doc[content_key] = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            pass
    return doc


async def backup_vault_subtitle_to_drive(repo: Any, track_doc: Dict[str, Any]) -> Optional[str]:
    """Best-effort backup of a Vault subtitle (.vtt) into the user's Google Drive 'SubtitleVault' folder."""
    if str(track_doc.get("source_type") or "").strip().lower() != "vault":
        return None
    if track_doc.get("drive_vtt_file_id"):
        return str(track_doc["drive_vtt_file_id"])
    owner_u = str(track_doc.get("owner_username") or "").strip()
    if not owner_u or not ensure_subtitle_track_on_disk(track_doc):
        return None
    vtt_p = Path(str(track_doc.get("vtt_path") or ""))
    if not vtt_p.is_file():
        return None
    provider = None
    try:
        try:
            from backend.transfer_jobs import build_cloud_provider
        except ImportError:
            from transfer_jobs import build_cloud_provider  # type: ignore
        provider = await build_cloud_provider(settings, owner_u, repo=repo)
        if provider is None or not hasattr(provider, "find_or_create_folder") or not hasattr(provider, "upload_file"):
            return None
        folder_id = await provider.find_or_create_folder("SubtitleVault")
        base_stem = Path(str(track_doc.get("title") or track_doc.get("source_id") or track_doc.get("track_id"))).stem
        sub_name = f"{base_stem}.{track_doc.get('language') or 'en'}.vtt"
        res = await provider.upload_file(vtt_p, filename=sub_name, folder_id=folder_id, mime_type="text/vtt")
        fid = str((res or {}).get("id") or "").strip()
        if fid:
            col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
            tid = str(track_doc.get("track_id") or "")
            if col is not None and tid:
                try:
                    await col.update_one(
                        {"track_id": tid},
                        {"$set": {"drive_vtt_file_id": fid, "drive_folder": "SubtitleVault"}},
                    )
                except Exception:
                    pass
            else:
                async with _TRACKS_LOCK:
                    tracks = await load_subtitle_tracks(repo)
                    changed = False
                    for t in tracks:
                        if t.get("track_id") == tid:
                            t["drive_vtt_file_id"] = fid
                            t["drive_folder"] = "SubtitleVault"
                            changed = True
                            break
                    if changed:
                        await save_subtitle_tracks(repo, tracks)
            logger.info("Backed up Vault subtitle '%s' to Google Drive SubtitleVault (%s)", sub_name, fid)
            return fid
    except Exception as exc:
        logger.debug("SubtitleVault Drive backup skipped for %s: %s", track_doc.get("track_id"), exc)
    finally:
        if provider is not None and hasattr(provider, "close"):
            try:
                await provider.close()
            except Exception:
                pass
    return None


async def upsert_subtitle_track(repo: Any, track_doc: Dict[str, Any]) -> None:
    """Atomically replace any existing track for the same (source, task) and persist."""
    track_doc = _attach_db_subtitle_content(track_doc)
    is_drive_src = str(track_doc.get("source_type") or "").strip().lower() == "drive"
    col = getattr(repo, "subtitle_tracks_col", None) if repo is not None else None
    if col is not None:
        try:
            match_q: Dict[str, Any] = {
                "source_type": track_doc["source_type"],
                "source_id": track_doc["source_id"],
                "task": track_doc["task"],
            }
            if is_drive_src and track_doc.get("owner_username"):
                match_q["owner_username"] = track_doc["owner_username"]
            old_docs = await col.find(match_q, {"_id": 0}).to_list(length=50)
            for old in old_docs:
                if old.get("track_id") == track_doc.get("track_id"):
                    continue
                for key in ("srt_path", "vtt_path"):
                    p = old.get(key)
                    if p and p != track_doc.get(key):
                        try:
                            Path(p).unlink(missing_ok=True)
                        except OSError:
                            pass
            if old_docs:
                await col.delete_many(match_q)
            await col.replace_one({"track_id": track_doc["track_id"]}, dict(track_doc), upsert=True)
            _invalidate_subtitled_ids_cache()
            return
        except Exception as exc:
            logger.warning("subtitle_tracks_col upsert fallback: %s", exc)
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        kept: List[Dict[str, Any]] = []
        for old in tracks:
            same_owner = (not is_drive_src) or (old.get("owner_username") == track_doc.get("owner_username"))
            if (
                old.get("source_type") == track_doc["source_type"]
                and old.get("source_id") == track_doc["source_id"]
                and old.get("task") == track_doc["task"]
                and same_owner
            ):
                if old.get("track_id") != track_doc.get("track_id"):
                    for key in ("srt_path", "vtt_path"):
                        p = old.get(key)
                        if p and p != track_doc.get(key):
                            try:
                                Path(p).unlink(missing_ok=True)
                            except OSError:
                                pass
                continue
            kept.append(old)
        kept.insert(0, track_doc)
        await save_subtitle_tracks(repo, kept)


