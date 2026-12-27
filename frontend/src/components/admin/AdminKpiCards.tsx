import React from 'react';
import { ArrowRight, Cpu, Database, HardDrive, MemoryStick, Radio, Sparkles } from 'lucide-react';
import { HealthInfo } from '../../types';
import { formatBytes, formatUptime } from '../../utils/format';

interface AdminKpiCardsProps {
  health: HealthInfo | null;
  healthLoaded: boolean;
  onOpenAiSection?: () => void;
}

export const AdminKpiCards: React.FC<AdminKpiCardsProps> = ({
  health,
  healthLoaded,
  onOpenAiSection,
}) => {
  const cpuPct = Number(health?.system?.cpu_percent || 0);
  const ramPct = Number(health?.system?.ram_percent || 0);
  const diskTotal = Number(health?.storage?.total_bytes || 0);
  const diskFree = Number(health?.storage?.free_bytes || 0);
  const diskUsedPct = diskTotal > 0 ? ((diskTotal - diskFree) / diskTotal) * 100 : 0;

  const streamer = health?.streamer;
  const streamerOnline = Boolean(streamer && (streamer.status === 'ok' || streamer.status === 'connected'));
  const colab = health?.colab_ai;
  const colabConnected = Boolean(colab && (colab.connected_accounts || 0) > 0);

  const cpuGrad =
    cpuPct >= 85
      ? 'from-rose-500 via-orange-400 to-rose-500'
      : cpuPct >= 60
      ? 'from-amber-400 via-orange-400 to-amber-400'
      : 'from-violet-400 via-fuchsia-400 to-sky-400';
  const ramGrad =
    ramPct >= 85
      ? 'from-rose-500 via-orange-400 to-rose-500'
      : ramPct >= 65
      ? 'from-amber-400 via-yellow-300 to-amber-400'
      : 'from-cyan-400 via-sky-400 to-indigo-400';
  const diskGrad =
    diskUsedPct >= 88
      ? 'from-rose-500 via-orange-400 to-rose-500'
      : diskUsedPct >= 70
      ? 'from-amber-400 via-orange-300 to-amber-400'
      : 'from-emerald-400 via-teal-300 to-cyan-400';

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-6 h-6 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center">
                <Database className="w-3.5 h-3.5 text-sky-400" />
              </span>
              Service &amp; DB
            </span>
            <span className="px-2 py-0.5 rounded-full bg-sky-500/12 border border-sky-400/30 text-sky-200 font-bold">
              {(health?.db_backend || 'mongo').toUpperCase()}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="dc-sonar-wrap w-3 h-3 shrink-0">
              {health && <span className="dc-sonar-ring bg-emerald-400/75" />}
              <span
                className={`relative w-2.5 h-2.5 rounded-full ${
                  !healthLoaded
                    ? 'bg-zinc-500 animate-pulse'
                    : health
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]'
                    : 'bg-rose-400'
                }`}
              />
            </span>
            <span className="font-display text-2xl font-bold text-white">
              {!healthLoaded ? 'Checking...' : health ? 'Online' : 'Offline'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
            <span>⏱ {healthLoaded ? formatUptime(health?.uptime_seconds) : '—'}</span>
            <span className="text-sky-200 font-semibold">{healthLoaded ? `${Number(health?.media_count || 0)} items` : '—'}</span>
          </div>
        </section>

        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-6 h-6 rounded-lg bg-violet-500/15 border border-violet-400/30 flex items-center justify-center">
                <Cpu className="w-3.5 h-3.5 text-violet-400" />
              </span>
              CPU Usage
            </span>
            {cpuPct >= 75 && <span className="dc-flame text-xs" title="High CPU load">🔥</span>}
          </div>
          <p className="font-display text-2xl font-bold font-mono text-white">
            {healthLoaded ? `${cpuPct.toFixed(1)}%` : '—'}
          </p>
          <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${cpuGrad} dc-progress-flow transition-all duration-500`}
              style={{ width: `${Math.min(100, Math.max(2, cpuPct))}%` }}
            />
          </div>
          <p className="text-[11px] font-mono text-zinc-400 truncate">
            ⚡ Threads: <span className="text-zinc-200">{health?.system?.budget?.cpu_threads ?? health?.system?.budget?.processing_cpu_threads ?? '--'}</span>
          </p>
        </section>

        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-6 h-6 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center">
                <MemoryStick className="w-3.5 h-3.5 text-cyan-400" />
              </span>
              Memory
            </span>
            <span className="text-[10px] text-cyan-300 font-bold">{healthLoaded ? `${ramPct.toFixed(0)}%` : ''}</span>
          </div>
          <p className="font-display text-2xl font-bold font-mono text-white">
            {healthLoaded ? `${health?.system?.ram_used_gb || 0} / ${health?.system?.ram_total_gb || 0} GB` : '—'}
          </p>
          <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${ramGrad} dc-progress-flow transition-all duration-500`}
              style={{ width: `${Math.min(100, Math.max(2, ramPct))}%` }}
            />
          </div>
          <p className="text-[11px] font-mono text-zinc-400 truncate">
            Budget: <span className="text-zinc-200">{health?.system?.budget?.ram_limit_gb ?? health?.system?.budget?.processing_ram_limit_gb ?? '--'} GB</span>
          </p>
        </section>

        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
                <HardDrive className="w-3.5 h-3.5 text-amber-400" />
              </span>
              Storage Free
            </span>
            <span className="text-[10px] text-amber-300 font-bold">{healthLoaded ? `${diskUsedPct.toFixed(0)}% used` : ''}</span>
          </div>
          <p className="font-display text-2xl font-bold font-mono text-white">
            {healthLoaded ? `${formatBytes(diskFree)}` : '—'}
          </p>
          <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${diskGrad} dc-progress-flow transition-all duration-500`}
              style={{ width: `${Math.min(100, Math.max(2, diskUsedPct))}%` }}
            />
          </div>
          <p className="text-[11px] font-mono text-zinc-400 truncate">💾 {health?.storage_path || '--'}</p>
        </section>
      </div>

      {/* Live Go-Streamer & Colab AI Compute Overview Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[10.5px] font-mono uppercase tracking-wider text-zinc-300 font-bold">
              <span className="w-6 h-6 rounded-lg bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
                <Radio className="w-3.5 h-3.5 text-emerald-400" />
              </span>
              <span>⚡ Go Streamer Engine</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                !healthLoaded
                  ? 'bg-white/5 border-white/10 text-zinc-400'
                  : streamerOnline
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-400/35 text-amber-200'
              }`}
            >
              {Number(streamer?.active_streams || 0) > 0 && <span className="dc-flame">🔥</span>}
              <span>{!healthLoaded ? 'Checking' : streamer?.engine || 'go-streamer'}</span>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-[#0d0f12] border border-white/[0.07]">
              <p className="text-[10px] font-mono text-zinc-500">Active Streams</p>
              <p className="font-display text-lg font-bold text-white mt-0.5">
                {healthLoaded ? Number(streamer?.active_streams || 0) : '—'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#0d0f12] border border-white/[0.07]">
              <p className="text-[10px] font-mono text-zinc-500">Direct Serves</p>
              <p className="font-display text-lg font-bold text-sky-300 mt-0.5">
                {healthLoaded ? Number(streamer?.direct_serves || 0) : '—'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#0d0f12] border border-white/[0.07]">
              <p className="text-[10px] font-mono text-zinc-500">Data Served</p>
              <p className="font-display text-lg font-bold text-emerald-300 mt-0.5 truncate">
                {healthLoaded ? formatBytes(Number(streamer?.bytes_served || 0)) : '—'}
              </p>
            </div>
          </div>
        </section>

        <section className="dc-bento-card dc-kpi-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[10.5px] font-mono uppercase tracking-wider text-zinc-300 font-bold">
              <span className="w-6 h-6 rounded-lg bg-violet-500/15 border border-violet-400/35 flex items-center justify-center">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              </span>
              <span>🔥 Colab AI Compute</span>
            </span>
            {onOpenAiSection && (
              <button
                type="button"
                onClick={onOpenAiSection}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-[10px] font-mono font-bold text-violet-200 transition"
              >
                <span>Manage AI</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-display text-2xl font-bold font-mono text-violet-200">
                {!healthLoaded
                  ? '—'
                  : colab?.compute_units !== null && colab?.compute_units !== undefined
                  ? `${colab.compute_units} CU`
                  : colabConnected
                  ? 'Connected'
                  : 'Not Linked'}
              </p>
              <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                {colab?.active_email || (colabConnected ? 'Active account' : 'Link Google Colab in AI Compute')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
              {colab?.gpu_preference && (
                <span className="px-2 py-1 rounded-lg bg-[#0d0f12] border border-white/10 text-zinc-200">
                  ⚡ GPU: {colab.gpu_preference}
                </span>
              )}
              {(colab?.active_jobs || 0) > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-orange-500/25 to-violet-500/25 border border-orange-400/45 text-orange-100 font-bold">
                  <span className="dc-flame">🔥</span>
                  <span>{colab?.active_jobs} running</span>
                </span>
              )}
              {(colab?.interrupted_jobs || 0) > 0 && (
                <span className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold">
                  ⚠️ {colab?.interrupted_jobs} interrupted
                </span>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
