"""MongoDB-persisted playback health telemetry & bandwidth analytics for Cloud Cinema.

Survives container restarts via the indexed ``playback_events`` collection (90-day TTL),
while retaining an in-memory ring buffer fallback for zero-dependency tests.
"""

from collections import deque
from datetime import datetime, timedelta, timezone
import logging
import threading
import time
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("driveconnector.analytics")


def _compute_metrics_from_events(
    events: List[Dict[str, Any]],
    *,
    window_days: int = 7,
    persisted: bool = False,
    active_hls_streams: int = 0,
    transfers: Optional[Dict[str, Dict[str, Any]]] = None,
    extra_bandwidth_mbs: float = 0.0,
) -> Dict[str, Any]:
    startups = sorted(
        int(e["startup_ms"])
        for e in events
        if isinstance(e.get("startup_ms"), (int, float)) and e["startup_ms"] > 0
    )
    avg_startup = round(sum(startups) / len(startups)) if startups else 0
    p95_idx = int(len(startups) * 0.95) - 1 if startups else 0
    p95_startup = startups[max(0, min(len(startups) - 1, p95_idx))] if startups else 0

    # Count actual play starts (not standalone mid-play rebuffer pings)
    total_plays = sum(
        1
        for e in events
        if e.get("startup_ms") is not None or (int(e.get("rebuffer_count") or 0) == 0 and not e.get("error_message"))
    )
    total_rebuffers = sum(int(e.get("rebuffer_count") or 0) for e in events)
    total_errors = sum(1 for e in events if e.get("error_message"))

    # Platform breakdown (Web vs Android)
    platform_buckets: Dict[str, Dict[str, Any]] = {
        "web": {"plays": 0, "startups": [], "rebuffers": 0, "errors": 0},
        "android": {"plays": 0, "startups": [], "rebuffers": 0, "errors": 0},
    }
    daily_buckets: Dict[str, Dict[str, Any]] = {}

    for e in events:
        plat = "android" if str(e.get("platform") or "").lower() == "android" else "web"
        pb = platform_buckets[plat]
        is_play = e.get("startup_ms") is not None or (
            int(e.get("rebuffer_count") or 0) == 0 and not e.get("error_message")
        )
        if is_play:
            pb["plays"] += 1
        if isinstance(e.get("startup_ms"), (int, float)) and e["startup_ms"] > 0:
            pb["startups"].append(int(e["startup_ms"]))
        pb["rebuffers"] += int(e.get("rebuffer_count") or 0)
        if e.get("error_message"):
            pb["errors"] += 1

        ts_str = str(e.get("timestamp") or "")
        day_key = ts_str[:10] if len(ts_str) >= 10 else ""
        if day_key:
            dbk = daily_buckets.setdefault(
                day_key,
                {"date": day_key, "plays": 0, "startups": [], "rebuffers": 0, "errors": 0},
            )
            if is_play:
                dbk["plays"] += 1
            if isinstance(e.get("startup_ms"), (int, float)) and e["startup_ms"] > 0:
                dbk["startups"].append(int(e["startup_ms"]))
            dbk["rebuffers"] += int(e.get("rebuffer_count") or 0)
            if e.get("error_message"):
                dbk["errors"] += 1

    by_platform = {
        k: {
            "plays": v["plays"],
            "avg_startup_ms": round(sum(v["startups"]) / len(v["startups"])) if v["startups"] else 0,
            "rebuffers": v["rebuffers"],
            "errors": v["errors"],
        }
        for k, v in platform_buckets.items()
    }

    daily_trend = [
        {
            "date": d["date"],
            "plays": d["plays"],
            "avg_startup_ms": round(sum(d["startups"]) / len(d["startups"])) if d["startups"] else 0,
            "rebuffers": d["rebuffers"],
            "errors": d["errors"],
        }
        for d in sorted(daily_buckets.values(), key=lambda x: x["date"])[-14:]
    ]

    active_dl = 0
    bandwidth_mbs = max(0.0, float(extra_bandwidth_mbs or 0.0))
    for t in (transfers or {}).values():
        if t.get("status") in {"DOWNLOADING", "PROCESSING", "UPLOADING"}:
            active_dl += 1
            bandwidth_mbs += float(t.get("speed_mbs") or 0.0)

    # Newest 10 events cleanly stripped of BSON datetimes
    sorted_recent = sorted(events, key=lambda x: str(x.get("timestamp") or ""), reverse=True)[:10]
    recent_clean = [
        {
            "username": str(e.get("username") or "user"),
            "video_id": str(e.get("video_id") or ""),
            "startup_ms": e.get("startup_ms"),
            "rebuffer_count": int(e.get("rebuffer_count") or 0),
            "error_message": e.get("error_message"),
            "quality": str(e.get("quality") or "auto"),
            "platform": str(e.get("platform") or "web"),
            "timestamp": str(e.get("timestamp") or ""),
        }
        for e in sorted_recent
    ]

    return {
        "total_plays": total_plays,
        "avg_startup_ms": avg_startup,
        "p95_startup_ms": p95_startup,
        "total_rebuffers": total_rebuffers,
        "total_errors": total_errors,
        "active_hls_streams": max(0, int(active_hls_streams)),
        "active_transfers": active_dl,
        "bandwidth_mbs": round(bandwidth_mbs, 2),
        "window_days": window_days,
        "persisted": persisted,
        "by_platform": by_platform,
        "daily_trend": daily_trend,
        "recent_events": recent_clean,
    }


class PlaybackAnalyticsStore:
    """Thread-safe playback telemetry store backed by MongoDB (with in-memory fallback)."""

    def __init__(self, max_events: int = 500) -> None:
        self._events: Deque[Dict[str, Any]] = deque(maxlen=max_events)
        self._lock = threading.Lock()
        self._recent_streams: Dict[str, float] = {}
        self._stream_byte_samples: Deque[Tuple[float, int]] = deque(maxlen=4096)

    def record_stream_activity(self, stream_key: str, bytes_sent: int = 0) -> None:
        """Track a live direct/cloud HTTP stream session and its transferred bytes."""
        now = time.monotonic()
        key = str(stream_key or "").strip()
        with self._lock:
            if key:
                self._recent_streams[key] = now
            if bytes_sent > 0:
                self._stream_byte_samples.append((now, int(bytes_sent)))
            # Opportunistic pruning
            cutoff_streams = now - 20.0
            if len(self._recent_streams) > 64:
                self._recent_streams = {k: ts for k, ts in self._recent_streams.items() if ts >= cutoff_streams}
            cutoff_bw = now - 10.0
            while self._stream_byte_samples and self._stream_byte_samples[0][0] < cutoff_bw:
                self._stream_byte_samples.popleft()

    def live_stream_stats(self, active_window_sec: float = 20.0, bw_window_sec: float = 10.0) -> Tuple[int, float]:
        """Return (recent_active_direct_streams, streaming_bandwidth_mbs) over rolling windows."""
        now = time.monotonic()
        cutoff_streams = now - max(1.0, active_window_sec)
        cutoff_bw = now - max(1.0, bw_window_sec)
        with self._lock:
            self._recent_streams = {k: ts for k, ts in self._recent_streams.items() if ts >= cutoff_streams}
            active_count = len(self._recent_streams)
            while self._stream_byte_samples and self._stream_byte_samples[0][0] < cutoff_bw:
                self._stream_byte_samples.popleft()
            if not self._stream_byte_samples:
                return active_count, 0.0
            total_bytes = sum(b for _, b in self._stream_byte_samples)
            oldest_ts = self._stream_byte_samples[0][0]
            span = max(1.0, min(bw_window_sec, now - oldest_ts + 0.5))
            return active_count, round((total_bytes / span) / (1024 * 1024), 2)

    def record_event(
        self,
        *,
        username: str,
        video_id: str,
        startup_ms: Optional[float] = None,
        rebuffer_count: int = 0,
        error_message: Optional[str] = None,
        quality: str = "auto",
        platform: str = "web",
    ) -> Dict[str, Any]:
        now_dt = datetime.now(timezone.utc)
        entry: Dict[str, Any] = {
            "username": str(username or "anonymous"),
            "video_id": str(video_id or ""),
            "startup_ms": max(0, int(startup_ms)) if startup_ms is not None else None,
            "rebuffer_count": max(0, int(rebuffer_count or 0)),
            "error_message": str(error_message or "").strip()[:200] or None,
            "quality": str(quality or "auto").strip()[:24],
            "platform": "android" if str(platform).lower() == "android" else "web",
            "timestamp": now_dt.isoformat(),
        }
        with self._lock:
            self._events.append(entry)
        return entry

    async def record_event_persistent(
        self,
        repo: Any,
        *,
        username: str,
        video_id: str,
        startup_ms: Optional[float] = None,
        rebuffer_count: int = 0,
        error_message: Optional[str] = None,
        quality: str = "auto",
        platform: str = "web",
    ) -> Dict[str, Any]:
        entry = self.record_event(
            username=username,
            video_id=video_id,
            startup_ms=startup_ms,
            rebuffer_count=rebuffer_count,
            error_message=error_message,
            quality=quality,
            platform=platform,
        )
        col = getattr(repo, "playback_events_col", None) if repo is not None else None
        if col is not None:
            try:
                doc = dict(entry)
                doc["created_at_dt"] = datetime.now(timezone.utc)
                await col.insert_one(doc)
            except Exception as exc:
                logger.debug("Could not persist playback telemetry to MongoDB: %s", exc)
        return entry

    def summary(
        self,
        *,
        days: int = 7,
        active_hls_streams: int = 0,
        transfers: Optional[Dict[str, Dict[str, Any]]] = None,
        extra_bandwidth_mbs: float = 0.0,
    ) -> Dict[str, Any]:
        with self._lock:
            events: List[Dict[str, Any]] = list(self._events)
        if days > 0:
            cutoff_iso = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            events = [e for e in events if str(e.get("timestamp") or "") >= cutoff_iso]
        return _compute_metrics_from_events(
            events,
            window_days=days,
            persisted=False,
            active_hls_streams=active_hls_streams,
            transfers=transfers,
            extra_bandwidth_mbs=extra_bandwidth_mbs,
        )

    async def summary_persistent(
        self,
        repo: Any,
        *,
        days: int = 7,
        active_hls_streams: int = 0,
        transfers: Optional[Dict[str, Dict[str, Any]]] = None,
        extra_bandwidth_mbs: float = 0.0,
    ) -> Dict[str, Any]:
        col = getattr(repo, "playback_events_col", None) if repo is not None else None
        if col is not None:
            try:
                query: Dict[str, Any] = {}
                if days > 0:
                    query["created_at_dt"] = {"$gte": datetime.now(timezone.utc) - timedelta(days=days)}
                cursor = col.find(query, {"_id": 0, "created_at_dt": 0}).sort("created_at_dt", -1).limit(5000)
                docs = [dict(d) for d in await cursor.to_list(length=5000) if isinstance(d, dict)]
                return _compute_metrics_from_events(
                    docs,
                    window_days=days,
                    persisted=True,
                    active_hls_streams=active_hls_streams,
                    transfers=transfers,
                    extra_bandwidth_mbs=extra_bandwidth_mbs,
                )
            except Exception as exc:
                logger.debug("Mongo playback analytics fallback to memory: %s", exc)

        return self.summary(
            days=days,
            active_hls_streams=active_hls_streams,
            transfers=transfers,
            extra_bandwidth_mbs=extra_bandwidth_mbs,
        )

    async def purge_admin_events(self, repo: Any, admin_usernames: Set[str]) -> int:
        """Delete any playback telemetry events recorded for admin accounts from memory and MongoDB."""
        admins = {str(u).strip().lower() for u in (admin_usernames or set()) if str(u).strip()}
        if not admins:
            return 0
        removed = 0
        with self._lock:
            before = len(self._events)
            kept = [e for e in self._events if str(e.get("username") or "").strip().lower() not in admins]
            removed += before - len(kept)
            self._events = deque(kept, maxlen=self._events.maxlen)
        col = getattr(repo, "playback_events_col", None) if repo is not None else None
        if col is not None:
            try:
                # Match case-insensitively across known admin usernames
                exact_variants = list(admins | {u.upper() for u in admins} | {u.capitalize() for u in admins})
                res = await col.delete_many({"username": {"$in": exact_variants}})
                removed += int(getattr(res, "deleted_count", 0) or 0)
            except Exception as exc:
                logger.debug("Could not purge admin playback telemetry from MongoDB: %s", exc)
        return removed

    async def clear_events_persistent(self, repo: Any) -> int:
        """Delete all recorded playback telemetry events from memory and MongoDB."""
        with self._lock:
            mem_count = len(self._events)
            self._events.clear()
        db_count = 0
        col = getattr(repo, "playback_events_col", None) if repo is not None else None
        if col is not None:
            try:
                res = await col.delete_many({})
                db_count = int(getattr(res, "deleted_count", 0) or 0)
            except Exception as exc:
                logger.debug("Could not clear playback telemetry from MongoDB: %s", exc)
        return max(db_count, mem_count)

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


playback_analytics = PlaybackAnalyticsStore()
