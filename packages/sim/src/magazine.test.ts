// GH-3016 (GH-57 S2): a weapon with a `magazine` runs dry. Each round fired costs one and at zero that weapon is silent; a weapon with
// no magazine is the unlimited stock, as before. Every expected number is a literal with its arithmetic beside it, and each rule was
// falsified by a one-line mutation of sim.ts or snapshot.ts (listed in the commit message).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { FormationJson } from './formation-template';
import { attackHoldingAir } from './golden-worlds.test-helper';
import {
  MAGAZINE_WORLD_TICKS, MW_CANNON, MW_CREW, MW_HULK, MW_LAUNCHER, MW_MG, MW_RIFLES, MW_SQUAD, MW_TRUCK, magazineWorld, runMagazineWorld,
} from './magazine-world.test-helper';
import { encodeSim, internals, restoreSim } from './snapshot';
import { AIR_LANDED } from './tuning';
import { Sim, unitTypeFromJson, type SimEvent, type UnitTypeJson, type WeaponJson } from './sim';

const at = (n: number): number => fx.from(n + 0.5);
/** A private column, for the few states the public view does not carry. */
const col = (sim: Sim, name: 'engaging' | 'stance' | 'surfaceTicks'): ArrayLike<number> => internals(sim)[name] as ArrayLike<number>;

/** A bare field with the unit types given, in order. */
function field(types: readonly UnitTypeJson[], opts: { humanHeld?: [boolean, boolean]; seed?: number } = {}): { sim: Sim; idx: number[] } {
  const sim = new Sim({ seed: opts.seed ?? 0x3016, width: 32, height: 20, capacity: 24, ...(opts.humanHeld ? { humanHeld: opts.humanHeld } : {}) });
  return { sim, idx: types.map((t) => sim.addUnitType(t)) };
}
function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}
const shots = (es: readonly SimEvent[], shooter: number): string[] =>
  es.flatMap((e) => (e.kind === 'fire' && e.shooter === shooter ? [e.weaponId] : []));
/** The launcher crew with its launcher able to load any number of rounds. */
const crewOf = (magazine: number, patch: Partial<UnitTypeJson> = {}): UnitTypeJson => ({ ...MW_CREW, weapons: [{ ...MW_LAUNCHER, magazine }], ...patch });
const empty = (sim: Sim, id: number): void => {
  sim.state.storesLeft[id * 2] = 0;
  sim.state.storesLeft[id * 2 + 1] = 0;
};

describe('each round fired costs one, and at zero the weapon is silent', () => {
  it('the magazine world: 4 cannon rounds, 3 launcher rounds into the house, and the two unlimited weapons fire on', () => {
    const w = magazineWorld();
    const { storesLeft } = w.sim.state;
    // full at spawn: the truck's cannon 4 and its machine gun none to count, the crew's launcher 3, the rifles none
    expect(Array.from(storesLeft.slice(0, 6))).toEqual([4, 0, 3, 0, 0, 0]);
    const fired: Record<string, number[]> = {};
    let house = 0;
    runMagazineWorld(w, MAGAZINE_WORLD_TICKS, (id, t, structure) => {
      (fired[id] ??= []).push(t);
      if (structure) house++;
    });
    expect(fired.mw_cannon).toHaveLength(4);
    expect(fired.mw_launcher).toHaveLength(3);
    // The launcher's rounds went through fireAtStructure, so both firing paths are counted here.
    expect(house).toBeGreaterThanOrEqual(1);
    // The unlimited weapons are still firing in the last 40 ticks (the machine gun every 10, the rifle every 20).
    expect(Math.max(...fired.mw_mg)).toBeGreaterThan(460);
    expect(Math.max(...fired.mw_rifle)).toBeGreaterThan(460);
    expect(Array.from(storesLeft.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('a round at a building costs one: a crew with only a house to shoot fires its 3 and stops', () => {
    const { sim, idx } = field([crewOf(3), MW_SQUAD]);
    const house = sim.addStructureType({ id: 'h', name: 'H', hp_per_tile: 30000, garrison_slots: 2, rubble_cover: 1 });
    const h = sim.addStructure(house, [5 * 32 + 10]);
    const crew = sim.spawn(idx[0], 0, at(4), at(5));
    const men = sim.spawn(idx[1], 1, at(11), at(5));
    sim.state.storesLeft[crew * 2] = 0; // hold it silent until the men are inside
    sim.queueCommand({ kind: 'garrison', ids: [men], structure: h });
    run(sim, 100);
    expect(sim.state.garrisonedIn[men]).toBe(h);
    sim.state.storesLeft[crew * 2] = 3;
    const es = run(sim, 400);
    const own = es.filter((e) => e.kind === 'fire' && e.shooter === crew);
    expect(own.map((e) => (e.kind === 'fire' ? e.structure : -1))).toEqual([h, h, h]);
    expect(sim.state.storesLeft[crew * 2]).toBe(0);
  });
  // GH-3282 (missile resupply, rule 7, accepted by the lead on 28 Dec 2026) changed the second half of this on purpose. Until then a
  // dry ground unit on an attack-move was "not engaging" and walked on to its goal past the enemy; now it stops where it would
  // have stopped to fire (`restock.test.ts` holds that rule's own tests). What GH-3016 set stays: it picks no target and fires nothing.
  it('a dry crew picks nothing: no target, no structure; on an attack-move it stops by the enemy it would have fired at (GH-3282)', () => {
    const { sim, idx } = field([crewOf(3), MW_HULK]);
    const crew = sim.spawn(idx[0], 0, at(4), at(5));
    sim.spawn(idx[1], 1, at(11), at(5));
    empty(sim, crew);
    sim.queueCommand({ kind: 'attackMove', ids: [crew], x: at(4), y: at(12) });
    const es = run(sim, 300);
    expect(shots(es, crew)).toEqual([]);
    expect([sim.state.curTarget[crew], sim.state.curStructure[crew], col(sim, 'engaging')[crew]]).toEqual([-1, -1, 1]);
    // It stops where a crew with rounds stops, short of its goal on row 12.
    const armed = field([crewOf(10000), MW_HULK]);
    const other = armed.sim.spawn(armed.idx[0], 0, at(4), at(5));
    armed.sim.spawn(armed.idx[1], 1, at(11), at(5));
    armed.sim.queueCommand({ kind: 'attackMove', ids: [other], x: at(4), y: at(12) });
    expect(shots(run(armed.sim, 300), other).length).toBeGreaterThan(0);
    expect(sim.state.posY[crew]).toBe(armed.sim.state.posY[other]);
    expect(sim.state.posY[crew] >> 16).toBeLessThan(12);
  });
  it('with no enemy in reach a dry crew on an attack-move walks to its goal, not engaging', () => {
    const { sim, idx } = field([crewOf(3)]);
    const crew = sim.spawn(idx[0], 0, at(4), at(5));
    empty(sim, crew);
    sim.queueCommand({ kind: 'attackMove', ids: [crew], x: at(4), y: at(12) });
    run(sim, 300);
    expect([sim.state.curTarget[crew], col(sim, 'engaging')[crew]]).toEqual([-1, 0]);
    expect(sim.state.posY[crew] >> 16).toBe(12);
  });
  it('a wall in the way is not cut by a dry crew, and is by one with rounds', () => {
    const wallHits = (dry: boolean): number => {
      const { sim, idx } = field([crewOf(3)]);
      // A blind wall across the whole field at x = 10: the attack-mover's only way on is through it.
      const panel = sim.addStructureType({ id: 'w', name: 'W', hp_per_tile: 30000, garrison_slots: 0, rubble_cover: 1 });
      for (let y = 0; y < 20; y++) sim.addStructure(panel, [y * 32 + 10]);
      const crew = sim.spawn(idx[0], 1, at(8), at(9)); // side 1: a side a person holds never cuts a wall by itself
      if (dry) empty(sim, crew);
      sim.queueCommand({ kind: 'attackMove', ids: [crew], x: at(20), y: at(9) });
      return shots(run(sim, 300), crew).length;
    };
    expect(wallHits(false)).toBe(3);
    expect(wallHits(true)).toBe(0);
  });
  it('a magazine nobody can empty plays event for event as no magazine at all', () => {
    const play = (magazine: number | undefined): SimEvent[] => {
      const gun: WeaponJson = { ...MW_LAUNCHER };
      if (magazine === undefined) delete gun.magazine;
      else gun.magazine = magazine;
      const { sim, idx } = field([{ ...MW_CREW, weapons: [gun] }, MW_HULK]);
      sim.spawn(idx[0], 0, at(4), at(5));
      sim.spawn(idx[1], 1, at(11), at(5));
      return run(sim, 400);
    };
    const free = play(undefined);
    expect(free.filter((e) => e.kind === 'fire').length).toBeGreaterThan(10);
    expect(play(10000)).toEqual(free);
  });
});

describe('a dry first weapon hands the unit to its second', () => {
  function truckAt(): { sim: Sim; truck: number; hulk: number } {
    const { sim, idx } = field([MW_TRUCK, MW_HULK]);
    const truck = sim.spawn(idx[0], 0, at(4), at(5));
    const hulk = sim.spawn(idx[1], 1, at(4), at(12)); // due south, so the hull has to turn a quarter circle to face it
    return { sim, truck, hulk };
  }
  it('the machine gun picks the unit target and the hull turns to it', () => {
    const { sim, truck, hulk } = truckAt();
    empty(sim, truck);
    sim.state.facing[truck] = 0;
    const es = run(sim, 200);
    expect(new Set(shots(es, truck))).toEqual(new Set(['mw_mg']));
    expect(sim.state.curTarget[truck]).toBe(hulk);
    expect(sim.state.facing[truck]).toBe(16384); // a quarter turn of 65536: due south
  });
  /** A truck with its cannon dry and a launcher that needs no magazine behind it, facing east. */
  const HANDED: UnitTypeJson = { ...MW_TRUCK, weapons: [MW_CANNON, { ...MW_LAUNCHER, id: 'free', magazine: undefined }] };
  it('at a house: the building is the unit target and the hull turns to it', () => {
    const { sim, idx } = field([HANDED, MW_SQUAD]);
    const st = sim.addStructureType({ id: 'h', name: 'H', hp_per_tile: 30000, garrison_slots: 2, rubble_cover: 1 });
    const h = sim.addStructure(st, [12 * 32 + 4]);
    const truck = sim.spawn(idx[0], 0, at(4), at(5), 0);
    empty(sim, truck);
    const men = sim.spawn(idx[1], 1, at(5), at(12));
    sim.queueCommand({ kind: 'garrison', ids: [men], structure: h });
    const es = run(sim, 300);
    expect(sim.state.garrisonedIn[men]).toBe(h);
    expect(shots(es, truck)).toContain('free');
    expect(sim.state.curStructure[truck]).toBe(h);
    expect(sim.state.facing[truck]).toBe(16384); // due south
  });
  it('at a wall in its way: the same (on foot: a turreted hull on an attack-move keeps its line of march)', () => {
    const { sim, idx } = field([{ ...MW_CREW, weapons: HANDED.weapons }]);
    const st = sim.addStructureType({ id: 'w', name: 'W', hp_per_tile: 30000, garrison_slots: 0, rubble_cover: 1 });
    const wall = new Set<number>();
    for (let x = 0; x < 32; x++) wall.add(sim.addStructure(st, [10 * 32 + x]));
    const truck = sim.spawn(idx[0], 1, at(4), at(8), 0);
    empty(sim, truck);
    // It has arrived at a blind face: standing still, so only the wall rule turns it.
    sim.queueCommand({ kind: 'attackMove', ids: [truck], x: at(4), y: at(8) });
    const es = run(sim, 200);
    expect(shots(es, truck)).toContain('free');
    expect(wall.has(sim.state.curStructure[truck])).toBe(true);
    // The panels two rows down tie, so the lowest tile in the way is cut: one west, two south, 90 + 26.57 degrees of 65536 = 21220.
    expect(sim.state.facing[truck]).toBe(21220);
  });
  it('and a full first weapon still leads', () => {
    const { sim, truck, hulk } = truckAt();
    const es = run(sim, 60);
    expect(shots(es, truck)).toContain('mw_cannon');
    expect(sim.state.curTarget[truck]).toBe(hulk);
  });
});

describe('a magazine in the second slot is its own count', () => {
  const SECOND: UnitTypeJson = { ...MW_TRUCK, id: 'second', weapons: [MW_MG, { ...MW_CANNON, penetration: 900, accuracy: 0 }] };
  function pair(): { sim: Sim; me: number; foe: number } {
    const { sim, idx } = field([SECOND, MW_HULK]);
    return { sim, me: sim.spawn(idx[0], 0, at(4), at(5)), foe: sim.spawn(idx[1], 1, at(8), at(5)) };
  }
  it('loads 4, fires 4 and stops, and the first weapon neither pays for it nor falls silent', () => {
    const { sim, me } = pair();
    expect(Array.from(sim.state.storesLeft.slice(0, 2))).toEqual([0, 4]);
    const es = shots(run(sim, 400), me);
    expect(es.filter((id) => id === 'mw_cannon')).toHaveLength(4);
    expect(es.filter((id) => id === 'mw_mg').length).toBeGreaterThan(20);
    expect(Array.from(sim.state.storesLeft.slice(0, 2))).toEqual([0, 0]);
  });
  it('folds into the hash on its own', () => {
    const { sim } = pair();
    const h = sim.hash();
    sim.state.storesLeft[1] = 3;
    expect(sim.hash()).not.toBe(h);
  });
  it('the estimates read its count: only the cannon can hurt the hulk, and only while it has a round', () => {
    const { sim, me, foe } = pair();
    // An aircraft-only second weapon, for canFocus' own question.
    const { sim: s2, idx } = field([{ ...SECOND, weapons: [MW_MG, { ...MW_CANNON, can_target: ['air'] }] }, { ...MW_HULK, mobility: { domain: 'air', speed_tiles_s: 1 } }]);
    const gun = s2.spawn(idx[0], 0, at(4), at(5));
    const plane = s2.spawn(idx[1], 1, at(8), at(5));
    sim.state.storesLeft[me * 2 + 1] = 0; // held silent until the contact is identified
    s2.state.storesLeft[gun * 2 + 1] = 0;
    run(sim, 100);
    run(s2, 100);
    expect([sim.focusHurts(me, foe), sim.penetrationsToKill(me, foe), s2.canFocus(gun, plane)]).toEqual([false, null, false]);
    expect(sim.projectHit(me, foe)).toMatchObject({ kind: 'shot', weaponId: 'mw_mg' });
    sim.state.storesLeft[me * 2 + 1] = 1;
    s2.state.storesLeft[gun * 2 + 1] = 1;
    expect([sim.focusHurts(me, foe), sim.penetrationsToKill(me, foe) !== null, s2.canFocus(gun, plane)]).toEqual([true, true, true]);
  });
  it('and projectHit prices the second weapon while it is loaded', () => {
    const { sim, idx } = field([{ ...SECOND, weapons: [{ ...MW_MG, accuracy: 0.1 }, MW_CANNON] }, MW_HULK]);
    const me = sim.spawn(idx[0], 0, at(4), at(5));
    const foe = sim.spawn(idx[1], 1, at(8), at(5));
    sim.state.storesLeft[me * 2 + 1] = 0;
    run(sim, 100); // identified
    sim.state.storesLeft[me * 2 + 1] = 4;
    expect(sim.projectHit(me, foe)).toMatchObject({ weaponId: 'mw_cannon' });
    sim.state.storesLeft[me * 2 + 1] = 0;
    expect(sim.projectHit(me, foe)).toMatchObject({ weaponId: 'mw_mg' });
  });
});

describe('orders and estimates know a weapon is dry', () => {
  function duel(type: UnitTypeJson): { sim: Sim; me: number; foe: number } {
    const { sim, idx } = field([type, MW_HULK]);
    const me = sim.spawn(idx[0], 0, at(4), at(5));
    const foe = sim.spawn(idx[1], 1, at(8), at(5));
    run(sim, 30); // identified
    return { sim, me, foe };
  }
  /** Can hurt the hulk (900 against 200) and never hits it, so an attack order lasts as long as the test does. */
  const HULK_KILLER: UnitTypeJson = crewOf(50, { weapons: [{ ...MW_LAUNCHER, magazine: 50, penetration: 900, accuracy: 0 }] });
  it('canFocus, focusHurts, penetrationsToKill and projectHit all say yes with a round left and no without', () => {
    const { sim, me, foe } = duel(HULK_KILLER);
    expect([sim.canFocus(me, foe), sim.focusHurts(me, foe), sim.penetrationsToKill(me, foe) !== null, sim.projectHit(me, foe).kind]).toEqual([true, true, true, 'shot']);
    empty(sim, me);
    expect([sim.canFocus(me, foe), sim.focusHurts(me, foe), sim.penetrationsToKill(me, foe), sim.projectHit(me, foe).kind]).toEqual([false, false, null, 'noSolution']);
  });
  it('a unit that runs dry on an attack order stops where it is; it does not walk into the enemy', () => {
    const { sim, me, foe } = duel(HULK_KILLER);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    run(sim, 2);
    expect(sim.state.focusTarget[me]).toBe(foe);
    empty(sim, me);
    // The target drives off past every range; a unit with rounds would follow it.
    sim.queueCommand({ kind: 'move', ids: [foe], x: at(28), y: at(5) });
    const x = sim.state.posX[me];
    run(sim, 400);
    expect(sim.state.posX[foe] >> 16).toBe(28);
    expect(sim.state.posX[me]).toBe(x);
  });
  it('control: the same unit with rounds left follows', () => {
    const { sim, me, foe } = duel(HULK_KILLER);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.queueCommand({ kind: 'move', ids: [foe], x: at(28), y: at(5) });
    const x = sim.state.posX[me];
    run(sim, 400);
    expect(sim.state.posX[me]).toBeGreaterThan(x + fx.from(5));
  });
  it('a unit whose only weapon for that target is dry stops too: an empty anti-aircraft gun beside a gun that cannot elevate, in either order', () => {
    const chase = (dry: boolean, aaFirst: boolean): number => {
      const aa: WeaponJson = { ...MW_LAUNCHER, id: 'aa', range_tiles: 5, accuracy: 0, can_target: ['air'] };
      const plane: UnitTypeJson = { ...MW_HULK, id: 'plane', mobility: { domain: 'air', speed_tiles_s: 1 }, hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } } };
      const { sim, idx } = field([{ ...MW_TRUCK, weapons: aaFirst ? [aa, MW_MG] : [MW_MG, aa] }, plane]);
      const me = sim.spawn(idx[0], 0, at(4), at(5));
      const foe = sim.spawn(idx[1], 1, at(14), at(5));
      run(sim, 100);
      expect(sim.canFocus(me, foe)).toBe(true);
      sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
      sim.tick();
      if (dry) empty(sim, me);
      run(sim, 400);
      expect(sim.state.focusTarget[me]).toBe(foe);
      return fx.toNumber(sim.state.posX[me]);
    };
    for (const aaFirst of [true, false]) {
      expect(chase(false, aaFirst)).toBeGreaterThan(9); // walks to its 5 tiles: 14.5 - 5 = 9.5
      expect(chase(true, aaFirst)).toBeLessThan(5); // stays about 4.5, where it ran out
    }
  });
  it('a unit with nothing dry keeps the old chase, magazines in the world or not: its aircraft lands and it walks on', () => {
    const aa: WeaponJson = { id: 'aa', type: 'autocannon', range_tiles: 5, accuracy: 0, penetration: 60, damage: 20, rof_per_min: 60, can_target: ['air'] };
    const plane: UnitTypeJson = { ...MW_HULK, id: 'plane', mobility: { domain: 'air', speed_tiles_s: 1 }, hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } } };
    const chase = (withMagazines: boolean): number => {
      const { sim, idx } = field([{ ...MW_TRUCK, weapons: [aa] }, plane, ...(withMagazines ? [MW_CREW] : [])]);
      const me = sim.spawn(idx[0], 0, at(4), at(5));
      const foe = sim.spawn(idx[1], 1, at(14), at(5));
      run(sim, 100);
      expect(sim.canFocus(me, foe)).toBe(true);
      sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
      sim.tick();
      const airState = internals(sim).airState as Uint8Array;
      for (let t = 0; t < 100; t++) {
        airState[foe] = AIR_LANDED;
        sim.tick();
      }
      expect(sim.canFocus(me, foe)).toBe(false); // its one gun cannot be aimed at a grounded aircraft
      return sim.state.posX[me];
    };
    const old = chase(false);
    expect(fx.toNumber(old)).toBeGreaterThan(8);
    expect(chase(true)).toBe(old);
  });
  it('a dry first weapon does not hold an attack order at its own range: the unit closes to the range of the one that can fire', () => {
    // Slot 0 reaches 10 tiles and is dry; slot 1 reaches 4. The hulk stands 8 away.
    const short: WeaponJson = { ...MW_MG, id: 'short', range_tiles: 4, penetration: 900 };
    const { sim, idx } = field([{ ...MW_TRUCK, weapons: [{ ...MW_CANNON, penetration: 900 }, short] }, MW_HULK]);
    const me = sim.spawn(idx[0], 0, at(4), at(5));
    const foe = sim.spawn(idx[1], 1, at(12), at(5));
    empty(sim, me);
    run(sim, 100);
    expect(sim.canFocus(me, foe)).toBe(true); // identified, and the short gun could hurt it
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    const es = run(sim, 200);
    expect(shots(es, me)).toContain('short');
    // 12.5 - 4 = 8.5: stopped on the first tick inside its reach
    expect(fx.toNumber(sim.state.posX[me])).toBeGreaterThan(8.4);
    expect(fx.toNumber(sim.state.posX[me])).toBeLessThan(8.7);
  });
});

describe('a dry unit does not give itself away', () => {
  it('an ambush holds, and springs the tick it has a round again', () => {
    const { sim, idx } = field([crewOf(3), MW_HULK]);
    const crew = sim.spawn(idx[0], 0, at(4), at(5));
    sim.spawn(idx[1], 1, at(8), at(5));
    sim.setAmbush(crew, fx.from(6));
    empty(sim, crew);
    expect(run(sim, 100).some((e) => e.kind === 'ambushSprung')).toBe(false);
    expect(col(sim, 'stance')[crew]).toBe(1);
    sim.state.storesLeft[crew * 2] = 1;
    expect(run(sim, 1).some((e) => e.kind === 'ambushSprung')).toBe(true);
  });

  it('an ambush with one weapon dry and one loaded springs as ever', () => {
    const { sim, idx } = field([MW_TRUCK, MW_HULK]);
    const truck = sim.spawn(idx[0], 0, at(4), at(5));
    sim.spawn(idx[1], 1, at(8), at(5));
    sim.setAmbush(truck, fx.from(6));
    empty(sim, truck); // the cannon; the machine gun has no magazine to empty
    expect(run(sim, 2).some((e) => e.kind === 'ambushSprung')).toBe(true);
  });

  /** A route with an open vent at (12, 6), a crew below it, and a hulk three tiles east. */
  function route(): { sim: Sim; crew: number } {
    const { sim, idx } = field([crewOf(3), MW_HULK]);
    const r = sim.addTunnel({ id: 'tn', points: [[4, 6], [12, 6]] as const, dig_tiles_per_s: 1 });
    sim.spawn(idx[1], 0, at(15), at(6));
    const crew = sim.spawn(idx[0], 1, at(4), at(6));
    sim.putInTunnel(crew, r);
    sim.tnProgress[r] = sim.tnLength[r];
    sim.tnVentOpen[r] = 1;
    return { sim, crew };
  }
  it('a buried crew with nothing to fire stays below', () => {
    const { sim, crew } = route();
    empty(sim, crew);
    run(sim, 200);
    expect(sim.state.tunnelIn[crew]).toBe(0);
    sim.state.storesLeft[crew * 2] = 3;
    expect(run(sim, 60).some((e) => e.kind === 'surfaced')).toBe(true);
  });
  it('a buried unit whose first weapon is dry surfaces for what its second can reach', () => {
    // Slot 0 reaches 1 tile and is dry, slot 1 reaches 10; the hulk stands 3 from the vent.
    const { sim, idx } = field([{ ...MW_CREW, weapons: [{ ...MW_LAUNCHER, range_tiles: 1 }, MW_MG] }, MW_HULK]);
    const r = sim.addTunnel({ id: 'tn', points: [[4, 6], [12, 6]] as const, dig_tiles_per_s: 1 });
    sim.spawn(idx[1], 0, at(15), at(6));
    const crew = sim.spawn(idx[0], 1, at(4), at(6));
    sim.putInTunnel(crew, r);
    sim.tnProgress[r] = sim.tnLength[r];
    sim.tnVentOpen[r] = 1;
    empty(sim, crew);
    expect(run(sim, 60).some((e) => e.kind === 'surfaced')).toBe(true);
  });
  it('a raider that runs dry before its volley is done goes back below when its window ends, and not a tick before', () => {
    const { sim, crew } = route();
    for (let t = 0; t < 200 && sim.state.tunnelIn[crew] >= 0; t++) sim.tick();
    expect(sim.state.tunnelIn[crew]).toBe(-1);
    const left = col(sim, 'surfaceTicks')[crew];
    expect(left).toBeGreaterThan(20);
    empty(sim, crew);
    run(sim, left - 1);
    expect(sim.state.tunnelIn[crew]).toBe(-1);
    run(sim, 1);
    expect(sim.state.tunnelIn[crew]).toBe(0);
  });
});

describe('a dry gunship does not answer the formation call', () => {
  function strikeCalls(dry: boolean): number {
    const heli: UnitTypeJson = {
      ...MW_CREW, id: 'heli', hull: { hp: 400, armor: { front: 5, side: 5, rear: 5 } },
      mobility: { domain: 'air', speed_tiles_s: 2 }, weapons: [{ ...MW_LAUNCHER, magazine: 50, range_tiles: 3 }],
    };
    const { sim, idx } = field([{ ...MW_TRUCK, role: 'mbt' }, heli, MW_HULK, MW_RIFLES]);
    sim.addFormationType({ ...attackHoldingAir(), id: 'attack' } as FormationJson);
    const ids = [idx[0], idx[0], idx[3], idx[3], idx[1]].map((t) => sim.spawn(t, 0, at(4), at(8)));
    sim.spawn(idx[2], 1, at(18), at(8));
    if (dry) empty(sim, ids[4]);
    sim.queueCommand({ kind: 'attackMove', ids, x: at(24), y: at(8), formation: 'attack' });
    return run(sim, 400).filter((e) => e.kind === 'formationCall' && e.entity === ids[4]).length;
  }
  it('it goes out with rounds and stays with the group without', () => {
    expect(strikeCalls(false)).toBeGreaterThan(0);
    expect(strikeCalls(true)).toBe(0);
  });
});

describe('the hash and the snapshot', () => {
  const bare = (types: readonly UnitTypeJson[]): Sim => field(types).sim;
  it('a world with no magazine folds nothing: writing the column does not move its hash', () => {
    const sim = bare([MW_RIFLES]);
    const h = sim.hash();
    sim.state.storesLeft[0] = 7;
    expect(sim.hash()).toBe(h);
  });
  it('registering a magazine folds the column: one round moves the hash', () => {
    const sim = bare([MW_TRUCK]);
    expect(sim.hash()).not.toBe(bare([{ ...MW_TRUCK, weapons: [MW_MG] }]).hash());
    const h = sim.hash();
    sim.state.storesLeft[1] = 7;
    expect(sim.hash()).not.toBe(h);
  });
  it('a world cut part-spent restores its count and plays on to the same hash', () => {
    const a = magazineWorld();
    runMagazineWorld(a, 45);
    const left = a.sim.state.storesLeft[0];
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(4);
    const b = magazineWorld();
    restoreSim(b.sim, encodeSim(a.sim));
    expect(b.sim.state.storesLeft[0]).toBe(left);
    runMagazineWorld(a, 200);
    runMagazineWorld(b, 200);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });
  it('a snapshot is refused with too many rounds, a negative count, rounds in a slot with no magazine, or a latch the types deny', () => {
    const cut = (mutate: (sim: Sim) => void): (() => void) => {
      const a = magazineWorld();
      mutate(a.sim);
      const bytes = encodeSim(a.sim);
      return () => restoreSim(magazineWorld().sim, bytes);
    };
    expect(cut(() => undefined)).not.toThrow();
    expect(cut((s) => { s.state.storesLeft[0] = 5; })).toThrow(/5 rounds left in slot 0, outside 0..4/);
    expect(cut((s) => { s.state.storesLeft[0] = -1; })).toThrow(/-1 rounds left in slot 0/);
    expect(cut((s) => { s.state.storesLeft[1] = 1; })).toThrow(/1 rounds left in slot 1, outside 0..0/);
    expect(cut((s) => { s.state.storesLeft[31] = 1; })).toThrow(/unit 15: 1 rounds left/); // no unit there
    expect(cut((s) => { (s as unknown as { storesLive: boolean }).storesLive = false; })).toThrow(/storesLive is false and the registered types say true/);
  });
});

describe('the loader', () => {
  const load = (w: Partial<WeaponJson>, patch: Partial<UnitTypeJson> = {}): (() => unknown) => () =>
    unitTypeFromJson({ ...MW_CREW, weapons: [{ ...MW_LAUNCHER, ...w }], ...patch });
  it('reads the count, and -1 for a weapon with none', () => {
    expect(unitTypeFromJson(MW_TRUCK).weapons.map((w) => w.magazine)).toEqual([4, -1]);
  });
  it('refuses a count that is zero, negative, fractional or past 10,000', () => {
    for (const m of [0, -1, 1.5, 10001]) expect(load({ magazine: m }), String(m)).toThrow(/magazine must be a whole number in 1-10000/);
    expect(load({ magazine: 10000 })).not.toThrow();
  });
  it('refuses a magazine that could never empty, or a reload that would never come', () => {
    expect(load({ type: 'directed_energy', beam: { dwell_s: 1, heat_s: 2, cooldown_s: 1 } })).toThrow(/a beam fires no rounds/);
    expect(load({}, { abilities: ['kamikaze'] })).toThrow(/a kamikaze fires no rounds/);
    expect(load({ reload_s: 5 })).toThrow(/reload_s beside a magazine/);
    expect(load({}, { weapons: [MW_MG, MW_MG, MW_CANNON] })).toThrow(/first two weapons fire/);
    expect(load({}, { weapons: [MW_MG, MW_CANNON, MW_MG] })).not.toThrow();
  });
});
