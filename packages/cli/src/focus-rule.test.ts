import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { CssSyntaxError, parse } from 'postcss';
import { describe, expect, it } from 'vitest';
import type { FocusRules } from './focus-rule.ts';
import { readFocusRules } from './focus-rule.ts';
import { focusRuleCss, shadcn } from './libraries/shadcn.ts';

const read = (css: string): FocusRules => readFocusRules(parse(css), shadcn);

/** shadcn's own snippet (skills/shadcn/design-system.md, `main`, 2026-12-01): actions only. */
const SNIPPET = `:is(button, a[href], [role="button"], [role="tab"], [role="checkbox"], [role="radio"],
  [role="switch"], [role="slider"]):focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  --tw-ring-shadow: 0 0 #0000;
}`;

const FIELDS = ['input', 'textarea', 'select', '[role="combobox"]'];

/** A rule on `selector` with `body` as its declarations. */
const rule = (selector: string, body: string): string => `${selector} {\n${body}\n}`;
const RING = 'outline: 2px solid var(--ring); outline-offset: 2px; --tw-ring-shadow: 0 0 #0000;';

describe('readFocusRules', () => {
  it("finds none in shadcn's default theme, whose base layer only colours the outline", () => {
    const css = readFileSync(new URL('./fixtures/shadcn-neutral.css', import.meta.url), 'utf8');
    expect(read(css)).toEqual({ rules: [], coverage: undefined });
  });

  it("finds shadcn's own rule: offset, covering actions, leaving fields on the halo", () => {
    expect(read(SNIPPET)).toEqual({
      rules: [{ kind: 'found', line: 1, width: '2px', offset: '2px', flush: false }],
      coverage: { missing: { actions: [], fields: FIELDS }, inputGroups: false, flush: false },
    });
  });

  it('finds the rule the CLI suggests, covering every control and input groups', () => {
    expect(read(focusRuleCss(shadcn)).coverage).toEqual({
      missing: { actions: [], fields: [] },
      inputGroups: true,
      flush: false,
    });
  });

  it('rejects the rule inside @layer, where it loses to outline-none', () => {
    expect(read(`@layer base {\n${SNIPPET}\n}`)).toEqual({
      rules: [{ kind: 'layered', line: 2, layer: 'base' }],
      coverage: undefined,
    });
    expect(read(`@layer {\n${SNIPPET}\n}`).rules).toEqual([
      { kind: 'layered', line: 2, layer: '' },
    ]);
  });

  it('rejects it under @media, which applies it only sometimes, and reads through @supports', () => {
    expect(read(`@media (min-width: 640px) {\n${SNIPPET}\n}`).rules).toEqual([
      { kind: 'conditional', line: 2, condition: '@media (min-width: 640px)' },
    ]);
    expect(read(`@supports selector(:focus-visible) {\n${SNIPPET}\n}`).rules).toEqual([
      { kind: 'found', line: 2, width: '2px', offset: '2px', flush: false },
    ]);
  });

  it('rejects a rule that leaves the halo drawn under the outline', () => {
    const kept = SNIPPET.replace('  --tw-ring-shadow: 0 0 #0000;\n', '');
    expect(read(kept)).toEqual({ rules: [{ kind: 'keeps-halo', line: 1 }], coverage: undefined });
    const drawn = SNIPPET.replace('0 0 #0000', '0 0 0 3px var(--ring)');
    expect(read(drawn).rules).toEqual([{ kind: 'keeps-halo', line: 1 }]);
  });

  it('takes any transparent shadow, or none, as the halo cleared', () => {
    for (const shadow of [
      '0 0 transparent',
      '0 0 #00000000',
      '0 0 0 0 #0000',
      '0 0 0 0 rgb(0 0 0 / 0)',
      'inset 0 0 #0000',
      'none',
      'initial',
      'unset',
    ]) {
      expect(read(SNIPPET.replace('0 0 #0000', shadow)).rules[0]?.kind, shadow).toBe('found');
    }
  });

  it('rejects an outline of no width, which draws nothing once the halo is cleared', () => {
    for (const [outline, width] of [
      ['outline: 0 solid var(--ring);', '0'],
      ['outline: 2px solid var(--ring); outline-width: 0px;', '0px'],
      ['outline: calc(var(--w) * 1px) solid var(--ring);', 'calc(var(--w) * 1px)'],
      ['outline: var(--focus-width) solid var(--ring);', 'var(--focus-width)'],
    ] as const) {
      const css = rule(
        'button:focus-visible',
        `${outline} outline-offset: 2px; --tw-ring-shadow: 0 0 #0000;`,
      );
      expect(read(css), outline).toEqual({
        rules: [{ kind: 'no-outline', line: 1, width }],
        coverage: undefined,
      });
    }
    for (const width of ['thin', 'medium', 'thick', '0.5px']) {
      const css = rule('button:focus-visible', RING.replace('2px solid', `${width} solid`));
      expect(read(css).rules[0]?.kind, width).toBe('found');
    }
  });

  it('reads a ring with no offset, or one of 0 or less, as flush', () => {
    const at = (offset: string | undefined) =>
      read(
        rule(
          'button:focus-visible',
          `outline: 2px solid var(--ring); ${offset === undefined ? '' : `outline-offset: ${offset};`} --tw-ring-shadow: 0 0 #0000;`,
        ),
      );
    expect(at(undefined).rules).toEqual([
      { kind: 'found', line: 1, width: '2px', offset: undefined, flush: true },
    ]);
    expect(at('0').coverage?.flush).toBe(true);
    expect(at('-1px').coverage?.flush).toBe(true);
    expect(at('0.125rem').coverage?.flush).toBe(false);
  });

  it('takes an offset it cannot read as flush, so the ring is also graded where it touches', () => {
    const css = rule('button:focus-visible', RING.replace('2px;', 'calc(1px + 1px);'));
    expect(read(css).rules).toEqual([
      { kind: 'found', line: 1, width: '2px', offset: 'calc(1px + 1px)', flush: true },
    ]);
  });

  it('reads longhands, the last declaration of each, and !important over order', () => {
    const longhands = rule(
      'button:focus-visible',
      'outline-style: solid; outline-color: var(--ring); outline-width: 3px; outline-offset: 1px; --tw-ring-shadow: 0 0 #0000;',
    );
    expect(read(longhands).rules).toEqual([
      { kind: 'found', line: 1, width: '3px', offset: '1px', flush: false },
    ]);
    const overridden = rule('button:focus-visible', `${RING} outline-color: var(--primary);`);
    expect(read(overridden).rules).toEqual([]);
    const important = rule(
      'button:focus-visible',
      `${RING.replace('var(--ring);', 'var(--ring) !important;')} outline-color: var(--primary);`,
    );
    expect(read(important).rules[0]?.kind).toBe('found');
    const noWidth = rule('button:focus-visible', RING.replace('2px solid', 'solid'));
    expect(read(noWidth).rules[0]).toMatchObject({ kind: 'found', width: 'medium' });
  });

  it('passes over rules that are not a solid ring outline on focus-visible alone', () => {
    for (const css of [
      rule('button:focus', RING),
      rule('button:focus-visible, button:hover', RING),
      rule('button:not(:focus-visible)', RING),
      rule('button:focus-visible', RING.replace('solid', 'dashed')),
      rule('button:focus-visible', RING.replace('var(--ring)', 'var(--primary)')),
      rule('button:focus-visible', RING.replace('var(--ring)', 'var(--ring-strong)')),
      `button {\n  &:focus-visible {\n    ${RING}\n  }\n}`,
    ]) {
      expect(read(css), css).toEqual({ rules: [], coverage: undefined });
    }
  });

  it('unions coverage across rules, and counts a bare :focus-visible as every control', () => {
    const fields = rule(':is(input, textarea, select, [role=combobox]):focus-visible', RING);
    expect(read(`${SNIPPET}\n${fields}`).coverage).toEqual({
      missing: { actions: [], fields: [] },
      inputGroups: false,
      flush: false,
    });
    expect(read(rule(':focus-visible', RING)).coverage?.missing).toEqual({
      actions: [],
      fields: [],
    });
    expect(read(rule('*:focus-visible', RING)).coverage?.missing).toEqual({
      actions: [],
      fields: [],
    });
  });

  it("matches controls as written, whatever the quotes, and counts a bare a as shadcn's a[href]", () => {
    const css = rule(
      ':is(a, [role=button], [role=\'tab\'], [role="checkbox"], [role=radio], [role=switch], [ROLE=slider], button.primary):focus-visible',
      RING,
    );
    expect(read(css).coverage?.missing.actions).toEqual(['button']);
  });

  it('counts a control only when the rule focuses the control itself', () => {
    const css = rule('.dark button:focus-visible, form :is(input, select):focus-visible', RING);
    expect(read(css).coverage?.missing).toEqual({
      actions: shadcn.actions,
      fields: FIELDS,
    });
  });

  it("reads past the library's own exclusion of an input group's control, and no other :not()", () => {
    const list = ':is(input, textarea, select, [role=combobox])';
    for (const css of [
      rule(`${list}:not([data-slot='input-group-control']):focus-visible`, RING),
      rule(`${list}:not( [data-slot="input-group-control"] ):focus-visible`, RING),
    ]) {
      expect(read(css).coverage?.missing.fields, css).toEqual([]);
    }
    const bare = rule('input:not([data-slot="input-group-control"]):focus-visible', RING);
    expect(read(bare).coverage?.missing.fields).toEqual([
      'textarea',
      'select',
      '[role="combobox"]',
    ]);
    const other = rule(`${list}:not(.quiet):focus-visible`, RING);
    expect(read(other).coverage?.missing.fields).toEqual(FIELDS);
  });

  it('never throws on a stylesheet that parses', () => {
    const piece = fc.constantFrom(
      'button',
      ':focus-visible',
      ':is(',
      ':has(',
      ')',
      ',',
      ' {',
      '}',
      'outline:',
      'outline-offset:',
      ' 2px',
      ' solid',
      ' var(--ring)',
      ';',
      '--tw-ring-shadow: 0 0 #0000;',
      '@layer base',
      '@media (x)',
      '&',
      '\n',
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
        let root;
        try {
          root = parse(pieces.join(''));
        } catch (error) {
          if (error instanceof CssSyntaxError) return;
          throw error;
        }
        readFocusRules(root, shadcn);
      }),
    );
  });
});

describe('focusRuleCss', () => {
  it("writes shadcn's snippet with the fields and input groups added, the group's control left out", () => {
    expect(focusRuleCss(shadcn)).toBe(`:is(
  button,
  a[href],
  [role="button"],
  [role="tab"],
  [role="checkbox"],
  [role="radio"],
  [role="switch"],
  [role="slider"],
  input,
  textarea,
  select,
  [role="combobox"]
):not([data-slot="input-group-control"]):focus-visible,
[data-slot="input-group"]:has([data-slot="input-group-control"]:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  --tw-ring-shadow: 0 0 #0000;
}
`);
  });
});
