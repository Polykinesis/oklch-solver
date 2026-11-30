import { describe, expect, it } from 'vitest';
import { draftPairs } from './pairs-draft.ts';

/** The colour properties of a stock shadcn/ui theme, in file order, plus one custom pair. */
const SHADCN = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--primary',
  '--primary-foreground',
  '--muted',
  '--muted-foreground',
  '--destructive',
  '--border',
  '--input',
  '--ring',
  '--chart-1',
  '--highlight',
  '--highlight-foreground',
];

describe('draftPairs', () => {
  it('keeps the shadcn pairs whose colours are both declared, in table order', () => {
    const { pairs } = draftPairs(SHADCN);
    expect(pairs.map((pair) => [pair.foreground, pair.background, pair.kind])).toEqual([
      ['--foreground', '--background', 'text'],
      ['--card-foreground', '--card', 'text'],
      ['--primary-foreground', '--primary', 'text'],
      ['--muted-foreground', '--background', 'text'],
      ['--muted-foreground', '--card', 'text'],
      ['--muted-foreground', '--muted', 'text'],
      ['--destructive', '--background', 'text'],
      ['--input', '--background', 'non-text'],
      ['--ring', '--background', 'non-text'],
      ['--highlight-foreground', '--highlight', 'text'],
    ]);
  });

  it('pairs a --x-foreground with its --x, and says why', () => {
    const highlight = draftPairs(SHADCN).pairs.at(-1);
    expect(highlight).toEqual({
      label: 'Highlight',
      foreground: '--highlight-foreground',
      background: '--highlight',
      kind: 'text',
      evidence: '--highlight-foreground is named for --highlight',
    });
  });

  it('ignores a declared decorative border with its reason, and nothing undeclared', () => {
    expect(draftPairs(SHADCN).ignore).toEqual([
      { property: '--border', reason: 'Card edges and dividers, which WCAG sets no ratio.' },
    ]);
  });

  it('drafts nothing from names it does not know', () => {
    expect(draftPairs(['--brand', '--ink', '--paper'])).toEqual({ pairs: [], ignore: [] });
  });

  it('never pairs a foreground with no background of its name', () => {
    expect(draftPairs(['--badge-foreground', '--surface']).pairs).toEqual([]);
  });
});
