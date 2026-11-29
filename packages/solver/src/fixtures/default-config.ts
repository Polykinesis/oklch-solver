/**
 * The prototype's default configuration, in the units this package uses.
 *
 * The prototype carried hue and chroma as integers because they came off sliders;
 * chroma there was thousandths. Here chroma is real OKLCH chroma and depth is a
 * lightness, so the interface conversion stays in the interface.
 *
 * This is the regression fixture. Its emitted values are snapshotted and its constraint
 * count is asserted, so a change to the ramp constants shows up as a diff rather than
 * as a palette that quietly moved.
 *
 * Three products rather than the prototype's two, with placeholder names that mean
 * nothing. The third is here to widen what the fixture covers: the first two sit 2 degrees
 * apart in blue, which exercises one corner of the gamut and calls it tested. It also
 * brings the constraint count to 46, which is the number the plan and the editor spec were
 * already written around.
 */
import type { SolverConfig } from '../types.ts';

export const defaultConfig: SolverConfig = {
  neutral: { hue: 265, chroma: 0.012, depth: 0.18 },
  products: [
    { key: 'north', name: 'North', hue: 254, chroma: 0.15 },
    { key: 'east', name: 'East', hue: 252, chroma: 0.07 },
    { key: 'south', name: 'South', hue: 318, chroma: 0.12 },
  ],
  semantics: [
    { key: 'success', label: 'Success', hue: 152, chroma: 0.13 },
    { key: 'warning', label: 'Warning', hue: 72, chroma: 0.11 },
    { key: 'danger', label: 'Danger', hue: 26, chroma: 0.185 },
    { key: 'info', label: 'Info', hue: 265, chroma: 0.03 },
  ],
};
