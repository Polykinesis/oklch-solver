/**
 * `oklch-solver check <file.css> <pairs.json> --fix --key <key> [--out <path>]`: a repaired
 * copy of a palette, written beside it. Paid: `cli.ts` refuses it without a valid key.
 *
 * - Pairs are grouped by the declaration that holds each foreground's colour, past any
 *   `var()` hops. That one value is solved against every background it is paired with, in
 *   every theme where it is the value painted, pairs that already hold included, so a
 *   repair cannot break a pair that held. It is solved to the highest ratio among its pairs
 *   plus the same headroom `fit` uses, keeping its hue and as much chroma as sRGB allows.
 *   A declaration that paints different colours in different themes through `var()`, a
 *   fallback included, is a conflict: replacing it would change a theme no pair covers.
 * - Backgrounds never move. A value that is also another pair's background is graded
 *   again after the move, with the rest of the copy.
 * - A value in any pair a class paints at an alpha (ADR-0018), as `check` grades it, goes
 *   through the painted solve instead: the lightness nearest its own at which every pair it
 *   is in clears, each painted at its alpha, keeping hue and as much chroma as sRGB allows.
 *   A translucent one keeps its own alpha too: the class caps its opacity, so raising that
 *   alpha cannot clear, and the suggestions' routes cost it the same way.
 *   With no focus rule drawing the ring solid, that is the route that keeps the translucent
 *   ring, and the output says how far the value moved, in words, since anything drawn in it
 *   solid, such as a focus border, moves with it.
 * - A translucent value is graded as painted, as `check` grades it, and keeps its colour:
 *   its alpha is raised to the lowest whole percent at which every pair it is in clears its
 *   ratio plus the headroom (or, failing that, the ratio alone), written as `oklch(… / N%)`.
 *   Raising alpha is the only way it gains contrast. One that clears only when opaque, or
 *   not at all, is a conflict: making it opaque changes how it paints everywhere else.
 * - The copy is the source with only those values replaced, written as `oklch()`, under a
 *   one-line header. It is graded by the same code as `check`, and written only if every
 *   pair then holds; otherwise nothing is written and each conflict is named (exit 1), as
 *   `solve` writes nothing that fails.
 * - The source is never written, under any other path to it either: a symlink, a hard link,
 *   or another spelling on a case-insensitive filesystem. An existing copy is replaced only
 *   if it carries the header, so a re-run works and nothing else is overwritten.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import type { Mode, Oklch } from '@polykinesis/oklch-solver';
import {
  fitColor,
  floorChroma,
  formatOklch,
  parseEmittedOklch,
  quantizeHue,
  quantizeLightness,
  relativeLuminance,
  solve,
} from '@polykinesis/oklch-solver';
import type { Declaration } from 'postcss';
import type { ConfigError } from '../config.ts';
import type { CssRead } from '../css-read.ts';
import { resolve } from '../css-read.ts';
import type { PaintedTarget } from '../painted-solve.ts';
import { paintedSolve } from '../painted-solve.ts';
import type { CheckReport } from '../report.ts';
import {
  buildCheckReport,
  checkMarkdown,
  percent,
  ratio,
  readFailures,
  reportJson,
} from '../report.ts';
import type { Band } from '../suggest.ts';
import { band } from '../suggest.ts';
import type { GradedPair, SideRead } from './check.ts';
import { contrast, gradeCss, holds, loadCheckInputs } from './check.ts';
import type { CommandOutcome } from './shared.ts';
import { HEADROOM, MAX_RATIO, errorCode, fsError, gradeEmitted, invalid } from './shared.ts';

export interface FixOptions {
  readonly css: string;
  readonly pairs: string;
  readonly out: string | undefined;
  readonly json: boolean;
}

/** The first line of every copy. Its prefix is how a re-run knows the file is its own. */
const HEADER_PREFIX = '/* Repaired by oklch-solver check --fix';
const header = (source: string): string =>
  `${HEADER_PREFIX} from ${basename(source)}. Re-run it rather than editing this file. */\n`;

interface Change {
  readonly property: string;
  readonly line: number;
  readonly before: string;
  readonly after: string;
  /** The lowest ratio the new value reaches against the backgrounds it is paired with. */
  readonly tightest: number;
  /** `tightest` floored, as the table shows it. Quote this rather than rounding `tightest`. */
  readonly tightestText: string;
  /** How far a value solved as painted moved, in words. Only for those. */
  readonly band?: Band;
}

/** `styles.css` becomes `styles.fixed.css`, beside it. */
export function defaultOut(source: string): string {
  const name = basename(source);
  const stem = name.toLowerCase().endsWith('.css') ? name.slice(0, -4) : name;
  return join(dirname(source), `${stem}.fixed.css`);
}

export async function fixCommand(options: FixOptions): Promise<CommandOutcome> {
  const out = options.out ?? defaultOut(options.css);
  if (await sameFile(out, options.css)) {
    return invalid({
      path: '--out',
      got: JSON.stringify(out),
      expected: 'a path other than the stylesheet',
      hint: 'check --fix never writes the file it reads. Swap the files yourself once the copy is right.',
    });
  }

  const inputs = await loadCheckInputs(options);
  if (inputs.kind === 'invalid') return inputs;
  const graded = gradeCss(inputs.value.css, options.css, inputs.value.pairs);
  if (graded.kind === 'invalid') return graded;
  const { themes } = graded.value;
  const where = (entry: GradedPair) => `${entry.pair.label} (${themes[entry.theme]?.name ?? '?'})`;

  const report = buildCheckReport(graded.value);
  if (graded.value.pairs.every(holds)) {
    const text = 'Every pair holds; nothing to repair. Nothing written.';
    return {
      kind: 'pass',
      output: options.json
        ? reportJson(report, { changes: [], conflicts: [], file: null })
        : `${checkMarkdown(report)}\n${text}\n`,
    };
  }

  // A side that is not a colour cannot be solved for; check's own reason says why.
  const problems: string[] = graded.value.pairs.flatMap((entry) =>
    readFailures(entry, themes[entry.theme]?.name ?? '?'),
  );

  const groups = new Map<Declaration, GradedPair[]>();
  for (const entry of graded.value.pairs) {
    const { foreground } = entry;
    if (foreground.kind !== 'color' && foreground.kind !== 'translucent') continue;
    if (entry.background.kind !== 'color') continue;
    const node = foreground.holder.node;
    groups.set(node, [...(groups.get(node) ?? []), entry]);
  }

  const changes: Change[] = [];
  /** Each declaration to rewrite, and its new value. */
  const planned: [Declaration, string][] = [];
  for (const [node, entries] of groups) {
    if (entries.every(holds)) continue;
    const foreground = entries[0]?.foreground;
    if (foreground?.kind !== 'color' && foreground?.kind !== 'translucent') continue;
    const line = foreground.holder.line;
    const name = `${node.prop} (line ${String(line)})`;
    // Every theme the declaration reaches must paint what these pairs graded, or replacing
    // it would change a theme no pair here covers, such as one where a var() it falls back
    // past is declared.
    const texts = new Set([
      ...entries.map((entry) => colorText(entry)),
      ...paints(graded.value.read, node),
    ]);
    if (texts.size > 1) {
      problems.push(
        `${name}: its value, ${node.value}, goes through var() and paints different colours in different themes (${[...texts].join(', ')}), so replacing it would change them all. Give each theme its own declaration.`,
      );
      continue;
    }
    // A class that paints at an alpha caps the opacity, so raising a translucent value's own
    // alpha cannot clear: its lightness moves instead, and it keeps the alpha it has.
    if (entries.some((entry) => entry.alpha < 1)) {
      const own = foreground.kind === 'translucent' ? foreground.alpha : 1;
      const solved = paintedSolve(foreground.color, paintedTargets(entries, own));
      if (solved === undefined) {
        problems.push(
          `${name}: no lightness clears every pair it is in, each painted at the opacity its class paints it (${[...new Set(entries.map((entry) => percent(entry.alpha)))].join(', ')})${own < 1 ? `, times its own ${percent(own)}` : ''}. Draw it solid, or change its hue.`,
        );
        continue;
      }
      const emitted = formatOklch(solved.color);
      const after = own < 1 ? `${emitted.slice(0, -1)} / ${percent(own)})` : emitted;
      planned.push([node, after]);
      changes.push({
        property: node.prop,
        line,
        before: foreground.text,
        after,
        tightest: solved.tightest,
        tightestText: ratio(solved.tightest),
        band: band(foreground.color, solved.color),
      });
      continue;
    }
    if (foreground.kind === 'translucent') {
      const raised = repairAlpha(foreground, entries);
      if (raised === undefined) {
        problems.push(translucentConflict(name, foreground, entries, where));
        continue;
      }
      planned.push([node, raised.text]);
      changes.push({
        property: node.prop,
        line,
        before: foreground.text,
        after: raised.text,
        tightest: raised.tightest,
        tightestText: ratio(raised.tightest),
      });
      continue;
    }
    const repaired = repair(foreground.color, entries);
    if (repaired === undefined) {
      problems.push(
        `${name}: no lightness clears every background it is paired with (${[...new Set(entries.map((entry) => entry.pair.background))].join(', ')}). Pair it with fewer backgrounds, or change its hue.`,
      );
      continue;
    }
    planned.push([node, formatOklch(repaired)]);
    const tightest = Math.min(...entries.map((entry) => backgroundRatio(repaired, entry)));
    changes.push({
      property: node.prop,
      line,
      before: foreground.text,
      after: formatOklch(repaired),
      tightest,
      tightestText: ratio(tightest),
    });
  }

  if (problems.length > 0) return notRepaired(problems, report, options.json);

  for (const [node, value] of planned) node.value = value;
  const text = header(options.css) + graded.value.read.root.toString();
  const regraded = gradeCss(text, out, inputs.value.pairs);
  if (regraded.kind === 'invalid') {
    throw new Error(
      `check --fix wrote a copy check cannot read: ${JSON.stringify(regraded.errors)}`,
    );
  }
  const after = regraded.value.pairs.filter((entry) => !holds(entry));
  if (after.length > 0) {
    return notRepaired(
      after.map(
        (entry) =>
          `${where(entry)}: ${entry.achieved === null ? 'unreadable' : ratio(entry.achieved)} after the repair, needs ${ratio(entry.pair.required)}. A repaired value is also a background here.`,
      ),
      report,
      options.json,
    );
  }

  const existing = await readExisting(out);
  if (existing.kind === 'invalid') return existing;
  if (existing.kind === 'foreign') {
    return invalid({
      path: '--out',
      got: JSON.stringify(out),
      expected: 'a new file, or a copy check --fix wrote before',
      hint: 'That file exists and was not written by check --fix, so it is left alone. Choose another --out.',
    });
  }
  try {
    await writeFile(out, text);
  } catch (error) {
    const mapped = fsError(error, out, '--out');
    if (mapped === undefined) throw error;
    return invalid({ ...mapped, expected: 'a file that can be written' });
  }

  const repaired = buildCheckReport(regraded.value);
  if (options.json) {
    return { kind: 'pass', output: reportJson(repaired, { changes, conflicts: [], file: out }) };
  }
  const rows = changes.map(
    (change) =>
      `| ${change.property} | ${String(change.line)} | ${change.before} | ${change.after} | ${change.tightestText} |`,
  );
  const painted = changes.flatMap((change) =>
    change.band === undefined
      ? []
      : [
          `${change.property} (line ${String(change.line)}) is solved as painted at its class's opacity, and ${moved(change.band)}. Anything drawn in it solid, such as a focus border, changes with it.`,
        ],
  );
  return {
    kind: 'pass',
    output: [
      `## Repaired ${String(changes.length)} ${changes.length === 1 ? 'value' : 'values'}`,
      '',
      '| Property | Line | Before | After | Tightest |',
      '| --- | --- | --- | --- | --- |',
      ...rows,
      '',
      ...(painted.length > 0 ? [...painted, ''] : []),
      `Wrote ${out}. ${options.css} is unchanged. Graded again:`,
      '',
      checkMarkdown(repaired),
    ].join('\n'),
  };
}

/**
 * Whether two paths name one file: the same path, or, when both exist, the same file through
 * a symlink, a hard link or another spelling on a case-insensitive filesystem.
 */
async function sameFile(a: string, b: string): Promise<boolean> {
  if (resolvePath(a) === resolvePath(b)) return true;
  try {
    const [x, y] = await Promise.all([stat(a), stat(b)]);
    return x.dev === y.dev && x.ino === y.ino;
  } catch (error) {
    // A path that cannot be read is not the source; reading or writing it later reports why.
    if (errorCode(error) !== undefined) return false;
    throw error;
  }
}

/** What `node` paints in every theme where the cascade applies it, through any var(). */
function paints(read: CssRead, node: Declaration): string[] {
  return read.themes.flatMap((block, theme) => {
    if (block.declarations.get(node.prop)?.node !== node) return [];
    const resolved = resolve(read, theme, node.prop);
    return [resolved.kind === 'value' ? resolved.text : `unreadable in ${block.theme.name}`];
  });
}

function colorText(entry: GradedPair): string {
  const { foreground } = entry;
  return foreground.kind === 'color' || foreground.kind === 'translucent' ? foreground.text : '';
}

type Translucent = Extract<SideRead, { kind: 'translucent' }>;

/** A band as the end of a sentence: `turns near-black`, `barely moves`. */
function moved(band: Band): string {
  return band === 'barely moves' ? band : `turns ${band}`;
}

/** Each pair as the painted solve takes it: its background, and the alpha `check` graded at. */
function paintedTargets(entries: readonly GradedPair[], own: number): PaintedTarget[] {
  return entries.flatMap((entry) =>
    entry.background.kind === 'color'
      ? [
          {
            background: entry.background.color,
            alpha: own * entry.alpha,
            required: entry.pair.required,
          },
        ]
      : [],
  );
}

/**
 * Whether `foreground` at `alpha` clears every pair's ratio plus `margin`, each pair's class
 * painting it at that pair's alpha on top.
 */
function clearsAt(
  foreground: Translucent,
  alpha: number,
  entries: readonly GradedPair[],
  margin: number,
): boolean {
  return entries.every(
    (entry) =>
      (contrast({ ...foreground, alpha }, entry.background, entry.alpha) ?? 0) >=
      Math.min(entry.pair.required + margin, MAX_RATIO),
  );
}

/**
 * The value written for a translucent foreground: its colour as `oklch()` emits it, so the
 * search grades what the copy will hold, at the lowest whole-percent alpha above its own and
 * below opaque that clears every pair with headroom, else without. Undefined if none does.
 */
function repairAlpha(
  given: Translucent,
  entries: readonly GradedPair[],
): { readonly text: string; readonly tightest: number } | undefined {
  // On the emission lattice first, as an opaque repair is, so the value written is the value
  // graded, and never in exponent form, as String(1e-7) would print it.
  const emitted = formatOklch({
    l: quantizeLightness(given.color.l),
    c: floorChroma(given.color.c),
    h: quantizeHue(given.color.h),
  });
  const color = parseEmittedOklch(emitted);
  if (color === null) {
    throw new Error(`The library emitted a value its own audit cannot read: ${emitted}`);
  }
  const foreground = { ...given, color };
  const alphas = Array.from({ length: 99 }, (_, n) => (n + 1) / 100).filter(
    (alpha) => alpha > given.alpha,
  );
  const alpha =
    alphas.find((candidate) => clearsAt(foreground, candidate, entries, HEADROOM)) ??
    alphas.find((candidate) => clearsAt(foreground, candidate, entries, 0));
  if (alpha === undefined) return undefined;
  return {
    text: `${emitted.slice(0, -1)} / ${percent(alpha)})`,
    tightest: Math.min(
      ...entries.map(
        (entry) => contrast({ ...foreground, alpha }, entry.background, entry.alpha) ?? 0,
      ),
    ),
  };
}

/** Why a translucent value is left as it is: the tightest pair it fails, and what would do. */
function translucentConflict(
  name: string,
  foreground: Translucent,
  entries: readonly GradedPair[],
  where: (entry: GradedPair) => string,
): string {
  const failing = entries.filter((entry) => !holds(entry));
  const worst = [...failing].sort((a, b) => (a.achieved ?? 0) - (b.achieved ?? 0))[0];
  const fails =
    worst === undefined
      ? ''
      : `, which paints ${ratio(worst.achieved ?? 0)} on ${worst.pair.background} for ${where(worst)}, needing ${ratio(worst.pair.required)}`;
  const advice = clearsAt(foreground, 1, entries, 0)
    ? 'No alpha below opaque clears every background it is paired with, and check --fix does not make a translucent value opaque, since that changes how it paints everywhere. Give an opaque colour and check --fix can solve it.'
    : 'No opacity of this colour clears every background it is paired with. Give an opaque colour and check --fix can solve it.';
  return `${name}: translucent at ${percent(foreground.alpha)}${fails}. ${advice}`;
}

function backgroundRatio(color: Oklch, entry: GradedPair): number {
  if (entry.background.kind !== 'color') return 0;
  return gradeEmitted(color, entry.background.color);
}

/**
 * The value nearest the given one that clears every pair it is in. The direction is the one
 * the tightest pair implies, as `fit` infers it; the other is tried when that fails. A bound
 * that misses the headroom but clears every required ratio is taken, as `fit` takes it.
 */
function repair(given: Oklch, entries: readonly GradedPair[]): Oklch | undefined {
  const backgrounds: Oklch[] = [];
  for (const entry of entries) {
    if (entry.background.kind === 'color') backgrounds.push(entry.background.color);
  }
  const target = Math.min(
    Math.max(...entries.map((entry) => entry.pair.required)) + HEADROOM,
    MAX_RATIO,
  );
  const tightest = [...entries].sort((a, b) => (a.achieved ?? 0) - (b.achieved ?? 0))[0];
  if (tightest?.background.kind !== 'color') return undefined;
  const start = fitColor(given.l, given.c, given.h);
  const first: Mode =
    relativeLuminance(start) <= relativeLuminance(tightest.background.color) ? 'light' : 'dark';

  for (const mode of [first, first === 'light' ? 'dark' : 'light'] as const) {
    const outcome = solve({
      chroma: given.c,
      hue: given.h,
      backgrounds,
      required: target,
      mode,
      start: given.l,
    });
    if (entries.every((entry) => backgroundRatio(outcome.color, entry) >= entry.pair.required)) {
      return outcome.color;
    }
  }
  return undefined;
}

type Existing =
  | { readonly kind: 'absent' }
  | { readonly kind: 'ours' }
  | { readonly kind: 'foreign' }
  | { readonly kind: 'invalid'; readonly errors: readonly ConfigError[] };

async function readExisting(path: string): Promise<Existing> {
  try {
    const text = await readFile(path, 'utf8');
    return text.startsWith(HEADER_PREFIX) ? { kind: 'ours' } : { kind: 'foreign' };
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { kind: 'absent' };
    const mapped = fsError(error, path, '--out');
    if (mapped === undefined) throw error;
    return { kind: 'invalid', errors: [{ ...mapped, expected: 'a file that can be written' }] };
  }
}

/** `report` is the stylesheet as it stands, since nothing was written. */
function notRepaired(
  problems: readonly string[],
  report: CheckReport,
  json: boolean,
): CommandOutcome {
  const heading = `## Not repaired: ${String(problems.length)} ${problems.length === 1 ? 'conflict' : 'conflicts'}. Nothing written.`;
  return {
    kind: 'unmet',
    output: json
      ? reportJson(report, { ok: false, changes: [], conflicts: problems, file: null })
      : `${[heading, '', ...problems.map((line) => `- ${line}`)].join('\n')}\n`,
  };
}
