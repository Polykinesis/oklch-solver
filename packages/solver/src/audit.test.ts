import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { audit, constraintsFor, describeFailure } from './audit/index.ts';
import { fitColor } from './fit.ts';
import { defaultConfig } from './fixtures/default-config.ts';
import { formatOklch } from './quantize.ts';
import { buildTokens } from './tokens.ts';
import type { AuditFailure, AuditResult } from './audit/index.ts';
import type { Mode, SolverConfig, Token, TokenSet } from './types.ts';

const MODES: readonly Mode[] = ['light', 'dark'];

function firstFailure(result: AuditResult): AuditFailure {
  const [failure] = result.failures;
  if (failure === undefined) throw new Error('Expected at least one failure.');
  return failure;
}

/** Replace one emitted value, leaving everything else as the solver produced it. */
function withToken(set: TokenSet, name: string, token: Token | null): TokenSet {
  const tokens = new Map(set.tokens);
  if (token === null) {
    tokens.delete(name);
  } else {
    tokens.set(name, token);
  }
  return { ...set, tokens };
}

describe('audit', () => {
  it.each(MODES)('finds nothing wrong with the default configuration in %s mode', (mode) => {
    const result = audit(buildTokens(defaultConfig, mode), defaultConfig);
    expect(result.failures).toEqual([]);
    expect(result.checked).toBe(constraintsFor(defaultConfig).length);
  });

  it('checks four constraints per semantic role and six per product, plus twelve fixed', () => {
    // 9 text-on-surface + 3 border-on-surface are fixed; everything else scales with
    // the configuration. The count is the product's claim, so it is asserted, not trusted.
    expect(constraintsFor(defaultConfig)).toHaveLength(
      12 + defaultConfig.semantics.length * 4 + defaultConfig.products.length * 6,
    );
    expect(constraintsFor(defaultConfig)).toHaveLength(46);
  });

  it('catches a deliberately broken value', () => {
    const set = buildTokens(defaultConfig, 'light');
    // text-muted moved to all but the surface it sits on. Nothing else touched.
    const broken = withToken(set, 'text-muted', {
      name: 'text-muted',
      color: { l: 0.95, c: 0, h: 265 },
      css: formatOklch({ l: 0.95, c: 0, h: 265 }),
    });

    const result = audit(broken, defaultConfig);
    expect(result.failures).toHaveLength(3);
    expect(result.failures.map((failure) => failure.constraint.label)).toEqual([
      'text-muted on surface-0',
      'text-muted on surface-1',
      'text-muted on surface-2',
    ]);
    expect(describeFailure(firstFailure(result))).toContain('needs 4.5:1');
  });

  it('does not take the solver’s word for what it achieved', () => {
    // The solver recorded a satisfied outcome for this token; the emitted value says
    // otherwise. The audit reads the emitted value.
    const set = buildTokens(defaultConfig, 'light');
    const lying = withToken(set, 'border-strong', {
      name: 'border-strong',
      color: { l: 0.97, c: 0, h: 265 },
      css: formatOklch({ l: 0.97, c: 0, h: 265 }),
    });
    expect(lying.outcomes.get('border-strong')?.kind).toBe('satisfied');
    expect(audit(lying, defaultConfig).failures).not.toEqual([]);
  });

  it('reports a token that is not there at all', () => {
    const set = withToken(buildTokens(defaultConfig, 'light'), 'success-bg', null);
    const result = audit(set, defaultConfig);
    expect(result.failures).toHaveLength(1);
    expect(firstFailure(result).kind).toBe('missing-token');
    expect(describeFailure(firstFailure(result))).toContain('no token named success-bg');
  });

  it('reports a value it cannot read rather than assuming one', () => {
    const set = buildTokens(defaultConfig, 'light');
    const hexed = withToken(set, 'surface-0', {
      name: 'surface-0',
      color: { l: 0.978, c: 0.004, h: 265 },
      css: '#f7f7fa',
    });
    const failures = audit(hexed, defaultConfig).failures;
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.every((failure) => failure.kind === 'unreadable-value')).toBe(true);
  });
});

/** The ranges the editor's sliders actually produce. */
const arbitraryConfig: fc.Arbitrary<SolverConfig> = fc.record({
  neutral: fc.record({
    hue: fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
    chroma: fc.double({ min: 0, max: 0.03, noNaN: true }),
    depth: fc.double({ min: 0.1, max: 0.3, noNaN: true }),
  }),
  products: fc.array(
    fc.record({
      key: fc.constant('p'),
      name: fc.constant('P'),
      hue: fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
      chroma: fc.double({ min: 0.01, max: 0.3, noNaN: true }),
    }),
    { minLength: 1, maxLength: 1 },
  ),
  semantics: fc.array(
    fc.record({
      key: fc.constant('s'),
      label: fc.constant('S'),
      hue: fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
      chroma: fc.double({ min: 0.01, max: 0.3, noNaN: true }),
    }),
    { minLength: 1, maxLength: 1 },
  ),
});

describe('the whole set, for any hue and chroma the editor can produce', () => {
  it('holds every constraint in both themes', () => {
    fc.assert(
      fc.property(arbitraryConfig, (config) => {
        for (const mode of MODES) {
          const result = audit(buildTokens(config, mode), config);
          expect(result.failures.map(describeFailure)).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('a brand colour given with its own lightness, anywhere in 0 to 1', () => {
  const withLightness: fc.Arbitrary<SolverConfig> = fc
    .tuple(arbitraryConfig, fc.double({ min: 0, max: 1, noNaN: true }))
    .map(([config, lightness]) => ({
      ...config,
      products: config.products.map((product) => ({ ...product, lightness })),
    }));

  it('holds every constraint in both themes, kept or moved', () => {
    fc.assert(
      fc.property(withLightness, (config) => {
        for (const mode of MODES) {
          const result = audit(buildTokens(config, mode), config);
          expect(result.failures.map(describeFailure)).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('keeps exactly the colour as written on the lattice, and only at 4.5 or above', () => {
    fc.assert(
      fc.property(withLightness, (config) => {
        const [product] = config.products;
        if (product?.lightness === undefined) throw new Error('arbitrary lost its lightness');
        for (const mode of MODES) {
          const set = buildTokens(config, mode);
          const outcome = set.outcomes.get(`accent-${product.key}`);
          if (outcome?.kind !== 'kept') continue;
          expect(outcome.color).toEqual(fitColor(product.lightness, product.chroma, product.hue));
          expect(outcome.required).toBe(4.5);
          expect(outcome.achieved).toBeGreaterThanOrEqual(4.5);
        }
      }),
      { numRuns: 300 },
    );
  });
});
