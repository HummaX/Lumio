import {
  CatalogItem,
  CatalogStream,
  ContinueWatchingItem,
  HlsSessionResponse,
  PlaylistItem,
  SignedMediaUrls,
  TransferItem,
  VideoItem,
} from '../types';
import { getClientId, readCookie, request, setAuthToken, trySilentRefresh } from './http';

export const mediaApi = {
  // -------------------- Media Library --------------------
  async listMedia(
    params: {
      page?: number;
      limit?: number;
      status?: string;
      search?: string;
      include_hidden?: boolean;
      only_hidden?: boolean;
      exclude_source?: string;
      verify_drive?: boolean;
    } = {},
    signal?: AbortSignal
  ): Promise<{
    items: VideoItem[];
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  }> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.status) qs.set('status', params.status);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (params.include_hidden) qs.set('include_hidden', '1');
    if (params.only_hidden) qs.set('only_hidden', '1');
    if (params.exclude_source) qs.set('exclude_source', params.exclude_source);
    if (params.verify_drive) qs.set('verify_drive', '1');
    const query = qs.toString();
    return await request(`/api/media${query ? `?${query}` : ''}`, { signal });
  },

  async getMedia(videoId: string): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}`);
  },

  async deleteMedia(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async setMediaFlags(
    videoId: string,
    flags: { is_favorite?: boolean; watched?: boolean; folder_path?: string; is_hidden?: boolean }
  ): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      body: JSON.stringify(flags),
    });
  },

  async bulkAction(action: string, videoIds: string[]): Promise<{ action?: string; processed?: number; failed?: string[] }> {
    return await request('/api/media/bulk', {
      method: 'POST',
      body: JSON.stringify({ action, video_ids: videoIds }),
    });
  },

  async saveProgress(
    videoId: string,
    payload: { positionSeconds: number; durationSeconds?: number | null; watched?: boolean | null; keepalive?: boolean }
  ): Promise<void> {
    const body: Record<string, unknown> = { position_seconds: payload.positionSeconds };
    if (payload.durationSeconds !== undefined && payload.durationSeconds !== null) {
      body.duration_seconds = payload.durationSeconds;
    }
    if (payload.watched !== undefined && payload.watched !== null) {
      body.watched = payload.watched;
    }
    await request(`/api/media/${encodeURIComponent(videoId)}/progress`, {
      method: 'POST',
      keepalive: Boolean(payload.keepalive),
      body: JSON.stringify(body),
    });
  },

  async downloadToLocal(videoId: string): Promise<{ status: string }> {
    return await request(`/api/media/${encodeURIComponent(videoId)}/download`, { method: 'POST' });
  },

  async uploadToDrive(
    videoId: string,
    opts: { folderId?: string; accountId?: string; deleteLocal?: boolean; force?: boolean } = {}
  ): Promise<{ status: string; already_on_drive?: boolean; transfer_id?: string; drive_file_id?: string }> {
    const payload: Record<string, unknown> = {
      delete_local: Boolean(opts.deleteLocal),
      force: Boolean(opts.force),
    };
    if (opts.folderId) payload.folder_id = opts.folderId;
    if (opts.accountId) payload.account_id = opts.accountId;
    return await request(`/api/media/${encodeURIComponent(videoId)}/upload-drive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async scanLocal(): Promise<{ scanned?: number; added?: number; added_count?: number }> {
    return await request('/api/media/scan-local', { method: 'POST' });
  },

  async ingestUrl(url: string, title?: string | null): Promise<{ status: string; video?: VideoItem }> {
    const payload: Record<string, unknown> = { url };
    if (title) payload.title = title;
    return await request('/api/media/ingest-url', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadFile(
    file: File,
    folderPath = '',
    onProgress?: (stats: { loaded: number; total: number; speedBps: number }) => void,
    signal?: AbortSignal,
    _retried = false
  ): Promise<{ status: string; video?: VideoItem }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }
      const form = new FormData();
      form.append('file', file);
      form.append('folder_path', folderPath || '');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');
      xhr.withCredentials = true;
      const csrf = readCookie('csrf_token');
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
      xhr.setRequestHeader('X-Client-Id', getClientId());

      const onAbort = () => xhr.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      let lastTime = performance.now();
      let lastLoaded = 0;
      let lastBps = 0;
      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || !onProgress) return;
        const now = performance.now();
        const dt = (now - lastTime) / 1000;
        if (dt < 0.18 && ev.loaded < ev.total) return;
        if (dt > 0.05 && ev.loaded >= lastLoaded) {
          lastBps = (ev.loaded - lastLoaded) / dt;
          lastTime = now;
          lastLoaded = ev.loaded;
        }
        onProgress({ loaded: ev.loaded, total: ev.total, speedBps: lastBps });
      };
      xhr.onload = async () => {
        signal?.removeEventListener('abort', onAbort);
        if (xhr.status === 401 && !_retried) {
          const refreshed = await trySilentRefresh();
          if (refreshed) {
            mediaApi.uploadFile(file, folderPath, onProgress, signal, true).then(resolve, reject);
            return;
          }
          setAuthToken(null);
          window.dispatchEvent(new CustomEvent('dc-unauthorized'));
        }
        let data: { status?: string; video?: VideoItem; detail?: string } = {};
        if (xhr.responseText) {
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            // Non-JSON proxy/server error body (e.g. 413 Request Entity Too Large HTML)
          }
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ status: data.status || 'ok', video: data.video });
        } else {
          reject(new Error(data.detail || `Upload failed (${xhr.status || 'network'})`));
        }
      };
      xhr.onabort = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Upload cancelled'));
      };
      xhr.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Network error during upload'));
      };
      xhr.send(form);
    });
  },

  // -------------------- Transfers --------------------
  async getActiveTransfers(includeHidden = false): Promise<TransferItem[]> {
    const suffix = includeHidden ? '?include_hidden=1' : '';
    const res = await request<{ transfers: TransferItem[] }>(`/api/media/transfers/active${suffix}`);
    return res.transfers || [];
  },

  async pauseTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}/pause`, { method: 'POST' });
  },

  async resumeTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}/resume`, { method: 'POST' });
  },

  async cancelTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async clearFinishedTransfers(includeHidden = false): Promise<TransferItem[]> {
    const suffix = includeHidden ? '?include_hidden=1' : '';
    const res = await request<{ transfers: TransferItem[] }>(`/api/media/transfers/clear-finished${suffix}`, {
      method: 'POST',
    });
    return res.transfers || [];
  },

  async getServerNotifications(
    includeHidden = false,
    limit = 40
  ): Promise<{
    notifications: Array<{
      id: string;
      owner_username: string;
      kind: string;
      title: string;
      message: string;
      source_type: string;
      source_id: string;
      is_hidden: boolean;
      gpu_tier?: string;
      read: boolean;
      created_at: string;
    }>;
    unread_count: number;
    version: number;
  }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (includeHidden) qs.set('include_hidden', '1');
    return request(`/api/media/notifications?${qs.toString()}`);
  },

  async markServerNotificationsRead(ids?: string[], includeHidden = false): Promise<{ updated: number; unread_count: number }> {
    const qs = includeHidden ? '?include_hidden=1' : '';
    return request(`/api/media/notifications/read${qs}`, {
      method: 'POST',
      body: JSON.stringify(ids ? { ids } : {}),
    });
  },

  async clearServerNotifications(includeHidden = false): Promise<{ cleared: number }> {
    const qs = includeHidden ? '?include_hidden=1' : '';
    return request(`/api/media/notifications${qs}`, { method: 'DELETE' });
  },


  // -------------------- GPU Subtitles & Interactive Transcripts --------------------
  async generateSubtitles(payload: {
    source_type: 'drive' | 'vault' | 'local';
    source_id: string;
    account_id?: string;
    title?: string;
    language: string;
    task: 'transcribe' | 'translate';
    engine?: 'auto' | 'whisper' | 'whisper-large-v3' | 'whisperx';
    force?: boolean;
  }): Promise<{ status: string; already_exists?: boolean; track?: any; job: any | null }> {
    return await request('/api/subtitles/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listSubtitles(
    sourceType: 'drive' | 'vault' | 'local',
    sourceId: string
  ): Promise<{
    tracks: Array<{
      track_id: string;
      source_type: string;
      source_id: string;
      language: string;
      task: string;
      label: string;
      gpu_tier: string;
      engine: string;
      fallback_reason?: string;
      cue_count: number;
      duration_seconds?: number;
      vtt_url: string;
      srt_url: string;
      json_url: string;
      created_at?: string;
    }>;
    active_job: any | null;
  }> {
    return await request(
      `/api/subtitles/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`
    );
  },

  async deleteSubtitleTrack(trackId: string): Promise<{ deleted: boolean }> {
    return await request(`/api/subtitles/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
  },

  async getSubtitleCuesJson(trackId: string): Promise<{
    track_id: string;
    language: string;
    label: string;
    cues: Array<{ start_ms: number; end_ms: number; text: string }>;
  }> {
    return await request(`/api/subtitles/${encodeURIComponent(trackId)}/content?format=json`);
  },

  async cancelSubtitleJob(jobId: string): Promise<{ cancelled: boolean }> {
    return await request(`/api/subtitles/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  },

  // -------------------- Playlists --------------------
  async getPlaylists(): Promise<PlaylistItem[]> {
    const res = await request<{ playlists: PlaylistItem[] }>('/api/playlists');
    return res.playlists || [];
  },

  async createPlaylist(name: string, videoIds: string[] = []): Promise<PlaylistItem> {
    const res = await request<PlaylistItem | { playlist: PlaylistItem }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, video_ids: videoIds }),
    });
    return ('playlist' in res && res.playlist ? res.playlist : res) as PlaylistItem;
  },

  async deletePlaylist(playlistId: string): Promise<void> {
    await request(`/api/playlists/${encodeURIComponent(playlistId)}`, { method: 'DELETE' });
  },

  async updatePlaylistItems(playlistId: string, videoIds: string[], mode: 'add' | 'remove' = 'add'): Promise<void> {
    await request(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      body: JSON.stringify({ video_ids: videoIds, mode }),
    });
  },

  // -------------------- Client Session & Continue Watching --------------------
  async registerClientSession(meta: Record<string, unknown> = {}): Promise<{
    browser_name?: string;
    continue_watching?: ContinueWatchingItem[];
  }> {
    return await request('/api/client/session', {
      method: 'POST',
      body: JSON.stringify({ client_id: getClientId(), ...meta }),
    });
  },

  async getContinueWatching(): Promise<ContinueWatchingItem[]> {
    const res = await request<{ items: ContinueWatchingItem[] }>('/api/client/continue-watching');
    return res.items || [];
  },

  async saveContinueWatching(
    payload: {
      item_id: string;
      title: string;
      position_seconds: number;
      duration_seconds: number;
      poster_url?: string | null;
      source_type?: string;
    },
    opts?: { keepalive?: boolean }
  ): Promise<void> {
    await request('/api/client/continue-watching', {
      method: 'POST',
      keepalive: Boolean(opts?.keepalive),
      body: JSON.stringify({ client_id: getClientId(), ...payload }),
    });
  },

  async removeContinueWatching(itemId: string): Promise<ContinueWatchingItem[]> {
    const res = await request<{ items: ContinueWatchingItem[] }>(
      `/api/client/continue-watching/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    );
    return res.items || [];
  },

  // -------------------- Discover Catalog & Streams --------------------
  async getCatalog(
    params: { type?: 'movie' | 'series'; search?: string; limit?: number } = {},
    signal?: AbortSignal
  ): Promise<{
    items: CatalogItem[];
    error?: string | null;
  }> {
    const qs = new URLSearchParams({
      type: params.type || 'movie',
      limit: String(params.limit || 24),
    });
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    return await request(`/api/discover/catalog?${qs.toString()}`, { signal });
  },

  async getCatalogMeta(
    type: 'movie' | 'series',
    id: string,
    signal?: AbortSignal
  ): Promise<{
    network?: string | null;
    seasons?: number[];
    episodes?: Array<{ id: string; season: number; episode: number; title?: string; name?: string; released?: string }>;
    videos?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
  }> {
    return await request(`/api/discover/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, {
      signal,
    });
  },

  async getCatalogStreams(
    params: { type: 'movie' | 'series'; id: string },
    signal?: AbortSignal
  ): Promise<{
    streams: CatalogStream[];
    vpn_required?: boolean;
  }> {
    const qs = new URLSearchParams({ type: params.type, id: params.id });
    return await request(`/api/discover/streams?${qs.toString()}`, { signal });
  },

  async downloadCatalogStream(payload: {
    infohash: string;
    file_idx?: number;
    title?: string;
    filename?: string;
    poster_url?: string;
    imdb_id?: string;
    media_type?: string;
    series_name?: string;
    season_number?: number;
    episode_number?: number;
    network?: string;
    sources?: string[];
  }): Promise<{
    status: string;
    video?: VideoItem;
    video_id?: string;
    already_ready?: boolean;
    already_queued?: boolean;
    duplicate?: boolean;
    message?: string;
  }> {
    return await request('/api/discover/download', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // -------------------- Asset & Signed Stream URLs + HLS --------------------
  async getSignedMediaUrls(videoId: string): Promise<SignedMediaUrls> {
    return await request<SignedMediaUrls>(`/api/media/${encodeURIComponent(videoId)}/signed-urls`, {
      method: 'POST',
    });
  },

  async startLocalHls(
    videoId: string,
    opts: { startSeconds?: number; quality?: string; audioTrack?: number | null } = {},
    signal?: AbortSignal
  ): Promise<HlsSessionResponse> {
    return await request<HlsSessionResponse>(`/api/media/${encodeURIComponent(videoId)}/hls/start`, {
      method: 'POST',
      signal,
      body: JSON.stringify({
        start_seconds: Math.max(0, Number(opts.startSeconds || 0)),
        quality: opts.quality || 'auto',
        audio_track: opts.audioTrack != null && opts.audioTrack >= 0 ? opts.audioTrack : null,
      }),
    });
  },

  async seekHlsSession(
    sessionId: string,
    startSeconds: number
  ): Promise<{
    session_id: string;
    playlist_url: string;
    stream_offset_sec: number;
    duration_seconds: number;
  }> {
    return await request(`/api/hls/${encodeURIComponent(sessionId)}/seek`, {
      method: 'POST',
      body: JSON.stringify({ start: Math.max(0, Number(startSeconds || 0)) }),
    });
  },

  async stopHlsSession(sessionId: string, opts: { keepalive?: boolean } = {}): Promise<void> {
    await request(`/api/hls/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
      keepalive: opts.keepalive,
    });
  },

  getStreamUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/stream`;
  },

  getDeviceDownloadUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/stream?download=1`;
  },

  getAudioUrl(videoId: string, trackIndex: number): string {
    return `/api/media/${encodeURIComponent(videoId)}/audio/${encodeURIComponent(String(trackIndex))}`;
  },

  getSubtitleUrl(videoId: string, trackIndex: number): string {
    return `/api/media/${encodeURIComponent(videoId)}/subtitles/${encodeURIComponent(String(trackIndex))}`;
  },

  getThumbnailsVttUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/thumbnails.vtt`;
  },
};
