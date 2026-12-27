import React, { useEffect, useMemo, useRef } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Cloud,
  Film,
  Folder,
  Heart,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { PlaylistItem, VideoItem } from '../types';
import { extractSeasonEpisode, groupSeriesFromVideos, inferSeriesName, SeriesGroup } from '../utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './PlatformBadge';
import { MediaCard } from './MediaCard';

export type FilterType = 'all' | 'LOCAL_READY' | 'favorites';
export type SortType = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';
export type ViewMode = 'grid' | 'list' | 'folders';

interface MediaLibraryProps {
  videos: VideoItem[];
  allLoadedVideos: VideoItem[];
  loading: boolean;
  isAdmin: boolean;
  canDrive?: boolean;
  canUploads?: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: FilterType;
  onFilterChange: (f: FilterType) => void;
  sortBy: SortType;
  onSortChange: (s: SortType) => void;
  viewMode: ViewMode;
  onViewModeChange: (v: ViewMode) => void;
  currentFolder: string;
  onSelectFolder: (folder: string) => void;
  playlists: PlaylistItem[];
  activePlaylistId: string | null;
  onTogglePlaylist: (id: string) => void;
  onDeletePlaylist: (id: string) => void;
  onOpenNewPlaylist: () => void;
  bulkMode: boolean;
  onToggleBulkMode: () => void;
  selectedIds: Set<string>;
  onToggleSelectId: (videoId: string) => void;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onLoadMore?: () => void;
  onPlay: (video: VideoItem) => void;
  onSelectSeries?: (series: SeriesGroup) => void;
  onInspect?: (video: VideoItem) => void;
  onToggleFlag: (videoId: string, field: 'is_favorite', val: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
  onResetFilters: () => void;
  onOpenDrive: () => void;
  onOpenUpload?: () => void;
}

const FILTER_PILLS: Array<{ value: FilterType; label: string; Icon: typeof Sparkles; color: string }> = [
  { value: 'all', label: 'All', Icon: Sparkles, color: 'text-sky-400' },
  { value: 'LOCAL_READY', label: 'Ready', Icon: CheckCircle2, color: 'text-emerald-400' },
  { value: 'favorites', label: 'Favorites', Icon: Heart, color: 'text-rose-400' },
];

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
  videos,
  allLoadedVideos,
  loading,
  isAdmin,
  canDrive = true,
  canUploads = true,
  searchQuery,
  onSearchChange,
  statusFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  currentFolder,
  onSelectFolder,
  playlists,
  activePlaylistId,
  onTogglePlaylist,
  onDeletePlaylist,
  onOpenNewPlaylist,
  bulkMode,
  onToggleBulkMode,
  selectedIds,
  onToggleSelectId,
  hasNextPage = false,
  isFetchingNextPage = false,
  onLoadMore,
  onPlay,
  onSelectSeries,
  onInspect,
  onToggleFlag,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
  onResetFilters,
  onOpenDrive,
  onOpenUpload,
}) => {
  const isFiltered = Boolean(searchQuery || statusFilter !== 'all' || activePlaylistId || currentFolder);
  const folderParts = currentFolder ? currentFolder.split('/').filter(Boolean) : [];
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasNextPage || !onLoadMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) {
          onLoadMore();
        }
      },
      { rootMargin: '280px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  // Group TV series episodes when browsing Grid view without active bulk/search
  const displayEntries = useMemo(() => {
    const seenIds = new Set<string>();
    const uniqueVideos = videos.filter((v) => {
      if (!v.video_id || seenIds.has(v.video_id)) return false;
      seenIds.add(v.video_id);
      return true;
    });

    const shouldGroup = viewMode === 'grid' && !bulkMode && !searchQuery.trim();
    if (!shouldGroup) {
      return uniqueVideos.map((v) => ({ kind: 'video' as const, video: v }));
    }

    const seriesGroups = groupSeriesFromVideos(uniqueVideos);
    const seriesByKey = new Map<string, SeriesGroup>();
    seriesGroups.forEach((g) => seriesByKey.set(g.key.toLowerCase(), g));

    const emittedSeries = new Set<string>();
    const entries: Array<
      | { kind: 'video'; video: VideoItem }
      | { kind: 'series'; key: string; name: string; episodes: VideoItem[]; group: SeriesGroup }
    > = [];

    uniqueVideos.forEach((v) => {
      const sName = inferSeriesName(v);
      const key = sName.toLowerCase();
      const group = sName ? seriesByKey.get(key) : undefined;
      if (group && (group.episodes.length >= 2 || v.season_number != null || extractSeasonEpisode(v).ep > 0)) {
        if (!emittedSeries.has(key)) {
          emittedSeries.add(key);
          entries.push({ kind: 'series', key, name: group.name, episodes: group.episodes, group });
        }
      } else {
        entries.push({ kind: 'video', video: v });
      }
    });
    return entries;
  }, [videos, viewMode, bulkMode, searchQuery]);

  // Folder summary groups for local catalog folders view
  const folderGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; path: string; name: string; count: number; poster?: string | null }
    >();
    allLoadedVideos.forEach((v) => {
      const rawFp = (v.folder_path || '').trim();
      const fp = rawFp || 'Root Library';
      const pathValue = rawFp || '__ROOT__';
      const existing = map.get(fp);
      if (!existing) {
        map.set(fp, {
          key: fp,
          path: pathValue,
          name: fp,
          count: 1,
          poster: v.poster_url,
        });
      } else {
        existing.count += 1;
        if (!existing.poster && v.poster_url) existing.poster = v.poster_url;
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allLoadedVideos]);

  return (
    <section className="space-y-4">
      {/* Unified Studio Command Toolbar (single cohesive surface) */}
      <div className="dc-bento-card rounded-3xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: Title, count & active folder breadcrumb */}
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-amber-400/15 border border-amber-300/30 flex items-center justify-center shrink-0">
              <Clapperboard className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg sm:text-xl font-extrabold text-white tracking-tight leading-none">
                  Catalog
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono text-zinc-300">
                  {videos.length}
                </span>
              </div>
              {currentFolder && (
                <div className="flex items-center gap-1 text-[11px] text-zinc-400 font-mono mt-1">
                  <button
                    type="button"
                    onClick={() => onSelectFolder('')}
                    className="hover:text-white underline"
                  >
                    All
                  </button>
                  {currentFolder === '__ROOT__' ? (
                    <>
                      <span>/</span>
                      <span className="text-white">Root Library</span>
                    </>
                  ) : (
                    folderParts.map((part, idx) => {
                      const target = folderParts.slice(0, idx + 1).join('/');
                      return (
                        <React.Fragment key={target}>
                          <span>/</span>
                          <button type="button" onClick={() => onSelectFolder(target)} className="hover:text-white">
                            {part}
                          </button>
                        </React.Fragment>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Inline Search + Sort + View Mode + Select + Playlist */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial sm:w-56 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-sky-400/80 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Filter collection..."
                className="w-full h-9 sm:h-8 pl-9 pr-8 rounded-xl bg-[#0d0f11] border border-white/10 text-sm sm:text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/35"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Sort media"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortType)}
              className="h-9 sm:h-8 px-2.5 rounded-xl bg-white/5 border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-white/35"
            >
              <option value="newest" className="bg-[#121416] text-white">Newest</option>
              <option value="oldest" className="bg-[#121416] text-white">Oldest</option>
              <option value="title" className="bg-[#121416] text-white">Name A–Z</option>
              <option value="title_desc" className="bg-[#121416] text-white">Name Z–A</option>
              <option value="largest" className="bg-[#121416] text-white">Largest</option>
              <option value="smallest" className="bg-[#121416] text-white">Smallest</option>
            </select>

            <div className="inline-flex items-center p-0.5 rounded-xl bg-white/5 border border-white/10 h-9 sm:h-8">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => onViewModeChange('grid')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'grid' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => onViewModeChange('list')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'list' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Folder view"
                aria-pressed={viewMode === 'folders'}
                onClick={() => onViewModeChange('folders')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'folders' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Folder className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              aria-pressed={bulkMode}
              onClick={onToggleBulkMode}
              className={`h-9 sm:h-8 px-3 rounded-xl text-xs font-medium border transition ${
                bulkMode
                  ? 'btn-accent font-semibold'
                  : 'bg-white/5 hover:bg-white/10 text-zinc-300 border-white/10'
              }`}
            >
              Select
            </button>

            <button
              type="button"
              onClick={onOpenNewPlaylist}
              className="inline-flex items-center gap-1 h-9 sm:h-8 px-3 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Playlist</span>
            </button>
          </div>
        </div>

        {/* Integrated Filter Pills + Saved Playlists */}
        <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 w-full sm:w-auto bg-[#0d0f11]/80 p-1 rounded-xl border border-white/[0.06]">
            {FILTER_PILLS.map((pill) => {
              const active = statusFilter === pill.value;
              const PillIcon = pill.Icon;
              return (
                <button
                  key={pill.value}
                  type="button"
                  onClick={() => onFilterChange(pill.value)}
                  className={`group whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-center transition ${
                    active
                      ? 'btn-cinema font-semibold shadow-sm'
                      : 'font-medium text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <PillIcon className={`w-3.5 h-3.5 dc-icon-pop ${active ? 'text-[#090a0c]' : pill.color}`} />
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>

          {playlists.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {playlists.map((pl) => {
                const active = activePlaylistId === pl.playlist_id;
                return (
                  <span
                    key={pl.playlist_id}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs border transition ${
                      active
                        ? 'btn-accent font-semibold border-transparent'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    <button type="button" onClick={() => onTogglePlaylist(pl.playlist_id)}>
                      {pl.name} ({(pl.video_ids || []).length})
                    </button>
                    <button
                      type="button"
                      title="Delete playlist"
                      aria-label={`Delete playlist ${pl.name}`}
                      onClick={() => onDeletePlaylist(pl.playlist_id)}
                      className="opacity-70 hover:opacity-100"
                    >
                      &times;
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Skeleton Loader */}
      {loading && allLoadedVideos.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="aspect-[2/3] rounded-2xl dc-skeleton" />
              <div className="h-3.5 w-3/4 rounded-md dc-skeleton" />
              <div className="h-2.5 w-1/2 rounded-md dc-skeleton" />
            </div>
          ))}
        </div>
      ) : viewMode === 'folders' && !currentFolder ? (
        folderGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-3">
            <Film className="w-8 h-8 mx-auto text-zinc-500" />
            <p className="text-sm font-semibold text-white">No folders yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {folderGroups.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  onSelectFolder(f.path);
                  onViewModeChange('grid');
                }}
                className="cinema-card text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 overflow-hidden transition group"
              >
                <div className="aspect-video bg-neutral-900 relative flex items-center justify-center">
                  {f.poster ? (
                    <img
                      src={f.poster}
                      alt={f.name}
                      className="w-full h-full object-cover opacity-70 group-hover:opacity-90 transition"
                    />
                  ) : (
                    <Folder className="w-10 h-10 text-accent" />
                  )}
                  <span className="dc-poster-overlay-pill absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono text-white">
                    {f.count} {f.count === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="p-3 flex items-center gap-2">
                  <Folder className="w-4 h-4 text-accent shrink-0" />
                  <span className="text-sm font-semibold text-white truncate">{f.name}</span>
                </div>
              </button>
            ))}
          </div>
        )
      ) : videos.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-accent">
            <Film className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-white">
              {isFiltered
                ? searchQuery
                  ? `No results for "${searchQuery}"`
                  : 'No media matches the active filter'
                : 'Your collection is empty'}
            </h3>
            <p className="text-xs text-zinc-400">
              {isFiltered
                ? 'Try clearing your search or switching back to All.'
                : 'Upload videos, queue titles from Explore, or browse your connected Google Drive.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {isFiltered && (
              <button
                type="button"
                onClick={onResetFilters}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
              >
                Clear Filters
              </button>
            )}
            {canUploads && onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="btn-cinema inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Media</span>
              </button>
            )}
            {canDrive && (
              <button
                type="button"
                onClick={onOpenDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition"
              >
                <Cloud className="w-3.5 h-3.5 text-sky-400" />
                <span>Open Google Drive</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className={
            viewMode === 'list'
              ? 'flex flex-col gap-2.5'
              : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5'
          }
        >
          {displayEntries.map((entry, idx) =>
            entry.kind === 'series' ? (
              <article
                key={`series-${entry.key}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelectSeries?.(entry.group)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSeries?.(entry.group);
                  }
                }}
                className="cinema-card dc-card-enter group flex flex-col cursor-pointer select-none"
              >
                <div className="relative aspect-[2/3] w-full rounded-2xl bg-neutral-900 overflow-hidden border border-white/10 group-hover:border-white/30 shadow-lg flex items-center justify-center">
                  {entry.episodes.find((ep) => ep.poster_url)?.poster_url ? (
                    <img
                      src={entry.episodes.find((ep) => ep.poster_url)?.poster_url || ''}
                      alt={entry.name}
                      loading="lazy"
                      decoding="async"
                      className="card-poster w-full h-full object-cover"
                    />
                  ) : (
                    <Tv className="w-9 h-9 text-neutral-600" />
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
                  <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md bg-black/80 text-white border-white/25">
                    <Tv className="w-3 h-3" />
                    <span>SERIES</span>
                  </span>
                  {(() => {
                    const seriesNet =
                      entry.episodes.find((ep) => ep.network)?.network ||
                      inferNetworkFromTitle(entry.episodes[0]?.title || entry.name);
                    return seriesNet ? (
                      <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                        <PlatformBadge network={seriesNet} size="sm" />
                      </div>
                    ) : null;
                  })()}
                  <span className="dc-poster-overlay-pill absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-white border border-white/20">
                    {new Set(entry.episodes.map((ep) => extractSeasonEpisode(ep).season)).size}S · {entry.episodes.length} Ep
                  </span>
                </div>
                <div className="pt-2 px-0.5 space-y-0.5 min-w-0">
                  <h3 className="text-xs sm:text-sm font-semibold text-white truncate">{entry.name}</h3>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {[
                      entry.episodes[0]?.release_year ? String(entry.episodes[0].release_year) : '',
                      entry.episodes[0]?.imdb_rating ? `★ ${entry.episodes[0].imdb_rating}` : '',
                      entry.episodes.length === 1 ? '1 episode' : `${entry.episodes.length} episodes`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </article>
            ) : (
              <MediaCard
                key={entry.video.video_id}
                video={entry.video}
                index={idx}
                isAdmin={isAdmin}
                viewMode={viewMode === 'list' ? 'list' : 'grid'}
                bulkMode={bulkMode}
                selected={selectedIds.has(entry.video.video_id)}
                onToggleSelect={onToggleSelectId}
                onPlay={onPlay}
                onInspect={onInspect}
                onToggleFlag={onToggleFlag}
                onDownloadDevice={onDownloadDevice}
                onDownloadLocal={onDownloadLocal}
                onUploadToDrive={onUploadToDrive}
                onDelete={onDelete}
              />
            )
          )}
        </div>
      )}

      {/* Infinite Scroll Sentinel + Fallback */}
      {hasNextPage && (
        <div ref={loadMoreRef} className="pt-4 flex justify-center">
          <button
            type="button"
            disabled={isFetchingNextPage}
            onClick={onLoadMore}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 transition disabled:opacity-50"
          >
            {isFetchingNextPage ? 'Loading more...' : 'Load More Videos'}
          </button>
        </div>
      )}
    </section>
  );
};
