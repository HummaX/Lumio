import React from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { ArrowRight, Clock, Cpu, Database, HardDrive, MemoryStick, Radio, Sparkles } from 'lucide-react';
import { Theme } from '../../hooks/useTheme';
import { HealthInfo } from '../../types';
import { formatBytes, formatUptime } from '../../utils/format';

interface AdminKpiCardsProps {
  theme?: Theme;
  health: HealthInfo | null;
  healthLoaded: boolean;
  onOpenAiSection?: () => void;
}

/** Compact Recharts radial ring gauge for live hardware utilization. */
const RadialRing: React.FC<{ value: number; color: string; isLight: boolean }> = ({
  value,
  color,
  isLight,
}) => {
  const clamped = Math.min(100, Math.max(0, value));
  const data = [
    { name: 'used', value: clamped || 1 },
    { name: 'free', value: Math.max(0, 100 - (clamped || 1)) },
  ];
  return (
    <div className="w-12 h-12 shrink-0 relative">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            innerRadius={17}
            outerRadius={22}
            startAngle={90}
            endAngle={-270}
            stroke="none"
            isAnimationActive={false}
          >
            <Cell fill={color} />
            <Cell fill={isLight ? '#e2e8f0' : 'rgba(255,255,255,0.08)'} />
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-[10px] font-mono font-bold text-white">{Math.round(clamped)}%</span>
      </div>
    </div>
  );
};

export const AdminKpiCards: React.FC<AdminKpiCardsProps> = ({
  theme = 'dark',
  health,
  healthLoaded,
  onOpenAiSection,
}) => {
  const isLight = theme === 'light';
  const cpuPct = Number(health?.system?.cpu_percent || 0);
  const ramPct = Number(health?.system?.ram_percent || 0);
  const diskTotal = Number(health?.storage?.total_bytes || 0);
  const diskFree = Number(health?.storage?.free_bytes || 0);
  const diskUsedPct = diskTotal > 0 ? ((diskTotal - diskFree) / diskTotal) * 100 : 0;

  const streamer = health?.streamer;
  const streamerOnline = Boolean(streamer && (streamer.status === 'ok' || streamer.status === 'connected'));
  const colab = health?.colab_ai;
  const colabConnected = Boolean(colab && (colab.connected_accounts || 0) > 0);

  const cpuColor = cpuPct >= 85 ? '#f06a6a' : cpuPct >= 60 ? '#fbbf24' : '#a78bfa';
  const ramColor = ramPct >= 85 ? '#f06a6a' : ramPct >= 65 ? '#fbbf24' : '#38bdf8';
  const diskColor = diskUsedPct >= 88 ? '#f06a6a' : diskUsedPct >= 70 ? '#fbbf24' : '#2dd4bf';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* 01 · Service & DB */}
        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#2dd4bf]" />
              <span>Service &amp; DB</span>
            </span>
            <span className="px-2 py-0.5 rounded-md dc-docs-panel text-[10px] font-bold text-[#2dd4bf]">
              {(health?.db_backend || 'mongo').toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="dc-sonar-wrap w-3 h-3 shrink-0">
              {health && <span className="dc-sonar-ring bg-emerald-400/75" />}
              <span
                className={`relative w-2.5 h-2.5 rounded-full ${
                  !healthLoaded ? 'bg-zinc-500 animate-pulse' : health ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
            </span>
            <span className="dc-docs-heading text-2xl font-bold text-white">
              {!healthLoaded ? 'Checking...' : health ? 'Online' : 'Offline'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-zinc-500" />
              {healthLoaded ? formatUptime(health?.uptime_seconds) : '—'}
            </span>
            <span className="text-white font-semibold">
              {healthLoaded ? `${Number(health?.media_count || 0)} titles` : '—'}
            </span>
          </div>
        </section>

        {/* 02 · CPU Usage with Recharts Radial Ring */}
        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-violet-400" />
              <span>CPU Load</span>
            </span>
            <span className="text-[10px] text-zinc-500">02</span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="dc-docs-heading text-2xl font-bold font-mono text-white">
                {healthLoaded ? `${cpuPct.toFixed(1)}%` : '—'}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
                Threads:{' '}
                <span className="text-zinc-200">
                  {health?.system?.budget?.cpu_threads ?? health?.system?.budget?.processing_cpu_threads ?? '--'}
                </span>
              </p>
            </div>
            <RadialRing value={cpuPct} color={cpuColor} isLight={isLight} />
          </div>
        </section>

        {/* 03 · Memory with Recharts Radial Ring */}
        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <MemoryStick className="w-3.5 h-3.5 text-sky-400" />
              <span>Memory</span>
            </span>
            <span className="text-[10px] text-zinc-500">03</span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="dc-docs-heading text-xl font-bold font-mono text-white truncate">
                {healthLoaded
                  ? `${health?.system?.ram_used_gb || 0} / ${health?.system?.ram_total_gb || 0} GB`
                  : '—'}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
                Limit:{' '}
                <span className="text-zinc-200">
                  {health?.system?.budget?.ram_limit_gb ?? health?.system?.budget?.processing_ram_limit_gb ?? '--'} GB
                </span>
              </p>
            </div>
            <RadialRing value={ramPct} color={ramColor} isLight={isLight} />
          </div>
        </section>

        {/* 04 · Storage Free with Recharts Radial Ring */}
        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-[#2dd4bf]" />
              <span>Disk Free</span>
            </span>
            <span className="text-[10px] text-zinc-500">04</span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="dc-docs-heading text-2xl font-bold font-mono text-white truncate">
                {healthLoaded ? formatBytes(diskFree) : '—'}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                {health?.storage_path || '/data'}
              </p>
            </div>
            <RadialRing value={diskUsedPct} color={diskColor} isLight={isLight} />
          </div>
        </section>
      </div>

      {/* Go-Streamer Data Plane & Colab AI Compute Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-white">
              <span className="w-7 h-7 rounded-lg bg-emerald-500/12 border border-emerald-400/30 flex items-center justify-center">
                <Radio className="w-3.5 h-3.5 text-emerald-400" />
              </span>
              <span>Go-Streamer Data Plane</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-mono font-semibold border ${
                !healthLoaded
                  ? 'dc-docs-panel text-zinc-400'
                  : streamerOnline
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-400'
                  : 'bg-amber-500/12 border-amber-400/30 text-amber-400'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${streamerOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              <span>{!healthLoaded ? 'Checking' : streamer?.engine || 'go-streamer'}</span>
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-xl dc-docs-panel">
              <p className="text-[10px] font-mono uppercase text-zinc-500">Active Streams</p>
              <p className="dc-docs-heading text-lg font-bold text-white mt-0.5">
                {healthLoaded ? Number(streamer?.active_streams || 0) : '—'}
              </p>
            </div>
            <div className="p-3 rounded-xl dc-docs-panel">
              <p className="text-[10px] font-mono uppercase text-zinc-500">Direct Serves</p>
              <p className="dc-docs-heading text-lg font-bold text-sky-400 mt-0.5">
                {healthLoaded ? Number(streamer?.direct_serves || 0) : '—'}
              </p>
            </div>
            <div className="p-3 rounded-xl dc-docs-panel">
              <p className="text-[10px] font-mono uppercase text-zinc-500">Data Served</p>
              <p className="dc-docs-heading text-lg font-bold text-[#2dd4bf] mt-0.5 truncate">
                {healthLoaded ? formatBytes(Number(streamer?.bytes_served || 0)) : '—'}
              </p>
            </div>
          </div>
        </section>

        <section className="dc-docs-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-white">
              <span className="w-7 h-7 rounded-lg bg-violet-500/12 border border-violet-400/30 flex items-center justify-center">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              </span>
              <span>Colab AI Compute</span>
            </span>
            {onOpenAiSection && (
              <button
                type="button"
                onClick={onOpenAiSection}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg dc-docs-panel hover:border-[#f06a6a]/45 text-[11px] font-mono font-semibold text-zinc-200 transition"
              >
                <span>Manage AI</span>
                <ArrowRight className="w-3 h-3 text-[#f06a6a]" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl dc-docs-panel">
            <div className="min-w-0">
              <p className="dc-docs-heading text-2xl font-bold font-mono text-white">
                {!healthLoaded
                  ? '—'
                  : colab?.compute_units !== null && colab?.compute_units !== undefined
                  ? `${colab.compute_units} CU`
                  : colabConnected
                  ? 'Connected'
                  : 'Not Linked'}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                {colab?.active_email || (colabConnected ? 'Active Google profile' : 'Link Google Colab in AI Compute')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
              {colab?.gpu_preference && (
                <span className="px-2 py-1 rounded-lg bg-violet-500/14 border border-violet-400/30 text-violet-300 font-semibold">
                  GPU: {colab.gpu_preference}
                </span>
              )}
              {(colab?.active_jobs || 0) > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-[#f06a6a]/15 border border-[#f06a6a]/35 text-[#f06a6a] font-bold">
                  {colab?.active_jobs} running
                </span>
              )}
              {(colab?.interrupted_jobs || 0) > 0 && (
                <span className="px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-300 font-bold">
                  {colab?.interrupted_jobs} interrupted
                </span>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
