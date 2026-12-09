// GH-2177: a rigged team's vertex arrays are let go at the first upload, and everything that read them later still works.
// Real GLBs (`inf_squad`, the Rifle Squad, 6.8 MiB of vertex data; `sniper_team`, a second rig), real Rapier for the
// ragdoll, and three's real WebGLRenderer on `fake-gl.ts`, so the callback that frees the arrays is three's own.
// Each test names the line that turns it red.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attributeBytes, isReleased } from '../array-release';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { loadRapier, type Rapier } from '../physics/rapier';
import { buildFigures } from '../physics/ragdoll-rig';
import { holdMeshTemplateOnGpu } from './mesh-geometry-hold';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from './mesh-unit';
import { attachMeshSilhouette, createMeshSilhouetteMaterial, isSilhouette } from './silhouette';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));

async function template(team: string): Promise<MeshUnitTemplate> {
  return buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
}

function renderer(): THREE.WebGLRenderer {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  return new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
}

/** Draws `root` once, which is the first upload of every attribute of every mesh under it. */
function drawOnce(r: THREE.WebGLRenderer, root: THREE.Object3D): void {
  const scene = new THREE.Scene();
  scene.add(root);
  const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, 100);
  cam.position.set(0, 0.2, 3);
  cam.lookAt(0, 0.1, 0);
  r.render(scene, cam);
  scene.remove(root);
}

/** What holds the arrays of `g`: each plain attribute, each interleaved buffer once, the index. */
const attributesOf = (g: THREE.BufferGeometry): (THREE.BufferAttribute | THREE.InterleavedBuffer)[] => {
  const out = new Set<THREE.BufferAttribute | THREE.InterleavedBuffer>();
  for (const a of Object.values(g.attributes)) {
    out.add((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute));
  }
  if (g.index) out.add(g.index);
  return [...out];
};

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const SEED = { entityId: 7, deathTick: 40, away: [0.6, 0.8] as const };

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
      const f1 = buildFigures(e1, held, AT, SEED).figures;
      const f2 = buildFigures(e2, plain, AT, SEED).figures;
      expect(f1.length).toBeGreaterThan(0);
      expect(JSON.stringify(f1)).toBe(JSON.stringify(f2));
      // And it is a real fit, not two copies of the default: the squad's bodies differ from one another.
      const radii = new Set(f1[0].bodies.map((b) => JSON.stringify(b)));
      expect(radii.size).toBeGreaterThan(4);
    }
    expect(R).toBeTruthy();
  }, 60_000);

  it('and they are the capsules the point lists made: the first Rifle Squad figure, eleven bodies, to the last digit', async () => {
    // Literals, taken from `ragdoll-rig.ts` as it stood before the arrays were let go (the points-by-joint fit), on
    // `art/meshes/inf_squad.glb`. A fit that drifted a bit (a rounded point, a box taken in the wrong frame) fails here.
    const radiusHalfHeight = [
      [0.12145018905945623, 0.019763973392885593], [0.1500000000000017, 0.12737728804350043],
      [0.12877979571573117, 0.0723280609155501], [0.06962715745314695, 0.10586537261357433],
      [0.056593737986267004, 0.1414927532489658], [0.06103448674508195, 0.12899571121401837],
      [0.060664108938261706, 0.12069856133361903], [0.11681433878839192, 0.09038220979273455],
      [0.10165197740140101, 0.13416420219731445], [0.11859284602105796, 0.0948378760367646],
      [0.09980466227815588, 0.13834346277662743],
    ];
    const held = await template('inf_squad');
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, 'inf_squad').root);
    const bodies = buildFigures(instantiateMeshUnit(held, 'inf_squad'), held, AT, SEED).figures[0].bodies;
    expect(bodies.map((b) => [b.capsule.radius, b.capsule.halfHeight])).toEqual(radiusHalfHeight);
  }, 60_000);
});
