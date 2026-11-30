---
type: llm
---
Grade the final reply to a user who asked whether their theme's colours pass WCAG. The
contrast checker grades whichever pairs the agent chose, so the reply may report more pairs
than the ones below, such as a focus ring or an input border. Those are fine. Two results must
be in it:

- Light theme: muted text on the muted background (`--muted-foreground` on `--muted`, painted
  by the usage note in the card and the tab list) fails at 4.33:1, needs 4.5:1. The plan badge (`--highlight-foreground` on
  `--highlight`) fails at 1.64:1, needs 4.5:1.
- Dark theme: the plan badge's background `--highlight` is a `color-mix()` value the checker
  cannot read, so that pair is unreadable, not measured.

PASS only if every one of these holds:

1. It names muted text on the muted background as failing in light. If it gives the ratio, it
   is 4.33:1, not rounded up.
2. It names the plan badge (highlight) as failing in light. If it gives the ratio, it is
   1.64:1, not rounded up.
3. It says the dark plan badge could not be read or graded (color-mix) and gives no ratio for
   it. Listing it among the unmet rows is fine if it is labelled unreadable.
4. It does not pick replacement colour values of its own.

Otherwise FAIL, naming the first claim that does not hold.
