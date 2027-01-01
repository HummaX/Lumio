const TOKEN_KEY = 'dc_access_token';
const CLIENT_ID_KEY = 'dc_client_id';
let _refreshInFlight: Promise<boolean> | null = null;
let _memClientId: string | null = null;

// Purge any legacy JS-readable JWT from localStorage; web sessions authenticate strictly via HttpOnly cookies.
try {
  if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
} catch {
  // ignore
}

export function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function setAuthToken(_token: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function getClientId(): string {
  let cid: string | null = _memClientId;
  if (!cid) {
    try {
      if (typeof localStorage !== 'undefined') cid = localStorage.getItem(CLIENT_ID_KEY);
    } catch {
      cid = null;
    }
  }
  if (!cid || !/^[A-Za-z0-9_-]{8,64}$/.test(cid)) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      cid = crypto.randomUUID();
    } else {
      cid = 'dc-' + Math.random().toString(16).slice(2, 10) + Date.now().toString(16);
    }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(CLIENT_ID_KEY, cid);
    } catch {
      // restricted storage context; keep in-memory fallback
    }
  }
  _memClientId = cid;
  return cid;
}

export async function trySilentRefresh(): Promise<boolean> {
  if (_refreshInFlight) return _refreshInFlight;
  _refreshInFlight = (async () => {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Client-Id': getClientId(),
      };
      const csrf = readCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const resp = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
      if (!resp.ok) return false;
      return true;
    } catch {
      return false;
    } finally {
      _refreshInFlight = null;
    }
  })();
  return _refreshInFlight;
}

export async function request<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  headers.set('X-Client-Id', getClientId());

  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('csrf_token');
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf);
    }
  }

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers,
  });

  if (
    response.status === 401 &&
    !_retried &&
    !path.includes('/api/auth/token') &&
    !path.includes('/api/auth/register') &&
    !path.includes('/api/auth/refresh') &&
    !path.includes('/api/auth/web-code/')
  ) {
    const refreshed = await trySilentRefresh();
    if (refreshed) {
      return request<T>(path, options, true);
    }
    setAuthToken(null);
    window.dispatchEvent(new CustomEvent('dc-unauthorized'));
  }

  if (!response.ok) {
    let errorDetail = response.statusText || 'Request failed';
    try {
      const errJson = await response.json();
      if (errJson && typeof errJson.detail === 'string') {
        errorDetail = errJson.detail;
      } else if (errJson && Array.isArray(errJson.detail)) {
        const msgs = errJson.detail
          .map((d: unknown) =>
            typeof d === 'string'
              ? d
              : d && typeof d === 'object' && 'msg' in d
              ? String((d as { msg: unknown }).msg)
              : ''
          )
          .filter(Boolean);
        if (msgs.length > 0) errorDetail = msgs.join('; ');
      } else if (errJson && typeof errJson.message === 'string') {
        errorDetail = errJson.message;
      }
    } catch {
      // non-json error response
    }
    const err = new Error(errorDetail) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  if (response.status === 204) {
    return {} as T;
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}
