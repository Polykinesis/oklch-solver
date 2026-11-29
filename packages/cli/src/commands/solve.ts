/**
 * `oklch-solver solve <config>`: build each theme, audit it, report, and write files.
 *
 * Files are written only when every constraint holds. A palette that fails its own audit
 * does not ship, so a failing solve reports and writes nothing (exit 1). Without `--out`
 * it only reports, which is the dry run.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Mode } from '@polykinesis/oklch-solver';
import { buildTokens } from '@polykinesis/oklch-solver';
import { toCss } from '../exporters/css.ts';
import { dtcgFileName, serialiseDtcg } from '../exporters/dtcg.ts';
import { tailwindBindings, toTailwind } from '../exporters/tailwind.ts';
import { buildReport, reportJson, reportMarkdown } from '../report.ts';
import type { CommandOutcome } from './shared.ts';
import { fsError, invalid, loadConfig } from './shared.ts';

export type Format = 'css' | 'tailwind' | 'dtcg';

export interface SolveOptions {
  readonly config: string;
  readonly modes: readonly Mode[];
  readonly formats: readonly Format[];
  readonly out: string | undefined;
  readonly json: boolean;
}

export async function solveCommand(options: SolveOptions): Promise<CommandOutcome> {
  const config = await loadConfig(options.config);
  if (config.kind === 'invalid') return config;
  // Checked only when Tailwind is asked for: a name clash in a paid exporter must not
  // refuse a config that is fine for tokens.css.
  if (options.formats.includes('tailwind')) {
    const names = tailwindBindings(config.value);
    if (names.kind === 'invalid') {
      return {
        kind: 'invalid',
        errors: names.errors.map((error) => ({
          ...error,
          path: `${options.config}: ${error.path}`,
        })),
      };
    }
  }

  const sets = options.modes.map((mode) => buildTokens(config.value, mode));
  const report = buildReport(sets, config.value);

  let files: readonly string[] = [];
  if (options.out !== undefined && report.ok) {
    const outputs = new Map<string, string>();
    for (const format of options.formats) {
      switch (format) {
        case 'css':
          outputs.set('tokens.css', toCss(sets, config.value.darkSelector));
          break;
        case 'tailwind': {
          // Bindings are inert without the values, so they never ship alone: tokens.css
          // holds every colour and the Tailwind file only points at it.
          outputs.set('tokens.css', toCss(sets, config.value.darkSelector));
          outputs.set(
            'tokens.tailwind.css',
            toTailwind(
              config.value,
              sets.map((set) => set.mode),
            ),
          );
          break;
        }
        case 'dtcg':
          for (const set of sets) outputs.set(dtcgFileName(set.mode), serialiseDtcg(set));
          break;
      }
    }

    const dir = options.out;
    try {
      await mkdir(dir, { recursive: true });
      for (const [name, text] of outputs) await writeFile(join(dir, name), text);
    } catch (error) {
      const mapped = fsError(error, dir, '--out');
      if (mapped === undefined) throw error;
      return invalid({ ...mapped, expected: 'a directory that can be written to' });
    }
    files = [...outputs.keys()].map((name) => join(dir, name));
  }

  const unmet = report.modes.reduce((sum, mode) => sum + mode.unmet, 0);
  const output = options.json
    ? reportJson(report, { files })
    : `${reportMarkdown(report)}\n${footer(options.out, files, unmet)}\n`;
  return { kind: report.ok ? 'pass' : 'unmet', output };
}

function footer(out: string | undefined, files: readonly string[], unmet: number): string {
  if (unmet > 0) {
    return `No files written: ${String(unmet)} constraints unmet. A palette that fails its audit does not ship.`;
  }
  if (out === undefined) return 'Nothing written. Pass --out <dir> to write files.';
  return ['Wrote:', ...files.map((file) => `- ${file}`)].join('\n');
}
