# oklch-solver check: grade any stylesheet's colours

`oklch-solver check <file.css> <pairs.json>` grades the colour pairs a pairs file declares, in a
stylesheet the solver did not write: a shadcn or Tailwind theme, a hand-made `tokens.css`. It
uses the same contrast maths as `audit`, and writes nothing. Below, `oklch-solver` stands for the
full command your skill runs it with.

Draft the pairs file first with `pairs`; its format and how to choose pairs:
`oklch-solver help pairs`.

Exit codes: `0` every pair holds; `1` a pair fails or a side could not be read; `2` the
stylesheet or pairs file cannot be used, each error naming a path, what it found and what it
expected; `3` a bug in the CLI; `4` `--fix` without a valid key.

## What check reads

- Hex, `oklch()`, `rgb()` and `hsl()`, through `var()` chains and their fallbacks. `rgb()` and
  `hsl()` channels outside their range are clamped, as the browser clamps them.
- A **translucent foreground**, such as shadcn's dark `--input: oklch(1 0 0 / 15%)`, is graded as
  painted on that pair's background, as the browser composites it.
- A **translucent background** fails its row: what shows through it is not in the pair. Pair the
  colour beneath it instead.
- An `oklch()` outside sRGB is graded as written, with a note.
- **Not read**, each failing its row with the reason: named colours, `light-dark()`,
  `color-mix()`, `calc()`, an alpha of `none`, and bare channel lists such as `222 84% 5%`, which
  Tailwind 3 and older shadcn themes store for `hsl(var(--x))` to wrap.
- A theme's selector inside a `@media` that no theme names, such as `@media screen`, is not read,
  and is noted. Give a theme that `media` if those colours apply.
- One file. `@import` is not followed; properties declared only in an imported file count as
  missing. `@import "tailwindcss"` in every Tailwind project gets that note, and is harmless when
  the colours are in this file.
- An opacity modifier at the use site, such as Tailwind's `ring-ring/50` or `bg-primary/90`, is in
  the markup, not the stylesheet. A pair names it with `alpha` (`0.5` for `/50`), and is then
  graded as painted at that opacity: the row shows `at 50%`. `pairs` drafts shadcn's ring so.
- A **focus rule** that draws the ring solid. It must sit outside any `@layer` and under no
  `@media`. Every selector must end in `:focus-visible`. It must set a solid `outline` in
  `var(--ring)` and set `--tw-ring-shadow: 0 0 #0000`. When such rules cover shadcn's actions
  (`button`, `a[href]`, the button-like roles) and its fields (`input`, `textarea`, `select`,
  `[role="combobox"]`), every `--ring` pair is graded solid, whatever its `alpha`, and a note
  says so. The notes also name any controls left out, and a rule that does not count:
  - one inside `@layer`, which loses to Tailwind's `outline-none` unless its layer comes after
    `utilities`;
  - one under `@media`;
  - one whose outline width is 0, which draws nothing, or can't be read, such as `var()`;
  - one that leaves the ring shadow drawn.

  A rule that covers every control but not shadcn's input groups still grades the ring solid.
  A line under Unmet then says the input groups draw the translucent ring; it changes no count
  and no exit code. Ignore it if the project has no input groups.

  The control inside an input group is an `input` or `textarea` too, but its group draws the
  ring. So the suggested rule leaves it out with `:not([data-slot="input-group-control"])`;
  without that, the control draws a second outline inside the group's. `check` reads that
  `:not()` after the list and no other: a list closed by any other `:not()` covers nothing.

  A rule with no `outline-offset` above 0 touches the control, so `--ring` is also graded on
  `--primary`. The pairs file never makes a pair solid; only the stylesheet does.

  With an offset, as in the suggested rule, a control whose border shadcn turns `--ring` on
  focus (fields, input groups, bordered buttons) shows two lines: its border, then the outline.
  A note says so. That is expected: the gap keeps the ring off the control's own fill, and a
  solved palette's `--ring` is its `--primary`, so a flush ring can vanish on a primary button.

## Reading the report

A section per theme:

```text
## light: 5 of 7 pairs hold
```

Then a table, one row per pair:

| Column | Meaning |
| --- | --- |
| Pair | The label from the pairs file. |
| Foreground, Background | The property and the colour it resolved to in this theme, or why it did not: `(not declared)`, `(var(--x) not declared)`, `(refers to itself)`. |
| Needs | 4.50:1 for `text`, 3.00:1 for `large-text` and `non-text`. |
| Achieved | The ratio, floored to two places so it never reads as a pass it is not, or `unreadable`. |

`### Unmet` lists every row that does not hold, one line each: a ratio and what it needs, or why
a side could not be graded (`cannot read --x value …: <reason>`, `--x is not declared for
dark`). An unreadable value is not a failing colour; say which each line is. `## Notes` lists
what the reader should know about how rows were graded: imports not followed, colours outside
sRGB, translucent foregrounds, rules under a `@media` no theme names, and the colour properties
no pair grades (`No pair grades --chart-1..5, --ring.`). Classify those in the pairs file and run
it again; they do not change the exit code.

`## Suggestions` appears when `check` has proved a change to the stylesheet that would make
failing pairs pass. There is one kind so far, `focus-outline`. It appears when a `--ring` pair
at an alpha fails and no rule draws the ring solid. It gives the rule, where it goes (the end
of the file, outside any `@layer`), and a table per theme:

| Column | Meaning |
| --- | --- |
| Now | The ring's tightest pair, as graded. |
| Rule alone | The same once the rule draws the ring solid, with no value changed. |
| Rule, then --ring | The rule, plus how far `--ring` must still move, and the ratio it then reaches. |
| No rule, --ring | How far `--ring` must move to pass with the translucent ring kept, and the ratio. |

How far is said in words, never as a value:

- `no change`;
- `barely moves` (lightness moves under 0.05);
- `visibly darker` or `visibly lighter`;
- `near-black` or `near-white`;
- `no lightness clears`.

Solving the value is `--fix`'s job. Show the suggestion as printed, and say plainly what each
column means for the user's design. Don't apply it yourself without the user's yes. Never edit
the pairs file to make it pass.

`--json` gives the same data as one object: `ok`, `themes[]` (each with `theme`, `checked`,
`holding`, `rows[]` and `failureLines[]`), `notes[]`, `uncovered[]` and `suggestions[]`. Each
row's `achievedText` is its Achieved cell; quote that, not `achieved`. Each row's `alpha` is the
opacity it was graded at. Each suggestion has `id`, `property`, `css`, `where`, `themes[]` and
`verify`. Each theme has `now`, `ruleAlone`, `withRule` and `keepHalo`, and each route has
`kind` (`unchanged`, `moves` or `none`) with `band` and `reaches`. With `--fix`, it adds
`changes[]`, `conflicts[]` and `file`, and each change's `tightestText` is its Tightest cell.

## Repairing: --fix

`check <file.css> <pairs.json> --fix [--out <path>]` writes a repaired copy beside the
stylesheet, `<file>.fixed.css`, and grades the copy again. It never changes the original. It
needs the paid `oklch-solver` skill's key; without one it exits 4 and writes nothing. When
values fail, do not pick new ones yourself. Offer what exists: `--fix` through the paid skill;
the user changes the values and you run `check` again; or a new palette solved from their brand
colour (`oklch-solver help solve`).

## A worked check

The user asks whether their shadcn project's colours pass. Output below is the CLI's, unedited.

### 1. The stylesheet

The colours are in `app/globals.css`, light on `:root` and dark on `.dark`, as shadcn writes
them. Shown here as a short file; a real one has more properties, and only the paired ones
matter.

```css example-check
@import "tailwindcss";

@custom-variant dark (&:is(.dark *));

:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
}

.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.269 0 0);
  --muted-foreground: oklch(0.708 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.556 0 0);
}
```

### 2. The pairs

`oklch-solver pairs app/globals.css` drafts eleven pairs into `app/pairs.json` and ignores
`--border`. Three are the focus ring as shadcn's components draw it: the halo `ring-ring/50`
paints at 50% (`alpha` 0.5), on the page and on cards, and the solid `border-ring` on cards. In this project muted text appears only on cards and in `bg-muted` tab lists, never
on the page itself, so the review removes "Muted text on page" and keeps the rest:

```json example-pairs
{
  "$schema": "https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.2.0/schema/pairs.schema.json",
  "themes": [
    { "name": "light", "selector": ":root" },
    { "name": "dark", "selector": ".dark" }
  ],
  "pairs": [
    { "label": "Body text", "foreground": "--foreground", "background": "--background", "kind": "text" },
    { "label": "Card text", "foreground": "--card-foreground", "background": "--card", "kind": "text" },
    { "label": "Primary button", "foreground": "--primary-foreground", "background": "--primary", "kind": "text" },
    { "label": "Muted text on card", "foreground": "--muted-foreground", "background": "--card", "kind": "text" },
    { "label": "Muted text on muted", "foreground": "--muted-foreground", "background": "--muted", "kind": "text" },
    { "label": "Form error", "foreground": "--destructive", "background": "--background", "kind": "text" },
    { "label": "Input border", "foreground": "--input", "background": "--background", "kind": "non-text" },
    { "label": "Focus ring as painted (ring-ring/50)", "foreground": "--ring", "background": "--background", "kind": "non-text", "alpha": 0.5 },
    { "label": "Focus ring as painted on card (ring-ring/50)", "foreground": "--ring", "background": "--card", "kind": "non-text", "alpha": 0.5 },
    { "label": "Focus ring on card (border-ring)", "foreground": "--ring", "background": "--card", "kind": "non-text" }
  ],
  "ignore": [
    { "property": "--border", "reason": "Card edges and dividers, which WCAG sets no ratio." }
  ]
}
```

### 3. Check

```sh
oklch-solver check app/globals.css app/pairs.json
```

Exit code 1. Standard output:

```text example-check
## light: 5 of 10 pairs hold

| Pair | Foreground | Background | Needs | Achieved |
| --- | --- | --- | --- | --- |
| Body text | --foreground oklch(0.145 0 0) | --background oklch(1 0 0) | 4.50:1 | 19.79:1 |
| Card text | --card-foreground oklch(0.145 0 0) | --card oklch(1 0 0) | 4.50:1 | 19.79:1 |
| Primary button | --primary-foreground oklch(0.985 0 0) | --primary oklch(0.205 0 0) | 4.50:1 | 17.15:1 |
| Muted text on card | --muted-foreground oklch(0.556 0 0) | --card oklch(1 0 0) | 4.50:1 | 4.73:1 |
| Muted text on muted | --muted-foreground oklch(0.556 0 0) | --muted oklch(0.97 0 0) | 4.50:1 | 4.33:1 |
| Form error | --destructive oklch(0.577 0.245 27.325) | --background oklch(1 0 0) | 4.50:1 | 4.76:1 |
| Input border | --input oklch(0.922 0 0) | --background oklch(1 0 0) | 3.00:1 | 1.25:1 |
| Focus ring as painted (ring-ring/50) | --ring oklch(0.708 0 0) at 50% | --background oklch(1 0 0) | 3.00:1 | 1.54:1 |
| Focus ring as painted on card (ring-ring/50) | --ring oklch(0.708 0 0) at 50% | --card oklch(1 0 0) | 3.00:1 | 1.54:1 |
| Focus ring on card (border-ring) | --ring oklch(0.708 0 0) | --card oklch(1 0 0) | 3.00:1 | 2.59:1 |

### Unmet

- Muted text on muted: 4.33:1, needs 4.50:1
- Input border: 1.25:1, needs 3.00:1
- Focus ring as painted (ring-ring/50): 1.54:1, needs 3.00:1
- Focus ring as painted on card (ring-ring/50): 1.54:1, needs 3.00:1
- Focus ring on card (border-ring): 2.59:1, needs 3.00:1

## dark: 7 of 10 pairs hold

| Pair | Foreground | Background | Needs | Achieved |
| --- | --- | --- | --- | --- |
| Body text | --foreground oklch(0.985 0 0) | --background oklch(0.145 0 0) | 4.50:1 | 18.95:1 |
| Card text | --card-foreground oklch(0.985 0 0) | --card oklch(0.205 0 0) | 4.50:1 | 17.15:1 |
| Primary button | --primary-foreground oklch(0.205 0 0) | --primary oklch(0.922 0 0) | 4.50:1 | 14.22:1 |
| Muted text on card | --muted-foreground oklch(0.708 0 0) | --card oklch(0.205 0 0) | 4.50:1 | 6.90:1 |
| Muted text on muted | --muted-foreground oklch(0.708 0 0) | --muted oklch(0.269 0 0) | 4.50:1 | 5.82:1 |
| Form error | --destructive oklch(0.704 0.191 22.216) | --background oklch(0.145 0 0) | 4.50:1 | 6.84:1 |
| Input border | --input oklch(1 0 0 / 15%) | --background oklch(0.145 0 0) | 3.00:1 | 1.47:1 |
| Focus ring as painted (ring-ring/50) | --ring oklch(0.556 0 0) at 50% | --background oklch(0.145 0 0) | 3.00:1 | 1.86:1 |
| Focus ring as painted on card (ring-ring/50) | --ring oklch(0.556 0 0) at 50% | --card oklch(0.205 0 0) | 3.00:1 | 1.87:1 |
| Focus ring on card (border-ring) | --ring oklch(0.556 0 0) | --card oklch(0.205 0 0) | 3.00:1 | 3.78:1 |

### Unmet

- Input border: 1.47:1, needs 3.00:1
- Focus ring as painted (ring-ring/50): 1.86:1, needs 3.00:1
- Focus ring as painted on card (ring-ring/50): 1.87:1, needs 3.00:1

## Suggestions

### focus-outline: draw --ring as a solid outline

A class paints --ring translucent, and the focus ring fails where it does. This rule draws --ring as a solid 2px outline, 2px from the control, and clears the translucent ring. Add it exactly as written, at the end of app/globals.css, outside any @layer:

~~~css
:is(
  button,
  a[href],
  [role="button"],
  [role="tab"],
  [role="checkbox"],
  [role="radio"],
  [role="switch"],
  [role="slider"],
  input,
  textarea,
  select,
  [role="combobox"]
):not([data-slot="input-group-control"]):focus-visible,
[data-slot="input-group"]:has([data-slot="input-group-control"]:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  --tw-ring-shadow: 0 0 #0000;
}
~~~

| Theme | Now | Rule alone | Rule, then --ring | No rule, --ring |
| --- | --- | --- | --- | --- |
| light | 1.54:1 | 2.59:1 | barely moves, 3.10:1 | near-black, 3.10:1 |
| dark | 1.86:1 | 3.78:1 | no change, 3.78:1 | visibly lighter, 3.10:1 |

Run check again: it finds the rule and grades the ring solid. A value still short is then a value change.

On focus, shadcn also draws the border of fields, input groups and bordered buttons in --ring (border-ring). With this rule, those controls show two lines: their border, then this outline 2px outside it. The gap keeps the outline off the control's own fill, where it can vanish: a solved palette's --ring is its --primary. To change the look, change the outline's width or style, or --ring itself, then run check again.

## Notes

- app/globals.css imports "tailwindcss", which check does not read; properties declared only there count as missing.
- --destructive in light is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.
- --destructive in dark is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.
- --input in dark is translucent (15%). Each pair grades it as painted on that pair's background.
```

### 4. Reply to the user

Paste the report as it is, then say what fails, in a sentence or two:

> Three things miss WCAG 2.2:
>
> - muted text on `bg-muted` in light, at 4.33:1 where text needs 4.5:1;
> - the input border in both themes, at 1.25:1 and 1.47:1 where a field's border needs 3:1
>   (the dark border is translucent, so it is graded as painted on the page);
> - the focus ring, as shadcn draws it at 50%, at 1.54:1 in light and 1.86:1 in dark, where it
>   needs 3:1. Even solid, the light ring is 2.59:1.
>
> The rest hold.

Then the focus suggestion, in plain words:

> A small CSS rule draws the focus ring as a solid outline instead of the faint halo. With it,
> dark passes as it is, and light needs the ring colour only a touch darker. Without it, the
> ring colour would have to go near-black in light to keep the halo.

Then the ways to repair, as in "Repairing: --fix" above, without picking new values yourself.
The user can add the rule themselves and run `check` again. Adding it with them, then solving
what is still short, is the paid skill's.
