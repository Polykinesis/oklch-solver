/**
 * The key, against a throwaway keypair made per run. The real public key never appears here.
 */
import type { KeyObject } from 'node:crypto';
import { generateKeyPairSync } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { KeyContext, KeyPayload } from './key.ts';
import {
  DEFAULT_KEY_CONTEXT,
  KEY_PRODUCT,
  PUBLIC_KEY,
  checkKey,
  describeKey,
  signKey,
} from './key.ts';

function keypair(): { publicKey: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x;
  if (x === undefined) return expect.fail('an Ed25519 JWK has an x');
  return { publicKey: x, privateKey };
}

const ours = keypair();
const theirs = keypair();
const payload: KeyPayload = { v: 1, product: KEY_PRODUCT };
/** A CLI checking keys against our throwaway public key. */
const OURS: KeyContext = { publicKey: ours.publicKey };

describe('checkKey', () => {
  it('accepts a key it signed', () => {
    expect(checkKey(signKey(payload, ours.privateKey), OURS)).toEqual({ kind: 'valid' });
  });

  it('never reads the clock: a key works whatever the date', () => {
    const key = signKey(payload, ours.privateKey);
    vi.useFakeTimers();
    try {
      for (const now of ['1990-06-01T00:00:00Z', '2099-06-01T00:00:00Z']) {
        vi.setSystemTime(new Date(now));
        expect(checkKey(key, OURS).kind).toBe('valid');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores fields it does not read, once the signature holds', () => {
    // A variable, not a literal: the extra field is the point, so no excess-property check.
    const withExtra = { ...payload, exp: '2027-02-23' };
    const key = signKey(withExtra, ours.privateKey);
    expect(checkKey(key, OURS)).toEqual({ kind: 'valid' });
  });

  it('reports no key as missing, before anything else', () => {
    expect(checkKey(undefined, OURS)).toEqual({ kind: 'missing' });
    expect(checkKey(undefined, { publicKey: undefined })).toEqual({ kind: 'missing' });
  });

  it('refuses every key when the build has no public key', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key, { publicKey: undefined })).toEqual({ kind: 'no-public-key' });
  });

  it('refuses a key signed by anyone else', () => {
    expect(checkKey(signKey(payload, theirs.privateKey), OURS)).toEqual({
      kind: 'bad-signature',
    });
  });

  it('refuses a payload edited after signing', () => {
    const [, signature] = signKey(payload, ours.privateKey).split('.');
    const longer = Buffer.from(JSON.stringify({ ...payload, product: 'other' })).toString(
      'base64url',
    );
    expect(checkKey(`${longer}.${String(signature)}`, OURS)).toEqual({ kind: 'bad-signature' });
  });

  it('refuses a key that is not two base64url parts', () => {
    const key = signKey(payload, ours.privateKey);
    for (const bad of ['', 'abc', `${key}.x`, `.${key}`, key.replace('.', '.+'), 'a b.c']) {
      expect(checkKey(bad, OURS)).toEqual({ kind: 'malformed' });
    }
  });

  it('refuses a truncated signature without throwing', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key.slice(0, -10), OURS)).toEqual({ kind: 'bad-signature' });
  });

  it('reads the version before the product, and refuses either if wrong', () => {
    const v2 = signKey({ ...payload, v: 2, product: 'other' }, ours.privateKey);
    expect(checkKey(v2, OURS)).toEqual({ kind: 'unknown-version', version: '2' });
    const other = signKey({ ...payload, product: 'other' }, ours.privateKey);
    expect(checkKey(other, OURS)).toEqual({ kind: 'wrong-product', product: 'other' });
  });

  it('refuses any string that was not signed, and never throws', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(['malformed', 'bad-signature']).toContain(checkKey(text, OURS).kind);
      }),
      { numRuns: 300 },
    );
  });
});

describe('describeKey', () => {
  it('says what to do for every refusal', () => {
    for (const check of [
      { kind: 'missing' },
      { kind: 'malformed' },
      { kind: 'bad-signature' },
      { kind: 'unknown-version', version: '2' },
      { kind: 'wrong-product', product: 'x' },
      { kind: 'no-public-key' },
    ] as const) {
      const { got, hint } = describeKey(check);
      expect(got.length).toBeGreaterThan(0);
      expect(hint.length).toBeGreaterThan(0);
    }
  });
});

describe('the shipped public key', () => {
  it('is unset or a 32-byte Ed25519 key, and the default context carries it', () => {
    expect(DEFAULT_KEY_CONTEXT.publicKey).toBe(PUBLIC_KEY);
    // Unset until the owner generates the keypair; a release refuses to tag while it is.
    if (PUBLIC_KEY !== undefined) {
      expect(Buffer.from(PUBLIC_KEY, 'base64url')).toHaveLength(32);
    }
  });
});
