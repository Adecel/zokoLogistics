import { Image } from 'expo-image';
import { Colors } from '../constants/zoko';

// Official Zoko Logistics & Voyage logo (assets/images/logo*.png, transparent background).
//  - full: plane + ZOKO + "LOGISTICS & VOYAGE"
//  - mark: plane + ZOKO, for tight spaces (top bar)
// color={Colors.white} gives the white version, for dark backgrounds.
// size keeps the old meaning: roughly the height of the ZOKO letters.
// centerOnText: the plane sits top-left and the text bottom-right, so a centered
// image looks pushed to the right; this centers the ZOKO text instead (the plane
// then comes in from the left). Use it on centered layouts (welcome screen).

const LOGOS = {
  // textCenter: horizontal center of the ZOKO text, as a share of the image width (measured)
  full: { color: require('../../assets/images/logo.png'), white: require('../../assets/images/logo-white.png'), ratio: 689 / 440, height: 1.7, textCenter: 0.645 },
  mark: { color: require('../../assets/images/logo-mark.png'), white: null, ratio: 654 / 373, height: 1.3, textCenter: 0.645 },
} as const;

type Props = { size?: number; color?: string; variant?: keyof typeof LOGOS; centerOnText?: boolean };

export function ZokoLogo({ size = 48, color, variant = 'full', centerOnText = false }: Props) {
  const logo = LOGOS[variant];
  const white = color === Colors.white;
  const height = Math.round(size * logo.height);
  const width = Math.round(height * logo.ratio);
  const shift = centerOnText ? -Math.round((logo.textCenter - 0.5) * width) : 0;
  return (
    <Image
      source={white && logo.white ? logo.white : logo.color}
      style={{ height, width, transform: [{ translateX: shift }] }}
      contentFit="contain"
      tintColor={white && !logo.white ? Colors.white : undefined}
      accessibilityLabel="Zoko Logistics & Voyage"
      accessibilityRole="image"
    />
  );
}
