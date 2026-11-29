/**
 * `oklch-solver check <file.css> <pairs.json>`: grade a palette the solver did not write.
 *
 * Free. Every pair in the pairs file is graded in every theme it names, with the audit's
 * own contrast maths, from the colour text the stylesheet resolves to. Nothing is guessed:
 * a value it cannot read, a name the theme lacks, a `var()` that resolves to nothing, each
 * is a failing row with the reason, never a skipped one. Exit 0 when every pair holds, 1
 * when any does not, 2 for input it cannot use.
 *
 * `audit` stays strict and separate: it proves a solver-written file is untouched. This
 * grades anything, against pairs the user declares.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import { auditContrast } from '@polykinesis/oklch-solver';
import type { ConfigError, ParseResult } from '../config.ts';
import type { CssRead, Declared } from '../css-read.ts';
import { readCss, resolve } from '../css-read.ts';
import { readCssColor } from '../input.ts';
import type { Pair, PairsFile, Theme } from '../pairs.ts';
import { buildCheckReport, checkMarkdown, reportJson } from '../report.ts';
import type { CommandOutcome } from './shared.ts';
import { loadPairs, readText } from './shared.ts';

export interface CheckOptions {
  readonly css: string;
  readonly pairs: string;
  readonly json: boolean;
}

/** One side of a pair as the stylesheet gives it for one theme. */
export type SideRead =
  | {
      readonly kind: 'color';
      readonly text: string;
      readonly color: Oklch;
      readonly outOfGamut: boolean;
      readonly holder: Declared;
    }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unresolved'; readonly name: string }
  | { readonly kind: 'cycle'; readonly chain: readonly string[] }
  | { readonly kind: 'unreadable'; readonly text: string; readonly reason: string };

export interface GradedPair {
  readonly pair: Pair;
  /** Index into `themes`. */
  readonly theme: number;
  readonly foreground: SideRead;
  readonly background: SideRead;
  /** The audit's contrast, when both sides read as colours. */
  readonly achieved: number | null;
}

export interface Graded {
  readonly file: string;
  readonly read: CssRead;
  readonly themes: readonly Theme[];
  readonly pairs: readonly GradedPair[];
}

export const holds = (graded: GradedPair): boolean =>
  graded.achieved !== null && graded.achieved >= graded.pair.required;

/** Grade every pair in every theme. Shared with `check --fix`, which grades its copy too. */
export function gradeCss(css: string, file: string, pairs: PairsFile): ParseResult<Graded> {
  const read = readCss(css, file, pairs.themes);
  if (read.kind === 'invalid') return read;

  const side = (theme: number, property: string): SideRead => {
    const resolved = resolve(read.value, theme, property);
    if (resolved.kind !== 'value') return resolved;
    const color = readCssColor(resolved.text);
    return color.kind === 'color'
      ? {
          kind: 'color',
          text: resolved.text.trim(),
          color: color.color,
          outOfGamut: color.outOfGamut,
          holder: resolved.holder,
        }
      : { kind: 'unreadable', text: resolved.text.trim(), reason: color.reason };
  };

  const graded = pairs.themes.flatMap((_, theme) =>
    pairs.pairs.map((pair): GradedPair => {
      const foreground = side(theme, pair.foreground);
      const background = side(theme, pair.background);
      const achieved =
        foreground.kind === 'color' && background.kind === 'color'
          ? auditContrast(foreground.color, background.color)
          : null;
      return { pair, theme, foreground, background, achieved };
    }),
  );
  return {
    kind: 'valid',
    value: { file, read: read.value, themes: pairs.themes, pairs: graded },
  };
}

/** Both files read, or every error from either. */
export async function loadCheckInputs(
  options: Pick<CheckOptions, 'css' | 'pairs'>,
): Promise<ParseResult<{ readonly css: string; readonly pairs: PairsFile }>> {
  const [text, pairs] = await Promise.all([
    readText(options.css, '<file.css>'),
    loadPairs(options.pairs),
  ]);
  if (text.kind === 'valid' && pairs.kind === 'valid') {
    return { kind: 'valid', value: { css: text.value, pairs: pairs.value } };
  }
  const errors: ConfigError[] = [
    ...(text.kind === 'invalid' ? text.errors : []),
    ...(pairs.kind === 'invalid' ? pairs.errors : []),
  ];
  return { kind: 'invalid', errors };
}

export async function checkCommand(options: CheckOptions): Promise<CommandOutcome> {
  const inputs = await loadCheckInputs(options);
  if (inputs.kind === 'invalid') return inputs;
  const graded = gradeCss(inputs.value.css, options.css, inputs.value.pairs);
  if (graded.kind === 'invalid') return graded;

  const report = buildCheckReport(graded.value);
  const output = options.json ? reportJson(report) : checkMarkdown(report);
  return { kind: report.ok ? 'pass' : 'unmet', output };
}
