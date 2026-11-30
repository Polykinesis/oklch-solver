/**
 * `oklch-solver check <file.css> <pairs.json>`: grade a palette the solver did not write.
 *
 * Free. Every pair in the pairs file is graded in every theme it names, with the audit's
 * own contrast maths, from the colour text the stylesheet resolves to. Nothing is guessed:
 * a value it cannot read, a name the theme lacks, a `var()` that resolves to nothing, each
 * is a failing row with the reason, never a skipped one. Exit 0 when every pair holds, 1
 * when any does not, 2 for input it cannot use.
 *
 * A translucent foreground is graded as painted on its pair's background, which is what
 * shows through it there. A translucent background is not graded: what shows through it
 * is not in the pair, so the row fails and says so.
 *
 * `audit` stays strict and separate: it proves a solver-written file is untouched. This
 * grades anything, against pairs the user declares.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import { auditContrast } from '@polykinesis/oklch-solver';
import type { ConfigError, ParseResult } from '../config.ts';
import type { CssRead, Declared } from '../css-read.ts';
import { readCss, resolve } from '../css-read.ts';
import { isColourText, paintOver, readCssColor } from '../input.ts';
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
  | {
      readonly kind: 'translucent';
      readonly text: string;
      readonly color: Oklch;
      readonly alpha: number;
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
  /**
   * The audit's contrast, when the background reads as an opaque colour and the foreground
   * as a colour, translucent ones as painted on that background.
   */
  readonly achieved: number | null;
}

export interface Graded {
  readonly file: string;
  readonly read: CssRead;
  readonly themes: readonly Theme[];
  readonly pairs: readonly GradedPair[];
  /**
   * Colour properties a theme declares that no pair names and `ignore` does not list, in
   * the order the file declares them. A missed pair would otherwise pass in silence.
   */
  readonly uncovered: readonly string[];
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
    const text = resolved.text.trim();
    const color = readCssColor(text);
    if (color.kind === 'unreadable') return { kind: 'unreadable', text, reason: color.reason };
    return { ...color, text, holder: resolved.holder };
  };

  const graded = pairs.themes.flatMap((_, theme) =>
    pairs.pairs.map((pair): GradedPair => {
      const foreground = side(theme, pair.foreground);
      const background = side(theme, pair.background);
      return { pair, theme, foreground, background, achieved: contrast(foreground, background) };
    }),
  );
  return {
    kind: 'valid',
    value: {
      file,
      read: read.value,
      themes: pairs.themes,
      pairs: graded,
      uncovered: uncovered(read.value, pairs),
    },
  };
}

const VAR_NAME = /var\(\s*(--[A-Za-z0-9_-]+)/g;

/** Every custom property whose value is a colour in some theme, in the order first declared. */
export function declaredColours(read: CssRead): string[] {
  const found = new Set<string>();
  read.themes.forEach((block, theme) => {
    for (const property of block.declarations.keys()) {
      if (found.has(property)) continue;
      const resolved = resolve(read, theme, property);
      if (resolved.kind === 'value' && isColourText(resolved.text)) found.add(property);
    }
  });
  return [...found];
}

/**
 * Colour properties no pair grades and `ignore` does not list. A property a graded one
 * reads through `var()`, directly or through further aliases, in any theme, such as a
 * palette step behind `--primary`, reaches the page through it and is checked there. A
 * reference from an ignored or ungraded property hides nothing: nothing checks that one.
 */
function uncovered(read: CssRead, pairs: PairsFile): string[] {
  const reached = new Set(pairs.pairs.flatMap((pair) => [pair.foreground, pair.background]));
  const queue = [...reached];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const block of read.themes) {
      const value = block.declarations.get(next)?.value;
      if (value === undefined) continue;
      for (const match of value.matchAll(VAR_NAME)) {
        const name = match[1];
        if (name === undefined || reached.has(name)) continue;
        reached.add(name);
        queue.push(name);
      }
    }
  }
  const ignored = new Set(pairs.ignore.map((entry) => entry.property));
  return declaredColours(read).filter(
    (property) => !reached.has(property) && !ignored.has(property),
  );
}

/** What `foreground` paints on `background`, as the audit grades it, or null. */
export function contrast(foreground: SideRead, background: SideRead): number | null {
  if (background.kind !== 'color') return null;
  if (foreground.kind === 'color') return auditContrast(foreground.color, background.color);
  if (foreground.kind === 'translucent') {
    const painted = paintOver(foreground.color, foreground.alpha, background.color);
    return auditContrast(painted, background.color);
  }
  return null;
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
