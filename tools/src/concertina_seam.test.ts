// GH-2854: the concertina wire is one mesh a tile, so a run joins only if each strand's cross-section where it leaves a tile
// at x = +1.5 m is the one it enters the next with at x = -1.5 m. Read from the GLBs' own vertices, live and cut: the art
// sources and the Draco-encoded files that ship. And each strand stays a ribbon on the way there: its wide faces (the
// 90 mm pair, facing in and out) are not folded across a diagonal, and its width never crosses over. The wire's knots are not strands
// (they reach no tile end) and are not read.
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

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const degrees = (a: V, b: V): number => (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b))))) * 180) / Math.PI;
/** `a` without its part along `along`. */
const across = (a: V, along: V): V => {
  const k = dot(a, along) / dot(along, along);
  return [a[0] - k * along[0], a[1] - k * along[1], a[2] - k * along[2]];
};

interface Face { at: string[]; normal: V }

/**
 * Every wide (90 mm) face strip that starts at a tile end, as its triangles in order from that end. Two wide triangles are
 * neighbours when they share an edge, and each strip is one face of one strand.
 */
async function strips(root: string, name: string): Promise<{ faces: Face[]; pos: Map<string, V> }[]> {
  const doc = await io.read(fileURLToPath(new URL(`../../${root}/meshes/buildings/${name}.glb`, import.meta.url)));
  const pos = new Map<string, V>();
  const wide: Face[] = [];
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const position = prim.getAttribute('POSITION');
    const indices = prim.getIndices();
    if (!position || !indices) throw new Error(`${root}/${name}: a primitive with no POSITION or indices`);
    for (let t = 0; t < indices.getCount(); t += 3) {
      const corners = [0, 1, 2].map((k): V => {
        const [x = NaN, y = NaN, z = NaN] = position.getElement(indices.getScalar(t + k), []);
        return [x, y, z];
      }) as [V, V, V];
      const at = corners.map((c) => {
        const key = c.map((v) => Math.round(v * 2e4)).join(',');
        if (!pos.has(key)) pos.set(key, c);
        return key;
      });
      const normal = cross(sub(corners[1], corners[0]), sub(corners[2], corners[0]));
      // The ribbon is 45 mm thick: every triangle of the two thin faces has a cross edge of that length, and no triangle of
      // a wide face does. (Told by the edge, not the normal: a badly bent face still counts. The strip counts below
      // go red if it ever misreads one.)
      const thick = [0, 1, 2].some((k) => {
        const e = sub(corners[(k + 1) % 3]!, corners[k]!);
        const length = Math.sqrt(dot(e, e)); // 42.8 mm where a ring stands on a chord of the 10-gon
        return length > 0.0415 && length < 0.0465;
      });
      if (!thick) wide.push({ at, normal });
    }
  }
  const beside = (f: Face): Face[] => wide.filter((g) => g !== f && g.at.filter((k) => f.at.includes(k)).length === 2);
  const out: { faces: Face[]; pos: Map<string, V> }[] = [];
  const seen = new Set<Face>();
  for (const first of wide) {
    const onEnd = first.at.some((k) => Math.abs(Math.abs(pos.get(k)?.[0] ?? 0) - 1.5) < 1e-4);
    if (seen.has(first) || !onEnd || beside(first).length !== 1) continue;
    const faces = [first];
    seen.add(first);
    for (let next: Face | undefined = beside(first)[0]; next && !seen.has(next); next = beside(next).find((g) => !seen.has(g))) {
      faces.push(next);
      seen.add(next);
    }
    out.push({ faces, pos });
  }
  return out;
}

describe('concertina strands keep their shape (GH-2854)', () => {
  // Live: 3 coils x 2 wide faces, 40 segments. Cut: 6 stubs x 2, 8 segments. Two triangles a segment.
  for (const [name, count, length] of [['concertina_wire', 6, 80], ['concertina_wire_wreck', 12, 16]] as const) {
    for (const root of ['art', 'assets']) {
      it(`${root}: ${name}, no wide face folds more than 20 degrees and no width crosses over`, async () => {
        const all = await strips(root, name);
        expect(all.map((s) => s.faces.length)).toEqual(Array<number>(count).fill(length));
        let fold = 0;
        let joint = 0;
        let crossed = 0;
        for (const { faces, pos } of all) {
          const p = (k: string): V => pos.get(k) as V;
          for (let i = 0; i + 1 < faces.length; i++) {
            const bend = degrees(faces[i]!.normal, faces[i + 1]!.normal);
            if (i % 2 === 0) fold = Math.max(fold, bend); // the two halves of one face
            else joint = Math.max(joint, bend); // one segment to the next
          }
          // Each face (a pair of triangles) has two long edges, one a side of the ribbon; walk its width from one end to
          // the other and ask that it never turns over.
          for (let i = 0; i + 1 < faces.length; i += 2) {
            const [a, b] = [faces[i]!, faces[i + 1]!];
            const inner = a.at.filter((k) => b.at.includes(k));
            const oddA = a.at.find((k) => !inner.includes(k)) as string;
            const oddB = b.at.find((k) => !inner.includes(k)) as string;
            const near = i + 2 < faces.length ? faces[i + 2]!.at : faces[i - 1]!.at;
            const far = inner.filter((k) => near.includes(k)).length + [oddA, oddB].filter((k) => near.includes(k)).length;
            expect(far).toBe(2);
            // The quad's two cross edges: the one it shares with its neighbour, and the other two corners.
            const joined = [...inner, oddA, oddB].filter((k) => near.includes(k));
            const open = [...inner, oddA, oddB].filter((k) => !near.includes(k));
            // A long edge is a triangle's edge that is neither the diagonal nor a cross edge.
            const long = (k: string): string =>
              open.find((o) => [a, b].some((f) => f.at.includes(k) && f.at.includes(o) && !(inner.includes(k) && inner.includes(o)))) as string;
            const [j0, j1] = joined as [string, string];
            const [o0, o1] = [long(j0), long(j1)];
            const along: V = [0, 1, 2].map((c) => p(o0)[c]! - p(j0)[c]! + p(o1)[c]! - p(j1)[c]!) as V;
            if (o0 === o1 || dot(across(sub(p(j1), p(j0)), along), across(sub(p(o1), p(o0)), along)) <= 0) crossed++;
          }
        }
        expect(crossed).toBe(0);
        expect(fold).toBeLessThanOrEqual(20);
        // One segment to the next, on the whole coils only (a cut stub is bunched on purpose): the 10-gon's own 36
        // degrees, 50 where a ring eases a tile end's cut.
        if (name === 'concertina_wire') expect(joint).toBeLessThanOrEqual(52);
      });
    }
  }
});

/** The edges of the wide faces that lie on the plane x = `x`: which corner is joined to which, not only where they are. */
async function endEdges(root: string, name: string, x: number): Promise<[V, V][]> {
  const out: [V, V][] = [];
  const done = new Set<string>();
  for (const { faces, pos } of await strips(root, name)) {
    for (const f of faces) {
      const on = f.at.filter((k) => Math.abs((pos.get(k) as V)[0] - x) < 1e-4).sort();
      if (on.length !== 2 || done.has(on.join(' '))) continue;
      done.add(on.join(' '));
      out.push([pos.get(on[0] as string) as V, pos.get(on[1] as string) as V]);
    }
  }
  return out;
}

/** Two points of different tiles' ends stand at the same place in the tile's cross-section. */
const meets = (a: V, b: V): boolean => Math.hypot(a[1] - b[1], a[2] - b[2]) <= 1e-4;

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
      // ... and the same corners are joined: three strands x two wide faces (literal), each edge met by one of the next tile's.
      const [a, b] = [await endEdges(root, west, 1.5), await endEdges(root, east, -1.5)];
      expect(a).toHaveLength(6);
      expect(b).toHaveLength(6);
      const unjoined = a.filter(([p, q]) => !b.some(([r, t]) => (meets(p, r) && meets(q, t)) || (meets(p, t) && meets(q, r))));
      expect(unjoined).toEqual([]);
    });
  }
});
