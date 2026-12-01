import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Graded } from './commands/check.ts';
import { gradeCss } from './commands/check.ts';
import { focusRuleCss, shadcn } from './libraries/shadcn.ts';
import { parsePairs } from './pairs.ts';
import { band, suggest } from './suggest.ts';

const SHADCN = readFileSync(new URL('./fixtures/shadcn-neutral.css', import.meta.url), 'utf8');
const THEMES = [
  { name: 'light', selector: ':root' },
  { name: 'dark', selector: '.dark' },
];
const HALO = {
  label: 'Focus ring as painted (ring-ring/50)',
  foreground: '--ring',
  background: '--background',
  kind: 'non-text',
  alpha: 0.5,
};
const RING_PAIRS = {
  themes: THEMES,
  pairs: [
    HALO,
    { ...HALO, label: 'Focus ring as painted, on card', background: '--card' },
    { label: 'Focus ring on card', foreground: '--ring', background: '--card', kind: 'non-text' },
  ],
};

function grade(css: string, pairs: unknown = RING_PAIRS): Graded {
  const parsed = parsePairs(pairs);
  if (parsed.kind === 'invalid') return expect.fail(JSON.stringify(parsed.errors));
  const graded = gradeCss(css, 'app/globals.css', parsed.value);
  if (graded.kind === 'invalid') return expect.fail(JSON.stringify(graded.errors));
  return graded.value;
}

describe('suggest', () => {
  it("offers the outline rule for shadcn's halo, with each route's cost in bands", () => {
    expect(suggest(grade(SHADCN))).toEqual([
      {
        id: 'focus-outline',
        property: '--ring',
        css: focusRuleCss(shadcn),
        where: 'At the end of app/globals.css, outside any @layer.',
        themes: [
          {
            theme: 'light',
            now: '1.54:1',
            ruleAlone: '2.59:1',
            withRule: { kind: 'moves', band: 'barely moves', reaches: '3.10:1' },
            keepHalo: { kind: 'moves', band: 'near-black', reaches: '3.10:1' },
          },
          {
            theme: 'dark',
            now: '1.86:1',
            ruleAlone: '3.78:1',
            withRule: { kind: 'unchanged', reaches: '3.78:1' },
            keepHalo: { kind: 'moves', band: 'visibly lighter', reaches: '3.10:1' },
          },
        ],
        verify:
          'Run check again: it finds the rule and grades the ring solid. A value still short is then a value change.',
      },
    ]);
  });

  it('never carries a solved value, so free output cannot leak one', () => {
    const text = JSON.stringify(suggest(grade(SHADCN)));
    expect(text).not.toMatch(/oklch\(/);
    expect(text).not.toMatch(/"l":/);
  });

  it('offers it still when a rule covers actions only, or does not paint', () => {
    const actions = `:is(button, a[href]):focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  --tw-ring-shadow: 0 0 #0000;
}`;
    expect(suggest(grade(`${SHADCN}\n${actions}`))).toHaveLength(1);
    expect(suggest(grade(`${SHADCN}\n@layer base {\n${focusRuleCss(shadcn)}\n}`))).toHaveLength(1);
  });

  it('offers nothing once the rule covers every control', () => {
    expect(suggest(grade(`${SHADCN}\n${focusRuleCss(shadcn)}`))).toEqual([]);
  });

  it('offers nothing when no ring pair has an alpha, or every one holds', () => {
    const solid = { themes: THEMES, pairs: [RING_PAIRS.pairs[2]] };
    expect(suggest(grade(SHADCN, solid))).toEqual([]);
    const dark = SHADCN.replace('--ring: oklch(0.708 0 0);', '--ring: oklch(0.2 0 0);').replace(
      '--ring: oklch(0.556 0 0);',
      '--ring: oklch(0.9 0 0);',
    );
    expect(suggest(grade(dark))).toEqual([]);
  });

  it('says so when no lightness keeps the halo', () => {
    // At 20%, even black on white paints too pale for 3:1.
    const faint = { ...RING_PAIRS, pairs: [{ ...HALO, alpha: 0.2 }] };
    const [suggestion] = suggest(grade(SHADCN, faint));
    expect(suggestion?.themes[0]?.keepHalo).toEqual({ kind: 'none' });
  });
});

describe('band', () => {
  const grey = (l: number) => ({ l, c: 0, h: 0 });

  it('reads a move under 0.05 as barely moving, wherever it lands', () => {
    expect(band(grey(0.708), grey(0.6609))).toBe('barely moves');
    expect(band(grey(0.28), grey(0.25))).toBe('barely moves');
  });

  it('names a value below L 0.3 near-black and above 0.9 near-white', () => {
    expect(band(grey(0.708), grey(0.2669))).toBe('near-black');
    expect(band(grey(0.708), grey(0.3))).toBe('visibly darker');
    expect(band(grey(0.5), grey(0.95))).toBe('near-white');
    expect(band(grey(0.556), grey(0.7702))).toBe('visibly lighter');
  });
});
