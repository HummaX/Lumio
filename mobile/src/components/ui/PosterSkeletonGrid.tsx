import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

interface PosterSkeletonGridProps {
  columns?: 2 | 3;
  count?: number;
  aspectRatio?: number;
  showHero?: boolean;
}

/** Smooth sweeping obsidian shimmer skeleton grid shown while catalogs load. */
export const PosterSkeletonGrid: React.FC<PosterSkeletonGridProps> = React.memo(({
  columns = 2,
  count = 6,
  aspectRatio = 2 / 3,
  showHero = false,
}) => {
  const pulse = useRef(new Animated.Value(0.55)).current;
  const sweep = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.92, duration: 820, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.5, duration: 820, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    const sweepLoop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: 1350,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      })
    );
    pulseLoop.start();
    sweepLoop.start();
    return () => {
      pulseLoop.stop();
      sweepLoop.stop();
    };
  }, [pulse, sweep]);

  const sheenTranslateX = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 260],
  });

  const items = Array.from({ length: count }, (_, i) => i);
  const colWidth = columns === 3 ? '31.4%' : '48.2%';

  return (
    <Animated.View style={[styles.wrap, { opacity: pulse }]}>
      {showHero && (
        <View style={styles.heroCard}>
          <View style={styles.heroBadge} />
          <View style={styles.heroTitle} />
          <View style={styles.heroSub} />
          <View style={styles.heroBtns}>
            <View style={styles.heroBtnPrimary} />
            <View style={styles.heroBtnGhost} />
          </View>
          <Animated.View
            pointerEvents="none"
            style={[styles.sheenBeam, { transform: [{ translateX: sheenTranslateX }, { skewX: '-18deg' }] }]}
          />
        </View>
      )}
      <View style={styles.grid}>
        {items.map((idx) => (
          <View key={idx} style={[styles.card, { width: colWidth }]}>
            <View style={[styles.poster, { aspectRatio }]}>
              <Animated.View
                pointerEvents="none"
                style={[styles.sheenBeam, { transform: [{ translateX: sheenTranslateX }, { skewX: '-18deg' }] }]}
              />
            </View>
            <View style={styles.linePrimary} />
            <View style={styles.lineSecondary} />
          </View>
        ))}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: 'hidden', paddingHorizontal: 14, paddingTop: 10, gap: 16 },
  heroCard: {
    borderRadius: 22,
    backgroundColor: '#14171d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 16,
    gap: 10,
    overflow: 'hidden',
  },
  heroBadge: { width: 108, height: 18, borderRadius: 9, backgroundColor: '#232833' },
  heroTitle: { width: '76%', height: 22, borderRadius: 8, backgroundColor: '#2a303d' },
  heroSub: { width: '54%', height: 14, borderRadius: 7, backgroundColor: '#1d222c' },
  heroBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  heroBtnPrimary: { width: 104, height: 34, borderRadius: 12, backgroundColor: '#2c3342' },
  heroBtnGhost: { width: 84, height: 34, borderRadius: 12, backgroundColor: '#1d222c' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  card: { gap: 7 },
  poster: {
    width: '100%',
    borderRadius: 16,
    backgroundColor: '#14171d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  sheenBeam: {
    position: 'absolute',
    top: -20,
    bottom: -20,
    width: 72,
    backgroundColor: 'rgba(255,255,255,0.065)',
  },
  linePrimary: { width: '82%', height: 12, borderRadius: 6, backgroundColor: '#232833' },
  lineSecondary: { width: '48%', height: 9.5, borderRadius: 5, backgroundColor: '#191d26' },
});
