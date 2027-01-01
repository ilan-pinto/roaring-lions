import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { hashWord } from './hash';
import { MissionRuntime } from './mission';
import { enqueue } from './production';
import { VW_TICKS, versusWorksAdvance, versusWorksDrive, versusWorksWorld } from './runtime-versus-works-world.test-helper';
import {
  ECO_CAMP,
  ECO_CAMP_S1,
  ECO_SQUAD,
  ECONOMY_POP_CAP,
  ECONOMY_SEED,
  ECONOMY_RALLY_TILE_X,
  ECONOMY_TICKS,
  FM_SEED,
  HILL_CORE,
  ORDERS_SEED,
  RELIEF_ECO_B_ORDER_TICK,
  RELIEF_ECO_POP_CAP,
  RELIEF_ECO_REFUSED_BUILD_TICK,
  RELIEF_ECO_SEED,
  RELIEF_ECO_TICKS,
  RELIEF_SEED,
  RELIEF_TICKS,
  RELIEF_W,
  RIFLES,
  RUN_SEED,
  SETUP_SEED,
  SETUP_TICKS,
  WW_SEED,
  WW_SQUAD,
  economyAdvance,
  economyDrive,
  setupDrive,
  setupSetup,
  formationDrive,
  formationSetup,
  economySetup,
  noteHeldGround,
  ordersDrive,
  ordersSetup,
  reliefDrive,
  reliefEconomySetup,
  reliefSetup,
  runDrive,
  runSetup,
  woundedSetup,
  type EconomyRun,
  type HeldGroundSeen,
} from './golden-worlds.test-helper';
import { BRACE_DROPPING, BRACE_KNEELING, BRACE_RISING, Sim, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import { FWD_TICKS, forwardDrive, forwardWorld } from './runtime-forward-world.test-helper';
import { GATE_WORLD_TICKS, gateWorld, runGateWorld } from './gate-world.test-helper';
import { CIV_FIRE_FLAG_TICK, CIV_FIRE_WORLD_TICKS, civFireWorld } from './civ-fire-world.test-helper';
import { AIR_ONLY_GRACE, AIR_ONLY_REFALL_TICK, AIR_ONLY_WORLD_TICKS, airOnlyWorld } from './air-only-world.test-helper';
import { FIELD_BUDGET_BACK_TICK, FIELD_BUDGET_ORDER_TICK, FIELD_BUDGET_WORLD_TICKS, fieldBudgetWorld, runLoneOrderWorld } from './field-budget-world.test-helper';
import { idleWallWorldRun } from './idle-wall-world.test-helper';
import { TURRET_WORLD_FIRE_TOL_DEG, turretWorldRun } from './turret-world.test-helper';
import { DEVICE_WORLD_TICKS, deviceWorld, runDeviceWorld } from './device-world.test-helper';
import { SORTIE_WORLD_TICKS, runSortieWorld, sortieWorld } from './sortie-world.test-helper';
import { MAGAZINE_WORLD_TICKS, magazineWorld, runMagazineWorld } from './magazine-world.test-helper';
import { RESTOCK_WORLD_TICKS, restockWorld, runRestockWorld } from './restock-world.test-helper';
import { WING_WORLD_TICKS, runWingWorld, wingWorld } from './wing-world.test-helper';
import { BREACH_WORLD_TICKS, breachWorld } from './breach-world.test-helper';
import { officerWorldRun } from './officer-world.test-helper';
import { MAYA, OR_SQUAD_ID, officerRuntimeWorld } from './officer-runtime-world.test-helper';
import { SPLASH_WOUNDED_SEED, splashWoundedWorld } from './splash-wounded-world.test-helper';
import { REPAIR_HALT_A_AT, REPAIR_HULL_MOVE_AT, repairWorld, repairWorldRun } from './repair-world.test-helper';

// The canary for invariants 2 and 3 (CLAUDE.md): replay 1000 ticks from a
// fixed seed and assert the state hash is stable. Must pass before any
// commit touching @lions/sim. A failure here is never cosmetic.

/** A full little battle: walls, mixed forces, mid-run orders both sides. */
function run(
  seed: number,
  ticks: number,
  extraIdleUnit = false,
  onEvent?: (e: SimEvent) => void,
  onTick?: (sim: Sim, events: SimEvent[]) => void,
  humanHeld?: readonly [boolean, boolean]
): Sim {
  const { sim, ids } = runSetup(seed, extraIdleUnit, humanHeld);
  for (let t = 0; t < ticks; t++) {
    runDrive(sim, t, ids);
    const events = sim.tick();
    if (onEvent) for (const e of events) onEvent(e);
    if (onTick) onTick(sim, events);
  }
  return sim;
}

describe('determinism (1000-tick replay)', () => {
  it('two independent replays from the same seed produce an identical state hash', () => {
    const a = run(RUN_SEED, 1000);
    const b = run(RUN_SEED, 1000);
    expect(a.hash()).toBe(b.hash());
    // Golden pin. This value must be identical on every machine and engine —
    // that is the whole claim of invariants 2 and 3. It changes ONLY when the
    // model deliberately changes (sim code or tuning constants); update it by
    // reading the new value from this failure, in the same commit, on purpose.
    // Updated for carriers: passenger, boarding and seat columns are state.
    // Updated for the `demolish` order: the designated structure is per-entity
    // state and joins the hash. No unit's *behaviour* moved here — every entry
    // is -1 across this replay, which has no demolisher — but the column is
    // hashed, so the pin does.
    //
    // Updated again to put buildings in the replay at all. That earlier note is
    // the admission: the pin covered the demolish *column* while the replay had
    // nothing to demolish, so `addStructure`, `destroyStructure`,
    // `recomputeFields`, `stepGarrison`, `stepDemolition`,
    // `selectStructureTarget` and the blocked-goal snap in `applyCommands` were
    // all outside it. Two separate structure-path changes were made without this
    // number moving, and neither was wrong — but neither was measured here
    // either. The shed, its garrison and its demolition close that.
    //
    // Updated to put a tunnel in the replay, the same move a subsystem later.
    // Sixteen tasks of tunnel work each proved this number UNCHANGED — correct,
    // because the replay had no tunnels, and also the admission: the entire
    // subsystem (stepDigging, trail stamping and detection, stepSurfacing,
    // stepTunnelCharge, collapseTunnel) sat outside the canary. The south-west
    // corner now digs a route to an open vent, cycles a fighter up and down
    // through its volleys, and brings the route down on the occupant still
    // below; hash() gained the tunnel columns in the same change. The hash
    // covers the tunnel subsystem for the first time, so it moves.
    //
    // Updated once more, two reasons in one deliberate move. First, hash()
    // now folds EVERY mutable tunnel column — homeTunnel, surfaceTicks,
    // volleyLeft, chargeOrder, chargeTicks, tnContact, tnContactState joined
    // the original five — because the contact pair gates chargeTunnel and
    // freezes once identified, so a sub-threshold divergence could sit
    // dormant past the pin. Second, stepTunnelCharge's in-range stop moved
    // above its displaced gate (stepDemolition's ordering, and its wall-grind
    // reasoning), which starts this replay's charge 23 ticks sooner: the
    // collapse lands at tick 660 instead of 683. Behaviour and coverage both
    // changed on purpose; the pin moves with them.
    //
    // Updated for live-gated tunnel visibility (playtest reversal of the
    // identified-persistence rule): an identified route now stays identified
    // only while something is currently sensing it — a `mark_tunnel` sight
    // line, or spoil in view — and decays down the ladder once nothing is.
    // The old replay never ran the changed write (its one route was watched
    // continuously until its collapse), so the front grew: the charge team
    // carries mark_tunnel (production parity) and holds its own route to
    // collapse, and a walk-by scout marks a new pre_dug south-east route and
    // abandons it, leaving that contact to decay through `lost` inside the
    // pin. tnContact now moves every unwatched tick where the latch froze
    // it; the pin moves with the rule.
    // Moved for the elevation milestone (E1): Sim.elevation joined the hash.
    // Every shipped map is flat, so no OUTCOME changed -- the hash covers one
    // more array whose every value is zero. `pnpm balance` and `pnpm playtest`
    // are NOT the evidence for that: `pnpm balance` builds its scenarios
    // directly and never calls parseMap or applyTerrain, and while `pnpm
    // playtest` does call applyTerrain, every shipped map is flat, so
    // `elevation[t] !== 0` is false everywhere and setElevation is never
    // invoked either way -- neither run can falsify an elevation leak. The
    // actual evidence is a static check -- `elevation` appears in sim.ts
    // exactly four times (the field, its two constructor/hash sites, and
    // setElevation) and nothing reads it for behaviour -- plus, now, the
    // differential test in `elevation.test.ts`, which runs one short replay
    // flat and once with every tile raised and asserts every observable but
    // the hash (positions, HP, alive counts, the event stream) is identical.
    //
    // Moved for body-aimed hulls: a unit whose facing cannot change an outcome
    // now turns onto what it is shooting at while MOVING, instead of keeping
    // its facing on the line of march (`UnitType.bodyAimed`, `Sim.aimHullAt`).
    // Infantry were firing sideways and backwards on the move, because they
    // have no turret and the hull was the only thing pointing anywhere.
    // Vehicles are untouched — an asymmetric front plate is exactly what the
    // licence tests for, so the hull still drives where it points and the gun
    // traverses.
    //
    // No OUTCOME changed, and that is measured rather than argued. Running this
    // replay before and after and diffing EVERY observable — all 21 state
    // columns, all 11 structure columns, and all 2036 events serialised in
    // order — leaves exactly one difference: `facing`, on 3 of the 26 entities
    // (6: 0 -> 13, 12: 32768 -> 32800, 14: 40960 -> 34515), all three of them
    // riflemen. posX, posY, hp, suppression, alive, curTarget, the structures
    // and the whole event stream are byte-identical, and the event stream
    // carries `arc`, `effectiveArmor`, `pPen` and the penetration `roll` on
    // every impact, so an identical stream IS the statement that no armour arc
    // moved. `pnpm balance` agrees: all five §5.7 targets land on the same
    // numbers, urban 1:1=0% 2:1=15% 3:1=95% 4:1=100% included (that curve is
    // from before group formations, 2026-09-15; the same backtest now reads
    // 0 / ~65 / 100 / 100, and the old 2:1 was a stacking artifact — see the
    // comment above `urbanRatio` in tools/src/backtest/targets.ts).
    //
    // The reason it is outcome-neutral is structural, not lucky. `resolveHit`
    // returns for soft targets BEFORE it ever reads facing to pick the
    // arc, and `bodyAimed` requires `isSoft` — so a unit that gained the
    // licence is a unit whose facing is never read. Isotropy alone would not
    // have been enough: the obliquity bonus scales armour inside the front arc,
    // so an isotropic-but-armoured hull would still trade damage for its angle.
    // The hash covers a facing column that now records where infantry are
    // actually looking; it moves, and nothing else does.
    //
    // NOT moved, deliberately, by the bound that followed: a hull that is
    // actually walking may now point at most AIM_OFF_HEADING_MAX (45°) off its
    // direction of travel, because there is one movement clip and it is a
    // forward walk — turning the whole way onto a target abeam made infantry
    // moonwalk. The bound is live in this replay (it engages on four ticks, and
    // entity 18's facing differs from the unbounded build on ticks 30-37), and
    // it leaves NO trace at tick 1000: the same full observable diff as above —
    // 21 state columns, 11 structure columns, all 2036 events — is byte-
    // identical, hash included, because facing re-converges once the hull stops
    // or its heading catches up, and nothing reads a soft unit's facing on the
    // way. So this number is unchanged on purpose. It is also the admission
    // that this replay does not pin the bound: `facing.test.ts` does.
    //
    // 2026-09-15: group formations (formation.ts). A multi-unit move now
    // gives every unit its own slot tile — the vehicles on the clicked row,
    // infantry behind — instead of one shared point, so goalX/goalY, posX/
    // posY and everything downstream of where units stand moved. The
    // determinism PROPERTY is untouched: two runs from the same seed still
    // agree (the test above this one), and the slot function draws no
    // random number. Re-pinned in the commit that wired formation.ts into
    // the move branch, and the relief replay below moved for the same reason.
    // Was 3160666129.
    //
    // 2026-10-05: infantry halt and kneel to fire (spec
    // 2026-10-05-infantry-halt-to-fire). Two reasons, one deliberate move.
    // First, hash() gained the three brace columns (brace, braceTicks,
    // braceClock). Measured on their own they moved this number with NO
    // behaviour behind it: this replay's riflemen had no `role`, derived as
    // wheeled, and not one of them ever left BRACE_NONE -- with the three
    // lines removed from hash() the old 2109596329 came back exactly. That is
    // the same admission the demolish column made above. So, second, d_rifles
    // now carries `role: 'infantry'`: they halt to fire, and the replay walks
    // them through the drop, the knee, the bound and the rise (asserted by
    // "the replay actually exercises halt to fire" below). Was 2109596329.
    //
    // Moved again in the same PR, on the lead's ruling of 6 Oct (fix the
    // sight-upgrade quirk): the kneel is 0.2 s (KNEEL_DROP_TICKS and
    // KNEEL_RISE_TICKS 4), an attack-mover bounds through the band only
    // against a target in the open and closes on one in cover, and an
    // arrived attack-mover closes on a target out in the band. This replay's
    // riflemen kneel to fire, so the shorter drop alone moves their first
    // shots. Was 2118781669.
    //
    // 2026-10-11: hash() gained two order columns, `sweepOrder` and
    // `wpSweep` (an attack-move sweeps on from its goal only when the order
    // says `sweep`; the lead's ruling). That is the WHOLE of this move, and it
    // was measured: with the halt fix and the arrival hold both in place and
    // the two columns left out of hash(), 922714084 came back exactly. This
    // replay never halts an unpinned attack-mover with a contact remembered
    // (west[0] is pinned at t=600, and stepSweep skipped a pinned unit
    // anyway) and nobody in it arrives before t=1000 -- so it cannot see
    // either fix. The orders replay at the bottom of this file is what pins
    // them. Was 922714084.
    //
    // 2026-10-13: NOT moved by the anti-armour targeting fix (lead exception;
    // `weaponHurts`/`presentedArmor` in sim.ts), and measured rather than
    // assumed: this replay's fire stream is identical before and after, all
    // 1108 `fire` events, the tank guns' 11 included. The wall at x=24 keeps
    // the two d_tanks out of each other's sight for all 1000 ticks, so every
    // gun only ever had soft candidates -- where the rule is unchanged and the
    // anti-armour rank scales every candidate alike -- and no small arm ever
    // had an armoured one in view. The relief replay below is the one that
    // sees the rule.
    //
    // 2026-10-13: GH-291: three per-unit columns (suppFromX, suppFromY,
    // suppFromSet) join the hash -- where the last HOSTILE suppression came
    // from, which a routed unit with no known threat now runs away from
    // instead of running -x. No behaviour moved: with their hashArray lines
    // removed, this replay reproduces the old value exactly. All 7 golden
    // routs in it take the known-threat branch; none takes the fallback.
    // Was 1202444260.
    //
    // 2026-10-13: hits, bounces and splash suppress. BOUNCE_SUPP_MULT was a
    // plain 2 handed to fx.mul, i.e. 2/65536, so a hit on a soft target, a
    // round bouncing off armour and every blast's splash added nothing; it is
    // 131072 (x2.0) now. That alone moved this number to 1148007277 and broke
    // the structure-path test below: the window's rifle now pins the sapper at
    // tick 95, twenty ticks short of its charge, and the shed stood. So the
    // tile the sapper charges from, (33,32), is heavy cover (`setCover` in
    // run()); the shed comes down on the holder at tick 117. Measured both
    // ways: the cover tile alone, on the old multiplier, reads 4114445845;
    // the old multiplier without it reads 1783401971 exactly. Event counts
    // against the old pin: pinned 11 -> 12, destroyed 6 -> 5, fire 1108 ->
    // 1102, impact 1 -> 4; routs unchanged at 7. Was 1783401971.
    //
    // 2026-10-13: a bounce off armour the round could never have penetrated
    // takes HARMLESS_SUPP (x0.1), as its near miss does (lead ruling). This
    // replay's riflemen ring the d_tanks' hulls, so it moves; with the
    // discount removed it reads 1851687100 exactly. Was 1851687100.
    //
    // 2026-10-13: SUPP_STAT_DIVISOR 700 -> 730 (lead ruling, the max-tier
    // smoke step): every weapon's suppression per near miss is 700/730 of
    // what it was. At 700 this replay reads 562186734 exactly. Was 562186734.
    //
    // 2026-10-14: Targeted fire (GH-420, lead 6 Oct): two per-unit columns,
    // focusTarget and focusLost, join the hash. No behaviour moved: with their
    // hashArray lines removed, all three replays (flat, relief, orders)
    // reproduce the old value exactly. Was 916087385.
    //
    // 2026-10-14: a garrisoned unit ranges, sees and fires from its window --
    // the footprint tile nearest its target -- not from the centroid (lead
    // ruling G1, garrison overhaul Task 4). This replay's shed holder fires
    // from the window. With eyePoint returning the centroid it reads
    // 4215479769 exactly. Was 4215479769.
    //
    // 2026-10-21: `demolish` and `garrison` approach a building from the open
    // tile cheapest for the ORDERED unit to reach, not the first one a
    // row-major scan meets (Qarn Hadid II's revetment was approached from its
    // far face, through the other gate). The shed's holder at (33,30) and the
    // sapper at (32,33) both used to be sent round to (36,30), its east side;
    // now each takes the ring-1 tile cheapest from where it stands (the south
    // face, the near one). With fieldToward
    // back on the plain snap it reads 935671699 exactly. Was 935671699.
    //
    // 2026-10-25: Vehicle avoidance (GH-421 Stage 2): two per-unit columns, sepWait and sepLast, join
    // the hash. No behaviour moved (no unit in this replay declares a footprint): with their hashArray
    // lines removed, the replay reads the old value exactly. Was 3719067886.
    //
    // 2026-11-29: GH-1360 S5b (design D10): VEHICLE_TO_INFANTRY_GAP 1 -> 2, so a plain group order that mixes vehicles and infantry seats its first infantry rank two rows behind the
    // last vehicle rank (it was one). The design table expected the flat and relief replays to be blind to it; they are not, because they issue plain mixed move orders and every infantry
    // slot behind a vehicle rank moves one row back. Nothing else changed: with the constant put back to 1 this replay reads 1258746094 again (watched), so the move is exactly the gap. Was 1258746094.
    expect(a.hash()).toBe(1814294766);
  });

  it('the replay actually exercises halt to fire', () => {
    // Same admission as the structure and tunnel fronts: until 2026-10-05 the
    // replay's riflemen had no `role`, derived as wheeled, and nobody in it
    // ever knelt -- the brace columns were zero for all 1000 ticks and the pin
    // moved only because they were folded in. This asserts the riflemen now
    // really go down, fire from the knee, and get up again inside the pin.
    const seen = new Set<number>();
    let kneelingShots = 0;
    let standingShots = 0;
    run(RUN_SEED, 1000, false, undefined, (sim, events) => {
      for (let i = 0; i < sim.entityCount; i++) seen.add(sim.state.brace[i]);
      for (const e of events) {
        if (e.kind !== 'fire' || e.shooter < 0) continue;
        if (sim.unitTypes[sim.state.typeIdx[e.shooter]].id !== 'd_rifles') continue;
        if (sim.state.garrisonedIn[e.shooter] >= 0) continue; // fights from a window
        // Read after the tick: the shed's holder fires from its window and dies
        // in the collapse on the same tick (117), which clears its garrison.
        if (sim.state.alive[e.shooter] === 0) continue;
        if (sim.state.brace[e.shooter] === BRACE_KNEELING) kneelingShots++;
        else standingShots++;
      }
    });
    expect(seen.has(BRACE_DROPPING)).toBe(true);
    expect(seen.has(BRACE_KNEELING)).toBe(true);
    expect(seen.has(BRACE_RISING)).toBe(true);
    expect(kneelingShots).toBeGreaterThan(500);
    expect(standingShots).toBe(0);
  });

  it('the replay actually exercises the structure paths', () => {
    // A hash that covers the structure columns but never puts a building
    // through them is coverage in name only. This asserts the replay really
    // does garrison a defender and then bring the shed down on him, so nobody
    // can quietly delete the shed and leave the pin looking healthy.
    // Mid-replay: the defender is inside, so `stepGarrison` ran and the shed
    // is occupied. Aggregate rather than an entity id, so spawn order can move
    // without silently turning this into a no-op.
    const mid = run(RUN_SEED, 90);
    expect(mid.structureCount).toBe(1);
    expect(mid.structures.occupants[0]).toBe(1);
    expect(mid.structures.alive[0]).toBe(1);

    // End of replay: the shed came down on him, so the damage, collapse and
    // flow-field recompute ran too.
    const end = run(RUN_SEED, 1000);
    expect(end.structures.alive[0]).toBe(0);
    expect(end.structures.hp[0]).toBeLessThanOrEqual(0);
  });

  it('the replay actually exercises the tunnel paths', () => {
    // Same contract as the structure test above: a hash that covers the
    // tunnel columns while no route ever advances, vents, surfaces anyone or
    // collapses is coverage in name only. A later refactor that quietly
    // stopped exercising these paths would leave the pin looking healthy —
    // this is the test that refuses that. Aggregates and event flags rather
    // than entity ids, so spawn order can move without a silent no-op.
    let ventOpened = false;
    let surfacedCount = 0;
    let submergedCount = 0;
    const surfacers = new Set<number>();
    const collapses: { tick: number; by: number }[] = [];
    const destroyed: { tick: number; by: number }[] = [];
    const contacts: { side: number; tunnel: number; level: string }[] = [];
    const end = run(RUN_SEED, 1000, false, (e) => {
      if (e.kind === 'ventOpened') ventOpened = true;
      if (e.kind === 'surfaced') {
        surfacedCount++;
        surfacers.add(e.entity);
      }
      if (e.kind === 'submerged') submergedCount++;
      if (e.kind === 'tunnelCollapsed') collapses.push({ tick: e.tick, by: e.by });
      if (e.kind === 'destroyed') destroyed.push({ tick: e.tick, by: e.by });
      if (e.kind === 'tunnelContact') contacts.push({ side: e.side, tunnel: e.tunnel, level: e.level });
    });
    // The collapse's kill loop pushes its `destroyed` events BEFORE the
    // `tunnelCollapsed` event on the same tick, so this is matched after the
    // run, keyed on the collapse's own kill credit: the charge team is
    // unarmed and twenty tiles from the other fronts, so a death credited to
    // it on the collapse tick can only be the kill loop.
    const killedByCollapse = collapses.length === 0
      ? 0
      : destroyed.filter((d) => d.tick === collapses[0].tick && d.by === collapses[0].by).length;

    // Mid-run: the route is genuinely being dug — progress has climbed off
    // zero but not reached the end, the vent is still shut, and both
    // occupants are below. Present-but-idle (or pre_dug) would fail here.
    const mid = run(RUN_SEED, 60);
    expect(mid.tunnelCount).toBe(2);
    expect(mid.tnProgress[0]).toBeGreaterThan(0);
    expect(mid.tnProgress[0]).toBeLessThan(mid.tnLength[0]);
    expect(mid.tnVentOpen[0]).toBe(0);
    expect(mid.tnOccupants[0]).toBe(2);
    // The south-east route really is pre_dug and empty: vent open from load,
    // nothing below, nothing digging — its only job is the visibility decay.
    expect(mid.tnVentOpen[1]).toBe(1);
    expect(mid.tnOccupants[1]).toBe(0);

    // Across the full run: the head reached the end and the vent opened, the
    // mole came up at it, spent its volley and went back down — the whole
    // stepSurfacing threshold cycle — and the charge team brought the route
    // down on the unarmed occupant still below (the collapse kill loop
    // killed someone on the collapse tick).
    expect(ventOpened).toBe(true);
    expect(surfacedCount).toBeGreaterThan(1); // cycles, not one pop-up
    expect(submergedCount).toBeGreaterThan(0);
    expect(collapses).toHaveLength(1);
    // The surfaced-survivor branch, pinned: exactly ONE death in the collapse
    // (the unarmed occupant below — were the mole below too, this would be
    // 2), and one more surfacing than submerging (the mole was up when the
    // route came down and never went back — collapseTunnel cleared its
    // homeTunnel). If timing drift ever puts the mole below at the collapse
    // instead, these fail loudly rather than silently dropping the branch.
    expect(killedByCollapse).toBe(1);
    expect(surfacedCount).toBe(submergedCount + 1);
    // ...and the surfacer itself is alive at the end. Without this, a mole
    // shot dead ON the surface before the collapse would satisfy both checks
    // above by accident (surfaced still leads by one, the collapse still
    // kills exactly the one below). Ids come from the events, not spawn order.
    expect(surfacers.size).toBeGreaterThan(0);
    for (const s of surfacers) expect(end.state.alive[s], `surfacer ${s} alive at end`).toBe(1);
    expect(end.tnProgress[0]).toBe(end.tnLength[0]);
    expect(end.tnAlive[0]).toBe(0);
    expect(end.tnOccupants[0]).toBe(0);

    // Live visibility, both halves, genuinely inside the pin. The walk-by
    // scout marked the pre_dug south-east route and its contact then decayed
    // to `lost` once the scout walked on — the write the old latched rule
    // suppressed. Meanwhile the charge team's own mark held the first route
    // identified from first sight to collapse, so side 0 never lost it:
    // the reversal must not cost a lone team its charge.
    expect(contacts.some((c) => c.side === 0 && c.tunnel === 1 && c.level === 'identified')).toBe(true);
    expect(contacts.some((c) => c.side === 0 && c.tunnel === 1 && c.level === 'lost')).toBe(true);
    expect(contacts.some((c) => c.side === 0 && c.tunnel === 0 && c.level === 'lost')).toBe(false);
    expect(end.tunnelContactLevel(0, 1)).toBe(0); // unknown again by the end
    expect(end.tnAlive[1]).toBe(1); // and never charged — decay is why it faded
  });

  // GH-291: hash() folds the three suppFrom columns. Each test flips one
  // element through the state view, which a hash that skipped the column
  // would not notice. The replay is short: nothing has to have happened yet.
  it('hash covers suppFromX', () => {
    const sim = run(RUN_SEED, 20);
    const before = sim.hash();
    sim.state.suppFromX[0] += 1;
    expect(sim.hash()).not.toBe(before);
  });

  it('hash covers suppFromY', () => {
    const sim = run(RUN_SEED, 20);
    const before = sim.hash();
    sim.state.suppFromY[0] += 1;
    expect(sim.hash()).not.toBe(before);
  });

  it('hash covers suppFromSet', () => {
    const sim = run(RUN_SEED, 20);
    const before = sim.hash();
    sim.state.suppFromSet[0] ^= 1;
    expect(sim.hash()).not.toBe(before);
  });

  // GH-420: hash() folds the two targeted-fire columns. Same shape as the
  // suppFrom tests: flip one element through the state view.
  it('hash covers focusTarget', () => {
    const sim = run(0x4200_0001, 20);
    const before = sim.hash();
    sim.state.focusTarget[0] += 1;
    expect(sim.hash()).not.toBe(before);
  });

  it('hash covers focusLost', () => {
    const sim = run(0x4200_0001, 20);
    const before = sim.hash();
    sim.state.focusLost[0] += 1;
    expect(sim.hash()).not.toBe(before);
  });

  it('a different seed produces a different hash', () => {
    const a = run(1, 1000);
    const b = run(2, 1000);
    expect(a.hash()).not.toBe(b.hash());
  });

  it('hash evolves over time (the replay actually simulates)', () => {
    const a = run(7, 250);
    const b = run(7, 1000);
    expect(a.hash()).not.toBe(b.hash());
  });

  it('an extra idle entity does not perturb other units (per-entity PRNG streams)', () => {
    const a = run(0xbeef, 1000);
    const b = run(0xbeef, 1000, true);
    for (let i = 0; i < 18; i++) {
      expect(b.state.posX[i], `posX of entity ${i}`).toBe(a.state.posX[i]);
      expect(b.state.posY[i], `posY of entity ${i}`).toBe(a.state.posY[i]);
      expect(b.state.hp[i], `hp of entity ${i}`).toBe(a.state.hp[i]);
      expect(b.state.suppression[i], `suppression of entity ${i}`).toBe(a.state.suppression[i]);
    }
  });
});

// --------------------------------------------------------------- relief ----
//
// A SECOND pinned replay, over ground that is not flat.
//
// The replay above is flat, and since T1-A that is a hole rather than a
// nuisance. `setElevation` is never called there, so every climb is 0, the
// slope term collapses to exactly the arithmetic it replaced, and the golden
// hash would stay green through a completely broken slope implementation — an
// inverted sign included. It DID stay green through T1-A, which is evidence
// that flat ground is untouched and no evidence whatever about slope. This
// block is the other half.
//
// The ground: a nine-by-nine hill, eight levels up, sitting squarely between an
// assault in the south and its objective in the north. Everything else is flat.
/**
 * The same little battle twice over: an assault north into a held position,
 * once with the hill in the way and once on ground left flat. Same seed, same
 * forces, same spawn tiles, same orders — the elevation grid is the only
 * difference between the two runs.
 *
 * `tiles0` is every tile a living attacker stood on, which is what turns "the
 * hash moved" into "the route moved". The hash alone cannot say that, because
 * `elevation` is itself hashed.
 */
function relief(seed: number, ticks: number, raised: boolean, humanHeld?: readonly [boolean, boolean]): { sim: Sim; tiles0: Set<number> } {
  const { sim, up } = reliefSetup(seed, raised, humanHeld);
  const tiles0 = new Set<number>();
  for (let t = 0; t < ticks; t++) {
    reliefDrive(sim, t, up);
    sim.tick();
    for (const id of up) {
      if (sim.state.alive[id] === 0) continue;
      tiles0.add((sim.state.posY[id] >> 16) * RELIEF_W + (sim.state.posX[id] >> 16));
    }
  }
  return { sim, tiles0 };
}

describe('determinism over relief (900-tick replay round a hill)', () => {
  it('two independent replays from the same seed produce an identical state hash', () => {
    const a = relief(RELIEF_SEED, RELIEF_TICKS, true);
    const b = relief(RELIEF_SEED, RELIEF_TICKS, true);
    expect(a.sim.hash()).toBe(b.sim.hash());
  });

  it('the pinned hash', () => {
    // Pinned for the same reason the flat number above is, and NOT
    // interchangeable with it: this is the only replay in the repo whose flow
    // fields carry a non-zero climb, so it is the only one that can catch a
    // change to UPHILL_PER_LEVEL, to the sign of the climb, or to the slope
    // term's arithmetic. Move it deliberately, in the commit that moves the
    // behaviour, and say why.
    //
    // Set when T1-A gave the flow field a slope term (UPHILL_PER_LEVEL = 10,
    // descent free). There is no earlier value: before T1-A this replay would
    // have been identical to its own flat control.
    //
    // 2026-09-15: moved by group formations, for the reason given in full at
    // the flat replay's pin above — a move order now hands every unit its own
    // slot tile instead of one shared point. Was 2641065416.
    //
    // Measured while re-pinning, and worth knowing: this number moved a
    // SECOND time when a unit whose slot is the clicked tile was allowed to
    // keep the exact point clicked, and the flat replay's did not. Both
    // replays order whole tiles, so the two builds differ only in the final
    // half-tile of a lead unit's approach — which is visible here and not
    // there, because the flow field is keyed on the slot TILE and is
    // identical either way, so only a unit that actually closes the last
    // tile can tell them apart.
    //
    // 2026-10-05: moved by halt to fire, for both reasons given at the flat
    // replay's pin -- the brace columns joined hash(), and d_rifles (which this
    // replay fields too) now kneels to fire. Was 1425295494. Moved again for
    // the 6 Oct revision, as at the flat pin. Was 3739556491.
    //
    // 2026-10-11: moved by the two order columns joining hash(), and by
    // nothing else -- measured as at the flat pin (columns out, fixes in:
    // 3200430224 exactly). Was 3200430224.
    //
    // 2026-10-13: moved by the anti-armour targeting fix (lead exception):
    // a weapon now counts an armoured target as one it can hurt only by its
    // real P(penetration) against the face shown (PEN_HURTS_MIN), and an
    // anti-armour gun ranks soft or unarmed targets at twice their distance
    // (ANTI_ARMOR_SOFT_RANK_SQ). Measured, the whole move is ONE choice: the
    // assaulting d_tank's 4th main-gun shot, at tick 593, goes to the
    // defending d_tank (id 9) instead of the rifleman (id 6) it shot at tick
    // 460. The other five gun shots are unchanged, tick for tick. Was
    // 3354895120.
    //
    // 2026-10-13: GH-291: three per-unit columns (suppFromX, suppFromY,
    // suppFromSet) join the hash, as at the flat pin. No behaviour moved: with
    // their hashArray lines removed, this replay reproduces the old value
    // exactly. Both of its 2 golden routs take the known-threat branch; none
    // takes the fallback. Was 2051106457.
    //
    // 2026-10-13: hits, bounces and splash suppress (BOUNCE_SUPP_MULT is x2.0,
    // not 2/65536), as at the flat pin. That is the whole move: on the old
    // multiplier this replay reads 3208037602 exactly. Was 3208037602.
    //
    // 2026-10-13: the harmless-bounce discount, as at the flat pin; without it
    // this replay reads 4276961824 exactly. Was 4276961824.
    //
    // 2026-10-13: SUPP_STAT_DIVISOR 700 -> 730, as at the flat pin; at 700
    // this replay reads 4031491985 exactly. Was 4031491985.
    //
    // 2026-10-14: Targeted fire (GH-420, lead 6 Oct): two per-unit columns,
    // focusTarget and focusLost, join the hash. No behaviour moved: with their
    // hashArray lines removed, all three replays (flat, relief, orders)
    // reproduce the old value exactly. Was 373999871.
    //
    // 2026-10-25: Vehicle avoidance (GH-421 Stage 2): two per-unit columns, sepWait and sepLast, join
    // the hash. No behaviour moved (no unit in this replay declares a footprint): with their hashArray
    // lines removed, the replay reads the old value exactly. Was 2842924511.
    //
    // 2026-10-28: Vehicle health (GH-560, lead ruling 27 Oct): HP alone ends a vehicle. A penetration of a hard
    // hull costs at least 34% of its max hp x (1 + overmatch/60), the catastrophic roll is gone (the table
    // totals 92 - shift), and a bounce that could have come through restarts the regen delay. This replay puts
    // guns on armour, which the flat replay never does (as GH-570 found), so only it moves; flat 1258746094 and
    // orders 2559269335 are unchanged. Was 1070599391.
    //
    // 2026-11-29: GH-1360 S5b (design D10): VEHICLE_TO_INFANTRY_GAP 1 -> 2, so a plain group order that mixes vehicles and infantry seats its first infantry rank two rows behind the
    // last vehicle rank (it was one). The design table expected the flat and relief replays to be blind to it; they are not, because they issue plain mixed move orders and every infantry
    // slot behind a vehicle rank moves one row back. Nothing else changed: with the constant put back to 1 this replay reads 1483138559 again (watched), so the move is exactly the gap. Was 1483138559.
    expect(relief(RELIEF_SEED, RELIEF_TICKS, true).sim.hash()).toBe(1991697919);
  });

  it("N2: the explicit single-player table is today's rule on all three golden replays", () => {
    // LITERALS, as the pins above: an oracle that imports its expectation cannot fail.
    // (flat and relief re-pinned for GH-1360 S5b: the infantry gap; the orders replay is unmoved)
    expect(run(RUN_SEED, 1000, false, undefined, undefined, [true, false]).hash()).toBe(1814294766);
    expect(relief(RELIEF_SEED, RELIEF_TICKS, true, [true, false]).sim.hash()).toBe(1991697919);
    expect(orders(ORDERS_SEED, [true, false]).sim.hash()).toBe(2559269335);
  });

  it('the relief changes the route, not merely the hash', () => {
    // `elevation` is part of hash(), so "the hash differs" is true of any
    // raised map whatever the pathing does, and is worth nothing on its own.
    // This is the assertion that says the slope term is live in this replay:
    // the same units, from the same tiles, under the same order, stand
    // somewhere else at the end. Delete the cost term and this fails.
    const raised = relief(RELIEF_SEED, RELIEF_TICKS, true);
    const flat = relief(RELIEF_SEED, RELIEF_TICKS, false);
    expect(raised.sim.hash()).not.toBe(flat.sim.hash());
    let moved = 0;
    for (let i = 0; i < flat.sim.entityCount; i++) {
      if (
        raised.sim.state.posX[i] !== flat.sim.state.posX[i] ||
        raised.sim.state.posY[i] !== flat.sim.state.posY[i]
      ) {
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('the assault goes round the hill rather than over it', () => {
    // What this does NOT test, measured rather than assumed: the SIGN. Flip
    // `elevation[tile] - elevation[n]` in flowfield.ts and every assertion in
    // this describe block still passes, the pinned hash above included, byte
    // for byte. An inverted sign shifts every cost by a term that depends only
    // on the tile and the goal, so it cannot reorder the routes from a tile —
    // see the note at the top of flowfield.test.ts, which is where the sign
    // actually is pinned. What this DOES test is that a rim costs what a rim
    // should: eighty units of climb bought and thrown away, against 32 units of
    // extra walking. Deleting the cost term, or zeroing UPHILL_PER_LEVEL, fails
    // here loudly.
    const raised = relief(RELIEF_SEED, RELIEF_TICKS, true);
    expect(HILL_CORE.filter((t) => raised.tiles0.has(t))).toEqual([]);
  });

  it('and on the identical ground flat it walks straight over the top — the control', () => {
    // Without this, the test above passes on a map whose geometry, spawn
    // tiles or order would have sent them round whatever the elevation said.
    const flat = relief(RELIEF_SEED, RELIEF_TICKS, false);
    expect(HILL_CORE.some((t) => flat.tiles0.has(t))).toBe(true);
  });
});

// --- the orders replay ------------------------------------------------------
// Neither replay above can see whether an order is OBEYED once it is done:
// measured 2026-10-11, with the halt and arrival fixes in place and the two new
// order columns left out of hash(), both pins came back byte-identical
// (922714084, 3200430224). The flat replay's halt at t=600 lands on a pinned
// rifleman, which stepSweep skipped anyway, and no attack-mover in either one
// arrives with a contact still remembered. So the two holes the lead ruled on
// (a halted unit restarted next tick; an arrived attack-mover walking off to
// hunt) could reopen with every pin green. This replay is their pin: three
// riflemen, one halted mid-move, one sent with a plain attack-move, one with a
// sweeping one, and an enemy far off that their side has identified and lost.

function orders(seed: number, humanHeld?: readonly [boolean, boolean]): { sim: Sim; halted: number; plain: number; sweeper: number; haltAt: [number, number] } {
  const { sim, ids } = ordersSetup(seed, humanHeld);
  const { halted, plain, sweeper } = ids;
  let haltAt: [number, number] = [0, 0];
  for (let t = 0; t < 900; t++) {
    ordersDrive(sim, t, ids);
    sim.tick();
    if (t === 130) haltAt = [sim.state.posX[halted], sim.state.posY[halted]];
  }
  return { sim, halted, plain, sweeper, haltAt };
}

describe('determinism of an order once it is done (900-tick replay)', () => {
  it('two independent replays from the same seed produce an identical state hash', () => {
    expect(orders(ORDERS_SEED).sim.hash()).toBe(orders(ORDERS_SEED).sim.hash());
  });

  it('the replay actually exercises the halt, the hold and the sweep', () => {
    const { sim, halted, plain, sweeper, haltAt } = orders(ORDERS_SEED);
    // Halted for good, where it stopped -- not walked on at the memory.
    expect(sim.state.posX[halted]).toBe(haltAt[0]);
    expect(sim.state.posY[halted]).toBe(haltAt[1]);
    expect(haltAt[0]).toBeGreaterThan(fx.fromInt(5)); // and it WAS under way
    // A plain attack-move stops where it was sent.
    expect(sim.state.posX[plain]).toBe(fx.fromInt(14));
    expect(sim.state.posY[plain]).toBe(fx.fromInt(24));
    // A sweeping one went on, toward the memory at x=44.
    expect(sim.state.posX[sweeper]).toBeGreaterThan(fx.fromInt(20));
  });

  it('the pinned hash', () => {
    // Set 2026-10-11 with the fixes it guards (halt clears the attack-move
    // latch; an attack-move sweeps on from its goal only when the order says
    // `sweep`). There is no earlier value. Move it deliberately and say why.
    // Falsified when set: reverting both fixes reads 2325908329, reverting
    // the arrival hold alone 629252188, and leaving the halt's attackMove
    // latch set (sweepOrder still cleared) moves it too, with the behaviour
    // assertions above still green -- the one mutation only this pin sees.
    //
    // 2026-10-13: GH-291: three per-unit columns (suppFromX, suppFromY,
    // suppFromSet) join the hash, as at the flat pin. No behaviour moved: with
    // their hashArray lines removed, this replay reproduces the old value
    // exactly. It has 0 golden routs, so it cannot see the rout rule at all;
    // it moved for the columns alone. Was 2737216487.
    //
    // 2026-10-14: Targeted fire (GH-420, lead 6 Oct): two per-unit columns,
    // focusTarget and focusLost, join the hash. No behaviour moved: with their
    // hashArray lines removed, all three replays (flat, relief, orders)
    // reproduce the old value exactly. Was 1736634855.
    //
    // 2026-10-25: Vehicle avoidance (GH-421 Stage 2): two per-unit columns, sepWait and sepLast, join
    // the hash. No behaviour moved (no unit in this replay declares a footprint): with their hashArray
    // lines removed, the replay reads the old value exactly. Was 3272041047.
    expect(orders(ORDERS_SEED).sim.hash()).toBe(2559269335);
  });
});

// --- the economy replay -----------------------------------------------------
// No other replay in this file constructs a MissionRuntime, so the mission
// economy -- the purse, the build queue -- was the one piece of runtime state
// with no canary for invariants 2 and 3. It lives in JS number arithmetic
// (`rate / 1200`, mission.ts' income block), which is legal there only because
// nothing hashed it. `economyHash()` hashes its FLOOR, plus the queue; this
// replay pins it BEFORE the Stage 4 economy plans (F1 first) change it, so the
// first thing the pin has to explain is a deliberate change.

// ECONOMY_PIN: born 2026-10-14 at da74f887 (F1 Task 1, before any economy
// change). There is no earlier value. Move it deliberately, in the commit that
// moves the economy, and say why; each Stage 4 economy plan (F1, F2, F4) that
// adds a column to economyHash() moves it once, with a comment here.
// re-pinned 2026-10-15, F1 Task 3: intel now accrues from first identification
// (10 each) and objective completion (30 each) instead of per minute (G3 Q1,
// lead 4 Oct), and economyHash() folds the settled first identifications
// (size, then ids ascending); was 3286554442.
// re-pinned 2026-10-15, F3 Task 4: population and the cap are economy state (G3 Q4,
// lead 4 Oct); economyHash() folds population(0), population(1), popCap(0), popCap(1)
// (null as -1) after every earlier fold, and the fixture gained a cap of 5 and one
// refused build (and a population-0 drone, as shipped); was 331788258.
// re-pinned 2026-10-15, F1 follow-up: lead ruling 15 Oct: 8/40/30, smoke 100 (a first
// identification pays 8, an objective 40); was 537142626.
// re-pinned 2026-10-15, F2 Task 7: held-ground income and corridors (G3 Q2, lead 4 Oct);
// economyHash() appends side 1's floored purse, each income zone's state and cut code and
// the convoy's cut code, and the fixture gained two zones and a convoy route; was 3794140228.
// re-pinned 2026-10-16, F4 Task 6: serial production lines per camp, the contested pause and
// rally points (G3 Q3, lead 4 Oct); economyHash() folds every line (side, anchor, current,
// ticksLeft, queue, rally) in place of the interim R-F4-8 fold, and the fixture gained a second
// camp, a rally point, a cancel and a raider contest (about 200 contested ticks); was 275731552.
const ECONOMY_PIN = 904873885;

/** `extraBuild` buys one `supply_truck` at ECONOMY_EXTRA_BUILD_TICK: delivered
 *  (15 s) long before the end, so it differs from the base run in the purse
 *  alone. */
function economyReplay(
  seed: number,
  extraBuild = false,
  popCap: number | null = ECONOMY_POP_CAP,
  via: 'direct' | 'command' = 'direct',
  rallyTileX: number = ECONOMY_RALLY_TILE_X,
  ticks: number = ECONOMY_TICKS,
): EconomyRun {
  const w = economySetup(seed, extraBuild, popCap, via, rallyTileX);
  for (let t = 0; t < ticks; t++) {
    economyDrive(w, t);
    economyAdvance(w, t);
  }
  w.run.secondaryDone = w.rt.objectiveList.find((o) => o.id === 'clear')?.status === 'complete';
  return w.run;
}

describe('economy replay (2400 ticks of MissionRuntime on a flat map)', () => {
  it('two runs of the economy replay agree', () => {
    expect(economyReplay(ECONOMY_SEED).rt.economyHash()).toBe(economyReplay(ECONOMY_SEED).rt.economyHash());
  });

  it('the economy hash covers the purse', () => {
    const base = economyReplay(ECONOMY_SEED);
    const spent = economyReplay(ECONOMY_SEED, true);
    // Both queues hold the same late truck at the end, so the purse is the
    // whole difference.
    expect(spent.built).toBe(base.built + 1);
    expect(spent.rt.logistics).toBeLessThan(base.rt.logistics);
    expect(spent.rt.intel).toBe(base.rt.intel);
    expect(spent.rt.economyHash()).not.toBe(base.rt.economyHash());
  });

  it('reaches the states the hash claims to cover', () => {
    const r = economyReplay(ECONOMY_SEED);
    expect(r.rt.intel).toBeGreaterThan(0);
    expect(r.built).toBeGreaterThanOrEqual(1);
    expect(r.identified).toBeGreaterThanOrEqual(1);
    expect(r.secondaryDone).toBe(true);
    // The queue the hash walks is not empty at the end: one truck in flight.
    expect(r.rt.production.map((p) => p.unit)).toEqual(['supply_truck']);
    // And the run did not end: the fixture is not allowed to withdraw or win.
    expect(r.rt.result).toBe('ongoing');
  });

  // F2 Task 7: the pin is over held ground that was really held, contested and cut.
  it('passes through a held, a contested and a cut state', () => {
    const r = economyReplay(ECONOMY_SEED);
    expect([...r.seen.states].some((s) => s === 0 || s === 1)).toBe(true);
    expect(r.seen.states.has(-2)).toBe(true);
    expect(r.seen.cuts.size).toBeGreaterThan(0);
    // Side 1 held ground, so its purse (hashed) is not zero.
    expect(r.rt.logisticsOf(1)).toBeGreaterThan(0);
  });

  // F4 Task 6: the pin is over production that really paused, refunded and walked to a rally point.
  it('passes through a frozen line, a refund and a rally arrival', () => {
    const r = economyReplay(ECONOMY_SEED);
    // The raider stood at the second camp's door for 10 s: 200 ticks (to within the 1-tick
    // edges of the radius), every one of them with the item in progress not advancing.
    expect(r.contestedTicks).toBeGreaterThanOrEqual(195);
    expect(r.contestedTicks).toBeLessThanOrEqual(205);
    expect(r.frozenTicks).toBe(r.contestedTicks);
    // The truck was cancelled in progress: accepted, and its 100 came back.
    expect(r.cancelAnswer).toBe(true);
    expect(r.refund).toBe(100);
    // The first squad walked from the first camp to the rally point and stood on it.
    expect(r.rallyArrivedTick).toBeGreaterThan(700);
    expect(r.rallyArrivedTick).toBeLessThan(1150);
    const lines = r.rt.productionLines(0);
    expect(lines).toHaveLength(2);
    expect(lines[0].rally).toEqual([fx.fromInt(ECONOMY_RALLY_TILE_X), fx.fromInt(30)]);
    expect(lines[1].current).toBeNull();
  });

  // F4 Task 6, pair (a): the rally point is hashed. Two runs identical but for (14, 30) / (15, 30),
  // stopped at tick 600 (before the first delivery at 700, so no unit has walked to either point
  // and the point is the whole difference: a longer run differs through the squad's path).
  it('the economy hash covers the rally point', () => {
    const a = economyReplay(ECONOMY_SEED, false, ECONOMY_POP_CAP, 'direct', 14, 600);
    const b = economyReplay(ECONOMY_SEED, false, ECONOMY_POP_CAP, 'direct', 15, 600);
    expect(a.rt.economyHash()).not.toBe(b.rt.economyHash());
  });

  // F4 Task 6, pair (b): a line's side is hashed. A camp of side 0 and a camp of side 1, each
  // with one item in progress (population 0, so the sides' population words agree), are the same
  // words in the same order but for the side.
  it('the economy hash covers the side of a line', () => {
    const lineHash = (camp: typeof ECO_CAMP | typeof ECO_CAMP_S1, side: 0 | 1): number => {
      const sim = new Sim({ seed: ECONOMY_SEED, width: 16, height: 16, capacity: 8 });
      const squad = sim.addUnitType(ECO_SQUAD);
      sim.addStructureType(camp);
      const rt = new MissionRuntime(
        sim,
        {
          id: 'line_side',
          map: { file: 'beit_sahwan_outskirts' },
          ledger: { requires: [], produces: [] },
          structures: [{ type: camp.id, at: [6, 6], size: [2, 2] }],
          objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
          starting_force: [{ unit: 'inf_squad', count: 1, at: [2, 2] }],
          enemy: { faction: 'ashwar', garrison: [] },
        },
        { typeIdOf: () => squad, markers: {}, zones: {} },
      );
      rt.start();
      // The item goes onto the line directly, not through the side-1 buyer (Task 9), so the two
      // hashes differ in the side word alone.
      const line = rt['lines'][side][0];
      expect(enqueue(line, { unit: 'inf_squad', logistics: 100, intel: 0, population: 0, buildTicks: 300 })).toBe(true);
      expect(line.current?.unit).toBe('inf_squad');
      return rt.economyHash();
    };
    expect(lineHash(ECO_CAMP_S1, 1)).not.toBe(lineHash(ECO_CAMP, 0));
  });

  // F3 Task 4: the pin is over a cap that BINDS. Without this, a fixture whose cap
  // never refuses anything would pin population and the cap while testing neither.
  it('the cap really refuses a build, and the refusal costs nothing', () => {
    const r = economyReplay(ECONOMY_SEED);
    expect(r.refusal).toMatch(/^population cap reached \(\d+\/5\)$/);
    expect(r.refusedByCap).toBe(true);
    expect(r.refusedAnswer).toBe(false);
    expect(r.purseAfterRefusal).toBe(r.purseBeforeRefusal);
    // And it refused exactly that one: a cap of 7 admits nothing more than 5 does
    // (the convoy needs 10), so the same builds went through under both.
    expect(r.built).toBe(economyReplay(ECONOMY_SEED, false, 7).built);
    expect(r.built).toBe(2); // the two squads; the late truck is still in flight
    expect(r.rt.popCap(0)).toBe(5);
    expect(r.rt.popCapped('supply_truck')).toBe(false);
  });

  it('the economy hash covers the cap', () => {
    // 5, 6 and 7 all refuse the convoy and admit every other build, so the runs
    // are identical in every respect but the cap.
    const at5 = economyReplay(ECONOMY_SEED, false, 5);
    const at6 = economyReplay(ECONOMY_SEED, false, 6);
    const at7 = economyReplay(ECONOMY_SEED, false, 7);
    for (const r of [at5, at6, at7]) expect(r.refusedByCap).toBe(true);
    expect(at6.built).toBe(at5.built);
    expect(at6.rt.population(0)).toBe(at5.rt.population(0));
    expect(at6.rt.logistics).toBe(at5.rt.logistics);
    expect(at6.rt.economyHash()).not.toBe(at5.rt.economyHash());
    expect(at7.rt.economyHash()).not.toBe(at6.rt.economyHash());
  });

  it('the economy replay pins its hash', () => {
    expect(economyReplay(ECONOMY_SEED).rt.economyHash()).toBe(ECONOMY_PIN);
  });

  it('N2: the command path reproduces both economy pins byte for byte', () => {
    expect(economyReplay(ECONOMY_SEED, false, ECONOMY_POP_CAP, 'command').rt.economyHash()).toBe(ECONOMY_PIN);
    expect(reliefEconomyReplay(RELIEF_ECO_SEED, {}, 'command').rt.economyHash()).toBe(ECONOMY_PIN_RELIEF);
  });

  // RUNTIME_DIGEST_PIN: born 2026-10-15 in a5c0deab (N2 Task 6), read from the first run. Move it deliberately, in the
  // commit that moves runtime state, and say why; economyHash() is its first word, so
  // every ECONOMY_PIN move moves it too -- name both in that commit.
  // re-pinned 2026-10-16, F4 Task 6: digest() folds economyHash() first, so both move with it;
  // were 2984314042 and 3060732596.
  const RUNTIME_DIGEST_PIN = 2037118941;
  const RUNTIME_DIGEST_PIN_RELIEF = 1884258391;
  it('the economy replay pins its runtime digest', () => {
    expect(economyReplay(ECONOMY_SEED).rt.digest()).toBe(RUNTIME_DIGEST_PIN);
  });
  it('the relief economy replay pins its runtime digest', () => {
    expect(reliefEconomyReplay(RELIEF_ECO_SEED).rt.digest()).toBe(RUNTIME_DIGEST_PIN_RELIEF);
  });
  it('two runs agree on the runtime digest, and it is not the economy hash', () => {
    const a = economyReplay(ECONOMY_SEED).rt;
    expect(a.digest()).toBe(economyReplay(ECONOMY_SEED).rt.digest());
    expect(a.digest()).not.toBe(a.economyHash());
  });
});

// --- the economy replay over relief ---------------------------------------------
// The flat economy replay above has no high ground (`count` 0 rises), so the
// rise state `economyHash()` folds in at F1 Task 5 -- the per-rise hold counters,
// the paid flags, the per-unit spawn rise -- is arithmetically absent from
// ECONOMY_PIN. That is correct and it is a blind spot: this is the other half,
// the way the relief replay is the other half of the flat sim replay.
//
// The ground is `tel_marum` (snapshotted below; the map has three rises: the
// boulder corridor, the pass, the bench). Three squads, all given a PLAIN move
// (a plain order stops where it was sent, #402/#537):
//   A  walks from the start line onto the bench (rise 2) and holds it: pays once.
//   B  is sent late up to the pass (rise 1) and is still counting when the run
//      ends, so the hash carries a live hold counter and not only a paid flag.
//   C  STARTS on the bench and never leaves it: the spawn rule means it earns
//      nothing, and the hash carries its spawn rise.
// ECONOMY_PIN_RELIEF: born 2026-10-15 at F1 Task 5 (the rise state joined
// economyHash; there is no earlier value, so this is a birth, not a re-pin).
// ECONOMY_PIN above did not move for the same change: the flat map has no
// rise, and the fold is a loop over `count` with no length word (F-R2).
// re-pinned 2026-10-15, F3 Task 4: the same fold (population and both caps joined
// economyHash()), and the relief fixture gained a unitInfo catalogue, a cap of 3 (its
// three starting squads) and one refused build; was 2992706492.
// re-pinned 2026-10-15, F2 Task 7: held-ground income and corridors (G3 Q2, lead 4 Oct);
// the same fold, and the relief fixture gained two zones, a convoy route and the militia
// that cuts it; was 2682592505.
// re-pinned 2026-10-16, F4 Task 6: the same line fold (the fixture's one `player_start` line folds
// empty; the fixture is unchanged); was 145368021.
const ECONOMY_PIN_RELIEF = 2771311510;

interface ReliefEconomyRun {
  rt: MissionRuntime;
  /** What `buildBlockedReason('inf_squad')` read the tick the refused build was asked. */
  refusal: string | null;
  refusedByCap: boolean;
  refusedAnswer: boolean;
  purseBeforeRefusal: number;
  purseAfterRefusal: number;
  /** Every `intelEarned` the runtime emitted for a rise: tick, rise id, tile. */
  paid: { tick: number; ref: number | string; x: number; y: number }[];
  seen: HeldGroundSeen;
}

/** `bAt` is the tick B is ordered up to the pass; null leaves it where it stands. */
function reliefEconomyReplay(
  seed: number,
  opts: { aOrdered?: boolean; bAt?: number | null; popCap?: number } = {},
  via: 'direct' | 'command' = 'direct',
): ReliefEconomyRun {
  const aOrdered = opts.aOrdered ?? true;
  const bAt = opts.bAt === undefined ? RELIEF_ECO_B_ORDER_TICK : opts.bAt;
  const { sim, rt } = reliefEconomySetup(seed, opts.popCap ?? RELIEF_ECO_POP_CAP);
  const paid: ReliefEconomyRun['paid'] = [];
  const seen: HeldGroundSeen = { states: new Set(), cuts: new Set() };
  let refusal: string | null = null;
  let refusedByCap = false;
  let refusedAnswer = true;
  let purseBefore = 0;
  let purseAfter = 0;
  for (let t = 0; t < RELIEF_ECO_TICKS; t++) {
    if (t === RELIEF_ECO_REFUSED_BUILD_TICK) {
      refusal = rt.buildBlockedReason('inf_squad');
      refusedByCap = rt.popCapped('inf_squad');
      purseBefore = rt.logistics;
      if (via === 'direct') {
        refusedAnswer = rt.requestBuild('inf_squad');
      } else {
        sim.queueCommand({ kind: 'build', side: 0, unit: 'inf_squad' });
        refusedAnswer = rt.applyQueued() === 1;
      }
      purseAfter = rt.logistics;
    }
    // A: up to the middle of the bench (tiles y 25-26), at tick 5.
    if (aOrdered && t === 5) sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(24.5), y: fx.from(25.5) });
    // B: up the valley to the pass (tiles x 19-29, y 12-17), late.
    if (bAt !== null && t === bAt) sim.queueCommand({ kind: 'move', ids: [1], x: fx.from(24.5), y: fx.from(15.5) });
    const simEvents = sim.tick();
    for (const e of rt.step(simEvents)) {
      if (e.kind === 'intelEarned' && e.cause === 'highGround') {
        paid.push({ tick: e.tick, ref: e.ref, x: e.at.x, y: e.at.y });
      }
    }
    noteHeldGround(rt, seen);
  }
  return {
    rt,
    refusal,
    refusedByCap,
    refusedAnswer,
    purseBeforeRefusal: purseBefore,
    purseAfterRefusal: purseAfter,
    paid,
    seen,
  };
}

describe('economy replay over relief (2400 ticks of MissionRuntime on tel_marum)', () => {
  it('two runs of the relief economy replay agree', () => {
    const a = reliefEconomyReplay(RELIEF_ECO_SEED);
    const b = reliefEconomyReplay(RELIEF_ECO_SEED);
    expect(a.rt.economyHash()).toBe(b.rt.economyHash());
    expect(a.paid).toEqual(b.paid);
  });

  it('reaches the states the hash claims to cover', () => {
    const r = reliefEconomyReplay(RELIEF_ECO_SEED);
    // At least one rise paid, and exactly the one A held: the bench, rise 2 in
    // row-major order, on A's tile (x 24), and not C, which started on it.
    expect(r.paid.length).toBeGreaterThanOrEqual(1);
    expect(r.paid).toHaveLength(1);
    expect(r.paid[0].ref).toBe(2);
    expect(r.paid[0].x).toBe(24);
    expect(r.rt.intel).toBe(30);
    // And the run did not end.
    expect(r.rt.result).toBe('ongoing');
  });

  // F2 Task 7: the pin is over held ground that was really held, contested and cut.
  it('passes through a held, a contested and a cut state', () => {
    const r = reliefEconomyReplay(RELIEF_ECO_SEED);
    expect([...r.seen.states].some((s) => s === 0 || s === 1)).toBe(true);
    expect(r.seen.states.has(-2)).toBe(true);
    expect(r.seen.cuts.size).toBeGreaterThan(0);
  });

  it('the economy hash covers the rise state', () => {
    const base = reliefEconomyReplay(RELIEF_ECO_SEED).rt.economyHash();
    // A never sent: the bench is never paid (a paid flag and the purse differ).
    const noA = reliefEconomyReplay(RELIEF_ECO_SEED, { aOrdered: false });
    expect(noA.paid).toHaveLength(0);
    expect(noA.rt.economyHash()).not.toBe(base);
    // B sent 60 ticks later: nothing is paid in either run, so the whole
    // difference is B's live hold counter at the end of the run.
    const late = reliefEconomyReplay(RELIEF_ECO_SEED, { bAt: RELIEF_ECO_B_ORDER_TICK + 60 });
    expect(late.paid).toEqual(reliefEconomyReplay(RELIEF_ECO_SEED).paid);
    expect(late.rt.economyHash()).not.toBe(base);
  });

  it('the cap really refuses a build on relief, and the refusal costs nothing', () => {
    const r = reliefEconomyReplay(RELIEF_ECO_SEED);
    expect(r.refusal).toBe('population cap reached (3/3)');
    expect(r.refusedByCap).toBe(true);
    expect(r.refusedAnswer).toBe(false);
    expect(r.purseAfterRefusal).toBe(r.purseBeforeRefusal);
    expect(r.rt.production).toHaveLength(0);
    expect(r.rt.population(0)).toBe(3);
  });

  it('the economy hash covers the cap on relief', () => {
    const at3 = reliefEconomyReplay(RELIEF_ECO_SEED, { popCap: 3 });
    const at2 = reliefEconomyReplay(RELIEF_ECO_SEED, { popCap: 2 });
    expect(at2.refusedByCap).toBe(true);
    expect(at2.rt.logistics).toBe(at3.rt.logistics);
    expect(at2.rt.economyHash()).not.toBe(at3.rt.economyHash());
  });

  it('the relief economy replay pins its hash', () => {
    expect(reliefEconomyReplay(RELIEF_ECO_SEED).rt.economyHash()).toBe(ECONOMY_PIN_RELIEF);
  });
});

// Field works (#277), Task 2: the FW state block. D1 (pre-flight): hash()
// folds the block only once `fwLive` is set, so no existing pin moved when the
// fourteen arrays arrived -- every golden, versus and net replay raises only
// neutral, complete structures. These tests therefore run on an FW-LIVE sim
// (one owned structure raised), and flip one element of each array through
// its read-only view: a hash that skipped the array would not notice.
describe('field works state block (D1)', () => {
  const OWNED = { id: 'fw_op', hp_per_tile: 300, owner: 1 };
  const NEUTRAL = { id: 'fw_house', hp_per_tile: 260, garrison_slots: 2 };

  function fwWorld(owned: boolean): { sim: Sim; s: number } {
    const sim = new Sim({ seed: 0x277, width: 24, height: 12, capacity: 8 });
    const t = sim.addUnitType(RIFLES);
    const ti = sim.addStructureType(owned ? OWNED : NEUTRAL);
    const s = sim.addStructure(ti, [5 * 24 + 16, 5 * 24 + 17]);
    sim.spawn(t, 0, fx.fromInt(3), fx.fromInt(3));
    for (let i = 0; i < 5; i++) sim.tick();
    return { sim, s };
  }

  type Flip = (sim: Sim, s: number) => void;
  const flips: readonly (readonly [string, Flip])[] = [
    ['stOwner', (sim, s) => { sim.structures.owner[s] = 0; }],
    ['stKnown', (sim, s) => { sim.structures.known[s] ^= 1; }],
    ['stProgress', (sim, s) => { sim.structures.progress[s] -= 1; }],
    ['siteAlive', (sim) => { sim.works.alive[0] ^= 1; }],
    ['siteType', (sim) => { sim.works.type[0] += 1; }],
    ['siteX', (sim) => { sim.works.x[0] += 1; }],
    ['siteY', (sim) => { sim.works.y[0] += 1; }],
    ['siteSide', (sim) => { sim.works.side[0] += 1; }],
    ['siteStructure', (sim) => { sim.works.structure[0] += 1; }],
    ['buildSite', (sim) => { sim.state.buildSite[0] += 1; }],
    ['auraHealRate', (sim) => { sim.state.auraHealRate[0] += 1; }],
    ['auraHealCap', (sim) => { sim.state.auraHealCap[0] += 1; }],
    ['auraCompAt', (sim) => { sim.state.auraCompAt[0] += 1; }],
    ['auraRepairTicks', (sim) => { sim.state.auraRepairTicks[0] += 1; }],
    ['auraAccMult', (sim) => { sim.state.auraAccMult[0] -= 1; }],
  ];

  for (const [name, flip] of flips) {
    it(`hash covers ${name}`, () => {
      const { sim, s } = fwWorld(true);
      expect(sim.fieldWorksLive).toBe(true);
      const before = sim.hash();
      flip(sim, s);
      expect(sim.hash()).not.toBe(before);
    });
  }

  it('a world with only neutral, complete structures is not FW-live, and folds no FW word', () => {
    const { sim, s } = fwWorld(false);
    expect(sim.fieldWorksLive).toBe(false);
    const before = sim.hash();
    // Touch every array in the block: none of it is folded, so nothing moves.
    for (const [, flip] of flips) flip(sim, s);
    expect(sim.hash()).toBe(before);
  });

  it('spawn initialises the per-unit FW columns: buildSite -1, aura 0, accuracy multiplier ONE', () => {
    const { sim } = fwWorld(true);
    expect(sim.state.buildSite[0]).toBe(-1);
    expect(sim.state.auraHealRate[0]).toBe(0);
    expect(sim.state.auraHealCap[0]).toBe(0);
    expect(sim.state.auraCompAt[0]).toBe(0);
    expect(sim.state.auraRepairTicks[0]).toBe(0);
    expect(sim.state.auraAccMult[0]).toBe(65536); // ONE
    expect(sim.works.structure[0]).toBe(-1);
  });

  it('every raised structure has progress ONE', () => {
    const { sim, s } = fwWorld(false);
    expect(sim.structures.progress[s]).toBe(65536);
    expect(sim.structures.owner[s]).toBe(-1);
  });

  it('each FW writer sets fwLive: an owned addStructure, a sub-ONE progress, setStructureOwner', () => {
    const mk = (): { sim: Sim; ti: number } => {
      const sim = new Sim({ seed: 1, width: 24, height: 12, capacity: 4 });
      return { sim, ti: sim.addStructureType(NEUTRAL) };
    };
    const a = mk();
    a.sim.addStructure(a.ti, [30]);
    expect(a.sim.fieldWorksLive).toBe(false);
    a.sim.addStructure(a.ti, [40], { owner: 0 });
    expect(a.sim.fieldWorksLive).toBe(true);

    const b = mk();
    b.sim.addStructure(b.ti, [30], { progress: 65535 });
    expect(b.sim.fieldWorksLive).toBe(true);

    const c = mk();
    const cs = c.sim.addStructure(c.ti, [30]);
    c.sim.setStructureOwner(cs, -1);
    expect(c.sim.fieldWorksLive).toBe(false);
    c.sim.setStructureOwner(cs, 1);
    expect(c.sim.fieldWorksLive).toBe(true);
    expect(c.sim.structures.owner[cs]).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// WOUNDED_WORLD_PIN (GH-707 Task 7): a NEW pin, not a moved one. Every other replay in this file
// registers no wound type, so the deferred `woundLive` block (and `removed`, folded inside it)
// is outside all of them; this is the replay that sees it. A 600-tick fight with test-only
// types: two side-0 squads that shed wounded (chance 0.6, bleed 8 s), a two-man stretcher medic,
// an aid post of side 0 (admit 2 tiles, treat 5 s); against them an enemy squad that also sheds
// and two heavy rifle sections (damage 45).
// The scenario must reach a fall, a bleed-out, a treatment, a carry, an admission and a rejoin;
// the test asserts each happened, so a change that quietly stops one of them fails here and not
// only on the number.

function woundedWorld(seed: number, squad: UnitTypeJson = WW_SQUAD): { hash: number; seen: Record<string, number> } {
  const sim = woundedSetup(seed, squad);
  const seen: Record<string, number> = {};
  for (let i = 0; i < 600; i++) {
    for (const e of sim.tick()) {
      if (e.kind.startsWith('wound') || e.kind === 'bledOut') seen[e.kind] = (seen[e.kind] ?? 0) + 1;
    }
  }
  return { hash: sim.hash(), seen };
}

// WOUNDED_WORLD_PIN: born 2026-10-22 (GH-707 Task 7), read from the first run. It moves when a
// wound rule or a wound column's fold changes; say why in the commit that moves it.
// 2026-10-25: Vehicle avoidance (GH-421 Stage 2): the columns sepWait and sepLast join the hash; with
// their hashArray lines removed the world reads 1774950105 exactly (no unit here declares a footprint).
// Was 1774950105.
// GH-3158 (the lead, 24 Dec 2026): a medic drags a fallen man out of the fire before treating him. This world has drags,
// and in one the man goes down where the medic is later pinned and killed: one man fewer treated and admitted, one more
// bled out, and nobody rejoins a squad (the admitted-and-rejoined path is evac-rejoin.test.ts's and aid's own specs').
// With the drag switched off this world reads 3748305113 and the old counts exactly.
// GH-3158 (the lead, "Yes, walk up"): he walks right up before he takes hold. The counts do not move; with
// DRAG_HOLD_REACH_SQ back at the treat reach the world reads 3694508216.
// GH-3158: he kneels DRAG_KNEEL_TICKS (8) before he drags. Was 2241652173 (5 bled out, 1 treated). The first drag
// ends 8 ticks later, and later in this fight the medic is no longer caught and pinned where he was: he treats four.
// GH-3158: the walk up goes straight at the man, not down the flow field (which can lead round a wall and out of the
// treat reach). Was 102094713 (2 bled out, 4 treated): one walk differs by a few ticks and the medic is caught again.
// That is this seed, not the rule: over 400 seeds the two walks bleed out 1307 and 1306.
// GH-3158 (the lead, 25 Dec 2026): a medic under fire more than a tile off treats from where he is. Was 3295791090 (5 bled out, 1
// treated, which DRAG_FIRE_REACH_SQ out of the way reads again): the medic is no longer drawn into the fire and pinned.
const WOUNDED_WORLD_PIN = 3986053907;

describe('determinism of a wounded world (600-tick replay, GH-707)', () => {
  it('two runs from the seed agree, and the run falls, bleeds, treats, carries, admits and discharges', () => {
    const a = woundedWorld(WW_SEED);
    const b = woundedWorld(WW_SEED);
    expect(b.hash).toBe(a.hash);
    expect(b.seen).toEqual(a.seen);
    // Read off the run: 6 falls, 2 bled out, 4 treated, carried in, admitted and discharged as evacuated.
    expect(a.seen).toEqual({ woundedDown: 6, bledOut: 2, woundStabilised: 4, woundAdmitted: 4, woundEvacuated: 4 });
  });

  it('the pinned hash', () => {
    expect(woundedWorld(WW_SEED).hash).toBe(WOUNDED_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// SPLASH_WOUNDED_PIN (GH-2973): a NEW pin, not a moved one. No other replay in this file lands a round's splash on men who can be
// wounded (`splash-wounded-world.test-helper.ts` says why each one misses), so which entities such a splash reaches was pinned by
// nothing: a change to it moved no golden. This 1,200-tick world reaches it with each kind of round: an RPG's direct hit, a loitering
// munition's strike and a cluster burst each drop men as wounded bodies, and that same round's splash kills some of them on the tick
// they fell. The test asserts each of those happened, by weapon, so a change that quietly stops one fails here and not only on the
// number. GH-2946 (men a round wounds survive that same round) moved this pin on purpose, and its expected counts with it.

// SPLASH_WOUNDED_PIN: born 2026-12-22 (GH-2973) at 653253902, read from the first run of 1,200 ticks. It moves when what a splash reaches changes, or a wound
// rule; say why in the commit that moves it. MOVED 2026-12-22 (GH-2946, the lead's ruling of 22 Dec: men a round wounds survive that same round) to
// 1730017319: the rocket's hit, the drone's strike and the cluster's burst no longer kill the men they drop on the tick they fall, so the
// replay forks from the first such round (the rocket's, tick 241). The three counts below went from 1, 4 and 2 same-round kills to none.
// MOVED 2027-01-01 (GH-3507, the lead's ruling of 1 Jan: faster missiles) to 2251518611: a shoulder-fired rocket flies at 8 tiles a second, 6 before, so each lands nine ticks sooner.
const SPLASH_WOUNDED_PIN = 2251518611;

describe('determinism of a splash on men who can be wounded (1,200-tick replay, GH-2973)', () => {
  it('two runs from the seed agree, and every kind of round drops men whom its own splash then reaches', () => {
    const a = splashWoundedWorld(SPLASH_WOUNDED_SEED);
    const b = splashWoundedWorld(SPLASH_WOUNDED_SEED);
    expect(b).toEqual(a);
    // Read off the first run. Down, by what dropped them: the RPG team (id 3) 2, the cluster gun (4) 2, the drone (5) 4.
    expect(a.downBy).toEqual({ '3': 2, '4': 2, '5': 4 });
    // The last man each drops, by tick: the cluster's burst lands at 813, so the run leaves 387 ticks of margin past it for a
    // change that only delays a round. Past that margin, re-scan the seed (the helper says how) rather than loosen a count.
    expect(a.lastDown).toEqual({ '3': 734, '4': 813, '5': 185 });
    // Killed by a splash on the tick they fell, by whose. Before GH-2946: the rocket's own hit 1, the drone's strike 4, and 2 by a later
    // bomblet of the burst that dropped them. Now none: a round's splash, a kamikaze's and a whole salvo of bomblets are bounded to the men
    // who stood there before the round (each mutation of those bounds turns this red). This is the path.
    expect(a.sameTickSplash).toEqual({});
    expect(a.otherShooterSplash).toBe(0); // and no other shooter's round lands on the very tick a man fell
    // A later round still reaches a body: 6 of the 8 men dropped are killed by a splash on a later tick (the shooters keep firing at
    // the squads); the other 2 are not killed by a splash. Before GH-2946 it was 1 later kill, the other 7 having died the tick they fell.
    expect(a.laterSplash).toBe(6);
    expect(a.earlierBody).toBe('splash sw_rocket');
  });

  it('the pinned hash', () => {
    expect(splashWoundedWorld(SPLASH_WOUNDED_SEED).hash).toBe(SPLASH_WOUNDED_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// GATE_WORLD_PIN (GH-1438 E1): a NEW pin, not a moved one. No other replay in this file raises a
// structure with a `gate` block, so the deferred `gateLive` block (the three gate columns) is outside
// all of them; this is the replay that sees it. The world is `gate-world.test-helper.ts`'s, 1400 ticks:
// two families press a shut gate, a KDF squad walks up and it swings open, the families walk through,
// the squad walks off and it shuts behind them; a third family presses it, and the squad comes back
// and lets it through. The test asserts the two openings and two closings on their ticks, so a change
// that quietly stops a swing fails here and not only on the number.

function gateWorldRun(swingS = 2): { hash: number; events: string[] } {
  const w = gateWorld(swingS);
  const events: string[] = [];
  for (let t = 0; t < GATE_WORLD_TICKS; t++) {
    w.drive(t);
    for (const e of w.sim.tick()) if (e.kind === 'gateOpened' || e.kind === 'gateClosed') events.push(`${e.kind}@${e.tick}`);
  }
  return { hash: w.sim.hash(), events };
}

// GATE_WORLD_PIN: born 2026-11-18 (GH-1438 E1), read from the first run. It moves when a gate rule
// or a gate column's fold changes; say why in the commit that moves it. With `swing_s` 3 in the
// fixture (the falsification) the run reads a different number and the swings land elsewhere.
const GATE_WORLD_PIN = 3233682323;

describe('determinism of a gate world (1400-tick replay, GH-1438 E1)', () => {
  it('two runs from the seed agree, and the gate opens and shuts twice on its ticks', () => {
    const a = gateWorldRun();
    const b = gateWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(b.events).toEqual(a.events);
    expect(a.events).toEqual(['gateOpened@201', 'gateClosed@405', 'gateOpened@1067', 'gateClosed@1201']);
  });

  it('the pinned hash', () => {
    expect(gateWorldRun().hash).toBe(GATE_WORLD_PIN);
  });

  it('a gate world is the only one in this file whose gate block is live', () => {
    const w = gateWorld();
    runGateWorld(w, 1);
    expect(internals(w.sim).gateLive).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// CIV_FIRE_WORLD_PIN (GH-1438 E6): a NEW pin, not a moved one. No other replay in this file flags a shooter
// `fires_on_civilians`, so the deferred `civFireLive` block (the `civFire` column) is outside all of them; this is the
// replay that sees it. The world is `civ-fire-world.test-helper.ts`'s, 600 ticks: cell A is flagged at tick 40 and
// shoots the three civilians down, nearest first; at tick 300 a KDF squad walks into both cells' reach and dies there.
// The test asserts who fell to whom and when, so a change that quietly stops the fire fails here and not only on the number.

function civFireWorldRun(flagAt = CIV_FIRE_FLAG_TICK): { hash: number; downs: string[] } {
  const w = civFireWorld(false);
  const downs: string[] = [];
  for (let t = 0; t < CIV_FIRE_WORLD_TICKS; t++) {
    w.drive(t);
    if (t === flagAt) w.sim.setCivFire(w.cellA);
    for (const e of w.sim.tick()) if (e.kind === 'woundedDown' || e.kind === 'destroyed') downs.push(`${e.kind}:${e.entity}@${e.tick}`);
  }
  return { hash: w.sim.hash(), downs };
}

// CIV_FIRE_WORLD_PIN: born 2026-11-19 (GH-1438 E6), read from the first run. It moves when the civilian-fire rule or
// the `civFire` fold changes; say why in the commit that moves it. With the flag set at tick 41 instead of 40 (the
// falsification) the run reads a different number.
const CIV_FIRE_WORLD_PIN = 1843365804;

describe('determinism of a fires-on-civilians world (600-tick replay, GH-1438 E6)', () => {
  it('two runs from the seed agree, and the crowd falls to cell A, then the KDF squad to both cells', () => {
    const a = civFireWorldRun();
    const b = civFireWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(b.downs).toEqual(a.downs);
    expect(a.downs).toEqual(['woundedDown:3@44', 'woundedDown:4@60', 'woundedDown:5@72', 'destroyed:2@529']);
  });

  it('the pinned hash', () => {
    expect(civFireWorldRun().hash).toBe(CIV_FIRE_WORLD_PIN);
  });

  it('a fires-on-civilians world is the only one in this file whose civFire block is live', () => {
    const w = civFireWorld();
    for (let t = 0; t <= CIV_FIRE_FLAG_TICK; t++) {
      w.drive(t);
      w.sim.tick();
    }
    expect(internals(w.sim).civFireLive).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// FORMATION_WORLD_PIN (GH-859 P1a Task 4): a NEW pin, not a moved one. No other replay in this file
// orders a formation, so the deferred `fmLive` block (the group table and the three per-unit
// columns) is outside all of them; this is the replay that sees it. A 600-tick fight (1000 since P1b Task 5) with the three
// SHIPPED data/formations files and test-local unit types: side 0 orders a Column (tick 0), an
// Attack attack-move (40) and an Ambush ring about (40,24) (80), and re-orders one Column member
// plainly mid-march (60); a side-1 Column walks into the ring (150). The test asserts each thing
// happened, so a change that quietly stops one of them fails here and not only on the number.

interface FormationWorldFacts {
  hash: number;
  seen: Record<string, number>;
  groups: string;
  members: string;
  ringFacing: string;
  sprungBy: number;
  /** Checkpoints of the Column, Attack, Ambush and side-1 Column rows, read at tick 151. */
  legs: string;
  /** Every `formationReleased`, as `tick:group:leg/legs`. */
  released: string;
  /** The tick the Column's first member waited at its first checkpoint (fgAtCp first above 0). */
  columnFirstArrival: number;
  /** The Column's pace, and the id that sets it, read at tick 61. */
  columnPace: number;
  columnSetter: number;
  /** Every `formationContact`, as `tick:group:entity:drill` (GH-859 P1b Task 4). */
  contacts: string;
  /** The four rows' states after tick 600 (Column, Attack, Ambush, side-1 Column): the P1b Task 4 reading, unchanged. */
  endStates: string;
  /** The same four rows after the last tick (GH-859 P1b Task 5: the world runs 1000). */
  finalStates: string;
  /** Every `formationCall`, as `tick:group:entity:call` (GH-859 P1b Task 5). */
  calls: string;
  /** The ids that were ever on duty OUT (2) and ever RETURN (3), read each tick, ascending. */
  outSeen: string;
  returnSeen: string;
  /** Every `woundedDown`, as `tick:parent`. */
  casualties: string;
  /** At the last tick: members still away (the Attack's row and the Column's), and every duty read back to NONE. */
  awayAtEnd: string;
  /** Every tick of the run where a row's fgAtCp or fgAway disagreed with a recount of its members' duties (must be empty). */
  censusBad: string[];
  /** How many (tick, row) pairs the census compared with a non-zero counter, so it cannot pass by comparing zeros alone. */
  censusLive: number;
}

/**
 * GH-859 P1b final review M-1: the exact census. For every group row, `fgAtCp` is the number of members on duty WAIT
 * (1) and `fgAway` the number on OUT (2) or RETURN (3), recounted from the per-unit columns. Returns one message per
 * row that disagrees, and the number of rows whose counters were non-zero.
 */
function formationCensus(sim: Sim, tick: number): { bad: string[]; live: number } {
  const p = internals(sim);
  const group = p.fmGroup as Int16Array;
  const duty = p.fmDuty as Uint8Array;
  const atCp = p.fgAtCp as Uint16Array;
  const away = p.fgAway as Uint16Array;
  const wait = new Uint16Array(atCp.length);
  const gone = new Uint16Array(atCp.length);
  for (let i = 0; i < sim.entityCount; i++) {
    const g = group[i];
    if (g < 0) continue;
    if (duty[i] === 1) wait[g]++;
    else if (duty[i] === 2 || duty[i] === 3) gone[g]++;
  }
  const bad: string[] = [];
  let live = 0;
  for (let g = 0; g < atCp.length; g++) {
    if (atCp[g] !== wait[g]) bad.push(`${tick}:${g}:atCp ${atCp[g]} != ${wait[g]}`);
    if (away[g] !== gone[g]) bad.push(`${tick}:${g}:away ${away[g]} != ${gone[g]}`);
    if (atCp[g] > 0 || away[g] > 0) live++;
  }
  return { bad, live };
}
function formationWorld(seed: number): FormationWorldFacts {
  const { sim, ids } = formationSetup(seed);
  const atCp = internals(sim).fgAtCp as Uint16Array;
  const seen: Record<string, number> = {};
  const released: string[] = [];
  const contacts: string[] = [];
  let groups = '';
  let members = '';
  let ringFacing = '';
  let sprungBy = -1;
  let legs = '';
  let columnFirstArrival = -1;
  let columnPace = -1;
  let columnSetter = -2;
  const calls: string[] = [];
  const casualties: string[] = [];
  const out = new Set<number>();
  const ret = new Set<number>();
  let endStates = '';
  const censusBad: string[] = [];
  let censusLive = 0;
  const rowStates = (): string => [ids.col[0], ids.atk[0], ids.amb[0], ids.foe[0]].map((i) => sim.formationStateOfGroup(sim.formationGroupOf(i))).join(',');
  for (let t = 0; t < 1000; t++) {
    formationDrive(sim, t, ids);
    for (const e of sim.tick()) {
      if (e.kind === 'formationSprung' || e.kind === 'ambushSprung') seen[e.kind] = (seen[e.kind] ?? 0) + 1;
      if (e.kind === 'formationSprung') sprungBy = e.entity;
      if (e.kind === 'formationReleased') released.push(`${e.tick}:${e.group}:${e.leg}/${e.legs}`);
      if (e.kind === 'formationContact') contacts.push(`${e.tick}:${e.group}:${e.entity}:${e.drill}`);
      if (e.kind === 'formationCall') calls.push(`${e.tick}:${e.group}:${e.entity}:${e.call}`);
      if (e.kind === 'woundedDown') casualties.push(`${e.tick}:${e.parent}`);
    }
    const census = formationCensus(sim, t);
    censusBad.push(...census.bad);
    censusLive += census.live;
    for (let i = 0; i < sim.entityCount; i++) {
      const d = sim.formationDutyOf(i);
      if (d === 2) out.add(i);
      if (d === 3) ret.add(i);
    }
    if (t === 599) endStates = rowStates();
    if (columnFirstArrival < 0 && atCp[0] > 0) columnFirstArrival = t;
    if (t === 61) {
      columnPace = sim.formationPaceOfGroup(0);
      columnSetter = sim.formationPaceSetterOf(0);
    }
    if (t === 59) members += `${sim.formationMembersOfGroup(0)}`; // before the re-order
    if (t === 61) members += `>${sim.formationMembersOfGroup(0)}`; // after: one left by order
    if (t === 151) {
      groups = [ids.col[0], ids.atk[0], ids.amb[0], ids.foe[0]].map((i) => sim.formationGroupOf(i)).join(',');
      legs = [ids.col[0], ids.atk[0], ids.amb[0], ids.foe[0]].map((i) => sim.formationLegsOfGroup(sim.formationGroupOf(i))).join(',');
    }
    if (t === 380) ringFacing = ids.amb.map((i) => sim.state.facing[i]).join(',');
  }
  const asc = (s: Set<number>): string => Array.from(s).sort((a, b) => a - b).join(',');
  const awayAtEnd = [0, 1, 2, 3].map((g) => `${(internals(sim).fgAway as Uint16Array)[g]}`).join(',') + ' ' + Array.from({ length: sim.entityCount }, (_, i) => sim.formationDutyOf(i)).filter((d) => d !== 0).length;
  return {
    hash: sim.hash(), seen, groups, members, ringFacing, sprungBy, legs, released: released.join(' '), columnFirstArrival, columnPace, columnSetter, contacts: contacts.join(' '),
    endStates, finalStates: rowStates(), calls: calls.join(' '), outSeen: asc(out), returnSeen: asc(ret), casualties: casualties.join(' '), awayAtEnd, censusBad, censusLive,
  };
}

// FORMATION_WORLD_PIN: born 2026-10-28 (GH-859 P1a), read from the first run. It moves when a
// formation rule, column or fold changes, and with the three files' JSON; say why in the commit
// that moves it. P1b re-pins it (march, calls and its columns join the world).
// Re-pinned 2026-10-28, same day, before the branch left the worktree (sim-guard review S1): the
// ring-spring pass moved to BEFORE stepCombat, so a ring found by fire opens fire one tick after the
// hit and not two, and the fight the side-1 riflemen start in this replay runs a tick earlier from the
// spring on. Scouting ticks re-read on the new code: first ring member set at 196, last at 344, group
// found at 404 (snapshot-witness.test.ts reads the same three numbers, unchanged: the spring happens
// at the top of the tick after, which is what moved). Was 3331466982.
// Re-pinned 2026-10-30 (GH-859 P1b Task 2): this world is `fmLive`, so hash() now folds the P1b marker word
// 0x464d0002 and fourteen columns after the P1a block. Every one of them holds its empty value at every tick of
// the 600 (formation-state.test.ts asserts that), so the move is the marker and the zeros and nothing else:
// with the P1b hash lines removed the same run reads 2129900778 again. Was 2129900778.
// Re-pinned 2026-10-30 (GH-859 P1b Task 3, the march). The world marches now: checkpoints every eight steps of the
// route (legs 2,3,1,2), dresses (four of the Column's five wait at checkpoint 1 from tick 142 and are released by the
// clock at 202; the Attack and the side-1 Column are released on the tick after their last arrival), a pace cap
// (the Column's slow mortar, id 19, sets 2293 raw a tick), the final reservation, the travel facing, the shipped
// Ambush with `legs: false`, and a sweeping Attack (wpSweep). The world itself changed in two ways: the Column
// gained the slow mortar (spawned last, so no P1a id moved) and the Attack order carries `sweep: true`. Every
// P1a world fact was re-read on the new code: groups '0,1,2,16', ringFacing '16384,57344,32768,24576,8192,49152',
// seen {formationSprung: 1} and sprungBy 10 are UNCHANGED; members '5>4' became '6>5' (the extra Column member);
// the fork witness's scouting ticks [196, 344, 404] became [196, 344, 445] (the ring is found 41 ticks later).
// Was 16150840.
// Re-pinned 2026-10-30 (GH-859 P1b Task 4, contact and the drills). The world makes contact twice. The side-1 Column,
// ordered at 150, opens fire on the ring from 444 (the first member to shoot, id 16, reports its target) and HALTS: every
// member stopped with an empty queue, state 3, the vehicles' rest facing toward the fire; the ring is found by that
// fire on the same tick and springs as before. The Attack, sweeping up the map, meets the side-1 riflemen near
// (38.5, 16.5) at tick 541 (id 6) and PRESSES: state 3, dressing over, pace and queues kept. Both groups read state 3
// at the end of the 600 ticks, and the three drill columns (fgQuiet fgCallX fgCallY) are written for the first time:
// a group in contact counts the quiet clock and records the call point. The mark of the ring now also carries the
// call bit (the ring has a contact-call aircraft element and the fire came from inside the call radius): 3, not 1,
// at the cut after tick 444. Every earlier world fact is UNCHANGED: groups, members, legs, ringFacing, seen, sprungBy,
// the Column's pace and first arrival, and all four releases. No post was added: the world already holds the
// contacts the task asks for. Was 332225713.
// Re-pinned 2026-10-30 (GH-859 P1b Task 5, the calls). The world gains the units that answer them and runs 1000 ticks
// (the aircraft come home from tick 910). A strike helicopter and a spot drone join the Attack, a medic and an ambulance
// join the Column (all spawned after the slow mortar, ids 20..23, so no earlier id moves), the Column's riflemen carry
// wound content (a four-man squad with a certain fall and a test-local wounded body), and at tick 180 a stray round with
// no shooter drops one man of the Column's second squad. Then: the medic (id 22) is called, goes OUT, treats and carries
// the man to the ambulance and is back on its march by 425 (casualty call 180, return 346); the Attack's helicopter
// reports the contact itself at 510 (the fire it opened on the side-1 riflemen near (40.5, 16.5), 31 ticks before the
// tank did) and the helicopter and drone sortie at 511 (strike, spot); the side-1 riflemen die by 711; quiet for ten
// seconds, both are sent home at 910 and are back on duty NONE by 966. Four columns are written for the first time
// (fmHomeX fmHomeY fgAway fgCalled), duty OUT and RETURN occur, and FM_CASUALTY_TICK is a world fact. World facts re-read
// on the new code: UNCHANGED groups '0,1,2,16', ringFacing, seen {formationSprung: 1}, sprungBy 10, legs '2,3,1,2', the
// Column's pace 2293 set by id 19, the side-1 Column's contact (444:16:16:1) and release (351), and the four row states
// after tick 600 ('1,3,4,3'). CHANGED: members '6>5' -> '8>7' (the medic and the ambulance), the Column's first arrival
// 142 -> 57 (the ambulance is a fast vehicle that reaches checkpoint 1 first), the releases '202:0:1/2 237:1:1/3 351:16:1/2
// 415:1:2/3' -> '117:0:1/2 169:1:1/3 277:1:2/3 351:16:1/2' (the Column is released by the clock at 117, the Attack, whose
// aircraft are exempt from the pace and arrive first, sooner), and the Attack's contact '541:1:6:2' -> '510:1:20:2'.
// The fork witness's scouting ticks [196, 344, 445] are UNCHANGED. Was 39544183.
// Re-pinned 2026-10-30 (GH-859 P1b Task 5, fix round 1). A call that finds no member it could ever send now latches
// fgCalled = 2 ("nobody to call") on its row, so a group in contact with no aircraft is scanned once and not on every
// exchange of fire: the Column (a medic and an ambulance, no aircraft), the ring and the side-1 Column read 2 where they
// read 0. Nothing else in the world moved: every world fact above (groups, members, ringFacing, seen, sprungBy, legs,
// the releases, first arrival, pace, the contacts, the calls, the casualty, the duties seen, the row states after tick
// 600 and after the last) was re-read on the new code and is UNCHANGED, and so are the fork witness's scouting ticks.
// The halt change (an answering aircraft loses its queue) reaches no unit of this world: no halt row holds an aircraft.
// Was 3138870583.
// Re-pinned 2026-10-31 (GH-859 P1c). The Attack lost its march pace (data/formations/attack.json, pace none): its members walk at
// their own speeds between 8-tile checkpoints, so the world's Attack ring reaches the post sooner, its first contact is the second tank
// (id 6) at 451 and not the helicopter at 510, its aircraft sortie at 452 (was 511) and are sent home at 945 (was 910).
// The groups, members, ringFacing, seen, sprungBy, legs, the Column's pace and first arrival, the releases, the casualty, the
// duties seen and the row states are all re-read UNCHANGED; the golden canaries do not move.
// Was 762031029.
// Re-pinned 2026-11-01 (GH-859, the Attack leaves its aircraft out). The shipped attack.json now has `exclude: [aircraft]`, and the world
// changed with it: the heli and drone are still ordered with the Attack as it WAS (`attackHoldingAir`, group row 1, so the contact
// call, the sortie at 452 and the return at 945 are read exactly as before), and a fourth group is ordered with the SHIPPED
// Attack at tick 90: two unarmed squads that form and a drone that is left out (ids 24..26, spawned last), which flies the plain order
// in no group. The extra types and units, the fourth formation type (`attack_air`, index 3, which the old Attack group's fgType now
// reads) and the fourth group row are the whole move: groups, members, ringFacing, legs, the Column's pace and first arrival, the
// contacts, the calls, the casualty and the duties seen are re-read UNCHANGED; only 'released' gains the new group's release.
// Was 2297075074.
// Re-pinned 2026-11-01 (GH-859, lead: the Attack ships with `legs: false`). The Attack as it was (`attack_air`) keeps its checkpoints in this
// world, so the contact, call and return facts hold; the fourth group, ordered with the SHIPPED Attack, now goes straight to its slots
// (no checkpoint, no dress, no release at 278). Re-read UNCHANGED: groups, members, ringFacing, legs, the Column's pace and first
// arrival, the contacts, the calls, the casualty, the duties seen. Was 2674420450.
const FORMATION_WORLD_PIN = 1398138626;

describe('determinism of a formation world (1000-tick replay, GH-859 P1a, extended in P1b)', () => {
  it('two runs agree, and the run forms three groups, loses one member by order, rings up and springs once', () => {
    const a = formationWorld(FM_SEED);
    const b = formationWorld(FM_SEED);
    expect(b).toEqual(a);
    // rows 0, 1, 2 on side 0 (column, attack, ambush), row 16 the first on side 1
    expect(a.groups).toBe('0,1,2,16');
    // the Column had six members (the slow mortar spawned last); the plain move at tick 60 took one out
    // (P1b Task 5: the medic and the ambulance joined the Column; it was '6>5')
    expect(a.members).toBe('8>7');
    // every ring member at its inward eighth-turn at tick 380 (the ring is set, the enemy not yet in): armour at
    // (40,21) south, armour at (38,26) north-east, mortar at (43,25) west, rifles at (42,22) south-west, (36,22) on the
    // cover tile south-east, and (40,27) north
    expect(a.ringFacing).toBe('16384,57344,32768,24576,8192,49152');
    // one group spring, set off by the first armour to be fired on (id 10: five column, five attack, then the ring).
    // The side-1 riflemen find the ring by fire before anyone walks into a member's radius, so no member springs
    // alone: `ambushSprung` is absent, which is the point of a ring that springs together.
    expect(a.seen).toEqual({ formationSprung: 1 });
    expect(a.sprungBy).toBe(10);
  });

  it('every tick, each row\'s fgAtCp and fgAway equal a recount of its members\' duties (GH-859 P1b final review M-1)', () => {
    const a = formationWorld(FM_SEED);
    expect(a.censusBad).toEqual([]);
    // The census saw counters above zero on many ticks (waits at checkpoints, sorties and a rescue), not zeros alone.
    expect(a.censusLive).toBeGreaterThan(500);
  });

  it('marches: the checkpoints, the pace and the dresses are the ones the world is built to show (GH-859 P1b)', () => {
    const a = formationWorld(FM_SEED);
    // Column 14 steps (checkpoints at steps 8 and 14), Attack 18 steps to three, the ring `legs: false` (one), the
    // side-1 Column 12 steps to two
    expect(a.legs).toBe('2,3,1,2');
    // The Column's slow mortar (id 19: five column, five attack, six ring, three foes, then it) sets the pace:
    // 0.7 tiles a second is 2293 raw a tick, against the rifles' 2949.
    expect(a.columnPace).toBe(2293);
    expect(a.columnSetter).toBe(19);
    // Four of the Column's five wait at checkpoint 1 from tick 142 and the mortar is three tiles behind: the dress
    // is released by the clock, dress_s = 60 ticks after the first arrival (tick 202). The Attack and the side-1
    // Column are whole at their checkpoints, and are released on the tick after the last arrival.
    // Re-read on P1b Task 5's world (the Column gained an ambulance, a fast vehicle with the shortest way to checkpoint 1,
    // and a medic): the first arrival is tick 57 (was 142) and the Column is released by the clock, 60 ticks later, at 117
    // (was 202); the Attack (whose aircraft were exempt from the pace; since P1c it has no pace at all, and these two releases read the same) is whole at its checkpoints sooner (169 and 277; was
    // 237 and 415); the side-1 Column's release is unchanged.
    expect(a.columnFirstArrival).toBe(57);
    // GH-859: the fourth group (the shipped Attack's two squads, ordered at tick 90) has no checkpoint, so it is released nowhere here;
    // the other three are as they were.
    expect(a.released).toBe('117:0:1/2 169:1:1/3 277:1:2/3 351:16:1/2');
  });

  it('makes contact twice: the side-1 Column halts and the Attack presses (GH-859 P1b Task 4)', () => {
    const a = formationWorld(FM_SEED);
    // tick:group:entity:drill. Row 16 (the side-1 Column, drill halt = 1) at 444 by its first rifleman, id 16 (five
    // column, five attack, six ring, then the foe riflemen 16..18); row 1 (the Attack, drill press = 2) at 541 by id 6,
    // the second tank, on the side-1 riflemen near (38.5, 16.5).
    // Task 5: the Attack's strike helicopter (id 20, an aircraft that outruns the pace) opened fire first, at 510 and not 541.
    // P1c: with no pace the Attack's ground members arrive sooner, and the second tank (id 6) fires first again, at 451.
    expect(a.contacts).toBe('444:16:16:1 451:1:6:2');
    // Column marching still (its last leg done, nothing hit it), Attack in contact, ring sprung, side-1 Column in contact
    expect(a.endStates).toBe('1,3,4,3');
  });

  it('calls: the Column\'s medic answers a man going down, the Attack\'s aircraft sortie and come home (GH-859 P1b Task 5)', () => {
    const a = formationWorld(FM_SEED);
    // tick:group:entity:call. The Column (row 0): the medic, id 22, is called at 180 for the man who fell then and is
    // back on its march by 346. The Attack (row 1): the strike helicopter (20) and the spot drone (21) sortie at 452, the
    // tick after their contact at 451 (P1c: was 511 and 510), and are sent home at 945 (was 910), ten quiet seconds after the last fire.
    expect(a.calls).toBe('180:0:22:casualty 346:0:22:return 452:1:20:strike 452:1:21:spot 945:1:20:return 945:1:21:return');
    // one man fell: the Column's second squad (id 2)
    expect(a.casualties).toBe('180:2');
    // duty OUT and RETURN were each seen on exactly the three answerers and nobody else
    expect(a.outSeen).toBe('20,21,22');
    expect(a.returnSeen).toBe('20,21,22');
    // after the 600th tick the four rows read as before; after the last the side-1 Column is gone (the riflemen died before the end)
    // and the others are as they were: the Column marching, the Attack in contact, the ring sprung
    expect(a.endStates).toBe('1,3,4,3');
    expect(a.finalStates).toBe('1,3,4,0');
    // everyone is home: no member away in any of the four rows, and no member on a duty at all
    // P1c: the Attack's aircraft are sent home at 945 (was 910) and are still flying home when the 1000 ticks end: row 1 has the
    // helicopter and the drone away (2), both on a duty (RETURN). Every other row is home. The sorties' arrival is pinned in
    // formation-calls.test.ts ('on arrival the helicopter is back on duty NONE').
    expect(a.awayAtEnd).toBe('0,2,0,0 2');
  });

  it('the pinned hash', () => {
    expect(formationWorld(FM_SEED).hash).toBe(FORMATION_WORLD_PIN);
  });

  it('the shipped Attack leaves its aircraft out: the little group\'s two squads form, its drone flies the plain order in no group (GH-859)', () => {
    const { sim, ids } = formationSetup(FM_SEED);
    const p = internals(sim);
    const fmGroup = p.fmGroup as Int8Array;
    const moving = p.moving as Uint8Array;
    const attackMove = p.attackMove as Uint8Array;
    const wpCount = p.wpCount as Uint8Array;
    for (let t = 0; t <= 91; t++) {
      formationDrive(sim, t, ids);
      sim.tick();
    }
    const [sqA, sqB, drone] = ids.lean;
    // the two squads are members of one new group (the fourth row of side 0, after the Column, the Attack and the ring)
    expect(fmGroup[sqA]).toBe(3);
    expect(fmGroup[sqB]).toBe(3);
    // the drone is in no group, queues no checkpoint, and is under the same attack-move order, straight to its plain slot
    expect(fmGroup[drone]).toBe(-1);
    expect(wpCount[drone]).toBe(0);
    expect([moving[drone], attackMove[drone]]).toEqual([1, 1]);
    expect(wpCount[sqA]).toBe(0); // the Attack ships without checkpoints (lead, 1 Nov): its members go straight to the slots
    // and it holds no formation duty at the end of the run
    expect(sim.formationDutyOf(drone)).toBe(0);
  });

  it('given 200 more ticks than the pin, the Attack\'s aircraft are home: no member away, no duty held (GH-859 P1c)', () => {
    // The pin is hashed at tick 1000, where the Attack's helicopter and drone are still flying home (awayAtEnd '0,2,0,0 2'),
    // so "everyone is home" is no longer a fact of the pinned run. This reads the same world 200 ticks on. The driver has no
    // branch after tick 180, so running past the pin's end changes nothing but the clock.
    const { sim, ids } = formationSetup(FM_SEED);
    const away = internals(sim).fgAway as Uint16Array;
    let awayAt1000 = '';
    let dutyAt1000 = -1;
    const dutyCount = (): number => Array.from({ length: sim.entityCount }, (_, i) => sim.formationDutyOf(i)).filter((d) => d !== 0).length;
    for (let t = 0; t < 1200; t++) {
      formationDrive(sim, t, ids);
      sim.tick();
      if (t === 999) {
        awayAt1000 = [0, 1, 2, 3].map((g) => `${away[g]}`).join(',');
        dutyAt1000 = dutyCount();
      }
    }
    // control: at the pin's tick the two aircraft are still away, on RETURN, so the test below can fail
    expect(awayAt1000).toBe('0,2,0,0');
    expect(dutyAt1000).toBe(2);
    // at 1200: every row has nobody away, and no entity holds a duty
    expect([0, 1, 2, 3].map((g) => `${away[g]}`).join(',')).toBe('0,0,0,0');
    expect(dutyCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// FORWARD_LINE_PIN (GH-277 forward camp): a NEW pin, not a moved one. No other replay in this file raises a
// production work, so the appended-lines tail of `economyHash` (folded only once a work has opened a line) is outside
// all of them; this is the replay that sees it. A 500-tick mission: an engineer raises a test production work (roles
// ['infantry'], build_time_mult 1.5) beside the authored camp, which completes at 136 and opens the second line; a squad
// is built on the camp's line at 3, then at 250 a squad (named, forward), a tank (named: refused, off that line's menu)
// and a tank (unnamed, the camp's line); a rally, two more squads and a cancel on the forward line.
// The test asserts each happened, so a change that quietly stops one of them fails here and not only on the number.

function forwardLineWorld(): { pin: number; seen: Record<string, number>; lines: number } {
  const { sim, rt } = forwardWorld();
  const seen: Record<string, number> = {};
  for (let i = 0; i < FWD_TICKS; i++) {
    forwardDrive(rt, i);
    for (const e of rt.step(sim.tick())) {
      const key = e.kind === 'works' ? `works.${e.phase}` : e.kind;
      seen[key] = (seen[key] ?? 0) + 1;
    }
  }
  // The sim hash, folded with the runtime's economy hash (the tail block's) and its digest.
  const pin = hashWord(hashWord(sim.hash(), rt.economyHash()), rt.digest()) >>> 0;
  return { pin, seen, lines: rt.productionLines(0).length };
}

// FORWARD_LINE_PIN: born 2026-11-04 (GH-277 forward camp), read from the first run. It moves when the appended line's rules,
// its hash tail or the multiplier's rounding change; say why in the commit that moves it.
const FORWARD_LINE_PIN = 3630797665;

describe('determinism of a forward camp (500-tick replay, GH-277)', () => {
  it('two runs from the seed agree, and the run raises a work, opens its line, builds on both lines and refuses the off-menu tank', () => {
    const a = forwardLineWorld();
    const b = forwardLineWorld();
    expect(b.pin).toBe(a.pin);
    expect(b.seen).toEqual(a.seen);
    expect(a.lines).toBe(2);
    // started 1, complete 1; built: the camp's squad (tick 43), the forward squad (310), the camp's tank (330), the third squad (370)
    expect(a.seen['works.started']).toBe(1);
    expect(a.seen['works.complete']).toBe(1);
    expect(a.seen.built).toBe(4);
  });

  it('the pinned hash', () => {
    expect(forwardLineWorld().pin).toBe(FORWARD_LINE_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// APS_STOCK_WORLD_PIN (GH-884): a NEW pin, not a moved one. No other replay here registers a type with
// `hull.aps.reserve`, so the deferred `apsStockLive` block (apsReserveLeft, apsRearmClock) is outside all
// of them -- the golden d_tank has an APS and no reserve, which is exactly what the flag-keying test in
// aps-stock.test.ts guards. This is the replay that sees the block: 14 ATGM teams against one armoured hull with
// magazine 3, reserve 5 and a 10 s rearm, 1,600 ticks (80 s). The test asserts the stock was drawn on (the reserve
// emptied by reloads) and that quiet gave a round back, so a change that quietly stops either fails here and not
// only on the number.
const APS_STOCK_AT: UnitTypeJson = {
  id: 'ws_at',
  hull: { hp: 380, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.7 },
  sensors: { optics: 1.0, sight_tiles: 9, signature: 0.5 },
  weapons: [
    {
      id: 'atgm', type: 'atgm', range_tiles: 9, effective_range_tiles: 7.2, accuracy: 0.78,
      penetration: 900, damage: 400, suppression: 10, rof_per_min: 3,
    },
  ],
};
const APS_STOCK_HULL: UnitTypeJson = {
  id: 'ws_hull',
  hull: {
    hp: 30000,
    armor: { front: 5000, side: 5000, rear: 5000 },
    aps: { base_pk: 0.75, magazine: 3, reload_s: 8, reserve: 5, rearm_s: 10, ineffective_vs: ['apfsds', 'kinetic'] },
  },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1.0, sight_tiles: 12, signature: 1.0 },
  weapons: [],
};

function apsStockWorld(seed: number): { hash: number; engagements: number; reserveLow: number; reserveEnd: number } {
  const sim = new Sim({ seed, width: 32, height: 32, capacity: 32 });
  const at = sim.addUnitType(APS_STOCK_AT);
  const hull = sim.addUnitType(APS_STOCK_HULL);
  for (let i = 0; i < 14; i++) sim.spawn(at, 0, fx.from(3.5), fx.from(9.5 + i));
  const tank = sim.spawn(hull, 1, fx.from(9.5), fx.from(16.5));
  let engagements = 0;
  let reserveLow = 99;
  for (let i = 0; i < 1600; i++) {
    for (const e of sim.tick()) if (e.kind === 'aps' && e.target === tank) engagements++;
    reserveLow = Math.min(reserveLow, sim.state.apsReserveLeft[tank]);
  }
  return { hash: sim.hash(), engagements, reserveLow, reserveEnd: sim.state.apsReserveLeft[tank] };
}

// APS_STOCK_WORLD_PIN: born 2026-11-05 (GH-884), read from the first run. It moves when an APS stock rule
// (draw, rearm, quiet, aura refill) or the fold of its two columns changes; say why in the commit that moves it.
// Was 2293006654. A guided missile flies at 6 tiles a second, 4 before (GH-3507).
const APS_STOCK_WORLD_PIN = 3685127194;

describe('determinism of an APS stock world (1600-tick replay, GH-884)', () => {
  it('two runs from the seed agree, and the run draws the reserve down and gets a round back on quiet', () => {
    const a = apsStockWorld(884);
    const b = apsStockWorld(884);
    expect(b).toEqual(a);
    expect(a.engagements).toBe(8); // 3 in the magazine + 5 in the reserve, and no ninth: read off the first run
    expect(a.reserveLow).toBe(0); // the reloads emptied it
    expect(a.reserveEnd).toBeGreaterThan(0); // and quiet gave rounds back
  });

  it('the pinned hash', () => {
    expect(apsStockWorld(884).hash).toBe(APS_STOCK_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// SETUP_WORLD_PIN (GH-976): a NEW pin, not a moved one. No other replay here calls `beginSetup`, so the deferred `setupLive`
// block (setupUntil, readyMask, the region mask) is outside all of them. This is the replay that sees it: a 32x32 map, a
// 200-tick set-up, side 0 ordering its squad across the line at tick 1 (the region clamp holds it), side 1 Ready at 20 and
// side 0 at 40 (the early bell, at 140), then both sides attack-moving on each other's centroid until tick 600. The test
// asserts the events seen (two setupReady, one setupBell at 140, a fire from the bell tick on, none before) and that the clamped squad
// never stood outside region 0 before the bell, so a change that quietly stops any of it fails there and not only on the number.
function setupWorld(seed: number): { hash: number; ready: string[]; bells: number[]; firstFire: number; fires: number; escaped: number; kit: string[]; garrisoned: number } {
  const { sim, ids } = setupSetup(seed);
  const ready: string[] = [];
  const bells: number[] = [];
  let firstFire = -1;
  let fires = 0;
  let escaped = 0;
  const kit: string[] = [];
  let garrisoned = -2;
  for (let t = 0; t < SETUP_TICKS; t++) {
    setupDrive(sim, t, ids);
    for (const e of sim.tick()) {
      if (e.kind === 'fortified') kit.push(`${e.tick}:+${e.side}:${e.kit}:${e.structure}`);
      if (e.kind === 'fortifyRefused') kit.push(`${e.tick}:!${e.side}:${e.reason}`);
      if (e.kind === 'unfortified') kit.push(`${e.tick}:-${e.side}:${e.kit}:${e.structure}`);
      if (e.kind === 'setupReady') ready.push(`${e.tick}:${e.side}`);
      if (e.kind === 'setupBell') bells.push(e.tick);
      if (e.kind === 'fire') {
        fires++;
        if (firstFire < 0) firstFire = e.tick;
      }
    }
    if (sim.setupActive) {
      for (const id of ids.squad0) {
        if (sim.setupRegionAt(sim.state.posX[id] >> 16, sim.state.posY[id] >> 16) !== 0) escaped++;
      }
    }
    if (t === 139) garrisoned = sim.state.garrisonedIn[ids.squad0[0]];
  }
  return { hash: sim.hash(), ready, bells, firstFire, fires, escaped, kit, garrisoned };
}

// SETUP_WORLD_PIN: born 2026-11-06 (GH-976), read from the first run. It moves when a set-up rule (the clock, the early bell,
// the region clamp, weapons tight) or the fold of its block changes; say why in the commit that moves it.
//
// Was 1156937055 (born, WP2). GH-976 WP3 moved it once, deliberately: the world gained the set-up kit. At tick 0 side 0 places six
// hesco and a sandbag post (one more hesco across the line is refused outside_region) and side 1 two t-walls and two hesco, a
// hesco goes back down at tick 2, and a rifleman is ordered into the post at tick 3 and is inside it at tick 139. That adds eleven
// structures (blocked tiles, repaired flow fields, owned structures that fold the FW block), a garrison, the kit columns (kitLeft,
// kitPlaced, stKit) and the second marker 0x53550977 to the folded block, and the post-bell fight now runs over a changed map.
// 3355883270 is read off the first run with the kit in. Every other pin is unmoved.
// Was 3355883270. GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2): the world's plain mixed group orders seat their infantry one row further back; with the constant put back to 1
// the world reads 3355883270 again (watched), so the move is exactly the gap. 1879947014 is read off a fresh run.
const SETUP_WORLD_PIN = 1879947014;

describe('determinism of a set-up world (600-tick replay, GH-976)', () => {
  it('two runs from the seed agree, and the run rings the early bell at 140 and fights only after it', () => {
    const a = setupWorld(SETUP_SEED);
    const b = setupWorld(SETUP_SEED);
    expect(b).toEqual(a);
    expect(a.ready).toEqual(['20:1', '40:0']);
    expect(a.bells).toEqual([140]);
    // The bell tick itself is no longer set-up (setupActive is false from it), and the two forces already know each other
    // (detection runs through set-up), so the first round goes out ON tick 140 and on no tick before.
    expect(a.firstFire).toBeGreaterThanOrEqual(140);
    expect(a.fires).toBeGreaterThan(0);
    expect(a.escaped).toBe(0);
  });

  it('the kit really is placed: side 0 six hesco (0-5) and a post (6) with one refusal, side 1 two t-walls and two hesco, one take-down, the post garrisoned before the bell', () => {
    const a = setupWorld(SETUP_SEED);
    expect(a.kit).toEqual([
      '0:+0:0:0', '0:+0:0:1', '0:+0:0:2', '0:+0:0:3', '0:+0:0:4', '0:+0:0:5', '0:+0:1:6', '0:!0:outside_region',
      '0:+1:2:7', '0:+1:2:8', '0:+1:0:9', '0:+1:0:10', '2:-0:0:3',
    ]);
    expect(a.garrisoned).toBe(6); // squad0[0] is inside the post (structure 6) at tick 139, one tick before the bell
  });

  it('the pinned hash', () => {
    expect(setupWorld(SETUP_SEED).hash).toBe(SETUP_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------
// Versus field works (the lead's ruling, 18 Nov 2026): a WORKS-ONLY runtime, KDF v KDF, both sides raising from their own
// 1,000-logistics purse (`runtime-versus-works-world.test-helper.ts`). The pin folds the sim hash, the runtime digest and the
// economy hash (which carries side 1's purse, both sides' counts and side 1's appended line) at every 20th tick. Born here;
// every pin above is unmoved by the change that added it (the per-side works state is folded and carried only under
// `ctx.worksOnly`).
const VERSUS_WORKS_WORLD_PIN = 3369289937;

function versusWorksReplay(): number {
  const { sim, rt } = versusWorksWorld();
  let h = 0;
  for (let t = 0; t < VW_TICKS; t++) {
    versusWorksDrive(sim, rt, t);
    versusWorksAdvance({ sim, rt });
    if (t % 20 === 19) h = hashWord(hashWord(hashWord(h, sim.hash() | 0), rt.digest() | 0), rt.economyHash() | 0);
  }
  return h >>> 0;
}

describe('determinism of the versus works world (400-tick replay, works-only runtime)', () => {
  it('two runs agree', () => {
    expect(versusWorksReplay()).toBe(versusWorksReplay());
  });

  it('the pinned hash', () => {
    expect(versusWorksReplay()).toBe(VERSUS_WORKS_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// AIR_ONLY_WORLD_PIN (GH-1896): a NEW pin, not a moved one. No other replay in this file switches the aircraft-only end rule on, so the deferred
// `airOnlyGrace` block (the grace and the two clocks) is outside all of them; this is the replay that sees it. The world is
// `air-only-world.test-helper.ts`'s, 2,400 ticks: side 0's ground units fall at tick 100 (the clock starts), it fields one at 700 (the clock stops),
// that one falls at 900 (a fresh clock), and the grace runs out at tick 2,100. The test asserts WHEN, so a change that quietly moves the rule fails
// here and not only on the number.

function airOnlyWorldRun(): { hash: number; lostAt: number; lostAtFirstWindow: boolean } {
  const w = airOnlyWorld();
  let lostAt = -1;
  let lostAtFirstWindow = false;
  for (let t = 0; t < AIR_ONLY_WORLD_TICKS; t++) {
    w.drive(t);
    w.sim.tick();
    if (lostAt < 0 && w.sim.airOnlyLost(0)) lostAt = w.sim.tickCount;
    if (t === 100 + AIR_ONLY_GRACE + 20) lostAtFirstWindow = w.sim.airOnlyLost(0);
  }
  return { hash: w.sim.hash(), lostAt, lostAtFirstWindow };
}

// AIR_ONLY_WORLD_PIN: born 2026-12-01 (GH-1896), read from the first run. It moves when the rule, its clock or its fold changes; say why in the
// commit that moves it. With the grace read as `>` for `>=` (the falsification) `lostAt` reads one tick later.
const AIR_ONLY_WORLD_PIN = 1855180556;

describe('determinism of an aircraft-only world (2,400-tick replay, GH-1896)', () => {
  it('two runs from the seed agree, and the clock runs as the world says: not at the first window (it was stopped), lost at 900 + 1,200', () => {
    const a = airOnlyWorldRun();
    const b = airOnlyWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(a.lostAtFirstWindow).toBe(false);
    expect(a.lostAt).toBe(AIR_ONLY_REFALL_TICK + AIR_ONLY_GRACE);
  });

  it('the pinned hash', () => {
    expect(airOnlyWorldRun().hash).toBe(AIR_ONLY_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// FIELD_BUDGET_WORLD_PIN (GH-2779): a NEW pin, not a moved one. No other replay in this file asks one tick for more slot fields than a side's
// half of FIELD_BUILD_BUDGET_CELLS (none comes near: every scripted mission, balance and playtest world peaks at 11% of the whole budget), so the
// deferred slot-field lists stay empty in all of them and their block of hash() is skipped; this is the replay that fills them. The world
// is `field-budget-world.test-helper.ts`'s, 500 ticks on a 128 x 64 map: at tick 10 side 0 sends 150 men and 10 trucks east and side 1 sends
// 40 men west, side 1's order applied second (each side builds its 32, side 0 also its trucks' anchor; 127 and 8 queued); a newer order
// (re-queued) and a halt (stale entries) for 40 of side 0's at tick 11; everyone sent back at tick 300 (both lists fill again). The run
// asserts the lists' depth at the ticks that matter, so a change that quietly stops deferring fails here and not only on the number. The
// mid-queue snapshot restore is `field-budget.test.ts`'s fork witness.

function fieldBudgetWorldRun(): { hash: number; queued: number[] } {
  const w = fieldBudgetWorld();
  const queued: number[] = [];
  for (let t = 0; t < FIELD_BUDGET_WORLD_TICKS; t++) {
    w.drive(t);
    w.sim.tick();
    if (t === FIELD_BUDGET_ORDER_TICK || t === FIELD_BUDGET_BACK_TICK) queued.push(w.sim.deferredSlotFields, w.sim.hash());
  }
  return { hash: w.sim.hash(), queued };
}

// FIELD_BUDGET_WORLD_PIN: born 2026-12-20 (GH-2779), read from the first run. It moves when the budget, its split, the lists or the drain
// changes (not their fold: it is read when they are empty; `LONE_ORDER_WORLD_PIN` below sees that); say why in the commit that moves it. Moved 31 Dec 2026 from 2027923252: the budget doubled, and the world's
// map doubled with it (64 x 64 to 128 x 64), so a side still builds 32 a tick and the lists still fill. With the budget at 1e12 (spreading off) the queue never fills and the pin reads otherwise.
const FIELD_BUDGET_WORLD_PIN = 2751196980;

describe('determinism of a world that fills the field-build budget (500-tick replay, GH-2779)', () => {
  it('two runs from the seed agree, and both rounds of big orders queue 135 slot fields (side 0 127, side 1 8)', () => {
    const a = fieldBudgetWorldRun();
    const b = fieldBudgetWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(b.queued).toEqual(a.queued);
    expect([a.queued[0], a.queued[2]]).toEqual([135, 135]);
  });

  it('the pinned hash', () => {
    expect(fieldBudgetWorldRun().hash).toBe(FIELD_BUDGET_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// LONE_ORDER_WORLD_PIN (GH-3484): a NEW pin, not a moved one. 200 units, an order each in one tick, then a patrol of all 200: the replay in
// which a unit stands with its order until its own path is built, and in which a patrol's legs share their search for a free tile. The world is
// `loneOrderWorld` in `field-budget-world.test-helper.ts`. Its hash is folded on every tick a unit waits, so it is also the one pin that sees the deferred lists'
// block of hash() (`FIELD_BUDGET_WORLD_PIN` is read once, at the end, when the lists are empty).
//
// LONE_ORDER_WORLD_PIN: born 2026-12-31 (GH-3484), read from the first run. It moves when the budget, its split, the lists, their fold, the
// stand or the patrol's search changes; say why in the commit that moves it.
const LONE_ORDER_WORLD_PIN = 1426103233;

describe('determinism of 200 units with an order each, and of their patrol (700-tick replay, GH-3484)', () => {
  it('two runs from the seed agree, and units stand waiting for a path after both', () => {
    const a = runLoneOrderWorld();
    expect(runLoneOrderWorld()).toEqual(a);
    // The order tick queues side 0's 127 and side 1's 7; both sides are served by the fourth tick after, and so again for the patrol.
    expect(a.waited).toEqual([[10, 134], [11, 95], [12, 63], [13, 25], [300, 134], [301, 95], [302, 63], [303, 31]]);
    expect(a.stood).toBe(134);
  });

  it('the pinned hash', () => {
    expect(runLoneOrderWorld().hash).toBe(LONE_ORDER_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// IDLE_WALL_WORLD_PIN (GH-2008, the sim-guard review of PR 1937): a NEW pin, not a moved one. No other replay in this file stands an
// UNORDERED unit beside a wall, so before it a regression that let an idle, goal-less unit cut a wall again (the GH-1907 bug) moved no
// pin; only the playtest ladder saw it. The world is `idle-wall-world.test-helper.ts`'s, 1,800 ticks: an idle RPG team a tile from a sealed
// fence, one whose plain move has arrived against it, and a control sent through it by attack-move. The test asserts the quiet half
// directly (no shot at a wall from either quiet unit, no quiet fence tile scratched) and that the control did cut, so the quiet half is not
// quiet for want of a weapon that can; the hash then holds everything else.
//
// Falsification, run and watched: `selectBreachTarget`'s idle early return (`moving === 0 && attackMove === 0`) deleted, the quiet units
// fired 10 times at the fence and scratched 6 quiet tiles (hash 419466649); its goal-tile return for an arrived plain move disabled, 6
// shots and 5 tiles (hash 2601464321). Both red here, on the assertions and on the pin.

// IDLE_WALL_WORLD_PIN: born 2026-12-03 (GH-2008), read from the first run. It moves when the breach rule, or anything it reads, changes;
// say why in the commit that moves it.
// Was 216357335. A shoulder-fired rocket flies at 8 tiles a second, 6 before (GH-3507).
const IDLE_WALL_WORLD_PIN = 508959653;

describe('determinism of an idle unit beside a wall (1,800-tick replay, GH-2008)', () => {
  it('two runs agree; the idle and the arrived unit never fire on the fence, and the control does cut it', () => {
    const a = idleWallWorldRun();
    const b = idleWallWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(a.quietShotsAtWalls).toBe(0);
    expect(a.quietTilesDamaged).toBe(0);
    expect(a.arrivedX).toBe(15.5);
    expect(a.structureHits).toBeGreaterThan(0);
    expect(a.breachRowDown).toBe(true);
  });

  it('the pinned hash', () => {
    expect(idleWallWorldRun().hash).toBe(IDLE_WALL_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// TURRET_WORLD_PIN (GH-1889 T2): a NEW pin, not a moved one. No other replay in this file is built for the turret traverse slice (T3,
// "B+C held"): its latch would move every pin at tick 0 and none of them would say what the traverse did. The world is
// `turret-world.test-helper.ts`'s, 400 ticks: a standing Lavi (HOLD) and a marching one (MARCH), and a flanker crossing their front. On dev it
// reads today's play, where the gun fires on its cooldown whatever the hull points at. The test asserts, from the events and the state, that
// the three things T3 changes are on the path, so a world edit that quietly drops one fails here and not only on the number:
// - a GATED SHOT: HOLD's first 120 round leaves with the target more than 30 degrees off its hull, and at least two Lavi rounds leave more
//   than the fire tolerance off it (T3 holds those until the turret is on);
// - a SLEW: the bearing to HOLD's held target sweeps more than 45 degrees;
// - a HULL TURN UNDER THE FREE HOLD: HOLD's hull turns more than 45 degrees on its combat aim while it holds a target (the turn F3's clamp
//   bounds), and MARCH's hull turns at least 45 degrees on the move while it holds one (the `stepMovement` turn of F5).
//
// Falsification, run and watched (each a one-line edit of the helper, then restored), all red:
// - the flanker started one tile east (25.5 for 24.5): the pin reads 719492647;
// - HOLD spawned facing the flanker's entry bearing (315 degrees): `holdFirstGunOffDeg` 1.4, and THE PIN STAYS GREEN. On dev a hull's
//   bearing changes nothing a gun does, which is the point of this world and why its assertions, not its number, prove the gated shot;
// - MARCH's appended leg removed: `marchTurnEngagedDeg` 0 (pin 2965823106);
// - the flanker driven at (16.5, 9.5), toward HOLD, not across it: `holdSlewDeg` 2.9 (pin 2898992626);
// - the flanker given no order: HOLD never fires (pin 759879820);
// - the reader's gate read at 90 degrees for the tolerance: `gatedGunShots` 1.

// TURRET_WORLD_PIN: born 2026-12-15 (GH-1889 T2), read from the first run on dev. T3 moves it on purpose (the traverse, its latch and its
// column); say why in the commit that moves it.
const TURRET_WORLD_PIN = 2691758853;

describe('determinism of a turret world (400-tick replay, GH-1889 T2)', () => {
  it('two runs agree, and the run holds a gated shot, a slew and a hull turn under a held target', () => {
    const a = turretWorldRun();
    const b = turretWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(a.holdFirstGunTick).toBeGreaterThan(0);
    expect(a.holdFirstGunOffDeg).toBeGreaterThan(30);
    expect(a.gatedGunShots).toBeGreaterThanOrEqual(2);
    expect(a.gatedGunShots).toBeLessThanOrEqual(a.gunShots);
    expect(TURRET_WORLD_FIRE_TOL_DEG).toBe(3);
    expect(a.holdSlewDeg).toBeGreaterThan(45);
    expect(a.holdTurnEngagedDeg).toBeGreaterThan(45);
    expect(a.marchTurnEngagedDeg).toBeGreaterThanOrEqual(45);
    expect(a.flankerAlive).toBe(true);
  });

  it('the pinned hash', () => {
    expect(turretWorldRun().hash).toBe(TURRET_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// DEVICE_WORLD_PIN (GH-7 S1): a NEW pin, not a moved one. No other replay in this file places an explosive device, so the deferred device
// block of hash() (the table, the count and the device streams) is outside all of them; this is the replay that sees it. The world is
// `device-world.test-helper.ts`'s, 400 ticks: side 0's tank sets off device 1 at tick 80 (a penetration: two draws on device 1's own stream)
// and its squad device 0 at tick 97 (soft: no draw), and device 2 stays armed. The test asserts WHO and WHEN from the events, so a change that
// quietly moves a detonation fails here and not only on the number. Slice S3 (the defuse) extends this world with the third device's defuse.

function deviceWorldRun(): {
  hash: number;
  fired: [number, number, number][];
  found: [number, number, number, string, number][];
  cleared: [number, number, number][];
} {
  const w = deviceWorld();
  const fired: [number, number, number][] = [];
  const found: [number, number, number, string, number][] = [];
  const cleared: [number, number, number][] = [];
  for (let t = 0; t < DEVICE_WORLD_TICKS; t++) {
    w.drive(t);
    for (const e of w.sim.tick()) {
      if (e.kind === 'deviceDetonated') fired.push([e.tick, e.device, e.trigger]);
      if (e.kind === 'deviceContact') found.push([e.tick, e.side, e.device, e.level, e.observer]);
      if (e.kind === 'deviceDefused') cleared.push([e.tick, e.device, e.by]);
    }
  }
  return { hash: w.sim.hash(), fired, found, cleared };
}

// DEVICE_WORLD_PIN: born 2026-12-20 (GH-7 S1), read from the first run. It moves when a device's trigger, blast, roll or fold changes; say
// why in the commit that moves it. With the lowest arc read as the side (the falsification) it reads otherwise.
// Was 2802384682. GH-7 S2 (the device contact ladder) folds the two contact columns into the device block and adds side 0's searcher
// (unit 4), which finds device 2 at tick 44 and halts; the detonations keep their ticks, asserted above. Read off a fresh run.
// Was 1562119965. GH-7 S3 (the defuse order) folds the two defuse columns into the device block, and the searcher, ordered onto device 2
// at tick 120 with a 2 s clock, clears it at 209 (asserted above); the find and the detonations keep their ticks. Read off a fresh run.
const DEVICE_WORLD_PIN = 2111229312;

describe('determinism of a device world (400-tick replay, GH-7 S1)', () => {
  it('two runs agree, and the devices go off as the world says: the tank sets off device 1 at 80, the squad device 0 at 97', () => {
    const a = deviceWorldRun();
    const b = deviceWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(a.fired).toEqual([[80, 1, 1], [97, 0, 0]]);
    // GH-7 S2: the searcher's find, and nothing else on the ladder (the walkers' eyes never reach suspected).
    expect(a.found).toEqual([[44, 0, 2, 'identified', 4]]);
    // GH-7 S3: ordered onto it at tick 120, the searcher stops within a tile at 169 and its 2 s (40 ticks) of work clear device 2 at 209.
    expect(a.cleared).toEqual([[209, 2, 4]]);
    const w = deviceWorld();
    runDeviceWorld(w, DEVICE_WORLD_TICKS);
    expect(w.sim.deviceAlive(2)).toBe(false);
  });

  it('the pinned hash', () => {
    expect(deviceWorldRun().hash).toBe(DEVICE_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// OFFICER_WORLD_PIN (GH-298, officers build plan GH-2796 S3): a NEW pin, not a moved one. No other replay in this file
// fields an officer, so `officerLive` is off in all of them and none folds the officer block of hash() or takes an
// officer read; this is the replay that sees both. The world is `officer-world.test-helper.ts`'s, 600 ticks: Maya's
// Presence over two rifle squads in a firefight, Ronen's crew drill and fire distribution over a tank, and Dalia's work
// site over a sapper levelling a shack, with an enemy cell in ambush inside her prove-the-route. The test asserts that
// each officer read is on the path, from the state, so a world edit that quietly drops one fails here and not only on
// the number: tick 0's aura pass gives the covered squad decay 64802 and rout 300 (x1.5 each), the tank distribution,
// the ambusher signature x2 (131072), the shack falls on the 70th tick (100 x 65536 / 93622 = 70.0003 -> 70; 100 alone),
// and the squads' suppression climbs past PIN_AT 0.70 (45875), so the covered decay works on real fire.
//
// OFFICER_WORLD_PIN: born 2026-12-20 (GH-298 S3), read from the first run. S4 to S6 move it on purpose (fire
// distribution, the orders, observed fire); say why in the commit that moves it.
// S4 (GH-2836, 2026-12-21): Ronen's fire distribution. The world gains two gun tanks under him and two enemy hulks,
// appended after every S3 spawn (no S3 id moved, every S3 path assertion above holds unchanged), and the higher-id tank
// now leaves the nearer hulk to the lower id. Was 634873218. With the distribution key switched off in selectTarget
// (the same S4 world) the replay reads 2153234167 and both tanks shoot the nearer hulk, so the move is the
// distribution and not only the new units.
// S5 (GH-2837, 2026-12-21): Maya's and Dalia's orders. Maya's and Dalia's types gain their staged orders (so each spawns
// with full charges, folded under `officerLive`), and the run gives all three: Dalia digs in before tick 0 (she and the
// sapper are dug in from tick 399), Maya rallies at tick 110 (squad 0, pinned since tick 40, unpins on that tick) and
// orders the assault on both squads at tick 150 (squad 1, which pinned at 172 with no order, holds to 212 under the
// 0.85 line). No spawn moved, and every S3 and S4 assertion above holds unchanged. Was 1539966452. With the same types
// and no order given, the replay reads 3634034963 (squad 1 pins at 172, nobody digs in), so the move is the orders
// and not only the charges.
// S6 (GH-2840, 2026-12-22): Sagi's observed fire and one priority call. The world gains Sagi, a mortar crew beside him and
// an unarmed hulk it shells, in the north-east corner, appended after every S4 spawn (no id moved, every S3 to S5 assertion
// above holds unchanged), and the run gives one call with his profile. Was 1406790861. With the observed branch switched
// off (the same S6 world) the replay reads 2134831805 and the same 11 misses land 35012 to 96664 off, each twice as far,
// so the move is the observed fire and not only the new units.
const OFFICER_WORLD_PIN = 1920941908;

describe('determinism of an officer world (600-tick replay, GH-298 S3)', () => {
  it('two runs agree, and every officer read is on the path', () => {
    const a = officerWorldRun();
    const b = officerWorldRun();
    expect(b.hash).toBe(a.hash);
    expect(a.squadDecay0).toBe(64802);
    expect(a.squadRout0).toBe(300);
    expect(a.tankDistribute0).toBe(1);
    expect(a.ambusherSig0).toBe(131072);
    expect(a.shackFellAt).toBe(69); // the loop's tick index: the 70th tick
    expect(a.squadPeakSupp).toBeGreaterThan(45875);
    // S4: Ronen's fire distribution split the two gun tanks over the two hulks (the lower id on the nearer).
    expect(a.gunTargets).toEqual([0, 1]);
    // S5: the rally unpinned squad 0 on its tick, the assault held squad 1 forty ticks past its old pin (172), and
    // Dalia's settle ran its 400 ticks from the order before tick 0.
    expect(a.rallyUnpinned).toBe(1);
    expect(a.squadPinnedAt).toEqual([40, 212]);
    expect(a.daliaDugAt).toBe(399);
    // S6: every miss Sagi watched landed inside half of 0.5 to 1.5 tiles (16384 to 49152), and one inside the closest an
    // unwatched miss can land (32768). The call's round fell 60 ticks after tick 200, within 0.15 tiles (9830).
    expect(a.mortarMisses).toBe(11);
    expect(a.missNear).toBeGreaterThanOrEqual(16383);
    expect(a.missNear).toBeLessThan(32768);
    expect(a.missFar).toBeLessThanOrEqual(49153);
    expect(a.priorityLandedAt).toBe(260);
    expect(a.priorityOff).toBeLessThanOrEqual(9831);
  });

  it('the pinned hash', () => {
    expect(officerWorldRun().hash).toBe(OFFICER_WORLD_PIN);
  });
});

// OFFICER_RUNTIME_DIGEST_PIN (GH-298, officers S7): a NEW pin, not a moved one. `MissionRuntime.digest()` folds the officer's id
// only with an officer in the slot, so every other runtime pin of this file stands where it stood; this is the replay that sees
// the fold. The world is `officer-runtime-world.test-helper.ts`'s: Maya beside a rifle squad that is in a firefight from the
// start, 300 ticks. Move it deliberately, in the commit that moves runtime state, and say why.
const OFFICER_RUNTIME_DIGEST_PIN = 2680887149;

describe('the officer runtime digest (300-tick replay, GH-298 S7)', () => {
  const run = (): { rt: ReturnType<typeof officerRuntimeWorld>['rt']; hash: number; squadHp: number } => {
    const w = officerRuntimeWorld(MAYA);
    w.step(300);
    return { rt: w.rt, hash: w.sim.hash(), squadHp: w.sim.state.hp[OR_SQUAD_ID] };
  };

  it('two runs agree, he is in the field and there was a fight', () => {
    const [a, b] = [run(), run()];
    expect(b.rt.digest()).toBe(a.rt.digest());
    expect(b.hash).toBe(a.hash);
    expect(a.rt.officerOutcome().fielded).toBe(true);
    expect(a.squadHp).toBeLessThan(400 * 65536);
  });

  it('pins its runtime digest', () => {
    expect(run().rt.digest()).toBe(OFFICER_RUNTIME_DIGEST_PIN);
  });
});

// REPAIR_WORLD_PIN (GH-10 S2, the ordered repair): a NEW pin, not a moved one. No other replay in this file sends a `repair` order, so the
// deferred `repairLive` block (the repairer's target, the hull's worker, step and clock) is outside every one of them, and under the latch
// (D13) none of them moved; this is the replay that sees it. The world is `repair-world.test-helper.ts`'s, 3,400 ticks: two engineers
// ordered onto a stuck, gun-out hull, a rifle team shooting at the worker for 25 s, a move of the slowed hull, and the worker halted
// mid-step so the stand-by works on. The test asserts that the rules are on the path, so a world edit that quietly drops one fails here and
// not only on the number: the repairer was hit with the job in place and the clock went back to 0; the hull's move ended and a repairer was
// back in place; after the halt the stand-by (ENG_B) is the worker and the gear clock ran through the halt (the gear completed 600 ticks
// after it began, and it began before the halt).
//
// The run's hash folds `sim.hash()` every 10 ticks (`repairWorldRun`): a finished job leaves its four columns at their defaults, so an
// end-of-run hash alone stayed green when the worker or a clock differed mid-run (watched: the lowest-id rule and the move check both
// survived a hash taken at the end and one taken every 50 ticks).
//
// Falsification, run and watched (each a one-line edit of sim.ts, then restored), all red:
// - `repairCrewHit` dropped from `stepFieldFix` (a hit on the repairer no longer zeroes the crew clock): the assertions (`fixedAt`) and the pin;
// - `fieldFixRate`'s job case returning 2 for 3: the assertions and the pin;
// - `assignRepairers` taking the highest id, not the lowest: the pin;
// - the hull's move check dropped from `stepRepairJob`: the pin;
// - the job's hp rate never raised in `stepUpkeep`: the pin.

// REPAIR_WORLD_PIN: born 2026-12-20 (GH-10 S2), read from the first run. It moves when an ordered-repair rule (the gate, the walk, the reach,
// a clock, a reset, the hp rate) or the fold of its four columns changes; say why in the commit that moves it.
// Moved 2026-12-22 (GH-2951), 534926874 -> 3211165037: a repairer in place now has its goal where it stands (`stepRepairers`), and the
// world's repairers come into place, so their `goalX`/`goalY` fold differently. Nothing else in the world moved; S2 is unshipped (epoch 10).
// Moved 2026-12-31 (GH-3451), 3211165037 -> 4033117549: a stuck hull its crew puts right, and which has no order, now has its goal where
// it stands (`stepFieldFix`). With that one line out the old number comes back; no other pin in this file moves.
const REPAIR_WORLD_PIN = 4033117549;

describe('determinism of a repair world (3,400-tick replay, GH-10 S2)', () => {
  it('two runs agree, and the run holds a repairer hit, a reset, a hull move, a hand-over and the three steps in order', () => {
    const a = repairWorldRun();
    const b = repairWorldRun();
    expect(b).toEqual(a);
    expect(a.fixedAt).toBe(1281); // the fire stopped at 700; read off the first run
    expect(a.gearAt).toBe(2119);
    expect(a.gunAt).toBe(2719); // 600 after the gear
    expect(a.doneAt).toBe(2720);
    expect(a.repairerHits).toBeGreaterThan(0);
    expect(a.resets).toBeGreaterThan(0);
    expect(a.hullStoppedAt).toBeGreaterThan(REPAIR_HULL_MOVE_AT);
    expect(a.backInPlace).toBe(true);
    expect(a.workerAfterHalt).toBe(repairWorld().engB);
    expect(a.gearAt - 600).toBeLessThan(REPAIR_HALT_A_AT); // the gear clock began before the halt and ran through it
  });

  it('the pinned hash', () => {
    expect(repairWorldRun().hash).toBe(REPAIR_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// MAGAZINE_WORLD_PIN (GH-3016): a NEW pin, not a moved one. No other replay in this file registers a weapon with a `magazine`, so
// `storesLive` is off in all of them and none folds the stores block of hash(); this is the replay that sees it. The world is
// `magazine-world.test-helper.ts`'s, 500 ticks: a truck's 4-round cannon and a crew's 3-round launcher run dry, one on a unit and one on
// a house, beside two unlimited weapons that fire to the end. The test reads each shot's tick, so a change that quietly lets a dry
// weapon fire, or silences an unlimited one, fails here and not only on the number.
//
// MAGAZINE_WORLD_PIN: born 2026-12-22 (GH-3016), read from the first run. It moves when the stores rule or its fold changes; say why in
// the commit that moves it.
const MAGAZINE_WORLD_PIN = 1934566949;

describe('determinism of a magazine world (500-tick replay, GH-3016)', () => {
  const replay = (): { hash: number; fired: Record<string, string[]> } => {
    const w = magazineWorld();
    const fired: Record<string, string[]> = {};
    runMagazineWorld(w, MAGAZINE_WORLD_TICKS, (id, t, house) => (fired[id] ??= []).push(`${t}${house ? ' house' : ''}`));
    return { hash: w.sim.hash(), fired };
  };
  it('two runs agree; the cannon fires 4 and the launcher 3, then neither again', () => {
    const a = replay();
    expect(replay()).toEqual(a);
    // 60 a minute is a round every 20 ticks from the first at 15; 40 a minute, every 30 from 58, once the squad is inside and known.
    expect(a.fired.mw_cannon).toEqual(['15', '35', '55', '75']);
    expect(a.fired.mw_launcher).toEqual(['58 house', '88 house', '118 house']);
    // Unlimited: every 10 and every 20 ticks from 15 to 495, 49 and 25 rounds.
    expect(a.fired.mw_mg).toHaveLength(49);
    expect(a.fired.mw_rifle).toHaveLength(25);
  });

  it('the pinned hash', () => {
    expect(replay().hash).toBe(MAGAZINE_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// WING_WORLD_PIN (GH-3260): a NEW pin, not a moved one. No other replay in this file registers a `mobility.flight: "fixed_wing"` type, so none
// flies by `flyWing`; this is the replay that sees it. It folds no column of its own (the flight is worked out each tick from the position, the
// heading and the goal, which hash() has always read). The world is `wing-world.test-helper.ts`'s, 700 ticks: a jet bombs a hulk in passing,
// ends its run past it, goes to a corner and home again; a second one is ordered onto the hulk and makes pass after pass; a rotor of the same
// numbers halts and hovers beside them. The test reads where each was, so a jet that stops, circles or pivots fails here and not only on the number.
//
// WING_WORLD_PIN: born 2026-12-28 (GH-3260), read from the first run. It moves when the flight rule changes; say why in the commit that moves it.
const WING_WORLD_PIN = 3542786070;

describe('determinism of a fixed-wing world (700-tick replay, GH-3260)', () => {
  const replay = (): { hash: number; bombs: number[]; stood: number[]; jetAt: number[][] } => {
    const w = wingWorld();
    const bombs: number[] = [];
    const jetAt: number[][] = [];
    const stood = [0, 0, 0];
    let was: number[] = [];
    runWingWorld(w, WING_WORLD_TICKS, (t, events) => {
      for (const e of events) if (e.kind === 'fire' && e.weaponId === 'ww_bomb') bombs.push(t);
      const now = [w.jet, w.gunjet, w.rotor].map((i) => w.sim.state.posX[i] * 0x400000 + w.sim.state.posY[i]);
      if (t >= 10) now.forEach((p, k) => (stood[k] += p === was[k] ? 1 : 0));
      was = now;
      if (t === 299 || t === 449 || t === 699) jetAt.push([w.sim.state.posX[w.jet] >> 16, w.sim.state.posY[w.jet] >> 16]);
    });
    return { hash: w.sim.hash(), bombs, stood, jetAt };
  };
  it('two runs agree; two bombs on one pass, past the target, to the corner and home', () => {
    const a = replay();
    expect(replay()).toEqual(a);
    // 60 a minute is 20 ticks between bombs.
    expect(a.bombs).toEqual([48, 68]);
    expect(a.jetAt).toEqual([[40, 24], [45, 44], [5, 24]]);
    // The jet under a fire order never stands; the rotor hovers from its first halt on.
    expect(a.stood[1]).toBe(0);
    expect(a.stood[2]).toBeGreaterThan(600);
  });

  it('the pinned hash', () => {
    expect(replay().hash).toBe(WING_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// SORTIE_WORLD_PIN (GH-3261): a NEW pin, not a moved one. No other replay in this file registers a type with a `sortie`, so `sortieLive` never
// latches in them and the home columns stay outside every other hash. This is the replay that sees the fold. The world is
// `sortie-world.test-helper.ts`'s, 1400 ticks: a jet and a helicopter bomb a hulk and come home, the jet to its camp and the helicopter to where it
// started; the jet is ordered out again while it is armed, and its camp is lost while it is out, so its second wait never ends. A second jet is delivered meanwhile. The test reads
// those, so a rule that breaks fails here and not only on the number.
//
// SORTIE_WORLD_PIN: born 2026-12-28 (GH-3261), read from the first run; 1993748379 before the jet came in nose first. It moves when the sortie rule or its fold changes; say why in the commit
// that moves it.
const SORTIE_WORLD_PIN = 1626161153;

describe('determinism of a sortie world (1400-tick replay, GH-3261)', () => {
  const replay = (): { hash: number; jet: string[]; rotor: string[]; bombs: number[] } => {
    const w = sortieWorld();
    const jet: string[] = [];
    const rotor: string[] = [];
    const log = (id: number, out: string[], t: number): void => {
      const now = `${w.sim.state.airState[id]}/${w.sim.state.airWant[id]}`;
      if (out.length === 0 || !out[out.length - 1].endsWith(` ${now}`)) out.push(`${t} ${now}`);
    };
    runSortieWorld(w, SORTIE_WORLD_TICKS, (t) => {
      log(w.jet, jet, t);
      log(w.rotor, rotor, t);
    });
    return { hash: w.sim.hash(), jet, rotor, bombs: [w.sim.state.storesLeft[w.jet * 2], w.sim.state.storesLeft[w.rotor * 2]] };
  };

  it('two runs agree; out, home, armed, out again, and home to a camp that is gone', () => {
    const a = replay();
    expect(replay()).toEqual(a);
    // state/want: lifting off, flying, straight on 6 tiles, home, gliding in, armed for 200 ticks (ordered out after 100), and again. The last stays.
    expect(a.jet).toEqual(['0 3/3', '20 0/0', '107 0/5', '129 0/6', '260 1/6', '299 2/6', '420 2/7', '499 3/3', '519 0/0', '656 0/5', '678 0/6', '818 1/6', '857 2/6']);
    expect(a.rotor).toEqual(['0 0/0', '148 0/5', '188 0/6', '363 1/6', '403 2/6', '603 2/0']);
    expect(a.bombs).toEqual([0, 2]);
  });

  it('the pinned hash', () => {
    expect(replay().hash).toBe(SORTIE_WORLD_PIN);
  });
});

// BREACH_WORLD_PIN (GH-3031 S1, the player's breach): a NEW pin, not a moved one. No other replay in this file is built with the `breach`
// option, so none takes a breach order: `breachLive` never latches in them and `demoMode` stays outside every other hash. This is the replay
// that sees the fold. The world is `breach-world.test-helper.ts`'s, 400 ticks: side 0's breach team is ordered onto the house at tick 20, is
// stopped inside the reach at 85 and fires its 2 s charge at 125 (the cell inside is put out and routed; the team walks in at 137), and its
// sappers bring the wall's tile down at 153 and are then held off automatic demolition. The test asserts WHO and WHEN from the events, so a
// change that quietly moves the breach fails here and not only on the number.

function breachWorldRun(): { hash: number; seen: [number, string, number, number][] } {
  const w = breachWorld();
  const seen: [number, string, number, number][] = [];
  for (let t = 0; t < BREACH_WORLD_TICKS; t++) {
    w.drive(t);
    for (const e of w.sim.tick()) {
      if (e.kind === 'structureBreached' || e.kind === 'structureDestroyed') seen.push([e.tick, e.kind, e.structure, e.by]);
      if (e.kind === 'garrison' && e.entity === w.team) seen.push([e.tick, e.entered ? 'in' : 'out', e.structure, e.entity]);
      if (e.kind === 'routed') seen.push([e.tick, e.kind, -1, e.entity]);
    }
  }
  return { hash: w.sim.hash(), seen };
}

// BREACH_WORLD_PIN: born 2026-12-22 (GH-3031 S1), read from the first run. It moves when the breach order, its clock, the dead ground, the
// men put out, the walk-in or the fold changes; say why in the commit that moves it. With `demoMode` left out of the fold (the
// falsification) it reads otherwise.
const BREACH_WORLD_PIN = 1433655469;

describe('determinism of a breach world (400-tick replay, GH-3031 S1)', () => {
  it('two runs agree, and the breach goes as the world says: the charge at 125, the team inside at 137, the wall down at 153', () => {
    const a = breachWorldRun();
    const b = breachWorldRun();
    expect(b.hash).toBe(a.hash);
    // Structure 0 is the house and 1 the wall; unit 0 is the cell, 1 the breach team, 2 the sappers.
    expect(a.seen).toEqual([
      [125, 'routed', -1, 0],
      [125, 'structureBreached', 0, 1],
      [137, 'in', 0, 1],
      [153, 'structureDestroyed', 1, 2],
    ]);
  });

  it('the pinned hash', () => {
    expect(breachWorldRun().hash).toBe(BREACH_WORLD_PIN);
  });
});

// ---------------------------------------------------------------------------------------------
// RESTOCK_WORLD_PIN (GH-3282, missile resupply S2): a NEW pin, not a moved one. No other replay in this file registers a `restock_s`
// effect, so `restockLive` is off in all of them and none folds the restock block of hash(); this is the replay that sees it (the
// magazine world has magazines and no supply point, and its pin did not move). The world is `restock-world.test-helper.ts`'s, 1600
// ticks: a carrier (5 s a round), a camp nobody owns and an owned enemy workshop (10 s each) hand rounds to four teams. The test reads
// who was handed a round and when, and what each team fired at, so a change that quietly moves the clock, the cover or the saving rule
// fails here and not only on the number.
//
// RESTOCK_WORLD_PIN: born 2026-12-28 (GH-3282), read from the first run. It moves when the restock rule, the saving rule or the fold
// changes; say why in the commit that moves it.
const RESTOCK_WORLD_PIN = 390974606;

describe('determinism of a restock world (1600-tick replay, GH-3282)', () => {
  const replay = (): { hash: number; handed: Record<string, number[]>; fired: Record<string, string[]>; emptied: Record<string, number[]>; left: number[]; walkerX: number } => {
    const w = restockWorld();
    const name = new Map([[w.saver, 'saver'], [w.camper, 'camper'], [w.walker, 'walker'], [w.cell, 'cell'], [w.hull, 'hull'], [w.rifles, 'rifles']]);
    const handed: Record<string, number[]> = {};
    const fired: Record<string, string[]> = {};
    const emptied: Record<string, number[]> = {};
    for (const e of runRestockWorld(w, RESTOCK_WORLD_TICKS)) {
      if (e.kind === 'restocked') (handed[name.get(e.entity) ?? String(e.entity)] ??= []).push(e.tick);
      if (e.kind === 'storesEmpty') (emptied[name.get(e.entity) ?? String(e.entity)] ??= []).push(e.tick);
      const shooter = e.kind === 'fire' ? name.get(e.shooter) : undefined;
      if (e.kind === 'fire' && shooter !== undefined && shooter !== 'rifles') (fired[shooter] ??= []).push(`${e.tick} ${name.get(e.target) ?? 'men'}`);
    }
    const s = w.sim.state;
    return { hash: w.sim.hash(), handed, fired, emptied, left: [w.saver, w.camper, w.walker, w.cell].map((id) => s.storesLeft[id * 2]), walkerX: s.posX[w.walker] >> 16 };
  };
  it('two runs agree; each team is handed its rounds on the ticks the rules give', () => {
    const a = replay();
    expect(replay()).toEqual(a);
    // SAVER (4, keeps 2): two at the men, then nothing. Quiet from its shot at 27, so 227 counts one and 326 is the 100th (5 s);
    // that third round is above the two it keeps and goes to the men. The hull is in reach at 560 and takes the two it kept.
    // Empty at 580: 780 counts one, 879 is the 100th, fired at the hull on 880. It boards at 1000 and rides until the carrier
    // stops; a rider of a standing carrier gets a round every 100 ticks, and the third (above its two) goes to the men again.
    expect(a.fired.saver).toEqual(['7 men', '27 men', '327 men', '560 hull', '580 hull', '880 hull', '1460 men']);
    expect(a.handed.saver).toEqual([326, 879, 1259, 1359, 1459]);
    expect(a.emptied.saver).toEqual([580, 880]);
    // CAMPER (4, keeps none): all four at the rifles, the last on 317. It is hit until 501 (the rifles are removed at 520), so 701
    // counts one and 900 is the 200th (10 s) by the camp nobody owns; then every 200 until it is full.
    expect(a.fired.camper).toEqual(['257 rifles', '277 rifles', '297 rifles', '317 rifles']);
    expect(a.handed.camper).toEqual([900, 1100, 1300, 1500]);
    expect(a.emptied.camper).toEqual([317]);
    // WALKER (2 of 4, keeps 2): fires nothing, is handed nothing, and stops short of the men at x 36.
    expect([a.fired.walker, a.handed.walker]).toEqual([undefined, undefined]);
    expect(a.walkerX).toBe(28);
    // CELL, side 1 (1 of 4): never fires, and its side's workshop fills it: ticks 199, 399, 599.
    expect([a.fired.cell, a.handed.cell]).toEqual([undefined, [199, 399, 599]]);
    expect(a.left).toEqual([2, 4, 2, 4]);
  });

  it('the pinned hash', () => {
    expect(replay().hash).toBe(RESTOCK_WORLD_PIN);
  });
});
