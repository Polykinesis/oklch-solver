/**
 * The key that unlocks the paid commands.
 *
 * A key is `<payload>.<signature>`, both base64url. The payload is JSON,
 * `{ "v": 1, "product": "oklch-solver" }`, and the Ed25519 signature covers the payload's
 * base64url text. The CLI holds only the public key and checks offline: no network, no
 * environment, no file, no clock.
 *
 * A key works with every CLI that carries the public key it was signed against. To shut a
 * leaked key out of later releases, release a CLI with a new keypair; a version that worked
 * for a buyer keeps working, whatever happens to the listing.
 */
import type { KeyObject } from 'node:crypto';
import { createPublicKey, sign, verify } from 'node:crypto';

export const KEY_PRODUCT = 'oklch-solver';
export const KEY_VERSION = 1;

/**
 * The Polykinesis public key, as the `x` of an Ed25519 JWK (base64url, 32 bytes). Generated
 * 2026-12-03 with `node scripts/sign-key.ts keypair`, replacing earlier keypairs before any
 * release carried them; the private half is held by the owner and never enters this
 * repository. Replacing it invalidates every key issued before.
 *
 * Typed as possibly unset so a build without one fails closed rather than not compiling.
 */
export const PUBLIC_KEY: string | undefined = 'PYjIs_cPHfGLidygZJJZaUkOqAAopTIhvUpuyB_0XMA';

export interface KeyPayload {
  readonly v: number;
  readonly product: string;
}

/** What `run` needs to check a key. Injected so tests use a throwaway keypair. */
export interface KeyContext {
  readonly publicKey: string | undefined;
}

export const DEFAULT_KEY_CONTEXT: KeyContext = { publicKey: PUBLIC_KEY };

export type KeyCheck =
  | { readonly kind: 'valid' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'malformed' }
  | { readonly kind: 'bad-signature' }
  | { readonly kind: 'unknown-version'; readonly version: string }
  | { readonly kind: 'wrong-product'; readonly product: string }
  | { readonly kind: 'no-public-key' };

const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function checkKey(key: string | undefined, context: KeyContext): KeyCheck {
  if (key === undefined) return { kind: 'missing' };
  if (context.publicKey === undefined) return { kind: 'no-public-key' };

  const parts = key.trim().split('.');
  const [data, signature] = parts;
  if (
    parts.length !== 2 ||
    data === undefined ||
    signature === undefined ||
    !BASE64URL.test(data) ||
    !BASE64URL.test(signature)
  ) {
    return { kind: 'malformed' };
  }

  // The signature is checked before the payload is read: nothing unsigned is trusted.
  const publicKey = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: context.publicKey },
    format: 'jwk',
  });
  let signed: boolean;
  try {
    signed = verify(null, Buffer.from(data), publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    // A signature of the wrong length throws rather than returning false.
    signed = false;
  }
  if (!signed) return { kind: 'bad-signature' };

  const payload = readPayload(data);
  if (payload === undefined) return { kind: 'malformed' };
  if (payload.v !== KEY_VERSION) return { kind: 'unknown-version', version: String(payload.v) };
  if (payload.product !== KEY_PRODUCT) return { kind: 'wrong-product', product: payload.product };
  return { kind: 'valid' };
}

/** Issue a key. Used by `scripts/sign-key.ts` and the tests; useless without the private key. */
export function signKey(payload: KeyPayload, privateKey: KeyObject): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(null, Buffer.from(data), privateKey).toString('base64url');
  return `${data}.${signature}`;
}

function readPayload(data: string): KeyPayload | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const v: unknown = Reflect.get(parsed, 'v');
  const product: unknown = Reflect.get(parsed, 'product');
  // Other fields are ignored: the signature, checked first, already vouches for them.
  if (typeof v !== 'number' || typeof product !== 'string') return undefined;
  return { v, product };
}

/** One line for a refused key: what was wrong, then what to do. */
export function describeKey(check: Exclude<KeyCheck, { kind: 'valid' }>): {
  got: string;
  hint: string;
} {
  const reload = 'Reload the paid oklch-solver skill; it carries the current key.';
  switch (check.kind) {
    case 'missing':
      return {
        got: 'no --key',
        hint: 'The paid oklch-solver skill on Agensi supplies the key. Light themes and CSS need none.',
      };
    case 'malformed':
      return { got: 'a key that is not in the expected form', hint: reload };
    case 'bad-signature':
      return { got: 'a key that is not signed by Polykinesis', hint: reload };
    case 'unknown-version':
      return {
        got: `a key of version ${check.version}`,
        hint: 'This CLI is older than the key. Use the CLI version the paid skill pins.',
      };
    case 'wrong-product':
      return { got: `a key for ${JSON.stringify(check.product)}`, hint: reload };
    case 'no-public-key':
      return {
        got: 'a key this build cannot check',
        hint: 'This build of the CLI has no public key. It is a development build; use a published version.',
      };
  }
}
