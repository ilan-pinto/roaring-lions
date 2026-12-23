/**
 * The dropped rifle, on the shipped bytes (GH-2961). `mesh_gait.test.ts` ("how the dead rest", GH-3014) already holds the
 * rifle's height, the body's float and what sinks; these are the questions it does not ask: does the rifle leave his hand and
 * then lie still, does it cross anybody on the way, and does it stay beside the man it belonged to?
 *
 * When he lets go is MEASURED here, from the rifle moving in his hand, never read from the pass's own marker.
 */
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { REST_IO } from './meshes/death-rest-pass';
import { apply, invert, compose, len, sub, type V3 } from './meshes/motion/math';
import { handVerts, openFromAbove } from './meshes/motion/death-rest';
import { crossings, PosedMesh } from './meshes/motion/posed-mesh';
import { clipRange, denseTimes, Rig, tracksOf } from './meshes/motion/rig';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** Literals, never the pass's table: the men, the bone of the hand on the trigger, each fall and its corpse, and how many of
 *  them let go in the air (the others with an end of the rifle at the ground, within a 48th of a second). */
const DEAD = [
  { file: 'inf_squad.glb', men: ['f0', 'f1', 'f2'], hand: 'hand_L', support: 'hand_R', room: 0.13, falls: [['fall', 'wreck', 0]] },
  { file: 'sarim_rifles.glb', men: ['sar0', 'sar1', 'sar2'], hand: 'forearm_R', support: 'forearm_L', room: 0.08, falls: [['fall', 'wreck', 3], ['fallAlt', 'wreckAlt', 3]] },
] as const;

/** The camera looks down at 30 degrees from one of four corners. In its picture a dropped rifle keeps `room` (`DEAD`) from every
 *  hand of another man, and no such hand lies ahead of the muzzle, within the rifle's own length and this far to either side
 *  (degrees): either way it read as a bar held out to the next man. */
const POINTS_AT_DEG = 40;
const CORNERS_DEG = [45, 135, 225, 315];

/** The ragdoll takes its start from the clip at 0.20 s: nothing may be let go before this. */
const EARLIEST_LET_GO_S = 0.3;
/** Out of his hands for this long, the rifle crosses nobody. */
const CLEAR_AFTER_S = 0.21;
/** From the firing hand to the nearest point of the rifle, the corpse at rest: well inside an arm's length. */
const HAND_GAP_MAX_M = 0.3;
/** Loose and in the air, the rifle is a falling body: its height bends by gravity and nothing else, its speed along the
 *  ground does not change (m/s^2; the reader's own second difference at 48 Hz is good to about 1). */
const GRAVITY = 9.81;
const GRAVITY_OFF_MAX = 1.5;
const DRIFT_MAX = 1.5;
/** A hand going slack changes the rifle's speed by at most this (m/s). A clip that threw it read 4.4 to 4.6. */
const JOLT_MAX_MS = 2.5;
/** Of the lying rifle seen from above, how much may be the inside of an open sculpt. */
const OPEN_MAX = 0.3;
/** Between the last frame of the fall and the corpse. */
const SAME_M = 0.0001;

/** The rifle without the scraps of cloth a sculpt left on it: what lies within 6 cm of its long line (the line its own
 *  vertices spread along most, by power iteration). */
function steel(points: readonly V3[]): V3[] {
  const c = [0, 1, 2].map((k) => points.reduce((a, p) => a + p[k], 0) / points.length) as V3;
  let d: V3 = [1, 0.1, 0.7];
  for (let i = 0; i < 100; i++) {
    const n: V3 = [0, 0, 0];
    for (const p of points) {
      const q = sub(p, c);
      const along = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
      for (let k = 0; k < 3; k++) n[k] += along * q[k];
    }
    const l = len(n);
    d = [n[0] / l, n[1] / l, n[2] / l];
  }
  return points.filter((p) => { const q = sub(p, c); const u = q[0] * d[0] + q[1] * d[1] + q[2] * d[2]; return len(sub(q, [d[0] * u, d[1] * u, d[2] * u])) < 0.06; });
}

const mergedTris = (mesh: PosedMesh, keep: (p: PosedMesh['pieces'][number]) => boolean): Uint32Array => Uint32Array.from(mesh.pieces.filter(keep).flatMap((p) => Array.from(p.tris)));

for (const team of DEAD) {
  describe(`${team.file}: a dead man's rifle (GH-2961)`, () => {
    let doc: Document;
    let rig: Rig;
    let mesh: PosedMesh;
    beforeAll(async () => {
      doc = await REST_IO().read(`${MESHES}${team.file}`);
      rig = new Rig(doc);
      mesh = new PosedMesh(rig, team.men);
    });
    const tracks = (clip: string): ReturnType<typeof tracksOf> => tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === clip)!);

    /** The key before the rifle has moved 50 mm in his hand. */
    const inHand = (tr: ReturnType<typeof tracksOf>, man: string, t: number): V3[] => {
      const w = rig.worlds(rig.sample(tr, t));
      const rel = compose(invert(w(`${man}_${team.hand}`)), w(`${man}_weapon`));
      return [apply(rel, [0, 0, 0]), apply(rel, [0.3, 0, 0]), apply(rel, [0, 0.3, 0])];
    };
    const letGo = (clip: string, man: string): number => {
      const tr = tracks(clip);
      const at = (t: number): V3[] => inHand(tr, man, t);
      const times = denseTimes(tr, 48);
      const held = at(times[0]);
      const i = times.findIndex((t) => at(t).some((p, k) => len(sub(p, held[k])) > 0.05));
      return i < 0 ? Infinity : times[Math.max(0, i - 1)];
    };

    for (const [fall, corpse, air] of team.falls) {
      it(`${fall}: he lets go, after the ragdoll's start and before the end`, () => {
        const declared = (doc.getRoot().listScenes()[0].getExtras().rl_rest as { letGoS: Record<string, number> }).letGoS;
        for (const man of team.men) {
          const t = letGo(fall, man);
          expect.soft(t, `${man}: never lets go`).toBeLessThan(clipRange(tracks(fall))[1] - 0.5);
          expect.soft(t, `${man}: lets go at ${t.toFixed(2)} s`).toBeGreaterThan(EARLIEST_LET_GO_S);
          // `mesh_hold_station.test.ts` stops asking for his fist on the grip at the moment the FILE names, so the file must
          // name the moment the clip shows (the 50 mm of `letGo` take a loose rifle up to two 48ths of a second).
          const named = declared[`${fall}/${man}`];
          expect.soft(t - named, `${man}: lets go at ${t.toFixed(3)} s, the file says ${named}`).toBeGreaterThan(-1 / 48);
          expect.soft(t - named, `${man}: lets go at ${t.toFixed(3)} s, the file says ${named}`).toBeLessThan(3 / 48);
        }
      });

      it(`${fall}: once out of his hands the rifle crosses nobody`, () => {
        const tr = tracks(fall);
        const men = mergedTris(mesh, (p) => !p.weapon);
        const loose = team.men.map((man) => ({ man, from: letGo(fall, man) + CLEAR_AFTER_S, tris: mergedTris(mesh, (p) => p.weapon && p.man === man) }));
        let read = 0;
        for (const t of denseTimes(tr, 48)) {
          if (!loose.some((l) => t >= l.from)) continue;
          const pos = mesh.positions(rig.sample(tr, t));
          for (const l of loose) {
            if (t < l.from) continue;
            read++;
            expect.soft(crossings(pos, l.tris, pos, men), `${l.man}'s rifle at ${t.toFixed(3)} s: triangles through a man`).toBe(0);
          }
        }
        expect(read, 'instants read').toBeGreaterThan(team.men.length * 20);
      }, 120_000);

      it(`${fall}: the rifle leaves a slack hand and falls freely`, () => {
        const tr = tracks(fall);
        let inAir = 0;
        for (const man of team.men) {
          const gun = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.weapon && p.mesh === 'weapon').flatMap((p) => Array.from(p.verts))));
          // What touches the ground first may be a part of his kit on the rifle.
          const carried = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.weapon).flatMap((p) => Array.from(p.verts))));
          const from = letGo(fall, man);
          const at = Array.from({ length: 60 }, (_, i) => from + (i - 4) / 48).filter((t) => t <= clipRange(tr)[1]).map((t) => {
            const pos = mesh.positions(rig.sample(tr, t));
            const c: V3 = [0, 1, 2].map((k) => gun.reduce((a, v) => a + pos[v * 3 + k], 0) / gun.length) as V3;
            return { t, c, low: Math.min(...carried.map((v) => pos[v * 3 + 1])) };
          });
          const v = at.slice(1).map((x, i) => sub(x.c, at[i].c).map((d) => d * 48) as V3);
          // The very instant, to a 96th of a second: back from there to the last step in which the rifle sat still in his hand.
          const step = 1 / 96;
          const slipped = (t: number): boolean => { const a = inHand(tr, man, t); return inHand(tr, man, t - step).some((p, k) => len(sub(p, a[k])) > 0.004); };
          let go = Math.round((from + 1 / 48) / step) * step;
          while (go > EARLIEST_LET_GO_S && slipped(go)) go -= step;
          const mean = (t: number): V3 => { const pos = mesh.positions(rig.sample(tr, t)); return [0, 1, 2].map((k) => gun.reduce((a, g) => a + pos[g * 3 + k], 0) / gun.length) as V3; };
          const speed = (a: number, b: number): V3 => sub(mean(b), mean(a)).map((d) => d / (b - a)) as V3;
          // Its speed in the last 24th of a second in his hand against the first 48th out of it.
          const jolt = len(sub(speed(go, go + 2 * step), speed(go - 4 * step, go)));
          // A rifle whose end meets the ground in that 48th is stopped by the ground, not by thin air: gravity's own blow.
          const after = mesh.positions(rig.sample(tr, go + 2 * step));
          if (Math.min(...carried.map((g) => after[g * 3 + 1])) > 0.004) {
            inAir++;
            expect.soft(jolt, `${man}: the jolt as he lets go, m/s`).toBeLessThan(JOLT_MAX_MS);
          }
          const landed = at.findIndex((x, i) => i > 5 && x.low < 0.004);
          expect(landed, `${man}: the rifle never reaches the ground`).toBeGreaterThan(0);
          // Free flight only: two keys after he lets go, to a key before anything touches.
          for (let i = 7; i < landed - 1; i++) {
            const a = sub(v[i], v[i - 1]).map((d) => d * 48);
            expect.soft(Math.abs(a[1] + GRAVITY), `${man} at ${at[i].t.toFixed(2)} s: off gravity, m/s^2`).toBeLessThan(GRAVITY_OFF_MAX);
            expect.soft(Math.hypot(a[0], a[2]), `${man} at ${at[i].t.toFixed(2)} s: pushed along with nothing touching it, m/s^2`).toBeLessThan(DRIFT_MAX);
          }
        }
        expect(inAir, 'men whose rifle leaves the hand in the air').toBe(air);
      });

      it(`${corpse}: the rifle lies beside his firing hand, and the fall ends exactly there`, () => {
        const end = mesh.positions(rig.sample(tracks(fall), clipRange(tracks(fall))[1]));
        const rest = mesh.positions(rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]));
        let worst = 0;
        for (let i = 0; i < end.length; i++) worst = Math.max(worst, Math.abs(end[i] - rest[i]));
        expect.soft(worst, `${fall}'s last frame against ${corpse}, m`).toBeLessThan(SAME_M);
        const at = (v: number): V3 => [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]];
        for (const man of team.men) {
          const weapon = mesh.pieces.filter((p) => p.man === man && p.weapon && p.mesh === 'weapon');
          const gun = steel(Array.from(new Set(weapon.flatMap((p) => Array.from(p.verts)))).map(at));
          expect(handVerts(rig, mesh, man, team.support).length, `${man}: support hand vertices`).toBeGreaterThan(20);
          expect(gun.length, `${man}: rifle vertices`).toBeGreaterThan(100);
          const to = (other: string, hand: string): number => {
            let gap = Infinity;
            for (const h of handVerts(rig, mesh, other, hand).map(at)) for (const g of gun) gap = Math.min(gap, len(sub(h, g)));
            return gap;
          };
          const gap = to(man, team.hand);
          // Either hand of another man: on the first build a rifle lay at the next man's support hand.
          for (const other of team.men) {
            if (other === man) continue;
            for (const hand of [team.hand, team.support]) expect.soft(to(other, hand), `${man}'s rifle lies nearer ${other}'s ${hand} (his own: ${gap.toFixed(3)} m)`).toBeGreaterThan(gap);
          }
          // The rifle's line on the ground, and its two ends: the muzzle is the end he holds out from his grip when he fires.
          const firing = mesh.positions(rig.sample(tracks('fire'), 0));
          const from = (v: number): V3 => [firing[v * 3], firing[v * 3 + 1], firing[v * 3 + 2]];
          const grip = handVerts(rig, mesh, man, team.hand).map(from).reduce((a, h, _, l) => [a[0] + h[0] / l.length, a[1] + h[1] / l.length, a[2] + h[2] / l.length] as V3, [0, 0, 0] as V3);
          const tip = at(Array.from(new Set(weapon.flatMap((p) => Array.from(p.verts)))).reduce((a, v) => (len(sub(from(v), grip)) > len(sub(from(a), grip)) ? v : a)));
          const mid = gun.reduce((a, g) => [a[0] + g[0] / gun.length, a[1] + g[1] / gun.length, a[2] + g[2] / gun.length] as V3, [0, 0, 0] as V3);
          const [xx, xz, zz] = gun.reduce(([a, b, c], g) => { const x = g[0] - mid[0], z = g[2] - mid[2]; return [a + x * x, b + x * z, c + z * z]; }, [0, 0, 0]);
          const heading = Math.atan2(2 * xz, xx - zz) / 2;
          const along = gun.map((g) => (g[0] - mid[0]) * Math.cos(heading) + (g[2] - mid[2]) * Math.sin(heading));
          const [lo, hi] = [Math.min(...along), Math.max(...along)];
          const [muzzleAt, points] = (tip[0] - mid[0]) * Math.cos(heading) + (tip[2] - mid[2]) * Math.sin(heading) > 0 ? [hi, heading] : [lo, heading + Math.PI];
          const muzzle = [mid[0] + muzzleAt * Math.cos(heading), mid[2] + muzzleAt * Math.sin(heading)];
          expect(hi - lo, `${man}: his rifle's length, m`).toBeGreaterThan(0.7);
          for (const other of team.men) {
            if (other === man) continue;
            for (const side of [team.hand, team.support]) {
              const hand = handVerts(rig, mesh, other, side).map(at);
              for (const deg of CORNERS_DEG) {
                const c = (deg * Math.PI) / 180;
                const seen = (p: V3): readonly [number, number] => [p[2] * Math.cos(c) - p[0] * Math.sin(c), p[1] * Math.cos(Math.PI / 6) - (p[0] * Math.cos(c) + p[2] * Math.sin(c)) * Math.sin(Math.PI / 6)];
                const flat = hand.map(seen);
                const room = Math.min(...gun.map(seen).map(([x, y]) => Math.min(...flat.map((h) => Math.hypot(h[0] - x, h[1] - y)))));
                expect.soft(room, `${man}'s rifle to ${other}'s ${side} in the picture from ${deg} degrees, m`).toBeGreaterThan(team.room);
              }
              const off = Math.min(...hand.filter((h) => Math.hypot(h[0] - muzzle[0], h[2] - muzzle[1]) < hi - lo).map((h) => {
                const turn = Math.atan2(h[2] - muzzle[1], h[0] - muzzle[0]) - points;
                return (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180) / Math.PI;
              }));
              expect.soft(off, `${man}'s rifle points at ${other}'s ${side}, degrees off`).toBeGreaterThan(POINTS_AT_DEG);
            }
          }
          expect.soft(openFromAbove(weapon.flatMap((p) => Array.from(p.tris, at))), `${man}: his rifle lies open side up`).toBeLessThan(OPEN_MAX);
          expect.soft(gap, `${man}: his hand to the rifle, m`).toBeLessThan(HAND_GAP_MAX_M);
          // And not still in it: a rifle that never left his hand reads 0 here.
          expect.soft(gap, `${man}: the rifle is still in his hand`).toBeGreaterThan(0.02);
        }
      }, 120_000);
    }
  });
}

describe('crossings, on triangles written by hand', () => {
  const flat = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const tri = Uint32Array.from([0, 1, 2]);
  it('counts a triangle that passes through, and not one that stands clear or lies above', () => {
    expect(crossings(Float32Array.from([0.2, -0.5, 0.2, 0.3, 0.5, 0.2, 0.2, 0.5, 0.3]), tri, flat, tri)).toBe(1);
    expect(crossings(Float32Array.from([0.9, -0.5, 0.9, 0.9, 0.5, 0.9, 1.0, 0.5, 0.9]), tri, flat, tri)).toBe(0);
    expect(crossings(Float32Array.from([0.2, 0.01, 0.2, 0.3, 0.5, 0.2, 0.2, 0.5, 0.3]), tri, flat, tri)).toBe(0);
  });
});
