---
name: oklch-solver-lite
description: Solves an accessible OKLCH colour palette from brand colours so every text, accent and border pair passes WCAG 2.2 contrast, writes it as CSS custom properties, and grades the colour pairs of any existing stylesheet, such as a shadcn or Tailwind theme, for contrast failures. Use when the user wants an accessible colour palette, WCAG-compliant or contrast-safe colour tokens, CSS design tokens from a brand colour, or to check whether the colours in their CSS, globals.css or tokens.css pass contrast.
---

# oklch-solver lite

Turns brand colours into a light theme of CSS colour tokens whose contrast is solved, not
guessed, then proves it with an audit, and grades a palette the project already has. Never
compute contrast, lightness or OKLCH values yourself: the CLI does the maths and its report is
the evidence. When you quote a ratio from `--json`, floor it to two places, as the report
does: 5.1696 is 5.16:1, never 5.17:1.

If the `oklch-solver` skill is also available in this session, load it and use it for the
whole task instead of this one. It does everything this skill does, plus dark themes, Tailwind
v4 and DTCG output, fitting one colour, and repairing an existing palette.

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
3. **Read each brand colour.** Quote hex, or the shell drops it:
   `oklch-solver fit '#2563eb' --against '#ffffff' --json`, then take `before.h`,
   `before.c` and `before.l` as the product's `hue`, `chroma` and `lightness`. This reads
   the colour; its exit code only says whether the colour as given passes on white, so
   ignore it here, and ignore the `keyRequired` line.
4. **Edit the config**: one `products` entry per brand colour, `neutral.hue` set to the
   main brand hue for tinted greys, `semantics` kept unless the user asks otherwise. Keys
   are lowercase slugs. `lightness` keeps the brand colour where it passes ("The brand
   colour" below); leave it out only if the user wants the solver to choose. Every other
   lightness is the solver's. Fields and ranges: "The config" below.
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
solve; do not hand-tune values. If the edit was made to keep the brand colour, see "The brand
colour" below.

It does not grade a palette the solver did not write. If there is no `oklch-solver.json`,
or the file uses its own token names, use Workflow 4 instead, and never present the audit's
missing or unreadable tokens as contrast failures.

## Workflow 3: a solve that does not pass

Read `### Clamped` and `### Unmet` in the report. A clamped token could not reach its
target at any lightness. Lower that entry's `chroma` a little, or move its `hue`, then
solve again. Change one entry at a time and say what you changed and why.

## Workflow 4: check a palette the solver did not write

When the project already has colours of its own, such as a shadcn or Tailwind theme in
`globals.css` or a hand-made `tokens.css`, and the user asks whether they pass, or a tool
such as Lighthouse reported contrast failures:

1. **Find the stylesheet** that declares the colour custom properties, often
   `app/globals.css`, `src/index.css` or `tokens.css`. `check` reads one file and does not
   follow `@import`.
2. **Find the themes**: the rule that declares each theme's colours. shadcn uses `:root` and
   `.dark`; others use `[data-theme="dark"]` or `:root` inside
   `@media (prefers-color-scheme: dark)`.
3. **Write `pairs.json`** beside the stylesheet: the themes, then each foreground on each
   background it is painted on, found in the components rather than by pairing everything.
   Each pair is `text` (4.5:1), `large-text` (3:1) or `non-text` (3:1, for input borders and
   focus rings). Leave out decorative borders and dividers. Format, a starting list for
   shadcn and what to leave out: `references/check.md`.
4. **Run** `oklch-solver check app/globals.css pairs.json`.
5. **Act on the exit code**: `0` every pair holds; `1` a pair fails or a side could not be
   read; `2` the stylesheet or pairs file cannot be used, so fix exactly what each error
   names and re-run; `3` a bug in the CLI.
6. **Paste the report** unchanged, then say in a sentence or two what fails. An unreadable
   side is not a failing colour; give the reason the report gives.

To repair, do not pick new values yourself. Offer what exists: `check --fix` in the paid
`oklch-solver` skill writes repaired values to a copy beside the stylesheet and grades it
again; the user can change values and you run `check` again; or Workflow 1 solves a new
palette from their brand colour. A worked check: `references/example-check.md`.

## The brand colour

With `lightness` from `fit`'s `before.l`, `accent-<key>` is the brand colour as `fit` reads it
whenever it reads 4.5:1 on every surface and under `on-accent` text. The report's Solve column
says `kept as given`. Say "kept", not "exact": `oklch()` to four decimals can differ from the
hex by one in a channel. When it falls short, it is solved from that lightness to the usual
4.6:1 target and moves only as far as it must; the row says `target 4.6:1`. Tell the user,
quoting `before.css` from `fit` and the `--accent-<key>` value in `tokens.css`.

If the user needs the colour as given even so, say plainly that it fails where it is used for
text or controls. To show its ratio on a background, `oklch-solver fit '<colour>' --against
'<background>' --json` gives `before.ratio`; quote it floored, and ignore the exit code and the
`keyRequired` line. For a logo or other brand mark, suggest a token of their own outside
`tokens.css`, such as `--brand: #2563eb`, kept off text and controls. Do not offer to put it in
`--accent-<key>`: not by editing `tokens.css`, not by overriding it in another stylesheet, and
not by a script that re-applies it after each solve. Each ships a colour the audit never reads,
while the audit still passes, so nothing flags it. If the user wants it anyway, say plainly
that the audit no longer covers that accent.

## Not in this skill

Dark themes derived from the light one, making one given colour pass against a given
background, Tailwind v4 or DTCG output, and repairing an existing palette with
`check --fix` are workflows of the paid `oklch-solver` skill on Agensi. Without the key that
skill carries, the CLI refuses a dark theme, those formats and `--fix` with exit 4, and `fit`
only reads a colour and its ratio, never a fitted value. So do not try them here: say they are
in the paid skill.

## The config

`init` writes `oklch-solver.json`. It is checked against a schema before anything is solved,
and holds hues and chromas, plus each product's own lightness if given.

| Field | Range | Meaning |
| --- | --- | --- |
| `neutral.hue` | 0 to 360 | Hue of the greys: surfaces, text, borders. The main brand hue gives a tint. |
| `neutral.chroma` | 0 to 0.4 | How tinted the greys are. 0.012 is faint; 0 is pure grey. |
| `neutral.depth` | 0 to 1 | Dark-theme page lightness. Unused by a light solve; leave it at 0.18. |
| `products[].key` | slug | Names the tokens `accent-<key>`, `-hover`, `-muted`, `-on-muted`. |
| `products[].name` | not empty | Shown in audit failure lines. |
| `products[].hue`, `.chroma` | 0 to 360, 0 to 0.4 | The brand hue and chroma. Chroma is fitted down to sRGB where needed. |
| `products[].lightness` | 0 to 1, optional | The brand colour's lightness, `fit`'s `before.l`. Kept where it passes, else solved from here. |
| `semantics[].key` | slug | Names the tokens `<key>-fg` and `<key>-bg`. |
| `semantics[].label` | not empty | Shown in audit failure lines. |
| `semantics[].hue`, `.chroma` | 0 to 360, 0 to 0.4 | Hue and chroma of the role, e.g. 152 green for success. |

A slug is lowercase letters and digits with single hyphens: `app`, `docs-site`. No other keys
are allowed; a misspelt key is an error. Two entries may not emit the same token name: products
`app` and `app-hover` collide on `accent-app-hover`.

Units: chroma is real OKLCH chroma, about 0 to 0.37 in sRGB, not thousandths or percent. Hue
is degrees, not a colour. Depth and lightness are 0 to 1, not percent. Each error names a path into the file,
what it got and what it expected, often with a hint.

The tokens written are `surface-0` to `surface-2`, `text-primary`, `text-secondary`,
`text-muted`, `border`, `border-strong`, `on-accent`, four per product and two per semantic.

`surface-1` and `surface-2` are both white, by design, so a raised layer needs a border or
shadow. `accent-<key>-on-muted` often equals `-hover`: its solve starts at the hover lightness
and keeps it when that already passes. Neither is a bug.

## Reading the report

`check` prints its own report, described in `references/check.md`. `solve` and `audit` print
the same report: a heading per theme such as
`## light: 34 of 34 constraints hold across 21 tokens`, a table, and lists of anything that
did not pass. Every number is re-derived from the emitted `oklch()` strings.

The table has one row per foreground token, for the pair it holds with the least margin.

| Column | Meaning |
| --- | --- |
| Token | The foreground token. |
| Tightest against | The background it is closest to failing on. It is checked against all of them. |
| Needs | The WCAG 2.2 threshold: 4.5 for text (1.4.3), 3.0 for `border-strong` (1.4.11). |
| Achieved | The ratio as emitted, floored to two places so it never reads as a pass it is not. |
| Solve | `target N:1`: solved to N, with headroom above Needs. `kept as given`: the brand colour, which passes as it is. `fixed`: held at a designed value, such as white `on-accent`. `clamped at L x`: see Workflow 3. Absent from `audit`. |

The `text-primary` and `text-secondary` targets of 12 and 7 separate the text levels by eye;
they are not accessibility numbers. `border` is decorative, has no constraint and no row.

`### Clamped` lists tokens that no lightness could bring to target. `### Unmet` lists every
failing pair, one line each: a ratio and what it needs, `cannot read <token> value <value>`
for a value that is not `oklch(L C H)`, or `no token named <token>` for a missing one.

`--json` gives the same data as one object: `ok`, then `modes[]` with `mode`, `checked`,
`unmet`, `rows[]`, `failures[]` and `failureLines[]`; `solve` adds `files[]`. Invalid input
prints `{ "ok": false, "errors": [...] }` and exits 2.
