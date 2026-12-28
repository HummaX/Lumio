import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, Captions, CheckCircle2, Command, Compass, Film, Info, ListPlus, X } from 'lucide-react';
import { CatalogItem, ToastMessage, VideoItem } from '../types';
import { api } from '../api/client';
import { formatDisplayTitle, inferResolutionTag } from '../utils/format';
import { isPlayableVideo } from '../utils/libraryGrouping';

export type { ToastMessage };

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-[95] flex flex-col-reverse items-end gap-2.5 w-[calc(100vw-2rem)] sm:w-[360px] max-w-sm pointer-events-none"
    >
      {toasts.map((t) => {
        const isErr = t.type === 'error';
        const isOk = t.type === 'success';
        const label = isErr ? 'Error' : isOk ? 'Success' : 'Notice';
        return (
          <div
            key={t.id}
            className={`dc-toast-card dc-toast-enter relative overflow-hidden pointer-events-auto flex items-start justify-between gap-3 pl-4 pr-3 py-3 rounded-2xl border text-xs shadow-2xl backdrop-blur-2xl w-full ${
              isErr
                ? 'border-rose-400/45'
                : isOk
                ? 'border-emerald-400/40'
                : 'border-sky-400/35'
            }`}
          >
            {/* Left vertical status accent stripe */}
            <span
              aria-hidden="true"
              className={`absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full ${
                isErr
                  ? 'bg-gradient-to-b from-rose-400 to-orange-400'
                  : isOk
                  ? 'bg-gradient-to-b from-emerald-400 to-cyan-400'
                  : 'bg-gradient-to-b from-sky-400 to-violet-400'
              }`}
            />
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <span
                className={`w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                  isErr
                    ? 'bg-rose-500/18 border-rose-400/40 text-rose-400'
                    : isOk
                    ? 'bg-emerald-500/18 border-emerald-400/40 text-emerald-400'
                    : 'bg-sky-500/18 border-sky-400/40 text-sky-400'
                }`}
              >
                {isErr ? (
                  <AlertCircle className="w-3.5 h-3.5" />
                ) : isOk ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <Info className="w-3.5 h-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p
                  className={`text-[10px] font-mono font-bold uppercase tracking-wider ${
                    isErr ? 'text-rose-400' : isOk ? 'text-emerald-400' : 'text-sky-400'
                  }`}
                >
                  {label}
                </p>
                <p className="dc-toast-text text-[12px] font-medium leading-snug line-clamp-3 break-words">
                  {t.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="text-neutral-400 hover:text-white transition p-1 rounded-lg hover:bg-white/10 shrink-0"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <div
              aria-hidden="true"
              className={`dc-toast-timer absolute bottom-0 inset-x-0 h-[2.5px] ${
                isErr
                  ? 'bg-gradient-to-r from-rose-400 to-orange-400'
                  : isOk
                  ? 'bg-gradient-to-r from-emerald-400 to-cyan-400'
                  : 'bg-gradient-to-r from-sky-400 to-violet-400'
              }`}
            />
          </div>
        );
      })}
    </div>
  );
};

export const ConfirmModal: React.FC<{
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      className="dc-backdrop fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
            className="dc-modal-panel w-full max-w-md rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-white shrink-0" />
              <h2 id="confirm-modal-title" className="text-sm font-bold text-white">
                {title}
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-xs sm:text-sm text-neutral-200 leading-relaxed">{message}</p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10"
                >
                  {cancelLabel}
                </button>
                <button
                  type="button"
                  onClick={onConfirm}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-bold"
                >
                  {confirmLabel}
                </button>
              </div>
            </div>
      </div>
    </div>
  );
};

export const PlaylistModal: React.FC<{
  isOpen: boolean;
  selectedCount: number;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}> = ({ isOpen, selectedCount, onClose, onSave }) => {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setName('');
      setErrorMsg(null);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(name.trim());
      setName('');
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save playlist');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="dc-backdrop fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dc-modal-panel w-full max-w-sm rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden"
      >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ListPlus className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-semibold text-white">
                  {selectedCount > 0 ? `Add ${selectedCount} Items to Playlist` : 'New Playlist'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close playlist modal"
                className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="pl-name-input" className="block text-xs font-medium text-neutral-300">
                  Playlist Name
                </label>
                <input
                  id="pl-name-input"
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Weekend Watchlist"
                  className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/50"
                />
              </div>
              {errorMsg && (
                <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-lg px-3 py-2">
                  {errorMsg}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
                >
                  Save Playlist
                </button>
              </div>
            </form>
      </div>
    </div>
  );
};

export const CommandPalette: React.FC<{
  isOpen: boolean;
  videos: VideoItem[];
  catalogItems?: CatalogItem[];
  canDiscover?: boolean;
  onClose: () => void;
  onPlayVideo: (v: VideoItem) => void;
  onSelectCatalog?: (item: CatalogItem) => void;
  onSelectTab?: (tab: 'home' | 'library' | 'discover') => void;
  onOpenDrive?: () => void;
  onOpenUpload?: () => void;
  onOpenUrl?: () => void;
  onOpenTransfers?: () => void;
}> = ({
  isOpen,
  videos,
  catalogItems = [],
  canDiscover = true,
  onClose,
  onPlayVideo,
  onSelectCatalog,
  onSelectTab,
  onOpenDrive,
  onOpenUpload,
  onOpenUrl,
  onOpenTransfers,
}) => {
  const [query, setQuery] = useState('');
  const [remoteCatalog, setRemoteCatalog] = useState<CatalogItem[]>([]);
  const [brokenImgs, setBrokenImgs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setRemoteCatalog([]);
    }
  }, [isOpen]);

  const term = query.trim().toLowerCase();

  useEffect(() => {
    if (!isOpen || !onSelectCatalog) return;
    const q = query.trim();
    if (q.length < 2) {
      setRemoteCatalog([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      Promise.all([
        api.getCatalog({ type: 'movie', search: q, limit: 5 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', search: q, limit: 4 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]).then(([movRes, serRes]) => {
        if (!active) return;
        const merged = [...(movRes.items || []), ...(serRes.items || [])];
        setRemoteCatalog(merged);
      });
    }, 260);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, query, onSelectCatalog]);

  const actions = [
    ...(onSelectTab
      ? [
          { label: 'Go to Showcase', hint: 'Tab', fn: () => onSelectTab('home') },
          { label: 'Go to Catalog', hint: 'Tab', fn: () => onSelectTab('library') },
          ...(canDiscover ? [{ label: 'Go to Explore', hint: 'Tab', fn: () => onSelectTab('discover') }] : []),
        ]
      : []),
    ...(onOpenDrive ? [{ label: '☁️ Google Drive Studio', hint: 'Cloud', fn: onOpenDrive }] : []),
    ...(onOpenUpload ? [{ label: '⬆️ Upload Video Files', hint: 'Upload', fn: onOpenUpload }] : []),
    ...(onOpenUrl ? [{ label: '🔗 Paste Video or Magnet Link', hint: 'Link', fn: onOpenUrl }] : []),
    ...(onOpenTransfers ? [{ label: '🚀 Open Active Transfers', hint: 'Activity', fn: onOpenTransfers }] : []),
  ].filter((a) => !term || a.label.toLowerCase().includes(term));

  const playableLookups = useMemo(() => {
    const byImdb = new Map<string, VideoItem>();
    const bySeries = new Map<string, VideoItem>();
    const byTitle = new Map<string, VideoItem>();
    for (const v of videos) {
      if (!isPlayableVideo(v)) continue;
      if (v.imdb_id && !byImdb.has(v.imdb_id)) byImdb.set(v.imdb_id, v);
      const sn = (v.series_name || '').trim().toLowerCase();
      if (sn && !bySeries.has(sn)) bySeries.set(sn, v);
      const dt = formatDisplayTitle(v.title).trim().toLowerCase();
      if (dt && !byTitle.has(dt)) byTitle.set(dt, v);
    }
    return { byImdb, bySeries, byTitle };
  }, [videos]);

  const findMatchingLibraryVideo = (c: CatalogItem): VideoItem | undefined => {
    const cname = (c.name || '').trim().toLowerCase();
    return (
      playableLookups.byImdb.get(c.id) ||
      playableLookups.bySeries.get(cname) ||
      playableLookups.byTitle.get(cname)
    );
  };

  const matchedVideos = [...videos]
    .filter((v) => !term || (v.title || '').toLowerCase().includes(term) || (v.series_name || '').toLowerCase().includes(term))
    .sort((a, b) => Number(isPlayableVideo(b)) - Number(isPlayableVideo(a)))
    .slice(0, 6);

  const localCatalogMatches = (term.length >= 2 && remoteCatalog.length > 0 ? remoteCatalog : catalogItems)
    .filter((c) => !term || (c.name || '').toLowerCase().includes(term))
    .slice(0, 8);

  const firstPlayableVideo = matchedVideos.find((v) => isPlayableVideo(v));
  const firstCatalogItem = localCatalogMatches[0];
  const firstCatalogExisting = firstCatalogItem ? findMatchingLibraryVideo(firstCatalogItem) : undefined;
  const firstEntry: (() => void) | null = firstPlayableVideo
    ? () => onPlayVideo(firstPlayableVideo)
    : firstCatalogExisting
    ? () => onPlayVideo(firstCatalogExisting)
    : firstCatalogItem && onSelectCatalog
    ? () => onSelectCatalog(firstCatalogItem)
    : actions[0]?.fn || null;

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="dc-backdrop fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-16 sm:pt-20 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dc-modal-panel w-full max-w-lg rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden"
      >
            <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500/20 via-violet-500/20 to-amber-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
                <Command className="w-3.5 h-3.5 text-sky-300" />
              </span>
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && firstEntry) {
                    onClose();
                    firstEntry();
                  }
                }}
                placeholder="Search library, movies, or run command..."
                className="w-full !bg-transparent !border-0 text-sm text-white placeholder-neutral-500 focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 rounded-md border border-white/15 bg-white/5 text-[10px] font-mono text-neutral-400 shrink-0">
                ESC
              </kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-2 text-xs">
              {matchedVideos.length > 0 && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    In Your Library
                  </p>
                  {matchedVideos.map((v) => {
                    const playable = isPlayableVideo(v);
                    const isFailed = v.status === 'FAILED';
                    const resTag = inferResolutionTag(v);
                    return (
                      <button
                        key={v.video_id}
                        type="button"
                        disabled={!playable}
                        onClick={() => {
                          if (!playable) return;
                          onClose();
                          onPlayVideo(v);
                        }}
                        className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2.5 text-neutral-200 transition ${
                          playable ? 'hover:bg-white/10' : 'opacity-65 cursor-not-allowed'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {v.poster_url && !brokenImgs[`v-${v.video_id}`] ? (
                            <img
                              src={v.poster_url}
                              alt=""
                              onError={() => setBrokenImgs((p) => ({ ...p, [`v-${v.video_id}`]: true }))}
                              className="w-5 h-7 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Film className="w-4 h-4 text-sky-400 shrink-0" />
                          )}
                          <span className="truncate font-medium">{formatDisplayTitle(v.title)}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {v.has_subtitles && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-mono font-bold text-violet-200">
                              <Captions className="w-2.5 h-2.5" />
                              CC
                            </span>
                          )}
                          {resTag && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[9px] font-mono font-bold text-amber-200">
                              {resTag}
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-mono ${
                              isFailed
                                ? 'text-rose-300 font-bold'
                                : !playable
                                ? 'text-sky-400 font-bold'
                                : 'text-emerald-300 font-semibold'
                            }`}
                          >
                            {v.status === 'REMOTE_ONLY'
                              ? '☁️ CLOUD'
                              : playable
                              ? '▶ PLAY'
                              : isFailed
                              ? 'FAILED'
                              : v.status || 'PENDING'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {localCatalogMatches.length > 0 && onSelectCatalog && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Available to Add
                  </p>
                  {localCatalogMatches.map((c) => {
                    const existing = findMatchingLibraryVideo(c);
                    return (
                      <button
                        key={`${c.type}:${c.id}`}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (existing) {
                            onPlayVideo(existing);
                          } else {
                            onSelectCatalog(c);
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2.5 text-neutral-200 transition"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {c.poster && !brokenImgs[`c-${c.id}`] ? (
                            <img
                              src={c.poster}
                              alt=""
                              onError={() => setBrokenImgs((p) => ({ ...p, [`c-${c.id}`]: true }))}
                              className="w-5 h-7 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                          )}
                          <span className="truncate font-medium">{c.name}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {existing ? (
                            <span className="px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-[9px] font-bold text-white">
                              IN LIBRARY
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] font-semibold text-neutral-300">
                              GET BEST
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-neutral-400">
                            {c.release_info || c.type.toUpperCase()}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {actions.length > 0 && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Quick Actions
                  </p>
                  {actions.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        onClose();
                        item.fn();
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2 text-neutral-200 transition"
                    >
                      <span className="truncate font-medium">{item.label}</span>
                      <span className="text-[10px] font-mono text-neutral-400 shrink-0">{item.hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[10px] font-mono text-zinc-400">
              <span>⚡ Quick Jump</span>
              <div className="flex items-center gap-2">
                <span><kbd className="px-1 py-0.5 rounded border border-white/15">↵</kbd> Open</span>
                <span><kbd className="px-1 py-0.5 rounded border border-white/15">ESC</kbd> Close</span>
              </div>
            </div>
      </div>
    </div>
  );
};
