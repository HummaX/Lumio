import React, { useEffect, useMemo, useState } from 'react';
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
    <section className="dc-bento-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-white/10">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500/25 via-sky-500/20 to-indigo-500/20 border border-cyan-400/35 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-cyan-400" />
          </span>
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <span className={counts.active > 0 ? 'dc-flame' : ''}>🚀</span>
            <span>Active Transfers (All Users)</span>
          </h2>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-mono font-bold border ${
              counts.active > 0
                ? 'bg-gradient-to-r from-cyan-500/20 to-sky-500/20 border-cyan-400/45 text-cyan-100'
                : 'bg-white/[0.06] border-white/10 text-zinc-400'
            }`}
          >
            {counts.active} active
          </span>
        </div>
        <button
          type="button"
          disabled={clearing || counts.finished === 0}
          onClick={handleClearFinished}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-neutral-200 border border-white/10 transition disabled:opacity-40 disabled:pointer-events-none"
        >
          {clearing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
          <span>{clearing ? 'Clearing...' : `Clear Finished (${counts.finished})`}</span>
        </button>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0d0f12] border border-white/10">
          {(
            [
              { id: 'all', label: 'All', count: counts.all, activeCls: 'bg-white/15 text-white border-white/25' },
              { id: 'active', label: 'Active', count: counts.active, activeCls: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' },
              { id: 'done', label: 'Success', count: counts.done, activeCls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' },
              { id: 'failed', label: 'Failed', count: counts.failed, activeCls: 'bg-rose-500/20 text-rose-200 border-rose-400/40' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setFilter(opt.id);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                filter === opt.id ? opt.activeCls : 'border-transparent text-zinc-400 hover:text-white'
              }`}
            >
              <span>{opt.label}</span>
              <span className="px-1.5 rounded-md bg-black/30 text-[10px] font-mono">{opt.count}</span>
            </button>
          ))}
        </div>
        <span className="text-[11px] font-mono text-zinc-500">Max {PAGE_SIZE} per page</span>
      </div>

      {pageItems.length === 0 ? (
        <p className="text-xs text-neutral-400 font-mono py-2">
          {filter === 'all' ? 'No active or recent server transfers.' : `No ${filter} transfers right now.`}
        </p>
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
                className={`p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2 ${
                  isTorrent ? (seedsCount > 0 ? 'dc-torrent-row-ok' : 'dc-torrent-row-dead') : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-white truncate">{formatDisplayTitle(t.title || id)}</span>
                    {t.is_hidden && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-mono font-bold text-violet-200 shrink-0">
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
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-200 font-semibold">
                        @{t.owner_username}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md border font-semibold ${
                        st === 'LOCAL_READY' || st === 'READY'
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : FAILED_SET.has(st)
                          ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                          : st === 'QUEUED'
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                          : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
                      }`}
                    >
                      {st === 'LOCAL_READY' || st === 'READY' ? 'DONE' : st}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-neutral-300 truncate">{t.stage || t.status}</p>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isActive
                        ? 'bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 dc-progress-flow'
                        : FAILED_SET.has(st)
                        ? 'bg-rose-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-400">
                  <span>{t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-white">{[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}</span>
                    <button
                      type="button"
                      disabled={cancellingId === id}
                      onClick={() => handleCancelOrDismiss(id)}
                      className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-rose-500/20 border border-white/10 text-zinc-300 hover:text-rose-200 transition disabled:opacity-40"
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
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10 text-xs">
          <span className="text-[11px] font-mono text-zinc-400">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
            {filtered.length} transfers
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-2.5 py-1.5 rounded-lg bg-[#0d0f12] border border-white/10 text-[11px] font-mono text-zinc-200">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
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
