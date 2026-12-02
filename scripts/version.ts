/**
 * One version for everything that ships, set and checked in one place.
 *
 *   node scripts/version.ts set 0.2.0 [file...]   write it everywhere below, and into the CLI
 *                                                 pins of each extra file given, such as a
 *                                                 skill kept in another repository
 *   node scripts/version.ts check                 fail if any place disagrees (part of
 *                                                 pnpm check)
 *   node scripts/version.ts check --tag v0.2.0    also fail if the tag disagrees or the CLI
 *                                                 has no public key (release only)
 *   node scripts/version.ts skill <SKILL.md>
 *       fail unless that skill pins this checkout's CLI version and carries exactly one key
 *       that verifies against this checkout's public key
 *
 * The library and the CLI release in lockstep, the plugin manifest carries the same
 * version, and every skill, README and help page that pins the CLI pins that exact version,
 * because a skill that pins a version nobody published fails on first use.
 *
 * Text edits rather than JSON round-trips, so formatting and key order never churn.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { PUBLIC_KEY, checkKey } from '../packages/cli/src/key.ts';

const root = new URL('../', import.meta.url);
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TAG = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const CLI_MANIFEST = 'packages/cli/package.json';
const MANIFESTS = ['packages/solver/package.json', CLI_MANIFEST, '.claude-plugin/plugin.json'];
const KEY_SOURCE = 'packages/cli/src/key.ts';
const VERSION_FIELD = /^(\s*"version":\s*")([^"]+)(")/m;
// Global: use with replace, match and matchAll only. `test` would carry lastIndex over.
const CLI_PIN = /(@polykinesis\/oklch-solver-cli@)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g;
/** A key's payload is base64url JSON, so it starts `eyJ`, which is `{"`. */
const SKILL_KEY = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const PUBLIC_KEY_FORM = /^[A-Za-z0-9_-]{43}$/;
const USAGE = [
  'usage: node scripts/version.ts set <major.minor.patch[-pre]> [file...]',
  '       node scripts/version.ts check [--tag vX.Y.Z]',
  '       node scripts/version.ts skill <SKILL.md>',
  '',
].join('\n');

/**
 * Every file in this repository whose CLI pins `set` rewrites and `check` compares. The help
 * pages ship inside the CLI, so most name no version; those that link a schema pin it.
 */
async function pinnedFiles(): Promise<string[]> {
  const guides = 'packages/cli/guides';
  const pages = await readdir(new URL(`${guides}/`, root));
  return [
    'README.md',
    'packages/cli/README.md',
    'skills/oklch-solver-lite/SKILL.md',
    ...pages
      .filter((f) => f.endsWith('.md'))
      .toSorted()
      .map((f) => `${guides}/${f}`),
  ];
}

/** A file in this repository, by its path from the root. */
const read = (path: string) => readFile(new URL(path, root), 'utf8');

async function set(version: string, extra: readonly string[]): Promise<void> {
  // Every edit is made in memory first, so a bad path or a file without a pin writes nothing.
  const edits: { target: URL | string; text: string }[] = [];
  for (const path of MANIFESTS) {
    const text = await read(path);
    if (!VERSION_FIELD.test(text)) throw new Error(`${path} has no "version" field.`);
    edits.push({
      target: new URL(path, root),
      text: text.replace(VERSION_FIELD, `$1${version}$3`),
    });
  }
  for (const path of await pinnedFiles()) {
    const text = await read(path);
    edits.push({ target: new URL(path, root), text: text.replace(CLI_PIN, `$1${version}`) });
  }
  for (const path of extra) {
    // Relative to the working directory, not this repository: these live elsewhere.
    const text = await readFile(path, 'utf8');
    if (text.match(CLI_PIN) === null) {
      throw new Error(`${path} pins no @polykinesis/oklch-solver-cli version.`);
    }
    edits.push({ target: path, text: text.replace(CLI_PIN, `$1${version}`) });
  }
  for (const { target, text } of edits) await writeFile(target, text);
  const also = extra.length > 0 ? `, and in ${extra.join(', ')}` : '';
  process.stdout.write(`version: set ${version}${also}\n`);
}

async function check(tag: string | undefined): Promise<string[]> {
  const problems: string[] = [];
  const found = new Map<string, string>();

  for (const path of MANIFESTS) {
    const version = VERSION_FIELD.exec(await read(path))?.[2];
    if (version === undefined) problems.push(`${path}: no "version" field`);
    else found.set(path, version);
  }
  for (const path of await pinnedFiles()) {
    let n = 0;
    for (const match of (await read(path)).matchAll(CLI_PIN)) {
      n += 1;
      found.set(`${path} (CLI pin ${String(n)})`, match[2] ?? '');
    }
  }

  const cli = found.get(CLI_MANIFEST);
  if (cli !== undefined) {
    for (const [where, version] of found) {
      if (version !== cli) problems.push(`${where}: ${version}, but the CLI is ${cli}`);
    }
    if (tag !== undefined && tag !== `v${cli}`) problems.push(`tag ${tag} does not match v${cli}`);
  }

  problems.push(...publicKeyProblems(tag !== undefined));

  // The CLI depends on the library through the workspace; pnpm pack rewrites it to the
  // exact version. Anything else would publish a range or a stale pin.
  const manifest: unknown = JSON.parse(await read(CLI_MANIFEST));
  const dependencies: unknown =
    typeof manifest === 'object' && manifest !== null && 'dependencies' in manifest
      ? manifest.dependencies
      : undefined;
  const dependency: unknown =
    typeof dependencies === 'object' && dependencies !== null
      ? Reflect.get(dependencies, '@polykinesis/oklch-solver')
      : undefined;
  if (dependency !== 'workspace:*') {
    problems.push(
      `${CLI_MANIFEST}: depends on the library as ${String(dependency)}, expected workspace:*`,
    );
  }
  return problems;
}

/** A development build may run without the public key; a release, or a skill check, never. */
function publicKeyProblems(required: boolean): string[] {
  if (PUBLIC_KEY === undefined) {
    return required
      ? [
          `${KEY_SOURCE}: PUBLIC_KEY is unset. Generate the keypair (scripts/sign-key.ts keypair) and set it first.`,
        ]
      : [];
  }
  if (!PUBLIC_KEY_FORM.test(PUBLIC_KEY) || Buffer.from(PUBLIC_KEY, 'base64url').length !== 32) {
    return [`${KEY_SOURCE}: PUBLIC_KEY is not a 32-byte Ed25519 key in base64url.`];
  }
  return [];
}

type SkillCheck =
  | { readonly kind: 'ok'; readonly version: string }
  | { readonly kind: 'failed'; readonly problems: readonly string[] };

/**
 * A paid skill carries the one key every buyer uses and pins the CLI that checks it. If the
 * key does not verify against this checkout's PUBLIC_KEY, or the pin names another version,
 * every buyer of the pinned CLI fails until a fixed upload clears the marketplace's review.
 * The same check holds at release and on a schedule: nothing in it depends on the date.
 */
async function checkSkill(path: string): Promise<SkillCheck> {
  const failed = (...problems: string[]): SkillCheck => ({ kind: 'failed', problems });

  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return failed(
      `${path}: cannot read it (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  const cli = VERSION_FIELD.exec(await read(CLI_MANIFEST))?.[2];
  if (cli === undefined) return failed(`${CLI_MANIFEST}: no "version" field`);

  const problems: string[] = [];
  const pins = [...text.matchAll(CLI_PIN)].map((match) => match[2] ?? '');
  if (pins.length === 0) problems.push(`${path}: pins no @polykinesis/oklch-solver-cli version`);
  for (const [i, pin] of pins.entries()) {
    if (pin !== cli)
      problems.push(`${path} (CLI pin ${String(i + 1)}): ${pin}, but the CLI is ${cli}`);
  }

  const keyProblems = publicKeyProblems(true);
  if (PUBLIC_KEY === undefined || keyProblems.length > 0)
    return failed(...problems, ...keyProblems);

  const keys = new Set(text.match(SKILL_KEY));
  const [key] = keys;
  if (keys.size !== 1 || key === undefined) {
    return failed(...problems, `${path}: expected exactly one key, found ${String(keys.size)}`);
  }
  const result = checkKey(key, { publicKey: PUBLIC_KEY });
  switch (result.kind) {
    case 'valid':
      break;
    case 'missing':
    case 'malformed':
    case 'bad-signature':
    case 'unknown-version':
    case 'wrong-product':
    case 'no-public-key':
      return failed(
        ...problems,
        `${path}: the key does not verify against PUBLIC_KEY (${result.kind}). Every buyer would get exit 4.`,
      );
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }

  if (problems.length > 0) return failed(...problems);
  return { kind: 'ok', version: cli };
}

function usage(): never {
  process.stderr.write(USAGE);
  process.exit(2);
}

function report(problems: readonly string[]): never {
  process.stderr.write(`${problems.map((p) => `version: ${p}`).join('\n')}\n`);
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'set') {
  const [version, ...extra] = rest;
  if (version === undefined || !SEMVER.test(version) || extra.some((f) => f.startsWith('-'))) {
    usage();
  }
  await set(version, extra);
} else if (command === 'check') {
  // `--tag v0.2.0` or `--tag=v0.2.0`. Anything else is a usage error, so a typo can never
  // skip the release checks by leaving the tag unread.
  const args = rest.flatMap((arg) =>
    arg.startsWith('--tag=') ? ['--tag', arg.slice('--tag='.length)] : [arg],
  );
  let tag: string | undefined;
  if (args.length === 2 && args[0] === '--tag' && args[1] !== undefined && TAG.test(args[1])) {
    tag = args[1];
  } else if (args.length !== 0) {
    usage();
  }
  const problems = await check(tag);
  if (problems.length > 0) report(problems);
  process.stdout.write('version: everything that ships agrees\n');
} else if (command === 'skill') {
  // Exactly one path. Any flag is a usage error, so a stale `--release` from an old script
  // says so rather than being read as a path.
  if (rest.includes('--release')) {
    process.stderr.write(
      'version: skill no longer takes --release; the key check is the same at release and on a schedule.\n',
    );
    process.exit(2);
  }
  const [path] = rest;
  if (rest.length !== 1 || path === undefined || path.startsWith('-')) usage();
  const result = await checkSkill(path);
  if (result.kind === 'failed') report(result.problems);
  process.stdout.write(
    `version: ${path} pins ${result.version}, and its key verifies against PUBLIC_KEY\n`,
  );
} else {
  usage();
}
