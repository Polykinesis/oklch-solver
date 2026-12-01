/**
 * What the CLI knows about shadcn/ui, kept in one table (ADR-0018). Everywhere else it reads
 * the stylesheet's own names and stays library-agnostic.
 *
 * Source: shadcn/ui `main`, skills/shadcn/design-system.md, read through Context7 on
 * 2026-12-01, for the focus rule and its action selectors. The field and input-group
 * selectors are ADR-0018's own. The input-group one stays only if a real project shows it
 * rendering (plan step 34); until then it is unverified.
 */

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
  inputGroup: '[data-slot="input-group"]:has([data-slot="input-group-control"]:focus-visible)',
};

/**
 * The rule a suggestion offers: a solid outline in the ring colour, offset from the control,
 * with the translucent halo cleared. It goes unlayered, after the theme blocks, because
 * inside `@layer` it loses to Tailwind's `outline-none`.
 */
export function focusRuleCss(library: FocusLibrary): string {
  const controls = [...library.actions, ...library.fields].map((selector) => `  ${selector}`);
  return [
    ':is(',
    controls.join(',\n'),
    '):focus-visible,',
    `${library.inputGroup} {`,
    `  outline: 2px solid var(${library.ring});`,
    '  outline-offset: 2px;',
    '  --tw-ring-shadow: 0 0 #0000;',
    '}',
    '',
  ].join('\n');
}
