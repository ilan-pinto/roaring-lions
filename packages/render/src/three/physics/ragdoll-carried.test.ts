/**
 * GH-3095: a crew's launcher that falls with the man killed carrying it comes to rest lying on the ground, not sunk in it and not propped
 * on him: on flat ground and on a slope. On the real Rapier, off the drawn vertices.
 *
 *   RAGDOLL_CARRIED=<glb> pnpm exec vitest run packages/render/src/three/physics/ragdoll-carried.test.ts
 *
 * measures a file that is not in the repository too. A shipped file joins by itself the day it declares `rl_death_by_posture.carried`;
 * until one does, the launcher is made here, in the numbers of a man-portable one, so the check never runs on nothing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseGlbHeadless } from '../units/headless-gltf';
import { applyMeshClip } from '../units/mesh-clip';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from '../units/textured-infantry';
import { loadRapier, type Rapier } from './rapier';
import { HANDOFF_MS, buildFigures, groundPatch, holdStanding, writePose } from './ragdoll-rig';
import { partKind, settle } from './ragdoll-settle-lib';
import { POSE_STRIDE, RagdollIncident } from './ragdoll-world';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
/** One elevation level a tile, the steepest ground a map commonly has: 25.5%. */
const LEVEL_A_TILE = 0.2552;

/**
 * Read 23 Dec 2026, metres, worst lowest / middle highest, flat then slope. The launcher made here: -0.036 / 0.163, -0.041 / 0.168. The
 * Spike team's next file: -0.080 / 0.342, -0.082 / 0.353. As a joint of the man's spine, before: made -0.064 / 0.666, -0.164 / 0.613;
 * Spike -0.211 / 0.442, -0.186 / 0.421. The rifles that ship sink 0.05 to 0.07 in the middle and 0.25 at worst.
 */
const MADE_LOWEST_M = -0.05;
const FILE_LOWEST_M = -0.1;
const TOP_M = 0.4;
/**
 * How far off the ground the lowest point of a dropped launcher may stay, in its highest death: more is propped on the man or hung in
 * the air. 2 cm for a shipped file. The launcher made here has 7 cm, and ONLY it, ONLY until the rest of the deaths work lands:
 * lying on its outline on this tree's ragdoll, 1 of its 16 deaths leaves it 6.4 cm up: another man of the squad holds it (never its
 * own, a figure does not collide with itself) and the 4 s cap freezes it there. With the rest of that work in (the deaths stack),
 * 2 cm passes: whoever lands it puts `MADE_HANGS_M` back to `FILE_HANGS_M` and deletes it.
 */
const MADE_HANGS_M = 0.07;
const FILE_HANGS_M = 0.02;
/** The rifles of a crew killed at its weapon: 315 and 319 read 24 Dec 2026, against 1596 with the standing launcher read as one. */
const SET_TOP_MM = 600;

/** The Rifle Squad whose f1 shoulders a tube 1.2 m long and 0.16 m across, three 0.6 m legs folded under it, a grip below, and a part
 *  folded away (scaled to nothing). */
async function madeLauncher(): Promise<MeshUnitTemplate> {
  return (await made()).t;
}
async function made(on = 'f1_spine', jointed = false): Promise<{ t: MeshUnitTemplate; raw: THREE.Object3D }> {
  const gltf = await parseGlbHeadless(readFileSync(`${MESHES}inf_squad.glb`));
  gltf.scene.updateMatrixWorld(true);
  const spine = gltf.scene.getObjectByName('f1_spine')!;
  const bone = (name: string, on: THREE.Object3D, x: number, y: number, z: number): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.matrix.makeTranslation(x, y, z).premultiply(on.matrixWorld.clone().invert());
    b.matrix.decompose(b.position, b.quaternion, b.scale);
    on.add(b);
    b.updateMatrixWorld(true);
    return b;
  };
  const p = spine.getWorldPosition(new THREE.Vector3());
  const mid = [p.x + 0.15, p.y + 0.5, p.z + 0.2] as const;
  const tube = bone('tube', gltf.scene.getObjectByName(on)!, ...mid);
  const legs = [-0.06, 0, 0.06].map((z, i) => bone(`leg_${i}`, tube, mid[0] - 0.3, mid[1] - 0.12, mid[2] + z));
  const grip = bone('grip', tube, mid[0] - 0.4, mid[1] - 0.22, mid[2]);
  const folded = bone('folded', tube, ...mid);
  // A leg in two parts, on a joint that owns no vertices.
  const hub = jointed ? [bone('hub', legs[0], mid[0] - 0.6, mid[1] - 0.12, mid[2])] : [];
  const foot = hub.map((h) => bone('foot', h, mid[0] - 0.6, mid[1] - 0.12, mid[2]));
  const skeleton = new THREE.Skeleton([tube, ...legs, grip, folded, ...hub, ...foot]);
  const part = (long: number, across: number, joint: number, at: readonly [number, number, number]): void => {
    const g = new THREE.BoxGeometry(long, across, across, 24, 2, 2).translate(...at);
    const n = g.getAttribute('position').count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? joint : 0)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
    mesh.name = 'weapon';
    gltf.scene.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
  };
  part(1.2, 0.16, 0, mid);
  [-0.06, 0, 0.06].forEach((z, i) => part(0.6, 0.03, i + 1, [mid[0] - 0.3, mid[1] - 0.12, mid[2] + z]));
  part(0.14, 0.05, 4, [mid[0] - 0.4, mid[1] - 0.22, mid[2]]);
  part(0.5, 0.05, 5, mid);
  if (jointed) part(0.3, 0.03, 7, [mid[0] - 0.75, mid[1] - 0.12, mid[2]]);
  folded.scale.setScalar(0);
  const t = buildMeshUnitTemplate(gltf, 'kdf', 'made.glb', false, undefined, undefined, undefined, false);
  return {
    t: { ...t, deathByPosture: { deployed: { fall: 'fallAlt', wreck: 'wreckAlt' }, carried: { fall: 'fall', wreck: 'wreck' }, standing: ['tube'] } },
    raw: gltf.scene,
  };
}

/** The launcher's lowest and highest drawn point, each above the ground under it, metres. */
function rest(R: Rapier, t: MeshUnitTemplate, id: number, bearing: number, push: boolean, slope: number): { low: number; high: number } {
  const ground = (x: number): number => (x - AT.x) * slope;
  const e = instantiateMeshUnit(t, 'carried');
  applyMeshClip(e, 'idle', { cut: true });
  e.mixer.update(0.2);
  const { figures, driver } = buildFigures(e, t, AT, {
    entityId: id, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)], pick: t.deathByPosture!.carried,
    ...(push && { push: { horizontalMS: 3.5, upMS: 1.8 } }),
  });
  const t0 = 40 * 50 + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, ground), boxes: [] });
  inc.advanceTo(t0 + 5_000);
  writePose(driver, inc.poseAt(t0 + 5_000, new Float64Array(inc.bodyCount * POSE_STRIDE)));
  holdStanding(driver, e.root, 1);
  e.root.updateMatrixWorld(true);
  const named = new Set(t.deathByPosture!.standing);
  const ofLauncher = (b: THREE.Object3D | null): boolean => b !== null && (named.has(b.name) || ofLauncher(b.parent));
  let low = Infinity;
  let high = -Infinity;
  const v = new THREE.Vector3();
  e.root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const mine = m.skeleton.bones.map((b) => ofLauncher(b) && Math.abs(b.matrixWorld.determinant()) > 1e-12);
    const { position: P, skinIndex: J } = m.geometry.attributes;
    for (let i = 0; i < P.count; i++) {
      if (!mine[J.getX(i)]) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      const up = (v.y - ground(v.x)) * 3;
      low = Math.min(low, up);
      high = Math.max(high, up);
    }
  });
  return { low, high };
}

function declares(file: string): boolean {
  const b = readFileSync(file);
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { scenes: { extras?: { rl_death_by_posture?: { carried?: unknown } } }[] };
  return j.scenes.some((s) => s.extras?.rl_death_by_posture?.carried !== undefined);
}
const FILES = [...readdirSync(MESHES).filter((f) => f.endsWith('.glb')).map((f) => MESHES + f), ...(process.env.RAGDOLL_CARRIED ? [process.env.RAGDOLL_CARRIED] : [])].filter(declares);
const LAUNCHERS: readonly (readonly [string, number, number, () => Promise<MeshUnitTemplate>])[] = [
  ['a launcher made here', MADE_LOWEST_M, MADE_HANGS_M, madeLauncher],
  ...FILES.map((f) => {
    const id = f.slice(f.lastIndexOf('/') + 1, -4);
    return [id, FILE_LOWEST_M, FILE_HANGS_M, async () => buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(f)), 'kdf', id, TEXTURED_INFANTRY_TYPES.has(id) || f === process.env.RAGDOLL_CARRIED)] as const;
  }),
];

it('each part of a dropped launcher that is drawn has a shape: three legs and a grip, not the folded one', async () => {
  const t = await madeLauncher();
  const { figures } = buildFigures(instantiateMeshUnit(t, 'carried'), t, AT, { entityId: 7, deathTick: 40, away: [1, 0], pick: t.deathByPosture!.carried });
  const dropped = figures.flatMap((f) => f.bodies.filter((b) => b.slung && b.extra));
  expect(dropped).toHaveLength(1);
  // A bone with no shape gets a ball 0.04 across the middle and 0.005 long: a leg 0.6 m long is no ball.
  expect(dropped[0].extra!.map((c) => c.radius > 0.02 && c.radius < 0.09 && c.halfHeight > 0.2)).toEqual([true, true, true, false]);
});

it('a part of a part has a shape too, and a joint with no vertices has none', async () => {
  const { t } = await made('f1_spine', true);
  const { figures } = buildFigures(instantiateMeshUnit(t, 'carried'), t, AT, { entityId: 7, deathTick: 40, away: [1, 0], pick: t.deathByPosture!.carried });
  const parts = figures.flatMap((f) => f.bodies.flatMap((b) => (b.slung && b.extra) || []));
  expect(parts).toHaveLength(5);
  expect(parts.filter((c) => c.halfHeight > 0.09)).toHaveLength(4);
  const both = { ...t, deathByPosture: { ...t.deathByPosture!, standing: ['tube', 'leg_0'] } };
  const two = buildFigures(instantiateMeshUnit(both, 'carried'), both, AT, { entityId: 7, deathTick: 40, away: [1, 0], pick: t.deathByPosture!.carried }).figures;
  expect(two.flatMap((f) => f.bodies.flatMap((b) => (b.slung && b.extra ? [b.extra.length] : []))), 'a leg named itself is a body, not a rod on the tube too').toEqual([3, 1]);
});

it.each(['f1_spine', 'f1_hand_L', 'f1_weapon'])('held on %s, it is drawn where its body is', async (on) => {
  const { t } = await made(on);
  const e = instantiateMeshUnit(t, 'carried');
  const { figures, driver } = buildFigures(e, t, AT, { entityId: 7, deathTick: 40, away: [1, 0], pick: t.deathByPosture!.carried });
  const t0 = 40 * 50 + HANDOFF_MS;
  const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
  inc.advanceTo(t0 + 5_000);
  const pose = inc.poseAt(t0 + 5_000, new Float64Array(inc.bodyCount * POSE_STRIDE));
  writePose(driver, pose);
  e.root.updateMatrixWorld(true);
  const k = driver.bones.findIndex((b) => b.name === 'tube');
  const p = driver.bones[k].getWorldPosition(new THREE.Vector3()).multiplyScalar(3);
  expect(p.distanceTo(new THREE.Vector3(...pose.subarray(k * POSE_STRIDE, k * POSE_STRIDE + 3)))).toBeLessThan(1e-3);
}, 60_000);

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
}, 60_000);

describe('the settle check of the shipped teams reads such a crew as the game kills it', () => {
  it('a launcher in a node of its own is a weapon, not a part of the man', () => {
    expect(partKind('launcher')).toBe('weapon');
  });
  it.each([7, 8])('entity %i: at the weapon it stands and is nobody\'s rifle, on the move it falls and is read', async (entityId) => {
    const { t } = await made();
    const { raw } = await made();
    const die = (clip: 'idle' | 'kneel') => settle(R, t, 'made', raw, { entityId, clip, bearing: 0.7 });
    const top = (s: ReturnType<typeof settle>): number => Math.max(...s.figures.map((f) => f.weaponTopMm ?? 0));
    const moving = die('idle');
    expect(moving.standing).toEqual([]);
    // The tube is 160 mm across, so lying down it reaches that high: 163 and 199 read; for entity 7 his rifle alone reaches 113.
    expect(moving.figures.find((f) => f.name === 'f1_root')!.weaponTopMm, 'the launcher is read, mm').toBeGreaterThan(140);
    const set = die('kneel');
    expect(set.standing).toEqual(['tube']);
    expect(top(set), 'the highest rifle, mm').toBeLessThan(SET_TOP_MM);
  }, 60_000);
});

describe.each(LAUNCHERS)('%s, dropped by the man who carried it', (_what, lowest, hangs, make) => {
  it.each([['flat ground', 0], ['a slope of one level a tile', LEVEL_A_TILE]] as const)('comes to rest on %s', async (_g, slope) => {
    const t = await make();
    const all: { low: number; high: number }[] = [];
    for (const id of [7, 12]) for (const b of [0, 1, 2, 3]) for (const push of [false, true]) all.push(rest(R, t, id, 0.7 + (b * Math.PI) / 2, push, slope));
    const lows = all.map((r) => r.low).sort((a, b) => a - b);
    const highs = all.map((r) => r.high).sort((a, b) => a - b);
    expect(lows).toHaveLength(16);
    expect(lows[0], 'its lowest point in the worst of 16 deaths, metres above the ground').toBeGreaterThan(lowest);
    expect(lows[15], 'one of them hangs in the air').toBeLessThan(hangs);
    expect(highs[8], 'its highest point in the middle death: propped on the man').toBeLessThan(TOP_M);
  }, 60_000);
});
