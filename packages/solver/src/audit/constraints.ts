/**
 * Every contrast constraint the emitted set must hold, derived from the configuration.
 *
 * Token names are rebuilt here from the configuration keys rather than imported from the
 * solver, so a naming change in one and not the other surfaces as a missing token rather
 * than passing quietly.
 */
import type { SolverConfig } from '../types.ts';

/** WCAG 2.2 thresholds. Not the solver's targets, which carry headroom above these. */
export const WCAG = {
  /** 1.4.3, text and images of text. */
  text: 4.5,
  /** 1.4.11, non-text contrast. Control boundaries. */
  nonText: 3.0,
} as const;

export type ConstraintKind =
  | 'text-on-surface'
  | 'semantic-on-tint'
  | 'semantic-on-surface'
  | 'accent-as-text'
  | 'label-on-accent'
  | 'accent-on-tint'
  | 'border-on-surface';

export interface Constraint {
  /** Stable machine identity. Safe to key UI state on. */
  readonly id: string;
  readonly kind: ConstraintKind;
  /** What to say when it fails. Sentence case, user-facing names. */
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly required: number;
}

const SURFACES = ['surface-0', 'surface-1', 'surface-2'] as const;
const TEXT = ['text-primary', 'text-secondary', 'text-muted'] as const;

export function constraintsFor(config: SolverConfig): readonly Constraint[] {
  const constraints: Constraint[] = [];

  const add = (
    kind: ConstraintKind,
    label: string,
    foreground: string,
    background: string,
    required: number,
  ): void => {
    constraints.push({
      id: `${foreground}|${background}`,
      kind,
      label,
      foreground,
      background,
      required,
    });
  };

  for (const text of TEXT) {
    for (const surface of SURFACES) {
      add('text-on-surface', `${text} on ${surface}`, text, surface, WCAG.text);
    }
  }

  for (const semantic of config.semantics) {
    const fg = `${semantic.key}-fg`;
    add('semantic-on-tint', `${semantic.label} on its tint`, fg, `${semantic.key}-bg`, WCAG.text);
    for (const surface of SURFACES) {
      add('semantic-on-surface', `${semantic.label} on ${surface}`, fg, surface, WCAG.text);
    }
  }

  for (const product of config.products) {
    const base = `accent-${product.key}`;
    add('label-on-accent', `Label on ${product.name}`, 'on-accent', base, WCAG.text);
    add(
      'label-on-accent',
      `Label on ${product.name} hover`,
      'on-accent',
      `${base}-hover`,
      WCAG.text,
    );
    for (const surface of SURFACES) {
      add('accent-as-text', `${product.name} as text on ${surface}`, base, surface, WCAG.text);
    }
    add(
      'accent-on-tint',
      `${product.name} on its tint`,
      `${base}-on-muted`,
      `${base}-muted`,
      WCAG.text,
    );
  }

  // `border` is exempt: decorative separation carrying no information.
  for (const surface of SURFACES) {
    add('border-on-surface', `border-strong on ${surface}`, 'border-strong', surface, WCAG.nonText);
  }

  return constraints;
}
