/**
 * Read the custom properties a stylesheet declares for each theme a pairs file names, and
 * resolve one to the colour text it ends at. For `check`; `audit` keeps its own reader, so
 * its behaviour cannot move with this one.
 *
 * - A rule matches a theme when one of its comma-separated selectors equals the theme's,
 *   after whitespace and quote style are normalised, and its `@media` wrapper equals the
 *   theme's `media` (or it has none, for a theme without). `@layer` and `@supports` are
 *   looked through; a rule inside any other at-rule, or nested in another rule, is not read,
 *   and one under a `@media` no theme names is noted. `"selector": "@theme"` reads Tailwind
 *   v4 `@theme` blocks, whatever their options (`inline`, `static`).
 * - Every theme after the first sees the first theme's declarations as well as its own, as
 *   the browser applies `:root` and `.dark` together when the class is on `<html>`, where
 *   shadcn and next-themes put it. Of a theme's declarations of one property, the one the
 *   cascade applies wins: `!important` first; then layer, unlayered over layered and later
 *   layers over earlier, reversed for `!important`; then the theme selector's specificity;
 *   then the later in the file. A class on `<body>` instead would let the theme's own value
 *   win whatever the order; that case is not modelled. `@theme` ranks as `:root` in layer
 *   `theme`, where Tailwind v4 emits it.
 * - `var()` is substituted as text, as CSS does, each name as the theme sees it, with its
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
  /** The declaration the cascade applies for each property in this theme, the first theme's included. */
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

  const entries = themes.map((): Entry[] => []);
  const matched = themes.map(() => false);
  const notes: string[] = [];
  const layers = layerOrder();
  let order = 0;

  root.walk((node) => {
    if (node.type === 'atrule' && node.name.toLowerCase() === 'import') {
      notes.push(
        `${file} imports ${node.params}, which check does not read; properties declared only there count as missing.`,
      );
      return;
    }
    if (node.type === 'atrule' && node.name.toLowerCase() === 'layer') {
      layers.register(node);
      return;
    }
    const isTheme = node.type === 'atrule' && node.name.toLowerCase() === 'theme';
    if (node.type !== 'rule' && !isTheme) return;
    const context = contextOf(node);
    if (context === undefined) return;

    const layer = layers.of(node, isTheme ? ['theme'] : []);
    const declared: Entry[] = [];
    node.each((child) => {
      if (child.type !== 'decl' || !child.prop.startsWith('--')) return;
      order += 1;
      declared.push({
        declared: { value: child.value, line: child.source?.start?.line ?? 0, node: child },
        important: child.important === true,
        layer,
        order,
      });
    });

    let read = false;
    for (const [i, theme] of themes.entries()) {
      if (!blockMatches(node, context, theme)) continue;
      matched[i] = true;
      read = true;
      entries[i]?.push(...declared);
    }
    if (!read && node.type === 'rule' && context.length > 0 && declared.length > 0) {
      const selectors = node.selectors.map(normaliseSelector);
      const named = themes.find((theme) => selectors.includes(normaliseSelector(theme.selector)));
      if (named !== undefined) {
        notes.push(
          `${file} line ${String(node.source?.start?.line ?? 0)} declares ${named.selector} inside @media ${mediaOf(node)}, which no theme names, so check does not read it. Give a theme that media to grade it.`,
        );
      }
    }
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
      themes: themes.map((theme, i) => ({ theme, declarations: cascade(themes, entries, i) })),
      notes,
    },
  };
}

const DARK_SCHEME = normaliseMedia('(prefers-color-scheme: dark)');
const DARK_SELECTORS = ['.dark', '[data-theme="dark"]'];

/**
 * The themes a stylesheet declares custom properties in, for `pairs` to draft from: light on
 * `:root` (or a Tailwind v4 `@theme` block when no `:root` declares any), dark on `.dark`,
 * `[data-theme="dark"]` or `:root` inside `@media (prefers-color-scheme: dark)`, in that
 * order. Each dark form found is its own theme. Read where `readCss` reads, so every theme
 * found here is one `check` can grade.
 */
export function findThemes(css: string, file: string): ParseResult<readonly Theme[]> {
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

  // One object, not `let`s: assignments inside the walk callback are invisible to narrowing.
  const found: {
    light: boolean;
    tailwindTheme: boolean;
    schemeMedia: string | undefined;
    darkSelectors: Set<string>;
  } = { light: false, tailwindTheme: false, schemeMedia: undefined, darkSelectors: new Set() };
  root.walk((node) => {
    const isTheme = node.type === 'atrule' && node.name.toLowerCase() === 'theme';
    if (node.type !== 'rule' && !isTheme) return;
    if (!node.some((child) => child.type === 'decl' && child.prop.startsWith('--'))) return;
    const context = contextOf(node);
    if (context === undefined) return;
    if (node.type === 'atrule') {
      if (context.length === 0) found.tailwindTheme = true;
      return;
    }
    const selectors = node.selectors.map(normaliseSelector);
    if (context.length === 0) {
      if (selectors.includes(':root')) found.light = true;
      for (const dark of DARK_SELECTORS) {
        if (selectors.includes(dark)) found.darkSelectors.add(dark);
      }
    } else if (context.length === 1 && context[0] === DARK_SCHEME && selectors.includes(':root')) {
      found.schemeMedia ??= atRulesFrom(node.parent).find(
        (at) => at.name.toLowerCase() === 'media',
      )?.params;
    }
  });

  const { schemeMedia } = found;
  const darks: Theme[] = [
    ...DARK_SELECTORS.filter((selector) => found.darkSelectors.has(selector)).map((selector) => ({
      name: 'dark',
      selector,
    })),
    ...(schemeMedia === undefined ? [] : [{ name: 'dark', selector: ':root', media: schemeMedia }]),
  ].map((theme, i) => (i === 0 ? theme : { ...theme, name: `dark-${String(i + 1)}` }));
  const first: Theme[] = found.light
    ? [{ name: 'light', selector: ':root' }]
    : found.tailwindTheme
      ? [{ name: 'light', selector: '@theme' }]
      : [];
  const themes = [...first, ...darks];
  if (first.length === 0) {
    return {
      kind: 'invalid',
      errors: [
        {
          path: '<file.css>',
          got: `${JSON.stringify(file)}: no :root or @theme block declaring custom properties`,
          expected: 'a stylesheet whose colours are custom properties on :root or in @theme',
          hint: 'pairs drafts from custom properties. Colours written straight into rules have no name a pair can grade.',
        },
      ],
    };
  }
  return { kind: 'valid', value: themes };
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

/** The at-rules around a container and the container itself if one, outermost first. */
function atRulesFrom(container: Container | undefined): readonly AtRule[] {
  const found: AtRule[] = [];
  let parent = container;
  for (let depth = 0; depth < MAX_DEPTH && parent !== undefined; depth += 1) {
    if (!isAtRule(parent)) break;
    found.unshift(parent);
    parent = parent.parent;
  }
  return found;
}

/** The raw `@media` preludes around a rule, outermost first, for a note. */
function mediaOf(node: Rule): string {
  return atRulesFrom(node.parent)
    .filter((at) => at.name.toLowerCase() === 'media')
    .map((at) => at.params)
    .join(' and ');
}

/** One custom-property declaration, with what the cascade ranks it by. */
interface Entry {
  readonly declared: Declared;
  readonly important: boolean;
  /** Its layer's position, outermost first; see `layerOrder`. */
  readonly layer: readonly number[];
  /** Position in the file. */
  readonly order: number;
}

interface Ranked extends Entry {
  readonly specificity: Specificity;
}

/**
 * The declaration the cascade applies for each property in theme `index`: the theme's own
 * and, after the first theme, the first theme's, ranked as `outranks` says. A rule both
 * themes match counts once, at the higher of the two specificities, as the browser takes
 * the most specific selector in a list that matches.
 */
function cascade(
  themes: readonly Theme[],
  entries: readonly (readonly Entry[])[],
  index: number,
): ReadonlyMap<string, Declared> {
  const pool = new Map<Declaration, Ranked>();
  for (const source of index === 0 ? [0] : [0, index]) {
    const theme = themes[source];
    if (theme === undefined) continue;
    const ranked = specificity(theme.selector);
    for (const entry of entries[source] ?? []) {
      const prior = pool.get(entry.declared.node);
      if (prior === undefined || compareSpecificity(ranked, prior.specificity) > 0) {
        pool.set(entry.declared.node, { ...entry, specificity: ranked });
      }
    }
  }
  const winners = new Map<string, Ranked>();
  for (const entry of pool.values()) {
    const prop = entry.declared.node.prop;
    const held = winners.get(prop);
    if (held === undefined || outranks(entry, held)) winners.set(prop, entry);
  }
  return new Map([...winners].map(([prop, entry]) => [prop, entry.declared]));
}

/** Whether `a` beats `b` in the cascade, both declarations of one property on one element. */
function outranks(a: Ranked, b: Ranked): boolean {
  if (a.important !== b.important) return a.important;
  const layer = compareNumbers(a.layer, b.layer);
  if (layer !== 0) return a.important ? layer < 0 : layer > 0;
  const specific = compareSpecificity(a.specificity, b.specificity);
  if (specific !== 0) return specific > 0;
  return a.order > b.order;
}

/** Lexicographic comparison; a shorter array that is a prefix sorts first. */
function compareNumbers(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

/**
 * Cascade layers in the order the file first names them. A position is the index of each
 * layer among its siblings, outermost first, then `Infinity` for declarations directly in
 * it, so they rank above its sub-layers, as the cascade ranks them. Unlayered is
 * `[Infinity]`, above every layer. Layers first named in an imported file, such as Tailwind's
 * `@layer theme, base, components, utilities`, are ordered by where this file first names them.
 */
function layerOrder(): {
  readonly register: (rule: AtRule) => void;
  readonly of: (node: Rule | AtRule, own: readonly string[]) => readonly number[];
} {
  const siblings = new Map<string, Map<string, number>>();
  const anonymous = new WeakMap<AtRule, string>();
  let unnamed = 0;

  const segments = (rule: AtRule): readonly string[] => {
    const name = rule.params.trim();
    if (name !== '') return name.split('.').map((part) => part.trim());
    const known = anonymous.get(rule);
    if (known !== undefined) return [known];
    // A name no stylesheet can write, so each anonymous layer is its own.
    unnamed += 1;
    const fresh = `\u0000anonymous ${String(unnamed)}`;
    anonymous.set(rule, fresh);
    return [fresh];
  };

  const ancestors = (container: Container | undefined): readonly string[] =>
    atRulesFrom(container)
      .filter((at) => at.name.toLowerCase() === 'layer')
      .flatMap((at) => segments(at));

  const add = (path: readonly string[]): number[] => {
    const at: number[] = [];
    let key = '';
    for (const name of path) {
      let known = siblings.get(key);
      if (known === undefined) {
        known = new Map();
        siblings.set(key, known);
      }
      let index = known.get(name);
      if (index === undefined) {
        index = known.size;
        known.set(name, index);
      }
      at.push(index);
      key = `${key}\u0000${name}`;
    }
    return at;
  };

  return {
    register(rule) {
      const parent = ancestors(rule.parent);
      if (rule.nodes === undefined) {
        for (const name of rule.params.split(',')) {
          if (name.trim() !== '') add([...parent, ...name.split('.').map((part) => part.trim())]);
        }
      } else {
        add([...parent, ...segments(rule)]);
      }
    },
    of(node, own) {
      return [...add([...ancestors(node.parent), ...own]), Infinity];
    },
  };
}

/** `[ids, classes, types]`, compared in that order. */
type Specificity = readonly [number, number, number];

function compareSpecificity(a: Specificity, b: Specificity): number {
  return compareNumbers(a, b);
}

/** Pseudo-elements CSS 2 wrote with one colon; they still count as pseudo-elements. */
const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/** Pseudo-classes whose specificity is that of their most specific argument. */
const BY_ARGUMENT = new Set(['is', 'not', 'has', 'matches', '-webkit-any', '-moz-any']);

/**
 * A theme selector's specificity, by the Selectors 4 rules: `:where()` counts nothing,
 * `:is()`, `:not()` and `:has()` their most specific argument. `@theme` counts as `:root`,
 * the selector Tailwind v4 emits it under.
 */
export function specificity(selector: string): Specificity {
  const text = selector.trim();
  if (text.toLowerCase() === '@theme') return [0, 1, 0];
  let ids = 0;
  let classes = 0;
  let types = 0;
  let i = 0;
  // Every branch moves `i` on by at least one, so `text.length` steps reach the end.
  for (let step = 0; step < text.length && i < text.length; step += 1) {
    const char = text[i] ?? '';
    if (char === '#') {
      ids += 1;
      i = identEnd(text, i + 1);
    } else if (char === '.') {
      classes += 1;
      i = identEnd(text, i + 1);
    } else if (char === '[') {
      classes += 1;
      i = closingBracket(text, i) + 1;
    } else if (char === ':') {
      const element = text[i + 1] === ':';
      const start = i + (element ? 2 : 1);
      const end = identEnd(text, start);
      const name = text.slice(start, end).toLowerCase();
      const close = text[end] === '(' ? closingParen(text, end) : -1;
      if (element || LEGACY_PSEUDO_ELEMENTS.has(name)) {
        types += 1;
      } else if (close !== -1 && BY_ARGUMENT.has(name)) {
        const [a, b, c] = mostSpecific(text.slice(end + 1, close));
        ids += a;
        classes += b;
        types += c;
      } else if (name !== 'where') {
        classes += 1;
      }
      i = close === -1 ? end : close + 1;
    } else if (/[A-Za-z_\u0080-￿-]/.test(char)) {
      types += 1;
      i = identEnd(text, i);
    } else {
      // Combinators, whitespace, `*`, `|`: no weight.
      i += 1;
    }
  }
  return [ids, classes, types];
}

function mostSpecific(list: string): Specificity {
  let best: Specificity = [0, 0, 0];
  let rest = list;
  for (let guard = 0; guard <= list.length; guard += 1) {
    const comma = topLevelComma(rest);
    const one = specificity(comma === -1 ? rest : rest.slice(0, comma));
    if (compareSpecificity(one, best) > 0) best = one;
    if (comma === -1) break;
    rest = rest.slice(comma + 1);
  }
  return best;
}

/** The index after an identifier starting at `start`, escapes included. */
function identEnd(text: string, start: number): number {
  let i = start;
  for (let step = 0; step < text.length && i < text.length; step += 1) {
    const char = text[i] ?? '';
    if (char === '\\') i += 2;
    else if (/[\w\u0080-￿-]/.test(char)) i += 1;
    else break;
  }
  return Math.min(i, text.length);
}

/** The index of the `]` that closes the `[` at `open`, past quoted strings, or the end. */
function closingBracket(text: string, open: number): number {
  let quote = '';
  for (let i = open + 1; i < text.length; i += 1) {
    const char = text[i];
    if (char === '\\') i += 1;
    else if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ']') return i;
  }
  return text.length;
}

/** A name as the theme sees it: the declaration the cascade applies there. */
function lookup(read: CssRead, theme: number, name: string): Declared | undefined {
  return read.themes[theme]?.declarations.get(name);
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
