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
    expect(pairs.map((pair) => [pair.foreground, pair.background, pair.kind, pair.alpha])).toEqual([
      ['--foreground', '--background', 'text', undefined],
      ['--card-foreground', '--card', 'text', undefined],
      ['--primary-foreground', '--primary', 'text', undefined],
      ['--muted-foreground', '--background', 'text', undefined],
      ['--muted-foreground', '--card', 'text', undefined],
      ['--muted-foreground', '--muted', 'text', undefined],
      ['--destructive', '--background', 'text', undefined],
      ['--input', '--background', 'non-text', undefined],
      ['--ring', '--background', 'non-text', 0.5],
      ['--ring', '--card', 'non-text', 0.5],
      ['--ring', '--card', 'non-text', undefined],
      ['--highlight-foreground', '--highlight', 'text', undefined],
    ]);
  });

  it('drafts the ring as its class paints it, on page and card, and solid on card', () => {
    const rings = draftPairs(SHADCN).pairs.filter((pair) => pair.foreground === '--ring');
    expect(rings.map((pair) => pair.label)).toEqual([
      'Focus ring as painted (ring-ring/50)',
      'Focus ring as painted on card (ring-ring/50)',
      'Focus ring on card (border-ring)',
    ]);
    expect(rings[0]?.evidence).toBe(
      "shadcn/ui's names; its components paint the ring with ring-ring/50, at 50%",
    );
  });

  it('leaves the card rings out where the stylesheet has no --card', () => {
    const noCard = SHADCN.filter((property) => property !== '--card');
    const rings = draftPairs(noCard).pairs.filter((pair) => pair.foreground === '--ring');
    expect(rings.map((pair) => pair.background)).toEqual(['--background']);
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
