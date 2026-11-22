/**
 * GH-1680 C9 (the steward's constraint on GH-1680): the branch-open settle and the migrate's wallet alignment add NO read to
 * the claim path. The claim's worst case (`claim-budget.test.ts`: a seeding claim that loses its batch twice and lands on the
 * third try) is re-run here with `BRANCHES_OPEN` flipped open (`vi.mock`), and it stays at or under the 48 `calls` pinned
 * there (49 as the session's first request of the day, the refresh batch included), in the two shapes C9 touches:
 *   - a SEEDING claim whose stored campaign holds a branched tier (the seed settles it and aligns it with the wallet the claim
 *     already read: `SeedArgs.wallet`, so `readOrSeed` reads nothing more);
 *   - a claim by a member whose row is UNSETTLED (the settle is decided on the row the claim already read, and persisted by
 *     the guard statement in the claim's one batch: a batch is one query).
 * Each is compared with the same claim where C9 has nothing to do, so a new read shows as a difference, not only as a pin.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { CAS_TRIES } = await import('./config');
const { brigade, LIMIT, world0: world0Of } = await import('./claim-budget.test-helper');
/** The racing wallet write a lost batch is staged with (the helper takes it from here: see its `race`). */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
const world0 = (o: Omit<Parameters<typeof world0Of>[0], 'race'>) => world0Of({ ...o, race: RACE });

/** `claim-budget.test.ts`'s pinned worst cases: a session seen today, and its first request of the day (one refresh batch). */
const WORST = { seen: 48, newDay: 49 } as const;
const lavi3 = { ...brigade, unlocks: ['mbt_lavi'], upgrades: { mbt_lavi: { firepower: 3 } } };

describe('the claim worst case with BRANCHES_OPEN flipped open stays at or under the closed pins, 48 and 49 calls (GH-1680 C9)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
  });

  it.each([['seen', false], ['newDay', true]] as const)('a seeding claim whose stored campaign holds a branched tier costs what one holding none does (session %s)', async (key, newDay) => {
    const calls: number[] = [];
    for (const b of [brigade, lavi3]) {
      const w = await world0({ fails: CAS_TRIES - 1, brigade: b, newDay });
      const r = await w.claim(1);
      expect(r.status, w.meter.log.join('\n')).toBe(200);
      expect(w.raced()).toBe(CAS_TRIES - 1);
      expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'migrate'")).toBe(1);
      expect(w.meter.over).toBe(0);
      // Not vacuous: the branched seed really holds the tier, settled (pick 1 and its marker).
      const held = w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1' AND picks = '{\"mbt_lavi\":{\"firepower\":1}}' AND legacy = '{\"mbt_lavi\":{\"firepower\":true}}'");
      expect(held, 'the branched seed').toBe(b === lavi3 ? 1 : 0);
      calls.push(w.meter.calls);
    }
    expect(calls[1], 'the branched seed').toBeLessThanOrEqual(WORST[key]);
    expect(calls[1]).toBe(calls[0]);
    expect(calls[0]).toBeLessThan(LIMIT);
  });

  it.each([['seen', false], ['newDay', true]] as const)('a claim by a member whose row is unsettled costs what one whose row is settled does, and persists the settle once (session %s)', async (key, newDay) => {
    const calls: number[] = [];
    const settled = { balance: 310, upgrades: { mbt_lavi: { firepower: 3 } }, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true as const } } };
    const unsettled = { ...settled, picks: {}, legacy: {} };
    for (const row of [settled, unsettled]) {
      const w = await world0({ fails: CAS_TRIES - 1, brigade: lavi3, row, newDay });
      const r = await w.claim(1);
      expect(r.status, w.meter.log.join('\n')).toBe(200);
      expect(w.meter.over).toBe(0);
      expect(w.count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'branches'")).toBe(row === unsettled ? 1 : 0);
      expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1' AND picks = '{\"mbt_lavi\":{\"firepower\":1}}'")).toBe(1);
      calls.push(w.meter.calls);
    }
    expect(calls[1]).toBeLessThanOrEqual(WORST[key]);
    expect(calls[1]).toBe(calls[0]);
  });
});
