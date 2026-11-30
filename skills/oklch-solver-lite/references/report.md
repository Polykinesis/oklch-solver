# Reading the report

`solve` and `audit` print the same report: one section per theme, a table, and lists of
anything that did not pass. Paste it unchanged; the numbers are the evidence. `check` prints
its own, described in `check.md`.

## Heading

```
## light: 34 of 34 constraints hold across 21 tokens
```

How many contrast constraints were checked, how many hold, and how many tokens were read.
Every number is re-derived from the emitted `oklch()` strings, not taken from the solver.

## Table

One row per foreground token, showing the pair it holds with the least margin.

| Column | Meaning |
| --- | --- |
| Token | The foreground token. |
| Tightest against | The background it is closest to failing on. It is checked against all of them. |
| Needs | The WCAG 2.2 threshold: 4.5 for text (1.4.3), 3.0 for `border-strong` (1.4.11). |
| Achieved | The ratio as emitted. Floored to two places, so it never reads as a pass it is not. |
| Solve | `target N:1`: solved to N, which carries headroom above Needs so a re-rounded value still passes. `kept as given`: a product's brand colour, given with its `lightness`, which passes as it is. `fixed`: held at a designed value, such as white `on-accent`. `clamped at L x`: see below. `solve` only; `audit` has no record of how a file was made. |

`text-primary` and `text-secondary` targets of 12 and 7 are not accessibility numbers.
They separate primary from secondary from muted text by eye.

`border` (not `border-strong`) is decorative and has no contrast constraint, so it has no
row.

## Clamped

```
### Clamped

- accent-app could not reach its 4.6:1 target by moving lightness. It stops at L 0.02. Lower its chroma or change its hue.
```

No lightness in range reaches the target. The line ends with what to change: in a light
theme, that entry's `chroma` or `hue` in the config. Do that and solve again. When every
pair that token is on still holds, the line ends "Every pair still meets WCAG; nothing has to
change" instead: the token missed its own target, not WCAG, and needs no change, even if
other lines fail.

## Unmet

```
### Unmet

- text-muted on surface-0: 2.50:1, needs 4.50:1
- text-muted on surface-1: 2.67:1, needs 4.50:1
- text-muted on surface-2: 2.67:1, needs 4.50:1
```

Every failing pair, one line each. A `solve` with any unmet line writes no files and
exits 1. An `audit` exits 1. Lines read `cannot read <token> value <value>` when a value is
not `oklch(L C H)`, for instance after a hex was pasted in, and `no token named <token>`
when a token is missing from the file.

## JSON

Add `--json` for the same data as one object on stdout: `ok`, then `modes[]`, each with
`mode`, `checked`, `unmet`, `rows[]`, `failures[]`, `failureLines[]` and `clampedLines[]`,
the lines above word for word. Each row carries `achieved`, the raw ratio, and
`achievedText`, the Achieved cell: quote `achievedText`, which is floored, never a rounded
`achieved`. `solve` adds `files[]`, the paths written. Invalid input with `--json` prints
`{ "ok": false, "errors": [{ "path", "got", "expected", "hint" }] }` and exits 2.
