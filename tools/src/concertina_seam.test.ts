// GH-2854: the concertina wire is one mesh a tile, so a run joins only if each strand's cross-section where it leaves a tile
// at x = +1.5 m is the one it enters the next with at x = -1.5 m. Read from the GLBs' own vertices, live and cut: the art
// sources and the Draco-encoded files that ship.
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { beforeAll, describe, expect, it } from 'vitest';

let io: NodeIO;
beforeAll(async () => {
  io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
});

/** Every distinct (y, z) the GLB has on the plane x = `x`; 0.01 mm apart is distinct. */
async function section(root: string, name: string, x: number): Promise<[number, number][]> {
  const path = fileURLToPath(new URL(`../../${root}/meshes/buildings/${name}.glb`, import.meta.url));
  const doc = await io.read(path);
  const out: [number, number][] = [];
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const position = prim.getAttribute('POSITION');
    if (!position) throw new Error(`${path}: a primitive with no POSITION`);
    for (let i = 0; i < position.getCount(); i++) {
      const [px = NaN, py = NaN, pz = NaN] = position.getElement(i, []);
      if (Math.abs(px - x) > 1e-4) continue;
      if (!out.some((q) => Math.hypot(q[0] - py, q[1] - pz) < 1e-5)) out.push([py, pz]);
    }
  }
  return out;
}

/** How far the worst corner of `a` is from its nearest partner in `b`, metres. */
function step(a: [number, number][], b: [number, number][]): number {
  return Math.max(...a.map((p) => Math.min(...b.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))));
}

describe('concertina wire joins across a tile seam (GH-2854)', () => {
  const STATES = ['concertina_wire', 'concertina_wire_wreck'];
  for (const root of ['art', 'assets']) for (const west of STATES) for (const east of STATES) {
    it(`${root}: ${west} then ${east}, all three strands' four corners meet within 0.1 mm`, async () => {
      const out = await section(root, west, 1.5);
      const into = await section(root, east, -1.5);
      // Three strands, four corners each, all ON the tile plane (literals).
      expect(out).toHaveLength(12);
      expect(into).toHaveLength(12);
      expect(step(out, into)).toBeLessThanOrEqual(1e-4);
      expect(step(into, out)).toBeLessThanOrEqual(1e-4);
    });
  }
});
