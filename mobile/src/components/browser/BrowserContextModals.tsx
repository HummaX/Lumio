import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LumioModal } from '../ui/LumioModal';
import {
  Cloud,
  EyeOff,
  Globe,
  Layers,
  Lock,
  Share2,
  Trash2,
  X,
} from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { api } from '../../services/api';
import { nativeBrowserBridge } from '../../services/nativeBrowserBridge';
import { getHostLabel, isNewTabUrl, LongPressTarget } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';
import { useAndroidSafeInsets } from '../../utils/safeArea';
import { modalStyles as styles } from './browserModalStyles';
import { mediaModalStyles as mStyles } from './browserMediaModalStyles';

interface BrowserContextModalsProps {
  activeTab: BrowserTab | undefined;
  siteInfoOpen: boolean;
  onCloseSiteInfo: () => void;
  longPressLink: LongPressTarget | null;
  onCloseLongPressLink: () => void;
  onOpenNewTab: (url?: string, isPrivate?: boolean, opts?: { background?: boolean }) => void;
  onClearSiteData: () => void;
  onNotify: (msg: string) => void;
}

export const BrowserContextModals: React.FC<BrowserContextModalsProps> = ({
  activeTab,
  siteInfoOpen,
  onCloseSiteInfo,
  longPressLink,
  onCloseLongPressLink,
  onOpenNewTab,
  onClearSiteData,
  onNotify,
}) => {
  const [sendingToCloud, setSendingToCloud] = useState(false);
  const insets = useAndroidSafeInsets();
  const currentUrl = activeTab && !isNewTabUrl(activeTab.url) ? activeTab.url : '';
  const currentHost = currentUrl ? getHostLabel(currentUrl) : '';
  const isHttps = /^https:\/\//i.test(currentUrl);

  return (
    <>
      <LumioModal visible={siteInfoOpen && Boolean(currentUrl)} transparent animationType="fade" statusBarTranslucent onRequestClose={onCloseSiteInfo}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onCloseSiteInfo} />
          <View style={[styles.sheetCard, { paddingBottom: Math.max(insets.bottom + 14, 24) }]}>
            <View style={styles.sheetHeader}>
              <View style={styles.shieldsTitleRow}>
                <FaviconBadge url={currentUrl} size={32} radius={10} />
                <View style={{ maxWidth: 220 }}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>{currentHost || 'Site Info'}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 }}>
                    {isHttps ? <Lock size={11} color="#34d399" /> : <Globe size={11} color="#f59e0b" />}
                    <Text style={{ color: isHttps ? '#6ee7b7' : '#f3f4f6', fontSize: 11, fontWeight: '700' }}>
                      {isHttps ? 'Connection is secure (HTTPS)' : 'Not secure (HTTP)'}
                    </Text>
                  </View>
                </View>
              </View>
              <TouchableOpacity onPress={onCloseSiteInfo} style={styles.closeIconBtn}>
                <X size={18} color="#a1a1aa" />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.shieldToggleRow}
              onPress={() => {
                onCloseSiteInfo();
                onClearSiteData();
              }}
            >
              <Trash2 size={16} color="#f87171" />
              <View style={{ flex: 1 }}>
                <Text style={[styles.shieldToggleText, { color: '#fca5a5' }]}>Clear site data</Text>
                <Text style={styles.shieldToggleSub}>Clear storage &amp; cookies for {currentHost}</Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
      </LumioModal>

      <LumioModal visible={Boolean(longPressLink?.url)} transparent animationType="fade" statusBarTranslucent onRequestClose={onCloseLongPressLink}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onCloseLongPressLink} />
          <View style={[mStyles.menuCard, { paddingBottom: Math.max(insets.bottom + 14, 22) }]}>
            {longPressLink && (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' }}>
                  <FaviconBadge url={longPressLink.url || currentUrl} size={30} radius={9} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: '#fafafa', fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
                      {longPressLink.text || longPressLink.label || getHostLabel(longPressLink.url || currentUrl)}
                    </Text>
                    <Text style={{ color: '#71717a', fontSize: 11 }} numberOfLines={1}>
                      {longPressLink.url || longPressLink.adDomain || longPressLink.selector || currentHost}
                    </Text>
                  </View>
                </View>

                {Boolean(longPressLink.url) && (
                  <>
                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={() => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        onOpenNewTab(u, false, { background: true });
                      }}
                    >
                      <Layers size={18} color="#2dd4bf" />
                      <View style={{ flex: 1 }}>
                        <Text style={mStyles.menuRowText}>Open in new tab</Text>
                        <Text style={{ color: '#71717a', fontSize: 10.5 }}>Opens quietly in background</Text>
                      </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={() => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        onOpenNewTab(u, true, { background: true });
                      }}
                    >
                      <EyeOff size={18} color="#c084fc" />
                      <View style={{ flex: 1 }}>
                        <Text style={mStyles.menuRowText}>Open in private tab</Text>
                        <Text style={{ color: '#71717a', fontSize: 10.5 }}>Private background tab</Text>
                      </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      onPress={async () => {
                        const u = longPressLink.url || '';
                        onCloseLongPressLink();
                        try { await Share.share({ message: u }); } catch {}
                      }}
                    >
                      <Share2 size={18} color="#f3f4f6" />
                      <Text style={mStyles.menuRowText}>Share / Copy link</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={mStyles.menuRow}
                      disabled={sendingToCloud}
                      onPress={async () => {
                        const u = longPressLink.url || '';
                        const label = longPressLink.text || getHostLabel(u) || 'Web Video';
                        setSendingToCloud(true);
                        try {
                          const cookieStr = await nativeBrowserBridge.getCookiesForUrl(u).catch(() => '');
                          const hdrs: Record<string, string> = { Referer: currentUrl || u };
                          if (cookieStr) hdrs.Cookie = cookieStr;
                          await api.ingestUrl(u, label, hdrs, { isHidden: true });
                          onCloseLongPressLink();
                          onNotify('Queued on server (yt-dlp)');
                        } catch (err: unknown) {
                          onNotify(err instanceof Error ? err.message : 'Server extraction failed');
                        } finally {
                          setSendingToCloud(false);
                        }
                      }}
                    >
                      {sendingToCloud ? <ActivityIndicator size="small" color="#e5e7eb" /> : <Cloud size={18} color="#e5e7eb" />}
                      <Text style={mStyles.menuRowText}>Send to Server (yt-dlp)</Text>
                    </TouchableOpacity>
                  </>
                )}
              </>
            )}
          </View>
        </View>
      </LumioModal>
    </>
  );
};
