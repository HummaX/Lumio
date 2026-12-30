import React, { useEffect, useRef } from 'react';
import { Animated, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ChevronLeft, ChevronRight, Ellipsis, House } from 'lucide-react-native';
import { BrowserTab } from '../../types';
import { browserBottomStyles as bStyles } from './browserBottomStyles';

interface BrowserBottomBarProps {
  activeTab: BrowserTab | undefined;
  tabCount: number;
  onGoBack: () => void;
  onGoForward: () => void;
  onGoHome: () => void;
  onOpenTabs: () => void;
  onQuickNewTab?: () => void;
  onOpenMenu: () => void;
}

const tapHaptic = () => Haptics.selectionAsync().catch(() => {});

export const BrowserBottomBar: React.FC<BrowserBottomBarProps> = React.memo(({
  activeTab,
  tabCount,
  onGoBack,
  onGoForward,
  onGoHome,
  onOpenTabs,
  onQuickNewTab,
  onOpenMenu,
}) => {
  const prevCountRef = useRef(tabCount);
  const badgeScale = useRef(new Animated.Value(1)).current;

  // Tactile spring pop whenever a background tab is opened so the user sees the count increment cleanly
  useEffect(() => {
    if (tabCount > prevCountRef.current) {
      Animated.sequence([
        Animated.spring(badgeScale, { toValue: 1.32, friction: 4, tension: 220, useNativeDriver: true }),
        Animated.spring(badgeScale, { toValue: 1, friction: 5, tension: 180, useNativeDriver: true }),
      ]).start();
    }
    prevCountRef.current = tabCount;
  }, [tabCount, badgeScale]);

  return (
    <View style={[bStyles.bottomBar, activeTab?.isPrivate && bStyles.bottomBarPrivate]}>
      <TouchableOpacity
        style={bStyles.bottomBtn}
        disabled={!activeTab?.canGoBack}
        onPress={() => {
          tapHaptic();
          onGoBack();
        }}
        accessibilityLabel="Back"
      >
        <ChevronLeft size={22} color={activeTab?.canGoBack ? '#f8fafc' : '#475569'} />
      </TouchableOpacity>
      <TouchableOpacity
        style={bStyles.bottomBtn}
        disabled={!activeTab?.canGoForward}
        onPress={() => {
          tapHaptic();
          onGoForward();
        }}
        accessibilityLabel="Forward"
      >
        <ChevronRight size={22} color={activeTab?.canGoForward ? '#f8fafc' : '#475569'} />
      </TouchableOpacity>
      <TouchableOpacity
        style={bStyles.bottomBtn}
        onPress={() => {
          tapHaptic();
          onGoHome();
        }}
        accessibilityLabel="Home"
      >
        <House size={20} color="#e2e8f0" />
      </TouchableOpacity>
      <TouchableOpacity
        style={bStyles.bottomBtn}
        onPress={() => {
          tapHaptic();
          onOpenTabs();
        }}
        onLongPress={() => {
          if (!onQuickNewTab) return;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          onQuickNewTab();
        }}
        accessibilityLabel="Open tabs (long-press for new tab)"
      >
        <Animated.View
          style={[
            bStyles.tabCountSquare,
            activeTab?.isPrivate && { borderColor: '#c084fc', backgroundColor: 'rgba(192,132,252,0.14)' },
            { transform: [{ scale: badgeScale }] },
          ]}
        >
          <Text style={[bStyles.tabCountSquareText, activeTab?.isPrivate && { color: '#e9d5ff' }]}>
            {tabCount > 99 ? '99+' : tabCount}
          </Text>
        </Animated.View>
      </TouchableOpacity>
      <TouchableOpacity
        style={bStyles.bottomBtn}
        onPress={() => {
          tapHaptic();
          onOpenMenu();
        }}
        accessibilityLabel="Browser menu"
      >
        <Ellipsis size={21} color="#e2e8f0" />
      </TouchableOpacity>
    </View>
  );
});
