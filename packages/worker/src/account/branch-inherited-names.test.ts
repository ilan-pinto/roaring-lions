/**
 * GH-2592 (from the R5 read of PR 2587, GH-2580 (4)): a branch move naming a member every object inherits (`constructor`,
 * `__proto__`, `toString`, ...) as its unit or track is refused, 409, and writes nothing. `{}.constructor.name` is the string
 * 'Object', so a plain lookup found a "fork" for unit `constructor`, track `name`.
 *
 * The route's own fork lookup (`branchForkOf`, own keys only) cannot be pinned from here: `switchLegacy` and `returnLegacy`
 * refuse an inherited name first (their `hasOwn` guards, `packages/economy/src/branches-proto.test.ts`), so a plain lookup
 * in its place answers byte for byte the same. Measured on this branch: the swap leaves every account test green. This
 * pins what the two guards together keep: the answer at the route.
 */
import { emptyAccount } from '@lions/economy';
import { describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { op, snapshot } from './campaign-unreadable-kit';
import { accountHarness, seedWalletMember } from './test-kit';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const NAMES: [string, string][] = [['constructor', 'name'], ['__proto__', 'constructor'], ['mbt_lavi', 'constructor'], ['toString', 'length']];

describe('a branch move naming an inherited member is refused at the route (GH-2592, the PR 2587 read)', () => {
  for (const which of ['switch', 'return'] as const) {
    for (const [unitId, track] of NAMES) {
      it(`branch/${which}: unit ${unitId}, track ${track}`, async () => {
        const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
        const now = Date.now();
        const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 100_000 });
        await h.db
          .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 3, ?2)")
          .bind(JSON.stringify(emptyAccount()), now)
          .run();
        const before = await snapshot(h);
        const r = await h.call('POST', `/api/account/branch/${which}`, { cookie, body: { op_id: op(1), unitId, track } });
        expect(await snapshot(h)).toEqual(before);
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ error: 'refused' });
      });
    }
  }
});
