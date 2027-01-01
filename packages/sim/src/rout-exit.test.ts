import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type UnitTypeJson } from './sim';
import { ROUT_AFTER_TICKS, SUPP_CAP } from './tuning';

// GH-3058, a MEASUREMENT switch (`Sim.probeRoutExit`): a man who breaks while garrisoned leaves the house, by today's exit (1)
// or by the far side (2), and drops his wish to enter. OFF (0) is every world as it is today. These tests pin the three modes;
// the numbers are in docs/superpowers/specs/2026-12-23-rout-exit-measurement.md.

const HOUSE = { id: 're_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 };
const RIFLES: UnitTypeJson = {
  id: 're_rifles', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  abilities: ['garrison'],
  weapons: [{ id: 'rifles', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6.4, accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300 }],
};

// A 2x2 house at tiles x 20..21, y 10..11. Its north-west exit tile is (19.5, 9.5).
function world(seed: number, mode: 0 | 1 | 2 | undefined, tap?: (k: 'left' | 'dropped') => void) {
  const sim = new Sim({ seed, width: 48, height: 32, capacity: 32 });
  if (mode !== undefined) sim.probeRoutExit(mode, tap);
  const house = sim.addStructureType(HOUSE);
  const rifles = sim.addUnitType(RIFLES);
  const s = sim.addStructure(house, [10, 11].flatMap((y) => [20, 21].map((x) => y * sim.width + x)));
  return { sim, rifles, s };
}

function garrison(sim: Sim, id: number, s: number): void {
  sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
  for (let k = 0; k < 400; k++) {
    sim.tick();
    if (sim.state.garrisonedIn[id] === s) return;
  }
  throw new Error(`unit ${id} never got into structure ${s}`);
}

/** A side-1 man seated in the house, a hostile west of it, held at full suppression until he breaks. Returns the tick he broke. */
function breakTheHolder(mode: 0 | 1 | 2 | undefined, seed = 1, tap?: (k: 'left' | 'dropped') => void) {
  const w = world(seed, mode, tap);
  const holder = w.sim.spawn(w.rifles, 1, fx.from(24.5), fx.from(10.5));
  garrison(w.sim, holder, w.s);
  const foe = w.sim.spawn(w.rifles, 0, fx.from(14.5), fx.from(10.5)); // west of the house: the north-west exit faces it
  w.sim.debugDisableFirepower(foe);
  let routedAt = -1;
  for (let k = 0; k < ROUT_AFTER_TICKS * 3 && routedAt < 0; k++) {
    w.sim.identifyTo(0, holder);
    w.sim.identifyTo(1, foe);
    w.sim.debugSuppress(holder, SUPP_CAP);
    w.sim.tick();
    if (w.sim.state.routed[holder] === 1) routedAt = k;
  }
  expect(routedAt, 'the garrison never broke').toBeGreaterThanOrEqual(0);
  return { ...w, holder, foe, routedAt };
}

const px = (sim: Sim, id: number): number => sim.state.posX[id] / 65536;

describe('the rout-exit switch (GH-3058)', () => {
  it('OFF is today: the broken man stays seated, and a world that never touched the switch has the same hash as one set to 0', () => {
    const a = breakTheHolder(0);
    const b = breakTheHolder(undefined);
    for (const { sim, holder } of [a, b]) {
      for (let k = 0; k < 6 * TICKS_PER_SECOND; k++) sim.tick();
      expect(sim.state.routed[holder] === 1 || sim.state.garrisonedIn[holder] >= 0).toBe(true);
      expect(sim.state.garrisonedIn[holder]).toBe(a.s);
    }
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  it('mode 1: he leaves by today\'s exit, the north-west tile that faces the hostile, and is no longer seated', () => {
    const { sim, holder, s } = breakTheHolder(1);
    expect(sim.state.garrisonedIn[holder]).toBe(-1);
    expect(sim.structures.alive[s]).toBe(1);
    expect(sim.structures.occupants[s]).toBe(0);
    // He ran from the west hostile, so by now he is east of where he stood; the exit itself is the north-west tile, west of the house.
    sim.tick();
    expect(sim.state.routed[holder]).toBe(1);
  });

  it('mode 1 puts him on the north-west tile, west of the house; mode 2 on the far side, east of it, when the hostile is to the west', () => {
    const at = (mode: 1 | 2): number => {
      const w = world(1, mode);
      const holder = w.sim.spawn(w.rifles, 1, fx.from(24.5), fx.from(10.5));
      garrison(w.sim, holder, w.s);
      const foe = w.sim.spawn(w.rifles, 0, fx.from(14.5), fx.from(10.5));
      w.sim.debugDisableFirepower(foe);
      for (let k = 0; k < ROUT_AFTER_TICKS * 3 && w.sim.state.routed[holder] !== 1; k++) {
        w.sim.identifyTo(0, holder);
        w.sim.identifyTo(1, foe);
        w.sim.debugSuppress(holder, SUPP_CAP);
        w.sim.tick();
      }
      // the tick he broke: the exit tile is where the `garrison` leave event put him
      return px(w.sim, holder);
    };
    expect(at(1)).toBeLessThan(20); // north-west of the footprint (x 20..21): the shooter's side
    expect(at(2)).toBeGreaterThan(22); // east of it: the far side
  });

  it('he does not walk back in: the wish to enter is dropped, and a seat that frees is not taken by a broken man', () => {
    const { sim, holder, s } = breakTheHolder(1);
    for (let k = 0; k < 12 * TICKS_PER_SECOND; k++) {
      sim.identifyTo(1, 0);
      sim.debugSuppress(holder, SUPP_CAP);
      sim.tick();
      expect(sim.state.garrisonedIn[holder], `tick ${k}`).toBe(-1);
    }
    expect(sim.structures.occupants[s]).toBe(0);
  });

  it('a broken man waiting at the door of a full house drops that wish, so a seat that frees is not taken by him (mode 1); OFF lets him in, still routed', () => {
    const enters = (mode: 0 | 1): { in: boolean; routed: boolean } => {
      const w = world(2, mode);
      const a = w.sim.spawn(w.rifles, 1, fx.from(24.5), fx.from(10.5));
      const b = w.sim.spawn(w.rifles, 1, fx.from(24.5), fx.from(11.5));
      garrison(w.sim, a, w.s);
      garrison(w.sim, b, w.s);
      const walker = w.sim.spawn(w.rifles, 1, fx.from(19.5), fx.from(10.5)); // at the door of a full house
      const foe = w.sim.spawn(w.rifles, 0, fx.from(12.5), fx.from(10.5));
      w.sim.debugDisableFirepower(foe);
      w.sim.queueCommand({ kind: 'garrison', ids: [walker], structure: w.s });
      for (let k = 0; k < ROUT_AFTER_TICKS + 20 && w.sim.state.routed[walker] !== 1; k++) {
        w.sim.identifyTo(1, foe);
        w.sim.debugSuppress(walker, SUPP_CAP);
        w.sim.tick();
      }
      expect(w.sim.state.routed[walker], 'the man at the door never broke').toBe(1);
      expect(w.sim.state.garrisonedIn[walker]).toBe(-1);
      // a seat frees: the seated man in the house breaks too under mode 1 (and leaves), or is simply taken away under OFF
      w.sim.debugKill(a);
      let routed = false;
      for (let k = 0; k < 4 * TICKS_PER_SECOND; k++) {
        w.sim.identifyTo(1, foe);
        w.sim.debugSuppress(walker, SUPP_CAP);
        w.sim.tick();
        if (w.sim.state.garrisonedIn[walker] === w.s) routed = w.sim.state.routed[walker] === 1;
      }
      return { in: w.sim.state.garrisonedIn[walker] === w.s, routed };
    };
    expect(enters(0)).toEqual({ in: true, routed: true });
    expect(enters(1)).toEqual({ in: false, routed: false });
  });

  it('the tap is told, once, when a seated man is put out, and not when the switch is off', () => {
    const on: string[] = [];
    breakTheHolder(1, 1, (k) => on.push(k));
    expect(on).toEqual(['left']);
    const off: string[] = [];
    breakTheHolder(0, 1, (k) => off.push(k));
    expect(off).toEqual([]);
  });
});
