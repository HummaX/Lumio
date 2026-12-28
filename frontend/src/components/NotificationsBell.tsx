import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Captions, CheckCheck, CloudUpload, Download, AlertTriangle, Lock, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { useTransfersState } from '../contexts/TransfersContext';

interface ServerNotification {
  id: string;
  owner_username: string;
  kind: string;
  title: string;
  message: string;
  source_type: string;
  source_id: string;
  is_hidden: boolean;
  gpu_tier?: string;
  read: boolean;
  created_at: string;
}

function formatRelTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export const NotificationsBell: React.FC = React.memo(() => {
  const { includeHidden, notificationsVersion } = useTransfersState();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ServerNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [justSeenIds, setJustSeenIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fadeTimersRef = useRef<number[]>([]);

  const clearFadeTimers = useCallback(() => {
    fadeTimersRef.current.forEach((t) => window.clearTimeout(t));
    fadeTimersRef.current = [];
  }, []);

  useEffect(() => () => clearFadeTimers(), [clearFadeTimers]);

  const scheduleStaggeredSeenFade = useCallback(
    (ids: string[]) => {
      clearFadeTimers();
      if (ids.length === 0) {
        setJustSeenIds(new Set());
        return;
      }
      setJustSeenIds(new Set(ids));
      ids.slice(0, 20).forEach((id, idx) => {
        const timer = window.setTimeout(() => {
          setJustSeenIds((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }, 420 + idx * 320);
        fadeTimersRef.current.push(timer);
      });
    },
    [clearFadeTimers]
  );

  const loadNotifications = useCallback(
    async (markSeenOnLoad = false) => {
      setLoading(true);
      try {
        const res = await api.getServerNotifications(includeHidden, 40);
        const list = res.notifications || [];
        const serverUnread = Number(res.unread_count || 0);

        if (markSeenOnLoad) {
          const freshlyUnread = list.filter((n) => !n.read).map((n) => n.id);
          if (freshlyUnread.length > 0 || serverUnread > 0) {
            scheduleStaggeredSeenFade(freshlyUnread);
            setItems(list.map((n) => ({ ...n, read: true })));
            setUnreadCount(0);
            api.markServerNotificationsRead(undefined, includeHidden).catch(() => {});
          } else {
            clearFadeTimers();
            setJustSeenIds(new Set());
            setItems(list);
            setUnreadCount(0);
          }
        } else {
          setItems(list);
          setUnreadCount(serverUnread);
        }
      } catch {
        // ignore transient errors
      } finally {
        setLoading(false);
      }
    },
    [includeHidden, scheduleStaggeredSeenFade, clearFadeTimers]
  );

  // Initial load + instant real-time refresh whenever backend SSE bumps notifications_version
  useEffect(() => {
    loadNotifications(open);
  }, [loadNotifications, notificationsVersion, open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleMarkAllRead = async () => {
    try {
      await api.markServerNotificationsRead(undefined, includeHidden);
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {}
  };

  const handleClearAll = async () => {
    try {
      await api.clearServerNotifications(includeHidden);
      setItems([]);
      setUnreadCount(0);
    } catch {}
  };

  const iconForKind = (kind: string) => {
    if (kind.includes('failed')) {
      return (
        <span className="w-7 h-7 rounded-lg bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
        </span>
      );
    }
    if (kind.includes('subtitle')) {
      return (
        <span className="w-7 h-7 rounded-lg bg-violet-500/15 border border-violet-400/35 flex items-center justify-center shrink-0">
          <Captions className="w-3.5 h-3.5 text-violet-300" />
        </span>
      );
    }
    if (kind.includes('upload')) {
      return (
        <span className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
          <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
        </span>
      );
    }
    return (
      <span className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
        <Download className="w-3.5 h-3.5 text-emerald-300" />
      </span>
    );
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            if (unreadCount > 0) {
              setUnreadCount(0);
            }
          } else {
            setJustSeenIds(new Set());
          }
        }}
        title="Server Notifications"
        aria-label="Server Notifications"
        className={`relative w-9 h-9 rounded-full flex items-center justify-center border transition ${
          unreadCount > 0
            ? 'bg-violet-400/15 border-violet-400/40 text-violet-200'
            : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-zinc-300 hover:text-white'
        }`}
      >
        <Bell className={`w-4 h-4 ${unreadCount > 0 ? 'dc-bell-wiggle' : ''}`} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-violet-500 text-white font-mono text-[9px] font-extrabold flex items-center justify-center shadow-[0_0_10px_rgba(139,92,246,0.8)]">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="dc-glass-popover dc-surface fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-auto sm:mt-2 sm:w-96 rounded-2xl border border-white/15 bg-[#121417]/95 backdrop-blur-2xl shadow-2xl overflow-hidden z-50">
          <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-3.5 h-3.5 text-violet-300" />
              <span className="text-xs font-bold text-white">Server Notifications</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-violet-400/20 text-violet-200 text-[10px] font-mono font-bold">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  title="Mark all read"
                  className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white transition"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                </button>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  title="Clear notifications"
                  className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-rose-300 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]">
            {loading && items.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400">Loading notifications...</p>
            ) : items.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-500">
                No server notifications yet. Completed downloads, uploads, and AI subtitles appear here.
              </p>
            ) : (
              items.map((n) => {
                const isNew = !n.read || justSeenIds.has(n.id);
                return (
                <button
                  key={n.id}
                  type="button"
                  onClick={async () => {
                    if (!n.read) {
                      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
                      setUnreadCount((c) => Math.max(0, c - 1));
                      api.markServerNotificationsRead([n.id], includeHidden).catch(() => {});
                    }
                  }}
                  className={`relative w-full px-3.5 py-2.5 text-left hover:bg-white/[0.04] transition-all duration-700 ease-out flex items-start gap-2.5 ${
                    isNew ? 'bg-violet-500/[0.12]' : 'opacity-80'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-violet-400 transition-opacity duration-700 ease-out ${
                      isNew ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <div className="mt-0.5">{iconForKind(n.kind)}</div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full bg-violet-400 shrink-0 transition-all duration-700 ease-out ${
                            isNew ? 'opacity-100 scale-100' : 'opacity-0 scale-0 w-0'
                          }`}
                        />
                        <span className="text-xs font-semibold text-white truncate">{n.title}</span>
                        {n.is_hidden && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-mono font-bold text-violet-200 shrink-0">
                            <Lock className="w-2 h-2" />
                            VAULT
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                        {formatRelTime(n.created_at)}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-300 break-words leading-snug">{n.message}</p>
                  </div>
                </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
});
