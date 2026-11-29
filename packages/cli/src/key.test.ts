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
import { RELEASED } from './release.ts';

function keypair(): { publicKey: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x;
  if (x === undefined) return expect.fail('an Ed25519 JWK has an x');
  return { publicKey: x, privateKey };
}

const ours = keypair();
const theirs = keypair();
const payload: KeyPayload = { v: 1, product: KEY_PRODUCT, exp: '2027-02-28' };
/** A CLI released on `released`, checking keys against our throwaway public key. */
const releasedOn = (released: string): KeyContext => ({ publicKey: ours.publicKey, released });
const ON_TIME = releasedOn('2027-01-15');

describe('checkKey', () => {
  it('accepts a key it signed', () => {
    expect(checkKey(signKey(payload, ours.privateKey), ON_TIME)).toEqual({
      kind: 'valid',
      exp: '2027-02-28',
    });
  });

  it('covers a CLI released on its exp, and not one released the day after', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key, releasedOn('2027-02-28')).kind).toBe('valid');
    expect(checkKey(key, releasedOn('2027-03-01'))).toEqual({
      kind: 'outdated',
      exp: '2027-02-28',
      released: '2027-03-01',
    });
  });

  it('covers every older release, however old', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key, releasedOn('2020-01-01')).kind).toBe('valid');
  });

  it('never reads the clock: a covered CLI keeps working years after the key was issued', () => {
    const key = signKey(payload, ours.privateKey);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2099-06-01T00:00:00Z'));
      expect(checkKey(key, ON_TIME).kind).toBe('valid');
      vi.setSystemTime(new Date('1990-06-01T00:00:00Z'));
      expect(checkKey(key, releasedOn('2027-03-01')).kind).toBe('outdated');
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed on a release date that is not a real date', () => {
    const key = signKey(payload, ours.privateKey);
    for (const released of ['', '2027-02-30', 'today', '2027-1-15']) {
      expect(checkKey(key, releasedOn(released)).kind).toBe('outdated');
    }
  });

  it('reports no key as missing, before anything else', () => {
    expect(checkKey(undefined, ON_TIME)).toEqual({ kind: 'missing' });
    expect(checkKey(undefined, { ...ON_TIME, publicKey: undefined })).toEqual({ kind: 'missing' });
  });

  it('refuses every key when the build has no public key', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key, { ...ON_TIME, publicKey: undefined })).toEqual({ kind: 'no-public-key' });
  });

  it('refuses a key signed by anyone else', () => {
    expect(checkKey(signKey(payload, theirs.privateKey), ON_TIME)).toEqual({
      kind: 'bad-signature',
    });
  });

  it('refuses a payload edited after signing', () => {
    const [, signature] = signKey(payload, ours.privateKey).split('.');
    const longer = Buffer.from(JSON.stringify({ ...payload, exp: '2099-12-31' })).toString(
      'base64url',
    );
    expect(checkKey(`${longer}.${String(signature)}`, ON_TIME)).toEqual({ kind: 'bad-signature' });
  });

  it('refuses a key that is not two base64url parts', () => {
    const key = signKey(payload, ours.privateKey);
    for (const bad of ['', 'abc', `${key}.x`, `.${key}`, key.replace('.', '.+'), 'a b.c']) {
      expect(checkKey(bad, ON_TIME)).toEqual({ kind: 'malformed' });
    }
  });

  it('refuses a truncated signature without throwing', () => {
    const key = signKey(payload, ours.privateKey);
    expect(checkKey(key.slice(0, -10), ON_TIME)).toEqual({ kind: 'bad-signature' });
  });

  it('reads the version before the product, and refuses either if wrong', () => {
    const v2 = signKey({ ...payload, v: 2, product: 'other' }, ours.privateKey);
    expect(checkKey(v2, ON_TIME)).toEqual({ kind: 'unknown-version', version: '2' });
    const other = signKey({ ...payload, product: 'other' }, ours.privateKey);
    expect(checkKey(other, ON_TIME)).toEqual({ kind: 'wrong-product', product: 'other' });
  });

  it('refuses an expiry that is not a real date, even when signed', () => {
    for (const exp of ['2027-02-30', '2027-2-28', 'tomorrow', '2027-13-01']) {
      expect(checkKey(signKey({ ...payload, exp }, ours.privateKey), ON_TIME)).toEqual({
        kind: 'malformed',
      });
    }
  });

  it('refuses any string that was not signed, and never throws', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(['malformed', 'bad-signature']).toContain(checkKey(text, ON_TIME).kind);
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
      { kind: 'outdated', exp: '2027-02-28', released: '2027-03-01' },
      { kind: 'no-public-key' },
    ] as const) {
      const { got, hint } = describeKey(check);
      expect(got.length).toBeGreaterThan(0);
      expect(hint.length).toBeGreaterThan(0);
    }
  });
});

describe('the outdated message', () => {
  it('names both dates, so the buyer can see which side is newer', () => {
    const { got, hint } = describeKey({
      kind: 'outdated',
      exp: '2027-02-28',
      released: '2027-03-01',
    });
    expect(got).toContain('2027-02-28');
    expect(got).toContain('2027-03-01');
    expect(hint).toMatch(/version the paid skill pins/);
  });
});

describe('the shipped release date', () => {
  it('is a real YYYY-MM-DD date, and the default context carries it', () => {
    expect(RELEASED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${RELEASED}T00:00:00Z`).toISOString().startsWith(RELEASED)).toBe(true);
    expect(DEFAULT_KEY_CONTEXT.released).toBe(RELEASED);
  });
});

describe('the shipped public key', () => {
  it('is unset or a 32-byte Ed25519 key', () => {
    // Unset until the owner generates the keypair; a release refuses to tag while it is.
    if (PUBLIC_KEY !== undefined) {
      expect(Buffer.from(PUBLIC_KEY, 'base64url')).toHaveLength(32);
    }
  });
});
