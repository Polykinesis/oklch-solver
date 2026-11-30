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
          { ...valid.pairs[0], required: 4.5 },
          { ...valid.pairs[1], required: 3 },
        ],
        ignore: [],
      },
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
});
