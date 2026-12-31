// GH-73 B1 (sited fortification, docs/superpowers/specs/2026-12-20-sited-fortification-design.md §2.1-§2.4 and §3): a run is a
// line of one-tile works laid a tile at a time from a cursor, and the anchor seal refuses any work that would cut two of the
// mission's anchors apart, on the foot mask and on the vehicle mask. Every oracle here is a literal (a tile, a count, a reason),
// never read back from the code under test. Each rule has a one-line mutation that turns one of these red; they are listed in
// the commit message.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim } from './snapshot';
import type { StructureTypeJson } from './structures';

const W = 16;
const H = 10;

/** Wire: stops men and wheels, a tile at a time. build_time_s 2: buildStep trunc(65536 / 40) = 1638, so one builder at rate 1
 *  finishes a tile in ceil(65536 / 1638) = 41 ticks of work. */
const WIRE: StructureTypeJson = {
  id: 'r_wire', name: 'Wire', hp_per_tile: 100, rubble_cover: 0, per_tile: true, low_profile: true, owner: 0,
  barrier: { blocks: 'all' },
  buildable: { cost: { logistics: 10 }, build_time_s: 2, footprint: [1, 1], run: true },
};
/** A Jersey line: stops wheels only. */
const JERSEY: StructureTypeJson = {
  id: 'r_jersey', name: 'Jersey', hp_per_tile: 300, rubble_cover: 1, per_tile: true, low_profile: true, owner: 0,
  barrier: { blocks: 'wheeled' },
  buildable: { cost: { logistics: 20 }, build_time_s: 2, footprint: [1, 1], run: true },
};
/** A 2x2 footprint work, as the medic station. */
const MEDIC: StructureTypeJson = {
  id: 'r_medic', name: 'Medic', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: 0,
  buildable: { cost: { logistics: 250 }, build_time_s: 20, footprint: [2, 2] },
};
const HOUSE: StructureTypeJson = { id: 'r_house', name: 'House', hp_per_tile: 100 };

const ENGINEER: UnitTypeJson = {
  id: 'r_engineer', role: 'engineer',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
  weapons: [],
  abilities: ['construct'],
};

interface World { sim: Sim; wire: number; jersey: number; medic: number; house: number; eng: number }

function world(w = W, h = H): World {
  const sim = new Sim({ seed: 0x73, width: w, height: h, capacity: 32 });
  return {
    sim,
    wire: sim.addStructureType(WIRE),
    jersey: sim.addStructureType(JERSEY),
    medic: sim.addStructureType(MEDIC),
    house: sim.addStructureType(HOUSE),
    eng: sim.addUnitType(ENGINEER),
  };
}

const at = (n: number): number => fx.from(n);

/** A wall down column x = 8 with a gap at rows 4, 5 and 6, and an anchor either side of it at (2, 5) and (13, 5). */
function gapped(w: World): void {
  for (let y = 0; y < H; y++) if (y < 4 || y > 6) w.sim.setBlocked(8, y, true);
  w.sim.setSealAnchors([[2, 5], [13, 5]]);
}

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

/** Tick until an event of `kind` (or `limit`); returns every event seen, the matching one last. */
function until(sim: Sim, kind: SimEvent['kind'], limit = 600): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < limit; i++) {
    const ev = sim.tick();
    out.push(...ev);
    if (ev.some((e) => e.kind === kind)) return out;
  }
  throw new Error(`no ${kind} in ${limit} ticks`);
}

const tile = (x: number, y: number): number => y * W + x;

describe('a run is laid a tile at a time from its cursor', () => {
  it('stakes ONE tile at a time: the tiles ahead of the cursor stay open ground while the cursor tile is built', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 3 });
    // The builder stands within build range of (5, 5), so the site is queued and its cursor tile staked on the first tick.
    const first = until(w.sim, 'constructStaked');
    expect(first).toContainEqual(expect.objectContaining({ kind: 'constructQueued', x: 5, y: 5, dir: 0, len: 3, joined: false }));
    expect(w.sim.tickCount).toBe(1);
    // The cursor tile (5, 5) is a structure; (6, 5) and (7, 5) are not, yet.
    expect(w.sim.structureAt(5, 5)).toBeGreaterThanOrEqual(0);
    expect(w.sim.structureAt(6, 5)).toBe(-1);
    expect(w.sim.structureAt(7, 5)).toBe(-1);
    const blocked = internals(w.sim).blocked as Uint8Array;
    expect(blocked[tile(5, 5)]).toBe(1);
    expect(blocked[tile(6, 5)]).toBe(0);
    expect(blocked[tile(7, 5)]).toBe(0);
    expect(w.sim.works.cursor[0]).toBe(0);
  });

  it('completes each tile in order (cursor 0, 1, 2), then ends the run complete with nothing unstaked', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 3 });
    const ev = until(w.sim, 'runEnded', 1200);
    const tiles = ev.filter((e) => e.kind === 'constructTileComplete');
    expect(tiles.map((e) => (e.kind === 'constructTileComplete' ? e.cursor : -1))).toEqual([0, 1, 2]);
    const end = ev[ev.length - 1];
    expect(end).toMatchObject({ kind: 'runEnded', site: 0, cursor: 3, len: 3, reason: 'complete', unstaked: 0 });
    expect(ev.some((e) => e.kind === 'structureComplete')).toBe(false);
    for (const x of [5, 6, 7]) {
      const s = w.sim.structureAt(x, 5);
      expect(s, `tile (${x}, 5)`).toBeGreaterThanOrEqual(0);
      expect(w.sim.structures.progress[s]).toBe(65536);
    }
    expect(w.sim.works.alive[0]).toBe(0);
  });

  it('runs west and north from the origin too (dir 2 and 3)', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(12.5), at(2.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 11, y: 8, dir: 3, len: 2 });
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 11, y: 1, dir: 2, len: 2 });
    const ev = run(w.sim, 1);
    expect(ev.filter((e) => e.kind === 'constructQueued')).toHaveLength(2);
    // A tile of the second (west) run, (10, 1), is pending; a tile of the first (north), (11, 7), is pending.
    expect(w.sim.placementReason(w.wire, 10, 1, 0, 0, 1)).toBe('overlap');
    expect(w.sim.placementReason(w.wire, 11, 7, 0, 0, 1)).toBe('overlap');
    expect(w.sim.placementReason(w.wire, 11, 6, 0, 0, 1)).toBe(null);
  });

  it('a cancel mid-run takes the cursor tile down, keeps the finished ones, and reports the unstaked tail', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 4 });
    until(w.sim, 'constructTileComplete', 600);
    until(w.sim, 'constructStaked', 200); // the cursor tile, (6, 5), is staked
    const cursorTile = w.sim.structureAt(6, 5);
    expect(cursorTile).toBeGreaterThanOrEqual(0);
    w.sim.queueCommand({ kind: 'cancelConstruct', site: 0 });
    const ev = run(w.sim, 1);
    const end = ev.find((e) => e.kind === 'runEnded');
    // len 4, cursor 1 (tile 0 done), tile 1 staked: tiles 2 and 3 never staked.
    expect(end).toMatchObject({ kind: 'runEnded', reason: 'cancelled', cursor: 1, len: 4, unstaked: 2, structure: cursorTile });
    expect(w.sim.structureAt(5, 5)).toBeGreaterThanOrEqual(0); // the finished tile stands
    expect(w.sim.structureAt(6, 5)).toBe(-1); // the cursor tile is taken down
    expect(ev.some((e) => e.kind === 'constructCancelled')).toBe(false);
  });

  it('a malformed shape is dropped silently: a footprint work with a len, a run of 0 or 13, a dir of 4', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.medic, x: 5, y: 5, len: 2 });
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 0 });
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 13 });
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 4, len: 2 });
    const ev = run(w.sim, 1);
    expect(ev.filter((e) => e.kind === 'constructQueued' || e.kind === 'constructRefused')).toEqual([]);
    expect(w.sim.works.alive[0]).toBe(0);
  });
});

describe('a staked run still holds its unstaked tiles', () => {
  it('a tile past the staked cursor reads overlap to another placement', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 5, y: 5, dir: 0, len: 3 });
    until(w.sim, 'constructStaked');
    expect(w.sim.placementReason(w.wire, 6, 5, 0, 1, 1)).toBe('overlap');
    expect(w.sim.placementReason(w.wire, 7, 5, 0, 1, 1)).toBe('overlap');
    expect(w.sim.placementReason(w.wire, 8, 5, 0, 1, 1)).toBe(null);
  });
});

describe('a broken builder', () => {
  it('is not marched back to the line when its partner finishes a tile; once rallied, the next tile takes him on again', () => {
    const w = world(40, 10);
    const a = w.sim.spawn(w.eng, 0, at(3.5), at(5.5));
    const b = w.sim.spawn(w.eng, 0, at(30.5), at(5.5));
    const p = internals(w.sim) as unknown as { posX: Int32Array; routed: Uint8Array; moving: Uint8Array; goalX: Int32Array };
    // Pinned until it breaks, with no enemy known: a broken unit then holds where it is.
    for (let i = 0; i < 400 && p.routed[b] === 0; i++) {
      w.sim.debugSuppress(b, at(1));
      w.sim.tick();
    }
    expect(p.routed[b]).toBe(1);
    const x = p.posX[b];
    w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wire, x: 5, y: 5, dir: 0, len: 12 });
    w.sim.tick();
    (internals(w.sim) as unknown as { buildSite: Int32Array }).buildSite[b] = 0; // broken after he was put on the line
    for (let i = 0, done = 0; i < 600 && done < 2; i++) {
      w.sim.debugSuppress(b, at(1));
      if (w.sim.tick().some((e) => e.kind === 'constructTileComplete')) done++;
      expect(p.moving[b], `tick ${i}`).toBe(0);
    }
    expect(p.routed[b]).toBe(1);
    expect(p.posX[b]).toBe(x);
    until(w.sim, 'rallied');
    expect(until(w.sim, 'constructTileComplete').some((e) => e.kind === 'runEnded')).toBe(false);
    expect(p.moving[b]).toBe(1);
    expect(p.goalX[b] >> 16).toBeLessThan(18);
  });
});

describe('the anchor seal (design §2.3)', () => {
  it('refuses a wire run that closes the last gap between two anchors, and allows one that leaves a tile', () => {
    const w = world();
    gapped(w);
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 3)).toBe('seals_passage');
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 2)).toBe(null);
    expect(w.sim.placementReason(w.wire, 8, 6, 0, 3, 3)).toBe('seals_passage'); // the same line, laid north from its far end
  });

  it('with fewer than two anchors nothing seals: the anchors, not the line, decide it', () => {
    const w = world();
    for (let y = 0; y < H; y++) if (y < 4 || y > 6) w.sim.setBlocked(8, y, true);
    w.sim.setSealAnchors([[2, 5]]);
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 3)).toBe(null);
  });

  it('two anchors on the SAME side of the line are not cut apart by it', () => {
    const w = world();
    for (let y = 0; y < H; y++) if (y < 4 || y > 6) w.sim.setBlocked(8, y, true);
    w.sim.setSealAnchors([[2, 5], [4, 1]]);
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 3)).toBe(null);
  });

  it('a Jersey run (wheels only) closing the gap is refused on the VEHICLE mask', () => {
    const w = world();
    gapped(w);
    expect(w.sim.placementReason(w.jersey, 8, 4, 0, 1, 3)).toBe('seals_passage');
    expect(w.sim.placementReason(w.jersey, 8, 4, 0, 1, 2)).toBe(null);
  });

  it('a wire run that leaves only a boulder tile open (men cross, wheels do not) is refused on the vehicle mask', () => {
    const w = world();
    gapped(w);
    w.sim.setBoulder(8, 6, true);
    // Foot: (8, 6) is open, so men still pass. Wheels: the boulder is a wall, so the run would cut the anchors apart.
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 2)).toBe('seals_passage');
  });

  it('a wire run that leaves only a Jersey tile open (men cross, wheels do not) is refused on the vehicle mask', () => {
    const w = world();
    gapped(w);
    w.sim.addStructure(w.jersey, [tile(8, 6)]);
    expect((internals(w.sim).blocked as Uint8Array)[tile(8, 6)]).toBe(0); // men cross a Jersey tile
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 1, 2)).toBe('seals_passage');
  });

  it('a Jersey run is NOT asked the foot mask: a wire tile in the gap and a Jersey run beside it leave men a way through', () => {
    const w = world();
    gapped(w);
    // Foot-only gap: (8, 6) a boulder (men pass), (8, 4) and (8, 5) open. A Jersey run over (8, 4)-(8, 5) closes the vehicle
    // map (the boulder already closed (8, 6) to wheels): refused on wheels, whatever the foot mask says.
    w.sim.setBoulder(8, 6, true);
    expect(w.sim.placementReason(w.jersey, 8, 4, 0, 1, 2)).toBe('seals_passage');
    // With the boulder gone, the same Jersey run leaves (8, 6) open to both: allowed.
    w.sim.setBoulder(8, 6, false);
    expect(w.sim.placementReason(w.jersey, 8, 4, 0, 1, 2)).toBe(null);
  });

  it('a crossing only men can use is the FOOT mask\'s: wire over it is refused, a Jersey run (wheels only) is not', () => {
    const w = world();
    // Two walls, x = 8 and x = 10, each with one gap at row 4; the gap at x = 10 is a boulder (men cross, wheels do not), so
    // the anchors are joined on foot and already apart on wheels.
    for (let y = 0; y < H; y++) {
      if (y !== 4) w.sim.setBlocked(8, y, true);
      if (y !== 4) w.sim.setBlocked(10, y, true);
    }
    w.sim.setBoulder(10, 4, true);
    w.sim.setSealAnchors([[2, 5], [13, 5]]);
    expect(w.sim.placementReason(w.wire, 8, 4, 0, 0, 1)).toBe('seals_passage');
    expect(w.sim.placementReason(w.jersey, 8, 4, 0, 0, 1)).toBe(null);
  });

  it('a run pending (accepted, unstaked) counts: a second run that closes the rest of the gap is refused', () => {
    const w = world();
    gapped(w);
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(1.5)); // far: the first run stays pending
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 8, y: 4, dir: 1, len: 2 });
    run(w.sim, 1);
    expect(w.sim.works.alive[0]).toBe(1);
    expect(w.sim.placementReason(w.wire, 8, 6, 0, 0, 1)).toBe('seals_passage');
  });

  it('a pending 2x2 counts too: a run that closes the rest of the gap beside it is refused before the 2x2 stakes', () => {
    const w = world();
    gapped(w);
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(1.5)); // far: the 2x2 stays pending
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.medic, x: 8, y: 4 }); // rows 4-5 of the gap; row 6 stays open
    run(w.sim, 1);
    expect(w.sim.works.alive[0]).toBe(1);
    expect(w.sim.works.structure[0]).toBe(-1);
    expect(w.sim.placementReason(w.wire, 8, 6, 0, 0, 1)).toBe('seals_passage');
    expect(w.sim.placementReason(w.wire, 5, 6, 0, 0, 1)).toBe(null); // nowhere near the gap
  });

  it('anchors snap to the nearest open tile of each mask, and one closed on both is skipped and counted', () => {
    const w = world();
    w.sim.setBlocked(3, 3, true);
    w.sim.setBoulder(5, 5, true);
    w.sim.setSealAnchors([[3, 3], [5, 5], [1, 1]]);
    const a = w.sim.sealAnchors;
    // (3, 3) is closed on both masks: each snaps to an open neighbour. (5, 5) is open on foot and snaps on wheels.
    expect(a.foot[0]).not.toBe(tile(3, 3));
    expect(a.vehicle[0]).not.toBe(tile(3, 3));
    expect(a.foot[1]).toBe(tile(5, 5));
    expect(a.vehicle[1]).not.toBe(tile(5, 5));
    expect(a.foot[2]).toBe(tile(1, 1));
    expect(a.vehicle[2]).toBe(tile(1, 1));
    expect(a.skipped).toBe(0);
  });

  it('setSealAnchors is set-up only, and a tile off the map throws', () => {
    const w = world();
    expect(() => w.sim.setSealAnchors([[16, 0]])).toThrow(/not a tile/);
    run(w.sim, 1);
    expect(() => w.sim.setSealAnchors([[1, 1]])).toThrow(/setup-only/);
  });
});

describe('a footprint work under runLive (GH-66 Q8)', () => {
  /** The gap of rows 4-6 at x = 8 with a boulder on (8, 6): a 2x2 over (8, 4)-(9, 5) leaves men the boulder row and closes it
   *  to wheels. Its own local seal is a foot test, which passes. */
  function medicWorld(): World {
    const w = world();
    gapped(w);
    w.sim.setBoulder(8, 6, true);
    return w;
  }

  it('before any run: the 2x2 that closes the vehicle map is allowed, as on dev', () => {
    const w = medicWorld();
    expect(w.sim.placementReason(w.medic, 8, 4, 0)).toBe(null);
  });

  it('once a run is accepted anywhere, the same 2x2 is refused on the vehicle mask', () => {
    const w = medicWorld();
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(8.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 1, y: 0, dir: 0, len: 2 });
    run(w.sim, 1);
    expect(w.sim.placementReason(w.medic, 8, 4, 0)).toBe('seals_passage');
    expect(w.sim.placementReason(w.medic, 10, 1, 0)).toBe(null); // nowhere near the gap
  });
});

describe('structure ids: a run holds one for every unstaked tile (GH-1798)', () => {
  /** 254 houses on a 32x16 map (rows 0-7, less two tiles): two structure ids left of MAX_STRUCTURES 256. */
  function nearlyFull(): World & { b: number } {
    const w = world(32, 16);
    let n = 0;
    for (let t = 0; t < 32 * 8 && n < 254; t++, n++) w.sim.addStructure(w.house, [t]);
    expect(w.sim.structureCount).toBe(254);
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(15.5)); // far from row 12: the runs stay pending
    return { ...w, b };
  }

  it('a run longer than the ids left is refused whole (no_structure_slot); one that fits is queued', () => {
    const w = nearlyFull();
    w.sim.queueCommand({ kind: 'construct', ids: [w.b], structType: w.wire, x: 10, y: 12, dir: 0, len: 3 });
    expect(run(w.sim, 1)).toContainEqual(expect.objectContaining({ kind: 'constructRefused', reason: 'no_structure_slot', len: 3 }));
    w.sim.queueCommand({ kind: 'construct', ids: [w.b], structType: w.wire, x: 10, y: 12, dir: 0, len: 2 });
    expect(run(w.sim, 1)).toContainEqual(expect.objectContaining({ kind: 'constructQueued', len: 2 }));
  });

  it('a pending run of 2 holds both ids: a further one-tile request is refused', () => {
    const w = nearlyFull();
    w.sim.queueCommand({ kind: 'construct', ids: [w.b], structType: w.wire, x: 10, y: 12, dir: 0, len: 2 });
    run(w.sim, 1);
    w.sim.queueCommand({ kind: 'construct', ids: [w.b], structType: w.wire, x: 20, y: 12, dir: 0, len: 1 });
    expect(run(w.sim, 1)).toContainEqual(expect.objectContaining({ kind: 'constructRefused', reason: 'no_structure_slot', x: 20 }));
  });
});

describe('the run block folds into hash() behind runLive', () => {
  /** A run of 3, its first tile done, so every run column holds something. */
  function laid(): World {
    const w = world();
    gapped(w);
    const b = w.sim.spawn(w.eng, 0, at(3.5), at(2.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 4, y: 2, dir: 0, len: 3 });
    until(w.sim, 'constructTileComplete');
    return w;
  }

  for (const [name, poke] of [
    ['siteCursor', (p: Record<string, unknown>) => ((p.siteCursor as Uint8Array)[0] += 1)],
    ['siteLen', (p: Record<string, unknown>) => ((p.siteLen as Uint8Array)[0] += 1)],
    ['siteDir', (p: Record<string, unknown>) => ((p.siteDir as Int8Array)[0] = 1)],
    ['sealAnchorTile', (p: Record<string, unknown>) => ((p.sealAnchorTile as Int32Array)[1] += 1)],
    ['sealAnchorSkipped', (p: Record<string, unknown>) => (p.sealAnchorSkipped = 7)],
  ] as const) {
    it(`a change to ${name} alone changes the hash`, () => {
      const w = laid();
      const before = w.sim.hash();
      poke(internals(w.sim));
      expect(w.sim.hash()).not.toBe(before);
    });
  }

  it('a world with no run accepted does not fold the block: the same pokes leave the hash', () => {
    const w = world();
    gapped(w);
    run(w.sim, 3);
    const before = w.sim.hash();
    const p = internals(w.sim);
    (p.siteCursor as Uint8Array)[0] = 1;
    (p.sealAnchorTile as Int32Array)[1] += 1;
    expect(w.sim.hash()).toBe(before);
  });
});

describe('a run type is refused at registration unless it is per_tile with a [1, 1] footprint', () => {
  it('names the rule it breaks', () => {
    const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    const { barrier: _b, ...plain } = WIRE;
    void _b;
    expect(() => sim.addStructureType({ ...plain, id: 'r_bad1', per_tile: false })).toThrow(/per_tile/);
    expect(() => sim.addStructureType({ ...WIRE, id: 'r_bad2', buildable: { cost: { logistics: 10 }, build_time_s: 2, footprint: [2, 1], run: true } })).toThrow(/\[1, 1\]|1x1|footprint/);
    expect(() => sim.addStructureType({ ...WIRE, id: 'r_ok' })).not.toThrow();
  });
});

describe('a snapshot with a run the sim could not hold is refused', () => {
  function pending(): World {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(8.5));
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wire, x: 10, y: 1, dir: 0, len: 4 });
    run(w.sim, 1);
    return w;
  }
  function target(): Sim {
    const t = world();
    t.sim.spawn(t.eng, 0, at(1.5), at(8.5));
    return t.sim;
  }

  it('control: the honest snapshot restores and hashes alike', () => {
    const w = pending();
    const t = target();
    restoreSim(t, encodeSim(w.sim));
    expect(t.hash()).toBe(w.sim.hash());
  });

  it('a run whose far end leaves the map (it would wrap onto the next row)', () => {
    const w = pending();
    (internals(w.sim).siteX as Int32Array)[0] = W - 2; // 4 tiles east from x = 14 end at x = 17
    expect(() => restoreSim(target(), encodeSim(w.sim))).toThrow(/leaves the map/);
  });

  it('a footprint work whose far corner leaves the map (its origin alone is on it)', () => {
    const w = world();
    const b = w.sim.spawn(w.eng, 0, at(1.5), at(1.5)); // far: the 2x2 stays pending
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.medic, x: 8, y: 4 });
    run(w.sim, 1);
    expect(w.sim.works.alive[0]).toBe(1);
    restoreSim(target(), encodeSim(w.sim)); // control
    (internals(w.sim).siteX as Int32Array)[0] = W - 1; // a 2x2 at the last column ends one column past it
    expect(() => restoreSim(target(), encodeSim(w.sim))).toThrow(/leaves the map/);
  });

  it('a free row that still holds a run shape', () => {
    const w = pending();
    (internals(w.sim).siteLen as Uint8Array)[3] = 2;
    expect(() => restoreSim(target(), encodeSim(w.sim))).toThrow(/free row with a run's shape/);
  });
});
