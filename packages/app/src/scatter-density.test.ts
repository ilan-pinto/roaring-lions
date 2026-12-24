/**
 * Ground plan 2, Task 1 (G8): the real-map density check for clustered
 * grass and sand. `decorPlacements`'s clustering pass (`decor-place.ts`)
 * cannot be exercised against real shipped map data from inside
 * `packages/render` -- `eslint.config.mjs` bans that package from importing
 * `@lions/data`, which is what turns `data/maps/*.json` into the `Sim` +
 * `TerrainInput` this needs. Same reason `ground-texture-slots.test.ts` and
 * `terrain-parity.test.ts` live here rather than alongside the builders they
 * test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, structures as structureCatalogue, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import {
  DECOR_GROVE,
  PROP_CAP,
  SCATTER_DENSITY,
  SCATTER_ROAD_CLEAR,
  buildRoadGraph,
  decorPlacements,
  propPlacements,
  roadDistanceAt,
  type TerrainInput,
} from '@lions/render/terrain';
import { decorFamiliesFor, propKindsFor } from './mesh-catalogue';
import { terrainTonesFor } from './terrain-themes';

const MAP_IDS = Object.keys(maps) as MapId[];

/** No theme lays sand tufts (GH-3119). The density the lead accepted is of the ROLLS, grass and sand, so the band and the shed are
 *  still read with them kept; what a map really draws is the last block of this file. */
const SAND_KEPT: NonNullable<TerrainInput['openScatter']> = {
  tree: 'cedar', treePlain: 0, treeFoothill: 0, boulderPlain: 0, boulderFoothill: 0, bush: 0, chipPlain: 0, chipFoothill: 0, chipCluster: 0, sandKeep: 1,
};

/** The same bring-up as `ground-texture-slots.test.ts`'s `loadInput`, kept
 *  local for the reason that file gives (two suites, no coupling). */
function loadInput(id: MapId): TerrainInput {
  const pm = parseMap(maps[id]);
  const sim = new Sim({ seed: 20260727, width: pm.width, height: pm.height, capacity: 256 });
  applyTerrain(pm, sim);
  const idx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) {
    idx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of pm.structures) {
    const t = idx.get(b.type);
    if (t === undefined) throw new Error(`map ${id} references unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }
  return {
    width: pm.width,
    height: pm.height,
    decor: pm.decor,
    elevation: pm.elevation,
    blocked: sim.blocked,
    cover: sim.cover,
    boulder: pm.boulder,
    // The map's own theme tones, as `ThreeRenderer` hands them to the placer: the wetland renames
    // `grass` to `wet_grass` (GH-871 P2 T7), and `undefined` on every other theme.
    familyRemap: terrainTonesFor(pm).familyRemap,
    waterside: terrainTonesFor(pm).waterside,
    openScatter: SAND_KEPT,
  };
}

/** Whether a placement is grass or sand ON THIS MAP: the map's own remap decides what `grass` is drawn as. */
function isGrassOrSand(input: TerrainInput, family: string): boolean {
  return family === (input.familyRemap?.grass ?? 'grass') || family === 'sand';
}

/** The grass and sand objects an open tile carries on a map of this size with NOTHING on it, unshed. A cluster that
 *  reaches past the edge is dropped, so the rate climbs with the side: 0.947 at 48, 1.015 at 64, 1.050 at 80, 1.072 at 96,
 *  1.081 at 112 (read on 2 Nov 2026, GH-920 B3). */
function blankRate(width: number, height: number): number {
  const n = width * height;
  const blank = { width, height, decor: new Uint8Array(n), elevation: null, blocked: new Uint8Array(n), cover: new Uint8Array(n), boulder: new Uint8Array(n), openScatter: SAND_KEPT } as unknown as TerrainInput;
  return decorPlacements(blank, 1).filter((p) => isGrassOrSand(blank, p.family)).length / n;
}

function openTileCount(i: TerrainInput): number {
  let n = 0;
  for (let t = 0; t < i.width * i.height; t++) {
    const d = i.decor ? i.decor[t] : 0;
    const b = i.boulder ? i.boulder[t] : 0;
    if (i.blocked[t] === 0 && d === 0 && i.cover[t] === 0 && b === 0) n++;
  }
  return n;
}

describe.each(MAP_IDS)('scatter density on %s', (id) => {
  const input = loadInput(id);
  // N-1's band is the UNSHED rule (dial 1). What ships is the lead's shed,
  // SCATTER_DENSITY 0.75 (2026-09-28), checked as a ratio of it just below.
  const open = decorPlacements(input, 1).filter((p) => isGrassOrSand(input, p.family));
  const shipped = decorPlacements(input).filter((p) => isGrassOrSand(input, p.family));

  // Measured, not derived: members that land on a road, a building or off the
  // map are dropped (R-3), so a map with more edges reads under the all-open
  // fixture's 0.87. The band is N-1's "0.9" with that loss allowed for. Its ceiling was a flat 1.0; a large
  // map's own all-open fixture reads more than that (1.072 at 96x96: less of it is edge), and Wadi Tarfan
  // (large) reads 1.0014, 93% of it, where Rujm Sawda reads 0.909 of 1.050 (GH-920 B3). So the ceiling is 1.0
  // up to 48x48 and the same-size all-open rate above: the loss still has to show.
  it('carries 0.65 to the all-open rate (1.0 at most up to 48x48) grass and sand objects an open tile', () => {
    const n = openTileCount(input);
    if (n < 500) return; // the tile_* fixtures that are nearly all one surface
    const perTile = open.length / n;
    expect(perTile).toBeGreaterThan(0.65);
    expect(perTile).toBeLessThan(Math.max(1.0, blankRate(input.width, input.height)));
  });
  it('ships SCATTER_DENSITY of that (the lead\'s 0.75 shed)', () => {
    if (openTileCount(input) < 500) return;
    const ratio = shipped.length / open.length;
    expect(ratio).toBeGreaterThan(SCATTER_DENSITY - 0.08);
    expect(ratio).toBeLessThan(SCATTER_DENSITY + 0.08);
  });
  it('keeps every grass and sand object off the road (N-3)', () => {
    const graph = buildRoadGraph(input);
    for (const p of shipped) expect(roadDistanceAt(graph, p.x, p.z)).toBeGreaterThanOrEqual(SCATTER_ROAD_CLEAR);
    for (const p of open) expect(roadDistanceAt(graph, p.x, p.z)).toBeGreaterThanOrEqual(SCATTER_ROAD_CLEAR);
  });
});

describe('GH-3119: no shipped map draws the sand tufts, which read as round lids on the ground', () => {
  it.each(MAP_IDS)('%s: none placed and none fetched (and, on a map with no open scatter of its own, everything else where it was)', (id) => {
    const input = loadInput(id);
    const pm = parseMap(maps[id]);
    const drawn = decorPlacements({ ...input, openScatter: terrainTonesFor(pm).openScatter, groveFamily: terrainTonesFor(pm).groveFamily });
    expect(drawn.filter((p) => p.family === 'sand')).toEqual([]);
    expect(decorFamiliesFor(pm).has('sand')).toBe(false);
    // The band above reads the rolls with the tufts kept, so it cannot see grass alone thin out. This floor can: what a player
    // sees on plain open ground, an open tile.
    const open = openTileCount(input);
    const grass = drawn.filter((p) => isGrassOrSand(input, p.family)).length;
    if (open >= 500) expect(grass / open, 'grass tufts an open tile').toBeGreaterThan(0.25); // 0.294 at the least (beit_sahwan_3)
    if (terrainTonesFor(pm).openScatter !== undefined) return; // a theme with its own open scatter adds to the grass
    const kept = decorPlacements({ ...input, groveFamily: terrainTonesFor(pm).groveFamily });
    expect(drawn).toEqual(kept.filter((p) => p.family !== 'sand'));
  });
});

describe('the all-open rate a large map is held to (GH-920 B3)', () => {
  it('climbs with the side, so a flat 1.0 ceiling would refuse every large map', () => {
    const read = [48, 80, 96].map((s) => Math.round(blankRate(s, s) * 1000) / 1000);
    expect(read).toEqual([0.947, 1.05, 1.072]);
  });
});

describe.each(MAP_IDS)('prop placement on %s (ground plan 2, Task 4)', (id) => {
  const input = loadInput(id);
  const placements = propPlacements(input);

  it('never exceeds PROP_CAP', () => {
    expect(placements.length).toBeLessThanOrEqual(PROP_CAP);
  });

  it('never stands on a building, ridge, road surface, grove or cover tile (N-10)', () => {
    for (const p of placements) {
      const t = Math.floor(p.z) * input.width + Math.floor(p.x);
      expect(input.blocked[t], `${p.kind} at (${p.x}, ${p.z})`).toBe(0);
      expect(input.decor?.[t] === DECOR_GROVE).toBe(false);
      expect(input.cover[t]).toBe(0);
    }
  });

  it('places only kinds propKindsFor allows', () => {
    const allowed = propKindsFor(parseMap(maps[id]));
    for (const p of placements) expect(allowed.has(p.kind), p.kind).toBe(true);
  });
});

// GH-871 P2 T7: the wetland path is exercised, not assumed. On the Ein Qasab greybox the open ground's
// grass is drawn as `wet_grass` and nothing is drawn as `grass`, so a filter that still asks for
// `grass` alone counts zero and the density cases above go red.
describe('scatter density on the wetland greybox (GH-871 P2 T7)', () => {
  const input = loadInput('ein_qasab');
  const ps = decorPlacements(input);
  it('renames every grass tuft to wet_grass', () => {
    expect(input.familyRemap?.grass).toBe('wet_grass');
    expect(ps.filter((p) => p.family === 'wet_grass').length).toBeGreaterThan(300);
    expect(ps.filter((p) => p.family === 'grass')).toEqual([]);
  });
});
