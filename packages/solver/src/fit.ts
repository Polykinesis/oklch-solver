/**
 * Gamut fitting: the largest chroma at or below the requested one that stays inside sRGB.
 *
 * Bounded binary search rather than cusp intersection on the OKLab hue plane. Twenty
 * legible lines that fail loudly, against roughly sixty times faster and failing subtly.
 * The cost axis is unmeasured rather than adverse; revisit only if a measured frame
 * budget says so.
 */
import { isInGamut } from './oklch.ts';
import { floorChroma, quantizeHue, quantizeLightness } from './quantize.ts';
import type { Oklch } from './types.ts';

/** 24 halvings of a chroma range under 0.4 resolves to ~2e-8, far below the lattice. */
const FIT_ITERATIONS = 24;

export function fitChroma(l: number, c: number, h: number): number {
  const requested = floorChroma(c);
  if (requested === 0) return 0;
  if (isInGamut({ l, c: requested, h })) return requested;

  let inside = 0;
  let outside = requested;
  for (let i = 0; i < FIT_ITERATIONS; i += 1) {
    const mid = (inside + outside) / 2;
    if (isInGamut({ l, c: mid, h })) {
      inside = mid;
    } else {
      outside = mid;
    }
  }
  return floorChroma(inside);
}

/**
 * Land a colour on the emission lattice, in gamut.
 *
 * Order matters: hue and lightness are quantized first, then chroma is fitted against
 * those quantized values and floored. Fitting before quantizing would prove a colour
 * that is not the one emitted.
 *
 * Lightness is not clamped here. Surfaces legitimately sit at 1.0; only the solver's
 * search range is bounded, and that bound belongs to the search.
 */
export function fitColor(l: number, c: number, h: number): Oklch {
  const quantizedL = quantizeLightness(l);
  const quantizedH = quantizeHue(h);
  return { l: quantizedL, c: fitChroma(quantizedL, c, quantizedH), h: quantizedH };
}
