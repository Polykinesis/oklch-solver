/**
 * Read the custom properties a stylesheet declares for each theme a pairs file names, and
 * resolve one to the colour text it ends at. For `check`; `audit` keeps its own reader, so
 * its behaviour cannot move with this one.
 *
 * - A theme is the declarations of every block that matches it, merged in source order,
 *   later winning. A rule matches when one of its comma-separated selectors equals the
 *   theme's, after whitespace and quote style are normalised, and its `@media` wrapper
 *   equals the theme's `media` (or it has none, for a theme without). `@layer` and
 *   `@supports` are looked through; a rule inside any other at-rule, or nested in another
 *   rule, is not read. `"selector": "@theme"` reads Tailwind v4 `@theme` blocks, whatever
 *   their options (`inline`, `static`).
 * - A name is looked up in the theme's own declarations, then the first theme's, as the
 *   page inherits from `:root`. `var()` is substituted as text, as CSS does, with its
 *   fallback used only when the name is absent. A cycle or an unresolved name is reported.
 * - Not read: `@import`ed files (named in the notes), and anything computed by the browser.
 *   Those are reported by the colour reader, never skipped.
 */
import type { AtRule, Container, Declaration, Root, Rule } from 'postcss';
import { CssSyntaxError, parse } from 'postcss';
import type { ConfigError, ParseResult } from './config.ts';
import type { Theme } from './pairs.ts';

/** One custom property as declared, with the node a repair would rewrite. */
export interface Declared {
  readonly value: string;
  readonly line: number;
  readonly node: Declaration;
}

export interface ThemeBlock {
  readonly theme: Theme;
  readonly declarations: ReadonlyMap<string, Declared>;
}

export interface CssRead {
  readonly root: Root;
  readonly themes: readonly ThemeBlock[];
  /** Things the reader saw and did not read, for the report. */
  readonly notes: readonly string[];
}

export type Resolution =
  /** `holder` is the declaration whose value holds the colour, past any pure `var()` hops. */
  | { readonly kind: 'value'; readonly text: string; readonly holder: Declared }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unresolved'; readonly name: string }
  | { readonly kind: 'cycle'; readonly chain: readonly string[] };

/** At-rules a rule may sit inside and still be read. `@media` is matched, not looked through. */
const TRANSPARENT = new Set(['layer', 'supports']);

/** Far beyond any real chain; a guard so a pathological file cannot recurse without end. */
const MAX_DEPTH = 64;

const normaliseSelector = (selector: string): string =>
  selector.trim().replace(/\s+/g, ' ').replace(/'/g, '"');
const normaliseMedia = (media: string): string => media.replace(/\s+/g, '').toLowerCase();

export function readCss(css: string, file: string, themes: readonly Theme[]): ParseResult<CssRead> {
  let root: Root;
  try {
    root = parse(css, { from: file });
  } catch (error) {
    if (!(error instanceof CssSyntaxError)) throw error;
    return {
      kind: 'invalid',
      errors: [
        {
          path: '<file.css>',
          got: `${JSON.stringify(file)}, line ${String(error.line ?? '?')}: ${error.reason}`,
          expected: 'a stylesheet that parses',
        },
      ],
    };
  }

  const maps = themes.map(() => new Map<string, Declared>());
  const matched = themes.map(() => false);
  const notes: string[] = [];

  root.walk((node) => {
    if (node.type === 'atrule' && node.name.toLowerCase() === 'import') {
      notes.push(
        `${file} imports ${node.params}, which check does not read; properties declared only there count as missing.`,
      );
      return;
    }
    if (node.type !== 'rule' && !(node.type === 'atrule' && node.name.toLowerCase() === 'theme')) {
      return;
    }
    const context = contextOf(node);
    if (context === undefined) return;
    themes.forEach((theme, i) => {
      if (!blockMatches(node, context, theme)) return;
      matched[i] = true;
      const map = maps[i];
      if (map === undefined) return;
      node.each((child) => {
        if (child.type !== 'decl' || !child.prop.startsWith('--')) return;
        map.set(child.prop, {
          value: child.value,
          line: child.source?.start?.line ?? 0,
          node: child,
        });
      });
    });
  });

  const errors: ConfigError[] = [];
  themes.forEach((theme, i) => {
    if (matched[i] === true) return;
    errors.push({
      path: `themes[${String(i)}]`,
      got: `"${theme.name}": no block in ${JSON.stringify(file)} under ${theme.selector}${theme.media === undefined ? '' : ` inside @media ${theme.media}`}`,
      expected: 'a theme whose selector and media match a block in the stylesheet',
      hint: 'A theme that matches nothing would pass unread. Check the selector as the stylesheet writes it.',
    });
  });
  if (errors.length > 0) return { kind: 'invalid', errors };

  return {
    kind: 'valid',
    value: {
      root,
      themes: themes.map((theme, i) => ({ theme, declarations: maps[i] ?? new Map() })),
      notes,
    },
  };
}

/** The `@media` preludes around a node, or undefined if it sits where nothing is read. */
function contextOf(node: Rule | AtRule): readonly string[] | undefined {
  const media: string[] = [];
  let parent: Container | undefined = node.parent;
  for (let depth = 0; depth < MAX_DEPTH && parent !== undefined; depth += 1) {
    if (parent.type === 'root') return media;
    if (!isAtRule(parent)) return undefined;
    const at = parent;
    const name = at.name.toLowerCase();
    if (name === 'media') media.push(normaliseMedia(at.params));
    else if (!TRANSPARENT.has(name)) return undefined;
    parent = at.parent;
  }
  return undefined;
}

function isAtRule(node: Container): node is AtRule {
  return node.type === 'atrule';
}

function blockMatches(node: Rule | AtRule, media: readonly string[], theme: Theme): boolean {
  const wanted = theme.media === undefined ? [] : [normaliseMedia(theme.media)];
  if (media.length !== wanted.length || media.some((prelude, i) => prelude !== wanted[i])) {
    return false;
  }
  const selector = normaliseSelector(theme.selector);
  if (node.type === 'atrule') return selector === '@theme';
  return node.selectors.map(normaliseSelector).includes(selector);
}

/** A name as the theme sees it: its own declaration, then the first theme's. */
function lookup(read: CssRead, theme: number, name: string): Declared | undefined {
  return read.themes[theme]?.declarations.get(name) ?? read.themes[0]?.declarations.get(name);
}

/** `property` resolved for one theme, every `var()` substituted. */
export function resolve(read: CssRead, theme: number, property: string): Resolution {
  const declared = lookup(read, theme, property);
  if (declared === undefined) return { kind: 'missing' };
  return resolveDeclared(read, theme, declared, [property]);
}

function resolveDeclared(
  read: CssRead,
  theme: number,
  declared: Declared,
  chain: readonly string[],
): Resolution {
  // A value that is exactly one var() of a present name hands the colour on: the
  // declaration that holds it is further along.
  const only = singleVar(declared.value);
  if (only !== undefined) {
    const next = lookup(read, theme, only.name);
    if (next !== undefined) {
      if (chain.includes(only.name)) return { kind: 'cycle', chain: [...chain, only.name] };
      if (chain.length >= MAX_DEPTH) return { kind: 'cycle', chain };
      return resolveDeclared(read, theme, next, [...chain, only.name]);
    }
  }
  const text = substitute(read, theme, declared.value, chain);
  return text.kind === 'value' ? { kind: 'value', text: text.text, holder: declared } : text;
}

type Substituted =
  | { readonly kind: 'value'; readonly text: string }
  | { readonly kind: 'unresolved'; readonly name: string }
  | { readonly kind: 'cycle'; readonly chain: readonly string[] };

/** Every `var()` in `text` replaced by what it resolves to, as CSS substitutes them. */
function substitute(
  read: CssRead,
  theme: number,
  text: string,
  chain: readonly string[],
): Substituted {
  let out = '';
  let from = 0;
  for (let guard = 0; guard <= text.length; guard += 1) {
    const at = text.toLowerCase().indexOf('var(', from);
    if (at === -1) return { kind: 'value', text: out + text.slice(from) };
    const close = closingParen(text, at + 3);
    // Unbalanced: leave the rest as written and let the colour reader refuse it.
    if (close === -1) return { kind: 'value', text: out + text.slice(from) };
    out += text.slice(from, at);

    const inner = text.slice(at + 4, close);
    const comma = topLevelComma(inner);
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma === -1 ? undefined : inner.slice(comma + 1).trim();
    const declared = lookup(read, theme, name);

    let piece: Substituted;
    if (declared !== undefined) {
      if (chain.includes(name)) return { kind: 'cycle', chain: [...chain, name] };
      if (chain.length >= MAX_DEPTH) return { kind: 'cycle', chain };
      const nested = resolveDeclared(read, theme, declared, [...chain, name]);
      if (nested.kind === 'missing') return { kind: 'unresolved', name };
      piece = nested.kind === 'value' ? { kind: 'value', text: nested.text } : nested;
    } else if (fallback !== undefined) {
      piece = substitute(read, theme, fallback, chain);
    } else {
      return { kind: 'unresolved', name };
    }
    if (piece.kind !== 'value') return piece;
    out += piece.text;
    from = close + 1;
  }
  return { kind: 'value', text: out };
}

/** `var(--name)` or `var(--name, fallback)` as the whole value, or undefined. */
function singleVar(value: string): { readonly name: string } | undefined {
  const text = value.trim();
  if (!text.toLowerCase().startsWith('var(')) return undefined;
  if (closingParen(text, 3) !== text.length - 1) return undefined;
  const inner = text.slice(4, -1);
  const comma = topLevelComma(inner);
  return { name: (comma === -1 ? inner : inner.slice(0, comma)).trim() };
}

/** The index of the `)` that closes the `(` at `open`, or -1. */
function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function topLevelComma(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) return i;
  }
  return -1;
}
