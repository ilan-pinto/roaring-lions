/** GH-2482, the branch Switch and Return with the switch FLIPPED OPEN (the one module, as `branch-move.test.ts` does): an
 *  unreadable `campaign_state` row answers the JSON 503 `storage` and writes nothing. The helpers are `campaign-unreadable-kit.ts`. */
import { describe, expect, it, vi } from 'vitest';
import { corrupted, op, snapshot } from './campaign-unreadable-kit';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

describe('branch routes with an unreadable campaign_state row (GH-2482)', () => {
  for (const which of ['switch', 'return'] as const) {
    for (const field of ['brigade', 'ledger'] as const) {
      it(`branch/${which}, ${field} is '{'`, async () => {
        const { h, cookie } = await corrupted(field);
        const before = await snapshot(h);
        const r = await h.call('POST', `/api/account/branch/${which}`, { cookie, body: { op_id: op(8), unitId: 'mbt_lavi', track: 'firepower' } });
        expect(r.status).toBe(503);
        expect(await r.json()).toEqual({ error: 'storage' });
        expect(await snapshot(h)).toEqual(before);
      });
    }
  }
});
