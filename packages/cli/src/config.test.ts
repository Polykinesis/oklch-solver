import type { SolverConfig } from '@polykinesis/oklch-solver';
import { defaultConfig } from '@polykinesis/oklch-solver';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ConfigError } from './config.ts';
import { configJsonSchema, parseConfig } from './config.ts';

/** The errors of an invalid parse, or a failed assertion if it was valid. */
function errorsOf(input: unknown): readonly ConfigError[] {
  const result = parseConfig(input);
  if (result.kind === 'valid') {
    expect.fail(`expected invalid, got valid: ${JSON.stringify(input)}`);
  }
  return result.errors;
}

function onlyError(input: unknown): ConfigError {
  const errors = errorsOf(input);
  expect(errors).toHaveLength(1);
  const [error] = errors;
  if (error === undefined) return expect.fail('no error');
  return error;
}

/** What parseConfig returns for a document with no CLI settings: the defaults applied. */
const withDefaults = (config: SolverConfig) => ({
  ...config,
  darkSelector: '[data-theme="dark"]',
  tailwind: { names: 'short' },
});

const [north, east] = defaultConfig.products;
const [success] = defaultConfig.semantics;
if (north === undefined || east === undefined || success === undefined) {
  throw new Error('defaultConfig no longer has the entries these tests are written against.');
}

describe('parseConfig', () => {
  it('round-trips the default config, adding only the CLI defaults', () => {
    expect(parseConfig(defaultConfig)).toEqual({
      kind: 'valid',
      value: withDefaults(defaultConfig),
    });
  });

  it('accepts a $schema pointer and drops it', () => {
    const result = parseConfig({ $schema: './schema/config.schema.json', ...defaultConfig });
    expect(result).toEqual({ kind: 'valid', value: withDefaults(defaultConfig) });
  });

  it('never throws, whatever the document', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (input) => {
        const result = parseConfig(input);
        if (result.kind === 'invalid') {
          expect(result.errors.length).toBeGreaterThan(0);
          for (const error of result.errors) {
            expect(error.path).not.toBe('');
            expect(error.expected).not.toBe('');
          }
        }
      }),
    );
  });

  it('reports a non-object at the root', () => {
    expect(onlyError(42)).toEqual({ path: 'config', got: '42', expected: 'an object' });
  });

  it('rejects unknown keys rather than ignoring a typo', () => {
    // A misspelt key is both unknown and leaves the real one missing. Both are reported.
    const { semantics, ...rest } = defaultConfig;
    expect(errorsOf({ ...rest, semantic: semantics })).toEqual([
      { path: 'semantics', got: 'nothing', expected: 'a list' },
      { path: 'config', got: 'key "semantic"', expected: 'only the keys the schema names' },
    ]);
  });

  it('paths into lists by index', () => {
    const error = onlyError({ ...defaultConfig, products: [north, { ...east, hue: 400 }] });
    expect(error).toMatchObject({ path: 'products[1].hue', got: '400' });
  });

  it('rejects a key that is not a slug', () => {
    expect(onlyError({ ...defaultConfig, products: [{ ...north, key: 'North Star' }] })).toEqual({
      path: 'products[0].key',
      got: '"North Star"',
      expected: 'a slug: lowercase letters and digits, single hyphens between them',
    });
  });

  it('reports a missing field as nothing', () => {
    const nameless = { key: north.key, hue: north.hue, chroma: north.chroma };
    expect(onlyError({ ...defaultConfig, products: [nameless] })).toEqual({
      path: 'products[0].name',
      got: 'nothing',
      expected: 'a string',
    });
  });

  it('accepts a product lightness and passes it through', () => {
    const input = { ...defaultConfig, products: [{ ...north, lightness: 0.5461 }] };
    expect(parseConfig(input)).toEqual({ kind: 'valid', value: withDefaults(input) });
  });

  it('rejects a product lightness outside 0 to 1', () => {
    expect(
      onlyError({ ...defaultConfig, products: [{ ...north, lightness: -0.1 }] }),
    ).toMatchObject({ path: 'products[0].lightness', expected: 'a number of at least 0' });
  });

  it('rejects lightness on a semantic, which has no brand colour to keep', () => {
    expect(
      onlyError({ ...defaultConfig, semantics: [{ ...success, lightness: 0.5 }] }),
    ).toMatchObject({ path: 'semantics[0]', got: 'key "lightness"' });
  });

  it('rejects an empty label, which would reach audit output as a blank', () => {
    expect(onlyError({ ...defaultConfig, semantics: [{ ...success, label: '' }] })).toMatchObject({
      path: 'semantics[0].label',
      expected: 'a non-empty string',
    });
  });
});

describe('darkSelector', () => {
  it('takes .dark, as shadcn/ui uses', () => {
    const result = parseConfig({ ...defaultConfig, darkSelector: '.dark' });
    expect(result).toMatchObject({ kind: 'valid', value: { darkSelector: '.dark' } });
  });

  it('refuses any other selector, so audit always knows which block is dark', () => {
    const error = onlyError({ ...defaultConfig, darkSelector: 'html.dark' });
    expect(error.path).toBe('darkSelector');
    expect(error.expected).toContain('[data-theme="dark"]');
    expect(error.expected).toContain('.dark');
  });
});

describe('tailwind', () => {
  it('makes shadcn primary the first product and destructive danger, when unnamed', () => {
    const result = parseConfig({ ...defaultConfig, tailwind: { names: 'shadcn' } });
    expect(result).toEqual({
      kind: 'valid',
      value: {
        ...withDefaults(defaultConfig),
        tailwind: { names: 'shadcn', primary: 'north', destructive: 'danger' },
      },
    });
  });

  it('makes shadcn destructive the semantic named', () => {
    const result = parseConfig({
      ...defaultConfig,
      tailwind: { names: 'shadcn', destructive: 'warning' },
    });
    expect(result).toMatchObject({ value: { tailwind: { destructive: 'warning' } } });
  });

  it('refuses shadcn names when no semantic is danger and none is named', () => {
    const semantics = defaultConfig.semantics.filter((entry) => entry.key !== 'danger');
    const error = onlyError({ ...defaultConfig, semantics, tailwind: { names: 'shadcn' } });
    expect(error.path).toBe('tailwind');
    expect(error.hint).toBe(
      'shadcn\'s destructive follows the semantic keyed "danger", and there is none. Set tailwind.destructive to one of: "success", "warning", "info".',
    );
  });

  it('refuses a destructive that is not a semantic, or one without shadcn names', () => {
    const unknown = onlyError({
      ...defaultConfig,
      tailwind: { names: 'shadcn', destructive: 'error' },
    });
    expect(unknown).toMatchObject({ path: 'tailwind.destructive', got: '"error"' });
    expect(unknown.hint).toBe('Semantics are "success", "warning", "danger", "info".');
    const short = onlyError({ ...defaultConfig, tailwind: { destructive: 'danger' } });
    expect(short.path).toBe('tailwind.destructive');
  });

  it('makes shadcn primary the product named', () => {
    const result = parseConfig({
      ...defaultConfig,
      tailwind: { names: 'shadcn', primary: 'east' },
    });
    expect(result).toMatchObject({ value: { tailwind: { names: 'shadcn', primary: 'east' } } });
  });

  it('defaults to short names, with no primary', () => {
    const result = parseConfig({ ...defaultConfig, tailwind: {} });
    expect(result).toMatchObject({ value: { tailwind: { names: 'short' } } });
    if (result.kind === 'valid') expect(result.value.tailwind).not.toHaveProperty('primary');
  });

  it('refuses a primary that is not a product, and lists the products', () => {
    const error = onlyError({ ...defaultConfig, tailwind: { names: 'shadcn', primary: 'west' } });
    expect(error).toMatchObject({
      path: 'tailwind.primary',
      got: '"west"',
      expected: 'the key of one of the products',
    });
    expect(error.hint).toBe('Products are "north", "east", "south".');
  });

  it('refuses a primary without shadcn names, where it would do nothing', () => {
    const error = onlyError({ ...defaultConfig, tailwind: { primary: 'north' } });
    expect(error).toMatchObject({ path: 'tailwind.primary' });
    expect(error.hint).toMatch(/applies only with "names": "shadcn"/);
    expect(error.hint).toMatch(/^tailwind\.primary names what becomes shadcn's primary/);
  });

  it('refuses shadcn names with no product to become primary', () => {
    const error = onlyError({ ...defaultConfig, products: [], tailwind: { names: 'shadcn' } });
    expect(error).toMatchObject({
      path: 'tailwind.names',
      expected: 'at least one product with shadcn names',
    });
  });

  it('refuses an unknown names value and an unknown key', () => {
    expect(onlyError({ ...defaultConfig, tailwind: { names: 'long' } }).path).toBe(
      'tailwind.names',
    );
    expect(onlyError({ ...defaultConfig, tailwind: { prefix: 'x' } })).toMatchObject({
      path: 'tailwind',
      got: 'key "prefix"',
    });
  });
});

describe('hints', () => {
  it('reads chroma above 1 as thousandths', () => {
    const error = onlyError({
      ...defaultConfig,
      neutral: { ...defaultConfig.neutral, chroma: 12 },
    });
    expect(error.path).toBe('neutral.chroma');
    expect(error.hint).toMatch(/thousandths/);
  });

  it('gives no units hint for chroma that is merely too high', () => {
    // 0.5 is real chroma, just out of range. Telling the user to divide by 1000 is wrong.
    const error = onlyError({ ...defaultConfig, products: [{ ...north, chroma: 0.5 }] });
    expect(error.hint).toBeUndefined();
  });

  it('points a hex hue at fit', () => {
    const error = onlyError({ ...defaultConfig, products: [{ ...north, hue: '#2563eb' }] });
    expect(error).toMatchObject({ path: 'products[0].hue', expected: 'a number' });
    expect(error.hint).toMatch(/oklch-solver fit/);
  });

  it('gives no fit hint for a hue string that is not hex', () => {
    const error = onlyError({ ...defaultConfig, products: [{ ...north, hue: '254' }] });
    expect(error.hint).toBeUndefined();
  });

  it('reads depth above 1 as a percentage', () => {
    const error = onlyError({ ...defaultConfig, neutral: { ...defaultConfig.neutral, depth: 18 } });
    expect(error.path).toBe('neutral.depth');
    expect(error.hint).toMatch(/percentage/);
  });

  it('reads a product lightness above 1 as a percentage', () => {
    const error = onlyError({ ...defaultConfig, products: [{ ...north, lightness: 54.61 }] });
    expect(error.path).toBe('products[0].lightness');
    expect(error.hint).toMatch(/before\.l, not a percentage/);
  });

  it('flags every chroma above 1 as thousandths, wherever it sits', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 1000, noNaN: true, minExcluded: true }),
        fc.constantFrom('neutral', 'products', 'semantics'),
        (value, where) => {
          const input =
            where === 'neutral'
              ? { ...defaultConfig, neutral: { ...defaultConfig.neutral, chroma: value } }
              : where === 'products'
                ? { ...defaultConfig, products: [{ ...north, chroma: value }] }
                : { ...defaultConfig, semantics: [{ ...success, chroma: value }] };
          expect(onlyError(input).hint).toMatch(/thousandths/);
        },
      ),
    );
  });
});

describe('token name uniqueness', () => {
  it('rejects a repeated product key', () => {
    const error = onlyError({ ...defaultConfig, products: [north, north] });
    expect(error.path).toBe('products[1].key');
    expect(error.hint).toMatch(/more than once/);
  });

  it('rejects distinct keys that emit the same token', () => {
    // `north` emits accent-north-hover; so does a product called `north-hover`.
    const error = onlyError({
      ...defaultConfig,
      products: [north, { ...north, key: 'north-hover' }],
    });
    expect(error.path).toBe('products[1].key');
    expect(error.hint).toMatch(/accent-north-hover/);
  });

  it('rejects a semantic that emits a product token', () => {
    const error = onlyError({
      ...defaultConfig,
      products: [{ ...north, key: 'x-fg' }],
      semantics: [{ ...success, key: 'accent-x' }],
    });
    expect(error.path).toBe('semantics[0].key');
    expect(error.hint).toMatch(/accent-x-fg/);
  });

  it('allows a product and a semantic to share a key', () => {
    // accent-info and info-fg do not collide.
    const input = { ...defaultConfig, products: [{ ...north, key: 'info' }] };
    expect(parseConfig(input).kind).toBe('valid');
  });
});

describe('acceptance', () => {
  // Unhyphenated keys, unique within each list, cannot collide: every product token starts
  // `accent-` and every semantic token ends `-fg` or `-bg` after a hyphen-free key.
  const slug = fc.stringMatching(/^[a-z0-9]{1,12}$/);
  const hue = fc.double({ min: 0, max: 360, noNaN: true });
  const chroma = fc.double({ min: 0, max: 0.4, noNaN: true });
  const text = fc.string({ minLength: 1, maxLength: 20 });

  const config: fc.Arbitrary<SolverConfig> = fc.record({
    neutral: fc.record({ hue, chroma, depth: fc.double({ min: 0, max: 1, noNaN: true }) }),
    products: fc.uniqueArray(
      fc.record(
        {
          key: slug,
          name: text,
          hue,
          chroma,
          lightness: fc.double({ min: 0, max: 1, noNaN: true }),
        },
        { requiredKeys: ['key', 'name', 'hue', 'chroma'] },
      ),
      { selector: (p) => p.key, maxLength: 6 },
    ),
    semantics: fc.uniqueArray(fc.record({ key: slug, label: text, hue, chroma }), {
      selector: (s) => s.key,
      maxLength: 6,
    }),
  });

  it('accepts every in-range config and returns it with only the CLI defaults added', () => {
    fc.assert(
      fc.property(config, (input) => {
        expect(parseConfig(input)).toEqual({ kind: 'valid', value: withDefaults(input) });
      }),
    );
  });
});

describe('configJsonSchema', () => {
  const serialised = JSON.stringify(configJsonSchema);

  it('targets draft-07', () => {
    expect(configJsonSchema.$schema).toBe('http://json-schema.org/draft-07/schema#');
  });

  it('closes every object, as the parser does', () => {
    expect(configJsonSchema.additionalProperties).toBe(false);
    // The root, neutral, a product, a semantic and the tailwind settings.
    expect(serialised.match(/"additionalProperties":false/g)).toHaveLength(5);
  });

  it('leaves product lightness out of required', () => {
    const products = configJsonSchema.properties?.['products'];
    expect(JSON.stringify(products)).toContain('"lightness"');
    expect(JSON.stringify(products)).toContain('"required":["key","name","hue","chroma"]');
  });

  it('carries no readOnly from the TypeScript-only readonly arrays', () => {
    expect(serialised).not.toContain('readOnly');
  });
});
