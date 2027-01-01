"""FastAPI Application Factory for Lumio.

Enables zero-dependency isolated testing with pure in-memory fixtures
and clean dependency injection.
"""

from contextlib import asynccontextmanager
import asyncio
from datetime import datetime
import hmac
import logging
from pathlib import Path
import time
from typing import Any, Optional
import uuid

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.auth import (
    _lookup_user_for_request,
    compute_internal_streamer_secret,
    device_session_store,
    get_current_user_flexible,
    rate_limiter,
    refresh_token_store,
    sync_jwt_secret_with_db,
    sync_site_domain_with_db,
    user_has_permission,
    web_code_store,
)
from backend.config import Settings, settings as global_settings
from backend.database import (
    AbstractMediaRepository,
    InMemoryMediaRepository,
    MongoMediaRepository,
    close_db,
    get_repository,
    init_db,
    set_repository,
)
import backend.drive_catalog as drive_catalog
from backend.hls_manager import HLSSessionManager
from backend.legal_pages import PRIVACY_POLICY_HTML, TERMS_OF_SERVICE_HTML
from backend.media_enrichment import backfill_missing_networks
from backend.metadata import resolve_metadata_asset, validate_storage_path, validate_video_id
from backend.streaming import get_media_mime_type
from backend.observability import configure_logging, init_sentry_if_configured, metrics_registry
from backend.providers.base import StorageProvider
from backend.providers.local import LocalFileSystemProvider
from backend.redis_queue import TransferJobBroker
from backend.routes.auth import router as auth_router
from backend.routes.client_sessions import router as client_sessions_router
from backend.routes.health import router as health_router
from backend.routes.media import (
    auto_reset_catalog_on_new_server,
    reconcile_catalog_with_disk,
    recover_interrupted_jobs,
    router as media_router,
)
from backend.routes.playlists import router as playlists_router
from backend.routes.roadmap import router as roadmap_router
from backend.routes.discover import recover_torrent_transfers_on_startup, router as discover_router
from backend.routes.subtitles import admin_ai_router, subtitles_router
from backend.colab_ai_accounts import hydrate_all_profiles_on_boot
from backend.subtitle_queue import (
    purge_stale_subtitle_transfers,
    subtitle_queue_manager,
    sweep_orphaned_colab_sessions,
)
from backend.routes.sync import (
    _purge_disconnected_drive_videos,
    files_media_router as sync_files_media_router,
    oauth_callback_router as sync_oauth_callback_router,
    router as sync_router,
)

logger = logging.getLogger("driveconnector")


def create_app(
    settings: Optional[Settings] = None,
    db: Optional[Any] = None,
    storage_provider: Optional[StorageProvider] = None,
    drive_client: Optional[Any] = None,
    testing: bool = False,
) -> FastAPI:
    """Instantiate and configure FastAPI application with modular routers and DI."""
    app_settings = settings or global_settings
    if not testing:
        app_settings.validate_runtime()
        configure_logging(
            getattr(app_settings, "LOG_LEVEL", "INFO"),
            getattr(app_settings, "LOG_FORMAT", "text"),
        )
        init_sentry_if_configured(
            getattr(app_settings, "SENTRY_DSN", ""),
            getattr(app_settings, "ENVIRONMENT", "production"),
        )

    # 1. Initialize and attach persistence repository immediately to state
    if db is not None:
        if isinstance(db, AbstractMediaRepository):
            repo = db
        elif hasattr(db, "find_one") or hasattr(db, "collection"):
            repo = InMemoryMediaRepository()
        elif hasattr(db, "__getitem__"):
            repo = MongoMediaRepository(db)
        else:
            repo = InMemoryMediaRepository()
    elif testing:
        repo = InMemoryMediaRepository()
        refresh_token_store.attach_repository(None)
        device_session_store.attach_repository(None)
    else:
        repo = get_repository()

    set_repository(repo)

    # 2. Storage Provider Setup
    if storage_provider is not None:
        provider = storage_provider
    else:
        provider = LocalFileSystemProvider(app_settings.videos_dir)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        auto_sync_task = None
        network_backfill_task = None
        try:
            await app.state.transfer_broker.connect()
            if app.state.transfer_broker.use_redis and app.state.transfer_broker.redis is not None:
                rate_limiter.attach_redis(app.state.transfer_broker.redis)
                refresh_token_store.attach_redis(app.state.transfer_broker.redis)
                web_code_store.attach_redis(app.state.transfer_broker.redis)
                device_session_store.attach_redis(app.state.transfer_broker.redis)
        except Exception as e:
            logger.info(f"Transfer broker notice: {e}")
        if not testing and db is None:
            try:
                await init_db()
                app.state.repository = get_repository()
            except Exception as e:
                logger.error(f"Failed to initialize MongoDB: {e}")
                raise

            try:
                await sync_jwt_secret_with_db(app.state.repository, app_settings)
            except Exception as e:
                logger.warning(f"JWT secret DB sync notice: {e}")

            try:
                resolved_domain = await sync_site_domain_with_db(app.state.repository)
                if resolved_domain:
                    app.state.site_domain = resolved_domain
            except Exception as e:
                logger.warning(f"Site domain DB sync notice: {e}")

            try:
                from backend.routes.discover_routes.wireguard import restore_wireguard_config_from_db

                await restore_wireguard_config_from_db(app.state.repository, app_settings)
            except Exception as e:
                logger.warning(f"WireGuard DB restore notice: {e}")

            device_session_store.attach_repository(app.state.repository)
            refresh_token_store.attach_repository(app.state.repository)

            async def _run_once_migration(migration_key: str, coro_fn) -> bool:
                """Run a one-time legacy cleanup strictly once per database."""
                try:
                    state = await app.state.repository.get_setting("completed_migrations") or {}
                    if isinstance(state, dict) and state.get(migration_key):
                        return False
                except Exception:
                    state = {}
                await coro_fn()
                try:
                    updated = dict(state) if isinstance(state, dict) else {}
                    updated[migration_key] = datetime.utcnow().isoformat()
                    await app.state.repository.save_setting("completed_migrations", updated)
                except Exception:
                    pass
                return True

            auto_reset: dict = {}
            try:
                auto_reset = await auto_reset_catalog_on_new_server(
                    app.state.repository,
                    app_settings,
                    transfers=app.state.transfers,
                )
                if auto_reset.get("status") == "migrated_reset":
                    logger.warning(
                        "New server detected (%s -> %s): auto-reset catalog (%d old videos & %d continue-watching entries cleared); users and Google Drive data preserved",
                        auto_reset.get("previous_instance_id"),
                        auto_reset.get("instance_id"),
                        auto_reset.get("deleted_videos", 0),
                        auto_reset.get("cleared_continue_watching", 0),
                    )
                elif auto_reset.get("status") == "registered":
                    logger.info("Registered server instance fingerprint %s", auto_reset.get("instance_id"))
            except Exception as e:
                logger.warning(f"Server fingerprint catalog check notice: {e}")

            try:
                async def _dedup_sessions():
                    collapsed = await device_session_store.consolidate_duplicates()
                    if collapsed:
                        logger.info("One-time migration consolidated %d duplicate device login sessions", collapsed)
                await _run_once_migration("device_session_dedup_v1", _dedup_sessions)
            except Exception as e:
                logger.debug(f"Device session consolidation notice: {e}")

            try:
                await drive_catalog.load_drive_config_from_db()
            except Exception as e:
                logger.info(f"Drive config restore notice: {e}")

            try:
                hydrated_ai = await hydrate_all_profiles_on_boot(app.state.repository)
                if hydrated_ai:
                    logger.info("Hydrated %d Colab AI account profile(s) from MongoDB", hydrated_ai)
                await _run_once_migration(
                    "stale_subtitle_transfers_v1",
                    lambda: purge_stale_subtitle_transfers(app.state.transfer_broker, app.state.transfers),
                )
                await subtitle_queue_manager.load_interrupted_batch_on_boot(app.state.repository)
                await app.state.transfer_broker.prune_finished_transfers(max_finished=40, max_age_hours=24.0)
                asyncio.create_task(sweep_orphaned_colab_sessions(app.state.repository))
            except Exception as e:
                logger.info(f"Colab AI startup restore notice: {e}")

            try:
                from backend.routes.media_routes.recovery import repair_existing_non_faststart_mp4s
                async def _faststart_once():
                    asyncio.create_task(repair_existing_non_faststart_mp4s(app_settings))
                await _run_once_migration("faststart_mp4_repair_v1", _faststart_once)
            except Exception as e:
                logger.debug(f"Faststart startup task notice: {e}")

            # 1) Re-attach active qBittorrent transfers FIRST so recovery/reconcile do not delete them
            try:
                recovered_torrents = await recover_torrent_transfers_on_startup(app)
                if recovered_torrents:
                    logger.info("Re-attached %d in-flight cloud downloads", recovered_torrents)
            except Exception as e:
                logger.info(f"Download startup recovery notice: {e}")

            # 2) Hydrate active Redis-worker transfer IDs so startup recovery skips live worker jobs
            active_redis_ids: set[str] = set()
            try:
                broker = getattr(app.state, "transfer_broker", None)
                if broker is not None and hasattr(broker, "get_active_processing_video_ids"):
                    active_redis_ids = await broker.get_active_processing_video_ids()
                    for rid in active_redis_ids:
                        app.state.transfers.setdefault(rid, {"video_id": rid, "status": "DOWNLOADING"})
            except Exception as e:
                logger.debug("Redis active ID hydration notice: %s", e)

            # 3) Recover interrupted jobs (skipping live qBittorrent & Redis-worker video IDs)
            try:
                recovery = await recover_interrupted_jobs(
                    app.state.repository, app_settings, app.state.transfers, resume_metadata=True
                )
                if any(recovery.values()):
                    logger.info("Startup recovery summary: %s", recovery)
            except Exception as e:
                logger.warning(f"Startup recovery notice: {e}")

            # 4) Reconcile catalog with disk LAST
            try:
                reconciled = await reconcile_catalog_with_disk(
                    app.state.repository,
                    app_settings,
                    active_transfers=app.state.transfers,
                )
                if reconciled.get("pruned_orphans") or reconciled.get("downgraded_cloud"):
                    logger.info(
                        "Startup catalog reconciliation: pruned %d orphan records, downgraded %d missing cloud cache items",
                        reconciled.get("pruned_orphans", 0),
                        reconciled.get("downgraded_cloud", 0),
                    )
            except Exception as e:
                logger.warning(f"Startup catalog reconciliation notice: {e}")

            # 5) Auto-restore Drive-backed Vault videos onto the new server SSD after server change
            try:
                from backend.routes.media_routes.catalog_maintenance import (
                    restore_vault_drive_videos_on_server_change,
                )

                vault_restore = await restore_vault_drive_videos_on_server_change(
                    app.state.repository,
                    app_settings,
                    broker=app.state.transfer_broker,
                    transfers=app.state.transfers,
                    server_changed=(auto_reset.get("status") == "mismatch_preserved"),
                    instance_id=str(auto_reset.get("instance_id") or ""),
                    previous_instance_id=str(auto_reset.get("previous_instance_id") or ""),
                )
                if vault_restore.get("queued"):
                    logger.info(
                        "Auto-restoring %d Drive-backed Vault video(s) to new server",
                        vault_restore["queued"],
                    )
            except Exception as e:
                logger.warning(f"Vault Drive auto-restore notice: {e}")

            try:
                async def _purge_disconnected_once():
                    removed_cloud, _ = await _purge_disconnected_drive_videos(
                        app.state.repository,
                        getattr(app_settings, "ADMIN_USERNAME", "admin"),
                        is_admin=True,
                        include_all_cloud=False,
                    )
                    if removed_cloud:
                        logger.info("One-time cleanup removed %d disconnected Google Drive videos", removed_cloud)
                await _run_once_migration("disconnected_drive_purge_v1", _purge_disconnected_once)
            except Exception as e:
                logger.warning(f"Startup disconnected Drive cleanup notice: {e}")

        # Seed Admin User if not testing
        if not testing:
            device_session_store.attach_repository(app.state.repository)
            refresh_token_store.attach_repository(app.state.repository)
            try:
                from backend.auth import init_admin_user
                await init_admin_user(app.state.repository)
            except Exception as e:
                logger.info(f"Admin initialization notice: {e}")

            # One-time purge of historical admin IP logs, device sessions, and playback telemetry
            try:
                mig_state = await app.state.repository.get_setting("completed_migrations") or {}
                if not (isinstance(mig_state, dict) and mig_state.get("admin_privacy_purge_v1")):
                    from backend.analytics import playback_analytics
                    from backend.routes.client_sessions_store import purge_admin_client_profiles

                    admin_usernames = {str(getattr(app_settings, "ADMIN_USERNAME", "admin") or "admin").strip().lower()}
                    if hasattr(app.state.repository, "list_users"):
                        for u in await app.state.repository.list_users():
                            if str(u.get("role") or "").strip().lower() == "admin" and u.get("username"):
                                admin_usernames.add(str(u["username"]).strip().lower())
                    await device_session_store.purge_admin_sessions(admin_usernames)
                    await purge_admin_client_profiles(app.state.repository, admin_usernames)
                    await playback_analytics.purge_admin_events(app.state.repository, admin_usernames)
                    updated_mig = dict(mig_state) if isinstance(mig_state, dict) else {}
                    updated_mig["admin_privacy_purge_v1"] = datetime.utcnow().isoformat()
                    await app.state.repository.save_setting("completed_migrations", updated_mig)
            except Exception as e:
                logger.debug(f"Admin privacy log purge notice: {e}")

            async def _auto_sync_loop():
                last_runs: dict[str, float] = {}
                last_enrich = 0.0
                while True:
                    await asyncio.sleep(60)
                    try:
                        now_mono = time.monotonic()
                        if (now_mono - last_enrich) >= 300:
                            last_enrich = now_mono
                            try:
                                from backend.media_enrichment import enrich_video_record

                                unmatched, _ = await app.state.repository.list_videos(skip=0, limit=100)
                                todo = [
                                    v
                                    for v in unmatched
                                    if not v.get("imdb_id")
                                    or not v.get("poster_url")
                                    or str(v.get("poster_url") or "").startswith("/metadata/")
                                    or not v.get("media_type")
                                    or v.get("network") is None
                                ][:10]
                                for vid_doc in todo:
                                    try:
                                        await enrich_video_record(app.state.repository, vid_doc, app_settings)
                                    except Exception:
                                        pass
                            except Exception as exc:
                                logger.debug("Background auto-match notice: %s", exc)

                        sync_svc = getattr(app.state, "drive_sync_service", None)
                        if sync_svc is None:
                            sync_svc = drive_catalog.DriveCatalogService(
                                drive_service=getattr(app.state, "drive_client", None),
                                repository=app.state.repository,
                            )
                            app.state.drive_sync_service = sync_svc

                        targets: list[tuple[Optional[str], dict]] = []
                        seen_users: set[str] = set()
                        try:
                            all_users = await app.state.repository.list_users()
                        except Exception:
                            all_users = []
                        for udoc in all_users:
                            uname = str(udoc.get("username") or "").strip()
                            if not uname or uname in seen_users or udoc.get("disabled"):
                                continue
                            seen_users.add(uname)
                            ucfg = await drive_catalog.get_drive_config(username=uname)
                            targets.append((uname, ucfg))

                        global_cfg = drive_catalog.get_active_drive_config()
                        if int(global_cfg.get("auto_sync_interval_minutes") or 0) > 0:
                            targets.append((None, global_cfg))

                        for uname, cfg in targets:
                            interval = int(cfg.get("auto_sync_interval_minutes") or 0)
                            if interval <= 0:
                                continue
                            run_key = f"user:{uname}" if uname else "__global__"
                            last_ts = last_runs.get(run_key, 0.0)
                            if (now_mono - last_ts) < interval * 60:
                                continue
                            last_runs[run_key] = now_mono
                            folders = cfg.get("drive_folders") or []
                            if folders:
                                for entry in folders:
                                    fid = entry.get("folder_id")
                                    if fid:
                                        await drive_catalog.sync_drive_catalog(
                                            folder_id=fid,
                                            service_override=getattr(app.state, "drive_client", None),
                                            repo_override=app.state.repository,
                                            root_label=entry.get("name", ""),
                                            username=uname,
                                        )
                            elif cfg.get("folder_id") or cfg.get("service_account_json"):
                                if uname is None:
                                    if not sync_svc.is_syncing:
                                        await sync_svc.trigger_sync()
                                else:
                                    await drive_catalog.sync_drive_catalog(
                                        folder_id=cfg.get("folder_id"),
                                        service_override=getattr(app.state, "drive_client", None),
                                        repo_override=app.state.repository,
                                        username=uname,
                                    )
                    except asyncio.CancelledError:
                        break
                    except Exception as exc:
                        logger.warning("Auto-sync tick skipped: %s", exc)

            auto_sync_task = asyncio.create_task(_auto_sync_loop())
            network_backfill_task = asyncio.create_task(backfill_missing_networks(app.state.repository))
            app.state.hls_manager.cleanup_orphaned_dirs()
            app.state.hls_manager.start_reaper()

        yield

        # Shutdown cleanup
        if network_backfill_task is not None:
            network_backfill_task.cancel()
            try:
                await network_backfill_task
            except asyncio.CancelledError:
                pass
        try:
            await app.state.hls_manager.shutdown()
        except Exception:
            pass
        try:
            from backend.torrent_client import close_shared_qbit_client

            await close_shared_qbit_client()
        except Exception:
            pass
        if auto_sync_task is not None:
            auto_sync_task.cancel()
            try:
                await auto_sync_task
            except asyncio.CancelledError:
                pass

        dl_tasks = getattr(app.state, "download_tasks", None)
        if isinstance(dl_tasks, dict):
            for t in list(dl_tasks.values()):
                if t is not None and hasattr(t, "done") and not t.done():
                    t.cancel()
            for t in list(dl_tasks.values()):
                if t is not None and hasattr(t, "__await__"):
                    try:
                        await t
                    except (asyncio.CancelledError, Exception):
                        pass

        cloud_provider = getattr(app.state, "cloud_provider", None)
        if cloud_provider is not None and hasattr(cloud_provider, "close"):
            try:
                await cloud_provider.close()
            except Exception:
                pass
        by_user_providers = getattr(app.state, "cloud_providers_by_user", None)
        if isinstance(by_user_providers, dict):
            for u_prov in list(by_user_providers.values()):
                if u_prov is not None and hasattr(u_prov, "close"):
                    try:
                        await u_prov.close()
                    except Exception:
                        pass
        drive_file_providers = getattr(app.state, "drive_file_providers", None)
        if isinstance(drive_file_providers, dict):
            for d_prov in list(drive_file_providers.values()):
                if d_prov is not None and hasattr(d_prov, "close"):
                    try:
                        await d_prov.close()
                    except Exception:
                        pass
            drive_file_providers.clear()

        if not testing and db is None:
            try:
                await close_db()
            except Exception:
                pass
        try:
            await app.state.transfer_broker.close()
        except Exception:
            pass

    app = FastAPI(
        title="Lumio Media Server",
        description="Private personal cinema, vault, and Google Drive media studio.",
        version="2.1.0",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

    # Attach to application state immediately
    app.state.settings = app_settings
    app.state.repository = repo
    app.state.storage_provider = provider
    app.state.cloud_provider = None
    app.state.transfers = {}
    app.state.transfer_broker = TransferJobBroker(
        redis_url="" if testing else getattr(app_settings, "REDIS_URL", ""),
        transfers_mirror=app.state.transfers,
        local_concurrency=getattr(app_settings, "REDIS_WORKER_CONCURRENCY", 4),
    )
    app.state.hls_manager = HLSSessionManager(
        app_settings.hls_ram_dir,
        idle_timeout_seconds=getattr(app_settings, "HLS_SESSION_IDLE_SECONDS", 120),
        max_sessions=getattr(app_settings, "MAX_HLS_SESSIONS", 4),
    )
    if drive_client is not None:
        app.state.drive_client = drive_client

    # CORS Middleware (never combine wildcard origin with allow_credentials=True)
    allow_creds = False if app_settings.CORS_ORIGINS == ["*"] else True
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.CORS_ORIGINS,
        allow_credentials=allow_creds,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Security (CSRF for cookie-only mutations), Observability & Static Revalidation Middleware
    @app.middleware("http")
    async def observability_and_security_middleware(request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        start_ts = time.perf_counter()

        # CSRF double-submit verification for browser cookie-only API mutations
        _csrf_exempt_paths = {
            "/api/auth/token",
            "/api/auth/register",
            "/api/auth/web-code/verify",
        }
        auth_hdr = (request.headers.get("authorization") or "").strip().lower()
        is_bearer_auth = auth_hdr.startswith("bearer ")
        is_mobile_refresh = (
            request.url.path == "/api/auth/refresh"
            and (request.headers.get("x-auth-token-mode") or "").strip().lower() == "mobile"
        )
        if (
            getattr(app_settings, "CSRF_ENFORCE_COOKIE_AUTH", True)
            and request.method in ("POST", "PUT", "PATCH", "DELETE")
            and request.url.path.startswith("/api/")
            and request.url.path not in _csrf_exempt_paths
            and not is_bearer_auth
            and not is_mobile_refresh
            and "access_token" in request.cookies
        ):
            cookie_csrf = request.cookies.get("csrf_token", "")
            header_csrf = request.headers.get("X-CSRF-Token", "")
            if not cookie_csrf or not header_csrf or not hmac.compare_digest(header_csrf, cookie_csrf):
                return JSONResponse(
                    {"detail": "CSRF validation failed"},
                    status_code=status.HTTP_403_FORBIDDEN,
                    headers={"X-Request-ID": req_id},
                )

        response = await call_next(request)
        elapsed = time.perf_counter() - start_ts

        if request.url.path in ("/", "/admin", "/drive", "/docs", "/api-docs", "/roadmap") or request.url.path.startswith("/static/"):
            response.headers.setdefault("Cache-Control", "no-cache")
        response.headers.setdefault("X-Request-ID", req_id)

        try:
            raw_path = request.url.path
            safe_log_path = "/v/[redacted]" if raw_path.startswith("/v/") else raw_path
            metrics_registry.record_http_request(
                request.method, safe_log_path, response.status_code, elapsed
            )
            active_t_count = sum(
                1
                for t in (getattr(app.state, "transfers", {}) or {}).values()
                if isinstance(t, dict)
                and str(t.get("status") or "").upper() in ("QUEUED", "DOWNLOADING", "PROCESSING", "UPLOADING", "PAUSED")
            )
            metrics_registry.set_gauges(
                active_transfers=active_t_count,
                active_hls=len(getattr(getattr(app.state, "hls_manager", None), "sessions", {}) or {}),
            )
            logger.info(
                "http_request",
                extra={
                    "request_id": req_id,
                    "method": request.method,
                    "path": safe_log_path,
                    "status_code": response.status_code,
                    "duration_ms": round(elapsed * 1000.0, 2),
                },
            )
        except Exception:
            pass
        return response

    # Register modular API routers
    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(client_sessions_router)
    app.include_router(media_router)
    app.include_router(playlists_router)
    app.include_router(roadmap_router)
    app.include_router(sync_router)
    app.include_router(sync_oauth_callback_router)
    app.include_router(sync_files_media_router)
    app.include_router(discover_router)
    app.include_router(admin_ai_router)
    app.include_router(subtitles_router)

    _poster_gen_locks: dict[str, asyncio.Lock] = {}

    # Serve protected metadata assets (posters, hover previews, VTT, sprites) with tenant scoping
    @app.api_route(
        "/metadata/{video_id}/{asset_path:path}",
        methods=["GET", "HEAD"],
        include_in_schema=False,
    )
    async def serve_metadata_asset(
        video_id: str,
        asset_path: str,
        request: Request,
        current_user: dict = Depends(get_current_user_flexible),
    ):
        active_repo = getattr(request.app.state, "repository", None) or get_repository()
        video = await active_repo.get_by_id(video_id)
        is_admin = bool(
            current_user.get("role") == "admin"
            or current_user.get("username") == getattr(app_settings, "ADMIN_USERNAME", "admin")
        )
        if video is not None:
            owner = (video.get("owner_username") or "").strip()
            if not is_admin:
                if not owner or owner != current_user.get("username"):
                    return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
                if video.get("is_hidden") and not user_has_permission(current_user, "vault"):
                    return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
        elif not getattr(app_settings, "DISABLE_AUTH", False) and not is_admin:
            return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)

        target = resolve_metadata_asset(video_id, asset_path, storage_dir=app_settings.storage_dir)
        # On-demand poster thumbnail extraction for local/Vault videos missing poster.jpg on disk
        if not target.is_file() and asset_path == "poster.jpg" and video is not None:
            from backend.metadata import generate_poster
            from backend.routes.media import _resolve_local_media_path

            local_src = _resolve_local_media_path(video, app_settings)
            if local_src is not None and local_src.is_file():
                lock = _poster_gen_locks.setdefault(video_id, asyncio.Lock())
                async with lock:
                    if not target.is_file():
                        try:
                            await asyncio.to_thread(target.parent.mkdir, parents=True, exist_ok=True)
                            dur = float(video.get("duration_seconds") or 0.0)
                            offset = max(1.0, min(15.0, dur * 0.15)) if dur > 3 else 1.0
                            ok = await generate_poster(local_src, target, offset_seconds=offset)
                            if ok and not video.get("poster_url"):
                                await active_repo.update_video(
                                    video_id, {"poster_url": f"/metadata/{video_id}/poster.jpg"}
                                )
                        except Exception:
                            pass
                if len(_poster_gen_locks) > 256:
                    _poster_gen_locks.pop(next(iter(_poster_gen_locks)), None)

        if not target.is_file():
            return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
        cache_hdrs = {"Cache-Control": "private, max-age=86400", "Vary": "Accept"}
        if asset_path == "poster.jpg" and "image/webp" in request.headers.get("accept", "").lower():
            webp_target = target.with_suffix(".webp")
            if webp_target.is_file():
                return FileResponse(webp_target, media_type="image/webp", headers=cache_hdrs)
        return FileResponse(target, headers=cache_hdrs)

    # Mount static assets and root index
    static_dir = Path(__file__).resolve().parent / "static"

    # Prefer the compiled Vite + React + TypeScript SPA when it has been built
    spa_candidates = [
        Path("/app/frontend_dist"),
        Path(__file__).resolve().parents[1] / "frontend" / "dist",
    ]
    spa_dir = next((p for p in spa_candidates if (p / "index.html").is_file()), None)
    if spa_dir is not None and (spa_dir / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=str(spa_dir / "assets")), name="spa-assets")

    if static_dir.exists():
        app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    @app.get("/sw.js", include_in_schema=False)
    async def serve_service_worker():
        for sw_cand in (
            spa_dir / "sw.js" if spa_dir is not None else None,
            static_dir / "sw.js",
        ):
            if sw_cand is not None and sw_cand.is_file():
                return FileResponse(
                    sw_cand,
                    media_type="application/javascript",
                    headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"},
                )
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    @app.get("/favicon.ico", include_in_schema=False)
    async def serve_favicon():
        for fav_cand in (
            spa_dir / "favicon.ico" if spa_dir is not None else None,
            static_dir / "favicon.ico",
        ):
            if fav_cand is not None and fav_cand.is_file():
                return FileResponse(fav_cand, media_type="image/x-icon", headers={"Cache-Control": "public, max-age=86400"})
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    @app.get("/", include_in_schema=False)
    async def serve_index():
        if spa_dir is not None:
            return FileResponse(spa_dir / "index.html", media_type="text/html")
        return JSONResponse({"status": "Lumio API online"})

    @app.get("/drive", include_in_schema=False)
    async def serve_drive_workspace():
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        return JSONResponse({"status": "Lumio Drive workspace"})

    @app.get("/admin", include_in_schema=False)
    async def serve_admin():
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        return JSONResponse({"detail": "Admin UI not found"}, status_code=404)

    @app.get("/docs", include_in_schema=False)
    @app.get("/api-docs", include_in_schema=False)
    @app.get("/roadmap", include_in_schema=False)
    async def serve_docs_spa():
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        return JSONResponse({"status": "Lumio Docs, API & Roadmap UI"})

    @app.get("/v/{slug}", include_in_schema=False)
    async def serve_secret_vault(slug: str):
        expected = (getattr(app_settings, "SECRET_VAULT_SLUG", "vault-9x7k") or "vault-9x7k").strip()
        if not hmac.compare_digest(slug.strip(), expected):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-store"},
            )
        return HTMLResponse("<!doctype html><html><body>Private Vault</body></html>", headers={"Cache-Control": "no-store"})

    @app.get("/privacy", response_class=HTMLResponse, include_in_schema=False)
    async def serve_privacy_policy():
        return HTMLResponse(
            content=PRIVACY_POLICY_HTML,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @app.get("/terms", response_class=HTMLResponse, include_in_schema=False)
    async def serve_terms_of_service():
        return HTMLResponse(
            content=TERMS_OF_SERVICE_HTML,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @app.get("/internal/stream-resolve", include_in_schema=False)
    async def resolve_internal_stream(
        request: Request,
        kind: str = Query(...),
        id: str = Query(...),
        username: str = Query(""),
        sid: str = Query(""),
        auth_mode: str = Query("anon"),
        track: int = Query(0),
        asset: str = Query(""),
    ):
        """Internal endpoint for the Go streaming sidecar to authorize & locate local files/HLS segments."""
        expected_secret = compute_internal_streamer_secret(app_settings.JWT_SECRET_KEY)
        provided_secret = (request.headers.get("X-Internal-Auth") or "").strip()
        if not provided_secret or not hmac.compare_digest(provided_secret, expected_secret):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

        disable_auth = bool(getattr(app_settings, "DISABLE_AUTH", False))
        admin_username = str(getattr(app_settings, "ADMIN_USERNAME", "admin") or "admin")

        if auth_mode == "anon":
            if not disable_auth:
                return {"allowed": False, "status_code": 401, "detail": "Authentication required"}
            current_user = {"username": admin_username, "role": "admin"}
        else:
            if auth_mode == "jwt" and sid and await device_session_store.is_revoked(sid):
                return {"allowed": False, "status_code": 401, "detail": "This device session has been signed out"}
            user = await _lookup_user_for_request(request, username) if username else None
            if user:
                if user.get("disabled"):
                    return {"allowed": False, "status_code": 403, "detail": "Account is disabled"}
                current_user = user
            elif disable_auth:
                current_user = {"username": username or admin_username, "role": "admin"}
            else:
                return {"allowed": False, "status_code": 401, "detail": "User not found"}

        from backend.routes.media import (
            MEDIA_EXTENSIONS,
            _build_download_disposition,
            _is_admin_user,
            _is_audio_m4a_corrupt,
            _video_belongs_to_user,
        )
        from backend.routes.discover import _assert_hls_session_owner, _get_hls_manager

        active_repo = getattr(request.app.state, "repository", None) or get_repository()

        if kind == "video":
            try:
                clean_id = validate_video_id(id)
            except HTTPException as exc:
                return {"allowed": False, "status_code": exc.status_code, "detail": exc.detail}
            video = await active_repo.get_by_id(clean_id)
            if not video or not _video_belongs_to_user(video, current_user, app_settings):
                return {"allowed": False, "status_code": 404, "detail": f"Video '{clean_id}' not found."}

            local_path: Optional[Path] = None
            if video.get("local_path"):
                try:
                    cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
                    if cand.is_file():
                        local_path = cand
                except HTTPException:
                    local_path = None
            if local_path is None:
                for ext in MEDIA_EXTENSIONS:
                    cand = app_settings.videos_dir / f"{clean_id}{ext}"
                    if cand.is_file():
                        local_path = cand
                        break

            if local_path and local_path.is_file():
                file_size = local_path.stat().st_size
                mime_type = get_media_mime_type(local_path.name)
                return {
                    "allowed": True,
                    "fallback_proxy": False,
                    "local_path": str(local_path.resolve()),
                    "mime_type": mime_type,
                    "etag": f'"{clean_id}-{file_size}"',
                    "content_disposition": _build_download_disposition(
                        video, local_path=local_path, mime_type=mime_type
                    ),
                }
            return {"allowed": True, "fallback_proxy": True}

        if kind == "audio":
            if track < 0:
                return {"allowed": False, "status_code": 400, "detail": "Invalid audio track index"}
            try:
                clean_id = validate_video_id(id)
                audio_path = resolve_metadata_asset(
                    clean_id, f"audio_track_{track}.m4a", storage_dir=app_settings.storage_dir
                )
            except HTTPException as exc:
                return {"allowed": False, "status_code": exc.status_code, "detail": exc.detail}
            video = await active_repo.get_by_id(clean_id) if active_repo is not None else None
            if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
                return {"allowed": False, "status_code": 404, "detail": f"Video '{clean_id}' not found."}
            if video is None and not disable_auth and not _is_admin_user(current_user, app_settings):
                return {"allowed": False, "status_code": 404, "detail": f"Video '{clean_id}' not found."}

            if audio_path.is_file() and not await _is_audio_m4a_corrupt(audio_path):
                return {
                    "allowed": True,
                    "fallback_proxy": False,
                    "local_path": str(audio_path.resolve()),
                    "mime_type": "audio/mp4",
                    "etag": f'"{clean_id}-audio-{track}-{audio_path.stat().st_size}"',
                }
            return {"allowed": True, "fallback_proxy": True}

        if kind == "metadata":
            try:
                clean_id = validate_video_id(id)
                target = resolve_metadata_asset(clean_id, asset, storage_dir=app_settings.storage_dir)
            except HTTPException as exc:
                return {"allowed": False, "status_code": exc.status_code, "detail": exc.detail}
            video = await active_repo.get_by_id(clean_id)
            is_admin = _is_admin_user(current_user, app_settings)
            if video is not None:
                owner = (video.get("owner_username") or "").strip()
                if not is_admin and (not owner or owner != current_user.get("username")):
                    return {"allowed": False, "status_code": 404, "detail": "Metadata asset not found"}
                if not is_admin and video.get("is_hidden") and not user_has_permission(current_user, "vault"):
                    return {"allowed": False, "status_code": 404, "detail": "Metadata asset not found"}
            elif not disable_auth and not is_admin:
                return {"allowed": False, "status_code": 404, "detail": "Metadata asset not found"}

            if not target.is_file():
                if asset == "poster.jpg" and video is not None:
                    return {"allowed": True, "fallback_proxy": True}
                return {"allowed": False, "status_code": 404, "detail": "Metadata asset not found"}
            webp_target = target.with_suffix(".webp")
            webp_path = str(webp_target.resolve()) if (asset == "poster.jpg" and webp_target.is_file()) else ""
            return {
                "allowed": True,
                "fallback_proxy": False,
                "local_path": str(target.resolve()),
                "webp_path": webp_path,
            }

        if kind == "hls":
            mgr = _get_hls_manager(request)
            session = mgr.touch_session(id)
            if session is None:
                return {"allowed": False, "status_code": 404, "detail": "HLS session not found."}
            try:
                await _assert_hls_session_owner(session, current_user, app_settings)
            except HTTPException as exc:
                return {"allowed": False, "status_code": exc.status_code, "detail": exc.detail}
            return {
                "allowed": True,
                "fallback_proxy": False,
                "session_dir": str(session.session_dir.resolve()),
            }

        if kind == "drive":
            is_admin = _is_admin_user(current_user, app_settings)
            if not is_admin and not user_has_permission(current_user, "drive"):
                return {"allowed": False, "status_code": 403, "detail": "Google Drive access required."}
            try:
                from urllib.parse import quote
                from backend.routes.sync_routes.files import _get_cached_account_provider
                from backend.drive_stream_cache import drive_stream_accelerator
                clean_fid = validate_video_id(id)
                clean_acct = (asset or "primary").strip() or "primary"
                provider = await _get_cached_account_provider(request, str(current_user.get("username") or ""), clean_acct)
                access_token = await provider.get_access_token()
                if not access_token:
                    return {"allowed": True, "fallback_proxy": True}
                meta = await drive_stream_accelerator.get_metadata_cached(provider, clean_fid)
                if int(getattr(meta, "size", 0) or 0) <= 0:
                    return {"allowed": False, "status_code": 404, "detail": "File has no streamable content."}
                fname = str(getattr(meta, "name", "") or f"{clean_fid}.mp4")
                mime = str(getattr(meta, "mime_type", "") or get_media_mime_type(fname) or "application/octet-stream")
                if mime == "application/octet-stream":
                    mime = get_media_mime_type(fname)
                safe_ascii = "".join(
                    ch if 32 <= ord(ch) < 127 and ch not in ('"', "\\") else "_"
                    for ch in fname
                ).strip() or f"{clean_fid}.mp4"
                return {
                    "allowed": True,
                    "fallback_proxy": False,
                    "upstream_url": f"https://www.googleapis.com/drive/v3/files/{quote(clean_fid, safe='')}?alt=media&supportsAllDrives=true",
                    "upstream_bearer": str(access_token),
                    "mime_type": mime,
                    "content_disposition": f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{quote(fname, safe="")}',
                }
            except (KeyError, FileNotFoundError) as exc:
                return {"allowed": False, "status_code": 404, "detail": str(exc)}
            except HTTPException as exc:
                if exc.status_code in (401, 403, 404):
                    return {"allowed": False, "status_code": exc.status_code, "detail": exc.detail}
                return {"allowed": True, "fallback_proxy": True}
            except Exception:
                return {"allowed": True, "fallback_proxy": True}

        return {"allowed": False, "status_code": 400, "detail": "Unsupported stream resolution kind"}

    return app


# Default ASGI application instance for production deployment
app = create_app()
