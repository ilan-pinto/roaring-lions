// GH-2177: a rigged team's vertex arrays are let go at the first upload, and everything that read them later still works.
// Real GLBs (`inf_squad`, the Rifle Squad, 6.8 MiB of vertex data; `sniper_team`, a second rig), real Rapier for the
// ragdoll, and three's real WebGLRenderer on `fake-gl.ts`, so the callback that frees the arrays is three's own.
// Each test names the line that turns it red.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attributeBytes, isReleased } from '../array-release';
import { FakeWebGL2RenderingContext, makeFakeGl } from '../fake-gl';
import { loadRapier, type Rapier } from '../physics/rapier';
import { buildFigures, captureScreenPose, sampleClipPose, type HeldPose } from '../physics/ragdoll-rig';
import type { RagdollFigureSpec } from '../physics/ragdoll-world';
import { applyMeshClip } from './mesh-clip';
import { TOPPLE_SECONDS, beginMeshDeath, stepMeshDeath, type MeshDeathEnv } from './mesh-death';
import { backingsOf as attributesOf, drawOnce, fakeRenderer as renderer, shippedFigures } from './held-figure.test-support';
import { holdMeshTemplateOnGpu, isHeldGeometry, rebuildHeldOnContextRestore } from './mesh-geometry-hold';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';
import { attachMeshSilhouette, createMeshSilhouetteMaterial, isSilhouette } from './silhouette';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));

async function template(team: string): Promise<MeshUnitTemplate> {
  return buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
}

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const SEED = { entityId: 7, deathTick: 40, away: [0.6, 0.8] as const };

/**
 * Every number in `v` on a grid of 1e-7 (a tenth of a micron, or of a microradian a second), for a literal every machine must
 * read alike. `buildFigures` goes through `acos`, `sin` and `cos`, whose last digit is the CPU's: the same bundle reads the Rifle
 * Squad's start spin up to 2.7e-14 apart on x64 and arm64 (Node 22, Linux), and a digest of the raw digits then fails on one.
 */
const GRID = 1e7;
const steady = <T>(v: T): T =>
  JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === 'number' ? Math.round(x * GRID) / GRID : x))) as T;

/** The figures less their speeds and their joints' stops: a fit is the shapes and where they are. GH-3132 moved every start speed and GH-3154 and
 *  GH-3171 gave a knee and an elbow stops of their own, and GH-3169 a hip (`ragdoll-joint-stops.test.ts`), and none moved a shape. GH-3171 also turned an elbow's
 *  AXIS, which is in here: the two digests of the teams with elbows were taken again, and with every axis blanked all eight teams read as before. */
const shapes = (figures: readonly RagdollFigureSpec[]): unknown => figures.map((f) => f.bodies.map((b) => ({ ...b, linvel: null, angvel: null, bend: undefined, ball: undefined })));

/** The pose the literals below were taken in (GH-2960's start: 0.2 s into the fall, else the clip he stands in), whatever a death starts in today. */
function inTheOldPose(e: MeshUnitEntity, t: MeshUnitTemplate): HeldPose {
  const action = e.actions.get('fall') ?? e.actions.get(e.typeId === 'sniper_team' ? 'move' : 'idle')!;
  const clips = [{ action, atMs: 200 }];
  // And drawn so: a man is never started higher than he was drawn.
  sampleClipPose(e, t, clips, 0, AT);
  return { clips, screen: captureScreenPose(e.root) };
}

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
}, 60_000);

describe('the arrays go at the first upload', () => {
  it('every attribute of every body keeps its array until three uploads it, then holds none and remembers its size', async () => {
    // Red if `holdMeshTemplateOnGpu` stops arming `releaseAfterUpload` (delete the `for (const g of geometries)` line).
    const t = await template('inf_squad');
    const geometries = holdMeshTemplateOnGpu(t);
    const bodies = meshesOf(t.root).map((m) => m.geometry);
    expect(bodies.length).toBeGreaterThan(0);
    const before = new Map<THREE.BufferAttribute | THREE.InterleavedBuffer, number>();
    for (const g of geometries) for (const a of attributesOf(g)) before.set(a, a.array.byteLength);
    for (const a of before.keys()) expect(isReleased(a)).toBe(false);
    drawOnce(renderer(), instantiateMeshUnit(t, 'inf_squad').root);
    let freed = 0;
    for (const g of bodies) {
      for (const a of attributesOf(g)) {
        expect(a.array as unknown, `${g.uuid} attribute`).toBeNull();
        expect(attributeBytes(a)).toBe(before.get(a));
        freed += before.get(a) ?? 0;
      }
    }
    // The Rifle Squad is megabytes of vertex data: a release that took only an index would not clear this.
    expect(freed).toBeGreaterThan(4 * 1024 * 1024);
  });

  it('a geometry nobody held keeps its arrays: the garage fit reads them', async () => {
    // Red if the release moved into `buildMeshUnitTemplate`.
    const t = await template('inf_squad');
    drawOnce(renderer(), instantiateMeshUnit(t, 'inf_squad').root);
    for (const m of meshesOf(t.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown).not.toBeNull();
  });
});

describe('a spawn after the upload reads no array', () => {
  it('a clone attaches its silhouette from the shell the template built, and draws it', async () => {
    // Red if `holdMeshTemplateOnGpu` stops calling `prepareMeshSilhouettes` (the shell is then built from null arrays).
    const t = await template('inf_squad');
    holdMeshTemplateOnGpu(t);
    const r = renderer();
    drawOnce(r, instantiateMeshUnit(t, 'inf_squad').root);
    const late = instantiateMeshUnit(t, 'inf_squad');
    const made = attachMeshSilhouette(late.root, createMeshSilhouetteMaterial('#2F6FD9'));
    expect(made.length).toBeGreaterThan(0);
    for (const s of made) {
      expect(isSilhouette(s)).toBe(true);
      // The shell's own attributes are what it draws: none of them is gone.
      expect(s.geometry.getAttribute('position')).toBeTruthy();
    }
    expect(() => drawOnce(r, late.root)).not.toThrow();
  });

  it('a held template is culled by the spheres it computed: three\'s own, at the template\'s pose, carried to every clone and silhouette', async () => {
    // Red if `skinned.computeBoundingSphere()` leaves the hold (a clone's lazy one then reads a null array and throws),
    // or if it is taken before the template's bones are in the world (the radius is then the bind matrices' garbage).
    const held = await template('inf_squad');
    const plain = await template('inf_squad');
    holdMeshTemplateOnGpu(held);
    const r = renderer();
    drawOnce(r, instantiateMeshUnit(held, 'inf_squad').root);
    // The oracle: three's lazy sphere on an untouched twin of the template, posed the same (bind), read off its arrays.
    plain.root.updateMatrixWorld(true);
    const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] =>
      meshesOf(root).filter((m): m is THREE.SkinnedMesh => (m as THREE.SkinnedMesh).isSkinnedMesh);
    const oracle = skinned(plain.root);
    for (const m of oracle) m.computeBoundingSphere();
    const a = instantiateMeshUnit(held, 'inf_squad');
    const silA = attachMeshSilhouette(a.root, createMeshSilhouetteMaterial('#2F6FD9'));
    const bodies = skinned(a.root).filter((m) => !isSilhouette(m));
    expect(bodies.length).toBe(oracle.length);
    for (let i = 0; i < bodies.length; i++) {
      const s = bodies[i].boundingSphere;
      const o = oracle[i].boundingSphere;
      expect(s).not.toBeNull();
      expect(s?.radius).toBeCloseTo(o?.radius ?? NaN, 4);
      expect(s?.center.distanceTo(o?.center ?? new THREE.Vector3(NaN, NaN, NaN))).toBeLessThan(1e-4);
    }
    // A silhouette over a group is culled by the union of its bodies': never smaller than any one of them.
    expect(silA.length).toBeGreaterThan(0);
    for (const sil of silA) {
      const sphere = (sil as THREE.SkinnedMesh).boundingSphere;
      expect(sphere).not.toBeNull();
      expect(sphere?.radius ?? 0).toBeGreaterThan(0.1);
    }
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 0.01, 1000));
    a.root.updateMatrixWorld(true);
    for (const m of [...bodies, ...silA]) expect(() => frustum.intersectsObject(m)).not.toThrow();
  });
});

describe('a held skinned body has its box too', () => {
  it('the box of every skinned body is three\'s own at the template\'s pose, and a clone\'s `Box3.setFromObject` reads it after the arrays are gone', async () => {
    // Red if `skinned.computeBoundingBox()` leaves the hold: `setFromObject` then computes it lazily off a null array and throws.
    const held = await template('inf_squad');
    const plain = await template('inf_squad');
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, 'inf_squad').root);
    plain.root.updateMatrixWorld(true);
    const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] =>
      meshesOf(root).filter((m): m is THREE.SkinnedMesh => (m as THREE.SkinnedMesh).isSkinnedMesh);
    const bodies = skinned(held.root);
    const oracle = skinned(plain.root);
    expect(bodies.length).toBe(oracle.length);
    expect(bodies.length).toBeGreaterThan(0);
    for (let i = 0; i < bodies.length; i++) {
      oracle[i].computeBoundingBox();
      expect(bodies[i].boundingBox).not.toBeNull();
      expect(bodies[i].boundingBox?.min.distanceTo(oracle[i].boundingBox?.min ?? new THREE.Vector3(NaN, NaN, NaN))).toBeLessThan(1e-4);
      expect(bodies[i].boundingBox?.max.distanceTo(oracle[i].boundingBox?.max ?? new THREE.Vector3(NaN, NaN, NaN))).toBeLessThan(1e-4);
    }
    const clone = instantiateMeshUnit(held, 'inf_squad');
    clone.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    expect(() => box.setFromObject(clone.root)).not.toThrow();
    expect(box.isEmpty()).toBe(false);
  });
});

describe('a ragdoll still fits its capsules', () => {
  it('the figures of a held, uploaded template equal those of an untouched one, to the last bit', async () => {
    // Red if `recordJointShapes` leaves the hold (the fit then finds no points and every body is the default capsule),
    // and red if `ragdoll-rig.ts` reads a box other than the one the points made.
    for (const team of ['inf_squad', 'sniper_team']) {
      const held = await template(team);
      const plain = await template(team);
      holdMeshTemplateOnGpu(held);
      drawOnce(renderer(), instantiateMeshUnit(held, team).root);
      for (const m of meshesOf(held.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown).toBeNull();
      const e1 = instantiateMeshUnit(held, team);
      const e2 = instantiateMeshUnit(plain, team);
      const f1 = buildFigures(e1, held, AT, SEED, inTheOldPose(e1, held)).figures;
      const f2 = buildFigures(e2, plain, AT, SEED, inTheOldPose(e2, plain)).figures;
      expect(f1.length).toBeGreaterThan(0);
      expect(JSON.stringify(f1)).toBe(JSON.stringify(f2));
      // And it is a real fit, not two copies of the default: the squad's bodies differ from one another.
      const radii = new Set(f1[0].bodies.map((b) => JSON.stringify(b)));
      expect(radii.size).toBeGreaterThan(4);
    }
    expect(R).toBeTruthy();
  }, 60_000);

  it('and they are the capsules the point lists made: the first Rifle Squad figure, eleven bodies and his rifle', async () => {
    // Literals, taken from `ragdoll-rig.ts` on a template nobody held (re-taken at GH-2960, whose sample pose moves them), on
    // `art/meshes/inf_squad.glb`. A fit that drifted a bit (a rounded point, a box taken in the wrong frame) fails here.
    const radiusHalfHeight = [
      [0.12145018860640623, 0.01976397331915933], [0.14999999944931164, 0.10128636770018476],
      [0.12877978756890854, 0.07232805633995748], [0.06962716735048954, 0.10586538766209706],
      [0.056593755542430804, 0.14149279714198368], [0.061034487988197224, 0.1289957138413287],
      [0.06066411512679946, 0.12069857364646129], [0.11681434229781162, 0.09038221250806139],
      [0.10165196811179025, 0.13416418993652773], [0.11859286207056587, 0.0948378888714447],
      [0.09980466784769969, 0.13834347049680765],
      // The second is his trunk, 26 mm a side shorter than it was (0.12738): what he wears in front has bones of its own and rides on
      // him instead of widening the fit (GH-2961). The twelfth is his rifle, a body of its own on its sling (re-taken at GH-2961: the scraps of sleeve that came off it had
      // widened the fit to 0.0485 on him, and to 0.0644 and 0.0625 on the other two).
      [0.0473248, 0.2818621],
    ];
    const held = await template('inf_squad');
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, 'inf_squad').root);
    const e = instantiateMeshUnit(held, 'inf_squad');
    const bodies = buildFigures(e, held, AT, SEED, inTheOldPose(e, held)).figures[0].bodies;
    expect(steady(bodies.map((b) => [b.capsule.radius, b.capsule.halfHeight]))).toEqual(steady(radiusHalfHeight));
  }, 60_000);
});

/** Every shipped rigged figure file: the teams at the top of `art/meshes/` and the civilians' four, as the renderer loads them. */
describe('a spawn after the first upload, on every shipped rigged figure file', () => {
  it('finds the figure files at all: a bad glob would make every case below vacuous', () => {
    const ids = shippedFigures().map((f) => f.id);
    expect(ids.length).toBeGreaterThanOrEqual(30);
    expect(ids).toContain('inf_squad');
    expect(ids.some((id) => id.startsWith('civilians/'))).toBe(true);
  });

  it.each(shippedFigures().map((f) => [f.id, f] as const))('%s: after its template has been uploaded and its arrays are gone, a new clone gets its silhouette and draws', async (_id, f) => {
    // Red if a team's reader of the arrays is not covered by the hold: a shell built late, a sphere computed late, a box
    // taken late. Every figure file the renderer loads goes through it, the textured ones and the civilians included.
    const t = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(f.file)), f.faction, `${f.id}.glb`, f.textured);
    holdMeshTemplateOnGpu(t);
    const r = renderer();
    drawOnce(r, instantiateMeshUnit(t, f.id).root);
    for (const m of meshesOf(t.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown, `${f.id} ${m.name}`).toBeNull();
    const late = instantiateMeshUnit(t, f.id);
    const made = attachMeshSilhouette(late.root, createMeshSilhouetteMaterial('#2F6FD9'));
    expect(made.length).toBeGreaterThan(0);
    for (const s of made) expect(s.geometry.getAttribute('position')).toBeTruthy();
    late.root.updateMatrixWorld(true);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 0.01, 1000));
    for (const m of meshesOf(late.root)) expect(() => frustum.intersectsObject(m)).not.toThrow();
    expect(() => drawOnce(r, late.root)).not.toThrow();
  }, 60_000);
});

describe('a killed civilian is kept on the ground after her arrays are gone (GH-3140)', () => {
  // The ground hold reads a few hundred of her skinned vertices on every frame of her fall. Its first build read them off
  // the geometry's arrays at the kill, which a held template gave up long before: in the game every civilian's death
  // threw. Every test of it built its figures with no hold, so none could see that; this one uploads her first.
  const civilians = shippedFigures().filter((f) => f.faction === 'civilian');
  const world = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

  it('finds the four civilian files', () => {
    expect(civilians.map((f) => f.id)).toEqual(['civilians/civilian_child', 'civilians/civilian_woman', 'civilians/farm_worker', 'civilians/office_worker']);
  });

  it.each(civilians.map((f) => [f.id, f] as const))('%s: held and uploaded, she falls bone for bone as one whose arrays were never let go', async (_id, f) => {
    const errors: unknown[][] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const fall = async (hold: boolean, clip: 'move' | 'down'): Promise<{ poses: number[][]; kept: number }> => {
        const t = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(f.file)), f.faction, `${f.id}.glb`, f.textured);
        if (hold) {
          holdMeshTemplateOnGpu(t);
          drawOnce(renderer(), instantiateMeshUnit(t, f.id).root);
          for (const m of meshesOf(t.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown, `${f.id} ${m.name}`).toBeNull();
        }
        const e = instantiateMeshUnit(t, f.id);
        // With her outline's shells still on, which are skinned meshes too and are not her body. The renderer takes them off
        // before a death; the hold must not depend on it.
        expect(attachMeshSilhouette(e.root, createMeshSilhouetteMaterial('#2F6FD9')).length).toBeGreaterThan(0);
        const scene = new THREE.Scene();
        e.root.position.set(3, 0, 3);
        scene.add(e.root);
        applyMeshClip(e, clip, { cut: true });
        e.mixer.update(0.2);
        const d = beginMeshDeath(e, 5, { x: 5, y: 3 });
        expect(d.phase).toBe('toppling');
        const ground = d.topple?.ground ?? null;
        if (ground === null) throw new Error('a civilian is kept on the ground');
        const kept = ground.meshes.reduce((n, m) => n + m.vertices.length, 0);
        for (const m of ground.meshes) expect(isSilhouette(m.mesh), `${f.id}: ${m.mesh.name} is an outline shell`).toBe(false);
        const poses: number[][] = [];
        for (let k = 0; k < Math.round(TOPPLE_SECONDS * 60) + 6; k++) {
          stepMeshDeath(d, 1 / 60, world(scene));
          const pose: number[] = [];
          e.root.traverse((o) => {
            if ((o as THREE.Bone).isBone) pose.push(...o.position.toArray(), ...o.quaternion.toArray());
          });
          poses.push(pose);
        }
        expect(d.phase).toBe('lying');
        return { poses, kept };
      };
      // Killed walking, and killed in the crawl (GH-3147): that fall reads her kept points at the kill too, for where she
      // will rest and where her feet are, which is the kind of read that threw in the game with every test green.
      for (const clip of ['move', 'down'] as const) {
        const held = await fall(true, clip);
        const never = await fall(false, clip);
        // A hold that could read nothing keeps nothing, and she tips as a soldier does: unheld.
        expect(held.kept, clip).toBeGreaterThan(100);
        expect(held.kept, clip).toBe(never.kept);
        expect(held.poses, clip).toEqual(never.poses);
      }
    } finally {
      console.error = error;
    }
    expect(errors).toEqual([]);
  }, 60_000);
});

describe('every capsule of eight shipped teams is the one the point-list fit made', () => {
  // Literals, taken from `ragdoll-rig.ts` on a template NOBODY held (its arrays still there; re-taken at GH-2960, which starts a
  // body in the clip's own pose and not the bind pose, and makes what the trunk carried (a rifle, a tube) a body of its own; the digests without the
  // start speeds at GH-3132, read on the code before it; the Sniper Team's without its two undrawn arms, GH-3150), on the shipped GLBs with the `AT` and `SEED` above: the figure count, the first figure's body count, a sha-256 prefix of
  // `JSON.stringify(steady(shapes(figures)))` (every body of every figure: radius, half height, centre, rotation, joint wiring, on
  // `steady`'s grid) and the first body's capsule in full. A fit that drifts anywhere (a rounded point, a box in the wrong frame, a
  // kid box taken in the child's frame, a centre or a rotation moved) changes the hash.
  // Two re-taken at GH-2961 (the dropped rifle). inf_squad: only the three rifle bodies moved, their scraps of sleeve gone;
  // then the three trunks, 23 to 26 mm a side shorter, once what a man wears in front had bones of its own. No other body of his moved.
  // sarim_rifles: nothing moved by more than 2.2e-8, the rounding of a re-written root track, a digit on `steady`'s grid;
  // then once more for its headcloth, which has a bone of its own: one body a man, the neck, now holds his head as every other team's does
  // (radius 0.077 to 0.125 m), where the cloth had made the head a limb by itself.
  // One at GH-1572. mortar_team: only the three carbines' own bodies moved (up to 40 mm at the middle, 1 to 15 mm thinner), the scraps
  // of cloth on them hidden in the death clips; same bodies, same wiring, nothing else by more than 2.8e-7.
  // `sniper_team` re-taken at GH-3141: its two men lie farther apart, so every centre moved by one constant per man and nothing else did.
  // Five re-taken on 24 Dec 2026, where the new art (GH-2955, GH-2961, GH-1572, GH-3141) and the deaths work (GH-3132, GH-3150) met:
  // each side had recorded its own, on the other's absence. The Anti-Tank gunner's first capsule is also 24 mm higher than the art's
  // reading, his pelvis raised onto the ground it started inside (GH-3132), and his launcher a body on a rope, not a jointed limb.
  // inf_squad, at_team and mortar_team again when GH-3171 joined: the teams with elbows, whose elbow AXIS is in the digest.
  // at_team once more: its Spike now stands on its tripod in this pose (GH-2955), so the launcher is `stands` and its legs unraised.
  const PINNED: Record<string, { figures: number; bodies: number; digest: string; first: unknown }> = {
    inf_squad: { figures: 3, bodies: 12, digest: 'd296ec9cf72bac04', first: { centre: [31.7837331, 0.827866, 38.6627296], rot: [-0.8252304, 0.385876, 0.3824448, -0.1543713], halfHeight: 0.019764, radius: 0.1214502 } },
    sniper_team: { figures: 2, bodies: 7, digest: '3a4f8a557be45100', first: { centre: [31.8125981, 0.9473693, 37.7652545], rot: [-0.2666218, 0.6549143, -0.6549143, -0.2666218], halfHeight: 0.0978939, radius: 0.1104667 } },
    // GH-2955 (24 Dec 2026): re-taken on the rebuilt Anti-Tank Team (the Rifle Squad's saved men, the Spike's own bones), the same
    // way: from a template nobody held. 13 bodies on the gunner (10 before).
    // Again at GH-3116 (24 Dec 2026), its deaths laid flat: the root and the carbine are keyed anew, and the spin a body of the observer's starts with moved
    // by at most 0.0022 rad/s; same bodies, same wiring, the first figure's first capsule the same.
    at_team: { figures: 2, bodies: 13, digest: '8b9b49f83006d087', first: { centre: [31.819229, 0.1295477, 37.6030114], rot: [0.700881, -0.4881807, -0.4076879, 0.3228559], halfHeight: 0.0338546, radius: 0.1188873 } },
    mortar_team: { figures: 3, bodies: 12, digest: '5bc1e974b24ec2be', first: { centre: [31.2697582, 0.8042177, 37.1255735], rot: [-0.6569695, 0.6624914, 0.2411528, -0.2670986], halfHeight: 0.0407357, radius: 0.1148881 } },
    rpg_team: { figures: 2, bodies: 10, digest: 'c3eda65d94ec0081', first: { centre: [31.546375265759934, 0.8577114711357721, 37.092528317282515], rot: [-0.2375728286477301, 0.677374890003725, -0.6508335608260493, -0.2472611687735115], halfHeight: 0.09258275038713373, radius: 0.11340531290471063 } },
    sarim_rifles: { figures: 3, bodies: 10, digest: 'a40388c9694e65ff', first: { centre: [31.9826212, 0.87618, 38.554775], rot: [-0.1432649, 0.7117794, -0.6798319, -0.1033142], halfHeight: 0.0609583, radius: 0.0970258 } },
    inf_medic_squad: { figures: 2, bodies: 10, digest: '9edd731f119bd176', first: { centre: [31.960494704066512, 0.8816754292249439, 37.66856828033208], rot: [-0.2375728286477301, 0.677374890003725, -0.6508335608260493, -0.2472611687735115], halfHeight: 0.12348790329766915, radius: 0.09610357521012182 } },
    recon_zikit: { figures: 3, bodies: 9, digest: 'fc35a221e6ef0f35', first: { centre: [31.220316839901194, 0.8446371602825531, 37.67589727205856], rot: [-0.24698511187491567, 0.65161974865997, -0.6766186286667362, -0.2378598095719375], halfHeight: 0.10143481165462555, radius: 0.12821506794864035 } },
  };

  it.each(Object.keys(PINNED))('%s: held and uploaded, its figures hash to the pre-change digest', async (team) => {
    // Red if the joint boxes in `joint-shapes.ts` or the frame `ragdoll-rig.ts` reads them in drift by a tenth of a micron.
    const held = await template(team);
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, team).root);
    for (const m of meshesOf(held.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown).toBeNull();
    const e = instantiateMeshUnit(held, team);
    const figures = buildFigures(e, held, AT, SEED, inTheOldPose(e, held)).figures;
    const want = PINNED[team];
    expect(figures).toHaveLength(want.figures);
    expect(figures[0].bodies).toHaveLength(want.bodies);
    expect(steady(figures[0].bodies[0].capsule)).toEqual(steady(want.first));
    expect(createHash('sha256').update(JSON.stringify(steady(shapes(figures)))).digest('hex').slice(0, 16)).toBe(want.digest);
  }, 60_000);
});

describe('a lost graphics context that comes back (GH-2177, the steward\'s B1)', () => {
  /** A canvas that keeps its listeners and can be told the context was lost and then restored, as a browser does. */
  function eventCanvas(): { canvas: HTMLCanvasElement; fire(type: string): void } {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const canvas = {
      width: 640, height: 480, style: {}, clientWidth: 640, clientHeight: 480, getContext: () => null,
      addEventListener: (t: string, f: (e: unknown) => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<(e: unknown) => void>).add(f); },
      removeEventListener: (t: string, f: (e: unknown) => void) => { listeners.get(t)?.delete(f); },
    } as unknown as HTMLCanvasElement;
    return { canvas, fire: (type) => { for (const f of [...(listeners.get(type) ?? [])]) f({ preventDefault: () => {} }); } };
  }

  /** A held, uploaded Rifle Squad clone with its silhouette, in a scene drawn by three's real renderer; plus a mesh nobody held. */
  async function stage(wire: boolean): Promise<{
    r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.Camera; reloads: number[]; unheld: THREE.Mesh;
    lose(): void; restore(): void; off: () => void; figure: THREE.Object3D; tpl: MeshUnitTemplate;
  }> {
    (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
    const { gl } = makeFakeGl();
    const ec = eventCanvas();
    // three registers its own context listeners in its constructor, before ours: the order the renderer has.
    const r = new THREE.WebGLRenderer({ canvas: ec.canvas, context: gl });
    const t = await template('inf_squad');
    holdMeshTemplateOnGpu(t);
    const unit = instantiateMeshUnit(t, 'inf_squad');
    attachMeshSilhouette(unit.root, createMeshSilhouetteMaterial('#2F6FD9'));
    const scene = new THREE.Scene();
    scene.add(unit.root);
    const unheld = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    unheld.position.set(0.5, 0.2, 0);
    scene.add(unheld);
    const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, 100);
    cam.position.set(0, 0.2, 3);
    cam.lookAt(0, 0.1, 0);
    const reloads: number[] = [];
    const off = wire ? rebuildHeldOnContextRestore(ec.canvas, () => [scene], () => { reloads.push(reloads.length); }) : () => {};
    r.render(scene, cam);
    return { r, scene, cam, reloads, unheld, lose: () => { ec.fire('webglcontextlost'); }, restore: () => { ec.fire('webglcontextrestored'); }, off, figure: unit.root, tpl: t };
  }

  it('premise: with nothing listening, the first render after a restore throws on a held body (the regression the steward found)', async () => {
    const s = await stage(false);
    s.lose();
    s.restore();
    expect(() => s.r.render(s.scene, s.cam)).toThrow();
  }, 60_000);

  it('with the listener the render after a restore does not throw, the held bodies are out of the draw, the rest of the scene is not, and the owner is told to reload', async () => {
    // Red if the listener is not registered (the premise above), if `dropHeldGeometryFromDraw` stops swapping the geometry, or
    // if it swaps one that was never held (the unheld box would lose its triangles).
    const s = await stage(true);
    const heldMeshes = meshesOf(s.figure);
    // A team draws one merged mesh a draw state (GH-2066, `role-merge.ts`), so the Rifle Squad is two bodies, not its old parts:
    // the premise is that there are held bodies at all, and the triangle count below says they are the whole figure.
    expect(heldMeshes.length).toBeGreaterThan(0);
    expect(heldMeshes.every((m) => isHeldGeometry(m.geometry))).toBe(true);
    s.r.info.reset();
    s.r.render(s.scene, s.cam);
    const before = s.r.info.render.triangles;
    expect(before).toBeGreaterThan(50_000);
    s.lose();
    s.restore();
    expect(s.reloads).toHaveLength(1);
    expect(heldMeshes.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    s.r.info.reset();
    expect(() => s.r.render(s.scene, s.cam)).not.toThrow();
    // Only the box is drawn now: 12 triangles.
    expect(s.r.info.render.triangles).toBe(12);
    expect(s.unheld.geometry.attributes.position).toBeDefined();
  }, 60_000);

  it('a ragdoll already on stage is emptied too and is not rebuilt: its meshes have no position attribute after a restore, and the frame does not throw (the steward\'s note)', async () => {
    // A corpse or a showcase ragdoll is a clone of the held template, driven by `buildFigures`, standing in the scene when the
    // context comes back. The reload rebuilds the TEAM; it does not rebuild bodies already dead, which vanish. Red if the walk
    // that empties the held meshes does not reach a ragdoll (here: skipping skinned bodies), and the document says so.
    const s = await stage(true);
    const ragdoll = instantiateMeshUnit(s.tpl, 'inf_squad');
    buildFigures(ragdoll, s.tpl, AT, SEED);
    attachMeshSilhouette(ragdoll.root, createMeshSilhouetteMaterial('#2F6FD9'));
    s.scene.add(ragdoll.root);
    s.r.render(s.scene, s.cam);
    const bodies = meshesOf(ragdoll.root);
    expect(bodies.length).toBeGreaterThan(0); // merged by draw state (GH-2066): two bodies, not the old parts
    expect(bodies.every((m) => isHeldGeometry(m.geometry))).toBe(true);
    s.lose();
    s.restore();
    expect(bodies.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(() => s.r.render(s.scene, s.cam)).not.toThrow();
  }, 60_000);

  it('the listener comes off: after `off` a restore neither drops the bodies nor asks for a reload, and a canvas with no listeners is tolerated', async () => {
    const s = await stage(true);
    const geometries = meshesOf(s.figure).map((m) => m.geometry);
    s.off();
    s.restore();
    expect(s.reloads).toHaveLength(0);
    expect(meshesOf(s.figure).map((m) => m.geometry)).toEqual(geometries);
    expect(() => rebuildHeldOnContextRestore({}, () => [], () => {})()).not.toThrow();
  }, 60_000);

  it('the renderer wires it where it makes its WebGL renderer, takes it off in dispose(), and files each load\'s arguments for the reload', () => {
    const src = readFileSync(new URL('../ThreeRenderer.ts', import.meta.url), 'utf8');
    const make = src.slice(src.indexOf('private makeGlRenderer()'), src.indexOf('private async initNodeBackend'));
    expect(make).toContain('rebuildHeldOnContextRestore(r.domElement, () => [this.scene], (dropped) => this.reloadHeldMeshUnits(dropped))');
    const dispose = src.slice(src.indexOf('  dispose(): void {\n    if (this.disposed) return;'));
    expect(dispose.slice(0, 500)).toContain('this.unwatchHeldRestore()');
    expect(src).toContain('this.meshUnitLoads.set(unitTypeId, { glbUrl, faction, opts });');
  });
});
