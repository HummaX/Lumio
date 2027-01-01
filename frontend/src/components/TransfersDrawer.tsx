import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  Minus,
  Pause,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { TransferItem } from '../types';
import { formatBytes, formatDisplayTitle, formatEta } from '../utils/format';
import { compileTransferPacks } from '../utils/transferGrouping';

type QueueFilter = 'all' | 'active' | 'done';

interface TransfersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  transfers: TransferItem[];
  localTransfers: TransferItem[];
  isLive: boolean;
  compactBottom?: boolean;
  onClearFinished: () => void;
  onDismissLocal?: (videoId: string) => void;
  onCancelLocal?: (videoId: string) => void;
  onPlayVideo?: (videoId: string) => void;
  onPause: (videoId: string) => void;
  onResume: (videoId: string) => void;
  onCancel: (videoId: string) => void;
  onPauseMany?: (videoIds: string[]) => void;
  onResumeMany?: (videoIds: string[]) => void;
  onCancelMany?: (videoIds: string[]) => void;
}

function sanitizeStageText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\b(?:qbittorrent|stremio|torrentio)\b/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*·\s*(?=$|\))/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const TransfersDrawer: React.FC<TransfersDrawerProps> = ({
  isOpen,
  onClose,
  transfers,
  localTransfers,
  isLive,
  compactBottom = false,
  onClearFinished,
  onDismissLocal,
  onCancelLocal,
  onPlayVideo,
  onPause,
  onResume,
  onCancel,
  onPauseMany,
  onResumeMany,
  onCancelMany,
}) => {
  const [minimized, setMinimized] = useState(false);
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (isOpen) setMinimized(false);
  }, [isOpen]);

  const combined = useMemo(() => [...localTransfers, ...transfers], [localTransfers, transfers]);
  const compiled = useMemo(() => compileTransferPacks(combined), [combined]);

  const counts = useMemo(() => {
    let active = 0;
    let done = 0;
    for (const item of compiled) {
      if (item.status === 'LOCAL_READY' || item.status === 'FAILED' || item.status === 'CANCELLED') {
        done += 1;
      } else {
        active += 1;
      }
    }
    return { all: compiled.length, active, done };
  }, [compiled]);

  const visibleItems = useMemo(() => {
    if (filter === 'active') {
      return compiled.filter((t) => !['LOCAL_READY', 'FAILED', 'CANCELLED'].includes(t.status));
    }
    if (filter === 'done') {
      return compiled.filter((t) => ['LOCAL_READY', 'FAILED', 'CANCELLED'].includes(t.status));
    }
    return compiled;
  }, [compiled, filter]);

  if (!isOpen) return null;

  return (
    <aside
      className={`dc-drawer-spring dc-surface fixed ${
        compactBottom
          ? 'bottom-[calc(1rem+env(safe-area-inset-bottom))]'
          : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-5'
      } inset-x-3 sm:inset-x-auto sm:right-4 z-50 sm:w-96 max-w-full rounded-2xl bg-[#111318]/96 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden flex flex-col`}
    >
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-gradient-to-r from-sky-500/[0.08] via-violet-500/[0.06] to-transparent">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
            <Activity className="w-3.5 h-3.5 text-sky-400" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-white truncate">Transfer Queue</h2>
              {isLive && (
                <span
                  title="Real-time updates active"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[9px] font-mono font-bold text-emerald-300"
                >
                  <span className="dc-sonar-wrap w-2 h-2">
                    <span className="dc-sonar-ring bg-emerald-400/80" />
                    <span className="relative w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  </span>
                  <span>LIVE</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {counts.done > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              title="Clear finished & failed"
              className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-zinc-300 hover:text-white transition"
            >
              Clear ({counts.done})
            </button>
          )}
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? 'Expand transfers window' : 'Minimize transfers window'}
            className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            {minimized ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfers window"
            className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && compiled.length > 0 && (
        <div className="px-3 pt-2.5 pb-1 flex items-center gap-1.5 border-b border-white/5">
          {([
            ['all', `All (${counts.all})`],
            ['active', `Active (${counts.active})`],
            ['done', `Done (${counts.done})`],
          ] as Array<[QueueFilter, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold transition ${
                filter === key
                  ? 'bg-sky-500/20 border border-sky-400/40 text-sky-200'
                  : 'bg-white/[0.04] border border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!minimized && (
        <div className="max-h-80 overflow-y-auto p-3 space-y-2.5">
          {visibleItems.length === 0 ? (
            <div className="py-7 text-center space-y-1">
              <p className="text-xs font-semibold text-zinc-300">
                {compiled.length === 0 ? 'Queue is clear' : `No ${filter} transfers`}
              </p>
              <p className="text-[11px] text-zinc-500">
                {compiled.length === 0
                  ? 'Downloads, uploads, and imports will appear here in real time.'
                  : 'Switch tabs above to see other items.'}
              </p>
            </div>
          ) : (
            visibleItems.map((t) => {
              const id = t.id;
              const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
              const isPaused = t.status === 'PAUSED';
              const isDone = t.status === 'LOCAL_READY';
              const isFailed = t.status === 'FAILED' || t.status === 'CANCELLED';
              const isTorrent = t.isTorrent;
              const isLocalUpload = t.videoIds.some((v) => v.startsWith('local-'));
              const seedsCount = Math.max(0, Number(t.seeds ?? 0));
              const leechersCount = Math.max(
                0,
                Number(t.leechers ?? Math.max(0, Number(t.peers ?? 0) - seedsCount))
              );
              const speedMb =
                Number(t.speed_mbs || 0) > 0
                  ? `${Number(t.speed_mbs).toFixed(2)} MB/s`
                  : Number(t.speed_bytes_sec || 0) > 0
                  ? `${(Number(t.speed_bytes_sec) / (1024 * 1024)).toFixed(2)} MB/s`
                  : '';
              const actionableIds = t.videoIds.filter((vid) => vid && !vid.startsWith('local-'));
              const activeChildIds = t.children
                .filter((c) => ['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED'].includes(c.status))
                .map((c) => c.video_id || c.id || '')
                .filter((vid) => vid && !vid.startsWith('local-'));
              const cancellableChildIds = t.children
                .filter((c) =>
                  isFailed
                    ? ['FAILED', 'CANCELLED'].includes(c.status)
                    : ['QUEUED', 'DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED'].includes(c.status)
                )
                .map((c) => c.video_id || c.id || '')
                .filter((vid) => vid && !vid.startsWith('local-'));
              const isExpanded = Boolean(expandedPacks[id]);
              const playableId = !t.isPack && isDone && actionableIds[0] ? actionableIds[0] : '';

              return (
                <div
                  key={id}
                  className={`p-3 rounded-xl border space-y-2 transition ${
                    isFailed
                      ? 'bg-rose-500/[0.06] border-rose-400/25'
                      : isDone
                      ? 'bg-emerald-500/[0.05] border-emerald-400/25'
                      : 'bg-white/[0.04] border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {formatDisplayTitle(t.title || id)}
                        </p>
                        {t.isHidden && (
                          <span
                            title="Private Vault transfer"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-mono font-bold text-violet-200 shrink-0"
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>VAULT</span>
                          </span>
                        )}
                        {t.isPack && (
                          <button
                            type="button"
                            onClick={() => setExpandedPacks((prev) => ({ ...prev, [id]: !prev[id] }))}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/35 text-[9px] font-mono font-bold text-sky-200 shrink-0"
                          >
                            <span>{t.children.length} eps</span>
                            {isExpanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] font-mono text-zinc-400 truncate mt-0.5">
                        {t.owner_username && t.owner_username !== 'admin' ? `@${t.owner_username} • ` : ''}
                        {sanitizeStageText(t.stage) || t.status}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-bold shrink-0 ${
                        isDone ? 'text-emerald-300' : isFailed ? 'text-rose-300' : 'text-white'
                      }`}
                    >
                      {isDone ? 'Ready' : `${pct.toFixed(0)}%`}
                    </span>
                  </div>

                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isDone
                          ? 'bg-emerald-400'
                          : isFailed
                          ? 'bg-rose-400'
                          : isPaused
                          ? 'bg-amber-400'
                          : 'bg-gradient-to-r from-sky-400 via-violet-400 to-cyan-400 dc-progress-flow'
                      }`}
                      style={{ width: `${isDone ? 100 : pct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono text-zinc-400">
                    <span className="whitespace-nowrap shrink-0">
                      {t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {isTorrent && (
                        <>
                          <span
                            title="Seeders"
                            className={`px-1.5 py-0.5 rounded font-semibold ${
                              seedsCount > 0 ? 'dc-torrent-seed' : 'dc-torrent-leech'
                            }`}
                          >
                            ▲ {seedsCount}
                          </span>
                          <span title="Leechers" className="px-1.5 py-0.5 rounded font-semibold dc-torrent-leech">
                            ▼ {leechersCount}
                          </span>
                        </>
                      )}
                      <span>{[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}</span>
                    </div>
                  </div>

                  {t.isPack && isExpanded && (
                    <div className="pt-1.5 space-y-1 border-t border-white/10">
                      {t.children.map((ep) => {
                        const epId = ep.video_id || ep.id || '';
                        const epPct = Math.round(Math.min(100, Math.max(0, Number(ep.percentage || 0))));
                        return (
                          <div key={epId} className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-300">
                            <span className="truncate">{formatDisplayTitle(ep.title || epId)}</span>
                            <span className="shrink-0 text-zinc-400">
                              {ep.status === 'LOCAL_READY' ? 'Ready' : ep.status === 'FAILED' ? 'Failed' : `${epPct}%`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {t.error && (
                    <p className="text-[10px] text-rose-200 bg-rose-500/12 border border-rose-400/30 rounded-lg px-2 py-1.5 break-words">
                      {t.error}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    {playableId && onPlayVideo && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onPlayVideo(playableId);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-[10px] font-semibold text-emerald-200 transition"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Play Now</span>
                      </button>
                    )}

                    {!isDone && isTorrent && !isFailed && activeChildIds.length > 0 && (
                      isPaused ? (
                        <button
                          type="button"
                          onClick={() =>
                            onResumeMany ? onResumeMany(activeChildIds) : activeChildIds.forEach((vid) => onResume(vid))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white transition"
                        >
                          <Play className="w-2.5 h-2.5" />
                          <span>Resume</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onPauseMany ? onPauseMany(activeChildIds) : activeChildIds.forEach((vid) => onPause(vid))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white transition"
                        >
                          <Pause className="w-2.5 h-2.5" />
                          <span>Pause</span>
                        </button>
                      )
                    )}

                    {!isDone && actionableIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetIds = cancellableChildIds.length > 0 ? cancellableChildIds : actionableIds;
                          if (onCancelMany) onCancelMany(targetIds);
                          else targetIds.forEach((vid) => onCancel(vid));
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-rose-500/20 text-[10px] font-semibold text-zinc-300 hover:text-rose-200 transition"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                        <span>{isFailed ? 'Dismiss' : 'Cancel'}</span>
                      </button>
                    )}

                    {!isDone && isLocalUpload && (
                      isFailed ? (
                        onDismissLocal && (
                          <button
                            type="button"
                            onClick={() => {
                              t.videoIds.filter((v) => v.startsWith('local-')).forEach((vid) => onDismissLocal(vid));
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-[10px] text-zinc-300 transition"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                            <span>Dismiss</span>
                          </button>
                        )
                      ) : (
                        onCancelLocal && (
                          <button
                            type="button"
                            onClick={() => {
                              t.videoIds.filter((v) => v.startsWith('local-')).forEach((vid) => onCancelLocal(vid));
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-rose-500/20 text-[10px] font-semibold text-zinc-300 hover:text-rose-200 transition"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                            <span>Cancel Upload</span>
                          </button>
                        )
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
