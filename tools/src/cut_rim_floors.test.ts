/**
 * GH-1704: where the garrison roof cut puts the top occupied floor of every shipped MULTI-FLOOR building, from its shipped GLB at the
 * template's own scale (1/3 m per tile, plot fit 1), and which path it took: an interior slab the mesh models (`modelled`), or the
 * fallback (a share of the roof deck).
 *
 * `ThreeRenderer.topFloorOf` runs this same `topFloorLevel` over each structure's drawn clone (fit included); this is the same function over the
 * file, so the table below is what a full-size building does. It pins three things, each of which a mesh or data change can silently break:
 *
 *   1. THE PATH of each of the eight types. A mesh that loses its interior slab (the house, the relay) flips to the fallback and moves its floor and
 *      its figures; a mesh that gains one (any of the fallback five) is a re-export that should re-pin this table on purpose.
 *   2. THE NUMBERS of each, to a hundredth of a tile, so a drift in `slabHeights` or the fallback formula goes red.
 *   3. HEAD CLEARANCE: a figure standing on the top floor fits under the roof deck above it. The fallback puts the floor at (floors-1)/floors of the
 *      deck, which clears on every shipped mesh but the hall, whose deck is 0.88 t (2.6 m): a 0.56 t man on its fallback floor at 0.44 t stood 0.12 t
 *      (0.36 m) through his own roof. The hall authors `garrison_floor_share` in `data/structures.json` (presentation only).
 *
 * The camp has no deck at all, so it is OPEN (GH-1868): its men stand on the ground and the cutaway leaves it alone. It used to hang a floor from
 * its highest vertex (a 1.3 t mast), and a plate at 0.65 t covered the yard. It is the only shipped building this is true of, pinned below.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nodeWorlds, readAccessor, readGlb, MESH_UNITS_PER_TILE } from './mesh_gait';
import { GARRISON_FIGURE_HEIGHT_TILES, topFloorLevel } from '../../packages/render/src/three/units/cut-rim';

const ROOT = resolve(__dirname, '../..');
/** The tallest garrisoned helmet, tiles: the lead's ruling of 28 Nov 2026 on GH-1704 (0.037 t of clearance at the hall's 0.25, a 0.003 t clip at the
 *  old 0.3). PROVISIONAL until the figure-height-from-GLB follow-up measures it from the figures' own files; the ruling's number, not a measurement here. */
const TALLEST_HELMET_TILES = 0.623;
interface StructureJson { floors?: number; per_tile?: boolean; garrison_floor_share?: number }
const types = JSON.parse(readFileSync(resolve(ROOT, 'data/structures.json'), 'utf8')).types as Record<string, StructureJson>;

/** A GLB's meshes as world-space tile positions and a triangle list, exactly as `ThreeRenderer.worldGeometryOf` hands them to the cut. */
function geometryOf(path: string): { positions: number[]; index: number[] } {
  const glb = readGlb(path);
  const worlds = nodeWorlds(glb, new Map(), 0);
  const positions: number[] = [];
  const index: number[] = [];
  (glb.json.nodes ?? []).forEach((n, i) => {
    if (n.mesh === undefined) return;
    const m = worlds[i];
    for (const prim of glb.json.meshes?.[n.mesh].primitives ?? []) {
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const base = positions.length / 3;
      for (let v = 0; v < pos.count; v++) {
        const x = pos.data[3 * v];
        const y = pos.data[3 * v + 1];
        const z = pos.data[3 * v + 2];
        positions.push(
          (m[0] * x + m[4] * y + m[8] * z + m[12]) / MESH_UNITS_PER_TILE,
          (m[1] * x + m[5] * y + m[9] * z + m[13]) / MESH_UNITS_PER_TILE,
          (m[2] * x + m[6] * y + m[10] * z + m[14]) / MESH_UNITS_PER_TILE
        );
      }
      if (prim.indices === undefined) for (let v = 0; v < pos.count; v++) index.push(base + v);
      else for (const k of readAccessor(glb, prim.indices).data) index.push(base + k);
    }
  });
  return { positions, index };
}

const rows = Object.entries(types)
  .filter(([id, t]) => (t.floors ?? 1) > 1 && t.per_tile !== true && existsSync(resolve(ROOT, `art/meshes/buildings/${id}.glb`)))
  .map(([id, t]) => {
    const { positions, index } = geometryOf(resolve(ROOT, `art/meshes/buildings/${id}.glb`));
    const lv = topFloorLevel(positions, index, 0, t.floors ?? 1, t.garrison_floor_share);
    return { id, floors: t.floors ?? 1, share: t.garrison_floor_share, ...lv };
  });

/** type -> [modelled (or open: the ground), floor, ceiling (Infinity: none)], tiles at full size. The 21 Nov measurement (GH-1704) to the hundredth, then the hall's authored floor. */
const PINS: Record<string, [boolean, number, number]> = {
  house: [true, 1.68, 2.96],
  relay: [true, 0.96, 1.56],
  apartment: [false, 4.32, 6.48],
  warehouse: [false, 0.64, 1.28],
  concrete: [false, 0.66, 1.32],
  hall: [false, 0.22, 0.88],
  clinic: [false, 0.64, 1.28],
  camp: [true, 0, Infinity],
};

describe('the top floor of every shipped multi-floor building (GH-1704)', () => {
  it('measures all eight, and prints the table', () => {
    expect(rows.map((r) => r.id).sort()).toEqual(Object.keys(PINS).sort());
    process.stdout.write(
      `\nTOP FLOOR TABLE (type, floors, path, floor t, ceiling t, clearance t)\n${rows
        .map((r) => `${r.id}\t${r.floors}\t${r.open ? 'open' : r.modelled ? 'slab' : 'fallback'}\t${r.floor.toFixed(2)}\t${Number.isFinite(r.ceiling) ? r.ceiling.toFixed(2) : 'none'}\t${Number.isFinite(r.ceiling) ? (r.ceiling - r.floor - GARRISON_FIGURE_HEIGHT_TILES).toFixed(2) : 'n/a'}`)
        .join('\n')}\n`
    );
  });
  for (const [id, [modelled, floor, ceiling]] of Object.entries(PINS)) {
    it(`${id}: ${id === 'camp' ? 'open, the ground' : modelled ? 'a modelled interior slab' : 'the fallback'}, floor ${floor.toFixed(2)} t, ceiling ${Number.isFinite(ceiling) ? ceiling.toFixed(2) + ' t' : 'none'}`, () => {
      const r = rows.find((x) => x.id === id);
      expect(r, id).toBeDefined();
      expect(r?.modelled, `${id} path`).toBe(modelled);
      expect(r?.floor ?? NaN, `${id} floor`).toBeCloseTo(floor, 2);
      if (Number.isFinite(ceiling)) expect(r?.ceiling ?? NaN, `${id} ceiling`).toBeCloseTo(ceiling, 2);
      else expect(r?.ceiling, `${id} ceiling`).toBe(Infinity);
    });
  }
  it('the camp is the ONLY open building: every other shipped structure mesh of two storeys or more has a deck (GH-1868)', () => {
    expect(rows.filter((r) => r.open).map((r) => r.id)).toEqual(['camp']);
  });
  it('a figure standing on the top floor fits under the deck above it, on every building that has one', () => {
    for (const r of rows) {
      if (!Number.isFinite(r.ceiling)) continue;
      expect(r.ceiling - r.floor, `${r.id}: ${(r.ceiling - r.floor).toFixed(2)} t between floor and ceiling`).toBeGreaterThanOrEqual(GARRISON_FIGURE_HEIGHT_TILES);
    }
  });
  it('the hall: the tallest garrisoned helmet clears the deck at 0.25 (the lead\'s ruling of 28 Nov, GH-1704), and would clip at the old 0.3', () => {
    const hall = rows.find((r) => r.id === 'hall');
    expect(hall).toBeDefined();
    if (hall === undefined) return;
    const clearance = (floor: number): number => hall.ceiling - floor - TALLEST_HELMET_TILES;
    expect(clearance(hall.floor), 'the shipped share').toBeGreaterThan(0.03);
    expect(clearance(hall.floor), 'the shipped share').toBeCloseTo(0.037, 2);
    expect(clearance(0.3 * hall.ceiling), 'the old 0.3 of the same deck').toBeLessThan(0);
  });
  it('an authored floor share is only ever on a multi-floor type, and only where the mesh does NOT model the floor (the authored value would be ignored)', () => {
    for (const [id, t] of Object.entries(types)) {
      if (t.garrison_floor_share === undefined) continue;
      expect((t.floors ?? 1) > 1, `${id} has floors`).toBe(true);
      expect(rows.find((r) => r.id === id)?.modelled, `${id} models its floor: the authored share is dead data`).toBe(false);
    }
  });
});
