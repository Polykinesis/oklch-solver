import { buildTokens, defaultConfig } from '@polykinesis/oklch-solver';
import type { TokenSet } from '@polykinesis/oklch-solver';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildReport, collapseFamilies, ratio, reportJson, reportMarkdown } from './report.ts';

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

describe('clamped lines', () => {
  const STOPS = 'could not reach its';

  const deep = { ...defaultConfig, neutral: { ...defaultConfig.neutral, depth: 0.45 } };
  const deepDark = buildTokens(deep, 'dark');
  const DEPTH_FIRST =
    /It stops at L 0\.99\. Lower neutral\.depth first \(now 0\.45; default 0\.18\), then its chroma or hue\.$/;

  it('blames a too-light dark page, not chroma, for each token that fails at the top', () => {
    const mode = buildReport([deepDark], deep).modes[0];
    if (mode === undefined) return expect.fail('no mode');
    expect(mode.unmet).toBeGreaterThan(0);
    const failing = mode.clampedLines.filter((line) => !line.endsWith('nothing has to change.'));
    expect(failing.length).toBeGreaterThan(0);
    for (const line of failing) expect(line).toMatch(DEPTH_FIRST);
    // Markdown and JSON say the same words.
    const markdown = reportMarkdown(buildReport([deepDark], deep));
    for (const line of mode.clampedLines) expect(markdown).toContain(`- ${line}`);
  });

  it('tells a failing grey that the dark page is too light', () => {
    const dim = withValue(deepDark, 'text-primary', '#3a3a3a');
    const lines = buildReport([dim], deep).modes[0]?.clampedLines ?? [];
    expect(lines).toContain(
      'text-primary could not reach its 12:1 target by moving lightness. It stops at L 0.99. The dark page is too light: lower neutral.depth (now 0.45; default 0.18).',
    );
  });

  it('says nothing has to change for a token whose own pairs pass, whatever else fails', () => {
    // text-primary meets WCAG at depth 0.45 and only misses its 12:1 target; other tokens fail.
    const mode = buildReport([deepDark], deep).modes[0];
    expect(mode?.unmet).toBeGreaterThan(0);
    expect(mode?.clampedLines).toContain(
      'text-primary could not reach its 12:1 target by moving lightness. It stops at L 0.99. Every pair still meets WCAG; nothing has to change.',
    );
  });

  it('keeps the chroma hint for a clamp the page did not cause', () => {
    const outcomes = new Map(light.outcomes);
    const outcome = outcomes.get('text-primary');
    if (outcome === undefined) throw new Error('text-primary was not solved');
    outcomes.set('text-primary', { ...outcome, kind: 'clamped', lightnessBound: 0.02 });
    // text-primary's own pair fails, so its clamp needs acting on.
    const failing = withValue({ ...light, outcomes }, 'text-primary', '#9a9a9a');
    const lines = buildReport([failing], defaultConfig).modes[0]?.clampedLines ?? [];
    expect(lines.filter((line) => line.includes(STOPS))).toEqual([
      'text-primary could not reach its 12:1 target by moving lightness. It stops at L 0.02. Lower its chroma or change its hue.',
    ]);
  });

  it('says nothing has to change when every pair still holds', () => {
    const outcomes = new Map(light.outcomes);
    const outcome = outcomes.get('text-primary');
    if (outcome === undefined) throw new Error('text-primary was not solved');
    outcomes.set('text-primary', { ...outcome, kind: 'clamped', lightnessBound: 0.02 });
    const mode = buildReport([{ ...light, outcomes }], defaultConfig).modes[0];
    expect(mode?.unmet).toBe(0);
    expect(mode?.clampedLines).toEqual([
      'text-primary could not reach its 12:1 target by moving lightness. It stops at L 0.02. Every pair still meets WCAG; nothing has to change.',
    ]);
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

  // The `…Text` fields exist so an agent quotes this string instead of rounding the raw
  // number itself. Whatever it quotes must never read higher than the ratio is.
  it('never reads above the ratio, and never more than 0.01 below it', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 21, noNaN: true }), (raw) => {
        const shown = Number(ratio(raw).replace(/:1$/, ''));
        expect(shown).toBeLessThanOrEqual(raw);
        expect(raw - shown).toBeLessThan(0.01);
      }),
    );
  });
});

describe('collapseFamilies', () => {
  it('writes a numbered run once, in place, and a run with a gap in full', () => {
    expect(
      collapseFamilies(['--ring', '--chart-1', '--chart-2', '--chart-3', '--border', '--step-2']),
    ).toEqual(['--ring', '--chart-1..3', '--border', '--step-2']);
    expect(collapseFamilies(['--c-1', '--c-3'])).toEqual(['--c-1', '--c-3']);
    expect(collapseFamilies(['--c-0', '--c-1', '--c-2'])).toEqual(['--c-0..2']);
  });

  it('lists a family with a gap, a leading zero or a number twice as written, in place', () => {
    expect(collapseFamilies(['--c-3', '--x', '--c-1'])).toEqual(['--c-3', '--x', '--c-1']);
    expect(collapseFamilies(['--chart-01', '--chart-1'])).toEqual(['--chart-01', '--chart-1']);
    expect(collapseFamilies(['--gray-050', '--gray-100'])).toEqual(['--gray-050', '--gray-100']);
    expect(collapseFamilies(['--c-01', '--c-02'])).toEqual(['--c-01', '--c-02']);
  });

  it('never names a property it was not given', () => {
    const name = fc
      .tuple(fc.constantFrom('--c-', '--gray-', '--x'), fc.stringMatching(/^\d{0,3}$/))
      .map(([prefix, digits]) => `${prefix}${digits}`);
    fc.assert(
      fc.property(fc.uniqueArray(name, { maxLength: 8 }), (properties) => {
        for (const written of collapseFamilies(properties)) {
          const range = /^(.*?)(\d+)\.\.(\d+)$/.exec(written);
          if (range?.[1] === undefined || range[2] === undefined || range[3] === undefined) {
            expect(properties).toContain(written);
            continue;
          }
          for (let n = Number(range[2]); n <= Number(range[3]); n += 1) {
            expect(properties).toContain(`${range[1]}${String(n)}`);
          }
        }
      }),
    );
  });
});

describe('achievedText', () => {
  it('is the Achieved cell as text, so JSON and Markdown say the same', () => {
    const report = buildReport([light, dark], defaultConfig);
    for (const mode of report.modes) {
      for (const row of mode.rows) {
        expect(row.achievedText).toBe(ratio(row.achieved ?? Number.NaN));
      }
    }
    expect(reportJson(report)).toMatch(/"achievedText": "\d+\.\d\d:1"/);
  });

  it('says unreadable where the value cannot be read', () => {
    const report = buildReport([withValue(light, 'text-primary', '#000000')], defaultConfig);
    const row = report.modes[0]?.rows.find((r) => r.token === 'text-primary');
    expect(row?.achieved).toBeNull();
    expect(row?.achievedText).toBe('unreadable');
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
