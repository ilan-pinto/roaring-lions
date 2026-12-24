/**
 * GH-3153: a man killed while he walks starts his fall at his own speed: every part of him the same, and never faster than his walk
 * or the push, whichever is more. Run at a house he stops at its wall.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { buildFigures, groundPatch, rigFault, type RagdollSeed } from './ragdoll-rig';
import { play } from './ragdoll-settle-lib';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';
import { MAX_STEPS, PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident, type RagdollFigureSpec } from './ragdoll-world';

/** The fastest foot unit, the Charge Squad, m/s, and the strongest push `munitions.json` ships. */
const SPRINT_M_S = 5.7;
const BLAST = { horizontalMS: 5, upMS: 2.8 };
/** He faces and walks along +x. */
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0 };

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files.filter((f) => f.clips.includes('move') && rigFault(instantiateMeshUnit(f.template, f.file).root) === null);
}, 120_000);

/** One death in mid-stride, pushed `bearing` radians off the way he walks (0: shot from behind), at `walkMS` (0: he stood). */
function start(f: SkinnedFile, entityId: number, bearing: number, walkMS: number, push?: RagdollSeed['push']): RagdollFigureSpec[] {
  const e = instantiateMeshUnit(f.template, f.file);
  play(e, 'move', 0.2);
  return buildFigures(e, f.template, AT, {
    entityId, deathTick: 40, away: [Math.cos(bearing), Math.sin(bearing)], push, walk: walkMS > 0 ? [walkMS, 0] : undefined,
  }).figures;
}
const over = (v: readonly number[]): number => Math.hypot(v[0], v[2]);

describe('the start of a walking man\'s fall (GH-3153)', () => {
  it('the whole of him has his walk, to the feet, and he is where he was', () => {
    expect(files.length).toBe(23);
    for (const f of files) {
      const [stood, walked] = [start(f, 9, 0, 0), start(f, 9, 0, 2.7)];
      stood.forEach((man, i) => {
        // Shot from behind he tips the same way either way, but for the few degrees his push is off it: what is left is the speed
        // the whole of him gained, which is his walk less the push, for the two together are no faster than the walk.
        const gained = man.bodies.map((b, j) => walked[i].bodies[j].linvel[0] - b.linvel[0]);
        expect(Math.min(...gained), `${f.file} man ${i}: the least any part gained, m/s`).toBeGreaterThan(1.2);
        expect(Math.max(...gained) - Math.min(...gained), `${f.file} man ${i}: between his parts, m/s`).toBeLessThan(0.3);
        man.bodies.forEach((b, j) => {
          expect(walked[i].bodies[j].at).toEqual(b.at);
          expect(walked[i].bodies[j].linvel[1]).toBeCloseTo(b.linvel[1], 0);
        });
      });
    }
  });

  it('a blast throws a running man no faster than it throws a standing one, or than he ran', () => {
    const f = files.find((x) => x.file === 'charge_squad.glb')!;
    // The lowest body: the tip turns him about his feet, and adds next to nothing there.
    const feet = (figs: readonly RagdollFigureSpec[]): number[] =>
      figs.map((g) => over(g.bodies.filter((b) => !b.slung).reduce((a, b) => (b.capsule.centre[1] < a.capsule.centre[1] ? b : a)).linvel));
    for (let k = 0; k < 8; k++) {
      const stood = feet(start(f, 9 + k, (k * Math.PI) / 4, 0, BLAST));
      feet(start(f, 9 + k, (k * Math.PI) / 4, SPRINT_M_S, BLAST)).forEach((v, i) => {
        expect(v, `man ${i}, blown ${k * 45} degrees off his way, m/s`).toBeLessThan(Math.max(stood[i], SPRINT_M_S) + 0.6);
      });
    }
  });
});

describe('a running man and a house (GH-3153)', () => {
  /** How far a joint of a man at rest may lie past the wall's face, metres: a weapon's own origin is 0.12 in, resting against it. */
  const PAST_M = 0.25;
  it.each([['shot', undefined], ['blown at it', BLAST]] as const)('%s from behind, half a metre short of the wall: none of him ends inside', (_how, push) => {
    let men = 0;
    for (const f of files) {
      for (const walkMS of [2.7, SPRINT_M_S]) {
        const figures = start(f, 5, 0, walkMS, push);
        const face = Math.max(...figures.flatMap((g) => g.bodies.map((b) => b.at[0]))) + 0.5;
        const inc = new RagdollIncident(R, {
          t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0),
          boxes: [{ centre: [face + 3, 1.5, AT.z * 3], half: [3, 1.5, 9] }],
        });
        inc.advanceTo(MAX_STEPS * PHYSICS_STEP_MS + 1);
        expect(inc.broke, `${f.file} at ${walkMS} m/s`).toBe(false);
        const p = inc.snapshot();
        let far = -Infinity;
        for (let i = 0; i < inc.bodyCount; i++) far = Math.max(far, p[i * POSE_STRIDE] - face);
        expect(far, `${f.file} at ${walkMS} m/s, his farthest part, m past the wall`).toBeLessThan(PAST_M);
        men += figures.length;
        inc.dispose();
      }
    }
    expect(men).toBeGreaterThan(80);
  }, 120_000);
});
