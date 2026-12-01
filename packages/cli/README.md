# @polykinesis/oklch-solver-cli

The `oklch-solver` command. Reads a config of hues and chromas, solves the lightness of every
token so each text, accent and border pair passes WCAG 2.2 AA, writes the tokens as CSS custom
properties (plus Tailwind v4 bindings and DTCG if asked), audits what it wrote, and prints a
report. Also audits an existing `tokens.css`, grades any stylesheet against pairs you declare
and repairs it into a checked copy, and fits one colour against one background.

Built for agents and CI: no prompts, no colour codes, `--json` on every command, and exit codes
that mean one thing each. The [lite skill](https://github.com/Polykinesis/oklch-solver#readme)
is a `SKILL.md` that tells an agent when and how to run it. The maths is
[`@polykinesis/oklch-solver`](https://github.com/Polykinesis/oklch-solver/tree/main/packages/solver#readme).

Node 22.13 or later. Makes no network requests and reads no environment variables.

The light theme, CSS output, `audit`, `check` and reading a colour with `fit` are free. Dark
themes, Tailwind and DTCG output, `check --fix` and moving a colour with `fit` need `--key`,
which the paid `oklch-solver` skill supplies. See [The key](#the-key).

```sh
npm install --save-dev @polykinesis/oklch-solver-cli
npx oklch-solver --help

# or without installing, pinned (what the skill does)
npx --yes --package @polykinesis/oklch-solver-cli@0.1.0 oklch-solver --help
```

Quote hex colours: `'#2563eb'`. Unquoted, the shell reads `#` as the start of a comment.

## Commands

```text
oklch-solver init [path] [--brand key=colour ...] [--detect]
                                           Write a starter config. Never overwrites.
oklch-solver solve <config> [options]      Solve, audit, report, write files.
oklch-solver audit <tokens.css> <config> [--stylesheet <file.css>]
                                           Re-check a tokens.css already on disk.
oklch-solver pairs <file.css> [--out <path>]
                                           Draft the pairs file check grades. Never
                                           overwrites.
oklch-solver check <file.css> <pairs.json> [--fix [--out <path>]]
                                           Grade any stylesheet's declared pairs; --fix
                                           writes a repaired copy.
oklch-solver fit <colour> --against <colour> [--ratio n] [--mode light|dark]
                                           Move one colour's lightness until it clears a ratio.
oklch-solver help [command]                A command's full page. With no command, the list.
--key <key>                                Any command: unlocks the paid features.
--json                                     Any command: one JSON object on stdout.
--help                                     The overview; after a command, its full page.
--version
```

```text
   init                solve                                      audit
   ────                ─────                                      ─────
   oklch-solver.json   config ──► build tokens ──► audit ──► report   tokens.css + config
   (hue, chroma,                       │              │                      │
    no lightness)                      │         all hold?                   ▼
                                       │          │     │              parse :root and
                                       │         yes    no             the darkSelector
                                       ▼          │     │                    │
                                 tokens.css ◄─────┘     └─► exit 1,          ▼
                                 tokens.tailwind.css        nothing     audit ──► report
                                 light/dark.tokens.json     written     exit 0 or 1
```

### `init [path]`

Writes the default config (three placeholder products, four semantic roles) with a `$schema`
pointer, to `oklch-solver.json` or the path given. Exit 2 if the file exists; it never
overwrites. The config is the one file in this flow a person edits by hand.

- `--brand key=colour`, repeatable: one product per brand colour instead of the
  placeholders, its hue, chroma and lightness read exactly as `fit` reads `before`, named
  after the key in title case. The first brand's hue tints the greys; a grey brand has no
  hue, so the greys keep the default. A bad key, a duplicate or an unreadable colour is exit
  2, naming `--brand[i]`.
- `--detect`: reads `package.json`, `components.json` and the stylesheet `components.json`
  names (or, if it names none or one that does not exist, the first of `app/globals.css`,
  `src/index.css`, `src/app/globals.css`), and nothing else. It reads them from the nearest
  directory holding `package.json`, from the config's directory up to the one you run it in
  and never above, so `init apps/web/oklch-solver.json --detect` reads `apps/web`. shadcn/ui
  on Tailwind 4 sets `tailwind` to shadcn's names; on Tailwind 3, or with no Tailwind version
  found, `tailwind` stays unset and the command it prints writes CSS only. Dark mode by class
  sets `darkSelector` to `.dark`. A file it cannot read is a note, not an error.

It prints what it read and the one command to run next: the paid `solve` when a valid `--key`
is given, with the key shown as `<key>`, never printed.

```sh
oklch-solver init --brand 'app=#2563eb' --detect
```

### `solve <config> [--mode] [--format] [--out <dir>] [--json]`

| Option | Values | Default |
| --- | --- | --- |
| `--mode` | `light`, `dark`, `both`. `dark` and `both` need `--key` | `light` |
| `--format` | `css`, `tailwind`, `dtcg`; repeatable, or comma-separated. `tailwind` and `dtcg` need `--key` | `css` |
| `--out <dir>` | directory to write into, created if missing | none: report only |

Builds each theme, audits it from the emitted strings, prints the report. Files are written
only if every constraint in every requested theme holds; a failing solve prints the report,
writes nothing and exits 1. Without `--out` it is a dry run.

What each format writes into `--out`:

| Format | File | Contents |
| --- | --- | --- |
| `css` | `tokens.css` | Light theme on `:root`, dark on the config's `darkSelector`, each with `color-scheme`. Every colour value lives here. |
| `tailwind` | `tokens.tailwind.css` | Tailwind v4 bindings in `@theme inline`, short names or shadcn/ui's (see [Tailwind names](#tailwind-names)). Holds no colours; `tokens.css` is written as well because the bindings need it. |
| `dtcg` | `light.tokens.json`, `dark.tokens.json` | One [DTCG](https://www.designtokens.org/tr/2025.10/) file per theme: `$type: "color"`, `$value: { colorSpace: "oklch", components: [L, C, H] }`. |

`--mode light` writes only the `:root` block, `--mode dark` only the dark block. The dark block
goes on `darkSelector`: `[data-theme="dark"]` by default (set `data-theme="dark"` on `<html>` to
switch) or `.dark` (add `class="dark"`, as shadcn/ui and Tailwind's class strategy do). The
config names it, so `audit` needs no mode flag.

```sh
oklch-solver solve oklch-solver.json --out tokens
oklch-solver solve oklch-solver.json --mode both --format css,tailwind,dtcg --out tokens --key <key>
```

```css
/* tokens/tokens.css, excerpt */
:root {
  color-scheme: light;
  --surface-0: oklch(0.978 0.004 265);
  --text-primary: oklch(0.3179 0.012 265);
  --accent-north: oklch(0.5492 0.15 254);
  --on-accent: oklch(1 0 0);
}

[data-theme="dark"] {
  color-scheme: dark;
  --surface-0: oklch(0.18 0.009 265);
}
```

Use them as `var(--accent-north)`; with the Tailwind file imported too, as `bg-accent-north`.

#### Tailwind names

`tailwind.names` in the config picks the utility names. Both bind to `tokens.css` with `var()`,
so every utility switches with the dark selector and needs no `dark:` variant.

- **`short`** (default): `text-fg`, `text-fg-secondary`, `text-fg-muted`, `bg-surface-0` to
  `bg-surface-2`, `border-line`, `border-line-strong`, `text-on-accent`, `bg-accent-<key>` with
  `-hover`, `-muted` and `-on-muted`, `text-<semantic>` and `bg-<semantic>-subtle`.
- **`shadcn`**: shadcn/ui's variables (`--background`, `--primary`, `--muted-foreground` and the
  rest), declared per theme as aliases of the solved tokens and bound in `@theme inline`, so
  shadcn's components read graded values unchanged. `tailwind.primary` names the product that
  becomes `primary` (the first by default) and `tailwind.destructive` the semantic that becomes
  `destructive` (`danger` by default). Other products are `bg-brand-<key>`. The file's header
  says what to delete from shadcn's `globals.css`, whose own colours would otherwise override
  these. Set `darkSelector` to `.dark` with it.

### `audit <tokens.css> <config>`

Reads the `--name: value;` declarations back out of the `:root` block and the block on the
config's `darkSelector`, grades every constraint the config implies, and prints the same report as `solve`
without the Solve column (a file carries no record of how it was made). Exit 0 if every
constraint holds, 1 otherwise. A value that is not `oklch(L C H)`, such as a hex someone
pasted in, is reported as unreadable, not skipped; a token the config needs and the file lacks
is reported as missing. A block under any other selector that declares custom properties,
`html:root` or `:root, [data-theme="light"]` say, is exit 2, not skipped: it would hide a whole
theme from the audit. That includes the other dark selector, with a hint naming the config
line to change. Blocks with no custom properties are ignored.

`audit` is strict on purpose: it proves a solver-written file is untouched. To grade a
stylesheet the solver did not write, use `check`.

```sh
oklch-solver audit tokens/tokens.css oklch-solver.json
```

`--stylesheet <file.css>` also checks the project's own stylesheet is wired to the solved
files: it imports `tokens.css` after Tailwind, and `tokens.tailwind.css` after that when the
config uses shadcn's names or the stylesheet imports it, and it declares none of their custom
properties. A colour left in, such as shadcn's own `--primary`, overrides the graded one, so
each is an Unmet line with its line number and block, and exit 1. Without
`tokens.tailwind.css`, a `--color-*` binding the stylesheet writes by hand is its own, not a
leftover, and passes.

### `pairs <file.css> [--out <path>]`

Drafts the pairs file `check` reads, from the stylesheet's own names, and writes it beside the
stylesheet as `pairs.json` or to `--out`. It never overwrites one (exit 2). It finds the
themes (`:root`, `.dark`, `[data-theme="dark"]`, `:root` under
`prefers-color-scheme: dark`, or `@theme` alone), drafts shadcn/ui's pairs where the
stylesheet declares both colours (input border and focus ring as `non-text`) and every
`--x-foreground` on its `--x`, and puts `--border` and `--sidebar-border` under `ignore`. The
focus ring is drafted as shadcn's components paint it: at 50% (`ring-ring/50`) on
`--background` and on `--card`, and solid (`border-ring`) on `--card`. It
prints why each pair is there, every colour property it could not classify, and the `check`
command to run. A stylesheet with none of those names is exit 2: write the pairs by hand.

### `check <file.css> <pairs.json> [--fix] [--out <path>]`

Grades the pairs you declare in any stylesheet, with the audit's contrast maths: a shadcn or
Tailwind theme, a hand-made `tokens.css`. The pairs file names the themes and which colour
sits on which:

```json
{
  "$schema": "https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/pairs.schema.json",
  "themes": [
    { "name": "light", "selector": ":root" },
    { "name": "dark", "selector": ".dark" }
  ],
  "pairs": [
    { "label": "Muted text on muted", "foreground": "--muted-foreground", "background": "--muted", "kind": "text" },
    { "label": "Input border", "foreground": "--input", "background": "--background", "kind": "non-text" }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `themes[].selector` | The rule holding the theme's colours: `:root`, `.dark`, `[data-theme="dark"]`, or `@theme` for Tailwind v4's block. A rule matches if its selector list contains it. |
| `themes[].media` | Optional `@media` condition around that rule, such as `(prefers-color-scheme: dark)`. |
| `pairs[].foreground`, `.background` | Custom property names, with `--`. |
| `pairs[].kind` | `text` (4.5:1), `large-text` (3:1) or `non-text` (3:1). |
| `pairs[].alpha` | Optional, above 0 and at most 1. The opacity the class that paints the foreground applies: `0.5` for `ring-ring/50`. It multiplies any alpha the colour has, and the pair is graded as painted over its background. The same two properties can be paired solid and at an alpha. |
| `ignore[].property`, `.reason` | Optional. A colour property deliberately not graded, and why. A property is paired or ignored, never both. |

`pairs` drafts this file. Every pair is graded in every theme. Any colour property the
stylesheet declares that no pair grades and `ignore` does not list is named in the Notes and
in `uncovered[]`, so a pair left out is seen rather than passing in silence. A palette step a
graded property reads through `var()`, directly or through further aliases, is not named,
since it reaches the page through that one; a step only an ignored or ungraded property reads
is. A shadow or a gradient that holds a colour is not a colour property. A numbered family
is written once (`--chart-1..5`) only when it runs without a gap or a leading zero. Uncovered
colours do not change the exit code. What it reads:

- Hex, `oklch()`, `rgb()` and `hsl()`, through `var()` chains and fallbacks. `rgb()` and
  `hsl()` channels outside their range are clamped, as the browser clamps them.
- Which declaration wins, as the browser's cascade decides it. Every theme after the first
  sees the first theme's declarations as well as its own, as it does with the theme's class or
  attribute on `<html>`, where shadcn and next-themes put it. Of those, `!important` wins first,
  then a declaration outside any `@layer` over one inside (layers ranked by where the file
  first names them, reversed for `!important`), then the more specific theme selector, then the
  later in the file. So a `:root` override written after `.dark` changes dark too, as it does
  in the browser. `@theme` ranks as `:root` in Tailwind's `theme` layer. A class on `<body>`
  instead, which would let the theme's own value win, is not modelled.
- A translucent foreground, or one a pair paints at an `alpha`, is graded as painted on its
  pair's background, mixed in gamma-encoded sRGB as browsers composite. A translucent
  background fails its row: what shows through it is not in the pair.
- A focus rule that draws `--ring` solid. It must be outside any `@layer` and under no
  `@media`. Every selector must end in `:focus-visible`. It must set a solid `outline` in
  `var(--ring)` and clear Tailwind's ring with `--tw-ring-shadow: 0 0 #0000`. When such rules
  cover shadcn's actions (`button`, `a[href]`, the button-like roles) and fields (`input`,
  `textarea`, `select`, `[role="combobox"]`), each `--ring` pair is graded solid, whatever its
  `alpha`. The Notes name:
  - partial coverage;
  - a rule inside `@layer`, which loses to Tailwind's `outline-none` unless its layer comes
    after `utilities`;
  - one under `@media`;
  - one whose outline width is 0 or can't be read;
  - one that leaves the ring shadow (`none`, `initial`, `unset` and transparent shadows all
    clear it).

  A rule that covers every control but not shadcn's input groups still grades the ring solid,
  with a line under Unmet that changes no count. A rule with no `outline-offset` above 0 is
  flush, and `--ring` is then also graded on `--primary`.
- Anything else fails its row with the reason, never skipped: named colours, `light-dark()`,
  `color-mix()`, `calc()`, an alpha of `none`, and bare channel lists such as `222 84% 5%`. An
  `oklch()` outside sRGB is graded as written, with a note.
- One file. `@import` is not followed, and is noted. So is a theme's selector inside a
  `@media` no theme names, which is not read.

The report is a section per theme: `## light: 5 of 7 pairs hold`, a table of every pair with
what each side resolved to (`at 50%` where painted at an alpha), what it needs and what it
achieves (floored), `### Unmet`, then `## Suggestions` and `## Notes`. Exit 0 when every pair
holds, 1 when any does not, 2 for a stylesheet or pairs file it cannot use, including a theme
that matches no block.

**Suggestions** are changes to the stylesheet that `check` has proved would make failing pairs
pass. There is one so far, `focus-outline`. It appears when a `--ring` pair at an alpha below 1
fails and no rule draws the ring solid. It gives:

- the rule, to add exactly as written at the end of the file, outside any `@layer`;
- per theme, the ring's tightest ratio now, and with the rule alone;
- the cost of each way to pass, in words, with the ratio it reaches. "Rule, then `--ring`" is
  the rule plus any change of value still needed. "No rule, `--ring`" keeps the translucent
  ring.

The words are "no change", "barely moves" (lightness moves under 0.05), "visibly darker" or
"visibly lighter", and "near-black" or "near-white". No solved value is printed: the values
are what `--fix` gives. On shadcn/ui's default neutral theme:

```text
| Theme | Now | Rule alone | Rule, then --ring | No rule, --ring |
| --- | --- | --- | --- | --- |
| light | 1.54:1 | 2.59:1 | barely moves, 3.10:1 | near-black, 3.10:1 |
| dark | 1.86:1 | 3.78:1 | no change, 3.78:1 | visibly lighter, 3.10:1 |
```

Run `check` again once the rule is in. It finds the rule and grades the ring solid. Never edit
the pairs file to make a suggestion pass.

**`--fix`** (needs `--key`) writes a repaired copy, `<name>.fixed.css` beside the source or
`--out`, and never writes the source:

- Pairs are grouped by the declaration that holds each foreground's colour, past `var()` hops.
  That value is solved against every background it is paired with, passing pairs included, to
  the highest ratio among them plus 0.1, keeping its hue and as much chroma as sRGB allows.
  One that paints different colours in different themes through `var()`, a fallback another
  theme skips included, is a conflict, since replacing it would change them all.
- A value in any pair painted at an `alpha` (and not drawn solid by a focus rule) is solved as
  painted instead. It takes the lightness nearest its own at which every pair it is in clears,
  each painted at its alpha, keeping hue and as much chroma as sRGB allows. A translucent one
  keeps its own alpha, since the class caps its opacity. The output says how far it moved in
  the same words as a suggestion. Without the focus rule, shadcn's ring
  turns near-black in light, and so does the solid border drawn in it.
- A translucent value keeps its colour; its alpha is raised to the lowest whole percent that
  clears every pair it is in. One that would have to become opaque is a conflict.
- Backgrounds never move. Repaired values are written as `oklch()`, under a one-line header.
- The copy is graded again by `check`, and written only if every pair then holds. Otherwise
  nothing is written, each conflict is named, and the exit is 1.
- An existing copy is replaced only if it carries that header; `--out` on the source, by any
  path (a symlink, a hard link, another spelling of it), or on any other existing file is
  exit 2.

```text
$ oklch-solver check app/globals.css pairs.json --fix --key <key>
## Repaired 3 values

| Property | Line | Before | After | Tightest |
| --- | --- | --- | --- | --- |
| --muted-foreground | 13 | oklch(0.556 0 0) | oklch(0.542 0 0) | 4.60:1 |
| --input | 16 | oklch(0.922 0 0) | oklch(0.6609 0 0) | 3.10:1 |
| --input | 30 | oklch(1 0 0 / 15%) | oklch(1 0 0 / 35%) | 3.13:1 |

Wrote app/globals.fixed.css. app/globals.css is unchanged. Graded again:
```

### `fit <colour> --against <colour> [--ratio n] [--mode light|dark]`

Moves one colour's lightness, keeping its hue and as much chroma as sRGB allows at the new
lightness, until it clears `--ratio` (default 4.5; above 1 and below 21) against one background. Both colours are
hex or `oklch()`; alpha below 1 is rejected, and an `oklch()` background outside sRGB is
rejected because the contrast against it is a number no screen shows. The background is never
moved.

`--mode light` goes darker, `--mode dark` goes lighter. Without it, the direction is inferred
from which side of the background the colour already sits. The solve target carries 0.1
headroom over the ratio (4.5 is solved as 4.6), the same convention as the token targets, so
a value re-rounded by a later tool still passes. The verdict is the audit's, read back from
the emitted string.

Without `--key`, `fit` only reads: it prints the colour as emitted and its ratio, exits 0 if
that clears the ratio and 1 if not, and says that fitting needs a key. Its `--json` has
`before` and `keyRequired`, and no `after`, `movedBy` or `result`. This is how the lite skill
reads a brand colour's hue and chroma. A `--key` that is given but not valid is refused,
exit 4, rather than falling back to reading. The examples below are with a key.

```text
$ oklch-solver fit '#60a5fa' --against '#ffffff'
fit #60a5fa against #ffffff for 4.5:1 (solved for 4.6:1, going darker)

before  oklch(0.7137 0.1433 254.62)  2.54:1
after   oklch(0.5642 0.1433 254.62)  4.60:1

Moved lightness by -0.1495, darker.
Ratios are the audit's, read back from the emitted values.
```

Four outcomes. `fit` never returns less contrast than its input.

| `result.kind` | Exit | Meaning |
| --- | --- | --- |
| `unchanged` | 0 | Already clears the target. Returned as given, on the emission lattice. |
| `moved` | 0 | Lightness moved until the target held. |
| `held` | 0 | Clears the ratio, but no lightness in this direction reaches the target with its headroom. Returns the best lightness found, which is the input when nothing beats it; there is no margin for downstream rounding. |
| `clamped` | 1 | Does not clear the ratio at any lightness in this direction. Reports the best ratio and the bound, and, if the other direction clears the ratio, the value there and the `--mode` to take it. |

```text
$ oklch-solver fit '#ff0000' --against '#777777' --ratio 7
fit #ff0000 against #777777 for 7:1 (solved for 7.1:1, going lighter)

before  oklch(0.628 0.2576 29.23)  1.12:1
after   oklch(0.99 0.0048 29.23)  4.34:1

Cannot reach 7:1 going lighter. Best is 4.34:1 (bound L 0.99).
Going the other way does not reach it either. Change the background, or ask for a lower ratio.
Chroma fitted from 0.2576 to 0.0048 to stay inside sRGB.
```

The "Chroma fitted" line appears whenever the result holds less chroma than the input, which
is what happens to a saturated colour pushed towards white or black.

### `help [command]`

Prints a command's full page: what it reads, its options, how to read its report, and a worked
example whose output the test suite checks against the CLI. `oklch-solver <command> --help`
prints the same page, as `git commit --help` does; `oklch-solver --help` stays the short
overview. With no command, `help` lists the pages. The pages ship in the package (`guides/`), so
they always describe the version that prints them, and the skills read them instead of carrying
their own copies. Free; `--key` is accepted and ignored. `--json` gives
`{ "ok": true, "topic", "text" }`, or `{ "ok": true, "topics": [{ "name", "summary" }] }` for
the list.

## Exit codes

| Code | Meaning | Where it comes from |
| --- | --- | --- |
| `0` | Every constraint checked holds. | `solve`, `audit`, `check`, `check --fix` (copy written, or nothing to repair), `fit` (`unchanged`, `moved`, `held`), `init`, `pairs` (draft written). |
| `1` | The input was valid and at least one constraint does not hold. | A `solve` with an Unmet or Clamped token (nothing written), an `audit` or `check` with failures, an `audit --stylesheet` with a wiring problem, a `check --fix` with a conflict (nothing written), a `clamped` fit. |
| `2` | The input could not be used. | Bad config or pairs file, unknown option, missing argument, unreadable file, `--out` on an existing file, `init` or `pairs` on an existing path, a bad `--brand`, a stylesheet `pairs` can draft nothing from, custom properties outside the two blocks `audit` reads, a `check` theme that matches no block. Each error prints `path`, what was got, what was expected, and often a hint. |
| `3` | A bug in this tool. | Any uncaught error. Exists so a crash is never mistaken for exit 1. Please report it. |
| `4` | A paid feature was asked for without a valid key. | `solve --mode dark` or `both`, `--format tailwind` or `dtcg`, `check --fix`, or `fit --key` with a key that is malformed, not signed by Polykinesis, for another product, of a newer version, or outdated: its date is before this CLI's release date. A key covers every CLI released on or before its date. |

Exit 2 and 4 errors go to stderr, one per line, unless `--json` is set, in which case they are
the JSON object on stdout:

```text
error: oklch-solver.json: neutral.depth: got 18, expected a number of at most 1
  hint: Depth is a lightness from 0 to 1, not a percentage. Divide by 100.
error: oklch-solver.json: products[0].chroma: got 150, expected a number of at most 0.4
  hint: Chroma is real OKLCH chroma, not thousandths. Divide by 1000.
```

## The report

`solve` and `audit` print one section per theme: a heading with the count, a table with one
row per foreground token showing the background it is closest to failing on, then `### Clamped`
and `### Unmet` lists if anything did not pass.

```text
## light: 46 of 46 constraints hold across 29 tokens

| Token | Tightest against | Needs | Achieved | Solve |
| --- | --- | --- | --- | --- |
| text-primary | surface-0 | 4.50:1 | 12.00:1 | target 12:1 |
| text-muted | surface-0 | 4.50:1 | 4.60:1 | target 4.6:1 |
| on-accent | accent-east | 4.50:1 | 4.90:1 | fixed |
| accent-north | surface-0 | 4.50:1 | 4.60:1 | target 4.6:1 |
| border-strong | surface-0 | 3.00:1 | 3.05:1 | target 3.05:1 |
```

- **Needs** is the WCAG 2.2 threshold: 4.5 for text (1.4.3), 3.0 for `border-strong` (1.4.11).
- **Achieved** is floored to two places, so it never reads as a pass it is not.
- **Solve** is `target N:1` (solved to N, which carries headroom over Needs), `kept as given`
  (a product's brand colour, given with its `lightness`, which passes as it is), `fixed` (held
  at a designed value), or `clamped at L x`. `audit` omits the column.
- Each **Unmet** line is one failing pair: `text-muted on surface-0: 2.50:1, needs 4.50:1`.
  A **Clamped** line names the token, the target it could not reach, the bound, and what to
  change. A dark token stopped at L 0.99 has run out of room on the page, so the line says to
  lower `neutral.depth`; otherwise, lower that entry's chroma or move its hue. When every
  pair that token is on still holds, it says nothing has to change, whatever other tokens do.

With `--json`, `solve` and `audit` print `{ ok, modes: [{ mode, tokens, checked, unmet, rows,
failures, failureLines, clampedLines }] }`; `solve` adds `files`, the paths written, and
`audit --stylesheet` adds `stylesheet` (`{ file, ok, failureLines }`). Each row is
`{ token, against, required, achieved, achievedText, solve }`, with `achieved` unrounded and
`achievedText` the Achieved cell, floored. `fit` prints
`{ ok, given, against, required, target, mode, before, after, movedBy, result }`, where
`before` and `after` are `{ css, l, c, h, ratio, ratioText }` and a clamped result's
`alternative` carries `achievedText`; without a key,
`{ ok, given, against, required, before, keyRequired }`. `check` prints `{ ok, themes: [{ theme,
checked, holding, rows, failureLines }], notes, uncovered, suggestions }`. Each row has
`alpha` (the opacity it was graded at) and `achievedText`. Each suggestion is
`{ id, property, css, where, themes: [{ theme, now, ruleAlone, withRule, keepHalo }], verify }`,
and each route is `{ kind: "unchanged", reaches }`, `{ kind: "moves", band, reaches }` or
`{ kind: "none" }`.
`--fix` adds `changes` (`{ property, line, before, after, tightest, tightestText, band? }`),
`conflicts` and `file`. Each `…Text` field is the ratio as the text output prints it,
floored to two places: quote it rather than rounding the number. On a conflict `themes` grades the
stylesheet as it stands, `changes` is empty and `file` is null. Invalid input and a refused key print
`{ ok: false, errors: [{ path, got, expected, hint? }] }`.

## The key

`--key <key>` unlocks dark themes, Tailwind and DTCG output, `check --fix`, and `fit`'s fitted
colour. The
paid `oklch-solver` skill supplies it; every command accepts it and ignores it where nothing
paid is asked for, so the skill can always pass it.

The key is signed by Polykinesis and checked offline against a public key in this package: no
network, no account, no environment variable. A key covers every CLI release dated on or
before its date, so an installed version keeps working; a later release comes with a new key
in an update of the paid skill. A refusal says why and exits 4:

```text
error: --mode: got "dark" without --key, expected a key from the paid oklch-solver skill
  hint: The paid oklch-solver skill on Agensi supplies the key. Light themes and CSS need none.
```

## The config

`init` writes it. Hue and chroma per entry; the solver chooses every lightness except a
product's own, if given. Validated before anything runs: unknown keys are errors, keys must be slugs (`app`,
`docs-site`), and every entry must emit token names no other entry emits.

```json
{
  "$schema": "https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/config.schema.json",
  "neutral": { "hue": 265, "chroma": 0.012, "depth": 0.18 },
  "products": [{ "key": "north", "name": "North", "hue": 254, "chroma": 0.15 }],
  "semantics": [{ "key": "success", "label": "Success", "hue": 152, "chroma": 0.13 }]
}
```

| Field | Range | Meaning |
| --- | --- | --- |
| `neutral.hue` | 0 to 360 | Hue of the greys. Set to the main brand hue for a tint. |
| `neutral.chroma` | 0 to 0.4 | How tinted the greys are. 0 is pure grey. |
| `neutral.depth` | 0 to 1 | Dark-theme page lightness. |
| `products[]` | | One per brand colour: `key` (slug), `name`, `hue`, `chroma`. Gets `accent-<key>`, `-hover`, `-muted`, `-on-muted`. |
| `products[].lightness` | 0 to 1, optional | The brand colour's own lightness. The accent keeps it as given wherever it reads 4.5:1 on every surface and under `on-accent`; elsewhere it is solved from there, moving only as far as it must. |
| `semantics[]` | | One per role: `key` (slug), `label`, `hue`, `chroma`. Gets `<key>-fg`, `<key>-bg`. |
| `darkSelector` | `[data-theme="dark"]` or `.dark` | Where the dark block goes, and the one `audit` reads. Default `[data-theme="dark"]`. |
| `tailwind` | `{ names, primary?, destructive? }` | Utility names for `--format tailwind`: `short` (default) or `shadcn`. See [Tailwind names](#tailwind-names). |

Chroma is real OKLCH chroma (about 0 to 0.37 in sRGB), not thousandths or percent; the common
unit mistakes each get a hint. `init --brand 'app=#2563eb'` writes a brand colour's product
for you; to read one into an existing config, run `fit '#2563eb' --against '#ffffff' --json`
and take `before.h`, `before.c` and `before.l`.

The JSON Schemas (draft-07) ship in the package as `schema/config.schema.json` and
`schema/pairs.schema.json`, and are served from jsDelivr at URLs pinned to the CLI version
(`init` writes the config's into `$schema`), so an editor validates against the schemas this
binary parses with.

## Licence

MIT, © Polykinesis Ltd. Source, decisions and issues:
[github.com/Polykinesis/oklch-solver](https://github.com/Polykinesis/oklch-solver).
