import React, { useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Film,
  HardDrive,
  LayoutDashboard,
  MonitorSmartphone,
  Shield,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { Theme } from '../hooks/useTheme';
import { useTransfersState } from '../contexts/TransfersContext';
import { formatBytes, formatUptime } from '../utils/format';
import { AdminAiSection } from './admin/AdminAiSection';
import { AdminAnalyticsSection } from './admin/AdminAnalyticsSection';
import { AdminHeader } from './admin/AdminHeader';
import { AdminKpiCards } from './admin/AdminKpiCards';
import { AdminMediaSection } from './admin/AdminMediaSection';
import { AdminSessionsSection } from './admin/AdminSessionsSection';
import { AdminStorageCard } from './admin/AdminStorageCard';
import { AdminTransfersSection } from './admin/AdminTransfersSection';
import { AdminUsersSection } from './admin/AdminUsersSection';
import { AdminVpnCard } from './admin/AdminVpnCard';
import { useAdminData } from './admin/useAdminData';

type AdminSectionId = 'overview' | 'ai' | 'users' | 'media' | 'transfers' | 'sessions';

interface AdminConsoleProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNavigateDocs?: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onNavigateDocs,
  onNotify,
  onRequestConfirm,
}) => {
  const data = useAdminData();
  const { colabTransfers } = useTransfersState();
  const [section, setSection] = useState<AdminSectionId>('overview');

  const activeColabCount = useMemo(
    () =>
      colabTransfers.filter((t) =>
        ['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'QUEUED'].includes(String(t.status || '').toUpperCase())
      ).length,
    [colabTransfers]
  );

  const activeTransferCount = useMemo(
    () =>
      data.transfers.filter((t) =>
        ['DOWNLOADING', 'PROCESSING', 'PAUSED', 'UPLOADING', 'QUEUED'].includes(String(t.status || ''))
      ).length,
    [data.transfers]
  );

  const navItems: Array<{
    id: AdminSectionId;
    label: string;
    emoji: string;
    desc: string;
    Icon: typeof LayoutDashboard;
    iconColor: string;
    activeGlow: string;
    badge?: number;
    pulse?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Overview',
      emoji: '⚡',
      desc: 'Health, VPN & storage',
      Icon: LayoutDashboard,
      iconColor: 'text-sky-400',
      activeGlow: 'bg-sky-500/12 border-sky-400/35 text-white shadow-[0_0_24px_-12px_rgba(56,189,248,0.65)]',
    },
    {
      id: 'ai',
      label: 'AI Compute',
      emoji: '🔥',
      desc: 'Colab GPUs & OAuth',
      Icon: Cpu,
      iconColor: 'text-violet-400',
      activeGlow: 'bg-violet-500/12 border-violet-400/35 text-white shadow-[0_0_24px_-12px_rgba(167,139,250,0.65)]',
      badge: activeColabCount > 0 ? activeColabCount : undefined,
      pulse: activeColabCount > 0,
    },
    {
      id: 'users',
      label: 'Users & Access',
      emoji: '👥',
      desc: 'Roles & permissions',
      Icon: Users,
      iconColor: 'text-amber-400',
      activeGlow: 'bg-amber-500/12 border-amber-400/35 text-white shadow-[0_0_24px_-12px_rgba(251,191,36,0.55)]',
      badge: data.users.length,
    },
    {
      id: 'media',
      label: 'Media Catalog',
      emoji: '🎬',
      desc: 'All server titles',
      Icon: Film,
      iconColor: 'text-rose-400',
      activeGlow: 'bg-rose-500/12 border-rose-400/35 text-white shadow-[0_0_24px_-12px_rgba(251,113,133,0.55)]',
      badge: data.mediaTotal || data.media.length,
    },
    {
      id: 'transfers',
      label: 'Live Transfers',
      emoji: '🚀',
      desc: 'Downloads & uploads',
      Icon: Activity,
      iconColor: 'text-cyan-400',
      activeGlow: 'bg-cyan-500/12 border-cyan-400/35 text-white shadow-[0_0_24px_-12px_rgba(34,211,238,0.55)]',
      badge: activeTransferCount,
      pulse: activeTransferCount > 0,
    },
    {
      id: 'sessions',
      label: 'Devices & Logs',
      emoji: '📱',
      desc: 'Active sessions',
      Icon: MonitorSmartphone,
      iconColor: 'text-indigo-400',
      activeGlow: 'bg-indigo-500/12 border-indigo-400/35 text-white shadow-[0_0_24px_-12px_rgba(129,140,248,0.55)]',
      badge: data.deviceSessions.length,
    },
  ];

  const activeMeta = navItems.find((n) => n.id === section) || navItems[0];
  const diskFree = Number(data.health?.storage?.free_bytes || 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#090a0b]">
      <AdminHeader
        theme={theme}
        onToggleTheme={onToggleTheme}
        onBackToCinema={onBackToCinema}
        onNavigateDocs={onNavigateDocs}
        onRefresh={() => {
          data.refreshAll();
          onNotify('System telemetry synced', 'info');
        }}
      />

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col lg:flex-row gap-6 items-start">
        {/* Mobile/Tablet Horizontal Section Switcher */}
        <nav
          aria-label="Admin sections"
          className="lg:hidden w-full flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
        >
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                  active
                    ? item.activeGlow
                    : 'bg-[#131519] border-white/[0.08] text-zinc-400 hover:text-white'
                }`}
              >
                <span className={item.pulse ? 'dc-flame text-xs leading-none' : 'text-xs leading-none'}>{item.emoji}</span>
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      item.pulse
                        ? 'bg-gradient-to-r from-orange-400 to-rose-400 text-[#090a0c]'
                        : active
                        ? 'bg-zinc-100 text-[#090a0c]'
                        : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Desktop Sticky Graphite Admin Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col gap-4 sticky top-20">
          <div className="dc-bento-card rounded-2xl p-2.5 space-y-1">
            <p className="px-3 pt-1 pb-2 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
              Control Plane
            </p>
            {navItems.map((item) => {
              const active = section === item.id;
              const Icon = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`group w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-left border transition ${
                    active
                      ? item.activeGlow
                      : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                        active ? 'bg-white/12 border-white/20' : 'bg-white/[0.04] border-white/[0.06]'
                      } ${item.iconColor}`}
                    >
                      <Icon className="w-4 h-4 dc-icon-pop" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                        <span className={item.pulse ? 'dc-flame text-[11px]' : 'text-[11px]'}>{item.emoji}</span>
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="block text-[10px] text-zinc-500 truncate">{item.desc}</span>
                    </span>
                  </span>
                  {typeof item.badge === 'number' && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 ${
                        item.pulse
                          ? 'bg-gradient-to-r from-orange-400 via-amber-300 to-rose-400 text-[#090a0c] shadow-[0_0_12px_rgba(251,146,60,0.6)]'
                          : active
                          ? 'bg-white/15 text-zinc-100 border border-white/25'
                          : 'bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Live System Pulse Summary */}
          <div className="dc-bento-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                Node Pulse
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-300">
                <span className="dc-sonar-wrap w-2.5 h-2.5">
                  {data.health && <span className="dc-sonar-ring bg-emerald-400/75" />}
                  <span
                    className={`relative w-2 h-2 rounded-full ${
                      data.health ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]' : 'bg-zinc-600'
                    }`}
                  />
                </span>
                {!data.healthLoaded ? 'Checking' : data.health ? 'Healthy' : 'Offline'}
              </span>
            </div>

            <div className="space-y-2 text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-zinc-500" />
                  VPN Tunnel
                </span>
                <span className={data.vpn?.connected ? 'text-green-300 font-semibold' : 'text-zinc-500'}>
                  {data.vpn?.connected ? data.vpn.country_code || 'Connected' : 'Off'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-zinc-500" />
                  Free Disk
                </span>
                <span className="text-zinc-200">{diskFree > 0 ? formatBytes(diskFree) : '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Uptime</span>
                <span className="text-zinc-200">
                  {data.healthLoaded ? formatUptime(data.health?.uptime_seconds) : '—'}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Right Operations Canvas */}
        <main className="flex-1 min-w-0 w-full space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3 pb-1 border-b border-white/[0.07]">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-400">
                Operations / <span className={activeMeta.iconColor}>{activeMeta.label}</span>
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight mt-0.5 flex items-center gap-2.5">
                <span className={activeMeta.pulse ? 'dc-flame text-xl sm:text-2xl' : 'text-xl sm:text-2xl'}>
                  {activeMeta.emoji}
                </span>
                <span>{activeMeta.label}</span>
              </h1>
            </div>
            <p className="text-xs font-mono text-zinc-400">
              {data.health?.build?.version ? `v${data.health.build.version}` : 'Lumio Server'}
              {data.health?.build?.git_commit ? ` · ${data.health.build.git_commit}` : ''}
            </p>
          </div>

          {section === 'overview' && (
            <div className="space-y-5">
              <AdminKpiCards
                health={data.health}
                healthLoaded={data.healthLoaded}
                onOpenAiSection={() => setSection('ai')}
              />

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <AdminVpnCard
                  vpn={data.vpn}
                  wireguard={data.wireguard}
                  onRefreshVpn={data.loadVpn}
                  onRefreshWireguard={data.loadWireguard}
                  onNotify={onNotify}
                />
                <AdminStorageCard
                  storage={data.storage}
                  onRefreshStorage={data.loadStorage}
                  onRefreshAll={data.refreshAll}
                  onNotify={onNotify}
                  onRequestConfirm={onRequestConfirm}
                />
              </div>

              {data.analytics && (
                <AdminAnalyticsSection
                  analytics={data.analytics}
                  windowDays={data.analyticsDays}
                  onChangeWindowDays={data.setAnalyticsDays}
                  onRefresh={() => data.loadAnalytics(data.analyticsDays)}
                  onReset={async () => {
                    const ok = await onRequestConfirm({
                      title: 'Reset Playback Stats',
                      message:
                        'Clear all historical startup, rebuffer, and error telemetry events? User storage quotas and media files remain untouched.',
                      confirmLabel: 'Reset Stats',
                    });
                    if (!ok) return;
                    try {
                      const res = await api.resetAdminAnalytics();
                      onNotify(
                        res.deleted_count > 0
                          ? `Cleared ${res.deleted_count} playback telemetry event(s)`
                          : 'Playback telemetry stats reset',
                        'success'
                      );
                      await data.loadAnalytics(data.analyticsDays);
                    } catch (err: unknown) {
                      onNotify(err instanceof Error ? err.message : 'Failed to reset telemetry', 'error');
                    }
                  }}
                />
              )}
            </div>
          )}

          {section === 'ai' && (
            <AdminAiSection onNotify={onNotify} onRequestConfirm={onRequestConfirm} />
          )}

          {section === 'users' && (
            <AdminUsersSection
              users={data.users}
              authPolicy={data.authPolicy}
              onUpdateAuthPolicy={data.setAuthPolicy}
              onRefreshUsers={data.loadUsers}
              onNotify={onNotify}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {section === 'media' && (
            <AdminMediaSection
              media={data.media}
              mediaTotal={data.mediaTotal}
              onRefreshMedia={data.loadMedia}
              onRefreshAll={data.refreshAll}
              onNotify={onNotify}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {section === 'transfers' && (
            <AdminTransfersSection
              transfers={data.transfers}
              onRefresh={data.loadTransfers}
              onNotify={onNotify}
            />
          )}

          {section === 'sessions' && (
            <div className="space-y-5">
              <AdminSessionsSection
                deviceSessions={data.deviceSessions}
                sessions={data.sessions}
                onRefreshDeviceSessions={data.loadDeviceSessions}
                onRefreshSessions={data.loadSessions}
                onNotify={onNotify}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
