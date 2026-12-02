/**
 * What the CLI knows about shadcn/ui, kept in one table (ADR-0018). Everywhere else it reads
 * the stylesheet's own names and stays library-agnostic.
 *
 * Source: shadcn/ui `main`, skills/shadcn/design-system.md, read through Context7 on
 * 2026-12-01, for the focus rule and its action selectors. The field and input-group
 * selectors are ADR-0018's own. The input-group ones match a real project's
 * `input-group.tsx` (2026-12-02): the group carries `data-slot="input-group"` and its input or
 * textarea `data-slot="input-group-control"`. That they render in a real build is plan step 34.
 */

/** The control inside an input group. Its group draws the ring, so the control must not. */
const GROUP_CONTROL = '[data-slot="input-group-control"]';

/** A component library's focus ring, and the rule that draws it solid. */
export interface FocusLibrary {
  /** The custom property the ring is painted in. */
  readonly ring: string;
  /** The fill a flush ring meets: the default button's. */
  readonly fill: string;
  /** The class that paints the translucent ring (the halo), and the opacity it applies. */
  readonly halo: { readonly className: string; readonly alpha: number };
  /** The class that draws the control's border in the ring colour, solid. */
  readonly border: string;
  /** Controls that act. shadcn's own rule covers these. */
  readonly actions: readonly string[];
  /** Controls that take input, which shadcn's own rule leaves on the halo. */
  readonly fields: readonly string[];
  /** A container that draws the ring for the control focused inside it. */
  readonly inputGroup: string;
  /**
   * The control inside `inputGroup`. It is also a field, so the rule leaves it out with
   * `:not()`; otherwise it draws a second outline inside the group's.
   */
  readonly groupControl: string;
}

export const shadcn: FocusLibrary = {
  ring: '--ring',
  fill: '--primary',
  halo: { className: 'ring-ring/50', alpha: 0.5 },
  border: 'border-ring',
  actions: [
    'button',
    'a[href]',
    '[role="button"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="slider"]',
  ],
  fields: ['input', 'textarea', 'select', '[role="combobox"]'],
  inputGroup: `[data-slot="input-group"]:has(${GROUP_CONTROL}:focus-visible)`,
  groupControl: GROUP_CONTROL,
};

/**
 * The rule a suggestion offers: a solid outline in the ring colour, offset from the control,
 * with the translucent halo cleared. It goes unlayered, after the theme blocks, because
 * inside `@layer` it loses to Tailwind's `outline-none`. The control inside an input group is
 * left out, so its ring draws once, on the group; measured in Chromium (2026-12-02), without
 * the `:not()` both the group and the control draw an outline.
 */
export function focusRuleCss(library: FocusLibrary): string {
  const controls = [...library.actions, ...library.fields].map((selector) => `  ${selector}`);
  return [
    ':is(',
    controls.join(',\n'),
    `):not(${library.groupControl}):focus-visible,`,
    `${library.inputGroup} {`,
    `  outline: 2px solid var(${library.ring});`,
    '  outline-offset: 2px;',
    '  --tw-ring-shadow: 0 0 #0000;',
    '}',
    '',
  ].join('\n');
}
