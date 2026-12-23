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
import { handVerts } from './meshes/motion/death-rest';
import { crossings, PosedMesh } from './meshes/motion/posed-mesh';
import { clipRange, denseTimes, Rig, tracksOf } from './meshes/motion/rig';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** Literals, never the pass's table: the men, the bone of the hand on the trigger, each fall and its corpse. */
const DEAD = [
  { file: 'inf_squad.glb', men: ['f0', 'f1', 'f2'], hand: 'hand_L', falls: [['fall', 'wreck']] },
  { file: 'sarim_rifles.glb', men: ['sar0', 'sar1', 'sar2'], hand: 'forearm_R', falls: [['fall', 'wreck'], ['fallAlt', 'wreckAlt']] },
] as const;

/** The ragdoll takes its start from the clip at 0.20 s: nothing may be let go before this. */
const EARLIEST_LET_GO_S = 0.3;
/** Out of his hands for this long, the rifle crosses nobody. */
const CLEAR_AFTER_S = 0.21;
/** From the firing hand to the nearest point of the rifle, the corpse at rest: well inside an arm's length. */
const HAND_GAP_MAX_M = 0.3;
/** Between the last frame of the fall and the corpse. */
const SAME_M = 0.0001;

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

    /** The first key at which the rifle has moved 5 mm in his hand. */
    const letGo = (clip: string, man: string): number => {
      const tr = tracks(clip);
      const at = (t: number): V3[] => {
        const w = rig.worlds(rig.sample(tr, t));
        const rel = compose(invert(w(`${man}_${team.hand}`)), w(`${man}_weapon`));
        return [apply(rel, [0, 0, 0]), apply(rel, [0.3, 0, 0]), apply(rel, [0, 0.3, 0])];
      };
      const times = denseTimes(tr, 48);
      const held = at(times[0]);
      const i = times.findIndex((t) => at(t).some((p, k) => len(sub(p, held[k])) > 0.05));
      return i < 0 ? Infinity : times[Math.max(0, i - 1)];
    };

    for (const [fall, corpse] of team.falls) {
      it(`${fall}: he lets go, after the ragdoll's start and before the end`, () => {
        for (const man of team.men) {
          const t = letGo(fall, man);
          expect.soft(t, `${man}: never lets go`).toBeLessThan(clipRange(tracks(fall))[1] - 0.5);
          expect.soft(t, `${man}: lets go at ${t.toFixed(2)} s`).toBeGreaterThan(EARLIEST_LET_GO_S);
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

      it(`${corpse}: the rifle lies beside his firing hand, and the fall ends exactly there`, () => {
        const end = mesh.positions(rig.sample(tracks(fall), clipRange(tracks(fall))[1]));
        const rest = mesh.positions(rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]));
        let worst = 0;
        for (let i = 0; i < end.length; i++) worst = Math.max(worst, Math.abs(end[i] - rest[i]));
        expect.soft(worst, `${fall}'s last frame against ${corpse}, m`).toBeLessThan(SAME_M);
        for (const man of team.men) {
          const gun = mesh.pieces.filter((p) => p.man === man && p.weapon && p.mesh === 'weapon').flatMap((p) => Array.from(p.verts));
          expect(gun.length, `${man}: rifle vertices`).toBeGreaterThan(100);
          let gap = Infinity;
          for (const h of handVerts(rig, mesh, man, team.hand)) {
            for (const g of gun) gap = Math.min(gap, Math.hypot(rest[h * 3] - rest[g * 3], rest[h * 3 + 1] - rest[g * 3 + 1], rest[h * 3 + 2] - rest[g * 3 + 2]));
          }
          expect.soft(gap, `${man}: his hand to the rifle, m`).toBeLessThan(HAND_GAP_MAX_M);
          // And not still in it: a rifle that never left his hand reads 0 here.
          expect.soft(gap, `${man}: the rifle is still in his hand`).toBeGreaterThan(0.02);
        }
      });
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
