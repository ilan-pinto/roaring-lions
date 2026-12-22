// GH-2762 (GH-2699 F3): `readEligibility` called directly, on a corrupt service record. The record is summed in SQL: `json_each`
// over `brigade_state.paid`, or, with no such row, over the stored campaign's brigade `paid`. Its input is guarded by
// `json_valid(...) AND json_type(...) = 'object'`. Two paths, two promises, both pinned here:
//   - `brigade_state.paid` that is not a JSON object throws `BrigadeUnreadable` (GH-2715), the GH-2482 contract's unreadable
//     row, and never a D1 error out of `json_each` (an unguarded `json_each` over invalid text fails the whole statement);
//   - the stored campaign's brigade `paid` that is not an object (a string, a negative or a positive number, an array) reads as
//     band 0 and never throws (an unguarded `json_each` over a bare number or an array sums it: 6800 would read as band 3).
// Read-only: no write path and no migration. Oracles are literals.
import { describe, expect, it, vi } from 'vitest';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { BrigadeUnreadable } from '../account/credit';
import type { D1Like } from '../d1';
import { readEligibility } from './eligibility';
import { seedMember } from './test-kit';

const NO_NET = { netKey: 'nk-none', netPrev: 'nk-none' };

async function memberWith(seed: (db: D1Like, id: string) => Promise<void>): Promise<{ db: D1Like; id: string }> {
  const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  const id = await seedMember(db, 1);
  await seed(db, id);
  return { db, id };
}
const band = async (seed: (db: D1Like, id: string) => Promise<void>): Promise<number | undefined> => {
  const { db, id } = await memberWith(seed);
  return (await readEligibility(db, id, [], 0, NO_NET))?.band;
};
const brigadeState = (paid: string) => async (db: D1Like, id: string): Promise<void> => {
  await db.prepare(`INSERT INTO brigade_state (member_id, paid, campaign_paid, unlocks, upgrades, picks, legacy, updated_at) VALUES (?1, ?2, '{}', '[]', '{}', '{}', '{}', 1)`).bind(id, paid).run();
};
const campaignBrigade = (brigade: string) => async (db: D1Like, id: string): Promise<void> => {
  await db.prepare(`INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES (?1, '{}', ?2, 10, 1)`).bind(id, brigade).run();
};

describe('GH-2762: a corrupt service record cannot break the queue\'s eligibility read', () => {
  it('brigade_state.paid that is not a JSON object (a string, a negative number, an array, invalid text, empty) throws BrigadeUnreadable, never a D1 error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // '' is the one bad column whose length is 0: the refusal must test for NULL, not for a truthy length.
      for (const paid of ['"dana"', '-5', '[6800]', '6800', 'dana: not json', '{"a": 1', '']) {
        const { db, id } = await memberWith(brigadeState(paid));
        const err = await readEligibility(db, id, [], 0, NO_NET).then(() => null, (e: unknown) => e);
        expect(err, paid).toBeInstanceOf(BrigadeUnreadable);
      }
    } finally {
      errors.mockRestore();
    }
  });

  it('in an object, only positive numbers are credits: a negative, a string, an array and an object beside 2235 read as band 1', async () => {
    expect(await band(brigadeState('{"a": -500, "b": "6800", "c": [6800], "d": {"e": 6800}, "f": 2235}'))).toBe(1);
  });

  it('with no brigade_state row, a stored campaign whose paid is a string, a number or an array reads as band 0 and never throws', async () => {
    for (const paid of ['"dana"', '-5', '6800', '[6800]', '[5000, 5000]', 'null', 'true']) {
      const { db, id } = await memberWith(campaignBrigade(`{"paid": ${paid}}`));
      const r = await readEligibility(db, id, [], 0, NO_NET);
      expect(r?.band, paid).toBe(0);
      expect(r?.member.memberId, paid).toBe('member-1');
    }
  });

  it('with no brigade_state row, a stored campaign brigade that is not JSON at all reads as band 0 and never throws', async () => {
    for (const brigade of ['{"paid": [1,2', 'dana: not json', '']) {
      expect(await band(campaignBrigade(brigade)), brigade).toBe(0);
    }
  });

  it('control: the same values inside an object are credits (6800 is band 3, 10 000 is band 4), on both paths', async () => {
    expect(await band(brigadeState('{"a": 6800}'))).toBe(3);
    expect(await band(campaignBrigade('{"paid": {"a": 6800}}'))).toBe(3);
    expect(await band(campaignBrigade('{"paid": {"a": 5000, "b": 5000}}'))).toBe(4);
  });
});

describe("GH-2910: the address's public matches today ride in the same statement (net_n)", () => {
  const T = 1_790_000_000_000;   // day 20717 (literal: 1_790_000_000_000 / 86_400_000, floored)
  it('sums the queue-ip rows of BOTH day keys for today, and nothing else', async () => {
    const { db, id } = await memberWith(async () => undefined);
    const put = (scope: string, key: string, day: number, n: number) => db.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').bind(scope, key, day, n).run();
    await put('queue-ip', 'key-today', 20717, 2);
    await put('queue-ip', 'key-yesterday', 20717, 3);     // a room minted after 00:00 for an entry that joined before it
    await put('queue-ip', 'key-today', 20716, 9);         // yesterday's day: not counted
    await put('queue-ip', 'key-other', 20717, 9);         // another address
    await put('rooms-ip', 'key-today', 20717, 9);         // a friend room's address count: another scope
    await put('rooms', 'public', 20717, 4);
    const r = await readEligibility(db, id, [], T, { netKey: 'key-today', netPrev: 'key-yesterday' });
    expect(r?.netN).toBe(5);
    expect(r?.places).toEqual({ publicN: 4, openN: 4, totalN: 4 });
  });
  it('no row is 0', async () => {
    const { db, id } = await memberWith(async () => undefined);
    expect((await readEligibility(db, id, [], T, { netKey: 'a', netPrev: 'b' }))?.netN).toBe(0);
  });
});
