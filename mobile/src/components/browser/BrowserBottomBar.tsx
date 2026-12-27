import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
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

export const BrowserBottomBar: React.FC<BrowserBottomBarProps> = ({
  activeTab,
  tabCount,
  onGoBack,
  onGoForward,
  onGoHome,
  onOpenTabs,
  onQuickNewTab,
  onOpenMenu,
}) => (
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
      <ChevronLeft size={22} color={activeTab?.canGoBack ? '#f1f5fb' : '#475569'} />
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
      <ChevronRight size={22} color={activeTab?.canGoForward ? '#f1f5fb' : '#475569'} />
    </TouchableOpacity>
    <TouchableOpacity
      style={bStyles.bottomBtn}
      onPress={() => {
        tapHaptic();
        onGoHome();
      }}
      accessibilityLabel="Home"
    >
      <House size={20} color="#e0f2fe" />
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
      <View style={[bStyles.tabCountSquare, activeTab?.isPrivate && { borderColor: '#c084fc', backgroundColor: 'rgba(192,132,252,0.14)' }]}>
        <Text style={[bStyles.tabCountSquareText, activeTab?.isPrivate && { color: '#e9d5ff' }]}>{tabCount}</Text>
      </View>
    </TouchableOpacity>
    <TouchableOpacity
      style={bStyles.bottomBtn}
      onPress={() => {
        tapHaptic();
        onOpenMenu();
      }}
      accessibilityLabel="Browser menu"
    >
      <Ellipsis size={21} color="#e0f2fe" />
    </TouchableOpacity>
  </View>
);
