// GH-2817: what draws NaN. A vertex whose normal comes out as `normalize(0)` poisons its whole triangle, and bloom
// spreads that over the frame (a surrendering Digger turned the screen black; no Blender still could show it). Two
// halves: the normals as stored, and the normals as posed -- a bone scaled to nothing gives its corners none, which is
// harmless only on a triangle that has no area. `validate:meshes` runs both (`validate_mesh_normals.ts`).
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

/** Reads the source meshes and the shipped, Draco-packed ones. */
export async function meshIO(): Promise<NodeIO> {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
}

/** Stored: every position finite, every normal finite and with a length. */
export function storedFaults(doc: Document): string[] {
  const out: string[] = [];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      for (const semantic of ['POSITION', 'NORMAL'] as const) {
        const acc = prim.getAttribute(semantic);
        if (!acc) continue;
        let bad = 0;
        const v: number[] = [];
        for (let i = 0; i < acc.getCount(); i++) {
          acc.getElement(i, v);
          if (!v.every(Number.isFinite) || (semantic === 'NORMAL' && Math.hypot(...v) < 1e-6)) bad++;
        }
        if (bad > 0) out.push(`${mesh.getName()} ${semantic}: ${bad} vertices ${semantic === 'NORMAL' ? 'not finite or of no length' : 'not finite'}`);
      }
    }
  }
  return out;
}

interface Corners {
  readonly mesh: string;
  /** joints carrying each vertex, as a list of nodes */
  readonly on: readonly (readonly Node[])[];
  readonly index: ArrayLike<number>;
}

function skinned(doc: Document): Corners[] {
  return doc
    .getRoot()
    .listNodes()
    .flatMap((node) => {
      const skin = node.getSkin();
      const mesh = node.getMesh();
      if (!skin || !mesh) return [];
      const joints = skin.listJoints();
      return mesh.listPrimitives().map((prim) => {
        const J = prim.getAttribute('JOINTS_0')!.getArray()!;
        const W = prim.getAttribute('WEIGHTS_0')!.getArray()!;
        const count = prim.getAttribute('POSITION')!.getCount();
        const on = Array.from({ length: count }, (_, i) => [0, 1, 2, 3].filter((k) => W[i * 4 + k]! > 0).map((k) => joints[J[i * 4 + k]!]!));
        return { mesh: node.getName(), on, index: prim.getIndices()?.getArray() ?? Array.from({ length: count }, (_, i) => i) };
      });
    });
}

/**
 * Posed: `<clip> <mesh>: n triangles (bones)` for every clip with a triangle half on a bone scaled to nothing. A scale
 * is only zero at a key, so every key of every scale track is read, the first and last among them.
 */
export function posedFaults(doc: Document): string[] {
  const parts = skinned(doc);
  if (parts.length === 0) return [];
  const out: string[] = [];
  for (const anim of doc.getRoot().listAnimations()) {
    const scales = new Map<Node, { times: ArrayLike<number>; values: ArrayLike<number> }>();
    for (const c of anim.listChannels()) {
      const s = c.getSampler()!;
      if (c.getTargetPath() === 'scale') scales.set(c.getTargetNode()!, { times: s.getInput()!.getArray()!, values: s.getOutput()!.getArray()! });
    }
    const times = [...new Set([0, ...[...scales.values()].flatMap((s) => Array.from(s.times))])];
    const seen = new Set<string>();
    const worst = new Map<string, { n: number; bones: Set<string> }>();
    for (const t of times) {
      const world = new Map<Node, number>();
      const scaleOf = (n: Node): number => {
        let v = world.get(n);
        if (v !== undefined) return v;
        const track = scales.get(n);
        let own = Math.max(...n.getScale().map(Math.abs));
        if (track) {
          let i = 0;
          while (i < track.times.length - 1 && track.times[i + 1]! <= t) i++;
          own = Math.max(Math.abs(track.values[i * 3]!), Math.abs(track.values[i * 3 + 1]!), Math.abs(track.values[i * 3 + 2]!));
        }
        const parent = n.getParentNode();
        v = own * (parent ? scaleOf(parent) : 1);
        world.set(n, v);
        return v;
      };
      const zero = new Set<Node>();
      for (const part of parts) for (const js of part.on) for (const j of js) if (scaleOf(j) < 1e-6) zero.add(j);
      const key = [...zero].map((n) => n.getName()).join();
      if (zero.size === 0 || seen.has(key)) continue;
      seen.add(key);
      for (const part of parts) {
        const gone = part.on.map((js) => js.length > 0 && js.every((j) => zero.has(j)));
        let n = 0;
        const bones = new Set<string>();
        for (let i = 0; i < part.index.length; i += 3) {
          const tri = [part.index[i]!, part.index[i + 1]!, part.index[i + 2]!];
          if (!tri.some((v) => gone[v])) continue;
          // all gone, on one or two bones: its corners are at one or two points, so it has no area
          if (tri.every((v) => gone[v]) && new Set(tri.flatMap((v) => part.on[v]!)).size < 3) continue;
          n++;
          for (const v of tri) if (gone[v]) for (const j of part.on[v]!) bones.add(j.getName());
        }
        const at = `${anim.getName()} ${part.mesh}`;
        if (n > (worst.get(at)?.n ?? 0)) worst.set(at, { n, bones });
      }
    }
    out.push(...[...worst].map(([at, w]) => `${at}: ${w.n} triangles (${[...w.bones].sort().join(', ')})`));
  }
  return out;
}
