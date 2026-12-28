import React, { useState } from 'react';
import { Database, FolderSearch, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { StorageBreakdown } from '../../types';
import { formatBytes } from '../../utils/format';

interface AdminStorageCardProps {
  storage: StorageBreakdown | null;
  onRefreshStorage: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminStorageCard: React.FC<AdminStorageCardProps> = ({
  storage,
  onRefreshStorage,
  onRefreshAll,
  onNotify,
  onRequestConfirm,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const runBusy = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };
  const storageTotal = Number(storage?.total_bytes || 0) || 1;
  const videosPct = Math.min(100, (Number(storage?.videos_bytes || 0) / storageTotal) * 100);
  const metaPct = Math.min(100, (Number(storage?.metadata_bytes || 0) / storageTotal) * 100);
  const dbPct = Math.min(100, (Number(storage?.db_bytes || 0) / storageTotal) * 100);

  return (
    <section className="dc-bento-card dc-kpi-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500/20 to-violet-500/20 border border-amber-400/35 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-white">💾 Storage &amp; Maintenance</h2>
              <p className="text-[11px] text-zinc-400">
                {Number(storage?.video_count || 0)} indexed media files
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshStorage}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-mono text-zinc-200 border border-white/10 transition"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Sync</span>
          </button>
        </div>

        <div className="h-3 rounded-full bg-white/[0.08] overflow-hidden flex gap-0.5 p-0.5">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-400 transition-all duration-500" style={{ width: `${videosPct}%` }} />
          <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-all duration-500" style={{ width: `${metaPct}%` }} />
          <div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-300 transition-all duration-500" style={{ width: `${dbPct}%` }} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-mono">
          <div className="p-3 rounded-xl bg-violet-500/[0.07] border border-violet-400/25">
            <p className="text-[10px] uppercase text-violet-300 font-bold">🎬 Media Files</p>
            <p className="font-bold text-white mt-0.5">{formatBytes(storage?.videos_bytes)}</p>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/[0.07] border border-sky-400/25">
            <p className="text-[10px] uppercase text-sky-300 font-bold">🖼️ Artwork &amp; Subs</p>
            <p className="font-bold text-zinc-100 mt-0.5">{formatBytes(storage?.metadata_bytes)}</p>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/[0.07] border border-amber-400/25">
            <p className="text-[10px] uppercase text-amber-300 font-bold">⚡ Database</p>
            <p className="font-bold text-zinc-200 mt-0.5">{formatBytes(storage?.db_bytes)}</p>
          </div>
        </div>
      </div>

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
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/35 transition disabled:opacity-50"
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
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/10 transition disabled:opacity-50"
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
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/10 transition disabled:opacity-50"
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
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 border border-rose-400/25 transition disabled:opacity-50"
        >
          {busyAction === 'purge' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          <span>{busyAction === 'purge' ? 'Purging...' : 'Purge Cloud Index'}</span>
        </button>
      </div>
    </section>
  );
};
