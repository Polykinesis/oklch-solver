# oklch-solver

Accessible colour palettes, solved rather than guessed. Give it the hue and chroma of each brand
colour; it computes the lightness of every token so each text, accent and border pair passes
WCAG 2.2 AA, writes them as CSS custom properties, then re-reads the file and proves it in a
report you can paste into a pull request.

<!-- video: paste the GitHub attachment URL for oklch-solver-colour-solved.mp4 on its own line here -->

## Why it's useful

- **Passing by construction.** Palettes are usually picked by eye, then checked, then nudged
  until the checker stops complaining. Here lightness is the solver's output, so every pair
  passes the first time, with headroom (4.6:1 for a 4.5:1 rule) so a tool that later rounds
  a value does not tip it under.
- **Proof, not a claim.** The report comes from re-reading the emitted `oklch()` strings, with
  contrast maths kept separate from the solver's. It is the evidence for a PR or an
  accessibility review.
- **Agent-safe.** Agents are poor at contrast arithmetic. The skill has the agent run the CLI
  and paste its report instead of guessing numbers.

## What it does not do

- Pick colours for you. You bring the brand colours; it decides lightness only.
- Keep your exact brand colour as a token. Each accent is the nearest colour to the brand's
  hue and chroma that passes. Keep the exact one for logos, in a token of your own.
- Grade a palette it did not write. The audit checks a `tokens.css` the solver wrote, against
  the config that produced it.
- Convert colour formats, or check APCA. Contrast is WCAG 2.2's ratio.
- Lock the paid features. The key is checked offline in MIT code: anyone can remove the
  check, a key can be shared until it expires, and the library needs no key at all.

## Use it

Node 22.13 or later. The CLI makes no network requests and reads no environment variables.

1. Install: `npm install --save-dev @polykinesis/oklch-solver-cli`
2. Write a starter config: `npx oklch-solver init`
3. Read each brand colour's hue and chroma:
   `npx oklch-solver fit '#2563eb' --against '#ffffff' --json`, then take `before.h` and
   `before.c`. Quote hex: an unquoted `#` starts a shell comment.
4. Edit `oklch-solver.json`: one product per brand colour, hue and chroma only. There is no
   lightness in it.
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

### With an agent

- **Agensi:** `oklch-solver-lite` (free) and `oklch-solver` (paid).
- **Claude Code:** `/plugin marketplace add Polykinesis/oklch-solver`, then
  `/plugin install oklch-solver-lite@oklch-solver`.
- **Other agents:** `npx skills add Polykinesis/oklch-solver`.

Then ask in plain words: "Our brand colour is #2563eb. Set up accessible CSS colour tokens."
The skill runs `npx --yes --package @polykinesis/oklch-solver-cli@0.1.0 oklch-solver`, so the
first run downloads that exact version.

## Free and paid

| | Free (lite skill, CLI without a key) | Paid (`oklch-solver` skill) |
| --- | :---: | :---: |
| Light theme from brand colours, as CSS | ✓ | ✓ |
| Audit a `tokens.css`, both themes | ✓ | ✓ |
| Recover from a failing solve | ✓ | ✓ |
| Read a colour's contrast against a background | ✓ | ✓ |
| Dark theme, solved rather than inverted | | ✓ |
| Tailwind v4 bindings and DTCG token files | | ✓ |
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
