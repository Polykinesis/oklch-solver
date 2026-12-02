/**
 * What a solve or an audit found, as Markdown for a person and JSON for a program.
 *
 * The verdict is the library's `audit()`, unchanged. The per-token rows add what the
 * verdict leaves out, the achieved ratio on passing pairs, and they get it from the same
 * exported functions the audit uses (`constraintsFor`, `parseEmittedOklch`,
 * `auditContrast`), reading the emitted strings. No colour maths lives here.
 *
 * Displayed ratios are floored to two places, never rounded: 4.497 must not print as a
 * passing 4.50. That includes the unmet lines, which is why they are written here rather
 * than taken from the library's `describeFailure`, which rounds.
 */
import type {
  AuditFailure,
  Mode,
  SolverConfig,
  TokenOutcome,
  TokenSet,
} from '@polykinesis/oklch-solver';
import {
  LIGHTNESS_MAX,
  audit,
  auditContrast,
  constraintsFor,
  defaultConfig,
  parseEmittedOklch,
} from '@polykinesis/oklch-solver';
import type { Graded, GradedPair, SideRead } from './commands/check.ts';
import { shadcn } from './libraries/shadcn.ts';
import type { RouteCost, Suggestion } from './suggest.ts';
import { suggest } from './suggest.ts';

/** One row per foreground: the pair it holds with the least margin. */
export interface TokenRow {
  readonly token: string;
  readonly against: string;
  readonly required: number;
  /** Null when either value is missing or unreadable; the failure says which. */
  readonly achieved: number | null;
  /** The Achieved cell: floored, or `unreadable`. Quote this rather than rounding `achieved`. */
  readonly achievedText: string;
  readonly solve: SolveSummary;
}

export type SolveSummary =
  | { readonly kind: 'satisfied'; readonly target: number }
  | { readonly kind: 'clamped'; readonly target: number; readonly lightnessBound: number }
  /** A brand colour given with its lightness, shipped as written because it already passes. */
  | { readonly kind: 'kept' }
  /** Held at a designed value, such as `on-accent`. */
  | { readonly kind: 'not-solved' }
  /** Read back from a file by `audit`: there is no record of how it was made. */
  | { readonly kind: 'not-recorded' };

export type FailureEntry =
  | {
      readonly kind: 'contrast';
      readonly label: string;
      readonly foreground: string;
      readonly background: string;
      readonly required: number;
      readonly achieved: number;
    }
  | { readonly kind: 'missing-token'; readonly label: string; readonly token: string }
  | {
      readonly kind: 'unreadable-value';
      readonly label: string;
      readonly token: string;
      readonly value: string;
    };

export interface ModeReport {
  readonly mode: Mode;
  readonly tokens: number;
  readonly checked: number;
  readonly unmet: number;
  readonly rows: readonly TokenRow[];
  readonly failures: readonly FailureEntry[];
  /** One line per failure, kept so Markdown and JSON say the same words. */
  readonly failureLines: readonly string[];
  /** One line per clamped token, with what to change, if anything. Same words in both. */
  readonly clampedLines: readonly string[];
}

export interface Report {
  readonly ok: boolean;
  readonly modes: readonly ModeReport[];
}

export function buildReport(sets: readonly TokenSet[], config: SolverConfig): Report {
  const modes = sets.map((set) => buildModeReport(set, config));
  return { ok: modes.every((mode) => mode.unmet === 0), modes };
}

function buildModeReport(set: TokenSet, config: SolverConfig): ModeReport {
  const result = audit(set, config);
  // A set read back from a file carries no outcomes at all; a solved set always has some.
  const recorded = set.outcomes.size > 0;
  const read = (name: string) => {
    const token = set.tokens.get(name);
    return token === undefined ? null : parseEmittedOklch(token.css);
  };

  const tightest = new Map<
    string,
    { against: string; required: number; achieved: number | null }
  >();
  for (const constraint of constraintsFor(config)) {
    const fg = read(constraint.foreground);
    const bg = read(constraint.background);
    const achieved = fg === null || bg === null ? null : auditContrast(fg, bg);
    const current = tightest.get(constraint.foreground);
    if (
      current === undefined ||
      margin(achieved, constraint.required) < margin(current.achieved, current.required)
    ) {
      tightest.set(constraint.foreground, {
        against: constraint.background,
        required: constraint.required,
        achieved,
      });
    }
  }

  const rows = [...tightest].map(([token, pair]): TokenRow => {
    const outcome = set.outcomes.get(token);
    const solve: SolveSummary = !recorded
      ? { kind: 'not-recorded' }
      : outcome === undefined
        ? { kind: 'not-solved' }
        : summarise(outcome);
    return { token, ...pair, achievedText: achievedText(pair.achieved), solve };
  });

  // A clamped token whose own pairs all pass needs no change, whatever else fails.
  const failing = new Set(
    result.failures.flatMap((failure) => [
      failure.constraint.foreground,
      failure.constraint.background,
    ]),
  );
  return {
    mode: set.mode,
    tokens: set.tokens.size,
    checked: result.checked,
    unmet: result.failures.length,
    rows,
    failures: result.failures.map(toEntry),
    failureLines: result.failures.map(describe),
    clampedLines: rows.flatMap((row) =>
      row.solve.kind === 'clamped'
        ? [clampLine(row.token, row.solve, set.mode, config.neutral.depth, !failing.has(row.token))]
        : [],
    ),
  };
}

const DEFAULT_DEPTH = defaultConfig.neutral.depth;

/** The greys that sit on the page: their room in dark mode is set by how light it is. */
const isNeutral = (token: string): boolean =>
  token.startsWith('text-') || token === 'border-strong';

/**
 * Why a token missed its target, and what to change. A dark token stopped at the top of
 * the lightness range has no room left on the page: `neutral.depth` is the cause, whatever
 * its chroma, so the line says so rather than send the reader after the wrong field.
 */
function clampLine(
  token: string,
  solve: Extract<SolveSummary, { kind: 'clamped' }>,
  mode: Mode,
  depth: number,
  /** Every pair this token is on meets WCAG, whatever other tokens do. */
  ownPairsHold: boolean,
): string {
  const stop = `${token} could not reach its ${String(solve.target)}:1 target by moving lightness. It stops at L ${String(solve.lightnessBound)}.`;
  if (ownPairsHold) return `${stop} Every pair still meets WCAG; nothing has to change.`;
  const atTop = mode === 'dark' && solve.lightnessBound === LIGHTNESS_MAX;
  const now = `now ${String(depth)}; default ${String(DEFAULT_DEPTH)}`;
  if (atTop && isNeutral(token)) {
    return `${stop} The dark page is too light: lower neutral.depth (${now}).`;
  }
  if (atTop && depth > DEFAULT_DEPTH) {
    return `${stop} Lower neutral.depth first (${now}), then its chroma or hue.`;
  }
  return `${stop} Lower its chroma or change its hue.`;
}

function summarise(outcome: TokenOutcome): SolveSummary {
  switch (outcome.kind) {
    case 'satisfied':
      return { kind: 'satisfied', target: outcome.required };
    case 'clamped':
      return { kind: 'clamped', target: outcome.required, lightnessBound: outcome.lightnessBound };
    case 'kept':
      return { kind: 'kept' };
  }
}

/** Unreadable pairs sort first: they are the least certain. */
function margin(achieved: number | null, required: number): number {
  return achieved === null ? Number.NEGATIVE_INFINITY : achieved / required;
}

function toEntry(failure: AuditFailure): FailureEntry {
  const label = failure.constraint.label;
  switch (failure.kind) {
    case 'contrast':
      return {
        kind: 'contrast',
        label,
        foreground: failure.constraint.foreground,
        background: failure.constraint.background,
        required: failure.constraint.required,
        achieved: failure.achieved,
      };
    case 'missing-token':
      return { kind: 'missing-token', label, token: failure.token };
    case 'unreadable-value':
      return { kind: 'unreadable-value', label, token: failure.token, value: failure.value };
  }
}

/** As the library's `describeFailure`, with the ratio floored. */
function describe(failure: AuditFailure): string {
  const label = failure.constraint.label;
  switch (failure.kind) {
    case 'contrast':
      return `${label}: ${ratio(failure.achieved)}, needs ${ratio(failure.constraint.required)}`;
    case 'missing-token':
      return `${label}: no token named ${failure.token}`;
    case 'unreadable-value':
      return `${label}: cannot read ${failure.token} value ${failure.value}`;
  }
}

export function ratio(value: number): string {
  return `${(Math.floor(value * 100) / 100).toFixed(2)}:1`;
}

/** A ratio as every table cell and `…Text` field shows it; null is a side that was not read. */
export function achievedText(achieved: number | null): string {
  return achieved === null ? 'unreadable' : ratio(achieved);
}

function solveCell(solve: SolveSummary): string {
  switch (solve.kind) {
    case 'satisfied':
      return `target ${String(solve.target)}:1`;
    case 'clamped':
      return `clamped at L ${String(solve.lightnessBound)}`;
    case 'kept':
      return 'kept as given';
    case 'not-solved':
      return 'fixed';
    case 'not-recorded':
      return '';
  }
}

export function reportMarkdown(report: Report): string {
  const sections = report.modes.map((mode) => {
    const holding = mode.checked - mode.unmet;
    // An audited file has no solve record, so the column would only say nothing 29 times.
    const showSolve = mode.rows.some((row) => row.solve.kind !== 'not-recorded');
    const cells = (row: TokenRow): string[] => [
      row.token,
      row.against,
      ratio(row.required),
      row.achievedText,
      ...(showSolve ? [solveCell(row.solve)] : []),
    ];
    const heading = [
      'Token',
      'Tightest against',
      'Needs',
      'Achieved',
      ...(showSolve ? ['Solve'] : []),
    ];
    const lines = [
      `## ${mode.mode}: ${String(holding)} of ${String(mode.checked)} constraints hold across ${String(mode.tokens)} tokens`,
      '',
      `| ${heading.join(' | ')} |`,
      `|${heading.map(() => ' --- |').join('')}`,
      ...mode.rows.map((row) => `| ${cells(row).join(' | ')} |`),
    ];
    if (mode.clampedLines.length > 0) {
      lines.push('', '### Clamped', '', ...mode.clampedLines.map((line) => `- ${line}`));
    }
    if (mode.failureLines.length > 0) {
      lines.push('', '### Unmet', '', ...mode.failureLines.map((line) => `- ${line}`));
    }
    return lines.join('\n');
  });
  return `${sections.join('\n\n')}\n`;
}

export function reportJson(
  report: Report | CheckReport,
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return `${JSON.stringify({ ...report, ...extra }, null, 2)}\n`;
}

/** One graded pair, as `check` shows it. */
export interface PairRow {
  readonly label: string;
  readonly kind: string;
  /** The property and what it resolved to, as the table cell shows them, with any alpha. */
  readonly foreground: string;
  readonly background: string;
  /** The class opacity the foreground was graded at; 1 for solid. */
  readonly alpha: number;
  readonly required: number;
  /** Null when either side could not be read; the failure line says why. */
  readonly achieved: number | null;
  /** The Achieved cell: floored, or `unreadable`. Quote this rather than rounding `achieved`. */
  readonly achievedText: string;
  readonly holds: boolean;
}

export interface ThemeCheck {
  readonly theme: string;
  readonly checked: number;
  readonly holding: number;
  readonly rows: readonly PairRow[];
  readonly failureLines: readonly string[];
}

export interface CheckReport {
  readonly ok: boolean;
  readonly themes: readonly ThemeCheck[];
  /** What a reader should know about how rows were graded: imports, sRGB, translucency. */
  readonly notes: readonly string[];
  /** Colour properties no pair grades and `ignore` does not list. They do not change `ok`. */
  readonly uncovered: readonly string[];
  /** Changes to the stylesheet `check` has proved, with each route's cost as a band. */
  readonly suggestions: readonly Suggestion[];
}

const NUMBERED = /^(.*?)(\d+)$/;
const PLAIN_NUMBER = /^(?:0|[1-9]\d*)$/;

/**
 * Properties as the Notes line names them, in order, with a numbered family written once:
 * `--chart-1` to `--chart-5` as `--chart-1..5`. Only a plain run collapses: no gap, no
 * number twice, no leading zero. Any other family is listed as written, each where it was,
 * so the line never names a property the file does not declare.
 */
export function collapseFamilies(properties: readonly string[]): string[] {
  const families = new Map<string, string[]>();
  for (const property of properties) {
    const match = NUMBERED.exec(property);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    families.set(match[1], [...(families.get(match[1]) ?? []), match[2]]);
  }
  const written = new Set<string>();
  const out: string[] = [];
  for (const property of properties) {
    const prefix = NUMBERED.exec(property)?.[1];
    const range = prefix === undefined ? undefined : plainRun(families.get(prefix) ?? []);
    if (prefix === undefined || range === undefined) {
      out.push(property);
      continue;
    }
    if (written.has(prefix)) continue;
    written.add(prefix);
    out.push(`${prefix}${range}`);
  }
  return out;
}

/** `1..5` for suffixes written plainly that run from 1 to 5, each once; else undefined. */
function plainRun(suffixes: readonly string[]): string | undefined {
  if (suffixes.length < 2 || !suffixes.every((suffix) => PLAIN_NUMBER.test(suffix))) {
    return undefined;
  }
  const sorted = suffixes.map(Number).sort((a, b) => a - b);
  const first = sorted[0] ?? 0;
  if (!sorted.every((n, i) => n === first + i)) return undefined;
  return `${String(first)}..${String(sorted.at(-1) ?? first)}`;
}

function sideCell(property: string, side: SideRead): string {
  switch (side.kind) {
    case 'color':
    case 'translucent':
    case 'unreadable':
      return `${property} ${side.text}`;
    case 'missing':
      return `${property} (not declared)`;
    case 'unresolved':
      return `${property} (var(${side.name}) not declared)`;
    case 'cycle':
      return `${property} (refers to itself)`;
  }
}

/** An alpha as CSS writes it: 0.15 is `15%`. */
export const percent = (alpha: number): string => `${String(Math.round(alpha * 1000) / 10)}%`;

type Role = 'foreground' | 'background';

function sideFailure(
  label: string,
  property: string,
  side: SideRead,
  theme: string,
  role: Role,
): string[] {
  switch (side.kind) {
    case 'color':
      return [];
    case 'translucent':
      return role === 'foreground'
        ? []
        : [
            `${label}: ${property} is translucent (${percent(side.alpha)}) in ${theme}, so what it paints depends on what shows through it, which this pair does not name. Give it opaque, or pair the colour it sits on.`,
          ];
    case 'missing':
      return [`${label}: ${property} is not declared for ${theme}`];
    case 'unresolved':
      return [`${label}: ${property} uses var(${side.name}), which is not declared`];
    case 'cycle':
      return [`${label}: ${property} refers to itself through ${side.chain.join(' -> ')}`];
    case 'unreadable':
      return [`${label}: cannot read ${property} value ${side.text}: ${side.reason}`];
  }
}

/** Why a pair could not be graded in one theme: one line per side that cannot be graded. */
export function readFailures(entry: GradedPair, theme: string): string[] {
  const { label, foreground, background } = entry.pair;
  return [
    ...sideFailure(label, foreground, entry.foreground, theme, 'foreground'),
    ...sideFailure(label, background, entry.background, theme, 'background'),
  ];
}

export function buildCheckReport(graded: Graded): CheckReport {
  const notes = new Set(graded.read.notes);
  const gap = inputGroupGap(graded);
  const themes = graded.themes.map((theme, index): ThemeCheck => {
    const entries = graded.pairs.filter((entry) => entry.theme === index);
    const rows = entries.map((entry) => pairRow(entry));
    const failureLines = entries.flatMap((entry) => {
      const reads = readFailures(entry, theme.name);
      if (reads.length > 0) return reads;
      const { label, required } = entry.pair;
      return entry.achieved !== null && entry.achieved < required
        ? [`${label}: ${ratio(entry.achieved)}, needs ${ratio(required)}`]
        : [];
    });
    if (gap !== undefined) failureLines.push(gap);
    for (const entry of entries) {
      for (const [property, side] of [
        [entry.pair.foreground, entry.foreground],
        [entry.pair.background, entry.background],
      ] as const) {
        if (side.kind === 'color' && side.outOfGamut) {
          notes.add(
            `${property} in ${theme.name} is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.`,
          );
        }
      }
      if (entry.foreground.kind === 'translucent') {
        notes.add(
          `${entry.pair.foreground} in ${theme.name} is translucent (${percent(entry.foreground.alpha)}). Each pair grades it as painted on that pair's background${entry.foreground.outOfGamut ? ', clipped to sRGB first as the browser clips it' : ''}.`,
        );
      }
    }
    return {
      theme: theme.name,
      checked: rows.length,
      holding: rows.filter((row) => row.holds).length,
      rows,
      failureLines,
    };
  });
  for (const note of focusNotes(graded)) notes.add(note);
  if (graded.uncovered.length > 0) {
    notes.add(
      `No pair grades ${collapseFamilies(graded.uncovered).join(', ')}. Pair each where it is painted, or list it under ignore with the reason.`,
    );
  }
  return {
    ok: themes.every((theme) => theme.holding === theme.checked),
    themes,
    notes: [...notes],
    uncovered: graded.uncovered,
    suggestions: suggest(graded),
  };
}

/**
 * What the focus rules mean for the ring's pairs: which rules paint and which do not, and
 * why. Nothing when no pair grades the ring.
 */
function focusNotes(graded: Graded): string[] {
  const { ring, fill } = shadcn;
  const rings = graded.pairs.filter((entry) => entry.pair.foreground === ring);
  if (rings.length === 0) return [];
  const { rules, coverage } = graded.focus;
  const notes: string[] = [];
  for (const rule of rules) {
    const at = ruleAt([rule.line]);
    switch (rule.kind) {
      case 'found':
        break;
      case 'layered':
        notes.push(
          `${at} is inside ${rule.layer === '' ? 'an anonymous @layer' : `@layer ${rule.layer}`}. A layered rule loses to Tailwind's outline-none unless its layer comes after utilities, so check does not count it. Move it out of @layer.`,
        );
        break;
      case 'no-outline':
        notes.push(
          Number.isFinite(Number.parseFloat(rule.width))
            ? `${at} sets the outline width to ${rule.width}, which draws nothing, so check does not count it.`
            : `${at} sets the outline width to ${rule.width}, which check cannot read, so it does not count it.`,
        );
        break;
      case 'conditional':
        notes.push(
          `${at} applies only under ${rule.condition}, so check grades ${ring} as if it were absent.`,
        );
        break;
      case 'keeps-halo':
        notes.push(
          `${at} does not clear --tw-ring-shadow, so the translucent ring still draws under the outline. Add --tw-ring-shadow: 0 0 #0000; to it.`,
        );
        break;
    }
  }
  if (coverage === undefined) return notes;
  const found = rules.filter((rule) => rule.kind === 'found');
  const at = ruleAt(found.map((rule) => rule.line));
  const missing = [...coverage.missing.actions, ...coverage.missing.fields];
  if (rings.some((entry) => entry.pair.alpha < 1)) {
    if (missing.length > 0) {
      notes.push(
        `${at} leaves ${missing.join(', ')} on the translucent ring, so pairs on ${ring} with an alpha are graded at it.`,
      );
    } else {
      notes.push(
        `${at} draws ${ring} as a solid outline on every control, so pairs on ${ring} with an alpha are graded solid.`,
      );
    }
  }
  // An offset keeps the outline off the control's fill, which a solved palette makes the same
  // colour as the ring. The price is two lines on controls shadcn borders in the ring: said
  // here so nobody takes it for a fault (owner, 2026-12-02).
  const clear = found.filter((rule) => !rule.flush);
  if (clear.length > 0) {
    const offsets = new Set(clear.map((rule) => rule.offset));
    const [only] = offsets;
    const gap = offsets.size === 1 && only !== undefined ? `${only} from` : 'clear of';
    const draws = clear.length === 1 ? 'draws its outline' : 'draw their outlines';
    notes.push(
      `${ruleAt(clear.map((rule) => rule.line))} ${draws} ${gap} the control, so controls shadcn borders in ${ring} on focus show two lines, border then outline. That is expected; with no offset, check also grades ${ring} on the control's fill.`,
    );
  }
  if (coverage.flush && rings.some((entry) => entry.pair.background === fill)) {
    const flush = ruleAt(found.filter((rule) => rule.flush).map((rule) => rule.line));
    notes.push(
      `${flush} has no outline-offset above 0, so the outline meets the control's own fill. check also grades ${ring} on ${fill}.`,
    );
  }
  return notes;
}

/**
 * The Unmet line for input groups a rule that draws the ring solid leaves out. They still
 * paint the translucent ring on their container, which the solid grading hides, so it sits
 * with the failures, though it changes no count and no exit code: a project without input
 * groups has nothing to fix (owner, 2026-12-01).
 */
function inputGroupGap(graded: Graded): string | undefined {
  const { coverage } = graded.focus;
  if (coverage === undefined || coverage.inputGroups) return undefined;
  if (coverage.missing.actions.length > 0 || coverage.missing.fields.length > 0) return undefined;
  const painted = graded.pairs.some(
    (entry) => entry.pair.foreground === shadcn.ring && entry.pair.alpha < 1,
  );
  if (!painted) return undefined;
  const group = shadcn.inputGroup.split(':has(')[0] ?? shadcn.inputGroup;
  return `Input groups, if the project uses them: the focus rule does not cover ${group}, so they still draw the translucent ring, which this report grades solid. Add ${shadcn.inputGroup} to its selectors to cover them.`;
}

/** `The focus rule at line 3`, or `The focus rules at lines 3 and 9`. */
function ruleAt(lines: readonly number[]): string {
  if (lines.length === 1) return `The focus rule at line ${String(lines[0])}`;
  const head = lines.slice(0, -1).map(String).join(', ');
  return `The focus rules at lines ${head} and ${String(lines.at(-1))}`;
}

function pairRow(entry: GradedPair): PairRow {
  const { label, kind, foreground, background, required } = entry.pair;
  const painted = entry.alpha < 1 ? ` at ${percent(entry.alpha)}` : '';
  return {
    label,
    kind,
    foreground: `${sideCell(foreground, entry.foreground)}${painted}`,
    background: sideCell(background, entry.background),
    alpha: entry.alpha,
    required,
    achieved: entry.achieved,
    achievedText: achievedText(entry.achieved),
    holds: entry.achieved !== null && entry.achieved >= required,
  };
}

export function checkMarkdown(report: CheckReport): string {
  const heading = ['Pair', 'Foreground', 'Background', 'Needs', 'Achieved'];
  const sections = report.themes.map((theme) => {
    const lines = [
      `## ${theme.theme}: ${String(theme.holding)} of ${String(theme.checked)} pairs hold`,
      '',
      `| ${heading.join(' | ')} |`,
      `|${heading.map(() => ' --- |').join('')}`,
      ...theme.rows.map(
        (row) =>
          `| ${[
            row.label,
            row.foreground,
            row.background,
            ratio(row.required),
            row.achievedText,
          ].join(' | ')} |`,
      ),
    ];
    if (theme.failureLines.length > 0) {
      lines.push('', '### Unmet', '', ...theme.failureLines.map((line) => `- ${line}`));
    }
    return lines.join('\n');
  });
  if (report.suggestions.length > 0) {
    sections.push(['## Suggestions', ...report.suggestions.map(suggestionMarkdown)].join('\n\n'));
  }
  if (report.notes.length > 0) {
    sections.push(['## Notes', '', ...report.notes.map((note) => `- ${note}`)].join('\n'));
  }
  return `${sections.join('\n\n')}\n`;
}

/** One suggestion: what it does, the CSS, and each route's cost per theme. Never a value. */
function suggestionMarkdown(suggestion: Suggestion): string {
  const { property } = suggestion;
  const heading = ['Theme', 'Now', 'Rule alone', `Rule, then ${property}`, `No rule, ${property}`];
  const where = suggestion.where.charAt(0).toLowerCase() + suggestion.where.slice(1, -1);
  return [
    `### ${suggestion.id}: draw ${property} as a solid outline`,
    '',
    `A class paints ${property} translucent, and the focus ring fails where it does. This rule draws ${property} as a solid 2px outline, 2px from the control, and clears the translucent ring. Add it exactly as written, ${where}:`,
    '',
    // Tildes, so the report can be pasted inside a backtick fence and still close where it should.
    '~~~css',
    `${suggestion.css}~~~`,
    '',
    `| ${heading.join(' | ')} |`,
    `|${heading.map(() => ' --- |').join('')}`,
    ...suggestion.themes.map(
      (theme) =>
        `| ${[theme.theme, theme.now, theme.ruleAlone, routeCell(theme.withRule), routeCell(theme.keepHalo)].join(' | ')} |`,
    ),
    '',
    suggestion.verify,
    '',
    `On focus, shadcn also draws the border of fields, input groups and bordered buttons in ${property} (${shadcn.border}). With this rule, those controls show two lines: their border, then this outline 2px outside it. The gap keeps the outline off the control's own fill, where it can vanish: a solved palette's ${property} is its ${shadcn.fill}. To change the look, change the outline's width or style, or ${property} itself, then run check again.`,
  ].join('\n');
}

function routeCell(cost: RouteCost): string {
  switch (cost.kind) {
    case 'unchanged':
      return `no change, ${cost.reaches}`;
    case 'moves':
      return `${cost.band}, ${cost.reaches}`;
    case 'none':
      return 'no lightness clears';
  }
}
