/**
 * The whole token set for one theme.
 *
 * Surfaces and tints are held at configured values; only foregrounds move.
 * Every literal in this file is a position in the ramp, never a colour: hue and chroma
 * come from the configuration and lightness comes out of the solver.
 */
import { fitColor } from './fit.ts';
import { clamp01, relativeLuminance } from './oklch.ts';
import { formatOklch } from './quantize.ts';
import { solve } from './solve.ts';
import type {
  Mode,
  Oklch,
  ProductTokenName,
  SemanticTokenName,
  SolveOutcome,
  SolverConfig,
  Token,
  TokenSet,
} from './types.ts';

/**
 * What the solver aims for, which is not what the audit enforces.
 *
 * The audit holds every text pair to WCAG's 4.5 and every control boundary to 3.0. These
 * targets carry headroom above that, so a value re-rounded by a downstream tool still
 * clears the threshold. The text ramp's 12 and 7 are not accessibility numbers at all;
 * they are what separates primary from secondary from muted by eye.
 */
export const SOLVE_TARGETS = {
  textPrimary: 12.0,
  textSecondary: 7.0,
  textMuted: 4.6,
  borderStrong: 3.05,
  foreground: 4.6,
} as const;

/** Where each foreground's walk begins, per theme. */
const STARTS = {
  light: {
    textPrimary: 0.34,
    textSecondary: 0.5,
    textMuted: 0.6,
    borderStrong: 0.76,
    accent: 0.6,
    semantic: 0.58,
  },
  dark: {
    textPrimary: 0.9,
    textSecondary: 0.7,
    textMuted: 0.58,
    borderStrong: 0.4,
    accent: 0.66,
    semantic: 0.68,
  },
} as const;

/** Fixed positions in the ramp. Lightness offsets in dark mode are relative to depth. */
const RAMP = {
  lightSurface0: 0.978,
  lightBorder: 0.917,
  lightAccentTint: 0.957,
  lightSemanticTint: 0.955,
  darkSurface1Offset: 0.038,
  darkSurface2Offset: 0.082,
  darkBorderOffset: 0.125,
  darkTintOffset: 0.12,
  hoverShift: 0.075,
} as const;

/** Neutral chroma is scaled down for surfaces so a grey never reads as saturated. */
const NEUTRAL_CHROMA = {
  lightSurface0: 1 / 3,
  lightBorder: 1 / 2,
  darkSurface0: 0.75,
  darkSurface1: 0.85,
  darkSurface2: 0.92,
  darkBorder: 0.85,
  darkTextPrimary: 0.5,
} as const;

/** Tints keep the hue and shed most of the chroma. */
const TINT_CHROMA = {
  lightAccent: 0.24,
  darkAccent: 0.36,
  lightSemantic: 0.34,
  darkSemantic: 0.45,
} as const;

export function productTokenNames<K extends string>(
  key: K,
): Record<'base' | 'hover' | 'muted' | 'onMuted', ProductTokenName<K>> {
  return {
    base: `accent-${key}`,
    hover: `accent-${key}-hover`,
    muted: `accent-${key}-muted`,
    onMuted: `accent-${key}-on-muted`,
  };
}

export function semanticTokenNames<K extends string>(
  key: K,
): Record<'fg' | 'bg', SemanticTokenName<K>> {
  return { fg: `${key}-fg`, bg: `${key}-bg` };
}

export function buildTokens(config: SolverConfig, mode: Mode): TokenSet {
  const dark = mode === 'dark';
  const starts = STARTS[mode];
  const { hue: neutralHue, chroma: neutralChroma, depth } = config.neutral;

  const tokens = new Map<string, Token>();
  const outcomes = new Map<string, SolveOutcome>();

  const put = (name: string, color: Oklch): Oklch => {
    tokens.set(name, { name, color, css: formatOklch(color) });
    return color;
  };
  const putSolved = (name: string, outcome: SolveOutcome): Oklch => {
    outcomes.set(name, outcome);
    return put(name, outcome.color);
  };

  const surface0 = put(
    'surface-0',
    dark
      ? fitColor(depth, neutralChroma * NEUTRAL_CHROMA.darkSurface0, neutralHue)
      : fitColor(RAMP.lightSurface0, neutralChroma * NEUTRAL_CHROMA.lightSurface0, neutralHue),
  );
  const surface1 = put(
    'surface-1',
    dark
      ? fitColor(
          depth + RAMP.darkSurface1Offset,
          neutralChroma * NEUTRAL_CHROMA.darkSurface1,
          neutralHue,
        )
      : fitColor(1, 0, neutralHue),
  );
  const surface2 = put(
    'surface-2',
    dark
      ? fitColor(
          depth + RAMP.darkSurface2Offset,
          neutralChroma * NEUTRAL_CHROMA.darkSurface2,
          neutralHue,
        )
      : fitColor(1, 0, neutralHue),
  );

  const surfaces = [surface0, surface1, surface2];

  /**
   * The surface a foreground has the least contrast against. Solving text against this
   * one alone is sufficient, and the audit then re-checks it against all three.
   */
  const hardest = surfaces.reduce((a, b) => {
    const keepA = dark
      ? relativeLuminance(a) > relativeLuminance(b)
      : relativeLuminance(a) < relativeLuminance(b);
    return keepA ? a : b;
  });

  putSolved(
    'text-primary',
    solve({
      chroma: dark ? neutralChroma * NEUTRAL_CHROMA.darkTextPrimary : neutralChroma,
      hue: neutralHue,
      backgrounds: [hardest],
      required: SOLVE_TARGETS.textPrimary,
      mode,
      start: starts.textPrimary,
    }),
  );
  putSolved(
    'text-secondary',
    solve({
      chroma: neutralChroma,
      hue: neutralHue,
      backgrounds: [hardest],
      required: SOLVE_TARGETS.textSecondary,
      mode,
      start: starts.textSecondary,
    }),
  );
  putSolved(
    'text-muted',
    solve({
      chroma: neutralChroma,
      hue: neutralHue,
      backgrounds: [hardest],
      required: SOLVE_TARGETS.textMuted,
      mode,
      start: starts.textMuted,
    }),
  );

  // Decorative separation only, so it carries no contrast requirement and is not solved.
  put(
    'border',
    dark
      ? fitColor(
          depth + RAMP.darkBorderOffset,
          neutralChroma * NEUTRAL_CHROMA.darkBorder,
          neutralHue,
        )
      : fitColor(RAMP.lightBorder, neutralChroma * NEUTRAL_CHROMA.lightBorder, neutralHue),
  );

  // border-strong carries control boundaries, so WCAG 1.4.11 asks 3:1. It lands far
  // darker than the name suggests. That is correct; the UI says why rather than soften it.
  putSolved(
    'border-strong',
    solve({
      chroma: neutralChroma,
      hue: neutralHue,
      backgrounds: [hardest],
      required: SOLVE_TARGETS.borderStrong,
      mode,
      start: starts.borderStrong,
    }),
  );

  const onAccent = put('on-accent', dark ? surface0 : fitColor(1, 0, 0));

  for (const product of config.products) {
    const names = productTokenNames(product.key);
    const base = putSolved(
      names.base,
      solve({
        chroma: product.chroma,
        hue: product.hue,
        backgrounds: [...surfaces, onAccent],
        required: SOLVE_TARGETS.foreground,
        mode,
        start: starts.accent,
      }),
    );

    // Hover moves away from the label's luminance, so the label constraint can only
    // improve. Clamped because a base near either end would otherwise leave 0..1
    // entirely; the prototype did not clamp and produced nonsense at the extremes.
    const hover = put(
      names.hover,
      fitColor(
        clamp01(base.l + (dark ? RAMP.hoverShift : -RAMP.hoverShift)),
        product.chroma,
        product.hue,
      ),
    );
    const muted = put(
      names.muted,
      fitColor(
        dark ? depth + RAMP.darkTintOffset : RAMP.lightAccentTint,
        product.chroma * (dark ? TINT_CHROMA.darkAccent : TINT_CHROMA.lightAccent),
        product.hue,
      ),
    );
    putSolved(
      names.onMuted,
      solve({
        chroma: product.chroma,
        hue: product.hue,
        backgrounds: [muted],
        required: SOLVE_TARGETS.foreground,
        mode,
        start: hover.l,
      }),
    );
  }

  for (const semantic of config.semantics) {
    const names = semanticTokenNames(semantic.key);
    const background = put(
      names.bg,
      fitColor(
        dark ? depth + RAMP.darkTintOffset : RAMP.lightSemanticTint,
        semantic.chroma * (dark ? TINT_CHROMA.darkSemantic : TINT_CHROMA.lightSemantic),
        semantic.hue,
      ),
    );
    putSolved(
      names.fg,
      solve({
        chroma: semantic.chroma,
        hue: semantic.hue,
        backgrounds: [...surfaces, background],
        required: SOLVE_TARGETS.foreground,
        mode,
        start: starts.semantic,
      }),
    );
  }

  return { mode, tokens, outcomes };
}

/**
 * Read one token, or throw.
 *
 * A missing name is a programmer error, not a domain outcome: the solver either produced
 * the set or it did not. Domain outcomes are values here (`SolveOutcome`, `AuditResult`);
 * only broken assumptions throw.
 */
export function getToken(set: TokenSet, name: string): Token {
  const token = set.tokens.get(name);
  if (token === undefined) {
    throw new Error(`No token named ${name} in the ${set.mode} set.`);
  }
  return token;
}
