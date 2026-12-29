import React, { useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Database, Globe, Loader2, RefreshCw, RotateCcw, Smartphone, Zap } from 'lucide-react';
import { Theme } from '../../hooks/useTheme';
import { PlaybackAnalyticsData } from '../../types';
import { formatBytes } from '../../utils/format';

interface AdminAnalyticsSectionProps {
  theme?: Theme;
  analytics: PlaybackAnalyticsData;
  windowDays?: number;
  onChangeWindowDays?: (days: number) => void;
  onRefresh: () => void;
  onReset?: () => Promise<void> | void;
}

const WINDOW_CHOICES: Array<{ days: number; label: string }> = [
  { days: 1, label: '24h' },
  { days: 7, label: '7d' },
  { days: 30, label: '30d' },
  { days: 0, label: 'All' },
];

export const AdminAnalyticsSection: React.FC<AdminAnalyticsSectionProps> = ({
  theme = 'dark',
  analytics,
  windowDays = 7,
  onChangeWindowDays,
  onRefresh,
  onReset,
}) => {
  const isLight = theme === 'light';
  const gridStroke = isLight ? '#dbe3ec' : 'rgba(255,255,255,0.06)';
  const axisTickColor = isLight ? '#475569' : '#9ca3af';
  const axisUserColor = isLight ? '#0f172a' : '#e5e7eb';
  const tealChartColor = isLight ? '#0d9488' : '#2dd4bf';
  const tooltipStyle = {
    backgroundColor: isLight ? '#ffffff' : '#12151c',
    color: isLight ? '#0f172a' : '#f3f4f6',
    border: isLight ? '1px solid #cbd5e1' : '1px solid rgba(255,255,255,0.14)',
    borderRadius: '10px',
    fontSize: '11px',
    fontFamily: 'JetBrains Mono, monospace',
  };
  const [resetting, setResetting] = useState(false);

  const handleReset = async () => {
    if (!onReset || resetting) return;
    setResetting(true);
    try {
      await onReset();
    } finally {
      setResetting(false);
    }
  };

  const dailyData = useMemo(
    () =>
      (analytics.daily_trend || []).map((d) => ({
        date: d.date.slice(5),
        fullDate: d.date,
        plays: d.plays,
        avgStartupMs: d.avg_startup_ms,
        rebuffers: d.rebuffers,
        errors: d.errors,
      })),
    [analytics.daily_trend]
  );

  const userQuotaChartData = useMemo(
    () =>
      (analytics.user_storage || []).map((u) => {
        const usedGb = Number(((u.total_bytes || 0) / 1024 ** 3).toFixed(2));
        const cachedGb = Number(((u.cached_bytes || 0) / 1024 ** 3).toFixed(2));
        const quotaGb = Number((Math.max(1, u.quota_bytes || 1) / 1024 ** 3).toFixed(1));
        return {
          username: `@${u.username}`,
          usedGb,
          cachedGb,
          quotaGb,
        };
      }),
    [analytics.user_storage]
  );

  const webStats = analytics.by_platform?.web;
  const androidStats = analytics.by_platform?.android;

  return (
    <section className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-5">
      {/* Header + Radix Window Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#f06a6a]/12 border border-[#f06a6a]/30 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-[#f06a6a]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="dc-docs-heading text-sm font-bold text-white">
                Playback Health &amp; User Storage Quotas
              </h2>
              {analytics.persisted && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[10px] font-mono font-semibold text-emerald-400">
                  <Database className="w-2.5 h-2.5" />
                  <span>Persisted</span>
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-400 mt-0.5">
              Streaming startup latency, rebuffers, live bandwidth &amp; per-user storage vs shared cache
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onChangeWindowDays && (
            <Tabs.Root
              value={String(windowDays)}
              onValueChange={(v) => onChangeWindowDays(Number(v))}
            >
              <Tabs.List className="inline-flex items-center gap-0.5 p-0.5 rounded-lg dc-docs-panel">
                {WINDOW_CHOICES.map((w) => (
                  <Tabs.Trigger
                    key={w.days}
                    value={String(w.days)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold text-zinc-400 hover:text-white data-[state=active]:bg-[#f06a6a] data-[state=active]:text-white transition"
                  >
                    {w.label}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
            </Tabs.Root>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/20 transition"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
          {onReset && (
            <button
              type="button"
              disabled={resetting}
              onClick={handleReset}
              title="Clear historical playback telemetry events (keeps user storage quotas)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-mono text-rose-300 border border-rose-400/25 transition disabled:opacity-50"
            >
              {resetting ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* 7-Stat Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
        {[
          { label: 'Avg Startup', value: `${analytics.avg_startup_ms} ms`, color: 'text-white' },
          { label: 'P95 Startup', value: `${analytics.p95_startup_ms} ms`, color: 'text-white' },
          { label: 'Total Plays', value: String(analytics.total_plays), color: 'text-white' },
          { label: 'Rebuffers', value: String(analytics.total_rebuffers), color: 'text-amber-400' },
          { label: 'Errors', value: String(analytics.total_errors), color: 'text-rose-400' },
          { label: 'Active Streams', value: String(analytics.active_hls_streams), color: 'text-sky-400' },
          { label: 'Bandwidth', value: `${Number(analytics.bandwidth_mbs || 0).toFixed(2)} MB/s`, color: 'text-[#2dd4bf]' },
        ].map((stat) => (
          <div key={stat.label} className="p-3 rounded-xl dc-docs-panel">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">{stat.label}</p>
            <p className={`text-sm font-bold font-mono mt-1 ${stat.color}`}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Web vs Android Platform Comparison */}
      {(webStats || androidStats) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl dc-docs-panel flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-white">
              <Globe className="w-4 h-4 text-sky-400" />
              <span>Web Player</span>
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px] text-zinc-300">
              <span>{webStats?.plays ?? 0} plays</span>
              <span className="text-[#2dd4bf]">{webStats?.avg_startup_ms ?? 0} ms</span>
              <span className="text-amber-400">{webStats?.rebuffers ?? 0} buf</span>
              <span className="text-rose-400">{webStats?.errors ?? 0} err</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl dc-docs-panel flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-white">
              <Smartphone className="w-4 h-4 text-[#f06a6a]" />
              <span>Android App</span>
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px] text-zinc-300">
              <span>{androidStats?.plays ?? 0} plays</span>
              <span className="text-[#f06a6a]">{androidStats?.avg_startup_ms ?? 0} ms</span>
              <span className="text-amber-400">{androidStats?.rebuffers ?? 0} buf</span>
              <span className="text-rose-400">{androidStats?.errors ?? 0} err</span>
            </div>
          </div>
        </div>
      )}

      {/* Recharts Visualizations Row */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Daily Plays & Startup Latency Composed Chart */}
        {dailyData.length > 0 && (
          <div className="p-4 rounded-xl dc-docs-panel space-y-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span className="uppercase tracking-wider">Daily Plays &amp; Startup Latency (ms)</span>
              <span>{dailyData.length}d window</span>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={dailyData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: axisTickColor, fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fill: axisTickColor, fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fill: tealChartColor, fontSize: 10 }} axisLine={false} tickLine={false} />
                  <RechartsTooltip contentStyle={tooltipStyle} itemStyle={{ color: isLight ? '#0f172a' : '#f3f4f6' }} />
                  <Bar yAxisId="left" dataKey="plays" name="Plays" fill="#f06a6a" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgStartupMs"
                    name="Avg Startup (ms)"
                    stroke={tealChartColor}
                    strokeWidth={2}
                    dot={{ r: 3, fill: tealChartColor }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Per-User Storage Quota vs Shared Cache Stacked Bar Chart */}
        {userQuotaChartData.length > 0 && (
          <div className="p-4 rounded-xl dc-docs-panel space-y-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span className="uppercase tracking-wider">User Quotas vs Shared Cache (GB)</span>
              <span>{userQuotaChartData.length} users</span>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={userQuotaChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 14, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                  <XAxis type="number" tick={{ fill: axisTickColor, fontSize: 10 }} axisLine={false} tickLine={false} unit=" GB" />
                  <YAxis
                    type="category"
                    dataKey="username"
                    width={84}
                    tick={{ fill: axisUserColor, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <RechartsTooltip contentStyle={tooltipStyle} itemStyle={{ color: isLight ? '#0f172a' : '#f3f4f6' }} />
                  <Bar dataKey="usedGb" name="Counted Quota (GB)" stackId="s" fill="#0284c7" radius={[0, 4, 4, 0]} maxBarSize={18} />
                  <Bar dataKey="cachedGb" name="Shared Cache (0 Quota GB)" stackId="s" fill={tealChartColor} radius={[0, 4, 4, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* Per-User Detailed Quota Cards */}
      {analytics.user_storage.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Quota Ledger
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {analytics.user_storage.map((u) => {
              const quota = Math.max(1, Number(u.quota_bytes || 1));
              const used = Number(u.total_bytes || 0);
              const pct = Math.min(100, (used / quota) * 100);
              return (
                <div key={u.username} className="p-3 rounded-xl dc-docs-panel space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold text-white">@{u.username}</span>
                    <div className="flex items-center gap-2 flex-wrap justify-end">
                      <span className="font-mono text-[11px] text-zinc-300">
                        {formatBytes(used)} / {formatBytes(quota)} ({u.video_count} titles)
                      </span>
                      {(u.cached_count || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[10px] font-mono text-emerald-400">
                          <Zap className="w-2.5 h-2.5" />
                          <span>
                            {u.cached_count} cached ({formatBytes(u.cached_bytes || 0)} · 0 quota)
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-[#2dd4bf] transition-all"
                      style={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent Telemetry Events */}
      {analytics.recent_events && analytics.recent_events.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Recent Telemetry ({analytics.recent_events.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px] font-mono">
            {analytics.recent_events.slice(0, 10).map((ev, idx) => (
              <div
                key={`${ev.timestamp}-${ev.video_id}-${idx}`}
                className="px-3 py-2 rounded-lg dc-docs-panel flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase shrink-0 ${
                      ev.platform === 'android'
                        ? 'bg-[#f06a6a]/15 text-[#f06a6a] border border-[#f06a6a]/30'
                        : 'bg-sky-500/15 text-sky-400 border border-sky-400/30'
                    }`}
                  >
                    {ev.platform}
                  </span>
                  <span className="text-zinc-200 truncate">@{ev.username}</span>
                  <span className="text-zinc-500 truncate">· {ev.quality}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {ev.startup_ms != null && <span className="text-[#2dd4bf]">{ev.startup_ms}ms</span>}
                  {ev.rebuffer_count > 0 && <span className="text-amber-400">+{ev.rebuffer_count} buf</span>}
                  {ev.error_message && (
                    <span className="text-rose-400 truncate max-w-[110px]" title={ev.error_message}>
                      err
                    </span>
                  )}
                  {ev.timestamp && (
                    <span className="text-zinc-500 text-[10px]" title={ev.timestamp}>
                      {ev.timestamp.slice(5, 16).replace('T', ' ')}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
