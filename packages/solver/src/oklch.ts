/**
 * OKLCH to linear sRGB, and the WCAG maths that reads it.
 *
 * This is the solver's implementation. `./audit/colour.ts` carries a second one that
 * routes through XYZ instead of the fused matrix below, deliberately. If the matrix here
 * were wrong, an audit sharing it would repeat the mistake and pass. Do not merge them.
 *
 * Matrices are Björn Ottosson's OKLab definition (public domain).
 */
import type { LinearRgb, Oklch } from './types.ts';

const DEG_TO_RAD = Math.PI / 180;

/**
 * How far outside 0..1 a linear channel may sit and still count as in gamut.
 *
 * This is not float noise slack. Float error through three matrix multiplies and a cube
 * root lands around 1e-12; this tolerance is four orders wider, and the reason is the
 * matrix constants rather than the arithmetic.
 *
 * Ottosson publishes the OKLab matrix to ten significant figures. Anything that composes
 * the CIE matrices instead carries them at full float64. Both are correct, and they place
 * the gamut boundary about 1.4e-8 apart: an exact sRGB corner converted by culori
 * reconstructs up to 1.42e-8 outside sRGB when read back through the matrix above. A
 * tolerance below that would reject pure red for not being pure red, which matters as
 * soon as a configuration imported from elsewhere reaches this function.
 *
 * The tolerance is bounded from the other side too. Whatever slack is allowed, an emitted
 * colour can sit that far outside sRGB, and two implementations that clip at different
 * points in the pipeline then disagree about its luminance by up to 0.7152 times the
 * excursion. That disagreement has to stay under the tolerance the cross-check tests use,
 * or comparing against an independent library stops proving anything.
 *
 * 5e-8 sits between the two with roughly 3x margin at each end: measured, the worst
 * corner needs 1.42e-8, and culori agrees with this module to 4.6e-8 against a 1e-7
 * test tolerance. For scale, 5e-8 of linear light is 1.6e-4 of one 8-bit step, so nothing
 * inside this tolerance renders differently from a colour exactly at the boundary.
 */
export const GAMUT_EPSILON = 5e-8;

export function oklchToLinearSrgb({ l, c, h }: Oklch): LinearRgb {
  const rad = h * DEG_TO_RAD;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const lRoot = l + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = l - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = l - 0.0894841775 * a - 1.291485548 * b;

  const lms = lRoot * lRoot * lRoot;
  const mms = mRoot * mRoot * mRoot;
  const sms = sRoot * sRoot * sRoot;

  return {
    r: 4.0767416621 * lms - 3.3077115913 * mms + 0.2309699292 * sms,
    g: -1.2684380046 * lms + 2.6097574011 * mms - 0.3413193965 * sms,
    b: -0.0041960863 * lms - 0.7034186147 * mms + 1.707614701 * sms,
  };
}

export function isInGamut(color: Oklch): boolean {
  const { r, g, b } = oklchToLinearSrgb(color);
  const lo = -GAMUT_EPSILON;
  const hi = 1 + GAMUT_EPSILON;
  return r >= lo && r <= hi && g >= lo && g <= hi && b >= lo && b <= hi;
}

export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * WCAG 2.2 relative luminance.
 *
 * Channels are clamped, which is what a browser does with an out-of-gamut value. Every
 * colour this package emits is fitted first, so the clamp is a guard rather than a step.
 */
export function relativeLuminance(color: Oklch): number {
  const { r, g, b } = oklchToLinearSrgb(color);
  return 0.2126 * clamp01(r) + 0.7152 * clamp01(g) + 0.0722 * clamp01(b);
}

export function contrastRatio(a: Oklch, b: Oklch): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = la > lb ? la : lb;
  const darker = la > lb ? lb : la;
  return (lighter + 0.05) / (darker + 0.05);
}
