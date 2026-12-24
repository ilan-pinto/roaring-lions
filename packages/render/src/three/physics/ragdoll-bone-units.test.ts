/**
 * GH-3108: WHY a killed civilian was drawn as strips across the map (GH-3106). On the shipped GLBs and the real Rapier, in Node.
 *
 * The four civilian files keep their bones under a node, `Armature`, scaled 0.01: a civilian's bones, and the vertices on them, are
 * in CENTIMETRES. The rig (`ragdoll-rig.ts`) fits each body's capsule in its bone's own frame and holds its radius between 0.025 and
 * 0.15 THERE, which is 25 to 150 mm for a soldier, whose bones are in metres, and 0.25 to 1.5 mm for a civilian. Every one of her
 * 17 bodies is a needle. A needle has next to no inertia about its own axis, the joints' limits and tone spin it up, and the
 * physics throws her bodies tens of metres; her skin, bound smoothly across them, is drawn between where they land.
 *
 * The proof is the SAME file with the 0.01 baked into its bones (`inMetres`): nothing else about her changes, to a tenth of a
 * millimetre of every vertex, and she falls and lies down like anyone.
 *
 *   RAGDOLL_UNITS=<file> pnpm exec vitest run packages/render/src/three/physics/ragdoll-bone-units.test.ts
 *
 * writes every death's reading. The first `describe` pins the fault as it stands; it is the one to delete when the rig reads
 * metres (its bounds then fail, which is the point). A civilian is not offered to the ragdolls meanwhile (GH-3106).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { drawnFigureRoots, figureLinks } from './ragdoll-rig';
import { figuresOf, thrown, type Thrown } from './ragdoll-throw-lib';
import type { Death } from './ragdoll-settle-lib';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const OUT = process.env.RAGDOLL_UNITS;
const CIVILIANS = readdirSync(`${MESHES}civilians`).filter((n) => n.endsWith('.glb')).sort();

const isBone = (o: THREE.Object3D): o is THREE.Bone => (o as THREE.Bone).isBone === true;

/** The nodes above bones that are not bones and are scaled: `[name, scale]`. The scene's own root is the renderer's, not the file's. */
function scaledNodes(scene: THREE.Object3D): [string, number][] {
  const out: [string, number][] = [];
  scene.traverse((o) => {
    if (o === scene || isBone(o) || !o.children.some(isBone)) return;
    if (Math.abs(o.scale.x - 1) > 1e-6) out.push([o.name, o.scale.x]);
  });
  return out;
}

/**
 * The same file with its bones in metres: every scaled node above bones goes to 1, and its factor goes into the bones under it
 * (their offsets, their bind matrices and their clips' position keys). No vertex moves; only the unit a bone's frame is in.
 */
function inMetres(gltf: Pick<GLTF, 'scene' | 'animations'>): void {
  gltf.scene.updateMatrixWorld(true);
  const factor = new Map<THREE.Bone, number>();
  gltf.scene.traverse((node) => {
    if (node === gltf.scene || isBone(node) || !node.children.some(isBone)) return;
    const k = node.scale.x;
    if (Math.abs(k - 1) <= 1e-6) return;
    node.scale.setScalar(1);
    node.traverse((b) => {
      if (isBone(b)) factor.set(b, k);
    });
  });
  for (const [bone, k] of factor) bone.position.multiplyScalar(k);
  const skeletons = new Set<THREE.Skeleton>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
  });
  for (const s of skeletons) {
    s.bones.forEach((b, j) => {
      const k = factor.get(b);
      // A bone's frame is `k` times smaller, so a point in it is `k` times the number it was.
      if (k !== undefined) s.boneInverses[j].premultiply(new THREE.Matrix4().makeScale(k, k, k));
    });
  }
  const byName = new Map([...factor].map(([b, k]) => [b.name, k]));
  for (const clip of gltf.animations) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf('.');
      const k = track.name.slice(dot + 1) === 'position' ? byName.get(track.name.slice(0, dot)) : undefined;
      if (k !== undefined) for (let i = 0; i < track.values.length; i++) track.values[i] *= k;
    }
  }
  gltf.scene.updateMatrixWorld(true);
}

/** Every skinned vertex of `root` where it is drawn, in world tiles, in mesh then vertex order. */
function drawnVertices(root: THREE.Object3D): Float64Array {
  root.updateMatrixWorld(true);
  const out: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.skeleton.update();
    const n = mesh.geometry.getAttribute('position').count;
    for (let i = 0; i < n; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      out.push(v.x, v.y, v.z);
    }
  });
  return Float64Array.from(out);
}

/** Metres to one unit of a body bone's own frame, the smallest and largest over the figure: 1 for bones in metres. */
function boneUnits(t: MeshUnitTemplate, file: string): [number, number] {
  const e = instantiateMeshUnit(t, file);
  let lo = Infinity;
  let hi = -Infinity;
  const s = new THREE.Vector3();
  for (const root of drawnFigureRoots(e.root)) {
    for (const link of figureLinks(root)) {
      link.bone.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
      // The template's root is scaled to tiles (1/3); a bone in metres reads 1/3 there.
      for (const u of [s.x * 3, s.y * 3, s.z * 3]) {
        lo = Math.min(lo, u);
        hi = Math.max(hi, u);
      }
    }
  }
  return [lo, hi];
}

/** Sixteen deaths a file: four bearings, standing and walking, the default push and the strongest a munition gives (5.0 / 2.8 m/s). */
const DEATHS: readonly Death[] = [0, 1, 2, 3].flatMap((b) =>
  (['idle', 'move'] as const).flatMap((clip) =>
    [undefined, { horizontalMS: 5.0, upMS: 2.8 }].map((push, k) => ({ entityId: 7 + 5 * b + k, clip, bearing: (b * Math.PI) / 2 + 0.3, push }))
  )
);

let R: Rapier;
const shipped = new Map<string, MeshUnitTemplate>();
const baked = new Map<string, MeshUnitTemplate>();
const scaled = new Map<string, [string, number][]>();
const moved = new Map<string, number>();
const table: string[] = [];
beforeAll(async () => {
  R = await loadRapier();
  for (const file of CIVILIANS) {
    const bytes = readFileSync(`${MESHES}civilians/${file}`);
    const a = await parseGlbHeadless(bytes);
    scaled.set(file, scaledNodes(a.scene));
    const ta = buildMeshUnitTemplate(a, 'civilian', file, true);
    const b = await parseGlbHeadless(bytes);
    inMetres(b);
    const tb = buildMeshUnitTemplate(b, 'civilian', file, true);
    shipped.set(file, ta);
    baked.set(file, tb);
    // The bake moves no vertex: the rest pose of the two, drawn, vertex by vertex.
    const va = drawnVertices(instantiateMeshUnit(ta, file).root);
    const vb = drawnVertices(instantiateMeshUnit(tb, file).root);
    let worst = va.length === vb.length && va.length > 0 ? 0 : Infinity;
    for (let i = 0; i < va.length && i < vb.length; i++) worst = Math.max(worst, Math.abs(va[i] - vb[i]) * 3);
    moved.set(file, worst);
  }
}, 120_000);

/** `unguarded`: the physics with the incident's guard not obeyed, which is what the game ran when these were read. */
function readings(t: MeshUnitTemplate, file: string, label: string, unguarded = false): Thrown[] {
  return DEATHS.map((d) => {
    const got = thrown(R, figuresOf(t, file, d), unguarded);
    table.push(
      `${label} ${file} ${d.clip} id ${d.entityId} push ${d.push ? 'strong' : 'default'}: bodies ${got.bodies} radius ${got.thinMm.toFixed(2)}..${got.fatMm.toFixed(2)} mm ` +
        `reach ${got.reachM.toFixed(2)} rest ${got.restM.toFixed(2)} speed ${got.speedMS.toFixed(1)} gap ${got.gapM.toFixed(3)} y ${got.lowM.toFixed(2)}..${got.highM.toFixed(2)} steps ${got.steps}`
    );
    if (OUT) writeFileSync(OUT, `${table.join('\n')}\n`);
    return got;
  });
}

describe('GH-3108: the fault as it stands (delete when the rig reads metres)', () => {
  it('there are civilian files to read', () => {
    expect(CIVILIANS.length).toBeGreaterThanOrEqual(4);
  });

  for (const file of CIVILIANS) {
    it(`${file}: its bones are in centimetres, under one node scaled 0.01`, () => {
      const nodes = scaled.get(file)!;
      expect(nodes.map(([name]) => name)).toEqual(['Armature']);
      expect(nodes[0][1]).toBeCloseTo(0.01, 6);
      const [lo, hi] = boneUnits(shipped.get(file)!, file);
      expect(lo).toBeCloseTo(0.01, 6);
      expect(hi).toBeCloseTo(0.01, 6);
    });

    it(`${file}: every body is a needle, at most 1.5 mm thick, and the deaths throw them`, () => {
      const all = readings(shipped.get(file)!, file, 'shipped', true);
      for (const got of all) {
        expect(got.bodies).toBeGreaterThan(0);
        // 0.15 (the fattest a capsule may be) of a centimetre.
        expect(got.fatMm).toBeLessThan(1.51);
      }
      // A body more than a metre off the joint that holds it. Read 24 Dec over these 16 deaths a file: every adult's but one (0.65 m), up to 34 m;
      // the child's 7, for her joints no longer lock (GH-3150), and it was the locking that threw her.
      expect(all.length).toBe(16);
      expect(all.filter((g) => g.gapM > 1).length).toBeGreaterThanOrEqual(file.includes('child') ? 5 : 15);
      // The worst death of each file moves a body at 402 to 404 m/s. In metres: 25.
      expect(Math.max(...all.map((g) => g.speedMS))).toBeGreaterThan(300);
    }, 120_000);
  }
});

describe('GH-3108: the cause is the unit, not the figure', () => {
  for (const file of CIVILIANS) {
    it(`${file} with the 0.01 baked into her bones: the same figure, no scaled node, bones in metres`, () => {
      // A tenth of a millimetre, on every vertex of the rest pose.
      expect(moved.get(file)).toBeLessThan(1e-4);
      const [lo, hi] = boneUnits(baked.get(file)!, file);
      expect(lo).toBeCloseTo(1, 4);
      expect(hi).toBeCloseTo(1, 4);
    });

    it(`${file} with the 0.01 baked into her bones: bodies of 25 to 150 mm, and no death throws her`, () => {
      // Unguarded, like the block above: this reads the physics, not the guard.
      for (const got of readings(baked.get(file)!, file, 'baked', true)) {
        expect(got.bodies).toBeGreaterThan(0);
        expect(got.thinMm).toBeGreaterThanOrEqual(25 - 1e-3);
        expect(got.fatMm).toBeLessThanOrEqual(150 + 1e-3);
        // Read 24 Dec: 25.2 m/s and 0.49 m at the worst (the woman, one death of 16); the others stay under 9.1 and 0.29.
        // That one death sits at the incident's joint bound (0.5 m): GH-3108's point 4 has to look at it before civilians
        // are offered again.
        expect(got.speedMS).toBeLessThan(40);
        expect(got.gapM).toBeLessThan(1);
        // She stays within 9 m of where she stood, strongest push included, and on the ground.
        expect(got.reachM).toBeLessThan(9);
        expect(got.lowM).toBeGreaterThan(-0.3);
        expect(got.highM).toBeLessThan(2.5);
      }
    }, 120_000);
  }
});
