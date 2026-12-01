/**
 * Suggestions: changes to the user's own CSS that `check` has proved would make failing
 * pairs pass (ADR-0018). The CLI proves; the agent applies one only when the user agrees,
 * exactly as given; `check` then grades the result. A suggestion never edits `pairs.json`.
 *
 * v1 has one kind, `focus-outline`: shadcn/ui's focus ring painted translucent by its class
 * (`ring-ring/50`) fails, and no rule draws it solid on every control. It offers the rule
 * that does, and for each theme the cost of both routes:
 *
 * - **with the rule** (route B): the ring is graded solid; the ratio the rule alone gives,
 *   then how far the value must still move, if at all;
 * - **keep the halo** (route A): no rule; how far the value must move for the translucent
 *   ring to clear, which is what `--fix` does when the user declines.
 *
 * Free output shows each cost as a band and the ratio it reaches, never the value: solving
 * the value is paid, as free `fit` shows only `before`.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import type { Graded, GradedPair } from './commands/check.ts';
import { FLUSH_LABEL, contrast, drawsSolid, holds } from './commands/check.ts';
import { focusRuleCss, shadcn } from './libraries/shadcn.ts';
import { paintedSolve } from './painted-solve.ts';
import { ratio } from './report.ts';

export type Band =
  'barely moves' | 'visibly darker' | 'visibly lighter' | 'near-black' | 'near-white';

/** What one route asks of the value, in one theme. Ratios are floored, as the table shows. */
export type RouteCost =
  | { readonly kind: 'unchanged'; readonly reaches: string }
  | { readonly kind: 'moves'; readonly band: Band; readonly reaches: string }
  /** No lightness at this hue clears every pair on this route. */
  | { readonly kind: 'none' };

export interface ThemeRoutes {
  readonly theme: string;
  /** The ring's tightest pair as graded now. */
  readonly now: string;
  /** The tightest pair once the rule draws the ring solid, before any value change. */
  readonly ruleAlone: string;
  readonly withRule: RouteCost;
  readonly keepHalo: RouteCost;
}

export interface Suggestion {
  readonly id: 'focus-outline';
  /** The custom property the routes would move. */
  readonly property: string;
  /** The CSS to add, exactly as written. */
  readonly css: string;
  readonly where: string;
  readonly themes: readonly ThemeRoutes[];
  /** How `check` proves it once added. */
  readonly verify: string;
}

/** A move smaller than this is barely visible. Fixed by ADR-0018. */
const BARELY = 0.05;
/** At or past these, a value reads as black or white (about #2e2e2e and #dcdcdc as greys). */
const NEAR_BLACK = 0.3;
const NEAR_WHITE = 0.9;

/** How a move from `before` to `after` looks, in words: barely, then where it lands. */
export function band(before: Oklch, after: Oklch): Band {
  const moved = after.l - before.l;
  if (Math.abs(moved) < BARELY) return 'barely moves';
  if (after.l < NEAR_BLACK) return 'near-black';
  if (after.l > NEAR_WHITE) return 'near-white';
  return moved < 0 ? 'visibly darker' : 'visibly lighter';
}

export function suggest(graded: Graded): Suggestion[] {
  const { ring } = shadcn;
  if (drawsSolid(graded.focus)) return [];
  const rings = graded.pairs.filter(
    (entry) => entry.pair.foreground === ring && entry.pair.label !== FLUSH_LABEL,
  );
  if (!rings.some((entry) => entry.pair.alpha < 1 && !holds(entry))) return [];

  const themes = graded.themes.flatMap((theme, index): ThemeRoutes[] => {
    const entries = rings.filter((entry) => entry.theme === index);
    const foreground = entries[0]?.foreground;
    if (foreground?.kind !== 'color' && foreground?.kind !== 'translucent') return [];
    if (entries.some((entry) => entry.background.kind !== 'color')) return [];
    const solid = (): number => 1;
    const own = (entry: GradedPair): number => entry.pair.alpha;
    return [
      {
        theme: theme.name,
        now: ratio(Math.min(...entries.map((entry) => entry.achieved ?? 0))),
        ruleAlone: ratio(Math.min(...entries.map((entry) => at(entry, 1)))),
        withRule: route(foreground, entries, solid),
        keepHalo: route(foreground, entries, own),
      },
    ];
  });
  if (themes.length === 0) return [];
  return [
    {
      id: 'focus-outline',
      property: ring,
      css: focusRuleCss(shadcn),
      where: `At the end of ${graded.file}, outside any @layer.`,
      themes,
      verify:
        'Run check again: it finds the rule and grades the ring solid. A value still short is then a value change.',
    },
  ];
}

/** The pair's contrast with its class painting at `alpha`, as `check` grades it. */
function at(entry: GradedPair, alpha: number): number {
  return contrast(entry.foreground, entry.background, alpha) ?? 0;
}

type Paintable = Extract<GradedPair['foreground'], { kind: 'color' | 'translucent' }>;

/** What the value must do for every pair to clear, the class painting at `alpha` for each. */
function route(
  foreground: Paintable,
  entries: readonly GradedPair[],
  alpha: (entry: GradedPair) => number,
): RouteCost {
  const current = entries.map((entry) => at(entry, alpha(entry)));
  if (entries.every((entry, i) => (current[i] ?? 0) >= entry.pair.required)) {
    return { kind: 'unchanged', reaches: ratio(Math.min(...current)) };
  }
  const own = foreground.kind === 'translucent' ? foreground.alpha : 1;
  const targets = entries.flatMap((entry) =>
    entry.background.kind === 'color'
      ? [
          {
            background: entry.background.color,
            alpha: own * alpha(entry),
            required: entry.pair.required,
          },
        ]
      : [],
  );
  const solved = paintedSolve(foreground.color, targets);
  if (solved === undefined) return { kind: 'none' };
  return {
    kind: 'moves',
    band: band(foreground.color, solved.color),
    reaches: ratio(solved.tightest),
  };
}
