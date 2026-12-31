import { describe, expect, it } from 'vitest';
import {
  DECOR,
  PER_TILE_SYMBOLS,
  STRUCTURE_SYMBOLS,
  TERRAIN_LEGEND,
  THEME_SYMBOLS,
  applyTerrain,
  parseMap,
  roadMaskOf,
  structureLegend,
  type MapJson,
  type TerrainSink,
} from './map';
import structureCatalogue from '../../../data/structures.json';
import { maps } from './content';

const structures = structureCatalogue.types;

const TINY: MapJson = {
  id: 'tiny',
  name: 'Tiny',
  width: 4,
  height: 3,
  rows: ['..1#', '.23#', '....'],
  markers: { entry: [0, 2] },
  zones: { yard: [1, 0, 2, 2] },
};

describe('parseMap', () => {
  it('decodes the legend into blocked and cover grids', () => {
    const m = parseMap(TINY);
    expect(m.width).toBe(4);
    expect(m.height).toBe(3);
    // row 0: . . 1 #
    expect(Array.from(m.cover.slice(0, 4))).toEqual([0, 0, 1, 0]);
    expect(Array.from(m.blocked.slice(0, 4))).toEqual([0, 0, 0, 1]);
    // row 1: . 2 3 #
    expect(Array.from(m.cover.slice(4, 8))).toEqual([0, 2, 3, 0]);
    expect(Array.from(m.blocked.slice(4, 8))).toEqual([0, 0, 0, 1]);
    // row 2: open
    expect(Array.from(m.blocked.slice(8, 12))).toEqual([0, 0, 0, 0]);
  });

  it('parses the wetland theme (GH-871)', () => {
    const m = parseMap({ ...TINY, terrain: 'wetland' });
    expect(m.terrain).toBe('wetland');
    expect(() => parseMap({ ...TINY, terrain: 'swamp' as never })).toThrow(/unknown terrain theme/);
  });

  it('passes markers and zones through', () => {
    const m = parseMap(TINY);
    expect(m.markers.entry).toEqual([0, 2]);
    expect(m.zones.yard).toEqual([1, 0, 2, 2]);
  });

  it('rejects dimension mismatches and unknown symbols', () => {
    expect(() => parseMap({ ...TINY, rows: ['..1#', '.23#'] })).toThrow(/height/);
    expect(() => parseMap({ ...TINY, rows: ['..1#', '.23', '....'] })).toThrow(/width/);
    expect(() => parseMap({ ...TINY, rows: ['..1#', '.2Z#', '....'] })).toThrow(/symbol/);
  });

  it('rejects out-of-bounds markers and zones', () => {
    expect(() => parseMap({ ...TINY, markers: { bad: [4, 0] } })).toThrow(/marker/);
    expect(() => parseMap({ ...TINY, zones: { bad: [3, 2, 2, 2] } })).toThrow(/zone/);
  });

  it('defaults the terrain theme to arid', () => {
    expect(parseMap(TINY).terrain).toBe('arid');
  });

  it('carries a declared green terrain theme', () => {
    expect(parseMap({ ...TINY, terrain: 'green' }).terrain).toBe('green');
  });

  it('throws on an unknown terrain theme', () => {
    expect(() => parseMap({ ...TINY, terrain: 'lunar' })).toThrow(/unknown terrain theme/);
  });

  it('still decodes exactly eleven terrain symbols', () => {
    // If this count moves, a symbol was added and validate_data.mjs's
    // TERRAIN_SYMBOLS must move with it. That used to be the whole guard --
    // a comment asking the next author to remember. tools/src/terrain_symbols.test.ts
    // now checks the validator's actual source, so forgetting fails a test.
    expect(Object.keys(TERRAIN_LEGEND).sort()).toEqual([
      '.', '1', '2', '3', '^', 'b', 'd', 'n', 'o', 'r', '~',
    ]);
  });
});

describe('the marsh symbol', () => {
  const MARSH: MapJson = {
    id: 'marsh',
    name: 'Marsh',
    width: 4,
    height: 2,
    rows: ['.~^2', '~b..'],
  };

  it('decodes to the vehicle wall, cover 1 and its own decor kind', () => {
    // Literals, not DECOR.marsh: the oracle must not read the value under test.
    expect(TERRAIN_LEGEND['~']).toEqual({ blocked: 0, boulder: 1, cover: 1, decor: 6 });
    const m = parseMap(MARSH);
    const [a, b] = [1, 4]; // the two `~` tiles
    for (const t of [a, b]) {
      expect(m.blocked[t]).toBe(0);
      expect(m.boulder[t]).toBe(1);
      expect(m.cover[t]).toBe(1);
      expect(m.decor[t]).toBe(6);
    }
    // The controls: `b` beside it is boulder without cover, and the `2` keeps its own.
    expect(m.cover[5]).toBe(0);
    expect(m.cover[3]).toBe(2);
  });

  it('adds to boulderCount like `b` and `d` do', () => {
    // Two `~` and one `b`: three, so a marsh that skipped the count reads 1.
    expect(parseMap(MARSH).boulderCount).toBe(3);
  });

  it('is theme-agnostic in parseMap: the wetland-only rule is the data gate\'s', () => {
    expect(parseMap({ ...MARSH, terrain: 'arid' }).boulder[1]).toBe(1);
    expect(THEME_SYMBOLS).toEqual({ '~': 'wetland' });
  });
});

/** The maps on the limestone hills (GH-3308): Tel Marum's four join in step 3. */
const HILLS = ['qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4'];

describe('the backdrop block (GH-161)', () => {
  const BLOCK = {
    valley: 'ns',
    crest: 48,
    seed: 7,
    kit: 'wadi_halam_kit',
    pieces: [
      { id: 'bd_wall_far_a', at: [0, 8], rot: 0 },
      { id: 'bd_terrace_a', at: [-0.52, 20], rot: 90, mirror: true, ys: 1.2, lift: 5.5 },
    ],
  };

  it('is null on a map without one, and carries pieces through on a map with one', () => {
    expect(parseMap(TINY).backdrop).toBeNull();
    const b = parseMap({ ...TINY, backdrop: BLOCK }).backdrop;
    expect(b?.kit).toBe('wadi_halam_kit');
    expect(b?.pieces).toEqual([
      { id: 'bd_wall_far_a', at: [0, 8], rot: 0 },
      { id: 'bd_terrace_a', at: [-0.52, 20], rot: 90, mirror: true, ys: 1.2, lift: 5.5 },
    ]);
  });

  it('refuses what the renderer would silently draw wrong', () => {
    const bad = (patch: Record<string, unknown>): MapJson => ({ ...TINY, backdrop: { ...BLOCK, ...patch } as never });
    expect(() => parseMap(bad({ valley: 'diagonal' }))).toThrow(/valley/);
    expect(() => parseMap(bad({ kit: '' }))).toThrow(/kit/);
    expect(() => parseMap(bad({ pieces: [] }))).toThrow(/pieces/);
    expect(() => parseMap(bad({ pieces: [{ id: 'bd_wall_far_a', at: [0, 8], rot: 45 }] }))).toThrow(/rot/);
    expect(() => parseMap(bad({ pieces: [{ id: 'bd_wall_far_a', at: [0], rot: 0 }] }))).toThrow(/at/);
    expect(() => parseMap(bad({ pieces: [{ id: 'bd_wall_far_a', at: [0, 8], rot: 0, ys: 2 }] }))).toThrow(/ys/);
    // GH-3272: the edge tint.
    for (const tone of ['#A6BC66', 'grass', '']) expect(() => parseMap(bad({ edge: { tone, tiles: 20 } }))).toThrow(/edge\.tone/);
    for (const tiles of [2, 40, Number.NaN]) expect(() => parseMap(bad({ edge: { tone: 'grass.2', tiles } }))).toThrow(/edge\.tiles/);
    expect(parseMap(bad({ edge: { tone: 'grass.2', tiles: 20 } })).backdrop?.edge).toEqual({ tone: 'grass.2', tiles: 20 });
    expect(parseMap({ ...TINY, backdrop: BLOCK }).backdrop).not.toHaveProperty('edge');
    expect(() => parseMap(bad({ fog_edge: 0 }))).toThrow(/fog_edge/);
    expect(() => parseMap(bad({ fog_edge: 17 }))).toThrow(/fog_edge/);
  });

  it('carries a softer fog edge where the map names one, and no key where it does not (GH-3308)', () => {
    expect(parseMap({ ...TINY, backdrop: { ...BLOCK, fog_edge: 8 } }).backdrop?.fog_edge).toBe(8);
    expect(parseMap({ ...TINY, backdrop: BLOCK }).backdrop).not.toHaveProperty('fog_edge');
  });

  it('is on the five Wadi Halam maps, the Ein Qasab town\u2019s three, the green tile study (GH-161, GH-912, GH-3272) and the seven hill maps (GH-3308), and no other shipped map', () => {
    const withBlock = Object.entries(maps).filter(([, m]) => parseMap(m as MapJson).backdrop !== null).map(([id]) => id);
    expect(withBlock).toEqual([
      'ein_qasab', 'ein_qasab_3', 'jebel_matar', 'qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'tile_green', 'umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4',
      'wadi_halam_basin', 'wadi_halam_2', 'wadi_halam_3', 'wadi_halam_4', 'wadi_halam_5',
    ]);
    // GH-3390: the four Mina Sahil maps, on the coast's ground (the lead, 30 December 2026).
    for (const id of ['mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4'] as const) expect(parseMap(maps[id] as MapJson).land, id).toEqual({ plants: 'clumps', ground: 'coast' });
    // the softer fog edge is set map by map: the three that drew a valley first keep the one-tile fade
    expect(withBlock.filter((id) => parseMap((maps as Record<string, MapJson>)[id]).backdrop?.fog_edge !== undefined)).toEqual(HILLS);
  });
});

describe('the land block (GH-3187)', () => {
  const land = (l: unknown): MapJson => ({ ...TINY, land: l as never });

  it('is null on a map without one, and carries the parts it names (and only those) on a map with one', () => {
    expect(parseMap(TINY).land).toBeNull();
    expect(parseMap(land({ cliffs: 'blocks' })).land).toEqual({ cliffs: 'blocks' });
    expect(parseMap(land({ plants: 'clumps', ground: 'calm' })).land).toEqual({ plants: 'clumps', ground: 'calm' });
    expect(parseMap(land({ cliffs: 'blocks', plants: 'clumps', ground: 'calm' })).land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'calm' });
    expect(parseMap(land({ trees: 'olive' })).land).toEqual({ trees: 'olive' });
  });

  it('refuses a block the renderer would silently ignore: no part, a part it does not know, a value it does not know', () => {
    expect(() => parseMap(land({}))).toThrow(/land names no part/);
    expect(() => parseMap(land([]))).toThrow(/land must be an object/);
    expect(() => parseMap(land(null))).toThrow(/land must be an object/);
    expect(() => parseMap(land({ cliffs: 'blocks', water: 'ponds' }))).toThrow(/land has no part 'water'/);
    expect(() => parseMap(land({ trees: 'cedar' }))).toThrow(/land trees must be 'olive', got 'cedar'/);
    // The terebinth was a value while the lead chose between the two trees; it left with its model.
    expect(() => parseMap(land({ trees: 'terebinth' }))).toThrow(/land trees must be 'olive', got 'terebinth'/);
    // GH-3389: two cuts, the limestone's blocks and the sandstone's worn bank.
    expect(() => parseMap(land({ cliffs: 'steps' }))).toThrow(/land cliffs must be 'blocks' or 'worn', got 'steps'/);
    expect(parseMap(land({ cliffs: 'worn' })).land).toEqual({ cliffs: 'worn' });
    expect(() => parseMap(land({ plants: true }))).toThrow(/land plants must be 'clumps'/);
    expect(() => parseMap(land({ ground: 'calmer' }))).toThrow(/land ground must be 'calm'/);
  });

  it('changes nothing the sim is given: every grid of a map with a block equals the same map without one', () => {
    const plain = parseMap({ ...TINY, elevation: ['0012', '0012', '0000'] });
    const drawn = parseMap({ ...TINY, elevation: ['0012', '0012', '0000'], land: { cliffs: 'blocks', plants: 'clumps', ground: 'calm' } });
    const { land: drawnLand, ...drawnRest } = drawn;
    const { land: plainLand, ...plainRest } = plain;
    expect(drawnLand).not.toBeNull();
    expect(plainLand).toBeNull();
    expect(drawnRest).toEqual(plainRest);
  });

  it('is on the four Tel Marum maps, whole and with the olive, and on twelve more: each map gets its block after the lead has seen its picture', () => {
    const withBlock = Object.entries(maps).filter(([, m]) => parseMap(m as MapJson).land !== null).map(([id]) => id);
    expect(withBlock).toEqual(['beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4', 'milh_flats', 'milh_flats_l', 'mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4', 'tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3', 'wadi_tarfan', 'wadi_tarfan_l']);
    // GH-3187: the four Tel Marum maps' cut rock has strong round ends as well (the lead's ruling).
    for (const id of ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const) expect(parseMap(maps[id] as MapJson).land, id).toEqual({ cliffs: 'blocks', outline: 'strong', plants: 'clumps', ground: 'calm', trees: 'olive' });
  });

  it('GH-3325: is on the four Beit Sahwan maps with the coast\'s ground, the cliffs cut only where the map has them, and no tree named', () => {
    // LITERALS, typed from the four files. Falsify: write `trees: "olive"` or `ground: "calm"` into one of them.
    expect(parseMap(maps.beit_sahwan_outskirts as MapJson).land).toEqual({ plants: 'clumps', ground: 'coast' });
    expect(parseMap(maps.beit_sahwan_2 as MapJson).land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'coast', soil: 0.3 });
    expect(parseMap(maps.beit_sahwan_3 as MapJson).land).toEqual({ plants: 'clumps', ground: 'coast' });
    expect(parseMap(maps.beit_sahwan_4 as MapJson).land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'coast' });
    // `coast` is a value like any other: an unknown one is still refused by name.
    expect(() => parseMap({ ...(maps.beit_sahwan_3 as MapJson), land: { ground: 'shore' } } as unknown as MapJson)).toThrow(/land ground must be 'calm' or 'coast' or 'gravel' or 'salt', got 'shore'/);
  });
});

describe('the wind block (GH-984 N1)', () => {
  const wind = (w: Record<string, unknown>): MapJson => ({ ...TINY, wind: w as never });

  it('is null on a map without one, and carries what it names (and only that) on a map with one', () => {
    expect(parseMap(TINY).wind).toBeNull();
    expect(parseMap(wind({ strength: 1.5, side: 'west', skew_deg: -12 })).wind).toEqual({ strength: 1.5, side: 'west', skewDeg: -12 });
    expect(parseMap(wind({ strength: 0 })).wind).toEqual({ strength: 0 });
    expect(parseMap(wind({ skew_deg: 30 })).wind).toEqual({ skewDeg: 30 });
  });

  it('refuses a heading more than 30 degrees off the screen side, a wind beyond 2, and an unknown side', () => {
    expect(() => parseMap(wind({ skew_deg: 30.5 }))).toThrow(/skew_deg/);
    expect(() => parseMap(wind({ skew_deg: -31 }))).toThrow(/skew_deg/);
    expect(() => parseMap(wind({ strength: 2.01 }))).toThrow(/strength/);
    expect(() => parseMap(wind({ strength: -0.1 }))).toThrow(/strength/);
    expect(() => parseMap(wind({ side: 'north' }))).toThrow(/side/);
  });

  it('is on no shipped map yet (every map takes its theme`s wind)', () => {
    expect(Object.values(maps).filter((m) => parseMap(m as MapJson).wind !== null)).toEqual([]);
  });
});

describe('terrain symbols and the decor layer', () => {
  const TERRAIN: MapJson = {
    id: 'terrain',
    name: 'Terrain',
    width: 4,
    height: 3,
    rows: ['.ron', '123.', 'rrrr'],
  };

  it('decodes road, grove and knoll into cover and decor', () => {
    const m = parseMap(TERRAIN);
    // Road carries no cover; grove is light; knoll is heavy. They reuse the
    // existing levels on purpose, so the sim sees what it always saw.
    expect(Array.from(m.cover.slice(0, 4))).toEqual([0, 0, 1, 2]);
    expect(Array.from(m.decor.slice(0, 4))).toEqual([
      DECOR.none,
      DECOR.road,
      DECOR.grove,
      DECOR.knoll,
    ]);
  });

  it('leaves none of them blocked, so pathing gains no obstruction', () => {
    const m = parseMap(TERRAIN);
    expect(Array.from(m.blocked)).toEqual(new Array(12).fill(0));
  });

  it('gives plain cover tiles no decor, so 1/2/3 still draw as rubble', () => {
    const m = parseMap(TERRAIN);
    expect(Array.from(m.cover.slice(4, 8))).toEqual([1, 2, 3, 0]);
    expect(Array.from(m.decor.slice(4, 8))).toEqual([0, 0, 0, 0]);
  });

  it('still rejects an unknown symbol', () => {
    expect(() => parseMap({ ...TERRAIN, rows: ['.roZ', '123.', 'rrrr'] })).toThrow(
      /unknown symbol "Z" at \(3,0\)/
    );
  });
});

describe('tunnels', () => {
  const WITH_TUNNEL = {
    ...TINY,
    tunnels: [
      { id: 'tn_a', mouth: [0, 0], waypoints: [[1, 1]], vent: [2, 2], dig_tiles_per_s: 0.2 },
    ],
  };

  it('flattens mouth, waypoints and vent into one polyline', () => {
    const m = parseMap(WITH_TUNNEL);
    expect(m.tunnels).toHaveLength(1);
    expect(m.tunnels[0].id).toBe('tn_a');
    expect(m.tunnels[0].points).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(m.tunnels[0].digTilesPerS).toBe(0.2);
  });

  // GH-2622: the schema's exclusiveMinimum 0, held at load. 0 never digs the route and a negative rate digs it backwards.
  it.each([0, -0.1, Number.NaN, Number.POSITIVE_INFINITY])('refuses a tunnel whose dig_tiles_per_s is %s', (rate) => {
    const bad = { ...TINY, tunnels: [{ id: 't_rate', mouth: [0, 0], vent: [1, 0], dig_tiles_per_s: rate }] } as MapJson;
    expect(() => parseMap(bad)).toThrow(`map tiny: tunnel "t_rate" dig_tiles_per_s must be a number above 0, got ${rate}`);
  });

  it('still reads 0.15 when dig_tiles_per_s is absent, and a positive rate as written', () => {
    expect(parseMap({ ...TINY, tunnels: [{ id: 't_def', mouth: [0, 0], vent: [1, 0] }] }).tunnels[0].digTilesPerS).toBe(0.15);
    expect(parseMap({ ...TINY, tunnels: [{ id: 't_low', mouth: [0, 0], vent: [1, 0], dig_tiles_per_s: 0.001 }] }).tunnels[0].digTilesPerS).toBe(0.001);
  });

  it('defaults to no tunnels', () => {
    expect(parseMap(TINY).tunnels).toEqual([]);
  });

  it('allows a route with no waypoints', () => {
    const m = parseMap({ ...TINY, tunnels: [{ id: 'tn_b', mouth: [0, 0], vent: [2, 2] }] });
    expect(m.tunnels[0].points).toEqual([[0, 0], [2, 2]]);
  });

  it('carries pre_dug through as preDug', () => {
    const m = parseMap({
      ...TINY,
      tunnels: [{ id: 'tn_c', mouth: [0, 0], vent: [2, 2], pre_dug: true }],
    });
    expect(m.tunnels[0].preDug).toBe(true);
  });

  it('defaults preDug to false when the author says nothing', () => {
    expect(parseMap(WITH_TUNNEL).tunnels[0].preDug).toBe(false);
  });

  it('rejects an out-of-bounds point, naming which one', () => {
    expect(() =>
      parseMap({ ...TINY, tunnels: [{ id: 'tn_c', mouth: [0, 0], vent: [99, 0] }] })
    ).toThrow(/tn_c/);
  });

  it('rejects a duplicate route id', () => {
    const dup = { id: 'tn_a', mouth: [0, 0], vent: [1, 1] };
    expect(() => parseMap({ ...TINY, tunnels: [dup, dup] })).toThrow(/tn_a/);
  });
});

describe('STRUCTURE_SYMBOLS', () => {
  it('is derived from the catalogue, not hardcoded', () => {
    // The catalogue is the single source of truth: adding a building type must be
    // JSON only. If this drifts, adding a type silently needs an engine edit again.
    for (const [id, spec] of Object.entries(structures)) {
      expect(STRUCTURE_SYMBOLS[(spec as { symbol: string }).symbol]).toBe(id);
    }
    expect(Object.keys(STRUCTURE_SYMBOLS).length).toBe(Object.keys(structures).length);
  });

  it('does not collide with any terrain symbol', () => {
    for (const sym of Object.keys(STRUCTURE_SYMBOLS)) {
      expect(TERRAIN_LEGEND[sym]).toBeUndefined();
    }
  });

  it('makes every structure symbol blocked and decor-free', () => {
    const sym = Object.keys(STRUCTURE_SYMBOLS)[0];
    const m = parseMap({ id: 'b', name: 'B', width: 2, height: 2, rows: [`${sym}.`, '..'] });
    expect(m.blocked[0]).toBe(1);
    expect(m.decor[0]).toBe(DECOR.none);
  });
});

describe('structureLegend (GH-66 S1): a wheeled barrier symbol is a vehicle wall, never a foot wall', () => {
  // A catalogue of the test's own (literals), so this case does not follow the shipped one.
  const TYPES = { jersey: { symbol: 'j', barrier: { blocks: 'wheeled' } }, fence: { symbol: 'f', barrier: { blocks: 'all' } }, hall: { symbol: 'h' } };

  it('a wheeled symbol parses unblocked and is not a boulder; every other structure symbol blocks, a barrier of "all" included', () => {
    const legend = structureLegend(TYPES);
    expect(legend.j).toEqual({ blocked: 0, boulder: 0, cover: 0, decor: DECOR.none });
    expect(legend.f.blocked).toBe(1);
    expect(legend.h.blocked).toBe(1);
  });

  it('the shipped catalogue blocks every structure symbol but its four wheeled barriers (GH-66 S2; wire since GH-73 B5)', () => {
    const legend = structureLegend(structures as Parameters<typeof structureLegend>[0]);
    // earth_berm, jersey_barrier, rubble_barricade, concertina_wire: literals, not read from the catalogue
    const wheeled = ['B', 'j', 'u', 'x'];
    for (const sym of Object.keys(STRUCTURE_SYMBOLS)) expect(legend[sym].blocked, `symbol ${sym}`).toBe(wheeled.includes(sym) ? 0 : 1);
    for (const sym of wheeled) expect(STRUCTURE_SYMBOLS[sym], `symbol ${sym}`).toBeDefined();
    // Concertina wire was `blocks: all` until the foot cost landed (GH-66 Q1); since GH-73 B5 it is crossed on foot, at a cost.
    expect(legend.x.blocked).toBe(0);
  });
});

describe('structure grouping', () => {
  // Symbols chosen by behaviour from the catalogue rather than spelled out, so
  // this suite follows a retyped building instead of quietly testing nothing.
  const byKind = (wantPerTile: boolean): { id: string; symbol: string } => {
    for (const [id, spec] of Object.entries(structures)) {
      const s = spec as { symbol: string; per_tile?: boolean };
      if ((s.per_tile === true) === wantPerTile) return { id, symbol: s.symbol };
    }
    throw new Error(`the catalogue has no ${wantPerTile ? 'per-tile' : 'grouped'} type to test`);
  };
  const grouped = byKind(false);
  const perTile = byKind(true);
  const G = grouped.symbol;
  const W = perTile.symbol;

  it('derives PER_TILE_SYMBOLS from the catalogue rather than hardcoding it', () => {
    for (const [, spec] of Object.entries(structures)) {
      const s = spec as { symbol: string; per_tile?: boolean };
      expect(PER_TILE_SYMBOLS.has(s.symbol)).toBe(s.per_tile === true);
    }
  });

  it('flood-fills a compact building into one structure', () => {
    const m = parseMap({
      id: 'g',
      name: 'G',
      width: 4,
      height: 3,
      rows: [`.${G}${G}.`, `.${G}${G}.`, '....'],
    });
    expect(m.structures).toHaveLength(1);
    expect(m.structures[0].tiles).toEqual([1, 2, 5, 6]);
  });

  it('splits a per-tile run into one structure per tile', () => {
    // The whole point. Flood-filled, this row is a single object whose four
    // tiles unblock together, so breaching one panel opens the entire wall.
    // Split, a breach is the one-tile hole it should be.
    const m = parseMap({
      id: 'w',
      name: 'W',
      width: 6,
      height: 1,
      rows: [`.${W}${W}${W}${W}.`],
    });
    expect(m.structures).toHaveLength(4);
    for (const s of m.structures) expect(s.tiles).toHaveLength(1);
    expect(m.structures.map((s) => s.tiles[0])).toEqual([1, 2, 3, 4]);
  });

  it('splits a per-tile corner, where a flood fill would join the two arms', () => {
    const m = parseMap({
      id: 'l',
      name: 'L',
      width: 3,
      height: 3,
      rows: [`${W}${W}${W}`, `${W}..`, `${W}..`],
    });
    expect(m.structures).toHaveLength(5);
    for (const s of m.structures) expect(s.tiles).toHaveLength(1);
  });

  it('keeps the two kinds separate on one map', () => {
    const m = parseMap({
      id: 'mix',
      name: 'Mix',
      width: 4,
      height: 2,
      rows: [`${G}${G}${W}${W}`, `${G}${G}..`],
    });
    const byType: Record<string, number> = {};
    for (const s of m.structures) byType[s.type] = (byType[s.type] ?? 0) + 1;
    expect(byType[grouped.id]).toBe(1);
    expect(byType[perTile.id]).toBe(2);
  });
});

// Rock is the first blocked tile in the game that is not a building, which is
// the entire point: a ridge built from concrete would be destructible,
// garrisonable and ROE-scored, and a mountain is none of those. losRay already
// returns -1 for a structureless blocked tile, so the mechanic needs no sim
// code -- only a way to author it.
describe('rock ridge', () => {
  const RIDGE: MapJson = {
    id: 'ridge',
    name: 'Ridge',
    width: 4,
    height: 3,
    rows: ['.^^.', '..^.', '....'],
  };

  it('is impassable, carries no cover, and draws as ridge decor', () => {
    const m = parseMap(RIDGE);
    expect(Array.from(m.blocked.slice(0, 4))).toEqual([0, 1, 1, 0]);
    expect(Array.from(m.cover.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(m.decor.slice(0, 4))).toEqual([
      DECOR.none,
      DECOR.ridge,
      DECOR.ridge,
      DECOR.none,
    ]);
  });

  it('produces no structure, so it has no HP, no garrison and no ROE penalty', () => {
    // The whole reason rock is terrain rather than a building.
    expect(parseMap(RIDGE).structures).toEqual([]);
  });

  it('is not claimed by any building symbol', () => {
    expect(STRUCTURE_SYMBOLS['^']).toBeUndefined();
  });
});

// The map's mechanical layer reaching the sim. This used to be a loop written
// out three times -- main.ts, walk_world.ts and playtest.ts -- none of which
// consumed `blocked` at all. The sink is structurally typed so @lions/data
// imports nothing and stays a leaf; Sim satisfies it without knowing it exists.
// A boulder field: open ground to a rifleman, a wall to anything with wheels
// or tracks. It is ONLY that -- no cover, no sight-blocking, no HP -- so the
// assertions below are as much about what `b` does NOT set as what it does.
describe('the boulder symbol `b`', () => {
  const BOULDERS: MapJson = {
    id: 'boulders',
    name: 'Boulders',
    width: 4,
    height: 2,
    rows: ['.b^2', 'b...'],
  };

  it('blocks vehicles without blocking infantry', () => {
    const m = parseMap(BOULDERS);
    // `blocked` is the infantry mask: the ridge is in it, the boulders are not.
    expect(Array.from(m.blocked)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    // `boulder` is the extra the vehicle mask adds on top.
    expect(Array.from(m.boulder)).toEqual([0, 1, 0, 0, 1, 0, 0, 0]);
    expect(m.boulderCount).toBe(2);
  });

  it('carries no cover, so nothing hides behind one', () => {
    const m = parseMap(BOULDERS);
    // Cover 2 at index 3 is the control: a broken cover write would zero that
    // too, and "the boulder has no cover" would pass for the wrong reason.
    expect(m.cover[1]).toBe(0);
    expect(m.cover[4]).toBe(0);
    expect(m.cover[3]).toBe(2);
  });

  it('draws as open ground for now — the boulder mesh is T1-C, not this', () => {
    // Deliberate, and this test is the record of it: giving `b` a decor kind
    // means adding a value to `renderer.ts`'s TERRAIN_DECOR, which is frozen
    // byte-identical to `main`. The mechanical half needs nothing from the
    // decor array -- `ParsedMap.boulder` names the tiles outright. The ridge
    // beside it is the control: decor IS being written, just not for `b`.
    const m = parseMap(BOULDERS);
    expect(m.decor[1]).toBe(DECOR.none);
    expect(m.decor[2]).toBe(DECOR.ridge);
  });

  it('counts zero on every map that has none', () => {
    expect(parseMap(TINY).boulderCount).toBe(0);
    expect(Array.from(parseMap(TINY).boulder).every((v) => v === 0)).toBe(true);
  });
});

// An anti-tank ditch. Mechanically `b` to the byte -- it reuses the same
// vehicle-only mask on purpose, so it costs the sim nothing at all -- and the
// ONE thing that separates the two symbols is the decor layer. Both halves of
// that sentence are asserted here, because either alone would pass while the
// feature was broken: a `d` that set no mask would be scenery, and a `d` that
// set no decor kind would draw as a boulder field.
describe('the anti-tank ditch symbol `d`', () => {
  const DITCHES: MapJson = {
    id: 'ditches',
    name: 'Ditches',
    width: 4,
    height: 2,
    rows: ['.d^2', 'db..'],
  };

  it('blocks vehicles without blocking infantry, exactly as `b` does', () => {
    const m = parseMap(DITCHES);
    // `blocked` is the infantry mask: the ridge is in it, the ditches are not.
    expect(Array.from(m.blocked)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    // `boulder` is the extra the vehicle mask adds -- and the `b` at index 5
    // is the control: both symbols land in the same array, which is the whole
    // reason `d` needed no sim change.
    expect(Array.from(m.boulder)).toEqual([0, 1, 0, 0, 1, 1, 0, 0]);
    expect(m.boulderCount).toBe(3);
  });

  it('carries no cover, no HP and no sight-blocking of its own', () => {
    const m = parseMap(DITCHES);
    // Cover 2 at index 3 is the control: a broken cover write would zero that
    // too, and "the ditch has no cover" would pass for the wrong reason.
    expect(m.cover[1]).toBe(0);
    expect(m.cover[4]).toBe(0);
    expect(m.cover[3]).toBe(2);
    // Not a structure, so nothing to shoot: the ridge is likewise absent, and
    // `structures` holds only building runs.
    expect(m.structures).toEqual([]);
  });

  it('is the one thing that tells it apart from a boulder: the decor kind', () => {
    const m = parseMap(DITCHES);
    expect(m.decor[1]).toBe(DECOR.ditch);
    expect(m.decor[4]).toBe(DECOR.ditch);
    // The boulder beside it stays decor-less, and the ridge keeps its own
    // kind -- so this is testing that `d` is distinguished, not that the
    // decor array is simply being filled in.
    expect(m.decor[5]).toBe(DECOR.none);
    expect(m.decor[2]).toBe(DECOR.ridge);
  });
});

describe('applyTerrain', () => {
  interface Call {
    x: number;
    y: number;
    v: number | boolean;
  }

  function sink(): { blocks: Call[]; covers: Call[]; elevs: Call[]; rocks: Call[] } & TerrainSink {
    const blocks: Call[] = [];
    const covers: Call[] = [];
    const elevs: Call[] = [];
    const rocks: Call[] = [];
    return {
      blocks,
      covers,
      elevs,
      rocks,
      setBlocked: (x, y, v) => blocks.push({ x, y, v }),
      setCover: (x, y, v) => covers.push({ x, y, v }),
      setElevation: (x, y, v) => elevs.push({ x, y, v }),
      setBoulder: (x, y, v) => rocks.push({ x, y, v }),
    };
  }

  it('blocks ridge tiles and nothing else on open ground', () => {
    const s = sink();
    applyTerrain(parseMap({ id: 'r', name: 'R', width: 3, height: 2, rows: ['.^.', '...'] }), s);
    expect(s.blocks).toEqual([{ x: 1, y: 0, v: true }]);
    expect(s.covers).toEqual([]);
  });

  it('passes cover levels through, including grove and knoll', () => {
    const s = sink();
    applyTerrain(parseMap({ id: 'c', name: 'C', width: 4, height: 2, rows: ['.12o', 'n3..'] }), s);
    expect(s.covers).toEqual([
      { x: 1, y: 0, v: 1 },
      { x: 2, y: 0, v: 2 },
      { x: 3, y: 0, v: 1 },
      { x: 0, y: 1, v: 2 },
      { x: 1, y: 1, v: 3 },
    ]);
    expect(s.blocks).toEqual([]);
  });

  it('blocks building tiles too, which is harmless and keeps it idempotent', () => {
    // addStructure sets the same bit in the same array and demolish clears it,
    // so order against the structure loop does not matter.
    const s = sink();
    applyTerrain(parseMap({ id: 'b', name: 'B', width: 3, height: 2, rows: ['.#.', '...'] }), s);
    expect(s.blocks).toEqual([{ x: 1, y: 0, v: true }]);
  });

  it('never unblocks a tile, so it cannot undo a structure', () => {
    const s = sink();
    applyTerrain(parseMap({ id: 'o', name: 'O', width: 3, height: 2, rows: ['...', '...'] }), s);
    expect(s.blocks).toEqual([]);
  });

  it('passes elevation through for raised tiles only', () => {
    const s = sink();
    applyTerrain(
      parseMap({ id: 'e', name: 'E', width: 3, height: 2, rows: ['...', '...'],
                 elevation: ['030', '001'] }),
      s
    );
    expect(s.elevs).toEqual([
      { x: 1, y: 0, v: 3 },
      { x: 2, y: 1, v: 1 },
    ]);
  });

  it('says nothing about elevation on a flat map', () => {
    const s = sink();
    applyTerrain(parseMap({ id: 'f', name: 'F', width: 3, height: 2, rows: ['...', '...'] }), s);
    expect(s.elevs).toEqual([]);
  });

  it('reports boulder tiles, and never blocks them outright', () => {
    // `b` is the only symbol whose passability differs by domain, so it is
    // the only one that reaches the sink through a channel of its own. It
    // must NOT arrive as setBlocked: that would close it to infantry too,
    // which is the entire thing the symbol exists to avoid.
    const s = sink();
    applyTerrain(parseMap({ id: 'bo', name: 'Bo', width: 3, height: 2, rows: ['.b.', 'b..'] }), s);
    expect(s.rocks).toEqual([
      { x: 1, y: 0, v: true },
      { x: 0, y: 1, v: true },
    ]);
    expect(s.blocks).toEqual([]);
    expect(s.covers).toEqual([]);
  });

  it('says nothing about boulders on a map with none', () => {
    const s = sink();
    applyTerrain(parseMap({ id: 'nb', name: 'Nb', width: 3, height: 2, rows: ['.^.', '.1.'] }), s);
    expect(s.rocks).toEqual([]);
  });
});

// Elevation is authored as a parallel character grid, one digit per tile, and
// is ORTHOGONAL to the terrain symbol rather than derived from it. That is what
// makes valleys possible: open ground can sit high or low, and `^` rock is only
// a mountain because the author put it on high ground. Deriving height from the
// symbol would give ridges and nothing else.
//
// The field is `elevation`, not `height`: ParsedMap.height is already the map's
// row count, and applyTerrain destructures it.
describe('elevation', () => {
  const RELIEF: MapJson = {
    id: 'relief',
    name: 'Relief',
    width: 4,
    height: 3,
    rows: ['....', '..^.', '....'],
    elevation: ['0000', '0330', '0110'],
  };

  it('parses one digit per tile, row-major', () => {
    const m = parseMap(RELIEF);
    expect(Array.from(m.elevation)).toEqual([0, 0, 0, 0, 0, 3, 3, 0, 0, 1, 1, 0]);
  });

  // Both halves live in one test on purpose. Uint8Array is zero-initialised,
  // so "all zero when absent" alone passes even with the whole
  // `if (json.elevation !== undefined)` parsing block deleted -- it proves
  // nothing about parsing. Pairing it with the same map WITH a non-zero
  // elevation field, asserted in the same test, means deleting that block
  // breaks this test: the second half can only pass if parsing actually ran.
  // Splitting them back into two tests would silently restore the tautology.
  it('defaults every tile to zero when the field is absent, and parses it when present', () => {
    const base = { id: 'f', name: 'F', width: 4, height: 3, rows: ['....', '....', '....'] };
    const flat = parseMap(base);
    expect(Array.from(flat.elevation)).toEqual(new Array(12).fill(0));

    const raised = parseMap({ ...base, elevation: ['0000', '0520', '0000'] });
    expect(Array.from(raised.elevation)).toEqual([0, 0, 0, 0, 0, 5, 2, 0, 0, 0, 0, 0]);
  });

  it('is independent of the terrain symbol', () => {
    // Rock at height 0 and open ground at height 3 both parse. Odd-looking, and
    // the author's business -- the same way a mosque in a field is.
    const m = parseMap({ ...RELIEF, elevation: ['0033', '0000', '0000'] });
    expect(m.elevation[2]).toBe(3);
    expect(m.elevation[6]).toBe(0); // the `^` tile
    expect(m.blocked[6]).toBe(1); // still blocked, height changes nothing
  });

  it('rejects a row count that does not match the map', () => {
    expect(() => parseMap({ ...RELIEF, elevation: ['0000', '0330'] })).toThrow(
      /elevation has 2 rows, declared height 3/
    );
  });

  it('rejects a row whose width does not match', () => {
    expect(() => parseMap({ ...RELIEF, elevation: ['0000', '033', '0110'] })).toThrow(
      /elevation row 1 has 3 tiles, declared width 4/
    );
  });

  it('rejects a non-digit', () => {
    expect(() => parseMap({ ...RELIEF, elevation: ['0000', '0x30', '0110'] })).toThrow(
      /unknown elevation "x" at \(1,1\)/
    );
  });
});

describe('tel_marum, the first shipped map with relief', () => {
  const map = parseMap(maps.tel_marum as MapJson);

  it('parses at its declared size with an elevation grid', () => {
    expect(map.width).toBe(48);
    expect(map.height).toBe(48);
    expect(map.elevation).toHaveLength(48 * 48);
  });

  it('puts the valley floor at 0 and the ridge line above it', () => {
    const at = (x: number, y: number): number => map.elevation[y * 48 + x];
    expect(at(24, 44)).toBe(0); // start line
    expect(at(24, 29)).toBe(0); // the hollow
    expect(at(24, 26)).toBe(2); // the lip — two levels, deliberately
    expect(at(24, 14)).toBe(2); // wide saddle
    expect(at(10, 14)).toBe(3); // narrow saddle
    expect(at(28, 16)).toBe(3); // east shoulder
    expect(at(8, 14)).toBe(4);  // ridge line
  });

  it('leaves both saddles passable and the ridge between them not', () => {
    const blocked = (x: number, y: number): number => map.blocked[y * 48 + x];
    expect(blocked(24, 14)).toBe(0); // wide saddle
    expect(blocked(10, 14)).toBe(0); // narrow saddle
    expect(blocked(16, 14)).toBe(1); // ridge between them
    expect(blocked(35, 14)).toBe(1); // ridge east of the wide saddle
  });

  it('places every marker on ground a unit can stand on', () => {
    // A marker on a blocked tile cannot spawn a unit and cannot be walked to.
    // The battery position in particular sits NEXT TO the town buildings, not
    // on them.
    for (const [name, [x, y]] of Object.entries(maps.tel_marum.markers)) {
      expect(`${name}:${map.blocked[y * 48 + x]}`).toBe(`${name}:0`);
    }
  });
});

// F2 (C-R4): the road mask the mission runtime routes convoys along. One helper, so the game and
// every harness hand the runtime the same roads.
describe('roadMaskOf', () => {
  it('is 1 exactly where the decor is a road, row-major', () => {
    const m = parseMap({ ...TINY, rows: ['.rr#', 'r23#', '..o.'] });
    const mask = roadMaskOf(m);
    expect(mask).toBeInstanceOf(Uint8Array);
    expect(Array.from(mask)).toEqual([0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('a map with no roads is all zero, and the mask is a fresh array', () => {
    const m = parseMap(TINY);
    const mask = roadMaskOf(m);
    expect(mask.length).toBe(12);
    expect(mask.every((v) => v === 0)).toBe(true);
    expect(mask).not.toBe(m.decor);
  });

  it('agrees with the decor on every shipped map', () => {
    let roads = 0;
    for (const json of Object.values(maps)) {
      const m = parseMap(json as MapJson);
      const mask = roadMaskOf(m);
      for (let t = 0; t < mask.length; t++) {
        expect(mask[t]).toBe(m.decor[t] === DECOR.road ? 1 : 0);
        roads += mask[t];
      }
    }
    expect(roads).toBeGreaterThan(0);
  });
});
