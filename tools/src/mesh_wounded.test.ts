// The wounded pair (GH-707 P2): `wounded_kdf` and `wounded_sarim`, one man on his front each.
//
// They are rigged GLBs and in `RIGGED_UNIT_MESHES`, but the tree-wide gait/hold gates cannot judge
// them and are told so by name rather than by silence:
//
//   - no `move`, so `pnpm gait:meshes` has nothing to measure and no `rl_gait` is declared. The
//     renderer rate-matches only `move`/`moveFire` (`LOCOMOTION_CLIPS`); a `crawl` plays at
//     timeScale 1. So the crawl is AUTHORED at the unit's own ground speed
//     (`tools/units/wounded.py`, `CRAWL_PULL_M`) and this spec measures it back off the bytes.
//     `GAIT_CRAWL_ONLY` (gait-pass.ts) is that exemption, and it is pinned here to the role-`wounded`
//     unit JSONs, so a third wounded type with no entry in it, or an entry for a type that is not
//     wounded, goes red.
//   - no weapon, so no hold, kneel or pinned clip (`motion:meshes` has no entry for them).
//   - the ground rule (nothing under the ground) is the census in `mesh_gait.test.ts`, which reads
//     the living clips idle/fire/move: none of which a wounded man has. Held here instead, in
//     every clip he does have.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
import { RESCUE_CLIP_NAMES, RESCUE_CLIPS } from '../../packages/render/src/three/units/rescue-pose';
import {
  computeSkinMats,
  measureLowestVertex,
  measureNodePoses,
  measureRoleFootprint,
  nodeWorlds,
  readAccessor,
  readClip,
  readGlb,
  rotationDeltaDeg,
  SAMPLES,
  skinPoint,
} from './mesh_gait';
import { GAIT_CRAWL_ONLY } from './meshes/gait-pass';
import { TEXTURED_INFANTRY_TYPES } from '../../packages/render/src/three/units/textured-infantry';
import { albedoStats, rasterize } from './art-inspector/measure';
import { decodeImage } from './art-inspector/pixels';
import { armGaps, type ArmGaps } from './mesh_joints';
import type { Surface } from './art-inspector/read-glb';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const MESHES = `${REPO}art/meshes/`;
const TILE_M = 3;

interface UnitJson {
  id: string;
  role: string;
  mobility: { speed_tiles_s: number };
}

/** Every unit JSON on disk whose role is `wounded`, read from the files, not from a list. */
function woundedUnits(): UnitJson[] {
  const out: UnitJson[] = [];
  for (const dir of ['kdf', 'enemy', '']) {
    const base = `${REPO}data/units/${dir}`;
    for (const f of readdirSync(base).filter((n) => n.endsWith('.json'))) {
      const j = JSON.parse(readFileSync(`${base}/${f}`, 'utf8')) as UnitJson;
      if (j.role === 'wounded') out.push(j);
    }
  }
  return out;
}

/** A GLB's one base-colour picture, decoded. */
function baseColour(glb: ReturnType<typeof readGlb>): ReturnType<typeof decodeImage> {
  const picture = glb.json.images![0];
  const view = glb.json.bufferViews![picture.bufferView!];
  const from = view.byteOffset ?? 0;
  return decodeImage(glb.bin.subarray(from, from + view.byteLength), picture.mimeType ?? 'image/jpeg');
}

const ARM_BONE = /_(upperarm|forearm)_[LR]$/;

/**
 * The art audit's brightness number (mean linear luminance of the covered texels, its own two functions) for ONE
 * man's BODY: the triangles whose heaviest joint starts with `prefix` and is not an arm, without the weapon, the
 * sling or the upgrade kit. The arms are left out because the two men's are not the same mesh: the wounded man's are
 * GH-2817's arm parts, which sample other patches of the same picture.
 */
function manBrightness(file: string, prefix: string): number {
  const glb = readGlb(`${MESHES}${file}`);
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  const surfaces: Surface[] = [];
  let image: ReturnType<typeof decodeImage> | undefined;
  for (const node of glb.json.nodes ?? []) {
    const role = (node.name ?? '').split('.')[0];
    if (node.mesh === undefined || node.skin === undefined || role === 'weapon' || role === 'sling' || role.startsWith('kit_')) continue;
    const skin = glb.json.skins![node.skin];
    for (const prim of glb.json.meshes![node.mesh].primitives) {
      const uv = readAccessor(glb, prim.attributes.TEXCOORD_0).data;
      const joints = readAccessor(glb, prim.attributes.JOINTS_0).data;
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0).data;
      const index = readAccessor(glb, prim.indices!).data;
      const lead = (v: number): string => {
        let best = 0;
        for (let k = 1; k < 4; k++) if (weights[v * 4 + k] > weights[v * 4 + best]) best = k;
        return names[skin.joints[joints[v * 4 + best]]];
      };
      const mine: number[] = [];
      for (let i = 0; i < index.length; i += 3) if (lead(index[i]).startsWith(prefix) && !ARM_BONE.test(lead(index[i]))) mine.push(index[i], index[i + 1], index[i + 2]);
      surfaces.push({ uv: Float32Array.from(uv), idx: Uint32Array.from(mine), nrm: new Float32Array((uv.length / 2) * 3) } as unknown as Surface);
      image ??= baseColour(glb);
    }
  }
  return albedoStats(rasterize(image!, surfaces))!.meanLuma;
}

const WOUNDED = woundedUnits();
const CLIPS = [RESCUE_CLIPS.woundedIdle, RESCUE_CLIPS.woundedIdleFallback, RESCUE_CLIPS.woundedMove, 'wreck'];

describe('the wounded pair: which types, and the exemption that names them', () => {
  it('is exactly the role-wounded unit JSONs, one rigged GLB each, and the gait exemption is the same set', () => {
    expect(WOUNDED.map((u) => u.id).sort()).toEqual(['wounded_kdf', 'wounded_sarim']);
    expect(Object.keys(GAIT_CRAWL_ONLY).sort()).toEqual(WOUNDED.map((u) => u.id).sort());
    for (const u of WOUNDED) expect(RIGGED_UNIT_MESHES[u.id]?.files, `${u.id}: catalogue`).toEqual([`${u.id}.glb`]);
  });
});

describe('wounded_sarim: a named exception to the art audit\'s brightness band', () => {
  // The band is 0.069 to 0.176 mean linear luminance. He is over it because he is the living `sar0` man without the
  // dark rifle, and that man's body reads 0.214 by the same method (the living team reads 0.145 with its rifles). The
  // factory manager's ruling, GH-2998: he matches the man beside him.
  it('has a body exactly as bright as the living man he is made from', () => {
    const wounded = manBrightness('wounded_sarim.glb', 'w0_');
    const living = manBrightness('sarim_rifles.glb', 'sar0_');
    expect(Math.abs(wounded - living), `wounded ${wounded.toFixed(3)}, living ${living.toFixed(3)}`).toBeLessThan(0.005);
    // Demotion: when the living man comes inside the band, delete this exception.
    expect(living, 'the living man is over the band, which is the only reason for the exception').toBeGreaterThan(0.176);
  });
});

/**
 * The most an arm piece, or a mitten from its sleeve, may sit off him, metres. Calibration: the sound living Rifle
 * Squad man's pieces read 0; the kit-built flat wounded man GH-2998 replaced, long accepted, read 1.0 cm (pieces)
 * and 0.5 cm (mittens).
 */
const PIECE_OFF = 0.015;
const MITTEN_OFF = 0.008;
describe('the wounded: no piece of an arm comes off, in any clip', () => {
  it('reads a sound man as whole: the living Rifle Squad man, in his own clips', () => {
    const path = `${MESHES}inf_squad.glb`;
    const clips = (readGlb(path).json.animations ?? []).map((a) => a.name!);
    expect(clips.length).toBeGreaterThan(5);
    expect(armGaps(path, 'f1_', clips).piece).toBeLessThan(PIECE_OFF);
  });

  for (const u of WOUNDED) {
    let measured: ArmGaps | undefined;
    const gaps = (): ArmGaps => (measured ??= armGaps(`${MESHES}${u.id}.glb`, 'w0_', CLIPS));
    const check = (name: 'piece' | 'hand', says: string, cap: number): void => {
      it(`${u.id}: ${says}`, () => {
        const off = gaps()[name];
        expect(off, 'no mitten found to measure').not.toBeNull();
        expect(off!, `${name} off by, metres (piece: ${gaps().what})`).toBeLessThan(cap);
      });
    };
    check('piece', 'no piece of an arm floats off the rest of him', PIECE_OFF);
    check('hand', 'each mitten meets its own sleeve', MITTEN_OFF);
  }
});

for (const u of WOUNDED) {
  const path = `${MESHES}${u.id}.glb`;
  const glb = readGlb(path);
  const scene = glb.json.scenes?.[glb.json.scene ?? 0];
  const clipNames = (glb.json.animations ?? []).map((a) => a.name ?? '');

  describe(`${u.id}: the contract`, () => {
    it('carries exactly down, idleWounded, crawl, wreck -- every name one the renderer asks for', () => {
      expect([...clipNames].sort()).toEqual([...CLIPS].sort());
      for (const c of clipNames) expect([...RESCUE_CLIP_NAMES, 'wreck'] as string[]).toContain(c);
    });
    it('is one figure with his own bake, no gait declared and no weapon', () => {
      expect(scene?.extras?.rl_figures).toEqual([{ prefix: 'w0', squad: false }]);
      expect(scene?.extras?.rl_gait, 'a crawl is not rate-matched: nothing to declare').toBeUndefined();
      // GH-2998: textured like the living men beside him. One material, its base colour, and the type named as
      // textured, or the renderer throws on the file.
      expect(glb.json.materials ?? [], 'one material, the bake').toHaveLength(1);
      const material = glb.json.materials?.[0] as { pbrMetallicRoughness?: { baseColorTexture?: unknown } } | undefined;
      expect(material?.pbrMetallicRoughness?.baseColorTexture, 'the bake').toBeDefined();
      expect(TEXTURED_INFANTRY_TYPES.has(u.id), `${u.id} is named textured`).toBe(true);
      const roles = (glb.json.meshes ?? []).map((m) => m.name);
      expect(roles).not.toContain('weapon');
      expect(roles).not.toContain('launcher');
    });
    it('is one man and nothing else: no vertex lies away from him', () => {
      // glTF axes: x along the body, z across it. A team file holds several figures, and a stray piece of
      // another one shrinks the portrait and lies on the ground beside him.
      const spans = (glb.json.meshes ?? []).flatMap((m) =>
        m.primitives.map((p) => glb.json.accessors?.[p.attributes.POSITION] as unknown as { min: number[]; max: number[] })
      );
      const span = (axis: number) => Math.max(...spans.map((a) => a.max[axis])) - Math.min(...spans.map((a) => a.min[axis]));
      expect(span(0), 'along the body, m').toBeLessThan(2.3);
      expect(span(2), 'across the body, m').toBeLessThan(1.2);
    });
  });

  describe(`${u.id}: a living man is not drawn as the corpse`, () => {
    // `living_not_wreck.test.ts` cannot judge him (no idle/move to resolve to), so this is its
    // twin: every pose a living wounded man opens and closes on differs from `wreck`'s by more
    // than 5 degrees at some joint, or by more than 5 cm.
    const corpse = measureNodePoses(path, 'wreck', 'start');
    for (const clip of ['down', 'idleWounded', 'crawl']) {
      for (const at of ['start', 'end'] as const) {
        it(`${clip} (${at}) is not the wreck`, () => {
          const pose = measureNodePoses(path, clip, at);
          let rot = 0;
          let move = 0;
          pose.forEach((p, i) => {
            rot = Math.max(rot, rotationDeltaDeg(p.rotation, corpse[i].rotation));
            move = Math.max(move, Math.hypot(...(p.translation.map((v, k) => v - corpse[i].translation[k]) as [number, number, number])));
          });
          expect(rot > 5 || move > 0.05, `${clip} ${at}: max joint rotation ${rot.toFixed(1)} deg, translation ${(move * 100).toFixed(1)} cm`).toBe(true);
        });
      }
    }
  });

  describe(`${u.id}: an arm and the body share no skin`, () => {
    // The arms are separate parts, each rigid on its own bone. A chest vertex left with a share of an arm bone is
    // dragged out after the new arm: a brown spike under the right arm (GH-2998).
    it('every vertex is either wholly on the arm bones or not on them at all', () => {
      const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
      let shared = 0;
      for (const node of glb.json.nodes ?? []) {
        if (node.mesh === undefined || node.skin === undefined) continue;
        const skin = glb.json.skins![node.skin];
        for (const prim of glb.json.meshes![node.mesh].primitives) {
          const joints = readAccessor(glb, prim.attributes.JOINTS_0).data;
          const weights = readAccessor(glb, prim.attributes.WEIGHTS_0).data;
          for (let v = 0; v < joints.length / 4; v++) {
            let arm = 0;
            let all = 0;
            for (let k = 0; k < 4; k++) {
              all += weights[v * 4 + k];
              if (ARM_BONE.test(names[skin.joints[joints[v * 4 + k]]])) arm += weights[v * 4 + k];
            }
            if (arm / all > 0.02 && arm / all < 0.98) shared++;
          }
        }
      }
      expect(shared, 'vertices shared between an arm and the body').toBe(0);
    });
  });

  describe(`${u.id}: no skin is stretched into a spike`, () => {
    // His figure is skinned smoothly from chest to upper arm (GH-746), and with an arm thrown forward that skin
    // drew out into a 48 cm sliver from his ribs to his elbow (GH-2998).
    it('no triangle edge grows by more than 10 cm over its bind length, in any clip', () => {
      let edges = 0;
      let worst = { grown: 0, clip: '' };
      for (const clip of CLIPS) {
        const { tracks, start, end } = readClip(glb, clip);
        for (let k = 0; k <= 8; k++) {
          const worlds = nodeWorlds(glb, tracks, start + ((end - start) * k) / 8);
          for (const node of glb.json.nodes ?? []) {
            if (node.mesh === undefined || node.skin === undefined) continue;
            const skin = glb.json.skins![node.skin];
            const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
            const mats = computeSkinMats(skin, worlds, ibm);
            for (const prim of glb.json.meshes![node.mesh].primitives) {
              const pos = readAccessor(glb, prim.attributes.POSITION);
              const joints = readAccessor(glb, prim.attributes.JOINTS_0);
              const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
              const index = readAccessor(glb, prim.indices!).data;
              const posed = Array.from({ length: pos.count }, (_, v) => skinPoint(pos, joints, weights, v, mats));
              const bind = (v: number): number[] => [0, 1, 2].map((c) => pos.data[v * 3 + c]);
              const length = (p: readonly number[], q: readonly number[]): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
              for (let i = 0; i < index.length; i += 3) {
                for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
                  const va = index[i + a];
                  const vb = index[i + b];
                  const grown = length(posed[va], posed[vb]) - length(bind(va), bind(vb));
                  edges++;
                  if (grown > worst.grown) worst = { grown, clip };
                }
              }
            }
          }
        }
      }
      expect(edges, 'edges measured').toBeGreaterThan(10_000);
      expect(worst.grown, `longest stretch, in ${worst.clip}, metres`).toBeLessThan(0.1);
    });
  });

  describe(`${u.id}: nothing under the ground, in every clip he has`, () => {
    for (const clip of CLIPS) {
      it(`${clip}: lowest vertex at or above the ground, and never floating`, () => {
        const read = measureLowestVertex(path, clip);
        expect(read.map((f) => f.root)).toEqual(['w0_root']);
        for (const f of read) {
          expect(f.instants, `${clip}: instants sampled`).toBeGreaterThan(1);
          expect(f.lowestM, `${clip}: lowest vertex (${f.joint} at ${f.atS.toFixed(3)} s)`).toBeGreaterThanOrEqual(0);
          expect(f.floatM, `${clip}: lowest vertex at its highest instant`).toBeLessThanOrEqual(0.015);
        }
      });
    }
  });

  describe(`${u.id}: a dead man lies on the ground`, () => {
    // Seating lifts the whole man until his lowest vertex clears the ground, so one raised head or one scrap of
    // collar leaves the rest of him floating (GH-2998 review: the Sarim head 14 cm up, the Rifle Squad man's hands
    // 5 cm up).
    const lowest = (mine: (mesh: string, joint: string) => boolean): number => {
      const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
      const { tracks, start } = readClip(glb, 'wreck');
      const worlds = nodeWorlds(glb, tracks, start);
      let low = Infinity;
      for (const node of glb.json.nodes ?? []) {
        if (node.mesh === undefined || node.skin === undefined) continue;
        const skin = glb.json.skins![node.skin];
        const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
        const mats = computeSkinMats(skin, worlds, ibm);
        for (const prim of glb.json.meshes![node.mesh].primitives) {
          const pos = readAccessor(glb, prim.attributes.POSITION);
          const joints = readAccessor(glb, prim.attributes.JOINTS_0);
          const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
          for (let v = 0; v < pos.count; v++) {
            let best = 0;
            for (let k = 1; k < 4; k++) if (weights.data[v * 4 + k] > weights.data[v * 4 + best]) best = k;
            if (!mine((node.name ?? '').split('.')[0], names[skin.joints[joints.data[v * 4 + best]]])) continue;
            low = Math.min(low, skinPoint(pos, joints, weights, v, mats)[1]);
          }
        }
      }
      return low;
    };
    it('his head rests on it', () => {
      expect(lowest((_mesh, joint) => joint.endsWith('_head')), 'lowest head vertex in wreck, metres').toBeLessThan(0.03);
    });
    it('and his hands', () => {
      expect(lowest((mesh) => mesh === 'skin_shadow'), 'lowest hand vertex in wreck, metres').toBeLessThan(0.03);
    });
  });

  describe(`${u.id}: the crawl covers the ground at the speed the unit declares`, () => {
    it('a planted hand slides back along the body at speed_tiles_s x 3 m', () => {
      const want = u.mobility.speed_tiles_s * TILE_M;
      // The hands are the `skin_shadow` vertices that travel most (the neck barely moves).
      const fp = measureRoleFootprint(path, 'skin_shadow', 'crawl');
      const dt = fp.clipSeconds / SAMPLES;
      const fwd = fp.bestVertexTrace.forwardM;
      // Contact is the half of the cycle the hand moves BACK along the body: the mean of those
      // steps is the speed the ground goes by under it.
      const back: number[] = [];
      for (let i = 0; i < fwd.length; i++) {
        const d = fwd[(i + 1) % fwd.length] - fwd[i];
        if (d < 0) back.push(-d / dt);
      }
      expect(back.length, 'steps of backward travel').toBeGreaterThan(SAMPLES / 4);
      const got = back.reduce((a, b) => a + b, 0) / back.length;
      expect(want).toBeCloseTo(0.36, 6);
      expect(got, `contact slide ${got.toFixed(3)} m/s against ${want.toFixed(3)} m/s declared`).toBeGreaterThan(want * 0.92);
      expect(got).toBeLessThan(want * 1.08);
    });
  });
}
