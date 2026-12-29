import React from 'react';
import { Globe, LogOut, Merge, MonitorSmartphone, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { ClientSessionInfo, DeviceSessionItem } from '../../types';
import { formatShortTimestamp } from './adminFormat';

interface AdminSessionsSectionProps {
  deviceSessions: DeviceSessionItem[];
  sessions: ClientSessionInfo[];
  onRefreshDeviceSessions: () => void;
  onRefreshSessions: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminSessionsSection: React.FC<AdminSessionsSectionProps> = ({
  deviceSessions,
  sessions,
  onRefreshDeviceSessions,
  onRefreshSessions,
  onNotify,
}) => (
  <div className="space-y-5">
    <section className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-indigo-500/12 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <MonitorSmartphone className="w-4 h-4 text-indigo-400 shrink-0" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="dc-docs-heading text-sm font-bold text-white truncate">
                Active Authenticated Devices
              </h2>
              <span className="px-2 py-0.5 rounded-md dc-docs-panel text-[10.5px] font-mono font-bold text-indigo-400 shrink-0">
                {deviceSessions.length}
              </span>
            </div>
            <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
              Signed-in non-admin sessions across Web &amp; Android (Admin sessions stay zero-tracked)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.cleanupAdminDeviceSessions();
                onNotify(
                  res.removed_duplicates > 0
                    ? `Merged ${res.removed_duplicates} duplicate device session(s)`
                    : 'No duplicate device sessions found',
                  'success'
                );
                onRefreshDeviceSessions();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Device cleanup failed', 'error');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition"
          >
            <Merge className="w-3 h-3 text-[#2dd4bf]" />
            <span>Merge Duplicates</span>
          </button>
          <button
            type="button"
            onClick={onRefreshDeviceSessions}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {deviceSessions.length === 0 ? (
        <div className="rounded-xl dc-docs-panel px-4 py-6 text-center text-xs text-zinc-400 font-mono">
          No active authenticated devices recorded yet.
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {deviceSessions.map((d) => (
            <div
              key={d.session_id}
              className="p-3.5 rounded-xl dc-docs-panel flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-white break-words">{d.device_label}</span>
                  <span className="px-2 py-0.5 rounded-md bg-sky-500/12 border border-sky-400/30 text-[10.5px] font-mono font-semibold text-sky-400 shrink-0">
                    @{d.username}
                  </span>
                  {d.is_current && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-400/30 text-[10px] font-semibold text-emerald-400 shrink-0">
                      Current Session
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono text-zinc-400 break-words">
                  {[
                    d.platform.toUpperCase(),
                    `IP: ${d.ip || '--'}`,
                    (d.ip_history?.length || 0) > 1 ? `${d.ip_history!.length} IPs` : '',
                    `${Number(d.login_count || 1)} ${Number(d.login_count || 1) === 1 ? 'login' : 'logins'}`,
                    `Last Seen: ${formatShortTimestamp(d.last_seen)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await api.revokeDeviceSession(d.session_id);
                    onNotify(`Signed out ${d.device_label}`, 'success');
                    if (d.is_current) {
                      await api.logout();
                      window.dispatchEvent(new CustomEvent('dc-unauthorized'));
                      return;
                    }
                    onRefreshDeviceSessions();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-400 border border-rose-400/25 transition shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </section>

    <section className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-[#2dd4bf]/12 border border-[#2dd4bf]/30 flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4 text-[#2dd4bf] shrink-0" />
          </span>
          <div className="min-w-0">
            <h2 className="dc-docs-heading text-sm font-bold text-white truncate">
              Browser Profiles &amp; IP Login History
            </h2>
            <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
              Client fingerprints, visit counters &amp; last active screen size
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefreshSessions}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Refresh</span>
        </button>
      </div>

      {sessions.length === 0 ? (
        <div className="rounded-xl dc-docs-panel px-4 py-6 text-center text-xs text-zinc-400 font-mono">
          No browser sessions recorded yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {sessions.map((s) => (
            <div key={s.client_id} className="p-3.5 rounded-xl dc-docs-panel space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-white">
                  {s.browser_name} · {s.os_name}
                </span>
                <span className="font-mono text-[11px] text-[#2dd4bf] font-semibold">
                  {Number(s.visit_count || 1)} visits · {Number(s.continue_watching_count || 0)} CW
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px] text-zinc-400 pt-1 border-t border-white/[0.06]">
                <div>
                  IP: <span className="text-white">{s.current_ip || '--'}</span>
                </div>
                <div>
                  Seen: <span className="text-white">{formatShortTimestamp(s.last_seen)}</span>
                </div>
                <div>
                  Screen: <span className="text-zinc-200">{s.screen || '--'}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  </div>
);
