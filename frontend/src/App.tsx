import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Clapperboard,
  Clock,
  Film,
  Heart,
  Play,
  Sparkles,
  Tv,
  UploadCloud,
  Zap,
} from 'lucide-react';
import { api } from './api/client';
import {
  CatalogItem,
  ContinueWatchingItem,
  PlaylistItem,
  ToastMessage,
  UserSession,
  VideoItem,
} from './types';
import { Theme, useTheme } from './hooks/useTheme';
import { canAccessFeature } from './utils/permissions';
import { clearSignedMediaUrlCache } from './hooks/useSignedMediaUrls';
import {
  ConnectedTransfersDrawer,
  TransfersProvider,
  useTransfersActions,
} from './contexts/TransfersContext';
import { formatDisplayTitle, isCloudVideo } from './utils/format';
import { AuthGate } from './components/AuthGate';
import { HomeSpotlightHero } from './components/HomeSpotlightHero';
import { Navbar, NavTab } from './components/Navbar';
import { MediaCard } from './components/MediaCard';
import { FilterType, MediaLibrary, SortType, ViewMode } from './components/MediaLibrary';
import { CommandPalette, ConfirmModal, PlaylistModal, ToastContainer } from './components/Dialogs';
import { MobileAppBanner } from './components/MobileAppBanner';
import type { VaultViewMode } from './components/VaultViews';
import {
  buildSmartShelves,
  groupSeriesFromVideos,
  inferSeriesName,
  isPlayableVideo,
} from './utils/libraryGrouping';
import { inferNetworkFromTitle, PlatformBadge } from './components/PlatformBadge';

const MediaDetailModal = lazy(() =>
  import('./components/MediaDetailModal').then((m) => ({ default: m.MediaDetailModal }))
);
const SeriesDetailModal = lazy(() =>
  import('./components/SeriesDetailModal').then((m) => ({ default: m.SeriesDetailModal }))
);
const ActiveDevicesModal = lazy(() =>
  import('./components/ActiveDevicesModal').then((m) => ({ default: m.ActiveDevicesModal }))
);
const VaultPage = lazy(() =>
  import('./components/VaultPage').then((m) => ({ default: m.VaultPage }))
);

const VideoPlayerModal = lazy(() =>
  import('./components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal }))
);
const DriveMediaPlayerModal = lazy(() =>
  import('./components/drive/DriveMediaPlayerModal').then((m) => ({ default: m.DriveMediaPlayerModal }))
);
const DriveWorkspace = lazy(() =>
  import('./components/drive/DriveWorkspace').then((m) => ({ default: m.DriveWorkspace }))
);
const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole }))
);
const DocsPage = lazy(() =>
  import('./components/docs/DocsPage').then((m) => ({ default: m.DocsPage }))
);
const DriveModal = lazy(() =>
  import('./components/DriveModal').then((m) => ({ default: m.DriveModal }))
);
const SourcesModal = lazy(() =>
  import('./components/SourcesModal').then((m) => ({ default: m.SourcesModal }))
);
const DiscoverSection = lazy(() =>
  import('./components/DiscoverSection').then((m) => ({ default: m.DiscoverSection }))
);

function renderShelfIcon(shelfId: string): React.ReactNode {
  if (shelfId === 'continue') {
    return (
      <span className="w-7 h-7 rounded-xl bg-white/10 border border-white/22 flex items-center justify-center shrink-0">
        <Play className="w-3.5 h-3.5 text-sky-400 fill-current" />
      </span>
    );
  }
  if (shelfId === 'recent') {
    return (
      <span className="w-7 h-7 rounded-xl bg-sky-400/15 border border-white/18 flex items-center justify-center shrink-0">
        <Clock className="w-3.5 h-3.5 text-sky-400" />
      </span>
    );
  }
  if (shelfId === 'shows' || shelfId === 'library') {
    return (
      <span className="w-7 h-7 rounded-xl bg-emerald-400/15 border border-orange-400/30 flex items-center justify-center shrink-0">
        <Tv className="w-3.5 h-3.5 text-zinc-100" />
      </span>
    );
  }
  if (shelfId === 'movies') {
    return (
      <span className="w-7 h-7 rounded-xl bg-white/10 border border-white/18 flex items-center justify-center shrink-0">
        <Film className="w-3.5 h-3.5 text-sky-400" />
      </span>
    );
  }
  if (shelfId === 'instant') {
    return (
      <span className="w-7 h-7 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
        <Zap className="w-3.5 h-3.5 text-emerald-300" />
      </span>
    );
  }
  if (shelfId === 'favorites') {
    return (
      <span className="w-7 h-7 rounded-xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
        <Heart className="w-3.5 h-3.5 text-rose-300" />
      </span>
    );
  }
  return (
    <span className="w-7 h-7 rounded-xl bg-white/10 border border-white/18 flex items-center justify-center shrink-0">
      <Sparkles className="w-3.5 h-3.5 text-sky-400" />
    </span>
  );
}

interface AppContentProps {
  theme: Theme;
  setThemeValue: (val: Theme) => void;
  toggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  user: UserSession | null;
  setUser: React.Dispatch<React.SetStateAction<UserSession | null>>;
  routePath: string;
  navigateTo: (nextPath: string) => void;
  isAdminRoute: boolean;
  isVaultRoute: boolean;
  isDriveRoute: boolean;
  isDocsRoute: boolean;
  toasts: ToastMessage[];
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
  loadLibrary: () => Promise<void>;
}

const AppContent: React.FC<AppContentProps> = ({
  theme,
  setThemeValue,
  toggleTheme,
  user,
  setUser,
  routePath,
  navigateTo,
  isAdminRoute,
  isVaultRoute,
  isDriveRoute,
  isDocsRoute,
  toasts,
  showToast,
  dismissToast,
  loadLibrary,
}) => {
  const queryClient = useQueryClient();
  const {
    openTransfers,
    closeIfOpen,
    refreshTransfers,
    resetLocalTransfers,
    uploadFiles,
  } = useTransfersActions();

  // Auth & Boot State
  const [bootChecked, setBootChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [discoverSearch, setDiscoverSearch] = useState('');

  // Library State & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [vaultSearch, setVaultSearch] = useState('');
  const [debouncedVaultSearch, setDebouncedVaultSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterType>('all');
  const [sortBy, setSortBy] = useState<SortType>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [currentFolder, setCurrentFolder] = useState('');

  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!vaultSearch.trim()) {
      setDebouncedVaultSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedVaultSearch(vaultSearch.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [vaultSearch]);

  // Navigation Tabs & Inspected Detail Sheet
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const canDiscover = !user || canAccessFeature(user, 'discover');
  const canVault = !user || canAccessFeature(user, 'vault');
  const canDrive = !user || canAccessFeature(user, 'drive');
  const canUploads = !user || canAccessFeature(user, 'uploads');
  const canDownloads = !user || canAccessFeature(user, 'downloads');
  useEffect(() => {
    if (activeTab === 'discover' && !canDiscover) setActiveTab('home');
  }, [activeTab, canDiscover]);
  const [inspectedVideo, setInspectedVideo] = useState<VideoItem | null>(null);
  const [inspectedSeriesKey, setInspectedSeriesKey] = useState<string | null>(null);
  const [devicesModalOpen, setDevicesModalOpen] = useState(false);
  const [vaultViewMode, setVaultViewMode] = useState<VaultViewMode>('grid');
  const [vaultFilter, setVaultFilter] = useState<'all' | 'subtitled' | 'drive' | 'favorites'>('all');
  const [vaultSubtitleVideo, setVaultSubtitleVideo] = useState<VideoItem | null>(null);
  const [vaultSelectMode, setVaultSelectMode] = useState(false);
  const [vaultSelectedIds, setVaultSelectedIds] = useState<Set<string>>(new Set());
  const forceVerifyDriveRef = useRef(false);
  const [activeDriveResume, setActiveDriveResume] = useState<{
    accountId: string;
    item: {
      id: string;
      name: string;
      mime_type: string;
      is_folder: boolean;
      size: number;
      thumbnail_url?: string | null;
      duration_ms?: number | null;
    };
  } | null>(null);

  const toggleVaultSelectId = useCallback((videoId: string) => {
    setVaultSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }, []);
  const prewarmedRef = useRef<string | null>(null);
  const playSeqRef = useRef(0);
  const userRef = useRef<UserSession | null>(null);
  userRef.current = user;

  // Playlists, Continue Watching, Spotlight
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [catalogMovies, setCatalogMovies] = useState<CatalogItem[]>([]);
  const [externalCatalogTitle, setExternalCatalogTitle] = useState<CatalogItem | null>(null);

  const serverStatusParam = statusFilter === 'LOCAL_READY' ? statusFilter : undefined;
  const activeQuerySearch = isVaultRoute ? debouncedVaultSearch : debouncedSearch;
  const baseMediaQueryKey = ['media', user?.username || '', 'all', '', 'main'] as const;
  const mediaQueryKey = [
    'media',
    user?.username || '',
    isVaultRoute ? 'all' : serverStatusParam || 'all',
    activeQuerySearch,
    isVaultRoute ? 'vault' : 'main',
  ] as const;
  const isSameAsBase = !isVaultRoute && !serverStatusParam && !debouncedSearch;

  type MediaPage = Awaited<ReturnType<typeof api.listMedia>>;

  const {
    data: mediaInfinite,
    isLoading: loadingLibrary,
    isError: mediaError,
    refetch: refetchMedia,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery<MediaPage>({
    queryKey: mediaQueryKey,
    enabled: Boolean(user) && !isAdminRoute && !isDriveRoute && !isDocsRoute,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => {
      const verifyDrive = forceVerifyDriveRef.current;
      forceVerifyDriveRef.current = false;
      return api.listMedia(
        {
          page: Number(pageParam || 1),
          limit: 200,
          status: isVaultRoute ? undefined : serverStatusParam,
          search: activeQuerySearch || undefined,
          only_hidden: isVaultRoute || undefined,
          exclude_source: isVaultRoute ? undefined : 'GDRIVE',
          verify_drive: verifyDrive || undefined,
        },
        signal
      );
    },
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
  });

  const { data: baseMediaInfinite } = useInfiniteQuery<MediaPage>({
    queryKey: baseMediaQueryKey,
    enabled: Boolean(user) && !isAdminRoute && !isVaultRoute && !isDriveRoute && !isDocsRoute && !isSameAsBase,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.listMedia(
        {
          page: Number(pageParam || 1),
          limit: 200,
          exclude_source: 'GDRIVE',
        },
        signal
      ),
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
  });

  const { data: playlists = [] } = useQuery<PlaylistItem[]>({
    queryKey: ['playlists', user?.username || ''],
    enabled: Boolean(user) && !isAdminRoute && !isVaultRoute && !isDocsRoute,
    queryFn: () => api.getPlaylists(),
  });

  const { data: homeCatalogData } = useQuery<{ items: CatalogItem[] }>({
    queryKey: ['catalog-home'],
    enabled: Boolean(user) && canDiscover && !isAdminRoute && !isVaultRoute && !isDocsRoute,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [mRes, sRes] = await Promise.all([
        api.getCatalog({ type: 'movie', limit: 8 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', limit: 8 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]);
      const mixed: CatalogItem[] = [];
      const seen = new Set<string>();
      const mList = mRes.items || [];
      const sList = sRes.items || [];
      const maxLen = Math.max(mList.length, sList.length);
      for (let i = 0; i < maxLen; i++) {
        for (const it of [mList[i], sList[i]]) {
          if (!it) continue;
          const k = `${it.type}:${it.id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          mixed.push(it);
        }
      }
      return { items: mixed };
    },
  });

  const heroCatalogMovies = useMemo(
    () => (catalogMovies.length > 0 ? catalogMovies : homeCatalogData?.items || []),
    [catalogMovies, homeCatalogData]
  );

  const selectCatalogTitle = useCallback((item: CatalogItem) => {
    setExternalCatalogTitle(item);
    setActiveTab('discover');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const allVideos = useMemo(
    () => (mediaInfinite?.pages || []).flatMap((p) => p.items || []),
    [mediaInfinite]
  );
  const allMainVideos = useMemo(() => {
    const src = isSameAsBase ? mediaInfinite : baseMediaInfinite;
    const loaded = (src?.pages || []).flatMap((p) => p.items || []);
    return loaded.length > 0 || isSameAsBase ? loaded : allVideos;
  }, [isSameAsBase, mediaInfinite, baseMediaInfinite, allVideos]);

  const loadPlaylists = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['playlists'] });
  }, [queryClient]);

  const flagMutation = useMutation({
    mutationFn: ({
      videoId,
      field,
      val,
    }: {
      videoId: string;
      field: 'is_favorite';
      val: boolean;
    }) => api.setMediaFlags(videoId, { [field]: val }),
    onMutate: async ({ videoId, field, val }) => {
      const capturedKey = mediaQueryKey;
      const capturedBaseKey = !isSameAsBase && !isVaultRoute ? baseMediaQueryKey : null;
      await queryClient.cancelQueries({ queryKey: capturedKey });
      if (capturedBaseKey) await queryClient.cancelQueries({ queryKey: capturedBaseKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(capturedKey);
      const prevBase = capturedBaseKey
        ? queryClient.getQueryData<InfiniteData<MediaPage>>(capturedBaseKey)
        : undefined;
      const patchPage = (data: InfiniteData<MediaPage>): InfiniteData<MediaPage> => ({
        ...data,
        pages: data.pages.map((pg) => ({
          ...pg,
          items: pg.items.map((v) => (v.video_id === videoId ? { ...v, [field]: val } : v)),
        })),
      });
      if (prev) queryClient.setQueryData<InfiniteData<MediaPage>>(capturedKey, patchPage(prev));
      if (capturedBaseKey && prevBase) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(capturedBaseKey, patchPage(prevBase));
      }
      return { prev, capturedKey, prevBase, capturedBaseKey };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev && ctx?.capturedKey) queryClient.setQueryData(ctx.capturedKey, ctx.prev);
      if (ctx?.prevBase && ctx?.capturedBaseKey) queryClient.setQueryData(ctx.capturedBaseKey, ctx.prevBase);
      showToast(err instanceof Error ? err.message : 'Failed to update', 'error');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (videoId: string) => api.deleteMedia(videoId),
    onMutate: async (videoId) => {
      const capturedKey = mediaQueryKey;
      const capturedBaseKey = !isSameAsBase && !isVaultRoute ? baseMediaQueryKey : null;
      await queryClient.cancelQueries({ queryKey: capturedKey });
      if (capturedBaseKey) await queryClient.cancelQueries({ queryKey: capturedBaseKey });
      const prev = queryClient.getQueryData<InfiniteData<MediaPage>>(capturedKey);
      const prevBase = capturedBaseKey
        ? queryClient.getQueryData<InfiniteData<MediaPage>>(capturedBaseKey)
        : undefined;
      const stripPage = (data: InfiniteData<MediaPage>): InfiniteData<MediaPage> => ({
        ...data,
        pages: data.pages.map((pg) => ({
          ...pg,
          items: pg.items.filter((v) => v.video_id !== videoId),
        })),
      });
      if (prev) queryClient.setQueryData<InfiniteData<MediaPage>>(capturedKey, stripPage(prev));
      if (capturedBaseKey && prevBase) {
        queryClient.setQueryData<InfiniteData<MediaPage>>(capturedBaseKey, stripPage(prevBase));
      }
      return { prev, capturedKey, prevBase, capturedBaseKey };
    },
    onError: (err, _vid, ctx) => {
      if (ctx?.prev && ctx?.capturedKey) queryClient.setQueryData(ctx.capturedKey, ctx.prev);
      if (ctx?.prevBase && ctx?.capturedBaseKey) queryClient.setQueryData(ctx.capturedBaseKey, ctx.prevBase);
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    },
    onSuccess: (_res, videoId) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(videoId);
        return next;
      });
      showToast('Video removed', 'success');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  // Bulk Select
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals & Drawers
  const [isDriveOpen, setIsDriveOpen] = useState(false);
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [sourcesTab, setSourcesTab] = useState<'url' | 'upload'>('url');
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [pendingPlaylistVideoIds, setPendingPlaylistVideoIds] = useState<string[]>([]);
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [activePlayerVideo, setActivePlayerVideo] = useState<VideoItem | null>(null);
  const [activeResumeSeconds, setActiveResumeSeconds] = useState(0);

  // Global Drag & Drop
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  // Custom Confirm Dialog Promise Bridge
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmLabel: string;
  }>({ isOpen: false, title: '', message: '', confirmLabel: 'Confirm' });
  const confirmResolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const requestConfirm = useCallback(
    (opts: { title: string; message: string; confirmLabel?: string }): Promise<boolean> => {
      return new Promise((resolve) => {
        if (confirmResolverRef.current) confirmResolverRef.current(false);
        confirmResolverRef.current = resolve;
        setConfirmState({
          isOpen: true,
          title: opts.title,
          message: opts.message,
          confirmLabel: opts.confirmLabel || 'Confirm',
        });
      });
    },
    []
  );

  const resolveConfirm = (accepted: boolean) => {
    setConfirmState((prev) => ({ ...prev, isOpen: false }));
    if (confirmResolverRef.current) {
      const fn = confirmResolverRef.current;
      confirmResolverRef.current = null;
      fn(accepted);
    }
  };

  const initSession = useCallback(async () => {
    try {
      const res = await api.registerClientSession({
        language: navigator.language || '',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
        platform: navigator.platform || '',
        screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      });
      setContinueWatching(Array.isArray(res.continue_watching) ? res.continue_watching : []);
    } catch {
      // ignore
    }
  }, []);

  const clearClientSessionState = useCallback(
    (expiredMessage?: string) => {
      playSeqRef.current += 1;
      prewarmedRef.current = null;
      dragDepthRef.current = 0;
      setDraggingFiles(false);
      setUser(null);
      if (expiredMessage) setAuthMessage(expiredMessage);
      setDiscoverSearch('');
      setSearchQuery('');
      setDebouncedSearch('');
      setVaultSearch('');
      setDebouncedVaultSearch('');
      setVaultSubtitleVideo(null);
      setVaultFilter('all');
      setVaultSelectMode(false);
      setVaultSelectedIds(new Set());
      setActivePlaylistId(null);
      setStatusFilter('all');
      setCurrentFolder('');
      setActiveTab('home');
      setExternalCatalogTitle(null);
      setContinueWatching([]);
      resetLocalTransfers();
      clearSignedMediaUrlCache();
      setActivePlayerVideo(null);
      setActiveDriveResume(null);
      setInspectedVideo(null);
      setInspectedSeriesKey(null);
      setIsDriveOpen(false);
      setIsSourcesOpen(false);
      setIsPlaylistModalOpen(false);
      setPendingPlaylistVideoIds([]);
      setIsCmdOpen(false);
      setDevicesModalOpen(false);
      setSelectedIds(new Set());
      setBulkMode(false);
      if (typeof window !== 'undefined') {
        const curPath = window.location.pathname;
        if (curPath.startsWith('/v/') || curPath.startsWith('/drive') || curPath.startsWith('/admin')) {
          window.history.replaceState({}, '', '/');
          navigateTo('/');
        }
      }
      queryClient.clear();
    },
    [queryClient, resetLocalTransfers, setUser]
  );

  // Auth Bootstrap
  useEffect(() => {
    let active = true;
    const boot = async () => {
      let required = true;
      let codeReq = false;
      try {
        const st = await api.getAuthStatus();
        codeReq = Boolean(st?.web_code_required);
        required = Boolean(st?.auth_required) || codeReq;
      } catch {
        required = true;
      }
      if (!active) return;
      setAuthRequired(required);

      try {
        const me = await api.getMe(codeReq);
        if (!active) return;
        setUser(me);
      } catch {
        if (!active) return;
        if (!required) {
          setUser({ username: 'admin', role: 'admin', display_name: 'Admin' });
        } else {
          setUser(null);
        }
      } finally {
        if (active) setBootChecked(true);
      }
    };
    boot();

    const onUnauth = () => {
      const hadUser = Boolean(userRef.current);
      clearClientSessionState(hadUser ? 'Your session expired. Please sign in again.' : undefined);
    };
    window.addEventListener('dc-unauthorized', onUnauth);
    return () => {
      active = false;
      window.removeEventListener('dc-unauthorized', onUnauth);
    };
  }, [clearClientSessionState]);

  // Reset open overlays & drag state when navigating routes
  useEffect(() => {
    playSeqRef.current += 1;
    dragDepthRef.current = 0;
    setDraggingFiles(false);
    setIsCmdOpen(false);
    setIsDriveOpen(false);
    setIsSourcesOpen(false);
    setIsPlaylistModalOpen(false);
    setPendingPlaylistVideoIds([]);
    setInspectedVideo(null);
    setInspectedSeriesKey(null);
    setDevicesModalOpen(false);
    setActivePlayerVideo(null);
    setActiveDriveResume(null);
    setVaultSubtitleVideo(null);
    setVaultSelectMode(false);
    setVaultSelectedIds(new Set());
  }, [routePath]);

  // Initial session registration + MongoDB preference hydration once signed in
  useEffect(() => {
    if (!user) return;
    initSession();
    let active = true;
    api.getAppPrefs()
      .then((prefs) => {
        if (!active) return;
        const legacyVm = localStorage.getItem('dc_view_mode');
        const legacyTheme = localStorage.getItem('dc_theme');
        if (!prefs.has_saved && (legacyVm || legacyTheme)) {
          const patch: {
            web_view_mode?: 'grid' | 'list' | 'folders';
            web_theme?: 'dark' | 'light';
          } = {};
          if (legacyVm === 'grid' || legacyVm === 'list' || legacyVm === 'folders') {
            patch.web_view_mode = legacyVm;
            setViewMode(legacyVm);
          }
          if (legacyTheme === 'dark' || legacyTheme === 'light') {
            patch.web_theme = legacyTheme;
            setThemeValue(legacyTheme);
          }
          if (Object.keys(patch).length > 0) {
            api.saveAppPrefs(patch).catch(() => {});
          }
        } else {
          if (prefs.web_view_mode === 'grid' || prefs.web_view_mode === 'list' || prefs.web_view_mode === 'folders') {
            setViewMode(prefs.web_view_mode);
          }
          if (prefs.web_theme === 'dark' || prefs.web_theme === 'light') {
            setThemeValue(prefs.web_theme);
          }
        }
        localStorage.removeItem('dc_view_mode');
        localStorage.removeItem('dc_autoplay_next');
        localStorage.removeItem('dc_theme');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, initSession, setThemeValue]);

  // Global keyboard shortcuts (Ctrl+K, /, Escape priority stack)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = document.activeElement as HTMLElement | null;
      const tag = (target?.tagName || '').toUpperCase();
      const isEditable =
        Boolean(target?.isContentEditable) || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !isAdminRoute &&
        !isVaultRoute &&
        !isDocsRoute &&
        !isDriveRoute &&
        !activePlayerVideo &&
        !activeDriveResume &&
        !confirmState.isOpen &&
        !devicesModalOpen
      ) {
        e.preventDefault();
        setIsCmdOpen((o) => !o);
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isEditable &&
        !isAdminRoute &&
        !isVaultRoute &&
        !isDocsRoute &&
        !isDriveRoute &&
        !activePlayerVideo &&
        !activeDriveResume &&
        !confirmState.isOpen &&
        !devicesModalOpen
      ) {
        e.preventDefault();
        setIsCmdOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        if (activePlayerVideo || confirmState.isOpen) return;
        if (isCmdOpen) setIsCmdOpen(false);
        else if (devicesModalOpen) setDevicesModalOpen(false);
        else if (isPlaylistModalOpen) {
          setIsPlaylistModalOpen(false);
          setPendingPlaylistVideoIds([]);
        } else if (isSourcesOpen) setIsSourcesOpen(false);
        else if (isDriveOpen) setIsDriveOpen(false);
        else if (closeIfOpen()) return;
        else if (inspectedSeriesKey) setInspectedSeriesKey(null);
        else if (inspectedVideo) setInspectedVideo(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isAdminRoute,
    isVaultRoute,
    isDocsRoute,
    isDriveRoute,
    activePlayerVideo,
    activeDriveResume,
    confirmState.isOpen,
    devicesModalOpen,
    isCmdOpen,
    isPlaylistModalOpen,
    isSourcesOpen,
    isDriveOpen,
    closeIfOpen,
    inspectedSeriesKey,
    inspectedVideo,
  ]);

  // Global Window Drag-and-Drop Overlay (disabled on admin, vault, docs, drive, non-upload roles, or open modals)
  useEffect(() => {
    if (!user || !canUploads || isAdminRoute || isVaultRoute || isDocsRoute || isDriveRoute || isSourcesOpen || isDriveOpen || Boolean(activePlayerVideo)) {
      dragDepthRef.current = 0;
      setDraggingFiles(false);
      return;
    }
    const onEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current += 1;
        setDraggingFiles(true);
      }
    };
    const onLeave = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDraggingFiles(false);
      }
    };
    const onOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDraggingFiles(false);
        uploadFiles(e.dataTransfer.files, currentFolder);
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [user, canUploads, isAdminRoute, isVaultRoute, isDocsRoute, isDriveRoute, isSourcesOpen, isDriveOpen, activePlayerVideo, uploadFiles, currentFolder]);

  // Vault live summary metrics (computed before vaultFilter so counts stay accurate)
  const vaultStats = useMemo(() => {
    if (!isVaultRoute) {
      return { total: 0, totalBytes: 0, subtitled: 0, onDrive: 0, favorites: 0 };
    }
    let totalBytes = 0;
    let subtitled = 0;
    let onDrive = 0;
    let favorites = 0;
    for (const v of allVideos) {
      totalBytes += Number(v.file_size_bytes || 0);
      if (v.has_subtitles) subtitled += 1;
      if (v.source === 'GDRIVE') onDrive += 1;
      if (v.is_favorite) favorites += 1;
    }
    return { total: allVideos.length, totalBytes, subtitled, onDrive, favorites };
  }, [allVideos, isVaultRoute]);

  // Client-Side Filtering + Sorting
  const filteredVideos = useMemo(() => {
    let list = [...allVideos];
    if (isVaultRoute) {
      if (vaultFilter === 'subtitled') list = list.filter((v) => Boolean(v.has_subtitles));
      else if (vaultFilter === 'drive') list = list.filter((v) => v.source === 'GDRIVE');
      else if (vaultFilter === 'favorites') list = list.filter((v) => Boolean(v.is_favorite));
    }
    if (!isVaultRoute && statusFilter === 'favorites') list = list.filter((v) => v.is_favorite);

    if (!isVaultRoute && activePlaylistId) {
      const pl = playlists.find((p) => p.playlist_id === activePlaylistId);
      const idSet = new Set(pl?.video_ids || []);
      list = list.filter((v) => idSet.has(v.video_id));
    }

    if (!isVaultRoute && currentFolder === '__ROOT__') {
      list = list.filter((v) => !isCloudVideo(v) && !(v.folder_path || '').trim());
    } else if (!isVaultRoute && currentFolder) {
      list = list.filter((v) => {
        const fp = (v.folder_path || '').trim();
        return fp === currentFolder || fp.startsWith(`${currentFolder}/`);
      });
    }

    if (sortBy === 'title') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (sortBy === 'title_desc') {
      list.sort((a, b) => (b.title || '').localeCompare(a.title || ''));
    } else if (sortBy === 'largest') {
      list.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    } else if (sortBy === 'smallest') {
      list.sort((a, b) => Number(a.file_size_bytes || 0) - Number(b.file_size_bytes || 0));
    } else if (sortBy === 'oldest') {
      list.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    } else {
      list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }
    return list;
  }, [allVideos, isVaultRoute, vaultFilter, statusFilter, activePlaylistId, playlists, currentFolder, sortBy]);

  const smartShelves = useMemo(() => buildSmartShelves(allMainVideos), [allMainVideos]);
  const featuredSpotlightVideo = useMemo(() => {
    if (allMainVideos.length === 0) return null;
    return (
      allMainVideos.find((v) => Boolean(v.poster_url) && isPlayableVideo(v)) ||
      allMainVideos.find((v) => isPlayableVideo(v)) ||
      allMainVideos.find((v) => Boolean(v.poster_url)) ||
      allMainVideos[0]
    );
  }, [allMainVideos]);

  // Sub-second startup pre-warming on top Continue Watching video (branch safely for Drive vs Library)
  useEffect(() => {
    const topItem = continueWatching[0];
    const topId = topItem?.item_id;
    if (!user || !topId || prewarmedRef.current === topId) return;
    prewarmedRef.current = topId;
    if (topId.startsWith('drive:')) {
      const parts = topId.split(':');
      if (parts.length >= 3 && parts[1] && parts[2]) {
        api.prewarmDriveFile(parts[1], parts.slice(2).join(':')).catch(() => {});
      }
      return;
    }
    api.prewarmVideo(topId).catch(() => {});
  }, [user, continueWatching]);

  // Reset filters so synced videos show immediately
  const resetFiltersForAllMedia = useCallback(() => {
    setStatusFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
    setActivePlaylistId(null);
    setCurrentFolder('');
    if (viewMode === 'folders') {
      setViewMode('grid');
      api.saveAppPrefs({ web_view_mode: 'grid' }).catch(() => {});
    }
  }, [viewMode]);

  // Actions
  const handlePlay = async (video: VideoItem, explicitResume = 0) => {
    const seq = ++playSeqRef.current;
    try {
      const fresh = await api.getMedia(video.video_id);
      if (playSeqRef.current !== seq) return;
      setActiveResumeSeconds(explicitResume || Number(fresh.last_position_seconds || 0));
      setActivePlayerVideo(fresh);
    } catch {
      if (playSeqRef.current !== seq) return;
      setActiveResumeSeconds(explicitResume || Number(video.last_position_seconds || 0));
      setActivePlayerVideo(video);
    }
  };

  const handleToggleFlag = (videoId: string, field: 'is_favorite', val: boolean) => {
    flagMutation.mutate({ videoId, field, val });
  };

  const handleToggleVaultVisibility = async (videoId: string, hideInVault: boolean) => {
    try {
      await api.setMediaFlags(videoId, { is_hidden: hideInVault });
      showToast(
        hideInVault ? 'Moved video to Private Vault' : 'Allowed video on main Website & App',
        'success'
      );
      await loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update visibility', 'error');
    }
  };

  const handleDownloadToDevice = async (video: VideoItem) => {
    let downloadUrl = api.getDeviceDownloadUrl(video.video_id);
    if (authRequired) {
      try {
        const signed = await api.getSignedMediaUrls(video.video_id);
        if (signed.download_url) downloadUrl = signed.download_url;
      } catch {
        // fallback to session download URL
      }
    }
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = '';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(`Downloading "${formatDisplayTitle(video.title)}" to your device...`, 'info');
  };

  const handleDownloadLocal = async (videoId: string) => {
    try {
      await api.downloadToLocal(videoId);
      showToast('Local download queued', 'info');
      openTransfers();
      refreshTransfers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to queue download', 'error');
    }
  };

  const handleUploadToDrive = async (videoId: string, title: string) => {
    try {
      const res = await api.uploadToDrive(videoId);
      if (res?.already_on_drive) {
        showToast(`"${title}" is already live on Google Drive`, 'info');
        return;
      }
      showToast(`Uploading "${title}" to Google Drive`, 'info');
      openTransfers();
      refreshTransfers();
      loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to start upload', 'error');
    }
  };

  const handleDeleteVideo = async (videoId: string, title: string) => {
    const ok = await requestConfirm({
      title: 'Delete Video',
      message: `Remove "${title}" from your Lumio library?`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    deleteMutation.mutate(videoId);
  };

  const handleBulkAction = async (action: string) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (action === 'delete') {
      const ok = await requestConfirm({
        title: 'Delete Selected Videos',
        message: `Delete ${ids.length} selected videos from your library?`,
        confirmLabel: 'Delete All',
      });
      if (!ok) return;
    }
    try {
      const res = await api.bulkAction(action, ids);
      const count = res.processed ?? ids.length;
      const failedCount = res.failed?.length ?? 0;
      showToast(
        failedCount > 0 ? `Updated ${count} items (${failedCount} failed)` : `Updated ${count} items`,
        failedCount > 0 && count === 0 ? 'error' : 'success'
      );
      setSelectedIds(new Set());
      if (action === 'download') {
        openTransfers();
        refreshTransfers();
      }
      loadLibrary();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleSavePlaylist = async (name: string) => {
    const ids = pendingPlaylistVideoIds;
    try {
      const existing = playlists.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (existing && ids.length > 0) {
        await api.updatePlaylistItems(existing.playlist_id, ids, 'add');
        showToast(`Added ${ids.length} items to "${existing.name}"`, 'success');
      } else {
        await api.createPlaylist(name, ids);
        showToast(`Saved playlist "${name}"`, 'success');
      }
      setPendingPlaylistVideoIds([]);
      loadPlaylists();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save playlist', 'error');
      throw err;
    }
  };

  const dedupedContinueWatching = useMemo(() => {
    const seen = new Set<string>();
    const playableSet = new Set(allMainVideos.filter((v) => isPlayableVideo(v)).map((v) => v.video_id));
    const nonPlayableSet = new Set(allMainVideos.filter((v) => !isPlayableVideo(v)).map((v) => v.video_id));
    const matchById = new Map(allMainVideos.map((v) => [v.video_id, v]));
    const out: ContinueWatchingItem[] = [];
    for (const item of continueWatching) {
      const srcType = (item.source_type || 'library').toLowerCase();
      if (srcType === 'library' && !loadingLibrary && !playableSet.has(item.item_id)) continue;
      if (nonPlayableSet.has(item.item_id) && !playableSet.has(item.item_id)) continue;
      const match = matchById.get(item.item_id);
      const rawShow = match
        ? inferSeriesName(match)
        : (item.title || '').match(/^(.+?)[.\s_-]+S\d{1,2}[\s._-]*E\d{1,3}\b/i)?.[1]?.replace(/[._]+/g, ' ').trim() || '';
      const key = rawShow ? `series:${rawShow.toLowerCase()}` : `item:${item.item_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }, [continueWatching, allMainVideos, loadingLibrary]);

  const inspectedSeries = useMemo(() => {
    if (!inspectedSeriesKey) return null;
    return groupSeriesFromVideos(allMainVideos).find((s) => s.key === inspectedSeriesKey) || null;
  }, [inspectedSeriesKey, allMainVideos]);

  const syncedInspectedVideo = useMemo(() => {
    if (!inspectedVideo) return null;
    return (
      allVideos.find((v) => v.video_id === inspectedVideo.video_id) ||
      allMainVideos.find((v) => v.video_id === inspectedVideo.video_id) ||
      inspectedVideo
    );
  }, [inspectedVideo, allVideos, allMainVideos]);

  if (!bootChecked) {
    return <div className="min-h-screen" />;
  }

  const isAdmin = Boolean(user && user.role === 'admin');

  if (isAdminRoute) {
    if (!isAdmin) {
      return (
        <>
          <AuthGate
            mode="admin"
            initialError={
              user && user.role !== 'admin'
                ? 'Administrator access required for /admin.'
                : authMessage
            }
            onSuccess={(u) => {
              setAuthMessage(null);
              setUser(u);
            }}
            onBackToHome={() => navigateTo('/')}
          />
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </>
      );
    }

    return (
      <>
        <Suspense fallback={<div className="min-h-screen" />}>
          <AdminConsole
            theme={theme}
            onToggleTheme={toggleTheme}
            onBackToCinema={() => navigateTo('/')}
            onNavigateDocs={() => navigateTo('/docs')}
            onNotify={showToast}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>

        <ConfirmModal
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={() => resolveConfirm(true)}
          onCancel={() => resolveConfirm(false)}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (authRequired && !user) {
    return (
      <>
        <AuthGate
          mode="code"
          initialError={authMessage}
          onSuccess={(u) => {
            setAuthMessage(null);
            setUser(u);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (isDocsRoute) {
    const initialDocsTab =
      routePath === '/roadmap' || routePath.startsWith('/roadmap/') ? 'roadmap' : 'guide';
    return (
      <>
        <Suspense fallback={<div className="min-h-screen" />}>
          <DocsPage
            theme={theme}
            isAdmin={isAdmin}
            currentUsername={user?.username || 'admin'}
            initialTab={initialDocsTab}
            onChangeRoute={(next) => navigateTo(next)}
            onToggleTheme={toggleTheme}
            onBackToCinema={() => navigateTo('/')}
            onNavigateAdmin={isAdmin ? () => navigateTo('/admin') : undefined}
            onNotify={showToast}
          />
        </Suspense>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (isVaultRoute) {
    return (
      <Suspense fallback={<div className="min-h-screen" />}>
        <VaultPage
          canVault={canVault}
          canDrive={canDrive}
          isAdmin={isAdmin}
          vaultStats={vaultStats}
          filteredVideos={filteredVideos}
          allVideos={allVideos}
          allMainVideos={allMainVideos}
          loadingLibrary={loadingLibrary}
          mediaError={mediaError}
          hasNextPage={Boolean(hasNextPage)}
          isFetchingNextPage={isFetchingNextPage}
          vaultSearch={vaultSearch}
          debouncedVaultSearch={debouncedVaultSearch}
          vaultFilter={vaultFilter}
          vaultViewMode={vaultViewMode}
          sortBy={sortBy}
          vaultSelectMode={vaultSelectMode}
          vaultSelectedIds={vaultSelectedIds}
          activePlayerVideo={activePlayerVideo}
          activeResumeSeconds={activeResumeSeconds}
          syncedInspectedVideo={syncedInspectedVideo}
          vaultSubtitleVideo={vaultSubtitleVideo}
          confirmState={confirmState}
          toasts={toasts}
          setVaultSearch={setVaultSearch}
          setDebouncedVaultSearch={setDebouncedVaultSearch}
          setVaultFilter={setVaultFilter}
          setVaultViewMode={setVaultViewMode}
          setSortBy={setSortBy}
          setVaultSelectMode={setVaultSelectMode}
          setVaultSelectedIds={setVaultSelectedIds}
          toggleVaultSelectId={toggleVaultSelectId}
          setInspectedVideo={setInspectedVideo}
          setVaultSubtitleVideo={setVaultSubtitleVideo}
          onClosePlayer={() => {
            playSeqRef.current += 1;
            setActivePlayerVideo(null);
            loadLibrary();
          }}
          onRefreshVault={() => {
            forceVerifyDriveRef.current = true;
            loadLibrary();
            refreshTransfers();
          }}
          onRefetchMedia={() => refetchMedia()}
          onFetchNextPage={() => fetchNextPage()}
          onLoadLibrary={loadLibrary}
          onOpenTransfers={openTransfers}
          onRefreshTransfers={refreshTransfers}
          onNavigateHome={() => navigateTo('/')}
          onPlay={handlePlay}
          onToggleFlag={handleToggleFlag}
          onToggleVaultVisibility={handleToggleVaultVisibility}
          onDownloadDevice={handleDownloadToDevice}
          onDownloadLocal={handleDownloadLocal}
          onUploadToDrive={handleUploadToDrive}
          onDeleteVideo={handleDeleteVideo}
          requestConfirm={requestConfirm}
          resolveConfirm={resolveConfirm}
          showToast={showToast}
          dismissToast={dismissToast}
        />
      </Suspense>
    );
  }

  if (isDriveRoute) {
    if (!canDrive) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/10 bg-[#121416] p-6 text-center space-y-3">
            <h2 className="text-base font-bold text-white">Google Drive access restricted</h2>
            <p className="text-xs text-slate-400">Your account does not have permission to open Google Drive.</p>
            <button
              type="button"
              onClick={() => navigateTo('/')}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
            >
              Back to Library
            </button>
          </div>
        </div>
      );
    }

    return (
      <>
        <Suspense fallback={<div className="min-h-screen" />}>
          <DriveWorkspace
            canVault={canVault}
            onBackToHome={() => navigateTo('/')}
            onOpenDriveSettings={() => setIsDriveOpen(true)}
            onNotify={showToast}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>

        <Suspense fallback={null}>
          <DriveModal
            isOpen={isDriveOpen}
            onClose={() => setIsDriveOpen(false)}
            onSyncComplete={() => {
              queryClient.invalidateQueries({ queryKey: ['media'] });
              window.dispatchEvent(new Event('dc-drive-accounts-changed'));
            }}
            onRequestConfirm={requestConfirm}
          />
        </Suspense>

        <ConnectedTransfersDrawer compactBottom />

        <ConfirmModal
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={() => resolveConfirm(true)}
          onCancel={() => resolveConfirm(false)}
        />

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col pb-28 md:pb-12">
      {draggingFiles && (
        <div className="dc-on-dark fixed inset-0 z-[75] bg-[#090a0b]/[0.9] backdrop-blur-xl border-4 border-dashed border-white/35 flex flex-col items-center justify-center gap-3 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/22 flex items-center justify-center text-zinc-100 shadow-lg shadow-green-950/30">
            <UploadCloud className="w-8 h-8" />
          </div>
          <p className="font-display text-xl font-bold text-white">Drop videos to add to your Catalog</p>
          <p className="text-xs text-zinc-300">MP4, MKV, WebM, MOV, AVI, TS — streamed straight to your server</p>
        </div>
      )}

      <Navbar
        user={user}
        authRequired={authRequired}
        theme={theme}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenSearch={() => setIsCmdOpen(true)}
        onToggleTheme={toggleTheme}
        onOpenDrive={() => navigateTo('/drive')}
        onOpenUpload={() => {
          setSourcesTab('upload');
          setIsSourcesOpen(true);
        }}
        onOpenUrl={() => {
          setSourcesTab('url');
          setIsSourcesOpen(true);
        }}
        onOpenDevices={() => setDevicesModalOpen(true)}
        onNavigateAdmin={() => navigateTo('/admin')}
        onNavigateDocs={() => navigateTo('/docs')}
        onNavigateRoadmap={() => navigateTo('/roadmap')}
        onLogout={async () => {
          await api.logout();
          clearClientSessionState();
        }}
      />

      <MobileAppBanner />

      <main className="flex-1 w-full">
        {activeTab === 'home' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6 space-y-10 sm:space-y-12">
            <HomeSpotlightHero
              featuredVideo={featuredSpotlightVideo}
              fallbackCatalog={!loadingLibrary && canDiscover ? heroCatalogMovies[0] || null : null}
              continueItems={dedupedContinueWatching}
              libraryVideos={allMainVideos}
              onPlayVideo={(vid, sec) => handlePlay(vid, sec)}
              onInspectVideo={(vid) => setInspectedVideo(vid)}
              onResumeItem={(item) => {
                if (item.item_id.startsWith('drive:') || item.source_type === 'drive') {
                  const parts = item.item_id.split(':');
                  const acctId = parts.length >= 3 ? parts[1] : 'primary';
                  const fileId = parts.length >= 3 ? parts.slice(2).join(':') : (item.drive_file_id || item.item_id);
                  setActiveDriveResume({
                    accountId: acctId,
                    item: {
                      id: fileId,
                      name: item.title,
                      mime_type: 'video/mp4',
                      is_folder: false,
                      size: 0,
                      thumbnail_url: item.poster_url || null,
                      duration_ms: item.duration_seconds ? item.duration_seconds * 1000 : null,
                    },
                  });
                  return;
                }
                const match = allMainVideos.find((v) => v.video_id === item.item_id);
                if (match) {
                  handlePlay(match, item.position_seconds);
                } else {
                  handlePlay(
                    {
                      video_id: item.item_id,
                      title: item.title,
                      poster_url: item.poster_url,
                      status: item.status || 'LOCAL_READY',
                      source: item.source,
                      drive_file_id: item.drive_file_id,
                      duration_seconds: item.duration_seconds,
                      last_position_seconds: item.position_seconds,
                    },
                    item.position_seconds
                  );
                }
              }}
              onRemoveContinue={async (itemId) => {
                try {
                  const items = await api.removeContinueWatching(itemId);
                  setContinueWatching(items);
                } catch {
                  // ignore
                }
              }}
              onSelectCatalog={canDiscover ? selectCatalogTitle : undefined}
              onOpenLibrary={() => {
                setActiveTab('library');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />

            {loadingLibrary && allMainVideos.length === 0 ? (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white tracking-tight inline-flex items-center gap-2">
                    <Clapperboard className="w-4 h-4 text-accent" />
                    <span>Your Library</span>
                  </h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="space-y-2">
                      <div className="aspect-[2/3] rounded-2xl dc-skeleton" />
                      <div className="h-3.5 w-3/4 rounded dc-skeleton" />
                      <div className="h-2.5 w-1/2 rounded dc-skeleton" />
                    </div>
                  ))}
                </div>
              </section>
            ) : mediaError && allMainVideos.length === 0 ? (
              <section className="rounded-2xl border border-rose-500/25 bg-rose-500/5 p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-white">Could not load your media library.</p>
                <button
                  type="button"
                  onClick={() => refetchMedia()}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Retry
                </button>
              </section>
            ) : smartShelves.length === 0 ? (
              <section className="dc-bento-card rounded-3xl border border-dashed border-white/15 p-10 text-center space-y-2.5">
                <p className="font-display text-lg font-bold text-white">Your screening room is ready</p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Upload a film, paste a direct link, explore new releases, or manage your cloud library inside Google Drive.
                </p>
              </section>
            ) : (
              smartShelves
                .filter((shelf) => !(shelf.id === 'continue' && dedupedContinueWatching.length > 0))
                .map((shelf) => (
                  <section key={shelf.id} className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2 pb-1">
                      <h2 className="font-display text-lg sm:text-xl font-extrabold text-white tracking-tight inline-flex items-center gap-2.5">
                        {renderShelfIcon(shelf.id)}
                        <span>{shelf.title}</span>
                      </h2>
                      {shelf.id === 'library' && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('library');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-zinc-200 hover:text-white transition"
                        >
                          <span>Full Catalog</span>
                          <ArrowRight className="w-3.5 h-3.5 text-sky-400" />
                        </button>
                      )}
                    </div>

                    {shelf.kind === 'mixed' && shelf.entries ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-6">
                        {shelf.entries.map((entry) =>
                          entry.kind === 'series' ? (
                            <button
                              key={`${shelf.id}-s-${entry.series.key}`}
                              type="button"
                              onClick={() => setInspectedSeriesKey(entry.series.key)}
                              className="group text-left space-y-2 focus:outline-none"
                            >
                              <div className="relative aspect-[2/3] w-full rounded-[20px] bg-[#121416] overflow-hidden border border-white/10 group-hover:border-white/30 shadow-lg flex items-center justify-center transition">
                                {entry.series.posterUrl ? (
                                  <img
                                    src={entry.series.posterUrl}
                                    alt={entry.series.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                                  />
                                ) : (
                                  <Film className="w-8 h-8 text-zinc-600" />
                                )}
                                <span className="dc-poster-overlay-pill absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-zinc-200/90 text-[10px] font-bold uppercase text-[#090a0b] backdrop-blur-md">
                                  Series · {entry.series.totalCount} {entry.series.totalCount === 1 ? 'Ep' : 'Eps'}
                                </span>
                                {(entry.series.network ||
                                  inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)) && (
                                  <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                                    <PlatformBadge
                                      network={
                                        entry.series.network ||
                                        inferNetworkFromTitle(entry.series.episodes[0]?.title || entry.series.name)
                                      }
                                      size="sm"
                                    />
                                  </div>
                                )}
                              </div>
                              <div className="px-0.5 space-y-0.5 min-w-0">
                                <p className="text-xs sm:text-sm font-semibold text-white truncate">{entry.series.name}</p>
                                <p className="text-[11px] text-neutral-400 truncate">
                                  {entry.series.seasons.length} {entry.series.seasons.length === 1 ? 'Season' : 'Seasons'}
                                  {entry.series.watchedCount > 0 ? ` · ${entry.series.watchedCount}/${entry.series.totalCount} watched` : ''}
                                </p>
                              </div>
                            </button>
                          ) : (
                            <MediaCard
                              key={`${shelf.id}-v-${entry.video.video_id}`}
                              video={entry.video}
                              index={0}
                              isAdmin={isAdmin}
                              viewMode="grid"
                              bulkMode={false}
                              selected={false}
                              onToggleSelect={() => {}}
                              onPlay={(vid) => handlePlay(vid)}
                              onInspect={(vid) => setInspectedVideo(vid)}
                              onToggleFlag={handleToggleFlag}
                              onDownloadDevice={handleDownloadToDevice}
                              onDownloadLocal={handleDownloadLocal}
                              onUploadToDrive={handleUploadToDrive}
                              onDelete={handleDeleteVideo}
                            />
                          )
                        )}
                      </div>
                    ) : (
                      <div className="flex gap-3.5 sm:gap-5 overflow-x-auto pb-2 snap-x">
                        {(shelf.videos || []).map((v, idx) => (
                          <div key={`${shelf.id}-${v.video_id}`} className="shrink-0 w-36 sm:w-44 snap-start">
                            <MediaCard
                              video={v}
                              index={idx}
                              isAdmin={isAdmin}
                              viewMode="grid"
                              bulkMode={false}
                              selected={false}
                              onToggleSelect={() => {}}
                              onPlay={(vid) => handlePlay(vid)}
                              onInspect={(vid) => setInspectedVideo(vid)}
                              onToggleFlag={handleToggleFlag}
                              onDownloadDevice={handleDownloadToDevice}
                              onDownloadLocal={handleDownloadLocal}
                              onUploadToDrive={handleUploadToDrive}
                              onDelete={handleDeleteVideo}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ))
            )}
          </div>
        )}

        {activeTab === 'library' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6">
            <MediaLibrary
              videos={filteredVideos}
              allLoadedVideos={allVideos}
              loading={loadingLibrary}
              isAdmin={isAdmin}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              statusFilter={statusFilter}
              onFilterChange={setStatusFilter}
              sortBy={sortBy}
              onSortChange={setSortBy}
              viewMode={viewMode}
              onViewModeChange={(vm) => {
                setViewMode(vm);
                api.saveAppPrefs({ web_view_mode: vm }).catch(() => {});
                if (vm === 'folders') setCurrentFolder('');
              }}
              currentFolder={currentFolder}
              onSelectFolder={setCurrentFolder}
              playlists={playlists}
              activePlaylistId={activePlaylistId}
              onTogglePlaylist={(id) => setActivePlaylistId((prev) => (prev === id ? null : id))}
              onDeletePlaylist={async (id) => {
                try {
                  await api.deletePlaylist(id);
                  if (activePlaylistId === id) setActivePlaylistId(null);
                  loadPlaylists();
                } catch (err: unknown) {
                  showToast(err instanceof Error ? err.message : 'Failed to delete playlist', 'error');
                }
              }}
              onOpenNewPlaylist={() => {
                setPendingPlaylistVideoIds([]);
                setIsPlaylistModalOpen(true);
              }}
              bulkMode={bulkMode}
              onToggleBulkMode={() => {
                setBulkMode((prev) => {
                  if (prev) setSelectedIds(new Set());
                  return !prev;
                });
              }}
              selectedIds={selectedIds}
              onToggleSelectId={(vid) => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(vid)) next.delete(vid);
                  else next.add(vid);
                  return next;
                });
              }}
              hasNextPage={Boolean(hasNextPage)}
              isFetchingNextPage={isFetchingNextPage}
              onLoadMore={() => fetchNextPage()}
              onPlay={(v) => handlePlay(v)}
              onSelectSeries={(sg) => setInspectedSeriesKey(sg.key)}
              onInspect={(v) => setInspectedVideo(v)}
              onToggleFlag={handleToggleFlag}
              onDownloadDevice={handleDownloadToDevice}
              onDownloadLocal={handleDownloadLocal}
              onUploadToDrive={handleUploadToDrive}
              onDelete={handleDeleteVideo}
              onResetFilters={resetFiltersForAllMedia}
              canDrive={canDrive}
              canUploads={canUploads}
              onOpenDrive={() => navigateTo('/drive')}
              onOpenUpload={() => {
                setSourcesTab('upload');
                setIsSourcesOpen(true);
              }}
            />
          </div>
        )}

        {activeTab === 'discover' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-6">
            <Suspense fallback={<div className="h-64 rounded-2xl dc-skeleton" />}>
              <DiscoverSection
                externalSelectedTitle={externalCatalogTitle}
                onClearExternalTitle={() => setExternalCatalogTitle(null)}
                onCatalogLoaded={setCatalogMovies}
                onStreamQueued={(title) => {
                  showToast(`Added "${title}" to downloads`, 'success');
                  openTransfers();
                  refreshTransfers();
                  loadLibrary();
                }}
                onNotify={showToast}
                user={user}
                libraryVideos={allMainVideos}
                onPlayLibraryVideo={(v) => handlePlay(v)}
                searchQuery={discoverSearch}
                onSearchChange={setDiscoverSearch}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* Bulk Floating Action Bar */}
      {selectedIds.size > 0 && (
        <div className="dc-drawer-spring dc-surface fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/18 shadow-2xl flex items-center gap-1.5 whitespace-nowrap max-w-[calc(100vw-1.5rem)] overflow-x-auto no-scrollbar text-xs">
          <span className="font-semibold text-white mr-1 shrink-0">{selectedIds.size} selected</span>
          <button
            type="button"
            onClick={() => handleBulkAction('favorite')}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-100 shrink-0"
          >
            Favorite
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingPlaylistVideoIds(Array.from(selectedIds));
              setIsPlaylistModalOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-100 shrink-0"
          >
            + Playlist
          </button>
          {(canUploads || user?.role === 'admin') && (
            <button
              type="button"
              onClick={() => handleBulkAction('delete')}
              className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/25 shrink-0"
            >
              Delete
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setBulkMode(false);
              setSelectedIds(new Set());
            }}
            className="px-2 py-1 rounded-lg text-neutral-400 hover:text-white shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Modals & Drawers */}
      <Suspense fallback={null}>
        {isSourcesOpen && (
          <SourcesModal
            isOpen={isSourcesOpen}
            defaultTab={sourcesTab}
            onClose={() => setIsSourcesOpen(false)}
            onFilesSelected={(files) => uploadFiles(files, currentFolder)}
            onJobQueued={(msg) => {
              showToast(msg, 'success');
              openTransfers();
              refreshTransfers();
              loadLibrary();
            }}
          />
        )}
      </Suspense>

      <ConnectedTransfersDrawer
        onPlayVideo={(vid) => {
          const match = allMainVideos.find((v) => v.video_id === vid);
          handlePlay(match || ({ video_id: vid, title: '', status: 'LOCAL_READY' } as VideoItem));
        }}
      />

      {activePlayerVideo && (
        <Suspense fallback={null}>
          <VideoPlayerModal
            key={activePlayerVideo.video_id}
            video={activePlayerVideo}
            resumeSeconds={activeResumeSeconds}
            onClose={() => {
              playSeqRef.current += 1;
              setActivePlayerVideo(null);
              api.getContinueWatching().then(setContinueWatching).catch(() => {});
              loadLibrary();
            }}
            onDownloadDevice={handleDownloadToDevice}
            onDownloadLocal={handleDownloadLocal}
            onNotify={showToast}
          />
        </Suspense>
      )}

      {activeDriveResume && (
        <Suspense fallback={null}>
          <DriveMediaPlayerModal
            accountId={activeDriveResume.accountId}
            item={activeDriveResume.item}
            onClose={() => {
              setActiveDriveResume(null);
              api.getContinueWatching().then((cw) => setContinueWatching(cw || [])).catch(() => {});
            }}
          />
        </Suspense>
      )}

      <PlaylistModal
        isOpen={isPlaylistModalOpen}
        selectedCount={pendingPlaylistVideoIds.length}
        onClose={() => {
          setIsPlaylistModalOpen(false);
          setPendingPlaylistVideoIds([]);
        }}
        onSave={handleSavePlaylist}
      />

      <CommandPalette
        isOpen={isCmdOpen}
        videos={allMainVideos}
        catalogItems={canDiscover ? heroCatalogMovies : []}
        canDiscover={canDiscover}
        onClose={() => setIsCmdOpen(false)}
        onPlayVideo={(v) => handlePlay(v)}
        onSelectCatalog={canDiscover ? selectCatalogTitle : undefined}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenDrive={canDrive ? () => navigateTo('/drive') : undefined}
        onOpenUpload={
          canUploads
            ? () => {
                setSourcesTab('upload');
                setIsSourcesOpen(true);
              }
            : undefined
        }
        onOpenUrl={
          canDownloads
            ? () => {
                setSourcesTab('url');
                setIsSourcesOpen(true);
              }
            : undefined
        }
        onOpenTransfers={canDownloads || canUploads ? openTransfers : undefined}
      />

      {syncedInspectedVideo && (
        <Suspense fallback={null}>
          <MediaDetailModal
            video={syncedInspectedVideo}
            allVideos={allMainVideos}
            isAdmin={isAdmin}
            canVault={canVault}
            onClose={() => setInspectedVideo(null)}
            onPlay={(v, sec) => handlePlay(v, sec)}
            onSelectVideo={(v) => setInspectedVideo(v)}
            onNotify={showToast}
            onToggleFavorite={(id, val) => handleToggleFlag(id, 'is_favorite', val)}
            onToggleVaultVisibility={handleToggleVaultVisibility}
            onDownloadDevice={handleDownloadToDevice}
            onDownloadLocal={handleDownloadLocal}
            onUploadToDrive={handleUploadToDrive}
            onDelete={handleDeleteVideo}
          />
        </Suspense>
      )}

      {inspectedSeries && (
        <Suspense fallback={null}>
          <SeriesDetailModal
            series={inspectedSeries}
            onClose={() => setInspectedSeriesKey(null)}
            onPlay={(ep, sec) => {
              setInspectedSeriesKey(null);
              handlePlay(ep, sec);
            }}
            onDownloadDevice={handleDownloadToDevice}
            onDelete={handleDeleteVideo}
          />
        </Suspense>
      )}

      {devicesModalOpen && (
        <Suspense fallback={null}>
          <ActiveDevicesModal
            isOpen={devicesModalOpen}
            onClose={() => setDevicesModalOpen(false)}
            onNotify={showToast}
            user={user}
            onCurrentDeviceSignedOut={async () => {
              setDevicesModalOpen(false);
              await api.logout();
              clearClientSessionState();
            }}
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

export const App: React.FC = () => {
  const [user, setUser] = useState<UserSession | null>(null);
  const appUserRef = useRef<UserSession | null>(null);
  appUserRef.current = user;
  const handleThemeChanged = useCallback((next: Theme) => {
    if (appUserRef.current) {
      api.saveAppPrefs({ web_theme: next }).catch(() => {});
    }
  }, []);
  const { theme, setThemeValue, toggleTheme } = useTheme(handleThemeChanged);
  const [routePath, setRoutePath] = useState<string>(() => window.location.pathname || '/');
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const navigateTo = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoutePath(nextPath);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => setRoutePath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadLibrary = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['media'] });
  }, [queryClient]);

  const isAdminRoute = routePath.startsWith('/admin');
  const isVaultRoute = routePath.startsWith('/v/');
  const isDriveRoute = routePath === '/drive' || routePath.startsWith('/drive/');
  const isDocsRoute =
    routePath === '/docs' ||
    routePath.startsWith('/docs/') ||
    routePath === '/api-docs' ||
    routePath.startsWith('/api-docs/') ||
    routePath === '/roadmap' ||
    routePath.startsWith('/roadmap/');

  const handleTransferReady = useCallback(
    (title: string) => {
      if (title.startsWith('Subtitles:')) {
        showToast(`Subtitles ready: ${title.replace(/^Subtitles:\s*/i, '')}`, 'success');
      } else {
        showToast(`Ready to play: "${title}"`, 'success');
      }
      loadLibrary();
    },
    [showToast, loadLibrary]
  );

  const isAdminSession = Boolean(user && (user.role === 'admin' || user.username === 'admin'));

  return (
    <TransfersProvider
      enabled={Boolean(user)}
      includeHidden={isVaultRoute || isAdminSession}
      onTransferReady={handleTransferReady}
      onUploadComplete={loadLibrary}
      onNotify={showToast}
    >
      <AppContent
        theme={theme}
        setThemeValue={setThemeValue}
        toggleTheme={toggleTheme}
        user={user}
        setUser={setUser}
        routePath={routePath}
        navigateTo={navigateTo}
        isAdminRoute={isAdminRoute}
        isVaultRoute={isVaultRoute}
        isDriveRoute={isDriveRoute}
        isDocsRoute={isDocsRoute}
        toasts={toasts}
        showToast={showToast}
        dismissToast={dismissToast}
        loadLibrary={loadLibrary}
      />
    </TransfersProvider>
  );
};
