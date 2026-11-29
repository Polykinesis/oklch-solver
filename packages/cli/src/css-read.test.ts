import { describe, expect, it } from 'vitest';
import type { CssRead, Resolution } from './css-read.ts';
import { readCss, resolve } from './css-read.ts';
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
