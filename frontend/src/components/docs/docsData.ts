export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type AccessLevel = 'Public' | 'User' | 'User (Strict)' | 'Signed URL' | 'Admin' | 'Internal';

export interface ApiEndpointDoc {
  method: HttpMethod;
  path: string;
  access: AccessLevel;
  permission?: string;
  query?: string[];
  body?: string;
  summary: string;
  exampleBody?: string;
}

export interface ApiGroupDoc {
  id: string;
  title: string;
  subtitle: string;
  accent: string;
  endpoints: ApiEndpointDoc[];
}

export interface GuideSectionDoc {
  id: string;
  badge: string;
  title: string;
  summary: string;
  bullets: Array<{ label: string; detail: string }>;
  code?: { label: string; content: string };
}

export interface EnvVarDoc {
  name: string;
  group: 'Core & DB' | 'Auth & Security' | 'Streaming & Limits' | 'VPN & Cloud';
  placeholder: string;
  description: string;
}

export const REDACTED_BASE_URL = 'https://<YOUR_LUMIO_DOMAIN>';

export const ARCHITECTURE_NODES: Array<{
  tier: string;
  name: string;
  role: string;
  detail: string;
  color: string;
}> = [
  {
    tier: 'Edge',
    name: 'Caddy 2 Proxy',
    role: 'HTTP/2, HTTP/3, Auto-HTTPS & Gzip',
    detail: 'Single entry point on :80/:443. Blocks /internal/* & /api/metrics with 404, adds X-Robots-Tag: noindex, and fails over streams automatically.',
    color: 'border-sky-400/35 bg-sky-500/10 text-sky-200',
  },
  {
    tier: 'Data Plane',
    name: 'go-streamer Sidecar',
    role: '32 MB Burst & HTTP/2 Drive Streaming',
    detail: 'Zero-GC sync.Pool 256 KB buffers, If-None-Match 304 support, RAM HLS segment delivery, and instant fallback to cloud streaming after disk eviction.',
    color: 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200',
  },
  {
    tier: 'Control Plane',
    name: 'FastAPI Backend',
    role: 'REST API, Auth, SSE & Orchestration',
    detail: 'Argon2id/JWT auth, CSRF protection, HMAC signed URLs, live SSE progress events, FFmpeg HLS manager, and projected MongoDB queries.',
    color: 'border-violet-400/35 bg-violet-500/10 text-violet-200',
  },
  {
    tier: 'Workers',
    name: 'Redis Queue Worker',
    role: 'Atomic BLMOVE Background Jobs',
    detail: 'Runs downloads, Drive uploads, FFmpeg probing, and crash-safe job recovery with 384 MB Redis AOF + Pub/Sub.',
    color: 'border-amber-400/35 bg-amber-500/10 text-amber-200',
  },
  {
    tier: 'Persistence',
    name: 'MongoDB / Atlas + SSD + RAM Disk',
    role: 'Portable State & tmpfs HLS Segments',
    detail: 'Atlas auto-syncs JWT key, HTTPS domain, encrypted WireGuard config, users, Drive accounts, Colab profiles, subtitles, and Vault restore.',
    color: 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200',
  },
  {
    tier: 'VPN & Cloud AI',
    name: 'Gluetun WireGuard + Colab GPU',
    role: 'VPN Killswitch & Whisper Large V3',
    detail: 'qBittorrent runs strictly inside service:gluetun. AI subtitles extract lossless 16 kHz FLAC and run on ephemeral Colab GPUs (T4/L4/A100).',
    color: 'border-rose-400/35 bg-rose-500/10 text-rose-200',
  },
];

export const GUIDE_SECTIONS: GuideSectionDoc[] = [
  {
    id: 'auth-security',
    badge: 'Security',
    title: 'Authentication, CSRF & Rotating Mobile Tokens',
    summary:
      'Lumio uses three strictly isolated authentication modes so web browsers stay immune to token theft while Android stays signed in seamlessly.',
    bullets: [
      {
        label: 'Web Browser (HttpOnly Cookie + CSRF)',
        detail:
          'POST /api/auth/token or /api/auth/web-code/verify sets HttpOnly access_token & refresh_token cookies plus a readable csrf_token cookie. Every mutating cookie request requires X-CSRF-Token: <CSRF_TOKEN>. Web responses never include refresh_token in JSON.',
      },
      {
        label: 'Android App (Bearer + Rotating JSON Refresh)',
        detail:
          'Native mobile clients pass header X-Auth-Token-Mode: mobile to receive rotating single-use refresh tokens. On HTTP 401, concurrent mobile requests coalesce into a single POST /api/auth/refresh call and retry transparently.',
      },
      {
        label: 'HMAC Signed Media URLs',
        detail:
          'Video streams, posters, sprites, HLS segments, and subtitles accept short-lived HMAC-SHA256 signatures (?u=<USER>&exp=<EXP>&sig=<HMAC_SIG>, 15 min TTL) verified identically by FastAPI and go-streamer.',
      },
      {
        label: 'Zero Admin Tracking',
        detail:
          'Admin accounts never log IP history, device login sessions, or playback telemetry. Passwords use Argon2id (transparently upgrading legacy bcrypt hashes).',
      },
    ],
    code: {
      label: 'Example: Mobile Login + Seamless Refresh (Secrets Redacted)',
      content: `# 1. Login with rotating mobile refresh token
curl -X POST "${REDACTED_BASE_URL}/api/auth/token" \\
  -H "Content-Type: application/json" \\
  -H "X-Auth-Token-Mode: mobile" \\
  -H "X-Client-Id: <DEVICE_ID>" \\
  -d '{"username":"<USERNAME>","password":"<PASSWORD>"}'

# 2. Rotate expired access token (single-use jti)
curl -X POST "${REDACTED_BASE_URL}/api/auth/refresh" \\
  -H "Content-Type: application/json" \\
  -H "X-Auth-Token-Mode: mobile" \\
  -H "X-Client-Id: <DEVICE_ID>" \\
  -d '{"refresh_token":"<REFRESH_TOKEN>"}'`,
    },
  },
  {
    id: 'streaming',
    badge: 'Performance',
    title: 'Streaming Data Plane (Go-Streamer, HLS & Direct Drive)',
    summary:
      'Video bytes bypass Python whenever possible so scrubbing, multi-user playback, and Google Drive streaming stay fast at low CPU/RAM.',
    bullets: [
      {
        label: 'Direct 32 MB Burst Streaming',
        detail:
          'go-streamer serves RFC 9110 206 Partial Content chunks using recycled sync.Pool 256 KB buffers and supports If-None-Match (304 Not Modified).',
      },
      {
        label: 'RAM-Backed fMP4 HLS',
        detail:
          'Non-browser codecs (MKV/HEVC/AC3/DTS) remux video-copy + AAC into 5-second fMP4 segments inside /mnt/hls-ram (tmpfs), avoiding SSD wear and auto-reaping after 120s idle.',
      },
      {
        label: 'Direct HTTP/2 Google Drive Streaming',
        detail:
          'Stream Drive videos without saving them on your VPS. Calling /prewarm warms the head + EOF (moov atom) blocks in RAM for instant frame-1 startup.',
      },
      {
        label: 'Seamless Post-Evict Failover',
        detail:
          'If a cached local copy is evicted to Cloud-Only, go-streamer drops its 15s resolve cache immediately and falls back to cloud streaming with zero 404 errors.',
      },
    ],
  },
  {
    id: 'quotas-evict',
    badge: 'Storage',
    title: 'Zero-Quota Shared Cache & 85% Auto-Evict Disk Guard',
    summary:
      'Smart disk governance protects your VPS SSD while keeping multi-user quotas fair and Private Vault files strictly isolated.',
    bullets: [
      {
        label: '10% SSD Safety Floor',
        detail:
          'Lumio always reserves 10% free SSD capacity (min 1 GB floor) for OS, Redis, and Caddy stability; writes exceeding the floor return HTTP 507.',
      },
      {
        label: 'Cross-User Shared Public Cache (0 GB Quota)',
        detail:
          'When a second user downloads a public movie already on SSD, Lumio serves it immediately from Shared Cache and counts 0 GB against their quota. Physical files are unlinked only when the last reference is deleted.',
      },
      {
        label: 'Optional 85% Auto-Evict Guard',
        detail:
          'Disabled by default in Admin → Storage & Maintenance. When enabled and disk exceeds 85%, oldest non-Vault Google-Drive-verified local files convert back to REMOTE_ONLY until disk drops to 80%. Vault & unbacked files are never touched.',
      },
      {
        label: 'Projected Atlas Queries',
        detail:
          'Quota, storage breakdown, refcount, and eviction scans use MongoDB field projections + a 10-second quota cache to cut Atlas network payloads by ~85%.',
      },
    ],
  },
  {
    id: 'vault-migration',
    badge: 'Privacy',
    title: 'Private Vault & 1-Minute VPS Migration',
    summary:
      'Keep sensitive media completely isolated from the main catalog and recover your entire stack automatically if you ever switch servers.',
    bullets: [
      {
        label: 'Secret Web Route & Role Gate',
        detail:
          'Accessible on Web at /v/<SECRET_VAULT_SLUG> (configured via SECRET_VAULT_SLUG in .env; logged as /v/[redacted]) and via the main-page Vault Lock on Android for users with the vault permission.',
      },
      {
        label: 'Automatic Drive Foldering',
        detail:
          'Vault video uploads automatically organize into vault/ on Google Drive, and Vault AI subtitles back up into subtitlevault/.',
      },
      {
        label: 'Atlas Zero-Data-Loss Migration',
        detail:
          'When pointing a brand-new VPS to your MongoDB Atlas URI, Lumio restores JWT_SECRET_KEY, HTTPS DOMAIN, encrypted WireGuard wg0.conf, users, Drive & Colab accounts, subtitles, and auto-queues Drive-backed Vault videos onto the new SSD.',
      },
    ],
  },
  {
    id: 'drive-colab',
    badge: 'Cloud & AI',
    title: 'Google Drive Studio & Private Colab AI Subtitles',
    summary:
      'Manage multiple Google Drives in one workspace and transcribe accurate Whisper Large V3 captions without paying for a GPU VPS.',
    bullets: [
      {
        label: 'Multi-Account Drive Studio',
        detail:
          'Browse My Drive, Recent, Starred, Shared, Shared Drives, Trash, or All Accounts combined; inspect storage duplicates; and run zero-disk Drive-to-Drive copies/moves.',
      },
      {
        label: 'Lossless 16 kHz FLAC Extraction',
        detail:
          'Subtitle jobs extract lossless 16 kHz mono FLAC with dynamic audio leveling (highpass + dynaudnorm) so quiet whispers and soft breaths stay intelligible.',
      },
      {
        label: 'Ephemeral Colab GPU Ladder',
        detail:
          'Provisions T4 / L4 / A100 via Admin → AI Compute, runs Whisper Large V3 (vad_filter=False, SDH breath/whisper prompting), saves .vtt/.srt/JSON cues, and terminates the runtime immediately after the batch finishes.',
      },
    ],
  },
  {
    id: 'vpn-mobile',
    badge: 'Clients & VPN',
    title: 'WireGuard VPN Killswitch & Native Android App',
    summary:
      'Admin-only VPN protection for Discover downloads plus a native Android experience built for edge-to-edge playback and ad-free browsing.',
    bullets: [
      {
        label: 'Admin-Only WireGuard VPN',
        detail:
          'Upload any .conf file in Admin → Overview → WireGuard. Gluetun isolates qBittorrent in its own VPN network namespace; non-admin users never see VPN status or endpoints.',
      },
      {
        label: 'Android Gesture Player',
        detail:
          'True Android 15/16 edge-to-edge fullscreen, 2-finger pinch-to-zoom (Fit ↔ Fill), persisted Compact/Normal/Large captions, 2× hold boost, brightness/volume/seek swipes, cumulative double-tap skip, and offline bundled transcripts.',
      },
      {
        label: 'Ad-Free Native Mobile Browser',
        detail:
          'Native Java/Kotlin ad & popup blocker with ask-before-opening popup prompt, background WebView audio freeze, and Android foreground download service.',
      },
    ],
  },
  {
    id: 'operations',
    badge: 'Ops',
    title: 'Deployment, Upgrades & Health Checks',
    summary:
      'One script (start.sh) handles Docker installation, Caddy HTTPS, RAM disk mounting, and safe zero-data-loss upgrades.',
    bullets: [
      {
        label: 'Fresh VPS with MongoDB Atlas & HTTPS',
        detail:
          'Pass DOMAIN and MONGODB_URL once; start.sh persists both into .env (mode 600) and automatically skips local MongoDB.',
      },
      {
        label: 'Safe Upgrades',
        detail:
          'Pull latest code and re-run start.sh anytime — all users, Drive tokens, Colab accounts, subtitles, and media stay intact.',
      },
      {
        label: 'Readiness Verification',
        detail:
          'GET /api/health/ready returns HTTP 200 with database, storage, and redis checks.',
      },
    ],
    code: {
      label: 'Server Commands (Secrets Redacted)',
      content: `# Fresh install with MongoDB Atlas + Automatic HTTPS
DOMAIN=<YOUR_LUMIO_DOMAIN> \\
MONGODB_URL="mongodb+srv://<USER>:<PASS>@<CLUSTER>/<DB>?retryWrites=true&w=majority" \\
sudo -E bash start.sh

# Routine upgrade (zero data loss)
git pull origin main && sudo bash start.sh

# Verify health
curl -s http://127.0.0.1/api/health/ready`,
    },
  },
];

export const ENV_REFERENCE: EnvVarDoc[] = [
  { name: 'STORAGE_DIR', group: 'Core & DB', placeholder: '/mnt/storage', description: 'Host directory for videos, metadata, sprites, subtitles, and backups.' },
  { name: 'MONGODB_URL', group: 'Core & DB', placeholder: 'mongodb+srv://<USER>:<PASS>@<CLUSTER>/<DB>', description: 'Optional MongoDB Atlas URI. Automatically skips local Docker MongoDB.' },
  { name: 'DATABASE_NAME', group: 'Core & DB', placeholder: 'media_db', description: 'MongoDB database name.' },
  { name: 'DOMAIN', group: 'Core & DB', placeholder: '<YOUR_LUMIO_DOMAIN>', description: 'Domain name for automatic Caddy Let\'s Encrypt HTTPS (defaults to :80).' },
  { name: 'REDIS_PASSWORD', group: 'Core & DB', placeholder: '<RANDOM_SECRET>', description: 'Optional password protecting the internal Redis queue & Pub/Sub.' },
  { name: 'JWT_SECRET_KEY', group: 'Auth & Security', placeholder: '<64_CHAR_HEX_SECRET>', description: 'HS256 signing secret (>=32 chars). Auto-synced in MongoDB across server moves.' },
  { name: 'ADMIN_USERNAME', group: 'Auth & Security', placeholder: 'admin', description: 'Primary administrator username.' },
  { name: 'ADMIN_DEFAULT_PASSWORD', group: 'Auth & Security', placeholder: '<RANDOM_SECRET>', description: 'Initial admin password seeded once on a fresh database.' },
  { name: 'SECRET_VAULT_SLUG', group: 'Auth & Security', placeholder: '<SECRET_VAULT_SLUG>', description: 'Private URL path segment for web Vault (/v/<SECRET_VAULT_SLUG>).' },
  { name: 'ALLOW_PUBLIC_REGISTRATION', group: 'Auth & Security', placeholder: 'false', description: 'Allow self-registration at POST /api/auth/register.' },
  { name: 'CSRF_ENFORCE_COOKIE_AUTH', group: 'Auth & Security', placeholder: 'true', description: 'Enforce X-CSRF-Token double-submit verification on cookie-only mutations.' },
  { name: 'ACCESS_TOKEN_EXPIRE_MINUTES', group: 'Auth & Security', placeholder: '10080 (7 days)', description: 'JWT access token lifetime before automatic refresh rotation.' },
  { name: 'REFRESH_TOKEN_EXPIRE_DAYS', group: 'Auth & Security', placeholder: '30', description: 'Single-use rotating refresh token lifetime.' },
  { name: 'SIGNED_MEDIA_URL_TTL_SECONDS', group: 'Auth & Security', placeholder: '900 (15 min)', description: 'Lifetime for HMAC-signed stream, subtitle, sprite, and HLS URLs.' },
  { name: 'PROCESSING_CPUS / PROCESSING_MEM_LIMIT', group: 'Streaming & Limits', placeholder: '4 / 6g', description: 'Docker CPU/RAM allocation for media_backend.' },
  { name: 'STREAMER_CPUS / STREAMER_MEM_LIMIT', group: 'Streaming & Limits', placeholder: '2 / 512m', description: 'Docker CPU/RAM allocation for media_go_streamer.' },
  { name: 'RESERVED_DISK_RATIO', group: 'Streaming & Limits', placeholder: '0.10', description: 'Preserves 10% free SSD capacity (min 1 GB floor) for system stability.' },
  { name: 'HLS_RAM_DIR / HLS_RAM_SIZE', group: 'Streaming & Limits', placeholder: '/mnt/hls-ram / 4G', description: 'tmpfs RAM disk path & size for live fMP4 HLS segments.' },
  { name: 'REQUIRE_VPN_FOR_DISCOVER', group: 'VPN & Cloud', placeholder: 'true', description: 'Blocks Discover torrent downloads unless Gluetun WireGuard is connected.' },
  { name: 'GLUETUN_API_KEY', group: 'VPN & Cloud', placeholder: '<RANDOM_SECRET>', description: 'API key for internal Gluetun WireGuard control server.' },
  { name: 'TMDB_API_KEY', group: 'VPN & Cloud', placeholder: '<OPTIONAL_KEY>', description: 'Optional TMDB key for enhanced posters & series metadata.' },
  { name: 'GOOGLE_OAUTH_CLIENT_ID / SECRET', group: 'VPN & Cloud', placeholder: '<OPTIONAL_OAUTH>', description: 'Optional Google OAuth credentials (also configurable via Web UI).' },
];

export const API_GROUPS: ApiGroupDoc[] = [
  {
    id: 'auth',
    title: 'Authentication, Sessions & Users',
    subtitle: '/api/auth/* — Login, rotating refresh tokens, 6-digit web codes, devices & admin RBAC',
    accent: 'text-violet-300',
    endpoints: [
      { method: 'GET', path: '/api/auth/status', access: 'Public', summary: 'Returns whether authentication and/or the 6-digit mobile web-code gate are enabled.' },
      { method: 'POST', path: '/api/auth/token', access: 'Public', body: '{username, password}', exampleBody: '{"username":"<USERNAME>","password":"<PASSWORD>"}', summary: 'Authenticates credentials, sets HttpOnly cookies, and returns rotating refresh_token in JSON when X-Auth-Token-Mode: mobile is sent.' },
      { method: 'POST', path: '/api/auth/register', access: 'Public', body: '{username, password, display_name?}', exampleBody: '{"username":"<USERNAME>","password":"<PASSWORD>","display_name":"Viewer"}', summary: 'Creates a new personal user account (only when ALLOW_PUBLIC_REGISTRATION=true).' },
      { method: 'POST', path: '/api/auth/refresh', access: 'Public', body: 'Cookie refresh_token OR {refresh_token}', exampleBody: '{"refresh_token":"<REFRESH_TOKEN>"}', summary: 'Rotates single-use refresh token and issues a fresh access token; rejects replayed or revoked sessions (401).' },
      { method: 'POST', path: '/api/auth/logout', access: 'User', body: '{refresh_token?}', exampleBody: '{"refresh_token":"<REFRESH_TOKEN>"}', summary: 'Revokes refresh token & current device session and clears auth cookies.' },
      { method: 'GET', path: '/api/auth/me', access: 'User', query: ['strict'], summary: 'Returns current authenticated user profile, role, avatar, and granular permissions.' },
      { method: 'PATCH', path: '/api/auth/me/avatar', access: 'User', body: '{avatar?}', exampleBody: '{"avatar":"neon_prism"}', summary: 'Updates the signed-in user avatar preset (or assigns a random preset if omitted).' },
      { method: 'POST', path: '/api/auth/web-code/generate', access: 'User (Strict)', summary: 'Generates a single-use 6-digit code (180s TTL) in mobile to unlock a desktop browser.' },
      { method: 'POST', path: '/api/auth/web-code/verify', access: 'Public', body: '{code}', exampleBody: '{"code":"123456"}', summary: 'Exchanges a valid 6-digit mobile code for a web session.' },
      { method: 'GET', path: '/api/auth/sessions', access: 'User', summary: 'Lists signed-in devices for the current user (always empty for admin).' },
      { method: 'POST', path: '/api/auth/sessions/revoke-others', access: 'User', summary: 'Remotely signs out all other device sessions except the active device.' },
      { method: 'DELETE', path: '/api/auth/sessions/{session_id}', access: 'User', summary: 'Remotely signs out a single device session (owner or admin).' },
      { method: 'GET', path: '/api/auth/admin/users', access: 'Admin', summary: 'Lists all users, roles, permissions, media counts, and global auth policy.' },
      { method: 'POST', path: '/api/auth/admin/users', access: 'Admin', body: '{username, password, display_name?, role, permissions?}', exampleBody: '{"username":"alex","password":"<TEMP_PASS>","role":"member"}', summary: 'Creates a user account with role and custom feature permissions.' },
      { method: 'PATCH', path: '/api/auth/admin/users/{username}', access: 'Admin', body: '{role?, display_name?, password?, disabled?, permissions?}', summary: 'Updates user role, display name, password, permissions, or disabled state.' },
      { method: 'DELETE', path: '/api/auth/admin/users/{username}', access: 'Admin', summary: 'Deletes a user account (guards against self-delete or deleting last admin).' },
      { method: 'POST', path: '/api/auth/admin/policy', access: 'Admin', body: '{web_code_required}', exampleBody: '{"web_code_required":false}', summary: 'Toggles global web-code gate policy from Admin Console.' },
      { method: 'GET', path: '/api/auth/admin/sessions', access: 'Admin', summary: 'Lists all active non-admin device sessions.' },
      { method: 'POST', path: '/api/auth/admin/sessions/cleanup', access: 'Admin', summary: 'Merges duplicate device rows and purges any legacy admin session entries.' },
    ],
  },
  {
    id: 'media',
    title: 'Media Library, Streaming, Quotas & Analytics',
    subtitle: '/api/media/* — Catalog, 32 MB Go Range streaming, uploads, signed URLs & playback health',
    accent: 'text-sky-300',
    endpoints: [
      { method: 'GET', path: '/api/media', access: 'User', query: ['page', 'limit', 'status', 'search', 'owner', 'include_hidden', 'only_hidden', 'exclude_source', 'verify_drive'], summary: 'Paginated catalog scoped to current user (or all users for admin). Use only_hidden=1 for Private Vault.' },
      { method: 'GET', path: '/api/media/{video_id}', access: 'User', summary: 'Detailed metadata, tracks, resolution, poster, and status for one video.' },
      { method: 'DELETE', path: '/api/media/{video_id}', access: 'User', summary: 'Deletes media record & metadata; unlinks disk payload only when shared reference count reaches 0.' },
      { method: 'POST', path: '/api/media/upload', access: 'User', permission: 'uploads', body: 'multipart/form-data (file, folder_path?)', summary: 'Uploads a local video directly into server storage (enforces 10% SSD reserve / auto-evict).' },
      { method: 'POST', path: '/api/media/ingest-url', access: 'User', permission: 'downloads', body: '{url, title?, headers?, is_hidden?, folder_path?}', exampleBody: '{"url":"https://cdn.example.com/sample.mp4","title":"Sample"}', summary: 'Downloads a direct media URL with SSRF checks; reuses public Shared Cache at 0 quota if already on disk.' },
      { method: 'POST', path: '/api/media/{video_id}/flags', access: 'User', body: '{is_favorite?, watched?, folder_path?, is_hidden?}', summary: 'Updates favorite, watched, folder, or Vault hidden flags.' },
      { method: 'POST', path: '/api/media/bulk', access: 'User', body: '{action, video_ids[]}', exampleBody: '{"action":"favorite","video_ids":["<VIDEO_ID>"]}', summary: 'Applies batch actions (favorite, watched, delete, download, hide, unhide).' },
      { method: 'POST', path: '/api/media/{video_id}/progress', access: 'User', body: '{position_seconds, duration_seconds?, watched?}', exampleBody: '{"position_seconds":320,"duration_seconds":5400}', summary: 'Persists playback resume position and watched status.' },
      { method: 'POST', path: '/api/media/{video_id}/signed-urls', access: 'User', summary: 'Issues 15-minute HMAC-signed URLs for stream, poster, sprites, audio tracks, and subtitles.' },
      { method: 'GET', path: '/api/media/{video_id}/stream', access: 'Signed URL', query: ['download', 'sig', 'exp', 'u'], summary: 'RFC 9110 Range video stream served by go-streamer (32 MB bursts) with automatic FastAPI failover.' },
      { method: 'GET', path: '/api/media/{video_id}/stream-status', access: 'User', summary: 'Live Drive fetch throughput and RAM cache metrics for the player HUD.' },
      { method: 'POST', path: '/api/media/{video_id}/prewarm', access: 'User', summary: 'Pre-warms the first 4 MB of a video into OS page cache for sub-second playback start.' },
      { method: 'GET', path: '/api/media/{video_id}/audio/{track_index}', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Streams an extracted isolated audio track for multi-track sync.' },
      { method: 'GET', path: '/api/media/{video_id}/subtitles/{track_index}', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Serves an extracted embedded subtitle track as WebVTT.' },
      { method: 'GET', path: '/api/media/{video_id}/thumbnails.vtt', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Serves WebVTT seekbar preview cues (generates sprites on demand).' },
      { method: 'GET', path: '/api/media/{video_id}/sprites.jpg', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Serves seekbar sprite sheet image.' },
      { method: 'POST', path: '/api/media/{video_id}/hls/start', access: 'User', body: '{start_seconds?, audio_track?, quality?}', summary: 'Starts a RAM-backed adaptive fMP4 HLS session for a local video.' },
      { method: 'POST', path: '/api/media/{video_id}/download', access: 'User', permission: 'downloads', summary: 'Downloads a REMOTE_ONLY Drive video onto local SSD.' },
      { method: 'POST', path: '/api/media/{video_id}/upload-drive', access: 'User', permission: 'drive', body: '{folder_id?, account_id?, delete_local?, force?}', summary: 'Uploads a local video to Google Drive (Vault videos route to vault/ automatically).' },
      { method: 'GET', path: '/api/media/my-quota', access: 'User', summary: 'Returns user personal quota usage plus zero-quota Shared Cache stats.' },
      { method: 'POST', path: '/api/media/scan-local', access: 'Admin', summary: 'Scans local videos directory and reconciles unregistered/missing media.' },
      { method: 'POST', path: '/api/media/deduplicate', access: 'Admin', query: ['include_hidden'], summary: 'Removes duplicate titles, identical file hashes, and perceptual dHash copies.' },
      { method: 'POST', path: '/api/media/clear-cache', access: 'User', summary: 'Clears locally cached GDRIVE payloads belonging to the current user.' },
      { method: 'POST', path: '/api/media/telemetry/playback', access: 'User', body: '{video_id, startup_ms?, rebuffer_count?, error_message?, quality?, platform?}', summary: 'Records non-admin playback startup latency, genuine mid-play rebuffers, or errors (skips admin).' },
      { method: 'GET', path: '/api/media/admin/analytics', access: 'Admin', query: ['days'], summary: 'Persisted playback health, Web vs. Android stats, daily trend, Go-Streamer load, and user storage quotas.' },
      { method: 'DELETE', path: '/api/media/admin/analytics', access: 'Admin', summary: 'Clears all historical playback telemetry events from MongoDB and RAM.' },
    ],
  },
  {
    id: 'transfers',
    title: 'Transfers, Live SSE & Notifications',
    subtitle: '/api/media/transfers/* & /api/media/notifications — Real-time Server-Sent Events and alerts',
    accent: 'text-cyan-300',
    endpoints: [
      { method: 'GET', path: '/api/media/transfers/active', access: 'User', query: ['include_hidden'], summary: 'Lists active and recent transfer jobs for the current user.' },
      { method: 'GET', path: '/api/media/transfers/stream', access: 'Signed URL', query: ['once', 'include_hidden', 'sig', 'exp', 'u'], summary: 'Server-Sent Events (text/event-stream) pushing live transfer progress, Colab jobs & notification counts.' },
      { method: 'POST', path: '/api/media/transfers/{video_id}/pause', access: 'User', summary: 'Pauses an active torrent transfer.' },
      { method: 'POST', path: '/api/media/transfers/{video_id}/resume', access: 'User', summary: 'Resumes a paused torrent transfer.' },
      { method: 'DELETE', path: '/api/media/transfers/{video_id}', access: 'User', summary: 'Cancels an active transfer or dismisses a failed card and cleans temp files.' },
      { method: 'POST', path: '/api/media/transfers/clear-finished', access: 'User', query: ['include_hidden'], summary: 'Clears completed, failed, or cancelled transfer cards.' },
      { method: 'GET', path: '/api/media/notifications', access: 'User', query: ['include_hidden', 'limit'], summary: 'Returns persistent MongoDB server notifications and unread_count.' },
      { method: 'POST', path: '/api/media/notifications/read', access: 'User', query: ['include_hidden'], body: '{ids?: string[]}', summary: 'Marks specified or all visible notifications as read.' },
      { method: 'DELETE', path: '/api/media/notifications', access: 'User', query: ['include_hidden'], summary: 'Clears visible notifications for the current user.' },
    ],
  },
  {
    id: 'drive',
    title: 'Google Drive Studio & Multi-Account Sync',
    subtitle: '/api/sync/* — OAuth PKCE, multi-account browsing, direct HTTP/2 streaming, insights & transfers',
    accent: 'text-emerald-300',
    endpoints: [
      { method: 'GET', path: '/api/sync/oauth/status', access: 'User', summary: 'Checks whether server-side Google OAuth 2.0 Web Client credentials are configured.' },
      { method: 'POST', path: '/api/sync/oauth/client', access: 'Admin', body: '{client_json?, client_id?, client_secret?, redirect_uri?}', summary: 'Saves Google Cloud OAuth 2.0 client credentials on server.' },
      { method: 'POST', path: '/api/sync/oauth/start', access: 'User', permission: 'drive', body: '{mode?, redirect_uri?}', summary: 'Generates a Google OAuth 2.0 Authorization Code + PKCE sign-in URL.' },
      { method: 'GET', path: '/api/sync/oauth/callback', access: 'Public', query: ['code', 'state'], summary: 'PKCE OAuth redirect callback that links the Google Drive account.' },
      { method: 'GET', path: '/api/sync/config', access: 'User', permission: 'drive', summary: 'Returns masked Google Drive configuration for the current user.' },
      { method: 'POST', path: '/api/sync/config', access: 'User', permission: 'drive', body: '{auth_type?, api_key?, service_account_json?, oauth_token?, folder_id?, clear_credentials?}', summary: 'Updates or clears Drive credentials safely.' },
      { method: 'GET', path: '/api/sync/drive-info', access: 'User', permission: 'drive', summary: 'Refreshes and returns primary Drive account email, profile, and quota.' },
      { method: 'GET', path: '/api/sync/accounts', access: 'User', permission: 'drive', summary: 'Lists primary and secondary Google Drive accounts linked by the user.' },
      { method: 'GET', path: '/api/sync/accounts/quotas', access: 'User', permission: 'drive', query: ['force'], summary: 'Live per-account and combined storage quotas across all linked Google accounts.' },
      { method: 'DELETE', path: '/api/sync/accounts/{account_id}', access: 'User', permission: 'drive', summary: 'Unlinks a secondary Google Drive account.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/browse', access: 'User', permission: 'drive', query: ['view', 'folder_id', 'search', 'file_type', 'min_size', 'modified_days', 'owner', 'starred_only', 'page_token', 'page_size', 'fetch_all'], summary: 'Browses Drive views (my_drive, recent, starred, shared_with_me, shared_drives, trash) or account_id=all.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/folders', access: 'User', permission: 'drive', body: '{name, parent_id?}', summary: 'Creates a folder inside Google Drive.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/upload', access: 'User', permission: 'drive', body: 'multipart/form-data (file, parent_id?)', summary: 'Streams a file directly into a Google Drive folder.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/batch', access: 'User', permission: 'drive', body: '{action, file_ids[], target_folder_id?, source_folder_id?, permanent?}', summary: 'Executes batch Drive actions (star, unstar, trash, restore, delete, move, copy).' },
      { method: 'DELETE', path: '/api/sync/accounts/{account_id}/trash', access: 'User', permission: 'drive', summary: 'Permanently empties Drive Trash for this account.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/details', access: 'User', permission: 'drive', summary: 'Rich Drive metadata for the inspector drawer.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/signed-urls', access: 'User', permission: 'drive', summary: 'Issues signed stream, download, and thumbnail URLs for a Drive file.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/stream', access: 'Signed URL', query: ['download', 'sig', 'exp', 'u'], summary: 'Streams a Google Drive file directly via go-streamer HTTP/2 or DriveStreamAccelerator.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/thumbnail', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Proxies Drive file thumbnail with private browser caching.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/prewarm', access: 'User', permission: 'drive', summary: 'Warms head + EOF blocks in RAM for instant playback.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/telemetry', access: 'User', permission: 'drive', summary: 'Returns live RAM cache & parallel prefetch stats for a Drive stream.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/import-to-server', access: 'User', permission: 'drive', body: '{is_hidden?, folder_path?}', summary: 'Downloads a Drive video onto VPS SSD for Library or Vault.' },
      { method: 'PATCH', path: '/api/sync/accounts/{account_id}/files/{file_id}/rename', access: 'User', permission: 'drive', body: '{name}', summary: 'Renames a file or folder in Google Drive.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/move', access: 'User', permission: 'drive', body: '{target_folder_id, source_folder_id?}', summary: 'Moves an item within the same Drive account.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/copy', access: 'User', permission: 'drive', body: '{name?, parent_id?}', summary: 'Duplicates a file within the same Drive account.' },
      { method: 'PATCH', path: '/api/sync/accounts/{account_id}/files/{file_id}/star', access: 'User', permission: 'drive', body: '{starred}', summary: 'Stars or unstars a Drive item.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/restore', access: 'User', permission: 'drive', summary: 'Restores an item from Drive Trash.' },
      { method: 'DELETE', path: '/api/sync/accounts/{account_id}/files/{file_id}', access: 'User', permission: 'drive', query: ['permanent'], summary: 'Trashes or permanently deletes a Drive item.' },
      { method: 'GET', path: '/api/sync/accounts/{account_id}/files/{file_id}/sharing', access: 'User', permission: 'drive', summary: 'Inspects sharing links and permissions.' },
      { method: 'POST', path: '/api/sync/accounts/{account_id}/files/{file_id}/sharing', access: 'User', permission: 'drive', body: '{enabled, role?}', summary: 'Toggles or updates "Anyone with the link" sharing.' },
      { method: 'DELETE', path: '/api/sync/accounts/{account_id}/files/{file_id}/sharing/{permission_id}', access: 'User', permission: 'drive', summary: 'Revokes a specific sharing permission.' },
      { method: 'GET', path: '/api/sync/storage/insights', access: 'User', permission: 'drive', query: ['account_id'], summary: 'Scans connected accounts for storage breakdown, largest files, and duplicate groups.' },
      { method: 'POST', path: '/api/sync/transfer/start', access: 'User', permission: 'drive', body: '{source_account_id, dest_account_id, items[], dest_folder_id, mode}', summary: 'Starts a zero-disk streaming transfer between two Google Drive accounts.' },
      { method: 'GET', path: '/api/sync/transfer/jobs', access: 'User', permission: 'drive', summary: 'Lists active and recent Drive-to-Drive transfers.' },
      { method: 'POST', path: '/api/sync/transfer/{transfer_id}/pause', access: 'User', permission: 'drive', summary: 'Pauses a Drive-to-Drive transfer.' },
      { method: 'POST', path: '/api/sync/transfer/{transfer_id}/resume', access: 'User', permission: 'drive', summary: 'Resumes a Drive-to-Drive transfer.' },
      { method: 'POST', path: '/api/sync/transfer/{transfer_id}/cancel', access: 'User', permission: 'drive', summary: 'Cancels a Drive-to-Drive transfer.' },
      { method: 'POST', path: '/api/sync/transfer/{transfer_id}/retry', access: 'User', permission: 'drive', summary: 'Retries a failed or cancelled Drive-to-Drive transfer.' },
      { method: 'POST', path: '/api/sync/trigger', access: 'User', permission: 'drive', summary: 'Triggers Google Drive catalog sync.' },
      { method: 'POST', path: '/api/sync/schedule', access: 'User', permission: 'drive', body: '{interval_minutes}', summary: 'Sets periodic auto-sync interval in minutes (0 disables).' },
      { method: 'POST', path: '/api/sync/purge-disconnected', access: 'User', permission: 'drive', body: '{include_all_cloud?}', summary: 'Purges orphaned REMOTE_ONLY Drive entries while keeping local videos safe.' },
    ],
  },
  {
    id: 'subtitles',
    title: 'AI Subtitles & Interactive Transcripts',
    subtitle: '/api/subtitles/* — Whisper Large V3 transcription, VTT/SRT/JSON cues & cancellation',
    accent: 'text-amber-300',
    endpoints: [
      { method: 'POST', path: '/api/subtitles/generate', access: 'User', permission: 'subtitles', body: '{source_type, source_id, account_id?, title?, language?, task?, engine?, force?}', exampleBody: '{"source_type":"local","source_id":"<VIDEO_ID>","language":"en","force":false}', summary: 'Queues a Colab GPU Whisper Large V3 subtitle job for Local, Vault, or Drive media.' },
      { method: 'GET', path: '/api/subtitles/{source_type}/{source_id}', access: 'User', summary: 'Lists saved subtitle tracks and any active generation job for a video.' },
      { method: 'GET', path: '/api/subtitles/{track_id}/content', access: 'Signed URL', query: ['format', 'sig', 'exp', 'u'], summary: 'Serves subtitle content as WebVTT (.vtt), SubRip (.srt), or JSON cues [{start_ms, end_ms, text}].' },
      { method: 'DELETE', path: '/api/subtitles/{track_id}', access: 'User', permission: 'subtitles', summary: 'Deletes a subtitle track from MongoDB and local disk.' },
      { method: 'POST', path: '/api/subtitles/jobs/{job_id}/cancel', access: 'User', permission: 'subtitles', summary: 'Cancels a queued/running subtitle job and tears down the Colab GPU if idle.' },
    ],
  },
  {
    id: 'admin-ai',
    title: 'Admin Colab AI Compute',
    subtitle: '/api/admin/ai-accounts/* — Ephemeral Colab GPU OAuth, ladder settings, CU usage & recovery',
    accent: 'text-orange-300',
    endpoints: [
      { method: 'GET', path: '/api/admin/ai-accounts/status', access: 'Admin', summary: 'Colab CLI, FFmpeg, keyring readiness, GPU ladder, and circuit-breaker state.' },
      { method: 'GET', path: '/api/admin/ai-accounts', access: 'Admin', summary: 'Lists linked Colab AI accounts, compute units, active selection, and GPU preference.' },
      { method: 'POST', path: '/api/admin/ai-accounts/oauth/start', access: 'Admin', summary: 'Starts guided Google Colab OAuth flow and returns {session_id, auth_url}.' },
      { method: 'POST', path: '/api/admin/ai-accounts/oauth/complete', access: 'Admin', body: '{session_id, auth_code, label?}', summary: 'Completes Colab OAuth login and saves encrypted profile in MongoDB.' },
      { method: 'POST', path: '/api/admin/ai-accounts/{account_id}/refresh', access: 'Admin', summary: 'Refreshes OAuth token and Compute Units for a Colab account.' },
      { method: 'DELETE', path: '/api/admin/ai-accounts/{account_id}', access: 'Admin', summary: 'Removes a linked Colab AI account.' },
      { method: 'PATCH', path: '/api/admin/ai-accounts/settings', access: 'Admin', body: '{gpu_preference?, active_account_id?, auto_fallback?}', summary: 'Updates preferred GPU tier (auto_best, T4, L4, A100) and auto-fallback.' },
      { method: 'GET', path: '/api/admin/ai-accounts/usage', access: 'Admin', query: ['status', 'page', 'limit'], summary: 'Paginated history of Colab subtitle jobs, GPU tiers, audio duration, and CU cost.' },
      { method: 'POST', path: '/api/admin/ai-accounts/usage/{job_id}/retry', access: 'Admin', summary: 'Retries a single failed AI subtitle job.' },
      { method: 'POST', path: '/api/admin/ai-accounts/usage/retry-failed', access: 'Admin', summary: 'Retries all failed AI subtitle jobs.' },
      { method: 'GET', path: '/api/admin/ai-accounts/interrupted-batch', access: 'Admin', summary: 'Lists subtitle jobs interrupted by a server restart.' },
      { method: 'POST', path: '/api/admin/ai-accounts/interrupted-batch/resume', access: 'Admin', summary: 'Resumes interrupted subtitle batch jobs.' },
      { method: 'POST', path: '/api/admin/ai-accounts/interrupted-batch/discard', access: 'Admin', summary: 'Discards interrupted subtitle batch state.' },
      { method: 'POST', path: '/api/admin/ai-accounts/circuit-reset', access: 'Admin', summary: 'Resets the Colab quota circuit breaker.' },
      { method: 'POST', path: '/api/admin/ai-accounts/clear-stale-jobs', access: 'Admin', summary: 'Clears stuck or orphaned Colab job entries.' },
    ],
  },
  {
    id: 'discover-hls',
    title: 'Discover Catalog, Torrents & RAM HLS',
    subtitle: '/api/discover/* & /api/hls/* — VPN-gated downloads, season packs & tmpfs HLS segments',
    accent: 'text-indigo-300',
    endpoints: [
      { method: 'GET', path: '/api/discover/catalog', access: 'User', permission: 'discover', query: ['type', 'search', 'limit'], summary: 'Fetches popular or searched movie/series catalog entries.' },
      { method: 'GET', path: '/api/discover/meta/{type}/{id}', access: 'User', permission: 'discover', summary: 'Fetches rich title metadata and season/episode lists.' },
      { method: 'GET', path: '/api/discover/streams', access: 'User', permission: 'discover', query: ['type', 'id', 'addon_url'], summary: 'Fetches ranked torrent stream candidates with automatic failover.' },
      { method: 'POST', path: '/api/discover/download', access: 'User', permission: 'downloads', body: '{infohash, file_idx, title?, filename?, poster_url?, imdb_id?, media_type?, series_name?, season_number?, episode_number?, force?}', summary: 'Queues a VPN-gated torrent download into local storage (reuses Shared Cache when available).' },
      { method: 'POST', path: '/api/discover/download-season', access: 'User', permission: 'downloads', body: '{imdb_id, series_name, season, poster_url?, max_episodes?}', summary: 'Queues best-quality downloads for all episodes in a TV season.' },
      { method: 'GET', path: '/api/hls/{session_id}/playlist.m3u8', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Serves live HLS playlist from tmpfs RAM disk.' },
      { method: 'GET', path: '/api/hls/{session_id}/{filename}', access: 'Signed URL', query: ['sig', 'exp', 'u'], summary: 'Serves init.mp4 or 5-second seg_XXXX.m4s segments from RAM via go-streamer.' },
      { method: 'POST', path: '/api/hls/{session_id}/seek', access: 'User', query: ['start'], summary: 'Restarts active FFmpeg HLS session cleanly at the target timestamp.' },
      { method: 'POST', path: '/api/hls/{session_id}/stop', access: 'User', summary: 'Stops FFmpeg and deletes the RAM segment directory.' },
      { method: 'DELETE', path: '/api/hls/{session_id}', access: 'User', summary: 'Alias to stop an HLS session and clean RAM segments.' },
    ],
  },
  {
    id: 'vpn',
    title: 'WireGuard VPN (Admin Only)',
    subtitle: '/api/vpn/* — Gluetun status, encrypted config backup & browser wg0.conf upload',
    accent: 'text-emerald-300',
    endpoints: [
      { method: 'GET', path: '/api/vpn/status', access: 'Admin', query: ['force'], summary: 'Returns Gluetun VPN state, masked public IP, provider, country flag, city, RX/TX traffic, and uptime.' },
      { method: 'GET', path: '/api/vpn/wireguard', access: 'Admin', summary: 'Returns non-secret WireGuard wg0.conf summary (private keys never exposed).' },
      { method: 'POST', path: '/api/vpn/wireguard', access: 'Admin', body: 'multipart/form-data (file: wg0.conf)', summary: 'Sanitizes wg0.conf, resolves endpoints, encrypts MongoDB backup, saves to Gluetun, and reloads tunnel.' },
    ],
  },
  {
    id: 'playlists-client',
    title: 'Playlists & Continue Watching',
    subtitle: '/api/playlists/* & /api/client/* — Custom collections & browser-isolated watch resume',
    accent: 'text-fuchsia-300',
    endpoints: [
      { method: 'GET', path: '/api/playlists', access: 'User', summary: 'Lists custom playlists owned by the current user.' },
      { method: 'POST', path: '/api/playlists', access: 'User', body: '{name, video_ids[]}', exampleBody: '{"name":"Weekend Watch","video_ids":["<VIDEO_ID>"]}', summary: 'Creates a new custom playlist.' },
      { method: 'POST', path: '/api/playlists/{playlist_id}/items', access: 'User', body: '{video_ids[], mode}', summary: 'Adds or removes videos from a playlist (mode: add | remove).' },
      { method: 'DELETE', path: '/api/playlists/{playlist_id}', access: 'User', summary: 'Deletes a playlist.' },
      { method: 'POST', path: '/api/client/session', access: 'User', body: '{client_id?, ...meta}', summary: 'Registers browser profile (no-op for admin accounts).' },
      { method: 'GET', path: '/api/client/sessions', access: 'Admin', summary: 'Lists non-admin browser profiles and IP histories.' },
      { method: 'GET', path: '/api/client/continue-watching', access: 'User', query: ['client_id'], summary: 'Returns client-isolated Continue Watching list (prunes videos missing on current server).' },
      { method: 'POST', path: '/api/client/continue-watching', access: 'User', body: '{item_id, title, source_type, position_seconds, duration_seconds, watched?}', summary: 'Upserts Continue Watching resume state.' },
      { method: 'DELETE', path: '/api/client/continue-watching/{item_id}', access: 'User', query: ['client_id'], summary: 'Removes an item from Continue Watching.' },
    ],
  },
  {
    id: 'health-storage',
    title: 'Health, Storage Guard & Metrics',
    subtitle: '/api/health/* & /api/metrics — Probes, disk breakdown, 85% auto-evict policy & Prometheus',
    accent: 'text-teal-300',
    endpoints: [
      { method: 'GET', path: '/api/health/live', access: 'Public', summary: 'Lightweight container liveness probe ({"status":"alive"}).' },
      { method: 'GET', path: '/api/health/ready', access: 'Public', summary: 'Readiness probe checking database, storage path writability, and Redis queue.' },
      { method: 'GET', path: '/api/health', access: 'Public', summary: 'Minimal status for non-admins; full CPU, RAM, storage, Go-Streamer, Colab AI & build telemetry for admins.' },
      { method: 'GET', path: '/api/health/storage-breakdown', access: 'Admin', summary: 'Disk usage across videos, artwork/subtitles, database, and cloud cache.' },
      { method: 'GET', path: '/api/health/storage-policy', access: 'Admin', summary: 'Returns 85% auto-evict disk guard policy, live used_pct, and eligible Drive-backed copy summary.' },
      { method: 'POST', path: '/api/health/storage-policy', access: 'Admin', body: '{enabled?, threshold_pct?}', exampleBody: '{"enabled":true,"threshold_pct":85}', summary: 'Enables/disables or tunes the 85% auto-evict disk guard.' },
      { method: 'POST', path: '/api/health/storage-evict', access: 'Admin', summary: 'Manually converts eligible non-Vault Drive-backed local videos back to REMOTE_ONLY.' },
      { method: 'GET', path: '/api/metrics', access: 'Internal', summary: 'Prometheus text exposition format metrics (Admin-gated and edge-blocked by Caddy).' },
    ],
  },
  {
    id: 'prefs-internal',
    title: 'App Preferences, Bookmarks & Internal Routes',
    subtitle: 'Client sync endpoints, native adblock feed, tenant-scoped metadata & Go resolver',
    accent: 'text-zinc-300',
    endpoints: [
      { method: 'GET', path: '/api/media/user-prefs/browser', access: 'User', summary: 'Reads synced mobile browser bookmarks, speed dials, and custom adblock rules.' },
      { method: 'PUT', path: '/api/media/user-prefs/browser', access: 'User', body: '{bookmarks?, speed_dials?, custom_adblock?}', summary: 'Saves synced mobile browser preferences.' },
      { method: 'GET', path: '/api/media/user-prefs/app', access: 'User', summary: 'Reads per-user UI preferences (theme, layout).' },
      { method: 'PUT', path: '/api/media/user-prefs/app', access: 'User', body: '{web_theme?, ...}', summary: 'Saves per-user UI preferences.' },
      { method: 'GET', path: '/api/media/video-bookmarks', access: 'User', summary: 'Reads scene timestamp bookmarks across videos.' },
      { method: 'PUT', path: '/api/media/video-bookmarks', access: 'User', body: '{bookmarks}', summary: 'Updates scene timestamp bookmarks.' },
      { method: 'GET', path: '/api/media/adblock/feed', access: 'User', summary: 'Serves bundled + auto-refreshed native Android ad/tracker blocklist.' },
      { method: 'GET', path: '/api/media/vault-info', access: 'User', permission: 'vault', summary: 'Returns Vault status & counts for authorized users.' },
      { method: 'POST', path: '/api/media/vault/move-drive-to-vault', access: 'User', permission: 'vault', summary: 'Organizes Drive-backed Vault videos into the vault/ Drive folder.' },
      { method: 'GET', path: '/metadata/{video_id}/{asset_path}', access: 'Signed URL', summary: 'Serves tenant-scoped posters (WebP negotiated), hover previews, and thumbnails.' },
      { method: 'GET', path: '/internal/stream-resolve', access: 'Internal', query: ['kind', 'id', 'username', 'sid', 'auth_mode', 'track', 'asset'], summary: 'Internal HMAC-authenticated resolver used exclusively by go-streamer (404 at Caddy edge).' },
    ],
  },
  {
    id: 'roadmap',
    title: 'Interactive 1-Year Roadmap & Comments',
    subtitle: '/api/roadmap/* — Custom initiatives, Admin status overrides, priority votes & MongoDB comments',
    accent: 'text-pink-300',
    endpoints: [
      { method: 'GET', path: '/api/roadmap/state', access: 'User', summary: 'Returns custom roadmap items, admin status overrides, vote counts, and all comments grouped by item_id.' },
      { method: 'POST', path: '/api/roadmap/items', access: 'Admin', body: '{title, quarter, month, track, type, priority, status, summary, deliverables[]}', exampleBody: '{"title":"HDR Tone Mapping","quarter":"Q2","month":4,"track":"Streaming & Playback","type":"upgrade","priority":"P1","status":"planned","summary":"HDR10 to SDR pipeline","deliverables":["FFmpeg filter"]}', summary: 'Creates a custom feature, upgrade, or migration on the 1-Year Roadmap.' },
      { method: 'PATCH', path: '/api/roadmap/items/{item_id}', access: 'Admin', body: '{status?, quarter?, month?, priority?, admin_note?}', exampleBody: '{"status":"in_progress"}', summary: 'Updates status, target quarter/month, priority, or admin note on any roadmap item.' },
      { method: 'DELETE', path: '/api/roadmap/items/{item_id}', access: 'Admin', summary: 'Deletes a custom roadmap item and its comments.' },
      { method: 'POST', path: '/api/roadmap/items/{item_id}/comments', access: 'User', body: '{body, tag?}', exampleBody: '{"body":"Would love this for Android TV!","tag":"idea"}', summary: 'Posts a tagged comment or note on any roadmap item (zero IP/device logging).' },
      { method: 'DELETE', path: '/api/roadmap/comments/{comment_id}', access: 'User', summary: 'Deletes a comment (author or Admin only).' },
      { method: 'POST', path: '/api/roadmap/items/{item_id}/vote', access: 'User', summary: 'Toggles a priority upvote on any roadmap item for the signed-in user.' },
    ],
  },
];

export const QUICK_START_STEPS: Array<{
  step: string;
  title: string;
  summary: string;
  snippet: string;
}> = [
  {
    step: '01',
    title: 'Authenticate (Get Your Session)',
    summary:
      'Web browsers use HttpOnly cookies + X-CSRF-Token automatically. Mobile apps and scripts pass X-Auth-Token-Mode: mobile to get both an access token and a rotating refresh token.',
    snippet: `curl -X POST "${REDACTED_BASE_URL}/api/auth/token" \\
  -H "Content-Type: application/json" \\
  -H "X-Auth-Token-Mode: mobile" \\
  -H "X-Client-Id: <DEVICE_ID>" \\
  -d '{"username":"<USERNAME>","password":"<PASSWORD>"}'`,
  },
  {
    step: '02',
    title: 'List Library & Request Signed Stream URLs',
    summary:
      'Fetch your paginated catalog with your Bearer token, then mint short-lived 15-minute HMAC signed URLs for native <video>, ExoPlayer, posters, sprites, and subtitles.',
    snippet: `curl "${REDACTED_BASE_URL}/api/media?page=1&limit=24" \\
  -H "Authorization: Bearer <ACCESS_TOKEN>"

curl -X POST "${REDACTED_BASE_URL}/api/media/<VIDEO_ID>/signed-urls" \\
  -H "Authorization: Bearer <ACCESS_TOKEN>"`,
  },
  {
    step: '03',
    title: 'Stream 32 MB Bursts & Watch Live SSE Queue',
    summary:
      'Play directly through go-streamer with RFC 9110 Range headers (zero Python GIL overhead) and listen to real-time transfer + Colab AI progress over Server-Sent Events.',
    snippet: `curl -H "Range: bytes=0-1048575" \\
  "${REDACTED_BASE_URL}/api/media/<VIDEO_ID>/stream?u=<USERNAME>&exp=<EXP_UNIX>&sig=<HMAC_SIG>"

curl -N "${REDACTED_BASE_URL}/api/media/transfers/stream?u=<USERNAME>&exp=<EXP_UNIX>&sig=<HMAC_SIG>"`,
  },
];

export const AUTH_MODES_TABLE: Array<{
  mode: string;
  client: string;
  headers: string;
  refreshFlow: string;
}> = [
  {
    mode: 'HttpOnly Cookie + CSRF',
    client: 'Desktop & Mobile Web Browsers',
    headers: 'Cookie: access_token=<JWT> + X-CSRF-Token: <CSRF_TOKEN>',
    refreshFlow: 'Automatic silent POST /api/auth/refresh via HttpOnly refresh_token cookie (never exposed to JS).',
  },
  {
    mode: 'Bearer + Rotating JSON Refresh',
    client: 'Android App & CLI Scripts',
    headers: 'Authorization: Bearer <ACCESS_TOKEN> + X-Auth-Token-Mode: mobile',
    refreshFlow: 'Single-flight POST /api/auth/refresh with {"refresh_token":"<REFRESH_TOKEN>"} rotates both tokens atomically.',
  },
  {
    mode: 'HMAC-SHA256 Signed URL',
    client: '<video>, <img>, ExoPlayer, HLS.js',
    headers: 'Query: ?u=<USERNAME>&exp=<EXP_UNIX>&sig=<HMAC_SIG>',
    refreshFlow: 'Short-lived 15 min signature minted via POST /signed-urls and verified identically by FastAPI & go-streamer.',
  },
];

export const HTTP_ERROR_CODES: Array<{ code: string; meaning: string; fix: string }> = [
  { code: '400', meaning: 'Bad Request / Validation Error', fix: 'Check required JSON fields, query types, or file extension.' },
  { code: '401', meaning: 'Unauthorized / Expired / Revoked Session', fix: 'Call POST /api/auth/refresh with your refresh token, or sign in again.' },
  { code: '403', meaning: 'Forbidden (Missing Role, Permission, CSRF, or VPN Off)', fix: 'Check Admin role, user feature permissions, X-CSRF-Token header, or WireGuard VPN status.' },
  { code: '404', meaning: 'Not Found / Tenant Isolated', fix: 'Item does not exist or belongs to another user / hidden Vault.' },
  { code: '429', meaning: 'Too Many Requests (Rate Limited)', fix: 'Wait for the sliding-window cooldown before retrying login.' },
  { code: '507', meaning: 'Insufficient SSD Storage (10% Reserve Floor)', fix: 'Enable the 85% Auto-Evict Guard or click Evict Now in Admin → Storage.' },
];

export function buildRedactedResponsePreview(ep: ApiEndpointDoc): string {
  if (ep.path === '/api/auth/token' || ep.path === '/api/auth/refresh') {
    return JSON.stringify(
      {
        access_token: '<ACCESS_TOKEN>',
        refresh_token: '<REFRESH_TOKEN_IF_MOBILE_HEADER>',
        token_type: 'bearer',
        expires_in: 604800,
        username: '<USERNAME>',
        role: 'member',
        session_id: '<SESSION_ID>',
      },
      null,
      2
    );
  }
  if (ep.path === '/api/media' && ep.method === 'GET') {
    return JSON.stringify(
      {
        items: [
          {
            video_id: '<VIDEO_ID>',
            title: 'Example Cinema Film (2026)',
            status: 'LOCAL_READY',
            resolution_tag: '1080p',
            file_size_bytes: 3420000000,
            is_cached_copy: false,
            has_subtitles: true,
          },
        ],
        page: 1,
        limit: 24,
        total: 42,
        total_pages: 2,
      },
      null,
      2
    );
  }
  if (ep.path.endsWith('/signed-urls')) {
    return JSON.stringify(
      {
        stream_url: `${REDACTED_BASE_URL}/api/media/<VIDEO_ID>/stream?u=<USER>&exp=<EXP>&sig=<HMAC_SIG>`,
        poster_url: `${REDACTED_BASE_URL}/metadata/<VIDEO_ID>/poster.jpg?u=<USER>&exp=<EXP>&sig=<HMAC_SIG>`,
        expires_in: 900,
      },
      null,
      2
    );
  }
  if (ep.path === '/api/health/ready') {
    return JSON.stringify({ status: 'ready', checks: { database: true, storage: true, redis: true } }, null, 2);
  }
  if (ep.path === '/api/health/storage-policy') {
    return JSON.stringify(
      {
        enabled: false,
        threshold_pct: 85,
        target_pct: 80,
        used_pct: 58.4,
        eligible_count: 14,
        eligible_bytes: 42949672960,
      },
      null,
      2
    );
  }
  if (ep.path === '/api/roadmap/state') {
    return JSON.stringify(
      {
        custom_items: [],
        overrides: { 'rm-q1-m1-02': { status: 'in_progress' } },
        votes: { 'rm-q1-m1-02': { count: 4, voted: true } },
        comments_by_item: {
          'rm-q1-m1-02': [
            { comment_id: 'rc-1234', author_username: '<USERNAME>', tag: 'idea', body: 'Add auto-skip toggle!', created_at: '2026-12-29T00:00:00Z' },
          ],
        },
        total_comments: 1,
      },
      null,
      2
    );
  }
  if (ep.path.includes('/stream') && ep.method === 'GET') {
    return 'HTTP/1.1 206 Partial Content\nContent-Type: video/mp4\nContent-Range: bytes 0-33554431/3420000000\nAccept-Ranges: bytes\nX-Served-By: go-streamer';
  }
  if (ep.method === 'DELETE') {
    return JSON.stringify({ deleted: true }, null, 2);
  }
  return JSON.stringify({ status: 'ok', data: '<REDACTED_RESPONSE_PAYLOAD>' }, null, 2);
}

export function extractPathParams(path: string): string[] {
  const matches = path.match(/\{([^}]+)\}/g) || [];
  return Array.from(new Set(matches.map((m) => m.slice(1, -1))));
}

function resolveEndpointUrl(ep: ApiEndpointDoc, paramValues?: Record<string, string>): string {
  const resolvedPath = ep.path.replace(/\{([^}]+)\}/g, (_, key: string) => {
    const val = paramValues?.[key]?.trim();
    return val ? encodeURIComponent(val) : `<${key}>`;
  });
  const querySuffix =
    ep.access === 'Signed URL'
      ? '?u=<USERNAME>&exp=<EXP_UNIX>&sig=<HMAC_SIG>'
      : ep.query && ep.query.length > 0 && ep.method === 'GET'
      ? `?${ep.query.slice(0, 2).map((q) => `${q}=<VALUE>`).join('&')}`
      : '';
  return `${REDACTED_BASE_URL}${resolvedPath}${querySuffix}`;
}

export function buildRedactedCurl(ep: ApiEndpointDoc, paramValues?: Record<string, string>): string {
  const url = resolveEndpointUrl(ep, paramValues);
  const lines = [`curl -X ${ep.method} "${url}"`];
  if (ep.access === 'Internal') {
    lines.push('  -H "X-Internal-Auth: <INTERNAL_HMAC_SECRET>"');
  } else if (ep.access !== 'Public' && ep.access !== 'Signed URL') {
    lines.push('  -H "Authorization: Bearer <ACCESS_TOKEN>"');
  }
  if (ep.method !== 'GET' && ep.method !== 'DELETE' && ep.body && !ep.body.startsWith('multipart/')) {
    lines.push('  -H "Content-Type: application/json"');
    lines.push(`  -d '${ep.exampleBody || '{...}'}'`);
  }
  return lines.join(' \\\n');
}

export function buildRedactedTypeScript(ep: ApiEndpointDoc, paramValues?: Record<string, string>): string {
  const url = resolveEndpointUrl(ep, paramValues);
  const headers: string[] = [];
  if (ep.access === 'Internal') {
    headers.push(`    'X-Internal-Auth': '<INTERNAL_HMAC_SECRET>',`);
  } else if (ep.access !== 'Public' && ep.access !== 'Signed URL') {
    headers.push(`    Authorization: 'Bearer <ACCESS_TOKEN>',`);
  }
  const hasJsonBody =
    ep.method !== 'GET' && ep.method !== 'DELETE' && Boolean(ep.body) && !ep.body?.startsWith('multipart/');
  if (hasJsonBody) {
    headers.push(`    'Content-Type': 'application/json',`);
  }
  const opts: string[] = [`  method: '${ep.method}',`];
  if (headers.length > 0) {
    opts.push(`  headers: {\n${headers.join('\n')}\n  },`);
  }
  if (hasJsonBody) {
    opts.push(`  body: JSON.stringify(${ep.exampleBody || '{}'}),`);
  }
  return `const res = await fetch('${url}', {\n${opts.join('\n')}\n});\n\nif (!res.ok) throw new Error(\`HTTP \${res.status}\`);\nconst data = await res.json();`;
}

export function buildRedactedPython(ep: ApiEndpointDoc, paramValues?: Record<string, string>): string {
  const url = resolveEndpointUrl(ep, paramValues);
  const headers: string[] = [];
  if (ep.access === 'Internal') {
    headers.push(`    "X-Internal-Auth": "<INTERNAL_HMAC_SECRET>",`);
  } else if (ep.access !== 'Public' && ep.access !== 'Signed URL') {
    headers.push(`    "Authorization": "Bearer <ACCESS_TOKEN>",`);
  }
  const hasJsonBody =
    ep.method !== 'GET' && ep.method !== 'DELETE' && Boolean(ep.body) && !ep.body?.startsWith('multipart/');
  const args: string[] = [`    "${url}",`];
  if (headers.length > 0) {
    args.push(`    headers={\n${headers.join('\n')}\n    },`);
  }
  if (hasJsonBody) {
    args.push(`    json=${ep.exampleBody || '{}'},`);
  }
  return `import httpx\n\nwith httpx.Client(http2=True, timeout=30.0) as client:\n    resp = client.${ep.method.toLowerCase()}(\n${args.join('\n')}\n    )\n    resp.raise_for_status()\n    data = resp.json()`;
}
