import React, { useMemo } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Eye, Flame, Heart, Volume2 } from 'lucide-react-native';
import { formatDuration } from '../../utils/format';
import { formatCompactCount, getRgMediaHeaders, RgGifItem } from '../../utils/redgifsParser';
import { LinearFade } from '../ui/LinearFade';
import { RG_ACCENT, rgScreenStyles as styles } from './rgScreenStyles';

const TOP_SCRIM_COLORS = ['rgba(9, 10, 14, 0.52)', 'rgba(9, 10, 14, 0)'] as const;
const TOP_SCRIM_STYLE = { bottom: '68%' } as const;
const BOTTOM_SCRIM_COLORS = ['rgba(9, 10, 14, 0)', 'rgba(9, 10, 14, 0.62)', 'rgba(9, 10, 14, 0.94)'] as const;
const BOTTOM_SCRIM_STYLE = { top: '42%' } as const;
const COMPACT_BOTTOM_SCRIM = ['rgba(9, 10, 14, 0)', 'rgba(9, 10, 14, 0.88)'] as const;
const COMPACT_BOTTOM_STYLE = { top: '56%' } as const;

const CREATOR_DOT_PALETTE = [
  { bg: 'rgba(240, 106, 106, 0.28)', border: 'rgba(240, 106, 106, 0.55)', text: '#fecdd3' },
  { bg: 'rgba(45, 212, 191, 0.24)', border: 'rgba(45, 212, 191, 0.5)', text: '#99f6e4' },
  { bg: 'rgba(167, 139, 250, 0.26)', border: 'rgba(167, 139, 250, 0.5)', text: '#ddd6fe' },
  { bg: 'rgba(56, 189, 248, 0.24)', border: 'rgba(56, 189, 248, 0.5)', text: '#bae6fd' },
  { bg: 'rgba(251, 191, 36, 0.22)', border: 'rgba(251, 191, 36, 0.48)', text: '#fde68a' },
] as const;

function creatorTint(handle: string) {
  let hash = 0;
  for (let i = 0; i < handle.length; i += 1) {
    hash = (hash * 31 + handle.charCodeAt(i)) | 0;
  }
  return CREATOR_DOT_PALETTE[Math.abs(hash) % CREATOR_DOT_PALETTE.length];
}

interface RgGridCardProps {
  item: RgGifItem;
  index: number;
  isFavorited: boolean;
  cardWidth: number;
  posterHeight: number;
  compact?: boolean;
  onOpen: (index: number, itemId: string) => void;
  onToggleFavorite: (item: RgGifItem) => void;
  onSelectCreator: (userName: string) => void;
}

export const RgGridCard = React.memo<RgGridCardProps>(
  ({
    item,
    index,
    isFavorited,
    cardWidth,
    posterHeight,
    compact = false,
    onOpen,
    onToggleFavorite,
    onSelectCreator,
  }) => {
    const poster = item.posterUrl || item.thumbnailUrl;
    const posterSource = useMemo(
      () => (poster ? { uri: poster, headers: getRgMediaHeaders() } : null),
      [poster]
    );
    const durationText = formatDuration(item.duration) || '0:05';
    const initialChar = (item.userName || 'R').charAt(0).toUpperCase();
    const dotTint = useMemo(() => creatorTint(item.userName || 'rg'), [item.userName]);

    return (
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={() => onOpen(index, item.id)}
        style={[
          styles.card,
          compact && styles.cardCompact,
          isFavorited && styles.cardFavorited,
          { width: cardWidth, height: posterHeight },
        ]}
      >
        {posterSource ? (
          <Image
            source={posterSource}
            style={styles.posterImg}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={item.id}
            transition={120}
          />
        ) : (
          <View style={styles.posterFallback}>
            <Flame size={compact ? 20 : 26} color="#475569" />
          </View>
        )}

        {!compact && <LinearFade colors={TOP_SCRIM_COLORS} style={TOP_SCRIM_STYLE} />}
        <LinearFade
          colors={compact ? COMPACT_BOTTOM_SCRIM : BOTTOM_SCRIM_COLORS}
          style={compact ? COMPACT_BOTTOM_STYLE : BOTTOM_SCRIM_STYLE}
        />

        {compact ? (
          <View style={styles.cardBottomCompact}>
            <View style={styles.durBadge}>
              <Text style={styles.durBadgeText}>{durationText}</Text>
            </View>
            {isFavorited ? (
              <View style={styles.compactHeartDot}>
                <Heart size={10} color={RG_ACCENT.primary} fill={RG_ACCENT.primary} />
              </View>
            ) : item.hasAudio ? (
              <View style={styles.audioBadge}>
                <Volume2 size={9.5} color="#f8fafc" />
              </View>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.cardTopRow}>
              <View style={styles.topLeftBadges}>
                {item.hdUrl ? (
                  <View style={styles.hdBadge}>
                    <Text style={styles.hdBadgeText}>HD</Text>
                  </View>
                ) : null}
                {item.hasAudio ? (
                  <View style={styles.audioBadge}>
                    <Volume2 size={10.5} color="#2dd4bf" />
                  </View>
                ) : null}
              </View>

              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onToggleFavorite(item);
                }}
                hitSlop={8}
                style={[styles.favCornerBtn, isFavorited && styles.favCornerBtnActive]}
                accessibilityLabel={isFavorited ? 'Remove from saved' : 'Save clip'}
              >
                <Heart
                  size={13.5}
                  color={isFavorited ? RG_ACCENT.primary : '#f8fafc'}
                  fill={isFavorited ? RG_ACCENT.primary : 'none'}
                />
              </TouchableOpacity>
            </View>

            <View style={styles.cardBottomOverlay}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectCreator(item.userName);
                }}
                style={styles.cardCreatorHit}
                hitSlop={4}
              >
                <View
                  style={[
                    styles.cardCreatorDot,
                    { backgroundColor: dotTint.bg, borderColor: dotTint.border },
                  ]}
                >
                  <Text style={[styles.cardCreatorDotText, { color: dotTint.text }]}>
                    {initialChar}
                  </Text>
                </View>
                <Text numberOfLines={1} style={styles.cardCreator}>
                  @{item.userName}
                </Text>
              </TouchableOpacity>

              <View style={styles.cardMetaRow}>
                {item.tags[0] ? (
                  <Text numberOfLines={1} style={styles.cardTagText}>
                    #{item.tags[0]}
                  </Text>
                ) : (
                  <View />
                )}

                <View style={styles.cardStatsGroup}>
                  <View style={styles.viewsInline}>
                    <Eye size={10} color="#cbd5e1" />
                    <Text style={styles.viewsInlineText}>{formatCompactCount(item.views)}</Text>
                  </View>
                  <View style={styles.durBadge}>
                    <Text style={styles.durBadgeText}>{durationText}</Text>
                  </View>
                </View>
              </View>
            </View>
          </>
        )}
      </TouchableOpacity>
    );
  }
);
