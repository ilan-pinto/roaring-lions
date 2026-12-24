import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type UnitTypeJson } from './sim';
import { ROUT_AFTER_TICKS, SUPP_CAP } from './tuning';

// GH-3032, characterisation: what dev does today when two enemy sides meet in one building, and when men
// who have broken are standing in one. These are PROPOSAL EVIDENCE, not a rule: each `it` pins a fact the
// lead may rule against (docs/superpowers/specs/2026-12-22-shared-building-design.md). When a rule lands the
// test for the case it changes is rewritten, not deleted: the arm stays, the expectation moves.

const HOUSE = { id: 'sb_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 };

const RIFLE_WEAPON = {
  id: 'rifles', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6.4, accuracy: 0.6,
  penetration: 8, damage: 15, suppression: 50, rof_per_min: 300,
};
const RIFLES: UnitTypeJson = {
  id: 'sb_rifles', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  abilities: ['garrison'],
  weapons: [RIFLE_WEAPON],
};

function world(seed: number) {
  const sim = new Sim({ seed, width: 48, height: 32, capacity: 32 });
  const house = sim.addStructureType(HOUSE);
  const rifles = sim.addUnitType(RIFLES);
  const tiles = [10, 11].flatMap((y) => [20, 21].map((x) => y * sim.width + x));
  const s = sim.addStructure(house, tiles);
  return { sim, rifles, s };
}

/** Order `id` into `s` and tick until it is inside. Throws if it never gets in. */
function garrison(sim: Sim, id: number, s: number): void {
  sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
  for (let k = 0; k < 400; k++) {
    sim.tick();
    if (sim.state.garrisonedIn[id] === s) return;
  }
  throw new Error(`unit ${id} never got into structure ${s}`);
}

describe('two sides in one building (GH-3032, characterisation)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: a side-0 and a side-1 squad both garrison the same house and, in 90 s, shoot only the house`, () => {
      const { sim, rifles, s } = world(seed);
      const mine = sim.spawn(rifles, 0, fx.from(17.5), fx.from(10.5));
      const theirs = sim.spawn(rifles, 1, fx.from(24.5), fx.from(10.5));
      garrison(sim, mine, s);
      garrison(sim, theirs, s);
      expect(sim.state.garrisonedIn[mine]).toBe(s);
      expect(sim.state.garrisonedIn[theirs]).toBe(s); // enterStructure checks seats, not sides
      const hp0 = sim.state.hp[mine] + sim.state.hp[theirs];
      let fires = 0;
      let atHouse = 0;
      for (let k = 0; k < 90 * TICKS_PER_SECOND; k++) {
        sim.identifyTo(0, theirs);
        sim.identifyTo(1, mine);
        for (const e of sim.tick()) {
          if (e.kind !== 'fire' || (e.shooter !== mine && e.shooter !== theirs)) continue;
          fires++;
          if (e.structure === s) atHouse++;
        }
      }
      expect(fires).toBeGreaterThan(0); // they do shoot: at the house they both sit in
      expect(atHouse).toBe(fires); // and every shot is aimed at the building, none at a man
      // Nobody dies and nobody loses a point: a seated man takes no damage from rounds aimed at the house (`applyDamage` returns at once for a garrisoned unit).
      expect(sim.state.alive[mine]).toBe(1);
      expect(sim.state.alive[theirs]).toBe(1);
      expect(sim.state.hp[mine] + sim.state.hp[theirs]).toBe(hp0);
      // Small arms do 1% to a building: the house is still standing after 90 s, and so is everyone's seat in it.
      expect(sim.structures.alive[s]).toBe(1);
      expect(sim.structures.hp[s]).toBeLessThan(sim.structures.maxHp[s]); // ...but it is the one thing they hurt: it falls in about 13 minutes, and a collapse kills everyone seated in it
      expect(sim.state.garrisonedIn[mine]).toBe(s);
      expect(sim.state.garrisonedIn[theirs]).toBe(s);
    });
  }
});

describe('routed men inside a building (GH-3032, characterisation)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: a garrison held at full suppression breaks, and stays inside while routed`, () => {
      const { sim, rifles, s } = world(seed);
      const holder = sim.spawn(rifles, 1, fx.from(24.5), fx.from(10.5));
      garrison(sim, holder, s);
      // A hostile in sight outside, so `startRout` finds something to run from (it would otherwise hold).
      const foe = sim.spawn(rifles, 0, fx.from(14.5), fx.from(10.5));
      sim.debugDisableFirepower(foe);
      let routedAt = -1;
      for (let k = 0; k < ROUT_AFTER_TICKS * 3 && routedAt < 0; k++) {
        sim.identifyTo(0, holder);
        sim.identifyTo(1, foe);
        sim.debugSuppress(holder, SUPP_CAP);
        sim.tick();
        if (sim.state.routed[holder] === 1) routedAt = k;
      }
      expect(routedAt, 'the garrison never broke').toBeGreaterThanOrEqual(0);
      // Routed means "flee": walk the 6-tile rout goal. A man on the ground, at the routed half speed, would be gone in about 7.5 s.
      for (let k = 0; k < 10 * TICKS_PER_SECOND; k++) {
        sim.identifyTo(1, foe);
        sim.debugSuppress(holder, SUPP_CAP);
        sim.tick();
      }
      expect(sim.state.alive[holder]).toBe(1);
      expect(sim.state.routed[holder]).toBe(1);
      expect(sim.state.garrisonedIn[holder]).toBe(s); // startRout never calls leaveStructure
    });
  }
});
