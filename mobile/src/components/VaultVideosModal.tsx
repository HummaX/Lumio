import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useAndroidSafeInsets } from '../utils/safeArea';
import { LumioModal } from './ui/LumioModal';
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
  Heart,
  Lock,
  MoreVertical,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import { PlayerLaunchRequest, VideoItem } from '../types';
import { api } from '../services/api';
import { getAuthToken } from '../services/authStorage';
import { downloadManager, useCompletedDownloadVideoIds } from '../services/downloadManager';
import { useServerTransfers } from '../services/transferStream';
import { getServerUrl } from '../services/serverConfig';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from '../utils/format';
import { LinearFade } from './ui/LinearFade';
import { PosterSkeletonGrid } from './ui/PosterSkeletonGrid';
import { GenerateSubtitlesSheet } from './GenerateSubtitlesSheet';
import { VaultActionSheets } from './vault/VaultActionSheets';
import { MIDNIGHT } from '../theme/palette';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

const HEADER_AMBIENT_GLOW = ['rgba(139, 92, 246, 0.16)', 'rgba(99, 102, 241, 0.05)', 'rgba(6, 8, 14, 0)'] as const;
const CARD_TOP_SCRIM = ['rgba(6, 8, 14, 0.58)', 'rgba(6, 8, 14, 0)'] as const;
const CARD_TOP_SCRIM_STYLE = { bottom: '68%' } as const;
const CARD_BOTTOM_SCRIM = ['rgba(6, 8, 14, 0)', 'rgba(6, 8, 14, 0.68)', 'rgba(6, 8, 14, 0.96)'] as const;
const CARD_BOTTOM_SCRIM_STYLE = { top: '42%' } as const;

type VaultFilter = 'all' | 'subtitled' | 'drive' | 'offline' | 'favorites';
type VaultSort = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';

const VAULT_SORT_OPTIONS: Array<{ id: VaultSort; label: string }> = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'title', label: 'Name A–Z' },
  { id: 'title_desc', label: 'Name Z–A' },
  { id: 'largest', label: 'Largest' },
  { id: 'smallest', label: 'Smallest' },
];

interface VaultClipCardProps {
  item: VideoItem;
  serverBase: string;
  authToken: string | null;
  isOffline: boolean;
  selectMode: boolean;
  isSelected: boolean;
  onPress: (item: VideoItem) => void;
  onLongPress: (item: VideoItem) => void;
  onToggleFavorite: (item: VideoItem) => void;
  onOpenMenu: (item: VideoItem) => void;
}

const VaultClipCard: React.FC<VaultClipCardProps> = React.memo(
  ({
    item,
    serverBase,
    authToken,
    isOffline,
    selectMode,
    isSelected,
    onPress,
    onLongPress,
    onToggleFavorite,
    onOpenMenu,
  }) => {
    const rawPoster = item.poster_url || `/metadata/${item.video_id}/poster.jpg`;
    const posterUri = resolveAbsoluteUrl(serverBase, rawPoster);
    const posterSource = posterUri
      ? {
          uri: posterUri,
          headers:
            authToken && posterUri.startsWith(serverBase)
              ? { Authorization: `Bearer ${authToken}` }
              : undefined,
        }
      : null;
    const isDownloading = item.status === 'DOWNLOADING' || item.status === 'PROCESSING';
    const isDriveBacked = item.source === 'GDRIVE';
    const durSecs = Number(item.duration_seconds || 0);
    const posSecs = Number(item.last_position_seconds || 0);
    const watchPct = durSecs > 0 && posSecs > 5 ? Math.min(100, Math.round((posSecs / durSecs) * 100)) : 0;
    const durText = formatDuration(durSecs);

    return (
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={() => onPress(item)}
        onLongPress={() => onLongPress(item)}
        style={[styles.card, isSelected && styles.cardSelected]}
      >
        {posterSource ? (
          <Image
            source={posterSource}
            style={styles.posterImg}
            contentFit="cover"
            cachePolicy="memory"
            transition={150}
          />
        ) : (
          <View style={styles.posterFallback}>
            <Film size={26} color="#64748b" />
          </View>
        )}

        <LinearFade colors={CARD_TOP_SCRIM} style={CARD_TOP_SCRIM_STYLE} />
        <LinearFade colors={CARD_BOTTOM_SCRIM} style={CARD_BOTTOM_SCRIM_STYLE} />

        {/* Top Row — clean, uncluttered badges */}
        <View style={styles.cardTopRow}>
          <View style={styles.cardTopLeft}>
            {isOffline ? (
              <View style={styles.offlineBadge}>
                <Text style={styles.offlineBadgeText}>OFFLINE</Text>
              </View>
            ) : isDownloading ? (
              <View style={styles.statusBadge}>
                <Text style={styles.statusBadgeText}>SAVING</Text>
              </View>
            ) : item.resolution_tag ? (
              <View style={styles.resBadge}>
                <Text style={styles.resBadgeText}>{item.resolution_tag}</Text>
              </View>
            ) : null}
            {item.has_subtitles ? (
              <View style={styles.ccBadge}>
                <Captions size={9.5} color="#f5f3ff" />
                <Text style={styles.ccBadgeText}>CC</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.cardTopRight}>
            {selectMode ? (
              <View style={[styles.selectCircle, isSelected && styles.selectCircleActive]}>
                {isSelected && <Check size={12} color="#090a0c" strokeWidth={3} />}
              </View>
            ) : (
              <>
                {item.is_favorite ? (
                  <TouchableOpacity
                    onPress={() => onToggleFavorite(item)}
                    hitSlop={6}
                    style={[styles.cardIconBtn, styles.cardIconBtnFav]}
                  >
                    <Heart size={12} color="#fb7185" fill="#fb7185" />
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  onPress={() => onOpenMenu(item)}
                  hitSlop={6}
                  style={styles.cardIconBtn}
                >
                  <MoreVertical size={13} color="#f8fafc" />
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>

        {/* Bottom Metadata */}
        <View style={styles.cardBottom}>
          <Text numberOfLines={2} style={styles.cardTitle}>
            {formatDisplayTitle(item.title)}
          </Text>
          <View style={styles.cardMetaRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1, minWidth: 0 }}>
              {isDriveBacked ? (
                <View style={styles.driveInlineDot}>
                  <Cloud size={9.5} color="#6ee7b7" />
                </View>
              ) : null}
              <Text numberOfLines={1} style={styles.cardMeta}>
                {formatBytes(item.file_size_bytes)}
              </Text>
            </View>
            {durText ? (
              <View style={styles.durPill}>
                <Text style={styles.durPillText}>{durText}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {watchPct > 0 && (
          <View style={styles.cardProgressTrack}>
            <View style={[styles.cardProgressFill, { width: `${watchPct}%` }]} />
          </View>
        )}
      </TouchableOpacity>
    );
  }
);

interface VaultVideosModalProps {
  visible: boolean;
  onClose: () => void;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string) => void;
  onNotify: (msg: string) => void;
}

export const VaultVideosModal: React.FC<VaultVideosModalProps> = ({
  visible,
  onClose,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}) => {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [sortBy, setSortBy] = useState<VaultSort>('newest');
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [actionItem, setActionItem] = useState<VideoItem | null>(null);
  const [subtitleItem, setSubtitleItem] = useState<VideoItem | null>(null);
  const [uploadingDriveId, setUploadingDriveId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [vaultToast, setVaultToast] = useState<string | null>(null);
  const vaultToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const searchInputRef = useRef<TextInput | null>(null);

  const showVaultNotice = useCallback(
    (msg: string) => {
      if (vaultToastTimerRef.current) clearTimeout(vaultToastTimerRef.current);
      setVaultToast(msg);
      toastAnim.setValue(0);
      Animated.spring(toastAnim, { toValue: 1, tension: 150, friction: 15, useNativeDriver: true }).start();
      vaultToastTimerRef.current = setTimeout(() => {
        setVaultToast(null);
      }, 3600);
      onNotify(msg);
    },
    [onNotify, toastAnim]
  );

  useEffect(() => {
    return () => {
      if (vaultToastTimerRef.current) clearTimeout(vaultToastTimerRef.current);
    };
  }, []);

  const { transfers: liveSseTransfers, notificationsVersion } = useServerTransfers(visible);
  const prevNotifVersionRef = useRef(notificationsVersion);
  const activeVaultSubJobs = useMemo(
    () =>
      liveSseTransfers.filter(
        (t) =>
          t.source === 'SUBTITLE_AI' &&
          (t.source_type === 'vault' || Boolean(t.is_hidden)) &&
          ['QUEUED', 'DOWNLOADING', 'PROCESSING', 'UPLOADING'].includes(String(t.status || '').toUpperCase())
      ),
    [liveSseTransfers]
  );

  const toggleSelectId = useCallback((videoId: string) => {
    Haptics.selectionAsync().catch(() => {});
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }, []);
  const seqRef = useRef(0);

  const serverBase = getServerUrl();
  const authToken = getAuthToken();
  const offlineVideoIds = useCompletedDownloadVideoIds();
  const insets = useAndroidSafeInsets();

  const loadVaultVideos = useCallback(async (isRefresh = false) => {
    const seq = ++seqRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listMedia({
        page: 1,
        limit: 100,
        onlyHidden: true,
        search: search.trim() || undefined,
        verifyDrive: isRefresh,
      });
      if (seq !== seqRef.current) return;
      setVideos(res.items || []);
    } catch (err: unknown) {
      if (seq === seqRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load Vault videos');
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [search]);

  useEffect(() => {
    if (!visible) {
      setSelectMode(false);
      setSelectedIds(new Set());
      setActionItem(null);
      setSortSheetOpen(false);
      setSubtitleItem(null);
      return;
    }
    const timer = setTimeout(() => {
      loadVaultVideos(false);
    }, search.trim() ? 220 : 0);
    return () => clearTimeout(timer);
  }, [visible, search, loadVaultVideos]);

  // Refresh Vault cards automatically when a server subtitle/upload notification lands so CC badges appear live
  useEffect(() => {
    if (!visible) {
      prevNotifVersionRef.current = notificationsVersion;
      return;
    }
    if (notificationsVersion !== prevNotifVersionRef.current) {
      prevNotifVersionRef.current = notificationsVersion;
      loadVaultVideos(false);
    }
  }, [visible, notificationsVersion, loadVaultVideos]);

  const vaultStats = useMemo(() => {
    let totalBytes = 0;
    let readyCount = 0;
    let offlineCount = 0;
    let favCount = 0;
    let ccCount = 0;
    let driveCount = 0;
    for (const v of videos) {
      totalBytes += Number(v.file_size_bytes || 0);
      if (v.status === 'LOCAL_READY' || v.status === 'READY' || v.status === 'REMOTE_ONLY') readyCount += 1;
      if (offlineVideoIds.has(v.video_id)) offlineCount += 1;
      if (v.is_favorite) favCount += 1;
      if (v.has_subtitles) ccCount += 1;
      if (v.source === 'GDRIVE') driveCount += 1;
    }
    return { total: videos.length, totalBytes, readyCount, offlineCount, favCount, ccCount, driveCount };
  }, [videos, offlineVideoIds]);

  const displayedVideos = useMemo(() => {
    let list = videos;
    if (filter === 'subtitled') {
      list = videos.filter((v) => Boolean(v.has_subtitles));
    } else if (filter === 'drive') {
      list = videos.filter((v) => v.source === 'GDRIVE');
    } else if (filter === 'offline') {
      list = videos.filter((v) => offlineVideoIds.has(v.video_id));
    } else if (filter === 'favorites') {
      list = videos.filter((v) => Boolean(v.is_favorite));
    }
    const sorted = [...list];
    if (sortBy === 'title') {
      sorted.sort((a, b) => formatDisplayTitle(a.title).localeCompare(formatDisplayTitle(b.title)));
    } else if (sortBy === 'title_desc') {
      sorted.sort((a, b) => formatDisplayTitle(b.title).localeCompare(formatDisplayTitle(a.title)));
    } else if (sortBy === 'largest') {
      sorted.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));
    } else if (sortBy === 'smallest') {
      sorted.sort((a, b) => Number(a.file_size_bytes || 0) - Number(b.file_size_bytes || 0));
    } else if (sortBy === 'oldest') {
      sorted.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    } else {
      sorted.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }
    return sorted;
  }, [videos, filter, sortBy, offlineVideoIds]);

  const playVaultVideo = useCallback(
    async (v: VideoItem) => {
      setActionItem(null);
      const offline = await downloadManager.findOfflineCopy(v.video_id).catch(() => null);
      onClose();
      if (offline) {
        onNotify('Playing offline vault copy');
        onLaunchPlayer({
          uri: offline.fileUri,
          title: formatDisplayTitle(v.title),
          subtitle: 'Private Vault · Offline Copy',
          videoId: v.video_id,
          subtitleSource: { sourceType: 'vault', sourceId: v.video_id },
          resumeSeconds: Number(v.last_position_seconds || 0),
          durationSeconds: Number(v.duration_seconds || 0) || undefined,
          posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
          isLocalFile: true,
          isCloudStream: false,
          fileSizeBytes: Number(offline.totalBytes || offline.downloadedBytes || v.file_size_bytes || 0),
        });
        return;
      }

      const uri = api.getStreamUrl(v.video_id);
      const dlUrl = api.getDeviceDownloadUrl(v.video_id);
      const isCloudStream = v.status === 'REMOTE_ONLY' || (v.source === 'GDRIVE' && v.status !== 'LOCAL_READY');
      onLaunchPlayer({
        uri,
        title: formatDisplayTitle(v.title),
        subtitle: `Private Vault · ${v.resolution_tag || 'HD'} · ${formatBytes(v.file_size_bytes)}`,
        videoId: v.video_id,
        subtitleSource: { sourceType: 'vault', sourceId: v.video_id },
        resumeSeconds: Number(v.last_position_seconds || 0),
        durationSeconds: Number(v.duration_seconds || 0) || undefined,
        posterUrl: resolveAbsoluteUrl(serverBase, v.poster_url),
        width: v.width || null,
        height: v.height || null,
        isCloudStream,
        fileSizeBytes: Number(v.file_size_bytes || 0),
        downloadUrl: dlUrl,
        audioTracks: v.audio_tracks || [],
        subtitleTracks: v.subtitle_tracks || [],
      });
    },
    [serverBase, onClose, onLaunchPlayer, onNotify]
  );

  const handleToggleFavorite = useCallback(
    async (v: VideoItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const nextFav = !v.is_favorite;
      setVideos((prev) =>
        prev.map((x) => (x.video_id === v.video_id ? { ...x, is_favorite: nextFav } : x))
      );
      if (actionItem?.video_id === v.video_id) {
        setActionItem((prev) => (prev ? { ...prev, is_favorite: nextFav } : null));
      }
      try {
        await api.setMediaFlags(v.video_id, { is_favorite: nextFav });
      } catch {
        setVideos((prev) =>
          prev.map((x) => (x.video_id === v.video_id ? { ...x, is_favorite: !nextFav } : x))
        );
        showVaultNotice('Could not update favorite');
      }
    },
    [actionItem, showVaultNotice]
  );

  const handleDeleteVideo = useCallback(
    (v: VideoItem) => {
      Alert.alert(
        'Delete from Vault?',
        `Remove "${formatDisplayTitle(v.title)}" from your Private Vault server storage?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              setActionItem(null);
              try {
                await api.deleteMedia(v.video_id);
                setVideos((prev) => prev.filter((x) => x.video_id !== v.video_id));
                showVaultNotice('🗑️ Deleted from Private Vault');
              } catch (err: unknown) {
                showVaultNotice(err instanceof Error ? err.message : 'Delete failed');
              }
            },
          },
        ]
      );
    },
    [showVaultNotice]
  );

  const handleDownloadToPhone = useCallback(
    (v: VideoItem) => {
      setActionItem(null);
      const url = api.getDeviceDownloadUrl(v.video_id);
      const title = `${formatDisplayTitle(v.title)}.mp4`;
      onStartDownload(url, title);
      showVaultNotice(`⬇️ Downloading "${formatDisplayTitle(v.title)}" to phone`);
    },
    [onStartDownload, showVaultNotice]
  );

  const handleUploadToDrive = useCallback(
    async (v: VideoItem) => {
      setActionItem(null);
      setUploadingDriveId(v.video_id);
      try {
        const res = await api.uploadToDrive(v.video_id);
        if (res?.already_on_drive) {
          showVaultNotice(`✅ "${formatDisplayTitle(v.title)}" is already live on Google Drive`);
        } else {
          showVaultNotice(`☁️ Uploading "${formatDisplayTitle(v.title)}" to Google Drive`);
          loadVaultVideos(false);
        }
      } catch (err: unknown) {
        showVaultNotice(err instanceof Error ? err.message : 'Google Drive upload failed');
      } finally {
        setUploadingDriveId(null);
      }
    },
    [showVaultNotice, loadVaultVideos]
  );

  const handleMoveToMain = useCallback(
    async (v: VideoItem) => {
      setActionItem(null);
      try {
        await api.setMediaFlags(v.video_id, { is_hidden: false });
        setVideos((prev) => prev.filter((x) => x.video_id !== v.video_id));
        showVaultNotice(`✅ Moved "${formatDisplayTitle(v.title)}" to Main Library`);
      } catch (err: unknown) {
        showVaultNotice(err instanceof Error ? err.message : 'Could not move clip to Main Library');
      }
    },
    [showVaultNotice]
  );

  const handleCardPress = useCallback(
    (item: VideoItem) => {
      if (selectMode) toggleSelectId(item.video_id);
      else playVaultVideo(item);
    },
    [selectMode, toggleSelectId, playVaultVideo]
  );

  const handleCardLongPress = useCallback(
    (item: VideoItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      if (selectMode) toggleSelectId(item.video_id);
      else setActionItem(item);
    },
    [selectMode, toggleSelectId]
  );

  if (!visible) return null;

  const showSearchBar = searchOpen || search.length > 0;

  return (
    <LumioModal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      showInModalToast={false}
      onRequestClose={() => {
        if (subtitleItem) {
          setSubtitleItem(null);
          return;
        }
        if (actionItem) {
          setActionItem(null);
          return;
        }
        if (sortSheetOpen) {
          setSortSheetOpen(false);
          return;
        }
        if (selectMode) {
          setSelectMode(false);
          setSelectedIds(new Set());
          return;
        }
        onClose();
      }}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {/* Top Midnight Glass Vault Header with Ambient Violet Glow */}
        <View style={styles.topChrome}>
          <LinearFade colors={HEADER_AMBIENT_GLOW} style={StyleSheet.absoluteFill} />
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={onClose} style={styles.iconCircle} accessibilityLabel="Close Private Vault">
              <ArrowLeft size={18} color="#f8fafc" />
            </TouchableOpacity>

            <View style={styles.brandCenter}>
              <View style={styles.lockEmblem}>
                <Lock size={15} color="#d8b4fe" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.titleRow}>
                  <Text numberOfLines={1} style={styles.title}>
                    Velvet Vault
                  </Text>
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{videos.length}</Text>
                  </View>
                </View>
                <Text numberOfLines={1} style={styles.summaryMeta}>
                  {[
                    formatBytes(vaultStats.totalBytes),
                    vaultStats.ccCount > 0 ? `${vaultStats.ccCount} CC` : null,
                    vaultStats.driveCount > 0 ? `${vaultStats.driveCount} Drive` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  if (selectMode) {
                    setSelectMode(false);
                    setSelectedIds(new Set());
                  } else {
                    setSelectMode(true);
                  }
                }}
                style={[styles.iconCircle, selectMode && styles.iconCircleActive]}
                accessibilityLabel="Select multiple Vault videos"
              >
                <CheckSquare size={15} color={selectMode ? '#e9d5ff' : '#cbd5e1'} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setSortSheetOpen(true)}
                style={[styles.iconCircle, sortBy !== 'newest' && styles.iconCircleActive]}
                accessibilityLabel="Sort Vault videos"
              >
                <ArrowUpDown size={15} color={sortBy !== 'newest' ? '#e9d5ff' : '#cbd5e1'} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  if (showSearchBar && !search) {
                    setSearchOpen(false);
                  } else if (showSearchBar && search) {
                    setSearch('');
                    setSearchOpen(false);
                  } else {
                    setSearchOpen(true);
                    setTimeout(() => searchInputRef.current?.focus(), 60);
                  }
                }}
                style={[styles.iconCircle, showSearchBar && styles.iconCircleActive]}
                accessibilityLabel="Search Vault videos"
              >
                {showSearchBar ? <X size={16} color="#e9d5ff" /> : <Search size={16} color="#cbd5e1" />}
              </TouchableOpacity>
            </View>
          </View>

          {showSearchBar && (
            <View style={styles.searchBox}>
              <Search size={15} color="#c084fc" />
              <TextInput
                ref={searchInputRef}
                value={search}
                onChangeText={setSearch}
                placeholder="Search vault clips..."
                placeholderTextColor="#64748b"
                style={styles.searchInput}
              />
              {search.length > 0 && (
                <TouchableOpacity onPress={() => setSearch('')} hitSlop={8}>
                  <X size={15} color="#94a3b8" />
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Sleek Scrollable Filter Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollRow}
          >
            {(
              [
                { id: 'all', label: 'All Clips', count: vaultStats.total },
                { id: 'subtitled', label: 'CC', count: vaultStats.ccCount },
                { id: 'drive', label: 'Drive', count: vaultStats.driveCount },
                { id: 'offline', label: 'Offline', count: vaultStats.offlineCount },
                { id: 'favorites', label: 'Favorites', count: vaultStats.favCount },
              ] as const
            ).map(({ id, label, count }) => {
              const active = filter === id;
              return (
                <TouchableOpacity
                  key={id}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setFilter(id);
                  }}
                  style={[styles.filterPill, active && styles.filterPillActive]}
                  activeOpacity={0.82}
                >
                  <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                    {label}
                  </Text>
                  <View style={[styles.filterPillBadge, active && styles.filterPillBadgeActive]}>
                    <Text style={[styles.filterPillCount, active && styles.filterPillCountActive]}>
                      {count}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {selectMode && (
            <View style={styles.selectStrip}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  if (selectedIds.size === displayedVideos.length && displayedVideos.length > 0) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(displayedVideos.map((v) => v.video_id)));
                  }
                }}
                style={styles.selectAllBtn}
              >
                <CheckSquare size={13} color="#e9d5ff" />
                <Text style={styles.selectAllText}>
                  {selectedIds.size === displayedVideos.length && displayedVideos.length > 0
                    ? 'Deselect All'
                    : `Select All (${displayedVideos.length})`}
                </Text>
              </TouchableOpacity>
              <Text style={styles.selectCountText}>{selectedIds.size} selected</Text>
              <TouchableOpacity
                onPress={() => {
                  setSelectMode(false);
                  setSelectedIds(new Set());
                }}
                style={styles.selectDoneBtn}
              >
                <Text style={styles.selectDoneText}>Done</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Live Colab AI Subtitle Status Strip inside Vault */}
        {activeVaultSubJobs.length > 0 && (() => {
          const lead = activeVaultSubJobs[0];
          const pct = Math.min(100, Math.max(4, Math.round(Number(lead.percentage || 0))));
          return (
            <View style={styles.liveSubBanner}>
              <View style={styles.liveSubTop}>
                <ActivityIndicator size="small" color="#c4b5fd" />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.liveSubTitle}>
                    🔥 AI Subtitles · {activeVaultSubJobs.length} {activeVaultSubJobs.length === 1 ? 'clip' : 'clips'} running
                  </Text>
                  <Text numberOfLines={1} style={styles.liveSubMeta}>
                    {lead.stage || 'Running on Colab GPU...'}
                    {lead.gpu_tier ? ` · ${lead.gpu_tier}` : ''}
                  </Text>
                </View>
                <Text style={styles.liveSubPct}>{pct}%</Text>
              </View>
              <View style={styles.liveSubTrack}>
                <View style={[styles.liveSubFill, { width: `${pct}%` }]} />
              </View>
            </View>
          );
        })()}

        {/* Body */}
        {loading && videos.length === 0 ? (
          <PosterSkeletonGrid columns={2} count={6} aspectRatio={3 / 4} />
        ) : errorMsg && videos.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <Lock size={22} color="#c084fc" />
            </View>
            <Text style={styles.emptyTitle}>Couldn&apos;t load Vault</Text>
            <Text style={styles.emptySub}>{errorMsg}</Text>
            <TouchableOpacity onPress={() => loadVaultVideos(false)} style={styles.retryBtn}>
              <RefreshCw size={14} color="#09090b" />
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <FlatList
            data={displayedVideos}
            keyExtractor={(item) => item.video_id}
            numColumns={2}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={[
              styles.gridContent,
              selectMode && selectedIds.size > 0 && { paddingBottom: Math.max(insets.bottom + 104, 112) },
            ]}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={7}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadVaultVideos(true)}
                tintColor="#c084fc"
                colors={['#c084fc']}
                progressBackgroundColor="#121416"
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <View style={styles.emptyIconWrap}>
                  <Lock size={22} color="#c084fc" />
                </View>
                <Text style={styles.emptyTitle}>
                  {search.trim() || filter !== 'all' ? 'No matching Vault videos' : 'Your Private Vault is empty'}
                </Text>
                <Text style={styles.emptySub}>
                  {search.trim() || filter !== 'all'
                    ? 'Try clearing your search or switching back to All.'
                    : 'Videos you save to Cloud / Vault from RG, Browser, or Downloads will appear here privately.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <VaultClipCard
                item={item}
                serverBase={serverBase}
                authToken={authToken}
                isOffline={offlineVideoIds.has(item.video_id)}
                selectMode={selectMode}
                isSelected={selectedIds.has(item.video_id)}
                onPress={handleCardPress}
                onLongPress={handleCardLongPress}
                onToggleFavorite={handleToggleFavorite}
                onOpenMenu={setActionItem}
              />
            )}
          />
        )}

        {/* Floating Glass Bulk Action Dock when in Select Mode */}
        {selectMode && selectedIds.size > 0 && (() => {
          const selectedTargets = displayedVideos.filter((v) => selectedIds.has(v.video_id));
          const allSelectedSubtitled =
            selectedTargets.length > 0 && selectedTargets.every((v) => Boolean(v.has_subtitles));
          const runBulkSubtitleQueue = async (toQueue: VideoItem[], forceRegen: boolean, skippedInitial = 0) => {
            if (toQueue.length === 0) return;
            setBulkBusy('subtitles');
            setBulkProgress({ done: 0, total: toQueue.length });
            let queued = 0;
            let skipped = skippedInitial;
            let failed = 0;
            let lastErr = '';
            let completed = 0;
            const BATCH = 4;
            for (let i = 0; i < toQueue.length; i += BATCH) {
              const slice = toQueue.slice(i, i + BATCH);
              await Promise.all(
                slice.map(async (item) => {
                  try {
                    const res = await api.generateSubtitles({
                      source_type: 'vault',
                      source_id: item.video_id,
                      title: formatDisplayTitle(item.title),
                      language: 'en',
                      task: 'transcribe',
                      engine: 'auto',
                      force: forceRegen,
                    });
                    if (res.already_exists && !forceRegen) skipped += 1;
                    else queued += 1;
                  } catch (err: unknown) {
                    failed += 1;
                    if (!lastErr && err instanceof Error && err.message) lastErr = err.message;
                  } finally {
                    completed += 1;
                    setBulkProgress({ done: completed, total: toQueue.length });
                  }
                })
              );
            }
            setBulkBusy(null);
            setBulkProgress(null);
            setSelectedIds(new Set());
            setSelectMode(false);
            if (queued > 0) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            }
            const parts: string[] = [];
            if (queued > 0) parts.push(forceRegen ? `🔥 Regenerating ${queued} subtitle(s)` : `🔥 Queued ${queued} for subtitles`);
            if (skipped > 0) parts.push(`${skipped} already done`);
            if (failed > 0) parts.push(`${failed} failed`);
            showVaultNotice(
              parts.length > 0
                ? parts.join(' · ')
                : lastErr || 'Could not queue subtitles — check AI Compute in Admin'
            );
          };

          return (
          <View style={[styles.bulkBar, { bottom: Math.max(insets.bottom + 10, 18) }]}>
            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={() => {
                if (selectedTargets.length === 0) return;
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                const alreadySubtitled = selectedTargets.filter((v) => Boolean(v.has_subtitles));
                const missing = selectedTargets.filter((v) => !v.has_subtitles);
                if (missing.length === 0) {
                  // Every selected clip already has subtitles -> regenerate them immediately with force=true!
                  runBulkSubtitleQueue(selectedTargets, true, 0);
                  return;
                }
                if (alreadySubtitled.length > 0) {
                  Alert.alert(
                    'Generate Subtitles',
                    `${alreadySubtitled.length} of ${selectedTargets.length} selected clips already have subtitles.`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: `Only Missing (${missing.length})`,
                        onPress: () => runBulkSubtitleQueue(missing, false, alreadySubtitled.length),
                      },
                      {
                        text: `Regenerate All (${selectedTargets.length})`,
                        onPress: () => runBulkSubtitleQueue(selectedTargets, true, 0),
                      },
                    ]
                  );
                  return;
                }
                runBulkSubtitleQueue(missing, false, 0);
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(167,139,250,0.45)', backgroundColor: 'rgba(139,92,246,0.18)' }]}
            >
              {bulkBusy === 'subtitles' ? (
                <ActivityIndicator size="small" color="#ddd6fe" />
              ) : (
                <Captions size={15} color="#c4b5fd" />
              )}
              <Text style={[styles.bulkBtnText, { color: '#ede9fe' }]}>
                {bulkBusy === 'subtitles' && bulkProgress
                  ? `${bulkProgress.done}/${bulkProgress.total}`
                  : allSelectedSubtitled
                  ? 'Regenerate'
                  : 'Subtitles'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={async () => {
                if (selectedTargets.length === 0) return;
                setBulkBusy('drive');
                let started = 0;
                let alreadyLive = 0;
                let failed = 0;
                for (const item of selectedTargets) {
                  try {
                    const res = await api.uploadToDrive(item.video_id);
                    if (res?.already_on_drive) alreadyLive += 1;
                    else started += 1;
                  } catch {
                    failed += 1;
                  }
                }
                setBulkBusy(null);
                setSelectedIds(new Set());
                setSelectMode(false);
                loadVaultVideos(false);
                const parts: string[] = [];
                if (started > 0) parts.push(`☁️ Uploading ${started} to Drive`);
                if (alreadyLive > 0) parts.push(`${alreadyLive} already live on Drive`);
                if (failed > 0) parts.push(`${failed} failed`);
                showVaultNotice(parts.join(' · ') || 'Drive upload failed');
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(56,189,248,0.4)', backgroundColor: 'rgba(56,189,248,0.15)' }]}
            >
              <CloudUpload size={15} color="#7dd3fc" />
              <Text style={[styles.bulkBtnText, { color: '#e0f2fe' }]}>
                {bulkBusy === 'drive' ? '...' : 'To Drive'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={async () => {
                const ids = Array.from(selectedIds);
                setBulkBusy('main');
                const succeeded = new Set<string>();
                for (const id of ids) {
                  try {
                    await api.setMediaFlags(id, { is_hidden: false });
                    succeeded.add(id);
                  } catch {}
                }
                setBulkBusy(null);
                setSelectedIds(new Set());
                setSelectMode(false);
                if (succeeded.size > 0) {
                  setVideos((prev) => prev.filter((x) => !succeeded.has(x.video_id)));
                }
                showVaultNotice(
                  succeeded.size > 0
                    ? `✅ Allowed ${succeeded.size} clip(s) on Main App`
                    : 'Could not move selected clips'
                );
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(52,211,153,0.4)', backgroundColor: 'rgba(16,185,129,0.14)' }]}
            >
              <Globe size={15} color="#6ee7b7" />
              <Text numberOfLines={1} style={[styles.bulkBtnText, { color: '#d1fae5' }]}>Main</Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(bulkBusy)}
              onPress={() => {
                const ids = Array.from(selectedIds);
                Alert.alert(
                  `Delete ${ids.length} Vault clips?`,
                  'This permanently removes the selected clips from your Private Vault server storage.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete All',
                      style: 'destructive',
                      onPress: async () => {
                        setBulkBusy('delete');
                        const removed = new Set<string>();
                        for (const id of ids) {
                          try {
                            await api.deleteMedia(id);
                            removed.add(id);
                          } catch {}
                        }
                        setBulkBusy(null);
                        setSelectedIds(new Set());
                        setSelectMode(false);
                        if (removed.size > 0) {
                          setVideos((prev) => prev.filter((x) => !removed.has(x.video_id)));
                        }
                        showVaultNotice(
                          removed.size > 0
                            ? `🗑️ Deleted ${removed.size} clip(s) from Vault`
                            : 'Could not delete selected clips'
                        );
                      },
                    },
                  ]
                );
              }}
              style={[styles.bulkBtn, { borderColor: 'rgba(251,113,133,0.42)', backgroundColor: 'rgba(244,63,94,0.15)' }]}
            >
              <Trash2 size={15} color="#fda4af" />
              <Text numberOfLines={1} style={[styles.bulkBtnText, { color: '#fecdd3' }]}>Delete</Text>
            </TouchableOpacity>
          </View>
          );
        })()}

        {/* In-Modal Floating Toast (never hidden underneath Android Modal window) */}
        {vaultToast && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.vaultToast,
              {
                bottom:
                  selectMode && selectedIds.size > 0
                    ? Math.max(insets.bottom + 84, 92)
                    : Math.max(insets.bottom + 18, 26),
                opacity: toastAnim,
                transform: [
                  {
                    translateY: toastAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [16, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <Text style={styles.vaultToastText}>{vaultToast}</Text>
          </Animated.View>
        )}

        <VaultActionSheets
          actionItem={actionItem}
          sortSheetOpen={sortSheetOpen}
          sortBy={sortBy}
          sortOptions={VAULT_SORT_OPTIONS}
          uploadingDriveId={uploadingDriveId}
          bottomInset={insets.bottom}
          serverBase={serverBase}
          authToken={authToken}
          onCloseAction={() => setActionItem(null)}
          onPlay={playVaultVideo}
          onOpenSubtitles={setSubtitleItem}
          onDownloadOffline={handleDownloadToPhone}
          onUploadToDrive={handleUploadToDrive}
          onMoveToMain={handleMoveToMain}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDeleteVideo}
          onCloseSort={() => setSortSheetOpen(false)}
          onSelectSort={setSortBy}
        />
        <GenerateSubtitlesSheet
          visible={Boolean(subtitleItem)}
          sourceType="vault"
          sourceId={subtitleItem?.video_id || ''}
          title={subtitleItem ? formatDisplayTitle(subtitleItem.title) : 'Vault Video'}
          onTracksUpdated={(nextTracks) => {
            const targetId = subtitleItem?.video_id;
            if (!targetId) return;
            const hasSubs = nextTracks.length > 0;
            setVideos((prev) =>
              prev.map((v) => (v.video_id === targetId ? { ...v, has_subtitles: hasSubs } : v))
            );
          }}
          onClose={() => setSubtitleItem(null)}
          onNotify={showVaultNotice}
        />
      </View>
    </LumioModal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: MIDNIGHT.bg },
  topChrome: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  lockEmblem: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.44)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    color: '#c084fc',
    fontSize: 9,
    fontFamily: FONTS.extrabold,
    letterSpacing: 1.5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  title: {
    color: MIDNIGHT.textPrimary,
    fontSize: 20,
    fontFamily: FONTS.extrabold,
    letterSpacing: -0.4,
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.42)',
  },
  countPillText: {
    color: '#e9d5ff',
    fontSize: 10.5,
    fontFamily: FONTS.extrabold,
    ...TABULAR_NUMS,
  },
  summaryMeta: {
    color: MIDNIGHT.textMuted,
    fontSize: 10.5,
    fontFamily: FONTS.semibold,
    marginTop: 1,
    ...TABULAR_NUMS,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: MIDNIGHT.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleActive: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderColor: 'rgba(192, 132, 252, 0.5)',
  },
  selectStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  selectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.45)',
  },
  selectAllText: { color: '#ede9fe', fontSize: 11.5, fontFamily: FONTS.bold },
  selectCountText: { color: '#cbd5e1', fontSize: 11.5, fontFamily: FONTS.semibold, flex: 1, textAlign: 'center' },
  selectDoneBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  selectDoneText: { color: '#f8fafc', fontSize: 11.5, fontFamily: FONTS.bold },
  cardSelected: {
    borderColor: '#a78bfa',
    borderWidth: 2,
  },
  selectCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.8,
    borderColor: 'rgba(255,255,255,0.75)',
    backgroundColor: 'rgba(9,10,12,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectCircleActive: {
    backgroundColor: '#a78bfa',
    borderColor: '#ddd6fe',
  },
  bulkBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 22,
    backgroundColor: 'rgba(15,17,22,0.96)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  bulkBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  bulkBtnText: { fontSize: 11, fontFamily: FONTS.bold },
  liveSubBanner: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(139,92,246,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    gap: 8,
  },
  liveSubTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  liveSubTitle: {
    color: '#f5f3ff',
    fontSize: 12,
    fontFamily: FONTS.extrabold,
  },
  liveSubMeta: {
    color: '#c4b5fd',
    fontSize: 10.5,
    fontFamily: FONTS.medium,
    marginTop: 1,
  },
  liveSubPct: {
    color: '#ede9fe',
    fontSize: 12,
    fontFamily: FONTS.extrabold,
    ...TABULAR_NUMS,
  },
  liveSubTrack: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  liveSubFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#a78bfa',
  },
  vaultToast: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '90%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(18,21,28,0.97)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.52)',
    elevation: 18,
    shadowColor: '#000000',
    shadowOpacity: 0.65,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    zIndex: 80,
  },
  vaultToastText: {
    color: '#f8fafc',
    fontSize: 12,
    fontFamily: FONTS.bold,
    textAlign: 'center',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    borderRadius: 999,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.4)',
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    color: MIDNIGHT.textPrimary,
    fontSize: 13.5,
    fontFamily: FONTS.medium,
  },
  filterScrollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 1,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
  },
  filterPillActive: {
    backgroundColor: 'rgba(168, 85, 247, 0.24)',
    borderColor: 'rgba(216, 180, 254, 0.58)',
  },
  filterPillText: {
    color: '#a1a1aa',
    fontSize: 12,
    fontFamily: FONTS.semibold,
  },
  filterPillTextActive: {
    color: '#faf5ff',
    fontFamily: FONTS.extrabold,
  },
  filterPillBadge: {
    minWidth: 20,
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
  },
  filterPillBadgeActive: {
    backgroundColor: 'rgba(216, 180, 254, 0.25)',
  },
  filterPillCount: {
    color: '#94a3b8',
    fontSize: 10,
    fontFamily: FONTS.bold,
    ...TABULAR_NUMS,
  },
  filterPillCountActive: {
    color: '#f3e8ff',
    fontFamily: FONTS.extrabold,
  },
  driveInlineDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridContent: {
    padding: 14,
    paddingBottom: 32,
  },
  gridRow: {
    gap: 12,
    marginBottom: 12,
  },
  card: {
    flex: 1,
    maxWidth: '48.5%',
    aspectRatio: 3 / 4,
    borderRadius: 18,
    backgroundColor: MIDNIGHT.surface,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.22)',
    position: 'relative',
  },
  posterImg: { width: '100%', height: '100%' },
  posterFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MIDNIGHT.surfaceElevated,
  },
  cardTopRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  cardTopLeft: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cardTopRight: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  offlineBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(52, 211, 153, 0.92)',
  },
  offlineBadgeText: {
    color: '#042f2e',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  statusBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(229,231,235, 0.88)',
  },
  statusBadgeText: {
    color: '#090a0b',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  resBadge: {
    paddingHorizontal: 6.5,
    paddingVertical: 2.5,
    borderRadius: 7,
    backgroundColor: 'rgba(139, 92, 246, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(233, 213, 255, 0.35)',
  },
  resBadgeText: {
    color: '#ffffff',
    fontSize: 8.5,
    fontFamily: FONTS.extrabold,
  },
  cardIconBtn: {
    width: 27,
    height: 27,
    borderRadius: 14,
    backgroundColor: 'rgba(9, 10, 11, 0.68)',
    borderWidth: 1,
    borderColor: 'rgba(248, 250, 252, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardIconBtnFav: {
    backgroundColor: 'rgba(244, 63, 94, 0.3)',
    borderColor: 'rgba(251, 113, 133, 0.58)',
  },
  cardBottom: {
    position: 'absolute',
    left: 9,
    right: 9,
    bottom: 9,
    gap: 5,
  },
  cardTitle: {
    color: MIDNIGHT.textPrimary,
    fontSize: 12.5,
    fontFamily: FONTS.bold,
    lineHeight: 16,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardMeta: {
    color: MIDNIGHT.textSecondary,
    fontSize: 10.5,
    fontFamily: FONTS.semibold,
    ...TABULAR_NUMS,
  },
  durPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(9, 10, 11, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  durPillText: {
    color: MIDNIGHT.textPrimary,
    fontSize: 9.5,
    fontFamily: FONTS.bold,
    ...TABULAR_NUMS,
  },
  ccBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(124,58,237,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,254,0.5)',
  },
  ccBadgeText: {
    color: '#f5f3ff',
    fontSize: 9,
    fontFamily: FONTS.bold,
    letterSpacing: 0.3,
  },
  driveBadge: {
    width: 20,
    height: 18,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  cardProgressFill: {
    height: '100%',
    backgroundColor: '#c084fc',
  },
  emptyCard: {
    margin: 16,
    marginTop: 28,
    padding: 26,
    borderRadius: 22,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.3)',
    alignItems: 'center',
    gap: 10,
  },
  emptyIconWrap: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(139, 92, 246, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    color: MIDNIGHT.textPrimary,
    fontSize: 16,
    fontFamily: FONTS.extrabold,
  },
  emptySub: {
    color: MIDNIGHT.textMuted,
    fontSize: 12.5,
    fontFamily: FONTS.medium,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    height: 40,
    borderRadius: 999,
    backgroundColor: '#c084fc',
    marginTop: 6,
  },
  retryText: {
    color: '#09090b',
    fontSize: 12.5,
    fontFamily: FONTS.extrabold,
  },
});
