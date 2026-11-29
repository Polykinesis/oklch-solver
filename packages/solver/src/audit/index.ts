/**
 * Re-derive every constraint from the emitted values and return what does not hold.
 *
 * This is the tool's credibility and nothing else. It shares no colour maths with the
 * solver, does not read the solver's own record of what it achieved, and reads each
 * token's emitted string rather than the float behind it.
 */
import { auditContrast } from './colour.ts';
import { constraintsFor } from './constraints.ts';
import { parseEmittedOklch } from './parse.ts';
import type { Mode, Oklch, SolverConfig, TokenSet } from '../types.ts';
import type { Constraint } from './constraints.ts';

export type { Constraint, ConstraintKind } from './constraints.ts';
export { WCAG, constraintsFor } from './constraints.ts';
export { auditContrast, auditLuminance } from './colour.ts';
export { parseEmittedOklch } from './parse.ts';

export type AuditFailure =
  | { readonly kind: 'contrast'; readonly constraint: Constraint; readonly achieved: number }
  | { readonly kind: 'missing-token'; readonly constraint: Constraint; readonly token: string }
  | {
      readonly kind: 'unreadable-value';
      readonly constraint: Constraint;
      readonly token: string;
      readonly value: string;
    };

export interface AuditResult {
  readonly mode: Mode;
  /** How many constraints were checked. A number is checkable; a tick is not. */
  readonly checked: number;
  readonly failures: readonly AuditFailure[];
}

export function audit(set: TokenSet, config: SolverConfig): AuditResult {
  const constraints = constraintsFor(config);
  const failures: AuditFailure[] = [];
  const parsed = new Map<string, Oklch | null>();

  const read = (name: string): Oklch | null | undefined => {
    const cached = parsed.get(name);
    if (cached !== undefined) return cached;
    const token = set.tokens.get(name);
    if (token === undefined) return undefined;
    const color = parseEmittedOklch(token.css);
    parsed.set(name, color);
    return color;
  };

  for (const constraint of constraints) {
    const foreground = read(constraint.foreground);
    const background = read(constraint.background);

    if (foreground === undefined || background === undefined) {
      failures.push({
        kind: 'missing-token',
        constraint,
        token: foreground === undefined ? constraint.foreground : constraint.background,
      });
      continue;
    }
    if (foreground === null || background === null) {
      const name = foreground === null ? constraint.foreground : constraint.background;
      failures.push({
        kind: 'unreadable-value',
        constraint,
        token: name,
        value: set.tokens.get(name)?.css ?? '',
      });
      continue;
    }

    const achieved = auditContrast(foreground, background);
    if (achieved < constraint.required) {
      failures.push({ kind: 'contrast', constraint, achieved });
    }
  }

  return { mode: set.mode, checked: constraints.length, failures };
}

/** One line per failure, for a terminal or an audit strip. */
export function describeFailure(failure: AuditFailure): string {
  switch (failure.kind) {
    case 'contrast':
      return `${failure.constraint.label}: ${failure.achieved.toFixed(2)}:1, needs ${String(failure.constraint.required)}:1`;
    case 'missing-token':
      return `${failure.constraint.label}: no token named ${failure.token}`;
    case 'unreadable-value':
      return `${failure.constraint.label}: cannot read ${failure.token} value ${failure.value}`;
  }
}
