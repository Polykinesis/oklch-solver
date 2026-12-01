/**
 * The pairs file: what `check` grades, against what, in which themes.
 *
 * A palette the solver did not write has no names `audit` knows, so the user (or their
 * agent) declares the pairs instead: a foreground custom property, a background one, and
 * what kind of content the pair carries. The kind fixes the ratio. There is no free-form
 * ratio, so a report cannot be made to pass by lowering the bar.
 *
 * Errors follow the config file's conventions: where, what was there, what was expected.
 */
import { WCAG } from '@polykinesis/oklch-solver';
import { z } from 'zod';
import type { ConfigError, ParseResult } from './config.ts';
import { issueToError } from './config.ts';

export const PAIR_KINDS = ['text', 'large-text', 'non-text'] as const;
export type PairKind = (typeof PAIR_KINDS)[number];

/** WCAG 2.2: 1.4.3 for text and its large-text exception, 1.4.11 for non-text. */
export const PAIR_RATIOS: Readonly<Record<PairKind, number>> = {
  text: WCAG.text,
  'large-text': 3,
  'non-text': WCAG.nonText,
};

const CUSTOM_PROPERTY = /^--[A-Za-z0-9_-]+$/;
const property = z
  .string()
  .regex(CUSTOM_PROPERTY)
  .describe('A custom property declared in the stylesheet, such as --color-link.');

const theme = z.strictObject({
  name: z.string().min(1).describe('Shown in the report heading, such as light or dark.'),
  selector: z
    .string()
    .min(1)
    .describe(
      'The selector of the block that holds this theme, such as :root or .dark; @theme reads a Tailwind v4 @theme block.',
    ),
  media: z
    .string()
    .min(1)
    .exactOptional()
    .describe('The @media condition the block sits in, such as (prefers-color-scheme: dark).'),
});

const pair = z.strictObject({
  label: z.string().min(1).describe('Shown in the report.'),
  foreground: property,
  background: property,
  kind: z
    .enum(PAIR_KINDS)
    .describe(
      'text needs 4.5:1; large-text and non-text (borders, icons, focus rings) need 3:1. WCAG 2.2, 1.4.3 and 1.4.11.',
    ),
  alpha: z
    .number()
    .gt(0)
    .lte(1)
    .exactOptional()
    .describe(
      'The opacity of the class that paints the foreground, such as 0.5 for ring-ring/50. It multiplies any alpha the colour already has, and the pair is graded as painted over its background. Omit it for a solid colour.',
    ),
});

const ignored = z.strictObject({
  property,
  reason: z
    .string()
    .min(1)
    .describe('Why it is not graded, such as: card edges and dividers, which WCAG sets no ratio.'),
});

/**
 * Theme names label the report, so two the same would be ambiguous; a repeated pair is a
 * mistake; and a property is either graded or ignored, never both, once each. A pair is the
 * same pair at the same alpha only: the solid border and the halo a class paints at half
 * opacity are both real, on the same two properties.
 */
function consistent(
  file: {
    themes: readonly { name: string }[];
    pairs: readonly { foreground: string; background: string; alpha?: number }[];
    ignore?: readonly { property: string }[];
  },
  ctx: z.RefinementCtx,
): void {
  const names = new Map<string, number>();
  file.themes.forEach((entry, i) => {
    const first = names.get(entry.name);
    if (first === undefined) {
      names.set(entry.name, i);
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: ['themes', i, 'name'],
      message: `themes[${String(first)}] is already called "${entry.name}".`,
      params: { expected: 'a theme name used once' },
    });
  });
  const seen = new Map<string, number>();
  file.pairs.forEach((entry, i) => {
    const alpha = entry.alpha ?? 1;
    const id = `${entry.foreground}|${entry.background}|${String(alpha)}`;
    const first = seen.get(id);
    if (first === undefined) {
      seen.set(id, i);
      return;
    }
    const at = alpha === 1 ? '' : ` at alpha ${String(alpha)}`;
    ctx.addIssue({
      code: 'custom',
      path: ['pairs', i],
      message: `pairs[${String(first)}] already grades ${entry.foreground} on ${entry.background}${at}.`,
      params: { expected: 'each foreground and background pair once' },
    });
  });
  const paired = new Map<string, number>();
  file.pairs.forEach((entry, i) => {
    for (const name of [entry.foreground, entry.background]) {
      if (!paired.has(name)) paired.set(name, i);
    }
  });
  const ignoredAt = new Map<string, number>();
  file.ignore?.forEach((entry, i) => {
    const pairIndex = paired.get(entry.property);
    const first = ignoredAt.get(entry.property);
    if (pairIndex !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ignore', i, 'property'],
        message: `pairs[${String(pairIndex)}] grades ${entry.property}, so it cannot also be ignored.`,
        params: { expected: 'a property that no pair names' },
      });
    } else if (first !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ignore', i, 'property'],
        message: `ignore[${String(first)}] already names ${entry.property}.`,
        params: { expected: 'each ignored property once' },
      });
    } else {
      ignoredAt.set(entry.property, i);
    }
  });
}

export const pairsSchema = z
  .strictObject({
    $schema: z.string().optional().describe('Editor schema pointer. Ignored by check.'),
    themes: z
      .array(theme)
      .min(1)
      .readonly()
      .describe('Where each theme lives in the stylesheet. Every pair is graded in every theme.'),
    pairs: z.array(pair).min(1).readonly().describe('Foreground and background pairs to grade.'),
    ignore: z
      .array(ignored)
      .readonly()
      .exactOptional()
      .describe(
        'Colour properties deliberately left ungraded, each with the reason. check names every other colour property no pair grades.',
      ),
  })
  .describe('An oklch-solver pairs file, for check.')
  .superRefine(consistent);

export interface Theme {
  readonly name: string;
  readonly selector: string;
  readonly media?: string;
}

export interface Pair {
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly kind: PairKind;
  /** The ratio the kind requires. */
  readonly required: number;
  /**
   * The opacity of the class that paints the foreground, multiplying the colour's own; 1 when
   * the pair names none. Below 1, the pair is graded as painted over its background.
   */
  readonly alpha: number;
}

export interface Ignored {
  readonly property: string;
  readonly reason: string;
}

export interface PairsFile {
  readonly themes: readonly Theme[];
  readonly pairs: readonly Pair[];
  /** Empty when the file has none. */
  readonly ignore: readonly Ignored[];
}

export function parsePairs(input: unknown): ParseResult<PairsFile> {
  const result = pairsSchema.safeParse(input);
  if (result.success) {
    const { themes, pairs, ignore = [] } = result.data;
    return {
      kind: 'valid',
      value: {
        themes,
        pairs: pairs.map((entry) => ({
          ...entry,
          required: PAIR_RATIOS[entry.kind],
          alpha: entry.alpha ?? 1,
        })),
        ignore,
      },
    };
  }
  return {
    kind: 'invalid',
    errors: result.error.issues.map((issue): ConfigError => issueToError(issue, input, hintFor)),
  };
}

function hintFor(issue: z.core.$ZodIssue, value: unknown): string | undefined {
  const field = issue.path.at(-1);
  if (
    (field === 'foreground' || field === 'background') &&
    issue.code === 'invalid_format' &&
    typeof value === 'string'
  ) {
    if (value.startsWith('var('))
      return 'Name the property itself: --color-link, not var(--color-link).';
    if (!value.startsWith('--')) {
      return 'Pairs name custom properties declared in the stylesheet, such as --color-link. To grade one colour by hand, use oklch-solver fit.';
    }
  }
  if (field === 'kind' && typeof value === 'number') {
    return 'The kind fixes the ratio: text is 4.5, large-text and non-text are 3.';
  }
  if (field === 'alpha') return alphaHint(issue, value);
  return undefined;
}

/**
 * Tailwind writes opacity as a whole percentage (`/50`); the pair takes the fraction it paints
 * at. Only a whole number from 2 to 100 reads as one: 1.5 is more likely a slip than `/1.5`.
 */
function alphaHint(issue: z.core.$ZodIssue, value: unknown): string | undefined {
  if (issue.code === 'too_small') {
    return 'At alpha 0 or below nothing is painted, so there is nothing to grade. Omit alpha for a solid colour.';
  }
  const percent =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+%$/.test(value)
        ? Number(value.slice(0, -1))
        : undefined;
  if (percent === undefined || !Number.isInteger(percent) || percent < 2 || percent > 100) {
    return undefined;
  }
  return `alpha is a fraction of 1, not a percentage: a class written /${String(percent)} paints at ${String(percent / 100)}.`;
}

/** Draft-07, as the config schema, with the TypeScript-only `readOnly` stripped. */
export const pairsJsonSchema = z.toJSONSchema(pairsSchema, {
  target: 'draft-07',
  override: ({ jsonSchema }) => {
    delete jsonSchema.readOnly;
  },
});
