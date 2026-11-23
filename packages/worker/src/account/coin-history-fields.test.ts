import { describe, expect, it } from 'vitest';
import type { CoinsView } from '@lions/economy';
import type { D1Like } from '../d1';
import { accountHarness, seedWalletMember } from './test-kit';

// GH-1385 batch 7: how the coin history words a journal row: which strings it keeps (slugs of a bounded length), which tiers
// it believes, and when a refund is shown. Every expected value is a literal.

const NOW = 1_790_000_000_000;
let n = 0;
async function jrow(db: D1Like, kind: string, delta: number, detail: unknown, op = `op-${++n}`): Promise<void> {
  await db.prepare("INSERT INTO coin_journal (member_id, at, kind, free_delta, detail, op_id) VALUES ('M', ?1, ?2, ?3, ?4, ?5)").bind(NOW + n, kind, delta, JSON.stringify(detail), op).run();
}
async function whatOf(rows: Array<[string, number, unknown]>) {
  const h = accountHarness({ now: NOW });
  const { cookie } = await seedWalletMember(h.db, 'M', NOW);
  for (const [kind, delta, detail] of rows) await jrow(h.db, kind, delta, detail);
  const body = (await (await h.call('GET', '/api/account/coins', { cookie })).json()) as CoinsView;
  return body.rows.map((r) => r.what).reverse(); // oldest first, the order the rows went in
}

describe('the strings a history row keeps', () => {
  it('a unit id of 64 characters is kept and 65 is dropped to empty; a track of 32 and 33 likewise', async () => {
    const [u64, u65, t32, t33] = await whatOf([
      ['unit', -10, { unitId: 'u'.repeat(64) }],
      ['unit', -10, { unitId: 'u'.repeat(65) }],
      ['tier', -10, { unitId: 'at_team', track: 't'.repeat(32), tier: 1 }],
      ['tier', -10, { unitId: 'at_team', track: 't'.repeat(33), tier: 1 }],
    ]);
    expect(u64).toMatchObject({ kind: 'unit', unitId: 'u'.repeat(64) });
    expect(u65).toMatchObject({ kind: 'unit', unitId: '' });
    expect(t32).toMatchObject({ kind: 'tier', track: 't'.repeat(32) });
    expect(t33).toMatchObject({ kind: 'tier', track: '' });
  });

  it('a unit id with a space, a slash or a control character is dropped; an empty one stays empty', async () => {
    const out = await whatOf([
      ['unit', -1, { unitId: 'a b' }],
      ['unit', -1, { unitId: 'a/b' }],
      ['unit', -1, { unitId: 'a\u0001b' }],
      ['unit', -1, { unitId: '' }],
      ['unit', -1, { unitId: 'ok_id-1.2' }],
    ]);
    expect(out.map((w) => (w as { unitId: string }).unitId)).toEqual(['', '', '', '', 'ok_id-1.2']);
  });
});

describe('the source and mission of an earn row', () => {
  it('keep a slug of 64 characters and drop 65: the source to empty, the mission out', async () => {
    const [a, b] = await whatOf([
      ['earn', 5, { source: 's'.repeat(64), missionId: 'm'.repeat(64) }],
      ['earn', 5, { source: 's'.repeat(65), missionId: 'm'.repeat(65) }],
    ]);
    expect(a).toEqual({ kind: 'earn', source: 's'.repeat(64), missionId: 'm'.repeat(64) });
    expect(b).toEqual({ kind: 'earn', source: '' });
  });
});

describe('the tier a history row shows', () => {
  it('keeps a whole tier from 0 to 99 and shows 0 for anything else', async () => {
    const tiers = [0, 1, 99, 100, -1, 1.5, '5'];
    const out = await whatOf(tiers.map((t) => ['tier', -1, { unitId: 'at_team', track: 'armour', tier: t }] as [string, number, unknown]));
    expect(out.map((w) => (w as { tier: number }).tier)).toEqual([0, 1, 99, 0, 0, 0, 0]);
  });
});

describe('the refund mark', () => {
  it('shows on a tier row whose detail says refund true, and nowhere else', async () => {
    const out = await whatOf([
      ['tier', 10, { unitId: 'at_team', track: 'armour', tier: 2, refund: true }],
      ['tier', -10, { unitId: 'at_team', track: 'armour', tier: 2, refund: false }],
      ['tier', -10, { unitId: 'at_team', track: 'armour', tier: 2, refund: 'true' }],
      ['tier', -10, { unitId: 'at_team', track: 'armour', tier: 2 }],
      ['unit', 10, { unitId: 'at_team', refund: true }],
    ]);
    expect(out.map((w) => (w as { refund?: true }).refund)).toEqual([true, undefined, undefined, undefined, undefined]);
  });
});
