import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { FormationJson } from './formation-template';
import { attackHoldingAir } from './golden-worlds.test-helper';
import { Sim, type UnitTypeJson } from './sim';
import { encodeSim, restoreSim } from './snapshot';
import { SORTIE_CAMP, SORTIE_HULK, SORTIE_JET, SORTIE_ROTOR, SORTIE_WORLD_TICKS, campTiles, runSortieWorld, sortieWorld } from './sortie-world.test-helper';

/**
 * GH-3261: an aircraft with a `sortie` block goes home when its bombs are gone or its orders run out, comes down, and is armed again on the
 * ground. Every number is a literal: the jet of the design (5.5 tiles a second, a turning circle of 3.5 tiles), 6 tiles straight on, 10 s down.
 */
const [AIRBORNE, LANDING, LANDED, LIFTING] = [0, 1, 2, 3];
const [NONE, EGRESS, REARM, ORDERED] = [0, 5, 6, 7];
const STEP = 0.275;
const REARM_TICKS = 200;
const DEG = 65536 / 360;

const at = (sim: Sim, id: number): [number, number] => [fx.toNumber(sim.state.posX[id]), fx.toNumber(sim.state.posY[id])];
const state = (sim: Sim, id: number): number => sim.state.airState[id];
const want = (sim: Sim, id: number): number => sim.state.airWant[id];
const bombs = (sim: Sim, id: number): number => sim.state.storesLeft[id * 2];
const goal = (sim: Sim, id: number): [number, number] => {
  const inner = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
  return [fx.toNumber(inner.goalX[id]), fx.toNumber(inner.goalY[id])];
};
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const send = (sim: Sim, id: number, x: number, y: number, append = false): void => sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(x), y: fx.from(y), append });

interface Field { sim: Sim; id: number; camp: number }
/** One aircraft, in the air, in a field with a camp of its own (its home) or none. */
function field(o: { type?: UnitTypeJson; x?: number; y?: number; deg?: number; size?: number; camp?: readonly [number, number]; seed?: number } = {}): Field {
  const size = o.size ?? 48;
  const sim = new Sim({ seed: o.seed ?? 7, width: size, height: size, capacity: 16 });
  const t = sim.addUnitType(o.type ?? SORTIE_JET);
  const camp = o.camp === undefined ? -1 : sim.addStructure(sim.addStructureType(SORTIE_CAMP), campTiles(o.camp[0], o.camp[1], size));
  const id = sim.spawn(t, 0, fx.from(o.x ?? 24.5), fx.from(o.y ?? 24.5), Math.round((o.deg ?? 0) * DEG) & 0xffff);
  if (camp >= 0) sim.setSortieHome(id, camp);
  return { sim, id, camp };
}
const until = (sim: Sim, limit: number, done: () => boolean, each?: () => void): number => {
  for (let t = 0; t < limit; t++) {
    if (done()) return t;
    sim.tick();
    each?.();
  }
  return -1;
};
const dry = (sim: Sim, id: number): void => void (sim.state.storesLeft[id * 2] = 0);

describe('a sortie: out, one pass, home, down, armed again (GH-3261)', () => {
  it('flies straight on when its last bomb is gone, comes round to its camp, lands beside it and waits there with its bombs back', () => {
    const { sim, id, camp } = field({ x: 10.5, y: 24.5, camp: [4, 23] });
    const hulk = sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(30.5), fx.from(24.5));
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(44.5), y: fx.from(24.5) });
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(30.5), y: fx.from(24.5) });
    expect(until(sim, 400, () => bombs(sim, id) === 0)).toBeGreaterThan(0);
    const from = at(sim, id);
    const heading = sim.state.facing[id];
    // Straight on, never a turn, for its 6 tiles, though its orders said 44 and its home is behind it.
    let straight = 0;
    until(sim, 100, () => sim.state.facing[id] !== heading, () => (straight = far(from, at(sim, id))));
    expect(want(sim, id)).toBe(REARM);
    expect(straight).toBeGreaterThan(5.7);
    expect(straight).toBeLessThan(6.6);
    let last = at(sim, id);
    let longest = 0;
    let stood = 0;
    expect(until(sim, 600, () => state(sim, id) === LANDED, () => {
      const now = at(sim, id);
      longest = Math.max(longest, far(last, now));
      if (state(sim, id) === AIRBORNE && far(last, now) === 0) stood++;
      last = now;
    })).toBeGreaterThan(0);
    expect(longest).toBeLessThan(STEP + 0.003); // no jump onto the pad
    expect(stood).toBe(0);
    expect(far(at(sim, id), [6, 25])).toBeLessThan(5);
    const down = at(sim, id);
    for (let t = 0; t < REARM_TICKS - 1; t++) sim.tick();
    expect(bombs(sim, id)).toBe(0);
    sim.tick();
    expect(bombs(sim, id)).toBe(2);
    for (let t = 0; t < 400; t++) sim.tick();
    expect([state(sim, id), want(sim, id), ...at(sim, id)]).toEqual([LANDED, NONE, ...down]);
    expect(sim.state.alive[hulk]).toBe(1);
    expect(sim.structures.alive[camp]).toBe(1);
    // An order lifts it.
    send(sim, id, 40.5, 8.5);
    expect(until(sim, 60, () => state(sim, id) === AIRBORNE)).toBeGreaterThan(0);
    expect(until(sim, 400, () => far(at(sim, id), [40.5, 8.5]) < 4)).toBeGreaterThan(0);
  });

  it('is recalled by a halt, and by the end of its orders, with its bombs on', () => {
    for (const halt of [true, false]) {
      const { sim, id } = field({ camp: [4, 23] });
      send(sim, id, 40.5, 24.5);
      if (halt) {
        for (let t = 0; t < 20; t++) sim.tick();
        sim.queueCommand({ kind: 'halt', ids: [id] });
        sim.tick();
        expect(want(sim, id), 'at once').toBe(EGRESS);
      }
      let stood = 0;
      let last = at(sim, id);
      expect(until(sim, 700, () => state(sim, id) === LANDED, () => {
        const now = at(sim, id);
        if (state(sim, id) === AIRBORNE && far(last, now) === 0) stood++;
        last = now;
      })).toBeGreaterThan(0);
      expect(stood, 'stood in the air').toBe(0);
      expect(far(at(sim, id), [6, 25])).toBeLessThan(5);
      expect(want(sim, id)).toBe(REARM);
    }
  });

  it('ignores orders on its way home with its bombs gone, however many; with bombs left it takes them', () => {
    const run = (clicks: boolean, empty: boolean): number => {
      const { sim, id } = field({ camp: [4, 23] });
      send(sim, id, 40.5, 24.5);
      sim.tick();
      if (empty) dry(sim, id);
      else sim.queueCommand({ kind: 'halt', ids: [id] });
      return until(sim, 700, () => state(sim, id) === LANDED, () => {
        if (!clicks || state(sim, id) !== AIRBORNE || sim.tickCount % 5 !== 0) return;
        const k = Math.floor(sim.tickCount / 5) % 4;
        if (k === 0) send(sim, id, 40.5, 40.5);
        else if (k === 1) sim.queueCommand({ kind: 'halt', ids: [id] });
        else if (k === 2) sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'ambush' });
        else if (empty) sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: [[fx.from(9), fx.from(9)], [fx.from(40), fx.from(9)]] });
      });
    };
    const quiet = run(false, true);
    expect(quiet).toBeGreaterThan(0);
    expect(run(true, true)).toBe(quiet);
    expect(run(false, false)).toBeGreaterThan(0);
    expect(run(true, false)).toBe(-1);
    // Halts alone do not hold it up either.
    const { sim, id } = field({ camp: [4, 23] });
    sim.queueCommand({ kind: 'halt', ids: [id] });
    expect(until(sim, 700, () => state(sim, id) === LANDED, () => sim.queueCommand({ kind: 'halt', ids: [id] }))).toBeGreaterThan(0);
  });

  it('patrols until its bombs are gone, and a patrol ordered on the ground starts when they are back', () => {
    const { sim, id } = field({ camp: [4, 23] });
    const beat: [number, number][] = [[fx.from(12.5), fx.from(12.5)], [fx.from(38.5), fx.from(12.5)]];
    sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: beat });
    for (let t = 0; t < 600; t++) {
      sim.tick();
      expect(want(sim, id)).toBe(NONE);
    }
    dry(sim, id);
    expect(until(sim, 700, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: beat });
    expect(until(sim, 260, () => state(sim, id) === AIRBORNE)).toBeGreaterThan(REARM_TICKS - 5);
    expect(bombs(sim, id)).toBe(2);
    // Its beat from the first post, not from wherever two hundred ticks of waiting would have moved it on to.
    expect(until(sim, 200, () => far(at(sim, id), [12.5, 12.5]) < 4)).toBeGreaterThan(0);
  });

  it('recalled with its bombs on, it takes an attack order and a patrol, and is not on its way home any more', () => {
    for (const kind of ['attack', 'patrol'] as const) {
      const { sim, id } = field({ camp: [4, 23] });
      const foe = sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(36.5), fx.from(30.5));
      sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(36.5), y: fx.from(30.5) });
      sim.queueCommand({ kind: 'halt', ids: [id] });
      sim.tick();
      expect(want(sim, id)).toBe(EGRESS);
      if (kind === 'attack') sim.queueCommand({ kind: 'attack', ids: [id], target: foe });
      else sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: [[fx.from(36.5), fx.from(30.5)], [fx.from(36.5), fx.from(12.5)]] });
      sim.tick();
      expect(want(sim, id), kind).toBe(NONE);
      expect(until(sim, 500, () => bombs(sim, id) === 0), kind).toBeGreaterThan(0);
    }
  });

  it('a helicopter that hovers to bomb the target it was given is not out of orders: it stays until its bombs are gone', () => {
    const { sim, id } = field({ type: SORTIE_ROTOR, camp: [4, 23] });
    const foe = sim.spawn(sim.addUnitType({ ...SORTIE_HULK, id: 'so_big', hull: { ...SORTIE_HULK.hull, hp: 30000 } }), 1, fx.from(36.5), fx.from(24.5));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(36.5), y: fx.from(24.5) });
    sim.queueCommand({ kind: 'attack', ids: [id], target: foe });
    let hovered = 0;
    expect(until(sim, 900, () => want(sim, id) !== NONE, () => {
      if (sim.state.moving[id] === 0 && bombs(sim, id) > 0) hovered++;
    })).toBeGreaterThan(0);
    expect(bombs(sim, id)).toBe(0);
    expect(hovered).toBeGreaterThan(0);
    expect(sim.state.focusTarget[id]).toBe(-1);
    // Its weapon shot away over the same target, it has nothing to hover for.
    const b = field({ type: SORTIE_ROTOR, camp: [4, 23] });
    const far1 = b.sim.spawn(b.sim.addUnitType(SORTIE_HULK), 1, fx.from(36.5), fx.from(24.5));
    b.sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(36.5), y: fx.from(24.5) });
    b.sim.queueCommand({ kind: 'attack', ids: [b.id], target: far1 });
    for (let t = 0; t < 20; t++) b.sim.tick();
    expect(want(b.sim, b.id)).toBe(NONE);
    b.sim.state.firepowerKilled[b.id] = 1;
    b.sim.tick();
    expect([want(b.sim, b.id), bombs(b.sim, b.id)]).toEqual([EGRESS, 2]);
  });

  it('a helicopter whose load for that target is gone does not hover over it with the other one', () => {
    const bomb = (SORTIE_ROTOR.weapons ?? [])[0];
    const { sim, id } = field({ type: { ...SORTIE_ROTOR, weapons: [bomb, { ...bomb, id: 'so_aa', can_target: ['air'] }] }, camp: [4, 23] });
    const foe = sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(28.5), fx.from(24.5));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(28.5), y: fx.from(24.5) });
    sim.queueCommand({ kind: 'attack', ids: [id], target: foe });
    sim.tick();
    expect(want(sim, id)).toBe(NONE);
    dry(sim, id);
    sim.tick();
    sim.tick();
    expect([want(sim, id), sim.state.storesLeft[id * 2 + 1]]).toEqual([EGRESS, 2]);
  });

  it('a sweeping helicopter that came to a held house stays for that too', () => {
    const slow = { ...(SORTIE_ROTOR.weapons ?? [])[0], rof_per_min: 12, can_target: ['ground', 'structure'] };
    const { sim, id } = field({ type: { ...SORTIE_ROTOR, weapons: [slow] }, x: 20.5, y: 24.5, camp: [4, 23] });
    sim.addStructure(sim.addStructureType({ id: 'so_house', name: 'House', hp_per_tile: 90000, garrison_slots: 4 }), campTiles(32, 24, 48));
    const man = sim.addUnitType({ id: 'so_man', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 2, signature: 1 }, weapons: [], abilities: ['garrison'] });
    sim.queueCommand({ kind: 'garrison', ids: [sim.spawn(man, 1, fx.from(33), fx.from(26.5))], structure: 1 });
    send(sim, id, 8.5, 24.5);
    for (let t = 0; t < 60; t++) sim.tick();
    expect(sim.state.garrisonedIn[1]).toBe(1);
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(33), y: fx.from(25) });
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(25.2), y: fx.from(24.5), sweep: true });
    let atHouse = 0;
    until(sim, 900, () => want(sim, id) !== NONE, () => {
      if (sim.state.curStructure[id] >= 0 && sim.state.moving[id] === 0) atHouse++;
    });
    expect(atHouse).toBeGreaterThan(20);
    expect(bombs(sim, id)).toBe(0);
  });

  it('a sweep that has found a target: a helicopter stands and bombs it, a jet never stands', () => {
    for (const type of [SORTIE_ROTOR, SORTIE_JET]) {
      const slow = { ...(type.weapons ?? [])[0], rof_per_min: 12 };
      const { sim, id } = field({ type: { ...type, weapons: [slow] }, x: 20.5, y: 24.5, camp: [4, 23] });
      sim.spawn(sim.addUnitType({ ...SORTIE_HULK, id: 'so_big', hull: { ...SORTIE_HULK.hull, hp: 30000 } }), 1, fx.from(32.5), fx.from(24.5));
      sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(32.5), y: fx.from(24.5) });
      sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(25), y: fx.from(24.5), sweep: true }); // 7.5 tiles short: in range, and past the 7 it would halt at on its way
      let stood = 0;
      let last = at(sim, id);
      expect(until(sim, 900, () => want(sim, id) !== NONE, () => {
        if (far(last, at(sim, id)) === 0) stood++;
        last = at(sim, id);
      })).toBeGreaterThan(0);
      if (type === SORTIE_JET) expect(stood).toBe(0);
      else expect([stood > 20, bombs(sim, id)]).toEqual([true, 0]);
    }
  });

  it('one that does not hear an order takes no place in it: the others go where they would without it', () => {
    const goals = (withJet: boolean): number[][] => {
      const { sim, id } = field({ camp: [4, 23] });
      const tank = sim.addUnitType({ ...SORTIE_HULK, id: 'so_tank' });
      const others = [0, 1, 2].map((k) => sim.spawn(tank, 0, fx.from(10.5), fx.from(10.5 + 3 * k)));
      dry(sim, id);
      sim.tick();
      sim.queueCommand({ kind: 'move', ids: withJet ? [id, ...others] : others, x: fx.from(30.5), y: fx.from(30.5) });
      sim.tick();
      return others.map((o) => goal(sim, o));
    };
    expect(goals(true)).toEqual(goals(false));
  });

  it('with two loads aboard it stays out until both are gone', () => {
    const second = { ...(SORTIE_JET.weapons ?? [])[0], id: 'so_second', magazine: 1 };
    const { sim, id } = field({ type: { ...SORTIE_JET, weapons: [...(SORTIE_JET.weapons ?? []), second] }, camp: [4, 23] });
    send(sim, id, 40.5, 24.5);
    dry(sim, id);
    for (let t = 0; t < 5; t++) sim.tick();
    expect(want(sim, id)).toBe(NONE);
    sim.state.storesLeft[id * 2 + 1] = 0;
    sim.tick();
    expect(want(sim, id)).toBe(EGRESS);
    until(sim, 900, () => state(sim, id) === LANDED);
    for (let t = 0; t < REARM_TICKS; t++) sim.tick();
    expect([sim.state.storesLeft[id * 2], sim.state.storesLeft[id * 2 + 1]]).toEqual([2, 1]);
  });

  it('empty, it flies no more of its orders: not its queue, not its beat, not the fight on its way', () => {
    const gun = { id: 'so_gun', type: 'autocannon', range_tiles: 8, accuracy: 0.6, penetration: 20, damage: 1, rof_per_min: 120 };
    const type = { ...SORTIE_ROTOR, weapons: [...(SORTIE_ROTOR.weapons ?? []), gun] };
    for (const what of ['queue', 'beat', 'fight', 'target'] as const) {
      const { sim, id } = field({ type, camp: [4, 23] });
      const foe = sim.spawn(sim.addUnitType({ ...SORTIE_HULK, id: 'so_big', hull: { ...SORTIE_HULK.hull, hp: 30000 } }), 1, fx.from(26.5), fx.from(27.5));
      sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(26.5), y: fx.from(27.5) });
      if (what === 'queue') {
        send(sim, id, 40.5, 24.5);
        send(sim, id, 40.5, 40.5, true);
      } else if (what === 'beat') sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'patrol', waypoints: [[fx.from(40.5), fx.from(24.5)], [fx.from(40.5), fx.from(40.5)]] });
      else if (what === 'fight') sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(40.5), y: fx.from(24.5) });
      else sim.queueCommand({ kind: 'attack', ids: [id], target: foe });
      sim.tick();
      dry(sim, id);
      let stood = 0;
      let last = at(sim, id);
      const t = until(sim, 400, () => state(sim, id) === LANDED, () => {
        if (state(sim, id) === AIRBORNE && far(last, at(sim, id)) === 0) stood++;
        last = at(sim, id);
      });
      expect(t, `${what}: down`).toBeGreaterThan(0);
      expect(stood, `${what}: stood in the air`).toBe(0);
      expect(far(at(sim, id), [6, 25]), `${what}: by its camp`).toBeLessThan(5);
      for (let n = 0; n < 2 * REARM_TICKS; n++) sim.tick();
      expect([state(sim, id), want(sim, id), sim.state.moving[id]], `${what}: and stays`).toEqual([LANDED, NONE, 0]);
    }
  });

  it('near the edge of the map it still flies straight on, only less far', () => {
    for (const [x, y, deg] of [[42.5, 24.5, 30], [24.5, 44.5, 60], [44.5, 4.5, 330], [4.5, 5.5, 215]]) {
      const { sim, id } = field({ x, y, deg, camp: [22, 23] });
      const nose = sim.state.facing[id];
      dry(sim, id);
      sim.tick();
      expect(want(sim, id)).toBe(EGRESS);
      const [gx, gy] = goal(sim, id);
      const off = Math.abs((((Math.atan2(gy - y, gx - x) * 65536) / (2 * Math.PI) - nose) % 65536 + 98304) % 65536 - 32768);
      expect(off, `${x},${y}: the point is dead ahead`).toBeLessThan(DEG);
      expect(far([gx, gy], [x, y])).toBeLessThan(6);
      expect(far([gx, gy], [x, y])).toBeGreaterThan(2);
    }
  });

  it('put down in the half tile outside the edge it is held to, it still sets out', () => {
    for (const [x, y, deg] of [[0.25, 24.5, 90], [24.5, 0.25, 0], [0.25, 0.25, 180], [47.9, 47.9, 45]]) {
      const { sim, id } = field({ x, y, deg, camp: [22, 23] });
      expect(until(sim, 900, () => state(sim, id) === LANDED), `${x},${y}`).toBeGreaterThan(0);
      expect(far(at(sim, id), [23, 24]), `${x},${y}`).toBeLessThan(5);
    }
  });

  it('waits for the bell before it does anything', () => {
    const { sim, id } = field({ camp: [4, 23] });
    sim.beginSetup({ untilTick: 40, region: new Int8Array(48 * 48) });
    for (let t = 0; t < 30; t++) sim.tick();
    expect(want(sim, id)).toBe(NONE);
    for (let t = 0; t < 20; t++) sim.tick();
    expect(want(sim, id)).toBe(EGRESS);
  });

  it('holds a move given while it is armed, with its queue, and flies it when it is done', () => {
    const { sim, id } = field({ camp: [4, 23] });
    dry(sim, id);
    until(sim, 700, () => state(sim, id) === LANDED);
    const pad = at(sim, id);
    for (let t = 0; t < 50; t++) sim.tick();
    send(sim, id, 40.5, 40.5);
    sim.tick();
    expect([state(sim, id), want(sim, id), sim.state.moving[id]]).toEqual([LANDED, ORDERED, 0]);
    // A sweeping attack-move holds the same, and hunts nobody from the ground.
    sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(40.5), y: fx.from(8.5), sweep: true });
    const foe = sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(20.5), fx.from(40.5));
    sim.tick();
    const memory = sim as unknown as { lastSeenValid: Uint8Array; lastSeenX: Int32Array; lastSeenY: Int32Array };
    memory.lastSeenValid[foe] = 1; // its side remembers one there
    memory.lastSeenX[foe] = fx.from(20.5);
    memory.lastSeenY[foe] = fx.from(40.5);
    const t0 = until(sim, 300, () => state(sim, id) === LIFTING);
    expect(t0).toBe(REARM_TICKS - 52);
    expect(at(sim, id)).toEqual(pad);
    expect(bombs(sim, id)).toBe(2);
    expect(goal(sim, id)).toEqual([40.5, 8.5]);
    expect(sim.state.alive[foe]).toBe(1);
  });

  it('an order added to the one it is holding is flown after it, not instead', () => {
    const { sim, id } = field({ camp: [4, 23] });
    dry(sim, id);
    until(sim, 700, () => state(sim, id) === LANDED);
    send(sim, id, 40.5, 40.5);
    for (let t = 0; t < 5; t++) sim.tick();
    send(sim, id, 40.5, 8.5, true);
    let near = 99;
    until(sim, 900, () => far(at(sim, id), [40.5, 8.5]) < 4, () => (near = Math.min(near, far(at(sim, id), [40.5, 40.5]))));
    expect(near).toBeLessThan(4);
    expect(far(at(sim, id), [40.5, 8.5])).toBeLessThan(4);
  });

  it('a halt, or a stance to hold, calls off the order it is holding: it is armed, and stays', () => {
    for (const kind of ['halt', 'hold'] as const) {
      const { sim, id } = field({ camp: [4, 23] });
      dry(sim, id);
      until(sim, 700, () => state(sim, id) === LANDED);
      send(sim, id, 40.5, 40.5);
      for (let t = 0; t < 5; t++) sim.tick();
      expect(want(sim, id)).toBe(ORDERED);
      sim.queueCommand(kind === 'halt' ? { kind: 'halt', ids: [id] } : { kind: 'setStance', ids: [id], stance: 'hold' });
      for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
      expect([state(sim, id), want(sim, id), bombs(sim, id)], kind).toEqual([LANDED, NONE, 2]);
    }
  });

  it('an attack order it is holding goes with its target, or with the next order', () => {
    for (const type of [SORTIE_JET, SORTIE_ROTOR]) {
      for (const how of ['dies', 'gives up', 'smoke', 'append', 'guns'] as const) {
        const what = `${type.id} ${how}`;
        const { sim, id } = field({ type, camp: [4, 23] });
        sim.enableSurrender();
        sim.queueCommand({ kind: 'halt', ids: [id] });
        until(sim, 900, () => state(sim, id) === LANDED);
        const man = sim.addUnitType({ id: 'so_man', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 2, signature: 1 }, weapons: [] });
        const foe = sim.spawn(man, 1, fx.from(40.5), fx.from(8.5));
        sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(40.5), y: fx.from(8.5) });
        sim.queueCommand({ kind: 'attack', ids: [id], target: foe });
        for (let t = 0; t < 5; t++) sim.tick();
        expect(want(sim, id), what).toBe(ORDERED);
        if (how === 'dies') sim.debugKill(foe);
        else if (how === 'gives up') {
          sim.spawn(man, 0, fx.from(41.5), fx.from(8.5)); // who takes him
          const inner = sim as unknown as { routed: Uint8Array; trySurrender(i: number): void };
          inner.routed[foe] = 1;
          inner.trySurrender(foe);
          expect(sim.state.prisoner[foe], what).toBe(1);
        }
        else if (how === 'smoke') sim.queueCommand({ kind: 'smoke', ids: [id], x: fx.from(20.5), y: fx.from(20.5) });
        else if (how === 'append') send(sim, id, 12.5, 40.5, true);
        else sim.state.firepowerKilled[id] = 1;
        let near = 99;
        until(sim, 900, () => how === 'append' && far(at(sim, id), [12.5, 40.5]) < 4, () => (near = Math.min(near, far(at(sim, id), [40.5, 8.5]))));
        if (how === 'append') expect(far(at(sim, id), [12.5, 40.5]), what).toBeLessThan(4);
        else expect([state(sim, id), want(sim, id)], what).toEqual([LANDED, NONE]);
        expect(near, what).toBeGreaterThan(20);
      }
    }
  });

  it('a helicopter flies the same sortie, and sets down on its pad', () => {
    const { sim, id } = field({ type: SORTIE_ROTOR, camp: [4, 23] });
    dry(sim, id);
    let longest = 0;
    let last = at(sim, id);
    expect(until(sim, 900, () => state(sim, id) === LANDED, () => {
      longest = Math.max(longest, far(last, at(sim, id)));
      last = at(sim, id);
    })).toBeGreaterThan(0);
    expect(longest).toBeLessThan(0.16);
    expect(far(at(sim, id), [6, 25])).toBeLessThan(5);
    for (let t = 0; t < REARM_TICKS; t++) sim.tick();
    expect(bombs(sim, id)).toBe(2);
  });

  it('a gun that never runs dry does not keep it out when its bombs are gone', () => {
    const gun = { id: 'so_gun', type: 'autocannon', range_tiles: 8, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 };
    const { sim, id } = field({ type: { ...SORTIE_JET, weapons: [...(SORTIE_JET.weapons ?? []), gun] }, camp: [4, 23] });
    send(sim, id, 40.5, 24.5);
    for (let t = 0; t < 5; t++) sim.tick();
    expect(want(sim, id)).toBe(NONE);
    dry(sim, id);
    sim.tick();
    expect(want(sim, id)).toBe(EGRESS);
  });
});

describe('it always comes down (GH-3261)', () => {
  it('from any place and heading, to a home anywhere, on maps of 48 to 96, and never jumps, stands or circles', () => {
    let r = 0x3261;
    const next = (n: number): number => {
      r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff;
      return (r >> 8) % n;
    };
    for (let k = 0; k < 400; k++) {
      const size = [48, 64, 96][next(3)];
      const edge = (): number => (next(3) === 0 ? [0.5, size - 0.5][next(2)] : 0.5 + next(size - 1) + next(100) / 100);
      const home = (): number => (next(3) === 0 ? [0, size - 2][next(2)] : next(size - 2));
      const speed = 2 + next(5);
      const turn = 60 + next(90);
      const type = { ...SORTIE_JET, mobility: { ...SORTIE_JET.mobility, speed_tiles_s: speed, turn_rate_deg_s: turn }, sortie: { rearm_s: 1, egress_tiles: next(13) } };
      const [x, y, deg, hx, hy] = [Math.min(edge(), size - 0.5), Math.min(edge(), size - 0.5), next(360), home(), home()];
      const { sim, id } = field({ type, x, y, deg, size, camp: [hx, hy] });
      dry(sim, id);
      const what = `${k}: ${size} at ${x},${y} nose ${deg} home ${hx},${hy} speed ${speed} turn ${turn} egress ${type.sortie.egress_tiles}`;
      let last = at(sim, id);
      let was = sim.state.facing[id];
      let longest = 0;
      let stood = 0;
      let held = 0;
      // The way there and back at its speed, coming round twice for a straight run in, and the glide.
      const limit = Math.ceil(((size * 1.5 + 40) / speed + 1080 / turn) * 20) + 80;
      let glide: { nose: number; way: number; v: number } | null = null;
      const t = until(sim, limit, () => state(sim, id) === LANDED, () => {
        const now = at(sim, id);
        const d = far(last, now);
        longest = Math.max(longest, d);
        if (state(sim, id) === LANDING) {
          const nose = sim.state.facing[id];
          if (glide === null) {
            const [gx, gy] = goal(sim, id);
            const way = Math.atan2(gy - now[1], gx - now[0]) / (2 * Math.PI);
            expect(Math.abs((((nose / 65536 - way) % 1) + 1.5) % 1 - 0.5) * 360, `${what}: nose off its pad`).toBeLessThan(0.7);
            expect(Math.abs((((nose - was) & 0xffff) ^ 0x8000) - 0x8000) * (360 / 65536), `${what}: swung round as it started down`).toBeLessThan(turn / 20 + 0.02);
          }
          if (glide === null) glide = { nose, way: far(now, goal(sim, id)) + d, v: d };
          expect(nose, `${what}: turned as it came down`).toBe(glide.nose);
          expect(d, `${what}: sped up as it came down`).toBeLessThan(glide.v + 0.0005);
          glide.v = d;
        }
        // At the very edge, nose to the wall, the edge holds it until the nose is round (GH-3260); nowhere else.
        if (d === 0 && state(sim, id) === AIRBORNE) {
          if (now.some((v) => v <= 0.501 || v >= size - 0.501)) held++;
          else stood++;
        }
        last = now;
        was = sim.state.facing[id];
      });
      expect(t, `${what}: never came down in ${limit} ticks`).toBeGreaterThan(0);
      const steps = ((glide as { way: number } | null)?.way ?? 0) / (speed / 20);
      expect(steps, `${what}: started down too near`).toBeGreaterThan(17.4);
      expect(steps, `${what}: started down too far out`).toBeLessThan(20.6);
      expect(longest, `${what}: jumped`).toBeLessThan(speed / 20 + 0.003);
      expect(stood, `${what}: stood in the air`).toBe(0);
      expect(held, `${what}: held at the edge`).toBeLessThan((0.13 * 360 * 20) / turn + 1);
      expect(far(at(sim, id), [hx + 1, hy + 1]), `${what}: far from home`).toBeLessThan(6);
    }
  }, 30_000);

  it('two that come home together take a pad each, and so does one whose pad was taken while it flew', () => {
    const { sim, id, camp } = field({ x: 30.5, y: 20.5, camp: [4, 23] });
    const other = sim.spawn(0, 0, fx.from(30.5), fx.from(28.5), 0);
    sim.setSortieHome(other, camp);
    const enemy = sim.spawn(0, 1, fx.from(40.5), fx.from(40.5), 0);
    dry(sim, id);
    dry(sim, other);
    until(sim, 400, () => want(sim, id) === REARM && want(sim, other) === REARM);
    const [p, q] = [goal(sim, id), goal(sim, other)];
    expect(Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])), 'a pad each before either is down').toBeGreaterThan(2);
    // An enemy's aircraft comes down on the very pad it is flying to.
    [sim.state.posX[enemy], sim.state.posY[enemy]] = goal(sim, id).map((v) => fx.from(v));
    sim.state.airState[enemy] = LANDED;
    sim.state.airTimer[enemy] = 0;
    sim.state.airWant[enemy] = NONE; // it was on its own way home: it has landed, and stays
    sim.state.moving[enemy] = 0;
    const taken = at(sim, enemy);
    expect(until(sim, 700, () => state(sim, id) === LANDED && state(sim, other) === LANDED)).toBeGreaterThan(0);
    const [a, b] = [at(sim, id), at(sim, other)];
    const apart = (p: number[], q: number[]): number => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
    expect(at(sim, enemy), 'the control: it stayed').toEqual(taken);
    expect(apart(a, b)).toBeGreaterThan(2);
    expect(apart(a, taken)).toBeGreaterThan(2);
    expect(apart(b, taken)).toBeGreaterThan(2);
  });

  it('holds its pad while it still glides in, and gives it up when it stands on it with an order to go elsewhere', () => {
    const { sim, id, camp } = field({ x: 24.5, y: 24.5, deg: 180, camp: [4, 23] });
    const other = sim.spawn(0, 0, fx.from(24.5), fx.from(20.5), 0x8000);
    sim.setSortieHome(other, camp);
    dry(sim, id);
    until(sim, 400, () => state(sim, id) === LANDING);
    const pad = goal(sim, id);
    expect(far(at(sim, id), pad)).toBeGreaterThan(0.5); // half a tile is as near as a carrier has to be
    const asked = sim as unknown as { lzGroundHeld(x: number, y: number, self: number): boolean; lzTaken(x: number, y: number, self: number): boolean };
    expect(asked.lzGroundHeld(Math.floor(pad[0]), Math.floor(pad[1]), other)).toBe(true);
    until(sim, 100, () => state(sim, id) === LANDED);
    send(sim, id, 40.5, 40.5);
    sim.tick();
    expect(asked.lzTaken(Math.floor(pad[0]), Math.floor(pad[1]), other)).toBe(true);
    expect(asked.lzTaken(40, 40, other)).toBe(false);
  });

  it('a helicopter whose pad was taken comes down on the next one, its nose coming round to the way it goes', () => {
    const { sim, id } = field({ type: SORTIE_ROTOR, x: 30.5, y: 24.5, deg: 180, camp: [4, 23] });
    const other = sim.spawn(0, 0, fx.from(44.5), fx.from(44.5), 0);
    dry(sim, id);
    until(sim, 60, () => want(sim, id) === REARM);
    [sim.state.posX[other], sim.state.posY[other]] = goal(sim, id).map((v) => fx.from(v));
    sim.state.airState[other] = LANDED;
    sim.state.airTimer[other] = 0;
    until(sim, 600, () => state(sim, id) === LANDING);
    const [from, pad, nose] = [at(sim, id), goal(sim, id), sim.state.facing[id]];
    expect(far(from, pad)).toBeGreaterThan(2);
    const off = (deg: number): number => Math.abs((((deg - (Math.atan2(pad[1] - from[1], pad[0] - from[0]) * 180) / Math.PI) % 360) + 540) % 360 - 180);
    expect(off((nose * 360) / 65536), 'the control: its nose is not on it yet').toBeGreaterThan(20);
    expect(until(sim, 200, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    expect(off((sim.state.facing[id] * 360) / 65536)).toBeLessThan(3);
    expect(at(sim, id)).toEqual(pad);
  });

  it('a helicopter with a long way to the next pad comes down no faster than it flies', () => {
    const { sim, id } = field({ type: SORTIE_ROTOR, x: 30.5, y: 24.5, deg: 180, camp: [4, 23] });
    dry(sim, id);
    until(sim, 60, () => want(sim, id) === REARM);
    // The ground round its home is built over while it flies: the nearest pad is 8 tiles back.
    for (let y = 0; y < 48; y++) for (let x = 0; x < 11; x++) sim.setBlocked(x, y, true);
    until(sim, 600, () => state(sim, id) === LANDING);
    expect(far(at(sim, id), goal(sim, id))).toBeGreaterThan(7);
    let last = at(sim, id);
    let fastest = 0;
    expect(until(sim, 400, () => state(sim, id) === LANDED, () => {
      fastest = Math.max(fastest, far(last, at(sim, id)));
      last = at(sim, id);
    })).toBeGreaterThan(0);
    expect(fastest).toBeLessThan(3 / 20 + 0.003);
    expect(at(sim, id)).toEqual(goal(sim, id));
  });

  it('with no pad near its home it comes down on a clear one near itself', () => {
    const { sim, id } = field({ type: { ...SORTIE_JET, sortie: { rearm_s: 10, egress_tiles: 0 } }, x: 36.5, y: 24.5, camp: [4, 23] });
    for (let y = 0; y < 48; y++) for (let x = 0; x < 28; x++) sim.setBlocked(x, y, true);
    sim.setBlocked(37, 24, true); // a rock beside where it is: the nearest open tile is no pad
    dry(sim, id);
    sim.tick();
    const [gx, gy] = goal(sim, id).map(Math.floor);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) expect(sim.blocked[(gy + dy) * 48 + gx + dx], `${gx + dx},${gy + dy}`).toBe(0);
    expect(far([gx, gy], [36, 24])).toBeLessThan(4);
  });

  it('a wide turner holds its pad, and not the ground it is over, from the start of its glide', () => {
    let seen = 0;
    for (let k = 0; k < 24; k++) {
      const { sim, id } = field({ type: { ...SORTIE_JET, mobility: { ...SORTIE_JET.mobility, speed_tiles_s: 4, turn_rate_deg_s: 24 } }, size: 96, x: 38.5, y: 48.5, deg: k * 15, camp: [30, 47] });
      const [mine, theirs] = [0, 1].map((s) => sim.spawn(0, s, fx.from(80.5), fx.from(80.5)));
      dry(sim, id);
      until(sim, 2000, () => state(sim, id) === LANDING);
      const [pad, over] = [goal(sim, id).map(Math.floor), at(sim, id).map(Math.floor)];
      if (Math.max(Math.abs(pad[0] - over[0]), Math.abs(pad[1] - over[1])) < 3) continue;
      seen++;
      const asked = sim as unknown as { lzGroundHeld(x: number, y: number, self: number): boolean; lzTaken(x: number, y: number, self: number): boolean };
      for (const who of [mine, theirs]) {
        expect([asked.lzGroundHeld(pad[0], pad[1], who), asked.lzTaken(pad[0], pad[1], who)]).toEqual([true, true]);
        expect([asked.lzGroundHeld(over[0], over[1], who), asked.lzTaken(over[0], over[1], who)]).toEqual([false, false]);
      }
    }
    expect(seen).toBeGreaterThan(2);
  });

  it('comes in nose first: down from 5.6 tiles out, slowing evenly to a stand on its pad, its nose never moving (GH-3261)', () => {
    const { sim, id } = field({ x: 40.5, y: 24.5, deg: 180, camp: [4, 23] });
    dry(sim, id);
    expect(until(sim, 400, () => state(sim, id) === LANDING)).toBeGreaterThan(0);
    const pad = goal(sim, id);
    // The first of its forty ticks is flown already.
    const left = far(at(sim, id), pad);
    expect(left).toBeGreaterThan(5.0);
    expect(left).toBeLessThan(5.4);
    const nose = sim.state.facing[id];
    const way = Math.atan2(pad[1] - at(sim, id)[1], pad[0] - at(sim, id)[0]) * (32768 / Math.PI);
    expect(Math.abs(((nose - way + 98304) % 65536) - 32768) / DEG, 'its nose is on its pad').toBeLessThan(0.5);
    const steps: number[] = [];
    let last = at(sim, id);
    const ticks = until(sim, 60, () => state(sim, id) === LANDED, () => {
      steps.push(far(last, at(sim, id)));
      last = at(sim, id);
      expect(sim.state.facing[id]).toBe(nose);
    });
    expect(ticks).toBe(39);
    expect(at(sim, id)).toEqual(pad);
    expect(steps[0]).toBeGreaterThan(0.25); // from its flight, 0.275 a tick, not from a stand
    for (let k = 1; k < steps.length; k++) {
      expect(steps[k - 1] - steps[k], `tick ${k}: one even brake`).toBeGreaterThan(0.006);
      expect(steps[k - 1] - steps[k], `tick ${k}: one even brake`).toBeLessThan(0.0078);
    }
    expect(steps[38]).toBeLessThan(0.0078);
  });

  it('over its home, or close by, it flies out and comes round for the same straight run', () => {
    let seen = 0;
    for (const type of [SORTIE_JET, { ...SORTIE_JET, mobility: { ...SORTIE_JET.mobility, speed_tiles_s: 4, turn_rate_deg_s: 24 } }]) {
      const step = (type.mobility?.speed_tiles_s ?? 0) / 20;
      for (let k = 0; k < 72; k++) {
        const { sim, id } = field({ type: { ...type, sortie: { rearm_s: 10, egress_tiles: 0 } }, size: 96, x: 46.5 + 4 * (k % 3), y: 48.5, deg: Math.floor(k / 3) * 15, camp: [48, 47] });
        dry(sim, id);
        expect(until(sim, 1500, () => state(sim, id) === LANDING), `${step} ${k}`).toBeGreaterThan(0);
        const nose = sim.state.facing[id];
        expect(far(at(sim, id), goal(sim, id)) / step, `${step} ${k}`).toBeGreaterThan(16.4);
        expect(until(sim, 60, () => state(sim, id) === LANDED)).toBe(39);
        expect([sim.state.facing[id], ...at(sim, id)]).toEqual([nose, ...goal(sim, id)]);
        seen++;
      }
    }
    expect(seen).toBe(144);
  });

  it('a slowed one starts down from nearer, a very fast one from 12 tiles, and one stopped on its way flies on', () => {
    const down = (speed: number, turn: number, o: { slow?: boolean; stop?: boolean }): { from: number; first: number; still: number } => {
      const type = { ...SORTIE_JET, mobility: { ...SORTIE_JET.mobility, speed_tiles_s: speed, turn_rate_deg_s: turn }, sortie: { rearm_s: 10, egress_tiles: 0 } };
      const { sim, id } = field({ type, size: 96, x: 52.5, y: 40.5, deg: 0, camp: [48, 47] });
      const inner = sim as unknown as { mobilityDamaged: Uint8Array };
      if (o.slow) inner.mobilityDamaged[id] = 1;
      dry(sim, id);
      let last = at(sim, id);
      let first = 0;
      let still = 0;
      const t = until(sim, 2000, () => state(sim, id) === LANDING, () => {
        first = far(last, at(sim, id));
        last = at(sim, id);
        if (state(sim, id) === AIRBORNE && sim.state.moving[id] === 0) still++;
        if (o.stop && sim.tickCount === 30) sim.state.moving[id] = 0;
      });
      expect(t).toBeGreaterThan(0);
      return { from: far(last, goal(sim, id)) + first, first, still };
    };
    const slow = down(5.5, 90, { slow: true });
    const pace = slow.from / 20; // its glide is about 20 of its own steps
    expect(pace).toBeLessThan(0.2); // not the 0.275 of a whole one
    expect(slow.first).toBeGreaterThan(pace * 0.9);
    const fast = down(20, 100, {});
    expect(fast.from).toBeGreaterThan(8.9);
    expect(fast.from).toBeLessThan(12.02);
    // Slowed, it turns in a tighter circle, and knows it: as wide as a whole one's, it would fly on first and be down 17 ticks later.
    const { sim, id } = field({ type: { ...SORTIE_JET, sortie: { rearm_s: 10, egress_tiles: 0 } }, size: 96, x: 52.5, y: 48.5, deg: 75, camp: [48, 47] });
    (sim as unknown as { mobilityDamaged: Uint8Array }).mobilityDamaged[id] = 1;
    dry(sim, id);
    expect(until(sim, 62, () => state(sim, id) === LANDING)).toBeGreaterThan(0);
    const stopped = down(5.5, 90, { stop: true });
    expect(stopped.from).toBeGreaterThan(4.7);
    // Its leg is one leg until it starts down: flying over the pad does not end it.
    expect([slow.still, fast.still, stopped.still]).toEqual([0, 0, 0]);
  });

  it('at a wall or in a corner it turns one way until it is off it, and lands', () => {
    // Four of the 44 in 5,980 random flights that hung there for ever while the turn was chosen by the pad: from the corner, or along the wall.
    for (const [size, x, y, deg, hx, hy, speed, turn] of [
      [48, 47.5, 46.6, 3, 43, 41, 8, 218.3],
      [48, 47.5, 47.5, 62, 43, 40, 11.5, 173.4],
      [48, 0.81, 47.5, 93, 25, 40, 14.9, 81.3],
      [64, 63.5, 63.5, 358, 60, 62, 7.6, 150.2],
    ]) {
      const type = { ...SORTIE_JET, mobility: { ...SORTIE_JET.mobility, speed_tiles_s: speed, turn_rate_deg_s: turn }, sortie: { rearm_s: 10, egress_tiles: 0 } };
      const { sim, id } = field({ type, size, x, y, deg, camp: [hx, hy] });
      dry(sim, id);
      expect(until(sim, 400, () => state(sim, id) === LANDED), `${size} from ${x},${y}`).toBeGreaterThan(0);
      expect(at(sim, id)).toEqual(goal(sim, id));
    }
  });

  it('with no pad anywhere near its home or itself it comes down on the nearest open tile', () => {
    const { sim, id } = field({ size: 32, x: 16.5, y: 16.5 });
    // Rock everywhere but every fourth tile: no three by three is clear.
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (x % 4 !== 0 || y % 4 !== 0) sim.setBlocked(x, y, true);
    dry(sim, id);
    until(sim, 60, () => want(sim, id) === REARM);
    const [gx, gy] = goal(sim, id).map(Math.floor);
    expect([gx % 4, gy % 4], 'it makes for an open one from the start').toEqual([0, 0]);
    expect(far([gx + 0.5, gy + 0.5], at(sim, id))).toBeLessThan(3);
    expect(until(sim, 700, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    const [x, y] = at(sim, id);
    expect([Math.floor(x) % 4, Math.floor(y) % 4]).toEqual([0, 0]);
  });

  it('the one open tile at the very edge of the map: held there over it, it still turns, flies out and comes in', () => {
    // Where the edge holds it is that tile's own centre, so it is AT its goal, far too near to start down.
    for (const [px, py, x, y, deg] of [
      [0, 0, 3.5, 3.5, 225],
      [0, 20, 3.5, 20.5, 180],
      [47, 20, 44.5, 20.5, 0],
      [20, 47, 20.5, 44.5, 90],
    ]) {
      const { sim, id } = field({ type: { ...SORTIE_JET, sortie: { rearm_s: 10, egress_tiles: 0 } }, x, y, deg });
      for (let q = 0; q < 48 * 48; q++) if (q !== py * 48 + px) sim.setBlocked(q % 48, Math.floor(q / 48), true);
      dry(sim, id);
      expect(until(sim, 400, () => state(sim, id) === LANDED), `${px},${py}`).toBeGreaterThan(0);
      expect(at(sim, id)).toEqual([px + 0.5, py + 0.5]);
    }
  });

  it('its pad built over on the way in, and no clear one left anywhere: the open tile nearest it, never on a wall', () => {
    for (const all of [false, true]) {
      const { sim, id } = field({ x: 40.5, y: 24.5, deg: 180, camp: [4, 23] });
      dry(sim, id);
      until(sim, 60, () => want(sim, id) === REARM);
      const pad = goal(sim, id).map(Math.floor);
      for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if (all || x % 4 !== (pad[0] + 2) % 4 || y % 4 !== (pad[1] + 2) % 4) sim.setBlocked(x, y, true);
      expect(until(sim, 900, () => state(sim, id) === LANDED), `${all}`).toBeGreaterThan(0);
      const [x, y] = at(sim, id).map(Math.floor);
      // With not one open tile on the map there is nowhere better: down where it was going.
      if (all) expect([x, y]).toEqual(pad);
      else expect([sim.blocked[y * 48 + x], Math.max(Math.abs(x - pad[0]), Math.abs(y - pad[1]))]).toEqual([0, 2]);
    }
  });
});

describe('on the ground (GH-3261)', () => {
  const RIFLE: UnitTypeJson = {
    id: 'so_rifle', role: 'mbt', hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 },
    sensors: { optics: 8, sight_tiles: 14, signature: 1 },
    weapons: [{ id: 'so_mg', type: 'autocannon', range_tiles: 9, accuracy: 0.9, penetration: 60, damage: 30, rof_per_min: 120, can_target: ['ground'] }],
  };
  it('is a ground target coming down and landed, and is shot there by a gun that cannot reach it in the air', () => {
    const { sim, id } = field({ x: 24.5, y: 24.5, camp: [4, 23] });
    const gun = sim.spawn(sim.addUnitType(RIFLE), 1, fx.from(3.5), fx.from(16.5));
    const hitIn: number[] = [];
    dry(sim, id);
    let hp = sim.state.hp[id];
    until(sim, 900, () => sim.state.alive[id] === 0, () => {
      if (sim.state.hp[id] < hp) hitIn.push(state(sim, id));
      hp = sim.state.hp[id];
    });
    expect(sim.state.alive[gun]).toBe(1);
    expect(hitIn).not.toContain(AIRBORNE);
    expect(hitIn).toContain(LANDING);
    expect(hitIn).toContain(LANDED);
    expect(sim.state.alive[id], 'killed on its pad').toBe(0);
  });

  it('drops nothing from the ground', () => {
    const { sim, id } = field({ x: 24.5, y: 24.5 });
    expect(sim.settleOnGround(id)).toBe(true);
    sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(27.5), fx.from(24.5));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(27.5), y: fx.from(24.5) });
    for (let t = 0; t < 200; t++) for (const e of sim.tick()) expect(e.kind).not.toBe('fire');
    expect(bombs(sim, id)).toBe(2);
    // Told to, it takes off, bombs it in passing and comes back.
    sim.queueCommand({ kind: 'attack', ids: [id], target: 1 });
    expect(until(sim, 600, () => bombs(sim, id) === 0)).toBeGreaterThan(20);
    expect(until(sim, 900, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
  });

  it('knocked out of the air it lies where it fell: nobody arms it there', () => {
    const { sim, id } = field({ camp: [4, 23] });
    dry(sim, id);
    for (let t = 0; t < 40; t++) sim.tick();
    expect(want(sim, id)).not.toBe(NONE);
    sim.state.mobilityKilled[id] = 1;
    expect(until(sim, 100, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
    expect([state(sim, id), want(sim, id), bombs(sim, id)]).toEqual([LANDED, NONE, 0]);
  });

  it('broken in the air it flees, then goes home; broken on the ground it stays, its order dropped', () => {
    const { sim, id } = field({ camp: [4, 23] });
    const inner = sim as unknown as { startRout(i: number): void; routed: Uint8Array };
    const rout = (): void => {
      inner.routed[id] = 1;
      inner.startRout(id);
    };
    dry(sim, id);
    for (let t = 0; t < 40; t++) sim.tick();
    sim.spawn(sim.addUnitType(SORTIE_HULK), 1, fx.from(20.5), fx.from(24.5));
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(20.5), y: fx.from(24.5) });
    sim.tick();
    rout();
    for (let t = 0; t < 30; t++) sim.tick();
    expect(want(sim, id)).toBe(NONE);
    inner.routed[id] = 0;
    expect(until(sim, 700, () => state(sim, id) === LANDING)).toBeGreaterThan(0);
    const pad = goal(sim, id);
    rout();
    expect(goal(sim, id)).toEqual(pad);
    inner.routed[id] = 0;
    until(sim, 60, () => state(sim, id) === LANDED);
    send(sim, id, 40.5, 40.5);
    sim.tick();
    expect(want(sim, id)).toBe(ORDERED);
    rout();
    for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
    expect([state(sim, id), want(sim, id), bombs(sim, id)]).toEqual([LANDED, NONE, 2]);
  });
});

describe('broken with nobody to run from (GH-3261)', () => {
  const rout = (sim: Sim, id: number, on: boolean): void => {
    const inner = sim as unknown as { startRout(i: number): void; routed: Uint8Array };
    inner.routed[id] = on ? 1 : 0;
    if (on) inner.startRout(id);
  };
  it('on its pad the order it held is dropped', () => {
    const { sim, id } = field({ camp: [4, 23] });
    dry(sim, id);
    until(sim, 700, () => state(sim, id) === LANDED);
    send(sim, id, 40.5, 40.5);
    sim.tick();
    rout(sim, id, true);
    for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
    expect([state(sim, id), want(sim, id), bombs(sim, id)]).toEqual([LANDED, NONE, 2]);
  });

  it('on its way home a helicopter waits, then flies the rest of the way and does not come down where it stopped', () => {
    const { sim, id } = field({ type: SORTIE_ROTOR, x: 40.5, camp: [4, 23] });
    dry(sim, id);
    until(sim, 400, () => want(sim, id) === REARM);
    rout(sim, id, true);
    for (let t = 0; t < 30; t++) sim.tick();
    expect([state(sim, id), want(sim, id)]).toEqual([AIRBORNE, NONE]);
    rout(sim, id, false);
    expect(until(sim, 900, () => state(sim, id) === LANDING)).toBeGreaterThan(0);
    expect(far(at(sim, id), goal(sim, id))).toBeLessThan(1);
    expect(far(at(sim, id), [6, 25])).toBeLessThan(5);
  });
});

describe('its home is gone (GH-3261)', () => {
  const raise = (sim: Sim, x: number, y: number): number => sim.addStructure(sim.addStructureType(SORTIE_CAMP), campTiles(x, y, 48));
  it('goes to the living camp of its side nearest to it, and is armed there', () => {
    const { sim, id, camp } = field({ x: 24.5, y: 30.5, camp: [4, 23] });
    raise(sim, 40, 4);
    raise(sim, 30, 40);
    const theirs = sim.addStructure(sim.addStructureType({ ...SORTIE_CAMP, id: 'so_theirs', produces_for: 1 }), campTiles(24, 34, 48));
    sim.debugDestroyStructure(camp);
    dry(sim, id);
    expect(until(sim, 700, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    expect(far(at(sim, id), [31, 41])).toBeLessThan(5);
    for (let t = 0; t < REARM_TICKS; t++) sim.tick();
    expect(bombs(sim, id)).toBe(2);
    expect(sim.structures.alive[theirs]).toBe(1);
  });

  it('with no camp left it lands where the exit stood, and is not armed until one stands again', () => {
    const { sim, id, camp } = field({ x: 24.5, y: 24.5, camp: [4, 23] });
    const [ex, ey] = sim.structureExit(camp);
    send(sim, id, 40.5, 24.5);
    for (let t = 0; t < 60; t++) sim.tick();
    sim.debugDestroyStructure(camp);
    dry(sim, id);
    expect(until(sim, 700, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
    expect(far(at(sim, id), [fx.toNumber(ex), fx.toNumber(ey)])).toBeLessThan(3);
    for (let t = 0; t < 3 * REARM_TICKS; t++) sim.tick();
    expect([state(sim, id), want(sim, id), bombs(sim, id)]).toEqual([LANDED, REARM, 0]);
    // Neither their camp nor one of its own still being built arms it, nor a work of its own that builds nothing. Its orders wait with it.
    sim.addStructure(sim.addStructureType({ ...SORTIE_CAMP, id: 'so_wall', produces_for: undefined, buildable: { cost: { logistics: 100 }, build_time_s: 10, footprint: [2, 2] } }), campTiles(12, 40, 48), { owner: 0 });
    sim.addStructure(sim.addStructureType({ ...SORTIE_CAMP, id: 'so_theirs', produces_for: 1 }), campTiles(40, 40, 48));
    sim.addStructure(sim.addStructureType(SORTIE_CAMP), campTiles(30, 4, 48), { progress: fx.from(0.5) });
    send(sim, id, 40.5, 8.5);
    for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
    expect(bombs(sim, id)).toBe(0);
    for (let t = 0; t < 50; t++) sim.tick();
    expect([state(sim, id), want(sim, id)]).toEqual([LANDED, ORDERED]);
    raise(sim, 20, 40);
    expect(until(sim, 400, () => state(sim, id) === LIFTING)).toBe(REARM_TICKS);
    expect(bombs(sim, id)).toBe(2);
  });

  it('a camp its side built itself is a camp: the one it goes to, the one that arms it, and the one that is lost', () => {
    const FORWARD = { ...SORTIE_CAMP, id: 'so_forward', produces_for: undefined, buildable: { cost: { logistics: 100 }, build_time_s: 10, footprint: [2, 2] }, production: {} };
    for (const theirs of [false, true]) {
      const { sim, id, camp } = field({ x: 24.5, y: 24.5, camp: [4, 23] });
      const own = sim.addStructure(sim.addStructureType(FORWARD), campTiles(30, 40, 48), { owner: theirs ? 1 : 0 });
      sim.debugDestroyStructure(camp);
      dry(sim, id);
      expect(until(sim, 700, () => state(sim, id) === LANDED)).toBeGreaterThan(0);
      expect(far(at(sim, id), [31, 41]) < 5, 'by the forward camp').toBe(!theirs);
      for (let t = 0; t < REARM_TICKS + 1; t++) sim.tick();
      expect(bombs(sim, id)).toBe(theirs ? 0 : 2);
      if (theirs) continue;
      dry(sim, id);
      sim.debugDestroyStructure(own);
      send(sim, id, 40.5, 24.5);
      until(sim, 100, () => state(sim, id) === AIRBORNE);
      until(sim, 900, () => state(sim, id) === LANDED);
      for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
      expect([want(sim, id), bombs(sim, id)], 'its last camp gone').toEqual([REARM, 0]);
    }
    // One built and lost where the map gave none is a camp lost too.
    const { sim, id } = field();
    sim.debugDestroyStructure(sim.addStructure(sim.addStructureType(FORWARD), campTiles(30, 40, 48), { owner: 0 }));
    dry(sim, id);
    until(sim, 700, () => state(sim, id) === LANDED);
    for (let t = 0; t < 2 * REARM_TICKS; t++) sim.tick();
    expect(bombs(sim, id)).toBe(0);
  });

  it('a camp still being built is none lost and none standing', () => {
    const { sim, id } = field({ x: 24.5, y: 24.5 });
    const site = sim.addStructure(sim.addStructureType(SORTIE_CAMP), campTiles(4, 23, 48), { progress: fx.from(0.5) });
    dry(sim, id);
    until(sim, 700, () => state(sim, id) === LANDED);
    expect(far(at(sim, id), [24.5, 24.5])).toBeLessThan(4); // its start point is its home
    for (let t = 0; t < REARM_TICKS; t++) sim.tick();
    expect(bombs(sim, id)).toBe(2);
    expect(sim.structures.alive[site]).toBe(1);
  });
});

describe('the handover from a formation (GH-3261)', () => {
  const setup = (): { sim: Sim; ids: number[]; jet: number; away: () => number; group: () => number } => {
    const sim = new Sim({ seed: 5, width: 48, height: 48, capacity: 16 });
    const jet = sim.addUnitType(SORTIE_JET);
    const tank = sim.addUnitType({ ...SORTIE_HULK, id: 'so_tank', sensors: { optics: 2, sight_tiles: 12, signature: 1 }, weapons: [{ id: 'so_mg', type: 'autocannon', range_tiles: 8, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 }] });
    const foe = sim.addUnitType(SORTIE_HULK);
    sim.addFormationType({ ...attackHoldingAir(), id: 'attack' } as FormationJson);
    const ids = [tank, tank, tank, jet].map((t, k) => sim.spawn(t, 0, fx.from(6.5), fx.from(20.5 + 2 * k)));
    sim.spawn(foe, 1, fx.from(24.5), fx.from(24.5));
    sim.queueCommand({ kind: 'attackMove', ids, x: fx.from(40.5), y: fx.from(24.5), formation: 'attack' });
    const inner = sim as unknown as { fgAway: Uint8Array; fmGroup: Int32Array };
    return { sim, ids, jet: ids[3], away: () => inner.fgAway[0], group: () => inner.fmGroup[ids[3]] };
  };
  const called = (w: ReturnType<typeof setup>): void => {
    expect(until(w.sim, 1500, () => w.away() === 1), 'never called').toBeGreaterThan(0);
    expect(w.sim.formationDutyOf(w.jet)).toBe(2);
  };

  it('its bombs gone on a call, it goes home by its own rule and is away for nobody', () => {
    const w = setup();
    called(w);
    expect(until(w.sim, 600, () => bombs(w.sim, w.jet) === 0)).toBeGreaterThan(0);
    w.sim.tick();
    expect([w.away(), w.group(), want(w.sim, w.jet)]).toEqual([0, -1, EGRESS]);
    expect(until(w.sim, 900, () => state(w.sim, w.jet) === LANDED)).toBeGreaterThan(0);
    // The formation goes on without it: the tanks still hold their row.
    expect(w.sim.formationGroupOf(w.ids[0])).toBe(0);
    // One whose stores are being filled joins no formation, so nobody waits for it; when they are full it does.
    w.sim.queueCommand({ kind: 'attackMove', ids: w.ids, x: fx.from(40.5), y: fx.from(40.5), formation: 'attack' });
    w.sim.tick();
    expect([w.group(), want(w.sim, w.jet), w.sim.state.moving[w.jet]]).toEqual([-1, REARM, 0]);
    for (let t = 0; t < REARM_TICKS; t++) w.sim.tick();
    w.sim.queueCommand({ kind: 'attackMove', ids: w.ids, x: fx.from(40.5), y: fx.from(40.5), formation: 'attack' });
    w.sim.tick();
    expect(w.group()).toBeGreaterThanOrEqual(0);
    expect(state(w.sim, w.jet)).toBe(LIFTING);
  });

  it('lost on the way out, or on the way home, it is away no more', () => {
    for (const home of [false, true]) {
      const w = setup();
      called(w);
      if (home) {
        until(w.sim, 600, () => want(w.sim, w.jet) === REARM);
        expect(state(w.sim, w.jet)).toBe(AIRBORNE);
      }
      w.sim.debugKill(w.jet);
      w.sim.tick();
      expect([w.sim.state.alive[w.jet], w.away(), w.group()], home ? 'homeward' : 'outward').toEqual([0, 0, -1]);
    }
  });
});

describe('the sortie block (GH-3261)', () => {
  const load = (patch: Partial<UnitTypeJson>) => (): number => new Sim({ seed: 1, width: 8, height: 8, capacity: 1 }).addUnitType({ ...SORTIE_JET, ...patch });
  it('refuses a type that could not fly one', () => {
    expect(load({})).not.toThrow();
    expect(load({ mobility: { speed_tiles_s: 3 } })).toThrow(/a sortie needs mobility.domain air/);
    expect(load({ weapons: [{ ...(SORTIE_JET.weapons ?? [])[0], magazine: undefined }] })).toThrow(/a sortie needs a weapon with a magazine/);
    expect(load({ mobility: SORTIE_ROTOR.mobility, hull: { ...SORTIE_JET.hull, transport_slots: 2 } })).toThrow(/a sortie takes no hull.transport_slots/);
    expect(load({ mobility: SORTIE_ROTOR.mobility, abilities: ['kamikaze'] })).toThrow(/a kamikaze fires no rounds/);
    expect(load({ mobility: SORTIE_ROTOR.mobility, hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, swarm: { count: 5, member_hp: 20, spread_tiles: 1 } })).toThrow(/a swarm flies no sortie/);
    for (const rearm_s of [0, -1, 601, NaN]) expect(load({ sortie: { rearm_s } }), String(rearm_s)).toThrow(/rearm_s must be/);
    for (const egress_tiles of [-1, 49, NaN]) expect(load({ sortie: { rearm_s: 40, egress_tiles } }), String(egress_tiles)).toThrow(/egress_tiles must be/);
  });

  it('is what turns the rule on: the same jet without it stands where its orders end', () => {
    const { sim, id } = field({ type: { ...SORTIE_JET, sortie: undefined } });
    send(sim, id, 40.5, 24.5);
    for (let t = 0; t < 400; t++) sim.tick();
    expect([state(sim, id), want(sim, id)]).toEqual([AIRBORNE, NONE]);
    expect(sim.settleOnGround(id)).toBe(false);
    expect(() => sim.setSortieHome(id, 99)).not.toThrow();
  });

  it('saved and restored at any point of a sortie, it goes on as it would have', () => {
    for (const cut of [30, 90, 130, 200, 300, 460, 720, 900]) {
      const a = sortieWorld();
      runSortieWorld(a, cut);
      const b = sortieWorld();
      restoreSim(b.sim, encodeSim(a.sim));
      runSortieWorld(a, 400);
      runSortieWorld(b, 400);
      expect(b.sim.hash(), `cut at ${cut}`).toBe(a.sim.hash());
    }
    expect(SORTIE_WORLD_TICKS).toBeGreaterThan(1300);
  });

  it('a save no sortie could have made is refused', () => {
    type Inner = Record<'sortieHome' | 'sortieHomeX' | 'sortieHomeY' | 'airWant' | 'airState' | 'airTimer', Int32Array> & { sortieLive: boolean; airLive: boolean };
    const refused = (spoil: (inner: Inner, w: ReturnType<typeof sortieWorld>) => void, why: RegExp): void => {
      const a = sortieWorld();
      runSortieWorld(a, 200);
      spoil(a.sim as unknown as Inner, a);
      const bytes = encodeSim(a.sim);
      const b = sortieWorld();
      expect(() => restoreSim(b.sim, bytes), String(why)).toThrow(why);
    };
    refused((s) => (s.sortieLive = false), /sortieLive is false/);
    refused((s) => (s.airLive = false), /airLive false/);
    refused((s, w) => (s.airWant[w.jet] = 8), /is not a want/);
    refused((s, w) => (s.sortieHome[w.hulk] = 0), /flies no sorties/);
    refused((s, w) => (s.airWant[w.hulk] = 6), /it flies no sorties/);
    refused((s, w) => (s.sortieHome[w.jet] = 1), /is no structure/);
    refused((s, w) => (s.sortieHomeX[w.jet] = 48 * 65536), /a home off the map/);
    refused((s, w) => {
      s.airState[w.jet] = 1;
      s.airTimer[w.jet] = 0;
    }, /no time left/);
  });
});
