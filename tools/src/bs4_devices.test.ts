/**
 * GH-7 S6, the pilot: Beit Sahwan IV's explosive devices (GH-2829). Three charges on the east haul road -- the Eitan's only
 * way to the shaft head, the scree being a wall to a wheeled hull -- two of them tagged with tags Beit Sahwan I identifies,
 * so a thorough recon pre-marks them (design GH-2791 §4.4), and one at the pit gate with no tag, found only by a search.
 */
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime } from '@lions/sim';
import type { MissionJson } from '@lions/sim';
import { missionStage } from './mission-harness';

const PILOT = 'beit_sahwan_4_subterranean';

function started(marked: string[]) {
  const { mission, sim, context } = missionStage(PILOT);
  new MissionRuntime(sim, mission as MissionJson, context({ 'intel.marked_positions': marked })).start();
  return sim;
}

describe('Beit Sahwan IV places its devices where the design put them', () => {
  it('three roadside charges, the belt at (38, 21) and (38, 18) and the pit gate at (34, 10)', () => {
    const sim = started([]);
    expect(sim.deviceCount).toBe(3);
    const at = [0, 1, 2].map((d) => {
      const i = sim.deviceInfo(d);
      return [i.typeId, i.x / 65536, i.y / 65536, i.owner];
    });
    expect(at).toEqual([
      ['roadside_charge', 38.5, 21.5, 1],
      ['roadside_charge', 38.5, 18.5, 1],
      ['roadside_charge', 34.5, 10.5, 1],
    ]);
  });

  it('a recon that marked the belt starts both belt charges found, and never the pit gate', () => {
    const sim = started(['bs_hvt_atgm', 'bs_technical_patrol']);
    expect([0, 1, 2].map((d) => sim.deviceContactLevel(0, d))).toEqual([2, 2, 0]);
  });

  it('a rushed recon (nothing marked) starts every charge unknown', () => {
    const sim = started([]);
    expect([0, 1, 2].map((d) => sim.deviceContactLevel(0, d))).toEqual([0, 0, 0]);
  });

  it('the belt tags are ones Beit Sahwan I can produce (enemy placements there), and no unit of IV wears them', () => {
    const tagsOf = (id: string): string[] =>
      ((missions as Record<string, { enemy?: { garrison?: { tag?: string }[] } }>)[id].enemy?.garrison ?? []).flatMap((g) => (g.tag === undefined ? [] : [g.tag]));
    const recon = tagsOf('beit_sahwan_1_recon');
    const pilot = tagsOf(PILOT);
    for (const t of ['bs_hvt_atgm', 'bs_technical_patrol']) {
      expect(recon).toContain(t);
      expect(pilot).not.toContain(t);
    }
  });
});
