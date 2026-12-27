import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useTransfersState } from '../../contexts/TransfersContext';
import {
  AdminUserItem,
  AuthPolicy,
  ClientSessionInfo,
  DeviceSessionItem,
  HealthInfo,
  PlaybackAnalyticsData,
  StorageBreakdown,
  TransferItem,
  VideoItem,
  VpnStatus,
  WireguardStatus,
} from '../../types';

export function useAdminData() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [storage, setStorage] = useState<StorageBreakdown | null>(null);
  const [vpn, setVpn] = useState<VpnStatus | null>(null);
  const [wireguard, setWireguard] = useState<WireguardStatus | null>(null);
  const { transfers: sseTransfers, isLive: sseLive } = useTransfersState();
  const [fallbackTransfers, setFallbackTransfers] = useState<TransferItem[]>([]);
  const transfers = sseLive || sseTransfers.length > 0 ? sseTransfers : fallbackTransfers;
  const [media, setMedia] = useState<VideoItem[]>([]);
  const [mediaTotal, setMediaTotal] = useState(0);
  const [sessions, setSessions] = useState<ClientSessionInfo[]>([]);
  const [deviceSessions, setDeviceSessions] = useState<DeviceSessionItem[]>([]);
  const [analytics, setAnalytics] = useState<PlaybackAnalyticsData | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState<number>(7);
  const analyticsDaysRef = useRef<number>(7);
  analyticsDaysRef.current = analyticsDays;
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [authPolicy, setAuthPolicy] = useState<AuthPolicy>({ web_code_required: false });

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await api.getHealth());
    } catch {
      setHealth(null);
    } finally {
      setHealthLoaded(true);
    }
  }, []);

  const loadStorage = useCallback(async () => {
    try {
      setStorage(await api.getStorageBreakdown());
    } catch {}
  }, []);

  const loadVpn = useCallback(async (force = false) => {
    try {
      setVpn(await api.getVpnStatus(force));
    } catch {}
  }, []);

  const loadWireguard = useCallback(async () => {
    try {
      setWireguard(await api.getWireguardStatus());
    } catch {}
  }, []);

  const loadTransfers = useCallback(async () => {
    try {
      const list = await api.getActiveTransfers(true);
      setFallbackTransfers(list.filter((t) => t.source !== 'SUBTITLE_AI'));
    } catch {}
  }, []);

  const loadMedia = useCallback(async () => {
    try {
      const first = await api.listMedia({ page: 1, limit: 200, include_hidden: true });
      const all = [...(first.items || [])];
      const total = Number(first.total ?? all.length);
      const totalPages = Math.min(10, Math.ceil(total / 200));
      for (let pg = 2; pg <= totalPages; pg += 1) {
        const next = await api.listMedia({ page: pg, limit: 200, include_hidden: true });
        if (next.items?.length) all.push(...next.items);
      }
      setMedia(all);
      setMediaTotal(total);
    } catch {}
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api.getClientSessions());
    } catch {}
  }, []);

  const loadAnalytics = useCallback(async (daysOverride?: number) => {
    try {
      const targetDays = typeof daysOverride === 'number' ? daysOverride : analyticsDaysRef.current;
      setAnalytics(await api.getAdminAnalytics(targetDays));
    } catch {}
  }, []);

  useEffect(() => {
    loadAnalytics(analyticsDays);
  }, [analyticsDays, loadAnalytics]);

  const loadDeviceSessions = useCallback(async () => {
    try {
      setDeviceSessions(await api.getAdminDeviceSessions());
    } catch {}
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const res = await api.adminListUsers();
      setUsers(res.users || []);
      if (res.policy) setAuthPolicy(res.policy);
    } catch {}
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      loadHealth(),
      loadStorage(),
      loadVpn(true),
      loadWireguard(),
      loadTransfers(),
      loadMedia(),
      loadSessions(),
      loadAnalytics(),
      loadDeviceSessions(),
      loadUsers(),
    ]);
  }, [
    loadHealth,
    loadStorage,
    loadVpn,
    loadWireguard,
    loadTransfers,
    loadMedia,
    loadSessions,
    loadAnalytics,
    loadDeviceSessions,
    loadUsers,
  ]);

  useEffect(() => {
    loadHealth();
    loadStorage();
    loadVpn(false);
    loadWireguard();
    loadTransfers();
    loadMedia();
    loadSessions();
    loadAnalytics();
    loadDeviceSessions();
    loadUsers();

    const runIfVisible = (fn: () => void) => {
      if (!document.hidden) fn();
    };
    const hTimer = window.setInterval(() => runIfVisible(loadHealth), 5000);
    const vTimer = window.setInterval(() => runIfVisible(() => loadVpn(false)), 10000);
    const aTimer = window.setInterval(() => runIfVisible(loadAnalytics), 8000);
    const onVisibility = () => {
      if (!document.hidden) {
        loadHealth();
        loadVpn(false);
        loadTransfers();
        loadAnalytics();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(hTimer);
      window.clearInterval(vTimer);
      window.clearInterval(aTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    loadHealth,
    loadStorage,
    loadVpn,
    loadWireguard,
    loadTransfers,
    loadMedia,
    loadSessions,
    loadAnalytics,
    loadDeviceSessions,
    loadUsers,
  ]);

  return {
    health,
    healthLoaded,
    storage,
    vpn,
    wireguard,
    transfers,
    media,
    mediaTotal,
    sessions,
    deviceSessions,
    analytics,
    analyticsDays,
    setAnalyticsDays,
    users,
    authPolicy,
    setAuthPolicy,
    loadStorage,
    loadVpn,
    loadWireguard,
    loadTransfers,
    loadMedia,
    loadSessions,
    loadAnalytics,
    loadDeviceSessions,
    loadUsers,
    refreshAll,
  };
}
