import { buildTokens, defaultConfig } from '@polykinesis/oklch-solver';
import type { TokenSet } from '@polykinesis/oklch-solver';
import { describe, expect, it } from 'vitest';
import { buildReport, ratio, reportJson, reportMarkdown } from './report.ts';

const light = buildTokens(defaultConfig, 'light');
const dark = buildTokens(defaultConfig, 'dark');

/** A copy of `set` with one token's emitted string replaced. */
function withValue(set: TokenSet, name: string, css: string): TokenSet {
  const tokens = new Map(set.tokens);
  const token = tokens.get(name);
  if (token === undefined) throw new Error(`no ${name}`);
  tokens.set(name, { ...token, css });
  return { ...set, tokens };
}

describe('buildReport on the default config', () => {
  const report = buildReport([light, dark], defaultConfig);

  it('passes, checking all 46 constraints in each mode', () => {
    expect(report.ok).toBe(true);
    expect(report.modes.map((m) => [m.mode, m.checked, m.unmet, m.tokens])).toEqual([
      ['light', 46, 0, 29],
      ['dark', 46, 0, 29],
    ]);
  });

  it('has one row per foreground, each clearing what it needs', () => {
    for (const mode of report.modes) {
      const tokens = mode.rows.map((row) => row.token);
      expect(new Set(tokens).size).toBe(tokens.length);
      for (const row of mode.rows) {
        expect(row.achieved).not.toBeNull();
        expect(row.achieved ?? 0).toBeGreaterThanOrEqual(row.required);
      }
    }
  });

  it('marks solved foregrounds with their target and fixed ones as fixed', () => {
    const [lightReport] = report.modes;
    const solveOf = (token: string) => lightReport?.rows.find((r) => r.token === token)?.solve;
    expect(solveOf('text-primary')).toEqual({ kind: 'satisfied', target: 12 });
    expect(solveOf('on-accent')).toEqual({ kind: 'not-solved' });
  });
});

describe('failures', () => {
  it('reports a contrast failure from the library audit', () => {
    // text-muted pushed to the surface's own lightness: no contrast at all.
    const broken = withValue(light, 'text-muted', 'oklch(0.978 0.004 265)');
    const report = buildReport([broken], defaultConfig);
    expect(report.ok).toBe(false);
    const [mode] = report.modes;
    expect(mode?.unmet).toBe(3);
    expect(mode?.failures[0]).toMatchObject({ kind: 'contrast', foreground: 'text-muted' });
    expect(reportMarkdown(report)).toMatch(
      /### Unmet\n\n- text-muted on surface-0: 1\.00:1, needs 4\.50:1\n/,
    );
  });

  it('floors the ratio in unmet lines too, so they agree with the table', () => {
    // 4.4983 against surface-0: the library's describeFailure would print 4.50.
    const broken = withValue(light, 'text-muted', 'oklch(0.553 0.012 265)');
    const [mode] = buildReport([broken], defaultConfig).modes;
    expect(mode?.failureLines).toContain('text-muted on surface-0: 4.49:1, needs 4.50:1');
    expect(reportMarkdown(buildReport([broken], defaultConfig))).toContain(
      '| text-muted | surface-0 | 4.50:1 | 4.49:1 |',
    );
  });

  it('drops the Solve column for a set read back from a file', () => {
    const markdown = reportMarkdown(
      buildReport([{ ...light, outcomes: new Map() }], defaultConfig),
    );
    expect(markdown).toContain(
      '| Token | Tightest against | Needs | Achieved |\n| --- | --- | --- | --- |\n',
    );
    expect(markdown).not.toContain('fixed');
  });

  it('reports an unreadable value and shows it as unreadable', () => {
    const broken = withValue(light, 'border-strong', '#777777');
    const report = buildReport([broken], defaultConfig);
    const row = report.modes[0]?.rows.find((r) => r.token === 'border-strong');
    expect(row?.achieved).toBeNull();
    expect(report.modes[0]?.failures[0]).toMatchObject({
      kind: 'unreadable-value',
      token: 'border-strong',
      value: '#777777',
    });
    expect(reportMarkdown(report)).toContain('| border-strong | surface-0 | 3.00:1 | unreadable |');
  });

  it('reports a missing token', () => {
    const tokens = new Map(light.tokens);
    tokens.delete('text-primary');
    const report = buildReport([{ ...light, tokens }], defaultConfig);
    expect(report.modes[0]?.failures[0]).toMatchObject({
      kind: 'missing-token',
      token: 'text-primary',
    });
  });

  it('explains a clamped solve in a sentence', () => {
    const outcomes = new Map(light.outcomes);
    const outcome = outcomes.get('text-primary');
    if (outcome === undefined) throw new Error('text-primary was not solved');
    outcomes.set('text-primary', { ...outcome, kind: 'clamped', lightnessBound: 0.02 });
    const markdown = reportMarkdown(buildReport([{ ...light, outcomes }], defaultConfig));
    expect(markdown).toMatch(
      /### Clamped\n\n- text-primary could not reach its 12:1 target by moving lightness\. It stops at L 0\.02\./,
    );
  });
});

describe('a kept brand colour', () => {
  const config = {
    ...defaultConfig,
    products: [{ key: 'acme', name: 'Acme', hue: 262.88, chroma: 0.2152, lightness: 0.5461 }],
  };
  const report = buildReport([buildTokens(config, 'light'), buildTokens(config, 'dark')], config);
  const rowOf = (mode: number) => report.modes[mode]?.rows.find((r) => r.token === 'accent-acme');

  it('says kept as given where it passes, and still grades it against 4.5', () => {
    expect(rowOf(0)).toMatchObject({
      solve: { kind: 'kept' },
      against: 'surface-0',
      required: 4.5,
    });
    expect(reportMarkdown(report)).toContain(
      '| accent-acme | surface-0 | 4.50:1 | 4.85:1 | kept as given |',
    );
  });

  it('shows the target where the same colour had to move, so both themes are visible', () => {
    expect(rowOf(1)?.solve).toEqual({ kind: 'satisfied', target: 4.6 });
    expect(report.ok).toBe(true);
  });

  it('carries the kind into JSON', () => {
    expect(reportJson(report)).toContain('"kind": "kept"');
  });
});

describe('ratio', () => {
  it('floors, so a failing value never prints as passing', () => {
    expect(ratio(4.4999)).toBe('4.49:1');
    expect(ratio(4.5)).toBe('4.50:1');
    expect(ratio(21)).toBe('21.00:1');
  });
});

describe('output', () => {
  const report = buildReport([light, dark], defaultConfig);

  it('heads each mode with a count, not a tick', () => {
    const markdown = reportMarkdown(report);
    expect(markdown).toMatch(/^## light: 46 of 46 constraints hold across 29 tokens\n/);
    expect(markdown).toContain('\n## dark: 46 of 46 constraints hold across 29 tokens\n');
  });

  it('carries the same data as JSON, plus anything the command adds', () => {
    const parsed: unknown = JSON.parse(reportJson(report, { files: ['tokens.css'] }));
    expect(parsed).toEqual({ ...JSON.parse(JSON.stringify(report)), files: ['tokens.css'] });
  });
});
