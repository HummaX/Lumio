import React, { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { api } from '../../api/client';
import { StreamStatusInfo } from '../../types';
import { formatBytes } from '../../utils/format';
import { AnimatedPrismLoader } from './AnimatedPrismLoader';

interface PlayerBufferingPopupProps {
  isBuffering: boolean;
  hasPlayedOnce: boolean;
  videoId: string;
  isCloudStream: boolean;
  playbackMode: 'direct' | 'hls';
  qualityLabel: string;
  bufferedPct: number;
  onRetry: () => void;
}

function formatCloudMeta(status: StreamStatusInfo | null): string {
  if (!status) return 'Connecting to Google Drive...';
  const parts: string[] = [];
  if (status.speed_mbs > 0) {
    parts.push(`${status.speed_mbs.toFixed(1)} MB/s`);
  } else if (status.speed_bytes_sec > 0) {
    parts.push(`${formatBytes(status.speed_bytes_sec)}/s`);
  }
  if (status.cached_bytes > 0) {
    parts.push(`${formatBytes(status.cached_bytes)} cached`);
  }
  if (status.active_workers > 1) {
    parts.push(`${status.active_workers} streams`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Connecting to Google Drive...';
}

export const PlayerBufferingPopup: React.FC<PlayerBufferingPopupProps> = ({
  isBuffering,
  hasPlayedOnce,
  videoId,
  isCloudStream,
  playbackMode,
  qualityLabel,
  bufferedPct,
  onRetry,
}) => {
  const [visible, setVisible] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [streamStatus, setStreamStatus] = useState<StreamStatusInfo | null>(null);

  useEffect(() => {
    if (!isBuffering) {
      setVisible(false);
      setElapsedSec(0);
      setStreamStatus(null);
      return;
    }
    if (!hasPlayedOnce && (isCloudStream || playbackMode === 'hls')) {
      setVisible(true);
      return;
    }
    const delayMs = !hasPlayedOnce ? 240 : 250;
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [isBuffering, hasPlayedOnce, isCloudStream, playbackMode]);

  useEffect(() => {
    if (!isBuffering) return;
    const interval = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isBuffering]);

  useEffect(() => {
    if (!isBuffering || !isCloudStream || !videoId) return;
    let cancelled = false;
    let timeoutId: number | null = null;

    const poll = async () => {
      try {
        const res = await api.getStreamStatus(videoId);
        if (!cancelled) setStreamStatus(res);
      } catch {
        // ignore transient telemetry failure
      } finally {
        if (!cancelled) {
          timeoutId = window.setTimeout(poll, 1200);
        }
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [isBuffering, isCloudStream, videoId]);

  if (!isBuffering || !visible) return null;

  const isHls = playbackMode === 'hls';
  const clampedBufPct = Math.max(0, Math.min(100, Math.round(bufferedPct || 0)));
  const cloudCachedPct =
    streamStatus && streamStatus.total_bytes > 0 && streamStatus.cached_bytes > 0
      ? Math.max(8, Math.min(100, Math.round((streamStatus.cached_bytes / streamStatus.total_bytes) * 100)))
      : 0;
  const barWidthPct = isCloudStream && !hasPlayedOnce && cloudCachedPct > 0 ? cloudCachedPct : clampedBufPct;

  const title = isCloudStream
    ? hasPlayedOnce
      ? 'Buffering from Drive'
      : 'Fetching from Drive'
    : isHls
    ? hasPlayedOnce
      ? 'Buffering Stream'
      : 'Starting Adaptive Stream'
    : hasPlayedOnce
    ? 'Buffering'
    : 'Loading Video';

  const badgeText = isCloudStream
    ? 'DRIVE'
    : isHls
    ? `HLS · ${(qualityLabel || 'auto').toUpperCase()}`
    : clampedBufPct > 0
    ? `${clampedBufPct}%`
    : '';

  const subtitle = isCloudStream
    ? formatCloudMeta(streamStatus)
    : isHls
    ? clampedBufPct > 0
      ? `${clampedBufPct}% buffered`
      : elapsedSec >= 3
      ? 'Transcoding video & audio...'
      : 'Preparing adaptive segments...'
    : clampedBufPct > 0
    ? `${clampedBufPct}% buffered`
    : 'Preparing playback...';

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-3 px-4"
    >
      <div className="dc-buffer-card flex flex-col items-center gap-3">
        <AnimatedPrismLoader
          label={title}
          sublabel={subtitle}
          badge={badgeText || undefined}
          progressPct={barWidthPct}
          size="md"
        />

        {elapsedSec >= 6 && (
          <button
            type="button"
            onClick={onRetry}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/70 hover:bg-black/85 backdrop-blur-md text-[11px] font-semibold text-white border border-white/20 shadow-lg transition"
          >
            <RotateCw className="w-3 h-3 text-sky-300" />
            <span>Retry stream</span>
          </button>
        )}
      </div>
    </div>
  );
};
