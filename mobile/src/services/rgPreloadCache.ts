import * as FileSystem from 'expo-file-system';
import {
  buildRgPreloadCacheFilename,
  RgLruIndex,
  selectStaleActiveUrls,
} from '../utils/rgPreloadQueue';

const CACHE_DIR = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}rg_preload/` : '';
// Cap at 2 concurrent background preloads so the active streaming clip keeps full bandwidth priority
const MAX_CONCURRENT = 2;
const MIN_VALID_BYTES = 32 * 1024; // avoid caching small HTML error responses
const FAILED_URL_COOLDOWN_MS = 30 * 1000;

type CacheReadyListener = (url: string, fileUri: string) => void;

class RgPreloadCache {
  private lru = new RgLruIndex(28, 90 * 1024 * 1024);
  private inFlight = new Map<string, { task: FileSystem.DownloadResumable; partUri: string }>();
  private queue: Array<{ url: string; headers?: Record<string, string> }> = [];
  private failedUntil = new Map<string, number>();
  private listeners = new Set<CacheReadyListener>();
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private partSeq = 0;

  /** Subscribe to be notified the instant a preloaded MP4 lands on disk. */
  onCached(cb: CacheReadyListener): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private ensureInit(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      if (!CACHE_DIR) {
        this.initialized = true;
        return;
      }
      try {
        const info = await FileSystem.getInfoAsync(CACHE_DIR);
        if (!info.exists) {
          await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
        } else if (info.isDirectory) {
          // Clear orphaned files from prior app sessions so disk usage stays bounded
          const entries = await FileSystem.readDirectoryAsync(CACHE_DIR).catch(() => []);
          await Promise.all(
            entries.map((name) =>
              FileSystem.deleteAsync(`${CACHE_DIR}${name}`, { idempotent: true }).catch(() => {})
            )
          );
        }
      } catch {
        // non-fatal cache init error
      } finally {
        this.initialized = true;
      }
    })();
    return this.initPromise;
  }

  /** Synchronous cache hit so RgActiveVideo starts immediately on local file://. */
  getCachedUri(url?: string): string | null {
    if (!url || !CACHE_DIR || url.startsWith('file://')) return null;
    return this.lru.touch(url);
  }

  /** Evict a corrupt or truncated local file so playback falls back cleanly to live network. */
  evict(url?: string): void {
    if (!url) return;
    const uri = this.lru.touch(url);
    this.lru.remove(url);
    this.failedUntil.set(url, Date.now() + FAILED_URL_COOLDOWN_MS);
    if (uri) {
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  }

  preloadWindow(urls: string[], headers?: Record<string, string>): void {
    if (!CACHE_DIR || !Array.isArray(urls) || urls.length === 0) return;

    const now = Date.now();
    const cleanUrls = urls.filter((u) => {
      if (!/^https?:\/\//i.test(u)) return false;
      const blockedUntil = this.failedUntil.get(u);
      if (blockedUntil && now < blockedUntil) return false;
      if (blockedUntil) this.failedUntil.delete(u);
      return true;
    });

    const stale = selectStaleActiveUrls(Array.from(this.inFlight.keys()), cleanUrls);
    for (const staleUrl of stale) {
      const active = this.inFlight.get(staleUrl);
      this.inFlight.delete(staleUrl);
      if (active) {
        active.task.pauseAsync().catch(() => {});
        FileSystem.deleteAsync(active.partUri, { idempotent: true }).catch(() => {});
      }
    }

    this.queue = cleanUrls
      .filter((url) => !this.lru.has(url) && !this.inFlight.has(url))
      .map((url) => ({ url, headers }));

    this.ensureInit().then(() => this.drainQueue());
  }

  cancelPending(): void {
    this.queue = [];
    for (const [url, active] of this.inFlight.entries()) {
      this.inFlight.delete(url);
      active.task.pauseAsync().catch(() => {});
      FileSystem.deleteAsync(active.partUri, { idempotent: true }).catch(() => {});
    }
  }

  private drainQueue(): void {
    if (!CACHE_DIR) return;
    while (this.inFlight.size < MAX_CONCURRENT && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next || this.lru.has(next.url) || this.inFlight.has(next.url)) continue;
      this.startOne(next.url, next.headers);
    }
  }

  private startOne(url: string, headers?: Record<string, string>): void {
    const filename = buildRgPreloadCacheFilename(url);
    const finalUri = `${CACHE_DIR}${filename}`;
    const partUri = `${finalUri}.part.${Date.now()}_${++this.partSeq}`;

    const task = FileSystem.createDownloadResumable(
      url,
      partUri,
      headers && Object.keys(headers).length > 0 ? { headers } : {}
    );
    const entry = { task, partUri };
    this.inFlight.set(url, entry);

    task
      .downloadAsync()
      .then(async (res) => {
        if (this.inFlight.get(url) !== entry) {
          await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
          return;
        }
        this.inFlight.delete(url);

        const status = res && typeof res.status === 'number' ? res.status : 200;
        const ct = String(res?.headers?.['content-type'] || res?.headers?.['Content-Type'] || '').toLowerCase();
        if (status < 200 || status >= 300 || ct.includes('text/html') || !res?.uri) {
          this.failedUntil.set(url, Date.now() + FAILED_URL_COOLDOWN_MS);
          await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
          return;
        }

        const info = await FileSystem.getInfoAsync(partUri).catch(() => ({ exists: false }));
        const size = info.exists && 'size' in info && typeof info.size === 'number' ? info.size : 0;
        if (!info.exists || size < MIN_VALID_BYTES) {
          this.failedUntil.set(url, Date.now() + FAILED_URL_COOLDOWN_MS);
          await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
          return;
        }

        await FileSystem.deleteAsync(finalUri, { idempotent: true }).catch(() => {});
        await FileSystem.moveAsync({ from: partUri, to: finalUri });

        const evicted = this.lru.put(url, finalUri, size);
        for (const cb of this.listeners) {
          try {
            cb(url, finalUri);
          } catch {
            // ignore subscriber error
          }
        }
        for (const victim of evicted) {
          if (victim.fileUri !== finalUri) {
            FileSystem.deleteAsync(victim.fileUri, { idempotent: true }).catch(() => {});
          }
        }
      })
      .catch(() => {
        if (this.inFlight.get(url) === entry) {
          this.inFlight.delete(url);
        }
        this.failedUntil.set(url, Date.now() + FAILED_URL_COOLDOWN_MS);
        FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => {});
      })
      .finally(() => {
        this.drainQueue();
      });
  }

  async clearAll(): Promise<void> {
    this.cancelPending();
    this.lru.clear();
    this.failedUntil.clear();
    if (!CACHE_DIR) return;
    await FileSystem.deleteAsync(CACHE_DIR, { idempotent: true }).catch(() => {});
    this.initialized = false;
    this.initPromise = null;
  }
}

export const rgPreloadCache = new RgPreloadCache();
