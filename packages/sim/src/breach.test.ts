import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';

// An attacker stopped dead against a wall on its way somewhere cuts through it.
// A defender standing in his own compound does not. The gap between those two
// sentences is the whole of this feature, and most of it is in the conditions
// rather than in the firing.

const FENCE = {
  id: 'wall',
  name: 'Compound Wall',
  hp_per_tile: 200,
  garrison_slots: 0,
  rubble_cover: 1,
  low_profile: true,
  standing_cover: 2,
};
/** Same numbers, but garrisonable — a building, which is never breach fodder. */
const HOUSE = { id: 'house', name: 'House', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 2 };
/** Same numbers, but a protected site. */
const SHRINE = {
  id: 'shrine',
  name: 'Shrine',
  hp_per_tile: 200,
  garrison_slots: 0,
  rubble_cover: 1,
  low_profile: true,
  roe_penalty: 30,
};

const RPG: UnitTypeJson = {
  id: 'b_rpg',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.4 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.7 },
  weapons: [
    { id: 'rpg7', type: 'rpg', range_tiles: 5, effective_range_tiles: 4, accuracy: 0.5, penetration: 500, damage: 300, suppression: 40, rof_per_min: 4, can_target: ['ground', 'structure'] },
  ],
};

const RIFLES: UnitTypeJson = {
  id: 'b_inf',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  weapons: [
    { id: 'rifles', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6.4, accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300 },
  ],
};

const MORTAR: UnitTypeJson = {
  id: 'b_mortar',
  role: 'artillery',
  hull: { hp: 300, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [
    { id: 'mortar_82', type: 'mortar', range_tiles: 30, min_range_tiles: 4, effective_range_tiles: 24, accuracy: 0.4, penetration: 20, damage: 200, splash_tiles: 2, suppression: 70, rof_per_min: 3, can_target: ['ground', 'structure'] },
  ],
};

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

/** A wall right across the map at x=16, with no way round it at all. */
function sealed(spec: typeof FENCE | typeof HOUSE | typeof SHRINE = FENCE) {
  const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32 });
  const type = sim.addStructureType(spec);
  const walls: number[] = [];
  for (let y = 0; y < sim.height; y++) walls.push(sim.addStructure(type, [y * sim.width + 16]));
  return { sim, walls };
}

describe('an attacker breaches the wall in its way', () => {
  it('cuts a one-tile hole and walks through it', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });

    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'structureHit')).toBe(true);
    const down = events.filter((e) => e.kind === 'structureDestroyed');
    expect(down.length).toBeGreaterThan(0);

    // A hole, not a demolished run: the neighbours are still standing.
    const holes = walls.filter((w) => sim.structures.alive[w] === 0);
    expect(holes.length).toBeLessThan(walls.length);
    expect(sim.structures.alive[walls[0]]).toBe(1);

    run(sim, 60 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(16);
  });

  it('leaves a garrisonable building alone — that is what killing the men inside is for', () => {
    const { sim } = sealed(HOUSE);
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'structureHit')).toBe(false);
  });

  it('leaves a protected site alone', () => {
    const { sim } = sealed(SHRINE);
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'structureHit')).toBe(false);
  });

  it('never lets a mortar self-initiate: it cannot shoot what it is standing on', () => {
    // min_range 4 against a breach radius of 2.5. Worth pinning, because a
    // mission author reaching for mortars to open a wall will be surprised.
    const { sim } = sealed();
    const mortar = sim.addUnitType(MORTAR);
    const u = sim.spawn(mortar, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'structureHit')).toBe(false);
  });
});

describe('a defender does not cut his own wire', () => {
  it('holding position beside the wall, with an enemy on the far side', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const rifles = sim.addUnitType(RIFLES);
    const defender = sim.spawn(rifles, 0, fx.from(14.5), fx.from(8.5)); // no order at all
    sim.spawn(rpg, 1, fx.from(19.5), fx.from(8.5));

    run(sim, 120 * TICKS_PER_SECOND);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
    expect(sim.state.curStructure[defender]).toBe(-1);
  });

  it('repositioning inside its own compound, with the gate elsewhere', () => {
    // The case that kills the obvious rule. "The wall tile is closer to my goal
    // than I am" is true of the panel beside an open gate, so a unit walking
    // four tiles across its own yard would open fire on its own perimeter.
    const sim = new Sim({ seed: 3, width: 32, height: 24, capacity: 32 });
    const wallType = sim.addStructureType(FENCE);
    const walls: number[] = [];
    // A wall along y=12 with a gate at x=10, and the unit moving across it.
    for (let x = 4; x <= 20; x++) {
      if (x === 10) continue;
      walls.push(sim.addStructure(wallType, [12 * sim.width + x]));
    }
    const rifles = sim.addUnitType(RIFLES);
    const u = sim.spawn(rifles, 0, fx.from(14.5), fx.from(10.5));
    sim.queueCommand({ kind: 'move', ids: [u], x: fx.from(14.5), y: fx.from(15.5) });

    run(sim, 90 * TICKS_PER_SECOND);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
    // and it got there, the long way round through the gate
    expect(fx.toNumber(sim.state.posY[u])).toBeGreaterThan(14);
  });
});

describe('the long way round counts as blocked', () => {
  it('cuts the blind face rather than walking three sides to reach the gate', () => {
    // The regression this exists for: gating the breach on "tried to move and
    // did not" reads as the safe choice and quietly guts the feature, because a
    // man who can walk all the way round a compound to its one gate is never
    // stuck -- he just takes a minute and a half and arrives where the defence
    // is already looking. Nothing ever cuts a wall, and the siege is a queue.
    const sim = new Sim({ seed: 3, width: 32, height: 24, capacity: 32 });
    const wallType = sim.addStructureType(FENCE);
    const walls: number[] = [];
    const X0 = 8, X1 = 24, Y0 = 6, Y1 = 18;
    for (let x = X0; x <= X1; x++) {
      walls.push(sim.addStructure(wallType, [Y0 * sim.width + x]));
      walls.push(sim.addStructure(wallType, [Y1 * sim.width + x]));
    }
    for (let y = Y0 + 1; y < Y1; y++) {
      if (y !== 12 && y !== 13) walls.push(sim.addStructure(wallType, [y * sim.width + X0]));
      walls.push(sim.addStructure(wallType, [y * sim.width + X1]));
    }

    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(16.5), fx.from(4.5)); // north face, gate is west
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(16.5), y: fx.from(12.5) });

    const events = run(sim, 120 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'structureDestroyed')).toBe(true);
    // Through the hole it made, not round through the gate.
    expect(fx.toNumber(sim.state.posY[u])).toBeGreaterThan(6);
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(12);
  });
});

describe('gates stay the main event', () => {
  it('an attacker with an open gate walks through it rather than cutting', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32 });
    const wallType = sim.addStructureType(FENCE);
    const walls: number[] = [];
    for (let y = 0; y < sim.height; y++) {
      if (y === 8 || y === 9) continue; // the gate, dead ahead
      walls.push(sim.addStructure(wallType, [y * sim.width + 16]));
    }
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });

    run(sim, 90 * TICKS_PER_SECOND);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(16);
  });
});

describe('the seat table decides who never cuts a wall by accident (N2)', () => {
  /** The sealed-wall attack from the first test, from either side, under a table. */
  function hits(side: 0 | 1, humanHeld?: readonly [boolean, boolean]): boolean {
    const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32, ...(humanHeld ? { humanHeld } : {}) });
    const wall = sim.addStructureType(FENCE);
    for (let y = 0; y < sim.height; y++) sim.addStructure(wall, [y * sim.width + 16]);
    const u = sim.spawn(sim.addUnitType(RPG), side, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    return run(sim, 90 * TICKS_PER_SECOND).some((e) => e.kind === 'structureHit');
  }

  it("absent, the table is single-player's: side 0 never breaches, side 1 does", () => {
    expect(hits(0)).toBe(false);
    expect(hits(1)).toBe(true);
  });
  it('[true, false] given explicitly reads exactly as absent', () => {
    expect(hits(0, [true, false])).toBe(false);
    expect(hits(1, [true, false])).toBe(true);
  });
  it('a versus room, [true, true]: neither seat breaches', () => {
    expect(hits(0, [true, true])).toBe(false);
    expect(hits(1, [true, true])).toBe(false);
  });
  it('it is the table, not the side number: [false, true] lets side 0 breach and stops side 1', () => {
    expect(hits(0, [false, true])).toBe(true);
    expect(hits(1, [false, true])).toBe(false);
  });
  it('isHumanHeld reads the table; side 2 and anything outside 0..2 are never human-held', () => {
    const sim = new Sim({ seed: 1, width: 4, height: 4, capacity: 4, humanHeld: [false, true] });
    expect([0, 1, 2, 3, -1].map((s) => sim.isHumanHeld(s))).toEqual([false, true, false, false, false]);
    const plain = new Sim({ seed: 1, width: 4, height: 4, capacity: 4 });
    expect([0, 1, 2].map((s) => plain.isHumanHeld(s))).toEqual([true, false, false]);
  });
  it('refuses a table that is not two booleans', () => {
    expect(() => new Sim({ seed: 1, width: 4, height: 4, capacity: 4, humanHeld: [true] as never })).toThrow(/humanHeld/);
    expect(() => new Sim({ seed: 1, width: 4, height: 4, capacity: 4, humanHeld: [1, 0] as never })).toThrow(/humanHeld/);
  });
});

// First-contact audit follow-up: `selectBreachTarget` skipped garrisonable and protected structures but never asked WHO OWNS the wall,
// so a side-1 gun truck stood next to its own side's authored weapons workshop (Wadi Halam V) and razed it in 6 s of a passive run, and an
// ATGM cell did the same to its own field clinic (Beit Sahwan III). A side never cuts a structure its own side owns. A neutral wall, and one
// the other side owns, are still fair game: the breach rule itself is unchanged.
describe('a side never cuts a structure it owns', () => {
  /** One fence tile two tiles east of a side-1 rifleman with no order and nobody else on the map. */
  function lone(owner: number) {
    const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32 });
    const type = sim.addStructureType(FENCE);
    const fence = sim.addStructure(type, [8 * sim.width + 14], { owner });
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(12.5), fx.from(8.5));
    return { sim, fence, u };
  }
  const hits = (events: SimEvent[]): number => events.filter((e) => e.kind === 'structureHit').length;

  it('a stationary unit does not shoot a fence its own side owns (and the fence keeps every hit point)', () => {
    const { sim, fence, u } = lone(1);
    const events = run(sim, 120 * TICKS_PER_SECOND);
    expect(sim.structures.owner[fence]).toBe(1);
    expect(events.some((e) => e.kind === 'fire' && e.shooter === u)).toBe(false);
    expect(hits(events)).toBe(0);
    expect(sim.structures.hp[fence]).toBe(sim.structures.maxHp[fence]);
    expect(sim.state.curStructure[u]).toBe(-1);
  });

  // GH-1907: an idle unit with no goal never cuts anything, whoever owns it. These two were "the breach rule is unchanged" controls
  // while a unit that was never ordered still cut a neutral fence two tiles away; the lead's ruling (30 Nov 2026) retired that, and
  // the goal-holding versions below are the controls now.
  it('GH-1907: the same idle unit does NOT cut the same fence when nobody owns it', () => {
    const { sim, fence, u } = lone(-1);
    const events = run(sim, 120 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'fire' && e.shooter === u)).toBe(false);
    expect(sim.structures.hp[fence]).toBe(sim.structures.maxHp[fence]);
    expect(sim.state.curStructure[u]).toBe(-1);
  });

  it('control: a fence the OTHER side owns is a target like any other work of theirs (selectStructureTarget, not the breach rule)', () => {
    const { sim, fence, u } = lone(0);
    const events = run(sim, 120 * TICKS_PER_SECOND);
    expect(events.some((e) => e.kind === 'fire' && e.shooter === u && e.structure === fence)).toBe(true);
    expect(sim.structures.hp[fence]).toBeLessThan(sim.structures.maxHp[fence]);
  });

  it('a unit sent through a sealed wall its own side owns does not cut it either; one sent through a neutral wall does', () => {
    for (const [owner, cuts] of [[1, false], [-1, true]] as const) {
      const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32 });
      const type = sim.addStructureType(FENCE);
      const walls: number[] = [];
      for (let y = 0; y < sim.height; y++) walls.push(sim.addStructure(type, [y * sim.width + 16], { owner }));
      const rpg = sim.addUnitType(RPG);
      const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
      sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
      const events = run(sim, 90 * TICKS_PER_SECOND);
      expect(hits(events) > 0, `owner ${owner}`).toBe(cuts);
    }
  });

  it('control: a side-0 unit never breaches in single-player (the seat table), whoever owns the fence', () => {
    const sim = new Sim({ seed: 3, width: 32, height: 16, capacity: 32 });
    const type = sim.addStructureType(FENCE);
    const fence = sim.addStructure(type, [8 * sim.width + 14], { owner: -1 });
    const u = sim.spawn(sim.addUnitType(RPG), 0, fx.from(12.5), fx.from(8.5));
    run(sim, 120 * TICKS_PER_SECOND);
    expect(sim.structures.hp[fence]).toBe(sim.structures.maxHp[fence]);
    expect(sim.state.curStructure[u]).toBe(-1);
  });
});

// GH-1907 (the lead's ruling, 30 Nov 2026): the breach rule is for a unit with somewhere to be. A unit that was never given a goal does
// not cut a wall that is merely near it (the opposition in Free play opened by demolishing its own compound), and an aircraft never
// cuts one. Every oracle is a literal: a tile, a hit count, a position.
const HELI: UnitTypeJson = {
  id: 'b_heli',
  role: 'gunship',
  hull: { hp: 640, armor: { front: 45, side: 28, rear: 20 } },
  mobility: { speed_tiles_s: 3.4, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 15, signature: 1.2 },
  weapons: [
    { id: 'chain', type: 'autocannon', range_tiles: 7.5, effective_range_tiles: 6, accuracy: 0.6, penetration: 120, damage: 85, rof_per_min: 625, suppression: 90, can_target: ['ground', 'structure'] },
  ],
};

describe('GH-1907: only a unit with a goal cuts a wall, and an aircraft never does', () => {
  const hitsOn = (events: SimEvent[]): number => events.filter((e) => e.kind === 'structureHit').length;
  const firedAtWall = (events: SimEvent[]): boolean => events.some((e) => e.kind === 'fire' && e.structure !== undefined);

  it('an idle unit with no order, standing against a sealed wall, never fires on it', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(15.5), fx.from(8.5)); // one tile from the wall, no order of any kind
    const events = run(sim, 120 * TICKS_PER_SECOND);
    expect(firedAtWall(events)).toBe(false);
    expect(hitsOn(events)).toBe(0);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
    expect(sim.state.curStructure[u]).toBe(-1);
  });

  it('a unit that was ordered to move and has ARRIVED (no goal left) does not cut the wall beside its stopping place', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(10.5), fx.from(8.5));
    sim.queueCommand({ kind: 'move', ids: [u], x: fx.from(15.5), y: fx.from(8.5) }); // a plain move to the tile against the wall
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(15);
    expect(firedAtWall(events)).toBe(false);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
  });

  it('control: a unit sent THROUGH the wall (a goal beyond it) still cuts it, and walks through', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(hitsOn(events)).toBeGreaterThan(0);
    expect(walls.some((w) => sim.structures.alive[w] === 0)).toBe(true);
  });

  it('control: an attack-mover that has arrived at a blind face it was sent to keeps cutting it ("somebody wants it opened")', () => {
    const { sim, walls } = sealed();
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(10.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) }); // the goal is the tile against the wall
    const events = run(sim, 90 * TICKS_PER_SECOND);
    expect(hitsOn(events)).toBeGreaterThan(0);
    expect(walls.some((w) => sim.structures.hp[w] < sim.structures.maxHp[w])).toBe(true);
  });

  it('a helicopter hovering a tile from a wall, idle, never fires on it', () => {
    const { sim, walls } = sealed();
    const heli = sim.addUnitType(HELI);
    sim.spawn(heli, 1, fx.from(15.5), fx.from(8.5));
    const events = run(sim, 60 * TICKS_PER_SECOND);
    expect(firedAtWall(events)).toBe(false);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
  });

  it('a helicopter holding an attack-move, arrived a tile from the wall, never fires on it (the attack-move half of the idle rule is not enough for a flyer)', () => {
    const { sim, walls } = sealed();
    const heli = sim.addUnitType(HELI);
    const h = sim.spawn(heli, 1, fx.from(10.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [h], x: fx.from(15.5), y: fx.from(8.5) });
    const events = run(sim, 60 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[h])).toBeGreaterThan(14.5); // it got there
    expect(firedAtWall(events)).toBe(false);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
  });

  it('a helicopter sent across the sealed wall flies over it and never fires on it', () => {
    const { sim, walls } = sealed();
    const heli = sim.addUnitType(HELI);
    const h = sim.spawn(heli, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [h], x: fx.from(28.5), y: fx.from(8.5) });
    const events = run(sim, 60 * TICKS_PER_SECOND);
    expect(firedAtWall(events)).toBe(false);
    for (const w of walls) expect(sim.structures.hp[w]).toBe(sim.structures.maxHp[w]);
    expect(fx.toNumber(sim.state.posX[h])).toBeGreaterThan(16);
  });
});
