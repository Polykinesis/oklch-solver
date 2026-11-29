/**
 * `oklch-solver check <file.css> <pairs.json> --fix --key <key> [--out <path>]`: a repaired
 * copy of a palette, written beside it. Paid: `cli.ts` refuses it without a valid key.
 *
 * - Pairs are grouped by the declaration that holds each foreground's colour, past any
 *   `var()` hops. That one value is solved against every background it is paired with, in
 *   every theme where it is the value painted, pairs that already hold included, so a
 *   repair cannot break a pair that held. It is solved to the highest ratio among its pairs
 *   plus the same headroom `fit` uses, keeping its hue and as much chroma as sRGB allows.
 * - Backgrounds never move. A value that is also another pair's background is graded
 *   again after the move, with the rest of the copy.
 * - Opacity never moves. A translucent value is graded as painted, as `check` grades it;
 *   one that fails is a conflict, named with the lowest alpha at which it would hold.
 * - The copy is the source with only those values replaced, written as `oklch()`, under a
 *   one-line header. It is graded by the same code as `check`, and written only if every
 *   pair then holds; otherwise nothing is written and each conflict is named (exit 1), as
 *   `solve` writes nothing that fails.
 * - The source is never written. An existing copy is replaced only if it carries the
 *   header, so a re-run works and nothing else is overwritten.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import type { Mode, Oklch } from '@polykinesis/oklch-solver';
import { fitColor, formatOklch, relativeLuminance, solve } from '@polykinesis/oklch-solver';
import type { Declaration } from 'postcss';
import type { ConfigError } from '../config.ts';
import {
  buildCheckReport,
  checkMarkdown,
  percent,
  ratio,
  readFailures,
  reportJson,
} from '../report.ts';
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
}

/** `styles.css` becomes `styles.fixed.css`, beside it. */
export function defaultOut(source: string): string {
  const name = basename(source);
  const stem = name.toLowerCase().endsWith('.css') ? name.slice(0, -4) : name;
  return join(dirname(source), `${stem}.fixed.css`);
}

export async function fixCommand(options: FixOptions): Promise<CommandOutcome> {
  const out = options.out ?? defaultOut(options.css);
  if (resolvePath(out) === resolvePath(options.css)) {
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

  if (graded.value.pairs.every(holds)) {
    const report = buildCheckReport(graded.value);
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
  const planned: [Declaration, Oklch][] = [];
  for (const [node, entries] of groups) {
    if (entries.every(holds)) continue;
    const foreground = entries[0]?.foreground;
    if (foreground?.kind !== 'color' && foreground?.kind !== 'translucent') continue;
    const line = foreground.holder.line;
    const name = `${node.prop} (line ${String(line)})`;
    const texts = new Set(entries.map((entry) => colorText(entry)));
    if (texts.size > 1) {
      problems.push(
        `${name}: its value is composed with var() and paints different colours in different themes (${[...texts].join(', ')}). Give each theme its own declaration.`,
      );
      continue;
    }
    if (foreground.kind === 'translucent') {
      problems.push(translucentConflict(name, foreground, entries, where));
      continue;
    }
    const repaired = repair(foreground.color, entries);
    if (repaired === undefined) {
      problems.push(
        `${name}: no lightness clears every background it is paired with (${[...new Set(entries.map((entry) => entry.pair.background))].join(', ')}). Pair it with fewer backgrounds, or change its hue.`,
      );
      continue;
    }
    planned.push([node, repaired]);
    changes.push({
      property: node.prop,
      line,
      before: foreground.text,
      after: formatOklch(repaired),
      tightest: Math.min(...entries.map((entry) => backgroundRatio(repaired, entry))),
    });
  }

  if (problems.length > 0) return notRepaired(problems, options.json);

  for (const [node, color] of planned) node.value = formatOklch(color);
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

  const report = buildCheckReport(regraded.value);
  if (options.json) {
    return { kind: 'pass', output: reportJson(report, { changes, conflicts: [], file: out }) };
  }
  const rows = changes.map(
    (change) =>
      `| ${change.property} | ${String(change.line)} | ${change.before} | ${change.after} | ${ratio(change.tightest)} |`,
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
      `Wrote ${out}. ${options.css} is unchanged. Graded again:`,
      '',
      checkMarkdown(report),
    ].join('\n'),
  };
}

function colorText(entry: GradedPair): string {
  const { foreground } = entry;
  return foreground.kind === 'color' || foreground.kind === 'translucent' ? foreground.text : '';
}

/**
 * Why a translucent value is left as it is, with the tightest pair it fails and the lowest
 * whole-percent alpha at which every pair it is in would hold, if there is one.
 */
function translucentConflict(
  name: string,
  foreground: Extract<SideRead, { kind: 'translucent' }>,
  entries: readonly GradedPair[],
  where: (entry: GradedPair) => string,
): string {
  const failing = entries.filter((entry) => !holds(entry));
  const worst = [...failing].sort((a, b) => (a.achieved ?? 0) - (b.achieved ?? 0))[0];
  const fails =
    worst === undefined
      ? ''
      : `, which paints ${ratio(worst.achieved ?? 0)} on ${worst.pair.background} for ${where(worst)}, needing ${ratio(worst.pair.required)}`;
  const alpha = Array.from({ length: 101 }, (_, n) => n / 100)
    .filter((candidate) => candidate > foreground.alpha)
    .find((candidate) =>
      entries.every(
        (entry) =>
          (contrast({ ...foreground, alpha: candidate }, entry.background) ?? 0) >=
          entry.pair.required,
      ),
    );
  const advice =
    alpha === undefined
      ? 'No opacity of this colour clears every background it is paired with; give an opaque colour and check --fix can solve it.'
      : alpha === 1
        ? 'It clears every background it is paired with only when opaque; give an opaque colour and check --fix can solve it.'
        : `At ${percent(alpha)} it would clear every background it is paired with.`;
  return `${name}: translucent at ${percent(foreground.alpha)}${fails}. check --fix does not change opacity. ${advice}`;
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

function notRepaired(problems: readonly string[], json: boolean): CommandOutcome {
  const heading = `## Not repaired: ${String(problems.length)} ${problems.length === 1 ? 'conflict' : 'conflicts'}. Nothing written.`;
  return {
    kind: 'unmet',
    output: json
      ? `${JSON.stringify({ ok: false, changes: [], conflicts: problems, file: null }, null, 2)}\n`
      : `${[heading, '', ...problems.map((line) => `- ${line}`)].join('\n')}\n`,
  };
}
