# @polykinesis/oklch-solver

A constraint solver over OKLCH. Give it a hue and a chroma for each colour; it computes the
lightness that satisfies WCAG 2.2 contrast against every background the colour may sit on,
emits each token as an `oklch()` string, and audits those strings with independent maths.

Zero runtime dependencies. No DOM, no I/O, no hex. Node 22.13 or later, ESM only.

This is the maths under the [`oklch-solver` CLI](https://github.com/Polykinesis/oklch-solver/tree/main/packages/cli#readme)
and the [lite skill](https://github.com/Polykinesis/oklch-solver#readme). Most people want
one of those. Use the library directly when you are building your own tooling on top of it.

```sh
npm install @polykinesis/oklch-solver
```

## Build and audit a token set

```ts
import { audit, buildTokens, getToken } from '@polykinesis/oklch-solver';
import type { SolverConfig } from '@polykinesis/oklch-solver';

const config: SolverConfig = {
  neutral: { hue: 263, chroma: 0.012, depth: 0.18 },
  products: [{ key: 'app', name: 'App', hue: 263, chroma: 0.215 }],
  semantics: [],
};

const light = buildTokens(config, 'light');

getToken(light, 'accent-app').css;
// 'oklch(0.5584 0.215 263)'

light.outcomes.get('accent-app');
// { kind: 'satisfied', color: { l: 0.5584, c: 0.215, h: 263 }, required: 4.6, achieved: 4.6016… }

const result = audit(light, config);
// { mode: 'light', checked: 18, failures: [] }
```

`buildTokens` returns a `TokenSet`: `mode`, a `Map` of name to `Token` (`name`, `color`,
`css`), and `outcomes`, a `Map` of name to `TokenOutcome` for every token that was solved or
kept rather than placed. `audit` re-derives every constraint from each token's `css` string and
returns how many it checked and which failed. Thirteen tokens and eighteen constraints here;
with no semantic roles, a single product. The default config in `defaultConfig` (three
products, four roles) gives 29 tokens and 46 constraints per theme.

```ts
import { describeFailure } from '@polykinesis/oklch-solver';

for (const failure of result.failures) console.log(describeFailure(failure));
// 'text-muted on surface-0: 2.50:1, needs 4.5:1'
// 'App on its tint: no token named accent-app-on-muted'
// 'Label on App: cannot read on-accent value #ffffff'
```

## Keep a brand colour

Give a product its brand colour's own `lightness` and the accent keeps it, put on the emission
lattice, wherever it already reads 4.5:1 against every surface and under `on-accent`. Where it
does not, it is solved starting from that lightness, so it moves only as far as it must. Each
theme decides on its own:

```ts
const brand: SolverConfig = {
  ...config,
  products: [{ key: 'app', name: 'App', hue: 262.88, chroma: 0.2152, lightness: 0.5461 }],
};

buildTokens(brand, 'light').outcomes.get('accent-app');
// { kind: 'kept', color: { l: 0.5461, c: 0.2152, h: 262.88 }, required: 4.5, achieved: 4.8519… }
buildTokens(brand, 'dark').outcomes.get('accent-app');
// { kind: 'satisfied', color: { l: 0.6472, c: 0.1879, h: 262.88 }, required: 4.6, achieved: 4.6018… }
```

A kept colour's `required` is WCAG's 4.5, not a solve target: there is no headroom, because the
colour is the brand's own. `accent-<key>-hover` and `-on-muted` derive from it as from a solved
accent. Without `lightness`, the accent is solved from the usual start, and the set is the
same as before the field existed.

## Solve one colour

`solve` is what `buildTokens` calls per token. Give it the colour's hue and chroma, the
backgrounds it must work on, the ratio to clear and where to start, and it walks lightness
until the worst ratio across the backgrounds clears the target.

```ts
import { auditContrast, formatOklch, solve, SOLVE_TARGETS } from '@polykinesis/oklch-solver';

const white = { l: 1, c: 0, h: 0 };
const outcome = solve({
  hue: 254.62,
  chroma: 0.1433,
  backgrounds: [white],
  required: SOLVE_TARGETS.foreground, // 4.6
  mode: 'light', // walk darker; 'dark' walks lighter
  start: 0.7137,
});

outcome;
// { kind: 'satisfied', color: { l: 0.5642, c: 0.1433, h: 254.62 }, required: 4.6, achieved: 4.6000… }
formatOklch(outcome.color);
// 'oklch(0.5642 0.1433 254.62)'
auditContrast(outcome.color, white);
// 4.6000…
```

There are two outcomes and no third:

- `satisfied`: `color` clears `required` against every background.
- `clamped`: no lightness in the search range (`LIGHTNESS_MIN` 0.02 to `LIGHTNESS_MAX` 0.99)
  clears it. `color` sits at `lightnessBound` with chroma already fitted, and `achieved` is
  the best ratio found. The CLI's `fit` turns this into "lower the chroma or change the hue".

Grade a solved colour with `auditContrast`, not `contrastRatio`. The two deliberately take
different routes from OKLab to linear sRGB; a check that reuses the solver's transform proves
nothing.

## How the solve works

```text
  config entry          one foreground token            every token in the set
  { hue, chroma }  -->  walk L from a start point  -->  Token { name, color, css }
                        until the worst ratio over
                        all backgrounds clears the
                        target; fit chroma to sRGB
                                                            |
                                       audit re-parses each css string <--
                                       and re-derives every constraint
                                       with separate colour maths
                                                            |
                                                            v
                                       AuditResult { checked, failures }
```

- **Lightness is the only free variable.** Hue is kept. Chroma is the requested value or the
  largest value at or below it that stays inside sRGB at that lightness (`fitChroma`).
- **Values are quantized before they are checked.** Lightness to 4 decimals, chroma to 4
  (floored), hue to 2. The audit reads the quantized `css` string, so a solve that reached
  4.5001 in float and serialised below 4.5 fails, correctly.
- **Targets carry headroom.** `SOLVE_TARGETS` (`foreground` 4.6, `borderStrong` 3.05, and 12
  and 7 for the primary and secondary text ramp) sit above `WCAG` (`text` 4.5, `nonText` 3.0),
  so a value re-rounded downstream still passes. The audit holds every pair to `WCAG`.
- **Dark mode is not inverted light mode.** `mode` picks the walk direction and separate
  start points; `neutral.depth` is the dark page lightness, in the same 0 to 1 units.

## What a token set contains

Nine fixed tokens, four per product, two per semantic role:

| Tokens | How they are set |
| --- | --- |
| `surface-0`, `surface-1`, `surface-2` | Placed: page, raised and card levels. Dark mode steps all three up from `neutral.depth`, tinted with `neutral.hue`. Light mode tints only `surface-0`; `surface-1` and `surface-2` are both white, by design, so a raised layer there needs a border or shadow. |
| `text-primary`, `text-secondary`, `text-muted` | Solved to 12, 7 and 4.6 against all three surfaces. |
| `border` | Placed, decorative, no constraint. |
| `border-strong` | Solved to 3.05 against all three surfaces. |
| `on-accent` | Fixed: white in light mode, `surface-0` in dark; audited at 4.5 on every accent and hover. |
| `accent-<key>` | Solved to 4.6 against all three surfaces, so it works as text. With `lightness`, kept as given where it reads 4.5 against the surfaces and `on-accent`. |
| `accent-<key>-hover` | Placed relative to the accent. |
| `accent-<key>-muted` | Placed tint. |
| `accent-<key>-on-muted` | Solved to 4.6 against the muted tint, starting from the hover lightness. A solve that already passes where it starts stays there, so this often equals the hover value. |
| `<key>-fg` | Solved to 4.6 against `<key>-bg` and all three surfaces. |
| `<key>-bg` | Placed tint. |

`productTokenNames(key)` and `semanticTokenNames(key)` return these names typed, so a caller
never spells them. `constraintsFor(config)` returns every constraint the audit will check,
each with a stable `id`, a user-facing `label`, and the `required` ratio.

## API

| Export | Purpose |
| --- | --- |
| `buildTokens(config, mode)` | Solve a whole `TokenSet` for `'light'` or `'dark'`. |
| `audit(set, config)` | Re-derive every constraint from the emitted strings. |
| `describeFailure(failure)` | One sentence per `AuditFailure`. |
| `constraintsFor(config)` | The constraints `audit` checks, derived from the config. |
| `solve(request)` | One colour against a set of backgrounds. |
| `fitChroma(l, c, h)`, `fitColor(l, c, h)` | Largest in-gamut chroma; a quantized, in-gamut colour. |
| `auditContrast(a, b)` | WCAG contrast by the audit's own transform. Use this to verify. |
| `contrastRatio(a, b)`, `relativeLuminance(rgb)`, `oklchToLinearSrgb(c)`, `isInGamut(c)` | The solver's transform. |
| `formatOklch(c)`, `parseEmittedOklch(css)` | To and from the emitted `oklch(L C H)` form. |
| `quantizeLightness`, `floorChroma`, `quantizeHue`, and the `*_DECIMALS` constants | The emission lattice. |
| `getToken(set, name)` | A token, or a thrown error: a missing name is a programmer error. |
| `productTokenNames(key)`, `semanticTokenNames(key)` | Typed token names per product and role. |
| `SOLVE_TARGETS`, `WCAG`, `LIGHTNESS_MIN`, `LIGHTNESS_MAX` | The numbers above. |
| `defaultConfig` | Three products, four roles. What the CLI's `init` writes. |

Types: `SolverConfig`, `NeutralInput`, `ProductInput`, `SemanticInput`, `Mode`, `Oklch`,
`LinearRgb`, `Token`, `TokenSet`, `SolveRequest`, `SolveOutcome`, `KeptOutcome`,
`TokenOutcome`, `AuditResult`, `AuditFailure`, `Constraint`, `ConstraintKind`, and the
token-name template types.

The library does not validate its input; `chroma` above 0.4 or a `key` that is not a slug
produces a set that is wrong rather than an error, and two products with the same `key`
overwrite each other's tokens. The CLI's config schema rejects all of these before they reach
it. There is no hex conversion in either direction; that belongs at the boundary, which is
where the CLI does it.

## Licence

MIT, © Polykinesis Ltd. Source, decisions and issues:
[github.com/Polykinesis/oklch-solver](https://github.com/Polykinesis/oklch-solver).
