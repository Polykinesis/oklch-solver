/**
 * The emission lattice.
 *
 * Float64 is not the numeric risk in this package. Quantization at the emission boundary
 * is, because the audit re-derives from emitted values and nothing else. Everything the
 * solver evaluates is therefore evaluated on this lattice, so the solver and the audit
 * read the same number by construction rather than by luck.
 *
 * Four decimals on lightness and chroma, two on hue. That is roughly a thousand times
 * finer than 8-bit per channel.
 */
import type { Oklch } from './types.ts';

export const LIGHTNESS_DECIMALS = 4;
export const CHROMA_DECIMALS = 4;
export const HUE_DECIMALS = 2;

/** One step along the lightness axis of the lattice. */
export const LIGHTNESS_STEP = 1e-4;

const LIGHTNESS_SCALE = 1e4;
const CHROMA_SCALE = 1e4;
const HUE_SCALE = 1e2;

/**
 * `Number(v.toFixed(n))` and `String(v)` round-trip exactly for these values: the shortest
 * decimal representation of a double parses back to the same double. That is what makes
 * `parseOklch(formatOklch(c))` an identity rather than an approximation.
 */
function toLattice(value: number, scale: number): number {
  return Math.round(value * scale) / scale;
}

export function quantizeLightness(l: number): number {
  return toLattice(l, LIGHTNESS_SCALE);
}

/**
 * Chroma rounds **down**, never to nearest. Rounding up puts the value back outside the
 * gamut and the browser clips it silently, which changes the colour just proved.
 */
export function floorChroma(c: number): number {
  if (!(c > 0)) return 0;
  return Math.floor(c * CHROMA_SCALE) / CHROMA_SCALE;
}

export function quantizeHue(h: number): number {
  const wrapped = ((h % 360) + 360) % 360;
  const rounded = toLattice(wrapped, HUE_SCALE);
  return rounded >= 360 ? 0 : rounded;
}

/** The emitted value, and the only representation the audit is allowed to read. */
export function formatOklch({ l, c, h }: Oklch): string {
  return `oklch(${String(l)} ${String(c)} ${String(h)})`;
}
