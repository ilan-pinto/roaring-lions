// GH-2877 (casual queue design section 7 item 3): the lock key is the keyed HMAC of the provider and the subject. Oracles are LITERALS, computed
// once outside the code under test with `createHmac('sha256', 'pepper-A').update('qlock:google:sub-12345')`, first 16 bytes, base64url.
import { describe, expect, it } from 'vitest';
import { lockKeyOf } from './lock-key';

const PEPPER = 'pepper-A';

describe('lockKeyOf', () => {
  it('is HMAC-SHA256(pepper, "qlock:" + provider + ":" + subject), 16 bytes, base64url: a literal known vector', async () => {
    expect(await lockKeyOf(PEPPER, 'google', 'sub-12345')).toBe('A5jOMP0o0c8wFjvSc17XMw');
  });
  it('is not a bare hash: the bare sha256 of "google:sub-12345" is another string, and so is every other pepper\'s key', async () => {
    const key = await lockKeyOf(PEPPER, 'google', 'sub-12345');
    expect(key).not.toBe('m1b7dQqGB0rQMQZKtVQAlA');   // sha256('google:sub-12345'), first 16 bytes, base64url
    expect(await lockKeyOf('pepper-B', 'google', 'sub-12345')).toBe('SmFQNCD8SHinFASRehtdog');
    expect(key).toHaveLength(22);
  });
  it('the provider is in the input: the same subject under another provider is another key', async () => {
    expect(await lockKeyOf(PEPPER, 'steam', 'sub-12345')).toBe('h8GgiCWpLMpgXJY8N2q2yg');
    expect(await lockKeyOf(PEPPER, 'steam', 'sub-12345')).not.toBe(await lockKeyOf(PEPPER, 'google', 'sub-12345'));
    expect('WXF--JXZnX66bWyCwBteJw', 'what a key with the provider dropped would be').not.toBe(await lockKeyOf(PEPPER, 'steam', 'sub-12345'));
  });
  it('with no pepper (unset or empty) there is no key, never a fallback', async () => {
    expect(await lockKeyOf(undefined, 'google', 'sub-12345')).toBeNull();
    expect(await lockKeyOf('', 'google', 'sub-12345')).toBeNull();
    expect(await lockKeyOf(PEPPER, '', 'sub-12345')).toBeNull();
    expect(await lockKeyOf(PEPPER, 'google', '')).toBeNull();
  });
});
