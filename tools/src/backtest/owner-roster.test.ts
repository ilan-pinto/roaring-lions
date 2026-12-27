/**
 * GH-1384, the lead's ruling of 27 Dec 2026: the player who owned every top tier before the choice (`owner`) is a roster the
 * backtest and the playtest field beside the two uniform branch vectors. Literals are today's units (the closed build's).
 */
import { describe, expect, it } from 'vitest';
import { OWNERS_KEEP_TIER } from '@lions/data';
import { unitsAtMaxTier } from './harness';
import { isFloorReportOnly, isPinnedOnly, maxTierLabel, maxTierVectors } from './pinned-only';

type U = { sensors: { optics: number; sight_tiles: number }; hull: { armor: { front: number } }; mobility: { speed_tiles_s: number } };
const at = (roster: unknown, id: string): U => (roster as Record<string, U>)[id] as U;
const r2 = (v: number): number => Math.round(v * 100) / 100;

describe('the owner roster', () => {
  it('fields today’s values on the six kept forks, and pick 1 on the rest', () => {
    const own = unitsAtMaxTier('owner', true);
    expect([r2(at(own, 'at_team').sensors.optics), at(own, 'at_team').sensors.sight_tiles]).toEqual([1.38, 12]);
    expect(at(own, 'dozer_d9').hull.armor.front).toBe(300);
    expect(r2(at(own, 'mbt_lavi').mobility.speed_tiles_s)).toBe(r2(at(unitsAtMaxTier(1, true), 'mbt_lavi').mobility.speed_tiles_s));
    expect(r2(at(own, 'mbt_lavi').mobility.speed_tiles_s)).not.toBe(r2(at(unitsAtMaxTier(1, false), 'mbt_lavi').mobility.speed_tiles_s));
  });
  it('every kept unit is the closed build’s unit to the bit; no branch vector is', () => {
    const own = unitsAtMaxTier('owner', true) as unknown as Record<string, unknown>;
    const closed = unitsAtMaxTier(1, false) as unknown as Record<string, unknown>;
    const one = unitsAtMaxTier(1, true) as unknown as Record<string, unknown>;
    const ids = Object.keys(OWNERS_KEEP_TIER);
    expect(ids).toHaveLength(6);
    for (const id of ids) {
      expect(own[id], id).toEqual(closed[id]);
      expect(one[id], id).not.toEqual(closed[id]);
    }
  });
});

describe('the max-tier replay vectors', () => {
  it('open: both branches and the owner; closed: the one replay, labelled as on dev', () => {
    expect(maxTierVectors(true)).toEqual([1, 2, 'owner']);
    expect(maxTierVectors(false)).toEqual([1]);
    expect(maxTierVectors(true).map((v) => maxTierLabel('m', v))).toEqual(['m (max tier)', 'm branch 2 (max tier)', 'm kept owner (max tier)']);
  });
  it('the new labels stay out of the sweep and out of the win floor, as branch 2 does', () => {
    for (const v of [2, 'owner'] as const) {
      expect(isPinnedOnly(maxTierLabel('m', v))).toBe(true);
      expect(isFloorReportOnly(maxTierLabel('m', v))).toBe(true);
    }
    expect(isFloorReportOnly(maxTierLabel('m', 1))).toBe(false);
  });
});
