import {
  parseRgGifList,
  parseRgNiches,
  parseRgTagSuggestions,
  parseRgTrendingTags,
  resolveRgSearchInput,
  RG_MOBILE_UA,
  RG_TRANS_QUICK_TAGS,
  RgGifItem,
  RgNicheItem,
  RgTagItem,
} from '../utils/redgifsParser';

const RG_API_BASE = 'https://api.redgifs.com/v2';
const TOKEN_TTL_MS = 18 * 60 * 60 * 1000;
const TAGS_TTL_MS = 10 * 60 * 1000;
const FEED_CACHE_TTL_MS = 60 * 1000;
const SUGGEST_CACHE_TTL_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_FEED_CACHE_ENTRIES = 24;
const MAX_SUGGEST_CACHE_ENTRIES = 32;

export type RgSortOrder = 'trending' | 'top28' | 'latest';

export interface RgFeedResult {
  items: RgGifItem[];
  page: number;
  pages: number;
  total: number;
  relatedTags: string[];
}

let cachedAuth: { token: string; expiresAt: number } | null = null;
let inflightTokenPromise: Promise<string> | null = null;
let inflightReplacedToken: string | undefined;
let cachedTags: { items: RgTagItem[]; expiresAt: number } | null = null;

const feedCache = new Map<string, { data: RgFeedResult; expiresAt: number }>();
const inflightFeedRequests = new Map<string, Promise<RgFeedResult>>();
const suggestCache = new Map<string, { data: { tags: string[]; niches: RgNicheItem[] }; expiresAt: number }>();

function buildApiHeaders(token?: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'User-Agent': RG_MOBILE_UA,
    Referer: 'https://www.redgifs.com/',
    Origin: 'https://www.redgifs.com',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function putBounded<T>(map: Map<string, T>, key: string, value: T, maxEntries: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    const abortErr = new Error('Request cancelled');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    return await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (externalSignal?.aborted) {
      const abortErr = new Error('Request cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('RedGIFs request timed out');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function getTemporaryToken(forceRefresh = false, rejectedToken?: string): Promise<string> {
  if (!forceRefresh && cachedAuth && Date.now() < cachedAuth.expiresAt) {
    return cachedAuth.token;
  }
  if (
    forceRefresh &&
    rejectedToken &&
    cachedAuth &&
    cachedAuth.token !== rejectedToken &&
    Date.now() < cachedAuth.expiresAt
  ) {
    return cachedAuth.token;
  }
  if (inflightTokenPromise) {
    if (!forceRefresh || (rejectedToken && inflightReplacedToken === rejectedToken)) {
      return inflightTokenPromise;
    }
  }

  const run = async () => {
    const resp = await fetchWithTimeout(`${RG_API_BASE}/auth/temporary`, buildApiHeaders());
    if (!resp.ok) {
      throw new Error(`RedGIFs auth failed (HTTP ${resp.status})`);
    }
    const data = (await resp.json()) as { token?: string };
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    if (!token) {
      throw new Error('RedGIFs auth returned empty token');
    }
    cachedAuth = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return token;
  };

  inflightReplacedToken = rejectedToken;
  inflightTokenPromise = run().finally(() => {
    inflightTokenPromise = null;
    inflightReplacedToken = undefined;
  });
  return inflightTokenPromise;
}

async function rgRequestJson(pathWithQuery: string, signal?: AbortSignal): Promise<unknown> {
  let token = await getTemporaryToken(false);
  let resp = await fetchWithTimeout(`${RG_API_BASE}${pathWithQuery}`, buildApiHeaders(token), signal);

  if (resp.status === 401 || resp.status === 403) {
    if (cachedAuth?.token === token) cachedAuth = null;
    token = await getTemporaryToken(true, token);
    resp = await fetchWithTimeout(`${RG_API_BASE}${pathWithQuery}`, buildApiHeaders(token), signal);
  }

  if (!resp.ok) {
    throw new Error(`RedGIFs HTTP ${resp.status}`);
  }
  return resp.json();
}

export function clearRgFeedCache(): void {
  feedCache.clear();
  suggestCache.clear();
}

/** Returns cached feed synchronously when still fresh (0ms tab switch). */
export function peekCachedRgFeed(cacheKey: string): RgFeedResult | null {
  const hit = feedCache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    feedCache.delete(cacheKey);
    return null;
  }
  // Touch LRU order
  feedCache.delete(cacheKey);
  feedCache.set(cacheKey, hit);
  return hit.data;
}

export async function fetchRgFeed(
  params: {
    order?: RgSortOrder;
    searchText?: string;
    tags?: string[];
    nicheId?: string;
    creator?: string;
    transFocus?: boolean;
    isGlobal?: boolean;
    page?: number;
    count?: number;
    bypassCache?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<RgFeedResult> {
  const page = Math.max(1, Math.floor(params.page || 1));
  const count = Math.min(80, Math.max(10, Math.floor(params.count || 30)));
  const order: RgSortOrder = params.order || 'trending';
  const transFocus = params.transFocus ?? true;
  const cleanSearch = (params.searchText || '').trim();

  let cleanCreator = (params.creator || '').trim();
  let cleanNicheId = (params.nicheId || '').trim();
  let effectiveTags = (params.tags || []).map((t) => t.trim()).filter(Boolean);
  let effectiveQuery = '';

  if (cleanSearch && !cleanCreator && !cleanNicheId && effectiveTags.length === 0) {
    const resolved = resolveRgSearchInput(cleanSearch, transFocus);
    cleanCreator = (resolved.creator || '').trim();
    cleanNicheId = (resolved.nicheId || '').trim();
    effectiveTags = (resolved.tags || []).map((t) => t.trim()).filter(Boolean);
    effectiveQuery = (resolved.query || '').trim();
  }

  let endpointPath = '';
  if (cleanCreator) {
    const creatorOrder = order === 'trending' ? 'new' : order;
    const qs = new URLSearchParams({
      order: creatorOrder,
      count: String(count),
      page: String(page),
    });
    endpointPath = `/users/${encodeURIComponent(cleanCreator.toLowerCase())}/search?${qs.toString()}`;
  } else if (cleanNicheId) {
    const nicheOrder = order === 'trending' ? 'best' : order === 'top28' ? 'top' : 'latest';
    const qs = new URLSearchParams({
      order: nicheOrder,
      count: String(count),
      page: String(page),
    });
    endpointPath = `/niches/${encodeURIComponent(cleanNicheId)}/gifs?${qs.toString()}`;
  } else {
    if (transFocus && !params.isGlobal && effectiveTags.length === 0 && !effectiveQuery) {
      effectiveTags = ['Trans'];
    }
    const qs = new URLSearchParams({
      order,
      count: String(count),
      page: String(page),
    });
    if (effectiveTags.length > 0) qs.set('tags', effectiveTags.join(','));
    if (effectiveQuery) qs.set('query', effectiveQuery);
    endpointPath = `/gifs/search?${qs.toString()}`;
  }

  if (!params.bypassCache) {
    const cached = peekCachedRgFeed(endpointPath);
    if (cached) return cached;
    const existingInflight = inflightFeedRequests.get(endpointPath);
    if (existingInflight && !params.signal) return existingInflight;
  }

  const run = async (): Promise<RgFeedResult> => {
    const raw = await rgRequestJson(endpointPath, params.signal);
    const parsed = parseRgGifList(raw);
    putBounded(feedCache, endpointPath, { data: parsed, expiresAt: Date.now() + FEED_CACHE_TTL_MS }, MAX_FEED_CACHE_ENTRIES);
    return parsed;
  };

  if (params.signal) {
    return run();
  }

  const promise = run().finally(() => {
    if (inflightFeedRequests.get(endpointPath) === promise) {
      inflightFeedRequests.delete(endpointPath);
    }
  });
  inflightFeedRequests.set(endpointPath, promise);
  return promise;
}

export async function fetchRgSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<{ tags: string[]; niches: RgNicheItem[] }> {
  const clean = (query || '').trim();
  if (clean.length < 2) {
    return { tags: [], niches: [] };
  }
  const cacheKey = clean.toLowerCase();
  const cached = suggestCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const qEnc = encodeURIComponent(clean);
  const [tagsRes, nichesRes] = await Promise.allSettled([
    rgRequestJson(`/tags/suggest?query=${qEnc}`, signal),
    rgRequestJson(`/niches/search?query=${qEnc}&count=8`, signal),
  ]);

  const tags = tagsRes.status === 'fulfilled' ? parseRgTagSuggestions(tagsRes.value) : [];
  const niches = nichesRes.status === 'fulfilled' ? parseRgNiches(nichesRes.value) : [];
  const result = { tags, niches };

  if (!signal?.aborted && (tags.length > 0 || niches.length > 0)) {
    putBounded(
      suggestCache,
      cacheKey,
      { data: result, expiresAt: Date.now() + SUGGEST_CACHE_TTL_MS },
      MAX_SUGGEST_CACHE_ENTRIES
    );
  }
  return result;
}

export async function fetchRgTrendingTags(transFocus = true): Promise<RgTagItem[]> {
  if (transFocus) {
    return RG_TRANS_QUICK_TAGS;
  }
  if (cachedTags && Date.now() < cachedTags.expiresAt) {
    return cachedTags.items;
  }
  try {
    const raw = await rgRequestJson('/tags/trending');
    const items = parseRgTrendingTags(raw);
    if (items.length > 0) {
      cachedTags = { items, expiresAt: Date.now() + TAGS_TTL_MS };
    }
    return items;
  } catch {
    return cachedTags?.items || [];
  }
}

export async function fetchRgGifById(gifId: string, signal?: AbortSignal): Promise<RgGifItem | null> {
  const clean = (gifId || '').trim();
  if (!clean) return null;
  try {
    const raw = (await rgRequestJson(`/gifs/${encodeURIComponent(clean)}`, signal)) as { gif?: unknown };
    if (!raw || !raw.gif) return null;
    const parsed = parseRgGifList({ gifs: [raw.gif] });
    return parsed.items[0] || null;
  } catch {
    return null;
  }
}
