import React, { useState } from 'react';
import { Activity, Database, Globe, Loader2, RotateCcw, Smartphone } from 'lucide-react';
import { PlaybackAnalyticsData } from '../../types';
import { formatBytes } from '../../utils/format';

interface AdminAnalyticsSectionProps {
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
  analytics,
  windowDays = 7,
  onChangeWindowDays,
  onRefresh,
  onReset,
}) => {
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
  const daily = analytics.daily_trend || [];
  const maxDailyPlays = Math.max(1, ...daily.map((d) => d.plays));
  const webStats = analytics.by_platform?.web;
  const androidStats = analytics.by_platform?.android;

  return (
    <section className="dc-bento-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-500/20 via-violet-500/20 to-emerald-500/15 border border-sky-400/35 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-sky-400" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-white">📊 Playback Health &amp; User Storage Quotas</h2>
              {analytics.persisted && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono font-semibold text-emerald-300">
                  <Database className="w-2.5 h-2.5" />
                  <span>Persisted</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Non-admin streaming latency, genuine mid-playback stalls, live Go-Streamer load &amp; per-user storage limits
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onChangeWindowDays && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0d0f12] border border-white/10">
              {WINDOW_CHOICES.map((w) => (
                <button
                  key={w.days}
                  type="button"
                  onClick={() => onChangeWindowDays(w.days)}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-mono font-semibold transition ${
                    windowDays === w.days
                      ? 'bg-white/15 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
          >
            Refresh
          </button>
          {onReset && (
            <button
              type="button"
              disabled={resetting}
              onClick={handleReset}
              title="Clear all historical playback telemetry events (keeps user storage quotas)"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-mono text-rose-200 border border-rose-400/25 transition disabled:opacity-50"
            >
              {resetting ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Avg Startup</p>
          <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.avg_startup_ms} ms</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">P95 Startup</p>
          <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.p95_startup_ms} ms</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Total Plays</p>
          <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_plays}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Rebuffers</p>
          <p className="text-sm font-bold text-amber-300 font-mono mt-0.5">{analytics.total_rebuffers}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Errors</p>
          <p className="text-sm font-bold text-rose-300 font-mono mt-0.5">{analytics.total_errors}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Active Streams</p>
          <p className="text-sm font-bold text-sky-300 font-mono mt-0.5">{analytics.active_hls_streams}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
          <p className="text-[10px] uppercase tracking-wider text-neutral-400">Bandwidth</p>
          <p className="text-sm font-bold text-emerald-300 font-mono mt-0.5">
            {Number(analytics.bandwidth_mbs || 0).toFixed(2)} MB/s
          </p>
        </div>
      </div>

      {/* Web vs Android Platform Breakdown */}
      {(webStats || androidStats) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[#0d0f12] border border-white/[0.08] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-zinc-200">
              <Globe className="w-3.5 h-3.5 text-sky-400" />
              <span>Web Player</span>
            </span>
            <div className="flex items-center gap-2.5 font-mono text-[11px] text-zinc-300">
              <span>{webStats?.plays ?? 0} plays</span>
              <span className="text-sky-300">{webStats?.avg_startup_ms ?? 0} ms</span>
              <span className="text-amber-300">{webStats?.rebuffers ?? 0} buf</span>
              <span className="text-rose-300">{webStats?.errors ?? 0} err</span>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#0d0f12] border border-white/[0.08] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-zinc-200">
              <Smartphone className="w-3.5 h-3.5 text-violet-400" />
              <span>Android App</span>
            </span>
            <div className="flex items-center gap-2.5 font-mono text-[11px] text-zinc-300">
              <span>{androidStats?.plays ?? 0} plays</span>
              <span className="text-violet-300">{androidStats?.avg_startup_ms ?? 0} ms</span>
              <span className="text-amber-300">{androidStats?.rebuffers ?? 0} buf</span>
              <span className="text-rose-300">{androidStats?.errors ?? 0} err</span>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Day Playback Trend Bars */}
      {daily.length > 0 && (
        <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between text-[10.5px] font-mono text-zinc-400">
            <span className="uppercase tracking-wider">Daily Plays &amp; Startup Latency</span>
            <span>{daily.length} {daily.length === 1 ? 'day' : 'days'} recorded</span>
          </div>
          <div className="flex items-end gap-1.5 h-16 pt-2">
            {daily.map((d) => {
              const heightPct = Math.max(12, Math.round((d.plays / maxDailyPlays) * 100));
              return (
                <div
                  key={d.date}
                  title={`${d.date}: ${d.plays} plays · ${d.avg_startup_ms} ms avg · ${d.rebuffers} rebuffers · ${d.errors} errors`}
                  className="group flex-1 flex flex-col items-center gap-1 min-w-0"
                >
                  <div className="w-full h-11 flex items-end justify-center">
                    <div
                      className={`w-full max-w-[28px] rounded-t-md transition-all duration-300 group-hover:brightness-125 group-hover:scale-y-105 origin-bottom ${
                        d.errors > 0
                          ? 'bg-gradient-to-t from-rose-500/80 via-orange-400/80 to-violet-400/90'
                          : 'bg-gradient-to-t from-sky-500/80 via-cyan-400/85 to-violet-400/90'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="text-[9px] font-mono text-zinc-500 group-hover:text-white truncate w-full text-center transition">
                    {d.date.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Compact Recent Playback Events (max 10) */}
      {analytics.recent_events && analytics.recent_events.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            Recent Telemetry ({analytics.recent_events.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px] font-mono">
            {analytics.recent_events.slice(0, 10).map((ev, idx) => (
              <div
                key={`${ev.timestamp}-${ev.video_id}-${idx}`}
                className="px-2.5 py-1.5 rounded-lg bg-[#0d0f12]/90 border border-white/[0.07] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                      ev.platform === 'android'
                        ? 'bg-violet-500/20 text-violet-200 border border-violet-400/35'
                        : 'bg-sky-500/20 text-sky-200 border border-sky-400/35'
                    }`}
                  >
                    {ev.platform}
                  </span>
                  <span className="text-zinc-300 truncate">@{ev.username}</span>
                  <span className="text-zinc-500 truncate">· {ev.quality}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {ev.startup_ms != null && <span className="text-emerald-300">{ev.startup_ms}ms</span>}
                  {ev.rebuffer_count > 0 && <span className="text-amber-300">+{ev.rebuffer_count} buf</span>}
                  {ev.error_message && (
                    <span className="text-rose-300 truncate max-w-[110px]" title={ev.error_message}>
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

      {analytics.user_storage.length > 0 && (
        <div className="space-y-2 pt-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            Per-User Storage Quotas
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {analytics.user_storage.map((u) => {
              const quota = Math.max(1, Number(u.quota_bytes || 1));
              const used = Number(u.total_bytes || 0);
              const pct = Math.min(100, (used / quota) * 100);
              return (
                <div
                  key={u.username}
                  className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold text-white">@{u.username}</span>
                    <div className="flex items-center gap-2 flex-wrap justify-end">
                      <span className="font-mono text-[11px] text-neutral-300">
                        {formatBytes(used)} / {formatBytes(quota)} ({u.video_count} titles)
                      </span>
                      {(u.cached_count || 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-mono text-emerald-300">
                          ⚡ {u.cached_count} cached ({formatBytes(u.cached_bytes || 0)} · 0 quota)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent-fill transition-all"
                      style={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
