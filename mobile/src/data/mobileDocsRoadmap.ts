export type MobileRoadmapQuarter = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type MobileRoadmapStatus = 'planned' | 'in_progress' | 'under_review' | 'shipped' | 'deferred';
export type MobileRoadmapPriority = 'P0' | 'P1' | 'P2' | 'Research';
export type MobileRoadmapType = 'feature' | 'upgrade' | 'migration';
export type MobileCommentTag = 'note' | 'idea' | 'priority' | 'question' | 'blocker';

export interface MobileRoadmapItem {
  id: string;
  title: string;
  quarter: MobileRoadmapQuarter;
  month: number;
  track: string;
  type: MobileRoadmapType;
  priority: MobileRoadmapPriority;
  status: MobileRoadmapStatus;
  summary: string;
  deliverables: string[];
  is_custom?: boolean;
}

export interface MobileRoadmapComment {
  comment_id: string;
  item_id: string;
  author_username: string;
  author_display_name: string;
  author_role: string;
  author_avatar?: string;
  tag: MobileCommentTag;
  body: string;
  created_at: string;
}

export interface MobileApiDocItem {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  group: string;
  access: 'Public' | 'User' | 'Admin' | 'Signed URL';
  summary: string;
  curl: string;
}

export const REDACTED_API_HOST = 'https://<YOUR_LUMIO_DOMAIN>';

export const MOBILE_TRACK_COLORS: Record<string, string> = {
  'Streaming & Playback': '#38bdf8',
  'AI & Subtitles': '#a78bfa',
  'Google Drive Studio': '#34d399',
  'Android App & Browser': '#f06a6a',
  'Web Atelier & Discovery': '#fbbf24',
  'Security, Privacy & Vault': '#fb7185',
  'Infra & Migrations': '#2dd4bf',
  'Developer & Ecosystem': '#818cf8',
};

/**
 * Curated highlights across Q1–Q4 using the exact same item IDs as the Web Roadmap,
 * so votes, comments, and admin status overrides stay 100% synced via MongoDB.
 */
export const MOBILE_ROADMAP_SEED: MobileRoadmapItem[] = [
  // Q1
  {
    id: 'rm-q1-m1-01',
    quarter: 'Q1',
    month: 1,
    track: 'Streaming & Playback',
    type: 'upgrade',
    priority: 'P0',
    status: 'shipped',
    title: 'Go-Streamer Zero-GC Buffer Pool & Cloud Fallback',
    summary: 'Recycles 256 KB Range copy buffers via sync.Pool and falls back smoothly to Google Drive streaming if a local cached file is evicted.',
    deliverables: [
      'sync.Pool 256 KB copy buffers on local & Drive streams',
      'ETag If-None-Match 304 responses for non-Range requests',
      'Instant cache invalidation on missing evicted file',
    ],
  },
  {
    id: 'rm-q1-m1-04',
    quarter: 'Q1',
    month: 1,
    track: 'Android App & Browser',
    type: 'upgrade',
    priority: 'P0',
    status: 'shipped',
    title: 'Rotating Refresh Tokens & Gesture Player Polish',
    summary: 'Eliminates unexpected mobile logouts on access-token expiry while adding 2-finger pinch zoom and caption sizing.',
    deliverables: [
      'Single-flight 401 refresh coalescing in mobile api.ts',
      '2-finger pinch-to-zoom Fit ↔ Fill in ExoPlayer',
      'Persisted Compact / Normal / Large caption sizes',
    ],
  },
  {
    id: 'rm-q1-m1-07',
    quarter: 'Q1',
    month: 1,
    track: 'Web Atelier & Discovery',
    type: 'feature',
    priority: 'P1',
    status: 'in_progress',
    title: 'Interactive Docs, API Explorer & 1-Year Roadmap Hub',
    summary: 'In-app docs with redacted API URLs, syntax-highlighted cURL consoles, and live MongoDB-backed roadmap voting & comments.',
    deliverables: [
      'Pinned sidebar & Ctrl+K quick jump palette on Web',
      'Redacted API reference with syntax-highlighted cURL',
      'Native Android Roadmap & API viewer synced with MongoDB',
    ],
  },
  {
    id: 'rm-q1-m1-11',
    quarter: 'Q1',
    month: 1,
    track: 'AI & Subtitles',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Subtitle Drift Offset Slider (±10s Sync Nudge)',
    summary: 'Adjust subtitle timing in ±100ms increments directly inside the Web & Android players and persist per video.',
    deliverables: [
      'Live ±100ms / ±500ms nudge pills inside Audio & CC drawer',
      'Instant VTT cue shift with zero re-buffering',
      'Persisted per-video timing offset in MongoDB',
    ],
  },
  {
    id: 'rm-q1-m1-02',
    quarter: 'Q1',
    month: 1,
    track: 'Streaming & Playback',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Chapter Markers & Auto Intro / Credits Skip',
    summary: 'Parse embedded MKV/MP4 chapters and detect opening/ending segments for 1-tap Skip Intro pills.',
    deliverables: [
      'FFprobe chapter extraction saved on media metadata',
      'Visual chapter ticks on Web & Android seekbars',
      'Floating Skip Intro / Skip Credits HUD pill',
    ],
  },
  {
    id: 'rm-q1-m1-03',
    quarter: 'Q1',
    month: 1,
    track: 'AI & Subtitles',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Multi-Language Translation & Dual Subtitles',
    summary: 'Translate Whisper tracks into Spanish, French, Urdu, Hindi, Arabic, Japanese & German with optional dual-language captions.',
    deliverables: [
      'Target language selector in Generate Subtitles',
      'Dual-track bottom/top captions on Web & Android',
      'SubtitleVault backup tagged by ISO language code',
    ],
  },
  {
    id: 'rm-q1-m2-11',
    quarter: 'Q1',
    month: 2,
    track: 'Android App & Browser',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Android Picture-in-Picture (PiP) Floating Player',
    summary: 'Keep movies playing in a resizable floating Android window while switching to chat or home screen.',
    deliverables: [
      'Native Android PiP on Home gesture or HUD button',
      'Play/Pause & ±10s controls inside PiP window',
      'Auto-pauses PiP for Vault privacy protection',
    ],
  },
  {
    id: 'rm-q1-m3-12',
    quarter: 'Q1',
    month: 3,
    track: 'Android App & Browser',
    type: 'feature',
    priority: 'P1',
    status: 'planned',
    title: 'Wi-Fi-Only & Battery-Aware Offline Downloads',
    summary: 'Automatically pause offline downloads on cellular data or low battery and resume on Wi-Fi.',
    deliverables: [
      'Per-device Wi-Fi-only toggle with override prompt',
      'Auto-pause offline queue below 15% battery',
      'Storage headroom warning before 4K downloads',
    ],
  },

  // Q2
  {
    id: 'rm-q2-m4-11',
    quarter: 'Q2',
    month: 4,
    track: 'Google Drive Studio',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Public Google Drive Share-Link Direct Importer',
    summary: 'Paste any shared Drive file or folder URL to clone straight into your Drive account without touching local disk.',
    deliverables: [
      'Parses /file/d/{id} and /folders/{id} share links',
      'Server-side Drive API copy with live Queue progress',
      'Auto-indexes imported videos into Lumio Cinema',
    ],
  },
  {
    id: 'rm-q2-m5-11',
    quarter: 'Q2',
    month: 5,
    track: 'Streaming & Playback',
    type: 'upgrade',
    priority: 'P0',
    status: 'planned',
    title: 'Hardware GPU Transcoding (NVENC, QSV & VAAPI)',
    summary: 'Offload HLS transcoding to hardware GPUs when available with automatic CPU fallback.',
    deliverables: [
      'Auto-probe /dev/dri and nvidia-smi at startup',
      '6× faster 4K HEVC to H.264 remux/transcode startup',
      'Live encoder badge in Admin telemetry',
    ],
  },
  {
    id: 'rm-q2-m6-11',
    quarter: 'Q2',
    month: 6,
    track: 'Security, Privacy & Vault',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Offline Encrypted Android Vault Sync',
    summary: 'Store offline Vault videos encrypted at rest with Android Keystore AES-256-GCM, invisible to gallery apps.',
    deliverables: [
      'Chunked AES-256-GCM encryption bound to device biometric key',
      'Zero exposure in Android Photos / Files apps',
      '1-tap Wipe Offline Vault in Settings',
    ],
  },
  {
    id: 'rm-q2-m6-12',
    quarter: 'Q2',
    month: 6,
    track: 'Google Drive Studio',
    type: 'upgrade',
    priority: 'P1',
    status: 'planned',
    title: 'Blake3 + Perceptual Video Fingerprint Deduplicator',
    summary: 'Detect identical movies even when re-muxed or renamed to avoid duplicate downloads and Drive uploads.',
    deliverables: [
      'Fast partial Blake3 hash (head + middle + tail chunks)',
      'Duplicate merge queue to reclaim VPS & Drive GBs',
      'Auto-links duplicate torrents to Shared Cache',
    ],
  },

  // Q3
  {
    id: 'rm-q3-m7-11',
    quarter: 'Q3',
    month: 7,
    track: 'Android App & Browser',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Chromecast & AirPlay Receiver Support',
    summary: 'Cast any direct or HLS movie with live WebVTT subtitles straight to your living room TV.',
    deliverables: [
      'Google Cast SDK on Android & Chrome Sender on Web',
      'Signed short-lived stream URLs for TV receivers',
      'AirPlay native routing for Safari & macOS',
    ],
  },
  {
    id: 'rm-q3-m7-12',
    quarter: 'Q3',
    month: 7,
    track: 'Android App & Browser',
    type: 'feature',
    priority: 'P0',
    status: 'planned',
    title: 'Dedicated Android TV / Google TV Leanback App',
    summary: 'D-pad native 10-foot cinema app for Nvidia Shield, Chromecast with Google TV, and Android TVs.',
    deliverables: [
      '6-digit phone pairing login (zero TV typing)',
      'DPAD navigation across Continue Watching & Shelves',
      'Hardware Atmos / AC3 / DTS passthrough',
    ],
  },
  {
    id: 'rm-q3-m8-11',
    quarter: 'Q3',
    month: 8,
    track: 'Web Atelier & Discovery',
    type: 'feature',
    priority: 'P1',
    status: 'planned',
    title: 'Watch Party Synchronized Playback Rooms',
    summary: 'Watch together in a private synced screening room where Play, Pause, and Seek stay aligned across Web & Android.',
    deliverables: [
      'WebSocket sync room with <250ms drift correction',
      'Host-only or open playback controls toggle',
      'Works seamlessly across Web and Android',
    ],
  },
  {
    id: 'rm-q3-m9-11',
    quarter: 'Q3',
    month: 9,
    track: 'Streaming & Playback',
    type: 'upgrade',
    priority: 'P0',
    status: 'planned',
    title: 'Adaptive Bitrate HLS (ABR) Multi-Quality Ladder',
    summary: 'Generate on-the-fly 1080p / 720p / 480p renditions so playback on cellular 4G/5G never stalls.',
    deliverables: [
      'Master M3U8 playlist with 3 bandwidth tiers',
      'Instant quality pinning (Auto / Original / 1080p / 720p / 480p)',
      'RAM tmpfs ring buffer with auto-reap on disconnect',
    ],
  },

  // Q4
  {
    id: 'rm-q4-m10-11',
    quarter: 'Q4',
    month: 10,
    track: 'Google Drive Studio',
    type: 'migration',
    priority: 'P0',
    status: 'planned',
    title: 'Multi-Cloud Storage (S3, Cloudflare R2, B2 & WebDAV)',
    summary: 'Plug any S3-compatible bucket or WebDAV NAS alongside Google Drive using the same streaming pipeline.',
    deliverables: [
      'Unified StorageProvider interface for Drive, S3/R2 & WebDAV',
      'Presigned Range-stream passthrough in Go-Streamer',
      'Encrypted bucket credentials stored in MongoDB',
    ],
  },
  {
    id: 'rm-q4-m11-11',
    quarter: 'Q4',
    month: 11,
    track: 'Developer & Ecosystem',
    type: 'feature',
    priority: 'P1',
    status: 'planned',
    title: 'Discord, Telegram & Gotify Live Webhook Alerts',
    summary: 'Instant private alerts when downloads finish, subtitles complete, or VPN reconnects—never leaking Vault titles.',
    deliverables: [
      'Per-event webhook toggles in Admin Console',
      'Rich Discord embeds with poster, resolution & size',
      'Strict privacy filter excluding hidden Vault media',
    ],
  },
  {
    id: 'rm-q4-m12-01',
    quarter: 'Q4',
    month: 12,
    track: 'Infra & Migrations',
    type: 'migration',
    priority: 'P0',
    status: 'planned',
    title: 'Lumio v3.0 LTS & Blue/Green Zero-Downtime Deploy',
    summary: 'Upgrade server containers without dropping active movie streams, backed by 1-command rollback.',
    deliverables: [
      'Health-gated container cutover via Caddy',
      'Automated rollback if health checks fail',
      'Tagged v3.0.0 Docker & Android APK release',
    ],
  },
  {
    id: 'rm-q4-m12-11',
    quarter: 'Q4',
    month: 12,
    track: 'Web Atelier & Discovery',
    type: 'feature',
    priority: 'P1',
    status: 'planned',
    title: 'Multi-Language UI Localization (i18n + RTL)',
    summary: 'Translate Lumio Web & Android into Spanish, French, German, Arabic, Urdu, Hindi, and Japanese with RTL support.',
    deliverables: [
      'Typed i18n message catalogs with instant switcher',
      'Logical layouts for crisp Arabic & Urdu RTL',
      'Locale-aware dates and storage formatting',
    ],
  },
];

export const MOBILE_ARCHITECTURE_TIERS = [
  {
    code: '01',
    tier: 'EDGE',
    name: 'Caddy 2 Proxy',
    role: 'HTTP/2, HTTP/3, Auto-HTTPS & Gzip',
    summary: 'Single entry point on :80/:443. Blocks /internal/* & /api/metrics with 404, adds X-Robots-Tag: noindex, and fails over streams automatically.',
  },
  {
    code: '02',
    tier: 'DATA PLANE',
    name: 'go-streamer Sidecar',
    role: '32 MB Burst & HTTP/2 Drive Streaming',
    summary: 'Zero-GC sync.Pool 256 KB buffers, If-None-Match 304 support, RAM HLS delivery, and instant cloud failover after disk eviction.',
  },
  {
    code: '03',
    tier: 'CONTROL PLANE',
    name: 'FastAPI Backend',
    role: 'REST API, Auth, SSE & Orchestration',
    summary: 'Argon2id/JWT auth, CSRF protection, HMAC signed URLs, live SSE progress events, FFmpeg HLS manager, and projected MongoDB queries.',
  },
  {
    code: '04',
    tier: 'WORKERS',
    name: 'Redis Queue Worker',
    role: 'Atomic BLMOVE Background Jobs',
    summary: 'Runs downloads, Drive uploads, FFmpeg probing, and crash-safe job recovery with 384 MB Redis AOF + Pub/Sub.',
  },
  {
    code: '05',
    tier: 'PERSISTENCE',
    name: 'MongoDB / Atlas + SSD',
    role: 'Portable State & tmpfs HLS Segments',
    summary: 'Atlas auto-syncs JWT key, HTTPS domain, encrypted WireGuard config, users, Drive accounts, Colab profiles, subtitles, and Vault restore.',
  },
  {
    code: '06',
    tier: 'VPN & CLOUD AI',
    name: 'Gluetun + Colab GPU',
    role: 'VPN Killswitch & Whisper Large V3',
    summary: 'qBittorrent runs strictly inside Gluetun WireGuard. AI subtitles extract lossless 16 kHz FLAC and run on ephemeral Colab GPUs (T4/L4/A100).',
  },
];

export function buildMobileCodeSnippet(
  ep: MobileApiDocItem,
  lang: 'curl' | 'ts' | 'py'
): string {
  if (lang === 'curl') return ep.curl;
  const url = `${REDACTED_API_HOST}${ep.path.replace(/\{([^}]+)\}/g, '<$1>')}`;
  const needsAuth = ep.access !== 'Public';
  if (lang === 'ts') {
    const hdr = needsAuth ? `  headers: { Authorization: 'Bearer <ACCESS_TOKEN>' },\n` : '';
    return `const res = await fetch('${url}', {\n  method: '${ep.method}',\n${hdr}});\nconst data = await res.json();`;
  }
  const pyHdr = needsAuth ? `    headers={"Authorization": "Bearer <ACCESS_TOKEN>"},\n` : '';
  return `import httpx\n\nr = httpx.${ep.method.toLowerCase()}(\n    "${url}",\n${pyHdr})\ndata = r.json()`;
}

export const MOBILE_API_DOCS: MobileApiDocItem[] = [
  {
    method: 'POST',
    path: '/api/auth/token',
    group: 'Authentication',
    access: 'Public',
    summary: 'Sign in with username + password. Send X-Auth-Token-Mode: mobile to receive rotating access + refresh tokens.',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/auth/token" \\\n  -H "Content-Type: application/x-www-form-urlencoded" \\\n  -H "X-Auth-Token-Mode: mobile" \\\n  -d "username=<USER>&password=<PASSWORD>"`,
  },
  {
    method: 'POST',
    path: '/api/auth/refresh',
    group: 'Authentication',
    access: 'Public',
    summary: 'Rotate an expired access token using a refresh_token without forcing re-login.',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/auth/refresh" \\\n  -H "Content-Type: application/json" \\\n  -d '{"refresh_token":"<REFRESH_TOKEN>"}'`,
  },
  {
    method: 'GET',
    path: '/api/media/bootstrap',
    group: 'Library & Playback',
    access: 'User',
    summary: 'Single fast payload returning visible videos, transfers, quota, and notifications for instant mobile launch.',
    curl: `curl "${REDACTED_API_HOST}/api/media/bootstrap" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>"`,
  },
  {
    method: 'GET',
    path: '/api/media/{video_id}/stream',
    group: 'Library & Playback',
    access: 'Signed URL',
    summary: 'HTTP 206 Range-capable media stream handled by Go-Streamer with automatic local → Google Drive failover.',
    curl: `curl -I "${REDACTED_API_HOST}/api/media/<VIDEO_ID>/stream" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>" \\\n  -H "Range: bytes=0-1048575"`,
  },
  {
    method: 'POST',
    path: '/api/media/upload',
    group: 'Library & Playback',
    access: 'User',
    summary: 'Upload a local video from device or browser into Cinema (or Private Vault with is_hidden=true).',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/media/upload" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>" \\\n  -F "file=@movie.mp4" -F "is_hidden=false"`,
  },
  {
    method: 'POST',
    path: '/api/media/{video_id}/subtitles/generate',
    group: 'AI Subtitles',
    access: 'User',
    summary: 'Queue lossless 16 kHz FLAC WhisperX subtitle transcription (local GPU or Colab GPU profile).',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/media/<VIDEO_ID>/subtitles/generate" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"language":"auto","force_regenerate":false}'`,
  },
  {
    method: 'POST',
    path: '/api/media/{video_id}/backup-to-drive',
    group: 'Google Drive',
    access: 'User',
    summary: 'Upload a local video into your linked Google Drive (Cinema or Vault folder) with live existence check.',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/media/<VIDEO_ID>/backup-to-drive" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>"`,
  },
  {
    method: 'GET',
    path: '/api/drive/files',
    group: 'Google Drive',
    access: 'User',
    summary: 'Browse Google Drive folders and files with search, pagination, and linked account selection.',
    curl: `curl "${REDACTED_API_HOST}/api/drive/files?folder_id=root" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>"`,
  },
  {
    method: 'GET',
    path: '/api/roadmap/state',
    group: 'Roadmap',
    access: 'User',
    summary: 'Fetch custom roadmap tasks, status overrides, upvote counts, and comments synced across Web & Mobile.',
    curl: `curl "${REDACTED_API_HOST}/api/roadmap/state" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>"`,
  },
  {
    method: 'POST',
    path: '/api/roadmap/items/{item_id}/comments',
    group: 'Roadmap',
    access: 'User',
    summary: 'Post a tagged comment (note, idea, priority, question, blocker) on any roadmap milestone.',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/roadmap/items/<ITEM_ID>/comments" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"body":"Love this for Android TV!","tag":"priority"}'`,
  },
  {
    method: 'POST',
    path: '/api/discover/download',
    group: 'Discover & Queue',
    access: 'User',
    summary: 'Queue a torrent with automatic infohash deduplication and Shared Cache zero-quota reuse.',
    curl: `curl -X POST "${REDACTED_API_HOST}/api/discover/download" \\\n  -H "Authorization: Bearer <ACCESS_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"infohash":"<HASH>","title":"Movie Title"}'`,
  },
  {
    method: 'GET',
    path: '/api/health/ready',
    group: 'System',
    access: 'Public',
    summary: 'Readiness probe verifying MongoDB Atlas, Redis queue, and local media storage health.',
    curl: `curl "${REDACTED_API_HOST}/api/health/ready"`,
  },
];
