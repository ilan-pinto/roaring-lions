// GH-2957 (part of GH-73): a drag line may not shut one of the player's OWN ground units in a dead end. `fortify` refuses such a
// piece; a run skipped that check from B1 on, and the anchor seal knows the mission's anchors and no units. Judged for each
// unit by what it can cross, asked at placement and again as each tile stakes. Every oracle is a literal tile, reason or count.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import type { StructureTypeJson } from './structures';

const W = 20;
const H = 20;
const run1 = (id: string, blocks: 'all' | 'wheeled'): StructureTypeJson => ({
  id, name: id, hp_per_tile: 300, rubble_cover: 0, per_tile: true, low_profile: true, owner: 0, barrier: { blocks },
  buildable: { cost: { logistics: 10 }, build_time_s: 2, footprint: [1, 1], run: true },
});
const unit = (id: string, role: UnitTypeJson['role'], extra: Partial<UnitTypeJson> = {}): UnitTypeJson => ({
  id, role, hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 3 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 }, weapons: [], ...extra,
});
/** The D9's own footprint: 1.46 tiles wide, so its body overlaps a tile beside it wherever it stands. */
const DOZER = unit('s_dozer', 'mbt', {
  abilities: ['construct'],
  mobility: { speed_tiles_s: 3, footprint: { half_length_tiles: 1.14, half_width_tiles: 0.73 } },
});

function world() {
  const sim = new Sim({ seed: 0x2957, width: W, height: H, capacity: 16 });
  return {
    sim,
    wall: sim.addStructureType(run1('s_wall', 'all')),
    jersey: sim.addStructureType(run1('s_jersey', 'wheeled')),
    medic: sim.addStructureType({
      id: 's_medic', name: 'Medic', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: 0,
      buildable: { cost: { logistics: 250 }, build_time_s: 20, footprint: [2, 2] },
    }),
    dozer: sim.addUnitType(DOZER),
    squad: sim.addUnitType(unit('s_squad', 'infantry')),
    eng: sim.addUnitType(unit('s_eng', 'engineer', { abilities: ['construct'] })),
  };
}
type World = ReturnType<typeof world>;
const at = (n: number): number => fx.from(n);
const tile = (x: number, y: number): number => y * W + x;

/** A dead end `wide` tiles across from x = 10, open to the south below row 12: walls either side of rows 4 to 12, shut across row 4. */
function alley(w: World, wide = 1): void {
  for (let y = 4; y <= 12; y++) {
    w.sim.setBlocked(9, y, true);
    w.sim.setBlocked(10 + wide, y, true);
  }
  for (let x = 10; x < 10 + wide; x++) w.sim.setBlocked(x, 4, true);
}
/** The same with walls two tiles thick, so nobody builds across them: a man beside a one-tile wall is within the 2-tile reach. */
function thickAlley(w: World, wide = 1): void {
  alley(w, wide);
  for (let y = 4; y <= 12; y++) for (const x of [8, 11 + wide]) w.sim.setBlocked(x, y, true);
}
/** Two anchors in the open ground, neither in the dead end. */
const anchored = (w: World): void => w.sim.setSealAnchors([[2, 17], [17, 2]]);
const steps = (sim: Sim, n: number): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...sim.tick());
  return out;
};
const xy = (sim: Sim, id: number): [number, number] => {
  const p = internals(sim) as unknown as { posX: Int32Array; posY: Int32Array };
  return [p.posX[id] >> 16, p.posY[id] >> 16];
};

describe('a line that would shut an own unit in is refused at placement', () => {
  for (const [name, setup] of [['with anchors', anchored], ['with one anchor', (w: World) => w.sim.setSealAnchors([[2, 17]])], ['with none', () => undefined]] as const) {
    it(`a hull in the dead end, the wall beside it and four tiles away (${name})`, () => {
      const w = world();
      alley(w);
      setup(w);
      expect(w.sim.placementReason(w.wall, 10, 6, 0, 0, 1)).toBe(null); // nobody inside
      w.sim.spawn(w.dozer, 0, at(10.5), at(5.5));
      expect(w.sim.placementReason(w.wall, 10, 6, 0, 0, 1)).toBe('seals_passage');
      expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe('seals_passage');
    });
  }

  it('a line that leaves a way out is taken, and the tile that closes it is not, with anchors and with none', () => {
    for (const setup of [anchored, () => undefined]) {
      const w = world();
      alley(w, 3);
      setup(w);
      w.sim.spawn(w.dozer, 0, at(11.5), at(5.5));
      expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 2)).toBe(null);
      expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 3)).toBe('seals_passage');
    }
  });

  it('two anchors say which ground is the way out, whatever its size: a hull cut off on the larger half is shut in', () => {
    const w = world();
    for (let y = 0; y < H; y++) if (y !== 9) w.sim.setBlocked(6, y, true); // west 6 columns, east 13, one gap between
    w.sim.setSealAnchors([[2, 17], [2, 2]]);
    const d = w.sim.spawn(w.dozer, 0, at(2.5), at(9.5));
    expect(w.sim.placementReason(w.wall, 6, 9, 0, 0, 1)).toBe(null);
    w.sim.debugKill(d);
    w.sim.spawn(w.dozer, 0, at(15.5), at(9.5));
    expect(w.sim.placementReason(w.wall, 6, 9, 0, 0, 1)).toBe('seals_passage');
  });

  it('a hull outside the dead end does not count, nor does one the line is not shutting in', () => {
    const w = world();
    alley(w);
    anchored(w);
    w.sim.spawn(w.dozer, 0, at(10.5), at(15.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('with no anchors an even split shuts both halves in, and ground that is not split shuts nobody in however small', () => {
    const w = world();
    for (let y = 9; y <= 11; y++) for (let x = 2; x <= 14; x++) if (y !== 10 || x === 2 || x === 14) w.sim.setBlocked(x, y, true);
    w.sim.spawn(w.dozer, 0, at(4.5), at(10.5)); // a closed yard of 11 tiles, x 3 to 13
    expect(w.sim.placementReason(w.wall, 8, 10, 0, 0, 1)).toBe('seals_passage'); // 5 | 1 | 5
    expect(w.sim.placementReason(w.wall, 9, 10, 0, 0, 1)).toBe(null); // 6 | 1 | 4, and it is in the 6
    expect(w.sim.placementReason(w.wall, 6, 10, 0, 0, 8)).toBe(null); // 3 left of 11, nothing parted
  });

  it('a hull is judged by where the anchors stand for wheels, not for men', () => {
    const w = world();
    for (let y = 0; y < H; y++) if (y !== 9) w.sim.setBlocked(6, y, true); // west 6 columns, east 13, one gap between
    for (const [x, y] of [[2, 17], [2, 2]] as const) w.sim.setBoulder(x, y, true); // a man stands there, a hull on the tile beside
    w.sim.setSealAnchors([[2, 17], [2, 2]]);
    w.sim.spawn(w.dozer, 0, at(15.5), at(9.5)); // on the larger half, which holds no anchor
    expect(w.sim.placementReason(w.jersey, 6, 9, 0, 0, 1)).toBe('seals_passage');
  });

  it('one anchor inside the dead end with the hull is no way out: the smaller ground is the one shut in', () => {
    const w = world();
    alley(w);
    w.sim.setSealAnchors([[10, 5]]);
    w.sim.spawn(w.dozer, 0, at(10.5), at(5.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe('seals_passage');
  });

  it('a hull standing ON the line is not shut in: it is put out beside the wall', () => {
    const w = world();
    alley(w);
    anchored(w);
    w.sim.spawn(w.dozer, 0, at(10.5), at(9.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('an accepted, unstaked line counts: the second line that closes the rest is refused, and one elsewhere is not', () => {
    const w = world();
    alley(w, 3);
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(1.5), at(1.5)); // far: the first line stays pending
    w.sim.spawn(w.dozer, 0, at(11.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 10, y: 9, dir: 0, len: 2 });
    steps(w.sim, 1);
    expect(w.sim.works.alive[0]).toBe(1);
    expect(w.sim.placementReason(w.wall, 12, 9, 0, 0, 1)).toBe('seals_passage');
    expect(w.sim.placementReason(w.wall, 3, 15, 0, 0, 3)).toBe(null);
  });

  it('a 2x2 work that closes a line\'s last gap to wheels is refused too', () => {
    const w = world();
    alley(w, 3);
    anchored(w);
    w.sim.setBoulder(10, 9, true); // men pass the boulder, wheels do not
    w.sim.spawn(w.dozer, 0, at(11.5), at(5.5));
    expect(w.sim.placementReason(w.medic, 11, 9, 0)).toBe(null); // until a line is accepted, a 2x2 is asked nothing new
    const e = w.sim.spawn(w.eng, 0, at(1.5), at(1.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.jersey, x: 1, y: 3, dir: 0, len: 1 });
    steps(w.sim, 1);
    expect(w.sim.placementReason(w.medic, 11, 9, 0)).toBe('seals_passage');
    expect(w.sim.placementReason(w.medic, 14, 15, 0)).toBe(null);
  });
});

describe('judged by what each unit can cross, and only the asking side\'s units', () => {
  it('men are shut in by a wall that stops them, and not by one that stops wheels only', () => {
    const w = world();
    alley(w);
    anchored(w);
    w.sim.spawn(w.squad, 0, at(10.5), at(5.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe('seals_passage');
    expect(w.sim.placementReason(w.jersey, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('a hull is shut in by the wheels-only line', () => {
    const w = world();
    alley(w);
    anchored(w);
    w.sim.spawn(w.dozer, 0, at(10.5), at(5.5));
    expect(w.sim.placementReason(w.jersey, 10, 9, 0, 0, 1)).toBe('seals_passage');
  });

  it('an enemy or civilian unit inside never refuses the line, so a refusal gives nobody away; its own side\'s line it does', () => {
    const w = world();
    alley(w);
    anchored(w);
    w.sim.spawn(w.dozer, 1, at(10.5), at(5.5));
    w.sim.spawn(w.squad, 2, at(10.5), at(6.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
    expect(w.sim.placementReason(w.wall, 10, 9, 1, 0, 1)).toBe('seals_passage');
  });

  it('an aircraft over the dead end does not count, nor do the men aboard it', () => {
    const w = world();
    alley(w);
    anchored(w);
    const heli = w.sim.addUnitType(unit('s_heli', 'apc', { mobility: { speed_tiles_s: 3, domain: 'air' } }));
    const h = w.sim.spawn(heli, 0, at(10.5), at(5.5));
    const men = w.sim.spawn(w.squad, 0, at(10.5), at(5.5));
    (internals(w.sim) as unknown as { carriedBy: Int32Array }).carriedBy[men] = h;
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('men in a house inside count by where they come out; one outside does not count', () => {
    for (const [hx, hy, shut] of [[10, 6, true], [10, 10, false]] as const) {
      const w = world();
      alley(w, 3);
      anchored(w);
      const house = w.sim.addStructureType({ id: 's_house', name: 'House', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: -1 });
      const h = w.sim.addStructure(house, [tile(hx, hy)]);
      const men = w.sim.addUnitType(unit('s_men', 'infantry', { abilities: ['garrison'] }));
      const sq = w.sim.spawn(men, 0, at(hx + 1.5), at(hy + 1.5));
      w.sim.queueCommand({ kind: 'garrison', ids: [sq], structure: h });
      steps(w.sim, 100);
      expect((internals(w.sim) as unknown as { garrisonedIn: Int32Array }).garrisonedIn[sq]).toBe(h);
      expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 3), `house at ${hx},${hy}`).toBe(shut ? 'seals_passage' : null);
    }
  });

  it('men in a house inside whose first door is on the line itself come out by the next one, inside', () => {
    const w = world();
    // A dead end open to the west: walls along rows 7 and 11 from x = 10, shut at x = 15.
    for (let x = 10; x <= 15; x++) for (const y of [7, 11]) w.sim.setBlocked(x, y, true);
    for (let y = 8; y <= 10; y++) w.sim.setBlocked(15, y, true);
    anchored(w);
    const house = w.sim.addStructureType({ id: 's_house', name: 'House', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: -1 });
    const h = w.sim.addStructure(house, [tile(12, 9)]);
    const men = w.sim.addUnitType(unit('s_men', 'infantry', { abilities: ['garrison'] }));
    const sq = w.sim.spawn(men, 0, at(13.5), at(9.5));
    w.sim.queueCommand({ kind: 'garrison', ids: [sq], structure: h });
    steps(w.sim, 100);
    expect((internals(w.sim) as unknown as { garrisonedIn: Int32Array }).garrisonedIn[sq]).toBe(h);
    expect(w.sim.placementReason(w.wall, 11, 8, 0, 1, 3)).toBe('seals_passage'); // the line is the column beside the house
  });

  it('men below ground do not count: the route has another end', () => {
    const w = world();
    alley(w);
    anchored(w);
    const m = w.sim.spawn(w.squad, 0, at(10.5), at(6.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe('seals_passage');
    (internals(w.sim) as unknown as { tunnelIn: Int32Array }).tunnelIn[m] = 0;
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('a hull closed in somewhere else does not count', () => {
    const w = world();
    alley(w);
    for (const [x, y] of [[2, 4], [1, 5], [3, 5], [2, 6]]) w.sim.setBlocked(x, y, true);
    w.sim.spawn(w.dozer, 0, at(2.5), at(5.5));
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });

  it('a dead hull does not count', () => {
    const w = world();
    alley(w);
    anchored(w);
    const d = w.sim.spawn(w.dozer, 0, at(10.5), at(5.5));
    w.sim.debugKill(d);
    expect(w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)).toBe(null);
  });
});

describe('asked again as each tile stakes', () => {
  /** A three-wide dead end, a line across its mouth at row 9 accepted with nobody inside, and an engineer south of it. */
  function crossing(): World & { e: number; d: number } {
    const w = world();
    alley(w, 3);
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(10.5), at(11.5));
    const d = w.sim.spawn(w.dozer, 0, at(11.5), at(12.5)); // through the gap long before the second tile stakes
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 10, y: 9, dir: 0, len: 3 });
    return { ...w, e, d };
  }

  it('a hull that drives in after the order: the open tiles are laid, and the line ends `sealed` at the tile that would close it', () => {
    const w = crossing();
    w.sim.queueCommand({ kind: 'move', ids: [w.d], x: at(11.5), y: at(5.5) });
    const ev = steps(w.sim, 600);
    expect(xy(w.sim, w.d)[1]).toBeLessThan(9);
    expect(ev.find((e) => e.kind === 'runEnded')).toMatchObject({ reason: 'sealed', cursor: 2, len: 3, unstaked: 1 });
    expect(w.sim.structureAt(11, 9)).toBeGreaterThanOrEqual(0);
    expect(w.sim.structureAt(12, 9)).toBe(-1);
    w.sim.queueCommand({ kind: 'move', ids: [w.d], x: at(11.5), y: at(16.5) });
    steps(w.sim, 600);
    expect(xy(w.sim, w.d)).toEqual([11, 16]);
  });

  it('the stake asks of the line\'s own side: another side\'s hull inside neither stops it, nor does it miss its own', () => {
    for (const [inside, end] of [[1, 'sealed'], [0, 'complete']] as const) {
      const w = world();
      alley(w);
      anchored(w);
      const e = w.sim.spawn(w.eng, 1, at(10.5), at(16.5)); // side 1 lays it
      w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 10, y: 9, dir: 0, len: 1 });
      w.sim.tick();
      w.sim.spawn(w.squad, inside, at(10.5), at(6.5)); // in after the order
      expect(steps(w.sim, 900).find((x) => x.kind === 'runEnded'), `side ${inside}`).toMatchObject({ reason: end });
    }
  });

  it('with nobody inside the whole line is laid, and its builder ends outside', () => {
    const w = crossing();
    const ev = steps(w.sim, 600);
    expect(ev.find((e) => e.kind === 'runEnded')).toMatchObject({ reason: 'complete', cursor: 3 });
    expect(xy(w.sim, w.e)[1]).toBeGreaterThan(9);
  });

  it('the side a builder walks to is the whole line\'s, from its first tile, and only for a line that would stop it', () => {
    const goalRow = (type: 'wall' | 'jersey'): number => {
      const w = world();
      alley(w, 3);
      anchored(w);
      const e = w.sim.spawn(w.eng, 0, at(7.5), at(8.5)); // (10, 8), inside, is nearer than (10, 10), outside
      w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w[type], x: 10, y: 9, dir: 0, len: 3 });
      steps(w.sim, 1);
      return (internals(w.sim) as unknown as { goalY: Int32Array }).goalY[e] >> 16;
    };
    expect(goalRow('wall')).toBe(10); // the outer side
    expect(goalRow('jersey')).toBe(8); // men cross a Jersey line: the nearer side, as before
  });

  it('a builder nearer the inner side as the crow flies walks to the outer side, and is not walled in by its own work', () => {
    const w = world();
    alley(w);
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(8.5), at(6.5)); // west of the alley wall, level with its inside
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 10, y: 9, dir: 0, len: 1 });
    const ev = steps(w.sim, 900);
    expect(ev.find((x) => x.kind === 'runEnded')).toMatchObject({ reason: 'complete' });
    expect(xy(w.sim, e)[1]).toBeGreaterThan(9);
  });

  it('a house on the outer side of the closing tile: the builder lays it from beside the last one, and the line ends', () => {
    for (const dir of [0, 2] as const) {
      const w = world();
      alley(w, 3);
      anchored(w);
      w.sim.setBlocked(dir === 0 ? 12 : 10, 10, true);
      const e = w.sim.spawn(w.eng, 0, at(11.5), at(11.5));
      w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: dir === 0 ? 10 : 12, y: 9, dir, len: 3 });
      const ev = steps(w.sim, 600);
      expect(ev.find((x) => x.kind === 'runEnded'), `dir ${dir}`).toMatchObject({ reason: 'complete', cursor: 3 });
      expect(xy(w.sim, e)[1], `dir ${dir}`).toBeGreaterThan(9);
    }
  });

  // The sim-guard review's cases (22 Dec): each of these hung for ever, or left a unit in the closed ground, on an earlier cut.
  const lay = (w: World, who: number, dir: 0 | 1 | 2 | 3, x: number, y: number, len: number, type = w.wall): SimEvent[] => {
    w.sim.queueCommand({ kind: 'construct', ids: [who], structType: type, x, y, dir, len });
    return steps(w.sim, 900);
  };
  const ended = (ev: SimEvent[]): SimEvent | undefined => ev.find((x) => x.kind === 'runEnded');

  it('houses along the outer side of a line\'s first tiles: it is laid to the end, by a man and by a D9', () => {
    for (const who of ['eng', 'dozer'] as const) {
      const w = world();
      alley(w, 4);
      anchored(w);
      w.sim.setBlocked(10, 10, true);
      w.sim.setBlocked(11, 10, true);
      const e = w.sim.spawn(w[who], 0, at(12.5), at(14.5));
      expect(ended(lay(w, e, 0, 10, 9, 4)), who).toMatchObject({ reason: 'complete', cursor: 4 });
      expect(xy(w.sim, e)[1], who).toBeGreaterThan(9);
    }
  });

  it('a line laid along a lane: from the inside out it is laid whole; from the outside in it ends two tiles from where he can stand', () => {
    for (const [dir, y, end] of [[1, 7, { reason: 'complete', cursor: 3, unstaked: 0 }], [3, 9, { reason: 'sealed', cursor: 2, unstaked: 1, structure: -1 }]] as const) {
      const w = world();
      thickAlley(w);
      anchored(w);
      const e = w.sim.spawn(w.eng, 0, at(10.5), at(14.5));
      expect(ended(lay(w, e, dir, 10, y, 3)), `dir ${dir}`).toMatchObject(end);
      expect(xy(w.sim, e)[1], `dir ${dir}`).toBeGreaterThan(9);
    }
  });

  it('a builder beside a one-tile wall lays the lane across it, whichever way he came', () => {
    for (const [x, y] of [[5.5, 14.5], [10.5, 14.5]] as const) {
      const w = world();
      alley(w);
      anchored(w);
      const e = w.sim.spawn(w.eng, 0, at(x), at(y));
      expect(ended(lay(w, e, 3, 10, 9, 3)), `from ${x},${y}`).toMatchObject({ reason: 'complete' });
    }
  });

  it('a hull parked on the mouth of a line that fills a lane is put out into the open, not along the line', () => {
    // The four ways round: the mouth tile, the line's direction into the lane, and the tile outside the mouth.
    for (const [mx, my, dir, ox, oy] of [[10, 9, 3, 10, 10], [10, 9, 1, 10, 8], [9, 10, 0, 8, 10], [9, 10, 2, 10, 10]] as const) {
      const w = world();
      const [dx, dy] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[dir];
      for (let k = 0; k <= 5; k++) for (const side of [-1, 1]) w.sim.setBlocked(mx + k * dx + side * dy, my + k * dy + side * dx, true);
      w.sim.setBlocked(mx + 5 * dx, my + 5 * dy, true);
      const d = w.sim.spawn(w.dozer, 0, at(mx + 0.5), at(my + 0.5));
      const e = w.sim.spawn(w.eng, 0, at(mx - 5 * dx + 0.5), at(my - 5 * dy + 0.5));
      expect(w.sim.placementReason(w.wall, mx, my, 0, dir, 5)).toBe(null);
      let on: [number, number] | null = null;
      w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: mx, y: my, dir, len: 5 });
      for (let i = 0; i < 900 && on === null; i++) if (w.sim.tick().some((v) => v.kind === 'constructStaked')) on = xy(w.sim, d);
      expect(on, `dir ${dir}`).toEqual([ox, oy]);
    }
  });

  it('a lone builder standing on the line that fills a lane steps back out of it, and lays it', () => {
    for (const len of [1, 2, 3, 5] as const) {
      const w = world();
      for (let y = 9 - len; y <= 9; y++) for (const x of [9, 11]) w.sim.setBlocked(x, y, true);
      w.sim.setBlocked(10, 9 - len, true);
      const e = w.sim.spawn(w.eng, 0, at(10.5), at(9.5));
      expect(ended(lay(w, e, 3, 10, 9, len)), `len ${len}`).toMatchObject({ reason: 'complete', cursor: len });
    }
  });

  it('a builder in reach only from off his tile\'s centre stays where he is and builds', () => {
    const w = world();
    anchored(w);
    for (let x = 5; x <= 7; x++) for (let y = 9; y <= 11; y++) if (x !== 6 || y !== 10) w.sim.setBlocked(x, y, true);
    const e = w.sim.spawn(w.eng, 0, at(6.1), at(10.9)); // 1.7 tiles off; from the centre of his tile it is 2.2
    expect(ended(lay(w, e, 0, 5, 12, 1))).toMatchObject({ reason: 'complete' });
  });

  it('a line waits for its broken builder when the other can go no further', () => {
    const w = world();
    thickAlley(w);
    anchored(w);
    const a = w.sim.spawn(w.eng, 0, at(10.5), at(14.5));
    const b = w.sim.spawn(w.eng, 0, at(18.5), at(18.5));
    const p = internals(w.sim) as unknown as { routed: Uint8Array; buildSite: Int32Array };
    for (let i = 0; i < 400 && p.routed[b] === 0; i++) {
      w.sim.debugSuppress(b, at(1));
      w.sim.tick();
    }
    expect(p.routed[b]).toBe(1);
    w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wall, x: 10, y: 9, dir: 3, len: 3 });
    w.sim.tick();
    p.buildSite[b] = 0;
    for (let i = 0; i < 400; i++) {
      w.sim.debugSuppress(b, at(1));
      expect(w.sim.tick().some((v) => v.kind === 'runEnded'), `tick ${i}`).toBe(false);
    }
    expect(w.sim.structureAt(10, 8)).toBeGreaterThanOrEqual(0); // two tiles up, the third out of everybody's reach
  });

  it('a line whose builder is still on his way when another of his side closes it ends, and he stops; an enemy\'s stake tells nothing', () => {
    // A wall with one gap at (10, 9): `a` is south of it. His line is north, past the gap, or south beside him.
    const go = (closer: 0 | 1, lineY: number, who: 'eng' | 'dozer' = 'eng'): { a: number; ev: SimEvent[]; moving: Uint8Array; moved: number } => {
      const w = world();
      for (let x = 0; x < W; x++) if (x !== 10) w.sim.setBlocked(x, 9, true);
      const a = w.sim.spawn(w[who], 0, at(2.5), at(18.5));
      const b = w.sim.spawn(w.eng, closer, at(10.5), at(13.5));
      const moving = (internals(w.sim) as unknown as { moving: Uint8Array }).moving;
      w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wall, x: 2, y: lineY, dir: 0, len: 1 });
      steps(w.sim, 12);
      w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wall, x: 10, y: 9, dir: 0, len: 1 });
      const ev: SimEvent[] = [];
      let moved = 0;
      for (let i = 0; i < 24; i++) {
        ev.push(...w.sim.tick());
        moved += moving[a];
      }
      expect(ev.some((v) => v.kind === 'constructStaked'), 'the gap is staked').toBe(true);
      return { a, ev, moving, moved };
    };
    for (const who of ['eng', 'dozer'] as const) {
      const cut = go(0, 4, who);
      expect(ended(cut.ev), who).toMatchObject({ reason: 'sealed', unstaked: 1, structure: -1 });
      expect(cut.moving[cut.a], who).toBe(0);
    }
    const enemy = go(1, 4);
    expect(ended(enemy.ev)).toBeUndefined();
    expect(enemy.moving[enemy.a]).toBe(1);
    expect(go(0, 17).moved).toBe(0); // at work beside it: left alone
  });

  it('a builder with no way is found out though the place he makes for is open to another, asked before him', () => {
    const w = world();
    for (let x = 0; x < W; x++) w.sim.setBlocked(x, 9, true);
    const north = w.sim.spawn(w.eng, 0, at(18.5), at(2.5));
    const south = w.sim.spawn(w.eng, 0, at(12.5), at(18.5));
    const d = w.sim.spawn(w.eng, 0, at(5.5), at(15.5));
    for (const [id, x, y] of [[north, 1, 1], [south, 12, 5], [d, 5, 14]] as const) {
      w.sim.queueCommand({ kind: 'construct', ids: [id], structType: w.wall, x, y, dir: 0, len: 1 });
    }
    const ev = steps(w.sim, 900).filter((v) => v.kind === 'runEnded');
    expect(ev.map((v) => (v.kind === 'runEnded' ? [v.site, v.reason] : [])).sort()).toEqual([[0, 'complete'], [1, 'sealed'], [2, 'complete']]);
  });

  it('a builder stopped short on open ground, as against another hull, goes on when another line stakes', () => {
    const w = world();
    const a = w.sim.spawn(w.eng, 0, at(3.5), at(3.5));
    const d = w.sim.spawn(w.eng, 0, at(5.5), at(18.5));
    w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wall, x: 15, y: 3, dir: 0, len: 2 });
    w.sim.queueCommand({ kind: 'construct', ids: [d], structType: w.wall, x: 5, y: 12, dir: 0, len: 1 });
    const ev = steps(w.sim, 5);
    (internals(w.sim) as unknown as { moving: Uint8Array }).moving[a] = 0;
    ev.push(...steps(w.sim, 900));
    expect(ev.filter((v) => v.kind === 'runEnded' && v.reason === 'complete')).toHaveLength(2);
  });

  it('a carried builder holds the line open, and a stake elsewhere leaves alone a 2x2 and an enemy line whose builders have stopped short', () => {
    const w = world();
    anchored(w);
    const a = w.sim.spawn(w.eng, 0, at(5.5), at(5.5));
    const c = w.sim.spawn(w.eng, 0, at(15.5), at(6.5));
    const b = w.sim.spawn(w.eng, 0, at(5.5), at(15.5));
    for (let x = 13; x <= 17; x++) for (let y = 4; y <= 8; y++) if (x === 13 || x === 17 || y === 4 || y === 8) w.sim.setBlocked(x, y, true);
    const d = w.sim.spawn(w.eng, 1, at(18.5), at(18.5));
    const p = internals(w.sim) as unknown as { carriedBy: Int32Array; siteAlive: Uint8Array; moving: Uint8Array };
    w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wall, x: 5, y: 1, dir: 0, len: 3 });
    w.sim.queueCommand({ kind: 'construct', ids: [c], structType: w.medic, x: 1, y: 8 });
    w.sim.queueCommand({ kind: 'construct', ids: [d], structType: w.wall, x: 18, y: 1, dir: 0, len: 1 });
    w.sim.tick();
    p.carriedBy[a] = b;
    for (const i of [a, c, d]) p.moving[i] = 0;
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wall, x: 5, y: 16, dir: 0, len: 1 });
    const ev = steps(w.sim, 100);
    expect(ev.filter((v) => v.kind === 'runEnded').length).toBe(1); // b's own
    expect([p.siteAlive[0], p.siteAlive[1], p.siteAlive[2]]).toEqual([1, 1, 1]);
    expect([p.moving[a], p.moving[c], p.moving[d]]).toEqual([0, 0, 0]); // none of them sent
  });

  it('reads nothing left in the seal\'s scratch, which a snapshot does not carry: every answer and the line come out the same', () => {
    const go = (dirty: number | null): unknown[] => {
      const w = world();
      alley(w);
      anchored(w);
      w.sim.spawn(w.dozer, 0, at(10.5), at(5.5));
      const e = w.sim.spawn(w.eng, 0, at(5.5), at(14.5));
      const p = internals(w.sim) as unknown as { sealStamp: Int32Array; sealBar: Uint8Array; sealGen: number };
      const soil = (): void => {
        if (dirty === null) return;
        p.sealStamp.fill(dirty);
        p.sealBar.fill(dirty);
      };
      const ask = <T,>(f: () => T): T => {
        soil();
        return f();
      };
      const out: unknown[] = [
        ask(() => w.sim.placementReason(w.wall, 10, 9, 0, 0, 1)), // shuts the hull in
        ask(() => w.sim.placementReason(w.wall, 3, 14, 0, 0, 3)),
        ask(() => w.sim.placementReason(w.medic, 14, 14, 0)),
        ask(() => w.sim.sealCutPairs(w.wall, 0, 15, 0, 12)),
      ];
      w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 5, y: 12, dir: 0, len: 3 });
      for (let t = 0; t < 200; t++) out.push(...ask(() => w.sim.tick()));
      return [...out, xy(w.sim, e), w.sim.hash()];
    };
    const clean = go(null);
    expect(clean.slice(0, 3)).toEqual(['seals_passage', null, null]);
    // The stamps a question starts from (0), then uses first (1), a later one, and one past any it could reach.
    for (const dirty of [1, 2, 90, 0x7fffffff, -1]) expect(go(dirty), String(dirty)).toEqual(clean);
  });

  it('a second line that cuts the first one\'s builder off ends the first, and takes down a tile he had begun', () => {
    const w = world();
    anchored(w);
    const a = w.sim.spawn(w.eng, 0, at(5.5), at(5.5));
    const b = w.sim.spawn(w.eng, 0, at(5.5), at(15.5));
    w.sim.queueCommand({ kind: 'construct', ids: [a], structType: w.wall, x: 5, y: 6, dir: 0, len: 3 });
    for (let i = 0; i < 100 && w.sim.structureAt(5, 6) < 0; i++) w.sim.tick();
    expect(w.sim.structureAt(5, 6)).toBeGreaterThanOrEqual(0);
    // He is carried off into a closed yard with the tile half up, then another line stakes.
    for (let x = 13; x <= 17; x++) for (let y = 4; y <= 8; y++) if (x === 13 || x === 17 || y === 4 || y === 8) w.sim.setBlocked(x, y, true);
    const p = internals(w.sim) as unknown as { posX: Int32Array; posY: Int32Array };
    p.posX[a] = at(15.5);
    p.posY[a] = at(6.5);
    w.sim.queueCommand({ kind: 'construct', ids: [b], structType: w.wall, x: 5, y: 16, dir: 0, len: 1 });
    const ev = steps(w.sim, 300);
    const end = ev.find((x) => x.kind === 'runEnded' && x.reason === 'sealed');
    expect(end).toMatchObject({ cursor: 0, unstaked: 2 });
    expect((end as { structure: number }).structure).toBeGreaterThanOrEqual(0);
    expect(w.sim.structureAt(5, 6)).toBe(-1);
    expect(ev.some((x) => x.kind === 'runEnded' && x.reason === 'complete')).toBe(true); // the second line is laid
  });

  it('a hull on the inner tile of a line along a lane is put out toward the open, tile by tile, and can drive away', () => {
    const w = world();
    alley(w);
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(10.5), at(12.5));
    const d = w.sim.spawn(w.dozer, 0, at(10.5), at(7.5));
    expect(w.sim.placementReason(w.wall, 10, 7, 0, 1, 2)).toBe(null);
    expect(ended(lay(w, e, 1, 10, 7, 2))).toMatchObject({ reason: 'complete' });
    w.sim.queueCommand({ kind: 'move', ids: [d], x: at(10.5), y: at(16.5) });
    steps(w.sim, 400);
    expect(xy(w.sim, d)).toEqual([10, 16]);
  });

  it('a D9 with no way to the next tile does not wait on a man who has none either: the line ends', () => {
    const w = world();
    thickAlley(w);
    anchored(w);
    for (let x = 13; x <= 17; x++) for (let y = 4; y <= 8; y++) if (x === 13 || x === 17 || y === 4 || y === 8) w.sim.setBlocked(x, y, true);
    const d = w.sim.spawn(w.dozer, 0, at(10.5), at(14.5));
    const e = w.sim.spawn(w.eng, 0, at(15.5), at(6.5)); // walled in by himself
    w.sim.queueCommand({ kind: 'construct', ids: [d, e], structType: w.jersey, x: 10, y: 9, dir: 3, len: 3 });
    expect(ended(steps(w.sim, 900))).toMatchObject({ reason: 'sealed', unstaked: 1 });
  });

  it('a walled-in D9 stops nobody: the line goes on with the builder who can reach it, and an order to it alone is walked', () => {
    for (const both of [true, false]) {
      const w = world();
      anchored(w);
      for (let x = 13; x <= 17; x++) for (let y = 4; y <= 8; y++) if (x === 13 || x === 17 || y === 4 || y === 8) w.sim.setBlocked(x, y, true);
      const e = w.sim.spawn(w.eng, 0, at(5.5), at(11.5));
      const d = w.sim.spawn(w.dozer, 0, at(15.5), at(6.5));
      w.sim.queueCommand({ kind: 'construct', ids: both ? [e, d] : [d], structType: w.wall, x: 5, y: 12, dir: 0, len: 3 });
      if (both) expect(ended(steps(w.sim, 900))).toMatchObject({ reason: 'complete' });
      else {
        steps(w.sim, 1);
        expect((internals(w.sim) as unknown as { moving: Uint8Array }).moving[d]).toBe(1); // as every order to somewhere unreachable
      }
    }
  });

  it('a builder whose own stake closes the way to his tile is sent to one he can reach, and builds from there', () => {
    const w = world();
    // A nook two tiles wide, entered by its left tile only: (11, 9) is the nearer tile to him, and (10, 9) is the way to it.
    for (let x = 0; x < W; x++) if (x !== 10 && x !== 11) w.sim.setBlocked(x, 9, true);
    for (const [x, y] of [[11, 8], [10, 10], [11, 10]] as const) w.sim.setBlocked(x, y, true);
    const e = w.sim.spawn(w.eng, 0, at(18.5), at(3.5));
    expect(ended(lay(w, e, 0, 10, 9, 2))).toMatchObject({ reason: 'complete', cursor: 2 });
    expect(xy(w.sim, e)[1]).toBeLessThan(9);
  });

  it('on open ground nothing changes: a builder on the line steps to a tile sharing an edge, and is put off the tile it stakes', () => {
    const w = world();
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(5.5), at(5.5));
    const d = w.sim.spawn(w.dozer, 0, at(5.5), at(5.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 5, y: 5, dir: 0, len: 2 });
    steps(w.sim, 1);
    const p = internals(w.sim) as unknown as { goalX: Int32Array; goalY: Int32Array };
    expect([p.goalX[e] >> 16, p.goalY[e] >> 16]).toEqual([5, 4]);
    expect(w.sim.structureAt(5, 5)).toBeGreaterThanOrEqual(0);
    expect(xy(w.sim, d)).toEqual([5, 4]);
  });

  it('on open ground a builder who comes from the corner still works from a tile sharing an edge', () => {
    const w = world();
    const e = w.sim.spawn(w.eng, 0, at(1.5), at(1.5));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 6, y: 6, dir: 0, len: 2 });
    steps(w.sim, 1);
    const p = internals(w.sim) as unknown as { goalX: Int32Array; goalY: Int32Array };
    expect([p.goalX[e] >> 16, p.goalY[e] >> 16]).toEqual([6, 5]);
  });

  it('a hull on the closing tile is put out on the open side, though the dead end is nearer', () => {
    const w = world();
    alley(w);
    anchored(w);
    const e = w.sim.spawn(w.eng, 0, at(10.5), at(11.5));
    const d = w.sim.spawn(w.dozer, 0, at(10.5), at(9.1));
    w.sim.queueCommand({ kind: 'construct', ids: [e], structType: w.wall, x: 10, y: 9, dir: 0, len: 1 });
    steps(w.sim, 400);
    expect(w.sim.structureAt(10, 9)).toBeGreaterThanOrEqual(0);
    expect(xy(w.sim, d)[1]).toBeGreaterThan(9);
  });
});

describe('the first theory of GH-2957: a wall over a hull\'s edge does not hold it', () => {
  it('walls on every tile beside a 1.46-wide hull but one: it drives out by that one', () => {
    for (const [gx, gy, tx, ty] of [[1, 0, 16, 10], [-1, 0, 4, 10], [0, 1, 10, 16], [0, -1, 10, 4]] as const) {
      const w = world();
      const d = w.sim.spawn(w.dozer, 0, at(10.5), at(10.5));
      for (let y = 9; y <= 11; y++) for (let x = 9; x <= 11; x++) {
        if ((x !== 10 || y !== 10) && (x !== 10 + gx || y !== 10 + gy)) w.sim.addStructure(w.wall, [tile(x, y)]);
      }
      w.sim.queueCommand({ kind: 'move', ids: [d], x: at(tx + 0.5), y: at(ty + 0.5) });
      steps(w.sim, 400);
      expect(xy(w.sim, d), `gap ${gx},${gy}`).toEqual([tx, ty]);
    }
  });
});
