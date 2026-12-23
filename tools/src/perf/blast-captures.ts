/**
 * The blast contact sheet: ten seconds of motion after a vehicle dies and
 * after a mortar bomb lands, before and after the WP-A1.2 art change
 * (`docs/superpowers/specs/2026-09-19-art-blast-design.md`, Decisions R-E,
 * R-L, R-M).
 *
 *   pnpm blast:capture -- --label=before
 *   pnpm blast:capture -- --label=after --only=mbt_lavi
 *   pnpm blast:capture -- --label=before --only=mbt_lavi --toggles-only --pin   (GH-1785: stage at an absolute tick)
 *
 * R-L is why this file exists at all: the golden visual gate is structurally
 * blind to this package. `VEHICLE_SCENARIO` parks the sandbox force at tick
 * 140 with nothing dying and no indirect round in the air, and `combat` --
 * the one capture with real kills -- is `gated: false` with no layer checks
 * because its scene does not hold still. So a blast appears in no gated
 * frame, and this sheet is the only visual evidence the project can produce
 * for the work. R-E makes the BEFORE set come first, at the branch base:
 * an instrument built after the change is an instrument nobody can trust to
 * have seen the change.
 *
 * ## This is a retarget of `death-captures.ts`, not a new instrument
 *
 * Three behaviours are INHERITED from that file rather than re-derived here,
 * and each one was paid for once already:
 *
 * 1. **The frame loop is frozen with `FREEZE_FRAME_LOOP_SCRIPT`**, never a
 *    `sleep()`. `step()`'s own paint must be the last paint, or the picture
 *    is whichever frame the compositor happened to hold -- the failure that
 *    cost the golden gate a 28% false-red rate
 *    (`capture-protocol.ts`'s own note).
 * 2. **Every frame after that is pumped EXPLICITLY** (`renderer.frame(1,
 *    FRAME_MS)`), because rAF is throttled in a hidden tab and a
 *    frame-driven read comes back stale with no error.
 * 3. **The subjects are spawned, never found.** The sandbox force's own
 *    vehicles are placed by the map, several of the interesting ones are
 *    hostile, and a hostile draws nothing until a friendly sees its tile.
 *    A side-0 parade on the open northern band (rows 0-7 of
 *    `beit_sahwan_outskirts` are open ground end to end) is visible by
 *    construction and at a tile the camera can be centred on exactly --
 *    `wreck-captures.ts`'s reasoning, unchanged.
 *
 * ## What differs from the infantry sheet
 *
 * **The window is ten seconds, not 1.5.** G0 #14: the lead judges this on
 * motion, and the thing being judged is a smoke column that is supposed to
 * outlive the fireball by twenty times. 200 ms is the coarsest step at which
 * a 450 ms fireball (`EXPLOSION_BURST_DEFAULT_DURATION_MS`) still lands on
 * more than one frame; a ladder that could miss it entirely would photograph
 * the smoke and call it a blast.
 *
 * **One subject is not a unit at all.** `mode: 'impact'` drives a real
 * `mortar_team` to fire a real round and starts its ladder on the frame
 * `shellHasLanded` fires (`ThreeRenderer.updateFx`), which is the frame
 * `spawnShellImpactFx` spawns the burst on. There is no attack-ground
 * command in this sim, so the tube has to ACQUIRE something: a `digger_crew`
 * stands at the impact tile as bait (the one hostile in the roster with no
 * weapons at all, so it cannot shoot the tube off its feet while the round
 * is in the air) and is taken off the field with `removeFromPlay` -- an
 * abduction, not a death, so no wreck and no death clip -- the moment the
 * bomb is up. The bomb therefore lands on genuinely empty ground.
 *
 * **It runs the R-M toggle A/B**, and on the before-set that reports two
 * zeroes with a reason attached, because neither layer exists yet. That is
 * the correct before-reading, not a failure.
 *
 * ## The one uncertainty, measured rather than assumed
 *
 * `__lions.step(n)` ends with `renderer.frame(1, lastFrameMs)`, and
 * `lastFrameMs` is a closure variable in `main.ts` this harness cannot read
 * or set. A kill has to go through one `step(1)` (the `destroyed` event is
 * drained inside `runTick`), so the burst is already `lastFrameMs` old on
 * the frame it first draws. The FX managers are handed the RAW `dtMs`
 * (`updateFx`: `explosionBursts.step(dtMs)`), and `smokeClockMs` accumulates
 * exactly that same raw total -- so the offset is READ, once, from a dry
 * `step(1)` at boot, printed, written into the sheet, and compensated for:
 * every ladder rung from the second onwards lands on its nominal age
 * exactly, and rung zero records the age it actually has.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HERO_PIN_TICK,
  conditionsLine,
  parseCaptureConditions,
  pinLine,
  pinTickScript,
  videoSeed,
  type CaptureConditions,
  type PinResult,
} from './hero-capture-conditions';
import { WRECKS_READY_SCRIPT, wrecksReadyRefusal } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';
import { isMain } from '../../is-main.mjs';

// ---------------------------------------------------------------------------
// The pure half. Imported by `blast-captures.test.ts`, which must not pull
// playwright into `pnpm test` -- so everything browser-shaped below is behind
// a dynamic import inside `main()`, the way `baseline.test.ts` keeps
// `capture-protocol.ts` importable without `browser.ts`.
// ---------------------------------------------------------------------------

/** The window the lead judges on (G0 #14), in milliseconds. */
export const SAMPLE_WINDOW_MS = 10_000;
/** The rung spacing. See `SAMPLE_MS`. */
export const SAMPLE_EVERY_MS = 200;

/**
 * The sample times, inclusive of both ends.
 *
 * Starts at 0 deliberately: frame zero is the only frame that shows the
 * flash, and a ladder that began at `everyMs` would photograph a blast whose
 * first act had already happened.
 *
 * Refuses a step that does not divide the window rather than silently
 * truncating -- a ladder that stops at 9.9 s of a 10 s window is a sheet
 * whose last rung is not the rung anyone quoted.
 */
export function sampleLadder(windowMs: number, everyMs: number): number[] {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error(`sampleLadder: windowMs must be a positive finite number, got ${windowMs}`);
  }
  if (!Number.isFinite(everyMs) || everyMs <= 0) {
    throw new Error(`sampleLadder: everyMs must be a positive finite number, got ${everyMs}`);
  }
  if (windowMs % everyMs !== 0) {
    throw new Error(
      `sampleLadder: a step of ${everyMs} ms does not divide a ${windowMs} ms window evenly ` +
        `(${windowMs} % ${everyMs} = ${windowMs % everyMs}). Pick a step that divides it, rather ` +
        'than accepting a ladder whose last rung is not the end of the window.'
    );
  }
  const out: number[] = [];
  for (let ms = 0; ms <= windowMs; ms += everyMs) out.push(ms);
  return out;
}

/** The ten-second ladder every subject is photographed on. 51 rungs. */
export const SAMPLE_MS: readonly number[] = sampleLadder(SAMPLE_WINDOW_MS, SAMPLE_EVERY_MS);

/** `mbt_lavi`'s ladder: `SAMPLE_MS` with one more rung, 100 ms, where its `bloom` toggle is read (GH-1785). Every other
 *  rung, and so every other layer's toggle rung, is today's. */
export const LAVI_LADDER_MS: readonly number[] = [0, 100, ...SAMPLE_MS.slice(1)];

/**
 * `collapse` (polish VR-22) levels a BUILDING through `Sim.debugDestroyStructure`
 * and starts its ladder on the tick that drains the `structureDestroyed`
 * event. The subject's tile is the structure's own; `typeId` is the SPOTTER --
 * a side-0 body parked `spotterAt` so fog lifts over the building, which is a
 * black rectangle otherwise. The spotter is a `dozer_d9` because it carries no
 * weapon: a spotter that could fire would put its own muzzle lights in the pool
 * the collapse is being measured in.
 */
export type BlastMode = 'kill' | 'impact' | 'collapse' | 'strike' | 'fire' | 'aps' | 'smoke' | 'charge' | 'kamikaze' | 'volley';

/*
 * GH-85 adds four modes, one per effect trigger the renderer now dispatches
 * that no blast mode can reach. Each drives the REAL sim to the event, by
 * hand (`sim.tick()` + `snapshot()` + `onEvents()`, with a 50 ms frame
 * between ticks so rounds in flight move as they would at 20 Hz), and starts
 * its ladder on the frame the effect spawns:
 *
 * - `strike`: a side-0 `shooterId` opens fire on a side-1 hull (`typeId`) and
 *   rung zero is the frame its last round in the air lands -- where
 *   `armor_ricochet`/`armor_penetration` throw (`wantPenetrated` picks which).
 * - `fire` (Defilade T4): `strike`'s staging, but rung zero is the frame the
 *   `shooterId`'s first round goes OFF -- the `fire` event, where the muzzle
 *   flash, its bloom and its flipbook (`fire_apfsds`'s recipe) spawn. The
 *   hull it shoots at is a `dozer_d9` (`typeId`), unarmed, so nothing shoots
 *   back into the frame.
 * - `aps`: a side-1 `shooterId` launches at the side-0 hull (`typeId`, the
 *   one APS carrier) and is taken off the field the moment the round is up,
 *   so the hull has no one to shoot back at; rung zero is the `aps` tick.
 * - `smoke`: the hull lays a screen at `smokeAt`; rung zero is the tick.
 * - `charge`: a side-0 `shooterId` sapper throws a charge at a side-1 body
 *   (`typeId`) standing a tile off; rung zero is the tick after the charge
 *   resolves, when a charge no event names goes off (`resolveOverdueCharges`).
 *
 * - `kamikaze` (GH-85, later): a side-0 `shooterId` munition (a drone) dives
 *   on a side-1 body (`typeId`) and its warhead goes off; rung zero is the
 *   tick the munition's own `destroyed` names its target, the tick
 *   `ThreeRenderer` reads as the detonation. Every side-1 unit the sandbox
 *   placed is taken off the field first, because a munition steers itself
 *   at the nearest enemy its side has identified, order or no order.
 *
 * The hostile in `strike`, `aps`, `charge` and `kamikaze` is spawned in the TRIGGER, not
 * up front: `waitForMeshes` steps the sim while it waits, and a hostile on the
 * field then would start the fight before anything is photographed. Its mesh
 * is fetched first by a decoy parked out of everyone's sight (`decoyAt`),
 * taken off the field before the trigger.
 */

export interface BlastSubject {
  /** This subject's own name: the file prefix, the sheet row, and what
   *  `--only=<id>` selects on. Distinct across the set. It is the unit type id
   *  too wherever `typeId` is absent, which is every subject the before-set
   *  was taken with. */
  readonly id: string;
  /** The unit type to spawn, when it is not `id` -- the same vehicle
   *  photographed on different ground needs different names and the same
   *  body. */
  readonly typeId?: string;
  readonly mode: BlastMode;
  /** The tile the blast happens on, and the tile the camera is centred on.
   *  For `kill` that is where the vehicle stands; for `impact` it is where
   *  the bomb lands. */
  readonly x: number;
  readonly y: number;
  /** One line for the sheet: why this subject is in the set. */
  readonly why: string;
  /** `impact` only: how far west of the impact tile the tube stands. It has
   *  to clear the weapon's own `min_range_tiles` (`mortar_60`: 4) and sit
   *  inside its `sight_tiles` (7), because nothing else on this field can
   *  spot for it -- `selectTarget` (`sim.ts`) gates every shot on per-side
   *  identification, indirect weapons included. */
  readonly standoffTiles?: number;
  /** `impact` only: the hostile the tube must acquire. `digger_crew` is the
   *  one enemy type in the roster with an empty `weapons` array, so it can
   *  be a legal target (civilians, side 2, never are) without shooting back
   *  at a 350 hp crew during the seconds the round is in the air. */
  readonly baitId?: string;
  /** `collapse` only: the tile the unarmed spotter is parked on. Chosen OUTSIDE
   *  the 600x400 ladder crop at zoom 2.5 and inside its 7-tile sight of the
   *  building's near corner, so it lifts the fog without standing in the
   *  picture. */
  readonly spotterAt?: readonly [number, number];
  // `kamikaze` reads `spotterAt` too: its decoy (the target's own type, on
  // side 0, so the munition never dives on it) is parked there and kept, for
  // the reason the collapse's spotter exists. The munition was the only eye
  // on its target, and once it has gone off a surviving hostile hull sinks
  // back under the fog -- measured: the first `kamikaze_armour` run drew no
  // D9 at the 2000 ms rung and read `decals` 10923 px / 2.1289, the next two
  // drew it and read 373 px / 0.1600, one detonation tick apart.
  /** This subject's ladder zoom, when the top of the clamp frames nothing but
   *  the subject itself. Absent means `LADDER_ZOOM` (2.5). A house fills the
   *  whole 600x400 crop at 2.5, so its light -- which falls on the ground
   *  AROUND it -- had no ground in the picture to land on. */
  readonly ladderZoom?: number;
  /** The map this subject is photographed on. Absent means the parade map
   *  (`beit_sahwan_outskirts`), which is every subject the before-set carries,
   *  so the comparison half of this sheet is untouched by the relief half. */
  readonly map?: string;
  /** Sandbox flags appended to this subject's own page URL.
   *  Absent means none. Subjects are grouped by (map, flags, isolation) and
   *  one page is booted per group, so a flag costs one page load and never
   *  leaks into another subject's frame. */
  readonly flags?: readonly string[];
  /** This subject's own ladder, when the ten-second one would be waste. The
   *  comparison subjects keep `SAMPLE_MS` because the before-set was taken on
   *  it; a subject that exists to answer ONE question about the first half
   *  second does not need fifty photographs of settled ground. */
  readonly ladderMs?: readonly number[];
  /** Give this subject a page of its own. For a subject that changes the
   *  world around it -- a firefight -- rather than only its own tile. */
  readonly isolate?: boolean;
  /** Stage a firefight beside the subject before killing it, so the blast's
   *  own light lands in a pool already contending with muzzle flashes
   *  (`FLASH_CAPACITY` is 8). Implies `isolate`. */
  readonly firefight?: boolean;
  /**
   * Deliver the kill by hand -- `sim.tick()` + `renderer.snapshot()` +
   * `renderer.onEvents()`, which is `main.ts`'s own `runTick` minus the audio
   * and mission calls -- instead of through `__lions.step(1)`.
   *
   * **This is the only way the hit-stop is photographable at all, and the
   * reason is arithmetic.** `step(1)` ends with `renderer.frame(1,
   * lastFrameMs)`, and the latched `lastFrameMs` on this machine is ~93 ms
   * (see the header). `requestHitStop` asks for 70, `stepHitStop` then drains
   * `max(0, 70 - 93) = 0` and reports `frozen: false` -- so the ENTIRE freeze
   * is consumed by the one frame that delivers the kill, without a single
   * frame ever being held, and the shake is already 93 ms old on the frame it
   * first draws. Driving the tick by hand and pumping 16 ms frames afterwards
   * leaves the freeze intact and rung zero at a true age of zero.
   *
   * The three comparison subjects deliberately do NOT carry this: the
   * before-set was taken through `step(1)` and a trigger change would make
   * every early rung incomparable.
   */
  readonly handTick?: boolean;
  /** Record the per-frame probe through the first `PROBE_WINDOW_MS`: the
   *  hit-stop's own remaining time, the shake's screen-pixel offset at BOTH
   *  ends of `main.ts`'s zoom clamp, and whether the blast's light is still in
   *  the pool. Expensive (two extra zero-time repaints per pumped frame), so
   *  one subject carries it: the full-power reference. */
  readonly probe?: boolean;
  /**
   * Layers this subject RECORDS but does not vote on, each a named exemption
   * with its own measured numbers in `why`.
   *
   * The same shape `baseline.ts` gives a scenario: a scenario declares
   * `layerChecks` for the layers its framing is a good witness for and judges
   * nothing else, because a framing that cannot see a layer would vote zero on
   * a healthy tree. An exemption here is SELF-CLEANING -- a subject that
   * abstains and then clears the floor anyway FAILS the run and says to delete
   * the exemption, the demotion rule `mesh_gait.test.ts` already uses for its
   * named outliers.
   */
  readonly abstains?: readonly string[];
  /**
   * A NEGATIVE witness: for these layers the subject asserts the toggle moves
   * the frame by AT MOST the ceiling (at the layer's `toggleAtMs` rung for the
   * subject), instead of at least the floor. For "nothing of this layer is
   * alive at this age" -- an abstention only proves a reading is under the
   * (large) floor, and a ceiling pins it near zero. The subject does not vote
   * on the floor for that layer (`subjectVotesOn` is false for it).
   */
  readonly ceilings?: Readonly<Partial<Record<string, LayerCeiling>>>;
  /** GH-85 modes: the unit that fires (strike, aps, charge). */
  readonly shooterId?: string;
  /** `strike` only: photograph a round the plate stops (false) or one that
   *  goes through (true). */
  readonly wantPenetrated?: boolean;
  /** `smoke` only: where the screen is laid, as an offset from the subject. */
  readonly smokeAt?: readonly [number, number];
  /** Advance the ladder on the SIM clock -- a hand tick and a 50 ms frame per
   *  50 ms of ladder -- rather than by frames alone. For an effect dated off
   *  sim time (`wreck_smoulder`), which a frame-only ladder would freeze. */
  readonly simClock?: boolean;
  /** `false` for a subject that witnesses none of the blast layers in
   *  `LAYER_FLOORS`: its toggle A/B is not run and it votes on nothing. Not an
   *  abstention -- an abstention records a reading it does not vote on, and
   *  these subjects have no layer they are a witness for. */
  readonly toggles?: false;
  /**
   * Run, record and vote on THESE layers only. For a subject that is a
   * witness for one layer alone (`smoke_eitan` and `smoke-screen`): without it
   * the subject would also be asked to clear every other floor, where a smoke
   * screen moves nothing. A layer in `OPT_IN_LAYERS` is run only by a subject
   * that names it here.
   */
  readonly votesOnly?: readonly string[];
  /**
   * This subject's own toggle rung for a layer, in ms, where the layer's
   * `LayerFloor.toggleAtMs` would miss the effect. Same rule as that field:
   * the first ladder rung at or past it. A `kamikaze` detonation's light is
   * `missile_impact.json`'s, which decays in 200 ms against a vehicle kill's
   * 500 -- at the layer's own 200 ms rung it has already gone out.
   */
  readonly toggleAtMs?: Readonly<Partial<Record<string, number>>>;
  /** The tile the camera centres on, when it is not the blast tile. A `fire`
   *  subject's effect is at the MUZZLE, `standoffTiles` west of the tile its
   *  target stands on, and a crop centred on the target put the shooter
   *  half out of frame. */
  readonly cameraAt?: readonly [number, number];
  /** A `fire` subject whose frame must be the SHOT alone: if the round kills
   *  its target on the fire tick, the frame is a vehicle kill with a muzzle in
   *  it, so the trigger is refused and the run fails (`lavi_fire`, Task 7
   *  fix round 1). */
  readonly targetSurvives?: boolean;
  // ---- The hero-moment fields (`HERO_SUBJECTS`, docs/art/hero-moments.md "Capture requests"). No subject in
  // ---- `BLAST_SUBJECTS` carries any of them, so the default run reads none of them.
  /** The capture request this subject answers (`C1`..`C4`), for the manifest. */
  readonly hero?: string;
  /** `impact` only: centre the camera on the tile the round actually lands on (the shell's own target, read off
   *  the renderer), not the bait's tile. A 0.45-accuracy howitzer does not land where it was aimed. */
  readonly followImpact?: boolean;
  /** Before this subject is spawned, take every living unit (either side) within this many tiles of its tile off
   *  the field (`removeFromPlay`, no wreck), so nothing the sandbox placed fires into, or stands in, the frame --
   *  and every side-1 unit ANYWHERE on the map, because identification is per side and an anti-armour gun ranks a
   *  disarmed hull as far off (`ANTI_ARMOR_SOFT_RANK_SQ`, sim.ts): any armed hostile the side has identified then
   *  takes the 120's attention. Measured: on the sandbox the C3 shooter fired its gun ONCE in 1200 ticks; headless,
   *  on an empty map, the same duel killed from the rear at tick 149 and from the front at tick 282. */
  readonly clearTiles?: number;
  /** `volley` only: which side of the target the shooter stands, `standoffTiles` off. A spawned body faces east
   *  (facing 0), so `west` puts the shooter on its REAR arc and `east` on its FRONT. Default `west`. */
  readonly shooterFrom?: 'west' | 'east';
  /** `volley` only: what rung zero is. `destroyed`: the tick the target's own `destroyed` event lands (a kill
   *  delivered by fire, not by `debugKill`). `landed`: the frame the shooter's first round comes down. `killed`:
   *  `destroyed`, then that tick's own frame is presented -- the frame the KILLING round comes down. For C1: a ragdoll is offered only when
   *  a unit dies (`ThreeRenderer`'s mesh-death fork), never for one man of a squad, so "a body goes down" is the
   *  whole rifle section's `destroyed`, and rung zero is the round that does it. */
  readonly until?: 'destroyed' | 'landed' | 'killed';
  /** `volley` only: how many shooters of `shooterId`, stacked north-south one tile apart and centred on the
   *  subject's row (`volleyShooterTiles`). Absent means one. */
  readonly shooters?: number;
  /** `volley` with `until: 'destroyed'`: the arc the KILLING penetration must have struck (the sim's own
   *  `impact` event). Anything else refuses the subject rather than photographing the wrong kill. */
  readonly wantArc?: 'front' | 'side' | 'rear';
  /** A side-0 eye on the target, DISARMED, parked at this offset (tiles) from the subject's tile. The renderer draws
   *  a hostile only while its side sees it now, and a shooter at the edge of its own sight can fire on a target it
   *  identified earlier while the target itself is not drawn. Measured on C1's 155: the `spg_long_range` (sight 7,
   *  optics 0.9) at 6.5 tiles fired on the rifle section, which was alive, on its tile and holding a mesh at the
   *  landing, and drew in no frame. `recon_zikit` sees 14 tiles; parked 11 off it is out of a zoom-2.5 frame. */
  readonly spotter?: { readonly typeId: string; readonly at: readonly [number, number] };
}

/** A `volley` subject's shooter tiles: `shooters` (default 1) of them, `standoffTiles` off the subject on the side
 *  `shooterFrom` names (default west), stacked one tile apart north-south and centred on its row. Computed here,
 *  outside the page, and handed in, so the headless kill test stages exactly what the capture stages. */
export function volleyShooterTiles(
  s: Pick<BlastSubject, 'x' | 'y' | 'standoffTiles' | 'shooterFrom' | 'shooters'>
): [number, number][] {
  const n = s.shooters ?? 1;
  const x = s.x + (s.standoffTiles ?? 6) * (s.shooterFrom === 'east' ? 1 : -1);
  return Array.from({ length: n }, (_, k): [number, number] => [x, s.y + k - (n - 1) / 2]);
}

/** Where a subject's camera is centred: `cameraAt`, else the blast tile. */
export function cameraTileOf(s: Pick<BlastSubject, 'x' | 'y' | 'cameraAt'>): [number, number] {
  return s.cameraAt === undefined ? [s.x, s.y] : [s.cameraAt[0], s.cameraAt[1]];
}

/**
 * The relief subjects' ladder (and the retired `&nomesh` one's): the fireball,
 * the wreck swap, and
 * the settled mark. Seven rungs, not fifty -- these subjects answer a question
 * about a mark on the ground and a shroud that is or is not there, both of
 * which have stopped moving inside two seconds.
 */
export const SHORT_LADDER_MS: readonly number[] = [0, 200, 400, 600, 1000, 2000, 4000];

/**
 * The hit-stop and shake ladder, for the one subject driven a frame at a time
 * (`handTick`).
 *
 * Sixteen milliseconds is one frame, and the rungs are dense through the first
 * `hit_stop_ms * power` = 70 ms because THAT is the interval the reviewer's
 * complaint lives in: the freeze runs first with the shake at exactly zero
 * (`shakeOffsetPx` is a sine, so it is 0 at age 0 AND the shake does not age
 * through the freeze), and a sheet that stopped at 100 ms would photograph a
 * held frame with no jolt in it and read as broken. It runs to 1000 ms because
 * the authored `duration_ms` is 420 and the whole claim is that the jolt
 * happens AFTER the hold and is over well inside a second. The last rung is
 * 2000 and is not about the jolt at all: `decals`' own toggle rung is there
 * (`LayerFloor.toggleAtMs`), because a mark photographed while a fireball sits
 * on it is not a measurement of the mark.
 */
export const JOLT_LADDER_MS: readonly number[] = [
  0, 16, 32, 48, 64, 80, 96, 112, 144, 192, 256, 320, 400, 480, 600, 1000, 2000,
];

/**
 * Both halves of the package, on one open row.
 *
 * A sheet that photographed only the vehicle would prove nothing about the
 * mortar sharing the same sequence at its own `impactPower` (0.3 against a
 * collapsing building's 1.0), which is half of what this package claims.
 *
 * Spacing: a tile step is `(32, 16)` px at zoom 1 (`project.ts`), so 12
 * tiles along x is 960 px at the ladder's 2.5 -- well outside the 600x400
 * crop's own +/-300 px, and no subject appears in another's frame. The
 * mortar's 6-tile standoff is 480 px, outside it too, so the tube itself
 * never crowds the impact.
 */
/** `apc_eitan_cooled`'s ceiling on the `bloom` toggle at 7000 ms. */
export const BLOOM_COOLED_CEILING: LayerCeiling = {
  maxDiffPixels: 50,
  maxMeanAbsChannelDelta: 0.05,
  measured:
    '3 toggles-only runs each on darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 DPR 1, 2026-10-24: ' +
    '`apc_eitan_cooled` (7000 ms) 0 px / 0.0000, 0 / 0.0000, 0 / 0.0000; `mortar_cooled` (3000 ms) 0 / 0.0000 x3. ' +
    'Falsified: white smoke x2.6 (HDR_GAINS.fireball) reads `mortar_cooled` 121486 px / 31.1044 (x8 190476 / 60.6636), ' +
    'and the oil glow unfaded and x10 reads `apc_eitan_cooled` 71158 px / 16.4531. The apc witness does NOT trip on ' +
    'the smoke itself even at x20 (a thin dark oil column), nor on the glow merely unfaded at x1 (under the threshold).',
};

export const BLAST_SUBJECTS: readonly BlastSubject[] = [
  {
    id: 'mbt_lavi',
    typeId: 'mbt_lavi',
    mode: 'kill',
    x: 6,
    y: 3,
    ladderMs: LAVI_LADDER_MS,
    toggleAtMs: { bloom: 100 },
    why:
      "the roster's largest vehicle -- the biggest silhouette a blast has to cover. Its `bloom` is read at 100 ms, not " +
      "the layer's 200, because the Lavi's bloom core ends before 200 ms, as measured (GH-1785): three runs pinned to one " +
      'sim tick (`--pin`, M5 Pro Metal, 26 Nov) read 1138, 1360 and 1076 px at the 200 ms rung (FX age about 135 ms), under ' +
      'the 1770 floor every time, and 62235 px / 23.8798 at 100 ms (FX age 35.3 ms) on all three. Unpinned it flipped ' +
      'between 1049 and 46083 px: two staged ticks, two scenes. The floor is unchanged',
  },
  {
    id: 'apc_eitan',
    mode: 'kill',
    x: 18,
    y: 3,
    toggleAtMs: { bloom: 600 },
    why:
      "wheeled, and a different wreck recipe from the Lavi's. The WEAKEST `decals` witness in " +
      'the set and deliberately still a voting one: hp 1600 gives power 0.533 and ' +
      '`scorchRadiusTiles` its square root, so the mark is 1.17 tiles of radius against the ' +
      "Lavi's 1.6, and its own wreck covers most of that -- which is what sets that layer's floor. " +
      'VOTES on `bloom` since the smoke-uplift P2 recipe (it ABSTAINED before, see below), photographed at 600 ms rather than the ' +
      "layer's 200: the Eitan's fireball core leaves the bloom's 1.0 threshold right around 200 ms, " +
      'so at that rung it read 4023-4056 px / 1.99-2.01 on three toggles-only runs and 0 px / 0.0000 ' +
      'on a fourth (load 11.4, 2026-10-21) -- a coin toss, not a witness. At 600 it reads 0 px / ' +
      '0.0000 on all three calibration runs, which makes it the set\'s one NEGATIVE bloom witness: ' +
      'a cooling fireball and its smoke must not bloom, and if they start to, this abstention ' +
      'clears its floor and fails the run. Run red once: the flipbook smoke colour x6 read 1679 px / ' +
      '2.1592 here and failed the run (fix round 1). **It tripped again on 2026-10-23 and the ' +
      'abstention is deleted (GH-705 smoke uplift P2):** the kill recipe now throws 36 HDR sparks ' +
      '(`HDR_GAINS.sparks` 4, up to 1.6 s of life, constant-size dots), and at 600 ms the layer reads ' +
      '6536, 5994, 5297 px / 3.6918, 3.5322, 3.1768 on three toggles-only runs after the option A trim ' +
      '(36 -> 24 puffs, cook-off 16 -> 10; 5770-7118 px / 3.2078-3.6809 before it), the set\'s smallest bloom reading. ' +
      'That is the design, not a leak: the sparks are meant to bloom, and the cooling fireball and ' +
      'its smoke still do not. The negative bloom witness moved to `apc_eitan_cooled` (below), at a rung where nothing HDR is alive.',
  },
  {
    id: 'apc_eitan_cooled',
    typeId: 'apc_eitan',
    mode: 'kill',
    x: 42,
    y: 3,
    isolate: true,
    ladderMs: [0, 7000],
    votesOnly: ['bloom'],
    toggleAtMs: { bloom: 7000 },
    ceilings: { bloom: BLOOM_COOLED_CEILING },
    why:
      "the set's NEGATIVE bloom witness (smoke uplift white follow-up), the `apc_eitan` kill photographed at 7000 ms, " +
      'where nothing HDR is left alive: fireball ~1.5 s, sparks up to 1.6 s, the last cook-off flame ends by ~4450 ms, ' +
      'the last oil-glow puff is born ~4980 ms and glows for 12% of 6-8 s so it is gone by ~6 s, the blast light lasts 500 ms. ' +
      "`apc_eitan` itself votes `bloom` at 600 ms because its sparks bloom by design; this asks the opposite question: " +
      'the smoke column left over must NOT bloom, so a smoke colour or glow that goes HDR (a white puff that blooms, an oil ' +
      'glow that outlives the puff) turns it red. Ceiling and readings: see `BLOOM_COOLED_CEILING`.',
  },
  {
    id: 'mortar_team',
    mode: 'impact',
    x: 34,
    y: 3,
    standoffTiles: 6,
    baitId: 'digger_crew',
    toggleAtMs: { bloom: 0 },
    why: 'an arcing round landing at impactPower 0.3, the indirect half of the package',
  },
  {
    id: 'mortar_cooled',
    typeId: 'mortar_team',
    mode: 'impact',
    x: 34,
    y: 3,
    standoffTiles: 6,
    baitId: 'digger_crew',
    isolate: true,
    ladderMs: [0, 3000],
    votesOnly: ['bloom'],
    toggleAtMs: { bloom: 3000 },
    ceilings: { bloom: BLOOM_COOLED_CEILING },
    why:
      "the second NEGATIVE bloom witness, and the one that SEES the white HE smoke: `mortar_team`'s landing at 3000 ms, " +
      "when the fireball (700 ms), the dirt (<= 1.2 s) and the blast light (380 ms) are gone and only `shell_impact`'s " +
      'white smoke (4-6 s, white 0.85) is left. A white puff is lit-ground level and must never bloom; one that does ' +
      '(a gain on the white tone) turns this red. `apc_eitan_cooled` cannot see it: a kill column is oil smoke, with no white. ' +
      'Ceiling and readings: see `BLOOM_COOLED_CEILING`.',
  },
  // ---------------------------------------------------------------------
  // The four the AFTER set adds. None of them has a before, and none of them
  // is a comparison: each answers one question the reviewer of Task 7 asked
  // and the three subjects above cannot reach, because all three stand on
  // flat, quiet, mesh-drawn ground.
  //
  // They carry SHORT ladders. The ten-second window exists to judge a smoke
  // column that outlives its fireball twentyfold; a mark on a slope and a
  // light in a contended pool are both settled inside a second, and fifty
  // photographs of ground that has stopped moving is not more evidence.
  // ---------------------------------------------------------------------
  {
    id: 'scorch_qarn_shoulder',
    typeId: 'mbt_lavi',
    mode: 'kill',
    map: 'qarn_hadid',
    x: 20,
    y: 20,
    ladderMs: SHORT_LADDER_MS,
    handTick: true,
    why:
      "qarn_hadid's shoulder gate: the scorch seats on ONE centre ground sample, and this tile " +
      'is crest 6 in a gap four tiles wide with the rock wall at x=17 and x=22 and the ground ' +
      'falling to 5 on both sides -- a full-power mark is 1.6 tiles of radius across all of it. ' +
      'HAND-TICKED, and it VOTES on both layers since 2026-09-25. It used to abstain from ' +
      "`blast-light`, because this map's latched `step(1)` frame measured 936.70 ms against the " +
      "emitter's 500 ms `decay_ms`, so the light was retired before rung zero. That was a " +
      'confound, not a reading. The steady-frame settle (`SETTLE_TIMEOUT_MS`) removed it: the ' +
      'light then cleared its floor at 32906 px / 10.0892, and the self-cleaning rule failed the ' +
      "run. This map's steady frame is 190-233 ms, though, which sits ON the 200 ms rung, so a " +
      "kill through `step(1)` would be skipped on roughly two runs in five. `handTick` takes the " +
      'latched frame out of the kill entirely, which is the remedy the skip message itself names',
  },
  {
    id: 'scorch_tel_ridge',
    typeId: 'mbt_lavi',
    mode: 'kill',
    map: 'tel_marum',
    x: 22,
    y: 20,
    ladderMs: SHORT_LADDER_MS,
    why:
      "tel_marum's basin outcrop: flat level-0 ground with a three-tile `^` ridge starting at " +
      'x=23, so the mark runs off interpolated ground onto a TERRACE (a tile is a terrace iff ' +
      '`blocked[tile] !== 0`) rather than up a slope -- the other half of the same question',
  },
  {
    id: 'blast_in_firefight',
    typeId: 'mbt_lavi',
    mode: 'kill',
    x: 6,
    y: 3,
    firefight: true,
    ladderMs: JOLT_LADDER_MS,
    handTick: true,
    probe: true,
    why:
      'the blast light shares the 8-slot `FlashLightManager` pool with every muzzle flash on ' +
      'screen, and nothing has ever photographed it landing in a pool that is already full',
  },
  {
    id: 'shake_probe',
    typeId: 'mortar_team',
    mode: 'impact',
    x: 34,
    y: 3,
    standoffTiles: 6,
    baitId: 'digger_crew',
    isolate: true,
    probe: true,
    ladderMs: JOLT_LADDER_MS,
    toggleAtMs: { bloom: 0 },
    why:
      'the shake and the hit-stop, measured where they actually run. A vehicle kill pushes ' +
      "NEITHER on this tree (`catastrophic_kill` is not in `vfxEmitters`), so `blast_in_firefight`'s " +
      'probe reads 0.000 px and 0.0 ms at every frame and proves only the absence. A shell impact ' +
      'resolves through `shell_impact`, which IS in that list, and authors `amplitude_px` 5 and ' +
      '`hit_stop_ms` 40 at `impactPower` 0.3 -- so this subject is the one place the ' +
      'shake-to-camera-to-screen-pixel path can be read live, at both ends of the zoom clamp, ' +
      'and the one place the freeze can be seen holding a frame',
  },
  {
    id: 'mbt_lavi_z1',
    typeId: 'mbt_lavi',
    mode: 'kill',
    x: 42,
    y: 3,
    ladderZoom: 1,
    // Its own page: a zoom-1 crop is +/-18 tiles wide, and on the parade page
    // it took in the mortar subject's crater and smoke eight tiles west.
    isolate: true,
    ladderMs: SHORT_LADDER_MS,
    why:
      "the Lavi kill again, photographed at the COLLAPSE's ladder zoom (1) so the two blast lights " +
      'are compared on the same framing (polish VR-22: the collapse light must read above the kill). ' +
      "At 2.5 a house fills the whole crop and its light's pool falls outside it, so the collapse is " +
      'framed wider, and this is its like-for-like reference. VOTES on `decals` since Defilade T4 ' +
      '(D5): it abstained while the tan collapse shroud lay over the scorch at the 2000 ms rung ' +
      '(0 px / 0.0697 against the 0.07 floor), and the flipbook soot column that replaced the shroud ' +
      'leaves the mark readable: 651-653 px / 0.2586 on three toggles-only runs, 3.7x the floor. ' +
      'Its `bloom` reading is the set\'s smallest and sets that floor (3130-4033 px / 5.0458-5.4218)',
  },
  {
    id: 'collapse_house',
    typeId: 'dozer_d9',
    mode: 'collapse',
    x: 38,
    y: 31.5,
    spotterAt: [43, 26],
    ladderZoom: 1,
    isolate: true,
    handTick: true,
    probe: true,
    ladderMs: JOLT_LADDER_MS,
    why:
      "polish VR-22: a building collapse, the top of the event ladder. `beit_sahwan_outskirts`' " +
      'south-east house at x 36-39, y 30-32 -- twelve tiles, so `explosionBurstPowerFromFootprint` ' +
      'reads 1, the full-power collapse -- chosen because nothing stands between it and the camera. ' +
      'The first pick, the northern house at x 28-31, y 10-12, sits behind the four-storey ' +
      'apartment from this view and photographed as that apartment\'s roof. HAND-TICKED and ' +
      'PROBED for the same reason `blast_in_firefight` is: the freeze and the jolt are what this ' +
      'subject exists to show, and `step(1)` would drain both before rung zero. Every hostile within ' +
      '`COLLAPSE_CLEAR_TILES` is taken off the field (`removeFromPlay`, no wreck) before anything is ' +
      'photographed, because the sandbox force garrisons the town this house stands in. ' +
      'ABSTAINS from `decals`: the rubble lies inside the wreck and under the 2400 ms collapse ' +
      'shroud at the 2000 ms rung, measured 0 px / 0.0036-0.0349 (floor 0.07) on Metal, 2026-10-08. ' +
      'It VOTES on `blast-light`: with the light on the street outside the camera-facing corner and ' +
      'the `collapse_flash` burst drawn through the shroud it read 13244 px / 4.2412 at the 200 ms ' +
      "rung, against `mbt_lavi_z1`'s 7165 px / 2.8039 on the same framing (it abstained at 737 px / " +
      '2.0064 while the light sat on the roof). Under bloom (Defilade T4) it reads 9010 px / 3.5148 ' +
      'on three toggles-only runs (bit-identical), the set\'s smallest `blast-light` reading, while ' +
      'the kill on the same framing rose to 10052-10242 px / 4.61-4.66: hiding the light now also ' +
      'removes the bloom it feeds, and the burst blooms on its own. ' +
      'ABSTAINS from `flipbook`: `structure_collapse` carries no recipe (D6 leaves collapses on the ' +
      "shroud), and at the layer's 600 ms rung it reads 0 px / 0.0000 on three runs. It read 3732 px / " +
      '1.4067 there on four earlier `--toggles-only` runs with `FlipbookFx.written` 0 -- nothing had ' +
      'spawned. That was the HOUSE: the first zero-time repaint after the pumped ladder drew it ' +
      'differently from every later one (a repaint control read the same 3732 / 1.4067 with no ' +
      'layer hidden), something in it arriving on the wall clock. `runLayerToggles` now waits for a ' +
      'still scene before the reference photograph (fix round 1)',
    abstains: ['decals', 'flipbook'],
  },
  // ---------------------------------------------------------------------
  // GH-85: the effect triggers wired after the blast package. None of them is
  // a blast-layer witness (`toggles: false`); each exists so the lead can
  // judge the effect itself, before and after. Isolated: each one starts a
  // small fight, and a fight changes the world around it.
  // ---------------------------------------------------------------------
  {
    id: 'ricochet_d9',
    typeId: 'dozer_d9',
    shooterId: 'apc_eitan',
    mode: 'strike',
    wantPenetrated: false,
    x: 20,
    y: 4,
    standoffTiles: 6,
    isolate: true,
    toggles: false,
    ladderMs: [0, 50, 100, 200, 400, 800],
    why:
      "`armor_ricochet` (impact_armor): an Eitan's 12.7 mm (`rws_50`, 25 mm of penetration) on a " +
      "D9's 110-240 mm of plate never goes through, so every hit is a round the hull stops",
  },
  {
    id: 'penetration_d9',
    typeId: 'dozer_d9',
    shooterId: 'ifv_namer',
    mode: 'strike',
    wantPenetrated: true,
    x: 20,
    y: 4,
    standoffTiles: 6,
    isolate: true,
    toggles: false,
    ladderMs: [0, 50, 100, 200, 400, 800],
    why:
      "`armor_penetration` (penetration): a Namer's 30 mm (`cannon_30`, 120 mm) into a D9's 110 mm " +
      'rear -- the D9 is spawned facing east with the Namer to its west, and carries no weapon, so ' +
      'it never turns its front to the shooter (an armed Eitan did, and no round went through its ' +
      '220 mm front in 1200 ticks)',
  },
  {
    id: 'aps_lavi',
    typeId: 'mbt_lavi',
    shooterId: 'atgm_cell',
    mode: 'aps',
    x: 20,
    y: 4,
    standoffTiles: 9,
    isolate: true,
    toggles: false,
    ladderMs: [0, 50, 100, 200, 400, 800],
    why:
      "`aps_launch` (interceptor_launch): a Kornet at the Lavi, the one hull with a Trophy-class " +
      'APS; the launcher fires toward the shooter on the `aps` tick, intercepted or not',
  },
  {
    id: 'smoke_eitan',
    typeId: 'apc_eitan',
    mode: 'smoke',
    smokeAt: [3, 0],
    x: 20,
    y: 4,
    isolate: true,
    ladderMs: [0, 100, 250, 500, 1000],
    votesOnly: ['smoke-screen'],
    toggleAtMs: { 'smoke-screen': 1000 },
    why:
      "`smoke_discharge` (smoke_screen): an Eitan lays a screen three tiles east; the pop at the " +
      'hull says who fired it. It is also the witness for the `smoke-screen` layer (the lit, standing ' +
      'screen itself) at the 1000 ms rung, and for that layer alone',
  },
  {
    id: 'charge_demo',
    typeId: 'digger_crew',
    shooterId: 'demo_squad',
    mode: 'charge',
    x: 20,
    y: 4,
    standoffTiles: 1,
    isolate: true,
    toggles: false,
    ladderMs: [0, 100, 200, 400, 800, 1600],
    why:
      "`demolition_blast` (eod_breach): a demo squad's satchel (`charges`, 250 damage) thrown at a " +
      "body a tile off -- a hit on a soft target emits no sim event, so this is the overdue path",
  },
  {
    id: 'smoulder_lavi',
    typeId: 'mbt_lavi',
    mode: 'kill',
    x: 20,
    y: 4,
    isolate: true,
    handTick: true,
    simClock: true,
    toggles: false,
    ladderZoom: 1.5,
    ladderMs: [0, 2000, 10000, 20000, 30000, 45000, 59000, 64000],
    why:
      "`wreck_smoulder` (catastrophic_kill): the burnt-out hull smoking on after the 20 s blast " +
      'column, for `WRECK_SMOULDER_SECONDS` (60) of SIM time and then out -- the ladder advances ' +
      'the sim, because the smoulder is dated off it',
  },
  // ---------------------------------------------------------------------
  // GH-85, later: a kamikaze's warhead. These two VOTE, unlike the effect
  // subjects above: the detonation's whole claim is a light and a mark where
  // there used to be nothing, which is exactly what `blast-light` and
  // `decals` witness. The light is caught at 100 ms (`toggleAtMs`), inside
  // `missile_impact`'s 200 ms decay.
  // ---------------------------------------------------------------------
  {
    id: 'kamikaze_soft',
    typeId: 'digger_crew',
    shooterId: 'attack_drone',
    mode: 'kamikaze',
    x: 20,
    y: 4,
    standoffTiles: 4,
    spotterAt: [23, 1],
    isolate: true,
    ladderMs: [0, 50, 100, 200, 400, 1000, 2000],
    toggleAtMs: { 'blast-light': 100, bloom: 50, flipbook: 400 },
    why:
      "a loitering munition on a soft body (`digger_crew`, unarmed, so it cannot shoot the drone down): " +
      'the sim emits no `impact` there at all, so before GH-85 this drew nothing but the body falling',
  },
  {
    id: 'kamikaze_armour',
    typeId: 'dozer_d9',
    shooterId: 'attack_drone',
    mode: 'kamikaze',
    x: 20,
    y: 4,
    standoffTiles: 4,
    spotterAt: [23, 1],
    isolate: true,
    ladderMs: [0, 50, 100, 200, 400, 1000, 2000],
    toggleAtMs: { 'blast-light': 100, bloom: 50, flipbook: 400 },
    why:
      "the same munition on a hull (`dozer_d9`: 2400 hp and no weapon, so it survives the warhead and " +
      'no vehicle-kill blast shares the frame); before GH-85 this drew only the flat `impact` flash',
  },
  // ---------------------------------------------------------------------
  // Defilade T4 (GH-705): the muzzle, the zoom-1 framing and the dusk light,
  // the five framings the approved mock sheet was judged on. `lavi_fire` is a
  // `bloom` and `flipbook` witness and VOTES; the other four are look
  // subjects (`toggles: false`) -- each repeats a framing a voting subject
  // already measures (`lavi_fire`, `mortar_team`, `mbt_lavi`) under a camera
  // or a light the floors were not derived from, and exists so the lead can
  // judge the picture.
  // ---------------------------------------------------------------------
  {
    id: 'lavi_fire',
    typeId: 'mbt_lavi',
    shooterId: 'mbt_lavi',
    mode: 'fire',
    x: 20,
    y: 4,
    standoffTiles: 4,
    cameraAt: [17.5, 4],
    targetSurvives: true,
    isolate: true,
    ladderMs: [0, 50, 100, 200, 400, 800, 1600, 2000],
    toggleAtMs: { bloom: 50, flipbook: 400, 'blast-light': 50 },
    abstains: ['decals'],
    why:
      "a Lavi main-gun shot (`gun_120`, `fire_apfsds`) and NOTHING ELSE: the muzzle flash, its pooled " +
      'light and bloom, the muzzle flipbook (D6 adds it on top of the authored particles) and the bolt. ' +
      "The target is a second Lavi, DISARMED (`debugDisableFirepower`) so it never answers, at 4 tiles, " +
      'where the first round does not kill it (the trigger line prints `target survived`; at 3 tiles, ' +
      'and against the D9 the mock used, the same shot killed its target on the fire tick, and the ' +
      "frame was a vehicle kill with a muzzle in it -- fix round 1). The camera is centred on the " +
      'muzzle (`cameraAt`), not the target. Rungs: `bloom` and `blast-light` at 50 ms (the 170 ms ' +
      'muzzle light near its peak; 52729-53221 px / 26.61-26.65 and 136875-137160 / 40.92-41.07 on ' +
      "three runs), `flipbook` at 400 (the muzzle smoke grown out of the light's glare; 6543-6637 / " +
      '2.4851-2.4985, the set\'s smallest flipbook witness, and 0 px / 0.0000 with `fire_apfsds`\'s ' +
      'recipe deleted). ABSTAINS from `decals`: a surviving target stamps no mark, 0 px / 0.0000 at ' +
      "2000 ms on three runs. NOT witnessed here: the muzzle-flash MESH's HDR gains (`hdr-gains.ts` " +
      'muzzleCore/Mid/Outer). Set all three to 1 and `bloom` reads 54125 px / 26.7251, unchanged, and ' +
      "the frame's pre-bloom max is 6.53 either way: what blooms is the light on the ground, and only " +
      'the outer zone reaches the screen at all (outer gain 20 raised the over-1.0 fraction 0.0122 -> ' +
      '0.0135 with the max unmoved). Why the core and mid zones do not show is NOT established: the ' +
      'three zones are a triangle partition of one surface, drawn `depthTest: false` at one ' +
      'renderOrder, so none can hide inside another; open for the lead (Task 8)',
  },
  {
    id: 'lavi_fire_z1',
    typeId: 'mbt_lavi',
    shooterId: 'mbt_lavi',
    mode: 'fire',
    x: 20,
    y: 4,
    standoffTiles: 4,
    ladderZoom: 1,
    isolate: true,
    toggles: false,
    ladderMs: [0, 50, 100, 200, 400, 800, 1600],
    why: "`lavi_fire` at zoom 1, the player's default framing, where the mock sheet judged the shot's bloom",
  },
  {
    id: 'mortar_z1',
    typeId: 'mortar_team',
    mode: 'impact',
    x: 34,
    y: 3,
    standoffTiles: 6,
    baitId: 'digger_crew',
    ladderZoom: 1,
    isolate: true,
    toggles: false,
    ladderMs: SHORT_LADDER_MS,
    why: "`mortar_team`'s landing at zoom 1: the flipbook fireball and dust at the size a player sees them",
  },
  {
    id: 'mortar_dusk',
    typeId: 'mortar_team',
    mode: 'impact',
    x: 34,
    y: 3,
    standoffTiles: 6,
    baitId: 'digger_crew',
    flags: ['tod=dusk'],
    isolate: true,
    toggles: false,
    ladderMs: SHORT_LADDER_MS,
    why: "`mortar_team`'s landing under the dusk preset, where the flipbook's per-frame lighting is dimmest",
  },
  {
    id: 'lavi_dusk',
    typeId: 'mbt_lavi',
    mode: 'kill',
    x: 6,
    y: 3,
    flags: ['tod=dusk'],
    ladderZoom: 1.6,
    isolate: true,
    toggles: false,
    ladderMs: SHORT_LADDER_MS,
    why: "`mbt_lavi`'s kill under the dusk preset: the soot column and the bloom against a dim sky",
  },
  // `blast_nomesh` stood here: the same Lavi kill on the billboard path
  // (`&nomesh`), the strongest `decals` witness and the proof that a pixel
  // count is the wrong metric for that layer (65293 px moved, pixelmatch
  // counted 0). The billboard path is retired (WP-A3.3), so the subject went
  // with it; the `decals` and `blast-light` floors stand on the mesh subjects,
  // which already carried them (see `LAYER_FLOORS`).
];

/**
 * How far round a hero subject the field is cleared, tiles. 14 left the sandbox's own `mortar_team` standing 17 tiles
 * off on Tel Marum, inside its range: at the pinned tick its bombs landed in the C1, C3 and C4 limestone frames, and
 * C1's and C4's target died to them (howitzer kill at tick 440, against 489 by the subject's own gun alone).
 * `blast-hero-subjects.test.ts` stages the real sandbox and fails if anyone but the subject's shooters fires.
 */
export const HERO_CLEAR_TILES = 20;

// ---------------------------------------------------------------------------
// The hero-moment "before" subjects (docs/art/hero-moments.md, "Capture requests", C1, C3 and C4; C2 is
// `aa-tracer-capture.ts --burst`). NONE is in `BLAST_SUBJECTS`: the default run never boots one, and they are
// reached only by `--only=<id>` (or `--only=hero`, every one of them). None votes on a layer (`toggles: false`):
// they are pictures for the lead's "wow / not yet / no", not witnesses, and no floor was derived from them.
// Each is isolated on a page of its own and clears the ground around its tile first (`clearTiles`), so nothing
// the sandbox placed stands in, or fires into, the frame.
//
//   pnpm blast:capture -- --label=before --only=hero --viewport=1440x900 --dpr=2 --crop=full --quality=high
//
// ---------------------------------------------------------------------------

/** C4's rungs: +0.1, 0.26, 0.52, 1, 3 and 8 s after the 155 lands. */
export const C4_LADDER_MS: readonly number[] = [100, 260, 520, 1000, 3000, 8000];
/** C3's rungs: +0, 0.5, 1.5, 4 and 10 s after the kill. */
export const C3_LADDER_MS: readonly number[] = [0, 500, 1500, 4000, 10000];
/** C1's rungs: impact, +250 ms, +1 s and "rest". Rest is 5 s: a ragdoll takes over `HANDOFF_MS` (200) after the
 *  death and freezes after at most `MAX_STEPS` (240) physics steps at 3 a tick, 4 s (`three/physics/`), so by
 *  5 s every incident has frozen whatever it did. */
export const C1_LADDER_MS: readonly number[] = [0, 250, 1000, 5000];

const C4_MAPS = [
  // levant-terrain, game-mapping.md: "Karst and terra rossa are right" (tel_marum, highland, Upper Galilee).
  { key: 'limestone', map: 'tel_marum', x: 26, y: 29 },
  // levant-terrain, game-mapping.md: "Stone field walls and basalt boulders fit" (jebel_matar, wetland; its theme
  // always rains, so these frames carry rain). The impact is three tiles west of a basalt boulder pair at x 32-33.
  { key: 'basalt', map: 'jebel_matar', x: 30, y: 40 },
  // levant-terrain, game-mapping.md: "The biggest single mismatch. 'Sawda' means black, yet the map draws cream
  // limestone and orange sand" (rujm_sawda, the Harrat al-Sham). The skill's basalt country by name, drawn as
  // limestone today (gap G1): the before frame of that gap, between two boulder fields.
  { key: 'harra', map: 'rujm_sawda', x: 26, y: 5 },
] as const;

export const HERO_SUBJECTS: readonly BlastSubject[] = [
  ...C4_MAPS.flatMap((m) =>
    [1, 2.5].map(
      (z): BlastSubject => ({
        id: `c4_155_${m.key}_z${z}`,
        hero: 'C4',
        typeId: 'spg_long_range',
        mode: 'impact',
        map: m.map,
        x: m.x,
        y: m.y,
        standoffTiles: 6.5,
        baitId: 'digger_crew',
        followImpact: true,
        clearTiles: HERO_CLEAR_TILES,
        ladderZoom: z,
        isolate: true,
        toggles: false,
        ladderMs: C4_LADDER_MS,
        why:
          `C4: a \`howitzer_155\` round (\`spg_long_range\`, 6.5 tiles west, outside its 6-tile minimum and inside ` +
          `its 7-tile sight) landing on open ground on \`${m.map}\` (${m.key}), the camera on the tile it really lands on`,
      })
    )
  ),
  ...(['rear', 'front'] as const).map(
    (arc): BlastSubject => ({
      id: `c3_brewup_${arc}`,
      hero: 'C3',
      typeId: 'mbt_lavi',
      shooterId: 'mbt_lavi',
      mode: 'volley',
      until: 'destroyed',
      wantArc: arc,
      shooterFrom: arc === 'rear' ? 'west' : 'east',
      // tel_marum's open hollow, not the parade band: a DISARMED hull is not worth a gun round while a known
      // hostile structure is in reach (sim.ts, GH-976), and the parade band has houses 14 tiles south, so there the
      // 120 went into the village and only the coax hit the hull (measured: 2 gun rounds and 75 coax in 1200 ticks).
      // No `#` or `m` tile lies within 15 tiles of this one.
      map: 'tel_marum',
      x: 22,
      y: 30,
      standoffTiles: 3,
      clearTiles: HERO_CLEAR_TILES,
      isolate: true,
      handTick: true,
      simClock: true,
      toggles: false,
      ladderMs: C3_LADDER_MS,
      why:
        `C3: a disarmed Lavi killed by another Lavi's \`gun_120\` from 3 tiles on its ${arc.toUpperCase()} arc -- the ` +
        "kill is the sim's own `destroyed`, never `debugKill`, and the killing round's arc is checked against the " +
        "sim's `impact` event (the sim's arcs are front, side and rear: \"rear deck\" is the rear arc). Advanced on the " +
        'SIM clock, a tick and a 50 ms frame per 50 ms, as a running game does',
    })
  ),
  // C1: the rifle section (`inf_squad`, 400 hp, 3 men) is the TARGET, disarmed, and the subject is the round that
  // KILLS it (`until: 'killed'`): a ragdoll is offered only for a unit's death, and the first "before" set showed a
  // section that took one 155 and one RPG and stood there wounded, so no body ever went down. The geometry is the
  // one a headless sweep found that kills on every seed inside `TRIGGER_TICK_CAP` (blast-hero-subjects.test.ts):
  // one 155 at 6.5 tiles (two rounds, 488-888 ticks over 12 seeds); one RPG-7 at 4 tiles killed on 1 seed of 5 --
  // the section fell back hurt and the rockets stopped landing -- and three at 2 tiles killed on 12 of 12.
  ...[1, 2.5].flatMap((z): BlastSubject[] => [
    {
      id: `c1_ragdoll_155_z${z}`,
      hero: 'C1',
      typeId: 'inf_squad',
      shooterId: 'spg_long_range',
      mode: 'volley',
      until: 'killed',
      // tel_marum's open hollow, as C3: off the parade band, whose y=4 put the map's dark edge in a zoom-1 frame.
      map: 'tel_marum',
      x: 22,
      y: 30,
      spotter: { typeId: 'recon_zikit', at: [0, 11] },
      standoffTiles: 6.5,
      clearTiles: HERO_CLEAR_TILES,
      flags: ['ragdoll'],
      ladderZoom: z,
      isolate: true,
      handTick: true,
      simClock: true,
      toggles: false,
      ladderMs: C1_LADDER_MS,
      why:
        'C1: `howitzer_155` rounds (`spg_long_range`, 6.5 tiles west) on a disarmed rifle section (`inf_squad`) under ' +
        '`&ragdoll` (the sandbox showcase flag, which raises the ragdoll cap to 16; every preset ships 0); rung zero ' +
        "is the frame the round that destroys the section comes down. Stepped on the SIM clock, as a running game " +
        'does: a ragdoll takes over a death on the sim clock',
    },
    {
      id: `c1_ragdoll_rpg_z${z}`,
      hero: 'C1',
      typeId: 'inf_squad',
      shooterId: 'rpg_team',
      shooters: 3,
      mode: 'volley',
      until: 'killed',
      map: 'tel_marum',
      x: 22,
      y: 30,
      spotter: { typeId: 'recon_zikit', at: [0, 11] },
      standoffTiles: 2,
      clearTiles: HERO_CLEAR_TILES,
      flags: ['ragdoll'],
      ladderZoom: z,
      isolate: true,
      handTick: true,
      simClock: true,
      toggles: false,
      ladderMs: C1_LADDER_MS,
      why:
        'C1: three RPG-7 teams (`rpg_team`, 2 tiles west, inside the 5-tile range) on a disarmed rifle section under ' +
        '`&ragdoll`; rung zero is the frame the rocket that destroys the section comes down, stepped on the sim clock',
    },
  ]),
];

/** Every subject `--only` can name: today's set, then the hero-moment set. */
export const ALL_SUBJECTS: readonly BlastSubject[] = [...BLAST_SUBJECTS, ...HERO_SUBJECTS];

/**
 * Whether a page group is staged at the absolute `HERO_PIN_TICK` (PR 1832's pin): every group holding a hero subject,
 * and, under the opt-in `--pin`, every group. Without `--pin` a group of today's subjects is never pinned, so a default
 * run takes exactly the path it always took. `--pin` exists for GH-1785: `mbt_lavi`'s bloom reading flipped between
 * two scenes at the same FX age, and a pinned run is how to tell whether the staged tick was the cause.
 */
export function pinsGroup(subjects: readonly BlastSubject[], pinAll: boolean): boolean {
  return pinAll || subjects.some((s) => s.hero !== undefined);
}

/** The unit types a pinned group fetches before the freeze (a body of each, 20 ticks, inside one `step(20)`): the
 *  pinned subjects' own, their shooters', baits' and spotters'. Empty for a group that is not pinned. */
export function warmTypesFor(subjects: readonly BlastSubject[], pinAll: boolean): string[] {
  if (!pinsGroup(subjects, pinAll)) return [];
  return [
    ...new Set(
      subjects
        .filter((s) => pinAll || s.hero !== undefined)
        .flatMap((s) => [s.typeId ?? s.id, s.shooterId, s.baitId, s.spotter?.typeId])
    ),
  ].filter((t): t is string => t !== undefined);
}

/** `--pin` read off the command line. It takes NO value: `--pin=1`, `--pin=true` or `--pin=false` is refused rather than
 *  read as absent, because a bare `has('pin')` would run such a command UNPINNED and say nothing (PR 1834 review). */
export function parsePinFlag(argv: readonly string[]): boolean {
  const valued = argv.find((a) => a.startsWith('--pin='));
  if (valued !== undefined) throw new Error(`${valued}: --pin takes no value; write --pin to pin, or leave it out`);
  return argv.includes('--pin');
}

/** `--only=` resolved: absent is today's set; `hero` (alone or in a list) adds every hero-moment subject. */
export function selectSubjects(only: string): BlastSubject[] {
  const ids = only === '' ? [] : only.split(',').map((x) => x.trim()).filter((x) => x.length > 0);
  if (ids.length === 0) return [...BLAST_SUBJECTS];
  for (const id of ids) {
    if (id !== 'hero' && !ALL_SUBJECTS.some((x) => x.id === id)) {
      throw new Error(`--only=${id} names no subject (have: hero, ${ALL_SUBJECTS.map((x) => x.id).join(', ')})`);
    }
  }
  return ALL_SUBJECTS.filter((x) => ids.includes(x.id) || (ids.includes('hero') && x.hero !== undefined));
}

/** One photograph, and every condition it was taken under. */
export interface SheetCell {
  subject: string;
  mode: string;
  /** The nominal rung, in ms after the trigger. */
  ms: number;
  zoom: number;
  tick: number;
  file: string;
  /** The FX age this frame ACTUALLY carries, where it differs from `ms` --
   *  see the header's "one uncertainty". Absent when the two agree. */
  ageMs?: number;
  /** The FX age READ BACK off `renderer.smokeClockMs` at this rung, rather
   *  than accumulated by this harness. The two differ by exactly whatever the
   *  hit-stop withheld, which is how a freeze is visible in the numbers and
   *  not only in a pair of identical photographs. */
  fxAgeMs?: number;
}

/**
 * The half of the evidence that survives R-E's git-ignored storage.
 *
 * The PNGs live under `.superpowers/` and are never committed, so the
 * NUMBERS -- rung times, zooms, ticks, subject ids, file names -- are what
 * gets quoted into the task report and the PR body. A sheet that named only
 * the files would leave nothing behind once the directory was gone.
 */
export function sheetIndex(label: string, cells: readonly SheetCell[]): string {
  const subjects = [...new Set(cells.map((c) => c.subject))];
  const lines = [
    `# Blast capture sheet -- ${label}`,
    ``,
    `${cells.length} frame(s) over ${subjects.length} subject(s): ${subjects.join(', ') || '(none)'}.`,
    `Ladder: ${SAMPLE_MS.length} rungs, 0..${SAMPLE_WINDOW_MS} ms every ${SAMPLE_EVERY_MS} ms.`,
    ``,
    `| subject | mode | t (ms) | age (ms) | FX age (ms) | zoom | tick | file |`,
    `|---|---|---|---|---|---|---|---|`,
    ...cells.map(
      (c) =>
        `| \`${c.subject}\` | ${c.mode} | ${c.ms} | ${c.ageMs === undefined ? c.ms : c.ageMs} | ` +
        `${c.fxAgeMs === undefined ? '--' : c.fxAgeMs} | ${c.zoom} | ${c.tick} | \`${c.file}\` |`
    ),
  ];
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// The toggle floors (R-M). Still the pure half -- imported by the spec.
// ---------------------------------------------------------------------------

/** The smallest reading a layer produced across the calibration runs, and how
 *  many runs that is. A range with no sample size beside it is an anecdote
 *  (CLAUDE.md, the visual gate), so the sample size is a field rather than a
 *  sentence somebody may or may not have written. */
export interface LayerSignal {
  readonly minDiffPixels: number;
  readonly minMeanAbsChannelDelta: number;
  readonly runs: number;
}

/** The most a layer's toggle may move a frame in which it must be absent,
 *  and the runs it was set from. A named constant beside its readings, never a
 *  bare number. */
export interface LayerCeiling {
  readonly maxDiffPixels: number;
  readonly maxMeanAbsChannelDelta: number;
  /** The readings it was set from, e.g. `3 runs: 0 px / 0.0000 each`. */
  readonly measured: string;
}

/** Whether a reading stays UNDER a ceiling. Fails on either metric. */
export function ceilingVerdict(ceiling: LayerCeiling, reading: { diffPixels: number; meanAbsChannelDelta: number }): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!(reading.diffPixels <= ceiling.maxDiffPixels)) reasons.push(`diffPixels ${reading.diffPixels} > ceiling ${ceiling.maxDiffPixels}`);
  if (!(reading.meanAbsChannelDelta <= ceiling.maxMeanAbsChannelDelta)) {
    reasons.push(`meanAbsChannelDelta ${reading.meanAbsChannelDelta.toFixed(4)} > ceiling ${ceiling.maxMeanAbsChannelDelta}`);
  }
  return { ok: reasons.length === 0, reasons };
}

/** One layer's floor pair, the signal it was derived from, and the provenance
 *  that travels with both. Same shape as `baseline.ts`'s `LayerCheckSpec`,
 *  deliberately: this is that gate's argument applied to a frame that gate
 *  cannot reach. */
export interface LayerFloor {
  readonly minDiffPixels: number;
  readonly minMeanAbsChannelDelta: number;
  readonly measured: LayerSignal;
  /**
   * The rung this layer's A/B is run at, in ms after the trigger.
   *
   * **Per layer, because one rung cannot witness both, and that is measured.**
   * A blast light lives 500 ms, so it has to be photographed early. A scorch
   * mark is permanent and, for the first second or so, almost entirely COVERED
   * by the fireball and the collapse shroud sitting on top of it -- at 200 ms
   * the `decals` toggle (then `scorch`) reads 0 px / 0.3423 on `mbt_lavi` and 37-89 px / 0.23
   * on `mortar_team`, against 42119 px / 11.18 for `blast-light` on the same
   * frame. (It read 12326 px there before the radial fade landed, and the
   * difference is the square's CORNERS: they reached 1.414x the radius, well
   * outside the shroud, and were most of the old signal. A rounder mark is a
   * worse witness at 200 ms and a better mark.)
   *
   * A ladder that does not carry this exact rung uses its first rung past it.
   */
  readonly toggleAtMs: number;
  readonly rationale: string;
}

/**
 * What hiding each blast layer has to move before this sheet will call the
 * layer present.
 *
 * **A zero must FAIL, and that is the whole argument `debug-layers.ts` makes.**
 * A layer that resolves to no objects -- deleted, renamed, never added to the
 * scene, or spawned by a dispatch that stopped running -- produces a zero
 * delta, and a check that passed on zero would read a deleted layer as a
 * healthy one. That is exactly how `groundTextureCheck` died: it asked what a
 * crop LOOKED like, content landed, and it printed PASS forever. This asks
 * only whether removing the layer changes the frame.
 *
 * **Each floor is a third of the smallest measured signal**, which is the
 * standard `baseline.ts`'s own `layerChecks` are held to, and the third is
 * asserted against `measured` in `blast-captures.test.ts` rather than left as
 * a claim in this comment -- lowering a floor below that third is a red spec,
 * not a quiet weakening.
 *
 * Not per-environment, for the same measured reason the gate's own floors are
 * not: the scene is frozen and the two photographs differ ONLY by the toggle,
 * so a rasteriser difference that is worth hundreds of pixels against a stored
 * baseline moves a toggle delta by almost nothing.
 */
export const LAYER_FLOORS = {
  decals: {
    // ZERO, and it is a decision with a precedent rather than a gap.
    // `baseline.ts`'s own `relief`/`ground-albedo` check does the same and
    // gives the reason: "a third of EIGHT pixels is not a floor". Measured
    // here over 3 runs at the 2000 ms rung, `mbt_lavi` reads 0 px / 0.5818 and
    // `apc_eitan` 0 px / 0.2092-0.2273 while both move a WIDE area by a modest
    // amount -- the mark sits under a wreck, and pixelmatch's 0.1 perceptual
    // threshold discards the whole of it. `blast_nomesh` (retired with the
    // billboard path, WP-A3.3) was the proof by extreme: the largest, least
    // obstructed mark in the set moved 65293 pixels by up to 30/255 and
    // pixelmatch counted 0. The magnitude IS the
    // check for this layer, exactly as it is there, and the falsification is
    // unaffected -- a stamp that stops writing reads 0.0000.
    minDiffPixels: 0,
    minMeanAbsChannelDelta: 0.07,
    measured: { minDiffPixels: 0, minMeanAbsChannelDelta: 0.2092, runs: 3 },
    toggleAtMs: 2000,
    rationale:
      'Calibrated 2026-09-20 over 3 runs on darwin-arm64, ANGLE/SwiftShader, 1400x900 at ' +
      'deviceScaleFactor 1, on the 600x400 ladder crop at zoom 2.5, at the 2000 ms rung. ' +
      '`mbt_lavi` 0 px / 0.5818 (bit-identical on all three), `apc_eitan` 0 / 0.2273, 0.2273, ' +
      '0.2092, `mortar_team` 7251 / 1.4411 (bit-identical). The floor is a third of the ' +
      'smallest MAGNITUDE; see `minDiffPixels` above for why the pixel count is not gated. ' +
      '`apc_eitan` sets it: hp 1600 gives power 0.533 and the radius its square root, so its ' +
      'mark is 1.17 tiles against the Lavi\'s 1.6 and its own wreck covers most of that. ' +
      '**The rung moved from 200 ms to 2000 ms in this round and the reason is measured.** At ' +
      '200 ms the fireball and the collapse shroud sit on top of the mark: it read 0 px / ' +
      '0.3423 there against 0.5818 here on `mbt_lavi`, and 37-89 px / 0.23 against 7251 / 1.4411 ' +
      'on `mortar_team` -- a 6x magnitude loss and a 100x pixel loss for photographing a ground ' +
      'mark while something is burning on top of it. The smallest SINGLE-run reading anywhere in ' +
      'the set is `scorch_qarn_shoulder`\'s 0.2020 (one run), and 0.07 is a third of that too ' +
      '(0.0673), so the floor holds against the weakest witness measured rather than only ' +
      'against the weakest one measured three times. (Before the radial fade landed the same ' +
      '200 ms rung read 12326 px on `mbt_lavi`. That was the SQUARE\'s corners, which reached ' +
      '1.414x the radius and stuck out well past the shroud. A rounder mark is a worse witness ' +
      'at 200 ms and a better mark.) ' +
      '**Re-recorded 2026-09-25 under the name `decals` (D5, R-17), floors unchanged.** The layer ' +
      'is both decal pools now -- crater, scorch, oil and rubble in the persistent one, tread and ' +
      'tyre in the fading one -- so it should read at or above the scorch-only figures, and it ' +
      'does. 3 runs on darwin-arm64, same crop, zoom and 2000 ms rung, `--toggles-only`, taken ' +
      'with a FIXED 6000 ms settle (at the old 2500 ms fixed settle the comparison group ' +
      'latched a 511-782 ms boot frame and was skipped on four attempts, so the three subjects ' +
      'that set this floor went unmeasured; see `SETTLE_TIMEOUT_MS`). Latched jumps 96.60 / 95.80 / 107.30 ms on that ' +
      'group. `mbt_lavi` 0 px / 0.6270, 0.6270, 0.6270 (scorch-only 0.5818); `apc_eitan` 0 / ' +
      '0.2588, 0.2363, 0.2363 (0.2092-0.2273); `mortar_team` 7507 / 1.7808 on all three (7251 / ' +
      '1.4411); `scorch_qarn_shoulder` 0 / 0.5057, 0.5647, 0.5619 (0.2020, one run); ' +
      '`scorch_tel_ridge` 0 / 0.4624, 0.4272, 0.4272; `blast_in_firefight` 0 / 0.5186 on all ' +
      'three; `shake_probe` 7507 / 1.7808 on all three; `blast_nomesh` 4021 / 2.9134 on all ' +
      'three. The smallest is `apc_eitan`\'s 0.2363, a third of which is 0.0788: the 0.07 floor ' +
      'still sits under a third of the weakest witness, and `measured` above is left as the ' +
      'scorch-only signal the floor was derived from. ' +
      '**`scorch_qarn_shoulder` re-recorded the same day, hand-ticked** (its kill no longer ' +
      'goes through `step(1)`; see that subject), under the steady-frame settle at its 30000 ms ' +
      'default ceiling. 3 runs: 0 px / 0.4741, 0.4390, 0.4741. It reads lower than the ' +
      '`step(1)` figures above because the mark is photographed at a true 2000 ms rather than ' +
      'at 2000 plus a ~1.6 s latched frame, so the shroud is younger. It is still 6x the floor. ' +
      '**The two `kamikaze` subjects vote here since 2026-10-14 (GH-85)**, floor unchanged. 3 runs on ' +
      'darwin-arm64, ANGLE/Metal, same crop and zoom, at 2000 ms: `kamikaze_soft` 10038 px / 2.0643 on ' +
      'all three; `kamikaze_armour` 373 px / 0.1600 on all three -- the surviving D9 stands on most of ' +
      'its own scorch, and 0.16 is still 2.3x the floor. With the detonation mutated out (the renderer ' +
      'main had) both read 0 px / 0.0000. ' +
      '**Two more voters since Defilade T4 (2026-10-21), floor unchanged.** `mbt_lavi_z1` stopped ' +
      'abstaining once D5 took the tan shroud off its scorch: 651-653 px / 0.2586 on three ' +
      'toggles-only runs, 3.7x the floor. `lavi_fire` (its round kills the D9) reads 3275 / 1.1299 on ' +
      'all three. Every other decals reading is unchanged to four places from the GH-85 runs above.',
  },
  'blast-light': {
    minDiffPixels: 3010,
    minMeanAbsChannelDelta: 1.75,
    measured: { minDiffPixels: 9010, minMeanAbsChannelDelta: 3.5148, runs: 3 },
    toggleAtMs: 200,
    rationale:
      'Calibrated 2026-09-20 over the same 3 runs and conditions as `decals` (then `scorch`) above, at the ' +
      '200 ms rung -- inside the emitter\'s own `decay_ms` (500 for a kill, 380 for an impact), ' +
      'which is why this layer cannot share the decals\' rung. `mbt_lavi` 42119 px / 11.1762 ' +
      '(bit-identical on all three), `apc_eitan` 5169 / 6.0333, 5169 / 6.0333, 11540 / 6.6842, ' +
      '`mortar_team` 14174 / 5.3246, 14138 / 5.2582, 13816 / 5.2263. The floor is a third of ' +
      'the smallest of each column, which is `apc_eitan` on pixels and `mortar_team` on ' +
      'magnitude. `apc_eitan` swings 2.2x between runs on pixel count while its magnitude moves ' +
      '11%, which is the same `lastFrameMs` sensitivity every number here has -- it is why the ' +
      'floor is a third of the smallest rather than a band around a mean. **This layer read 0 ' +
      'px / 0.0000 on every kill subject until `catastrophic_kill` was registered in ' +
      '`vfxEmitters`**; these are the first readings of a working kill light. ' +
      '**`scorch_qarn_shoulder` votes here since 2026-09-25**, hand-ticked, under the ' +
      'steady-frame settle. 3 runs: 24496 px / 9.9325, 34749 / 10.5923, 24954 / 9.9812. The ' +
      'floor is unchanged, and all three clear it by 14x on pixels. ' +
      '**The two `kamikaze` subjects vote here since 2026-10-14 (GH-85)**, at their own 100 ms rung ' +
      '(`BlastSubject.toggleAtMs`: `missile_impact`\'s light decays in 200). 3 runs on darwin-arm64, ' +
      'ANGLE/Metal: `kamikaze_soft` 57600 / 15.0848, 57725 / 15.1460, 57644 / 15.1127; ' +
      '`kamikaze_armour` 44491 / 12.7121, 44493 / 12.7112, 44491 / 12.7121. Floor unchanged; the ' +
      'smallest clears it 25x on pixels. With the detonation mutated out both read 0 px / 0.0000. ' +
      '**Re-recorded 2026-10-21 under bloom (Defilade T4).** ' + '3 runs on darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 at deviceScaleFactor 1, the 600x400 ' +
      'ladder crop, `--toggles-only`, 2026-10-21, one browser, music off; load averages 9.51 / 10.78 / ' +
      '10.26 at the start of each run (other sessions on the machine). ' +
      'Hiding the light now also removes the bloom the lit ground feeds, so readings rose: ' +
      '`mbt_lavi` 63057-63463 px / 19.18-19.29 (was 42119 / 11.18), `apc_eitan` 50140-55047 / ' +
      '16.25-17.53, `mortar_team` 50673-61188 / 14.71-17.26, `scorch_qarn_shoulder` 24906-26712 / ' +
      '9.08-9.65, `scorch_tel_ridge` 64191-70703 / 16.84-18.02, `blast_in_firefight` 63906-65212 / ' +
      '21.69-22.11, `shake_probe` 34328-36487 / 9.96-10.97, `mbt_lavi_z1` 10052-10242 / 4.61-4.66, ' +
      '`kamikaze_soft` 100528-101733 / 29.22-29.54, `kamikaze_armour` 58791-58918 / 18.55-18.58, ' +
      '`lavi_fire` 81257-82869 / 26.23-26.89, and the smallest, `collapse_house`, 9010 / 3.5148 on ' +
      'all three; `lavi_fire` (the muzzle light alone since fix round 1, at 50 ms) 136875-137160 / ' +
      '40.92-41.07. The pixel floor is a third of 9010 (3003.3), rounded up to 3010, from the 1750 it ' +
      'was. The magnitude floor is NOT re-derived: a third of 3.5148 is 1.17, and it stays at the ' +
      'previous 1.75 -- a DELIBERATE DEVIATION from the one-third rule, toward strictness, not a rule ' +
      'of its own. It is 2x under the smallest reading, which is bit-identical over three runs.',
  },
  bloom: {
    // Defilade T4 (D1/D8): the quarter-resolution HDR bloom, `bloomPass.enabled`
    // (`setDebugLayerVisible('bloom')`, which no per-frame path re-asserts).
    // Was 1110 px / 1.71 (T4), then 1930 px / 1.07 before the trim.
    // Re-derived 2026-10-23 for the option A trim of the kill column
    // (36 -> 24 puffs, cook-off 16 -> 10): `apc_eitan` is the smallest voter,
    // 6536, 5994, 5297 px / 3.6918, 3.5322, 3.1768 over three Metal runs
    // (load 8.7 / 6.8 / 5.3 at the start; `mbt_lavi_z1` next at 15425-16198 /
    // 8.48-8.71). A third of 5297 is 1765.7 -> 1770; of 3.1768, 1.0589 -> 1.06.
    // EARLIER (pre-trim, smoke-uplift P2 recipe): `apc_eitan` was 5770, 5878,
    // 7118 px / 3.2078, 3.3114, 3.6809, and a third of 5770 is 1923.3 -> 1930;
    // of 3.2078, 1.0693 -> 1.07. `mbt_lavi_z1` then read 15910-16329 / 8.6683-8.7097.
    minDiffPixels: 1770,
    minMeanAbsChannelDelta: 1.06,
    measured: { minDiffPixels: 5297, minMeanAbsChannelDelta: 3.1768, runs: 3 },
    toggleAtMs: 200,
    rationale:
      'RE-DERIVED 2026-10-23 (GH-705 smoke uplift P2, the oily kill column and HDR sparks), 3 runs, ' +
      'darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 at deviceScaleFactor 1, the 600x400 crop, ' +
      '`--toggles-only`, one browser, music off, load averages 15.97 / 8.26 / 17.93 at the start of each ' +
      'run. Every voter rose or held: `mbt_lavi` 44255-44508 px / 18.07-18.14 (was 19148-19396 / ' +
      '13.34), `mbt_lavi_z1` 15910-16329 / 8.67-8.71 (was 3311-4043 / 5.13-5.48), `scorch_qarn_shoulder` ' +
      '106140-107302 / 28.30-28.41, `scorch_tel_ridge` 121007-121820 / 32.12-32.69, `blast_in_firefight` ' +
      '66485-67275 / 26.46-28.01, `collapse_house` 45309 / 17.05 (unchanged: no recipe), `mortar_team` ' +
      '21514-21515 / 11.37 and `shake_probe` 22056 / 11.52 at 0 ms (unchanged), `kamikaze_soft` ' +
      '26226-26252 / 15.85-15.86, `kamikaze_armour` 28795-28814 / 15.30-15.32, `lavi_fire` 52246-53948 / ' +
      '26.62-26.68. `apc_eitan` JOINED the voters at its 600 ms rung and is the smallest (see that ' +
      'subject): 5770, 5878, 7118 px / 3.2078, 3.3114, 3.6809 before the option A trim; after it 6536, ' +
      '5994, 5297 px / 3.6918, 3.5322, 3.1768, and the floors (1770 / 1.06) are a third of those ' +
      'post-trim minima, rounded up. Falsified: see the commit message (HDR_GAINS.sparks and the fireball gain at 0). ' +
      'EARLIER CALIBRATION, kept for the record. Calibrated 2026-10-21. ' + '3 runs on darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 at deviceScaleFactor 1, the 600x400 ' +
      'ladder crop, `--toggles-only`, 2026-10-21 (fix round 1), one browser, music off; load averages ' +
      '5.13 / 17.07 / 14.52 at the start of each run (other sessions on the machine). ' +
      'At the 200 ms rung: `mbt_lavi` 19148-19396 px / 13.34-13.36, `scorch_qarn_shoulder` ' +
      '47532-49195 / 19.50-19.76, `scorch_tel_ridge` 73013-76605 / 22.13-23.19, `blast_in_firefight` ' +
      '60013-60383 / 24.52-25.90, `mbt_lavi_z1` 3311-4043 / 5.1259-5.4759, `collapse_house` 45308 / ' +
      '17.0471 (bit-identical). At their own earlier rungs (`BlastSubject.toggleAtMs`), because a ' +
      'core above the threshold is short-lived: `mortar_team` and `shake_probe` at 0 ms, the landing ' +
      'frame (21117-21118 / 11.2842-11.2850 and 22048-22052 / 11.3529-11.3535). At 200 ms, over the ' +
      'first four runs, `mortar_team` read 1257-8354 px / 4.66-6.71 and `shake_probe` 41-482 px / ' +
      '1.03-1.47 -- a core crossing the threshold on the rung, which no floor separates from zero. ' +
      '`kamikaze_soft` and `kamikaze_armour` at 50 ms (26225-26252 / 15.85-15.87 and 28786-28835 / ' +
      '15.28-15.31; 0 px at 200, `missile_impact` has cooled); `lavi_fire` at 50 ms (52729-53221 / ' +
      '26.61-26.65). The floor is a third of the smallest of each column, both `mbt_lavi_z1` (the ' +
      'kill at zoom 1, where the fireball is a sixth of its 2.5 size), rounded up. `apc_eitan` ' +
      'ABSTAINS (see that subject). Falsified: `BLOOM_STRENGTH` 0 drove every voter to 0 px / 0.0000 ' +
      '(the first calibration set, floor 1050 / 1.7), red. The jitter at a nominal 200 ms rung is a ' +
      'rung landing on the edge of an effect\'s above-threshold life, which moves with load; why the ' +
      "frame-clock age at a rung varies run to run is not established (follow-up).",
  },
  flipbook: {
    // Defilade T4 (D6/D7): the fire and smoke flipbook billows that replaced
    // the fireball mesh, the smoke column and the smoke discs on shell
    // impacts, vehicle kills and missile impacts, plus the muzzle recipes.
    // A FLAG (`FlipbookFx.setDebugHidden`), `missiles`' shape.
    // Was 2190 px / 0.83 (a third of 6543 / 2.4851, `lavi_fire`). Re-derived
    // 2026-10-23: `lavi_fire`'s muzzle recipe is untouched and is still the
    // smallest, 6472-6765 px / 2.4906-2.5080 over three Metal runs; a third of
    // 6472 is 2157.3 -> 2160, of 2.4906, 0.8302 -> 0.84.
    minDiffPixels: 2160,
    minMeanAbsChannelDelta: 0.84,
    // Re-checked 2026-10-23 after the option A kill trim, three more runs:
    // `lavi_fire` (the smallest, a muzzle recipe the trim does not touch)
    // reads 6716, 6679, 6774 px / 2.4996, 2.5069, 2.5178, none below the
    // 6472 / 2.4906 above, so the floor is unchanged.
    measured: { minDiffPixels: 6472, minMeanAbsChannelDelta: 2.4906, runs: 3 },
    toggleAtMs: 600,
    rationale:
      'RE-DERIVED 2026-10-23 (GH-705 smoke uplift P2), same conditions as `bloom`. Kills rose: ' +
      '`mbt_lavi` 95419-95614 px / 25.17-25.28 (was 64935-65341 / 19.6), `apc_eitan` 84254-84741 / ' +
      '23.57-23.65 (was 48549-48682 / 14.9), `scorch_tel_ridge` 90414-90873 / 20.17-20.73, ' +
      '`blast_in_firefight` 87385-91944 / 22.10-22.53, `scorch_qarn_shoulder` 40960-44974 / ' +
      '9.58-10.79, `mbt_lavi_z1` 17054-17104 / 4.80-4.82 (was 10330 / 3.13); `mortar_team` 9133 / ' +
      '3.2384 and `shake_probe` 9895 / 3.0594 (shell recipe, unchanged in shape), `kamikaze_*` ' +
      'unchanged (27260 / 12.78 and 20121 / 7.32), `collapse_house` 0 / 0.0000 (abstains). The floor ' +
      'is still set by `lavi_fire` (the muzzle recipe alone, which the option A trim does not touch): ' +
      '6765, 6683, 6472 px / 2.5080, 2.4909, 2.4906 (6472 / 2.4906 is the minimum). The kill readings ' +
      'listed above (`mbt_lavi`, `apc_eitan`, `scorch_*`, `blast_in_firefight`, `mbt_lavi_z1`) are all ' +
      'PRE-trim; the mortar, shake_probe and kamikaze readings are shell/missile recipes the trim does not touch. The sparks are a small part of the flipbook and no toggle isolates them. ' +
      'EARLIER CALIBRATION, kept for the record. Calibrated 2026-10-21. ' + '3 runs on darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 at deviceScaleFactor 1, the 600x400 ' +
      'ladder crop, `--toggles-only`, 2026-10-21 (fix round 1), one browser, music off; load averages ' +
      '5.13 / 17.07 / 14.52 at the start of each run (other sessions on the machine). ' +
      'At the 600 ms rung -- past the fireball, inside the dust and soot: `mbt_lavi` 64935-65341 px / ' +
      '19.58-19.65, `apc_eitan` 48549-48682 / 14.94-15.04, `mortar_team` 7639 / 2.9417 (bit-identical), ' +
      '`scorch_tel_ridge` 66687-68627 / 16.67-18.23, `blast_in_firefight` 64120-68099 / 18.86-19.74, ' +
      '`shake_probe` 10086 / 3.1347, `mbt_lavi_z1` 10330-10347 / 3.13-3.15; `scorch_qarn_shoulder` ' +
      '34058-36949 / 7.66-8.37 on the earlier set (on this one its scene never held still, see ' +
      '`runLayerToggles`). At their own rungs: `kamikaze_soft` and `kamikaze_armour` at 400 ms (27260 ' +
      '/ 12.7836 and 20120 / 7.3232, bit-identical; at 1000 the armour read 1199 / 0.3403), and ' +
      '`lavi_fire` at 400 ms (6543-6637 / 2.4851-2.4985, the smallest: the MUZZLE recipe alone, ' +
      'since fix round 1). The floor is a third of `lavi_fire`, rounded up. `collapse_house` ' +
      'ABSTAINS (no recipe). Falsified: deleting only `fire_apfsds.json`\'s `flipbook` array drove ' +
      '`lavi_fire` to 0 px / 0.0000, red; an early return in `FlipbookFx.spawnRecipe` drove ten of ' +
      'eleven voters to 0 px / 0.0000 and `scorch_qarn_shoulder` to 20 / 0.0198, all red (and took ' +
      "`mortar_team`'s and `shake_probe`'s bloom to 0 with them: their landing core IS the flipbook " +
      'fireball).',
  },
  'smoke-screen': {
    // GH-705 smoke uplift P1: the lit, standing smoke screen (`smoke-mesh.ts`).
    // A FLAG on `SmokeMesh` (`setDebugHidden`) that `update` never overrides.
    // Opt-in (`OPT_IN_LAYERS`): only `smoke_eitan` runs it.
    minDiffPixels: 38970,
    minMeanAbsChannelDelta: 12.56,
    measured: { minDiffPixels: 116907, minMeanAbsChannelDelta: 37.6701, runs: 3 },
    toggleAtMs: 1000,
    rationale:
      'Calibrated 2026-10-23. 3 runs on darwin-arm64, ANGLE/Metal (Apple M3 Pro), 1400x900 at ' +
      'deviceScaleFactor 1, the 600x400 ladder crop, `--toggles-only`, one browser, music off, load ' +
      'average 5.3 / 6.0 / 5.5: `smoke_eitan` at the 1000 ms rung read 116907 px / 37.6701, ' +
      '116963 / 37.7717, 116962 / 37.7790 (the smallest of each column sets the floor, a third of it, ' +
      'rounded up). Falsified: `SmokeMesh.update` setting `mesh.count = 0` drives the toggle under ' +
      'its floor (readings in the commit message).',
  },
} satisfies Record<string, LayerFloor>;

/**
 * One line of the "Floors in force" listing printed at the end of every
 * sheet -- factored out so the phrasing can be asserted directly rather than
 * read back out of a whole rendered document.
 *
 * `minDiffPixels === 0` is a stated DECISION (see `LAYER_FLOORS.decals`' own
 * comment), not an unset floor, so printing the bare `0 px` beside it reads as
 * a check that gates on nothing at all -- three lines under a banner that
 * says "a zero is a FAILURE here". This spells out which column actually
 * carries the floor instead of leaving that zero to be misread.
 */
export function floorLine(layer: string, f: LayerFloor): string {
  const px =
    f.minDiffPixels === 0
      ? 'pixel count does not gate this layer -- the tone column votes'
      : `${f.minDiffPixels} px`;
  return (
    `- \`${layer}\`: ${px} / ${f.minMeanAbsChannelDelta} at the ` +
    `${f.toggleAtMs} ms rung (a third of ${f.measured.minDiffPixels} px / ` +
    `${f.measured.minMeanAbsChannelDelta} over ${f.measured.runs} runs)`
  );
}

/** The two numbers a toggle A/B produces, whatever produced them. */
export interface LayerReadingNumbers {
  readonly diffPixels: number;
  readonly meanAbsChannelDelta: number;
}

export interface LayerVerdict {
  readonly ok: boolean;
  readonly layer: string;
  /** Every reason it failed, never only the first -- a reading that misses on
   *  both metrics is a different finding from one that misses on one. */
  readonly reasons: readonly string[];
}

/**
 * Whether one toggle reading clears its layer's floor.
 *
 * Fails on EITHER metric, not on their conjunction. The two say different
 * things: `diffPixels` is how much of the frame the layer touches and
 * `meanAbsChannelDelta` is how far it moves what it touches, and a layer that
 * still covers its own area while contributing nothing to the colour (the
 * scatter no-op's whole shape) clears the first and not the second.
 * `meanAbsChannelDelta` is the PRIMARY of the two here for the same reason it
 * is in `baseline.ts`.
 *
 * An unrecognised layer is a FAILURE rather than a throw or a pass: the name
 * has to resolve in three places at once (this table, `DEBUG_LAYERS` in the
 * renderer, and the `switch` that hides something), and the failure mode worth
 * catching is a name that quietly stops resolving in one of them.
 */
export function layerVerdict(layer: string, reading: LayerReadingNumbers): LayerVerdict {
  const floor: LayerFloor | undefined = (LAYER_FLOORS as Record<string, LayerFloor>)[layer];
  if (floor === undefined) {
    return {
      ok: false,
      layer,
      reasons: [`no floor for layer "${layer}" (have: ${Object.keys(LAYER_FLOORS).join(', ')})`],
    };
  }
  const reasons: string[] = [];
  if (!(reading.diffPixels >= floor.minDiffPixels)) {
    reasons.push(`diffPixels ${reading.diffPixels} < floor ${floor.minDiffPixels}`);
  }
  if (!(reading.meanAbsChannelDelta >= floor.minMeanAbsChannelDelta)) {
    reasons.push(
      `meanAbsChannelDelta ${reading.meanAbsChannelDelta.toFixed(4)} < floor ${floor.minMeanAbsChannelDelta}`
    );
  }
  return { ok: reasons.length === 0, layer, reasons };
}

/** Layers no subject is asked about unless it names them in `votesOnly`:
 *  their effect exists in one scene only, and running the A/B on every other
 *  subject would record a meaningless 0 for each. */
export const OPT_IN_LAYERS: readonly string[] = ['smoke-screen'];

/** Whether the toggle A/B for this layer is run on this subject at all. */
export function subjectRunsLayer(subject: Pick<BlastSubject, 'toggles' | 'votesOnly'>, layer: string): boolean {
  if (subject.toggles === false) return false;
  if (OPT_IN_LAYERS.includes(layer)) return (subject.votesOnly ?? []).includes(layer);
  return subject.votesOnly === undefined || subject.votesOnly.includes(layer);
}

/** Whether this subject votes on this layer, or only records it. */
export function subjectVotesOn(
  subject: Pick<BlastSubject, 'abstains' | 'toggles' | 'votesOnly' | 'ceilings'>,
  layer: string
): boolean {
  if (!subjectRunsLayer(subject, layer)) return false;
  if (subject.ceilings?.[layer] !== undefined) return false;
  return !(subject.abstains ?? []).includes(layer);
}

/**
 * Whether a reading is acceptable, given whether the subject votes on it.
 *
 * A voting subject must clear its floor. An ABSTAINING one must NOT -- an
 * exemption that is no longer needed fails and says to delete itself, which is
 * the demotion rule `mesh_gait.test.ts` already applies to its named outliers.
 * Without that half, an abstention is a permanent hole: the day somebody fixes
 * whatever made the subject a poor witness, nothing would ever notice.
 */
export function readingAccepted(voted: boolean, clearsFloor: boolean): boolean {
  return voted === clearsFloor;
}

// ---------------------------------------------------------------------------
// The browser half. Nothing below is imported by the spec.
// ---------------------------------------------------------------------------

/** Ports in use by this repo's other harnesses: 5173 a human's own dev
 *  server, 5174 golden-diff, 5175 three-baseline, 5176 ui:shots, 5177
 *  ui:routes, 5178 wreck-captures, 5179 death-captures and unit-plates,
 *  5182 weight-captures, 5183 plate:host (`host-plate-capture.ts`). This
 *  one takes the next free number and never touches another: `--port=<n>`,
 *  else BLAST_CAPTURE_PORT, else this, and a port something already holds is
 *  REFUSED (exit 2, `ui-review/port.ts`). It used to attach to whatever
 *  answered there, and a run on 2026-10-14 measured another session's tree
 *  and read zeros. */
const PORT = 5181;
/** Today's photographing viewport. `--viewport=`, `--dpr=` and `--quality=` (`capture-conditions.ts`) override it
 *  for a hero-moment capture; absent, every page is the one this harness has always booted. Set once, in `main`. */
export const DEFAULT_VIEWPORT = { width: 1400, height: 900 } as const;
let COND: CaptureConditions = { viewport: DEFAULT_VIEWPORT, dpr: 1, quality: null };
let VIEWPORT: { readonly width: number; readonly height: number } = DEFAULT_VIEWPORT;
/** The establishing still, then the ladder. The lead's figure for the ladder
 *  is 2.5, which is the top of `main.ts`'s own 0.35-2.5 camera clamp. */
const ESTABLISH_ZOOM = 1.0;
export const LADDER_ZOOM = 2.5;
/** The bottom of the same clamp. The probe reads the shake at both ends
 *  because `amplitude_px` is authored in SCREEN pixels and the conversion into
 *  camera tiles divides by zoom -- so a number that moves between these two is
 *  a defect, and one that does not is the property being claimed. */
const MIN_ZOOM = 0.35;
/** The crop the ladder rungs are taken at, centred on the blast. Same shape
 *  and lift as `death-captures.ts`: a 1400x900 frame of one detonation is
 *  mostly empty desert. */
export const DEFAULT_CLOSE_CROP = { width: 600, height: 400 } as const;
let CLOSE_CROP: { readonly width: number; readonly height: number } = DEFAULT_CLOSE_CROP;
/** `--crop=full` photographs each ladder rung as the whole viewport (the hero-moment frames are judged at 1:1 at
 *  play zoom, not as a 600x400 close crop); `--crop=<w>x<h>` names another size. Absent is today's crop. */
export function parseCrop(raw: string, viewport: { readonly width: number; readonly height: number }): { width: number; height: number } {
  if (raw === '') return { ...DEFAULT_CLOSE_CROP };
  if (raw === 'full') return { width: viewport.width, height: viewport.height };
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(raw);
  if (m === null) throw new Error(`--crop=${raw}: write full or <width>x<height>`);
  const c = { width: Number(m[1]), height: Number(m[2]) };
  if (c.width > viewport.width || c.height > viewport.height) throw new Error(`--crop=${raw} is larger than the ${viewport.width}x${viewport.height} viewport`);
  return c;
}
const CLOSE_CROP_LIFT_PX = 50;
/** One pumped frame. Below `FRAME_DT_CEILING_MS` (100) by a wide margin, so
 *  the raw and clamped frame clocks agree on every rung this harness drives
 *  itself. */
const FRAME_MS = 16;
/**
 * The rung each layer's A/B is run at, resolved against a subject's own
 * ladder: the first rung at or past that layer's `toggleAtMs`, and the last
 * rung if the ladder ends before it. Never simply "the last rung" -- on the
 * jolt ladder that would run `blast-light`'s A/B at 1000 ms, where a 500 ms
 * light has retired and a zero would mean nothing at all.
 */
export function toggleRungFor(layer: string, ladder: readonly number[], subject?: Pick<BlastSubject, 'toggleAtMs'>): number {
  const want = subject?.toggleAtMs?.[layer] ?? (LAYER_FLOORS as Record<string, LayerFloor>)[layer]?.toggleAtMs ?? 0;
  return ladder.find((m) => m >= want) ?? ladder[ladder.length - 1];
}
/**
 * GH-1785: the ages (ms) an edge scan reads one layer at: its rung, and one `stepMs` either side where the frame loop can still reach (a read
 * point must be LATER than `ageMs`, the clock the kill already carries; time does not run backwards). The rung itself is always kept, even when
 * the loop is already past it, because that is the ordinary reading and it is recorded with its real age. A step of 0 is the scan off.
 */
export function edgeScanAges(rungMs: number, stepMs: number, ageMs: number): number[] {
  if (!(stepMs > 0)) return [rungMs];
  const out: number[] = [];
  if (rungMs - stepMs > ageMs) out.push(rungMs - stepMs);
  out.push(rungMs);
  if (rungMs + stepMs > ageMs) out.push(rungMs + stepMs);
  return out;
}

/** One read point of an edge scan: the age, and which layers are read there (and whether that age is the layer's real rung). */
export interface EdgeScanPoint {
  readonly ms: number;
  readonly layers: readonly { layer: string; primary: boolean }[];
}

/** Every layer's scan ages merged into one ascending schedule, so the page's clock is advanced once through all of them. */
export function edgeScanSchedule(rungByLayer: ReadonlyMap<string, number>, stepMs: number, ageMs: number): EdgeScanPoint[] {
  const byMs = new Map<number, { layer: string; primary: boolean }[]>();
  for (const [layer, rung] of rungByLayer) {
    for (const ms of edgeScanAges(rung, stepMs, ageMs)) {
      const bucket = byMs.get(ms) ?? [];
      bucket.push({ layer, primary: ms === rung });
      byMs.set(ms, bucket);
    }
  }
  return [...byMs.entries()].sort((a, b) => a[0] - b[0]).map(([ms, layers]) => ({ ms, layers }));
}

/**
 * Stamps the readings a rung just produced (those from index `from` on) with where and when they were taken. A reading at an age other than
 * the layer's own rung is a SCAN reading: it becomes `ok` and says so, because a neighbour is information and must not be able to fail a run.
 * The layer's own rung keeps its verdict and its note exactly.
 */
export function annotateReadings(
  readings: LayerReading[],
  from: number,
  ctx: { rungMs: number; primaryRungMs: number; fxAgeMs: number; hitStopMs: number; stepJumpMs: number }
): void {
  for (let i = from; i < readings.length; i++) {
    const r = readings[i];
    r.rungMs = ctx.rungMs;
    r.fxAgeMs = ctx.fxAgeMs;
    r.hitStopMs = ctx.hitStopMs;
    r.stepJumpMs = ctx.stepJumpMs;
    if (ctx.rungMs !== ctx.primaryRungMs) {
      const offset = ctx.rungMs - ctx.primaryRungMs;
      r.scan = true;
      r.ok = true;
      r.note = `edge scan ${offset > 0 ? '+' : ''}${offset} ms, not judged: ${r.note}`;
    }
  }
}

/** One line a (subject, layer) that was read at more than one age: each age with the FX age it really carried, then the max/min spread of the
 *  pixel counts. A cliff edge (the GH-1785 shape) shows as a large spread inside one run. No verdict. */
export function edgeSpreadLines(readings: readonly LayerReading[]): string[] {
  const groups = new Map<string, LayerReading[]>();
  for (const r of readings) {
    if (r.rungMs === undefined) continue;
    const key = `${r.subject} / ${r.layer}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: string[] = [];
  for (const [key, rs] of groups) {
    if (rs.length < 2) continue;
    const sorted = [...rs].sort((a, b) => (a.rungMs ?? 0) - (b.rungMs ?? 0));
    const px = sorted.map((r) => r.diffPixels);
    const max = Math.max(...px);
    const min = Math.min(...px);
    const spread = max === 0 ? '1.0x' : min === 0 ? 'inf' : `${(max / min).toFixed(1)}x`;
    out.push(
      `edge scan, ${key}: ` +
        sorted.map((r) => `${r.rungMs} ms (FX ${(r.fxAgeMs ?? Number.NaN).toFixed(1)}): ${r.diffPixels} px`).join('; ') +
        `; spread ${spread}`
    );
  }
  return out;
}

/** R-M. Derived from `LAYER_FLOORS` rather than written twice, so a layer
 *  toggled but unfloored -- or floored but never toggled -- is not
 *  expressible. `setDebugLayerVisible` throws on an unknown name BY DESIGN
 *  (`unknownDebugLayerMessage`), so a typo can never read as a layer that
 *  draws nothing; and since Task 8 a zero is a FAILURE rather than a note. */
const LAYERS: readonly string[] = Object.keys(LAYER_FLOORS);
/** How many times, and how far apart, `runLayerToggles` repaints at zero
 *  elapsed time waiting for two photographs of a rung to agree. */
const STILL_ATTEMPTS = 8;
const STILL_WAIT_MS = 250;
/** The map the three comparison subjects parade on. */
export const DEFAULT_MAP = 'beit_sahwan_outskirts';
/** The window the per-frame probe records, for a subject that asks for one.
 *  Past the authored `screen_shake.duration_ms` (420) by a margin, so the
 *  probe covers the shake's whole life and its retirement. */
const PROBE_WINDOW_MS = 700;
/**
 * `light.radius_tiles` above which an entry in the flash pool is a KILL's
 * blast light. `catastrophic_kill.json` authors 7.
 *
 * A DIAGNOSTIC COLUMN, never a verdict, and it is honest about what it cannot
 * separate. `shell_impact.json` authors 4, so an IMPACT subject's own blast
 * light reads `false` here by design -- measured on `shake_probe`, which shows
 * `flashes live` 1 from 16 ms to 352 ms (the emitter's `decay_ms` is 380) and
 * `blast light` no throughout. And `fire_apfsds` authors 5.5, so a Lavi firing
 * beside a kill would read `true` on radius alone. The column answers "is a
 * seven-tile light still in the pool", which is the only question the flash
 * pool's 8-slot eviction raises, and nothing more.
 */
const BLAST_LIGHT_RADIUS_FLOOR = 5;
/** How many of each side the `firefight` staging puts beside the subject, and
 *  how far apart. Close enough that a rifle (8 tiles) reaches across, far
 *  enough that neither side stands on the vehicle being killed. */
const FIREFIGHT_PAIRS = 3;
const FIREFIGHT_GAP_TILES = 4;
const FIREFIGHT_WARMUP_TICKS = 60;
/** `collapse` only: hostiles inside this radius of the building are taken off
 *  the field before the spotter arrives. Past the 7-tile sight of every
 *  sandbox hostile that could otherwise reach the spotter. */
const COLLAPSE_CLEAR_TILES = 14;

/** The repo root, derived from this module's own location rather than from
 *  `process.cwd()`. `pnpm blast:capture` delegates through
 *  `pnpm --filter @lions/tools`, so the cwd is `tools/` -- exactly the trap
 *  that made the golden gate write every capture to
 *  `tools/visual-baseline-output` while its workflow uploaded the repo-root
 *  path and logged "No files were found" on every run (CLAUDE.md, the visual
 *  gate). Both the default output directory and the dev server's own root
 *  resolve against this. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * The settle: how the harness decides the app's frame loop has reached
 * steady state before freezing it. See its use site for why that matters:
 * the freeze latches the last live frame's cost into every `step()`.
 *
 * **It waits for frames, not for time.** Until 2026-09-25 this was a fixed
 * 2500 ms, and the fixed number stopped working. A rAF probe of
 * `beit_sahwan_outskirts` at the settle viewport found the first real loop
 * frame 3.6-3.9 s after `__lions` appears, as ONE ~6 s main-thread block,
 * then ~170 ms, then 92-109 ms steadily. That is the same shape on this
 * branch and on `8d525c81` (main before any ground code), 3 runs each. Each
 * tree's own harness, at the fixed 2500 ms, latched 753.6-818.9 ms on that
 * group and SKIPPED it, on both trees, so the three subjects that set both
 * floors went unmeasured. The boot got slower than the constant, and the
 * fix is to stop guessing a duration.
 *
 * `SETTLE_STEADY_MAX_FRAME_MS` is 150 because steady frames measure 82-109
 * ms here (the calibration's ~93) while the earliest toggle rung is 200 ms.
 * The run of `SETTLE_STEADY_FRAMES` consecutive frames is what tells a
 * settled loop from a single fast frame between two boot blocks.
 *
 * `SETTLE_TIMEOUT_MS` is a ceiling, not a guess. A scene whose steady frame
 * is slower than the band (`qarn_hadid` latched ~1.6 s under a fixed 6 s
 * settle) runs to it and freezes anyway. `step(1)`'s own jump guard is the
 * backstop: if the latched frame outruns a voting rung, it skips the group
 * loudly instead of mis-measuring it. `--settle-ms` overrides the ceiling.
 */
const SETTLE_STEADY_FRAMES = 5;
const SETTLE_STEADY_MAX_FRAME_MS = 150;
const SETTLE_TIMEOUT_MS = 30_000;

/** What the settle saw: every frame interval it waited through, in order,
 *  and whether it ended on a steady run or on the ceiling. */
export interface SettleResult {
  readonly steady: boolean;
  readonly waitedMs: number;
  readonly frames: readonly number[];
}

/**
 * Where a run of `n` consecutive frames at or under `maxMs` first
 * completes. Returns the index of that run's last frame, or -1 if none.
 * The in-page settle loop applies the same rule; this pure copy is what the
 * spec pins and what the printed summary re-checks, so a page-side slip
 * shows up as a disagreement on the sheet rather than as a quiet
 * mis-settle.
 */
export function steadyRunEnd(frames: readonly number[], n: number, maxMs: number): number {
  let run = 0;
  for (let i = 0; i < frames.length; i++) {
    run = frames[i] <= maxMs ? run + 1 : 0;
    if (run >= n) return i;
  }
  return -1;
}

/**
 * The in-page half of the settle, as a STRING rather than a function. tsx
 * runs this file through esbuild with `keepNames`, which wraps any named
 * inner function in a `__name(...)` call. Serialised into the page, that
 * helper does not exist and the evaluate throws `ReferenceError: __name is
 * not defined` (measured on the first run of this settle).
 * `FREEZE_FRAME_LOOP_SCRIPT` is a string for the same reason. It applies
 * `steadyRunEnd`'s rule frame by frame, and `settleLine` re-checks it.
 */
export function settleScript(timeoutMs: number): string {
  return `new Promise((resolve) => {
  const n = ${SETTLE_STEADY_FRAMES}, maxMs = ${SETTLE_STEADY_MAX_FRAME_MS}, timeoutMs = ${timeoutMs};
  const t0 = performance.now();
  const frames = [];
  let last = -1;
  let run = 0;
  function tick(t) {
    if (last >= 0) {
      const d = t - last;
      frames.push(Math.round(d * 10) / 10);
      run = d <= maxMs ? run + 1 : 0;
    }
    last = t;
    const waitedMs = performance.now() - t0;
    if (run >= n) resolve({ steady: true, waitedMs, frames });
    else if (waitedMs >= timeoutMs) resolve({ steady: false, waitedMs, frames });
    else requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})`;
}

/** Narrows what the page returned. A string evaluate is `unknown` on this
 *  side, and a malformed result must throw rather than read as "settled". */
export function parseSettleResult(v: unknown): SettleResult {
  if (typeof v !== 'object' || v === null) throw new Error('settle: page returned no result');
  const r = v as Record<string, unknown>;
  const frames = r.frames;
  if (
    typeof r.steady !== 'boolean' ||
    typeof r.waitedMs !== 'number' ||
    !Array.isArray(frames) ||
    !frames.every((f): f is number => typeof f === 'number')
  ) {
    throw new Error(`settle: malformed result ${JSON.stringify(v)}`);
  }
  return { steady: r.steady, waitedMs: r.waitedMs, frames };
}

/** One line for the console and the sheet's notes: how long the settle
 *  waited, how it ended, every frame over the band, and the run it ended on. */
export function settleLine(key: string, r: SettleResult): string {
  const over = r.frames
    .map((d, i) => [i, d] as const)
    .filter(([, d]) => d > SETTLE_STEADY_MAX_FRAME_MS)
    .map(([i, d]) => `#${i} ${d.toFixed(1)}`);
  const tail = r.frames.slice(-SETTLE_STEADY_FRAMES).map((d) => d.toFixed(1));
  const agrees = (steadyRunEnd(r.frames, SETTLE_STEADY_FRAMES, SETTLE_STEADY_MAX_FRAME_MS) >= 0) === r.steady;
  return (
    `${key}: settle ${r.steady ? 'reached' : 'DID NOT reach'} ${SETTLE_STEADY_FRAMES} frames <= ` +
    `${SETTLE_STEADY_MAX_FRAME_MS} ms after ${r.waitedMs.toFixed(0)} ms and ${r.frames.length} frame(s); ` +
    `over the band: ${over.length > 0 ? over.join(', ') : 'none'}; last ${tail.length}: ${tail.join(', ')} ms` +
    (agrees ? '' : ' -- PAGE AND NODE DISAGREE ON THE STEADY RULE')
  );
}
/**
 * A settle that ended on the CEILING, not on a steady run, is not a place to
 * trigger a kill from (final review, parked item). `step(1)` latches the last
 * live frame into the effect's age, and a page that never steadied is still
 * producing the 190-940 ms frames the steady settle exists to wait out -- so a
 * `step(1)` subject there measures the machine's load, not the renderer.
 * `settleLine` used to print "DID NOT reach" and the run carried on. Now the
 * group is refused, and the run fails at the end, exactly as an overshooting
 * trigger is (`skipped`). A `handTick` subject never goes through `step(1)`,
 * so an unsteady page cannot age its effect, and a group of them only is let
 * through. Returns the refusal, or null when the group may proceed.
 */
export function unsteadySettleRefusal(
  key: string,
  settle: SettleResult,
  subjects: readonly Pick<BlastSubject, 'id' | 'handTick'>[]
): string | null {
  if (settle.steady) return null;
  const stepped = subjects.filter((s) => s.handTick !== true).map((s) => s.id);
  if (stepped.length === 0) return null;
  return (
    `${key}: SKIPPED. The settle hit its ${settle.waitedMs.toFixed(0)} ms ceiling without ` +
    `${SETTLE_STEADY_FRAMES} frames <= ${SETTLE_STEADY_MAX_FRAME_MS} ms, and ${stepped.join(', ')} ` +
    'trigger through step(1), which would latch one of those frames into the effect. Re-run on a ' +
    'quieter machine, raise --settle-ms, or give the subject `handTick`.'
  );
}

/** The viewport the settle runs at, before the capture viewport is put back.
 *  See `main()`: a SwiftShader frame of the real 1400x900 scene costs
 *  hundreds of milliseconds, and `step(1)` latches exactly one of those into
 *  the fireball's age. Small enough to be cheap, large enough that the app
 *  and the renderer are doing all of their real work. */
const SETTLE_VIEWPORT = { width: 320, height: 200 } as const;

const MESH_WAIT_MS = 300_000;
const STEP_TIMEOUT_MS = 120_000;
const FIRE_TICK_CAP = 1200;
const FLIGHT_FRAME_CAP = 900;
const FIXED = 65536;

interface LionsWindow {
  __lions: {
    step(n: number): number;
    renderer: {
      camera: { x: number; y: number; zoom: number };
      frame(alpha: number, dtMs: number): void;
      snapshot(): void;
      onEvents(events: unknown[]): void;
      worldToScreen(x: number, y: number): { x: number; y: number };
      smokeClockMs: number;
      shells: { kind: string; tx: number; ty: number; t: number; duration: number }[];
      bolts: { kind: string; t: number; duration: number }[];
      meshUnitEntities: Map<number, { actions: Map<string, unknown> }>;
      vehicleMeshEntities: Map<number, unknown>;
      setDebugLayerVisible(name: string, visible: boolean): number;
      // Declared `private` in TypeScript and therefore perfectly readable from
      // a page: these are READ ONLY here, never written, and nothing the
      // harness does depends on their being public API. `viewCamera` is the
      // one the shake actually reaches (`threeCamera()` returns it), which is
      // why the probe reads it rather than `camera` -- `camera` is the shared
      // `packages/app` object the shake deliberately never touches.
      viewCamera: { position: { x: number; y: number; z: number } };
      hitStop: { remainingMs: number };
      flashLights: { liveCount: number; active: { radius: number; ageMs: number; peak: number }[] };
    };
    sim: {
      tickCount: number;
      unitTypes: { id: string }[];
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      tick(): unknown[];
      hash(): number;
      debugKill(id: number): void;
      debugDisableFirepower(id: number): void;
      removeFromPlay(id: number): void;
      structureAt(x: number, y: number): number;
      debugDestroyStructure(id: number): void;
      queueCommand(cmd: unknown): void;
      state: { alive: Int8Array | Uint8Array; posX: Int32Array; posY: Int32Array; side: Int8Array | Uint8Array };
      entityCount: number;
    };
  };
}

export interface LayerReading {
  subject: string;
  layer: string;
  available: boolean;
  diffPixels: number;
  meanAbsChannelDelta: number;
  /** Whether the reading clears its layer's floor. */
  over: boolean;
  /** Whether this subject votes on this layer at all (`BlastSubject.abstains`). */
  voted: boolean;
  /** R-M's whole point since Task 8: the reading is judged, and a zero is a
   *  failure. A voting subject must clear its floor; an ABSTAINING one must
   *  NOT -- an exemption that is no longer needed fails and says to delete
   *  itself. */
  ok: boolean;
  note: string;
  /** GH-1785: the rung this reading was taken at (the ladder's, or an edge-scan age), the FX age and the hit-stop the renderer REALLY
   *  carried then (read off it, never recomputed), and the page's latched `step(1)` jump. Diagnostics only: nothing judges them. */
  rungMs?: number;
  fxAgeMs?: number;
  hitStopMs?: number;
  stepJumpMs?: number;
  /** GH-1785: a neighbour of the rung read by `--edge-scan`. Informational: it is `ok` by construction and never fails a run. */
  scan?: true;
}

/** One pumped frame of a probed subject. Everything here is READ off the
 *  renderer after the frame it describes; nothing is recomputed. */
interface ProbeSample {
  /** Requested frame time since the trigger -- wall clock, not FX age. */
  requestedMs: number;
  /** What the FX clock actually took, which is the same number MINUS whatever
   *  the hit-stop withheld. The gap IS the freeze. */
  fxAgeMs: number;
  hitStopMs: number;
  /** The shake's screen-pixel offset, measured through the renderer's own
   *  projection at both ends of `main.ts`'s 0.35-2.5 zoom clamp. */
  px2p5: { dx: number; dy: number };
  px0p35: { dx: number; dy: number };
  flashLive: number;
  /** Whether an entry with the blast light's own radius is still in the pool. */
  blastLightAlive: boolean;
}

function arg(name: string, fallback: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function has(name: string): boolean {
  return process.argv.slice(2).includes(`--${name}`);
}

/** A subject's page URL key. One page is booted per distinct key, and a
 *  subject that changes the world around it (`firefight`) or the build itself
 *  (`flags`) gets one of its own rather than leaking into another's frame --
 *  `death-captures.ts`'s lesson about its killer, generalised. */
function groupKey(s: BlastSubject): string {
  const isolated = s.isolate === true || s.firefight === true;
  return [s.map ?? DEFAULT_MAP, (s.flags ?? []).join('&'), isolated ? s.id : ''].join('|');
}

async function main(): Promise<void> {
  const { chromium } = await import('playwright');
  const { ensureDevServer, stopDevServer, readUnmaskedRenderer } = await import('../golden-diff/browser');
  const { FREEZE_FRAME_LOOP_SCRIPT, REPAINT_SCRIPT, layerToggleScript, hideHudExceptCanvas } = await import(
    '../golden-diff/capture-protocol'
  );
  const { computeDiff } = await import('../golden-diff/diff');

  const label = arg('label', '');
  if (label !== 'before' && label !== 'after') {
    throw new Error('--label=before|after is required: the sheet is a comparison or it is nothing');
  }
  if (arg('port', '') === '5173') throw new Error("refusing --port=5173: that is the convention for a human's own dev server");
  COND = parseCaptureConditions(process.argv.slice(2), { viewport: DEFAULT_VIEWPORT });
  VIEWPORT = COND.viewport;
  CLOSE_CROP = parseCrop(arg('crop', ''), VIEWPORT);
  const port = await claimPort('blast-captures', 'BLAST_CAPTURE_PORT', PORT);
  const outRoot = path.resolve(REPO_ROOT, arg('out', path.join('.superpowers', 'art-captures', 'blast')));
  const out = path.join(outRoot, label);
  const only = arg('only', '');
  // A COMMA LIST, not one name. The floors below are calibrated by running the
  // same three comparison subjects several times, and spelling that as three
  // separate runs would boot three dev servers to answer one question.
  const wanted = selectSubjects(only);
  // Calibration and falsification mode. Drives each subject to the toggle rung
  // and runs the A/B there, photographing no ladder at all. It exists because a
  // floor is a third of a signal measured several times, and because falsifying
  // one means running the harness twice more against a deliberately broken
  // renderer -- fifty-one screenshots a subject to reach one measurement is a
  // poor trade made three times over.
  //
  // It measures the same thing the full run does, and the agreement was
  // MEASURED rather than argued: `mortar_team` reads 7287 px / 1.1295 for
  // `scorch` (now `decals`) and 14308 / 5.4267 for `blast-light` on a full run against 7329 /
  // 1.1312 and 14315 / 5.4340 here -- 0.6% and 0.05%. `mbt_lavi`'s `scorch`
  // spreads wider (12326 / 2.6119 full, 11964 / 2.4749 here, 3% and 5%), and
  // that is NOT the mode: it is `lastFrameMs`, which differs run to run (97.80
  // ms and 92.80 ms on those two), so the ladder reaches the same nominal age
  // over a different number of 16 ms frames and everything integrated per
  // frame lands slightly differently. Hence three runs and a floor at a third
  // of the smallest, rather than one run and a tight band.
  const togglesOnly = has('toggles-only');
  // GH-1785: `--edge-scan[=<ms>]` (toggles-only; default off) reads each layer at its rung AND one step either side, so a reading that sits on the
  // edge of an effect's above-threshold life shows as a spread inside ONE run. Bare `--edge-scan` is 32 ms (two pumped frames). The neighbours are
  // informational, never judged.
  const edgeScanMs = has('edge-scan') ? 32 : Number(arg('edge-scan', '0'));
  if (!Number.isFinite(edgeScanMs) || edgeScanMs < 0) throw new Error(`--edge-scan must be a non-negative number of milliseconds`);
  if (edgeScanMs > 0 && !togglesOnly) throw new Error(`--edge-scan reads layer toggles only, so it needs --toggles-only`);
  // `--pin`: stage EVERY group at `HERO_PIN_TICK`, not only the hero ones (`pinsGroup`). Opt-in; absent, nothing changes.
  const pinAll = parsePinFlag(process.argv.slice(2));
  // The settle's CEILING (see `SETTLE_TIMEOUT_MS`). The settle itself waits
  // for steady frames, and this only bounds how long it may wait.
  const settleMs = Number(arg('settle-ms', String(SETTLE_TIMEOUT_MS)));
  if (!Number.isFinite(settleMs) || settleMs < 0) throw new Error(`--settle-ms must be a non-negative number`);
  fs.mkdirSync(out, { recursive: true });

  const cells: SheetCell[] = [];
  const notes: string[] = [];
  const layerReadings: LayerReading[] = [];
  const probes: Record<string, ProbeSample[]> = {};

  // One page per (map, flags, isolation) group, in the order the subject list
  // declares them, so the three comparison subjects still share exactly the
  // one page and the one settle the before-set was taken through.
  const skipped: string[] = [];
  const groups = new Map<string, BlastSubject[]>();
  for (const s of wanted) {
    const key = groupKey(s);
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, [s]);
    else bucket.push(s);
  }

  const server = await ensureDevServer(port, REPO_ROOT, 'blast-captures');
  // `--gpu=metal|swiftshader`, Metal by default on macOS (`ui-review/gpu.ts`,
  // the same resolver `ui:shots` uses). The backend is recorded in the sheet
  // either way (`readUnmaskedRenderer`), so a sheet always says which it was.
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(resolveGpuBackend(process.argv, process.platform)) });
  let gl: string;
  let firstStepJumpMs = 0;
  try {
    gl = await readUnmaskedRenderer(browser);
    let groupIndex = 0;
    for (const [key, subjects] of groups) {
      const map = subjects[0].map ?? DEFAULT_MAP;
      const flags = subjects[0].flags ?? [];
      console.log(`\n=== group ${++groupIndex}/${groups.size}: ${key} (${subjects.map((s) => s.id).join(', ')})`);
      const page = await browser.newPage({ viewport: { ...SETTLE_VIEWPORT }, deviceScaleFactor: COND.dpr });
      await page.addInitScript(musicOffInitScript({}, videoSeed(COND)));
      page.setDefaultTimeout(STEP_TIMEOUT_MS);
      page.on('pageerror', (err) => console.log('  page error:', err.message));
      // `&renderer=three` explicitly, never by omission: `renderer-choice.ts`
      // falls back to `localStorage['lions.renderer']`, which is per-ORIGIN and
      // shared with every other capture ever run against this dev server.
      const flagQuery = flags.map((f) => `&${f}`).join('');
      await page.goto(`http://localhost:${port}/?sandbox=${map}&renderer=three${flagQuery}`, {
        waitUntil: 'load',
      });
      await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
      await page.evaluate(() => document.fonts.ready);
      // A hero group fetches every type its subjects use NOW, while the page's own loop still runs, the tracer's
      // warm-up (`aa-tracer-capture.ts`). A type off the sandbox roster (the 155, the RPG team, the spotter) has no
      // template until `main.ts`'s 1 Hz roster check sees one alive and loads it -- and that check runs inside the
      // app's own tick, which the hand ticks after the pin never go through. Measured: the 155 tube spawned after
      // the pin had no template at all and ran out the whole `MESH_WAIT_MS`. So one body of each is put on the field
      // in the map's corner and taken off again (`removeFromPlay`), then the harness waits for the templates -- all
      // before the pin, so the pin's hash says whether the world it leaves behind is the same in every run.
      const heroTypes = warmTypesFor(subjects, pinAll);
      if (heroTypes.length > 0) {
        // Spawned, stepped EXACTLY 20 ticks through the app's own `step` (so its 1 Hz roster check lands on one of
        // them and starts each load), and taken off, in ONE synchronous call: a body whose life is a fixed number of
        // ticks leaves the same state behind in every run. Measured: kept alive until its template landed (wall
        // time), the C1 groups' pin hash differed between runs while C3's and C4's agreed.
        await page.evaluate(
          ([ids, fixed]) => {
            const L = (window as unknown as LionsWindow).__lions;
            const warm = ids.map((id, k) => L.sim.spawn(L.sim.unitTypes.findIndex((t) => t.id === id), 0, (1 + k) * fixed, 1 * fixed));
            L.step(20);
            for (const id of warm) if (L.sim.state.alive[id] === 1) L.sim.removeFromPlay(id);
          },
          [heroTypes, FIXED] as const
        );
        await page.waitForFunction(
          (ids) => {
            const r = (window as unknown as LionsWindow).__lions.renderer as unknown as {
              meshUnitTemplates: Map<string, unknown>;
              vehicleMeshTemplates: Map<string, unknown>;
              coldUnitTypes: Set<string>;
              warmUnitMesh(id: string): void;
            };
            for (const id of ids) r.warmUnitMesh(id);
            return ids.every((id) => (r.meshUnitTemplates.has(id) || r.vehicleMeshTemplates.has(id)) && !r.coldUnitTypes.has(id));
          },
          heroTypes,
          { timeout: MESH_WAIT_MS, polling: 250 }
        );
      }
      // THE SETTLE RUNS BEFORE THE FREEZE, AND AT A SMALL VIEWPORT. Both
      // invert what `capture()` does (`browser.ts`), both deliberately, and
      // the reason is one measured number.
      //
      // `main.ts`'s `__lions.step(n)` ends with `renderer.frame(1,
      // lastFrameMs)`, and `lastFrameMs` is written ONLY by the app's own rAF
      // loop -- so freezing the loop LATCHES whatever the last live frame
      // cost, for every `step()` this harness will ever make. A kill has to go
      // through one `step(1)` (the `destroyed` event is drained inside
      // `runTick`), and the FX managers are handed the RAW `dtMs`
      // (`updateFx`: `explosionBursts.step(dtMs)`), so that latched number is
      // the age the fireball already has on the frame it first draws.
      //
      // Measured on this scene, three ways. Freezing immediately, the way
      // `capture()` does, latched 5181.70 ms -- a boot frame, which is a GLB
      // load. Settling first at the capture's own 1400x900 latched 427.70 ms,
      // because a SwiftShader frame of this scene really does cost that: the
      // 450 ms fireball would have been 95% over before rung zero. Settling at
      // 320x200 and putting the capture viewport back afterwards latches an
      // ordinary frame of a scene doing all the same work with a twentieth of
      // the pixels.
      //
      // `capture()`'s own reason for freezing first is a repeatable absolute
      // tick for a stored baseline. This harness pins no tick and stores no
      // baseline, so it pays none of that.
      // Waits for `SETTLE_STEADY_FRAMES` consecutive rAF intervals at or
      // under `SETTLE_STEADY_MAX_FRAME_MS`, or for the ceiling. A rAF
      // callback's own interval is the app loop's `frameMs`: both run in
      // the same frame, so this measures the number the freeze will latch.
      const settle = parseSettleResult(await page.evaluate(settleScript(settleMs)));
      const settleNote = settleLine(key, settle);
      console.log(`  ${settleNote}`);
      notes.push(settleNote);
      const refusal = unsteadySettleRefusal(key, settle, subjects);
      if (refusal !== null) {
        console.error(`  ${refusal}`);
        notes.push(refusal);
        skipped.push(key);
        await page.close();
        continue;
      }
      await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
      await page.setViewportSize({ ...VIEWPORT });
      // The renderer follows the host through a `ResizeObserver`
      // (`ThreeRenderer.init`), not through the frame loop, so this lands with
      // the loop frozen -- but it lands on the browser's own rendering
      // lifecycle rather than on anything this script awaits. Read the canvas
      // back off the DOM and refuse to continue if it did not take: every crop
      // rect below comes from `worldToScreen`, which would otherwise be
      // projecting into a 320x200 frame and cropping a 1400x900 screenshot
      // with it, off-centre and plausible-looking.
      await page.waitForFunction(
        ([w, h]) => {
          const c = document.querySelector('canvas');
          return c !== null && c.clientWidth === w && c.clientHeight === h;
        },
        [VIEWPORT.width, VIEWPORT.height] as const
      );
      await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));
      // A hero subject is a picture of the world for the lead, so the HUD (top bar, panels, minimap) is taken off
      // the page, as `vehicle-damage-captures.ts` does. Today's subjects keep the page they were calibrated on.
      if (subjects.some((x) => x.hero !== undefined)) await page.evaluate(hideHudExceptCanvas);

      // `VIEW_DIRECTION * CAMERA_DISTANCE` (`camera.ts`'s `updateDimetricCamera`),
      // read off a frame with nothing shaking rather than re-derived from the
      // two constants -- a harness that recomputed the renderer's arithmetic
      // would agree with itself about a shake that never reached the camera.
      const viewBase = await page.evaluate((): [number, number] => {
        const r = (window as unknown as LionsWindow).__lions.renderer;
        return [r.viewCamera.position.x - r.camera.x, r.viewCamera.position.z - r.camera.y];
      });

      // The dry read of `step()`'s own frame jump -- see the header. Done once,
      // before anything is spawned, because `lastFrameMs` never changes again
      // with the loop frozen.
      const stepJumpMs = await page.evaluate(() => {
        const L = (window as unknown as LionsWindow).__lions;
        const before = L.renderer.smokeClockMs;
        L.step(1);
        return L.renderer.smokeClockMs - before;
      });
      console.log(`step(1) advances the FX clock by ${stepJumpMs.toFixed(2)} ms (measured, not assumed)`);
      if (groupIndex === 1) firstStepJumpMs = stepJumpMs;
      // EVERY group's jump is recorded, not only the ones past the ladder step.
      // `conditions.stepJumpMs` can carry exactly one number and a multi-group
      // run has one per page -- measured 25.90 ms to 936.70 ms across four
      // pages of one run, a 36x spread that decides whether a 500 ms light is
      // even alive at rung zero. A number that large left out of the sheet
      // makes the capture unreadable a week later.
      notes.push(
        `${key}: step(1) advances the FX clock by ${stepJumpMs.toFixed(2)} ms` +
          (stepJumpMs > SAMPLE_EVERY_MS
            ? `, which is past the ${SAMPLE_EVERY_MS} ms ladder step: a kill subject's early rungs are ` +
              'late by that much and are recorded with their real age.'
            : '.')
      );

      // A RUN WHOSE TRIGGER OVERSHOOTS A TOGGLE RUNG IS NOT A MEASUREMENT.
      // `step(1)` latches whatever the last live frame cost, and it is not
      // under this harness's control: measured 25.90 ms, 90.70, 91.70, 936.70
      // and once **1876.70** on the same machine in one sitting. At 1876.70 a
      // kill's 500 ms `blast-light` is long retired before rung zero, and the
      // A/B reads 0 px / 0.0000 -- indistinguishable, in the sheet, from a
      // light that never spawned. That run happened, it read exactly that, and
      // the only thing that stopped it being recorded as a renderer failure
      // was somebody noticing the jump in the log.
      //
      // So it is refused BEFORE the captures are spent, naming the number.
      // `handTick` subjects are exempt because they never go through `step(1)`
      // at all, and an abstaining (subject, layer) pair is exempt because it is
      // not being measured either way. This is the gate's own exit-3 rule --
      // "nothing was COMPARED" must never read as a pass -- applied here.
      const overshot = subjects
        .filter((s) => s.mode === 'kill' && s.handTick !== true)
        .flatMap((s) =>
          LAYERS.filter(
            (l) => subjectVotesOn(s, l) && stepJumpMs > toggleRungFor(l, s.ladderMs ?? SAMPLE_MS, s)
          ).map((l) => `${s.id}/${l} (rung ${toggleRungFor(l, s.ladderMs ?? SAMPLE_MS, s)} ms)`)
        );
      if (overshot.length > 0) {
        // SKIPPED AND RECORDED, never thrown. `guardCapture`'s own lesson
        // (`capture-guard.ts`): the first Linux bless threw on one scenario's
        // capture and discarded four baselines already written to disk. This
        // group's pictures are unusable -- rung zero is already `stepJumpMs`
        // old -- but the other groups' are not, so the run continues and fails
        // at the end.
        const message =
          `${key}: SKIPPED. step(1) latched a ${stepJumpMs.toFixed(2)} ms frame, past the toggle rung ` +
          `of ${overshot.join(', ')} -- the trigger has already aged the effect past the frame the A/B ` +
          'photographs, so a zero there would measure this harness rather than the renderer. Re-run ' +
          '(the jump is a machine-load artefact: 25.90 to 1876.70 ms measured on one machine in one ' +
          'sitting), or give the subject `handTick`, which never goes through `step(1)` at all.';
        console.error(`  ${message}`);
        notes.push(message);
        skipped.push(key);
        await page.close();
        continue;
      }

      // Everything that needs a GLB is spawned up front so one wait covers it.
      // The bait is NOT: a hostile on the field from tick zero would be shot at
      // (and would walk into) every other subject's frame for the whole run --
      // `death-captures.ts` learned the same lesson about its killer.
      // A hero group is staged at an absolute tick (`HERO_PIN_TICK`), so two runs stage the same world: the page's
      // own loop ticked on wall time until the freeze, and the C1-C4 "before" set staged one tick apart run to run.
      const pinned = pinsGroup(subjects, pinAll);
      if (pinned) {
        const pin = (await page.evaluate(pinTickScript(HERO_PIN_TICK))) as PinResult;
        const line = `${key}: ${pinLine(pin, HERO_PIN_TICK)}`;
        console.log(`  ${line}`);
        notes.push(line);
        if (!pin.ok) {
          skipped.push(key);
          await page.close();
          continue;
        }
      }
      const placed = await spawnSubjects(page, subjects);
      if (pinned) {
        // EXACTLY ONE hand tick after the spawns, then the mesh wait on zero-time frames. A body spawned between ticks
        // draws nothing until the sim has ticked once with it in the world: measured, a wait on zero-time frames alone
        // ran out its whole `MESH_WAIT_MS` on every hero subject. One tick is a fixed count, so the world stays the
        // same in every run; the wait that follows moves no clock however long the GLBs take.
        await page.evaluate(() => {
          const L = (window as unknown as LionsWindow).__lions;
          const events = L.sim.tick();
          L.renderer.snapshot();
          L.renderer.onEvents(events);
          L.renderer.frame(1, 0);
        });
      }
      await waitForMeshes(page, placed, notes, !pinned);
      if (pinned) {
        // The mesh wait moved no clock: the trigger starts one tick after the pin. The hash is read again AFTER the
        // spawns, so it witnesses the staged subjects as well as the world.
        const at = await page.evaluate(() => {
          const L = (window as unknown as LionsWindow).__lions;
          return { tick: L.sim.tickCount, hash: L.sim.hash() >>> 0 };
        });
        if (at.tick !== HERO_PIN_TICK + 1) throw new Error(`${key}: the mesh wait moved the sim to tick ${at.tick}, off the pin at ${HERO_PIN_TICK} + 1`);
        const line = `${key}: staged at tick ${at.tick}, state hash ${at.hash.toString(16).padStart(8, '0')}`;
        console.log(`  ${line}`);
        notes.push(line);
      }

      for (const p of placed) {
        console.log(`${label}: ${p.subject.id} (${p.subject.mode}) at [${p.subject.x}, ${p.subject.y}]`);
        if (p.subject.firefight === true) await stageFirefight(page, p, notes);
        if (p.subject.mode === 'collapse') {
          notes.push(
            `${p.subject.id}: structure ${p.structure} levelled by \`debugDestroyStructure\`, ` +
              `${p.cleared ?? 0} hostile(s) within ${COLLAPSE_CLEAR_TILES} tiles taken off the field first`
          );
        }
        // A hero subject is framed BEFORE its trigger, at its own ladder zoom: a ragdoll claims only a death that
        // is in view (`three/physics/ragdoll-system.ts`), and the camera must be where the frame will be taken.
        if (p.subject.hero !== undefined) await frameAt(page, ...cameraTileOf(p.subject), p.subject.ladderZoom ?? LADDER_ZOOM);
        const trigger =
          p.subject.mode === 'volley'
            ? await triggerVolley(page, p, notes)
            : p.subject.mode === 'kill'
            ? await triggerKill(page, p, stepJumpMs)
            : p.subject.mode === 'collapse'
              ? await triggerCollapse(page, p)
              : p.subject.mode === 'impact'
                ? await triggerImpact(page, p, notes)
                : await triggerTriggerFx(page, p, notes);
        if (trigger === null) continue;

        // `ageMs` is the FX age this frame really carries. It starts at the
        // trigger's own offset (zero for an impact, `stepJumpMs` for a kill)
        // and is then driven to each rung EXACTLY, rather than by adding a
        // fixed step per rung -- so a non-zero offset shifts rung zero alone
        // and every later rung still lands on its nominal age.
        //
        // For a `handTick` subject `ageMs` is REQUESTED frame time rather than
        // FX age, because the hit-stop withholds the two from each other on
        // purpose; the real FX age is read back per rung from `smokeClockMs`
        // (`fxAgeMs`), and the gap between the two columns is the freeze.
        const ladder = p.subject.ladderMs ?? SAMPLE_MS;
        // One rung per LAYER, not one per subject -- see `LayerFloor.toggleAtMs`.
        const rungFor = new Map<string, number>(LAYERS.map((l) => [l, toggleRungFor(l, ladder, p.subject)]));
        const lastRung = Math.max(...rungFor.values());
        const probeOut: ProbeSample[] = [];
        let ageMs = trigger.ageMs;
        // GH-1785: with `--edge-scan` the read points are each layer's rung and its two neighbours (merged, ascending); otherwise the ladder, as before.
        const scanSchedule =
          edgeScanMs > 0
            ? edgeScanSchedule(new Map([...rungFor].filter(([l]) => subjectRunsLayer(p.subject, l))), edgeScanMs, trigger.ageMs)
            : null;
        const steps: readonly number[] = scanSchedule === null ? ladder : scanSchedule.map((e) => e.ms);
        for (const ms of steps) {
          if (ms > ageMs && p.subject.simClock === true) {
            await advanceTicks(page, ms - ageMs);
            ageMs = ms;
          } else if (ms > ageMs) {
            const samples = await advanceFrames(page, ms - ageMs, {
              probe: p.subject.probe === true && ms <= PROBE_WINDOW_MS,
              sinceMs: ageMs,
              fxBaseMs: trigger.fxBaseMs,
              viewBase,
            });
            probeOut.push(...samples);
            ageMs = ms;
          }
          const due =
            scanSchedule === null
              ? LAYERS.filter((l) => rungFor.get(l) === ms && subjectRunsLayer(p.subject, l))
              : (scanSchedule.find((e) => e.ms === ms)?.layers.map((l) => l.layer) ?? []);
          if (togglesOnly) {
            if (due.length > 0) {
              const rect = await frameCrop(page, p.subject);
              // GH-1785: what the renderer REALLY carried at this read (its FX age and the hit-stop left), recorded beside every reading.
              const fx = await readFxState(page, trigger.fxBaseMs);
              // Read per primary rung, so each layer's own rung keeps its verdict and a neighbour is marked as one.
              const byPrimary = new Map<number, string[]>();
              for (const l of due) {
                const primary = rungFor.get(l) ?? ms;
                byPrimary.set(primary, [...(byPrimary.get(primary) ?? []), l]);
              }
              for (const [primaryRungMs, layersAtPrimary] of byPrimary) {
                const from = layerReadings.length;
                await runLayerToggles(page, p.subject, layersAtPrimary, label, out, rect, layerReadings, {
                  REPAINT_SCRIPT,
                  layerToggleScript,
                  computeDiff,
                });
                annotateReadings(layerReadings, from, { rungMs: ms, primaryRungMs, fxAgeMs: fx.fxAgeMs, hitStopMs: fx.hitStopMs, stepJumpMs });
              }
            }
            if (scanSchedule === null && ms >= lastRung) break;
            continue;
          }
          const fxAgeMs = await readFxAge(page, trigger.fxBaseMs);
          const framed = trigger.cameraAt === undefined ? p.subject : { ...p.subject, cameraAt: trigger.cameraAt };
          const rect = await shoot(page, framed, ms, ageMs, fxAgeMs, label, out, cells);
          if (due.length > 0) {
            await runLayerToggles(page, p.subject, due, label, out, rect, layerReadings, {
              REPAINT_SCRIPT,
              layerToggleScript,
              computeDiff,
            });
          }
        }
        if (probeOut.length > 0) probes[p.subject.id] = probeOut;
      }
      await page.close();
    }

    for (const line of edgeSpreadLines(layerReadings)) {
      console.log(line);
      notes.push(line);
    }
    writeIndex(out, label, cells, notes, layerReadings, probes, {
      gl,
      stepJumpMs: firstStepJumpMs,
      port,
      togglesOnly,
      settleMs,
      subjects: wanted.some((x) => x.hero !== undefined) ? wanted : BLAST_SUBJECTS,
    });
  } finally {
    await browser.close();
    stopDevServer(server, 'blast-captures');
  }

  // R-M, and the whole reason this task exists: a zero is a FAILURE. Reported
  // after the sheet is written, never instead of it -- a run that measured
  // something and then exited without recording it would be worse than one
  // that measured nothing.
  if (skipped.length > 0) {
    console.error(`\n${skipped.length} group(s) skipped as unmeasurable: ${skipped.join(', ')}`);
    process.exitCode = 1;
  }
  if (targetKilledRefusals.length > 0) {
    console.error(`\n${targetKilledRefusals.length} subject(s) refused, their round killed a target that must survive: ${targetKilledRefusals.join(', ')}`);
    process.exitCode = 1;
  }
  if (arcRefusals.length > 0) {
    console.error(`\n${arcRefusals.length} subject(s) refused, their killing round struck the wrong arc: ${arcRefusals.join(', ')}`);
    process.exitCode = 1;
  }
  const failed = layerReadings.filter((r) => r.ok === false);
  if (failed.length > 0) {
    console.error(
      `\n${failed.length} layer reading(s) below their floor:\n` +
        failed.map((r) => `  ${r.subject} / ${r.layer}: ${r.note}`).join('\n')
    );
    process.exitCode = 1;
  }
}

/** `targetSurvives` subjects whose round killed its target (see the field). */
const targetKilledRefusals: string[] = [];
/** `wantArc` subjects whose killing round struck another arc (see the field). */
const arcRefusals: string[] = [];

/** True when a `targetSurvives` subject's trigger line (`fire ... target
 *  KILLED`, printed by the `fire` trigger) says its round killed the target. */
export function killedTargetMustSurvive(s: Pick<BlastSubject, 'targetSurvives'>, found: string): boolean {
  return s.targetSurvives === true && /\btarget KILLED\b/.test(found);
}

export interface Placed {
  subject: BlastSubject;
  /** The subject's own entity, for a `kill`. -1 for an `impact`, whose
   *  subject is a tile rather than a body. */
  entity: number;
  /** `impact` only: the tube. */
  shooter: number;
  /** `collapse` only: the building, and how many hostiles were taken off the
   *  field around it. `entity` is then the SPOTTER, so the mesh wait covers it. */
  structure?: number;
  cleared?: number;
  /** GH-85 modes: what to wait for a mesh on, when it is not `entity`. */
  wait?: { id: number; vehicle: boolean | null }[];
  /** GH-85 modes: the decoy that fetched the hostile's mesh, out of sight. */
  decoy?: number;
  /** `volley` only: every shooter (`BlastSubject.shooters`); `shooter` is the first. */
  shooters?: number[];
}

export async function spawnSubjects(
  page: import('playwright').Page,
  wanted: readonly BlastSubject[]
): Promise<Placed[]> {
  return page.evaluate(
    // NOTHING in this body may be a NAMED function expression -- not even a
    // `const f = () => ...` helper. `tsx`/esbuild wraps those in its own
    // `__name()` keep-names helper, which exists in the tsx runtime and not
    // in the page, and the whole evaluate dies with a bare
    // `ReferenceError: __name is not defined` that names nothing this file
    // wrote. Measured here once, on exactly such a helper.
    ([rows, fixed, clear]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const out: {
        subject: (typeof rows)[number];
        entity: number;
        shooter: number;
        structure?: number;
        cleared?: number;
        wait?: { id: number; vehicle: boolean | null }[];
        decoy?: number;
        shooters?: number[];
      }[] = [];
      for (const row of rows) {
        const typeId = row.typeId ?? row.id;
        const idx = L.sim.unitTypes.findIndex((t) => t.id === typeId);
        if (idx < 0) throw new Error(`no unit type "${typeId}" in this build`);
        // Hero subjects only (`clearTiles`): nothing the sandbox placed near the subject's tile stays.
        if (row.clearTiles !== undefined) {
          for (let e = 0; e < L.sim.entityCount; e++) {
            if (L.sim.state.alive[e] !== 1) continue;
            const ex = L.sim.state.posX[e] / fixed - row.x;
            const ey = L.sim.state.posY[e] / fixed - row.y;
            if (L.sim.state.side[e] === 1 || ex * ex + ey * ey <= row.clearTiles * row.clearTiles) L.sim.removeFromPlay(e);
          }
        }
        let spotter = -1;
        if (row.spotter !== undefined) {
          const si = L.sim.unitTypes.findIndex((t) => t.id === row.spotter?.typeId);
          if (si < 0) throw new Error(`no unit type "${String(row.spotter.typeId)}" in this build`);
          spotter = L.sim.spawn(si, 0, (row.x + row.spotter.at[0]) * fixed, (row.y + row.spotter.at[1]) * fixed);
          L.sim.debugDisableFirepower(spotter);
        }
        const eye = spotter >= 0 ? [{ id: spotter, vehicle: null }] : [];
        if (row.mode === 'volley') {
          // The shooter(s) now, at `volleyShooterTiles` (computed outside the page, `row.volleyTiles`); the target only
          // in the trigger, its mesh fetched by a decoy 30 tiles east, out of sight (the GH-85 pattern below).
          const shooterIdx = L.sim.unitTypes.findIndex((t) => t.id === row.shooterId);
          if (shooterIdx < 0) throw new Error(`no unit type "${String(row.shooterId)}" in this build`);
          const shooters = row.volleyTiles.map((t) => L.sim.spawn(shooterIdx, 0, t[0] * fixed, t[1] * fixed));
          const decoy = L.sim.spawn(idx, 1, (row.x + 30) * fixed, row.y * fixed);
          out.push({
            subject: row,
            entity: -1,
            shooter: shooters[0],
            shooters,
            wait: [...shooters.map((id) => ({ id, vehicle: null })), { id: decoy, vehicle: null }, ...eye],
            decoy,
          });
        } else if (row.mode === 'kill') {
          out.push({ subject: row, entity: L.sim.spawn(idx, 0, row.x * fixed, row.y * fixed), shooter: -1 });
        } else if (row.mode === 'kamikaze') {
          // GH-85. A munition picks its own target -- the nearest enemy its
          // SIDE has identified -- so every hostile the sandbox placed goes
          // first, or the drone is off across the map before the trigger. The
          // target's mesh is fetched by a FRIENDLY decoy (a munition never
          // dives on its own side), taken off the field in the trigger.
          for (let e = 0; e < L.sim.entityCount; e++) {
            if (L.sim.state.alive[e] === 1 && L.sim.state.side[e] === 1) L.sim.removeFromPlay(e);
          }
          const munitionIdx = L.sim.unitTypes.findIndex((t) => t.id === row.shooterId);
          if (munitionIdx < 0) throw new Error(`no unit type "${String(row.shooterId)}" in this build`);
          const munition = L.sim.spawn(munitionIdx, 0, (row.x - (row.standoffTiles ?? 4)) * fixed, row.y * fixed);
          const at = row.spotterAt ?? [row.x + 30, row.y];
          const decoy = L.sim.spawn(idx, 0, at[0] * fixed, at[1] * fixed);
          out.push({
            subject: row,
            entity: -1,
            shooter: munition,
            wait: [
              { id: munition, vehicle: null },
              { id: decoy, vehicle: null },
            ],
            decoy,
          });
        } else if (row.mode === 'strike' || row.mode === 'fire' || row.mode === 'aps' || row.mode === 'smoke' || row.mode === 'charge') {
          // GH-85. The FRIENDLY body is placed now; the hostile only in the
          // trigger, with its mesh fetched first by a decoy parked 30 tiles
          // east on the empty band, out of every friendly's sight.
          const shooterIdx = row.shooterId === undefined ? -1 : L.sim.unitTypes.findIndex((t) => t.id === row.shooterId);
          if (row.shooterId !== undefined && shooterIdx < 0) throw new Error(`no unit type "${row.shooterId}" in this build`);
          const standoff = row.standoffTiles ?? 6;
          if (row.mode === 'aps' || row.mode === 'smoke') {
            const entity = L.sim.spawn(idx, 0, row.x * fixed, row.y * fixed);
            const wait = [{ id: entity, vehicle: true }];
            let decoy = -1;
            if (shooterIdx >= 0) {
              decoy = L.sim.spawn(shooterIdx, 1, (row.x + 30) * fixed, row.y * fixed);
              wait.push({ id: decoy, vehicle: false });
            }
            out.push({ subject: row, entity, shooter: -1, wait, decoy });
          } else {
            const friendly = L.sim.spawn(shooterIdx, 0, (row.x - standoff) * fixed, row.y * fixed);
            const decoy = L.sim.spawn(idx, 1, (row.x + 30) * fixed, row.y * fixed);
            out.push({
              subject: row,
              entity: -1,
              shooter: friendly,
              wait: [
                { id: friendly, vehicle: row.mode === 'strike' || row.mode === 'fire' },
                { id: decoy, vehicle: row.mode === 'strike' || row.mode === 'fire' },
              ],
              decoy,
            });
          }
        } else if (row.mode === 'collapse') {
          const structure = L.sim.structureAt(Math.floor(row.x), Math.floor(row.y));
          if (structure < 0) throw new Error(`no structure at [${row.x}, ${row.y}] for "${row.id}"`);
          const at = row.spotterAt ?? [row.x, row.y - 6];
          // The hostiles first, so the spotter never sees one: the sandbox
          // force garrisons the town, and a firefight beside the house would
          // put muzzle lights and tracers into the frame being measured.
          let cleared = 0;
          for (let e = 0; e < L.sim.entityCount; e++) {
            if (L.sim.state.alive[e] !== 1 || L.sim.state.side[e] !== 1) continue;
            const ex = L.sim.state.posX[e] / fixed - row.x;
            const ey = L.sim.state.posY[e] / fixed - row.y;
            if (ex * ex + ey * ey > clear * clear) continue;
            L.sim.removeFromPlay(e);
            cleared++;
          }
          out.push({
            subject: row,
            entity: L.sim.spawn(idx, 0, at[0] * fixed, at[1] * fixed),
            shooter: -1,
            structure,
            cleared,
          });
        } else {
          const standoff = row.standoffTiles ?? 6;
          const tube = L.sim.spawn(idx, 0, (row.x - standoff) * fixed, row.y * fixed);
          // A hero subject's tube may be a vehicle (the 155 is an SPG): wait on either mesh path. Today's
          // impact subjects keep the infantry-only wait they always had.
          out.push(
            row.hero === undefined
              ? { subject: row, entity: -1, shooter: tube }
              : { subject: row, entity: -1, shooter: tube, wait: [{ id: tube, vehicle: null }, ...eye] }
          );
        }
      }
      return out;
    },
    [wanted.map((w) => ({ ...w, volleyTiles: w.mode === 'volley' ? volleyShooterTiles(w) : [] })), FIXED, COLLAPSE_CLEAR_TILES] as const
  );
}

/** Waits for every spawned body to hold a real mesh. A vehicle lands in
 *  `vehicleMeshEntities`; the mortar team is a rigged infantry rig and lands
 *  in `meshUnitEntities` with its clips bound. Steps ticks while it waits,
 *  which is safe precisely because no hostile is on the field yet. */
export async function waitForMeshes(
  page: import('playwright').Page,
  placed: readonly Placed[],
  notes: string[],
  /** `false` for a pinned (hero) group: wait on zero-time frames and move no clock, so the trigger starts at the
   *  pinned tick however long the GLBs take. Today's subjects keep the 20-tick steps they were calibrated on. */
  tick = true
): Promise<void> {
  // Every subject is on the mesh path since the `&nomesh` subject was retired
  // (WP-A3.3), so every placed body is waited for.
  const meshy = placed;
  if (meshy.length === 0) return;
  const want = meshy.flatMap((p) => p.wait ?? [{ id: p.entity >= 0 ? p.entity : p.shooter, vehicle: p.entity >= 0 }]);
  const deadline = Date.now() + MESH_WAIT_MS;
  let first = true;
  for (;;) {
    const missing = await page.evaluate(
      ([rows, stepNow, presentNow]) => {
        const L = (window as unknown as LionsWindow).__lions;
        if (stepNow) L.step(20);
        if (presentNow) {
          L.renderer.snapshot();
          L.renderer.frame(1, 0);
        }
        return rows
          .filter((r) => {
            // `null`: either path will do -- a kamikaze subject's bodies are
            // a drone (a vehicle mesh) or a foot team, by type.
            const onVehicle = L.renderer.vehicleMeshEntities.has(r.id);
            if (r.vehicle === true || (r.vehicle === null && onVehicle)) return !onVehicle;
            const e = L.renderer.meshUnitEntities.get(r.id);
            return !e || e.actions.size === 0;
          })
          .map((r) => r.id);
      },
      [want, !first && tick, !first && !tick] as const
    );
    first = false;
    if (missing.length === 0) return;
    if (Date.now() > deadline) {
      notes.push(`entities ${missing.join(', ')} never got a mesh -- captured anyway`);
      return;
    }
    await page.waitForTimeout(400);
  }
}

interface Trigger {
  /** The FX age the ladder's rung zero actually carries. */
  ageMs: number;
  /** `smokeClockMs` at the instant of the trigger, so every rung's REAL FX age
   *  can be read back rather than accumulated -- see `handTick`. */
  fxBaseMs: number;
  /** Where the ladder's camera centres instead of the subject's own tile (`followImpact`). */
  cameraAt?: readonly [number, number];
}

/**
 * Kills the vehicle.
 *
 * Two deliveries, and which one a subject takes is declared on the subject
 * (`handTick`), never inferred. Through `__lions.step(1)` the burst is already
 * `lastFrameMs` old on the frame it first draws AND the hit-stop has been
 * fully drained by that same frame (see `handTick`'s own doc comment for the
 * arithmetic). By hand -- `sim.tick()` + `renderer.snapshot()` +
 * `renderer.onEvents()`, which is `main.ts`'s `runTick` minus its audio and
 * mission calls -- no frame is presented at all, so rung zero is a true zero
 * and the freeze is still on the clock.
 */
export async function triggerKill(page: import('playwright').Page, p: Placed, stepJumpMs: number): Promise<Trigger> {
  const hand = p.subject.handTick === true;
  const fxBaseMs = await page.evaluate(
    ([e, byHand]) => {
      const L = (window as unknown as LionsWindow).__lions;
      L.sim.debugKill(e);
      if (byHand) {
        const events = L.sim.tick();
        L.renderer.snapshot();
        L.renderer.onEvents(events);
        return L.renderer.smokeClockMs;
      }
      const before = L.renderer.smokeClockMs;
      L.step(1);
      return before;
    },
    [p.entity, hand] as const
  );
  return { ageMs: hand ? 0 : stepJumpMs, fxBaseMs };
}

/**
 * Levels the building, delivered BY HAND for the reason `handTick` gives:
 * `debugDestroyStructure` queues the `structureDestroyed` event, the next
 * `sim.tick()` drains it, and `renderer.onEvents()` is where the collapse's
 * light, shake and freeze are requested -- with no frame presented, so rung
 * zero is a true zero and the hit-stop is still on the clock.
 */
export async function triggerCollapse(page: import('playwright').Page, p: Placed): Promise<Trigger> {
  // GH-2190: a type's wreck loads at its first hit, and this kill is from untouched: wait for every wreck first, or the
  // collapse frames show the building held standing or already swapped by when the file landed.
  const wrecks = JSON.parse((await page.evaluate(WRECKS_READY_SCRIPT)) as string) as { ready: boolean | null };
  const wrecksRefusal = wrecksReadyRefusal(wrecks.ready);
  if (wrecksRefusal !== null) throw new Error(wrecksRefusal);
  const fxBaseMs = await page.evaluate((structure) => {
    const L = (window as unknown as LionsWindow).__lions;
    L.sim.debugDestroyStructure(structure);
    const events = L.sim.tick();
    L.renderer.snapshot();
    L.renderer.onEvents(events);
    return L.renderer.smokeClockMs;
  }, p.structure ?? -1);
  return { ageMs: 0, fxBaseMs };
}

/**
 * Puts a real exchange of fire beside the subject before it is killed, so the
 * blast's own light lands in a `FlashLightManager` pool that is already
 * contending.
 *
 * **Vehicles, not infantry, and that is a measurement rather than a
 * preference.** `data/vfx/fire_small_arms.json` declares no `light` block at
 * all, so a rifle contributes NOTHING to the pool -- a first staging of three
 * `inf_squad` against three `militia_cell` produced a measured `liveCount` of
 * **0** at the instant of the kill. `ifv_namer`'s autocannon
 * (`fire_autocannon`, 90 ms) and `technical`'s HMG (`fire_hmg`, 70 ms) both
 * do. Every type here is in `SANDBOX_KDF`/`SANDBOX_ENEMY`, so their templates
 * are already resolved by the sandbox's own roster-driven mesh plan.
 *
 * **The warm-up is hand-ticked, with no frame presented at all**, for the same
 * arithmetic that makes the hit-stop unphotographable through `step(1)`: each
 * `step(1)` presents a frame worth ~92 ms of FX time, and every flash in
 * `data/vfx/` decays in 70-170 ms, so a warm-up driven that way retires each
 * flash on the very frame after it spawns and can never fill an 8-slot pool.
 * Ticking without presenting lets the flashes accumulate exactly as they do in
 * a real 60 fps fight, where ten ticks span 500 ms of frames rather than nine
 * seconds of them.
 */
export async function stageFirefight(page: import('playwright').Page, p: Placed, notes: string[]): Promise<void> {
  const result = await page.evaluate(
    ([x, y, pairs, gap, ticks, fixed]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const friend = L.sim.unitTypes.findIndex((t) => t.id === 'ifv_namer');
      const foe = L.sim.unitTypes.findIndex((t) => t.id === 'technical');
      if (friend < 0 || foe < 0) throw new Error('ifv_namer/technical missing from this build');
      for (let i = 0; i < pairs; i++) {
        L.sim.spawn(friend, 0, (x - 1) * fixed, (y + 2 + i) * fixed);
        L.sim.spawn(foe, 1, (x - 1 + gap) * fixed, (y + 2 + i) * fixed);
      }
      let peak = 0;
      for (let i = 0; i < ticks; i++) {
        const events = L.sim.tick();
        L.renderer.snapshot();
        L.renderer.onEvents(events);
        if (L.renderer.flashLights.liveCount > peak) peak = L.renderer.flashLights.liveCount;
      }
      // One zero-time frame so the new bodies attach their meshes before the
      // ladder photographs them. Presents nothing and ages nothing.
      L.renderer.frame(1, 0);
      return { flashLive: L.renderer.flashLights.liveCount, peak };
    },
    [p.subject.x, p.subject.y, FIREFIGHT_PAIRS, FIREFIGHT_GAP_TILES, FIREFIGHT_WARMUP_TICKS, FIXED] as const
  );
  console.log(
    `  firefight staged: ${result.flashLive} live flash(es) in the pool at the kill (peak ${result.peak})`
  );
  notes.push(
    `${p.subject.id}: ${result.flashLive} of the 8 flash-pool slots were live at the instant of the kill, ` +
      `peak ${result.peak} during the warm-up (${FIREFIGHT_PAIRS} ifv_namer vs ${FIREFIGHT_PAIRS} technical, ` +
      `${FIREFIGHT_WARMUP_TICKS} hand ticks with no frame presented)`
  );
}

/**
 * Drives the tube to fire for real and returns on the frame the bomb lands.
 *
 * Three stages, and the split matters. Ticking is what gets the round into
 * the air (a `fire` event is a sim event), but each `__lions.step(1)` also
 * paints one frame, so ticking through the whole flight would burn the arc
 * at `lastFrameMs` a tick. So: tick until the shell exists, take the bait
 * off the field, then pump FRAME_MS frames only -- no further ticks -- until
 * `updateFx`'s own `shellHasLanded` drops it, which is the frame
 * `spawnShellImpactFx` runs on. The burst is spawned AFTER the managers step
 * in that same call, so rung zero is a true zero here.
 */
export async function triggerImpact(
  page: import('playwright').Page,
  p: Placed,
  notes: string[]
): Promise<Trigger | null> {
  // A hero subject gets its round up by HAND (a tick, the snapshot, the events, and one 50 ms frame), never through
  // `step(1)`: `step(1)` presents a frame of the latched wall-clock `lastFrameMs` (15.2-17.2 ms measured on the C4
  // "before" set, run to run), so every frame-clock age after it differed between runs. Today's impact subjects keep
  // `step(1)`, exactly as their floors were calibrated.
  const byHand = p.subject.hero !== undefined;
  const fired = await page.evaluate(
    ([shooter, baitId, bx, by, fixed, cap, hand, tickMs]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const idx = L.sim.unitTypes.findIndex((t) => t.id === baitId);
      if (idx < 0) throw new Error(`no unit type "${baitId}" in this build`);
      const bait = L.sim.spawn(idx, 1, bx * fixed, by * fixed);
      let ticks = 0;
      while (L.renderer.shells.length === 0 && ticks < cap) {
        if (hand) {
          const events = L.sim.tick();
          L.renderer.snapshot();
          L.renderer.onEvents(events);
          L.renderer.frame(1, tickMs);
        } else {
          L.step(1);
        }
        ticks++;
      }
      const shell = L.renderer.shells[0];
      // Off the field, not killed: `removeFromPlay` emits `removed`, which
      // the renderer draws as neither a death clip nor a wreck -- so the
      // bomb lands on empty ground, which is what the sheet is about.
      L.sim.removeFromPlay(bait);
      return {
        bait,
        ticks,
        shooterAlive: L.sim.state.alive[shooter] === 1,
        shell: shell === undefined ? null : { kind: shell.kind, tx: shell.tx, ty: shell.ty, duration: shell.duration },
      };
    },
    [p.shooter, p.subject.baitId ?? 'digger_crew', p.subject.x, p.subject.y, FIXED, FIRE_TICK_CAP, byHand, TICK_FRAME_MS] as const
  );
  if (fired.shell === null) {
    notes.push(
      `${p.subject.id} (impact): no round left the tube in ${FIRE_TICK_CAP} ticks ` +
        `(tube alive: ${fired.shooterAlive}) -- subject skipped`
    );
    return null;
  }
  console.log(
    `  ${p.subject.id}: a ${fired.shell.kind} is up after ${fired.ticks} ticks, ` +
      `impacting [${fired.shell.tx.toFixed(2)}, ${fired.shell.ty.toFixed(2)}] in ${fired.shell.duration.toFixed(2)} s`
  );
  // A `simClock` subject flies its round on the SIM clock too -- a tick and a 50 ms frame at a time -- so the
  // sim resolves the round as it comes down, as a running game does (C1: a ragdoll is a death the sim delivers).
  // Today's impact subjects pump frames alone, exactly as they always have.
  const lockstep = p.subject.simClock === true;
  const landed = await page.evaluate(
    ([step, cap, inStep, tickMs]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const r = L.renderer;
      let frames = 0;
      while (r.shells.length > 0 && frames < cap) {
        if (inStep) {
          const events = L.sim.tick();
          r.snapshot();
          r.onEvents(events);
          r.frame(1, tickMs);
        } else {
          r.frame(1, step);
        }
        frames++;
      }
      return { frames, stillUp: r.shells.length, fx: r.smokeClockMs };
    },
    [FRAME_MS, FLIGHT_FRAME_CAP, lockstep, TICK_FRAME_MS] as const
  );
  if (landed.stillUp > 0) {
    notes.push(`${p.subject.id} (impact): the round was still in the air after ${FLIGHT_FRAME_CAP} frames -- subject skipped`);
    return null;
  }
  const flightMs = landed.frames * (lockstep ? TICK_FRAME_MS : FRAME_MS);
  console.log(`  ${p.subject.id}: landed after ${landed.frames} pumped frames (${flightMs} ms of flight)`);
  if (p.subject.followImpact === true) {
    notes.push(
      `${p.subject.id}: aimed at [${p.subject.x}, ${p.subject.y}], landed at [${fired.shell.tx.toFixed(2)}, ` +
        `${fired.shell.ty.toFixed(2)}] after ${flightMs} ms of flight${lockstep ? ' (sim-clock lockstep, a tick per 50 ms frame)' : ''}; ` +
        'the camera follows the landing'
    );
    return { ageMs: 0, fxBaseMs: landed.fx, cameraAt: [fired.shell.tx, fired.shell.ty] };
  }
  return { ageMs: 0, fxBaseMs: landed.fx };
}

/**
 * A hero subject's `volley` (C1's RPG, C3's brew-up): the target is spawned now, on side 1 and DISARMED
 * (`debugDisableFirepower`), and the sim is driven by hand, a tick and three frames at a time, until its event:
 *
 * - `until: 'destroyed'`: the tick the target's own `destroyed` lands -- the shooter's rounds kill it, nothing
 *   else does. Stops BEFORE presenting that tick's frame, so rung zero is a true zero (`handTick`'s reasoning).
 *   The arc of the last PENETRATING `impact` on the target is the killing round's, and it must be `wantArc`, or
 *   the subject is refused: a "rear" kill photographed through the front would be a lie with a caption.
 * - `until: 'landed'`: the shooter's first `fire`, then frames (and ticks, in step) until no bolt or missile is
 *   left in the air, so rung zero is the frame the round comes down.
 *
 * NO NAMED FUNCTION EXPRESSIONS in the evaluate body (see `spawnSubjects`).
 */
export async function triggerVolley(page: import('playwright').Page, p: Placed, notes: string[]): Promise<Trigger | null> {
  const result = await page.evaluate(
    ([row, shooterIds, decoy, fixed, cap, frameMs]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const r = L.renderer as unknown as LionsWindow['__lions']['renderer'] & { missileFx?: { missiles: unknown[] } };
      if (decoy >= 0) L.sim.removeFromPlay(decoy);
      const typeId = row.typeId ?? row.id;
      const target = L.sim.spawn(L.sim.unitTypes.findIndex((t) => t.id === typeId), 1, row.x * fixed, row.y * fixed);
      L.sim.debugDisableFirepower(target);
      let ticks = 0;
      let found = '';
      let lastArc = '';
      let penetrations = 0;
      let fired = false;
      let frames = 0;
      let shots = 0;
      let bounced = 0;
      let casualties = 0;
      const byWeapon: Record<string, number> = {};
      while (ticks < cap && found === '') {
        const events = L.sim.tick() as {
          kind: string;
          tick: number;
          shooter?: number;
          target?: number;
          entity?: number;
          arc?: string;
          penetrated?: boolean;
          weaponId?: string;
        }[];
        ticks++;
        r.snapshot();
        r.onEvents(events);
        for (const e of events) {
          if (e.kind === 'fire' && e.shooter !== undefined && shooterIds.includes(e.shooter)) {
            shots++;
            byWeapon[String(e.weaponId)] = (byWeapon[String(e.weaponId)] ?? 0) + 1;
          }
          if (e.kind === 'impact' && e.target === target && e.penetrated !== true) bounced++;
          if (e.kind === 'impact' && e.target === target && e.penetrated === true) {
            lastArc = String(e.arc);
            penetrations++;
          }
          if ((e.kind === 'manKilled' || e.kind === 'woundedDown') && e.entity !== undefined) casualties++;
        }
        if (row.until === 'destroyed' || row.until === 'killed') {
          const det = events.find((e) => e.kind === 'destroyed' && e.entity === target);
          if (det) {
            found = `destroyed on tick ${det.tick} after ${penetrations} penetration(s), killing arc ${lastArc || 'none'}`;
            if (row.until === 'killed') {
              // The kill tick's own frame: the killing round resolved on this tick, so this is the frame it comes
              // down. Not "until nothing is in the air": with three launchers the other two rockets kept that wait
              // going to its cap, a second past the kill (measured, rung zero 21 frames late on the RPG subject).
              r.frame(1, frameMs * 3);
              found += `, ${shots} shot(s), ${casualties} man down event(s) before it; rung zero is the kill tick's own frame`;
            }
            break;
          }
          r.frame(1, frameMs * 3);
          continue;
        }
        if (!fired && events.some((e) => e.kind === 'fire' && e.shooter !== undefined && shooterIds.includes(e.shooter))) fired = true;
        for (let f = 0; f < 3; f++) {
          r.frame(1, frameMs);
          if (fired) frames++;
          const up = r.bolts.length + (r.missileFx?.missiles.length ?? 0);
          if (fired && up === 0) {
            found = `first round down ${frames} frame(s) of ${frameMs} ms after the fire tick, target ${L.sim.state.alive[target] === 1 ? 'alive' : 'destroyed'}, ${casualties} man down event(s) so far`;
            break;
          }
        }
      }
      const diag = `${shots} shot(s) fired ${JSON.stringify(byWeapon)}, hp ${(L.sim.state as unknown as { hp: Int32Array }).hp[target] / fixed}, ${penetrations} penetration(s), ${bounced} non-penetrating hit(s) (last arc ${lastArc || 'none'}), target alive ${L.sim.state.alive[target] === 1}`;
      return { found, ticks, lastArc, fx: r.smokeClockMs, diag };
    },
    [p.subject, p.shooters ?? [p.shooter], p.decoy ?? -1, FIXED, TRIGGER_TICK_CAP, 50 / 3] as const
  );
  if (result.found === '') {
    notes.push(`${p.subject.id} (volley): no ${p.subject.until} in ${result.ticks} ticks (${result.diag}) -- subject skipped`);
    return null;
  }
  if (p.subject.wantArc !== undefined && result.lastArc !== p.subject.wantArc) {
    const line = `${p.subject.id}: ${result.found} -- wanted the ${p.subject.wantArc} arc; refused`;
    console.error(`  ${line}`);
    notes.push(line);
    arcRefusals.push(p.subject.id);
    return null;
  }
  const line = `${p.subject.id}: ${result.found} after ${result.ticks} hand ticks`;
  console.log(`  ${line}`);
  notes.push(line);
  return { ageMs: 0, fxBaseMs: result.fx };
}

/** Ticks the GH-85 triggers allow while they wait for their event. 60 s. */
export const TRIGGER_TICK_CAP = 1200;
/** One sim tick, as a frame: the 50 ms a 20 Hz tick covers. */
const TICK_FRAME_MS = 50;

/**
 * GH-85: drives the sim, by hand, to the event a `strike`/`aps`/`smoke`/
 * `charge` subject photographs, and returns with rung zero on the frame its
 * effect spawns. See the comment on `BlastMode` for each mode's event.
 *
 * Between ticks it presents ONE 50 ms frame, so a round launched on one tick
 * has flown its tick's worth by the next, as at 20 Hz -- and stops BEFORE
 * presenting the frame of the tick that carries the event, so nothing the
 * event spawned has aged. NO NAMED FUNCTION EXPRESSIONS in the evaluate body
 * (see `spawnSubjects`).
 */
export async function triggerTriggerFx(page: import('playwright').Page, p: Placed, notes: string[]): Promise<Trigger | null> {
  const result = await page.evaluate(
    ([row, friendly, decoy, ownEntity, fixed, cap, tickMs, frameMs]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const r = L.renderer;
      // A kamikaze subject's decoy, parked at `spotterAt`, STAYS: it is the
      // side-0 eye on the target once the munition that was watching it is
      // gone (see `spotterAt`).
      if (decoy >= 0 && !(row.mode === 'kamikaze' && row.spotterAt !== undefined)) L.sim.removeFromPlay(decoy);
      let shooter = friendly;
      let target = ownEntity;
      if (row.mode === 'strike' || row.mode === 'fire' || row.mode === 'charge' || row.mode === 'kamikaze') {
        const hostileId = row.typeId ?? row.id;
        const hostile = L.sim.spawn(L.sim.unitTypes.findIndex((t) => t.id === hostileId), 1, row.x * fixed, row.y * fixed);
        target = hostile;
        // `fire` photographs the MUZZLE alone: its target is a hull the shot
        // does not kill, disarmed so it never answers -- no kill blast, no
        // hit-stop, no return fire in the frame (Task 7 fix round 1).
        if (row.mode === 'fire') L.sim.debugDisableFirepower(hostile);
      } else if (row.mode === 'aps') {
        const launcherId = row.shooterId;
        const hostile = L.sim.spawn(L.sim.unitTypes.findIndex((t) => t.id === launcherId), 1, (row.x + (row.standoffTiles ?? 9)) * fixed, row.y * fixed);
        shooter = hostile;
      } else if (row.mode === 'smoke') {
        const at = row.smokeAt ?? [3, 0];
        L.sim.queueCommand({ kind: 'smoke', ids: [ownEntity], x: (row.x + at[0]) * fixed, y: (row.y + at[1]) * fixed });
      }
      let ticks = 0;
      let found = '';
      let resolveTick = -1;
      let removed = false;
      while (ticks < cap) {
        const events = L.sim.tick() as {
          kind: string;
          tick: number;
          shooter?: number;
          target?: number;
          by?: number;
          entity?: number;
          weaponId?: string;
          penetrated?: boolean;
        }[];
        ticks++;
        r.snapshot();
        r.onEvents(events);
        const now = L.sim.tickCount - 1;
        if (row.mode === 'fire') {
          // Defilade T4: the frame the shooter's gun goes off.
          const shot = events.find((e) => e.kind === 'fire' && e.shooter === shooter);
          if (shot) {
            found = `fire ${shot.weaponId} on tick ${shot.tick}, target ${L.sim.state.alive[target] === 1 ? 'survived' : 'KILLED'}`;
            break;
          }
        } else if (row.mode === 'strike') {
          const hit = events.find(
            (e) => e.kind === 'impact' && e.shooter === shooter && e.target === target && e.penetrated === (row.wantPenetrated === true)
          );
          if (hit) {
            found = `impact ${hit.weaponId} penetrated=${String(hit.penetrated)} on tick ${hit.tick}`;
            break;
          }
        } else if (row.mode === 'aps') {
          if (!removed && events.some((e) => e.kind === 'fire' && e.shooter === shooter)) {
            // Up, and off the field: the round flies on, the hull has no one to shoot.
            L.sim.removeFromPlay(shooter);
            removed = true;
          }
          const aps = events.find((e) => e.kind === 'aps' && e.target === target);
          if (aps) {
            found = `aps on tick ${aps.tick}`;
            break;
          }
        } else if (row.mode === 'smoke') {
          if (events.some((e) => e.kind === 'smokeLaid' && e.by === target)) {
            found = `smokeLaid on tick ${now}`;
            break;
          }
        } else if (row.mode === 'kamikaze') {
          // The detonation, as the renderer reads it: the munition's own
          // `destroyed`, naming its target.
          const det = events.find((e) => e.kind === 'destroyed' && e.by === target && e.entity === shooter);
          if (det) {
            found = `detonation on tick ${det.tick}, target ${L.sim.state.alive[target] === 1 ? 'survived' : 'killed'}`;
            break;
          }
          // A munition that died any other way is not the subject.
          if (L.sim.state.alive[shooter] === 0) break;
        } else if (row.mode === 'charge') {
          if (resolveTick < 0) {
            const shot = events.find((e) => e.kind === 'fire' && e.shooter === shooter && e.weaponId === 'charges');
            if (shot) {
              const dx = (L.sim.state.posX[target] - L.sim.state.posX[shooter]) / fixed;
              const dy = (L.sim.state.posY[target] - L.sim.state.posY[shooter]) / fixed;
              // `demolitionResolveTick`'s arithmetic: n whole ticks, resolving n - 1 after the throw.
              const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.1 - 1e-9));
              resolveTick = shot.tick + n - 1;
            }
          }
          // The overdue sweep fires on the tick AFTER the resolve tick; a miss
          // would have gone off on its own `nearMiss` already.
          if (resolveTick >= 0 && now >= resolveTick + 1) {
            found = `charge thrown, resolved on tick ${resolveTick}, overdue on ${now}`;
            break;
          }
        }
        r.frame(1, tickMs);
      }
      if (found === '') return { found, ticks, fx: r.smokeClockMs, landedFrames: 0 };
      // A strike lands with its round: pump frames until none is in the air.
      let landedFrames = 0;
      if (row.mode === 'strike') {
        while (r.bolts.length > 0 && landedFrames < 600) {
          r.frame(1, frameMs);
          landedFrames++;
        }
      }
      return { found, ticks, fx: r.smokeClockMs, landedFrames };
    },
    [p.subject, p.shooter, p.decoy ?? -1, p.entity, FIXED, TRIGGER_TICK_CAP, TICK_FRAME_MS, FRAME_MS] as const
  );
  if (result.found === '') {
    notes.push(`${p.subject.id} (${p.subject.mode}): no event in ${result.ticks} ticks -- subject skipped`);
    return null;
  }
  if (killedTargetMustSurvive(p.subject, result.found)) {
    const line = `${p.subject.id}: ${result.found} -- the round killed its target, so this is not the shot alone; refused`;
    console.error(`  ${line}`);
    notes.push(line);
    targetKilledRefusals.push(p.subject.id);
    return null;
  }
  const line = `${p.subject.id}: ${result.found} after ${result.ticks} hand ticks` +
    (p.subject.mode === 'strike' ? `, last round down ${result.landedFrames} frame(s) of ${FRAME_MS} ms later` : '');
  console.log(`  ${line}`);
  notes.push(line);
  return { ageMs: 0, fxBaseMs: result.fx };
}

/** A `simClock` subject's ladder step: one hand tick and one 50 ms frame per
 *  50 ms, so an effect dated off sim time (`wreck_smoulder`) advances. */
async function advanceTicks(page: import('playwright').Page, ms: number): Promise<void> {
  await page.evaluate(
    ([total, tickMs]) => {
      const L = (window as unknown as LionsWindow).__lions;
      for (let done = 0; done < total; done += tickMs) {
        const events = L.sim.tick();
        L.renderer.snapshot();
        L.renderer.onEvents(events);
        L.renderer.frame(1, tickMs);
      }
    },
    [ms, TICK_FRAME_MS] as const
  );
}

/**
 * Advances the renderer's own frame clock by `ms`, in FRAME_MS steps with an
 * exact remainder, so the accumulated age lands on the rung and not near it.
 *
 * With `probe`, every pumped frame is then READ rather than recomputed: the
 * hit-stop's own remaining time, the FX clock it may or may not have let
 * through, the flash pool, and the shake's screen-pixel offset at both ends of
 * `main.ts`'s 0.35-2.5 zoom clamp.
 *
 * The zoom sweep is two extra `frame(1, 0)` calls per probed frame. Zero
 * elapsed time, so no clock moves and the sweep cannot contaminate what the
 * next rung photographs -- the same property the toggle A/B's own repaint
 * relies on. It costs two full SwiftShader renders a frame, which is why the
 * probe is declared per subject rather than run on all of them.
 *
 * The offset is measured through the renderer's OWN projection, never
 * re-derived: `threeCamera()` writes the shaken camera into `viewCamera`, and
 * `updateDimetricCamera` sets `position = (cam.x, 0, cam.y) + VIEW_DIRECTION *
 * CAMERA_DISTANCE` -- both terms constant -- so the difference between that
 * position and the same expression for the UNSHAKEN camera is exactly the
 * world-space shake. Projecting that world delta back through `worldToScreen`
 * (which reads the unshaken `this.camera` and so never shakes) turns it into
 * the screen pixels `amplitude_px` is authored in.
 */
async function advanceFrames(
  page: import('playwright').Page,
  ms: number,
  opts: { probe: boolean; sinceMs: number; fxBaseMs: number; viewBase: readonly [number, number] }
): Promise<ProbeSample[]> {
  return page.evaluate(
    ([total, step, probe, sinceMs, fxBaseMs, radiusFloor, zoomHi, zoomLo, baseX, baseZ]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const r = L.renderer;
      const out: {
        requestedMs: number;
        fxAgeMs: number;
        hitStopMs: number;
        px2p5: { dx: number; dy: number };
        px0p35: { dx: number; dy: number };
        flashLive: number;
        blastLightAlive: boolean;
      }[] = [];
      for (let done = 0; done < total; done += step) {
        const dt = Math.min(step, total - done);
        r.frame(1, dt);
        if (!probe) continue;
        const cam = r.camera;
        const held = cam.zoom;
        const shot: { dx: number; dy: number }[] = [];
        // NO NAMED FUNCTION EXPRESSIONS IN A page.evaluate BODY -- see
        // `spawnSubjects`. Hence the loop rather than a `readAt(zoom)` helper.
        for (const z of [zoomHi, zoomLo]) {
          cam.zoom = z;
          r.frame(1, 0);
          const p = r.viewCamera.position;
          // `baseX`/`baseZ` are `VIEW_DIRECTION * CAMERA_DISTANCE`, read once
          // at boot off a frame with no shake live. Whatever is left after
          // subtracting them and the tile-space camera IS the shake.
          const wdx = p.x - cam.x - baseX;
          const wdy = p.z - cam.y - baseZ;
          const s0 = r.worldToScreen(cam.x, cam.y);
          const s1 = r.worldToScreen(cam.x + wdx, cam.y + wdy);
          shot.push({ dx: s1.x - s0.x, dy: s1.y - s0.y });
        }
        cam.zoom = held;
        r.frame(1, 0);
        let blastAlive = false;
        for (const a of r.flashLights.active) if (a.radius >= radiusFloor) blastAlive = true;
        out.push({
          requestedMs: sinceMs + done + dt,
          fxAgeMs: r.smokeClockMs - fxBaseMs,
          hitStopMs: r.hitStop.remainingMs,
          px2p5: shot[0],
          px0p35: shot[1],
          flashLive: r.flashLights.liveCount,
          blastLightAlive: blastAlive,
        });
      }
      return out;
    },
    [
      ms,
      FRAME_MS,
      opts.probe,
      opts.sinceMs,
      opts.fxBaseMs,
      BLAST_LIGHT_RADIUS_FLOOR,
      LADDER_ZOOM,
      MIN_ZOOM,
      opts.viewBase[0],
      opts.viewBase[1],
    ] as const
  );
}

/** The FX age a rung really carries: `smokeClockMs` accumulates exactly the
 *  RAW `dtMs` the burst managers are handed, and a hit-stop withholds that
 *  delta from both at once -- so this is the one honest answer to "how old is
 *  this fireball", and the gap between it and the requested time IS the
 *  freeze. */
async function readFxAge(page: import('playwright').Page, fxBaseMs: number): Promise<number> {
  const now = await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.smokeClockMs);
  return Math.round((now - fxBaseMs) * 100) / 100;
}

/** GH-1785: the FX age AND the hit-stop the renderer still owes, read together off it (`readFxAge` plus `hitStop.remainingMs`). A read, never a
 *  recomputation: the question GH-1785 asks is what age the bloom reading was REALLY taken at. */
async function readFxState(page: import('playwright').Page, fxBaseMs: number): Promise<{ fxAgeMs: number; hitStopMs: number }> {
  const r = await page.evaluate(() => {
    const rr = (window as unknown as LionsWindow).__lions.renderer;
    return { now: rr.smokeClockMs, hitStop: rr.hitStop.remainingMs };
  });
  return { fxAgeMs: Math.round((r.now - fxBaseMs) * 100) / 100, hitStopMs: Math.round(r.hitStop * 100) / 100 };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Frames the camera on a world tile at `zoom`, repaints at ZERO elapsed time
 *  so no clock moves, and reports where the tile landed on screen. */
async function frameAt(
  page: import('playwright').Page,
  wx: number,
  wy: number,
  zoom: number
): Promise<{ screenX: number; screenY: number; tick: number }> {
  return page.evaluate(
    ([x, y, z]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const c = L.renderer.camera;
      c.x = x;
      c.y = y;
      c.zoom = z;
      L.renderer.frame(1, 0);
      const screen = L.renderer.worldToScreen(x, y);
      return { screenX: screen.x, screenY: screen.y, tick: L.sim.tickCount };
    },
    [wx, wy, zoom] as const
  );
}

/** One rung: the establishing still at rung zero, then the cropped ladder
 *  frame. Returns the ladder crop's rect, which the toggle A/B re-photographs
 *  through. */
async function shoot(
  page: import('playwright').Page,
  subject: BlastSubject,
  ms: number,
  ageMs: number,
  fxAgeMs: number,
  label: string,
  out: string,
  cells: SheetCell[]
): Promise<Rect> {
  const push = (zoom: number, file: string, tick: number): void => {
    const cell: SheetCell = { subject: subject.id, mode: subject.mode, ms, zoom, tick, file, fxAgeMs };
    if (Math.abs(ageMs - ms) > 0.5) cell.ageMs = Math.round(ageMs * 100) / 100;
    cells.push(cell);
  };
  if (ms === 0) {
    const est = await frameAt(page, ...cameraTileOf(subject), ESTABLISH_ZOOM);
    const file = `${subject.id}-${subject.mode}-establish-${label}-z${ESTABLISH_ZOOM}.png`;
    await page.screenshot({ path: path.join(out, file) });
    push(ESTABLISH_ZOOM, file, est.tick);
    console.log(`  saved ${file}`);
  }
  const state = await frameAt(page, ...cameraTileOf(subject), subject.ladderZoom ?? LADDER_ZOOM);
  const rect: Rect = {
    x: Math.min(Math.max(0, state.screenX - CLOSE_CROP.width / 2), VIEWPORT.width - CLOSE_CROP.width),
    y: Math.min(
      Math.max(0, state.screenY - CLOSE_CROP.height / 2 - CLOSE_CROP_LIFT_PX),
      VIEWPORT.height - CLOSE_CROP.height
    ),
    w: CLOSE_CROP.width,
    h: CLOSE_CROP.height,
  };
  const file = `${subject.id}-${subject.mode}-${String(ms).padStart(5, '0')}ms-${label}-z${(subject.ladderZoom ?? LADDER_ZOOM)}.png`;
  await page.screenshot({
    path: path.join(out, file),
    clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
  });
  push(subject.ladderZoom ?? LADDER_ZOOM, file, state.tick);
  return rect;
}

/** `shoot`'s framing half, with no photograph: what `--toggles-only` needs to
 *  put the camera exactly where the ladder would have had it before the toggle
 *  A/B runs. Zero elapsed time, so it moves no clock -- the frame the toggles
 *  are taken on is the same frame either way. */
async function frameCrop(page: import('playwright').Page, subject: BlastSubject): Promise<Rect> {
  const state = await frameAt(page, ...cameraTileOf(subject), subject.ladderZoom ?? LADDER_ZOOM);
  return {
    x: Math.min(Math.max(0, state.screenX - CLOSE_CROP.width / 2), VIEWPORT.width - CLOSE_CROP.width),
    y: Math.min(
      Math.max(0, state.screenY - CLOSE_CROP.height / 2 - CLOSE_CROP_LIFT_PX),
      VIEWPORT.height - CLOSE_CROP.height
    ),
    w: CLOSE_CROP.width,
    h: CLOSE_CROP.height,
  };
}

/**
 * R-M: the reference-free half. Hide the layer, repaint at ZERO elapsed
 * presentation time so every clock reads the same, capture, compare. It
 * never asks what the frame looks like -- only whether removing the layer
 * changes it -- which is why it can vote on a runner with no blessed
 * baseline.
 *
 * The control comes first, for the reason `three-baseline-gate.ts` makes it
 * a gated check of its own: if a zero-time repaint moves pixels, the scene
 * is drifting between photographs and every delta below is measuring the
 * drift too.
 */
async function runLayerToggles(
  page: import('playwright').Page,
  subject: BlastSubject,
  layers: readonly string[],
  label: string,
  out: string,
  rect: Rect,
  readings: LayerReading[],
  api: {
    REPAINT_SCRIPT: string;
    layerToggleScript: (layer: string, visible: boolean) => string;
    computeDiff: (
      a: string,
      b: string,
      opts?: { outDir?: string; threshold?: number; diffFileName?: string }
    ) => { diffPixels: number; meanAbsChannelDelta: number };
  }
): Promise<void> {
  const dir = path.join(out, 'toggles');
  fs.mkdirSync(dir, { recursive: true });
  const clip = { x: rect.x, y: rect.y, width: rect.w, height: rect.h };
  // Named per LAYER GROUP, because the two layers are now photographed at
  // different rungs and one `-shown-` file would be overwritten by the second.
  const tag = layers.join('+');
  const shown = path.join(dir, `${subject.id}-${tag}-shown-${label}.png`);
  // The reference photograph is taken only once the scene holds STILL under
  // a zero-time repaint: repaint and photograph until two consecutive
  // photographs agree (Task 7 fix round 1), and the last comparison is this
  // rung's CONTROL. Measured on `collapse_house` at 600 ms in
  // `--toggles-only`: a photograph taken straight after the pumped ladder
  // drew the collapsing house differently from every later repaint (3732 px
  // / 1.4067, the same on four runs, and a second immediate repaint did not
  // settle it), because something in the house arrives on the WALL clock --
  // the `flipbook` A/B, over a frame where `FlipbookFx.written` was 0, was
  // measuring the house. A zero-time repaint advances no FX clock, so waiting
  // between repaints costs the rung nothing. The gate's own repaint control
  // (`three-baseline-gate.ts`) exists for the same reason.
  await page.evaluate(api.REPAINT_SCRIPT);
  await page.screenshot({ path: shown, clip });
  const control = path.join(dir, `${subject.id}-${tag}-control-${label}.png`);
  let drift = { diffPixels: 0, meanAbsChannelDelta: 0 };
  for (let attempt = 1; attempt <= STILL_ATTEMPTS; attempt++) {
    await page.waitForTimeout(STILL_WAIT_MS);
    await page.evaluate(api.REPAINT_SCRIPT);
    await page.screenshot({ path: control, clip });
    drift = api.computeDiff(shown, control, { outDir: dir, diffFileName: `${subject.id}-${tag}-control-diff.png` });
    if (drift.diffPixels === 0 && drift.meanAbsChannelDelta === 0) break;
    console.log(`  ${subject.id} [${tag}]: repaint ${attempt} moved ${drift.diffPixels} px / ${drift.meanAbsChannelDelta.toFixed(4)}; waiting for a still scene`);
    fs.copyFileSync(control, shown);
  }
  // A scene that never holds perfectly still is judged by what its drift
  // could FAKE: a reading is refused for a layer whose floor the drift alone
  // would clear (a voter could pass on drift, an abstainer fail on it). A
  // drift under every floor is reported and the A/B runs. Measured: on
  // `scorch_qarn_shoulder` at 600 ms the frame never stops moving -- 0-17 px
  // / 0.0049-0.0188 between consecutive zero-time repaints, three runs --
  // against a flipbook reading of 34000+ px and floors of 2000+ px.
  const contaminated = new Set(layers.filter((l) => layerVerdict(l, drift).ok));
  if (drift.diffPixels > 0 || drift.meanAbsChannelDelta > 0) {
    console.log(
      `  ${subject.id} [${tag}]: scene still moving ${drift.diffPixels} px / ${drift.meanAbsChannelDelta.toFixed(4)} ` +
        `between repaints; ${contaminated.size > 0 ? `clears the floor of ${[...contaminated].join(', ')} by itself` : 'under every floor'}`
    );
  }
  for (const layer of contaminated) {
    readings.push({
      subject: subject.id,
      layer,
      available: true,
      diffPixels: drift.diffPixels,
      meanAbsChannelDelta: drift.meanAbsChannelDelta,
      over: false,
      voted: subjectVotesOn(subject, layer),
      ok: false,
      note: `repaint control moved ${drift.diffPixels} px / ${drift.meanAbsChannelDelta.toFixed(4)}, enough to clear this floor by itself: not a measurement`,
    });
  }
  for (const layer of layers.filter((l) => !contaminated.has(l))) {
    const hidden = path.join(dir, `${subject.id}-${layer}-hidden-${label}.png`);
    try {
      await page.evaluate(api.layerToggleScript(layer, false));
      await page.screenshot({ path: hidden, clip });
      await page.evaluate(api.layerToggleScript(layer, true));
      const d = api.computeDiff(shown, hidden, { outDir: dir, diffFileName: `${subject.id}-${layer}-diff.png` });
      const verdict = layerVerdict(layer, d);
      const ceiling = subject.ceilings?.[layer];
      if (ceiling !== undefined) {
        const cv = ceilingVerdict(ceiling, d);
        readings.push({
          subject: subject.id,
          layer,
          available: true,
          diffPixels: d.diffPixels,
          meanAbsChannelDelta: d.meanAbsChannelDelta,
          over: false,
          voted: true,
          ok: cv.ok,
          note: cv.ok
            ? `NEGATIVE witness, under its ceiling (${ceiling.maxDiffPixels} px / ${ceiling.maxMeanAbsChannelDelta})`
            : `OVER CEILING: ${cv.reasons.join('; ')} -- something HDR is alive here that should not be`,
        });
        console.log(
          `  toggle "${layer}" on ${subject.id}: ${d.diffPixels} px / ${d.meanAbsChannelDelta.toFixed(4)}` +
            ` -- negative witness ${cv.ok ? 'PASS' : `FAIL (${cv.reasons.join('; ')})`}`
        );
        continue;
      }
      const voted = subjectVotesOn(subject, layer);
      const ok = readingAccepted(voted, verdict.ok);
      readings.push({
        subject: subject.id,
        layer,
        available: true,
        diffPixels: d.diffPixels,
        meanAbsChannelDelta: d.meanAbsChannelDelta,
        over: verdict.ok,
        voted,
        ok,
        note: !voted
          ? verdict.ok
            ? 'ABSTAINS but clears its floor -- delete the exemption on this subject'
            : `abstains (recorded, not voting): ${verdict.reasons.join('; ')}`
          : verdict.ok
            ? 'hidden, repainted at zero elapsed time, compared -- over floor'
            : `BELOW FLOOR: ${verdict.reasons.join('; ')}`,
      });
      console.log(
        `  toggle "${layer}" on ${subject.id}: ${d.diffPixels} px / ${d.meanAbsChannelDelta.toFixed(4)}` +
          ` -- ${voted ? '' : 'abstain, '}${ok ? 'PASS' : `FAIL (${verdict.reasons.join('; ') || 'clears its floor'})`}`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      readings.push({
        subject: subject.id,
        layer,
        available: false,
        diffPixels: 0,
        meanAbsChannelDelta: 0,
        over: false,
        voted: subjectVotesOn(subject, layer),
        // A FAILURE, not a note. This is exactly what the before-set reported
        // six times over, and it was the right reading THEN because neither
        // layer existed yet; a name in `LAYER_FLOORS` that the renderer can no
        // longer resolve is now the most serious thing this harness can find,
        // and reporting it as an absence the way the before-set did would
        // reintroduce the silence the floors exist to break.
        ok: false,
        note: `layer absent: ${message.split('\n')[0]}`,
      });
      console.log(`  toggle "${layer}" on ${subject.id}: not available -- ${message.split('\n')[0]}`);
    }
  }
}

function writeIndex(
  out: string,
  label: string,
  cells: readonly SheetCell[],
  notes: readonly string[],
  layers: readonly LayerReading[],
  probes: Readonly<Record<string, readonly ProbeSample[]>>,
  conditions: { gl: string; stepJumpMs: number; port: number; togglesOnly: boolean; settleMs: number; subjects: readonly BlastSubject[] }
): void {
  const machine = `${process.platform}-${process.arch}, node ${process.version}`;
  const condLines = [
    ``,
    `## Capture conditions`,
    ``,
    `Every number in this sheet was taken under exactly these, and none of them is a default`,
    `left unexamined -- a first golden-diff run once read 6.5x high purely from screenshot`,
    `downscaling and a font-load race.`,
    ``,
    `- machine: ${machine}`,
    `- GL backend: ${mdSafe(conditions.gl)}`,
    `- viewport: ${VIEWPORT.width}x${VIEWPORT.height}, deviceScaleFactor ${COND.dpr}, headless chromium`,
    ...(COND.quality === null ? [] : [`- render preset: \`${COND.quality}\`, seeded through \`musicOffInitScript\` (${conditionsLine(COND)})`]),
    `- map: \`beit_sahwan_outskirts\` sandbox, \`&renderer=three\`, dev server on :${conditions.port}`,
    `- zooms: ${ESTABLISH_ZOOM} establishing still (full frame), ${LADDER_ZOOM} ladder`,
    `  (${CLOSE_CROP.width}x${CLOSE_CROP.height} crop, lifted ${CLOSE_CROP_LIFT_PX} px)`,
    `- frame loop: frozen (FREEZE_FRAME_LOOP_SCRIPT); every ladder frame pumped by hand at ${FRAME_MS} ms`,
    `- \`step(1)\` frame jump: ${conditions.stepJumpMs.toFixed(2)} ms, measured at boot (see the module header)`,
    `- settle before the freeze: until ${SETTLE_STEADY_FRAMES} consecutive frames <= ` +
      `${SETTLE_STEADY_MAX_FRAME_MS} ms at ${SETTLE_VIEWPORT.width}x${SETTLE_VIEWPORT.height}, ceiling ` +
      `${conditions.settleMs} ms` +
      (conditions.settleMs === SETTLE_TIMEOUT_MS ? ' (the default)' : ` (\`--settle-ms\`; the default is ${SETTLE_TIMEOUT_MS})`) +
      ' -- per-group frames in the notes',
    `- mode: ${conditions.togglesOnly ? '`--toggles-only` (calibration: no ladder photographed)' : 'full ladder'}`,
  ];
  const layerLines = [
    ``,
    `## Layer toggles (R-M)`,
    ``,
    `A zero is a FAILURE here, not a note: a layer that resolves to no objects`,
    `produces a zero delta, and a check that passed on zero would read a deleted`,
    `layer as a healthy one. Floors are a third of the measured signal.`,
    ``,
    `| subject | layer | available | votes | verdict | diff px | mean abs channel delta | rung (ms) | FX age (ms) | hit-stop left (ms) | step jump (ms) | note |`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|`,
    ...layers.map(
      (l) =>
        `| \`${l.subject}\` | \`${l.layer}\` | ${l.available ? 'yes' : 'no'} | ` +
        `${l.voted ? 'yes' : 'abstains'} | ${l.ok ? 'PASS' : 'FAIL'} | ` +
        `${l.diffPixels} | ${l.meanAbsChannelDelta.toFixed(4)} | ` +
        `${l.rungMs ?? ''} | ${l.fxAgeMs?.toFixed(2) ?? ''} | ${l.hitStopMs?.toFixed(2) ?? ''} | ${l.stepJumpMs?.toFixed(2) ?? ''} | ${l.note} |`
    ),
    ``,
    `Floors in force:`,
    ``,
    ...Object.entries(LAYER_FLOORS).map(([layer, f]) => floorLine(layer, f)),
  ];
  const probeLines =
    Object.keys(probes).length === 0
      ? []
      : [
          ``,
          `## Per-frame probe`,
          ``,
          `Read off the renderer after each pumped frame, never recomputed. \`requested\` is`,
          `wall-clock frame time since the trigger and \`FX age\` is what the clock actually`,
          `took: the gap between them IS the hit-stop. The two pixel columns are the shake's`,
          `own screen offset at both ends of the 0.35-2.5 zoom clamp, measured through the`,
          `renderer's own projection -- they are supposed to AGREE.`,
          ...Object.entries(probes).flatMap(([subject, samples]) => [
            ``,
            `### \`${subject}\``,
            ``,
            `| requested (ms) | FX age (ms) | hit-stop left (ms) | shake px @2.5 | shake px @0.35 | flashes live | blast light |`,
            `|---|---|---|---|---|---|---|`,
            ...samples.map(
              (s) =>
                `| ${s.requestedMs} | ${s.fxAgeMs.toFixed(1)} | ${s.hitStopMs.toFixed(1)} | ` +
                `${Math.hypot(s.px2p5.dx, s.px2p5.dy).toFixed(3)} | ` +
                `${Math.hypot(s.px0p35.dx, s.px0p35.dy).toFixed(3)} | ${s.flashLive} | ` +
                `${s.blastLightAlive ? 'yes' : 'no'} |`
            ),
          ]),
        ];
  const noteLines = notes.length > 0 ? [``, `## Notes`, ``, ...notes.map((n) => `- ${n}`)] : [];
  const md =
    sheetIndex(label, cells) + [...condLines, ...layerLines, ...probeLines, ...noteLines].join('\n') + '\n';
  fs.writeFileSync(path.join(out, 'sheet.md'), md);
  fs.writeFileSync(
    path.join(out, 'sheet.json'),
    JSON.stringify(
      {
        label,
        conditions: {
          machine,
          gl: conditions.gl,
          viewport: VIEWPORT,
          deviceScaleFactor: COND.dpr,
          ...(COND.quality === null ? {} : { quality: COND.quality }),
          map: DEFAULT_MAP,
          maps: [...new Set(conditions.subjects.map((s) => s.map ?? DEFAULT_MAP))],
          renderer: 'three',
          port: conditions.port,
          establishZoom: ESTABLISH_ZOOM,
          ladderZoom: LADDER_ZOOM,
          minZoom: MIN_ZOOM,
          crop: CLOSE_CROP,
          frameMs: FRAME_MS,
          stepJumpMs: conditions.stepJumpMs,
          togglesOnly: conditions.togglesOnly,
          settleTimeoutMs: conditions.settleMs,
          settleSteadyFrames: SETTLE_STEADY_FRAMES,
          settleSteadyMaxFrameMs: SETTLE_STEADY_MAX_FRAME_MS,
          sampleMs: SAMPLE_MS,
        },
        subjects: conditions.subjects,
        floors: LAYER_FLOORS,
        cells,
        layers,
        probes,
        notes,
      },
      null,
      2
    ) + '\n'
  );
  console.log(`index at ${path.join(out, 'sheet.md')} (${cells.length} frames)`);
}

/** Keeps a driver string that may contain a pipe out of a markdown table.
 *  `readUnmaskedRenderer` really does return one: "ANGLE (Google, Vulkan
 *  1.3.0 (SwiftShader Device ...))". */
function mdSafe(s: string): string {
  return s.replace(/\|/g, '/');
}

// Only when run as a script. The spec imports this module for its pure half,
// and a module that boots a browser on import would make `pnpm test` start a
// dev server.
const invokedDirectly =
  isMain(import.meta.url, process.argv[1]);
if (invokedDirectly) {
  main().then(
    // `process.exitCode`, not a hard 0. A run whose toggle readings fell below
    // their floors has already set it, and forcing 0 here would have made the
    // whole R-M half of this harness a green-ticking no-op -- the exact shape
    // `visual-baseline-bless`'s `git diff --quiet` guard had.
    () => process.exit(process.exitCode ?? 0),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    }
  );
}
