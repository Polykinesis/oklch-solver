# The config file

`oklch-solver init` writes this. It is JSON, checked against a schema before anything is
solved. The schema for editors is at
`https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@0.1.0/schema/config.schema.json`,
and `init` puts that URL in `$schema`.

The config holds hues and chromas. The solver chooses every lightness so that contrast holds,
with one exception: a product may give its brand colour's own `lightness`, which is kept where
it already passes.

## Fields

| Field | Type | Range | Meaning |
| --- | --- | --- | --- |
| `$schema` | string | optional | Editor schema pointer. Ignored by the solver. |
| `neutral.hue` | number | 0 to 360 | Hue of the greys: surfaces, text, borders. Set to the main brand hue for a tint. |
| `neutral.chroma` | number | 0 to 0.4 | How tinted the greys are. 0.012 is a faint tint; 0 is pure grey. |
| `neutral.depth` | number | 0 to 1 | Dark-theme page lightness. Unused by a light-only solve; leave it at 0.18. |
| `products[].key` | slug | | Names the tokens: `accent-<key>`, `accent-<key>-hover`, `accent-<key>-muted`, `accent-<key>-on-muted`. |
| `products[].name` | string | not empty | Shown in audit failure lines. |
| `products[].hue` | number | 0 to 360 | The brand hue. |
| `products[].chroma` | number | 0 to 0.4 | The brand chroma. Fitted down to sRGB if too high for a lightness. |
| `products[].lightness` | number | 0 to 1, optional | The brand colour's own lightness, `fit`'s `before.l`. Kept as given where it reads 4.5:1 on every surface and under `on-accent`; otherwise solved from here, moving only as far as it must. |
| `semantics[].key` | slug | | Names the tokens: `<key>-fg`, `<key>-bg`. |
| `semantics[].label` | string | not empty | Shown in audit failure lines. |
| `semantics[].hue` | number | 0 to 360 | Hue of the role, e.g. 152 green for success. |
| `semantics[].chroma` | number | 0 to 0.4 | Chroma of the role. |

A **slug** is lowercase letters and digits with single hyphens between them: `app`,
`docs-site`. No other keys are allowed anywhere; a misspelt key is an error, not ignored.

Every key must emit token names no other entry emits. A product `app` and a product
`app-hover` collide on `accent-app-hover`, so the second is rejected with a message
naming the token.

## Units, and the errors that catch mistakes

- **Chroma is real OKLCH chroma**, about 0 to 0.37 in sRGB. Not thousandths, not percent.
  A chroma above 1 is rejected with a hint to divide by 1000.
- **Hue is a number in degrees**, not a colour. A hex string in `hue` is rejected with a
  hint to read the hue with `fit`. `init --brand 'app=#2563eb'` reads it for you
  (SKILL.md, Workflow 1, step 2).
- **Depth and lightness are 0 to 1**, not percent. Above 1 is rejected with a hint to divide
  by 100.

Errors print one per line with a path into the file:

```
error: oklch-solver.json: neutral.chroma: got 12, expected a number of at most 0.4
  hint: Chroma is real OKLCH chroma, not thousandths. Divide by 1000.
error: oklch-solver.json: products[0].key: got "App", expected a slug: lowercase letters and digits, single hyphens between them
```

## Default

What `init` writes, apart from `$schema`. The three products are placeholders to replace.
With `--brand key=colour` (repeatable), `init` writes one product per brand instead, each
colour read as `fit` reads it, and sets `neutral.hue` to the first brand's hue (a grey brand
has none, so the default stays). With `--detect`, it also sets `darkSelector` for class-based
dark mode, and `tailwind` for shadcn/ui on Tailwind 4 only; neither changes a light solve.

```json
{
  "neutral": { "hue": 265, "chroma": 0.012, "depth": 0.18 },
  "products": [
    { "key": "north", "name": "North", "hue": 254, "chroma": 0.15 },
    { "key": "east", "name": "East", "hue": 252, "chroma": 0.07 },
    { "key": "south", "name": "South", "hue": 318, "chroma": 0.12 }
  ],
  "semantics": [
    { "key": "success", "label": "Success", "hue": 152, "chroma": 0.13 },
    { "key": "warning", "label": "Warning", "hue": 72, "chroma": 0.11 },
    { "key": "danger", "label": "Danger", "hue": 26, "chroma": 0.185 },
    { "key": "info", "label": "Info", "hue": 265, "chroma": 0.03 }
  ]
}
```
