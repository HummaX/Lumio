import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LumioModal } from './ui/LumioModal';
import { AlertTriangle, Bell, Captions, CheckCheck, CloudUpload, Download, Lock, Trash2, X } from 'lucide-react-native';
import { api } from '../services/api';
import { useAndroidSafeInsets } from '../utils/safeArea';
import { FONTS } from '../theme/typography';
import { MIDNIGHT } from '../theme/palette';

export interface ServerNotificationItem {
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

interface ServerNotificationsModalProps {
  visible: boolean;
  includeHidden: boolean;
  notificationsVersion: number;
  onClose: () => void;
  onUnreadChange?: (count: number) => void;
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

const NotificationCardRow: React.FC<{
  item: ServerNotificationItem;
  fadeOrderIndex: number;
  renderIcon: (kind: string) => React.ReactNode;
  onPress: () => void;
}> = React.memo(({ item, fadeOrderIndex, renderIcon, onPress }) => {
  const shouldFadeOut = fadeOrderIndex >= 0;
  const unreadGlow = useRef(new Animated.Value(shouldFadeOut || !item.read ? 1 : 0)).current;

  useEffect(() => {
    if (shouldFadeOut) {
      unreadGlow.setValue(1);
      const anim = Animated.timing(unreadGlow, {
        toValue: 0,
        duration: 760,
        delay: 360 + Math.min(fadeOrderIndex, 18) * 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      anim.start();
      return () => anim.stop();
    }
    unreadGlow.setValue(item.read ? 0 : 1);
  }, [shouldFadeOut, fadeOrderIndex, item.read, unreadGlow]);

  return (
    <TouchableOpacity activeOpacity={0.85} onPress={onPress} style={s.card}>
      {/* Animated unread wash + left accent bar that smoothly fades out one-by-one as seen */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          s.cardUnreadOverlay,
          { opacity: unreadGlow },
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[s.cardUnreadBar, { opacity: unreadGlow }]}
      />

      <View style={s.cardIcon}>{renderIcon(item.kind)}</View>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Animated.View
              style={[
                s.unreadDot,
                {
                  opacity: unreadGlow,
                  transform: [
                    {
                      scale: unreadGlow.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.3, 1],
                      }),
                    },
                  ],
                },
              ]}
            />
            <Text numberOfLines={1} style={s.cardTitle}>{item.title}</Text>
            {item.is_hidden && (
              <View style={s.vaultBadge}>
                <Lock size={9} color="#ddd6fe" />
                <Text style={s.vaultBadgeText}>VAULT</Text>
              </View>
            )}
          </View>
          <Text style={s.timeText}>{formatRelTime(item.created_at)}</Text>
        </View>
        <Text style={s.cardMsg}>{item.message}</Text>
      </View>
    </TouchableOpacity>
  );
});

export const ServerNotificationsModal: React.FC<ServerNotificationsModalProps> = ({
  visible,
  includeHidden,
  notificationsVersion,
  onClose,
  onUnreadChange,
}) => {
  const insets = useAndroidSafeInsets();
  const [items, setItems] = useState<ServerNotificationItem[]>([]);
  const [justSeenOrder, setJustSeenOrder] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(
    async (isRefresh = false, markSeen = true) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.getServerNotifications(includeHidden, 50);
        const list = res.notifications || [];
        const serverUnread = Number(res.unread_count || 0);
        if (markSeen && (serverUnread > 0 || list.some((x) => !x.read))) {
          const orderMap: Record<string, number> = {};
          let idx = 0;
          for (const x of list) {
            if (!x.read) {
              orderMap[x.id] = idx;
              idx += 1;
            }
          }
          setJustSeenOrder(orderMap);
          setItems(list.map((x) => ({ ...x, read: true })));
          onUnreadChange?.(0);
          api.markServerNotificationsRead(undefined, includeHidden).catch(() => {});
        } else {
          setJustSeenOrder({});
          setItems(list);
          onUnreadChange?.(serverUnread);
        }
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load notifications');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [includeHidden, onUnreadChange]
  );

  useEffect(() => {
    if (visible) {
      load(false, true);
    } else {
      setJustSeenOrder({});
    }
  }, [visible, notificationsVersion, load]);

  const handleMarkAllRead = async () => {
    try {
      await api.markServerNotificationsRead(undefined, includeHidden);
      setItems((prev) => prev.map((x) => ({ ...x, read: true })));
      onUnreadChange?.(0);
    } catch {}
  };

  const handleClear = () => {
    Alert.alert(
      'Clear Notifications?',
      'Remove all server activity notifications?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.clearServerNotifications(includeHidden);
              setItems([]);
              setJustSeenOrder({});
              onUnreadChange?.(0);
            } catch (err: unknown) {
              setErrorMsg(err instanceof Error ? err.message : 'Could not clear notifications');
            }
          },
        },
      ]
    );
  };

  const renderIcon = useCallback((kind: string) => {
    if (kind.includes('failed')) return <AlertTriangle size={15} color="#f87171" />;
    if (kind.includes('subtitle')) return <Captions size={15} color="#a78bfa" />;
    if (kind.includes('upload')) return <CloudUpload size={15} color="#38bdf8" />;
    return <Download size={15} color="#34d399" />;
  }, []);

  const unread = items.filter((x) => !x.read).length;

  return (
    <LumioModal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom + 14, 24), maxHeight: '82%' }]}>
          <View style={s.handle} />
          <View style={s.headerRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <View style={s.iconCircle}>
                <Bell size={15} color="#c4b5fd" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.eyebrow}>SERVER ACTIVITY</Text>
                <Text style={s.title}>Notifications</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {unread > 0 && (
                <TouchableOpacity onPress={handleMarkAllRead} style={s.actionBtn} accessibilityLabel="Mark all read">
                  <CheckCheck size={15} color="#a78bfa" />
                </TouchableOpacity>
              )}
              {items.length > 0 && (
                <TouchableOpacity onPress={handleClear} style={s.actionBtn} accessibilityLabel="Clear notifications">
                  <Trash2 size={15} color="#fda4af" />
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={onClose} style={s.actionBtn} accessibilityLabel="Close">
                <X size={16} color="#cbd5e1" />
              </TouchableOpacity>
            </View>
          </View>

          {loading && items.length === 0 ? (
            <View style={s.emptyBox}>
              <ActivityIndicator color="#a78bfa" />
              <Text style={s.emptySub}>Loading server notifications...</Text>
            </View>
          ) : (
            <FlatList
              data={items}
              keyExtractor={(item) => item.id}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#a78bfa" />}
              contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
              ListEmptyComponent={
                <View style={s.emptyBox}>
                  {errorMsg ? (
                    <>
                      <AlertTriangle size={24} color="#f87171" />
                      <Text style={s.emptyTitle}>Couldn&apos;t load notifications</Text>
                      <Text style={s.emptySub}>{errorMsg}</Text>
                      <TouchableOpacity
                        onPress={() => load(false, true)}
                        style={{
                          marginTop: 6,
                          paddingHorizontal: 14,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: 'rgba(139,92,246,0.22)',
                          borderWidth: 1,
                          borderColor: 'rgba(167,139,250,0.45)',
                        }}
                      >
                        <Text style={{ color: '#ede9fe', fontSize: 12, fontFamily: FONTS.bold }}>Retry</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      <Bell size={24} color="#64748b" />
                      <Text style={s.emptyTitle}>No server notifications yet</Text>
                      <Text style={s.emptySub}>
                        Completed cloud downloads, Drive uploads, and AI subtitles are saved on your server so they persist across app updates.
                      </Text>
                    </>
                  )}
                </View>
              }
              renderItem={({ item }) => (
                <NotificationCardRow
                  item={item}
                  fadeOrderIndex={Object.prototype.hasOwnProperty.call(justSeenOrder, item.id) ? justSeenOrder[item.id] : -1}
                  renderIcon={renderIcon}
                  onPress={() => {
                    if (!item.read) {
                      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, read: true } : x)));
                      onUnreadChange?.(Math.max(0, unread - 1));
                      api.markServerNotificationsRead([item.id], includeHidden).catch(() => {});
                    }
                  }}
                />
              )}
            />
          )}
        </View>
      </View>
    </LumioModal>
  );
};

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: MIDNIGHT.bg,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: 'rgba(167,139,250,0.32)',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: { color: '#a78bfa', fontSize: 9.5, fontFamily: FONTS.extrabold, letterSpacing: 1.4 },
  title: { color: '#f8fafc', fontSize: 18, fontFamily: FONTS.extrabold, letterSpacing: -0.3 },
  actionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: MIDNIGHT.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    paddingVertical: 36,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { color: '#f8fafc', fontSize: 14, fontFamily: FONTS.bold },
  emptySub: { color: '#94a3b8', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: MIDNIGHT.surface,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
    position: 'relative',
  },
  cardUnreadOverlay: {
    backgroundColor: 'rgba(139,92,246,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
    borderRadius: 16,
  },
  cardUnreadBar: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: '#a78bfa',
  },
  unreadDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.5,
    backgroundColor: '#c084fc',
  },
  cardIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  cardTitle: { color: '#f8fafc', fontSize: 12.5, fontFamily: FONTS.bold, flexShrink: 1 },
  cardMsg: { color: '#cbd5e1', fontSize: 11.5, lineHeight: 16.5 },
  timeText: { color: '#64748b', fontSize: 10, fontFamily: FONTS.medium },
  vaultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    backgroundColor: 'rgba(139,92,246,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.42)',
  },
  vaultBadgeText: { color: '#e9d5ff', fontSize: 8.5, fontFamily: FONTS.extrabold },
});
