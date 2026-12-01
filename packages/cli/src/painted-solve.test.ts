import type { Oklch } from '@polykinesis/oklch-solver';
import { fitChroma } from '@polykinesis/oklch-solver';
import { describe, expect, it } from 'vitest';
import type { PaintedTarget } from './painted-solve.ts';
import { paintedRatio, paintedSolve } from './painted-solve.ts';

const grey = (l: number): Oklch => ({ l, c: 0, h: 0 });
const WHITE = grey(1);
const on = (background: Oklch, alpha: number, required = 3): PaintedTarget => ({
  background,
  alpha,
  required,
});

function solved(given: Oklch, targets: readonly PaintedTarget[]) {
  const result = paintedSolve(given, targets);
  if (result === undefined) return expect.fail('expected a solution');
  return result;
}

describe('paintedSolve', () => {
  // ADR-0018's two routes for shadcn's default neutral ring, to 3:1 plus the 0.1 headroom.
  it('keeps the 50% halo in light by taking --ring near-black (route A)', () => {
    const { color, tightest } = solved(grey(0.708), [on(WHITE, 0.5)]);
    expect(color.l).toBeCloseTo(0.266, 2);
    expect(tightest).toBeGreaterThanOrEqual(3.1);
    expect(tightest).toBeLessThan(3.12);
    // The 1px border drawn in that value, solid, is then near-black on white.
    expect(paintedRatio(color, on(WHITE, 1))).toBeGreaterThan(15);
  });

  it('needs only a small move in light once the ring is solid (route B)', () => {
    const { color, tightest } = solved(grey(0.708), [on(WHITE, 1)]);
    expect(color.l).toBeCloseTo(0.66, 2);
    expect(tightest).toBeGreaterThanOrEqual(3.1);
  });

  it('lightens the halo in dark, against page and card', () => {
    const { color } = solved(grey(0.556), [on(grey(0.145), 0.5), on(grey(0.205), 0.5)]);
    expect(color.l).toBeCloseTo(0.771, 2);
  });

  it('leaves a value that already clears where it is', () => {
    const { color } = solved(grey(0.556), [on(grey(0.145), 1), on(grey(0.205), 1)]);
    expect(color).toEqual(grey(0.556));
  });

  it('keeps hue and as much chroma as sRGB allows at the new lightness', () => {
    const { color } = solved({ l: 0.62, c: 0.2, h: 262.88 }, [on(WHITE, 0.5)]);
    expect(color.h).toBe(262.88);
    expect(color.c).toBe(fitChroma(color.l, 0.2, 262.88));
  });

  it('takes the ratio alone when no lightness reaches the headroom', () => {
    // Black at 50% on white paints sRGB mid-grey, about 3.98:1 at best.
    const { tightest } = solved(grey(0.3), [on(WHITE, 0.5, 3.9)]);
    expect(tightest).toBeGreaterThanOrEqual(3.9);
    expect(tightest).toBeLessThan(4);
  });

  it('gives nothing when no lightness clears', () => {
    expect(paintedSolve(grey(0.3), [on(WHITE, 0.5, 4.5)])).toBeUndefined();
  });

  it('takes the nearer of darker and lighter', () => {
    const mid = grey(0.6);
    expect(solved(grey(0.55), [on(mid, 1)]).color.l).toBeLessThan(0.55);
    expect(solved(grey(0.75), [on(mid, 1)]).color.l).toBeGreaterThan(0.75);
  });

  it('clears backgrounds on either side when one lightness can', () => {
    // Dark ring on a light page and a mid card: only darker clears both.
    const { color } = solved(grey(0.5), [on(WHITE, 1), on(grey(0.7), 1)]);
    expect(paintedRatio(color, on(WHITE, 1))).toBeGreaterThanOrEqual(3);
    expect(paintedRatio(color, on(grey(0.7), 1))).toBeGreaterThanOrEqual(3);
  });
});
