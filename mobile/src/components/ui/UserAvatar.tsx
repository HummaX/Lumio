import React from 'react';
import { StyleSheet, Text, View, ViewStyle } from 'react-native';

export interface MobileAvatarPreset {
  id: string;
  emoji: string;
  label: string;
  bg: string;
  border: string;
}

export const MOBILE_AVATAR_PRESETS: MobileAvatarPreset[] = [
  { id: 'prism-fox', emoji: '🦊', label: 'Fox', bg: 'rgba(249,115,22,0.22)', border: 'rgba(251,146,60,0.52)' },
  { id: 'prism-owl', emoji: '🦉', label: 'Owl', bg: 'rgba(139,92,246,0.24)', border: 'rgba(167,139,250,0.52)' },
  { id: 'prism-cat', emoji: '🐱', label: 'Cat', bg: 'rgba(236,72,153,0.22)', border: 'rgba(244,114,182,0.52)' },
  { id: 'prism-wolf', emoji: '🐺', label: 'Wolf', bg: 'rgba(56,189,248,0.22)', border: 'rgba(56,189,248,0.52)' },
  { id: 'prism-panda', emoji: '🐼', label: 'Panda', bg: 'rgba(16,185,129,0.22)', border: 'rgba(52,211,153,0.52)' },
  { id: 'prism-alien', emoji: '👾', label: 'Pixel', bg: 'rgba(217,70,239,0.22)', border: 'rgba(232,121,249,0.52)' },
  { id: 'prism-astro', emoji: '🧑‍🚀', label: 'Astro', bg: 'rgba(6,182,212,0.22)', border: 'rgba(34,211,238,0.52)' },
  { id: 'prism-bot', emoji: '🤖', label: 'Bot', bg: 'rgba(99,102,241,0.24)', border: 'rgba(129,140,248,0.52)' },
  { id: 'prism-ghost', emoji: '👻', label: 'Phantom', bg: 'rgba(148,163,184,0.22)', border: 'rgba(203,213,225,0.48)' },
  { id: 'prism-dragon', emoji: '🐉', label: 'Dragon', bg: 'rgba(132,204,22,0.22)', border: 'rgba(163,230,53,0.52)' },
  { id: 'prism-octo', emoji: '🐙', label: 'Octo', bg: 'rgba(244,63,94,0.22)', border: 'rgba(251,113,133,0.52)' },
  { id: 'prism-bolt', emoji: '⚡', label: 'Spark', bg: 'rgba(245,158,11,0.24)', border: 'rgba(251,191,36,0.55)' },
];

export function resolveMobileAvatarPreset(avatar?: string | null, seed?: string | null): MobileAvatarPreset {
  const clean = String(avatar || '').trim().toLowerCase();
  const matched = MOBILE_AVATAR_PRESETS.find((p) => p.id === clean);
  if (matched) return matched;
  const s = String(seed || 'lumio').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return MOBILE_AVATAR_PRESETS[hash % MOBILE_AVATAR_PRESETS.length];
}

interface UserAvatarProps {
  avatar?: string | null;
  seed?: string | null;
  size?: number;
  radius?: number;
  style?: ViewStyle;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  avatar,
  seed,
  size = 36,
  radius,
  style,
}) => {
  const preset = resolveMobileAvatarPreset(avatar, seed);
  const borderRadius = radius ?? size / 2;
  const fontSize = Math.round(size * 0.52);

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius,
          backgroundColor: preset.bg,
          borderColor: preset.border,
        },
        style,
      ]}
    >
      <Text style={[styles.emoji, { fontSize }]}>{preset.emoji}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: {
    textAlign: 'center',
  },
});
