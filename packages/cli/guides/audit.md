# oklch-solver audit: re-check a tokens.css

`oklch-solver audit <tokens.css> <config>` re-reads every value in a `tokens.css` that `solve`
wrote and grades every constraint the config implies, in each theme the file holds. Run it when
the user asks whether their tokens pass, after anyone edits `tokens.css` by hand, and in CI, where
exit 1 fails the build. Below, `oklch-solver` stands for the full command your skill runs it with.

It is free and writes nothing. It prints the same report as `solve`, without the Solve column;
how to read it: `oklch-solver help solve`.

Exit codes: `0` every constraint holds; `1` a constraint is unmet, or the stylesheet's wiring is
wrong; `2` a file or argument cannot be used; `3` a bug in the CLI.

## What it reads

- Values must be `oklch(L C H)`, as `solve` writes them. A value that is not, such as a hex
  pasted in by hand, is reported as `cannot read <token> value <value>`. That is not the same as
  the colour failing: say which it is.
- A token the config needs but the file lacks is reported as `no token named <token>`.
- Custom properties are read only under `:root` and the config's `darkSelector`. Any other
  block that declares them is refused with exit 2; when it is the other dark selector, the hint
  gives the `darkSelector` line to set in the config.

To repair, edit the config and solve again; never hand-tune values in `tokens.css`. If a value
was edited to keep a brand colour as given, see "The brand colour" in your skill.

## A palette the solver did not write

`audit` grades only a `tokens.css` that `solve` wrote, against the config that produced it. If
there is no `oklch-solver.json`, or the stylesheet uses its own token names (a shadcn theme, a
hand-made palette), use `pairs` and `check` instead (`oklch-solver help check`), and never
present the audit's missing or unreadable tokens as contrast failures.

## --stylesheet: the wiring

`audit` proves `tokens.css` is untouched, but the page shows what the cascade applies.
`--stylesheet <file.css>` also reads the project's stylesheet and checks that:

- it imports `tokens.css` (and `tokens.tailwind.css`, when there is one), after Tailwind and in
  that order;
- it declares none of the properties those files declare, since its own value would win.

Each problem is a line under its own section, with the line and block:

```text
## stylesheet: app.css

### Unmet

- app.css line 4, :root: declares --surface-0, which tokens.css declares. The stylesheet's value wins, so the page does not show what the audit graded. Delete it.
- app.css does not import tokens/tokens.css, so none of the solved colours reach the page.
```

Fix exactly what each line says and run it again. `--json` adds `stylesheet`, with `file`, `ok`
and `failureLines[]`, beside `modes[]`.
