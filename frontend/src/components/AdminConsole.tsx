import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import * as Tooltip from '@radix-ui/react-tooltip';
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
    code: string;
    desc: string;
    Icon: typeof LayoutDashboard;
    accentColor: string;
    badge?: number;
    pulse?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Overview',
      code: '01',
      desc: 'Health, VPN & storage',
      Icon: LayoutDashboard,
      accentColor: '#2dd4bf',
    },
    {
      id: 'ai',
      label: 'AI Compute',
      code: '02',
      desc: 'Colab GPUs & OAuth',
      Icon: Cpu,
      accentColor: '#a78bfa',
      badge: activeColabCount > 0 ? activeColabCount : undefined,
      pulse: activeColabCount > 0,
    },
    {
      id: 'users',
      label: 'Users & Access',
      code: '03',
      desc: 'Roles & permissions',
      Icon: Users,
      accentColor: '#fbbf24',
      badge: data.users.length,
    },
    {
      id: 'media',
      label: 'Media Catalog',
      code: '04',
      desc: 'Sortable server library',
      Icon: Film,
      accentColor: '#f06a6a',
      badge: data.mediaTotal || data.media.length,
    },
    {
      id: 'transfers',
      label: 'Live Transfers',
      code: '05',
      desc: 'Downloads & uploads',
      Icon: Activity,
      accentColor: '#38bdf8',
      badge: activeTransferCount,
      pulse: activeTransferCount > 0,
    },
    {
      id: 'sessions',
      label: 'Devices & Logs',
      code: '06',
      desc: 'Active sessions',
      Icon: MonitorSmartphone,
      accentColor: '#818cf8',
      badge: data.deviceSessions.length,
    },
  ];

  const activeMeta = navItems.find((n) => n.id === section) || navItems[0];
  const diskFree = Number(data.health?.storage?.free_bytes || 0);

  return (
    <Tooltip.Provider delayDuration={180}>
      <div className="dc-docs-root min-h-screen flex flex-col">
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

        <div className="flex-1 max-w-[1520px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col lg:flex-row gap-6 items-start">
          {/* Mobile/Tablet Horizontal Section Switcher */}
          <nav
            aria-label="Admin sections"
            className="lg:hidden w-full flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
          >
            {navItems.map((item) => {
              const active = section === item.id;
              const Icon = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
                    active
                      ? 'border-[#f06a6a] bg-[#f06a6a]/12 text-white'
                      : 'dc-docs-card text-zinc-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" style={{ color: active ? '#f06a6a' : item.accentColor }} />
                  <span>{item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        item.pulse
                          ? 'bg-[#f06a6a] text-white'
                          : active
                          ? 'bg-white/15 text-white'
                          : 'bg-white/[0.08] text-zinc-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Desktop Pinned Sticky Admin Sidebar */}
          <aside className="hidden lg:flex w-64 shrink-0 flex-col gap-4 sticky top-[4.5rem] max-h-[calc(100vh-5.5rem)] overflow-y-auto dc-docs-sidebar pr-1">
            <div className="dc-docs-card rounded-2xl p-2.5 space-y-1">
              <div className="px-3 pt-1 pb-2 flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                  Control Plane
                </span>
                <span className="text-[10px] font-mono text-zinc-500">06 Modules</span>
              </div>

              {navItems.map((item) => {
                const active = section === item.id;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`relative group w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-left transition ${
                      active
                        ? 'text-white'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="lumio-admin-nav-active"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-xl bg-[#f06a6a]/12 border border-[#f06a6a]/45 pointer-events-none"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          active
                            ? 'bg-[#f06a6a]/18 border-[#f06a6a]/40'
                            : 'dc-docs-panel'
                        }`}
                      >
                        <Icon
                          className="w-4 h-4"
                          style={{ color: active ? '#f06a6a' : item.accentColor }}
                        />
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="block text-[10.5px] text-zinc-500 truncate">
                          {item.desc}
                        </span>
                      </span>
                    </span>
                    <span className="relative z-10 flex items-center gap-1.5 shrink-0">
                      {typeof item.badge === 'number' ? (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                            item.pulse
                              ? 'bg-[#f06a6a] text-white'
                              : active
                              ? 'bg-white/15 text-white'
                              : 'bg-white/[0.07] text-zinc-400'
                          }`}
                        >
                          {item.badge}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-zinc-600">{item.code}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Live System Pulse Card */}
            <div className="dc-docs-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
                  Node Pulse
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-400">
                  <span className="dc-sonar-wrap w-2.5 h-2.5">
                    {data.health && <span className="dc-sonar-ring bg-emerald-400/75" />}
                    <span
                      className={`relative w-2 h-2 rounded-full ${
                        data.health ? 'bg-emerald-400' : 'bg-zinc-600'
                      }`}
                    />
                  </span>
                  {!data.healthLoaded ? 'Checking' : data.health ? 'Healthy' : 'Offline'}
                </span>
              </div>

              <div className="space-y-2 text-[11.5px] font-mono text-zinc-400 pt-2.5 border-t border-white/[0.07]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-[#2dd4bf]" />
                    VPN Tunnel
                  </span>
                  <span className={data.vpn?.connected ? 'text-emerald-400 font-semibold' : 'text-zinc-500'}>
                    {data.vpn?.connected ? data.vpn.country_code || 'Connected' : 'Off'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                    Free Disk
                  </span>
                  <span className="text-white">{diskFree > 0 ? formatBytes(diskFree) : '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Uptime</span>
                  <span className="text-white">
                    {data.healthLoaded ? formatUptime(data.health?.uptime_seconds) : '—'}
                  </span>
                </div>
              </div>
            </div>
          </aside>

          {/* Main Right Operations Canvas */}
          <main className="flex-1 min-w-0 w-full space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl dc-docs-card flex items-center justify-center shrink-0">
                  <activeMeta.Icon className="w-5 h-5" style={{ color: activeMeta.accentColor }} />
                </div>
                <div>
                  <p className="text-[10.5px] font-mono uppercase tracking-[0.16em] text-zinc-500">
                    Operations / {activeMeta.code} · {activeMeta.desc}
                  </p>
                  <h1 className="dc-docs-heading text-2xl sm:text-[26px] font-bold text-white tracking-tight">
                    {activeMeta.label}
                  </h1>
                </div>
              </div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg dc-docs-panel text-xs font-mono text-zinc-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span>
                  {data.health?.build?.version ? `v${data.health.build.version}` : 'Lumio Server'}
                  {data.health?.build?.git_commit ? ` · ${data.health.build.git_commit}` : ''}
                </span>
              </div>
            </div>

            <motion.div
              key={section}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              {section === 'overview' && (
                <>
                  <AdminKpiCards
                    theme={theme}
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
                      theme={theme}
                      storage={data.storage}
                      onRefreshStorage={data.loadStorage}
                      onRefreshAll={data.refreshAll}
                      onNotify={onNotify}
                      onRequestConfirm={onRequestConfirm}
                    />
                  </div>

                  {data.analytics && (
                    <AdminAnalyticsSection
                      theme={theme}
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
                </>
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
                <AdminSessionsSection
                  deviceSessions={data.deviceSessions}
                  sessions={data.sessions}
                  onRefreshDeviceSessions={data.loadDeviceSessions}
                  onRefreshSessions={data.loadSessions}
                  onNotify={onNotify}
                />
              )}
            </motion.div>
          </main>
        </div>
      </div>
    </Tooltip.Provider>
  );
};
