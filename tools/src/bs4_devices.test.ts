/**
 * GH-7 S6, the pilot: Beit Sahwan IV's explosive devices (GH-2829). Three charges on the east haul road -- the Eitan's only
 * way to the shaft head, the scree being a wall to a wheeled hull -- two of them tagged with tags Beit Sahwan I identifies,
 * so a thorough recon pre-marks them (design GH-2791 §4.4), and one at the pit gate with no tag, found only by a search.
 */
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime, fx } from '@lions/sim';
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

/** The mission with every enemy dead, so only the devices act on whoever is sent up the haul road. The first unit of a type is sent. */
function quiet() {
  const sim = started([]);
  const own: Record<string, number> = {};
  for (let i = sim.entityCount - 1; i >= 0; i--) {
    if (sim.state.side[i] === 1) sim.debugKill(i);
    else own[sim.unitTypes[sim.state.typeIdx[i]].id] = i;
  }
  const at = (i: number): [number, number] => [fx.toNumber(sim.state.posX[i]), fx.toNumber(sim.state.posY[i])];
  const go = (i: number, x: number, y: number): void => sim.queueCommand({ kind: 'move', ids: [i], x: fx.from(x), y: fx.from(y) });
  const run = (ticks: number): string[] => {
    const seen: string[] = [];
    for (let t = 0; t < ticks; t++) {
      for (const e of sim.tick()) {
        if (e.kind === 'deviceContact') seen.push(`${e.level} ${e.device}`);
        else if (e.kind === 'deviceDetonated') seen.push(`detonated ${e.device}`);
      }
    }
    return seen;
  };
  return { sim, own, at, go, run };
}

describe('a unit sent elsewhere stops when its side finds a device (the lead\'s D14), on the shipped road', () => {
  it('the engineers stop short of the belt, the Namer behind them stops too, and a second order is theirs to walk', () => {
    const { sim, own, at, go, run } = quiet();
    const team = own.yahalom_squad;
    const namer = own.ifv_namer;
    // Both past the belt, (39.5, 9.5): neither is sent to the device. The Namer leaves five seconds after the team.
    go(team, 39.5, 9.5);
    expect(run(100)).toEqual([]);
    go(namer, 39.5, 9.5);
    expect(run(400)).toEqual(['identified 0']);
    expect([sim.state.moving[team], sim.state.moving[namer]]).toEqual([0, 0]);
    // Four tiles is the search; the charge is at (38.5, 21.5), its trigger 0.75.
    for (const i of [team, namer]) {
      const [x, y] = at(i);
      const gap = Math.hypot(x - 38.5, y - 21.5);
      expect(gap).toBeGreaterThan(2);
      expect(gap).toBeLessThan(5);
    }
    expect([sim.state.hp[team] / 65536, sim.state.hp[namer] / 65536]).toEqual([380, 2200]);
    // The same device never stops them twice.
    const [x0, y0] = at(team);
    go(team, 34.5, 25.5);
    expect(run(60)).toEqual([]);
    expect(Math.hypot(at(team)[0] - x0, at(team)[1] - y0)).toBeGreaterThan(1);
  });

  it('a Namer sent up alone, with nobody searching, drives onto the first charge', () => {
    const { sim, own, go, run } = quiet();
    go(own.ifv_namer, 39.5, 9.5);
    expect(run(400)).toEqual(['detonated 0']);
    expect(sim.state.hp[own.ifv_namer] / 65536).toBeLessThan(2200);
  });
});
