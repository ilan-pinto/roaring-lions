/**
 * GH-2592 (from the R5 read of PR 2587, GH-2580 (4)): a branch move naming a member every object inherits (`constructor`,
 * `__proto__`, `toString`, ...) as its unit or track is refused, 409, and writes nothing, for a member who CAN move: the same
 * member's real Switch (the Lavi's firepower, a legacy tier 3 in both stores, as `branch-move.test.ts` seeds it) succeeds.
 *
 * The route's own fork lookup (`branchForkOf`, own keys only, branch.ts) cannot be pinned from here, and not because of a
 * guard: `switchLegacy` and `returnLegacy` look the fork up plainly (`branched[unitId]?.[track]`, branch-legacy.ts), and an
 * inherited name finds a built-in with no `tier`, so no tier compares as held, the offer is empty and `r.ok` is false before
 * the route's check is read. A plain lookup in the route's place answers byte for byte the same (measured: every account test
 * stays green). This pins the answer the two together give, and goes red only when both are removed (the commit's B3).
 */
import { emptyAccount } from '@lions/economy';
import { describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { op, snapshot } from './campaign-unreadable-kit';
import { accountHarness, seedWalletMember } from './test-kit';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

/** A member holding the Lavi's firepower at a legacy tier 3 in the wallet and in the campaign: a Switch or a Return is offered. */
async function legacyMember() {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 200 });
  const ent = { units: { mbt_lavi: { free: true } }, upgrades: { mbt_lavi: { firepower: { tier: 3, paidTiers: 0 } } } };
  await h.db.prepare("UPDATE wallet SET entitlements = ?1 WHERE member_id = 'm1'").bind(JSON.stringify(ent)).run();
  const brigade = { ...emptyAccount(), earned_total: 2000, grants: [{ source: 'earned', amount: 2000, missionId: 'beit_sahwan_1_outskirts', at: 1 }], upgrades: { mbt_lavi: { firepower: 3 } } };
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, ?2)")
    .bind(JSON.stringify(brigade), now)
    .run();
  const move = (which: 'switch' | 'return', unitId: string, track: string, n: number) =>
    h.call('POST', `/api/account/branch/${which}`, { cookie, body: { op_id: op(n), unitId, track } });
  return { h, move };
}

const NAMES: [string, string][] = [['constructor', 'name'], ['__proto__', 'constructor'], ['mbt_lavi', 'constructor'], ['toString', 'length']];

describe('a branch move naming an inherited member is refused at the route (GH-2592, the PR 2587 read)', () => {
  for (const which of ['switch', 'return'] as const) {
    it(`branch/${which}: the control, the Lavi's firepower, moves`, async () => {
      const { move } = await legacyMember();
      expect((await move(which, 'mbt_lavi', 'firepower', 1)).status).toBe(200);
    });
    for (const [unitId, track] of NAMES) {
      it(`branch/${which}: unit ${unitId}, track ${track}, is refused and writes nothing`, async () => {
        const { h, move } = await legacyMember();
        const before = await snapshot(h);
        const r = await move(which, unitId, track, 2);
        expect(await snapshot(h)).toEqual(before);
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ error: 'refused' });
      });
    }
  }
});
