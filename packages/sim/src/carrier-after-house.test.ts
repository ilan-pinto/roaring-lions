// GH-3331: `garrison` and `load` replace each other. The house a team was sent to is dropped by a `load` order, so a team whose way to
// the carrier passes that house's door ends in the carrier. The teams, the carrier and the house are shipped data; the map is bare.
import { describe, expect, it } from 'vitest';
import heliJson from '../../../data/units/kdf/heli_yanshuf.json';
import namerJson from '../../../data/units/kdf/ifv_namer.json';
import squadJson from '../../../data/units/kdf/inf_squad.json';
import structuresJson from '../../../data/structures.json';
import { fx } from './fixed';
import { Sim, type Command, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim } from './snapshot';
import type { StructureTypeJson } from './structures';

const at = (n: number): number => fx.from(n);
const W = 32;
const H = 16;
/** By default the house stands on the straight way from the teams (west) to the carrier (east); at `ON_THE_WAY` it is the carrier that
 *  stands on the way to the house. */
const ON_THE_WAY = 9.5;
const HOUSE: [number, number] = [12, 8];
const col = (sim: Sim, name: 'garrisonedIn' | 'garrisonGoal' | 'carriedBy' | 'boardGoal', i: number): number => (internals(sim)[name] as Int32Array)[i];

function scene(teams = 1, carrierX = 18.5) {
  const sim = new Sim({ seed: 0x3331, width: W, height: H, capacity: 16 });
  const squad = sim.addUnitType(squadJson as unknown as UnitTypeJson);
  const namer = sim.addUnitType(namerJson as unknown as UnitTypeJson);
  const houseType = sim.addStructureType(structuresJson.types.house as unknown as StructureTypeJson);
  const house = sim.addStructure(houseType, [HOUSE[1] * W + HOUSE[0]]);
  const carrier = sim.spawn(namer, 0, at(carrierX), at(8.5));
  const ids = Array.from({ length: teams }, (_, i) => sim.spawn(squad, 0, at(6.5), at(8.5 + i)));
  return { sim, namer, houseType, house, carrier, ids };
}

const step = (sim: Sim, cmd: Command): void => {
  sim.queueCommand(cmd);
  sim.tick();
};
const run = (sim: Sim, ticks: number): void => {
  for (let i = 0; i < ticks; i++) sim.tick();
};
/** Where each team is once everything has had time to arrive: the house it is in, the carrier it rides. */
const where = (sim: Sim, ids: number[]): [number, number][] => ids.map((i) => [col(sim, 'garrisonedIn', i), col(sim, 'carriedBy', i)]);

describe('a load order drops the house a team was sent to (GH-3331)', () => {
  it('premise: on that way the team passes the door, and a garrison order alone takes it in', () => {
    const { sim, house, ids } = scene();
    step(sim, { kind: 'garrison', ids, structure: house });
    run(sim, 600);
    expect(col(sim, 'garrisonedIn', ids[0])).toBe(house);
  });

  it('sent to the house, then to the carrier past the door: it ends in the carrier', () => {
    const { sim, house, carrier, ids } = scene();
    step(sim, { kind: 'garrison', ids, structure: house });
    run(sim, 20);
    step(sim, { kind: 'load', ids, carrier });
    expect([col(sim, 'garrisonGoal', ids[0]), col(sim, 'boardGoal', ids[0])]).toEqual([-1, carrier]);
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[-1, carrier]]);
  });

  it('a group: spread across the house, then loaded across two carriers, both teams end aboard', () => {
    const { sim, namer, house, carrier, ids } = scene(2);
    const second = sim.spawn(namer, 0, at(18.5), at(11.5));
    step(sim, { kind: 'garrison', ids, structure: house, spread: true });
    run(sim, 20);
    step(sim, { kind: 'load', ids, carrier, carriers: [second] });
    expect(ids.map((i) => col(sim, 'garrisonGoal', i)), 'both house goals dropped by the order itself').toEqual([-1, -1]);
    run(sim, 600);
    expect(where(sim, ids).map(([inside, rides]) => [inside, rides === carrier || rides === second])).toEqual([[-1, true], [-1, true]]);
  });

  it('a move added with Shift behind the house order goes with it: the team boards and has no legs left', () => {
    const { sim, house, carrier, ids } = scene();
    step(sim, { kind: 'garrison', ids, structure: house });
    step(sim, { kind: 'move', ids, x: at(6.5), y: at(13.5), append: true });
    expect(sim.waypointCount(ids[0]), 'premise: one leg queued').toBe(1);
    step(sim, { kind: 'load', ids, carrier });
    run(sim, 600);
    expect([...where(sim, ids), sim.waypointCount(ids[0])]).toEqual([[-1, carrier], 0]);
  });

  it('an air carrier takes the same order: the house is dropped', () => {
    const { sim, house, ids } = scene();
    const heli = sim.spawn(sim.addUnitType(heliJson as unknown as UnitTypeJson), 0, at(24.5), at(8.5));
    step(sim, { kind: 'garrison', ids, structure: house });
    step(sim, { kind: 'load', ids, carrier: heli });
    expect([col(sim, 'garrisonGoal', ids[0]), col(sim, 'boardGoal', ids[0])]).toEqual([-1, heli]);
  });

  it('a load order the team cannot take leaves the house order as it was', () => {
    const { sim, house, carrier, ids } = scene();
    step(sim, { kind: 'garrison', ids, structure: house });
    (internals(sim).routed as Uint8Array)[ids[0]] = 1; // a broken team takes no load order, and keeps the house it ran with
    step(sim, { kind: 'load', ids, carrier });
    expect([col(sim, 'garrisonGoal', ids[0]), col(sim, 'boardGoal', ids[0])]).toEqual([house, -1]);
  });

  // A team no longer on its way to a house must not hold one of its seats: with a second house in reach, a held seat
  // would send one team of the next group over to it.
  it('a team sent on to a carrier no longer counts against the house: the next group fills it', () => {
    const seats = structuresJson.types.house.garrison_slots;
    const { sim, houseType, house, carrier, ids } = scene(seats + 1);
    sim.addStructure(houseType, [12 * W + HOUSE[0]]);
    step(sim, { kind: 'garrison', ids: [ids[0]], structure: house });
    step(sim, { kind: 'load', ids: [ids[0]], carrier });
    step(sim, { kind: 'garrison', ids: ids.slice(1), structure: house, spread: true });
    expect(ids.slice(1).map((i) => col(sim, 'garrisonGoal', i))).toEqual(new Array(seats).fill(house));
  });
});

describe('the other way round: a house order drops the carrier (GH-3331)', () => {
  it('premise: on that way a load order alone takes the team aboard', () => {
    const { sim, carrier, ids } = scene(1, ON_THE_WAY);
    step(sim, { kind: 'load', ids, carrier });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[-1, carrier]]);
  });

  it('single: sent to the carrier, then to the house, the team ends inside', () => {
    const { sim, house, carrier, ids } = scene(1, ON_THE_WAY);
    step(sim, { kind: 'load', ids, carrier });
    step(sim, { kind: 'garrison', ids, structure: house });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[house, -1]]);
  });

  it('a group: loaded across two carriers, then spread into the house, both teams end inside', () => {
    const { sim, namer, house, carrier, ids } = scene(2, ON_THE_WAY);
    const second = sim.spawn(namer, 0, at(ON_THE_WAY), at(9.5));
    step(sim, { kind: 'load', ids, carrier, carriers: [second] });
    step(sim, { kind: 'garrison', ids, structure: house, spread: true });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[house, -1], [house, -1]]);
  });

  it('with a move added with Shift behind the load: the team goes into the house, not aboard', () => {
    const { sim, house, carrier, ids } = scene(1, ON_THE_WAY);
    step(sim, { kind: 'load', ids, carrier });
    step(sim, { kind: 'move', ids, x: at(6.5), y: at(13.5), append: true });
    step(sim, { kind: 'garrison', ids, structure: house });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[house, -1]]);
  });
});

describe('a team aboard refuses a house order (GH-3331)', () => {
  const aboard = (teams: number) => {
    const s = scene(teams, ON_THE_WAY);
    step(s.sim, { kind: 'load', ids: [s.ids[0]], carrier: s.carrier });
    run(s.sim, 200);
    expect(col(s.sim, 'carriedBy', s.ids[0]), 'premise: aboard').toBe(s.carrier);
    return s;
  };

  it('single: it takes no house goal, and rides past the door', () => {
    const { sim, house, carrier, ids } = aboard(1);
    step(sim, { kind: 'garrison', ids, structure: house });
    expect(col(sim, 'garrisonGoal', ids[0])).toBe(-1);
    step(sim, { kind: 'move', ids: [carrier], x: at(20.5), y: at(8.5) });
    run(sim, 400);
    expect(where(sim, ids)).toEqual([[-1, carrier]]);
  });

  // With a second house in reach, a seat given to the team aboard would send one team on foot over to it.
  it('a group: it takes no seat, so both teams on foot go into the house', () => {
    const { sim, houseType, house, carrier, ids } = aboard(3);
    sim.addStructure(houseType, [12 * W + HOUSE[0]]);
    step(sim, { kind: 'garrison', ids, structure: house, spread: true });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[-1, carrier], [house, -1], [house, -1]]);
  });
});

describe('what stays as it was (GH-3331)', () => {
  it('a team already inside comes out and boards', () => {
    const { sim, house, carrier, ids } = scene();
    step(sim, { kind: 'garrison', ids, structure: house });
    run(sim, 600);
    expect(col(sim, 'garrisonedIn', ids[0]), 'premise: inside').toBe(house);
    step(sim, { kind: 'load', ids, carrier });
    run(sim, 600);
    expect(where(sim, ids)).toEqual([[-1, carrier]]);
  });

  // The writes before this change could leave a house goal beside a carrier goal, or on a team aboard. No column changed, so
  // such a save still loads; restored, it must end aboard and never inside as well.
  const restored = (teamX: number, carrierX: number, aboard: boolean) => {
    const make = () => {
      const s = scene(1, carrierX);
      (internals(s.sim).posX as Int32Array)[s.ids[0]] = at(teamX);
      step(s.sim, { kind: 'load', ids: s.ids, carrier: s.carrier });
      return s;
    };
    const a = make();
    if (aboard) run(a.sim, 200);
    expect(col(a.sim, 'carriedBy', a.ids[0]), 'premise').toBe(aboard ? a.carrier : -1);
    (internals(a.sim).garrisonGoal as Int32Array)[a.ids[0]] = a.house;
    const b = make();
    restoreSim(b.sim, encodeSim(a.sim));
    expect(b.sim.hash()).toBe(a.sim.hash());
    return b;
  };
  const aboardOnly = (s: ReturnType<typeof restored>): void => {
    expect([...where(s.sim, s.ids), col(s.sim, 'garrisonGoal', s.ids[0])]).toEqual([[-1, s.carrier], -1]);
  };

  it('a save with both goals, the carrier beyond the door: the team boards and stays out of the house', () => {
    const s = restored(6.5, 18.5, false);
    run(s.sim, 600);
    aboardOnly(s);
  });

  it('a save with both goals, the carrier beside the door: the team is not inside as well as aboard', () => {
    const s = restored(8.5, 11.5, false);
    run(s.sim, 600);
    aboardOnly(s);
  });

  it('a group-order save with both goals and the old house full: the team is not moved on to another house', () => {
    const make = () => {
      const s = scene(3);
      s.sim.addStructure(s.houseType, [12 * W + HOUSE[0]]);
      return s;
    };
    const a = make();
    step(a.sim, { kind: 'garrison', ids: a.ids.slice(0, 2), structure: a.house });
    run(a.sim, 600);
    expect(a.ids.slice(0, 2).map((i) => col(a.sim, 'garrisonedIn', i)), 'premise: the house is full').toEqual([a.house, a.house]);
    const late = a.ids[2];
    step(a.sim, { kind: 'load', ids: [late], carrier: a.carrier });
    (internals(a.sim).garrisonGoal as Int32Array)[late] = a.house;
    (internals(a.sim).spreadGoal as Uint8Array)[late] = 1;
    const b = make();
    restoreSim(b.sim, encodeSim(a.sim));
    expect(b.sim.hash()).toBe(a.sim.hash());
    run(b.sim, 600);
    expect([...where(b.sim, [late]), col(b.sim, 'garrisonGoal', late)]).toEqual([[-1, b.carrier], -1]);
  });

  it('a save with a house goal on a team aboard: the carrier drives past the door and the team rides on', () => {
    const s = restored(8.5, ON_THE_WAY, true);
    step(s.sim, { kind: 'move', ids: [s.carrier], x: at(20.5), y: at(8.5) });
    run(s.sim, 400);
    aboardOnly(s);
  });
});
