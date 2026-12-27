/**
 * Offline transcript cache stored in app-private storage.
 * - Regular Vault streaming never writes to disk cache.
 * - Explicit offline downloads (Library, Drive, or Vault) bundle transcripts alongside
 *   the offline video and remove them cleanly when that offline download is deleted or on logout.
 */

import * as FileSystem from 'expo-file-system';
import { SubtitleSourceRef, SubtitleTrackInfo, TranscriptCue } from '../types';
import { api } from './api';

const CACHE_DIR = `${FileSystem.documentDirectory || ''}transcripts/`;

function safeKey(sourceType: string, sourceId: string): string {
  return `${sourceType}_${sourceId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export async function loadCachedTranscript(
  sourceType: 'drive' | 'vault' | 'local',
  sourceId: string,
  opts?: { allowOfflineVault?: boolean }
): Promise<{ tracks: SubtitleTrackInfo[]; cuesByTrack: Record<string, TranscriptCue[]> } | null> {
  if (!FileSystem.documentDirectory) return null;
  if (sourceType === 'vault' && !opts?.allowOfflineVault) return null;
  try {
    const path = `${CACHE_DIR}${safeKey(sourceType, sourceId)}.json`;
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(path);
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tracks)) return null;
    if (sourceType === 'vault' && !parsed.offlineBundle) return null;
    return {
      tracks: parsed.tracks,
      cuesByTrack: parsed.cuesByTrack || {},
    };
  } catch {
    return null;
  }
}

export async function saveCachedTranscript(
  sourceType: 'drive' | 'vault' | 'local',
  sourceId: string,
  tracks: SubtitleTrackInfo[],
  cuesByTrack: Record<string, TranscriptCue[]>,
  opts?: { offlineBundle?: boolean }
): Promise<void> {
  if (!FileSystem.documentDirectory) return;
  if (sourceType === 'vault' && !opts?.offlineBundle) return;
  try {
    await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
    const nomediaPath = `${CACHE_DIR}.nomedia`;
    const nm = await FileSystem.getInfoAsync(nomediaPath).catch(() => ({ exists: false }));
    if (!nm.exists) {
      await FileSystem.writeAsStringAsync(nomediaPath, '').catch(() => {});
    }
    const path = `${CACHE_DIR}${safeKey(sourceType, sourceId)}.json`;
    await FileSystem.writeAsStringAsync(
      path,
      JSON.stringify({
        tracks,
        cuesByTrack,
        offlineBundle: Boolean(opts?.offlineBundle),
        savedAt: Date.now(),
      })
    );
  } catch {
    // Non-fatal offline cache failure
  }
}

export async function deleteCachedTranscript(
  sourceType: 'drive' | 'vault' | 'local',
  sourceId: string
): Promise<void> {
  if (!FileSystem.documentDirectory || !sourceId) return;
  try {
    const path = `${CACHE_DIR}${safeKey(sourceType, sourceId)}.json`;
    await FileSystem.deleteAsync(path, { idempotent: true });
  } catch {
    // ignore cleanup failure
  }
}

/**
 * Fetch and bundle all available subtitle tracks + cues JSON for an offline-downloaded
 * Library, Vault, or Drive video so interactive transcripts work 100% offline.
 */
export async function bundleTranscriptForOfflineDownload(
  hint: SubtitleSourceRef
): Promise<{ resolvedSource: SubtitleSourceRef; trackCount: number } | null> {
  if (!FileSystem.documentDirectory || !hint?.sourceId) return null;
  const candidates: Array<'local' | 'vault' | 'drive'> =
    hint.sourceType === 'local'
      ? ['local', 'vault']
      : hint.sourceType === 'vault'
      ? ['vault', 'local']
      : ['drive'];

  for (const st of candidates) {
    try {
      const res = await api.listSubtitles(st, hint.sourceId);
      const tracks = res.tracks || [];
      if (tracks.length === 0) continue;

      const cuesByTrack: Record<string, TranscriptCue[]> = {};
      for (const tr of tracks.slice(0, 4)) {
        try {
          const cuesRes = await api.getSubtitleCuesJson(tr.track_id);
          if (Array.isArray(cuesRes.cues) && cuesRes.cues.length > 0) {
            cuesByTrack[tr.track_id] = cuesRes.cues;
          }
        } catch {
          // continue bundling remaining tracks
        }
      }
      if (Object.keys(cuesByTrack).length === 0) continue;

      const resolvedSource: SubtitleSourceRef = {
        sourceType: st,
        sourceId: hint.sourceId,
        accountId: hint.accountId,
      };
      await saveCachedTranscript(st, hint.sourceId, tracks, cuesByTrack, { offlineBundle: true });
      return { resolvedSource, trackCount: tracks.length };
    } catch {
      // try next candidate (e.g. vault permission or offline)
    }
  }
  return null;
}
