# oklch-solver solve: a palette, and reading its report

`oklch-solver solve <config> [options]` solves every token's lightness so that each contrast
pair the config implies passes WCAG 2.2, audits what it would emit, and prints the report.
Below, `oklch-solver` stands for the full command your skill runs it with.

- `--out <dir>`: write the files there, and only if every constraint holds. Without it, the
  report only.
- `--mode light|dark|both`: the themes, `light` by default.
- `--format css|tailwind|dtcg`, repeatable or comma-separated: `css` by default.
  `tailwind` also writes `tokens.css`, which its bindings need.

A light CSS solve is free. `--mode dark` or `both`, and the `tailwind` and `dtcg` formats, need
the paid skill's key: without it the CLI exits 4 and writes nothing.

Exit codes: `0` every constraint holds, and files were written if `--out` was given; `1` a
constraint is unmet and nothing was written; `2` the config or arguments are invalid, each error
naming a path, what it found and what it expected; `3` a bug in the CLI; `4` a paid feature
without a valid key.

The config's fields and ranges: `oklch-solver help init`.

## Reading the report

`solve` and `audit` print the same report: one section per theme, a table, and lists of
anything that did not pass. Paste it unchanged; the numbers are the evidence. `check` prints its
own (`oklch-solver help check`).

### Heading

```text
## light: 34 of 34 constraints hold across 21 tokens
```

How many contrast constraints were checked, how many hold, and how many tokens were read. Every
number is re-derived from the emitted `oklch()` strings, not taken from the solver.

### Table

One row per foreground token, showing the pair it holds with the least margin.

| Column | Meaning |
| --- | --- |
| Token | The foreground token. |
| Tightest against | The background it is closest to failing on. It is checked against all of them. |
| Needs | The WCAG 2.2 threshold: 4.5 for text (1.4.3), 3.0 for `border-strong` (1.4.11). |
| Achieved | The ratio as emitted. Floored to two places, so it never reads as a pass it is not. |
| Solve | `target N:1`: solved to N, which carries headroom above Needs so a re-rounded value still passes. `kept as given`: a product's brand colour, given with its `lightness`, which passes as it is. `fixed`: held at a designed value, such as white `on-accent`. `clamped at L x`: see below. `solve` only; `audit` has no record of how a file was made. |

`text-primary` and `text-secondary` targets of 12 and 7 are not accessibility numbers. They
separate primary from secondary from muted text by eye.

`border` (not `border-strong`) is decorative and has no contrast constraint, so it has no row.

### Clamped

```text
### Clamped

- accent-app could not reach its 4.6:1 target by moving lightness. It stops at L 0.02. Lower its chroma or change its hue.
```

No lightness in range reaches the target. The line ends with what to change, in the config:
usually that entry's `chroma` or `hue`. A dark token stopped at L 0.99 means the dark page is
too light, and its line says to lower `neutral.depth` first. Do what the line says, one change at
a time, and solve again. When every pair that token is on still holds, the line ends "Every pair
still meets WCAG; nothing has to change" instead: the token missed its own target, not WCAG,
and needs no change, even if other lines fail.

### Unmet

```text
### Unmet

- text-muted on surface-0: 2.50:1, needs 4.50:1
- text-muted on surface-1: 2.67:1, needs 4.50:1
- text-muted on surface-2: 2.67:1, needs 4.50:1
```

Every failing pair, one line each. A `solve` with any unmet line writes no files and exits 1.
An `audit` exits 1. Lines read `cannot read <token> value <value>` when a value is not
`oklch(L C H)`, for instance after a hex was pasted in, and `no token named <token>` when a token
is missing from the file.

### JSON

Add `--json` for the same data as one object on stdout: `ok`, then `modes[]`, each with `mode`,
`checked`, `unmet`, `rows[]`, `failures[]`, `failureLines[]` and `clampedLines[]`, the lines
above word for word. Each row carries `achieved`, the raw ratio, and `achievedText`, the
Achieved cell: quote `achievedText`, which is floored, never a rounded `achieved`. `solve` adds
`files[]`, the paths written. Invalid input with `--json` prints
`{ "ok": false, "errors": [{ "path", "got", "expected", "hint" }] }` and exits 2.

## The tokens

`surface-0` to `surface-2`, `text-primary`, `text-secondary`, `text-muted`, `border`,
`border-strong`, `on-accent`, four per product (`accent-<key>`, `-hover`, `-muted`,
`-on-muted`) and two per semantic role (`<key>-fg`, `<key>-bg`), in each theme. Use them as
`var(--accent-app)` and so on.

In the light theme `surface-1` and `surface-2` are both white, by design, so a raised layer there
needs a border or shadow; the dark theme steps all three. `accent-<key>-on-muted` often equals
`-hover`: its solve starts at the hover lightness and keeps it when that already passes. Neither
is a bug.

## A worked solve

The user has one product, "App", with the brand colour `#2563eb`, and wants tokens in `tokens/`.
Output below is the CLI's, unedited.

### 1. Config

```sh
oklch-solver init --brand 'app=#2563eb'
```

`init` reads the brand colour exactly as `fit` does. `oklch-solver fit '#2563eb' --against
'#ffffff' --json` gives the same reading in `before`:

```json example-fit
"before": { "css": "oklch(0.5461 0.2152 262.88)", "l": 0.5461, "c": 0.2152, "h": 262.88, "ratio": 5.169639380421437, "ratioText": "5.16:1" }
```

So the product's `hue` is 262.88, its `chroma` 0.2152 and its `lightness` 0.5461, and the greys
take the brand hue. `oklch-solver.json`, as `init` wrote it:

```json example-config
{
  "$schema": "https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/config.schema.json",
  "neutral": { "hue": 262.88, "chroma": 0.012, "depth": 0.18 },
  "products": [
    { "key": "app", "name": "App", "hue": 262.88, "chroma": 0.2152, "lightness": 0.5461 }
  ],
  "semantics": [
    { "key": "success", "label": "Success", "hue": 152, "chroma": 0.13 },
    { "key": "warning", "label": "Warning", "hue": 72, "chroma": 0.11 },
    { "key": "danger", "label": "Danger", "hue": 26, "chroma": 0.185 },
    { "key": "info", "label": "Info", "hue": 265, "chroma": 0.03 }
  ]
}
```

### 2. Solve

```sh
oklch-solver solve oklch-solver.json --out tokens
```

Exit code 0. Standard output:

```text example-solve
## light: 34 of 34 constraints hold across 21 tokens

| Token | Tightest against | Needs | Achieved | Solve |
| --- | --- | --- | --- | --- |
| text-primary | surface-0 | 4.50:1 | 12.00:1 | target 12:1 |
| text-secondary | surface-0 | 4.50:1 | 7.00:1 | target 7:1 |
| text-muted | surface-0 | 4.50:1 | 4.60:1 | target 4.6:1 |
| success-fg | success-bg | 4.50:1 | 4.60:1 | target 4.6:1 |
| warning-fg | warning-bg | 4.50:1 | 4.60:1 | target 4.6:1 |
| danger-fg | danger-bg | 4.50:1 | 4.60:1 | target 4.6:1 |
| info-fg | info-bg | 4.50:1 | 4.60:1 | target 4.6:1 |
| on-accent | accent-app | 4.50:1 | 5.16:1 | fixed |
| accent-app | surface-0 | 4.50:1 | 4.85:1 | kept as given |
| accent-app-on-muted | accent-app-muted | 4.50:1 | 6.35:1 | target 4.6:1 |
| border-strong | surface-0 | 3.00:1 | 3.05:1 | target 3.05:1 |

Wrote:
- tokens/tokens.css
```

`accent-app` is `kept as given`: the brand colour reads 4.5:1 or more on every surface and under
white `on-accent` text, so it ships as `fit` read it, `oklch(0.5461 0.2152 262.88)`. Say "kept",
not "exact": `oklch()` to four decimals can differ from the hex by one in a channel. Had it
fallen short, the row would say `target 4.6:1` and it would have moved only as far as it had to.

### 3. What was written

`tokens/tokens.css` starts:

```css
/*
 * Generated by oklch-solver. Edit the config and re-run `oklch-solver solve`, not this file.
 * Every colour value lives here. Other outputs (tokens.tailwind.css) bind to these
 * properties with var() and hold no colours, so ship this file with them.
 * Light theme on :root.
 */

:root {
  color-scheme: light;
  --surface-0: oklch(0.978 0.004 262.88);
  --surface-1: oklch(1 0 262.88);
  --surface-2: oklch(1 0 262.88);
```

### 4. Reply to the user

Paste the report as it is, then one or two sentences: where the file is, that it is imported
once at the root of the styles, and that changes go through the config, never an edit to
`tokens.css`.
