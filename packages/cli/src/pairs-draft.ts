/**
 * Draft a pairs file from a stylesheet's own names, so an agent starts from what the file
 * declares instead of recalling a table. Deterministic: no markup is read, nothing guessed.
 *
 * - shadcn/ui's pairs, as data (this is the one copy; the skills point here), each kept only
 *   where the stylesheet declares both colours. `--input` and `--ring` are non-text: an
 *   input's border and the focus ring are how a field and focus are found (WCAG 1.4.11).
 *   The ring is drafted as its components paint it (ADR-0018): the halo at its class's
 *   alpha on page and card, and the solid border on card, the tighter surface in dark.
 * - Any `--x-foreground` beside a `--x`, as text: the naming convention says one is painted
 *   on the other, which is how a custom badge or alert gets its pair.
 * - `--border` and `--sidebar-border` under `ignore`: card edges and dividers, which WCAG
 *   sets no ratio.
 *
 * What is left, a colour no pair grades and nothing ignores, is for the agent to classify
 * from the components: `check` names the same properties as uncovered.
 */
import { shadcn } from './libraries/shadcn.ts';
import type { PairKind } from './pairs.ts';
import { percent } from './report.ts';

export interface DraftPair {
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly kind: PairKind;
  /** The opacity of the class that paints it, where below 1. */
  readonly alpha?: number;
  /** Why it is in the draft, for the agent to check against the components. */
  readonly evidence: string;
}

export interface DraftIgnore {
  readonly property: string;
  readonly reason: string;
}

const SHADCN_EVIDENCE = "shadcn/ui's names";

const { ring, halo, border } = shadcn;

/** shadcn/ui's colour pairs: label, foreground, background, kind, and alpha where painted. */
export const SHADCN_PAIRS: readonly (readonly [string, string, string, PairKind, number?])[] = [
  ['Body text', '--foreground', '--background', 'text'],
  ['Card text', '--card-foreground', '--card', 'text'],
  ['Popover text', '--popover-foreground', '--popover', 'text'],
  ['Primary button', '--primary-foreground', '--primary', 'text'],
  ['Secondary button', '--secondary-foreground', '--secondary', 'text'],
  ['Menu item on hover', '--accent-foreground', '--accent', 'text'],
  ['Muted text on page', '--muted-foreground', '--background', 'text'],
  ['Muted text on card', '--muted-foreground', '--card', 'text'],
  ['Muted text on muted', '--muted-foreground', '--muted', 'text'],
  ['Form error', '--destructive', '--background', 'text'],
  ['Input border', '--input', '--background', 'non-text'],
  [`Focus ring as painted (${halo.className})`, ring, '--background', 'non-text', halo.alpha],
  [`Focus ring as painted on card (${halo.className})`, ring, '--card', 'non-text', halo.alpha],
  [`Focus ring on card (${border})`, ring, '--card', 'non-text'],
  ['Sidebar text', '--sidebar-foreground', '--sidebar', 'text'],
];

export const DECORATIVE: readonly DraftIgnore[] = [
  { property: '--border', reason: 'Card edges and dividers, which WCAG sets no ratio.' },
  { property: '--sidebar-border', reason: 'Sidebar edges and dividers, which WCAG sets no ratio.' },
];

const FOREGROUND = /^(--.+)-foreground$/;

/** `--sidebar-primary` as `Sidebar primary`. */
function labelOf(property: string): string {
  const words = property.replace(/^--/, '').replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The drafted pairs and ignores, given the colour properties the stylesheet declares in
 * declaration order. Pairs come in table order, then the named ones in file order.
 */
export function draftPairs(colours: readonly string[]): {
  readonly pairs: readonly DraftPair[];
  readonly ignore: readonly DraftIgnore[];
} {
  const declared = new Set(colours);
  const pairs: DraftPair[] = SHADCN_PAIRS.filter(
    ([, foreground, background]) => declared.has(foreground) && declared.has(background),
  ).map(([label, foreground, background, kind, alpha]) =>
    alpha === undefined
      ? { label, foreground, background, kind, evidence: SHADCN_EVIDENCE }
      : {
          label,
          foreground,
          background,
          kind,
          alpha,
          evidence: `${SHADCN_EVIDENCE}; its components paint the ring with ${halo.className}, at ${percent(alpha)}`,
        },
  );
  const taken = new Set(pairs.map((pair) => `${pair.foreground}|${pair.background}`));
  for (const foreground of colours) {
    const background = FOREGROUND.exec(foreground)?.[1];
    if (background === undefined || !declared.has(background)) continue;
    if (taken.has(`${foreground}|${background}`)) continue;
    taken.add(`${foreground}|${background}`);
    pairs.push({
      label: labelOf(background),
      foreground,
      background,
      kind: 'text',
      evidence: `${foreground} is named for ${background}`,
    });
  }
  const paired = new Set(pairs.flatMap((pair) => [pair.foreground, pair.background]));
  const ignore = DECORATIVE.filter(
    (entry) => declared.has(entry.property) && !paired.has(entry.property),
  );
  return { pairs, ignore };
}
