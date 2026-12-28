import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Copy,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration } from '../utils/format';
import { GeneratedSubtitleTrack } from './GenerateSubtitlesModal';

export interface WebTranscriptCue {
  start_ms: number;
  end_ms: number;
  text: string;
}

interface WebTranscriptDrawerProps {
  isOpen: boolean;
  tracks: GeneratedSubtitleTrack[];
  activeTrackId: string;
  currentTimeSec: number;
  onSelectTrack?: (trackId: string) => void;
  onSeekToSec: (sec: number) => void;
  onOpenGenerate?: () => void;
  onClose: () => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlighted(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={idx} className="bg-amber-300/35 text-amber-100 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export const WebTranscriptDrawer: React.FC<WebTranscriptDrawerProps> = ({
  isOpen,
  tracks,
  activeTrackId,
  currentTimeSec,
  onSelectTrack,
  onSeekToSec,
  onOpenGenerate,
  onClose,
  onNotify,
}) => {
  const effectiveTrackId = activeTrackId || tracks[0]?.track_id || '';
  const [cues, setCues] = useState<WebTranscriptCue[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);

  const cacheRef = useRef<Record<string, WebTranscriptCue[]>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cueElMapRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const programmaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const lastAutoIdxRef = useRef(-1);

  useEffect(() => {
    lastAutoIdxRef.current = -1;
    cueElMapRef.current.clear();
    setAutoScrollPaused(false);
    if (!effectiveTrackId) {
      setCues([]);
      setLoading(false);
      return;
    }
    if (!isOpen) return;
    if (cacheRef.current[effectiveTrackId]) {
      setCues(cacheRef.current[effectiveTrackId]);
      return;
    }
    let alive = true;
    setLoading(true);
    api
      .getSubtitleCuesJson(effectiveTrackId)
      .then((res) => {
        if (!alive) return;
        const list = res.cues || [];
        cacheRef.current[effectiveTrackId] = list;
        setCues(list);
      })
      .catch(() => {
        if (alive) setCues([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isOpen, effectiveTrackId]);

  const currentMs = Math.floor(Math.max(0, currentTimeSec) * 1000);
  const activeIdx = useMemo(() => {
    if (cues.length === 0) return -1;
    let lo = 0;
    let hi = cues.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start_ms <= currentMs) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best >= 0 && currentMs <= cues[best].end_ms + 450) return best;
    return best;
  }, [cues, currentMs]);

  const matchIndices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < cues.length; i += 1) {
      if (cues[i].text.toLowerCase().includes(q)) hits.push(i);
    }
    return hits;
  }, [cues, query]);

  useEffect(() => {
    setMatchCursor(0);
  }, [query]);

  const scrollToCueIndex = useCallback((idx: number) => {
    const el = cueElMapRef.current.get(idx);
    if (!el) return;
    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    programmaticScrollTimerRef.current = window.setTimeout(() => {
      programmaticScrollTimerRef.current = null;
      programmaticScrollRef.current = false;
    }, 450);
  }, []);

  useEffect(() => {
    return () => {
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || autoScrollPaused || query.trim() || activeIdx < 0) return;
    if (activeIdx === lastAutoIdxRef.current) return;
    lastAutoIdxRef.current = activeIdx;
    scrollToCueIndex(activeIdx);
  }, [isOpen, autoScrollPaused, query, activeIdx, scrollToCueIndex]);

  const jumpMatch = (delta: number) => {
    if (matchIndices.length === 0) return;
    const next = (matchCursor + delta + matchIndices.length) % matchIndices.length;
    setMatchCursor(next);
    setAutoScrollPaused(true);
    scrollToCueIndex(matchIndices[next]);
  };

  const handleCopyFull = async () => {
    if (cues.length === 0) return;
    const text = cues
      .map((c) =>
        showTimestamps
          ? `[${formatDuration(Math.floor(c.start_ms / 1000)) || '0:00'}] ${c.text}`
          : c.text
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      onNotify?.('Transcript copied to clipboard', 'success');
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      onNotify?.('Unable to copy transcript', 'error');
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <aside
      onClick={(e) => e.stopPropagation()}
      className="dc-drawer-spring fixed top-0 right-0 bottom-0 z-[85] w-full sm:w-[370px] bg-[#0e1014]/95 backdrop-blur-2xl border-l border-white/15 shadow-2xl flex flex-col text-white"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 bg-white/[0.02]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-violet-300 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-white">Interactive Transcript</h3>
            {tracks.length > 0 && (
              <p className="text-[10px] font-mono text-zinc-400 truncate">
                {tracks.find((t) => t.track_id === effectiveTrackId)?.label || 'English'} · {cues.length} lines
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenGenerate && tracks.length > 0 && (
            <button
              type="button"
              onClick={onOpenGenerate}
              title="Regenerate subtitles"
              className="p-1.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-violet-200 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowTimestamps((v) => !v)}
            title={showTimestamps ? 'Hide timestamps' : 'Show timestamps'}
            className={`p-1.5 rounded-lg border text-xs transition ${
              showTimestamps
                ? 'bg-violet-500/20 border-violet-400/40 text-violet-200'
                : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={cues.length === 0}
            onClick={handleCopyFull}
            title="Copy full transcript"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 transition disabled:opacity-40"
          >
            {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transcript drawer"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Track Switcher + Search Bar */}
      {tracks.length > 0 && (
        <div className="px-3.5 py-2.5 border-b border-white/[0.08] space-y-2 bg-black/25">
          {tracks.length > 1 && onSelectTrack && (
            <select
              aria-label="Transcript language track"
              value={effectiveTrackId}
              onChange={(e) => onSelectTrack(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#14171d] border border-white/12 text-xs text-zinc-100 focus:outline-none focus:border-violet-400/50"
            >
              {tracks.map((tr) => (
                <option key={tr.track_id} value={tr.track_id}>
                  {tr.label} ({tr.cue_count} cues)
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') jumpMatch(e.shiftKey ? -1 : 1);
                }}
                placeholder="Search spoken words..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#14171d] border border-white/12 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-violet-400/50"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {query.trim() && (
              <div className="flex items-center gap-1 shrink-0 text-[10.5px] font-mono text-zinc-300">
                <span>
                  {matchIndices.length > 0 ? `${matchCursor + 1}/${matchIndices.length}` : '0/0'}
                </span>
                <button
                  type="button"
                  disabled={matchIndices.length === 0}
                  onClick={() => jumpMatch(-1)}
                  className="p-1 rounded bg-white/10 hover:bg-white/15 disabled:opacity-35"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={matchIndices.length === 0}
                  onClick={() => jumpMatch(1)}
                  className="p-1 rounded bg-white/10 hover:bg-white/15 disabled:opacity-35"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cue List */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (!programmaticScrollRef.current && !autoScrollPaused) {
            setAutoScrollPaused(true);
          }
        }}
        className="relative flex-1 overflow-y-auto p-3 space-y-1"
      >
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin text-violet-300" />
            <span>Loading transcript...</span>
          </div>
        ) : tracks.length === 0 || cues.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-3">
            <FileText className="w-8 h-8 mx-auto text-violet-300/80" />
            <p className="text-sm font-semibold text-white">No transcript yet</p>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Generate Whisper Large V3 subtitles to read, search, and click any spoken line to seek.
            </p>
            {onOpenGenerate && (
              <button
                type="button"
                onClick={onOpenGenerate}
                className="btn-cinema inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Subtitles</span>
              </button>
            )}
          </div>
        ) : (
          cues.map((cue, idx) => {
            const isActive = idx === activeIdx;
            const isFocusedMatch = matchIndices[matchCursor] === idx;
            return (
              <button
                key={`${cue.start_ms}-${idx}`}
                ref={(el) => {
                  if (el) cueElMapRef.current.set(idx, el);
                  else cueElMapRef.current.delete(idx);
                }}
                type="button"
                onClick={() => {
                  onSeekToSec(cue.start_ms / 1000);
                  setAutoScrollPaused(false);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  navigator.clipboard?.writeText(cue.text).catch(() => {});
                  onNotify?.('Copied line to clipboard', 'info');
                }}
                title="Click to seek · Right-click to copy line"
                className={`w-full text-left px-2.5 py-2 rounded-xl border transition flex items-start gap-2.5 ${
                  isActive
                    ? 'bg-violet-500/18 border-violet-400/45 text-white shadow-sm'
                    : isFocusedMatch
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-50'
                    : 'border-transparent hover:bg-white/[0.06] text-zinc-300'
                }`}
              >
                {showTimestamps && (
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold mt-0.5 ${
                      isActive
                        ? 'bg-violet-400 text-zinc-950'
                        : 'bg-white/[0.08] text-violet-200'
                    }`}
                  >
                    {formatDuration(Math.floor(cue.start_ms / 1000)) || '0:00'}
                  </span>
                )}
                <span className={`text-xs leading-relaxed ${isActive ? 'font-semibold text-white' : ''}`}>
                  {renderHighlighted(cue.text, query)}
                </span>
              </button>
            );
          })
        )}

        {/* Floating Sync-to-Video Pill when user manually scrolled away */}
        {autoScrollPaused && activeIdx >= 0 && cues.length > 0 && (
          <div className="sticky bottom-3 flex justify-center pointer-events-none pt-2">
            <button
              type="button"
              onClick={() => {
                setAutoScrollPaused(false);
                scrollToCueIndex(activeIdx);
              }}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-violet-500 hover:bg-violet-400 text-white text-xs font-bold shadow-xl border border-violet-300/40 transition"
            >
              <span>Sync to video</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
