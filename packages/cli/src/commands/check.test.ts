import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mode, SolverConfig, TokenSet } from '@polykinesis/oklch-solver';
import {
  audit,
  auditContrast,
  buildTokens,
  constraintsFor,
  formatOklch,
  parseEmittedOklch,
} from '@polykinesis/oklch-solver';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toCss } from '../exporters/css.ts';
import type { PairsFile } from '../pairs.ts';
import { parsePairs } from '../pairs.ts';
import { buildCheckReport, checkMarkdown } from '../report.ts';
import type { Graded } from './check.ts';
import { checkCommand, gradeCss, holds } from './check.ts';

/** A hand-made palette with a link that misses 4.5 in light, as a picked-by-eye one does. */
const CSS = `:root {
  --gray-50: #f6f8fa;
  --color-bg: var(--gray-50);
  --color-fg: #1f2328;
  --color-link: #2f7cf6;
  --color-border: #d0d7de;
}
@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #0d1117;
    --color-fg: #e6edf3;
    --color-link: #4493f8;
  }
}
`;

const PAIRS = {
  themes: [
    { name: 'light', selector: ':root' },
    { name: 'dark', selector: ':root', media: '(prefers-color-scheme: dark)' },
  ],
  pairs: [
    { label: 'Text', foreground: '--color-fg', background: '--color-bg', kind: 'text' },
    { label: 'Link', foreground: '--color-link', background: '--color-bg', kind: 'text' },
  ],
};

function pairsOf(input: unknown): PairsFile {
  const result = parsePairs(input);
  if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
  return result.value;
}

function grade(css: string, pairs: unknown = PAIRS): Graded {
  const result = gradeCss(css, 'styles.css', pairsOf(pairs));
  if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
  return result.value;
}

describe('gradeCss', () => {
  it('grades every pair in every theme, with the audit maths', () => {
    const graded = grade(CSS);
    expect(graded.pairs.map((entry) => [entry.theme, entry.pair.label, holds(entry)])).toEqual([
      [0, 'Text', true],
      [0, 'Link', false],
      [1, 'Text', true],
      [1, 'Link', true],
    ]);
    expect(graded.pairs[1]?.achieved).toBeCloseTo(3.6977, 4);
  });

  it('reports the hand-picked link as 3.69, floored, and names it in Unmet', () => {
    const markdown = checkMarkdown(buildCheckReport(grade(CSS)));
    expect(markdown).toContain('## light: 1 of 2 pairs hold');
    expect(markdown).toContain(
      '| Link | --color-link #2f7cf6 | --color-bg #f6f8fa | 4.50:1 | 3.69:1 |',
    );
    expect(markdown).toContain('### Unmet\n\n- Link: 3.69:1, needs 4.50:1');
    expect(markdown).toContain('## dark: 2 of 2 pairs hold');
  });

  it('grades a border as non-text against 3:1', () => {
    const graded = grade(CSS, {
      themes: [PAIRS.themes[0]],
      pairs: [
        {
          label: 'Border',
          foreground: '--color-border',
          background: '--color-bg',
          kind: 'non-text',
        },
      ],
    });
    expect(graded.pairs[0]?.pair.required).toBe(3);
    expect(holds(graded.pairs[0] ?? expect.fail())).toBe(false);
  });

  it('fails a missing name, an unread function and a dangling var(), with each reason', () => {
    const css = ':root { --bg: #fff; --a: light-dark(#000, #fff); --b: var(--nowhere); }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'Missing', foreground: '--absent', background: '--bg', kind: 'text' },
        { label: 'Function', foreground: '--a', background: '--bg', kind: 'text' },
        { label: 'Dangling', foreground: '--b', background: '--bg', kind: 'text' },
      ],
    };
    const report = buildCheckReport(grade(css, pairs));
    expect(report.ok).toBe(false);
    expect(report.themes[0]?.failureLines).toEqual([
      'Missing: --absent is not declared for light',
      'Function: cannot read --a value light-dark(#000, #fff): light-dark() picks a colour by color-scheme; give each theme its own value',
      'Dangling: --b uses var(--nowhere), which is not declared',
    ]);
    expect(checkMarkdown(report)).toContain(
      '| Missing | --absent (not declared) | --bg #fff | 4.50:1 | unreadable |',
    );
  });

  it('grades identical colours as 1.00, not as a special case', () => {
    const graded = grade(':root { --a: #777; --b: #777; }', {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Same', foreground: '--a', background: '--b', kind: 'text' }],
    });
    expect(graded.pairs[0]?.achieved).toBeCloseTo(1, 10);
  });

  it('notes an oklch() outside sRGB and an @import it did not follow', () => {
    const css = '@import "base.css";\n:root { --a: oklch(0.6 0.37 150); --b: #fff; }';
    const report = buildCheckReport(
      grade(css, {
        themes: [{ name: 'light', selector: ':root' }],
        pairs: [{ label: 'Wide', foreground: '--a', background: '--b', kind: 'non-text' }],
      }),
    );
    expect(report.notes).toEqual([
      'styles.css imports "base.css", which check does not read; properties declared only there count as missing.',
      '--a in light is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.',
    ]);
  });

  it('grades a translucent foreground as painted on each pair’s background', () => {
    // Black at 50% on white paints sRGB 50% grey; on #808080 it paints #404040.
    const css = `:root {
  --veil: rgb(0 0 0 / 50%);
  --grey: rgb(50% 50% 50%);
  --white: #ffffff;
  --mid: rgb(50% 50% 50%);
}`;
    const graded = grade(css, {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'Veil', foreground: '--veil', background: '--white', kind: 'non-text' },
        { label: 'Grey', foreground: '--grey', background: '--white', kind: 'non-text' },
        { label: 'Veil on mid', foreground: '--veil', background: '--mid', kind: 'non-text' },
      ],
    });
    const [veil, grey, onMid] = graded.pairs;
    expect(veil?.achieved).toBeCloseTo(grey?.achieved ?? 0, 10);
    expect(holds(veil ?? expect.fail())).toBe(true);
    expect(onMid?.achieved).toBeLessThan(3);
    expect(buildCheckReport(graded).notes).toEqual([
      "--veil in light is translucent (50%). Each pair grades it as painted on that pair's background.",
    ]);
  });

  it('fails a translucent background, since what shows through it is not in the pair', () => {
    const graded = grade(':root { --fg: #000000; --wash: rgb(255 255 255 / 40%); }', {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Text', foreground: '--fg', background: '--wash', kind: 'text' }],
    });
    expect(graded.pairs[0]?.achieved).toBeNull();
    expect(buildCheckReport(graded).themes[0]?.failureLines).toEqual([
      'Text: --wash is translucent (40%) in light, so what it paints depends on what shows through it, which this pair does not name. Give it opaque, or pair the colour it sits on.',
    ]);
  });

  it('reads a Tailwind v4 @theme block', () => {
    const graded = grade(
      '@theme inline { --color-bg: oklch(1 0 0); --color-fg: oklch(0.2 0 0); }',
      {
        themes: [{ name: 'tailwind', selector: '@theme' }],
        pairs: [
          { label: 'Text', foreground: '--color-fg', background: '--color-bg', kind: 'text' },
        ],
      },
    );
    expect(holds(graded.pairs[0] ?? expect.fail())).toBe(true);
  });
});

describe('checkCommand', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'oklch-solver-check-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function files(css: string, pairs: unknown): Promise<{ css: string; pairs: string }> {
    const paths = { css: join(dir, 'styles.css'), pairs: join(dir, 'pairs.json') };
    await writeFile(paths.css, css);
    await writeFile(paths.pairs, JSON.stringify(pairs));
    return paths;
  }

  it('is unmet when a pair fails, and passes when all hold', async () => {
    const failing = await files(CSS, PAIRS);
    expect((await checkCommand({ ...failing, json: false })).kind).toBe('unmet');
    const passing = await files(CSS.replace('#2f7cf6', '#0969da'), PAIRS);
    expect((await checkCommand({ ...passing, json: false })).kind).toBe('pass');
  });

  it('gives JSON with --json', async () => {
    const paths = await files(CSS, PAIRS);
    const outcome = await checkCommand({ ...paths, json: true });
    if (outcome.kind !== 'unmet') return expect.fail(outcome.kind);
    expect(JSON.parse(outcome.output)).toMatchObject({
      ok: false,
      themes: [
        { theme: 'light', checked: 2, holding: 1 },
        { theme: 'dark', holding: 2 },
      ],
    });
  });

  it('is invalid for a theme that matches nothing, a bad pairs file, or a missing file', async () => {
    const hidden = await files(CSS, { ...PAIRS, themes: [{ name: 'dark', selector: '.dark' }] });
    expect(await checkCommand({ ...hidden, json: false })).toMatchObject({
      kind: 'invalid',
      errors: [{ path: 'themes[0]' }],
    });
    const bad = await files(CSS, { ...PAIRS, pairs: [] });
    expect(await checkCommand({ ...bad, json: false })).toMatchObject({ kind: 'invalid' });
    // Both files are wrong here: each error is reported, the stylesheet's first.
    const outcome = await checkCommand({
      css: join(dir, 'nope.css'),
      pairs: bad.pairs,
      json: false,
    });
    expect(outcome.kind).toBe('invalid');
    if (outcome.kind === 'invalid') {
      expect(outcome.errors.map((error) => error.path)).toEqual([
        '<file.css>',
        `${bad.pairs}: pairs`,
      ]);
    }
  });
});

describe('check and audit on a solver-written file', () => {
  /** The ranges the editor's sliders produce, as the library's own property test uses. */
  const hue = fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true });
  const config: fc.Arbitrary<SolverConfig> = fc.record({
    neutral: fc.record({
      hue,
      chroma: fc.double({ min: 0, max: 0.03, noNaN: true }),
      depth: fc.double({ min: 0.1, max: 0.3, noNaN: true }),
    }),
    products: fc.tuple(
      fc.record({
        key: fc.constant('p'),
        name: fc.constant('P'),
        hue,
        chroma: fc.double({ min: 0.01, max: 0.3, noNaN: true }),
      }),
    ),
    semantics: fc.tuple(
      fc.record({
        key: fc.constant('s'),
        label: fc.constant('S'),
        hue,
        chroma: fc.double({ min: 0.01, max: 0.3, noNaN: true }),
      }),
    ),
  });
  /** A lattice colour, to write over one token. */
  const edit = fc.record({
    token: fc.nat(),
    l: fc.integer({ min: 0, max: 10000 }).map((n) => n / 10000),
    c: fc.integer({ min: 0, max: 1500 }).map((n) => n / 10000),
    h: fc.integer({ min: 0, max: 35999 }).map((n) => n / 100),
  });
  const MODES: readonly Mode[] = ['light', 'dark'];
  const DARK = '[data-theme="dark"]';

  function withEdit(set: TokenSet, name: string, css: string): TokenSet {
    const tokens = new Map(set.tokens);
    const token = tokens.get(name);
    if (token === undefined) return set;
    tokens.set(name, { ...token, css });
    return { ...set, tokens };
  }

  it('agree on every ratio and every verdict, with or without a hand edit', () => {
    fc.assert(
      fc.property(config, fc.option(edit), (solverConfig, change) => {
        let sets = MODES.map((mode) => buildTokens(solverConfig, mode));
        if (change !== null) {
          const names = [...(sets[0]?.tokens.keys() ?? [])];
          const name = names[change.token % names.length] ?? 'surface-0';
          const value = formatOklch({ l: change.l, c: change.c, h: change.h });
          sets = sets.map((set) => withEdit(set, name, value));
        }
        const constraints = constraintsFor(solverConfig);
        const pairs = pairsOf({
          themes: [
            { name: 'light', selector: ':root' },
            { name: 'dark', selector: DARK },
          ],
          pairs: constraints.map((c) => ({
            label: c.id,
            foreground: `--${c.foreground}`,
            background: `--${c.background}`,
            kind: c.required === 3 ? 'non-text' : 'text',
          })),
        });
        const graded = gradeCss(toCss(sets, DARK), 'tokens.css', pairs);
        if (graded.kind === 'invalid') return expect.fail(JSON.stringify(graded.errors));

        sets.forEach((set, theme) => {
          const failing = new Set(audit(set, solverConfig).failures.map((f) => f.constraint.id));
          for (const entry of graded.value.pairs.filter((pair) => pair.theme === theme)) {
            const constraint = constraints.find((c) => c.id === entry.pair.label);
            const fg = parseEmittedOklch(set.tokens.get(constraint?.foreground ?? '')?.css ?? '');
            const bg = parseEmittedOklch(set.tokens.get(constraint?.background ?? '')?.css ?? '');
            if (fg === null || bg === null || entry.achieved === null) return expect.fail();
            expect(entry.achieved).toBeCloseTo(auditContrast(fg, bg), 12);
            expect(holds(entry)).toBe(!failing.has(entry.pair.label));
          }
        });
      }),
      { numRuns: 120 },
    );
  });
});
