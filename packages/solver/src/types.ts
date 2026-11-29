/** Which theme is being solved. Never a boolean: the two directions are not negations. */
export type Mode = 'light' | 'dark';

/** A colour in OKLCH. `c` is real OKLCH chroma (0 to ~0.4), not thousandths. */
export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

/** Linear-light sRGB, before the transfer function. Channels may fall outside 0..1. */
export interface LinearRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * One product accent.
 *
 * `key` is already slugged and unique. Slugging and collision handling belong to
 * `@polykinesis/schema`, which depends on this package and not the other way round.
 * `name` is user-facing copy and reaches only audit failure labels.
 */
export interface ProductInput {
  readonly key: string;
  readonly name: string;
  readonly hue: number;
  readonly chroma: number;
}

/** One semantic role. `key` names the tokens, `label` is the copy shown to a reader. */
export interface SemanticInput {
  readonly key: string;
  readonly label: string;
  readonly hue: number;
  readonly chroma: number;
}

/** `depth` is the dark-mode page lightness, in the same 0..1 units as `Oklch.l`. */
export interface NeutralInput {
  readonly hue: number;
  readonly chroma: number;
  readonly depth: number;
}

export interface SolverConfig {
  readonly neutral: NeutralInput;
  readonly products: readonly ProductInput[];
  readonly semantics: readonly SemanticInput[];
}

/** Token names that exist in every set, whatever the configuration holds. */
export type FixedTokenName =
  | 'surface-0'
  | 'surface-1'
  | 'surface-2'
  | 'text-primary'
  | 'text-secondary'
  | 'text-muted'
  | 'border'
  | 'border-strong'
  | 'on-accent';

/** The four tokens every product gets, whatever it is called. */
export type ProductTokenName<K extends string = string> =
  `accent-${K}` | `accent-${K}-hover` | `accent-${K}-muted` | `accent-${K}-on-muted`;

/** The two tokens every semantic role gets. */
export type SemanticTokenName<K extends string = string> = `${K}-fg` | `${K}-bg`;

/**
 * One emitted token.
 *
 * `css` is the value that ships. The audit reads that string and re-parses it, because
 * the emitted value is the only one that counts: a solve landing at 4.5001 in float that
 * serialises to a value reading 4.4987 fails its own audit, and is right to.
 */
export interface Token {
  readonly name: string;
  readonly color: Oklch;
  readonly css: string;
}

/**
 * The outcome of one solve.
 *
 * `clamped` is the only permitted failure: the constraint could not be met anywhere in
 * the searched lightness range, so the value sits at the bound with chroma already fitted.
 * There is no third outcome, and the property tests assert exactly that.
 */
export type SolveOutcome =
  | {
      readonly kind: 'satisfied';
      readonly color: Oklch;
      readonly required: number;
      readonly achieved: number;
    }
  | {
      readonly kind: 'clamped';
      readonly color: Oklch;
      readonly required: number;
      readonly achieved: number;
      readonly lightnessBound: number;
    };

/**
 * The full token set for one theme.
 *
 * A `Map` rather than an object literal: token names are derived from user-supplied
 * product and role names, and a product called `constructor` must not reach a prototype.
 */
export interface TokenSet {
  readonly mode: Mode;
  readonly tokens: ReadonlyMap<string, Token>;
  /** Solve outcomes, keyed by token name. Only tokens that were solved appear. */
  readonly outcomes: ReadonlyMap<string, SolveOutcome>;
}
