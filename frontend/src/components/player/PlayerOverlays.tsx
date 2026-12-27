import React from 'react';
import { AlertCircle } from 'lucide-react';
import { PlayerBufferingPopup } from './PlayerBufferingPopup';

interface PlayerOverlaysProps {
  playbackError: string | null;
  isBuffering: boolean;
  hasPlayedOnce: boolean;
  videoId: string;
  isCloudStream: boolean;
  playbackMode: 'direct' | 'hls';
  qualityLabel: string;
  bufferedPct: number;
  skipFeedback: 'left' | 'right' | null;
  onRetry: () => void;
  onClose: () => void;
}

export const PlayerOverlays: React.FC<PlayerOverlaysProps> = ({
  playbackError,
  isBuffering,
  hasPlayedOnce,
  videoId,
  isCloudStream,
  playbackMode,
  qualityLabel,
  bufferedPct,
  skipFeedback,
  onRetry,
  onClose,
}) => (
  <>
    {playbackError ? (
      <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 backdrop-blur-md p-6">
        <div className="max-w-sm w-full rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-rose-500/35 p-5 text-center space-y-3 shadow-2xl">
          <div className="w-11 h-11 mx-auto rounded-full bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">Playback Unavailable</h3>
            <p className="text-xs text-neutral-300 leading-relaxed">{playbackError}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15"
            >
              Retry
            </button>
            <button type="button" onClick={onClose} className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold">
              Close Player
            </button>
          </div>
        </div>
      </div>
    ) : (
      <PlayerBufferingPopup
        isBuffering={isBuffering}
        hasPlayedOnce={hasPlayedOnce}
        videoId={videoId}
        isCloudStream={isCloudStream}
        playbackMode={playbackMode}
        qualityLabel={qualityLabel}
        bufferedPct={bufferedPct}
        onRetry={onRetry}
      />
    )}

    {skipFeedback && (
      <div
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 px-4 py-2 rounded-full bg-black/80 border border-white/25 text-xs font-mono font-bold text-white shadow-xl ${
          skipFeedback === 'left' ? 'left-6 sm:left-14' : 'right-6 sm:right-14'
        }`}
      >
        {skipFeedback === 'left' ? '« -10s' : '+10s »'}
      </div>
    )}
  </>
);
