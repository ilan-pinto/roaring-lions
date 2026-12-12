// GH-1807: a plain group order is half-turn equivariant. A versus map is point-symmetric: its two ends sit at (x, y) and
// (W - x, H - y), and the world turned through its centre maps a tile i to W - 1 - i. A group's order origin (the
// `fromX`/`fromY` the formation frame is cut from) was the mean of each member's FLOORED tile, divided with truncation, so
// it rounded toward low x and y in both ends: the turned group was framed a tile off the exact image, and on a near-diagonal
// approach its axis flipped (GH-1807's lean on Market Town, 33 to 43 points). The origin is now the tile that holds the mean
// raw position, with a tie rule that is also end-symmetric (`tileOfMean`).
//
// The oracle is a literal: B's goal tiles must be the half-turn image (W - 1 - x, H - 1 - y) of A's, as SETS (which id takes
// which slot mirrors laterally by design). Nothing is imported from the code under test but the world it builds. Falsified by
// putting the old floored-tile mean back at either site, and by `tileOfMean` always taking the higher tile (the commit
// message quotes the counts).
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { compileFormation, type FormationJson } from './formation-template';
import { RIFLES, TANK } from './golden-worlds.test-helper';
import { Sim, type UnitTypeJson } from './sim';

/** A map's size in tiles; the half-turn maps a position (x, y) to (w - x, h - y) and a tile (i, j) to (w - 1 - i, h - 1 - j). */
interface Dim { w: number; h: number }
const SQUARE: Dim = { w: 24, h: 24 };
const AIR: UnitTypeJson = {
  id: 'geq_air',
  hull: { hp: 100, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { domain: 'air', speed_tiles_s: 2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.5 },
  weapons: [],
};
type Pt = readonly [number, number];

/** Goal tiles of every id in a world, as sorted "x,y" strings. `flip` puts the world through the half-turn first. */
function goalSet(d: Dim, types: UnitTypeJson[], at: readonly (readonly [number, Pt])[], click: Pt, flip: boolean, formation?: FormationJson): string[] {
  const sim = new Sim({ seed: 3, width: d.w, height: d.h, capacity: 32 });
  const ts = types.map((t) => sim.addUnitType(t));
  if (formation) sim.addFormationType(formation);
  const ids = at.map(([k, [x, y]]) => sim.spawn(ts[k], 0, fx.from(flip ? d.w - x : x), fx.from(flip ? d.h - y : y), 0));
  const [cx, cy] = flip ? [d.w - click[0], d.h - click[1]] : click;
  sim.queueCommand({ kind: formation ? 'attackMove' : 'move', ids, x: fx.from(cx), y: fx.from(cy), ...(formation ? { formation: formation.id } : {}) });
  sim.tick();
  return ids.map((id) => { const g = sim.goalOf(id); return `${fx.toInt(g[0])},${fx.toInt(g[1])}`; }).sort();
}
const imageOf = (d: Dim, set: string[]): string[] =>
  set.map((s) => { const [x, y] = s.split(',').map(Number); return `${d.w - 1 - x},${d.h - 1 - y}`; }).sort();

/** Both worlds, and the verdict: B's goals equal the half-turn image of A's. */
function equivariant(types: UnitTypeJson[], at: readonly (readonly [number, Pt])[], click: Pt, formation?: FormationJson, d: Dim = SQUARE): { a: string[]; b: string[]; ok: boolean } {
  const a = goalSet(d, types, at, click, false, formation);
  const b = goalSet(d, types, at, click, true, formation);
  return { a, b, ok: imageOf(d, a).join(';') === b.join(';') };
}
const inf = (...pts: Pt[]): (readonly [number, Pt])[] => pts.map((p) => [0, p] as const);

describe('a plain group order is half-turn equivariant (GH-1807)', () => {
  // Group A: three squads at tile centres (5.5, 10.5), (6.5, 10.5), (6.5, 11.5): the floored tiles (5, 10), (6, 10), (6, 11)
  // average 5.67 and 10.33, which truncation read as (5, 10); the turned group's floored tiles (18, 13), (17, 13), (17, 12)
  // average 17.33 and 12.67, read as (17, 12), where the exact image of (5, 10) is (18, 13). Two clicks that sit on the
  // frame's diagonal made the two ends disagree before the fix.
  const THREE = inf([5.5, 10.5], [6.5, 10.5], [6.5, 11.5]);
  it.each<[string, Pt]>([['click (1.5, 16.5)', [1.5, 16.5]], ['click (4.5, 13.5)', [4.5, 13.5]]])('three squads, %s: B is the image of A', (_, click) => {
    const r = equivariant([RIFLES], THREE, click);
    expect(r.b, `A ${r.a.join(' ')} / B ${r.b.join(' ')}`).toEqual(imageOf(SQUARE, r.a));
  });
  it('three squads: the origin is the tile holding the MEAN, not the first member\'s tile (pinned by literals, GH-2164)', () => {
    // Symmetry alone cannot tell the mean from the first member: the first member's tile is half-turn equivariant too, so
    // every case above reads green under it. THREE's mean is (6.17, 10.83), tile (6, 10); its first member stands on (5, 10).
    // Each click below sits where the approach axis (`assignFormation`'s `adx >= ady`, on whole tiles) flips between those
    // two origins, so the slot grid turns. Read once from the sim and checked by hand: click tile (1, 15) is dx -5, dy 5 from
    // (6, 10) (a tie, x wins: the squads stand in a column along y) and dx -4, dy 5 from (5, 10) (y wins: a row along x);
    // click tile (10, 15) is dx 4, dy 5 from (6, 10) (y wins: a row) and dx 5, dy 5 from (5, 10) (x wins: a column).
    expect(goalSet(SQUARE, [RIFLES], THREE, [1.5, 15.5], false)).toEqual(['1,14', '1,15', '1,16']);
    expect(goalSet(SQUARE, [RIFLES], THREE, [10.5, 15.5], false)).toEqual(['10,15', '11,15', '9,15']);
  });
  it('four squads (one more on the same row), click (1.5, 16.5): B is the image of A', () => {
    const r = equivariant([RIFLES], inf([5.5, 10.5], [6.5, 10.5], [7.5, 10.5], [6.5, 11.5]), [1.5, 16.5]);
    expect(r.ok, `A ${r.a.join(' ')} / B ${r.b.join(' ')}`).toBe(true);
  });
  it('a mean that lands exactly on a tile edge (two squads on adjacent tile centres) is end-symmetric, and the tie goes toward the map centre', () => {
    // A: (5.5, 10.5) and (6.5, 10.5): mean x = 6.0 exactly. B: 18.5 and 17.5: mean 18.0. Flooring takes the higher tile (6 and
    // 18) in both, and 18 is not the image of 6 (17 is). The tie goes to the tile nearer the centre: 6 (not 5) and 17 (not 18).
    for (const click of [[2.5, 14.5], [3.5, 12.5], [1.5, 16.5], [9.5, 20.5]] as Pt[]) {
      const r = equivariant([RIFLES], inf([5.5, 10.5], [6.5, 10.5]), click);
      expect(r.ok, `click ${click}: A ${r.a.join(' ')} / B ${r.b.join(' ')}`).toBe(true);
    }
    // Symmetry alone is also true of a tie that went AWAY from the centre, so the direction is pinned by literals read once from
    // the fixed sim and checked by hand: A's origin tile x is 6 -> the slot rows run from (2, 13); B's is 17 (= 24 - 1 - 6).
    expect(goalSet(SQUARE, [RIFLES], inf([5.5, 10.5], [6.5, 10.5]), [2.5, 14.5], false)).toEqual(['2,13', '2,14']);
    expect(goalSet(SQUARE, [RIFLES], inf([5.5, 10.5], [6.5, 10.5]), [2.5, 14.5], true)).toEqual(['21,10', '21,9']);
    expect(goalSet(SQUARE, [RIFLES], inf([5.5, 10.5], [6.5, 10.5]), [3.5, 12.5], false)).toEqual(['3,11', '3,12']);
    expect(goalSet(SQUARE, [RIFLES], inf([5.5, 10.5], [6.5, 10.5]), [3.5, 12.5], true)).toEqual(['20,11', '20,12']);
  });
  it('a mean exactly at the map centre (a group that is its own image) takes the higher tile, pinned', () => {
    // No symmetric answer exists (the half-turn maps the group onto itself), so the rule is the old one: the higher tile.
    expect(goalSet(SQUARE, [RIFLES], inf([11.5, 11.5], [12.5, 12.5]), [2.5, 2.5], false)).toEqual(['2,1', '2,2']);
    expect(goalSet(SQUARE, [RIFLES], inf([11.5, 11.5], [12.5, 12.5]), [20.5, 4.5], false)).toEqual(['20,4', '20,5']);
    // Clicks whose approach axis depends on the origin (|dx| - |dy| changes sign between the tiles (11, 11) and (12, 12)):
    // the higher tile frames both along the row, the lower one frames them along the column.
    expect(goalSet(SQUARE, [RIFLES], inf([11.5, 11.5], [12.5, 12.5]), [14.5, 9.5], false)).toEqual(['14,9', '15,9']);
    expect(goalSet(SQUARE, [RIFLES], inf([11.5, 11.5], [12.5, 12.5]), [9.5, 14.5], false)).toEqual(['9,13', '9,14']);
  });
  it('a mean below zero rounds toward zero, as the doc on tileOfMean says (a position is never negative in play, but off the map the tile is still defined)', () => {
    // Two squads at x = -1.5 and 0.5: the mean is -0.5, which rounds toward zero to tile 0 (a floor would say tile -1). Tile 0 is
    // the origin of a group whose mean is exactly 0 (squads at -0.5 and 0.5), so the two orders place the same goals; the group whose
    // mean is exactly -1.0 (squads at -1.5 and -0.5) has origin tile -1, and frames its rows a tile over at this click.
    const click: Pt = [1.5, 12.5];
    expect(goalSet(SQUARE, [RIFLES], inf([-1.5, 10.5], [0.5, 10.5]), click, false)).toEqual(['0,12', '1,12']);
    expect(goalSet(SQUARE, [RIFLES], inf([-0.5, 10.5], [0.5, 10.5]), click, false)).toEqual(['0,12', '1,12']);
    expect(goalSet(SQUARE, [RIFLES], inf([-1.5, 10.5], [-0.5, 10.5]), click, false)).toEqual(['1,12', '1,13']);
  });
  it('an armour-and-infantry order is equivariant too', () => {
    const at: (readonly [number, Pt])[] = [[0, [5.5, 10.5]], [0, [6.5, 10.5]], [1, [6.5, 11.5]]];
    const r = equivariant([RIFLES, TANK], at, [4.5, 13.5]);
    expect(r.ok, `A ${r.a.join(' ')} / B ${r.b.join(' ')}`).toBe(true);
  });
  it('a map that is not square: the x and y extents are not swapped', () => {
    // 30 x 20: a tie on x is judged against the width and on y against the height. The group's mean is a whole tile in x and
    // in y at once (two squads, (11.5, 11.5) and (12.5, 12.5) give 12.0 and 12.0), and 12 sits between the two extents halved
    // (10 and 15), so an x judged against the height or a y judged against the width picks the other tile.
    const wide: Dim = { w: 30, h: 20 };
    let bad = 0;
    let total = 0;
    for (let cx = 1.5; cx < 29; cx += 4) for (let cy = 1.5; cy < 19; cy += 4) {
      total++;
      if (!equivariant([RIFLES], inf([11.5, 11.5], [12.5, 12.5]), [cx, cy], undefined, wide).ok) bad++;
    }
    expect({ bad, total }).toEqual({ bad: 0, total: 35 });
  });
  it('sweeps a grid of clicks over each group: no click breaks the symmetry', () => {
    const groups = [THREE, inf([5.5, 8.5], [6.5, 9.5]), inf([5.5, 10.5], [6.5, 10.5], [7.5, 10.5], [6.5, 11.5])];
    let bad = 0;
    let total = 0;
    for (const g of groups) for (let cx = 1.5; cx < 23; cx += 3) for (let cy = 1.5; cy < 23; cy += 3) {
      total++;
      if (!equivariant([RIFLES], g, [cx, cy]).ok) bad++;
    }
    expect({ bad, total }).toEqual({ bad: 0, total: 192 });
  });
});

describe('the loose units of a formation order are half-turn equivariant too (GH-1807)', () => {
  // The aircraft are left out of this formation, so they take the plain grid to the same click: the second site of the idiom.
  const LEAVES_AIR: FormationJson = {
    id: 'geq_attack',
    label: 'formation.attack.name',
    blurb: 'formation.attack.blurb',
    factions: ['kdf', 'sarim'],
    verb: 'attackMove',
    min_members: 2,
    elements: [
      { classes: ['armour'], shape: { kind: 'rank', spacing: 2, max_lateral: 6, rank_depth: 3 } },
      { classes: ['infantry'], shape: { kind: 'rank', spacing: 1, max_lateral: 3, rank_depth: 1 }, gap: 1 },
    ],
    exclude: ['aircraft'],
    march: { legs: false, leg_tiles: 8, pace: 'none', dress_s: 3 },
    arrival: { face: 'front', stance: 'none' },
    contact: { drill: 'press', call_radius_tiles: 12, quiet_s: 10 },
  };
  // Armour (the template's members) on a mean that is not a whole tile, so only the loose units' origin is in question.
  const TANKS: (readonly [number, Pt])[] = [[0, [5.5, 14.5]], [0, [6.5, 14.5]], [0, [6.5, 13.5]]];
  const sweep = (air: (readonly [number, Pt])[]): { bad: number; total: number; example: string } => {
    let bad = 0;
    let total = 0;
    let example = '';
    for (let cx = 1.5; cx < 23; cx += 3) for (let cy = 1.5; cy < 23; cy += 3) {
      total++;
      const r = equivariant([TANK, AIR], [...TANKS, ...air], [cx, cy], LEAVES_AIR);
      if (!r.ok) { bad++; if (example === '') example = `click ${cx},${cy}: A ${r.a.join(' ')} / B ${r.b.join(' ')}`; }
    }
    return { bad, total, example };
  };
  it('loose aircraft on a mean that is not a whole tile: B is the image of A at every click', () => {
    compileFormation(LEAVES_AIR);
    const r = sweep([[1, [5.5, 10.5]], [1, [6.5, 10.5]], [1, [6.5, 11.5]]]);
    expect({ bad: r.bad, total: r.total }, r.example).toEqual({ bad: 0, total: 64 });
  });
  it('loose aircraft on a map that is not square: the loose origin is judged against the right extent', () => {
    // 30 x 20 again; the two aircraft's mean is 12.0 in x and in y (between the two extents halved), the armour's is not a whole tile.
    const wide: Dim = { w: 30, h: 20 };
    const at: (readonly [number, Pt])[] = [[0, [5.5, 14.5]], [0, [6.5, 14.5]], [0, [6.5, 13.5]], [1, [11.5, 11.5]], [1, [12.5, 12.5]]];
    let bad = 0;
    let total = 0;
    for (let cx = 1.5; cx < 29; cx += 4) for (let cy = 1.5; cy < 19; cy += 4) {
      total++;
      if (!equivariant([TANK, AIR], at, [cx, cy], LEAVES_AIR, wide).ok) bad++;
    }
    expect({ bad, total }).toEqual({ bad: 0, total: 35 });
  });
});
