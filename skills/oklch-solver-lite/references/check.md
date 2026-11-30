# Checking a palette the solver did not write

`oklch-solver check <file.css> <pairs.json>` grades the colour pairs you declare in a
stylesheet you did not solve: a shadcn or Tailwind theme, a hand-made `tokens.css`. It uses
the same contrast maths as `audit`. A worked example is in `example-check.md`.

## The pairs file

JSON, checked against a schema before anything is read. The schema for editors is at
`https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/pairs.schema.json`.

| Field | Meaning |
| --- | --- |
| `$schema` | Optional editor schema pointer. Ignored by `check`. |
| `themes[].name` | What the report calls the theme: `light`, `dark`. Unique. |
| `themes[].selector` | The rule that declares the theme's colours: `:root`, `.dark`, `[data-theme="dark"]`, or `@theme` for Tailwind v4's block. |
| `themes[].media` | Optional. The `@media` condition around that rule: `(prefers-color-scheme: dark)`. Spacing and case do not matter; the words do. |
| `pairs[].label` | What the report calls the pair: `Muted text on card`. |
| `pairs[].foreground` | The custom property painted on top, with its `--`: `--muted-foreground`. |
| `pairs[].background` | The custom property it sits on: `--card`. |
| `pairs[].kind` | `text` (4.5:1, WCAG 1.4.3), `large-text` (3:1: 24px, or 18.66px bold), or `non-text` (3:1, WCAG 1.4.11: input borders, focus rings, icons that carry meaning). |
| `ignore[].property` | Optional. A colour property deliberately not graded: `--border`. |
| `ignore[].reason` | Why, in a few words: `Card edges and dividers, which WCAG sets no ratio.` |

Every pair is graded in every theme. At least one theme and one pair; a pair may not repeat.
A property is paired or ignored, never both, and ignored once. Names are property names, not
`var(--x)`.

`oklch-solver pairs <file.css>` writes a first draft of this file beside the stylesheet: the
themes it finds, a pair for each foreground the stylesheet's names put on a background, and
the decorative borders under `ignore`. It never overwrites a pairs file.

## Finding the themes

| Setup | Light | Dark |
| --- | --- | --- |
| shadcn | `:root` | `.dark` |
| `data-theme` attribute | `:root` | `[data-theme="dark"]` |
| System preference only | `:root` | `:root` with `media` `(prefers-color-scheme: dark)` |
| Tailwind v4, colours only in `@theme` | `@theme` | none |

A theme selector matches a rule whose selector list contains it, so `:root, .light` counts
as `:root`. Every theme after the first also sees the first theme's declarations, as the
browser applies `:root` and `.dark` together when the class is on `<html>`, where shadcn and
next-themes put it. Where both declare a property, the one the browser's cascade applies wins:
`!important` first, then outside `@layer` over inside, then the more specific selector, then
the later in the file. So a `:root` override written after `.dark` changes dark too, and
`check` grades it so. If the project puts the dark class on `<body>` instead, say that `check`
assumes `<html>`.

## Choosing the pairs

Pair what is painted together, found in the components, not every foreground with every
background. Search the markup for the utilities or properties: shadcn's `text-muted-foreground`
inside a `bg-muted` tab list is a pair; `--muted-foreground` and `--primary` never meet, so
they are not.

`pairs` drafts the start: shadcn/ui's pairs wherever the stylesheet declares both colours (the
input border and the focus ring as `non-text`), every `--x-foreground` on its `--x`, and
`--border` and `--sidebar-border` under `ignore`. It prints why each is there and every colour
property it could not classify. From the components, then:

- **Remove** a drafted pair the project never paints together.
- **Pair** each listed property where it is painted on a background, with its kind: chart
  colours that carry meaning on the page are `non-text` on `--background`.
- **Ignore**, with the reason, a listed property nothing paints on a background, or one that
  is decorative.

Leave out, and say why if the user asks:

- **Decorative borders and dividers** (`--border` on cards and tables), under `ignore`. WCAG
  sets them no ratio. An input's border is different: it is how the field is found, so it is
  `non-text`.
- **A colour written into a component**, such as shadcn's `text-white` on its destructive
  button. A pair names two custom properties; a literal has none to name.
- **Two properties that never touch.** Pairing them reports failures nobody sees.

`check` names every colour property the stylesheet declares that no pair grades and `ignore`
does not list, so a pair left out is seen rather than passing in silence. A palette step that
a graded property reads through `var()`, such as `--gray-50` behind a paired `--color-bg`, is
not named: it reaches the page through that property. A step that only an ignored or ungraded
property reads is named, since nothing checks it. Shadows and gradients are not colour
properties, even when they hold a colour.

## What check reads

- Hex, `oklch()`, `rgb()` and `hsl()`, through `var()` chains and their fallbacks. `rgb()` and
  `hsl()` channels outside their range are clamped, as the browser clamps them.
- A **translucent foreground**, such as shadcn's dark `--input: oklch(1 0 0 / 15%)`, is graded
  as painted on that pair's background, as the browser composites it.
- A **translucent background** fails its row: what shows through it is not in the pair. Pair
  the colour beneath it instead.
- An `oklch()` outside sRGB is graded as written, with a note.
- **Not read**, each failing its row with the reason: named colours, `light-dark()`,
  `color-mix()`, `calc()`, an alpha of `none`, and bare channel lists such as `222 84% 5%`,
  which Tailwind 3 and older shadcn themes store for `hsl(var(--x))` to wrap.
- A theme's selector inside a `@media` that no theme names, such as `@media screen`, is not
  read, and is noted. Give a theme that `media` if those colours apply.
- One file. `@import` is not followed; properties declared only in an imported file count as
  missing. `@import "tailwindcss"` in every Tailwind project gets that note, and is harmless
  when the colours are in this file.
- An opacity modifier at the use site, such as Tailwind's `ring-ring/50` or `bg-primary/90`,
  is in the markup, not the stylesheet. `check` grades the property as declared; say so when a
  pair depends on one.

## Reading the report

A section per theme:

```
## light: 5 of 7 pairs hold
```

Then a table, one row per pair:

| Column | Meaning |
| --- | --- |
| Pair | The label from the pairs file. |
| Foreground, Background | The property and the colour it resolved to in this theme, or why it did not: `(not declared)`, `(var(--x) not declared)`, `(refers to itself)`. |
| Needs | 4.50:1 for `text`, 3.00:1 for `large-text` and `non-text`. |
| Achieved | The ratio, floored to two places so it never reads as a pass it is not, or `unreadable`. |

`### Unmet` lists every row that does not hold, one line each: a ratio and what it needs, or
why a side could not be graded (`cannot read --x value …: <reason>`, `--x is not declared for
dark`). An unreadable value is not a failing colour; say which each line is. `## Notes` lists
what the reader should know about how rows were graded: imports not followed, colours outside
sRGB, translucent foregrounds, rules under a `@media` no theme names, and the colour
properties no pair grades (`No pair grades --chart-1..5, --ring.`). Classify those and run it
again; they do not change the exit code.

Exit 0 when every pair holds, 1 when any does not, 2 when the stylesheet or pairs file cannot be
used (each error names a path, what it found and what it expected), 3 for a bug in the CLI.

`--json` gives the same data as one object: `ok`, `themes[]` (each with `theme`, `checked`,
`holding`, `rows[]` and `failureLines[]`), `notes[]` and `uncovered[]`. Each row's
`achievedText` is its Achieved cell; quote that, not `achieved`.
