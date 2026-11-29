import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseEmittedOklch } from './audit/parse.ts';
import { defaultConfig } from './fixtures/default-config.ts';
import { isInGamut } from './oklch.ts';
import { buildTokens, getToken, productTokenNames, semanticTokenNames } from './tokens.ts';
import type { Mode, SolverConfig, TokenSet } from './types.ts';

const MODES: readonly Mode[] = ['light', 'dark'];

/** Not an exporter. A stable serialisation so a moved value shows up as a diff. */
function serialise(set: TokenSet): string {
  return [...set.tokens.values()].map((token) => `--${token.name}: ${token.css};`).join('\n');
}

describe('buildTokens with the default configuration', () => {
  it.each(MODES)('emits a stable set in %s mode', async (mode) => {
    await expect(serialise(buildTokens(defaultConfig, mode))).toMatchFileSnapshot(
      `./__snapshots__/default-${mode}.css`,
    );
  });

  it.each(MODES)('emits every token the configuration implies in %s mode', (mode) => {
    const set = buildTokens(defaultConfig, mode);
    // nine fixed, four per product, two per semantic role
    expect(set.tokens.size).toBe(
      9 + defaultConfig.products.length * 4 + defaultConfig.semantics.length * 2,
    );

    for (const product of defaultConfig.products) {
      for (const name of Object.values(productTokenNames(product.key))) {
        expect(set.tokens.has(name)).toBe(true);
      }
    }
    for (const semantic of defaultConfig.semantics) {
      for (const name of Object.values(semanticTokenNames(semantic.key))) {
        expect(set.tokens.has(name)).toBe(true);
      }
    }
  });

  it.each(MODES)('emits only values that are in gamut and read back exactly in %s mode', (mode) => {
    for (const token of buildTokens(defaultConfig, mode).tokens.values()) {
      expect(isInGamut(token.color)).toBe(true);
      expect(parseEmittedOklch(token.css)).toEqual(token.color);
    }
  });

  it('names tokens after the product key, so renaming a product renames its tokens', () => {
    const renamed: SolverConfig = {
      ...defaultConfig,
      products: [{ key: 'helpdesk', name: 'Helpdesk', hue: 254, chroma: 0.15 }],
    };
    const set = buildTokens(renamed, 'light');
    expect(set.tokens.has('accent-helpdesk')).toBe(true);
    expect(set.tokens.has('accent-north')).toBe(false);
  });

  it('keeps a product name out of the prototype chain', () => {
    const hostile: SolverConfig = {
      ...defaultConfig,
      products: [{ key: 'constructor', name: 'constructor', hue: 254, chroma: 0.15 }],
    };
    const set = buildTokens(hostile, 'light');
    expect(getToken(set, 'accent-constructor').css).toMatch(/^oklch\(/);
    expect(set.tokens.has('accent-north')).toBe(false);
  });

  it('throws on a token that was never built', () => {
    expect(() => getToken(buildTokens(defaultConfig, 'light'), 'accent-nope')).toThrow(
      /No token named accent-nope/,
    );
  });
});

describe('the ramp itself', () => {
  it('holds surfaces and tints at their designed values, moving only foregrounds', () => {
    // Solving in the other direction pushes tints towards white until they
    // are invisible, which is a worse outcome than a slightly darker text colour.
    const set = buildTokens(defaultConfig, 'light');
    expect(set.outcomes.has('surface-0')).toBe(false);
    expect(set.outcomes.has('border')).toBe(false);
    expect(set.outcomes.has('accent-north-muted')).toBe(false);
    expect(set.outcomes.has('success-bg')).toBe(false);
    expect(set.outcomes.has('text-primary')).toBe(true);
    expect(set.outcomes.has('border-strong')).toBe(true);
    expect(set.outcomes.has('accent-north')).toBe(true);
    expect(set.outcomes.has('success-fg')).toBe(true);
  });

  it('lands border-strong far darker than the name suggests, which is correct', () => {
    const strong = getToken(buildTokens(defaultConfig, 'light'), 'border-strong');
    expect(strong.color.l).toBeLessThan(0.7);
  });

  it('never emits a lightness outside 0..1 for a hover state at either extreme', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
        fc.constantFrom<Mode>('light', 'dark'),
        (hue, mode) => {
          const config: SolverConfig = {
            ...defaultConfig,
            products: [{ key: 'p', name: 'P', hue, chroma: 0.3 }],
          };
          const hover = getToken(buildTokens(config, mode), 'accent-p-hover');
          expect(hover.color.l).toBeGreaterThanOrEqual(0);
          expect(hover.color.l).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});
