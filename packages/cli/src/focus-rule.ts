/**
 * Find a rule that draws the focus ring solid, so `check` can grade the ring as the user
 * sees it (ADR-0018). The stylesheet decides this, never the pairs file.
 *
 * A candidate is a rule whose every selector ends in `:focus-visible` (or in a `:has()` that
 * does, for a container such as an input group), and whose own declarations give a solid
 * outline in `var(<ring>)`. A candidate is:
 *
 * - **found** when it is unlayered, under no condition but `@supports`, draws an outline of
 *   some width, and clears Tailwind's halo: `--tw-ring-shadow` set to a transparent shadow,
 *   or to `none`, `initial` or `unset`, each of which leaves the ring no colour to draw;
 * - **layered** inside `@layer`, where it loses to Tailwind's `outline-none` in
 *   `@layer utilities` unless its layer comes later, which this does not rank;
 * - **conditional** under `@media` or any other at-rule, so it paints only sometimes;
 * - **no-outline** when its width is 0, or one this cannot read: with the halo cleared, a
 *   width of 0 leaves no focus indicator at all, so it is never counted as solid;
 * - **keeps-halo** when the halo still draws under the outline.
 *
 * Only the rule's own declarations count: one that leans on another rule for its outline
 * style is not read. A rule nested in another rule is not read either, as `css-read.ts`
 * reads none. An `outline-offset` above 0 leaves a gap, so the ring sits on the surface
 * only. No offset, or one this cannot read, is flush, and the ring also touches the control.
 *
 * Coverage is taken across every rule found. A control is covered when a selector focuses
 * it, alone or in an `:is()` or `:where()` list, as written or as a bare tag (`a` covers
 * `a[href]`). A bare `:focus-visible` covers every control. The library's own exclusion of
 * the control inside an input group, `:not([data-slot="input-group-control"])`, may follow
 * the list: that control's ring is the group's. Any other `:not()` is not read.
 */
import type { Declaration, Root, Rule } from 'postcss';
import { list } from 'postcss';
import { readCssColor } from './input.ts';
import type { FocusLibrary } from './libraries/shadcn.ts';

export type FocusRule =
  | {
      readonly kind: 'found';
      readonly line: number;
      /** The outline width as written; `medium` when the rule sets none. */
      readonly width: string;
      /** The `outline-offset` as written, if the rule sets one. */
      readonly offset: string | undefined;
      readonly flush: boolean;
    }
  /** `layer` is the layer's name, empty for an anonymous one. */
  | { readonly kind: 'layered'; readonly line: number; readonly layer: string }
  /** `condition` is the at-rule, such as `@media (min-width: 640px)`. */
  | { readonly kind: 'conditional'; readonly line: number; readonly condition: string }
  /** `width` is as written: `0`, or a value such as `calc()` this cannot read. */
  | { readonly kind: 'no-outline'; readonly line: number; readonly width: string }
  | { readonly kind: 'keeps-halo'; readonly line: number };

/** What the rules found draw, together. */
export interface Coverage {
  /** The library's controls no rule found covers, as the library writes them. */
  readonly missing: { readonly actions: readonly string[]; readonly fields: readonly string[] };
  readonly inputGroups: boolean;
  /** Whether any rule found draws flush, so the ring also meets the control's own fill. */
  readonly flush: boolean;
}

export interface FocusRules {
  /** Every candidate, in file order. */
  readonly rules: readonly FocusRule[];
  /** Undefined when no rule is found. */
  readonly coverage: Coverage | undefined;
}

const FOCUS = ':focus-visible';
const STYLES = new Set([
  'none',
  'hidden',
  'dotted',
  'dashed',
  'solid',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
  'auto',
]);
const LENGTH = /^-?(?:\d+\.?\d*|\.\d+)[a-z%]*$/i;
const WIDTH = /^(?:thin|medium|thick|calc\(.*\))$/i;
const CLEAR = new Set(['#0000', '#00000000', 'transparent']);
/** Values that leave `--tw-ring-shadow` nothing to draw: invalid in the shadow list, or its
 * registered initial value, which is transparent. */
const NO_SHADOW = new Set(['none', 'initial', 'unset']);
const WIDTH_KEYWORDS = new Set(['thin', 'medium', 'thick']);

interface Outline {
  readonly style: string;
  readonly color: string;
  readonly width: string;
}

const INITIAL: Outline = { style: 'none', color: 'currentcolor', width: 'medium' };

export function readFocusRules(root: Root, library: FocusLibrary): FocusRules {
  const rules: FocusRule[] = [];
  const subjects: string[][] = [];
  root.walkRules((node) => {
    const placed = placement(node);
    if (placed === undefined) return;
    const selectors = node.selectors.map(normaliseSelector);
    if (!selectors.every(focuses)) return;
    const declarations = cascadeOrder(node);
    const outline = outlineOf(declarations, library.ring);
    if (outline?.style !== 'solid' || !isVar(outline.color, library.ring)) return;

    const line = node.source?.start?.line ?? 0;
    if (placed.kind === 'layered') {
      rules.push({ kind: 'layered', line, layer: placed.layer });
      return;
    }
    if (placed.kind === 'conditional') {
      rules.push({ kind: 'conditional', line, condition: placed.condition });
      return;
    }
    if (!visible(outline.width)) {
      rules.push({ kind: 'no-outline', line, width: outline.width });
      return;
    }
    const shadow = last(declarations, '--tw-ring-shadow')?.value.trim();
    if (shadow === undefined || !clearShadow(shadow)) {
      rules.push({ kind: 'keeps-halo', line });
      return;
    }
    const offset = last(declarations, 'outline-offset')?.value.trim();
    rules.push({ kind: 'found', line, width: outline.width, offset, flush: !positive(offset) });
    subjects.push(selectors);
  });

  const found = rules.filter((entry) => entry.kind === 'found');
  if (found.length === 0) return { rules, coverage: undefined };
  const selectors = subjects.flat();
  const exclusion = `:not(${normaliseSelector(library.groupControl)})`;
  const covered = (control: string): boolean =>
    selectors.some((s) => covers(s, control, exclusion));
  const group = normaliseSelector(library.inputGroup);
  return {
    rules,
    coverage: {
      missing: {
        actions: library.actions.filter((control) => !covered(control)),
        fields: library.fields.filter((control) => !covered(control)),
      },
      inputGroups: selectors.includes(group),
      flush: found.some((entry) => entry.flush),
    },
  };
}

type Placement =
  | { readonly kind: 'applies' }
  | { readonly kind: 'layered'; readonly layer: string }
  | { readonly kind: 'conditional'; readonly condition: string };

/** Where a rule sits, or undefined when it is nested in another rule. Layered wins. */
function placement(node: Rule): Placement | undefined {
  let conditional: string | undefined;
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (parent.type === 'root') break;
    if (parent.type === 'rule') return undefined;
    const name = parent.name.toLowerCase();
    if (name === 'layer') return { kind: 'layered', layer: parent.params.trim() };
    if (name !== 'supports') conditional ??= `@${parent.name} ${parent.params}`;
  }
  return conditional === undefined
    ? { kind: 'applies' }
    : { kind: 'conditional', condition: conditional };
}

/** Lower case, whitespace collapsed, attribute values in double quotes. */
function normaliseSelector(selector: string): string {
  return selector
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .replace(
      /\[\s*([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*\]/g,
      (_match, name: string, double?: string, single?: string, bare?: string) =>
        `[${name}="${double ?? single ?? bare ?? ''}"]`,
    );
}

/** Whether the selector matches only while something is focused: itself, or inside `:has()`. */
function focuses(selector: string): boolean {
  return selector.endsWith(FOCUS) || /:has\(.*:focus-visible\)$/.test(selector);
}

/**
 * Whether `selector` (normalised) focuses `control` itself. `exclusion`, the library's
 * `:not()` for the control inside an input group, may close the subject and is read past;
 * only that exact text is, so any other `:not()` leaves the control uncovered.
 */
function covers(selector: string, control: string, exclusion: string): boolean {
  if (!selector.endsWith(FOCUS)) return false;
  const written = selector.slice(0, -FOCUS.length).trim();
  const subject = written.endsWith(exclusion)
    ? written.slice(0, -exclusion.length).trim()
    : written;
  if (subject === '' || subject === '*') return true;
  const wanted = normaliseSelector(control);
  return itemsOf(subject).some(
    (item) => item === wanted || (/^[a-z][a-z0-9-]*$/.test(item) && wanted.startsWith(`${item}[`)),
  );
}

/** The selectors in an `:is()` or `:where()` list that is the whole subject, else the subject. */
function itemsOf(subject: string): readonly string[] {
  const inner = /^:(?:is|where)\((.*)\)$/.exec(subject)?.[1];
  if (inner === undefined || !balanced(inner)) return [subject];
  return list.comma(inner).map(normaliseSelector);
}

/** Whether every `(` in `text` closes within it, so an outer `:is(` spans the whole subject. */
function balanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** The rule's declarations in the order they apply: normal, then `!important`. */
function cascadeOrder(node: Rule): readonly Declaration[] {
  const declarations = node.nodes.filter((child): child is Declaration => child.type === 'decl');
  return [
    ...declarations.filter((entry) => entry.important !== true),
    ...declarations.filter((entry) => entry.important === true),
  ];
}

/** The declaration of `prop` that applies, or undefined. Custom properties match exactly. */
function last(declarations: readonly Declaration[], prop: string): Declaration | undefined {
  const matches = (entry: Declaration) =>
    prop.startsWith('--') ? entry.prop === prop : entry.prop.toLowerCase() === prop;
  return declarations.filter(matches).at(-1);
}

/** The outline the rule's own declarations give, or undefined when they set none. */
function outlineOf(declarations: readonly Declaration[], ring: string): Outline | undefined {
  let outline: Outline | undefined;
  for (const entry of declarations) {
    const value = entry.value.trim();
    switch (entry.prop.toLowerCase()) {
      case 'outline':
        outline = shorthand(value, ring);
        break;
      case 'outline-style':
        outline = { ...(outline ?? INITIAL), style: value.toLowerCase() };
        break;
      case 'outline-color':
        outline = { ...(outline ?? INITIAL), color: value };
        break;
      case 'outline-width':
        outline = { ...(outline ?? INITIAL), width: value };
        break;
    }
  }
  return outline;
}

/**
 * `outline: <width> <style> <color>`, in any order; what it leaves out takes its initial value.
 * A `var()` could be either width or colour. The ring's is the colour; any other is taken as
 * the width, which this cannot read, so a rule that leans on one is never counted solid.
 */
function shorthand(value: string, ring: string): Outline {
  let outline = INITIAL;
  let width = false;
  for (const token of list.space(value)) {
    const lower = token.toLowerCase();
    if (STYLES.has(lower)) outline = { ...outline, style: lower };
    else if (LENGTH.test(token) || WIDTH.test(token)) {
      outline = { ...outline, width: token };
      width = true;
    } else if (!width && lower.startsWith('var(') && !isVar(token, ring)) {
      outline = { ...outline, width: token };
      width = true;
    } else outline = { ...outline, color: token };
  }
  return outline;
}

/** `var(<name>)`, with or without a fallback, and no other name. */
function isVar(value: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^var\\(\\s*${escaped}\\s*(?:,[\\s\\S]*)?\\)$`, 'i').test(value.trim());
}

/**
 * Whether a `--tw-ring-shadow` value draws no ring: two to four lengths in a fully transparent
 * colour, `inset` allowed, as Tailwind's own `0 0 #0000`; or a value that leaves it nothing.
 */
function clearShadow(value: string): boolean {
  if (NO_SHADOW.has(value.toLowerCase())) return true;
  const tokens = list.space(value).filter((token) => token.toLowerCase() !== 'inset');
  const colour = tokens.at(-1);
  const lengths = tokens.slice(0, -1);
  return (
    colour !== undefined &&
    transparent(colour) &&
    lengths.length >= 2 &&
    lengths.length <= 4 &&
    lengths.every((token) => LENGTH.test(token))
  );
}

function transparent(colour: string): boolean {
  if (CLEAR.has(colour.toLowerCase())) return true;
  const read = readCssColor(colour);
  return read.kind === 'translucent' && read.alpha === 0;
}

/** Whether an outline width draws something: a keyword, or a length above 0. */
function visible(width: string): boolean {
  if (WIDTH_KEYWORDS.has(width.toLowerCase())) return true;
  return LENGTH.test(width) && Number.parseFloat(width) > 0;
}

/** Whether an `outline-offset` is a length above 0. Anything else draws flush, or is taken so. */
function positive(offset: string | undefined): boolean {
  if (offset === undefined || !LENGTH.test(offset)) return false;
  return Number.parseFloat(offset) > 0;
}
