import React from 'react';

interface AnimatedPrismLoaderProps {
  label?: string;
  sublabel?: string;
  badge?: string;
  progressPct?: number;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Out-of-the-box floating 3D Lumio Prism cinema hologram loader.
 * Zero boxy card — floating transparent vector prism with counter-rotating orbital light arcs,
 * staggered cinema sonar pulses, and ambient chromatic glow.
 */
export const AnimatedPrismLoader: React.FC<AnimatedPrismLoaderProps> = ({
  label = 'Loading Video',
  sublabel,
  badge,
  progressPct,
  size = 'md',
}) => {
  const stageClass =
    size === 'sm' ? 'w-16 h-16' : size === 'lg' ? 'w-28 h-28' : 'w-24 h-24';
  const logoClass =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-14 h-14' : 'w-11 h-11';
  const clampedPct =
    typeof progressPct === 'number' && progressPct > 0
      ? Math.max(8, Math.min(100, Math.round(progressPct)))
      : null;

  return (
    <div className="flex flex-col items-center justify-center gap-3 select-none">
      <div className={`relative flex items-center justify-center ${stageClass}`}>
        {/* Breathing chromatic prism halo */}
        <div
          aria-hidden="true"
          className="dc-prism-aura absolute -inset-3 rounded-full bg-gradient-to-tr from-indigo-500/40 via-sky-400/35 to-rose-500/35 blur-2xl"
        />

        {/* Expanding cinema sonar rings */}
        <span
          aria-hidden="true"
          className="dc-prism-sonar absolute inset-0 rounded-full border border-sky-400/55"
        />
        <span
          aria-hidden="true"
          className="dc-prism-sonar dc-prism-sonar-delay absolute inset-0 rounded-full border border-violet-400/45"
        />

        {/* Outer clockwise laser-cyan/indigo orbital arc */}
        <span
          aria-hidden="true"
          className="dc-prism-orbit-cw absolute inset-0 rounded-full border-[2.5px] border-transparent border-t-sky-400 border-r-indigo-400 drop-shadow-[0_0_8px_rgba(56,189,248,0.75)]"
        />

        {/* Inner counter-clockwise rose/violet orbital arc */}
        <span
          aria-hidden="true"
          className="dc-prism-orbit-ccw absolute inset-[10px] rounded-full border-[2px] border-transparent border-b-rose-400 border-l-violet-400 drop-shadow-[0_0_8px_rgba(244,63,94,0.65)]"
        />

        {/* Floating transparent vector Lumio Prism logo */}
        <img
          src="/static/favicon.svg?v=11"
          alt="Loading Lumio"
          draggable={false}
          className={`dc-prism-float relative z-10 object-contain drop-shadow-[0_0_18px_rgba(99,102,241,0.85)] ${logoClass}`}
        />
      </div>

      {(label || sublabel || badge || clampedPct !== null) && (
        <div className="flex flex-col items-center text-center gap-1 max-w-[280px]">
          <div className="flex items-center justify-center gap-2">
            {label && (
              <p className="text-[13.5px] font-display font-bold text-white tracking-tight [text-shadow:0_2px_12px_rgba(0,0,0,0.95)]">
                {label}
              </p>
            )}
            {badge && (
              <span className="px-1.5 py-0.5 rounded-full bg-sky-400/15 border border-sky-300/35 text-[9.5px] font-mono font-bold uppercase tracking-wider text-sky-200 backdrop-blur-md">
                {badge}
              </span>
            )}
          </div>
          {sublabel && (
            <p className="text-[11px] font-mono text-sky-100/90 [text-shadow:0_1px_10px_rgba(0,0,0,0.95)] truncate max-w-full">
              {sublabel}
            </p>
          )}
          <div className="mt-1.5 w-32 h-[3px] rounded-full bg-white/15 overflow-hidden relative shadow-[0_0_12px_rgba(56,189,248,0.45)]">
            {clampedPct !== null ? (
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sky-400 via-indigo-400 to-rose-400 transition-all duration-300"
                style={{ width: `${clampedPct}%` }}
              />
            ) : (
              <div className="dc-buffer-shimmer absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-transparent via-sky-300 to-transparent" />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
