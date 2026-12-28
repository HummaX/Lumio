import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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

export const ServerNotificationsModal: React.FC<ServerNotificationsModalProps> = ({
  visible,
  includeHidden,
  notificationsVersion,
  onClose,
  onUnreadChange,
}) => {
  const insets = useAndroidSafeInsets();
  const [items, setItems] = useState<ServerNotificationItem[]>([]);
  const [justSeenIds, setJustSeenIds] = useState<Set<string>>(new Set());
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
          setJustSeenIds(new Set(list.filter((x) => !x.read).map((x) => x.id)));
          setItems(list.map((x) => ({ ...x, read: true })));
          onUnreadChange?.(0);
          api.markServerNotificationsRead(undefined, includeHidden).catch(() => {});
        } else {
          setJustSeenIds(new Set());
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
      setJustSeenIds(new Set());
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
              onUnreadChange?.(0);
            } catch (err: unknown) {
              setErrorMsg(err instanceof Error ? err.message : 'Could not clear notifications');
            }
          },
        },
      ]
    );
  };

  const renderIcon = (kind: string) => {
    if (kind.includes('failed')) return <AlertTriangle size={15} color="#f87171" />;
    if (kind.includes('subtitle')) return <Captions size={15} color="#a78bfa" />;
    if (kind.includes('upload')) return <CloudUpload size={15} color="#38bdf8" />;
    return <Download size={15} color="#34d399" />;
  };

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
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => {
                    if (!item.read) {
                      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, read: true } : x)));
                      onUnreadChange?.(Math.max(0, unread - 1));
                      api.markServerNotificationsRead([item.id], includeHidden).catch(() => {});
                    }
                  }}
                  style={[s.card, (!item.read || justSeenIds.has(item.id)) && s.cardUnread]}
                >
                  <View style={s.cardIcon}>{renderIcon(item.kind)}</View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 }}>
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
              )}
            />
          )}
        </View>
      </View>
    </LumioModal>
  );
};

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: MIDNIGHT.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    marginBottom: 12,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: { color: '#a78bfa', fontSize: 9.5, fontFamily: FONTS.extrabold, letterSpacing: 1.1 },
  title: { color: '#f8fafc', fontSize: 16, fontFamily: FONTS.extrabold },
  actionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: 36, paddingHorizontal: 16, gap: 8 },
  emptyTitle: { color: '#e2e8f0', fontSize: 14, fontFamily: FONTS.bold },
  emptySub: { color: '#94a3b8', fontSize: 12, textAlign: 'center', lineHeight: 17 },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#0c0e11',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  cardUnread: {
    backgroundColor: 'rgba(139,92,246,0.09)',
    borderColor: 'rgba(167,139,250,0.35)',
  },
  cardIcon: { marginTop: 2 },
  cardTitle: { color: '#f8fafc', fontSize: 13, fontFamily: FONTS.bold, flexShrink: 1 },
  cardMsg: { color: '#cbd5e1', fontSize: 12, lineHeight: 17 },
  timeText: { color: '#64748b', fontSize: 10.5 },
  vaultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    backgroundColor: 'rgba(139,92,246,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.4)',
  },
  vaultBadgeText: { color: '#e9d5ff', fontSize: 8.5, fontFamily: FONTS.extrabold },
});
