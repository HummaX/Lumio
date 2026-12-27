import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, Loader2, LogOut, Monitor, Shuffle, Smartphone, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import { DeviceSessionItem, UserSession, UserStorageQuota } from '../types';
import { formatBytes } from '../utils/format';
import { UserAvatar } from './UserAvatar';

interface ActiveDevicesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onCurrentDeviceSignedOut?: () => void;
  user?: UserSession | null;
  onAvatarUpdated?: (avatar: string) => void;
}

export const ActiveDevicesModal: React.FC<ActiveDevicesModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  onCurrentDeviceSignedOut,
  user,
  onAvatarUpdated,
}) => {
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [quota, setQuota] = useState<UserStorageQuota | null>(null);
  const [loading, setLoading] = useState(false);
  const [shuffling, setShuffling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [devs, q] = await Promise.all([
        api.getDeviceSessions().catch(() => [] as DeviceSessionItem[]),
        api.getMyQuota().catch(() => null),
      ]);
      setDevices(devs);
      setQuota(q);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  if (!isOpen) return null;

  const displayName = user?.display_name || user?.username || 'Member';
  const roleStr = String(user?.role || 'member').toLowerCase();
  const isAdmin = roleStr === 'admin';
  const quotaPct = quota && quota.quota_bytes > 0
    ? Math.min(100, Math.round((quota.total_bytes / quota.quota_bytes) * 100))
    : 0;

  const handleShuffleAvatar = async () => {
    if (shuffling) return;
    setShuffling(true);
    try {
      const res = await api.updateMyAvatar();
      if (res.avatar) {
        onAvatarUpdated?.(res.avatar);
        onNotify('Avatar updated', 'success');
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Could not update avatar', 'error');
    } finally {
      setShuffling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Account Settings"
        className="dc-modal-panel w-full max-w-md rounded-3xl bg-[#111318]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500/25 via-indigo-500/20 to-sky-500/20 border border-violet-400/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-violet-300 shrink-0" />
            </span>
            <h2 className="text-sm sm:text-base font-bold text-white truncate">Account &amp; Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings modal"
            className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Profile Hero Card */}
          {user && (
            <div className="p-4 rounded-2xl bg-gradient-to-br from-violet-500/[0.08] via-white/[0.04] to-sky-500/[0.07] border border-white/12 flex items-center gap-3.5">
              <UserAvatar avatar={user.avatar} seed={user.username} size="lg" rounded="2xl" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-bold text-white truncate">{displayName}</p>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                      isAdmin
                        ? 'bg-violet-500/15 border-violet-400/40 text-violet-200'
                        : 'bg-sky-500/15 border-sky-400/35 text-sky-200'
                    }`}
                  >
                    {isAdmin ? 'Admin' : roleStr === 'viewer' ? 'Viewer' : 'Member'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-zinc-400 truncate">@{user.username}</p>
                <button
                  type="button"
                  onClick={handleShuffleAvatar}
                  disabled={shuffling}
                  className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-[11px] font-semibold text-zinc-100 transition disabled:opacity-50"
                >
                  {shuffling ? <Loader2 className="w-3 h-3 animate-spin" /> : <Shuffle className="w-3 h-3 text-sky-300" />}
                  <span>Shuffle Avatar</span>
                </button>
              </div>
            </div>
          )}

          {/* Personal Storage Quota & Shared Cache Card */}
          {quota && (
            <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                  <span className="font-semibold text-white">Storage Quota</span>
                </div>
                <span className="font-mono text-[11px] text-zinc-300">
                  {formatBytes(quota.total_bytes)} / {formatBytes(quota.quota_bytes)}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    quotaPct >= 90
                      ? 'bg-rose-400'
                      : quotaPct >= 75
                      ? 'bg-amber-400'
                      : 'bg-gradient-to-r from-sky-400 via-indigo-400 to-violet-400'
                  }`}
                  style={{ width: `${Math.max(quota.total_bytes > 0 ? 2 : 0, quotaPct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-zinc-400">
                <span>
                  {quota.video_count} {quota.video_count === 1 ? 'title' : 'titles'} counted
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[10px] font-mono font-semibold text-emerald-300">
                  <span>⚡ Shared Cache: {quota.cached_count}</span>
                  {quota.cached_bytes > 0 && <span>({formatBytes(quota.cached_bytes)} · 0 quota)</span>}
                </span>
              </div>
            </div>
          )}

          {/* Signed-In Devices */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                Signed-In Devices ({devices.length})
              </p>
              {devices.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.revokeOtherDeviceSessions();
                      onNotify(`Signed out ${res.revoked_count} other device session(s)`, 'success');
                      load();
                    } catch (err: unknown) {
                      onNotify(err instanceof Error ? err.message : 'Sign out others failed', 'error');
                    }
                  }}
                  className="text-[10px] font-semibold text-neutral-300 hover:text-white underline underline-offset-2"
                >
                  Sign Out Others
                </button>
              )}
            </div>
            {loading ? (
              <div className="py-6 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
              </div>
            ) : devices.length === 0 ? (
              <p className="text-neutral-400 py-3">Only this active browser session.</p>
            ) : (
              devices.map((d) => (
                <div
                  key={d.session_id}
                  className="p-3 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center shrink-0">
                      {d.platform === 'android' ||
                      d.platform === 'ios' ||
                      /pixel|android|iphone|ipad|mobile|cloud cinema app|lumio app/i.test(d.device_label || '') ? (
                        <Smartphone className="w-4 h-4 text-violet-400 shrink-0" />
                      ) : (
                        <Monitor className="w-4 h-4 text-sky-400 shrink-0" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-white truncate max-w-full">{d.device_label}</p>
                        {d.is_current && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[9px] font-mono font-bold shrink-0">
                            This Device
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-neutral-400 break-words sm:truncate mt-0.5">
                        {[
                          d.ip || 'Active',
                          (d.login_count || 1) > 1 ? `${d.login_count} logins` : '',
                          d.last_seen
                            ? new Date(d.last_seen).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.revokeDeviceSession(d.session_id);
                        onNotify(`Signed out ${d.device_label}`, 'success');
                        if (d.is_current && onCurrentDeviceSignedOut) {
                          onClose();
                          onCurrentDeviceSignedOut();
                          return;
                        }
                        load();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                      }
                    }}
                    className="self-end sm:self-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 text-[11px] font-semibold shrink-0 transition"
                  >
                    <LogOut className="w-3 h-3 shrink-0" />
                    <span>Sign Out</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
