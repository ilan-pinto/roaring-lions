/**
 * `pnpm motion:meshes` -- the infantry motion realism pass (5 Oct, approved
 * at the motion checkpoint). Rewrites a rigged infantry GLB in place:
 *
 *   hold      each shooter's weapon on its own bone on the chest, placed by
 *             the hold (`motion/hold.ts`), both hands on it by two-bone IK;
 *   kneel     `kneel`, `kneelIn`, `kneelOut` for every standing armed team;
 *   wedge     the figures re-spaced into a wedge (three) or echelon (two);
 *   stride    locomotion legs warped to a realistic cadence, the knee
 *             clamped, the feet planted (`motion/stride.ts`);
 *   carry     a long item held in one hand carried tip-up while walking,
 *             the arm not swinging; an item worn on the torso lifted to
 *             run (`motion/carry.ts`);
 *   ground    nothing under the ground in idle, fire, move or moveFire --
 *             a figure buried at rest seated, a foot planted, a static
 *             kneeler raised, a prop seated, a wheel held up on its axle
 *             (`motion/ground.ts`). Before the kneel, which builds from
 *             the grounded idle.
 *   work      `work` for a team with `work` figures, from `kneel`
 *             (`motion/work.ts`); idempotent, `--step=work`.
 *   rescue    a medic team's `carry` (from `move`, re-timed to the carrying speed, both
 *             hands on the litter's grips) and `treat` (an unarmed kneel over a
 *             casualty), the carbine slung in both (`motion/rescue.ts`); runs after the
 *             kneel. Only a team with a `rescue` entry.
 *   pinned    the pinned huddle, `pinned`, for every team that carries
 *             the corpse pair `down`/`wreck` (`motion/pinned.ts`), built
 *             last, from `kneel` or `idle`. It is
 *             idempotent: `--step=pinned` runs it ALONE on a file already
 *             through the pass, and replaces its own clip.
 *   surrender `surrenderIn` and `surrender` for the pilot team, built from
 *             `pinned` (`motion/surrender.ts`, GH-2817); idempotent,
 *             `--step=surrender`.
 *   places    a figure's place moved in every clip, for a team that declares
 *             `places` (`motion/places.ts`), over everything above;
 *             idempotent, `--step=places`.
 *
 * Order in the mesh pipeline: export (Blender) -> THIS -> `pnpm gait:meshes`
 * -> `pnpm encode:meshes`. A file that has been through it carries
 * `extras.rl_motion` and is refused a second time: the pass is not
 * idempotent (it rebinds vertices and warps tracks), so a re-run starts from
 * the pre-pass bytes -- `--from=<rev>` reads them out of git.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { applyHold } from './motion/apply-hold';
import { applyKneel } from './motion/kneel';
import { applySpotter } from './motion/spotter';
import { applyFireKneels } from './motion/fire-kneels';
import { applyPinned, needsPinned } from './motion/pinned';
import { applySurrender, SURRENDER_TEAMS } from './motion/surrender';
import { applyPlaces } from './motion/places';
import { applyWork } from './motion/work';
import { applyRescue } from './motion/rescue';
import { applyCarry, poseLift } from './motion/carry';
import { applyGround } from './motion/ground';
import { applyFormation } from './motion/formation';
import { applyStride } from './motion/stride';
import { collapseConstantTracks, tidyArms } from './motion/tidy';
import { HANDS_TEAMS } from './hands-pass';
import { applyCrewFire, applyCrewPinned } from './motion/crew-fire';
import { applyMortarCrew } from './motion/mortar-crew';
import { applyAtTeam } from './motion/at-team';
import { addFeet } from './motion/feet';
import { MOTION_TEAMS, MOTION_VERSION, recoilOf, type MotionTeam } from './motion/teams';
import { isMain } from '../../is-main.mjs';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

export interface MotionReport {
  readonly id: string;
  readonly lines: string[];
}

export function runMotionPass(doc: Document, id: string, spec: MotionTeam, base: string): MotionReport {
  const scene = doc.getRoot().listScenes()[0];
  const extras = (scene.getExtras() ?? {}) as Record<string, unknown>;
  if (extras.rl_motion) throw new Error(`${id}: already through the motion pass (${JSON.stringify(extras.rl_motion)})`);
  // A team the hands pass owns is held with its hands: the formula grips would put a Meshy claw's centroid on the rifle.
  if (HANDS_TEAMS[id] && !extras.rl_hands) throw new Error(`${id}: the hands pass has not been through it (\`pnpm hands:meshes\` runs before \`pnpm motion:meshes\`)`);
  const lines: string[] = [];
  const posed = spec.figures.filter((f) => f.weapon || f.kneels).map((f) => f.prefix);
  // A smooth-skinned figure (`rl_skinned`) has no cut web to fold in, and its upper arm is welded to the ribs: the fold
  // would pull the torso's own surface onto the arm's axis.
  if (posed.length > 0 && !extras.rl_skinned) lines.push(...tidyArms(doc, posed));
  if (spec.formation) lines.push(...applyFormation(doc, spec));
  // An ankle for every walker the pass grounds, too: a foot is planted at it.
  if (spec.stride || spec.kneel || spec.ground) lines.push(...addFeet(doc));
  if (spec.stride) lines.push(...applyStride(doc, id, spec));
  const holds = spec.hold ? applyHold(doc, id, spec) : [];
  lines.push(...holds.map((h) => h.line));
  lines.push(...applyCarry(doc, id, spec));
  lines.push(...applyGround(doc, id, spec));
  // AFTER the ground step: it raises a sunk kneeler's root by up to 37 mm,
  // which would lift a gunner seated before it off his sight and grips.
  // `fire` is built from the grounded idle and moves no leg, so it stays on
  // the ground (`mesh_gait.test.ts`'s census reads it).
  if (spec.crewFire) lines.push(...applyCrewFire(doc, id));
  if (spec.kneel) lines.push(...applyKneel(doc, id, spec, holds[0]?.ctx ?? []));
  if (spec.rescue) lines.push(...applyRescue(doc, id, spec, holds[0]?.ctx ?? []));
  if (needsPinned(doc)) lines.push(...applyPinned(doc, id));
  // After the kneel and the pinned clip: it reads their bodies and replaces the spotter's arms.
  if (spec.spotter) lines.push(...applySpotter(doc, id, spec.spotter));
  // After everything that writes `kneel`: `fire` becomes that kneel (`motion/fire-kneels.ts`).
  if (spec.fireKneels) lines.push(...applyFireKneels(doc, id));
  if (spec.work) lines.push(...applyWork(doc, id, spec.work, spec.workShows));
  if (spec.crewFire && needsPinned(doc)) lines.push(...applyCrewPinned(doc, id));
  // The 60 mm crew's own clips, over everything above (`motion/mortar-crew.ts`): last, it replaces idle, fire, move,
  // moveFire and pinned.
  if (spec.mortar) lines.push(...applyMortarCrew(doc, id));
  // The Spike team's own clips, over everything above (`motion/at-team.ts`).
  if (spec.atTeam) lines.push(...applyAtTeam(doc, id));
  // After every writer of `pinned`: the surrender starts from its first frame.
  if (SURRENDER_TEAMS.has(id)) lines.push(...applySurrender(doc, id));
  // Over every clip, so after all of them (`motion/places.ts`).
  if (spec.places) lines.push(...applyPlaces(doc, id, spec.places, spec.corpseShift));
  // A figure with modelled hands carries five more bones a figure and denser held clips: drop what never moves.
  if ((scene.getExtras() as { rl_hands?: unknown }).rl_hands) lines.push(...collapseConstantTracks(doc));
  // Re-read: a step may have written its own extras (`crew-fire.ts`'s
  // `rl_fire`, `pinned.ts`'s `rl_pinned`), and the copy taken at the top
  // would silently drop them.
  scene.setExtras({
    ...((scene.getExtras() ?? {}) as Record<string, unknown>),
    rl_motion: { version: MOTION_VERSION, base },
    // Read by the renderer (`units/squad-rig.ts`): who kicks on a shot, and
    // whether the team is drawn as a squad of separate men.
    rl_figures: spec.figures.map((f) => ({ prefix: f.prefix, recoil: recoilOf(f), squad: spec.squad ?? spec.formation })),
  });
  return { id, lines };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const only = args.find((a) => a.startsWith('--id='))?.slice(5);
  const from = args.find((a) => a.startsWith('--from='))?.slice(7);
  // --in/--out: one file, anywhere (a scratch preview); never with --from.
  const inFile = args.find((a) => a.startsWith('--in='))?.slice(5);
  const outFile = args.find((a) => a.startsWith('--out='))?.slice(6);
  // --base=<label>: what `rl_motion.base` records for a working-tree input
  // that is not plain git (mortar_crew: `13f667ff+mortar-graft`).
  const baseLabel = args.find((a) => a.startsWith('--base='))?.slice(7);
  // --step=pinned: only the pinned huddle, on files already through the pass. --step=surrender: only the surrender
  // clips. --step=places: only `MotionTeam.places`.
  // --step=lift: only the carried item's `move` and `moveFire` pose (`motion/carry.ts`).
  const step = args.find((a) => a.startsWith('--step='))?.slice(7);
  if (step !== undefined && step !== 'pinned' && step !== 'work' && step !== 'surrender' && step !== 'places' && step !== 'lift') {
    throw new Error(`motion: unknown --step=${step} (only "pinned", "work", "surrender", "places" or "lift")`);
  }
  const ids = only ? only.split(',') : Object.keys(MOTION_TEAMS);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  for (const id of ids) {
    const spec = MOTION_TEAMS[id];
    if (!spec) throw new Error(`motion: no MOTION_TEAMS entry for ${id}`);
    const rel = path.join('art', 'meshes', spec.dir ?? '', `${id}.glb`);
    const file = path.join(REPO, rel);
    const bytes = inFile
      ? readFileSync(inFile)
      : from
        ? execFileSync('/usr/bin/git', ['-C', REPO, 'show', `${from}:${rel}`], { maxBuffer: 1 << 28 })
        : readFileSync(file);
    const doc = await io.readBinary(new Uint8Array(bytes));
    if (step === 'places') {
      if (!spec.places) {
        console.log(`MOTION ${id}: no places, nothing to move`);
        continue;
      }
      const lines = applyPlaces(doc, id, spec.places, spec.corpseShift);
      writeFileSync(outFile ?? file, await io.writeBinary(doc));
      console.log(`MOTION ${id}`);
      for (const l of lines) console.log(`  ${l}`);
      continue;
    }
    if (step === 'lift') {
      const lines = spec.figures.flatMap((f) => (f.lift ? poseLift(doc, id, f.prefix, f.lift) : []));
      if (lines.length === 0) {
        console.log(`MOTION ${id}: no lifted item, nothing to pose`);
        continue;
      }
      writeFileSync(outFile ?? file, await io.writeBinary(doc));
      console.log(`MOTION ${id}`);
      for (const l of lines) console.log(`  ${l}`);
      continue;
    }
    if (step === 'work') {
      if (!spec.work) {
        console.log(`MOTION ${id}: no work figures, no work clip`);
        continue;
      }
      writeFileSync(outFile ?? file, await io.writeBinary((applyWork(doc, id, spec.work, spec.workShows), doc)));
      console.log(`MOTION ${id}`);
      continue;
    }
    if (step === 'surrender') {
      if (!SURRENDER_TEAMS.has(id)) {
        console.log(`MOTION ${id}: not a surrender team, no surrender clips`);
        continue;
      }
      const lines = applySurrender(doc, id);
      writeFileSync(outFile ?? file, await io.writeBinary(doc));
      console.log(`MOTION ${id}`);
      for (const l of lines) console.log(`  ${l}`);
      continue;
    }
    // A spotter's arms and glasses (`motion/spotter.ts`) are solved over the kneel the pinned clip is built from: a pinned-only
    // re-run would rebuild pinned from his raised kneel. Re-run the whole pass for such a team.
    if (step === 'pinned' && spec.spotter) throw new Error(`motion: ${id} has a spotter step; --step=pinned would build pinned from his raised kneel -- run the whole pass`);
    if (step === 'pinned' && !needsPinned(doc)) {
      console.log(`MOTION ${id}: no down/wreck pair, no pinned clip`);
      continue;
    }
    const r =
      step === 'pinned'
        ? { id, lines: [...applyPinned(doc, id), ...(spec.crewFire ? applyCrewPinned(doc, id) : [])] }
        : runMotionPass(doc, id, spec, baseLabel ?? from ?? (inFile ? 'scratch' : 'working tree'));
    writeFileSync(outFile ?? file, await io.writeBinary(doc));
    console.log(`MOTION ${id}`);
    for (const l of r.lines) console.log(`  ${l}`);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
