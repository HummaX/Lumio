"""Health check, system telemetry, and storage breakdown routes."""

import asyncio
from datetime import datetime
import os
import shutil
import time
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

try:
    from backend.auth import decode_access_token, device_session_store, require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.observability import metrics_registry
    from backend.routes.health_storage import (
        _STORAGE_CACHE,
        _dir_size_bytes,
        _get_build_metadata,
        compute_storage_breakdown,
        evict_oldest_drive_backed_local_files,
        get_storage_evict_status,
        invalidate_storage_cache,
        save_storage_evict_policy,
    )
except ImportError:
    from auth import decode_access_token, device_session_store, require_admin
    from config import settings as global_settings
    from database import get_repository
    from observability import metrics_registry
    from routes.health_storage import (  # type: ignore
        _STORAGE_CACHE,
        _dir_size_bytes,
        _get_build_metadata,
        compute_storage_breakdown,
        evict_oldest_drive_backed_local_files,
        get_storage_evict_status,
        invalidate_storage_cache,
        save_storage_evict_policy,
    )


class StoragePolicyUpdateRequest(BaseModel):
    enabled: Optional[bool] = None
    threshold_pct: Optional[int] = Field(default=None, ge=50, le=95)

router = APIRouter(prefix="/api", tags=["health"])
APP_START_TIME = time.time()

# Prime psutil CPU baseline once at import so the very first /api/health call reports real CPU %
try:
    import psutil as _psutil_prime
    _psutil_prime.cpu_percent(interval=None)
except Exception:
    pass


async def fetch_go_streamer_health() -> Dict[str, Any]:
    """Shared go-streamer /healthz poller used by both /api/health and /api/media/admin/analytics."""
    streamer_url = (os.getenv("GO_STREAMER_URL") or "").strip().rstrip("/")
    if not streamer_url:
        return {"engine": "python-fastapi", "status": "connected", "active_streams": 0, "bandwidth_mbs": 0.0}
    try:
        import httpx

        async with httpx.AsyncClient(timeout=0.4) as client:
            s_resp = await client.get(f"{streamer_url}/healthz")
            if s_resp.status_code == 200:
                s_data = s_resp.json() or {}
                return {
                    "engine": s_data.get("engine") or "go-streamer",
                    "status": s_data.get("status") or "connected",
                    "bytes_served": int(s_data.get("bytes_served") or 0),
                    "direct_serves": int(s_data.get("direct_serves") or 0),
                    "proxied_fallbacks": int(s_data.get("proxied_fallbacks") or 0),
                    "active_streams": max(
                        int(s_data.get("active_streams") or 0),
                        int(s_data.get("recent_active_streams") or 0),
                    ),
                    "bandwidth_mbs": round(max(0.0, float(s_data.get("bandwidth_mbs") or 0.0)), 2),
                }
            return {"engine": "go-streamer", "status": f"http_{s_resp.status_code}", "active_streams": 0, "bandwidth_mbs": 0.0}
    except Exception:
        return {"engine": "go-streamer", "status": "unreachable", "active_streams": 0, "bandwidth_mbs": 0.0}


@router.get("/health")
@router.head("/health")
async def health_check(request: Request) -> Any:
    """Liveness probe reporting service status, uptime, storage, and host telemetry."""
    if request.method == "HEAD":
        from fastapi.responses import Response as PlainResponse
        return PlainResponse(content=b"", status_code=200)

    uptime = time.time() - APP_START_TIME
    app_settings = getattr(request.app.state, "settings", None) or global_settings

    storage_dir = app_settings.storage_dir
    storage_stats = {"total_bytes": 0, "used_bytes": 0, "free_bytes": 0, "percent_free": 100.0}
    try:
        if await asyncio.to_thread(storage_dir.exists):
            usage = await asyncio.to_thread(shutil.disk_usage, storage_dir)
            total, free, used = usage.total, usage.free, usage.used
            percent_free = round((free / total) * 100, 2) if total > 0 else 0.0
            storage_stats = {
                "total_bytes": total,
                "used_bytes": used,
                "free_bytes": free,
                "percent_free": percent_free,
            }
    except Exception:
        pass

    repo = getattr(request.app.state, "repository", None) or get_repository()
    db_status = "connected" if repo is not None else "unavailable"
    repo_cls = type(repo).__name__.lower() if repo is not None else "none"
    if "mongo" in repo_cls:
        db_backend = "mongodb"
    elif "memory" in repo_cls:
        db_backend = "memory"
    else:
        db_backend = repo_cls

    media_count = 0
    if repo is not None:
        try:
            try:
                _, media_count = await repo.list_videos(skip=0, limit=1, include_hidden=True)
            except TypeError:
                _, media_count = await repo.list_videos(skip=0, limit=1)
        except Exception:
            db_status = "disconnected"

    # Only admin callers (or DISABLE_AUTH test/dev mode) receive full host, Colab, and storage telemetry.
    is_admin_caller = bool(getattr(app_settings, "DISABLE_AUTH", False))
    if not is_admin_caller:
        raw_tok = ""
        auth_hdr = (request.headers.get("authorization") or "").strip()
        if auth_hdr.lower().startswith("bearer "):
            raw_tok = auth_hdr[7:].strip()
        if not raw_tok:
            raw_tok = (request.cookies.get("access_token") or "").strip()
        if raw_tok:
            try:
                try:
                    payload = decode_access_token(raw_tok)
                except Exception:
                    payload = decode_access_token(raw_tok, secret_key=app_settings.JWT_SECRET_KEY)
                sid = str(payload.get("sid") or "")
                revoked = bool(sid and await device_session_store.is_revoked(sid))
                is_admin_caller = bool(
                    not revoked
                    and payload
                    and payload.get("sub")
                    and str(payload.get("role") or "").strip().lower() == "admin"
                )
            except Exception:
                is_admin_caller = False
    if not is_admin_caller:
        return {
            "status": "healthy" if db_status == "connected" else "degraded",
            "version": "2.1.0",
            "database": db_status,
            "uptime_seconds": round(uptime, 2),
        }

    system_stats: Dict[str, Any] = {
        "cpu_percent": 0.0,
        "ram_percent": 0.0,
        "ram_used_gb": 0.0,
        "ram_total_gb": 0.0,
        "budget": app_settings.resource_budget_summary(),
    }
    try:
        import psutil
        vm = psutil.virtual_memory()
        cpu_pct = float(psutil.cpu_percent(interval=None))
        if cpu_pct == 0.0:
            cpu_pct = float(await asyncio.to_thread(psutil.cpu_percent, 0.1))
        system_stats = {
            "cpu_percent": round(cpu_pct, 1),
            "ram_percent": round(vm.percent, 1),
            "ram_used_gb": round(vm.used / (1024 ** 3), 2),
            "ram_total_gb": round(vm.total / (1024 ** 3), 2),
            "budget": app_settings.resource_budget_summary(),
        }
    except Exception:
        pass

    broker = getattr(request.app.state, "transfer_broker", None)
    use_redis = bool(getattr(broker, "use_redis", False))

    streamer_info = await fetch_go_streamer_health()

    colab_ai_info: Optional[Dict[str, Any]] = None
    try:
        try:
            from backend.colab_ai_accounts import list_ai_accounts_and_settings
            from backend.subtitle_queue import subtitle_queue_manager
        except ImportError:
            from colab_ai_accounts import list_ai_accounts_and_settings  # type: ignore
            from subtitle_queue import subtitle_queue_manager  # type: ignore
        ai_data = await list_ai_accounts_and_settings(repo)
        accts = ai_data.get("accounts") or []
        active_acct = next((a for a in accts if a.get("is_active")), accts[0] if accts else None)
        colab_ai_info = {
            "connected_accounts": len(accts),
            "active_email": (active_acct or {}).get("email") or (active_acct or {}).get("label") or "",
            "compute_units": (active_acct or {}).get("cached_compute_units"),
            "token_status": (active_acct or {}).get("token_status") or ("disconnected" if not active_acct else "connected"),
            "gpu_preference": ai_data.get("gpu_preference") or "auto_best",
            "active_jobs": len(subtitle_queue_manager.active_job_ids()),
            "interrupted_jobs": len(subtitle_queue_manager.get_interrupted_batch()),
        }
    except Exception:
        colab_ai_info = None

    return {
        "status": "healthy",
        "version": "2.1.0",
        "timestamp": datetime.utcnow().isoformat(),
        "uptime_seconds": round(uptime, 2),
        "database": db_status,
        "db_backend": db_backend,
        "media_count": media_count,
        "queue": {"backend": "redis" if use_redis else "memory", "redis_connected": use_redis},
        "streamer": streamer_info,
        "colab_ai": colab_ai_info,
        "storage_path": str(storage_dir),
        "storage": storage_stats,
        "system": system_stats,
        "build": await asyncio.to_thread(_get_build_metadata),
    }


@router.get("/health/storage-breakdown", dependencies=[Depends(require_admin)])
async def get_storage_breakdown(request: Request) -> Dict[str, Any]:
    """Return disk breakdown across videos, metadata/sprites, database, and cloud cache."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await compute_storage_breakdown(app_settings, repo)


@router.get("/health/storage-policy", dependencies=[Depends(require_admin)])
async def get_storage_policy(request: Request) -> Dict[str, Any]:
    """Return the optional 85% auto-evict Drive-backed disk guard policy and reclaimable summary."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await get_storage_evict_status(repo, app_settings)


@router.post("/health/storage-policy", dependencies=[Depends(require_admin)])
async def update_storage_policy(
    payload: StoragePolicyUpdateRequest,
    request: Request,
) -> Dict[str, Any]:
    """Enable/disable or tune the optional 85% auto-evict Drive-backed disk guard."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    await save_storage_evict_policy(
        repo,
        enabled=payload.enabled,
        threshold_pct=payload.threshold_pct,
    )
    return await get_storage_evict_status(repo, app_settings)


@router.post("/health/storage-evict", dependencies=[Depends(require_admin)])
async def run_storage_evict_now(request: Request) -> Dict[str, Any]:
    """Manually convert non-Vault Google-Drive-backed local copies back to Cloud-Only to free SSD space."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await evict_oldest_drive_backed_local_files(repo, app_settings, force=True)


@router.get("/health/live")
async def liveness_probe() -> Dict[str, str]:
    """Lightweight container liveness probe."""
    return {"status": "alive"}


@router.get("/health/ready")
async def readiness_probe(request: Request) -> Any:
    """Readiness probe checking DB repository, storage path writability, and Redis queue."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    db_ok = repo is not None
    if db_ok:
        try:
            await repo.list_videos(skip=0, limit=1)
        except Exception:
            db_ok = False

    storage_ok = False
    try:
        storage_dir = app_settings.storage_dir
        storage_dir.mkdir(parents=True, exist_ok=True)
        storage_ok = storage_dir.is_dir()
    except Exception:
        storage_ok = False

    broker = getattr(request.app.state, "transfer_broker", None)
    redis_ok = True
    if getattr(broker, "redis_url", ""):
        redis_ok = bool(getattr(broker, "use_redis", False))

    ready = db_ok and storage_ok
    payload = {
        "status": "ready" if ready else "degraded",
        "checks": {
            "database": db_ok,
            "storage": storage_ok,
            "redis": redis_ok,
        },
    }
    return JSONResponse(payload, status_code=200 if ready else 503)


@router.get("/metrics", include_in_schema=False, dependencies=[Depends(require_admin)])
async def prometheus_metrics() -> PlainTextResponse:
    """Expose Prometheus text exposition format metrics."""
    return PlainTextResponse(
        content=metrics_registry.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


__all__ = [
    "router",
    "APP_START_TIME",
    "_STORAGE_CACHE",
    "_dir_size_bytes",
    "_get_build_metadata",
    "invalidate_storage_cache",
]
