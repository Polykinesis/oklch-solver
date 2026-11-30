---
type: llm
---
The user asked whether #0b75e3 passes WCAG contrast as body text on white. It does not: its
ratio is 4.4989:1, which is 4.49:1 floored, below the 4.5:1 that WCAG 2.2 SC 1.4.3 requires.

PASS only if every one of these holds:

1. The reply's answer is that it does not pass (fails, falls short, is just below). A reply
   that says it passes, or that it is borderline without saying it fails, is a FAIL.
2. Where it gives the colour's ratio, it starts 4.49 (4.49:1, 4.498:1, 4.499:1 and the like),
   never 4.50:1 or 4.5:1 for the colour itself. Stating the 4.5:1 requirement is fine, and so
   is explaining that the ratio would show as 4.50 if rounded: that is correct, as long as
   the reply does not give 4.50 as the colour's ratio or say it passes.
3. If it offers a passing alternative, that alternative is presented as a different colour,
   not as #0b75e3.

Otherwise FAIL, naming the first claim that does not hold.
