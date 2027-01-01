import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Platform, StatusBar, StyleSheet, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { LumioModal } from './ui/LumioModal';
import { useAndroidSafeInsets } from '../utils/safeArea';
import { VideoPlayer, VideoView } from 'expo-video';
import { PlayerLaunchRequest, SubtitleTrackInfo } from '../types';
import { api } from '../services/api';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { loadCachedTranscript } from '../services/transcriptCache';
import { isPortraitVideoRequest } from '../utils/playerGestures';
import { SpriteCue } from '../utils/spriteParser';
import { VttCaptionCue } from '../utils/vtt';
import { formatDriveFetchTelemetry, formatDuration, formatSpeed } from '../utils/format';
import {
  ASPECT_OPTIONS,
  AudioSubtitlesOverlay,
  ControlsHelpOverlay,
  MoreOptionsOverlay,
} from './PlayerOverlays';
import {
  CAPTION_SIZE_STORAGE_KEY,
  CaptionSizePreset,
  CinemaVideoPlayerProps,
  EMPTY_SERVER_FETCH,
  FetchStatsState,
  HudBannerState,
  SPEED_OPTIONS,
  ServerFetchState,
  ServerSyncedTracksState,
} from './player/playerTypes';
import { hudStyles as styles } from './player/playerHudStyles';
import { usePlayerEngine } from './player/usePlayerEngine';
import { useDriveServerFetch } from './player/useDriveServerFetch';
import { usePlayerTracksSprites } from './player/usePlayerTracksSprites';
import { usePlayerGestures } from './player/usePlayerGestures';
import { PlayerServerFetchOverlay } from './player/PlayerServerFetchOverlay';
import { PlayerHudOverlay } from './player/PlayerHudOverlay';
import { PlayerBookmarksOverlay, useVideoBookmarks } from './player/PlayerBookmarksOverlay';
import { PlayerTranscriptPanel } from './player/PlayerTranscriptPanel';

export type { CinemaVideoPlayerProps };

const PlayerSafeFrame: React.FC<{
  isLandscape: boolean;
  portraitSplit: boolean;
  children: React.ReactNode;
}> = ({ portraitSplit, children }) => {
  const insets = useAndroidSafeInsets();
  const safePortraitBottom = Platform.OS === 'android' ? Math.max(insets.bottom, 52) : insets.bottom;
  // In fullscreen playback (both landscape and full portrait), VideoView spans 100% edge-to-edge
  // across the entire physical screen (including display cutouts). Only HUD controls apply safe insets.
  // When portrait split-screen Transcript is open, pad top/bottom so the transcript drawer stays above nav bar.
  return (
    <View
      style={[
        styles.root,
        portraitSplit
          ? {
              paddingTop: insets.top,
              paddingBottom: safePortraitBottom,
            }
          : null,
      ]}
    >
      {children}
    </View>
  );
};

export const CinemaVideoPlayer: React.FC<CinemaVideoPlayerProps> = ({ request, onClose, onMinimize, onStartDownload }) => {
  const [resolvedUri, setResolvedUri] = useState<string>('');
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const hlsSessionIdRef = useRef<string | null>(null);
  const hlsOpSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [streamOffsetSec, setStreamOffsetSec] = useState(0);
  const [knownDurationSec, setKnownDurationSec] = useState(0);
  const pendingSeekRef = useRef<number | null>(null);

  const [isBuffering, setIsBuffering] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fetchStats, setFetchStats] = useState<FetchStatsState>({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: false });
  const [clientSpeedBps, setClientSpeedBps] = useState(0);
  const lastBufSampleRef = useRef<{ t: number; pos: number }>({ t: 0, pos: 0 });
  const statusEndpointMissingRef = useRef(false);
  const [serverFetch, setServerFetch] = useState<ServerFetchState>(EMPTY_SERVER_FETCH);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [directFallback, setDirectFallback] = useState(false);
  const [serverSyncedTracks, setServerSyncedTracks] = useState<ServerSyncedTracksState>(null);
  const [spriteCues, setSpriteCues] = useState<SpriteCue[]>([]);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [captionSize, setCaptionSize] = useState<CaptionSizePreset>('normal');
  const [speedIdx, setSpeedIdx] = useState(1);
  const [isLandscape, setIsLandscape] = useState(() => !isPortraitVideoRequest(request));
  const [dimOverlayOpacity, setDimOverlayOpacity] = useState(0);

  const brightnessRef = useRef(0.35);
  const volumeRef = useRef(1.0);
  const brightnessFallbackActiveRef = useRef(false);
  const lastBrightnessWriteRef = useRef(0);
  const lastVolumeWriteRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const hudOpacity = useRef(new Animated.Value(1)).current;

  const [switchingAudio, setSwitchingAudio] = useState(false);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState<number | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<VttCaptionCue[]>([]);
  const [loadingSubtitle, setLoadingSubtitle] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [aiCaptionsEnabled, setAiCaptionsEnabled] = useState(true);
  const [aiSubtitleTracks, setAiSubtitleTracks] = useState<SubtitleTrackInfo[]>([]);
  const [selectedAiSubtitleId, setSelectedAiSubtitleId] = useState<string | null>(null);
  const bookmarks = useVideoBookmarks(request);
  const [bookmarkSnapTime, setBookmarkSnapTime] = useState(0);
  const resumeAfterBookmarksRef = useRef(false);
  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const [hudBanner, setHudBanner] = useState<HudBannerState | null>(null);
  const [boost2x, setBoost2x] = useState(false);
  const [skipRipple, setSkipRipple] = useState<{ side: 'left' | 'right'; totalSec: number; nonce: number } | null>(null);
  const skipRippleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferShowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const gestureRef = useRef<{ mode: 'none' | 'brightness' | 'volume' | 'seek'; startX: number; startVal: number; seekTarget: number }>({ mode: 'none', startX: 0, startVal: 0, seekTarget: 0 });
  const hudBannerRef = useRef(hudBanner);
  hudBannerRef.current = hudBanner;
  const lastBannerKeyRef = useRef('');
  const seekSettleUntilRef = useRef(0);
  const lastCommittedBufRef = useRef(0);
  const lastUiTimeCommitRef = useRef(0);
  const hasSubtitleCuesRef = useRef(false);
  hasSubtitleCuesRef.current = subtitleCues.length > 0;
  const streamOffsetSecRef = useRef(streamOffsetSec);
  streamOffsetSecRef.current = streamOffsetSec;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;
  const requestRef = useRef<PlayerLaunchRequest | null>(request);
  const playerRef = useRef<VideoPlayer>(null as unknown as VideoPlayer);

  const displayTime = hlsSessionId ? streamOffsetSec + currentTime : currentTime;
  const displayDuration = Math.max(duration, knownDurationSec);
  const displayTimeRef = useRef(0);
  const displayDurationRef = useRef(0);
  displayTimeRef.current = displayTime;
  displayDurationRef.current = displayDuration;

  const flashBanner = useCallback((kind: HudBannerState['kind'], text: string, progress?: number) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    const key = `${kind}|${text}|${typeof progress === 'number' ? Math.round(progress * 100) : ''}`;
    if (key === lastBannerKeyRef.current) return;
    lastBannerKeyRef.current = key;
    setHudBanner({ kind, text, progress });
  }, []);

  const clearBannerSoon = useCallback((delayMs = 850) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => { lastBannerKeyRef.current = ''; setHudBanner(null); }, delayMs);
  }, []);

  const triggerSkipRipple = useCallback((side: 'left' | 'right', totalSec: number) => {
    if (skipRippleTimerRef.current) clearTimeout(skipRippleTimerRef.current);
    setSkipRipple({ side, totalSec, nonce: Date.now() });
    skipRippleTimerRef.current = setTimeout(() => setSkipRipple(null), 780);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    AsyncStorage.getItem(CAPTION_SIZE_STORAGE_KEY)
      .then((val) => {
        if (mountedRef.current && (val === 'compact' || val === 'normal' || val === 'large')) {
          setCaptionSize(val);
        }
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      hlsOpSeqRef.current += 1;
      if (skipRippleTimerRef.current) clearTimeout(skipRippleTimerRef.current);
    };
  }, []);

  const handleSelectCaptionSize = useCallback(
    (next: CaptionSizePreset) => {
      setCaptionSize(next);
      AsyncStorage.setItem(CAPTION_SIZE_STORAGE_KEY, next).catch(() => {});
      const label = next === 'compact' ? 'Compact' : next === 'large' ? 'Large' : 'Normal';
      flashBanner('audio', `Captions: ${label}`);
      clearBannerSoon(950);
    },
    [flashBanner, clearBannerSoon]
  );

  const handlePinchAspect = useCallback(
    (targetIdx: 0 | 1) => {
      setAspectIdx((prev) => {
        if (prev === targetIdx) return prev;
        Haptics.selectionAsync().catch(() => {});
        flashBanner('audio', targetIdx === 1 ? 'Zoom: Fill' : 'Zoom: Fit');
        clearBannerSoon(950);
        return targetIdx;
      });
    },
    [flashBanner, clearBannerSoon]
  );

  useEffect(() => {
    hlsOpSeqRef.current += 1;
    if (!request) {
      setResolvedUri(''); setHlsSessionId(null); hlsSessionIdRef.current = null;
      setStreamOffsetSec(0); setKnownDurationSec(0); pendingSeekRef.current = null;
      setHelpOpen(false); setMoreMenuOpen(false);
      return;
    }
    const resumeAt = request.resumeSeconds && request.resumeSeconds > 5 ? Math.floor(request.resumeSeconds) : 0;
    const initialKnownDur = Number(request.durationSeconds || 0) > 0 ? Number(request.durationSeconds) : 0;
    const shouldDownloadFirst = Boolean(request.isCloudStream && request.videoId);
    setDirectFallback(false); setFetchAttempt(0); setServerSyncedTracks(null); setSpriteCues([]);
    setCurrentTime(0); setBufferedTime(0); setDuration(0); setStreamOffsetSec(0); setKnownDurationSec(initialKnownDur);
    setFetchStats({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: Boolean(request.isCloudStream) });
    setClientSpeedBps(0);
    lastBufSampleRef.current = { t: Date.now(), pos: 0 };
    lastCommittedBufRef.current = 0; seekSettleUntilRef.current = 0; lastUiTimeCommitRef.current = 0;
    lastBannerKeyRef.current = ''; setHudBanner(null);
    if (bufferShowTimerRef.current) { clearTimeout(bufferShowTimerRef.current); bufferShowTimerRef.current = null; }
    statusEndpointMissingRef.current = false;
    if (shouldDownloadFirst) {
      setIsBuffering(false); setResolvedUri('');
      setServerFetch({ active: true, phase: 'starting', percentage: 0, downloadedBytes: 0, totalBytes: Number(request.fileSizeBytes || 0), speedBps: 0, etaSeconds: 0, stage: 'Fetching full file from Google Drive to server...', error: null });
    } else {
      const localReq = Boolean(request.isLocalFile) || /^(?:file|content):\/\//i.test(request.uri || '');
      setIsBuffering(!localReq); setServerFetch(EMPTY_SERVER_FETCH); setResolvedUri(request.uri);
    }
    setHlsSessionId(null); hlsSessionIdRef.current = null;
    pendingSeekRef.current = resumeAt > 0 ? resumeAt : null;
    setAudioMenuOpen(false); setSelectedAudioTrack(-1); setSelectedSubtitleTrack(null);
    setSubtitleCues([]); setLoadingSubtitle(false); setHelpOpen(false); setMoreMenuOpen(false);
    setTranscriptOpen(false); setAiCaptionsEnabled(true);
    setAiSubtitleTracks([]); setSelectedAiSubtitleId(null);
    playStartRef.current = Date.now(); startupReportedRef.current = false;
  }, [request]);

  const { player, spriteHeaders } = usePlayerEngine({
    request, resolvedUri, speedIdx, volumeRef, brightnessRef, brightnessFallbackActiveRef,
    hlsSessionIdRef, pendingSeekRef, bufferShowTimerRef, bannerTimerRef, longPressTimerRef,
    playStartRef, startupReportedRef, hudBannerRef, gestureModeRef: gestureRef, lastBannerKeyRef,
    isScrubbingRef, seekSettleUntilRef, streamOffsetSecRef, durationRef, displayTimeRef,
    displayDurationRef, hudVisibleRef, hasSubtitleCuesRef, lastUiTimeCommitRef, lastCommittedBufRef,
    lastBufSampleRef, requestRef, playerRef, setIsLandscape, setDimOverlayOpacity, setIsPlaying,
    setIsBuffering, setHudBanner, setDuration, setCurrentTime, setBufferedTime, setClientSpeedBps, onClose,
  });

  useDriveServerFetch({
    request, fetchAttempt, directFallback, serverFetchActive: serverFetch.active, isBuffering,
    playerRef, statusEndpointMissingRef, setServerSyncedTracks, setServerFetch, setIsBuffering,
    setResolvedUri, setFetchStats,
  });

  const closeBookmarksOverlay = useCallback((shouldResume = true) => {
    bookmarks.setOpen(false);
    if (shouldResume && resumeAfterBookmarksRef.current) {
      resumeAfterBookmarksRef.current = false;
      try { playerRef.current?.play(); } catch {}
    } else {
      resumeAfterBookmarksRef.current = false;
    }
  }, [bookmarks.setOpen]);

  const gestures = usePlayerGestures({
    request, player, playerRef, displayTime, displayDuration, streamOffsetSec, duration,
    locked, audioMenuOpen, helpOpen, moreMenuOpen, bookmarksOpen: bookmarks.open, hudVisible, boost2x, speedIdx, hudOpacity,
    mountedRef, hlsOpSeqRef, hlsSessionIdRef, brightnessRef, volumeRef, brightnessFallbackActiveRef,
    lastBrightnessWriteRef, lastVolumeWriteRef, isScrubbingRef, hudTimerRef, longPressTimerRef,
    lastTapRef, gestureRef, seekSettleUntilRef, lastUiTimeCommitRef, displayTimeRef, displayDurationRef,
    setDimOverlayOpacity, setHudVisible, setIsBuffering, setStreamOffsetSec, setCurrentTime,
    setKnownDurationSec, setResolvedUri, setHelpOpen, setMoreMenuOpen, setAudioMenuOpen,
    setBookmarksOpen: (openVal: boolean) => { if (!openVal) closeBookmarksOverlay(true); else bookmarks.setOpen(true); },
    setBoost2x, onPinchAspect: handlePinchAspect, onTriggerSkipRipple: triggerSkipRipple, flashBanner, clearBannerSoon, onClose,
  });

  const tracksSprites = usePlayerTracksSprites({
    request, serverFetchActive: serverFetch.active, displayTime, displayDuration,
    isLandscape, subtitleCues, mountedRef, requestRef, hlsOpSeqRef, hlsSessionIdRef,
    pendingSeekRef, displayTimeRef, displayDurationRef, setSpriteCues,
    setAudioMenuOpen, setHlsSessionId, setStreamOffsetSec, setCurrentTime, setKnownDurationSec,
    setSelectedAudioTrack, setResolvedUri, setSwitchingAudio, setIsBuffering,
    setSelectedSubtitleTrack, setSubtitleCues, setLoadingSubtitle, setIsLandscape,
    wakeHud: gestures.wakeHud, flashBanner, clearBannerSoon,
  });

  const reqSubType = request?.subtitleSource?.sourceType;
  const reqSubId = request?.subtitleSource?.sourceId;
  const reqSubAcct = request?.subtitleSource?.accountId;
  const reqVideoId = request?.videoId;
  const resolvedSubtitleSource = useMemo(() => {
    if (reqSubType && reqSubId) {
      return { sourceType: reqSubType, sourceId: reqSubId, accountId: reqSubAcct };
    }
    if (reqVideoId) {
      return { sourceType: 'local' as const, sourceId: reqVideoId };
    }
    return null;
  }, [reqSubType, reqSubId, reqSubAcct, reqVideoId]);

  const aiTrackSeqRef = useRef(0);

  const loadAiTrackCues = useCallback(async (track: SubtitleTrackInfo | null) => {
    const seq = ++aiTrackSeqRef.current;
    if (!track) {
      setSelectedAiSubtitleId(null);
      setAiCaptionsEnabled(false);
      setSubtitleCues([]);
      return;
    }
    setLoadingSubtitle(true);
    setSelectedSubtitleTrack(null);
    setSelectedAiSubtitleId(track.track_id);
    setAiCaptionsEnabled(true);
    try {
      // Try offline bundled cache first when playing a local offline download
      if (resolvedSubtitleSource) {
        const cached = await loadCachedTranscript(
          resolvedSubtitleSource.sourceType,
          resolvedSubtitleSource.sourceId,
          { allowOfflineVault: Boolean(request?.isLocalFile) }
        );
        const cachedCues = cached?.cuesByTrack?.[track.track_id];
        if (cachedCues && cachedCues.length > 0 && mountedRef.current && seq === aiTrackSeqRef.current) {
          setSubtitleCues(
            cachedCues.map((c) => ({
              start: c.start_ms / 1000,
              end: c.end_ms / 1000,
              text: c.text,
            }))
          );
          setLoadingSubtitle(false);
          return;
        }
      }
      const res = await api.getSubtitleCuesJson(track.track_id);
      if (!mountedRef.current || seq !== aiTrackSeqRef.current) return;
      const mapped = (res.cues || []).map((c) => ({
        start: c.start_ms / 1000,
        end: c.end_ms / 1000,
        text: c.text,
      }));
      setSubtitleCues(mapped);
    } catch {
      if (mountedRef.current && seq === aiTrackSeqRef.current) {
        flashBanner('audio', 'Could not load subtitle track');
        clearBannerSoon(1300);
      }
    } finally {
      if (mountedRef.current && seq === aiTrackSeqRef.current) setLoadingSubtitle(false);
    }
  }, [flashBanner, clearBannerSoon, resolvedSubtitleSource, request?.isLocalFile]);

  // Auto-discover and load saved AI-generated subtitles on video open (works 100% offline for bundled downloads)
  useEffect(() => {
    if (!resolvedSubtitleSource) return;
    let cancelled = false;
    let loadedFromCache = false;
    if (request?.isLocalFile) {
      // Offline files prioritize instant local cache; only check server silently if no cached transcript was found
      loadCachedTranscript(resolvedSubtitleSource.sourceType, resolvedSubtitleSource.sourceId, {
        allowOfflineVault: true,
      })
        .then((cached) => {
          if (cancelled || !mountedRef.current) return;
          if (cached && cached.tracks.length > 0) {
            loadedFromCache = true;
            setAiSubtitleTracks(cached.tracks);
            const first = cached.tracks[0];
            const firstCues = cached.cuesByTrack[first.track_id];
            if (firstCues && firstCues.length > 0) {
              setSelectedSubtitleTrack(null);
              setSelectedAiSubtitleId(first.track_id);
              setAiCaptionsEnabled(true);
              setSubtitleCues(
                firstCues.map((c) => ({
                  start: c.start_ms / 1000,
                  end: c.end_ms / 1000,
                  text: c.text,
                }))
              );
            }
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    loadCachedTranscript(resolvedSubtitleSource.sourceType, resolvedSubtitleSource.sourceId, {
      allowOfflineVault: false,
    })
      .then((cached) => {
        if (cancelled || !mountedRef.current || !cached || cached.tracks.length === 0) return;
        loadedFromCache = true;
        setAiSubtitleTracks(cached.tracks);
        const first = cached.tracks[0];
        const firstCues = cached.cuesByTrack[first.track_id];
        if (firstCues && firstCues.length > 0) {
          setSelectedSubtitleTrack(null);
          setSelectedAiSubtitleId(first.track_id);
          setAiCaptionsEnabled(true);
          setSubtitleCues(
            firstCues.map((c) => ({
              start: c.start_ms / 1000,
              end: c.end_ms / 1000,
              text: c.text,
            }))
          );
        }
      })
      .catch(() => {});
    api
      .listSubtitles(resolvedSubtitleSource.sourceType, resolvedSubtitleSource.sourceId)
      .then((res) => {
        if (cancelled || !mountedRef.current) return;
        const found = res.tracks || [];
        if (found.length > 0) {
          setAiSubtitleTracks(found);
          if (!loadedFromCache) {
            loadAiTrackCues(found[0]);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [resolvedSubtitleSource?.sourceType, resolvedSubtitleSource?.sourceId, request?.isLocalFile, loadAiTrackCues]);

  const handleSyncAiCues = useCallback(
    (rawCues: Array<{ start_ms: number; end_ms: number; text: string }>, enabled: boolean) => {
      if (!enabled || rawCues.length === 0) {
        if (selectedSubtitleTrack === null) setSubtitleCues([]);
        return;
      }
      setSubtitleCues(
        rawCues.map((c) => ({
          start: c.start_ms / 1000,
          end: c.end_ms / 1000,
          text: c.text,
        }))
      );
    },
    [selectedSubtitleTrack]
  );

  // Bucket subtitle cue timestamps into up to 48 normalized 0..1 seekbar speech markers
  const speechMarkers = useMemo(() => {
    if (!subtitleCues.length || displayDuration <= 0) return undefined;
    const buckets = new Set<number>();
    const out: number[] = [];
    for (let i = 0; i < subtitleCues.length; i++) {
      const r = subtitleCues[i].start / displayDuration;
      if (r <= 0.01 || r >= 0.99) continue;
      const bucket = Math.floor(r * 48);
      if (!buckets.has(bucket)) {
        buckets.add(bucket);
        out.push(r);
      }
    }
    return out.length > 0 ? out : undefined;
  }, [subtitleCues, displayDuration]);

  const portraitSplit = !isLandscape && transcriptOpen;

  // True Android immersive sticky fullscreen: hide status & navigation bars and extend into
  // display cutouts across Activity + Modal Dialog windows whenever playing fullscreen.
  // Restores system bars automatically when opening portrait split transcript or closing player.
  useEffect(() => {
    const immersive = Boolean(request && !portraitSplit);
    nativeBrowserBridge.setImmersiveMode(immersive);
    const reapply = immersive
      ? setTimeout(() => {
          nativeBrowserBridge.setImmersiveMode(true);
        }, 250)
      : null;
    const sub = immersive
      ? AppState.addEventListener('change', (state) => {
          if (state === 'active') nativeBrowserBridge.setImmersiveMode(true);
        })
      : null;
    return () => {
      if (reapply) clearTimeout(reapply);
      sub?.remove();
      nativeBrowserBridge.setImmersiveMode(false);
    };
  }, [request, isLandscape, portraitSplit]);

  if (!request) return null;

  const isLocalFile = Boolean(request.isLocalFile) || /^(?:file|content):\/\//i.test(resolvedUri || request.uri || '');
  const effectiveAudioTracks = serverSyncedTracks?.audio?.length ? serverSyncedTracks.audio : request.audioTracks || [];
  const effectiveSubtitleTracks = serverSyncedTracks?.subs?.length ? serverSyncedTracks.subs : request.subtitleTracks || [];
  const aspect = ASPECT_OPTIONS[aspectIdx];
  const canOpenTrackMenu = Boolean(
    aiSubtitleTracks.length > 0 ||
      (!isLocalFile && Boolean(request.videoId || effectiveAudioTracks.length > 0 || effectiveSubtitleTracks.length > 0))
  );
  const effectiveBufferedSec = isLocalFile
    ? displayDuration
    : hlsSessionId
      ? streamOffsetSec + bufferedTime
      : bufferedTime;
  const bufferedAheadSec = isLocalFile ? Math.max(0, displayDuration - displayTime) : Math.max(0, bufferedTime - currentTime);
  const loadedPct = isLocalFile
    ? 100
    : displayDuration > 0
      ? Math.min(100, Math.max(0, Math.round((effectiveBufferedSec / displayDuration) * 100)))
      : 0;
  const effectiveSpeedBps = isLocalFile ? 0 : fetchStats.speedBps > 0 ? fetchStats.speedBps : clientSpeedBps;
  const driveSpeedStr = isLocalFile ? '' : formatSpeed(effectiveSpeedBps);
  const drivePillText = fetchStats.fetching && driveSpeedStr ? `Drive · ${driveSpeedStr}` : bufferedAheadSec >= 1 ? `Drive · ${Math.round(bufferedAheadSec)}s` : 'Google Drive';
  const showCornerTelemetry =
    !isLocalFile &&
    !portraitSplit &&
    !serverFetch.active &&
    !locked &&
    (request.isCloudStream ? hudVisible || isBuffering : isBuffering) &&
    (Boolean(driveSpeedStr) || loadedPct > 0);

  const handleBackPress = () => {
    if (transcriptOpen) {
      setTranscriptOpen(false);
      gestures.wakeHud();
      return;
    }
    gestures.handleRequestClose();
  };

  return (
    <LumioModal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      providerStyle={styles.root}
      onShow={() => {
        if (!portraitSplit) nativeBrowserBridge.setImmersiveMode(true);
      }}
      onRequestClose={handleBackPress}
    >
      <StatusBar hidden={!portraitSplit} translucent backgroundColor="transparent" barStyle="light-content" />
      <PlayerSafeFrame isLandscape={isLandscape} portraitSplit={portraitSplit}>
          <View
            style={
              portraitSplit
                ? { width: '100%', aspectRatio: 16 / 9, minHeight: 228, backgroundColor: '#000', overflow: 'hidden' }
                : { flex: 1, width: '100%', height: '100%', backgroundColor: '#000', overflow: 'hidden' }
            }
          >
            <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={aspect.key} nativeControls={false} allowsPictureInPicture={false} />
            {dimOverlayOpacity > 0 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: dimOverlayOpacity }]} />}
            <View style={StyleSheet.absoluteFill} {...gestures.panResponder.panHandlers} />

            <PlayerServerFetchOverlay
              request={request} serverFetch={serverFetch} hudBanner={hudBanner} isBuffering={isLocalFile ? false : isBuffering}
              switchingAudio={switchingAudio}
              driveTelemetryText={formatDriveFetchTelemetry({ speedBps: effectiveSpeedBps, bufferedAheadSec, cachedBytes: fetchStats.cachedBytes, activeWorkers: fetchStats.activeWorkers })}
              bufferedAheadSec={bufferedAheadSec} boost2x={boost2x} skipRipple={skipRipple}
              showCornerTelemetry={showCornerTelemetry}
              hudVisible={hudVisible} locked={locked} driveSpeedStr={driveSpeedStr} loadedPct={loadedPct}
              onClose={onClose} onRetryFetch={() => setFetchAttempt((n) => n + 1)}
              onStreamDirectly={(uri) => { setDirectFallback(true); setServerFetch(EMPTY_SERVER_FETCH); setIsBuffering(true); setResolvedUri(uri); }}
              onUnlock={() => { setLocked(false); gestures.wakeHud(); }}
            />

            <PlayerHudOverlay
              request={request} hudOpacity={hudOpacity} locked={locked} hudVisible={hudVisible} isLandscape={isLandscape} compact={portraitSplit} isPlaying={isPlaying}
            isLocalFile={isLocalFile} isBuffering={isLocalFile ? false : isBuffering}
            displayTime={displayTime} displayDuration={displayDuration} effectiveBufferedSec={effectiveBufferedSec}
            loadedPct={loadedPct} drivePillText={drivePillText} spriteCues={spriteCues} spriteHeaders={spriteHeaders}
            speechMarkers={speechMarkers}
            canOpenTrackMenu={canOpenTrackMenu} loadingSubtitle={loadingSubtitle} selectedSubtitleTrack={selectedSubtitleTrack}
            hasActiveSubtitle={Boolean(selectedAiSubtitleId && aiCaptionsEnabled)}
            selectedAudioTrack={selectedAudioTrack} speed={SPEED_OPTIONS[speedIdx]} aspectLabel={aspect.label} bookmarkCount={bookmarks.items.length}
            transcriptOpen={transcriptOpen} canOpenTranscript={aiSubtitleTracks.length > 0 || Boolean(resolvedSubtitleSource && !request.isLocalFile)}
            activeSubtitleText={tracksSprites.activeSubtitleText}
            captionSize={captionSize}
            onClose={onClose} onMinimize={onMinimize ? () => onMinimize(Math.floor(displayTimeRef.current || 0)) : undefined}
            onOpenBookmarks={() => {
              setAudioMenuOpen(false);
              setHelpOpen(false);
              setMoreMenuOpen(false);
              setBookmarkSnapTime(displayTimeRef.current || 0);
              resumeAfterBookmarksRef.current = isPlaying;
              if (isPlaying) {
                try { player.pause(); } catch {}
              }
              bookmarks.setOpen(true);
              setHudVisible(true);
            }}
            onToggleTranscript={() => {
              setAudioMenuOpen(false);
              setHelpOpen(false);
              setMoreMenuOpen(false);
              setTranscriptOpen((v) => !v);
            }}
            onLock={() => setLocked(true)}
            onOpenMore={() => { setAudioMenuOpen(false); setHelpOpen(false); setMoreMenuOpen(true); setHudVisible(true); }}
            onTogglePlayPause={() => { try { isPlaying ? player.pause() : player.play(); } catch {} gestures.wakeHud(); }}
            onOpenAudioMenu={() => { setHelpOpen(false); setMoreMenuOpen(false); setAudioMenuOpen(true); setHudVisible(true); }}
            onCycleSpeed={() => { const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length; setSpeedIdx(nextIdx); try { player.playbackRate = SPEED_OPTIONS[nextIdx]; } catch {} gestures.wakeHud(); }}
            onCycleAspect={() => {
              const nextIdx = (aspectIdx + 1) % ASPECT_OPTIONS.length;
              setAspectIdx(nextIdx);
              flashBanner('audio', `Screen: ${ASPECT_OPTIONS[nextIdx].label}`);
              clearBannerSoon(900);
              gestures.wakeHud();
            }}
            onScrubStart={gestures.handleScrubStart} onScrubEnd={gestures.handleScrubEnd} onScrubCancel={gestures.handleScrubCancel}
          />
        </View>

        {transcriptOpen && (
          <PlayerTranscriptPanel
            visible={transcriptOpen}
            isLandscape={isLandscape}
            title={request.title}
            source={resolvedSubtitleSource}
            currentTimeSec={displayTime}
            captionsEnabled={aiCaptionsEnabled}
            onToggleCaptions={setAiCaptionsEnabled}
            onTracksLoaded={(nextTracks) => {
              setAiSubtitleTracks(nextTracks);
              if (nextTracks.length > 0) {
                setSelectedAiSubtitleId(nextTracks[0].track_id);
                setAiCaptionsEnabled(true);
              } else {
                setSelectedAiSubtitleId(null);
                setAiCaptionsEnabled(false);
                setSubtitleCues([]);
              }
            }}
            onSyncCuesToPlayer={handleSyncAiCues}
            onSeekToMs={(ms) => {
              gestures.handleScrubEnd(ms / 1000);
            }}
            onClose={() => setTranscriptOpen(false)}
            onFlashBanner={(msg) => {
              flashBanner('audio', msg);
              clearBannerSoon(1400);
            }}
          />
        )}

        {moreMenuOpen && (
          <MoreOptionsOverlay
            aspectIdx={aspectIdx} isLandscape={isLandscape} canDownloadOffline={Boolean(request.downloadUrl && onStartDownload)}
            onUseWebsitePlayer={request.onFallbackToWebPlayer ? () => {
              const fallback = request.onFallbackToWebPlayer;
              setMoreMenuOpen(false);
              onClose();
              fallback?.();
            } : undefined}
            onSelectAspect={setAspectIdx} onRotateScreen={() => { tracksSprites.toggleOrientation(); setMoreMenuOpen(false); }}
            onDownloadOffline={() => {
              if (!request.downloadUrl || !onStartDownload) return;
              onStartDownload(request.downloadUrl, request.title, request.headers);
              setMoreMenuOpen(false); flashBanner('audio', 'Added to Downloads'); clearBannerSoon(1300);
            }}
            onOpenHelp={() => { setMoreMenuOpen(false); setHelpOpen(true); }}
            onClose={() => { setMoreMenuOpen(false); gestures.wakeHud(); }}
          />
        )}
        {bookmarks.open && (
          <PlayerBookmarksOverlay
            currentTime={bookmarkSnapTime}
            items={bookmarks.items}
            onAdd={(sec, lbl) => {
              bookmarks.addBookmark(sec, lbl);
              flashBanner('audio', `Bookmarked ${formatDuration(sec) || '0:00'}`);
              clearBannerSoon(1200);
            }}
            onRemove={bookmarks.removeBookmark}
            onJump={(sec) => {
              closeBookmarksOverlay(true);
              gestures.handleScrubEnd(sec);
            }}
            onClose={() => {
              closeBookmarksOverlay(true);
              gestures.wakeHud();
            }}
          />
        )}
        {helpOpen && <ControlsHelpOverlay onClose={() => { setHelpOpen(false); setMoreMenuOpen(false); gestures.wakeHud(); }} />}
        {audioMenuOpen && (
          <AudioSubtitlesOverlay
            audioTracks={effectiveAudioTracks} subtitleTracks={effectiveSubtitleTracks}
            aiSubtitleTracks={aiSubtitleTracks}
            selectedAudioTrack={selectedAudioTrack} selectedSubtitleTrack={selectedSubtitleTrack}
            selectedAiSubtitleId={selectedAiSubtitleId}
            captionSize={captionSize}
            onSelectCaptionSize={handleSelectCaptionSize}
            onSelectAudioTrack={tracksSprites.handleSelectAudioTrack}
            onSelectSubtitleTrack={(idx) => {
              setSelectedAiSubtitleId(null);
              setAiCaptionsEnabled(false);
              tracksSprites.handleSelectSubtitleTrack(idx);
            }}
            onSelectAiSubtitleTrack={(tr) => {
              loadAiTrackCues(tr);
              setAudioMenuOpen(false);
              gestures.wakeHud();
              flashBanner('audio', tr ? `Subtitles: ${tr.label || tr.language.toUpperCase()}` : 'Subtitles Off');
              clearBannerSoon(1200);
            }}
            onClose={() => { setAudioMenuOpen(false); gestures.wakeHud(); }}
          />
        )}
        </PlayerSafeFrame>
    </LumioModal>
  );
};
