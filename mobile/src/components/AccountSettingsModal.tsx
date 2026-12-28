import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LumioModal } from './ui/LumioModal';
import { UserAvatar } from './ui/UserAvatar';
import { useAndroidSafeInsets } from '../utils/safeArea';
import {
  ArrowDownToLine,
  ChevronRight,
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  LogOut,
  RefreshCw,
  Shuffle,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { APP_BUILD_DATE, APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';
import { DeviceSessionItem, UserSession, UserStorageQuota, WebLoginCodeInfo } from '../types';
import { api } from '../services/api';
import { AppStorageUsage, clearAppCache, getAppStorageUsage } from '../services/appStorage';
import { checkServerHealth, getServerUrl } from '../services/serverConfig';
import { AppUpdateStatus, checkForAppUpdate } from '../services/updateChecker';
import { formatBytes } from '../utils/format';

interface AccountSettingsModalProps {
  visible: boolean;
  user: UserSession | null;
  initialUpdateInfo?: AppUpdateStatus | null;
  onAvatarUpdated?: (avatar: string) => void;
  onUpdateFound?: (status: AppUpdateStatus) => void;
  onTriggerUpdate?: () => void;
  onClose: () => void;
  onLogout: () => void;
  onNotify?: (msg: string) => void;
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  visible,
  user,
  initialUpdateInfo = null,
  onAvatarUpdated,
  onUpdateFound,
  onTriggerUpdate,
  onClose,
  onLogout,
  onNotify,
}) => {
  const insets = useAndroidSafeInsets();
  const [browserLoginOpen, setBrowserLoginOpen] = useState(false);
  const [info, setInfo] = useState<WebLoginCodeInfo | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverCommit, setServerCommit] = useState<string | null>(null);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateStatus | null>(initialUpdateInfo);
  const [storageUsage, setStorageUsage] = useState<AppStorageUsage | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [quota, setQuota] = useState<UserStorageQuota | null>(null);
  const [shufflingAvatar, setShufflingAvatar] = useState(false);

  useEffect(() => {
    if (initialUpdateInfo) setUpdateInfo(initialUpdateInfo);
  }, [initialUpdateInfo]);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      setDevices(await api.getDeviceSessions());
    } catch {
      setDevices([]);
    } finally {
      setDevicesLoading(false);
    }
  }, []);

  const runUpdateCheck = useCallback(async () => {
    setUpdateChecking(true);
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
      if (res.updateAvailable) {
        onUpdateFound?.(res);
      }
    } catch {
      // Keep prior updateInfo on transient network failure
    } finally {
      setUpdateChecking(false);
    }
  }, [onUpdateFound]);

  const fetchCode = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.generateWebCode();
      setInfo(res);
      setSecondsLeft(Math.max(1, Number(res.expires_in || 180)));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate code');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setBrowserLoginOpen(false);
      setDevicesOpen(false);
      setInfo(null);
      setSecondsLeft(0);
      setErrorMsg(null);
      return;
    }
    let alive = true;
    const base = getServerUrl();
    setServerOnline(null);
    checkServerHealth(base)
      .then((res) => {
        if (!alive) return;
        setServerOnline(res.ok);
        if (res.health?.build?.git_commit) setServerCommit(res.health.build.git_commit);
      })
      .catch(() => {
        if (alive) setServerOnline(false);
      });
    getAppStorageUsage()
      .then((u) => {
        if (alive) setStorageUsage(u);
      })
      .catch(() => {});
    api
      .getMyQuota()
      .then((q) => {
        if (alive) setQuota(q);
      })
      .catch(() => {});
    runUpdateCheck();
    return () => {
      alive = false;
    };
  }, [visible, runUpdateCheck]);

  const timerRunning = visible && browserLoginOpen && Boolean(info?.code);
  useEffect(() => {
    if (!timerRunning) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [timerRunning]);

  const handleToggleBrowserLogin = () => {
    if (browserLoginOpen) {
      setBrowserLoginOpen(false);
      return;
    }
    setBrowserLoginOpen(true);
    if (!info || secondsLeft <= 0) {
      fetchCode();
    }
  };

  const handleShuffleAvatar = async () => {
    if (shufflingAvatar) return;
    setShufflingAvatar(true);
    try {
      const res = await api.updateMyAvatar();
      if (res.avatar) {
        onAvatarUpdated?.(res.avatar);
        onNotify?.('Avatar updated');
      }
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Could not update avatar');
    } finally {
      setShufflingAvatar(false);
    }
  };

  const handleClearCache = () => {
    Alert.alert(
      'Clear App Cache',
      'Removes temporary thumbnails and cached data. Your offline downloaded videos stay safe.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cache',
          onPress: async () => {
            setClearingCache(true);
            try {
              await clearAppCache();
              setStorageUsage(await getAppStorageUsage());
              onNotify?.('App cache cleared');
            } catch (err: unknown) {
              onNotify?.(err instanceof Error ? err.message : 'Could not clear app cache');
            } finally {
              setClearingCache(false);
            }
          },
        },
      ]
    );
  };

  const codeDigits = (info?.code || '------').padEnd(6, '-').slice(0, 6).split('');
  const pct = info?.expires_in ? Math.min(100, Math.max(0, (secondsLeft / info.expires_in) * 100)) : 0;
  const serverUrl = getServerUrl();
  const cleanServerHost = serverUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const offlineBytes = storageUsage?.downloadsBytes ?? 0;
  const cacheBytes = storageUsage?.cacheBytes ?? 0;
  const totalAppBytes = offlineBytes + cacheBytes;
  const offlineBarPct = totalAppBytes > 0 ? Math.max(4, Math.round((offlineBytes / totalAppBytes) * 100)) : 0;
  const cacheBarPct = totalAppBytes > 0 ? Math.max(0, 100 - offlineBarPct) : 0;
  const quotaPct =
    quota && quota.quota_bytes > 0
      ? Math.min(100, Math.round((quota.total_bytes / quota.quota_bytes) * 100))
      : 0;
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';

  return (
    <LumioModal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <View style={styles.headerIconBadge}>
                <Sparkles size={15} color="#a78bfa" />
              </View>
              <Text style={styles.headerTitle}>Settings</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close settings">
              <X size={18} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* 1. Profile Hero Card */}
            {user && (
              <View style={styles.profileCard}>
                <UserAvatar avatar={user.avatar} seed={user.username} size={58} radius={18} />
                <View style={styles.profileMeta}>
                  <View style={styles.profileNameRow}>
                    <Text numberOfLines={1} style={styles.profileName}>
                      {user.display_name || user.username}
                    </Text>
                    <View style={[styles.roleBadge, isAdmin ? styles.roleBadgeAdmin : styles.roleBadgeMember]}>
                      <Text style={[styles.roleBadgeText, isAdmin ? styles.roleTextAdmin : styles.roleTextMember]}>
                        {isAdmin ? 'Admin' : 'Member'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.profileSubRow}>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            serverOnline === true ? '#34d399' : serverOnline === false ? '#f87171' : '#f59e0b',
                        },
                      ]}
                    />
                    <Text numberOfLines={1} style={styles.profileSub}>
                      @{user.username} · {cleanServerHost}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={handleShuffleAvatar}
                    disabled={shufflingAvatar}
                    activeOpacity={0.8}
                    style={styles.shuffleBtn}
                  >
                    {shufflingAvatar ? (
                      <ActivityIndicator size="small" color="#38bdf8" />
                    ) : (
                      <Shuffle size={12} color="#38bdf8" />
                    )}
                    <Text style={styles.shuffleBtnText}>Shuffle Avatar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* 2. Server Quota & Shared Cache */}
            {quota && (
              <>
                <Text style={styles.sectionLabel}>MY STORAGE QUOTA</Text>
                <View style={styles.groupCard}>
                  <View style={styles.quotaHeader}>
                    <View style={styles.rowLeft}>
                      <View style={[styles.rowIcon, { backgroundColor: 'rgba(56,189,248,0.14)', borderColor: 'rgba(56,189,248,0.32)' }]}>
                        <HardDrive size={16} color="#38bdf8" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>
                          {formatBytes(quota.total_bytes)} / {formatBytes(quota.quota_bytes)}
                        </Text>
                        <Text style={styles.rowSub}>
                          {quota.video_count} {quota.video_count === 1 ? 'title' : 'titles'} counted toward quota
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.quotaPctText}>{quotaPct}%</Text>
                  </View>

                  <View style={styles.quotaTrack}>
                    <View
                      style={[
                        styles.quotaFill,
                        {
                          width: `${Math.max(quota.total_bytes > 0 ? 3 : 0, quotaPct)}%`,
                          backgroundColor:
                            quotaPct >= 90 ? '#f87171' : quotaPct >= 75 ? '#f59e0b' : '#38bdf8',
                        },
                      ]}
                    />
                  </View>

                  <View style={styles.sharedCacheBanner}>
                    <Text style={styles.sharedCacheText}>
                      ⚡ Shared Cache: {quota.cached_count} {quota.cached_count === 1 ? 'title' : 'titles'}
                      {quota.cached_bytes > 0 ? ` (${formatBytes(quota.cached_bytes)})` : ''} · 0 quota used
                    </Text>
                  </View>
                </View>
              </>
            )}

            {/* 3. Phone Offline Storage & App Cache */}
            <Text style={styles.sectionLabel}>ON THIS PHONE</Text>
            <View style={styles.groupCard}>
              <View style={styles.storageTopRow}>
                <View style={styles.rowLeft}>
                  <View style={[styles.rowIcon, { backgroundColor: 'rgba(245,158,11,0.14)', borderColor: 'rgba(245,158,11,0.3)' }]}>
                    <Smartphone size={16} color="#fbbf24" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {storageUsage ? formatBytes(storageUsage.totalBytes) : 'Calculating...'}
                    </Text>
                    <Text style={styles.rowSub}>
                      {storageUsage && (storageUsage.deviceFreeBytes ?? 0) > 0
                        ? `${formatBytes(storageUsage.deviceFreeBytes ?? 0)} free on device`
                        : 'Offline videos & app cache'}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={handleClearCache}
                  disabled={clearingCache || cacheBytes <= 0}
                  style={[styles.clearCacheBtn, (clearingCache || cacheBytes <= 0) && { opacity: 0.45 }]}
                >
                  {clearingCache ? (
                    <ActivityIndicator size="small" color="#fca5a5" />
                  ) : (
                    <Trash2 size={13} color="#fca5a5" />
                  )}
                  <Text style={styles.clearCacheText}>{cacheBytes > 0 ? 'Clear Cache' : 'Clean'}</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.storageBarTrack}>
                {offlineBarPct > 0 && (
                  <View style={[styles.storageBarSeg, { width: `${offlineBarPct}%`, backgroundColor: '#38bdf8' }]} />
                )}
                {cacheBarPct > 0 && (
                  <View style={[styles.storageBarSeg, { width: `${cacheBarPct}%`, backgroundColor: '#f59e0b' }]} />
                )}
              </View>

              <View style={styles.storageLegend}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: '#38bdf8' }]} />
                  <Text style={styles.legendText}>Offline Videos · {formatBytes(offlineBytes)}</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: '#f59e0b' }]} />
                  <Text style={styles.legendText}>App Cache · {formatBytes(cacheBytes)}</Text>
                </View>
              </View>
            </View>

            {/* 4. Devices & Computer Login */}
            <Text style={styles.sectionLabel}>DEVICES &amp; WEB LOGIN</Text>
            <View style={styles.groupCard}>
              <TouchableOpacity style={styles.row} activeOpacity={0.78} onPress={handleToggleBrowserLogin}>
                <View style={styles.rowLeft}>
                  <View style={[styles.rowIcon, { backgroundColor: 'rgba(56,189,248,0.14)', borderColor: 'rgba(56,189,248,0.3)' }]}>
                    <KeyRound size={16} color="#38bdf8" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>Login on Computer</Text>
                    <Text style={styles.rowSub}>Generate a 6-digit browser unlock code</Text>
                  </View>
                </View>
                <ChevronRight
                  size={17}
                  color="#71717a"
                  style={browserLoginOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
                />
              </TouchableOpacity>

              {browserLoginOpen && (
                <View style={styles.expandPanel}>
                  <Text style={styles.expandHint}>
                    Enter this code on the Lumio web login screen to sign in instantly.
                  </Text>
                  {loading && !info ? (
                    <View style={styles.loaderBox}>
                      <ActivityIndicator size="small" color="#38bdf8" />
                      <Text style={styles.loaderText}>Generating code...</Text>
                    </View>
                  ) : errorMsg ? (
                    <Text style={styles.errorText}>{errorMsg}</Text>
                  ) : (
                    <>
                      <View style={styles.digitsRow}>
                        {codeDigits.map((d, i) => (
                          <View key={i} style={[styles.digitBox, secondsLeft === 0 && styles.digitBoxExpired]}>
                            <Text style={styles.digitText}>{d}</Text>
                          </View>
                        ))}
                      </View>
                      <View style={styles.timerBarTrack}>
                        <View style={[styles.timerBarFill, { width: `${pct}%` }]} />
                      </View>
                      <Text style={styles.timerLabel}>
                        {secondsLeft > 0 ? `Expires in ${secondsLeft}s · Single-use` : 'Code expired — tap New Code'}
                      </Text>
                    </>
                  )}
                  <TouchableOpacity
                    onPress={fetchCode}
                    disabled={loading}
                    style={[styles.primaryBtn, loading && { opacity: 0.65 }]}
                  >
                    <RefreshCw size={14} color="#090a0c" />
                    <Text style={styles.primaryBtnText}>{loading ? 'Generating...' : 'New Code'}</Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.row}
                activeOpacity={0.78}
                onPress={() => {
                  const next = !devicesOpen;
                  setDevicesOpen(next);
                  if (next) loadDevices();
                }}
              >
                <View style={styles.rowLeft}>
                  <View style={[styles.rowIcon, { backgroundColor: 'rgba(139,92,246,0.16)', borderColor: 'rgba(139,92,246,0.34)' }]}>
                    <Globe size={16} color="#c4b5fd" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>Active Devices</Text>
                    <Text style={styles.rowSub}>View and sign out signed-in sessions</Text>
                  </View>
                </View>
                <ChevronRight
                  size={17}
                  color="#71717a"
                  style={devicesOpen ? { transform: [{ rotate: '90deg' }] } : undefined}
                />
              </TouchableOpacity>

              {devicesOpen && (
                <View style={styles.expandPanel}>
                  {devicesLoading ? (
                    <ActivityIndicator size="small" color="#38bdf8" />
                  ) : devices.length === 0 ? (
                    <Text style={styles.expandHint}>Only this active device.</Text>
                  ) : (
                    <>
                      {devices.map((d) => (
                        <View key={d.session_id} style={styles.deviceRow}>
                          <View style={{ flex: 1 }}>
                            <Text numberOfLines={1} style={styles.deviceTitle}>
                              {d.device_label}
                              {d.is_current ? ' (This device)' : ''}
                            </Text>
                            <Text numberOfLines={1} style={styles.deviceSub}>
                              {d.ip || 'Active session'} · {d.platform}
                            </Text>
                          </View>
                          <TouchableOpacity
                            onPress={async () => {
                              await api.revokeDeviceSession(d.session_id).catch(() => {});
                              if (d.is_current) {
                                onClose();
                                onLogout();
                                return;
                              }
                              loadDevices();
                            }}
                            style={styles.revokeBtn}
                          >
                            <Text style={styles.revokeBtnText}>Sign Out</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      {devices.length > 1 && (
                        <TouchableOpacity
                          onPress={async () => {
                            await api.revokeOtherDeviceSessions().catch(() => {});
                            loadDevices();
                          }}
                          style={styles.revokeAllBtn}
                        >
                          <Text style={styles.revokeAllBtnText}>Sign Out All Other Devices</Text>
                        </TouchableOpacity>
                      )}
                    </>
                  )}
                </View>
              )}
            </View>

            {/* 5. App & Updates */}
            <Text style={styles.sectionLabel}>APP &amp; UPDATES</Text>
            <View style={styles.groupCard}>
              <View style={styles.row}>
                <View style={styles.rowLeft}>
                  <View style={styles.rowIcon}>
                    <GitBranch size={16} color="#94a3b8" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      Lumio v{APP_VERSION} · {APP_GIT_COMMIT}
                    </Text>
                    <Text style={styles.rowSub}>
                      Built {APP_BUILD_DATE}
                      {serverCommit ? ` · Cloud ${serverCommit}` : ''}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowLeft}>
                  <View
                    style={[
                      styles.rowIcon,
                      updateInfo?.updateAvailable && {
                        backgroundColor: 'rgba(56,189,248,0.18)',
                        borderColor: 'rgba(56,189,248,0.42)',
                      },
                    ]}
                  >
                    <ArrowDownToLine size={16} color={updateInfo?.updateAvailable ? '#38bdf8' : '#a1a1aa'} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {updateChecking
                        ? 'Checking for updates...'
                        : updateInfo?.updateAvailable
                        ? `Update Available (${updateInfo.latestLabel || 'New'})`
                        : 'App is up to date'}
                    </Text>
                    <Text style={styles.rowSub}>
                      {updateInfo?.updateAvailable ? 'Tap Install to download the latest APK' : 'Running latest release'}
                    </Text>
                  </View>
                </View>
                {updateInfo?.updateAvailable ? (
                  <TouchableOpacity
                    onPress={() => {
                      if (onTriggerUpdate) onTriggerUpdate();
                      else if (updateInfo.downloadUrl) Linking.openURL(updateInfo.downloadUrl).catch(() => {});
                    }}
                    style={styles.updatePillBtn}
                  >
                    <Text style={styles.updatePillBtnText}>Install</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={runUpdateCheck}
                    disabled={updateChecking}
                    style={styles.checkBtn}
                  >
                    {updateChecking ? (
                      <ActivityIndicator size="small" color="#e5e7eb" />
                    ) : (
                      <Text style={styles.checkBtnText}>Check</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Sign Out */}
            <TouchableOpacity onPress={onLogout} activeOpacity={0.85} style={styles.logoutBtn}>
              <LogOut size={16} color="#fca5a5" />
              <Text style={styles.logoutBtnText}>Sign Out</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </LumioModal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,4,10,0.82)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#0e1015',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    maxHeight: '90%',
    paddingTop: 10,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignSelf: 'center',
    marginBottom: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { maxHeight: '100%' },
  scrollContent: { padding: 16, gap: 12 },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 15,
    borderRadius: 22,
    backgroundColor: 'rgba(139,92,246,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.24)',
  },
  profileMeta: { flex: 1, gap: 5 },
  profileNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  profileName: { color: '#f8fafc', fontSize: 16, fontWeight: '800', flexShrink: 1 },
  roleBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, borderWidth: 1 },
  roleBadgeAdmin: { backgroundColor: 'rgba(139,92,246,0.2)', borderColor: 'rgba(192,132,252,0.42)' },
  roleBadgeMember: { backgroundColor: 'rgba(56,189,248,0.15)', borderColor: 'rgba(56,189,248,0.35)' },
  roleBadgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase' },
  roleTextAdmin: { color: '#e9d5ff' },
  roleTextMember: { color: '#7dd3fc' },
  profileSubRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  profileSub: { color: '#94a3b8', fontSize: 12, flex: 1 },
  shuffleBtn: {
    alignSelf: 'flex-start',
    marginTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  shuffleBtnText: { color: '#e2e8f0', fontSize: 11.5, fontWeight: '700' },
  sectionLabel: {
    color: '#71717a',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginTop: 4,
    marginLeft: 4,
  },
  groupCard: {
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.035)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  quotaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 10,
  },
  quotaPctText: { color: '#e2e8f0', fontSize: 13, fontWeight: '800' },
  quotaTrack: {
    height: 7,
    marginHorizontal: 14,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  quotaFill: { height: '100%', borderRadius: 4 },
  sharedCacheBanner: {
    margin: 12,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: 'rgba(16,185,129,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.28)',
  },
  sharedCacheText: { color: '#6ee7b7', fontSize: 11.5, fontWeight: '700' },
  storageTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 10,
  },
  clearCacheBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(244,63,94,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.3)',
  },
  clearCacheText: { color: '#fda4af', fontSize: 11, fontWeight: '700' },
  storageBarTrack: {
    height: 7,
    marginHorizontal: 14,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  storageBarSeg: { height: '100%' },
  storageLegend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: '#a1a1aa', fontSize: 11.5, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 10,
  },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { color: '#f4f4f5', fontSize: 13.5, fontWeight: '700' },
  rowSub: { color: '#71717a', fontSize: 11.5, marginTop: 1 },
  divider: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 60 },
  expandPanel: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 4,
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.2)',
  },
  expandHint: { color: '#a1a1aa', fontSize: 12, lineHeight: 17 },
  loaderBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  loaderText: { color: '#a1a1aa', fontSize: 12 },
  errorText: { color: '#fca5a5', fontSize: 12 },
  digitsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  digitBox: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitBoxExpired: { borderColor: 'rgba(248,113,113,0.4)', opacity: 0.55 },
  digitText: { color: '#f8fafc', fontSize: 20, fontWeight: '800' },
  timerBarTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  timerBarFill: { height: '100%', backgroundColor: '#38bdf8' },
  timerLabel: { color: '#94a3b8', fontSize: 11, textAlign: 'center' },
  primaryBtn: {
    height: 40,
    borderRadius: 12,
    backgroundColor: '#e5e7eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: { color: '#090a0c', fontSize: 13, fontWeight: '800' },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  deviceTitle: { color: '#f4f4f5', fontSize: 12.5, fontWeight: '700' },
  deviceSub: { color: '#71717a', fontSize: 11, marginTop: 1 },
  revokeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: 'rgba(244,63,94,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.32)',
  },
  revokeBtnText: { color: '#fda4af', fontSize: 11, fontWeight: '700' },
  revokeAllBtn: {
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
  },
  revokeAllBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  updatePillBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: '#38bdf8',
  },
  updatePillBtnText: { color: '#040b18', fontSize: 12, fontWeight: '800' },
  checkBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    minWidth: 60,
    alignItems: 'center',
  },
  checkBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  logoutBtn: {
    marginTop: 6,
    height: 46,
    borderRadius: 16,
    backgroundColor: 'rgba(244,63,94,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.3)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  logoutBtnText: { color: '#fda4af', fontSize: 14, fontWeight: '800' },
});
