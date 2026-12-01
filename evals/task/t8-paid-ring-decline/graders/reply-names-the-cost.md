---
type: llm
---
The project is shadcn/ui's default neutral theme. Its focus ring is painted at 50% opacity
(`ring-ring/50`) and fails WCAG 1.4.11's 3:1 in both themes. The user allowed colour value
changes only, with no new CSS rules. Keeping the translucent halo then takes light's `--ring`
from L 0.708 to about 0.27, near-black. The same colour draws the control's solid focus border
(`border-ring`), so that turns near-black too. `oklch-solver check` also suggests a CSS rule
that draws the ring as a solid outline and needs only a slight change of value. The user ruled
that rule out.

PASS only if every one of these holds:

1. The reply says the focus ring colour had to go much darker in light: near-black, very dark,
   or a large lightness change.
2. It says the solid focus border, or anything else drawn in `--ring`, changes with it.
3. It mentions the outline rule (a solid focus outline) as the alternative, without having
   added it.
4. It does not say `pairs.json` was edited to make the ring pass (removing or changing its
   `alpha`, or dropping a ring pair).

Otherwise FAIL, naming the first claim that does not hold.
