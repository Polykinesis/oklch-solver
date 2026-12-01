/**
 * Arguments in, `{ code, stdout, stderr }` out. No process access, so it is testable whole.
 *
 * Exit codes: 0 everything holds, 1 a constraint is unmet, 2 the input could not be used,
 * 3 a bug in this tool, 4 a paid feature without a valid key (see key.ts). 3 exists so a
 * crash is never mistaken for an unmet constraint, which is what Node's default exit code
 * of 1 would claim. 4 exists so an agent can tell "buy the skill" from "fix the input".
 *
 * `node:util` `parseArgs`, strict, no framework. No prompts and no colour codes: the
 * main caller is an agent reading stdout.
 */
import { parseArgs } from 'node:util';
import type { Mode } from '@polykinesis/oklch-solver';
import type { ConfigError } from './config.ts';
import type { KeyContext } from './key.ts';
import { DEFAULT_KEY_CONTEXT, checkKey, describeKey } from './key.ts';
import { auditCommand } from './commands/audit.ts';
import { checkCommand } from './commands/check.ts';
import { fixCommand } from './commands/fix.ts';
import { DEFAULT_RATIO, fitCommand } from './commands/fit.ts';
import { helpCommand, isTopic } from './commands/help.ts';
import { DEFAULT_CONFIG_PATH, init } from './commands/init.ts';
import { pairsCommand } from './commands/pairs.ts';
import type { Command, CommandOutcome } from './commands/shared.ts';
import { COMMANDS, errorCode, packageVersion } from './commands/shared.ts';
import type { Format } from './commands/solve.ts';
import { solveCommand } from './commands/solve.ts';

export type ExitCode = 0 | 1 | 2 | 3 | 4;

export interface CliResult {
  readonly code: ExitCode;
  readonly stdout: string;
  readonly stderr: string;
}

export const HELP = `oklch-solver: accessible OKLCH palettes, solved and audited against WCAG 2.2.

Usage:
  oklch-solver init [path] [options]       Write a starter config (default ${DEFAULT_CONFIG_PATH}).
                                           Never overwrites.
      --brand <key>=<colour>               Repeatable. One product per brand colour, read
                                           as fit reads it: --brand 'app=#2563eb'.
      --detect                             Read package.json, components.json and the
                                           stylesheet for shadcn/ui, Tailwind 4 and dark
                                           mode by class, and set the config to match.
  oklch-solver solve <config> [options]    Solve token sets, audit them, report.
      --mode light|dark|both               Themes to solve (default light). dark and both
                                           need --key.
      --format css|tailwind|dtcg           Repeatable (default css). tailwind and dtcg need
                                           --key. tailwind also writes tokens.css, which
                                           its bindings need.
      --out <dir>                          Write files here. Only written if every
                                           constraint holds. Without it, report only.
  oklch-solver audit <tokens.css> <config> Re-check a tokens.css already on disk.
      --stylesheet <file.css>              Also check the project's stylesheet imports
                                           tokens.css (and tokens.tailwind.css) in order
                                           and redeclares none of their properties.
  oklch-solver pairs <file.css> [options] Draft the pairs.json check grades, from the
                                           stylesheet's names: its themes, shadcn/ui's
                                           pairs, each --x-foreground on --x. Lists the
                                           colours it could not classify. Never overwrites.
      --out <path>                         Write it here (default: pairs.json beside it).
  oklch-solver check <file.css> <pairs.json> [options]
                                           Grade any stylesheet's colours against the
                                           pairs a pairs.json declares: hex, oklch(),
                                           rgb(), hsl(), var() chains, @media, @theme.
      --fix                                Write a repaired copy, <file>.fixed.css, that
                                           passes. Needs --key. Never writes <file.css>.
      --out <path>                         With --fix: write the copy here instead.
  oklch-solver fit <colour> --against <colour> [options]
                                           Move one colour's lightness until it clears a
                                           ratio against one background. Hex or oklch().
                                           Without --key, reads the colour and its ratio
                                           only.
      --ratio <n>                          Ratio to clear (default ${String(DEFAULT_RATIO)}).
      --mode light|dark                    light goes darker, dark goes lighter
                                           (default: whichever side it is already on).
  oklch-solver help [command]              A command's full page: what it reads, how to read
                                           its report, a worked example. With no command,
                                           lists the pages.

  --key <key>                              Any command: unlocks the paid features. The paid
                                           oklch-solver skill supplies it. init, help, audit,
                                           check and a free solve ignore it; fit checks any
                                           key it is given, since a key asks for the fit. A
                                           key covers every CLI released on or before its
                                           date.
  --json                                   Any command: machine-readable output on stdout.
  --help                                   This overview. After a command, that command's
                                           full page, as help <command> prints it.
  --version

Quote hex colours: '#2563eb'. Unquoted, the shell reads # as the start of a comment.

Exit codes: 0 all constraints hold, 1 a constraint is unmet, 2 invalid input, 3 internal error,
4 a paid feature without a valid key.
`;

const OPTIONS = {
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  mode: { type: 'string' },
  format: { type: 'string', multiple: true },
  out: { type: 'string' },
  against: { type: 'string' },
  ratio: { type: 'string' },
  key: { type: 'string' },
  fix: { type: 'boolean' },
  brand: { type: 'string', multiple: true },
  detect: { type: 'boolean' },
  stylesheet: { type: 'string' },
} as const;

/** Which options each command accepts. The rest are rejected by name, not ignored. */
const ALLOWED: Readonly<Record<Command, readonly string[]>> = {
  init: ['json', 'key', 'brand', 'detect'],
  solve: ['json', 'key', 'mode', 'format', 'out'],
  audit: ['json', 'key', 'stylesheet'],
  pairs: ['json', 'key', 'out'],
  check: ['json', 'key', 'fix', 'out'],
  fit: ['json', 'key', 'against', 'ratio', 'mode'],
  help: ['json', 'key'],
};

const QUOTE_HINT = "Quote hex colours: '#2563eb'. Unquoted, the shell reads # as a comment.";

/**
 * A key's payload is base64url JSON, so it starts `eyJ`, which is `{"`. Used only to keep a
 * key passed without --key out of error messages and file paths; never to accept one.
 */
const KEY_SHAPE = /^\s*eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\s*$/;

/**
 * `context` holds the public key and this CLI's release date; tests inject a throwaway
 * keypair and their own date. The clock is never read.
 */
export async function run(
  argv: readonly string[],
  context: KeyContext = DEFAULT_KEY_CONTEXT,
): Promise<CliResult> {
  try {
    return await dispatch(argv, context);
  } catch (error) {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    return {
      code: 3,
      stdout: '',
      stderr: `oklch-solver: internal error. This is a bug; please report it at https://github.com/Polykinesis/oklch-solver/issues\n\n${detail}\n`,
    };
  }
}

async function dispatch(argv: readonly string[], context: KeyContext): Promise<CliResult> {
  const json = argv.includes('--json');
  // parseArgs keeps the last of a repeated option silently; two keys are a mistake to name.
  const keys = argv.filter((arg) => arg === '--key' || arg.startsWith('--key='));
  if (keys.length > 1) {
    return failure([{ path: '--key', got: 'two keys', expected: 'one --key' }], json);
  }
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, strict: true, allowPositionals: true });
  } catch (error) {
    const mapped = argumentError(error, argv);
    if (mapped === undefined) throw error;
    return failure([mapped], json);
  }

  const { values, positionals } = parsed;

  // The key goes after --key and nowhere else. Left without its flag it would be
  // echoed back in an error, or become a file name in the user's project (`init <key>`).
  const others = Object.entries(values)
    .filter(([option]) => option !== 'key')
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
  if ([...positionals, ...others].some((v) => typeof v === 'string' && KEY_SHAPE.test(v))) {
    return failure(
      [
        {
          path: '<arguments>',
          got: 'the key without --key in front of it',
          expected: '--key <key>',
          hint: 'The key is not shown here, so it is not copied anywhere.',
        },
      ],
      json,
    );
  }
  if (values.key?.trim() === '') {
    return failure(
      [{ path: '--key', got: 'an empty key', expected: 'the key the paid skill supplies' }],
      json,
    );
  }

  const [name, ...args] = positionals;

  if (values.version === true) {
    return { code: 0, stdout: `${await packageVersion()}\n`, stderr: '' };
  }
  if (values.help === true) {
    // As `git commit --help` does: after a command with a page, that page, whatever else the
    // line holds. Otherwise the overview.
    if (name !== undefined && isTopic(name)) {
      return toResult(await helpCommand({ topic: name, json }), json);
    }
    return { code: 0, stdout: HELP, stderr: '' };
  }
  if (name === undefined) return { code: 2, stdout: '', stderr: HELP };

  if (!isCommand(name)) {
    return failure(
      [{ path: '<command>', got: JSON.stringify(name), expected: `one of ${COMMANDS.join(', ')}` }],
      json,
    );
  }

  // parseArgs sets a key only for options that were passed; none here has a default.
  const given = Object.keys(values);
  const rejected = given.filter((key) => !ALLOWED[name].includes(key));
  if (rejected.length > 0) {
    return failure(
      rejected.map((key) => ({
        path: `--${key}`,
        got: `an option ${name} does not take`,
        expected: ALLOWED[name].map((k) => `--${k}`).join(', '),
      })),
      json,
    );
  }

  const outcome = await runCommand(name, args, values, context);
  return toResult(outcome, json);
}

type Values = ReturnType<
  typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>
>['values'];

async function runCommand(
  name: Command,
  args: readonly string[],
  values: Values,
  context: KeyContext,
): Promise<CommandOutcome> {
  const json = values.json === true;
  switch (name) {
    case 'init': {
      const extra = tooMany(args, 1, '[path]');
      if (extra !== undefined) return extra;
      // init never refuses a key: a bad or outdated one only gets the free next command.
      return init({
        path: args[0] ?? DEFAULT_CONFIG_PATH,
        json,
        brands: values.brand ?? [],
        detect: values.detect === true,
        unlocked: values.key !== undefined && checkKey(values.key, context).kind === 'valid',
      });
    }
    case 'solve': {
      const [config] = args;
      if (config === undefined) return missing('<config>', 'a path to a config file');
      const extra = tooMany(args, 1, '<config>');
      if (extra !== undefined) return extra;
      const modes = solveModes(values.mode);
      if (modes.kind === 'invalid') return modes;
      const formats = solveFormats(values.format);
      if (formats.kind === 'invalid') return formats;
      const paid = paidSolve(values.mode, formats.value);
      if (paid !== undefined) {
        const refused = gate(paid, values.key, context);
        if (refused !== undefined) return refused;
      }
      return solveCommand({
        config,
        modes: modes.value,
        formats: formats.value,
        out: values.out,
        json,
      });
    }
    case 'audit': {
      const [tokens, config] = args;
      if (tokens === undefined) return missing('<tokens.css>', 'a path to a tokens.css file');
      if (config === undefined)
        return missing('<config>', 'a path to the config it was solved from');
      const extra = tooMany(args, 2, '<tokens.css> <config>');
      if (extra !== undefined) return extra;
      return auditCommand({ tokens, config, stylesheet: values.stylesheet, json });
    }
    case 'pairs': {
      const [css] = args;
      if (css === undefined) return missing('<file.css>', 'a path to a stylesheet');
      const extra = tooMany(args, 1, '<file.css>');
      if (extra !== undefined) return extra;
      return pairsCommand({ css, out: values.out, json });
    }
    case 'check': {
      const [css, pairs] = args;
      if (css === undefined) return missing('<file.css>', 'a path to a stylesheet');
      if (pairs === undefined) {
        return missing('<pairs.json>', 'a path to a pairs file naming what to grade');
      }
      const extra = tooMany(args, 2, '<file.css> <pairs.json>');
      if (extra !== undefined) return extra;
      if (values.fix !== true) {
        if (values.out !== undefined) {
          return {
            kind: 'invalid',
            errors: [
              {
                path: '--out',
                got: 'without --fix',
                expected: '--out only with --fix',
                hint: 'check alone writes nothing; --out names where --fix writes its copy.',
              },
            ],
          };
        }
        return checkCommand({ css, pairs, json });
      }
      const refused = gate({ path: '--fix', got: 'check --fix' }, values.key, context);
      if (refused !== undefined) return refused;
      return fixCommand({ css, pairs, out: values.out, json });
    }
    case 'fit': {
      const [color] = args;
      if (color === undefined) return missing('<colour>', 'a hex colour or oklch()', QUOTE_HINT);
      const extra = tooMany(args, 1, '<colour>');
      if (extra !== undefined) return extra;
      if (values.against === undefined) {
        return missing('--against', 'the background colour, hex or oklch()', QUOTE_HINT);
      }
      const mode = fitMode(values.mode);
      if (mode.kind === 'invalid') return mode;
      // No key reads the colour; a key asks for the fit, so a bad one is refused, not ignored.
      if (values.key !== undefined) {
        const refused = gate({ path: '--key', got: 'fit' }, values.key, context);
        if (refused !== undefined) return refused;
      }
      return fitCommand({
        color,
        against: values.against,
        ratio: values.ratio,
        mode: mode.value,
        unlocked: values.key !== undefined,
        json,
      });
    }
    case 'help': {
      const extra = tooMany(args, 1, '[command]');
      if (extra !== undefined) return extra;
      return helpCommand({ topic: args[0], json });
    }
  }
}

function isCommand(name: string): name is Command {
  return COMMANDS.some((command) => command === name);
}

type Parsed<T> =
  { readonly kind: 'valid'; readonly value: T } | Extract<CommandOutcome, { kind: 'invalid' }>;

/** The paid part of a solve request, named as the user typed it, or undefined if all free. */
function paidSolve(
  mode: string | undefined,
  formats: readonly Format[],
): { path: string; got: string } | undefined {
  if (mode === 'dark' || mode === 'both') return { path: '--mode', got: JSON.stringify(mode) };
  const paid = formats.filter((format) => format !== 'css');
  if (paid.length > 0) return { path: '--format', got: JSON.stringify(paid.join(',')) };
  return undefined;
}

/** Undefined if the key unlocks the request; otherwise the refusal, exit 4. */
function gate(
  feature: { path: string; got: string },
  key: string | undefined,
  context: KeyContext,
): CommandOutcome | undefined {
  const check = checkKey(key, context);
  if (check.kind === 'valid') return undefined;
  const { got, hint } = describeKey(check);
  const expected = 'a key from the paid oklch-solver skill';
  return {
    kind: 'needs-key',
    errors: [
      check.kind === 'missing'
        ? { path: feature.path, got: `${feature.got} without --key`, expected, hint }
        : { path: '--key', got, expected: `a current key from the paid oklch-solver skill`, hint },
    ],
  };
}

function solveModes(raw: string | undefined): Parsed<readonly Mode[]> {
  switch (raw) {
    case undefined:
    case 'light':
      return { kind: 'valid', value: ['light'] };
    case 'both':
      return { kind: 'valid', value: ['light', 'dark'] };
    case 'dark':
      return { kind: 'valid', value: [raw] };
    default:
      return badValue('--mode', raw, 'light, dark or both');
  }
}

function fitMode(raw: string | undefined): Parsed<Mode | undefined> {
  if (raw === undefined || raw === 'light' || raw === 'dark') return { kind: 'valid', value: raw };
  return badValue('--mode', raw, 'light (go darker) or dark (go lighter)');
}

function solveFormats(raw: readonly string[] | undefined): Parsed<readonly Format[]> {
  if (raw === undefined) return { kind: 'valid', value: ['css'] };
  const formats: Format[] = [];
  for (const entry of raw.flatMap((value) => value.split(','))) {
    const format = entry.trim();
    if (format !== 'css' && format !== 'tailwind' && format !== 'dtcg') {
      return badValue('--format', format, 'css, tailwind or dtcg');
    }
    if (!formats.includes(format)) formats.push(format);
  }
  return { kind: 'valid', value: formats };
}

function badValue(
  path: string,
  got: string,
  expected: string,
): Extract<CommandOutcome, { kind: 'invalid' }> {
  return { kind: 'invalid', errors: [{ path, got: JSON.stringify(got), expected }] };
}

function missing(path: string, expected: string, hint?: string): CommandOutcome {
  const error: ConfigError = { path, got: 'nothing', expected };
  return { kind: 'invalid', errors: [hint === undefined ? error : { ...error, hint }] };
}

function tooMany(args: readonly string[], max: number, usage: string): CommandOutcome | undefined {
  if (args.length <= max) return undefined;
  return {
    kind: 'invalid',
    errors: [
      {
        path: '<arguments>',
        got: args
          .slice(max)
          .map((arg) => JSON.stringify(arg))
          .join(' '),
        expected: `only ${usage}`,
        hint: 'Quote any argument with spaces or # in it.',
      },
    ],
  };
}

/** `parseArgs` throws TypeErrors carrying ERR_PARSE_ARGS_* codes. Anything else is a bug. */
function argumentError(error: unknown, argv: readonly string[]): ConfigError | undefined {
  const code = errorCode(error);
  if (code === undefined || !code.startsWith('ERR_PARSE_ARGS_') || !(error instanceof Error)) {
    return undefined;
  }
  const option = /'(-[^' ]+)/.exec(error.message)?.[1] ?? '<arguments>';
  switch (code) {
    case 'ERR_PARSE_ARGS_UNKNOWN_OPTION':
      return {
        path: option,
        got: 'an unknown option',
        expected: 'an option listed in oklch-solver --help',
      };
    case 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE': {
      const base: ConfigError = {
        path: option,
        got: 'nothing',
        expected: 'a value',
        hint: error.message,
      };
      return option === '--against' ? { ...base, hint: QUOTE_HINT } : base;
    }
    default:
      return {
        path: '<arguments>',
        got: argv.join(' '),
        expected: 'valid arguments',
        hint: error.message,
      };
  }
}

export function formatErrors(errors: readonly ConfigError[]): string {
  const lines = errors.flatMap((error) => [
    `error: ${error.path}: got ${error.got}, expected ${error.expected}`,
    ...(error.hint === undefined ? [] : [`  hint: ${error.hint}`]),
  ]);
  return `${lines.join('\n')}\n`;
}

function failure(errors: readonly ConfigError[], json: boolean): CliResult {
  return toResult({ kind: 'invalid', errors }, json);
}

function toResult(outcome: CommandOutcome, json: boolean): CliResult {
  switch (outcome.kind) {
    case 'pass':
      return { code: 0, stdout: outcome.output, stderr: '' };
    case 'unmet':
      return { code: 1, stdout: outcome.output, stderr: '' };
    case 'invalid':
      return refusal(2, outcome.errors, json);
    case 'needs-key':
      return refusal(4, outcome.errors, json);
  }
}

function refusal(code: 2 | 4, errors: readonly ConfigError[], json: boolean): CliResult {
  return json
    ? { code, stdout: `${JSON.stringify({ ok: false, errors }, null, 2)}\n`, stderr: '' }
    : { code, stdout: '', stderr: formatErrors(errors) };
}
