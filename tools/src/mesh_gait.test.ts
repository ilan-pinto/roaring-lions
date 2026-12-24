// Issue #145 -- the mortar team slid across the ground, and nothing caught it.
//
// `validate:meshes` renders each GLB and checks palette, alpha, framing and
// silhouette IoU. `mesh-unit.test.ts` checks the LOADER against a hand-authored
// fixture. Neither looks at what a clip does, so a rig with no leg bones passed
// every gate in the tree while the unit it drew skated. This file is the gate
// that would have caught it: skin the `boot` mesh with its own animated joints
// and compare one `move` cycle's travel against the ground the sim actually
// moves the unit over in that time.
//
// Every number is read, never assumed: the speed from the unit's own JSON, the
// clip length from the GLB's own sampler times, `MESH_UNITS_PER_TILE` from
// `mesh-anim.ts`'s own constant restated in `mesh_gait.ts`.
//
// `mortar_team.glb` (the `tools/units/kit.py` build) is here as a CONTROL. A
// threshold test with no known-good file is a test of its own threshold: if the
// skinning maths in `mesh_gait.ts` were wrong it would report a slide for
// everything, and the assertion below would pass for the wrong reason.
//
// **Everything above "Task 7 -- the SWEEP" measures a file somebody named, and
// that is the whole reason fourteen sliding rigs shipped green.** GH-145 was
// raised against `mortar_team`, so this gate measured `mortar_team`. The
// sections below that line iterate `RIGGED_UNIT_MESHES` and name nothing but
// an exemption; the named tests above them are kept because each is a control,
// a characterisation, or a pin on a number the design argues from, and a sweep
// cannot say which file it was built to catch.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  circularMeanDeg,
  clipSeconds,
  countTracePeaks,
  findGearBones,
  measureFacing,
  measureFootSkate,
  measureHipHeight,
  measureJointHeight,
  measureJointPoses,
  measureLowestGear,
  measureLowestVertex,
  measureMarkerFacing,
  measurePlantedGround,
  measureRoleFootprint,
  measureRoleTravelByFigure,
  measureRootTravel,
  measureUpperBodyMotion,
  measureWeaponAxis,
  maxOf,
  minOf,
  readAccessor,
  readGlb,
  rotationDeltaDeg,
  swingLiftFraction,
  type RootTravel,
} from './mesh_gait';
import { pcaElevationDeg } from './kdf_carbine_part';

describe('minOf / maxOf read a list too long to spread onto the call stack', () => {
  // The skinned Meshy Rifle Squad (9 Nov): measureFootSkate spread 65 instants x ~1,250 boot vertices into Math.min and
  // the whole file died with a RangeError before any gate ran. The spread is the failing input: it still throws here.
  const big = Array.from({ length: 300_000 }, (_, i) => Math.sin(i) * 3);
  big[123_456] = -9; big[7] = 11;
  it('a spread of the same list throws (the instrument bug, kept as its witness)', () => {
    expect(() => Math.min(...big)).toThrow(RangeError);
  });
  it('the loops read it', () => {
    expect(minOf(big)).toBe(-9);
    expect(maxOf(big)).toBe(11);
    expect(minOf([])).toBe(Infinity);
  });
});
import { GAIT_CRAWL_ONLY, MIN_GAIT_TRAVEL_M } from './meshes/gait-pass';
import { MOTION_TEAMS } from './meshes/motion/teams';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
// Task 7, and the brief spells this out: `@lions/tools` deliberately does not
// depend on `@lions/render`, but `mesh-anim.ts` imports only a TYPE from
// `../../sheet` and pulls in no three.js, so a relative import is safe here --
// and it is the whole point. The alternative is a second copy of the
// rate-match formula living in the gate, which is exactly the duplication
// that makes a gate blind to the clamp it is supposed to be watching. This
// file already reaches across a package boundary for `mesh-catalogue.ts`.
import {
  clipGroundSpeedTiles,
  GAIT_TIME_SCALE_MAX,
  GAIT_TIME_SCALE_MIN,
  gaitTimeScale,
  parseGaitExtras,
  isLocomotionClip,
  isMeshClipName,
  meshClipOrFallback,
  resolveMeshMotionClip,
  type GaitMetrics,
  type LocomotionClip,
} from '../../packages/render/src/three/units/mesh-anim';
// The same reach, for the same reason: the walk-and-fire gate below resolves
// a moving shot through the renderer's OWN chain (`resolveClip` ->
// `resolveMeshMotionClip` -> `meshClipOrFallback`), not a restatement of it.
// `clip.ts` imports only a type.
import { resolveClip } from '../../packages/render/src/clip';
import type { ClipName } from '../../packages/render/src/sheet';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const MESHES = `${REPO}art/meshes/`;

// M-7: the comment above justifies reaching into `mesh-anim.ts` by relative
// path on the claim that the module "pulls in no three.js". Pinned on the
// file's own bytes rather than trusted, so the day someone adds a
// `from 'three'` import there, this is what says so before this node-only
// tools gate starts loading three.js by accident.
describe('the reach into mesh-anim.ts stays safe for node', () => {
  it('mesh-anim.ts has no `from \'three\'` import', () => {
    const src = readFileSync(`${REPO}packages/render/src/three/units/mesh-anim.ts`, 'utf8');
    expect(src).not.toMatch(/from ['"]three['"]/);
  });
});



describe('mesh unit facing', () => {
  it('reads the kit rigs at their authored contrapposto, not a defect', () => {
    // kit.py's figure() yaws the head off the body axis by 0.18 rad (10.3 deg)
    // deliberately -- "a head square to the shoulders is a machine stance".
    // Measured on the running game: every kit team sits at +3..+11.
    const figs = measureFacing(`${MESHES}militia_cell.glb`, 'move');
    expect(figs.length).toBeGreaterThan(0);
    for (const f of figs) expect(Math.abs(f.meanDeg)).toBeLessThan(20);
  });

  // The KDF rifleman used to fire, stand and go to ground facing BACKWARD,
  // and it was one mechanism producing all three: `import_meshy_soldier.py`
  // bound the whole of `Gun_Hold_Left_Turn` to `idle` -- a clip that turns
  // roughly 180 degrees -- and `build_fire_src`/`build_down_src` both took
  // their base pose from that clip's LAST frame. Measured on the shipped
  // bytes before the fix: `fire` -156, `down` -163, `idle` sweeping +23 to
  // -159, against `move`'s correct -5.
  //
  // This test was the pre-fix characterisation (it asserted |meanDeg| > 120,
  // pinning that the instrument could SEE the bug, which is what makes the
  // gate in Task 7 trustworthy). Task 2 fixed the asset: the script now
  // measures where the turn begins, binds only the pre-turn hold, yaws that
  // hold to face +X, and takes fire's and down's base pose from inside the
  // window. So the expectation is flipped to the in-band one.
  //
  // The ceilings are NOT restated here. `import_meshy_soldier.py`'s own
  // `CLIP_SEMANTICS` gates the same six clips at build time, and two numbers
  // both claiming to be "the ceiling for moveFire" is how they drift apart --
  // so this reads them out of that file, the way
  // `textured-building.test.ts` reads `TEXTURED_BUILDING_EXEMPT`. One source,
  // derived twice.
  //
  // The two instruments are not identical and the shared ceiling is
  // deliberately the conservative side of that. The Python gate measures the
  // rig's own `Head`->`headfront` marker pair; `measureFacing` here centroids
  // the `face` mesh's own vertices against the head JOINT. Measured offset
  // between them on this asset: 1-3 degrees on a square head, up to ~7 on a
  // bladed one (`moveFire` reads +10.8 there and +17.6 here). Every clip
  // still clears its ceiling with real margin on BOTH.
  it('leaves the Sarim militia facing where it already faced', () => {
    // The design's section 2.1 measured this asset at +10..+11 across every
    // standing clip and called that the authored contrapposto rather than a
    // defect. Task 3 changed only which file feeds `move`, so these three must
    // not have moved at all: measured +11.1 / +10.9 / +9.7, identical before
    // and after to the tenth of a degree.
    for (const clip of ['idle', 'fire', 'down']) {
      const figs = measureFacing(`${MESHES}sarim_rifles.glb`, clip);
      expect(figs.length).toBe(3);
      for (const f of figs) expect(Math.abs(f.meanDeg)).toBeLessThan(15);
    }
  });

  it('reads the Sarim run as forward, at the looser bound its own face mesh needs', () => {
    // +14.8, up from the walk's +10.0 -- and the RIG's own marker says the run
    // is the SQUARER of the two (-0.10 against the walk's -2.72). Both are
    // right: this asset's `face` role is the small visible-skin sliver at the
    // keffiyeh's eye gap (221 of 16 557 vertices), so the centroid sits off the
    // skull's axis and the two instruments differ by 8-17 deg depending on how
    // the head is pitched. Recorded in `_face_bearing_deg` in the import
    // script, which is why THAT file's ceilings are not shared with this one.
    const figs = measureFacing(`${MESHES}sarim_rifles.glb`, 'move');
    expect(figs.length).toBe(3);
    for (const f of figs) expect(Math.abs(f.meanDeg)).toBeLessThan(20);
  });
});

describe('circularMeanDeg', () => {
  it('averages bearings across the +/-180 wrap instead of collapsing to 0', () => {
    // An arithmetic mean of [179, -179] is 0. The circular mean is +/-180 --
    // the two samples are 2 degrees apart on the circle, not 358.
    const { meanDeg, minDeg, maxDeg } = circularMeanDeg([179, -179]);
    expect(Math.abs(meanDeg)).toBeCloseTo(180, 5);
    expect(maxDeg - minDeg).toBeCloseTo(2, 5);
  });

  it('agrees with the arithmetic mean when nothing wraps', () => {
    // Nowhere near the discontinuity: circular and arithmetic must agree,
    // which is what the Step 5 report re-verified for every shipped file.
    const { meanDeg, minDeg, maxDeg } = circularMeanDeg([-5, -4, -6]);
    expect(meanDeg).toBeCloseTo(-5, 1);
    expect(minDeg).toBeCloseTo(-6, 1);
    expect(maxDeg).toBeCloseTo(-4, 1);
  });
});


// The design (§2.1, §3.6) records `mortar_team`'s `move` as "+84 degrees,
// identically, on all three figures". Measured on the bytes it is +87.7 /
// -139.5 / -101.2, and NONE of the three is a reading of the marching crew:
// that file's `move` posture is a second, STANDING rig (`f<N>_st_*`) with no
// head bone at all, so `HEAD_JOINT_RE` matches only the kneeling heads, which
// `move` keys to scale 0. A confident number, off geometry the player cannot
// see. `hiddenInClip` exists so the next reader is told rather than having to
// know.
describe('countTracePeaks', () => {
  const SEVENTEEN: readonly [string, string][] = [
    ['demo_squad.glb', 'move'],
    ['at_team.glb', 'move'],
    ['sniper_team.glb', 'move'],
    ['militia_cell.glb', 'move'],
    ['rpg_team.glb', 'move'],
    ['charge_squad.glb', 'move'],
    ['inf_squad.glb', 'move'],
    ['sarim_rifles.glb', 'move'],
    ['mortar_team.glb', 'move'],
    ['yahalom_squad.glb', 'move'],
    ['breach_team.glb', 'move'],
    ['civilians/civilian_woman.glb', 'move'],
    ['civilians/office_worker.glb', 'move'],
    ['civilians/farm_worker.glb', 'move'],
    ['civilians/civilian_child.glb', 'move'],
  ];

  it.each(SEVENTEEN)('%s %s reads as exactly one cycle on the forward axis', (file, clip) => {
    const fp = measureRoleFootprint(`${MESHES}${file}`, 'boot', clip);
    expect(countTracePeaks(fp.bestVertexTrace.forwardM)).toBe(1);
  });

  // The positive control: proves this counts periods rather than returning 1
  // by construction. A real one-cycle trace, mechanically concatenated with
  // itself, must read as two full cycles, and three copies as three.
  it('reads a synthetically doubled/tripled trace as 2/3 cycles', () => {
    const fp = measureRoleFootprint(`${MESHES}demo_squad.glb`, 'boot', 'move');
    const once = fp.bestVertexTrace.forwardM;
    expect(countTracePeaks(once)).toBe(1);
    expect(countTracePeaks([...once, ...once])).toBe(2);
    expect(countTracePeaks([...once, ...once, ...once])).toBe(3);
  });

  // Why the forward axis and not height, pinned rather than merely claimed
  // in the doc comment: the height trace double-counts a genuine single
  // cycle on one of the seventeen (two, until B0b re-sourced `at_team`) from
  // a secondary bounce the forward sweep
  // does not have.
  // `at_team.glb` was the second file here until B0b (2026-09-30) replaced
  // the kit figures with a Meshy remesh; its height trace now reads one
  // cycle like everyone else's, so the mortar team is the remaining witness.
  it('returns 0 for a flat (no-travel) trace rather than dividing by a zero span', () => {
    expect(countTracePeaks([0.5, 0.5, 0.5, 0.5])).toBe(0);
    expect(countTracePeaks([])).toBe(0);
  });
});

// ===========================================================================
// Task 7 -- the SWEEP.
//
// Everything above this line measures a file somebody named. That is how
// fourteen sliding rigs shipped green: GH-145 was raised against
// `mortar_team`, so the gate measured `mortar_team`. Below this line nothing
// is named except an exemption, and every exemption carries the measurement
// that earned it.
//
// Four rules this section is built on, each of which was paid for on this
// branch:
//
//  1. **An empty result is a silent pass.** Every sweep asserts its own
//     population size before it iterates. `for (const f of [])` passes any
//     assertion ever written, in 0 ms.
//  1a. **What each sweep is per.** Facing and the weapon axis are per FIGURE,
//     because their instruments read a named joint per figure. Gait's
//     headline numbers -- `rl_gait`, the multiplier, the cadence -- are per
//     FILE, because `rl_gait` is one declaration per file and that is what
//     the renderer rate-matches against. A per-file gait number alone is
//     blind to one figure of a team going still, which is GH-145's own
//     defect: measured, stripping one of `militia_cell`'s two riflemen of
//     its leg channels leaves the pooled stride IDENTICAL at 1.4673.
//     `measureRoleTravelByFigure` is what closes that, and it is a separate
//     sweep below rather than a change to the declared numbers.
//  2. **Route a computed quantity through the production code that computes
//     it.** The playback multiplier goes through `gaitTimeScale`; the
//     declaration goes through `parseGaitExtras`. A gate with its own copy of
//     the formula cannot see a clamp, and a clamp that quietly starts binding
//     on a shipped mesh is exactly the regression that would put the slide
//     back with every test still green.
//  3. **Bands come from a fresh measurement of the shipped bytes**, recorded
//     beside the constant with the date, and are placed in the GAP between
//     what the art achieves and what the defect reads -- never fitted to the
//     worst file.
//  4. **An instrument states when it cannot read a file** rather than
//     returning a confident number off geometry the player never sees.
//     `hiddenInClip` and `FigureFacing.leverM` are both that.
// ===========================================================================

/** One rigged GLB, with everything the sweeps need read off disk once. */
interface RiggedFile {
  readonly typeId: string;
  /** Path relative to `art/meshes/`, exactly as the catalogue spells it. */
  readonly file: string;
  readonly path: string;
  /** The unit type's own `mobility.speed_tiles_s`. */
  readonly speedTilesPerSecond: number;
  readonly clips: readonly string[];
  /** The file's own `rl_gait`, read through the RENDERER's parser -- so a
   *  declaration the renderer would drop reads as absent here too. */
  readonly declared: ReadonlyMap<LocomotionClip, GaitMetrics> | undefined;
}

/**
 * Types whose `move` is deliberately not a gait, with the reason beside each.
 *
 * One table, exported, printed on the passing path -- rather than a `continue`
 * scattered through six assertions, which is how an exemption outlives the
 * reason for it. Membership is ASSERTED against the shipped bytes below
 * (`the gait exemptions are exactly the files that declare no gait`), so a
 * type added here without the art to justify it fails, and so does a rig that
 * silently stops declaring a gait.
 */
export const GAIT_EXEMPT: Readonly<Record<string, string>> = {
  moto_rpg: 'a motorcycle -- its wheels turn, its riders’ boots do not',
};

/** Clips that are corpses. A body thrown round by the round that killed it
 *  lies where the blast put it; `meshy_soldier`’s −166° is recorded in the
 *  design as deliberate and pinned above. */
const CORPSE_CLIPS: ReadonlySet<string> = new Set(['wreck', 'wreckAlt']);

/** Clips that are a fall in progress -- the body turns as it goes down, so
 *  no facing is asserted (a corpse is the same exemption one frame later).
 *  Exported: the fall gate below sweeps exactly these names. */
export const FALL_CLIPS: ReadonlySet<string> = new Set(['fall', 'fallAlt']);

/**
 * Every rigged mesh the app loads, with its own speed and its own
 * declaration. The catalogue is plain data with no `import.meta.url` in it
 * precisely so a node-side reader can ask it directly.
 *
 * The two count assertions are the guard rule 1 above is about: if
 * `RIGGED_UNIT_MESHES` were ever emptied, renamed or narrowed, every sweep
 * below would iterate nothing and pass.
 */
function riggedFiles(): RiggedFile[] {
  const out: RiggedFile[] = [];
  for (const [typeId, entry] of Object.entries(RIGGED_UNIT_MESHES)) {
    // The wounded (GH-707 P2) crawl, which is not a locomotion clip: no `move`, no `rl_gait`, no
    // weapon, none of the living clips this file's sweeps and census read. Named, with the reason,
    // in `GAIT_CRAWL_ONLY`, and judged by `mesh_wounded.test.ts` (ground, crawl speed, contract),
    // which also pins that set to the role-`wounded` unit JSONs.
    if (typeId in GAIT_CRAWL_ONLY) continue;
    const hits = ['kdf/', 'enemy/', '']
      .map((dir) => `${REPO}data/units/${dir}${typeId}.json`)
      .filter((p) => existsSync(p));
    expect(hits, `${typeId}: exactly one unit JSON`).toHaveLength(1);
    const doc = JSON.parse(readFileSync(hits[0], 'utf8')) as {
      mobility?: { speed_tiles_s?: number };
    };
    // Type FIRST. `expect(undefined).toBeGreaterThan(0)` throws out of
    // vitest's own matcher before the label is attached, so a unit JSON with
    // the key deleted used to fail naming a line number and not the unit.
    const declaredSpeed = doc.mobility?.speed_tiles_s;
    expect(typeof declaredSpeed, `${typeId}: ${hits[0]} has no numeric mobility.speed_tiles_s`).toBe(
      'number'
    );
    const speed = typeof declaredSpeed === 'number' ? declaredSpeed : NaN;
    expect(speed, `${typeId}: mobility.speed_tiles_s`).toBeGreaterThan(0);
    for (const file of entry.files) {
      const path = `${MESHES}${file}`;
      const glb = readGlb(path);
      const scene = glb.json.scenes?.[glb.json.scene ?? 0];
      out.push({
        typeId,
        file,
        path,
        speedTilesPerSecond: speed,
        clips: (glb.json.animations ?? []).map((a) => a.name ?? ''),
        declared: parseGaitExtras(scene?.extras?.rl_gait, file),
      });
    }
  }
  // 23 unit types, 26 files -- `civilians` is four variants of one type;
  // B2 (2026-09-30) added `manpad_team` and `recoilless_team`; E5 (2026-10-01) `recon_zikit`;
  // GH-707 P2 (22 Oct) `inf_medic_squad`; GH-709 Phase 8 (2026-10-22) `ugv_recon_dog`, the
  // first quadruped, Phase 3 `inf_grenadier` and Phase 7 `at_nlos_team`. Was 19 and 22.
  // Numbers, not `> 0`: a catalogue that lost half its entries would still
  // clear a positive count.
  expect(Object.keys(RIGGED_UNIT_MESHES).filter((id) => !(id in GAIT_CRAWL_ONLY))).toHaveLength(23);
  expect(out).toHaveLength(26);
  return out;
}

const RIGS = riggedFiles();

// ---------------------------------------------------------------------------
// Step 1 -- the playback multiplier, across every rigged type.
// ---------------------------------------------------------------------------

/**
 * How hard the rate-match has to work, per locomotion clip: the unit's own
 * `speed_tiles_s` divided by the ground speed the clip's own legs describe.
 *
 * **Computed THROUGH `gaitTimeScale`, never beside it**, at `cadence = 1`
 * (`cadenceScale` is 1 for anything but a routed unit, and rout is a sim
 * state rather than an art property). The brief for this task originally
 * asked for the residual AFTER the rate match, and that is a gate that
 * cannot fail: the residual is `entitySpeed / clipGroundSpeed / timeScale`,
 * which is 1.0 by construction for any stride whatsoever, including none.
 * This quantity is the one nothing downstream normalises.
 */
function multiplierFor(gait: GaitMetrics, speedTilesPerSecond: number): number {
  // No `expect(gait).toBeDefined()` here, and its absence is deliberate:
  // every caller takes `gait` from the same map's own `entries()`, so it is
  // defined by construction and the guard could never fire. That is the exact
  // class of assertion section 4.3 of this task's report says it removed, and
  // it survived one round.
  return gaitTimeScale(gait, speedTilesPerSecond, 1);
}

/** Every `(type, file, clip, gait)` a locomotion clip is declared for -- one
 *  narrowed list, so no sweep below needs a `toBeDefined()` to type itself. */
function declaredLocomotion(): (readonly [string, string, LocomotionClip, RiggedFile, GaitMetrics])[] {
  return RIGS.filter((r) => !(r.typeId in GAIT_EXEMPT)).flatMap((r) =>
    [...(r.declared?.entries() ?? [])].map(
      ([clip, gait]) => [r.typeId, r.file, clip, r, gait] as const
    )
  );
}

/**
 * The playback multiplier's sanity band: what the runtime clamp
 * (`GAIT_TIME_SCALE_MIN`..`GAIT_TIME_SCALE_MAX`) never comes near.
 *
 * Since the motion pass (5 Oct) the multiplier is no longer an art property
 * worth pinning per file: every walker is re-timed so that at its unit's
 * speed it lands on a human cadence, which puts every shipped multiplier in
 * 0.66-1.22 (measured 2026-10-05: `digger_crew` 0.656 at 0.5 tiles/s,
 * `charge_squad` 1.210 at 1.9). What the eye reads -- the cadence -- and what
 * the gate is for -- a planted foot -- are gated directly below. This band
 * only refuses a declaration so wrong the clamp would start doing the work.
 */
const GAIT_MULTIPLIER_FLOOR = 0.5;
const GAIT_MULTIPLIER_CEILING = 2.0;

/**
 * Steps per second a person takes, by how fast they are moving, metres per
 * second -- the band each re-timed walker must land in. Literals from human
 * gait, not a copy of the pass's own `targetCadence`: a walk under 2 m/s is
 * about 1.7-2.4 steps/s, a run 2.5-3.1, a sprint 3.3-4.2. Before the pass the
 * roster read 3.2-5.0 steps/s, `charge_squad` 7.9.
 */
const HUMAN_CADENCE: readonly { readonly upTo: number; readonly lo: number; readonly hi: number }[] = [
  { upTo: 2.0, lo: 1.7, hi: 2.4 },
  { upTo: 4.0, lo: 2.5, hi: 3.1 },
  { upTo: Infinity, lo: 3.3, hi: 4.2 },
];
function humanCadence(metresPerSecond: number): { lo: number; hi: number } {
  return HUMAN_CADENCE.find((b) => metresPerSecond <= b.upTo)!;
}

/**
 * The rigged types that walk on FOUR legs (GH-709 Phase 8), declared here by
 * type with the hip height the approved art spec gives them
 * (`docs/superpowers/specs/2026-10-22-robot-dog-art.md` §3.1 x the 1.2x
 * amendment of 22 Oct: body top 0.744 m less half its 0.264 m depth -- rig.py's
 * `DOG_HIP_Z`). A declared KIND, not a
 * file name in the band logic; and the declaration is checked against the
 * bytes both ways below (`the declared quadrupeds are exactly the rigs on four
 * legs`), with the hip measured against this literal.
 */
const QUADRUPEDS: Readonly<Record<string, { readonly hipHeightM: number; readonly why: string }>> = {
  // Was 0.51. The lead ruled the dog 1.2x on 22 Oct (rig.py `DOG_SCALE`): body top 0.744 m
  // less half its 0.264 m depth is 0.612 m, read 0.613 m off the bytes.
  ugv_recon_dog: { hipHeightM: 0.612, why: 'the Chadaf recon robot: a box body on four two-link legs, trotting' },
};

/**
 * Steps per second a trotting quadruped takes at a given speed and hip height,
 * from Alexander's dynamic-similarity stride rule: relative stride length
 * lambda/h = 2.3 (u^2 / g h)^0.3, with h the hip height (R. McN. Alexander,
 * "Estimates of speeds of dinosaurs", Nature 261:129-130, 1976; the
 * quadrupedal dynamic-similarity basis is Alexander & Jayes, J. Zool. 201:
 * 135-152, 1983). A trot puts down one diagonal pair twice a stride, so its
 * steps per second are 2u / lambda -- the same two footfalls per cycle the
 * human band counts (`2 x multiplier / cycleS` below).
 *
 * At the Chadaf's 3.9 m/s (1.3 tiles/s) and h = 0.612 m (was 0.51 m before the
 * 1.2x amendment, centre 4.76): Froude u^2/gh = 2.53, lambda = 0.612 x 2.3 x
 * 2.53^0.3 = 1.86 m, so 2 x 3.9 / 1.86 = 4.19 steps/s.
 * (Froude 3 is the top of a mammal's trot, where it would gallop: the same
 * truth as every rifleman here already running, CLAUDE.md "gait".)
 *
 * The band is that centre ÷/× `QUADRUPED_CADENCE_TOL`. The tolerance is THIS
 * gate's, not the paper's: Alexander's line is one fit across mammals from
 * rodents to rhinos, so it is held about twice as loose as the human run
 * band's +/-11% (2.5-3.1 around 2.8): +/-25%, 3.35-5.24 steps/s here. The
 * shipped trot reads 5.21 (+24% of centre, 0.6% under the top edge: the
 * 1.2x amendment kept the 0.40 s cycle and the legs still cover speed x cycle, so
 * steps/s stayed ~5 while the centre fell from 4.76 to 4.19; was 5.35, +12%). Played 1.8x it reads 9.6, and a
 * human-cadence trot (2.8) would need a 2.8 m stride on 0.6 m legs -- both
 * outside; the controls below pin both.
 */
const ALEXANDER_STRIDE_K = 2.3;
const ALEXANDER_STRIDE_EXP = 0.3;
const GRAVITY_MPS2 = 9.81;
const QUADRUPED_CADENCE_TOL = 1.25;
function quadrupedTrotCadence(metresPerSecond: number, hipHeightM: number): { lo: number; hi: number } {
  const froude = (metresPerSecond * metresPerSecond) / (GRAVITY_MPS2 * hipHeightM);
  const strideM = hipHeightM * ALEXANDER_STRIDE_K * froude ** ALEXANDER_STRIDE_EXP;
  const centre = (2 * metresPerSecond) / strideM;
  return { lo: centre / QUADRUPED_CADENCE_TOL, hi: centre * QUADRUPED_CADENCE_TOL };
}

/** The cadence band for a rigged type: by its declared kind, never its file. */
function cadenceBand(typeId: string, metresPerSecond: number): { lo: number; hi: number } {
  const q = QUADRUPEDS[typeId];
  return q ? quadrupedTrotCadence(metresPerSecond, q.hipHeightM) : humanCadence(metresPerSecond);
}

/**
 * A foot on the ground may move over it at most this fraction of the body's
 * speed, per figure (`measureFootSkate`). Measured 2026-10-05: every re-timed
 * walker reads 0.01-0.09; before the pass the same oracle read 1.66 (a
 * civilian) to 5.55 (`digger_crew`), 2.23-2.37 on inf_squad's three men.
 * 0.25 sits in the gap.
 */
const FOOT_SKATE_MAX = 0.25;

/** Rigs whose `move` is not a stance-and-swing gait, with the reason. */
const CRAWLS: Readonly<Record<string, string>> = {
  sniper_team: 'a prone crawl: no foot bears weight, the boots drag (gait-pass.ts CRAWLERS)',
};

describe('mesh unit gait -- the sweep over every rigged type', () => {
  const gaited = RIGS.filter((r) => !(r.typeId in GAIT_EXEMPT));

  it('every rigged type is either gaited or exempt with a stated reason', () => {
    // The exemption table, proved against the bytes rather than trusted.
    // Both directions: a type listed here must really declare no gait, and a
    // type that declares none must really be listed.
    const declaring = RIGS.filter((r) => r.declared !== undefined).map((r) => r.typeId);
    const silent = RIGS.filter((r) => r.declared === undefined).map((r) => r.typeId);
    expect([...new Set(silent)].sort()).toEqual(Object.keys(GAIT_EXEMPT).sort());
    expect(new Set(declaring).size).toBe(22); // Was 18: + inf_medic_squad (GH-707 P2), + ugv_recon_dog (GH-709 Phase 8), + inf_grenadier (Phase 3), + at_nlos_team (Phase 7)
    for (const [type, why] of Object.entries(GAIT_EXEMPT)) {
      expect(why.length, `${type}: a reason, not a name`).toBeGreaterThan(20);
    }
    // Printed on the PASSING path, the way `validate:meshes` prints its
    // `NOT palette-checked` line.
    console.log(
      `mesh gait: ${gaited.length} of ${RIGS.length} rigged GLBs gated; exempt --\n` +
        Object.entries(GAIT_EXEMPT)
          .map(([t, why]) => `  ${t}: ${why}`)
          .join('\n')
    );
  });

  it('every gaited file declares a `move` gait, so none can be skipped by absence', () => {
    expect(gaited).toHaveLength(25); // Was 21: + inf_medic_squad (GH-707 P2), + ugv_recon_dog's trot (GH-709 Phase 8), + inf_grenadier (Phase 3), + at_nlos_team (Phase 7)
    for (const rig of gaited) {
      expect(rig.declared?.has('move'), `${rig.file}: rl_gait.move`).toBe(true);
    }
  });

  it.each(declaredLocomotion())(
    '%s %s %s needs a playback multiplier inside the runtime band',
    (_typeId, file, clip, rig, gait) => {
      const mult = multiplierFor(gait, rig.speedTilesPerSecond);
      expect(mult, `${file} ${clip}`).toBeGreaterThan(GAIT_MULTIPLIER_FLOOR);
      expect(mult, `${file} ${clip}`).toBeLessThan(GAIT_MULTIPLIER_CEILING);
    }
  );

  it.each(declaredLocomotion().filter(([typeId]) => !(typeId in CRAWLS)))(
    '%s %s %s steps at a human (or, for a declared quadruped, a trotting) cadence for its speed',
    (typeId, file, clip, rig, gait) => {
      const steps = (2 * multiplierFor(gait, rig.speedTilesPerSecond)) / gait.cycleS;
      const band = cadenceBand(typeId, rig.speedTilesPerSecond * 3);
      expect(steps, `${file} ${clip}: steps/s at ${(rig.speedTilesPerSecond * 3).toFixed(2)} m/s`).toBeGreaterThan(band.lo);
      expect(steps, `${file} ${clip}: steps/s at ${(rig.speedTilesPerSecond * 3).toFixed(2)} m/s`).toBeLessThan(band.hi);
    }
  );

  it('the crawls are exactly the rigs with no foot on the ground, named', () => {
    // Both directions: a crawl must really skate (its boots drag), and every
    // rig that skates must be a named crawl -- the sweep below asserts the
    // second half per figure.
    for (const [typeId, why] of Object.entries(CRAWLS)) {
      expect(why.length).toBeGreaterThan(20);
      const rig = RIGS.find((r) => r.typeId === typeId)!;
      const gait = rig.declared!.get('move')!;
      const skate = measureFootSkate(rig.path, 'move', rig.speedTilesPerSecond * 3, multiplierFor(gait, rig.speedTilesPerSecond));
      expect(Math.max(...skate.map((f) => f.skate)), `${typeId}: named a crawl, but its feet plant`).toBeGreaterThan(FOOT_SKATE_MAX);
    }
  });

  it('the declared quadrupeds are exactly the rigs on four legs, at the hip height declared', () => {
    // Both directions, from the skeleton: a rig is four-legged when one living
    // root (`*_root`, not a death root) carries four `_foot_[LR]` joints; every
    // biped root carries two. And the declared hip is the rest hip measured off
    // the bytes (the mean `idle` height of the root's `_thigh_[LR]` joints).
    const fourLegged: string[] = [];
    for (const r of RIGS) {
      const nodes = readGlb(r.path).json.nodes ?? [];
      const parent = new Map<number, number>();
      nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parent.set(c, i)));
      const under = (i: number, root: number): boolean => {
        for (let at: number | undefined = i; at !== undefined; at = parent.get(at)) if (at === root) return true;
        return false;
      };
      for (let root = 0; root < nodes.length; root++) {
        const name = nodes[root].name ?? '';
        if (!/_root$/.test(name) || /death_root$/.test(name)) continue;
        const feet = nodes.filter((n, i) => /_foot_[LR]$/.test(n.name ?? '') && under(i, root));
        if (feet.length === 4) fourLegged.push(r.typeId);
        if (feet.length !== 4) continue;
        const q = QUADRUPEDS[r.typeId];
        if (!q) continue;
        const thighs = nodes
          .map((n, i) => [n.name ?? '', i] as const)
          .filter(([n, i]) => /_thigh_[LR]$/.test(n) && under(i, root));
        expect(thighs, `${r.file}: four thighs`).toHaveLength(4);
        const hip = thighs.reduce((a, [n]) => a + measureJointHeight(r.path, 'idle', n).medianM, 0) / 4;
        expect(Math.abs(hip - q.hipHeightM) / q.hipHeightM, `${r.file}: rest hip ${hip.toFixed(3)} m`).toBeLessThan(0.05);
      }
    }
    expect(fourLegged.sort()).toEqual(Object.keys(QUADRUPEDS).sort());
    expect(fourLegged).toHaveLength(1);
  });

  it('the trot band refuses the trot played 1.8x, and the human band refuses the trot as shipped', () => {
    // The two controls, on the shipped bytes: the band can see a scurry, and a
    // quadruped could not have passed the human band it replaced.
    for (const typeId of Object.keys(QUADRUPEDS)) {
      const rig = RIGS.find((r) => r.typeId === typeId)!;
      const gait = rig.declared!.get('move')!;
      const mps = rig.speedTilesPerSecond * 3;
      const steps = (2 * multiplierFor(gait, rig.speedTilesPerSecond)) / gait.cycleS;
      const trot = cadenceBand(typeId, mps);
      expect(steps * 1.8, `${typeId}: 1.8x`).toBeGreaterThan(trot.hi);
      expect(steps / 1.8, `${typeId}: 1/1.8x`).toBeLessThan(trot.lo);
      // The tighter control: a quarter too fast is already a scurry and must read
      // red. One-sided on purpose -- the shipped trot sits +24% of centre (+12% before
      // the 1.2x amendment), so the band refuses it 1.25x faster but only about 1.55x slower; that asymmetry
      // is the tolerance's, stated, not hidden.
      expect(steps * 1.25, `${typeId}: 1.25x`).toBeGreaterThan(trot.hi);
      const human = humanCadence(mps);
      expect(steps > human.hi || steps < human.lo, `${typeId}: ${steps.toFixed(2)} steps/s inside the human band`).toBe(true);
    }
  });

  /**
   * The factor the clamp probe below doubles-and-checks at.
   *
   * **Measured, not chosen as a round number.** The true minimum headroom in
   * the tree is `GAIT_TIME_SCALE_MAX / 2.6454 = 1.512` on `yahalom_squad`, so
   * 1.4 sits just inside it. A probe at 2x was written first and is FALSE:
   * `yahalom_squad` at twice its own speed computes 5.291 and clamps, and
   * `charge_squad` 4.968. (The example this comment carried was
   * `sniper_team` at 4.1998, which was 2 x its own then-2.0999 multiplier;
   * that file reads 0.9144 now and no longer clamps at 2x. The conclusion is
   * unchanged and its evidence had to be.) A carried unit is excluded from
   * the rate match entirely (`applyGaitRate`), so twice a unit's own speed is
   * a probe and not a scenario.
   *
   * **This check cannot be fired by any change to the ART, only by lowering
   * a production constant, and that is exactly its purpose.** For a data
   * change the ceiling always fires first: the probe needs `mult > 4/1.4 =
   * 2.857` and the ceiling fires at 2.8. Its genuinely independent window is
   * over `GAIT_TIME_SCALE_MAX` itself -- for any value in **(2.8, 3.70)**
   * this fires while the coupling assertion above does not, since the
   * coupling fires at 2.8 and the worst shipped multiplier reaches the clamp
   * at `1.4 x 2.6454 = 3.70`.
   */
  const CLAMP_HEADROOM_PROBE = 1.4;

  it('this gate’s own band sits strictly inside the runtime clamp', () => {
    // A coupling, stated where both numbers are visible. If
    // `GAIT_TIME_SCALE_MAX` were ever lowered below `GAIT_MULTIPLIER_CEILING`
    // the band above would stop being able to see anything in between: every
    // such value arrives here already clamped to the constant and therefore
    // already inside the band. The probe below would still catch it -- this
    // fails earlier and says why.
    expect(GAIT_MULTIPLIER_CEILING).toBeLessThan(GAIT_TIME_SCALE_MAX);
    expect(GAIT_MULTIPLIER_FLOOR).toBeGreaterThan(GAIT_TIME_SCALE_MIN);
  });

  it('the rate-match clamp is a backstop, not a participant, on every shipped rig', () => {
    // The point of routing through `gaitTimeScale` rather than recomputing
    // the ratio. A ceiling alone cannot see a clamp: if `GAIT_TIME_SCALE_MAX`
    // were lowered to 2.5, `yahalom_squad` would clamp to 2.5 and sail
    // through a band of 2.8 while the renderer quietly put its slide back.
    //
    // `gaitTimeScale` is linear in `entitySpeedTiles` between its two clamps,
    // so scaling the input scales the output -- and does NOT, the moment
    // either end binds. Asserting that identity is a clamp probe that
    // restates none of the formula, and it fails for a value that is clamped
    // at the shipped speed OR within `CLAMP_HEADROOM_PROBE` of it.
    let checked = 0;
    for (const rig of RIGS) {
      for (const [clip, gait] of rig.declared?.entries() ?? []) {
        const one = gaitTimeScale(gait, rig.speedTilesPerSecond, 1);
        const probed = gaitTimeScale(
          gait,
          rig.speedTilesPerSecond * CLAMP_HEADROOM_PROBE,
          1
        );
        expect(probed, `${rig.file} ${clip}: clamp binds within ${CLAMP_HEADROOM_PROBE}x`).toBeCloseTo(
          one * CLAMP_HEADROOM_PROBE,
          6
        );
        // There is deliberately NO `expect(one).toBeLessThan(
        // GAIT_TIME_SCALE_MAX)` here, and its absence is the point. It
        // cannot fail: if `one` were clamped at either bound the identity
        // above would already have failed, because a clamped value does not
        // move when its input does. Two assertions where one can only fire
        // after the other is one assertion and a decoration, and this branch
        // has shipped seven of those.
        checked++;
      }
    }
    // Eighteen types over twenty-one files (E5's recon_zikit included), and
    // since 2026-10-05 sixteen of them declare a `moveFire` beside `move`
    // (every armed walker; see the locomotion-pair block below): 21 + 16.
    // GH-707 P2 (22 Oct): + inf_medic_squad, `move` and `moveFire` -- + 2.
    // GH-709 Phase 8: + 1, the unarmed robot's `move` (no `moveFire`); Phase 3 and Phase 7: + 2
    // each, inf_grenadier's and at_nlos_team's `move` and `moveFire`. Was 37.
    expect(checked).toBe(44);
  });
});

// ---------------------------------------------------------------------------
// Step 1a -- the planted foot (the motion pass, 5 Oct).
// ---------------------------------------------------------------------------

describe('mesh unit gait -- a foot on the ground stays where it landed', () => {
  const rows = declaredLocomotion()
    .filter(([typeId]) => !(typeId in CRAWLS))
    .map(([typeId, file, clip, rig, gait]) => {
      const ts = multiplierFor(gait, rig.speedTilesPerSecond);
      return { typeId, file, clip, ts, figures: measureFootSkate(rig.path, clip, rig.speedTilesPerSecond * 3, ts) };
    });

  it('reads every walking figure of every gaited clip', () => {
    // Rule 1: the population first. 44 locomotion clips less the crawl's two
    // (was 35: + inf_medic_squad's two, GH-707 P2; + ugv_recon_dog's trot, GH-709 Phase 8;
    // + inf_grenadier's two, Phase 3; + at_nlos_team's two, Phase 7).
    expect(rows).toHaveLength(42);
    for (const r of rows) expect(r.figures.length, `${r.file} ${r.clip}: figures read`).toBeGreaterThan(0);
  });

  it.each(rows.map((r) => [`${r.file} ${r.clip}`, r] as const))(
    '%s: every figure keeps its planted foot still at the speed the renderer plays it',
    (label, row) => {
      for (const f of row.figures) {
        expect(f.samples, `${label} ${f.figure}: contact samples`).toBeGreaterThan(20);
        expect(f.skate, `${label} ${f.figure}: planted-foot speed / body speed`).toBeLessThan(FOOT_SKATE_MAX);
      }
    },
    60_000
  );

  it('the oracle sees a treadmill: the same legs played 1.8x too fast read as skating', () => {
    // The positive control, on the shipped bytes: the defect this gate exists
    // for was legs played 1.8-2.9x too fast for their stride. Played at 1.8x
    // its own rate-match, inf_squad's planted feet must read as sliding.
    const r = rows.find((x) => x.file === 'inf_squad.glb' && x.clip === 'move')!;
    const rig = RIGS.find((x) => x.file === 'inf_squad.glb')!;
    const fast = measureFootSkate(rig.path, 'move', rig.speedTilesPerSecond * 3, r.ts * 1.8);
    for (const f of fast) expect(f.skate, `${f.figure} at 1.8x`).toBeGreaterThan(FOOT_SKATE_MAX * 2);
  });
});

// ---------------------------------------------------------------------------
// Step 1b -- PER FIGURE, because a team file pools two or three into one
// `boot` mesh and the declared stride is the pooled maximum.
// ---------------------------------------------------------------------------

/**
 * How far behind its file's best-travelling figure any other figure may be.
 *
 * `rl_gait`'s `strideM` is `axisTravelM[0]` -- the single worst vertex of the
 * POOLED `boot` role -- so a file where one of two riflemen stops moving his
 * legs declares exactly the same stride as one where nobody does. Measured:
 * stripping `mil1`'s hip, thigh, shin and pelvis channels out of
 * `militia_cell.glb`'s `move` leaves `axisTravelM[0]` identical at **1.4673**
 * and the whole gate green. That is GH-145's own defect, scoped to one figure
 * of a team, and thirteen of the fifteen gaited files carry more than one
 * figure.
 *
 * Measured 2026-09-16 across every file whose figures all walk, the worst
 * figure's forward travel as a fraction of the best figure's is **0.889**
 * (`sniper_team`, whose two sculpted men are genuinely different sizes --
 * 1.478 and 1.416 source units -- and whose phase offsets moved from half a
 * cycle to `rig.gait_phase`'s third when its gait was reconciled; it read
 * 0.957 before that) and every other file is 0.987-1.000. A figure that has
 * stopped reads 0.0; one animating at half amplitude reads about 0.5. 0.75
 * sits between those with margin on both sides.
 */
const FIGURE_STRIDE_RATIO_FLOOR = 0.75;

/**
 * Figures that are deliberately motionless inside a team that DOES walk,
 * with the authority for each.
 *
 * These are `rig.py`'s `animates=False` figures, and `build_move_clip`'s own
 * docstring is explicit that this means the whole figure: *"a crew-served
 * figure gets NO keys here at all and so stays at `move`'s own frame-0
 * identity pose for the whole clip -- correctly: 'crew-served weapons stay
 * deployed through move' means the whole figure stays put, not just its
 * weapon."*
 *
 * Three whole TEAMS carry that flag on every figure and are in `GAIT_EXEMPT`
 * instead. These three are the mixed case -- one still figure beside one
 * walker -- and it is worth being clear-eyed about what it looks like: on
 * these files one man is carried across the ground with his boots frozen
 * while the man beside him walks. That is the GH-145 complaint applied to
 * half a team, and it is AUTHORED (`rig.py` lines 847/851/855). Recorded
 * here, not fixed here; a gate does not change art.
 *
 * Asserted in BOTH directions below, like `GAIT_EXEMPT`: each of these must
 * really measure still, so a figure that starts walking reds this line.
 */
export const STILL_FIGURES: Readonly<Record<string, string>> = {
  // Empty since spike-walk (6 Oct, the lead's ruling): at_team's at_fire,
  // demo_squad's demo_a and recon_zikit's zk_spot -- the three men carried
  // across the ground on one knee -- stand and walk now, kneel on the sim's
  // brace, and their ground props are packed away while the team moves.
  // Each left by its own demotion assertion going red. The table stays, so
  // the next still figure has to be named.
};

/** A figure in `STILL_FIGURES` must measure this still, in metres of forward
 *  travel. The three read a literal 0.0000; a walker reads 0.66-1.55. */
const STILL_FIGURE_TRAVEL_M = 0.01;

/**
 * The number of `boot` vertices that actually take part in the gait, per
 * file. Pinned because it is the number that WOULD have caught the defect
 * above and did not have to: `measureRoleFootprint` already returns it, and
 * the `militia_cell` mutation halves it 1152 -> 576.
 *
 * It is not redundant with `FIGURE_STRIDE_RATIO_FLOOR` -- that one pins
 * MOTION, this one pins the boot mesh's own weighting and topology, and a
 * re-export can move either without the other.
 */
const ACTIVE_BOOT_VERTICES: Readonly<Record<string, number>> = {
  // B0b (2026-09-30): Meshy remeshes cut into rig.py parts with their bake
  // (import_meshy_kdf_team.py), boot = below 0.09 H; the 576 both used to
  // read was kit.py's own boot mesh.
  'demo_squad.glb move': 11034, // GH-826 unit 1 (13 Nov 2026): the skinned Meshy body's own boots, two men; was 428 (spike-walk, 6 Oct: 214 each)
  'at_team.glb move': 7584, // GH-2955 (23 Dec 2026): the Rifle Squad's saved man's own boots, two men, 3,792 each; was 514 (spike-walk, 6 Oct: 257 each)
  'sniper_team.glb move': 332, // B7: Meshy boots on the standing walker
  // B3 (2026-09-30): Meshy figures -- one 2,000-tri remesh cut into rig.py
  // parts, so the boot mesh is the figure's own boots, not kit's.
  // A3.1 stage 2 (2026-10-05): re-pinned when the three files were rebuilt
  // for their Meshy hand weapons. The drift is NOT the new part: the
  // importer at HEAD, untouched, rebuilds militia_cell with the same boot
  // 704 (uniform 14,431) -- the shipped bytes predated a later importer/
  // Blender change, and a rebuild picks it up. Same on breach_team
  // (396 -> 518) and atgm_cell (234 -> 328). The gait declarations
  // re-measured unchanged.
  'militia_cell.glb move': 704,
  'rpg_team.glb move': 640, // 528 until the arm re-seat (2026-10-02) re-exported it through B7's bisected cut
  'charge_squad.glb move': 444, // B4: Meshy boots
  // GH-709 phase 3 (22 Oct): the Chomet grenadier squad, three men on rig.py's
  // gait, a 1,521-tri remesh bisected at six planes (the belt too: BELT_BISECT).
  'inf_grenadier.glb move': 909, // three different builds (BODY_VARIANT), 903 before
  // GH-746 Meshy pilot (9 Nov): the body was REPLACED by the skinned posed Meshy figure (import_meshy_skinned_team.py),
  // three bodies of one 10,405-tri remesh split at every UV seam: 3,792 boot vertices each. Was 735 (the B7 cut body).
  'inf_squad.glb move': 11376,
  'sarim_rifles.glb move': 1078, // B7 (2 Oct ruling): three of B3's militia_cell body
  // The Mortar + Spike uplift (20 Nov 2026): three scalings of the Rifle Squad's skinned body, so its boots: 3,792 a man,
  // as inf_squad's. Was 590 (B7: Meshy boots -- two D6 walkers and the No.3).
  'mortar_team.glb move': 11376,
  'yahalom_squad.glb move': 11034, // GH-826 unit "Yahalom" (17 Nov 2026): the skinned Meshy body's own boots, two men; was 508 (B7)
  // B2 (2026-09-30): Meshy remeshes cut into rig.py parts, boot = below 0.09 H.
  'manpad_team.glb move': 711, // B7: re-remeshed from the refined B2 preview
  'recoilless_team.glb move': 518, // B7: re-remeshed from the refined B2 preview
  // B5 (2026-10-01): the Meshy breach figure, boot = below 0.09 H, two men.
  'breach_team.glb move': 518, // A3.1: see militia_cell's note
  // E5 (2026-10-01): the Meshy recon figure, boot = below 0.09 H, three men.
  'recon_zikit.glb move': 498, // spike-walk (6 Oct): the spotter walks too -- three men, 166 each
  // GH-707 P2 (22 Oct): the Meshy medic figure, boot = below 0.09 H, two bodies (278 each).
  'inf_medic_squad.glb move': 556,
  // GH-709 Phase 7 (2026-10-22): mortar_team's Meshy crewman three times --
  // two D6 walkers and the leader, the No.3's shape (590 there). 588 -> 590
  // on 22 Oct: the per-figure builds (`crew_builds.py`) re-cut each body, and
  // the tall leader's boot band (below 0.09 of his 1.866 m) takes two more.
  'at_nlos_team.glb move': 590,
  'civilians/civilian_woman.glb move': 328,
  'civilians/office_worker.glb move': 346,
  'civilians/farm_worker.glb move': 315, // re-planted legs (motion pass, 5 Oct): 279 before
  'civilians/civilian_child.glb move': 284,
  'atgm_cell.glb move': 328, // B3: a 1,100-tri Meshy remesh's boots on the D6 walker; A3.1: see militia_cell's note
  'mortar_crew.glb move': 300, // B4: a 1,100-tri Meshy remesh's boots on the D6 walker
  'digger_crew.glb move': 205, // B4: Meshy boots on the D6 walker
  // 2026-10-05: every armed walker's `moveFire` -- the same boots on the
  // same legs as its `move` (rig.py's `build_move_fire_clip`, or the
  // captured run under the three captured teams' aim), so the same count.
  'demo_squad.glb moveFire': 11034, // as move (GH-826 unit 1); was 428
  'at_team.glb moveFire': 7584, // as move (GH-2955); was 514
  'sniper_team.glb moveFire': 332,
  'militia_cell.glb moveFire': 704,
  'rpg_team.glb moveFire': 640,
  'charge_squad.glb moveFire': 444,
  'inf_grenadier.glb moveFire': 909,
  'inf_squad.glb moveFire': 11376, // as move (GH-746, 9 Nov); was 735
  'sarim_rifles.glb moveFire': 1078,
  'mortar_team.glb moveFire': 11376, // as move (the uplift, 20 Nov 2026); was 590
  'yahalom_squad.glb moveFire': 11034, // as move (GH-826 unit "Yahalom"); was 508
  'inf_medic_squad.glb moveFire': 556, // the same legs as its `move`
  'manpad_team.glb moveFire': 711,
  'recoilless_team.glb moveFire': 518,
  'breach_team.glb moveFire': 518,
  'recon_zikit.glb moveFire': 498,
  'at_nlos_team.glb moveFire': 590, // 588 -> 590, see `move`
  'atgm_cell.glb moveFire': 328,
  'mortar_crew.glb moveFire': 300,
  // GH-709 Phase 8 (22 Oct): the Chadaf robot's four foot pads, `boot` on its
  // `dog_*_foot_*` bones (tools/units/import_meshy_dog.py).
  'ugv_recon_dog.glb move': 441,
};

/**
 * Minimum swing-lift chirality -- see `swingLiftFraction`, which is the only
 * quantity in this file that is not invariant under time reversal.
 *
 * Measured 2026-09-16: +0.113 (`meshy_mortar_team`) to +0.470
 * (`civilian_woman`) across sixteen of the seventeen locomotion clips, and
 * exactly negated when the trace is reversed. 0.05 sits between the smallest
 * shipped positive and zero, and a reversed clip lands at -0.113 or lower.
 */
const SWING_LIFT_FLOOR = 0.05;

/**
 * `sniper_team` is the one file whose boot is HIGHER while it travels
 * backward than while it travels forward: **-0.065**, where every other rig
 * in the tree -- both hand-authored families and every Meshy import -- is
 * positive.
 *
 * **It was -0.180 and its diagnosis has changed, which matters more than the
 * number.** The old entry blamed `tools/export_meshy_sniper.py`'s hardcoded
 * `swing = 0.40 * sin(a)`. That gait is gone -- the file drives
 * `rig.gait_pose` now, the same function every kit team's `move` is keyed
 * from, at the same amplitudes and the same phases -- and the reading is
 * still negative. So the swing was only 2.8x of it.
 *
 * **The leading hypothesis for the rest, stated as a hypothesis.**
 * `swingLiftFraction` plausibly carries a GEOMETRIC term as well as a
 * chirality one. The tracked vertex is the boot's furthest-travelling one --
 * a toe -- and it rotates about the KNEE, because neither rig family has a
 * foot bone and the boot is bound rigidly to the shin. That part is
 * confirmed: there is no foot bone in either rig. A toe `d` metres forward of
 * the bone's tail would then gain height on the FORWARD swing in proportion
 * to `d`, competing with the heel lift the knee bend gives at the BACK. A 2-D
 * model of both rigs' leg proportions over toe offset and stride scale:
 *
 *            toe 0.00   toe 0.10   toe 0.20   toe 0.25
 *   scale 0.78  +0.06      +0.03      -0.00      -0.01
 *   scale 1.00  +0.10      +0.07      +0.03      +0.01
 *   scale 1.29  +0.21      +0.14      +0.09      +0.07
 *
 * **What that model does and does not establish**, because it was written up
 * once as confirmation and is not:
 *
 *  - The sign and direction of both effects are right, and `sniper_team` is
 *    the only rig in the tree at a stride scale under 1.0 (0.78, from
 *    `speed_tiles_s` 0.45 -- the slowest unit in the game) with
 *    photogrammetry boots rather than `kit.py` blocks. Both push the same
 *    way.
 *  - But four of the seven shipped rigs sit AT `rig.THIGH_CAP`, so their
 *    scales carry no information about this at all, leaving one uncapped
 *    comparison point. The measured kit values line up with the model's
 *    `toe = 0.00` column, which is not what a `kit.py` block foot should
 *    read. And reaching -0.065 by extrapolation wants a toe lever near
 *    0.45 m, which is longer than these boots plausibly are.
 *  - Unexamined: this rig's own lateral pelvic roll (the one term
 *    deliberately NOT shared with `rig.py` -- see `export_meshy_sniper.py`)
 *    is a second-harmonic VERTICAL term of a size comparable to the boot's
 *    whole height span, and it has not been isolated.
 *
 * So: the reading is not a reversed clip, the mechanism is real, and the
 * quantitative account is incomplete. Treat the number as pinned, not as
 * explained.
 *
 * **Left as a named outlier rather than absorbed**, because a floor low
 * enough to admit -0.065 is uncomfortably close to nothing, and a genuinely
 * reversed clip reads the negation of a positive rig (-0.11 to -0.47). The
 * fix that would clear it is an ANKLE bone on this rig so the boot pivots at
 * the foot instead of the knee -- real new rig authoring on a supplied asset,
 * plus an ankle term `rig.gait_pose` does not have and no other rig could
 * consume. Recorded as the follow-up; at gameplay zoom the visible difference
 * is a boot's height profile over 0.67 s at 25 px.
 */
const SWING_LIFT_OUTLIERS: Readonly<Record<string, number>> = {
  // The crawl: a small chirality reading with no confirmed mechanism, pinned
  // rather than explained. `digger_crew` and `mortar_crew` sat here until the
  // motion pass (5 Oct): their re-planted legs lift their feet 0.61-0.62 of
  // the stride, so both entries were demoted, as the demotion check demands.
  'sniper_team.glb move': -0.012, // B7: the Meshy walker, re-measured
  'sniper_team.glb moveFire': -0.012, // the same legs as its `move`
};

describe('mesh unit gait -- per figure, not per file', () => {
  const rows = declaredLocomotion().map(([, file, clip, rig]) => {
    const figures = measureRoleTravelByFigure(rig.path, 'boot', clip);
    return { file, clip, rig, figures, live: figures.filter((f) => !f.hiddenInClip) };
  });

  it('reads a known number of figures, and every still one is named', () => {
    // B7 (2026-10-01): 21 clips, 41 figures -- the two supplied `moveFire`
    // clips went with their bipeds; inf_squad/sarim/mortar_team are three
    // men each on rig.py's gait, and E5's recon_zikit walks three.
    // 2026-10-05: + 16 `moveFire` clips, every armed walker's.
    // GH-707 P2 (22 Oct): + inf_medic_squad's `move` and `moveFire`, two men each.
    // GH-709 Phase 8: + 1, ugv_recon_dog's `move`; Phase 3 and Phase 7: + 2 each,
    // inf_grenadier's and at_nlos_team's move clips. Was 37.
    expect(rows).toHaveLength(44);
    const live = rows.flatMap((r) => r.live.map((f) => `${r.file} ${r.clip} ${f.root}`));
    // 40 visible figures over 20 clips: two each on the six original
    // `kit.py` teams and `yahalom_engineer`, three each on `meshy_soldier`
    // (x2 clips), `sarim_rifles` (x2) and `meshy_mortar_team`, one per
    // civilian, and Task 10's three crew-served walkers on their own `move`
    // -- two each for `atgm_cell` and `mortar_crew`, one for `digger_crew`.
    // The hidden `death_root` twins, `meshy_mortar_team`'s three kneeling
    // roots and the three crews' own deployed roots (hidden on `move`, the
    // mortar-team precedent) are not in it.
    // B2's two crews add four: the MANPAD gunner and the spotter's walker, and
    // both recoilless walkers.
    // GH-709 Phase 8: + 1, the robot on its own `move`; Phase 3 and Phase 7: + 6 each,
    // inf_grenadier's and at_nlos_team's three men over two clips. Was 77.
    expect(live).toHaveLength(94); // 2026-10-05: + 36 on the sixteen `moveFire` clips; GH-707 P2: + 4, the medics' two men over two clips
    // Both directions, the way GAIT_EXEMPT is: every named still figure must
    // be a figure that really exists and really is still, and every figure
    // that is still must be named.
    const measuredStill = rows.flatMap((r) =>
      r.live
        .filter((f) => f.forwardTravelM < STILL_FIGURE_TRAVEL_M)
        .map((f) => `${r.file} ${r.clip} ${f.root}`)
    );
    expect(measuredStill.sort()).toEqual(Object.keys(STILL_FIGURES).sort());
    console.log(
      `mesh gait per figure: ${live.length} visible figures across ${rows.length} clips.\n` +
        `deliberately still --\n` +
        Object.entries(STILL_FIGURES)
          .map(([k, why]) => `  ${k}: ${why}`)
          .join('\n')
    );
  });

  it.each(rows.map((r) => [`${r.file} ${r.clip}`, r] as const))(
    '%s: every walking figure covers the ground the declared stride claims',
    (label, row) => {
      expect(row.live.length, `${label}: visible figures`).toBeGreaterThan(0);
      const best = Math.max(...row.live.map((f) => f.forwardTravelM));
      expect(best, `${label}: best figure`).toBeGreaterThan(0.1);
      for (const f of row.live) {
        const key = `${row.file} ${row.clip} ${f.root}`;
        if (key in STILL_FIGURES) {
          expect(f.forwardTravelM, `${key}: named still, but it moved`).toBeLessThan(
            STILL_FIGURE_TRAVEL_M
          );
          continue;
        }
        expect(
          f.forwardTravelM / best,
          `${key}: ${f.forwardTravelM.toFixed(4)} m against the file's best ${best.toFixed(4)} m ` +
            `(joints ${f.joints.join(', ')})`
        ).toBeGreaterThan(FIGURE_STRIDE_RATIO_FLOOR);
      }
    }
  );

  it.each(rows.map((r) => [`${r.file} ${r.clip}`, r] as const))(
    '%s: the boot vertices taking part in the gait are the ones that always have',
    (label, row) => {
      const fp = measureRoleFootprint(row.rig.path, 'boot', row.clip);
      expect(fp.activeVertexCount, `${label}: active boot vertices`).toBe(
        ACTIVE_BOOT_VERTICES[label]
      );
    }
  );

  it.each(rows.map((r) => [`${r.file} ${r.clip}`, r] as const))(
    '%s: walks forwards, and would read as reversed if it did not',
    (label, row) => {
      // The ONE check here that a time-reversed export cannot pass. Every
      // other number in this file -- stride, cycle, multiplier, cadence,
      // peak count, every bearing -- is invariant under reversal.
      const fp = measureRoleFootprint(row.rig.path, 'boot', row.clip);
      const lift = swingLiftFraction(fp.bestVertexTrace.forwardM, fp.bestVertexTrace.heightM);
      const outlier = SWING_LIFT_OUTLIERS[label];
      if (outlier === undefined) {
        expect(lift, `${label}: swing lift`).toBeGreaterThan(SWING_LIFT_FLOOR);
      } else {
        // Named, pinned, and demoted the moment it is fixed. TWO-SIDED, the
        // same shape `GAIT_MULTIPLIER_UNDER_ONE`'s own below-the-pack pin
        // uses (`(low)`/`(high)`, 1006-1007 above): `< outlier + 0.05` alone
        // is a one-way gate that a MORE reversed reading also clears, and a
        // genuinely time-reversed export reads -0.11..-0.47 by this file's
        // own numbers -- well past this bound, and the one this file names as
        // the check "a time-reversed export cannot pass". Falsified
        // 2026-09-16 by negating the sniper trace's forward component; see
        // the commit message for the reading that produced.
        expect(lift, `${label}: named swing-lift outlier (low)`).toBeGreaterThan(outlier - 0.05);
        expect(lift, `${label}: named swing-lift outlier (high)`).toBeLessThan(outlier + 0.05);
        expect(
          lift,
          `${label}: no longer inverted -- delete the SWING_LIFT_OUTLIERS entry`
        ).toBeLessThan(SWING_LIFT_FLOOR);
      }
    }
  );
});

// ---------------------------------------------------------------------------
// Step 2 -- the declaration against the bytes it claims to describe.
// ---------------------------------------------------------------------------

describe('mesh unit gait -- declared rl_gait against a fresh measurement', () => {
  it.each(
    RIGS.filter((r) => r.declared !== undefined).flatMap((r) =>
      [...(r.declared?.entries() ?? [])].map(([clip, gait]) => [r.file, clip, gait, r] as const)
    )
  )('%s %s declares the stride its own bytes measure', (file, clip, gait, rig) => {
    // What this catches is a re-export that skipped `pnpm gait:meshes`: the
    // GLB's legs change, the declaration does not, and the renderer
    // rate-matches to a stale stride with nothing anywhere going red.
    //
    // Measured exactly the way `gait-pass.ts` measures it -- the FORWARD
    // component of the boot's peak-to-peak travel, not the 3-D hypotenuse,
    // which folds in lift and lateral swing and overstates the ground by
    // 1.47–17.70% depending on the rig.
    // Since the motion pass the stride is the ground the PLANTED feet cover
    // per cycle (`measurePlantedGround`), not a boot's peak-to-peak travel;
    // a crawl, which has no planted foot, keeps the travel (gait-pass.ts).
    if (rig.typeId in CRAWLS) {
      const fp = measureRoleFootprint(rig.path, 'boot', clip);
      expect(fp.axisTravelM[0], `${file} ${clip}: strideM (crawl)`).toBeCloseTo(gait.strideM, 6);
    } else {
      const planted = measurePlantedGround(rig.path, clip);
      expect(planted.groundPerCycleM, `${file} ${clip}: strideM`).toBeCloseTo(gait.strideM, 6);
      expect(planted.clipSeconds, `${file} ${clip}: cycleS`).toBeCloseTo(gait.cycleS, 6);
    }
  });

  it('and a file that declares nothing really has no measurable gait', () => {
    // The other half. Without this the exemption list could hide a rig whose
    // `move` genuinely walks and whose declaration was simply never written.
    const exempt = RIGS.filter((r) => r.declared === undefined);
    expect(exempt).toHaveLength(1);
    for (const rig of exempt) {
      const fp = measureRoleFootprint(rig.path, 'boot', 'move');
      expect(fp.axisTravelM[0], `${rig.file}: forward stride`).toBeLessThan(MIN_GAIT_TRAVEL_M);
    }
  });
});

// ---------------------------------------------------------------------------
// Step 3c -- a file's locomotion clips against EACH OTHER.
// ---------------------------------------------------------------------------

/**
 * `move` and `moveFire` are the same legs on the same unit, so the ground
 * speeds they describe may differ by style but not by order of magnitude.
 *
 * Every other check in this tree judges one clip against its unit's speed,
 * which is why `sarim_rifles` could ship a `move` that ran and a `moveFire`
 * that crept: 0.6056 tiles/s against 0.0678, a factor of **8.9**, invisible
 * to everything because each was individually inside its own band.
 *
 * Measured 2026-09-16 on the two files that carry both clips: `inf_squad`
 * 1.330 and `sarim_rifles` 1.000. 2.0 sits between that and the 8.9.
 */
const LOCOMOTION_SPEED_SPREAD_MAX = 2.0;

describe('mesh unit gait -- one file’s locomotion clips against each other', () => {
  // Narrowed by construction rather than by a pair of `toBeDefined()` guards
  // that could never fire on a list already filtered for both keys.
  const both = RIGS.flatMap((r) => {
    const move = r.declared?.get('move');
    const moveFire = r.declared?.get('moveFire');
    return move && moveFire ? [[r.file, move, moveFire] as const] : [];
  });

  it('every armed walker carries both locomotion clips again', () => {
    // INVERTED 2026-10-05 from B7's re-pin "no file carries both locomotion
    // clips any more" -- which pinned the regression itself: with no
    // `moveFire` anywhere, `resolveMeshMotionClip` handed every unit that
    // fired on the move the standing `fire` brace, and it slid. Every file
    // here now ships one: rig.py's `build_move_fire_clip` (the gait's legs,
    // `fire`'s upper body), and on the three captured teams the captured run
    // under an aim (`tools/units/mocap.py`). The files WITHOUT one are named
    // too, by what they lack: no weapon in their unit JSON (digger_crew, the
    // four civilians), or no gaited `move` (moto_rpg, a machine).
    expect(both.map(([file]) => file).sort()).toEqual([
      'at_nlos_team.glb',
      'at_team.glb',
      'atgm_cell.glb',
      'breach_team.glb',
      'charge_squad.glb',
      'demo_squad.glb',
      'inf_grenadier.glb',
      'inf_medic_squad.glb',
      'inf_squad.glb',
      'manpad_team.glb',
      'militia_cell.glb',
      'mortar_crew.glb',
      'mortar_team.glb',
      'recoilless_team.glb',
      'recon_zikit.glb',
      'rpg_team.glb',
      'sarim_rifles.glb',
      'sniper_team.glb',
      'yahalom_squad.glb',
    ]);
    const without = RIGS.filter((r) => !both.some(([file]) => file === r.file)).map((r) => r.file);
    expect(without.sort()).toEqual([
      'civilians/civilian_child.glb',
      'civilians/civilian_woman.glb',
      'civilians/farm_worker.glb',
      'civilians/office_worker.glb',
      'digger_crew.glb',
      'moto_rpg.glb',
      'ugv_recon_dog.glb', // GH-709 Phase 8: unarmed, so no `moveFire`
    ]);
  });

  it.each(both)('%s walks and walks-firing at speeds within a small factor', (file, move, moveFire) => {
    const a = clipGroundSpeedTiles(move);
    const b = clipGroundSpeedTiles(moveFire);
    expect(Math.max(a, b) / Math.min(a, b), `${file}: move vs moveFire`).toBeLessThan(
      LOCOMOTION_SPEED_SPREAD_MAX
    );
  });
});

// ---------------------------------------------------------------------------
// Step 3 -- facing, across every rigged type and every clip.
// ---------------------------------------------------------------------------

/**
 * Standing and walking clips: how far a figure's head may be off the
 * contract's `+X`.
 *
 * **Not the `+3..+11` contrapposto band the design §2.1 quotes** -- that
 * number was taken before Task 4 and setting a gate from it would red the
 * shipped tree. Re-measured 2026-09-16 on the bytes, the widest reading in
 * the gated set is `sarim_rifles`'s `move` at **+14.9** (its `idle`/`fire`
 * sit at +11), then `office_worker`'s `move` at +14.1 and the kit teams'
 * +8.6. 25 is 1.7x the worst of those and nowhere near the two defects this
 * exists to catch: the KDF rifleman's −156° fire and the mortar crew's 180°
 * backward march.
 */
const FACE_MEAN_DEG = 25;

/**
 * `moveFire` gets its own, wider bound because a walk-and-shoot is BLADED by
 * design -- the body angles to the target while the legs run up the axis of
 * travel. Measured: `inf_squad` +17.9, `sarim_rifles` +15.6; the design's
 * §4a records this asset's own `moveFire` at +42 historically and calls it
 * "bladed but not broken". 30 admits the blade and still refuses a reversal.
 */
const FACE_MEAN_MOVEFIRE_DEG = 30;

/**
 * `down` is the loosest, and the reason is measured rather than conceded. A
 * figure going to ground curls, and the ground-plane projection of a pitched
 * head swings hard: the four civilians read −30.5, −56.4, −59.3 and
 * −63.7, and their rigs' own `headfront` markers AGREE (−81.6 to −98.0),
 * so this is the pose and not the instrument. The soldiers land at −8.6 and
 * +9.7. The defect class here is a body going to ground facing BACKWARD --
 * −163° on the pre-fix `meshy_soldier` -- and 90 separates −63.7 from that
 * with 26° below it and 73° above.
 *
 * `pinned` (pass C2/C4) takes the same bound for the same reason: it is a
 * man folded over his knees, head down. Measured on the first export
 * (7 Oct): every head within ±25 but two, `demo_squad`'s demo_b at +39.6 and
 * `yahalom_squad`'s yah_b at +28.4 -- both kneel-aim figures whose aimed head
 * was already pitched to the stock before the fold. A 105° fold read +146 to
 * +180 on the same heads, the face past straight down and looking back
 * between the knees, and this bound refused it.
 */
const FACE_MEAN_DOWN_DEG = 90;

/**
 * And the SPREAD, which is a separate defect and needs its own bound.
 * `meanDeg` is a circular mean, so a clip whose bearing sweeps most of a
 * circle averages to something numerically unstable and nearly meaningless --
 * `meshy_soldier`'s broken `idle` swept +23 to −159, a spread of ~182, and
 * its mean moved 7.8° purely from switching to the circular mean while every
 * non-sweeping clip moved under 0.002°. A mean-only gate can pass a figure
 * spinning on the spot. Widest shipped reading in the gated set:
 * `farm_worker`'s `idle` at 14.5, then `inf_squad`'s `move` at 10.0.
 */
const FACE_SPREAD_DEG = 25;

/**
 * Head readings that fail the facing bars for a REAL defect, each named with its reading and a demotion (the row must
 * still fail, or the entry is deleted). Not a widened bar: every other row keeps FACE_MEAN_DEG / FACE_SPREAD_DEG.
 */
const FACING_OPEN_DEFECT: Readonly<Record<string, string>> = {
  // GH-746 Meshy pilot: the four inf_squad rows that stood here (fire 30.1-34.1 deg, the 22 deg cheek tilt; f2's 26.0 deg
  // kneelOut sweep) left on 9 Nov with the tilt back to 12 deg and the pocket at 0.05: fire reads 20.2-22.7, kneelOut inside.
  // GH-826 unit 1 (13 Nov 2026), the same class on the Combat Engineers' tall man: his cheek weld turns the face 27.1 deg
  // off the line of fire (the bar is 25; the pilot's rows read 30-34 before their fix). Named, with its reading (re-read
  // on the round-2 bytes, the pocket at 0.06: 27.1 still).
  'demo_squad.glb fire demo_a_head': 'the cheek weld on the grafted stock turns demo_a\'s face 27.1 deg off his line of fire in `fire`',
};

/**
 * Below this lever the bearing is noise and is not asserted -- see
 * `FigureFacing.leverM`.
 *
 * This excludes exactly one figure in the tree and it excludes her BY NUMBER:
 * `civilian_woman` reads 0.0089 m on `idle` and 0.0073 on `move`, where the
 * next shortest gated reading is `civilian_child`'s 0.0461 and the rest of
 * the roster sits at 0.05-0.58. At 16 mm in bind pose her face vertices sit
 * almost symmetrically around her own head joint, and she measures a **78.7°
 * spread on a STANDING idle** against the child's 10.8 on the same instrument
 * and the same kind of clip -- while her rig's own marker reads that idle at
 * −3.8 with a spread of 5.8.
 *
 * The alternative -- widening `FACE_SPREAD_DEG` to 80 so she fits -- would
 * take the band past every defect it exists to catch. The other alternative,
 * switching this whole gate to the `headfront` marker, silently drops all
 * fifteen `kit.py` files, which carry no such marker and whose head bone is a
 * VERTICAL segment with no ground bearing at all.
 *
 * 0.03 sits in the 0.0089-to-0.0461 gap: 3.4x above her worst and 1.5x below
 * everything else.
 */
const FACE_LEVER_FLOOR_M = 0.03;

/**
 * Files and clips where the head is not meant to be on the axis at all, with
 * the measurement behind each. Same rule as `GAIT_EXEMPT`: named, reasoned,
 * printed, and asserted against the bytes rather than trusted.
 */
export const FACING_EXEMPT: Readonly<Record<string, string>> = {
  // Unit polish (14 Oct, `motion/crew-fire.ts`): a crew-served `fire` turns
  // heads OFF the axis on purpose -- away from the Kornet's backblast, away
  // from the mortar's muzzle blast. Read before exempting: atgm_crew1 spread
  // 43.0 deg (his 35 deg turn away and back); emtr_crew0 spread 31.0 (30 deg
  // right); emtr_crew1 mean 38.7 (40 deg left, held through the duck). The
  // ATGM gunner reads 3 deg (his jolt across the sight) and passed.
  'atgm_cell.glb fire': 'the assistant turns his head 35 deg away from the backblast (spread 43.0)',
  'mortar_crew.glb fire': 'both men duck and turn 30-40 deg away from the muzzle blast (spread 31.0, mean 38.7)',
  // The Mortar + Spike uplift (20 Nov 2026, `motion/mortar-crew.ts`): the 60 mm crew kneel TURNED to their work -- the
  // gunner 40 deg right to the sight and the crank, the assistant gunner 70 deg left facing the tube, the bearer 35 deg
  // left to him -- and in `fire` they duck and turn away from the blast as well. Read before exempting: idle mean 38.2 /
  // 71.0 / 37.0 deg, fire 26.2 / 49.0 / 31.3. `pinned` folds the same men forward and reads inside the bar.
  'mortar_team.glb idle': 'the crew kneel turned 35-70 deg to the tube, the sight and the hand-off (mean 38.2 / 71.0 / 37.0)',
  'mortar_team.glb fire': 'as idle, ducking and turning from the blast (mean 26.2 / 49.0 / 31.3)',
  // GH-709 Phase 7 (22 Oct): the Zaron loader ducks and turns 35 deg (head)
  // and 10 (spine) right, away from the launch on his left -- the atgm_cell
  // assistant's table, read before exempting: nl_load spread 41.6 deg.
  'at_nlos_team.glb fire': 'the loader ducks and turns his head 35 deg away from the launch (spread 41.6)',
  'moto_rpg.glb':
    'a pillion rig: its `face` role binds entirely to `rid_seat`, `pas_seat` and two death ' +
    'roots, so it carries no head joint. Correct as built; `measureFacing` raises on it.',
};

/**
 * File/clips whose head PANS by design, gated as a pan rather than exempted
 * (GH-709 Phase 8). The robot's standing "alive" cue is its sensor head
 * sweeping +-25 deg on a 4 s loop (rig.py `DOG_HEAD_PAN_RAD`, approved spec
 * §3.3); `pinned` is the motion pass's copy of `idle`. Such a head must still
 * face the body axis ON AVERAGE -- circular mean within `PAN_MEAN_TOL_DEG` of 0
 * -- and sweep the designed arc: spread `2 x panDeg` within `PAN_SPREAD_TOL_DEG`.
 * Read 22 Oct: mean 0.000, extremes -24.86 / +24.86 (40 samples miss the sine's
 * peak by 0.14 deg), spread 49.73. Tolerances, stated: 5 deg on the mean (a
 * fifth of the standing gate's 25 deg, which the pan alone would fill); 5 deg on
 * the spread (a tenth of the arc, so a pan halved to +-12.5 or widened to +-30
 * reads red). `move` carries no pan and stays under the ordinary gate.
 */
const FACING_PAN: Readonly<Record<string, { readonly panDeg: number }>> = {
  'ugv_recon_dog.glb idle': { panDeg: 25 },
  'ugv_recon_dog.glb pinned': { panDeg: 25 },
};
const PAN_MEAN_TOL_DEG = 5;
const PAN_SPREAD_TOL_DEG = 5;

interface FacingRow {
  readonly file: string;
  readonly clip: string;
  readonly joint: string;
  readonly meanDeg: number;
  readonly spreadDeg: number;
  readonly leverM: number;
}

/**
 * Every figure of every non-corpse clip that is actually readable, plus the
 * three reasons a figure-clip is not. Built once.
 *
 * The three skip lists are kept APART rather than pooled, and that is not
 * tidiness. **`hiddenInClip` and the lever floor overlap completely on
 * today's art**: a joint keyed to zero scale skins its own vertices onto a
 * point, so its lever is a literal 0.0000 and the floor would catch every
 * hidden figure even if the flag did not exist -- measured, by deleting the
 * flag's own branch and re-running, which changed nothing at all. Two checks
 * that agree by arithmetic are one check, and the way to keep the second one
 * load-bearing is to PIN what it classifies rather than to trust that it
 * classifies anything. `hidden` and `shortLever` are therefore asserted
 * member by member below.
 */
function facingSweep(): {
  rows: FacingRow[];
  exempted: string[];
  hidden: string[];
  shortLever: string[];
} {
  const rows: FacingRow[] = [];
  const exempted: string[] = [];
  const hidden: string[] = [];
  const shortLever: string[] = [];
  for (const rig of RIGS) {
    for (const clip of rig.clips) {
      // Corpses go through `exempted` rather than a bare `continue`, so that
      // the one exemption class the passing path never printed now prints
      // like every other one. A reader of the log should not have to know
      // that `wreck` was skipped somewhere above the table.
      if (CORPSE_CLIPS.has(clip) || FALL_CLIPS.has(clip)) {
        exempted.push(`${rig.file} ${clip} (${CORPSE_CLIPS.has(clip) ? 'corpse' : 'fall'})`);
        continue;
      }
      if (FACING_EXEMPT[rig.file] || FACING_EXEMPT[`${rig.file} ${clip}`]) {
        exempted.push(`${rig.file} ${clip}`);
        continue;
      }
      const figs = measureFacing(rig.path, clip);
      expect(figs.length, `${rig.file} ${clip}: figures`).toBeGreaterThan(0);
      for (const f of figs) {
        if (f.hiddenInClip) {
          hidden.push(`${rig.file} ${clip} ${f.joint}`);
          continue;
        }
        if (f.leverM < FACE_LEVER_FLOOR_M) {
          shortLever.push(`${rig.file} ${clip} ${f.joint} ${f.leverM.toFixed(4)}`);
          continue;
        }
        rows.push({
          file: rig.file,
          clip,
          joint: f.joint,
          meanDeg: f.meanDeg,
          spreadDeg: f.maxDeg - f.minDeg,
          leverM: f.leverM,
        });
      }
    }
  }
  return { rows, exempted, hidden, shortLever };
}

describe('mesh unit facing -- the sweep over every rigged type and clip', () => {
  const { rows, exempted, hidden, shortLever } = facingSweep();

  it('reads a known population, and says what it did not read', () => {
    // 89 readable figure-clips, counted 2026-09-16: six each from
    // `demo_squad`, `militia_cell`, `rpg_team`, `charge_squad`, `breach_team`
    // and now `at_team` (which gained a `fire` clip this pass -- it had four
    // rows and has six), four each from `atgm_cell` and `mortar_crew`, two
    // from `digger_crew`, fifteen each from `meshy_soldier` and
    // `sarim_rifles`, three from `meshy_mortar_team`'s `down`, and ten across
    // the civilians. A literal, because "more than zero" is what let
    // `measureFacing` return `[]` for all four civilians through two tasks
    // and a review while every caller's `for` loop passed in 0 ms.
    // B2 (2026-09-30) adds twelve: manpad_team six, recoilless_team six.
    // E5 (2026-10-01) adds nine: recon_zikit's three heads over idle, fire and move.
    // 2026-10-05: + 36, every visible head of the sixteen new `moveFire` clips;
    // + 8 more on `down`, where the three captured teams crouch on their
    // living bodies (the capture's own `down`) instead of the corpse.
    // 158 until the motion pass (5 Oct) added kneel/kneelIn/kneelOut to eight
    // files: 48 more rows, one per visible figure per new clip.
    // spike-walk (6 Oct): + 6, at_team's two men over its new kneel clips;
    // + 9, recon_zikit's three over its own.
    // Pass C2/C4 (7 Oct): + 30, every visible, readable head of the new
    // `pinned` clip on seventeen files (35 visible figures, five of them
    // thrown away for a short lever below).
    // Field Works Task 12.4 (21 Oct): + 2, demo_squad's two men over its new `work`.
    // GH-707 P2 (22 Oct): + 18, inf_medic_squad's two men over its 9 headed clips.
    // GH-709 Phase 8: + 3, the robot's sensor head on `move`, `idle` and
    // `pinned` (the last two gated as a designed pan, FACING_PAN; its `down` is
    // hidden). Phase 3: + 24, inf_grenadier's three men over eight clips; Phase 7: + 12,
    // at_nlos_team (its `fire` is exempt above). Was 253.
    // GH-707 P2 (22 Oct): + 18, inf_medic_squad's two men over its 9 headed clips.
    // GH-826 step 2 (1 Nov): + 3, inf_squad's three pinned heads: its neck takes none of the huddle's fold (`MotionTeam.pinnedFold`,
    // so the NVG tubes clear the support hand), the face sits forward of the head joint again, and a bearing can be read.
    // GH-746 Meshy pilot (9 Nov): - 6, inf_squad's move and moveFire heads now read under the lever floor (listed by
    // name in the short-lever test below): the skinned figure's head joint sits over its own face in the run's lean.
    // GH-746 round 3 (9 Nov): + 3, inf_squad's moveFire heads read again (the rest carry walks moveFire upright).
    // GH-826 unit 1 (13 Nov 2026): - 4. The skinned Combat Engineers: six of their heads read under the lever floor (listed
    // by name in the short-lever test below), and both men crouch alive on `down` (the capture's) instead of the corpse: + 2.
    // GH-826 unit "Yahalom" (17 Nov 2026): - 7. The skinned Yahalom Engineers (the Combat Engineers' body): seven of their
    // heads read under the lever floor (listed by name in the short-lever test below). The `work` kneeler `yah_ak` is gone
    // and `yah_a` kneels in `work` himself: one row for one row.
    // The Mortar + Spike uplift (20 Nov 2026): - 3 net. The skinned crew's three heads read in move, moveFire, pinned
    // and down (they fall on their living bodies, as the Rifle Squad); idle and fire are exempt above (FACING_EXEMPT:
    // turned to the work); the B7 file's rows (the No.3 and the kneelers' walkers) are gone.
    expect(rows).toHaveLength(296); // B7: 21 GLBs, every one with a face mesh now
    // WHICH files, by name -- not `not.toContain('sniper_team.glb')`, which
    // could never fail: an un-exempted `sniper_team` makes `measureFacing`
    // THROW rather than produce a row, so the absence it asserts is
    // guaranteed by something other than the thing being tested.
    const files = new Set(rows.map((r) => r.file));
    expect([...files].sort()).toEqual([
      'at_nlos_team.glb',
      'at_team.glb',
      'atgm_cell.glb',
      'breach_team.glb',
      'charge_squad.glb',
      'civilians/civilian_child.glb',
      'civilians/civilian_woman.glb',
      'civilians/farm_worker.glb',
      'civilians/office_worker.glb',
      'demo_squad.glb',
      'digger_crew.glb',
      'inf_grenadier.glb',
      'inf_medic_squad.glb',
      'inf_squad.glb',
      'manpad_team.glb',
      'militia_cell.glb',
      'mortar_crew.glb',
      'mortar_team.glb',
      'recoilless_team.glb',
      'recon_zikit.glb',
      'rpg_team.glb',
      'sarim_rifles.glb',
      'sniper_team.glb',
      'ugv_recon_dog.glb',
      'yahalom_squad.glb',
    ]);
    console.log(
      `mesh facing: ${rows.length} figure-clips gated across ${files.size} GLBs.\n` +
        `not read -- named exemption (${exempted.length}): ${exempted.join(', ')}\n` +
        `not read -- scaled out of the clip (${hidden.length}): ${hidden.join(', ')}\n` +
        `not read -- lever under ${FACE_LEVER_FLOOR_M} m (${shortLever.length}): ` +
        `${shortLever.join(', ')}\n` +
        `named exemptions --\n` +
        Object.entries(FACING_EXEMPT)
          .map(([k, why]) => `  ${k}: ${why}`)
          .join('\n')
    );
  });

  it('the figures scaled out of their clip are exactly the ones that should be', () => {
    // `hiddenInClip` is a CLASSIFICATION, and this is what keeps it
    // load-bearing -- see `facingSweep`'s own note on why deleting the flag
    // changes nothing on today's art. Every `rig.py` team hides its living
    // root during `down` (the prone `death_root` takes over), and
    // `meshy_mortar_team` hides its whole kneeling tableau during `move`.
    // A figure that STOPS being hidden, or starts, is a change to how a rig
    // switches posture and must be looked at rather than absorbed.
    //
    // Task 10 adds a THIRD root per crew-served figure -- the mortar-team
    // precedent named above, now real rather than borrowed: `atgm_cell` and
    // `mortar_crew` (two figures each) and `digger_crew` (one) each carry a
    // standing walker root that is scaled to zero everywhere but `move`, so
    // each of their figures is hidden on TWO clips rather than one -- the
    // deployed root on `move` (where the walker takes over) and the walker
    // root on every OTHER clip (`idle`, and `down`, on top of the deployed
    // root the death posture already hid there). That is why `atgm_cell.glb
    // down` and `mortar_crew.glb down` -- two figures apiece -- read FOUR
    // hidden entries rather than two: the deployed root x2 plus the walker
    // root x2, both hidden at once once a figure is dead. Measured
    // 2026-09-17 off the shipped bytes.
    expect(hidden.map((h) => h.replace(/ \w+$/, '')).sort()).toEqual([
      // The motion pass (5 Oct): the kneel clips hide what `idle` hides --
      // the MANPAD spotter's walker, and yahalom's `work` kneeler.
      // 2026-10-05: inf_squad, sarim_rifles and yah_a/yah_b are no longer
      // hidden on `down` -- they crouch there alive (the capture's `down`);
      // only yahalom's `work` kneeler (yah_ak) still is.
      // Pass C2/C4 (7 Oct): `pinned` hides what its base clip hides -- the
      // crews' walkers (kneel/idle-based), the sniper's living roots (he is
      // drawn prone on his death roots, as in idle), manpad's spotter walker
      // and yahalom's work kneeler.
      // GH-826 unit "Yahalom" (17 Nov 2026): the kneeler `yah_ak` is gone (ten rows: it was hidden in every clip but
      // `work`, where `yah_a` was): a skinned body kneels by itself, so no Yahalom figure is scaled out of any clip.
      'at_nlos_team.glb down',
      'at_nlos_team.glb down',
      'at_nlos_team.glb down',
      'at_nlos_team.glb down',
      'at_nlos_team.glb down',
      'at_nlos_team.glb idle',
      'at_nlos_team.glb idle',
      'at_nlos_team.glb move',
      'at_nlos_team.glb move',
      'at_nlos_team.glb moveFire',
      'at_nlos_team.glb moveFire',
      'at_nlos_team.glb pinned',
      'at_nlos_team.glb pinned',
      // (at_team left on 22 Dec 2026, GH-2955: the saved man's skinned body dies on its own bones, as the captured teams do)
      'atgm_cell.glb down',
      'atgm_cell.glb down',
      'atgm_cell.glb down',
      'atgm_cell.glb down',
      'atgm_cell.glb idle',
      'atgm_cell.glb idle',
      'atgm_cell.glb move',
      'atgm_cell.glb move',
      'atgm_cell.glb moveFire',
      'atgm_cell.glb moveFire',
      'atgm_cell.glb pinned',
      'atgm_cell.glb pinned',
      'breach_team.glb down',
      'breach_team.glb down',
      'charge_squad.glb down',
      'charge_squad.glb down',
      // (demo_squad left on 13 Nov, GH-826 unit 1: the skinned body crouches alive on `down`, as the captured teams do)
      'digger_crew.glb down',
      'digger_crew.glb down',
      'digger_crew.glb idle',
      'digger_crew.glb move',
      'digger_crew.glb pinned',
      // GH-707 P2: both medics, hidden on `down` (the corpses show).
      'inf_medic_squad.glb down',
      'inf_medic_squad.glb down',
      'manpad_team.glb down',
      'manpad_team.glb down',
      'manpad_team.glb down',
      'manpad_team.glb fire',
      'manpad_team.glb idle',
      'manpad_team.glb kneel',
      'manpad_team.glb kneelIn',
      'manpad_team.glb kneelOut',
      'manpad_team.glb move',
      'manpad_team.glb moveFire',
      'manpad_team.glb pinned',
      'militia_cell.glb down',
      'militia_cell.glb down',
      'mortar_crew.glb down',
      'mortar_crew.glb down',
      'mortar_crew.glb down',
      'mortar_crew.glb down',
      'mortar_crew.glb idle',
      'mortar_crew.glb idle',
      'mortar_crew.glb move',
      'mortar_crew.glb move',
      'mortar_crew.glb moveFire',
      'mortar_crew.glb moveFire',
      'mortar_crew.glb pinned',
      'mortar_crew.glb pinned',
      // (mortar_team left 20 Nov 2026, the Mortar + Spike uplift: no twins to hide, and its three skinned men fall on their
      // living bodies in `down`, as the Rifle Squad's do)
      'recoilless_team.glb down',
      'recoilless_team.glb down',
      'recoilless_team.glb down',
      'recoilless_team.glb down',
      'recoilless_team.glb fire',
      'recoilless_team.glb fire',
      'recoilless_team.glb idle',
      'recoilless_team.glb idle',
      'recoilless_team.glb move',
      'recoilless_team.glb move',
      'recoilless_team.glb moveFire',
      'recoilless_team.glb moveFire',
      'recoilless_team.glb pinned',
      'recoilless_team.glb pinned',
      'recon_zikit.glb down',
      'recon_zikit.glb down',
      'recon_zikit.glb down',
      'rpg_team.glb down',
      'rpg_team.glb down',
      'sniper_team.glb down',
      'sniper_team.glb down',
      'sniper_team.glb fire',
      'sniper_team.glb fire',
      'sniper_team.glb idle',
      'sniper_team.glb idle',
      'sniper_team.glb pinned',
      'sniper_team.glb pinned',
      // GH-709 Phase 8: the robot's living root is scaled out on `down`, where
      // its collapsed `dog_death_root` copy takes over.
      'ugv_recon_dog.glb down',
    ]);
  });

  // Pass C2/C4: and the pinned heads folded so far over that the face sits
  // above the head joint in the ground plane and no bearing can be read off
  // it -- the four rifle-holders whose aim already pitched the head to the
  // stock. The rest of their teams' pinned heads read, and are gated.
  it('the readings thrown away for a short lever are exactly civilian_woman’s two, and the pinned heads folded over', () => {
    // The `civilian_woman` exclusion, asserted rather than commented. If any
    // other figure ever falls under the floor the gate says so by name; if
    // HER lever is ever fixed (the marker-bone route, or a `face` role that
    // is not symmetric about the joint) these two rows come back and this
    // line goes red, which is the reminder to gate her.
    expect(shortLever).toEqual([
      // GH-826 unit 1 (13 Nov 2026): the skinned Combat Engineers, the Rifle Squad's open coverage gap on a second body, and
      // wider on it. Their head joint is the chin measured on the sculpt and the face stands almost over it: the leader
      // (the body 8 % wider, 1.74 m) reads under the floor in every aimed clip, and both men in the run. Not a pass:
      // these six heads' facing is unread.
      'demo_squad.glb fire demo_b_head 0.0243',
      'demo_squad.glb move demo_a_head 0.0048',
      'demo_squad.glb move demo_b_head 0.0051',
      'demo_squad.glb moveFire demo_b_head 0.0202',
      'demo_squad.glb kneel demo_b_head 0.0228',
      'demo_squad.glb work demo_b_head 0.0228',
      // (at_team's observer is that f1, 1.76 m tall, since GH-2955: the same gap, his head only; the gunner's reads)
      'at_team.glb move at_spot_head 0.0272',
      'at_team.glb moveFire at_spot_head 0.0272',
      'rpg_team.glb pinned rpg_load_head 0.0227',
      // GH-746 Meshy pilot (9 Nov): the skinned Rifle Squad's head joint was measured on the sculpt (the chin, 1.448 m on
      // f1) and the run leans the head forward over it, so the face's centroid sits 1-3 cm from the joint in the ground
      // plane in move and moveFire (it reads 7.9-8.1 cm in idle, 8-9 in fire): no bearing to read. An OPEN coverage
      // gap, not a pass: these six heads' facing is unread until the instrument reads a bone axis on a skinned figure.
      'inf_squad.glb move f0_head 0.0263',
      'inf_squad.glb move f1_head 0.0272',
      'inf_squad.glb move f2_head 0.0286',
      // (the three moveFire heads left this list on 9 Nov, round 3: walked upright, their faces are read and gated)
      // GH-826 unit "Yahalom" (17 Nov 2026): the same body as the Combat Engineers', so the same open coverage gap, on
      // seven heads here: the leader yah_a (the body 6 % wider) in idle and every aimed clip, both men in the run, and
      // yah_b at the low ready. Not a pass: these seven heads' facing is unread.
      'yahalom_squad.glb fire yah_a_head 0.0221',
      'yahalom_squad.glb idle yah_a_head 0.0172',
      'yahalom_squad.glb idle yah_b_head 0.0177',
      'yahalom_squad.glb move yah_a_head 0.0052',
      'yahalom_squad.glb move yah_b_head 0.0044',
      'yahalom_squad.glb moveFire yah_a_head 0.0191',
      'yahalom_squad.glb kneel yah_a_head 0.0223',
      'inf_grenadier.glb pinned gre0_head 0.0231',
      'inf_grenadier.glb pinned gre1_head 0.0206',
      'inf_grenadier.glb pinned gre2_head 0.0278',
      'recon_zikit.glb pinned zk_rifle_head 0.0149',
      'civilians/civilian_woman.glb idle Head 0.0089',
      'civilians/civilian_woman.glb move Head 0.0073',
      // GH-707 P2 (22 Oct): the medics' pinned heads fold over like the other rifle-holders'.
      'inf_medic_squad.glb pinned med_a_head 0.0192',
      'inf_medic_squad.glb pinned med_b_head 0.0229',
    ]);
  });

  it('every designed pan names a row this sweep really reads', () => {
    // Without this a mistyped FACING_PAN key would gate nothing as a pan.
    for (const k of Object.keys(FACING_PAN)) {
      expect(rows.some((r) => `${r.file} ${r.clip}` === k), `FACING_PAN "${k}": no row`).toBe(true);
    }
  });

  it('every open facing defect names a row this sweep really reads', () => {
    for (const k of Object.keys(FACING_OPEN_DEFECT)) {
      expect(rows.some((r) => `${r.file} ${r.clip} ${r.joint}` === k), `FACING_OPEN_DEFECT "${k}": no row`).toBe(true);
      expect(FACING_OPEN_DEFECT[k].length, 'a reason, not a name').toBeGreaterThan(20);
    }
  });

  it.each(rows.map((r) => [`${r.file} ${r.clip} ${r.joint}`, r] as const))(
    '%s faces the way it travels',
    (_label, row) => {
      if (_label in FACING_OPEN_DEFECT) {
        // the demotion: once the defect is fixed this goes red, and the entry is deleted
        const ceiling = row.clip === 'moveFire' ? FACE_MEAN_MOVEFIRE_DEG : FACE_MEAN_DEG;
        expect(Math.abs(row.meanDeg) >= ceiling || row.spreadDeg >= FACE_SPREAD_DEG,
          `${_label}: reads ${row.meanDeg.toFixed(1)} mean, ${row.spreadDeg.toFixed(1)} spread, inside the bars: delete its FACING_OPEN_DEFECT entry`).toBe(true);
        return;
      }
      const pan = FACING_PAN[`${row.file} ${row.clip}`];
      if (pan) {
        expect(Math.abs(row.meanDeg), `${_label}: pan centre (circular mean)`).toBeLessThan(PAN_MEAN_TOL_DEG);
        expect(Math.abs(row.spreadDeg - 2 * pan.panDeg), `${_label}: pan arc ${row.spreadDeg.toFixed(2)} deg`).toBeLessThan(
          PAN_SPREAD_TOL_DEG
        );
        return;
      }
      const ceiling =
        row.clip === 'down' || row.clip === 'pinned'
          ? FACE_MEAN_DOWN_DEG
          : row.clip === 'moveFire'
            ? FACE_MEAN_MOVEFIRE_DEG
            : FACE_MEAN_DEG;
      expect(Math.abs(row.meanDeg), `${_label}: mean`).toBeLessThan(ceiling);
      expect(row.spreadDeg, `${_label}: spread`).toBeLessThan(FACE_SPREAD_DEG);
    }
  );

});


/**
 * The Spike's two elevations (spike-walk, 6 Oct), as its weapon bone's cloud
 * reads them, measured on the bytes. Aimed, it is the importer's own seat
 * beside the cheek, kept exactly: the bore is level, but the cloud carries
 * the command-launch unit, pistol grip and handle, which tilt its principal
 * axis to -2.51 (fire, moveFire and kneel alike, to 0.0002). Carried, the
 * hold turned that axis onto CARRY_ELEVATION_DEG.spike: -15.00 on every sample
 * of idle and move. GH-1847 (the lead, 28 Nov): the Spike lies on the right
 * shoulder and the carry is that seat turned 8 deg muzzle-up about the shoulder
 * top, carried with the torso (hold.ts `SPIKE_CARRY`), so it rides the idle's
 * own sway: the cloud reads 2.98 there (8 up, less the cloud's own tilt and the
 * idle's lean). Aimed, the bore is still level, riding the shoulder; the cloud
 * now carries the side CLU and the grip and handle of the right shoulder, which
 * tilt it to -4.99 (fire, moveFire and kneel alike). Carried with the torso, the
 * aim had read -9..-6.5 / -19..-16 / -13..-9: this pin is what caught it. Seat B (the lead, 29 Nov: the Spike slid
 * 0.40 m back to rest on the shoulder by its own underside, the CLU 0.04 wider) moves the cloud's centre back past the
 * grip and handle: aimed it reads -6.14 (was -5.02 on 573a9aa48), carried 1.85 (was 2.98); re-pinned on the new bytes.
 * The shoulder re-cut (30 Nov: the joint at the humeral head, the support handle kept at seat B's foot, the rest solved
 * on the aiming arm's own cap, the bore 3 mm higher): aimed -6.19, carried 1.81; re-pinned. The forward seat (the lead,
 * 30 Nov, "B, further forward": the Spike 0.15 m forward, SPIKE_REAR_BEHIND 0.35, its rear housing on the shoulder and
 * the bore 7 cm higher) brings the cloud's centre forward past the grip and handle, whose drop under the bore now tilts
 * its axis further nose-down: aimed -6.59, carried 1.41; re-pinned. The bore itself is level as before.
 */
// GH-2955 (22 Dec 2026): the code-built Spike on `at_fire_spike` (the canister and the CLU alone; the grips and the tripod
// ride their own bones). Level on its tripod the cloud reads -0.56 (the CLU hangs under the front half); on the shoulder,
// its bore 1.41 up, 0.84-0.85. The Meshy Spike's pins were -6.59 and 1.41.
const AIM_SPIKE_DEG = -0.56;
const SPIKE_CARRY_DEG = 1.41;

/**
 * GH-826 step 2: the Rifle Squad's carbine is the reshaped `kdf_carbine` part (raked pistol grip, guard, magazine), and
 * `measureWeaponAxis` reads a cloud's first principal component, which that shape drags 5.87 degrees above the bore.
 * The bore itself is level in `fire` and 30 degrees down at low ready (hold.ts, unchanged); every inf_squad reading
 * therefore carries this offset, in every clip. The number is a LITERAL, and the test below reads it off the part's own
 * bytes, so a re-shaped carbine cannot move it unnoticed.
 */
const HANDS_CARBINE_AXIS_BIAS_DEG = 5.87;

describe('GH-826: the carbine axis bias is the part\'s own', () => {
  it('HANDS_CARBINE_AXIS_BIAS_DEG equals the reshaped part\'s principal-axis elevation, read off its bytes', () => {
    expect(Math.abs(pcaElevationDeg(`${REPO}art/parts/kdf_carbine/kdf_carbine.glb`) - HANDS_CARBINE_AXIS_BIAS_DEG)).toBeLessThan(0.05);
  });
});

const WEAPON_RIGS: readonly {
  readonly file: string;
  readonly role: string;
  readonly joint: RegExp;
  readonly figures: number;
  readonly clips: readonly string[];
  /** Since the motion pass (5 Oct): the weapon rides its own `*_weapon` bone,
   *  PLACED by the hold, and an aimed clip holds it at this elevation --
   *  absolute, because the carry it is drawn from (`idle`) is a low ready 30
   *  deg down, which an aim is supposed to leave. Absent on the rig.py
   *  launchers the pass leaves on the forearm, which keep the drift rule. */
  readonly aimDeg?: number | Readonly<Record<string, number>>;
}[] = [
  // The motion pass's held weapons (`tools/src/meshes/motion/hold.ts`): every
  // aimed clip -- `fire`, `moveFire` where the file has one, and `kneel`.
  // GH-746 Meshy pilot (9 Nov): Meshy's own gun, not kdf_carbine, so not HANDS_CARBINE_AXIS_BIAS_DEG. Its cloud's
  // principal axis sits 3.65 / 4.28 / 4.86 deg above the level bore per body (the bodies are anisotropic scalings of
  // one sculpt, so the same gun's shape tilts differently), read on the bytes: per joint, literals.
  { file: 'inf_squad.glb', role: 'weapon', joint: /_weapon$/, figures: 3, clips: ['fire', 'moveFire', 'kneel'], aimDeg: { f0_weapon: 0.82, f1_weapon: 3.9, f2_weapon: 4.2 } }, // re-read 9 Nov round 3 (moveFire upright, fists by weight); round 2 5.6 / 6.17 / 1.04, before 3.65 / 4.28 / 4.86
  { file: 'sarim_rifles.glb', role: 'weapon', joint: /_weapon$/, figures: 3, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
  // GH-709 phase 3 (22 Oct): two revolving launchers and the leader's carbine,
  // every one a `rifle`-kind hold, so the same 0 deg aim and -30 deg low ready.
  { file: 'inf_grenadier.glb', role: 'weapon', joint: /_weapon$/, figures: 3, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
  { file: 'militia_cell.glb', role: 'weapon', joint: /_weapon$/, figures: 2, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
  // GH-826 unit "Yahalom" (17 Nov 2026): both men carry the Combat Engineers' body's carbine: per joint, read on the bytes.
  { file: 'yahalom_squad.glb', role: 'weapon', joint: /_weapon$/, figures: 2, clips: ['fire', 'moveFire', 'kneel'], aimDeg: { yah_a_weapon: 1.66, yah_b_weapon: 1.81 } },
  // GH-826 unit 1 (13 Nov 2026): both Combat Engineers carry Meshy's own carbine (with its grafted stock), as the Rifle Squad
  // does: per joint, read on the bytes.
  { file: 'demo_squad.glb', role: 'weapon', joint: /_weapon$/, figures: 2, clips: ['fire', 'moveFire', 'kneel'], aimDeg: { demo_a_weapon: 3.88, demo_b_weapon: 3.46 } },
  // GH-707 P2 (22 Oct): both medics carry the hold's kit carbine.
  { file: 'inf_medic_squad.glb', role: 'weapon', joint: /_weapon$/, figures: 2, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
  // (mortar_team left 20 Nov 2026, the Mortar + Spike uplift: its `fire` is the mortar's, and its three carbines hang on
  // their slings in front as sculpted -- no clip of the file aims one; `moveFire` is `move`, key for key.)
  // GH-709 Phase 7: the Zaron team's leader, mortar_team No.3's method -- the
  // launcher is `weapon` too but rides `prop`, so the joint names the man. In
  // `fire` he holds the hold's aim (crew-fire.ts keeps his first frame).
  { file: 'at_nlos_team.glb', role: 'weapon', joint: /^nl_lead_weapon$/, figures: 1, clips: ['fire', 'moveFire'], aimDeg: 0 },
  // rpg_team carries one of each: the loader's rifle and the gunner's RPG,
  // which aims 3 deg up on the shoulder. Per figure, so read separately.
  { file: 'rpg_team.glb', role: 'weapon', joint: /^rpg_load_weapon$/, figures: 1, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
  { file: 'rpg_team.glb', role: 'weapon', joint: /^rpg_fire_weapon$/, figures: 1, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 3 },
  // The MANPAD aims 35 deg up (it is carried near-vertical, 70, on `idle`).
  { file: 'manpad_team.glb', role: 'weapon', joint: /_weapon$/, figures: 1, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 35 },
  // One armed figure: `at_fire` holds the Spike (spike-walk, 6 Oct: on its
  // own weapon bone, carried low in idle/move and aimed level -- the
  // importer's seat -- in fire, moveFire and the kneel); `at_spot`'s carbine
  // (GH-1847) rides `at_spot_sling`, slung, never aimed: `mesh_spotter.test.ts`.
  // GH-2955 (22 Dec 2026): the code-built Spike rides `at_fire_spike` (the canister and the CLU; `at_fire_weapon` is now
  // the gunner's own carbine, hanging on its sling, never aimed: `at_team_refit.test.ts`). Level on its tripod in `kneel`
  // and `fire`, the two clips it is aimed in. NOT `moveFire`: the team fires from its tripod only (the lead's ruling), and
  // on the walk the launcher is CARRIED on his shoulder, riding his shoulders' own turn (its bearing sweeps 28 deg a stride;
  // held on his heading instead it came into his head, and his fists left the grips between keys: `motion/at-team.ts`).
  // (24 Dec 2026: the launcher is its own mesh, role `launcher`)
  { file: 'at_team.glb', role: 'launcher', joint: /^at_fire_spike$/, figures: 1, clips: ['fire', 'kneel'], aimDeg: AIM_SPIKE_DEG },
  // Not `moveFire`: the gunner walks on his D6 standing walker, and the
  // tube rides the kneeling body that walker stands in for -- scaled out of
  // every moving clip (measured: bearing 0.0, elevation 0.00, hidden).
  { file: 'recoilless_team.glb', role: 'weapon', joint: /_forearm_R$/, figures: 1, clips: ['fire'] },
  // spike-walk (6 Oct): the Zikit's rifle is the hold's now, aimed in the kneel too.
  { file: 'recon_zikit.glb', role: 'weapon', joint: /^zk_rifle_weapon$/, figures: 1, clips: ['fire', 'moveFire', 'kneel'], aimDeg: 0 },
];

/** An aimed clip's weapon may sit this far off its aim elevation (`aimDeg`).
 *  Measured 2026-10-05: every held weapon reads its aim to 0.05 deg on every
 *  sample; a hip-fired rifle (the checkpoint's finding) reads 5-10 deg, a
 *  carried one 30. */
const WEAPON_AIM_TOL_DEG = 3;

/**
 * Rigs with no gateable weapon axis, each with the measurement that says so.
 *
 * **`at_team` used to be the interesting entry here and is now gated.** It
 * read: *"it HAS a weapon cloud and a good one (96 vertices, 1.357 m), but no
 * `fire` clip at all, so there is no clip on which an aim is claimed."* That
 * was true and it was a defect rather than a property -- the team stood
 * motionless while a Spike launched, because `rig.py`'s `build_fire_clip`
 * only recognised a rifle. It has a `fire` clip now and is in `WEAPON_RIGS`.
 */
export const WEAPON_EXEMPT: Readonly<Record<string, string>> = {
  'atgm_cell.glb':
    'its launcher is `prop`, weighted to no arm bone. Since unit polish (14 Oct) it has a `fire` and its ' +
    'gunner\'s hands close on the grips by IK -- held by crew_on_gun.test.ts, not by an arm-bound axis',
  'mortar_crew.glb': 'as atgm_cell -- the mortar is `prop`; the gunner\'s inboard hand is on its handwheel (crew_on_gun.test.ts)',
  // The Mortar + Spike uplift (20 Nov 2026): the team fires the mortar (`prop`); no clip aims a carbine -- they hang on
  // their slings in front, as sculpted -- and the fists on the mortar, the rounds and the carried tube are held by the
  // object holds (`mesh_hand_holds.test.ts`, OBJECT_HOLDS).
  'mortar_team.glb':
    'the mortar is `prop`, and its three carbines hang on their slings in front, never aimed: the fists on the mortar, ' +
    'the rounds and the carried tube are read by mesh_hand_holds.test.ts (OBJECT_HOLDS)',
  'charge_squad.glb': 'carries a `charge`, not a weapon; no `weapon` role on the rig at all',
  'digger_crew.glb': 'a digger: `wood`, no `weapon` role, no `fire` clip',
  'sniper_team.glb':
    'B7 (2026-10-01): its standing carbine rides `spine` (WEAPON_ON_SPINE) and its prone ' +
    'rifle lies on each `death_root` beside the man; no `_forearm_R` owns a weapon vertex',
  'moto_rpg.glb': 'no arm bones; the launcher rides `m_launcher` off the machine',
  'breach_team.glb':
    'B5 (2026-10-01): the Meshy preview came with its carbine baked into one shell with the ' +
    'torso, held across the chest in the LEFT hand; it ships as a `weapon` piece on each ' +
    "man's `spine` (import_meshy_crew_team.py's WEAPON_ON_SPINE), no kit rifle beside it, " +
    'so no `_forearm_R` owns a weapon vertex and `fire` is a FIRE_ROOT_LEAN brace',
  'civilians/civilian_woman.glb': 'a civilian: `FORBIDDEN_ROLES` bans `weapon` outright',
  'civilians/office_worker.glb': 'a civilian',
  'civilians/farm_worker.glb': 'a civilian',
  'civilians/civilian_child.glb': 'a civilian',
  'ugv_recon_dog.glb': 'GH-709 Phase 8: an unarmed recon robot -- `weapons: []` in its unit JSON, no `weapon` role',
};

/**
 * The "is this actually a weapon?" floors, and they are ASSERTED on the gated
 * set rather than used to filter it -- a cloud that silently stops being a
 * rifle must red the gate, not drop out of it.
 *
 * Measured 2026-09-16. Gated clouds: `kit.py` `weapon` roles 96-204 vertices
 * spanning 0.932-1.407 m; Meshy `uniform`-on-`RightHand` 1223-3248 vertices
 * spanning 0.625-0.913 m. Rejected by these floors: the same rigs' own
 * `uniform` forearms (54 vertices, 0.227 m) and `yahalom_engineer`'s 8-vertex
 * 0.076 m fitting. 0.5 m sits in the 0.227-to-0.625 gap.
 */
const WEAPON_MIN_VERTICES = 50;
const WEAPON_MIN_EXTENT_M = 0.5;

/**
 * How far a weapon's own long axis may sit off the contract's `+X` on a clip
 * that AIMS, and how much it may wander over that clip.
 *
 * **Measured from geometry, never from a bone.** Task 2 gated this with the
 * firing hand's own bone direction as a proxy for the barrel, which was the
 * best thing available then and is systematically off: measured against the
 * first principal component of the real rifle cloud, 4.1° on `idle`, 4.2° on
 * `moveFire` and **7.6° on `fire`** -- so the shipped barrel sits at +8.7
 * where the proxy reports +1.14. A proxy wrong by a rig-dependent amount
 * cannot be shared across rigs, and it cannot catch a weapon bound to the
 * WRONG BONE, because it never looks at the weapon.
 *
 * These bounds are LITERAL and deliberately not derived from
 * `import_meshy_soldier.py`'s `CLIP_SEMANTICS`, which the tests above do read
 * out of that file. Those ceilings are for the PROXY and are numerically
 * different quantities; sharing them would be wrong in both directions.
 *
 * Measured on `fire`: the four kit teams −0.0° (mean spread 0.0-0.1),
 * `inf_squad` +8.7 / 4.8, `sarim_rifles` +13.0 / 7.8. On `moveFire`:
 * `inf_squad` +4.5 / 1.7, `sarim_rifles` +1.1 / 0.2. 20/15 is real margin
 * over +13.0 and squarely inside the defect class Task 2 falsified against --
 * an aim removed reads −36.65 and a clip bound backwards reads +143.
 */
const WEAPON_MEAN_DEG = 20;
const WEAPON_SPREAD_DEG = 15;

/**
 * How far a firing clip may lever its weapon off the ELEVATION the same
 * file's `idle` holds it at, degrees, across every sampled instant.
 *
 * ## The eighth time a defect lived in the dimension no gate was looking at
 *
 * `WEAPON_MEAN_DEG`/`WEAPON_SPREAD_DEG` are the ground-plane BEARING, and a
 * ground-plane projection is blind to elevation by construction. Every
 * `kit.py` rifleman's `fire` clip levered its rifle out of `kit.py`'s own
 * level carry to a mean of **+17.0 deg** with a peak of **+25.6**, held
 * there by a static `FIRE_SHOULDER + FIRE_ELBOW` for the whole clip -- and
 * read a bearing of **-0.0 with a spread of 0.0**, passing all 291
 * assertions this file then had. It was found by rendering `idle` and `fire`
 * side by side and looking at them.
 *
 * ## Why a DELTA against `idle` and not an absolute band
 *
 * Because one shipped weapon is supposed to point up. `rpg_team`'s launcher
 * is built at a 38 deg pitch (`rig._rpg_extras`) and reads +34.0 in every
 * clip, so any absolute band admitting it would admit a rifle at +25.6 as
 * well. The delta expresses the real rule -- *a firing clip must not move
 * the weapon off the aim the rest pose establishes* -- with no exception for
 * the RPG at all, and it cancels whatever systematic offset a given cloud's
 * principal axis carries.
 *
 * Measured 2026-09-16 after this pass, worst excursion from the same
 * figure's own `idle` mean:
 *
 *   militia_cell / demo_squad / breach_team / rpg_team's loader   3.37
 *   at_team's Spike                                               6.47
 *   rpg_team's RPG (idle +34.04, fire +37.33 [+34.06, +40.53])    6.49
 *
 * and the defect it refuses reads **23.17** (`militia_cell` at `FIRE_ELBOW =
 * 0.35`). 12 sits between 6.49 and 23.17 -- 1.85x the worst shipped, 0.52x
 * the defect, and close to the geometric midpoint of the gap (12.3).
 *
 * The two launchers are the widest because a launcher's brace is authored as
 * an impulse on three joints that compound (`rig.LAUNCH_SPINE`'s comment),
 * where a rifle's recoil is authored to nearly cancel at the barrel.
 */
const WEAPON_ELEVATION_DRIFT_DEG = 12;

/**
 * Files whose weapon cloud's ELEVATION is not the weapon's, with the
 * measurement that says so. The bearing half stays gated on both.
 *
 * Both are the Meshy bipeds, where the "weapon cloud" is `uniform` vertices
 * on `*_RightHand` rather than a `weapon` ROLE -- `classify_vertex_roles`
 * splits by base-colour texture and the rifle is the same olive as the
 * sleeve, so the cloud is hand-plus-forearm-plus-rifle. Its principal axis
 * is close enough to the barrel IN THE GROUND PLANE to gate (Task 7
 * reproduced three independently measured bearing offsets to a tenth of a
 * degree) and is not close at all in elevation:
 *
 *   `sarim_rifles` reads **-50.29 deg on a standing `idle`** -- a rifle
 *   carried across the chest is not pointing 50 degrees at the floor, and
 *   that pose is shipped, photographed and accepted.
 *   `meshy_soldier` reads +14.47 on `idle` and +14.65 on `moveFire`, the
 *   supplier's own authored run-and-shoot -- a carry and an aimed clip
 *   cannot share a barrel elevation, but a sleeve can.
 *
 * Closing this needs a `weapon` role on those two assets, which means
 * re-classifying a supplied Meshy bake by something other than base colour.
 * Recorded as a gap, not gated on a proxy that would be measuring a forearm.
 */
/**
 * What each gated figure's weapon sits at in `idle`, in degrees of elevation,
 * pinned per figure.
 *
 * **`WEAPON_ELEVATION_DRIFT_DEG` is a DELTA and therefore cannot see a rest
 * pose that is itself off-level.** Falsified rather than reasoned: pre-rotate
 * `militia_cell`'s spine by the same 25 deg in BOTH `idle` and `fire` and the
 * drift reads 3.364 and passes, on a rig carrying its rifle 22.5 deg at the
 * ground in every clip it has. The delta is still the right PRIMARY check --
 * needing no exception for `rpg_team`'s deliberately 38-deg launcher is the
 * tell -- and it needs this second, absolute half beside it.
 *
 * Per FIGURE rather than per file, because `rpg_team` carries one of each and
 * a file-level number could only be a range wide enough to admit both.
 * Measured 2026-09-16 on the shipped bytes; the `[min, max]` beside each is
 * the same figure's own breathing sweep, which is what sets the tolerance.
 */
const WEAPON_IDLE_ELEVATION_DEG: Readonly<Record<string, number>> = {
  // The motion pass (5 Oct): every held rifle's `idle` is the hold's low
  // ready, the muzzle 30 deg down and 15 across the body (hold.ts's
  // READY_PITCH_DEG). Before, these read 2.5-7.8: the level hip carry.
  // GH-746 Meshy pilot (9 Nov): the skinned figure's idle is its SCULPTED carry, not the hold's formula low ready
  // (hold.ts `restCarry`: at aim 0 the gun stays where Meshy sculpted it, the fists fused to it): Meshy's own 0.79 m
  // gun, butt at the right shoulder (z 1.36), muzzle at the left hip (z 0.81), measured on the bytes per body (f0 is
  // scaled 1.034 tall x 0.98 wide, f2 0.966 x 1.08, which tilts the same gun differently). The lead saw this idle on
  // 1 Nov ("idle good"). Was -30 + the kdf_carbine bias (-24.13) for the cut body.
  // Re-read 9 Nov after the real-size fists and forearms (the elbows and wrists moved; the gun did not): -43.51 / -41.38 /
  // -37.55 before.
  // Round 3 (9 Nov: the fists by hand weight, the firing fist 10 mm off the gun): -41.59 / -39.51 / -41.38 before.
  'inf_squad.glb f0_weapon': -46.35,
  'inf_squad.glb f1_weapon': -41.77,
  'inf_squad.glb f2_weapon': -38.22,
  'inf_grenadier.glb gre0_weapon': -30,
  'inf_grenadier.glb gre1_weapon': -30,
  'inf_grenadier.glb gre2_weapon': -30,
  'sarim_rifles.glb sar0_weapon': -30,
  'sarim_rifles.glb sar1_weapon': -30,
  'sarim_rifles.glb sar2_weapon': -30,
  'militia_cell.glb mil0_weapon': -30,
  'militia_cell.glb mil1_weapon': -30,
  // GH-826 unit "Yahalom" (17 Nov 2026): the sculpted low ready of the Combat Engineers' body, per scaling; was -30 on yah_b
  // (-10.57 and -11.57: the same sculpted carry on this team's own captured idle, a stand that leans further than the Sarim one)
  'yahalom_squad.glb yah_a_weapon': -10.57,
  'yahalom_squad.glb yah_b_weapon': -11.57,
  // GH-826 unit 1 (13 Nov 2026): Meshy's own low ready, carried as sculpted (a rest carry), per body; was -30 on demo_b
  'demo_squad.glb demo_a_weapon': -6.6,
  'demo_squad.glb demo_b_weapon': -5.76,
  'inf_medic_squad.glb med_a_weapon': -30, // GH-707 P2
  'inf_medic_squad.glb med_b_weapon': -30,
  'at_nlos_team.glb nl_lead_weapon': -30, // GH-709 Phase 7: the No.3's method
  'rpg_team.glb rpg_load_weapon': -30,
  // The tubes keep the importer's own carry (`_seat_launcher`) in `idle`:
  // the RPG on the shoulder at its 38 deg pitch, the MANPAD near-upright --
  // the motion pass only aims them. Read 2026-10-05: 37.91 and 78.54.
  'rpg_team.glb rpg_fire_weapon': 37.91,
  'manpad_team.glb mpd_fire_weapon': 78.54,
  // spike-walk (6 Oct): the Spike's `idle` was the hold's chest carry, 15 deg
  // muzzle-down; since GH-1847 it is shouldered, 8 deg up (SPIKE_CARRY_DEG above).
  // Before spike-walk, -0.8 on the forearm: the gunner knelt with it shouldered in every clip.
  'at_team.glb at_fire_spike': SPIKE_CARRY_DEG,
  // Pitch 0 as before; the pistol grip and support handle hang under the
  // front half of a short fat tube and tilt its cloud's axis 5.2 deg down.
  'recoilless_team.glb rcl_fire_forearm_R': -5.2, // [-7.24, -3.15]
  // spike-walk (6 Oct): the Zikit's rifle at the hold's low ready, as every
  // held rifle; before, 2.47 -- a level carry on the forearm.
  'recon_zikit.glb zk_rifle_weapon': -30,
};

/**
 * Tolerance on the pin above. 3 degrees is wider than any figure's own idle
 * sweep (the widest is 4.01 peak-to-peak, so +/-2.0 about its mean) and far
 * narrower than the 22.5 deg the falsification injects. Not a band the art
 * may wander in: every entry is the number its own bytes read today, so any
 * movement at all is a re-export to look at.
 */
const WEAPON_IDLE_ELEVATION_TOL_DEG = 3;

// B7 (2026-10-01): empty -- both entries named the supplied bipeds, replaced.
export const WEAPON_ELEVATION_EXEMPT: Readonly<Record<string, string>> = {};

describe('mesh unit weapons -- the axis measured from the weapon, not from a bone', () => {
  it('every rigged GLB either has a gated weapon axis or a stated reason', () => {
    const gated = new Set(WEAPON_RIGS.map((w) => w.file));
    const files = RIGS.map((r) => r.file);
    for (const f of files) {
      expect(
        gated.has(f) || f in WEAPON_EXEMPT,
        `${f}: gated for a weapon axis, or exempt with a reason`
      ).toBe(true);
    }
    expect(gated.size + Object.keys(WEAPON_EXEMPT).length).toBe(files.length);
    console.log(
      `mesh weapon: ${gated.size} of ${files.length} rigged GLBs gated; exempt --\n` +
        Object.entries(WEAPON_EXEMPT)
          .map(([k, why]) => `  ${k}: ${why}`)
          .join('\n')
    );
  });

  it.each(WEAPON_RIGS.flatMap((w) => w.clips.map((clip) => [w.file, clip, w] as const)))(
    '%s %s points its weapon where the unit is facing',
    (file, clip, spec) => {
      const axes = measureWeaponAxis(`${MESHES}${file}`, spec.role, clip, spec.joint);
      expect(axes, `${file} ${clip}: figures`).toHaveLength(spec.figures);
      for (const a of axes) {
        expect(a.hiddenInClip, `${file} ${clip} ${a.joint}`).toBe(false);
        // Asserted, not used as a filter: a cloud that stops being a rifle
        // must go red rather than quietly leave the gated set.
        expect(a.vertexCount, `${file} ${clip} ${a.joint}: cloud size`).toBeGreaterThan(
          WEAPON_MIN_VERTICES
        );
        expect(a.extentM, `${file} ${clip} ${a.joint}: cloud length`).toBeGreaterThan(
          WEAPON_MIN_EXTENT_M
        );
        expect(Math.abs(a.meanDeg), `${file} ${clip} ${a.joint}: mean`).toBeLessThan(
          WEAPON_MEAN_DEG
        );
        expect(a.maxDeg - a.minDeg, `${file} ${clip} ${a.joint}: spread`).toBeLessThan(
          WEAPON_SPREAD_DEG
        );
      }
    }
  );

  it('gates the elevation of every weapon cloud that IS a weapon, and names the rest', () => {
    const gated = WEAPON_RIGS.filter((w) => !(w.file in WEAPON_ELEVATION_EXEMPT));
    // Both directions, as `GAIT_EXEMPT` is: every exempted file must really
    // be one this sweep would otherwise read, and the two sets must partition
    // `WEAPON_RIGS`. Without this an exemption for a file that left
    // `WEAPON_RIGS` would sit here forever, unread and unfalsifiable.
    for (const file of Object.keys(WEAPON_ELEVATION_EXEMPT)) {
      expect(
        WEAPON_RIGS.map((w) => w.file),
        `${file}: exempt from the elevation half, so it must be gated on the bearing half`
      ).toContain(file);
      // DEMOTION, the same guard `GAIT_EXEMPT` and `GAIT_MULTIPLIER_OUTLIERS`
      // carry -- and it is not a formality: this branch's own sniper
      // demotion went red from the parent commit's version of this idea
      // before anyone touched the table. The exemption's stated reason is
      // that these two assets have no `weapon` ROLE, so the cloud being
      // measured is a sleeve. The named follow-up is to give them one, after
      // which this entry would sit here for ever and two of the three
      // most-seen rigs in the game would stay ungated in the dimension the
      // whole instrument was built for. So: the reason must still be true.
      const spec = WEAPON_RIGS.find((w) => w.file === file);
      expect(
        spec?.role,
        `${file}: exempt because its cloud is not a \`weapon\` role -- it now IS one, so the ` +
          `reason has expired. Delete the WEAPON_ELEVATION_EXEMPT entry and pin its idle ` +
          `elevation instead of widening anything.`
      ).not.toBe('weapon');
      expect(
        WEAPON_ELEVATION_EXEMPT[file].length,
        `${file}: a reason, not a name`
      ).toBeGreaterThan(20);
    }
    expect(gated.map((w) => w.file).sort()).toEqual([
      'at_nlos_team.glb',
      'at_team.glb',
      'demo_squad.glb',
      'inf_grenadier.glb',
      'inf_medic_squad.glb', // GH-707 P2
      'inf_squad.glb',
      'manpad_team.glb',
      'militia_cell.glb',
      'recoilless_team.glb',
      'recon_zikit.glb',
      'rpg_team.glb',
      'rpg_team.glb',
      'sarim_rifles.glb',
      'yahalom_squad.glb',
    ]);
    console.log(
      `mesh weapon elevation: ${gated.length} of ${WEAPON_RIGS.length} weapon rigs gated ` +
        `at ${WEAPON_ELEVATION_DRIFT_DEG} deg of drift from their own idle; exempt --\n` +
        Object.entries(WEAPON_ELEVATION_EXEMPT)
          .map(([k, why]) => `  ${k}: ${why}`)
          .join('\n')
    );
  });

  it.each(
    WEAPON_RIGS.filter((w) => !(w.file in WEAPON_ELEVATION_EXEMPT)).flatMap((w) =>
      w.clips.map((clip) => [w.file, clip, w] as const)
    )
  )(
    '%s %s holds the elevation its own idle holds, rather than levering the weapon off it',
    (file, clip, spec) => {
      const firing = measureWeaponAxis(`${MESHES}${file}`, spec.role, clip, spec.joint);
      const carried = measureWeaponAxis(`${MESHES}${file}`, spec.role, 'idle', spec.joint);
      expect(firing, `${file} ${clip}: figures`).toHaveLength(spec.figures);
      expect(carried, `${file} idle: figures`).toHaveLength(spec.figures);
      // Paired by joint name for `measureFacing`'s own reason: the two calls
      // build their lists from the same skin, so they agree today, and a
      // mispairing would be invisible in the result on a file whose figures
      // read alike.
      const byJoint = new Map(carried.map((c) => [c.joint, c]));
      expect(byJoint.size, `${file}: idle joints are distinct`).toBe(carried.length);
      for (const a of firing) {
        const rest = byJoint.get(a.joint);
        expect(rest, `${file} ${clip} ${a.joint}: no idle reading`).toBeDefined();
        if (!rest) continue;
        // The ABSOLUTE half. Without it a rig whose carry is itself off-level
        // passes the delta trivially, in every clip it has -- falsified, see
        // `WEAPON_IDLE_ELEVATION_DEG`. Every gated figure must be pinned, so
        // a new one cannot join the sweep without a number.
        const pinned = WEAPON_IDLE_ELEVATION_DEG[`${file} ${a.joint}`];
        expect(
          pinned,
          `${file} ${a.joint}: no WEAPON_IDLE_ELEVATION_DEG entry -- the delta check ` +
            `alone cannot tell a level carry from a rest pose aimed at the sky`
        ).toBeDefined();
        expect(
          Math.abs(rest.elevationDeg - (pinned ?? NaN)),
          `${file} idle ${a.joint}: carry elevation ${rest.elevationDeg.toFixed(2)} against its ` +
            `own pinned ${pinned}`
        ).toBeLessThan(WEAPON_IDLE_ELEVATION_TOL_DEG);
        // A held weapon (the motion pass): the aim is absolute. Its carry is a
        // low ready 30 deg down, which an aim is MEANT to leave, so the
        // drift-from-idle rule below would refuse exactly the fix.
        if (spec.aimDeg !== undefined) {
          const aim = typeof spec.aimDeg === 'number' ? spec.aimDeg : spec.aimDeg[a.joint];
          expect(aim, `${file} ${a.joint}: no aim pinned for this joint`).toBeDefined();
          const off = Math.max(
            Math.abs(a.elevationMaxDeg - (aim ?? NaN)),
            Math.abs(a.elevationMinDeg - (aim ?? NaN))
          );
          expect(
            off,
            `${file} ${clip} ${a.joint}: elevation [${a.elevationMinDeg.toFixed(2)}, ` +
              `${a.elevationMaxDeg.toFixed(2)}] against its aim ${aim}`
          ).toBeLessThan(WEAPON_AIM_TOL_DEG);
          continue;
        }
        // The whole sampled RANGE against idle's mean, not mean against mean:
        // the defect was a static offset, but a recoil that peaked 20 deg up
        // and averaged back to level would be just as wrong on screen and a
        // mean-to-mean check would wave it through.
        const drift = Math.max(
          Math.abs(a.elevationMaxDeg - rest.elevationDeg),
          Math.abs(a.elevationMinDeg - rest.elevationDeg)
        );
        expect(
          drift,
          `${file} ${clip} ${a.joint}: elevation [${a.elevationMinDeg.toFixed(2)}, ` +
            `${a.elevationMaxDeg.toFixed(2)}] against idle's ${rest.elevationDeg.toFixed(2)}`
        ).toBeLessThan(WEAPON_ELEVATION_DRIFT_DEG);
      }
    }
  );

});

/**
 * The offset between the two facing instruments, per file, measured on the
 * standing clips.
 *
 * **This is a pin on the offset, not a claim that it is zero**, and that is
 * the whole design. Task 2 built a pose that passed every build-time check
 * and was still wrong: an aim distributed through `Spine02` solved cleanly
 * and put the weapon on the axis, while the exported face read +15.2 against
 * the arms-only +0.3. A spine roll tilts the head rather than yawing it, and
 * the head-forward vector carries a vertical component (0.0859 forward,
 * 0.0311 up), so the roll swings the MESH bearing while the MARKER, which
 * lies along the head's own forward axis, barely moves. Nothing automated
 * caught it -- this file gated `fire`'s face at 20 and that build read 15.2.
 * What caught it was a by-hand comparison of two instruments that normally
 * agree to 1-3 degrees.
 *
 * Measured 2026-09-16, `face` minus `marker` on `idle` (and `fire` where the
 * file has one, which agrees to 0.2 deg everywhere it exists):
 *
 *   meshy_soldier  -0.66 / -0.48   civilian_child  -0.04
 *   farm_worker    +1.33           office_worker   +13.30
 *   sarim_rifles   +12.24 / +12.27
 *
 * Note the SIGN on `meshy_soldier`: this pinned -0.6 and not +0.6. The wrong
 * sign opened no hole -- a Task-2-style spine roll still reds -- but it cost
 * that file 1.26 deg of a 5 deg budget by centring its window at the wrong
 * place, and a pin whose own number is wrong is the one thing a pin must not
 * be.
 *
 * The two large ones are properties of the ASSET and both are recorded rather
 * than averaged away: `sarim_rifles`'s `face` role is the 221-of-16557-vertex
 * skin sliver visible at a keffiyeh's eye gap, so its centroid sits off the
 * skull's axis; `office_worker`'s is the same shape, milder. If either
 * changes by more than the tolerance below, something moved the head that did
 * not mean to.
 */
const FACE_MARKER_OFFSET_DEG: Readonly<Record<string, number>> = {
  'civilians/office_worker.glb': 13.3,
  'civilians/farm_worker.glb': 1.3,
  'civilians/civilian_child.glb': 0.0,
};

/** "Normally agree to 1-3 degrees", so 5 is the tolerance on a recorded
 *  offset -- tight enough that the 15-degree swing Task 2 shipped by hand
 *  would have gone red here, loose enough that no shipped file is near it. */
const FACE_MARKER_TOLERANCE_DEG = 5;

describe('mesh unit facing -- two instruments, gated against each other', () => {
  const pairs = RIGS.filter((r) => r.file in FACE_MARKER_OFFSET_DEG).flatMap((r) =>
    r.clips
      .filter((c) => c === 'idle' || c === 'fire')
      .map((clip) => [`${r.file} ${clip}`, r, clip] as const)
  )
    // Sorted so the pin below is on MEMBERSHIP -- which files carry both
    // instruments, on which standing clips -- rather than on the order a
    // GLB happens to list its animations in.
    .sort((a, b) => a[0].localeCompare(b[0]));

  it('covers every file that carries both instruments', () => {
    // `civilian_woman` is the sixth file with both and is deliberately absent
    // from the offset table: her 8.9 mm lever makes the MESH instrument noise
    // (a 78.7 deg spread on a standing idle), so an offset against it would
    // be pinning the noise. Everything else with a `headfront` marker AND a
    // `face` role is here.
    expect(pairs.map(([label]) => label)).toEqual([
      'civilians/civilian_child.glb idle',
      'civilians/farm_worker.glb idle',
      'civilians/office_worker.glb idle',
    ]);
  });

  it.each(pairs)('%s: the mesh and the rig still tell the same story', (label, rig, clip) => {
    const face = measureFacing(rig.path, clip);
    const marker = measureMarkerFacing(rig.path, clip);
    expect(face.length, `${label}: face figures`).toBe(marker.length);
    expect(face.length).toBeGreaterThan(0);

    // Paired by JOINT NAME, not by array index. The two instruments build
    // their lists differently -- `measureFacing` walks the skin's own joint
    // order, `measureMarkerFacing` walks node order -- and they agree today
    // only because those orders happen to coincide. Every figure on these
    // files reads within 0.1 deg of every other, so a mispairing would be
    // undetectable by its result, which is precisely why it has to be
    // excluded by construction in a check whose entire value is a 5 deg
    // tolerance. `MarkerFacing.joint` is the marker's PARENT, which is the
    // same bone `FigureFacing.joint` names.
    const byJoint = new Map(marker.map((m) => [m.joint, m]));
    expect(
      [...byJoint.keys()].sort(),
      `${label}: the two instruments must name the same figures`
    ).toEqual(face.map((f) => f.joint).sort());
    expect(byJoint.size, `${label}: marker joints are distinct`).toBe(marker.length);

    const expected = FACE_MARKER_OFFSET_DEG[rig.file];
    for (const f of face) {
      const m = byJoint.get(f.joint);
      expect(m, `${label}: no marker for ${f.joint}`).toBeDefined();
      if (!m) continue;
      // Wrapped: both readings are bearings, so their difference has to be
      // taken on the circle. Unwrapped it can only ever over-report (never
      // hide a failure), but it prints nonsense -- a face at -166 against a
      // marker at +154 is 40 degrees apart, not 320.
      const raw = f.meanDeg - m.meanDeg;
      const delta = ((((raw % 360) + 540) % 360) - 180);
      expect(
        Math.abs(delta - expected),
        `${label} ${f.joint}: face-minus-marker ${delta.toFixed(2)} against ${expected}`
      ).toBeLessThan(FACE_MARKER_TOLERANCE_DEG);
    }
  });
});

// ---------------------------------------------------------------------------
// M-3 -- table hygiene: every exemption/outlier key names something real.
// ---------------------------------------------------------------------------
//
// Every table above is read with a plain `T[key]` or `key in T`, which
// answers "what does this rig read" and never "does this key mean anything at
// all". A mistyped or stale entry -- a renamed file, a typo'd typeId, a key
// left behind after the rig it named dropped out of the roster -- sits there
// dead and silent, because nothing anywhere iterates `Object.keys(T)` for its
// own sake. `GAIT_EXEMPT`, `STILL_FIGURES`, `WEAPON_EXEMPT` and
// `WEAPON_ELEVATION_EXEMPT` are already asserted both ways for exactly this
// reason (each has its `Object.keys(...).sort()).toEqual(...)` or its
// per-key `.toContain` above); these five tables were not.
describe('mesh gait tables -- every key names something real', () => {
  it('CRAWLS keys on a real, gaited rig type', () => {
    const known = new Set(RIGS.filter((r) => !(r.typeId in GAIT_EXEMPT)).map((r) => r.typeId));
    for (const k of Object.keys(CRAWLS)) {
      expect(known.has(k), `CRAWLS key "${k}": not a gaited rig type`).toBe(true);
    }
  });

  it('SWING_LIFT_OUTLIERS keys on a real "file clip" this sweep actually rows', () => {
    const known = new Set(declaredLocomotion().map(([, file, clip]) => `${file} ${clip}`));
    for (const k of Object.keys(SWING_LIFT_OUTLIERS)) {
      expect(known.has(k), `SWING_LIFT_OUTLIERS key "${k}": not a declared-locomotion row`).toBe(true);
    }
  });

  it('FACING_EXEMPT keys on a real file, or a real non-corpse file/clip pair', () => {
    const knownFiles = new Set(RIGS.map((r) => r.file));
    const knownFileClips = new Set(
      RIGS.flatMap((r) => r.clips.filter((c) => !CORPSE_CLIPS.has(c) && !FALL_CLIPS.has(c)).map((c) => `${r.file} ${c}`))
    );
    for (const k of Object.keys(FACING_EXEMPT)) {
      expect(
        knownFiles.has(k) || knownFileClips.has(k),
        `FACING_EXEMPT key "${k}": names no real file, and no real non-corpse file/clip pair`
      ).toBe(true);
    }
  });

  it("WEAPON_IDLE_ELEVATION_DEG keys on a real gated figure's joint", () => {
    const known = new Set(
      WEAPON_RIGS.filter((w) => !(w.file in WEAPON_ELEVATION_EXEMPT)).flatMap((w) =>
        measureWeaponAxis(`${MESHES}${w.file}`, w.role, 'idle', w.joint).map(
          (a) => `${w.file} ${a.joint}`
        )
      )
    );
    for (const k of Object.keys(WEAPON_IDLE_ELEVATION_DEG)) {
      expect(known.has(k), `WEAPON_IDLE_ELEVATION_DEG key "${k}": not a real gated figure`).toBe(true);
    }
  });
});

// `rpg_team.glb` is a kit rig (`rig.py`, `MESH_KIT_OWNED`) and topples;
// `tools/units/import_meshy_rpg_team.py` is a WIP whose output has never
// shipped.
describe('mesh unit death -- the fall clips (design D3, gate 3)', () => {
  // B7 (2026-10-01): no shipped rig carries an authored fall any more -- the
  // three supplied bipeds that did are replaced by rig.py figures, which
  // topple per figure (D5). The gate stays armed for the day one returns.
  // 2026-10-05: the captured falls are back, retargeted onto the three teams
  // that replaced those bipeds (tools/units/mocap.py) -- their `wreck`/
  // `wreckAlt` is the fall's own last frame, on the living body.
  // GH-826 unit 1 (13 Nov 2026): + demo_squad, a skinned Meshy body on the soldier's captures (`fall` ships, mocap.py).
  // mortar_team since the Mortar + Spike uplift (20 Nov 2026): the Rifle Squad's skinned body, on its captures (mocap.py)
  // at_team since GH-2955 (22 Dec 2026): the Rifle Squad's saved man, falling forward only
  const FALL_FILES: string[] = ['at_team.glb', 'demo_squad.glb', 'inf_grenadier.glb', 'inf_squad.glb', 'mortar_team.glb', 'sarim_rifles.glb', 'yahalom_squad.glb'];
  // GH-2800: yahalom_squad falls forward only, so it carries no `fallAlt` (the pick has no bit to draw).
  // at_team's `fallAlt` (23 Dec 2026, the manager's ruling) is the same forward fall with the launcher dropped from the
  // carry, where `fall` leaves it standing on its tripod: the pair is picked by posture (`rl_death_by_posture`, GH-3095)
  const FALL_ALT_FILES: string[] = ['at_team.glb', 'sarim_rifles.glb'];
  // GH-2955 round 11 (23 Dec 2026): at_team's `fall` is the team hit at the sight, a slump from the seat `fire` leaves it
  // in (the renderer crossfades into `fall`; a standing start lifted the seated gunner 0.73 m first). Its `fallAlt`, the
  // carried case, starts standing like every other fall.
  const FALL_STARTS_SEATED: Readonly<Record<string, string>> = { 'at_team.glb': 'fall' };
  const SLUMP_DRIFT_MAX_M = 0.4;
  const withFall = RIGS.filter((r) => r.clips.includes('fall'));
  const withFallAlt = RIGS.filter((r) => r.clips.includes('fallAlt'));

  it('exactly the captured teams carry fall and fallAlt', () => {
    expect(withFall.map((r) => r.file).sort()).toEqual(FALL_FILES);
    expect(withFallAlt.map((r) => r.file).sort()).toEqual(FALL_ALT_FILES);
  });

  it('fallAlt implies wreckAlt, and fall + wreckAlt implies fallAlt -- the pick has one bit', () => {
    for (const r of withFallAlt) expect(r.clips, r.file).toContain('wreckAlt');
    for (const r of withFall) if (r.clips.includes('wreckAlt')) expect(r.clips, r.file).toContain('fallAlt');
    for (const r of withFall) expect(r.clips, r.file).toContain('wreck');
  });

  const pairs = [
    ...withFall.map((r) => [r.file, 'fall', 'wreck', r] as const),
    ...withFallAlt.map((r) => [r.file, 'fallAlt', 'wreckAlt', r] as const),
  ];

  // Controller Ruling 6: the brief's 0.5-2.0 s band was an unmeasured spec
  // claim. Measured from the shipped bytes, the five supplied falls run
  // 2.29-4.58 s (soldier `fall` 2.83; Sarim `fall` 4.58, `fallAlt` 2.38;
  // Yahalom `fall` 3.58, `fallAlt` 2.29; since GH-2800 Yahalom has one fall, 2.29 s) -- the supplied clips are kept
  // whole rather than re-cut to fit a narrower guess. The upper bound is
  // widened to 5.0 s; the 0.5 s lower bound (rejects a static hold) is
  // unchanged. (`rpg_team.glb` carries no `fall` at all -- Ruling 7, it is
  // the kit rig and topples.)
  //
  // Controller Ruling 8: the two-sided "within 10% of idle" standing check
  // was also an unmeasured guess. `meshy_soldier`'s `idle` is a low-ready
  // carry with bent knees, so its `fall` opens TALLER than idle, not close
  // to it -- measured hip startY, clip vs. idle: soldier `fall` 0.9596 vs.
  // 0.8097-0.8206 (+17-19%); Sarim `fall` 0.9910 vs. 0.9167-0.9255 (+7-8%),
  // `fallAlt` 0.9654 vs. same idle (+4-5%); Yahalom `fall` 0.9871 vs.
  // 0.9285-0.9324 (+6%), `fallAlt` 0.9418 vs. same idle (+1%). The check's
  // real job is rejecting a clip that opens LOW -- a prone hip sits at
  // 0.17-0.35 m, a third of idle's -- so it is one-sided: at least
  // three-quarters of idle's own height, no upper bound (a fall may start
  // from any upright pose).
  it.each(pairs)('%s %s: 0.5-5.0 s, starts standing, ends prone, no horizontal root motion', (_file, clip, _wreck, r) => {
    const seconds = clipSeconds(r.path, clip);
    expect(seconds).toBeGreaterThanOrEqual(0.5);
    expect(seconds).toBeLessThanOrEqual(5.0);
    const idle = measureRootTravel(r.path, 'idle');
    const fall = measureRootTravel(r.path, clip);
    const live = fall.filter((f) => f.liveAtStart);
    expect(live.length, `${r.file}: live figure roots`).toBeGreaterThan(0);
    for (const f of live) {
      const rest = idle.find((i) => i.root === f.root);
      expect(rest, `${r.file} ${clip}: ${f.root} has no idle counterpart`).toBeDefined();
      // Falsified by pointing this at 'move': the run reads metres, not centimetres.
      // (a slump from a seat is not a fall in place: the kneeling observer keels over sideways and his hips land 0.39 m,
      // their own height, to his side; SLUMP_DRIFT_MAX_M holds that, and the seated gunner's stay within the 0.05)
      expect(f.horizontalM, `${r.file} ${clip} ${f.root}: horizontal drift`).toBeLessThan(FALL_STARTS_SEATED[r.file] === clip && f.root === 'at_spot_root' ? SLUMP_DRIFT_MAX_M : 0.05);
      // Opens standing: at least three-quarters of the file's own idle hip
      // height. One-sided on purpose -- `meshy_soldier`'s fall opens TALLER
      // than its low-ready idle (0.96 m vs 0.81 m), and a fall may start
      // from any upright pose; what it may not do is start from a crouch or
      // the ground (prone hips sit at 0.17-0.35 m, a third of idle's).
      if (FALL_STARTS_SEATED[r.file] === clip) {
        // the deployed death starts where `fire` ends, seated or kneeling, not standing: its hips open within 1 cm of
        // `fire`'s own (`at_team_refit.test.ts` (l) holds every bone)
        const seated = measureRootTravel(r.path, 'fire').find((i) => i.root === f.root);
        expect(seated, `${r.file} ${clip}: ${f.root} has no fire counterpart`).toBeDefined();
        expect(Math.abs(f.startY - (seated as RootTravel).startY), `${r.file} ${clip} ${f.root}: starts where fire has him`).toBeLessThan(0.01);
        expect(f.startY, `${r.file} ${clip} ${f.root}: and that is not standing`).toBeLessThan(0.75 * (rest as RootTravel).startY);
      } else expect(f.startY, `${r.file} ${clip} ${f.root}: starts standing`).toBeGreaterThanOrEqual(0.75 * (rest as RootTravel).startY);
      expect(f.endY, `${r.file} ${clip} ${f.root}: ends prone`).toBeLessThanOrEqual(0.35);
    }
  });

  it.each(pairs)('%s %s: its last frame IS %s -- hips within 1 cm, every live joint within 1 degree', (_file, clip, wreck, r) => {
    const end = measureJointPoses(r.path, clip, 'end');
    const corpse = measureJointPoses(r.path, wreck, 'start');
    expect(corpse.map((j) => j.name)).toEqual(end.map((j) => j.name));
    let compared = 0;
    for (let i = 0; i < end.length; i++) {
      if (end[i].scale <= 1e-6 || corpse[i].scale <= 1e-6) continue;
      compared++;
      const dt = Math.hypot(...end[i].translation.map((v, k) => v - corpse[i].translation[k]));
      expect(dt, `${r.file} ${clip}->${wreck} ${end[i].name}: translation`).toBeLessThan(0.01);
      // Falsified by comparing against 'idle' instead of the wreck: tens of degrees.
      expect(rotationDeltaDeg(end[i].rotation, corpse[i].rotation), `${r.file} ${clip}->${wreck} ${end[i].name}: rotation`).toBeLessThan(1);
    }
    expect(compared).toBeGreaterThan(10);
  });

  it('no kit rig, civilian, sniper, crew-served team or motorcycle acquired a fall by accident', () => {
    for (const r of RIGS) {
      if (FALL_FILES.includes(r.file)) continue;
      for (const c of r.clips) expect(FALL_CLIPS.has(c), `${r.file} ${c}`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 2026-10-05 -- walk-and-fire, and the captured upper body (the B7 regression).
// ---------------------------------------------------------------------------

/** The unit JSON's own `weapons`, read the way `riggedFiles` reads its speed. */
function unitWeapons(typeId: string): readonly unknown[] {
  const hits = ['kdf/', 'enemy/', '']
    .map((dir) => `${REPO}data/units/${dir}${typeId}.json`)
    .filter((p) => existsSync(p));
  expect(hits, `${typeId}: exactly one unit JSON`).toHaveLength(1);
  const doc = JSON.parse(readFileSync(hits[0], 'utf8')) as { weapons?: unknown[] };
  return doc.weapons ?? [];
}

/**
 * Rigged types that are NOT asked to walk and fire, each with the fact that
 * puts it outside the gate. Asserted against the data and the bytes both
 * ways below (the DEMOTION half): a type here that gains a weapon and a
 * gaited `move` is no longer exempt, and the line says so.
 */
export const WALK_AND_FIRE_EXEMPT: Readonly<Record<string, string>> = {
  digger_crew: 'no weapon in its unit JSON: it digs, it never fires',
  civilians: 'no weapon in its unit JSON (and `FORBIDDEN_ROLES` bans a `weapon` role)',
  moto_rpg: 'no gaited `move`: a machine whose riders sit (GAIT_EXEMPT)',
  ugv_recon_dog: 'no weapon in its unit JSON: an unarmed recon robot (GH-709 Phase 8)',
};

describe('mesh unit walk-and-fire -- a moving shot plays a locomotion clip', () => {
  // B7 (#335/#337, 2 Oct) removed the only two `moveFire` clips in the tree,
  // and from then every unit that fired while it moved played `fire` -- a
  // standing brace, legs still -- while the sim carried it at full speed:
  // the slide GH-145 was raised against, on every armed unit. Nothing caught
  // it because nothing asked which clip a MOVING SHOT resolves to.
  const armedGaited = RIGS.filter((r) => unitWeapons(r.typeId).length > 0 && r.declared?.has('move'));

  it('covers every armed, gaited rigged type, and names the rest', () => {
    const covered = new Set(armedGaited.map((r) => r.typeId));
    // The wounded (`GAIT_CRAWL_ONLY`) are unarmed and have no `move`: nothing to walk and fire.
    for (const typeId of Object.keys(RIGGED_UNIT_MESHES).filter((id) => !(id in GAIT_CRAWL_ONLY))) {
      if (covered.has(typeId)) {
        expect(WALK_AND_FIRE_EXEMPT[typeId], `${typeId}: gated, so not exempt`).toBeUndefined();
        continue;
      }
      expect(WALK_AND_FIRE_EXEMPT[typeId], `${typeId}: neither gated nor named`).toBeDefined();
    }
    // Demotion: every exemption's stated fact must still be true.
    for (const typeId of Object.keys(WALK_AND_FIRE_EXEMPT)) {
      const rigs = RIGS.filter((r) => r.typeId === typeId);
      expect(rigs.length, `${typeId}: a real rigged type`).toBeGreaterThan(0);
      const armed = unitWeapons(typeId).length > 0;
      const gaited = rigs.some((r) => r.declared?.has('move'));
      expect(
        armed && gaited,
        `${typeId}: now armed AND gaited -- delete its WALK_AND_FIRE_EXEMPT entry, it must walk and fire`
      ).toBe(false);
    }
    // A literal, so a catalogue that loses half its rigs cannot pass by
    // iterating less: nineteen armed, gaited files, one per type (GH-707 P2:
    // inf_medic_squad; GH-709: inf_grenadier, at_nlos_team).
    expect(armedGaited.map((r) => r.file).sort()).toEqual([
      'at_nlos_team.glb',
      'at_team.glb',
      'atgm_cell.glb',
      'breach_team.glb',
      'charge_squad.glb',
      'demo_squad.glb',
      'inf_grenadier.glb',
      'inf_medic_squad.glb',
      'inf_squad.glb',
      'manpad_team.glb',
      'militia_cell.glb',
      'mortar_crew.glb',
      'mortar_team.glb',
      'recoilless_team.glb',
      'recon_zikit.glb',
      'rpg_team.glb',
      'sarim_rifles.glb',
      'sniper_team.glb',
      'yahalom_squad.glb',
    ]);
  });

  it.each(armedGaited.map((r) => [r.file, r] as const))(
    '%s: moving and firing resolves to a clip whose legs walk',
    (file, rig) => {
      const available = new Set(rig.clips.filter(isMeshClipName)) as Set<ClipName>;
      const anim = { alive: 1, routed: 0, pinned: 0, speed: rig.speedTilesPerSecond, firing: true, working: false };
      // The renderer's own three steps, in its own order
      // (`ThreeRenderer`'s mesh loop, then `applyMeshClip`).
      const desired = resolveMeshMotionClip(resolveClip(anim), anim.speed > 0, available.has('moveFire'));
      const played = meshClipOrFallback(available, desired);
      expect(played, `${file}: a moving shot plays "${played}" (clips: ${rig.clips.join(', ')})`).toSatisfy(
        (c: string) => isLocomotionClip(c)
      );
      // ...and that clip is declared, so the renderer rate-matches it to the
      // ground rather than playing it at 1x.
      expect(rig.declared?.has(played as LocomotionClip), `${file}: ${played} declares rl_gait`).toBe(true);
    }
  );
});

/**
 * Per figure, in `move`: the least the body ABOVE THE BELT must move over one
 * cycle -- the pelvis-to-head line's pitch range, or the head's sway about the
 * pelvis (`measureUpperBodyMotion`). Either clears it.
 *
 * LITERAL thresholds, calibrated on the bytes 2026-10-05:
 *
 *                                     lean range     head sway
 *   pre-B7 captured (e31ebdf3)
 *     meshy_soldier.glb  f0..f2       5.04-5.31 deg  0.054-0.056 m
 *     sarim_rifles.glb   f0..f2       4.72-4.76      0.048
 *     yahalom_engineer   f0, f1       4.11-4.12      0.073
 *   B7, rig.py's locked torso (the regression)
 *     inf_squad          f0..f2       0.09           0.027
 *     sarim_rifles       sar0..sar2   0.50-0.51      0.022-0.023
 *     yahalom_squad      yah_a, yah_b 0.09           0.025
 *   the retarget (tools/units/mocap.py)
 *     inf_squad          f0..f2       4.98-5.14      0.075-0.079
 *     sarim_rifles       sar0..sar2   6.24-6.71      0.086-0.091
 *     yahalom_squad      yah_a, yah_b 5.09-5.13      0.078-0.079
 *
 * 2 deg is 2.1x under the lowest capture and 3.9x over the highest locked
 * torso; 0.04 m is 1.2x under the lowest capture and 1.5x over the highest
 * locked one. Scoped to the CAPTURED teams by name -- every other rig.py team
 * still walks on the procedural gait and reads 0.3-0.5 deg (militia_cell
 * 0.50 / 0.024 m), which is the state of the art this gate does not claim to
 * have fixed. The list is pinned against `tools/units/mocap.py`'s own
 * `CAPTURED` so the two cannot drift.
 */
const UPPER_BODY_LEAN_RANGE_FLOOR_DEG = 2.0;
const UPPER_BODY_HEAD_SWAY_FLOOR_M = 0.04;
const CAPTURED_MOTION_FILES: Readonly<Record<string, string>> = {
  at_team: 'at_team.glb', // GH-2955 (22 Dec 2026): the Rifle Squad's saved man, on its captures
  demo_squad: 'demo_squad.glb', // GH-826 unit 1 (13 Nov 2026)
  inf_grenadier: 'inf_grenadier.glb',
  inf_squad: 'inf_squad.glb',
  mortar_team: 'mortar_team.glb', // the Mortar + Spike uplift (20 Nov 2026): the Rifle Squad's body, on its captures
  sarim_rifles: 'sarim_rifles.glb',
  yahalom_squad: 'yahalom_squad.glb',
};

describe('mesh unit upper body -- the captured teams move above the belt', () => {
  it('names exactly the teams tools/units/mocap.py retargets', () => {
    const src = readFileSync(`${REPO}tools/units/mocap.py`, 'utf8');
    const block = /^CAPTURED = \{([\s\S]*?)^\}/m.exec(src)?.[1] ?? '';
    const teams = [...block.matchAll(/^ {4}"(\w+)": dict\(/gm)].map((m) => m[1]);
    expect(teams.sort()).toEqual(Object.keys(CAPTURED_MOTION_FILES).sort());
  });

  it.each(Object.entries(CAPTURED_MOTION_FILES))('%s: every visible figure moves above the belt in move', (_t, file) => {
    const figs = measureUpperBodyMotion(`${MESHES}${file}`, 'move').filter((f) => !f.hiddenInClip);
    expect(figs.length, `${file}: visible figures`).toBeGreaterThan(1);
    for (const f of figs) {
      const moves = f.leanRangeDeg >= UPPER_BODY_LEAN_RANGE_FLOOR_DEG || f.headSwayM >= UPPER_BODY_HEAD_SWAY_FLOOR_M;
      expect(
        moves,
        `${file} ${f.figure}: lean range ${f.leanRangeDeg.toFixed(2)} deg, head sway ${f.headSwayM.toFixed(3)} m -- a locked torso`
      ).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Upright in motion -- nobody walks on his knee (spike-walk, 6 Oct).
// ---------------------------------------------------------------------------

/**
 * A standing figure's hip height, in thigh lengths: every rig here stands at
 * 2.47-2.58 in `idle` (the yardstick is the thigh, a rigid bone, so the
 * number is the same in any pose and on any figure's scale).
 */
const STANDING_HIP_THIGHS = 2.54;
/**
 * In `move` and `moveFire`, every figure on screen carries its hips at least
 * this fraction of its standing height. Calibrated on the shipped bytes at
 * 6 Oct: every walker's LOWEST sample -- the hips dipping onto a planted foot
 * -- reads 0.80-0.89 of standing (militia_cell's mil0 the lowest, 2.03 thigh
 * lengths), and every kneeler 0.43 (1.08-1.10). 0.65 sits in that gap.
 *
 * What it was written for: the Spike gunner knelt in every clip, `move`
 * included, and slid across the ground on his knee beside a walking spotter
 * (the lead, on the live site after #402/#403). On the bytes at origin/main
 * `at_team.glb move at_fire` reads 1.09 thigh lengths, 0.43 of standing.
 */
const UPRIGHT_IN_MOTION_FRACTION = 0.65;

/**
 * Figures still deployed on a knee in `move`: a kneeler with no D6 walker,
 * beside a ground prop that travels with the team. The SAME defect as the
 * Spike gunner's. demo_squad's demo_a and recon_zikit's zk_spot were here too
 * and were stood up in the same branch (the lead's ruling, 6 Oct); sagi is
 * held art the game does not draw yet, so he waits for his type to land.
 * Asserted in both directions: an entry that stands up fails and must be
 * deleted.
 */
const KNEELING_IN_MOTION: Readonly<Record<string, string>> = {
  'officer_fires.glb move sagi': 'import_meshy_officers.py: kneels behind the designator tripod, no walker (held art)',
};

describe('upright in motion -- every figure walks on its feet', () => {
  // The officers are held art (`HELD_MESH_FILES`) and outside `RIGS`; they
  // walk the same clips once their types land, so they are read now.
  const OFFICERS = ['officer_infantry.glb', 'officer_fires.glb', 'officer_engineer.glb'];
  const files = [...RIGS.map((r) => r.file), ...OFFICERS];
  const rows: { key: string; ratio: number }[] = [];
  for (const file of files) {
    const clips = (readGlb(`${MESHES}${file}`).json.animations ?? []).map((a) => a.name ?? '');
    for (const clip of ['move', 'moveFire']) {
      if (!clips.includes(clip)) continue;
      for (const f of measureHipHeight(`${MESHES}${file}`, clip)) {
        if (f.hiddenInClip) continue;
        rows.push({ key: `${file} ${clip} ${f.figure}`, ratio: f.hipMinM / f.thighM / STANDING_HIP_THIGHS });
      }
    }
  }

  it('reads a known population of walking figures', () => {
    // A literal, not `> 0`: the civilians (Mixamo `Hips`) and moto_rpg have
    // no `_pelvis` and read nothing, and a rename would silently drop more.
    // 73 visible move/moveFire figures across the catalogue's files, + 6
    // officer `move` rows (two men each, no moveFire). Read 6 Oct.
    // GH-707 P2 (22 Oct): + 4, the medics' two men over `move` and `moveFire`.
    // GH-709 Phase 3 and Phase 7: + 6 each, inf_grenadier's and at_nlos_team's three men
    // over `move` and `moveFire`.
    expect(rows).toHaveLength(95);
    for (const key of Object.keys(KNEELING_IN_MOTION)) {
      expect(rows.map((r) => r.key), `${key}: an exemption with no figure behind it`).toContain(key);
    }
  });

  for (const key of [...new Set(rows.map((r) => r.key))]) {
    it(`${key}: hips at least ${UPRIGHT_IN_MOTION_FRACTION} of standing height`, () => {
      const r = rows.find((x) => x.key === key)!;
      if (key in KNEELING_IN_MOTION) {
        expect(r.ratio, `${key}: named as kneeling in motion, but it stands -- delete the exemption`).toBeLessThan(
          UPRIGHT_IN_MOTION_FRACTION
        );
        return;
      }
      expect(r.ratio, `${key}: hips this fraction of standing height, lowest sample`).toBeGreaterThan(
        UPRIGHT_IN_MOTION_FRACTION
      );
    });
  }
});

/**
 * The same rule for a QUADRUPED (GH-709 Phase 8), which `measureHipHeight`
 * cannot read: it has no `_pelvis` and no thigh pair, so the sweep above
 * silently reads nothing for it. A trotting robot's body is one rigid link on
 * its living root, so its height IS that joint's: the lowest sample of `move`
 * against the `idle` median must clear the same `UPRIGHT_IN_MOTION_FRACTION`
 * the bipeds' hips do -- the trot must not crouch. Read 22 Oct: the Chadaf's
 * `dog_root` 0.510 m lowest in `move` against 0.511 m standing (0.998);
 * after the 1.2x amendment of 22 Oct the ratio reads 0.9984 (was 0.998).
 */
describe('upright in motion -- a quadruped trots on straight-ish legs, not a crouch', () => {
  const rows = Object.keys(QUADRUPEDS).flatMap((typeId) =>
    RIGS.filter((r) => r.typeId === typeId).map((r) => {
      const root = (readGlb(r.path).json.nodes ?? [])
        .map((n) => n.name ?? '')
        .filter((n) => /_root$/.test(n) && !/death_root$/.test(n));
      return { r, root };
    })
  );

  it('reads every declared quadruped, one living root each', () => {
    expect(rows.map(({ r }) => r.typeId).sort()).toEqual(Object.keys(QUADRUPEDS).sort());
    for (const { r, root } of rows) expect(root, `${r.file}: living roots`).toHaveLength(1);
  });

  for (const { r, root } of rows) {
    it(`${r.file} move: ${root[0]} at least ${UPRIGHT_IN_MOTION_FRACTION} of its standing height`, () => {
      const standing = measureJointHeight(r.path, 'idle', root[0]).medianM;
      const moving = measureJointHeight(r.path, 'move', root[0]).minM;
      expect(standing, `${r.file}: standing height`).toBeGreaterThan(0.1);
      expect(moving / standing, `${r.file} move ${root[0]}: lowest sample / standing`).toBeGreaterThan(
        UPRIGHT_IN_MOTION_FRACTION
      );
    });
  }
});

/**
 * A ground prop (the charge, the tripod scope, a mortar, an ATGM post) is
 * packed away while the team moves and set down when it stops or braces
 * (spike-walk, 6 Oct, the lead's ruling): the team's `prop` joint is scaled
 * to 0 through `move` and `moveFire`, and to 1 in `idle` and every kneel
 * clip. Before, demo_squad's charge and recon_zikit's tripod slid along the
 * ground beside the walking team (rig.py hid a prop only for a team with a
 * D6 walker); on main's two files this reads scale 1 in `move` -- red.
 */
describe('a ground prop is packed away while the team moves', () => {
  const withProp = RIGS.filter((r) => (readGlb(r.path).json.nodes ?? []).some((n) => n.name === 'prop'));
  it('reads every team with a ground prop', () => {
    expect(withProp.map((r) => r.file).sort()).toEqual([
      'at_nlos_team.glb',
      'atgm_cell.glb',
      'demo_squad.glb',
      'mortar_crew.glb',
      'mortar_team.glb',
      'recoilless_team.glb',
      'recon_zikit.glb',
    ]);
  });
  for (const r of withProp) {
    for (const clip of ['move', 'moveFire', 'idle', 'kneel', 'kneelIn', 'kneelOut']) {
      if (!r.clips.includes(clip)) continue;
      const packed = clip === 'move' || clip === 'moveFire';
      it(`${r.file} ${clip}: the prop is ${packed ? 'packed away' : 'set down'}`, () => {
        for (const at of ['start', 'end'] as const) {
          const prop = measureJointPoses(r.path, clip, at).find((j) => j.name === 'prop');
          expect(prop, `${r.file}: no prop joint`).toBeDefined();
          if (packed) expect(prop!.scale, `${r.file} ${clip} ${at}`).toBeLessThan(1e-6);
          else expect(prop!.scale, `${r.file} ${clip} ${at}`).toBeGreaterThan(0.999);
        }
      });
    }
  }
});

/**
 * A kneeling man stays ON the ground (kneel-toe, 6 Oct): in `kneel`,
 * `kneelIn` and `kneelOut`, every kneeling figure's lowest vertex -- any
 * role, any joint, at every key and every midpoint between two keys
 * (`measureLowestVertex`) -- sits at or above the ground and no more than a
 * centimetre over it. Under it, the occlusion outline (`units/silhouette.ts`)
 * draws the buried geometry as a blue speck; over it, the man hovers.
 *
 * Read on main's bytes before the fix (`0f03d6b5`/`ebbac483`): the back
 * toe 3.8 mm under in inf_squad's `kneel`, 46-94 mm in every other team's,
 * and 134-202 mm in the transitions, which were lerped joint by joint with
 * no ground at all; yahalom's unarmed yah_a also had a hand 36 mm in. The
 * motion pass's own guard printed "0.000 m under" over inf_squad's toe: it
 * read the boot's shaft. After: 1.6-3.2 mm at every sample, 6.9 mm at the
 * highest (zk_spot rising).
 *
 * Literals, not the pass's `KNEEL_GROUND_CLEAR`: the ground is the
 * armature's y = 0, and the ceiling is the brief's centimetre.
 *
 * This gate read the kneelers only. The two below-ground readings it
 * recorded beside them -- manpad_team's static spotter `mpd_spot` and
 * recon_zikit's tripod -- are fixed (ground-fix) and gated with every other
 * figure and held item in the living clips, below.
 */
const KNEEL_GROUND_M = 0;
const KNEEL_HOVER_MAX_M = 0.01;

describe('kneeling on the ground -- no kneeler below it, none floating', () => {
  const KNEELERS = Object.entries(MOTION_TEAMS).flatMap(([team, spec]) =>
    spec.kneel ? spec.figures.filter((f) => f.kneels).map((f) => ({ team, root: `${f.prefix}_root` })) : []
  );
  const TEAMS = [...new Set(KNEELERS.map((k) => k.team))];
  const CLIPS = ['kneel', 'kneelIn', 'kneelOut'];

  it('reads every figure the motion pass kneels', () => {
    // 3 + 3 + 2 + 2 + 2 + 2 + 1 + 2 + 3: inf, sarim, militia, yahalom, rpg,
    // demo, the MANPAD gunner, the Spike team and the Zikit.
    // GH-707 P2 (22 Oct): + 2, the medic team.
    // GH-709 phase 3 (22 Oct): + inf_grenadier's 3.
    expect(KNEELERS).toHaveLength(25);
    expect(TEAMS).toHaveLength(11); // was 9: + inf_medic_squad (GH-707 P2), + inf_grenadier (GH-709 phase 3)
  });

  for (const team of TEAMS) {
    for (const clip of CLIPS) {
      it(`${team} ${clip}: every kneeler's lowest vertex in [${KNEEL_GROUND_M}, ${KNEEL_HOVER_MAX_M}] m`, () => {
        const read = measureLowestVertex(`${MESHES}${team}.glb`, clip);
        for (const k of KNEELERS.filter((x) => x.team === team)) {
          const f = read.find((r) => r.root === k.root);
          expect(f, `${team} ${clip}: ${k.root} never drawn`).toBeDefined();
          expect(f!.instants, `${team} ${clip} ${k.root}: instants`).toBeGreaterThan(2);
          expect(f!.lowestM, `${team} ${clip} ${k.root}: lowest vertex (${f!.joint} at ${f!.atS.toFixed(3)} s)`).toBeGreaterThanOrEqual(KNEEL_GROUND_M);
          expect(f!.floatM, `${team} ${clip} ${k.root}: lowest vertex at its highest instant`).toBeLessThanOrEqual(KNEEL_HOVER_MAX_M);
        }
      }, 60_000);
    }
  }
});

/**
 * Nothing a living team draws is under the ground (ground-fix, 6 Oct): in
 * `idle`, `fire`, `move`, `moveFire` and the three kneel clips, every figure
 * and every held item -- each `*_root`'s whole subtree, so a weapon on its
 * chest bone and a mast on a forearm count as the man's, and a ground `prop`
 * as its own -- has its lowest vertex (`measureLowestVertex`: every skinned
 * vertex, every key and every midpoint between two keys) at or above the
 * ground. Standing still (`idle`, `fire`) it is also no more than a
 * centimetre over it: a fix that lifted a whole man would hover him.
 *
 * Read on main's bytes (b44df7aa) before the fix -- 40 of these 63 tests
 * red, on all nine teams:
 *
 *   idle      the standing feet 5.5-12.9 mm under (militia_cell, rpg_team,
 *             demo_squad, manpad_team, at_team, recon_zikit; rig.py's idle
 *             sways the pelvis over FK legs), and -0.0017..-0.0065 mm on the
 *             captured crews (inf_squad, sarim_rifles, yahalom_squad)
 *   move      every walker 2.1-4.2 mm under, between keys
 *   move      yahalom's yah_a: his sensor mast 114.5 mm in, swung with the arm
 *   all       manpad_team's static spotter mpd_spot: shin 18-24 mm under in
 *             idle, fire and the kneel clips; recon_zikit's tripod 2.7 mm
 *
 * After (`motion/ground.ts`, `motion/carry.ts`): 0.8-1.0 mm standing and
 * firing (1.6 mm at the highest instant), 0.4-0.8 mm walking, 1.0 mm for
 * the spotter and both props in every clip, the kneelers' own 1.8-3.0 mm
 * unchanged; the mast is carried 20 degrees tip-up. Falsified, besides main's
 * bytes: the dense grid without the clip's own keys -> 4 red (yah_a 1.9 mm,
 * inf_squad 0.35 mm under in move); a 2 cm clearance -> militia_cell's idle
 * and fire red on the hover ceiling; an instrument that reads no vertex ->
 * 76 of 78 red, on what each team draws.
 *
 * Every rigged team since ground-debt (6 Oct): the thirteen files #414
 * recorded as debt are grounded by the same pass -- the crews kneeling at
 * their weapons raised, charge_squad seated, the sniper's toes planted on new
 * ankles, the bike's wheels held up on their axles, brc_point's shield
 * lifted to run, the civilians planted through their own smooth skinning.
 * On main's bytes (70a9fbde) 34 of the 39 new per-clip tests read red --
 * every one but the sniper's and the bike's standing clips and the woman's
 * idle, which were already on the ground -- with all thirteen census lines.
 *
 * Literals throughout: the ground is the armature's y = 0, the hover ceiling
 * the kneel gate's centimetre, and the figures each team draws -- and the
 * living clips it has -- are spelled out below rather than read from the file
 * being judged: an instrument that matched no root would otherwise pass every
 * team, in no time at all. A root sitting in the ground BY DESIGN is not
 * judged here; the census below holds it to its recorded depth.
 */
const LIVING_GROUND_M = 0;
const STANDING_HOVER_MAX_M = 0.01;
// + `pinned` (pass C2/C4): the huddle is a living pose, and it is held to
// the same ground as every other one.
const LIVING_CLIPS = ['idle', 'fire', 'move', 'moveFire', 'kneel', 'kneelIn', 'kneelOut', 'pinned'];
const STANDING_CLIPS = new Set(['idle', 'fire']);
const WALKING_CLIPS = new Set(['move', 'moveFire']);

/** What each grounded team draws: standing (idle, fire, the kneel clips) and
 *  walking, and -- where it is not all seven -- which living clips it has. A
 *  ground prop is set down while the team stands and packed while it walks;
 *  manpad_team's spotter kneels at rest and walks as `mpd_spotw`, and every
 *  crew-served team's men kneel at the weapon and walk as `*w`. The sniper
 *  lies prone in `idle` and `fire`, drawn on his corpse's root; a captured
 *  biped is one figure under its `Hips`. */
const GROUNDED_DRAWN: Readonly<Record<string, { standing: readonly string[]; walking: readonly string[]; clips?: readonly string[] }>> = {
  inf_squad: { standing: ['f0_root', 'f1_root', 'f2_root'], walking: ['f0_root', 'f1_root', 'f2_root'] },
  inf_grenadier: { standing: ['gre0_root', 'gre1_root', 'gre2_root'], walking: ['gre0_root', 'gre1_root', 'gre2_root'] },
  sarim_rifles: { standing: ['sar0_root', 'sar1_root', 'sar2_root'], walking: ['sar0_root', 'sar1_root', 'sar2_root'] },
  militia_cell: { standing: ['mil0_root', 'mil1_root'], walking: ['mil0_root', 'mil1_root'] },
  yahalom_squad: { standing: ['yah_a_root', 'yah_b_root'], walking: ['yah_a_root', 'yah_b_root'] },
  rpg_team: { standing: ['rpg_fire_root', 'rpg_load_root'], walking: ['rpg_fire_root', 'rpg_load_root'] },
  demo_squad: { standing: ['demo_a_root', 'demo_b_root', 'prop'], walking: ['demo_a_root', 'demo_b_root'] },
  manpad_team: { standing: ['mpd_fire_root', 'mpd_spot_root'], walking: ['mpd_fire_root', 'mpd_spotw_root'] },
  at_team: { standing: ['at_fire_root', 'at_spot_root'], walking: ['at_fire_root', 'at_spot_root'] },
  inf_medic_squad: { standing: ['med_a_root', 'med_b_root'], walking: ['med_a_root', 'med_b_root'] },
  recon_zikit: {
    standing: ['prop', 'zk_radio_root', 'zk_rifle_root', 'zk_spot_root'],
    walking: ['zk_radio_root', 'zk_rifle_root', 'zk_spot_root'],
  },
  // The Mortar + Spike uplift (20 Nov 2026): three men, each one body (the D6 walkers and kneeler twins are gone); the
  // mortar on `prop` is packed away on the walk.
  mortar_team: {
    standing: ['mtr_crew0_root', 'mtr_crew1_root', 'mtr_no3_root', 'prop'],
    walking: ['mtr_crew0_root', 'mtr_crew1_root', 'mtr_no3_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  // GH-709 Phase 7: mortar_team's shape -- two kneelers on D6 walkers, a
  // standing leader, the launcher and the fire-control case on `prop`.
  at_nlos_team: {
    standing: ['nl_gun_root', 'nl_load_root', 'nl_lead_root', 'prop'],
    walking: ['nl_gunw_root', 'nl_loadw_root', 'nl_lead_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  atgm_cell: {
    standing: ['atgm_crew0_root', 'atgm_crew1_root', 'prop'],
    walking: ['atgm_crew0w_root', 'atgm_crew1w_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  recoilless_team: {
    standing: ['prop', 'rcl_fire_root', 'rcl_load_root'],
    walking: ['rcl_firew_root', 'rcl_loadw_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  mortar_crew: {
    standing: ['emtr_crew0_root', 'emtr_crew1_root', 'prop'],
    walking: ['emtr_crew0w_root', 'emtr_crew1w_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  digger_crew: { standing: ['dig_root', 'ground'], walking: ['digw_root', 'ground'], clips: ['idle', 'move', 'pinned'] },
  charge_squad: { standing: ['chg0_root', 'chg1_root'], walking: ['chg0_root', 'chg1_root'], clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'] },
  breach_team: { standing: ['brc_cover_root', 'brc_point_root'], walking: ['brc_cover_root', 'brc_point_root'], clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'] },
  sniper_team: {
    standing: ['snp_a_death_root', 'snp_b_death_root'],
    walking: ['snp_a_root', 'snp_b_root'],
    clips: ['idle', 'fire', 'move', 'moveFire', 'pinned'],
  },
  moto_rpg: { standing: ['m_root'], walking: ['m_root'], clips: ['idle', 'fire', 'move'] },
  civilian_child: { standing: ['Hips'], walking: ['Hips'], clips: ['idle', 'move'] },
  civilian_woman: { standing: ['Hips'], walking: ['Hips'], clips: ['idle', 'move'] },
  farm_worker: { standing: ['Hips'], walking: ['Hips'], clips: ['idle', 'move'] },
  office_worker: { standing: ['Hips'], walking: ['Hips'], clips: ['idle', 'move'] },
  // GH-709 Phase 8: the robot is one rigid body on `dog_root`, standing and trotting.
  ugv_recon_dog: { standing: ['dog_root'], walking: ['dog_root'], clips: ['idle', 'move', 'pinned'] },
};

const groundedFile = (id: string): string => `${MOTION_TEAMS[id].dir ? `${MOTION_TEAMS[id].dir}/` : ''}${id}.glb`;
const GROUNDED_FILES = new Set(Object.keys(MOTION_TEAMS).filter((id) => MOTION_TEAMS[id].ground).map(groundedFile));

/** One read per file and clip: the grounded gate and the census below both
 *  judge every file, and a read skins every vertex at every key. */
const LOWEST = new Map<string, ReturnType<typeof measureLowestVertex>>();
function lowestOf(path: string, clip: string): ReturnType<typeof measureLowestVertex> {
  const key = `${path}#${clip}`;
  if (!LOWEST.has(key)) LOWEST.set(key, measureLowestVertex(path, clip));
  return LOWEST.get(key)!;
}

/**
 * Below the ground ON PURPOSE, by file and root, with the reason and the
 * depth it was recorded at: a line here is a design decision, held to its
 * number by the census below (so a re-export that sinks it deeper, or one
 * that lifts it out, fails and asks for the line to be revisited), and
 * skipped by the grounded gate above.
 */
const BELOW_GROUND_BY_DESIGN: Readonly<Record<string, { readonly root: string; readonly lowestM: number; readonly why: string }>> = {
  'digger_crew.glb': {
    root: 'ground',
    lowestM: -0.139,
    why:
      'the spoil heap is BANKED into the ground: three squashed spheres (rig._digger_extras, 0.45/0.28/0.20 m, ' +
      'squashed to 0.62/0.62/0.6 high) centred 0.14/0.08/0.06 m up, so each one\'s lower cap -- 139/94/60 mm -- is ' +
      'under the ground and what shows is a mound rising out of it. Seated on the ground it would be three ' +
      'ellipsoids resting on their bottoms. It is on a bone no clip keys, the same in every clip.',
  },
};

describe('on the ground in the living clips -- every figure and held item', () => {
  it('grounds every rigged team, and spells out what each draws', () => {
    const grounded = Object.keys(MOTION_TEAMS).filter((id) => MOTION_TEAMS[id].ground).sort();
    expect(grounded).toEqual(Object.keys(GROUNDED_DRAWN).sort());
    // The nine #414 grounded and the thirteen files it recorded as debt, plus
    // inf_medic_squad (GH-707 P2), ugv_recon_dog (GH-709 Phase 8), inf_grenadier
    // (Phase 3) and at_nlos_team (Phase 7). Was 22.
    expect(grounded).toHaveLength(26);
    expect([...GROUNDED_FILES].sort()).toEqual(RIGS.map((r) => r.file).sort());
  });

  for (const team of Object.keys(GROUNDED_DRAWN)) {
    const file = groundedFile(team);
    const r = RIGS.find((x) => x.file === file);
    const clips = GROUNDED_DRAWN[team].clips ?? LIVING_CLIPS;
    const design = BELOW_GROUND_BY_DESIGN[file];
    it(`${team}: has exactly the living clips it is judged in`, () => {
      expect(r, `${team}: not a rigged file`).toBeDefined();
      expect(r!.clips.filter((c) => LIVING_CLIPS.includes(c)).sort()).toEqual([...clips].sort());
    });
    for (const clip of clips) {
      it(`${team} ${clip}: every figure and held item at or above the ground`, () => {
        expect(r, `${team}: not a rigged file`).toBeDefined();
        expect(r!.clips, `${team}: no ${clip}`).toContain(clip);
        const read = lowestOf(r!.path, clip);
        const drawn = WALKING_CLIPS.has(clip) ? GROUNDED_DRAWN[team].walking : GROUNDED_DRAWN[team].standing;
        expect(read.map((f) => f.root).sort(), `${team} ${clip}: what it draws`).toEqual([...drawn].sort());
        for (const f of read) {
          expect(f.instants, `${team} ${clip} ${f.root}: instants`).toBeGreaterThan(2);
          if (design && f.root === design.root) continue;
          expect(f.lowestM, `${team} ${clip} ${f.root}: lowest vertex (${f.joint} at ${f.atS.toFixed(3)} s)`).toBeGreaterThanOrEqual(LIVING_GROUND_M);
          if (STANDING_CLIPS.has(clip)) {
            expect(f.floatM, `${team} ${clip} ${f.root}: lowest vertex at its highest instant`).toBeLessThanOrEqual(STANDING_HOVER_MAX_M);
          }
        }
      }, 60_000);
    }
  }
});

/**
 * Every rigged file, read the same way in the same clips, whether the motion
 * pass grounds it or not, and recorded here by number where it is under the
 * ground -- as DEBT (a file nobody has grounded yet; asserted STILL under, so a
 * fix fails here and must delete its line) or BY DESIGN (above: one root,
 * held to its recorded depth). Anything else must read at or above the
 * ground, so a new team cannot ship buried.
 *
 * The debt #414 recorded here on 6 Oct -- thirteen files, read on b44df7aa --
 * is paid (ground-debt, 6 Oct), every file through the motion pass's ground
 * stage; worst per file, mm, before -> after (every root, every living clip):
 *
 *   atgm_cell        -36.5 -> 0.8    the kneelers raised, the walkers planted
 *   mortar_team      -36.2 -> 0.7    the kneelers raised; mtr_no3's idle sway
 *                                    (-12.3) and the walkers planted
 *   recoilless_team  -26.8 -> 0.7    as atgm_cell
 *   mortar_crew      -12.2 -> 0.7    as atgm_cell
 *   digger_crew      -37.7 -> 0.7    the kneeler raised; the heap BY DESIGN
 *   charge_squad     -38.2 -> 0.1    seated 27.4 mm (buried at rest), planted
 *   breach_team     -148.1 -> 0.6    brc_point's shield lifted to run, feet
 *   sniper_team      -35.8 -> 0.1    ankles added, toes planted
 *   moto_rpg         -37.0 -> 1.0    the wheels held up on their axles
 *   the civilians    -9.1..-23.3 -> 0.4..0.6, planted through their skinning
 *
 * Falsified: main's bytes for the thirteen -> all thirteen lines red, each at
 * its old depth; sniper_team's debt line restored -> red, "out of the ground
 * now; delete its line"; the heap's recorded depth moved 2 mm -> red.
 */
const BELOW_GROUND_DEBT: Readonly<Record<string, string>> = {};

describe('below the ground -- every rigged file, recorded by number', () => {
  it('records only rigged files, each once', () => {
    const files = RIGS.map((r) => r.file);
    for (const file of [...Object.keys(BELOW_GROUND_DEBT), ...Object.keys(BELOW_GROUND_BY_DESIGN)]) {
      expect(files, `${file}: recorded but not a rigged file`).toContain(file);
    }
    for (const file of Object.keys(BELOW_GROUND_DEBT)) expect(BELOW_GROUND_BY_DESIGN[file], `${file}: debt AND by design`).toBeUndefined();
  });
  for (const r of RIGS) {
    const debt = BELOW_GROUND_DEBT[r.file];
    const design = BELOW_GROUND_BY_DESIGN[r.file];
    const what = debt ? 'still below the ground, as recorded' : design ? `at or above the ground, but ${design.root} in it by design` : 'every figure at or above the ground';
    it(`${r.file}: ${what}`, () => {
      let worst = Infinity;
      let where = '';
      let read = 0;
      let designRead = 0;
      for (const clip of LIVING_CLIPS) {
        if (!r.clips.includes(clip)) continue;
        for (const f of lowestOf(r.path, clip)) {
          read++;
          if (design && f.root === design.root) {
            designRead++;
            expect(f.lowestM, `${r.file} ${clip} ${f.root}: by design ${(design.lowestM * 1000).toFixed(1)} mm under (${design.why})`).toBeCloseTo(design.lowestM, 3);
            continue;
          }
          if (f.lowestM < worst) {
            worst = f.lowestM;
            where = `${f.root} in ${clip} (${f.joint} at ${f.atS.toFixed(3)} s)`;
          }
          if (!debt) expect(f.lowestM, `${r.file} ${clip} ${f.root}: lowest vertex`).toBeGreaterThanOrEqual(LIVING_GROUND_M);
        }
      }
      expect(read, `${r.file}: nothing read in the living clips`).toBeGreaterThan(0);
      if (design) expect(designRead, `${r.file}: ${design.root} recorded by design but never read`).toBeGreaterThan(0);
      if (debt) expect(worst, `${r.file} (${debt}) reads ${(worst * 1000).toFixed(1)} mm at ${where} -- out of the ground now; delete its line`).toBeLessThan(LIVING_GROUND_M);
    }, 120_000);
  }
});

/**
 * Back gear in the death clips (GH-2658, part of GH-1572). A man who falls
 * BACKWARD lays himself flat through whatever he wears on his back: the body
 * lands on the ground (its own lowest vertex 0.5-16 mm under in these clips,
 * not judged here: the census above reads only the living clips), and the
 * pack, the spool, the antennae and the kit's back pieces stand behind it
 * -- under the ground. This census reads the GEAR alone (`measureLowestGear`) in every
 * `FALL_CLIPS` and `CORPSE_CLIPS` clip of every rigged file that carries back
 * gear, and holds each piece on each man at or above the ground, or to the
 * depth it is recorded at below.
 *
 * What is gear is spelled out as literals (`BACK_GEAR`), never read from the
 * file being judged: a mesh name for base gear, a part name for the upgrade
 * kit (looked up in the packed node's own part table, so a re-export that
 * reorders the parts does not move it), and which men wear each piece. A name
 * the file does not carry throws in the instrument; a piece read on a man the
 * table does not name, or not read on one it does, fails here. The kit's
 * share is EVERY part bound to the spine (`BACK_KIT_PARTS`: what rides the
 * trunk lands with it), swept from all three packed tables, `kit_uniform` and
 * `kit_weapon`; `throat` and `gas_detector` read above the ground and are
 * judged anyway, with no line.
 *
 * - yahalom_squad: the `webbing` mesh is the whole of the base gear (yah_a's
 *   assault pack and stowed detector, 1,916 vertices; yah_b's pack, 1,246;
 *   3,162 in the mesh, which is round 2's count), plus the kit's `carrier`
 *   (armour 1: the plate bag, back plate included), `throat`, `yoke` and
 *   `gas_detector` on both men, yah_b's `radio_pouch` (on his pack's side)
 *   and his two whips, and yah_a's `mast_sensor`. No radio panel or pack:
 *   the pack holds that slot.
 * - demo_squad: the `webbing` mesh is demo_a's firing-cable reel (GH-2694:
 *   284 triangles, 352 vertices, every one on `demo_a_spine`; worn on demo_b's lower back first, moved to demo_a's upper back by the lead's
 *   ruling of 20 Dec; it replaced the
 *   cable spool in `metal`, GH-1509). The reel has no node or part name of its
 *   own in the GLB, and its bone is the trunk's, so the bone would sweep in
 *   the body; `webbing` is the one role it alone uses in this file. Since
 *   GH-2694 the team falls FORWARD (the Yahalom capture's `fallAlt`), so only
 *   the plate bag's front edge in `fall` stays under (-7.9 / -8.7). Plus the kit's `carrier`, `throat` and `yoke`
 *   on both men, demo_a's `radio_pouch`, and demo_b's `radio_panel`,
 *   `radio_pack` (each a `_back_piece`, slot "back") and his two whips (slot
 *   "antenna", off the panel or the pack).
 * - inf_squad: not named in GH-2658, but it carries the same kit (f1 wears the radio, f0 and f2 the pouches); no base gear. Since GH-2883
 *   it falls FORWARD (the Sarim capture's `fallAlt`), so every piece reads above the ground and it has no line.
 *
 * Kit parts are drawn only at a bought tier, and they are judged anyway:
 * they are shipped bytes, drawn in every mission at armour 1 (the carrier),
 * armour 3 (the yoke), sensors 2 (pouch, panel, short whip) or sensors 3
 * (pack, long whip, mast sensor).
 *
 * Read on dev's bytes (2310d576c), mm under the ground, worst over every key
 * and midpoint (fall's end and the corpse in brackets where they differ):
 *
 *   yahalom fall    (GH-2800: FORWARD only now; the table below is what the men read on 2310d576c's backward fall, kept as history)
 *                   was: yah_a webbing -253.3 (-228.1; 1,251 of 1,916 under), mast sensor -132.8, yah_b webbing -240.0, pouch -129.0,
 *                   whips long -225.4, short -197.8, carriers -33.5 / -23.0 (-23.4 / -23.0): all gone, fall and wreck.
 *                   now: webbing +57.5 / +55.0 (+181.7 / +171.5 at rest), but the carrier's FRONT plate -8.1 / -7.3
 *                   (24 of 1,918 and 22 of 1,992 vertices) mid-fall, clear at rest
 *   demo fall       BACKWARD (end of fall: back 80 / 88 mm up, chest 296 /
 *                   325 mm, by the spine's vertices); demo_b's spool -353.4
 *                   (-282.0, 36 of 72), radio pack -230.8 (-229.0), panel
 *                   -130.0 (-126.8), whips long -459.8 (-49.0), short
 *                   -279.8 (+15.5); demo_a's pouch -110.9 (-103.1);
 *                   carriers -35.8 / -43.8 (-30.7 / -30.7); yokes -2.7 /
 *                   -4.3 mid-fall (+24.1 / +24.7)
 *   inf_squad fall  (GH-2883: FORWARD only now, every piece above the ground and no line; the table below is what the men read on
 *                   2310d576c's backward fall, kept as history)
 *                   was: f1 whips long -408.0 (+1.1), short -249.3 (+51.6)
 *                   f1 radio pack -218.3 (-182.2), panel -106.6 (-83.1);
 *                   pouches f0 -101.6 (-93.1), f2 -69.2 (-48.4); carriers
 *                   f0 -50.4 (-17.8), f1 -42.5 (-23.2), f2 -25.3 (+13.0): all gone, fall and wreck.
 *
 * Every one, 10 in all (GH-2883; counted from the table: yahalom 2, demo 2, sarim 6; inf_squad's 15 were deleted), ships as debt in `BACK_GEAR_UNDER`, a two-sided pin
 * at 1 mm: it fails if the piece sinks deeper than its line, if it rises more
 * than 1 mm (shrink the line to the new reading), and if it is out of the
 * ground ("delete its line"). Anything with no line must read at or above
 * y = 0. Only the whole clip is gated; the 75% and 100% instants of `fall`
 * are measured facts (GH-2658's notes), not lines.
 *
 * A new team with back gear is caught when it carries a spine-bound kit part
 * (and a new spine-bound part fails until it joins `BACK_KIT_PARTS`) or a
 * `webbing` mesh; one whose back
 * gear is merged into a generic role (`metal`, as demo_squad's spool is) is
 * NOT caught, because that role is every team's props.
 *
 * Falsified (re-run on GH-2800's bytes, 10 clip tests): the debt emptied -> 6 red then
 * (yahalom fall, demo fall, sarim fall and fallAlt, inf_squad fall and wreck); on GH-2883's
 * bytes, with inf_squad's lines gone, 4 red (yahalom fall, demo fall, sarim fall and
 * fallAlt; every wreck, inf_squad's included, is clean), every line named; the gear dropped from
 * the read (`{ meshes: [], kitParts: [] }`) -> all 10 red on "who wears what"
 * (the instrument then returns nothing, and without that check this gate
 * would pass vacuously); the instrument's kit predicate made always false ->
 * 8 red when there were 8 (not re-run), its "no kit part" throw; a line moved 3 mm deeper or shallower ->
 * red, "shrink the line" / "deeper than its line"; a line added on a clean
 * piece -> red, "out of the ground now; delete its line"; `whip_long` dropped
 * from `BACK_KIT_PARTS` -> red, "rides the spine and is not judged";
 * inf_squad's entries deleted -> red, "carries kit back parts but is not in
 * BACK_GEAR"; the medic's line deleted -> red; the medic read in `idle` too ->
 * red, "webbing drawn".
 */
const DEATH_CLIPS: readonly string[] = [...FALL_CLIPS, ...CORPSE_CLIPS];

/** Every upgrade-kit part bound to the spine, by part name (`inf_kit_parts.py`): what rides the trunk lands with it.
 *  Asserted below against every packed table's own `bone`, so a new spine-bound part cannot ship unjudged. */
const BACK_KIT_PARTS: readonly string[] = [
  'carrier', 'throat', 'yoke', 'radio_pouch', 'radio_panel', 'radio_pack', 'gas_detector', 'whip_short', 'whip_long', 'mast_sensor',
];

const BACK_GEAR: Readonly<Record<string, { readonly meshes: readonly string[]; readonly kitParts: readonly string[]; readonly worn: Readonly<Record<string, readonly string[]>>; readonly undrawnIn?: readonly string[] }>> = {
  'yahalom_squad.glb': {
    meshes: ['webbing'],
    kitParts: ['carrier', 'throat', 'yoke', 'radio_pouch', 'gas_detector', 'whip_short', 'whip_long', 'mast_sensor'],
    worn: {
      webbing: ['yah_a_root', 'yah_b_root'],
      'kit:carrier': ['yah_a_root', 'yah_b_root'],
      'kit:throat': ['yah_a_root', 'yah_b_root'],
      'kit:yoke': ['yah_a_root', 'yah_b_root'],
      'kit:gas_detector': ['yah_a_root', 'yah_b_root'],
      'kit:radio_pouch': ['yah_b_root'],
      'kit:whip_short': ['yah_b_root'],
      'kit:whip_long': ['yah_b_root'],
      'kit:mast_sensor': ['yah_a_root'],
    },
  },
  'demo_squad.glb': {
    meshes: ['webbing'],
    kitParts: ['carrier', 'throat', 'yoke', 'radio_pouch', 'radio_panel', 'radio_pack', 'whip_short', 'whip_long'],
    worn: {
      webbing: ['demo_a_root'],
      'kit:carrier': ['demo_a_root', 'demo_b_root'],
      'kit:throat': ['demo_a_root', 'demo_b_root'],
      'kit:yoke': ['demo_a_root', 'demo_b_root'],
      'kit:whip_short': ['demo_b_root'],
      'kit:whip_long': ['demo_b_root'],
      'kit:radio_pouch': ['demo_a_root'],
      'kit:radio_panel': ['demo_b_root'],
      'kit:radio_pack': ['demo_b_root'],
    },
  },
  // GH-2690: the rifle's sling, the one gear MESH (the belt, the pockets and the harness straps are paint on the body's own atlas).
  // It rides the weapon bone, so it takes the rifle's own dip in the death clips (the debt below).
  'sarim_rifles.glb': {
    meshes: ['sling'],
    kitParts: [],
    worn: { sling: ['sar0_root', 'sar1_root', 'sar2_root'] },
  },
  // GH-2799: the militia's rifle sling, the same one mesh (the carrier's recolour and its pockets are paint). The file has no `fall` or
  // `fallAlt`, so the sling carries no debt in `BACK_GEAR_UNDER`: in `down` it is drawn (the dropped rifle) and held at or above the ground by the
  // row below; only `wreck` scale-hides it (`undrawnIn`).
  'militia_cell.glb': {
    meshes: ['sling'],
    kitParts: [],
    worn: { sling: ['mil0_root', 'mil1_root'] },
    // `wreck` scale-hides every living bone, the rifle's with them (measured: the sling reads nothing there); `down` keeps the dropped rifle.
    undrawnIn: ['wreck'],
  },
  'inf_squad.glb': {
    meshes: [],
    kitParts: ['carrier', 'throat', 'yoke', 'radio_pouch', 'radio_panel', 'radio_pack', 'whip_short', 'whip_long'],
    worn: {
      'kit:carrier': ['f0_root', 'f1_root', 'f2_root'],
      'kit:throat': ['f0_root', 'f1_root', 'f2_root'],
      'kit:yoke': ['f0_root', 'f1_root', 'f2_root'],
      'kit:whip_short': ['f1_root'],
      'kit:whip_long': ['f1_root'],
      'kit:radio_pouch': ['f0_root', 'f2_root'],
      'kit:radio_panel': ['f1_root'],
      'kit:radio_pack': ['f1_root'],
    },
  },
};

/** A file with a `webbing` mesh that is NOT back gear in its death clips, and
 *  why: held to that (its webbing reads nothing there), so the day it draws,
 *  this fails and the file joins `BACK_GEAR`. */
const WEBBING_NOT_IN_DEATH: Readonly<Record<string, string>> = {
  'inf_medic_squad.glb': 'its packs ride the living bodies; its corpse is a death twin (`med_*_death_root`) that carries none',
};

/** Under the ground, by file, clip and `<root> <piece>`: mm, recorded on
 *  2310d576c (the yahalom rows re-read on GH-2800's bytes). Debt, not design: each line is to be deleted by the fix. */
const BACK_GEAR_UNDER: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  // GH-2800: the Yahalom engineers die FORWARD only (`fall` is the engineer capture's forward fall, `wreck` its last frame, no
  // `fallAlt`/`wreckAlt`): the pack, detector, pouch, whips and mast all read above the ground, and the corpse is clean. What is left
  // is the carrier's FRONT plate, 24 and 22 vertices 8.1 and 7.3 mm under mid-fall (the body lies on it); it is gone at rest.
  'yahalom_squad.glb': {
    fall: { 'yah_a_root kit:carrier': -8.1, 'yah_b_root kit:carrier': -7.3 },
  },
  'demo_squad.glb': {
    // GH-2694 (20 Dec 2026, G1): demo_squad falls FORWARD on the Yahalom capture's `fallAlt`, so the reel (`webbing`), the radio
    // pack and panel, both whips, the throat and the yoke read at or above the ground in `fall` and `wreck` (they were
    // -353.4/-282.0, -230.8/-229.0, -130.0/-126.8, -459.8/-49.0 on the backward fall). What stays under is the plate bag's
    // front edge in `fall` alone (the man pitches onto his chest), read on 20 Dec on the encoded-source bytes.
    fall: {
      'demo_a_root kit:carrier': -7.9,
      'demo_b_root kit:carrier': -8.7,
    },
  },
  // GH-2690, read on this commit's bytes: the only gear mesh is the SLING, which rides the rifle on the weapon bone and so takes the
  // rifle's own dip (GH-2680's `WEAPON_UNDER` reads the rifle at -145.6 / -153.5 / -128.7 in `fall` and -310.5 / -312.2 / -312.1 in
  // `fallAlt`). Debt, not design: the day the fall clip keeps the rifle off the ground, these lines go with GH-2680's.
  'sarim_rifles.glb': {
    fall: { 'sar0_root sling': -119.0, 'sar1_root sling': -123.0, 'sar2_root sling': -114.1 },
    fallAlt: { 'sar0_root sling': -147.2, 'sar1_root sling': -148.3, 'sar2_root sling': -148.9 },
  },
  // GH-2883 (the lead, ruling A): inf_squad dies FORWARD only (the Sarim capture's `fallAlt` as `fall`, its last frame as `wreck`), so
  // its radio pack, panel, both whips, the pouches, the carriers, throat and yoke all read ABOVE the ground in `fall` and `wreck`:
  // the 15 lines that stood here (fall -408.0 whip_long ... wreck -48.4 f2 pouch) are deleted, none left. The rifle's burial is
  // `WEAPON_UNDER`'s (GH-1572).
};
const BACK_GEAR_PIN_MM = 1;

describe('back gear in the death clips -- at or above the ground, or held to its recorded depth (GH-2658)', () => {
  it('records only rigged files and their death clips, and every file with back gear', () => {
    const files = RIGS.map((r) => r.file);
    for (const file of [...Object.keys(BACK_GEAR), ...Object.keys(WEBBING_NOT_IN_DEATH)]) expect(files, `${file}: not a rigged file`).toContain(file);
    for (const [file, clips] of Object.entries(BACK_GEAR_UNDER)) {
      expect(BACK_GEAR[file], `${file}: debt recorded, no gear defined`).toBeDefined();
      const r = RIGS.find((x) => x.file === file)!;
      for (const [clip, lines] of Object.entries(clips)) {
        expect(DEATH_CLIPS, `${file}: ${clip} is not a death clip`).toContain(clip);
        expect(r.clips, `${file}: no ${clip}`).toContain(clip);
        for (const key of Object.keys(lines)) {
          const [root, piece] = key.split(' ');
          expect(BACK_GEAR[file].worn[piece] ?? [], `${file} ${clip}: ${key} is not a worn piece`).toContain(root);
        }
      }
    }
    // The other direction: every rigged file that carries a kit back part or a `webbing` mesh is judged (or named).
    for (const r of RIGS) {
      const json = readGlb(r.path).json;
      const meshNames = (json.nodes ?? []).filter((n) => n.mesh !== undefined && n.skin !== undefined).map((n) => json.meshes![n.mesh!].name);
      const kit = new Set<string>();
      for (const n of json.nodes ?? []) {
        const tag = (n.extras?.rl_kit ?? (n.mesh === undefined ? undefined : json.meshes![n.mesh].extras?.rl_kit)) as { parts?: { part?: string; bone?: string }[] } | undefined;
        for (const p of tag?.parts ?? []) {
          if (p.part) kit.add(p.part);
          if (p.bone === 'spine') expect(BACK_KIT_PARTS, `${r.file}: kit part ${p.part} rides the spine and is not judged`).toContain(p.part);
        }
      }
      const back = BACK_KIT_PARTS.filter((p) => kit.has(p));
      if (BACK_GEAR[r.file]) {
        expect(back.sort(), `${r.file}: kit back parts judged`).toEqual([...BACK_GEAR[r.file].kitParts].sort());
        for (const m of BACK_GEAR[r.file].meshes) expect(meshNames, `${r.file}: no ${m} mesh`).toContain(m);
        continue;
      }
      expect(back, `${r.file}: carries kit back parts but is not in BACK_GEAR`).toEqual([]);
      if (meshNames.includes('webbing')) expect(WEBBING_NOT_IN_DEATH[r.file], `${r.file}: a webbing mesh, not in BACK_GEAR`).toBeDefined();
    }
  });

  for (const [file, why] of Object.entries(WEBBING_NOT_IN_DEATH)) {
    it(`${file}: its webbing is not drawn in a death clip (${why})`, () => {
      const r = RIGS.find((x) => x.file === file)!;
      const clips = r.clips.filter((c) => DEATH_CLIPS.includes(c));
      expect(clips.length, `${file}: no death clip`).toBeGreaterThan(0);
      for (const clip of clips) {
        expect(measureLowestGear(r.path, clip, { meshes: ['webbing'], kitParts: [] }), `${file} ${clip}: webbing drawn -- move it into BACK_GEAR`).toEqual([]);
      }
    }, 60_000);
  }

  for (const [file, spec] of Object.entries(BACK_GEAR)) {
    const r = RIGS.find((x) => x.file === file);
    const clips = r ? r.clips.filter((c) => DEATH_CLIPS.includes(c)) : [];
    it(`${file}: has a death clip to judge`, () => {
      expect(r, `${file}: not a rigged file`).toBeDefined();
      expect(clips.length).toBeGreaterThan(0);
    });
    for (const clip of clips) {
      it(`${file} ${clip}: back gear at or above the ground, or at its recorded depth`, () => {
        const read = measureLowestGear(r!.path, clip, { meshes: spec.meshes, kitParts: spec.kitParts });
        const worn = spec.undrawnIn?.includes(clip) ? [] : Object.entries(spec.worn).flatMap(([piece, roots]) => roots.map((root) => `${root} ${piece}`));
        expect(read.map((f) => `${f.root} ${f.gear}`).sort(), `${file} ${clip}: who wears what`).toEqual(worn.sort());
        const debt = BACK_GEAR_UNDER[file]?.[clip] ?? {};
        for (const f of read) {
          const key = `${f.root} ${f.gear}`;
          const mm = f.lowestM * 1000;
          const at = `${f.below} of ${f.total} under, lowest on ${f.joint} at ${f.atS.toFixed(3)} s`;
          expect.soft(f.instants, `${file} ${clip} ${key}: instants`).toBeGreaterThan(2);
          const line = debt[key];
          if (line === undefined) {
            expect.soft(mm, `${file} ${clip} ${key}: under the ground (${at})`).toBeGreaterThanOrEqual(0);
            continue;
          }
          expect.soft(mm, `${file} ${clip} ${key}: ${mm.toFixed(1)} mm -- out of the ground now; delete its line`).toBeLessThan(0);
          expect.soft(mm, `${file} ${clip} ${key}: ${mm.toFixed(1)} mm, deeper than its line's ${line} (${at})`).toBeGreaterThanOrEqual(line - BACK_GEAR_PIN_MM);
          expect.soft(mm, `${file} ${clip} ${key}: ${mm.toFixed(1)} mm, shallower than its line's ${line}: shrink the line`).toBeLessThanOrEqual(line + BACK_GEAR_PIN_MM);
        }
      }, 60_000);
    }
  }
});

/**
 * The joints that dominantly own (the largest of the four weights) the vertices of every skinned mesh whose role is `role`, per man
 * (the joint name's prefix). The question is which BONE a piece of gear rides, read off the bytes.
 */
function dominantJointsOf(file: string, role: string): Record<string, string[]> {
  const glb = readGlb(`${MESHES}${file}`);
  const nodes = glb.json.nodes ?? [];
  const found: Record<string, Set<string>> = {};
  for (const n of nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue;
    const mesh = glb.json.meshes![n.mesh];
    const r = (n.extras?.rl_role ?? (mesh.extras as { rl_role?: string } | undefined)?.rl_role ?? mesh.name) as string;
    if (r !== role) continue;
    const skin = glb.json.skins![n.skin];
    for (const prim of mesh.primitives) {
      const j = readAccessor(glb, prim.attributes.JOINTS_0);
      const w = readAccessor(glb, prim.attributes.WEIGHTS_0);
      for (let i = 0; i < j.count; i++) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (w.data[i * 4 + k] > w.data[i * 4 + b]) b = k;
        const name = nodes[skin.joints[j.data[i * 4 + b]]].name ?? '';
        (found[name.split('_')[0]] ??= new Set()).add(name);
      }
    }
  }
  return Object.fromEntries(Object.entries(found).map(([m, set]) => [m, [...set].sort()]));
}

describe('the sarim_rifles sling rides the rifle (GH-2690)', () => {
  it('every man\'s `webbing` vertices are on his weapon bone and nowhere else', () => {
    // Red if the motion pass leaves the sling on `forearm_R` (the rebind in `apply-hold.ts` dropped, or `MotionTeam.sling` unset):
    // the sling would then swing with the forearm, not with the rifle.
    expect(dominantJointsOf('sarim_rifles.glb', 'webbing')).toEqual({
      sar0: ['sar0_weapon'],
      sar1: ['sar1_weapon'],
      sar2: ['sar2_weapon'],
    });
  });
  it('control: the reader sees a bone for the rifle itself, and nothing for a role the file does not have', () => {
    expect(dominantJointsOf('sarim_rifles.glb', 'weapon')).toEqual({ sar0: ['sar0_weapon'], sar1: ['sar1_weapon'], sar2: ['sar2_weapon'] });
    expect(dominantJointsOf('sarim_rifles.glb', 'no_such_role')).toEqual({});
  });
});

describe('the militia_cell sling rides the rifle (GH-2799)', () => {
  it('every man\'s `webbing` vertices are on his weapon bone and nowhere else', () => {
    // Red if the motion pass leaves the sling on `forearm_R` (`MotionTeam.sling` unset for militia_cell, or the rebind dropped).
    expect(dominantJointsOf('militia_cell.glb', 'webbing')).toEqual({ mil0: ['mil0_weapon'], mil1: ['mil1_weapon'] });
  });
  it('control: the reader sees a bone for the rifle itself, and nothing for a role the file does not have', () => {
    expect(dominantJointsOf('militia_cell.glb', 'weapon')).toEqual({ mil0: ['mil0_weapon'], mil1: ['mil1_weapon'] });
    expect(dominantJointsOf('militia_cell.glb', 'no_such_role')).toEqual({});
  });
});

/**
 * Gear on its OWN BONE in the death clips (GH-2695, the GH-2658 gate widened).
 * GH-2658 above names gear by mesh (`webbing`, `metal`) or by kit part, and GH-2680
 * below reads the `weapon` mesh whole per man, so gear the export binds to its own
 * bone slips past both: mortar_team's round bag (`mortar_team_gear.py`'s `build_bag`,
 * bone `mtr_no3_bag` under `mtr_no3_spine`, 144 vertices merged into `uniform`) lies
 * 0.24 m under the ground on mtr_no3's corpse, because the fall's ground solve
 * (`mocap.py`'s `self.L`) never counts it; and a carried tube or baseplate merged into
 * `weapon` would read under the man's `weapon` key, masked by the rifle's own line.
 *
 * The gear bones are FOUND, not named: `findGearBones` walks every skinned GLB under
 * `art/meshes/` and returns every skin joint a man's prefix names (wherever it sits: on
 * his spine, on his root, or parentless under `rig`) that is not a body bone
 * (`RIG_BODY_BONES`), not `<man>_weapon` and not a figure root. EVERY one is judged
 * here, each as its own piece `joint:<bone>` (`measureLowestGear` with `meshes: []` and
 * `kitParts: []`, so neither mesh nor kit precedence takes a vertex from it), per man
 * and per clip, whatever mesh it was merged into. A piece GH-2658 or GH-2680 also reads
 * whole (`metal`, `webbing`, `weapon`) is then read twice, on purpose: there it is
 * folded into a mesh's key, here it has its own.
 *
 * Discovery and the judged set are each pinned against `GEAR_BONES` (the literal
 * oracle), and an empty discovery fails: a new bag, pack or round on its own bone
 * fails until it is listed, and is then judged. Who draws a gear bone in a death clip
 * is spelled out as literal keys (`GEAR_BONES_DRAWN_IN_DEATH`); every other gear bone
 * must read NOTHING there (scaled out with its living man, or kept for a clip that is
 * not a death), so the day one draws, it fails here. The clips are the ones a death
 * plays (GH-2680's rule: `fall` / `fallAlt`, else `down`, and the corpses), read whole.
 *
 * Read on b5b3da8b6's bytes, mm (worst over every key and midpoint):
 *   mortar_team    mtr_no3 bag (144 in `uniform`): fall -256.0 (1.302 s; at most 132
 *                  of 144 under at one instant), wreck -240.7 (102 of 144), down +440.2
 *                  (drawn, clear). crew0's tube (2,237 in `weapon`), crew1's baseplate
 *                  (502) and the two men's rounds (801 each, on their roots): drawn in
 *                  no death clip
 *   at_team        at_spot binos (88, `uniform`), strap (48, `uniform`), slung
 *                  launcher (817, `weapon`): drawn in neither `down` nor `wreck`
 *   breach_team    brc_point shield (48, `metal`): drawn in neither
 *   inf_medic      med_a_litter (under `rig`; the litter and the casualty on it, 3,319
 *                  in seven meshes): drawn in neither (it is the `carry` clip's)
 *   yahalom_squad  yah_b_charge (under `rig`, 24 in `charge`): drawn in no death clip
 * Under the ground, two lines in `BONE_GEAR_UNDER`, pinned like GH-2658's at
 * `BACK_GEAR_PIN_MM`. Debt, not design: GH-2695's option A (re-key the bag off his
 * back in `fall` and `wreck`) deletes them.
 *
 * NOT seen by this gate: gear on a death twin (`*_death_root`, one rigid joint), gear
 * merged onto a BODY bone (yahalom's `webbing` is on the spine; GH-2658 reads it by
 * mesh), and a team joint with no man's prefix (`prop`, `ground`). Falsified: see the
 * GH-2695 commit message.
 */
const BONE_GEAR_DEATH_CLIPS: readonly string[] = [...DEATH_CLIPS, 'down'];

/** Every gear bone on disk, by file. Pinned against `findGearBones` and against the judged set. */
const GEAR_BONES: Readonly<Record<string, readonly string[]>> = {
  // GH-2955 (22 Dec 2026): the code-built Spike (canister and CLU), its two side grips, its tripod's three fixed
  // legs, and the observer's glasses and strap; `at_spot_sling` left with the rigid figure
  'at_team.glb': ['at_fire_grip_l', 'at_fire_grip_r', 'at_fire_leg_a', 'at_fire_leg_b', 'at_fire_leg_c', 'at_fire_spike', 'at_spot_binos', 'at_spot_strap'],
  'breach_team.glb': ['brc_point_shield'],
  'inf_medic_squad.glb': ['med_a_litter'],
  'mortar_team.glb': ['mtr_crew0_tube', 'mtr_crew1_plate', 'mtr_crew1_round', 'mtr_no3_bag', 'mtr_no3_round'],
  'yahalom_squad.glb': ['yah_b_charge'],
};

/** The gear bones drawn in a death clip, by file, as `<root> joint:<bone>` -- the same in each of the
 *  file's death clips. Every other gear bone must read nothing there. */
const GEAR_BONES_DRAWN_IN_DEATH: Readonly<Record<string, readonly string[]>> = {
  // GH-2955: the launcher stands (`fall`, `wreck`) or lies beside him (`fallAlt`, `wreckAlt`); the observer falls with
  // his glasses on their strap
  'at_team.glb': [
    ...['grip_l', 'grip_r', 'leg_a', 'leg_b', 'leg_c', 'spike'].map((b) => `at_fire_root joint:at_fire_${b}`),
    'at_spot_root joint:at_spot_binos', 'at_spot_root joint:at_spot_strap',
  ],
  'mortar_team.glb': ['mtr_no3_root joint:mtr_no3_bag'],
};

/** Under the ground, by file, clip and `<root> joint:<bone>`: mm, recorded on b5b3da8b6. Debt, not design. */
const BONE_GEAR_UNDER: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  // (at_team's launcher left on 23 Dec 2026, GH-2955: it stands on its tripod in `fall` and `wreck` and lies beside the
  // gunner in `fallAlt` and `wreckAlt`; `at_team_refit.test.ts` (j) holds both)
  'mortar_team.glb': {
    fall: { 'mtr_no3_root joint:mtr_no3_bag': -256.0 },
    wreck: { 'mtr_no3_root joint:mtr_no3_bag': -240.7 },
  },
};

interface GearBoneFile {
  readonly file: string;
  readonly path: string;
  readonly clips: readonly string[];
  readonly found: ReturnType<typeof findGearBones>;
}

/** Every skinned GLB under `art/meshes/` with a gear bone, read from disk; files that will not parse are
 *  GH-2680's "every GLB under art/meshes parses" failure, and skipped here. */
function gearBoneFiles(): GearBoneFile[] {
  const out: GearBoneFile[] = [];
  const rels = readdirSync(MESHES, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.glb')).sort();
  for (const rel of rels) {
    const path = `${MESHES}${rel}`;
    let json: ReturnType<typeof readGlb>['json'];
    try {
      json = readGlb(path).json;
    } catch {
      continue;
    }
    if ((json.skins ?? []).length === 0) continue;
    const found = findGearBones(path);
    if (found.length === 0) continue;
    const clips = (json.animations ?? []).map((a) => a.name ?? '').filter((c) => BONE_GEAR_DEATH_CLIPS.includes(c));
    out.push({ file: rel, path, clips, found });
  }
  return out;
}

const GEAR_BONE_FILES = gearBoneFiles();

/** The joints the census reads in a file: every gear bone found, each its own piece. */
function judgedGearBones(g: GearBoneFile): string[] {
  return g.found.map((b) => b.bone);
}

describe('gear on its own bone in the death clips -- found on disk, at or above the ground, or held to its recorded depth (GH-2695)', () => {
  it('finds gear bones on disk, and judges exactly the listed ones', () => {
    const total = GEAR_BONE_FILES.reduce((n, g) => n + g.found.length, 0);
    expect(total, 'the walk over art/meshes found no gear bone on any man').toBeGreaterThan(0);
    const found = Object.fromEntries(GEAR_BONE_FILES.map((g) => [g.file, g.found.map((b) => b.bone)]));
    expect(found, 'gear bones on disk, by file, against GEAR_BONES (a new one: list it, it is then judged)').toEqual(GEAR_BONES);
    for (const g of GEAR_BONE_FILES) {
      for (const b of g.found) expect(Object.keys(b.meshes).length, `${g.file}: ${b.bone} has no vertex -- nothing to judge`).toBeGreaterThan(0);
      expect([...judgedGearBones(g)].sort(), `${g.file}: the gear bones judged against GEAR_BONES`).toEqual([...(GEAR_BONES[g.file] ?? [])].sort());
      expect(g.clips.length, `${g.file}: gear bones and no death clip to judge them in`).toBeGreaterThan(0);
    }
    for (const [file, keys] of Object.entries(GEAR_BONES_DRAWN_IN_DEATH)) {
      for (const key of keys) expect(GEAR_BONES[file] ?? [], `${file}: ${key} drawn in death, not a listed gear bone`).toContain(key.split(' joint:')[1]);
    }
    for (const [file, clips] of Object.entries(BONE_GEAR_UNDER)) {
      const g = GEAR_BONE_FILES.find((x) => x.file === file);
      for (const [clip, lines] of Object.entries(clips)) {
        expect(g?.clips ?? [], `${file}: ${clip} is not one of its death clips`).toContain(clip);
        for (const key of Object.keys(lines)) expect(GEAR_BONES_DRAWN_IN_DEATH[file] ?? [], `${file} ${clip}: ${key} -- not drawn in death`).toContain(key);
      }
    }
  });

  for (const g of GEAR_BONE_FILES) {
    for (const clip of g.clips) {
      it(`${g.file} ${clip}: gear on its own bone at or above the ground, or at its recorded depth`, () => {
        const read = measureLowestGear(g.path, clip, { meshes: [], kitParts: [], joints: judgedGearBones(g) });
        const drawn = GEAR_BONES_DRAWN_IN_DEATH[g.file] ?? [];
        expect(read.map((f) => `${f.root} ${f.gear}`).sort(), `${g.file} ${clip}: who draws what (a gear bone drawn here and not in GEAR_BONES_DRAWN_IN_DEATH: add it, it is then judged)`).toEqual([...drawn].sort());
        const debt = BONE_GEAR_UNDER[g.file]?.[clip] ?? {};
        const keys = new Set(read.map((f) => `${f.root} ${f.gear}`));
        for (const key of Object.keys(debt)) expect.soft(keys.has(key), `${g.file} ${clip} ${key}: a line nobody read`).toBe(true);
        for (const f of read) {
          const key = `${f.root} ${f.gear}`;
          const mm = f.lowestM * 1000;
          const at = `${f.below} of ${f.total} under, lowest on ${f.joint} at ${f.atS.toFixed(3)} s`;
          expect.soft(f.instants, `${g.file} ${clip} ${key}: instants`).toBeGreaterThan(2);
          const line = debt[key];
          if (line === undefined) {
            expect.soft(mm, `${g.file} ${clip} ${key}: under the ground (${at})`).toBeGreaterThanOrEqual(0);
            continue;
          }
          expect.soft(mm, `${g.file} ${clip} ${key}: ${mm.toFixed(1)} mm -- out of the ground now; delete its line`).toBeLessThan(0);
          expect.soft(mm, `${g.file} ${clip} ${key}: ${mm.toFixed(1)} mm, deeper than its line's ${line} (${at})`).toBeGreaterThanOrEqual(line - BACK_GEAR_PIN_MM);
          expect.soft(mm, `${g.file} ${clip} ${key}: ${mm.toFixed(1)} mm, shallower than its line's ${line}: shrink the line`).toBeLessThanOrEqual(line + BACK_GEAR_PIN_MM);
        }
      }, 60_000);
    }
  }
});

/**
 * The weapon in the death clips (GH-2680, the sibling of GH-2658 above). A rifleman
 * who falls keeps his rifle in the fire hand (`apply-hold.ts`'s `followHand` /
 * `followForearm`), rigid on its own `{prefix}_weapon` bone, and lands with it pushed
 * muzzle-first into the ground at arm's length. This census reads the WEAPON alone
 * (`measureLowestGear`, every key and every midpoint, scaled-out joints skipped) in
 * every death clip -- `fall`, `fallAlt`, the corpses `wreck` / `wreckAlt`, and `down`,
 * which is what a death plays in a file with no `fall` (`meshClipOrFallback`) -- and
 * holds each piece on each man at or above the ground, or to the depth it is recorded
 * at below.
 *
 * The files are WALKED FROM DISK (`art/meshes/**`), not named: every GLB with a
 * skinned `weapon` mesh or an upgrade-kit part bound to the weapon bone is judged, so a
 * new team cannot ship past it. The walk is cross-checked against the catalogue
 * (`RIGS`), and an empty walk fails. A piece is judged per man, per clip, per piece:
 * the `weapon` mesh, and each kit part on the weapon bone by NAME (`WEAPON_KIT_PARTS`,
 * looked up in the packed node's own part table, never by index), asserted against
 * every packed table's own `bone` so a new weapon-bone part cannot ship unjudged.
 * Who draws a weapon in a death clip is spelled out (`WEAPON_DRAWN_IN_DEATH`); every
 * other walked file must draw none there (15 teams scale it out, "abandoned when the
 * crew goes flat", or die as a weaponless twin), and the day one draws, it fails here
 * and is judged.
 *
 * Read on 48349b685's bytes, mm (worst over the clip; the corpse is fall's last frame):
 *   inf_squad      GH-2883 (forward fall, the Sarim capture's `fallAlt`): rifle -362..-402 (fall and wreck; was -259..-287); suppressor -493..-545 (was
 *                  -365..-403); foregrip -256..-294, laser_box -233..-282, lpvo -268..-319, weapon_light -289..-335; red_dot -35 / -39 on f0 / f1:
 *                  NEW only in wreck (the body at rest; it was clear on the corpse, +31..+65), and in fall it IMPROVED (was -146..-162;
 *                  f2 now clear, +9). 40 lines, up from 39 (GH-1572). NOT under the body: on the corpse each rifle stands
 *                  muzzle-down beside the head, 61-69 deg from horizontal, its top 388-427 mm above the ground; only the
 *                  buried part is hidden, by the ground (measured 22 Dec 2026; mesh-units.md, GH-2883)
 *   yahalom_squad  forward fall only since GH-2800: rifle -74.4..-79.8; suppressor -163.1..-186.1; the rest -6.5..-94.3
 *   demo_squad     a mid-fall dip: rifle -148 / -160, suppressor -215 / -249; on the
 *                  corpse demo_a's rifle -5.7 and both men's suppressor and foregrip
 *   inf_grenadier  rifle -186..-286 (fall and wreck), about half the rifle under
 *   mortar_team    the three riflemen -256..-286 (fall and wreck); the tube (`prop`) +1.0
 *   sarim_rifles   a mid-fall dip only: -129..-154 (fall), -311..-312 (fallAlt); the
 *                  corpses +47..+78
 *   sniper_team    `snp_a_death_root`'s rifle 0.0: it rests ON the ground, no line. The
 *                  reading is exactly 0 on purpose (the death twin is authored lying on
 *                  y = 0), so it passes `>= 0` with no tolerance; a 0.1 mm sink fails
 *   `down`         clear everywhere (a standing fallback in the fall files)
 *
 * Every one under, 92 in all (GH-2883; counted from the table: 91 before, inf_squad's 39 lines become 40), ships as debt in `WEAPON_UNDER`, a two-sided pin at
 * `WEAPON_PIN_MM` (1 mm): it fails if the piece sinks deeper than its line, if it rises
 * more than 1 mm (shrink the line), and when it is out of the ground ("delete its
 * line"); a line nobody reads fails too. Anything with no line must read at or above
 * y = 0. Debt, not design: the fix (release, pitch or hide; GH-2680's options) deletes
 * the lines.
 *
 * Falsified on these bytes: see the GH-2680 commit message (debt emptied, a line moved
 * 3 mm, the gear filter emptied, the walk returning nothing, the kit parts dropped
 * from the read, the instrument's hidden-joint skip removed -- each red).
 */
const WEAPON_DEATH_CLIPS: readonly string[] = [...DEATH_CLIPS, 'down'];

/** Every upgrade-kit part bound to the weapon bone, by part name (`inf_kit_parts.py`): it rides the rifle.
 *  Asserted below against every packed table's own `bone`, both ways. */
const WEAPON_KIT_PARTS: readonly string[] = ['foregrip', 'red_dot', 'laser_box', 'lpvo', 'weapon_light', 'suppressor'];

/** Who draws a weapon in the death clips, by file: the men's roots (`prop` is mortar_team's tube). Every
 *  other walked file draws none there. */
const WEAPON_DRAWN_IN_DEATH: Readonly<Record<string, readonly string[]>> = {
  'at_team.glb': ['at_fire_root', 'at_spot_root'], // GH-2955: each man's carbine (the launcher is read apart: WEAPON_MESH_NOT_RIFLE)
  'demo_squad.glb': ['demo_a_root', 'demo_b_root'],
  'inf_grenadier.glb': ['gre0_root', 'gre1_root', 'gre2_root'],
  'inf_squad.glb': ['f0_root', 'f1_root', 'f2_root'],
  'mortar_team.glb': ['mtr_crew0_root', 'mtr_crew1_root', 'mtr_no3_root', 'prop'],
  'sarim_rifles.glb': ['sar0_root', 'sar1_root', 'sar2_root'],
  'sniper_team.glb': ['snp_a_death_root'],
  'yahalom_squad.glb': ['yah_a_root', 'yah_b_root'],
};

interface WeaponFile {
  readonly file: string;
  readonly path: string;
  /** The death clips judged (`WEAPON_DEATH_CLIPS` the file carries). */
  readonly clips: readonly string[];
  /** Every clip name in the file. */
  readonly allClips: readonly string[];
  readonly weaponMesh: boolean;
  /** Every kit part the file's packed tables bind to the weapon bone (judged against `WEAPON_KIT_PARTS`). */
  readonly weaponBoneParts: readonly string[];
  /** Every kit part name with the bone each table gives it. */
  readonly kitBones: readonly { readonly part: string; readonly bone: string }[];
}

/** Every skinned GLB under `art/meshes/` that carries a weapon to judge, read from disk. A file that
 *  will not parse is caught here and fails one named test, not the collection of the whole file. */
function weaponFiles(): { files: WeaponFile[]; unread: string[] } {
  const out: WeaponFile[] = [];
  const unread: string[] = [];
  const rels = readdirSync(MESHES, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.glb')).sort();
  for (const rel of rels) {
    const path = `${MESHES}${rel}`;
    let json: ReturnType<typeof readGlb>['json'];
    try {
      json = readGlb(path).json;
    } catch (e) {
      unread.push(`${rel}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if ((json.skins ?? []).length === 0) continue;
    const skinned = (json.nodes ?? []).filter((n) => n.mesh !== undefined && n.skin !== undefined).map((n) => json.meshes![n.mesh!].name);
    const kitBones: { part: string; bone: string }[] = [];
    for (const n of json.nodes ?? []) {
      const tag = (n.extras?.rl_kit ?? (n.mesh === undefined ? undefined : json.meshes![n.mesh].extras?.rl_kit)) as { parts?: { part?: string; bone?: string }[] } | undefined;
      for (const p of tag?.parts ?? []) kitBones.push({ part: p.part ?? '', bone: p.bone ?? '' });
    }
    const weaponMesh = skinned.includes('weapon');
    const weaponBoneParts = [...new Set(kitBones.filter((p) => p.bone === 'weapon').map((p) => p.part))].sort();
    if (!weaponMesh && weaponBoneParts.length === 0) continue;
    const allClips = (json.animations ?? []).map((a) => a.name ?? '');
    const clips = allClips.filter((c) => WEAPON_DEATH_CLIPS.includes(c));
    out.push({ file: rel, path, clips, allClips, weaponMesh, weaponBoneParts, kitBones });
  }
  return { files: out, unread };
}

const { files: WEAPON_FILES, unread: WEAPON_UNREAD } = weaponFiles();
/** Bones of a `weapon` mesh that are NOT a man's rifle, by file: the rifle rows (GH-2680's depth, GH-3014's top and
 *  float) leave their vertices out. at_team alone (GH-2955, the manager's ruling of 23 Dec 2026): the gunner's `weapon`
 *  mesh is his carbine AND the launcher, which stands on its tripod in `fall` and `wreck`, 1.1 m tall, by design; it is
 *  judged by its own rows (BONE_GEAR's, and `at_team_refit.test.ts` (j)). Falsified both ways below.
 *  24 Dec 2026: the launcher left the `weapon` mesh for its own, role `launcher`. Its bones stay listed: a row that reads
 *  both meshes still leaves them out, and the rifle rows, which read `weapon` alone, read what they read before. */
const WEAPON_MESH_NOT_RIFLE: Readonly<Record<string, readonly string[]>> = {
  // (round 11: and the observer's glasses and their strap, `weapon`-role gear on their own bones, judged by BONE_GEAR's
  // rows: on a man lying on his side they are the highest thing the row would read, 424 mm, and no rifle)
  'at_team.glb': ['at_fire_spike', 'at_fire_leg_a', 'at_fire_leg_b', 'at_fire_leg_c', 'at_fire_grip_r', 'at_fire_grip_l', 'at_spot_binos', 'at_spot_strap'],
};

/** Under the ground, by file, clip and `<root> <piece>`: mm, recorded on 48349b685. Debt, not design: each
 *  line is to be deleted by the fix. */
const WEAPON_UNDER: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  // GH-2955 (23 Dec 2026, the manager's ruling): at_team's men are the Rifle Squad's saved man and fall as he does, so each
  // carbine carries his fault (inf_squad's f1 reads -402): recorded here until the weapon-lay pass (GH-2961) lands, and
  // at_team takes it. Read on the bytes, the carbine APART from the launcher (WEAPON_MESH_NOT_RIFLE): the observer's
  // -365.2 and the gunner's -377.3 in `fallAlt` and `wreckAlt`, the Rifle Squad's fall. `fall` and `wreck` have no line
  // since round 11: they are the seated slump, and each carbine is laid on the ground beside its man (it read -416.7
  // and -365.2 there). The launcher has no line: it stands, or lies, on the ground.
  'at_team.glb': {
    fallAlt: { 'at_fire_root weapon': -377.3, 'at_spot_root weapon': -365.2 },
    wreckAlt: { 'at_fire_root weapon': -377.3, 'at_spot_root weapon': -365.2 },
  },
  'demo_squad.glb': {
    // GH-2694 (20 Dec 2026, G1): the forward fall re-reads the gun-side pieces: mid-fall they dip
    // LESS than on the backward fall (the rifle -67.0 / -77.6 against -159.8 / -147.9, the suppressor -158.1 / -147.4 against
    // -248.6 / -214.8) and the optics, the laser and the red dot now clear the ground; at rest the carbine stands muzzle-down
    // beside the head, NOT under the corpse (32.9 / 34.5 deg from horizontal, top 360 / 368 mm; measured 22 Dec 2026, GH-2883)
    // (rifle -67.0 / -77.6, suppressor -158.1 / -147.4, foregrip -65.5 / -64.0, light -28.6 / -21.7), where the backward one
    // read rifle -5.7 and the suppressor -81.4 / -38.9. The sheet's D7, accepted by the lead: the gun is named for a later fix.
    fall: {
      'demo_a_root kit:foregrip': -75.1,
      'demo_a_root kit:suppressor': -158.1,
      'demo_a_root kit:weapon_light': -28.6,
      'demo_a_root weapon': -67.0,
      'demo_b_root kit:foregrip': -67.1,
      'demo_b_root kit:suppressor': -147.4,
      'demo_b_root kit:weapon_light': -21.7,
      'demo_b_root weapon': -77.6,
    },
    wreck: {
      'demo_a_root kit:foregrip': -65.5,
      'demo_a_root kit:suppressor': -158.1,
      'demo_a_root kit:weapon_light': -28.6,
      'demo_a_root weapon': -67.0,
      'demo_b_root kit:foregrip': -64.0,
      'demo_b_root kit:suppressor': -147.4,
      'demo_b_root kit:weapon_light': -21.7,
      'demo_b_root weapon': -77.6,
    },
  },
  'inf_grenadier.glb': {
    fall: {
      'gre0_root weapon': -285.8,
      'gre1_root weapon': -185.7,
      'gre2_root weapon': -276.8,
    },
    wreck: {
      'gre0_root weapon': -273.8,
      'gre1_root weapon': -185.1,
      'gre2_root weapon': -274.1,
    },
  },
  'inf_squad.glb': {
    fall: {
      'f0_root kit:foregrip': -285.9,
      'f0_root kit:laser_box': -279.4,
      'f0_root kit:lpvo': -317.2,
      'f0_root kit:red_dot': -34.9,
      'f0_root kit:suppressor': -542.4,
      'f0_root kit:weapon_light': -330.6,
      'f0_root weapon': -401.8,
      'f1_root kit:foregrip': -294.4,
      'f1_root kit:laser_box': -282.4,
      'f1_root kit:lpvo': -319.3,
      'f1_root kit:red_dot': -38.5,
      'f1_root kit:suppressor': -544.5,
      'f1_root kit:weapon_light': -335.2,
      'f1_root weapon': -402.3,
      'f2_root kit:foregrip': -255.8,
      'f2_root kit:laser_box': -233.4,
      'f2_root kit:lpvo': -268.2,
      'f2_root kit:suppressor': -492.6,
      'f2_root kit:weapon_light': -289.0,
      'f2_root weapon': -361.7,
    },
    wreck: {
      'f0_root kit:foregrip': -285.9,
      'f0_root kit:laser_box': -279.4,
      'f0_root kit:lpvo': -317.2,
      'f0_root kit:red_dot': -34.9,
      'f0_root kit:suppressor': -542.4,
      'f0_root kit:weapon_light': -330.6,
      'f0_root weapon': -401.8,
      'f1_root kit:foregrip': -294.4,
      'f1_root kit:laser_box': -282.4,
      'f1_root kit:lpvo': -319.3,
      'f1_root kit:red_dot': -38.5,
      'f1_root kit:suppressor': -544.5,
      'f1_root kit:weapon_light': -335.2,
      'f1_root weapon': -402.3,
      'f2_root kit:foregrip': -255.8,
      'f2_root kit:laser_box': -233.4,
      'f2_root kit:lpvo': -268.2,
      'f2_root kit:suppressor': -492.6,
      'f2_root kit:weapon_light': -289.0,
      'f2_root weapon': -361.7,
    },
  },
  'mortar_team.glb': {
    fall: {
      'mtr_crew0_root weapon': -257.4,
      'mtr_crew1_root weapon': -286.3,
      'mtr_no3_root weapon': -276.0,
    },
    wreck: {
      'mtr_crew0_root weapon': -256.0,
      'mtr_crew1_root weapon': -286.3,
      'mtr_no3_root weapon': -276.0,
    },
  },
  'sarim_rifles.glb': {
    fall: {
      'sar0_root weapon': -145.6,
      'sar1_root weapon': -153.5,
      'sar2_root weapon': -128.7,
    },
    fallAlt: {
      'sar0_root weapon': -310.5,
      'sar1_root weapon': -312.2,
      'sar2_root weapon': -312.1,
    },
  },
  // GH-2800: forward fall only; the corpse is its last frame. The rifle and its suppressor are still pushed into the ground at arm's length.
  'yahalom_squad.glb': {
    fall: {
      'yah_a_root kit:foregrip': -78.3,
      'yah_a_root kit:suppressor': -163.1,
      'yah_a_root kit:weapon_light': -39.6,
      'yah_a_root weapon': -74.4,
      'yah_b_root kit:foregrip': -94.3,
      'yah_b_root kit:lpvo': -6.5,
      'yah_b_root kit:suppressor': -186.1,
      'yah_b_root kit:weapon_light': -58.2,
      'yah_b_root weapon': -79.8,
    },
    wreck: {
      'yah_a_root kit:foregrip': -78.3,
      'yah_a_root kit:suppressor': -163.1,
      'yah_a_root kit:weapon_light': -39.6,
      'yah_a_root weapon': -74.4,
      'yah_b_root kit:foregrip': -94.3,
      'yah_b_root kit:lpvo': -6.5,
      'yah_b_root kit:suppressor': -186.1,
      'yah_b_root kit:weapon_light': -58.2,
      'yah_b_root weapon': -79.8,
    },
  },
};
const WEAPON_PIN_MM = 1;

/** The pieces a walked file is judged on, as `measureLowestGear` names them. */
function weaponPieces(w: WeaponFile): string[] {
  return [...(w.weaponMesh ? ['weapon'] : []), ...w.weaponBoneParts.filter((p) => WEAPON_KIT_PARTS.includes(p)).map((p) => `kit:${p}`)];
}

describe('the weapon in the death clips -- at or above the ground, or held to its recorded depth (GH-2680)', () => {
  it('every GLB under art/meshes parses', () => {
    expect(WEAPON_UNREAD, 'files the walk could not read').toEqual([]);
  });

  it('judges the clips a death plays: fall and fallAlt where the file has them, else down, and the corpses', () => {
    // The runtime's rule, restated (`meshClipOrFallback`): fall/fallAlt play themselves, else fall back to `down`.
    for (const w of WEAPON_FILES) {
      const has = (c: string): boolean => w.allClips.includes(c);
      const played = has('fall') ? ['fall', ...(has('fallAlt') ? ['fallAlt'] : [])] : has('down') ? ['down'] : [];
      for (const c of [...played, ...['wreck', 'wreckAlt'].filter(has)]) expect(w.clips, `${w.file}: ${c} is played for a death and not judged`).toContain(c);
    }
  });

  it('walks every weapon-carrying file on disk, and every table names one it walked', () => {
    const walked = WEAPON_FILES.map((w) => w.file);
    expect(walked.length, 'the walk over art/meshes found no file with a weapon').toBeGreaterThan(0);
    // The catalogue and the disk agree: every rigged file with a skinned `weapon` mesh was walked.
    for (const r of RIGS) {
      const json = readGlb(r.path).json;
      const skinned = (json.nodes ?? []).filter((n) => n.mesh !== undefined && n.skin !== undefined).map((n) => json.meshes![n.mesh!].name);
      if (skinned.includes('weapon')) expect(walked, `${r.file}: carries a weapon, not walked`).toContain(r.file);
    }
    for (const w of WEAPON_FILES) expect(w.clips.length, `${w.file}: a weapon and no death clip to judge it in`).toBeGreaterThan(0);
    for (const file of Object.keys(WEAPON_DRAWN_IN_DEATH)) expect(walked, `${file}: drawn, not walked`).toContain(file);
    for (const [file, clips] of Object.entries(WEAPON_UNDER)) {
      const w = WEAPON_FILES.find((x) => x.file === file);
      expect(w, `${file}: debt recorded, not walked`).toBeDefined();
      for (const [clip, lines] of Object.entries(clips)) {
        expect(w?.clips ?? [], `${file}: ${clip} is not one of its death clips`).toContain(clip);
        for (const key of Object.keys(lines)) {
          const [root, piece] = key.split(' ');
          expect(WEAPON_DRAWN_IN_DEATH[file] ?? [], `${file} ${clip}: ${key} -- no such man draws a weapon`).toContain(root);
          expect(w ? weaponPieces(w) : [], `${file} ${clip}: ${key} -- not a judged piece`).toContain(piece);
        }
      }
    }
  });

  it('every kit part on the weapon bone is judged, and no judged part rides another bone', () => {
    const onWeapon = new Set<string>();
    for (const w of WEAPON_FILES) {
      for (const { part, bone } of w.kitBones) {
        if (bone === 'weapon') { onWeapon.add(part); expect(WEAPON_KIT_PARTS, `${w.file}: kit part ${part} rides the weapon and is not judged`).toContain(part); }
        else expect(WEAPON_KIT_PARTS, `${w.file}: kit part ${part} is judged as weapon kit but rides ${bone}`).not.toContain(part);
      }
    }
    expect(onWeapon.size, 'no weapon-bone kit part found anywhere').toBeGreaterThan(0);
    for (const part of WEAPON_KIT_PARTS) expect([...onWeapon], `${part}: listed, but no walked table binds it to the weapon -- a stale entry`).toContain(part);
  });

  for (const w of WEAPON_FILES) {
    for (const clip of w.clips) {
      it(`${w.file} ${clip}: the weapon at or above the ground, or at its recorded depth`, () => {
        const pieces = weaponPieces(w);
        const read = measureLowestGear(w.path, clip, { meshes: w.weaponMesh ? ['weapon'] : [], kitParts: pieces.filter((p) => p.startsWith('kit:')).map((p) => p.slice(4)), exceptJoints: WEAPON_MESH_NOT_RIFLE[w.file] ?? [] });
        const drawn = (WEAPON_DRAWN_IN_DEATH[w.file] ?? []).flatMap((root) => pieces.map((piece) => `${root} ${piece}`));
        expect(read.map((f) => `${f.root} ${f.gear}`).sort(), `${w.file} ${clip}: who draws what (a weapon drawn here and not in WEAPON_DRAWN_IN_DEATH: add it, it is then judged)`).toEqual(drawn.sort());
        const debt = WEAPON_UNDER[w.file]?.[clip] ?? {};
        const keys = new Set(read.map((f) => `${f.root} ${f.gear}`));
        for (const key of Object.keys(debt)) expect.soft(keys.has(key), `${w.file} ${clip} ${key}: a line nobody read`).toBe(true);
        for (const f of read) {
          const key = `${f.root} ${f.gear}`;
          const mm = f.lowestM * 1000;
          const at = `${f.below} of ${f.total} under, lowest on ${f.joint} at ${f.atS.toFixed(3)} s`;
          expect.soft(f.instants, `${w.file} ${clip} ${key}: instants`).toBeGreaterThan(2);
          const line = debt[key];
          if (line === undefined) {
            expect.soft(mm, `${w.file} ${clip} ${key}: under the ground (${at})`).toBeGreaterThanOrEqual(0);
            continue;
          }
          expect.soft(mm, `${w.file} ${clip} ${key}: ${mm.toFixed(1)} mm -- out of the ground now; delete its line`).toBeLessThan(0);
          expect.soft(mm, `${w.file} ${clip} ${key}: ${mm.toFixed(1)} mm, deeper than its line's ${line} (${at})`).toBeGreaterThanOrEqual(line - WEAPON_PIN_MM);
          expect.soft(mm, `${w.file} ${clip} ${key}: ${mm.toFixed(1)} mm, shallower than its line's ${line}: shrink the line`).toBeLessThanOrEqual(line + WEAPON_PIN_MM);
        }
      }, 60_000);
    }
  }
});

/**
 * How the dead REST: the weapon's height, the body's float, and what sinks at the pelvis, head and left hand (GH-3014,
 * part of GH-2961 and GH-1572). The gates above hold the weapon and the back gear at or above the ground; none of them
 * asks the opposite question. A rifle can stand muzzle-down in the ground 400 mm clear of it, and a corpse can lie 80 mm
 * off the ground, and both pass. Four readings, each in every clip a death plays (`fall`, `fallAlt` and the corpses
 * `wreck`, `wreckAlt`) of every file the walk finds:
 *
 * 1. WEAPON HEIGHT: the top of the rifle (`weapon` mesh) at the clip's LAST instant, the corpse's rest, at most
 *    `WEAPON_REST_TOP_MAX_M` above the ground. A dropped weapon lies along the body; one standing 350-430 mm up is stuck
 *    in the ground. (No public photograph was found that shows how a rifle lies beside a fallen soldier, so the limit is
 *    a carbine's own width laid flat plus its magazine, not a reference.) The mortar tube (`prop`) is not a rifle.
 * 2. WEAPON FLOAT: the same piece's lowest vertex at that instant, at most `WEAPON_REST_FLOAT_MAX_M` above the ground.
 * 3. BODY FLOAT: the lowest vertex of the `uniform` mesh at that instant, at most `BODY_REST_FLOAT_MAX_M` above the
 *    ground (the boots and the face are not read: the toe can touch while the torso hangs).
 * 4. WHAT SINKS: the lowest vertex over the whole clip of the groin plate, the battle belt and the two night-vision
 *    sets (kit parts) and of the left hand (the `uniform` vertices the `_hand_L` joint dominates), at or above the ground.
 *
 * Limits come first, then today's faults as DEBT that may only shrink: each line is a two-sided pin at
 * `REST_PIN_MM` (it fails if the piece is worse than its line, if it improves by more than the pin so the line must
 * shrink, and when it is back inside its limit so the line must go). Anything with no line must be inside its limit.
 * The walk is from disk, and who is drawn is spelled out as literals, never read from the file judged.
 *
 * Read on 80d45b60f's bytes (22 Dec 2026), mm: weapon top 348-427 on inf_squad, yahalom, demo, inf_grenadier,
 * mortar_team's men and sarim_rifles, and 514 on sniper_team; Sarim's corpse rifle floats 47-49 (wreck) and 76-78
 * (wreckAlt); the Yahalom and Combat Engineers corpses lie 71-80 above the ground by `uniform` (their torso underside
 * 148-156), Sarim's backward fall 59-61, the robot dog 130; inf_squad's groin -150..-25, belt -88..-8, goggles -39..-7 and
 * left hand -39..-7.
 */
const REST_CLIPS: readonly string[] = ['fall', 'fallAlt', 'wreck', 'wreckAlt'];
const WEAPON_REST_TOP_MAX_M = 0.2;
const WEAPON_REST_FLOAT_MAX_M = 0.02;
const BODY_REST_FLOAT_MAX_M = 0.03;
const REST_PIN_MM = 1;

type RestDebt = Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>>;

/** One reading against its limit and its recorded line. `over` = the reading is on the faulty side when it is ABOVE the
 *  limit (height, float), else when it is BELOW it (a sink). Soft-expects, so every fault in a clip is named. */
function judgeRest(at: string, mm: number, limitMm: number, over: boolean, line: number | undefined, note: string): void {
  expect.soft(Number.isFinite(mm), `${at}: read nothing (${mm}); a NaN is neither above nor below any limit`).toBe(true);
  const faulty = over ? mm > limitMm : mm < limitMm;
  if (line === undefined) {
    expect.soft(faulty, `${at}: ${mm.toFixed(1)} mm, ${over ? 'above' : 'below'} the limit ${limitMm} mm (${note})`).toBe(false);
    return;
  }
  expect.soft(faulty, `${at}: ${mm.toFixed(1)} mm is inside its limit now; delete its line`).toBe(true);
  const worse = over ? mm - line : line - mm;
  expect.soft(worse, `${at}: ${mm.toFixed(1)} mm, worse than its line's ${line} (${note})`).toBeLessThanOrEqual(REST_PIN_MM);
  expect.soft(-worse, `${at}: ${mm.toFixed(1)} mm, better than its line's ${line}: shrink the line`).toBeLessThanOrEqual(REST_PIN_MM);
}

const WEAPON_TOP_ABOVE: RestDebt = {
  // GH-2955 (23 Dec 2026, the manager's ruling; GH-2680, GH-3014): each carbine stands muzzle-down at rest as the Rifle
  // Squad's does (388 to 427 there), until GH-2961's weapon-lay pass. The carbine alone: the launcher is read apart
  // (WEAPON_MESH_NOT_RIFLE), standing 1.1 m tall in `fall` and `wreck` by design. In `fall` and `wreck` the observer's
  // has no line (the seated slump lays it on its side, 103 mm). The GUNNER's has one since round 12 (24 Dec 2026, the
  // manager's brief: his carbine stays WITH him as slung, settling on his chest): it lies on its side ON him, he on
  // his back, so it is his chest that holds it 420 to 534 mm up, not a carbine standing. AWAITING THE MANAGER'S
  // RULING: the brief asked for the chest and this row's limit is the ground's.
  'at_team.glb': {
    fall: { 'at_fire_root weapon': 533.9 },
    wreck: { 'at_fire_root weapon': 533.9 },
    fallAlt: { 'at_fire_root weapon': 435.5, 'at_spot_root weapon': 416.7 },
    wreckAlt: { 'at_fire_root weapon': 435.5, 'at_spot_root weapon': 416.7 },
  },
  'demo_squad.glb': {
    fall: {
      'demo_a_root weapon': 360.4,
      'demo_b_root weapon': 368.2,
    },
    wreck: {
      'demo_a_root weapon': 360.4,
      'demo_b_root weapon': 368.2,
    },
  },
  'inf_grenadier.glb': {
    fall: {
      'gre0_root weapon': 268.6,
      'gre1_root weapon': 399.4,
      'gre2_root weapon': 268.3,
    },
    wreck: {
      'gre0_root weapon': 268.6,
      'gre1_root weapon': 399.4,
      'gre2_root weapon': 268.3,
    },
  },
  'inf_squad.glb': {
    fall: {
      'f0_root weapon': 403.3,
      'f1_root weapon': 387.9,
      'f2_root weapon': 426.7,
    },
    wreck: {
      'f0_root weapon': 403.3,
      'f1_root weapon': 387.9,
      'f2_root weapon': 426.7,
    },
  },
  'mortar_team.glb': {
    fall: {
      'mtr_crew0_root weapon': 385.8,
      'mtr_crew1_root weapon': 367.6,
      'mtr_no3_root weapon': 369.2,
    },
    wreck: {
      'mtr_crew0_root weapon': 385.8,
      'mtr_crew1_root weapon': 367.6,
      'mtr_no3_root weapon': 369.2,
    },
  },
  'sarim_rifles.glb': {
    fall: {
      'sar0_root weapon': 517.1,
      'sar1_root weapon': 515.2,
      'sar2_root weapon': 517.1,
    },
    fallAlt: {
      'sar0_root weapon': 425.9,
      'sar1_root weapon': 425.9,
      'sar2_root weapon': 423.3,
    },
    wreck: {
      'sar0_root weapon': 517.1,
      'sar1_root weapon': 515.2,
      'sar2_root weapon': 517.1,
    },
    wreckAlt: {
      'sar0_root weapon': 425.9,
      'sar1_root weapon': 425.9,
      'sar2_root weapon': 423.3,
    },
  },
  'sniper_team.glb': {
    wreck: {
      'snp_a_death_root weapon': 514,
    },
  },
  'yahalom_squad.glb': {
    fall: {
      'yah_a_root weapon': 366.5,
      'yah_b_root weapon': 347.6,
    },
    wreck: {
      'yah_a_root weapon': 366.5,
      'yah_b_root weapon': 347.6,
    },
  },
};
const WEAPON_REST_FLOATING: RestDebt = {
  // GH-2955 round 12 (24 Dec 2026): the gunner's carbine lies on his chest, he on his back (WEAPON_TOP_ABOVE's note);
  // its lowest point is on him, 420 mm up. AWAITING THE MANAGER'S RULING, as there.
  'at_team.glb': {
    fall: { 'at_fire_root weapon': 420.0 },
    wreck: { 'at_fire_root weapon': 420.0 },
  },
  'sarim_rifles.glb': {
    fall: {
      'sar0_root weapon': 49.4,
      'sar1_root weapon': 47.4,
      'sar2_root weapon': 49.4,
    },
    fallAlt: {
      'sar0_root weapon': 78.3,
      'sar1_root weapon': 78.3,
      'sar2_root weapon': 75.7,
    },
    wreck: {
      'sar0_root weapon': 49.4,
      'sar1_root weapon': 47.4,
      'sar2_root weapon': 49.4,
    },
    wreckAlt: {
      'sar0_root weapon': 78.3,
      'sar1_root weapon': 78.3,
      'sar2_root weapon': 75.7,
    },
  },
};
const BODY_FLOATING: RestDebt = {
  'demo_squad.glb': {
    fall: {
      'demo_a_root': 72.1,
      'demo_b_root': 79.5,
    },
    wreck: {
      'demo_a_root': 72.1,
      'demo_b_root': 79.5,
    },
  },
  'sarim_rifles.glb': {
    fall: {
      'sar0_root': 60.9,
      'sar1_root': 59,
      'sar2_root': 60.9,
    },
    wreck: {
      'sar0_root': 60.9,
      'sar1_root': 59,
      'sar2_root': 60.9,
    },
  },
  'ugv_recon_dog.glb': {
    wreck: {
      'dog_death_root': 129.8,
    },
  },
  'yahalom_squad.glb': {
    fall: {
      'yah_a_root': 78.3,
      'yah_b_root': 71.2,
    },
    wreck: {
      'yah_a_root': 78.3,
      'yah_b_root': 71.2,
    },
  },
};
const KIT_SINK_UNDER: RestDebt = {
  'inf_squad.glb': {
    fall: {
      'f0_root kit:battle_belt': -88.1,
      'f0_root kit:groin': -150,
      'f0_root kit:nvg_bino': -36,
      'f0_root kit:nvg_mono': -25,
      'f1_root kit:battle_belt': -62.6,
      'f1_root kit:groin': -93.8,
      'f1_root kit:nvg_bino': -39.3,
      'f1_root kit:nvg_mono': -28.3,
      'f2_root kit:battle_belt': -20.6,
      'f2_root kit:groin': -55.3,
      'f2_root kit:nvg_bino': -18.3,
      'f2_root kit:nvg_mono': -7.3,
      'f0_root joint:f0_hand_L': -31.3,
      'f1_root joint:f1_hand_L': -38.9,
      'f2_root joint:f2_hand_L': -7,
    },
    wreck: {
      'f0_root kit:battle_belt': -7.9,
      'f0_root kit:groin': -53.7,
      'f0_root kit:nvg_bino': -36,
      'f0_root kit:nvg_mono': -25,
      'f1_root kit:groin': -24.6,
      'f1_root kit:nvg_bino': -39.3,
      'f1_root kit:nvg_mono': -28.3,
      'f2_root kit:nvg_bino': -18.3,
      'f2_root kit:nvg_mono': -7.3,
      'f0_root joint:f0_hand_L': -29.6,
      'f1_root joint:f1_hand_L': -38.9,
      'f2_root joint:f2_hand_L': -7,
    },
  },
  'demo_squad.glb': {
    fall: {
      'demo_a_root kit:battle_belt': -1.8,
      'demo_a_root kit:groin': -28.3,
      'demo_b_root kit:groin': -21.3,
      'demo_a_root joint:demo_a_hand_L': -0.5,
    },
  },
  'yahalom_squad.glb': {
    fall: {
      'yah_a_root kit:groin': -28.6,
      'yah_b_root kit:battle_belt': -1.3,
      'yah_b_root kit:groin': -28.3,
    },
  },
  'mortar_team.glb': {
    fall: {
      'mtr_crew0_root joint:mtr_crew0_hand_L': -56.7,
      'mtr_crew1_root joint:mtr_crew1_hand_L': -57.3,
      'mtr_no3_root joint:mtr_no3_hand_L': -58.9,
    },
  },
};

/** Every skinned file with a `uniform` mesh and a death clip, and how many men it draws there (literal). */
const BODY_MEN: Readonly<Record<string, number>> = {
  'at_nlos_team.glb': 3,
  'at_team.glb': 2,
  'atgm_cell.glb': 2,
  'breach_team.glb': 2,
  'charge_squad.glb': 2,
  'demo_squad.glb': 2,
  'digger_crew.glb': 1,
  'inf_grenadier.glb': 3,
  'inf_medic_squad.glb': 2,
  'inf_squad.glb': 3,
  'manpad_team.glb': 2,
  'militia_cell.glb': 2,
  'mortar_crew.glb': 2,
  'mortar_team.glb': 3,
  'moto_rpg.glb': 2,
  'officer_engineer.glb': 2,
  'officer_fires.glb': 2,
  'officer_infantry.glb': 2,
  'recoilless_team.glb': 2,
  'recon_zikit.glb': 3,
  'rpg_team.glb': 2,
  'sarim_rifles.glb': 3,
  'sniper_team.glb': 2,
  'ugv_recon_dog.glb': 1,
  'wounded_kdf.glb': 1,
  'wounded_sarim.glb': 1,
  'yahalom_squad.glb': 2,
};

/** The pelvis, head and hand pieces, per kitted file: the kit parts by name and the left-hand joints by bone. */
const REST_SINK_GEAR: Readonly<Record<string, { readonly kitParts: readonly string[]; readonly handJoints: readonly string[]; readonly roots: readonly string[] }>> = {
  'inf_squad.glb': { kitParts: ['groin', 'battle_belt', 'nvg_bino', 'nvg_mono'], handJoints: ['f0_hand_L', 'f1_hand_L', 'f2_hand_L'], roots: ['f0_root', 'f1_root', 'f2_root'] },
  'demo_squad.glb': { kitParts: ['groin', 'battle_belt', 'nvg_bino', 'nvg_mono'], handJoints: ['demo_a_hand_L', 'demo_b_hand_L'], roots: ['demo_a_root', 'demo_b_root'] },
  'yahalom_squad.glb': { kitParts: ['groin', 'battle_belt', 'nvg_bino', 'nvg_mono'], handJoints: ['yah_a_hand_L', 'yah_b_hand_L'], roots: ['yah_a_root', 'yah_b_root'] },
  'mortar_team.glb': { kitParts: [], handJoints: ['mtr_crew0_hand_L', 'mtr_crew1_hand_L', 'mtr_no3_hand_L'], roots: ['mtr_crew0_root', 'mtr_crew1_root', 'mtr_no3_root'] },
};

/** GLBs the rest walk could not parse: reported by the first test, never skipped silently. */
const REST_UNREAD = new Set<string>();
function restFiles(needMesh: string): { file: string; path: string; clips: string[] }[] {
  const out: { file: string; path: string; clips: string[] }[] = [];
  for (const rel of readdirSync(MESHES, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.glb')).sort()) {
    let json: ReturnType<typeof readGlb>['json'];
    try { json = readGlb(`${MESHES}${rel}`).json; } catch (e) { REST_UNREAD.add(`${rel}: ${e instanceof Error ? e.message : String(e)}`); continue; }
    if ((json.skins ?? []).length === 0) continue;
    const skinned = (json.nodes ?? []).filter((n) => n.mesh !== undefined && n.skin !== undefined).map((n) => json.meshes![n.mesh!].name);
    if (!skinned.includes(needMesh)) continue;
    const clips = (json.animations ?? []).map((a) => a.name ?? '').filter((c) => REST_CLIPS.includes(c));
    if (clips.length > 0) out.push({ file: rel, path: `${MESHES}${rel}`, clips });
  }
  return out;
}
const REST_BODY_FILES = restFiles('uniform');
const REST_WEAPON_FILES = restFiles('weapon');
const REST_READS = new Map<string, ReturnType<typeof measureLowestGear>>();
function restRead(path: string, clip: string, spec: { meshes: string[]; kitParts: string[]; joints?: string[]; exceptJoints?: string[] }): ReturnType<typeof measureLowestGear> {
  const key = `${path}|${clip}|${spec.meshes.join()}|${spec.kitParts.join()}|${(spec.joints ?? []).join()}|${(spec.exceptJoints ?? []).join()}`;
  if (!REST_READS.has(key)) REST_READS.set(key, measureLowestGear(path, clip, spec));
  return REST_READS.get(key)!;
}

describe('how the dead rest -- the weapon\'s height and float, the body\'s float, what sinks (GH-3014)', () => {
  it('walks both sets from disk, and every table names what it walked', () => {
    expect([...REST_UNREAD], 'GLBs the walk could not read').toEqual([]);
    expect(REST_BODY_FILES.length, 'the walk found no body with a death clip').toBeGreaterThan(10);
    expect(REST_WEAPON_FILES.length, 'the walk found no weapon with a death clip').toBeGreaterThan(5);
    for (const f of Object.keys(BODY_MEN)) expect(REST_BODY_FILES.map((x) => x.file), `${f}: counted, not walked`).toContain(f);
    for (const f of REST_BODY_FILES.map((x) => x.file)) expect(Object.keys(BODY_MEN), `${f}: walked, its men not counted`).toContain(f);
    for (const [name, table] of Object.entries({ WEAPON_TOP_ABOVE, WEAPON_REST_FLOATING, BODY_FLOATING, KIT_SINK_UNDER })) {
      for (const [file, clips] of Object.entries(table)) {
        const w = [...REST_BODY_FILES, ...REST_WEAPON_FILES].find((x) => x.file === file);
        expect(w, `${name}: ${file} is not walked`).toBeDefined();
        for (const clip of Object.keys(clips)) expect(w?.clips ?? [], `${name}: ${file} has no clip ${clip}`).toContain(clip);
      }
    }
  });

  // GH-2955: the exclusion can fail, both ways. Without it the gunner's row reads the standing launcher (over a metre
  // tall, and red against any rifle limit or line); with it the row still reads his carbine, vertex for vertex the
  // observer's count, so the carbine's own fault is not hidden with the launcher.
  it('at_team: the rifle rows read the gunner\'s carbine apart from the launcher', () => {
    const path = `${MESHES}at_team.glb`;
    const except = [...WEAPON_MESH_NOT_RIFLE['at_team.glb']];
    for (const clip of ['fall', 'wreck']) {
      // the launcher stands here: its row reads its top
      // (24 Dec 2026: the launcher is its own mesh, role `launcher`, and a row of its own here)
      const whole = measureLowestGear(path, clip, { meshes: ['launcher'], kitParts: [] }).find((r) => r.root === 'at_fire_root');
      const gunner = measureLowestGear(path, clip, { meshes: ['weapon'], kitParts: [], exceptJoints: except }).find((r) => r.root === 'at_fire_root');
      expect(whole && gunner, `${clip}: both read`).toBeTruthy();
      if (!whole || !gunner) continue;
      expect(whole.restHighestM, `${clip}: the launcher's row reads its top`).toBeGreaterThan(1.0);
      expect(whole.total, `${clip}: the launcher's own vertices, none of them in the rifle row`).toBeGreaterThan(3000);
      expect(measureLowestGear(path, clip, { meshes: ['weapon'], kitParts: [] }).find((r) => r.root === 'at_fire_root')?.total, `${clip}: the gunner's weapon mesh is his carbine alone`).toBe(gunner.total);
      // his carbine, read alone, lies on his chest (round 12): half the launcher's height, and its own debt line
      expect(gunner.restHighestM, `${clip}: his carbine lies on him, not at the launcher's height`).toBeLessThan(0.6);
      const observer = measureLowestGear(path, clip, { meshes: ['weapon'], kitParts: [], exceptJoints: except }).find((r) => r.root === 'at_spot_root');
      expect(observer?.restHighestM, `${clip}: the observer's carbine lies low`).toBeLessThan(WEAPON_REST_TOP_MAX_M);
    }
    for (const clip of ['fallAlt', 'wreckAlt']) {
      // the Rifle Squad's fall: the carbine's own fault is still read with the launcher left out
      const apart = measureLowestGear(path, clip, { meshes: ['weapon'], kitParts: [], exceptJoints: except });
      const gunner = apart.find((r) => r.root === 'at_fire_root'), observer = apart.find((r) => r.root === 'at_spot_root');
      expect(gunner && observer, `${clip}: both read`).toBeTruthy();
      if (!gunner || !observer) continue;
      expect(gunner.restHighestM, `${clip}: the carbine is still read, standing`).toBeGreaterThan(WEAPON_REST_TOP_MAX_M);
      expect(gunner.restHighestM).toBeLessThan(0.6);
      expect(gunner.lowestM, `${clip}: and still read under the ground`).toBeLessThan(-0.3);
      // his carbine is the observer's, less the glove faces dropped from the observer's copy
      expect(gunner.total).toBeGreaterThanOrEqual(observer.total);
      // (315 vertices of dropped glove faces, and the glasses and strap, 174, read apart)
      expect(gunner.total - observer.total).toBeLessThan(500);
    }
    // a file with no entry reads byte for byte what it read without the field
    const sq = `${MESHES}inf_squad.glb`;
    expect(measureLowestGear(sq, 'wreck', { meshes: ['weapon'], kitParts: [], exceptJoints: [] })).toEqual(measureLowestGear(sq, 'wreck', { meshes: ['weapon'], kitParts: [] }));
  }, 120_000);

  for (const w of REST_WEAPON_FILES) {
    for (const clip of w.clips) {
      it(`${w.file} ${clip}: the rifle lies low and rests on the ground`, () => {
        const read = restRead(w.path, clip, { meshes: ['weapon'], kitParts: [], exceptJoints: [...(WEAPON_MESH_NOT_RIFLE[w.file] ?? [])] }).filter((r) => r.root !== 'prop');
        const drawn = (WEAPON_DRAWN_IN_DEATH[w.file] ?? []).filter((r) => r !== 'prop');
        expect(read.map((r) => r.root).sort(), `${w.file} ${clip}: who draws a rifle`).toEqual([...drawn].sort());
        for (const r of read) {
          expect.soft(r.instants, `${w.file} ${clip} ${r.root}: instants`).toBeGreaterThan(2);
          judgeRest(`${w.file} ${clip} ${r.root} weapon top`, r.restHighestM * 1000, WEAPON_REST_TOP_MAX_M * 1000, true, WEAPON_TOP_ABOVE[w.file]?.[clip]?.[`${r.root} weapon`], 'it stands up');
          judgeRest(`${w.file} ${clip} ${r.root} weapon float`, r.restLowestM * 1000, WEAPON_REST_FLOAT_MAX_M * 1000, true, WEAPON_REST_FLOATING[w.file]?.[clip]?.[`${r.root} weapon`], 'it floats');
        }
      }, 60_000);
    }
  }

  for (const b of REST_BODY_FILES) {
    for (const clip of b.clips) {
      it(`${b.file} ${clip}: the body lies on the ground`, () => {
        const read = restRead(b.path, clip, { meshes: ['uniform'], kitParts: [] });
        expect(read.length, `${b.file} ${clip}: men read`).toBe(BODY_MEN[b.file] ?? -1);
        for (const r of read) judgeRest(`${b.file} ${clip} ${r.root} body`, r.restLowestM * 1000, BODY_REST_FLOAT_MAX_M * 1000, true, BODY_FLOATING[b.file]?.[clip]?.[r.root], 'it floats');
      }, 60_000);
    }
  }

  for (const [file, spec] of Object.entries(REST_SINK_GEAR)) {
    const walked = REST_BODY_FILES.find((x) => x.file === file);
    for (const clip of walked?.clips ?? []) {
      it(`${file} ${clip}: the groin, belt, goggles and left hand clear the ground`, () => {
        const kit = spec.kitParts.length > 0 ? restRead(walked!.path, clip, { meshes: [], kitParts: [...spec.kitParts] }) : [];
        const hands = restRead(walked!.path, clip, { meshes: [], kitParts: [], joints: [...spec.handJoints] });
        const read = [...kit, ...hands];
        // Who wears what: every man wears every kit piece and has a hand, or the gate read nothing it should have.
        expect(read.map((r) => `${r.root} ${r.gear}`).sort(), `${file} ${clip}: who wears what`).toEqual(
          [...spec.roots.flatMap((root) => spec.kitParts.map((p) => `${root} kit:${p}`)), ...spec.roots.map((root, i) => `${root} joint:${spec.handJoints[i]}`)].sort()
        );
        for (const r of read) judgeRest(`${file} ${clip} ${r.root} ${r.gear}`, r.lowestM * 1000, 0, false, KIT_SINK_UNDER[file]?.[clip]?.[`${r.root} ${r.gear}`], 'it sinks');
      }, 60_000);
    }
  }
});
