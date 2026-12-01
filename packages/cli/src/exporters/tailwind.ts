/**
 * `tokens.tailwind.css`: Tailwind v4 bindings, and no colours; those live in `tokens.css`.
 *
 * `@theme inline` makes each utility emit `var(--surface-0)` itself rather than a
 * reference to a theme variable resolved at `:root`, so a dark-theme switch further down
 * the tree still reaches it. That is the pattern Tailwind documents for runtime theme
 * variables.
 *
 * Two name sets, chosen by the config's `tailwind.names`:
 *
 * - `short` binds each token under a short name: `text-fg`, `border-line`,
 *   `bg-accent-<product>`, `text-<semantic>`, `bg-<semantic>-subtle`.
 * - `shadcn` writes shadcn/ui's own variables (`--background`, `--muted`, ...) as aliases
 *   of tokens, per theme, the way shadcn's globals.css does, and binds them under shadcn's
 *   utility names. The bare variables matter: shadcn's charts read `var(--chart-1)`
 *   directly. Every pair shadcn's components draw from solid colours lands on a pair the
 *   audit grades, in each theme; tailwind.test.ts holds that. Translucent states such as
 *   `bg-destructive/10` are not graded by anything.
 *
 * Every alias is declared in both theme blocks, even where the token is the same: a custom
 * property's `var()` is resolved where it is declared and inherited resolved, so a dark
 * block further down the tree must redeclare it to pick up the dark token.
 *
 * With shadcn names, a comment says what the ring reaches as shadcn's components paint it,
 * translucent (`ring-ring/50`), and drawn solid, on these tokens, and gives the rule that
 * draws it solid (ADR-0018). The values do not change for it, and the rule is not written
 * as CSS: it goes in the buyer's own stylesheet, with their consent.
 */
import type { Mode, Oklch, TokenSet } from '@polykinesis/oklch-solver';
import {
  WCAG,
  parseEmittedOklch,
  productTokenNames,
  semanticTokenNames,
} from '@polykinesis/oklch-solver';
import type { CliConfig, ConfigError, ParseResult } from '../config.ts';
import { focusRuleCss, shadcn } from '../libraries/shadcn.ts';
import { paintedRatio } from '../painted-solve.ts';
import { percent, ratio } from '../report.ts';

/** Who claims a name, so a clash can point at the config entry to change. */
type Owner =
  | { readonly kind: 'fixed' }
  | { readonly kind: 'product'; readonly index: number; readonly key: string }
  | { readonly kind: 'semantic'; readonly index: number; readonly key: string };

/** One `--color-<name>` binding and the custom property it reads. */
export interface ThemeBinding {
  readonly name: string;
  /** A token, or for shadcn names one of the aliases. */
  readonly reads: string;
  readonly owner: Owner;
}

/** One shadcn variable and the token it aliases in each theme. */
export interface Alias {
  readonly name: string;
  readonly light: string;
  readonly dark: string;
}

export interface TailwindBindings {
  /** Empty for short names. */
  readonly aliases: readonly Alias[];
  readonly theme: readonly ThemeBinding[];
}

const MODE_ORDER: readonly Mode[] = ['light', 'dark'];

/** The tokens every set holds. Product and semantic tokens come from the library's namers. */
const FIXED_TOKENS = [
  'surface-0',
  'surface-1',
  'surface-2',
  'text-primary',
  'text-secondary',
  'text-muted',
  'border',
  'border-strong',
  'on-accent',
] as const;

/** Short name to token, for the tokens every set holds. */
const SHORT_FIXED: readonly (readonly [string, string])[] = [
  ['fg', 'text-primary'],
  ['fg-secondary', 'text-secondary'],
  ['fg-muted', 'text-muted'],
  ['surface-0', 'surface-0'],
  ['surface-1', 'surface-1'],
  ['surface-2', 'surface-2'],
  ['line', 'border'],
  ['line-strong', 'border-strong'],
  ['on-accent', 'on-accent'],
];

/** shadcn's chart palette has five slots. */
const CHART_SLOTS = 5;

/** How each product variant is suffixed, after `accent-<key>` or `brand-<key>`. */
const PRODUCT_SUFFIX = {
  base: '',
  hover: '-hover',
  muted: '-muted',
  onMuted: '-on-muted',
} as const;

/**
 * The bindings a config asks for, or the clashes that stop them: two entries claiming one
 * utility name, or, with shadcn names, a token sharing a name with one of shadcn's
 * variables, which the alias would overwrite.
 */
export function tailwindBindings(config: CliConfig): ParseResult<TailwindBindings> {
  const theme: ThemeBinding[] = [];
  const fixed: Owner = { kind: 'fixed' };
  const bind = (name: string, reads: string, owner: Owner) => {
    theme.push({ name, reads, owner });
  };

  let aliases: Alias[] = [];
  const settings = config.tailwind;
  switch (settings.names) {
    case 'short':
      for (const [name, token] of SHORT_FIXED) bind(name, token, fixed);
      config.products.forEach((product, index) => {
        const owner: Owner = { kind: 'product', index, key: product.key };
        for (const token of Object.values(productTokenNames(product.key))) {
          bind(token, token, owner);
        }
      });
      break;
    case 'shadcn':
      aliases = shadcnAliases(config, settings.primary, settings.destructive);
      for (const alias of aliases) bind(alias.name, alias.name, fixed);
      // shadcn's --border means what the token --border means, and has its name: bound
      // directly, never redeclared, which would make it refer to itself.
      bind('border', 'border', fixed);
      config.products.forEach((product, index) => {
        const owner: Owner = { kind: 'product', index, key: product.key };
        const names = productTokenNames(product.key);
        for (const variant of ['base', 'hover', 'muted', 'onMuted'] as const) {
          bind(`brand-${product.key}${PRODUCT_SUFFIX[variant]}`, names[variant], owner);
        }
      });
      break;
  }
  config.semantics.forEach((semantic, index) => {
    const owner: Owner = { kind: 'semantic', index, key: semantic.key };
    const names = semanticTokenNames(semantic.key);
    bind(semantic.key, names.fg, owner);
    bind(`${semantic.key}-subtle`, names.bg, owner);
  });

  const errors = [...themeClashes(theme), ...aliasClashes(config, aliases)];
  return errors.length > 0
    ? { kind: 'invalid', errors }
    : { kind: 'valid', value: { aliases, theme } };
}

/**
 * shadcn's variables, per theme. Surfaces follow shadcn's own levels in each theme rather
 * than one order for both, because in light surface-1 and surface-2 are both white:
 *
 *   light: background and cards white, muted fills surface-0 (shadcn: 1, 1, 0.97)
 *   dark:  background surface-0, cards surface-1, muted fills surface-2 (shadcn: lighter
 *          as it rises)
 *
 * Text and controls are the same in both. `accent` is shadcn's neutral hover fill, so it
 * follows muted rather than taking a brand colour; the brand is primary, ring and the
 * sidebar's primary, as in shadcn.
 */
function shadcnAliases(config: CliConfig, primary: string, destructive: string): Alias[] {
  const p = productTokenNames(primary).base;
  const same = (name: string, token: string): Alias => ({ name, light: token, dark: token });
  const charts = [
    ...config.products.map((product) => productTokenNames(product.key).base),
    ...config.semantics.map((semantic) => semanticTokenNames(semantic.key).fg),
  ].slice(0, CHART_SLOTS);

  return [
    { name: 'background', light: 'surface-1', dark: 'surface-0' },
    same('foreground', 'text-primary'),
    same('card', 'surface-1'),
    same('card-foreground', 'text-primary'),
    same('popover', 'surface-1'),
    same('popover-foreground', 'text-primary'),
    same('primary', p),
    same('primary-foreground', 'on-accent'),
    { name: 'secondary', light: 'surface-0', dark: 'surface-2' },
    same('secondary-foreground', 'text-primary'),
    { name: 'muted', light: 'surface-0', dark: 'surface-2' },
    same('muted-foreground', 'text-muted'),
    { name: 'accent', light: 'surface-0', dark: 'surface-2' },
    same('accent-foreground', 'text-primary'),
    same('destructive', semanticTokenNames(destructive).fg),
    // shadcn's input is a control boundary, so it takes the token graded at 3:1.
    same('input', 'border-strong'),
    same('ring', p),
    ...charts.map((token, i) => same(`chart-${String(i + 1)}`, token)),
    { name: 'sidebar', light: 'surface-0', dark: 'surface-1' },
    same('sidebar-foreground', 'text-primary'),
    same('sidebar-primary', p),
    same('sidebar-primary-foreground', 'on-accent'),
    { name: 'sidebar-accent', light: 'surface-1', dark: 'surface-2' },
    same('sidebar-accent-foreground', 'text-primary'),
    same('sidebar-border', 'border'),
    same('sidebar-ring', p),
  ];
}

function describeOwner(owner: Owner): string {
  switch (owner.kind) {
    case 'fixed':
      return 'oklch-solver';
    case 'product':
      return `product "${owner.key}"`;
    case 'semantic':
      return `semantic "${owner.key}"`;
  }
}

function errorAt(owner: Owner, hint: string, expected: string): ConfigError {
  switch (owner.kind) {
    case 'fixed':
      // Two of this module's own names clashing is a bug here, not in a config.
      throw new Error(`Two fixed Tailwind names clash: ${hint}`);
    case 'product':
    case 'semantic': {
      const list = owner.kind === 'product' ? 'products' : 'semantics';
      return {
        path: `${list}[${String(owner.index)}].key`,
        got: JSON.stringify(owner.key),
        expected,
        hint,
      };
    }
  }
}

function themeClashes(theme: readonly ThemeBinding[]): ConfigError[] {
  const seen = new Map<string, ThemeBinding>();
  const errors: ConfigError[] = [];
  for (const binding of theme) {
    const earlier = seen.get(binding.name);
    if (earlier === undefined) {
      seen.set(binding.name, binding);
      continue;
    }
    // Blame the config entry; a fixed name never moves.
    const [blamed, other] =
      binding.owner.kind === 'fixed' ? [earlier, binding] : [binding, earlier];
    const holder =
      other.owner.kind === 'fixed'
        ? `oklch-solver already binds to ${other.reads}`
        : `${describeOwner(other.owner)} already binds`;
    errors.push(
      errorAt(
        blamed.owner,
        `${describeOwner(blamed.owner)} would bind --color-${binding.name}, which ${holder}. Choose another key.`,
        'a key whose Tailwind names no other entry uses',
      ),
    );
  }
  return errors;
}

/** A token named like one of shadcn's variables would be overwritten by the alias. */
function aliasClashes(config: CliConfig, aliases: readonly Alias[]): ConfigError[] {
  if (aliases.length === 0) return [];
  const aliased = new Set(aliases.map((alias) => alias.name));
  const errors: ConfigError[] = [];
  const check = (token: string, owner: Owner) => {
    if (!aliased.has(token)) return;
    errors.push(
      errorAt(
        owner,
        `${describeOwner(owner)} emits the token ${token}, which is also shadcn's --${token}. Choose another key, or use short names.`,
        "a key whose tokens do not share a name with shadcn's variables",
      ),
    );
  };
  for (const token of FIXED_TOKENS) {
    if (aliased.has(token)) throw new Error(`The fixed token ${token} is aliased for shadcn.`);
  }
  config.products.forEach((product, index) => {
    for (const token of Object.values(productTokenNames(product.key))) {
      check(token, { kind: 'product', index, key: product.key });
    }
  });
  config.semantics.forEach((semantic, index) => {
    for (const token of Object.values(semanticTokenNames(semantic.key))) {
      check(token, { kind: 'semantic', index, key: semantic.key });
    }
  });
  return errors;
}

/** The file. `sets` are the themes tokens.css holds; each gets its alias block. */
export function toTailwind(config: CliConfig, sets: readonly TokenSet[]): string {
  const result = tailwindBindings(config);
  if (result.kind === 'invalid') {
    throw new Error('toTailwind was given clashing Tailwind names; check tailwindBindings first.');
  }
  const { aliases, theme } = result.value;
  const modes = sets.map((set) => set.mode);
  const blocks = [header(config)];
  const ring = aliases.length > 0 ? ringComment(aliases, sets) : undefined;
  if (ring !== undefined) blocks.push(ring);
  if (aliases.length > 0) {
    for (const mode of MODE_ORDER) {
      if (!modes.includes(mode)) continue;
      const selector = mode === 'light' ? ':root' : config.darkSelector;
      blocks.push(
        [
          `${selector} {`,
          ...aliases.map((alias) => `  --${alias.name}: var(--${alias[mode]});`),
          '}',
        ].join('\n'),
      );
    }
  }
  blocks.push(
    [
      '@theme inline {',
      ...theme.map((binding) => `  --color-${binding.name}: var(--${binding.reads});`),
      '}',
    ].join('\n'),
  );
  return `${blocks.join('\n\n')}\n`;
}

/** The ring's tightest ratio on page and card in one theme, as painted and drawn solid. */
interface RingReading {
  readonly mode: Mode;
  readonly painted: number;
  readonly solid: number;
}

/**
 * What shadcn's ring reaches on these tokens, and the rule that draws it solid where it falls
 * short. Undefined when a theme lacks a token it needs, which tailwind.test.ts rules out.
 */
function ringComment(aliases: readonly Alias[], sets: readonly TokenSet[]): string | undefined {
  const { halo } = shadcn;
  const readings: RingReading[] = [];
  for (const set of sets) {
    const colour = (name: string): Oklch | undefined => {
      const token = aliases.find((alias) => alias.name === name)?.[set.mode];
      const css = token === undefined ? undefined : set.tokens.get(token)?.css;
      return css === undefined ? undefined : (parseEmittedOklch(css) ?? undefined);
    };
    const ring = colour(shadcn.ring.replace(/^--/, ''));
    const surfaces = [colour('background'), colour('card')];
    if (ring === undefined || surfaces.some((surface) => surface === undefined)) return undefined;
    const at = (alpha: number): number =>
      Math.min(
        ...surfaces.flatMap((background) =>
          background === undefined
            ? []
            : [paintedRatio(ring, { background, alpha, required: WCAG.nonText })],
        ),
      );
    readings.push({ mode: set.mode, painted: at(halo.alpha), solid: at(1) });
  }
  if (readings.length === 0) return undefined;
  const list = (pick: (reading: RingReading) => number): string =>
    readings.map((reading) => `${ratio(pick(reading))} in ${reading.mode}`).join(' and ');
  const lines = [
    `Focus ring: shadcn's components paint ${shadcn.ring} at ${percent(halo.alpha)} (${halo.className}).`,
    `On the page and cards, as painted: ${list((reading) => reading.painted)}.`,
    `Drawn solid: ${list((reading) => reading.solid)}. WCAG 1.4.11 needs ${ratio(WCAG.nonText)}.`,
  ];
  if (readings.some((reading) => reading.painted < WCAG.nonText)) {
    lines.push(
      'To draw it solid, add this rule to your main stylesheet (globals.css in a shadcn project),',
      'after the theme blocks and outside any @layer, then run oklch-solver check on it:',
      '',
      ...focusRuleCss(shadcn)
        .trimEnd()
        .split('\n')
        .map((line) => `  ${line}`),
    );
  }
  return ['/*', ...lines.map((line) => ` * ${line}`.trimEnd()), ' */'].join('\n');
}

function header(config: CliConfig): string {
  const common = [
    'This file holds no colours. Import tokens.css as well, or every utility below',
    'resolves to nothing.',
  ];
  const settings = config.tailwind;
  let lines: string[];
  switch (settings.names) {
    case 'short':
      lines = [
        'Generated by oklch-solver. Tailwind v4 bindings for tokens.css, short names: text-fg,',
        'bg-surface-0, border-line, bg-accent-<product>, text-<semantic>, bg-<semantic>-subtle.',
        ...common,
      ];
      break;
    case 'shadcn':
      lines = [
        "Generated by oklch-solver. Tailwind v4 bindings for tokens.css, with shadcn/ui's names.",
        ...common,
        "It replaces the colours in shadcn's globals.css: delete the colour variables in its",
        ':root and .dark blocks (keep --radius) and the --color-* lines in its @theme inline.',
        'Left in, they override these, and the page no longer shows what the audit graded.',
        `primary is accent-${settings.primary}; destructive is ${settings.destructive}-fg. Products: bg-brand-<key>.`,
        'Semantics: text-<key>, bg-<key>-subtle. Translucent states (bg-destructive/10) are',
        'not graded.',
      ];
      if (config.darkSelector !== '.dark') {
        lines.push(
          `shadcn's dark: variant looks for .dark, but tokens.css switches on ${config.darkSelector}.`,
          'Set "darkSelector": ".dark" in the config, or change @custom-variant dark to match.',
        );
      }
      break;
  }
  return ['/*', ...lines.map((line) => ` * ${line}`), ' */'].join('\n');
}
