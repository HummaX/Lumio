import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { FONTS, TABULAR_NUMS } from '../../theme/typography';

const PRISM_ICON = require('../../../assets/brand-prism.png');

interface AnimatedPrismLoaderProps {
  label?: string;
  sublabel?: string;
  progressPct?: number;
  size?: number;
}

/**
 * Out-of-the-box floating 3D Lumio Prism cinema buffering loader.
 * Zero boxy container — pure floating hologram with dual counter-rotating orbital arcs,
 * staggered projector sonar pulses, and a gently breathing/tilting transparent prism emblem.
 * 100% native-driver animated for 60fps playback smoothness.
 */
export const AnimatedPrismLoader: React.FC<AnimatedPrismLoaderProps> = ({
  label = 'Buffering...',
  sublabel,
  progressPct,
  size = 96,
}) => {
  const spinOuter = useRef(new Animated.Value(0)).current;
  const spinInner = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(0)).current;
  const sonarA = useRef(new Animated.Value(0)).current;
  const sonarB = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const outerAnim = Animated.loop(
      Animated.timing(spinOuter, {
        toValue: 1,
        duration: 1850,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const innerAnim = Animated.loop(
      Animated.timing(spinInner, {
        toValue: 1,
        duration: 2450,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const breatheAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, {
          toValue: 1,
          duration: 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(breathe, {
          toValue: 0,
          duration: 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    const sonarAnimA = Animated.loop(
      Animated.timing(sonarA, {
        toValue: 1,
        duration: 2100,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })
    );
    const sonarAnimB = Animated.loop(
      Animated.sequence([
        Animated.delay(1050),
        Animated.timing(sonarB, {
          toValue: 1,
          duration: 2100,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ])
    );

    outerAnim.start();
    innerAnim.start();
    breatheAnim.start();
    sonarAnimA.start();
    sonarAnimB.start();

    return () => {
      outerAnim.stop();
      innerAnim.stop();
      breatheAnim.stop();
      sonarAnimA.stop();
      sonarAnimB.stop();
    };
  }, [spinOuter, spinInner, breathe, sonarA, sonarB]);

  const outerRotate = spinOuter.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const innerRotate = spinInner.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const prismScale = breathe.interpolate({ inputRange: [0, 1], outputRange: [0.93, 1.07] });
  const prismFloat = breathe.interpolate({ inputRange: [0, 1], outputRange: [3, -4] });
  const prismTilt = breathe.interpolate({ inputRange: [0, 1], outputRange: ['-4deg', '4deg'] });
  const auraOpacity = breathe.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.72] });

  const sonarAScale = sonarA.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1.65] });
  const sonarAOpacity = sonarA.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.55, 0] });
  const sonarBScale = sonarB.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1.65] });
  const sonarBOpacity = sonarB.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.45, 0] });

  const innerSize = Math.round(size * 0.78);
  const logoSize = Math.round(size * 0.48);
  const clampedPct = typeof progressPct === 'number' ? Math.max(8, Math.min(100, Math.round(progressPct))) : null;

  return (
    <View style={styles.wrap} pointerEvents="none">
      <View style={[styles.stage, { width: size, height: size }]}>
        {/* Ambient breathing indigo/cyan aura */}
        <Animated.View
          style={[
            styles.aura,
            {
              width: size * 1.12,
              height: size * 1.12,
              borderRadius: size * 0.56,
              opacity: auraOpacity,
              transform: [{ scale: prismScale }],
            },
          ]}
        />

        {/* Staggered expanding cinema sonar rings */}
        <Animated.View
          style={[
            styles.sonarRing,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderColor: 'rgba(56, 189, 248, 0.55)',
              opacity: sonarAOpacity,
              transform: [{ scale: sonarAScale }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.sonarRing,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderColor: 'rgba(168, 85, 247, 0.5)',
              opacity: sonarBOpacity,
              transform: [{ scale: sonarBScale }],
            },
          ]}
        />

        {/* Outer clockwise cyan-indigo orbital light arc */}
        <Animated.View
          style={[
            styles.orbitOuter,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              transform: [{ rotate: outerRotate }],
            },
          ]}
        />

        {/* Inner counter-clockwise rose-violet orbital light arc */}
        <Animated.View
          style={[
            styles.orbitInner,
            {
              width: innerSize,
              height: innerSize,
              borderRadius: innerSize / 2,
              transform: [{ rotate: innerRotate }],
            },
          ]}
        />

        {/* Floating transparent 3D Lumio Prism emblem */}
        <Animated.View
          style={{
            transform: [
              { translateY: prismFloat },
              { scale: prismScale },
              { rotate: prismTilt },
            ],
          }}
        >
          <Image
            source={PRISM_ICON}
            resizeMode="contain"
            style={{ width: logoSize, height: logoSize }}
          />
        </Animated.View>
      </View>

      {Boolean(label) && (
        <View style={styles.captionWrap}>
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
          {Boolean(sublabel) && (
            <Text style={styles.sublabel} numberOfLines={1}>
              {sublabel}
            </Text>
          )}
          {clampedPct !== null && (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${clampedPct}%` }]} />
            </View>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  aura: {
    position: 'absolute',
    backgroundColor: 'rgba(99, 102, 241, 0.28)',
  },
  sonarRing: {
    position: 'absolute',
    borderWidth: 1.4,
  },
  orbitOuter: {
    position: 'absolute',
    borderWidth: 2.6,
    borderColor: 'transparent',
    borderTopColor: '#38bdf8',
    borderRightColor: '#818cf8',
  },
  orbitInner: {
    position: 'absolute',
    borderWidth: 2.2,
    borderColor: 'transparent',
    borderBottomColor: '#fb7185',
    borderLeftColor: '#a855f7',
  },
  captionWrap: {
    alignItems: 'center',
    gap: 4,
    maxWidth: 270,
  },
  label: {
    color: '#f8fafc',
    fontSize: 13.5,
    fontFamily: FONTS.bold,
    letterSpacing: 0.2,
    textShadowColor: 'rgba(0, 0, 0, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
  },
  sublabel: {
    color: '#bae6fd',
    fontSize: 11,
    fontFamily: FONTS.semibold,
    textShadowColor: 'rgba(0, 0, 0, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
    ...TABULAR_NUMS,
  },
  progressTrack: {
    marginTop: 4,
    width: 126,
    height: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#38bdf8',
  },
});
