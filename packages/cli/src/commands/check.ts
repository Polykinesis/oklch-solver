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
 * A pair's `alpha` is the opacity of the class that paints it, and multiplies the colour's
 * own (ADR-0018). The stylesheet, never the pairs file, can make it solid: a focus rule
 * that draws the ring as a solid outline on every action and field grades each ring pair at
 * full opacity (see focus-rule.ts). A rule that draws flush also meets the control's fill,
 * so the ring is graded on it too, unless the pairs file already grades that pair.
 *
 * `audit` stays strict and separate: it proves a solver-written file is untouched. This
 * grades anything, against pairs the user declares.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import { auditContrast } from '@polykinesis/oklch-solver';
import type { ConfigError, ParseResult } from '../config.ts';
import type { CssRead, Declared } from '../css-read.ts';
import { readCss, resolve } from '../css-read.ts';
import type { FocusRules } from '../focus-rule.ts';
import { readFocusRules } from '../focus-rule.ts';
import { isColourText, paintOver, readCssColor } from '../input.ts';
import { shadcn } from '../libraries/shadcn.ts';
import type { Pair, PairsFile, Theme } from '../pairs.ts';
import { PAIR_RATIOS } from '../pairs.ts';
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
  /** The class opacity it was graded at: the pair's alpha, or 1 where a focus rule draws it solid. */
  readonly alpha: number;
  /**
   * The audit's contrast, when the background reads as an opaque colour and the foreground
   * as a colour, painted on that background where translucent or at an alpha.
   */
  readonly achieved: number | null;
}

export interface Graded {
  readonly file: string;
  readonly read: CssRead;
  readonly themes: readonly Theme[];
  /** The pairs file's, then any the focus rule adds, each in every theme. */
  readonly pairs: readonly GradedPair[];
  /** Focus rules found or rejected, for the notes. */
  readonly focus: FocusRules;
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

  const focus = readFocusRules(read.value.root, shadcn);
  const solid = drawsSolid(focus);
  const all = [...pairs.pairs, ...flushPairs(read.value, pairs, focus)];
  const graded = pairs.themes.flatMap((_, theme) =>
    all.map((pair): GradedPair => {
      const foreground = side(theme, pair.foreground);
      const background = side(theme, pair.background);
      const alpha = solid && pair.foreground === shadcn.ring ? 1 : pair.alpha;
      const achieved = contrast(foreground, background, alpha);
      return { pair, theme, foreground, background, alpha, achieved };
    }),
  );
  return {
    kind: 'valid',
    value: {
      file,
      read: read.value,
      themes: pairs.themes,
      pairs: graded,
      focus,
      uncovered: uncovered(read.value, { ...pairs, pairs: all }),
    },
  };
}

/** Whether the rules found draw the ring solid on every action and every field. */
export function drawsSolid(focus: FocusRules): boolean {
  const missing = focus.coverage?.missing;
  return missing?.actions.length === 0 && missing.fields.length === 0;
}

/** The label of the pair a flush ring adds. */
export const FLUSH_LABEL = `Focus ring, drawn flush, on ${shadcn.fill}`;

/**
 * The ring on the control's fill, when a rule draws it flush: the outline touches the fill
 * there. Only where the pairs file grades the ring, does not grade it on the fill already (at
 * any alpha: a rule that draws solid grades that pair solid too), and the stylesheet declares
 * the fill.
 */
function flushPairs(read: CssRead, pairs: PairsFile, focus: FocusRules): Pair[] {
  if (focus.coverage?.flush !== true) return [];
  const { ring, fill } = shadcn;
  const rings = pairs.pairs.filter((pair) => pair.foreground === ring);
  if (rings.length === 0 || rings.some((pair) => pair.background === fill)) return [];
  if (!read.themes.some((block) => block.declarations.has(fill))) return [];
  return [
    {
      label: FLUSH_LABEL,
      foreground: ring,
      background: fill,
      kind: 'non-text',
      required: PAIR_RATIOS['non-text'],
      alpha: 1,
    },
  ];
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

/**
 * What `foreground` paints on `background` at class opacity `alpha`, as the audit grades it,
 * or null. The alpha multiplies a translucent colour's own.
 */
export function contrast(foreground: SideRead, background: SideRead, alpha = 1): number | null {
  if (background.kind !== 'color') return null;
  if (foreground.kind !== 'color' && foreground.kind !== 'translucent') return null;
  const opacity = (foreground.kind === 'translucent' ? foreground.alpha : 1) * alpha;
  if (opacity === 1) return auditContrast(foreground.color, background.color);
  const painted = paintOver(foreground.color, opacity, background.color);
  return auditContrast(painted, background.color);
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
