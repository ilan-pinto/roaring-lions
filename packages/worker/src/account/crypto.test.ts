/**
 * GH-2350: account/crypto.ts against published vectors. Every expected value is a literal, never computed by the code under test:
 *   - SHA-256 of "abc" and of "": the FIPS 180 vectors, in hex;
 *   - RFC 7636 appendix B: the code verifier and its S256 code challenge, copied verbatim from the RFC;
 *   - the same two FIPS inputs in unpadded base64url (cross-checked once with Node's own `crypto` digest, not with this module);
 *   - randomB64url's length per byte count, and the Crockford alphabet.
 */
import { describe, expect, it } from 'vitest';
import { crockford, randomB64url, sha256B64url, sha256Hex } from './crypto';

/** RFC 7636 appendix B. */
const RFC7636_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC7636_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

describe('sha256Hex (GH-2350)', () => {
  it('matches the FIPS 180 vectors', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('sha256B64url (GH-2350)', () => {
  it("turns RFC 7636 appendix B's code verifier into its published S256 code challenge", async () => {
    expect(await sha256B64url(RFC7636_VERIFIER)).toBe(RFC7636_CHALLENGE);
  });

  it('is unpadded base64url: both FIPS inputs, whose standard base64 carries +, / and =', async () => {
    expect(await sha256B64url('')).toBe('47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU');
    expect(await sha256B64url('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  });
});

describe('randomB64url (GH-2350)', () => {
  it('is ceil(4n/3) characters long', () => {
    const lengths: Record<number, number> = { 1: 2, 2: 3, 3: 4, 16: 22, 32: 43 };
    for (const [n, len] of Object.entries(lengths)) expect(randomB64url(Number(n)), `n=${n}`).toHaveLength(len);
  });

  it('is unpadded base64url over many draws (no +, / or =), and does use - and _', () => {
    const sample = Array.from({ length: 200 }, () => randomB64url(32)).join('');
    expect(sample).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sample).toContain('-');
    expect(sample).toContain('_');
  });

  it('differs between two calls', () => {
    expect(randomB64url(32)).not.toBe(randomB64url(32));
  });
});

describe('crockford (GH-2350)', () => {
  it('returns n characters from the Crockford alphabet only (no I, L, O or U)', () => {
    for (const n of [0, 1, 6, 26]) expect(crockford(n), `n=${n}`).toHaveLength(n);
    const sample = Array.from({ length: 200 }, () => crockford(26)).join('');
    expect(sample).toMatch(/^[0-9A-HJKMNP-TV-Z]+$/);
  });

  it('uses all 32 symbols over a large sample, so a truncated or biased alphabet reads red', () => {
    const seen = new Set(Array.from({ length: 400 }, () => crockford(26)).join(''));
    expect([...seen].sort().join('')).toBe(CROCKFORD_ALPHABET);
  });
});
