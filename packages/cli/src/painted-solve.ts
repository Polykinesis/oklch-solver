/**
 * The lightness search for a value painted at an alpha, such as a ring a class draws at 50%
 * (ADR-0018). Shared by `check --fix` and the suggestions' route costs. The library's own
 * solver grades a value solid, so this lives in the CLI and the library does not change.
 *
 * It keeps hue, and as much of the chroma as sRGB allows at each lightness (`fitColor`), and
 * grades the value as emitted, painted over each background (`paintOver`), by the audit's
 * maths. The target is each ratio plus the headroom `fit` uses; when no lightness reaches
 * that, the ratio alone, as `fit` and `--fix` fall back.
 *
 * Contrast rises as the value moves away from a background, but with backgrounds on both
 * sides of it a lightness can clear one and not the other, so a bisection over the whole
 * range could settle on the wrong side. It steps out from the given lightness by 0.01 in each
 * direction, bisects the first step that clears down to the lattice, and takes the nearer.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import {
  LIGHTNESS_STEP,
  auditContrast,
  fitColor,
  formatOklch,
  parseEmittedOklch,
  quantizeLightness,
} from '@polykinesis/oklch-solver';
import { HEADROOM, MAX_RATIO } from './commands/shared.ts';
import { paintOver } from './input.ts';

export interface PaintedTarget {
  /** An opaque background. */
  readonly background: Oklch;
  /** The opacity the value is painted at: 1 for solid. */
  readonly alpha: number;
  readonly required: number;
}

export interface Solved {
  /** On the emission lattice, in sRGB. */
  readonly color: Oklch;
  /** The lowest ratio it reaches across the targets. */
  readonly tightest: number;
}

/** A coarse step, then a bisection inside it. Fifty-odd steps at most each way. */
const COARSE = 0.01;

/** The value nearest `given` that clears every target, or undefined if none does. */
export function paintedSolve(given: Oklch, targets: readonly PaintedTarget[]): Solved | undefined {
  for (const margin of [HEADROOM, 0]) {
    const color = nearest(given, targets, margin);
    if (color !== undefined) {
      return { color, tightest: Math.min(...targets.map((target) => paintedRatio(color, target))) };
    }
  }
  return undefined;
}

/** `color` as emitted, painted over the target's background, by the audit's maths. */
export function paintedRatio(color: Oklch, target: PaintedTarget): number {
  const emitted = parseEmittedOklch(formatOklch(color));
  if (emitted === null) {
    throw new Error(`The library emitted a value its own audit cannot read: ${formatOklch(color)}`);
  }
  const painted =
    target.alpha === 1 ? emitted : paintOver(emitted, target.alpha, target.background);
  return auditContrast(painted, target.background);
}

function nearest(
  given: Oklch,
  targets: readonly PaintedTarget[],
  margin: number,
): Oklch | undefined {
  const at = (l: number): Oklch => fitColor(l, given.c, given.h);
  const clears = (l: number): boolean =>
    targets.every(
      (target) => paintedRatio(at(l), target) >= Math.min(target.required + margin, MAX_RATIO),
    );
  const start = quantizeLightness(Math.min(1, Math.max(0, given.l)));
  if (clears(start)) return at(start);
  const found = [-1, 1]
    .map((direction) => boundary(start, direction, clears))
    .filter((l): l is number => l !== undefined)
    .sort((a, b) => Math.abs(a - start) - Math.abs(b - start));
  const l = found[0];
  return l === undefined ? undefined : at(l);
}

/** The lightness nearest `start` in `direction` that clears, to the lattice, or undefined. */
function boundary(
  start: number,
  direction: number,
  clears: (l: number) => boolean,
): number | undefined {
  let failing = start;
  for (let step = 1; step <= Math.ceil(1 / COARSE); step += 1) {
    const l = quantizeLightness(Math.min(1, Math.max(0, start + direction * step * COARSE)));
    if (clears(l)) return bisect(failing, l, clears);
    if (l === 0 || l === 1) return undefined;
    failing = l;
  }
  return undefined;
}

/** 0.01 halves to the 1e-4 lattice in seven; the rest is a guard. */
const HALVINGS = 20;

/** Narrow `[failing, passing]` to the passing lightness next to a failing one. */
function bisect(failing: number, passing: number, clears: (l: number) => boolean): number {
  let fail = failing;
  let pass = passing;
  for (let i = 0; i < HALVINGS && Math.abs(pass - fail) > LIGHTNESS_STEP; i += 1) {
    const mid = quantizeLightness((fail + pass) / 2);
    if (mid === fail || mid === pass) break;
    if (clears(mid)) pass = mid;
    else fail = mid;
  }
  return pass;
}
