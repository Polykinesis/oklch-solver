import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fitChroma, fitColor } from './fit.ts';
import { isInGamut } from './oklch.ts';

const lightness = fc.double({ min: 0, max: 1, noNaN: true });
const chroma = fc.double({ min: 0, max: 0.5, noNaN: true });
const hue = fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true });

const onLattice = (value: number, scale: number): boolean =>
  Math.abs(value * scale - Math.round(value * scale)) < 1e-6;

describe('fitChroma', () => {
  it('never returns a colour outside sRGB', () => {
    fc.assert(
      fc.property(lightness, chroma, hue, (l, c, h) => {
        expect(isInGamut({ l, c: fitChroma(l, c, h), h })).toBe(true);
      }),
    );
  });

  it('never returns more chroma than asked for', () => {
    fc.assert(
      fc.property(lightness, chroma, hue, (l, c, h) => {
        expect(fitChroma(l, c, h)).toBeLessThanOrEqual(c);
      }),
    );
  });

  it('lands on the chroma lattice', () => {
    fc.assert(
      fc.property(lightness, chroma, hue, (l, c, h) => {
        expect(onLattice(fitChroma(l, c, h), 1e4)).toBe(true);
      }),
    );
  });

  it('leaves an already-fitting chroma alone', () => {
    expect(fitChroma(0.5, 0.05, 254)).toBe(0.05);
  });

  it('collapses to almost nothing at the extremes, where no hue survives', () => {
    // Not exactly zero: at the very bottom of the range every channel is within the
    // gamut tolerance of black, so a chroma this small is indistinguishable from none.
    expect(fitChroma(0, 0.3, 254)).toBeLessThan(0.02);
    expect(fitChroma(1, 0.3, 254)).toBeLessThan(0.02);
  });
});

describe('fitColor', () => {
  it('lands on the lattice, in gamut, without clamping lightness', () => {
    fc.assert(
      fc.property(lightness, chroma, hue, (l, c, h) => {
        const color = fitColor(l, c, h);
        expect(isInGamut(color)).toBe(true);
        expect(onLattice(color.l, 1e4)).toBe(true);
        expect(onLattice(color.c, 1e4)).toBe(true);
        expect(onLattice(color.h, 1e2)).toBe(true);
      }),
    );
  });

  it('keeps a surface at pure white, which the search bounds would otherwise take', () => {
    expect(fitColor(1, 0, 265)).toEqual({ l: 1, c: 0, h: 265 });
  });
});
