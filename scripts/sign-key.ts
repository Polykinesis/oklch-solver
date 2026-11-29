/**
 * Make the keypair once, and issue keys for the paid commands (packages/cli/src/key.ts).
 *
 *   node scripts/sign-key.ts keypair <private-key.pem>
 *       Write a new Ed25519 private key there (never overwrites) and print the public key
 *       for PUBLIC_KEY in packages/cli/src/key.ts. Move the private key into a password
 *       manager and delete the file. It must never enter this repository, CI or an agent
 *       session.
 *
 *   node scripts/sign-key.ts sign <private-key.pem> <YYYY-MM-DD>
 *       Print a key that works through that day, UTC. About 90 days out; reissue every 60.
 *       Refuses a private key whose public half is not PUBLIC_KEY, since the CLI would
 *       refuse every key it signs.
 *
 * Both refuse a path inside this repository, through symlinks too.
 * Run by the owner, by hand. Nothing in CI calls this.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KEY_PRODUCT,
  KEY_VERSION,
  PUBLIC_KEY,
  checkKey,
  signKey,
} from '../packages/cli/src/key.ts';

const USAGE =
  'usage: node scripts/sign-key.ts keypair <private-key.pem> | sign <private-key.pem> <YYYY-MM-DD>\n';
const LONGEST_DAYS = 120;
const REPOSITORY = fileURLToPath(new URL('..', import.meta.url));

function fail(message: string): never {
  process.stderr.write(`sign-key: ${message}\n`);
  process.exit(2);
}

/** Where a path really lands: the file's real path, or, before it exists, its directory's. */
async function realLocation(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch {
    return join(await realpath(dirname(absolute)), basename(absolute));
  }
}

/** The private key never enters this repository, not even untracked. */
async function refuseInsideRepository(path: string): Promise<void> {
  let repository: string;
  let location: string;
  try {
    repository = await realpath(REPOSITORY);
    location = await realLocation(path);
  } catch {
    return fail(`cannot resolve ${path}; its directory must exist.`);
  }
  const fromRoot = relative(repository, location);
  const outside = fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot);
  if (!outside) {
    fail(
      `${path} is inside this repository, and a private key never goes there. Use a path outside it, such as a temp directory.`,
    );
  }
}

function publicX(privatePem: string): string {
  const x = createPublicKey(createPrivateKey(privatePem)).export({ format: 'jwk' }).x;
  if (x === undefined) return fail('that private key is not Ed25519.');
  return x;
}

async function keypair(path: string): Promise<void> {
  await refuseInsideRepository(path);
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  try {
    // `wx`: fail if the file exists, so a key is never overwritten by accident.
    await writeFile(path, pem, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      fail(`${path} exists. Choose another path; this never overwrites a private key.`);
    }
    throw error;
  }
  process.stdout.write(
    [
      `Wrote the private key to ${path} (mode 600).`,
      'Move it into your password manager now and delete the file.',
      '',
      'Public key, for PUBLIC_KEY in packages/cli/src/key.ts:',
      publicX(pem),
      '',
    ].join('\n'),
  );
}

async function signCommand(path: string, exp: string): Promise<void> {
  await refuseInsideRepository(path);
  const publicKey = PUBLIC_KEY;
  if (publicKey === undefined) {
    fail('PUBLIC_KEY in packages/cli/src/key.ts is unset. Run keypair and set it first.');
  }
  let pem: string;
  try {
    pem = await readFile(path, 'utf8');
  } catch {
    return fail(`cannot read ${path}.`);
  }
  // Compared with this checkout's PUBLIC_KEY, not the published CLI's: after a new keypair,
  // release the CLI that carries it before issuing keys from it.
  if (publicX(pem) !== publicKey) {
    fail(
      `${path} is not the private half of PUBLIC_KEY in packages/cli/src/key.ts. The CLI would refuse every key it signed.`,
    );
  }
  const key = signKey({ v: KEY_VERSION, product: KEY_PRODUCT, exp }, createPrivateKey(pem));

  // Check what was issued the way the CLI will, so a bad date never leaves this script.
  const now = new Date();
  const check = checkKey(key, { publicKey, now: () => now });
  if (check.kind === 'malformed') fail(`${exp} is not a real date in YYYY-MM-DD.`);
  if (check.kind === 'expired') fail(`${exp} is already past.`);
  if (check.kind !== 'valid')
    fail(`the issued key does not verify (${check.kind}). This is a bug.`);

  const days = Math.ceil((Date.parse(`${exp}T00:00:00Z`) - now.getTime()) / 86_400_000);
  if (days > LONGEST_DAYS) {
    process.stderr.write(
      `sign-key: warning: ${String(days)} days is longer than the ${String(LONGEST_DAYS)} a key is meant to live. A leaked key lives that long.\n`,
    );
  }
  process.stdout.write(`${key}\n`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'keypair' && rest.length === 1 && rest[0] !== undefined) {
  await keypair(rest[0]);
} else if (
  command === 'sign' &&
  rest.length === 2 &&
  rest[0] !== undefined &&
  rest[1] !== undefined
) {
  await signCommand(rest[0], rest[1]);
} else {
  process.stderr.write(USAGE);
  process.exit(2);
}
