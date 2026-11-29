---
name: oklch-solver-lite
description: Solves an accessible OKLCH colour palette from brand colours so every text, accent and border pair passes WCAG 2.2 contrast, writes it as CSS custom properties, and audits a tokens.css for contrast failures. Use when the user wants an accessible colour palette, WCAG-compliant or contrast-safe colour tokens, CSS design tokens from a brand colour, or to check that a tokens.css passes contrast.
---

# oklch-solver lite

Turns brand hues into a light theme of CSS colour tokens whose contrast is solved, not
guessed, then proves it with an audit. Never compute contrast, lightness or OKLCH values
yourself: the CLI does the maths and its report is the evidence. When you quote a ratio from
`--json`, floor it to two places, as the report does: 5.1696 is 5.16:1, never 5.17:1.

If the `oklch-solver` skill is also available in this session, load it and use it for the
whole task instead of this one. It does everything this skill does, plus dark themes, Tailwind
v4 and DTCG output, and fitting one colour.

Every command runs the pinned CLI through npx:

```sh
npx --yes --package @polykinesis/oklch-solver-cli@0.1.0 oklch-solver <command>
```

npx downloads `@polykinesis/oklch-solver-cli` from the npm registry on first use. The CLI
makes no network requests of its own and reads no environment variables. It needs
Node 22.13 or later. Below, `oklch-solver` means that full npx command.

## Workflow 1: solve a palette

1. **Ask for intent** if it is not already clear: the brand colour of each product (hex
   or `oklch()`), what each is called, and where tokens should live (default `tokens/`).
2. **Write the config** with `oklch-solver init`. It creates `oklch-solver.json` and
   never overwrites one that exists; if one exists, edit it instead.
3. **Read hue and chroma off each brand colour.** Quote hex, or the shell drops it:
   `oklch-solver fit '#2563eb' --against '#ffffff' --json`, then take `before.h` and
   `before.c`. Use them only as the product's `hue` and `chroma`. This reads the colour;
   its exit code only says whether the colour as given passes on white, so ignore it here,
   and ignore the `keyRequired` line.
4. **Edit the config**: one `products` entry per brand colour, `neutral.hue` set to the
   main brand hue for tinted greys, `semantics` kept unless the user asks otherwise. Keys
   are lowercase slugs. There is no lightness anywhere in it; the solver chooses
   lightness. Fields and ranges: "The config" below.
5. **Solve:** `oklch-solver solve oklch-solver.json --mode light --format css --out tokens`.
6. **Act on the exit code:**
   - `0`: every constraint holds and `tokens/tokens.css` was written.
   - `1`: a constraint is unmet and nothing was written. See Workflow 3.
   - `2`: the config or arguments are invalid. Each error gives a path, what was found,
     what was expected, and often a hint. Fix exactly that and re-run.
   - `3`: a bug in the CLI. Show the user the output; do not work around it.
   - `4`: a paid feature was asked for. This workflow never needs one, so the command is
     wrong: re-run exactly the command in step 5.
7. **Paste the report** from stdout into your reply or the PR, unchanged, then say in one
   or two sentences where the file is. How to read it: "Reading the report" below.

Tell the user to import `tokens/tokens.css` once at the root of their styles, and to edit
the config and re-run rather than editing the file.

## Workflow 2: audit a tokens.css

When the user asks whether their tokens pass, or after anyone edits `tokens.css` by hand:

```sh
oklch-solver audit tokens/tokens.css oklch-solver.json
```

The audit checks a `tokens.css` that `solve` wrote, against the config that produced it.
It re-reads every value from the file and grades every constraint. Exit `0` passes, `1`
lists what fails under `### Unmet`. A value that is not `oklch(L C H)`, such as a hex, is
reported as unreadable, and a token the config needs but the file lacks as missing. An
unreadable value is not a failing colour; say which it is. To repair, re-run Workflow 1's
solve; do not hand-tune values. If the edit was made to keep the exact brand colour, see "The
exact brand colour" below.

It does not grade a palette the solver did not write. If there is no `oklch-solver.json`,
or the file uses its own token names, do not present missing or unreadable tokens as
contrast failures. Say the audit covers solver-written tokens only, and offer Workflow 1
to solve a palette from their brand colours.

## Workflow 3: a solve that does not pass

Read `### Clamped` and `### Unmet` in the report. A clamped token could not reach its
target at any lightness. Lower that entry's `chroma` a little, or move its `hue`, then
solve again. Change one entry at a time and say what you changed and why.

## The exact brand colour

The solver sets every lightness, so `accent-<key>` is the colour nearest the brand's hue and
chroma that meets its target, not the brand colour itself, though often only a little lighter
or darker. The CLI cannot pin a lightness.

If the user needs the exact colour, say so plainly. To show whether it passes on a background,
`oklch-solver fit '<colour>' --against '<background>' --json` gives its ratio as
`before.ratio`; quote it floored, and ignore the exit code and the `keyRequired` line. For a
logo or other brand mark, suggest a token of their own outside `tokens.css`, such as
`--brand: #2563eb`, kept off text and controls. Do not offer to put the exact colour in
`--accent-<key>`: not by editing `tokens.css`, not by overriding it in another stylesheet, and
not by a script that re-applies it after each solve. Each ships a colour the audit never
reads, while the audit still passes, so nothing flags it. If the user wants it anyway, say
plainly that the audit no longer covers that accent.

## Not in this skill

Dark themes derived from the light one, making one given colour pass against a given
background, and Tailwind v4 or DTCG output are workflows of the paid `oklch-solver` skill
on Agensi. Without the key that skill carries, the CLI refuses a dark theme and those formats
with exit 4, and `fit` only reads a colour and its ratio, never a fitted value. So do not try
them here: say they are in the paid skill.

## The config

`init` writes `oklch-solver.json`. It is checked against a schema before anything is solved,
and holds hue and chroma only.

| Field | Range | Meaning |
| --- | --- | --- |
| `neutral.hue` | 0 to 360 | Hue of the greys: surfaces, text, borders. The main brand hue gives a tint. |
| `neutral.chroma` | 0 to 0.4 | How tinted the greys are. 0.012 is faint; 0 is pure grey. |
| `neutral.depth` | 0 to 1 | Dark-theme page lightness. Unused by a light solve; leave it at 0.18. |
| `products[].key` | slug | Names the tokens `accent-<key>`, `-hover`, `-muted`, `-on-muted`. |
| `products[].name` | not empty | Shown in audit failure lines. |
| `products[].hue`, `.chroma` | 0 to 360, 0 to 0.4 | The brand hue and chroma. Chroma is fitted down to sRGB where needed. |
| `semantics[].key` | slug | Names the tokens `<key>-fg` and `<key>-bg`. |
| `semantics[].label` | not empty | Shown in audit failure lines. |
| `semantics[].hue`, `.chroma` | 0 to 360, 0 to 0.4 | Hue and chroma of the role, e.g. 152 green for success. |

A slug is lowercase letters and digits with single hyphens: `app`, `docs-site`. No other keys
are allowed; a misspelt key is an error. Two entries may not emit the same token name: products
`app` and `app-hover` collide on `accent-app-hover`.

Units: chroma is real OKLCH chroma, about 0 to 0.37 in sRGB, not thousandths or percent. Hue
is degrees, not a colour. Depth is 0 to 1, not percent. Each error names a path into the file,
what it got and what it expected, often with a hint.

The tokens written are `surface-0` to `surface-2`, `text-primary`, `text-secondary`,
`text-muted`, `border`, `border-strong`, `on-accent`, four per product and two per semantic.

`surface-1` and `surface-2` are both white, by design, so a raised layer needs a border or
shadow. `accent-<key>-on-muted` often equals `-hover`: its solve starts at the hover lightness
and keeps it when that already passes. Neither is a bug.

## Reading the report

`solve` and `audit` print the same report: a heading per theme such as
`## light: 34 of 34 constraints hold across 21 tokens`, a table, and lists of anything that
did not pass. Every number is re-derived from the emitted `oklch()` strings.

The table has one row per foreground token, for the pair it holds with the least margin.

| Column | Meaning |
| --- | --- |
| Token | The foreground token. |
| Tightest against | The background it is closest to failing on. It is checked against all of them. |
| Needs | The WCAG 2.2 threshold: 4.5 for text (1.4.3), 3.0 for `border-strong` (1.4.11). |
| Achieved | The ratio as emitted, floored to two places so it never reads as a pass it is not. |
| Solve | `target N:1`: solved to N, with headroom above Needs. `fixed`: held at a designed value, such as white `on-accent`. `clamped at L x`: see Workflow 3. Absent from `audit`. |

The `text-primary` and `text-secondary` targets of 12 and 7 separate the text levels by eye;
they are not accessibility numbers. `border` is decorative, has no constraint and no row.

`### Clamped` lists tokens that no lightness could bring to target. `### Unmet` lists every
failing pair, one line each: a ratio and what it needs, `cannot read <token> value <value>`
for a value that is not `oklch(L C H)`, or `no token named <token>` for a missing one.

`--json` gives the same data as one object: `ok`, then `modes[]` with `mode`, `checked`,
`unmet`, `rows[]`, `failures[]` and `failureLines[]`; `solve` adds `files[]`. Invalid input
prints `{ "ok": false, "errors": [...] }` and exits 2.
