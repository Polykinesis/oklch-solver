/**
 * `audit --stylesheet`: is the project's own stylesheet wired to the solved files?
 *
 * The audit grades `tokens.css`, but the page shows whatever the cascade applies. A colour
 * the stylesheet still declares under a name the solved files declare wins over the graded
 * one, as shadcn's own `globals.css` colours do when left in, and nothing else notices.
 * So each such declaration is a failure, with its line and the block it sits in. So is a
 * missing `@import` of `tokens.css`, or of `tokens.tailwind.css` where the config uses
 * shadcn's names (or the stylesheet imports it already), and imports in the wrong order:
 * Tailwind, then `tokens.css`, then `tokens.tailwind.css`, as the skills say.
 */
import { basename, dirname, resolve } from 'node:path';
import type { TokenSet } from '@polykinesis/oklch-solver';
import type { AtRule, Declaration } from 'postcss';
import { CssSyntaxError, parse } from 'postcss';
import type { CliConfig, ConfigError, ParseResult } from './config.ts';
import { tailwindBindings } from './exporters/tailwind.ts';

export const TAILWIND_FILE = 'tokens.tailwind.css';

/**
 * Every custom property the solved files declare, and which file declares it. The
 * `tokens.tailwind.css` names count only where that file is in use: without it, a
 * `--color-*` the stylesheet declares is the project's own binding, not a leftover.
 */
function solvedNames(
  sets: readonly TokenSet[],
  config: CliConfig,
  withTailwind: boolean,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const set of sets) {
    for (const name of set.tokens.keys()) names.set(`--${name}`, 'tokens.css');
  }
  const bindings = withTailwind ? tailwindBindings(config) : undefined;
  if (bindings?.kind === 'valid') {
    for (const alias of bindings.value.aliases) names.set(`--${alias.name}`, TAILWIND_FILE);
    for (const binding of bindings.value.theme) {
      names.set(`--color-${binding.name}`, TAILWIND_FILE);
    }
  }
  return names;
}

/** The block a declaration sits in, as a reader would name it: `:root`, `@theme inline`. */
function blockOf(declaration: Declaration): string {
  const parent = declaration.parent;
  if (parent?.type === 'rule') return parent.selector.replace(/\s+/g, ' ').trim();
  if (parent?.type === 'atrule') return `@${parent.name} ${parent.params}`.trim();
  return 'the top level';
}

const IMPORT_PATH = /^(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?/;

/**
 * The problems with how `stylesheet` uses the solved files, one line each; empty when it
 * imports them in order and declares none of their properties.
 */
export function checkWiring(
  css: string,
  stylesheet: string,
  tokens: string,
  sets: readonly TokenSet[],
  config: CliConfig,
): ParseResult<string[]> {
  let root;
  try {
    root = parse(css, { from: stylesheet });
  } catch (error) {
    if (!(error instanceof CssSyntaxError)) throw error;
    const parseError: ConfigError = {
      path: '--stylesheet',
      got: `${JSON.stringify(stylesheet)}, line ${String(error.line ?? '?')}: ${error.reason}`,
      expected: 'a stylesheet that parses',
    };
    return { kind: 'invalid', errors: [parseError] };
  }

  const tokensPath = resolve(tokens);
  const tailwindPath = resolve(dirname(tokens), TAILWIND_FILE);
  const imports: {
    readonly target: 'tailwindcss' | 'tokens' | 'tailwind' | 'other';
    readonly line: number;
  }[] = [];
  root.walkAtRules('import', (rule: AtRule) => {
    const path = IMPORT_PATH.exec(rule.params.trim())?.[1] ?? '';
    const resolved = resolve(dirname(stylesheet), path);
    const target =
      path === 'tailwindcss'
        ? 'tailwindcss'
        : resolved === tokensPath || basename(path) === basename(tokens)
          ? 'tokens'
          : resolved === tailwindPath || basename(path) === TAILWIND_FILE
            ? 'tailwind'
            : 'other';
    imports.push({ target, line: rule.source?.start?.line ?? 0 });
  });
  const at = (target: string) => imports.findIndex((entry) => entry.target === target);
  const tokensAt = at('tokens');
  const tailwindAt = at('tailwind');
  const frameworkAt = at('tailwindcss');
  const wantsTailwind = config.tailwind.names === 'shadcn' || tailwindAt !== -1;

  const problems: string[] = [];
  const names = solvedNames(sets, config, wantsTailwind);
  root.walkDecls((declaration) => {
    const file = names.get(declaration.prop);
    if (file === undefined) return;
    problems.push(
      `${stylesheet} line ${String(declaration.source?.start?.line ?? 0)}, ${blockOf(declaration)}: declares ${declaration.prop}, which ${file} declares. The stylesheet's value wins, so the page does not show what the audit graded. Delete it.`,
    );
  });

  if (tokensAt === -1) {
    problems.push(
      `${stylesheet} does not import ${tokens}, so none of the solved colours reach the page.`,
    );
  }
  if (wantsTailwind && tailwindAt === -1) {
    problems.push(
      `${stylesheet} does not import ${TAILWIND_FILE}, so the utilities do not read the solved colours.`,
    );
  }
  if (tokensAt !== -1 && frameworkAt > tokensAt) {
    problems.push(`${stylesheet} imports ${tokens} before tailwindcss. Import Tailwind first.`);
  }
  if (tokensAt !== -1 && tailwindAt !== -1 && tailwindAt < tokensAt) {
    problems.push(
      `${stylesheet} imports ${TAILWIND_FILE} before ${tokens}. Import ${tokens} first: ${TAILWIND_FILE} only binds to it.`,
    );
  }
  return { kind: 'valid', value: problems };
}
