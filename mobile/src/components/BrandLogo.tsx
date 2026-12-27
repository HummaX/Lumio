import React from 'react';
import { Image } from 'react-native';

const PRISM_ICON = require('../../assets/brand-prism.png');

interface BrandLogoProps {
  size?: number;
  color?: string;
}

/** Transparent razor-sharp Lumio 3D Prism emblem — zero black box, matches web favicon 1:1. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 24 }) => (
  <Image
    source={PRISM_ICON}
    resizeMode="contain"
    style={{
      width: size,
      height: size,
    }}
  />
);
