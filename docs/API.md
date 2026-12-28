# Lumio — Complete REST & Streaming API Reference

> **Base URL Placeholder:** All examples below use `https://<YOUR_LUMIO_DOMAIN>` (or `http://<YOUR_SERVER_IP>` for HTTP-only installs).
> **Secret Redaction Rule:** Never put real credentials, tokens, IP addresses, personal domains, or secret Vault slugs in shared snippets. Replace placeholders like `<ACCESS_TOKEN>`, `<REFRESH_TOKEN>`, `<CSRF_TOKEN>`, `<HMAC_SIG>`, and `<SECRET_VAULT_SLUG>` at runtime only.

Interactive OpenAPI / Swagger docs are also available live on your running server at `https://<YOUR_LUMIO_DOMAIN>/docs` (Swagger UI) and `/redoc`.

---

## Authentication & Request Conventions

### 1. Access Levels Used in This Reference
| Badge | Meaning |
| :--- | :--- |
| `Public` | No authentication required |
| `User` | Valid JWT (`Authorization: Bearer <ACCESS_TOKEN>` or `access_token` HttpOnly cookie) |
| `User (Strict)` | Valid JWT with mandatory live device-session revocation check |
| `User / Signed URL` | Valid JWT **or** short-lived HMAC signed query params (`?u=<USERNAME>&exp=<EXP_UNIX>&sig=<HMAC_SIG>`) |
| `Admin` | Valid JWT belonging to a user with `role == "admin"` |
| `Internal` | Blocked at Caddy edge (`404`); requires `X-Internal-Auth` HMAC header from `go-streamer` |

### 2. Required Headers
- **Web Browser (Cookie Auth):** Browser automatically sends `access_token` cookie. All `POST` / `PUT` / `PATCH` / `DELETE` requests **must** also include:
  ```http
  X-CSRF-Token: <CSRF_TOKEN>
  X-Client-Id: <BROWSER_CLIENT_ID>
  ```
- **Mobile / API Clients (Bearer Auth):**
  ```http
  Authorization: Bearer <ACCESS_TOKEN>
  X-Client-Id: <DEVICE_ID>
  X-Device-Name: <DEVICE_MODEL> - Lumio App
  ```
  Pass `X-Auth-Token-Mode: mobile` on `POST /api/auth/token` and `POST /api/auth/refresh` to receive rotating `refresh_token` values in JSON responses.

### 3. Standard Error Format
All errors return JSON:
```json
{ "detail": "Human-readable error explanation" }
```
Common status codes: `400` Bad Request · `401` Unauthorized / Revoked · `403` Forbidden (missing role/permission or VPN off) · `404` Not Found · `409` Conflict · `429` Rate Limited · `507` Insufficient SSD Storage (10% reserve floor).

---

## Table of Contents

1. [Authentication, Sessions & Users (`/api/auth/*`)](#1-authentication-sessions--users-apiauth)
2. [Media Library, Streaming, Uploads & Quotas (`/api/media/*`)](#2-media-library-streaming-uploads--quotas-apimedia)
3. [Transfers, SSE Live Stream & Notifications (`/api/media/transfers/*`, `/api/media/notifications`)](#3-transfers-sse-live-stream--notifications)
4. [Playlists (`/api/playlists/*`)](#4-playlists-apiplaylists)
5. [Google Drive Studio & Multi-Account Sync (`/api/sync/*`)](#5-google-drive-studio--multi-account-sync-apisync)
6. [AI Subtitles & Interactive Transcripts (`/api/subtitles/*`)](#6-ai-subtitles--interactive-transcripts-apisubtitles)
7. [Admin Colab AI Compute (`/api/admin/ai-accounts/*`)](#7-admin-colab-ai-compute-apiadminai-accounts)
8. [Discover Catalog, Torrents & RAM HLS (`/api/discover/*`, `/api/hls/*`)](#8-discover-catalog-torrents--ram-hls)
9. [WireGuard VPN Management (`/api/vpn/*`)](#9-wireguard-vpn-management-apivpn)
10. [Client Sessions & Continue Watching (`/api/client/*`)](#10-client-sessions--continue-watching-apiclient)
11. [Health, Storage Breakdown, Auto-Evict Policy & Metrics (`/api/health/*`, `/api/metrics`)](#11-health-storage-breakdown-auto-evict-policy--metrics)
12. [App Preferences, Bookmarks, Feeds & Internal/SPA Routes](#12-app-preferences-bookmarks-feeds--internalspa-routes)

---

## 1. Authentication, Sessions & Users (`/api/auth/*`)

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/auth/status` | `Public` | — | Returns `{auth_required, web_code_required}`. |
| `POST` | `/api/auth/token` | `Public` | Body: `{username, password}` *(or OAuth2 form)* | Authenticates user, sets HttpOnly cookies (`access_token`, `refresh_token`, `csrf_token`), and returns session metadata. Includes `refresh_token` in JSON only when header `X-Auth-Token-Mode: mobile` is set. |
| `POST` | `/api/auth/register` | `Public` | Body: `{username, password, display_name?}` | Registers a new account (disabled unless `ALLOW_PUBLIC_REGISTRATION=true`). |
| `POST` | `/api/auth/refresh` | `Cookie / Token` | Cookie `refresh_token` **or** Body `{refresh_token}` | Single-use rotating refresh. Rejects replayed tokens and revoked device sessions (`401`). |
| `POST` | `/api/auth/logout` | `User / Cookie` | Optional Body `{refresh_token}` | Revokes refresh token and active device session, clears cookies. |
| `GET` | `/api/auth/me` | `User` | Query: `strict` (`bool`) | Returns current user profile (`username`, `role`, `display_name`, `avatar`, `permissions`). |
| `PATCH` | `/api/auth/me/avatar` | `User` | Body: `{avatar?}` | Sets a chosen avatar preset or assigns a new random preset if omitted. |
| `POST` | `/api/auth/web-code/generate` | `User (Strict)` | — | Generates a single-use 6-digit login code (TTL 180s) from mobile to unlock a desktop browser. |
| `POST` | `/api/auth/web-code/verify` | `Public` | Body: `{code}` | Exchanges a valid 6-digit code for a web session. |
| `GET` | `/api/auth/sessions` | `User` | — | Lists active device sessions for the current user (always empty for admin). |
| `POST` | `/api/auth/sessions/revoke-others` | `User` | — | Signs out all other devices for the current user except the current session. |
| `DELETE` | `/api/auth/sessions/{session_id}` | `User` | Path: `session_id` | Remotely signs out a single device session (owner or admin). |
| `GET` | `/api/auth/admin/users` | `Admin` | — | Lists all users, roles, permissions, avatars, media counts, and global `policy`. |
| `POST` | `/api/auth/admin/users` | `Admin` | Body: `{username, password, display_name?, role, permissions?}` | Creates a user account with role and granular permissions. |
| `PATCH` | `/api/auth/admin/users/{username}` | `Admin` | Path: `username` · Body: `{role?, display_name?, password?, disabled?, permissions?}` | Updates user role, password, display name, permissions, or disabled state. |
| `DELETE` | `/api/auth/admin/users/{username}` | `Admin` | Path: `username` | Deletes a user account (prevents self-delete or removing the last active admin). |
| `POST` | `/api/auth/admin/policy` | `Admin` | Body: `{web_code_required}` | Updates global authentication policy (e.g., require 6-digit mobile code on web). |
| `GET` | `/api/auth/admin/sessions` | `Admin` | — | Lists active authenticated device sessions across non-admin users. |
| `POST` | `/api/auth/admin/sessions/cleanup` | `Admin` | — | Consolidates duplicate device session entries and purges any stale admin rows. |

### Example: Mobile Login & Rotating Refresh
```bash
# 1. Login (requests rotating JSON refresh token for mobile clients)
curl -X POST "https://<YOUR_LUMIO_DOMAIN>/api/auth/token" \
  -H "Content-Type: application/json" \
  -H "X-Auth-Token-Mode: mobile" \
  -H "X-Client-Id: <DEVICE_ID>" \
  -d '{"username":"<USERNAME>","password":"<PASSWORD>"}'

# 2. Rotate expired access token seamlessly
curl -X POST "https://<YOUR_LUMIO_DOMAIN>/api/auth/refresh" \
  -H "Content-Type: application/json" \
  -H "X-Auth-Token-Mode: mobile" \
  -H "X-Client-Id: <DEVICE_ID>" \
  -d '{"refresh_token":"<REFRESH_TOKEN>"}'
```

---

## 2. Media Library, Streaming, Uploads & Quotas (`/api/media/*`)

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/media` | `User` | Query: `page`, `limit`, `status`, `search`, `owner`, `include_hidden`, `only_hidden`, `exclude_source`, `verify_drive` | Paginated media catalog scoped to current user (or all users for admin). `only_hidden=1` queries the user's Private Vault (`vault` permission required). |
| `GET` | `/api/media/{video_id}` | `User` | Path: `video_id` | Detailed metadata, tracks, resolution, poster, and status for one video. |
| `DELETE` | `/api/media/{video_id}` | `User` | Path: `video_id` | Deletes a media record, its metadata/sprites, and unlinks disk payload only when reference count hits zero. |
| `POST` | `/api/media/upload` | `User` (`uploads`) | Multipart: `file`, `folder_path?` | Uploads a local video directly into server storage (enforces 10% SSD reserve / auto-evict guard). |
| `POST` | `/api/media/ingest-url` | `User` (`downloads`) | Body: `{url, title?, headers?, is_hidden?, folder_path?}` | Downloads a direct external media URL with SSRF & redirect protection; reuses public Shared Cache at 0 quota if already on disk. |
| `POST` | `/api/media/{video_id}/flags` | `User` | Body: `{is_favorite?, watched?, folder_path?, is_hidden?}` | Updates favorite, watched, folder, or Vault hidden status. |
| `POST` | `/api/media/bulk` | `User` | Body: `{action, video_ids[]}` | Batch actions (`favorite`, `unfavorite`, `watched`, `unwatched`, `delete`, `download`, `hide`, `unhide`). |
| `POST` | `/api/media/{video_id}/progress` | `User` | Body: `{position_seconds, duration_seconds?, watched?}` | Persists playback resume timestamp and watched flag. |
| `POST` | `/api/media/{video_id}/signed-urls` | `User` | Path: `video_id` | Issues short-lived HMAC-signed URLs (`stream_url`, `poster_url`, `vtt_url`, `sprites_url`, `audio_urls`, `subtitle_urls`). |
| `GET` | `/api/media/{video_id}/stream` | `User / Signed URL` | Query: `download?`, `sig?`, `exp?`, `u?` | Progressive RFC 9110 Range video stream served by `go-streamer` (32 MB bursts) with FastAPI fallback. |
| `GET` | `/api/media/{video_id}/stream-status` | `User` | Path: `video_id` | Live Drive fetch throughput & RAM block cache status for mobile player HUD. |
| `POST` | `/api/media/{video_id}/prewarm` | `User` | Path: `video_id` | Pre-warms the first 4 MB of a video into OS page cache for instant startup. |
| `GET` | `/api/media/{video_id}/audio/{track_index}` | `User / Signed URL` | Path: `video_id`, `track_index` | Streams an extracted companion audio track (multi-track HTML5 audio sync). |
| `GET` | `/api/media/{video_id}/subtitles/{track_index}` | `User / Signed URL` | Path: `video_id`, `track_index` | Serves an extracted embedded subtitle track as WebVTT. |
| `GET` | `/api/media/{video_id}/thumbnails.vtt` | `User / Signed URL` | Path: `video_id` | WebVTT seekbar preview cue sheet (generates sprites on demand). |
| `GET` | `/api/media/{video_id}/sprites.jpg` | `User / Signed URL` | Path: `video_id` | Seekbar preview sprite image. |
| `POST` | `/api/media/{video_id}/hls/start` | `User` | Body: `{start_seconds?, audio_track?, quality?}` | Starts a RAM-backed fMP4 HLS session for a local video. |
| `POST` | `/api/media/{video_id}/download` | `User` (`downloads`) | Path: `video_id` | Downloads a `REMOTE_ONLY` Google Drive item onto local SSD storage. |
| `POST` | `/api/media/{video_id}/upload-drive` | `User` (`drive`) | Body: `{folder_id?, account_id?, delete_local?, force?}` | Uploads a local video to Google Drive (Vault videos route to `vault/` automatically; live-verifies Drive existence before skipping). |
| `GET` | `/api/media/my-quota` | `User` | — | Returns user's personal storage usage, quota limit, and 0-quota Shared Cache stats (`cached_count`, `cached_bytes`). |
| `POST` | `/api/media/scan-local` | `Admin` | — | Reconciles missing files and indexes unregistered videos from local storage. |
| `POST` | `/api/media/deduplicate` | `Admin` | Query: `include_hidden` | Detects and removes duplicate titles, file hashes, and perceptual dHash matches. |
| `POST` | `/api/media/clear-cache` | `User` | — | Deletes local SSD cache copies of Google Drive (`GDRIVE`) items belonging to the user while keeping cloud catalog records. |
| `POST` | `/api/media/telemetry/playback` | `User` | Body: `{video_id, startup_ms?, rebuffer_count?, error_message?, quality?, platform?}` | Records non-admin playback startup latency, genuine stalls, and errors (skips admin accounts). |
| `GET` | `/api/media/admin/analytics` | `Admin` | Query: `days` (`0`–`90`, default `7`) | Persisted playback health metrics, Web vs. Android breakdown, daily trend, live Go-Streamer load, and per-user storage quotas. |
| `DELETE` | `/api/media/admin/analytics` | `Admin` | — | Clears all historical playback telemetry events from MongoDB and RAM (does not affect user quotas or media). |

---

## 3. Transfers, SSE Live Stream & Notifications

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/media/transfers/active` | `User` | Query: `include_hidden` | Lists active and recent media/AI transfer jobs for the current user. |
| `GET` | `/api/media/transfers/stream` | `User / Signed URL` | Query: `once?`, `include_hidden?` | **Server-Sent Events (`text/event-stream`)** pushing real-time transfer progress, Colab AI jobs, and unread notification counters (`flush_interval -1`). |
| `POST` | `/api/media/transfers/{video_id}/pause` | `User` | Path: `video_id` | Pauses an active torrent transfer. |
| `POST` | `/api/media/transfers/{video_id}/resume` | `User` | Path: `video_id` | Resumes a paused torrent transfer. |
| `DELETE` | `/api/media/transfers/{video_id}` | `User` | Path: `video_id` | Cancels an active transfer or dismisses a failed/stopped card and cleans temp files. |
| `POST` | `/api/media/transfers/clear-finished` | `User` | Query: `include_hidden` | Clears completed/failed/cancelled transfer cards. |
| `GET` | `/api/media/notifications` | `User` | Query: `include_hidden`, `limit` | Returns persistent MongoDB server notifications and `unread_count`. |
| `POST` | `/api/media/notifications/read` | `User` | Query: `include_hidden` · Body: `{ids?: string[]}` | Marks specified (or all visible) notifications as read. |
| `DELETE` | `/api/media/notifications` | `User` | Query: `include_hidden` | Clears visible notifications for the current user. |

---

## 4. Playlists (`/api/playlists/*`)

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/playlists` | `User` | — | Lists custom playlists owned by the current user. |
| `POST` | `/api/playlists` | `User` | Body: `{name, video_ids[]}` | Creates a new custom playlist. |
| `POST` | `/api/playlists/{playlist_id}/items` | `User` | Path: `playlist_id` · Body: `{video_ids[], mode}` | Adds or removes videos (`mode`: `"add"` / `"remove"`). |
| `DELETE` | `/api/playlists/{playlist_id}` | `User` | Path: `playlist_id` | Deletes a playlist. |

---

## 5. Google Drive Studio & Multi-Account Sync (`/api/sync/*`)

### Account & OAuth Configuration
| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sync/oauth/status` | `User` | — | Checks whether Google OAuth 2.0 Web Client credentials are configured on server. |
| `POST` | `/api/sync/oauth/client` | `Admin` | Body: `{client_json?, client_id?, client_secret?, redirect_uri?}` | Saves Google Cloud OAuth 2.0 Web Client credentials on server. |
| `POST` | `/api/sync/oauth/start` | `User` (`drive`) | Body: `{mode?, redirect_uri?}` | Generates a Google OAuth 2.0 Authorization Code + PKCE sign-in URL. |
| `GET` | `/api/sync/oauth/callback` | `Public` *(PKCE state)* | Query: `code`, `state` | OAuth redirect callback that exchanges auth code and links the Google Drive account. |
| `GET` | `/api/sync/config` | `User` (`drive`) | — | Returns masked Drive configuration for the current user. |
| `POST` | `/api/sync/config` | `User` (`drive`) | Body: `{auth_type?, api_key?, service_account_json?, oauth_token?, folder_id?, clear_credentials?}` | Updates or clears Drive credentials safely. |
| `GET` | `/api/sync/drive-info` | `User` (`drive`) | — | Refreshes and returns primary Google Drive profile, email, and storage quota. |
| `GET` | `/api/sync/accounts` | `User` (`drive`) | — | Lists all connected Google Drive accounts (primary + secondary). |
| `GET` | `/api/sync/accounts/quotas` | `User` (`drive`) | Query: `force` | Live per-account and combined storage quotas across all connected Google accounts. |
| `DELETE` | `/api/sync/accounts/{account_id}` | `User` (`drive`) | Path: `account_id` | Unlinks a secondary Google Drive account. |
| `POST` | `/api/sync/trigger` | `User` (`drive`) | Body: `{folder_id?, folders?}` | Triggers Google Drive catalog synchronization. |
| `POST` | `/api/sync/schedule` | `User` (`drive`) | Body: `{interval_minutes}` | Sets periodic auto-sync interval in minutes (`0` disables). |
| `POST` | `/api/sync/purge-disconnected` | `User` (`drive`) | Body: `{include_all_cloud?}` | Purges orphaned `REMOTE_ONLY` Drive catalog entries while preserving local files. |

### Browsing, File Operations, Streaming & Insights
| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sync/accounts/{account_id}/browse` | `User` (`drive`) | Query: `view`, `folder_id`, `search`, `file_type`, `min_size`, `modified_days`, `owner`, `starred_only`, `page_token`, `page_size`, `fetch_all` | Browses folders, Drive views (`my_drive`, `recent`, `starred`, `shared_with_me`, `shared_drives`, `trash`), or `account_id=all`. |
| `POST` | `/api/sync/accounts/{account_id}/folders` | `User` (`drive`) | Body: `{name, parent_id?}` | Creates a new folder in Google Drive. |
| `POST` | `/api/sync/accounts/{account_id}/upload` | `User` (`drive`) | Multipart: `file`, `parent_id?` | Streams an upload directly from client to a specific Google Drive folder. |
| `POST` | `/api/sync/accounts/{account_id}/batch` | `User` (`drive`) | Body: `{action, file_ids[], target_folder_id?, source_folder_id?, permanent?}` | Concurrent batch actions (`star`, `unstar`, `trash`, `restore`, `delete`, `move`, `copy`). |
| `DELETE` | `/api/sync/accounts/{account_id}/trash` | `User` (`drive`) | Path: `account_id` | Permanently empties Drive Trash for the account. |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/details` | `User` (`drive`) | Path: `account_id`, `file_id` | Rich Drive metadata (size, codec/video dimensions, parents, owners, capabilities). |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/signed-urls` | `User` (`drive`) | Path: `account_id`, `file_id` | Issues signed `stream_url`, `download_url`, and `thumbnail_url`. |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/stream` | `User / Signed URL` | Query: `download?`, `sig?`, `exp?`, `u?` | Directly streams any Google Drive file via `go-streamer` HTTP/2 or FastAPI `DriveStreamAccelerator`. |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/thumbnail` | `User / Signed URL` | Query: `sig?`, `exp?`, `u?` | Proxies Drive file thumbnail with private cache headers. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/prewarm` | `User` (`drive`) | Path: `account_id`, `file_id` | Warms head + EOF blocks of a Drive video in RAM. |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/telemetry` | `User` (`drive`) | Path: `account_id`, `file_id` | Live RAM-cache & parallel fetch telemetry for an active Drive stream. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/import-to-server` | `User` (`drive`) | Body: `{is_hidden?, folder_path?}` | Downloads a Drive video onto VPS SSD so it appears in Library or Private Vault. |
| `PATCH` | `/api/sync/accounts/{account_id}/files/{file_id}/rename` | `User` (`drive`) | Body: `{name}` | Renames a Drive file or folder. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/move` | `User` (`drive`) | Body: `{target_folder_id, source_folder_id?}` | Moves a file or folder inside the same Drive account. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/copy` | `User` (`drive`) | Body: `{name?, parent_id?}` | Duplicates a file inside the same Drive account. |
| `PATCH` | `/api/sync/accounts/{account_id}/files/{file_id}/star` | `User` (`drive`) | Body: `{starred}` | Stars or unstars a Drive item. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/restore` | `User` (`drive`) | Path: `account_id`, `file_id` | Restores an item from Drive Trash. |
| `DELETE` | `/api/sync/accounts/{account_id}/files/{file_id}` | `User` (`drive`) | Query: `permanent` | Moves item to Trash (or permanently deletes if `permanent=true`). |
| `GET` | `/api/sync/accounts/{account_id}/files/{file_id}/sharing` | `User` (`drive`) | Path: `account_id`, `file_id` | Lists sharing link and permissions. |
| `POST` | `/api/sync/accounts/{account_id}/files/{file_id}/sharing` | `User` (`drive`) | Body: `{enabled, role?}` | Toggles or updates "Anyone with the link" sharing. |
| `DELETE` | `/api/sync/accounts/{account_id}/files/{file_id}/sharing/{permission_id}` | `User` (`drive`) | Path: `account_id`, `file_id`, `permission_id` | Revokes a specific sharing permission. |
| `GET` | `/api/sync/storage/insights` | `User` (`drive`) | Query: `account_id?` | Scans connected accounts for storage breakdown, largest files, and duplicate groups. |

### Zero-Disk Drive-to-Drive Transfers
| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/sync/transfer/start` | `User` (`drive`) | Body: `{source_account_id, dest_account_id, items[], dest_folder_id, mode}` | Starts a streaming copy/move between two connected Drive accounts. |
| `GET` | `/api/sync/transfer/jobs` | `User` (`drive`) | — | Lists active and recent Drive-to-Drive transfer jobs. |
| `POST` | `/api/sync/transfer/{transfer_id}/pause` | `User` (`drive`) | Path: `transfer_id` | Pauses a Drive-to-Drive transfer. |
| `POST` | `/api/sync/transfer/{transfer_id}/resume` | `User` (`drive`) | Path: `transfer_id` | Resumes a paused Drive-to-Drive transfer. |
| `POST` | `/api/sync/transfer/{transfer_id}/cancel` | `User` (`drive`) | Path: `transfer_id` | Cancels an active Drive-to-Drive transfer. |
| `POST` | `/api/sync/transfer/{transfer_id}/retry` | `User` (`drive`) | Path: `transfer_id` | Retries a failed or cancelled Drive-to-Drive transfer. |

---

## 6. AI Subtitles & Interactive Transcripts (`/api/subtitles/*`)

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/subtitles/generate` | `User` (`subtitles`) | Body: `{source_type, source_id, account_id?, title?, language?, task?, engine?, force?}` | Queues a Whisper Large V3 Colab GPU job (`source_type`: `local`, `vault`, or `drive`). Set `force: true` to regenerate existing tracks cleanly. |
| `GET` | `/api/subtitles/{source_type}/{source_id}` | `User` | Path: `source_type`, `source_id` | Lists saved subtitle tracks and any active generation job for a video. |
| `GET` | `/api/subtitles/{track_id}/content` | `User / Signed URL` | Path: `track_id` · Query: `format` (`vtt`, `srt`, `json`) | Serves subtitle content as WebVTT, SubRip, or structured JSON cues `[{start_ms, end_ms, text}]`. |
| `DELETE` | `/api/subtitles/{track_id}` | `User` (`subtitles`) | Path: `track_id` | Deletes a subtitle track from MongoDB and local disk. |
| `POST` | `/api/subtitles/jobs/{job_id}/cancel` | `User` (`subtitles`) | Path: `job_id` | Cancels a queued or running subtitle job (and immediately tears down the Colab GPU if no jobs remain). |

---

## 7. Admin Colab AI Compute (`/api/admin/ai-accounts/*`)

All endpoints in this group require **`Admin`** access.

| Method | Endpoint | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/ai-accounts/status` | — | Colab CLI, FFmpeg, keyring readiness, GPU ladder, and circuit-breaker status. |
| `GET` | `/api/admin/ai-accounts` | — | Lists linked Google Colab AI accounts, compute units, active selection, and GPU preference. |
| `POST` | `/api/admin/ai-accounts/oauth/start` | — | Starts guided Colab OAuth login flow and returns `{session_id, auth_url}`. |
| `POST` | `/api/admin/ai-accounts/oauth/complete` | Body: `{session_id, auth_code, label?}` | Completes Colab OAuth flow and persists encrypted profile in MongoDB. |
| `POST` | `/api/admin/ai-accounts/{account_id}/refresh` | Path: `account_id` | Refreshes OAuth token and cached Compute Units for a Colab account. |
| `DELETE` | `/api/admin/ai-accounts/{account_id}` | Path: `account_id` | Unlinks a Colab AI account. |
| `PATCH` | `/api/admin/ai-accounts/settings` | Body: `{gpu_preference?, active_account_id?, auto_fallback?}` | Updates preferred GPU tier (`auto_best`, `T4`, `L4`, `A100`), active account, and auto-fallback. |
| `GET` | `/api/admin/ai-accounts/usage` | Query: `status?`, `page`, `limit` | Paginated history of Colab subtitle jobs, GPU tier used, audio minutes, and CU cost. |
| `POST` | `/api/admin/ai-accounts/usage/{job_id}/retry` | Path: `job_id` | Retries a single failed AI subtitle job. |
| `POST` | `/api/admin/ai-accounts/usage/retry-failed` | — | Retries all failed AI subtitle jobs. |
| `GET` | `/api/admin/ai-accounts/interrupted-batch` | — | Lists jobs interrupted by an unexpected server restart. |
| `POST` | `/api/admin/ai-accounts/interrupted-batch/resume` | — | Re-queues interrupted batch jobs. |
| `POST` | `/api/admin/ai-accounts/interrupted-batch/discard` | — | Discards interrupted batch state. |
| `POST` | `/api/admin/ai-accounts/circuit-reset` | — | Manually resets the Colab quota circuit breaker. |
| `POST` | `/api/admin/ai-accounts/clear-stale-jobs` | — | Clears stuck or orphaned Colab job entries. |

---

## 8. Discover Catalog, Torrents & RAM HLS

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/discover/catalog` | `User` (`discover`) | Query: `type` (`movie`/`series`), `search?`, `limit` | Fetches trending or searched catalog items. |
| `GET` | `/api/discover/meta/{type}/{id}` | `User` (`discover`) | Path: `type`, `id` (IMDb ID) | Fetches full title metadata, cast, synopsis, and season/episode list. |
| `GET` | `/api/discover/streams` | `User` (`discover`) | Query: `type`, `id`, `addon_url?` | Returns ranked torrent stream candidates (infohash, resolution, seeds, size) with failover. |
| `POST` | `/api/discover/download` | `User` (`downloads`) | Body: `{infohash, file_idx, title?, filename?, poster_url?, imdb_id?, media_type?, series_name?, season_number?, episode_number?, pack_id?, pack_title?, network?, sources?, force?}` | Queues a VPN-gated download into local storage (reuses Shared Cache if already downloaded). |
| `POST` | `/api/discover/download-season` | `User` (`downloads`) | Body: `{imdb_id, series_name, season, poster_url?, max_episodes?}` | Queues best-quality downloads for all episodes in a TV season. |
| `GET` | `/api/hls/{session_id}/playlist.m3u8` | `User / Signed URL` | Path: `session_id` | Serves live HLS playlist from tmpfs RAM disk. |
| `GET` | `/api/hls/{session_id}/{filename}` | `User / Signed URL` | Path: `session_id`, `filename` (`init.mp4` / `seg_XXXX.m4s`) | Serves 5-second fMP4 segments directly from RAM via `go-streamer`. |
| `POST` | `/api/hls/{session_id}/seek` | `User` | Path: `session_id` · Query/Body: `start` | Restarts FFmpeg HLS stream cleanly at the new timestamp. |
| `POST` | `/api/hls/{session_id}/stop` | `User` | Path: `session_id` | Stops FFmpeg and deletes RAM segment folder. |
| `DELETE` | `/api/hls/{session_id}` | `User` | Path: `session_id` | Alias to stop HLS session and free RAM segments. |

---

## 9. WireGuard VPN Management (`/api/vpn/*`)

All VPN endpoints are strictly **`Admin`** only (non-admin users receive `403 Forbidden`).

| Method | Endpoint | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/vpn/status` | Query: `force` | Returns Gluetun connection state, masked public IP, provider, country flag, city, RX/TX traffic, uptime, and torrent readiness. |
| `GET` | `/api/vpn/wireguard` | — | Returns non-secret summary of installed `wg0.conf` (endpoint, provider, addresses — private keys never returned). |
| `POST` | `/api/vpn/wireguard` | Multipart: `file` (`.conf`) | Sanitizes `wg0.conf`, resolves hostname endpoints, saves to Gluetun, stores encrypted backup in MongoDB, and reloads tunnel. |

---

## 10. Client Sessions & Continue Watching (`/api/client/*`)

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/client/session` | `User` | Body: `{client_id?, ...meta}` | Registers/refreshes browser profile (no-op for admin accounts). |
| `GET` | `/api/client/sessions` | `Admin` | — | Lists known non-admin browser profiles and IP history (never includes admin). |
| `GET` | `/api/client/continue-watching` | `User` | Query: `client_id?` | Returns browser-isolated Continue Watching list (auto-prunes videos missing from current server). |
| `POST` | `/api/client/continue-watching` | `User` | Body: `{client_id?, item_id, title, source_type, position_seconds, duration_seconds, watched?, poster_url?, infohash?, file_idx?, media_type?, imdb_id?}` | Upserts Continue Watching progress for this client. |
| `DELETE` | `/api/client/continue-watching/{item_id}` | `User` | Path: `item_id` · Query: `client_id?` | Removes an item from Continue Watching. |

---

## 11. Health, Storage Breakdown, Auto-Evict Policy & Metrics

| Method | Endpoint | Access | Query / Body Parameters | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health/live` | `Public` | — | Lightweight container liveness probe (`{"status":"alive"}`). |
| `GET` | `/api/health/ready` | `Public` | — | Readiness probe (`200` / `503`) checking database, storage path writability, and Redis connection. |
| `GET` | `/api/health` | `Public` *(minimal)* / `Admin` *(full)* | — | Non-admins receive `{status, version, database, uptime_seconds}`. Admins also receive CPU, RAM, storage, Go-Streamer stats, Redis queue status, Colab AI status, and build commit. |
| `GET` | `/api/health/storage-breakdown` | `Admin` | — | Disk breakdown across media files, artwork/subtitles, database, and cloud cache. |
| `GET` | `/api/health/storage-policy` | `Admin` | — | Returns 85% auto-evict policy (`enabled`, `threshold_pct`, `target_pct`), live `used_pct`, and eligible non-Vault Drive-backed copy count/bytes. |
| `POST` | `/api/health/storage-policy` | `Admin` | Body: `{enabled?, threshold_pct?}` (`50`–`95`) | Enables/disables or tunes the optional auto-evict disk guard. |
| `POST` | `/api/health/storage-evict` | `Admin` | — | Manually converts eligible non-Vault Drive-backed local copies back to `REMOTE_ONLY` to reclaim SSD space immediately. |
| `GET` | `/api/metrics` | `Admin` *(edge-blocked)* | — | Prometheus text exposition format metrics (blocked externally by Caddy; accessible on internal network). |

---

## 12. App Preferences, Bookmarks, Feeds & Internal/SPA Routes

These endpoints power mobile/web client state sync, native adblock feeds, and protected asset delivery (kept out of the public Swagger clutter via `include_in_schema=False`):

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` / `PUT` | `/api/media/user-prefs/browser` | `User` | Syncs mobile browser bookmarks, speed dials, and custom adblock rules per user. |
| `GET` / `PUT` | `/api/media/user-prefs/app` | `User` | Syncs general per-user app preferences (theme, layout). |
| `GET` / `PUT` | `/api/media/video-bookmarks` | `User` | Syncs scene timestamp bookmarks inside the video player. |
| `GET` | `/api/media/adblock/feed` | `User` | Serves bundled + auto-refreshed native Android ad/tracker domain blocklist. |
| `GET` | `/api/media/vault-info` | `User` (`vault`) | Returns Vault metadata & counts for authorized users. |
| `POST` | `/api/media/vault/move-drive-to-vault` | `User` (`vault`) | Moves/organizes Drive-backed Vault items into the user's `vault/` Drive folder. |
| `GET` / `PUT` / `POST` / `DELETE` | `/api/media/rg-favorites`, `/api/media/followed-creators` | `User` | Syncs user favorites and followed creator lists. |
| `GET` | `/api/media/travel-pack-manifest` | `User` | Offline travel-pack manifest for mobile downloads. |
| `GET` | `/metadata/{video_id}/{asset_path}` | `User / Signed URL` | Serves tenant-scoped posters (auto-converts/negotiates WebP when `Accept: image/webp`), hover previews, and thumbnails (extracts missing `poster.jpg` on demand). |
| `GET` | `/internal/stream-resolve` | `Internal` (`X-Internal-Auth`) | Used exclusively by `go-streamer` to authorize requests and locate local files/HLS segments/Drive upstreams. Hard-blocked (`404`) by Caddy. |
| `GET` | `/`, `/drive`, `/admin`, `/v/<SECRET_VAULT_SLUG>`, `/privacy`, `/terms` | `SPA / Legal` | Web SPA entry routes and static Privacy Policy / Terms of Service pages. |
