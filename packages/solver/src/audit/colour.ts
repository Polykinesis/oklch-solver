/**
 * The audit's own colour maths.
 *
 * This duplicates `../oklch.ts` on purpose and must stay duplicated. The audit exists to
 * re-derive every constraint from the emitted values; an audit that reached for the
 * solver's transform would repeat the solver's mistake and pass, which proves nothing.
 *
 * So the route is deliberately different. The solver multiplies one fused OKLab to
 * linear-sRGB matrix. This goes OKLab to LMS to XYZ (D65) to linear sRGB, using the
 * higher-precision constants from the CSS Color 4 sample code. Two independent paths
 * agreeing to 1e-9 is evidence; one path agreeing with itself is not.
 *
 * The WCAG formulas themselves are shared, because they are the specification: relative
 * luminance is 0.2126R + 0.7152G + 0.0722B on clamped linear channels, and contrast is
 * (L1 + 0.05) / (L2 + 0.05). Reimplementing a definition differently would only invent
 * a disagreement. What is independently derived here is everything upstream of them.
 */
import type { Oklch } from '../types.ts';

const DEG_TO_RAD = Math.PI / 180;

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** Relative luminance of an OKLCH colour, routed through XYZ. */
export function auditLuminance({ l, c, h }: Oklch): number {
  const rad = h * DEG_TO_RAD;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  // OKLab to non-linear LMS.
  const lRoot = l + 0.3963377773761749 * a + 0.2158037573099136 * b;
  const mRoot = l - 0.1055613458156586 * a - 0.0638541728258133 * b;
  const sRoot = l - 0.0894841775298119 * a - 1.2914855480194092 * b;

  const lms = lRoot ** 3;
  const mms = mRoot ** 3;
  const sms = sRoot ** 3;

  // LMS to XYZ, D65.
  const x = 1.2268798758459243 * lms - 0.5578149944602171 * mms + 0.2813910456659647 * sms;
  const y = -0.0405757452148008 * lms + 1.112286803280317 * mms - 0.0717110580655164 * sms;
  const z = -0.0763729366746601 * lms - 0.4214933324022432 * mms + 1.5869240198367816 * sms;

  // XYZ to linear sRGB, D65.
  const r = 3.2409699419045226 * x - 1.537383177570094 * y - 0.4986107602930034 * z;
  const g = -0.9692436362808796 * x + 1.8759675015077202 * y + 0.04155505740717559 * z;
  const bl = 0.05563007969699366 * x - 0.20397695888897652 * y + 1.0569715142428786 * z;

  return 0.2126 * clamp01(r) + 0.7152 * clamp01(g) + 0.0722 * clamp01(bl);
}

export function auditContrast(a: Oklch, b: Oklch): number {
  const la = auditLuminance(a);
  const lb = auditLuminance(b);
  const lighter = la > lb ? la : lb;
  const darker = la > lb ? lb : la;
  return (lighter + 0.05) / (darker + 0.05);
}
