/**
 * GH-3124: a painted launch tube must not draw as a white rod.
 *
 * The camera and the sun fix one half-vector for every pixel, so a straight tube lined up with it takes the sun-glint
 * lobe (`sun-glint.ts`, the `point` tier: every infantry `gunmetal` part) along its whole length. Read on the shipped
 * file through the loader the game uses: each launcher vertex's glint mask, its posed normal in every clip, turned to
 * 180 facings, against the game's own `sunGlintLobe`. The rod is the length (metres, at bind) of one connected part of
 * the launcher that is lit at one facing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VIEW_DIRECTION } from '../camera';
import { SUN_DIRECTION } from '../lighting';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit } from './mesh-unit';
import { HDR_GAINS } from './hdr-gains';
import { ROLE_GLINT_ATTRIBUTE } from './role-merge';
import { sunGlintLobe } from './sun-glint';
import { SURRENDER_ARMS_NAME } from './surrender-arms';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const FACINGS = 180;
/** A lit part shorter than this is a glint; longer, it reads as a rod. Metres. */
const ROD = 0.3;
/** A station is lit where the lobe puts it over 1.0 scene-linear: gain x the day sun's 2.6 x lobe (the GH-3124 survey's cut). */
const LIT = 1 / (HDR_GAINS.sunGlint * 2.6);
/** Each team's launcher: the bones that carry its tube, sight and stand, and nothing else of the team. */
const TUBES: readonly { id: string; bones: readonly string[]; vertices: number }[] = [
  { id: 'atgm_cell', bones: ['prop'], vertices: 500 },
  { id: 'manpad_team', bones: ['mpd_fire_weapon'], vertices: 100 },
];

interface Reading {
  /** Longest lit part over every clip and facing, metres. */
  rod: number;
  /** Largest share of facings, in any one clip, with a part lit past `ROD`. */
  share: number;
  /** The yaw of the longest lit part, degrees. */
  yaw: number;
  /** Launcher vertices read. */
  vertices: number;
}

/** The step along a part at which it is sampled, metres. */
const STEP = 0.02;

/** A point on a triangle: where it is along its part's long axis, and which corners it blends, in what shares. */
interface Sample {
  at: number;
  corners: readonly number[];
  shares: readonly [number, number, number];
}

/** Every triangle sampled at `STEP`: the shader lights a pixel from the corners' blended normal, not from the corners. */
function samplesOf(points: readonly THREE.Vector3[], axis: THREE.Vector3, tris: readonly (readonly number[])[]): Sample[] {
  const out: Sample[] = [];
  for (const corners of tris) {
    const [a, b, c] = corners.map((k) => points[k]);
    const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / STEP));
    const s = corners.map((k) => points[k].dot(axis));
    for (let i = 0; i <= n; i++) {
      for (let j = 0; i + j <= n; j++) {
        const shares: [number, number, number] = [i / n, j / n, (n - i - j) / n];
        out.push({ at: s[0] * shares[0] + s[1] * shares[1] + s[2] * shares[2], corners, shares });
      }
    }
  }
  return out;
}

/** The longest unbroken run of lit stations (`STEP` apart), metres; one dark station does not break it. */
function longestRun(stations: ReadonlySet<number>): number {
  let best = 0;
  let from = 0;
  let last = -Infinity;
  for (const k of [...stations].sort((a, b) => a - b)) {
    if (k - last > 2) from = k;
    last = k;
    best = Math.max(best, (k - from + 1) * STEP);
  }
  return best;
}

function longAxis(points: readonly THREE.Vector3[], part: readonly number[]): THREE.Vector3 {
  const centre = part.reduce((a, i) => a.add(points[i]), new THREE.Vector3()).divideScalar(part.length);
  const axis = new THREE.Vector3(1, 0.3, 0.2).normalize();
  const d = new THREE.Vector3();
  for (let n = 0; n < 30; n++) {
    const next = new THREE.Vector3();
    for (const i of part) next.addScaledVector(d.subVectors(points[i], centre), d.dot(axis));
    if (next.lengthSq() === 0) break;
    axis.copy(next.normalize());
  }
  return axis;
}

async function readTube(id: string, bones: readonly string[]): Promise<Reading> {
  const template = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${MESHES}${id}.glb`)), 'enemy', `${id}.glb`, TEXTURED_INFANTRY_TYPES.has(id));
  const { root } = instantiateMeshUnit(template, id);
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    // the surrender's arms stay their own mesh, unmerged (GH-2817): they hold no launcher and draw only surrendering
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.name !== SURRENDER_ARMS_NAME) meshes.push(o as THREE.SkinnedMesh);
  });
  const half = new THREE.Vector3().addVectors(SUN_DIRECTION, VIEW_DIRECTION).normalize();
  const reading: Reading = { rod: 0, share: 0, yaw: 0, vertices: 0 };

  for (const mesh of meshes) {
    const g = mesh.geometry;
    const at = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    const glint = g.getAttribute(ROLE_GLINT_ATTRIBUTE);
    if (!glint) throw new Error(`${id} ${mesh.name}: no ${ROLE_GLINT_ATTRIBUTE} attribute (not a merged team)`);
    const bone = (i: number): string => {
      let b = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, b)) b = k;
      return mesh.skeleton.bones[si.getComponent(i, b)].name;
    };
    const mine = Array.from({ length: at.count }, (_, i) => i).filter((i) => bones.includes(bone(i)));
    if (mine.length === 0) continue;
    reading.vertices += mine.length;
    const bind = mine.map((i) => new THREE.Vector3().fromBufferAttribute(at, i));

    // The launcher's connected parts (tube, sight, each stand leg), welded by bind position.
    const slot = new Map(mine.map((v, k) => [v, k]));
    const up = mine.map((_, k) => k);
    const find = (k: number): number => (up[k] === k ? k : (up[k] = find(up[k])));
    const welded = new Map<string, number>();
    bind.forEach((p, k) => {
      const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
      const had = welded.get(key);
      if (had === undefined) welded.set(key, k);
      else up[find(k)] = find(had);
    });
    const index = g.index!;
    const tris: number[][] = [];
    for (let t = 0; t < index.count; t += 3) {
      const tri = [0, 1, 2].map((c) => slot.get(index.getX(t + c)));
      if (tri.some((k) => k === undefined)) continue;
      tris.push(tri as number[]);
      up[find(tri[0]!)] = find(tri[1]!);
      up[find(tri[1]!)] = find(tri[2]!);
    }
    const byRoot = new Map<number, number[]>();
    mine.forEach((_, k) => byRoot.set(find(k), [...(byRoot.get(find(k)) ?? []), k]));
    const parts = [...byRoot.values()].map((part) => {
      const own = new Set(part);
      return samplesOf(bind, longAxis(bind, part), tris.filter((t) => own.has(t[0])));
    });

    for (const clip of template.clips.values()) {
      const mixer = new THREE.AnimationMixer(root);
      mixer.clipAction(clip).play();
      const lit = new Set<number>();
      for (let s = 0; s <= 4; s++) {
        mixer.setTime((clip.duration * s) / 4);
        root.updateMatrixWorld(true);
        mesh.skeleton.update();
        const normals = mine.map((i) => {
          const p = new THREE.Vector3().fromBufferAttribute(at, i);
          const q = new THREE.Vector3().fromBufferAttribute(nrm, i).multiplyScalar(0.01).add(p);
          mesh.applyBoneTransform(i, p).applyMatrix4(mesh.matrixWorld);
          mesh.applyBoneTransform(i, q).applyMatrix4(mesh.matrixWorld);
          return q.sub(p).normalize();
        });
        // Each part's samples with their blended posed normal, once per instant; a facing turns the sun and eye instead.
        const posed = parts.map((part) =>
          part.map(({ at: station, corners, shares }) => {
            const n = new THREE.Vector3();
            corners.forEach((k, c) => n.addScaledVector(normals[k], shares[c]));
            return { station: Math.round(station / STEP), n: n.normalize(), lit: corners.some((k) => glint.getX(mine[k]) > 0.5) };
          })
        );
        const yaw = new THREE.Vector3(0, 1, 0);
        for (let f = 0; f < FACINGS; f++) {
          const h = half.clone().applyAxisAngle(yaw, (-2 * Math.PI * f) / FACINGS);
          const sun = SUN_DIRECTION.clone().applyAxisAngle(yaw, (-2 * Math.PI * f) / FACINGS);
          for (const part of posed) {
            const stations = new Set<number>();
            for (const p of part) {
              if (p.lit && !stations.has(p.station) && sunGlintLobe(p.n.dot(h), p.n.dot(sun)) >= LIT) stations.add(p.station);
            }
            const run = longestRun(stations);
            if (run > reading.rod) {
              reading.rod = run;
              reading.yaw = (360 * f) / FACINGS;
            }
            if (run >= ROD) lit.add(f);
          }
        }
      }
      reading.share = Math.max(reading.share, lit.size / FACINGS);
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
    }
  }
  return reading;
}

describe('a painted launch tube draws no white rod at any facing (GH-3124)', { timeout: 120_000 }, () => {
  for (const { id, bones, vertices } of TUBES) {
    it(`${id}: no lit part of the launcher is ${ROD} m long, at any of ${FACINGS} facings, in any clip`, async () => {
      const r = await readTube(id, bones);
      console.log(`${id}: rod ${r.rod.toFixed(2)} m, on ${(r.share * 100).toFixed(0)}% of facings (worst yaw ${r.yaw} deg), ${r.vertices} vertices`);
      expect(r.vertices, 'launcher vertices read').toBeGreaterThan(vertices);
      expect(r.rod, `longest lit part, metres (${(r.share * 100).toFixed(0)}% of facings)`).toBeLessThan(ROD);
    });
  }
});
