import { Dimensions, Platform, StatusBar } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';

export interface SafeInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// Remember the highest real top/bottom insets reported by the root Android Activity window.
// Android 15/16 Modal DialogWindows frequently report insets.bottom = 0 even with a 48dp 3-button nav bar.
let rememberedAndroidTop = 0;
let rememberedAndroidBottom = 0;

function estimateAndroidNavBarHeight(statusBarHeight: number): number {
  if (Platform.OS !== 'android') return 0;
  try {
    const win = Dimensions.get('window');
    const scr = Dimensions.get('screen');
    const isPortrait = scr.height >= scr.width;
    if (!isPortrait) return 0;
    const diff = Math.round(scr.height - win.height - statusBarHeight);
    if (diff >= 16 && diff <= 96) return diff;
    const rawDiff = Math.round(scr.height - win.height);
    if (rawDiff >= 24 && rawDiff <= 96) return rawDiff;
  } catch {
    // ignore
  }
  return 0;
}

/**
 * Android 15/16 (Pixel 10) edge-to-edge safe-area helper.
 * Guarantees accurate top/bottom insets even inside secondary React Native Modal windows
 * and with Android 3-button navigation bars (~48dp).
 */
export function useAndroidSafeInsets(): SafeInsets {
  const insets = useSafeAreaInsets();
  const initInsets = initialWindowMetrics?.insets;
  const androidStatusBar = Platform.OS === 'android' ? Number(StatusBar.currentHeight || 0) : 0;

  const isPortrait = (() => {
    try {
      const scr = Dimensions.get('screen');
      return scr.height >= scr.width;
    } catch {
      return true;
    }
  })();

  if (Platform.OS === 'android') {
    if (insets.top > rememberedAndroidTop) rememberedAndroidTop = insets.top;
    if (isPortrait && insets.bottom > rememberedAndroidBottom) rememberedAndroidBottom = insets.bottom;
    if (initInsets) {
      if (initInsets.top > rememberedAndroidTop) rememberedAndroidTop = initInsets.top;
      if (isPortrait && initInsets.bottom > rememberedAndroidBottom) rememberedAndroidBottom = initInsets.bottom;
    }
  }

  const estimatedNav = isPortrait ? estimateAndroidNavBarHeight(androidStatusBar) : 0;
  const knownPortraitBottom = Math.max(insets.bottom, rememberedAndroidBottom, initInsets?.bottom || 0, estimatedNav);
  const fallbackBottom =
    Platform.OS === 'android'
      ? isPortrait
        ? knownPortraitBottom >= 24
          ? knownPortraitBottom
          : 48
        : Math.max(insets.bottom, 16)
      : 0;

  return {
    top: Math.max(insets.top, androidStatusBar, isPortrait ? rememberedAndroidTop : 0),
    bottom: Math.max(insets.bottom, fallbackBottom),
    left: insets.left,
    right: insets.right,
  };
}
