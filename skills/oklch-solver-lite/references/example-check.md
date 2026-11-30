# A complete check

The user asks whether their shadcn project's colours pass. Output below is the CLI's,
unedited. `oklch-solver` stands for
`npx --yes --package @polykinesis/oklch-solver-cli@0.1.0 oklch-solver`.

## 1. The stylesheet

The colours are in `app/globals.css`, light on `:root` and dark on `.dark`, as shadcn writes
them. Shown here as a short file; a real one has more properties, and only the paired ones
matter.

```css
@import "tailwindcss";

@custom-variant dark (&:is(.dark *));

:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
}

.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.269 0 0);
  --muted-foreground: oklch(0.708 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
}
```

## 2. The pairs

From the components: body and card text, the primary button, muted text on cards and in
`bg-muted` tab lists, form errors in `text-destructive`, and the input's border. `--border`
is left out: it draws card edges and dividers, which WCAG sets no ratio. Written to
`pairs.json` beside the stylesheet:

```json
{
  "$schema": "https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/pairs.schema.json",
  "themes": [
    { "name": "light", "selector": ":root" },
    { "name": "dark", "selector": ".dark" }
  ],
  "pairs": [
    { "label": "Body text", "foreground": "--foreground", "background": "--background", "kind": "text" },
    { "label": "Card text", "foreground": "--card-foreground", "background": "--card", "kind": "text" },
    { "label": "Primary button", "foreground": "--primary-foreground", "background": "--primary", "kind": "text" },
    { "label": "Muted text on card", "foreground": "--muted-foreground", "background": "--card", "kind": "text" },
    { "label": "Muted text on muted", "foreground": "--muted-foreground", "background": "--muted", "kind": "text" },
    { "label": "Form error", "foreground": "--destructive", "background": "--background", "kind": "text" },
    { "label": "Input border", "foreground": "--input", "background": "--background", "kind": "non-text" }
  ],
  "ignore": [
    { "property": "--border", "reason": "Card edges and dividers, which WCAG sets no ratio." }
  ]
}
```

## 3. Check

```sh
oklch-solver check app/globals.css pairs.json
```

Exit code 1. Standard output:

```
## light: 5 of 7 pairs hold

| Pair | Foreground | Background | Needs | Achieved |
| --- | --- | --- | --- | --- |
| Body text | --foreground oklch(0.145 0 0) | --background oklch(1 0 0) | 4.50:1 | 19.79:1 |
| Card text | --card-foreground oklch(0.145 0 0) | --card oklch(1 0 0) | 4.50:1 | 19.79:1 |
| Primary button | --primary-foreground oklch(0.985 0 0) | --primary oklch(0.205 0 0) | 4.50:1 | 17.15:1 |
| Muted text on card | --muted-foreground oklch(0.556 0 0) | --card oklch(1 0 0) | 4.50:1 | 4.73:1 |
| Muted text on muted | --muted-foreground oklch(0.556 0 0) | --muted oklch(0.97 0 0) | 4.50:1 | 4.33:1 |
| Form error | --destructive oklch(0.577 0.245 27.325) | --background oklch(1 0 0) | 4.50:1 | 4.76:1 |
| Input border | --input oklch(0.922 0 0) | --background oklch(1 0 0) | 3.00:1 | 1.25:1 |

### Unmet

- Muted text on muted: 4.33:1, needs 4.50:1
- Input border: 1.25:1, needs 3.00:1

## dark: 6 of 7 pairs hold

| Pair | Foreground | Background | Needs | Achieved |
| --- | --- | --- | --- | --- |
| Body text | --foreground oklch(0.985 0 0) | --background oklch(0.145 0 0) | 4.50:1 | 18.95:1 |
| Card text | --card-foreground oklch(0.985 0 0) | --card oklch(0.205 0 0) | 4.50:1 | 17.15:1 |
| Primary button | --primary-foreground oklch(0.205 0 0) | --primary oklch(0.922 0 0) | 4.50:1 | 14.22:1 |
| Muted text on card | --muted-foreground oklch(0.708 0 0) | --card oklch(0.205 0 0) | 4.50:1 | 6.90:1 |
| Muted text on muted | --muted-foreground oklch(0.708 0 0) | --muted oklch(0.269 0 0) | 4.50:1 | 5.82:1 |
| Form error | --destructive oklch(0.704 0.191 22.216) | --background oklch(0.145 0 0) | 4.50:1 | 6.84:1 |
| Input border | --input oklch(1 0 0 / 15%) | --background oklch(0.145 0 0) | 3.00:1 | 1.47:1 |

### Unmet

- Input border: 1.47:1, needs 3.00:1

## Notes

- app/globals.css imports "tailwindcss", which check does not read; properties declared only there count as missing.
- --destructive in light is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.
- --destructive in dark is oklch() outside sRGB. It is graded as written; the browser clips it, so the painted ratio may differ.
- --input in dark is translucent (15%). Each pair grades it as painted on that pair's background.
```

## 4. Reply to the user

Paste the report as it is, then say what fails, in a sentence or two:

> Two pairs miss WCAG 2.2: muted text on `bg-muted` in light, at 4.33:1 where text needs
> 4.5:1, and the input border in both themes, at 1.25:1 and 1.47:1 where a field's border
> needs 3:1. The dark border is translucent, so it is graded as painted on the page. The rest
> hold.

Then the ways to repair, without picking new values yourself: `check --fix` in the paid
`oklch-solver` skill solves new values into a copy beside the stylesheet and grades the copy
again; or the user changes the values and you run `check` again; or Workflow 1 solves a new
palette from their brand colour.
