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
});

/** Theme names label the report, so two the same would be ambiguous; a repeated pair is a mistake. */
function uniqueThemesAndPairs(
  file: {
    themes: readonly { name: string }[];
    pairs: readonly { foreground: string; background: string }[];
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
    const id = `${entry.foreground}|${entry.background}`;
    const first = seen.get(id);
    if (first === undefined) {
      seen.set(id, i);
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: ['pairs', i],
      message: `pairs[${String(first)}] already grades ${entry.foreground} on ${entry.background}.`,
      params: { expected: 'each foreground and background pair once' },
    });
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
  })
  .describe('An oklch-solver pairs file, for check.')
  .superRefine(uniqueThemesAndPairs);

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
}

export interface PairsFile {
  readonly themes: readonly Theme[];
  readonly pairs: readonly Pair[];
}

export function parsePairs(input: unknown): ParseResult<PairsFile> {
  const result = pairsSchema.safeParse(input);
  if (result.success) {
    const { themes, pairs } = result.data;
    return {
      kind: 'valid',
      value: {
        themes,
        pairs: pairs.map((entry) => ({ ...entry, required: PAIR_RATIOS[entry.kind] })),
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
  return undefined;
}

/** Draft-07, as the config schema, with the TypeScript-only `readOnly` stripped. */
export const pairsJsonSchema = z.toJSONSchema(pairsSchema, {
  target: 'draft-07',
  override: ({ jsonSchema }) => {
    delete jsonSchema.readOnly;
  },
});
