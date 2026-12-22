// GH-1847: every measured elbow bends in its own hinge plane (`meshes/hinge-gate.ts`). Tree-wide over `art/meshes/*.glb`,
// every file that carries `extras.rl_elbow_hinge`, in every clip but `down` and `wreck`, and the bind.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { describe, expect, it } from 'vitest';
import { HINGE_TOLERANCE_DEG, readHinges, rlElbowHinge, type HingeReading } from './meshes/hinge-gate';

const MESHES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes');
const RIGID_AT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/at_team_rigid_970bc8826.glb');
const files = fs
  .readdirSync(MESHES)
  .filter((f) => f.endsWith('.glb'))
  .sort();

describe('a measured elbow bends in its own hinge plane (GH-1847)', async () => {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const docs = new Map<string, Document>();
  const readings = new Map<string, HingeReading[]>();
  for (const f of files) {
    const doc = await io.read(path.join(MESHES, f));
    if (!rlElbowHinge(doc)) continue;
    docs.set(f.replace(/\.glb$/, ''), doc);
    readings.set(f.replace(/\.glb$/, ''), readHinges(doc));
  }
  // The rigid Spike team (GH-1847), the gate's own subject: frozen when GH-2955 rebuilt the team on the Rifle Squad's
  // skinned body, which carries no `rl_elbow_hinge` (fixtures/README.txt). Read under its old name, so the rows below keep
  // their input; a shipped `at_team` that carries the table again is read by the sweep above and wins.
  if (!docs.has('at_team')) {
    const doc = await io.read(RIGID_AT);
    docs.set('at_team', doc);
    readings.set('at_team', readHinges(doc));
  }

  it('reads at_team, all four arms, and the gunner bent in his held clips (a vacuous sweep would pass everything)', () => {
    const rs = readings.get('at_team') ?? [];
    expect(new Set(rs.map((r) => r.upper))).toEqual(
      new Set(['at_fire_upperarm_L', 'at_fire_upperarm_R', 'at_spot_upperarm_L', 'at_spot_upperarm_R'])
    );
    // the Spike's two hands are on it in every held clip: both elbows bent, so both are read there
    for (const upper of ['at_fire_upperarm_L', 'at_fire_upperarm_R'])
      for (const clip of ['fire', 'idle', 'move', 'moveFire', 'kneel'])
        expect(rs.find((r) => r.upper === upper && r.clip === clip)?.read ?? 0, `${upper} ${clip}`).toBeGreaterThan(0);
    // the spotter's free left elbow flexes in his walk
    expect(rs.find((r) => r.upper === 'at_spot_upperarm_L' && r.clip === 'move')?.read ?? 0).toBeGreaterThan(0);
  });

  it(`no elbow bends more than ${HINGE_TOLERANCE_DEG} deg out of its own plane, in any clip or the bind`, () => {
    const bad = [...readings].flatMap(([team, rs]) =>
      rs.filter((r) => r.read > 0 && !(r.offDeg <= HINGE_TOLERANCE_DEG)).map((r) => `${team} ${r.upper}/${r.clip}: ${r.offDeg.toFixed(1)} deg`)
    );
    expect(bad).toEqual([]);
  });

  it("at_team's table is the mesh's own: the gunner's arm pieces are the spotter's moved rigidly, and that move carries the spotter's fronts onto the gunner's", () => {
    // An oracle that shares nothing with the importer's carry or the hold's IK: both men are cut from one source, so
    // each gunner upper arm is the spotter's piece under one rigid motion. Matched by UV (each piece keeps the bake's
    // UVs; a UV seen once in the spotter's piece is a correspondence), Kabsch gives that rotation from the vertices.
    const doc = docs.get('at_team');
    expect(doc).toBeDefined();
    const table = rlElbowHinge(doc as Document) as Record<string, [number, number, number]>;
    const prim = (doc as Document).getRoot().listMeshes().find((m) => m.getName() === 'uniform')!.listPrimitives()[0];
    const skin = (doc as Document).getRoot().listSkins()[0];
    const jointNames = skin.listJoints().map((n) => n.getName());
    const P = prim.getAttribute('POSITION')!.getArray()!;
    const UV = prim.getAttribute('TEXCOORD_0')!.getArray()!;
    const J = prim.getAttribute('JOINTS_0')!.getArray()!;
    for (const side of ['L', 'R']) {
      const piece = (who: string): Map<string, [number, number, number]> => {
        const k = jointNames.indexOf(`${who}_upperarm_${side}`);
        const seen = new Map<string, number>();
        const at = new Map<string, [number, number, number]>();
        for (let i = 0; i < J.length / 4; i++) {
          if (J[i * 4] !== k) continue;
          const key = `${UV[i * 2].toFixed(5)},${UV[i * 2 + 1].toFixed(5)}`;
          seen.set(key, (seen.get(key) ?? 0) + 1);
          at.set(key, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
        }
        for (const [key, n] of seen) if (n > 1) at.delete(key);
        return at;
      };
      const a = piece('at_spot');
      const g = piece('at_fire');
      const keys = [...a.keys()].filter((key) => g.has(key));
      expect(keys.length, `upperarm_${side} correspondences`).toBeGreaterThan(50);
      const R = kabsch(keys.map((key) => a.get(key)!), keys.map((key) => g.get(key)!));
      const pred = mat3(R, table[`at_spot_upperarm_${side}`]);
      const want = table[`at_fire_upperarm_${side}`];
      const cos = (pred[0] * want[0] + pred[1] * want[1] + pred[2] * want[2]) / Math.hypot(...pred) / Math.hypot(...want);
      expect((Math.acos(Math.min(1, cos)) * 180) / Math.PI, `upperarm_${side}`).toBeLessThan(0.5);
    }
  });
});

type M3 = [[number, number, number], [number, number, number], [number, number, number]];
const mat3 = (R: M3, v: [number, number, number]): [number, number, number] => [
  R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
  R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
  R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
];

/** The rotation taking point set `A` onto `B` (Horn's quaternion method: the top eigenvector of a 4x4, by power iteration). */
function kabsch(A: [number, number, number][], B: [number, number, number][]): M3 {
  const mean = (X: [number, number, number][]): number[] => [0, 1, 2].map((c) => X.reduce((s, p) => s + p[c], 0) / X.length);
  const ma = mean(A);
  const mb = mean(B);
  const S = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < A.length; i++)
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += (A[i][r] - ma[r]) * (B[i][c] - mb[c]);
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  // shift to make the top eigenvalue the dominant one, then iterate
  const shift = Math.abs(xx) + Math.abs(yy) + Math.abs(zz) + Math.abs(xy) + Math.abs(xz) + Math.abs(yx) + Math.abs(yz) + Math.abs(zx) + Math.abs(zy);
  let q = [1, 0.1, 0.1, 0.1];
  for (let it = 0; it < 500; it++) {
    const n = N.map((row, r) => row.reduce((s, v, c) => s + v * q[c], 0) + shift * q[r]);
    const l = Math.hypot(...n);
    q = n.map((v) => v / l);
  }
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}
