import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import {
  Bell,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDownload,
  Download,
  Film,
  Link2,
  Lock,
  Pause,
  Play,
  RotateCw,
  Share2,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react-native';
import { LocalDownloadItem, PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { getServerUrl } from '../services/serverConfig';
import { ServerNotificationsModal } from '../components/ServerNotificationsModal';
import { useDownloads } from '../services/downloadManager';
import {
  ensureLocalVideoThumb,
  getCachedLocalThumb,
  hasFailedLocalThumb,
  isThumbnailCandidateUri,
} from '../services/localThumbCache';
import { useServerTransfers } from '../services/transferStream';
import { extractSubtitleSourceFromUrl } from '../utils/downloadQueue';
import { formatBytes, formatDisplayTitle, formatEta, formatSpeed, parseMagnetLink } from '../utils/format';
import { compileTransferPacks } from '../utils/transferGrouping';
import { FONTS, TABULAR_NUMS } from '../theme/typography';

interface DownloadsScreenProps {
  isActive?: boolean;
  canVault?: boolean;
  initialSubTab?: { subTab: 'phone' | 'server'; nonce: number } | null;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onNotify: (msg: string) => void;
}

function sanitizeStageText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\(\s*\)/g, '')
    .replace(/\s*·\s*(?=$|\))/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const DownloadsScreen: React.FC<DownloadsScreenProps> = React.memo(({
  isActive = true,
  canVault = false,
  initialSubTab = null,
  onLaunchPlayer,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'phone' | 'server'>(initialSubTab?.subTab || 'phone');
  const [pasteUrl, setPasteUrl] = useState('');
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});
  const [localThumbs, setLocalThumbs] = useState<Record<string, string>>({});
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [refreshingQueue, setRefreshingQueue] = useState(false);
  const [savingCloudIds, setSavingCloudIds] = useState<Record<string, boolean>>({});
  const [savedCloudIds, setSavedCloudIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab.subTab);
    }
  }, [initialSubTab?.nonce, initialSubTab]);
  const {
    transfers: serverTransfers,
    connectionState,
    notificationsVersion,
    refresh: loadServerTransfers,
  } = useServerTransfers(isActive);
  const compiledServerTransfers = useMemo(
    () => compileTransferPacks(serverTransfers.filter((t) => t.source !== 'SUBTITLE_AI')),
    [serverTransfers]
  );

  useEffect(() => {
    if (!isActive) return;
    api
      .getServerNotifications(canVault, 1)
      .then((res) => setUnreadNotifs(Number(res.unread_count || 0)))
      .catch(() => {});
  }, [isActive, canVault, notificationsVersion]);

  const {
    items: localItems,
    startDownload,
    pauseDownload,
    resumeDownload,
    pauseAll,
    resumeAll,
    retryDownload,
    deleteDownload,
    shareDownload,
  } = useDownloads();

  const completedThumbKey = useMemo(
    () =>
      localItems
        .filter((it) => it.status === 'completed' && it.fileUri && isThumbnailCandidateUri(it.fileUri))
        .map((it) => `${it.id}:${it.fileUri}`)
        .join('|'),
    [localItems]
  );

  useEffect(() => {
    if (!isActive || subTab !== 'phone' || !completedThumbKey) return;
    let cancelled = false;
    const pairs = completedThumbKey.split('|').filter(Boolean);
    pairs.forEach((pair) => {
      const sep = pair.indexOf(':');
      if (sep <= 0) return;
      const id = pair.slice(0, sep);
      const uri = pair.slice(sep + 1);
      if (!uri || hasFailedLocalThumb(id)) return;
      const cached = getCachedLocalThumb(id);
      if (cached) {
        setLocalThumbs((prev) => (prev[id] === cached ? prev : { ...prev, [id]: cached }));
        return;
      }
      ensureLocalVideoThumb(id, uri).then((thumbUri) => {
        if (!cancelled && thumbUri) {
          setLocalThumbs((prev) => (prev[id] === thumbUri ? prev : { ...prev, [id]: thumbUri }));
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isActive, subTab, completedThumbKey]);

  const phoneSummary = useMemo(() => {
    const saved = localItems.filter((item) => item.status === 'completed');
    const active = localItems.filter((item) => item.status === 'downloading');
    const queued = localItems.filter((item) => item.status === 'queued');
    const paused = localItems.filter((item) => item.status === 'paused');
    const totalSavedBytes = saved.reduce(
      (acc, item) => acc + (item.totalBytes || item.downloadedBytes || 0),
      0
    );
    return {
      savedCount: saved.length,
      activeCount: active.length,
      queuedCount: queued.length,
      pausedCount: paused.length,
      totalSavedBytes,
    };
  }, [localItems]);

  const handleQuickAdd = async () => {
    const clean = pasteUrl.trim();
    if (!clean) return;
    const magnet = parseMagnetLink(clean);
    if (magnet.isTorrent) {
      try {
        const res = await api.downloadCatalogStream({
          infohash: magnet.infohash,
          title: magnet.title || undefined,
          sources: magnet.sources,
        });
        setPasteUrl('');
        setSubTab('server');
        loadServerTransfers();
        onNotify(res.message || 'Torrent queued on server');
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Unable to queue torrent');
      }
      return;
    }
    if (subTab === 'server') {
      try {
        await api.ingestUrl(clean, undefined, undefined, { isHidden: canVault });
        setPasteUrl('');
        setSubTab('server');
        loadServerTransfers();
        onNotify(canVault ? 'Saved to Private Vault' : 'Queued for download');
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Unable to connect');
      }
      return;
    }
    if (!/^https?:\/\//i.test(clean)) {
      onNotify('Enter a valid http:// or https:// link');
      return;
    }
    const guessTitle = clean.split('/').pop()?.split('?')[0] || 'Download.mp4';
    setPasteUrl('');
    try {
      await startDownload(clean, guessTitle);
      onNotify(`Downloading "${guessTitle}"`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleSaveDownloadToCloud = useCallback(
    async (item: LocalDownloadItem) => {
      if (savingCloudIds[item.id] || savedCloudIds[item.id]) return;
      setSavingCloudIds((prev) => ({ ...prev, [item.id]: true }));
      try {
        if (item.status === 'completed' && item.fileUri) {
          await api.uploadLocalFile(item.fileUri, item.title, { isHidden: canVault });
          setSavedCloudIds((prev) => ({ ...prev, [item.id]: true }));
          loadServerTransfers();
          onNotify(canVault ? 'Uploaded to Private Vault' : 'Saved to Server Cloud');
        } else if (item.url && /^https?:\/\//i.test(item.url)) {
          const cookieStr = await nativeBrowserBridge.getCookiesForUrl(item.url).catch(() => '');
          const mergedHeaders: Record<string, string> = { ...(item.headers || {}) };
          if (cookieStr) mergedHeaders.Cookie = cookieStr;
          await api.ingestUrl(item.url, item.title, mergedHeaders, { isHidden: canVault });
          setSavedCloudIds((prev) => ({ ...prev, [item.id]: true }));
          loadServerTransfers();
          onNotify(canVault ? 'Queued to Private Vault' : 'Queued in Cloud Queue');
        } else {
          onNotify('Cannot save this item to cloud');
        }
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Save to cloud failed');
      } finally {
        setSavingCloudIds((prev) => ({ ...prev, [item.id]: false }));
      }
    },
    [savingCloudIds, savedCloudIds, canVault, loadServerTransfers, onNotify]
  );

  const serverBaseNorm = getServerUrl().replace(/\/+$/, '');

  return (
    <View style={styles.root}>
      {/* Compact Editorial Header + Segmented Pill Switcher */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <View style={styles.headerTitleGroup}>
            <Text style={styles.title}>Queue</Text>
            <View style={styles.liveChip}>
              <View
                style={[
                  styles.liveDot,
                  {
                    backgroundColor:
                      connectionState === 'live'
                        ? '#34d399'
                        : connectionState === 'polling'
                        ? '#fbbf24'
                        : '#64748b',
                  },
                ]}
              />
              <Text style={styles.liveChipText}>
                {connectionState === 'live'
                  ? 'Live'
                  : connectionState === 'polling'
                  ? 'Syncing'
                  : 'Offline'}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={() => setNotifOpen(true)}
            activeOpacity={0.85}
            style={styles.notifBellBtn}
            accessibilityLabel="Server Notifications"
          >
            <Bell size={17} color={unreadNotifs > 0 ? '#c4b5fd' : '#cbd5e1'} />
            {unreadNotifs > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeText}>{unreadNotifs > 99 ? '99+' : unreadNotifs}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.segmentRail}>
          <TouchableOpacity
            onPress={() => setSubTab('phone')}
            activeOpacity={0.85}
            style={[styles.segmentTab, subTab === 'phone' && styles.segmentTabPhoneActive]}
          >
            <Smartphone size={14} color={subTab === 'phone' ? '#7dd3fc' : '#94a3b8'} />
            <Text style={[styles.segmentLabel, subTab === 'phone' && styles.segmentLabelPhoneActive]}>
              On Phone
            </Text>
            <View style={[styles.segmentBadge, subTab === 'phone' && styles.segmentBadgePhoneActive]}>
              <Text style={[styles.segmentBadgeText, subTab === 'phone' && styles.segmentBadgeTextPhoneActive]}>
                {localItems.length}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setSubTab('server')}
            activeOpacity={0.85}
            style={[styles.segmentTab, subTab === 'server' && styles.segmentTabCloudActive]}
          >
            <CloudDownload size={14} color={subTab === 'server' ? '#c4b5fd' : '#94a3b8'} />
            <Text style={[styles.segmentLabel, subTab === 'server' && styles.segmentLabelCloudActive]}>
              Cloud Queue
            </Text>
            <View style={[styles.segmentBadge, subTab === 'server' && styles.segmentBadgeCloudActive]}>
              <Text style={[styles.segmentBadgeText, subTab === 'server' && styles.segmentBadgeTextCloudActive]}>
                {compiledServerTransfers.length}
              </Text>
            </View>
          </TouchableOpacity>
        </View>
      </View>

      {/* Sleek Quick Paste URL / Magnet Bar */}
      <View style={styles.pasteRow}>
        <View style={styles.pasteBox}>
          <Link2 size={14} color={subTab === 'server' ? '#a78bfa' : '#38bdf8'} />
          <TextInput
            value={pasteUrl}
            onChangeText={setPasteUrl}
            onSubmitEditing={handleQuickAdd}
            placeholder={subTab === 'server' ? 'Paste video URL or magnet link...' : 'Paste direct link to save offline...'}
            placeholderTextColor="#64748b"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            style={styles.pasteInput}
          />
          {pasteUrl.length > 0 && (
            <TouchableOpacity onPress={() => setPasteUrl('')} hitSlop={6}>
              <X size={14} color="#94a3b8" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          onPress={handleQuickAdd}
          activeOpacity={0.85}
          style={[styles.addBtn, subTab === 'server' ? styles.addBtnCloud : styles.addBtnPhone]}
        >
          <Download size={14} color="#090a0c" />
          <Text style={styles.addBtnText}>Add</Text>
        </TouchableOpacity>
      </View>

      {subTab === 'phone' ? (
        <FlatList
          data={localItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews
          ListHeaderComponent={
            localItems.length > 0 ? (
              <View style={styles.summaryBanner}>
                <View style={styles.summaryLeft}>
                  <View style={styles.summaryIcon}>
                    <Smartphone size={14} color="#34d399" />
                  </View>
                  <Text numberOfLines={1} style={[styles.summaryText, { flexShrink: 1 }]}>
                    {phoneSummary.savedCount} saved offline · {formatBytes(phoneSummary.totalSavedBytes)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {phoneSummary.activeCount + phoneSummary.queuedCount > 0 ? (
                    <TouchableOpacity onPress={pauseAll} style={styles.summaryActivePill}>
                      <Text style={styles.summaryActiveText}>Pause All</Text>
                    </TouchableOpacity>
                  ) : null}
                  {phoneSummary.pausedCount > 0 ? (
                    <TouchableOpacity
                      onPress={resumeAll}
                      style={[styles.summaryActivePill, { backgroundColor: 'rgba(52,211,153,0.16)', borderColor: 'rgba(52,211,153,0.35)' }]}
                    >
                      <Text style={[styles.summaryActiveText, { color: '#6ee7b7' }]}>Resume All</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconCircle}>
                <Smartphone size={26} color="#34d399" />
              </View>
              <Text style={styles.emptyTitle}>No offline downloads</Text>
              <Text style={styles.emptySub}>
                Paste a link above or tap Download on any movie, Drive file, or browser video.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct =
              item.status === 'completed'
                ? 100
                : item.totalBytes > 0
                ? Math.min(100, (item.downloadedBytes / item.totalBytes) * 100)
                : 0;
            const thumbUri = localThumbs[item.id] || getCachedLocalThumb(item.id);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  {item.status === 'completed' && (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() =>
                        onLaunchPlayer({
                          uri: item.fileUri,
                          title: item.title,
                          subtitle: item.hasOfflineTranscript ? 'Offline Playback · CC Ready' : 'Offline Playback',
                          videoId: item.videoId,
                          subtitleSource: item.subtitleSource || extractSubtitleSourceFromUrl(item.url) || undefined,
                          isLocalFile: true,
                        })
                      }
                      style={styles.thumbBox}
                    >
                      {thumbUri ? (
                        <Image source={{ uri: thumbUri }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" />
                      ) : (
                        <Film size={20} color="#64748b" />
                      )}
                      <View style={styles.thumbPlayBadge}>
                        <Play size={11} color="#ffffff" fill="#ffffff" />
                      </View>
                      {item.hasOfflineTranscript ? (
                        <View style={styles.thumbCcBadge}>
                          <Captions size={9} color="#f5f3ff" />
                        </View>
                      ) : null}
                    </TouchableOpacity>
                  )}
                  <View style={styles.cardHeaderBody}>
                    <View style={styles.cardTop}>
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {item.title}
                      </Text>
                      <Text style={styles.pctText}>{Math.round(pct)}%</Text>
                    </View>

                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          item.status === 'completed'
                            ? styles.progressFillDone
                            : item.status === 'failed'
                            ? styles.progressFillError
                            : item.status === 'paused'
                            ? styles.progressFillPaused
                            : styles.progressFillPhone,
                          { width: `${pct}%` },
                        ]}
                      />
                    </View>
                  </View>
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {item.totalBytes > 0
                      ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`
                      : formatBytes(item.downloadedBytes)}
                  </Text>
                  <View
                    style={[
                      styles.statusPill,
                      item.status === 'completed'
                        ? styles.statusCompleted
                        : item.status === 'failed'
                        ? styles.statusFailed
                        : item.status === 'queued'
                        ? styles.statusQueued
                        : item.status === 'paused'
                        ? styles.statusPaused
                        : styles.statusActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        item.status === 'completed'
                          ? { color: '#6ee7b7' }
                          : item.status === 'failed'
                          ? { color: '#fca5a5' }
                          : item.status === 'paused'
                          ? { color: '#fcd34d' }
                          : item.status === 'queued'
                          ? { color: '#d8b4fe' }
                          : { color: '#7dd3fc' },
                      ]}
                      numberOfLines={1}
                    >
                      {item.status === 'completed'
                        ? 'Saved Offline'
                        : item.status === 'queued'
                        ? 'Queued'
                        : item.status === 'paused'
                        ? 'Paused'
                        : item.status === 'failed'
                        ? item.error || 'Failed'
                        : [formatSpeed(item.speedBps), formatEta(item.etaSeconds)].filter(Boolean).join(' · ') || 'Downloading'}
                    </Text>
                  </View>
                </View>

                <View style={styles.actionRow}>
                  {item.status === 'completed' && (
                    <>
                      <TouchableOpacity
                        onPress={() =>
                          onLaunchPlayer({
                            uri: item.fileUri,
                            title: item.title,
                            subtitle: item.hasOfflineTranscript ? 'Offline Playback · CC Ready' : 'Offline Playback',
                            videoId: item.videoId,
                            subtitleSource: item.subtitleSource || extractSubtitleSourceFromUrl(item.url) || undefined,
                            isLocalFile: true,
                          })
                        }
                        style={styles.primaryPill}
                      >
                        <Play size={13} color="#09090b" />
                        <Text style={styles.primaryPillText}>Play Offline</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => shareDownload(item.id)} style={styles.secondaryPill}>
                        <Share2 size={13} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>Share</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  {(item.status === 'downloading' || item.status === 'queued') && (
                    <TouchableOpacity onPress={() => pauseDownload(item.id)} style={styles.secondaryPill}>
                      <Pause size={13} color="#fafafa" />
                      <Text style={styles.secondaryPillText}>Pause</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === 'paused' && (
                    <TouchableOpacity onPress={() => resumeDownload(item.id)} style={styles.primaryPill}>
                      <Play size={13} color="#09090b" />
                      <Text style={styles.primaryPillText}>Resume</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === 'failed' && (
                    <TouchableOpacity onPress={() => retryDownload(item.id)} style={styles.primaryPill}>
                      <RotateCw size={13} color="#09090b" />
                      <Text style={styles.primaryPillText}>Retry</Text>
                    </TouchableOpacity>
                  )}
                  {!item.videoId &&
                    item.status !== 'failed' &&
                    (!serverBaseNorm || !item.url.startsWith(serverBaseNorm)) && (
                      <TouchableOpacity
                        disabled={Boolean(savingCloudIds[item.id] || savedCloudIds[item.id])}
                        onPress={() => handleSaveDownloadToCloud(item)}
                        style={[
                          styles.cloudSavePill,
                          savedCloudIds[item.id] && styles.cloudSavedPill,
                        ]}
                      >
                        {savingCloudIds[item.id] ? (
                          <ActivityIndicator size="small" color="#c4b5fd" />
                        ) : savedCloudIds[item.id] ? (
                          <Check size={13} color="#6ee7b7" />
                        ) : (
                          <Cloud size={13} color="#c4b5fd" />
                        )}
                        <Text
                          style={[
                            styles.cloudSavePillText,
                            savedCloudIds[item.id] && { color: '#6ee7b7' },
                          ]}
                        >
                          {savingCloudIds[item.id]
                            ? 'Saving...'
                            : savedCloudIds[item.id]
                            ? 'Saved to Cloud'
                            : 'Save to Cloud'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert('Delete Offline Download', `Remove "${item.title}" from phone storage?`, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete', style: 'destructive', onPress: () => deleteDownload(item.id) },
                      ])
                    }
                    style={styles.secondaryPill}
                  >
                    <Trash2 size={13} color="#f87171" />
                    <Text style={[styles.secondaryPillText, { color: '#f87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <FlatList
          data={compiledServerTransfers}
          keyExtractor={(item, idx) => item.id || item.videoIds?.[0] || String(idx)}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews
          refreshControl={
            <RefreshControl
              refreshing={refreshingQueue}
              onRefresh={async () => {
                setRefreshingQueue(true);
                try {
                  await loadServerTransfers();
                } finally {
                  setRefreshingQueue(false);
                }
              }}
              tintColor="#38bdf8"
              colors={['#38bdf8']}
            />
          }
          ListHeaderComponent={(() => {
            const finishedCount = compiledServerTransfers.filter((t) =>
              ['LOCAL_READY', 'READY', 'FAILED', 'CANCELLED'].includes(String(t.status || '').toUpperCase())
            ).length;
            return (
              <View style={styles.cloudHeaderRow}>
                <View style={styles.sseStatusPill}>
                  <View
                    style={[
                      styles.liveDot,
                      {
                        backgroundColor:
                          connectionState === 'live'
                            ? '#34d399'
                            : connectionState === 'polling'
                            ? '#fbbf24'
                            : '#64748b',
                      },
                    ]}
                  />
                  <Text style={styles.sseStatusText}>
                    {connectionState === 'live'
                      ? 'Live Sync'
                      : connectionState === 'polling'
                      ? 'Syncing'
                      : 'Pull to refresh'}
                  </Text>
                </View>
                {finishedCount > 0 ? (
                  <TouchableOpacity
                    onPress={async () => {
                      await api.clearFinishedTransfers(canVault).catch(() => {});
                      loadServerTransfers();
                    }}
                    style={styles.clearBtn}
                  >
                    <Text style={styles.secondaryPillText}>Clear Finished ({finishedCount})</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })()}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={[styles.emptyIconCircle, styles.emptyIconCloud]}>
                <CloudDownload size={26} color="#a78bfa" />
              </View>
              <Text style={styles.emptyTitle}>Cloud queue is clear</Text>
              <Text style={styles.emptySub}>
                Paste a video or magnet link above, or queue titles from Explore &amp; Drive.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const pct = Math.min(100, Math.max(0, Number(item.percentage || 0)));
            const isTorrent = item.isTorrent;
            const seeds = Math.max(0, Number(item.seeds ?? 0));
            const leechers = Math.max(0, Number(item.leechers ?? 0));
            const activeIds = item.children
              .filter((c) => ['QUEUED', 'DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED'].includes(c.status))
              .map((c) => c.video_id || c.id || '')
              .filter(Boolean);
            const isHiddenItem = item.children.some((c) => Boolean(c.is_hidden));
            const targetIds = activeIds.length > 0 ? activeIds : item.videoIds;
            const isExpanded = Boolean(expandedPacks[item.id]);
            return (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text numberOfLines={1} style={[styles.cardTitle, { flexShrink: 1 }]}>
                      {formatDisplayTitle(item.title || item.id)}
                    </Text>
                    {isHiddenItem && (
                      <View style={styles.vaultPill}>
                        <Lock size={9} color="#ddd6fe" />
                        <Text style={styles.vaultPillText}>VAULT</Text>
                      </View>
                    )}
                    {item.isPack && (
                      <TouchableOpacity
                        onPress={() => setExpandedPacks((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                        style={styles.packBadge}
                      >
                        <Text style={styles.packBadgeText}>{item.children.length} eps</Text>
                        {isExpanded ? <ChevronUp size={11} color="#f3f4f6" /> : <ChevronDown size={11} color="#f3f4f6" />}
                      </TouchableOpacity>
                    )}
                  </View>
                  <Text style={styles.pctText}>{Math.round(pct)}%</Text>
                </View>

                <Text numberOfLines={1} style={styles.metaText}>
                  {sanitizeStageText(item.stage) || item.status}
                </Text>

                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${pct}%` }]} />
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {item.total_bytes ? `${formatBytes(item.downloaded_bytes)} / ${formatBytes(item.total_bytes)}` : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    {isTorrent && (
                      <>
                        <View style={seeds > 0 ? styles.seedBadge : styles.leechBadge}>
                          <Text style={seeds > 0 ? styles.seedText : styles.leechText}>▲ {seeds}</Text>
                        </View>
                        <View style={styles.leechBadge}>
                          <Text style={styles.leechText}>▼ {leechers}</Text>
                        </View>
                      </>
                    )}
                    {Number(item.speed_mbs || 0) > 0 && (
                      <Text style={styles.metaText}>{Number(item.speed_mbs).toFixed(1)} MB/s</Text>
                    )}
                  </View>
                </View>

                {item.isPack && isExpanded && (
                  <View style={styles.packChildrenBox}>
                    {item.children.map((ep) => {
                      const epId = ep.video_id || ep.id || '';
                      const epPct = Math.round(Math.min(100, Math.max(0, Number(ep.percentage || 0))));
                      return (
                        <View key={epId} style={styles.packChildRow}>
                          <Text numberOfLines={1} style={styles.packChildTitle}>
                            {formatDisplayTitle(ep.title || epId)}
                          </Text>
                          <Text style={styles.metaText}>
                            {ep.status === 'LOCAL_READY' ? 'Ready' : ep.status === 'FAILED' ? 'Failed' : `${epPct}%`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}

                {item.status === 'LOCAL_READY' && item.videoIds[0] && (
                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      onPress={async () => {
                        const vid = item.videoIds[0];
                        if (!vid) return;
                        const media = await api.getMediaItem(vid).catch(() => null);
                        onLaunchPlayer({
                          uri: api.getStreamUrl(vid),
                          title: formatDisplayTitle(media?.title || item.title || vid),
                          subtitle: media
                            ? `${media.resolution_tag || 'HD'} · ${formatBytes(media.file_size_bytes)}`
                            : formatBytes(item.total_bytes),
                          videoId: vid,
                          subtitleSource: {
                            sourceType:
                              media?.is_hidden || item.children?.some((c) => Boolean(c.is_hidden))
                                ? 'vault'
                                : 'local',
                            sourceId: vid,
                          },
                          resumeSeconds: media ? Number(media.last_position_seconds || 0) : 0,
                          durationSeconds: media ? Number(media.duration_seconds || 0) || undefined : undefined,
                          width: media?.width || null,
                          height: media?.height || null,
                          isCloudStream: false,
                          fileSizeBytes: Number(media?.file_size_bytes || item.total_bytes || 0),
                          downloadUrl: api.getDeviceDownloadUrl(vid),
                          audioTracks: media?.audio_tracks || [],
                          subtitleTracks: media?.subtitle_tracks || [],
                        });
                      }}
                      style={styles.primaryPill}
                    >
                      <Play size={12} color="#09090b" />
                      <Text style={styles.primaryPillText}>Watch Now</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {item.status !== 'LOCAL_READY' && targetIds.length > 0 && (
                  <View style={styles.actionRow}>
                    {isTorrent && item.status === 'PAUSED' && activeIds.length > 0 && (
                      <TouchableOpacity
                        onPress={async () => {
                          await Promise.all(activeIds.map((vid) => api.resumeTransfer(vid).catch(() => {})));
                          loadServerTransfers();
                        }}
                        style={styles.primaryPill}
                      >
                        <Play size={12} color="#09090b" />
                        <Text style={styles.primaryPillText}>Resume</Text>
                      </TouchableOpacity>
                    )}
                    {isTorrent && item.status === 'DOWNLOADING' && activeIds.length > 0 && (
                      <TouchableOpacity
                        onPress={async () => {
                          await Promise.all(activeIds.map((vid) => api.pauseTransfer(vid).catch(() => {})));
                          loadServerTransfers();
                        }}
                        style={styles.secondaryPill}
                      >
                        <Pause size={12} color="#fafafa" />
                        <Text style={styles.secondaryPillText}>Pause</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      onPress={() =>
                        Alert.alert(
                          'Cancel Server Transfer',
                          `Cancel transfer for "${formatDisplayTitle(item.title || item.id)}"?`,
                          [
                            { text: 'Keep', style: 'cancel' },
                            {
                              text: 'Cancel Transfer',
                              style: 'destructive',
                              onPress: async () => {
                                await Promise.all(targetIds.map((vid) => api.cancelTransfer(vid).catch(() => {})));
                                loadServerTransfers();
                              },
                            },
                          ]
                        )
                      }
                      style={styles.secondaryPill}
                    >
                      <Trash2 size={12} color="#f87171" />
                      <Text style={[styles.secondaryPillText, { color: '#f87171' }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          }}
        />
      )}

      <ServerNotificationsModal
        visible={notifOpen}
        includeHidden={canVault}
        notificationsVersion={notificationsVersion}
        onClose={() => setNotifOpen(false)}
        onUnreadChange={setUnreadNotifs}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090a0b' },
  notifBellBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#131519',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  notifBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#a78bfa',
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBadgeText: { color: '#090a0b', fontSize: 9.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  vaultPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    backgroundColor: 'rgba(139,92,246,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
  },
  vaultPillText: { color: '#e9d5ff', fontSize: 8.5, fontFamily: FONTS.extrabold },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
    gap: 11,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: { color: '#f8fafc', fontSize: 23, fontFamily: FONTS.extrabold, letterSpacing: -0.5 },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  liveChipText: { color: '#cbd5e1', fontSize: 10.5, fontFamily: FONTS.bold },
  segmentRail: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 16,
    backgroundColor: '#10131a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 5,
  },
  segmentTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentTabPhoneActive: {
    backgroundColor: 'rgba(56,189,248,0.16)',
    borderColor: 'rgba(56,189,248,0.44)',
  },
  segmentTabCloudActive: {
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderColor: 'rgba(167,139,250,0.48)',
  },
  segmentLabel: { color: '#94a3b8', fontSize: 12.5, fontFamily: FONTS.bold },
  segmentLabelPhoneActive: { color: '#e0f2fe', fontFamily: FONTS.extrabold },
  segmentLabelCloudActive: { color: '#f5f3ff', fontFamily: FONTS.extrabold },
  segmentBadge: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
  },
  segmentBadgePhoneActive: { backgroundColor: 'rgba(56,189,248,0.28)' },
  segmentBadgeCloudActive: { backgroundColor: 'rgba(167,139,250,0.3)' },
  segmentBadgeText: { color: '#94a3b8', fontSize: 10.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  segmentBadgeTextPhoneActive: { color: '#e0f2fe' },
  segmentBadgeTextCloudActive: { color: '#f5f3ff' },
  cloudHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sseStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  sseStatusText: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  statusQueued: { backgroundColor: 'rgba(139,92,246,0.16)', borderColor: 'rgba(167,139,250,0.38)' },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10b981',
  },
  pasteRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8 },
  pasteBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#10131a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.13)',
    paddingHorizontal: 12,
  },
  pasteInput: {
    flex: 1,
    color: '#f8fafc',
    fontSize: 12.5,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 42,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  addBtnPhone: { backgroundColor: '#38bdf8' },
  addBtnCloud: { backgroundColor: '#c084fc' },
  addBtnText: { color: '#090a0b', fontSize: 12, fontFamily: FONTS.extrabold },
  listContent: { paddingHorizontal: 16, paddingTop: 6, gap: 10, paddingBottom: 28 },
  summaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: '#10131a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  summaryLeft: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  summaryIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: 'rgba(52,211,153,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryText: { color: '#e4e4e7', fontSize: 12, fontFamily: FONTS.bold, ...TABULAR_NUMS },
  summaryActivePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.4)',
  },
  summaryActiveText: { color: '#c4b5fd', fontSize: 10.5, fontFamily: FONTS.bold },
  emptyBox: {
    padding: 32,
    borderRadius: 22,
    backgroundColor: '#10131a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(52,211,153,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyIconCloud: {
    backgroundColor: 'rgba(139,92,246,0.16)',
    borderColor: 'rgba(167,139,250,0.38)',
  },
  emptyTitle: { color: '#f8fafc', fontSize: 15, fontFamily: FONTS.extrabold },
  emptySub: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 260,
  },
  card: {
    padding: 13,
    borderRadius: 18,
    backgroundColor: '#10131a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.11)',
    gap: 9,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  cardHeaderBody: { flex: 1, gap: 7, minWidth: 0 },
  thumbBox: {
    width: 84,
    height: 52,
    borderRadius: 12,
    backgroundColor: '#181c26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  thumbImg: { width: '100%', height: '100%' },
  thumbPlayBadge: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(9,10,12,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCcBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(124,58,237,0.9)',
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitle: { color: '#f8fafc', fontSize: 13.5, fontFamily: FONTS.bold, flex: 1 },
  pctText: { color: '#e2e8f0', fontSize: 11.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  progressTrack: { height: 4.5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: '#a78bfa' },
  progressFillPhone: { backgroundColor: '#38bdf8' },
  progressFillDone: { backgroundColor: '#34d399' },
  progressFillPaused: { backgroundColor: '#fbbf24' },
  progressFillError: { backgroundColor: '#f87171' },
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  metaText: { color: '#a1a1aa', fontSize: 11, fontFamily: FONTS.medium, ...TABULAR_NUMS },
  statusPill: {
    maxWidth: '58%',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusCompleted: { backgroundColor: 'rgba(34,197,94,0.12)', borderColor: 'rgba(34,197,94,0.35)' },
  statusPaused: { backgroundColor: 'rgba(245,158,11,0.12)', borderColor: 'rgba(245,158,11,0.35)' },
  statusFailed: { backgroundColor: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.35)' },
  statusActive: { backgroundColor: 'rgba(59,130,246,0.12)', borderColor: 'rgba(59,130,246,0.35)' },
  statusPillText: { fontSize: 10, fontWeight: '700' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#e5e7eb',
  },
  primaryPillText: { color: '#090a0b', fontSize: 11, fontWeight: '800' },
  secondaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#1a1d20',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  secondaryPillText: { color: '#e4e4e7', fontSize: 11, fontWeight: '600' },
  cloudSavePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(139,92,246,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
  },
  cloudSavedPill: {
    backgroundColor: 'rgba(16,185,129,0.14)',
    borderColor: 'rgba(52,211,153,0.42)',
  },
  cloudSavePillText: { color: '#ddd6fe', fontSize: 11, fontWeight: '700' },
  clearBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginBottom: 4,
  },
  seedBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(34,197,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.35)',
  },
  seedText: { color: '#34d399', fontSize: 10, fontWeight: '700' },
  leechBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
  },
  leechText: { color: '#f87171', fontSize: 10, fontWeight: '700' },
  packBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(229,231,235,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.38)',
  },
  packBadgeText: {
    color: '#f9fafb',
    fontSize: 11,
    fontWeight: '700',
  },
  packChildrenBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    gap: 6,
  },
  packChildRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  packChildTitle: {
    flex: 1,
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '500',
  },
});
