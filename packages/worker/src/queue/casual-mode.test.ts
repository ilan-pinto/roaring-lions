// GH-687 slice 1 (design section 7 item 5 A): casualMode has no `open` result at all. Literal oracles.
import { describe, expect, it } from 'vitest';
import { casualMode, readCasualMode, resetCasualCache, CASUAL_FLAG_TTL_MS } from './casual-mode';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { setFlag } from './test-kit';

describe('casualMode', () => {
  it.each([
    [undefined, 'closed'], [null, 'closed'], ['', 'closed'], ['closed', 'closed'], ['OPEN', 'closed'], ['Testers', 'closed'], ['true', 'closed'], ['1', 'closed'],
    ['testers', 'testers'],
    ['open', 'testers'],     // slice 1: a hand-written 'open' row cannot open the queue to everyone
  ])('flag %j reads %s', (value, mode) => {
    expect(casualMode(value, {})).toBe(mode);
  });
  it('has no result but closed and testers', () => {
    const seen = new Set(['open', 'testers', 'closed', 'all', 'everyone', 'on', null, undefined].map((v) => casualMode(v as string | null | undefined, {})));
    expect([...seen].sort()).toEqual(['closed', 'testers']);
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
});
