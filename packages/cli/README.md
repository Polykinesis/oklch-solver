# @polykinesis/oklch-solver-cli

The `oklch-solver` command. Reads a config of hues and chromas, solves the lightness of every
token so each text, accent and border pair passes WCAG 2.2 AA, writes the tokens as CSS custom
properties (plus Tailwind v4 bindings and DTCG if asked), audits what it wrote, and prints a
report. Also audits an existing `tokens.css`, and fits one colour against one background.

Built for agents and CI: no prompts, no colour codes, `--json` on every command, and exit codes
that mean one thing each. The [lite skill](https://github.com/Polykinesis/oklch-solver#readme)
is a `SKILL.md` that tells an agent when and how to run it. The maths is
[`@polykinesis/oklch-solver`](https://github.com/Polykinesis/oklch-solver/tree/main/packages/solver#readme).

Node 22.13 or later. Makes no network requests and reads no environment variables.

The light theme, CSS output, `audit` and reading a colour with `fit` are free. Dark themes,
Tailwind and DTCG output, and moving a colour with `fit` need `--key`, which the paid
`oklch-solver` skill supplies. See [The key](#the-key).

```sh
npm install --save-dev @polykinesis/oklch-solver-cli
npx oklch-solver --help

# or without installing, pinned (what the skill does)
npx --yes --package @polykinesis/oklch-solver-cli@0.1.0 oklch-solver --help
```

Quote hex colours: `'#2563eb'`. Unquoted, the shell reads `#` as the start of a comment.

## Commands

```text
oklch-solver init [path]                   Write a starter config. Never overwrites.
oklch-solver solve <config> [options]      Solve, audit, report, write files.
oklch-solver audit <tokens.css> <config>   Re-check a tokens.css already on disk.
oklch-solver fit <colour> --against <colour> [--ratio n] [--mode light|dark]
                                           Move one colour's lightness until it clears a ratio.
--key <key>                                Any command: unlocks the paid features.
--json                                     Any command: one JSON object on stdout.
--help, --version
```

```text
   init                solve                                      audit
   ────                ─────                                      ─────
   oklch-solver.json   config ──► build tokens ──► audit ──► report   tokens.css + config
   (hue, chroma,                       │              │                      │
    no lightness)                      │         all hold?                   ▼
                                       │          │     │              parse :root and
                                       │         yes    no             [data-theme="dark"]
                                       ▼          │     │                    │
                                 tokens.css ◄─────┘     └─► exit 1,          ▼
                                 tokens.tailwind.css        nothing     audit ──► report
                                 light/dark.tokens.json     written     exit 0 or 1
```

### `init [path]`

Writes the default config (three placeholder products, four semantic roles) with a `$schema`
pointer, to `oklch-solver.json` or the path given. Exit 2 if the file exists; it never
overwrites. The config is the one file in this flow a person edits by hand.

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
| `css` | `tokens.css` | Light theme on `:root`, dark on `[data-theme="dark"]`, each with `color-scheme`. Every colour value lives here. |
| `tailwind` | `tokens.tailwind.css` | `@theme inline { --color-<token>: var(--<token>); }`. Holds no colours; `tokens.css` is written as well because the bindings need it. |
| `dtcg` | `light.tokens.json`, `dark.tokens.json` | One [DTCG](https://www.designtokens.org/tr/2025.10/) file per theme: `$type: "color"`, `$value: { colorSpace: "oklch", components: [L, C, H] }`. |

`--mode light` writes only the `:root` block, `--mode dark` only the `[data-theme="dark"]`
block. The selectors are fixed either way, so `audit` needs no mode flag. To switch theme set
`data-theme="dark"` on `<html>`.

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

### `audit <tokens.css> <config>`

Reads the `--name: value;` declarations back out of the `:root` and `[data-theme="dark"]`
blocks, grades every constraint the config implies, and prints the same report as `solve`
without the Solve column (a file carries no record of how it was made). Exit 0 if every
constraint holds, 1 otherwise. A value that is not `oklch(L C H)`, such as a hex someone
pasted in, is reported as unreadable, not skipped; a token the config needs and the file lacks
is reported as missing. A block under any other selector that declares custom properties,
`html:root` or `:root, [data-theme="light"]` say, is exit 2, not skipped: it would hide a whole
theme from the audit. Blocks with no custom properties are ignored.

```sh
oklch-solver audit tokens/tokens.css oklch-solver.json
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

## Exit codes

| Code | Meaning | Where it comes from |
| --- | --- | --- |
| `0` | Every constraint checked holds. | `solve`, `audit`, `fit` (`unchanged`, `moved`, `held`), `init`. |
| `1` | The input was valid and at least one constraint does not hold. | A `solve` with an Unmet or Clamped token (nothing written), an `audit` with failures, a `clamped` fit. |
| `2` | The input could not be used. | Bad config, unknown option, missing argument, unreadable file, `--out` on an existing file, `init` on an existing path, custom properties outside the two blocks `audit` reads. Each error prints `path`, what was got, what was expected, and often a hint. |
| `3` | A bug in this tool. | Any uncaught error. Exists so a crash is never mistaken for exit 1. Please report it. |
| `4` | A paid feature was asked for without a valid key. | `solve --mode dark` or `both`, `--format tailwind` or `dtcg`, or `fit --key` with a key that is malformed, not signed by Polykinesis, for another product, of a newer version, or expired. |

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
- **Solve** is `target N:1` (solved to N, which carries headroom over Needs), `fixed` (held at
  a designed value), or `clamped at L x`. `audit` omits the column.
- Each **Unmet** line is one failing pair: `text-muted on surface-0: 2.50:1, needs 4.50:1`.
  A **Clamped** line names the token, the target it could not reach, the bound, and what to
  change: lower that entry's chroma or move its hue.

With `--json`, `solve` and `audit` print `{ ok, modes: [{ mode, tokens, checked, unmet, rows,
failures, failureLines }] }`; `solve` adds `files`, the paths written. Each row is
`{ token, against, required, achieved, solve }` with `achieved` unrounded. `fit` prints
`{ ok, given, against, required, target, mode, before, after, movedBy, result }`, where
`before` and `after` are `{ css, l, c, h, ratio }`; without a key,
`{ ok, given, against, required, before, keyRequired }`. Invalid input and a refused key print
`{ ok: false, errors: [{ path, got, expected, hint? }] }`.

## The key

`--key <key>` unlocks dark themes, Tailwind and DTCG output, and `fit`'s fitted colour. The
paid `oklch-solver` skill supplies it; every command accepts it and ignores it where nothing
paid is asked for, so the skill can always pass it.

The key is signed by Polykinesis and checked offline against a public key in this package: no
network, no account, no environment variable. Each key works through a date and is replaced
before then; the paid skill always carries the current one. A refusal says why and exits 4:

```text
error: --mode: got "dark" without --key, expected a key from the paid oklch-solver skill
  hint: The paid oklch-solver skill on Agensi supplies the key. Light themes and CSS need none.
```

This package is MIT and readable, so the key is a clear line rather than a lock. It does not
stop anyone removing the check, sharing a key until it expires, or calling the library, which
needs no key.

## The config

`init` writes it. Hue and chroma per entry, never lightness; the solver chooses every lightness.
Validated before anything runs: unknown keys are errors, keys must be slugs (`app`,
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
| `semantics[]` | | One per role: `key` (slug), `label`, `hue`, `chroma`. Gets `<key>-fg`, `<key>-bg`. |

Chroma is real OKLCH chroma (about 0 to 0.37 in sRGB), not thousandths or percent; the common
unit mistakes each get a hint. To read a brand colour's hue and chroma, run
`fit '#2563eb' --against '#ffffff' --json` and take `before.h` and `before.c`.

The JSON Schema (draft-07) ships in the package at `schema/config.schema.json` and is served
from jsDelivr at the URL `init` writes into `$schema`, pinned to the CLI version, so an editor
validates against the schema this binary parses with.

## Licence

MIT, © Polykinesis Ltd. Source, decisions and issues:
[github.com/Polykinesis/oklch-solver](https://github.com/Polykinesis/oklch-solver).
