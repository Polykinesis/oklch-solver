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
import { audit, auditContrast, constraintsFor, parseEmittedOklch } from '@polykinesis/oklch-solver';

/** One row per foreground: the pair it holds with the least margin. */
export interface TokenRow {
  readonly token: string;
  readonly against: string;
  readonly required: number;
  /** Null when either value is missing or unreadable; the failure says which. */
  readonly achieved: number | null;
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
    return { token, ...pair, solve };
  });

  return {
    mode: set.mode,
    tokens: set.tokens.size,
    checked: result.checked,
    unmet: result.failures.length,
    rows,
    failures: result.failures.map(toEntry),
    failureLines: result.failures.map(describe),
  };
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
      row.achieved === null ? 'unreadable' : ratio(row.achieved),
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
    const clamped = mode.rows.flatMap((row) =>
      row.solve.kind === 'clamped'
        ? [
            `- ${row.token} could not reach its ${String(row.solve.target)}:1 target by moving lightness. It stops at L ${String(row.solve.lightnessBound)}. Lower its chroma or change its hue.`,
          ]
        : [],
    );
    if (clamped.length > 0) lines.push('', '### Clamped', '', ...clamped);
    if (mode.failureLines.length > 0) {
      lines.push('', '### Unmet', '', ...mode.failureLines.map((line) => `- ${line}`));
    }
    return lines.join('\n');
  });
  return `${sections.join('\n\n')}\n`;
}

export function reportJson(report: Report, extra: Readonly<Record<string, unknown>> = {}): string {
  return `${JSON.stringify({ ...report, ...extra }, null, 2)}\n`;
}
