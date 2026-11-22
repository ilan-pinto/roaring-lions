/**
 * GH-1680 C9 (the steward's constraint on GH-1680): the branch-open settle and the migrate's wallet alignment add NO read to
 * the claim path. The claim's worst case (`claim-budget.test.ts`: a claim that loses its batch twice and lands on the third
 * try) is re-run here with `BRANCHES_OPEN` flipped open (`vi.mock`), and it stays at or under the `calls` pinned there, in the
 * two shapes C9 touches:
 *   - a claim by an UNMIGRATED member whose stored campaign holds a branched tier (the claim prices against what the seed will
 *     hold, settled and aligned with the wallet it already read: `seedPreview`, pure);
 *   - a claim by a member whose row is UNSETTLED (the settle is decided on the row the claim already read).
 * Each is compared with the same claim where C9 has nothing to do, so a new read shows as a difference, not only as a pin.
 *
 * GH-1680 C10 (the claim split): the claim persists neither. The seed, settled and aligned, and the unsettled row's settle are
 * persisted ONCE by the follow-up `credits/settle`, whose cost is compared the same way.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { CAS_TRIES } = await import('./config');
const { brigade, LIMIT, world0: world0Of } = await import('./claim-budget.test-helper');
/** The racing wallet write a lost batch is staged with (the helper takes it from here: see its `race`). */
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";
const world0 = (o: Omit<Parameters<typeof world0Of>[0], 'race'>) => world0Of({ ...o, race: RACE });

/** `claim-budget.test.ts`'s pinned worst cases: a session seen today, and its first request of the day (one refresh batch).
 *  Pinned with `toBe` (the PR 1729 review): an open run that got cheaper would hide a path the closed pin no longer covers. */
const WORST = { seen: 40, newDay: 41 } as const;
/** The follow-up settle after that claim, its seed landing first time (the claim refreshed the session, so `newDay` is not
 *  new for it): `claim-budget.test.ts` pins its raced worst case. */
const SETTLE = { seen: 13, newDay: 13 } as const;
const MIGRATES = "SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'migrate'";
const SETTLES = "SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1' AND nonce = 'branches'";
const lavi3 = { ...brigade, unlocks: ['mbt_lavi'], upgrades: { mbt_lavi: { firepower: 3 } } };

describe('the claim worst case with BRANCHES_OPEN flipped open stays at or under the closed pins, 40 and 41 calls (GH-1680 C9, C10)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
  });

  it.each([['seen', false], ['newDay', true]] as const)('a claim whose stored campaign holds a branched tier costs what one holding none does, and so does its settle (session %s)', async (key, newDay) => {
    const calls: number[] = [];
    const settles: number[] = [];
    for (const b of [brigade, lavi3]) {
      const w = await world0({ fails: CAS_TRIES - 1, brigade: b, newDay });
      const r = await w.claim(1);
      expect(r.status, w.meter.log.join('\n')).toBe(200);
      expect(w.raced()).toBe(CAS_TRIES - 1);
      expect(w.meter.over).toBe(0);
      calls.push(w.meter.calls);
      // C10: the claim seeds nothing; the settle seeds once.
      expect(w.count(MIGRATES)).toBe(0);
      expect((await w.settle()).status, w.meter.log.join('\n')).toBe(200);
      settles.push(w.meter.calls);
      expect(w.count(MIGRATES)).toBe(1);
      // Not vacuous: the branched seed really holds the tier, settled (pick 1 and its marker).
      const held = w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1' AND picks = '{\"mbt_lavi\":{\"firepower\":1}}' AND legacy = '{\"mbt_lavi\":{\"firepower\":true}}'");
      expect(held, 'the branched seed').toBe(b === lavi3 ? 1 : 0);
    }
    expect(calls[1], 'the branched claim').toBe(WORST[key]);
    expect(calls[1]).toBe(calls[0]);
    expect(settles[1], 'the branched settle').toBe(settles[0]);
    expect(settles[0], 'the settle, its batch landing first time').toBe(SETTLE[key]);
    expect(calls[0]).toBeLessThan(LIMIT);
  });

  it.each([['seen', false], ['newDay', true]] as const)('a claim by a member whose row is unsettled costs what one whose row is settled does; the settle persists it once (session %s)', async (key, newDay) => {
    const calls: number[] = [];
    const settled = { balance: 310, upgrades: { mbt_lavi: { firepower: 3 } }, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true as const } } };
    const unsettled = { ...settled, picks: {}, legacy: {} };
    for (const row of [settled, unsettled]) {
      const w = await world0({ fails: CAS_TRIES - 1, brigade: lavi3, row, newDay });
      const r = await w.claim(1);
      expect(r.status, w.meter.log.join('\n')).toBe(200);
      expect(w.meter.over).toBe(0);
      calls.push(w.meter.calls);
      // C10: the claim answers the settled row but persists nothing of the settle.
      expect(((await r.json()) as { state: { credits: { picks: unknown } } }).state.credits.picks).toEqual({ mbt_lavi: { firepower: 1 } });
      expect(w.count(SETTLES)).toBe(0);
      expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1' AND picks = '{\"mbt_lavi\":{\"firepower\":1}}'")).toBe(row === settled ? 1 : 0);
      // The settle persists it, once: a second settle writes no second row.
      for (let i = 0; i < 2; i++) expect((await w.settle()).status, w.meter.log.join('\n')).toBe(200);
      expect(w.count(SETTLES)).toBe(row === unsettled ? 1 : 0);
      expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1' AND picks = '{\"mbt_lavi\":{\"firepower\":1}}'")).toBe(1);
    }
    expect(calls[1]).toBe(WORST[key]);
    expect(calls[1]).toBe(calls[0]);
  });
});
