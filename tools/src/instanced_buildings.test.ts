// GH-2030: the explicit list of clone-drawn building types that draw instanced (`INSTANCED_BUILDING_TYPES`), held against
// the shipped catalogue, the structure data and the GLBs, so a type joins it on purpose and a type that cannot instance
// never does.
//
// Why a list and not `!per_tile`. An instance is the template root's matrix alone, which holds only when every mesh of
// the GLB sits at the root's own frame; a gate's two leaves swing on their own nodes; a type with a construction mesh is
// cut by a per-clone clip plane. None of that is visible from the type's JSON, so each fact is read from the file it
// lives in, here, and a type added to `BUILDING_MESHES` stays a clone until someone puts it on the list.
//
// Each check below was watched red: `compound_gate` added to the set (its leaves are off the root frame), `kdf_outpost`
// (it has a construction mesh), a per-tile `wall`, and a name no GLB carries; and `offFrameMeshNodes` made to report
// nothing, which turns the guard-is-not-blind check red.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILDING_MESHES } from '../../packages/app/src/mesh-catalogue';
import { INSTANCED_BUILDING_TYPES, isInstancedBuildingType } from '../../packages/render/src/three/units/instanced-buildings';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

interface StructureRow {
  readonly per_tile?: boolean;
  readonly gate?: unknown;
}
const STRUCTURES = (JSON.parse(readFileSync(join(ROOT, 'data', 'structures.json'), 'utf8')) as { types: Record<string, StructureRow> }).types;

interface GlbNode {
  readonly name?: string;
  readonly mesh?: number;
  readonly children?: number[];
  readonly matrix?: number[];
  readonly translation?: number[];
  readonly rotation?: number[];
  readonly scale?: number[];
}
interface Glb {
  readonly nodes: GlbNode[];
  readonly scenes: { nodes: number[] }[];
  readonly scene?: number;
}

/** The JSON chunk of a GLB (the binary chunk is not needed to read the node tree). */
function readGlb(rel: string): Glb {
  const bytes = readFileSync(join(ROOT, 'art', 'meshes', rel));
  const jsonLength = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as Glb;
}

const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

/** The names of every node under the scene root that has a mesh and a transform of its own (an offset the instance cannot carry). */
export function offFrameMeshNodes(glb: Glb): string[] {
  const out: string[] = [];
  const walk = (i: number): void => {
    const n = glb.nodes[i];
    const moved =
      (n.matrix !== undefined && !near(n.matrix, IDENTITY_MATRIX)) ||
      (n.translation !== undefined && !near(n.translation, [0, 0, 0])) ||
      (n.rotation !== undefined && !near(n.rotation, [0, 0, 0, 1])) ||
      (n.scale !== undefined && !near(n.scale, [1, 1, 1]));
    if (moved) out.push(n.name ?? `#${i}`);
    for (const c of n.children ?? []) walk(c);
  };
  for (const r of glb.scenes[glb.scene ?? 0].nodes) walk(r);
  return out;
}

describe('INSTANCED_BUILDING_TYPES (GH-2030)', () => {
  it('names only catalogued structure types that are neither per-tile, nor a gate, nor built from a construction mesh', () => {
    expect(INSTANCED_BUILDING_TYPES.size).toBeGreaterThan(0);
    for (const id of INSTANCED_BUILDING_TYPES) {
      const row = STRUCTURES[id];
      expect(row, `${id} is a structure type`).toBeDefined();
      expect(row.per_tile === true, `${id} is per-tile: the wall path already instances it`).toBe(false);
      expect(row.gate == null, `${id} is a gate: its leaves swing on their own clone`).toBe(true);
      const entry = BUILDING_MESHES[id];
      expect(entry, `${id} has a mesh entry in BUILDING_MESHES`).toBeDefined();
      expect(entry.construction, `${id} has a construction mesh: a clip plane is per material`).toBeUndefined();
    }
  });

  it('every member has a standing GLB and a wreck GLB on disk with every mesh at the root frame, so an instance is the root matrix', () => {
    for (const id of INSTANCED_BUILDING_TYPES) {
      const entry = BUILDING_MESHES[id];
      for (const file of [entry.idle, entry.wreck, entry.lod1].filter((f): f is string => f !== undefined)) {
        const path = join(ROOT, 'art', 'meshes', file);
        expect(existsSync(path), `${file} is on disk`).toBe(true);
        expect(offFrameMeshNodes(readGlb(file)), `${file} has a node off the root frame`).toEqual([]);
      }
    }
  });

  it('the guard is not blind: the gate GLB, whose leaves are off the root frame, is reported', () => {
    expect(offFrameMeshNodes(readGlb('buildings/compound_gate.glb')).sort()).toEqual(['leaf_l', 'leaf_r']);
  });

  it('is the list the renderer asks, member for member', () => {
    for (const id of Object.keys(BUILDING_MESHES)) expect(isInstancedBuildingType(id)).toBe(INSTANCED_BUILDING_TYPES.has(id));
    expect(isInstancedBuildingType('wall')).toBe(false);
    expect(isInstancedBuildingType('compound_gate')).toBe(false);
  });

  it("leaves the compound wall's own path alone: no per-tile type is on the list", () => {
    for (const [id, row] of Object.entries(STRUCTURES)) if (row.per_tile === true) expect(INSTANCED_BUILDING_TYPES.has(id), id).toBe(false);
  });
});
