// GH-66 S1 (barriers as a structure variant, docs/design/barriers.md sections 1.1, 2.1, 2.3 and 4).
//
// A barrier is a `per_tile` structure carrying a `barrier` block. `blocks: "wheeled"` writes the new hashed `barrierWheel`
// column instead of `blocked`, so foot crosses and wheels and tracks do not; `resist` multiplies a weapon class's damage
// ON TOP of STRUCT_DAMAGE. Every oracle here is a literal (a tile index, a position, a damage ratio), none read back from
// the code under test. Each rule has a one-line mutation that turns one of these red; they are in the commit message.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';
import { internals, encodeSim, restoreSim } from './snapshot';
import { structureTypeFromJson, WEAPON_CLASS_NAMES, type StructureTypeJson } from './structures';
import { WEAPON_CLASS } from './sim';

/** A Jersey barrier as the catalogue has it: wheeled, low, per tile, shrugging small arms off. */
const JERSEY: StructureTypeJson = {
  id: 'jersey',
  hp_per_tile: 300,
  rubble_cover: 1,
  per_tile: true,
  low_profile: true,
  standing_cover: 2,
  barrier: { blocks: 'wheeled', resist: { small_arms: 0, hmg: 0.2 } },
};
/** The same shape with `blocks: "all"`: what a fence is, plus a resist. */
const FENCE_R = (resist?: Record<string, number>): StructureTypeJson => ({
  id: 'fence_r',
  hp_per_tile: 200,
  rubble_cover: 1,
  per_tile: true,
  low_profile: true,
  standing_cover: 1,
  barrier: { blocks: 'all', ...(resist === undefined ? {} : { resist }) },
});

const FOOT: UnitTypeJson = {
  id: 'b_foot',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  weapons: [],
};
const TRUCK: UnitTypeJson = {
  id: 'b_truck',
  role: 'apc',
  hull: { hp: 800, armor: { front: 30, side: 30, rear: 30 } },
  mobility: { speed_tiles_s: 1.6, wheeled: true },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.8 },
  weapons: [],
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

const W = 32;
const H = 16;

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

/** A line of one-tile barriers right across the map at x = 16: no way round it. */
function sealedWith(spec: StructureTypeJson): { sim: Sim; walls: number[]; type: number } {
  const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
  const type = sim.addStructureType(spec);
  const walls: number[] = [];
  for (let y = 0; y < H; y++) walls.push(sim.addStructure(type, [y * W + 16]));
  return { sim, walls, type };
}

describe('a wheeled barrier: foot crosses, wheels do not', () => {
  it('writes the vehicle column and never the foot mask', () => {
    const { sim } = sealedWith(JERSEY);
    const t = 8 * W + 16;
    expect(sim.blocked[t]).toBe(0);
    expect(sim.blockedVehicle[t]).toBe(1);
    expect(sim.blockedVehicle[8 * W + 15]).toBe(0);
    expect(sim.blockedVehicle).not.toBe(sim.blocked); // its own array from the first wheeled tile
  });

  it('a rifleman walks through the line and a truck is stopped by it', () => {
    const { sim } = sealedWith(JERSEY);
    const foot = sim.addUnitType(FOOT);
    const truck = sim.addUnitType(TRUCK);
    const f = sim.spawn(foot, 0, fx.from(13.5), fx.from(8.5));
    const v = sim.spawn(truck, 0, fx.from(13.5), fx.from(4.5));
    sim.queueCommand({ kind: 'move', ids: [f], x: fx.from(28.5), y: fx.from(8.5) });
    sim.queueCommand({ kind: 'move', ids: [v], x: fx.from(28.5), y: fx.from(4.5) });
    run(sim, 30 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[f])).toBeGreaterThan(27);
    expect(fx.toNumber(sim.state.posX[v])).toBeLessThan(16.5);
  });

  it('a barrier that blocks "all" is the wall it always was: foot is stopped too', () => {
    const { sim } = sealedWith(FENCE_R());
    const foot = sim.addUnitType(FOOT);
    const f = sim.spawn(foot, 0, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'move', ids: [f], x: fx.from(28.5), y: fx.from(8.5) });
    run(sim, 30 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[f])).toBeLessThan(16.5);
    expect(sim.blockedVehicle).toBe(sim.blocked); // no vehicle wall: the masks are still one array
  });

  it('its collapse clears only its own column, and a truck then drives through the gap', () => {
    const { sim, walls } = sealedWith(JERSEY);
    const truck = sim.addUnitType(TRUCK);
    const v = sim.spawn(truck, 0, fx.from(13.5), fx.from(8.5));
    sim.debugDestroyStructure(walls[8]);
    expect(sim.blocked[8 * W + 16]).toBe(0);
    expect(sim.blockedVehicle[8 * W + 16]).toBe(0);
    expect(sim.blockedVehicle[7 * W + 16]).toBe(1); // its neighbours still stand
    sim.queueCommand({ kind: 'move', ids: [v], x: fx.from(28.5), y: fx.from(8.5) });
    run(sim, 30 * TICKS_PER_SECOND);
    expect(fx.toNumber(sim.state.posX[v])).toBeGreaterThan(27);
  });

  it('a cancelled stake (removeStructure) takes the column away too, and leaves the foot mask alone', () => {
    const { sim, walls } = sealedWith(JERSEY);
    sim.removeStructure(walls[3]);
    expect(sim.blockedVehicle[3 * W + 16]).toBe(0);
    expect(sim.blocked[3 * W + 16]).toBe(0);
    expect(sim.blockedVehicle[2 * W + 16]).toBe(1);
    expect(sim.structureAt(16, 3)).toBe(-1);
  });

  it('a boulder under the tile keeps the vehicle mask closed after the barrier falls', () => {
    const { sim, walls } = sealedWith(JERSEY);
    sim.setBoulder(16, 8, true);
    sim.debugDestroyStructure(walls[8]);
    expect(sim.blockedVehicle[8 * W + 16]).toBe(1);
  });
});

describe('the first wheeled barrier staked mid-mission moves a following vehicle onto a vehicle field', () => {
  it('a truck already on its way across an open map finds the one gap in a line raised after it set off', () => {
    const sim = new Sim({ seed: 12, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(JERSEY);
    const truck = sim.addUnitType(TRUCK);
    const v = sim.spawn(truck, 0, fx.from(2.5), fx.from(2.5));
    sim.queueCommand({ kind: 'move', ids: [v], x: fx.from(28.5), y: fx.from(2.5) });
    run(sim, 10); // set off on a FOOT field: there are no boulders, so the vehicle domain collapses onto foot
    expect(sim.blockedVehicle).toBe(sim.blocked);
    for (let y = 0; y < H - 1; y++) sim.addStructure(type, [y * W + 16]); // every row but the last: one gap, 13 tiles away
    expect(sim.blockedVehicle).not.toBe(sim.blocked);
    run(sim, 60 * TICKS_PER_SECOND);
    // on the foot field it left on, the line is open and it drives straight at the wall and stops there; on a vehicle field
    // it routes down to the gap and through it
    expect(fx.toNumber(sim.state.posX[v])).toBeGreaterThan(27);
  });
});

describe('resist multiplies on top of STRUCT_DAMAGE', () => {
  /** The first `structureHit` an RPG gunner's breach draws against a one-tile-thick line of `spec`. */
  function firstHit(spec: StructureTypeJson): number {
    const { sim } = sealedWith(spec);
    const rpg = sim.addUnitType(RPG);
    const u = sim.spawn(rpg, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    for (let i = 0; i < 90 * TICKS_PER_SECOND; i++) {
      for (const e of sim.tick()) if (e.kind === 'structureHit') return e.damage;
    }
    return -1;
  }

  it('a type with no resist takes the damage the table gives', () => {
    expect(firstHit(FENCE_R())).toBe(Math.floor((300 * 65536 * 45875) / 65536)); // 300 x rpg 0.7, in Q16.16
  });

  it('rpg 0.5 takes half of it, to the unit of account, and rpg 0 takes none at all', () => {
    const base = firstHit(FENCE_R());
    expect(firstHit(FENCE_R({ rpg: 0.5 }))).toBe(Math.floor(base / 2));
    expect(firstHit(FENCE_R({ rpg: 0 }))).toBe(-1); // never a structureHit: nothing to break
  });

  it('a class the type does not name is unchanged (he resist leaves an rpg round alone)', () => {
    expect(firstHit(FENCE_R({ he: 0 }))).toBe(firstHit(FENCE_R()));
  });
});

describe('what a wheeled barrier does to sight and cover (it is low, and never occludes)', () => {
  function rays(spec: StructureTypeJson): { across: number; open: number; cover: number } {
    const sim = new Sim({ seed: 13, width: W, height: H, capacity: 8 });
    const type = sim.addStructureType(spec);
    sim.addStructure(type, [8 * W + 16]);
    const self = internals(sim) as unknown as {
      losRay(x0: number, y0: number, x1: number, y1: number): number;
      parapetCover(tx: number, ty: number, px: number, py: number): number;
    };
    // a shooter at x = 20, a target at x = 12, the barrier tile between them on row 8; and the same two on the open row 4
    return {
      across: self.losRay.call(sim, 20, 8, 12, 8),
      open: self.losRay.call(sim, 20, 4, 12, 4),
      // a target in the tile beside the barrier, the shooter on the far side of it
      cover: self.parapetCover.call(sim, fx.from(15.5), fx.from(8.5), fx.from(20.5), fx.from(8.5)),
    };
  }

  it('a sight line across the tile is clear but costs the concealment step a fence costs, and it gives directional cover', () => {
    const j = rays(JERSEY);
    const f = rays(FENCE_R());
    expect(j.open).toBe(0);
    expect(j.across).toBe(1);
    expect(j.across).toBe(f.across); // the same step a fence's tile costs
    expect(j.cover).toBe(2); // standing_cover 2
    expect(f.cover).toBe(1);
  });
});

describe('the deferred fold: nothing moves for a world with no wheeled barrier', () => {
  function plain(withType: boolean): Sim {
    const sim = new Sim({ seed: 14, width: W, height: H, capacity: 8 });
    if (withType) sim.addStructureType(JERSEY); // registered, never raised: every world registers the whole catalogue
    const t = sim.addStructureType(FENCE_R());
    sim.addStructure(t, [3 * W + 3]);
    run(sim, 20);
    return sim;
  }

  it('registering a wheeled type without raising one moves no hash', () => {
    expect(plain(true).hash()).toBe(plain(false).hash());
  });

  it('forcing the gate on is what moves a world that has none (the gate is what keeps it still)', () => {
    const a = plain(false);
    const b = plain(false);
    (internals(b) as { barrierLive: boolean }).barrierLive = true;
    expect(b.hash()).not.toBe(a.hash());
  });

  it('once a wheeled barrier stands, its column is in the hash: one tile flipped, a different digest', () => {
    const { sim: a } = sealedWith(JERSEY);
    const { sim: b } = sealedWith(JERSEY);
    expect(a.hash()).toBe(b.hash());
    (internals(b).barrierWheel as Uint8Array)[1 * W + 1] = 1; // a tile nothing else would tell the two worlds apart by
    expect(b.hash()).not.toBe(a.hash());
  });

  it('a stake-and-collapse replay diverges from one that did not collapse, on the barrier alone', () => {
    const { sim: a, walls } = sealedWith(JERSEY);
    const { sim: b } = sealedWith(JERSEY);
    a.debugDestroyStructure(walls[5]);
    (internals(b).stAlive as Uint8Array)[walls[5]] = 0; // the rows that fold anyway now agree...
    (internals(b).stHp as Int32Array)[walls[5]] = 0;
    (internals(b).structureOfTile as Int32Array)[5 * W + 16] = (internals(a).structureOfTile as Int32Array)[5 * W + 16];
    // ...so what is left to tell them apart is the column, which `a` cleared and `b` did not
    expect((internals(a).barrierWheel as Uint8Array)[5 * W + 16]).toBe(0);
    expect((internals(b).barrierWheel as Uint8Array)[5 * W + 16]).toBe(1);
    expect(a.hash()).not.toBe(b.hash());
  });
});

describe('a snapshot carries the column and the gate', () => {
  it('a world with a collapsed barrier restores into a fresh identical set-up with the same hash and the same column', () => {
    const { sim: a, walls } = sealedWith(JERSEY);
    const foot = a.addUnitType(FOOT);
    a.spawn(foot, 0, fx.from(5.5), fx.from(5.5));
    a.debugDestroyStructure(walls[4]);
    run(a, 40);
    const bytes = encodeSim(a);
    const { sim: b } = sealedWith(JERSEY);
    b.addUnitType(FOOT);
    restoreSim(b, bytes);
    expect(b.hash()).toBe(a.hash());
    expect(Array.from(internals(b).barrierWheel as Uint8Array)).toEqual(Array.from(internals(a).barrierWheel as Uint8Array));
    expect((internals(b).barrierWheel as Uint8Array)[4 * W + 16]).toBe(0);
    expect((internals(b).barrierWheel as Uint8Array)[5 * W + 16]).toBe(1);
    expect((internals(b) as { barrierLive: boolean }).barrierLive).toBe(true);
  });
});

describe('a snapshot with a barrier column the fold would hide is refused (the civFire precedent)', () => {
  function twin(): { source: Sim; target: Sim } {
    const { sim: source } = sealedWith(JERSEY);
    const { sim: target } = sealedWith(JERSEY);
    return { source, target };
  }

  it('a tile set while barrierLive is false: two peers could part unseen, so the restore refuses', () => {
    const { source, target } = twin();
    (internals(source) as { barrierLive: boolean }).barrierLive = false;
    expect(() => restoreSim(target, encodeSim(source))).toThrow(/barrier column set with barrierLive false/);
  });

  it('a column value outside 0..1 is refused', () => {
    const { source, target } = twin();
    (internals(source).barrierWheel as Uint8Array)[3] = 2;
    expect(() => restoreSim(target, encodeSim(source))).toThrow(/is not 0 or 1/);
  });

  it('an honest snapshot of the same world restores', () => {
    const { source, target } = twin();
    expect(() => restoreSim(target, encodeSim(source))).not.toThrow();
  });
});

describe('the barrier block is refused where it makes no sense, by name', () => {
  const bad = (patch: Partial<StructureTypeJson>): (() => unknown) => () => structureTypeFromJson({ ...JERSEY, ...patch }, TICKS_PER_SECOND);

  it('needs per_tile, refuses a gate, and refuses a wheeled barrier that is not low', () => {
    expect(bad({ per_tile: false })).toThrow(/must be per_tile/);
    expect(bad({ gate: { open_radius_tiles: 2 } })).toThrow(/a gate is not a barrier/);
    expect(bad({ low_profile: false })).toThrow(/wheeled barrier must be low_profile/);
  });

  it('refuses a blocks value other than all or wheeled, a class that is not a weapon class, and a multiplier outside 0..2', () => {
    expect(bad({ barrier: { blocks: 'foot' } })).toThrow(/expected "all" or "wheeled"/);
    expect(bad({ barrier: { blocks: 'wheeled', resist: { cannon: 0.5 } } })).toThrow(/"cannon", which is not a weapon class/);
    expect(bad({ barrier: { blocks: 'wheeled', resist: { he: 2.5 } } })).toThrow(/expected 0\.\.2/);
    expect(bad({ barrier: { blocks: 'wheeled', resist: { he: -0.1 } } })).toThrow(/expected 0\.\.2/);
  });

  it('a type with no barrier block parses as it always did', () => {
    const t = structureTypeFromJson({ id: 'plain', hp_per_tile: 100 }, TICKS_PER_SECOND);
    expect(t.barrier).toBe(false);
    expect(structureTypeFromJson(JERSEY, TICKS_PER_SECOND).barrier).toBe(true); // GH-73 B2: the app reads a breach off it
    expect(t.barrierWheeled).toBe(false);
    expect(t.resist).toBeNull();
  });

  it('WEAPON_CLASS_NAMES is the sim\'s own WEAPON_CLASS, in index order', () => {
    const byIndex = Object.entries(WEAPON_CLASS).sort((x, y) => x[1] - y[1]).map(([name]) => name);
    expect([...WEAPON_CLASS_NAMES]).toEqual(byIndex);
  });
});

// GH-73 B1: three of the four gaps the S1 sim-guard read found (sim-and-orders.md, "Known gaps"; the breach scan's, which reads
// `blocked` and so never sees a wheeled barrier, is B6's). Each test is red under the one-line mutation named in the commit.
describe('GH-73 B1: resist is read where fire is chosen (gap 2 in the S1 notes)', () => {
  /** A gunner with a rifle in slot 0 and an RPG in slot 1. */
  const MIXED: UnitTypeJson = {
    ...RPG,
    id: 'b_mixed',
    weapons: [
      { id: 'rifle', type: 'small_arms', range_tiles: 5, effective_range_tiles: 4, accuracy: 0.5, penetration: 5, damage: 30, suppression: 5, rof_per_min: 60, can_target: ['ground', 'structure'] },
      ...(RPG.weapons ?? []),
    ],
  };

  /** Every round fired at a structure in 60 s by a unit attack-moving into the line of `spec`, as `weaponId` -> count. */
  function rounds(spec: StructureTypeJson, unit: UnitTypeJson): Record<string, number> {
    const { sim } = sealedWith(spec);
    const t = sim.addUnitType(unit);
    const u = sim.spawn(t, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    const out: Record<string, number> = {};
    for (let i = 0; i < 60 * TICKS_PER_SECOND; i++) {
      for (const e of sim.tick()) if (e.kind === 'fire' && e.shooter === u && e.target === -1) out[e.weaponId] = (out[e.weaponId] ?? 0) + 1;
    }
    return out;
  }

  it('a rifle the panel shrugs off (small_arms 0) never fires at it; the RPG beside it does', () => {
    const r = rounds(FENCE_R({ small_arms: 0 }), MIXED);
    expect(r.rifle ?? 0).toBe(0);
    expect(r.rpg7 ?? 0).toBeGreaterThan(0);
  });

  it('control: with no resist the rifle fires at the panel too (small arms do 0.01 of their damage to a structure)', () => {
    expect(rounds(FENCE_R(), MIXED).rifle ?? 0).toBeGreaterThan(0);
  });

  it('a unit none of whose weapons hurt the line cuts nothing and fires no round at it', () => {
    expect(rounds(FENCE_R({ rpg: 0 }), RPG)).toEqual({});
  });

  it('it cuts a panel it CAN hurt: a line of rpg-proof panels with one plain panel, off its axis, is cut at the plain one', () => {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const proof = sim.addStructureType(FENCE_R({ rpg: 0 }));
    const plain = sim.addStructureType({ ...FENCE_R(), id: 'fence_plain' });
    const walls: number[] = [];
    for (let y = 0; y < H; y++) walls.push(sim.addStructure(y === 10 ? plain : proof, [y * W + 16]));
    const t = sim.addUnitType(RPG);
    const u = sim.spawn(t, 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(8.5) });
    let hitPlain = false;
    for (let i = 0; i < 60 * TICKS_PER_SECOND && !hitPlain; i++) {
      for (const e of sim.tick()) if (e.kind === 'structureHit' && e.structure === walls[10]) hitPlain = true;
    }
    expect(hitPlain).toBe(true);
  });
});

describe('GH-73 B1: resist is read where a structure is chosen as a target (gap 2, the target filter)', () => {
  /** Rounds an idle side-1 RPG gunner fires in 30 s at a side-0 fence tile of `spec` 3 tiles off: an owned enemy work is a
   *  target in its own right once seen (#277). */
  function roundsAtOwned(spec: StructureTypeJson): number {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 8 });
    const type = sim.addStructureType(spec);
    sim.addStructure(type, [8 * W + 16], { owner: 0 });
    const u = sim.spawn(sim.addUnitType(RPG), 1, fx.from(13.5), fx.from(8.5));
    let n = 0;
    for (let i = 0; i < 30 * TICKS_PER_SECOND; i++) for (const e of sim.tick()) if (e.kind === 'fire' && e.shooter === u && e.target === -1) n++;
    return n;
  }

  it('control: a plain owned fence is shot at', () => {
    expect(roundsAtOwned(FENCE_R())).toBeGreaterThan(0);
  });

  it('an owned fence the RPG cannot hurt (rpg 0) is never chosen', () => {
    expect(roundsAtOwned(FENCE_R({ rpg: 0 }))).toBe(0);
  });
});

describe('GH-73 B1: a snapshot split mid-mission by a staked wheeled barrier restores onto a fresh target (gap 3)', () => {
  const ENGINEER: UnitTypeJson = { ...FOOT, id: 'b_engineer', role: 'engineer', abilities: ['construct'] };
  const JERSEY_RUN: StructureTypeJson = { ...JERSEY, id: 'jersey_run', owner: 0, buildable: { cost: { logistics: 20 }, build_time_s: 2, footprint: [1, 1], run: true } };

  function fresh(): { sim: Sim; type: number; eng: number } {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(JERSEY_RUN);
    const eng = sim.addUnitType(ENGINEER);
    return { sim, type, eng };
  }

  it('the source split when the first tile staked; the target, set up without one, splits on restore and plays on alike', () => {
    const a = fresh();
    const b = a.sim.spawn(a.eng, 0, fx.from(4.5), fx.from(5.5));
    a.sim.queueCommand({ kind: 'construct', ids: [b], structType: a.type, x: 6, y: 5, dir: 0, len: 2 });
    run(a.sim, 30);
    expect((internals(a.sim) as { hasBoulders: boolean }).hasBoulders).toBe(true);
    const target = fresh();
    target.sim.spawn(target.eng, 0, fx.from(4.5), fx.from(5.5));
    expect((internals(target.sim) as { hasBoulders: boolean }).hasBoulders).toBe(false);
    restoreSim(target.sim, encodeSim(a.sim));
    expect(target.sim.hash()).toBe(a.sim.hash());
    expect((internals(target.sim) as { hasBoulders: boolean }).hasBoulders).toBe(true);
    expect(internals(target.sim).blockedVehicleMask).not.toBe(internals(target.sim).blocked);
    run(a.sim, 100);
    run(target.sim, 100);
    expect(target.sim.hash()).toBe(a.sim.hash());
  });
});

describe('GH-73 B1: exitTile never sets a unit down on a wheeled barrier tile (gap 4)', () => {
  it('a Jersey on the first tile of the scan: the exit is the next tile open to wheels as well', () => {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 8 });
    const house = sim.addStructureType({ id: 'b_house', hp_per_tile: 200, garrison_slots: 2 });
    const jersey = sim.addStructureType(JERSEY);
    const s = sim.addStructure(house, [5 * W + 5]);
    sim.addStructure(jersey, [4 * W + 4]); // (4, 4): the top-left neighbour, the scan's first tile
    const self = internals(sim) as unknown as { exitTile(s: number): [number, number] };
    const [x, y] = self.exitTile.call(sim, s);
    expect([fx.toNumber(x), fx.toNumber(y)]).toEqual([5.5, 4.5]);
  });
});

describe('GH-73 B1: the restore split is refused when the vehicle mask is not the target\'s ground', () => {
  it('a source split by boulders (and holding a barrier) onto a target set up without the boulders', () => {
    const { sim: source } = sealedWith(JERSEY);
    source.setBoulder(3, 3, true);
    // sealedWith(JERSEY) splits the source at set-up (its barrierLive is 1); a fresh target with no barrier and no boulder is unsplit.
    const fresh = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    fresh.addStructureType(JERSEY);
    expect((internals(fresh) as { hasBoulders: boolean }).hasBoulders).toBe(false);
    expect(() => restoreSim(fresh, encodeSim(source))).toThrow(/boulders differ/);
  });
});

// GH-73 B6 (known gap 1 in sim-and-orders.md's S1 notes; the design's §2.6 gap 3): the scan and the low-wall ray read
// `barrierWheel` for a unit on the vehicle mask, and only for it. The six mutations in the commit each turn at least one of
// the four rule tests red (the truck that cuts, the team at the face, the truck fighting beyond the line, the man fighting
// beyond a Jersey). The four controls (own-side line, near gap, fence at the face, fence on the ray) hold what the breach
// rule already did; each is red under its own mutation of that rule, also named in the commit.
describe('GH-73 B6: the AI breach scan sees a wheeled barrier, for vehicles only', () => {
  /** A wheeled gun truck: on the vehicle mask, with a recoilless gun that hurts a Jersey (no rpg resist). */
  const GUN_TRUCK: UnitTypeJson = {
    ...TRUCK,
    id: 'b_gun_truck',
    hull: { hp: 900, armor: { front: 30, side: 30, rear: 30 } },
    weapons: RPG.weapons,
  };
  /** The ray's question only shows on a unit with a slot free for the wall while it fights: a gun for the target (ground
   *  only) and a charge thrower for the wall (structures only), so the wall round is not just the target round, later. */
  const SPLIT = (base: UnitTypeJson, id: string): UnitTypeJson => ({
    ...base,
    id,
    weapons: [
      { id: 'mg', type: 'hmg', range_tiles: 8, effective_range_tiles: 6, accuracy: 0.5, penetration: 20, damage: 20, suppression: 10, rof_per_min: 120, can_target: ['ground'] },
      { id: 'charge', type: 'rpg', range_tiles: 5, effective_range_tiles: 4, accuracy: 0.5, penetration: 500, damage: 300, suppression: 40, rof_per_min: 4, can_target: ['structure'] },
    ],
  });
  /** A target nothing here can kill: the rounds that hit it bounce. */
  const ROCK: UnitTypeJson = { ...FOOT, id: 'b_rock', hull: { hp: 4000, armor: { front: 2000, side: 2000, rear: 2000 } } };

  /** A Jersey line at x = 16 from y = 0 to y = 14, open at y = 15 only: going round from y = 2 is ~17 tiles over the
   *  straight line, past the 10-tile slack. Foot crosses it anywhere. */
  function longLine(): { sim: Sim; walls: Set<number> } {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(JERSEY);
    const walls = new Set<number>();
    for (let y = 0; y < H - 1; y++) walls.add(sim.addStructure(type, [y * W + 16]));
    return { sim, walls };
  }

  /** Rounds unit `u` fires at a structure, and hits on the line, over `seconds`. */
  function watch(sim: Sim, u: number, walls: Set<number>, seconds: number): { rounds: number; lineHits: number } {
    let rounds = 0;
    let lineHits = 0;
    for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) {
      for (const e of sim.tick()) {
        if (e.kind === 'fire' && e.shooter === u && e.target === -1) rounds++;
        if (e.kind === 'structureHit' && walls.has(e.structure)) lineHits++;
      }
    }
    return { rounds, lineHits };
  }

  it('an AI gun truck sent across the line, with the gap ~17 tiles out of its way, cuts it', () => {
    const { sim, walls } = longLine();
    const u = sim.spawn(sim.addUnitType(GUN_TRUCK), 1, fx.from(13.5), fx.from(2.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(2.5) });
    const r = watch(sim, u, walls, 30);
    expect(r.rounds).toBeGreaterThan(0);
    expect(r.lineHits).toBeGreaterThan(0);
  });

  it('control: the truck never cuts a line its own side owns, and drives round', () => {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(JERSEY);
    const walls = new Set<number>();
    for (let y = 0; y < H - 1; y++) walls.add(sim.addStructure(type, [y * W + 16], { owner: 1 }));
    const u = sim.spawn(sim.addUnitType(GUN_TRUCK), 1, fx.from(13.5), fx.from(2.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(2.5) });
    expect(watch(sim, u, walls, 40)).toEqual({ rounds: 0, lineHits: 0 });
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(27);
  });

  it('control: with the gap inside the slack (at y = 4, two tiles off its line) the truck drives round and cuts nothing', () => {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(JERSEY);
    const walls = new Set<number>();
    for (let y = 0; y < H; y++) if (y !== 4) walls.add(sim.addStructure(type, [y * W + 16]));
    const u = sim.spawn(sim.addUnitType(GUN_TRUCK), 1, fx.from(13.5), fx.from(2.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(2.5) });
    expect(watch(sim, u, walls, 30)).toEqual({ rounds: 0, lineHits: 0 });
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(27);
  });

  it('an AI RPG team at the same line walks over it and fires nothing at it', () => {
    const { sim, walls } = longLine();
    const u = sim.spawn(sim.addUnitType(RPG), 1, fx.from(13.5), fx.from(2.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(28.5), y: fx.from(2.5) });
    const r = watch(sim, u, walls, 30);
    expect(r).toEqual({ rounds: 0, lineHits: 0 });
    expect(fx.toNumber(sim.state.posX[u])).toBeGreaterThan(27);
  });

  it('an AI RPG team sent to the face of the line (arrived, still attack-moving) does not cut it either', () => {
    const { sim, walls } = longLine();
    const u = sim.spawn(sim.addUnitType(RPG), 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) });
    expect(watch(sim, u, walls, 20)).toEqual({ rounds: 0, lineHits: 0 });
  });

  it('control: the same team at the face of a plain fence line (blocks all) does cut it', () => {
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const type = sim.addStructureType(FENCE_R());
    const walls = new Set<number>();
    for (let y = 0; y < H - 1; y++) walls.add(sim.addStructure(type, [y * W + 16]));
    const u = sim.spawn(sim.addUnitType(RPG), 1, fx.from(13.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) });
    expect(watch(sim, u, walls, 20).lineHits).toBeGreaterThan(0);
  });

  /** From `u`'s first round at `target` on: its rounds at a structure, and hits on `walls`. Before it has seen the target
   *  it has none, and the scan alone decides; the ray only speaks while there is a target. */
  function whileFighting(sim: Sim, u: number, target: number, walls: Set<number>, seconds: number): { atTarget: number; atStructure: number; wallHits: number } {
    let atTarget = 0;
    let atStructure = 0;
    let wallHits = 0;
    for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) {
      for (const e of sim.tick()) {
        if (e.kind === 'fire' && e.shooter === u && e.target === target) atTarget++;
        if (atTarget > 0 && e.kind === 'fire' && e.shooter === u && e.target === -1) atStructure++;
        if (atTarget > 0 && e.kind === 'structureHit' && walls.has(e.structure)) wallHits++;
      }
    }
    return { atTarget, atStructure, wallHits };
  }

  it('a target beyond the line does not distract the truck from cutting it: for wheels the line is a low wall on the ray', () => {
    const { sim, walls } = longLine();
    const u = sim.spawn(sim.addUnitType(SPLIT(TRUCK, 'b_split_truck')), 1, fx.from(13.5), fx.from(8.5));
    const rock = sim.spawn(sim.addUnitType(ROCK), 0, fx.from(18.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) });
    const r = whileFighting(sim, u, rock, walls, 40);
    expect(r.atTarget).toBeGreaterThan(0);
    expect(r.wallHits).toBeGreaterThan(0);
  });

  it('for a man on foot a target beyond a wheeled line is in reach: he fights it, and cuts nothing on the way', () => {
    // A plain fence line at x = 14 behind him (open at y = 15), a Jersey line at x = 16 in front, the target at x = 18.5.
    // The team was sent to where it stands, so it is an attack-mover that has arrived, a breach candidate. Its ray to the
    // target crosses the Jersey only. On foot that is no wall: the target is reachable, so he fights it and the fence
    // within reach behind him is left alone. Were the Jersey a low wall on his ray, he would cut the fence while fighting.
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const fence = sim.addStructureType(FENCE_R());
    const jersey = sim.addStructureType(JERSEY);
    const fences = new Set<number>();
    for (let y = 0; y < H - 1; y++) fences.add(sim.addStructure(fence, [y * W + 14]));
    for (let y = 0; y < H - 1; y++) sim.addStructure(jersey, [y * W + 16]);
    const u = sim.spawn(sim.addUnitType(SPLIT(RPG, 'b_split_team')), 1, fx.from(15.5), fx.from(8.5));
    const rock = sim.spawn(sim.addUnitType(ROCK), 0, fx.from(18.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) });
    const r = whileFighting(sim, u, rock, fences, 40);
    expect(r.atTarget).toBeGreaterThan(0);
    expect({ atStructure: r.atStructure, wallHits: r.wallHits }).toEqual({ atStructure: 0, wallHits: 0 });
  });

  it('control: with a plain fence on the ray instead of the Jersey, the same team cuts a fence while it fights', () => {
    // The ray says the target is walled off, so it is no distraction and the breach goes on: what the Jersey must not do
    // to a man on foot, and what it must do to a truck.
    const sim = new Sim({ seed: 11, width: W, height: H, capacity: 32 });
    const fence = sim.addStructureType(FENCE_R());
    const fences = new Set<number>();
    for (let y = 0; y < H - 1; y++) fences.add(sim.addStructure(fence, [y * W + 14]));
    for (let y = 0; y < H - 1; y++) fences.add(sim.addStructure(fence, [y * W + 16]));
    const u = sim.spawn(sim.addUnitType(SPLIT(RPG, 'b_split_team')), 1, fx.from(15.5), fx.from(8.5));
    const rock = sim.spawn(sim.addUnitType(ROCK), 0, fx.from(18.5), fx.from(8.5));
    sim.queueCommand({ kind: 'attackMove', ids: [u], x: fx.from(15.5), y: fx.from(8.5) });
    const r = whileFighting(sim, u, rock, fences, 40);
    expect(r.atTarget).toBeGreaterThan(0);
    expect(r.wallHits).toBeGreaterThan(0);
  });
});
