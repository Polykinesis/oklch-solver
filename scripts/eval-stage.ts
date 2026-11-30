/**
 * Stage the task eval: the CLI exactly as it would ship, a plugin per skill set, and the cases
 * in evals/task, then print the `claude plugin eval` commands that run them.
 *
 *   node scripts/eval-stage.ts [--out <empty dir outside this checkout>]
 *
 * 1. Removes packages/{solver,cli}/dist, builds and packs both packages, as
 *    docs/releasing.md "Each release" step 3 does (neither package cleans dist/).
 * 2. <out>/runtime: a package root whose node_modules holds both tarballs unpacked, plus the
 *    CLI's runtime dependencies copied from this checkout's pnpm store at the lockfile's
 *    versions. Offline on purpose: npm's and pnpm's offline installs both need registry
 *    metadata a machine may not have cached, and the eval sandbox blocks the registry anyway.
 * 3. <out>/plugin-lite: .claude-plugin/, skills/oklch-solver-lite and evals/task, run with
 *    `--tag lite`. <out>/plugin-paid: the same plus the paid skill, as a buyer with both
 *    installed has them (OKLCH_SOLVER_PAID_SKILL, default
 *    ../oklch-solver-private/skills/oklch-solver/SKILL.md), run with `--tag paid`. Two plugins,
 *    because the lite skill hands the whole task to the paid one whenever both are loaded, so
 *    a lite case run with both would measure the paid skill.
 *
 * Each case's scaffold.sh copies "$(dirname "$0")/../../../../runtime/." into the run's
 * workspace: the agent cannot read anything outside it, and a case tree may not hold the
 * symlinks a node_modules needs. With the CLI there, the skills' own `npx --yes --package
 * @polykinesis/oklch-solver-cli@<version>` line resolves locally, as it does for a buyer after
 * the publish.
 */
import { execFileSync } from 'node:child_process';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const LIBRARY = '@polykinesis/oklch-solver';
const CLI = '@polykinesis/oklch-solver-cli';
const PACKAGES: readonly { readonly name: string; readonly dir: string }[] = [
  { name: LIBRARY, dir: 'packages/solver' },
  { name: CLI, dir: 'packages/cli' },
];
const LITE_SKILL = 'skills/oklch-solver-lite';
const CASES = 'evals/task';
const DEFAULT_PAID_SKILL = '../oklch-solver-private/skills/oklch-solver/SKILL.md';
const CLI_PIN = /@polykinesis\/oklch-solver-cli@([0-9A-Za-z.+-]+)/g;
/** The CLI has three runtime dependencies and their few transitive ones. */
const MAX_PACKAGES = 100;
/** Ancestors searched when resolving a dependency, as Node does. */
const MAX_DEPTH = 64;
const USAGE = 'usage: node scripts/eval-stage.ts [--out <empty dir outside this checkout>]\n';

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly bin: Readonly<Record<string, string>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringRecord(value: unknown, what: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (value === undefined) return out;
  if (!isRecord(value)) throw new Error(`${what} is not an object.`);
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') throw new Error(`${what}.${key} is not a string.`);
    out[key] = entry;
  }
  return out;
}

async function readManifest(path: string): Promise<Manifest> {
  const data: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!isRecord(data)) throw new Error(`${path} is not a JSON object.`);
  const name = data['name'];
  const version = data['version'];
  const rawBin = data['bin'];
  if (typeof name !== 'string' || typeof version !== 'string') {
    throw new Error(`${path} has no name or version.`);
  }
  // `"bin": "path"` is shorthand for a bin named after the unscoped package.
  const bin =
    typeof rawBin === 'string'
      ? { [name.replace(/^@[^/]+\//, '')]: rawBin }
      : stringRecord(rawBin, `${path} bin`);
  return {
    name,
    version,
    dependencies: stringRecord(data['dependencies'], `${path} dependencies`),
    bin,
  };
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

/** Progress goes to stderr, so stdout carries only the command. */
function run(command: string, args: readonly string[]): void {
  execFileSync(command, args, { cwd: root, stdio: ['ignore', 2, 2] });
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function tarballName(name: string, version: string): string {
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

async function makeStage(out: string | undefined): Promise<string> {
  if (out === undefined) return mkdtemp(join(tmpdir(), 'oklch-eval-'));
  const dir = resolve(out);
  const inside = relative(root, dir);
  if (inside === '' || (!isAbsolute(inside) && inside.split(sep)[0] !== '..')) {
    throw new Error(`--out ${out} is inside this checkout; stage outside it.`);
  }
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length > 0) throw new Error(`--out ${out} is not empty.`);
  return dir;
}

/** A skill that pins another CLI version would ask the registry, which the sandbox blocks. */
async function checkPins(path: string, version: string): Promise<void> {
  const pins = [...(await readFile(path, 'utf8')).matchAll(CLI_PIN)].map((m) => m[1]);
  if (pins.length === 0) throw new Error(`${path} pins no ${CLI} version.`);
  const wrong = pins.filter((pin) => pin !== version);
  if (wrong.length > 0) {
    throw new Error(`${path} pins ${CLI}@${wrong.join(', ')}, but this checkout is ${version}.`);
  }
}

/** Where Node would find `name` from `from`: the nearest node_modules/<name>, real path. */
async function findInstalled(from: string, name: string): Promise<string> {
  let dir = from;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (basename(dir) !== 'node_modules') {
      try {
        return await realpath(join(dir, 'node_modules', name));
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`${name} is not installed where ${from} can resolve it. Run pnpm install.`);
}

/**
 * Unpacks both tarballs and copies every runtime dependency into one flat node_modules,
 * following pnpm's own links, so each package gets the version the lockfile chose for it.
 * Returns the staged packages as name@version.
 */
async function stageRuntime(runtime: string, tarballs: string, version: string): Promise<string[]> {
  const modules = join(runtime, 'node_modules');
  await mkdir(modules, { recursive: true });
  await writeFile(
    join(runtime, 'package.json'),
    `${JSON.stringify({ name: 'oklch-solver-eval', private: true }, null, 2)}\n`,
  );
  for (const { name } of PACKAGES) {
    const dest = join(modules, name);
    await mkdir(dest, { recursive: true });
    run('tar', [
      '-xzf',
      join(tarballs, tarballName(name, version)),
      '-C',
      dest,
      '--strip-components=1',
    ]);
  }
  const cli = await readManifest(join(modules, CLI, 'package.json'));
  if (cli.dependencies[LIBRARY] !== version) {
    throw new Error(
      `the packed CLI depends on ${LIBRARY}@${String(cli.dependencies[LIBRARY])}, not ${version}.`,
    );
  }

  const staged = new Map<string, string>([
    [LIBRARY, version],
    [CLI, version],
  ]);
  const cliSource = join(root, 'packages/cli');
  const queue = Object.entries(cli.dependencies)
    .filter(([name]) => name !== LIBRARY)
    .map(([name, spec]) => ({ name, spec, from: cliSource }));
  for (let i = 0; i < queue.length; i++) {
    if (i >= MAX_PACKAGES) throw new Error(`more than ${String(MAX_PACKAGES)} runtime packages.`);
    const item = queue[i];
    if (item === undefined) break;
    const source = await findInstalled(item.from, item.name);
    const manifest = await readManifest(join(source, 'package.json'));
    if (manifest.name !== item.name) {
      throw new Error(`${source} holds ${manifest.name}, not ${item.name}.`);
    }
    // The CLI pins its own dependencies exactly; a mismatch means a stale install.
    if (item.from === cliSource && manifest.version !== item.spec) {
      throw new Error(
        `${CLI} pins ${item.name}@${item.spec}, but ${manifest.version} is installed. Run pnpm install.`,
      );
    }
    const already = staged.get(item.name);
    if (already === manifest.version) continue;
    if (already !== undefined) {
      throw new Error(
        `${item.name} is needed at both ${already} and ${manifest.version}; one flat node_modules cannot hold both.`,
      );
    }
    await cp(source, join(modules, item.name), {
      recursive: true,
      dereference: true,
      errorOnExist: true,
    });
    staged.set(item.name, manifest.version);
    for (const [name, spec] of Object.entries(manifest.dependencies)) {
      queue.push({ name, spec, from: source });
    }
  }

  await mkdir(join(modules, '.bin'));
  for (const [name, path] of Object.entries(cli.bin)) {
    const target = join(modules, CLI, path);
    await chmod(target, 0o755);
    await symlink(relative(join(modules, '.bin'), target), join(modules, '.bin', name));
  }
  const [bin] = Object.values(cli.bin);
  if (bin === undefined) throw new Error(`${CLI} declares no bin.`);
  const reported = execFileSync(process.execPath, [join(modules, CLI, bin), '--version'], {
    cwd: runtime,
    encoding: 'utf8',
  }).trim();
  if (reported !== version) throw new Error(`the staged CLI reports ${reported}, not ${version}.`);
  return [...staged].map(([name, v]) => `${name}@${v}`);
}

/** The lite skill alone, or with the paid one when `paidSkill` is given. */
async function composePlugin(plugin: string, paidSkill?: string): Promise<void> {
  await cp(join(root, '.claude-plugin'), join(plugin, '.claude-plugin'), { recursive: true });
  await cp(join(root, LITE_SKILL), join(plugin, 'skills/oklch-solver-lite'), { recursive: true });
  if (paidSkill !== undefined) {
    await cp(dirname(paidSkill), join(plugin, 'skills/oklch-solver'), { recursive: true });
  }
  await cp(join(root, CASES), join(plugin, CASES), {
    recursive: true,
    filter: (source) => basename(source) !== 'results',
  });
}

async function main(): Promise<void> {
  let out: string | undefined;
  try {
    ({
      values: { out },
    } = parseArgs({ options: { out: { type: 'string' } }, strict: true, allowPositionals: false }));
  } catch {
    process.stderr.write(USAGE);
    process.exit(2);
  }

  const version = (await readManifest(join(root, 'packages/cli/package.json'))).version;
  const paidSkill = resolve(
    process.env['OKLCH_SOLVER_PAID_SKILL'] ?? join(root, DEFAULT_PAID_SKILL),
  );
  if (basename(paidSkill) !== 'SKILL.md') {
    throw new Error(`OKLCH_SOLVER_PAID_SKILL must name a SKILL.md, not ${paidSkill}.`);
  }
  await checkPins(join(root, LITE_SKILL, 'SKILL.md'), version);
  await checkPins(paidSkill, version);
  try {
    await readdir(join(root, CASES));
  } catch (error) {
    if (isMissing(error)) throw new Error(`${CASES} holds no cases.`, { cause: error });
    throw error;
  }

  const stage = await makeStage(out);
  for (const { dir } of PACKAGES)
    await rm(join(root, dir, 'dist'), { recursive: true, force: true });
  run('pnpm', ['-r', 'build']);
  const tarballs = join(stage, 'tarballs');
  await mkdir(tarballs);
  for (const { name } of PACKAGES) {
    run('pnpm', ['--filter', name, 'pack', '--pack-destination', tarballs]);
  }
  const staged = await stageRuntime(join(stage, 'runtime'), tarballs, version);
  const lite = join(stage, 'plugin-lite');
  const paid = join(stage, 'plugin-paid');
  await composePlugin(lite);
  await composePlugin(paid, paidSkill);

  const results = join(root, 'evals/results');
  const command = (plugin: string, tag: string): string =>
    `(${[
      `cd ${shellQuote(plugin)} && claude plugin eval .`,
      `--tag ${tag} --model haiku --judge-model opus`,
      '--scaffold --ablation none --trust-plugin --no-publish',
      `--output-dir ${shellQuote(results)}/"$ts-${tag}"`,
      '--allow-tools Bash Write Edit)',
    ].join(' \\\n  ')}`;
  process.stderr.write(
    [
      `eval-stage: staged ${stage}`,
      `  runtime: ${staged.join(', ')}`,
      `  paid skill: ${paidSkill}`,
      '  Swap --model for sonnet or opus; add --case <glob> or --runs <n> to narrow a run.',
      '',
    ].join('\n'),
  );
  process.stdout.write(
    `${['ts="$(date -u +%Y-%m-%dT%H-%M-%SZ)"', command(lite, 'lite'), command(paid, 'paid')].join(
      '\n',
    )}\n`,
  );
}

try {
  await main();
} catch (error) {
  process.stderr.write(`eval-stage: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
