/**
 * B5 -- the Mortar Team's tube is seen by the battle camera (the Opus infantry review of the Mortar + Spike uplift, round
 * 1, 20 Nov 2026: "Readability at 64 px: NOT SHOWN ... the tube is hidden behind the loader and the bearer").
 *
 * The reading: at the game's own camera (`updateDimetricCamera`, the 30-degree dimetric, at the zoom ceiling, 4x
 * supersampled as G4 reads a hand), the team built as a mission builds it and turned through 8 facings about the vertical,
 * the deployed mortar's own triangles (bone `prop`) are rasterised twice: with every other triangle of the team in front
 * of them (what the player sees), and alone (what there is to see). A facing reads the tube as SEEN when the first is at
 * least `SHARE_MIN` of the second, in `idle` (t 0) and in `fire` at 0.4 s (the crew ducked from the blast, the loader's
 * arms down).
 *
 * The review PROPOSED the bar (half the tube's own pixels in 6 of 8 facings) for the lead to confirm. The tube is the
 * mortar's triangles within `TUBE_R_M` of its bore line (not its bipod, collar or baseplate), read with the maximum bought
 * kit, as G4 reads a hand (the kit changes no reading here). These bytes read 3 of 8 in both clips (idle 0.41 0.37 0.23
 * 0.69 0.34 0.30 0.59 0.73; fire 0.39 0.20 0.38 0.70 0.41 0.17 0.59 0.73). The crew that hides it is not the bearer the
 * review's levers move: read with one man taken out, the loader hides facings 0-1 (0.77 without him) and the gunner 4-6
 * (0.75), the two whose hands are on the work; and with the whole crew out the mortar's own collar and bipod still hide a
 * quarter of the tube (0.73-0.78). So this is a RATCHET at today's 3 (`FACINGS_HELD`), the proposal kept beside it
 * (`FACINGS_PROPOSED`), until the lead rules.
 * Falsified: with `SHARE_MIN` at 0.75 (a one-line mutation) both clips read 0 of 8, red; with the tube read off a bone
 * that does not exist (`'propX'`, no triangle is the tube) it is drawn in no facing, red.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { updateDimetricCamera } from '../camera';
import { collectTriangles, visibleSubject, type SceneTriangles } from '../garage/garage-focus';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate } from './mesh-unit';

const DIR = new URL('../../../../../art/meshes/', import.meta.url);
const ZOOM_MAX = 2.5;
const SUPERSAMPLE = 4;
const VIEWPORT = 640;
const FACINGS = 8;
export const SHARE_MIN = 0.5;
/** The tube's reach off its bore line, metres: its 50 mm fins, its 43 mm lip (`mortar_team_part.py`). */
const TUBE_R_M = 0.055;
/** The maximum bought kit, the worst case for occlusion (G4's). */
const FULL_KIT = { armour: 3, sensors: 3, firepower: 3 } as const;
export const FACINGS_PROPOSED = 6;
export const FACINGS_HELD = 3;

function only(tris: SceneTriangles, keep: (i: number) => boolean): SceneTriangles {
  const idx: number[] = [];
  for (let i = 0; i < tris.count; i++) if (keep(i)) idx.push(i);
  const pos = new Float32Array(idx.length * 9);
  idx.forEach((t, k) => pos.set(tris.pos.subarray(t * 9, t * 9 + 9), k * 9));
  return {
    pos, count: idx.length, role: idx.map((t) => tris.role[t]), name: idx.map((t) => tris.name[t]),
    kit: Uint8Array.from(idx, (t) => tris.kit[t]), owner: Int16Array.from(idx, (t) => tris.owner[t]), bone: idx.map((t) => tris.bone[t]),
  };
}

/** The tube's seen share, facing by facing: [seen px, own px] at 4x. `file` lets a constructed input be read. */
export async function tubeShares(file: string, clip: 'idle' | 'fire', at: number, drop?: RegExp, kit = FULL_KIT): Promise<{ seen: number; own: number }[]> {
  const bytes = readFileSync(file);
  const gltf = await parseGlbHeadless(bytes);
  const tpl = buildMeshUnitTemplate(gltf as never, 'kdf', 'mortar_team.glb', true, kit);
  // the TUBE: the mortar's triangles within TUBE_R_M of its bore line (`rl_mortar.set` socket -> muzzle, the tube's own axis
  // since round 2), not its bipod, collar or baseplate
  const jl = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jl).toString('utf8')) as { scenes: { extras: { rl_mortar: { set: Record<string, number[]> } } }[] };
  const { socket, muzzle } = json.scenes[0].extras.rl_mortar.set;
  const root = tpl.root;
  const clipData = tpl.clips.get(clip);
  if (!clipData) throw new Error(`no ${clip} clip`);
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clipData).play();
  mixer.setTime(at);
  let prop: THREE.Bone | null = null;
  let inv: THREE.Matrix4 | null = null;
  root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!inv && sm.isSkinnedMesh) {
      const i = sm.skeleton.bones.findIndex((b) => b.name === 'prop');
      if (i >= 0) { prop = sm.skeleton.bones[i]; inv = sm.skeleton.boneInverses[i]; }
    }
  });
  if (!prop || !inv) throw new Error('no prop bone');
  const out: { seen: number; own: number }[] = [];
  for (let k = 0; k < FACINGS; k++) {
    root.rotation.y = (k * Math.PI * 2) / FACINGS;
    root.updateMatrixWorld(true);
    const all = collectTriangles(root, []);
    const tris = drop ? only(all, (i) => !drop.test(all.bone[i])) : all;
    const m = new THREE.Matrix4().multiplyMatrices((prop as THREE.Bone).matrixWorld, inv as THREE.Matrix4);
    const A = new THREE.Vector3(...socket).applyMatrix4(m), B = new THREE.Vector3(...muzzle).applyMatrix4(m);
    const scale = new THREE.Vector3().setFromMatrixScale(m).x;
    const seg = new THREE.Line3(A, B);
    const ctr = new THREE.Vector3(), q = new THREE.Vector3();
    const isTube = (i: number): boolean => {
      if (tris.bone[i] !== 'prop') return false;
      ctr.set(0, 0, 0);
      for (let j = 0; j < 3; j++) ctr.add(q.set(tris.pos[i * 9 + j * 3], tris.pos[i * 9 + j * 3 + 1], tris.pos[i * 9 + j * 3 + 2]));
      ctr.divideScalar(3);
      return seg.closestPointToPoint(ctr, true, q).distanceTo(ctr) <= TUBE_R_M * scale;
    };
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < tris.count * 3; i++) box.expandByPoint(v.set(tris.pos[i * 3], tris.pos[i * 3 + 1], tris.pos[i * 3 + 2]));
    const c = box.getCenter(new THREE.Vector3());
    const cam = updateDimetricCamera({ x: c.x, y: c.z, zoom: ZOOM_MAX * SUPERSAMPLE } as never, { width: VIEWPORT, height: VIEWPORT } as never, new THREE.OrthographicCamera());
    const mask = Uint8Array.from({ length: tris.count }, (_, i) => (isTube(i) ? 1 : 0));
    const seen = visibleSubject(tris, mask, cam, VIEWPORT, VIEWPORT).pixels;
    const alone = only(tris, isTube);
    const own = visibleSubject(alone, new Uint8Array(alone.count).fill(1), cam, VIEWPORT, VIEWPORT).pixels;
    out.push({ seen, own });
  }
  return out;
}

const fmt = (r: { seen: number; own: number }[]) => r.map((x) => (x.own ? (x.seen / x.own).toFixed(2) : '-')).join(' ');

describe('B5: the Mortar Team\'s tube is seen by the battle camera', () => {
  for (const [clip, at] of [['idle', 0], ['fire', 0.4]] as const) {
    it(`${clip} at ${at} s: the tube keeps ${SHARE_MIN} of its own pixels in ${FACINGS_HELD} of ${FACINGS} facings (proposed: ${FACINGS_PROPOSED})`, async () => {
      const r = await tubeShares(fileURLToPathSafe(new URL('mortar_team.glb', DIR)), clip, at);
      const ok = r.filter((x) => x.own > 0 && x.seen >= SHARE_MIN * x.own).length;
      expect(r.every((x) => x.own > 200), `the tube is drawn in every facing: ${r.map((x) => x.own).join(' ')}`).toBe(true);
      expect(ok, `seen shares by facing: ${fmt(r)}`).toBeGreaterThanOrEqual(FACINGS_HELD);
    }, 120_000);
  }
});

function fileURLToPathSafe(u: URL): string {
  return decodeURIComponent(u.pathname);
}
