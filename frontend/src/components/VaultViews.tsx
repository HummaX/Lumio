import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Grid2x2,
  Loader2,
  Maximize2,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useSignedMediaUrls } from '../hooks/useSignedMediaUrls';
import { VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, formatDuration } from '../utils/format';

export type VaultViewMode = 'grid' | 'reels' | 'wall';

interface VaultViewProps {
  videos: VideoItem[];
  suspended?: boolean;
  onPlay: (video: VideoItem) => void;
  onOpenSubtitles?: (video: VideoItem) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const VaultReelsView: React.FC<VaultViewProps> = ({
  videos,
  suspended = false,
  onPlay,
  onOpenSubtitles,
  onDownloadDevice,
  onDelete,
}) => {
  const playable = useMemo(
    () =>
      videos.filter((v) => {
        const st = String(v.status || '').toUpperCase();
        return st === 'LOCAL_READY' || st === 'READY' || st === 'REMOTE_ONLY';
      }),
    [videos]
  );
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loungeMode, setLoungeMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [reelError, setReelError] = useState(false);
  const reelVideoRef = useRef<HTMLVideoElement>(null);
  const touchStartYRef = useRef<number | null>(null);
  const retriedIdsRef = useRef<Set<string>>(new Set());
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;

  useEffect(() => {
    setIndex((i) => (playable.length === 0 ? 0 : Math.min(i, playable.length - 1)));
  }, [playable.length]);

  const safeIdx = playable.length > 0 ? Math.min(index, playable.length - 1) : 0;
  const current = playable[safeIdx];
  const nextItem = playable.length > 1 ? playable[(safeIdx + 1) % playable.length] : undefined;
  const prefetchIds = useMemo(
    () => [current?.video_id || '', nextItem?.video_id || ''].filter(Boolean),
    [current?.video_id, nextItem?.video_id]
  );
  const { urls: signedUrls, refreshUrl } = useSignedMediaUrls(prefetchIds);
  const currentSigned = current ? signedUrls[current.video_id] : undefined;
  const currentStreamUrl = currentSigned?.streamUrl;
  const currentPosterUrl = currentSigned?.posterUrl ?? current?.poster_url ?? undefined;

  useEffect(() => {
    setPaused(false);
    setProgressPct(0);
    setReelError(false);
  }, [current?.video_id]);

  useEffect(() => {
    const vid = reelVideoRef.current;
    if (!vid) return;
    if (suspended || paused) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
  }, [suspended, paused, current?.video_id]);

  useEffect(() => {
    if (suspended) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        setIndex((i) => (playable.length ? (i + 1) % playable.length : 0));
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        setIndex((i) => (playable.length ? (i - 1 + playable.length) % playable.length : 0));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playable.length, suspended]);

  useEffect(() => {
    if (suspended || !loungeMode || playable.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((cur) => {
        const next = Math.floor(Math.random() * playable.length);
        return next === cur ? (cur + 1) % playable.length : next;
      });
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [suspended, loungeMode, playable.length]);

  if (!current) {
    return (
      <div className="dc-vault-command rounded-2xl p-12 text-center space-y-3">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center">
          <Film className="w-5 h-5 text-violet-300" />
        </div>
        <p className="font-display text-sm font-bold text-white">No playable vault clips for Reels yet</p>
        <p className="text-xs text-neutral-400">Ready clips in your vault will automatically stream here.</p>
      </div>
    );
  }

  const title = formatDisplayTitle(current.title);

  return (
    <div className="max-w-xl mx-auto space-y-3.5">
      <div className="dc-vault-stat rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/20 border border-violet-400/35 font-mono text-[11px] font-bold text-violet-200">
            <span>{safeIdx + 1}</span>
            <span className="text-zinc-400">/</span>
            <span>{playable.length}</span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-zinc-400">
            <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 font-mono text-[10px]">↑</kbd>
            <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 font-mono text-[10px]">↓</kbd>
            <span>switch</span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLoungeMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition ${
              loungeMode
                ? 'bg-violet-500/25 border-violet-400/55 text-violet-100 shadow-[0_0_16px_-6px_rgba(139,92,246,0.65)]'
                : 'bg-white/[0.05] border-white/10 text-neutral-300 hover:bg-white/10'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>{loungeMode ? 'Lounge ON (15s)' : 'Auto-Shuffle'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition ${
              muted
                ? 'bg-white/[0.05] hover:bg-white/10 border-white/10 text-neutral-200'
                : 'bg-emerald-500/18 border-emerald-400/40 text-emerald-200'
            }`}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-300" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-300" />}
            <span>{muted ? 'Muted' : 'Sound ON'}</span>
          </button>
        </div>
      </div>

      <div
        onTouchStart={(e) => {
          touchStartYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartYRef.current == null || playable.length <= 1) return;
          const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
          const deltaY = touchStartYRef.current - endY;
          touchStartYRef.current = null;
          if (Math.abs(deltaY) < 48) return;
          if (deltaY > 0) {
            setIndex((i) => (i + 1) % playable.length);
          } else {
            setIndex((i) => (i - 1 + playable.length) % playable.length);
          }
        }}
        className="dc-theater-player relative rounded-3xl overflow-hidden bg-black border border-violet-400/25 aspect-[9/14] max-h-[75dvh] mx-auto flex items-center justify-center shadow-[0_28px_72px_-20px_rgba(0,0,0,0.92),0_0_44px_-18px_rgba(139,92,246,0.38)]"
      >
        <div className="pointer-events-none absolute top-3 left-3 right-3 z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[10px] font-bold uppercase tracking-wider text-violet-200">
            <span className="w-1.5 h-1.5 rounded-full bg-violet-400" />
            <span>Velvet Reels</span>
          </span>
          {current.has_subtitles && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/80 backdrop-blur-md border border-violet-300/40 text-[10px] font-bold text-white">
              <Captions className="w-3 h-3" />
              <span>CC</span>
            </span>
          )}
        </div>

        {currentStreamUrl ? (
          <video
            ref={reelVideoRef}
            key={`${current.video_id}:${currentStreamUrl}`}
            src={currentStreamUrl}
            poster={currentPosterUrl}
            autoPlay={!suspended}
            loop
            playsInline
            muted={muted}
            controls={false}
            onPlay={() => {
              setPaused(false);
              setReelError(false);
            }}
            onPause={() => {
              if (!suspendedRef.current) setPaused(true);
            }}
            onError={() => {
              if (!retriedIdsRef.current.has(current.video_id)) {
                retriedIdsRef.current.add(current.video_id);
                refreshUrl(current.video_id);
              } else {
                setReelError(true);
              }
            }}
            onTimeUpdate={(e) => {
              const vid = e.currentTarget;
              if (vid.duration && !Number.isNaN(vid.duration)) {
                setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
              }
            }}
            onClick={(e) => {
              const vid = e.currentTarget;
              if (vid.paused) vid.play().catch(() => {});
              else vid.pause();
            }}
            className="w-full h-full object-contain cursor-pointer"
          />
        ) : (
          <div className="flex items-center gap-2 text-xs font-mono text-neutral-300">
            <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
            <span>Securing stream...</span>
          </div>
        )}

        {reelError && (
          <div className="absolute inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-2.5 p-4 text-center z-10">
            <p className="text-xs font-semibold text-white">Could not load this clip</p>
            <button
              type="button"
              onClick={() => {
                retriedIdsRef.current.delete(current.video_id);
                setReelError(false);
                refreshUrl(current.video_id);
              }}
              className="btn-accent px-4 py-1.5 rounded-full text-xs font-bold"
            >
              Retry
            </button>
          </div>
        )}

        {paused && !suspended && !reelError && currentStreamUrl && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-14 h-14 rounded-full bg-black/70 border border-violet-300/35 shadow-[0_0_28px_rgba(139,92,246,0.45)] flex items-center justify-center text-white backdrop-blur-md">
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </div>
          </div>
        )}

        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex flex-col gap-2">
          <button
            type="button"
            aria-label="Previous clip"
            onClick={() => setIndex((i) => (i - 1 + playable.length) % playable.length)}
            className="p-2.5 rounded-full bg-black/60 hover:bg-violet-500/40 backdrop-blur-md border border-white/20 text-white transition"
          >
            <ChevronUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Next clip"
            onClick={() => setIndex((i) => (i + 1) % playable.length)}
            className="p-2.5 rounded-full bg-black/60 hover:bg-violet-500/40 backdrop-blur-md border border-white/20 text-white transition"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>

        <div className="absolute inset-x-0 bottom-0 p-4 pb-5 bg-gradient-to-t from-black/95 via-black/55 to-transparent flex items-end justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <p className="font-display text-sm font-bold text-white truncate">{title}</p>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
              {current.resolution_tag && (
                <span className="px-1.5 py-0.5 rounded-md bg-violet-500/30 border border-violet-300/35 text-violet-100 font-bold">
                  {current.resolution_tag}
                </span>
              )}
              {formatDuration(current.duration_seconds) && (
                <span className="px-1.5 py-0.5 rounded-md bg-white/15 text-white">
                  {formatDuration(current.duration_seconds)}
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-neutral-200">
                {formatBytes(current.file_size_bytes)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onPlay(current)}
              title="Open full player"
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/15 text-white transition"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            {onOpenSubtitles && (
              <button
                type="button"
                onClick={() => onOpenSubtitles(current)}
                title="Generate Subtitles"
                className="p-2 rounded-xl bg-violet-500/30 hover:bg-violet-500/45 backdrop-blur-md border border-violet-300/35 text-violet-100 transition"
              >
                <Captions className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownloadDevice(current)}
              title="Download"
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/15 text-white transition"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(current.video_id, title)}
              title="Delete"
              className="p-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 backdrop-blur-md border border-rose-300/30 text-rose-200 transition"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-white/15">
          <div
            className="h-full bg-gradient-to-r from-violet-400 via-fuchsia-400 to-sky-400 shadow-[0_0_12px_rgba(167,139,250,0.85)] transition-[width] duration-150"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
};

export const VaultSplitWallView: React.FC<{
  videos: VideoItem[];
  suspended?: boolean;
  onPlay: (video: VideoItem) => void;
}> = ({ videos, suspended = false, onPlay }) => {
  const playable = useMemo(
    () =>
      videos.filter((v) => {
        const st = String(v.status || '').toUpperCase();
        return st === 'LOCAL_READY' || st === 'READY';
      }),
    [videos]
  );
  const [slotCount, setSlotCount] = useState<2 | 4>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 2 : 4
  );
  const [slotSeed, setSlotSeed] = useState(0);
  const [activeAudioIdx, setActiveAudioIdx] = useState<number | null>(null);
  const wallRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSlotSeed((s) => (playable.length === 0 ? 0 : s % playable.length));
  }, [playable.length]);

  useEffect(() => {
    const vids = wallRef.current?.querySelectorAll('video') || [];
    vids.forEach((vid) => {
      if (suspended) {
        vid.pause();
      } else if (vid.paused) {
        vid.play().catch(() => {});
      }
    });
  }, [suspended, slotSeed, slotCount, playable.length]);

  const visibleSlots = useMemo(() => {
    if (playable.length === 0) return [];
    const count = Math.min(slotCount, playable.length);
    const picked: VideoItem[] = [];
    for (let i = 0; i < count; i++) {
      picked.push(playable[(slotSeed + i) % playable.length]);
    }
    return picked;
  }, [playable, slotCount, slotSeed]);

  const wallRetriedRef = useRef<Set<string>>(new Set());
  const wallVideoIds = useMemo(() => visibleSlots.map((v) => v.video_id), [visibleSlots]);
  const { urls: wallSignedUrls, refreshUrl: refreshWallUrl } = useSignedMediaUrls(wallVideoIds);

  useEffect(() => {
    if (activeAudioIdx !== null && activeAudioIdx >= visibleSlots.length) {
      setActiveAudioIdx(null);
    }
  }, [activeAudioIdx, visibleSlots.length]);

  if (playable.length === 0) {
    return (
      <div className="dc-vault-command rounded-2xl p-12 text-center space-y-3">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center">
          <Grid2x2 className="w-5 h-5 text-violet-300" />
        </div>
        <p className="font-display text-sm font-bold text-white">Split Wall needs ready Vault clips</p>
        <p className="text-xs text-neutral-400">Downloaded or locally ready clips will appear in multi-tile playback.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="dc-vault-stat rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-white/[0.04] border border-white/10 p-1 gap-1 text-xs">
            <button
              type="button"
              onClick={() => setSlotCount(2)}
              className={`px-3 py-1 rounded-lg font-semibold transition ${
                slotCount === 2
                  ? 'bg-violet-500/30 border border-violet-400/45 text-white'
                  : 'border border-transparent text-neutral-400 hover:text-white'
              }`}
            >
              2-Up Split
            </button>
            <button
              type="button"
              onClick={() => setSlotCount(4)}
              className={`px-3 py-1 rounded-lg font-semibold transition ${
                slotCount === 4
                  ? 'bg-violet-500/30 border border-violet-400/45 text-white'
                  : 'border border-transparent text-neutral-400 hover:text-white'
              }`}
            >
              2×2 Wall
            </button>
          </div>
          <span className="hidden sm:inline text-[11px] text-zinc-400">
            {activeAudioIdx !== null ? `Audio focused on Tile ${activeAudioIdx + 1}` : 'Tap speaker on any tile for audio'}
          </span>
        </div>

        <button
          type="button"
          onClick={() =>
            setSlotSeed((s) => {
              if (playable.length <= 1) return 0;
              const step =
                playable.length <= slotCount
                  ? 1
                  : Math.max(1, Math.min(slotCount, playable.length - 1));
              return (s + step) % playable.length;
            })
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-xs font-semibold text-violet-100 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Shuffle Wall</span>
        </button>
      </div>

      <div ref={wallRef} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {visibleSlots.map((v, idx) => {
          const tileMuted = suspended || activeAudioIdx !== idx;
          const isAudioFocused = activeAudioIdx === idx;
          const tileSigned = wallSignedUrls[v.video_id];
          const tileStreamUrl = tileSigned?.streamUrl;
          const tilePosterUrl = tileSigned?.posterUrl ?? v.poster_url ?? undefined;
          return (
            <div
              key={`${v.video_id}-${idx}`}
              className={`dc-theater-player relative rounded-2xl overflow-hidden bg-black border aspect-video group flex items-center justify-center transition-all duration-200 ${
                isAudioFocused
                  ? 'border-violet-400/70 shadow-[0_0_28px_-8px_rgba(139,92,246,0.6)]'
                  : 'border-white/15 hover:border-violet-400/35'
              }`}
            >
              {isAudioFocused && (
                <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/85 backdrop-blur-md border border-violet-200/40 text-[10px] font-bold uppercase tracking-wider text-white">
                  <Volume2 className="w-3 h-3" />
                  <span>Audio</span>
                </div>
              )}
              {tileStreamUrl ? (
                <video
                  src={tileStreamUrl}
                  poster={tilePosterUrl}
                  autoPlay={!suspended}
                  loop
                  muted={tileMuted}
                  playsInline
                  onError={() => {
                    if (!wallRetriedRef.current.has(v.video_id)) {
                      wallRetriedRef.current.add(v.video_id);
                      refreshWallUrl(v.video_id);
                    }
                  }}
                  onClick={(e) => {
                    const vid = e.currentTarget;
                    if (vid.paused) vid.play().catch(() => {});
                    else vid.pause();
                  }}
                  className="w-full h-full object-cover cursor-pointer"
                />
              ) : (
                <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
              )}
              <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/90 via-black/45 to-transparent flex items-center justify-between gap-2 opacity-92 group-hover:opacity-100 transition">
                <span className="text-xs font-bold text-white truncate">
                  {formatDisplayTitle(v.title)}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={isAudioFocused ? 'Mute tile' : 'Unmute tile'}
                    onClick={() => setActiveAudioIdx((cur) => (cur === idx ? null : idx))}
                    className={`p-1.5 rounded-lg backdrop-blur-md border shrink-0 transition ${
                      isAudioFocused
                        ? 'bg-violet-500/40 border-violet-300/50 text-white'
                        : 'bg-white/15 hover:bg-white/25 border-white/15 text-white'
                    }`}
                  >
                    {isAudioFocused ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlay(v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/15 text-[11px] font-bold text-white shrink-0 transition"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Expand</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
