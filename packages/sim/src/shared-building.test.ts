import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import { ROUT_AFTER_TICKS, SUPP_CAP } from './tuning';

// GH-3057 (the lead's ruling of 22 Dec 2026, design GH-3032 rule A, docs/superpowers/specs/2026-12-22-shared-building-design.md):
// a man is refused at the door of a house in which a living man of the other side is seated. Own-side and empty houses stay open.
// The routed-man describe below is still a CHARACTERISATION of dev (GH-3058 measures the rout exit separately).

const SHED = { id: 'sb_shed', name: 'Shed', hp_per_tile: 120, garrison_slots: 1, rubble_cover: 1 };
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
  const shed = sim.addStructureType(SHED);
  const rifles = sim.addUnitType(RIFLES);
  const tiles = [10, 11].flatMap((y) => [20, 21].map((x) => y * sim.width + x));
  const s = sim.addStructure(house, tiles);
  return { sim, rifles, s, t: { house, shed } };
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


function open(sim: Sim, house: number, x: number, y: number): number {
  const tiles = [y, y + 1].flatMap((ty) => [x, x + 1].map((tx) => ty * sim.width + tx));
  return sim.addStructure(house, tiles);
}
const goalOf = (sim: Sim, id: number): number => (internals(sim).garrisonGoal as Int32Array)[id];

describe('refuse entry to a held house (GH-3057)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: the second side is refused at the door and stands outside for 90 s; nobody is hurt`, () => {
      const { sim, rifles, s } = world(seed);
      const mine = sim.spawn(rifles, 0, fx.from(17.5), fx.from(10.5));
      const theirs = sim.spawn(rifles, 1, fx.from(24.5), fx.from(10.5));
      garrison(sim, mine, s);
      sim.queueCommand({ kind: 'garrison', ids: [theirs], structure: s }); // the order itself is accepted: no refusal, no hint
      for (let k = 0; k < 90 * TICKS_PER_SECOND; k++) {
        sim.identifyTo(0, theirs);
        sim.identifyTo(1, mine);
        sim.tick();
        expect(sim.state.garrisonedIn[theirs], `tick ${k}`).toBe(-1);
      }
      expect(sim.state.garrisonedIn[mine]).toBe(s);
      expect(goalOf(sim, theirs)).toBe(-1); // no queue at the door
      expect((sim.state.moving as Uint8Array)[theirs]).toBe(0); // and he stands
      expect(sim.state.alive[mine]).toBe(1);
    });
  }

  it('a man at a FULL enemy house does not queue either: the goal is dropped, and he does not walk in when a seat frees', () => {
    const { sim, rifles, t } = world(1);
    const shed = open(sim, t.shed, 20, 10); // one seat
    const a = sim.spawn(rifles, 0, fx.from(17.5), fx.from(10.5));
    const b = sim.spawn(rifles, 1, fx.from(24.5), fx.from(10.5));
    garrison(sim, a, shed);
    sim.queueCommand({ kind: 'garrison', ids: [b], structure: shed });
    for (let k = 0; k < 20 * TICKS_PER_SECOND; k++) sim.tick();
    expect(goalOf(sim, b)).toBe(-1);
    sim.debugKill(a);
    for (let k = 0; k < 5 * TICKS_PER_SECOND; k++) sim.tick();
    expect(sim.state.garrisonedIn[b]).toBe(-1);
  });

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: two enemies reach one EMPTY door in the same tick: the lower id is seated, the other refused`, () => {
      const { sim, rifles, s } = world(seed);
      const lo = sim.spawn(rifles, 0, fx.from(19.5), fx.from(10.5)); // both already AT the door, so both reach the loop on the same tick
      const hi = sim.spawn(rifles, 1, fx.from(22.5), fx.from(10.5));
      sim.queueCommand({ kind: 'garrison', ids: [hi], structure: s });
      sim.queueCommand({ kind: 'garrison', ids: [lo], structure: s });
      for (let k = 0; k < 30 * TICKS_PER_SECOND; k++) sim.tick();
      expect(lo).toBeLessThan(hi);
      expect(sim.state.garrisonedIn[lo]).toBe(s);
      expect(sim.state.garrisonedIn[hi]).toBe(-1);
    });
  }

  it('own-side men share a house, and an emptied house is open to the other side again', () => {
    const { sim, rifles, s } = world(1);
    const a = sim.spawn(rifles, 0, fx.from(17.5), fx.from(10.5));
    const b = sim.spawn(rifles, 0, fx.from(17.5), fx.from(12.5));
    garrison(sim, a, s);
    garrison(sim, b, s);
    expect(sim.state.garrisonedIn[a]).toBe(s);
    expect(sim.state.garrisonedIn[b]).toBe(s);
    sim.debugKill(a);
    sim.debugKill(b);
    const c = sim.spawn(rifles, 1, fx.from(24.5), fx.from(10.5));
    garrison(sim, c, s);
    expect(sim.state.garrisonedIn[c]).toBe(s);
  });

  it('a refused man of a spread order walks to the nearest open house in reach, and is seated there', () => {
    const { sim, rifles, t, s } = world(1);
    const other = open(sim, t.house, 28, 10); // 8 tiles east, inside SPREAD_REACH
    const holder = sim.spawn(rifles, 1, fx.from(19.5), fx.from(10.5)); // at the first house's door: seats first
    const walker = sim.spawn(rifles, 0, fx.from(14.5), fx.from(10.5));
    sim.debugDisableFirepower(walker); // a man under fire or with a target halts; this test is about where he walks
    sim.debugDisableFirepower(holder);
    sim.queueCommand({ kind: 'garrison', ids: [holder], structure: s });
    sim.queueCommand({ kind: 'garrison', ids: [walker], structure: s, spread: true });
    for (let k = 0; k < 60 * TICKS_PER_SECOND; k++) sim.tick();
    expect(sim.state.garrisonedIn[holder]).toBe(s);
    expect(sim.state.garrisonedIn[walker]).toBe(other);
  });

  it('a refused man of a spread order with NO open house in reach stands outside', () => {
    const { sim, rifles, s } = world(1);
    const holder = sim.spawn(rifles, 1, fx.from(19.5), fx.from(10.5));
    const walker = sim.spawn(rifles, 0, fx.from(14.5), fx.from(10.5));
    sim.queueCommand({ kind: 'garrison', ids: [holder], structure: s });
    sim.queueCommand({ kind: 'garrison', ids: [walker], structure: s, spread: true });
    for (let k = 0; k < 60 * TICKS_PER_SECOND; k++) sim.tick();
    expect(sim.state.garrisonedIn[holder]).toBe(s);
    expect(sim.state.garrisonedIn[walker]).toBe(-1);
    expect(goalOf(sim, walker)).toBe(-1);
    expect((sim.state.moving as Uint8Array)[walker]).toBe(0);
    expect((internals(sim).spreadGoal as Uint8Array)[walker]).toBe(0);
  });

  it('the order is NOT refused before the door: well short of it the goal stands and he is still walking', () => {
    const { sim, rifles, s } = world(1);
    const holder = sim.spawn(rifles, 1, fx.from(19.5), fx.from(10.5));
    const walker = sim.spawn(rifles, 0, fx.from(2.5), fx.from(10.5)); // 17 tiles away
    sim.debugDisableFirepower(walker);
    sim.debugDisableFirepower(holder);
    sim.queueCommand({ kind: 'garrison', ids: [holder], structure: s });
    for (let k = 0; k < 60; k++) sim.tick(); // holder seated, walker has not yet arrived
    sim.queueCommand({ kind: 'garrison', ids: [walker], structure: s });
    for (let k = 0; k < 2 * TICKS_PER_SECOND; k++) sim.tick();
    expect(sim.state.garrisonedIn[holder]).toBe(s);
    expect(goalOf(sim, walker)).toBe(s);
    expect((sim.state.moving as Uint8Array)[walker]).toBe(1);
  });

  it('a queued leg is cleared when he is refused', () => {
    const { sim, rifles, s } = world(1);
    const holder = sim.spawn(rifles, 1, fx.from(19.5), fx.from(10.5));
    const walker = sim.spawn(rifles, 0, fx.from(14.5), fx.from(10.5));
    sim.debugDisableFirepower(walker);
    sim.debugDisableFirepower(holder);
    sim.queueCommand({ kind: 'garrison', ids: [holder], structure: s });
    sim.queueCommand({ kind: 'garrison', ids: [walker], structure: s });
    sim.queueCommand({ kind: 'move', ids: [walker], x: fx.from(14.5), y: fx.from(20.5), append: true } as never);
    for (let k = 0; k < 40 * TICKS_PER_SECOND; k++) sim.tick();
    expect(sim.state.garrisonedIn[walker]).toBe(-1);
    expect(goalOf(sim, walker)).toBe(-1);
    expect((internals(sim).wpCount as Uint8Array)[walker]).toBe(0);
  });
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
