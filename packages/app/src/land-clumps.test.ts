/**
 * GH-3187: a map's `land.plants: "clumps"`, held on the four Tel Marum maps with the block written into their JSON here
 * (no shipped map carries it yet; the first test pins that).
 *
 * What these serve: the fight stays visible. The plants gather at the edges and thin on the open field, nothing placed
 * stands over a man but the trees, and no tree stands on a start, an objective, a written position or a lane.
 * Oracles are literals: the markers, zones and written positions below are typed from the map, mission and versus
 * files, never read through the code under test, and the distances are restated from the rule (2 tiles from a place, none from a lane's edge).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, mapManifest, type MapJson, type ParsedMap } from '@lions/data';
import { maps as shipped, missions } from '@lions/data/content';
import { LANDED, maps } from './land-before.fixture';
import { composeTerrainFrom } from '@lions/render/three';
import { crownMask, liftCrowns, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { authoredTiles } from '../../../tools/content_manifest.mjs';
import { decorFamiliesFor } from './mesh-catalogue';
import { landTonesFor } from './renderer-options';
import { terrainTonesFor } from './terrain-themes';
import { authoredFor, protectedTiles, treeClearMask, type AuthoredTiles } from './tree-clear';

const BG = paletteColor('shadow.1');
const MAPS = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const;
type Id = (typeof MAPS)[number];

/** The map's JSON with the block written in, as the file will carry it. */
function withBlock(id: Id): MapJson {
  return { ...(maps[id] as MapJson), land: { plants: 'clumps' } };
}

/** Every mission and versus file that uses map `id`, as `tools/content_manifest.mjs` finds them. */
function users(id: Id): unknown[] {
  const versus: unknown[] = [];
  for (const dir of ['data/versus', 'data/versus/modes']) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) versus.push(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
  }
  return [
    ...Object.values(missions).filter((m) => (m as { map?: { file?: string } }).map?.file === id),
    ...versus.filter((v) => (v as { map?: string }).map === id),
  ];
}

interface Built {
  readonly parsed: ParsedMap;
  readonly input: TerrainInput;
  readonly decor: readonly DecorPlacement[];
  readonly authored: AuthoredTiles;
}

/** The terrain as the renderer composes it. `clumps`: the block is in the file and the manifest lists its written tiles. */
function compose(id: Id, clumps: boolean): Built {
  const parsed = parseMap(clumps ? withBlock(id) : (maps[id] as MapJson));
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const authored = authoredTiles(users(id));
  // The manifest lists no written tiles until a map carries the block, so the mask is made from the files here.
  const tones = clumps ? { ...landTonesFor(parsed), treeClear: treeClearMask(parsed, authored) } : landTonesFor(parsed);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { parsed, input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, authored };
}

const today = Object.fromEntries(MAPS.map((id) => [id, compose(id, false)])) as Record<Id, Built>;
const clumped = Object.fromEntries(MAPS.map((id) => [id, compose(id, true)])) as Record<Id, Built>;

/** A tree the open-ground pass placed: the theme's cedar on a tile with no symbol of its own and no cover (a grove's or a
 *  cover tile's tree is the map author's, and stays where the author put it). `0` is the literal for "no symbol". */
function openTrees(b: Built): DecorPlacement[] {
  const { parsed } = b;
  return b.decor.filter((p) => {
    const t = Math.floor(p.z) * parsed.width + Math.floor(p.x);
    return p.family === 'cedar' && parsed.decor[t] === 0 && parsed.cover[t] === 0;
  });
}

/** How far the point `(px, pz)` lies from the rectangle of tiles `[x, y, w, h]`: 0 inside it. */
function gap(px: number, pz: number, r: readonly [number, number, number, number]): number {
  return Math.hypot(Math.max(r[0] - px, 0, px - (r[0] + r[2])), Math.max(r[1] - pz, 0, pz - (r[1] + r[3])));
}
const tile = (x: number, y: number): readonly [number, number, number, number] => [x, y, 1, 1];

/** Whether relief stands within two tiles of the placement's tile: a `^` ridge (4) or a knoll (3), literals, or higher
 *  ground. */
function atFoot(m: ParsedMap, p: DecorPlacement): boolean {
  const x = Math.floor(p.x);
  const y = Math.floor(p.z);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= m.width || ny >= m.height) continue;
      const d = m.decor[ny * m.width + nx] as number;
      if (d === 4 || d === 3 || (m.elevation[ny * m.width + nx] as number) > (m.elevation[y * m.width + x] as number)) return true;
    }
  }
  return false;
}

/**
 * LITERALS, typed from `data/maps/tel_marum*.json`, `data/missions/tel_marum_*.json`, `data/versus/tel_marum.json` and
 * `data/versus/modes/tel_marum.json`: every marker, every zone of 100 tiles or fewer, and every position written as
 * numbers (floored to its tile). `tel_marum`'s `valley_floor` zone (36 by 30) is the whole plain and is not here.
 */
const PLACES: Record<Id, readonly (readonly [number, number, number, number])[]> = {
  tel_marum: [
    // markers
    tile(24, 44), tile(24, 29), tile(24, 24), tile(24, 14), tile(10, 14), tile(24, 12), tile(28, 16), tile(20, 16), tile(25, 6), tile(25, 2), tile(8, 4),
    // zones
    [22, 12, 5, 6], [27, 15, 3, 3], [19, 15, 3, 3], [21, 22, 7, 5], [24, 3, 3, 2], [22, 42, 5, 4], [22, 27, 2, 2],
    // versus: the two camps (2 by 2 each), the four tunnels' points
    [20, 46, 2, 2], [25, 14, 2, 2],
    tile(22, 44), tile(14, 38), tile(12, 30), tile(26, 44), tile(34, 40), tile(38, 34), tile(22, 17), tile(16, 22), tile(13, 27), tile(29, 17), tile(33, 22), tile(36, 27),
    // versus modes: the two flag grounds and the two written point zones
    [24, 26, 5, 5], [19, 35, 5, 5], [18, 25, 7, 5], [14, 36, 8, 6],
  ],
  tel_marum_1: [
    tile(24, 44), tile(24, 29), tile(24, 24), tile(24, 13), tile(14, 32), tile(24, 39), tile(34, 33), tile(15, 19), tile(33, 15), tile(25, 6), tile(25, 2),
    tile(24, 25), tile(38, 28), tile(45, 22), tile(45, 10), tile(36, 5), tile(23, 46),
    [21, 22, 7, 5], [22, 42, 5, 4],
    // the mission: the starting force, the civilians, the garrisons
    tile(24, 42), tile(22, 43), tile(27, 44), tile(22, 45), tile(23, 43), tile(21, 24),
    tile(33, 16), tile(15, 19), tile(11, 22), tile(24, 13), tile(27, 16),
  ],
  tel_marum_2: [
    tile(24, 44), tile(22, 35), tile(20, 28), tile(29, 14), tile(15, 19), tile(35, 19), tile(25, 6), tile(25, 2), tile(8, 4), tile(23, 46),
    [17, 26, 7, 5], [28, 21, 2, 2], [14, 18, 3, 3], [34, 18, 3, 3],
    tile(27, 44), tile(22, 45), tile(26, 45), tile(24, 46), tile(21, 44), tile(23, 43), tile(28, 21),
    tile(15, 20), tile(16, 19), tile(36, 19), tile(23, 21), tile(29, 14), tile(27, 23),
  ],
  tel_marum_3: [
    tile(24, 44), tile(22, 19), tile(29, 36), tile(33, 16), tile(10, 14), tile(33, 11), tile(36, 12), tile(30, 12), tile(25, 6), tile(25, 2), tile(8, 4), tile(23, 46),
    [30, 9, 7, 5], [35, 11, 3, 3], [29, 11, 3, 3], [26, 35, 8, 4], [24, 3, 3, 2], [22, 42, 5, 4],
    tile(27, 44), tile(26, 45), tile(22, 45), tile(20, 45), tile(24, 46), tile(22, 43), tile(23, 43), tile(27, 5),
    tile(31, 12), tile(35, 12), tile(30, 11), tile(10, 11), tile(34, 10), tile(33, 8), tile(23, 8), tile(4, 23),
  ],
};

/** LITERALS: where each map's forces set out from. The missions' `player_start`; the versus file's two camps. */
const STARTS: Record<Id, readonly (readonly [number, number])[]> = {
  tel_marum: [[20, 46], [25, 14]],
  tel_marum_1: [[24, 44]],
  tel_marum_2: [[24, 44]],
  tel_marum_3: [[24, 44]],
};

describe('GH-3187 land.plants: dark on every shipped map, and one switch', () => {
  it('only the four Tel Marum maps, the four Beit Sahwan maps (GH-3325), the eight hill maps (GH-3389), the four Mina Sahil maps (GH-3390) and the salt flat\'s and the wadi\'s four (GH-3394) hand the renderer clumps, and the manifest lists written tiles for them alone', () => {
    const ids = Object.keys(shipped) as (keyof typeof shipped)[];
    expect(ids.length).toBeGreaterThan(40);
    // The pin a map's turning-on edits: the maps whose files carry a block, and the manifest entries with the key.
    // GH-3392: the green hills' pasture asks for no clumps, so its maps are drawn from no written tile.
    const pasture = LANDED.filter((id) => parseMap(shipped[id as keyof typeof shipped] as MapJson).land?.ground === 'pasture');
    expect(pasture).toEqual(['tile_green', 'wadi_halam_basin', 'wadi_halam_2', 'wadi_halam_3', 'wadi_halam_4', 'wadi_halam_5']);
    const clumped = LANDED.filter((id) => !(pasture as string[]).includes(id));
    expect(clumped).toEqual(['beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4', 'milh_flats', 'milh_flats_l', 'long_crest', 'qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4', 'tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3', 'umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4', 'wadi_tarfan', 'wadi_tarfan_l']);
    expect(Object.entries(mapManifest).filter(([, m]) => 'authored' in m).map(([id]) => id)).toEqual(clumped);
    for (const id of ids) {
      const parsed = parseMap(shipped[id] as MapJson);
      const tones = landTonesFor(parsed);
      if (clumped.includes(id)) {
        expect(tones.clumps, id).toBe(true);
        expect(tones.treeClear, id).toBeInstanceOf(Uint8Array);
        // The file's own tiles are the ones the manifest was made from, with the tiles code stands a force on beside them.
        const written = authoredTiles(users(id as Id));
        expect(authoredFor(id).starts, id).toEqual(written.starts);
        expect(authoredFor(id).points, id).toEqual(written.points);
        expect(written.starts.length + written.points.length, id).toBeGreaterThan(0);
        continue;
      }
      expect('clumps' in tones, id).toBe(false);
      expect('treeClear' in tones, id).toBe(false);
      expect(tones, id).toEqual(terrainTonesFor(parsed));
      expect(authoredFor(id), id).toEqual({ starts: [], points: [] });
    }
  });

  it('a map whose file carries the block is handed the switch and a mask of one byte a tile', () => {
    for (const id of MAPS) {
      const parsed = parseMap(withBlock(id));
      const tones = landTonesFor(parsed);
      expect(tones.clumps).toBe(true);
      expect(tones.treeClear).toBeInstanceOf(Uint8Array);
      expect((tones.treeClear as Uint8Array).length).toBe(parsed.width * parsed.height);
      expect(Array.from(tones.treeClear as Uint8Array)).toEqual(Array.from(treeClearMask(parsed, authoredFor(id))));
      // Nothing else of the theme moves.
      const rest: Record<string, unknown> = { ...tones };
      delete rest.clumps;
      delete rest.treeClear;
      expect(rest).toEqual(terrainTonesFor(parsed));
    }
  });

  it('the builders are given the switch and the mask only on a map that carries the block', () => {
    for (const id of MAPS) {
      expect('clumps' in today[id].input, id).toBe(false);
      expect('treeClear' in today[id].input, id).toBe(false);
      expect(clumped[id].input.clumps, id).toBe(true);
      expect(Array.from(clumped[id].input.treeClear as Uint8Array), id).toEqual(Array.from(treeClearMask(clumped[id].parsed, clumped[id].authored)));
    }
  });

  it('the tool lists what the files write: the literals above are what it finds, to the tile', () => {
    for (const id of MAPS) {
      const { authored, parsed } = clumped[id];
      expect(authored.starts.map(([x, y]) => `${x},${y}`).sort(), id).toEqual(STARTS[id].map(([x, y]) => `${x},${y}`).sort());
      // Every tile the tool found lies in one of the literal places, and every literal place that is not a marker or a
      // zone of the map (those the mask reads from the map itself) holds a tile the tool found.
      for (const [x, y] of authored.points) expect(PLACES[id].some((r) => gap(x + 0.5, y + 0.5, r) === 0), `${id} ${x},${y}`).toBe(true);
      const kept = protectedTiles(parsed, authored).places;
      for (const r of PLACES[id]) {
        for (let dy = 0; dy < r[3]; dy++) for (let dx = 0; dx < r[2]; dx++) expect(kept[(r[1] + dy) * parsed.width + r[0] + dx], `${id} ${r[0] + dx},${r[1] + dy}`).toBe(1);
      }
    }
  });
});

describe('GH-3187 the tree rule: no tree of a group on the fight', () => {
  it('the mask, on a hand-made map: 4 tiles round where a force forms up, marked as camp ground, and 2 more round a place at its edge', () => {
    const W = 32;
    const flat = (markers: Record<string, [number, number]>) => ({
      width: W,
      height: W,
      blocked: new Uint8Array(W * W),
      boulder: new Uint8Array(W * W),
      elevation: new Uint8Array(W * W),
      markers,
      zones: {},
      tunnels: [],
      grove: null,
    });
    // The first two bits: kept clear and camp ground. The third (a marker's open middle) is the next test's.
    const count = (m: Uint8Array, v: number): number => m.reduce((n, b) => n + ((b & 3) === v ? 1 : 0), 0);
    // A written start: the 9 by 9 block round it reads 3 (kept clear, and a camp's ground), and nothing else is kept.
    const start = treeClearMask(flat({}), { starts: [[15, 15]], points: [] });
    expect(count(start, 3)).toBe(81);
    expect(count(start, 0)).toBe(W * W - 81);
    for (let y = 11; y <= 19; y++) for (let x = 11; x <= 19; x++) expect(start[y * W + x], `${x},${y}`).toBe(3);
    // A marker named for a start is a camp too; a marker with another name is a place: 5 by 5, and reads 1.
    const named = treeClearMask(flat({ start_line: [15, 15] }), { starts: [], points: [] });
    expect(count(named, 3)).toBe(81);
    const other = treeClearMask(flat({ hollow: [15, 15] }), { starts: [], points: [] });
    expect(count(other, 3)).toBe(0);
    expect(count(other, 1)).toBe(25);
    // A unit placed at the camp's edge, 4 tiles along the line: the 2 tiles round it are the camp's ground too, so the
    // block grows two columns. One placed 5 tiles off is outside the camp, and its 5 by 5 block reads 1 where the camp's
    // does not reach.
    const edge = treeClearMask(flat({}), { starts: [[15, 15]], points: [[11, 15]] });
    expect(count(edge, 3)).toBe(81 + 2 * 5);
    for (let y = 13; y <= 17; y++) for (const x of [9, 10]) expect(edge[y * W + x], `${x},${y}`).toBe(3);
    const off = treeClearMask(flat({}), { starts: [[15, 15]], points: [[10, 15]] });
    expect(count(off, 3)).toBe(81);
    expect(count(off, 1)).toBe(25 - 2 * 5);
  });

  it('GH-3389: a stood body by a place clears a camp\'s ground, and in an olive basin its own 3 by 3 and no more', () => {
    // Falsify: in `treeClearMask`, `const orchard = map.grove === ORCHARD_GROVE` -> `const orchard = false` (the basin
    // spreads), -> `true` (the plain map stops spreading); or drop `if (orchard) grow(kept.formed, ...)`.
    const W = 24;
    const camp = (grove: 'olive' | null): string[] => {
      const map = {
        width: W,
        height: W,
        blocked: new Uint8Array(W * W),
        boulder: new Uint8Array(W * W),
        elevation: new Uint8Array(W * W),
        markers: { a: [10, 10] as [number, number] },
        zones: {},
        tunnels: [],
        grove,
      };
      const m = treeClearMask(map, { starts: [], points: [], formed: [[10, 10]] });
      const out: string[] = [];
      for (let t = 0; t < m.length; t++) if (((m[t] as number) & 2) !== 0) out.push(`${t % W},${Math.floor(t / W)}`);
      return out;
    };
    // Plain ground: the body stands on the marker, a place, so that tile spreads 2 more: 5 by 5.
    expect(camp(null)).toHaveLength(25);
    // The basin: 3 by 3 round the body.
    expect(camp('olive')).toEqual(['9,9', '10,9', '11,9', '9,10', '10,10', '11,10', '9,11', '10,11', '11,11']);
  });

  it('the mask, on a hand-made map: 2 tiles round a place, a zone of 100 tiles and not one of 101, a lane 3 wide and no more', () => {
    const W = 24;
    const flat = (markers: Record<string, [number, number]>, zones: Record<string, [number, number, number, number]>, tunnels: ParsedMap['tunnels'] = []) => ({
      width: W,
      height: W,
      blocked: new Uint8Array(W * W),
      boulder: new Uint8Array(W * W),
      elevation: new Uint8Array(W * W),
      markers,
      zones,
      tunnels,
      grove: null,
    });
    const on = (m: Uint8Array): string[] => {
      const out: string[] = [];
      for (let t = 0; t < m.length; t++) if (m[t] !== 0) out.push(`${t % W},${Math.floor(t / W)}`);
      return out;
    };
    // One marker: itself protected, and the mask is the 5 by 5 block round it.
    const one = flat({ a: [10, 10] }, {});
    expect(on(protectedTiles(one, { starts: [], points: [] }).places)).toEqual(['10,10']);
    const m1 = treeClearMask(one, { starts: [], points: [] });
    expect(on(m1).length).toBe(25);
    for (let y = 8; y <= 12; y++) for (let x = 8; x <= 12; x++) expect((m1[y * W + x] as number) & 3).toBe(1);
    // GH-3389: the third bit is the marker's round middle, 13 of those 25 tiles (within 2, centre to centre), and no
    // point of a mission's files has one.
    expect(Array.from(m1).filter((b) => (b & 4) !== 0).length).toBe(13);
    expect([m1[8 * W + 10], m1[9 * W + 9], m1[8 * W + 9], m1[8 * W + 8]]).toEqual([5, 5, 1, 1]);
    expect(Array.from(treeClearMask(flat({}, {}), { starts: [], points: [[10, 10]] })).filter((b) => (b & 4) !== 0).length).toBe(0);
    // A zone of 10 by 10 is an objective; one of 101 tiles is ground.
    expect(on(protectedTiles(flat({}, { z: [2, 2, 10, 10] }), { starts: [], points: [] }).places).length).toBe(100);
    expect(on(protectedTiles(flat({}, { z: [0, 0, 101, 1] }), { starts: [], points: [] }).places).length).toBe(0);
    // A written point and a start are places too, and so is each point of a tunnel the map itself carries.
    expect(on(protectedTiles(flat({}, {}), { starts: [[3, 4]], points: [[8, 9]] }).places)).toEqual(['3,4', '8,9']);
    const dug = flat({}, {}, [{ id: 't', points: [[5, 5], [9, 7]], digTilesPerS: 1, preDug: true }]);
    expect(on(protectedTiles(dug, { starts: [], points: [] }).places)).toEqual(['5,5', '9,7']);
    // A lane on open flat ground is the straight row from the start to the marker, and no lane without a start.
    const lane = flat({ goal: [20, 12] }, {});
    expect(on(protectedTiles(lane, { starts: [], points: [] }).routes)).toEqual([]);
    const routes = on(protectedTiles(lane, { starts: [[4, 12]], points: [] }).routes);
    expect(routes).toEqual(Array.from({ length: 17 }, (_, i) => `${4 + i},12`));
    // Midway, far from both ends' own 2 tiles: the route's row and one row to each side, and no further.
    const m2 = treeClearMask(lane, { starts: [[4, 12]], points: [] });
    for (const y of [11, 12, 13]) expect(m2[y * W + 12], `row ${y}`).toBe(1);
    for (const y of [9, 10, 14, 15]) expect(m2[y * W + 12], `row ${y}`).toBe(0);
    // A wall across the row: the lane goes round it, on open tiles only, and still arrives.
    const walled = flat({ goal: [20, 12] }, {});
    for (let y = 6; y <= 18; y++) walled.blocked[y * W + 12] = 1;
    const round = on(protectedTiles(walled, { starts: [[4, 12]], points: [] }).routes);
    expect(round).toContain('4,12');
    expect(round).toContain('20,12');
    for (const k of round) expect(walled.blocked[Number(k.split(',')[1]) * W + Number(k.split(',')[0])]).toBe(0);
    expect(round.some((k) => k === '12,5' || k === '12,19')).toBe(true);
    // One blocked tile in the row: the lane steps round it and never across its corner, so it is five tiles and not three.
    const post = flat({ goal: [13, 11] }, {});
    post.blocked[11 * W + 12] = 1;
    const stepped = on(protectedTiles(post, { starts: [[11, 11]], points: [] }).routes);
    expect(stepped).toHaveLength(5);
    expect(stepped.includes('11,10') || stepped.includes('11,12')).toBe(true);
    // A boulder field closes a tile to wheels, so a lane goes round it too.
    const stony = flat({ goal: [20, 12] }, {});
    for (let y = 6; y <= 18; y++) stony.boulder[y * W + 12] = 1;
    for (const k of on(protectedTiles(stony, { starts: [[4, 12]], points: [] }).routes)) expect(stony.boulder[Number(k.split(',')[1]) * W + Number(k.split(',')[0])]).toBe(0);
  });

  for (const id of MAPS) {
    it(`${id}: every tree of a group stands 2 tiles or more from every start, objective and written position`, () => {
      const trees = openTrees(clumped[id]);
      expect(trees.length).toBeGreaterThan(10);
      let nearest = Infinity;
      for (const p of trees) for (const r of PLACES[id]) nearest = Math.min(nearest, gap(p.x, p.z, r));
      expect(nearest).toBeGreaterThanOrEqual(2);
      // Not vacuous: today's single trees do stand on the fight.
      let was = Infinity;
      for (const p of openTrees(today[id])) for (const r of PLACES[id]) was = Math.min(was, gap(p.x, p.z, r));
      expect(was).toBeLessThan(2);
    });

    it(`${id}: no tree of a group stands in a lane, and a lane runs from each start to every marker it can reach`, () => {
      const { parsed, authored } = clumped[id];
      const routes = protectedTiles(parsed, authored).routes;
      const cells: (readonly [number, number, number, number])[] = [];
      for (let t = 0; t < routes.length; t++) if (routes[t] !== 0) cells.push(tile(t % parsed.width, Math.floor(t / parsed.width)));
      expect(cells.length).toBeGreaterThan(40);
      // The lane is the route and a tile to each side; a trunk stands outside it: 1 from the route's own tiles.
      let nearest = Infinity;
      for (const p of openTrees(clumped[id])) for (const r of cells) nearest = Math.min(nearest, gap(p.x, p.z, r));
      expect(nearest).toBeGreaterThanOrEqual(1);
      // Each start is on a route, and so is every marker that stands on open ground (a route ends on its marker).
      for (const [x, y] of STARTS[id]) expect(routes[y * parsed.width + x], `start ${x},${y}`).toBe(1);
      let reached = 0;
      for (const [x, y] of Object.values(parsed.markers)) reached += routes[Math.floor(y) * parsed.width + Math.floor(x)] as number;
      expect(reached).toBeGreaterThanOrEqual(Object.keys(parsed.markers).length - 2);
      // Every route tile is open to wheels.
      for (let t = 0; t < routes.length; t++) if (routes[t] !== 0) expect(parsed.blocked[t] + parsed.boulder[t], `tile ${t}`).toBe(0);
    });

    it(`${id}: the rule moves groups, it does not empty the map: seven tenths of today's open-ground trees, in groups`, () => {
      const was = openTrees(today[id]).length;
      const now = openTrees(clumped[id]);
      expect(was).toBeGreaterThanOrEqual(18);
      expect(now.length).toBeGreaterThanOrEqual(15);
      // Seven tenths, not the four fifths it was: since run 9 no two trunks stand under two tiles apart, and a tree that
      // would is left out (tel_marum_1 keeps 27 of 36).
      console.log(`[tree rule ${id}] ${now.length} open-ground trees in groups, ${was} single ones today`);
      expect(now.length).toBeGreaterThanOrEqual(was * 0.7);
      // In groups: most trees have another within 2.2 tiles (a group's trees stand 2.02 to 2.15 from its first).
      const paired = now.filter((p) => now.some((q) => q !== p && Math.hypot(p.x - q.x, p.z - q.z) <= 2.2)).length;
      expect(paired / now.length).toBeGreaterThan(0.6);
      // And none at the foot of relief, where today some do stand: a tree roll there is oak scrub.
      expect(openTrees(today[id]).some((p) => atFoot(today[id].parsed, p))).toBe(true);
      for (const p of now) expect(atFoot(clumped[id].parsed, p), `${p.x},${p.z}`).toBe(false);
    });
  }
});

describe('GH-3187 clumps: plants at the edges, the field clear, nothing but a tree over a man', () => {
  /** Tiles to the nearest `^` ridge (4), knoll (3), grove (2) or boulder tile, by brute force. */
  const edgeOf = (b: Built): ((p: DecorPlacement) => number) => {
    const { parsed: m } = b;
    const features: (readonly [number, number])[] = [];
    for (let t = 0; t < m.decor.length; t++) {
      const d = m.decor[t] as number;
      if (d === 4 || d === 3 || d === 2 || m.boulder[t] !== 0) features.push([(t % m.width) + 0.5, Math.floor(t / m.width) + 0.5]);
    }
    return (p) => {
      let best = Infinity;
      for (const [fx, fz] of features) best = Math.min(best, Math.hypot(p.x - fx, p.z - fz));
      return best;
    };
  };
  const plants = (b: Built): DecorPlacement[] => b.decor.filter((p) => p.family === 'grass' || p.family === 'bush');
  const grass = (b: Built): number => b.decor.filter((p) => p.family === 'grass').length;

  for (const id of MAPS) {
    it(`${id}: no more grass than today within a twentieth, and no more than a tenth more objects`, () => {
      expect(grass(today[id])).toBeGreaterThan(400);
      expect(grass(clumped[id])).toBeLessThanOrEqual(grass(today[id]) * 1.05);
      expect(grass(clumped[id])).toBeGreaterThan(grass(today[id]) * 0.7);
      expect(clumped[id].decor.length).toBeLessThanOrEqual(today[id].decor.length * 1.1);
    });

    it(`${id}: a larger share of the plants within two tiles of an edge, a smaller share beyond six`, () => {
      const edge = edgeOf(today[id]);
      const near = (b: Built): number => plants(b).filter((p) => edge(p) <= 2).length / plants(b).length;
      const far = (b: Built): number => plants(b).filter((p) => edge(p) > 6).length / plants(b).length;
      expect(near(clumped[id])).toBeGreaterThanOrEqual(near(today[id]) * 1.25);
      expect(far(clumped[id])).toBeLessThanOrEqual(far(today[id]) * 0.6);
    });

    it(`${id}: a bush is a low cushion or oak scrub under a man's height, and no boulder off its field is the pointed model or over 0.9 m`, () => {
      // The bush model is 0.9 m tall at scale 1; a man is 1.8 m.
      const bushes = clumped[id].decor.filter((p) => p.family === 'bush');
      expect(bushes.length).toBeGreaterThan(30);
      for (const p of bushes) expect(0.9 * p.scale).toBeLessThan(1.8);
      // The three boulder models' heights at scale 1, restated; variant 0 is the pointed one.
      const TALL = [2.5, 2.16, 0.91];
      const m = clumped[id].parsed;
      const off = (b: Built): DecorPlacement[] => b.decor.filter((p) => p.family === 'boulder' && m.boulder[Math.floor(p.z) * m.width + Math.floor(p.x)] === 0);
      expect(off(today[id]).some((p) => p.variant === 0)).toBe(true);
      expect(off(clumped[id]).length).toBeGreaterThan(5);
      for (const p of off(clumped[id])) {
        expect(p.variant).not.toBe(0);
        expect((TALL[p.variant] as number) * p.scale).toBeLessThan(0.9);
      }
      // The boulder field stops a vehicle and must look as if it does: not a stone of it moves.
      const field = (b: Built): DecorPlacement[] => b.decor.filter((p) => p.family === 'boulder' && m.boulder[Math.floor(p.z) * m.width + Math.floor(p.x)] !== 0);
      expect(field(clumped[id])).toEqual(field(today[id]));
    });

    it(`${id}: oak scrub at the foot of relief, and out on the plain no stone but the stone groups`, () => {
      const m = clumped[id].parsed;
      const open = (p: DecorPlacement): boolean => m.cover[Math.floor(p.z) * m.width + Math.floor(p.x)] === 0 && m.boulder[Math.floor(p.z) * m.width + Math.floor(p.x)] === 0;
      // A tree roll at the foot is a clump of bushes 1 m and more tall (the bush model is 0.9 m at scale 1); a cushion is
      // 0.7 m at most. Every tall one stands within a tile of the foot's own two.
      const tall = clumped[id].decor.filter((p) => p.family === 'bush' && open(p) && 0.9 * p.scale > 0.7 + 1e-9);
      expect(tall.length).toBeGreaterThanOrEqual(10);
      // A clump is two or three bushes since the frame was timed (it was three or four: a bush is 445 triangles in three
      // passes). Counted on 27 Dec: 39, 81, 54 and 33 tall ones; a clump of three or four would make a third more.
      // `tel_marum_3` was counted again on 30 Dec, 38: its walls sweep in curves (GH-3187), so it has more foot to stand at.
      const counted: Record<string, number> = { tel_marum: 39, tel_marum_1: 81, tel_marum_2: 54, tel_marum_3: 38 };
      expect(tall.length).toBeLessThanOrEqual(Math.ceil((counted[id] as number) * 1.1));
      for (const p of tall) expect(0.9 * p.scale).toBeGreaterThanOrEqual(0.99 - 1e-9);
      const main = tall.filter((p) => atFoot(m, p));
      expect(main.length).toBeGreaterThan(tall.length * 0.6);
      // Out on the plain a boulder is the low model (2) at the middle of a stone group: three small stones or more lie
      // within 1.15 tiles of it. Today's outcrops and single stones there are gone.
      const rocks = clumped[id].decor.filter((p) => p.family === 'rock');
      const centres = clumped[id].decor.filter((p) => p.family === 'boulder' && open(p) && !atFoot(m, p));
      const outcrops = today[id].decor.filter((p) => p.family === 'boulder' && open(p) && !atFoot(m, p));
      expect(outcrops.length).toBeGreaterThan(3);
      // One on `tel_marum_3`, whose plain is a few strips between the ridges; four to nine on the others.
      expect(centres.length).toBeGreaterThanOrEqual(1);
      expect(centres.length).toBeLessThanOrEqual(14);
      let grouped = 0;
      for (const c of centres) {
        if (c.variant === 2 && rocks.filter((r) => Math.hypot(r.x - c.x, r.z - c.z) <= 1.15).length >= 3) grouped++;
      }
      // All but the odd stone of an outcrop that stands at a foot and reaches past its two tiles.
      expect(grouped).toBeGreaterThanOrEqual(centres.length - 2);
    });

    it(`${id}: every model placed is one the boot fetches`, () => {
      const planned = decorFamiliesFor(clumped[id].parsed);
      const placed = new Set(clumped[id].decor.map((p) => p.family));
      expect(placed.has('cedar')).toBe(true);
      for (const f of placed) expect(planned.has(f as never), f).toBe(true);
    });

    it(`${id}: a tree of a group and a bush are turned to face the camera, 18 to 36 degrees off it`, () => {
      // How much a flat model shows to the camera, which looks from +X and +Z: 1 face-on, 0 edge-on, negative from behind.
      const facing = (p: DecorPlacement): number => (Math.sin(2 * Math.PI * p.yawTurns) + Math.cos(2 * Math.PI * p.yawTurns)) * Math.SQRT1_2;
      const fans = [...openTrees(clumped[id]), ...clumped[id].decor.filter((p) => p.family === 'bush' && clumped[id].parsed.cover[Math.floor(p.z) * clumped[id].parsed.width + Math.floor(p.x)] === 0)];
      expect(fans.length).toBeGreaterThan(60);
      // cos 36 degrees is 0.809 and cos 18 degrees is 0.951.
      for (const p of fans) {
        expect(Math.abs(facing(p))).toBeGreaterThanOrEqual(0.809 - 1e-6);
        expect(Math.abs(facing(p))).toBeLessThanOrEqual(0.9511 + 1e-6);
      }
    });
  }

  it('tel_marum: the small rock summit on the plain keeps its stones, and the cliffs\' feet hold them in patches', () => {
    // LITERAL: the summit is the six `^` tiles at columns 22 to 24, rows 20 and 21, alone on the plain.
    const summit: readonly [number, number, number, number] = [22, 20, 3, 2];
    const stones = (b: Built): DecorPlacement[] => b.decor.filter((p) => p.family === 'rock' || p.family === 'boulder');
    const round = (b: Built): number => stones(b).filter((p) => gap(p.x, p.z, summit) > 0 && gap(p.x, p.z, summit) <= 2).length;
    expect(round(today.tel_marum)).toBeGreaterThanOrEqual(15);
    expect(round(clumped.tel_marum)).toBeGreaterThanOrEqual(round(today.tel_marum) * 0.9);
    // Along the long ridge across the map (rows 12 to 17) the foot is in patches: under two thirds of today's stones.
    const ridgeFoot = (b: Built): number => stones(b).filter((p) => p.z >= 18 && p.z < 20 && gap(p.x, p.z, summit) > 2).length;
    expect(ridgeFoot(today.tel_marum)).toBeGreaterThanOrEqual(15);
    expect(ridgeFoot(clumped.tel_marum)).toBeLessThanOrEqual(ridgeFoot(today.tel_marum) * 0.66);
  });
});
