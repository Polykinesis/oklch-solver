import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { auditContrast } from './audit/colour.ts';
import { fitChroma, fitColor } from './fit.ts';
import { isInGamut } from './oklch.ts';
import { quantizeLightness } from './quantize.ts';
import { LIGHTNESS_MAX, LIGHTNESS_MIN, solve } from './solve.ts';
import type { Mode, Oklch } from './types.ts';

const hue = fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true });
const chroma = fc.double({ min: 0, max: 0.3, noNaN: true });
const mode: fc.Arbitrary<Mode> = fc.constantFrom('light', 'dark');

const background: fc.Arbitrary<Oklch> = fc
  .record({
    l: fc.double({ min: 0, max: 1, noNaN: true }),
    c: fc.double({ min: 0, max: 0.3, noNaN: true }),
    h: hue,
  })
  .map(({ l, c, h }) => fitColor(l, c, h));

const request = fc.record({
  chroma,
  hue,
  backgrounds: fc.array(background, { minLength: 1, maxLength: 4 }),
  required: fc.double({ min: 1.5, max: 15, noNaN: true }),
  mode,
  start: fc.double({ min: 0.02, max: 0.99, noNaN: true }),
});

const worstAgainst = (color: Oklch, backgrounds: readonly Oklch[]): number =>
  backgrounds.reduce(
    (worst, bg) => Math.min(worst, auditContrast(color, bg)),
    Number.POSITIVE_INFINITY,
  );

describe('solve', () => {
  it('either satisfies its constraint or sits at a lightness bound, never anything else', () => {
    fc.assert(
      fc.property(request, (req) => {
        const outcome = solve(req);
        expect(isInGamut(outcome.color)).toBe(true);
        // Chroma is fitted to the lightness that was actually reached, not to the one
        // the walk started from.
        expect(outcome.color.c).toBe(fitChroma(outcome.color.l, req.chroma, outcome.color.h));

        switch (outcome.kind) {
          case 'satisfied':
            // Re-derived with the audit's independent maths, from the emitted lightness.
            // Re-derived independently, so the two routes disagree in the last few
            // digits. Relative, not absolute: a contrast ratio amplifies a luminance
            // disagreement by up to 400x when the darker colour is near black.
            expect(worstAgainst(outcome.color, req.backgrounds)).toBeGreaterThan(
              req.required * (1 - 1e-5),
            );
            break;
          case 'clamped':
            expect(outcome.color.l).toBe(quantizeLightness(outcome.lightnessBound));
            expect(outcome.lightnessBound).toBe(
              req.mode === 'light' ? LIGHTNESS_MIN : LIGHTNESS_MAX,
            );
            expect(outcome.achieved).toBeLessThan(req.required);
            break;
        }
      }),
      { numRuns: 300 },
    );
  });

  it('returns the start value untouched when it already clears', () => {
    const outcome = solve({
      chroma: 0,
      hue: 265,
      backgrounds: [fitColor(1, 0, 265)],
      required: 4.5,
      mode: 'light',
      start: 0.4,
    });
    expect(outcome.kind).toBe('satisfied');
    expect(outcome.color.l).toBe(0.4);
  });

  it('walks towards black in light mode and towards white in dark mode', () => {
    const white = fitColor(1, 0, 265);
    const black = fitColor(0.18, 0, 265);
    const light = solve({
      chroma: 0,
      hue: 265,
      backgrounds: [white],
      required: 4.5,
      mode: 'light',
      start: 0.9,
    });
    const dark = solve({
      chroma: 0,
      hue: 265,
      backgrounds: [black],
      required: 4.5,
      mode: 'dark',
      start: 0.3,
    });
    expect(light.color.l).toBeLessThan(0.9);
    expect(dark.color.l).toBeGreaterThan(0.3);
  });

  it('reports a constraint no lightness can meet rather than spinning', () => {
    const outcome = solve({
      chroma: 0,
      hue: 265,
      backgrounds: [fitColor(0.55, 0, 265)],
      required: 12,
      mode: 'light',
      start: 0.5,
    });
    expect(outcome.kind).toBe('clamped');
    expect(outcome.achieved).toBeLessThan(12);
  });

  it('treats an empty background list as no constraint', () => {
    const outcome = solve({
      chroma: 0.1,
      hue: 254,
      backgrounds: [],
      required: 4.5,
      mode: 'light',
      start: 0.6,
    });
    expect(outcome.kind).toBe('satisfied');
    expect(outcome.color.l).toBe(0.6);
  });
});
