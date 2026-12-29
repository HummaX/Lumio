import React, { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Activity, ChevronLeft, ChevronRight, Loader2, Lock, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useTransfersActions } from '../../contexts/TransfersContext';
import { TransferItem } from '../../types';
import { formatBytes, formatDisplayTitle, formatEta } from '../../utils/format';

interface AdminTransfersSectionProps {
  transfers: TransferItem[];
  onRefresh: () => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const PAGE_SIZE = 10;
const ACTIVE_SET = new Set(['DOWNLOADING', 'PROCESSING', 'PAUSED', 'UPLOADING', 'QUEUED']);
const FAILED_SET = new Set(['FAILED', 'CANCELLED', 'STOPPED']);

export const AdminTransfersSection: React.FC<AdminTransfersSectionProps> = ({
  transfers,
  onRefresh,
  onNotify,
}) => {
  const { refreshTransfers } = useTransfersActions();
  const [filter, setFilter] = useState<'all' | 'active' | 'done' | 'failed'>('all');
  const [page, setPage] = useState<number>(1);
  const [clearing, setClearing] = useState<boolean>(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Strictly exclude Colab GPU jobs (handled exclusively in AI Compute)
  const cleanTransfers = useMemo(
    () => transfers.filter((t) => t.source !== 'SUBTITLE_AI'),
    [transfers]
  );

  const counts = useMemo(() => {
    let active = 0;
    let done = 0;
    let failed = 0;
    for (const t of cleanTransfers) {
      const st = String(t.status || '').toUpperCase();
      if (ACTIVE_SET.has(st)) active += 1;
      else if (FAILED_SET.has(st)) failed += 1;
      else done += 1;
    }
    return { all: cleanTransfers.length, active, done, failed, finished: done + failed };
  }, [cleanTransfers]);

  const filtered = useMemo(() => {
    return cleanTransfers.filter((t) => {
      const st = String(t.status || '').toUpperCase();
      if (filter === 'active') return ACTIVE_SET.has(st);
      if (filter === 'done') return !ACTIVE_SET.has(st) && !FAILED_SET.has(st);
      if (filter === 'failed') return FAILED_SET.has(st);
      return true;
    });
  }, [cleanTransfers, filter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const handleClearFinished = async () => {
    setClearing(true);
    try {
      await api.clearFinishedTransfers(true);
      refreshTransfers();
      onRefresh();
      onNotify?.('Cleared finished & failed transfers', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to clear finished transfers', 'error');
    } finally {
      setClearing(false);
    }
  };

  const handleCancelOrDismiss = async (vid: string) => {
    if (!vid) return;
    setCancellingId(vid);
    try {
      await api.cancelTransfer(vid);
      refreshTransfers();
      onRefresh();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to remove transfer', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <section className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-sky-500/12 border border-sky-400/30 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-sky-400" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="dc-docs-heading text-sm font-bold text-white">
                Active Transfers (All Users)
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono font-bold border ${
                  counts.active > 0
                    ? 'bg-[#f06a6a]/15 border-[#f06a6a]/35 text-[#f06a6a]'
                    : 'dc-docs-panel text-zinc-400'
                }`}
              >
                {counts.active} active
              </span>
            </div>
            <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
              Downloads, Google Drive transfers &amp; server imports
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={clearing || counts.finished === 0}
          onClick={handleClearFinished}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition disabled:opacity-40 disabled:pointer-events-none"
        >
          {clearing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
          <span>{clearing ? 'Clearing...' : `Clear Finished (${counts.finished})`}</span>
        </button>
      </div>

      {/* Radix Tabs Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs.Root
          value={filter}
          onValueChange={(v) => {
            setFilter(v as 'all' | 'active' | 'done' | 'failed');
            setPage(1);
          }}
        >
          <Tabs.List className="inline-flex items-center gap-1 p-1 rounded-xl dc-docs-panel">
            {(
              [
                { id: 'all', label: 'All', count: counts.all },
                { id: 'active', label: 'Active', count: counts.active },
                { id: 'done', label: 'Success', count: counts.done },
                { id: 'failed', label: 'Failed', count: counts.failed },
              ] as const
            ).map((opt) => (
              <Tabs.Trigger
                key={opt.id}
                value={opt.id}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold text-zinc-400 hover:text-white data-[state=active]:bg-[#f06a6a] data-[state=active]:text-white transition"
              >
                <span>{opt.label}</span>
                <span className="text-[10.5px] font-mono opacity-80">{opt.count}</span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
        <span className="text-[11px] font-mono text-zinc-500">Max {PAGE_SIZE} per page</span>
      </div>

      {pageItems.length === 0 ? (
        <div className="rounded-xl dc-docs-panel px-4 py-6 text-center text-xs text-zinc-400 font-mono">
          {filter === 'all' ? 'No active or recent server transfers.' : `No ${filter} transfers right now.`}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {pageItems.map((t) => {
            const id = t.video_id || t.id || '';
            const st = String(t.status || '').toUpperCase();
            const isActive = ACTIVE_SET.has(st);
            const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
            const isTorrent =
              t.source === 'TORRENT' ||
              t.source === 'DISCOVER_VPN' ||
              t.source === 'STREMIO_VPN' ||
              t.seeds !== undefined ||
              t.leechers !== undefined;
            const seedsCount = Math.max(0, Number(t.seeds ?? 0));
            const leechersCount = Math.max(0, Number(t.leechers ?? Math.max(0, Number(t.peers ?? 0) - seedsCount)));
            const speedMb =
              Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : `${pct.toFixed(0)}%`;

            return (
              <div
                key={id}
                className={`p-3.5 rounded-xl dc-docs-panel space-y-2 ${
                  isTorrent ? (seedsCount > 0 ? 'dc-torrent-row-ok' : 'dc-torrent-row-dead') : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-white truncate">
                      {formatDisplayTitle(t.title || id)}
                    </span>
                    {t.is_hidden && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-[9.5px] font-mono font-bold text-violet-300 shrink-0">
                        <Lock className="w-2.5 h-2.5" />
                        <span>VAULT</span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isTorrent && (
                      <>
                        <span
                          title="Seeders"
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold ${
                            seedsCount > 0 ? 'dc-torrent-seed' : 'dc-torrent-leech'
                          }`}
                        >
                          ▲ {seedsCount}
                        </span>
                        <span title="Leechers" className="text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold dc-torrent-leech">
                          ▼ {leechersCount}
                        </span>
                      </>
                    )}
                    {t.owner_username && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-sky-500/12 border border-sky-400/30 text-sky-400 font-semibold">
                        @{t.owner_username}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md border font-semibold ${
                        st === 'LOCAL_READY' || st === 'READY'
                          ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-400'
                          : FAILED_SET.has(st)
                          ? 'bg-rose-500/12 border-rose-400/30 text-rose-400'
                          : st === 'QUEUED'
                          ? 'bg-amber-500/12 border-amber-400/30 text-amber-400'
                          : 'bg-sky-500/12 border-sky-400/30 text-sky-400'
                      }`}
                    >
                      {st === 'LOCAL_READY' || st === 'READY' ? 'DONE' : st}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-zinc-400 truncate">{t.stage || t.status}</p>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isActive
                        ? 'bg-gradient-to-r from-[#f06a6a] to-[#2dd4bf]'
                        : FAILED_SET.has(st)
                        ? 'bg-rose-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-zinc-400">
                  <span>
                    {t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-white">
                      {[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}
                    </span>
                    <button
                      type="button"
                      disabled={cancellingId === id}
                      onClick={() => handleCancelOrDismiss(id)}
                      className="px-2 py-0.5 rounded-md dc-docs-card text-zinc-300 hover:border-rose-400/40 hover:text-rose-400 transition disabled:opacity-40"
                    >
                      {cancellingId === id ? '...' : isActive ? 'Cancel' : 'Dismiss'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Bar */}
      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.08] text-xs">
          <span className="text-[11px] font-mono text-zinc-400">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
            {filtered.length} transfers
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg dc-docs-panel text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-2.5 py-1.5 rounded-lg dc-docs-subpanel text-[11px] font-mono text-zinc-300">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg dc-docs-panel text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
