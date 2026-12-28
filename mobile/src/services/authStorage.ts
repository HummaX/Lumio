import AsyncStorage from '@react-native-async-storage/async-storage';
import { UserSession } from '../types';

const AUTH_STORAGE_KEY = 'cc_mobile_auth_v1';
const DEVICE_ID_KEY = 'cc_mobile_device_id_v1';
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

interface StoredAuthPayload {
  token: string;
  refreshToken?: string | null;
  user: UserSession;
}

let _token: string | null = null;
let _refreshToken: string | null = null;
let _user: UserSession | null = null;
let _deviceId: string | null = null;

function generateDeviceId(): string {
  return `mob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getPersistentDeviceId(): string {
  if (_deviceId && DEVICE_ID_RE.test(_deviceId)) {
    return _deviceId;
  }
  _deviceId = generateDeviceId();
  AsyncStorage.setItem(DEVICE_ID_KEY, _deviceId).catch(() => {});
  return _deviceId;
}

export function getAuthToken(): string | null {
  return _token;
}

export function getRefreshToken(): string | null {
  return _refreshToken;
}

export async function loadAuthSession(): Promise<{ token: string | null; user: UserSession | null }> {
  let loadedUser: UserSession | null = null;
  try {
    const storedDevId = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (storedDevId && DEVICE_ID_RE.test(storedDevId)) {
      _deviceId = storedDevId;
    } else {
      _deviceId = generateDeviceId();
      await AsyncStorage.setItem(DEVICE_ID_KEY, _deviceId);
    }
  } catch {
    if (!_deviceId) _deviceId = generateDeviceId();
  }
  try {
    const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAuthPayload;
      if (parsed && typeof parsed.token === 'string' && parsed.token && parsed.user?.username) {
        _token = parsed.token;
        _refreshToken = typeof parsed.refreshToken === 'string' && parsed.refreshToken ? parsed.refreshToken : null;
        _user = parsed.user;
        loadedUser = parsed.user;
      }
    }
  } catch {
    // ignore storage read error
  }
  return { token: _token, user: loadedUser };
}

export async function saveAuthSession(
  token: string,
  user: UserSession,
  refreshToken?: string | null
): Promise<void> {
  _token = token;
  _user = user;
  if (refreshToken !== undefined) {
    _refreshToken = refreshToken || null;
  }
  try {
    await AsyncStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({ token, refreshToken: _refreshToken, user })
    );
  } catch {
    // ignore storage write error
  }
}

export async function updateAuthTokens(
  token: string,
  refreshToken?: string | null,
  userPatch?: UserSession
): Promise<void> {
  _token = token;
  if (refreshToken !== undefined) {
    _refreshToken = refreshToken || null;
  }
  if (userPatch) {
    _user = userPatch;
  }
  if (_user) {
    try {
      await AsyncStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({ token: _token, refreshToken: _refreshToken, user: _user })
      );
    } catch {
      // ignore storage write error
    }
  }
}

export async function clearAuthSession(): Promise<void> {
  _token = null;
  _refreshToken = null;
  _user = null;
  try {
    await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore storage remove error
  }
}
