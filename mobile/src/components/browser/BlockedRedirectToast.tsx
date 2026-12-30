import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ban, ExternalLink, PlusSquare, ShieldAlert, X } from 'lucide-react-native';

interface BlockedRedirectToastProps {
  host: string;
  url?: string;
  hasMediaFab: boolean;
  onBlock: () => void;
  onAllow: () => void;
  onOpenNewTab?: () => void;
  onDismiss: () => void;
}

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
  const translateY = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    opacity.setValue(0);
    translateY.setValue(16);
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, tension: 165, friction: 15, useNativeDriver: true }),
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
            <Text style={styles.eyebrow}>OPEN POPUP?</Text>
            <Text style={styles.host} numberOfLines={1}>
              {host}
              {cleanPath ? <Text style={styles.pathText}>{cleanPath}</Text> : null}
            </Text>
          </View>
          <TouchableOpacity onPress={onDismiss} style={styles.closeBtn} hitSlop={8} accessibilityLabel="Dismiss">
            <X size={14} color="#94a3b8" />
          </TouchableOpacity>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity onPress={onBlock} style={styles.blockBtn} activeOpacity={0.8} accessibilityLabel={`Block ${host}`}>
            <Ban size={11.5} color="#fecaca" />
            <Text style={styles.blockText}>Block</Text>
          </TouchableOpacity>
          {onOpenNewTab ? (
            <TouchableOpacity onPress={onOpenNewTab} style={styles.newTabBtn} activeOpacity={0.8} accessibilityLabel={`Open ${host} in background tab`}>
              <PlusSquare size={11.5} color="#99f6e4" />
              <Text style={styles.newTabText}>Bg Tab</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onAllow} style={styles.allowBtn} activeOpacity={0.8} accessibilityLabel={`Allow ${host}`}>
            <ExternalLink size={11.5} color="#090a0c" />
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
    right: 64,
  },
  card: {
    gap: 9,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: 'rgba(13, 16, 26, 0.97)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.38)',
    shadowColor: '#000',
    shadowOpacity: 0.56,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 11,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(251, 191, 36, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  eyebrow: {
    color: '#fcd34d',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  host: {
    color: '#f8fafc',
    fontSize: 12.5,
    fontWeight: '700',
  },
  pathText: {
    color: '#94a3b8',
    fontWeight: '500',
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
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.42)',
  },
  blockText: {
    color: '#fecaca',
    fontSize: 11.5,
    fontWeight: '800',
  },
  newTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.42)',
  },
  newTabText: {
    color: '#99f6e4',
    fontSize: 11.5,
    fontWeight: '800',
  },
  allowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: '#f06a6a',
  },
  allowText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '800',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
