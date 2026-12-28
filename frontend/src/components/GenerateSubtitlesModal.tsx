import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Captions, CheckCircle2, Cpu, Download, Loader2, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { useTransfersState } from '../contexts/TransfersContext';

export interface GeneratedSubtitleTrack {
  track_id: string;
  language: string;
  task: string;
  label: string;
  gpu_tier: string;
  engine: string;
  cue_count: number;
  vtt_url: string;
  srt_url: string;
  json_url: string;
}

interface GenerateSubtitlesModalProps {
  isOpen: boolean;
  sourceType: 'drive' | 'vault' | 'local';
  sourceId: string;
  accountId?: string;
  title: string;
  onClose: () => void;
  onTrackReady?: (tracks: GeneratedSubtitleTrack[]) => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const GenerateSubtitlesModal: React.FC<GenerateSubtitlesModalProps> = ({
  isOpen,
  sourceType,
  sourceId,
  accountId = '',
  title,
  onClose,
  onTrackReady,
  onNotify,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [tracks, setTracks] = useState<GeneratedSubtitleTrack[]>([]);
  const [activeJob, setActiveJob] = useState<any | null>(null);
  const { colabTransfers: sseTransfers, isLive: sseLive, notificationsVersion } = useTransfersState();
  const lastTerminalKeyRef = useRef<string>('');
  const prevNotifVersionRef = useRef<number>(notificationsVersion);
  const sawLiveSseJobRef = useRef<boolean>(false);
  const onTrackReadyRef = useRef(onTrackReady);
  onTrackReadyRef.current = onTrackReady;

  const loadExisting = useCallback(async () => {
    if (!isOpen || !sourceId) return;
    try {
      const res = await api.listSubtitles(sourceType, sourceId);
      setTracks(res.tracks || []);
      setActiveJob(res.active_job || null);
      if (onTrackReadyRef.current && (res.tracks || []).length > 0) {
        onTrackReadyRef.current(res.tracks);
      }
    } catch {
      // ignore initial lookup error
    }
  }, [isOpen, sourceType, sourceId]);

  // Real-time SSE overlay: reflect live subtitle progress immediately (including jobs started from Mobile!)
  const liveJob = useMemo(() => {
    const match = sseTransfers.find((t) => {
      if (activeJob && (t.video_id === activeJob.job_id || t.id === activeJob.job_id || t.job_id === activeJob.job_id)) {
        return true;
      }
      return (
        t.source === 'SUBTITLE_AI' &&
        t.source_type === sourceType &&
        t.source_id === sourceId &&
        ['QUEUED', 'DOWNLOADING', 'PROCESSING', 'UPLOADING'].includes(String(t.status || '').toUpperCase())
      );
    });
    if (!match) return activeJob;
    return {
      ...(activeJob || {}),
      job_id: match.job_id || match.video_id || match.id || activeJob?.job_id,
      status: match.status || activeJob?.status,
      stage: match.stage || activeJob?.stage,
      percentage: match.percentage ?? activeJob?.percentage,
      gpu_tier: match.gpu_tier || activeJob?.gpu_tier,
      engine: match.engine || activeJob?.engine,
    };
  }, [activeJob, sseTransfers, sourceType, sourceId]);

  useEffect(() => {
    if (!isOpen) {
      setTracks([]);
      setActiveJob(null);
      lastTerminalKeyRef.current = '';
      sawLiveSseJobRef.current = false;
      prevNotifVersionRef.current = notificationsVersion;
      return;
    }
    setTracks([]);
    setActiveJob(null);
    lastTerminalKeyRef.current = '';
    sawLiveSseJobRef.current = false;
    prevNotifVersionRef.current = notificationsVersion;
    loadExisting();
  }, [isOpen, sourceType, sourceId, loadExisting]);

  // Reload if a server notification lands while modal is open (catches fast SSE eviction after completion)
  useEffect(() => {
    if (!isOpen) {
      prevNotifVersionRef.current = notificationsVersion;
      return;
    }
    if (notificationsVersion !== prevNotifVersionRef.current) {
      prevNotifVersionRef.current = notificationsVersion;
      loadExisting();
    }
  }, [isOpen, notificationsVersion, loadExisting]);

  // Detect when an active SSE job gets evicted before a terminal frame was observed
  useEffect(() => {
    if (!isOpen) return;
    const hasMatchInSse = sseTransfers.some((t) => {
      if (activeJob && (t.video_id === activeJob.job_id || t.id === activeJob.job_id || t.job_id === activeJob.job_id)) {
        return true;
      }
      return t.source === 'SUBTITLE_AI' && t.source_type === sourceType && t.source_id === sourceId;
    });
    if (hasMatchInSse) {
      sawLiveSseJobRef.current = true;
    } else if (sawLiveSseJobRef.current) {
      sawLiveSseJobRef.current = false;
      loadExisting();
    }
  }, [isOpen, sseTransfers, activeJob, sourceType, sourceId, loadExisting]);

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

  // Reload saved tracks the instant SSE reports completion/failure; only poll if SSE disconnected
  useEffect(() => {
    if (!isOpen || !liveJob) return;
    const st = String(liveJob.status || '').toUpperCase();
    if (st === 'LOCAL_READY' || st === 'READY' || st === 'FAILED' || st === 'CANCELLED') {
      const key = `${liveJob.job_id || ''}:${st}`;
      if (lastTerminalKeyRef.current !== key) {
        lastTerminalKeyRef.current = key;
        loadExisting();
      }
      return;
    }
    if (sseLive) return;
    const id = window.setInterval(loadExisting, 3000);
    return () => window.clearInterval(id);
  }, [isOpen, liveJob, sseLive, loadExisting]);

  if (!isOpen) return null;

  const existingTrack = tracks[0] || null;
  const effectiveActiveJob =
    liveJob && !['LOCAL_READY', 'READY', 'FAILED', 'CANCELLED'].includes(String(liveJob.status || '').toUpperCase())
      ? liveJob
      : null;

  const handleGenerate = async (force = false) => {
    setSubmitting(true);
    try {
      const res = await api.generateSubtitles({
        source_type: sourceType,
        source_id: sourceId,
        account_id: accountId || undefined,
        title,
        language: 'en',
        task: 'transcribe',
        engine: 'auto',
        force,
      });
      if (res.already_exists && !force) {
        onNotify?.('Subtitles are already generated for this video.', 'info');
        await loadExisting();
        return;
      }
      lastTerminalKeyRef.current = '';
      sawLiveSseJobRef.current = false;
      setActiveJob(res.job);
      onNotify?.(
        force ? 'Regenerating subtitles on Colab GPU...' : 'Subtitle generation queued on Colab GPU',
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to start subtitle generation', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTrack = async (trackId: string) => {
    try {
      await api.deleteSubtitleTrack(trackId);
      const next = tracks.filter((t) => t.track_id !== trackId);
      setTracks(next);
      onTrackReady?.(next);
      onNotify?.('Subtitle track deleted', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Subtitles"
      className="fixed inset-0 z-[92] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full max-w-md rounded-3xl bg-[#131519] border border-white/15 shadow-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-violet-300 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3" />
              <span>English Subtitles</span>
            </p>
            <h3 className="text-sm font-bold text-white truncate mt-0.5">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Job Progress */}
        {effectiveActiveJob && (
          <div className="p-3.5 rounded-2xl bg-violet-400/[0.08] border border-violet-400/30 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-violet-200 flex items-center gap-1.5 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{effectiveActiveJob.stage || 'Running on Colab GPU...'}</span>
              </span>
              <span className="font-mono font-bold text-white shrink-0">
                {Math.round(Number(effectiveActiveJob.percentage || 0))}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-violet-300 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, Number(effectiveActiveJob.percentage || 0)))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
              <span>{effectiveActiveJob.gpu_tier ? `GPU: ${effectiveActiveJob.gpu_tier}` : 'Colab GPU'}</span>
              <button
                type="button"
                onClick={() => api.cancelSubtitleJob(effectiveActiveJob.job_id).then(loadExisting).catch(() => {})}
                className="text-rose-300 hover:underline"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Single-Button Subtitle Action */}
        <div className="space-y-2.5 text-xs">
          {existingTrack && !effectiveActiveJob ? (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-400/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-200 truncate">Subtitles Ready</p>
                  <p className="text-[10.5px] text-zinc-400 truncate">
                    {existingTrack.label || 'English'} · {existingTrack.cue_count} cues
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleGenerate(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/40 text-[11px] font-semibold text-violet-100 shrink-0 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${submitting ? 'animate-spin' : ''}`} />
                <span>{submitting ? 'Starting...' : 'Regenerate'}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting || Boolean(effectiveActiveJob)}
              onClick={() => handleGenerate(false)}
              className="btn-cinema w-full py-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Captions className="w-4 h-4" />}
              <span>{submitting ? 'Starting...' : 'Generate Subtitles'}</span>
            </button>
          )}
        </div>

        {/* Saved Tracks */}
        {tracks.length > 0 && (
          <div className="pt-3 border-t border-white/10 space-y-2">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              Saved Subtitles ({tracks.length})
            </p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {tracks.map((tr) => (
                <div
                  key={tr.track_id}
                  className="px-3 py-2 rounded-xl bg-[#090a0c] border border-white/10 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">{tr.label || 'English'}</p>
                    <p className="text-[10px] font-mono text-violet-300/90 flex items-center gap-1 truncate">
                      <Cpu className="w-3 h-3 shrink-0" />
                      <span>
                        {tr.gpu_tier} · {tr.cue_count} cues
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={tr.vtt_url}
                      download={`${title}.${tr.language}.vtt`}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-sky-300"
                      title="Download VTT"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDeleteTrack(tr.track_id)}
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300"
                      title="Delete track"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
