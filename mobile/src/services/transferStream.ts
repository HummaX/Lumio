import { useCallback, useEffect, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { TransferItem } from '../types';
import { api, refreshAuthToken } from './api';
import { getAuthToken } from './authStorage';
import { getServerUrl } from './serverConfig';
import { parseSseChunks, parseTransferEventPayload } from '../utils/sseParser';

export type TransferConnectionState = 'idle' | 'connecting' | 'live' | 'polling';

export interface TransferStreamSnapshot {
  transfers: TransferItem[];
  connectionState: TransferConnectionState;
  notificationsVersion: number;
}

type TransferListener = (snapshot: TransferStreamSnapshot) => void;

const INITIAL_RETRY_MS = 1500;
const MAX_RETRY_MS = 15000;
const POLL_FALLBACK_MS = 5000;
const MAX_XHR_RESPONSE_BYTES = 512_000;
const EMIT_THROTTLE_MS = 400;

class TransferStreamManager {
  private transfers: TransferItem[] = [];
  private connectionState: TransferConnectionState = 'idle';
  private listeners = new Set<TransferListener>();
  private xhr: XMLHttpRequest | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmitMs = 0;
  private consecutiveErrors = 0;
  private appState: AppStateStatus = AppState.currentState || 'active';
  private appStateSub: { remove: () => void } | null = null;
  private refreshing = false;
  private includeHidden = false;
  private notificationsVersion = 0;

  getIncludeHidden(): boolean {
    return this.includeHidden;
  }

  setIncludeHidden(include: boolean): void {
    const next = Boolean(include);
    if (this.includeHidden === next) return;
    this.includeHidden = next;
    if (this.listeners.size > 0 && this.appState === 'active') {
      this.pauseTransport();
      this.connect();
    }
  }

  getSnapshot(): TransferStreamSnapshot {
    return {
      transfers: this.transfers,
      connectionState: this.connectionState,
      notificationsVersion: this.notificationsVersion,
    };
  }

  private flushEmit(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.lastEmitMs = Date.now();
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {
        // ignore subscriber errors
      }
    });
  }

  private emit(immediate = true): void {
    if (immediate) {
      this.flushEmit();
      return;
    }
    const elapsed = Date.now() - this.lastEmitMs;
    if (elapsed >= EMIT_THROTTLE_MS) {
      this.flushEmit();
      return;
    }
    if (!this.emitTimer) {
      this.emitTimer = setTimeout(() => {
        this.emitTimer = null;
        this.flushEmit();
      }, Math.max(40, EMIT_THROTTLE_MS - elapsed));
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
  }

  private closeXhr(): void {
    if (this.xhr) {
      const target = this.xhr;
      this.xhr = null;
      target.onprogress = null;
      target.onload = null;
      target.onerror = null;
      target.ontimeout = null;
      try {
        target.abort();
      } catch {
        // ignore abort error
      }
    }
  }

  private ensureAppStateListener(): void {
    if (this.appStateSub) return;
    this.appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      this.appState = nextState;
      if (this.listeners.size === 0) return;
      if (nextState === 'active') {
        this.connect();
      } else {
        this.pauseTransport();
      }
    });
  }

  private pauseTransport(): void {
    this.clearTimers();
    this.closeXhr();
    if (this.connectionState !== 'idle') {
      this.connectionState = 'idle';
      this.emit();
    }
  }

  private startPollingFallback(): void {
    if (this.pollTimer) return;
    this.connectionState = 'polling';
    this.emit();
    this.refresh().catch(() => {});
    this.pollTimer = setInterval(() => {
      if (this.listeners.size > 0 && this.appState === 'active') {
        this.refresh().catch(() => {});
      }
    }, POLL_FALLBACK_MS);
  }

  private scheduleReconnect(immediate = false): void {
    if (this.listeners.size === 0 || this.appState !== 'active') return;
    if (this.reconnectTimer) return;
    const delay = immediate
      ? 50
      : Math.min(MAX_RETRY_MS, INITIAL_RETRY_MS * Math.pow(2, Math.max(0, this.consecutiveErrors - 1)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private authRefreshInFlight = false;

  private handleUnauthorizedStream(): void {
    this.closeXhr();
    if (this.authRefreshInFlight) return;
    this.authRefreshInFlight = true;
    refreshAuthToken()
      .then((ok) => {
        this.authRefreshInFlight = false;
        if (ok && this.listeners.size > 0 && this.appState === 'active') {
          this.consecutiveErrors = 0;
          this.scheduleReconnect(true);
        } else {
          this.pauseTransport();
          this.connectionState = 'idle';
          this.emit();
        }
      })
      .catch(() => {
        this.authRefreshInFlight = false;
        this.pauseTransport();
        this.connectionState = 'idle';
        this.emit();
      });
  }

  private connect(): void {
    if (this.listeners.size === 0 || this.appState !== 'active') return;
    if (this.xhr) return;

    const baseUrl = getServerUrl().replace(/\/+$/, '');
    const token = getAuthToken();
    if (!baseUrl || !token) {
      this.connectionState = 'idle';
      this.emit();
      return;
    }

    if (this.consecutiveErrors < 2) {
      this.connectionState = 'connecting';
      this.emit();
    }
    // Always fetch a fresh REST snapshot on connect/resume so completed transfers never stay stuck
    this.refresh().catch(() => {});

    const xhr = new XMLHttpRequest();
    this.xhr = xhr;
    let lastOffset = 0;
    let buffer = '';
    let rotated = false;

    const handleDisconnect = () => {
      if (this.xhr !== xhr) return;
      this.closeXhr();
      if (rotated) {
        this.scheduleReconnect(true);
        return;
      }
      this.consecutiveErrors += 1;
      if (this.consecutiveErrors >= 2) {
        this.startPollingFallback();
      }
      this.scheduleReconnect(false);
    };

    try {
      const qs = this.includeHidden ? '?include_hidden=1' : '';
      xhr.open('GET', `${baseUrl}/api/media/transfers/stream${qs}`, true);
      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Cache-Control', 'no-cache');

      xhr.onprogress = () => {
        if (this.xhr !== xhr) return;
        const status = Number(xhr.status || 0);
        if (status === 401) {
          this.handleUnauthorizedStream();
          return;
        }
        if (status === 403) {
          this.pauseTransport();
          this.connectionState = 'idle';
          this.emit();
          return;
        }
        if (status >= 400) {
          handleDisconnect();
          return;
        }
        if (status !== 0 && (status < 200 || status >= 300)) {
          return;
        }
        const text = typeof xhr.responseText === 'string' ? xhr.responseText : '';
        if (text.length > lastOffset) {
          const delta = text.slice(lastOffset);
          lastOffset = text.length;
          const parsed = parseSseChunks(buffer + delta);
          buffer = parsed.remainder;

          let updated = false;
          let urgent = false;
          const prevCount = this.transfers.length;
          const prevStatusSig = this.transfers.map((t) => `${t.video_id || t.id}:${t.status}`).join('|');
          for (const frame of parsed.events) {
            if (frame.event === 'snapshot' || frame.event === 'transfers' || frame.event === 'message') {
              const items = parseTransferEventPayload(frame.data);
              if (items !== null) {
                this.transfers = items;
                updated = true;
              }
              try {
                const rawObj = JSON.parse(frame.data || '{}');
                if (rawObj && typeof rawObj.notifications_version === 'number' && rawObj.notifications_version !== this.notificationsVersion) {
                  this.notificationsVersion = rawObj.notifications_version;
                  updated = true;
                  urgent = true;
                }
              } catch {
                // ignore non-object payload
              }
            }
          }
          if (updated && !urgent) {
            const nextStatusSig = this.transfers.map((t) => `${t.video_id || t.id}:${t.status}`).join('|');
            if (this.transfers.length !== prevCount || nextStatusSig !== prevStatusSig) {
              urgent = true;
            }
          }

          if (status >= 200 && status < 300 && (this.connectionState !== 'live' || updated)) {
            const wasLive = this.connectionState === 'live';
            this.consecutiveErrors = 0;
            if (this.pollTimer) {
              clearInterval(this.pollTimer);
              this.pollTimer = null;
            }
            this.connectionState = 'live';
            this.emit(!wasLive || urgent);
          }
        }

        if (text.length > MAX_XHR_RESPONSE_BYTES) {
          rotated = true;
          handleDisconnect();
        }
      };

      xhr.onload = handleDisconnect;
      xhr.onerror = handleDisconnect;
      xhr.ontimeout = handleDisconnect;
      xhr.send();
    } catch {
      handleDisconnect();
    }
  }

  async refresh(): Promise<TransferItem[]> {
    if (this.refreshing) return this.transfers;
    const token = getAuthToken();
    if (!token) return this.transfers;
    this.refreshing = true;
    try {
      const list = await api.getActiveTransfers(this.includeHidden);
      this.transfers = list;
      this.emit();
      return list;
    } catch {
      return this.transfers;
    } finally {
      this.refreshing = false;
    }
  }

  subscribe(listener: TransferListener): () => void {
    this.ensureAppStateListener();
    this.listeners.add(listener);
    listener(this.getSnapshot());
    if (this.listeners.size === 1 && this.appState === 'active') {
      this.connect();
    } else if (!this.xhr && this.appState === 'active') {
      this.connect();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.pauseTransport();
      }
    };
  }

  stop(): void {
    this.listeners.clear();
    this.pauseTransport();
    this.transfers = [];
    this.includeHidden = false;
    this.consecutiveErrors = 0;
    this.notificationsVersion = 0;
    this.connectionState = 'idle';
  }
}

export const transferStream = new TransferStreamManager();

export function useServerTransfers(enabled = true) {
  const [snap, setSnap] = useState<TransferStreamSnapshot>(() => transferStream.getSnapshot());

  useEffect(() => {
    if (!enabled) {
      setSnap({ transfers: [], connectionState: 'idle', notificationsVersion: 0 });
      return;
    }
    return transferStream.subscribe(setSnap);
  }, [enabled]);

  const refresh = useCallback(() => transferStream.refresh(), []);

  return {
    transfers: snap.transfers,
    connectionState: snap.connectionState,
    notificationsVersion: snap.notificationsVersion,
    refresh,
  };
}
