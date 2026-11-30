// GH-687 P0, check 2 ("no raw id stored"): the id a row may hold is the peppered HMAC, never the UUID.
import { describe, expect, it } from 'vitest';
import { PID_BYTES, pidOf } from './pid';

const UUID = '7f0c2d9e-3b1a-4c55-9a8e-1d2f3a4b5c6d';

describe('pidOf', () => {
  it('is 16 bytes of HMAC-SHA256(pepper, "pid:" + uuid), base64url: a literal from an independent computation', async () => {
    // HMAC-SHA256(key "pepper-one", msg "pid:7f0c2d9e-3b1a-4c55-9a8e-1d2f3a4b5c6d"), first 16 bytes, base64url (computed with openssl, not with this module).
    expect(await pidOf('pepper-one', UUID)).toBe('Hjs9zyz0lO5TqJaFq3Czxw');
    expect(PID_BYTES).toBe(16);
  });
  it('never contains the uuid, in whole or in any 8-character piece', async () => {
    const pid = await pidOf('pepper-one', UUID);
    expect(pid).not.toBeNull();
    for (let i = 0; i + 8 <= UUID.length; i++) expect(pid as string, UUID.slice(i, i + 8)).not.toContain(UUID.slice(i, i + 8));
    expect(pid).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
  it('depends on the pepper and on the uuid, and on nothing else', async () => {
    const a = await pidOf('pepper-one', UUID);
    expect(await pidOf('pepper-one', UUID)).toBe(a);
    expect(await pidOf('pepper-two', UUID)).not.toBe(a);
    expect(await pidOf('pepper-one', `${UUID}0`)).not.toBe(a);
  });
  it('makes no pid without a pepper or an id: nothing falls back to the raw id', async () => {
    expect(await pidOf(undefined, UUID)).toBeNull();
    expect(await pidOf('', UUID)).toBeNull();
    expect(await pidOf('pepper-one', '')).toBeNull();
  });
});
