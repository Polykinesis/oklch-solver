/**
 * The audit step of `pnpm check`.
 *
 * Builds the default configuration in both themes, re-derives every constraint from the
 * emitted values, and fails the build on any that does not hold. A palette that does not
 * pass does not ship.
 */
import { audit, buildTokens, defaultConfig, describeFailure } from '../src/index.ts';
import type { Mode } from '../src/index.ts';

const MODES: readonly Mode[] = ['light', 'dark'];

let failed = false;

for (const mode of MODES) {
  const set = buildTokens(defaultConfig, mode);
  const result = audit(set, defaultConfig);

  if (result.failures.length === 0) {
    process.stdout.write(
      `${mode}: all ${String(result.checked)} contrast constraints hold across ${String(set.tokens.size)} tokens\n`,
    );
    continue;
  }

  failed = true;
  process.stdout.write(
    `${mode}: ${String(result.failures.length)} of ${String(result.checked)} constraints unmet\n`,
  );
  for (const failure of result.failures) {
    process.stdout.write(`  ${describeFailure(failure)}\n`);
  }
}

process.exit(failed ? 1 : 0);
