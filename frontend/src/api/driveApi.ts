import {
  DriveAccountInfo,
  DriveConfig,
  VideoItem,
} from '../types';
import { request } from './http';

export const driveApi = {
  // -------------------- Google Drive --------------------
  async getSyncConfig(): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/config');
  },

  async updateSyncConfig(payload: { folder_id?: string; clear_credentials?: boolean }): Promise<DriveConfig & { removed_cloud_videos?: number }> {
    return await request<DriveConfig & { removed_cloud_videos?: number }>('/api/sync/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async purgeDisconnectedCloudVideos(includeAllCloud = false): Promise<{
    removed_count: number;
    remaining_cloud_count: number;
  }> {
    return await request('/api/sync/purge-disconnected', {
      method: 'POST',
      body: JSON.stringify({ include_all_cloud: includeAllCloud }),
    });
  },

  async getDriveInfo(): Promise<{ connected: boolean; drive_account: DriveAccountInfo | null; config: DriveConfig }> {
    return await request('/api/sync/drive-info');
  },

  async triggerSync(
    folderId?: string | null,
    accountId?: string | null
  ): Promise<{ status: string; total_cataloged: number }> {
    return await request('/api/sync/trigger', {
      method: 'POST',
      body: JSON.stringify({
        folder_id: folderId || null,
        account_id: accountId || undefined,
      }),
    });
  },

  async setSyncSchedule(intervalMinutes: number): Promise<{ auto_sync_interval_minutes: number }> {
    return await request('/api/sync/schedule', {
      method: 'POST',
      body: JSON.stringify({ interval_minutes: intervalMinutes }),
    });
  },

  async getGoogleOAuthStatus(): Promise<{
    configured: boolean;
    client_id_hint?: string;
    redirect_uri: string;
    source?: string;
  }> {
    return await request('/api/sync/oauth/status');
  },

  async startGoogleOAuth(
    folderId?: string | null,
    targetSlot: 'primary' | 'additional' = 'primary'
  ): Promise<{
    auth_url: string;
    state: string;
    redirect_uri: string;
  }> {
    return await request('/api/sync/oauth/start', {
      method: 'POST',
      body: JSON.stringify({
        ...(folderId ? { folder_id: folderId } : {}),
        target_slot: targetSlot,
      }),
    });
  },

  async listDriveAccounts(): Promise<Array<{
    account_id: string;
    label: string;
    email: string;
    display_name: string;
    photo_url?: string | null;
    quota?: { limit?: number; usage?: number; free?: number } | null;
    auth_type: string;
    is_primary: boolean;
  }>> {
    const res = await request<{ accounts: Array<{
      account_id: string;
      label: string;
      email: string;
      display_name: string;
      photo_url?: string | null;
      quota?: { limit?: number; usage?: number; free?: number } | null;
      auth_type: string;
      is_primary: boolean;
    }> }>('/api/sync/accounts');
    return res.accounts || [];
  },

  async removeDriveAccount(accountId: string): Promise<{ deleted: boolean; account_id?: string; removed_cloud_videos?: number }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },

  async browseDriveAccount(
    accountId: string,
    folderId: string = 'root',
    search: string = '',
    pageToken: string = '',
    fetchAll: boolean = true,
    opts?: {
      view?: string;
      fileType?: string;
      minSize?: number;
      modifiedDays?: number;
      owner?: string;
      starredOnly?: boolean;
      pageSize?: number;
    }
  ): Promise<{
    account_id?: string;
    view?: string;
    folder_id: string;
    search: string;
    next_page_token?: string | null;
    total_count?: number;
    items: Array<{
      id: string;
      name: string;
      mime_type: string;
      is_folder: boolean;
      is_shared_drive?: boolean;
      is_workspace_doc?: boolean;
      size: number;
      created_time?: string | null;
      modified_time?: string | null;
      viewed_time?: string | null;
      parents?: string[];
      starred?: boolean;
      trashed?: boolean;
      shared?: boolean;
      web_view_link?: string | null;
      has_thumbnail?: boolean;
      thumbnail_url?: string | null;
      md5_checksum?: string | null;
      description?: string;
      owner_name?: string;
      owner_email?: string;
      owners?: Array<{ display_name: string; email: string; photo_url?: string | null }>;
      can_edit?: boolean;
      can_trash?: boolean;
      can_delete?: boolean;
      can_share?: boolean;
      can_copy?: boolean;
      width?: number | null;
      height?: number | null;
      duration_ms?: number | null;
      account_id?: string;
      account_email?: string;
      account_label?: string;
    }>;
  }> {
    const params = new URLSearchParams();
    params.set('folder_id', folderId || 'root');
    if (opts?.view) params.set('view', opts.view);
    if (search.trim()) params.set('search', search.trim());
    if (opts?.fileType && opts.fileType !== 'all') params.set('file_type', opts.fileType);
    if (opts?.minSize && opts.minSize > 0) params.set('min_size', String(opts.minSize));
    if (opts?.modifiedDays && opts.modifiedDays > 0) params.set('modified_days', String(opts.modifiedDays));
    if (opts?.owner && opts.owner !== 'all') params.set('owner', opts.owner);
    if (opts?.starredOnly) params.set('starred_only', 'true');
    if (opts?.pageSize) params.set('page_size', String(opts.pageSize));
    if (pageToken) params.set('page_token', pageToken);
    params.set('fetch_all', fetchAll ? 'true' : 'false');
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/browse?${params.toString()}`);
  },

  async getDriveAccountQuotas(force: boolean = false): Promise<{
    accounts: Array<{
      account_id: string;
      label: string;
      email: string;
      display_name: string;
      is_primary: boolean;
      quota: {
        limit_bytes: number;
        usage_bytes: number;
        usage_in_drive_bytes: number;
        usage_in_trash_bytes: number;
        free_bytes: number;
        percent_used: number;
      };
    }>;
    combined_quota: {
      limit_bytes: number;
      usage_bytes: number;
      usage_in_trash_bytes: number;
      free_bytes: number;
      percent_used: number;
    };
  }> {
    return await request(`/api/sync/accounts/quotas${force ? '?force=true' : ''}`);
  },

  async getDriveStorageInsights(accountId: string = 'all'): Promise<any> {
    return await request(`/api/sync/storage/insights?account_id=${encodeURIComponent(accountId || 'all')}`);
  },

  async getDriveFileDetails(accountId: string, fileId: string): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/details`
    );
  },

  async starDriveFile(accountId: string, fileId: string, starred: boolean): Promise<{ id: string; starred: boolean }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/star`,
      { method: 'PATCH', body: JSON.stringify({ starred }) }
    );
  },

  async copyDriveFile(
    accountId: string,
    fileId: string,
    opts?: { name?: string; targetFolderId?: string }
  ): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/copy`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: opts?.name || undefined,
          target_folder_id: opts?.targetFolderId || undefined,
        }),
      }
    );
  },

  async restoreDriveFile(accountId: string, fileId: string): Promise<{ restored: boolean; id: string }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/restore`,
      { method: 'POST' }
    );
  },

  async emptyDriveTrash(accountId: string): Promise<{ emptied: boolean }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/trash`, {
      method: 'DELETE',
    });
  },

  async batchDriveAction(
    accountId: string,
    payload: {
      action: 'star' | 'unstar' | 'trash' | 'restore' | 'delete' | 'move' | 'copy';
      fileIds: string[];
      targetFolderId?: string;
      sourceFolderId?: string;
      permanent?: boolean;
    }
  ): Promise<{ action: string; processed: number; succeeded_ids: string[]; failed: Array<{ id: string; error: string }> }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/batch`, {
      method: 'POST',
      body: JSON.stringify({
        action: payload.action,
        file_ids: payload.fileIds,
        target_folder_id: payload.targetFolderId,
        source_folder_id: payload.sourceFolderId,
        permanent: Boolean(payload.permanent),
      }),
    });
  },

  async getDriveFileSharing(accountId: string, fileId: string): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`
    );
  },

  async updateDriveFileSharing(
    accountId: string,
    fileId: string,
    enabled: boolean,
    role: 'reader' | 'commenter' | 'writer' = 'reader'
  ): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`,
      { method: 'POST', body: JSON.stringify({ enabled, role }) }
    );
  },

  async deleteDriveFilePermission(accountId: string, fileId: string, permissionId: string): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing/${encodeURIComponent(permissionId)}`,
      { method: 'DELETE' }
    );
  },

  async prewarmDriveFile(accountId: string, fileId: string): Promise<{ warmed_bytes: number; ready: boolean }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/prewarm`,
      { method: 'POST' }
    );
  },

  async getDriveFileTelemetry(accountId: string, fileId: string): Promise<{
    fetching: boolean;
    speed_bytes_sec: number;
    speed_mbs: number;
    cached_bytes: number;
    total_bytes: number;
    active_workers: number;
  }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/telemetry`
    );
  },

  async pauseDriveTransfer(transferId: string): Promise<{ paused: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/pause`, { method: 'POST' });
  },

  async resumeDriveTransfer(transferId: string): Promise<{ resumed: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/resume`, { method: 'POST' });
  },

  async retryDriveTransfer(transferId: string): Promise<{ transfer: Record<string, unknown> }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/retry`, { method: 'POST' });
  },

  async createDriveAccountFolder(
    accountId: string,
    name: string,
    parentId: string = 'root'
  ): Promise<{ id: string; name: string }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/folders`, {
      method: 'POST',
      body: JSON.stringify({ name, parent_id: parentId || 'root' }),
    });
  },

  async renameDriveFile(
    accountId: string,
    fileId: string,
    name: string
  ): Promise<{ id: string; name: string; modified_time?: string | null }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/rename`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }
    );
  },

  async moveDriveFile(
    accountId: string,
    fileId: string,
    targetFolderId: string,
    sourceFolderId?: string
  ): Promise<{ id: string; name: string; parents?: string[] }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/move`,
      {
        method: 'POST',
        body: JSON.stringify({
          target_folder_id: targetFolderId || 'root',
          source_folder_id: sourceFolderId || undefined,
        }),
      }
    );
  },

  async deleteDriveFile(
    accountId: string,
    fileId: string,
    permanent: boolean = false
  ): Promise<{ deleted: boolean; trashed: boolean; id: string }> {
    const qs = permanent ? '?permanent=true' : '';
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}${qs}`,
      { method: 'DELETE' }
    );
  },

  async uploadFileToDriveFolder(
    accountId: string,
    file: File,
    parentId: string = 'root'
  ): Promise<{ uploaded: boolean; id: string; name: string; size: number }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('parent_id', parentId || 'root');
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/upload`, {
      method: 'POST',
      body: fd,
    });
  },

  async getDriveFileSignedUrls(
    accountId: string,
    fileId: string
  ): Promise<{
    file_id: string;
    account_id: string;
    stream_url: string;
    download_url: string;
    thumbnail_url: string;
  }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/signed-urls`
    );
  },

  async importDriveFileToServer(
    accountId: string,
    fileId: string,
    opts: { isHidden?: boolean; folderPath?: string } = {}
  ): Promise<{ status: string; video?: VideoItem }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/import-to-server`,
      {
        method: 'POST',
        body: JSON.stringify({
          is_hidden: Boolean(opts.isHidden),
          folder_path: opts.folderPath || '',
        }),
      }
    );
  },

  async startDriveTransfer(payload: {
    sourceAccountId: string;
    destAccountId: string;
    items: Array<{ id: string; name: string; mime_type?: string; size: number; is_folder: boolean }>;
    destFolderId: string;
    mode: 'copy' | 'move';
  }): Promise<{ transfer: Record<string, unknown> }> {
    return await request('/api/sync/transfer/start', {
      method: 'POST',
      body: JSON.stringify({
        source_account_id: payload.sourceAccountId,
        dest_account_id: payload.destAccountId,
        items: payload.items,
        dest_folder_id: payload.destFolderId || 'root',
        mode: payload.mode,
      }),
    });
  },

  async getDriveTransferJobs(): Promise<Array<{
    transfer_id: string;
    title: string;
    mode: string;
    source_label: string;
    dest_label: string;
    status: string;
    stage: string;
    percentage: number;
    downloaded_bytes: number;
    total_bytes: number;
    speed_mbs: number;
    eta_seconds: number;
    files_completed: number;
    files_total: number;
    current_file?: string;
  }>> {
    const res = await request<{ jobs: Array<{
      transfer_id: string;
      title: string;
      mode: string;
      source_label: string;
      dest_label: string;
      status: string;
      stage: string;
      percentage: number;
      downloaded_bytes: number;
      total_bytes: number;
      speed_mbs: number;
      eta_seconds: number;
      files_completed: number;
      files_total: number;
      current_file?: string;
    }> }>('/api/sync/transfer/jobs');
    return res.jobs || [];
  },

  async cancelDriveTransfer(transferId: string): Promise<{ cancelled: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/cancel`, {
      method: 'POST',
    });
  },
};
