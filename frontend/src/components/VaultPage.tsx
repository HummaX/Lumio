import React, { Suspense, lazy, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Captions,
  Check,
  CheckSquare,
  Cloud,
  CloudUpload,
  Film,
  Globe,
  Grid2x2,
  HardDrive,
  LayoutGrid,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { ToastMessage, VideoItem } from '../types';
import { formatBytes, formatDisplayTitle } from '../utils/format';
import { ConnectedTransfersDrawer, VaultTransfersButton } from '../contexts/TransfersContext';
import { MediaCard } from './MediaCard';
import { SortType } from './MediaLibrary';
import { ConfirmModal, ToastContainer } from './Dialogs';
import type { VaultViewMode } from './VaultViews';

const MediaDetailModal = lazy(() =>
  import('./MediaDetailModal').then((m) => ({ default: m.MediaDetailModal }))
);
const GenerateSubtitlesModal = lazy(() =>
  import('./GenerateSubtitlesModal').then((m) => ({ default: m.GenerateSubtitlesModal }))
);
const VaultReelsView = lazy(() =>
  import('./VaultViews').then((m) => ({ default: m.VaultReelsView }))
);
const VaultSplitWallView = lazy(() =>
  import('./VaultViews').then((m) => ({ default: m.VaultSplitWallView }))
);
const VideoPlayerModal = lazy(() =>
  import('./VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal }))
);

export interface VaultStatsSummary {
  total: number;
  totalBytes: number;
  subtitled: number;
  onDrive: number;
  favorites: number;
}

export interface VaultPageProps {
  canVault: boolean;
  canDrive: boolean;
  isAdmin: boolean;
  vaultStats: VaultStatsSummary;
  filteredVideos: VideoItem[];
  allVideos: VideoItem[];
  allMainVideos: VideoItem[];
  loadingLibrary: boolean;
  mediaError: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  vaultSearch: string;
  debouncedVaultSearch: string;
  vaultFilter: 'all' | 'subtitled' | 'drive' | 'favorites';
  vaultViewMode: VaultViewMode;
  sortBy: SortType;
  vaultSelectMode: boolean;
  vaultSelectedIds: Set<string>;
  activePlayerVideo: VideoItem | null;
  activeResumeSeconds: number;
  syncedInspectedVideo: VideoItem | null;
  vaultSubtitleVideo: VideoItem | null;
  confirmState: { isOpen: boolean; title: string; message: string; confirmLabel?: string };
  toasts: ToastMessage[];
  setVaultSearch: (v: string) => void;
  setDebouncedVaultSearch: (v: string) => void;
  setVaultFilter: (f: 'all' | 'subtitled' | 'drive' | 'favorites') => void;
  setVaultViewMode: (m: VaultViewMode) => void;
  setSortBy: (s: SortType) => void;
  setVaultSelectMode: (v: boolean) => void;
  setVaultSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  toggleVaultSelectId: (videoId: string) => void;
  setInspectedVideo: (v: VideoItem | null) => void;
  setVaultSubtitleVideo: (v: VideoItem | null) => void;
  onClosePlayer: () => void;
  onRefreshVault: () => void;
  onRefetchMedia: () => void;
  onFetchNextPage: () => void;
  onLoadLibrary: () => Promise<void>;
  onOpenTransfers: () => void;
  onRefreshTransfers: () => void;
  onNavigateHome: () => void;
  onPlay: (video: VideoItem, resumeSec?: number) => void;
  onToggleFlag: (videoId: string, flag: 'is_favorite', val: boolean) => void;
  onToggleVaultVisibility: (videoId: string, hideInVault: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDeleteVideo: (videoId: string, title: string) => void;
  requestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
  resolveConfirm: (val: boolean) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
}

export const VaultPage: React.FC<VaultPageProps> = ({
  canVault,
  canDrive,
  isAdmin,
  vaultStats,
  filteredVideos,
  allVideos,
  allMainVideos,
  loadingLibrary,
  mediaError,
  hasNextPage,
  isFetchingNextPage,
  vaultSearch,
  debouncedVaultSearch,
  vaultFilter,
  vaultViewMode,
  sortBy,
  vaultSelectMode,
  vaultSelectedIds,
  activePlayerVideo,
  activeResumeSeconds,
  syncedInspectedVideo,
  vaultSubtitleVideo,
  confirmState,
  toasts,
  setVaultSearch,
  setDebouncedVaultSearch,
  setVaultFilter,
  setVaultViewMode,
  setSortBy,
  setVaultSelectMode,
  setVaultSelectedIds,
  toggleVaultSelectId,
  setInspectedVideo,
  setVaultSubtitleVideo,
  onClosePlayer,
  onRefreshVault,
  onRefetchMedia,
  onFetchNextPage,
  onLoadLibrary,
  onOpenTransfers,
  onRefreshTransfers,
  onNavigateHome,
  onPlay,
  onToggleFlag,
  onToggleVaultVisibility,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDeleteVideo,
  requestConfirm,
  resolveConfirm,
  showToast,
  dismissToast,
}) => {
  const [dedupingVault, setDedupingVault] = useState(false);
  const [vaultBulkBusy, setVaultBulkBusy] = useState<string | null>(null);

  if (!canVault) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white/[0.04] border border-white/10 p-6 text-center space-y-3">
          <h2 className="text-base font-bold text-white">Private Vault Restricted</h2>
          <p className="text-xs text-neutral-400">
            Your account role does not have access to the Private Vault. Ask an admin to enable it.
          </p>
          <button
            type="button"
            onClick={onNavigateHome}
            className="btn-accent px-4 py-2 rounded-xl text-xs font-bold"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 dc-topbar border-b border-violet-400/20">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500/25 via-indigo-500/20 to-fuchsia-500/20 border border-violet-400/40 shadow-[0_0_24px_-6px_rgba(139,92,246,0.55)] flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-violet-200" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white truncate">
                  Velvet Vault
                </h1>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-violet-500/15 border border-violet-400/35 text-violet-200">
                  Private
                </span>
              </div>
              <p className="text-[11px] font-mono text-zinc-400 truncate">
                {filteredVideos.length === vaultStats.total
                  ? `${vaultStats.total} ${vaultStats.total === 1 ? 'clip' : 'clips'} · ${formatBytes(vaultStats.totalBytes)}`
                  : `Showing ${filteredVideos.length} of ${vaultStats.total} clips`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              aria-label="Refresh vault"
              onClick={onRefreshVault}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <VaultTransfersButton />
            <button
              type="button"
              onClick={onNavigateHome}
              className="btn-accent inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exit Vault</span>
              <span className="sm:hidden">Exit</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Obsidian Prism Vault Command Center */}
        <section className="dc-vault-command rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="dc-vault-stat rounded-xl px-3 py-2.5 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-violet-500/18 border border-violet-400/30 flex items-center justify-center shrink-0">
                <Film className="w-4 h-4 text-violet-300" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Clips</p>
                <p className="font-mono text-sm font-bold text-white leading-tight">{vaultStats.total}</p>
              </div>
            </div>
            <div className="dc-vault-stat rounded-xl px-3 py-2.5 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-sky-500/18 border border-sky-400/30 flex items-center justify-center shrink-0">
                <HardDrive className="w-4 h-4 text-sky-300" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Storage</p>
                <p className="font-mono text-sm font-bold text-white leading-tight truncate">
                  {formatBytes(vaultStats.totalBytes)}
                </p>
              </div>
            </div>
            <div className="dc-vault-stat rounded-xl px-3 py-2.5 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-fuchsia-500/18 border border-fuchsia-400/30 flex items-center justify-center shrink-0">
                <Captions className="w-4 h-4 text-fuchsia-300" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Subtitled</p>
                <p className="font-mono text-sm font-bold text-white leading-tight">
                  {vaultStats.subtitled}
                  <span className="text-[10px] font-normal text-zinc-400"> / {vaultStats.total}</span>
                </p>
              </div>
            </div>
            <div className="dc-vault-stat rounded-xl px-3 py-2.5 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/18 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Drive Backup</p>
                <p className="font-mono text-sm font-bold text-white leading-tight">{vaultStats.onDrive}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-4 h-4 text-violet-300/75 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={vaultSearch}
                onChange={(e) => setVaultSearch(e.target.value)}
                placeholder="Search private vault..."
                className="dc-surface w-full pl-10 pr-9 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-sm text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-violet-400/60 transition"
              />
              {vaultSearch && (
                <button
                  type="button"
                  aria-label="Clear vault search"
                  onClick={() => {
                    setVaultSearch('');
                    setDebouncedVaultSearch('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-white/[0.04] border border-white/10 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setVaultViewMode('grid')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'grid'
                      ? 'bg-violet-500/30 border border-violet-400/40 text-white shadow-sm'
                      : 'border border-transparent text-neutral-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVaultViewMode('reels')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'reels'
                      ? 'bg-violet-500/30 border border-violet-400/40 text-white shadow-sm'
                      : 'border border-transparent text-neutral-400 hover:text-white'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Reels</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVaultViewMode('wall')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                    vaultViewMode === 'wall'
                      ? 'bg-violet-500/30 border border-violet-400/40 text-white shadow-sm'
                      : 'border border-transparent text-neutral-400 hover:text-white'
                  }`}
                >
                  <Grid2x2 className="w-3.5 h-3.5" />
                  <span>2×2 Wall</span>
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-neutral-300">
                <ArrowUpDown className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                <select
                  aria-label="Sort vault videos"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortType)}
                  className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                >
                  <option value="newest" className="bg-[#121416] text-white">Newest</option>
                  <option value="oldest" className="bg-[#121416] text-white">Oldest</option>
                  <option value="title" className="bg-[#121416] text-white">Name A–Z</option>
                  <option value="title_desc" className="bg-[#121416] text-white">Name Z–A</option>
                  <option value="largest" className="bg-[#121416] text-white">Largest</option>
                  <option value="smallest" className="bg-[#121416] text-white">Smallest</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => {
                  if (vaultSelectMode) {
                    setVaultSelectMode(false);
                    setVaultSelectedIds(new Set());
                  } else {
                    if (vaultViewMode !== 'grid') setVaultViewMode('grid');
                    setVaultSelectMode(true);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                  vaultSelectMode
                    ? 'bg-violet-500/25 border-violet-400/50 text-violet-100 shadow-[0_0_16px_-6px_rgba(139,92,246,0.6)]'
                    : 'bg-white/[0.05] hover:bg-white/10 border-white/10 text-neutral-200'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5 text-violet-400" />
                <span>{vaultSelectMode ? 'Done' : 'Select'}</span>
              </button>

              <button
                type="button"
                disabled={dedupingVault}
                onClick={async () => {
                  setDedupingVault(true);
                  try {
                    const res = await api.deduplicateMedia(true);
                    showToast(
                      res.removed_count > 0
                        ? `Removed ${res.removed_count} duplicate ${res.removed_count === 1 ? 'copy' : 'copies'}`
                        : 'No duplicates found',
                      res.removed_count > 0 ? 'success' : 'info'
                    );
                    if (res.removed_count > 0) onLoadLibrary();
                  } catch (err: unknown) {
                    showToast(err instanceof Error ? err.message : 'Deduplication failed', 'error');
                  } finally {
                    setDedupingVault(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition disabled:opacity-50"
              >
                {dedupingVault ? (
                  <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                )}
                <span>{dedupingVault ? 'Deduplicating...' : 'Dedupe'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.07]">
            {(
              [
                { id: 'all', label: 'All Clips', count: vaultStats.total },
                { id: 'subtitled', label: 'Subtitled (CC)', count: vaultStats.subtitled },
                { id: 'drive', label: 'On Google Drive', count: vaultStats.onDrive },
                { id: 'favorites', label: 'Favorites', count: vaultStats.favorites },
              ] as const
            ).map((pill) => {
              const active = vaultFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setVaultFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition ${
                    active
                      ? 'bg-violet-500/25 border-violet-400/50 text-violet-100'
                      : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded-full ${
                      active ? 'bg-violet-400/25 text-violet-100' : 'bg-white/[0.07] text-zinc-400'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {vaultSelectMode && filteredVideos.length > 0 && (
          <div className="dc-surface fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-40 px-3.5 py-2 rounded-full bg-[#111318]/95 backdrop-blur-2xl border border-violet-400/45 shadow-[0_22px_54px_rgba(0,0,0,0.72),0_0_28px_-10px_rgba(139,92,246,0.5)] flex items-center gap-2 max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar text-xs">
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (vaultSelectedIds.size === filteredVideos.length) {
                    setVaultSelectedIds(new Set());
                  } else {
                    setVaultSelectedIds(new Set(filteredVideos.map((v) => v.video_id)));
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-violet-500/22 hover:bg-violet-500/32 border border-violet-400/45 text-violet-100 font-semibold transition shrink-0"
              >
                {vaultSelectedIds.size === filteredVideos.length
                  ? 'Deselect All'
                  : `Select All (${filteredVideos.length})`}
              </button>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 font-mono text-violet-200 font-bold shrink-0">
                <span>{vaultSelectedIds.size}</span>
                <span className="text-[10px] font-normal text-zinc-400">selected</span>
              </span>
            </div>

            <div className="h-4 w-px bg-white/15 shrink-0" />

            <div className="flex items-center gap-1.5 shrink-0">
              {(() => {
                const selTargets = filteredVideos.filter((v) => vaultSelectedIds.has(v.video_id));
                const allHaveSubs = selTargets.length > 0 && selTargets.every((v) => Boolean(v.has_subtitles));
                const someHaveSubs = selTargets.some((v) => Boolean(v.has_subtitles));
                const missingCount = selTargets.filter((v) => !v.has_subtitles).length;
                const runBulkSubtitles = async (forceAll: boolean) => {
                  const targets = forceAll ? selTargets : selTargets.filter((v) => !v.has_subtitles);
                  if (targets.length === 0) return;
                  setVaultBulkBusy('subtitles');
                  let queued = 0;
                  let skipped = 0;
                  let failed = 0;
                  for (const item of targets) {
                    try {
                      const res = await api.generateSubtitles({
                        source_type: 'vault',
                        source_id: item.video_id,
                        title: formatDisplayTitle(item.title),
                        language: 'en',
                        task: 'transcribe',
                        engine: 'auto',
                        force: forceAll,
                      });
                      if (res.already_exists && !forceAll) skipped += 1;
                      else queued += 1;
                    } catch {
                      failed += 1;
                    }
                  }
                  setVaultBulkBusy(null);
                  setVaultSelectedIds(new Set());
                  setVaultSelectMode(false);
                  if (queued > 0) onRefreshTransfers();
                  const parts = [];
                  if (queued > 0) parts.push(forceAll ? `Regenerating ${queued} subtitle(s)` : `Queued ${queued} for subtitles`);
                  if (skipped > 0) parts.push(`${skipped} already done`);
                  if (failed > 0) parts.push(`${failed} failed`);
                  showToast(parts.join(' · ') || 'Nothing queued', queued > 0 ? 'success' : 'info');
                };
                return (
                  <>
                    <button
                      type="button"
                      disabled={vaultSelectedIds.size === 0 || Boolean(vaultBulkBusy)}
                      onClick={() => runBulkSubtitles(allHaveSubs)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-violet-500/22 hover:bg-violet-500/32 border border-violet-400/45 text-violet-100 font-semibold transition disabled:opacity-45"
                    >
                      {vaultBulkBusy === 'subtitles' ? (
                        <Loader2 className="w-3.5 h-3.5 text-violet-300 animate-spin" />
                      ) : (
                        <Captions className="w-3.5 h-3.5 text-violet-300" />
                      )}
                      <span>
                        {vaultBulkBusy === 'subtitles'
                          ? 'Queueing...'
                          : allHaveSubs
                          ? 'Regenerate'
                          : someHaveSubs
                          ? `Subtitles (${missingCount} new)`
                          : 'Subtitles'}
                      </span>
                    </button>
                    {someHaveSubs && !allHaveSubs && (
                      <button
                        type="button"
                        disabled={vaultSelectedIds.size === 0 || Boolean(vaultBulkBusy)}
                        onClick={() => runBulkSubtitles(true)}
                        title="Force regenerate subtitles for all selected clips"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-fuchsia-500/18 hover:bg-fuchsia-500/28 border border-fuchsia-400/40 text-fuchsia-100 font-semibold transition disabled:opacity-45"
                      >
                        <RefreshCw className="w-3 h-3 text-fuchsia-300" />
                        <span>Redo All</span>
                      </button>
                    )}
                  </>
                );
              })()}

              {canDrive && (
                <button
                  type="button"
                  disabled={vaultSelectedIds.size === 0 || Boolean(vaultBulkBusy)}
                  onClick={async () => {
                    const targets = filteredVideos.filter((v) => vaultSelectedIds.has(v.video_id));
                    if (targets.length === 0) return;
                    setVaultBulkBusy('drive');
                    let started = 0;
                    let alreadyLive = 0;
                    let failed = 0;
                    for (const item of targets) {
                      try {
                        const res = await api.uploadToDrive(item.video_id);
                        if (res?.already_on_drive) alreadyLive += 1;
                        else started += 1;
                      } catch {
                        failed += 1;
                      }
                    }
                    setVaultBulkBusy(null);
                    setVaultSelectedIds(new Set());
                    setVaultSelectMode(false);
                    await onLoadLibrary();
                    if (started > 0) {
                      onOpenTransfers();
                      onRefreshTransfers();
                    }
                    const parts = [];
                    if (started > 0) parts.push(`Uploading ${started} to Drive`);
                    if (alreadyLive > 0) parts.push(`${alreadyLive} already live on Drive`);
                    if (failed > 0) parts.push(`${failed} failed`);
                    showToast(
                      parts.join(' · ') || 'Could not start Google Drive upload',
                      started > 0 ? 'success' : alreadyLive > 0 ? 'info' : 'error'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-500/18 hover:bg-sky-500/28 border border-sky-400/35 text-sky-100 font-semibold transition disabled:opacity-45"
                >
                  {vaultBulkBusy === 'drive' ? (
                    <Loader2 className="w-3.5 h-3.5 text-sky-300 animate-spin" />
                  ) : (
                    <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
                  )}
                  <span>{vaultBulkBusy === 'drive' ? 'Checking...' : 'To Drive'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={vaultSelectedIds.size === 0 || Boolean(vaultBulkBusy)}
                onClick={async () => {
                  const ids = filteredVideos
                    .filter((v) => vaultSelectedIds.has(v.video_id))
                    .map((v) => v.video_id);
                  if (ids.length === 0) return;
                  let moved = 0;
                  for (const id of ids) {
                    try {
                      await api.setMediaFlags(id, { is_hidden: false });
                      moved += 1;
                    } catch {}
                  }
                  setVaultBulkBusy(null);
                  setVaultSelectedIds(new Set());
                  setVaultSelectMode(false);
                  await onLoadLibrary();
                  showToast(`Allowed ${moved} video(s) on Main Web`, 'success');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 font-semibold transition disabled:opacity-45"
              >
                <Globe className="w-3.5 h-3.5 text-emerald-300" />
                <span>Main Web</span>
              </button>

              <button
                type="button"
                disabled={vaultSelectedIds.size === 0 || Boolean(vaultBulkBusy)}
                onClick={async () => {
                  const ids = filteredVideos
                    .filter((v) => vaultSelectedIds.has(v.video_id))
                    .map((v) => v.video_id);
                  if (ids.length === 0) return;
                  const ok = await requestConfirm({
                    title: 'Delete Selected Vault Videos',
                    message: `Permanently delete ${ids.length} selected video(s) from Private Vault?`,
                    confirmLabel: 'Delete All',
                  });
                  if (!ok) return;
                  setVaultBulkBusy('delete');
                  try {
                    await api.bulkAction('delete', ids);
                    showToast(`Deleted ${ids.length} vault video(s)`, 'success');
                    setVaultSelectedIds(new Set());
                    setVaultSelectMode(false);
                    await onLoadLibrary();
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Bulk delete failed', 'error');
                  } finally {
                    setVaultBulkBusy(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 font-semibold transition disabled:opacity-45"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        )}

        {loadingLibrary && filteredVideos.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] rounded-2xl dc-skeleton border border-white/10" />
            ))}
          </div>
        ) : mediaError && filteredVideos.length === 0 ? (
          <div className="rounded-2xl border border-rose-500/25 bg-rose-500/5 p-10 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-center">
              <Lock className="w-5 h-5 text-rose-300" />
            </div>
            <p className="text-sm font-bold text-white">Failed to load Private Vault</p>
            <p className="text-xs text-zinc-400">Check your server connection and try again.</p>
            <button
              type="button"
              onClick={onRefetchMedia}
              className="btn-accent inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : filteredVideos.length === 0 ? (
          <div className="dc-vault-command rounded-2xl p-12 text-center space-y-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/35 shadow-[0_0_24px_-6px_rgba(139,92,246,0.5)] flex items-center justify-center">
              <Lock className="w-6 h-6 text-violet-300" />
            </div>
            {debouncedVaultSearch || vaultFilter !== 'all' ? (
              <>
                <p className="font-display text-base font-bold text-white">
                  {debouncedVaultSearch
                    ? `No private clips match “${debouncedVaultSearch}”`
                    : 'No clips match this filter'}
                </p>
                <p className="text-xs text-neutral-400">
                  Clear your search or switch back to All Clips to view your full vault.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setVaultSearch('');
                    setDebouncedVaultSearch('');
                    setVaultFilter('all');
                  }}
                  className="btn-accent px-4 py-2 rounded-full text-xs font-bold"
                >
                  Reset Filters
                </button>
              </>
            ) : (
              <>
                <p className="font-display text-base font-bold text-white">Your Velvet Vault is empty</p>
                <p className="text-xs text-neutral-400 max-w-md mx-auto">
                  Videos saved privately from the mobile browser or moved from your library appear here and stay completely hidden from the main screen.
                </p>
              </>
            )}
          </div>
        ) : vaultViewMode === 'reels' ? (
          <Suspense fallback={<div className="py-12 text-center text-xs text-zinc-400">Loading reels...</div>}>
            <VaultReelsView
              videos={filteredVideos}
              suspended={Boolean(activePlayerVideo)}
              onPlay={(item) => onPlay(item)}
              onOpenSubtitles={(item) => setVaultSubtitleVideo(item)}
              onDownloadDevice={onDownloadDevice}
              onDelete={onDeleteVideo}
            />
          </Suspense>
        ) : vaultViewMode === 'wall' ? (
          <Suspense fallback={<div className="py-12 text-center text-xs text-zinc-400">Loading wall...</div>}>
            <VaultSplitWallView
              videos={filteredVideos}
              suspended={Boolean(activePlayerVideo)}
              onPlay={(item) => onPlay(item)}
            />
          </Suspense>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {filteredVideos.map((v, idx) => (
              <div
                key={v.video_id}
                className={`dc-vault-card-frame rounded-2xl p-1.5 flex flex-col gap-1.5 transition-all duration-200 ${
                  vaultSelectedIds.has(v.video_id)
                    ? 'ring-2 ring-violet-400/80 border-violet-400/60'
                    : ''
                }`}
              >
                <MediaCard
                  video={v}
                  isAdmin={isAdmin}
                  viewMode="grid"
                  bulkMode={vaultSelectMode}
                  selected={vaultSelectedIds.has(v.video_id)}
                  index={idx}
                  onToggleSelect={toggleVaultSelectId}
                  onPlay={(item) => {
                    if (vaultSelectMode) toggleVaultSelectId(item.video_id);
                    else onPlay(item);
                  }}
                  onInspect={(item) => setInspectedVideo(item)}
                  onToggleFlag={onToggleFlag}
                  onDownloadDevice={onDownloadDevice}
                  onDownloadLocal={onDownloadLocal}
                  onUploadToDrive={onUploadToDrive}
                  onDelete={onDeleteVideo}
                />
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                  {canDrive && v.source !== 'GDRIVE' ? (
                    <button
                      type="button"
                      onClick={() => onUploadToDrive(v.video_id, formatDisplayTitle(v.title))}
                      title="Back up to Google Drive"
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg hover:bg-sky-500/20 text-[11px] font-semibold text-sky-300 transition"
                    >
                      <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Drive</span>
                    </button>
                  ) : canDrive && v.source === 'GDRIVE' ? (
                    <button
                      type="button"
                      onClick={() => onUploadToDrive(v.video_id, formatDisplayTitle(v.title))}
                      title="Backed up on Google Drive — click to verify live or re-upload if deleted"
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-emerald-500/12 hover:bg-sky-500/20 text-[11px] font-semibold text-emerald-300 hover:text-sky-200 transition"
                    >
                      <Check className="w-3 h-3 shrink-0" />
                      <span className="truncate">Synced</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setVaultSubtitleVideo(v)}
                    title={v.has_subtitles ? 'Manage / Regenerate Subtitles' : 'Generate AI Subtitles'}
                    aria-label="Generate Subtitles"
                    className={`p-1.5 rounded-lg transition shrink-0 ${
                      v.has_subtitles
                        ? 'bg-violet-500/25 hover:bg-violet-500/35 text-violet-200'
                        : 'hover:bg-violet-500/20 text-zinc-300 hover:text-violet-200'
                    }`}
                  >
                    <Captions className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleVaultVisibility(v.video_id, false)}
                    title="Move to Main Library"
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg hover:bg-emerald-500/18 text-[11px] font-semibold text-emerald-300 transition truncate"
                  >
                    <Globe className="w-3 h-3 shrink-0" />
                    <span className="truncate">Main</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteVideo(v.video_id, formatDisplayTitle(v.title))}
                    title="Delete from Vault"
                    aria-label="Delete from Vault"
                    className="p-1.5 rounded-lg hover:bg-rose-500/22 text-rose-300 transition shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {hasNextPage && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={onFetchNextPage}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition disabled:opacity-50"
            >
              {isFetchingNextPage ? 'Loading more...' : 'Load More'}
            </button>
          </div>
        )}
      </main>

      <ConnectedTransfersDrawer
        compactBottom
        onPlayVideo={(vid) => {
          const match = allVideos.find((v) => v.video_id === vid) || allMainVideos.find((v) => v.video_id === vid);
          onPlay(match || ({ video_id: vid, title: '', status: 'LOCAL_READY', is_hidden: true } as VideoItem));
        }}
      />

      {activePlayerVideo && (
        <Suspense fallback={null}>
          <VideoPlayerModal
            key={activePlayerVideo.video_id}
            video={activePlayerVideo}
            resumeSeconds={activeResumeSeconds}
            onClose={onClosePlayer}
            onDownloadDevice={onDownloadDevice}
            onDownloadLocal={onDownloadLocal}
            onNotify={showToast}
          />
        </Suspense>
      )}

      {syncedInspectedVideo && (
        <Suspense fallback={null}>
          <MediaDetailModal
            video={syncedInspectedVideo}
            allVideos={allMainVideos}
            isAdmin={isAdmin}
            canVault={canVault}
            onClose={() => setInspectedVideo(null)}
            onPlay={(v, sec) => onPlay(v, sec)}
            onSelectVideo={(v) => setInspectedVideo(v)}
            onNotify={showToast}
            onToggleFavorite={(id, val) => onToggleFlag(id, 'is_favorite', val)}
            onToggleVaultVisibility={onToggleVaultVisibility}
            onDownloadDevice={onDownloadDevice}
            onDownloadLocal={onDownloadLocal}
            onUploadToDrive={onUploadToDrive}
            onDelete={onDeleteVideo}
          />
        </Suspense>
      )}

      {vaultSubtitleVideo && (
        <Suspense fallback={null}>
          <GenerateSubtitlesModal
            isOpen={Boolean(vaultSubtitleVideo)}
            sourceType="vault"
            sourceId={vaultSubtitleVideo.video_id}
            title={formatDisplayTitle(vaultSubtitleVideo.title)}
            onClose={() => setVaultSubtitleVideo(null)}
            onTrackReady={() => onLoadLibrary()}
            onNotify={showToast}
          />
        </Suspense>
      )}

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
