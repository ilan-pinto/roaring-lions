// GH-1416 C3c: the cosmetic spend rule. D-C1 (lead, 27 and 28 Nov): a shelf item takes PAID coins only. Guards C6 (credits are never bought and never moved)
// and C10 (the shelf is closed) live here too. Oracles are literals: the sixteen ids and the sums are written out, not read back from the code under test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buyCosmetic, type CosmeticHeld } from './cosmetic-buy';
import { PURCHASES_OPEN, emptyRoar } from './wallet';

const SHELF = [
  'badge_company_tabs', 'badge_crew_nameplates', 'badge_tape_marj', 'badge_tape_naharin', 'badge_tape_sur', 'banner_dawn_parade', 'banner_winter_laager',
  'crest_ariim_roundel', 'crest_ariim_shield', 'crest_ariim_tab', 'crest_front_marj', 'crest_front_naharin', 'crest_front_sur',
  'frame_rope', 'frame_steel', 'frame_wreath',
];
const held = (free: number, paid: number, cosmetics: string[] = []): CosmeticHeld => ({ coins: { free, paid }, cosmetics });

describe('guard C10: the shelf is closed while PURCHASES_OPEN is false', () => {
  it('is false in this build, and every purchase of every item refuses `closed`, rich in either coin', () => {
    expect(PURCHASES_OPEN).toBe(false);
    for (const id of SHELF) {
      for (const w of [held(0, 0), held(1_000_000, 0), held(0, 1_000_000), held(500, 500)]) {
        expect([id, buyCosmetic(w, id, 100)]).toEqual([id, { ok: false, reason: 'closed' }]);
      }
    }
  });
  it('the paid balance of a real wallet is still clamped to 0 while it is false (G-M1), so even an open shelf could not sell', () => {
    expect(emptyRoar().coins).toEqual({ free: 0, paid: 0 });
  });
});

describe('guard D-C1: only PAID coins buy a cosmetic (the shelf open, injected for the test)', () => {
  it('spends paid coins and leaves free coins exactly as they were', () => {
    const r = buyCosmetic(held(500, 100), 'crest_front_sur', 60, true);
    expect(r).toEqual({ ok: true, coins: { free: 500, paid: 40 }, cosmetics: ['crest_front_sur'], spent: { free: 0, paid: 60 } });
  });
  it('spends the exact balance down to zero', () => {
    expect(buyCosmetic(held(0, 60), 'frame_rope', 60, true)).toEqual({ ok: true, coins: { free: 0, paid: 0 }, cosmetics: ['frame_rope'], spent: { free: 0, paid: 60 } });
  });
  it('refuses `short` when the paid balance is below the price however many free coins there are: free never counts', () => {
    expect(buyCosmetic(held(1_000_000, 59), 'frame_rope', 60, true)).toEqual({ ok: false, reason: 'short' });
    expect(buyCosmetic(held(1_000_000, 0), 'frame_rope', 1, true)).toEqual({ ok: false, reason: 'short' });
  });
  it('never takes a free coin, for any price, balance split or item (a sweep)', () => {
    for (const id of SHELF) {
      for (const [free, paid, price] of [[0, 50, 50], [300, 50, 50], [999_999, 1_000_000, 1], [7, 999, 998]] as const) {
        const r = buyCosmetic(held(free, paid), id, price, true);
        expect([id, r.ok]).toEqual([id, true]);
        if (r.ok) {
          expect(r.coins.free).toBe(free);
          expect(r.spent.free).toBe(0);
          expect(r.coins.paid).toBe(paid - price);
        }
      }
    }
  });
});

describe('the other refusals, in their order', () => {
  it('`price`: not a whole number of coins from 1 to the cap', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, 1_000_001, '5' as unknown as number, null as unknown as number]) {
      expect([bad, buyCosmetic(held(0, 1_000_000), 'frame_rope', bad, true)]).toEqual([bad, { ok: false, reason: 'price' }]);
    }
  });
  it('`unknown`: an id the catalogue does not hold, or one that only looks like one', () => {
    for (const bad of ['', 'frame_nope', 'crest-front-sur', 'FRAME_ROPE', 'cosmetic:frame_rope', '__proto__']) {
      expect([bad, buyCosmetic(held(0, 1000), bad, 10, true)]).toEqual([bad, { ok: false, reason: 'unknown' }]);
    }
  });
  it('`owned`: an item already held is refused and costs nothing, rich or not', () => {
    expect(buyCosmetic(held(0, 1000, ['frame_rope']), 'frame_rope', 10, true)).toEqual({ ok: false, reason: 'owned' });
  });
  it('checks in the documented order: closed, then price, then unknown, then owned, then short', () => {
    expect(buyCosmetic(held(0, 0, ['frame_rope']), 'frame_rope', 0, false)).toEqual({ ok: false, reason: 'closed' });
    expect(buyCosmetic(held(0, 0, ['frame_rope']), 'no_such', 0, true)).toEqual({ ok: false, reason: 'price' });
    expect(buyCosmetic(held(0, 0, ['frame_rope']), 'no_such', 5, true)).toEqual({ ok: false, reason: 'unknown' });
    expect(buyCosmetic(held(0, 0, ['frame_rope']), 'frame_rope', 5, true)).toEqual({ ok: false, reason: 'owned' });
    expect(buyCosmetic(held(0, 0, ['frame_rope']), 'frame_steel', 5, true)).toEqual({ ok: false, reason: 'short' });
  });
});

describe('what a purchase returns, and what it never touches', () => {
  it('adds the id to the owned list, sorted, and never mutates its input', () => {
    const w = Object.freeze({ coins: Object.freeze({ free: 5, paid: 90 }), cosmetics: Object.freeze(['frame_rope', 'crest_front_sur']) });
    const r = buyCosmetic(w, 'badge_tape_sur', 30, true);
    expect(r.ok && r.cosmetics).toEqual(['badge_tape_sur', 'crest_front_sur', 'frame_rope']);
    expect(w.cosmetics).toEqual(['frame_rope', 'crest_front_sur']);
    expect(w.coins).toEqual({ free: 5, paid: 90 });
  });

  it('guard C6: the result is only coins, cosmetics and what was spent: there is no credit, earned total or journal field a purchase could move', () => {
    const r = buyCosmetic(held(10, 100), 'banner_dawn_parade', 80, true);
    expect(Object.keys(r).sort()).toEqual(['coins', 'cosmetics', 'ok', 'spent']);
    if (r.ok) {
      expect(Object.keys(r.coins).sort()).toEqual(['free', 'paid']);
      expect(Object.keys(r.spent).sort()).toEqual(['free', 'paid']);
    }
  });
  it('guard C6: buying every item in turn spends exactly the prices from the paid balance and nothing else', () => {
    let w: CosmeticHeld = held(7, 1000);
    for (const id of SHELF) {
      const r = buyCosmetic(w, id, 10, true);
      expect(r.ok).toBe(true);
      if (r.ok) w = { coins: r.coins, cosmetics: r.cosmetics };
    }
    expect(w.coins).toEqual({ free: 7, paid: 1000 - 16 * 10 });
    expect(w.cosmetics).toEqual([...SHELF].sort());
  });

  it('guard C6: the rule cannot reach the credits, because it does not import them (its source names no brigade, credit or earn module and no credit field)', () => {
    const src = readFileSync(join(__dirname, 'cosmetic-buy.ts'), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['./wallet', '@lions/data']);
    expect(src.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/brigade|credit|earned|earn_|creditsFor|balance/i);
  });
});
