import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LumioModal } from './ui/LumioModal';
import { useAndroidSafeInsets } from '../utils/safeArea';
import { Captions, CheckCircle2, Cpu, RefreshCw, Sparkles, Trash2, X } from 'lucide-react-native';
import { SubtitleTrackInfo } from '../types';
import { api } from '../services/api';
import { deleteCachedTranscript } from '../services/transcriptCache';
import { useServerTransfers } from '../services/transferStream';
import { MIDNIGHT } from '../theme/palette';

interface GenerateSubtitlesSheetProps {
  visible: boolean;
  sourceType: 'drive' | 'vault' | 'local';
  sourceId: string;
  accountId?: string;
  title: string;
  onClose: () => void;
  onTracksUpdated?: (tracks: SubtitleTrackInfo[]) => void;
  onNotify?: (msg: string) => void;
}

export const GenerateSubtitlesSheet: React.FC<GenerateSubtitlesSheetProps> = ({
  visible,
  sourceType,
  sourceId,
  accountId = '',
  title,
  onClose,
  onTracksUpdated,
  onNotify,
}) => {
  const insets = useAndroidSafeInsets();
  const [submitting, setSubmitting] = useState(false);
  const [tracks, setTracks] = useState<SubtitleTrackInfo[]>([]);
  const [activeJob, setActiveJob] = useState<any | null>(null);
  const { transfers: liveSseTransfers, connectionState: sseState, notificationsVersion } = useServerTransfers(visible);
  const onTracksUpdatedRef = useRef(onTracksUpdated);
  onTracksUpdatedRef.current = onTracksUpdated;
  const lastTerminalKeyRef = useRef<string>('');
  const prevNotifVersionRef = useRef<number>(notificationsVersion);
  const sawLiveSseJobRef = useRef<boolean>(false);

  const loadExisting = useCallback(async () => {
    if (!visible || !sourceId) return;
    try {
      const res = await api.listSubtitles(sourceType, sourceId);
      const list = res.tracks || [];
      setTracks(list);
      setActiveJob(res.active_job || null);
      if (onTracksUpdatedRef.current) {
        onTracksUpdatedRef.current(list);
      }
    } catch {}
  }, [visible, sourceType, sourceId]);

  useEffect(() => {
    if (!visible) {
      lastTerminalKeyRef.current = '';
      sawLiveSseJobRef.current = false;
      prevNotifVersionRef.current = notificationsVersion;
      return;
    }
    lastTerminalKeyRef.current = '';
    sawLiveSseJobRef.current = false;
    prevNotifVersionRef.current = notificationsVersion;
    loadExisting();
  }, [visible, sourceType, sourceId, loadExisting]);

  useEffect(() => {
    if (!visible) {
      prevNotifVersionRef.current = notificationsVersion;
      return;
    }
    if (notificationsVersion !== prevNotifVersionRef.current) {
      prevNotifVersionRef.current = notificationsVersion;
      loadExisting();
    }
  }, [visible, notificationsVersion, loadExisting]);

  useEffect(() => {
    if (!visible) return;
    const hasMatchInSse = liveSseTransfers.some((t) => {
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
  }, [visible, liveSseTransfers, activeJob, sourceType, sourceId, loadExisting]);

  const liveJob = useMemo(() => {
    const hit = liveSseTransfers.find((t) => {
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
    if (!hit) return activeJob;
    return {
      ...(activeJob || {}),
      job_id: hit.job_id || hit.video_id || hit.id || activeJob?.job_id,
      status: hit.status || activeJob?.status,
      stage: hit.stage || activeJob?.stage,
      percentage: hit.percentage ?? activeJob?.percentage,
      gpu_tier: hit.gpu_tier || activeJob?.gpu_tier,
      engine: hit.engine || activeJob?.engine,
    };
  }, [activeJob, liveSseTransfers, sourceType, sourceId]);

  useEffect(() => {
    if (!visible || !liveJob) return;
    const st = String(liveJob.status || '').toUpperCase();
    if (st === 'LOCAL_READY' || st === 'READY' || st === 'FAILED' || st === 'CANCELLED') {
      const key = `${liveJob.job_id || ''}:${st}`;
      if (lastTerminalKeyRef.current !== key) {
        lastTerminalKeyRef.current = key;
        loadExisting();
      }
      return;
    }
    if (sseState === 'live') return;
    const id = setInterval(loadExisting, 5000);
    return () => clearInterval(id);
  }, [visible, liveJob?.job_id, liveJob?.status, sseState, loadExisting]);

  if (!visible) return null;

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
        onNotify?.('Subtitles are already generated for this video.');
        await loadExisting();
        return;
      }
      lastTerminalKeyRef.current = '';
      sawLiveSseJobRef.current = false;
      setActiveJob(res.job);
      onNotify?.(force ? 'Regenerating subtitles on Colab GPU...' : 'Subtitle generation queued on Colab GPU');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to start subtitle generation');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LumioModal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom + 18, 28) }]}>
          <View style={s.handle} />
          <View style={s.headRow}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Sparkles size={12} color="#a78bfa" />
                <Text style={s.eyebrow}>ENGLISH SUBTITLES</Text>
              </View>
              <Text numberOfLines={1} style={s.title}>{title}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={s.closeBtn}>
              <X size={16} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
            {effectiveActiveJob && (
              <View style={s.progressBox}>
                <View style={s.rowBetween}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
                    <ActivityIndicator size="small" color="#a78bfa" />
                    <Text numberOfLines={1} style={s.progressStage}>
                      {effectiveActiveJob.stage || 'Running on Colab GPU...'}
                    </Text>
                  </View>
                  <Text style={s.progressPct}>{Math.round(Number(effectiveActiveJob.percentage || 0))}%</Text>
                </View>
                <View style={s.track}>
                  <View style={[s.fill, { width: `${Math.min(100, Math.max(5, Number(effectiveActiveJob.percentage || 0)))}%` }]} />
                </View>
                <View style={s.rowBetween}>
                  <Text style={s.metaText}>{effectiveActiveJob.gpu_tier ? `GPU: ${effectiveActiveJob.gpu_tier}` : 'Colab GPU'}</Text>
                  <TouchableOpacity onPress={() => api.cancelSubtitleJob(effectiveActiveJob.job_id).then(loadExisting).catch(() => {})}>
                    <Text style={{ color: '#fca5a5', fontSize: 11, fontWeight: '700' }}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {existingTrack && !effectiveActiveJob ? (
              <View style={[s.savedRow, { borderColor: 'rgba(52,211,153,0.35)', backgroundColor: 'rgba(16,185,129,0.1)' }]}>
                <CheckCircle2 size={16} color="#34d399" />
                <View style={{ flex: 1 }}>
                  <Text style={[s.savedTitle, { color: '#a7f3d0' }]}>Subtitles Ready</Text>
                  <Text style={s.metaText}>
                    {existingTrack.label || 'English'} · {existingTrack.cue_count} cues
                  </Text>
                </View>
                <TouchableOpacity
                  disabled={submitting}
                  onPress={() => handleGenerate(true)}
                  style={[
                    s.delBtn,
                    {
                      backgroundColor: 'rgba(139,92,246,0.25)',
                      borderWidth: 1,
                      borderColor: 'rgba(196,181,253,0.45)',
                      flexDirection: 'row',
                      gap: 5,
                      paddingHorizontal: 11,
                    },
                  ]}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#ede9fe" />
                  ) : (
                    <RefreshCw size={12} color="#ede9fe" />
                  )}
                  <Text style={{ color: '#ede9fe', fontSize: 11.5, fontWeight: '800' }}>
                    {submitting ? 'Starting...' : 'Regenerate'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                disabled={submitting || Boolean(effectiveActiveJob)}
                onPress={() => handleGenerate(false)}
                style={[s.primaryBtn, (submitting || Boolean(effectiveActiveJob)) && { opacity: 0.5 }]}
              >
                {submitting ? <ActivityIndicator size="small" color="#090a0c" /> : <Captions size={16} color="#090a0c" />}
                <Text style={s.primaryText}>{submitting ? 'Starting...' : 'Generate Subtitles'}</Text>
              </TouchableOpacity>
            )}

            {tracks.length > 0 && (
              <View style={{ gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)' }}>
                <Text style={s.label}>SAVED SUBTITLES ({tracks.length})</Text>
                {tracks.map((tr) => (
                  <View key={tr.track_id} style={s.savedRow}>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={s.savedTitle}>{tr.label || 'English'}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
                        <Cpu size={11} color="#a78bfa" />
                        <Text style={s.metaText}>
                          {tr.gpu_tier} · {tr.cue_count} cues
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={async () => {
                        try {
                          await api.deleteSubtitleTrack(tr.track_id);
                          const next = tracks.filter((x) => x.track_id !== tr.track_id);
                          setTracks(next);
                          deleteCachedTranscript(sourceType, sourceId).catch(() => {});
                          onTracksUpdated?.(next);
                          onNotify?.('Subtitle track deleted');
                        } catch (err) {
                          onNotify?.(err instanceof Error ? err.message : 'Failed to delete subtitle');
                        }
                      }}
                      style={s.delBtn}
                    >
                      <Trash2 size={14} color="#f87171" />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </LumioModal>
  );
};

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: MIDNIGHT.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
    paddingHorizontal: 18,
    paddingTop: 10,
    maxHeight: '80%',
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    marginBottom: 12,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  eyebrow: { color: '#a78bfa', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#f8fafc', fontSize: 15, fontWeight: '800', marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: '#94a3b8', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  primaryBtn: {
    height: 46,
    borderRadius: 14,
    backgroundColor: '#e5e7eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: { color: '#090a0c', fontSize: 13.5, fontWeight: '800' },
  progressBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(167,139,250,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.32)',
    gap: 7,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  progressStage: { color: '#ede9fe', fontSize: 12, fontWeight: '700', flex: 1 },
  progressPct: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  track: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: '#a78bfa', borderRadius: 3 },
  metaText: { color: '#94a3b8', fontSize: 11 },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#090a0c',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  savedTitle: { color: '#f8fafc', fontSize: 12.5, fontWeight: '700' },
  delBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(239,68,68,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
