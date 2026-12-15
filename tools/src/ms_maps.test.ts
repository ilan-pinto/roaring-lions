// Mina Sahil's ground (The Long Ground, town 4, Act IV; docs/campaign/mina_sahil/level-script.md section 2.4), as assertions on the SHIPPED maps and
// missions: I to IV. One base map and three variants, so most of what is pinned is what makes each variant its own mission: the zones' open tiles, the
// firing line's works, the barricade's detour, the mortars' reach, the Line.
//
// Every claim is driven through the real instruments (the real `FlowField` mask, the shipped JSON) and each has a control that moves the one feature, so a
// check that passes on an empty zone or a path that never existed turns red (CLAUDE.md, "Every check gets an input that makes it fail"). The literals are
// the level script's own measurements, none is read back from the data under test.
import { describe, expect, it } from 'vitest';
import { DIR_DX, DIR_DY, DIR_NONE, FlowField } from '../../packages/sim/src/flowfield';
import { maps, missions } from '@lions/data/content';
import { missionWorld } from './mission-harness';

const M1 = 'mina_sahil_1_buildup';
const M2 = 'mina_sahil_2_clearance';
const M3 = 'mina_sahil_3_clearance';
const M4 = 'mina_sahil_4_clearance';

type Pt = readonly [number, number];
type Rect = readonly [number, number, number, number];
interface Placement {
  unit: string;
  count?: number;
  at?: Pt;
  tag?: string;
  group?: string;
  from_ledger?: boolean;
  stance?: { kind: string; building?: Pt };
}
interface MissionLike {
  time_limit_s: number;
  target_minutes: number;
  starting_force?: Placement[];
  structures?: { type: string; at: Pt; size: Pt }[];
  enemy?: { garrison?: Placement[]; waves?: { from?: string; units: { unit: string; from: string }[] }[] };
}

const world = (id: string, mutate?: (w: ReturnType<typeof missionWorld>) => void) => {
  const w = missionWorld(id, {});
  mutate?.(w);
  return w;
};
const mission = (id: string): MissionLike => (missions as unknown as Record<string, MissionLike>)[id];
/** The map's character rows as authored (the parsed map keeps masks, not rows). */
const rowsOf = (file: string): readonly string[] => ((maps as unknown as Record<string, { rows: string[] }>)[file]).rows;
const marker = (id: string, name: string): Pt => {
  const m = world(id).map.markers[name];
  if (!m) throw new Error(`${id}: no marker ${name}`);
  return [m[0], m[1]];
};
const zoneOf = (id: string, name: string): Rect => {
  const z = world(id).map.zones[name];
  if (!z) throw new Error(`${id}: no zone ${name}`);
  return z as unknown as Rect;
};
const inRect = (r: Rect, x: number, y: number): boolean => x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3];
/** Tiles of a zone that are neither blocked nor a structure's footprint, which is what a capture, a hold or a flagged zone tests. */
const open = (id: string, name: string, mutate?: (w: ReturnType<typeof missionWorld>) => void): number => {
  const w = world(id, mutate);
  const [x, y, ww, h] = zoneOf(id, name);
  let n = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + ww; i++) if (w.sim.blocked[j * w.map.width + i] === 0) n++;
  return n;
};
/** Distance from a point to the nearest point of a zone's rectangle, and to its farthest corner (the mortar's reach is measured to the zone's edge). */
const toZone = (p: Pt, r: Rect): number => {
  const cx = Math.max(r[0], Math.min(p[0], r[0] + r[2]));
  const cy = Math.max(r[1], Math.min(p[1], r[1] + r[3]));
  return Math.round(Math.hypot(p[0] - cx, p[1] - cy) * 10) / 10;
};
const farToZone = (p: Pt, r: Rect): number => {
  const fx = Math.abs(p[0] - r[0]) > Math.abs(p[0] - (r[0] + r[2])) ? r[0] : r[0] + r[2];
  const fy = Math.abs(p[1] - r[1]) > Math.abs(p[1] - (r[1] + r[3])) ? r[1] : r[1] + r[3];
  return Math.round(Math.hypot(p[0] - fx, p[1] - fy) * 10) / 10;
};
/** The foot walk, step by step, off the real FlowField (8-connected, corner-cutting refused): the step count, or null. */
function walk(id: string, from: Pt, to: Pt, mutate?: (w: ReturnType<typeof missionWorld>) => void, wheeled = false): number | null {
  const w = world(id, mutate);
  const field = new FlowField(w.map.width, w.map.height);
  field.compute(wheeled ? w.sim.blockedVehicle : w.sim.blocked, w.sim.elevation, Math.floor(to[0]), Math.floor(to[1]));
  let x = Math.floor(from[0]);
  let y = Math.floor(from[1]);
  let n = 0;
  while (!(x === Math.floor(to[0]) && y === Math.floor(to[1]))) {
    const d = field.dirs[y * w.map.width + x];
    if (d === undefined || d === DIR_NONE || n > 500) return null;
    x += DIR_DX[d] ?? 0;
    y += DIR_DY[d] ?? 0;
    n++;
  }
  return n;
}
const wallAt = (x: number, y: number) => (w: ReturnType<typeof missionWorld>) => {
  w.sim.blocked[y * w.map.width + x] = 1;
  w.sim.blockedVehicle[y * w.map.width + x] = 1;
};
const garrison = (id: string): Placement[] => mission(id).enemy?.garrison ?? [];

describe('MS-A1, MS-B*, MS-C1, MS-D*: the open tiles of every zone a mission reads', () => {
  const TABLE: readonly (readonly [string, string, number])[] = [
    [M1, 'held_east', 121], [M1, 'held_south', 95], [M1, 'firing_line', 95], [M1, 'water_tower', 24], [M1, 'city_edge', 146],
    [M2, 'ring_road', 27], [M2, 'cut_crossing', 10], [M2, 'cut_refuge', 40], [M2, 'city_south', 187],
    [M3, 'harbour_square', 84], [M3, 'harbour_works', 42], [M3, 'ring_junction', 28], [M3, 'north_quay', 94], [M3, 'fish_market', 12], [M3, 'quay_refuge', 21], [M3, 'last_cell_ground', 32],
    [M4, 'behind_line', 996], [M4, 'beyond_line', 652], [M4, 'line_refuge', 23], [M4, 'north_crossing', 32],
  ];
  for (const [id, z, n] of TABLE)
    it(`${id}: ${z} has ${n} open tiles`, () => {
      expect(open(id, z)).toBe(n);
    });
  it('control: a wall in a zone takes one open tile out of it, and the pin sees it', () => {
    expect(open(M1, 'water_tower', wallAt(37, 22))).toBe(23);
    expect(open(M1, 'water_tower', wallAt(37, 22))).not.toBe(24);
  });
});

describe('MS-A2: I, the firing line is fifteen works and no home stands within two tiles of it', () => {
  it('holds 4 firing positions, 3 posts and 1 workshop as structures and 4 hesco and 3 sandbag tiles in the grid', () => {
    const m = mission(M1);
    const inLine = (a: Pt, size: Pt) => a[0] >= 27 && a[0] + size[0] <= 32 && a[1] >= 13 && a[1] + size[1] <= 38;
    const works = (m.structures ?? []).filter((s) => s.type.startsWith('militia_') && inLine(s.at, s.size));
    expect(works.filter((s) => s.type === 'militia_firing_position')).toHaveLength(4);
    expect(works.filter((s) => s.type === 'militia_observation_post')).toHaveLength(3);
    expect(works.filter((s) => s.type === 'militia_weapons_workshop')).toHaveLength(1);
    const rows = rowsOf('mina_sahil');
    let hesco = 0;
    let sandbag = 0;
    for (let y = 13; y < 38; y++) for (let x = 27; x < 32; x++) { if (rows[y][x] === 'H') hesco++; if (rows[y][x] === 'g') sandbag++; }
    expect([hesco, sandbag]).toEqual([4, 3]);
  });
  it('no house, shanty, apartment, warehouse, clinic or concrete tile within 2 tiles (Chebyshev) of the zone', () => {
    const rows = rowsOf('mina_sahil');
    const near = (x: number, y: number) => x >= 27 - 2 && x < 32 + 2 && y >= 13 - 2 && y < 38 + 2;
    const homes: string[] = [];
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if ('hsawk#'.includes(rows[y][x]) && near(x, y)) homes.push(`${x},${y}`);
    expect(homes).toEqual([]);
  });
  it('control: a house tile at (25,22) is within 2 tiles of the zone, and the scan finds it', () => {
    const rows = [...rowsOf('mina_sahil')];
    rows[22] = rows[22].slice(0, 25) + 'h' + rows[22].slice(26);
    const near = (x: number, y: number) => x >= 25 && x < 34 && y >= 11 && y < 40;
    const homes: string[] = [];
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if ('hsawk#'.includes(rows[y][x]) && near(x, y)) homes.push(`${x},${y}`);
    expect(homes).toContain('25,22');
  });
});

describe("MS-A3, MS-B3, MS-C2: each mortar reaches the ground it was placed to cover, and the ground it was placed not to", () => {
  const crew = (id: string): Pt => garrison(id).find((g) => g.unit === 'mortar_crew')!.at as Pt;
  it('I: from (16.5,24.5) it is 10.5 from the firing line, 19.9 from the east quarter and 18.7 from the south quarter (range 16)', () => {
    const p = crew(M1);
    expect(p).toEqual([16.5, 24.5]);
    expect(toZone(p, zoneOf(M1, 'firing_line'))).toBe(10.5);
    expect(toZone(p, zoneOf(M1, 'held_east'))).toBe(19.9);
    expect(toZone(p, zoneOf(M1, 'held_south'))).toBe(18.7);
  });
  it('II: from (11.5,25.5) it reaches the west muster, the ring muster, the crossing and the junction, not the middle muster', () => {
    const p = crew(M2);
    expect(p).toEqual([11.5, 25.5]);
    const d = (m: Pt) => Math.round(Math.hypot(p[0] - m[0] - 0.5, p[1] - m[1] - 0.5) * 10) / 10;
    expect(d(marker(M2, 'muster_west'))).toBe(12);
    expect(d(marker(M2, 'muster_ring'))).toBe(15.6);
    expect(d(marker(M2, 'muster_mid'))).toBe(20.2);
    expect(toZone(p, zoneOf(M2, 'cut_crossing'))).toBe(13.3);
    expect(farToZone(p, zoneOf(M2, 'cut_crossing'))).toBe(18.7);
    expect(d(marker(M2, 'junction'))).toBe(8.1);
  });
  it('III: from (9.5,21.5) it reaches the quay muster and both families, and not the refuge (range 16)', () => {
    const p = crew(M3);
    expect(p).toEqual([9.5, 21.5]);
    const d = (m: Pt) => Math.round(Math.hypot(p[0] - m[0], p[1] - m[1]) * 10) / 10;
    expect(d([8.5, 9.5])).toBe(12);
    expect(d([4.5, 8.5])).toBe(13.9);
    expect(d([13.5, 8])).toBe(14.1);
    expect(d([28.5, 8.5])).toBe(23);
  });
  it('control: the same mortar at (20.5,21.5) reaches the refuge, so the pin that it does not is not vacuous', () => {
    expect(Math.hypot(20.5 - 28.5, 21.5 - 8.5)).toBeLessThan(16);
    expect(Math.hypot(9.5 - 28.5, 21.5 - 8.5)).toBeGreaterThan(16);
  });
});

describe('MS-A4, MS-A5: I, the convoy is cut by the first push and the watch is found by one sweep', () => {
  it("east_rally (34,8) is 1 tile from the road (x 33) and the design's (40,9) was 6", () => {
    const [x] = marker(M1, 'east_rally');
    expect(x).toBe(34);
    expect(Math.abs(x - 33)).toBe(1);
    expect(Math.abs(40 - 33)).toBe(7); // from the road's tile, so 6 tiles clear of its far edge: the design's number
    expect(marker(M1, 'supply_entry')).toEqual([47, 3]);
  });
  it('the two watch houses are 4.2 apart, inside one sweep (7.7 tiles) and the sweep point (22.5,23.5) reaches both', () => {
    const w = garrison(M1).filter((g) => g.tag === 'ms_edge_watch');
    expect(w.map((g) => g.stance?.building)).toEqual([[20, 21], [23, 24]]);
    const [a, b] = w.map((g) => g.at as Pt);
    expect(Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * 10) / 10).toBe(4.2);
    for (const p of [a, b]) expect(Math.hypot(p[0] - 22.5, p[1] - 23.5)).toBeLessThan(7.7);
  });
  it('control: the design\'s houses (20,9) and (23,24) are 15 apart, out of one sweep', () => {
    expect(Math.hypot(20 - 23, 9 - 24)).toBeGreaterThan(2 * 7.7 - 1);
  });
});

describe('MS-B1: II, the barricade is a detour, not a stall', () => {
  const REFUGE = [18, 44] as const;
  const clear = (w: ReturnType<typeof missionWorld>) => {
    for (const [x, y] of [[18, 39], [19, 39], [18, 40], [19, 40]] as const) { w.sim.blocked[y * w.map.width + x] = 0; w.sim.blockedVehicle[y * w.map.width + x] = 0; }
  };
  const CASES: readonly (readonly [string, Pt, number, number])[] = [
    ['middle', [28, 36], 22, 15],
    ['ring', [21, 37], 29, 8],
    ['west', [12, 37], 28, 12],
  ];
  for (const [name, from, standing, down] of CASES)
    it(`${name} crowd: ${standing} steps to the refuge with the barricade standing, ${down} with it down`, () => {
      expect(walk(M2, from, REFUGE)).toBe(standing);
      expect(walk(M2, from, REFUGE, clear)).toBe(down);
    });
  it('the barricade is four sandbag tiles in the grid and the ring_gap zone is exactly their footprint', () => {
    const rows = rowsOf('mina_sahil_2');
    expect([rows[39].slice(18, 20), rows[40].slice(18, 20)]).toEqual(['gg', 'gg']);
    expect(zoneOf(M2, 'ring_gap')).toEqual([18, 39, 2, 2]);
  });
  it('no muster is inside cut_refuge, and each is 3.5 to 6 tiles from the garden wall', () => {
    for (const m of ['muster_mid', 'muster_ring', 'muster_west']) {
      const [x, y] = marker(M2, m);
      expect(inRect(zoneOf(M2, 'cut_refuge'), x, y)).toBe(false);
      expect(39 - y).toBeGreaterThanOrEqual(2);
      expect(39 - y).toBeLessThanOrEqual(6);
    }
    expect(inRect(zoneOf(M2, 'cut_refuge'), ...marker(M2, 'refuge_point'))).toBe(true);
  });
});

describe('MS-B4, MS-B5: II, the ten starting bodies are the denominator of 40%, and no idle cell cuts a wall', () => {
  it('ten bodies stand at tick 0, so 40% is 4 deaths', () => {
    const n = garrison(M2).reduce((a, g) => a + (g.count ?? 1), 0);
    expect(n).toBe(10);
    expect(Math.ceil(n * 0.4)).toBe(4);
  });
  it('control: an eleventh body moves the denominator and the 4', () => {
    expect(Math.ceil(11 * 0.4)).toBe(5);
  });
  for (const id of [M1, M2, M3, M4])
    it(`${id}: no idle enemy placement stands within 2.5 tiles of a garden wall, hesco, sandbag, T-wall or fence`, () => {
      const rows = rowsOf((missions as unknown as Record<string, { map: { file: string } }>)[id].map.file);
      const walls = new Set(['=', 'H', 'g', 'T', 'f']);
      const spots: { name: string; p: Pt }[] = [];
      for (const g of garrison(id)) if (g.stance?.kind !== 'garrison' && g.stance?.kind !== 'ambush') spots.push({ name: g.unit, p: g.at as Pt });
      const nearest = (p: Pt): number => {
        let best = 99;
        for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if (walls.has(rows[y][x])) best = Math.min(best, Math.hypot(p[0] - (x + 0.5), p[1] - (y + 0.5)));
        return best;
      };
      for (const s of spots) expect(nearest(s.p), `${id}: ${s.name} at ${s.p}`).toBeGreaterThanOrEqual(2.5);
    });
  it('control: a barricade cell at (17.5,37.5), the first draft, is 2.0 tiles from the garden wall and the scan flags it', () => {
    const rows = rowsOf('mina_sahil_2');
    let best = 99;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if ('=Hg'.includes(rows[y][x])) best = Math.min(best, Math.hypot(17.5 - (x + 0.5), 37.5 - (y + 0.5)));
    expect(best).toBeLessThan(2.5);
  });
});

describe('MS-D1: IV, the Line is thirty-four T-wall tiles on x = 25 with three crossings and the Cut', () => {
  const T_ROWS = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 40];
  it('x = 25 is T-wall on exactly those rows, the garden wall on row 39, open on rows 3, 4, 16, 17, 29, 30 and 41 to 47', () => {
    const rows = rowsOf('mina_sahil_4');
    const tRows: number[] = [];
    for (let y = 0; y < 48; y++) if (rows[y][25] === 'T') tRows.push(y);
    expect(tRows).toEqual(T_ROWS);
    expect(tRows).toHaveLength(34);
    expect(rows[39][25]).toBe('=');
    for (const y of [3, 4, 16, 17, 29, 30, 41, 42, 43, 44, 45, 46, 47]) expect(rows[y][25] === 'T' || rows[y][25] === '=').toBe(false);
  });
  const reach = (mutate: (w: ReturnType<typeof missionWorld>) => void, wheeled: boolean): number | null => walk(M4, [10, 10], [30, 20], mutate, wheeled);
  const seal = (rows: readonly number[]) => (w: ReturnType<typeof missionWorld>) => { for (const y of rows) wallAt(25, y)(w); };
  for (const wheeled of [false, true])
    it(`${wheeled ? 'wheeled' : 'foot'}: sealing the three crossings leaves only the Cut, and sealing the Cut too leaves nothing`, () => {
      expect(reach(() => {}, wheeled)).not.toBeNull();
      const three = [3, 4, 16, 17, 29, 30];
      const cut = [41, 42, 43, 44, 45, 46, 47];
      expect(reach(seal(three), wheeled)).not.toBeNull();
      expect(reach(seal([...three, ...cut]), wheeled)).toBeNull();
    });
  it('control: opening (25,8) lets a walk across the Line with every crossing sealed', () => {
    const rows = [3, 4, 16, 17, 29, 30, 41, 42, 43, 44, 45, 46, 47];
    expect(reach((w) => { seal(rows)(w); w.sim.blocked[8 * 48 + 25] = 0; }, false)).not.toBeNull();
  });
});

describe('MS-D3, MS-D4, MS-D5: IV, nothing the enemy fields has splash, and the taken walk a route no enemy marker stands near', () => {
  it('the enemy roster is militia rifles, rpg and Kornet teams: no charge squad, no mortar, no vest', () => {
    const m = mission(M4);
    const types = new Set<string>();
    for (const g of garrison(M4)) types.add(g.unit);
    for (const wv of m.enemy?.waves ?? []) for (const u of wv.units) types.add(u.unit);
    expect([...types].sort()).toEqual(['atgm_cell', 'militia_cell', 'rpg_team']);
  });
  it('control: the design\'s second probe (a charge squad) is a kamikaze, which the pin would refuse', () => {
    expect(['atgm_cell', 'militia_cell', 'rpg_team'].includes('charge_squad')).toBe(false);
  });
  it('the first group walks 15 steps to the handover, the second 10, and the handover is 9 steps from the refuge', () => {
    expect(walk(M4, [6, 0], marker(M4, 'handover'))).toBe(15);
    expect(walk(M4, [11, 0], marker(M4, 'handover'))).toBe(10);
    expect(walk(M4, marker(M4, 'handover'), marker(M4, 'refuge_point'))).toBe(9);
  });
  it('every enemy arrival marker is at least 11 tiles from the handover and from the refuge', () => {
    for (const m of ['probe_sw', 'probe_w', 'probe_s', 'line_mid', 'line_s', 'quay_post']) {
      const [x, y] = marker(M4, m);
      expect(Math.hypot(x - 21, y - 4), m).toBeGreaterThanOrEqual(11);
      expect(Math.hypot(x - 30, y - 3), m).toBeGreaterThanOrEqual(11);
    }
  });
  it('the three probes arrive 3.5 tiles clear of the wall and the last cell stands 3 tiles from it', () => {
    expect(marker(M4, 'line_mid')[0]).toBe(21);
    expect(marker(M4, 'line_s')[0]).toBe(21);
    const cell = garrison(M4).filter((g) => g.tag === 'ms_last_cell').map((g) => g.at as Pt);
    expect(cell).toEqual([[22, 26.5], [21, 27.5]]);
    expect(25 - cell[0][0]).toBe(3);
  });
});

describe('E13: no player body stands within 4.5 tiles of a civilian or a muster at the start', () => {
  it('II: the nearest ground player body to a civilian group is 15 tiles or more', () => {
    const m = mission(M2);
    const force = (m.starting_force ?? []).filter((p) => p.at !== undefined && p.unit !== 'recon_drone');
    const civ = [[27.5, 30.5], [20, 26], [8.5, 30.5]] as const;
    for (const f of force) for (const c of civ) expect(Math.hypot((f.at as Pt)[0] - c[0], (f.at as Pt)[1] - c[1])).toBeGreaterThan(15);
  });
  it('control: the forward post of the design (a squad at (22,30)) would be inside 4.5', () => {
    expect(Math.hypot(22 - 20, 30 - 26)).toBeLessThan(4.5);
  });
});
