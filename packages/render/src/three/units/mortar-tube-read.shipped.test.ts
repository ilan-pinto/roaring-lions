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
 * The review PROPOSED the bar (half the tube's own pixels in 6 of 8 facings) for the lead to confirm. These bytes read 4 of
 * 8 in both clips (idle 0.72 0.50 0.35 0.83 0.37 0.46 0.84 0.96; fire 0.69 0.45 0.44 0.77 0.39 0.37 0.83 0.95), and the
 * crew that hides it is not the bearer the review's levers move: read with one man taken out, the loader hides facings 1
 * and 2 and the gunner 4 and 5 (each reads 0.95-1.00 without him), the two whose hands are on the work. So this is a
 * RATCHET at today's 4 (`FACINGS_HELD`), the proposal kept beside it (`FACINGS_PROPOSED`), until the lead rules.
 * Falsified: with `SHARE_MIN` at 0.75 (a one-line mutation) idle reads 3 of 8 and fire 3, red; with the tube read off
 * a bone that does not exist (`'propX'`, no triangle is the tube) it is drawn in no facing, red.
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
export const FACINGS_PROPOSED = 6;
export const FACINGS_HELD = 4;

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
export async function tubeShares(file: string, clip: 'idle' | 'fire', at: number, drop?: RegExp): Promise<{ seen: number; own: number }[]> {
  const gltf = await parseGlbHeadless(readFileSync(file));
  const tpl = buildMeshUnitTemplate(gltf as never, 'kdf', 'mortar_team.glb', true, { armour: 0, sensors: 0, firepower: 0 });
  const root = tpl.root;
  const clipData = tpl.clips.get(clip);
  if (!clipData) throw new Error(`no ${clip} clip`);
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clipData).play();
  mixer.setTime(at);
  const out: { seen: number; own: number }[] = [];
  for (let k = 0; k < FACINGS; k++) {
    root.rotation.y = (k * Math.PI * 2) / FACINGS;
    root.updateMatrixWorld(true);
    const all = collectTriangles(root, []);
    const tris = drop ? only(all, (i) => !drop.test(all.bone[i])) : all;
    const isTube = (i: number) => tris.bone[i] === 'prop';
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
