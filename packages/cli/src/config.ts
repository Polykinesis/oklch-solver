/**
 * The config file boundary.
 *
 * Everything past this module is a `CliConfig`: a `SolverConfig` the library already
 * trusts, plus the CLI's own output settings with their defaults applied. The job here is
 * to turn an unknown JSON document into one, or into a list of errors a person can act on
 * without reading the schema: where, what was there, what was expected, and when the
 * mistake has a familiar shape, how to fix it.
 *
 * Outcomes are values discriminated on `kind`, as in the library (`SolveOutcome`,
 * `AuditResult`). Nothing here throws on bad input; only a broken assumption would.
 */
import type { SolverConfig } from '@polykinesis/oklch-solver';
import { productTokenNames, semanticTokenNames } from '@polykinesis/oklch-solver';
import { z } from 'zod';

/** Lowercase, digits, single hyphens between runs. Keys become CSS custom property names. */
export const KEY_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const hue = z.number().min(0).max(360).describe('Hue in degrees, 0 to 360.');
const chroma = z
  .number()
  .min(0)
  .max(0.4)
  .describe('OKLCH chroma, 0 to 0.4. Fitted down to the sRGB gamut if too high.');
const key = z
  .string()
  .regex(KEY_PATTERN)
  .describe('Slug used in token names: lowercase letters, digits, single hyphens.');

const neutral = z.strictObject({
  hue,
  chroma,
  depth: z
    .number()
    .min(0)
    .max(1)
    .describe('Dark-mode page lightness, 0 to 1. Dark surfaces step up from here.'),
});

const product = z.strictObject({
  key,
  name: z.string().min(1).describe('Shown in audit failure labels.'),
  hue,
  chroma,
  // `exactOptional`, not `optional`: absent, never `undefined`, which is what
  // `ProductInput` says under `exactOptionalPropertyTypes`. JSON cannot carry undefined.
  lightness: z
    .number()
    .min(0)
    .max(1)
    .exactOptional()
    .describe(
      "The brand colour's own lightness, 0 to 1, as `fit` reports it in before.l. Kept as written where it reads 4.5:1 or above; otherwise solved from here. Omit to solve from the usual start.",
    ),
});

const semantic = z.strictObject({
  key,
  label: z.string().min(1).describe('Shown in audit failure labels.'),
  hue,
  chroma,
});

/**
 * The dark block's selector. A fixed list rather than free text, so `audit` stays strict
 * about which block it reads: it accepts the one the config names and nothing else.
 */
export const DARK_SELECTORS = ['[data-theme="dark"]', '.dark'] as const;
export type DarkSelector = (typeof DARK_SELECTORS)[number];
export const DEFAULT_DARK_SELECTOR: DarkSelector = '[data-theme="dark"]';

const tailwind = z.strictObject({
  names: z
    .enum(['short', 'shadcn'])
    .exactOptional()
    .describe(
      "Utility names. short (default): text-fg, bg-surface-0, border-line. shadcn: shadcn/ui's names (bg-background, text-primary-foreground), mapped onto the solved tokens.",
    ),
  primary: key
    .exactOptional()
    .describe(
      "With shadcn names only: the product key that becomes shadcn's primary. Defaults to the first product.",
    ),
  destructive: key
    .exactOptional()
    .describe(
      "With shadcn names only: the semantic key whose text colour becomes shadcn's destructive. Defaults to danger.",
    ),
});

/**
 * How Tailwind utilities are named, defaults applied. `primary` and `destructive` exist
 * only for shadcn names, where they are always a product key and a semantic key: the first
 * product and the semantic keyed `danger` when the config names neither.
 */
export type TailwindNames =
  | { readonly names: 'short' }
  | { readonly names: 'shadcn'; readonly primary: string; readonly destructive: string };

/** The semantic shadcn's destructive follows when the config does not name one. */
const DEFAULT_DESTRUCTIVE = 'danger';

interface TailwindSettings {
  names?: 'short' | 'shadcn';
  primary?: string;
  destructive?: string;
}

/** What the CLI works from: the library's config and the CLI's own output settings. */
export interface CliConfig extends SolverConfig {
  readonly darkSelector: DarkSelector;
  readonly tailwind: TailwindNames;
}

/**
 * Two product keys `a` and `a-hover` are distinct slugs that emit the same token name.
 * Uniqueness is therefore checked on what the library will emit, not on the keys alone.
 */
function emittedNamesAreUnique(
  config: { products: readonly { key: string }[]; semantics: readonly { key: string }[] },
  ctx: z.RefinementCtx,
): void {
  const seen = new Map<string, string>();
  const claim = (names: Record<string, string>, owner: string, path: (string | number)[]) => {
    for (const name of Object.values(names)) {
      const holder = seen.get(name);
      if (holder === undefined) {
        seen.set(name, owner);
        continue;
      }
      ctx.addIssue({
        code: 'custom',
        path,
        message:
          holder === owner
            ? `${owner} appears more than once.`
            : `${owner} emits the token "${name}", which ${holder} also emits.`,
        params: { expected: 'a key no other entry emits tokens for' },
      });
      return;
    }
  };
  config.products.forEach((entry, i) => {
    claim(productTokenNames(entry.key), `product "${entry.key}"`, ['products', i, 'key']);
  });
  config.semantics.forEach((entry, i) => {
    claim(semanticTokenNames(entry.key), `semantic "${entry.key}"`, ['semantics', i, 'key']);
  });
}

const listed = (entries: readonly { key: string }[]): string =>
  entries.length === 0 ? 'none' : entries.map((entry) => `"${entry.key}"`).join(', ');

/**
 * `primary` must name a product and `destructive` a semantic, and both mean something only
 * with shadcn names. shadcn names need both to resolve: a missing one would leave shadcn's
 * components without a colour once its own colour blocks are removed.
 */
function tailwindIsConsistent(
  config: {
    products: readonly { key: string }[];
    semantics: readonly { key: string }[];
    tailwind?: TailwindSettings;
  },
  ctx: z.RefinementCtx,
): void {
  const { tailwind: settings } = config;
  if (settings === undefined) return;
  const shadcn = settings.names === 'shadcn';

  for (const field of ['primary', 'destructive'] as const) {
    if (settings[field] !== undefined && !shadcn) {
      ctx.addIssue({
        code: 'custom',
        path: ['tailwind', field],
        message: `tailwind.${field} names what becomes shadcn's ${field}, so it applies only with "names": "shadcn". Remove it, or set names to shadcn.`,
        params: { expected: `no ${field} unless names is shadcn` },
      });
    }
  }
  if (!shadcn) return;

  if (config.products.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['tailwind', 'names'],
      message: "shadcn names need at least one product, to become shadcn's primary.",
      params: { expected: 'at least one product with shadcn names' },
    });
  } else if (
    settings.primary !== undefined &&
    !config.products.some((entry) => entry.key === settings.primary)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['tailwind', 'primary'],
      message: `Products are ${listed(config.products)}.`,
      params: { expected: 'the key of one of the products' },
    });
  }

  const destructive = settings.destructive ?? DEFAULT_DESTRUCTIVE;
  if (!config.semantics.some((entry) => entry.key === destructive)) {
    ctx.addIssue({
      code: 'custom',
      path: settings.destructive === undefined ? ['tailwind'] : ['tailwind', 'destructive'],
      message:
        settings.destructive === undefined
          ? `shadcn's destructive follows the semantic keyed "${DEFAULT_DESTRUCTIVE}", and there is none. Set tailwind.destructive to one of: ${listed(config.semantics)}.`
          : `Semantics are ${listed(config.semantics)}.`,
      params: { expected: "the key of one of the semantics, for shadcn's destructive" },
    });
  }
}

export const configSchema = z
  .strictObject({
    $schema: z.string().optional().describe('Editor schema pointer. Ignored by the solver.'),
    neutral: neutral.describe('The grey ramp: surfaces, text and borders.'),
    products: z.array(product).readonly().describe('One accent per product.'),
    semantics: z.array(semantic).readonly().describe('Success, warning, danger and so on.'),
    darkSelector: z
      .enum(DARK_SELECTORS)
      .exactOptional()
      .describe(
        'Selector of the dark theme block in tokens.css: [data-theme="dark"] (default), or .dark as shadcn/ui and Tailwind\'s class strategy use.',
      ),
    tailwind: tailwind
      .exactOptional()
      .describe('Tailwind v4 output (--format tailwind). Ignored by other formats.'),
  })
  .describe('An oklch-solver configuration.')
  .superRefine(emittedNamesAreUnique)
  .superRefine(tailwindIsConsistent);

/**
 * Both directions hold at the type level, with no cast: the schema's output is a
 * `SolverConfig`, and every `SolverConfig` is valid input to the schema. If either drifts,
 * `tsc` fails here rather than in a command.
 */
type Assignable<T extends U, U> = T;
export type ConfigOutput = Assignable<z.output<typeof configSchema>, SolverConfig>;
export type ConfigInput = Assignable<SolverConfig, z.input<typeof configSchema>>;

export interface ConfigError {
  /** Dotted path into the document, e.g. `products[1].chroma`. `config` at the root. */
  readonly path: string;
  readonly got: string;
  readonly expected: string;
  readonly hint?: string;
}

export type ParseResult<T> =
  | { readonly kind: 'valid'; readonly value: T }
  | { readonly kind: 'invalid'; readonly errors: readonly ConfigError[] };

export function parseConfig(input: unknown): ParseResult<CliConfig> {
  const result = configSchema.safeParse(input);
  if (result.success) {
    const { neutral, products, semantics, darkSelector, tailwind: settings } = result.data;
    return {
      kind: 'valid',
      value: {
        neutral,
        products,
        semantics,
        darkSelector: darkSelector ?? DEFAULT_DARK_SELECTOR,
        tailwind: resolveTailwind(settings, products, semantics),
      },
    };
  }
  return {
    kind: 'invalid',
    errors: result.error.issues.map((issue) => issueToError(issue, input)),
  };
}

function resolveTailwind(
  settings: TailwindSettings | undefined,
  products: readonly { key: string }[],
  semantics: readonly { key: string }[],
): TailwindNames {
  if (settings?.names !== 'shadcn') return { names: 'short' };
  const primary = settings.primary ?? products[0]?.key;
  const destructive = settings.destructive ?? DEFAULT_DESTRUCTIVE;
  // tailwindIsConsistent has already refused shadcn names without either.
  if (primary === undefined || !semantics.some((entry) => entry.key === destructive)) {
    throw new Error('shadcn names reached resolution without a primary or a destructive.');
  }
  return { names: 'shadcn', primary, destructive };
}

/**
 * Draft-07: the widest editor support, and nothing here needs a later draft. The
 * `readonly()` on the arrays is a TypeScript fact about `SolverConfig`, not advice to an
 * editor, so its `readOnly` keyword is stripped.
 */
export const configJsonSchema = z.toJSONSchema(configSchema, {
  target: 'draft-07',
  override: ({ jsonSchema }) => {
    delete jsonSchema.readOnly;
  },
});

/**
 * One zod issue as an error a person can act on. Exported for the other JSON documents the
 * CLI reads (the pairs file), which pass their own hints for mistakes of a known shape.
 */
export function issueToError(
  issue: z.core.$ZodIssue,
  document: unknown,
  extraHint?: (issue: z.core.$ZodIssue, value: unknown) => string | undefined,
): ConfigError {
  const value = valueAt(document, issue.path);
  const path = formatPath(issue.path);
  const base = { path, got: describeGot(issue, value), expected: describeExpected(issue) };
  const hint = hintFor(issue, value) ?? extraHint?.(issue, value);
  return hint === undefined ? base : { ...base, hint };
}

function describeGot(issue: z.core.$ZodIssue, value: unknown): string {
  if (issue.code === 'unrecognized_keys') {
    return `${issue.keys.length === 1 ? 'key' : 'keys'} ${issue.keys.map((k) => JSON.stringify(k)).join(', ')}`;
  }
  return value === undefined ? 'nothing' : JSON.stringify(value);
}

function describeExpected(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.expected === 'array' ? 'a list' : withArticle(issue.expected);
    case 'too_small':
      if (issue.origin === 'string') return 'a non-empty string';
      if (issue.origin === 'array') return `a list of at least ${String(issue.minimum)}`;
      return `a ${issue.origin} ${issue.inclusive === false ? 'above' : 'of at least'} ${String(issue.minimum)}`;
    case 'too_big':
      return `a ${issue.origin} ${issue.inclusive === false ? 'below' : 'of at most'} ${String(issue.maximum)}`;
    case 'invalid_format':
      return issue.format === 'regex'
        ? 'a slug: lowercase letters and digits, single hyphens between them'
        : `a ${issue.format}`;
    case 'not_multiple_of':
      return `a multiple of ${String(issue.divisor)}`;
    case 'unrecognized_keys':
      return 'only the keys the schema names';
    case 'custom': {
      const expected: unknown = issue.params?.['expected'];
      return typeof expected === 'string' ? expected : issue.message;
    }
    case 'invalid_union':
    case 'invalid_key':
    case 'invalid_element':
    case 'invalid_value':
      return issue.message;
  }
}

/**
 * Mistakes with a known shape get a known fix. Each rule names the units confusion it
 * catches; the ranges in the schema are what detect it, this only explains it.
 */
function hintFor(issue: z.core.$ZodIssue, value: unknown): string | undefined {
  if (issue.code === 'custom') return issue.message;
  const field = issue.path.at(-1);
  if (field === 'chroma' && issue.code === 'too_big' && typeof value === 'number' && value > 1) {
    return 'Chroma is real OKLCH chroma, not thousandths. Divide by 1000.';
  }
  if (field === 'hue' && issue.code === 'invalid_type' && typeof value === 'string') {
    if (value.startsWith('#')) {
      return 'Hue is a number in degrees. To read one off a hex colour, run `oklch-solver fit`.';
    }
  }
  if (field === 'depth' && issue.code === 'too_big' && typeof value === 'number' && value > 1) {
    return 'Depth is a lightness from 0 to 1, not a percentage. Divide by 100.';
  }
  if (field === 'lightness' && issue.code === 'too_big' && typeof value === 'number' && value > 1) {
    return 'Lightness is 0 to 1, as `fit` reports it in before.l, not a percentage. Divide by 100.';
  }
  return undefined;
}

function withArticle(noun: string): string {
  return `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return 'config';
  return path
    .map((part, i) =>
      typeof part === 'number' ? `[${String(part)}]` : i === 0 ? String(part) : `.${String(part)}`,
    )
    .join('');
}

function valueAt(document: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = document;
  for (const part of path) {
    if (current === null || typeof current !== 'object') return undefined;
    if (typeof part === 'symbol') return undefined;
    current = Reflect.get(current, part);
  }
  return current;
}
