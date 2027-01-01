import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Animated, AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics } from 'react-native-safe-area-context';
import { ArrowDownToLine, Cloud, Compass, Flame, Globe, House, Play, X } from 'lucide-react-native';
import { AppTab, PlayerLaunchRequest, UserSession, VideoItem } from './types';
import { api, setApiUnauthorizedHandler } from './services/api';
import { getAuthToken, loadAuthSession } from './services/authStorage';
import { getServerUrl, loadServerUrl } from './services/serverConfig';
import { downloadManager, useDownloads } from './services/downloadManager';
import { transferStream, useServerTransfers } from './services/transferStream';
import { AppUpdateStatus, checkForAppUpdate } from './services/updateChecker';
import {
  addNotificationTapListener,
  initNotifications,
  notifyDownloadComplete,
} from './services/notifications';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from './utils/format';
import { canAccessFeature, getAllowedTabs } from './utils/permissions';
import { compileTransferPacks } from './utils/transferGrouping';
import { Image as ExpoImage } from 'expo-image';
import * as FileSystem from 'expo-file-system';
import { nativeBrowserBridge } from './services/nativeBrowserBridge';
import { rgPreloadCache } from './services/rgPreloadCache';
import { LoginScreen } from './components/LoginScreen';
import { AppSplashIntro } from './components/AppSplashIntro';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { CinemaVideoPlayer } from './components/CinemaVideoPlayer';
import { UpdatePromptModal } from './components/UpdatePromptModal';
import { VaultVideosModal } from './components/VaultVideosModal';
import { CinemaScreen } from './screens/CinemaScreen';
import { DiscoverScreen } from './screens/DiscoverScreen';
import { DriveScreen } from './screens/DriveScreen';
import { RGScreen } from './screens/RGScreen';
import { BrowserScreen } from './screens/BrowserScreen';
import { DownloadsScreen } from './screens/DownloadsScreen';
import { FONTS, TABULAR_NUMS, useAppFonts } from './theme/typography';
import { MIDNIGHT } from './theme/palette';
import { useAndroidSafeInsets } from './utils/safeArea';
import { emitModalToast } from './services/modalToastBus';

const DISMISSED_UPDATE_KEY = 'cc_dismissed_update_commit_v1';

const DownloadsTabBadge = React.memo(({ enabled }: { enabled: boolean }) => {
  const { items: localDownloads } = useDownloads();
  const { transfers: cloudTransfers } = useServerTransfers(enabled);
  const activeLocalCount = localDownloads.filter((d) => d.status === 'downloading' || d.status === 'queued').length;
  const activeCloudCount = compileTransferPacks(
    cloudTransfers.filter((t) => t.source !== 'SUBTITLE_AI')
  ).filter((entry) => {
    const st = (entry.status || '').toUpperCase();
    return (
      st === 'DOWNLOADING' ||
      st === 'PROCESSING' ||
      st === 'UPLOADING' ||
      st === 'QUEUED'
    );
  }).length;
  const total = activeLocalCount + activeCloudCount;
  if (total <= 0) return null;
  return (
    <View style={styles.badge}>
      <Text style={styles.badgeText}>{total}</Text>
    </View>
  );
});

const ReadyToWatchBanner: React.FC<{
  banner: { videoId: string; title: string };
  onWatch: (videoId: string, title: string) => void;
  onDismiss: () => void;
}> = ({ banner, onWatch, onDismiss }) => {
  const insets = useAndroidSafeInsets();
  const slideY = useRef(new Animated.Value(-28)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    slideY.setValue(-28);
    opacity.setValue(0);
    Animated.parallel([
      Animated.spring(slideY, { toValue: 0, tension: 130, friction: 14, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
  }, [banner.videoId, banner.title, slideY, opacity]);

  return (
    <Animated.View
      style={[
        styles.readyBanner,
        { top: insets.top + 10, zIndex: 60, opacity, transform: [{ translateY: slideY }] },
      ]}
    >
      <TouchableOpacity onPress={() => onWatch(banner.videoId, banner.title)} style={styles.readyBannerHit}>
        <View style={{ flex: 1 }}>
          <Text style={styles.readyBannerEyebrow}>🎬 READY TO WATCH</Text>
          <Text numberOfLines={1} style={styles.readyBannerTitle}>{banner.title}</Text>
        </View>
        <View style={styles.readyWatchBtn}>
          <Play size={12} color="#09090b" fill="#09090b" />
          <Text style={styles.readyWatchText}>Watch</Text>
        </View>
      </TouchableOpacity>
      <TouchableOpacity onPress={onDismiss} hitSlop={8} style={styles.readyDismissBtn} accessibilityLabel="Dismiss notification">
        <X size={15} color="#a1a1aa" />
      </TouchableOpacity>
    </Animated.View>
  );
};

const FloatingToast: React.FC<{ text: string; hasMiniPlayer: boolean }> = ({ text, hasMiniPlayer }) => {
  const insets = useAndroidSafeInsets();
  const slideY = useRef(new Animated.Value(18)).current;
  const scale = useRef(new Animated.Value(0.95)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    slideY.setValue(18);
    scale.setValue(0.95);
    opacity.setValue(0);
    Animated.parallel([
      Animated.spring(slideY, { toValue: 0, tension: 150, friction: 15, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, tension: 150, friction: 15, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 170, useNativeDriver: true }),
    ]).start();
  }, [text, slideY, scale, opacity]);

  return (
    <Animated.View
      style={[
        styles.toast,
        {
          bottom: insets.bottom + (hasMiniPlayer ? 148 : 88),
          zIndex: 65,
          opacity,
          transform: [{ translateY: slideY }, { scale }],
        },
      ]}
      pointerEvents="none"
    >
      <Text style={styles.toastText}>{text}</Text>
    </Animated.View>
  );
};

const DownloadCloudPromptBar: React.FC<{
  title: string;
  saving: boolean;
  hasMiniPlayer: boolean;
  onSave: () => void;
  onDismiss: () => void;
}> = ({ title, saving, hasMiniPlayer, onSave, onDismiss }) => {
  const insets = useAndroidSafeInsets();
  return (
    <View
      style={[
        styles.dlCloudBar,
        { bottom: insets.bottom + (hasMiniPlayer ? 148 : 84) },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.dlCloudEyebrow}>DOWNLOADING TO PHONE</Text>
        <Text numberOfLines={1} style={styles.dlCloudTitle}>
          {title}
        </Text>
      </View>
      <TouchableOpacity
        disabled={saving}
        onPress={onSave}
        activeOpacity={0.85}
        style={styles.dlCloudBtn}
      >
        {saving ? (
          <ActivityIndicator size="small" color="#090a0c" />
        ) : (
          <Cloud size={13} color="#090a0c" />
        )}
        <Text style={styles.dlCloudBtnText}>
          {saving ? 'Saving...' : 'Save to Cloud'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onDismiss}
        hitSlop={8}
        style={styles.readyDismissBtn}
        accessibilityLabel="Dismiss download banner"
      >
        <X size={15} color="#a1a1aa" />
      </TouchableOpacity>
    </View>
  );
};

const RootSafeShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const insets = useAndroidSafeInsets();
  return (
    <SafeAreaView
      style={[
        styles.root,
        {
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
      edges={[]}
    >
      {children}
    </SafeAreaView>
  );
};

export default function App() {
  const [booted, setBooted] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const fontsLoaded = useAppFonts();
  const [activeTab, setActiveTab] = useState<AppTab>('cinema');
  const allowedTabs = useMemo(() => getAllowedTabs(user), [user]);
  const canCinema = canAccessFeature(user, 'library');
  const canDiscover = canAccessFeature(user, 'discover');
  const canDrive = canAccessFeature(user, 'drive');
  const canRg = canAccessFeature(user, 'rg');
  const canBrowser = canAccessFeature(user, 'browser');
  const canDownloads = canAccessFeature(user, 'downloads');
  const canVault = canAccessFeature(user, 'vault');

  const [visitedTabs, setVisitedTabs] = useState<Record<AppTab, boolean>>({
    cinema: true,
    discover: false,
    drive: false,
    rg: false,
    browser: false,
    downloads: false,
  });

  useEffect(() => {
    if (user && !allowedTabs.includes(activeTab) && allowedTabs[0]) {
      const next = allowedTabs[0];
      setActiveTab(next);
      setVisitedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
    }
  }, [user, activeTab, allowedTabs]);
  const [downloadsNavRequest, setDownloadsNavRequest] = useState<{
    subTab: 'phone' | 'server';
    nonce: number;
  } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [playerRequest, setPlayerRequest] = useState<PlayerLaunchRequest | null>(null);
  const [minimizedPlayer, setMinimizedPlayer] = useState<PlayerLaunchRequest | null>(null);
  const [externalBrowserNav, setExternalBrowserNav] = useState<{ url: string; nonce: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [downloadCloudPrompt, setDownloadCloudPrompt] = useState<{
    url: string;
    title: string;
    headers?: Record<string, string>;
    saving?: boolean;
  } | null>(null);
  const [readyBanner, setReadyBanner] = useState<{ videoId: string; title: string } | null>(null);
  useEffect(() => {
    nativeBrowserBridge.enableHighRefreshRate();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') nativeBrowserBridge.enableHighRefreshRate();
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!downloadCloudPrompt || downloadCloudPrompt.saving) return;
    const t = setTimeout(() => setDownloadCloudPrompt(null), 9000);
    return () => clearTimeout(t);
  }, [downloadCloudPrompt]);
  useEffect(() => {
    if (!readyBanner) return;
    const t = setTimeout(() => setReadyBanner(null), 6000);
    return () => clearTimeout(t);
  }, [readyBanner]);
  useEffect(() => {
    if (playerRequest) setReadyBanner(null);
  }, [playerRequest]);
  const activeTransfersMapRef = useRef<
    Map<string, { title: string; representativeVideoId: string; itemIds: string[]; count: number }>
  >(new Map());
  const notifiedPacksRef = useRef<Set<string>>(new Set());
  const [appUpdate, setAppUpdate] = useState<AppUpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const userRef = useRef(user);
  userRef.current = user;
  const pendingNotificationVideoRef = useRef<{ videoId: string; title?: string } | null>(null);
  const tabPopAnim = useRef(new Animated.Value(1)).current;

  const switchTab = useCallback((tab: AppTab) => {
    Haptics.selectionAsync().catch(() => {});
    tabPopAnim.setValue(0.88);
    Animated.spring(tabPopAnim, {
      toValue: 1,
      friction: 6,
      tension: 190,
      useNativeDriver: true,
    }).start();
    setActiveTab(tab);
    setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, [tabPopAnim]);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    emitModalToast(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const resetSessionState = useCallback(() => {
    setUser(null);
    setAccountOpen(false);
    setVaultOpen(false);
    setPlayerRequest(null);
    setMinimizedPlayer(null);
    setReadyBanner(null);
    setDownloadCloudPrompt(null);
    setUpdateModalOpen(false);
    setAppUpdate(null);
    setExternalBrowserNav(null);
    setDownloadsNavRequest(null);
    setActiveTab('cinema');
    // Purge sensitive session caches on logout so a subsequent user never sees previous caches
    rgPreloadCache.clearAll().catch(() => {});
    ExpoImage.clearMemoryCache().catch(() => {});
    ExpoImage.clearDiskCache().catch(() => {});
    if (FileSystem.documentDirectory) {
      FileSystem.deleteAsync(`${FileSystem.documentDirectory}transcripts`, { idempotent: true }).catch(() => {});
    }
    nativeBrowserBridge.setCustomBlockedDomains([]);
    setVisitedTabs({
      cinema: true,
      discover: false,
      drive: false,
      rg: false,
      browser: false,
      downloads: false,
    });
    nativeBrowserBridge.setKeepScreenOn(false);
  }, []);

  useEffect(() => {
    setApiUnauthorizedHandler(resetSessionState);
    return () => setApiUnauthorizedHandler(null);
  }, [resetSessionState]);

  const launchPlayerClean = useCallback((req: PlayerLaunchRequest | null) => {
    if (req) setMinimizedPlayer(null);
    setPlayerRequest(req);
  }, []);

  const launchVideoById = useCallback(async (videoId: string, fallbackTitle?: string) => {
    try {
      const serverBase = getServerUrl();
      const found = await api.getMediaItem(videoId).catch(() => null);
      let resolved = found;
      if (!resolved) {
        const mediaListRes = await api.listMedia({ page: 1, limit: 100 }).catch(() => ({ items: [] as VideoItem[] }));
        resolved = (mediaListRes.items || []).find((v) => v.video_id === videoId) || null;
      }
      if (resolved) {
        const isCloudStream =
          resolved.status === 'REMOTE_ONLY' ||
          (resolved.source === 'GDRIVE' && resolved.status !== 'LOCAL_READY');
        launchPlayerClean({
          uri: api.getStreamUrl(resolved.video_id),
          title: formatDisplayTitle(resolved.title),
          subtitle: `${resolved.resolution_tag || 'HD'} · ${formatBytes(resolved.file_size_bytes)}`,
          videoId: resolved.video_id,
          subtitleSource: { sourceType: resolved.is_hidden ? 'vault' : 'local', sourceId: resolved.video_id },
          resumeSeconds: Number(resolved.last_position_seconds || 0),
          durationSeconds: Number(resolved.duration_seconds || 0) || undefined,
          posterUrl: resolveAbsoluteUrl(serverBase, resolved.poster_url),
          isCloudStream,
          fileSizeBytes: Number(resolved.file_size_bytes || 0),
          downloadUrl: api.getDeviceDownloadUrl(resolved.video_id),
          audioTracks: resolved.audio_tracks || [],
          subtitleTracks: resolved.subtitle_tracks || [],
        });
        return;
      }
      launchPlayerClean({
        uri: api.getStreamUrl(videoId),
        title: formatDisplayTitle(fallbackTitle || 'Video'),
        videoId,
        downloadUrl: api.getDeviceDownloadUrl(videoId),
      });
    } catch {
      launchPlayerClean({
        uri: api.getStreamUrl(videoId),
        title: formatDisplayTitle(fallbackTitle || 'Video'),
        videoId,
        downloadUrl: api.getDeviceDownloadUrl(videoId),
      });
    }
  }, [launchPlayerClean]);

  useEffect(() => {
    initNotifications();
    const unsub = addNotificationTapListener((videoId, title) => {
      setReadyBanner(null);
      if (!userRef.current) {
        pendingNotificationVideoRef.current = { videoId, title };
        return;
      }
      launchVideoById(videoId, title);
    });
    return unsub;
  }, [launchVideoById]);

  useEffect(() => {
    (async () => {
      await downloadManager.init();
      await loadServerUrl();
      const savedAuth = await loadAuthSession();
      if (savedAuth.token && savedAuth.user) {
        setUser(savedAuth.user);
      }
      setBooted(true);
      if (savedAuth.token) {
        try {
          const freshUser = await api.getMe();
          setUser(freshUser);
        } catch {
          // Leave cached session intact if temporarily offline; 401 handler clears invalid sessions
        }
      }
    })();
  }, []);

  // Include Vault transfers in live mobile SSE for Admin or Vault-authorized users so Cloud Queue never shows 0
  // (lock-screen OS notifications still strictly avoid leaking Vault titles)
  useEffect(() => {
    const isAdminUser = Boolean(user && (user.role === 'admin' || user.username === 'admin'));
    transferStream.setIncludeHidden(Boolean(user && (isAdminUser || canVault || vaultOpen)));
  }, [user, canVault, vaultOpen]);

  // Subscribe to real-time SSE cloud transfers to notify once per finished movie or season pack
  useEffect(() => {
    if (!user) {
      activeTransfersMapRef.current.clear();
      notifiedPacksRef.current.clear();
      transferStream.stop();
      return;
    }
    let mounted = true;
    const checkingDisappearedRef = { active: false };
    const unsub = transferStream.subscribe(({ transfers }) => {
      if (!mounted) return;
      const prev = activeTransfersMapRef.current;
      const compiled = compileTransferPacks(transfers);
      const nextMap = new Map<
        string,
        { title: string; representativeVideoId: string; itemIds: string[]; count: number }
      >();

      for (const entry of compiled) {
        const status = (entry.status || '').toUpperCase();
        const repId = entry.videoIds[0] || entry.id;
        if (!entry.id || !repId) continue;

        const hasHidden = entry.children.some((c) => Boolean((c as { is_hidden?: boolean }).is_hidden));
        const isSubtitleJob = entry.children.some((c) => c.source === 'SUBTITLE_AI');

        const isRunning =
          status === 'DOWNLOADING' || status === 'PROCESSING' || status === 'UPLOADING' || status === 'QUEUED';

        if (isRunning) {
          nextMap.set(entry.id, {
            title: entry.title || 'Media',
            representativeVideoId: repId,
            itemIds: entry.videoIds,
            count: entry.children.length,
          });
        } else if (status === 'LOCAL_READY' && prev.has(entry.id) && !notifiedPacksRef.current.has(entry.id)) {
          notifiedPacksRef.current.add(entry.id);
          if (hasHidden) {
            // Keep lock-screen OS notification discreet (no title), and notify softly inside unlocked app
            notify(isSubtitleJob ? 'Vault subtitles ready' : 'Vault task finished');
            continue;
          }
          const cleanBase = formatDisplayTitle(entry.title || prev.get(entry.id)?.title || 'Video');
          const label =
            entry.isPack && entry.children.length > 1
              ? `${cleanBase} (${entry.children.length} episodes)`
              : cleanBase;
          if (isSubtitleJob) {
            notify(`Subtitles ready: ${cleanBase.replace(/^Subtitles:\s*/i, '')}`);
          } else {
            notifyDownloadComplete(repId, label);
            setReadyBanner({ videoId: repId, title: label });
          }
        }
      }

      // Verify packs that left active transfers finished cleanly before notifying once per pack
      const compiledIds = new Set(compiled.map((e) => e.id));
      const disappeared = Array.from(prev.entries()).filter(
        ([packId]) => !compiledIds.has(packId) && !notifiedPacksRef.current.has(packId)
      );
      activeTransfersMapRef.current = nextMap;

      if (disappeared.length > 0 && !checkingDisappearedRef.active) {
        checkingDisappearedRef.active = true;
        api
          .listMedia({ page: 1, limit: 100 })
          .then((mediaRes) => {
            if (!mounted) return;
            const mediaById = new Map((mediaRes.items || []).map((m) => [m.video_id, m]));
            for (const [packId, info] of disappeared) {
              const matches = info.itemIds.map((vid) => mediaById.get(vid)).filter(Boolean);
              if (matches.length === 0) continue;
              const allFinished =
                matches.length === info.itemIds.length &&
                matches.every((m) => {
                  const st = (m?.status || '').toUpperCase();
                  return st === 'LOCAL_READY' || st === 'READY';
                });
              if (allFinished) {
                notifiedPacksRef.current.add(packId);
                const cleanBase = formatDisplayTitle(info.title || matches[0]?.title || 'Video');
                const label = info.count > 1 ? `${cleanBase} (${info.count} episodes)` : cleanBase;
                const repVid = matches[0]?.video_id || info.representativeVideoId;
                notifyDownloadComplete(repVid, label);
                setReadyBanner({ videoId: repVid, title: label });
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            checkingDisappearedRef.active = false;
          });
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [user]);

  useEffect(() => {
    if (!booted || !user) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await checkForAppUpdate();
        if (!active || !res.updateAvailable) return;
        setAppUpdate(res);
        const key = res.checkedCommit || res.latestLabel;
        const [appPrefs, legacyDismissed] = await Promise.all([
          api.getAppPrefs().catch(() => null),
          AsyncStorage.getItem(DISMISSED_UPDATE_KEY).catch(() => null),
        ]);
        let dismissed = appPrefs?.dismissed_update_commit || '';
        if (appPrefs && !dismissed && legacyDismissed) {
          dismissed = legacyDismissed;
          await api.saveAppPrefs({ dismissed_update_commit: legacyDismissed }).catch(() => {});
        }
        if (appPrefs) {
          AsyncStorage.removeItem(DISMISSED_UPDATE_KEY).catch(() => {});
        } else if (legacyDismissed) {
          dismissed = legacyDismissed;
        }
        if (active && dismissed !== key) {
          setUpdateModalOpen(true);
        }
      } catch {
        // silent offline failure
      }
    }, 1500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [booted, user]);

  const handleOpenAccount = useCallback(() => setAccountOpen(true), []);
  const handleOpenVault = useCallback(() => setVaultOpen(true), []);
  const handleOpenDiscoverTab = useCallback(() => switchTab('discover'), [switchTab]);
  const handleDiscoverPlay = useCallback((v: VideoItem) => launchVideoById(v.video_id, v.title), [launchVideoById]);
  const handleDiscoverQueued = useCallback(
    (title: string) => {
      notify(`Queued "${title}"`);
      setDownloadsNavRequest({ subTab: 'server', nonce: Date.now() });
      switchTab('downloads');
    },
    [notify, switchTab]
  );
  const handleOpenBrowserUrl = useCallback(
    (url: string) => {
      setExternalBrowserNav({ url, nonce: Date.now() });
      switchTab('browser');
    },
    [switchTab]
  );

  const handleDismissUpdateModal = useCallback(() => {
    setUpdateModalOpen(false);
    const key = appUpdate?.checkedCommit || appUpdate?.latestLabel;
    if (key) {
      api.saveAppPrefs({ dismissed_update_commit: key }).catch(() => {});
    }
  }, [appUpdate]);

  const handleLogout = useCallback(async () => {
    resetSessionState();
    await api.logout();
    notify('Signed out');
  }, [notify, resetSessionState]);

  const handleStartPhoneDownload = useCallback(
    async (
      url: string,
      title: string,
      headers?: Record<string, string>,
      opts?: { switchToDownloads?: boolean }
    ) => {
      try {
        await downloadManager.startDownload(url, title, headers);
        const serverBase = getServerUrl().replace(/\/+$/, '');
        const isExternal = /^https?:\/\//i.test(url) && (!serverBase || !url.startsWith(serverBase));
        if (isExternal) {
          setDownloadCloudPrompt({ url, title, headers, saving: false });
        } else {
          notify(`Downloading "${title}"`);
        }
        if (opts?.switchToDownloads === true) {
          setDownloadsNavRequest({ subTab: 'phone', nonce: Date.now() });
          switchTab('downloads');
        }
      } catch (err: unknown) {
        notify(err instanceof Error ? err.message : 'Download failed to start');
      }
    },
    [notify, switchTab]
  );

  const handleSavePromptToCloud = useCallback(async () => {
    if (!downloadCloudPrompt || downloadCloudPrompt.saving) return;
    const target = downloadCloudPrompt;
    setDownloadCloudPrompt((prev) => (prev ? { ...prev, saving: true } : null));
    try {
      const cookieStr = await nativeBrowserBridge.getCookiesForUrl(target.url).catch(() => '');
      const mergedHeaders: Record<string, string> = { ...(target.headers || {}) };
      if (cookieStr) mergedHeaders.Cookie = cookieStr;
      await api.ingestUrl(target.url, target.title, mergedHeaders, { isHidden: canVault });
      setDownloadCloudPrompt(null);
      notify(canVault ? 'Saved to Private Vault' : 'Saved to Server Cloud');
    } catch (err: unknown) {
      setDownloadCloudPrompt(null);
      notify(err instanceof Error ? err.message : 'Save to cloud failed');
    }
  }, [downloadCloudPrompt, canVault, notify]);

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <StatusBar style="light" hidden={false} />
      <RootSafeShell>
        {!booted ? (
          <View style={styles.content} />
        ) : !user ? (
          <LoginScreen
            onSuccess={(signedIn) => {
              setUser(signedIn);
              notify(`Welcome back, ${signedIn.display_name || signedIn.username}`);
              if (pendingNotificationVideoRef.current) {
                const pend = pendingNotificationVideoRef.current;
                pendingNotificationVideoRef.current = null;
                launchVideoById(pend.videoId, pend.title);
              }
            }}
          />
        ) : (
          <>
            <View style={styles.content}>
              {(canCinema || allowedTabs[0] === 'cinema') && visitedTabs.cinema && (
                <View style={activeTab === 'cinema' ? { flex: 1 } : { display: 'none' }}>
                  <CinemaScreen
                    user={user}
                    isAdmin={String(user?.role || '').toLowerCase() === 'admin'}
                    isActive={activeTab === 'cinema' && !playerRequest && !vaultOpen}
                    hasAppUpdate={Boolean(appUpdate?.updateAvailable)}
                    canVault={canVault}
                    onOpenAccount={handleOpenAccount}
                    onOpenVault={handleOpenVault}
                    onOpenDiscover={handleOpenDiscoverTab}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDiscover && visitedTabs.discover && (
                <View style={activeTab === 'discover' ? { flex: 1 } : { display: 'none' }}>
                  <DiscoverScreen
                    onPlayLibraryVideo={handleDiscoverPlay}
                    onQueued={handleDiscoverQueued}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDrive && visitedTabs.drive && (
                <View style={activeTab === 'drive' ? { flex: 1 } : { display: 'none' }}>
                  <DriveScreen
                    isActive={activeTab === 'drive' && !playerRequest && !vaultOpen}
                    canVault={canVault}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onOpenBrowserUrl={handleOpenBrowserUrl}
                    onNotify={notify}
                  />
                </View>
              )}
              {canRg && visitedTabs.rg && (
                <View style={activeTab === 'rg' ? { flex: 1 } : { display: 'none' }}>
                  <RGScreen
                    isActive={activeTab === 'rg' && !playerRequest && !vaultOpen}
                    canVault={canVault}
                    onOpenBrowserUrl={handleOpenBrowserUrl}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canBrowser && (visitedTabs.browser || Boolean(externalBrowserNav)) && (
                <View style={activeTab === 'browser' ? { flex: 1 } : { display: 'none' }}>
                  <BrowserScreen
                    isActive={activeTab === 'browser' && !playerRequest && !vaultOpen}
                    externalNavRequest={externalBrowserNav}
                    onLaunchPlayer={launchPlayerClean}
                    onStartDownload={handleStartPhoneDownload}
                    onNotify={notify}
                  />
                </View>
              )}
              {canDownloads && visitedTabs.downloads && (
                <View style={activeTab === 'downloads' ? { flex: 1 } : { display: 'none' }}>
                  <DownloadsScreen
                    isActive={activeTab === 'downloads' && !playerRequest && !vaultOpen}
                    canVault={canVault}
                    initialSubTab={downloadsNavRequest}
                    onLaunchPlayer={launchPlayerClean}
                    onNotify={notify}
                  />
                </View>
              )}
            </View>

            {/* Collapsible Mini-Player Bar with live progress hairline */}
            {minimizedPlayer && !playerRequest && (() => {
              const miniPct =
                minimizedPlayer.durationSeconds && minimizedPlayer.durationSeconds > 0
                  ? Math.min(
                      100,
                      Math.max(4, Math.round(((minimizedPlayer.resumeSeconds || 0) / minimizedPlayer.durationSeconds) * 100))
                    )
                  : 0;
              return (
              <View style={styles.miniPlayerBar}>
                {miniPct > 0 && (
                  <View pointerEvents="none" style={styles.miniProgressTrack}>
                    <View style={[styles.miniProgressFill, { width: `${miniPct}%` }]} />
                  </View>
                )}
                <TouchableOpacity
                  onPress={() => {
                    setPlayerRequest(minimizedPlayer);
                    setMinimizedPlayer(null);
                  }}
                  style={styles.miniPlayerHit}
                  activeOpacity={0.85}
                >
                  {minimizedPlayer.posterUrl ? (() => {
                    const miniToken = getAuthToken();
                    const miniBase = getServerUrl();
                    return (
                      <ExpoImage
                        source={{
                          uri: minimizedPlayer.posterUrl,
                          headers:
                            miniToken && miniBase && minimizedPlayer.posterUrl.startsWith(miniBase)
                              ? { Authorization: `Bearer ${miniToken}` }
                              : undefined,
                        }}
                        style={styles.miniPoster}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                      />
                    );
                  })() : (
                    <View style={styles.miniPosterFallback}>
                      <Play size={14} color="#38bdf8" fill="#38bdf8" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.miniTitle}>
                      {minimizedPlayer.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.miniSub}>
                      {(minimizedPlayer.resumeSeconds || 0) > 0
                        ? `Paused at ${formatDuration(minimizedPlayer.resumeSeconds || 0)} · Tap to resume`
                        : minimizedPlayer.subtitle || 'Tap to resume playback'}
                    </Text>
                  </View>
                  <View style={styles.miniResumeBtn}>
                    <Play size={12} color="#09090b" fill="#09090b" />
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setMinimizedPlayer(null)}
                  hitSlop={10}
                  style={styles.readyDismissBtn}
                  accessibilityLabel="Dismiss mini player"
                >
                  <X size={15} color="#a1a1aa" />
                </TouchableOpacity>
              </View>
              );
            })()}

            {/* Floating Expanding Capsule Island Dock (filtered by user role/permissions) */}
            <View style={styles.tabBarOuter}>
              <View style={styles.tabBar}>
                {(canCinema || allowedTabs[0] === 'cinema') && (
                <TouchableOpacity
                  onPress={() => switchTab('cinema')}
                  style={[styles.tabPill, activeTab === 'cinema' && styles.tabWrapHome]}
                  activeOpacity={0.8}
                  accessibilityLabel="Home"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'cinema' && { transform: [{ scale: tabPopAnim }] }]}>
                    <House
                      size={19}
                      color={activeTab === 'cinema' ? '#38bdf8' : '#71717a'}
                      fill={activeTab === 'cinema' ? 'rgba(56,189,248,0.22)' : 'none'}
                      strokeWidth={activeTab === 'cinema' ? 2.25 : 1.8}
                    />
                    {activeTab === 'cinema' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelHome]}>
                        Home
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDiscover && (
                <TouchableOpacity
                  onPress={() => switchTab('discover')}
                  style={[styles.tabPill, activeTab === 'discover' && styles.tabWrapDiscover]}
                  activeOpacity={0.8}
                  accessibilityLabel="Discover"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'discover' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Compass
                      size={19}
                      color={activeTab === 'discover' ? '#818cf8' : '#71717a'}
                      fill={activeTab === 'discover' ? 'rgba(129,140,248,0.22)' : 'none'}
                      strokeWidth={activeTab === 'discover' ? 2.25 : 1.8}
                    />
                    {activeTab === 'discover' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[styles.tabLabel, styles.tabLabelDiscover]}>
                        Explore
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDrive && (
                <TouchableOpacity
                  onPress={() => switchTab('drive')}
                  style={[styles.tabPill, activeTab === 'drive' && styles.tabWrapDrive]}
                  activeOpacity={0.8}
                  accessibilityLabel="Google Drive"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'drive' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Cloud
                      size={19}
                      color={activeTab === 'drive' ? '#60a5fa' : '#71717a'}
                      fill={activeTab === 'drive' ? 'rgba(96,165,250,0.22)' : 'none'}
                      strokeWidth={activeTab === 'drive' ? 2.25 : 1.8}
                    />
                    {activeTab === 'drive' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelDrive]}>
                        Drive
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canRg && (
                <TouchableOpacity
                  onPress={() => switchTab('rg')}
                  style={[styles.tabPill, activeTab === 'rg' && styles.tabWrapRg]}
                  activeOpacity={0.8}
                  accessibilityLabel="RG"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'rg' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Flame
                      size={19}
                      color={activeTab === 'rg' ? '#fb7185' : '#71717a'}
                      fill={activeTab === 'rg' ? 'rgba(251,113,133,0.26)' : 'none'}
                      strokeWidth={activeTab === 'rg' ? 2.25 : 1.8}
                    />
                    {activeTab === 'rg' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelRg]}>
                        RG
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canBrowser && (
                <TouchableOpacity
                  onPress={() => switchTab('browser')}
                  style={[styles.tabPill, activeTab === 'browser' && styles.tabWrapBrowser]}
                  activeOpacity={0.8}
                  accessibilityLabel="Browser"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'browser' && { transform: [{ scale: tabPopAnim }] }]}>
                    <Globe
                      size={19}
                      color={activeTab === 'browser' ? '#22d3ee' : '#71717a'}
                      fill={activeTab === 'browser' ? 'rgba(34,211,238,0.22)' : 'none'}
                      strokeWidth={activeTab === 'browser' ? 2.25 : 1.8}
                    />
                    {activeTab === 'browser' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelBrowser]}>
                        Web
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
                {canDownloads && (
                <TouchableOpacity
                  onPress={() => switchTab('downloads')}
                  style={[styles.tabPill, activeTab === 'downloads' && styles.tabWrapDownloads]}
                  activeOpacity={0.8}
                  accessibilityLabel="Downloads"
                >
                  <Animated.View style={[styles.tabInner, activeTab === 'downloads' && { transform: [{ scale: tabPopAnim }] }]}>
                    <View style={{ position: 'relative' }}>
                      <ArrowDownToLine
                        size={19}
                        color={activeTab === 'downloads' ? '#fbbf24' : '#71717a'}
                        strokeWidth={activeTab === 'downloads' ? 2.25 : 1.8}
                      />
                      <DownloadsTabBadge enabled={Boolean(user)} />
                    </View>
                    {activeTab === 'downloads' && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.tabLabel, styles.tabLabelDownloads]}>
                        Queue
                      </Text>
                    )}
                  </Animated.View>
                </TouchableOpacity>
                )}
              </View>
            </View>
          </>
        )}

        {/* Interactive Download-Complete Watch Now Banner */}
        {readyBanner && (
          <ReadyToWatchBanner
            banner={readyBanner}
            onWatch={(videoId, title) => {
              setReadyBanner(null);
              launchVideoById(videoId, title);
            }}
            onDismiss={() => setReadyBanner(null)}
          />
        )}

        {/* Instant Save-to-Cloud Action Bar when a phone download starts */}
        {user && downloadCloudPrompt && !playerRequest && (
          <DownloadCloudPromptBar
            title={downloadCloudPrompt.title}
            saving={Boolean(downloadCloudPrompt.saving)}
            hasMiniPlayer={Boolean(minimizedPlayer)}
            onSave={handleSavePromptToCloud}
            onDismiss={() => setDownloadCloudPrompt(null)}
          />
        )}

        {/* Subtle Floating Toast */}
        {toast && (
          <FloatingToast text={toast} hasMiniPlayer={Boolean(minimizedPlayer && !playerRequest)} />
        )}

        {/* Account & Settings Modal */}
        <AccountSettingsModal
          visible={accountOpen}
          user={user}
          initialUpdateInfo={appUpdate}
          onUpdateFound={setAppUpdate}
          onTriggerUpdate={() => {
            setAccountOpen(false);
            setUpdateModalOpen(true);
          }}
          onClose={() => setAccountOpen(false)}
          onLogout={handleLogout}
          onNotify={notify}
        />

        {/* Native In-App Private Vault Videos Modal */}
        <VaultVideosModal
          visible={vaultOpen}
          onClose={() => setVaultOpen(false)}
          onLaunchPlayer={launchPlayerClean}
          onStartDownload={handleStartPhoneDownload}
          onNotify={notify}
        />

        {/* In-App APK Update Prompt */}
        <UpdatePromptModal
          visible={updateModalOpen}
          updateInfo={appUpdate}
          onDismiss={handleDismissUpdateModal}
          onNotify={notify}
        />

        {/* Video Player Modal (mounted only while playing so ExoPlayer resets cleanly) */}
        {playerRequest ? (
          <CinemaVideoPlayer
            request={playerRequest}
            onClose={() => setPlayerRequest(null)}
            onMinimize={(curPos) => {
              if (playerRequest) {
                setMinimizedPlayer({
                  ...playerRequest,
                  resumeSeconds: Math.max(0, Math.floor(curPos)),
                });
              }
              setPlayerRequest(null);
            }}
            onStartDownload={handleStartPhoneDownload}
          />
        ) : null}

        {/* Startup Splash Reveal */}
        {!introDone && (
          <AppSplashIntro ready={booted && fontsLoaded} onFinish={() => setIntroDone(true)} />
        )}
      </RootSafeShell>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: MIDNIGHT.bg },
  content: { flex: 1 },
  tabBarOuter: {
    backgroundColor: MIDNIGHT.bg,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
  },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(18,20,26,0.96)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingVertical: 5,
    paddingHorizontal: 5,
    gap: 3,
    elevation: 16,
    shadowColor: '#000000',
    shadowOpacity: 0.78,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 42,
    paddingHorizontal: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  tabWrapHome: { flex: 1.45, backgroundColor: 'rgba(56,189,248,0.16)', borderColor: 'rgba(56,189,248,0.4)' },
  tabWrapDiscover: { flex: 1.55, backgroundColor: 'rgba(129,140,248,0.18)', borderColor: 'rgba(129,140,248,0.42)' },
  tabWrapDrive: { flex: 1.45, backgroundColor: 'rgba(96,165,250,0.16)', borderColor: 'rgba(96,165,250,0.42)' },
  tabWrapRg: { flex: 1.32, backgroundColor: 'rgba(244,63,94,0.16)', borderColor: 'rgba(251,113,133,0.4)' },
  tabWrapBrowser: { flex: 1.38, backgroundColor: 'rgba(34,211,238,0.16)', borderColor: 'rgba(34,211,238,0.42)' },
  tabWrapDownloads: { flex: 1.48, backgroundColor: 'rgba(251,191,36,0.16)', borderColor: 'rgba(251,191,36,0.4)' },
  tabLabel: { fontSize: 11, color: '#71717a', fontFamily: FONTS.bold, letterSpacing: 0.05 },
  tabLabelHome: { color: '#e0f2fe', fontFamily: FONTS.extrabold },
  tabLabelDiscover: { color: '#c7d2fe', fontFamily: FONTS.extrabold },
  tabLabelDrive: { color: '#dbeafe', fontFamily: FONTS.extrabold },
  tabLabelRg: { color: '#fecdd3', fontFamily: FONTS.extrabold },
  tabLabelBrowser: { color: '#cffafe', fontFamily: FONTS.extrabold },
  tabLabelDownloads: { color: '#fef3c7', fontFamily: FONTS.extrabold },
  badge: {
    position: 'absolute',
    top: -6,
    right: -8,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#a78bfa',
    borderWidth: 1.5,
    borderColor: '#131519',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#090a0c', fontSize: 9.5, fontFamily: FONTS.extrabold, ...TABULAR_NUMS },
  toast: {
    position: 'absolute',
    bottom: 92,
    alignSelf: 'center',
    backgroundColor: 'rgba(18,21,28,0.96)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
    maxWidth: '90%',
    elevation: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  toastText: { color: '#f4f6f8', fontSize: 12, fontFamily: FONTS.semibold },
  dlCloudBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 62,
    backgroundColor: 'rgba(18,21,28,0.97)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.48)',
    borderRadius: 18,
    paddingLeft: 14,
    paddingRight: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 14,
    shadowColor: '#000000',
    shadowOpacity: 0.62,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  dlCloudEyebrow: { color: '#38bdf8', fontSize: 9.5, fontFamily: FONTS.extrabold, letterSpacing: 0.6 },
  dlCloudTitle: { color: '#f8fafc', fontSize: 12.5, fontFamily: FONTS.bold },
  dlCloudBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#c4b5fd',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  dlCloudBtnText: { color: '#090a0c', fontSize: 11, fontFamily: FONTS.extrabold },
  readyBanner: {
    position: 'absolute',
    top: 10,
    left: 14,
    right: 14,
    backgroundColor: 'rgba(18,21,28,0.97)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.45)',
    borderRadius: 18,
    paddingLeft: 14,
    paddingRight: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    elevation: 14,
    shadowColor: '#000000',
    shadowOpacity: 0.6,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  readyBannerHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  readyDismissBtn: {
    padding: 4,
  },
  readyBannerEyebrow: { color: '#38bdf8', fontSize: 10, fontFamily: FONTS.extrabold, letterSpacing: 0.6 },
  readyBannerTitle: { color: '#f8fafc', fontSize: 13, fontFamily: FONTS.bold },
  readyWatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#e5e7eb',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  readyWatchText: { color: '#090a0c', fontSize: 11, fontFamily: FONTS.extrabold },
  miniPlayerBar: {
    marginHorizontal: 12,
    marginBottom: 6,
    backgroundColor: 'rgba(20,23,30,0.96)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.34)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  miniProgressTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2.5,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  miniProgressFill: {
    height: '100%',
    backgroundColor: '#38bdf8',
  },
  miniPlayerHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniPoster: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#090a0c',
  },
  miniPosterFallback: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: 'rgba(56,189,248,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTitle: { color: '#f8fafc', fontSize: 12.5, fontFamily: FONTS.bold },
  miniSub: { color: '#94a3b8', fontSize: 10.5 },
  miniResumeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 1,
  },
});
