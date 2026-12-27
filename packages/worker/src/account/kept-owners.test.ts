/**
 * GH-1384, the lead's ruling of 27 Dec 2026 ("Yes, keep them"), on the member's routes, with the branch switch FLIPPED OPEN:
 * a claim carries a kept tier with no branch, and the free Switch takes the option the owner names.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { claim, free, member, rows, setup, sum, walletEntitlements } = await import('./branch-coin-kit');

/** A device wallet holding the Spike AT Team's sensors at tier 3, bought before the choice existed: no branch. */
const deviceAtTeam = () => ({ coins: { free: 1_000_000, paid: 0 }, entitlements: { units: {}, upgrades: { at_team: { sensors: { tier: 3, paidTiers: 0 } } } } });
const move = (h: ReturnType<typeof setup>, cookie: string, body: object, n: number) =>
  h.call('POST', '/api/account/branch/switch', { cookie, body: { op_id: `${String(n).padStart(8, '0')}-7777-4777-8777-777777777777`, unitId: 'at_team', track: 'sensors', ...body } });
const sensors = async (h: ReturnType<typeof setup>) => (await walletEntitlements(h)).upgrades.at_team?.sensors;

describe('a kept owner as a member', () => {
  it('claim carries all three tiers, the branched one with no branch, and charges for them', async () => {
    const h = setup();
    const cookie = await member(h, 0);
    const r = await claim(h, cookie, deviceAtTeam());
    expect(r.status).toBe(200);
    const body = (await r.json()) as { carried: { item: string; tier?: number; branch?: number }[]; notCarried: unknown[] };
    expect(body.notCarried).toEqual([]);
    expect(body.carried.filter((a) => a.item === 'tier').map((a) => [a.tier, a.branch])).toEqual([[1, undefined], [2, undefined], [3, undefined]]);
    expect(await sensors(h)).toMatchObject({ tier: 3 });
    expect(await sensors(h)).not.toHaveProperty('branch');
    expect((await rows(h)).filter((x) => x.kind === 'tier').map((x) => x.detail.tier)).toEqual([1, 2, 3]);
    expect(await sum(h)).toBe(await free(h));
  });

  it('the free switch needs the option named, takes it once, and refuses a value that is not one', async () => {
    const h = setup();
    const cookie = await member(h, 0);
    await claim(h, cookie, deviceAtTeam());
    expect((await move(h, cookie, {}, 1)).status, 'no option').toBe(409);
    expect((await move(h, cookie, { pick: 3 }, 2)).status, 'not an option').toBe(400);
    expect((await move(h, cookie, { pick: 1 }, 3)).status).toBe(200);
    expect(await sensors(h)).toMatchObject({ tier: 3, branch: 1 });
    expect(await sensors(h)).not.toHaveProperty('legacy');
    expect((await move(h, cookie, { pick: 2 }, 4)).status, 'once').toBe(409);
  });
});
