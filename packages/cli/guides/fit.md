# oklch-solver fit: read one colour against one background

`oklch-solver fit '<colour>' --against '<background>' [options]` reads a colour, hex or
`oklch()`, and its contrast ratio against one background, by the same maths as the audit. Quote
both, or the shell drops the `#`. Below, `oklch-solver` stands for the full command your skill
runs it with.

Never work out contrast, lightness or OKLCH yourself, not even for one colour: run this and quote
what it prints.

- `--ratio <n>`: the ratio to check against, 4.5 by default. 3 for large text and for borders,
  focus rings and icons that carry meaning (WCAG 1.4.11).
- `--json`: the reading as one object.

Without a key, `fit` reads; it never moves the colour. Moving the colour's lightness until it
clears the ratio, and printing the fitted value, is the paid `oklch-solver` skill's, and needs
its key. Given a key it checks it, so a refused key stops `fit` (exit 4) rather than falling
back to reading.

## Reading it

```sh
oklch-solver fit '#60a5fa' --against '#ffffff' --json
```

```json example-read
{
  "ok": false,
  "given": "#60a5fa",
  "against": "#ffffff",
  "required": 4.5,
  "before": {
    "css": "oklch(0.7137 0.1433 254.62)",
    "l": 0.7137,
    "c": 0.1433,
    "h": 254.62,
    "ratio": 2.54276611060827,
    "ratioText": "2.54:1"
  },
  "keyRequired": "after, movedBy and result need a key from the paid oklch-solver skill"
}
```

- `before.css` is the colour as `oklch()`, to four decimals; `before.l`, `before.c` and
  `before.h` are its lightness, chroma and hue, as a config takes them (`oklch-solver help init`).
- `before.ratioText` is the ratio, floored to two places as every report floors it: 5.1696 is
  5.16:1, never 5.17:1. Quote it, never a rounded `before.ratio`.
- `ok` and the exit code say whether the colour as given clears `--ratio`: exit `0` it does, `1`
  it does not. When the reading is all you need, ignore the exit code and the `keyRequired` line.
- Exit `2`: a colour or option it cannot use, with what it expected. Exit `3`: a bug in the CLI.

Without `--json` it prints the same reading as text: the colour as `oklch()` and its ratio on the
`before` line, then whether it clears the ratio as given.
