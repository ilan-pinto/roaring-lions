// GH-3405: an order into a building that has just fallen is refused with a reason, and never throws. Three ways in: the
// player's order (the room's way in is `packages/app/src/net/fallen-house-wire.test.ts`), and a `garrison` stance a
// mission gives while it runs (`spawn` and `reinforce` triggers).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { MissionRuntime, type MissionJson } from './mission';

const SQUAD: UnitTypeJson = {
  id: 'fall_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [], abilities: ['garrison'],
};
const HOUSE = { id: 'house', name: 'House', hp_per_tile: 300, garrison_slots: 3, rubble_cover: 2 };

/** A 2x2 house at (20,3) and one at (30,3), with a squad at (5.5,8.5). */
function world() {
  const sim = new Sim({ seed: 9, width: 40, height: 12, capacity: 16 });
  const squad = sim.addUnitType(SQUAD);
  const houseType = sim.addStructureType(HOUSE);
  const tiles = (x: number, y: number): number[] => [y * 40 + x, y * 40 + x + 1, (y + 1) * 40 + x, (y + 1) * 40 + x + 1];
  const near = sim.addStructure(houseType, tiles(20, 3));
  const far = sim.addStructure(houseType, tiles(30, 3));
  const id = sim.spawn(squad, 0, fx.from(5.5), fx.from(8.5));
  const run = (n: number): SimEvent[] => {
    const out: SimEvent[] = [];
    for (let i = 0; i < n; i++) out.push(...sim.tick());
    return out;
  };
  return { sim, squad, near, far, id, run };
}
const refusals = (ev: readonly SimEvent[]) => ev.filter((e) => e.kind === 'garrisonRefused').map((e) => ({ ...e, tick: 0 }));

describe('an order into a fallen building (GH-3405)', () => {
  it('premise: the same order into a standing house takes the squad inside, and refuses nothing', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.near });
    expect(refusals(w.run(600))).toEqual([]);
    expect(w.sim.state.garrisonedIn[w.id]).toBe(w.near);
  });

  it('given after the fall: refused with a reason, and the squad stands where it was', () => {
    const w = world();
    w.sim.debugDestroyStructure(w.near);
    w.run(1);
    const at = [w.sim.state.posX[w.id], w.sim.state.posY[w.id]];
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.near });
    expect(refusals(w.run(200))).toEqual([{ kind: 'garrisonRefused', tick: 0, side: 0, structure: w.near, reason: 'gone' }]);
    expect([w.sim.state.posX[w.id], w.sim.state.posY[w.id]]).toEqual(at);
  });

  it('given before the fall and applied after it, as a late order is: refused', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.near });
    w.sim.debugDestroyStructure(w.near);
    expect(refusals(w.run(1))).toHaveLength(1);
  });

  it('a group order with spread: one refusal for the order, not one a unit', () => {
    const w = world();
    const second = w.sim.spawn(w.squad, 0, fx.from(6.5), fx.from(8.5));
    w.sim.debugDestroyStructure(w.near);
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id, second], structure: w.near, spread: true });
    expect(refusals(w.run(200))).toHaveLength(1);
    expect(w.sim.state.garrisonedIn[w.id]).toBe(-1);
    expect(w.sim.state.garrisonedIn[second]).toBe(-1);
  });

  it('a squad on its way into another house keeps that order', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.far });
    w.run(5);
    w.sim.debugDestroyStructure(w.near);
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.near });
    expect(refusals(w.run(900))).toHaveLength(1);
    expect(w.sim.state.garrisonedIn[w.id]).toBe(w.far);
  });

  it('changes nothing: the world hashes as its twin that was given no order, and the refusal carries its tick', () => {
    const a = world();
    const b = world();
    for (const w of [a, b]) {
      w.sim.queueCommand({ kind: 'attackMove', ids: [w.id], x: fx.from(15), y: fx.from(8) });
      w.run(10);
      w.sim.debugDestroyStructure(w.near);
      w.run(1);
    }
    a.sim.queueCommand({ kind: 'garrison', ids: [a.id], structure: a.near });
    const tick = a.sim.tickCount;
    const got = a.run(1).filter((e) => e.kind === 'garrisonRefused');
    b.run(1);
    expect(got.map((e) => e.tick)).toEqual([tick]);
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  it('nothing that could have gone in: no refusal to report', () => {
    const w = world();
    w.sim.debugDestroyStructure(w.near);
    w.sim.debugKill(w.id);
    w.sim.queueCommand({ kind: 'garrison', ids: [w.id], structure: w.near });
    expect(refusals(w.run(1))).toEqual([]);
  });
});

function missionWorld(kind: 'spawn' | 'reinforce', stanceAt: [number, number], at: [number, number] = [12, 8], count = 1) {
  const sim = new Sim({ seed: 9, width: 40, height: 12, capacity: 16 });
  const squad = sim.addUnitType(SQUAD);
  const houseType = sim.addStructureType(HOUSE);
  const mission: MissionJson = {
    id: 'fall', map: { file: 'none', player_start: [3, 8] },
    ledger: { requires: [], produces: [] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
    starting_force: [{ unit: 'fall_squad', count: 1, at: [3, 8] }],
    structures: [{ type: 'house', at: [20, 3], size: [2, 2] }],
    triggers: [{ id: 'a', on: { kind: 'timer_s', value: 1 }, do: { kind, units: [{ unit: 'fall_squad', count, at, stance: { kind: 'garrison', building: stanceAt } }] }, label: 'a' }],
  };
  const rt = new MissionRuntime(sim, mission, { typeIdOf: () => squad, markers: {}, zones: {} });
  rt.start();
  const events: SimEvent[] = [];
  const step = (n: number): void => {
    for (let i = 0; i < n; i++) {
      const ev = sim.tick();
      events.push(...ev);
      rt.step(ev);
    }
  };
  /** Raise a second building on the fallen one's rubble, as a field work does. */
  const onRubble = (): number => sim.addStructure(houseType, [3 * 40 + 20, 3 * 40 + 21, 4 * 40 + 20, 4 * 40 + 21]);
  return { sim, step, events, onRubble };
}

describe('a mission stance into a fallen building, given while the mission runs (GH-3405)', () => {
  it.each(['spawn', 'reinforce'] as const)('%s: the squad arrives outside and the stance is refused, with no throw', (kind) => {
    const w = missionWorld(kind, [20, 3]);
    const house = w.sim.structureAt(20, 3);
    w.sim.debugDestroyStructure(house);
    expect(() => w.step(200)).not.toThrow();
    const arrived = w.sim.entityCount - 1;
    expect(w.sim.entityCount).toBe(2);
    expect(w.sim.state.garrisonedIn[arrived]).toBe(-1);
    expect([w.sim.state.posX[arrived], w.sim.state.posY[arrived]]).toEqual([fx.from(12), fx.from(8)]);
    expect(refusals(w.events)).toEqual([{ kind: 'garrisonRefused', tick: 0, side: kind === 'spawn' ? 1 : 0, structure: house, reason: 'gone' }]);
  });

  it.each(['taken down again', 'left standing'] as const)('a work raised on the rubble and %s: still the fallen house the stance names', (after) => {
    const w = missionWorld('spawn', [20, 3]);
    const house = w.sim.structureAt(20, 3);
    w.sim.debugDestroyStructure(house);
    const work = w.onRubble();
    if (after === 'taken down again') w.sim.removeStructure(work);
    expect(() => w.step(200)).not.toThrow();
    const arrived = w.sim.entityCount - 1;
    expect(w.sim.state.garrisonedIn[arrived]).toBe(-1);
    expect(refusals(w.events)).toEqual([{ kind: 'garrisonRefused', tick: 0, side: 1, structure: house, reason: 'gone' }]);
  });

  it.each([['on the work itself', [20, 3], 1], ['at the door, the second body on the work', [19, 3], 2]] as const)(
    'refused squads that arrive %s are put on open ground, and can move off',
    (_name, at, count) => {
      const w = missionWorld('spawn', [20, 3], [at[0], at[1]], count);
      w.sim.debugDestroyStructure(w.sim.structureAt(20, 3));
      w.onRubble();
      w.step(40);
      const squads = Array.from({ length: count }, (_, k) => w.sim.entityCount - 1 - k);
      const tile = (i: number): number => (w.sim.state.posY[i] >> 16) * 40 + (w.sim.state.posX[i] >> 16);
      expect(squads.map((i) => w.sim.blocked[tile(i)])).toEqual(squads.map(() => 0));
      w.sim.queueCommand({ kind: 'move', ids: squads, x: fx.from(10.5), y: fx.from(8.5) });
      w.step(600);
      for (const i of squads) expect(Math.abs(fx.toNumber(w.sim.state.posX[i]) - 10.5)).toBeLessThan(2.5);
    },
  );

  it('a stance that names a tile with no building, standing or fallen, is still an authoring error', () => {
    const w = missionWorld('spawn', [8, 3]);
    expect(() => w.step(40)).toThrow(/no building at \(8,3\)/);
  });
});
