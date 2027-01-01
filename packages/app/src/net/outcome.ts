/**
 * How a versus match ends (spec §2.3, version one; N1b task 10). The rule is
 * read from sim state alone and checked on hash ticks only, so both machines
 * -- which hold the same state at the same tick -- reach the same result on
 * the same tick without saying a word to each other. Nothing here writes to
 * the sim (invariant 4): it counts what is alive.
 *
 * A room's own endings (a seat surrendered, a seat left) arrive from the
 * room instead, and wait behind the frames the transport still holds
 * (`matchResult`, R-B11): a result the sim reaches while draining them wins.
 *
 * A result the sim reached is told to the room once (`reportOver`, L-1): the
 * room closes itself two minutes after both seats have reported it. That
 * ending (`over`) is no result of its own -- the panel is already up.
 */
import { FLAG_BACKSTOP_MINUTES, units, type ResolvedDoctrine } from '@lions/data';
import { endingLoser, flagSetupRoom, matchCapTicks, matchCapTicksOf, type MatchConfig, type OverResult, type Seat, type TransportStatus, type WinMode } from '@lions/net';
import { isHashTick } from './frame-run';
import { priceUnder } from '../doctrine-prepass';

/** Each side's surviving force value, by SIDE (index 0 is side 0). */
export type Forces = readonly [number, number];

export type MatchOutcome =
  | { kind: 'ongoing' }
  /** `cause`: 'air_only' on an annihilation that left only aircraft; 'held' on a forfeit for holding the match stalled (GH-2958). */
  | { kind: 'won'; side: 0 | 1; by: 'annihilation' | 'surrender' | 'left' | 'forfeit'; cause?: 'air_only' | 'held' }
  /** GH-976: the winner completed its win mode's goal (the enemy camp razed, the points target reached). */
  | { kind: 'won'; side: 0 | 1; by: 'objective'; mode: WinMode }
  /** Decided on surviving unit value (the lead's ruling, 2026-10-13): every
   *  unit on both sides immobile (`stalemate`), or the 25-minute cap (`time`).
   *  GH-976 P3: the cap of a POINTS room is decided on the points instead, the higher score winning; `points` (whole
   *  points by SIDE, index 0 is side 0) is present exactly then, beside the `forces` the other rule would have read. */
  | { kind: 'won'; side: 0 | 1; by: 'stalemate' | 'time'; forces: Forces; points?: Forces }
  /** Both sides wiped (no `mode`), or, in a win-mode room (GH-976 P3), both sides completed the goal on one tick with
   *  nothing to tell them apart: the draw names its `mode` so the panel can say which. */
  | { kind: 'draw'; by: 'mutual'; mode?: WinMode }
  | { kind: 'draw'; by: 'stalemate' | 'time'; forces: Forces; points?: Forces };

/** A decided match: what the end panel shows. */
export type MatchResult = Exclude<MatchOutcome, { kind: 'ongoing' }>;

/** 25 minutes of 20 Hz ticks: the cap of every map but one with a longer `cap_minutes` (GH-913 L8). A
 *  room asks `matchCapTicks(map)` (`@lions/net`), which is this for a map with no longer cap. */
export const MATCH_CAP_TICKS = 25 * 60 * 20;

/** The slice of `Sim` the rule reads. */
export interface OutcomeSim {
  readonly entityCount: number;
  readonly state: {
    readonly side: ArrayLike<number>;
    readonly alive: ArrayLike<number>;
    readonly typeIdx: ArrayLike<number>;
    /** 1 once a unit's weapons are knocked out for good (`firepower_kill`,
     *  `combat_ineffective`): never cleared, and hashed. Such a hull is not a
     *  combat unit (R-B20). */
    readonly firepowerKilled?: ArrayLike<number>;
    /** 1 while a unit is stuck (`mobility_kill`, `combat_ineffective`), and
     *  hashed; `stepMovement` skips such a unit outright. Not for good since
     *  GH-706: a GROUND hull's crew fixes it to slowed after 90 s of quiet (a
     *  workshop clears it too), so only an aircraft's -- a forced landing,
     *  which no crew can re-rig -- is permanent. */
    readonly mobilityKilled: ArrayLike<number>;
  };
  /** GH-1896: whether `side` has had only aircraft alive for the whole grace (`Sim.airOnlyLost`; false with the rule off). Absent in a test
   *  double that predates it: no side is lost that way. */
  airOnlyLost?(side: 0 | 1): boolean;
  readonly unitTypes: readonly {
    readonly id: string;
    readonly weapons: readonly unknown[];
    /** Q16.16 tiles a tick; 0 is a type with no movement at all. */
    readonly stepPerTick: number;
    /** An aircraft: its mobility kill is a forced landing, never field-fixed. */
    readonly isAir: boolean;
    /** A medic's `rescue` block (null on the real sim for every other type): a rescue unit is a support unit,
     *  never a combat unit, whatever its carbines (GH-707, the lead, 30 Oct 2026). */
    readonly rescue?: unknown;
  }[];
}

/** A unit type's value: its logistics cost from the unit data, the number
 *  the cost curve prices (`tools/validate_balance.py`). 0 for a type the data
 *  does not know, so an unknown never tips a result. */
export function unitCost(typeId: string): number {
  const u = (units as Record<string, { cost?: { logistics?: number } } | undefined>)[typeId];
  return u?.cost?.logistics ?? 0;
}

/** Whether unit `i` can never move again: a mobility-killed AIRCRAFT (a
 *  forced landing; GH-706), or a type with no movement. Read from hashed sim
 *  state only, so both seats agree. A stuck GROUND hull is NOT immobile since
 *  GH-706: its crew field-fixes it to slowed after 90 s of quiet, so the fight
 *  can still close. Nor is a pinned, garrisoned, carried, buried, braced or
 *  halted unit: each of those ends, and the sim keeps no flag for them that
 *  says otherwise. */
function immobile(sim: OutcomeSim, i: number): boolean {
  const type = sim.unitTypes[sim.state.typeIdx[i]];
  if (sim.state.mobilityKilled[i] === 1 && type?.isAir === true) return true;
  return (type?.stepPerTick ?? 0) <= 0;
}

/** Whether every living unit of the two playing sides is immobile. */
function allImmobile(sim: OutcomeSim, production?: OutcomeProduction): boolean {
  // A side that can still field a unit can still produce a mover.
  if (production !== undefined && SIDES.some((s) => production.canField(s))) return false;
  const { side: sides, alive } = sim.state;
  for (let i = 0; i < sim.entityCount; i++) {
    if (alive[i] === 0 || (sides[i] !== 0 && sides[i] !== 1)) continue;
    if (!immobile(sim, i)) return false;
  }
  return true;
}

/** Each playing side's surviving value: the sum of its living units' costs. */
export function forcesOf(sim: OutcomeSim, costOf: (typeId: string) => number = unitCost): [number, number] {
  const out: [number, number] = [0, 0];
  const { side: sides, alive, typeIdx } = sim.state;
  for (let i = 0; i < sim.entityCount; i++) {
    const side = sides[i];
    if (alive[i] === 0 || (side !== 0 && side !== 1)) continue;
    out[side] += costOf(sim.unitTypes[typeIdx[i]]?.id ?? '');
  }
  return out;
}

/** The higher surviving value wins; equal values draw. */
function byForces(sim: OutcomeSim, by: 'stalemate' | 'time', costOf: (typeId: string) => number): MatchResult {
  const forces = forcesOf(sim, costOf);
  if (forces[0] === forces[1]) return { kind: 'draw', by, forces };
  return { kind: 'won', side: forces[0] > forces[1] ? 0 : 1, by, forces };
}

/** The cap or a stalemate of a camp room that kept playing past a wipe (GH-976 `after_camp`): the side with an armed unit
 *  wins whatever the surviving value says, because `byForces` counts unarmed value and could hand the win to the wiped side.
 *  `by` stays the real ending (`stalemate`, `time`), so a tally sees a wipe that was never razed; `forces` rides along. */
function armedWins(sim: OutcomeSim, side: 0 | 1, by: 'stalemate' | 'time', costOf: (typeId: string) => number): MatchResult {
  return { kind: 'won', side, by, forces: forcesOf(sim, costOf) };
}

/** The cap of a POINTS room (GH-976 P3): nobody reached the target, so the higher score wins and a level score is a draw.
 *  The design's intent is that the goal decides, and a side that sat on the ground it held for 25 minutes has played the
 *  race; surviving value would let a side that never took a zone win it. Compared on the exact integer units (a score runs
 *  in 1/1200ths of a point), shown in whole points. `forces` rides along as the other rule would have read it. */
function byPoints(sim: OutcomeSim, goals: OutcomeGoals, costOf: (typeId: string) => number): MatchResult {
  const forces = forcesOf(sim, costOf);
  const points: Forces = [goals.scoreOf(0), goals.scoreOf(1)];
  const a = goals.scoreUnitsOf(0);
  const b = goals.scoreUnitsOf(1);
  if (a === b) return { kind: 'draw', by: 'time', forces, points };
  return { kind: 'won', side: a > b ? 0 : 1, by: 'time', forces, points };
}

/** The two playing sides. A third (civilians) neither keeps a side standing nor wins. */
const SIDES: readonly (0 | 1)[] = [0, 1];

/** Whether `side` still has a living unit that can fight: one that carries a
 *  weapon and has not had its firepower knocked out. A drone, a truck, a
 *  dozer or a hull whose guns are gone for good cannot win a fight, so it
 *  does not keep a side standing (spec §2.3: "no combat unit alive"; R-B20) --
 *  otherwise a beaten side holds the match to the 25-minute draw. Nor does a
 *  rescue unit (the Nemala medic team carries carbines to defend itself): a
 *  side with only medics left has lost (GH-707, 30 Oct 2026). */
export function armedStanding(sim: OutcomeSim, side: 0 | 1): boolean {
  const { side: sides, alive, typeIdx, firepowerKilled } = sim.state;
  for (let i = 0; i < sim.entityCount; i++) {
    if (alive[i] === 0 || sides[i] !== side) continue;
    if (firepowerKilled?.[i] === 1) continue;
    const type = sim.unitTypes[typeIdx[i]];
    if ((type?.weapons.length ?? 0) > 0 && (type?.rescue ?? null) === null) return true;
  }
  return false;
}

/** What a win-mode room adds to the win rule (GH-976): which sides have completed their goal. Absent -- every
 *  annihilation room -- the rule is the existing one, exactly. */
export interface OutcomeGoals {
  readonly mode: WinMode;
  /** Whether `side` has completed a primary objective of its own. */
  sideWon(side: 0 | 1): boolean;
  /** `side`'s score in exact integer units, the tie-break when both complete on one tick; 0 with no score. */
  scoreUnitsOf(side: 0 | 1): number;
  /** `side`'s score in whole points (GH-976 P3), what a points room's panel shows; 0 with no score. */
  scoreOf(side: 0 | 1): number;
  /** GH-976: the camp mode's `wipe` rule. `after_camp`: a side with no armed unit does not lose while its camp stands
   *  (the other side has not razed it); at the cap or a stalemate it loses. Absent or `ends`: a wipe ends the match. */
  readonly campWipe?: 'ends' | 'after_camp';
  /** The sim tick `side` completed its goal on, or -1 while it has not (GH-976 P2): the first to finish wins. */
  completeTickOf(side: 0 | 1): number;
}

/** The slice of `MatchWorld` that `goalsOf` reads. */
export interface GoalsWorld {
  readonly runtime: {
    sideWon(side: 0 | 1): boolean;
    scoreUnitsOf(side: 0 | 1): number;
    scoreOf(side: 0 | 1): number;
    completeTickOf(side: 0 | 1): number;
  } | null;
  readonly winMode: WinMode | null;
  readonly campWipe?: 'ends' | 'after_camp';
}

/** The goals of a win-mode room, or undefined for annihilation (and for any world with no mode). */
export function goalsOf(w: GoalsWorld): OutcomeGoals | undefined {
  const runtime = w.runtime;
  if (runtime === null || w.winMode === null) return undefined;
  return { mode: w.winMode, sideWon: (s) => runtime.sideWon(s), scoreUnitsOf: (s) => runtime.scoreUnitsOf(s), scoreOf: (s) => runtime.scoreOf(s), completeTickOf: (s) => runtime.completeTickOf(s), campWipe: w.campWipe ?? 'ends' };
}

/** The goal's verdict, or null while no side has completed one. `outcomeOf` asks only on a hash window (every 20
 *  ticks), so two sides can both have finished by the time it asks. The FIRST to finish wins (GH-976 P2): each
 *  objective stores the sim tick it completed on (`completeTickOf`, a snapshot row), so a side that reached the
 *  target 1-19 ticks before the other wins even if the other overshot by more. Only the SAME tick falls to the
 *  score, the larger winning, and level scores are a mutual end. Read from state both machines share (the
 *  runtime's objectives, hashed through its digest). */
function goalOutcome(goals: OutcomeGoals): MatchResult | null {
  const a = goals.sideWon(0);
  const b = goals.sideWon(1);
  if (!a && !b) return null;
  if (a && b) {
    const ta = goals.completeTickOf(0);
    const tb = goals.completeTickOf(1);
    if (ta !== tb) return { kind: 'won', side: ta < tb ? 0 : 1, by: 'objective', mode: goals.mode };
    const sa = goals.scoreUnitsOf(0);
    const sb = goals.scoreUnitsOf(1);
    if (sa === sb) return { kind: 'draw', by: 'mutual', mode: goals.mode };
    return { kind: 'won', side: sa > sb ? 0 : 1, by: 'objective', mode: goals.mode };
  }
  return { kind: 'won', side: a ? 0 : 1, by: 'objective', mode: goals.mode };
}

/** What an economy room adds to the win rule (N3 Task 5): whether a side that
 *  has no armed unit standing can still field one. Absent -- every mirror
 *  room -- the rule is the units-only rule, exactly. */
export interface OutcomeProduction {
  canField(side: 0 | 1): boolean;
}

/** The slice of `MatchWorld` that `productionOf` reads. */
export interface ProductionWorld {
  readonly runtime: {
    productionLines(side: 0 | 1): readonly { readonly alive: boolean; readonly current: string | null; readonly items: readonly string[] }[];
    logisticsOf(side: 0 | 1): number;
    /** True when the population cap is what refuses `unitId` for `side` (F3's own check). */
    popCapped(unitId: string, side: 0 | 1): boolean;
  } | null;
  readonly factions: readonly ['kdf' | 'sarim', 'kdf' | 'sarim'];
  /** GH-1383 slice 2: each side's resolved doctrine, whose menu and prices the production half of the rule reads. */
  readonly doctrineBySide: readonly [ResolvedDoctrine, ResolvedDoctrine];
  /** GH-976: a win-mode room's runtime is goals-only and has no production to ask about. */
  readonly winMode?: WinMode | null;
  /** Versus field works: a field-works room's runtime is works-only. It is an annihilation room all the same: a side with
   *  no armed unit standing has lost, whatever its purse, for it has nothing to build an army from. */
  readonly fieldWorks?: boolean;
}

/** A unit id the shipped data knows to carry a weapon and not to be a rescue unit (`armedStanding`'s own test). */
function armedType(id: string): boolean {
  const u = (units as Record<string, { weapons?: readonly unknown[]; rescue?: unknown } | undefined>)[id];
  return (u?.weapons?.length ?? 0) > 0 && u?.rescue === undefined;
}

/** The production half of the rule, from state both machines share: the
 *  runtime's lines and purse (hashed through its digest), and the faction's
 *  shipped doctrine menu. `canField(s)` is true when side `s` has a living
 *  line AND (an armed item is queued or in progress on a line, OR its purse
 *  covers the cheapest ARMED unit on its menu). Undefined with no runtime. */
export function productionOf(w: ProductionWorld): OutcomeProduction | undefined {
  const runtime = w.runtime;
  if (runtime === null || (w.winMode ?? null) !== null || w.fieldWorks === true) return undefined;
  return productionFor(runtime, [w.doctrineBySide[0].menu, w.doctrineBySide[1].menu], (id, side) => priceUnder(w.doctrineBySide[side], id, unitCost(id)));
}

/** `productionOf` over an explicit menu per side (the tests' seam). */
export function productionFor(
  runtime: NonNullable<ProductionWorld['runtime']>,
  menus: readonly [readonly string[], readonly string[]],
  /** What `side` pays for `id`: the doctrine's price, else the unit's own. Omitted, the unit's own for both. */
  priceOf: (id: string, side: 0 | 1) => number = (id) => unitCost(id)
): OutcomeProduction {
  return {
    canField(side) {
      const lines = runtime.productionLines(side).filter((l) => l.alive);
      if (lines.length === 0) return false;
      if (lines.some((l) => (l.current !== null && armedType(l.current)) || l.items.some(armedType))) return true;
      // An armed menu unit the side can both afford and fit under its population cap: what
      // `requestBuild` would actually accept (Task 5 review, minor 1).
      const purse = runtime.logisticsOf(side);
      return menus[side].some((id) => armedType(id) && priceOf(id, side) <= purse && !runtime.popCapped(id, side));
    },
  };
}

/** Spec §2.3, version one, read from sim state alone so both machines agree:
 *  a side with no living armed unit has lost; both on the same tick is a
 *  draw. With both standing, the lead's ruling (2026-10-13) settles two more
 *  cases by surviving unit value (`forcesOf`), the higher total winning and
 *  equal totals drawing: every living unit on both sides immobile (nothing
 *  can ever close the distance -- a stalemate, ended at once), and the
 *  cap (25 minutes, or the map's `cap_minutes`; `capTicks`), which until then
 *  was always a draw. There is no production
 *  in a sandbox, so the counts are the whole test. In a POINTS room the cap is decided on the points instead (GH-976 P3:
 *  the higher score wins, a level score draws); every other room, and a stalemate, still reads surviving value. */
export function outcomeOf(sim: OutcomeSim, tick: number, costOf: (typeId: string) => number = unitCost, production?: OutcomeProduction, capTicks: number = MATCH_CAP_TICKS, goals?: OutcomeGoals): MatchOutcome {
  // GH-976: a goal completed beats everything below it (a side that razed the camp as its last unit fell has won).
  if (goals !== undefined) {
    const g = goalOutcome(goals);
    if (g !== null) return g;
  }
  // GH-1896 (the lead's ruling of 30 Nov 2026): a side whose every living unit has been an aircraft for the whole grace has lost, whatever its
  // aircraft are armed with (a force with nothing that can shoot one cannot end the match otherwise; passengers in a carrier count as ground units).
  // The sim latches a loss when the 1,200 ticks run out (GH-3316), so reading it up to 19 ticks later, on a hash tick, changes nothing: a ground
  // unit fielded in between does not cancel it. Off with the rule off (campaigns, every sim a room did not switch on), so `airOnlyLost` is
  // always false there.
  const wouldStand = SIDES.filter((side) => armedStanding(sim, side) || production?.canField(side) === true);
  // The rule decides between two sides that would both stand; a side alone in `wouldStand` has already won the ordinary way (the other has nothing
  // armed), and its own expired clock must not turn that into a draw on a hash tick that sees both facts at once.
  const standing = wouldStand.length === 2 ? wouldStand.filter((side) => sim.airOnlyLost?.(side) !== true) : wouldStand;
  if (standing.length === 0) return { kind: 'draw', by: 'mutual' };
  // GH-976 `wipe: after_camp`: a lone survivor has not won yet -- the wiped side's camp stands until it is razed
  // (`goalOutcome` above is the win). The match runs on to the goal, a stalemate or the cap, where the armed side wins.
  const razeOn = standing.length === 1 && goals !== undefined && goals.mode === 'camp' && goals.campWipe === 'after_camp';
  if (standing.length === 1 && !razeOn) return { kind: 'won', side: standing[0], by: 'annihilation', ...(wouldStand.length === 2 ? { cause: 'air_only' as const } : {}) };
  if (allImmobile(sim, production)) return razeOn ? armedWins(sim, standing[0], 'stalemate', costOf) : byForces(sim, 'stalemate', costOf);
  if (tick >= capTicks) {
    if (razeOn) return armedWins(sim, standing[0], 'time', costOf);
    return goals !== undefined && goals.mode === 'points' ? byPoints(sim, goals, costOf) : byForces(sim, 'time', costOf);
  }
  return { kind: 'ongoing' };
}

/** The rule, asked only on the frame that closes a hash window (`isHashTick`,
 *  keyed by the FRAME's tick like the hash itself): both seats run the same
 *  frames into the same state, so both decide on the same tick, and the
 *  hash sent on that tick covers the state the decision was read from. The
 *  cap is measured on the sim's own tick count. Null while it is ongoing,
 *  on any other tick, and without a room. */
export function hashTickOutcome(frameTick: number, config: MatchConfig | null, sim: OutcomeSimAt, production?: OutcomeProduction, goals?: OutcomeGoals): MatchResult | null {
  if (!isHashTick(frameTick, config)) return null;
  // The cap is the ROOM's (GH-913 L8, GH-976 R0.8): 25 minutes, the longer one its map's rules file declares, or 30 in a flag set-up room.
  const cap = config === null ? matchCapTicks(undefined) : matchCapTicksOf(config);
  const o = outcomeOf(sim, sim.tickCount, unitCost, production, effectiveCapTicks(config, sim, cap), goals);
  return o.kind === 'ongoing' ? null : o;
}

/** `FLAG_BACKSTOP_MINUTES` in 20 Hz ticks. */
export const FLAG_BACKSTOP_TICKS = FLAG_BACKSTOP_MINUTES * 60 * 20;

/** The sim slice the decision reads on top of `OutcomeSim`: its tick, and (a flag set-up room only) the bell. Both are
 *  optional so a world with no set-up, and every test double that predates it, reads as "no backstop". */
export type OutcomeSimAt = OutcomeSim & { readonly tickCount: number; readonly setupActive?: boolean; readonly setupBellTick?: number };

/** The tick a flag set-up room is decided on standing-force value (GH-976 WP6a, lead ruling 9 Nov 2026): the bell tick plus
 *  `FLAG_BACKSTOP_TICKS`. Null in any other room, before the bell (`setupActive` true or unknown), and in a world with no
 *  set-up (`setupBellTick` below 0). Read from the sim's own bell, so both seats and a rejoiner reach the same tick; the
 *  decision is still asked on hash ticks only, so it lands on the first hash tick at or after it. Integer maths only. */
export function flagBackstopTick(config: Pick<MatchConfig, 'winMode' | 'flagSetup'> | null, sim: Pick<OutcomeSimAt, 'setupActive' | 'setupBellTick'>): number | null {
  if (config === null || !flagSetupRoom(config)) return null;
  const bell = sim.setupBellTick;
  if (bell === undefined || bell < 0 || sim.setupActive !== false) return null;
  return bell + FLAG_BACKSTOP_TICKS;
}

/** The cap the rule actually decides a match on (GH-1208): the room's cap, or in a flag set-up room the earlier of that cap
 *  and the backstop (`flagBackstopTick`, `bell + FLAG_BACKSTOP_TICKS`). ONE function, read by both `hashTickOutcome` (the room)
 *  and `capOutcome` (the arena's harness cap), so the two sites cannot drift: the cap is `min(room cap, bell + 12 minutes)`. */
export function effectiveCapTicks(config: Pick<MatchConfig, 'winMode' | 'flagSetup'> | null, sim: Pick<OutcomeSimAt, 'setupActive' | 'setupBellTick'>, cap: number): number {
  const stop = flagBackstopTick(config, sim);
  return stop === null ? cap : Math.min(cap, stop);
}

/** A result this seat's sim reached, and the frame tick it was read on:
 *  what it reports to the room as `over` (L-1). */
export interface LocalDecision { readonly result: MatchResult; readonly tick: number }

/** `hashTickOutcome`, remembered with the frame tick that decided it: the
 *  first decision stands. Both seats read it on the same frame tick, so both
 *  report the same `over` tick. */
export function decideOnHashTick(
  prev: LocalDecision | null, frameTick: number, config: MatchConfig | null, sim: OutcomeSimAt, production?: OutcomeProduction, goals?: OutcomeGoals,
): LocalDecision | null {
  if (prev !== null) return prev;
  const result = hashTickOutcome(frameTick, config, sim, production, goals);
  return result === null ? null : { result, tick: frameTick };
}

/** Tells the room this seat's result as its panel goes up (L-1, R-B26) --
 *  only when the panel shows the result the SIM reached (`matchResult` hands
 *  back that very object). A result taken from the room's own ending (a
 *  surrender, a leave) owes nothing: that room has ended already. The
 *  transport sends one `over` however often it is asked. */
export function reportOver(room: { over(tick: number, result: OverResult): void } | null, shown: MatchResult, local: LocalDecision | null, config: MatchConfig | null): void {
  if (room === null || local === null || config === null || shown !== local.result) return;
  const result = seatResultOf(shown, config);
  if (result !== null) room.over(local.tick, result);
}

/** A sim result as the wire names it (GH-1075 A3 §0.8): by SEAT, because the KDF seat is side 0 whichever seat hosts.
 *  A draw has no winner. `surrender`, `left` and `forfeit` are the room's own endings, never a sim result: null. */
export function seatResultOf(result: MatchResult, config: MatchConfig): OverResult | null {
  if (result.by === 'surrender' || result.by === 'left' || result.by === 'forfeit') return null;
  if (result.kind === 'draw') return { winner: null, by: result.by };
  const seat = config.seats.find((s) => s.side === result.side);
  return seat === undefined ? null : { winner: seat.seat, by: result.by };
}

/** The other playing side. */
function opponentOf(side: 0 | 1): 0 | 1 {
  return SIDES.find((s) => s !== side) ?? side;
}

/** The room's `ended`, as a result for this seat. A surrender, a leave and
 *  a forfeit (60 s disconnected) name the seat that gave the match up
 *  (`endingLoser`, one rule for both seats), and its side loses. A `left`
 *  from an older room names nobody: the seat that left closed its own socket
 *  and never hears it, so whoever hears it stayed and wins. `void` (a desync,
 *  or both seats dropped at once), `expired` and `over` (the room closing
 *  itself after the result the sims reached, L-1) are no result. */
export function roomEndingOutcome(
  reason: string,
  seat: Seat | undefined,
  viewer: 0 | 1,
  sideOfSeat: (seat: Seat) => 0 | 1,
  /** 'held' (GH-2958 part 2): the forfeit was for holding the match stalled, not for a disconnect. */
  cause?: 'held',
): MatchResult | null {
  const loser = endingLoser(reason, seat);
  if (loser !== null && reason === 'forfeit' && cause === 'held') return { kind: 'won', side: opponentOf(sideOfSeat(loser)), by: reason, cause };
  if (loser !== null && (reason === 'surrender' || reason === 'left' || reason === 'forfeit')) return { kind: 'won', side: opponentOf(sideOfSeat(loser)), by: reason };
  if (reason === 'left') return { kind: 'won', side: viewer, by: 'left' };
  return null;
}

/** A versus match that ended with no result for this seat to show. `desync`: the two games disagreed, `tick` where it was found.
 *  `void`: the room stopped the match (both seats dropped at once, or it could store no more). `closed`: the room is gone. That last one
 *  is NOT "nobody won": a seat that was away while its match was forfeited, and comes back after the room was wiped, is told the same
 *  `expired` as a seat whose room really ran out, so its words must not promise that nobody lost. */
export type NoResult = { why: 'desync'; tick: number } | { why: 'void' } | { why: 'closed' };

/** The no-result a room's status says, or null while the match can still have one. Asked only once `matchResult` has said nothing. */
export function noResultOf(s: TransportStatus): NoResult | null {
  if (s.kind === 'desync') return { why: 'desync', tick: s.tick };
  if (s.kind !== 'closed') return null;
  return s.reason === 'void' ? { why: 'void' } : s.reason === 'expired' ? { why: 'closed' } : null;
}

/** What the panel shows after a frame's stepping, or null to keep going
 *  (R-B11). The sim's own result wins: it is the one both seats reach. A
 *  room's ending shows only once `drained` -- the transport yielded nothing
 *  more -- because the frames it still holds were issued before the ending
 *  and may decide the match on a tick the other seat has already reached. */
export function matchResult(local: MatchResult | null, ending: MatchResult | null, drained: boolean): MatchResult | null {
  if (local !== null) return local;
  if (ending !== null && drained) return ending;
  return null;
}
