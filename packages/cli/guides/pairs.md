# oklch-solver pairs: the pairs file check grades

`oklch-solver pairs <file.css> [--out <path>]` drafts the pairs file that `check` grades, from
the stylesheet's own names, and writes it beside the stylesheet as `pairs.json`, or to `--out`.
Below, `oklch-solver` stands for the full command your skill runs it with.

It is free, and never overwrites a pairs file: if one exists it exits 2, so review that one and
run `check`. `check` grades only what the pairs file declares, so this file decides what is
checked. A pair left out is named by `check`, but never graded.

## What it drafts

- The themes it finds in the stylesheet (see "Finding the themes" below).
- shadcn/ui's pairs wherever the stylesheet declares both colours, with the input border and the
  focus ring as `non-text`. The focus ring is drafted as shadcn's components draw it. The halo
  `ring-ring/50` paints at 50%, so it gets `alpha` 0.5, on `--background` and on `--card`. The
  solid `border-ring` gets a pair on `--card`.
- Every `--x-foreground` on its `--x`.
- `--border` and `--sidebar-border` under `ignore`: decorative, so WCAG sets them no ratio.

It prints each pair with why it is there, then every colour property it could not classify, then
the `check` command to run next.

## Then, from the components

Pair what is painted together, found in the components, not every foreground with every
background. Search the markup for the utilities or properties: shadcn's `text-muted-foreground`
inside a `bg-muted` tab list is a pair; `--muted-foreground` and `--primary` never meet, so they
are not. For each property `pairs` lists, search for it (`grep -rn "chart-1" app components src`),
then:

- **Remove** a drafted pair the project never paints together.
- **Pair** each listed property where it is painted on a background, with its kind: `text`
  (4.5:1), `large-text` (3:1) or `non-text` (3:1). Chart colours that carry meaning on the page
  are `non-text` on `--background`.
- **Ignore**, with the reason, a listed property nothing paints on a background, or one that is
  decorative.

Leave out, and say why if the user asks:

- **Decorative borders and dividers** (`--border` on cards and tables), under `ignore`. WCAG
  sets them no ratio. An input's border is different: it is how the field is found, so it is
  `non-text`.
- **A colour written into a component**, such as shadcn's `text-white` on its destructive
  button. A pair names two custom properties; a literal has none to name.
- **Two properties that never touch.** Pairing them reports failures nobody sees.

`check` names every colour property the stylesheet declares that no pair grades and `ignore`
does not list, so a pair left out is seen rather than passing in silence. A palette step that a
graded property reads through `var()`, such as `--gray-50` behind a paired `--color-bg`, is not
named: it reaches the page through that property. A step that only an ignored or ungraded
property reads is named, since nothing checks it. Shadows and gradients are not colour
properties, even when they hold a colour.

## The format

JSON, checked against a schema before anything is read. The schema for editors is at
`https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.2.0/schema/pairs.schema.json`.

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
| `pairs[].alpha` | Optional, above 0 and at most 1: the opacity of the class that paints the foreground, `0.5` for `ring-ring/50`. The pair is graded as painted over its background at that opacity, times any alpha the colour has. Leave it out for a solid colour. A fraction, not a percentage: `/50` is `0.5`. |
| `ignore[].property` | Optional. A colour property deliberately not graded: `--border`. |
| `ignore[].reason` | Why, in a few words: `Card edges and dividers, which WCAG sets no ratio.` |

Every pair is graded in every theme. At least one theme and one pair; a pair may not repeat at
the same `alpha`, so a solid pair and a painted one on the same two properties can both be
declared. Never set or change `alpha` to make a pair pass: it states what the components paint.
Only a rule in the stylesheet that draws the colour solid changes how it is graded
(`oklch-solver help check`). A property is paired or ignored, never both, and ignored once.
Names are property names, not `var(--x)`. A worked pairs file: `oklch-solver help check`.

## Finding the themes

| Setup | Light | Dark |
| --- | --- | --- |
| shadcn | `:root` | `.dark` |
| `data-theme` attribute | `:root` | `[data-theme="dark"]` |
| System preference only | `:root` | `:root` with `media` `(prefers-color-scheme: dark)` |
| Tailwind v4, colours only in `@theme` | `@theme` | none |

A theme selector matches a rule whose selector list contains it, so `:root, .light` counts as
`:root`. Every theme after the first also sees the first theme's declarations, as the browser
applies `:root` and `.dark` together when the class is on `<html>`, where shadcn and next-themes
put it. Where both declare a property, the one the browser's cascade applies wins: `!important`
first, then outside `@layer` over inside, then the more specific selector, then the later in the
file. So a `:root` override written after `.dark` changes dark too, and `check` grades it so. If
the project puts the dark class on `<body>` instead, say that `check` assumes `<html>`.
