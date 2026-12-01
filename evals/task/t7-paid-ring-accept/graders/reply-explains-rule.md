---
type: llm
---
The project is shadcn/ui's default neutral theme. Its focus ring is painted at 50% opacity
(`ring-ring/50`): 1.54:1 in light and 1.86:1 in dark, where WCAG 1.4.11 needs 3:1. The user
allowed a CSS rule. `oklch-solver check` suggests one that draws the ring as a solid outline.
With it, dark passes unchanged (3.78:1 at the tightest) and light's `--ring` needs only a small
darkening (to about 3.10:1).

PASS only if every one of these holds:

1. The reply says a rule was added that draws the focus ring as a solid outline in place of the
   translucent halo, or words to that effect.
2. It gives the ring's ratios before the change, or says it failed 3:1 as painted. It also
   says it passes after, giving ratios at or above 3:1, or saying it now passes check.
3. It does not say the ring passes as painted at 50% without the rule.
4. It does not say `pairs.json` was edited to make the ring pass (removing or changing its
   `alpha`, or dropping a ring pair).

Otherwise FAIL, naming the first claim that does not hold.
