import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  ModalProps,
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { subscribeModalToast } from '../../services/modalToastBus';
import { useAndroidSafeInsets } from '../../utils/safeArea';
import { FONTS } from '../../theme/typography';

export interface LumioModalProps extends ModalProps {
  /**
   * Controls automatic safe-area padding inside the Modal DialogWindow:
   * - 'none': children manage their own safe-area padding (still wrapped in SafeAreaProvider + in-modal toast)
   * - 'bottom': automatically pads bottom above Pixel 10 3-button / gesture nav bar
   * - 'all': automatically pads both top status bar and bottom nav bar
   */
  safeEdges?: 'none' | 'bottom' | 'all';
  /** Extra bottom offset (in dp) for the in-modal floating toast pill (e.g. when a floating dock is visible). */
  toastBottomOffset?: number;
  /** Set false to suppress the automatic in-modal toast pill inside this modal. */
  showInModalToast?: boolean;
  /** Optional style for the inner SafeAreaProvider container. */
  providerStyle?: StyleProp<ViewStyle>;
  /** Optional style for the safe-area wrapper view when safeEdges !== 'none'. */
  safeContainerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

const LumioModalContent: React.FC<{
  visible: boolean;
  safeEdges: 'none' | 'bottom' | 'all';
  toastBottomOffset: number;
  showInModalToast: boolean;
  safeContainerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}> = ({
  visible,
  safeEdges,
  toastBottomOffset,
  showInModalToast,
  safeContainerStyle,
  children,
}) => {
  const insets = useAndroidSafeInsets();
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible || !showInModalToast) {
      setToastMsg(null);
      return;
    }
    const unsub = subscribeModalToast((msg) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setToastMsg(msg);
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        tension: 150,
        friction: 15,
        useNativeDriver: true,
      }).start();
      timerRef.current = setTimeout(() => {
        setToastMsg(null);
      }, 3400);
    });
    return () => {
      unsub();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [visible, showInModalToast, anim]);

  const safeBottom = Platform.OS === 'android' ? Math.max(insets.bottom, 48) : insets.bottom;
  const edgeStyle: ViewStyle | undefined =
    safeEdges === 'all'
      ? { paddingTop: insets.top, paddingBottom: safeBottom }
      : safeEdges === 'bottom'
      ? { paddingBottom: safeBottom }
      : undefined;

  return (
    <View style={[styles.fill, edgeStyle, safeContainerStyle]} pointerEvents="box-none">
      {children}
      {showInModalToast && toastMsg ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toast,
            {
              bottom: Math.max(insets.bottom + 18, 56) + toastBottomOffset,
              opacity: anim,
              transform: [
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [16, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <Text style={styles.toastText}>{toastMsg}</Text>
        </Animated.View>
      ) : null}
    </View>
  );
};

/**
 * Unified Lumio Modal shell for Android 15/16 (Pixel 10) edge-to-edge safety.
 * Guarantees SafeAreaProvider context, nav-bar bottom clearance, and visible in-modal toasts
 * so no modal can ever hide toasts behind its DialogWindow or clip controls under system bars.
 */
export const LumioModal: React.FC<LumioModalProps> = ({
  visible = false,
  statusBarTranslucent = true,
  safeEdges = 'none',
  toastBottomOffset = 0,
  showInModalToast = true,
  providerStyle,
  safeContainerStyle,
  children,
  ...rest
}) => {
  return (
    <Modal
      visible={visible}
      statusBarTranslucent={statusBarTranslucent}
      {...rest}
    >
      <SafeAreaProvider initialMetrics={initialWindowMetrics} style={[styles.provider, providerStyle]}>
        <LumioModalContent
          visible={Boolean(visible)}
          safeEdges={safeEdges}
          toastBottomOffset={toastBottomOffset}
          showInModalToast={showInModalToast}
          safeContainerStyle={safeContainerStyle}
        >
          {children}
        </LumioModalContent>
      </SafeAreaProvider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  provider: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  fill: {
    flex: 1,
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '90%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(18,21,28,0.97)',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.52)',
    elevation: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.65,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    zIndex: 999,
  },
  toastText: {
    color: '#f8fafc',
    fontSize: 12,
    fontFamily: FONTS.bold,
    textAlign: 'center',
  },
});
