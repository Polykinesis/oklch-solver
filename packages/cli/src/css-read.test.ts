import { describe, expect, it } from 'vitest';
import type { CssRead, Resolution } from './css-read.ts';
import { findThemes, readCss, resolve, specificity } from './css-read.ts';
import type { Theme } from './pairs.ts';

const LIGHT: Theme = { name: 'light', selector: ':root' };
const DARK: Theme = { name: 'dark', selector: '.dark' };

function read(css: string, themes: readonly Theme[] = [LIGHT, DARK]): CssRead {
  const result = readCss(css, 'styles.css', themes);
  if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
  return result.value;
}

const text = (resolution: Resolution): string =>
  resolution.kind === 'value' ? resolution.text : `<${resolution.kind}>`;

describe('findThemes', () => {
  const themesOf = (css: string): readonly Theme[] => {
    const result = findThemes(css, 'styles.css');
    if (result.kind === 'invalid') return expect.fail(JSON.stringify(result.errors));
    return result.value;
  };

  it('finds shadcn: light on :root, dark on .dark, looking through @layer', () => {
    expect(
      themesOf(`@layer base { :root { --background: #fff; } }
.dark { --background: #000; }`),
    ).toEqual([LIGHT, DARK]);
  });

  it('finds [data-theme="dark"], whatever the quotes', () => {
    expect(themesOf(`:root { --bg: #fff; } [data-theme='dark'] { --bg: #000; }`)).toEqual([
      LIGHT,
      { name: 'dark', selector: '[data-theme="dark"]' },
    ]);
  });

  it('finds :root under prefers-color-scheme, keeping the media as written', () => {
    expect(
      themesOf(`:root { --bg: #fff; }
@media (prefers-color-scheme: dark) { :root { --bg: #000; } }`),
    ).toEqual([LIGHT, { name: 'dark', selector: ':root', media: '(prefers-color-scheme: dark)' }]);
  });

  it('reads a Tailwind v4 @theme block when no :root declares a property', () => {
    expect(themesOf('@import "tailwindcss";\n@theme { --color-brand: #2563eb; }')).toEqual([
      { name: 'light', selector: '@theme' },
    ]);
  });

  it('names a second dark form apart, so every theme name is unique', () => {
    expect(
      themesOf(`:root { --bg: #fff; } .dark { --bg: #000; } [data-theme="dark"] { --bg: #111; }`),
    ).toEqual([LIGHT, DARK, { name: 'dark-2', selector: '[data-theme="dark"]' }]);
  });

  it('refuses a stylesheet with no custom properties on :root or in @theme', () => {
    const result = findThemes('.card { color: #333; } .dark { --bg: #000; }', 'styles.css');
    expect(result.kind).toBe('invalid');
  });
});

describe('readCss', () => {
  it('reads each theme from its own block', () => {
    const css = read(':root { --bg: #fff; --fg: #111; }\n.dark { --bg: #000; }');
    expect(text(resolve(css, 0, '--bg'))).toBe('#fff');
    expect(text(resolve(css, 1, '--bg'))).toBe('#000');
  });

  it('falls back to the first theme for a name the theme does not declare', () => {
    const css = read(':root { --bg: #fff; --fg: #111; }\n.dark { --bg: #000; }');
    expect(text(resolve(css, 1, '--fg'))).toBe('#111');
    expect(resolve(css, 1, '--nope')).toEqual({ kind: 'missing' });
  });

  it('matches one selector in a list, and merges blocks in source order', () => {
    const css = read(':root, .light { --bg: #fff; }\n.x { --bg: red; }\n:root { --bg: #eee; }', [
      LIGHT,
    ]);
    expect(text(resolve(css, 0, '--bg'))).toBe('#eee');
  });

  it('normalises whitespace and quote style in selectors', () => {
    const theme: Theme = { name: 'dark', selector: "[data-theme='dark']" };
    const css = read('[data-theme="dark"]   { --bg: #000; }', [theme]);
    expect(text(resolve(css, 0, '--bg'))).toBe('#000');
  });

  it('matches a @media block only for the theme that names it', () => {
    const dark: Theme = { name: 'dark', selector: ':root', media: '(prefers-color-scheme:dark)' };
    const css = read(
      ':root { --bg: #fff; }\n@media (prefers-color-scheme: dark) { :root { --bg: #000; } }',
      [LIGHT, dark],
    );
    expect(text(resolve(css, 0, '--bg'))).toBe('#fff');
    expect(text(resolve(css, 1, '--bg'))).toBe('#000');
  });

  it('reads Tailwind v4 @theme blocks, inline or static', () => {
    const theme: Theme = { name: 'tailwind', selector: '@theme' };
    const css = read('@theme inline { --color-bg: #fff; }\n@theme static { --color-fg: #111; }', [
      theme,
    ]);
    expect(text(resolve(css, 0, '--color-bg'))).toBe('#fff');
    expect(text(resolve(css, 0, '--color-fg'))).toBe('#111');
  });

  it('looks through @layer and @supports, and not through other at-rules or nesting', () => {
    const css = read(
      '@layer base { @supports (color: oklch(0 0 0)) { :root { --a: #fff; } } }\n' +
        '@container (min-width: 1px) { :root { --b: #fff; } }\n' +
        '.card { :root { --c: #fff; } }',
      [LIGHT],
    );
    expect(text(resolve(css, 0, '--a'))).toBe('#fff');
    expect(resolve(css, 0, '--b')).toEqual({ kind: 'missing' });
    expect(resolve(css, 0, '--c')).toEqual({ kind: 'missing' });
  });

  it('refuses a theme that matches nothing, rather than pass it unread', () => {
    const result = readCss(':root { --bg: #fff; }', 'styles.css', [LIGHT, DARK]);
    expect(result).toMatchObject({
      kind: 'invalid',
      errors: [{ path: 'themes[1]', got: '"dark": no block in "styles.css" under .dark' }],
    });
  });

  it('refuses a stylesheet that does not parse, with its line', () => {
    const result = readCss(':root {\n  --bg: #fff;\n', 'styles.css', [LIGHT]);
    expect(result).toMatchObject({ kind: 'invalid', errors: [{ path: '<file.css>' }] });
    if (result.kind === 'invalid') expect(result.errors[0]?.got).toMatch(/line 1: Unclosed block/);
  });

  it('notes an @import it does not follow', () => {
    const css = read('@import "base.css";\n:root { --bg: #fff; }', [LIGHT]);
    expect(css.notes).toEqual([
      'styles.css imports "base.css", which check does not read; properties declared only there count as missing.',
    ]);
  });

  it('notes a theme selector under a @media no theme names, and does not read it', () => {
    const css = read(':root { --fg: #000; }\n@media screen {\n  :root { --fg: #999; }\n}', [LIGHT]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#000');
    expect(css.notes).toEqual([
      'styles.css line 3 declares :root inside @media screen, which no theme names, so check does not read it. Give a theme that media to grade it.',
    ]);
  });

  it('does not note a @media rule that a theme reads, or one no theme selector is in', () => {
    const dark: Theme = { name: 'dark', selector: ':root', media: '(prefers-color-scheme: dark)' };
    const css = read(
      ':root { --fg: #000; }\n@media (prefers-color-scheme: dark) { :root { --fg: #fff; } }\n' +
        '@media screen { .card { --fg: #999; } }',
      [LIGHT, dark],
    );
    expect(css.notes).toEqual([]);
  });
});

describe('the cascade', () => {
  const DARK_MEDIA: Theme = {
    name: 'dark',
    selector: ':root',
    media: '(prefers-color-scheme: dark)',
  };

  it('lets a later :root beat .dark, as it does with the class on <html>', () => {
    const css = read(':root { --fg: #000; }\n.dark { --fg: #fff; }\n:root { --fg: #111; }');
    expect(text(resolve(css, 0, '--fg'))).toBe('#111');
    expect(text(resolve(css, 1, '--fg'))).toBe('#111');
  });

  it('lets a later plain :root beat the dark @media block', () => {
    const css = read(
      ':root { --fg: #000; }\n@media (prefers-color-scheme: dark) { :root { --fg: #fff; } }\n:root { --fg: #111; }',
      [LIGHT, DARK_MEDIA],
    );
    expect(text(resolve(css, 1, '--fg'))).toBe('#111');
  });

  it('lets a more specific theme selector win whatever the order', () => {
    const dark: Theme = { name: 'dark', selector: 'html.dark' };
    const css = read(':root { --fg: #000; }\nhtml.dark { --fg: #fff; }\n:root { --fg: #111; }', [
      LIGHT,
      dark,
    ]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#111');
    expect(text(resolve(css, 1, '--fg'))).toBe('#fff');
  });

  it('lets a :where() theme lose to :root, which outweighs it', () => {
    const dark: Theme = { name: 'dark', selector: ':where(.dark)' };
    const css = read(':root { --fg: #000; }\n:where(.dark) { --fg: #fff; }', [LIGHT, dark]);
    expect(text(resolve(css, 1, '--fg'))).toBe('#000');
  });

  it('counts a rule both themes match once, at the more specific selector', () => {
    const css = read(':root { --fg: #000; }\n:root, .dark { --fg: #fff; }');
    expect(text(resolve(css, 0, '--fg'))).toBe('#fff');
    expect(text(resolve(css, 1, '--fg'))).toBe('#fff');
  });

  it('lets !important beat a later declaration', () => {
    const css = read(':root { --fg: #999 !important; }\n:root { --fg: #000; }', [LIGHT]);
    const fg = resolve(css, 0, '--fg');
    expect(fg).toMatchObject({ kind: 'value', text: '#999' });
    if (fg.kind === 'value') expect(fg.holder.line).toBe(1);
  });

  it('lets an unlayered declaration beat a later layered one', () => {
    const css = read(':root { --fg: #999; }\n@layer base { :root { --fg: #000; } }', [LIGHT]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#999');
  });

  it('orders layers by where the file first names them, a statement included', () => {
    const css = read(
      '@layer a, b;\n@layer b { :root { --fg: #000; } }\n@layer a { :root { --fg: #999; } }',
      [LIGHT],
    );
    expect(text(resolve(css, 0, '--fg'))).toBe('#000');
  });

  it('reverses layer order for !important, and puts unlayered !important last', () => {
    const layered = read(
      '@layer a, b;\n@layer b { :root { --fg: #000 !important; } }\n@layer a { :root { --fg: #999 !important; } }',
      [LIGHT],
    );
    expect(text(resolve(layered, 0, '--fg'))).toBe('#999');
    const unlayered = read(
      ':root { --fg: #000 !important; }\n@layer a { :root { --fg: #999 !important; } }',
      [LIGHT],
    );
    expect(text(resolve(unlayered, 0, '--fg'))).toBe('#999');
  });

  it("ranks a layer's own declarations above its sub-layers", () => {
    const css = read('@layer a { :root { --fg: #000; } @layer b { :root { --fg: #999; } } }', [
      LIGHT,
    ]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#000');
  });

  it('treats each anonymous layer as its own, the later above the earlier', () => {
    const css = read('@layer { :root { --fg: #999; } }\n@layer { :root { --fg: #111; } }', [LIGHT]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#111');
  });

  it('ranks @theme in layer theme, so an unlayered .dark beats it in any order', () => {
    const tailwind: Theme = { name: 'tailwind', selector: '@theme' };
    const css = read('.dark { --fg: #fff; }\n@theme { --fg: #000; }', [tailwind, DARK]);
    expect(text(resolve(css, 0, '--fg'))).toBe('#000');
    expect(text(resolve(css, 1, '--fg'))).toBe('#fff');
  });

  it('resolves each var() hop to the declaration the cascade applies in that theme', () => {
    const css = read(
      ':root { --fg: var(--ink); --ink: #000; }\n.dark { --ink: #fff; }\n:root { --ink: #111; }',
    );
    expect(text(resolve(css, 0, '--fg'))).toBe('#111');
    expect(text(resolve(css, 1, '--fg'))).toBe('#111');
  });
});

describe('specificity', () => {
  it.each([
    [':root', [0, 1, 0]],
    ['.dark', [0, 1, 0]],
    ['[data-theme="dark"]', [0, 1, 0]],
    ['[data-x="a]b"]', [0, 1, 0]],
    ['html.dark', [0, 1, 1]],
    [':root.dark', [0, 2, 0]],
    ['#app', [1, 0, 0]],
    [':where(.dark)', [0, 0, 0]],
    [':is(.a, #b)', [1, 0, 0]],
    [':not(.a)', [0, 1, 0]],
    ['a:hover', [0, 1, 1]],
    ['html::before', [0, 0, 2]],
    ['p:first-line', [0, 0, 2]],
    ['div > p', [0, 0, 2]],
    ['*', [0, 0, 0]],
    ['@theme', [0, 1, 0]],
  ] as const)('%s is %j', (selector, expected) => {
    expect(specificity(selector)).toEqual(expected);
  });
});

describe('resolve', () => {
  const css = read(
    [
      ':root {',
      '  --blue-600: #2563eb;',
      '  --link: var(--brand);',
      '  --brand: var(--blue-600);',
      '  --h: 220;',
      '  --composed: hsl(var(--h) 80% 50%);',
      '  --with-fallback: var(--absent, #111);',
      '  --fallback-ignored: var(--blue-600, #111);',
      '  --loop-a: var(--loop-b);',
      '  --loop-b: var(--loop-a);',
      '  --dangling: var(--absent);',
      '}',
      '.dark { --blue-600: #60a5fa; }',
    ].join('\n'),
  );

  it('follows a var() chain to the declaration that holds the colour', () => {
    const link = resolve(css, 0, '--link');
    expect(link).toMatchObject({ kind: 'value', text: '#2563eb' });
    if (link.kind === 'value') expect(link.holder).toMatchObject({ line: 2, value: '#2563eb' });
  });

  it('resolves each hop in the theme first, so dark picks up its own literal', () => {
    const link = resolve(css, 1, '--link');
    expect(link).toMatchObject({ kind: 'value', text: '#60a5fa' });
    if (link.kind === 'value') expect(link.holder.line).toBe(13);
  });

  it('substitutes var() inside a value as text, as CSS does', () => {
    const composed = resolve(css, 0, '--composed');
    expect(composed).toMatchObject({ kind: 'value', text: 'hsl(220 80% 50%)' });
    // The colour is composed here, so this declaration is the one that holds it.
    if (composed.kind === 'value') expect(composed.holder.line).toBe(6);
  });

  it('uses a fallback only when the name is absent', () => {
    expect(text(resolve(css, 0, '--with-fallback'))).toBe('#111');
    expect(text(resolve(css, 0, '--fallback-ignored'))).toBe('#2563eb');
  });

  it('reports a cycle and an unresolved name', () => {
    expect(resolve(css, 0, '--loop-a')).toEqual({
      kind: 'cycle',
      chain: ['--loop-a', '--loop-b', '--loop-a'],
    });
    expect(resolve(css, 0, '--dangling')).toEqual({ kind: 'unresolved', name: '--absent' });
  });
});
