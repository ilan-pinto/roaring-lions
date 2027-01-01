// Headless mission playtests: each Beit Sahwan mission must be winnable by a
// sensible scripted plan inside its time budget. Run: tsx src/backtest/playtest.ts

import {
  Sim,
  fx,
  TICKS_PER_SECOND,
  unlockReason,
  starsEarned,
  type LedgerData,
  type MissionResult,
  type Stars,
  type UnitTypeJson,
} from '@lions/sim';
import {
  BRANCHES_OPEN,
  applyUpgrades,
  creditBounds,
  maxPicks,
  maxTiers,
  units,
  world,
  type UpgradableUnit,
} from '@lions/data';
import { branchTwoMaxTierLabel } from './pinned-only';
import { missions } from '@lions/data/content';
// `tools` importing a pure module out of `packages/app` is the established
// pattern (`tools/src/meshes/gait-pass.ts` imports `RIGGED_UNIT_MESHES` from
// `packages/app/src/mesh-catalogue` the same way): `roster-cap.ts` is the one
// public source of `ROSTER_CAP`, imported here (Task 2), by the split (Task
// 4), by the brigade sentence (Task 6) and by `deployRosterView` when it
// exists (R-12).
import { ROSTER_CAP } from '../../../packages/app/src/roster-cap';
// GH-330: the two-campaign walk goes through the app's REAL account functions and
// open-mission guard, not a re-implementation, so the harness and the debrief
// cannot disagree about what a second campaign pays.
import { emptyAccount, startCampaign, type BrigadeAccount } from '../../../packages/app/src/brigade-account';
import { parseWorld } from '../../../packages/app/src/campaign';
import { payVictory } from '../../../packages/app/src/campaign-pay';
import { stagedUnit } from './e5-probes';
import { NINE } from './special-units-probes';
import { aloneAtMax, judge as judgeTracks, orphanExemptions, trackChecks, tracksOf } from './bought-tracks';
import { challengeReadingOn, challengeRun, currentPosture, registeredUnits, run as runPlan, runLog, type Plan, missionStars, missionCredits, missionMinutes, missionRoe, missionRosterOut, missionPopulation, maxTierProbes } from './playtest-run';
import { censusViolations, populationLine } from './population-census';
import { passiveAcrossSeeds, drainPassiveSweeps, controlIntel, SWEEP_SEEDS } from './passive-sweep';
import { reportIntel, seedsNotSpent } from './intel-gate';
import { bankedOver, bankingBoundFailure, bankingLine } from './banking';
import { Picture, living } from './player-picture';
import { PLAN_CHILD, startPlanSweep, drainPlanSweeps, reportToParent, type GateRecord } from './plan-sweep';
import { wadiHalam1Plan, wadiHalam2Plan, wadiHalam3Plan, wadiHalam4Plan, wadiHalam5Plan } from './plans/wadi_halam';
import { firstLightPlan, wholePicturePlan } from './plans/beit_sahwan';
import { challengePlanLabel } from './challenge-reading';
import { EIN_QASAB_PLANS } from './plans/ein_qasab';
import { QASR_LIWAN_PLANS } from './plans/qasr_liwan';
import { BIR_TARSHA_PLANS } from './plans/bir_tarsha';
import { JURF_NADI_PLANS } from './plans/jurf_nadi';
import { MINA_SAHIL_PLANS } from './plans/mina_sahil';
import { playOrderOf } from './play-order';
import { telMarum3Plan } from './plans/tel_marum';
import { kr4Plan } from './plans/khan_rafid_4';
import { uz2Plan } from './plans/umm_zeitoun';
import { forwardCampPlan, FORWARD_CAMP_SPECS } from './plans/forward_camp';
import {
  barrierLinePlan,
  barrierLineVerdict,
  BARRIER_LINE_LOSS_EXEMPT,
  BARRIER_LINE_SPECS,
  laterLineLabel,
  LATER_LINE_SPECS,
  type BarrierLineSeed,
} from './plans/barrier_line';

// GH-73 (B3): the eight missions that offer barrier works each get a second run of their winning plan with a sandbag line
// built first (`plans/barrier_line.ts`). `run` remembers each one's FIRST winning run (the plan and the ledger it was played on)
// so the line run below replays exactly that, with no plan body copied; every call still goes through `runPlan` unchanged.
const lineBases = new Map<string, { plan: Plan; ledger: Parameters<typeof runPlan>[2] }>();
function run(...args: Parameters<typeof runPlan>): ReturnType<typeof runPlan> {
  const [id, plan, ledger, expect = 'victory', label = id] = args;
  const lined = BARRIER_LINE_SPECS[id] !== undefined || LATER_LINE_SPECS.some((l) => l.mission === id);
  if (expect === 'victory' && label === id && lined && !lineBases.has(id)) lineBases.set(id, { plan, ledger });
  return runPlan(...args);
}
import { countBeams, remetzReport } from './plans/e6-remetz';


/**
 * F1 / ruling R2(b): the six `upgrades_to` sites (`data/campaign/special_units/design.md`
 * §3-5) are exercised elsewhere in this file only with the gate CLOSED -- every chained
 * `led…` ledger this harness threads together stays far below all three star gates (12,
 * 30, 44; see the GATES table and the `missionOrder` walk at the bottom of this file), so
 * `resolveUpgrades` never fires against real mission JSON anywhere CI can see. `gateLedger`
 * builds a synthetic `campaign.mission_results` ledger of `entries` two-star placeholder
 * missions merged over `base`, keyed `synthetic_<n>` -- never a real mission id, so nothing
 * downstream (`starsEarned`, the debrief, a save file) could ever mistake one for a played
 * mission. The six probes below each mission's own winning-plan run pass `gateLedger({}, 6)`
 * (12 stars) to open `breach_team` (`stars_min` 12), `gateLedger(<ledger>, 15)` (30 stars) to
 * open `scout_shachaf` (30), and `gateLedger(<ledger>, 22)` (44 stars) to open `apc_kipod`
 * (44) -- the same three entry counts the measured optimal-play ladder itself reaches at
 * missions 6/15/22 of `world.json`'s flattened order, landing at 12/31/45 cumulative stars
 * (margins 0/1/1 over the three gates -- see the `GATES` loop's own printed lines). Each
 * probe's `label` is distinct from the mission id (`'<id> (gate open)'`), so the `label ===
 * id` guard above never lets a probe overwrite that mission's real `missionStars` entry and
 * the GATES ladder stays exactly as measured. A red gate probe here means a star moved
 * somewhere on the ladder -- read it that way, never as "widen the gate".
 */
function gateLedger(base: LedgerData, entries: number): LedgerData {
  const results: Record<string, MissionResult> = {};
  for (let n = 0; n < entries; n++) results[`synthetic_${n}`] = { stars: 2, roe: 100, ticks: 1, lost: 0 };
  return {
    ...base,
    'campaign.mission_results': {
      ...(base['campaign.mission_results'] as Record<string, MissionResult> | undefined),
      ...results,
    },
  };
}

const M = (x: number, y: number) => ({ x: fx.from(x), y: fx.from(y) });

// The winning plans' seed sweep starts first, so its children run beside the ladder below.
startPlanSweep();

// 0 — First Light: hold the compound and run two families in with the jeep.
//
// GH-345 cut this mission to its two problems (spec 2026-10-02 §c): hold the
// yard until relief, and bring two families inside before the ring closes.
// Gone with the cut: the dock and its logistics/intel (the dock first appears
// in Mission II now), the mortar crew and every paramotor, the forward
// section and its `hold_outpost`, the `hold_compound` secondary, the sniper,
// mortar and demo teams, and the out-of-play clinic zone. The section starts
// inside the wire at [21,18] -- the tile this plan used to withdraw it to.
//
// The compound is at the middle of the map with a gate on each face, and the
// attackers converge on it from all eight edges. Two things this plan does
// deliberately:
//
// - every defender but the two vehicles stays where it is. They start spread
//   across the yard with firing positions covering each gate, and a wall they
//   can shoot over, so there is nothing to reposition toward -- and a unit
//   under orders is a unit that might walk into its own gateway and cork it.
// - the jeep runs the western villages, out and back through the west gate,
//   and the APC covers the south-western one. Shepherding is a four-tile
//   proximity brush rather than an escort: the families walk themselves in
//   once touched, so speed is the whole trick and numbers only add
//   casualties.
//
// There is nothing to buy any more: the requestBuild loop that spent the
// corridor is gone with the corridor.
//
// Control: the premise is catastrophe. A player who gives no orders at all must
// LOSE -- if the compound holds itself, the breach is not a breach. It loses on
// `evac_settlements`, the one deadline that can fail, which is what the cut
// kept it for.
//
// Held on thirty seeds, not one (`SWEEP_SEEDS`). On 424242 alone it was green
// while seeds 4 and 10 WON: a family breaks for the compound under fire as well
// as at a soldier's elbow, and the body standing nearest the wall in three of
// the four villages (x 15.0 north-west, 14.0 south-west, 35.5 south-east) sat
// inside the near-miss splash of the wall's own firefights. Two of those
// leaking on one seed was a free win. The villages now stand two tiles further
// out (`fl_ladder.ts` has the before/after ladder).
passiveAcrossSeeds('beit_sahwan_breach', 'beit_sahwan_breach (passive control)', 'defeat');

// GH-707, the lead's ruling 2 (26 Oct): First Light fields one Nemala medic team on loan (L-1) and the
// map's `wounded_evac` marker, so rescue is taught in play. The plan gives the medic no order: it works
// by itself. This is the check that CI exercises rescue at all -- a treatment (`woundStabilised`) and a
// delivery (`woundEvacuated`, side 0) on the 424242 run. Falsified 26 Oct by making `stepMedics` return
// at once: both counts read 0 and the two lines below went red.
const breachRescue = { stabilised: 0, evacuated: 0 };
const led0 = run('beit_sahwan_breach', firstLightPlan, {}, 'victory', 'beit_sahwan_breach', 2, 'inf_medic_squad', new Set(), undefined, undefined, undefined, [], (evs) => {
  for (const e of evs) {
    if (e.kind === 'woundStabilised') breachRescue.stabilised++;
    else if (e.kind === 'woundEvacuated' && e.side === 0) breachRescue.evacuated++;
  }
});
console.log(`beit_sahwan_breach: rescue — ${breachRescue.stabilised} treated, ${breachRescue.evacuated} carried out`);
if (breachRescue.stabilised < 1 || breachRescue.evacuated < 1) {
  console.error(`beit_sahwan_breach: FAILED — the medic team should treat and carry out at least one wounded man (treated ${breachRescue.stabilised}, carried out ${breachRescue.evacuated})`);
  process.exitCode = 1;
}

// #540: the time limit's witnesses on shipped data. Beit Sahwan I's one primary is a `locate` and
// Beit Sahwan III's are `eliminate_hvt` and `capture`: none can fail, so with no orders both ran
// STUCK at the 20-minute cap on all 30 seeds (measured 13 Oct at ff9d0c8f, force alive throughout).
// With the limit both must lose BY it, `withdrawn`, on every seed. `{}` ledger, as measured.
passiveAcrossSeeds('beit_sahwan_1_recon', 'beit_sahwan_1_recon (no orders)', 'withdrawn');
passiveAcrossSeeds('beit_sahwan_3_clearance', 'beit_sahwan_3_clearance (no orders)', 'withdrawn');

// I — Recon: scouts screen forward on the berm and observe; the drone tours
// a standoff line and re-tours until the picture is built.
const led1 = run('beit_sahwan_1_recon', (sim, _rt, ids, at) => {
  const drone = ids('recon_drone');
  const screen = [
    ...ids('apc_eitan'),
    ...ids('mbt_lavi'),
    ...ids('ifv_namer'),
    ...ids('inf_squad'),
    ...ids('at_team'),
  ];
  at(0, () => {
    sim.queueCommand({ kind: 'move', ids: drone, ...M(21, 8) });
  });
  // hvt_seen (carrying secondary): bs_hvt_atgm sits at the map's east edge
  // (38.5,22.5), and the direct bearing from the drone's local-recon standoff
  // passes within ~2 tiles of bs_cell_north_east -- a rifle garrison
  // (small_arms, can_target air) close enough to spring an instant kill on a
  // 120-hp, unarmoured drone, measured. Once the local recon at (21,8) is
  // done (track_north -- find_the_column -- identifies at ~17s), two legs
  // send it east along y=8 first, clearing north_east by 7+ tiles, then south
  // at x=40 to the ATGM's own longitude: the whole transit stays outside
  // every garrison's engagement envelope.
  at(18, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(40, 8) }));
  at(24, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(40, 22) }));
  // The screen holds at its start line rather than advancing at t=0. A real
  // player who wants the HVT photo does not spend the same six-count
  // `picture` on a faster-sighted screen before the drone gets there --
  // measured, the screen's own attackMove into (16,22) plus its upgraded
  // max-tier sensors let apc_eitan identify bs_ambush_market_lane on its own
  // sight alone at ~23s, which used to close `picture` before the drone ever
  // reached the ATGM. Holding for 32s (the drone identifies the ATGM at
  // ~30.4s, both tiers) costs nothing: `picture`'s own count of 6 is already
  // satisfied by the drone's own route -- both `hunters` technicals converge
  // on the player's start the moment first_contact fires and cross its
  // outbound leg, then north_block, track_north and the ATGM itself complete
  // the six -- so the screen advancing at all is flavour once this is
  // reached, not a requirement. Robust from t=26 through the screen never
  // advancing at all (tested to t=9999) at both tiers; 32 leaves margin on
  // both sides rather than sitting on the edge.
  at(32, () => sim.queueCommand({ kind: 'attackMove', ids: screen, ...M(16, 22) }));
  at(60, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(21, 30) }));
  at(150, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(26, 40) }));
  // Recon in force: the screen advances and fights for the rest of the
  // picture — firing multiplies signature, contacts identify fast.
  at(240, () => sim.queueCommand({ kind: 'attackMove', ids: screen, ...M(22, 24) }));
  at(300, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(30, 18) }));
  at(480, () => sim.queueCommand({ kind: 'attackMove', ids: screen, ...M(27, 20) }));
}, led0, 'victory', 'beit_sahwan_1_recon', 3);

// GH-1395 slice 2 (C6/C7, design §8): Whole Picture's gated challenge plan. Played with the challenge's amendments on
// (`challengeRun`: no drone) from First Light's ledger, as the plain plan is, and NOT chained: nothing after reads its
// ledger, and its label is not the mission id, so `missionStars`, `missionCredits` and both ladders never see it. The
// 30-seed sweep holds it twice (`plan-sweep.ts`): it must win on every seed, and beat the challenge on every seed. It
// plays at Standard only: the posture ladder and the report-only challenge children skip it (the challenge is closed on
// Easier, and the challenge children amend every run already). Falsified 18 Nov by putting `carries_all` back beside
// `objective_done` (both carried secondaries): the plan never identifies the track, so it missed on 30 of 30 seeds, red.
if (currentPosture() === 'standard' && !challengeReadingOn()) {
  challengeRun(() => run('beit_sahwan_1_recon', wholePicturePlan, led0, 'victory', challengePlanLabel('beit_sahwan_1_recon', 'whole_picture'), 2));
}

// II — Foothold: dig in on the assembly area, buy a squad when affordable.
// GH-382 moved it onto beit_sahwan_2 (the western terraces): the plan is unchanged -- the whole force
// attack-moves to (8,23), the crest of the top terrace behind the wall, and a squad is bought at 120 s.
// Measured over 12 seeds, VICTORY 12/12 in 5.7 min (before: 12/12 in 5.9), ROE 100, stars 2.
const led2 = run(
  'beit_sahwan_2_foothold',
  (sim, rt, _ids, at) => {
    at(1, () => {
      const all: number[] = [];
      for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 0) all.push(i);
      sim.queueCommand({ kind: 'attackMove', ids: all, ...M(8, 23) });
    });
    at(120, () => void rt.requestBuild('inf_squad'));
  },
  led1
);
// GH-1385 / GH-1378 Q12: `beit_sahwan_2_foothold` used to be WON by a force given no orders (30 of 30 seeds, VICTORY in 5.2 min, ROE 100, 2
// stars): its `hold_west` primary held `west_approach`, which contains every starting tile. Was: a known passive win, pinned 'victory'.
// Now `hold_west` targets `terrace_crest` ([8,16,7,16]), the crest east of the camp that no starting body stands on, so a force that
// does not move never starts the clock and the mission ends on its 840 s limit with the primary open (`withdrawn`, as Beit Sahwan I and
// III). The winning plan above already attack-moves the whole force to (8,23), inside the crest, so it is unchanged.
passiveAcrossSeeds('beit_sahwan_2_foothold', 'beit_sahwan_2_foothold (no orders)', 'withdrawn');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('beit_sahwan_2_foothold', 'beit_sahwan_2_foothold (medic only)', 'withdrawn', {}, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('beit_sahwan_2_foothold', 'beit_sahwan_2_foothold (line only)', 'withdrawn', {}, SWEEP_SEEDS, 'line');

// III — Clearance: combined arms, with the armour held off the clinic.
//
// The clinic zone is [29,23,6,6] — tiles x29-34, y23-28 — and three things
// about this map put it directly in the way of the primary objective:
// `town_center` is the marker at [31,22], right on its northern edge, and the
// `bs_cell_centre` militia sit at (29.5,25.5), which is INSIDE the zone and in
// the open. Clearing the town means killing something standing in the clinic.
//
// A unit does not choose which of its weapons it fires — only where it stands.
// The zone penalty arms at collateral_risk >= 0.3, which catches the Namer's
// cannon_30 (0.35) and the Lavi's gun_120 (0.55) but not rifles (0.1), the
// Lavi's coax_mg (0.2) or the Eitan's rws_50 (0.25). So the whole mission is
// decided by which units are given a line into that box.
//
// The previous plan attack-moved everything alive to (38,22) at t=140, which
// walked both Namers into range of the cell in the clinic: 107 rounds of 30mm
// landed inside the zone, plus 7 of 120mm and 6 Spike. The 10s cooldown
// compressed those into 11 deductions of 5 — a 55-point loss, on top of 6 for
// one house — and the mission ended at ROE 39 against its own fail_below of 40.
// It lost to its own supporting fire, not to the Ashwar Front (#121).
//
// So: the centre is taken by rifles and the Eitan's RWS, both under the
// threshold, while the armour works the north block and swings east along
// y=16 to the ATGM rather than across the clinic. Same objectives, and it
// finishes faster and with more of the roster alive than the shelling did.
//
// III PRODUCES `intel.marked_positions` since 2026-09-19 (WP-G-E3 Task 1), and
// this run receives the merged `{ ...led1, ...led2 }` rather than `led2` alone.
// Both halves are needed and neither is cosmetic.
//
// The ledger argument first. III declares `requires: intel.marked_positions`,
// and `led2` does not carry the key -- Beit Sahwan II does not declare it, and
// `run` returns only what a mission DECLARES. So the harness was handing a
// mission that asks for intel an EMPTY set, where the app merges every mission's
// output into one persistent ledger (main.ts:1022) and III would really receive
// I's marks. Merging here is fidelity, and it is also what keeps the produces
// key from being destructive: `led4In` below is an object SPREAD, so the moment
// `led3` carries `intel.marked_positions` it REPLACES led1's value instead of
// unioning with it. Measured 2026-09-19 with a scratch log of
// `led4In['intel.marked_positions']` against IV's own eight tags:
//
//   baseline (no produces key)     IV pre-marked: market_lane, north_block, track_north
//   produces key, led2 ledger      IV pre-marked: market_lane, north_block       <- track_north LOST
//   produces key, {led1,led2}      IV pre-marked: market_lane, north_block, track_north
//
// So the failure mode of the naive wiring is LESS pre-marking, not more -- the
// opposite of what 2026-09-11 suggested. `mission.ts:1961` unions `this.marked`
// with `this.markedThisMission`, so once III is given I's marks its produced set
// is a superset of I's and IV's inherited three are exactly as before.
//
// **Measured at Task 1 and SUPERSEDED by Task 3's screen hold.** The two
// before/after readings below (IV's roster count, III's own line) describe
// the state right after this commit landed, not HEAD -- Task 3's screen
// hold reverted the drift. HEAD's own line is added beneath each one.
//
// **The 2026-09-11 experiment does not reproduce, and it was not re-run.** It
// recorded IV going from `VICTORY in 2.1 min, ROE 98` to `ONGOING in 20.0 min`
// with `roster out 0`. Two things changed under it since: Beit Sahwan I gained
// the `bs_track_north` companion placement, and IV's plan was rebuilt around the
// two structural faults that exposed (the Namer out of `escort`, east's north
// charge held to t=68) -- both written up in the `led4In` block below. Measured
// 2026-09-19 on today's JSON, with the produces key and the merged ledger both
// in, IV reads:
//
//   before: VICTORY in 2.1 min, ROE 98, stars 2, all five objectives c, roster out 25
//   after:  VICTORY in 2.1 min, ROE 98, stars 2, all five objectives c, roster out 23
//   HEAD (post Task 3):  VICTORY in 2.1 min, ROE 98, stars 2, roster out 25, credits 188
//
// Result, clock, Conduct, stars and every objective are unmoved; `roster out`
// follows III's own roster shrinking upstream (24 -> 22), not IV degrading. IV's
// plan therefore needed NO hardening and none was added.
//
// III's own line does move, and that is the mission finally getting what its
// `requires` asks for: `VICTORY in 1.1 min, ROE 100, roster out 24, credits 240`
// -> `VICTORY in 2.3 min, ROE 89, roster out 22, credits 209`. Its hostile
// placements now spawn pre-marked, so `spawnPlacement`'s `preMarked` branch skips
// `setAmbush` (mission.ts) and they fight at their full weapon range from tick
// zero instead of holding to the 3 tiles their stance authors. 1.1 min was the
// figure an empty intel set bought; 2.3 (0.33 of `target_minutes` 7) is the one a
// real campaign hands this mission. `picture` is still a plain secondary here --
// the `carries: true` flag is the NEXT commit, deliberately separated so this
// ledger change moves no star (WP-G-E3 ruling R-10).
//   HEAD (post Task 3): VICTORY in 1.1 min, ROE 100, stars 3, roster out 24, credits 280
//
// One honest limit, constructed and run rather than reasoned: **this harness
// cannot fail on the `produces` key by itself.** Reverting it while keeping the
// merged ledger leaves every printed line byte-identical and exits 0, because
// `main.ts:3505` merges a produced ledger with the same SPREAD `led4In` uses --
// so with III declaring nothing, led1's marks simply persist, and IV's own three
// tags are reachable either way. What the key really buys is III's OWN sightings
// (bs_cell_south, bs_mortar_pit, bs_aa_gun_truck, bs_charge_centre,
// bs_loiter_munition, bs_cell_centre, bs_cell_north_east) reaching the persistent
// ledger at all -- which is what makes a `carries: true` on `picture` a claim
// with something behind it, and which no mission downstream reads yet. Reverting
// the LEDGER ARGUMENT does go red (`credit ladder: FAILED -- expected 5490, got
// 5531`), and that is the falsification Task 1's commit was seen to fail on --
// it is not reproducible on HEAD, whose credit ladder now reads 5849.
// GH-382 re-homed III onto beit_sahwan_3 (the old town): the clinic is the walled yard south-west of the
// crossing, the north block is the house at (36,12), and the ATGM cell is the nook at (40,23). Same
// plan on the new geometry -- the armour holds the north boulevard (29,13) and swings east along the
// main boulevard to the cell, the infantry take the square from the south side, the drone flies to
// (32,18) -- with every coordinate moved (before -> after): armour (30,12) -> (29,13), infantry
// (28,26) -> (28,24), engineers (27,25) -> (27,24), AT team (30,14) -> (29,15), armour east (38,16) ->
// (36,21), centre (31,22) -> (28,21), cell (38,22) -> (39,22). Measured: VICTORY 1.8 min, ROE 87 (was
// 94: the old town has a house on every side of a shot), stars 3.
const led3 = run(
  'beit_sahwan_3_clearance',
  (sim, _rt, ids, at) => {
    at(1, () => {
      sim.queueCommand({ kind: 'move', ids: ids('recon_drone'), ...M(32, 18) });
      // North block only. Nothing above the collateral threshold is given a
      // reason to look south into the clinic.
      const armor = [...ids('mbt_lavi'), ...ids('ifv_namer')];
      sim.queueCommand({ kind: 'attackMove', ids: armor, ...M(29, 13) });
      // The Eitan goes with the infantry rather than with the armour: its RWS
      // is under the threshold, so it is the one vehicle that can support a
      // fight inside the zone without being charged for it.
      sim.queueCommand({
        kind: 'attackMove',
        ids: [...ids('inf_squad'), ...ids('apc_eitan')],
        ...M(28, 24),
      });
      // Engineers follow the infantry: held houses come down by charge, which
      // costs the house and nothing else — shelling them scatters rounds into
      // the clinic block next door.
      sim.queueCommand({ kind: 'attackMove', ids: ids('demo_squad'), ...M(27, 24) });
      // The AT team stays north with the armour. Spike also arms the zone
      // penalty, and its business is the technical and the gun truck anyway.
      sim.queueCommand({ kind: 'attackMove', ids: ids('at_team'), ...M(29, 15) });
    });
    // Armour's own move east was retimed from t=140 to t=85 for the
    // map-variants slice (docs/campaign/map-variants-design.md,
    // `beit_sahwan_3` -- the clinic wall). The wall's own north face (y=23)
    // is 10 tiles from the armour's north-block waypoint (30,12ish, snapped
    // off the blocked house tile) -- inside both mbt_lavi's 12-tile gun_120
    // range and ifv_namer's 10-tile cannon_30 range. Once bs_cell_north_block
    // dies the armour has nothing else to shoot at that range and, still
    // under attackMove, fixates on the wall itself: `wall`'s own roe_penalty
    // is 0, so destroying it is free, but `roe.flagged_zones` charges every
    // STRAY heavy round that scatters into the zone regardless of intended
    // target, and at 10-12 tiles those stray rounds land squarely on it.
    // Measured (isolating the wall alone via a scratch run): six such
    // deductions, ROE 94 -> 61. Moving this order earlier -- before the
    // fixation has time to compound -- cuts it to one, ROE 94 -> 89.
    at(85, () => {
      const armor = [...ids('mbt_lavi'), ...ids('ifv_namer')];
      // East along the northern edge to the ATGM at (38.5,22.5) — approaching
      // on y=16 keeps the gun line clear of the clinic the whole way.
      sim.queueCommand({ kind: 'attackMove', ids: armor, ...M(36, 21) });
    });
    at(140, () => {
      sim.queueCommand({
        kind: 'attackMove',
        ids: [...ids('inf_squad'), ...ids('apc_eitan')],
        ...M(28, 21),
      });
    });
    at(260, () => {
      const armor = [...ids('mbt_lavi'), ...ids('ifv_namer')];
      sim.queueCommand({ kind: 'attackMove', ids: armor, ...M(39, 22) });
    });
  },
  // The app's persistent merge, not `led2` alone -- see the block above.
  { ...led1, ...led2 },
  'victory',
  'beit_sahwan_3_clearance',
  3
);

// --- Naharin: Wadi Halam ------------------------------------------------------

const wh1 = run('wadi_halam_1_fords', wadiHalam1Plan);
passiveAcrossSeeds('wadi_halam_1_fords', 'wadi_halam_1_fords (no orders)', 'defeat');

const wh2 = run('wadi_halam_2_laager', wadiHalam2Plan, wh1);
// `burn_store` reaches `failed` at 300s, and `hold_pasture` never even
// starts (the force spawns at x2-4, `pasture` begins at x13) -- nothing else
// on the map can end a passive run.
passiveAcrossSeeds('wadi_halam_2_laager', 'wadi_halam_2_laager (no orders)', 'defeat', wh1);
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('wadi_halam_2_laager', 'wadi_halam_2_laager (medic only)', 'defeat', wh1, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('wadi_halam_2_laager', 'wadi_halam_2_laager (line only)', 'defeat', wh1, SWEEP_SEEDS, 'line');

const wh3 = run(
  'wadi_halam_3_counterraid',
  wadiHalam3Plan,
  wh2,
  'victory',
  'wadi_halam_3_counterraid',
  undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  countBeams('wadi_halam_3_counterraid')
);
// `get_the_herders_out` reaches `failed` at 300s. `hold_bunds` never starts
// for the same structural reason as II; `kill_amir` cannot fail on its own.
passiveAcrossSeeds('wadi_halam_3_counterraid', 'wadi_halam_3_counterraid (no orders)', 'defeat', wh2);

const wh4 = run('wadi_halam_4_village', wadiHalam4Plan, wh3);

// F1 / ruling R2(b): gate-open probe -- apc_kipod (stars_min 44) reached via
// gateLedger(wh3, 22), proving the mission's fresh jeep_shoded placement
// resolves to apc_kipod once the gate is open, not merely that the mission
// still wins fielding the un-upgraded jeep. Same plan body as the run above.
run(
  'wadi_halam_4_village',
  wadiHalam4Plan,
  gateLedger(wh3, 22),
  'victory',
  'wadi_halam_4_village (gate open)',
  2,
  'apc_kipod'
);

// `evac_families` already reaches `failed` at 300s today -- the only change
// Option C makes is that it is now a primary, so `checkEnd` finally reads it.
passiveAcrossSeeds('wadi_halam_4_village', 'wadi_halam_4_village (no orders)', 'defeat', wh3);

const wh5 = run('wadi_halam_5_depot', wadiHalam5Plan, wh4);

// F1 / ruling R2(b): gate-open probe -- apc_kipod (stars_min 44) reached via
// gateLedger(wh4, 22), proving the mission's fresh jeep_shoded placement
// resolves to apc_kipod once the gate is open. Same plan body as the run above.
run(
  'wadi_halam_5_depot',
  wadiHalam5Plan,
  gateLedger(wh4, 22),
  'victory',
  'wadi_halam_5_depot (gate open)',
  2,
  'apc_kipod'
);

// A player who gives no orders must not WIN the depot. This is the executable
// falsification of raze's worst failure mode: if the target set is ever empty,
// or `every()` degenerates on an empty array, this turns VICTORY and the harness
// fails.
//
// `defeat`, and it used to be `ongoing`. A passive force is neither wiped nor
// victorious, so before `raze_depot` had a deadline this run simply burned the
// 20-minute cap -- which is the softlock #87 describes, visible right here in
// the harness and mistaken for a control passing. Now the deadline expires at
// 300s and the mission ends. `defeat` still falsifies the empty-target-set bug
// exactly as `ongoing` did: a `raze` that wrongly completed would report
// VICTORY, not DEFEAT. It is a stronger control than before, because it also
// proves the deadline fires.
//
// It does NOT prove the D9's automatic demolition search leaves the depot alone
// in general -- the nearest structure is roughly twenty tiles from the passive
// start and the auto-search radius is two, so nothing here was ever close
// enough to test that.
passiveAcrossSeeds('wadi_halam_5_depot', 'wadi_halam_5_depot (no orders)', 'defeat', wh4);

// --- Naharin: Ein Qasab, the flood week (GH-912) --------------------------------------------------
//
// The town opens after `wadi_halam_3_counterraid` (world.json's `unlock`), so Ein Qasab I is played on Wadi
// Halam III's ledger, `wh3`, and Wadi Halam IV keeps `wh3` as before: the app merges every mission's output into
// one ledger, and the order after III is the player's. Plans: `plans/ein_qasab.ts`, shared with `eq_ladder.ts`.
//
// - I: a failable primary (`get_the_carriers_home`, 300 s). The passive control loses on it. The plan's third star
//   is the carrying secondary `find_the_reed_cell`; `eq_causeway_rpg` is marked by the drone.
// - II: a failable primary (`burn_the_barn`, 300 s), field works (one `kdf_outpost`, raised at t=1), and a
//   `drone_swarm` wave at 215 s. Third star: the carrying secondary `mark_the_saddle_truck`.
// - III reads the marks I and II leave. Two plans run: on the ledger the chain hands it (the three tags forwarded),
//   and on the same ledger with `intel.marked_positions` emptied. Both must win: if the carry made III unwinnable
//   either way the carry would be a trap. The difference between them is `eq_ladder.ts`'s carry probe.
const eq1 = run('ein_qasab_1_recon', EIN_QASAB_PLANS.ein_qasab_1_recon, wh3, 'victory', 'ein_qasab_1_recon', 3);
passiveAcrossSeeds('ein_qasab_1_recon', 'ein_qasab_1_recon (no orders)', 'defeat', wh3);
const eq2 = run('ein_qasab_2_foothold', EIN_QASAB_PLANS.ein_qasab_2_foothold, eq1, 'victory', 'ein_qasab_2_foothold', 3);
passiveAcrossSeeds('ein_qasab_2_foothold', 'ein_qasab_2_foothold (no orders)', 'defeat', eq1);
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('ein_qasab_2_foothold', 'ein_qasab_2_foothold (line only)', 'defeat', eq1, SWEEP_SEEDS, 'line');
const eq3 = run('ein_qasab_3_buildup', EIN_QASAB_PLANS.ein_qasab_3_buildup, eq2, 'victory', 'ein_qasab_3_buildup', 2);
passiveAcrossSeeds('ein_qasab_3_buildup', 'ein_qasab_3_buildup (no orders)', 'defeat', eq2);
run('ein_qasab_3_buildup', EIN_QASAB_PLANS.ein_qasab_3_buildup, { ...eq2, 'intel.marked_positions': [] }, 'victory', 'ein_qasab_3_buildup (no marks)', 2);
// GH-277 (4 Nov 2026): the same plan with a forward camp at the south landing, ordered at 0:00. Gates at the end of this file.
{
  const camp = forwardCampPlan(EIN_QASAB_PLANS.ein_qasab_3_buildup, FORWARD_CAMP_SPECS.ein_qasab_3_buildup);
  run('ein_qasab_3_buildup', camp.plan, eq2, 'victory', 'ein_qasab_3_buildup (forward camp)', 2,
    undefined, undefined, undefined, undefined, undefined, undefined, camp.onEvents);
}
void eq3;

// Report only: the same three plans entered from Wadi Halam V's ledger, the "after the whole of Wadi Halam" order
// the player is free to choose (the town's unlock is Wadi Halam III, not V). The three entries are taken out of
// `runLog` once printed, so the plan sweep does not gate them: a miss here is a line, never an exit code.
{
  const before = process.exitCode;
  let ledger = wh5;
  for (const id of ['ein_qasab_1_recon', 'ein_qasab_2_foothold', 'ein_qasab_3_buildup'] as const) {
    const label = `${id} (after wadi_halam_5_depot, report only)`;
    const m = { result: 'ongoing', stars: 0, roeScore: 0, credits: 0 } as NonNullable<Parameters<typeof run>[10]>;
    ledger = run(id, EIN_QASAB_PLANS[id], ledger, 'victory', label, 0, undefined, new Set(), undefined, undefined, m);
    runLog.pop();
    console.log(`${label}: ${m.result.toUpperCase()}, ROE ${m.roeScore}, stars ${m.stars}, credits ${m.credits}, ${(m.minutes ?? 0).toFixed(1)} min`);
  }
  process.exitCode = before;
}

// --- Marj: Qasr Liwan, The Long Ground town 1 (GH-1438) -------------------------------------------------------
//
// Five missions, one ledger, run on the app's persistent merge (each mission's output spread over the ones before). Plans:
// `plans/qasr_liwan.ts`. The Marj's second town starts on a bare `{}`, as Khan Rafid does.
//
// - I: a failable primary (`walk_one_out`, 300 s) and a ceiling (10). The passive control loses by `withdrawn`, not on the 300 s clock:
//   with no order given the person still reaches the extraction on their own at about 271 s on seed 424242: the street, committed to
//   `the_house` at 180 s, arrives at about 200 s and from 250 s its rifles fire at the courtyard's structures, which suppresses the
//   person past the flee threshold (0.54 at 262 s) and sends them to the refuge. So `walk_one_out` completes with nobody there, and the
//   open `find_the_gate_guard` ends it at the 720 s limit.
// - II: `residents_through` (300 s) is the failable one; the control has two holds nobody takes, nine residents nobody moves.
// - III: `bring_four_across` (330 s) and a ceiling of 5. The hold is banked from the first tick (F-1).
// - IV: `walk_the_forecourt_out` (300 s), `bring_the_shaft_down` (360 s) and a ceiling of 10 at `structure_penalty_mult` 2.
// - V: `the_deep_routes` (360 s) and a ceiling of 10 at `structure_penalty_mult` 4; the first shipped `trigger`-keyed waves.
// GH-1438 (the earnability follow-up): the winning plans now also earn three secondaries they never went for, `take_the_coast_road` (II), `take_the_water_point` (III) and, for Bir Tarsha, `take_the_roof` (II): 30/30 at Standard for the first two, and the roof on 29 of 30 Standard seeds (seed 4 misses), 30/30
// at Easier and at Harder. None carries, so no ladder pin moves.
const ql1 = run('qasr_liwan_1_recon', QASR_LIWAN_PLANS.qasr_liwan_1_recon, {}, 'victory', 'qasr_liwan_1_recon', 3);
// GH-1907: this control read `withdrawn` (the 12-minute clock) while the enemy's unordered militia cut the walls round the civilian's yard from tick 1: its shots set the
// civilian walking and `walk_one_out` (300 s) COMPLETED at tick 5,427 with nobody ordered, a free primary for a player who does nothing. With no wall cut the civilian
// stays where it is, the 300 s deadline passes and the mission is lost at 5.0 min by that objective: `defeat` on 30/30 seeds. The winning plan is unchanged (1.2 -> 1.1 min).
passiveAcrossSeeds('qasr_liwan_1_recon', 'qasr_liwan_1_recon (no orders)', 'defeat');
const qlLed1 = { ...ql1 };
const ql2 = run('qasr_liwan_2_foothold', QASR_LIWAN_PLANS.qasr_liwan_2_foothold, qlLed1, 'victory', 'qasr_liwan_2_foothold');
passiveAcrossSeeds('qasr_liwan_2_foothold', 'qasr_liwan_2_foothold (no orders)', 'defeat', qlLed1);
const qlLed2 = { ...qlLed1, ...ql2 };
const ql3 = run('qasr_liwan_3_buildup', QASR_LIWAN_PLANS.qasr_liwan_3_buildup, qlLed2, 'victory', 'qasr_liwan_3_buildup', 3);
passiveAcrossSeeds('qasr_liwan_3_buildup', 'qasr_liwan_3_buildup (no orders)', 'defeat', qlLed2);
const qlLed3 = { ...qlLed2, ...ql3 };
const ql4 = run('qasr_liwan_4_clearance', QASR_LIWAN_PLANS.qasr_liwan_4_clearance, qlLed3, 'victory', 'qasr_liwan_4_clearance');
passiveAcrossSeeds('qasr_liwan_4_clearance', 'qasr_liwan_4_clearance (no orders)', 'defeat', qlLed3);
const qlLed4 = { ...qlLed3, ...ql4 };
run('qasr_liwan_5_subterranean', QASR_LIWAN_PLANS.qasr_liwan_5_subterranean, qlLed4, 'victory', 'qasr_liwan_5_subterranean');
passiveAcrossSeeds('qasr_liwan_5_subterranean', 'qasr_liwan_5_subterranean (no orders)', 'defeat', qlLed4);

// --- Marj: Bir Tarsha, The Long Ground town 2 (GH-1438) -----------------------------------------------------------
//
// Five missions here, one ledger, run on the app's persistent merge like Qasr Liwan. Plans:
// `plans/bir_tarsha*.ts`, one file per mission. The town starts on a bare `{}`.
//
// - I: a failable primary (`six_out`, 300 s). The passive control loses on that clock (`objective:six_out`), not on the 720 s limit.
// - II: `seven_in` (300 s) is the failable one; the plan buys a D9 first and digs the terminal's garrison out with it (see the plan).
// - III: `bring_three_out` (360 s) and a ceiling of 15.
// - V: the five routes (`all_five`) and a ceiling; three stars.
const bt1 = run('bir_tarsha_1_recon', BIR_TARSHA_PLANS.bir_tarsha_1_recon, {}, 'victory', 'bir_tarsha_1_recon', 3);
passiveAcrossSeeds('bir_tarsha_1_recon', 'bir_tarsha_1_recon (no orders)', 'defeat');
const btLed1 = { ...bt1 };
const bt2 = run('bir_tarsha_2_foothold', BIR_TARSHA_PLANS.bir_tarsha_2_foothold, btLed1, 'victory', 'bir_tarsha_2_foothold');
passiveAcrossSeeds('bir_tarsha_2_foothold', 'bir_tarsha_2_foothold (no orders)', 'defeat', btLed1);
const btLed2 = { ...btLed1, ...bt2 };
const bt3 = run('bir_tarsha_3_clearance', BIR_TARSHA_PLANS.bir_tarsha_3_clearance, btLed2, 'victory', 'bir_tarsha_3_clearance');
// The taken walk out on their own with no orders (bring_three_out is nearly free), so the control loses on the 720 s limit (withdrawn), not on an objective clock. Was 'defeat': 0 of 30 seeds.
passiveAcrossSeeds('bir_tarsha_3_clearance', 'bir_tarsha_3_clearance (no orders)', 'withdrawn', btLed2);
const btLed3 = { ...btLed2, ...bt3 };
const bt4 = run('bir_tarsha_4_clearance', BIR_TARSHA_PLANS.bir_tarsha_4_clearance, btLed3, 'victory', 'bir_tarsha_4_clearance');
passiveAcrossSeeds('bir_tarsha_4_clearance', 'bir_tarsha_4_clearance (no orders)', 'defeat', btLed3);
const btLed4 = { ...btLed3, ...bt4 };
run('bir_tarsha_5_subterranean', BIR_TARSHA_PLANS.bir_tarsha_5_subterranean, btLed4, 'victory', 'bir_tarsha_5_subterranean', 3);
passiveAcrossSeeds('bir_tarsha_5_subterranean', 'bir_tarsha_5_subterranean (no orders)', 'defeat', btLed4);

// --- Marj: Jurf Nadi, The Long Ground Act IV town 1 (GH-1438) ---------------------------------------------------------
//
// Four missions, one ledger, run on the app's persistent merge like Bir Tarsha. Plans: `plans/jurf_nadi.ts`. The town starts on a bare `{}`.
//
// - I: a failable primary (`residents_out`, 300 s) and a `abduct` at 120 s that the plan breaks. The passive control loses on that clock
//   (`objective:residents_out`) with nobody evacuated and the six taken (`jurf_nadi_doctrine.test.ts` asserts the zero).
// - II: `residents_through` (300 s) is the failable one; the control holds nothing and walks nobody.
// - III: `bring_the_workshop_down` (330 s) and a ceiling of 10; the control loses on the workshop clock.
// - IV: the two works (360 s). The control loses on those clocks.
const jn1 = run('jurf_nadi_1_recon', JURF_NADI_PLANS.jurf_nadi_1_recon, {}, 'victory', 'jurf_nadi_1_recon', 3);
passiveAcrossSeeds('jurf_nadi_1_recon', 'jurf_nadi_1_recon (no orders)', 'defeat');
const jnLed1 = { ...jn1 };
const jn2 = run('jurf_nadi_2_foothold', JURF_NADI_PLANS.jurf_nadi_2_foothold, jnLed1, 'victory', 'jurf_nadi_2_foothold');
passiveAcrossSeeds('jurf_nadi_2_foothold', 'jurf_nadi_2_foothold (no orders)', 'defeat', jnLed1);
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('jurf_nadi_2_foothold', 'jurf_nadi_2_foothold (line only)', 'defeat', jnLed1, SWEEP_SEEDS, 'line');
const jnLed2 = { ...jnLed1, ...jn2 };
const jn3 = run('jurf_nadi_3_clearance', JURF_NADI_PLANS.jurf_nadi_3_clearance, jnLed2, 'victory', 'jurf_nadi_3_clearance');
passiveAcrossSeeds('jurf_nadi_3_clearance', 'jurf_nadi_3_clearance (no orders)', 'defeat', jnLed2);
const jnLed3 = { ...jnLed2, ...jn3 };
run('jurf_nadi_4_subterranean', JURF_NADI_PLANS.jurf_nadi_4_subterranean, jnLed3, 'victory', 'jurf_nadi_4_subterranean');
passiveAcrossSeeds('jurf_nadi_4_subterranean', 'jurf_nadi_4_subterranean (no orders)', 'defeat', jnLed3);

// --- Marj: Mina Sahil, The Long Ground town 4, Act IV (GH-1438) ---------------------------------------------------
//
// Four missions, one ledger, run on the app's persistent merge like Bir Tarsha. Plans: `plans/mina_sahil*.ts`, one file per mission. The town starts on a
// bare `{}` although its gate is Jurf Nadi IV now: the plans were tuned and their pins read on an empty ledger, and what Jurf Nadi IV's survivors would add is unmeasured.
//
// - I: three primaries that can fail (`raze_line` 390 s, a ceiling of 12; the two holds are cumulative clocks the control never starts). The control
//   loses on `raze_line`, and its zone income is 0 (the start stands in `staging`, outside both quarters). Three stars: the one drone sweep the mission
//   opens with Intel for finds the edge watch.
// - II: `residents_south` (330 s) is the failable one; the control has the thirty residents waiting for a soldier within four tiles, so ZERO are counted in.
// - III: `clear_quay` (360 s) and a ceiling of 10; the control never raises the berms. Three stars: the drone finds the cell in the harbour mouth.
// - IV: the last mission. `the_terms` (a ceiling of 10) fails the control when its heavy units fire into the flagged city, or a forward unit dies first;
//   `bring_them_in` (330 s) is the backstop, and no civilian is counted in.
const ms1 = run('mina_sahil_1_buildup', MINA_SAHIL_PLANS.mina_sahil_1_buildup, {}, 'victory', 'mina_sahil_1_buildup', 3);
passiveAcrossSeeds('mina_sahil_1_buildup', 'mina_sahil_1_buildup (no orders)', 'defeat');
const msLed1 = { ...ms1 };
const ms2 = run('mina_sahil_2_clearance', MINA_SAHIL_PLANS.mina_sahil_2_clearance, msLed1, 'victory', 'mina_sahil_2_clearance');
passiveAcrossSeeds('mina_sahil_2_clearance', 'mina_sahil_2_clearance (no orders)', 'defeat', msLed1);
const msLed2 = { ...msLed1, ...ms2 };
const ms3 = run('mina_sahil_3_clearance', MINA_SAHIL_PLANS.mina_sahil_3_clearance, msLed2, 'victory', 'mina_sahil_3_clearance', 3);
passiveAcrossSeeds('mina_sahil_3_clearance', 'mina_sahil_3_clearance (no orders)', 'defeat', msLed2);
const msLed3 = { ...msLed2, ...ms3 };
run('mina_sahil_4_clearance', MINA_SAHIL_PLANS.mina_sahil_4_clearance, msLed3, 'victory', 'mina_sahil_4_clearance');
passiveAcrossSeeds('mina_sahil_4_clearance', 'mina_sahil_4_clearance (no orders)', 'defeat', msLed3);

// --- Beit Sahwan IV: Subterranean --------------------------------------------

// IV — Subterranean: tour the district with both charge teams, and let the
// drone walk ahead of them.
//
// A route can only be charged while it is identified, and identification is
// live: a mark_tunnel carrier has to hold a sight line to it. Both Yahalom
// carry the ability themselves at sight 8, so a team that walks onto a route
// finds it and holds it for its own charge; the drone's job is to shorten the
// walk by finding the next one while the current charge runs.
//
// The two teams split. South-west takes bs_tn_souk then bs_tn_west; north-east
// takes bs_tn_clinic then bs_tn_north. Serialising them on one team is what
// blows the budget.
passiveAcrossSeeds('beit_sahwan_4_subterranean', 'beit_sahwan_4_subterranean (no orders)', 'defeat');

// The scripted run inherits the arc, the control does not. `run` returns only the
// keys a mission DECLARES in `produces`, while the app merges each mission's output
// into one persistent ledger (main.ts:1022) -- so chaining led1 -> led2 -> led3 by
// hand drops `intel.marked_positions` at Beit Sahwan II, which does not declare it.
// Merging the three here is what the app actually does, and it is the only way this
// mission's two inherited tags (bs_cell_north_block, bs_ambush_market_lane) arrive
// pre-revealed the way the design says they should. The no-orders control keeps `{}`:
// a passive run should not double as a carry-over test.
//
// This is a SPREAD, not a union, and since 2026-09-19 that matters: III declares
// `intel.marked_positions` in its own `produces` now, so `led3`'s value REPLACES
// led1's here rather than merging with it. What makes that safe is that III is run
// on `{ ...led1, ...led2 }` (see its own block above) -- `mission.ts:1961` unions
// what came in with what III saw, so `led3`'s set is a superset of led1's and IV's
// third inherited tag, bs_track_north, survives the replacement. Run III on `led2`
// alone and it does not: measured 2026-09-19, IV's pre-marked set drops from three
// tags to two. If a fourth Beit Sahwan mission ever lands between these, thread its
// ledger the same way rather than trusting the spread.
const led4In = { ...led1, ...led2, ...led3 };

// GH-7 S6: the recon carry-over the design (GH-2791 §4.4) exists for. IV's two belt devices on the east haul road carry
// recon tags (`bs_hvt_atgm`, `bs_technical_patrol`), so I ALONE must mark them: a thorough recon pre-marks the belt. The
// pit-gate device carries no tag and is found only by a Yahalom's search. III marks the same two tags, so the chain
// marks them twice over; this reads led1 by itself.
{
  const recon = new Set(led1['intel.marked_positions'] ?? []);
  const belt = ['bs_hvt_atgm', 'bs_technical_patrol'];
  const missing = belt.filter((t) => !recon.has(t));
  console.log(`beit_sahwan_1_recon: marks IV's device belt — ${belt.length - missing.length} of ${belt.length}`);
  if (missing.length > 0) {
    console.error(`beit_sahwan_1_recon: FAILED — recon should mark IV's belt; missing ${missing.join(', ')}`);
    process.exitCode = 1;
  }
}

// Diagnosis (walk_mission.ts + a scratch instrumented run) turned up something
// the guessed plan above could not have worked around: a plain `move` parked
// beside a route never charges it. `chargeOrder` is set in exactly one place,
// Sim.applyCommands's `kind: 'chargeTunnel'` branch -- the same command
// main.ts's HUD dispatches on a right-click over an identified route. It also
// walks the team to the nearest tile on the route's OWN polyline itself, so
// there is no tile to guess -- the plan only has to say which route and when.
// Route indices are positional, in the map's own `tunnels` array order:
// bs_tn_west=0, bs_tn_north=1, bs_tn_souk=2, bs_tn_clinic=3.
//
// Second regression: Beit Sahwan I gained a companion placement -- militia_cell
// tagged bs_track_north at [26.5,16.5], IV's own tag too, with a secondary
// (find_the_column) the I plan above now completes. intel.marked_positions
// accumulates by tag and led4In merges led1..led3, so bs_track_north now
// spawns PRE-IDENTIFIED here: spawnPlacement's preMarked branch (mission.ts)
// skips setAmbush, and it stands revealed from tick zero at its full 7-tile
// rifle range instead of holding fire to the 3 tiles its stance authors.
//
// That is not what actually broke this plan. A scratch instrumented run
// (walk_world.ts's makeWorld, this same led1/led2/led3 chain, full per-tick
// dumps of every unit's position/hp/mobilityKilled/chargeTicks) shows the fix
// below returns the identical VICTORY in 2.1 min, ROE 98, roster out 6 even
// with bs_track_north stripped back out of intel.marked_positions -- so it
// spawns as a genuine hidden ambush again. The weaker militia cell it replaces
// was never the threat; the ledger change shifted how many combat ticks other
// entities spend fighting before this point, which shifts their own
// per-entity RNG draws (sim.ts's `rng(shooterId)`, read on every
// targeting/penetration/component roll) far enough to expose two pre-existing
// structural faults this plan already had:
//
// 1. The Namer sat parked at the crossroads (27,25) -- one tile from
//    bs_ambush_market_lane at (27.5,24.5) -- as part of `escort`, for the 45+
//    seconds that group needs to clear bs4_cell_souk and bs4_charge_crossroads
//    regardless of when a LATER order is queued (attack-move will not abandon
//    a live fight). That ambush's rpg7 (penetration 550) overmatches the
//    Namer's 420 front armor; the hit landed and rollComponent (sim.ts) drew
//    mobility_kill. A mobility-killed hull is skipped by every later
//    stepMovement tick FOREVER (sim.ts:4628) -- no order, however late, ever
//    moves it again. It was already carrying the two civilians it picks up
//    for free near its own spawn, so those two were stranded at (27,25) and
//    get_them_out came up two short of 5 inside the 240s clock.
// 2. East's solo run at bs_tn_north started the moment its own tunnel:1 order
//    fired at t=45, with escort still 25-30s of travel away and unable to
//    leave its own fight early. Two buried rpg_team occupants (300 damage,
//    penetration 550 each) surfaced on approach and killed the 380 HP team
//    before its charge finished, permanently blocking bs_tn_north -- only two
//    Yahalom teams exist in the whole mission, so bring_it_down could never
//    complete once one of them was dead.
//
// Fix: the Namer is no longer part of `escort` -- it peels off to the
// collection point immediately instead, so it never stands next to either
// ambush again -- and east's own north charge is held until t=68 instead of
// t=45, so escort (now inf_squad + apc_eitan) is already drawing fire nearby
// when the two buried teams surface, rather than east taking both alone.
// Nothing else moved: a scratch run proved escort's own push orders were
// never the lever -- it cannot leave its own gauntlet near spawn early no
// matter when a later order is queued, so retiming those changed nothing.
// Even fixed, escort's north fight stays close: one inf_squad is measured
// dropping to ~8 of its 400 HP there before the buried pair dies -- exactly
// the trade the design already intends (a replaceable rifle squad drawing
// fire meant for an irreplaceable charge team), now actually landing on the
// right unit.
const bs4Plan: Plan = (sim, rt, ids, at) => {
  const teams = ids('yahalom_squad');
  const west = teams.slice(0, 1);
  const east = teams.slice(1, 2);
  const drone = ids('recon_drone');
  const rescueVehicle = ids('ifv_namer');
  const inf = ids('inf_squad');
  const eitan = ids('apc_eitan');
  const escort = [...inf, ...eitan];

  if (process.env.BSDBG) {
    // GH-7 S6: who stood on a charge when it went off (the plan never wants one to).
    const was = [true, true, true];
    for (let k = 1; k <= 12000; k++)
      at(k / 20, () => {
        for (let d = 0; d < 3; d++) {
          if (!was[d] || sim.deviceAlive(d)) continue;
          was[d] = false;
          const dv = sim.deviceInfo(d);
          const near: string[] = [];
          for (let i = 0; i < sim.entityCount; i++) {
            const r = Math.hypot(Number(sim.state.posX[i] - dv.x) / 65536, Number(sim.state.posY[i] - dv.y) / 65536);
            if (r < 1.7 && sim.state.side[i] === 0) near.push(`${i}:${sim.unitTypes[sim.state.typeIdx[i]].id}@${r.toFixed(2)}`);
          }
          console.log(`t=${(k / 20).toFixed(2)} device ${d} gone (level ${sim.deviceContactLevel(0, d)}): ${near.join(' ')}`);
        }
      });
    console.log(`BS4 roster inf ${inf.length} eitan ${eitan.length} namer ${rescueVehicle.length} yahalom ${teams.length} drone ${drone.length}`);
    for (let s = 0; s <= 300; s += Number(process.env.BSSTEP ?? 10))
      at(s, () => {
        const p = (i: number) => `${(Number(sim.state.posX[i]) / 65536).toFixed(0)},${(Number(sim.state.posY[i]) / 65536).toFixed(0)}${sim.state.alive[i] ? '(' + (Number(sim.state.hp[i]) / 65536).toFixed(0) + ')' : 'X'}`;
        console.log(`t=${s} W ${west.map(p)} E ${east.map(p)} inf ${inf.map(p).join(' ')} eitan ${eitan.map(p)} namer ${rescueVehicle.map(p)} tn ${[0, 1, 2, 3].map((r) => sim.tnAlive[r]).join('')} dv ${[0, 1, 2].map((d) => (sim.deviceAlive(d) ? sim.deviceContactLevel(0, d) : 'x')).join('')}`);
        if (process.env.BSDBG === '2') { const en: string[] = []; for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1 && sim.state.alive[i] === 1) en.push(`${i}@${p(i)}`); console.log('   enemy ' + en.join(' ')); }
      });
  }

  // GH-382 re-homed this plan onto beit_sahwan_4, the rubble quarter. Everything the old comments
  // say about WHO to send where still holds; what moved is the ground:
  //   - the start yard opens on ONE lane (x 26-27) up to the main road, so the escort runs the lane
  //     (a plain `move`, not an attackMove) instead of standing in the yard trading shots with
  //     bs4_cell_souk, which is garrisoned in a building rifles cannot reach: an attackMove from the
  //     yard measured 2 squads dead at 36 s and the mission lost;
  //   - the clinic and souk routes are near the start, as before, and the west route runs along the
  //     main road with nobody stocked in it;
  //   - the north route is the pit's: its mouth is inside the shaft-head collar and its vent on the
  //     pit floor, so a charge there has to be made INSIDE the quarry, behind the escort. Foot
  //     crosses the scree slope on the south side (about a tile a second, two levels of climb); the
  //     Eitan is wheeled, scree stops it, and it goes round by the haul ramp on the east side.
  const infOnly = inf;

  // Escort out of the yard along the lane, then clear the crossroads: the kamikaze
  // (bs4_charge_crossroads) and the pre-revealed market-lane RPG both sit at its head.
  // GH-421 (vehicle separation): the Eitan is placed 0.08 tile into the Namer, which leaves the yard
  // at 1 s, and its way north passes the Namer's tail, so it now waits a second or two for the Namer
  // to clear (it used to drive through). The squad is faster than the Eitan and went up the lane
  // ahead of it: a charge squad from the crossroads caught it alone on seed 424242 at 4.4 s. The
  // Eitan leads and the squad leaves the yard when it has cleared the Namer, as a player would
  // not send riflemen up a lane in front of the only gun that covers them.
  at(0, () => sim.queueCommand({ kind: 'move', ids: eitan, ...M(27, 28) }));
  let squadOut = false;
  for (let sec = 0; sec <= 8; sec++)
    at(sec, () => {
      if (squadOut) return;
      const lead = eitan.find((i) => sim.state.alive[i] === 1);
      if (lead !== undefined && sec < 8 && fx.toNumber(sim.state.posY[lead]) > 32.5) return;
      squadOut = true;
      sim.queueCommand({ kind: 'move', ids: inf, ...M(27, 28) });
    });
  at(8, () => sim.queueCommand({ kind: 'attackMove', ids: escort, ...M(27, 26) }));
  // ...and stand there: an attackMove left running chases the rocket team at the west mouth ten tiles
  // east, and an infantry squad on its own in that fight dies (seed 1).
  at(28, () => sim.queueCommand({ kind: 'move', ids: escort, ...M(27, 27) }));

  // Nobody is banked for free any more (GH-1438, the civilian drama). The nine residents stand at four
  // musters from t = 2 s (the `withdraw_to` triggers), every one 4.5 tiles or more from the start line,
  // and only a ground soldier within 4 tiles walks them out. Four shepherds, one per quarter:
  //   - clinic (2, muster (36, 35)): the Namer peels off at once to the open ground east of the yard,
  //     (32.5, 35.5), three and a half tiles from them. They board it and it carries them the four tiles
  //     back to the collection point, where it stays, out of every ambush, for the rest of the mission;
  //   - yard (2, muster (12, 39)): the medic team, below;
  //   - souk (3, muster (10, 21)): the westmost rifle squad, below;
  //   - market (2, muster (24, 20)): nobody is sent. The two Yahalom teams and the infantry gather at
  //     the crossroads (28, 22) for the pit at about 60 s, which is within 4 tiles of them.
  // The pair on the quarry floor and the four beside Sahim are shepherded by the pit assault as before.
  at(1, () => sim.queueCommand({ kind: 'move', ids: rescueVehicle, ...M(32.5, 35.5) }));
  at(16, () => sim.queueCommand({ kind: 'move', ids: rescueVehicle, ...M(29, 33) }));

  // The medic team is the yard's shepherd: south-west, away from every garrison, to (14.5, 39.5), three
  // tiles from the two people at (12, 39.5). They walk themselves back to the collection point.
  const medics = ids('inf_medic_squad');
  at(3, () => sim.queueCommand({ kind: 'move', ids: medics, ...M(14.5, 39.5) }));
  at(35, () => sim.queueCommand({ kind: 'move', ids: medics, ...M(26, 36) }));

  // The westmost rifle squad shepherds the souk, but only once the lane head is quiet (the charge squad
  // and the rocket team sit on it): it goes along the main road to (12.5, 22.5) and is pulled back to the
  // crossroads the moment it is within 3 tiles of the families' centre (10.5, 21.5), when the whole
  // column of three stands within 4 of it. The house garrison is 8 tiles off there. Measured: the
  // south-west way round, past the house, shoots the squad to a rout before it has moved, and standing
  // at (15, 23.5) cost it 330 of its 386 hp.
  const souk = inf.slice(2);
  at(30, () => sim.queueCommand({ kind: 'move', ids: souk, ...M(12.5, 22.5) }));
  let soukDone = false;
  for (let sec = 31; sec <= 100; sec++)
    at(sec, () => {
      if (soukDone) return;
      const lead = souk.find((i) => sim.state.alive[i] === 1);
      if (lead === undefined) return;
      const dx = fx.toNumber(sim.state.posX[lead]) - 10.5;
      const dy = fx.toNumber(sim.state.posY[lead]) - 21.5;
      if (dx * dx + dy * dy > 3 * 3) return;
      soukDone = true;
      sim.queueCommand({ kind: 'move', ids: souk, ...M(28, 22) });
    });

  // The drone scouts toward the pit from a stand-off outside any occupant's weapon range.
  at(2, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(28, 20) }));

  // West: souk first (the nearest tile on its line from the yard is the mouth side, away from the
  // vent where the stocked pair surfaces), then the west route down the main road, uncontested.
  at(12, () => sim.queueCommand({ kind: 'chargeTunnel', ids: west, tunnel: 2 }));
  at(45, () => sim.queueCommand({ kind: 'chargeTunnel', ids: west, tunnel: 0 }));

  // East: the clinic route at once; its stocked pair surfaces and Yahalom's carbines drop both.
  at(2, () => sim.queueCommand({ kind: 'chargeTunnel', ids: east, tunnel: 3 }));

  // The escort goes up onto the apron south of the quarry and shoots down into the pit: the floor
  // cannot see the apron (the rim is two levels over it), so the pit's ambushers hold their fire
  // while the infantry whittle them. Both charge teams wait beside it. Only when nothing is left
  // standing on the pit floor but what rifles cannot reach (the digger, the garrison in the house, the
  // buried pair) -- or at 110 s, whichever is first -- do the infantry go down the scree and the
  // teams charge the north route behind them. A fixed time lost seven seeds of twelve: a team that
  // goes down before the pit is quiet dies on the floor.
  // The north route now runs out of the pit under the scree and vents on the apron at (33,19), where
  // its stocked pair surfaces in the open, so it is charged from the apron with the escort beside the
  // team and nobody goes down into the pit until it is down. Once the three southern and western
  // routes are down (or at 70 s) the escort and both teams gather at the crossroads, the infantry go to
  // the vent first and the teams follow ten seconds behind.
  // GH-7 S6 (GH-2829): the east haul road carries a belt of three explosive devices (the mission's `devices`, by index):
  // 0 at (38,21) and 1 at (38,18) on the ramp, both pre-marked by recon (led1 marks their tags), and 2 at the pit gate
  // (34,10), which nothing marks. The haul road is the only way up for a hull (scree is a wall to one), and its level
  // west lane (x 38) carries the belt. What a player does, and what this plan does (the design's "route round"):
  //   - the Eitan covers the west mouth's rocket team from (31, 22.5), 6.5 tiles off it (outside the rpg's 5, inside the
  //     .50's 9; standing at 3.5 tiles cost it 770 hp on seed 22), and no hull goes up the road while a charge on it is
  //     unknown;
  //   - once the north route is down and no fighting enemy is near the road, the east team walks the road's EAST lane
  //     (x 39, a tile off the belt) to (37.5, 9.5), where its 4-tile search finds the pit gate charge;
  //   - with every charge known, the Eitan takes the same lane and turns west along row 8, two tiles off the gate charge,
  //     and the Namer follows it for the final push;
  //   - the east team then defuses the belt behind them, 1 then 0. The gate charge, under the house garrison over the
  //     pit, is left marked: a team sent to work it there was shot off it on seed 424242.
  // The shaft head waits for the Eitan (or for its gun being out, or PIT_CAP_S). Measured before this: standing the Eitan
  // by the belt and holding the pit for a full clearance lost the shaft head on four seeds of six, and sending the Namer
  // up with the final push set the whole belt off.
  const beltOpen = (): boolean => [0, 1, 2].every((d) => !sim.deviceAlive(d));
  const hostileNear = (x: number, y: number, r: number): boolean => {
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.side[i] !== 1 || sim.state.alive[i] !== 1) continue;
      if (sim.unitTypes[sim.state.typeIdx[i]].id.startsWith('wounded_')) continue; // a man down is not a threat
      if (Math.hypot(fx.toNumber(sim.state.posX[i]) - x, fx.toNumber(sim.state.posY[i]) - y) < r) return true;
    }
    return false;
  };
  /** Walks `ids` through `pts` in turn: the next point is ordered once the lead is within 0.35 of the last. True when done.
   *  (At 0.8 the turn north began a tile short, and the flow field took the team up x 38 and across the corner of (39,
   *  22), 0.74 from charge 0: it went off under the team on seed 7.) */
  const leg = (ids: number[]) => {
    let k = -1;
    let waited = 0;
    return (pts: readonly (readonly [number, number])[]): boolean => {
      const lead = ids.find((i) => sim.state.alive[i] === 1);
      if (lead === undefined) return false;
      if (k >= 0 && k < pts.length && Math.hypot(fx.toNumber(sim.state.posX[lead]) - pts[k][0], fx.toNumber(sim.state.posY[lead]) - pts[k][1]) > 0.35) {
        // Ordered again every 5 s until it arrives, as a player clicks again: in the bought run on seed 424242 the first
        // order was dropped (the team stood at (29, 19) for the rest of the mission).
        // GH-3293: and at once when the team stands still short of it: a team that lost five seconds to a dropped order was still on the lane, in the
        // open, when the counter-wave of 135 s came in along row 23 (Harder, seed 7).
        if (++waited % 5 === 0 || sim.state.moving[lead] === 0) sim.queueCommand({ kind: 'move', ids, ...M(pts[k][0], pts[k][1]) });
        return false;
      }
      k++;
      waited = 0;
      if (k >= pts.length) return true;
      sim.queueCommand({ kind: 'move', ids, ...M(pts[k][0], pts[k][1]) });
      return false;
    };
  };
  // Both lanes join the road along row 23, two tiles south of charge 0 (a team sent straight from the vent to (39.5,
  // 23.5) cut across (38, 21)), then go past the belt ONE TILE AT A TIME up x 39: rows 19-21 of x 39 lie two levels
  // below the road and a climb is charged, so a single order north from row 23 took the level x 38 lane, over charge 0
  // (it went off under the team at 138.9 s on all six seeds).
  const PAST_BELT = [23.5, 22.5, 21.5, 20.5, 19.5, 18.5, 17.5, 16.5].map((y) => [39.5, y] as const);
  const EAST_LANE = [[35.5, 23.5], ...PAST_BELT, [39.5, 9.5], [37.5, 9.5]] as const;
  const EITAN_LANE = [[35.5, 23.5], ...PAST_BELT, [39.5, 8.5], [33.5, 8.5]] as const;
  const eastLeg = leg(east);
  const eitanLeg = leg(eitan);
  const namerLeg = leg(rescueVehicle);
  let namerThrough = false;
  let beltDuty = false;
  let eastAtGate = false;
  let eitanThrough = false;
  const onBelt = (): number[] => (beltDuty ? [] : east);
  const roadSafe = (): number[] => (eitanThrough || beltOpen() ? eitan : []);
  const beltKnown = (): boolean => [0, 1, 2].every((d) => !sim.deviceAlive(d) || sim.deviceContactLevel(0, d) === 2);
  /** When the pit is taken without the Eitan if it is still not through (its search team lost, say). */
  const PIT_CAP_S = 360;
  /** The Eitan can still fight: alive and its gun not knocked out (the HUD's "gun out", `firepowerKilled`). On seed 22
   *  the crossroads ambush knocks its gun out before 30 s, and a pit that waited for it was never taken. */
  const eitanFights = (): boolean => eitan.some((i) => sim.state.alive[i] === 1 && sim.state.firepowerKilled[i] === 0);
  const pitReady = (when: number): boolean => eitanThrough || beltOpen() || !eitanFights() || when >= PIT_CAP_S;
  /** The final push on the shaft head is on: the town is down, the people out, and the pit ready. */
  const pushOn = (when: number): boolean =>
    rt.objectiveStatus('take_the_shaft_head') === 'active' &&
    rt.objectiveStatus('bring_it_down') === 'complete' &&
    rt.objectiveStatus('get_them_out') !== 'active' &&
    pitReady(when);
  let phaseB = -1;
  for (let sec = 40; sec <= 1190; sec++)
    at(sec, () => {
      if (phaseB < 0 || sim.tnAlive[1] === 1) return;
      // Not onto the road while a fighting enemy is on it or near it (the rocket team at the west mouth, or a counter-wave
      // up the haul road: in the bought run on seed 424242 one met the team alone at (40, 20) and killed it), until the cap.
      if (!beltDuty && hostileNear(38.5, 19.5, 7) && sec < PIT_CAP_S) return;
      // GH-3293: nor a second time. A team driven off before it reached the road comes back after the wave of 135 s, and walked into the last of it at
      // (41.7, 23.4) (bought run, Harder, seed 7). It waits beside the Eitan, which goes toward the road and takes what is left
      // from (33, 22.5): two tiles short of the lane's first point, which a hull parked on it would close to the team.
      const eastLead = east.find((i) => sim.state.alive[i] === 1);
      if (beltDuty && !eastAtGate && sec >= 140 && sec < PIT_CAP_S && eastLead !== undefined && fx.toNumber(sim.state.posX[eastLead]) < 37 && hostileNear(38.5, 19.5, 7)) {
        if (sec % 5 === 0) sim.queueCommand({ kind: 'move', ids: east, ...M(30, 23.5) });
        if (sec % 10 === 0) sim.queueCommand({ kind: 'attackMove', ids: eitan, ...M(33, 22.5) });
        return;
      }
      beltDuty = true;
      if (!eastAtGate) {
        eastAtGate = eastLeg(EAST_LANE) || sim.deviceContactLevel(0, 2) === 2;
        if (!eastAtGate) return;
      }
      if (!eitanThrough && beltKnown()) {
        if (eitanLeg(EITAN_LANE)) {
          eitanThrough = true;
          sim.queueCommand({ kind: 'attackMove', ids: eitan, ...M(31, 11) });
        }
      }
      // Behind the Eitan, the team works the belt, far charge first.
      if (!eitanThrough) return;
      const d = [1, 0].find((k) => sim.deviceAlive(k));
      if (d === undefined) return;
      const working = east.some((i) => sim.state.alive[i] === 1 && sim.defuseTarget(i) === d);
      if (!working) sim.queueCommand({ kind: 'defuse', ids: east, device: d });
    });
  // The Namer joins the final push (below) by the same lane as the Eitan once every charge left is known: held at the
  // vent until the whole belt was down, it sat out the counter-wave that killed the collar's infantry on seed 22.
  for (let sec = 40; sec <= 1190; sec++)
    at(sec, () => {
      if (namerThrough || beltOpen() || !pushOn(sec) || !beltKnown()) return;
      if (namerLeg(EITAN_LANE)) {
        namerThrough = true;
        sim.queueCommand({ kind: 'attackMove', ids: rescueVehicle, ...M(31, 11) });
      }
    });
  for (let sec = 40; sec <= 290; sec++) {
    at(sec, () => {
      if (phaseB < 0) {
        if ((sim.tnAlive[0] === 0 && sim.tnAlive[2] === 0 && sim.tnAlive[3] === 0) || sec >= 70) {
          phaseB = sec;
          // by the lane and the crossroads, not across the east: bs4_ambush_mouth_west sits at (37,22)
          sim.queueCommand({ kind: 'move', ids: [...west, ...east], ...M(28, 22) });
          sim.queueCommand({ kind: 'attackMove', ids: infOnly, ...M(33, 20) });
          sim.queueCommand({ kind: 'move', ids: eitan, ...M(31, 22.5) });
          for (const d of [14, 22, 34, 50]) at(sec + d, () => { if (sim.tnAlive[1] === 1) sim.queueCommand({ kind: 'chargeTunnel', ids: [...east, ...west], tunnel: 1 }); });
          // With the route down the escort takes the pit: the infantry down the scree, the Eitan round by
          // the ramp, then both hold the shaft head (`capture` resets its clock on ANY living enemy inside
          // the zone, so they stand on a fixed point rather than chasing anything out of it).
          for (const d of [30, 50]) at(sec + d, () => {
            if (sim.tnAlive[1] === 0) {
              // the crest of the scree (28,16), not the floor: the rim is two levels over it, so the pit's
              // ambushers cannot see a rifleman there and he can shoot the guard, the track party and
              // Sahim's post from it (3.5, 4.7 and 6.3 tiles)
              sim.queueCommand({ kind: 'attackMove', ids: [...infOnly, ...west, ...onBelt()], ...M(28, 16) });
              if (beltOpen()) sim.queueCommand({ kind: 'attackMove', ids: eitan, ...M(31, 11) });
            }
          });
          // The shaft head waits for the Eitan (GH-7 S6): the crest is safe ground, and the infantry that went on without it
          // died in the collar on seed 424242. From phaseB + 75 s, once the Eitan is through (or at PIT_CAP_S, without it),
          // five holds 20 s apart, as before.
          let holds = 0;
          for (let s2 = sec + 75; s2 <= 1190; s2 += 20)
            at(s2, () => {
              if (holds >= 5 || sim.tnAlive[1] !== 0 || !pitReady(s2)) return;
              holds++;
              sim.queueCommand({ kind: 'move', ids: [...infOnly, ...roadSafe(), ...west, ...onBelt()], ...M(26, 9) });
            });
        }
      }
    });
  }
  // The shaft head is taken only when nothing hostile stands in it. Once the routes are down and
  // the hostages are banked, the parked Namer is committed too, and everyone goes at what the player
  // has seen in the collar, or at the collar itself.
  const pic = new Picture(sim);
  const SHAFT = [24, 7, 5, 5] as const;
  for (let when = 2; when <= 1190; when += 2) at(when, () => pic.update());
  for (let when = 120; when <= 1190; when += 10)
    at(when, () => {
      if (!pushOn(when)) return;
      // Not the Eitan before it is through, not the Namer while any charge lives (the haul road is its only way up too, and
      // a Namer sent up it set the whole belt off on seed 22), nor the team while it works the belt.
      const held = [
        ...(eitanThrough || beltOpen() ? [] : eitan),
        ...(namerThrough || beltOpen() ? [] : rescueVehicle),
        ...(beltDuty && (sim.deviceAlive(0) || sim.deviceAlive(1)) ? east : []),
      ];
      const force = living(sim, new Set([...drone, ...held]));
      const c = pic.nearest(26, 9, SHAFT);
      sim.queueCommand({ kind: 'attackMove', ids: force, ...(c ? M(c.x, c.y) : M(26, 9)) });
    });
};
// GH-7 S6: the plan sets nothing off. Every device it meets it goes round or defuses; a `deviceDetonated` here is a hull or a
// team that walked onto a charge (seed 7 lost its east team that way before the lane went tile by tile).
const bs4Devices = (label: string) => {
  const n = { set: 0, defused: 0 };
  const onEvents = (evs: readonly { kind: string }[]): void => {
    for (const e of evs) {
      if (e.kind === 'deviceDetonated') n.set++;
      else if (e.kind === 'deviceDefused') n.defused++;
    }
  };
  const report = (): void => {
    console.log(`${label}: devices set off ${n.set}, defused ${n.defused}`);
    if (n.set > 0) {
      console.error(`${label}: FAILED — the plan set off ${n.set} device(s); it goes round the belt or defuses it`);
      process.exitCode = 1;
    }
  };
  return { onEvents, report };
};
const bs4Dv = bs4Devices('beit_sahwan_4_subterranean');
run('beit_sahwan_4_subterranean', bs4Plan, led4In, 'victory', 'beit_sahwan_4_subterranean', 2, undefined, new Set(), undefined, undefined, undefined, [], bs4Dv.onEvents);
bs4Dv.report();
// GH-7 S6: a player who skipped the recon. Without IV's two belt tags in the ledger both belt charges start unknown, and the
// same plan finds them with the east team's search on the lane (and the hulls wait for that), so it still wins and sets
// nothing off.
{
  const belt = new Set(['bs_hvt_atgm', 'bs_technical_patrol']);
  const unmarked = { ...led4In, 'intel.marked_positions': (led4In['intel.marked_positions'] ?? []).filter((t) => !belt.has(t)) };
  const nr = bs4Devices('beit_sahwan_4_subterranean (no belt marks)');
  run('beit_sahwan_4_subterranean', bs4Plan, unmarked, 'victory', 'beit_sahwan_4_subterranean (no belt marks)', 2, undefined, new Set(), undefined, undefined, undefined, [], nr.onEvents);
  nr.report();
}

// --- Marj: Khan Rafid -----------------------------------------------------------
//
// Passive controls (mission-author's task) plus the six winning plans
// (playtest agent's task, GH-151). Each mission has exactly one failable
// primary -- an evacuate_before/collapse whose deadline the sim itself can
// reach with zero player orders -- so a `() => {}` plan and an empty ledger
// are the whole control, matching the tel_marum/qarn_hadid/umm_zeitoun
// convention. The winning plans below are likewise standalone (`{}` ledger,
// no KR I->II->III chaining): the same convention tel_marum_2/3 already use,
// since a later mission's `ledger.requires` degrades gracefully with no
// upstream ledger rather than breaking (mission.schema.json's own contract).
// That means none of intel.marked_positions' three carried tags
// (kr_lane_west/east, kr_watch's ATGM) arrive pre-identified here -- these
// plans face the full, un-shortcut ambush stances script.md §5.1-5.3 draw.

passiveAcrossSeeds('khan_rafid_1_recon', 'khan_rafid_1_recon (passive control)', 'defeat');

// KR I -- the drone banks the harmless ATGM first (kornet cannot target
// air), THEN flies the alley row at [24,11]: standing there is 5 tiles from
// BOTH `kr_watch` militia at once, inside their 7-tile rifle range, and no
// stand-off point on that open row clears both simultaneously (the two are
// 10 tiles apart on a straight corridor, so any point outside one's range is
// outside the other's sight). Ordering the ATGM leg first means the drone
// banks it for free while a rifleman cannot even see it, then spends itself
// on the alley flyby last -- both `kr_watch` militia are IDENTIFIED at
// t=15.1s and the drone is shot down at t=30.6s, but by then `find_the_watch`
// is already latched complete (`identified` only grows, mission.ts:1150).
//
// The jeep's own leg used to route straight through the ward's single
// north-south gate corridor (the shortest path from its spawn to the west
// family at [20,16]) -- the same corridor `the_compound_was_never_empty`
// spawns a militia into the instant a player unit crosses the wall. At base
// stats the jeep wins that race and clears the gate before it stops to
// fight; at `jeep_shoded`'s sensors tier 2 (sight 10->12, optics 1.0->1.15
// -- a purely beneficial bump, no armour or firepower involved) it detects
// that spawn just early enough to get pulled into the fight INSIDE the
// gate instead of past it, and never resumes toward [20,16] at all -- the
// west `kr_watch` militia is then never identified and `find_the_watch` (a
// primary with no deadline) hangs for the full 20 minutes. Measured: holds
// at tier 1, flips at tier 2 and tier 3 (`docs/campaign/economy/upgrades.md`
// §7.6 bisection). The fix routes AROUND the gate instead of re-timing the
// race: [18,20] sits in the open lane between the ward's west wall and the
// blocked housing row to its west, 5 tiles clear of the `kr_lane_west` RPG
// ambush at [13,20] (LOS to it is blocked by that same housing row) and
// entirely outside the `ward` zone, so the compound-spawn trigger and its
// corridor fight never touch the jeep's outbound leg at all -- at any tier.
// Jeep and Eitan are back inside the ward well under the 240s clock.
// Measured: VICTORY in 0.53 min, ROE 100, unchanged at all 17 KDF types'
// max tier (VICTORY, 2 stars, `docs/campaign/economy/upgrades.md` §7.6).
run(
  'khan_rafid_1_recon',
  (sim, rt, ids, at) => {
    const drone = ids('recon_drone');
    const jeep = ids('jeep_shoded');
    const eitan = ids('apc_eitan');

    at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(38, 25) }));
    // find_the_west_lane (carrying secondary): kr_lane_west (an rpg_team) sits at
    // [13,20], an ambush that only springs -- and only ever shows the RANGE it
    // would need for that -- within 3 tiles, and closing that distance with a
    // wheeled carrier is exactly the risk the mission's own briefing describes.
    // Its weapon (`rpg7`) can only ever target `ground`, though, so the drone can
    // simply fly over it -- an ambush spring that can't touch what it's aimed at
    // costs nothing. One extra leg, fired while the drone is still inbound to the
    // ATGM bank (well before it arrives at [38,25]), swings it over [13,20] and
    // back onto its schedule: the alley-row leg below (28 s, see its note) is untouched by it, and it
    // still reaches the alley row on time to finish `find_the_watch`. Measured
    // robust across a 2+ second window (t=8.4-10.5) for this leg alone; outside
    // it the drone is shot down before finishing the three kr_watch posts.
    at(9, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(13, 20) }));
    // GH-707 (30 Oct): 22 s -> 28 s. With the loaned medic team in the force every later entity id moves by one,
    // which re-rolls the watch posts' streams, and at 22 s the drone lost seed 8 (shot down at 26.5 s with one post
    // unidentified). Measured on the 30 sweep seeds for this leg's time: 14 s 17/30, 16 s 16, 18 s 28, 20 s 28, 22 s 29,
    // 24 s 29, then 25 s to 32 s 30/30 each. 28 s is the middle of that plateau.
    at(28, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 11) }));

    at(0, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(18, 20) }));
    at(0, () => sim.queueCommand({ kind: 'move', ids: eitan, ...M(27, 16) }));
    at(12, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(20, 16) }));
    at(30, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(24, 22) }));
    at(30, () => sim.queueCommand({ kind: 'move', ids: eitan, ...M(24, 22) }));
    // The drone is down (or its sortie is over) and a watch post is still not identified. An
    // alley sees along its own axis only, so the hulls go out of the ward's north gate to (29,16),
    // the foot of the eastern post's own column, once the families are in.
    for (let when = 35; when <= 1190; when += 5)
      at(when, () => {
        if (rt.objectiveStatus('find_the_watch') !== 'active') return;
        if (rt.objectiveStatus('get_two_in') === 'active' && when < 90) return;
        if (when % 20 !== 15) return;
        sim.queueCommand({ kind: 'attackMove', ids: [...eitan, ...jeep].filter((i) => sim.state.alive[i] === 1), ...M(29, 16) });
      });
  },
  {},
  'victory',
  'khan_rafid_1_recon',
  3
);

passiveAcrossSeeds('khan_rafid_2_foothold', 'khan_rafid_2_foothold (passive control)', 'defeat');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('khan_rafid_2_foothold', 'khan_rafid_2_foothold (medic only)', 'defeat', {}, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('khan_rafid_2_foothold', 'khan_rafid_2_foothold (line only)', 'defeat', {}, SWEEP_SEEDS, 'line');

// KR II (GH-382: the ward stands on a mound in a market plain, ring road at its foot) -- clear
// the ward with the hold force (rifles + one Eitan, both under the 0.3 structural-collateral
// threshold that arms `fire into protected structure (ward)`), while the Namer runs the eastern
// family up the east flank of the ring road and the jeep fetches the southern one. It enters the
// ward by a gate to unload, so its cannon can reach into the zone only from the gate. AT team and
// mortar stay south at the staging ground: their collateral (0.3, 0.7) is exactly the kind this
// mission bills for. Measured: VICTORY in 4.4 min, ROE 100 (pinned seed 424242). The Namer's
// leg is given 60 s: the lane-east ambush at [34,18] sits on its route, and on seeds 7 and 12 it
// takes the Namer's tracks at [34,20], short of the family (mobility kill, read off the world
// state). A player sees that on the unit card and sends something else: one of the ward's Eitans
// goes up the same ring road for the family (below), and `get_four_in` holds on all thirty seeds.
run(
  'khan_rafid_2_foothold',
  (sim, rt, ids, at) => {
    const inf = ids('inf_squad');
    const eitan = ids('apc_eitan');
    const jeep = ids('jeep_shoded');
    const namer = ids('ifv_namer');
    const at_team = ids('at_team');
    const mortar = ids('mortar_team');
    const drone = ids('recon_drone');
    const holdForce = [...inf, ...eitan];

    at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 23) }));
    at(0, () => sim.queueCommand({ kind: 'attackMove', ids: holdForce, ...M(24, 23) }));

    // Jeep: the close southern family, ten tiles from the start line.
    at(0, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(22, 32) }));
    at(15, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(24, 23) }));
    // The jeep's one move order at 15 s is lost if it is routed or pinned at that moment (seed 24: shot at by the
    // patrolling technical, it stood on the family for the rest of the clock). A player re-orders a stopped jeep.
    for (let when = 20; when <= 200; when += 5)
      at(when, () => {
        const j = jeep.filter((i) => sim.state.alive[i] === 1 && sim.state.moving[i] === 0 && sim.state.posY[i] > fx.from(26));
        if (j.length > 0 && rt.objectiveStatus('get_four_in') === 'active') sim.queueCommand({ kind: 'move', ids: j, ...M(24, 23) });
      });

    // Namer: the eastern family up the east flank of the ring road.
    at(0, () => {
      sim.queueCommand({ kind: 'move', ids: namer, ...M(33, 30) });
      sim.queueCommand({ kind: 'move', ids: namer, ...M(34, 13), append: true });
    });
    // GH-707 (30 Oct): the first of the ward's Eitans also goes up the east ring road at once, a second carrier for
    // the eastern family, which the lane-east RPG, the mortar and the pinned family make the hardest of the three
    // (with the medic team in the force the lane ambush took the Namer's tracks at 55 s on 424242, and the family,
    // pinned and routed, would not board the replacement Eitan sent then: 0 stars). Whichever hull the family reaches
    // first takes it in.
    const eastRunner = eitan.slice(0, 1);
    at(0, () => {
      sim.queueCommand({ kind: 'move', ids: eastRunner, ...M(33, 30) });
      sim.queueCommand({ kind: 'move', ids: eastRunner, ...M(34, 14), append: true });
    });
    at(60, () => sim.queueCommand({ kind: 'move', ids: eastRunner, ...M(24, 23) }));
    at(60, () => {
      sim.queueCommand({ kind: 'move', ids: namer, ...M(33, 24) });
      sim.queueCommand({ kind: 'move', ids: namer, ...M(24, 23), append: true });
    });

    // A Namer that cannot move short of the eastern family (seeds 7 and 12: the lane ambush takes its
    // tracks at [34,20]) is replaced by one of the ward's Eitans, up the east ring road past it to the
    // family and back.
    let sent = false;
    for (let when = 10; when <= 240; when += 5)
      at(when, () => {
        if (sent || rt.objectiveStatus('get_four_in') !== 'active') return;
        if (!namer.some((i) => sim.state.alive[i] !== 1 || sim.state.mobilityKilled[i] === 1)) return;
        sent = true;
        sim.queueCommand({ kind: 'unload', ids: namer.filter((i) => sim.state.alive[i] === 1) });
        const runner = eitan.filter((i) => sim.state.alive[i] === 1).slice(0, 1);
        sim.queueCommand({ kind: 'move', ids: runner, ...M(33, 22) });
        sim.queueCommand({ kind: 'move', ids: runner, ...M(34, 14), append: true });
        at(when + 45, () => sim.queueCommand({ kind: 'move', ids: runner, ...M(24, 23) }));
      });
    at(0, () => sim.queueCommand({ kind: 'move', ids: at_team, ...M(26, 40) }));
    at(0, () => sim.queueCommand({ kind: 'move', ids: mortar, ...M(22, 41) }));
  },
  {},
  'victory',
  'khan_rafid_2_foothold'
);

passiveAcrossSeeds('khan_rafid_3_clearance', 'khan_rafid_3_clearance (passive control)', 'defeat');

// KR III (GH-382: the garden souk) -- O-KR4's measurement gate. `structure_penalty_mult: 2` ships
// as authored: the vanguard (rifles + the Lavi + the sniper) walks straight at the
// souk alley, which enters the `souk` zone before it is in weapon range of either garrisoned
// shanty -- `zone_entered(souk)` fires the `commit` trigger first, and a `commit`/`withdraw_to`
// order calls `leaveStructure` on a garrisoned unit exactly as an explicit move does
// (sim.ts:1927), so the souk garrison is walking in the open by the time anyone is close enough
// to shoot at their buildings. The civic hall (SW ward) is never engaged -- `roe_penalty` 30 keeps
// it off `selectStructureTarget` entirely -- and the store's secondary is skipped outright, since
// its warehouse garrison has no commit trigger of its own. Three families sit in walled
// orchards, one gap each, and the plan takes one per carrier: the jeep the south-east orchard
// (through the gap in its west wall), the second Eitan the east orchard (gap in its south wall),
// the Namer the west orchard, the longest drive, so it is given 45 s before it turns for the
// ward. Six in, the objective's count, is those three. The first Eitan does not go with the
// vanguard (see the souk comment in the plan): it travels separately, via (29, 27), then
// attack-moves to (28, 18) at t=11, and the drone moves to (24, 30) first and sweeps to (24, 18)
// at t=30. Measured (GH-279 Task 1): VICTORY in 1.1-1.2 min, ROE 95 (pinned seed), 30 of 30
// seeds. That is a floor with the puzzle removed, and the ladder is where the real difficulty
// lives (see the PR table).
const khanRafid3Plan: Plan = (sim, _rt, ids, at) => {
  const inf = ids('inf_squad');
  const eitan = ids('apc_eitan');
  const jeep = ids('jeep_shoded');
  const namer = ids('ifv_namer');
  const lavi = ids('mbt_lavi');
  const sniper = ids('sniper_team');
  const at_team = ids('at_team');
  const mortar = ids('mortar_team');
  const drone = ids('recon_drone');
  const vanguard = [...inf, ...lavi, ...sniper];

  // The souk family at [21, 20] is walked out by the rifles (GH-279 ruling a: an aircraft overhead
  // moves nobody, so the drone no longer does it). The rifles are the intended shepherd, so no
  // transport should come within 4 tiles of the family first: a civilian who breaks boards the
  // first hull in id order with a free seat inside four tiles, and one that chases a vehicle
  // driving past stalls short of it (measured, 7 of 30 seeds lost with the Eitan on the x=26 column at t=20, passing (25.9, 21-22)).
  // The first Eitan therefore leaves the vanguard and comes up the east side to the alley's east
  // end, [28, 18] (7.3 tiles from the placement point [21, 20]), instead of to [24, 18], and the
  // drone holds in the street until t=30 before it sweeps to [24, 18].
  // Measured: `kill_the_block_commander` goes a -> c; the plan takes 0.9 -> 1.1-1.2 min; the pinned
  // seed reads ROE 95 / 265 credits / 14 out, 30 of 30 seeds; the max-tier line goes 95 -> 90 and
  // 265 -> 260. This Eitan/drone combination is a search-fitted point, not a derived one (the
  // variants tried are in the GH-279 Task 1 report), and the pinned credits depend on the drone
  // surviving the alley: do not retune it blind.
  at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 30) }));
  at(30, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 18) }));
  at(0, () => sim.queueCommand({ kind: 'attackMove', ids: vanguard, ...M(24, 18) }));
  at(0, () => sim.queueCommand({ kind: 'move', ids: [eitan[0]], ...M(29, 27) }));
  at(11, () => sim.queueCommand({ kind: 'attackMove', ids: [eitan[0]], ...M(28, 18) }));

  // South-east orchard family, through its one gap on the west wall, then to the ward.
  at(0, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(40, 34) }));
  at(30, () => sim.queueCommand({ kind: 'move', ids: jeep, ...M(10, 35) }));

  // Namer takes the west orchard family (the longest drive: ~45 tiles, so it gets 45 s, not 25), well clear of the souk fight.
  at(0, () => sim.queueCommand({ kind: 'move', ids: namer, ...M(7, 17) }));
  at(45, () => sim.queueCommand({ kind: 'move', ids: namer, ...M(10, 35) }));

  // Second Eitan takes the east orchard family out through the gap in its south wall.
  at(0, () => sim.queueCommand({ kind: 'move', ids: [eitan[1]], ...M(40, 17) }));
  at(35, () => sim.queueCommand({ kind: 'move', ids: [eitan[1]], ...M(10, 35) }));

  at(0, () => sim.queueCommand({ kind: 'move', ids: at_team, ...M(24, 36) }));
  // GH-707 P3: the mortar stays on the start line. Brought up to (22, 38) its rounds on the souk's
  // squads landed on their own wounded beside them (seed 25: five charged kills by t=102, Conduct
  // 66 and one star); the souk is taken with direct fire.
  void mortar;

  // GH-707 P3: men now fall wounded in the souk, and a wounded enemy on the square holds the capture
  // contested until he bleeds out (60 s), long enough for the reinforcing militia to walk in
  // unseen and hold it for good (seeds 1 and 26: the rifles had stopped short at y 33-36, the
  // Lavi and the sniper alone on the square). A player whose souk reads contested keeps his
  // vanguard on it: from t=60, every 15 s while it is not his, the vanguard goes at the nearest
  // contact he has seen in the souk, or back to the alley's east end when there is none.
  const pic = new Picture(sim);
  const SOUK = [16, 11, 17, 14] as const;
  for (let when = 2; when <= 1190; when += 2) at(when, () => pic.update());
  for (let when = 60; when <= 1190; when += 15)
    at(when, () => {
      if (_rt.objectiveStatus('take_the_souk') !== 'active') return;
      const c = pic.nearest(24, 18, SOUK);
      const live = vanguard.filter((u) => sim.state.alive[u] === 1);
      sim.queueCommand({ kind: 'attackMove', ids: live, ...(c ? M(c.x, c.y) : M(26, 16)) });
    });

  // A carrier lost on the way to its orchard leaves that family behind. Since a hit suppresses
  // (2026-10-13), seed 29 lost the east-orchard Eitan by t=15 and five came in, not six. A player
  // who sees his carrier die sends another: once the souk is his (t=60 on), a dead carrier's
  // orchard goes to the nearest living carrier with no passengers, and any carrier holding
  // passengers is driven to the ward when it stops.
  const orchards: [number[], number, number][] = [
    [jeep, 40, 34],
    [namer, 7, 17],
    [eitan.slice(1, 2), 40, 17],
  ];
  const carriers = [...jeep, ...namer, ...eitan];
  const passengersIn = (v: number): boolean => {
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && sim.state.carriedBy[i] === v) return true;
    return false;
  };
  const sent = new Set<number>();
  for (let when = 60; when <= 290; when += 5)
    at(when, () => {
      if (_rt.objectiveStatus('get_six_in') !== 'active') return;
      for (const v of carriers) {
        if (sim.state.alive[v] === 1 && passengersIn(v) && sim.state.moving[v] === 0) sim.queueCommand({ kind: 'move', ids: [v], ...M(10, 35) });
      }
      orchards.forEach(([own, x, y], k) => {
        if (sent.has(k) || own.some((u) => sim.state.alive[u] === 1)) return;
        const free = carriers.filter((v) => sim.state.alive[v] === 1 && !passengersIn(v));
        if (free.length === 0) return;
        const d = (v: number) => (fx.toNumber(sim.state.posX[v]) - x) ** 2 + (fx.toNumber(sim.state.posY[v]) - y) ** 2;
        const v = free.reduce((a, b) => (d(b) < d(a) ? b : a));
        sim.queueCommand({ kind: 'move', ids: [v], ...M(x, y) });
        sent.add(k);
      });
    });
};

run(
  'khan_rafid_3_clearance',
  khanRafid3Plan,
  {},
  'victory',
  'khan_rafid_3_clearance'
);

// F1 / ruling R2(b): gate-open probe -- breach_team (stars_min 12) reached via
// gateLedger({}, 6), proving the mission's fresh inf_squad placement resolves
// to breach_team once the gate is open. Same plan body as the run above.
run(
  'khan_rafid_3_clearance',
  khanRafid3Plan,
  gateLedger({}, 6),
  'victory',
  'khan_rafid_3_clearance (gate open)',
  2,
  'breach_team'
);

// Bought-gate probe (brigade economy step 2, spec 2026-09-15 §4.4): the same plan
// on a bare `{}` ledger -- no stars, no Conduct -- but with breach_team recorded as
// bought. `unlockOf`'s bought flag short-circuits `unlockReason` before either earned
// check runs, so `resolveUpgrades` fields breach_team here exactly as the gate-open
// probe above does with 6 stars. `label === id` keeps this out of both ladders.
run(
  'khan_rafid_3_clearance',
  khanRafid3Plan,
  {},
  'victory',
  'khan_rafid_3_clearance (bought)',
  2,
  'breach_team',
  new Set(['breach_team'])
);

// Price-only-closed probe (review finding, spec 2026-09-15 §4.4): guards the exact
// divergence this harness's own `kdfUnlockGate` used to have with `main.ts` -- it
// dropped `price` on the floor, so a gate with NO earned field and a price alone read
// as OPEN here (`unlockReason` treats a gate with nothing set as unlocked) while the
// app correctly read it LOCKED. `gateOf` hands `breach_team` a synthetic `{ price: 850
// }` gate -- price only, no stars, no Conduct, no `bought` -- bypassing the real
// unit-data mapping entirely so the assertion is about `resolveUpgrades` +
// `unlockReason`'s shared contract, not about today's `breach_team` JSON (which also
// carries `stars_min: 12` and would already read closed either way). Expect the
// placement to field the un-upgraded base body, `inf_squad` (`data/missions/
// khan_rafid_3_clearance.json`'s own `starting_force` entry), never `breach_team`.
run(
  'khan_rafid_3_clearance',
  khanRafid3Plan,
  {},
  'victory',
  'khan_rafid_3_clearance (price-only closed)',
  2,
  'inf_squad',
  new Set(),
  (unitId) => (unitId === 'breach_team' ? { price: 850 } : undefined)
);

// --- Marj: Khan Rafid IV, Second Floor (The Long Ground, town 3's fourth mission) -------------------------------------------
//
// `bring_both_out` (300 s) is the failable primary, so the passive control loses on that clock (`objective:bring_both_out`) after the
// minder has led the two off at 230 s, and it must have evacuated NOBODY (`ZERO_EVACUATION`, `passive-sweep.ts`: the outcome name alone
// would pass a control that lost for the wrong reason). The plan (`plans/khan_rafid_4.ts`) takes the people out by jeep, then draws
// the guards down the stair and kills them: a man in the block cannot be shot at, so `kr4_second_floor_comes_down` is what makes the
// first primary reachable at all. It runs on the empty ledger, as the other Khan Rafid plans do.
passiveAcrossSeeds('khan_rafid_4_clearance', 'khan_rafid_4_clearance (passive control)', 'defeat');
run('khan_rafid_4_clearance', kr4Plan, {}, 'victory', 'khan_rafid_4_clearance');

// --- Marj: Deir Amun -------------------------------------------------------------

passiveAcrossSeeds('deir_amun_1_recon', 'deir_amun_1_recon (passive control)', 'defeat');

// DA I -- the escort and the lone Yahalom team go down the gully bed
// TOGETHER: soloing the engineers (see the naive plan below) leaves them to
// the militia guarding the mouth with nothing shooting back, and the team
// dies mid-approach with the route never charged. Escorted, the mouth's
// guards die to the escort's own weapons well before the charge starts.
// `find_the_crew` needs all three `da_diggers`-tagged units identified,
// including the one placed near the hamlet lane rather than at the mouth --
// the escort's own advance on (9,18) identifies the other two.
//
// The two carrying secondaries are both owed to the drone, and both are a
// STANDOFF problem, not a route problem: flying directly onto either target
// (the shipped plan's own shape) puts the drone inside a threat's weapon
// range for exactly as long as it takes to identify, and that dwell is what
// kills it -- the plain run reads `find_the_chief=a find_the_gap_gun=a`, the
// max-tier replay of the SAME orders reads `find_the_chief=c` on hp alone
// (150 vs 120), never the gap gun. Two threats, not one, sit on this route:
// `militia_cell` at (21,22) (`da_diggers`, weapon range/sight 7 tiles, both
// ground and air), and a SECOND ambush the shipped plan never accounted for
// -- two `militia_cell` sit `in_tunnel: "da_tn_lane"`, pre-dug, vent at
// (27,18), one tile from the digging chief's own spoil at (28,17)
// (data/maps/deir_amun.json's tunnels). A pre-dug vent starts OPEN
// (sim.ts:1408), and `stepSurfacing` springs it the instant anything
// friendly closes inside the militia's own EFFECTIVE range from the vent --
// 5.5 tiles, not the full 7 (`hasTargetFrom` gates on `effectiveRangeSq`,
// sim.ts:2858-2872) -- so approaching the chief at all wakes two rifles at
// point-blank range. The west gap gun itself costs nothing: `rpg_team`'s
// `rpg7` declares `can_target: ["ground"]` only
// (data/units/enemy/rpg_team.json), so it can spring on the drone
// (`checkAmbushSpring` reads raw proximity, not weapon compatibility) and
// never actually fire on it -- closing to identify it is free.
//
// The plan: identify the militia from (21,30), 8 tiles down the open column
// at x=21 (both `h` clusters that block the row sit at x=18-20 and x=22-24,
// never at the militia's own x=21) -- outside its 7-tile envelope, so the
// drone takes zero fire. Identify the chief from (28,25), 7.07 tiles from
// the vent -- outside the 5.5-tile spring range, so the vent stays shut.
// Then loop the vent's whole danger circle rather than cut back through it:
// east to (34,25) and (34,11) (a comfortable 7+ tiles off the vent the
// entire climb, past a warehouse block that sits further west), then west
// along the open row at y=11 to (18,11), closing on the gap gun directly --
// safe by the weapon fact above. Measured against the un-shifted escort:
// zero drone HP lost, all four `locate`/`collapse` targets identified.
//
// The escort/engineers/charge are the SAME orders the un-shifted plan used
// to complete `bring_down_the_west` -- shifted fifteen seconds later on
// their own clock, not restructured, because the drone's honest route needs
// the mission whole past the point the un-shifted timing ends it (~36s) and
// `chargeTunnel` issued while the squad is mid-approach (rather than at the
// same relative offset from ITS OWN start) drops the order entirely: tested
// by hand at +22s on the unshifted clock, the squad drifts off the route
// under fire from the militia group's own counter-commit and the charge
// never fires, reading DEFEAT on the 240s `bring_down_the_west` deadline.
// The shift reproduces the escort's own approach tick-for-tick, fifteen
// seconds later, and the charge lands exactly as it always did. Measured:
// VICTORY in 0.9 min, ROE 100, roster out 6 (up from 5 -- the drone finds
// both men and comes home, where the shipped plan spent it as the third
// star's price).
run(
  'deir_amun_1_recon',
  (sim, rt, ids, at) => {
    const drone = ids('recon_drone');
    const yahalom = ids('yahalom_squad');
    const inf = ids('inf_squad');
    const at_team = ids('at_team');
    const eitan = ids('apc_eitan');
    const escort = [...inf, ...at_team, ...eitan];

    // Drone: militia standoff, then the chief's standoff, then loop the
    // vent's danger circle to close on the gap gun. See the comment above
    // for why each stop is placed exactly there.
    at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(21, 30) }));
    at(13, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(28, 25) }));
    at(27, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(34, 25) }));
    at(30, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(34, 11) }));
    at(37, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(18, 11) }));

    // Escort and engineers go down the gully bed together toward the west
    // route -- the un-shifted plan's own orders, fifteen seconds later.
    at(15, () => sim.queueCommand({ kind: 'attackMove', ids: escort, ...M(9, 18) }));
    at(15, () => sim.queueCommand({ kind: 'move', ids: yahalom, ...M(9, 18) }));
    at(45, () => sim.queueCommand({ kind: 'chargeTunnel', ids: yahalom, tunnel: 0 }));
    // GH-1360 S3b: a second look. In the assembly layout the drone starts in the rear rank at (26.5, 46.5), 4 tiles
    // further from its first stand-off than its authored (24, 43), so it dwells there about 2 s less on the same
    // clock; on sweep seed 12 the crew's third member (the militia cell at (21, 22)) was never identified,
    // `find_the_crew` stayed open and the mission ran out at 12 min (29 of 30). From 50 s, if the crew is still
    // unfound, the drone flies back to that same stand-off once. Sweep seeds: 30 of 30, layout on and off.
    let lookedAgain = false;
    for (let w = 50; w <= 120; w += 5)
      at(w, () => {
        if (lookedAgain || rt.objectiveStatus('find_the_crew') !== 'active' || sim.state.alive[drone[0]] !== 1) return;
        lookedAgain = true;
        sim.queueCommand({ kind: 'move', ids: drone, ...M(21, 30) });
      });
  },
  {},
  'victory',
  'deir_amun_1_recon',
  3
);

passiveAcrossSeeds('deir_amun_2_foothold', 'deir_amun_2_foothold (passive control)', 'defeat');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('deir_amun_2_foothold', 'deir_amun_2_foothold (medic only)', 'defeat', {}, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('deir_amun_2_foothold', 'deir_amun_2_foothold (line only)', 'defeat', {}, SWEEP_SEEDS, 'line');

// DA II -- both Yahalom teams charge `da_tn_pump` together the moment the
// hold force clears the yard's one gate, then pull straight back out: their
// job is done at t=34s and there is nothing to gain by leaving an
// irreplaceable engineer team parked in a compound a `charge_squad` is timed
// to reach (`timer_s(180)`). The holding force then SPLITS across two points
// a few tiles apart inside the yard -- one kamikaze hit (splash 1.6 tiles)
// catches whichever cluster it reaches, not both -- and the mortar stays
// well back at the staging ground the whole mission, off the flagged
// `hamlet` rectangle and out of splash range of the drone. This is the
// `economy` mission: `requestBuild('inf_squad')` fires on a schedule from
// t=60s once the camp is up, spending logistics on replacements rather than
// banking them. Measured: VICTORY in 4.75 min, ROE 70 (five flagged-zone
// deductions over eight minutes of contact -- comfortably clear of the 40
// floor, but the highest cost of any plan in the arc, matching the design's
// own read that this is the arc's most attrition-heavy foothold).
// GH-382 re-homed it onto deir_amun_2 (the pump yard on its spur in the bend): the plan is the
// same shape on new coordinates -- the hold force stands on the gate tile (15,32) and the yard
// floor behind it, both Yahalom teams walk to the mouth (14,28) and charge it at t=35s, and the
// vent they are defusing is in the bed behind the wall. Measured over 12 seeds: VICTORY 12/12 in
// 5.7-6.1 min (before: 4.8-6.4), ROE 97 (before 70), stars 2.
const deirAmun2Plan: Plan = (sim, rt, ids, at) => {
  const yahalom = ids('yahalom_squad');
  const inf = ids('inf_squad');
  const at_team = ids('at_team');
  const mortar = ids('mortar_team');
  const eitan = ids('apc_eitan');
  const namer = ids('ifv_namer');
  const drone = ids('recon_drone');

  const holdForce = [...inf, ...eitan, ...namer];
  at(0, () => sim.queueCommand({ kind: 'attackMove', ids: holdForce, ...M(15, 31) }));
  at(0, () => sim.queueCommand({ kind: 'move', ids: yahalom, ...M(14, 29) }));
  at(35, () => sim.queueCommand({ kind: 'chargeTunnel', ids: yahalom, tunnel: 0 }));
  at(50, () => sim.queueCommand({ kind: 'move', ids: yahalom, ...M(24, 40) }));

  // Garrison overhaul (Task 9, L-3). Cause: the militia_cell garrisoned in the concrete pump
  // house (17,27) shoots the Yahalom teams at the mouth from its window 3-4 tiles away (41
  // rifle hits on seed 4, both teams routed or dead before the 8 s charge completes), and no
  // weapon here brings that house down before ~125 s. So the mouth is SCREENED instead: a
  // chain of smoke on (14,30), laid every eight or nine seconds from the Yahalom's approach
  // through the end of the charge by units already there. Each screen blocks the window's line
  // for ~5 s and thins it for ~13 s, and the next tops the tiles back up. That spot covers the
  // lower half of every line from the house to the spoil, the only half a plume two levels
  // tall can stop from an eye two floors up (G3).
  const screens: [number, number[]][] = [
    [15, yahalom.slice(0, 1)],
    [24, yahalom.slice(1, 2)],
    [32, eitan.slice(0, 1)],
    [40, eitan.slice(1, 2)],
  ];
  for (const [when, who] of screens) at(when, () => sim.queueCommand({ kind: 'smoke', ids: who, ...M(14, 30) }));
  // GH-707 P3: on seed 15 both teams were pinned at the mouth before the 8 s charge completed
  // (a pinned team cannot work a charge), and the plan had already walked them back out at t=50,
  // so the door stayed open past its four minutes. A player whose door is still up tries again:
  // from t=70, every 25 s while it stands, the Eitans screen the mouth and the teams go back.
  for (let when = 70; when <= 200; when += 25) {
    at(when, () => {
      if (rt.objectiveStatus('shut_the_door') !== 'active') return;
      const live = yahalom.filter((u) => sim.state.alive[u] === 1);
      if (live.length === 0) return;
      sim.queueCommand({ kind: 'smoke', ids: eitan.filter((u) => sim.state.alive[u] === 1).slice(0, 1), ...M(14, 30) });
      sim.queueCommand({ kind: 'chargeTunnel', ids: live, tunnel: 0 });
    });
    at(when + 20, () => {
      if (rt.objectiveStatus('shut_the_door') !== 'complete') return;
      sim.queueCommand({ kind: 'move', ids: yahalom.filter((u) => sim.state.alive[u] === 1), ...M(24, 40) });
    });
  }

  // Once the door is down, split the holding force: two at the gate, the
  // rest at the interior, so one kamikaze cannot reach everyone at once.
  at(55, () => {
    sim.queueCommand({ kind: 'move', ids: [inf[0], eitan[0]], ...M(15, 31) });
    sim.queueCommand({ kind: 'move', ids: [inf[1], inf[2], eitan[1], ...namer], ...M(15, 28) });
  });

  at(0, () => sim.queueCommand({ kind: 'move', ids: at_team, ...M(14, 30) }));
  at(0, () => sim.queueCommand({ kind: 'move', ids: mortar, ...M(24, 40) }));
  at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(15, 31) }));
  // GH-421: with vehicle ranks 3 deep the hold force's slots take the tiles round (15,31) and the
  // drone, ordered last, parks at (15.5,34.5), a hover in the open that the Sarim mortar crew lays
  // onto: it died at t=47 (tick 943, by the mortar_crew) and the starting force came home one short,
  // credits 227 -> 217. With 2-deep ranks it parked at (17.5,33.5) and was gone from there by t=30.
  // A player pulls a spotter back once the shells start: from t=30 it goes to the staging ground
  // beside the mortar team, off the yard, and the drone comes home as it did before.
  at(30, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(22, 40) }));

  // F4 Task 10 (Step 2): the camp's rally point is the pump gate the hold force takes, `M(15, 31)`,
  // beside the `pump_gate` marker (15,32) and 6.5 tiles from the camp exit (20.5,34.5). Every squad
  // bought below leaves the camp on a no-sweep attack-move to the gate and fights there. The camp's
  // 6-tile radius covers `pump_gate`, so the line pauses during that fight (D1, ruled 6 Oct).
  // Measured against the no-rally plan (30 seeds): headroom 445 -> 446 s, banking 939/171 -> 938/170,
  // side-1 end population 7 -> 8; VICTORY 30/30 either way.
  // A refused rally must fail loudly: setRally answers false for a blocked or off-map tile, and a
  // plan that silently ran without it would be measuring the no-rally figures.
  at(0, () => {
    if (!rt.setRally(0, fx.from(15), fx.from(31))) {
      console.error('deir_amun_2_foothold: FAILED -- setRally(0, 15, 31) was refused; the plan\'s camp rally is not set');
      process.exitCode = 1;
    }
  });

  // Spend logistics as it lands, once the camp is producing.
  for (let when = 60; when <= 420; when += 40) {
    at(when, () => void rt.requestBuild('inf_squad'));
  }
};

run(
  'deir_amun_2_foothold',
  deirAmun2Plan,
  {},
  'victory',
  'deir_amun_2_foothold'
);

// F1 / ruling R2(b): gate-open probe -- breach_team (stars_min 12) reached via
// gateLedger({}, 6), proving the mission's fresh inf_squad placement resolves
// to breach_team once the gate is open. Same plan body as the run above.
run(
  'deir_amun_2_foothold',
  deirAmun2Plan,
  gateLedger({}, 6),
  'victory',
  'deir_amun_2_foothold (gate open)',
  2,
  'breach_team'
);

passiveAcrossSeeds('deir_amun_3_subterranean', 'deir_amun_3_subterranean (passive control)', 'defeat');

// DA III -- the sequencing problem the design is built on. Each Yahalom team
// takes two of the four routes, charging from the MOUTH rather than the
// vent -- every one of the four is stocked, but its occupants surface at the
// far VENT, tiles away, so a charge worked from the mouth side never wakes
// them (the same trick beit_sahwan_4_subterranean's plan uses). The tell:
// the west team's own two-route schedule (t=20 charge, t=35 retask, t=50
// charge) works for both its routes, but the identical schedule on the east
// team loses `da_tn_north`'s charge outright -- a `move`/`attackMove` order
// clears `chargeOrder` (sim.ts), so retasking the team to its second mouth
// before the first charge actually finishes cancels it silently, and
// `da_tn_north` never comes down. East's schedule below is stretched to
// t=60/75 for exactly this reason, confirmed by the `tunnelCollapsed`
// trace: all four routes down by t=87s. The heavy force (Namer, Lavi, AT
// team) takes the spoil field directly, since the chief never leaves it.
// Measured: VICTORY in 1.45 min, ROE 85.
// GH-382 re-homed it onto deir_amun_3, where the force starts on the plateau and comes down a
// ravine whose foot is a stocked vent (the north route's in the west chute, the east route's on
// the road). Fixed charge times won 5 of 12 seeds there, because a crew that reaches a mouth
// late, or dead, never charges; each pair now walks to its mouth behind an escort that goes
// 20 s ahead, charges once it stands within two and a half tiles, and moves to its second mouth
// when the first route is down. Route indices are the map's own order: lane 0, yard 1, north 2,
// east 3.
run(
  'deir_amun_3_subterranean',
  (sim, _rt, ids, at) => {
    const yahalom = ids('yahalom_squad');
    const inf = ids('inf_squad');
    const at_team = ids('at_team');
    const mortar = ids('mortar_team');
    const eitan = ids('apc_eitan');
    const namer = ids('ifv_namer');
    const lavi = ids('mbt_lavi');
    const drone = ids('recon_drone');

    const west = [yahalom[0]];
    const east = [yahalom[1]];
    const westEscort = [inf[0], inf[1], eitan[0]];
    const eastEscort = [inf[2], inf[3], eitan[1]];
    const chiefForce = [...namer, ...lavi, ...at_team];

    // Both pairs start on the plateau, so a fixed charge time is a coin flip on the new
    // ground (5 of 12 seeds won with one): the crew walks to each mouth, charges once it
    // stands within two and a half tiles, and moves on when the route is down. West pair:
    // da_tn_lane (mouth [23,24] = route 0) then da_tn_yard ([26,27] = route 1); east pair:
    // da_tn_north ([24,22] = route 2) then da_tn_east ([30,24] = route 3). GH-382.
    const LEAD = 20;
    const crew = (team: number[], escort: number[], legs: { tunnel: number; mouth: [number, number] }[]) => {
      let k = 0;
      let phase: 'go' | 'charge' = 'go';
      let since = 0;
      let down = false;
      for (let s = 0; s <= 280; s++) {
        at(s, () => {
          const live = team.filter((i) => sim.state.alive[i] === 1);
          const leg = legs[k];
          if (!leg || live.length === 0) return;
          if (phase === 'go') {
            if (s === since || s % 10 === 0) {
              sim.queueCommand({ kind: 'attackMove', ids: escort, ...M(leg.mouth[0], leg.mouth[1]) });
              // The foot of each ravine is a stocked vent (the north route's in the west chute, the
              // east route's on the road): the escort goes down first and the charge crew follows.
              // GH-3293: the crews come down the EAST road, behind the armour. The west chute is one lane of boulders
              // with a stocked vent at its foot; while squads had no bodies the crews walked through the escort held
              // there, and with bodies they wait behind it under the vent's fire (both down by 70 s on seeds 5 and 14).
              if (k === 0 && !down) {
                const y = Number(sim.state.posY[live[0]]) / 65536;
                const x = Number(sim.state.posX[live[0]]) / 65536;
                if (y >= 19 || s - since > 70) down = true;
                else if (s >= LEAD) sim.queueCommand({ kind: 'move', ids: live, ...(x >= 37.5 ? M(39, 20) : M(39, 11)) });
              }
              if (k > 0 || (down && s >= LEAD)) sim.queueCommand({ kind: 'move', ids: live, ...M(leg.mouth[0], leg.mouth[1]) });
            }
            const px = Number(sim.state.posX[live[0]]) / 65536;
            const py = Number(sim.state.posY[live[0]]) / 65536;
            if (Math.hypot(px - leg.mouth[0], py - leg.mouth[1]) <= 2.5 || s - since > 90) {
              sim.queueCommand({ kind: 'chargeTunnel', ids: live, tunnel: leg.tunnel });
              phase = 'charge';
              since = s;
            }
          } else if (sim.tnAlive[leg.tunnel] === 0 || s - since > 60) {
            k++;
            phase = 'go';
            since = s;
          }
        });
      }
    };
    crew(west, westEscort, [{ tunnel: 0, mouth: [23, 24] }, { tunnel: 1, mouth: [26, 27] }]);
    crew(east, eastEscort, [{ tunnel: 2, mouth: [24, 22] }, { tunnel: 3, mouth: [30, 24] }]);

    // Heavy force takes the spoil field and kills the chief.
    at(0, () => sim.queueCommand({ kind: 'attackMove', ids: chiefForce, ...M(28, 35) }));

    at(0, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(28, 30) }));
    at(0, () => sim.queueCommand({ kind: 'move', ids: mortar, ...M(22, 6) }));
  },
  {},
  'victory',
  'deir_amun_3_subterranean'
);

// --- Sur: Tel Marum -----------------------------------------------------------

// Tel Marum I — the picture, taken from dead ground.
//
// Round 1 shipped `picture` as an untargeted `locate` (count N of ANY
// identified hostile). That was the actual bug: it let the pursuit waves
// below feed the same objective they were meant to punish passivity for
// dodging, so a heavy wave produced a free VICTORY for a player who gave no
// orders, and a light one produced a stalemate no wave volume could break.
// The primary is now four separately TARGETED `locate`s -- one per named
// garrison tag (tm_pocket_east, tm_pocket_west, tm_spotter_west,
// tm_hvt_battery) -- exactly the shape `beit_sahwan_1_recon`'s `hvt_seen`
// already ships. A wave unit carries no such tag, so it is structurally
// unable to complete any of the four; only genuine recon of the wall and
// the battery can.
//
// The approach at (24,25), on the floor of the long valley (GH-382: `tel_marum_1`), gives three
// of the four for the price of waiting: sight 16 reaches both Kornet spurs and the west lip from
// there, but the spotter on the lip is 12.7 tiles out and the slowest to read, so the drone
// lingers 30 s. `find_battery` costs the sweep: the tube sits behind a six-row rock band, and the
// only floor line to it runs up the notch inside tm_picket_wide's rifles (weapon range 8, and
// air-capable -- the Kornets are ground-only). The west flank is covered by the lip's rifles; the
// EAST flank has nothing that shoots at air, so the shipped route goes round the east spur, up
// the open slope behind the band and stands off the plateau at range 11.
//
// Control: a player who gives no orders never moves the drone, so none of
// the four primaries can complete on their own -- and now, unlike round 1,
// nothing a wave carries can complete them either (a wave unit has no
// tm_pocket_east/tm_pocket_west/tm_spotter_west/tm_hvt_battery tag, so it is
// structurally unable to satisfy a targeted `locate`). That closes the
// round-1 exploit: this control cannot WIN, which is a real assertion --
// round 1's untargeted `picture` could be won by a passive player for free.
//
// It used to be that this control could not LOSE either, on the reasoning
// that wiping the starting force takes more wave volume than a "bring back
// the picture, not casualties" recon should carry -- see git history for
// the retired bounded-fallback measurement (6-vs-7-wave wipe thresholds).
// That reasoning no longer applies: per
// `docs/campaign/tel_marum/script-losable.md` (design decision O-C), this
// mission now carries `clear_the_valley_floor`, an `evacuate_before`
// primary with its own 300s deadline (herders placed on the valley floor,
// at [21,24]), so a passive player loses on that clock regardless of wave
// volume -- `checkEnd` fails the mission the instant the count never
// reaches 2 by t=300s. Measured (this session): DEFEAT at 5.00 min. See
// that document's §1/§2 for the new primary's shape. The shipped plan still
// wins, but it was edited under GH-279 ruling (a): the rifles, not the drone,
// walk the herders out (see the order at t=4 below).
passiveAcrossSeeds('tel_marum_1_recon', 'tel_marum_1_recon (passive control)', 'defeat');

run(
  'tel_marum_1_recon',
  (sim, _rt, ids, at) => {
    const drone = ids('recon_drone');
    const screen = ids('apc_eitan');
    const foot = ids('inf_squad');
    at(4, () => {
      // Screen forward to the hollow and stop there — out of the envelope.
      sim.queueCommand({ kind: 'move', ids: screen, ...M(24, 30) });
      sim.queueCommand({ kind: 'move', ids: foot.slice(1), ...M(23, 31) });
      // One squad walks the herders out. (22, 27) is 3.0-3.4 tiles from all three herders
      // (SHEPHERD_RADIUS_SQ is 4 tiles), and outside tm_spotter_west's sight 9. An aircraft walks
      // nobody out (GH-279 ruling a), so the drone does not: a ground unit must.
      sim.queueCommand({ kind: 'move', ids: [foot[0]], ...M(22, 27) });
      // The drone alone goes into the envelope. From the approach, on the floor of the long
      // valley, sight 16 reaches both spurs and the west lip -- but the spotter on the lip sits
      // 12.7 tiles out and is the slowest to read, so the drone lingers for 30 s.
      sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 25) });
    });
    // find_battery is the one the floor cannot give: the tube sits behind the rock band and the
    // only floor line to it runs up the notch under tm_picket_wide's rifles (range 8, and air-capable).
    // The WEST flank is no better -- the spotter's rifles cover it. The EAST flank has nothing
    // that shoots at air: the Kornet pockets are ground-only, so the drone rounds the east
    // spur, climbs the open slope behind the band and stands off the plateau at range 11.
    at(34, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(38, 28) }));
    at(44, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(45, 22) }));
    at(50, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(45, 10) }));
    at(58, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(36, 5) }));
  },
  {},
  'victory',
  'tel_marum_1_recon'
);

// Tel Marum II — the start line, and the man who calls the fire.
//
// The approach is 35 tiles on the third terrace of a slope that climbs in risers (GH-382:
// `tel_marum_2`). The posts watch part of it: the observer on the west shelf reads 12 of the 35
// tiles, the west pocket 17, the east pocket none, 17 between them -- measured through the real
// Sim in `tel_marum_ground.test.ts`, not estimated. The plan takes the whole column up the three
// ramps to the zone's south edge, which counts for the hold and is the cheapest ground in it,
// then sends the infantry up the west terraces to the shelf to kill the observer. Killing him
// removes one contact feeding the battery, but `sim.ts:2073` identifies per side, not per unit --
// other garrison Sarim can still hand the Grad eyes on the zone, so the hold is not proven
// uncontested by this kill alone (see mission II's own briefing, which already carries this
// caveat). The demolition party waits below the draw and goes up it when the Lavi has the head.
//
// Control: a player who gives no orders never enters the approach, so
// hold_for never starts and kill_spotter never fires, and `hold_for`/
// `eliminate_hvt` are still not among the three objective types `checkEnd`
// can ever fail on their own (only `raze`, `collapse`, both seconds-gated,
// and `evacuate_before` -- mission.ts:1361/1372/1423). But per
// `docs/campaign/tel_marum/script-losable.md` (design decision O-C), this
// mission now also carries `burn_the_ammo_point`, a `raze` primary with its
// own 300s deadline against a mission-raised `shanty` in the new
// `ammo_draw` zone -- a passive player never orders a demolition (the
// structure cannot be destroyed by ordinary weapon fire; see that
// document's Mission II write-up), so it stands at 300s and the primary
// fails. `checkEnd` returns DEFEAT on that clock regardless of the
// hold/HVT pair. Measured (this session): DEFEAT at 5.00 min.
passiveAcrossSeeds('tel_marum_2_foothold', 'tel_marum_2_foothold (passive control)', 'defeat');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('tel_marum_2_foothold', 'tel_marum_2_foothold (medic only)', 'defeat', {}, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('tel_marum_2_foothold', 'tel_marum_2_foothold (line only)', 'defeat', {}, SWEEP_SEEDS, 'line');

run(
  'tel_marum_2_foothold',
  (sim, _rt, ids, at) => {
    const armour = ids('apc_eitan');
    const tank = ids('mbt_lavi');
    const foot = ids('inf_squad');
    const at_ = ids('at_team');
    const mortar = ids('mortar_team');
    const demo = ids('demo_squad');
    at(1, () => {
      // Up the terraces by the ramps: the Eitans and the Lavi stop on the third terrace, inside
      // the approach zone and out of the pockets' reach; the mortar stays on the second, where
      // the riser hides it from everything on the shelf.
      sim.queueCommand({ kind: 'move', ids: armour, ...M(21, 28) });
      sim.queueCommand({ kind: 'move', ids: tank, ...M(24, 28) });
      sim.queueCommand({ kind: 'move', ids: at_, ...M(22, 29) });
      sim.queueCommand({ kind: 'move', ids: mortar, ...M(22, 33) });
      // The demolition party waits below the gully's mouth on the second terrace. Within 2 tiles
      // of the shanty's footprint it self-targets and burns it with no explicit `demolish`
      // order (`stepDemolition`'s automatic branch) -- script-losable.md section 1/2.
      sim.queueCommand({ kind: 'move', ids: demo, ...M(34, 34) });
    });
    at(20, () => {
      // Infantry climb the west terraces to the shelf and take the observer.
      sim.queueCommand({ kind: 'move', ids: foot, ...M(16, 26) });
    });
    at(60, () => sim.queueCommand({ kind: 'attackMove', ids: foot, ...M(15, 20) }));
    at(100, () => sim.queueCommand({ kind: 'attackMove', ids: tank, ...M(29, 27) }));
    // The observer down, the Lavi goes east onto the gully's far bank and clears it for the
    // demolition party. Until 2026-10-11 this leg was never written: an attack-move that had
    // arrived walked on by itself to the nearest contact its side remembered, and this plan's
    // victory rode on that hunt. A player's attack-move stops where it is sent now (the lead's
    // ruling), so the plan says what the hunt used to do on its own.
    // The rifles that took the observer come back down to the approach instead of going with it.
    // Sent east too, they were pinned at (24-25,21) on three seeds of thirty, 3-4 tiles from the
    // shanty, and the Grad's rockets aimed at them landed on the demolition party as it set its
    // charges (seeds 4, 6, 8: `burn_the_ammo_point` failed at 300 s, the party dead at the cache).
    // GH-707 (30 Oct): (36,19) -> (34,22). At (36,19) the Lavi stands a tile from the Kornet cell at (37,20), inside the
    // gun's minimum range of it and of any picket that comes up the bank, and with the medic team in the force (every later id
    // moved by one, the pickets' streams re-rolled) seed 22 lost the rifles, then the party, then the Lavi there. Measured on
    // the 30 sweep seeds for the Lavi's stand: (36,19) 29/30, (30,24) 29, (28,21) 30, (32,20) 30, (33,22) 30, (35,21) 30, (34,22) 30.
    at(104, () => sim.queueCommand({ kind: 'attackMove', ids: [...tank], ...M(34, 22) }));
    at(104, () => sim.queueCommand({ kind: 'move', ids: [...foot], ...M(21, 27) }));
    // Up the gully, one level below its banks, to the cache at its head.
    // GH-421 (vehicle separation): seed 8 sent the party at 130 s with a rifle picket coming down to
    // (31,17) on the far bank (140 s) while the Lavi stood at (36,19), 5 tiles off and not killing it
    // in 2,000 ticks; the party was shot at the cache at 174 s and `burn_the_ammo_point` failed at
    // 300 s. The party goes at 130 s as before when the player's picture shows nothing standing on the
    // bank (x 26-37, y 14-21), and otherwise waits, re-reading the picture each second, until 250 s,
    // while the rifles on the approach are sent at the nearest contact every 10 s. (An attack-move onto
    // the spot parked the Lavi ON the picket, inside its gun's minimum range, and a right-click
    // `attack` did not move it at all.)
    const pic = new Picture(sim);
    let demoSent = false;
    for (let sec = 130; sec <= 250; sec++)
      at(sec, () => {
        if (demoSent) return;
        pic.update();
        const left = pic.nearest(36, 19, [26, 14, 12, 8]);
        if (left !== undefined && sec < 250) {
          // An attack-move stops where it is sent, so someone has to be told to go and finish the picket.
          if (sec % 10 === 0) sim.queueCommand({ kind: 'attackMove', ids: [...foot], ...M(left.x, left.y) });
          return;
        }
        demoSent = true;
        sim.queueCommand({ kind: 'move', ids: demo, ...M(28, 23) });
      });
  },
  {},
  'victory',
  'tel_marum_2_foothold'
);

// Tel Marum III — the pass, taken the expensive way on purpose.
//
// The armour takes the switchback road (GH-382: `tel_marum_3`) and the foot take the defile
// (GH-802, the lead, 25 Oct: the plan takes the flank). The defile is ten tiles longer (64 against
// 54, measured), foot-only and reached by the Grad at seventeen; since GH-802 it holds the battery's
// relay (`tm_relay`, the carrying secondary and the third star) at its first bend, and a rifle team
// reaches its mouth at 40 s. The foot ATTACK-move up it: infantry fire only from a halt, so a plain
// move walks them past the relay and into the mouth without firing back (3.7 squads a run,
// flank-reward probe, 30 seeds) where an attack-move costs about one. The column stages in the second leg, behind
// the rib, where no post on the plateau can see it; two Lavis alone go up the exit column and onto
// the plateau, because they outrange both Kornet pockets, and the rest follow once the pass is
// quiet. One Eitan goes for the families -- and only one: a civilian boards the first hull in id
// order with a free seat within four tiles, and a Namer parked in the pass would keep them -- and
// drives them to the approach.
//
// Control: primaries `capture` (take_pass) and `eliminate_hvt`
// (kill_battery) are still not among the three objective types `checkEnd`
// can ever fail on their own (only `raze`, `collapse`, both seconds-gated,
// and `evacuate_before` -- mission.ts:1361/1372/1423). But per
// `docs/campaign/tel_marum/script-losable.md` (design decision O-C), this
// mission now also carries `get_the_block_out`, an `evacuate_before`
// primary reusing the `approach` zone/marker with its own 300s deadline
// (three families placed east of `town_block` at [27.5,5.5]) -- a passive
// player never shepherds them, so the count never reaches 2 by t=300s and
// `checkEnd` returns DEFEAT on that clock regardless of the pass/HVT pair.
// Measured (this session): DEFEAT at 5.00 min.
passiveAcrossSeeds('tel_marum_3_clearance', 'tel_marum_3_clearance (passive control)', 'defeat');

// Captured (not part of the shipped Tel Marum patch) so Umm Zeitoun -- the
// next town in the same region -- can thread the ledger the way the app
// actually does: one persistent campaign ledger, not a per-mission `{}`. Only
// the `run` call's return value changes here; the plan, its ledgerIn (`{}`),
// and its expectation are byte-identical to the shipped Tel Marum III patch.
const ledTelMarum3 = run(
  'tel_marum_3_clearance',
  telMarum3Plan,
  {},
  'victory',
  'tel_marum_3_clearance'
);

// --- Sur: Qarn Hadid -----------------------------------------------------------

// Qarn Hadid I -- Both Gates: one drone sortie finds both watch posts while
// the jeep and the Eitan run the two-vehicle round trip east for the road
// party.
//
// The drone's own flow-field routing prefers the low saddle for ANY
// northbound order -- the shoulder's five-level climb costs more than the
// loop around, the same terrain fact this map's doctrine test pins for foot
// -- so a waypoint straight up the saddle at [30,17] walks the drone directly
// under the picket patrolling [30,16]-[30,22] and gets it shot down before it
// ever sees a post. Sending it up the WEST side instead reaches [14,6] --
// 11+ tiles from both `qh_watch_shoulder` and the ditch gun, outside their
// own sight -- then a second waypoint at [28,4] sees the notch post from just
// as far. Both gate posts complete inside 76 seconds and the drone never
// takes a hit.
//
// The road party's own reach is the whole clock, exactly as the briefing
// says: the jeep and the Eitan each carry two, and once either is inside
// CivilianFlight's four-tile shepherd radius the families board and ride
// home -- well inside the 240-second deadline.
//
// Control: a passive force at [24,42] is seen by nothing (design.md's own
// measured fact: nothing in the scree sees `kdf_start` at sight 8, 9 or 12),
// so the tube never gets a target, nobody boards, and `get_the_road_party_
// clear` -- the only failable primary -- fails on the clock at 240s.
// `checkEnd` returns DEFEAT. The three `locate` primaries also stay
// incomplete on a passive run, but the evacuation clock is what ends it.
passiveAcrossSeeds('qarn_hadid_1_recon', 'qarn_hadid_1_recon (passive control)', 'defeat');

// (F1 Task 9 measured, kept for the lead: a drone sweep at the notch post (31,16) at 16 s would identify the
// low-gate post and end this mission at 0.3 min instead of 1.3, because it waits on that post alone from 18 s.
// Not shipped; Qarn Hadid I has no fire-support dock either, so the spending plan lives at Umm Zeitoun III.)
const ledQH1 = run(
  'qarn_hadid_1_recon',
  (sim, _rt, ids, at) => {
    const drone = ids('recon_drone');
    const jeep = ids('jeep_shoded');
    const eitan = ids('apc_eitan');
    at(1, () => {
      sim.queueCommand({ kind: 'move', ids: jeep, ...M(34, 31) });
      sim.queueCommand({ kind: 'move', ids: eitan, ...M(36, 32) });
      sim.queueCommand({ kind: 'move', ids: drone, ...M(14, 6) });
    });
    at(20, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(28, 4) }));
    at(45, () => {
      sim.queueCommand({ kind: 'move', ids: jeep, ...M(24, 39) });
      sim.queueCommand({ kind: 'move', ids: eitan, ...M(24, 39) });
    });
  },
  ledTelMarum3,
  'victory',
  'qarn_hadid_1_recon',
  3
);

// Qarn Hadid II -- The Shoulder: the demolition and the hold, kept off each
// other's feet.
//
// `demolish`'s own goal-snap is the trap here. The revetment's centroid
// ring-searches outward for the nearest open tile, and finds one on EITHER
// face at the same Chebyshev distance -- but the scan is row-major and the
// north face (still sealed, on the far side of the wall) is checked before
// the south one, so an explicit `demolish` order routes the whole way around
// by the saddle to reach a tile it could have reached in five. Two fixes,
// both needed: approach on a plain `move` to an OPEN tile immediately south
// of the structure ([20,20]) rather than `demolish`'s own snap, so the flow
// field takes the short way instead of the long one; and hold that unit at
// the start line until the escort has had time to clear the two defenders
// who can see that tile (the garrisoned rifleman and the west ATGM cell -- a
// waypoint sent any sooner still sits inside the Kornet's ten-tile reach and
// dies waiting there). Once it moves, `stepDemolition`'s automatic search
// does the rest: no explicit `demolish` order needed once it is standing
// within two tiles of an unoccupied, unprotected structure.
//
// The armour never crosses the gate at all -- the revetment seals both
// domains until it falls -- so it parks at [20,20] and fights from there,
// which the revetment's own sight-block (same as a building's) keeps safe:
// nothing north of the wall can see a unit stalled one row south of it. Note
// `attackMove`'s chase is the wrong order for that park: a unit follows a
// broken contact clean across the map (the relocating west garrison, chased
// far enough, once dragged this same escort onto the fleeing battery's own
// square), so the hold is a plain `move`.
//
// The infantry crosses low and alone, into the hollow -- the tube's now-empty
// floor, `take_the_hollow` -- rather than the notch: a bonus 15s capture and
// an HVT this plan does not need the notch fight to reach.
//
// Control: the revetment stands untouched by anything a passive force does
// (raze needs an explicit demolish or a hostile occupant taking fire, neither
// of which a stationary force provides), so `open_the_shoulder` -- the only
// failable primary -- fails on the clock at 300s. `checkEnd` returns DEFEAT.
// `hold_the_gates` never starts on a passive run either (`livingIn` needs a
// player unit physically present), but the raze deadline ends it first.
passiveAcrossSeeds('qarn_hadid_2_foothold', 'qarn_hadid_2_foothold (passive control)', 'defeat');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('qarn_hadid_2_foothold', 'qarn_hadid_2_foothold (medic only)', 'defeat', {}, SWEEP_SEEDS, 'medic');
// GH-73 (B3): the same passive player with a twelve-tile sandbag line at 1 s, and nothing else, must be beaten too.
passiveAcrossSeeds('qarn_hadid_2_foothold', 'qarn_hadid_2_foothold (line only)', 'defeat', {}, SWEEP_SEEDS, 'line');

const ledQH2 = run(
  'qarn_hadid_2_foothold',
  (sim, rt, ids, at) => {
    const tank = ids('mbt_lavi');
    const namer = ids('ifv_namer');
    const armour = ids('apc_eitan');
    const foot = ids('inf_squad');
    const at_ = ids('at_team');
    const mortar = ids('mortar_team');
    const demo = ids('demo_squad');
    const drone = ids('recon_drone');
    at(1, () => {
      sim.queueCommand({ kind: 'move', ids: [...tank, ...namer, ...armour], ...M(14, 15) });
      sim.queueCommand({ kind: 'attackMove', ids: [...foot, ...at_], ...M(39, 38) });
      sim.queueCommand({ kind: 'move', ids: mortar, ...M(26, 32) });
      sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 30) });
    });
    // The gate's Kornet does not stay at the gate. Once the armour enters `the_gates`, the trigger
    // walks the gate group through the notch, and the cell comes on west across the valley floor,
    // onto the road the demolition party climbs to the revetment. The t=120 s wave from the north
    // junction follows the same way. At 14 tiles (lead 2026-10-13) the Kornet outranges everything
    // the player has on that road. On seed 5 it killed the mortar at (26,32), then the engineers at
    // (12,27) on their way up, and the raze failed. The old plan's fixed start at 100 s won only
    // when the cell happened to be elsewhere.
    //
    // So the plan clears the road before the engineers use it, the way a player who can see the
    // road would. Every order below reads only the player's screen (`Picture`: remembered
    // contacts, typed only once identified):
    // - the foot, done with the hollow and the bench by about 40 s, attack the threat to the road
    //   nearest its foot;
    // - the mortar backs off out of an identified Kornet's reach;
    // - the engineers wait at the start line while anything they know of stands within reach of
    //   their road AHEAD of them. A Kornet's reach counts as 15 tiles (range 14, plus one); anything
    //   else as 9. A threat that reaches only the start line itself is no reason to wait: they are
    //   already under it standing still. (GH-1394, Easier seed 1: TM3 sends one rifle squad and a
    //   fresh AT team here, the lone foot do not hold the gate group at the bench, and its Kornet,
    //   seen at (31,32) at 100 s, reaches the start line and nothing else; waiting for it to leave,
    //   the engineers were killed where they stood at 146 s, by that Kornet at (25,36).)
    // Most of what crosses the valley walks on into the armour parked at the gate and dies there.
    // The raze is quick: about 50 s up the road and 5 s at the wall. The latest start, 200 s,
    // therefore still beats the 300 s deadline.
    const pic = new Picture(sim);
    const ROAD: readonly (readonly [number, number])[] = [[22, 43], [16, 37], [12, 30], [12, 22], [20, 20], [14, 15]];
    const kornets = () => new Set(pic.identified('atgm_cell').map((c) => c.id));
    const reach = (c: { x: number; y: number }, x: number, y: number, r: number) => (c.x - x) ** 2 + (c.y - y) ** 2 <= r * r;
    const roadThreats = (road = ROAD) => {
      const k = kornets();
      return pic.contacts().filter((c) => road.some(([x, y]) => reach(c, x, y, k.has(c.id) ? 15 : 9)));
    };
    let demoSent = false;
    for (let when = 2; when <= 300; when += 2) at(when, () => pic.update());
    for (let when = 40; when <= 300; when += 5)
      at(when, () => {
        // GH-2649: with the foot all down, the Namer and the Eitan hunt the road's threats in their place (the Lavi stays at the gate: sent too,
        // the gate is never held its 180 s on Easier+relief seed 5). With a turret that traverses (GH-1889) the foot are gone by 100 s there,
        // a Kornet holds the engineers at the start line until 200 s, and the valley cells kill them on the road up.
        const footLeft = [...foot, ...at_].filter((i) => sim.state.alive[i] === 1);
        const hunters = footLeft.length > 0 ? footLeft : [...namer, ...armour].filter((i) => sim.state.alive[i] === 1);
        const threats = roadThreats().sort((p, q) => (p.x - 12) ** 2 + (p.y - 30) ** 2 - ((q.x - 12) ** 2 + (q.y - 30) ** 2));
        if (threats.length && hunters.length) sim.queueCommand({ kind: 'attackMove', ids: hunters, ...M(threats[0].x, threats[0].y) });
        for (const m of mortar)
          if (sim.state.alive[m] === 1 && pic.identified('atgm_cell').some((c) => reach(c, fx.toNumber(sim.state.posX[m]), fx.toNumber(sim.state.posY[m]), 15)))
            sim.queueCommand({ kind: 'move', ids: [m], ...M(24, 43) });
      });
    for (let when = 100; when <= 200; when += 5)
      at(when, () => {
        if (demoSent || (when < 200 && roadThreats(ROAD.slice(1)).length > 0)) return;
        demoSent = true;
        sim.queueCommand({ kind: 'move', ids: demo, ...M(14, 15) });
      });
    // A demolition party that has stopped short of the revetment (it halts to fight on the road up)
    // is sent on again, as a player re-clicks a unit he sees standing still.
    for (let when = 110; when <= 290; when += 10)
      at(when, () => {
        if (!demoSent || rt.objectiveStatus('open_the_shoulder') !== 'active') return;
        for (const d of demo)
          if (sim.state.alive[d] === 1 && sim.state.moving[d] === 0 && sim.state.demoTarget[d] < 0) sim.queueCommand({ kind: 'move', ids: [d], ...M(14, 15) });
      });
  },
  ledQH1,
  'victory',
  'qarn_hadid_2_foothold'
);

// GH-73 (B3): each opted-in mission's winning plan again, with a six-tile sandbag line ordered at 0:00 by its engineers, who go
// back to the plan's own work once the line has ended (by LINE_RELEASE_S at the latest). Every base run above has been made by
// here: the last of the eight in file order is Qarn Hadid II. The gates are at the end of this file.
for (const id of Object.keys(BARRIER_LINE_SPECS)) {
  const base = lineBases.get(id);
  if (base === undefined) throw new Error(`barrier line ${id}: no winning run of it was made before the line runs`);
  const line = barrierLinePlan(base.plan, BARRIER_LINE_SPECS[id]);
  runPlan(id as Parameters<typeof runPlan>[0], line.plan, base.ledger, 'victory', `${id} (barrier line)`, 2,
    undefined, undefined, undefined, undefined, undefined, undefined, line.onEvents);
}
// GH-73 (B4): the same, with a six-tile wire or Jersey line (`LATER_LINE_SPECS`), so each newly offered type is built in play.
for (const { mission, spec } of LATER_LINE_SPECS) {
  const base = lineBases.get(mission);
  if (base === undefined) throw new Error(`later line ${mission}: no winning run of it was made before the line runs`);
  const line = barrierLinePlan(base.plan, spec);
  runPlan(mission as Parameters<typeof runPlan>[0], line.plan, base.ledger, 'victory', laterLineLabel(mission, spec), 2,
    undefined, undefined, undefined, undefined, undefined, undefined, line.onEvents);
}

// QH2 does not declare `intel.marked_positions` in its own `produces`, so its
// own `run()` return has already dropped it -- merge back to QH1's output,
// the same shape as Beit Sahwan's `led4In` and Umm Zeitoun's `ledUZ2In`.
const ledQH2In = { ...ledQH1, ...ledQH2 };

// Qarn Hadid III -- The Village Road: one armour road, a dedicated rescue
// detail, and the knoll taken before the road is watched.
//
// The two civilian groups sit INSIDE the village a combined-arms push has to
// clear anyway, and CivilianFlight boards the nearest player unit with a
// free slot -- so if a vehicle happens to be adjacent when suppression or
// proximity triggers the flee, the family rides wherever THAT vehicle is
// actually going, which on an `attackMove` chasing a live contact is not
// necessarily the clinic. A dedicated two-body detail (no transport, so no
// boarding, just a walk) sent straight at the larger family group settles
// that before the main column ever gets close: three families are moving on
// their own by the time anything else arrives.
//
// That detail used to walk to [29,3] -- almost on top of the `sarim_rifles`
// garrisoned two tiles away at [27,3] -- to get within shepherd range of the
// family. At base stats both bodies (one `inf_squad`, one `at_team`, neither
// escorted or supported) survived that exposure; at `at_team`'s sensors tier
// 1 alone (sight 9->10, optics 1.1->1.19 -- again a purely beneficial bump)
// the detection-timing shift was enough that the SAME rifleman killed both
// in turn (t=46.6, t=64.5) before either ever got close to the family, and
// `get_the_families_clear` then had nothing left to trigger the flee and
// failed on the 300s clock. Measured: holds at 0 tiers, flips at tier 1
// (`docs/campaign/economy/upgrades.md` §7.6 bisection). The fix does not
// try to keep the detail alive against that rifleman -- it removes the
// firefight from the family's critical path entirely: the detail now walks
// to [21,2], directly beside the LARGER family group and away from both
// garrisoned buildings' engagement, so the flee latches (CivilianFlight's
// `fledSet` is permanent once set) within the first third of the walk,
// before anything can reach the detail at all. What happens to the detail
// afterward -- at base stats and at every KDF unit's max tier alike, both
// bodies are eventually killed by other village pickets converging from
// several directions -- no longer matters: the family is already walking to
// the clinic on its own. Measured: VICTORY in 2.8 min, ROE 77 (was 3.7 min,
// ROE 80 -- a different route trips different collateral, hence the credits
// line moving), unchanged at all 17 KDF types' max tier (VICTORY, 2 stars,
// `docs/campaign/economy/upgrades.md` §7.6).
//
// One soldier alone climbs the terraces first -- the mast party will not
// fire until it is entered -- so the relay dies to a small force rather than
// costing the main column a detour, and the west ditch crossing under the
// terraces is unwatched by the time the armour needs it.
//
// `inf_squad` is `from_ledger`, so this plan never hard-indexes it: the
// terrace climber, the rescue detail and the main column are `slice`s of
// whatever survived Qarn Hadid II, the same shape Umm Zeitoun III uses for
// the same reason.
//
// Control: a passive force never comes within four tiles of either family
// group, so `get_the_families_clear` -- the only failable primary -- fails
// on the clock at 300s. `checkEnd` returns DEFEAT. `take_the_village` and
// `kill_the_relay` also stay incomplete, but the evacuation clock ends it.
passiveAcrossSeeds('qarn_hadid_3_clearance', 'qarn_hadid_3_clearance (passive control)', 'defeat');

const qarnHadid3Plan: Plan = (sim, rt, ids, at) => {
  const tank = ids('mbt_lavi');
  const namer = ids('ifv_namer');
  const armour = ids('apc_eitan');
  const foot = ids('inf_squad');
  const at_ = ids('at_team');
  const mortar = ids('mortar_team');
  const demo = ids('demo_squad');
  const sniper = ids('sniper_team');
  const drone = ids('recon_drone');
  const west = foot.slice(0, 1);
  const civTeam = [...foot.slice(1, 2), ...at_];
  // GH-707 P3: the mortar goes with the column again. It was held on the start line while its
  // splash on a squad's own wounded cost Conduct 3 a body (seed 8: one star); the lead ruled that
  // collateral free (22 Oct), and with it the column reads 219 credits on 424242 (189 held back).
  const main = [...tank, ...namer, ...armour, ...foot.slice(2), ...demo, ...mortar, ...sniper];
  at(1, () => {
    sim.queueCommand({ kind: 'attackMove', ids: west, ...M(9, 15) });
    sim.queueCommand({ kind: 'move', ids: drone, ...M(24, 30) });
  });
  at(60, () => sim.queueCommand({ kind: 'attackMove', ids: main, ...M(19, 16) }));
  // Three legs a player has to give since 2026-10-11, when an arrived attack-move stopped
  // walking on by itself to the nearest contact its side remembered (the lead's ruling).
  // This plan's victory rode on that hunt, measured leg by leg with the old behaviour: the
  // main body went west onto the relay (10,16) as it reached (19,16), then east to the notch
  // post (33,15), and the carriers and the demolition squad on into the thorn grove (39,19)
  // before the push on the terraces. Written out here as orders, at the times the hunt took them.
  at(75, () => sim.queueCommand({ kind: 'attackMove', ids: main, ...M(10, 16) }));
  at(110, () => sim.queueCommand({ kind: 'attackMove', ids: main, ...M(33, 15) }));
  at(138, () => sim.queueCommand({ kind: 'attackMove', ids: [...armour, ...namer, ...demo], ...M(39, 19) }));
  at(160, () => sim.queueCommand({ kind: 'attackMove', ids: main, ...M(28, 11) }));
  at(130, () => sim.queueCommand({ kind: 'move', ids: civTeam, ...M(23, 3) }));
  // The village is not taken while anything the player has seen stands in it. Since #537 the column
  // parks where it is sent, a few tiles short of the last rifleman on the square, and the capture
  // never starts: it is sent at what the player saw, until the village is taken.
  const pic = new Picture(sim);
  const VILLAGE = [20, 2, 18, 14] as const;
  // Families who flee into a carrier ride wherever it goes, and the capture orders below park every
  // vehicle in the village. On seed 24 (after the Kornet went to 14 tiles, lead 2026-10-13) all
  // three families of the larger group boarded an Eitan and the Namer on the square, and
  // sat there until the five-minute clock failed `get_the_families_clear`. A player sees his own
  // carrier take on passengers. So a carrier holding families is taken off the column and
  // driven to the clinic yard, re-sent whenever it stops short, and it rejoins the column
  // once it is empty.
  const carriersWithFamilies = (): Set<number> => {
    const out = new Set<number>();
    for (let i = 0; i < sim.entityCount; i++) {
      const by = sim.state.carriedBy[i];
      if (sim.state.alive[i] === 1 && by >= 0 && sim.state.side[by] === 0 && sim.unitTypes[sim.state.typeIdx[i]].id === 'civilians') out.add(by);
    }
    return out;
  };
  for (let when = 5; when <= 1190; when += 5)
    at(when, () => {
      for (const v of carriersWithFamilies()) if (sim.state.moving[v] === 0) sim.queueCommand({ kind: 'move', ids: [v], ...M(44, 10) });
    });
  for (let when = 2; when <= 1190; when += 2) at(when, () => pic.update());
  // Since a hit suppresses (2026-10-13) the rescue detail can be pinned and killed short of the
  // families: on seed 5 with the gate open Qarn Hadid II had left one inf_squad, so the detail was the
  // at_team alone, pinned at (24,8) at t=180 and dead by 190, and the column that had just taken the
  // village stood seven tiles from the families until the clock ran out. A player watching the
  // families stay put sends a carrier for them: once the village is his (or from t=200), the nearest
  // free carrier goes to the nearest family still standing in the open that one of his units can see
  // (ten tiles), and the carrier loop above drives it to the clinic once they are aboard.
  const CARRIERS = [...armour, ...namer];
  /** Carriers sent to fetch the families: the capture orders below leave them alone. */
  const fetching = new Set<number>();
  for (let when = 170; when <= 290; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('get_the_families_clear') !== 'active') return;
      if (rt.objectiveStatus('take_the_village') === 'active' && when < 200) return;
      const st = sim.state;
      const mine = living(sim);
      let fam = -1;
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.side[i] !== 2 || st.alive[i] !== 1 || st.carriedBy[i] >= 0) continue;
        const seen = mine.some((u) => (st.posX[u] - st.posX[i]) ** 2 + (st.posY[u] - st.posY[i]) ** 2 <= (10 * 65536) ** 2);
        if (seen) { fam = i; break; }
      }
      const busy = carriersWithFamilies();
      const free = CARRIERS.filter((v) => st.alive[v] === 1 && !busy.has(v));
      if (free.length === 0) return;
      // GH-707 P3: on seed 24 the rescue detail (the at_team alone) was cut down on the way by two
      // rifle squads that had slipped south, and nobody else went near the families before the
      // clock ran out. A player who has lost his detail sends a carrier to where they were.
      if (fam < 0) {
        if (when < 200 || civTeam.some((u) => st.alive[u] === 1)) return;
        const home = M(22, 4);
        const dh = (u: number) => (st.posX[u] - home.x) ** 2 + (st.posY[u] - home.y) ** 2;
        const pick = free.reduce((a, b) => (dh(b) < dh(a) ? b : a));
        fetching.add(pick);
        sim.queueCommand({ kind: 'move', ids: [pick], ...home });
        return;
      }
      const d = (v: number) => (st.posX[v] - st.posX[fam]) ** 2 + (st.posY[v] - st.posY[fam]) ** 2;
      const v = free.reduce((a, b) => (d(b) < d(a) ? b : a));
      fetching.add(v);
      sim.queueCommand({ kind: 'move', ids: [v], x: st.posX[fam], y: st.posY[fam] });
    });
  // GH-707 P3: with men falling wounded the foot thins faster (the demolition squad and a rifle
  // squad were gone by t=180 on 424242 with the gate open), and the carriers no longer cleared the
  // village's east end on the way: a manpad team at (37,10), never seen, held the capture contested
  // until the clock ran out. A player whose village reads contested with nothing in sight goes and
  // looks: the column sweeps the east end and the thorn grove, in turn, until a contact shows.
  const SWEEP = [[36, 10], [38, 17], [34, 4]] as const;
  let leg = 0;
  for (let when = 190; when <= 1190; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('take_the_village') !== 'active') return;
      const c = pic.nearest(28, 11, VILLAGE);
      const busy = carriersWithFamilies();
      const col = main.filter((i) => sim.state.alive[i] === 1 && !busy.has(i) && !(fetching.has(i) && rt.objectiveStatus('get_the_families_clear') === 'active'));
      if (c) sim.queueCommand({ kind: 'attackMove', ids: col, ...M(c.x, c.y) });
      else if (when >= 240 && when % 30 === 0) {
        const [x, y] = SWEEP[leg++ % SWEEP.length];
        sim.queueCommand({ kind: 'attackMove', ids: col, ...M(x, y) });
      }
    });
  // GH-3293: on seed 9 on Harder the crew at the relay outlived the first pass (the column was called on to the notch at 110 s with one team of it still
  // standing), and once the village was held nobody had an order: the tank and three carriers stood on the square until the clock ran out. A player with the
  // village in hand and the relay still up goes back for it, with every hull that is not on the families.
  for (let when = 200; when <= 1190; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('take_the_village') !== 'complete' || rt.objectiveStatus('kill_the_relay') !== 'active') return;
      const busy = carriersWithFamilies();
      const free = main.filter((i) => sim.state.alive[i] === 1 && sim.state.moving[i] === 0 && !busy.has(i) && !(fetching.has(i) && rt.objectiveStatus('get_the_families_clear') === 'active'));
      if (free.length > 0) sim.queueCommand({ kind: 'attackMove', ids: free, ...M(10, 16) });
    });
};

run(
  'qarn_hadid_3_clearance',
  qarnHadid3Plan,
  ledQH2In,
  'victory',
  'qarn_hadid_3_clearance'
);

// F1 / ruling R2(b): gate-open probe -- scout_shachaf (stars_min 30) reached via
// gateLedger(ledQH2In, 15), proving the mission's fresh jeep_shoded placement
// resolves to scout_shachaf once the gate is open. Same plan body as the run above.
run(
  'qarn_hadid_3_clearance',
  qarnHadid3Plan,
  gateLedger(ledQH2In, 15),
  'victory',
  'qarn_hadid_3_clearance (gate open)',
  2,
  'scout_shachaf'
);

// --- Sur: Umm Zeitoun ---------------------------------------------------------

// Umm Zeitoun I -- Cold Ground: the drone builds the picture, the jeep buys
// the wadi its two families.
//
// Control: no order ever brings a player unit within CivilianFlight's 4-tile
// shepherd radius of the wells, so nobody flees, the count never reaches 2,
// and `get_the_wells_clear` -- the mission's only evacuate_before -- fails at
// the 240s deadline. `checkEnd` returns DEFEAT on the failed primary. None of
// the four `locate`s can complete on a passive run either (the nearest is 9+
// tiles from a sight-8 rifle squad sitting at the start line), but the
// evacuation is what actually ends the mission.
passiveAcrossSeeds('umm_zeitoun_1_recon', 'umm_zeitoun_1_recon (no orders)', 'defeat');

// Falsified against the design draft's own station point (24,30): that tile
// is 3.5 from `uz_eye_knoll`, and `sarim_rifles`' `rifles` weapon carries
// `can_target: ["ground","air"]` -- not a MANPAD-only threat as the design
// prose implies. A scratch trace (this session) shows the knoll garrison
// killing the drone there at t=8.15s, decades before west/east ever reach
// IDENTIFIED_AT (0.70) at 15 tiles. Every waypoint below is instead a
// *stand-off* measured at >8.5 tiles from all three `sarim_rifles` posts
// (their weapon range) -- outside rifle range, detection alone still climbs
// to identified in ~20s at that distance, confirmed against the real
// `Sim.contact` ladder. The route also detours through the map's south
// corridor and up its western edge specifically to stay outside both
// MANPADs' 13-tile envelope while transiting -- a direct cross-basin line
// clips `manpad_basin` and gets the drone killed before it ever turns north.
const ledUZ1 = run(
  'umm_zeitoun_1_recon',
  (sim, rt, ids, at) => {
    const drone = ids('recon_drone');
    const jeep = ids('jeep_shoded');
    at(2, () => {
      // West stand-off, 8.6 tiles from `uz_eye_west` -- outside its rifle's
      // 8-tile reach. The knoll is banked for free during the transit itself
      // (it sits close enough to the direct path that a few seconds of
      // passing sight is already enough).
      sim.queueCommand({ kind: 'move', ids: drone, ...M(15.5, 30.5) });
      // The jeep runs straight to the wells: within 4 tiles of all three
      // families, which is all CivilianFlight needs to start them fleeing
      // and boarding the jeep's two free seats.
      sim.queueCommand({ kind: 'move', ids: jeep, ...M(15, 35) });
    });
    // Two families aboard: drive them into the wadi. The third stays at the
    // wells -- "nothing else out there is worth the jeep."
    // Garrison overhaul: the knoll garrison now suppresses the jeep from the shed
    // window (cover 3, +1 tile) while it waits at the wells, and at max tier it was
    // pinned 0.7 tiles short of `refuge_wadi` on seeds 1, 4 and 6 (evacuation
    // failed). It leaves as soon as both families ride instead of at a fixed 12 s
    // (by 12 s at the latest, as before).
    let jeepGone = false;
    for (let w = 5; w <= 12; w += 0.5)
      at(w, () => {
        if (jeepGone) return;
        let riders = 0;
        for (let c = 0; c < sim.entityCount; c++) if (sim.state.alive[c] === 1 && sim.state.carriedBy[c] === jeep[0]) riders++;
        if (riders < 2 && w < 12) return;
        jeepGone = true;
        sim.queueCommand({ kind: 'move', ids: jeep, ...M(23, 37) });
      });
    // Loop south of the knoll's own 8.5-tile bubble, then east along the
    // bottom of the basin, to the east stand-off -- 8.5 tiles from
    // `uz_eye_east` and, measured, outside both MANPADs' envelopes the
    // whole way there.
    //
    // Garrison overhaul (UZ1 cause): since B2 the knoll's `sarim_rifles` really sits
    // in the shed at (21-22,33) and fires from its window with GARRISON_RANGE_BONUS,
    // reach 8 + 1 tiles; the old straight leg (15.5,30.5) -> (30,42) passed 1.5 tiles
    // from that window and the drone was shot down at ~33 s on 30/30 seeds, so the
    // missile-team look never happened and `find_the_missile_team` rested on the
    // ground force bumping into the post (missed on seed 23: 2 stars, kipod gate
    // late). The loop now runs south-west first, then along y=45, every point >= 9.5
    // tiles (reach + 0.5) from the window.
    at(30, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(9, 40) }));
    at(36, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(12, 45) }));
    at(39, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(31, 45) }));
    at(48, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(40.5, 31.5) }));
    // `find_the_missile_team` is the one target this route never crosses --
    // its own briefing line says the drone gets one look at that envelope,
    // and every other waypoint above is built to stay outside it. Measured
    // with a two-body sim (this session, `manpad_team` isolated against
    // `recon_drone`): from due south at (30.5,29.5) -- 7.0 tiles, well inside
    // `uz_manpad_basin`'s 13-tile reach and its 12-tile sight alike -- OUR
    // side reaches IDENTIFIED_AT at 3.7s (`optics 2.0 x signature 0.4` beats
    // the reverse pairing, `optics 1.2 x signature 0.3`, which does not cross
    // it until 8.2s against a STATIONARY target), so a body that turns south
    // six seconds after arriving is already reading the post while the
    // manpad's own contact is still short of a firing solution. Measured
    // full-plan, not just isolated: a longer hold (dwelling past 8.2s, or
    // retreating slowly enough that `MOTION_SIG` -- movement raises a unit's
    // own signature 1.5x -- hands the manpad the rest of the way there) gets
    // the drone killed at ~25-30s instead, which is the design's own "for its
    // life" reading and not this leg's. This is the one waypoint of the
    // route that trades the standoff discipline above for the one crossing
    // the mission's own briefing promises.
    // Garrison overhaul (UZ1 cause above): (30.5,29.5) is 8.9 tiles from the knoll
    // shed's window, inside its 9-tile reach, so the look moves east to (32,30.5)
    // (10.0 from the window, 8.9 from `uz_eye_east`, 8.1 from the missile team) and the
    // way back runs down to y=44.5 rather than past the shed to (30,42). Measured over
    // 30 seeds: the missile team is identified at ~74 s on every seed.
    // GH-707 (30 Oct): the look is now a stand-off at (36,33), 11.8 tiles from the missile team, at 60 s, and the way
    // back starts at 68 s (was (32,30.5) at 70 s, back at 76 s). With the medic team in the force every later id moved
    // by one and the missile team's stream was re-rolled: on the pinned seed the drone at (32,30.5) was shot 0.8 s after
    // it arrived (74.8 s), which cost a body (credit 240 -> 238 with the medic's own 10 counted) and sent the ground force
    // walking at 80 s, past the knoll shed (the AT team brought it down: 'Shanty destroyed', ROE 100 -> 98). From the
    // stand-off the drone comes home on the pinned seed (credit 248, 3 stars, ROE 98 as before) and the ground force
    // finishes the missile team. It is an island, not a plateau: of eighteen variants tried (arrival 60 s to 72 s,
    // return 66 s to 78 s, fifteen points from (32,30.5) out to (38,28)) only this one kept the drone alive on the
    // pinned seed. All of them win on the 30 sweep seeds.
    at(60, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(36, 33) }));
    at(68, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(31, 44.5) }));
    // Only the crest is left. Loop back through the same southern corridor
    // and up the far-western column, which measures outside `manpad_north`'s
    // 13-tile envelope for its entire length -- the reverse of the design
    // draft's own approach (straight through the envelope, at a station 4-9
    // tiles from it), which is what cost the drone its life in every earlier
    // attempt this session. The overlook at (4,6) sees the crest at ~11 tiles
    // and sits ~18 tiles from `manpad_north` -- safe rather than sacrificial,
    // and identification is permanent once banked either way.
    //
    // The column itself is x~3, not x~5: `uz_eye_west`'s own rifle
    // (`sarim_rifles`, range 8, `can_target: ["ground","air"]`, rof_per_min
    // 320) sits at [10.5,23.5], and a two-body measurement (this session)
    // found (5,25) -- 5.7 tiles, the manpad detour's old return column --
    // kills a STATIONARY drone at 10.75s where (3,25), 7.65 tiles, buys
    // 19.55s. The whole detour above delays this leg's own arrival past
    // where the shipped route used to reach it, so the extra margin is what
    // keeps this waypoint honest rather than merely lucky on the clock.
    // Garrison overhaul (UZ1 cause above): (30,42) -> (10,40) passed 7.8 tiles from the
    // knoll shed's window; the leg west runs along y=44.5 (11 tiles) instead.
    at(110, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(10, 44.5) }));
    at(125, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(3, 25) }));
    at(133, () => sim.queueCommand({ kind: 'move', ids: drone, ...M(4, 6) }));
    // GH-1360 S3b: the drone is down and a post is still to find: buy the look (a drone sweep, 150 intel, identifies
    // everything hostile round the point) before anyone walks. Sweep seed 13 lost the drone at 30.9 s and the ground
    // force below died walking post to post (the east horn never found, withdrawn at 12 min): 29 of 30. Measured on
    // that seed with this sweep disabled: this mission's start_layout removed, the walk wins (3.5 min, 2 stars); in the
    // assembly layout it loses, so the re-laid force is the cause. The sweep goes to the first missing post, in the
    // walk's own order. A sweep win is fast (the 30-seed sweep's fastest win here is now 49 s), so this mission's min_win_seconds floor drops 28 -> 12.
    let swept = false;
    for (let when = 20; when <= 1190; when += 2)
      at(when, () => {
        if (swept || sim.state.alive[drone[0]] === 1) return;
        for (const [obj, to] of [['find_the_crest', [14, 7]], ['find_the_west_horn', [10, 23]], ['find_the_east_horn', [37, 23]], ['find_the_stone_knoll', [23, 33]]] as const) {
          if (rt.objectiveStatus(obj) !== 'active') continue;
          if (rt.requestSweep(fx.from(to[0]), fx.from(to[1]))) swept = true;
          return;
        }
      });
    // The drone is down (or its tour is over) and a post is still to find: the ground force, otherwise
    // idle on the start line all mission, walks to the first post still missing. Each is named ground
    // in the briefing (the crest, both horns, the stone knoll).
    for (let when = 20; when <= 1190; when += 5)
      at(when, () => {
        if (sim.state.alive[drone[0]] === 1 && when < 160) return;
        if (when % 20 !== 0) return;
        const evacDone = rt.objectiveStatus('get_the_wells_clear') !== 'active';
        const ground = [...ids('inf_squad'), ...ids('at_team'), ...ids('apc_eitan'), ...(evacDone ? jeep : [])];
        for (const [obj, to] of [['find_the_crest', [14, 7]], ['find_the_west_horn', [10, 23]], ['find_the_east_horn', [37, 23]], ['find_the_stone_knoll', [23, 33]]] as const) {
          if (rt.objectiveStatus(obj) !== 'active') continue;
          sim.queueCommand({ kind: 'attackMove', ids: ground.filter((i) => sim.state.alive[i] === 1), ...M(to[0], to[1]) });
          return;
        }
      });
  },
  ledTelMarum3,
  'victory',
  'umm_zeitoun_1_recon',
  3
);

// Umm Zeitoun II -- The Long Look: hold the crest line while a demolition
// party levels the post above the knoll.
//
// Control: a passive player never occupies `crest_line`, so `hold_for` never
// starts accumulating (it cannot itself fail); nobody fires on the shed or
// orders a demolition, so `level_the_stone_post` -- the mission's only
// failable primary -- reaches `failed` at the 300s deadline. `checkEnd`
// returns DEFEAT. The force is never wiped: Sarim doctrine here is standoff
// and nothing in the light 90s/180s/210s/300s cadence closes on the empty
// start line on its own.
passiveAcrossSeeds('umm_zeitoun_2_buildup', 'umm_zeitoun_2_buildup (no orders)', 'defeat');
// GH-277 Task 15: the same passive player, who orders ONE medic station at 1 s and does nothing else, must be beaten too.
passiveAcrossSeeds('umm_zeitoun_2_buildup', 'umm_zeitoun_2_buildup (medic only)', 'defeat', {}, SWEEP_SEEDS, 'medic');

// The whole force clears the knoll together first: the plan is `uz2Plan` (plans/umm_zeitoun.ts), moved there verbatim.
const ledUZ2 = run(
  'umm_zeitoun_2_buildup',
  uz2Plan,
  ledUZ1,
  'victory',
  'umm_zeitoun_2_buildup',
  undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  countBeams('umm_zeitoun_2_buildup')
);

// UZ II does not declare `intel.marked_positions` in its own `produces`, so
// its own `run()` return has already dropped it -- merge back to UZ I's
// output rather than lose the recon carry-over, the same shape as Beit
// Sahwan's `led4In = {...led1, ...led2, ...led3}`.
const ledUZ2In = { ...ledUZ1, ...ledUZ2 };

// Umm Zeitoun III -- Blinding: split the force (the western horn has no
// vehicle route at all), clear the hamlet with weapons under the ROE
// threshold, evacuate four of the six families.
//
// Control: a passive player never comes within 4 tiles of either hamlet
// group, so `get_the_hamlet_out` -- the only failable primary -- fails at
// 300s. `checkEnd` returns DEFEAT. Both `eliminate_hvt` primaries can only
// stay incomplete on a passive run; neither can reach `failed` (not one of
// the three failable objective types).
passiveAcrossSeeds('umm_zeitoun_3_clearance', 'umm_zeitoun_3_clearance (no orders)', 'defeat');

const ummZeitoun3Plan: Plan = (sim, rt, ids, at) => {
  // `inf_squad` is `from_ledger`, so this may be 1-3 bodies depending on
  // what UZ II's fight left in the roster -- never hard-indexed. The
  // hamlet group is the one that actually loses the mission if it is
  // short a body (it is what triggers the evacuation and clears the
  // garrison the ROE-safe way), so it is filled first; west and east take
  // whatever is left, and the apc/mbt/namer/at_team/mortar/sniper carry
  // both flanks regardless.
  const infantry = ids('inf_squad');
  const hamletInfantry = infantry.slice(0, 1);
  const westInfantry = infantry.slice(1, 2);
  const eastInfantry = infantry.slice(2);
  const apcs = ids('apc_eitan');
  const west = [...westInfantry, ...ids('at_team'), ...ids('mortar_team'), ...ids('sniper_team')];
  const east = [...eastInfantry, ...ids('mbt_lavi'), ...ids('ifv_namer'), ...apcs.slice(0, 1)];
  // Rifles and the Eitan's rws_50 only -- both under the 0.3 structural
  // threshold that arms the flagged hamlet's penalty (§6.5's measured
  // finding: cannon_30/gun_120/spike_atgm/mortar_60 all arm it; rifles and
  // rws_50 do not).
  const hamlet = [...hamletInfantry, ...apcs.slice(1)];
  // `find_adhal`: the drone this plan otherwise never orders. `umm_zeitoun_3`
  // shares its northern terrain byte-for-byte with `umm_zeitoun` (only the
  // hamlet rows differ, y=18-28), so the same overlook UZ I already uses for
  // the crest post reads `uz_hvt_lantern` too -- measured with a two-body sim
  // this session, (4,6) sits 9.51 tiles out, OUTSIDE the lantern's own 9-tile
  // sight, so it can never so much as suspect the drone back. The route runs
  // west and stays there (x<=10) for its whole length, clear of the hamlet
  // zone [19,24,9,5] whose `zone_entered` trigger this plan's own `west`/
  // `east`/`hamlet` groups are what is meant to spring, and clear of
  // `uz_eye_west` [10.5,23.5] by the same 7.65-tile standoff UZ I's own
  // route uses south of it -- by the time the drone passes, `west`'s attackMove
  // is already closing on that post regardless.
  const drone = ids('recon_drone');
  // GH-421 (vehicle separation): the east flank leaves the yard two seconds after the hamlet party. The
  // issued force spawns overlapping (the hamlet Eitan 1.25 tiles from the east Eitan, two tiles from the
  // Lavi), hulls no longer drive through one another, and sent together the hamlet Eitan stood behind the
  // others for 3-4 s: the hamlet garrison walked out of its houses (a body crossing into the zone springs
  // `the_house_was_the_section`) after the drone had passed the street, and a rifleman shot the drone at
  // 15.6 s, `find_adhal` still open and 3 stars -> 2 on 59 seeds of 60. A player does not hold the carrier
  // that has a street to cross behind the tanks that have a glacis. Sent at 3 s, all 60 seeds read 3 stars
  // again (2 s and 4 s also do on 424242).
  at(3, () => sim.queueCommand({ kind: 'attackMove', ids: east, ...M(40, 25) }));
  at(1, () => {
    sim.queueCommand({ kind: 'attackMove', ids: west, ...M(8, 25) });
    // Straight into the hamlet: `zone_entered` fires `the_house_was_the_section`
    // the moment either body crosses in, walking both garrisoned riflemen
    // out of their houses and into the open street at `hamlet_square`.
    sim.queueCommand({ kind: 'attackMove', ids: hamlet, ...M(24, 26) });
    sim.queueCommand({ kind: 'move', ids: drone, ...M(11, 28) });
  });
  // Families that board the second Eitan ride wherever it goes, so it is ordered to the wadi once
  // they are aboard (a `move`, which does not chase) instead of being left on its attackMove.
  at(25, () => sim.queueCommand({ kind: 'move', ids: apcs.slice(1), ...M(23, 37) }));
  // Garrison overhaul (B2): the two hamlet rifles now really sit in (18,20) and (26,19) and come out
  // at their doors when the zone trigger fires, so on four seeds of thirty they killed the lone
  // street squad before it came within 4 tiles of the south families (25.5-28,22.5); the second
  // Eitan, idle at the wadi, still counted as the street party, so the relief below never fired and
  // only three families were out at 300 s. The Eitan goes back for whoever is still in the hamlet:
  // (24.5,23.5) is within 4 tiles of all three south families and 10 or more from both ambush ATGM
  // posts, and rifles do not hurt it. A hull with live riders drives them to the wadi. Riders are
  // counted, not `passengerCount`, which keeps the families already collected at the wadi.
  const shuttle = apcs.slice(1);
  for (let when = 40; when <= 280; when += 5)
    at(when, () => {
      if (rt.objectiveStatus('get_the_hamlet_out') !== 'active') return;
      const hull = shuttle.find((i) => sim.state.alive[i] === 1 && sim.state.mobilityKilled[i] !== 1);
      if (hull === undefined) return;
      let riding = false;
      let waiting = false;
      for (let c = 0; c < sim.entityCount; c++) {
        if (sim.state.alive[c] !== 1 || sim.unitTypes[sim.state.typeIdx[c]].id !== 'civilians') continue;
        if (sim.state.carriedBy[c] === hull) riding = true;
        else if (sim.state.carriedBy[c] < 0 && sim.state.posY[c] < fx.from(30)) waiting = true;
      }
      if (riding) sim.queueCommand({ kind: 'move', ids: [hull], ...M(23, 37) });
      else if (waiting) sim.queueCommand({ kind: 'move', ids: [hull], ...M(24.5, 23.5), exact: true });
    });
  // GH-382: a flank that has lost its party is not left to the clock. Whatever still stands, the drone
  // aside, is sent to the post still alive (one seed of twelve left the west horn standing for twenty
  // minutes when its four bodies died and nobody was told).
  // Since #537 three seeds of thirty ended STUCK here: the west party dead on the scree, the horn
  // standing, and the hulls driving at a horn no wheels can reach. Three follow-ups a player would
  // give, below. First: the street party is dead and the families have not moved, so the east
  // flank's rifles and its Eitan go into the square in its place once their horn is down, and the
  // Eitan drives whoever boards it to the wadi.
  let relieved = false;
  for (let when = 60; when <= 280; when += 10)
    at(when, () => {
      if (relieved || rt.objectiveStatus('get_the_hamlet_out') !== 'active' || rt.objectiveStatus('kill_the_east_horn') !== 'complete') return;
      if (hamlet.some((i) => sim.state.alive[i] === 1)) return;
      relieved = true;
      const relief = [...eastInfantry, ...apcs.slice(0, 1)].filter((i) => sim.state.alive[i] === 1);
      sim.queueCommand({ kind: 'attackMove', ids: relief, ...M(24, 26) });
      hamlet.push(...relief);
      at(when + 30, () => sim.queueCommand({ kind: 'move', ids: apcs.slice(0, 1), ...M(23, 37) }));
    });
  for (let when = 150; when <= 280; when += 30)
    at(when, () => {
      if (rt.objectiveStatus('kill_the_east_horn') === 'complete') return;
      const cur = living(sim, new Set(drone));
      sim.queueCommand({ kind: 'attackMove', ids: cur.filter((_, k) => k % 2 === 1), ...M(42, 25) });
    });
  // The western horn is scree and only feet reach it. While it stands, every man on foot who is
  // not walking the families out goes there, with a mortar and rifles bought as logistics allow; a
  // second party gathers at the foot of the scree and goes up together, not one squad at a time.
  const footTypes = new Set(['inf_squad', 'at_team', 'mortar_team', 'sniper_team']);
  // Two tiles of the lane under the hamlet's west wall, (14,22) and (14,23), see the horn on its
  // knoll (nothing else a hull can stand on does) at 8.8 tiles: inside the Lavi's 12 and the
  // Namer's 10, outside the rifles' 8. Once the east horn is down the two go round the north of the
  // hamlet, never through it, and take those two tiles.
  let lane = false;
  for (let when = 60; when <= 1190; when += 10)
    at(when, () => {
      if (lane || rt.objectiveStatus('kill_the_west_horn') !== 'active' || rt.objectiveStatus('kill_the_east_horn') !== 'complete') return;
      lane = true;
      for (const [h, y] of [[ids('mbt_lavi'), 22], [ids('ifv_namer'), 23]] as const) {
        sim.queueCommand({ kind: 'move', ids: [...h], ...M(24, 16) });
        sim.queueCommand({ kind: 'move', ids: [...h], ...M(14.5, y + 0.5), exact: true, append: true });
      }
    });
  for (let when = 150; when <= 1190; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('kill_the_west_horn') !== 'active') return;
      const busy = rt.objectiveStatus('get_the_hamlet_out') === 'active' ? new Set(hamlet) : new Set<number>();
      const foot = living(sim, busy).filter((i) => footTypes.has(sim.unitTypes[sim.state.typeIdx[i]].id));
      if (!foot.some((i) => sim.unitTypes[sim.state.typeIdx[i]].id === 'mortar_team')) void rt.requestBuild('mortar_team');
      else void rt.requestBuild('inf_squad');
      if (when % 30 !== 0) return;
      const westAlive = west.some((i) => sim.state.alive[i] === 1);
      const party = foot.filter((i) => !west.includes(i));
      if (westAlive || party.length >= 3) sim.queueCommand({ kind: 'attackMove', ids: foot, ...M(6, 25) });
      else if (party.length) sim.queueCommand({ kind: 'move', ids: party, ...M(13, 33) });
    });
  // GH-3507: the east horn had no such follow-up. Its last re-press is at 270 s, so a run that had lost the AT team, the mortar and the Namer's gun by then left the Lavi and
  // one squad in cover looking at each other until the 840 s limit (one seed of 200 at the old missile speeds). From 290 s the camp buys rifles and a tube for it as it does
  // for the west, once the west is down, and they go up with the Lavi.
  for (let when = 290; when <= 820; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('kill_the_east_horn') === 'complete' || rt.objectiveStatus('kill_the_west_horn') !== 'complete') return;
      const foot = living(sim, new Set<number>()).filter((i) => footTypes.has(sim.unitTypes[sim.state.typeIdx[i]].id));
      if (!foot.some((i) => sim.unitTypes[sim.state.typeIdx[i]].id === 'mortar_team')) void rt.requestBuild('mortar_team');
      else void rt.requestBuild('inf_squad');
      if (when % 30 !== 0) return;
      if (foot.length >= 3) sim.queueCommand({ kind: 'attackMove', ids: [...foot, ...ids('mbt_lavi')], ...M(42, 25) });
      else if (foot.length) sim.queueCommand({ kind: 'move', ids: foot, ...M(35, 32) });
    });
  // The street squad is held on the square: an attackMove runs on after whatever it is shooting at, and
  // the first version of this plan followed a retreating picket out of the north gate.
  for (let when = 30; when <= 250; when += 25) at(when, () => sim.queueCommand({ kind: 'attackMove', ids: hamletInfantry, ...M(24, 26) }));
  // fix/air-pathing: the drone flies the straight line now, not the foot route, and straight up
  // x=11.4 it dies at ~(11.4,21.2) at t=15 s and never reads the lantern (3 stars -> 2). Through
  // (13,21) first it arrives at (11,17) on 84 hp of 120 (the foot route arrived on 66) and
  // `find_adhal` completes at t~28 s as before.
  at(10, () => {
    sim.queueCommand({ kind: 'move', ids: drone, ...M(13, 21) });
    sim.queueCommand({ kind: 'move', ids: drone, ...M(11, 17), append: true });
  });
  // Re-press both flanks once the first contact clears -- attackMove halts
  // on a live fight rather than closing the last few tiles to the post
  // itself.
  // A horn that is down is not pressed again (it used to call the east flank back off the square).
  for (const when of [60, 120])
    at(when, () => {
      if (rt.objectiveStatus('kill_the_west_horn') === 'active') sim.queueCommand({ kind: 'attackMove', ids: west, ...M(6, 25) });
      if (rt.objectiveStatus('kill_the_east_horn') === 'active') sim.queueCommand({ kind: 'attackMove', ids: east, ...M(42, 25) });
    });
};

// F1 Task 9 (GH-183), moved in the final review (C-R11): the one winning plan that SPENDS intel through
// the menu, so "a sweep or a strike is affordable where it is designed to be" is proved by a real call and
// not by arithmetic. It was Qarn Hadid I, the earliest 150th point of any plan with no grant (14 s,
// `docs/campaign/economy/fire-support-numbers.md` §1.2), but Qarn Hadid I declares no `resources` block, and
// the app builds the fire-support dock only for a mission that has one (`main.ts`, `mission.resources`): a
// spend the player cannot make proves only the API. Umm Zeitoun III has the block and is the earliest
// dock mission with no `intel_start` grant: its 150th point comes at 27 s of a 63 s victory on 424242
// (median 30 s over thirty seeds; Khan Rafid I is earlier but has no dock either), and a time limit of
// 840 s. The plan buys the sweep the moment it holds 150, polling once a second from 20 s, so a seed that
// earns it late still spends (the 30-seed check below says it did).
//
// Why a SWEEP and not the barrage Task 9 chose. Measured on this plan: a `mortar_barrage` called at 32 s
// at (33,34) left every 424242 base-tier line as it was, and still moved `umm_zeitoun_4_clearance (max
// tier)` (roster out 32 -> 33, credits 249 -> 259) and the slowest win of both Umm Zeitoun sweep lines
// (3.5 -> 3.3, 4.7 -> 4.9 min). A strike or barrage draws its scatter from the CALLER's own PRNG stream
// (the first living player unit, an armed rifle squad here), which shifts that unit's later rolls, and
// the ledger it carries into the next mission with them. A sweep queues a `reveal` and draws nothing.
//
// Placement: (23,37), the wadi rendezvous the plan drives the second Eitan to with the families (the
// `move` to (23,37) above), the one piece of ground the evacuation depends on and that no unit of ours
// is watching while the flanks fight. Nothing hostile stands within the sweep radius (SWEEP_RADIUS_SQ,
// ~7.7 tiles) of it, so the call identifies nobody: no first identification is taken from a real
// observer (a sweep's would be unpaid, C-R5), `intel earned` stays 270 and every other line is as it was.
// No mission text names a sweep (a census of `data/missions/*.json`), so the point is the plan's own.
const SPEND = { id: 'umm_zeitoun_3_clearance', kind: 'drone_sweep', price: 150, fromS: 20, untilS: 120, x: 23, y: 37 } as const;
// The plan closure runs once for the plain victory and once more in the max-tier replay (`maxTierProbes`);
// the second run's spend line says so, so it is not read as a second plain run.
let spendRuns = 0;
/** `ummZeitoun3Plan` plus the one spend. The gate-open probe above keeps the plain plan: it is not the spending plan. */
const ummZeitoun3Spend: Plan = (sim, rt, ids, at) => {
  ummZeitoun3Plan(sim, rt, ids, at);
  let spent = false;
  for (let when = SPEND.fromS; when <= SPEND.untilS; when++)
    at(when, () => {
      if (spent || (when < SPEND.untilS && rt.intel < SPEND.price)) return;
      spent = true;
      const ok = rt.supportCost(SPEND.kind) === SPEND.price && rt.requestSupport(SPEND.kind, fx.from(SPEND.x), fx.from(SPEND.y));
      console.log(`${SPEND.id}: spend ${SPEND.kind} ${ok ? 'ok' : 'refused'}${spendRuns++ > 0 ? ' (max-tier replay)' : ''}`);
      if (!ok) {
        console.error(`${SPEND.id}: FAILED — requestSupport('${SPEND.kind}') was refused at ${when} s (price ${rt.supportCost(SPEND.kind)}, held ${rt.intel})`);
        process.exitCode = 1;
      }
    });
};

const ledUZ3 = run(
  'umm_zeitoun_3_clearance',
  ummZeitoun3Spend,
  ledUZ2In,
  'victory',
  'umm_zeitoun_3_clearance',
  3
);

// F1 / ruling R2(b): gate-open probe -- scout_shachaf (stars_min 30) reached via
// gateLedger(ledUZ2In, 15), proving the mission's fresh jeep_shoded placement
// resolves to scout_shachaf once the gate is open. Same plan body as the run
// above; the returned ledger is deliberately discarded here (`ledUZ3`, used by
// umm_zeitoun_4_clearance downstream, must stay the closed-gate result).
run(
  'umm_zeitoun_3_clearance',
  ummZeitoun3Plan,
  gateLedger(ledUZ2In, 15),
  'victory',
  'umm_zeitoun_3_clearance (gate open)',
  2,
  'scout_shachaf'
);

// Umm Zeitoun IV -- The Stockpile: raze three structures on a 300s clock
// while a second party climbs 16 tiles the other way for Adhal.
//
// Control: a passive player never orders a demolition, so all three
// structures inside `stockpile` still stand at 300s and `raze_the_stockpile`
// -- the only failable primary -- reaches `failed`. `checkEnd` returns
// DEFEAT. `kill_adhal` has no deadline of its own and can only stay
// incomplete.
passiveAcrossSeeds('umm_zeitoun_4_clearance', 'umm_zeitoun_4_clearance (no orders)', 'defeat');

// A first version sent both demo squads and their escort into one combined
// `attackMove`. Two things falsified it, both about `attackMove` and neither
// about `demolish`: merged with the escort, the demo squads inherited the
// escort's own chase (an `attackMove` group does not stop at its destination
// while a live contact is still ahead of it) and both walked, unescorted by
// nothing left behind to peel off, straight into Adhal's rifle guard 16
// tiles further on and died there; sent alone via a bare `demolish` order
// while the depot's own garrison was still standing, they closed to within a
// few tiles and stalled -- `demolish`'s own pathing has no re-route-around-a-
// live-fight behaviour the way `attackMove` does, and it never got back on
// its feet. The fix is sequencing, not a different order type: the escort
// goes in FIRST and alone to clear `uz_eye_depot`/`uz_rcl_depot`/
// `uz_atgm_north`/the warehouse garrison (and, chasing on past them, Adhal's
// guard too -- a bonus, not something this plan depends on), and only once
// that fight is in hand do the demo squads get their own direct `demolish`
// orders, which they can now walk to the letter.
const uz4Plan: Plan = (sim, rt, ids, at) => {
  const demo = ids('demo_squad');
  const drone = ids('recon_drone');
  // The three structures inside `stockpile` (the `w` block, the `#` block
  // and the `s` block, flood-filled from the map's own grid) are each
  // exactly 5s of standing charges once a demolisher is within 2 tiles --
  // `demolish` is a hold-station timer, not a damage race, so 7,500 hp
  // comes down as fast as two squads can walk to three doors.
  const lavi = ids('mbt_lavi');
  const eitan = ids('apc_eitan');
  const depotEscort = [...lavi, ...eitan];
  at(1, () => {
    // The tanks' attack-move to (33, 8), beside the porters at (32.5, 7.5), is
    // what walks them out: a GROUND player unit within four tiles (GH-279 ruling
    // a). The drone does not move them -- CivilianFlight skips aircraft -- and
    // it is not ordered here at all (GH-382, see t=50). Measured on the
    // pinned-seed line: `get_the_porters_clear` (a secondary) is complete (c) at
    // the victory at base tier, and still active (a) at the victory at max tier.
    sim.queueCommand({ kind: 'attackMove', ids: lavi, ...M(33, 8) });
  });
  // The armour climbs to the shelf in single file up x=33 (measured: every hull on x=33.0). Sent as one
  // group, the faster Eitans lead,
  // and since a hit suppresses (2026-10-13) the lead Eitan is pinned at y=17 by the RCL and ATGM in
  // the yard and corks the ramp: on seed 5 both Lavis sat behind it at y=21 for 150 s. So the tanks
  // lead, and the carriers follow four tiles behind the rear tank until it reaches the yard.
  for (let when = 1; when <= 120; when += 5)
    at(when, () => {
      const tanks = lavi.filter((u) => sim.state.alive[u] === 1).map((u) => fx.toNumber(sim.state.posY[u]));
      const ys = Math.max(...tanks, -Infinity);
      if (tanks.length === 0 || ys <= 10) sim.queueCommand({ kind: 'attackMove', ids: eitan, ...M(33, 8) });
      else sim.queueCommand({ kind: 'attackMove', ids: eitan, ...M(33, Math.min(40, ys + 4)) });
    });
  // GH-421 (vehicle separation, after the Tel Marum relay): a porter standing at the warehouse. A porter
  // that breaks for the refuge under the pickets' fire can be pinned on the way against the building's
  // east wall, at (32.0, 3.3-5.4): 1.5-1.9 tiles from its centre, inside the 2-tile danger-close circle
  // of every round aimed at it (3 Conduct a round; two Lavis, one round each 6.7 s). The shells that
  // pinned it keep it there. Seed 3 of the ladder behind Tel Marum III (one infantry squad fewer in the
  // roster, so every body's dice moved) shelled the warehouse over a standing porter for 60 s: 24
  // rounds, Conduct 100 to 43 under the floor of 45, a defeat at 3.2 minutes; seeds 5, 6, 10 and 26 lost
  // 24-39 Conduct the same way and won on 46-58. A player who sees a family standing in that circle
  // does not keep putting the main gun into it: he takes the tanks back out of its reach (12 tiles),
  // to (33, 17), and lets the fear pass. He does it for a family that STAYS inside it (under half a
  // tile in each of the last eight seconds): the others are walking out past the wall and are clear of
  // it in three, and one pinned by a burst walks on within six (424242's is, at 2.03 tiles, and costs
  // nothing). The hold lasts until the plan's own fallback at 250 s, when the clock matters more than
  // the score (the parties go in then, and the warehouse has to be rubble for them); the Lavis are sent
  // back to the yard the moment it ends. While it lasts the orders below leave them where they are.
  // Only the Lavis' gun is heavy: the Namer's cannon and the Eitans' machine guns are not held.
  let holding = false;
  const standing = new Map<number, [number, number, number]>();
  for (let when = 30; when <= 250; when += 2)
    at(when, () => {
      const w = sim.structureAt(30, 4);
      const was = holding;
      holding = false;
      const cx = w < 0 ? 0 : fx.toNumber(sim.structures.cx[w]);
      const cy = w < 0 ? 0 : fx.toNumber(sim.structures.cy[w]);
      for (let i = 0; i < sim.entityCount; i++) {
        if (sim.state.side[i] !== 2 || sim.state.alive[i] !== 1) continue;
        const x = fx.toNumber(sim.state.posX[i]);
        const y = fx.toNumber(sim.state.posY[i]);
        const before = standing.get(i);
        const still = before !== undefined && (x - before[0]) ** 2 + (y - before[1]) ** 2 < 0.25 ? before[2] + 1 : 0;
        standing.set(i, [x, y, still]);
        if (w < 0 || when >= 250 || rt.objectiveStatus('raze_the_stockpile') !== 'active') continue;
        if ((x - cx) ** 2 + (y - cy) ** 2 <= 2 * 2 && still >= 4) holding = true;
      }
      const near = lavi.filter((u) => sim.state.alive[u] === 1);
      if (holding) {
        const inReach = near.filter((u) => (fx.toNumber(sim.state.posX[u]) - cx) ** 2 + (fx.toNumber(sim.state.posY[u]) - cy) ** 2 < 12.5 * 12.5);
        if (inReach.length > 0) sim.queueCommand({ kind: 'move', ids: inReach, ...M(33, 17) });
      } else if (was && near.length > 0) sim.queueCommand({ kind: 'attackMove', ids: near, ...M(33, 8) });
    });
  // GH-421 (vehicle separation): an attack-moving Lavi halts the moment it has a target in range. On
  // 424242 the pair was 1.4 tiles further back at 800 ticks than before (y 19.9 against 18.5; the valve
  // had opened twice at the foot of the ramp, ticks 84 and 88) and halted at the edge of the gun's
  // range, 8-9 tiles from the pickets on the shelf: both Lavis stood at y 17-20 from 40 s to 140 s, the
  // pickets died at 2534 ticks and not at 920, and the porters were not out in 240 s. A player sees a
  // tank that has stopped short and drives it on: a Lavi still south of y 16 that has gained under 0.3
  // tile in the last 5 s is sent to (33,15) with a plain move, from where the pickets are 3-4 tiles off.
  // GH-1360 S3b: on to the yard, (33,8), not (33,15). In the assembly layout the pair stopped at (33,15) and shelled the
  // pickets round the porters at (33.75,7.5) and (35,7.5) from there: eleven heavy-ordnance-danger-close deductions
  // between 80 s and 121 s, Conduct 97 -> 67 on 424242, and the porters never cleared. Driven on to (33,8), the tanks
  // stand within four tiles of the porters, who walk out (the plan's own t=1 order says why), and nothing is aimed
  // into them: Conduct 100, `get_the_porters_clear` complete, credits 192 -> 225 on 424242.
  const laviLast = new Map<number, number>();
  for (let when = 15; when <= 150; when += 5)
    at(when, () => {
      for (const u of lavi) {
        if (sim.state.alive[u] !== 1) continue;
        const y = fx.toNumber(sim.state.posY[u]);
        const before = laviLast.get(u);
        laviLast.set(u, y);
        if (before !== undefined && y > 16 && before - y < 0.3 && !holding) sim.queueCommand({ kind: 'move', ids: [u], ...M(33, 8) });
      }
    });
  // GH-382: the spur's eye covers the ramp, so a drone sent at t=1 is shot down on the way up; it
  // follows the escort in once the spur is clear.
  // fix/air-pathing: it follows the armour's own line up x=33 (via (33,30)) rather than the straight
  // line from its spawn, which the foot route used to give it for free; flown straight, seed 2 of the
  // thirty-seed sweep ended in DEFEAT.
  at(50, () => {
    sim.queueCommand({ kind: 'move', ids: drone, ...M(33, 30) });
    sim.queueCommand({ kind: 'move', ids: drone, ...M(33.5, 8.5), append: true });
  });
  // GH-382: each party takes the first of its own list still standing, re-sent every 15 s, so a party
  // that dies on the shelf hands its door to the other instead of leaving it standing at the deadline.
  // Garrison overhaul (B2, task 9). Cause: the sarim_rifles in the warehouse (30,4) now really sits
  // inside it, so it is a contact the yard check below never clears; the parties waited to the old
  // 200 s fallback and then walked onto its door inside its window's reach (rifles 8 + 1 from inside)
  // and died there (424242: demo_squad#10 killed by the garrison at 225 s), while the escort's
  // attack-move halted at y=15 to duel it from ~10 tiles, where a Lavi's gun hits masonry about once
  // a minute, so the warehouse stood until 272 s and the stockpile was not down at 300 s (10/30).
  // A man inside dies only with his building, and no party can stand off it (every door is within
  // 6 tiles of a warehouse window). So the guns take the warehouse down and the parties take the
  // other two. Party 0 now starts at the shed (34,9), the nearer door from the ramp, because the
  // warehouse is normally rubble by the time either party moves.
  const doors: [number, number][][] = [
    [[34, 9], [30, 4], [36, 3]],
    [[36, 3], [30, 4], [34, 9]],
  ];
  // Since a hit suppresses (2026-10-13) a demolition party that walks onto the shelf while the depot's
  // garrison still stands is pinned at the first door and dies there: on seed 2 the parties overtook
  // an escort halted at y=17-21 and both were dead by t=115, the stockpile untouched. So the parties
  // wait behind the escort until the player's own picture says the yard is his: armour standing in
  // it, and nothing he has seen still standing around the doors -- which, with the warehouse
  // garrisoned, means the warehouse is down.
  const DEPOT = [26, 1, 15, 14] as const;
  const yardHeld = (): boolean =>
    depotEscort.some((u) => sim.state.alive[u] === 1 && (fx.toNumber(sim.state.posX[u]) - 33) ** 2 + (fx.toNumber(sim.state.posY[u]) - 8) ** 2 <= 25);
  // Garrison overhaul (B2): the warehouse, and whether the player has seen an anti-armour gun still
  // standing in the yard proper (x > 27.5, y < 14; an ATGM that has slipped west into the ravine at
  // x 26 cannot see the yard and kept the armour out until 220 s on seed 13 when it counted).
  const warehouse = (): number => sim.structureAt(30, 4);
  const yardGuns = (): boolean =>
    [...pic.identified('recoilless_team'), ...pic.identified('atgm_cell')].some((c) => c.y < 14 && c.x > 27.5);
  for (let when = 45; when <= 285; when += 5)
    at(when, () => {
      if (rt.objectiveStatus('raze_the_stockpile') !== 'active') return;
      // Garrison overhaul (B2): the fallback moves from 200 to 250 s. At 200 the warehouse was still
      // standing on most seeds and the parties walked into its reach; the guns now drop it by 215 s
      // at the latest (30 seeds, every row), and two doors take a party 25 s from the ramp.
      const go = (yardHeld() && pic.contacts(DEPOT).length === 0) || when >= 250;
      demo.forEach((u, k) => {
        if (sim.state.alive[u] !== 1) return;
        if (!go) {
          // Garrison overhaul (B2): once the yard's guns are gone the parties wait on the ramp at
          // y=15.5, 10 tiles from the nearest warehouse window (reach 8 + 1 + 0.5), 6.5 tiles
          // nearer the doors than (33,22), so they are at work soon after the warehouse falls.
          const stage: [number, number] = when < 100 || yardGuns() ? [32.5 + k, 22] : [33.5 + k, 15.5];
          if (when % 15 === 0) sim.queueCommand({ kind: 'move', ids: [u], ...M(...stage) });
          return;
        }
        if (when % 15 !== 0 && sim.state.moving[u] === 1) return;
        const door = (doors[k] ?? doors[0]).find(([x, y]) => sim.structureAt(x, y) >= 0);
        if (door) sim.queueCommand({ kind: 'demolish', ids: [u], structure: sim.structureAt(door[0], door[1]) });
      });
    });
  // The escort holds the depot: an attackMove does not stop at its destination while a contact is
  // still ahead, and a Lavi that has chased a picket off the shelf leaves the parties under the
  // first wave. Re-anchored on the yard every 30 s.
  // Garrison overhaul (B2): from 100 s, once no anti-armour gun is seen in the yard, the armour and
  // the Namer drive INTO the yard with a plain `move` (an attack-move halts at y=15 for the warehouse
  // garrison) and shoot the warehouse from 3-5 tiles, where its rifles cannot hurt them. Measured on
  // 30 seeds and every row: the warehouse falls at 152-215 s (272 s on 424242 before, after the
  // deadline on most seeds). The Namer's cannon is the second gun that hurts masonry (1,090 of the
  // warehouse's 3,060 on seed 4 at max tier) and carries no heavy collateral, so it costs no ROE
  // beside the porters. The spots stay off the porters' way to the shelf (x 32-34, y 2-7): a Lavi
  // parked at (33.5,6.5) blocked one, which then walked along the warehouse wall for 40 s under the
  // Lavis' guns (seed 19 bought: ROE 64, one star).
  const yardSpots: [number, number][] = [[30.5, 8.5], [32.5, 9.5], [33.5, 10.5], [36.5, 8.5], [31.5, 10.5]];
  const closers = [...depotEscort, ...ids('ifv_namer')];
  for (let when = 60; when <= 280; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('raze_the_stockpile') !== 'active') return;
      if (warehouse() >= 0 && when >= 100 && !yardGuns()) {
        closers.forEach((u, k) => {
          const spot = yardSpots[k];
          if (holding && lavi.includes(u)) return; // held off the warehouse (above); the Namer still goes in
          if (spot && sim.state.alive[u] === 1) sim.queueCommand({ kind: 'move', ids: [u], ...M(...spot), exact: true });
        });
      } else if (when % 30 === 0) sim.queueCommand({ kind: 'attackMove', ids: holding ? eitan : depotEscort, ...M(33, 8) }); // not the Lavis while held
    });
  // The stockpile is down, so everything left goes for Adhal: the nearest hostile the player has seen,
  // else the crest. Since #537 the escort no longer walks on from the yard by itself, and three seeds
  // of thirty ended with Adhal's party alive and the armour parked 22 tiles away.
  const pic = new Picture(sim);
  for (let when = 2; when <= 1190; when += 2) at(when, () => pic.update());
  for (let when = 100; when <= 1190; when += 10)
    at(when, () => {
      if (rt.objectiveStatus('raze_the_stockpile') === 'active' || rt.objectiveStatus('kill_adhal') !== 'active') return;
      // GH-707 P3: the mortar stays out of it (see the t=90 push below).
      // GH-421 (vehicle separation): nor the Eitans, until a Lavi is within thirteen tiles of where the
      // push is going. They carry a machine gun and nothing else, are faster than the tanks, and the
      // hunt for Adhal ends at the crest in recoilless rifles: 424242 lost an Eitan to one at 5486
      // ticks, 7 tiles out, which took the roster maximum from 29 to 28. Held back for good, seed 15 was
      // lost; released at nine tiles, seeds 12 and 17 took 13.7 and 11.0 minutes (the Eitan's machine
      // gun is what kills the guard); at thirteen every seed is under 7.2 minutes. They follow the
      // tanks, they do not lead.
      const c = pic.nearest(14, 7);
      const goalX = c ? c.x : 14;
      const goalY = c ? c.y : 7;
      // GH-707 (30 Oct): nor the loaned medic team, which has no business at the crest. Walking it in with the push, a
      // rifle at the crest killed it at 314 s on 424242 (a body, 10 credits, after the sniper's, 259 -> 249).
      const hold = new Set([...demo, ...drone, ...ids('mortar_team'), ...ids('inf_medic_squad')]);
      const tankUp = ids('mbt_lavi').some(
        (u) => sim.state.alive[u] === 1 && (fx.toNumber(sim.state.posX[u]) - goalX) ** 2 + (fx.toNumber(sim.state.posY[u]) - goalY) ** 2 <= 169
      );
      if (!tankUp) for (const e of ids('apc_eitan')) hold.add(e);
      const force = living(sim, hold);
      sim.queueCommand({ kind: 'attackMove', ids: force, ...M(goalX, goalY) });
    });
  // Adhal carries no deadline of his own, so a second, dedicated push for
  // him only needs to exist at all -- it does not need to race the depot.
  // Held back this long on purpose: sent at t=1 alongside the escort, it
  // walks straight through the depot's own live fire on the way north.
  at(90, () => {
    sim.queueCommand({
      kind: 'attackMove',
      // Garrison overhaul (B2): the Namer stays at the depot to shoot the warehouse (above); it joins
      // the push for Adhal with everything else once the stockpile is down.
      // GH-707 P3: without the mortar. Its rounds on Adhal's guard landed on the guard's own wounded
      // beside them (seed 7, bought: nine kills, Conduct under the floor with the gunship's), so the
      // push is made with direct fire alone.
      ids: [...ids('at_team'), ...ids('sniper_team'), ...ids('inf_squad')],
      ...M(17, 7),
    });
  });
};
run('umm_zeitoun_4_clearance', uz4Plan, ledUZ3, 'victory', 'umm_zeitoun_4_clearance');
// GH-277 second wave: the same plan with a forward camp, ordered at 0:00. Gates 10 and 11 at the end of this file.
{
  const camp = forwardCampPlan(uz4Plan, FORWARD_CAMP_SPECS.umm_zeitoun_4_clearance);
  run('umm_zeitoun_4_clearance', camp.plan, ledUZ3, 'victory', 'umm_zeitoun_4_clearance (forward camp)', undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, camp.onEvents);
}

// --- E5 special forces Task 5: the `(bought)` probes ---------------------------
//
// Two missions replayed with a bought-only unit built and fielded: the Zikit into Beit
// Sahwan IV, the Gunship into Umm Zeitoun IV. No shipped mission fields either, so both are
// loaded from the staged drafts (`extraUnits`) and `bought: new Set([id])` is what opens the
// price-only gate -- the same lookup `main.ts`'s `kdfUnlockGate` does from the brigade
// account. They prove two things and only two: a buyer can use the unit (the build is
// accepted, the unit deploys and survives to act), and the credit ladder and star gates do
// not move. The label `'<id> (bought)'` is not `id`, so `missionStars`, `missionCredits`
// and `maxTierProbes` never see these runs, and `LADDER_CREDITS` and `GATES` are read from
// the plain lines only. Whether a probe trivialises its mission is REPORTED, never tuned:
// each prints its clock and credits against the mission's own line.
interface BoughtRun {
  /** `buildBlockedReason` at the first tick, null when the gate is open. */
  blocked: string | null | undefined;
  /** `requestBuild`'s own answer. */
  accepted: boolean;
  /** How many of the unit stood on side 0 when its order was issued. */
  fieldedAtOrder: number;
  /** ...and when the mission ended. */
  aliveAtEnd: number;
  /** What the unit DID, counted from sim events with the unit as shooter/observer. */
  rounds: number;
  hits: number;
  kills: number;
  contacts: number;
  tunnelContacts: number;
  /** GH-274: charges the unit set (`chargeSet`) and charges of its that went off (`chargeDetonated`). */
  chargesSet: number;
  chargesBlown: number;
}

function boughtProbe(
  id: keyof typeof missions,
  basePlan: Plan,
  ledger: LedgerData,
  unitId: string,
  orderAtS: number,
  /** The use this unit must be seen to make: a gunship shoots, a recon unit sees, a placed-charge
   *  carrier sets a charge and a building comes down by it. */
  use: 'fires' | 'sees' | 'sets',
  /** The unit's first order, given its ids and the live sim (a placed-charge carrier picks its
   *  building from what still stands); null gives it none. */
  order: (unitIds: number[], sim: Sim) => Parameters<Sim['queueCommand']>[0] | null,
  /** Orders the unit gets after its first one, given its ids (GH-707 P3: the gunship's focus). */
  after?: (sim: Sim, at: (t: number, fn: () => void) => void, mine: () => number[]) => void,
  /** When the purchase is asked for, in seconds. 0 for every unit the mission's starting logistics
   *  cover; the Tzav (680) waits until the mission's income reaches it. */
  buildAtS = 0
): void {
  const label = `${id} (bought)`;
  const baseStars = missionStars.get(id as string);
  const baseCredits = missionCredits.get(id as string);
  const baseRoe = missionRoe.get(id as string);
  if (baseStars === undefined || baseCredits === undefined || baseRoe === undefined) {
    console.error(`${label}: FAILED — no plain '${id}' winning line to compare against`);
    process.exitCode = 1;
    return;
  }
  const seen: BoughtRun = { blocked: undefined, accepted: false, fieldedAtOrder: 0, aliveAtEnd: 0, rounds: 0, hits: 0, kills: 0, contacts: 0, tunnelContacts: 0, chargesSet: 0, chargesBlown: 0 };
  const mineEver = new Set<number>();
  let idsOf: ((t: string) => number[]) | undefined;
  const plan: Plan = (sim, rt, ids, at) => {
    idsOf = ids;
    basePlan(sim, rt, ids, at);
    // The first tick: 500 / 600 logistics against a 290 / 450 price, so nothing to wait for.
    at(buildAtS, () => {
      seen.blocked = rt.buildBlockedReason(unitId);
      seen.accepted = rt.requestBuild(unitId);
    });
    at(orderAtS, () => {
      const mine = ids(unitId);
      seen.fieldedAtOrder = mine.length;
      for (const m of mine) mineEver.add(m);
      const first = mine.length > 0 ? order(mine, sim) : null;
      if (first !== null) sim.queueCommand(first);
    });
    after?.(sim, at, () => ids(unitId));
  };
  const measured = { result: 'ongoing' as 'ongoing' | 'victory' | 'defeat', stars: 0 as Stars, roeScore: 0, credits: 0, minutes: 0 };
  run(id, plan, ledger, 'victory', label, baseStars, undefined, new Set([unitId]), undefined, undefined, measured,
    // A landed unit is already in `units`; registering it again as an extra would double it.
    unitId in units ? [] : [stagedUnit(unitId)], (evs) => {
    for (const e of evs) {
      if (e.kind === 'fire' && mineEver.has(e.shooter)) {
        seen.rounds++;
        if (e.willHit) seen.hits++;
      } else if (e.kind === 'destroyed' && mineEver.has(e.by)) seen.kills++;
      else if (e.kind === 'chargeSet' && mineEver.has(e.by)) seen.chargesSet++;
      else if (e.kind === 'chargeDetonated' && mineEver.has(e.by)) seen.chargesBlown++;
      else if (e.kind === 'contact' && e.side === 0 && e.level === 'identified' && mineEver.has(e.observer)) seen.contacts++;
      else if (e.kind === 'tunnelContact' && e.side === 0 && e.level === 'identified' && mineEver.has(e.observer))
        seen.tunnelContacts++;
    }
  });
  seen.aliveAtEnd = idsOf ? idsOf(unitId).length : 0;
  console.log(
    `${label}: build ${seen.accepted ? 'ACCEPTED' : 'REFUSED'}${seen.blocked ? ` (${seen.blocked})` : ''}, ` +
      `${unitId} fielded ${seen.fieldedAtOrder} at t=${orderAtS}s, alive at end ${seen.aliveAtEnd}`
  );
  console.log(
    `${label}: vs plain ${id}: stars ${measured.stars} (plain ${baseStars}), ROE ${measured.roeScore} (plain ${baseRoe}), ` +
      `credits ${measured.credits} (plain ${baseCredits}), clock ${measured.minutes.toFixed(1)} min`
  );
  console.log(
    `${label}: use — rounds ${seen.rounds} (hits ${seen.hits}), kills ${seen.kills}, ` +
      `identified ${seen.contacts} unit(s) + ${seen.tunnelContacts} route(s)` +
      (use === 'sets' ? `, charges set ${seen.chargesSet}, brought down ${seen.chargesBlown}` : '')
  );
  // The strongest condition each plan meets: a gunship scores a kill (measured 2 here, 79
  // rounds), a recon unit identifies something (8 units + 1 route measured).
  const used = use === 'fires' ? seen.kills > 0 : use === 'sets' ? seen.chargesSet > 0 && seen.chargesBlown > 0 : seen.contacts + seen.tunnelContacts > 0;
  if (!used) {
    console.error(
      `${label}: FAILED — ${unitId} was fielded and ${
        use === 'fires' ? 'never scored a kill' : use === 'sets' ? 'never set a charge that went off' : 'identified nothing'
      }`
    );
    process.exitCode = 1;
  }
  if (seen.aliveAtEnd < 1) {
    console.error(`${label}: FAILED — ${unitId} did not survive to the end`);
    process.exitCode = 1;
  }
  if (!seen.accepted || seen.fieldedAtOrder === 0) {
    console.error(`${label}: FAILED — the purchase did not put a ${unitId} in the field (${seen.blocked ?? 'no reason given'})`);
    process.exitCode = 1;
  }
  if (measured.result !== 'victory' || measured.stars < baseStars) {
    console.error(
      `${label}: FAILED — ${measured.result.toUpperCase()}/${measured.stars}★ against the plan's ${baseStars}★`
    );
    process.exitCode = 1;
  }
}

// The Zikit is built on the first tick (22 s), then walks to (28,27): from there its sight
// of 14 holds the souk and clinic vents in view behind the escort's push.
// GH-382: the quarter's rubble hides most of what the old open fields showed (8 units and a route from
// (28,27) on the old ground; here (28,27) reads 1 unit). Everywhere the Zikit can see anything on the
// new ground is inside somebody's weapons, and a unit that dies reads as a failed probe -- it stood on
// the apron (30,17) and died there, and at the crossroads and the lane. It goes to the east
// of the clinic yard instead (42,28), outside the rubble and clear of every post, where it looks in on
// the clinic's mouth and identifies the two it surfaces.
// 2026-10-05, infantry halt to fire: (42,28) read nothing at all -- 0 rounds, 0 contacts, 0 routes
// over the whole run -- once the foot units on both sides stopped firing on the move and the
// campaign chain's ledger fielded a third rifle squad here. Four tiles north, (42,24), it
// identifies a route and fires no round; (40,26) and (36,26) also identify one but get into a
// fight (36-39 rounds), and (38,28) and (34,30) still read nothing. Measured, one run each.
// 2026-10-11, a player's attack-move stops where it is sent: (42,24) is two tiles from the
// mortar_line marker (44,24), where the 150 s wave appears, and it had survived only because the
// plan used to end at 2.5 min -- its rifles' hunt finished the shaft head early. Ending at 2.6
// min now, the Zikit died there at 153 s to the wave's own militia. Three tiles south, (42,27),
// it identifies 2 units and the route on 11 rounds and is alive at the end; (40,26), (36,26)
// and (40,28) also survive (49 / 51 / 9 rounds). Measured, one run each.
// 2026-10-13, hits suppress: at (42,27) the Zikit is pinned in its first exchange (8 rounds) and
// dies there; (40,28) and (40,26) die too (12 and 41 rounds). (36,26), the one of the three
// survivors above still standing, identifies 3 units and the route on 50 rounds and is alive at
// the end. Measured, one run each.
// GH-421 (vehicle separation): the plain mission now ends at 2.9 min (its Eitan leads out of the yard and
// the squad follows it, see `bs4Plan`) instead of 2.6, and the 150 s wave at the mortar line (44,24) reached
// the Zikit at (36,26) at 164 s, 8 tiles off: dead 10 s before the end. A recon vehicle is not left to
// the wave it has just been shown: at 120 s it is pulled back to (28,30), 16 tiles from the line. Measured
// on 60 seeds, one run each, deaths of the Zikit: 3 (this), 4 ((22,30) at 100 s), 5 ((24,32) at 140 s, and
// the unmoved (36,26) -- 5 on the base tree too); (30,28) at 140 s died on 424242, the wave reaching it.
boughtProbe(
  'beit_sahwan_4_subterranean',
  bs4Plan,
  led4In,
  'recon_zikit',
  30,
  'sees',
  (mine) => ({
    kind: 'move',
    ids: mine,
    ...M(36, 26),
  }),
  (sim, at, mine) =>
    at(120, () => {
      const m = mine();
      if (m.length > 0) sim.queueCommand({ kind: 'move', ids: m, ...M(28, 30) });
    })
);
// The Gunship is built on the first tick (50 s) and joins the `raze` approach: an
// attack-move to the stockpile the depot escort is already walking to.
// GH-382: the depot is on a shelf now, and the yard holds the four porters. A gunship sent into it
// shot a recoilless team standing two tiles from them, and `heavy ordnance danger-close to civilians`
// walked ROE from 100 to 43 in two seconds -- under the floor of 45, a defeat. It is sent to the
// summit side of the ravine instead, where the picket and the manpad it has to answer for are, and
// stays 13 tiles from the yard.
// GH-707 P3: parked on that side it fired three rounds and scored no kill on the pinned seed: the
// manpad team put a missile into it at 90 s and its weapons were out for the rest of the mission
// (`noSolution` from then on, measured through `projectHit`). A player who knows the manpad is
// still up keeps his gunship out of its reach: it holds over the start line (24, 30) until the
// manpad team is dead, then hunts, every 10 s, the nearest standing enemy the side has
// identified -- never a man already down -- with an attack-move to him.
boughtProbe('umm_zeitoun_4_clearance', uz4Plan, ledUZ3, 'heli_peten_gunship', 55, 'fires', (mine) => ({
  kind: 'move',
  ids: mine,
  ...M(24, 30),
}), (sim, at, mine) => {
  for (let when = 60; when <= 1190; when += 10)
    at(when, () => {
      const st = sim.state;
      const gun = mine().filter((u) => st.alive[u] === 1);
      if (gun.length === 0) return;
      let manpad = false;
      let best = -1;
      let bestD = Infinity;
      const gx = fx.toNumber(st.posX[gun[0]]);
      const gy = fx.toNumber(st.posY[gun[0]]);
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] !== 1 || st.side[i] !== 1) continue;
        const t = sim.unitTypes[st.typeIdx[i]];
        if (t.id === 'manpad_team') manpad = true;
        if (t.isWounded || st.woundState[i] !== 0 || sim.contactLevel(0, i) < 2) continue;
        // GH-421 (vehicle separation): nor a target with civilians beside it. Seed 26 sent the gunship at a
        // rifleman 3 tiles from the porters and `heavy ordnance danger-close to civilians` took ROE from 100
        // to 43 in two seconds, a defeat. A player has the porters on his screen.
        const ex = fx.toNumber(st.posX[i]);
        const ey = fx.toNumber(st.posY[i]);
        let nearCivilians = false;
        for (let c = 0; c < sim.entityCount && !nearCivilians; c++) {
          if (st.alive[c] !== 1 || sim.unitTypes[st.typeIdx[c]].id !== 'civilians') continue;
          nearCivilians = (fx.toNumber(st.posX[c]) - ex) ** 2 + (fx.toNumber(st.posY[c]) - ey) ** 2 <= 49;
        }
        if (nearCivilians) continue;
        const d = (fx.toNumber(st.posX[i]) - gx) ** 2 + (fx.toNumber(st.posY[i]) - gy) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (manpad || best < 0) return;
      sim.queueCommand({ kind: 'attackMove', ids: gun, x: st.posX[best], y: st.posY[best] });
    });
});

// The Tzav (GH-274, closes GH-156) is the third bought unit: 680 logistics against a mission that
// starts with 400 and earns 80 a minute, so the purchase waits for the income (210 s; asked at 215)
// and the carrier is on the road a build time (34 s) later. By then the plan has razed the depot's
// seven buildings and the engineers' work is done, so the Tzav is sent at what is left: a house of
// the town south of the wire. It is ordered at the nearest house that stands at least 6 tiles from
// the civic hall's block (`hall_block`, zone [28,22,4,4], centre (30,24)): its 2.5-tile blast is
// not to be a stray into a flagged zone, and `no hall block` is what this mission's ROE floor reads.
// The order is an explicit `demolish` (a placed charge is never set on halting), and the probe
// asks for the one thing this unit is for: a charge set that then brings a building down.
boughtProbe('wadi_halam_5_depot', wadiHalam5Plan, wh4, 'demo_tzav', 255, 'sets', (mine, sim) => {
  const st = sim.structures;
  const px = fx.toNumber(sim.state.posX[mine[0]]);
  const py = fx.toNumber(sim.state.posY[mine[0]]);
  let best = -1;
  let bestD = Infinity;
  for (let s = 0; s < sim.structureCount; s++) {
    if (st.alive[s] !== 1 || sim.structureTypes[st.typeIdx[s]].id !== 'house') continue;
    const cx = fx.toNumber(st.cx[s]);
    const cy = fx.toNumber(st.cy[s]);
    if (Math.hypot(cx - 30, cy - 24) < 6) continue;
    const d = Math.hypot(cx - px, cy - py);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best < 0 ? null : { kind: 'demolish', ids: mine, structure: best };
}, undefined, 215);

// --- GH-868: a bought Peten and a bought Remetz meet a technical -------------------------------------------------------------------------
//
// GH-560 made every penetration of a hard hull cost at least 34% of its max hp, which put a 12.7 mm round through a thin side plate on a level with
// an ATGM: a technical's DShK killed a Peten from the side in 8 s and a Remetz in 3. The floor now scales with the round's damage (R = 85,
// `PEN_HP_REF_DAMAGE`), and the unit-level table is gated by the `sf2` rows of `pnpm vehicle-health:probe`. This is the MISSION-level half the issue
// asked for: each unit is bought into a mission that fields technicals and sent at them, and what a technical's round costs it is pinned.
//
//   Peten   Wadi Halam III (technicals at 45 s from rif_east, at 170 s from rif_south and at 205 s from rif_east). The mission's own plan builds a
//           Remetz, so the Remetz cannot be bought here. 402 against the 50 logistics the plan leaves: asked every second, accepted at 141 s,
//           on the field at 183 s, then attack-moved at (36,12), 10 tiles from where the 205 s technical enters. Measured on 424242: 4 DShK hits,
//           ONE penetration, costing 113 of 640 hp (17.7%); it kills 3 technicals and stands at the end.
//   Remetz  Wadi Halam V (technicals at 45 s from rif_south and 100 s from rif_east; the plan builds no air). 350 against 400, accepted at 0,
//           on the field at 30 s, attack-moved at (33,30), which the 45 s technical passes. The beam hits air only, so the Remetz cannot answer:
//           it takes six penetrations at 194 of 1100 hp (17.6%) each and dies at 52.7 s. That the Remetz does not outlast ONE technical is the
//           issue's open design half, REPORTED here and not pinned.
//
// Pins, each with the one-line mutation that turns it red (applied, run, restored; see the commit message):
//   bought      the build is accepted and the unit stands on the field                  (`requestBuild` forced false)
//   engaged     at least one technical penetration reached the unit: a survival or cost
//               reading with no sample behind it is vacuous, so none passes             (the unit left at its dock)
//   cost        no single technical penetration costs more than 25% of the unit's max hp (the flat 34% floor: PEN_HP_REF_DAMAGE 5570560 -> 65536
//               reads 218 of 640 and 374+ of 1100)
//   rounds      the Remetz takes at least 5 technical penetrations before it dies        (the flat floor: 3 or 4 on seeds 424242, 1 and 2)
//   used        the Peten scores a kill                                                  (the order sent at the far corner)
//   mission     the plan's mission is still a VICTORY at no fewer stars than its plain line
// Labels `<id> (bought <unit> vs technicals)` are not the mission id, so `missionStars`, `missionCredits`, `maxTierProbes` and both ladders never see
// them. The 30-seed plan sweep re-runs each at every seed and needs a VICTORY on all of them; the pins are read on the pinned seed only (on seeds 1 and 2
// no technical penetrates the Peten, so a pin read there would be vacuous by design).
const TECHNICAL_COST_MAX = 0.25;
const TECHNICAL_ROUNDS_MIN = 5;

function technicalProbe(
  id: keyof typeof missions,
  basePlan: Plan,
  ledger: LedgerData,
  unitId: 'heli_peten' | 'aa_remetz',
  target: readonly [number, number],
  /** Whether the unit can answer a technical (a Peten scores a kill); a Remetz cannot and is judged on what the technical costs it. */
  fires: boolean,
  /**
   * The earliest second the purchase is asked for (default 0: as soon as the purse covers it). GH-1386 batch 3: this probe is about a Peten meeting a
   * technical, not about the economy, but "as soon as affordable" made the purchase a function of the income. Held-ground income on
   * wadi_halam_3 moved the first affordable second from 141 s to 95 s, the Peten reached the road 46 s sooner, took six penetrations and died with no
   * kill. The purchase second is pinned to the one the probe was written around instead, so the engagement is the same whatever the purse does.
   */
  buyNotBeforeS = 0,
  /**
   * GH-1807: which pins this run reads. `kills` (default): the bought, used, kill and mission pins; a run in which no technical penetrates reads no cost or rounds
   * pin and says so (NO SAMPLE). `sample`: the cost and rounds pins, which MUST have a penetration to read (no sample is a failure, never a pass), and the bought,
   * used and mission pins; the kill pin is the other run's, because the Peten that is penetrated here is the one that dies before it kills (below).
   */
  reads: 'kills' | 'sample' = 'kills'
): void {
  const label = `${id} (bought ${unitId} vs technicals${reads === 'sample' ? ', sample run' : ''})`;
  const baseStars = missionStars.get(id as string);
  const baseRoe = missionRoe.get(id as string);
  if (baseStars === undefined || baseRoe === undefined) {
    console.error(`${label}: FAILED — no plain '${id}' winning line to compare against`);
    process.exitCode = 1;
    return;
  }
  const hullHp = (units as Record<string, { hull: { hp: number } }>)[unitId].hull.hp;
  const seen = {
    accepted: false,
    acceptedAt: -1,
    fieldedAt: -1,
    penetrations: 0,
    costs: [] as number[],
    firstHit: -1,
    death: -1,
    kills: 0,
    aliveAtEnd: 0,
  };
  const mineEver = new Set<number>();
  let idsOf: ((t: string) => number[]) | undefined;
  let simRef: Sim | undefined;
  const plan: Plan = (sim, rt, ids, at) => {
    idsOf = ids;
    simRef = sim;
    basePlan(sim, rt, ids, at);
    // Asked every second from the first tick until the build is accepted (the Peten waits for the income); the first sighting of the unit sends it.
    for (let when = 0; when <= 300; when++) {
      at(when, () => {
        if (!seen.accepted && when >= buyNotBeforeS) {
          seen.accepted = rt.requestBuild(unitId);
          if (seen.accepted) seen.acceptedAt = when;
        }
        const mine = ids(unitId);
        for (const m of mine) mineEver.add(m);
        if (seen.fieldedAt < 0 && mine.length > 0) {
          seen.fieldedAt = when;
          sim.queueCommand({ kind: 'attackMove', ids: mine, ...M(target[0], target[1]) });
        }
      });
    }
  };
  const measured = { result: 'ongoing' as 'ongoing' | 'victory' | 'defeat', stars: 0 as Stars, roeScore: 0, credits: 0, minutes: 0 };
  let prevHp = -1;
  run(id, plan, ledger, 'victory', label, baseStars, undefined, new Set([unitId]), undefined, undefined, measured, [], (evs) => {
    const sim = simRef;
    if (sim === undefined || mineEver.size === 0) return;
    const me = [...mineEver][0];
    const typeOfShooter = (i: number): string => sim.unitTypes[sim.state.typeIdx[i]].id;
    const pens = evs.filter((e) => e.kind === 'impact' && mineEver.has(e.target) && e.penetrated && typeOfShooter(e.shooter) === 'technical');
    const hp = sim.state.hp[me];
    seen.penetrations += pens.length;
    if (pens.length > 0 && seen.firstHit < 0) seen.firstHit = sim.tickCount / TICKS_PER_SECOND;
    // One penetration in the tick and the hull still standing: the hp it lost is what that round cost.
    if (pens.length === 1 && prevHp >= 0 && sim.state.alive[me] === 1) seen.costs.push((prevHp - hp) / (hullHp * 65536));
    prevHp = hp;
    for (const e of evs) {
      if (e.kind === 'destroyed' && mineEver.has(e.entity) && seen.death < 0) seen.death = sim.tickCount / TICKS_PER_SECOND;
      else if (e.kind === 'destroyed' && mineEver.has(e.by) && typeOfShooter(e.entity) === 'technical') seen.kills++;
    }
  });
  seen.aliveAtEnd = idsOf ? idsOf(unitId).length : 0;
  const worst = seen.costs.length > 0 ? Math.max(...seen.costs) : 0;
  console.log(
    `${label}: build ${seen.accepted ? `ACCEPTED at ${seen.acceptedAt} s` : 'REFUSED'}, on the field at ${seen.fieldedAt} s, sent to (${target[0]},${target[1]}); ` +
      `technical penetrations ${seen.penetrations} (first at ${seen.firstHit.toFixed(1)} s), worst single cost ${(worst * 100).toFixed(1)}% of max hp over ${seen.costs.length} sample(s), ` +
      `technicals killed ${seen.kills}, ${seen.death >= 0 ? `DEAD at ${seen.death.toFixed(1)} s` : 'alive at the end'}`
  );
  console.log(
    `${label}: vs plain ${id}: ${measured.result.toUpperCase()}, stars ${measured.stars} (plain ${baseStars}), ROE ${measured.roeScore} (plain ${baseRoe}), clock ${measured.minutes.toFixed(1)} min`
  );
  if (PLAN_CHILD) return;
  const fail = (why: string): void => {
    console.error(`${label}: FAILED — ${why}`);
    process.exitCode = 1;
  };
  if (!seen.accepted || seen.fieldedAt < 0) fail(`the purchase did not put a ${unitId} in the field`);
  else if (seen.penetrations === 0) {
    // GH-1807: on the group-order origin fix the force's approach differs and, bought at 141 s, no technician's round reaches the Peten on the pinned seed: it kills the
    // technicals unhurt. The cost and rounds pins then have nothing to read in THIS run, which says so and does not claim them; the sample run (`reads: 'sample'`, bought at
    // 100 s, below) reads them and fails when it too finds no penetration, so the pins cannot go quiet.
    if (reads === 'sample') fail(`no technical penetration reached the ${unitId}: the cost and rounds readings have no sample behind them`);
    else console.log(`${label}: NO SAMPLE — no technical penetration reached the ${unitId}; the cost (${(TECHNICAL_COST_MAX * 100).toFixed(0)}%) and rounds (${TECHNICAL_ROUNDS_MIN}) pins are read by the sample run`);
  } else {
    if (seen.costs.length > 0 && worst > TECHNICAL_COST_MAX)
      fail(`a technical penetration cost ${(worst * 100).toFixed(1)}% of max hp, above ${(TECHNICAL_COST_MAX * 100).toFixed(0)}% (GH-868: the flat 34% floor is back)`);
    if (seen.costs.length === 0) fail('no penetration was alone in its tick: the cost could not be read');
    if (seen.death >= 0 && seen.penetrations < TECHNICAL_ROUNDS_MIN)
      fail(`the ${unitId} died to ${seen.penetrations} technical penetration(s), under ${TECHNICAL_ROUNDS_MIN} (GH-868: the flat 34% floor is back)`);
  }
  if (fires && reads === 'kills' && seen.kills < 1) fail(`the ${unitId} never scored a kill on a technical`);
  if (measured.result !== 'victory' || measured.stars < baseStars) fail(`${measured.result.toUpperCase()}/${measured.stars}★ against the plan's ${baseStars}★`);
}

// GH-1360 S3b: (36,12) -> (34,14). In the assembly layout the Peten at (36,12) took 2 technical hits on the pinned seed and no
// penetration (was 4 hits, 1 penetration), so the engaged pin had no sample. Of 15 points tried round it, (34,14) alone gives
// one: 3 hits, 1 penetration, 3 kills, the mission still a VICTORY at 2 stars. As thin as before (one sample on one seed).
// THIS IS A GATE (a failed pin exits 1), not a report. It proves one thing: a bought Peten sent at the technicals' road takes at least 5 penetrations before it dies,
// none costing more than 25% of its hull, scores a kill, and the mission is still a victory at no fewer stars (GH-868). It is bought at 141 s, the second the purse first covered
// it before GH-1386 gave the mission held-ground income (Was: as soon as affordable, 141 s then, 95 s with the zone), so that the engagement it pins does not move with the purse.
// What that pinning hides, said plainly: bought the moment the purse allows (95 s with the zone), the Peten reaches the road 46 s sooner, takes six penetrations and is lost at 199 s with
// no kill (the mission is still a victory, 2 stars, ROE 100): a player who rushes the helicopter now loses it. Nothing was tuned for that. `PT_PETEN_BUY_AT=0` (any second) prints that run and the gate
// goes red on it, as it should: `PT_PETEN_BUY_AT=0 npx tsx src/backtest/playtest.ts` from tools/.
technicalProbe('wadi_halam_3_counterraid', wadiHalam3Plan, wh2, 'heli_peten', [34, 14], true, Number(process.env.PT_PETEN_BUY_AT ?? 141));
// GH-1807, the sample run. On the group-order origin fix the Peten bought at 141 s is never penetrated on the pinned seed (it kills two or three technicals unhurt), so the run above has no
// sample for the cost and rounds pins. Measured 7 Dec 2026 on the merged tree, whole-playtest runs at PT_PETEN_BUY_AT 96, 98, 100, 102, 104, 108, 112, 116, 120, 130, 136, 141, 160, 180, 200, 230: a
// penetration reaches the Peten at 96 and 100 only (6 of them, the first at 189.4 s, the worst alone in its tick costing 17.6% of max hp over 5 samples, the Peten dead at 199.3 s with no kill); every other
// buy time has none and 1 to 3 kills; and the target tile does not matter (33-35 x 13-15 at 100 s, 32-36 x 13-15 at 141 s: the same 6 penetrations, or none). So no one purchase second can hold
// both the sample and the kill pin, and the two are read by two runs, each with its own witness: the run above reads the kill and mission pins, this one the cost (25%) and rounds (5) pins, with
// the same bought, used and mission pins. Nothing was loosened: a Peten that rushed in dies unarmed of a kill, as the note above already says, and this run still fails on a hit over 25% or a death
// under 5 penetrations. Falsified: `PT_PETEN_SAMPLE_BUY_AT=102` (no penetration) turns this run red (no sample), and `PT_PETEN_BUY_AT=0` still turns the run above red.
technicalProbe('wadi_halam_3_counterraid', wadiHalam3Plan, wh2, 'heli_peten', [34, 14], true, Number(process.env.PT_PETEN_SAMPLE_BUY_AT ?? 100), 'sample');
technicalProbe('wadi_halam_5_depot', wadiHalam5Plan, wh4, 'aa_remetz', [33, 30], false);

// --- Brigade economy Task 5: every optimal plan holds at max tier ----------
//
// Controller ruling (overrides this task's own brief, which asked for exact
// equality): the max-tier pass asserts outcome CLASS, not equality. A plain
// base VICTORY must stay a VICTORY once every KDF unit fielded is patched to
// its own maximum tier -- upgrades are supposed to make the player STRONGER,
// and a mission only a weaker force can win would be a broken track, not a
// balanced one. Stars may only move UP: a stronger force may clear a third
// star a base-tier one could not, and that is a strictly better outcome,
// never one to fail on; what a max-tier run may never do is drop a star the
// base run already earned. Controls, "(no orders)" runs and Task 7's six gate
// probes are not replayed at all -- they prove something about the mission's
// own premise or about `resolveUpgrades`, not about whether a plan holds, and
// every one of them was already excluded from `maxTierProbes` by the same
// `label === id` guard `missionStars` relies on above.
//
// Each replay goes through `run` itself (`tiers: 'max'`, a distinct label so
// neither ladder below reads it, and `measured` to read back what the run
// actually produced without widening `run`'s return type) rather than
// duplicating any of its setup -- registering the sim, resolving upgrades and
// unlocks, and building the mission runtime all have to happen exactly the
// way the base run did them, or a divergence in HOW the roster is built could
// masquerade as a divergence in whether the tracks are balanced.
let maxTierHeld = 0;
/** GH-330: each plain victory's credits at max tier, for the second-campaign report. */
const maxTierCredits = new Map<string, number>();
// Not in a plan-sweep child: the replay is held on 424242 only.
// GH-1384 §6.2: a branched last tier needs a branch, so each replay runs once per uniform branch vector.
// Branch 1 keeps the label `<id> (max tier)` (and is the run the second-campaign report reads); branch 2
// is `<id> branch 2 (max tier)`, which still ends in the pinned-only suffix.
// While `BRANCHES_OPEN` is false a branched tier plays as its envelope, so there is one replay per victory, labelled as on dev.
for (const [probe, branch] of PLAN_CHILD ? [] : maxTierProbes.flatMap((p) => (BRANCHES_OPEN ? ([[p, 1], [p, 2]] as const) : ([[p, 1]] as const)))) {
  const label = branch === 1 ? `${probe.id} (max tier)` : branchTwoMaxTierLabel(probe.id);
  const measured: { result: 'ongoing' | 'victory' | 'defeat'; stars: Stars; roeScore: number; credits: number } = {
    result: 'ongoing',
    stars: 0,
    roeScore: 0,
    credits: 0,
  };
  run(
    probe.id,
    probe.plan,
    probe.ledger,
    'victory',
    label,
    probe.expectStar,
    probe.fielded,
    probe.bought,
    probe.gateOf,
    branch === 1 ? 'max' : { max: 2 },
    measured
  );
  const held = measured.result === 'victory' && measured.stars >= probe.baseStars;
  if (held) {
    maxTierHeld++;
  } else {
    console.error(
      `${label}: FAILED — base ${probe.baseResult.toUpperCase()}/${probe.baseStars}★, ` +
        `max ${measured.result.toUpperCase()}/${measured.stars}★`
    );
    process.exitCode = 1;
  }
  // Review finding 3: no assertion here, deliberately -- the controller's ruling
  // above only gates outcome class and the star floor. This line exists purely
  // so a reader can SEE how much a max-tier force's ROE/credits drifted from its
  // own base run without re-running the harness twice by hand.
  console.log(
    `${label}: ROE ${measured.roeScore} (base ${probe.baseRoe}), ` +
      `credits ${measured.credits} (base ${probe.baseCredits})`
  );
  if (branch === 1) maxTierCredits.set(probe.id, measured.credits);
}
console.log(`max tier: ${maxTierHeld} of ${(BRANCHES_OPEN ? 2 : 1) * maxTierProbes.length} plain victories hold${BRANCHES_OPEN ? ' (both branch vectors)' : ''}`);

// --- GH-1144: every upgrade track of the nine bought-only units -------------
//
// The replay above patches the KDF units a plain winning run FIELDS, and of the nine units GH-1077 made upgradable only the medic squad is on any
// plan's roster (it is loaned into every campaign mission but the tutorial); the other eight were never in a playtest run, so none of their tracks
// was exercised. Two checks (`bought-tracks.ts`), each track on its own so a dead one cannot hide behind a live sibling:
//
//   drills   each track baked alone at its top tier against the unit at base tier, on the same 30 seeds, in the drill that track bears on
//            (armour: seconds survived against one fixed attacker; sensors: the tick a standing target is identified at 6/10/14 tiles; firepower:
//            damage dealt). A tie fails, except the three named armour ties (`EXEMPT`, GH-560: a penetration costs a share of max hp), and a named
//            tie that starts to gain fails until its exemption is deleted.
//   replays  the unit bought and fielded in Umm Zeitoun IV with its tracks at base, one track alone at max, and all at max, the mission's own plan
//            unchanged. The purchase is asked for every 5 s from the first tick until the build is accepted (the camo Lavi costs 960 against 600 in
//            hand). The run must be a VICTORY at no fewer stars than the plain line, the unit must have been built and fielded. The label
//            `<id> (bought <unit> <variant>)` is not the mission id, so `missionStars`, `missionCredits`, `maxTierProbes` and both ladders never see
//            these runs; whether they move the clock or the credits is PRINTED against the plain line, never tuned.
if (!PLAN_CHILD) {
  const checks = trackChecks();
  const verdicts = judgeTracks(checks);
  let gains = 0;
  let exempt = 0;
  for (const v of verdicts) {
    const tag = v.state === 'ok' ? 'gains' : v.state === 'exempt' ? 'EXEMPT TIE' : v.state === 'stale' ? 'STALE EXEMPTION' : 'NO GAIN';
    console.log(`bought track ${v.check.id}.${v.check.track} (${v.check.drill}): ${v.check.detail} -- ${tag}`);
    if (v.state === 'ok') gains++;
    else if (v.state === 'exempt') exempt++;
    else if (v.state === 'stale') {
      console.error(`bought track ${v.check.id}.${v.check.track}: FAILED — the named tie now gains; delete its entry in bought-tracks.ts EXEMPT`);
      process.exitCode = 1;
    } else {
      console.error(`bought track ${v.check.id}.${v.check.track}: FAILED — the track buys nothing its drill can see (${v.check.detail})`);
      process.exitCode = 1;
    }
  }
  for (const k of orphanExemptions(checks)) {
    console.error(`bought track ${k}: FAILED — EXEMPT names a unit/track no check covers`);
    process.exitCode = 1;
  }
  console.log(`bought tracks: ${gains} of ${checks.length} gain, ${exempt} exempt tie(s), over ${NINE.length} units`);

  const HOST = 'umm_zeitoun_4_clearance';
  const hostStars = missionStars.get(HOST);
  const hostCredits = missionCredits.get(HOST);
  const hostRoe = missionRoe.get(HOST);
  if (hostStars === undefined || hostCredits === undefined || hostRoe === undefined) {
    console.error(`bought tracks: FAILED — no plain '${HOST}' winning line to compare against`);
    process.exitCode = 1;
  } else {
    let held = 0;
    let total = 0;
    for (const unitId of NINE) {
      const json = (units as Record<string, UnitTypeJson | undefined>)[unitId];
      if (json === undefined) throw new Error(`bought tracks: ${unitId} is not registered in @lions/data`);
      const own = tracksOf(json);
      const variants: { name: string; tiers: { unit: string; tracks: readonly string[] } | undefined }[] = [
        { name: 'base', tiers: undefined },
        ...own.map((t) => ({ name: t, tiers: { unit: unitId, tracks: [t] } })),
        { name: 'all tracks', tiers: { unit: unitId, tracks: own } },
      ];
      for (const variant of variants) {
        total++;
        const label = `${HOST} (bought ${unitId} ${variant.name}) (track replay)`;
        const seen = { accepted: false, at: -1, blocked: null as string | null | undefined, fielded: false, aliveAtEnd: 0 };
        let idsOf: ((t: string) => number[]) | undefined;
        const plan: Plan = (sim, rt, ids, at) => {
          idsOf = ids;
          uz4Plan(sim, rt, ids, at);
          for (let when = 0; when <= 600; when += 5) {
            at(when, () => {
              if (!seen.accepted) {
                seen.blocked = rt.buildBlockedReason(unitId);
                seen.accepted = rt.requestBuild(unitId);
                if (seen.accepted) seen.at = when;
              }
              if (ids(unitId).length > 0) seen.fielded = true;
            });
          }
        };
        const measured = { result: 'ongoing' as 'ongoing' | 'victory' | 'defeat', stars: 0 as Stars, roeScore: 0, credits: 0, minutes: 0 };
        run(HOST, plan, ledUZ3, 'victory', label, hostStars, undefined, new Set([unitId]), undefined, variant.tiers, measured);
        seen.aliveAtEnd = idsOf ? idsOf(unitId).length : 0;
        // The tier asked for is the tier the sim was handed: the registered JSON must equal the unit baked independently here (base: raw; one track:
        // `aloneAtMax`; all: every track at its top tier), or a harness that dropped the tier would replay the base unit under a track's name.
        const expected =
          variant.tiers === undefined
            ? json
            : variant.tiers.tracks.length === own.length
              ? (applyUpgrades(json as unknown as UpgradableUnit & UnitTypeJson, maxTiers(json as unknown as UpgradableUnit), maxPicks(json as unknown as UpgradableUnit, 1)) as UnitTypeJson)
              : aloneAtMax(json, variant.tiers.tracks[0]);
        const registeredAsAsked = JSON.stringify(registeredUnits.get(unitId)) === JSON.stringify(expected);
        const ok = registeredAsAsked && seen.accepted && seen.fielded && measured.result === 'victory' && measured.stars >= hostStars;
        console.log(
          `${label}: build ${seen.accepted ? `ACCEPTED at ${seen.at} s` : `REFUSED${seen.blocked ? ` (${seen.blocked})` : ''}`}, fielded ${seen.fielded ? 'yes' : 'NO'}, alive at end ${seen.aliveAtEnd}; ` +
            `${measured.result.toUpperCase()} ${measured.minutes.toFixed(1)} min, stars ${measured.stars} (plain ${hostStars}), ROE ${measured.roeScore} (plain ${hostRoe}), credits ${measured.credits} (plain ${hostCredits})`
        );
        if (ok) held++;
        else {
          console.error(
            `${label}: FAILED — ${
              !registeredAsAsked
                ? 'the sim was not handed the tier this replay asked for'
                : seen.accepted
                  ? seen.fielded
                    ? 'the run lost stars or the mission'
                    : 'the unit never stood on the field'
                  : 'the build was never accepted'
            }`
          );
          process.exitCode = 1;
        }
      }
    }
    console.log(`bought track replays: ${held} of ${total} hold in ${HOST}`);
  }
}

// --- Task 7: the harness proves the gates open where the ladder says -------
//
// The three star-gated units carry `stars_min` 12 (`breach_team`), 30
// (`scout_shachaf`) and 44 (`apc_kipod`) -- data/units/breach_team.json,
// scout_shachaf.json, apc_kipod.json. The design measured that a ★★ player
// reaches each gate at mission 6/15/22 of the flattened `world.json` order
// (region -> town -> mission), so this asserts the gate is OPEN there and
// CLOSED one mission earlier -- against a SYNTHETIC ladder (controller ruling
// R2, see the comment on `missionStars` above), not the harness's own chained
// `led…` ledgers, which do not reliably reach the gates.

const missionOrder: string[] = [];
for (const region of world.regions) {
  for (const town of region.towns) {
    for (const missionId of town.missions) missionOrder.push(missionId);
  }
}

/**
 * WP-G-E2 Task 2 (R-3, R-10): the roster ladder, measured per town chain,
 * over the same region -> town walk `missionOrder` above performs.
 * `roster.surviving_units` only ever appends (CLAUDE.md, "known scaling
 * debts" -- it is CUMULATIVE), so the largest `roster out` a chain's own
 * winning plan reaches is the honest measure of how far one continuous
 * playthrough through that chain could grow it. This is deliberately NOT a
 * campaign-wide total: the chained `led…` ledgers above do not thread one
 * ledger through all 26 missions (`missionStars`' own comment, and R-10), so
 * no run here ever accumulates a whole campaign's roster -- only the largest
 * SINGLE CHAIN, which is the most this instrument honestly knows.
 *
 * `rosterMax`/`rosterMaxMissionId` are read again below, beside
 * `LADDER_CREDITS`, where the `ROSTER_MAX` pin and the `ROSTER_CAP`
 * cross-check live.
 */
let rosterMax = -1;
let rosterMaxMissionId = '';
for (const region of world.regions) {
  for (const town of region.towns) {
    let chainMax = -1;
    for (const missionId of town.missions) {
      const out = missionRosterOut.get(missionId);
      if (out === undefined) continue;
      if (out > chainMax) chainMax = out;
      if (out > rosterMax) {
        rosterMax = out;
        rosterMaxMissionId = missionId;
      }
    }
    console.log(`roster total: ${town.name} max ${Math.max(chainMax, 0)} over ${town.missions.length} missions`);
  }
}

/** `missionOrder`, paired with each mission's own recorded grade. A mission
 *  with no recorded winning plan contributes 0 stars and is named here, once,
 *  rather than silently dropped -- only the tutorial (which is not itself a
 *  `world.json` entry, so it can never appear in this walk at all) should
 *  ever be missing a `missionStars` entry. */
const missionResults: [string, MissionResult][] = missionOrder.map((missionId) => {
  const stars = missionStars.get(missionId);
  if (stars === undefined) {
    console.log(`gate ladder: no recorded winning plan for ${missionId} (contributes 0 stars)`);
  }
  // WP-G-E1: this used to hardcode `roe: 0` -- harmless while nothing read it, but
  // `conductLedgerAfter` below needs the real recorded Conduct score for each mission.
  return [missionId, { stars: stars ?? 0, roe: missionRoe.get(missionId) ?? 0, ticks: 0, lost: 0 }];
});

/** The synthetic `campaign.mission_results` ledger a real playthrough would
 *  hold after clearing the first `count` missions of `missionOrder` -- built
 *  the same way `MissionRuntime`'s own end-of-mission write is (spec §4.1),
 *  so `starsEarned`/`unlockReason` read it exactly as they read a real save. */
function syntheticLedgerAfter(count: number): LedgerData {
  const results: Record<string, MissionResult> = {};
  for (let i = 0; i < count; i++) {
    const [missionId, result] = missionResults[i];
    results[missionId] = result;
  }
  return { 'campaign.mission_results': results };
}

/**
 * The Conduct twin of `syntheticLedgerAfter`: the synthetic `roe.mission_ratings` ledger
 * a real playthrough would hold after clearing the first `count` missions of
 * `missionOrder` -- WP-G-E1 (2026-09-18). `conductAtLeast`/`unlockReason`'s `roeMin` check
 * reads `roe.mission_ratings` only, never `campaign.mission_results`, so the star-gate
 * walk above cannot exercise the ten Conduct-gated units at all; this is the missing
 * half. Same shape, same reasoning: an empty object at `count === 0` reads as "no
 * missions rated yet" (`ratings(ledger)` sees a non-null map with zero keys and falls
 * through to the legacy `roe.cumulative_rating` check, which is absent here), so a
 * Conduct gate is always CLOSED before the first mission regardless of its floor.
 */
function conductLedgerAfter(count: number): LedgerData {
  const ratings: Record<string, number> = {};
  for (let i = 0; i < count; i++) {
    const [missionId, result] = missionResults[i];
    ratings[missionId] = result.roe;
  }
  return { 'roe.mission_ratings': ratings };
}

interface GateSpec {
  /** The star-gated unit this line names in the printout. */
  unit: string;
  starsMin: number;
  /** 1-based position in `missionOrder` where the measured ladder opens this gate. */
  opensAfter: number;
}

// Task 2 (WP-G-E3) already re-pinned `apc_kipod` once, before any of the three
// re-pins below: Beit Sahwan III's `carries: true` flag (mission order 4) earned
// it a third star, pulling the ladder's cumulative past 44 one mission earlier and
// moving `opensAfter` 22 -> 21 (`breach_team` and `scout_shachaf` fall well clear
// of mission 4 and are untouched) -- that 21 is where the first re-pin below starts.
// Re-pinned twice (WP-G-E3 Task 3), both times from the printed line.
// First: `khan_rafid_1_recon` (mission order 6) reached 3 stars, pulling
// `scout_shachaf`'s running total past its 30-star floor one mission earlier
// (15 -> 14: cumulative at mission 14 went 29 -> 30). Second, on the
// controller's ruling that the screen's own order timing is the plan's to
// change: `beit_sahwan_1_recon` (mission order 2, BEFORE khan_rafid_1_recon)
// also reaches 3 stars, and its own extra star propagates through every
// later checkpoint. `breach_team`'s cumulative at mission 5 moved 11 -> 12,
// crossing its 12-star floor one mission sooner (opensAfter 6 -> 5); the same
// shape moves `apc_kipod` (43 -> 44 at mission 20, opensAfter 21 -> 20).
// `scout_shachaf`'s own crossing point does NOT move again: mission 13's
// cumulative (now 29, was 28) is still below its 30-star floor and mission
// 14's (now 31, was 30) is still above it, so `opensAfter` stays 14 -- only
// the printed totals moved, re-measured rather than assumed.
// Re-pinned again (WP-G-E3 Task 4): `deir_amun_1_recon` (mission order 9,
// BEFORE `scout_shachaf`'s own checkpoint at mission 13/14) reaches 3 stars,
// pulling the running total past the 30-star floor one mission earlier again
// (14 -> 13: cumulative at mission 13 went 29 -> 30, so 13 is CLOSED no
// longer). `breach_team`'s own checkpoint (mission 5) falls before mission 9
// and is untouched. `apc_kipod`'s printed totals both move (+1, mission 9
// falls before its own checkpoint at mission 20) but 43 stars at mission 19
// is still short of its 44-star floor, so `opensAfter` stays 20 -- only the
// totals moved there, same shape as `scout_shachaf` not moving again above.
// Re-pinned a final time (WP-G-E3 Task 5): `umm_zeitoun_1_recon` (mission
// order 18) and `umm_zeitoun_3_clearance` (mission order 20) both reach 3
// stars. `breach_team` (checkpoint at mission 5) and `scout_shachaf`
// (checkpoint at mission 13) both fall well before mission 18 and are
// untouched. `apc_kipod` moves again: mission 18's own promotion applies
// from mission 18 onward, so mission 19's cumulative -- one mission before
// mission 20's own promotion ever applies -- already carries that one extra
// star (43 -> 44), crossing the 44-star floor a mission earlier than before
// (`opensAfter` 20 -> 19); mission 20's printed total carries BOTH
// promotions (45 -> 47) but that mission was already past its own checkpoint
// under the old pin, so only the totals move there, same shape as
// `scout_shachaf` and `apc_kipod` not moving again in the two blocks above.
// This is the final triple for WP-G-E3.
const GATES: GateSpec[] = [
  { unit: 'breach_team', starsMin: 12, opensAfter: 5 },
  { unit: 'scout_shachaf', starsMin: 30, opensAfter: 13 },
  { unit: 'apc_kipod', starsMin: 44, opensAfter: 19 },
];

/** Every gate's two checks on this run's ladder, for the plan sweep's cross-seed count. */
const gateRecords: GateRecord[] = [];

for (const gate of GATES) {
  const openLedger = syntheticLedgerAfter(gate.opensAfter);
  const openStars = starsEarned(openLedger);
  const openReason = unlockReason({ starsMin: gate.starsMin }, openLedger);
  console.log(`gate ${gate.unit}: OPEN after mission ${gate.opensAfter} at ${openStars} stars`);
  if (openReason !== null) {
    console.error(
      `gate ${gate.unit}: FAILED — expected OPEN (>= ${gate.starsMin} stars) after mission ${gate.opensAfter}, got ${openStars} stars`
    );
    process.exitCode = 1;
  }

  const closedAfter = gate.opensAfter - 1;
  const closedLedger = syntheticLedgerAfter(closedAfter);
  const closedStars = starsEarned(closedLedger);
  const closedReason = unlockReason({ starsMin: gate.starsMin }, closedLedger);
  gateRecords.push({ gate: gate.unit, open: openReason === null, closed: closedReason !== null });
  console.log(`gate ${gate.unit}: CLOSED after mission ${closedAfter} at ${closedStars} stars`);
  if (closedReason === null) {
    console.error(
      `gate ${gate.unit}: FAILED — expected CLOSED (< ${gate.starsMin} stars) after mission ${closedAfter}, got ${closedStars} stars`
    );
    process.exitCode = 1;
  }
}

// --- Task 7b: the Conduct-gated units, walked the same way ------------------
// (nine at WP-G-E1; E6 added a tenth, aa_remetz, at Conduct 85: the two swarm plans build it.)
//
// WP-G-E1 (2026-09-18, GH-173): the lead raised these nine `roe_rating_min` floors
// from 35-65 to 70-90 so they would spread across a well-played campaign instead of
// clearing en masse after mission 1 (docs/campaign/economy/prices.md §3.2 found
// exactly that at the old floors -- every winning plan scores Conduct >= 75, so even
// the highest old floor, 65, was already open the moment any credits existed at all).
//
// Measured here, walking the REAL per-mission Conduct scores above rather than the
// old finding's numbers (which predate several map/plan fixes and a mission-order
// change): raising the ceiling to 90 does not change this outcome. `beit_sahwan_breach`
// -- mission 1, unconditionally -- scores Conduct 97 on its own, so the average after
// mission 1 IS 97 (a single data point), which already clears every floor <= 90. The
// campaign average never drops below 93.5 for the rest of the ladder either (its low
// point, mission 26). So EVERY ONE of the ten gates below still opens after mission 1
// -- `opensAfter: 1` for all ten, asserted below -- and no floor inside the lead's
// mandated 70-90 band can delay that on this ladder: doing so would require a floor
// above 97 (mission 1's own score), outside the mandated range, or a change to mission
// content, outside this work package's scope (unit JSON + one doc + test pins only).
// The floors still carry real meaning: they raise the bar from "any winning plan
// clears it" to "only a genuinely clean one does", which matters for a realistic
// player this optimal-play harness cannot model (prices.md §9 finding 1) -- it is
// the VALUE of the floor, not its opening mission on this ladder, that moved.
interface ConductGateSpec {
  /** The Conduct-gated unit this line names in the printout. */
  unit: string;
  roeMin: number;
  /** 1-based position in `missionOrder` where the measured ladder opens this gate.
   *  All ten read 1 -- see the comment above for why no floor in [70, 90] can move it. */
  opensAfter: number;
}

const CONDUCT_GATES: ConductGateSpec[] = [
  { unit: 'recon_drone', roeMin: 70, opensAfter: 1 },
  { unit: 'attack_drone', roeMin: 72, opensAfter: 1 },
  { unit: 'yahalom_squad', roeMin: 75, opensAfter: 1 },
  { unit: 'demo_squad', roeMin: 77, opensAfter: 1 },
  { unit: 'sniper_team', roeMin: 80, opensAfter: 1 },
  { unit: 'heli_peten', roeMin: 82, opensAfter: 1 },
  { unit: 'ifv_namer', roeMin: 85, opensAfter: 1 },
  { unit: 'dozer_d9', roeMin: 87, opensAfter: 1 },
  { unit: 'mbt_lavi', roeMin: 90, opensAfter: 1 },
  { unit: 'aa_remetz', roeMin: 85, opensAfter: 1 },
];

for (const gate of CONDUCT_GATES) {
  const openLedger = conductLedgerAfter(gate.opensAfter);
  const openReason = unlockReason({ roeMin: gate.roeMin }, openLedger);
  console.log(`gate ${gate.unit}: OPEN after mission ${gate.opensAfter} (Conduct floor ${gate.roeMin})`);
  if (openReason !== null) {
    console.error(
      `gate ${gate.unit}: FAILED — expected OPEN (avg Conduct >= ${gate.roeMin}) after mission ${gate.opensAfter}, got "${openReason}"`
    );
    process.exitCode = 1;
  }

  const closedAfter = gate.opensAfter - 1;
  const closedLedger = conductLedgerAfter(closedAfter);
  const closedReason = unlockReason({ roeMin: gate.roeMin }, closedLedger);
  gateRecords.push({ gate: gate.unit, open: openReason === null, closed: closedReason !== null });
  console.log(`gate ${gate.unit}: CLOSED after mission ${closedAfter} (Conduct floor ${gate.roeMin})`);
  if (closedReason === null) {
    console.error(
      `gate ${gate.unit}: FAILED — expected CLOSED (avg Conduct < ${gate.roeMin}) after mission ${closedAfter}, got open`
    );
    process.exitCode = 1;
  }
}

// --- E6: the swarm missions' carriers were built and the beam fired -----------
// The optimal plans of Umm Zeitoun II and Wadi Halam III build a Remetz at t=0 (`e6Remetz`). A refused
// build (gate closed, short of logistics) or a carrier that never strikes would leave the beam as
// untested content, so each is a failure, not a quiet line.
for (const [missionId, rec] of remetzReport) {
  console.log(`remetz ${missionId}: build accepted ${rec.accepted}, deployed ${rec.built}, beam strikes ${rec.beams} (seed 424242)`);
  if (!rec.accepted || !rec.built || rec.beams === 0) {
    console.error(`remetz ${missionId}: FAILED — the plan's carrier must be accepted, deployed and strike at least once`);
    process.exitCode = 1;
  }
}
if (remetzReport.size !== 2) {
  console.error(`remetz: FAILED — expected the two swarm missions to report, got ${remetzReport.size}`);
  process.exitCode = 1;
}

// --- Brigade economy step 1: the optimal ladder's credit total ---------------
//
// The sum of every winning plan's value in `world.json` order. Pinned here the way
// the star gates are, so a content or weight change that moves what the campaign
// pays is a red line with a number, not a silent drift. Re-pin deliberately, in the
// same commit as the change that moved it, and say why. The balance analyst fits
// prices (steps 2-3) against this figure.
let ladderCredits = 0;
// `?? 0` for the same reason the star ladder's walk above needs one: a mission
// with no recorded winning plan contributes nothing, and it was already named
// in that log line rather than silently dropped here too.
for (const missionId of missionOrder) ladderCredits += missionCredits.get(missionId) ?? 0;
// Measured 2026-09-15 under weights win 100 / secondary 40 / home 10 / conduct 1.
// Re-pinned 2026-09-15, same day: "home" now counts only the starting force
// (ruling R4) -- production units no longer inflate the payout, which moved
// the total 5644 -> 5544.
// Re-pinned 2026-09-17: 5544 -> 5531. `qarn_hadid_3_clearance`'s rescue-detail
// waypoint moved from [29,3] to [21,2] (brittle-plan fix, see the plan's own
// comment above) to stop the detail's survival being a knife edge at a
// stronger KDF tier -- the new route trips a different ROE/roster outcome
// (80 -> 77 ROE, one fewer survivor) for the same 2 stars, moving that one
// mission's credits 225 -> 212 and the ladder by the same -13.
// `khan_rafid_1_recon`'s fix (jeep's gate-transit route) changed nothing
// about its own outcome -- VICTORY 0.5 min, ROE 100, stars 2, credits 260,
// byte-identical to before -- so it contributes no change here.
// Re-pinned 2026-09-19 (WP-G-E3 Task 1): 5531 -> 5490. No star moved and no
// weight changed -- the three GATES lines are still 6 / 15 / 22. Beit Sahwan III
// now declares `intel.marked_positions` in `produces` and is run on the merged
// `{ ...led1, ...led2 }` ledger the app would really hand it, so its own hostile
// placements spawn pre-marked and fight at full range from tick zero: III goes
// ROE 100 -> 89 and roster out 24 -> 22, worth -31 credits, and IV inherits the
// two-unit-smaller roster for -10 more. -41 total, both from carry-over fidelity
// rather than from a plan change (neither plan was touched).
// Re-pinned 2026-09-19 (WP-G-E3 Task 2): 5490 -> 5530 (+40, exactly
// `carryingComplete`). Beit Sahwan III's `picture` now flags `carries: true`,
// so III's own grade moves 2 -> 3 stars and its plain-run credits 209 -> 249;
// `beit_sahwan_4_subterranean` (mission 5, the only mission that reads III's
// output) is byte-identical before and after (VICTORY 2.1 min, ROE 98, stars 2,
// roster out 23, credits 178) -- the flag changes what III is CREDITED for, not
// what it produces, so nothing downstream moves. `GATES`' `apc_kipod` line moves
// with it: mission 4's extra star pulls the campaign's running total past its
// starsMin (44) one mission earlier (44 stars after mission 21 where it read 42
// before), so `opensAfter` re-pins 22 -> 21; `breach_team` and `scout_shachaf`
// are unaffected (their own gates fall well clear of mission 4's own position).
// Re-pinned twice 2026-09-19 (WP-G-E3 Task 3), both from the printed line.
// First: 5530 -> 5580 (+50). `khan_rafid_1_recon` now completes
// `find_the_west_lane` (a carrying secondary), moving its own grade 2 -> 3
// stars: +40 `carryingComplete`, plus +10 `unitHome` because the drone
// survives its detour this time (roster out 5 -> 6) where the old plan's
// drone was shot down at the alley row before the mission ended. `GATES`'
// `scout_shachaf` line moved with it (15 -> 14, see above).
// Second, on the controller's ruling that the screen's own order timing is
// the plan's to change: 5580 -> 5661 (+81). `beit_sahwan_1_recon` now
// completes `hvt_seen` too, moving its own grade 2 -> 3 stars: a clean +40
// `carryingComplete` (credits 260 -> 300, ROE and roster out both unchanged
// at 100 / 19 -- no home/conduct drift on the mission itself). The other
// +41 is carry-over, not a second star: `led1` (this mission's own surviving
// roster) feeds `beit_sahwan_3_clearance` two missions later, and holding
// the screen for 32s changes exactly which units are alive and where when
// III's own placements spawn -- III's run goes ROE 89 -> 100 and roster out
// 22 -> 24 (credits 249 -> 280, +31), and `beit_sahwan_4_subterranean`
// inherits III's now-larger roster in turn (credits 178 -> 188, +10).
// 40 + 31 + 10 = 81, matching the measured ladder delta. `GATES`'
// `breach_team` and `apc_kipod` lines move with it (see above); `scout_shachaf`
// does not move again.
// Re-pinned 2026-09-19 (WP-G-E3 Task 4): 5661 -> 5751 (+90, a clean
// `carryingComplete`). `deir_amun_1_recon` now completes both `find_the_chief`
// and `find_the_gap_gun`, moving its own grade 2 -> 3 stars: credits 180 -> 270.
// Deir Amun I's own ledger is not threaded into `deir_amun_2_foothold` in this
// harness (see the plan's own comment -- the `{}` fidelity gap is deliberately
// left open, per the task brief), so nothing downstream moves: no carry-over
// term, unlike Tasks 2 and 3. `GATES`' `scout_shachaf` line moves with it
// (14 -> 13, see above). `breach_team`'s `opensAfter` is untouched -- mission
// 9 falls after its own checkpoint at mission 5, so that cumulative never
// sees the extra star. `apc_kipod`'s printed totals both move (+1: 45/43,
// were 44/42) since mission 9 falls before its checkpoint at mission 20, but
// 43 is still short of its 44-star floor, so `opensAfter` stays 20.
// Re-pinned a final time 2026-09-19 (WP-G-E3 Task 5): 5751 -> 5849 (+98),
// three terms, each read off `rt.startingCount`/`rt.startingHome` rather than
// guessed from the printed `roster out` line (which is the CUMULATIVE pool
// across the whole chain, not this mission's own starting force -- see
// "roster.surviving_units is CUMULATIVE" in CLAUDE.md's known scaling debts).
// (i) `umm_zeitoun_1_recon` itself: +40, a clean `carryingComplete` --
// `find_the_missile_team` completes, ROE stays 100 and home stays 7 of 7, so
// nothing else moves (credits 200 -> 240). (ii) `umm_zeitoun_2_buildup`,
// fed by `ledUZ1`: +20, entirely `unitHome` -- its OWN grade stays 2 stars
// and its ROE stays 98, but two more of UZ1's now-differently-composed
// survivors come home through UZ2's fight (`startingHome` 7 -> 9 of the same
// `startingCount` 10), a carry-over side effect of UZ1's route rather than a
// second star (credits 198 -> 218). (iii) `umm_zeitoun_3_clearance` itself:
// +38 -- `find_adhal` completes for a clean +40 `carryingComplete`, partly
// offset by -2 `conductPoint` (ROE 89 -> 87, both far above the 65 floor;
// `unitHome` is unchanged at 7 of 7, since two more starting-force units are
// FIELDED this time -- `startingCount` 10 -> 12, likely UZ2's own carry-over
// reaching UZ3's `from_ledger` draw in turn -- and just as many of the extra
// two are lost, credits 194 -> 232). 40 + 20 + 38 = 98, matching the measured
// ladder delta. `umm_zeitoun_4_clearance`, fed by `ledUZ3`, is credit-neutral
// (`startingCount`/`startingHome` both unchanged at 12/11, credits 237 both
// times) even though its own printed `roster out` moves (28 -> 30) purely
// from the larger cumulative pool passing through. `GATES`' `apc_kipod` line
// moves with it (see above); `breach_team` and `scout_shachaf` do not.
// Re-pinned 2026-10-02 (GH-345, First Light cut to two problems): 5849 ->
// 5736 (-113), every term on the Beit Sahwan chain and nothing else, read
// off the printed per-mission credits before and after. First Light itself
// 217 -> 160 (-57): no dock, so the plan buys nothing and brings 3 of its 8
// home rather than 14 of a bought-up force -- ROE rises 97 -> 100 and the
// grade stays 2 stars. The smaller roster it hands on then costs every
// later Beit Sahwan mission a little in `unitHome`, never a star:
// beit_sahwan_1_recon 300 -> 290, beit_sahwan_2_foothold 180 -> 170,
// beit_sahwan_3_clearance 280 -> 254 (ROE 100 -> 94 as well),
// beit_sahwan_4_subterranean 188 -> 178. -57 - 10 - 10 - 26 - 10 = -113.
// `GATES` does not move: no mission's star count changed.
// GH-382 moved Wadi Halam II-V onto new ground: 5736 -> 5689 (-47), every term on the Wadi
// Halam chain and nothing else (II 188 -> 186, III 190 -> 170, IV 187 -> 170, V 159 -> 151).
// GH-382 moved Umm Zeitoun II-IV onto new ground: 5689 -> 5757 (+68), every term on the Umm Zeitoun
// chain and nothing else (II 218 -> 228, III 232 -> 280, IV 237 -> 247). III's +48 is its three
// stars: the drone now reaches its overlook before the posts fall, and the families are ferried.

// GH-382 moved Khan Rafid II-III onto new ground: 5757 -> 5801 (+44), every term on the Khan Rafid
// chain and nothing else (II 220 -> 225, III 216 -> 255); recomputed on the merge with the Umm
// Zeitoun arc, not summed: 5689 + 68 + 44 = 5801 and the ladder printed 5801.

// GH-382 moved Deir Amun II-III onto new ground: 5801 -> 5828 (+27, recomputed on the merge with Khan Rafid), every term on the Deir Amun
// chain and nothing else (II 225 -> 247, III 240 -> 245). II's +22 is ROE: the yard on its spur
// takes less contact in the flagged hamlet (97 against 70-75); III's +5 is the same, 90 against 85.
// GH-382 moved Qarn Hadid II-III onto new ground: 5828 -> 5801 (-27, recomputed on the merge with Deir
// Amun, not summed), every term on the Qarn Hadid chain and nothing else (II 227 -> 197, III 212 -> 215).
// II's -30 is fewer survivors handed on (16 out against 19) at the same two stars and ROE 97; III's +3 is
// ROE 100 against 77, the same two stars.
// GH-382 moved Beit Sahwan II-IV onto new ground: 5801 -> 5846 (+45, recomputed on the merge with Qarn Hadid),
// every term on the Beit Sahwan chain and nothing else (II 170 -> 200, III 254 -> 247, IV 178 -> 200;
// III's ROE is 87 against 94 -- the old town has a house on every side of a shot).
// GH-382 Tel Marum I-III onto new ground, recomputed on the merge with Beit Sahwan (5846 -> 5844, -2, read
// off the printed per-mission credits, not summed): II 198 -> 196, III 230 -> 245 (ROE 100 against 98),
// and Umm Zeitoun III 280 -> 265, which inherits the roster Tel Marum III hands on.
// 2026-10-05, infantry halt to fire (PR #402): 5844 -> 5830, -14, read off the printed per-mission
// credits: Beit Sahwan breach +10, III +2, IV +10; Wadi Halam I -10, II -10, V +30; Khan Rafid I -10,
// II -40, III +5; Tel Marum II +20; Qarn Hadid III +4; Umm Zeitoun III -5, IV -20. No star moved:
// every change is a clock or survivor count, from foot units that kneel to fire.
// 2026-10-07, razing the objective costs no Conduct (stepRoe skips a structure a `raze`
// objective names): 5830 -> 5868, +38, read off the printed per-mission credits. Every term
// is a raze mission's own ROE recovering what its target set used to charge, nothing else:
// Wadi Halam II 176 -> 180 (ROE 96 -> 100: pump house + shed), Wadi Halam V 181 -> 200
// (81 -> 100: the depot's three warehouses, two concrete stores and two sheds, 19 points),
// Tel Marum II 216 -> 218 (96 -> 98; the 2 left are the shed at (36,34) outside `ammo_draw`,
// which the plan's demo team levels on the way and which is still judged), Qarn Hadid II
// 197 -> 200 (97 -> 100), Umm Zeitoun II 228 -> 230 (98 -> 100), Umm Zeitoun IV 227 -> 235
// (92 -> 100). No star moved: every one of the six sits at 2 before and after.
// 2026-10-08, buildings drawn to their footprints (PR #444): the one-tile-deep plots no fit can
// draw within 2x were re-authored on the same tiles, so no route, sight line or marker moved.
// 5868 -> 5870, +2, read off the printed per-mission credits: Qarn Hadid III 219 -> 221 (ROE
// 94 -> 96), its six warehouse tiles on row 15 now sheds and pump houses (ROE penalty 2, not
// 3). Khan Rafid II and Umm Zeitoun IV read the same. No star moved.
// 2026-10-11, Wadi Halam pacing (GH-90, GH-93; docs/campaign/wadi_halam/pacing-2026-10.md):
// 5870 -> 5850, -20, every term on the Wadi Halam chain and nothing else: II 180 -> 170, III
// 170 -> 180, V 200 -> 180 (I and IV read 160 and 170 as before). II and V are contested every
// 25-45 s now and bring fewer units home; III's thinner echelons (the lead's ruling: mean clock
// <= 6.0 min) cost it less than its two old waves did. ROE stays 100/100/100/70/100; no star moved.
// 2026-10-11, a halt holds and a player's attack-move stops where it is sent (the lead's
// ruling; sim.ts's `sweep` on the order): 5850 -> 5947, +97, read off the printed per-mission
// credits. Every term is a clock, Conduct or survivor count moving because units that used to
// walk on from their goal to the nearest contact their side remembered now hold there: Beit Sahwan III 249 -> 275
// (ROE 89 -> 95), Khan Rafid II 185 -> 215, Deir Amun II 247 -> 257, Qarn Hadid III 221 -> 235
// (ROE 96 -> 100), Umm Zeitoun III 260 -> 270, IV 235 -> 252, Wadi Halam II 170 -> 180; against
// Wadi Halam I 160 -> 150 and Umm Zeitoun II 230 -> 220. No star moved. Four plans now carry
// legs the hunt used to walk for them (Tel Marum II, Qarn Hadid III, Wadi Halam V; Beit Sahwan
// IV's bought Zikit moved off the wave's spawn tile) -- see each plan's own comment.
// 2026-10-11, the winning plans hold on thirty seeds (#537 follow-up): 5947 -> 5917, -30, read
// off the printed per-mission credits. Wadi Halam II 180 -> 170 (the ford picket and the engineers
// now join the hold once their jobs are done, and one more of them dies there: roster out 9 -> 8)
// and Umm Zeitoun IV 252 -> 232 (after the raze everything goes for Adhal instead of standing in
// the yard: done in 3.3 min instead of 3.8, roster out 32 -> 30). Every other mission reads the
// same. No star moved, and neither did any gate.
// 2026-10-13, anti-armour target choice (lead exception, sim): 5917 -> 5947, +30, read off the
// printed per-mission credits, and the whole move is Wadi Halam V, 180 -> 210. The sim change
// alone took it to 170 (roster out 15 -> 14: the gate's ZU-23 stopped wasting its belts on the
// Eitan); the plan now sends the armour through the gate first and the soft column after the
// gun is down, which hands on 17. Wadi Halam I's anchor moved two tiles west and its credits
// did not. No star moved, and neither did any gate.
// 2026-10-13, anti-tank missiles outrange tank guns (the lead's ruling: Spike 9 -> 13, Kornet
// 10 -> 14, Hellfire 10.5 -> 15) and the three plans it broke re-scripted (Wadi Halam I, Qarn
// Hadid II and III, each explained in its own comment): 5947 -> 5972, +25, read off the printed
// per-mission credits.
// - Beit Sahwan III 275 -> 270: the Spike alone. No plan touched it.
// - Wadi Halam I 150 -> 180: the new plan brings more home, roster out 2 -> 4.
// - Wadi Halam II 170 -> 190: it inherits those survivors.
// - Qarn Hadid II 200 -> 190 and III 235 -> 225: the Kornet's reach, and the foot that now hunt it
//   off the engineers' road.
// No star moved, and the apc_kipod gate opens on time on 30/30 seeds.
// 2026-10-13, GH-291: a routed unit no longer runs -x. It runs from the last hostile fire, or holds
// when there is none (a raider shaken only by its own side's rounds). 5972 -> 5952, -20, read off
// the printed per-mission credits.
// - Wadi Halam II 190 -> 180: the re-scripted plan (see its comment) holds the corner and searches a
//   stalled hold instead of chasing to the pasture's far corner; roster out 10 -> 9.
// - Wadi Halam V 210 -> 200: the sim alone, and its HOLD branch (putting -x back in the hold's place
//   restores 210); no plan touched it. Done in 5.4 min instead of 5.8, roster out 19 both ways.
// No star moved, and neither did any gate.
// 2026-10-13, #584: hits, bounces and splash suppress (BOUNCE_SUPP_MULT x2.0, not 2/65536), a
// bounce off armour the round could never penetrate is harmless, and SUPP_STAT_DIVISOR is 730.
// 5952 -> 6025, +73, read off the printed per-mission credits:
// - Beit Sahwan breach 170 -> 180, I 290 -> 300, III 270 -> 275, IV 210 -> 200;
// - Khan Rafid I 300 -> 310, III 265 -> 260; Qarn Hadid II 190 -> 210, III 225 -> 235;
// - Umm Zeitoun III 270 -> 280, IV 232 -> 245; Wadi Halam II 180 -> 190, V 200 -> 190.
// The model alone, except Umm Zeitoun IV: its re-planned script (see its comment) reads 245 where
// the old script read 249 on the new model. The other three re-plans (Qarn Hadid III, Khan Rafid
// III, Wadi Halam V) leave the pinned seed's credits where the model put them. No star moved, and
// every gate opens on time on 30/30 seeds.
// 2026-10-14, the garrison overhaul (a garrison fires from its windows, reaches further and sees
// from its floor; sarim_rifles can garrison): 6025 -> 5940, -85, read off the printed per-mission
// credits (10 a surviving unit, plus ROE):
// - Wadi Halam IV 170 -> 204: the plan now levels only the cache house from the NE corner, ROE 94
//   (was 70) with no unit lost; Wadi Halam V 190 -> 210: roster out 18 -> 19, following that ledger;
// - Beit Sahwan IV 200 -> 144: ROE 100 -> 94 and roster out 19 -> 14 against the garrisons there;
// - Khan Rafid III 260 -> 236: ROE 90 -> 86, roster out 14 -> 12;
// - Deir Amun II 257 -> 217: roster out 15 -> 11 (the plan smokes the pump house for the tunnel charge);
// - Qarn Hadid II 210 -> 190: its Sarim rifles now garrison and shoot back, roster out 17 -> 15;
// - Qarn Hadid III 235 -> 216: ROE 100 -> 91, roster out 23 -> 22, find_the_grove_post left open;
// - Umm Zeitoun IV 245 -> 265: the plan drives in on the warehouse once no AT gun is seen, roster out 31 -> 33.
// Every plan, control and gate holds on 30 seeds; no star moved.
// 2026-10-15, GH-598: the D9 is a vehicle (`mobility.wheeled: true`; its `engineer` role had made it
// foot). 5940 -> 5930, -10, read off the printed per-mission credits:
// - Wadi Halam V 210 -> 200: roster out 18 -> 17. Not a route: the dozer's track is identical to
//   t=80 s (nothing on its road is a boulder). The plan's hold re-anchor at 85 s is the first group
//   order to include the D9, and a group order slots it in the vehicle front rank now, not the
//   infantry grid behind; every slot behind it moves, and a demo_squad dies at the gate (32.5,14.5)
//   at 232 s where it lived before. Still VICTORY, ROE 100, ★★, 30/30 seeds (slowest 5.4 -> 5.5 min).
// No other mission fields a D9 and no plan builds one; no star or gate moved.
// 2026-10-21, fix/air-pathing: aircraft fly an all-open field, not the foot one. 5930 -> 5920, -10:
// - Khan Rafid I 310 -> 300: roster out 5, one fewer survivor. Its drone is spent on the alley flyby
//   by design (shot down ~30.6 s, see the plan's note); flown straight it now dies before the 0.5 min
//   victory instead of just after it. Still VICTORY, ROE 100, 3 stars, 30/30 seeds.
// The two plans whose drones the straight line put over a post (Umm Zeitoun III and IV) were
// re-routed instead (their own notes); with that, no star, outcome or seed moved.
// 2026-10-22, GH-707 P3: every infantry unit falls wounded (hull.wounds, both sides), and five plans
// were re-tuned for it (their own notes). 5920 -> 5842, -78, read off the printed per-mission credits:
// Beit Sahwan I-III 180/200/275 -> 170/188/269; Wadi Halam I, II 180/190 -> 170/180; Beit Sahwan IV
// 144 -> 190; Khan Rafid II, III 215/236 -> 212/240; Deir Amun II, III 217/245 -> 224/242; Tel Marum
// II, III 218/245 -> 200/236; Qarn Hadid III 216 -> 189; Umm Zeitoun II, III 220/280 -> 208/265. The
// losses are men down (a squad that loses men regenerates only its standing men's shares) and Conduct
// spent on wounded enemies the guns kill beside their squads; Beit Sahwan IV gains its survivors.
// Every plan wins on 30 of 30 seeds; no star, outcome or gate moved.
// 2026-10-23, the lead's wound rules (a man down holds no ground, pays no intel, and splash that
// kills him costs no Conduct) and Qarn Hadid III's mortar back with its column: 5842 -> 5953. Against
// the pre-P3 5920, +33: Beit Sahwan I 180 -> 170, Wadi Halam I, II 180/190 -> 170/180 (men down);
// Beit Sahwan IV 144 -> 190; Khan Rafid III 236 -> 240; Deir Amun II 217 -> 227; Qarn Hadid III
// 216 -> 219. Every other mission pays as it did before P3. No star, outcome or gate moved.
// 2026-10-25, GH-421 Stage 2 (movers-only vehicle avoidance; accepted by the lead): 5953 -> 5971, +18,
// read off the printed per-mission credits: Beit Sahwan III 275 -> 280 (+5) and IV 190 -> 200 (+10);
// Wadi Halam I 170 -> 180 (+10), II 180 -> 190 (+10) and IV 204 -> 198 (-6); Deir Amun II 227 -> 237
// (+10) and III 245 -> 230 (-15); Khan Rafid III 240 -> 237 (-3); Qarn Hadid III 219 -> 225 (+6); Umm
// Zeitoun IV 265 -> 256 (-9). Hulls no longer drive through one another, so the men a plan loses and the
// survivors it brings home move a little; every other mission pays as before. Every plan wins on 30 of
// 30 seeds, ROSTER_MAX stays 29, every gate opens on time, no star or outcome moved.
// 2026-10-25, GH-802: Tel Marum III's plan takes the flank and cuts the relay, its carrying
// secondary. 5953 -> 5993, +40: Tel Marum III 245 -> 285, stars 2 -> 3, roster out 7, no unit lost.
// Every other mission pays as it did; no outcome or gate moved.
// 2026-10-25, both changes together (GH-421 Stage 2 merged with GH-802's Tel Marum relay): 6011 =
// 5953 + 18 (vehicle avoidance, the ten missions above) + 40 (Tel Marum III 245 -> 285). The two are
// exactly additive: Tel Marum III pays 285 with avoidance on, and every other mission pays as listed
// under GH-421. Every plan wins on 30 of 30 seeds, ROSTER_MAX 29, every gate on time.
// 2026-10-25, GH-274 item 5, the swarm missions: 5993 -> 5983, -10. Umm Zeitoun II 220 -> 230 (the swarm is
// a kill, and it replaces a loiter drone worth less); Wadi Halam III 180 -> 160 (two swarms ride the 170 s
// wave, and the seed-424242 run loses bodies to them). Both plans build a Remetz now. Every plan still wins
// on 30 of 30 seeds; no star, outcome or gate moved.
// 2026-10-25, GH-421 Stage 2 merged with GH-274 item 5 (read off a fresh run, not added up): 5991.
// Main's 5983 plus the ten avoidance missions (+18, listed above) less Umm Zeitoun II, which pays 220
// under avoidance against main's 230 (roster out 16 against 17: one body fewer comes home). No star,
// outcome or gate moved; every plan, the two that build a Remetz included, wins on 30 of 30 seeds.
// 2026-10-25, GH-161, Wadi Halam I gets its east-bank crest and a re-solved plan (the APC alone at
// (12,24)): 5983 -> 6013, +30. Wadi Halam I 170 -> 180, II 180 -> 190, III 160 -> 170 (more men come
// home). Every plan still wins on 30 of 30 seeds; no star, outcome, gate or Conduct moved.
// 2026-10-26, GH-828, the Wadi Halam I crest merged with vehicle avoidance (GH-421 Stage 2), and the plan
// re-solved to win 30 of 30 again (the APC's bank order follows the screen's at 140 s): 5991 -> 5951, -40.
// The seed-424242 run now brings home 3 men from Wadi Halam I, not 4, and Wadi Halam I, II and III pay
// 170, 160 and 160 (490; 530 on main, 540 in the unfixed merge). Every other mission pays what it paid.
// No star, outcome, gate or Conduct moved.
// 2026-10-26, GH-707 ruling 2, First Light fields one Nemala medic team on loan and a `wounded_evac` marker:
// 5951 -> 5961, +10, read off the printed per-mission credits: First Light 170 -> 180 (roster out 4 -> 5, the
// medic carries a wounded man out who would have bled). The medic is on loan, so ROSTER_MAX stays 29. Still
// VICTORY, ROE 100, 2 stars, 30 of 30 seeds, slowest 5.0 min; the passive control still loses on 30 of 30;
// every other mission pays what it paid.
// 2026-10-28 (GH-865, lead): Sarim ATGM cells moved into cover 2 in three more missions. 5961 -> 5973, +12, read
// off the printed per-mission credits: Deir Amun III 230 -> 245 (a pair on the spoil field's east knolls, ROE 85 -> 90),
// Qarn Hadid III 225 -> 219 (one cell on the knoll's east shoulder, ROE 100 -> 94), Umm Zeitoun IV 256 -> 259 (one cell
// on the ramp's west knoll, ROE 91 -> 94). Every plan still wins 30 of 30, no star or gate moved, ROSTER_MAX stays 30.
// Umm Zeitoun III's two singles in cover were measured and left out: they cost one survivor at 424242, which carries into
// Umm Zeitoun IV and drops ROSTER_MAX to 27.
// 2026-10-30, GH-707 (the lead's ruling): a loaned Nemala medic team in 18 more missions' starting forces (19 of
// 26 with First Light). 5973 -> 6201, +228, read off the printed per-mission credits: Beit Sahwan I 300 -> 310, II
// 200 -> 210, III 280 -> 290, IV 200 -> 210; Khan Rafid III 237 -> 260 (ROE 87 -> 90); Deir Amun I 270 -> 280, III
// 245 -> 250 (ROE 90 -> 85); Qarn Hadid I 310 -> 320, II 190 -> 210, III 219 -> 229; Umm Zeitoun II 220 -> 240, III
// 280 -> 290; Wadi Halam II 160 -> 180, III 160 -> 190, IV 198 -> 208, V 200 -> 220. Deir Amun II and Tel Marum I
// pay what they paid (Tel Marum I brings home 5, not 6). Seven missions were measured and left out, see
// `tools/src/medic_every_mission.test.ts`'s `LEFT_OUT`. Every plan still wins 30 of 30 seeds, no star or gate moved.
// 2026-10-30, GH-707, the last seven: the loaned medic team in the seven missions PR 905 left out, each plan re-solved.
// 6201 -> 6279, +78, read off the printed per-mission credits: Wadi Halam I 170 -> 190, Khan Rafid I 300 -> 310, Khan Rafid
// II 215 -> 235 (ROE 90 -> 100), Tel Marum II 218 -> 228, Tel Marum III 285 -> 295, Umm Zeitoun I 240 -> 248 (ROE 100 -> 98),
// Umm Zeitoun IV 259 -> 259. Every plan wins 30 of 30, no star or gate moved. ROSTER_MAX moves 31 -> 30 on its own line.
// 2026-10-31, GH-912 (Ein Qasab, the flood week): 6279 -> 6929, +650, the three new missions and nothing else, read off
// the printed per-mission credits: Ein Qasab I 250 (ROE 100, three stars, 79 s), II 250 (ROE 90, three stars, 6.6 min),
// III 150 (ROE 70, two stars, 6.2 min). Every shipped mission pays what it paid (byte-identical run lines); the ladder
// is now over 29 missions. No star gate moved: the three open after missions 5, 13 and 19 of the flattened order and
// Ein Qasab sits at 22 to 24; the Conduct gates all still open at 1. ROSTER_MAX stays 30.
// 2026-11-01, GH-912, three Ein Qasab beats re-keyed so each fires with its group alive: 6929 -> 6979, +50, read off the
// printed per-mission credits: Ein Qasab II 250 -> 255 (ROE 90 -> 95: the gap rider now waits beyond the gap and comes
// in at 90 s), III 150 -> 195 (ROE 70 -> 85, 6.2 -> 6.0 min: Hallaq's man runs at 15 s and is stopped on the lip, so the
// head is clear of his truck earlier), I unchanged at 250. Every other mission's run line is byte-identical to the tree
// before the change. Every plan still wins 30 of 30; no star or gate moved; ROSTER_MAX stays 30.
// 2026-11-04, GH-277 Task 15 (field works in the campaign): 6979 -> 6994, +15, read off the printed per-mission credits. Seven
// missions list `field_works` (the five `*_2_foothold`, Umm Zeitoun II and Wadi Halam II); the three that fielded no
// `demo_squad` (Beit Sahwan II, Deir Amun II, Khan Rafid II: plan L4, option (a)) are lent one, because a foothold with an
// allow list and nobody to build is dead content. The plans do not use it. Beit Sahwan II 210 -> 220 (roster out 15 -> 16:
// the squad comes home), Khan Rafid II 235 -> 240 (roster out 8, ROE 100 -> 95 on 424242: one more body shifts every later entity id
// and so the wave streams; over the 30 sweep seeds the plan's mean ROE is 95.33 without the lent squad and 95.17 with it, 26 and 25
// seeds under 100, so 424242 was the lucky seed and the mean did not drop), Deir Amun II pays what it paid (its gate-open probe, a
// report-only breach_team variant, reads 247 -> 217 and roster out 10 -> 8 for the same cause, an id shift in the later waves; its
// own run line and its ROE 97 on all 30 seeds are unchanged). Every plan still wins 30 of 30, every passive control
// still loses 30 of 30, and the new medic-only control (a station ordered at 1 s, nothing else) loses on 30 of 30 in each
// of the six missions that have a no-orders control; no star or gate moved.
// 2026-11-04, GH-277 Task 15 (the militia works): 6994 -> 7007, +13, read off the printed per-mission credits. Eight missions
// gain an authored militia work (a `structures[]` entry on side 1): Qarn Hadid II (observation post + firing position),
// Khan Rafid II (firing position), Umm Zeitoun III and IV (observation post), Khan Rafid III (clinic + post), Beit Sahwan III
// (clinic), Wadi Halam III and V (weapons workshop). Only two pay differently: Wadi Halam V 210 -> 220 (the workshop is the
// eighth `raze` target, the plan levels it too, and the win comes at 5.0 min and not 5.3: `no_bleed` is still open when the last
// primary falls, stars unchanged at 2) and Umm Zeitoun IV 259 -> 262 (ROE 94 -> 97 on 424242: traced with a temporary `roe` event
// print. Main bills two `heavy ordnance danger-close to civilians` hits, -3 each, at ticks 1604 and 1737; with the post on the ramp the
// plan's ordnance lands elsewhere and only one is billed, at 2486. Nothing else in the run moved Conduct). Every other run line keeps its credits; Beit Sahwan III, Khan Rafid III and Umm Zeitoun III
// move by 0.1 to 0.2 min on the seed-424242 run line; the SLOWEST of the 30 seeds moves more, and only because it is one tail seed:
// Beit Sahwan III 2.9 -> 3.7 min (its clinic at (38,25); with the placement removed the sweep reads 2.9 again) and Khan Rafid III
// 3.9 -> 2.0 min (the clinic at (22,15) alone gives 2.0; with both placements removed 3.9). Neither tail was traced seed by seed. Every plan still wins 30 of 30, every passive control still loses, no star or gate moved.
// 2026-11-08, first_contact means the two combat sides meeting (mission.ts `isEnemyFire`/`isEnemyContact`): 7007 -> 6997, -10, read off the
// printed per-mission credits. Was 7007. Exactly one mission moved: Beit Sahwan Breach 190 -> 180 (stars 2, ROE 100, 30 of 30 wins, 5.0 min and
// roster out 5 all unchanged). Its two first-contact replies used to fire at tick 400, when a militiaman first spotted a villager; they now
// fire at tick 608, when the plan's squad first sees the militia, so the south village's ring is committed later in the run. Every other
// mission's credits line is byte-identical, and so is every star and gate. Khan Rafid III is the one mission whose plan would have lost a star
// (2 -> 1, ROE 90 -> 66, 1.5 -> 3.4 min, and the star ladder 68 -> 67, which closes the scout_shachaf gate at 29 stars): its rocket team spawned at
// tick 2 only because of the old rule, so that trigger is now an explicit 0.1 s timer and the mission plays as it did. See docs/agent-notes/mission-findings.md.
// 2026-11-08, a side no longer cuts a structure it owns (sim.ts `selectBreachTarget`, GH-1183): 6997 -> 6977, -20, read off the printed per-mission
// credits of a playtest on the tree with GH-1170 already in. Was 6997. Exactly one mission moved: Wadi Halam V 220 -> 200 (stars 2, ROE 100, roster out
// 19, 30 of 30 wins; slowest win 5.6 -> 6.4 min). Its militia weapons workshop is the eighth `raze` target and a side-1 gun truck standing beside it
// used to cut it down at tick 127 of every run, so the plan had been razing seven buildings and getting the eighth for nothing; now the plan levels it,
// inside the same five minutes. The scripted plan's target list swaps its last two entries to keep the gate-open run winning (it lost seed 22 on the
// deadline otherwise): 30 of 30 on the sweep seeds and on 100-129. Every other mission's credits line is byte-identical, and no star or gate moved.
// The two changes (this one and GH-1170's -10) are independent: measured alone each, 7007 -> 6987 and 7007 -> 6997; together 6977.
// See docs/agent-notes/mission-findings.md.
// 2026-11-09, Khan Rafid III gets a real first contact (GH-1173): 6977 -> 6955, -22 (on top of GH-1183), read off the printed per-mission credits. Was 6977. Exactly one
// mission moved: Khan Rafid III 260 -> 238 (stars 2, ROE 90 -> 78, 1.5 -> 2.5 min on 424242, roster out 10 -> 10). Its rocket team spawned at tick 2 only
// because of the old rule and was held there by a 0.1 s timer (GH-1170); the trigger is `first_contact` again, which now fires at tick 176 (the
// plan's drone identifies the souk's militia cell). Unchanged, the plan read 1 star (ROE 66, 3.4 min) on 424242 and 2 stars on every other seed (200 of
// 200 on seeds 1..200). The one placed change is the east-lane rocket team, one tile, (34, 15) -> (35, 14). See docs/agent-notes/mission-findings.md.
// 2026-11-15, GH-1360 S3b, every shipped mission's starting force in the assembly layout (Beit Sahwan Breach `authored`): 6955 -> 6923,
// -32 (6890 before the Umm Zeitoun IV plan fix below; was 6955), read off the printed per-mission credits of a playtest on the S3b tree against its base. Sixteen missions moved, none lost
// a seed (45 of 45 plans win on all 30 sweep seeds, after four plan fixes (the fourth, Umm Zeitoun IV's Lavis driven on to the yard,
// for Conduct, not a lost seed): Wadi Halam I's jeep drives the families into the refuge,
// Deir Amun I's drone takes a second look for the crew, Umm Zeitoun I buys a sweep when its drone is down): Beit Sahwan III 290 -> 280,
// IV 210 -> 230; Deir Amun II 237 -> 247, III 250 -> 255; Ein Qasab III 195 -> 160; Khan Rafid I 310 -> 320, III 238 -> 255; Qarn Hadid
// II 210 -> 220, III 229 -> 237; Umm Zeitoun I 238 -> 248, III 300 -> 280, IV 262 -> 225 (192 at ROE 67 before its plan fix; now ROE 100); Wadi Halam I
// 190 -> 180, II 180 -> 200, III 190 -> 170, V 200 -> 190. The star ladder (68) and every gate held.
// 2026-11-16, GH-1386 batch 3 (beit_sahwan_2, wadi_halam_3, deir_amun_3): unchanged at 6923. Per-mission credits byte-identical, 0 of 30 plan runs differ on all three
// (docs/campaign/economy/held-ground-census.md, section 10). wadi_halam_3's "bought heli_peten" probe now buys at 141 s instead of "as soon as affordable":
// the zone income made that 95 s and the probe failed, so its engagement is pinned to the second it was written around.
// 2026-11-16, GH-1386 batch 2 (beit_sahwan_3, tel_marum_3, umm_zeitoun_3, wadi_halam_5): unchanged at 6923. The same measurement as batch 1 (docs/campaign/economy/held-ground-census.md, section 9):
// the printed per-mission credits are byte-identical; umm_zeitoun_3, the one of the four whose plan builds, differs on ONE of 30 seeds (21: a squad is
// accepted 50 s sooner and the win comes 0.4 s later, with the same stars, ROE and credits).
// 2026-11-16, GH-1386 batch 1 (held-ground income on khan_rafid_2, qarn_hadid_2, tel_marum_2): unchanged at 6923. Measured, not assumed:
// zone income reaches credits only through a plan's decisions, and these three plans buy nothing, so on all 30 seeds each plan's result, clock,
// stars, ROE and credits are identical to the digit (docs/campaign/economy/held-ground-census.md, section 8); the printed per-mission credits are
// byte-identical to the tree before the change. LADDER_STARS (68) and ROSTER_MAX (26) are unmoved for the same reason.
// 2026-11-16, GH-1438 (Qasr Liwan, The Long Ground town 1) on top of that: 6923 -> 8093, +1170. Was 6923. The 29 older missions keep main's 6923 (their credits
// lines are those of main); the five Qasr Liwan missions add 1170 with `start_layout` "assembly" on all five (I 240, II 220, III 250, IV 230, V 230). The credit
// ladder is over 34 missions now (was 29). Earlier drafts of this pin read 8115 (assembly absent) and 8060 (assembly present but the older 29 at 6890): both were
// stale, because the branch's merge of main had dropped main's four S3b plan fixes from this file (Deir Amun I's second look, Umm Zeitoun I's sweep, Umm
// Zeitoun IV's yard, Wadi Halam III's Peten point (34, 14)); they are restored and 6923 + 1170 is what the full run prints.
// The assembly layout also sped up three Qasr Liwan wins, so their `min_win_seconds` floors (floor(fastest win / 4), `--min-win`) fall by 1 s each: II 74 -> 73, IV 57 -> 56, V 83 -> 82. Was 74, 57, 83.
// 2026-11-17, GH-1438 (Bir Tarsha, The Long Ground town 2; I, II, III and V, IV follows): 8093 -> 8927, +834, read off the printed per-mission credits of a playtest on the branch
// (I 225, II 169, III 195, V 245 on seed 424242). Was 8093.
// Bir Tarsha IV (GH-1438, part 3): 8927 -> 9242, +315 (IV 305 on seed 424242, 2 stars; V 245 -> 255 now that IV precedes it in the ledger; the others unchanged). Was 8927.
// 2026-11-22, GH-1438 (Jurf Nadi, Act IV town 1, and Mina Sahil, town 4): 9242 -> 10996, +1754 = +784 (Jurf Nadi I 225, II 174, III 180, IV 205 on seed 424242) and +970 (Mina Sahil I 275, II 210, III 275, IV 210), read off the printed per-mission credits of a playtest on the branch.
// Was 9242. The credit ladder is over 47 missions now (was 39). Nothing older moved; the towns do not share a ledger on the ladder (each starts on `{}`), so the two sums add.
// Khan Rafid IV (the fourth Khan Rafid mission, 22 Nov 2026, PR 1733): +180 (IV pays 180 on seed 424242, 2 stars, Conduct 100, the jeep plan); no other mission
// reads its ledger. With all three (the merge of dev into PR 1737): 11176 over 48 missions, read off the printed ladder of a full playtest on the merged tree. Was 10996.
// 2026-12-02, PR 1937 merging dev: GH-1907 (11176 -> 11160, -16) and GH-1963 (11176 -> 11188, +12) land together, 11128, read off the printed
// ladder of a seed-424242 run on the merged branch (`PT_PLAN_SWEEP=0`). They share missions and interact: summed they would read 11172, measured it is 44 lower. Stars 113 and intel 61 of 65 did not move.
// GH-1907: an enemy that was never ordered no longer cuts the neutral wall beside it (and an aircraft never does), so the plans' fights through
// ex-defect openings change slightly in ROE, losses and time on 11 missions; Bir Tarsha III keeps its 195 because its two authored atgm cells
// carry `stance: { kind: "breach" }` and cut the same six walls on purpose. GH-1963: tracked hulls pivot at 35 to 40 deg/s (the lead's ruling of
// 1 Dec); the credit moves are Conduct bonuses that follow where the slower hulls come to rest. Stars (113) did not move. Was 11176.
// GH-1807 (2026-12-07, the plain group order's origin is the tile that holds the members' mean): +20 (Wadi Halam I 180 -> 190 and II 180 -> 190 on seed 424242), 11148 over 48 missions, the printed ladder of a full playtest on the merged branch (`PT_PLAN_SWEEP=0`; dev printed 11128 on the same run, per mission the same but those two): the plans' group orders start from another tile, so the two Wadi Halam fights end with a Conduct bonus 10 higher; nothing else moved, stars (113) neither. Was 11128.
// GH-1889 T1 (2026-12-14, the Bir Tarsha II plan re-authored for a turret that traverses: its guns go onto the missile teams at 60 s, and from 300 s the squads take a post still standing):
// +20, 11148 -> 11168. On seed 424242 II wins in 9.5 min, not 8.7, with 8 home, not 7 (159 -> 169), and IV, which reads II's ledger, has the extra unit (295 -> 305). Every other mission's
// credits line is dev's to the byte (a full playtest of each tree, diffed). Stars (113) did not move. Was 11148. II's fastest win over the 30 seeds falls under 444 s, so its
// `min_win_seconds` floor (floor(fastest / 4)) falls by 1 s, 111 -> 110 (data/accounts/min_win_seconds.json). Bir Tarsha's roster total is 27, was 26 (II's extra survivor; report only).
// GH-2206 (2026-12-14, a fleeing civilian never takes a medic team's stretcher seat): +6, 11168 -> 11174. On seed 424242 Jurf Nadi II's residents head for the refuge at once instead of detouring to the medic team
// (ROE 79 -> 85, credits 174 -> 180, `residents_through`); every other mission's credits line is dev's to the byte (a full playtest of each tree,
// diffed). Report only: Jurf Nadi III and IV bring one more home (roster out 12 -> 13, 19 -> 20), and Bir Tarsha I's slowest win is 1.1 min, not 1.2.
// Bir Tarsha I's fastest win over the 30 seeds falls under 68 s, so its `min_win_seconds` floor (floor(fastest / 4)) falls by 1 s, 17 -> 16
// (data/accounts/min_win_seconds.json).
// No win count moved, and stars (113) did not move. Was 11168.
// GH-1360 S5b (2026-12-15, VEHICLE_TO_INFANTRY_GAP 1 -> 2: a vehicle's dress stands two rows clear of the infantry behind it): -3, 11174 -> 11171, read off the printed per-mission credits of a full
// playtest on the branch against origin/dev, seed 424242. Thirteen missions move and net -3: beit_sahwan_3 +5 (280 -> 285), beit_sahwan_4 -56 (230 -> 174: it now wins in 5.4 min with ROE 94, not 2.4 min with ROE 100),
// bir_tarsha_2 -5 (169 -> 164), bir_tarsha_4 -10 (305 -> 295), deir_amun_2 +10 (237 -> 247), ein_qasab_2 +5 (250 -> 255), ein_qasab_3 +5 (150 -> 155), jurf_nadi_2 -5 (180 -> 175), jurf_nadi_4 -10 (205 -> 195),
// qarn_hadid_3 +8 (229 -> 237), wadi_halam_2 +10 (190 -> 200), wadi_halam_3 +20 (170 -> 190), wadi_halam_5 +20 (180 -> 200). Stars (113) did not move. Was 11174. `CAMPAIGN_CREDITS` (packages/economy, the server's
// day cap on campaign credits) moves with it, 11174 -> 11171: `tools/src/campaign_credits.test.ts` ties the two.
// Two `min_win_seconds` floors are lowered to a quarter of the fastest win, as the playtest prints them (jurf_nadi_3 55 -> 52, fastest 211 s; jurf_nadi_4 49 -> 48, fastest 195 s); no floor was raised.
// GH-2829 (2026-12-21, GH-7 S6: Beit Sahwan IV places three explosive devices on its east haul road): +56, 11171 -> 11227, read off the printed
// per-mission credits of a full playtest on the branch (seed 424242). One mission moves: beit_sahwan_4 +56 (174 -> 230): its plan
// now waits for the Eitan (or its gun being out) before the shaft head and goes round the belt, and it wins in 2.8 min with ROE
// 100, not 5.4 min with ROE 94 (230 is what it paid before GH-1360 S5b). Stars (113) did not move. Was 11171. `CAMPAIGN_CREDITS`
// moves with it, 11171 -> 11227. No `min_win_seconds` floor moved.
// GH-73 B3 (2026-12-21, the first barrier works' resist): +20 (jurf_nadi_4 195 -> 215), added on top, 11227 -> 11247; its own note follows.
// GH-73 B3 (2026-12-21, the first barrier works: `barrier.resist` on the sandbag wall, HESCO and T-wall, the GH-66 table): +20, 11171 -> 11191, read off the
// printed per-mission credits of a full playtest on the branch against a full playtest of its base (B2, fd2fffc55), seed 424242. One mission moves:
// jurf_nadi_4 +20 (195 -> 215; its two authored HESCO now stop small arms and the HMG). Qasr Liwan IV's plan is re-scripted for the yard-tunnel cells that cut
// the compound wall now the yard's sandbags stop rifles, and is back at 230. Stars did not move. Was 11171. `CAMPAIGN_CREDITS` (packages/economy) moves with it.
// Two `min_win_seconds` floors are lowered to a quarter of the fastest win, as the playtest prints them (bir_tarsha_3 31 -> 23, fastest 95 s; jurf_nadi_2 80 -> 77,
// fastest 310 s); no floor was raised.
// GH-2962 with GH-2990 (2026-12-23, a vehicle drives round a parked vehicle, drives through it if it must, and never stops inside one): +22, 11171 -> 11193, the printed
// per-mission credits of a full playtest on the joint branch (7e3197fa1, seed 424242) against its dev parent (80d45b60f). Four missions move, and the pin is these four DIFFERENCES,
// not the sum: beit_sahwan_breach +20 (180 -> 200), beit_sahwan_3_clearance -5 (285 -> 280), deir_amun_3_subterranean +5 (250 -> 255), qarn_hadid_3_clearance +2 (237 -> 239).
// Every other mission's credits line is the parent's. No win count moved and stars (113) did not move. Was 11171. `CAMPAIGN_CREDITS` moves with it, 11171 -> 11193.
// The branch's dev parent is older than GH-2829 (beit_sahwan_4 +56, 11227 on dev): on a refreshed branch the same four differences are expected on top of dev's sum (11249), and
// that is read from a full playtest of the refreshed head, not added up here.
// epoch-close (epoch 11): +22, 11247 -> 11269 (rehearsal-c: the extended sum (the fallback plus gh2962-gh2990-one at fdd6b2e19)). Moved: beit_sahwan_3_clearance: 285 -> 280; beit_sahwan_breach: 180 -> 200; deir_amun_3_subterranean: 250 -> 255; qarn_hadid_3_clearance: 237 -> 239. Was 11247. `CAMPAIGN_CREDITS` moves with it.
// GH-3158 (medics walk up, pull and then treat): -38, 11227 -> 11189, read off the printed per-mission credits of a full playtest (seed 424242): qasr_liwan_3 250 -> 240, mina_sahil_4 210 -> 200, qarn_hadid_3 237 -> 219. Every mission still wins on that seed; medics
// that now reach men change how the three fights end. Stars (113) did not move. Was 11227. `CAMPAIGN_CREDITS` moves with it. No floor moved.
// GH-3158 (the lead, 25 Dec: a medic under fire treats from where he is): +30, 11189 -> 11219 (beit_sahwan_breach 180 -> 200, qasr_liwan_3 240 -> 250).
// Against dev's 11227 the whole of GH-3158 is -8: breach +20, mina_sahil_4 -10, qarn_hadid_3 -18. Stars (113) did not move.
// GH-3113 (2026-12-24, the Aid Post's admit_radius 1 -> 1.5: a medic on foot hands his man over from any side): +60, 11227 -> 11287, read off the printed per-mission credits of a full playtest on the branch against the dev tip 90c57af4e
// (seed 424242; dev printed 11227 on the same run). Three missions move, one cause: Jurf Nadi II's medic now admits his carried man at the Aid Post, so one
// more man comes home (roster out 8 -> 9, credits 175 -> 185) and earns in III (180 -> 200, roster 13 -> 14) and IV (195 -> 225, roster 20 -> 22). Every other
// mission's line is dev's to the byte. Stars did not move. Was 11227. `CAMPAIGN_CREDITS` moves with it, 11227 -> 11287. One `min_win_seconds` floor is lowered
// to a quarter of the fastest win (jurf_nadi_4 48 -> 47, fastest 191 s). These are dev-tip numbers: a branch that lands beside another ladder move (save epoch 11)
// is re-measured on the merged tree, never summed by hand.
// GH-3271 (2026-12-28, concertina wire outside First Light's wall): +10, 11269 -> 11279, read off the printed per-mission credits of a full playtest on the branch against a full
// playtest of its base (dev 1676c8bc8, seed 424242). One mission moves: beit_sahwan_breach 190 -> 200, the loaned medic squad survives. Over the 30 swept seeds the plan's own losses do not move (3.23 a run
// with and without the wire). Stars (113) did not move. Was 11269. `CAMPAIGN_CREDITS` moves with it. No `min_win_seconds` floor moved.
// epoch-close (epoch 12): -128, 11279 -> 11151 (GH-3293: teams on foot have bodies). Moved: beit_sahwan_4_subterranean: 230 -> 220; beit_sahwan_breach: 200 -> 190; bir_tarsha_2_foothold: 164 -> 174; bir_tarsha_4_clearance: 295 -> 305; deir_amun_2_foothold: 247 -> 237; ein_qasab_3_buildup: 155 -> 145; jurf_nadi_2_foothold: 185 -> 165; jurf_nadi_3_clearance: 200 -> 199; mina_sahil_2_clearance: 210 -> 226; qarn_hadid_2_foothold: 220 -> 210; qarn_hadid_3_clearance: 219 -> 206; qasr_liwan_4_clearance: 230 -> 220; tel_marum_2_foothold: 218 -> 228; umm_zeitoun_1_recon: 248 -> 238; umm_zeitoun_2_buildup: 240 -> 230; umm_zeitoun_3_clearance: 290 -> 280; umm_zeitoun_4_clearance: 245 -> 225; wadi_halam_5_depot: 200 -> 170. Was 11279. `CAMPAIGN_CREDITS` moves with it.
// epoch-close (epoch 13): -20, 11151 -> 11131 (a unit built at a camp takes the exit if nobody stands there, else the nearest clear place beside it (GH-3294), where every build used to appear on the one exit tile. Missions with a camp play differently. No golden pin, snapshot row, tuning export or content file moved, so the fingerprint is unmoved; epoch 13 has not been released, so the epoch stays.). Moved: deir_amun_2_foothold: 237 -> 247; jurf_nadi_4_subterranean: 225 -> 195. Was 11151. `CAMPAIGN_CREDITS` moves with it.
// epoch-close (epoch 13): -16, 11131 -> 11115 (squads leaving a vehicle, an aircraft on the ground or a building each take the spot they used to take if nobody stands there, else the nearest clear place beside it (GH-3295), by the rule GH-3294 uses at a camp. Units coming up a tunnel still share one spot. No golden pin, snapshot row, tuning export or content file moved, so the fingerprint is unmoved; epoch 13 has not been released, so the epoch stays.). Moved: beit_sahwan_breach: 190 -> 200; bir_tarsha_3_clearance: 195 -> 185; mina_sahil_2_clearance: 226 -> 210. Was 11131. `CAMPAIGN_CREDITS` moves with it.
// epoch-close (epoch 13): +51, 11115 -> 11166 (guided missiles fly at 6 tiles a second (4 before), shoulder-fired rockets at 8 (6) and battery rockets at 7 (5), on both sides (GH-3507). A round in flight is saved with the ticks it has left and every mission with missiles plays differently. Bir Tarsha II may run 930 s (900 before). Three golden pins move for the speeds alone; epoch 13 has not been released, so the epoch stays.). Moved: beit_sahwan_breach: 200 -> 190; ein_qasab_3_buildup: 145 -> 160; jurf_nadi_3_clearance: 199 -> 205; umm_zeitoun_2_buildup: 230 -> 240; umm_zeitoun_4_clearance: 225 -> 255. Was 11115. `CAMPAIGN_CREDITS` moves with it.
const LADDER_CREDITS = 11166;

console.log(`credit ladder: ${ladderCredits} over ${missionOrder.length} missions`);
if (ladderCredits !== LADDER_CREDITS) {
  console.error(`credit ladder: FAILED — expected ${LADDER_CREDITS}, got ${ladderCredits}`);
  process.exitCode = 1;
}

// GH-1680 C2 (design section 2): every ladder mission's credits at or under its CEILING in data/accounts/credit_bounds.json
// (`pnpm credit:bounds`, `creditsFor` at the mission's maxima: every carrying secondary, the whole authored starting force home,
// Conduct 100). The server will clamp a victory's reported facts to those bounds, so a winning plan that pays more than its
// ceiling would be paid less online than offline: a weight, a carrying flag or a starting force changed without regenerating
// the bounds, or a bounds generator whose `force` has drifted from the runtime's `startingCount`. A ladder mission the table
// does not name is the same failure (it would pay nothing). Seed 424242, the ladder's own runs.
let underCeiling = 0;
for (const missionId of missionOrder) {
  const credits = missionCredits.get(missionId);
  if (credits === undefined) continue; // no recorded winning plan: already named by the star ladder's log line
  const bound = Object.hasOwn(creditBounds, missionId) ? creditBounds[missionId] : undefined;
  if (bound === undefined) {
    console.error(`credit ceiling: FAILED — ${missionId} pays ${credits} on the ladder and data/accounts/credit_bounds.json does not name it`);
    process.exitCode = 1;
  } else if (credits > bound.ceiling) {
    console.error(`credit ceiling: FAILED — ${missionId} pays ${credits} on the ladder, over its ceiling ${bound.ceiling} (regenerate with pnpm credit:bounds, or find the drift)`);
    process.exitCode = 1;
  } else underCeiling++;
}
console.log(`credit ceiling: ${underCeiling} of ${missionOrder.length} ladder missions at or under their ceiling`);

// GH-317: the Roar-coin earn table pays 5 coins a new star, and `roar_earn.test.ts` walks the
// ladder's stars to prove one campaign's coins buy the dearest unit in the Stores (gate G-E2).
// The sum of the winning plans' stars over `missionOrder`, pinned here and read as TEXT by that
// test (this harness is a CLI that cannot be imported). Re-pin in the same commit as the change
// that moved a star, and re-run `roar_earn.test.ts`.
let ladderStars = 0;
for (const missionId of missionOrder) ladderStars += missionStars.get(missionId) ?? 0;
// 2026-11-15, GH-1438 (Qasr Liwan): 68 -> 80, +12. Was 68. Qasr Liwan I and III reach three stars (their carrying secondaries), II, IV and V two.
// Bir Tarsha I, II, III and V (GH-1438) add 10 stars (3, 2, 2, 3): 80 -> 90. Was 80.
// Bir Tarsha IV (GH-1438, part 3) adds 2 stars: 90 -> 92. Was 90.
// Jurf Nadi I, II, III and IV (GH-1438) add 9 stars (3, 2, 2, 2) and Mina Sahil adds 10 (3, 2, 3, 2): 92 -> 111. Was 92. I and III of Mina Sahil reach three on their carrying secondaries; Jurf Nadi I reaches three on its crew.
// Khan Rafid IV adds 2 stars (no `carries`, so the mission caps at two): 111 -> 113, read off the printed star ladder of the merged tree. Was 111.
const LADDER_STARS = 113;
console.log(`star ladder: ${ladderStars} over ${missionOrder.length} missions`);
if (ladderStars !== LADDER_STARS) {
  console.error(`star ladder: FAILED — expected ${LADDER_STARS}, got ${ladderStars}`);
  process.exitCode = 1;
}

// --- GH-330: a new campaign pays again -----------------------------------------
//
// The ladder above sums each winning plan's VALUE; what the brigade is PAID is
// `payMission`'s improvement on a record, and since GH-330 that record is per
// campaign. This walks the recorded values through the app's own `payVictory`
// (`packages/app/src/campaign-pay.ts`) in `world.json` order, building the
// campaign ledger as it goes, so the open-mission guard (G-A) sees exactly what
// the board would offer. Every assertion is a RELATION to `LADDER_CREDITS`, not a
// second pinned number: a later plan that re-pins the ladder moves all of these
// with it and has nothing new to chase.
const campaignWorld = parseWorld(world);
// The order the campaign is PLAYED in (`play-order.ts`): world.json's listed order with every town gate
// respected. Ein Qasab is listed first in Naharin and opens after Wadi Halam III, so the listed order made every
// credit walk read "is not open in world order".
const playOrderResult = playOrderOf(campaignWorld, missionOrder);
if (playOrderResult.stuck.length > 0) {
  console.error(`credits: FAILED — no listed mission is open before ${playOrderResult.stuck.join(', ')}; the walk cannot stand`);
  process.exitCode = 1;
}
const playOrder = playOrderResult.order;
function walkCampaign(start: BrigadeAccount, credits: ReadonlyMap<string, number>): { account: BrigadeAccount; paid: number } {
  let account = start;
  let ledger: LedgerData = {};
  let paid = 0;
  for (const missionId of playOrder) {
    const value = credits.get(missionId) ?? 0;
    const r = payVictory(account, campaignWorld, missionId, ledger, value, 0);
    if (r.scope !== 'campaign') {
      console.error(`credits: FAILED — ${missionId} is not open in world order (scope ${r.scope}); the walk cannot stand`);
      process.exitCode = 1;
    }
    account = r.account;
    paid += r.paid;
    const done = (ledger['campaign.completed_missions'] as string[] | undefined) ?? [];
    ledger = { ...ledger, 'campaign.completed_missions': [...done, missionId] };
  }
  return { account, paid };
}
const campaign1 = walkCampaign(emptyAccount(), missionCredits);
const replay1 = walkCampaign(campaign1.account, missionCredits);
const campaign2 = walkCampaign(startCampaign(campaign1.account), missionCredits);
const campaign2Max = walkCampaign(startCampaign(campaign1.account), maxTierCredits);
console.log(
  `credits: campaign 1 pays ${campaign1.paid}, a replay inside it ${replay1.paid}, ` +
    `campaign 2 ${campaign2.paid} (base tier), ${campaign2Max.paid} at max tier (report only)`
);
for (const [label, got, want] of [
  ['campaign 1', campaign1.paid, LADDER_CREDITS],
  ['a replay inside campaign 1 (improvement only)', replay1.paid, 0],
  ['campaign 2 at base tier', campaign2.paid, LADDER_CREDITS],
] as const) {
  if (got !== want) {
    console.error(`credits: FAILED — ${label} expected ${want}, got ${got}`);
    process.exitCode = 1;
  }
}
// The openers loop (the lead accepted it on 5 Oct, D3): after "New campaign" a town
// opener pays once, then nothing until the next "New campaign".
{
  const opener = 'khan_rafid_1_recon';
  const value = missionCredits.get(opener) ?? 0;
  const fresh = startCampaign(campaign2.account);
  const first = payVictory(fresh, campaignWorld, opener, {}, value, 0);
  const again = payVictory(first.account, campaignWorld, opener, { 'campaign.completed_missions': [opener] }, value, 0);
  console.log(`credits: openers loop, ${opener} after New campaign pays ${first.paid}, then ${again.paid}`);
  if (value === 0 || first.paid !== value || again.paid !== 0) {
    console.error(`credits: FAILED — openers loop expected ${value} then 0, got ${first.paid} then ${again.paid}`);
    process.exitCode = 1;
  }
}

// What the coin design quotes: the shipped credit catalogue and the campaigns it
// takes. A report, not a gate -- it moves with every price and every ladder change.
{
  let catalogue = 0;
  const priced = (u: { unlock?: { price?: number }; upgrades?: Record<string, { tiers?: { price?: number }[] }> }): void => {
    catalogue += u.unlock?.price ?? 0;
    for (const track of Object.values(u.upgrades ?? {})) for (const tier of track.tiers ?? []) catalogue += tier.price ?? 0;
  };
  const kdf = Object.values(units).filter((u) => (u as { faction?: string }).faction === 'kdf');
  for (const u of kdf) priced(u as Parameters<typeof priced>[0]);
  const campaignsAt = (per: number): string => (per > 0 ? (catalogue / per).toFixed(2) : 'never');
  console.log(
    `credits: catalogue ${catalogue} credits (shipped KDF JSON), ` +
      `${campaignsAt(campaign2.paid)} campaigns at base tier, ${campaignsAt(campaign2Max.paid)} at max tier`
  );
  // Credits per plan-minute: the plan clock is a FLOOR on real play (perfect
  // information), so every rate here is an UPPER bound on a player. Not a gate:
  // a threshold on it would be a fitted number.
  const OVERHEAD_MIN = 1.5;
  let campaignMin = 0;
  for (const id of missionOrder) campaignMin += (missionMinutes.get(id) ?? 0) + OVERHEAD_MIN;
  const openers = campaignWorld.regions.filter((r) => r.unlock === undefined).flatMap((r) => r.towns.map((t) => t.missions[0] ?? ''));
  let openerCredits = 0;
  let openerMin = 0.5;
  for (const id of openers) {
    openerCredits += missionCredits.get(id) ?? 0;
    openerMin += (missionMinutes.get(id) ?? 0) + OVERHEAD_MIN;
  }
  console.log(
    `credits: per hour on the plan clock (+${OVERHEAD_MIN} min a run, an upper bound): ` +
      `campaign ${Math.round((LADDER_CREDITS / campaignMin) * 60)}, ` +
      `openers loop (${openers.join(', ')}) ${Math.round((openerCredits / openerMin) * 60)}`
  );
}

// --- WP-G-E2 Task 2: the roster ladder's maximum, pinned beside the credit
// ladder above -------------------------------------------------------------
//
// `rosterMax`/`rosterMaxMissionId` were computed beside `missionOrder`'s own
// region -> town walk, printing one `roster total:` line per chain (R-3,
// R-10). The pin and the cap cross-check live here, in the same idiom as
// `LADDER_CREDITS` immediately above: a `!==` check, a `console.error`, and
// `process.exitCode = 1`.
/** The largest `roster out` any winning plan produces, over every town chain.
 *  Measured 2026-09-20 at a567b892: 30, at `umm_zeitoun_4_clearance`. Per chain:
 *  Beit Sahwan 25 / Wadi Halam 14 / Khan Rafid 11 / Deir Amun 12 / Tel Marum 10 /
 *  Qarn Hadid 24 / Umm Zeitoun 30.
 *
 *  This is NOT a campaign-wide total and must not be read as one: the harness's
 *  chained ledgers do not thread one ledger through all 26 missions (see
 *  `missionStars`' own comment above), so no run here ever accumulates a whole
 *  campaign's roster. It is the largest SINGLE CHAIN, which is the most the
 *  instrument honestly knows. */
// GH-382: 30 -> 32, still at umm_zeitoun_4_clearance (its escort and parties survive the shelf in numbers).
// GH-382 (Tel Marum): 32 -> 33, same mission: the new Tel Marum III plan loses no unit, so one more reaches the end of the chain.
// 2026-10-05, infantry halt to fire: 33 -> 31, same mission. Foot units no longer fire on the move
// and kneel before the first shot, so two fewer of the chain's units reach the end of it.
// 2026-10-11, a player's attack-move stops where it is sent: 31 -> 32, same mission. One more of
// the chain's units holds where it was sent instead of walking on at a remembered contact.
// 2026-10-11, the winning plans hold on thirty seeds: 32 -> 30, same mission. Umm Zeitoun IV's
// escort leaves the yard for Adhal once the stockpile is down, and two of the chain's units do not
// come back from the crest.
// 2026-10-13, #584 (hits, bounces and splash suppress; harmless bounces; SUPP_STAT_DIVISOR 730) and
// Umm Zeitoun IV's re-plan: 30 -> 31, same mission. The model alone read 32 there; the re-planned
// script, whose parties wait behind the armour, brings 31 home.
// 2026-10-14, the garrison overhaul: 31 -> 33, same mission. Umm Zeitoun IV's plan now drives the
// escort into the yard once no AT gun is seen and shoots the warehouse down from 3-5 tiles (the
// sarim_rifles inside it kill sapper parties at the door), so the stockpile falls by 215 s and two
// more of the chain's units come home.
// 2026-10-15, a loaned survivor returns to the lender (G3 Q5, L-1; GH-183): 33 -> 29, same mission.
// Tel Marum III lends two Lavis, a Namer and a drone (4 bodies) whose survivors used to join the
// roster and ride its ledger into Umm Zeitoun's from_ledger pool. Per mission, `roster out` before ->
// after: Tel Marum III 11 -> 7 (-4); Umm Zeitoun I 14 -> 10, II 19 -> 15, III 25 -> 21, IV 33 -> 29
// (each 0 of its own, the 4 inherited). -4 + 0 + 0 + 0 + 0 = -4. Qarn Hadid, off the same ledger,
// reads 22 -> 18 by the same four. No outcome, star, credit or sweep line moved.
// 2026-10-22, GH-707 P3: infantry falls wounded, and a squad whose last man falls is dead as before
// (ruling 5), so fewer come home: 29 -> 27, same mission. Umm Zeitoun IV's plain line reads roster
// out 29 -> 27 (its re-tuned plan keeps the mortar out of the Adhal push and the hunt).
// 2026-10-23, the lead's wound rules: 27 -> 29, the pre-P3 figure, same mission. Umm Zeitoun IV's
// roster out 27 -> 29 again: with no Conduct on the wounded and no wounded contesting, the chain
// brings two more home.
// 2026-10-25, GH-274 item 5: 29 -> 31, same mission. Umm Zeitoun II's roster out reads 15 -> 16 -> 17: the
// swarm that replaces the loiter drone costs the plan no body (+1), and the Remetz its plan now builds
// survives into the roster (+1). Umm Zeitoun IV inherits both.
// 2026-10-25, GH-421 Stage 2 merged with GH-274 item 5: 31 -> 30, same mission, read off a fresh run.
// Umm Zeitoun II's roster out reads 16 under vehicle avoidance against main's 17, and Umm Zeitoun III
// (22) and IV (30) inherit the one body fewer. No outcome moved.
// 2026-10-30, GH-707 (the lead's ruling): 30 -> 31, same mission. Umm Zeitoun II brings home one more body with its
// medic team (roster out 16 -> 17), and he carries through III into IV (22 -> 23, 30 -> 31). The medic itself is on
// loan and goes back to the lender; it is not in the count.
// 2026-10-30, GH-707, the last seven: 31 -> 30, same mission. With the medic team in the force Umm Zeitoun IV's sniper team
// dies at the crest at 247 s (the re-rolled streams), one body fewer than the 31 the chain carried out before. Umm Zeitoun IV's
// credit is 259 as before, because its medic comes home and pays for the sniper. Seeds 100-129 still win 30 of 30 there.
// 2026-11-15, GH-1438 (Qasr Liwan, the maps re-laid distinct on the lead's ruling, GH-1452): 30 -> 31. Was 30. Qasr Liwan V's chain carries 31 out
// (it bought squads and lost none); the cap is 150, margin 4.8x. Main reads 26 (Umm Zeitoun IV, GH-1360 S3b); the maximum is now Qasr Liwan V's 31 either way.
const ROSTER_MAX = 31;
console.log(`roster maximum: ${rosterMax} at ${rosterMaxMissionId}`);
if (rosterMax !== ROSTER_MAX) {
  console.error(`roster maximum: FAILED — expected ${ROSTER_MAX}, got ${rosterMax} at ${rosterMaxMissionId}`);
  process.exitCode = 1;
}
// Two facts that make this measurement honest, recorded here rather than
// merely asserted: a defeat writes nothing to the real ledger -- `main.ts`
// gates the whole campaign write on `me.result === 'victory'` -- so a
// control's `roster out` can never be mistaken for a campaign's roster; and
// this harness reads `produced` straight out of `missionEnd`, before any
// app-side post-processing (`main.ts`'s `missionEnd` seam runs `assignNames`
// and, from Task 4 on, `splitRoster` on top of exactly this ledger), so
// nothing Tasks 3-8 add in `packages/app` can move the numbers pinned above.
console.log(`roster cap: ${ROSTER_CAP} (max ${rosterMax}, margin ${(ROSTER_CAP / rosterMax).toFixed(1)}x)`);
if (rosterMax >= ROSTER_CAP) {
  console.error(`roster cap: FAILED — the measured maximum ${rosterMax} has reached the cap ${ROSTER_CAP}`);
  process.exitCode = 1;
}

// --- GH-183 F3 Task 5: the population census ---------------------------------------------------------
//
// Report only, no gate: no campaign mission has a cap, and a pinned peak would be a fitted number. One
// line per mission, from its plain winning plan on 424242 (never a control, a probe, a replay or a swept
// seed), read off `MissionRuntime.population` once a tick: starting is what `start()` spawned, peak the
// highest tick, end the last. Side 0 includes the player's queued builds (D2); side 1 is the living
// sim-side-1 units; civilians count for neither. The doctrine caps (G-G) read these.
for (const id of missionOrder) {
  const c = missionPopulation.get(id);
  if (c === undefined) continue;
  console.log(populationLine(id, c));
  // Standing invariant (final review M1): a census whose peak sits below its own start or end was
  // not sampled. Prints nothing when sound, so every existing line is unchanged.
  for (const v of censusViolations(id, c)) {
    console.error(v);
    process.exitCode = 1;
  }
}

// The no-orders controls' other 29 seeds ran in worker processes while the ladder above ran
// here; collect them and print one line per control (`passive-sweep.ts`).
reportToParent(gateRecords);
await drainPassiveSweeps();
const planRunsBySeed = await drainPlanSweeps(SWEEP_SEEDS, gateRecords);

// --- F1 Task 9: the intel probe, as a gate ---------------------------------------------------------
//
// Task 2's census (`docs/campaign/economy/fire-support-numbers.md` §1) measured the earn rule with an
// offline probe. These two pins read the same facts off the real runtime on every run, in the
// `LADDER_CREDITS` idiom (`!==`, `console.error`, `process.exitCode = 1`), on the 424242 ledger seed
// as `LADDER_CREDITS` is; `tools/src/backtest/intel-gate.ts` holds the arithmetic.
//
// INTEL_PASSIVE_BEATS_WINNER: pairs (a plain winning plan and the no-orders control on its mission;
// 29 of them at seed 424242; `beit_sahwan_2_foothold` has had a control since GH-1378 Q12) where the control EARNED more than its
// winner, read at the earlier of the two runs' end ticks (F-Q12, ruled 14 Oct). It is 0 by rule: a
// player who gives no orders must not out-earn the one who wins. Before the trickle went (a scout that
// stood still paid 5 a minute) `khan_rafid_3_clearance`'s passive run read 189 against the winner's 20.
// The per-pair line also prints on how many of the 30 seeds the passive side was ahead: not gated,
// because `beit_sahwan_breach`'s passive run is ahead on 16 of 30 while 424242 passes (Task 2), and
// that seed-dependence is the lead's to see on every run.
const INTEL_PASSIVE_BEATS_WINNER = 0;
// INTEL_WINNERS_ONE_SWEEP: winning plans that earn at least one drone sweep (150) by doing. It counts
// ALL winning runs the harness makes on 424242 (the 26 plain plans plus the ten probes: gate-open x6,
// bought x3, price-only closed x1; the max-tier replays are not counted), because each is a complete
// playthrough of a mission with its own roster and ledger, and a player who takes the bought or the
// gate-open route earns on that route. Counting the 26 plain alone would leave ten real plays out of
// the number, and the probes add no short plan (35 of 36 against 25 of 26): the one short is
// `beit_sahwan_2_foothold` (9 identified, one objective, 120), which cannot reach 150 below 15 an
// identification. `intel_start` grants (Umm Zeitoun II, IV) are not earnings and are not counted.
// 2026-10-22, GH-707 P3: 35 -> 36. The one short plan, `beit_sahwan_2_foothold`, now earns 160 (was 112):
// every enemy man who falls wounded is a new entity, and identifying him pays like any other
// identification, so a fight that downs men pays more intel. All 36 winning runs earn a sweep.
// 2026-10-23, the lead's ruling: spotting a man down pays no intel (he is the same man already
// spotted). 36 -> 35, the pre-P3 figure: beit_sahwan_2_foothold earns 112 again.
// 2026-10-25, GH-274: the Tzav's `(bought)` probe on wadi_halam_5_depot is a winning plan too and
// earns its sweep (382 intel): 35 -> 36. Was 35. No outcome, star gate or credit moved.
// 2026-10-31, GH-912 (Ein Qasab): 36 -> 40. Was 36. Four more winning runs, and each earns a sweep: the three plain plans
// (Ein Qasab I 160, II 278, III 288 intel at seed 424242) and the Ein Qasab III run with no marks (312). The one short
// plan is still `beit_sahwan_2_foothold` (112), so "40 of 41". The report-only chain from `wadi_halam_5_depot` is taken
// out of `runLog` and is not counted.
// 2026-11-04, GH-277: 40 -> 41. Was 40. The Ein Qasab III run with a forward camp is a winning plan and earns its sweep (302 intel).
// 2026-11-05, GH-277: 41 -> 42. Was 41. The Umm Zeitoun IV run with a forward camp is a winning plan and earns its sweep (316 intel).
// 2026-11-09, GH-868: 42 -> 44. Was 42. The bought Peten (Wadi Halam III, 304 intel) and the bought Remetz (Wadi Halam V, 382 intel) meet technicals
// in winning runs too, and each earns its sweep. The one short plan is still `beit_sahwan_2_foothold`, so "44 of 45".
// 2026-11-15, GH-1438 (Qasr Liwan, The Long Ground town 1): 44 -> 49. Was 44. Five more winning runs, one per mission, and each earns a sweep (Qasr Liwan I
// 184, II 232, III 312, IV 248, V 256 intel on seed 424242). The one short plan is still `beit_sahwan_2_foothold`, so "49 of 50".
// Bir Tarsha's four winning plans each earn a sweep (GH-1438): 49 -> 53 of 54 winning plans. Was 49.
// Bir Tarsha IV's plan earns one too (240 intel on seed 424242): 53 -> 54 of 55. Was 53.
// 2026-11-18, GH-1395 slice 2: unchanged at 54, now "54 of 56". Whole Picture's challenge plan (`beit_sahwan_1_recon (challenge whole_picture)`)
// is a winning run that earns no sweep (128 intel on 424242): it wins in 95 s, at the sixth enemy identified, with no drone. It is the
// second short plan, beside `beit_sahwan_2_foothold` (112).
// Jurf Nadi's four winning plans (GH-1438): 54 -> 57, "57 of 60". Was 54. I (248 intel on seed 424242), III and IV (both over 150) earn a sweep;
// II is the third short plan (144), beside `beit_sahwan_2_foothold` and Whole Picture's challenge plan.
// Mina Sahil's plans (GH-1438): I, III and IV each earn a sweep (352, 320 and 240 on seed 424242), II does not (144, six short, like Beit Sahwan II's 112). Together 54 -> 60 of 64.
// Khan Rafid IV's plan earns one too (184 intel on seed 424242): 61 of 65, read off the printed intel gate of a full playtest on the merged tree. Was 60.
// GH-1807: 61 -> 62 of 66 (was 61 of 65). The one added winning plan is the heli_peten SAMPLE run (`wadi_halam_3_counterraid (bought heli_peten vs technicals, sample run)`, 288 intel on seed 424242),
// a second run of a plan that is already here and already earns a sweep, added when the Peten pin was split in two (see `technicalProbe`). The short list is unchanged, the same four plans: Whole Picture's challenge
// plan 128, `beit_sahwan_2_foothold` 112, `jurf_nadi_2_foothold` 144, `mina_sahil_2_clearance` 144. Compared plan by plan against the dev run on the same seed (2a70ba516, 61 of 65): no existing plan crossed 150 either way
// (the group-origin change moved some totals, e.g. `bir_tarsha_3_clearance` 224 -> 216, `beit_sahwan_4_subterranean (max tier)` 296 -> 280, all on the same side of the price).
// GH-73 (B3, B4) and GH-2829 (GH-7 S6): 62 -> 73 of 79: the 10 plans GH-73 adds (the barrier-line and wire/Jersey-line runs) and the one GH-2829 adds
// (`beit_sahwan_4_subterranean (no belt marks)`). REHEARSAL: a sum of the two branches' own counts; the full playtest proves it.
// GH-73 (B3): 62 -> 68 of 74 (was 62 of 66). The eight added winning plans are the barrier-line runs, each a second run of a plan
// already here: six earn a sweep as their shipped plan does, and the two short ones are the two already short, `beit_sahwan_2_foothold
// (barrier line)` 112 and `jurf_nadi_2_foothold (barrier line)` 144, the same totals as their shipped plans on seed 424242.
// GH-73 (B4): 68 -> 72 of 78 (was 68 of 74). The four added winning plans are the wire and Jersey line runs (`LATER_LINE_SPECS`),
// each a second run of a plan already here that earns a sweep (Deir Amun II 206, Khan Rafid II 214, Tel Marum II 214, Qarn Hadid
// II 238 on seed 424242, the same totals as their shipped plans); the short list is unchanged.
const INTEL_WINNERS_ONE_SWEEP = 73;
{
  // Guards the SPEND plan on every seed: 424242 in the parent is also checked by the FAILED line in its own
  // `at()` call above; the other 29 seeds run quiet in workers and are re-verified ONLY here, for the spend
  // (`seedsNotSpent`). The `intelEarned` cross-check in `playtest-run.ts` is not repeated per swept seed.
  // The spending plan spent its price on EVERY seed (a refused call spends nothing, and a swept seed's
  // own console is not read, so this is where a refusal on seed 7 is seen).
  const missed = seedsNotSpent(planRunsBySeed, SWEEP_SEEDS, SPEND.id, SPEND.price);
  console.log(`intel: ${SPEND.id} spent ${SPEND.price} on ${SWEEP_SEEDS.length - missed.length}/${SWEEP_SEEDS.length} seeds (${SPEND.kind})`);
  if (missed.length > 0) {
    console.error(`intel: FAILED — ${SPEND.id} did not spend ${SPEND.price} on seeds ${missed.join(', ')}`);
    process.exitCode = 1;
  }
}
{
  const seeds = SWEEP_SEEDS;
  const r = reportIntel(controlIntel(), planRunsBySeed, seeds);
  if (r.beats !== INTEL_PASSIVE_BEATS_WINNER) {
    console.error(`intel: FAILED — passive beats the winner on ${r.beats} pairs, expected ${INTEL_PASSIVE_BEATS_WINNER}`);
    process.exitCode = 1;
  }
  if (r.sweepers !== INTEL_WINNERS_ONE_SWEEP) {
    console.error(`intel: FAILED — ${r.sweepers} of ${r.winners} winning plans earn a sweep, expected ${INTEL_WINNERS_ONE_SWEEP}`);
    process.exitCode = 1;
  }
}

// --- F2 Task 9: the banking report, as a gate ------------------------------------------------------
//
// For every economy mission (a `resources` block), what the winning plan and the no-orders control did
// with their logistics: earned (base and zones), spent, and what was left in the purse (`banking.ts`).
// Read off the real runtime at each run's last tick, on the 424242 ledger seed as `LADDER_CREDITS` is
// (the control's first seed runs inline, in this process; its swept seeds do not print). The lines are
// appended after everything else, so no earlier line moves. Two pins, in the `LADDER_CREDITS` idiom
// (`!==`, `console.error`, `process.exitCode = 1`):
//
// BANKING_OVER_30_MAX: the MOST winning plans that may end holding MORE than 30% of everything they had to
// spend (`logistics_start` + earned). It is 15 as measured (15 of 20 on 424242; it was 16 of 18 at 751b6742, before
// GH-382 and GH-402). GH-1385: this was an equality, which went red on an improvement as readily as on a regression;
// it is an upper bound now (`bankingBoundFailure`), so a plan that stops banking passes and one that starts fails. A plan that banks most of its purse has nothing to buy, which is
// the problem F4 gives a reason to solve; F2 measures it and does not touch it, so no plan gains an
// order here. The four D7 missions have authored their income zones since the lead approved them on
// 15 Oct (ruling C-R1).
// 2026-11-22, GH-1438: 15 -> 16. Was 15. Jurf Nadi III's plan (5 camp buys, 445 spent of 734) ends holding 289, 39%: a 3.7-minute win has no more to buy, the serial line
// is busy until the end, and a bought unit behind the belts arrives after the win. It is the sixteenth plan over 30% of 28 (Jurf Nadi II 6% and IV 17% are under).
const BANKING_OVER_30_MAX = 16;
// ZONE_PASSIVE_INCOME: income from ZONES earned by the no-orders controls of EVERY mission that authors income zones
// (GH-1386: it was a hard-coded list of the four D7 missions, so a zone authored on a starting ground anywhere else paid a force that never
// moves and passed; it is derived from the mission data now), side 0, whole logistics. It is 0 by rule: a force that never moves holds only the ground it was placed on,
// and no starting force may pay for standing still. The four D7 missions author their zones (lead-
// approved 15 Oct, ruling C-R1), and it is 0 because no authored zone covers a starting placement (a
// `staging` zone that paid would make this positive, and none is authored). A 0 is only evidence if the four controls were RUN: a control
// renamed or dropped contributes nothing and would read 0 silently, so the gate also requires all four
// found, prints "zone-mission controls found N/N", and fails naming any that is missing (F2 Task 11).
const ZONE_PASSIVE_INCOME = 0;
// ZONE_MISSIONS: how many shipped missions author income zones (GH-1386, "held-ground income on at least 15 of 30"). Pinned as a floor that
// only rises, one batch at a time, so a zone deleted from a mission's data goes red here and in `income-shipped.test.ts`. A probe run
// (`PT_INCOME`) authors zones in memory, so the pin reads the data and not the probed object.
// Was 5 (deir_amun_2, ein_qasab_3, umm_zeitoun_2, umm_zeitoun_4, wadi_halam_2); 8 at batch 1 (+ khan_rafid_2, qarn_hadid_2, tel_marum_2);
// 12 at batch 2 (+ beit_sahwan_3, tel_marum_3, umm_zeitoun_3, wadi_halam_5); 15 at batch 3 (+ beit_sahwan_2, wadi_halam_3, deir_amun_3). Was 12.
// 24 at Jurf Nadi II, III and IV and Mina Sahil I, II and III (GH-1438; 18 with Qasr Liwan II and III and Bir Tarsha II, which left this pin at 15). Was 15. A floor, so it rises and does not fail on the three.
const ZONE_MISSIONS = 24;
{
  const zoneMissions = Object.values(missions as unknown as Record<string, { id: string; resources?: { income_zones?: unknown[] } }>)
    .filter((m) => (m.resources?.income_zones?.length ?? 0) > 0)
    .map((m) => m.id)
    .sort();
  const D7 = zoneMissions;
  console.log(`income census: zones on ${zoneMissions.length} of ${Object.keys(missions).length} missions`);
  if (process.env.PT_INCOME === undefined && zoneMissions.length < ZONE_MISSIONS) {
    console.error(`income census: FAILED — zones on ${zoneMissions.length} missions, expected at least ${ZONE_MISSIONS} (${zoneMissions.join(', ')})`);
    process.exitCode = 1;
  }
  let over30 = 0;
  let winners = 0;
  for (const r of runLog) {
    if (r.banking === undefined || r.expect !== 'victory' || r.label !== r.id) continue;
    winners++;
    console.log(bankingLine(r.id, 'plan', r.banking));
    if (bankedOver(r.banking, 30)) over30++;
  }
  let zonePassive = 0;
  let controls = 0;
  const d7Found = new Set<string>();
  for (const c of controlIntel()) {
    const r = runLog.find((x) => x.id === c.id && x.label === c.label);
    if (r?.banking === undefined) continue;
    controls++;
    console.log(bankingLine(c.id, 'passive control', r.banking));
    if (D7.includes(c.id)) {
      zonePassive += r.banking.zoneEarned;
      d7Found.add(c.id);
    }
  }
  console.log(
    `banking: ${over30} of ${winners} winning plans bank over 30% (${controls} passive controls reported); ` +
      `zone income earned by the ${D7.length} zone missions' passive controls ${zonePassive}`
  );
  const bankingFailure = bankingBoundFailure(over30, winners, BANKING_OVER_30_MAX);
  if (bankingFailure !== null) {
    console.error(`banking: FAILED — ${bankingFailure}`);
    process.exitCode = 1;
  }
  console.log(`banking: zone-mission controls found ${d7Found.size}/${D7.length}`);
  const d7Missing = D7.filter((id) => !d7Found.has(id));
  if (d7Missing.length > 0) {
    console.error(`banking: FAILED — no passive control ran for ${d7Missing.join(', ')}: ZONE_PASSIVE_INCOME read nothing there`);
    process.exitCode = 1;
  }
  if (zonePassive !== ZONE_PASSIVE_INCOME) {
    console.error(`banking: FAILED — the zone missions' passive controls earned ${zonePassive} from zones, expected ${ZONE_PASSIVE_INCOME}`);
    process.exitCode = 1;
  }
}

const BUILDING_PLANS = ['beit_sahwan_2_foothold', 'deir_amun_2_foothold', 'wadi_halam_2_laager', 'wadi_halam_4_village', 'umm_zeitoun_3_clearance'];
// --- F4 Task 10: the largest queue each building plan reached (R-F4-4), report only ------------------
//
// Side 0's production lines, in-progress item plus waiting items summed over lines, sampled every tick
// (`playtest-run.ts`) and maximised over all 30 plan-sweep seeds: the 424242 run alone would miss a plan
// (umm_zeitoun_3_clearance) that wins before its first build on that seed. Expected <= 2: the plans
// pace their buys by the clock, and `MAX_LINE_QUEUE` (16) is headroom, not a fitted number. Appended
// last so no earlier line moves; gates nothing. A plan that never queued on any seed prints 0.
{
  const largest = new Map<string, number>();
  for (const runs of planRunsBySeed.values()) {
    for (const r of runs) {
      if (r.expect !== 'victory' || r.label !== r.id || r.banking === undefined) continue;
      largest.set(r.id, Math.max(largest.get(r.id) ?? 0, r.maxQueue));
    }
  }
  for (const [id, q] of largest) {
    if (q > 0 || BUILDING_PLANS.includes(id)) console.log(`largest queue ${id}: ${q} (max over ${SWEEP_SEEDS.length} seeds, report only)`);
  }
}

// --- GH-277 gates 10 and 11 of the producing-buildings design: the forward camp is interesting, not dominant -------------
//
// Gate 10 is ONE-SIDED: it catches a camp that is a trap (a median that rises past +15%, as Umm Zeitoun II's did) and not a dominant one
// (cost 0 left Ein Qasab III at +0.3%; the design's build_time_mult 0.5 is refused by the parser, which takes 1.0..2.0).
// Gate 10. In each of the two Build-up missions the plan with the camp wins on all 30 seeds (the plan sweep above holds
// that: its label is a victory label), the passive control still loses (the no-orders control above), and its MEDIAN win
// falls within +-15% of the same plan without the camp, seed for seed. A median that fell further would say the camp is
// dominant (cost 0 or a build time of half would show here); one that rose further, that it is a trap.
// Gate 11. Ordered at 0:00, the camp has stood by 2:00 on every seed.
// The bands are the design's and are fixed here, not tuned against a reading.
// Umm Zeitoun II is NOT here: measured with the camp its median win moved +28.1% (5.38 min against 4.20), outside the band,
// so it ships without the camp (docs/campaign/field_works/probes.md).
const FORWARD_CAMP_MISSIONS = ['ein_qasab_3_buildup', 'umm_zeitoun_4_clearance'] as const;
const FORWARD_CAMP_MEDIAN_BAND = 0.15;
const FORWARD_CAMP_BY_S = 120;
// Gate 11 also asks the camp's line to produce wherever the spec buys on it (`spec.buys`, derived from FORWARD_CAMP_SPECS);
// Ein Qasab III buys at the rear door, so its line is not asked to.
{
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length === 0 ? NaN : s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  for (const id of FORWARD_CAMP_MISSIONS) {
    const base: number[] = [];
    const built: number[] = [];
    const stood: number[] = [];
    const fromCamp: number[] = [];
    let seedsSeen = 0;
    for (const runs of planRunsBySeed.values()) {
      const b = runs.find((r) => r.label === id && r.expect === 'victory');
      const f = runs.find((r) => r.label === `${id} (forward camp)`);
      if (b === undefined || f === undefined) continue;
      seedsSeen++;
      if (b.result === 'victory') base.push(b.minutes);
      if (f.result === 'victory') built.push(f.minutes);
      stood.push(f.notes?.forwardCampDoneS ?? -1);
      fromCamp.push(f.notes?.forwardCampFromCamp ?? -1);
    }
    const slowest = Math.max(...stood);
    const delta = (median(built) - median(base)) / median(base);
    console.log(
      `forward camp ${id}: ${built.length}/${seedsSeen} wins with the camp against ${base.length}/${seedsSeen} without, median ${median(built).toFixed(2)} min ` +
        `against ${median(base).toFixed(2)} (${(delta * 100).toFixed(1)}%), camp stood by ${slowest.toFixed(0)} s at the latest, ordered at 0:00`
    );
    if (seedsSeen !== SWEEP_SEEDS.length || built.length !== seedsSeen || base.length !== seedsSeen) {
      console.error(`forward camp ${id}: FAILED — ${seedsSeen} of ${SWEEP_SEEDS.length} seeds ran both plans, ${built.length} won with the camp, ${base.length} without`);
      process.exitCode = 1;
    }
    if (!(Math.abs(delta) <= FORWARD_CAMP_MEDIAN_BAND)) {
      console.error(`forward camp ${id}: FAILED — the median win moved ${(delta * 100).toFixed(1)}%, outside +-${FORWARD_CAMP_MEDIAN_BAND * 100}% (gate 10)`);
      process.exitCode = 1;
    }
    console.log(`forward camp ${id}: bodies out of the camp's line per seed: ${fromCamp.join(', ')}`);
    if ((FORWARD_CAMP_SPECS[id]?.buys?.length ?? 0) > 0 && fromCamp.some((n) => !(n > 0))) {
      console.error(`forward camp ${id}: FAILED — the camp's line produced nothing on a seed (${fromCamp.join(', ')}), gate 11 needs bodies out of its door on every seed`);
      process.exitCode = 1;
    }
    if (stood.some((s) => s < 0) || !(slowest < FORWARD_CAMP_BY_S)) {
      console.error(`forward camp ${id}: FAILED — ordered at 0:00 the camp stood by ${slowest} s (a -1 is a seed where it never stood), gate 11 is ${FORWARD_CAMP_BY_S} s`);
      process.exitCode = 1;
    }
  }
}

// --- GH-73 (B3): a barrier line is a choice, not a trap and not a walkover ------------------------------------------------------
//
// In each of the eight missions that offer barrier works the plan with a sandbag line first (`BARRIER_LINE_SPECS`) is judged by
// `barrierLineVerdict` (plans/barrier_line.ts, which says what it requires and is tested on literals). The passive player with a
// twelve-tile line loses (the "(line only)" controls, held by the passive sweep).
{
  for (const id of Object.keys(BARRIER_LINE_SPECS)) {
    const seeds: BarrierLineSeed[] = [];
    for (const [seed, runs] of planRunsBySeed) {
      const b = runs.find((r) => r.label === id && r.expect === 'victory');
      const f = runs.find((r) => r.label === `${id} (barrier line)`);
      if (b === undefined || f === undefined) continue;
      seeds.push({ seed, baseWon: b.result === 'victory', baseMinutes: b.minutes, lineWon: f.result === 'victory', lineMinutes: f.minutes, doneS: f.notes?.barrierLineDoneS ?? -1 });
    }
    const v = barrierLineVerdict(seeds, SWEEP_SEEDS.length, BARRIER_LINE_LOSS_EXEMPT[id] ?? []);
    console.log(`barrier line ${id}: ${v.summary}`);
    for (const why of v.failures) {
      console.error(`barrier line ${id}: FAILED — ${why}`);
      process.exitCode = 1;
    }
  }
  // GH-73 (B4): the wire and Jersey lines, under the same verdict, no seed exempt.
  for (const { mission, spec } of LATER_LINE_SPECS) {
    const label = laterLineLabel(mission, spec);
    const seeds: BarrierLineSeed[] = [];
    for (const [seed, runs] of planRunsBySeed) {
      const b = runs.find((r) => r.label === mission && r.expect === 'victory');
      const f = runs.find((r) => r.label === label);
      if (b === undefined || f === undefined) continue;
      seeds.push({ seed, baseWon: b.result === 'victory', baseMinutes: b.minutes, lineWon: f.result === 'victory', lineMinutes: f.minutes, doneS: f.notes?.barrierLineDoneS ?? -1 });
    }
    const v = barrierLineVerdict(seeds, SWEEP_SEEDS.length);
    console.log(`barrier line ${label}: ${v.summary}`);
    for (const why of v.failures) {
      console.error(`barrier line ${label}: FAILED — ${why}`);
      process.exitCode = 1;
    }
  }
}
