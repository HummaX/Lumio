import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ban, ExternalLink, Layers, ShieldAlert, X } from 'lucide-react-native';
import { FONTS } from '../../theme/typography';

interface BlockedRedirectToastProps {
  host: string;
  url?: string;
  hasMediaFab: boolean;
  onBlock: () => void;
  onAllow: () => void;
  onOpenNewTab?: () => void;
  onDismiss: () => void;
}

const tapHaptic = () => Haptics.selectionAsync().catch(() => {});

export const BlockedRedirectToast: React.FC<BlockedRedirectToastProps> = ({
  host,
  url,
  hasMediaFab,
  onBlock,
  onAllow,
  onOpenNewTab,
  onDismiss,
}) => {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(18)).current;

  useEffect(() => {
    opacity.setValue(0);
    translateY.setValue(18);
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 190, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, tension: 175, friction: 16, useNativeDriver: true }),
    ]).start();
  }, [host, url, opacity, translateY]);

  const cleanPath = (() => {
    if (!url) return '';
    try {
      const parsed = new URL(url);
      return parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    } catch {
      return '';
    }
  })();

  return (
    <Animated.View
      style={[
        styles.wrap,
        hasMediaFab && styles.wrapWithFab,
        { opacity, transform: [{ translateY }] },
      ]}
    >
      <View style={styles.card}>
        <View style={styles.topRow}>
          <View style={styles.iconCircle}>
            <ShieldAlert size={16} color="#fbbf24" />
          </View>
          <View style={styles.textCol}>
            <View style={styles.eyebrowRow}>
              <View style={styles.eyebrowDot} />
              <Text style={styles.eyebrow}>POPUP BLOCKED</Text>
            </View>
            <Text style={styles.host} numberOfLines={1}>
              {host}
              {cleanPath ? <Text style={styles.pathText}>{cleanPath}</Text> : null}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => {
              tapHaptic();
              onDismiss();
            }}
            style={styles.closeBtn}
            hitSlop={8}
            activeOpacity={0.75}
            accessibilityLabel="Dismiss"
          >
            <X size={14} color="#94a3b8" />
          </TouchableOpacity>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            onPress={() => {
              tapHaptic();
              onBlock();
            }}
            style={styles.blockBtn}
            activeOpacity={0.8}
            accessibilityLabel={`Block ${host}`}
          >
            <Ban size={12.5} color="#fca5a5" />
            <Text style={styles.blockText}>Block</Text>
          </TouchableOpacity>
          {onOpenNewTab ? (
            <TouchableOpacity
              onPress={() => {
                tapHaptic();
                onOpenNewTab();
              }}
              style={styles.newTabBtn}
              activeOpacity={0.8}
              accessibilityLabel={`Open ${host} in background tab`}
            >
              <Layers size={12.5} color="#5eead4" />
              <Text style={styles.newTabText}>Bg Tab</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => {
              tapHaptic();
              onAllow();
            }}
            style={styles.allowBtn}
            activeOpacity={0.82}
            accessibilityLabel={`Allow ${host}`}
          >
            <ExternalLink size={12.5} color="#ffffff" />
            <Text style={styles.allowText}>Open</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 14,
    zIndex: 25,
  },
  wrapWithFab: {
    right: 76,
  },
  card: {
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: 'rgba(12, 15, 22, 0.97)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000',
    shadowOpacity: 0.58,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  eyebrowDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#fbbf24',
  },
  eyebrow: {
    color: '#fcd34d',
    fontSize: 9.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 0.9,
  },
  host: {
    color: '#f8fafc',
    fontSize: 12.5,
    fontFamily: FONTS.bold,
  },
  pathText: {
    color: '#64748b',
    fontFamily: FONTS.medium,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  blockBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.34)',
  },
  blockText: {
    color: '#fecaca',
    fontSize: 11.5,
    fontFamily: FONTS.extrabold,
  },
  newTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.38)',
  },
  newTabText: {
    color: '#99f6e4',
    fontSize: 11.5,
    fontFamily: FONTS.extrabold,
  },
  allowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: '#f06a6a',
  },
  allowText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontFamily: FONTS.extrabold,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
