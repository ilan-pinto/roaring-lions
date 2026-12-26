/**
 * The placed-decor triangle census of the rain maps (GH-871, GH-3195), counted on the files the game draws.
 *
 * What is placed comes from the real placer on the world each map builds. What a placement costs comes from the GLB that
 * `DECOR_MESHES` (mesh-catalogue.ts) names for its family and variant, read from `assets/meshes/`. So swapping a stand-in for a
 * real tree (GH-3059) moves the census by itself: there is no table of triangle counts here to go stale. Draco keeps every
 * accessor's count in the GLB's JSON, so the shipped file is read without decoding it.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { applyTerrain, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { DECOR_MESHES } from '../../packages/app/src/mesh-catalogue';
import { terrainTonesFor } from '../../packages/app/src/terrain-themes';
import { decorPlacements, type TerrainInput } from '../../packages/render/src/three/terrain/index';
import { buildTerrainSurface } from '../../packages/render/src/three/terrain/surface';
import { Sim } from '../../packages/sim/src/sim';
import { glbJson, glbTris } from './glb-readers';

export const RAIN_MAPS = ['ein_qasab', 'ein_qasab_3', 'jebel_matar'] as const;
export type RainMap = (typeof RAIN_MAPS)[number];

/** The approved caps a variant (same decision). */
export const TREE_CAPS: Readonly<Record<string, number>> = { oak: 2_500, willow: 2_500, shrub: 600 };

export const SHIPPED = join(__dirname, '../../assets/meshes');

/** The terrain input the app builds for a map at boot, structures standing. */
export function terrainInputOf(id: RainMap): TerrainInput {
  const map = parseMap(maps[id] as MapJson);
  const sim = new Sim({ seed: 20260727, width: map.width, height: map.height, capacity: 256 });
  applyTerrain(map, sim);
  const idx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) {
    idx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of map.structures) {
    const t = idx.get(b.type);
    if (t === undefined) throw new Error(`unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }
  const tones = terrainTonesFor(map);
  return {
    width: map.width,
    height: map.height,
    decor: map.decor,
    elevation: map.elevation,
    blocked: sim.blocked,
    cover: sim.cover,
    boulder: sim.boulder,
    groveFamily: tones.groveFamily,
    openScatter: tones.openScatter,
    familyRemap: tones.familyRemap,
    waterside: tones.waterside,
    propMix: tones.propMix,
  };
}

/** How many of each `<family>_<variant>` a map places. */
export function placedVariants(input: TerrainInput): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of decorPlacements(input, undefined, buildTerrainSurface(input))) {
    const key = `${p.family}_${p.variant}`;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export const familyOf = (key: string): string => key.slice(0, key.lastIndexOf('_'));

/** The triangles of the file the catalogue draws for one `<family>_<variant>`. A family with no file is an error that names it. */
export function drawnTriangles(key: string, files: Readonly<Record<string, readonly string[] | undefined>> = DECOR_MESHES, root = SHIPPED): number {
  const family = familyOf(key);
  const file = files[family]?.[Number(key.slice(family.length + 1))];
  if (file === undefined) throw new Error(`decor family "${family}" is placed (${key}) but mesh-catalogue.ts names no file for it`);
  const path = join(root, file);
  if (!existsSync(path)) throw new Error(`decor family "${family}" is placed (${key}) but its file is missing: ${file}`);
  return glbTris(glbJson(path));
}

/** The three approved families at their caps, everything else as drawn: the worst case GH-3059 may ship. */
export const cappedTriangles = (key: string): number => TREE_CAPS[familyOf(key)] ?? drawnTriangles(key);

export interface Census { total: number; byFamily: Record<string, number> }

export function census(placed: Readonly<Record<string, number>>, trianglesOf: (key: string) => number = drawnTriangles): Census {
  const byFamily: Record<string, number> = {};
  let total = 0;
  for (const [key, n] of Object.entries(placed)) {
    const t = n * trianglesOf(key);
    total += t;
    byFamily[familyOf(key)] = (byFamily[familyOf(key)] ?? 0) + t;
  }
  return { total, byFamily };
}

/** Every variant of a capped family whose shipped file is over its cap, as a line that names it. */
export function overCap(files: Readonly<Record<string, readonly string[] | undefined>> = DECOR_MESHES, root = SHIPPED): string[] {
  return Object.entries(TREE_CAPS).flatMap(([family, cap]) => {
    const list = files[family];
    if (list === undefined || list.length === 0) throw new Error(`mesh-catalogue.ts names no file for "${family}"`);
    return list.flatMap((file, v) => {
      const t = drawnTriangles(`${family}_${v}`, files, root);
      return t > cap ? [`${family}_${v} (${file}): ${t} triangles, cap ${cap}`] : [];
    });
  });
}
