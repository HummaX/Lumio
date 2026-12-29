import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RechartsTooltip } from 'recharts';
import { CloudOff, Database, FolderSearch, Loader2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { Theme } from '../../hooks/useTheme';
import { StorageBreakdown } from '../../types';
import { formatBytes } from '../../utils/format';

interface StoragePolicyState {
  enabled: boolean;
  threshold_pct: number;
  target_pct: number;
  used_pct: number;
  eligible_count: number;
  eligible_bytes: number;
  last_evicted_at?: string;
  last_evicted_count?: number;
  last_freed_bytes?: number;
}

interface AdminStorageCardProps {
  theme?: Theme;
  storage: StorageBreakdown | null;
  onRefreshStorage: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

const SLICE_COLORS = ['#e05252', '#0d9488', '#d97706'];

export const AdminStorageCard: React.FC<AdminStorageCardProps> = ({
  theme = 'dark',
  storage,
  onRefreshStorage,
  onRefreshAll,
  onNotify,
  onRequestConfirm,
}) => {
  const isLight = theme === 'light';
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [policy, setPolicy] = useState<StoragePolicyState | null>(null);

  const loadPolicy = useCallback(async () => {
    try {
      const res = await api.getStoragePolicy();
      setPolicy(res);
    } catch {
      // silent during hot reload
    }
  }, []);

  useEffect(() => {
    loadPolicy();
  }, [loadPolicy, storage?.video_count, storage?.videos_bytes]);

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const chartData = useMemo(() => {
    const videos = Number(storage?.videos_bytes || 0);
    const meta = Number(storage?.metadata_bytes || 0);
    const db = Number(storage?.db_bytes || 0);
    if (videos + meta + db <= 0) {
      return [{ name: 'Empty', value: 1, bytes: 0, color: 'rgba(255,255,255,0.1)' }];
    }
    return [
      { name: 'Media Files', value: Math.max(videos, 1), bytes: videos, color: SLICE_COLORS[0] },
      { name: 'Artwork & Subs', value: Math.max(meta, 1), bytes: meta, color: SLICE_COLORS[1] },
      { name: 'Database', value: Math.max(db, 1), bytes: db, color: SLICE_COLORS[2] },
    ];
  }, [storage?.videos_bytes, storage?.metadata_bytes, storage?.db_bytes]);

  const totalIndexedBytes =
    Number(storage?.videos_bytes || 0) +
    Number(storage?.metadata_bytes || 0) +
    Number(storage?.db_bytes || 0);

  return (
    <section className="dc-docs-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#2dd4bf]/12 border border-[#2dd4bf]/30 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4 text-[#2dd4bf]" />
            </div>
            <div>
              <h2 className="dc-docs-heading text-sm font-bold text-white">Storage &amp; Maintenance</h2>
              <p className="text-[11px] font-mono text-zinc-400">
                {Number(storage?.video_count || 0)} indexed media files
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshStorage}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/20 transition"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Sync</span>
          </button>
        </div>

        {/* Interactive Recharts Storage Donut + Legend */}
        <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] items-center gap-4">
          <div className="h-[132px] w-[132px] mx-auto relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={44}
                  outerRadius={60}
                  paddingAngle={3}
                  stroke="none"
                >
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Pie>
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: isLight ? '#ffffff' : '#12151c',
                    color: isLight ? '#0f172a' : '#f3f4f6',
                    border: isLight ? '1px solid #cbd5e1' : '1px solid rgba(255,255,255,0.14)',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  itemStyle={{ color: isLight ? '#0f172a' : '#f3f4f6' }}
                  formatter={(_val: unknown, _name: unknown, props: { payload?: { bytes?: number; name?: string } }) => [
                    formatBytes(props?.payload?.bytes || 0),
                    props?.payload?.name || '',
                  ]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-[9.5px] font-mono uppercase text-zinc-500">Total</span>
              <span className="text-xs font-mono font-bold text-white">
                {formatBytes(totalIndexedBytes)}
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs font-mono">
            {[
              { label: 'Media Files', bytes: storage?.videos_bytes, color: SLICE_COLORS[0] },
              { label: 'Artwork & Subtitles', bytes: storage?.metadata_bytes, color: SLICE_COLORS[1] },
              { label: 'Database', bytes: storage?.db_bytes, color: SLICE_COLORS[2] },
            ].map((row) => (
              <div
                key={row.label}
                className="px-3 py-2 rounded-xl dc-docs-panel flex items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-2 text-zinc-300">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: row.color }}
                  />
                  <span>{row.label}</span>
                </span>
                <span className="font-bold text-white">{formatBytes(row.bytes)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 85% Auto-Evict Disk Guard */}
        <div className="p-3.5 rounded-xl dc-docs-panel space-y-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${policy?.enabled ? 'text-emerald-400' : 'text-zinc-500'}`}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-semibold text-white">
                    {policy?.threshold_pct ?? 85}% Auto-Evict Guard
                  </span>
                  {typeof policy?.used_pct === 'number' && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                        policy.used_pct >= (policy.threshold_pct ?? 85)
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-400/35'
                          : 'bg-white/[0.06] text-zinc-300'
                      }`}
                    >
                      {policy.used_pct.toFixed(0)}% used
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug mt-0.5">
                  Auto-converts oldest non-Vault Google Drive copies to Cloud-Only when disk &gt;{' '}
                  {policy?.threshold_pct ?? 85}%. Vault &amp; unbacked files stay untouched.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(policy?.enabled)}
              disabled={Boolean(busyAction)}
              onClick={() =>
                runBusy('toggle_evict', async () => {
                  try {
                    const nextEnabled = !policy?.enabled;
                    const updated = await api.updateStoragePolicy({ enabled: nextEnabled });
                    setPolicy(updated);
                    onNotify(
                      nextEnabled
                        ? `Auto-evict guard enabled (>${updated.threshold_pct}% disk)`
                        : 'Auto-evict guard disabled',
                      'success'
                    );
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Failed to update disk guard', 'error');
                  }
                })
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${
                policy?.enabled
                  ? 'bg-emerald-500/80 border-emerald-300/60'
                  : 'bg-white/10 border-white/15'
              } disabled:opacity-50`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                  policy?.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[10.5px] font-mono">
            <span className="text-zinc-400 truncate">
              {policy
                ? `${policy.eligible_count} Drive-backed local (${formatBytes(policy.eligible_bytes)})`
                : 'Checking Drive-backed copies...'}
            </span>
            <button
              type="button"
              disabled={Boolean(busyAction) || !policy || policy.eligible_count <= 0}
              onClick={() =>
                runBusy('evict_now', async () => {
                  const ok = await onRequestConfirm({
                    title: 'Evict Drive-Backed Local Copies',
                    message: `Convert ${policy?.eligible_count ?? 0} non-Vault Google Drive-backed video(s) (${formatBytes(policy?.eligible_bytes)}) back to Cloud-Only to free local SSD space? Vault and unbacked files are never touched.`,
                    confirmLabel: 'Free Space Now',
                  });
                  if (!ok) return;
                  try {
                    const res = await api.runStorageEvictNow();
                    onNotify(
                      res.evicted_count > 0
                        ? `Converted ${res.evicted_count} title(s) to Cloud-Only (${formatBytes(res.freed_bytes)} freed)`
                        : 'No eligible Drive-backed local files to evict',
                      'success'
                    );
                    await Promise.all([onRefreshAll(), loadPolicy()]);
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Eviction failed', 'error');
                  }
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/14 hover:bg-amber-500/22 text-amber-300 border border-amber-400/30 transition disabled:opacity-40 shrink-0"
            >
              {busyAction === 'evict_now' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <CloudOff className="w-3 h-3" />
              )}
              <span>Evict Now</span>
            </button>
          </div>
        </div>
      </div>

      {/* Maintenance Actions */}
      <div className="pt-3 border-t border-white/[0.08] grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() =>
            runBusy('scan', async () => {
              try {
                const res = await api.scanLocal();
                onNotify(`Scan complete (${res.added ?? res.added_count ?? 0} new)`, 'success');
                await onRefreshAll();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Local scan failed', 'error');
              }
            })
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-[#2dd4bf]/12 hover:bg-[#2dd4bf]/20 text-[#2dd4bf] border border-[#2dd4bf]/30 transition disabled:opacity-50"
        >
          {busyAction === 'scan' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderSearch className="w-3.5 h-3.5" />}
          <span>{busyAction === 'scan' ? 'Scanning...' : 'Scan Storage'}</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() =>
            runBusy('dedupe', async () => {
              try {
                const res = await api.deduplicateMedia(false);
                onNotify(
                  res.removed_count > 0
                    ? `Removed ${res.removed_count} duplicate item(s)`
                    : 'No duplicate items found',
                  'success'
                );
                await onRefreshAll();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Deduplication failed', 'error');
              }
            })
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold dc-docs-panel hover:border-white/25 text-zinc-200 transition disabled:opacity-50"
        >
          {busyAction === 'dedupe' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          <span>{busyAction === 'dedupe' ? 'Working...' : 'Deduplicate'}</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() =>
            runBusy('cache', async () => {
              const ok = await onRequestConfirm({
                title: 'Clear Cloud Cache',
                message: 'Clear locally cached Google Drive files? Catalog records and progress remain intact.',
                confirmLabel: 'Clear Cache',
              });
              if (!ok) return;
              try {
                const res = await api.clearCloudCache();
                onNotify(`Cleared ${res.cleared_count} cached files (${formatBytes(res.freed_bytes)} freed)`, 'success');
                await onRefreshAll();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Clear cache failed', 'error');
              }
            })
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold dc-docs-panel hover:border-white/25 text-zinc-200 transition disabled:opacity-50"
        >
          {busyAction === 'cache' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          <span>{busyAction === 'cache' ? 'Clearing...' : 'Clear Cache'}</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() =>
            runBusy('purge', async () => {
              const ok = await onRequestConfirm({
                title: 'Clear Cloud Catalog',
                message: 'Remove all cloud-only Google Drive catalog entries from the library? All local downloaded videos on disk stay safe.',
                confirmLabel: 'Clear Cloud Catalog',
              });
              if (!ok) return;
              try {
                const res = await api.purgeDisconnectedCloudVideos(true);
                onNotify(`Removed ${res.removed_count} cloud-only catalog entries`, 'success');
                await onRefreshAll();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Clear cloud catalog failed', 'error');
              }
            })
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 transition disabled:opacity-50"
        >
          {busyAction === 'purge' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          <span>{busyAction === 'purge' ? 'Purging...' : 'Purge Cloud Index'}</span>
        </button>
      </div>
    </section>
  );
};
