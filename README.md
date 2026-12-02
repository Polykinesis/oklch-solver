# oklch-solver

[![oklch-solver demo: keep the hue, solve the lightness](https://raw.githubusercontent.com/Polykinesis/oklch-solver/main/.github/assets/poster.png)](https://github.com/user-attachments/assets/f23ca788-cad3-4192-bfcb-0b121fe81db0)

**Your agent runs it and pastes the proof, and CI fails on a hand edit.**

Accessible colour palettes, solved rather than guessed. From your brand colours it computes the
lightness of every token so each text, accent and border pair passes WCAG 2.2 AA, writes them
as CSS custom properties, then re-reads the file and proves it in a report you can paste into a
pull request. Already have a palette, such as a shadcn theme? It grades the pairs you name, and
can repair the ones that fail.

## Why it's useful

- **Passing by construction.** Palettes are usually picked by eye, then checked, then nudged
  until the checker stops complaining. Here lightness is the solver's output, so every pair
  passes the first time, with headroom (4.6:1 for a 4.5:1 rule) so a tool that later rounds
  a value does not tip it under. Your brand colour is kept as given wherever it passes.
- **Proof, not a claim.** The report comes from re-reading the emitted `oklch()` strings, with
  contrast maths kept separate from the solver's. It is the evidence for a PR or an
  accessibility review, and `audit` in CI fails the build when someone edits a value by hand.
- **Your existing palette too.** `check` grades any stylesheet against the pairs you declare,
  through `var()` chains and both themes, translucent borders included. `check --fix` writes a
  repaired copy beside it and grades that copy again; your file is never touched.
- **Agent-safe.** Agents are poor at contrast arithmetic. The skills have the agent run the
  CLI and paste its report instead of guessing numbers.

## What it does not do

- Pick colours for you. You bring the brand colours; it decides lightness.
- Ship a brand colour that fails. Given with its lightness, an accent is your brand colour
  wherever it reads 4.5:1; elsewhere it moves only as far as it must. Keep the exact one for
  logos, in a token of your own.
- Make 50 to 950 scales. It writes semantic tokens (surfaces, text levels, borders, accents,
  success and danger pairs), each solved for where it is used.
- Guess which colours meet. `check` grades the pairs you declare, not every combination, and
  cannot see a colour written into a component or an opacity modifier such as `bg-primary/90`.
- Convert colour formats, or check APCA. Contrast is WCAG 2.2's ratio.

## Use it

Node 22.13 or later. The CLI makes no network requests and reads no environment variables.

1. Install: `npm install --save-dev @polykinesis/oklch-solver-cli`
2. Write a starter config: `npx oklch-solver init`
3. Read each brand colour: `npx oklch-solver fit '#2563eb' --against '#ffffff' --json`, then
   take `before.h`, `before.c` and `before.l`. Quote hex: an unquoted `#` starts a shell
   comment.
4. Edit `oklch-solver.json`: one product per brand colour, with that `hue`, `chroma` and
   `lightness`. The lightness is kept where it passes and solved where it does not; every
   other lightness is the solver's.
5. Solve: `npx oklch-solver solve oklch-solver.json --out tokens`. It writes
   `tokens/tokens.css` and prints the report. If any pair would fail, it exits 1 and writes
   nothing.
6. Import it once: `@import './tokens/tokens.css';`, then use `var(--surface-0)`,
   `var(--text-primary)` and so on.
7. Re-check in CI: `npx oklch-solver audit tokens/tokens.css oklch-solver.json` fails if a
   hand edit broke a pair.

The report, one row per token against the background it is closest to failing on:

```text
## light: 46 of 46 constraints hold across 29 tokens

| Token | Tightest against | Needs | Achieved | Solve |
| --- | --- | --- | --- | --- |
| text-primary | surface-0 | 4.50:1 | 12.00:1 | target 12:1 |
| accent-north | surface-0 | 4.50:1 | 4.60:1 | target 4.6:1 |
| border-strong | surface-0 | 3.00:1 | 3.05:1 | target 3.05:1 |
```

Exit codes: 0 everything holds, 1 a constraint is unmet, 2 invalid input, 3 a bug, 4 a paid
feature without a key. Every option, format and field: [`packages/cli`](packages/cli#readme).

### Check a palette you already have

Write a `pairs.json` naming the themes and which colour sits on which, then:

```sh
npx oklch-solver check app/globals.css pairs.json
```

```text
## light: 5 of 7 pairs hold

| Pair | Foreground | Background | Needs | Achieved |
| --- | --- | --- | --- | --- |
| Muted text on muted | --muted-foreground oklch(0.556 0 0) | --muted oklch(0.97 0 0) | 4.50:1 | 4.33:1 |
| Input border | --input oklch(0.922 0 0) | --background oklch(1 0 0) | 3.00:1 | 1.25:1 |
```

An excerpt: the two failing rows of seven, from a shadcn theme. With a key, `--fix` writes
`app/globals.fixed.css` with those values moved just far enough, and the translucent dark
border made less transparent, then grades the copy again. The pairs file and `--fix`:
[`packages/cli`](packages/cli#readme).

### With an agent

- **Agensi:** `oklch-solver-lite` (free) and `oklch-solver` (paid).
- **Claude Code:** `/plugin marketplace add Polykinesis/oklch-solver`, then
  `/plugin install oklch-solver-lite@oklch-solver`.
- **Other agents:** `npx skills add Polykinesis/oklch-solver`.

Then ask in plain words: "Our brand colour is #2563eb. Set up accessible CSS colour tokens."
or "Do the colours in app/globals.css pass contrast?" The skill writes the pairs file itself,
from how your components use the colours. It runs `npx --yes --package @polykinesis/oklch-solver-cli@0.2.0 oklch-solver`, so the
first run downloads that exact version.

## Free and paid

| | Free (lite skill, CLI without a key) | Paid (`oklch-solver` skill) |
| --- | :---: | :---: |
| Light theme from brand colours, as CSS, brand colour kept where it passes | ✓ | ✓ |
| Audit a `tokens.css`, both themes | ✓ | ✓ |
| Check any stylesheet against the pairs you declare | ✓ | ✓ |
| Recover from a failing solve | ✓ | ✓ |
| Read a colour's contrast against a background | ✓ | ✓ |
| Dark theme, solved rather than inverted, on `[data-theme="dark"]` or `.dark` | | ✓ |
| Tailwind v4 bindings (short names or shadcn/ui's) and DTCG token files | | ✓ |
| Repair a stylesheet into a checked copy (`check --fix`) | | ✓ |
| Move one colour until it passes | | ✓ |

The CLI is on npm for everyone. Its paid features need the key the paid skill carries, and
without it they exit 4 with a message saying so.

| Package | What it is |
| --- | --- |
| [`@polykinesis/oklch-solver-cli`](packages/cli#readme) | The `oklch-solver` command the skills run. |
| [`@polykinesis/oklch-solver`](packages/solver#readme) | The maths: OKLCH, WCAG contrast, the solver and the audit. No dependencies, no I/O. |

## Develop

Node 22.13 or later and pnpm 10.33.1. `pnpm install`, then `pnpm check` runs the build,
typecheck, lint, format, tests, token audit, schema drift and version checks.

## Licence

[MIT](LICENSE), © Polykinesis Ltd.
