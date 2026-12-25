// GH-2177: a rigged team's vertex arrays are let go at the first upload, and everything that read them later still works.
// Real GLBs (`inf_squad`, the Rifle Squad, 6.8 MiB of vertex data; `sniper_team`, a second rig), real Rapier for the
// ragdoll, and three's real WebGLRenderer on `fake-gl.ts`, so the callback that frees the arrays is three's own.
// Each test names the line that turns it red.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attributeBytes, isReleased } from '../array-release';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { loadRapier, type Rapier } from '../physics/rapier';
import { buildFigures } from '../physics/ragdoll-rig';
import { holdMeshTemplateOnGpu, isHeldGeometry, rebuildHeldOnContextRestore } from './mesh-geometry-hold';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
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
  // GH-2817: the surrender's arms are not drawn, so not uploaded, until a clip gives their bones a size: give it here.
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && /_open(up|fore|liner)(_[LR])?$/.test(o.name)) o.scale.setScalar(1);
  });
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

/**
 * Every number in `v` on a grid of 1e-7 (a tenth of a micron, or of a microradian a second), for a literal every machine must
 * read alike. `buildFigures` goes through `acos`, `sin` and `cos`, whose last digit is the CPU's: the same bundle reads the Rifle
 * Squad's start spin up to 2.7e-14 apart on x64 and arm64 (Node 22, Linux), and a digest of the raw digits then fails on one.
 */
const GRID = 1e7;
const steady = <T>(v: T): T =>
  JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === 'number' ? Math.round(x * GRID) / GRID : x))) as T;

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
      // GH-3112: wider and shorter for the magazine, which was on his spine.
      [0.0580092, 0.2577792],
    ];
    const held = await template('inf_squad');
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, 'inf_squad').root);
    const bodies = buildFigures(instantiateMeshUnit(held, 'inf_squad'), held, AT, SEED).figures[0].bodies;
    expect(steady(bodies.map((b) => [b.capsule.radius, b.capsule.halfHeight]))).toEqual(steady(radiusHalfHeight));
  }, 60_000);
});

/** Every shipped rigged figure file: the teams at the top of `art/meshes/` and the civilians' four, as the renderer loads them. */
function shippedFigures(): { id: string; file: string; faction: 'kdf' | 'civilian'; textured: boolean }[] {
  const glbs = (dir: string): string[] => readdirSync(`${REPO}art/meshes/${dir}`, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.glb')).map((e) => e.name.slice(0, -4)).sort();
  return [
    ...glbs('').map((id) => ({ id, file: `${REPO}art/meshes/${id}.glb`, faction: 'kdf' as const, textured: TEXTURED_INFANTRY_TYPES.has(id) })),
    ...glbs('civilians').map((id) => ({ id: `civilians/${id}`, file: `${REPO}art/meshes/civilians/${id}.glb`, faction: 'civilian' as const, textured: TEXTURED_INFANTRY_TYPES.has('civilians') })),
  ];
}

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

describe('every capsule of eight shipped teams is the one the point-list fit made', () => {
  // Literals, taken from `ragdoll-rig.ts` on a template NOBODY held (its arrays still there; re-taken at GH-2960, which starts a
  // body in the clip's own pose and not the bind pose, and makes what the trunk carried (a rifle, a tube) a body of its own), on the shipped GLBs with the `AT` and `SEED` above: the figure count, the first figure's body count, a sha-256 prefix of
  // `JSON.stringify(steady(figures))` (every body of every figure: radius, half height, centre, rotation, joint wiring, velocities, on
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
  // sarim_rifles once more where GH-2961 and GH-2817 meet (25 Dec 2026): one file now has the headcloth's bone AND the shoulder balls on
  // leaf bones, so neither branch's digest is its own. The same digest in either order of the two passes.
  // sarim_rifles re-taken at GH-2817: its flat shoulder balls left the spine for leaf bones of their own, and the spine
  // capsule's centre moved about 30 mm with them (same size and turn; every other body unchanged).
  // rpg_team re-taken at GH-2817 for the same reason: each man's spine capsule centre moved about 4 mm, nothing else.
  // One at GH-3112. inf_squad: each rifle has its magazine, so its body is 10 to 11 mm wider and 24 to 26 shorter; without the scraps the
  // trunks of the first two stand 14 mm further on, the same size. The other 31 bodies are what they were.
  // mortar_team the same: each carbine's body is 11 to 12 mm wider, 24 to 29 shorter, and each trunk, whose magazine had hung at his belly,
  // 24 to 26 shorter and 42 to 43 further on. The other 31 are what they were.
  // One at GH-3164. recon_zikit: a new model, the Rifle Squad's body in three sizes where the E5 rigid figure stood.
  // One at GH-3105. mortar_team: the lining closes each man's trunk, so the fit reads a closed chest: each trunk's body is 12 to 17 mm wider,
  // 12 to 15 shorter and 22 to 28 further on, and one other body moved 12 mm. The other 33 of its 37 are what they were.
  // at_team the same where GH-3105's lining meets GH-3116's sculpt (25 Dec 2026): the fit reads a closed chest. With the lining held over the
  // ground he sits on, its first body, the gunner's trunk, is within 0.5 mm of what it was (radius 118.9 to 119.1, half height 33.9 to 33.7).
  const PINNED: Record<string, { figures: number; bodies: number; digest: string; first: unknown }> = {
    inf_squad: { figures: 3, bodies: 12, digest: '994223b51c538611', first: { centre: [31.783733077086247, 0.8278659567748858, 38.66272959289779], rot: [-0.8252303571411581, 0.38587602880400806, 0.38244483786334893, -0.15437128584842863], halfHeight: 0.01976397331915933, radius: 0.12145018860640623 } },
    sniper_team: { figures: 2, bodies: 9, digest: '18a8a733843f854d', first: { centre: [31.8125981, 0.9473693, 37.7652545], rot: [-0.2666218461713865, 0.6549143387834484, -0.6549143387834484, -0.26662184617138657], halfHeight: 0.09789393988377335, radius: 0.11046668276310467 } },
    // GH-2955 (24 Dec 2026): re-taken on the rebuilt Anti-Tank Team (the Rifle Squad's saved men, the Spike's own bones), the same
    // way: from a template nobody held. 13 bodies on the gunner (10 before).
    // Again at GH-3116 (24 Dec 2026), its deaths laid flat: the root and the carbine are keyed anew, and the spin a body of the observer's starts with moved
    // by at most 0.0022 rad/s; same bodies, same wiring, the first figure's first capsule the same.
    at_team: { figures: 2, bodies: 13, digest: '943930e89a15ae30', first: { centre: [31.8188118, 0.1054382, 37.6027954], rot: [0.7008810223534435, -0.48818071377119415, -0.40768791063745435, 0.3228559287464116], halfHeight: 0.0336546, radius: 0.1190873 } },
    mortar_team: { figures: 3, bodies: 12, digest: 'ce312dec271b2928', first: { centre: [31.2633067, 0.7844776, 37.1190399], rot: [-0.6569694651497651, 0.662491351896546, 0.24115283880458843, -0.2670985564536182], halfHeight: 0.0283106, radius: 0.1273132 } },
    rpg_team: { figures: 2, bodies: 10, digest: 'bfd8f04b8eff26ed', first: { centre: [31.546375265759934, 0.8577114711357721, 37.092528317282515], rot: [-0.2375728286477301, 0.677374890003725, -0.6508335608260493, -0.2472611687735115], halfHeight: 0.09258275038713373, radius: 0.11340531290471063 } },
    sarim_rifles: { figures: 3, bodies: 10, digest: '501da22160f9f874', first: { centre: [31.982621190858076, 0.876180017946885, 38.5547750177807], rot: [-0.14326489209916388, 0.7117793945914005, -0.6798319185818589, -0.10331421298264434], halfHeight: 0.06095832196032761, radius: 0.09702584800848685 } },
    inf_medic_squad: { figures: 2, bodies: 10, digest: 'ddda2902f97d870a', first: { centre: [31.960494704066512, 0.8816754292249439, 37.66856828033208], rot: [-0.2375728286477301, 0.677374890003725, -0.6508335608260493, -0.2472611687735115], halfHeight: 0.12348790329766915, radius: 0.09610357521012182 } },
    recon_zikit: { figures: 3, bodies: 12, digest: 'a88edee37e8cfca6', first: { centre: [31.8301646, 0.7856306, 38.7173842], rot: [-0.8291153, 0.4247446, 0.333337, -0.1450732], halfHeight: 0.0417649, radius: 0.1138589 } },
  };

  it.each(Object.keys(PINNED))('%s: held and uploaded, its figures hash to the pre-change digest', async (team) => {
    // Red if the joint boxes in `joint-shapes.ts` or the frame `ragdoll-rig.ts` reads them in drift by a tenth of a micron.
    const held = await template(team);
    holdMeshTemplateOnGpu(held);
    drawOnce(renderer(), instantiateMeshUnit(held, team).root);
    for (const m of meshesOf(held.root)) for (const a of attributesOf(m.geometry)) expect(a.array as unknown).toBeNull();
    const figures = buildFigures(instantiateMeshUnit(held, team), held, AT, SEED).figures;
    const want = PINNED[team];
    expect(figures).toHaveLength(want.figures);
    expect(figures[0].bodies).toHaveLength(want.bodies);
    expect(steady(figures[0].bodies[0].capsule)).toEqual(steady(want.first));
    expect(createHash('sha256').update(JSON.stringify(steady(figures))).digest('hex').slice(0, 16)).toBe(want.digest);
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
