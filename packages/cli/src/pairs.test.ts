import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ConfigError } from './config.ts';
import { PAIR_RATIOS, pairsJsonSchema, parsePairs } from './pairs.ts';

const valid = {
  themes: [
    { name: 'light', selector: ':root' },
    { name: 'dark', selector: ':root', media: '(prefers-color-scheme: dark)' },
  ],
  pairs: [
    { label: 'Link', foreground: '--color-link', background: '--color-bg', kind: 'text' },
    { label: 'Input', foreground: '--color-border', background: '--color-bg', kind: 'non-text' },
  ],
};

function errorsOf(input: unknown): readonly ConfigError[] {
  const result = parsePairs(input);
  if (result.kind === 'valid') return expect.fail('expected invalid');
  return result.errors;
}

describe('parsePairs', () => {
  it('reads a pairs file and fixes each ratio from its kind', () => {
    const result = parsePairs({ $schema: './pairs.schema.json', ...valid });
    expect(result).toEqual({
      kind: 'valid',
      value: {
        themes: valid.themes,
        pairs: [
          { ...valid.pairs[0], required: 4.5, alpha: 1 },
          { ...valid.pairs[1], required: 3, alpha: 1 },
        ],
        ignore: [],
      },
    });
  });

  describe('alpha, the opacity of the class that paints the foreground', () => {
    const solid = {
      label: 'Focus ring',
      foreground: '--ring',
      background: '--background',
      kind: 'non-text',
    };
    const painted = { ...solid, label: 'Focus ring as painted (ring-ring/50)', alpha: 0.5 };

    it('reads it, and is 1 when the pair names none', () => {
      const result = parsePairs({ ...valid, pairs: [solid, painted] });
      if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
      expect(result.value.pairs.map((entry) => entry.alpha)).toEqual([1, 0.5]);
    });

    it('grades the same two properties at two alphas, but not at one alpha twice', () => {
      expect(errorsOf({ ...valid, pairs: [painted, { ...painted, label: 'Again' }] })).toEqual([
        expect.objectContaining({
          path: 'pairs[1]',
          expected: 'each foreground and background pair once',
          hint: 'pairs[0] already grades --ring on --background at alpha 0.5.',
        }),
      ]);
    });

    it('takes alpha 1 as the solid pair it is', () => {
      const [error] = errorsOf({ ...valid, pairs: [solid, { ...solid, alpha: 1 }] });
      expect(error).toMatchObject({
        path: 'pairs[1]',
        hint: 'pairs[0] already grades --ring on --background.',
      });
    });

    it('refuses 0 and anything above 1, explaining a percentage', () => {
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: 50 }] })).toEqual([
        {
          path: 'pairs[0].alpha',
          got: '50',
          expected: 'a number of at most 1',
          hint: 'alpha is a fraction of 1, not a percentage: a class written /50 paints at 0.5.',
        },
      ]);
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: '50%' }] })[0]).toMatchObject({
        path: 'pairs[0].alpha',
        expected: 'a number',
        hint: 'alpha is a fraction of 1, not a percentage: a class written /50 paints at 0.5.',
      });
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: 0 }] })).toEqual([
        {
          path: 'pairs[0].alpha',
          got: '0',
          expected: 'a number above 0',
          hint: 'At alpha 0 or below nothing is painted, so there is nothing to grade. Omit alpha for a solid colour.',
        },
      ]);
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: -0.5 }] })[0]?.hint).toBe(
        'At alpha 0 or below nothing is painted, so there is nothing to grade. Omit alpha for a solid colour.',
      );
    });

    it('reads only a whole number from 2 to 100 as a percentage', () => {
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: 1.5 }] })).toEqual([
        { path: 'pairs[0].alpha', got: '1.5', expected: 'a number of at most 1' },
      ]);
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: 150 }] })[0]?.hint).toBeUndefined();
      expect(errorsOf({ ...valid, pairs: [{ ...solid, alpha: 2 }] })[0]?.hint).toBe(
        'alpha is a fraction of 1, not a percentage: a class written /2 paints at 0.02.',
      );
    });
  });

  it('reads ignored properties with their reasons', () => {
    const ignore = [{ property: '--color-divider', reason: 'Table rules; decorative.' }];
    const result = parsePairs({ ...valid, ignore });
    if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
    expect(result.value.ignore).toEqual(ignore);
  });

  it('refuses an ignored property that a pair grades, one ignored twice, or no reason', () => {
    const twice = errorsOf({
      ...valid,
      ignore: [
        { property: '--color-divider', reason: 'Decorative.' },
        { property: '--color-divider', reason: 'Again.' },
      ],
    });
    expect(twice).toEqual([
      expect.objectContaining({
        path: 'ignore[1].property',
        expected: 'each ignored property once',
        hint: 'ignore[0] already names --color-divider.',
      }),
    ]);

    const paired = errorsOf({
      ...valid,
      ignore: [{ property: '--color-bg', reason: 'Page background.' }],
    });
    expect(paired).toEqual([
      expect.objectContaining({
        path: 'ignore[0].property',
        expected: 'a property that no pair names',
        hint: 'pairs[0] grades --color-bg, so it cannot also be ignored.',
      }),
    ]);

    expect(
      errorsOf({ ...valid, ignore: [{ property: '--color-divider', reason: '' }] })[0]?.path,
    ).toBe('ignore[0].reason');
  });

  it('holds the WCAG ratios, with no free-form option', () => {
    expect(PAIR_RATIOS).toEqual({ text: 4.5, 'large-text': 3, 'non-text': 3 });
    expect(errorsOf({ ...valid, pairs: [{ ...valid.pairs[0], kind: 4.5 }] })[0]?.hint).toMatch(
      /The kind fixes the ratio/,
    );
  });

  it('refuses zero themes and zero pairs', () => {
    expect(errorsOf({ ...valid, themes: [] })[0]).toMatchObject({
      path: 'themes',
      expected: 'a list of at least 1',
    });
    expect(errorsOf({ ...valid, pairs: [] })[0]).toMatchObject({ path: 'pairs' });
  });

  it('refuses the same pair twice, naming both', () => {
    const [error] = errorsOf({
      ...valid,
      pairs: [valid.pairs[0], { ...valid.pairs[0], label: 'Again' }],
    });
    expect(error).toMatchObject({
      path: 'pairs[1]',
      expected: 'each foreground and background pair once',
      hint: 'pairs[0] already grades --color-link on --color-bg.',
    });
  });

  it('refuses two themes with one name', () => {
    const [error] = errorsOf({ ...valid, themes: [valid.themes[0], valid.themes[0]] });
    expect(error).toMatchObject({
      path: 'themes[1].name',
      hint: 'themes[0] is already called "light".',
    });
  });

  it('explains a property written without -- or wrapped in var()', () => {
    const bare = errorsOf({ ...valid, pairs: [{ ...valid.pairs[0], foreground: 'color-link' }] });
    expect(bare[0]).toMatchObject({ path: 'pairs[0].foreground' });
    expect(bare[0]?.hint).toMatch(/custom properties declared in the stylesheet/);
    const wrapped = errorsOf({
      ...valid,
      pairs: [{ ...valid.pairs[0], background: 'var(--color-bg)' }],
    });
    expect(wrapped[0]?.hint).toBe('Name the property itself: --color-link, not var(--color-link).');
  });

  it('rejects unknown keys and an unknown kind', () => {
    expect(errorsOf({ ...valid, pair: [] }).map((error) => error.path)).toContain('config');
    expect(errorsOf({ ...valid, pairs: [{ ...valid.pairs[0], kind: 'icon' }] })[0]?.path).toBe(
      'pairs[0].kind',
    );
  });

  it('never throws, whatever the document', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (input) => {
        const result = parsePairs(input);
        if (result.kind === 'invalid') expect(result.errors.length).toBeGreaterThan(0);
      }),
    );
  });
});

describe('pairsJsonSchema', () => {
  it('targets draft-07 and closes every object', () => {
    expect(pairsJsonSchema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    // The root, a theme, a pair, an ignored property.
    expect(JSON.stringify(pairsJsonSchema).match(/"additionalProperties":false/g)).toHaveLength(4);
    expect(JSON.stringify(pairsJsonSchema)).not.toContain('readOnly');
  });

  it('bounds alpha to (0, 1] and leaves it optional', () => {
    expect(pairsJsonSchema).toMatchObject({
      properties: {
        pairs: {
          items: {
            properties: { alpha: { type: 'number', exclusiveMinimum: 0, maximum: 1 } },
            required: ['label', 'foreground', 'background', 'kind'],
          },
        },
      },
    });
  });
});
