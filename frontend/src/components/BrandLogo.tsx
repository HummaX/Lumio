import React from 'react';

interface BrandLogoProps {
  className?: string;
}

/** Razor-sharp transparent Lumio 3D Prism emblem (vector SVG, zero black box, infinite DPI). */
export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'w-5 h-5' }) => {
  return (
    <img
      src="/static/favicon.svg?v=11"
      alt="Lumio"
      draggable={false}
      className={`${className} object-contain select-none drop-shadow-[0_2px_8px_rgba(99,102,241,0.45)]`}
    />
  );
};
