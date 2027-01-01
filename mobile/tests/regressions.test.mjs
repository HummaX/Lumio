import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { emitModalToast, subscribeModalToast } from '../src/services/modalToastBus.ts';
import { buildAdblockAndSnifferScript } from '../src/services/adblock.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(MOBILE_ROOT, 'src');

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(MOBILE_ROOT, relPath), 'utf8');
}

function listTsxFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

test('Regression: zero raw <Modal> usages outside LumioModal.tsx', () => {
  const allowed = path.normalize(path.join(SRC_ROOT, 'components', 'ui', 'LumioModal.tsx'));
  const offenders = [];

  for (const file of listTsxFiles(SRC_ROOT)) {
    if (path.normalize(file) === allowed) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/<Modal\b/.test(text) || /<\/Modal>/.test(text)) {
      offenders.push(path.relative(MOBILE_ROOT, file));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Found raw <Modal> outside LumioModal.tsx (must use LumioModal or SafeBottomSheet): ${offenders.join(', ')}`
  );
});

test('Regression: LumioModal enforces SafeAreaProvider, >=48dp Android nav clearance, and in-modal toasts', () => {
  const src = readMobileFile('src/components/ui/LumioModal.tsx');
  assert.match(src, /<SafeAreaProvider\b/, 'LumioModal must wrap children in SafeAreaProvider');
  assert.match(src, /useAndroidSafeInsets\(/, 'LumioModal must read Android safe insets');
  assert.match(src, /Math\.max\(insets\.bottom,\s*48\)/, 'LumioModal must enforce >=48dp Android bottom clearance');
  assert.match(src, /subscribeModalToast\(/, 'LumioModal must subscribe to modalToastBus');
});

test('Regression: modals without internal inset padding pass safeEdges="bottom" on LumioModal', () => {
  const mustHaveSafeBottom = [
    'src/components/UpdatePromptModal.tsx',
    'src/components/browser/DialEditorModal.tsx',
    'src/components/cinema/CinemaQuickPreviewModal.tsx',
    'src/screens/DiscoverScreen.tsx',
  ];

  for (const rel of mustHaveSafeBottom) {
    const src = readMobileFile(rel);
    assert.match(
      src,
      /<LumioModal[\s\S]*?safeEdges="bottom"/,
      `${rel} has no internal useAndroidSafeInsets() and must set safeEdges="bottom" on <LumioModal>`
    );
  }
});

test('Regression: modalToastBus delivers to subscribers, ignores blanks, and cleans up on unsubscribe', () => {
  const received = [];
  const unsub = subscribeModalToast((msg) => received.push(msg));

  emitModalToast('');
  emitModalToast('   ');
  emitModalToast('Queued 4 videos for subtitles');
  unsub();
  emitModalToast('Should not arrive after unsubscribe');

  assert.deepEqual(received, ['Queued 4 videos for subtitles']);
});

test('Regression: App.tsx wires emitModalToast in notify and passes !vaultOpen to every tab screen isActive', () => {
  const src = readMobileFile('src/App.tsx');
  assert.match(src, /emitModalToast\(msg\)/, 'App.tsx notify() must emit to modalToastBus so toasts show inside modals');

  const isActiveLines = src
    .split(/\r?\n/)
    .map((line, idx) => ({ line: line.trim(), num: idx + 1 }))
    .filter(({ line }) => /\bisActive=\{/.test(line));

  assert.ok(isActiveLines.length >= 5, `Expected at least 5 tab isActive props in App.tsx, found ${isActiveLines.length}`);
  for (const { line, num } of isActiveLines) {
    assert.match(
      line,
      /!vaultOpen/,
      `App.tsx line ${num} isActive prop is missing !vaultOpen guard: ${line}`
    );
  }
});

test('Regression: native Android plugin provides setWebViewsPaused and setImmersiveMode across Dialog windows', () => {
  const src = [
    readMobileFile('plugins/withNativeAdblock.js'),
    readMobileFile('plugins/android-src/CCBrowserBridgeModule.kt'),
  ].join('\n');

  assert.match(src, /fun setWebViewsPaused\(paused:\s*Boolean\)/, 'Missing native setWebViewsPaused method');
  assert.match(src, /v\.onPause\(\)/, 'setWebViewsPaused must call WebView.onPause()');
  assert.match(src, /v\.onResume\(\)/, 'setWebViewsPaused must call WebView.onResume()');

  assert.match(src, /fun setImmersiveMode\(enabled:\s*Boolean\)/, 'Missing native setImmersiveMode method');
  assert.match(
    src,
    /BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE/,
    'setImmersiveMode must use transient sticky immersive bars on Android'
  );
  assert.match(
    src,
    /ReactModalHostView/,
    'Native plugin must walk public ReactModalHostView.dialog windows (Android 15/16 safe without hidden API reflection)'
  );
  assert.match(
    src,
    /LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS/,
    'setImmersiveMode must extend video into display cutouts on Android 11+'
  );
  assert.match(
    src,
    /isNavigationBarContrastEnforced\s*=\s*false/,
    'setImmersiveMode must disable Android nav bar contrast scrim'
  );
  assert.match(
    src,
    /windowLayoutInDisplayCutoutMode/,
    'withAndroidStyles must set windowLayoutInDisplayCutoutMode on AppTheme'
  );
  assert.match(
    src,
    /WindowManagerGlobal/,
    'Native plugin must retain WindowManagerGlobal fallback for non-React dialogs on Android <= 14'
  );
});

test('Regression: browser window.open never emits OPEN_TAB (always BLOCKED_REDIRECT)', () => {
  for (const enabled of [true, false]) {
    const script = buildAdblockAndSnifferScript(enabled);
    const windowOpenMatch = script.match(/window\.open\s*=\s*function[\s\S]*?\n\s*\};/);
    assert.ok(windowOpenMatch, `Could not locate window.open override in script (adblock=${enabled})`);
    const body = windowOpenMatch[0];
    assert.doesNotMatch(
      body,
      /['"]OPEN_TAB['"]/,
      `window.open override (adblock=${enabled}) must NEVER emit OPEN_TAB (causes popup ad tabs on play tap)`
    );
    assert.match(
      body,
      /['"]BLOCKED_REDIRECT['"]/,
      `window.open override (adblock=${enabled}) must report BLOCKED_REDIRECT instead`
    );
  }
});

test('Regression: Browser tab switch, backgrounding, unmount, and close kill WebView audio', () => {
  const browserScreen = readMobileFile('src/screens/BrowserScreen.tsx');
  assert.match(browserScreen, /nativeBrowserBridge\.setWebViewsPaused\(/, 'BrowserScreen must call native setWebViewsPaused');
  assert.match(browserScreen, /AppState\.addEventListener\('change'/, 'BrowserScreen must listen to AppState backgrounding');
  assert.match(browserScreen, /PAUSE_WEBVIEW_MEDIA_JS/, 'BrowserScreen must inject PAUSE_WEBVIEW_MEDIA_JS when inactive');
  assert.match(browserScreen, /KILL_WEBVIEW_MEDIA_JS/, 'BrowserScreen must inject KILL_WEBVIEW_MEDIA_JS on unmount');

  const webTabView = readMobileFile('src/components/browser/BrowserWebTabView.tsx');
  assert.match(webTabView, /KILL_WEBVIEW_MEDIA_JS/, 'BrowserWebTabView must kill media on unmount');
  assert.match(webTabView, /stopLoading\(\)/, 'BrowserWebTabView must call stopLoading() on unmount');

  const navHook = readMobileFile('src/components/browser/useBrowserNavigation.ts');
  assert.match(navHook, /KILL_WEBVIEW_MEDIA_JS/, 'useBrowserNavigation must kill media on tab close / closeAllTabs');
  assert.match(navHook, /stopLoading\(\)/, 'useBrowserNavigation must call stopLoading() on tab close / closeAllTabs');
});

test('Regression: CinemaVideoPlayer enforces immersive fullscreen, portrait detection, and non-absoluteFill safe frame', () => {
  const player = readMobileFile('src/components/CinemaVideoPlayer.tsx');
  assert.match(player, /useState\(\(\)\s*=>\s*!isPortraitVideoRequest\(request\)\)/, 'CinemaVideoPlayer must initialize orientation from isPortraitVideoRequest');
  assert.match(player, /nativeBrowserBridge\.setImmersiveMode\(immersive\)/, 'CinemaVideoPlayer must toggle native immersive mode');
  assert.match(player, /nativeBrowserBridge\.setImmersiveMode\(false\)/, 'CinemaVideoPlayer must always restore system bars on cleanup');
  assert.match(player, /onShow=\{\(\) => \{[\s\S]*?setImmersiveMode\(true\)/, 'CinemaVideoPlayer must re-apply immersive mode on Modal onShow');
  assert.match(player, /onCycleAspect=/, 'CinemaVideoPlayer must expose 1-tap Fit/Fill/Stretch aspect toggle on HUD');

  const safeFrameBlock = player.match(/<PlayerSafeFrame[\s\S]*?<VideoView/);
  assert.ok(safeFrameBlock, 'CinemaVideoPlayer must wrap VideoView inside PlayerSafeFrame');
  assert.doesNotMatch(
    safeFrameBlock[0],
    /StyleSheet\.absoluteFill/,
    'Outer video container inside PlayerSafeFrame must NOT use StyleSheet.absoluteFill (breaks Pixel 10 safe-area padding)'
  );
  const safeFrameDecl = player.match(/const PlayerSafeFrame[\s\S]*?\n\};/);
  assert.ok(safeFrameDecl, 'PlayerSafeFrame component must exist');
  assert.doesNotMatch(
    safeFrameDecl[0],
    /paddingLeft:\s*insets\.left|paddingRight:\s*insets\.right/,
    'PlayerSafeFrame must NOT inset VideoView horizontally (causes letterboxed cutout/nav bars in fullscreen)'
  );
});

test('Regression: Landscape Transcript drawer pads right edge and keeps Sync to video pill above nav bar', () => {
  const transcript = readMobileFile('src/components/player/PlayerTranscriptPanel.tsx');
  assert.match(transcript, /paddingRight:\s*Math\.max\(insets\.right/, 'Landscape transcript drawer must apply right safe-area padding');
  assert.match(transcript, /insets\.bottom/, 'Transcript panel must apply bottom safe-area clearance');
  assert.match(transcript, /Sync to video/, 'Transcript panel must keep the Sync to video pill');
});

test('Regression: Vault modal renders visible feedback for bulk actions and ServerNotifications auto-marks seen', () => {
  const vault = readMobileFile('src/components/VaultVideosModal.tsx');
  assert.match(vault, /showInModalToast=\{false\}/, 'VaultVideosModal uses its own dock-aware toast pill');
  assert.match(vault, /vaultToast/, 'VaultVideosModal must render visible in-modal toast feedback');

  const notifs = readMobileFile('src/components/ServerNotificationsModal.tsx');
  assert.match(notifs, /markServerNotificationsRead|mark.*Read|seen/i, 'ServerNotificationsModal must auto-mark notifications as read when opened');
  assert.match(notifs, /Animated\.timing\(unreadGlow/, 'ServerNotificationsModal must animate unread notifications fading to seen one by one');

  const adblockScript = readMobileFile('src/services/adblock/injectedAdblockJs.ts');
  assert.match(adblockScript, /HTMLAnchorElement\.prototype\.click/, 'Browser popup guard must intercept synthetic anchor.click() popups and ask before opening');
  assert.match(adblockScript, /HTMLFormElement\.prototype\.submit/, 'Browser popup guard must intercept target=_blank form submits');
});

test('Regression: downloadManager only bundles offline transcripts on completed downloads (including native)', () => {
  const dm = readMobileFile('src/services/downloadManager.ts');
  const httpFailBranch = dm.match(/if \(status < 200 \|\| status >= 300\) \{[\s\S]*?return;\s*\}/);
  assert.ok(httpFailBranch, 'HTTP non-2xx failure branch must exist in downloadManager.ts');
  assert.doesNotMatch(
    httpFailBranch[0],
    /autoBundleTranscriptForItem/,
    'Failed HTTP downloads must not bundle offline transcripts'
  );
  const interruptedBranch = dm.match(/error:\s*'Download interrupted before completion'[\s\S]*?\}\s*\)\s*\.catch/);
  assert.ok(interruptedBranch, 'Interrupted download failure branch must exist in downloadManager.ts');
  assert.doesNotMatch(
    interruptedBranch[0],
    /autoBundleTranscriptForItem/,
    'Interrupted failed downloads must not bundle offline transcripts'
  );
  const nativeSuccessBranch = dm.match(/if \(snap\.status === 'successful'\) \{[\s\S]*?if \(snap\.status === 'failed'\)/);
  assert.ok(nativeSuccessBranch, 'Native DownloadManager success branch must exist in downloadManager.ts');
  assert.match(
    nativeSuccessBranch[0],
    /status:\s*'completed'[\s\S]*?autoBundleTranscriptForItem\(item\.id\)/,
    'Completed native downloads must bundle offline transcripts'
  );
});

test('Regression: GenerateSubtitlesSheet and PlayerTranscriptPanel stabilize callbacks and handle SSE eviction', () => {
  const sheet = readMobileFile('src/components/GenerateSubtitlesSheet.tsx');
  assert.match(sheet, /onTracksUpdatedRef/, 'GenerateSubtitlesSheet must store onTracksUpdated in a ref to prevent fetch loops');
  assert.match(sheet, /notificationsVersion/, 'GenerateSubtitlesSheet must subscribe to notificationsVersion');
  assert.match(sheet, /sawLiveSseJobRef/, 'GenerateSubtitlesSheet must detect SSE job eviction');
  assert.match(sheet, /effectiveActiveJob/, 'GenerateSubtitlesSheet must gate controls on effectiveActiveJob');

  const panel = readMobileFile('src/components/player/PlayerTranscriptPanel.tsx');
  assert.match(panel, /onTracksLoaded\?\.\(list\)/, 'PlayerTranscriptPanel.fetchTracks must notify parent via onTracksLoaded');
  assert.match(panel, /notificationsVersion/, 'PlayerTranscriptPanel must subscribe to notificationsVersion');
  assert.match(panel, /sawLiveSseJobRef/, 'PlayerTranscriptPanel must detect SSE job eviction');
});

test('Regression: Browser modals use useAndroidSafeInsets, navigation guards syncScreenAwake & intentional nav, and DetectedVideos pauses WebViews', () => {
  const browserModalsDir = path.join(SRC_ROOT, 'components', 'browser');
  for (const file of listTsxFiles(browserModalsDir)) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      text,
      /\buseSafeAreaInsets\b/,
      `${path.relative(MOBILE_ROOT, file)} must use useAndroidSafeInsets instead of raw useSafeAreaInsets`
    );
  }

  const nav = readMobileFile('src/components/browser/useBrowserNavigation.ts');
  assert.match(nav, /closeAllTabs[\s\S]*?p\.syncScreenAwake\(\)/, 'closeAllTabs must syncScreenAwake');
  assert.match(nav, /closeTab[\s\S]*?p\.syncScreenAwake\(\)/, 'closeTab must syncScreenAwake');
  assert.match(nav, /toggleDesktopMode[\s\S]*?lastIntentionalNavRef\.current\s*=\s*Date\.now\(\)/, 'toggleDesktopMode must mark intentional navigation');
  assert.match(nav, /omniboxFocused[\s\S]*?onDismissExtraOverlay/, 'BackHandler must dismiss omnibox and extra overlays');

  const detected = readMobileFile('src/components/browser/DetectedVideosSheet.tsx');
  assert.match(detected, /nativeBrowserBridge\.setWebViewsPaused\(true\)/, 'DetectedVideosSheet must pause WebViews before launching native player');
});

test('Regression: Non-admin users never see VPN status, lock suite & Play Next are removed, and main-page Vault Lock remains', () => {
  const header = readMobileFile('src/components/cinema/CinemaHeader.tsx');
  assert.match(header, /\{isAdmin \? \([\s\S]*?vpnQuickPill/, 'VPN pill in CinemaHeader must be strictly gated behind isAdmin');
  assert.match(header, /canVault && onOpenVault/, 'Main-page Vault Lock button must remain in CinemaHeader');
  assert.match(header, /<UserAvatar\b/, 'CinemaHeader must render UserAvatar');

  const lib = readMobileFile('src/components/cinema/useCinemaLibrary.ts');
  assert.match(lib, /if \(!isAdmin\) return;/, 'useCinemaLibrary must not poll VPN/admin telemetry for non-admins');

  const settings = readMobileFile('src/components/AccountSettingsModal.tsx');
  assert.doesNotMatch(settings, /Panic Gesture|App Lock|Recents Blackout|Open Private Vault|Secret Web Vault|Shuffle Avatar/i);
  assert.match(settings, /Shared Cache/, 'AccountSettingsModal must display Shared Cache quota info');

  const appSrc = readMobileFile('src/App.tsx');
  assert.doesNotMatch(appSrc, /AppLockOverlay|securityLock|triggerPanic|setSecureWindow|findNextEpisode/);
  assert.equal(fs.existsSync(path.join(SRC_ROOT, 'components', 'AppLockOverlay.tsx')), false);
  assert.equal(fs.existsSync(path.join(SRC_ROOT, 'utils', 'securityLock.ts')), false);

  const player = readMobileFile('src/components/CinemaVideoPlayer.tsx');
  assert.doesNotMatch(player, /NextEpisodeOverlay|nextCountdown|nextDismissed/);
  assert.match(player, /const resolvedSubtitleSource = useMemo\(/, 'CinemaVideoPlayer must memoize resolvedSubtitleSource to prevent 4 req/sec listSubtitles loop');
  assert.match(player, /canOpenTranscript=\{aiSubtitleTracks\.length > 0 \|\| Boolean\(resolvedSubtitleSource/, 'CinemaVideoPlayer must allow opening Transcript to generate subtitles');

  const rgFeed = readMobileFile('src/components/RgFeedModal.tsx');
  assert.match(rgFeed, /useAndroidSafeInsets\(/, 'RgFeedModal must use useAndroidSafeInsets for Android 3-button nav clearance');
  assert.doesNotMatch(rgFeed, /\buseSafeAreaInsets\b/, 'RgFeedModal must not use raw useSafeAreaInsets');

  const drive = readMobileFile('src/screens/DriveScreen.tsx');
  assert.match(drive, /BackHandler\.addEventListener\('hardwareBackPress'/, 'DriveScreen must handle Android hardware Back for folder breadcrumbs & multi-select');
});

test('Regression: Mobile player supports 2-finger pinch-to-zoom Fit/Fill and persisted Compact/Normal/Large caption sizes', () => {
  const responder = readMobileFile('src/components/player/buildPlayerPanResponder.ts');
  assert.match(responder, /getPinchDistance/, 'buildPlayerPanResponder must compute 2-finger pinch distance');
  assert.match(responder, /touches\.length >= 2/, 'buildPlayerPanResponder must detect 2-finger pinch touches');
  assert.match(responder, /onPinchAspect\?\.\(1\)/, 'Pinch out must switch to Fill (index 1)');
  assert.match(responder, /onPinchAspect\?\.\(0\)/, 'Pinch in must switch to Fit (index 0)');

  const player = readMobileFile('src/components/CinemaVideoPlayer.tsx');
  assert.match(player, /CAPTION_SIZE_STORAGE_KEY/, 'CinemaVideoPlayer must persist caption size in AsyncStorage');
  assert.match(player, /handlePinchAspect/, 'CinemaVideoPlayer must wire handlePinchAspect to usePlayerGestures');
  assert.match(player, /captionSize=\{captionSize\}/, 'CinemaVideoPlayer must pass captionSize to HUD and AudioSubtitlesOverlay');

  const overlays = readMobileFile('src/components/PlayerOverlays.tsx');
  assert.match(overlays, /CAPTION SIZE/, 'AudioSubtitlesOverlay must render CAPTION SIZE selector');
  assert.match(overlays, /CAPTION_SIZE_OPTIONS/, 'AudioSubtitlesOverlay must map CAPTION_SIZE_OPTIONS');

  const hud = readMobileFile('src/components/player/PlayerHudOverlay.tsx');
  assert.match(hud, /captionSize = 'normal'/, 'PlayerHudOverlay must accept captionSize prop');
  assert.match(hud, /captionScale/, 'PlayerHudOverlay must scale captionFontSize by captionScale');
});

test('Regression: Mobile auth persists rotating refresh token and deduplicates concurrent 401 refreshes', () => {
  const storage = readMobileFile('src/services/authStorage.ts');
  assert.match(storage, /export function getRefreshToken\(/, 'authStorage must export getRefreshToken');
  assert.match(storage, /export async function updateAuthTokens\(/, 'authStorage must export updateAuthTokens');
  assert.match(storage, /refreshToken:\s*_refreshToken/, 'authStorage must persist refreshToken in AsyncStorage');

  const apiSrc = readMobileFile('src/services/api.ts');
  assert.match(apiSrc, /let _refreshInFlight:\s*Promise<boolean>\s*\|\s*null\s*=\s*null/, 'api.ts must coalesce concurrent refreshes via _refreshInFlight');
  assert.match(apiSrc, /X-Auth-Token-Mode':\s*'mobile'/, 'api.ts must opt into mobile JSON refresh tokens');
  assert.match(apiSrc, /const refreshed = await tryRefreshMobileToken\(\);[\s\S]*?return request<T>\(path, options, true\);/, 'api.ts must retry once after successful refresh');
  assert.match(apiSrc, /\/api\/auth\/logout[\s\S]*?refresh_token:\s*refreshTok/, 'api.ts logout must send refresh_token for server-side revocation');
});

test('Regression: Offline videos play locally without internet loading telemetry, 120Hz refresh rate is unlocked, and Save to Cloud lives on downloads', () => {
  const player = readMobileFile('src/components/CinemaVideoPlayer.tsx');
  assert.match(player, /const showCornerTelemetry =\s*!isLocalFile/, 'Offline local videos must never show network corner telemetry');
  assert.match(player, /const effectiveBufferedSec = isLocalFile\s*\?\s*displayDuration/, 'Offline local videos must treat full duration as locally available');
  assert.match(player, /isBuffering=\{isLocalFile \? false : isBuffering\}/, 'Offline local videos must never render buffering spinner');

  const hud = readMobileFile('src/components/player/PlayerHudOverlay.tsx');
  assert.match(hud, /!isLocalFile && \(request\.isCloudStream \|\| isBuffering\)/, 'PlayerHudOverlay must hide % loaded text on offline local files');

  const engine = readMobileFile('src/components/player/usePlayerEngine.ts');
  assert.match(engine, /minBufferForPlayback:\s*0\.1/, 'Local offline files must use minimal instant-start disk buffer');
  assert.match(engine, /if \(isLocalFileRef\.current\) \{[\s\S]*?setClientSpeedBps/, 'Local offline files must not compute fake network speed');

  const nativeKotlin = fs.readFileSync(
    path.join(SRC_ROOT, '..', 'plugins', 'android-src', 'CCBrowserBridgeModule.kt'),
    'utf8'
  );
  assert.match(nativeKotlin, /fun enableHighRefreshRate\(/, 'Android bridge must expose enableHighRefreshRate for 120Hz displays');
  assert.match(nativeKotlin, /preferredDisplayModeId/, 'Android bridge must select highest supported Display.Mode refresh rate');

  const appSrc = readMobileFile('src/App.tsx');
  assert.match(appSrc, /nativeBrowserBridge\.enableHighRefreshRate\(\)/, 'App.tsx must enable high refresh rate on mount/resume');
  assert.match(appSrc, /Save to Cloud/, 'App.tsx must show Save to Cloud action when a phone download starts');
  assert.match(appSrc, /downloadCloudPrompt/, 'App.tsx must wire downloadCloudPrompt state');

  const detected = readMobileFile('src/components/browser/DetectedVideosSheet.tsx');
  assert.doesNotMatch(detected, /onSaveVideoToCloud\(item, false\)/, 'DetectedVideosSheet must not show per-item Cloud button on sniffed rows');

  const downloads = readMobileFile('src/screens/DownloadsScreen.tsx');
  assert.match(downloads, /handleSaveDownloadToCloud/, 'DownloadsScreen must expose Save to Cloud on active/completed phone downloads');
  assert.match(downloads, /api\.uploadLocalFile\(/, 'Completed phone downloads must upload the verified local file to server');

  const cinemaLib = readMobileFile('src/components/cinema/useCinemaLibrary.ts');
  assert.doesNotMatch(cinemaLib, /excludeSource:\s*'GDRIVE'/, 'Mobile Library must not hide LOCAL_READY Drive-backed movies');
  assert.match(cinemaLib, /REMOTE_ONLY/, 'Mobile Library should only filter out REMOTE_ONLY un-downloaded Drive items');
});

test('Regression: Roadmap is removed from mobile settings while Web Roadmap & API Docs keep sticky sidebars and zero third-party Asana naming', () => {
  const settings = readMobileFile('src/components/AccountSettingsModal.tsx');
  assert.doesNotMatch(settings, /DocsRoadmapModal/, 'AccountSettingsModal must not import or render DocsRoadmapModal on mobile');
  assert.doesNotMatch(settings, /Roadmap &amp; API Docs/, 'AccountSettingsModal must not expose Roadmap entry on mobile');
  assert.ok(!fs.existsSync(path.join(SRC_ROOT, 'components', 'DocsRoadmapModal.tsx')), 'DocsRoadmapModal.tsx must be removed from mobile');

  const cinemaHeader = readMobileFile('src/components/cinema/CinemaHeader.tsx');
  assert.match(cinemaHeader, /userSettingsBtn/, 'CinemaHeader must render the polished userSettingsBtn');
  assert.match(cinemaHeader, /userSettingsGearBadge/, 'CinemaHeader must render settings gear badge on user avatar button');

  const repoRoot = path.resolve(SRC_ROOT, '..', '..');
  const webRoadmap = fs.readFileSync(path.join(repoRoot, 'frontend', 'src', 'components', 'docs', 'RoadmapView.tsx'), 'utf8');
  const webDocs = fs.readFileSync(path.join(repoRoot, 'frontend', 'src', 'components', 'docs', 'DocsPage.tsx'), 'utf8');
  const webCss = fs.readFileSync(path.join(repoRoot, 'frontend', 'src', 'index.css'), 'utf8');
  const webData = fs.readFileSync(path.join(repoRoot, 'frontend', 'src', 'components', 'docs', 'roadmapData.ts'), 'utf8');

  assert.doesNotMatch(webRoadmap, /asana/i, 'RoadmapView.tsx must contain zero Asana references');
  assert.doesNotMatch(webDocs, /asana/i, 'DocsPage.tsx must contain zero Asana references');
  assert.doesNotMatch(webCss, /asana/i, 'index.css must contain zero Asana references');
  assert.match(webRoadmap, /lg:sticky/, 'RoadmapView must pin its left sidebar on desktop');
  assert.match(webDocs, /sticky top-14/, 'DocsPage must pin its left sidebar on desktop');
  const webApiWorkbench = fs.readFileSync(path.join(repoRoot, 'frontend', 'src', 'components', 'docs', 'ApiWorkbench.tsx'), 'utf8');
  assert.match(webApiWorkbench, /lg:sticky/, 'ApiWorkbench must pin its left API Domains sidebar on desktop');
  assert.doesNotMatch(webApiWorkbench, /asana/i, 'ApiWorkbench.tsx must contain zero Asana references');
  const spaHtml = fs.readFileSync(path.join(repoRoot, 'frontend', 'spa.html'), 'utf8');
  assert.doesNotMatch(spaHtml, /<body[^>]*overflow-x-hidden/, 'spa.html body must use overflow-x-clip so position:sticky sidebars stay pinned');
  assert.doesNotMatch(webCss, /html\s*\{[^}]*overflow-x:\s*hidden/, 'index.css html must use overflow-x: clip so position:sticky sidebars stay pinned');
  const seedMatches = webData.match(/\['rm-q[1-4]-m\d+-\d+'/g) || [];
  assert.ok(seedMatches.length >= 140, `Expected at least 140 seeded roadmap items, found ${seedMatches.length}`);
});

test('Regression: RG section enforces AbortController timeouts, feed LRU cache, corrupt-file eviction, stable slide callbacks, back-swipe mount & hold-to-2x speed', () => {
  const redgifsSvc = readMobileFile('src/services/redgifs.ts');
  assert.match(redgifsSvc, /AbortController/, 'redgifs.ts must support AbortController cancellation & timeouts');
  assert.match(redgifsSvc, /peekCachedRgFeed/, 'redgifs.ts must provide bounded LRU feed caching');
  assert.match(redgifsSvc, /inflightFeedRequests/, 'redgifs.ts must coalesce identical concurrent GET feed calls');

  const preloadSvc = readMobileFile('src/services/rgPreloadCache.ts');
  assert.match(preloadSvc, /const MAX_CONCURRENT = 2;/, 'rgPreloadCache must cap concurrent downloads to 2 to protect active stream');
  assert.match(preloadSvc, /evict\(url\?: string\)/, 'rgPreloadCache must expose evict() for corrupt local cache files');
  assert.match(preloadSvc, /failedUntil/, 'rgPreloadCache must apply cooldown to failing CDN URLs');

  const feedActions = readMobileFile('src/components/rg/useRgFeedActions.ts');
  assert.match(feedActions, /favoriteIdsRef\.current/, 'useRgFeedActions must read favoriteIds via ref for stable RgSlide callbacks');
  assert.match(feedActions, /followedRef\.current/, 'useRgFeedActions must read followedCreators via ref for stable RgSlide callbacks');

  const feedModal = readMobileFile('src/components/RgFeedModal.tsx');
  assert.match(feedModal, /Math\.abs\(index - activeIndex\) <= 1/, 'RgFeedModal must keep prev+active+next slides mounted for instant back-swipe');
  assert.match(feedModal, /const renderSlide = useCallback/, 'RgFeedModal must memoize renderSlide');

  const activePlayer = readMobileFile('src/components/rg/useRgActivePlayer.ts');
  assert.match(activePlayer, /rgPreloadCache\.evict\(streamUrlRef\.current\)/, 'useRgActivePlayer must evict corrupt local file:// cache and retry network');
  assert.match(activePlayer, /player\.playbackRate = active \? 2\.0 : 1\.0/, 'useRgActivePlayer must support 2x fast-forward playbackRate');

  const activeVideo = readMobileFile('src/components/rg/RgActiveVideo.tsx');
  assert.match(activeVideo, /onLongPress=\{handleLongPress\}/, 'RgActiveVideo must wire hold-to-2x long press');
  assert.match(activeVideo, /2× Fast/, 'RgActiveVideo must render 2x Fast speed indicator pill');

  const rgScreen = readMobileFile('src/screens/RGScreen.tsx');
  assert.match(rgScreen, /const renderGridItem = useCallback/, 'RGScreen must memoize renderGridItem');
  assert.doesNotMatch(rgScreen, /getItemLayout=/, 'RGScreen multi-column FlatList with dynamic header must NOT use getItemLayout (causes twitching & mismatched taps)');
  assert.doesNotMatch(rgScreen, /removeClippedSubviews/, 'RGScreen grid must NOT enable removeClippedSubviews on Android (causes misrouted taps)');
  assert.match(rgScreen, /st\.displayedItems\.findIndex\(\(x\) => x\.id === itemId\)/, 'RGScreen must resolve live item index by itemId on tap');
  assert.match(rgScreen, /handleStartLounge[\s\S]*?handleOpenFeedIndex\(0/, 'RGScreen Lounge launch must pre-warm rgPreloadCache');

  const rgState = readMobileFile('src/components/rg/useRgFeedState.ts');
  assert.match(rgState, /loadingMoreRef\.current/, 'useRgFeedState must guard onEndReached appends synchronously with loadingMoreRef');

  const feedHelpers = readMobileFile('src/components/rg/rgFeedHelpers.ts');
  assert.match(feedHelpers, /MAX_FOLLOWED_CREATORS = 12/, 'Following feed must load up to 12 followed creators in batches');
});

test('Regression: Browser opens new link tabs in background, preloads silently, throttles progress & memoizes chrome bars', () => {
  const navSrc = readMobileFile('src/components/browser/useBrowserNavigation.ts');
  assert.match(navSrc, /opts\?: \{ background\?: boolean \}/, 'openNewTab must accept opts.background');
  assert.match(navSrc, /if \(opts\?\.background && !isNewTabUrl\(url\)\)[\s\S]*?onBackgroundTabOpened\?\.\(nt\);\s*return;/, 'background openNewTab must not switch activeTabId');

  const ctxModals = readMobileFile('src/components/browser/BrowserContextModals.tsx');
  assert.match(ctxModals, /onOpenNewTab\(u, false, \{ background: true \}\)/, 'Long-press Open in new tab must open in background');
  assert.match(ctxModals, /onOpenNewTab\(u, true, \{ background: true \}\)/, 'Long-press Open in private tab must open in background');

  const mediaActions = readMobileFile('src/components/browser/useBrowserMediaActions.ts');
  assert.match(mediaActions, /OPEN_TAB[\s\S]*?openNewTab\(targetUrl, Boolean\(curTab\?\.isPrivate\), \{ background: true \}\)/, 'Web OPEN_TAB bridge message must open in background');

  const screenSrc = readMobileFile('src/screens/BrowserScreen.tsx');
  assert.match(screenSrc, /if \(!changed\) return prev;/, 'updateTab must guard against duplicate patches with shallow equality');
  assert.match(screenSrc, /nav\.openNewTab\(t, Boolean\(activeTab\?\.isPrivate\), \{ background: true \}\)/, 'BlockedRedirectToast Bg Tab action must open in background');
  assert.match(screenSrc, /Opened in background · \{bgTabNotice\.host\}/, 'BrowserScreen must render background-tab confirmation toast with Switch button');
  assert.match(screenSrc, /setRecentTabOrder\(\(prev\) =>/, 'Opening a background tab must promote it into recentTabOrder so it preloads silently');
  assert.doesNotMatch(screenSrc, /onGoHome=\{\(\) => nav\.navigateTab/, 'BrowserWebTabView must receive stable onNavigateTab instead of inline arrow');
  assert.match(screenSrc, /const handleStopOrReload = useCallback/, 'BrowserScreen must memoize BrowserTopBar callbacks');
  assert.match(screenSrc, /const handleGoBack = useCallback/, 'BrowserScreen must memoize BrowserBottomBar callbacks');

  const webTab = readMobileFile('src/components/browser/BrowserWebTabView.tsx');
  assert.match(webTab, /Math\.abs\(next - lastProgressRef\.current\) < 0\.08/, 'BrowserWebTabView must throttle onLoadProgress updates');
  assert.match(webTab, /mediaPlaybackRequiresUserAction=\{!isCurrent\}/, 'Background WebViews must require user gesture for media playback');
  assert.match(webTab, /androidLayerType="hardware"/, 'WebView must enable Android hardware acceleration');
  assert.match(webTab, /cacheEnabled/, 'WebView must enable HTTP disk/memory caching');

  const topBar = readMobileFile('src/components/browser/BrowserChromeBars.tsx');
  assert.match(topBar, /export const BrowserTopBar:[\s\S]*?React\.memo\(/, 'BrowserTopBar must be wrapped in React.memo');

  const bottomBar = readMobileFile('src/components/browser/BrowserBottomBar.tsx');
  assert.match(bottomBar, /export const BrowserBottomBar:[\s\S]*?React\.memo\(/, 'BrowserBottomBar must be wrapped in React.memo');
  assert.match(bottomBar, /Animated\.spring\(badgeScale/, 'BrowserBottomBar tab counter must animate on background tab open');

  const blockedToast = readMobileFile('src/components/browser/BlockedRedirectToast.tsx');
  assert.match(blockedToast, /POPUP BLOCKED/, 'BlockedRedirectToast must render polished POPUP BLOCKED header');
  assert.match(blockedToast, /<ExternalLink size=\{12\.5\} color="#ffffff"/, 'BlockedRedirectToast Open button icon must match crisp white text');
  assert.match(screenSrc, /compactDlInnerRing/, 'BrowserScreen download FAB must render polished teal inner ring');
});

test('Regression: Mobile A-to-Z fixes (resumeDownload, Clear Private Tabs, SSE 401 refresh, bg redirect isolation, transcript polling, KeepScreenOn modal & safe insets)', () => {
  const dlSrc = readMobileFile('src/services/downloadManager.ts');
  assert.match(dlSrc, /Transition out of 'paused' immediately/, 'resumeDownload must transition paused items before post-await guard');
  assert.match(dlSrc, /!resumeData && startOffset === 0/, 'Resumed downloads must not delete partial files on transient HTTP errors');
  assert.match(dlSrc, /this\.autoBundleTranscriptForItem\(id\);\s*this\.promoteQueuedDownloads\(\);/, 'Fast-path resume completion must bundle offline transcripts');

  const navSrc = readMobileFile('src/components/browser/useBrowserNavigation.ts');
  assert.match(navSrc, /p\.tabsRef\.current = remaining;\s*p\.setTabs\(remaining\);/, 'closeTab must update tabsRef synchronously so Clear Private Tabs removes all tabs');

  const sseSrc = readMobileFile('src/services/transferStream.ts');
  assert.match(sseSrc, /handleUnauthorizedStream/, 'transferStream must refresh auth token on HTTP 401 instead of permanently idling');

  const webTab = readMobileFile('src/components/browser/BrowserWebTabView.tsx');
  assert.match(webTab, /if \(isCurrent\) showBlockedRedirectBanner\(u\);/, 'Background tab redirects must not hijack foreground toast');

  const panelSrc = readMobileFile('src/components/player/PlayerTranscriptPanel.tsx');
  assert.match(panelSrc, /onFlashBannerRef\.current/, 'PlayerTranscriptPanel must store onFlashBanner in a ref so 5s fallback timer is not reset at 12.5Hz');

  const apiSrc = readMobileFile('src/services/api.ts');
  assert.match(apiSrc, /export async function refreshAuthToken/, 'api.ts must export refreshAuthToken');
  assert.match(apiSrc, /fetchWithAuthAndTimeout/, 'fetchSubtitleText and fetchThumbnailsVtt must share 401 refresh and timeout');
  assert.doesNotMatch(apiSrc, /getRoadmapState/, 'Dead mobile roadmap API methods must be removed');

  const ktBridge = readMobileFile('plugins/android-src/CCBrowserBridgeModule.kt');
  assert.match(ktBridge, /fun setKeepScreenOn[\s\S]*?collectAllAppWindows\(activity\)/, 'setKeepScreenOn must cover Modal Dialog windows');
  const ktSvc = readMobileFile('plugins/android-src/CCDownloadService.kt');
  assert.match(ktSvc, /var desiredActive: Boolean = false/, 'CCDownloadService must guard fast-finish races with desiredActive');

  const appSrc = readMobileFile('src/App.tsx');
  assert.match(appSrc, /setDownloadCloudPrompt\(null\)/, 'resetSessionState must clear downloadCloudPrompt on logout');
  assert.match(appSrc, /DownloadCloudPromptBar/, 'downloadCloudPrompt must use useAndroidSafeInsets for 3-button nav clearance');
});
