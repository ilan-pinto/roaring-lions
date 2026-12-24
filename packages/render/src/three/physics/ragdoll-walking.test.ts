/**
 * GH-3153: a man killed while he walks starts his fall at his own speed, 4 m/s at most: every part of him the same, and never faster than his walk
 * or the push, whichever is more. Run at a house he stops at its wall.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateMeshUnit } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { CARRIED_MAX_M_S, buildFigures, groundPatch, rigFault, walkAtDeath, type RagdollSeed } from './ragdoll-rig';
import { play } from './ragdoll-settle-lib';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';
import { MAX_STEPS, PHYSICS_STEP_MS, POSE_STRIDE, RagdollIncident, type RagdollFigureSpec } from './ragdoll-world';

/** The strongest push `munitions.json` ships. */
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

interface Unit {
  readonly id: string;
  readonly mobility: { readonly speed_tiles_s: number };
}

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

  it('and the push with it, whichever way each points, no faster than the greater: he is blown off his way, and up', () => {
    const f = files.find((x) => x.file === 'inf_squad.glb')!;
    const e = instantiateMeshUnit(f.template, f.file);
    play(e, 'move', 0.2);
    // Walking 3 m/s and blown 5 across it: 5.83 together, held to 5, by the heading of the two. His feet: the tip adds next to nothing there.
    for (const [away, walk, going] of [
      [[1, 0], [0, 3], [4.29, 2.57]],
      [[1, 0], [0, -3], [4.29, -2.57]],
      [[0, -1], [3, 0], [2.57, -4.29]],
      [[0, 1], [-3, 0], [-2.57, 4.29]],
    ] as const) {
      const { figures } = buildFigures(e, f.template, AT, { entityId: 9, deathTick: 40, away, push: BLAST, walk });
      figures.forEach((g, i) => {
        const v = g.bodies.filter((b) => !b.slung).reduce((a, b) => (b.capsule.centre[1] < a.capsule.centre[1] ? b : a)).linvel;
        const who = `man ${i}, blown ${away.join()} walking ${walk.join()}: his feet, m/s`;
        // The push is up to 30% off its size and a few degrees off its line, by the man.
        expect(Math.hypot(v[0] - going[0], v[2] - going[1]), `${who} from ${going.join()}: ${v.join()}`).toBeLessThan(1.8);
        expect(v[1], `${who} up`).toBeGreaterThan(1.5);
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
      feet(start(f, 9 + k, (k * Math.PI) / 4, CARRIED_MAX_M_S, BLAST)).forEach((v, i) => {
        expect(v, `man ${i}, blown ${k * 45} degrees off his way, m/s`).toBeLessThan(Math.max(stood[i], CARRIED_MAX_M_S) + 0.6);
      });
    }
  });
});

describe('the most he carries (GH-3153)', () => {
  /** Every unit's speed, m/s, by id, from its file (`render` does not depend on `@lions/data`). */
  const speeds = new Map<string, number>();
  const units = fileURLToPath(new URL('../../../../../data/units/', import.meta.url));
  for (const file of readdirSync(units, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json'))) {
    const json = JSON.parse(readFileSync(`${units}${file}`, 'utf8')) as Unit | Unit[];
    for (const u of Array.isArray(json) ? json : [json]) speeds.set(u.id, u.mobility.speed_tiles_s * 3);
  }

  it('is under the speed of one team, the Charge Squad: of every other soldier it is his own (tell the factory manager if this list grows)', () => {
    const teams = files.map((f) => f.file.replace('.glb', ''));
    const without = teams.filter((t) => !speeds.has(t));
    expect(without, 'a rig with no unit of its own: the officers, who walk with their squad').toEqual(['officer_engineer', 'officer_fires', 'officer_infantry']);
    expect(teams.filter((t) => (speeds.get(t) ?? 0) > CARRIED_MAX_M_S)).toEqual(['charge_squad']);
  });

  it('and shot at full run, no more than one Charge Squad man in ten goes heels over head', () => {
    const f = files.find((x) => x.file === 'charge_squad.glb')!;
    const step = speeds.get('charge_squad')! / 60;
    const [carried] = walkAtDeath(step, 0, step)!;
    let men = 0;
    let over = 0;
    for (let k = 0; k < 96; k++) {
      const figures = start(f, 100 + k * 7, (k * Math.PI) / 4, carried);
      const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
      let first = 0;
      const lines = figures.map((g) => {
        const top = g.bodies.reduce((m, b, i) => (!b.slung && b.at[1] > g.bodies[m].at[1] ? i : m), 0);
        const line = { hips: first, top: first + top, worst: -Infinity };
        first += g.bodies.length;
        return line;
      });
      for (let i = 1; i <= MAX_STEPS && !inc.frozen; i++) {
        inc.advanceTo(i * PHYSICS_STEP_MS + 0.001);
        const p = inc.snapshot();
        for (const l of lines) l.worst = Math.max(l.worst, p[l.hips * POSE_STRIDE + 1] - p[l.top * POSE_STRIDE + 1]);
      }
      inc.dispose();
      men += lines.length;
      // His hips 0.3 m over the top of his trunk.
      over += lines.filter((l) => l.worst > 0.3).length;
    }
    expect(men).toBe(192);
    // Read 24 Dec at the 0.5 m/s push, this loop over 768 men: 31 (4 in 100); at his real 5.7 m/s 357 (46 in 100).
    expect(over / men, `${over} of ${men} men`).toBeLessThan(0.1);
  }, 120_000);
});

describe('a running man and a house (GH-3153)', () => {
  /** How far a joint of a man at rest may lie past the wall's face, metres: a weapon's own origin is 0.12 in, resting against it. */
  const PAST_M = 0.25;
  it.each([['shot', undefined], ['blown at it', BLAST]] as const)('%s from behind, half a metre short of the wall: none of him ends inside', (_how, push) => {
    let men = 0;
    for (const f of files) {
      for (const walkMS of [2.7, CARRIED_MAX_M_S]) {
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
