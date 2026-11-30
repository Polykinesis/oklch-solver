/**
 * `oklch-solver audit <tokens.css> <config>`: re-check a tokens file already on disk.
 *
 * Reads the custom properties back from the `:root` block and the dark block the CSS
 * exporter writes, under the config's `darkSelector` and no other, and runs the library's
 * audit on the strings as found. A value
 * edited by hand into something the audit cannot read, a hex for instance, is reported as
 * unreadable rather than skipped. A block under any other selector that declares custom
 * properties is an error, not skipped: a rescoped block would otherwise hide a whole
 * theme from the audit while the command passes.
 */
import type { Mode, Oklch, Token, TokenSet } from '@polykinesis/oklch-solver';
import { parseEmittedOklch } from '@polykinesis/oklch-solver';
import type { ConfigError, DarkSelector, ParseResult } from '../config.ts';
import { DARK_SELECTORS } from '../config.ts';
import { buildReport, reportJson, reportMarkdown } from '../report.ts';
import { checkWiring } from '../wiring.ts';
import type { CommandOutcome } from './shared.ts';
import { loadConfig, readText } from './shared.ts';

export interface AuditOptions {
  readonly tokens: string;
  readonly config: string;
  /** The project's own stylesheet, checked for wiring as well; see wiring.ts. */
  readonly stylesheet?: string | undefined;
  readonly json: boolean;
}

export async function auditCommand(options: AuditOptions): Promise<CommandOutcome> {
  const [text, config] = await Promise.all([
    readText(options.tokens, '<tokens.css>'),
    loadConfig(options.config),
  ]);
  const errors: ConfigError[] = [
    ...(text.kind === 'invalid' ? text.errors : []),
    ...(config.kind === 'invalid' ? config.errors : []),
  ];
  if (text.kind === 'invalid' || config.kind === 'invalid') return { kind: 'invalid', errors };

  const sets = parseTokensCss(text.value, options.tokens, config.value.darkSelector);
  if (sets.kind === 'invalid') return sets;

  const report = buildReport(sets.value, config.value);
  const { stylesheet } = options;
  if (stylesheet === undefined) {
    const output = options.json ? reportJson(report) : reportMarkdown(report);
    return { kind: report.ok ? 'pass' : 'unmet', output };
  }

  const sheet = await readText(stylesheet, '--stylesheet');
  if (sheet.kind === 'invalid') return sheet;
  const wiring = checkWiring(sheet.value, stylesheet, options.tokens, sets.value, config.value);
  if (wiring.kind === 'invalid') return wiring;
  const wired = wiring.value.length === 0;
  const ok = report.ok && wired;
  const output = options.json
    ? reportJson(
        { ...report, ok },
        { stylesheet: { file: stylesheet, ok: wired, failureLines: wiring.value } },
      )
    : `${reportMarkdown(report)}\n${[
        `## stylesheet: ${stylesheet}`,
        '',
        ...(wired
          ? ['Imports the solved files in order and declares none of their properties.']
          : ['### Unmet', '', ...wiring.value.map((line) => `- ${line}`)]),
      ].join('\n')}\n`;
  return { kind: ok ? 'pass' : 'unmet', output };
}

/** Whitespace and quote style do not change a selector; anything else does. */
function normalise(selector: string): string {
  return selector
    .replace(/\s+/g, '')
    .replace(/'/g, '"')
    .replace(/^\[data-theme=dark\]$/, '[data-theme="dark"]');
}

/**
 * Which block a selector is: light, dark under the config's selector, or the other allowed
 * dark selector, which is named in the error so the fix is one config line.
 */
function modeFor(
  selector: string,
  darkSelector: DarkSelector,
): Mode | { readonly otherDark: DarkSelector } | undefined {
  const normal = normalise(selector);
  if (normal === ':root') return 'light';
  if (normal === darkSelector) return 'dark';
  const other = DARK_SELECTORS.find((option) => option === normal);
  return other === undefined ? undefined : { otherDark: other };
}

/**
 * Not a colour, and never read. `Token` requires one; the audit reads only `css`, so a
 * value it cannot parse still reaches it and is reported, instead of being dropped here.
 */
const UNKNOWN: Oklch = { l: Number.NaN, c: Number.NaN, h: Number.NaN };

const DECLARATION = /--([\w-]+)\s*:\s*([^;]+)/g;

export function parseTokensCss(
  css: string,
  file: string,
  darkSelector: DarkSelector,
): ParseResult<TokenSet[]> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const byMode = new Map<Mode, Map<string, Token>>();
  const errors: ConfigError[] = [];

  for (const block of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [, selector = '', body = ''] = block;
    const declarations = [...body.matchAll(DECLARATION)];
    const mode = modeFor(selector.trim(), darkSelector);
    if (mode === undefined || typeof mode === 'object') {
      // Blocks with no custom properties cannot hide a token, so they are ignored.
      if (declarations.length > 0) {
        const shown = selector.trim().replace(/\s+/g, ' ');
        errors.push({
          path: '<tokens.css>',
          got: `${JSON.stringify(file)}, a \`${shown}\` block declaring ${String(declarations.length)} custom ${declarations.length === 1 ? 'property' : 'properties'}`,
          expected: `custom properties only under :root and ${darkSelector}`,
          hint:
            mode === undefined
              ? 'audit reads the blocks solve wrote. Restore the selector, or move other rules to another file.'
              : `The config's darkSelector is ${darkSelector}, but this file's dark block is ${mode.otherDark}. Set "darkSelector": ${JSON.stringify(mode.otherDark)} in the config, or solve again.`,
        });
      }
      continue;
    }
    const tokens = byMode.get(mode) ?? new Map<string, Token>();
    byMode.set(mode, tokens);
    // Later declarations win, as they do in the cascade.
    for (const [, name = '', raw = ''] of declarations) {
      const value = raw.trim();
      tokens.set(name, { name, css: value, color: parseEmittedOklch(value) ?? UNKNOWN });
    }
  }

  if (errors.length > 0) return { kind: 'invalid', errors };

  if (byMode.size === 0) {
    return {
      kind: 'invalid',
      errors: [
        {
          path: '<tokens.css>',
          got: `${JSON.stringify(file)}, with no :root or ${darkSelector} block`,
          expected: 'a tokens.css written by oklch-solver solve',
        },
      ],
    };
  }

  const order: readonly Mode[] = ['light', 'dark'];
  return {
    kind: 'valid',
    value: order.flatMap((mode) => {
      const tokens = byMode.get(mode);
      return tokens === undefined ? [] : [{ mode, tokens, outcomes: new Map() }];
    }),
  };
}
