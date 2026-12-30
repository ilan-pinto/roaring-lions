// GH-687 slice 1 and GH-2877 slice 4 (design section 7 item 5 A): `open` is honoured only while QUEUE_LOCK_PEPPER is bound. Literal oracles.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { casualMode, readCasualMode, resetCasualCache, openHonoured, CASUAL_FLAG_TTL_MS } from './casual-mode';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { setFlag } from './test-kit';

beforeEach(() => resetCasualCache());
afterEach(() => vi.restoreAllMocks());

describe('casualMode', () => {
  it.each([
    [undefined, 'closed'], [null, 'closed'], ['', 'closed'], ['closed', 'closed'], ['OPEN', 'closed'], ['Testers', 'closed'], ['true', 'closed'], ['1', 'closed'],
    ['testers', 'testers'],
  ])('flag %j reads %s, with or without the pepper', (value, mode) => {
    expect(casualMode(value, {})).toBe(mode);
    expect(casualMode(value, { QUEUE_LOCK_PEPPER: 'p' })).toBe(mode);
  });
  it("'open' is open only while the pepper is bound; unbound (absent or empty) it reads 'testers', the NARROWER audience", () => {
    expect(casualMode('open', { QUEUE_LOCK_PEPPER: 'p' })).toBe('open');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(casualMode('open', {})).toBe('testers');
    expect(casualMode('open', { QUEUE_LOCK_PEPPER: '' })).toBe('testers');
    expect(openHonoured({})).toBe(false);
    expect(openHonoured({ QUEUE_LOCK_PEPPER: '' })).toBe(false);
    expect(openHonoured({ QUEUE_LOCK_PEPPER: 'p' })).toBe(true);
  });
  it('an unbound pepper under an open row logs its cause ONCE an isolate, and names it', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let i = 0; i < 5; i++) casualMode('open', {});
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('QUEUE_LOCK_PEPPER');
    resetCasualCache();   // a new isolate
    casualMode('open', {});
    expect(err).toHaveBeenCalledTimes(2);
  });
  it('has no result but closed, testers and open', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen = new Set(['open', 'testers', 'closed', 'all', 'everyone', 'on', null, undefined].map((v) => casualMode(v as string | null | undefined, { QUEUE_LOCK_PEPPER: 'p' })));
    expect([...seen].sort()).toEqual(['closed', 'open', 'testers']);
  });
});

describe('the isolate cache', () => {
  it('reads the flag once a minute, a fresh read skips it, a failure is never cached, and reset forgets it', async () => {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    resetCasualCache();
    expect(await readCasualMode(db, {}, 1000)).toBe('closed');
    await setFlag(db, 'testers');
    expect(await readCasualMode(db, {}, 1000 + CASUAL_FLAG_TTL_MS - 1)).toBe('closed');       // cached
    expect(await readCasualMode(db, {}, 1000 + CASUAL_FLAG_TTL_MS - 1, true)).toBe('testers'); // the object's wake reads fresh
    resetCasualCache();
    expect(await readCasualMode(db, {}, 5)).toBe('testers');
    expect(await readCasualMode(db, {}, 5 + CASUAL_FLAG_TTL_MS)).toBe('testers');
    db.raw.exec('DROP TABLE flags');
    await expect(readCasualMode(db, {}, 5 + 2 * CASUAL_FLAG_TTL_MS)).rejects.toThrow();
  });
  it("reads 'open' through the pepper too", async () => {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    await setFlag(db, 'open');
    expect(await readCasualMode(db, { QUEUE_LOCK_PEPPER: 'p' }, 1, true)).toBe('open');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await readCasualMode(db, {}, 1, true)).toBe('testers');
  });
});
