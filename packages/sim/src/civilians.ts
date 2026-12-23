// What civilians do when a fight arrives — one rule, two callers.
//
// This was a pair of private members of `MissionRuntime`: `stepCivilians` and
// the arrival half of the `evacuate_before` objective. It moved here so the
// SANDBOX can drive the same rule. `?sandbox=<map>&civ` has no mission, so it
// has no runtime, and the only two ways to reach civilian behaviour from there
// were to hand-copy the rule into `packages/app` — a second implementation of
// a game rule, which is the failure mode `SANDBOX_FLAGS` and `zoneContains`
// exist to prevent — or to write `alive = 0` from outside the sim, which
// invariant 4 forbids outright.
//
// So the rule is a small object both callers own an instance of. It is the
// rule the runtime already had, moved: `MissionRuntime` delegates to it. Since
// GH-279 the shepherding trigger is ground-only and applies only in a mission
// that declares an `evacuate_before` (`missionShepherds`), which each caller
// passes in as the `shepherd` option.
//
// Commands in, events out, exactly as before: this queues `move` and `load`
// like any other order source, and the ONE state write it makes — clearing
// `alive` for someone who reached the refuge — is the same write the runtime
// has always made, now made from inside the sim package where it belongs.

import { fx, type Fx } from './fixed';
import { hashWord } from './hash';
import type { Sim } from './sim';

/** Civilians break for the refuge above this suppression (0.3). */
export const CIV_FLEE_AT = 19661;
/** A soldier this close is walking these people out: 4 tiles, squared, in the
 *  Q8.8 form the other radius checks use. Civilians move for exactly one other
 *  reason -- fear -- and an evacuation objective built on fear alone would
 *  reward shooting near them to herd them. */
export const SHEPHERD_RADIUS_SQ = 1048576;

/** How a set of civilians is allowed to be moved. */
export interface CivilianFlightOptions {
  /** A GROUND player unit within SHEPHERD_RADIUS_SQ walks a family out.
   *  False: families move only under fire (GH-279 ruling b). */
  shepherd: boolean;
}

/**
 * Whether a mission shepherds: it declares at least one `evacuate_before`,
 * primary or secondary. The one predicate the runtime and the app read.
 *
 * Without one there is nothing for walking a family out to satisfy, so a
 * soldier passing by moves nobody -- civilians then flee only under fire
 * (GH-279 ruling b).
 */
export function missionShepherds(objectives: readonly { type: string }[]): boolean {
  return objectives.some((o) => o.type === 'evacuate_before');
}

/**
 * The flight and the count, for one set of civilians.
 *
 * Holds the two latches (`fled`, `evacuated`) and nothing else — the id lists
 * stay with the caller, because a mission tracks its civilians for ROE
 * danger-close scans as well and would otherwise keep a second copy.
 */
export class CivilianFlight {
  private readonly fledSet = new Set<number>();
  private readonly evacuatedSet = new Set<number>();

  /** Whether a nearby ground soldier walks a family out (see the options). */
  readonly shepherds: boolean;

  constructor(opts: CivilianFlightOptions) {
    this.shepherds = opts.shepherd;
  }

  /** How many got out. Latched: dying afterwards does not un-count them. */
  get evacuatedCount(): number {
    return this.evacuatedSet.size;
  }

  /** How many of `ids` got out (E3, a group-scoped evacuation). Latched like `evacuatedCount`; no allocation. */
  evacuatedCountIn(ids: readonly number[]): number {
    let n = 0;
    for (const id of ids) if (this.evacuatedSet.has(id)) n++;
    return n;
  }

  /** Whether this civilian has already been counted out. */
  hasEvacuated(id: number): boolean {
    return this.evacuatedSet.has(id);
  }

  /** E12 (GH-1438): count civilian `id` out because the player's side RESCUED him (out of the fight alive as a wounded:
   *  evacuated by a carrier or discharged from an aid post, never merely admitted),
   *  into the same latch an arrival goes into, so every evacuation that counts him sees him once. True when he was not
   *  counted before. The caller decides whether a rescue counts (`counts_rescued`); this writes no sim state, because
   *  the rescue path has already taken him off the map. */
  countRescued(id: number): boolean {
    if (this.evacuatedSet.has(id)) return false;
    this.evacuatedSet.add(id);
    return true;
  }

  /** Whether this civilian has already broken for the refuge. */
  hasFled(id: number): boolean {
    return this.fledSet.has(id);
  }

  /** Sort scratch for `digestInto`, grown on demand and kept, so a steady
   *  state allocates nothing per call. */
  private scratch = new Int32Array(8);

  /** Folds both latches into `h` (N2 Task 6, `MissionRuntime.digest`): fled,
   *  then evacuated, each as its size then its ids ascending. A Set iterates in
   *  insertion order, which is the order the rule met them, so the ids are
   *  sorted here rather than trusted. */
  digestInto(h: number): number {
    h = this.foldSet(h, this.fledSet);
    return this.foldSet(h, this.evacuatedSet);
  }

  private foldSet(h: number, set: ReadonlySet<number>): number {
    const n = set.size;
    if (this.scratch.length < n) {
      const grown = this.scratch.length * 2;
      this.scratch = new Int32Array(grown > n ? grown : n);
    }
    const a = this.scratch;
    let k = 0;
    for (const id of set) {
      // Insertion sort: the sets hold a mission's civilians, a handful to a few dozen.
      let j = k++;
      while (j > 0 && a[j - 1] > id) {
        a[j] = a[j - 1];
        j--;
      }
      a[j] = id;
    }
    h = hashWord(h, n);
    for (let i = 0; i < n; i++) h = hashWord(h, a[i]);
    return h;
  }

  /**
   * Civilians shelter in place until fire lands close, then break for the
   * refuge — once, in fear, not as a controlled unit. They also go when a
   * GROUND soldier reaches them, in a mission that shepherds
   * (`missionShepherds`): that is the player evacuating them, and it is the
   * only way `evacuate_before` can be satisfied without shooting at them.
   *
   * `refuge` is resolved by the caller rather than looked up here, because a
   * mission names a marker and the sandbox synthesises a point.
   *
   * `zone` is the arrival zone (`[x, y, w, h]` in tiles) that `collect` counts
   * people in. When given, a fled civilian who has stopped OUTSIDE it is
   * ordered to the refuge again, wherever he stopped. Without it the rule
   * cannot tell "arrived" from "stalled", and falls back to a distance guess
   * (see the branch below) that strands a porter against a wall just outside a
   * narrow zone.
   */
  step(
    sim: Sim,
    civIds: readonly number[],
    playerIds: readonly number[],
    refuge: readonly [Fx, Fx],
    zone?: readonly number[]
  ): void {
    const st = sim.state;
    const [rx, ry] = refuge;
    for (const civ of civIds) {
      if (st.alive[civ] === 0) continue;
      // GH-707: a civilian downed in place (any woundState but NONE) is no longer a family
      // that can flee or be walked out: no order, no fled latch. He leaves only by rescue
      // (D5). Without wound content every woundState is 0 and this skips nobody.
      if (st.woundState[civ] !== 0) continue;
      if (this.fledSet.has(civ)) {
        // Already ordered out -- but the order can be LOST, and the latch used
        // to make that permanent. `fledSet` is added before boarding is even
        // attempted, so a civilian whose transport dies mid-run is set down
        // wherever the wreck fell with no order, and every later tick skipped
        // it on the strength of the latch. `evacuate_before` then never
        // completed: no error, the objective simply hung.
        //
        // Re-order only one that has actually STOPPED. Riding and walking are
        // both progress, and an evacuated civilian is already `alive = 0`
        // (`collect` clears it on arrival), so this cannot re-order someone
        // who is done.
        if (st.carriedBy[civ] >= 0) continue;
        if (st.moving[civ] === 1) continue;
        if (zone !== undefined) {
          // Inside the arrival zone the civilian is the collector's, not this
          // rule's: `collect` counts him on its next call, so an order here
          // would be a dead command. Outside it he is stalled, however close to
          // the refuge he stands. The old "within 4 tiles" guard stopped a
          // porter pinned against a wall one tile short of a 1x1 zone for the
          // rest of the mission. A refuge outside its own zone is an authoring
          // fault the mission loader and the sandbox both refuse, so the
          // re-order cannot loop on a point that can never count.
          const tx = st.posX[civ] >> 16;
          const ty = st.posY[civ] >> 16;
          if (tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3]) continue;
        } else {
          const rdx = (fx.sub(st.posX[civ], rx) >> 8) | 0;
          const rdy = (fx.sub(st.posY[civ], ry) >> 8) | 0;
          // No zone to test against: standing on the refuge and still not
          // counted means the refuge point sits outside its own evacuation
          // zone -- an authoring fault. Re-ordering there would queue one dead
          // command every tick for the rest of the mission, so it stops here.
          if (rdx * rdx + rdy * rdy <= SHEPHERD_RADIUS_SQ) continue;
        }
        // `exact`: the refuge is a point a RULE chose, not a click, and the
        // evacuation zone is drawn around it -- a formation slot beside it
        // can sit outside that zone, so this order opts out of being placed.
        sim.queueCommand({ kind: 'move', ids: [civ], x: rx, y: ry, exact: true });
        continue;
      }
      // A buried civilian cannot be reached, shepherded, or moved — and
      // the latch is set before the order is confirmed, so evaluating one
      // here would freeze it out of `evacuate_before` forever (the same
      // latch-before-confirm shape as the dead-transport debt).
      if (st.tunnelIn[civ] >= 0) continue;
      let leaving = st.suppression[civ] > CIV_FLEE_AT;
      if (!leaving && this.shepherds) {
        for (const p of playerIds) {
          // A buried soldier reaches nobody: his coordinates name a tile he
          // is not standing on.
          if (st.alive[p] === 0 || st.tunnelIn[p] >= 0) continue;
          // An aircraft overhead walks nobody out (GH-279 ruling a).
          if (sim.unitTypes[st.typeIdx[p]].isAir) continue;
          const dx = (fx.sub(st.posX[civ], st.posX[p]) >> 8) | 0;
          const dy = (fx.sub(st.posY[civ], st.posY[p]) >> 8) | 0;
          if (dx * dx + dy * dy <= SHEPHERD_RADIUS_SQ) {
            leaving = true;
            break;
          }
        }
      }
      if (!leaving) continue;
      this.fledSet.add(civ);

      // Prefer boarding a nearby transport with free slots — civilians
      // ride to the compound instead of walking.
      let boarded = false;
      for (const p of playerIds) {
        // Nor does anyone board a hull that is under the earth.
        if (st.alive[p] === 0 || st.tunnelIn[p] >= 0) continue;
        const ptype = sim.unitTypes[st.typeIdx[p]];
        // A rotor beside the family is no ride either (D3): the same rule as
        // the shepherd loop above.
        if (ptype.isAir) continue;
        if (ptype.transportSlots === 0) continue;
        if (sim.passengerCount(p) >= ptype.transportSlots) continue;
        // GH-2206: only a hull whose seats would take him. A medic team's one seat is a stretcher (`can_carry:
        // ["wounded"]`, and an ambulance's four are the same), which seating refuses a resident; choosing it sent him
        // walking to the medic, and after it, before the re-order turned him for the refuge. The seating rule answers,
        // never a copy of it.
        if (!sim.wouldSeat(p, civ)) continue;
        const dx2 = (fx.sub(st.posX[civ], st.posX[p]) >> 8) | 0;
        const dy2 = (fx.sub(st.posY[civ], st.posY[p]) >> 8) | 0;
        if (dx2 * dx2 + dy2 * dy2 <= SHEPHERD_RADIUS_SQ) {
          sim.queueCommand({ kind: 'load', ids: [civ], carrier: p });
          boarded = true;
          break;
        }
      }
      // `exact` for the same reason as the re-order above: a rule chose this
      // point, so the walk to it is not a formation's to place.
      if (!boarded) sim.queueCommand({ kind: 'move', ids: [civ], x: rx, y: ry, exact: true });
    }
  }

  /**
   * Everyone standing inside `zone` who has not been counted yet: latched,
   * cleared from the sim, and RETURNED.
   *
   * Returned rather than announced, because the two callers announce
   * differently — a mission emits `MissionEvent`s with its own tick, the
   * sandbox builds the same events with the sim's. What must not differ is
   * WHO: `alive = 0` is the only record that a civilian left the map and it is
   * the identical record a casualty leaves, so the renderer can only tell a
   * rescue from a killing by being told. Clearing `alive` and returning the id
   * happen in the same branch under the same guard, so exactly one id comes
   * back per civilian and never one who died.
   */
  collect(sim: Sim, civIds: readonly number[], zone: readonly number[]): number[] {
    const out: number[] = [];
    const st = sim.state;
    for (const civ of civIds) {
      if (this.evacuatedSet.has(civ) || st.alive[civ] === 0) continue;
      if (this.standsIn(sim, civ, zone)) {
        this.evacuatedSet.add(civ);
        st.alive[civ] = 0;
        out.push(civ);
      }
    }
    return out;
  }

  /** Whether civilian `civ`, alive and not yet counted, stands in `zone` (`[x, y, w, h]` in tiles) as one who has ARRIVED:
   *  the one rule `collect` counts an arrival by, and the ledger's read of a late arrival (GH-3023) shares it so the two
   *  cannot drift. Reads; writes nothing. */
  standsIn(sim: Sim, civ: number, zone: readonly number[]): boolean {
    const st = sim.state;
    // E3: a mission hands in a GROUP's ids, and a group name is not owned by one side: a soldier whose placement
    // shares a civilian group's name is never counted out and taken off the map. Every id a caller passed before
    // E3 was a civilian, so this skips nobody there.
    if (st.side[civ] !== 2) return false;
    // The same rule livingIn and contestedIn were fixed for: a buried body's
    // coordinates name a tile it is not standing on. Counting one here
    // evacuates a family that never moved, deletes it, and writes the
    // fabricated rescue into the ledger.
    if (st.tunnelIn[civ] >= 0) return false;
    // GH-707: a DOWN or STABILISED civilian lying in the zone has not reached the refuge --
    // he was shot there, or crawled there. He leaves only by rescue (D5), and the rescue
    // path, not this one, takes him off the map and his side's wounded count.
    if (st.woundState[civ] !== 0) return false;
    const tx = st.posX[civ] >> 16;
    const ty = st.posY[civ] >> 16;
    return tx >= zone[0] && tx < zone[0] + zone[2] && ty >= zone[1] && ty < zone[1] + zone[3];
  }
}
