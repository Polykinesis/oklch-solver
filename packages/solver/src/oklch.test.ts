import { converter, wcagContrast, wcagLuminance } from 'culori';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { auditContrast, auditLuminance } from './audit/colour.ts';
import { fitColor } from './fit.ts';
import {
  GAMUT_EPSILON,
  contrastRatio,
  isInGamut,
  oklchToLinearSrgb,
  relativeLuminance,
} from './oklch.ts';

const toLinearRgb = converter('lrgb');
const toOklch = converter('oklch');

/**
 * How far two correct implementations may sit apart.
 *
 * Nothing here is about colour precision. Ottosson's published OKLab matrix is quoted to
 * ten significant figures; culori and the audit route compose CIE matrices carried at
 * full float64. That difference in the *constants* is the entire disagreement, and it
 * measures 1.4e-8 on a linear channel and 5.8e-9 on luminance across the emitted space.
 *
 * Luminance is compared absolutely. Contrast is compared relatively, because the ratio
 * amplifies a luminance disagreement by up to (L1 + 0.05) / (L2 + 0.05)^2, which reaches
 * about 400x when the darker colour is near black. An absolute tolerance would have to be
 * loose enough for white-on-black to be meaningless everywhere else.
 *
 * The margin that matters is the solver's headroom: it targets 4.6 where the audit
 * enforces 4.5, so a verdict has 2.2e-2 of relative slack. These tolerances sit three
 * orders of magnitude below that.
 */
const LUMINANCE_TOLERANCE = 1e-7;
const CONTRAST_RELATIVE_TOLERANCE = 1e-5;

/** Anything the solver can emit. Chroma is fitted, so every sample is in gamut. */
const anyColor = fc
  .record({
    l: fc.double({ min: 0.02, max: 1, noNaN: true }),
    c: fc.double({ min: 0, max: 0.4, noNaN: true }),
    h: fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
  })
  .map(({ l, c, h }) => fitColor(l, c, h));

describe('oklch to linear sRGB', () => {
  it('matches culori, which is not this implementation', () => {
    fc.assert(
      fc.property(anyColor, (color) => {
        const ours = oklchToLinearSrgb(color);
        const theirs = toLinearRgb({ mode: 'oklch', l: color.l, c: color.c, h: color.h });
        expect(Math.abs(ours.r - theirs.r)).toBeLessThan(LUMINANCE_TOLERANCE);
        expect(Math.abs(ours.g - theirs.g)).toBeLessThan(LUMINANCE_TOLERANCE);
        expect(Math.abs(ours.b - theirs.b)).toBeLessThan(LUMINANCE_TOLERANCE);
      }),
    );
  });

  it('agrees with culori on relative luminance and contrast', () => {
    fc.assert(
      fc.property(anyColor, anyColor, (a, b) => {
        expect(
          Math.abs(relativeLuminance(a) - wcagLuminance({ mode: 'oklch', l: a.l, c: a.c, h: a.h })),
        ).toBeLessThan(LUMINANCE_TOLERANCE);
        const theirs = wcagContrast(
          { mode: 'oklch', l: a.l, c: a.c, h: a.h },
          { mode: 'oklch', l: b.l, c: b.c, h: b.h },
        );
        expect(Math.abs(contrastRatio(a, b) - theirs) / theirs).toBeLessThan(
          CONTRAST_RELATIVE_TOLERANCE,
        );
      }),
    );
  });
});

describe('the audit route', () => {
  // The whole point of audit/colour.ts is that it is a different route. If these two
  // ever disagree, one of them is wrong and the audit is the reason we find out.
  it('agrees with the solver route on luminance', () => {
    fc.assert(
      fc.property(anyColor, (color) => {
        expect(Math.abs(auditLuminance(color) - relativeLuminance(color))).toBeLessThan(
          LUMINANCE_TOLERANCE,
        );
      }),
    );
  });

  it('agrees with the solver route on contrast', () => {
    fc.assert(
      fc.property(anyColor, anyColor, (a, b) => {
        const ours = contrastRatio(a, b);
        expect(Math.abs(auditContrast(a, b) - ours) / ours).toBeLessThan(
          CONTRAST_RELATIVE_TOLERANCE,
        );
      }),
    );
  });
});

describe('gamut', () => {
  // The package emits no hex and cannot read it, so the sRGB corners come in through
  // culori. They are the strongest available check that the boundary sits where sRGB
  // says it does rather than where this module happens to put it.
  it.each(['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff'])(
    'accepts %s, converted independently',
    (hex) => {
      const converted = toOklch(hex);
      expect(converted).toBeDefined();
      if (converted === undefined) return;
      expect(isInGamut({ l: converted.l, c: converted.c, h: converted.h ?? 0 })).toBe(true);
    },
  );

  it('rejects a chroma no sRGB display can show', () => {
    expect(isInGamut({ l: 0.5, c: 0.4, h: 254 })).toBe(false);
  });

  // The bound is the module's own tolerance, not zero. Emitted colours may sit up to
  // GAMUT_EPSILON outside sRGB by design; oklch.ts explains why it cannot be tighter.
  it('holds emitted colours within the gamut tolerance', () => {
    fc.assert(
      fc.property(anyColor, (color) => {
        const { r, g, b } = oklchToLinearSrgb(color);
        for (const channel of [r, g, b]) {
          expect(channel).toBeGreaterThanOrEqual(-GAMUT_EPSILON);
          expect(channel).toBeLessThanOrEqual(1 + GAMUT_EPSILON);
        }
      }),
    );
  });
});
