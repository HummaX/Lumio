import React from 'react';

export interface AvatarPresetMeta {
  id: string;
  emoji: string;
  label: string;
  gradient: string;
  ring: string;
}

export const AVATAR_PRESETS: AvatarPresetMeta[] = [
  { id: 'prism-fox', emoji: '🦊', label: 'Fox', gradient: 'from-orange-500/35 via-amber-500/25 to-rose-500/30', ring: 'border-amber-400/45' },
  { id: 'prism-owl', emoji: '🦉', label: 'Owl', gradient: 'from-violet-500/35 via-indigo-500/25 to-purple-500/30', ring: 'border-violet-400/45' },
  { id: 'prism-cat', emoji: '🐱', label: 'Cat', gradient: 'from-pink-500/35 via-rose-500/25 to-fuchsia-500/30', ring: 'border-pink-400/45' },
  { id: 'prism-wolf', emoji: '🐺', label: 'Wolf', gradient: 'from-sky-500/35 via-blue-500/25 to-indigo-500/30', ring: 'border-sky-400/45' },
  { id: 'prism-panda', emoji: '🐼', label: 'Panda', gradient: 'from-emerald-500/35 via-teal-500/25 to-cyan-500/30', ring: 'border-emerald-400/45' },
  { id: 'prism-alien', emoji: '👾', label: 'Pixel', gradient: 'from-fuchsia-500/35 via-violet-500/25 to-cyan-500/30', ring: 'border-fuchsia-400/45' },
  { id: 'prism-astro', emoji: '🧑‍🚀', label: 'Astro', gradient: 'from-cyan-500/35 via-sky-500/25 to-blue-500/30', ring: 'border-cyan-400/45' },
  { id: 'prism-bot', emoji: '🤖', label: 'Bot', gradient: 'from-indigo-500/35 via-sky-500/25 to-teal-500/30', ring: 'border-indigo-400/45' },
  { id: 'prism-ghost', emoji: '👻', label: 'Phantom', gradient: 'from-slate-400/35 via-violet-500/25 to-sky-500/30', ring: 'border-slate-300/45' },
  { id: 'prism-dragon', emoji: '🐉', label: 'Dragon', gradient: 'from-emerald-500/35 via-lime-500/25 to-teal-500/30', ring: 'border-lime-400/45' },
  { id: 'prism-octo', emoji: '🐙', label: 'Octo', gradient: 'from-rose-500/35 via-purple-500/25 to-indigo-500/30', ring: 'border-rose-400/45' },
  { id: 'prism-bolt', emoji: '⚡', label: 'Spark', gradient: 'from-amber-400/35 via-yellow-500/25 to-orange-500/30', ring: 'border-yellow-400/45' },
];

export function resolveAvatarPreset(avatar?: string | null, seed?: string | null): AvatarPresetMeta {
  const clean = String(avatar || '').trim().toLowerCase();
  const matched = AVATAR_PRESETS.find((p) => p.id === clean);
  if (matched) return matched;
  const s = String(seed || 'lumio').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PRESETS[hash % AVATAR_PRESETS.length];
}

interface UserAvatarProps {
  avatar?: string | null;
  seed?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  rounded?: 'full' | 'xl' | '2xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[13px]',
  sm: 'w-8 h-8 text-base',
  md: 'w-9 h-9 text-lg',
  lg: 'w-14 h-14 text-3xl',
};

const ROUNDED_CLASSES: Record<NonNullable<UserAvatarProps['rounded']>, string> = {
  full: 'rounded-full',
  xl: 'rounded-xl',
  '2xl': 'rounded-2xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  avatar,
  seed,
  size = 'sm',
  rounded = 'full',
  className = '',
}) => {
  const preset = resolveAvatarPreset(avatar, seed);
  return (
    <span
      title={preset.label}
      className={`inline-flex items-center justify-center shrink-0 select-none bg-gradient-to-br ${preset.gradient} border ${preset.ring} shadow-inner ${SIZE_CLASSES[size]} ${ROUNDED_CLASSES[rounded]} ${className}`}
    >
      <span className="leading-none">{preset.emoji}</span>
    </span>
  );
};
