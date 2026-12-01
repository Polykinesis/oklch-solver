import {
  auditContrast,
  buildTokens,
  constraintsFor,
  defaultConfig,
  parseEmittedOklch,
} from '@polykinesis/oklch-solver';
import type { Mode, SolverConfig, TokenSet } from '@polykinesis/oklch-solver';
import { describe, expect, it } from 'vitest';
import type { CliConfig } from '../config.ts';
import { focusRuleCss, shadcn as library } from '../libraries/shadcn.ts';
import type { TailwindBindings } from './tailwind.ts';
import { tailwindBindings, toTailwind } from './tailwind.ts';

const MODES: readonly Mode[] = ['light', 'dark'];

/** The token sets solve hands the exporter, one per mode. */
const setsOf = (config: SolverConfig, modes: readonly Mode[] = MODES): TokenSet[] =>
  modes.map((mode) => buildTokens(config, mode));

const short = (config: SolverConfig = defaultConfig): CliConfig => ({
  ...config,
  darkSelector: '[data-theme="dark"]',
  tailwind: { names: 'short' },
});

const shadcn = (config: SolverConfig = defaultConfig, primary = 'north'): CliConfig => ({
  ...config,
  darkSelector: '.dark',
  tailwind: { names: 'shadcn', primary, destructive: 'danger' },
});

function bindingsOf(config: CliConfig): TailwindBindings {
  const result = tailwindBindings(config);
  if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
  return result.value;
}

/** The lines inside the block that opens with `opening {`. */
function block(css: string, opening: string): string[] {
  const start = css.indexOf(`\n${opening} {\n`);
  if (start === -1) return expect.fail(`no ${opening} block`);
  return css.slice(start + opening.length + 4, css.indexOf('\n}', start + 1)).split('\n');
}

describe('short names', () => {
  const css = toTailwind(short(), setsOf(short()));

  it('binds the approved names, one per token', () => {
    const lines = block(css, '@theme inline');
    expect(lines.slice(0, 9)).toEqual([
      '  --color-fg: var(--text-primary);',
      '  --color-fg-secondary: var(--text-secondary);',
      '  --color-fg-muted: var(--text-muted);',
      '  --color-surface-0: var(--surface-0);',
      '  --color-surface-1: var(--surface-1);',
      '  --color-surface-2: var(--surface-2);',
      '  --color-line: var(--border);',
      '  --color-line-strong: var(--border-strong);',
      '  --color-on-accent: var(--on-accent);',
    ]);
    expect(lines).toContain('  --color-accent-north: var(--accent-north);');
    expect(lines).toContain('  --color-accent-north-on-muted: var(--accent-north-on-muted);');
    expect(lines).toContain('  --color-success: var(--success-fg);');
    expect(lines).toContain('  --color-success-subtle: var(--success-bg);');
    expect(lines).toHaveLength(buildTokens(defaultConfig, 'light').tokens.size);
  });

  it('reads only tokens the set holds, and binds every one of them', () => {
    const tokens = buildTokens(defaultConfig, 'light').tokens;
    const reads = bindingsOf(short()).theme.map((binding) => binding.reads);
    expect(new Set(reads)).toEqual(new Set(tokens.keys()));
  });

  it('writes no theme blocks, so it is the same whichever themes were solved', () => {
    expect(css).not.toContain(':root');
    expect(toTailwind(short(), setsOf(short(), ['light']))).toBe(css);
  });

  it('says it needs tokens.css, and repeats no word in a class', () => {
    expect(css).toMatch(/Import tokens\.css as well/);
    expect(css).not.toMatch(/--color-(text-text|border-border)/);
  });

  it('refuses a semantic that takes a fixed name, naming the entry to change', () => {
    const config = short({
      ...defaultConfig,
      semantics: [{ key: 'fg', label: 'Fg', hue: 10, chroma: 0.1 }],
    });
    expect(tailwindBindings(config)).toEqual({
      kind: 'invalid',
      errors: [
        {
          path: 'semantics[0].key',
          got: '"fg"',
          expected: 'a key whose Tailwind names no other entry uses',
          hint: 'semantic "fg" would bind --color-fg, which oklch-solver already binds to text-primary. Choose another key.',
        },
      ],
    });
  });

  it('refuses a semantic that takes a product name, and one that takes a -subtle', () => {
    const config = short({
      ...defaultConfig,
      semantics: [
        { key: 'accent-north', label: 'A', hue: 10, chroma: 0.1 },
        { key: 'x', label: 'X', hue: 10, chroma: 0.1 },
        { key: 'x-subtle', label: 'Y', hue: 10, chroma: 0.1 },
      ],
    });
    const result = tailwindBindings(config);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.errors.map((error) => [error.path, error.hint])).toEqual([
      [
        'semantics[0].key',
        'semantic "accent-north" would bind --color-accent-north, which product "north" already binds. Choose another key.',
      ],
      [
        'semantics[2].key',
        'semantic "x-subtle" would bind --color-x-subtle, which semantic "x" already binds. Choose another key.',
      ],
    ]);
  });
});

describe('shadcn names', () => {
  const config = shadcn();
  const css = toTailwind(config, setsOf(config));
  const { aliases, theme } = bindingsOf(config);

  /** The token a shadcn utility name paints with, in one theme. */
  function tokenFor(name: string, mode: Mode): string {
    const binding = theme.find((entry) => entry.name === name);
    if (binding === undefined) return expect.fail(`no --color-${name}`);
    const alias = aliases.find((entry) => entry.name === binding.reads);
    return alias === undefined ? binding.reads : alias[mode];
  }

  /**
   * Foreground on background, as shadcn's components draw them from solid colours. The
   * last pair is the destructive variant as the paid skill patches it.
   */
  const PAIRS: readonly (readonly [string, string])[] = [
    ['foreground', 'background'],
    ['card-foreground', 'card'],
    ['popover-foreground', 'popover'],
    ['primary-foreground', 'primary'],
    ['secondary-foreground', 'secondary'],
    ['muted-foreground', 'muted'],
    ['muted-foreground', 'background'],
    ['muted-foreground', 'card'],
    ['muted-foreground', 'popover'],
    ['accent-foreground', 'accent'],
    ['primary', 'background'],
    ['primary', 'card'],
    ['destructive', 'background'],
    ['destructive', 'card'],
    ['destructive', 'popover'],
    ['input', 'background'],
    ['input', 'card'],
    ['sidebar-foreground', 'sidebar'],
    ['sidebar-primary-foreground', 'sidebar-primary'],
    ['sidebar-accent-foreground', 'sidebar-accent'],
    ['chart-1', 'background'],
    ['chart-5', 'card'],
    ['destructive', 'danger-subtle'],
  ];

  it.each(MODES)('lands every solid pair on a pair the audit grades, in %s', (mode) => {
    const constraints = constraintsFor(config);
    const set = buildTokens(config, mode);
    for (const [fgName, bgName] of PAIRS) {
      const fg = tokenFor(fgName, mode);
      const bg = tokenFor(bgName, mode);
      const graded = constraints.find((c) => c.foreground === fg && c.background === bg);
      expect(graded, `${fgName} on ${bgName} is ${fg} on ${bg}`).toBeDefined();
      // And it holds, measured from the emitted strings.
      const fgColor = parseEmittedOklch(set.tokens.get(fg)?.css ?? '');
      const bgColor = parseEmittedOklch(set.tokens.get(bg)?.css ?? '');
      if (graded === undefined || fgColor === null || bgColor === null) return expect.fail();
      expect(auditContrast(fgColor, bgColor)).toBeGreaterThanOrEqual(graded.required);
    }
  });

  it('follows shadcn surface levels in each theme', () => {
    const levels = (mode: Mode) =>
      ['background', 'card', 'popover', 'muted', 'accent', 'sidebar', 'sidebar-accent'].map(
        (name) => tokenFor(name, mode),
      );
    expect(levels('light')).toEqual([
      'surface-1',
      'surface-1',
      'surface-1',
      'surface-0',
      'surface-0',
      'surface-0',
      'surface-1',
    ]);
    expect(levels('dark')).toEqual([
      'surface-0',
      'surface-1',
      'surface-1',
      'surface-2',
      'surface-2',
      'surface-1',
      'surface-2',
    ]);
  });

  it('declares every alias in both theme blocks, under :root and the config selector', () => {
    const light = block(css, ':root');
    const dark = block(css, '.dark');
    expect(light).toHaveLength(aliases.length);
    expect(dark).toHaveLength(aliases.length);
    expect(light).toContain('  --background: var(--surface-1);');
    expect(dark).toContain('  --background: var(--surface-0);');
    expect(dark).toContain('  --chart-1: var(--accent-north);');
  });

  it('writes a theme block only for the themes tokens.css holds', () => {
    const lightOnly = toTailwind(config, setsOf(config, ['light']));
    expect(lightOnly).toContain('\n:root {\n');
    expect(lightOnly).not.toContain('\n.dark {\n');
  });

  it('binds shadcn utilities to the aliases, and border to the token itself', () => {
    const lines = block(css, '@theme inline');
    expect(lines).toContain('  --color-background: var(--background);');
    expect(lines).toContain('  --color-border: var(--border);');
    expect(css).not.toMatch(/\n {2}--border:/);
  });

  it('keeps every product under brand-<key> and every semantic under its short names', () => {
    const lines = block(css, '@theme inline');
    expect(lines).toContain('  --color-brand-east: var(--accent-east);');
    expect(lines).toContain('  --color-brand-east-on-muted: var(--accent-east-on-muted);');
    expect(lines).toContain('  --color-danger-subtle: var(--danger-bg);');
  });

  it('makes the named product primary, and fills charts with products then semantics', () => {
    const south = bindingsOf(shadcn(defaultConfig, 'south'));
    expect(south.aliases.find((alias) => alias.name === 'primary')?.light).toBe('accent-south');
    expect(
      aliases.filter((alias) => alias.name.startsWith('chart-')).map((alias) => alias.light),
    ).toEqual(['accent-north', 'accent-east', 'accent-south', 'success-fg', 'warning-fg']);
  });

  it('sets only as many chart slots as the config has colours', () => {
    const small = bindingsOf(
      shadcn({
        ...defaultConfig,
        products: defaultConfig.products.slice(0, 1),
        semantics: defaultConfig.semantics.filter((entry) => entry.key === 'danger'),
      }),
    );
    expect(small.aliases.filter((alias) => alias.name.startsWith('chart-'))).toHaveLength(2);
  });

  it('reads only tokens the set holds', () => {
    const tokens = buildTokens(config, 'dark').tokens;
    for (const alias of aliases) {
      expect(tokens.has(alias.light) && tokens.has(alias.dark)).toBe(true);
    }
    const aliasNames = new Set(aliases.map((alias) => alias.name));
    for (const binding of theme) {
      expect(tokens.has(binding.reads) || aliasNames.has(binding.reads)).toBe(true);
    }
  });

  it('holds no colour values, and tells the buyer what to delete from globals.css', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/oklch\(|#[0-9a-f]{3,8}\b|rgb\(/i);
    expect(css).toContain(
      'delete the colour variables in its\n * :root and .dark blocks (keep --radius)',
    );
    expect(css).toContain('primary is accent-north; destructive is danger-fg.');
  });

  it('warns when tokens.css switches on a selector shadcn does not use', () => {
    const attribute = toTailwind(
      { ...config, darkSelector: '[data-theme="dark"]' },
      setsOf(config, ['dark']),
    );
    expect(attribute).toContain('\n[data-theme="dark"] {\n');
    expect(attribute).toContain("shadcn's dark: variant looks for .dark");
    expect(css).not.toContain('variant looks for');
  });

  it("says what shadcn's translucent ring reaches on these tokens, and gives the rule", () => {
    // The default config's page and cards are surface-1 in light; surface-0 and -1 in dark.
    expect(css).toContain(
      [
        " * Focus ring: shadcn's components paint --ring at 50% (ring-ring/50).",
        ' * On the page and cards, as painted: 2.05:1 in light and 2.34:1 in dark.',
        ' * Drawn solid: 4.90:1 in light and 5.57:1 in dark. WCAG 1.4.11 needs 3.00:1.',
      ].join('\n'),
    );
    const rule = focusRuleCss(library)
      .trimEnd()
      .split('\n')
      .map((line) => ` *   ${line}`.trimEnd())
      .join('\n');
    expect(css).toContain(rule);
    expect(css).toContain(
      ' * To draw it solid, add this rule to your main stylesheet (globals.css in a shadcn project),\n * after the theme blocks and outside any @layer, then run oklch-solver check on it:',
    );
  });

  it('measures only the themes solved', () => {
    const lightOnly = toTailwind(config, setsOf(config, ['light']));
    expect(lightOnly).toContain('as painted: 2.05:1 in light.');
    expect(lightOnly).not.toContain('in dark');
  });

  it('gives no ring note with short names', () => {
    expect(toTailwind(short(), setsOf(short()))).not.toContain('Focus ring');
  });

  it('refuses a product whose token shadcn would overwrite', () => {
    const clash = shadcn(
      {
        ...defaultConfig,
        products: [{ key: 'foreground', name: 'F', hue: 254, chroma: 0.15 }],
      },
      'foreground',
    );
    const result = tailwindBindings(clash);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.errors[0]).toMatchObject({
      path: 'products[0].key',
      hint: 'product "foreground" emits the token accent-foreground, which is also shadcn\'s --accent-foreground. Choose another key, or use short names.',
    });
  });

  it('refuses a semantic that takes a shadcn name', () => {
    const clash = shadcn({
      ...defaultConfig,
      semantics: [...defaultConfig.semantics, { key: 'muted', label: 'M', hue: 10, chroma: 0.1 }],
    });
    const result = tailwindBindings(clash);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.errors[0]?.path).toBe('semantics[4].key');
  });
});
