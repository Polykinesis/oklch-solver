/**
 * Walk lightness until the colour clears its required ratio against every background it
 * is permitted to sit on, refitting chroma at each step so the result stays inside sRGB.
 *
 * Backgrounds are held at their designed values and only foregrounds move.
 * Solving in the other direction pushes tints towards white until they are invisible.
 *
 * Every candidate is evaluated through `fitColor`, so the whole search runs on the
 * emission lattice. That is what makes the returned colour satisfy its constraint *as
 * emitted*, rather than in float before serialisation rounds it somewhere else, and it
 * is why no corrective step follows the search: there is nothing left to correct.
 */
import { fitColor } from './fit.ts';
import { contrastRatio } from './oklch.ts';
import type { Mode, Oklch, SolveOutcome } from './types.ts';

/** Below this, a foreground is indistinguishable from black; above it, from white. */
export const LIGHTNESS_MIN = 0.02;
export const LIGHTNESS_MAX = 0.99;

/**
 * 20 halvings of a range under 1.0 resolves to ~1e-6, an order of magnitude below the
 * 1e-4 lightness lattice. More iterations would refine a number that quantizes away.
 */
const SEARCH_ITERATIONS = 20;

/** Sweep resolution on the failure path only. See the comment at its use. */
const RESCUE_SAMPLES = 32;

export interface SolveRequest {
  /** Real OKLCH chroma, not thousandths. */
  readonly chroma: number;
  readonly hue: number;
  /** Every surface and tint this colour is permitted to sit on. */
  readonly backgrounds: readonly Oklch[];
  /**
   * The ratio to solve for. This is the solve target, which carries headroom above the
   * WCAG threshold the audit enforces; see SOLVE_TARGETS in tokens.ts.
   */
  readonly required: number;
  readonly mode: Mode;
  /** Where the walk begins. The result is the value nearest this that clears `required`. */
  readonly start: number;
}

interface Candidate {
  readonly color: Oklch;
  /** The worst ratio across all backgrounds. Infinity when there are none. */
  readonly ratio: number;
}

function clampToSearchRange(l: number): number {
  if (l < LIGHTNESS_MIN) return LIGHTNESS_MIN;
  if (l > LIGHTNESS_MAX) return LIGHTNESS_MAX;
  return l;
}

export function solve(request: SolveRequest): SolveOutcome {
  const { chroma, hue, backgrounds, required, mode, start } = request;

  const evaluate = (l: number): Candidate => {
    const color = fitColor(l, chroma, hue);
    let worst = Number.POSITIVE_INFINITY;
    for (const background of backgrounds) {
      const ratio = contrastRatio(color, background);
      if (ratio < worst) worst = ratio;
    }
    return { color, ratio: worst };
  };

  const from = clampToSearchRange(start);
  const towards = mode === 'light' ? LIGHTNESS_MIN : LIGHTNESS_MAX;

  const atStart = evaluate(from);
  if (atStart.ratio >= required) return satisfied(atStart, required);

  const atBound = evaluate(towards);
  if (atBound.ratio >= required) {
    // `pass` always holds a lightness that clears the constraint, so whatever the search
    // converges on is safe even where refitting chroma makes contrast locally
    // non-monotonic. Only proximity to `start` can suffer, never correctness.
    let pass = towards;
    let fail = from;
    for (let i = 0; i < SEARCH_ITERATIONS; i += 1) {
      const mid = (pass + fail) / 2;
      if (evaluate(mid).ratio >= required) {
        pass = mid;
      } else {
        fail = mid;
      }
    }
    return satisfied(evaluate(pass), required);
  }

  // Both ends fail. Contrast is monotone in lightness in the ordinary case, but chroma
  // refitting at the gamut boundary can break that locally, so sweep the range before
  // declaring the constraint unmeetable. Bounded, and reached only on this path.
  const span = towards - from;
  for (let i = 1; i < RESCUE_SAMPLES; i += 1) {
    const sample = evaluate(from + (span * i) / RESCUE_SAMPLES);
    if (sample.ratio >= required) return satisfied(sample, required);
  }

  return {
    kind: 'clamped',
    color: atBound.color,
    required,
    achieved: atBound.ratio,
    lightnessBound: towards,
  };
}

function satisfied(candidate: Candidate, required: number): SolveOutcome {
  return {
    kind: 'satisfied',
    color: candidate.color,
    required,
    achieved: candidate.ratio,
  };
}
