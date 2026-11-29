import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseEmittedOklch } from './audit/parse.ts';
import { fitColor } from './fit.ts';
import { floorChroma, formatOklch, quantizeHue, quantizeLightness } from './quantize.ts';

describe('the emission lattice', () => {
  it('rounds lightness to four decimals', () => {
    expect(quantizeLightness(0.54823456)).toBe(0.5482);
    expect(quantizeLightness(0.54825)).toBe(0.5483);
  });

  it('rounds chroma down, never to nearest', () => {
    // Rounding up puts the value back outside the gamut and the browser clips it
    // silently, which changes the colour just proved.
    expect(floorChroma(0.149999)).toBe(0.1499);
    expect(floorChroma(0.15)).toBe(0.15);
    expect(floorChroma(-1)).toBe(0);
  });

  it('wraps hue into 0..360 and rounds to two decimals', () => {
    expect(quantizeHue(254.006)).toBe(254.01);
    expect(quantizeHue(-1)).toBe(359);
    expect(quantizeHue(360)).toBe(0);
    expect(quantizeHue(359.999)).toBe(0);
  });

  it('emits a value the audit reads back exactly', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 0.4, noNaN: true }),
        fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
        (l, c, h) => {
          const color = fitColor(l, c, h);
          const parsed = parseEmittedOklch(formatOklch(color));
          // Not "within tolerance": identical. The shortest decimal representation of a
          // double parses back to the same double, which is what makes the audit's
          // re-derivation read the same number the solver proved.
          expect(parsed).toEqual(color);
        },
      ),
    );
  });

  it('refuses anything that is not an oklch triple', () => {
    expect(parseEmittedOklch('#2571c5')).toBeNull();
    expect(parseEmittedOklch('oklch(0.5 0.1)')).toBeNull();
    expect(parseEmittedOklch('oklch(0.5 0.1 254 / 0.5)')).toBeNull();
    expect(parseEmittedOklch('rgb(1 2 3)')).toBeNull();
  });
});
