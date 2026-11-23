// The harness's credit walk plays the campaign in the order the board offers it (GH-912).
//
// Falsified (run when this was written): replacing the `missionOpen(...)` call in play-order.ts with `true` returns
// the LISTED order and turns three of the four specs red (the placement, the open-at-its-turn walk, the stuck
// case); replacing it with `false` turns the same three red.
import { describe, expect, it } from 'vitest';
import { world } from '@lions/data';
import { missionOpen, parseWorld } from '../../../packages/app/src/campaign';
import { playOrderOf } from './play-order';

const parsed = parseWorld(world);
const listed = parsed.regions.flatMap((r) => r.towns.flatMap((t) => [...t.missions]));

describe('playOrderOf', () => {
  it('puts Ein Qasab after Wadi Halam III, though world.json lists the town first in Naharin', () => {
    const { order, stuck } = playOrderOf(parsed, listed);
    expect(stuck).toEqual([]);
    expect(listed.indexOf('ein_qasab_1_recon')).toBeLessThan(listed.indexOf('wadi_halam_1_fords'));
    expect(order.indexOf('ein_qasab_1_recon')).toBeGreaterThan(order.indexOf('wadi_halam_3_counterraid'));
    expect(order.indexOf('ein_qasab_3_buildup')).toBe(order.indexOf('ein_qasab_1_recon') + 2);
  });

  it('plays every listed mission once, and each is open when its turn comes', () => {
    const { order } = playOrderOf(parsed, listed);
    expect([...order].sort()).toEqual([...listed].sort());
    order.forEach((id, k) => {
      expect(missionOpen(parsed, id, { 'campaign.completed_missions': order.slice(0, k) }), id).toBe(true);
    });
  });

  it('is the listed order wherever nothing is gated', () => {
    const { order } = playOrderOf(parsed, listed);
    // Jurf Nadi is gated behind Wadi Halam V (`unlock: { after_mission: wadi_halam_5_depot }`, the lead's ruling, GH-1438), so it moves with the Wadi Halam group.
    // Mina Sahil is listed in the Marj and gated after Wadi Halam V (the town gate; Jurf Nadi IV once it exists), so it plays last, like Ein Qasab's town.
    const wo = (ids: readonly string[]) => ids.filter((id) => !id.startsWith('ein_qasab') && !id.startsWith('wadi_halam') && !id.startsWith('jurf_nadi') && !id.startsWith('mina_sahil'));
    expect(wo(order)).toEqual(wo(listed));
  });

  it('plays Jurf Nadi, its four in order, after Wadi Halam V, which opens it', () => {
    const { order, stuck } = playOrderOf(parsed, listed);
    expect(stuck).toEqual([]);
    const jn = order.filter((id) => id.startsWith('jurf_nadi'));
    expect(jn).toEqual(['jurf_nadi_1_recon', 'jurf_nadi_2_foothold', 'jurf_nadi_3_clearance', 'jurf_nadi_4_subterranean']);
    expect(order.indexOf('jurf_nadi_1_recon')).toBeGreaterThan(order.indexOf('wadi_halam_5_depot'));
  });

  it('names what is left when a gate can never open', () => {
    const { order, stuck } = playOrderOf(parsed, [...listed, 'no_such_mission']);
    expect(stuck).toEqual(['no_such_mission']);
    expect(order.at(-1)).toBe('no_such_mission');
  });
});
