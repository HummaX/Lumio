# Lumio — Complete Application & Architecture Documentation

> **Security Note:** All URLs, tokens, database strings, and private paths in this guide use safe placeholders such as `https://<YOUR_LUMIO_DOMAIN>`, `<ACCESS_TOKEN>`, `<MONGODB_URL>`, and `<SECRET_VAULT_SLUG>`. Never commit real credentials or `.env` files to Git.

---

## Table of Contents

1. [What Lumio Is](#1-what-lumio-is)
2. [System Architecture](#2-system-architecture)
3. [Service & Container Breakdown](#3-service--container-breakdown)
4. [Authentication, Roles & Privacy Model](#4-authentication-roles--privacy-model)
5. [Streaming Pipeline (Go-Streamer, Direct, HLS & Drive)](#5-streaming-pipeline-go-streamer-direct-hls--drive)
6. [Storage, Shared Cache Quotas & 85% Auto-Evict Disk Guard](#6-storage-shared-cache-quotas--85-auto-evict-disk-guard)
7. [Private Vault & Automatic Server Migration](#7-private-vault--automatic-server-migration)
8. [Google Drive Studio & Zero-Disk Drive-to-Drive Transfers](#8-google-drive-studio--zero-disk-drive-to-drive-transfers)
9. [Private AI Subtitles (Google Colab Whisper Large V3)](#9-private-ai-subtitles-google-colab-whisper-large-v3)
10. [Discover Engine, qBittorrent & WireGuard VPN](#10-discover-engine-qbittorrent--wireguard-vpn)
11. [Web Application Architecture](#11-web-application-architecture)
12. [Android Mobile Application Architecture](#12-android-mobile-application-architecture)
13. [Complete Environment Variables Reference](#13-complete-environment-variables-reference)
14. [Deployment, Upgrades & Disaster Recovery](#14-deployment-upgrades--disaster-recovery)
15. [Related Documentation](#15-related-documentation)

---

## 1. What Lumio Is

**Lumio** is a self-hosted private cloud cinema, multi-account Google Drive media studio, ad-free Android browser, and GPU-powered AI subtitle engine built for personal and small-group use across **Web** and **Android**.

### Core Capabilities
- **High-Throughput Media Streaming:** Dedicated Go streaming sidecar (`go-streamer`) serving 32 MB HTTP Range bursts, RAM-backed fMP4 HLS transcodes, and direct HTTP/2 Google Drive streams with automatic FastAPI failover.
- **Multi-Account Google Drive Studio:** Browse `My Drive`, `Recent`, `Starred`, `Shared`, `Shared Drives`, and `Trash`, run Storage Insights & duplicate scans, stream videos directly without storing them on your VPS, and copy/move files between Google accounts with zero disk buffering.
- **Private AI Subtitles & Interactive Transcripts:** Extracts lossless 16 kHz mono FLAC audio (with dynamic normalization for quiet whispers/breaths), runs **Whisper Large V3** on ephemeral Google Colab GPUs (`T4` / `L4` / `A100`), saves `.vtt` / `.srt` tracks, backs up Vault tracks to `subtitlevault/`, and syncs interactive tap-to-seek transcripts on Web and Android (including offline bundled captions).
- **Private Vault:** Role-gated isolated library with dedicated Google Drive folder organization (`vault/` and `subtitlevault/`) and automatic restoration onto new VPS instances.
- **Multi-User Access & Zero-Quota Shared Cache:** Fine-grained per-user permissions (`vault`, `drive`, `discover`, `downloads`, `uploads`, `subtitles`) and storage quotas. Duplicate public downloads are served instantly from **Shared Cache** at **0 GB quota cost** to the second user, with reference-counted disk deletion.
- **Android Native App:** Gesture-driven ExoPlayer (2-finger pinch-to-zoom `Fit` ↔ `Fill`, persisted `Compact / Normal / Large` captions, 2× hold boost, brightness/volume/seek swipes, cumulative double-tap skip), native ad/popup-blocking browser with foreground download service, and seamless rotating refresh-token login.

---

## 2. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["Web SPA (React 18 + Vite + Tailwind)"]
        Mobile["Android App (Expo SDK 52 + Native Kotlin/Java)"]
    end

    subgraph Edge["Reverse Proxy (Single Entry Point)"]
        Caddy["Caddy 2 (HTTP/2, HTTP/3, Auto-HTTPS, Gzip, X-Robots-Tag)"]
    end

    subgraph DataPlane["Streaming Data Plane"]
        Go["go-streamer (Go 1.22 · sync.Pool 256KB buffers · 32MB bursts)"]
    end

    subgraph ControlPlane["API & Background Workers"]
        API["FastAPI Backend (Python 3.12 · Uvicorn)"]
        Worker["Redis Transfer Worker (BLMOVE atomic queue)"]
    end

    subgraph VPNZone["VPN-Isolated Network (service:gluetun)"]
        Gluetun["Gluetun WireGuard Tunnel"]
        QBit["qBittorrent (WebUI API)"]
        VPNStats["vpn-stats (RX/TX monitor)"]
    end

    subgraph Storage["Persistence & Caches"]
        Mongo[("MongoDB 7 / MongoDB Atlas")]
        Redis[("Redis 7 (Queue, Pub/Sub, Sessions, Rate Limits)")]
        SSD[("VPS SSD (/mnt/storage)")]
        RAM[("tmpfs RAM Disk (/mnt/hls-ram)")]
    end

    subgraph External["External Cloud Services"]
        GDrive["Google Drive API v3"]
        Colab["Google Colab Ephemeral GPU (Whisper Large V3)"]
    end

    Web & Mobile --> Caddy
    Caddy -->|"/api/media/*/stream, /api/hls/*, /metadata/*, Drive streams"| Go
    Caddy -->|"/api/*, /api/media/transfers/stream (SSE), SPA"| API
    Go -->|"/internal/stream-resolve (HMAC)"| API
    Go --> SSD & RAM & GDrive
    API --> Mongo & Redis & SSD & RAM
    API --> Gluetun
    Worker --> Redis & Mongo & SSD & GDrive
    API & Worker --> Colab
    QBit -.-> Gluetun
    VPNStats -.-> Gluetun
```

### Design Principles
1. **Control Plane vs. Data Plane Separation:** Python/FastAPI handles authentication, authorization, metadata, and job orchestration, while Go (`go-streamer`) handles high-bandwidth byte streaming without Python GIL overhead. If `go-streamer` is ever restarting or misses a cached file (e.g., right after disk eviction), Caddy and `go-streamer` seamlessly fall back to FastAPI.
2. **One Proxy (`Caddy`):** Handles both plain HTTP (`:80`) for raw IP setups and automatic Let's Encrypt HTTPS + HTTP/3 when `DOMAIN` is set. Internal endpoints (`/internal/*` and `/api/metrics`) are hard-blocked (`404`) at the edge.
3. **Database-Portable Configuration:** When backed by MongoDB Atlas, Lumio persists your **JWT signing key**, **HTTPS domain**, **encrypted WireGuard config**, **Google Drive accounts**, **Colab AI profiles**, **subtitle catalog**, and **users** in MongoDB so moving to a new VPS requires only cloning the repo and setting `MONGODB_URL`.

---

## 3. Service & Container Breakdown

Defined in [docker-compose.yml](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/docker-compose.yml):

| Container | Image / Build | Purpose | Notes |
| :--- | :--- | :--- | :--- |
| `media_caddy` | `caddy:2-alpine` | Unified reverse proxy, HTTPS, Gzip, security headers | Default edge on ports `80`, `443`, `443/udp` |
| `media_go_streamer` | `./go-streamer` | High-throughput local, RAM HLS, metadata & Drive streamer | Read-only mounts to SSD & RAM disk; `sync.Pool` buffers |
| `media_backend` | `backend/Dockerfile` | FastAPI REST API, SSE live events, HLS manager, Colab coordinator | Binds `127.0.0.1:8000` internally; non-root UID `10001` |
| `media_redis_worker` | `backend/Dockerfile` | Background download, upload, FFmpeg probe & sync worker | Runs `python -m backend.redis_worker` |
| `media_redis` | `redis:7-alpine` | Atomic job queue (`BLMOVE`), SSE Pub/Sub, rate limiting, sessions | 384 MB cap with AOF persistence |
| `media_mongodb` | `mongo:7.0` | Local database *(profile: `local-mongo`)* | Automatically skipped when Atlas `MONGODB_URL` is configured |
| `media_gluetun` | `qmcgaw/gluetun:latest` | WireGuard VPN gateway + killswitch firewall | Isolated network namespace for torrents |
| `media_qbittorrent` | `linuxserver/qbittorrent` | Torrent engine inside `service:gluetun` network | Zero direct host ports; shares `/mnt/storage/videos` |
| `media_vpn_stats` | `alpine:3.20` | Lightweight RX/TX traffic counter inside `service:gluetun` | Writes `/gluetun/vpn_traffic.json` every 5s |
| `media_mongo_backup` | `mongo:7.0` | Optional daily `mongodump` backup *(profile: `backup`)* | Retains `BACKUP_RETENTION_DAYS` (default 7 days) |

---

## 4. Authentication, Roles & Privacy Model

### Three Authentication Channels
1. **Web Browser (HttpOnly Cookie + CSRF Double-Submit):**
   - `POST /api/auth/token` or `POST /api/auth/web-code/verify` sets `access_token` (`HttpOnly`), `refresh_token` (`HttpOnly`, scoped to `/api/auth`), and `csrf_token` (readable by JS).
   - Mutating cookie-authenticated requests (`POST`, `PUT`, `PATCH`, `DELETE`) must send header `X-CSRF-Token: <CSRF_TOKEN>` matching the cookie.
   - Web browsers **never** receive `refresh_token` in JSON responses.
   - When an access token expires, [http.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/frontend/src/api/http.ts) transparently calls `POST /api/auth/refresh` (single-flight deduplicated) and retries once.
2. **Android Native App (Bearer Token + Rotating JSON Refresh Token):**
   - Sends `X-Auth-Token-Mode: mobile`, `X-Client-Id: <DEVICE_ID>`, and `X-Device-Name: <MODEL> - Lumio App` on login and refresh.
   - Receives `access_token` and a single-use rotating `refresh_token` stored in `AsyncStorage`.
   - On `401`, [api.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/services/api.ts) coalesces all concurrent 401s into a single `POST /api/auth/refresh` call with `{"refresh_token": "<REFRESH_TOKEN>"}`, saves the rotated pair, and retries seamlessly.
   - Replaying a used refresh token or refreshing a revoked device session returns `401` immediately.
3. **HMAC-Signed Short-Lived Media URLs:**
   - Used by `<video>`, `<img>`, `<track>`, `hls.js`, and ExoPlayer where custom `Authorization` headers cannot always be attached.
   - Signed with `HMAC-SHA256("<resource_id>:<username>:<scope>:<exp>", <JWT_SECRET_KEY>)` (default TTL: 15 minutes).
   - Validated identically by both FastAPI and `go-streamer`.

### Password Hashing
- New passwords use **Argon2id** (`time_cost=2`, `memory_cost=65536`, `parallelism=2`).
- Legacy **bcrypt** hashes are verified and transparently re-hashed to Argon2id on login.

### Roles & Granular Permissions
| Role | Description | Default Permissions |
| :--- | :--- | :--- |
| `admin` | Full control plane, VPN, AI Compute, user & storage management | All permissions; **zero IP/device/telemetry logs recorded** |
| `member` / `user` | Standard personal cinema & Drive user | Configurable: `vault`, `drive`, `discover`, `downloads`, `uploads`, `subtitles` |
| `viewer` | Read-only streaming account | Streaming & playback only; write/upload endpoints return `403` |

### Privacy Guarantees
- **Zero Admin Logging:** Admin accounts never create entries in `device_sessions`, `client_sessions` (IP history), or `playback_events` telemetry.
- **No Search Engine Indexing:** `Caddyfile` emits `X-Robots-Tag: noindex, nofollow, noarchive` on every response.
- **Redacted Vault URLs:** Request logs replace `/v/<SECRET_VAULT_SLUG>` with `/v/[redacted]`.
- **Non-Admin Telemetry Isolation:** `/api/health` strips CPU, RAM, storage, Colab AI, and queue metrics for non-admin callers; `/api/vpn/*` is strictly admin-only.

---

## 5. Streaming Pipeline (Go-Streamer, Direct, HLS & Drive)

1. **Direct Progressive Streaming (`/api/media/{video_id}/stream`):**
   - Serves RFC 9110 `206 Partial Content` Range requests in **32 MB bursts** (or full range when `?download=1`).
   - `go-streamer` verifies the HMAC signature or JWT locally, checks `/internal/stream-resolve` (15s TTL cache), and streams directly from SSD using `sync.Pool` 256 KB buffers.
   - Supports `If-None-Match` (`304 Not Modified`) for non-Range requests.
2. **RAM-Backed Adaptive HLS (`/api/media/{video_id}/hls/start` → `/api/hls/{session_id}/playlist.m3u8`):**
   - For non-browser-friendly codecs (e.g., MKV/HEVC/AC3/DTS), FastAPI spawns FFmpeg remuxing video copy + AAC audio into 5-second fMP4 segments inside `/mnt/hls-ram` (`tmpfs`, zero SSD wear).
   - Seeking kills FFmpeg, clears the RAM folder, and restarts immediately at `-ss <seconds>`. Idle sessions auto-reap after `HLS_SESSION_IDLE_SECONDS` (default 120s).
3. **Direct Google Drive Streaming (`/api/sync/accounts/{account_id}/files/{file_id}/stream`):**
   - Uses HTTP/2 upstream streaming in `go-streamer` (with FastAPI `DriveStreamAccelerator` 4× parallel prefetch + RAM LRU cache fallback).
   - Calling `POST .../prewarm` warms head + EOF (`moov` atom) blocks into RAM for instant frame-1 playback.

---

## 6. Storage, Shared Cache Quotas & 85% Auto-Evict Disk Guard

### 90 / 10 Resource Reserve
- Lumio reserves **10% of VPS SSD capacity** (`RESERVED_DISK_RATIO=0.10`, floor `MIN_FREE_DISK_BYTES=1 GB`) so OS, Redis, and Caddy never run out of disk space. Writes that would breach the reserve return HTTP `507 Insufficient Storage`.

### Cross-User Shared Public Cache (0 GB Quota)
- When User B downloads a public (non-Vault) movie or URL that User A already has `LOCAL_READY` on disk (matched by Google Drive ID, normalized URL, torrent infohash+file index, or canonical IMDb/title key):
  - Lumio instantaneously clones a lightweight catalog entry (`is_cached_copy: true`) pointing to the same physical file on disk.
  - **Quota Accounting:** User A's quota reflects the file size; User B pays **0 GB** (shown under `cached_count` / `cached_bytes`).
  - **Vault Isolation:** Hidden Vault files (`is_hidden: true`) are **never** shared across users.
  - **Reference-Counted Safe Delete:** Deleting a video unlinks the physical file from SSD **only** when zero other catalog records still point to that path.

### Optional 85% Auto-Evict Disk Guard
- Managed via **Admin → Storage & Maintenance** (or `GET/POST /api/health/storage-policy` & `POST /api/health/storage-evict`).
- **Disabled by default** (`enabled: false`, `threshold_pct: 85`, `target_pct: 80`).
- When enabled and disk usage exceeds the threshold before a new upload/download, Lumio automatically converts the **oldest non-Vault, Google-Drive-verified** (`drive_file_id` present) local videos back to `REMOTE_ONLY` and deletes their local SSD copies until disk drops below `target_pct`.
- **Safety Invariants:**
  - **Never** evicts Vault (`is_hidden: true`) videos.
  - **Never** evicts unbacked local videos (no `drive_file_id`).
  - **Zero 404 hiccup:** `go-streamer` immediately detects an evicted file on disk, invalidates its 15s resolve cache, and falls back to streaming directly from Google Drive.

### Lightweight Projected MongoDB Queries
- Internal scans (quotas, storage breakdown, refcount delete, eviction candidates) use `list_videos_projected(fields)` (native MongoDB field projection) plus a 10-second TTL quota cache to minimize Atlas network bandwidth.

---

## 7. Private Vault & Automatic Server Migration

- **URL Access:** Accessible at `/v/<SECRET_VAULT_SLUG>` on Web (controlled by `SECRET_VAULT_SLUG` in `.env`) and via the main-page Vault Lock icon on Android (gated by the user's `vault` permission).
- **Google Drive Foldering:**
  - Vault video backups automatically upload into a dedicated **`vault/`** folder on Google Drive.
  - Vault AI subtitle backups automatically upload into a dedicated **`subtitlevault/`** folder on Google Drive.
- **Zero-Data-Loss Server Migration (MongoDB Atlas):**
  - On first boot on a new VPS connected to your existing Atlas database, Lumio automatically restores:
    1. `JWT_SECRET_KEY` (mirrored to `<STORAGE_DIR>/config/.jwt_secret` for `go-streamer`)
    2. `DOMAIN` (HTTPS domain)
    3. Encrypted WireGuard `wg0.conf`
    4. Users, permissions, Google Drive OAuth accounts, Colab AI profiles, playlists, and subtitle tracks
    5. Queues automatic re-download of Drive-backed Vault videos to the new server SSD (and prunes stale Continue Watching entries for missing local files).

---

## 8. Google Drive Studio & Zero-Disk Drive-to-Drive Transfers

- **Multi-Account Support:** Each user can link a primary Google Drive account plus multiple secondary accounts via OAuth 2.0 Authorization Code + PKCE (or Service Account / API Key).
- **Drive Views:** `my_drive`, `recent`, `starred`, `shared_with_me`, `shared_drives`, `trash`, plus `'all'` unified search across every connected account.
- **Storage Insights:** `GET /api/sync/storage/insights` breaks down quota by category, identifies the largest files, and detects duplicate groups.
- **Zero-Disk Drive-to-Drive Transfers:** `POST /api/sync/transfer/start` streams files directly from Account A's Drive API to Account B's Drive API in memory chunks with live pause/resume/cancel/retry controls and zero VPS SSD consumption.

---

## 9. Private AI Subtitles (Google Colab Whisper Large V3)

1. **Audio Extraction (`backend/subtitle_worker.py`):**
   - Extracts **lossless 16 kHz mono FLAC** audio with FFmpeg high-pass + dynamic leveling (`highpass=f=45,dynaudnorm=f=120:g=13:p=0.92:m=20:s=8`) so quiet whispers and soft breaths are preserved clearly.
2. **Ephemeral Colab GPU Provisioning (`backend/subtitle_queue.py` & `colab_scripts/lumio_transcribe.py`):**
   - Admin connects one or more Google Colab accounts in **Admin → AI Compute** via OAuth.
   - Lumio provisions an ephemeral GPU runtime along the configurable ladder (`auto_best`, `T4`, `L4`, `A100`), uploads the FLAC audio, runs **Whisper Large V3** sequentially (`vad_filter=False`, `suppress_tokens=[]`, SDH breath/whisper prompting), downloads `.vtt`/`.srt`/JSON cues, and terminates the GPU runtime immediately after the batch finishes to preserve Compute Units.
   - Includes a circuit breaker (pauses after consecutive quota errors, resettable via Admin), interrupted-batch resume/discard after server restarts, and SubtitleVault backup for Vault videos.
3. **Persistence (`backend/subtitle_store.py`):**
   - Stores tracks in MongoDB + local disk + an in-memory `_SUBTITLED_IDS_CACHE` so `has_subtitles` badges render with zero extra DB queries on library listings.

---

## 10. Discover Engine, qBittorrent & WireGuard VPN

- **Discover Catalog:** Fetches popular/search movies & series from Cinemeta/TMDB and torrent stream candidates (with quality, seeders, size, and infohash) from Torrentio (with failover).
- **Mandatory VPN Gate:** When `REQUIRE_VPN_FOR_DISCOVER=true` (default), Discover downloads are blocked (`403`) unless Gluetun's WireGuard tunnel reports `connected`.
- **Browser WireGuard Setup (Admin Only):** Upload any `.conf` file in **Admin → Overview → WireGuard VPN Tunnel** (`POST /api/vpn/wireguard`). Lumio sanitizes the file, resolves hostname endpoints to IPv4, saves `wg0.conf` for Gluetun, encrypts a backup in MongoDB, and reloads the tunnel.
- **Smart Torrent Finalization:** Supports single movies and multi-episode season packs (`POST /api/discover/download-season`), selective episode cancellation via qBittorrent file priorities, clean human-readable final filenames, automatic metadata/poster enrichment, and orphan recovery on restart.

---

## 11. Web Application Architecture

Located in `frontend/src/` (React 18, TypeScript, Vite 5, Tailwind CSS, TanStack Query, `hls.js`):

| Module | Responsibility |
| :--- | :--- |
| [App.tsx](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/frontend/src/App.tsx) | Main Cinema shell, routing (`/`, `/drive`, `/admin`, `/v/<SLUG>`), modals & bottom-right toaster |
| [VaultPage.tsx](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/frontend/src/components/VaultPage.tsx) | Lazy-loaded Private Vault route (`6.3 kB` gzipped) |
| `frontend/src/api/` | Modular API client composed in [client.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/frontend/src/api/client.ts): `http.ts`, `authApi.ts`, `mediaApi.ts`, `driveApi.ts`, `adminApi.ts` |
| `frontend/src/components/admin/` | Modular Admin Control Plane (`AdminKpiCards`, `AdminVpnCard`, `AdminStorageCard`, `AdminAnalyticsSection`, `AdminAiSection`, `AdminUsersSection`, `AdminMediaSection`, `AdminTransfersSection`, `AdminSessionsSection`) |
| `frontend/src/components/drive/` | Full Google Drive Studio (`DriveWorkspace`, multi-account switcher, insights, Drive-to-Drive transfer modal, Drive media player) |
| `frontend/src/contexts/TransfersContext.tsx` | Single shared EventSource (SSE) connection driving transfer progress, Colab job cards, and server notifications |
| [sw.js](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/backend/static/sw.js) | Minimal Service Worker caching hashed `/assets/*` (cache-first) and `/static/*` (stale-while-revalidate) |

---

## 12. Android Mobile Application Architecture

Located in `mobile/` (Expo SDK 52, React Native 0.76, `expo-video`, `react-native-webview`, `expo-image`):

| Module | Responsibility |
| :--- | :--- |
| [LumioModal.tsx](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/components/ui/LumioModal.tsx) | Shared modal shell enforcing `SafeAreaProvider`, Android 3-button nav clearance (≥48dp), and in-modal toast bus |
| [CinemaVideoPlayer.tsx](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/components/CinemaVideoPlayer.tsx) | Edge-to-edge fullscreen ExoPlayer with `buildPlayerPanResponder` (pinch-to-zoom `Fit` ↔ `Fill`, brightness/volume/seek swipes, cumulative double-tap skip, 2× hold), persisted `Compact / Normal / Large` captions, interactive Transcript drawer, and scene bookmarks |
| `mobile/plugins/android-src/` | Native Android Kotlin/Java templates injected at prebuild by [withNativeAdblock.js](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/plugins/withNativeAdblock.js): `CCAdBlockEngine.java`, `CCBrowserBridgeModule.kt` (WebView pause/resume + immersive fullscreen across Dialog windows), `CCDownloadService.kt` (foreground service with Wi-Fi/wake locks), `CCBrowserBridgePackage.kt` |
| [api.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/services/api.ts) & [authStorage.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/services/authStorage.ts) | Authenticated HTTP client with single-flight rotating `refresh_token` auto-retry on `401` |
| [downloadManager.ts](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/mobile/src/services/downloadManager.ts) | Offline download queue with FIFO concurrency control and automatic offline transcript bundling |

---

## 13. Complete Environment Variables Reference

All values live in your private `.env` file on the server (never committed to Git). See [.env.example](file:///c:/Users/Moeez/OneDrive/Desktop/Hummas/driveConnector/.env.example) for defaults.

### Core & Database
| Variable | Default / Example | Description |
| :--- | :--- | :--- |
| `STORAGE_DIR` | `/mnt/storage` | Host directory for videos, metadata, sprites, subtitles, and backups |
| `MONGODB_URL` | `mongodb+srv://<USER>:<PASS>@<CLUSTER>/<DB>` | Optional MongoDB Atlas URI. If set, skips local MongoDB container |
| `DATABASE_NAME` | `media_db` | MongoDB database name |
| `MONGO_INITDB_ROOT_USERNAME` | `admin` | Local MongoDB root username (auto-used when Atlas is not set) |
| `MONGO_INITDB_ROOT_PASSWORD` | `<RANDOM_SECRET>` | Local MongoDB root password (auto-generated by `start.sh`) |
| `REDIS_PASSWORD` | `<RANDOM_SECRET>` | Optional Redis password |
| `REDIS_URL` | `redis://:<REDIS_PASSWORD>@redis:6379/0` | Redis connection string for queue, Pub/Sub, and sessions |
| `DOMAIN` | `:80` or `<YOUR_LUMIO_DOMAIN>` | Set to your domain to enable automatic Let's Encrypt HTTPS in Caddy |

### Authentication & Security
| Variable | Default / Example | Description |
| :--- | :--- | :--- |
| `JWT_SECRET_KEY` | `<64_CHAR_HEX_SECRET>` | HS256 signing key (≥32 chars; auto-persisted in MongoDB) |
| `ADMIN_USERNAME` | `admin` | Primary administrator username |
| `ADMIN_DEFAULT_PASSWORD` | `<RANDOM_SECRET>` | Initial admin password seeded on fresh database |
| `SECRET_VAULT_SLUG` | `<SECRET_VAULT_SLUG>` | Private URL segment for web Vault route `/v/<SECRET_VAULT_SLUG>` |
| `DISABLE_AUTH` | `false` | Never enable in production (development/unit tests only) |
| `ALLOW_PUBLIC_REGISTRATION` | `false` | Allow self-signup at `POST /api/auth/register` |
| `REQUIRE_WEB_CODE` | `false` | Require a 6-digit mobile app code for web sign-in (toggleable in Admin) |
| `TRUST_CF_CONNECTING_IP` | `false` | Only enable if server sits strictly behind Cloudflare proxy |
| `CSRF_ENFORCE_COOKIE_AUTH` | `true` | Enforce `X-CSRF-Token` double-submit check on cookie-only mutations |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `10080` (7 days) | JWT access token lifetime |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `30` | Rotating refresh token lifetime |
| `SIGNED_MEDIA_URL_TTL_SECONDS` | `900` (15 min) | Signed media/subtitle/HLS URL lifetime |

### Resource & Streaming Tuning
| Variable | Default / Example | Description |
| :--- | :--- | :--- |
| `PROCESSING_CPUS` / `PROCESSING_MEM_LIMIT` | `4` / `6g` | Docker CPU/RAM budget for `media_backend` |
| `WORKER_CPUS` / `WORKER_MEM_LIMIT` | `2` / `3g` | Docker CPU/RAM budget for `media_redis_worker` |
| `STREAMER_CPUS` / `STREAMER_MEM_LIMIT` | `2` / `512m` | Docker CPU/RAM budget for `media_go_streamer` |
| `RESERVED_DISK_RATIO` / `MIN_FREE_DISK_BYTES` | `0.10` / `1073741824` | 10% (min 1 GB) SSD reserve guard |
| `MAX_CONCURRENT_FFMPEG` | `4` | Max concurrent FFmpeg remux/probe jobs |
| `HLS_RAM_DIR` / `HLS_RAM_SIZE` | `/mnt/hls-ram` / `4G` | tmpfs RAM disk for HLS segments |
| `HLS_SESSION_IDLE_SECONDS` / `MAX_HLS_SESSIONS` | `120` / `4` | Idle reaper timeout & concurrent HLS session cap |

### VPN, Discover & Google Services
| Variable | Default / Example | Description |
| :--- | :--- | :--- |
| `REQUIRE_VPN_FOR_DISCOVER` | `true` | Block torrent downloads unless Gluetun WireGuard is connected |
| `GLUETUN_CONTROL_URL` / `GLUETUN_API_KEY` | `http://gluetun:8000` / `<SECRET>` | Gluetun control API endpoint & key |
| `QBITTORRENT_URL` / `QBITTORRENT_DOWNLOAD_DIR` | `http://gluetun:8080` / `/downloads` | qBittorrent API inside Gluetun network |
| `STREAM_PROVIDER_URL` | `https://torrentio.strem.fun` | Discover stream provider base URL |
| `TMDB_API_KEY` | `<OPTIONAL_KEY>` | Optional TMDB key for richer posters & metadata |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | `<OPTIONAL_OAUTH_CREDS>` | Optional Google OAuth credentials (also configurable in Web UI) |

---

## 14. Deployment, Upgrades & Disaster Recovery

### Fresh Install (Local MongoDB)
```bash
git clone https://github.com/HummaX/Lumio.git && cd Lumio
sudo bash start.sh
```

### Fresh Install with MongoDB Atlas + Automatic HTTPS
```bash
git clone https://github.com/HummaX/Lumio.git && cd Lumio
DOMAIN=<YOUR_LUMIO_DOMAIN> MONGODB_URL="mongodb+srv://<USER>:<PASS>@<CLUSTER>/<DB>?retryWrites=true&w=majority" sudo -E bash start.sh
```

### Routine Upgrade (Zero Data Loss)
```bash
cd ~/Lumio && git pull origin main && sudo bash start.sh
```

### Health Verification
```bash
sudo docker ps --format "table {{.Names}}\t{{.Status}}"
curl -s http://127.0.0.1/api/health/ready
```
Expected response:
```json
{"status":"ready","checks":{"database":true,"storage":true,"redis":true}}
```

### Automated Test Suites (Development)
```bash
# Backend (68 tests)
python -m unittest tests.test_bugfix_regressions tests.test_discover_hls -v

# Web Frontend (TypeScript + Production Vite Build)
cd frontend && npx tsc --noEmit && npm run build

# Mobile App (TypeScript + 58 tests)
cd mobile && npx tsc --noEmit && npm test

# Go Streamer (requires Go 1.22+)
cd go-streamer && go test ./... -v
```

---

## 15. Related Documentation

- **[Complete REST & Streaming API Reference](API.md)** — Every endpoint, auth rule, parameter, and example with redacted secrets.
- **[README](../README.md)** — Beginner-friendly quickstart & Android APK download.
- **[SECURITY.md](../SECURITY.md)** — Responsible disclosure & security posture.
- **[CONTRIBUTING.md](../CONTRIBUTING.md)** — Development setup and PR guidelines.
