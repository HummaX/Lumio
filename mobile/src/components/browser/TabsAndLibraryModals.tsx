import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Text, TouchableOpacity, View } from 'react-native';
import { LumioModal } from '../ui/LumioModal';
import { useAndroidSafeInsets } from '../../utils/safeArea';
import * as Haptics from 'expo-haptics';
import { Download, EyeOff, Globe, Plus, Trash2, X } from 'lucide-react-native';
import { BrowserTab, SniffedMediaItem } from '../../types';
import { rankAndDedupeSniffedMedia } from '../../services/adblock';
import { BookmarkItem, HistoryEntry, NEWTAB_URL, isNewTabUrl } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

function formatTabHostLabel(url: string, isPrivate?: boolean): string {
  if (isNewTabUrl(url)) return isPrivate ? 'Private Speed Dial' : 'Speed Dial';
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const path = u.pathname && u.pathname !== '/' ? u.pathname.slice(0, 28) : '';
    return `${host}${path}`;
  } catch {
    return url.slice(0, 42);
  }
}

interface TabsAndLibraryModalsProps {
  tabs: BrowserTab[];
  activeTab: BrowserTab | undefined;
  sniffedByTab: Record<string, SniffedMediaItem[]>;
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  tabsModalOpen: boolean;
  onCloseTabsModal: () => void;
  bookmarksOpen: boolean;
  onCloseBookmarks: () => void;
  historyOpen: boolean;
  onCloseHistory: () => void;
  onSelectTab: (id: string) => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onNavigateTab: (tabId: string, url: string) => void;
  onRemoveBookmark: (id: string) => void;
  onClearHistory: () => void;
}

export const TabsAndLibraryModals: React.FC<TabsAndLibraryModalsProps> = ({
  tabs,
  activeTab,
  sniffedByTab,
  bookmarks,
  history,
  tabsModalOpen,
  onCloseTabsModal,
  bookmarksOpen,
  onCloseBookmarks,
  historyOpen,
  onCloseHistory,
  onSelectTab,
  onOpenNewTab,
  onCloseTab,
  onCloseAllTabs,
  onNavigateTab,
  onRemoveBookmark,
  onClearHistory,
}) => {
  const insets = useAndroidSafeInsets();
  const modalInsetStyle = { paddingTop: Math.max(insets.top, 8), paddingBottom: Math.max(insets.bottom, 8) };
  const [tabFilter, setTabFilter] = useState<'all' | 'private'>('all');
  const privateCount = useMemo(() => tabs.filter((t) => t.isPrivate).length, [tabs]);
  const visibleTabs = useMemo(
    () => (tabFilter === 'private' ? tabs.filter((t) => t.isPrivate) : tabs),
    [tabs, tabFilter]
  );

  const confirmCloseAll = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (tabFilter === 'private' && privateCount > 0) {
      Alert.alert('Close Private Tabs', `Close all ${privateCount} private tab(s)?`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Close Private',
          style: 'destructive',
          onPress: () => {
            tabs.filter((t) => t.isPrivate).forEach((t) => onCloseTab(t.id));
            setTabFilter('all');
          },
        },
      ]);
      return;
    }
    Alert.alert('Close All Tabs', `Close all ${tabs.length} open tabs?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Close All',
        style: 'destructive',
        onPress: () => {
          onCloseAllTabs();
          setTabFilter('all');
        },
      },
    ]);
  };

  return (
  <>
    <LumioModal visible={tabsModalOpen} transparent animationType="slide" onRequestClose={onCloseTabsModal}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
        <View style={styles.modalHeader}>
          <View style={styles.tabsHeaderLeft}>
            <Text style={styles.modalTitle}>Tabs</Text>
            <View style={styles.tabsCountBadge}>
              <Text style={styles.tabsCountBadgeText}>{tabs.length}</Text>
            </View>
          </View>
          <View style={styles.tabsFilterGroup}>
            <TouchableOpacity
              onPress={() => setTabFilter('all')}
              style={[styles.tabsFilterPill, tabFilter === 'all' && styles.tabsFilterPillActive]}
            >
              <Globe size={12} color={tabFilter === 'all' ? '#38bdf8' : '#94a3b8'} />
              <Text style={[styles.tabsFilterText, tabFilter === 'all' && styles.tabsFilterTextActive]}>
                All
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setTabFilter('private')}
              style={[styles.tabsFilterPill, tabFilter === 'private' && styles.tabsFilterPillPrivate]}
            >
              <EyeOff size={12} color={tabFilter === 'private' ? '#d8b4fe' : '#94a3b8'} />
              <Text style={[styles.tabsFilterText, tabFilter === 'private' && styles.tabsFilterTextPrivate]}>
                Private{privateCount > 0 ? ` (${privateCount})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={onCloseTabsModal} style={styles.closeIconBtn} accessibilityLabel="Close tabs">
            <X size={20} color="#e4e4e7" />
          </TouchableOpacity>
        </View>

        <FlatList
          data={visibleTabs}
          keyExtractor={(t) => t.id}
          numColumns={2}
          columnWrapperStyle={{ gap: 10 }}
          contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 24 }}
          ListEmptyComponent={
            <View style={styles.tabsEmptyBox}>
              <View style={styles.tabsEmptyIcon}>
                <EyeOff size={24} color="#c084fc" />
              </View>
              <Text style={styles.tabsEmptyTitle}>No private tabs open</Text>
              <Text style={styles.tabsEmptySub}>Tap Private below to browse without saving history.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const selected = item.id === activeTab?.id;
            const mediaCount = rankAndDedupeSniffedMedia(sniffedByTab[item.id] || []).length;
            return (
              <TouchableOpacity
                activeOpacity={0.86}
                onPress={() => {
                  onSelectTab(item.id);
                  onCloseTabsModal();
                }}
                style={[
                  styles.tabCard,
                  item.isPrivate && styles.tabCardPrivate,
                  selected && (item.isPrivate ? styles.tabCardActivePrivate : styles.tabCardActive),
                ]}
              >
                <View style={[styles.tabCardStrip, item.isPrivate && styles.tabCardStripPrivate]}>
                  {item.loading ? (
                    <ActivityIndicator size="small" color={item.isPrivate ? '#c084fc' : '#38bdf8'} />
                  ) : item.isPrivate ? (
                    <EyeOff size={13} color="#c084fc" />
                  ) : isNewTabUrl(item.url) ? (
                    <Globe size={13} color="#38bdf8" />
                  ) : (
                    <FaviconBadge url={item.url} size={18} radius={5} />
                  )}
                  <Text style={styles.tabCardTitle} numberOfLines={1}>
                    {item.title || (item.isPrivate ? 'Private Tab' : 'New Tab')}
                  </Text>
                  <TouchableOpacity
                    onPress={(e) => {
                      e.stopPropagation();
                      Haptics.selectionAsync().catch(() => {});
                      onCloseTab(item.id);
                    }}
                    hitSlop={6}
                    style={styles.tabCloseChip}
                    accessibilityLabel="Close tab"
                  >
                    <X size={12} color="#cbd5e1" />
                  </TouchableOpacity>
                </View>

                <View style={styles.tabCardBody}>
                  <Text style={styles.tabCardUrl} numberOfLines={2}>
                    {formatTabHostLabel(item.url, item.isPrivate)}
                  </Text>
                  <View style={styles.tabCardFooter}>
                    {selected ? (
                      <View style={[styles.tabActivePill, item.isPrivate && styles.tabActivePillPrivate]}>
                        <View style={[styles.tabActiveDot, { backgroundColor: item.isPrivate ? '#c084fc' : '#38bdf8' }]} />
                        <Text style={[styles.tabActivePillText, item.isPrivate && { color: '#e9d5ff' }]}>Active</Text>
                      </View>
                    ) : <View />}
                    {mediaCount > 0 ? (
                      <View style={styles.tabMediaTag}>
                        <Download size={10} color="#34d399" />
                        <Text style={styles.tabMediaTagText}>
                          {mediaCount} {mediaCount === 1 ? 'file' : 'files'}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
        />

        {/* Bottom Thumb Toolbar */}
        <View style={styles.tabsBottomBar}>
          <TouchableOpacity
            onPress={() => {
              setTabFilter('all');
              onOpenNewTab(NEWTAB_URL, false);
            }}
            style={styles.tabsNewPrimaryBtn}
          >
            <Plus size={15} color="#040b18" />
            <Text style={styles.tabsNewPrimaryText}>New Tab</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setTabFilter('private');
              onOpenNewTab(NEWTAB_URL, true);
            }}
            style={styles.tabsPrivateBtn}
          >
            <EyeOff size={14} color="#d8b4fe" />
            <Text style={styles.tabsPrivateBtnText}>Private</Text>
          </TouchableOpacity>
          {(tabFilter === 'private' ? privateCount > 0 : tabs.length > 1) && (
            <TouchableOpacity onPress={confirmCloseAll} style={styles.tabsCloseAllBtn}>
              <Trash2 size={14} color="#fca5a5" />
              <Text style={styles.tabsCloseAllText}>
                {tabFilter === 'private' ? 'Clear' : 'Close All'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </LumioModal>

    <LumioModal visible={bookmarksOpen} transparent animationType="slide" onRequestClose={onCloseBookmarks}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>Bookmarks</Text>
          <TouchableOpacity onPress={onCloseBookmarks} style={styles.closeIconBtn}>
            <X size={20} color="#e4e4e7" />
          </TouchableOpacity>
        </View>
        <FlatList
          data={bookmarks}
          keyExtractor={(b) => b.id}
          contentContainerStyle={{ padding: 14, gap: 10 }}
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No bookmarks saved yet</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseBookmarks();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <FaviconBadge url={item.url} label={item.title} size={28} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={mStyles.listRowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={mStyles.listRowUrl} numberOfLines={1}>{item.url}</Text>
              </View>
              <TouchableOpacity onPress={() => onRemoveBookmark(item.id)} hitSlop={8}>
                <Trash2 size={16} color="#a1a1aa" />
              </TouchableOpacity>
            </TouchableOpacity>
          )}
        />
      </View>
    </LumioModal>

    <LumioModal visible={historyOpen} transparent animationType="slide" onRequestClose={onCloseHistory}>
      <View style={[styles.fullscreenModal, modalInsetStyle]}>
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>History</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {history.length > 0 && (
              <TouchableOpacity onPress={onClearHistory}>
                <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '700' }}>Clear</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onCloseHistory} style={styles.closeIconBtn}>
              <X size={20} color="#e4e4e7" />
            </TouchableOpacity>
          </View>
        </View>
        <FlatList
          data={history}
          keyExtractor={(h) => h.id}
          contentContainerStyle={{ padding: 14, gap: 10 }}
          ListEmptyComponent={<Text style={mStyles.emptyListText}>No browsing history</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={mStyles.listRowCard}
              onPress={() => {
                onCloseHistory();
                if (activeTab) onNavigateTab(activeTab.id, item.url);
              }}
            >
              <FaviconBadge url={item.url} label={item.title} size={28} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={mStyles.listRowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={mStyles.listRowUrl} numberOfLines={1}>{item.url}</Text>
              </View>
            </TouchableOpacity>
          )}
        />
      </View>
    </LumioModal>
  </>
  );
};
