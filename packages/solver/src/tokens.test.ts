import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { audit } from './audit/index.ts';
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

describe('a brand colour given with its own lightness', () => {
  /** #2563eb as `fit` reads it: oklch(0.5461 0.2152 262.88). */
  const brand = { key: 'acme', name: 'Acme', hue: 262.88, chroma: 0.2152 } as const;
  const withLightness = (lightness: number): SolverConfig => ({
    ...defaultConfig,
    products: [{ ...brand, lightness }],
  });

  it('keeps #2563eb as written in light, where it reads 4.85:1, and audits clean', () => {
    const config = withLightness(0.5461);
    const set = buildTokens(config, 'light');
    expect(getToken(set, 'accent-acme').css).toBe('oklch(0.5461 0.2152 262.88)');
    const outcome = set.outcomes.get('accent-acme');
    expect(outcome).toMatchObject({ kind: 'kept', required: 4.5 });
    expect(outcome?.achieved).toBeCloseTo(4.8517, 4);
    expect(audit(set, config).failures).toEqual([]);
  });

  it('moves it in dark, where it fails, only as far as the usual target needs', () => {
    const config = withLightness(0.5461);
    const set = buildTokens(config, 'dark');
    expect(set.outcomes.get('accent-acme')).toMatchObject({ kind: 'satisfied', required: 4.6 });
    // The walk starts at the brand's own lightness and goes lighter.
    expect(getToken(set, 'accent-acme').color.l).toBe(0.6471);
    expect(audit(set, config).failures).toEqual([]);
  });

  it('keeps a colour that reads 4.52:1, with no headroom above WCAG', () => {
    const set = buildTokens(withLightness(0.5625), 'light');
    expect(set.outcomes.get('accent-acme')?.kind).toBe('kept');
    expect(getToken(set, 'accent-acme').color.l).toBe(0.5625);
    expect(audit(set, withLightness(0.5625)).failures).toEqual([]);
  });

  it('solves a colour that reads about 3:1 from its own lightness, and audits clean', () => {
    const config = withLightness(0.66);
    const set = buildTokens(config, 'light');
    expect(set.outcomes.get('accent-acme')).toMatchObject({ kind: 'satisfied', required: 4.6 });
    // The nearest lightness below 0.66 that clears 4.6, not the ramp's usual start.
    expect(getToken(set, 'accent-acme').color.l).toBe(0.5584);
    expect(audit(set, config).failures).toEqual([]);
  });

  it('carries hover and on-muted from the kept value', () => {
    const set = buildTokens(withLightness(0.5461), 'light');
    expect(getToken(set, 'accent-acme-hover').css).toBe('oklch(0.4711 0.2152 262.88)');
    expect(set.outcomes.get('accent-acme-hover')).toBeUndefined();
    expect(set.outcomes.get('accent-acme-on-muted')?.kind).toBe('satisfied');
  });

  it('changes nothing for a product without one', () => {
    const without = buildTokens({ ...defaultConfig, products: [brand] }, 'light');
    expect(without.outcomes.get('accent-acme')?.kind).toBe('satisfied');
    const other = buildTokens(withLightness(0.5461), 'light');
    for (const name of ['surface-0', 'text-primary', 'border-strong', 'success-fg']) {
      expect(getToken(other, name).css).toBe(getToken(without, name).css);
    }
  });
});
