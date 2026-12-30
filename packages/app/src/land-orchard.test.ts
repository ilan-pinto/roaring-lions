/**
 * GH-3389, the olive basin: a worked grove stands on tilled earth. On a map with the calm land ground whose own `grove`
 * key is the olive, the land field lays earth under each grove tile and a little past its edge, and the ground draws a
 * grove tile as open ground, the slot that earth is drawn on. Nothing new is read by the ground program: the earth is the
 * calm ground's own (`CALM_GROUND_EARTH`), in the field's R channel.
 *
 * Oracles are literals. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps as shipped } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildLandField, tileSurface, crownMask, liftCrowns, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor, rendererOptionsFor } from './renderer-options';
import { landTonesWritten } from './land-written.fixture';
import { withLandGround } from './land-ground';
import { withTerrain2 } from './terrain2-flag';
// The maps as they were before any `land` block, for the questions about a map that has none.
import { maps as before } from './land-before.fixture';

type Preset = 'high' | 'medium' | 'low';
const CALM = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' } as const;
/** Umm Zeitoun with the hills' block: its own file waits for the round ends (GH-3389, step 2). */
const UMM = { ...(shipped.umm_zeitoun as MapJson), land: CALM } as MapJson;

function tonesOf(json: MapJson, preset: Preset): { landOrchard?: true; earthStrength?: number } {
  const parsed = parseMap(json);
  const params = new URLSearchParams();
  const before = withTerrain2(rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/'), params, false, { theme: parsed.terrain, preset }).options;
  return withLandGround(before, parsed, { preset }, params).options.terrainTones;
}

describe('GH-3389: which maps get the orchard floor', () => {
  it('Umm Zeitoun on High and Medium, by its own grove key; not on Low, where the land program is not drawn', () => {
    // Falsify: drop `...(orchard ? { landOrchard: true as const } : {})` in `withLandGround`.
    expect(tonesOf(UMM, 'high').landOrchard).toBe(true);
    expect(tonesOf(UMM, 'medium').landOrchard).toBe(true);
    expect(tonesOf(UMM, 'low').landOrchard).toBeUndefined();
  });

  it('its earth is one step stronger, 0.7 for the land program\'s own 0.55; a map without the key names no strength', () => {
    // Falsify: drop `earthStrength: ORCHARD_EARTH_STRENGTH` from the same spread in `withLandGround`.
    expect(tonesOf(UMM, 'high').earthStrength).toBe(0.7);
    expect(tonesOf(UMM, 'medium').earthStrength).toBe(0.7);
    expect(tonesOf(UMM, 'low').earthStrength).toBeUndefined();
    expect(tonesOf(shipped.tel_marum as MapJson, 'high').earthStrength).toBeUndefined();
  });

  it('no map without the olive grove key: Tel Marum has the calm ground and no key, Qarn Hadid with the block has none either', () => {
    // Falsify: `const orchard = !coast && map.grove === ORCHARD_GROVE` -> `const orchard = !coast`.
    expect((shipped.tel_marum as MapJson).grove).toBeUndefined();
    expect(tonesOf(shipped.tel_marum as MapJson, 'high').landOrchard).toBeUndefined();
    expect(tonesOf({ ...(shipped.qarn_hadid as MapJson), land: CALM }, 'high').landOrchard).toBeUndefined();
  });

  it('nor a coastal-plain map handed the olive key, nor an olive map with no land ground', () => {
    // Falsify: `const orchard = !coast && ...` -> `const orchard = ...` without `!coast`.
    expect(tonesOf({ ...(shipped.beit_sahwan_outskirts as MapJson), grove: 'olive' }, 'high').landOrchard).toBeUndefined();
    const bare = { ...(shipped.umm_zeitoun as MapJson) };
    delete bare.land;
    expect(tonesOf(bare, 'high').landOrchard).toBeUndefined();
    for (const id of ['umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4', 'long_crest'] as MapId[]) {
      expect((shipped[id] as MapJson).grove, id).toBe('olive');
      expect(tonesOf({ ...(shipped[id] as MapJson), land: CALM }, 'high').landOrchard, id).toBe(true);
    }
  });
});

const W = 48;
const SIZE = 256;
/** Tel Marum II's old olives today, all in tree groups. */
const TEL_MARUM_2_OLIVES = 39;
/** A 3 x 3 grove at tiles (20..22, 20..22), `2` being DECOR_GROVE as a literal, and one building tile at (23, 21). */
function grove(over: Partial<TerrainInput> = {}): TerrainInput {
  const decor = new Uint8Array(W * W);
  const blocked = new Uint8Array(W * W);
  for (let y = 20; y <= 22; y++) for (let x = 20; x <= 22; x++) decor[y * W + x] = 2;
  blocked[21 * W + 23] = 1;
  return { width: W, height: W, decor, elevation: null, blocked, cover: new Uint8Array(W * W), landform: true, ...over };
}
const earth = (f: { data: Uint8Array }, px: number, pz: number): number =>
  f.data[(Math.floor((pz / W) * SIZE) * SIZE + Math.floor((px / W) * SIZE)) * 4] as number;

describe('GH-3389: the land field under a grove', () => {
  const with_ = buildLandField(grove({ landOrchard: true }));
  const without = buildLandField(grove());

  it('lays earth on every grove tile: never under 0.95 x 0.75 of full (182 of 255), and no more than 0.95 (243)', () => {
    // Falsify: `LAND_ORCHARD_BREAK_FLOOR` -> 0.3, or `LAND_ORCHARD_SHARE` -> 0.5.
    for (let y = 20; y <= 22; y++) {
      for (let x = 20; x <= 22; x++) {
        for (const [fx, fz] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.9], [0.1, 0.9]] as const) {
          const v = earth(with_, x + fx, y + fz);
          expect(v, `${x},${y}`).toBeGreaterThanOrEqual(181);
          expect(v, `${x},${y}`).toBeLessThanOrEqual(243);
        }
      }
    }
  });

  it('the earth fades out past the grove: some half a tile out, none a tile out, none on the building beside it', () => {
    // Falsify: `LAND_ORCHARD_REACH` -> 2 (earth a tile out); or drop `input.blocked[...] === 0` (earth on the pad).
    expect(earth(with_, 19.6, 21.5)).toBeGreaterThan(20);
    expect(earth(with_, 19.6, 21.5)).toBeLessThan(earth(with_, 20.5, 21.5));
    // 0.97 of a tile out (the texel's centre is at 19.03): past the reach of 0.9, and inside the tile the field searches.
    expect(earth(with_, 19.06, 21.5)).toBe(0);
    expect(earth(with_, 18.9, 21.5)).toBe(0);
    expect(earth(with_, 21.5, 24.1)).toBe(0);
    expect(earth(with_, 23.5, 21.5)).toBe(0);
    expect(earth(with_, 24.2, 21.5)).toBe(0);
  });

  it('a map without the switch has none of it, and the rest of the field is the same bytes', () => {
    // Falsify: `const orchard = input.landOrchard === true` -> `const orchard = true` in `buildLandField`.
    expect(earth(without, 21.5, 21.5)).toBe(0);
    let differ = 0;
    for (let i = 0; i < with_.data.length; i += 4) {
      if (with_.data[i + 1] !== without.data[i + 1] || with_.data[i + 2] !== without.data[i + 2]) throw new Error('G or B moved');
      if (with_.data[i] !== without.data[i]) differ++;
    }
    // The grove's 9 tiles and its fringe: 9 tiles are 256 texels at 5.33 a tile; the fringe is under a tile wide.
    expect(differ).toBeGreaterThan(256);
    expect(differ).toBeLessThan(256 * 25 / 9);
  });

  it('the ground draws a grove tile as open ground with the switch, and as a grove without it', () => {
    // Falsify: in `tileSurface`, return the grove kind whatever `landOrchard` says.
    expect(tileSurface(grove({ landOrchard: true }), 21, 21)).toEqual({ kind: 'open', strength: 1 });
    expect(tileSurface(grove(), 21, 21)).toEqual({ kind: 'grove', strength: 1 });
    expect(tileSurface(grove({ landOrchard: true }), 23, 21).kind).toBe('pad');
  });
});

/**
 * NO WILD SHRUB ON A TILLED FLOOR (`TerrainTones.landTilled`). The block stands a grove's trees 6 m apart and draws a low
 * shrub on every grove tile left without one; on a big worked grove that is two bushes on two tiles in three, and Umm
 * Zeitoun III and IV drew a third and a quarter more objects than today (Tel Marum's rule is a fifth). An orchard's floor
 * is tilled, so the shrub stays only on a road's verge or against a building, and the tilled strip round the grove grows
 * no bush. Trees are not touched.
 */
describe('GH-3389: a worked orchard keeps its floor bare', () => {
  const BG = paletteColor('shadow.1');
  /** Umm Zeitoun III with the block, as the renderer composes it; `tilled: false` takes the switch off, the control. */
  function compose(
    id: MapId,
    tilled: boolean,
    quality: 'high' | 'low' = 'high',
    land: 'calm' | 'own' | 'none' | NonNullable<MapJson['land']> = 'calm',
    camp = false
  ): { input: TerrainInput; decor: readonly DecorPlacement[] } {
    const json = { ...((land === 'own' ? shipped : before)[id] as MapJson), ...(land === 'calm' ? { land: CALM } : typeof land === 'object' ? { land } : {}) };
    if (land === 'none') delete json.land;
    const parsed = parseMap(json);
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const typeIdx = new Map<string, number>();
    for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
    for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
    const all = landTonesWritten(parsed, quality);
    const tones = { ...all };
    if (!tilled) delete tones.landTilled;
    // `2` is the keep-clear mask's camp bit, a literal: every tile a camp's ground.
    if (camp) tones.treeClear = new Uint8Array(parsed.width * parsed.height).fill(2);
    const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
    const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
    return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements };
  }
  /** `2` is DECOR_GROVE and `1` DECOR_ROAD, `4` DECOR_RIDGE: literals. */
  const groveAt = (input: TerrainInput, x: number, y: number): boolean => x >= 0 && y >= 0 && x < input.width && y < input.height && (input.decor as Uint8Array)[y * input.width + x] === 2;
  const any8 = (x: number, y: number, hit: (nx: number, ny: number) => boolean): boolean => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (hit(x + dx, y + dy)) return true;
    return false;
  };
  /** A road or a building (a blocked tile that is not ridge rock) on the tile or among its eight neighbours. */
  const byRoadOrHouse = (input: TerrainInput, x: number, y: number): boolean =>
    any8(x, y, (nx, ny) => {
      if (nx < 0 || ny < 0 || nx >= input.width || ny >= input.height) return false;
      const d = (input.decor as Uint8Array)[ny * input.width + nx] as number;
      return d === 1 || (input.blocked[ny * input.width + nx] !== 0 && d !== 4);
    });
  const census = (c: { input: TerrainInput; decor: readonly DecorPlacement[] }): { all: number; trees: number; onGrove: number; beside: number } => {
    let trees = 0;
    let onGrove = 0;
    let beside = 0;
    for (const p of c.decor) {
      if (p.family === 'tree' || p.family === 'old_olive') trees++;
      // A small bush on a rock top is the rim's; on open ground it is a cushion of the plain, and counts.
      if (p.family !== 'bush' || (p.small === true && c.input.blocked[Math.floor(p.z) * c.input.width + Math.floor(p.x)] !== 0) || p.foot === true) continue;
      const x = Math.floor(p.x);
      const y = Math.floor(p.z);
      if (groveAt(c.input, x, y)) onGrove++;
      else if (any8(x, y, (nx, ny) => groveAt(c.input, nx, ny))) beside++;
    }
    return { all: c.decor.length, trees, onGrove, beside };
  };

  it('the switch: every Umm Zeitoun map and The Long Crest with the block, on every preset; no map without the olive grove key, and none without the block', () => {
    // Falsify: in `landTonesFor`, `clumps && map.grove === ORCHARD_GROVE` -> `clumps`.
    for (const id of ['umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4', 'long_crest'] as MapId[]) {
      for (const q of ['high', 'medium', 'low'] as const) expect(landTonesFor(parseMap({ ...(shipped[id] as MapJson), land: CALM }), q).landTilled, `${id} ${q}`).toBe(true);
    }
    for (const id of ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3', 'beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4'] as MapId[]) {
      expect((shipped[id] as MapJson).land, id).toBeDefined();
      expect(landTonesFor(parseMap(shipped[id] as MapJson)).landTilled, id).toBeUndefined();
    }
    expect(landTonesFor(parseMap({ ...(shipped.qarn_hadid as MapJson), land: CALM })).landTilled).toBeUndefined();
    expect(landTonesFor(parseMap(before.umm_zeitoun_3 as MapJson)).landTilled).toBeUndefined();
  });

  const control = compose('umm_zeitoun_3' as MapId, false);
  const bare = compose('umm_zeitoun_3' as MapId, true);

  it('Umm Zeitoun III: 2,387 objects with shrub under the trees, 2,109 with the floor bare; today it draws 1,792, and a fifth more is 2,150', () => {
    // Falsify: in `emitTerrainDecor`, `input.landTilled !== true || nearStructureOrRoad(input, x, y)` -> `true`.
    expect(census(control).all).toBe(2387);
    expect(census(bare).all).toBe(2109);
  });

  it('the floor bare plants the grove: 56 trees, where the thinned grove of small olives drew 60', () => {
    // Falsify: in `decorContext`, `? 'rows' : 'grid'` -> `? 'rows' : null`: the bare floor keeps the thinned grove.
    expect(census(control).trees).toBe(60);
    expect(census(bare).trees).toBe(56);
  });

  it('a shrub on a grove tile stands by a road or a building: 262 bushes on grove tiles become 24, each within a tile of such a grove tile', () => {
    // Falsify: `nearStructureOrRoad(input, x, y)` -> `tileHash(x, y) < 0.5` in that line (a shrub on any half of the tiles).
    expect(census(control).onGrove).toBe(262);
    expect(census(bare).onGrove).toBe(24);
    for (const p of bare.decor) {
      if (p.family !== 'bush' || (p.small === true && bare.input.blocked[Math.floor(p.z) * bare.input.width + Math.floor(p.x)] !== 0) || p.foot === true) continue;
      const x = Math.floor(p.x);
      const y = Math.floor(p.z);
      if (!groveAt(bare.input, x, y)) continue;
      // The pair stands within 0.4 of a point within 0.3 of its tile's centre, so on its own tile or the next one.
      if (!any8(x, y, (nx, ny) => groveAt(bare.input, nx, ny) && byRoadOrHouse(bare.input, nx, ny))) throw new Error(`a shrub at ${p.x.toFixed(2)},${p.z.toFixed(2)} on the tilled floor, with no road or building by its tile`);
    }
  });

  it('the tilled strip round a grove grows no bush: 33 bushes on open tiles beside a grove become none', () => {
    // Falsify: take `if (tilled) return;` out of the cushion branch of `emitOpenScatter`.
    expect(census(control).beside).toBe(33);
    expect(census(bare).beside).toBe(0);
  });

  describe('lone olives on the empty slopes', () => {
    const now = compose('umm_zeitoun' as MapId, true, 'high', 'calm');
    const off = compose('umm_zeitoun' as MapId, false, 'high', 'calm');
    const today = compose('umm_zeitoun' as MapId, true, 'high', 'none');
    const tileOf = (p: DecorPlacement): string => `${Math.floor(p.x)},${Math.floor(p.z)}`;
    /** Old olives off the grove tiles: the tree groups' and the lone ones (a grove tile's are the orchard rows', below). */
    const olives = (c: { input: TerrainInput; decor: readonly DecorPlacement[] }): string[] =>
      c.decor.filter((p) => p.family === 'old_olive' && !groveAt(c.input, Math.floor(p.x), Math.floor(p.z))).map(tileOf);
    /** The three, as literals (x,y): north of the hamlet road, beside the wells grove, the south-west corner. A fourth, on
     *  the western slope at 15,14, stands aside for a Free play force (`FORMED_UP`). */
    const LONE = ['22,7', '18,33', '6,45'];

    it('Umm Zeitoun: three more old olives than its tree groups draw, 13 for 10, on these three tiles', () => {
      // Falsify: in `emitOpenScatter`, `const lone = c.edgeDist !== null && !treesStay && !tilled && loneTree(c, x, y)` -> `const lone = false`.
      expect(olives(off)).toHaveLength(10);
      expect(olives(now)).toHaveLength(13);
      const groups = new Set(olives(off));
      expect(olives(now).filter((t) => !groups.has(t)).sort()).toEqual([...LONE].sort());
    });

    it('each stands where today\'s map has a cedar, at the single tree\'s own size, 0.85 to 1.15', () => {
      // Falsify: in `openTreeBand`'s caller, give the lone tree a tile of its own: `loneTree(c, x, y)` -> `loneTree(c, x + 1, y)`.
      const cedars = new Set(today.decor.filter((p) => p.family === 'cedar').map(tileOf));
      expect(cedars.size).toBe(41);
      for (const t of LONE) expect(cedars.has(t), t).toBe(true);
      for (const p of now.decor.filter((q) => q.family === 'old_olive' && LONE.includes(tileOf(q)))) {
        expect(p.scale, tileOf(p)).toBeGreaterThanOrEqual(0.85);
        expect(p.scale, tileOf(p)).toBeLessThanOrEqual(1.15);
      }
    });

    it('none on ground kept clear for the fight, and no bush or stone shares its tile', () => {
      // Falsify: in `loneTree`, drop the `treeClear` line.
      const mask = now.input.treeClear as Uint8Array;
      for (const t of LONE) {
        const [x, y] = t.split(',').map(Number) as [number, number];
        expect(mask[y * now.input.width + x], t).toBe(0);
      }
      expect(olives(now).filter((t) => !new Set(olives(off)).has(t)).every((t) => LONE.includes(t))).toBe(true);
      expect(now.decor.length).toBeLessThanOrEqual(off.decor.length);
    });

    it('about a third of the tiles that could hold one: 13 old olives, not one on every such tile', () => {
      // Falsify: `LONE_TREE_P = 0.3` -> `1`, or `LONE_TREE_APART = 8` -> `0`: either draws more than 13.
      expect(olives(now).length).toBe(13);
    });

    it('a map without the olive grove key draws none: Tel Marum II\'s old olives are its groups\' alone', () => {
      // Falsify: in `loneTree`, `if (input.landTilled !== true) return false` -> dropped.
      const tm = compose('tel_marum_2' as MapId, true, 'high', 'own');
      expect(tm.input.landTilled).toBeUndefined();
      expect(olives(tm)).toHaveLength(TEL_MARUM_2_OLIVES);
    });
  });

  describe('a small orchard is planted in rows of the old olive', () => {
    const now = compose('umm_zeitoun' as MapId, true, 'high', 'calm');
    const off = compose('umm_zeitoun' as MapId, false, 'high', 'calm');
    const rows = (c: { input: TerrainInput; decor: readonly DecorPlacement[] }): DecorPlacement[] =>
      c.decor.filter((p) => p.family === 'old_olive' && groveAt(c.input, Math.floor(p.x), Math.floor(p.z)));
    const count = (c: { decor: readonly DecorPlacement[] }, family: string): number => c.decor.filter((p) => p.family === family).length;
    const groveTiles = (c: { input: TerrainInput }): number => (c.input.decor as Uint8Array).reduce((n, d) => n + (d === 2 ? 1 : 0), 0);

    it('Umm Zeitoun, 31 grove tiles: 17 old olives on them, 10 by the wells, 6 by the hamlet and 1 between, and no small olive left', () => {
      // Falsify: in `decorContext`, `orchardRows: input.landTilled === true && ...` -> `orchardRows: false`.
      expect(groveTiles(now)).toBe(31);
      const at = rows(now).map((p) => [Math.floor(p.x), Math.floor(p.z)] as const);
      expect(at).toHaveLength(17);
      expect(at.filter(([x, y]) => x >= 11 && x <= 17 && y >= 32 && y <= 38)).toHaveLength(10);
      expect(at.filter(([, y]) => y === 29 || y === 30)).toHaveLength(6);
      expect(at.filter(([x, y]) => x === 20 && y === 32)).toHaveLength(1);
      expect(count(now, 'tree')).toBe(0);
    });

    it('two diagonals of tiles in three hold a tree and the third none: no tree on a tile whose x + y leaves 2 over 3, one on every other', () => {
      // Falsify: `ORCHARD_ROW_GAP = 2` -> `0`, or `ORCHARD_ROW_EVERY = 3` -> `2`.
      const held = new Map<string, number>();
      for (const p of rows(now)) held.set(`${Math.floor(p.x)},${Math.floor(p.z)}`, (held.get(`${Math.floor(p.x)},${Math.floor(p.z)}`) ?? 0) + 1);
      let gaps = 0;
      for (let y = 0; y < now.input.height; y++) {
        for (let x = 0; x < now.input.width; x++) {
          if (!groveAt(now.input, x, y)) continue;
          // The open middle round the wells, `uz_wells` at 14,35, holds none (below).
          const middle = Math.hypot(x - 14, y - 35) <= 2;
          if ((x + y) % 3 === 2) gaps++;
          // And two tiles where a mission's force is stood (`FORMED_UP`): no crown over a man at the start.
          const stood = (x === 17 && y === 35) || (x === 16 && y === 36);
          expect(held.get(`${x},${y}`) ?? 0, `${x},${y}`).toBe((x + y) % 3 === 2 || middle || stood ? 0 : 1);
        }
      }
      expect(gaps).toBe(7);
    });

    it('each is 0.55 to 0.65 of the old olive, 2.75 to 3.25 m tall, and within 0.15 of a tile of its tile\'s centre', () => {
      // Falsify: `ORCHARD_SCALE_MAX = 0.65` -> `1`, or `ORCHARD_JITTER = 0.3` -> `0.9`.
      for (const p of rows(now)) {
        expect(p.scale).toBeGreaterThanOrEqual(0.55);
        expect(p.scale).toBeLessThanOrEqual(0.65);
        expect(Math.abs(p.x - Math.floor(p.x) - 0.5)).toBeLessThanOrEqual(0.15);
        expect(Math.abs(p.z - Math.floor(p.z) - 0.5)).toBeLessThanOrEqual(0.15);
      }
      expect(Math.max(...rows(now).map((p) => p.scale)) - Math.min(...rows(now).map((p) => p.scale))).toBeGreaterThan(0.05);
    });

    it('not where the map\'s open tree is not the old olive, and not without the tilled floor: the grove keeps its own small olive', () => {
      // Falsify: in `decorContext`, drop `extra?.tree === 'old_olive' &&`; or `input.landTilled === true &&`.
      const noKey = compose('umm_zeitoun' as MapId, true, 'high', { cliffs: 'blocks', plants: 'clumps', ground: 'calm' });
      expect(rows(noKey)).toHaveLength(0);
      expect(count(noKey, 'tree')).toBe(14);
      expect(rows(off)).toHaveLength(0);
      expect(count(off, 'tree')).toBe(14);
    });

    it('a bigger grove is planted on an even grid: on Umm Zeitoun III, 38 old olives on every second tile each way, and no small olive', () => {
      // Falsify: `ORCHARD_ROWS_MAX_TILES = 40` -> `400` (rows); `ORCHARD_GRID_TILES = 2` -> `3`; or drop
      // `!inMiddle(input, t) &&` from the planted line.
      expect(groveTiles(bare)).toBe(165);
      expect(count(bare, 'tree')).toBe(0);
      const at = rows(bare);
      expect(at).toHaveLength(38);
      for (const p of at) {
        expect([Math.floor(p.x) % 2, Math.floor(p.z) % 2], `${p.x},${p.z}`).toEqual([0, 0]);
        expect(Math.abs(p.x - Math.floor(p.x) - 0.5)).toBeLessThanOrEqual(0.15);
        expect(Math.abs(p.z - Math.floor(p.z) - 0.5)).toBeLessThanOrEqual(0.15);
        expect(p.scale).toBeGreaterThanOrEqual(0.55);
        expect(p.scale).toBeLessThanOrEqual(0.65);
      }
      // None is missing: every other grid tile of the grove is camp ground (bit 2 of the mask) or a marker's middle (4).
      const held = new Set(at.map((p) => `${Math.floor(p.x)},${Math.floor(p.z)}`));
      const mask = bare.input.treeClear as Uint8Array;
      let kept = 0;
      for (let y = 0; y < bare.input.height; y += 2) {
        for (let x = 0; x < bare.input.width; x += 2) {
          if (!groveAt(bare.input, x, y)) continue;
          const open = ((mask[y * bare.input.width + x] as number) & 6) === 0;
          if (!open) kept++;
          expect(held.has(`${x},${y}`), `${x},${y}`).toBe(open);
        }
      }
      expect(kept).toBeGreaterThan(0);
    });

    it('no row tree within 2 tiles of the wells: the middle is open, and the 5 row tiles nearest it are bare', () => {
      // Falsify: in the orchard line, drop `!inMiddle(input, t) &&`; or `TREE_MIDDLE_TILES = 2` -> `1` in tree-clear.ts.
      const at = rows(now).map((p) => `${Math.floor(p.x)},${Math.floor(p.z)}`);
      for (const tile of ['15,34', '16,35', '13,36', '15,36', '14,37']) expect(at, tile).not.toContain(tile);
      for (const p of rows(now)) expect(Math.hypot(Math.floor(p.x) - 14, Math.floor(p.z) - 35), `${p.x},${p.z}`).toBeGreaterThan(2);
      // Round, not square: a tile two along and one across (16,34 is rock-free grove ground) is outside it.
      const mask = now.input.treeClear as Uint8Array;
      const bit = (x: number, y: number): number => (mask[y * now.input.width + x] as number) & 4;
      expect([bit(14, 35), bit(16, 35), bit(15, 36), bit(16, 36), bit(17, 35)]).toEqual([4, 4, 4, 0, 0]);
    });

    it('no row tree on a camp\'s ground', () => {
      // Falsify: in `emitTerrainDecor`'s orchard line, `!onCamp(input, t) && orchardRow(x, y)` -> `orchardRow(x, y)`.
      expect(rows(compose('umm_zeitoun' as MapId, true, 'high', 'calm', true))).toHaveLength(0);
    });
  });

  it('on Low too, where the ground draws no tilled earth: the floor is bare and the map draws fewer objects than on High', () => {
    // Falsify: in `landTonesFor`, set the switch on High alone (`clumps && quality === 'high' && ...`).
    const low = census(compose('umm_zeitoun_3' as MapId, true, 'low'));
    expect(low.onGrove).toBe(24);
    expect(low.all).toBeLessThan(2109);
  });
});
