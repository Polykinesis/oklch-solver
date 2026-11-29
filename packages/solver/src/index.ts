/**
 * @polykinesis/oklch-solver
 *
 * OKLCH maths and the constraint solver. Zero runtime dependencies, no DOM, no framework,
 * no I/O. It is the part whose correctness is the product.
 */
export type {
  FixedTokenName,
  KeptOutcome,
  LinearRgb,
  Mode,
  NeutralInput,
  Oklch,
  ProductInput,
  ProductTokenName,
  SemanticInput,
  SemanticTokenName,
  SolveOutcome,
  SolverConfig,
  Token,
  TokenOutcome,
  TokenSet,
} from './types.ts';

export {
  clamp01,
  contrastRatio,
  isInGamut,
  oklchToLinearSrgb,
  relativeLuminance,
} from './oklch.ts';

export {
  CHROMA_DECIMALS,
  HUE_DECIMALS,
  LIGHTNESS_DECIMALS,
  LIGHTNESS_STEP,
  floorChroma,
  formatOklch,
  quantizeHue,
  quantizeLightness,
} from './quantize.ts';

export { fitChroma, fitColor } from './fit.ts';
export { LIGHTNESS_MAX, LIGHTNESS_MIN, solve } from './solve.ts';
export type { SolveRequest } from './solve.ts';
export {
  SOLVE_TARGETS,
  buildTokens,
  getToken,
  productTokenNames,
  semanticTokenNames,
} from './tokens.ts';

export type { AuditFailure, AuditResult, Constraint, ConstraintKind } from './audit/index.ts';
export { WCAG, audit, constraintsFor, describeFailure, parseEmittedOklch } from './audit/index.ts';

// The audit's own contrast maths, separate from `contrastRatio` above on purpose. A caller
// that verifies a solved colour (the CLI's `fit`) must grade it with this, not with the
// solver's maths, or the check proves nothing. See audit/colour.ts.
export { auditContrast } from './audit/colour.ts';

export { defaultConfig } from './fixtures/default-config.ts';
