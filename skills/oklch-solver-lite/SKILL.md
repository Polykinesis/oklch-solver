---
name: oklch-solver-lite
description: Solves an accessible OKLCH colour palette from brand colours so every text, accent and border pair passes WCAG 2.2 contrast, writes it as CSS custom properties, and grades the colour pairs of any existing stylesheet, such as a shadcn or Tailwind theme, for contrast failures. Use when the user wants an accessible colour palette, WCAG-compliant or contrast-safe colour tokens, CSS design tokens from a brand colour, or to check whether the colours in their CSS, globals.css or tokens.css pass contrast.
---

# oklch-solver lite

Turns brand colours into a light theme of CSS colour tokens whose contrast is solved, not
guessed, then proves it with an audit, and grades a palette the project already has. The CLI
decides; you run it and relay what it says. Three rules hold in every workflow:

- **The CLI computes every number.** Never work out contrast, lightness or OKLCH yourself,
  not even for one colour: `oklch-solver fit '<colour>' --against '<background>' --json`
  reads it. Quote a ratio by its text field as given (`ratioText`, `achievedText`), which is
  floored as the report floors it: 5.1696 is 5.16:1, never 5.17:1.
- **Never edit `tokens.css`, and never offer to.** Edit the config and solve again.
- **Your reply includes the report the CLI printed, unchanged.** It is the evidence.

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

Each command has a full page in the CLI: the config's fields, the pairs format, how to read
its report, and a worked example. `oklch-solver help <command>` prints it, at the same pinned
version. The workflows below say when to read one; read it before that step, not after.

## Workflow 1: solve a palette

1. **Ask for intent** if it is not already clear: the brand colour of each product (hex
   or `oklch()`), what each is called, and where tokens should live (default `tokens/`).
2. **Write the config from the brand colours**, one `--brand key=colour` per product, the
   key a lowercase slug. Quote each, or the shell drops the `#`:
   `oklch-solver init --brand 'app=#2563eb' --detect`. It reads each colour exactly as
   `fit` reads it and keeps its lightness, names the product after the key, tints the greys
   with the first brand's hue, and prints what it read and the command to run next. It
   never overwrites: if `oklch-solver.json` exists, edit it instead, reading each brand with
   `oklch-solver fit '<colour>' --against '#ffffff' --json` and taking `before.h`,
   `before.c` and `before.l` as `hue`, `chroma` and `lightness`.
3. **Review the config**: rename a product if the key does not say it (`name` is shown in
   failure lines), and keep `semantics` unless the user asks otherwise. Fields, ranges and
   units: `oklch-solver help init`. Leave the values `init` read as they are.
4. **Solve** with the command `init` printed:
   `oklch-solver solve oklch-solver.json --out tokens`.
5. **Act on the exit code:**
   - `0`: every constraint holds and `tokens/tokens.css` was written.
   - `1`: a constraint is unmet and nothing was written. See Workflow 3.
   - `2`: the config or arguments are invalid. Each error gives a path, what was found,
     what was expected, and often a hint. Fix exactly that and re-run.
   - `3`: a bug in the CLI. Show the user the output; do not work around it.
   - `4`: a paid feature was asked for. This workflow never needs one, so the command is
     wrong: re-run exactly the command in step 4.
6. **Paste the report** from stdout into your reply or the PR, unchanged, then say in one
   or two sentences where the file is. How to read it, with a worked solve:
   `oklch-solver help solve`.

`tokens/tokens.css` is imported once at the root of the styles. If you wire it in, check the
wiring: `oklch-solver audit tokens/tokens.css oklch-solver.json --stylesheet <stylesheet>`
fails, with the line, when the stylesheet does not import it or still declares a property
it declares, which would override the graded value. Tell the user to edit the config and
re-run rather than editing the file.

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
missing or unreadable tokens as contrast failures. What it reads, and the `--stylesheet`
wiring check: `oklch-solver help audit`.

## Workflow 3: a solve that does not pass

Read `### Clamped` and `### Unmet` in the report. A clamped token could not reach its
target at any lightness, and its line says what to change: usually that entry's `chroma`, a
little lower, or its `hue`. Do what the line says, solve again, and change one entry at a
time, saying what you changed and why. A line that ends "nothing has to change" needs
nothing: every pair that token is on still meets WCAG. Act on the other lines. Each kind of
line is explained in `oklch-solver help solve`.

## Workflow 4: check a palette the solver did not write

When the project already has colours of its own, such as a shadcn or Tailwind theme in
`globals.css` or a hand-made `tokens.css`, and the user asks whether they pass, or a tool
such as Lighthouse reported contrast failures:

1. **Find the stylesheet** that declares the colour custom properties, often
   `app/globals.css`, `src/index.css` or `tokens.css`. `check` reads one file and does not
   follow `@import`.
2. **Draft the pairs**, after reading `oklch-solver help pairs` (the format, the themes, and
   which pairs to declare): `oklch-solver pairs app/globals.css`. It finds the themes, drafts a
   pair for each foreground the stylesheet's names put on a background (shadcn/ui's, and
   any `--x-foreground` on its `--x`), ignores decorative borders, and writes `pairs.json`
   beside the stylesheet. It never overwrites one: if `pairs.json` exists, review it and go
   to step 4. It prints each pair with why it is there, then every colour property it could
   not classify.
3. **Classify what it could not**, from the components, for each property it lists: search
   the markup for it (`grep -rn "chart-1" app components src`). Where it is painted on a
   background, add that pair: `text` (4.5:1), `large-text` (3:1) or `non-text` (3:1, for
   focus rings, input borders and icons or chart marks that carry meaning). Where nothing
   paints it, or it is decorative, add it under `ignore` with the reason. Remove any drafted
   pair the components never paint together.
4. **Run** the command `pairs` printed: `oklch-solver check app/globals.css app/pairs.json`.
   Its Notes name any colour still neither paired nor ignored; classify it and run again.
5. **Act on the exit code**: `0` every pair holds; `1` a pair fails or a side could not be
   read; `2` the stylesheet or pairs file cannot be used, so fix exactly what each error
   names and re-run; `3` a bug in the CLI.
6. **Paste the report** unchanged, then say in a sentence or two what fails. An unreadable
   side is not a failing colour; give the reason the report gives. How to read it, what
   `check` can and cannot read, and a worked check: `oklch-solver help check`.

To repair, do not pick new values yourself. Offer what exists: `check --fix` in the paid
`oklch-solver` skill writes repaired values to a copy beside the stylesheet and grades it
again; the user can change values and you run `check` again; or Workflow 1 solves a new
palette from their brand colour.

## The brand colour

With `lightness` from `fit`'s `before.l`, `accent-<key>` is the brand colour as `fit` reads it
whenever it reads 4.5:1 on every surface and under `on-accent` text. The report's Solve column
says `kept as given`. Say "kept", not "exact": `oklch()` to four decimals can differ from the
hex by one in a channel. When it falls short, it is solved from that lightness to the usual
4.6:1 target and moves only as far as it must; the row says `target 4.6:1`. Tell the user,
quoting `before.css` from `fit` and the `--accent-<key>` value in `tokens.css`.

If the user needs the colour as given even so, say plainly that it fails where it is used for
text or controls. To show its ratio on a background, `oklch-solver fit '<colour>' --against
'<background>' --json` gives it as `before.ratioText`; quote that, and ignore the exit code
and the `keyRequired` line. For a logo or other brand mark, suggest a token of their own outside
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
