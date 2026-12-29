import {
  ClientSessionInfo,
  DeviceSessionItem,
  HealthInfo,
  PlaybackAnalyticsData,
  SeasonPackResult,
  StorageBreakdown,
  StreamStatusInfo,
  UserStorageQuota,
  VpnStatus,
  WireguardStatus,
} from '../types';
import { request } from './http';

export const adminApi = {
  // -------------------- Admin Colab AI Accounts & GPU Settings --------------------
  async getAdminAiStatus(): Promise<{
    colab_installed: boolean;
    colab_version: string;
    ffmpeg_installed: boolean;
    ffmpeg_version: string;
    keyring_alt_installed: boolean;
    ready: boolean;
    gpu_ladder: string[];
    circuit_breaker?: { open: boolean; remaining_seconds: number; reason: string };
  }> {
    return await request('/api/admin/ai-accounts/status');
  },

  async resetAdminAiCircuitBreaker(): Promise<{ reset: boolean }> {
    return await request('/api/admin/ai-accounts/circuit-reset', { method: 'POST' });
  },

  async clearStaleAiJobs(): Promise<{ cleared: number }> {
    return await request('/api/admin/ai-accounts/clear-stale-jobs', { method: 'POST' });
  },

  async getAdminInterruptedBatch(): Promise<{
    count: number;
    items: Array<{
      job_id: string;
      owner_username: string;
      source_type: string;
      source_id: string;
      title: string;
      created_at?: string;
    }>;
  }> {
    return await request('/api/admin/ai-accounts/interrupted-batch');
  },

  async resumeAdminInterruptedBatch(): Promise<{
    resumed: number;
    skipped_done: number;
    skipped_missing: number;
  }> {
    return await request('/api/admin/ai-accounts/interrupted-batch/resume', { method: 'POST' });
  },

  async discardAdminInterruptedBatch(): Promise<{ discarded: number }> {
    return await request('/api/admin/ai-accounts/interrupted-batch/discard', { method: 'POST' });
  },

  async retryAdminAiJob(jobId: string): Promise<{ status: string; job: any | null }> {
    return await request(`/api/admin/ai-accounts/usage/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    });
  },

  async retryAllFailedAiJobs(): Promise<{
    queued: number;
    skipped_done: number;
    skipped_missing: number;
  }> {
    return await request('/api/admin/ai-accounts/usage/retry-failed', { method: 'POST' });
  },

  async getAdminAiAccounts(): Promise<{
    accounts: Array<{
      account_id: string;
      email: string;
      label: string;
      plan?: string;
      is_active: boolean;
      token_status: 'connected' | 'reauth_required' | string;
      cached_compute_units: number | null;
      ineligible_gpus: string[];
      last_checked_at?: string;
      created_at?: string;
    }>;
    gpu_preference: string;
    active_account_id: string;
    auto_fallback: boolean;
    gpu_ladder: string[];
  }> {
    return await request('/api/admin/ai-accounts');
  },

  async getAdminAiUsage(params?: {
    status?: 'all' | 'done' | 'failed';
    page?: number;
    limit?: number;
  }): Promise<{
    total_jobs: number;
    done_jobs: number;
    failed_jobs: number;
    total_runtime_seconds: number;
    total_cu_estimated: number;
    status_filter: 'all' | 'done' | 'failed';
    page: number;
    limit: number;
    filtered_total: number;
    total_pages: number;
    by_gpu: Array<{ gpu_tier: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    by_account: Array<{ account: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    recent_runs: Array<{
      job_id: string;
      timestamp: string;
      video_title: string;
      source_type: string;
      owner_username: string;
      account_email: string;
      gpu_tier: string;
      engine: string;
      video_duration_seconds: number;
      runtime_seconds: number;
      cu_estimated: number;
      cue_count: number;
      status: string;
      error?: string;
    }>;
  }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return await request(`/api/admin/ai-accounts/usage${suffix}`);
  },

  async startAdminAiOauth(): Promise<{ session_id: string; auth_url: string; expires_in: number }> {
    return await request('/api/admin/ai-accounts/oauth/start', { method: 'POST' });
  },

  async completeAdminAiOauth(payload: {
    session_id: string;
    auth_code: string;
    label?: string;
  }): Promise<{ account: any }> {
    return await request('/api/admin/ai-accounts/oauth/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async refreshAdminAiAccount(accountId: string): Promise<{ account: any }> {
    return await request(`/api/admin/ai-accounts/${encodeURIComponent(accountId)}/refresh`, {
      method: 'POST',
    });
  },

  async updateAdminAiSettings(payload: {
    gpu_preference?: string;
    active_account_id?: string;
    auto_fallback?: boolean;
  }): Promise<any> {
    return await request('/api/admin/ai-accounts/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminAiAccount(accountId: string): Promise<{ deleted: boolean }> {
    return await request(`/api/admin/ai-accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },


  // -------------------- Admin Operations & Telemetry --------------------
  async getHealth(): Promise<HealthInfo> {
    return await request<HealthInfo>('/api/health');
  },

  async getStorageBreakdown(): Promise<StorageBreakdown> {
    return await request<StorageBreakdown>('/api/health/storage-breakdown');
  },

  async getStoragePolicy(): Promise<{
    enabled: boolean;
    threshold_pct: number;
    target_pct: number;
    used_pct: number;
    free_bytes: number;
    total_bytes: number;
    eligible_count: number;
    eligible_bytes: number;
    last_evicted_at?: string;
    last_evicted_count?: number;
    last_freed_bytes?: number;
  }> {
    return await request('/api/health/storage-policy');
  },

  async updateStoragePolicy(payload: { enabled?: boolean; threshold_pct?: number }): Promise<{
    enabled: boolean;
    threshold_pct: number;
    target_pct: number;
    used_pct: number;
    free_bytes: number;
    total_bytes: number;
    eligible_count: number;
    eligible_bytes: number;
    last_evicted_at?: string;
    last_evicted_count?: number;
    last_freed_bytes?: number;
  }> {
    return await request('/api/health/storage-policy', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async runStorageEvictNow(): Promise<{
    triggered: boolean;
    evicted_count: number;
    freed_bytes: number;
    used_pct_before: number;
    used_pct_after: number;
  }> {
    return await request('/api/health/storage-evict', { method: 'POST' });
  },

  async clearCloudCache(): Promise<{ cleared_count: number; freed_bytes: number }> {
    return await request('/api/media/clear-cache', { method: 'POST' });
  },

  async deduplicateMedia(
    includeHidden = true
  ): Promise<{ removed_count: number; kept_count: number }> {
    const q = includeHidden ? '?include_hidden=1' : '?include_hidden=0';
    return await request(`/api/media/deduplicate${q}`, { method: 'POST' });
  },

  async updateMyAvatar(avatar?: string): Promise<{ username: string; avatar: string; presets: string[] }> {
    return await request('/api/auth/me/avatar', {
      method: 'PATCH',
      body: JSON.stringify(avatar ? { avatar } : {}),
    });
  },

  async getMyQuota(): Promise<UserStorageQuota> {
    return await request<UserStorageQuota>('/api/media/my-quota');
  },

  async getVpnStatus(force = false): Promise<VpnStatus> {
    return await request<VpnStatus>(`/api/vpn/status${force ? '?force=true' : ''}`);
  },

  async getWireguardStatus(): Promise<WireguardStatus> {
    return await request<WireguardStatus>('/api/vpn/wireguard');
  },

  async uploadWireguardConfig(file: File): Promise<{ message?: string }> {
    const form = new FormData();
    form.append('file', file);
    return await request('/api/vpn/wireguard', {
      method: 'POST',
      body: form,
    });
  },

  async getClientSessions(): Promise<ClientSessionInfo[]> {
    const res = await request<{ sessions: ClientSessionInfo[] }>('/api/client/sessions');
    return res.sessions || [];
  },

  async getDeviceSessions(): Promise<DeviceSessionItem[]> {
    const res = await request<{ sessions: DeviceSessionItem[] }>('/api/auth/sessions');
    return res.sessions || [];
  },

  async getAdminDeviceSessions(): Promise<DeviceSessionItem[]> {
    const res = await request<{ sessions: DeviceSessionItem[] }>('/api/auth/admin/sessions');
    return res.sessions || [];
  },

  async revokeDeviceSession(sessionId: string): Promise<void> {
    await request(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },

  async revokeOtherDeviceSessions(): Promise<{ revoked_count: number }> {
    return await request('/api/auth/sessions/revoke-others', { method: 'POST' });
  },

  async cleanupAdminDeviceSessions(): Promise<{ removed_duplicates: number; remaining: number }> {
    return await request('/api/auth/admin/sessions/cleanup', { method: 'POST' });
  },

  async reportPlaybackTelemetry(payload: {
    video_id: string;
    startup_ms?: number;
    rebuffer_count?: number;
    error_message?: string;
    quality?: string;
    platform?: 'web' | 'android';
  }): Promise<void> {
    await request('/api/media/telemetry/playback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminAnalytics(days = 7): Promise<PlaybackAnalyticsData> {
    return await request<PlaybackAnalyticsData>(`/api/media/admin/analytics?days=${encodeURIComponent(String(days))}`);
  },

  async resetAdminAnalytics(): Promise<{ cleared: boolean; deleted_count: number }> {
    return await request('/api/media/admin/analytics', { method: 'DELETE' });
  },

  async prewarmVideo(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}/prewarm`, { method: 'POST' });
  },

  async getStreamStatus(videoId: string): Promise<StreamStatusInfo> {
    return await request<StreamStatusInfo>(`/api/media/${encodeURIComponent(videoId)}/stream-status`);
  },

  async getAppPrefs(): Promise<{
    has_saved: boolean;
    web_view_mode: 'grid' | 'list' | 'folders';
    web_theme: 'dark' | 'light';
  }> {
    return await request('/api/media/user-prefs/app');
  },

  async saveAppPrefs(patch: {
    web_view_mode?: 'grid' | 'list' | 'folders';
    web_theme?: 'dark' | 'light';
  }): Promise<void> {
    await request('/api/media/user-prefs/app', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  async downloadSeasonPack(payload: {
    imdb_id: string;
    series_name: string;
    season: number;
    poster_url?: string;
  }): Promise<SeasonPackResult> {
    return await request<SeasonPackResult>('/api/discover/download-season', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // -------------------- Interactive 1-Year Product Roadmap --------------------
  async getRoadmapState(): Promise<{
    custom_items: Array<{
      id: string;
      title: string;
      quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
      month: number;
      track: string;
      type: 'feature' | 'upgrade' | 'migration';
      priority: 'P0' | 'P1' | 'P2' | 'Research';
      status: 'planned' | 'in_progress' | 'shipped' | 'under_review' | 'deferred';
      summary: string;
      deliverables: string[];
      is_custom?: boolean;
      admin_note?: string;
      created_by?: string;
      created_at?: string;
    }>;
    overrides: Record<string, Record<string, unknown>>;
    votes: Record<string, { count: number; voted: boolean }>;
    comments_by_item: Record<
      string,
      Array<{
        comment_id: string;
        item_id: string;
        author_username: string;
        author_display_name: string;
        author_role: string;
        author_avatar?: string;
        tag: 'note' | 'idea' | 'priority' | 'question' | 'blocker';
        body: string;
        created_at: string;
      }>
    >;
    total_comments: number;
  }> {
    return await request('/api/roadmap/state');
  },

  async createRoadmapItem(payload: {
    title: string;
    quarter: string;
    month: number;
    track: string;
    type: string;
    priority: string;
    status: string;
    summary: string;
    deliverables: string[];
  }): Promise<{ item: Record<string, unknown> }> {
    return await request('/api/roadmap/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateRoadmapItem(
    itemId: string,
    patch: {
      status?: string;
      quarter?: string;
      month?: number;
      priority?: string;
      admin_note?: string;
    }
  ): Promise<{ item_id: string; updated: Record<string, unknown> }> {
    return await request(`/api/roadmap/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async deleteRoadmapItem(itemId: string): Promise<{ deleted: boolean; item_id: string }> {
    return await request(`/api/roadmap/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  },

  async addRoadmapComment(
    itemId: string,
    payload: { body: string; tag?: string }
  ): Promise<{
    comment: {
      comment_id: string;
      item_id: string;
      author_username: string;
      author_display_name: string;
      author_role: string;
      author_avatar?: string;
      tag: 'note' | 'idea' | 'priority' | 'question' | 'blocker';
      body: string;
      created_at: string;
    };
  }> {
    return await request(`/api/roadmap/items/${encodeURIComponent(itemId)}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteRoadmapComment(commentId: string): Promise<{ deleted: boolean; comment_id: string }> {
    return await request(`/api/roadmap/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
  },

  async toggleRoadmapVote(itemId: string): Promise<{ item_id: string; count: number; voted: boolean }> {
    return await request(`/api/roadmap/items/${encodeURIComponent(itemId)}/vote`, {
      method: 'POST',
    });
  },
};
