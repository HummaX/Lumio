import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Cloud, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { DriveAccountInfo, DriveConfig } from '../types';
import { formatBytes } from '../utils/format';
import { DriveTransferPanel } from './DriveTransferPanel';

interface DriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSyncComplete: (count: number) => void;
  onRequestConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel: string;
  }) => Promise<boolean>;
}

interface LinkedDriveAccount {
  account_id: string;
  is_primary: boolean;
  display_name: string;
  email: string;
  photo_url?: string | null;
  storage_used_bytes?: number;
  storage_limit_bytes?: number;
}

export const DriveModal: React.FC<DriveModalProps> = ({
  isOpen,
  onClose,
  onSyncComplete,
  onRequestConfirm,
}) => {
  const [config, setConfig] = useState<DriveConfig | null>(null);
  const [account, setAccount] = useState<DriveAccountInfo | null>(null);
  const [linkedAccounts, setLinkedAccounts] = useState<LinkedDriveAccount[]>([]);
  const [folderId, setFolderId] = useState('');
  const [scheduleMinutes, setScheduleMinutes] = useState(0);
  const [switchAccountView, setSwitchAccountView] = useState(false);

  const [oauthStatus, setOauthStatus] = useState<{
    configured: boolean;
    client_id_hint?: string;
    redirect_uri: string;
    source?: string;
  } | null>(null);

  // Loading & feedback
  const [startingSlot, setStartingSlot] = useState<'primary' | 'additional' | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [purging, setPurging] = useState(false);
  const [removingAccountId, setRemovingAccountId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);
  const [activeTab, setActiveTab] = useState<'sync' | 'transfer'>('sync');
  const popupWatchRef = useRef<number | null>(null);

  const clearPopupWatch = useCallback(() => {
    if (popupWatchRef.current !== null) {
      window.clearInterval(popupWatchRef.current);
      popupWatchRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPopupWatch();
    };
  }, [clearPopupWatch]);

  const loadModalState = useCallback(async () => {
    setFeedback(null);
    setSwitchAccountView(false);
    try {
      const [cfg, oStatus, accts] = await Promise.all([
        api.getSyncConfig(),
        api.getGoogleOAuthStatus().catch(() => null),
        api.listDriveAccounts().catch(() => []),
      ]);
      setConfig(cfg);
      setAccount(cfg.drive_account || null);
      setLinkedAccounts(Array.isArray(accts) ? accts : []);
      setFolderId(cfg.folder_id ? String(cfg.folder_id).trim() : '');
      setScheduleMinutes(Number(cfg.auto_sync_interval_minutes || 0));
      if (oStatus) setOauthStatus(oStatus);

      if (cfg.configured) {
        api
          .getDriveInfo()
          .then((info) => {
            if (info?.connected && info.drive_account) {
              setAccount(info.drive_account);
            }
          })
          .catch(() => {});
      }
    } catch (err: unknown) {
      setFeedback({
        msg: err instanceof Error ? err.message : 'Could not load Google Drive settings.',
        ok: false,
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadModalState();
    }
  }, [isOpen, loadModalState]);

  useEffect(() => {
    if (!isOpen) return;
    const onMsg = async (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || !ev.data || typeof ev.data !== 'object') return;
      if (activeTab === 'transfer' && ev.data.target_slot === 'additional') return;
      if (ev.data.type === 'GDRIVE_OAUTH_ERROR') {
        clearPopupWatch();
        setStartingSlot(null);
        setFeedback({ msg: String(ev.data.error || 'Google Sign-In failed.'), ok: false });
        return;
      }
      if (ev.data.type === 'GDRIVE_OAUTH_SUCCESS') {
        clearPopupWatch();
        setStartingSlot(null);
        setSwitchAccountView(false);
        if (ev.data.target_slot === 'additional') {
          setFeedback({ msg: 'Additional Google account connected!', ok: true });
          const accts = await api.listDriveAccounts().catch(() => []);
          setLinkedAccounts(Array.isArray(accts) ? accts : []);
          onSyncComplete(0);
          return;
        }
        setFeedback({ msg: 'Google account connected! Syncing videos...', ok: true });
        try {
          const [cfg, accts] = await Promise.all([
            api.getSyncConfig(),
            api.listDriveAccounts().catch(() => []),
          ]);
          setConfig(cfg);
          setAccount(cfg.drive_account || null);
          setLinkedAccounts(Array.isArray(accts) ? accts : []);
          const syncRes = await api.triggerSync(folderId.trim() || null);
          const count = Number(syncRes.total_cataloged || 0);
          setFeedback({
            msg: `Connected! Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`,
            ok: true,
          });
          onSyncComplete(count);
          api
            .getDriveInfo()
            .then((info) => {
              if (info?.connected && info.drive_account) setAccount(info.drive_account);
            })
            .catch(() => {});
        } catch (err: unknown) {
          setFeedback({
            msg: err instanceof Error ? err.message : 'Connected, but initial sync failed.',
            ok: false,
          });
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [isOpen, activeTab, folderId, onSyncComplete, clearPopupWatch]);

  if (!isOpen) return null;

  const isConnected = Boolean(config?.configured) && !switchAccountView;
  const extraAccounts = linkedAccounts.filter((a) => !a.is_primary);

  const handleStartGoogleConnect = async (slot: 'primary' | 'additional' = 'primary') => {
    clearPopupWatch();
    setStartingSlot(slot);
    setFeedback(null);
    try {
      const res = await api.startGoogleOAuth(slot === 'primary' ? folderId.trim() || null : null, slot);
      const parsedAuth = new URL(res.auth_url);
      if (parsedAuth.protocol !== 'https:' || parsedAuth.hostname !== 'accounts.google.com') {
        throw new Error('Unexpected Google sign-in URL.');
      }
      const popup = window.open(
        parsedAuth.toString(),
        slot === 'additional' ? 'cc_google_oauth_add' : 'cc_google_oauth',
        'width=520,height=660'
      );
      if (!popup) {
        window.location.href = parsedAuth.toString();
        return;
      }
      popupWatchRef.current = window.setInterval(() => {
        if (popup.closed) {
          clearPopupWatch();
          setStartingSlot(null);
        }
      }, 500);
      setFeedback({ msg: 'Complete sign-in in the Google popup window...', ok: true });
    } catch (err: unknown) {
      clearPopupWatch();
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to open Google Sign-In', ok: false });
      setStartingSlot(null);
    }
  };

  const handleRemoveExtraAccount = async (acct: LinkedDriveAccount) => {
    const ok = await onRequestConfirm({
      title: 'Disconnect Google Account',
      message: `Remove ${acct.email || acct.display_name} from your connected Google accounts?`,
      confirmLabel: 'Remove',
    });
    if (!ok) return;
    setRemovingAccountId(acct.account_id);
    setFeedback(null);
    try {
      await api.removeDriveAccount(acct.account_id);
      setLinkedAccounts((prev) => prev.filter((a) => a.account_id !== acct.account_id));
      onSyncComplete(0);
      setFeedback({ msg: `Disconnected ${acct.email || acct.display_name}.`, ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not remove account', ok: false });
    } finally {
      setRemovingAccountId(null);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.triggerSync(folderId.trim() || null);
      const count = Number(res.total_cataloged || 0);
      setFeedback({
        msg: `Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`,
        ok: true,
      });
      onSyncComplete(count);
      api
        .getDriveInfo()
        .then((info) => {
          if (info?.connected && info.drive_account) setAccount(info.drive_account);
        })
        .catch(() => {});
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Drive sync failed', ok: false });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveFolder = async () => {
    try {
      const updated = await api.updateSyncConfig({ folder_id: folderId.trim() });
      setConfig(updated);
      setAccount(updated.drive_account || account);
      setFeedback({ msg: 'Folder setting saved.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not save folder setting', ok: false });
    }
  };

  const handleScheduleChange = async (val: number) => {
    setScheduleMinutes(val);
    try {
      await api.setSyncSchedule(val);
      setFeedback({ msg: 'Auto-sync schedule updated.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to update schedule', ok: false });
    }
  };

  const handleDisconnect = async () => {
    const ok = await onRequestConfirm({
      title: 'Disconnect Google Drive',
      message:
        'Disconnect your Google Drive account and remove its cloud-only videos from your library? Local downloaded videos will be kept.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    try {
      const res = await api.updateSyncConfig({ clear_credentials: true });
      setConfig({ configured: false, folder_id: '' });
      setAccount(null);
      setSwitchAccountView(false);
      setLinkedAccounts((prev) => prev.filter((a) => !a.is_primary));
      onSyncComplete(0);
      setFeedback({
        msg: res?.removed_cloud_videos
          ? `Google Drive disconnected and removed ${res.removed_cloud_videos} cloud videos.`
          : 'Google Drive disconnected.',
        ok: true,
      });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to disconnect', ok: false });
    }
  };

  const handlePurgeStale = async () => {
    setPurging(true);
    setFeedback(null);
    try {
      const res = await api.purgeDisconnectedCloudVideos(false);
      onSyncComplete(0);
      setFeedback({
        msg:
          res.removed_count > 0
            ? `Removed ${res.removed_count} disconnected cloud videos.`
            : 'No disconnected cloud videos found.',
        ok: true,
      });
    } catch (err: unknown) {
      setFeedback({
        msg: err instanceof Error ? err.message : 'Failed to clean disconnected cloud videos',
        ok: false,
      });
    } finally {
      setPurging(false);
    }
  };

  const displayName = account?.display_name || 'Google Drive';
  const email = account?.email || 'Personal Google Account';
  const initial = displayName.trim().charAt(0).toUpperCase() || 'G';
  const limitBytes = Number(account?.storage_limit_bytes || 0);
  const usedBytes = Number(account?.storage_used_bytes || 0);
  const freeBytes =
    account?.storage_free_bytes != null
      ? Number(account.storage_free_bytes)
      : Math.max(0, limitBytes - usedBytes);
  const storagePct = limitBytes > 0 ? Math.min(100, Math.max(0, (usedBytes / limitBytes) * 100)) : 0;
  const folderLabel = account?.folder_name || (folderId ? 'Selected Folder' : 'Entire My Drive');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Google Drive"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`dc-modal-panel w-full ${
          activeTab === 'transfer' ? 'max-w-4xl' : 'max-w-md'
        } rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col transition-all`}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-semibold text-white">Google Drive</h2>
          </div>
          <div className="flex items-center gap-1 rounded-xl bg-black/40 border border-white/10 p-0.5 order-3 sm:order-2 w-full sm:w-auto justify-center">
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className={`flex-1 sm:flex-initial px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                activeTab === 'sync' ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white'
              }`}
            >
              Google Accounts
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('transfer')}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                activeTab === 'transfer' ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="w-3 h-3" />
              Drive ↔ Drive
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Drive modal"
            className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white transition order-2 sm:order-3"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {activeTab === 'transfer' ? (
            <DriveTransferPanel
              oauthConfigured={Boolean(oauthStatus?.configured)}
              onSyncComplete={onSyncComplete}
              onRequestConfirm={onRequestConfirm}
            />
          ) : (
            <>
              {!isConnected ? (
                <div className="space-y-3.5">
                  <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 text-center space-y-2.5">
                    <div className="w-11 h-11 mx-auto rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-accent">
                      <Cloud className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-white">Connect Google Account</h3>
                      <p className="text-xs text-neutral-300 leading-relaxed">
                        Sign in with Google to browse, stream, upload, and transfer files directly in Lumio Drive.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={startingSlot !== null}
                    onClick={() => handleStartGoogleConnect('primary')}
                    className="btn-accent w-full py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>
                      {startingSlot === 'primary' ? 'Opening Google Sign-In...' : 'Connect Google Account'}
                    </span>
                  </button>

                  {oauthStatus && !oauthStatus.configured && (
                    <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-xl px-3 py-2 text-center">
                      Google Sign-In is not configured on this server yet. Contact your server admin to set Google credentials.
                    </p>
                  )}

                  {switchAccountView && (
                    <button
                      type="button"
                      onClick={() => setSwitchAccountView(false)}
                      className="w-full py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300 hover:text-white border border-white/10 transition"
                    >
                      Back to Connected Account
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={purging}
                    onClick={handlePurgeStale}
                    className="w-full py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300 hover:text-white border border-white/10 transition disabled:opacity-60"
                  >
                    {purging ? 'Removing Disconnected Cloud Videos...' : 'Remove Disconnected Cloud Videos'}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/15 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="relative w-10 h-10 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-white font-bold text-sm overflow-hidden shrink-0">
                        {account?.photo_url ? (
                          <img src={account.photo_url} alt={displayName} className="w-full h-full object-cover" />
                        ) : (
                          <span>{initial}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-white truncate">{displayName}</h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 shrink-0">
                            Connected
                          </span>
                        </div>
                        <p className="text-xs text-neutral-300 truncate">{email}</p>
                      </div>
                    </div>

                    {limitBytes > 0 && (
                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-neutral-300">
                          <span>
                            {formatBytes(usedBytes)} used of {formatBytes(limitBytes)}
                          </span>
                          <span>{formatBytes(freeBytes)} free</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-accent-fill transition-all duration-300"
                            style={{ width: `${storagePct.toFixed(1)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] text-neutral-400 pt-1">Syncing: {folderLabel}</p>
                  </div>

                  {/* Additional Linked Google Accounts */}
                  {extraAccounts.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-neutral-400">
                        Additional Google Accounts ({extraAccounts.length})
                      </p>
                      <div className="space-y-1.5">
                        {extraAccounts.map((acct) => (
                          <div
                            key={acct.account_id}
                            className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">{acct.display_name || acct.email}</p>
                              <p className="text-[11px] text-neutral-400 truncate">{acct.email}</p>
                            </div>
                            <button
                              type="button"
                              disabled={removingAccountId === acct.account_id}
                              onClick={() => handleRemoveExtraAccount(acct)}
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 shrink-0 transition disabled:opacity-50"
                              title="Remove Google Account"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={startingSlot !== null}
                      onClick={() => handleStartGoogleConnect('additional')}
                      className="btn-accent py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{startingSlot === 'additional' ? 'Opening Google...' : 'Add Google Account'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={handleSyncNow}
                      className="py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span>{syncing ? 'Syncing...' : 'Sync Videos Now'}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs">
                    <span className="font-medium text-neutral-200">Auto-Sync</span>
                    <select
                      aria-label="Auto-Sync schedule"
                      value={scheduleMinutes}
                      onChange={(e) => handleScheduleChange(Number(e.target.value))}
                      className="px-2.5 py-1 rounded-lg bg-black/40 border border-white/10 text-xs text-neutral-200 focus:outline-none"
                    >
                      <option value={0}>Off</option>
                      <option value={15}>Every 15m</option>
                      <option value={30}>Every 30m</option>
                      <option value={60}>Hourly</option>
                      <option value={360}>Every 6h</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSwitchAccountView(true);
                        setFeedback(null);
                      }}
                      className="py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                    >
                      Switch Account
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      className="py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              )}

              <details className="rounded-xl bg-white/[0.02] border border-white/10 px-3.5 py-2.5">
                <summary className="text-xs font-medium text-neutral-300 cursor-pointer select-none">
                  Folder Settings (Optional)
                </summary>
                <div className="pt-3 space-y-2">
                  <label htmlFor="drive-folder-id-input" className="block text-[11px] text-neutral-400">
                    Limit to a specific Google Drive folder
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="drive-folder-id-input"
                      type="text"
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      placeholder="Leave blank for entire My Drive"
                      className="flex-1 px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
                    />
                    <button
                      type="button"
                      onClick={handleSaveFolder}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/10 transition"
                    >
                      Save
                    </button>
                  </div>
                </div>
              </details>

              {feedback && (
                <div
                  className={`p-3 rounded-xl text-xs border ${
                    feedback.ok
                      ? 'bg-white/10 border-white/30 text-white'
                      : 'bg-white/5 border-white/40 text-neutral-200'
                  }`}
                >
                  {feedback.msg}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
