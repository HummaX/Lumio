import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { BrandLogo } from './BrandLogo';
import { FONTS } from '../theme/typography';

interface AppSplashIntroProps {
  ready: boolean;
  onFinish: () => void;
}

const MIN_INTRO_MS = 950;

/** Smooth native-driven startup reveal matching the native #090a0b splash background. */
export const AppSplashIntro: React.FC<AppSplashIntroProps> = ({ ready, onFinish }) => {
  const [exiting, setExiting] = useState(false);
  const minElapsedRef = useRef(false);
  const readyRef = useRef(ready);
  const exitStartedRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  readyRef.current = ready;
  onFinishRef.current = onFinish;

  const containerOpacity = useRef(new Animated.Value(1)).current;
  const containerScale = useRef(new Animated.Value(1)).current;
  const ringScale = useRef(new Animated.Value(0.8)).current;
  const ringOpacity = useRef(new Animated.Value(0.65)).current;
  const logoScale = useRef(new Animated.Value(0.68)).current;
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const textTranslateY = useRef(new Animated.Value(14)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;
  const barScaleX = useRef(new Animated.Value(0)).current;

  const tryStartExit = useRef(() => {
    if (exitStartedRef.current || !minElapsedRef.current || !readyRef.current) return;
    exitStartedRef.current = true;
    setExiting(true);
    Animated.parallel([
      Animated.timing(containerOpacity, {
        toValue: 0,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(containerScale, {
        toValue: 1.06,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      onFinishRef.current();
    });
  }).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(ringScale, {
        toValue: 1.65,
        duration: 880,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(ringOpacity, {
        toValue: 0,
        duration: 880,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(logoScale, {
        toValue: 1,
        tension: 64,
        friction: 7,
        useNativeDriver: true,
      }),
      Animated.timing(logoOpacity, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(140),
        Animated.parallel([
          Animated.timing(textTranslateY, {
            toValue: 0,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(textOpacity, {
            toValue: 1,
            duration: 360,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
      Animated.sequence([
        Animated.delay(220),
        Animated.timing(barScaleX, {
          toValue: 1,
          duration: 620,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    ]).start();

    const timer = setTimeout(() => {
      minElapsedRef.current = true;
      tryStartExit();
    }, MIN_INTRO_MS);

    return () => clearTimeout(timer);
  }, [barScaleX, logoOpacity, logoScale, ringOpacity, ringScale, textOpacity, textTranslateY, tryStartExit]);

  useEffect(() => {
    if (ready) {
      tryStartExit();
    }
  }, [ready, tryStartExit]);

  return (
    <Animated.View
      pointerEvents={exiting ? 'none' : 'auto'}
      style={[
        styles.overlay,
        {
          opacity: containerOpacity,
          transform: [{ scale: containerScale }],
        },
      ]}
    >
      <View style={styles.center}>
        <View style={styles.logoStage}>
          <View style={styles.glowAura} />
          <Animated.View
            style={[
              styles.pulseRing,
              {
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.logoCard,
              {
                opacity: logoOpacity,
                transform: [{ scale: logoScale }],
              },
            ]}
          >
            <BrandLogo size={88} />
          </Animated.View>
        </View>

        <Animated.View
          style={[
            styles.wordmarkWrap,
            {
              opacity: textOpacity,
              transform: [{ translateY: textTranslateY }],
            },
          ]}
        >
          <Text style={styles.eyebrow}>YOUR PRIVATE STREAMING VAULT</Text>
          <Text style={styles.title}>Lumio</Text>
          <View style={styles.barTrack}>
            <Animated.View
              style={[
                styles.barFill,
                {
                  transform: [{ scaleX: barScaleX }],
                },
              ]}
            />
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 999,
    elevation: 24,
    backgroundColor: '#05060b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 22,
  },
  logoStage: {
    width: 148,
    height: 148,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glowAura: {
    position: 'absolute',
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: 'rgba(99, 102, 241, 0.22)',
  },
  pulseRing: {
    position: 'absolute',
    width: 108,
    height: 108,
    borderRadius: 32,
    borderWidth: 1.5,
    borderColor: 'rgba(56, 189, 248, 0.52)',
  },
  logoCard: {
    width: 88,
    height: 88,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#05060b',
    borderWidth: 1.2,
    borderColor: 'rgba(148, 163, 255, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#6366f1',
    shadowOpacity: 0.48,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  wordmarkWrap: {
    alignItems: 'center',
    gap: 6,
  },
  eyebrow: {
    fontSize: 10.5,
    fontFamily: FONTS.bold,
    letterSpacing: 2.4,
    color: '#94a3b8',
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 28,
    fontFamily: FONTS.extrabold,
    letterSpacing: -0.4,
    color: '#f1f5fb',
  },
  barTrack: {
    marginTop: 8,
    width: 100,
    height: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 163, 255, 0.2)',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#38bdf8',
  },
});
