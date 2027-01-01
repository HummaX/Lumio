import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import WebView from 'react-native-webview';
import { ArrowUpRight, Download, Layers } from 'lucide-react-native';
import { BrowserTab, PlayerLaunchRequest, SniffedMediaItem } from '../types';
import { buildAdblockAndSnifferScript, buildLiveHideRuleJs } from '../services/adblock';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { BrowserModals, isNewTabUrl, NEWTAB_URL } from '../components/BrowserModals';
import { computeLiveTabIds, LongPressTarget, PAUSE_WEBVIEW_MEDIA_JS, KILL_WEBVIEW_MEDIA_JS } from '../components/browser/browserTypes';
import { browserStyles as styles } from '../components/browser/browserScreenStyles';
import { browserBottomStyles as bStyles } from '../components/browser/browserBottomStyles';
import { BlockedRedirectToast } from '../components/browser/BlockedRedirectToast';
import { makeBrowserTab, useBrowserStorage } from '../components/browser/useBrowserStorage';
import { useBrowserNavigation } from '../components/browser/useBrowserNavigation';
import { useBrowserMediaActions } from '../components/browser/useBrowserMediaActions';
import { BrowserBottomBar, BrowserTopBar } from '../components/browser/BrowserChromeBars';
import { BrowserNewTabPage } from '../components/browser/BrowserNewTabPage';
import { BrowserWebTabView } from '../components/browser/BrowserWebTabView';

interface BrowserScreenProps {
  isActive?: boolean;
  externalNavRequest?: { url: string; nonce: number } | null;
  onLaunchPlayer: (req: PlayerLaunchRequest) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onNotify: (msg: string) => void;
}

export const BrowserScreen = React.memo(function BrowserScreen({
  isActive = true,
  externalNavRequest = null,
  onLaunchPlayer,
  onStartDownload,
  onNotify,
}: BrowserScreenProps) {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [makeBrowserTab(NEWTAB_URL, false)]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const resolvedActiveId = useMemo(() => (tabs.some((t) => t.id === activeTabId) ? activeTabId : tabs[0]?.id || ''), [tabs, activeTabId]);
  const activeTab = useMemo(() => tabs.find((t) => t.id === resolvedActiveId) || tabs[0], [tabs, resolvedActiveId]);

  const [omniboxText, setOmniboxText] = useState('');
  const [omniboxFocused, setOmniboxFocused] = useState(false);
  const [bottomBarHidden, setBottomBarHidden] = useState(false);
  const [sniffedByTab, setSniffedByTab] = useState<Record<string, SniffedMediaItem[]>>({});
  const [mediaSheetOpen, setMediaSheetOpen] = useState(false); const [shieldsOpen, setShieldsOpen] = useState(false);
  const [tabsModalOpen, setTabsModalOpen] = useState(false); const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false); const [historyOpen, setHistoryOpen] = useState(false);
  const [addDialOpen, setAddDialOpen] = useState(false); const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState(''); const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [editingDials, setEditingDials] = useState(false); const [quickSearchSiteHost, setQuickSearchSiteHost] = useState<string | null>(null);
  const [blockedRedirect, setBlockedRedirect] = useState<{ url: string; host: string } | null>(null);
  const [bgTabNotice, setBgTabNotice] = useState<{ tabId: string; host: string; isPrivate?: boolean } | null>(null);
  const [recentTabOrder, setRecentTabOrder] = useState<string[]>([]);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false); const [customRulesOpen, setCustomRulesOpen] = useState(false);
  const [longPressLink, setLongPressLink] = useState<LongPressTarget | null>(null);
  const [appForeground, setAppForeground] = useState<boolean>(() => (AppState.currentState || 'active') === 'active');

  const omniboxBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bgTabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;
  const activeTabRef = useRef(activeTab); activeTabRef.current = activeTab;
  const webViewRefs = useRef<Record<string, WebView | null>>({});
  const omniboxInputRef = useRef<TextInput | null>(null);
  const pageBaseByTabRef = useRef<Record<string, string>>({});
  const playingByTabRef = useRef<Record<string, boolean>>({});
  const lastIntentionalNavRef = useRef<number>(0);
  const allowOnceUrlRef = useRef<{ url: string; expiresAt: number } | null>(null);
  const navigateTabRef = useRef<(tabId: string, rawTarget: string, siteHost?: string) => void>(null as never);
  const lastExtNavNonceRef = useRef(0);
  const onStartDownloadRef = useRef(onStartDownload); onStartDownloadRef.current = onStartDownload;
  const onNotifyRef = useRef(onNotify); onNotifyRef.current = onNotify;

  // Shallow-equality guard prevents unnecessary array clones and tree re-renders on duplicate WebView events
  const updateTab = useCallback((id: string, patch: Partial<BrowserTab>) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const cur = prev[idx];
      let changed = false;
      for (const key of Object.keys(patch) as Array<keyof BrowserTab>) {
        if (cur[key] !== patch[key]) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = prev.slice();
      next[idx] = { ...cur, ...patch };
      return next;
    });
  }, []);

  const handleBackgroundTabOpened = useCallback((tab: BrowserTab) => {
    const curId = activeTabRef.current?.id;
    setRecentTabOrder((prev) => {
      const rest = prev.filter((id) => id !== curId && id !== tab.id);
      return (curId ? [curId, tab.id, ...rest] : [tab.id, ...rest]).slice(0, 6);
    });
    if (bgTabTimerRef.current) clearTimeout(bgTabTimerRef.current);
    setBgTabNotice({
      tabId: tab.id,
      host: tab.title || 'New tab',
      isPrivate: tab.isPrivate,
    });
    bgTabTimerRef.current = setTimeout(() => setBgTabNotice(null), 4000);
  }, []);

  const storage = useBrowserStorage(setTabs, activeTab, onNotify);

  const browserKeepAwakeRef = useRef(false);
  const syncScreenAwake = useCallback(() => {
    const cur = activeTabRef.current;
    const next = Boolean(isActive && cur && !isNewTabUrl(cur.url) && playingByTabRef.current[cur.id]);
    if (next !== browserKeepAwakeRef.current) {
      browserKeepAwakeRef.current = next;
      nativeBrowserBridge.setKeepScreenOn(next);
    }
  }, [isActive]);

  const dismissExtraOverlay = useCallback(() => {
    if (longPressLink) { setLongPressLink(null); return; }
    if (customRulesOpen) { setCustomRulesOpen(false); return; }
    if (siteInfoOpen) { setSiteInfoOpen(false); return; }
    if (addDialOpen) { setAddDialOpen(false); return; }
    if (omniboxFocused) {
      omniboxInputRef.current?.blur();
      setOmniboxFocused(false);
    }
  }, [longPressLink, customRulesOpen, siteInfoOpen, addDialOpen, omniboxFocused]);

  const nav = useBrowserNavigation({
    isActive, externalNavRequest, tabs, activeTab, resolvedActiveId, findQuery,
    modalFlags: {
      mediaSheetOpen, shieldsOpen, menuOpen, tabsModalOpen, bookmarksOpen, historyOpen, findOpen,
      addDialOpen, siteInfoOpen, customRulesOpen, longPressOpen: Boolean(longPressLink), omniboxFocused,
    },
    onDismissExtraOverlay: dismissExtraOverlay,
    tabsRef, activeTabRef, browserPrefsRef: storage.browserPrefsRef, webViewRefs, pageBaseByTabRef,
    playingByTabRef, lastIntentionalNavRef, redirectBannerTimerRef, navigateTabRef, lastExtNavNonceRef,
    updateTab, setTabs, setActiveTabId, setBottomBarHidden, setTabsModalOpen, setMenuOpen, setMediaSheetOpen,
    setShieldsOpen, setBookmarksOpen, setHistoryOpen, setFindOpen, setSniffedByTab,
    setBrowserPrefs: storage.setBrowserPrefs, setSpeedDials: storage.setSpeedDials,
    setBlockedRedirect, onBackgroundTabOpened: handleBackgroundTabOpened, syncScreenAwake, onNotify,
  });

  const media = useBrowserMediaActions({
    isActive, activeTab, tabs, sniffedByTab, activeTabRef, browserPrefsRef: storage.browserPrefsRef, webViewRefs,
    playingByTabRef, lastIntentionalNavRef, onStartDownloadRef, onNotifyRef, onLaunchPlayer,
    setSniffedByTab, setBottomBarHidden, incrementBlocked: storage.incrementBlocked,
    showBlockedRedirectBanner: nav.showBlockedRedirectBanner, syncScreenAwake, openNewTab: nav.openNewTab,
    onLinkLongPress: setLongPressLink,
  });

  useEffect(() => {
    if (!omniboxFocused && activeTab) setOmniboxText(isNewTabUrl(activeTab.url) ? '' : activeTab.url);
  }, [activeTab?.id, activeTab?.url, omniboxFocused]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppForeground(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  const effectivelyActive = Boolean(isActive && appForeground);

  // Suspend ALL Android WebViews natively (pauses cross-origin iframe video/audio & WebAudio)
  // whenever Browser is hidden (switched to RG/Home/Drive/Vault/Player) or app goes to background.
  useEffect(() => {
    nativeBrowserBridge.setWebViewsPaused(!effectivelyActive);
    Object.entries(webViewRefs.current).forEach(([tabId, wv]) => {
      if (!wv || (effectivelyActive && tabId === activeTab?.id)) return;
      try {
        wv.injectJavaScript(PAUSE_WEBVIEW_MEDIA_JS);
        playingByTabRef.current[tabId] = false;
      } catch {}
    });
    syncScreenAwake();
    return () => {
      if (browserKeepAwakeRef.current) {
        browserKeepAwakeRef.current = false;
        nativeBrowserBridge.setKeepScreenOn(false);
      }
    };
  }, [syncScreenAwake, effectivelyActive, activeTab?.id, activeTab?.url]);

  useEffect(() => () => {
    nativeBrowserBridge.setWebViewsPaused(true);
    if (redirectBannerTimerRef.current) clearTimeout(redirectBannerTimerRef.current);
    if (omniboxBlurTimerRef.current) clearTimeout(omniboxBlurTimerRef.current);
    if (bgTabTimerRef.current) clearTimeout(bgTabTimerRef.current);
  }, []);

  useEffect(() => {
    if (!effectivelyActive || !activeTab || isNewTabUrl(activeTab.url)) return;
    storage.syncNativeBlockedDelta(activeTab.id);
    const iv = setInterval(() => storage.syncNativeBlockedDelta(activeTab.id), 4000);
    return () => clearInterval(iv);
  }, [effectivelyActive, activeTab?.id, activeTab?.url, storage.syncNativeBlockedDelta]);

  const folderTabs = useMemo(() => {
    const names = new Set<string>(['All']);
    for (const d of storage.speedDials) if (d.folder?.trim()) names.add(d.folder.trim());
    return Array.from(names);
  }, [storage.speedDials]);
  const hasCustomFolders = useMemo(() => folderTabs.some((f) => f !== 'All' && f !== 'Videos' && f !== 'General'), [folderTabs]);
  const visibleSpeedDials = useMemo(() => (!hasCustomFolders || selectedFolder === 'All' ? storage.speedDials : storage.speedDials.filter((d) => (d.folder || 'General') === selectedFolder)), [hasCustomFolders, selectedFolder, storage.speedDials]);

  const injectedScriptOn = useMemo(() => buildAdblockAndSnifferScript({ adblockEnabled: true, autoMute: storage.browserPrefs.autoMute, autoSkipGates: storage.browserPrefs.autoSkipGates, strictPopupLock: storage.browserPrefs.strictPopupLock, useAppPlayer: storage.browserPrefs.useAppPlayer !== false, appPlayerExcludedHosts: storage.browserPrefs.appPlayerExcludedHosts, customBlockedDomains: storage.customAdRules.domains, customCosmeticRules: storage.customAdRules.cosmetic }), [storage.browserPrefs.autoMute, storage.browserPrefs.autoSkipGates, storage.browserPrefs.strictPopupLock, storage.browserPrefs.useAppPlayer, storage.browserPrefs.appPlayerExcludedHosts, storage.customAdRules]);
  const injectedScriptOff = useMemo(() => buildAdblockAndSnifferScript({ adblockEnabled: false, autoMute: storage.browserPrefs.autoMute, autoSkipGates: storage.browserPrefs.autoSkipGates, strictPopupLock: storage.browserPrefs.strictPopupLock, useAppPlayer: storage.browserPrefs.useAppPlayer !== false, appPlayerExcludedHosts: storage.browserPrefs.appPlayerExcludedHosts }), [storage.browserPrefs.autoMute, storage.browserPrefs.autoSkipGates, storage.browserPrefs.strictPopupLock, storage.browserPrefs.useAppPlayer, storage.browserPrefs.appPlayerExcludedHosts]);

  const isHttps = Boolean(activeTab && /^https:\/\//i.test(activeTab.url));
  const isNtp = !activeTab || isNewTabUrl(activeTab.url);
  useEffect(() => {
    setBottomBarHidden(false);
    setBlockedRedirect(null);
    if (resolvedActiveId) {
      setRecentTabOrder((prev) => [resolvedActiveId, ...prev.filter((id) => id !== resolvedActiveId)].slice(0, 6));
    }
  }, [resolvedActiveId, isNtp]);
  const liveTabIds = useMemo(() => computeLiveTabIds(tabs, resolvedActiveId, recentTabOrder, 3), [tabs, resolvedActiveId, recentTabOrder]);

  // Stable callbacks so React.memo(BrowserTopBar) & React.memo(BrowserBottomBar) skip unrelated re-renders
  const handleCloseFind = useCallback(() => setFindOpen(false), []);
  const handleOpenShields = useCallback(() => setShieldsOpen(true), []);
  const handleOpenSiteInfo = useCallback(() => setSiteInfoOpen(true), []);
  const handleOpenTabsModal = useCallback(() => setTabsModalOpen(true), []);
  const handleOpenMenuModal = useCallback(() => setMenuOpen(true), []);
  const handleStopOrReload = useCallback(() => {
    const cur = activeTabRef.current;
    if (!cur) return;
    if (cur.loading) {
      webViewRefs.current[cur.id]?.stopLoading();
      updateTab(cur.id, { loading: false });
    } else {
      lastIntentionalNavRef.current = Date.now();
      webViewRefs.current[cur.id]?.reload();
    }
  }, [updateTab]);
  const handleGoBack = useCallback(() => {
    const cur = activeTabRef.current;
    if (cur?.canGoBack) webViewRefs.current[cur.id]?.goBack();
  }, []);
  const handleGoForward = useCallback(() => {
    const cur = activeTabRef.current;
    if (cur?.canGoForward) webViewRefs.current[cur.id]?.goForward();
  }, []);
  const handleGoHome = useCallback(() => {
    const cur = activeTabRef.current;
    if (cur) nav.navigateTab(cur.id, NEWTAB_URL);
  }, [nav.navigateTab]);
  const handleQuickNewTab = useCallback(() => {
    nav.openNewTab(NEWTAB_URL, Boolean(activeTabRef.current?.isPrivate));
  }, [nav.openNewTab]);

  return (
    <View style={styles.root}>
      <BrowserTopBar
        activeTab={activeTab} isNtp={isNtp} isHttps={isHttps} omniboxInputRef={omniboxInputRef}
        omniboxBlurTimerRef={omniboxBlurTimerRef} omniboxFocused={omniboxFocused} setOmniboxFocused={setOmniboxFocused}
        omniboxText={omniboxText} setOmniboxText={setOmniboxText} quickSearchSiteHost={quickSearchSiteHost}
        setQuickSearchSiteHost={setQuickSearchSiteHost} browserPrefs={storage.browserPrefs} speedDials={storage.speedDials}
        bookmarks={storage.bookmarks} history={storage.history}
        findOpen={findOpen} findQuery={findQuery} setFindQuery={setFindQuery} onCloseFind={handleCloseFind}
        onRunFind={nav.runFind} onNavigateTab={nav.navigateTab}
        onStopOrReload={handleStopOrReload}
        onOpenShields={handleOpenShields} onOpenSiteInfo={handleOpenSiteInfo}
        onToggleDesktopMode={nav.toggleDesktopMode} onUpdatePrefs={nav.updatePrefs}
      />

      <View style={styles.webStage}>
        {tabs.map((tab) => {
          const isCurrent = tab.id === activeTab?.id;
          if (isNewTabUrl(tab.url)) {
            if (!isCurrent) return null;
            return (
              <BrowserNewTabPage
                key={tab.id} tab={tab} lifetimeBlocked={storage.lifetimeBlocked}
                estimatedDataSavedBytes={(storage.lifetimeBlocked || 0) * 180 * 1024}
                editingDials={editingDials} setEditingDials={setEditingDials}
                hasCustomFolders={hasCustomFolders} folderTabs={folderTabs}
                selectedFolder={selectedFolder} setSelectedFolder={setSelectedFolder}
                visibleSpeedDials={visibleSpeedDials} bookmarks={storage.bookmarks}
                onOpenShields={() => setShieldsOpen(true)}
                onOpenPrivateTab={() => nav.openNewTab(NEWTAB_URL, true)}
                onNavigateTab={nav.navigateTab}
                onRemoveSpeedDial={nav.removeSpeedDial} onMoveSpeedDial={nav.moveSpeedDial}
                onOpenAddDial={() => setAddDialOpen(true)}
              />
            );
          }
          if (!liveTabIds.has(tab.id)) return null;
          return (
            <BrowserWebTabView
              key={`${tab.id}-${tab.reloadNonce || 0}`} tab={tab} isCurrent={isCurrent}
              injectedScriptOn={injectedScriptOn} injectedScriptOff={injectedScriptOff}
              webViewRefs={webViewRefs} pageBaseByTabRef={pageBaseByTabRef} allowOnceUrlRef={allowOnceUrlRef}
              lastIntentionalNavRef={lastIntentionalNavRef} browserPrefsRef={storage.browserPrefsRef}
              updateTab={updateTab} setSniffedByTab={setSniffedByTab} syncNativeBlockedDelta={storage.syncNativeBlockedDelta}
              pushHistory={storage.pushHistory} incrementBlocked={storage.incrementBlocked}
              showBlockedRedirectBanner={nav.showBlockedRedirectBanner}
              onNavigateTab={nav.navigateTab}
              onStartDownload={onStartDownload}
              onNotify={onNotify} onWebViewMessage={media.handleWebViewMessage}
            />
          );
        })}

        {blockedRedirect && (
          <BlockedRedirectToast
            host={blockedRedirect.host}
            url={blockedRedirect.url}
            hasMediaFab={media.rankedSniffed.length > 0}
            onBlock={() => {
              const host = blockedRedirect.host;
              setBlockedRedirect(null);
              if (host) {
                storage.addDomainBlock(host);
                if (activeTab) {
                  webViewRefs.current[activeTab.id]?.injectJavaScript(buildLiveHideRuleJs(undefined, host));
                  storage.incrementBlocked(activeTab.id);
                }
                onNotify(`Blocked ${host}`);
              }
            }}
            onOpenNewTab={() => {
              const t = blockedRedirect.url;
              setBlockedRedirect(null);
              allowOnceUrlRef.current = { url: t, expiresAt: Date.now() + 6000 };
              nav.openNewTab(t, Boolean(activeTab?.isPrivate), { background: true });
            }}
            onAllow={() => {
              const t = blockedRedirect.url;
              setBlockedRedirect(null);
              allowOnceUrlRef.current = { url: t, expiresAt: Date.now() + 6000 };
              if (activeTab) nav.navigateTab(activeTab.id, t);
            }}
            onDismiss={() => setBlockedRedirect(null)}
          />
        )}

        {bgTabNotice && !blockedRedirect && (
          <View
            style={[
              bStyles.bgTabToast,
              media.rankedSniffed.length > 0 && { right: 76 },
            ]}
          >
            <View style={bStyles.bgTabToastLeft}>
              <View
                style={[
                  bStyles.bgTabIconBadge,
                  bgTabNotice.isPrivate && {
                    backgroundColor: 'rgba(192, 132, 252, 0.16)',
                    borderColor: 'rgba(192, 132, 252, 0.38)',
                  },
                ]}
              >
                <Layers size={14} color={bgTabNotice.isPrivate ? '#c084fc' : '#5eead4'} />
              </View>
              <Text style={bStyles.bgTabToastText} numberOfLines={1}>
                Opened in background · {bgTabNotice.host}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                const targetId = bgTabNotice.tabId;
                setBgTabNotice(null);
                if (bgTabTimerRef.current) clearTimeout(bgTabTimerRef.current);
                lastIntentionalNavRef.current = Date.now();
                setActiveTabId(targetId);
              }}
              style={bStyles.bgTabSwitchBtn}
              activeOpacity={0.82}
            >
              <Text style={bStyles.bgTabSwitchText}>Switch</Text>
              <ArrowUpRight size={12.5} color="#ffffff" />
            </TouchableOpacity>
          </View>
        )}

        {media.rankedSniffed.length > 0 && (
          <TouchableOpacity
            testID="browser-download-fab"
            style={bStyles.compactDlFab}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              setMediaSheetOpen(true);
            }}
            activeOpacity={0.82}
            accessibilityLabel={`${media.rankedSniffed.length} detected videos`}
          >
            <View style={bStyles.compactDlInnerRing}>
              <Download size={18} color="#5eead4" strokeWidth={2.3} />
            </View>
            <View style={bStyles.compactDlBadge}>
              <Text style={bStyles.compactDlBadgeText}>
                {media.rankedSniffed.length > 9 ? '9+' : media.rankedSniffed.length}
              </Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {(!bottomBarHidden || isNtp) && (
        <BrowserBottomBar
          activeTab={activeTab} tabCount={tabs.length}
          onGoBack={handleGoBack}
          onGoForward={handleGoForward}
          onGoHome={handleGoHome}
          onOpenTabs={handleOpenTabsModal}
          onQuickNewTab={handleQuickNewTab}
          onOpenMenu={handleOpenMenuModal}
        />
      )}

      <BrowserModals
        tabs={tabs} activeTab={activeTab} lifetimeBlocked={storage.lifetimeBlocked}
        sniffedByTab={sniffedByTab} rankedSniffed={media.rankedSniffed} bookmarks={storage.bookmarks}
        history={storage.history} isBookmarked={storage.isBookmarked} browserPrefs={storage.browserPrefs}
        customAdRules={storage.customAdRules}
        shieldsOpen={shieldsOpen} onCloseShields={() => setShieldsOpen(false)}
        customRulesOpen={customRulesOpen} onOpenCustomRules={() => setCustomRulesOpen(true)} onCloseCustomRules={() => setCustomRulesOpen(false)}
        tabsModalOpen={tabsModalOpen} onCloseTabsModal={() => setTabsModalOpen(false)}
        menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)}
        bookmarksOpen={bookmarksOpen} onCloseBookmarks={() => setBookmarksOpen(false)}
        historyOpen={historyOpen} onCloseHistory={() => setHistoryOpen(false)}
        mediaSheetOpen={mediaSheetOpen} onCloseMediaSheet={() => setMediaSheetOpen(false)}
        addDialOpen={addDialOpen} onCloseAddDial={() => setAddDialOpen(false)}
        siteInfoOpen={siteInfoOpen} onCloseSiteInfo={() => setSiteInfoOpen(false)}
        longPressLink={longPressLink} onCloseLongPressLink={() => setLongPressLink(null)}
        onToggleAdblock={nav.toggleAdblock} onUpdatePrefs={nav.updatePrefs} onAddSpeedDial={nav.addSpeedDial}
        onRemoveCosmeticRule={(h, s) => { storage.removeCosmeticBlock(h, s); activeTab && webViewRefs.current[activeTab.id]?.reload(); onNotify('Removed hidden ad rule'); }}
        onRemoveBlockedDomain={(d) => { storage.removeDomainBlock(d); onNotify(`Unblocked ${d}`); }}
        onImportCustomAdRules={storage.importAdRules}
        onToggleDesktopMode={nav.toggleDesktopMode}
        onSelectTab={(id) => {
          lastIntentionalNavRef.current = Date.now();
          setActiveTabId(id);
        }}
        onOpenNewTab={nav.openNewTab}
        onCloseTab={nav.closeTab} onCloseAllTabs={nav.closeAllTabs}
        onReloadTab={() => activeTab && webViewRefs.current[activeTab.id]?.reload()}
        onClearSiteData={() => {
          if (!activeTab) return;
          webViewRefs.current[activeTab.id]?.injectJavaScript(
            'try{localStorage.clear();sessionStorage.clear();document.cookie.split(";").forEach(function(c){document.cookie=c.replace(/^ +/,"").replace(/=.*/,"=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/");});}catch(e){};true;'
          );
          webViewRefs.current[activeTab.id]?.reload();
          onNotify('Cleared site storage & reloaded');
        }}
        onToggleBookmark={() => { Haptics.selectionAsync().catch(() => {}); storage.toggleBookmark(); }}
        onOpenBookmarks={() => setBookmarksOpen(true)} onOpenHistory={() => setHistoryOpen(true)}
        onOpenFind={() => setFindOpen(true)} onNavigateTab={nav.navigateTab}
        onRemoveBookmark={storage.removeBookmark} onClearHistory={storage.clearHistory}
        onLaunchPlayer={onLaunchPlayer} onStartDownload={onStartDownload} onNotify={onNotify}
      />
    </View>
  );
});
