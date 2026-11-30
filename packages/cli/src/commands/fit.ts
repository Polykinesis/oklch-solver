/**
 * `oklch-solver fit <colour> --against <colour>`: move one colour's lightness until it
 * clears a contrast ratio against one background, keeping its hue and as much chroma as
 * sRGB allows.
 *
 * The solver finds the value with its own maths; the verdict is the audit's, from the
 * emitted string (invariant 2). Solving uses the same headroom as the library's targets
 * (4.5 is solved as 4.6), so a value re-rounded downstream still passes.
 *
 * The background is never moved, and never fitted. An `oklch()` background outside sRGB
 * is rejected, because the contrast against it would be a number no screen shows.
 *
 * Without a key (see key.ts) it reads only: the colour as emitted and its ratio, exit 0 if
 * that clears the ratio and 1 if not. Moving it is the paid part. The lite skill reads hue
 * and chroma this way.
 */
import type { Mode, Oklch } from '@polykinesis/oklch-solver';
import {
  formatOklch,
  isInGamut,
  fitChroma,
  floorChroma,
  relativeLuminance,
  solve,
} from '@polykinesis/oklch-solver';
import type { ConfigError } from '../config.ts';
import { asEmitted, parseColor } from '../input.ts';
import { ratio as showRatio } from '../report.ts';
import type { CommandOutcome } from './shared.ts';
import { HEADROOM, MAX_RATIO, gradeEmitted as graded } from './shared.ts';

export const DEFAULT_RATIO = 4.5;

export interface FitOptions {
  readonly color: string;
  readonly against: string;
  readonly ratio: string | undefined;
  /** `light` moves darker, `dark` moves lighter. Inferred from the pair when absent. */
  readonly mode: Mode | undefined;
  /** A valid key was given. `cli.ts` has already refused an invalid one. */
  readonly unlocked: boolean;
  readonly json: boolean;
}

type FitResult =
  /** Already clears the target. */
  | { readonly kind: 'unchanged' }
  /** Solved to the target. */
  | { readonly kind: 'moved' }
  /** Clears the required ratio, but no lightness in this direction adds the headroom. */
  | { readonly kind: 'held'; readonly lightnessBound: number }
  /** Does not clear the required ratio at any lightness in this direction. */
  | {
      readonly kind: 'clamped';
      readonly lightnessBound: number;
      readonly alternative?: Alternative;
    };

interface Alternative {
  readonly mode: Mode;
  readonly css: string;
  readonly achieved: number;
}

/** Synchronous: no files. The other commands are async only because they read some. */
export function fitCommand(options: FitOptions): CommandOutcome {
  const input = parseColor(options.color, '<colour>');
  const background = parseColor(options.against, '--against');
  const required = parseRatio(options.ratio);

  const errors: ConfigError[] = [
    ...(input.kind === 'invalid' ? input.errors : []),
    ...(background.kind === 'invalid' ? background.errors : []),
    ...(required.kind === 'invalid' ? [required.error] : []),
  ];
  if (input.kind === 'invalid' || background.kind === 'invalid' || required.kind === 'invalid') {
    return { kind: 'invalid', errors };
  }

  const bg = background.value;
  if (!isInGamut(bg)) {
    return {
      kind: 'invalid',
      errors: [
        {
          path: '--against',
          got: JSON.stringify(options.against),
          expected: 'a colour inside sRGB',
          hint: `At that lightness and hue, chroma above ${String(fitChroma(bg.l, bg.c, bg.h))} cannot be displayed. fit never moves a background, so give the colour as it is shown.`,
        },
      ],
    };
  }

  const fg = input.value;
  const target = Math.min(required.value + HEADROOM, MAX_RATIO);
  // The input as the library would emit it: on the lattice, chroma fitted to sRGB.
  const before = asEmitted(fg);
  const beforeRatio = graded(before, bg);
  const mode =
    options.mode ?? (relativeLuminance(before) <= relativeLuminance(bg) ? 'light' : 'dark');

  if (!options.unlocked) {
    const reading: Reading = {
      given: options.color,
      against: options.against,
      required: required.value,
      before,
      beforeRatio,
    };
    const passes = beforeRatio >= required.value;
    return {
      kind: passes ? 'pass' : 'unmet',
      output: options.json ? readingJson(reading, passes) : readingText(reading, passes),
    };
  }

  let after = before;
  let result: FitResult;
  if (beforeRatio >= target) {
    result = { kind: 'unchanged' };
  } else {
    const outcome = solve({
      chroma: fg.c,
      hue: fg.h,
      backgrounds: [bg],
      required: target,
      mode,
      start: fg.l,
    });
    if (outcome.kind === 'satisfied') {
      after = outcome.color;
      result = { kind: 'moved' };
    } else {
      // Never hand back less contrast than came in. The solver clamps `start` into its
      // search range, and for white or black that step alone loses contrast, so the
      // bound it stops at can be worse than the input.
      if (graded(outcome.color, bg) > beforeRatio) after = outcome.color;
      const bound = outcome.lightnessBound;
      // Decided on what is handed back, by the audit's maths: the solver's `clamped`
      // means the bound misses the target, and the bound can still clear the ratio.
      if (graded(after, bg) >= required.value) {
        result = { kind: 'held', lightnessBound: bound };
      } else {
        const alternative = tryOtherWay(fg, bg, target, required.value, mode);
        result =
          alternative === undefined
            ? { kind: 'clamped', lightnessBound: bound }
            : { kind: 'clamped', lightnessBound: bound, alternative };
      }
    }
  }

  const achieved = graded(after, bg);
  const passes = achieved >= required.value;
  const facts: Facts = {
    given: options.color,
    against: options.against,
    required: required.value,
    target,
    mode,
    before,
    beforeRatio,
    inputChroma: fg.c,
    after,
    achieved,
    movedBy: after.l - before.l,
    result,
    passes,
  };
  return { kind: passes ? 'pass' : 'unmet', output: options.json ? asJson(facts) : asText(facts) };
}

function tryOtherWay(
  fg: Oklch,
  bg: Oklch,
  target: number,
  required: number,
  mode: Mode,
): Alternative | undefined {
  const other: Mode = mode === 'light' ? 'dark' : 'light';
  const outcome = solve({
    chroma: fg.c,
    hue: fg.h,
    backgrounds: [bg],
    required: target,
    mode: other,
    start: fg.l,
  });
  // Same test as the main path: the bound counts if it clears the ratio, even when it
  // misses the target. Taking it then reports `held` there, not `clamped` here.
  const achieved = graded(outcome.color, bg);
  if (achieved < required) return undefined;
  return { mode: other, css: formatOklch(outcome.color), achieved };
}

function parseRatio(
  raw: string | undefined,
): { kind: 'valid'; value: number } | { kind: 'invalid'; error: ConfigError } {
  if (raw === undefined) return { kind: 'valid', value: DEFAULT_RATIO };
  const value = Number(raw);
  // Strictly below 21: the audit's luminance for white is 1 minus a rounding error, so
  // black on white grades 20.999…, and 21 would make the maximum-contrast pair fail.
  if (raw.trim() !== '' && Number.isFinite(value) && value > 1 && value < MAX_RATIO) {
    return { kind: 'valid', value };
  }
  const error: ConfigError = {
    path: '--ratio',
    got: JSON.stringify(raw),
    expected: 'a number above 1 and below 21',
  };
  return {
    kind: 'invalid',
    error: raw.trim().endsWith(':1')
      ? { ...error, hint: 'Give the first number only: --ratio 4.5, not 4.5:1.' }
      : error,
  };
}

/** What `fit` shows without a key: the colour as given, nothing moved. */
interface Reading {
  readonly given: string;
  readonly against: string;
  readonly required: number;
  readonly before: Oklch;
  readonly beforeRatio: number;
}

const LOCKED = 'Fitting it needs a key from the paid oklch-solver skill; reading it does not.';

function readingText(r: Reading, passes: boolean): string {
  return `${[
    `fit ${r.given} against ${r.against} for ${String(r.required)}:1`,
    '',
    `before  ${formatOklch(r.before)}  ${showRatio(r.beforeRatio)}`,
    '',
    passes ? `Clears ${String(r.required)}:1 as given.` : `Below ${String(r.required)}:1 as given.`,
    LOCKED,
    "Ratios are the audit's, read back from the emitted values.",
  ].join('\n')}\n`;
}

function readingJson(r: Reading, passes: boolean): string {
  return `${JSON.stringify(
    {
      ok: passes,
      given: r.given,
      against: r.against,
      required: r.required,
      before: {
        css: formatOklch(r.before),
        l: r.before.l,
        c: r.before.c,
        h: r.before.h,
        ratio: r.beforeRatio,
        ratioText: showRatio(r.beforeRatio),
      },
      keyRequired: 'after, movedBy and result need a key from the paid oklch-solver skill',
    },
    null,
    2,
  )}\n`;
}

interface Facts {
  readonly given: string;
  readonly against: string;
  readonly required: number;
  readonly target: number;
  readonly mode: Mode;
  readonly before: Oklch;
  readonly beforeRatio: number;
  readonly inputChroma: number;
  readonly after: Oklch;
  readonly achieved: number;
  readonly movedBy: number;
  readonly result: FitResult;
  readonly passes: boolean;
}

const DIRECTION: Readonly<Record<Mode, string>> = { light: 'darker', dark: 'lighter' };

function signed(value: number): string {
  const fixed = value.toFixed(4);
  return value > 0 ? `+${fixed}` : fixed;
}

function asText(f: Facts): string {
  const lines = [
    `fit ${f.given} against ${f.against} for ${String(f.required)}:1 (solved for ${String(f.target)}:1, going ${DIRECTION[f.mode]})`,
    '',
    `before  ${formatOklch(f.before)}  ${showRatio(f.beforeRatio)}`,
    `after   ${formatOklch(f.after)}  ${showRatio(f.achieved)}`,
    '',
  ];
  const moved = `Moved lightness by ${signed(f.movedBy)}, ${f.movedBy < 0 ? 'darker' : 'lighter'}.`;
  switch (f.result.kind) {
    case 'unchanged':
      lines.push(`Unchanged: it already clears ${String(f.target)}:1.`);
      break;
    case 'moved':
      lines.push(moved);
      break;
    case 'held':
      if (f.movedBy !== 0) lines.push(moved);
      lines.push(
        `Clears ${String(f.required)}:1, but no lightness going ${DIRECTION[f.mode]} reaches the ${String(f.target)}:1 target (bound L ${String(f.result.lightnessBound)}). There is no headroom for downstream rounding.`,
      );
      break;
    case 'clamped': {
      lines.push(
        `Cannot reach ${String(f.required)}:1 going ${DIRECTION[f.mode]}. Best is ${showRatio(f.achieved)}${f.movedBy === 0 ? ', as given' : ''} (bound L ${String(f.result.lightnessBound)}).`,
      );
      const alt = f.result.alternative;
      lines.push(
        alt === undefined
          ? 'Going the other way does not reach it either. Change the background, or ask for a lower ratio.'
          : `Going ${DIRECTION[alt.mode]} reaches ${showRatio(alt.achieved)} at ${alt.css}. Pass --mode ${alt.mode} to take it.`,
      );
      break;
    }
  }
  // Compared on the lattice: flooring 0.21520776 to 0.2152 is emission, not fitting.
  const requested = floorChroma(f.inputChroma);
  if (f.after.c < requested) {
    lines.push(
      `Chroma fitted from ${String(requested)} to ${String(f.after.c)} to stay inside sRGB.`,
    );
  }
  lines.push("Ratios are the audit's, read back from the emitted values.");
  return `${lines.join('\n')}\n`;
}

function asJson(f: Facts): string {
  const color = (c: Oklch) => ({ css: formatOklch(c), l: c.l, c: c.c, h: c.h });
  return `${JSON.stringify(
    {
      ok: f.passes,
      given: f.given,
      against: f.against,
      required: f.required,
      target: f.target,
      mode: f.mode,
      before: { ...color(f.before), ratio: f.beforeRatio, ratioText: showRatio(f.beforeRatio) },
      after: { ...color(f.after), ratio: f.achieved, ratioText: showRatio(f.achieved) },
      movedBy: f.movedBy,
      result: resultJson(f.result),
    },
    null,
    2,
  )}\n`;
}

/** The result, with the alternative's ratio also as floored text, as the text output shows it. */
function resultJson(result: FitResult): FitResult | Record<string, unknown> {
  if (result.kind !== 'clamped' || result.alternative === undefined) return result;
  const { alternative } = result;
  return {
    ...result,
    alternative: { ...alternative, achievedText: showRatio(alternative.achieved) },
  };
}
