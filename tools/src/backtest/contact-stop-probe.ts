// A vehicle whose order ends short because a stopped hull would overlap it at its goal (GH-2962). REPORT-ONLY.
// Run: pnpm contact-stop:probe                       the isolated case, real hulls (seconds)
//      pnpm contact-stop:probe -- --missions=<seed>  every winning plan of `pnpm playtest` on that seed (minutes)
//      pnpm contact-stop:probe -- --versus=<a>..<b>  every offered versus cell, placed forces, seeds a to b
//      --json=<path> writes a run's records; --report=<a.json>,<b.json> adds several up.
//
// TWO readings, because the obvious one cannot see the fault:
//   - a CONTACT STOP: the B+ rule of GH-421 ended a vehicle's leg where it stood (`sepDiag` kind 2). The order is gone
//     afterwards (`moving` 0), so nothing that looks for a live order will find it. B+ also does this ON PURPOSE, so
//     each stop is classed (`StopClass`) and only a goal BEYOND a parked hull and clear of it is the issue's case.
//   - a STALL: a vehicle with a live order that has not moved for 10 s beside a stationary hull (the count the issue
//     asks for), classed by the sim's own reason for holding it.
// The hook is a read of a finished tick. Float maths is fine here: this file is a tool, never the sim.
import { readFileSync, writeFileSync } from 'node:fs';
import { FM_DUTY_WAIT, ONE, Sim, TICKS_PER_SECOND, fx, type Command, type UnitTypeJson } from '@lions/sim';
import { units, type MapId } from '@lions/data';
import { isMain } from '../../is-main.mjs';
import { capsuleOverlap, hullCapsule } from '../../../packages/sim/src/separation';

export const STALL_TICKS = 10 * TICKS_PER_SECOND;
/** "Beside": centres within the two hulls' reach plus this, in tiles. */
export const BESIDE_SLACK = 0.5;

/**
 * `shared goal`: the blocker is bound for (or stopped on) the same goal tile: the queue B+ is there to make.
 * `taken spot`: the goal point is inside the blocker's body, so nobody could stand there.
 * `beyond`: neither, and the goal is on the far side of the blocker: the issue's case.
 * `near side`: neither, and the goal is short of it (the mover's own hull at the goal would have touched it).
 */
export type StopClass = 'shared goal' | 'taken spot' | 'beyond' | 'near side';

export interface Stop {
  unit: string;
  /** The entity: a bot that re-orders logs the same vehicle again, so distinct vehicles are counted too. */
  id: number;
  side: number;
  /** Tiles from where it ended to the goal of the leg that was cut. */
  short: number;
  /** The goal lay beyond the blocker, seen from where the mover ended. */
  past: boolean;
  cls: StopClass;
  blocker: 'hull' | 'hulk' | 'foot';
  friendly: boolean;
  attackMove: boolean;
  /** A queued leg followed, so the unit is still under orders. */
  ordered: boolean;
}

export interface Stall {
  unit: string;
  why: 'waiting-formation' | 'disabled' | 'pinned' | 'at-work' | 'other';
  /** Where to look: the unit, the tick, its valve count, and where it stood and was bound, in tiles. */
  id: number;
  tick: number;
  sepWait: number;
  x: number;
  y: number;
  gx: number;
  gy: number;
}

/**
 * Why a vehicle came to rest (GH-2990), first match wins:
 * `contact`: B+ ended its leg against a stopped hull (a contact stop, above).
 * `halt`, `unload`, `order`: a command for it was applied on that tick: a halt, an unload, any other.
 * `immobilised`: its tracks or wheels are gone.
 * `valve`: it reached its goal with the separation valve open, so it had been driving THROUGH hulls to get there.
 * `formation`: it reached its goal as a member of a formation (a slot, or a checkpoint).
 * `arrived`: it reached its goal, none of the above.
 * `work`: short of its goal on an order that ends in reach of its object: demolish, garrison, load.
 * `fire`: short of its goal on a chase or with a target: it stopped to fire. (An attack-mover halted to fire keeps its
 * order, so it is never a rest; the overlap spells below count it, as `engaged`.)
 * `other`: short of its goal, none of the above.
 */
export type RestCause = 'contact' | 'halt' | 'unload' | 'order' | 'immobilised' | 'valve' | 'formation' | 'arrived' | 'work' | 'fire' | 'other';
export const REST_CAUSES: readonly RestCause[] = ['arrived', 'formation', 'valve', 'contact', 'work', 'fire', 'halt', 'unload', 'order', 'immobilised', 'other'];
/** Orders whose leg ends in reach of an object, not on a point. */
const WORK_ORDERS: readonly Command['kind'][] = ['demolish', 'garrison', 'load'];
/** "Reached its goal": within this of it, in tiles. A leg ends on the goal point or on its tile. */
export const AT_GOAL_TILES = 0.75;
/** The separation valve is open from this many blocked ticks (`SEP_VALVE_TICKS`, tuning.ts; a tool never imports
 *  tuning, and the probe's test pins this copy against it). */
export const VALVE_OPEN = 40;
/** "Deep" in the report: a body more than this far inside another, in tiles. */
export const DEEP_TILES = 0.3;
/** Commands that leave a vehicle's leg as it is: they are not "its last order". */
const NOT_AN_ORDER: readonly Command['kind'][] = ['setStance', 'smoke', 'reveal', 'callStrike'];

/** A vehicle that came to rest (its order ended) with its body inside another stationary vehicle's. `depth` in tiles. */
export interface RestOverlap {
  unit: string;
  id: number;
  with: string;
  depth: number;
  /** GH-2990. Absent in a record from before it. */
  cause?: RestCause;
}

/**
 * How two stationary vehicles came to overlap (GH-2990): a rest cause, when one of them came to rest that tick, or
 * `engaged`: one of them, an attack-mover, halted to fire that tick (it keeps its order);
 * `spawn`: one of them was not in the world the tick before; `unloaded`: one was being carried;
 * `turn`: neither moved, one turned where it stood; `shoved`: one changed place though it has no order;
 * `unknown`: none of those.
 */
export type OnsetCause = RestCause | 'engaged' | 'spawn' | 'unloaded' | 'turn' | 'shoved' | 'unknown';
export const ONSET_CAUSES: readonly OnsetCause[] = [...REST_CAUSES, 'engaged', 'spawn', 'unloaded', 'turn', 'shoved', 'unknown'];
/** The causes where the sim itself chose where a leg ended. With `into` (below), what "a move never ends inside a stopped hull" could remove. */
export const ENDS_BY_THE_SIM: readonly OnsetCause[] = ['arrived', 'formation', 'valve', 'contact', 'work', 'fire'];

/**
 * How two bodies first came to overlap while at least one was under way (GH-2990):
 * `valve`: a vehicle under way had its separation valve open on that tick (its blocked count was at the valve's 2 s);
 * `held`: one had a blocked count above zero, its valve not open; `free`: neither had any.
 * The second word is who was under way: `one` (the other stood) or `both`.
 * These are the state on the tick the bodies first overlapped, not a proof of cause: a blocked count decays only
 * over free ticks, so `held` can be left over from an earlier hold.
 */
export type Made = 'valve one' | 'valve both' | 'held one' | 'held both' | 'free one' | 'free both';
export const MADES: readonly Made[] = ['valve one', 'valve both', 'held one', 'held both', 'free one', 'free both'];

/**
 * One spell of two vehicles overlapping: it begins on the first tick both are stationary with their bodies overlapping,
 * and ends when the bodies part (or one is destroyed or carried, or the run ends). One of them going under way for a
 * tick while still inside the other does not end it; only the ticks both are stationary are counted.
 */
export interface Onset {
  a: string;
  b: string;
  cause: OnsetCause;
  friendly: boolean;
  /** The first spell of this pair in the run: a pair can part and overlap again. */
  first: boolean;
  /** One of them stopped this tick and the other was ALREADY stationary the tick before: it stopped inside a stopped hull. */
  into: boolean;
  /** Their bodies already overlapped the tick before, with at least one of them under way: the overlap was made in motion. */
  before: boolean;
  /** For a spell made in motion: how the two bodies first came to overlap (`Made`). Absent when it was not, or not seen. */
  made?: Made;
  /** Ticks of the spell with the bodies more than `DEEP_TILES` inside each other (both stationary). */
  deep: number;
  /** Deepest overlap over the ticks both were stationary, tiles. */
  depth: number;
  /** Sampled ticks both were stationary and overlapping. */
  ticks: number;
  /** The bodies still overlapped when the run ended. */
  open: boolean;
}

/** How far i's hull is inside j's, in tiles (0 or less: apart or touching). */
export function hullDepth(sim: Sim, i: number, j: number): number {
  const cap = new Int32Array(10);
  [i, j].forEach((k, n) => {
    const t = sim.unitTypes[sim.state.typeIdx[k]];
    hullCapsule(sim.state.posX[k], sim.state.posY[k], sim.state.facing[k], t.sepHalfLen, t.sepHalfWid, t.sepCentre, cap, n * 5);
  });
  return capsuleOverlap(cap, 0, 5, new Int32Array(4)) / ONE;
}

/** What one game yielded. */
export interface GameRecord {
  name: string;
  /** The mission or the versus map: what "how many places" counts. */
  group: string;
  /** A mission run that did not end as its plan expects (other seeds than the pinned one). */
  offPlan: boolean;
  /** Times a vehicle went from standing to under a move order. */
  spells: number;
  stops: Stop[];
  stalls: Stall[];
  /** Times a vehicle's order ended and it stood. */
  rests: number;
  overlaps: RestOverlap[];
  /** Pairs of stationary vehicles whose bodies overlap at the last sampled tick, however they got there. */
  overlapPairsAtEnd: number;
  /** GH-2990: rests by cause, and every spell of two stationary vehicles overlapping. Absent in a record from before it. */
  restsBy?: Partial<Record<RestCause, number>>;
  onsets?: Onset[];
  /** GH-2990's rule: every stop it refused. Absent on a sim without the rule, and in a record from before it. */
  refusals?: Refusal[];
}

/** A stop the pass-through rule refused, from the first tick the column says so to the first it does not. */
export interface Refusal {
  unit: string;
  id: number;
  /** The tick of its first sample. */
  tick: number;
  /** `halt`: a halt to fire (the vehicle drove on along its route). `end`: the end of a leg (it cleared). `hold`:
   *  the hold of an attack order (it cleared; a clearing that began under an attack order, which a leg's end never
   *  does). */
  kind: 'halt' | 'end' | 'hold';
  /** Sampled ticks the refusal lasted. */
  ticks: number;
  /** Straight-line tiles from where the stop was refused to where the refusal ended. */
  tiles: number;
  /** Whether it ended more than 0.1 tile inside a stationary hull (it ran out, or had no way on). */
  inside: boolean;
  /** A halt refusal that ran into the end of its leg and went on as a clearing. */
  intoEnd: boolean;
  /** Still running when the game ended. */
  open: boolean;
}

/** The pass-through rule's ranges, as tuning.ts has them (pinned in the spec). */
export const THRU_TICKS = 120;
export const THRU_CLEAR = 128;
/** 0 nothing, 1 a refused halt, 2 a refused end of a leg. */
export function refusalState(p: number): 0 | 1 | 2 {
  return p >= 1 && p <= THRU_TICKS ? 1 : p > THRU_CLEAR && p < THRU_HELD ? 2 : 0;
}

/** The private columns the tracker reads. */
interface Columns {
  goalX: Int32Array;
  goalY: Int32Array;
  attackMove: Uint8Array;
  engaging: Uint8Array;
  fmDuty: Uint8Array;
  brace: Uint8Array;
  fmGroup: Int16Array;
  fmLive: boolean;
  /** GH-2990's pass-through rule; absent on a sim that does not have it. */
  sepThru?: Uint8Array;
}

/** `sepThru` values under which a hull's stop has been refused and it drives on (1..248: tuning.ts' SEP_THRU_*). */
export const THRU_HELD = 255;
/** An attack-mover that holds a target and has halted on it: not one whose halt the pass-through rule refused. */
export function haltedToFire(c: { attackMove: Uint8Array; engaging: Uint8Array; sepThru?: Uint8Array }, i: number): boolean {
  if (c.attackMove[i] !== 1 || c.engaging[i] !== 1) return false;
  const p = c.sepThru === undefined ? 0 : c.sepThru[i];
  return p === 0 || p >= THRU_HELD;
}

/** What the pair tracker remembers of a vehicle from the tick before. */
const SEEN_STILL = 1;
const SEEN_GROUND = 2;

/** Feed it every finished tick of one sim. */
export class ContactTracker {
  readonly stops: Stop[] = [];
  readonly stalls: Stall[] = [];
  spells = 0;
  rests = 0;
  readonly overlaps: RestOverlap[] = [];
  private read = 0;
  private readonly cap = new Int32Array(10);
  private readonly out = new Int32Array(4);
  private readonly wasMoving: Uint8Array;
  private readonly lastX: Int32Array;
  private readonly lastY: Int32Array;
  private readonly lastGoalX: Int32Array;
  private readonly lastGoalY: Int32Array;
  private readonly still: Int32Array;
  private readonly counted: Uint8Array;
  // GH-2990.
  readonly restsBy: Partial<Record<RestCause, number>> = {};
  readonly onsets: Onset[] = [];
  /** The spells now open, by pair key (lower id * capacity + higher id); and every pair that has had one. */
  private readonly open = new Map<number, Onset>();
  private readonly met = new Set<number>();
  /** Pairs whose bodies overlap now, and how that began if at least one of the two was under way when it did. */
  private readonly touching = new Map<number, Made>();
  /** Pairs whose bodies overlapped the tick before, moving or not. */
  private over = new Set<number>();
  private readonly ground: number[] = [];
  private readonly stillNow: Uint8Array;
  /** This tick: B+ ended this vehicle's leg; and the cause of the rest it came to, as an index into REST_CAUSES + 1. */
  private readonly contactNow: Uint8Array;
  private readonly restNow: Uint8Array;
  /** The last command queued for a vehicle, and the tick count it was queued at. */
  private readonly cmdKind: (Command['kind'] | undefined)[] = [];
  private readonly cmdAt: Int32Array;
  private readonly seen: Uint8Array;
  /** Ever seen alive, on the ground or carried: a vehicle that is not was placed or built this tick. */
  private readonly known: Uint8Array;
  private readonly seenFacing: Int32Array;
  private readonly seenX: Int32Array;
  private readonly seenY: Int32Array;
  private readonly ids: number[] = [];
  /** GH-2990's rule: the refusals, and for each vehicle the one now running (state, first tick, where it began). */
  readonly refusals: Refusal[] = [];
  private readonly refState: Uint8Array;
  private readonly refHold: Uint8Array;
  private readonly refTicks: Int32Array;
  private readonly refX: Int32Array;
  private readonly refY: Int32Array;

  constructor(readonly sim: Sim) {
    sim.sepDiag.on = true;
    const n = sim.capacity;
    this.contactNow = new Uint8Array(n);
    this.restNow = new Uint8Array(n);
    this.cmdAt = new Int32Array(n).fill(-9);
    this.stillNow = new Uint8Array(n);
    this.seen = new Uint8Array(n);
    this.known = new Uint8Array(n);
    this.seenFacing = new Int32Array(n);
    this.seenX = new Int32Array(n);
    this.seenY = new Int32Array(n);
    this.refState = new Uint8Array(n);
    this.refHold = new Uint8Array(n);
    this.refTicks = new Int32Array(n);
    this.refX = new Int32Array(n);
    this.refY = new Int32Array(n);
    // Commands are read on their way in. An own property that is not enumerable: nothing that lists the sim's
    // properties sees it, and the sim's own method runs unchanged.
    const queue = sim.queueCommand.bind(sim);
    Object.defineProperty(sim, 'queueCommand', {
      enumerable: false,
      configurable: true,
      value: (cmd: Command): void => {
        if ('ids' in cmd && !NOT_AN_ORDER.includes(cmd.kind)) {
          for (const id of cmd.ids) {
            if (id < 0 || id >= n) continue;
            this.cmdKind[id] = cmd.kind;
            this.cmdAt[id] = sim.tickCount;
          }
        }
        queue(cmd);
      },
    });
    this.wasMoving = new Uint8Array(n);
    this.lastX = new Int32Array(n);
    this.lastY = new Int32Array(n);
    this.lastGoalX = new Int32Array(n);
    this.lastGoalY = new Int32Array(n);
    this.still = new Int32Array(n);
    this.counted = new Uint8Array(n);
  }

  private typeOf(i: number) {
    return this.sim.unitTypes[this.sim.state.typeIdx[i]];
  }

  private isHull(i: number): boolean {
    const t = this.typeOf(i);
    return !t.isAir && t.sepHalfLen > t.sepHalfWid;
  }

  sample(): void {
    const s = this.sim.state;
    const c = this.sim as unknown as Columns;
    const d = this.sim.sepDiag;
    for (; this.read < d.count; this.read++) {
      const o = (this.read & 4095) * 4;
      const i = d.log[o + 1];
      const j = d.log[o + 3];
      if (d.log[o + 2] !== 2 || !this.isHull(i)) continue;
      this.contactNow[i] = 1;
      const ordered = s.moving[i] === 1;
      const gx = ordered ? this.lastGoalX[i] : c.goalX[i];
      const gy = ordered ? this.lastGoalY[i] : c.goalY[i];
      const px = s.posX[i];
      const py = s.posY[i];
      const past = (gx - s.posX[j]) * (s.posX[j] - px) + (gy - s.posY[j]) * (s.posY[j] - py) > 0;
      const sharedGoal = c.goalX[j] >> 16 === gx >> 16 && c.goalY[j] >> 16 === gy >> 16;
      this.stops.push({
        unit: this.typeOf(i).id,
        id: i,
        side: s.side[i],
        short: Math.hypot(gx - px, gy - py) / ONE,
        past,
        cls: sharedGoal ? 'shared goal' : this.covers(j, gx / ONE, gy / ONE) ? 'taken spot' : past ? 'beyond' : 'near side',
        blocker: s.mobilityKilled[j] === 1 ? 'hulk' : this.isHull(j) ? 'hull' : 'foot',
        friendly: s.side[i] === s.side[j],
        attackMove: c.attackMove[i] === 1,
        ordered,
      });
    }
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (s.alive[i] !== 1 || !this.isHull(i)) continue;
      const moving = s.moving[i] === 1;
      if (c.sepThru !== undefined) this.refusal(i, refusalState(c.sepThru[i]), c);
      if (moving && this.wasMoving[i] === 0) this.spells++;
      if (!moving && this.wasMoving[i] === 1) this.rested(i, c);
      if (!(moving && this.wasMoving[i] === 1 && s.posX[i] === this.lastX[i] && s.posY[i] === this.lastY[i])) {
        this.still[i] = 0;
        this.counted[i] = 0;
      } else if (!haltedToFire(c, i) && this.besideStoppedHull(i)) {
        // Only quiet time beside a stopped hull counts, so the stall is always recorded, and its reason read, on such a
        // tick. Other time pauses the count and does not forgive it: a vehicle stuck between bursts still adds up.
        this.still[i]++;
      }
      this.wasMoving[i] = moving ? 1 : 0;
      this.lastX[i] = s.posX[i];
      this.lastY[i] = s.posY[i];
      this.lastGoalX[i] = c.goalX[i];
      this.lastGoalY[i] = c.goalY[i];
      if (this.still[i] >= STALL_TICKS && this.counted[i] === 0) {
        this.counted[i] = 1;
        this.stalls.push({
          unit: this.typeOf(i).id,
          why: this.why(i, c),
          id: i,
          tick: this.sim.tickCount,
          sepWait: s.sepWait[i],
          x: s.posX[i] / ONE,
          y: s.posY[i] / ONE,
          gx: c.goalX[i] / ONE,
          gy: c.goalY[i] / ONE,
        });
      }
    }
    this.pairs(c);
  }

  /** One sample of vehicle i's refusal state: count the one running, close it when the state changes, open the next. */
  private refusal(i: number, now: 0 | 1 | 2, c: Columns): void {
    const was = this.refState[i];
    if (was === now) {
      if (now !== 0) this.refTicks[i]++;
      return;
    }
    if (was !== 0) this.closeRefusal(i, now === 2 && was === 1, false, c);
    this.refState[i] = now;
    this.refHold[i] = now === 2 && this.sim.state.focusTarget[i] >= 0 ? 1 : 0;
    if (now !== 0) {
      this.refTicks[i] = 1;
      // A refused halt's first sample is after its first step: where the vehicle stood the tick before is where the
      // halt was refused. A clearing is first sampled where it began (the leg's last step, or a hold, came first),
      // and so is a vehicle never sampled before.
      const here = now === 2 || (this.lastX[i] === 0 && this.lastY[i] === 0);
      this.refX[i] = here ? this.sim.state.posX[i] : this.lastX[i];
      this.refY[i] = here ? this.sim.state.posY[i] : this.lastY[i];
    }
  }

  private closeRefusal(i: number, intoEnd: boolean, open: boolean, c: Columns): void {
    const s = this.sim.state;
    let inside = false;
    if (!intoEnd) {
      for (let j = 0; j < this.sim.entityCount && !inside; j++) {
        if (j === i || s.alive[j] !== 1 || s.carriedBy[j] >= 0 || !this.isHull(j)) continue;
        if (!(s.moving[j] === 0 || s.mobilityKilled[j] === 1 || haltedToFire(c, j) || c.fmDuty[j] === FM_DUTY_WAIT)) continue;
        const a = this.typeOf(i);
        const b = this.typeOf(j);
        hullCapsule(s.posX[i], s.posY[i], s.facing[i], a.sepHalfLen, a.sepHalfWid, a.sepCentre, this.cap, 0);
        hullCapsule(s.posX[j], s.posY[j], s.facing[j], b.sepHalfLen, b.sepHalfWid, b.sepCentre, this.cap, 5);
        inside = capsuleOverlap(this.cap, 0, 5, this.out) / ONE > 0.1;
      }
    }
    this.refusals.push({
      unit: this.typeOf(i).id,
      id: i,
      tick: this.sim.tickCount - this.refTicks[i] + (open ? 1 : 0),
      kind: this.refState[i] === 1 ? 'halt' : this.refHold[i] === 1 ? 'hold' : 'end',
      ticks: this.refTicks[i],
      tiles: Math.hypot(s.posX[i] - this.refX[i], s.posY[i] - this.refY[i]) / ONE,
      inside,
      intoEnd,
      open,
    });
  }

  /** Why vehicle i, which had an order last tick and has none now, came to rest. */
  private restCause(i: number, c: Columns): RestCause {
    const s = this.sim.state;
    if (this.contactNow[i] === 1) return 'contact';
    // A command queued at count T is applied in the tick that ends at T + 1 (or the one after, queued behind the tap).
    if (this.sim.tickCount - this.cmdAt[i] <= 2) {
      const kind = this.cmdKind[i];
      return kind === 'halt' ? 'halt' : kind === 'unload' ? 'unload' : 'order';
    }
    if (s.mobilityKilled[i] === 1) return 'immobilised';
    const short = Math.hypot(this.lastGoalX[i] - s.posX[i], this.lastGoalY[i] - s.posY[i]) / ONE;
    if (short <= AT_GOAL_TILES) {
      if (s.sepWait[i] >= VALVE_OPEN) return 'valve';
      return c.fmLive && c.fmGroup[i] >= 0 ? 'formation' : 'arrived';
    }
    const last = this.cmdKind[i];
    if (last !== undefined && WORK_ORDERS.includes(last)) return 'work';
    if (c.engaging[i] === 1 || s.focusTarget[i] >= 0 || last === 'attack') return 'fire';
    return 'other';
  }

  /**
   * GH-2990: every pair of stationary vehicles whose bodies overlap, followed from the tick the overlap begins.
   * Stationary here is wider than "no order": a vehicle whose tracks are gone, and an attack-mover halted to fire,
   * both keep `moving` 1 and neither moves.
   */
  private pairs(c: Columns): void {
    const s = this.sim.state;
    const n = this.sim.entityCount;
    const cap = this.sim.capacity;
    const ids = this.ids;
    const ground = this.ground;
    ids.length = 0;
    ground.length = 0;
    const isStill = this.stillNow;
    isStill.fill(0, 0, n);
    for (let i = 0; i < n; i++) {
      if (s.alive[i] !== 1 || s.carriedBy[i] >= 0 || !this.isHull(i)) continue;
      ground.push(i);
      // The sim's own list of who goes nowhere this tick (`sepMoves`), as far as it applies to a hull.
      if (s.moving[i] === 0 || s.mobilityKilled[i] === 1 || haltedToFire(c, i) || c.fmDuty[i] === FM_DUTY_WAIT) {
        ids.push(i);
        isStill[i] = 1;
      }
    }
    // Every pair of bodies that overlap now. A spell and a reading of how the overlap was made both live as long as
    // the bodies overlap, whoever is under way: a vehicle whose `engaging` drops for a tick inside another has not
    // left it, and is not a second spell.
    const over = new Set<number>();
    for (let x = 0; x < ground.length; x++) {
      const i = ground[x];
      const bi = this.typeOf(i).sepBound;
      for (let y = x + 1; y < ground.length; y++) {
        const j = ground[y];
        const reach = (bi + this.typeOf(j).sepBound) / ONE;
        const dx = (s.posX[j] - s.posX[i]) / ONE;
        const dy = (s.posY[j] - s.posY[i]) / ONE;
        if (dx * dx + dy * dy > reach * reach) continue;
        const depth = this.depth(i, j);
        if (depth <= 0) continue;
        const key = i * cap + j;
        over.add(key);
        const si = isStill[i] === 1;
        const sj = isStill[j] === 1;
        if (!this.over.has(key) && !(si && sj)) {
          // The first tick the bodies overlap, with at least one of them under way: how it was made.
          const wait = Math.max(si ? 0 : s.sepWait[i], sj ? 0 : s.sepWait[j]);
          const who = si || sj ? 'one' : 'both';
          this.touching.set(key, `${wait >= VALVE_OPEN ? 'valve' : wait > 0 ? 'held' : 'free'} ${who}`);
        }
        if (!(si && sj)) continue;
        let o = this.open.get(key);
        if (o === undefined) {
          const wasStill = (k: number): boolean => (this.seen[k] & SEEN_STILL) !== 0;
          const onGround = (this.seen[i] & this.seen[j] & SEEN_GROUND) !== 0;
          o = {
            a: this.typeOf(i).id,
            b: this.typeOf(j).id,
            cause: this.onsetCause(i, j, c),
            friendly: s.side[i] === s.side[j],
            first: !this.met.has(key),
            into: wasStill(i) !== wasStill(j),
            before: onGround && this.depthBefore(i, j) > 0,
            made: this.touching.get(key),
            depth: 0,
            ticks: 0,
            deep: 0,
            open: true,
          };
          this.met.add(key);
          this.open.set(key, o);
          this.onsets.push(o);
        }
        o.ticks++;
        if (depth > DEEP_TILES) o.deep++;
        if (depth > o.depth) o.depth = depth;
      }
    }
    for (const [key, o] of this.open) {
      if (over.has(key)) continue;
      o.open = false;
      this.open.delete(key);
    }
    for (const key of this.touching.keys()) if (!over.has(key)) this.touching.delete(key);
    this.over = over;
    // What the next tick compares against.
    this.seen.fill(0, 0, n);
    for (let i = 0; i < n; i++) {
      this.contactNow[i] = 0;
      this.restNow[i] = 0;
      if (s.alive[i] !== 1 || !this.isHull(i)) continue;
      this.known[i] = 1;
      if (s.carriedBy[i] < 0) this.seen[i] |= SEEN_GROUND;
      this.seenFacing[i] = s.facing[i];
      this.seenX[i] = s.posX[i];
      this.seenY[i] = s.posY[i];
    }
    for (const i of ids) this.seen[i] |= SEEN_STILL;
  }

  /** How the overlap of stationary i and j, which was not there the tick before, came about. */
  private onsetCause(i: number, j: number, c: Columns): OnsetCause {
    const s = this.sim.state;
    // One of them stopped this tick: its order ended, or its tracks went under way, or it halted to fire.
    for (const k of [j, i]) {
      if (this.restNow[k] !== 0) return REST_CAUSES[this.restNow[k] - 1];
      if ((this.seen[k] & SEEN_GROUND) === 0 || (this.seen[k] & SEEN_STILL) !== 0) continue;
      return s.mobilityKilled[k] === 1 ? 'immobilised' : haltedToFire(c, k) ? 'engaged' : 'other';
    }
    // One of them was not on the ground the tick before.
    for (const k of [j, i]) {
      if ((this.seen[k] & SEEN_GROUND) !== 0) continue;
      return this.known[k] === 1 ? 'unloaded' : 'spawn';
    }
    for (const k of [j, i]) if (s.posX[k] !== this.seenX[k] || s.posY[k] !== this.seenY[k]) return 'shoved';
    for (const k of [j, i]) if (s.facing[k] !== this.seenFacing[k]) return 'turn';
    return 'unknown';
  }

  /** How far i's body is inside j's, in tiles (0 or less: apart or touching). */
  private depth(i: number, j: number): number {
    const s = this.sim.state;
    const a = this.typeOf(i);
    const b = this.typeOf(j);
    hullCapsule(s.posX[i], s.posY[i], s.facing[i], a.sepHalfLen, a.sepHalfWid, a.sepCentre, this.cap, 0);
    hullCapsule(s.posX[j], s.posY[j], s.facing[j], b.sepHalfLen, b.sepHalfWid, b.sepCentre, this.cap, 5);
    return capsuleOverlap(this.cap, 0, 5, this.out) / ONE;
  }

  /** `depth` as the two stood the tick before (the pair tracker's own record of it). */
  private depthBefore(i: number, j: number): number {
    const a = this.typeOf(i);
    const b = this.typeOf(j);
    hullCapsule(this.seenX[i], this.seenY[i], this.seenFacing[i], a.sepHalfLen, a.sepHalfWid, a.sepCentre, this.cap, 0);
    hullCapsule(this.seenX[j], this.seenY[j], this.seenFacing[j], b.sepHalfLen, b.sepHalfWid, b.sepCentre, this.cap, 5);
    return capsuleOverlap(this.cap, 0, 5, this.out) / ONE;
  }

  /** A stationary vehicle on the ground: what another can be resting inside. */
  private stands(j: number): boolean {
    const s = this.sim.state;
    return s.alive[j] === 1 && s.moving[j] === 0 && s.carriedBy[j] < 0 && this.isHull(j);
  }

  private rested(i: number, c: Columns): void {
    if (this.sim.state.carriedBy[i] >= 0) return;
    this.rests++;
    const cause = this.restCause(i, c);
    this.restNow[i] = REST_CAUSES.indexOf(cause) + 1;
    this.restsBy[cause] = (this.restsBy[cause] ?? 0) + 1;
    let deepest = 0;
    let other = -1;
    for (let j = 0; j < this.sim.entityCount; j++) {
      if (j === i || !this.stands(j)) continue;
      const d = hullDepth(this.sim, i, j);
      if (d > deepest) {
        deepest = d;
        other = j;
      }
    }
    if (other >= 0) this.overlaps.push({ unit: this.typeOf(i).id, id: i, with: this.typeOf(other).id, depth: deepest, cause });
  }

  private pairsInside(): number {
    let n = 0;
    for (let i = 0; i < this.sim.entityCount; i++) {
      if (!this.stands(i)) continue;
      for (let j = i + 1; j < this.sim.entityCount; j++) if (this.stands(j) && hullDepth(this.sim, i, j) > 0) n++;
    }
    return n;
  }

  /** Whether the point (x, y), in tiles, is strictly inside j's body: its axis segment swept by its half width. */
  private covers(j: number, x: number, y: number): boolean {
    const s = this.sim.state;
    const t = this.typeOf(j);
    const a = (s.facing[j] / ONE) * 2 * Math.PI;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const cx = s.posX[j] / ONE + (ux * t.sepCentre) / ONE;
    const cy = s.posY[j] / ONE + (uy * t.sepCentre) / ONE;
    const half = Math.max(0, t.sepHalfLen - t.sepHalfWid) / ONE;
    const along = Math.max(-half, Math.min(half, (x - cx) * ux + (y - cy) * uy));
    return Math.hypot(x - cx - ux * along, y - cy - uy * along) < t.sepHalfWid / ONE;
  }

  private besideStoppedHull(i: number): boolean {
    const s = this.sim.state;
    for (let j = 0; j < this.sim.entityCount; j++) {
      if (j === i || s.alive[j] !== 1 || s.carriedBy[j] >= 0 || !this.isHull(j)) continue;
      if (s.moving[j] === 1 && s.mobilityKilled[j] === 0) continue;
      const reach = (this.typeOf(i).sepBound + this.typeOf(j).sepBound) / ONE + BESIDE_SLACK;
      if (Math.hypot(s.posX[j] - s.posX[i], s.posY[j] - s.posY[i]) / ONE <= reach) return true;
    }
    return false;
  }

  private why(i: number, c: Columns): Stall['why'] {
    const s = this.sim.state;
    if (s.mobilityKilled[i] === 1) return 'disabled';
    if (c.fmDuty[i] === FM_DUTY_WAIT) return 'waiting-formation';
    if (s.demoTarget[i] >= 0) return 'at-work';
    if (s.pinned[i] === 1 || c.brace[i] !== 0) return 'pinned';
    return 'other';
  }

  record(name: string, group: string, offPlan = false): GameRecord {
    const c = this.sim as unknown as Columns;
    const refusals = [...this.refusals];
    if (c.sepThru !== undefined) {
      const live = this.refusals.length;
      for (let i = 0; i < this.sim.entityCount; i++) if (this.refState[i] !== 0) this.closeRefusal(i, false, true, c);
      refusals.push(...this.refusals.splice(live));
    }
    return { name, group, offPlan, spells: this.spells, stops: this.stops, stalls: this.stalls, rests: this.rests, overlaps: this.overlaps, overlapPairsAtEnd: this.pairsInside(), refusals: c.sepThru === undefined ? undefined : refusals, restsBy: this.restsBy, onsets: this.onsets };
  }
}

/** A real hull ordered east to `goalX` past a Lavi parked at x 14 on open ground; the mover starts at x 6. */
/** One line of the isolated table: the goal is at (goalX, 16), and `short` is the straight line to it. */
export function isolatedLine(mover: string, goalX: number, r: { x: number; y: number }): string {
  return `  ${mover.padEnd(12)} goal ${goalX.toFixed(2)}  ends at ${r.x.toFixed(2)},${r.y.toFixed(2)}  ${Math.hypot(goalX - r.x, 16 - r.y).toFixed(2)} short`;
}

export function isolatedCase(mover: string, goalX: number) {
  const types = units as unknown as Record<string, UnitTypeJson>;
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const a = sim.spawn(sim.addUnitType(types[mover]), 0, fx.from(6), fx.from(16), 0);
  const b = sim.spawn(sim.addUnitType(types.mbt_lavi), 0, fx.from(14), fx.from(16), 0);
  sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(goalX), y: fx.from(16) });
  let deepest = 0;
  for (let t = 0; t < 120 * TICKS_PER_SECOND; t++) {
    sim.tick();
    deepest = Math.max(deepest, hullDepth(sim, a, b));
    if (sim.state.moving[a] === 0) break;
  }
  return { x: sim.state.posX[a] / ONE, y: sim.state.posY[a] / ONE, ordered: sim.state.moving[a] === 1, deepest };
}

// ---------------------------------------------------------------------------------------------
// The two sources of play.
// ---------------------------------------------------------------------------------------------

/** Every winning plan of `pnpm playtest` on one seed (`playReading`'s way in; the env is read at import, so one seed a process). */
async function missionRecords(seed: number): Promise<GameRecord[]> {
  process.env.PT_PLAN_CHILD = '1';
  process.env.PT_SEED = String(seed);
  process.env.PT_SWEEP_WORKERS = '0';
  const run = await import('./playtest-run');
  const taps: ContactTracker[] = [];
  run.tapMissionEvents((_evs, _rt, sim) => {
    if (taps.length === 0 || taps[taps.length - 1].sim !== sim) taps.push(new ContactTracker(sim));
    taps[taps.length - 1].sample();
  });
  const quiet = console.log;
  console.log = (): void => {};
  try {
    await import('./playtest');
  } finally {
    console.log = quiet;
    run.tapMissionEvents(undefined);
  }
  // `runLog` has one entry per finished run, in order, with the tick it ended on: `playReading`'s own matching.
  const out: GameRecord[] = [];
  let k = 0;
  for (const rec of run.runLog) {
    while (k < taps.length && taps[k].sim.tickCount !== rec.endTick) k++;
    if (k >= taps.length) throw new Error(`no tapped run ended at tick ${rec.endTick} for ${rec.label}`);
    out.push(taps[k++].record(`${rec.label} seed ${seed}`, rec.id, rec.result !== rec.expect));
  }
  if (out.length !== taps.length) process.stderr.write(`${taps.length - out.length} tapped runs were not logged and are left out\n`);
  return out;
}

async function versusRecords(from: number, to: number): Promise<GameRecord[]> {
  const { play } = await import('./versus-probe');
  const { versusCells } = await import('./spacing-census');
  const out: GameRecord[] = [];
  for (const cell of versusCells()) {
    for (let seed = from; seed <= to; seed++) {
      let tracker: ContactTracker | undefined;
      play(cell.map as MapId, cell.arrangement, seed, {
        onTick: (sim) => {
          tracker ??= new ContactTracker(sim);
          tracker.sample();
        },
      });
      if (tracker === undefined) throw new Error(`no tick seen for ${cell.map} seed ${seed}`);
      out.push(tracker.record(`${cell.map} ${cell.arrangement.join('/')} seed ${seed}`, cell.map));
    }
    process.stderr.write(`versus ${cell.map} ${cell.arrangement.join('/')} done\n`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The report.
// ---------------------------------------------------------------------------------------------

const CLASSES: [StopClass, string][] = [
  ['beyond', 'beyond a parked hull'],
  ['near side', 'near side of it'],
  ['shared goal', 'shared goal (queue)'],
  ['taken spot', 'goal inside the hull'],
];
/** The issue's case, and only it: the goal lay beyond a hull, clear of it, and the vehicle stopped over a tile short. */
export const isIssueCase = (s: Stop): boolean => s.cls === 'beyond' && s.short > 1 && s.blocker !== 'foot';

/** Distinct vehicles with the issue's case, counted within each run. */
const caseVehicles = (records: readonly GameRecord[]): number =>
  records.reduce((n, r) => n + new Set(r.stops.filter(isIssueCase).map((s) => s.id)).size, 0);
const median = (xs: readonly number[]): number => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length === 0 ? 0 : (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
};

export function report(label: string, records: readonly GameRecord[]): string[] {
  const stops = records.flatMap((r) => r.stops);
  const stalls = records.flatMap((r) => r.stalls);
  const spells = records.reduce((n, r) => n + r.spells, 0);
  const groups = (rs: readonly GameRecord[]): number => new Set(rs.map((r) => r.group)).size;
  const cases = stops.filter(isIssueCase);
  const hit = records.filter((r) => r.stops.some(isIssueCase));
  const n = (f: (s: Stop) => boolean): number => cases.filter(f).length;
  const byGroup = new Map<string, number>();
  for (const r of hit) byGroup.set(r.group, (byGroup.get(r.group) ?? 0) + r.stops.filter(isIssueCase).length);
  const top = [...byGroup].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const lines = [
    `== ${label}: ${records.length} runs over ${groups(records)} missions or maps, ${spells} vehicle move orders taken up, ` +
      `${records.filter((r) => r.offPlan).length} runs did not end as their plan expects`,
    `contact stops: ${stops.length}`,
    `  ${'class'.padEnd(22)} over 1 tile short   1 tile or less`,
    ...CLASSES.map(([cls, name]) => `  ${name.padEnd(22)} ${stops.filter((s) => s.cls === cls && s.short > 1).length}   ${stops.filter((s) => s.cls === cls && s.short <= 1).length}`),
    `THE ISSUE'S CASE (beyond a hull or hulk, over 1 tile short): ${cases.length}, in ${hit.length} of ${records.length} runs, ${groups(hit)} of ${groups(records)} missions or maps`,
    `  ${caseVehicles(records)} distinct vehicles; median ${median(cases.map((s) => s.short)).toFixed(1)} tiles short; over 3 tiles short ${n((s) => s.short > 3)}`,
    `  friendly blocker ${n((s) => s.friendly)}, enemy ${n((s) => !s.friendly)}; plain move ${n((s) => !s.attackMove)}, attack-move ${n((s) => s.attackMove)}; ` +
      `side 0 ${n((s) => s.side === 0)}, other sides ${n((s) => s.side !== 0)}; order carried on to a queued leg ${n((s) => s.ordered)}`,
    `  most often: ${top.map(([g, k]) => `${g} ${k}`).join(', ')}`,
    `stalls (ordered, still 10 s beside a stationary hull, time halted to fire not counted): ${stalls.length}`,
  ];
  for (const why of ['other', 'at-work', 'waiting-formation', 'disabled', 'pinned'] as const) {
    const k = stalls.filter((s) => s.why === why).length;
    if (k > 0) lines.push(`  ${why}: ${k}`);
  }
  const inside = records.flatMap((r) => r.overlaps);
  lines.push(
    `came to rest: ${records.reduce((k, r) => k + r.rests, 0)} times; overlapping another hull ${inside.length} (over 0.1 tile ${inside.filter((o) => o.depth > 0.1).length}), ` +
      `deepest ${inside.reduce((d, o) => Math.max(d, o.depth), 0).toFixed(2)}; pairs still overlapping at the end ${records.reduce((k, r) => k + r.overlapPairsAtEnd, 0)}`,
  );
  lines.push(...causeReport(records));
  lines.push(...refusalReport(records));
  return lines;
}

/** The value at quantile q (0..1) of xs, by nearest rank; 0 for none. */
export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

/** GH-2990's rule: the stops it refused, how they ended, how long they ran and how far the vehicle went. Empty for
 *  records from a sim without the rule. */
export function refusalReport(records: readonly GameRecord[]): string[] {
  const all = records.flatMap((r) => r.refusals ?? []);
  if (!records.some((r) => r.refusals !== undefined)) return [];
  const lines = [`stops the pass-through rule refused: ${all.length} (a halt to fire ${all.filter((r) => r.kind === 'halt').length}, the end of a leg ${all.filter((r) => r.kind === 'end').length}, the hold of an attack order ${all.filter((r) => r.kind === 'hold').length})`];
  const row = (name: string, xs: readonly Refusal[]): string => {
    const done = xs.filter((r) => !r.open && !r.intoEnd);
    const t = xs.map((r) => r.ticks / TICKS_PER_SECOND);
    const d = xs.map((r) => r.tiles);
    return (
      `  ${name.padEnd(22)} ${String(xs.length).padStart(5)} ${String(done.filter((r) => !r.inside).length).padStart(6)} ${String(done.filter((r) => r.inside).length).padStart(7)} ` +
      `${String(xs.filter((r) => r.intoEnd).length).padStart(8)} ${String(xs.filter((r) => r.open).length).padStart(5)} ` +
      `${quantile(t, 0.5).toFixed(1).padStart(6)} ${quantile(t, 0.9).toFixed(1).padStart(6)} ${quantile(t, 1).toFixed(1).padStart(6)} ` +
      `${quantile(d, 0.5).toFixed(1).padStart(7)} ${quantile(d, 0.9).toFixed(1).padStart(6)} ${quantile(d, 0.99).toFixed(1).padStart(6)} ${quantile(d, 1).toFixed(1).padStart(6)}`
    );
  };
  lines.push(`  ${''.padEnd(22)} ${'n'.padStart(5)} ${'clear'.padStart(6)} ${'inside'.padStart(7)} ${'into end'.padStart(8)} ${'open'.padStart(5)} ${'s p50'.padStart(6)} ${'p90'.padStart(6)} ${'max'.padStart(6)} ${'tiles50'.padStart(7)} ${'p90'.padStart(6)} ${'p99'.padStart(6)} ${'max'.padStart(6)}`);
  for (const kind of ['halt', 'end', 'hold'] as const) {
    const xs = all.filter((r) => r.kind === kind);
    if (kind === 'hold' && xs.length === 0) continue;
    lines.push(row(kind === 'halt' ? 'a halt to fire' : kind === 'end' ? 'the end of a leg' : 'an attack order hold', xs));
    const units = [...new Set(xs.map((r) => r.unit))].sort((a, b) => xs.filter((r) => r.unit === b).length - xs.filter((r) => r.unit === a).length || a.localeCompare(b));
    for (const u of units) lines.push(row(`    ${u}`, xs.filter((r) => r.unit === u)));
  }
  return lines;
}

/** GH-2990: the rests and the overlaps by cause. Empty for records written before the causes were. */
export function causeReport(records: readonly GameRecord[]): string[] {
  const withCauses = records.filter((r) => r.onsets !== undefined && r.restsBy !== undefined);
  if (withCauses.length === 0) return [];
  const rests = (cause: RestCause): number => withCauses.reduce((k, r) => k + (r.restsBy?.[cause] ?? 0), 0);
  const inside = withCauses.flatMap((r) => r.overlaps);
  const onsets = withCauses.flatMap((r) => r.onsets ?? []);
  const secs = (ticks: number): string => (ticks / TICKS_PER_SECOND).toFixed(0);
  const pct = (a: number, b: number): string => (b === 0 ? '-' : `${((100 * a) / b).toFixed(1)}%`);
  const deepTicks = (xs: readonly Onset[]): number => xs.reduce((k, o) => k + o.deep, 0);
  const allDeep = deepTicks(onsets);
  const lines = [
    `rests by cause (a rest is an order ending; "overlapping" as above, against any stationary hull):`,
    `  ${'cause'.padEnd(12)} ${'rests'.padStart(7)} ${'overlapping'.padStart(11)} ${'share'.padStart(6)} ${'over 0.3'.padStart(8)} ${'deepest'.padStart(7)}`,
  ];
  for (const cause of REST_CAUSES) {
    const mine = inside.filter((o) => o.cause === cause);
    if (rests(cause) === 0 && mine.length === 0) continue;
    lines.push(
      `  ${cause.padEnd(12)} ${String(rests(cause)).padStart(7)} ${String(mine.length).padStart(11)} ${pct(mine.length, rests(cause)).padStart(6)} ` +
        `${String(mine.filter((o) => o.depth > 0.3).length).padStart(8)} ${mine.reduce((d, o) => Math.max(d, o.depth), 0).toFixed(2).padStart(7)}`,
    );
  }
  lines.push(
    `overlap spells (two hulls, from the first tick both are stationary with their bodies overlapping to the tick the bodies part; stationary includes ` +
      `a hull with no tracks, an attack-mover halted to fire and a formation member held at a checkpoint; "pairs" counts a pair once a run): ${onsets.length}`,
    `  ${'began by'.padEnd(12)} ${'spells'.padStart(7)} ${'pairs'.padStart(6)} ${'over 0.3'.padStart(8)} ${'deepest'.padStart(7)} ${'median s'.padStart(8)} ${'over 60 s'.padStart(9)} ${'open at end'.padStart(11)} ${'enemy pair'.padStart(10)} ${'into a stopped hull'.padStart(19)} ${'made in motion'.padStart(14)}`,
  );
  const row = (name: string, xs: readonly Onset[]): string =>
    `  ${name.padEnd(12)} ${String(xs.length).padStart(7)} ${String(xs.filter((o) => o.first).length).padStart(6)} ${String(xs.filter((o) => o.depth > 0.3).length).padStart(8)} ` +
    `${xs.reduce((d, o) => Math.max(d, o.depth), 0).toFixed(2).padStart(7)} ${secs(median(xs.map((o) => o.ticks))).padStart(8)} ` +
    `${String(xs.filter((o) => o.ticks > 60 * TICKS_PER_SECOND).length).padStart(9)} ${String(xs.filter((o) => o.open).length).padStart(11)} ${String(xs.filter((o) => !o.friendly).length).padStart(10)} ` +
    `${String(xs.filter((o) => o.into).length).padStart(19)} ${String(xs.filter((o) => o.before).length).padStart(14)}`;
  for (const cause of ONSET_CAUSES) {
    const mine = onsets.filter((o) => o.cause === cause);
    if (mine.length > 0) lines.push(row(cause, mine));
  }
  const share = (name: string, xs: readonly Onset[]): string =>
    `  ${name}: ${xs.length} of ${onsets.length} spells (${pct(xs.length, onsets.length)}); over 0.3 tile ${xs.filter((o) => o.depth > 0.3).length} of ` +
    `${onsets.filter((o) => o.depth > 0.3).length}; over 60 s ${xs.filter((o) => o.ticks > 60 * TICKS_PER_SECOND).length} of ${onsets.filter((o) => o.ticks > 60 * TICKS_PER_SECOND).length}; ` +
    `open at the end ${xs.filter((o) => o.open).length} of ${onsets.filter((o) => o.open).length}; ${pct(deepTicks(xs), allDeep)} of the time over ${DEEP_TILES} tile`;
  const bySim = onsets.filter((o) => ENDS_BY_THE_SIM.includes(o.cause));
  lines.push(
    row('all', onsets),
    share(`a leg the sim ended (${ENDS_BY_THE_SIM.join(', ')})`, bySim),
    share('  of those, inside a hull that had already stopped (what "a move never ends inside a stopped hull" could remove)', bySim.filter((o) => o.into)),
    share('an attack-mover halted to fire inside a hull that had already stopped', onsets.filter((o) => o.cause === 'engaged' && o.into)),
    share('made in motion (already overlapping the tick before, one of them under way)', onsets.filter((o) => o.before)),
  );
  lines.push(`  time two stationary hulls spent over ${DEEP_TILES} tile inside each other: ${(allDeep / TICKS_PER_SECOND / 3600).toFixed(1)} pair-hours, by how the spell began:`);
  for (const cause of ONSET_CAUSES) {
    const mine = onsets.filter((o) => o.cause === cause);
    if (deepTicks(mine) > 0) lines.push(`    ${cause.padEnd(11)} ${pct(deepTicks(mine), allDeep).padStart(6)} of the time; inside a hull that had already stopped ${pct(deepTicks(mine.filter((o) => o.into)), allDeep).padStart(6)}`);
  }
  lines.push(`  the state of the vehicle under way on the tick the bodies first overlapped, for the spells made in motion (share of ALL that time):`);
  for (const made of MADES) {
    const mine = onsets.filter((o) => o.made === made);
    if (mine.length > 0) lines.push(`    ${made.padEnd(11)} ${String(mine.length).padStart(6)} spells  ${pct(deepTicks(mine), allDeep).padStart(6)} of the time`);
  }
  const unseen = onsets.filter((o) => o.before && o.made === undefined);
  if (unseen.length > 0) lines.push(`    ${'not seen'.padEnd(11)} ${String(unseen.length).padStart(6)} spells  ${pct(deepTicks(unseen), allDeep).padStart(6)} of the time`);
  const pairs = new Map<string, number>();
  for (const o of onsets.filter((x) => x.depth > 0.3)) {
    const k = [o.a, o.b].sort().join(' + ');
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }
  const top = [...pairs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  lines.push(`  most often over 0.3 tile: ${top.map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const stuck = new Map<string, number>();
  for (const r of withCauses) {
    const k = (r.onsets ?? []).filter((o) => o.open && o.ticks > 60 * TICKS_PER_SECOND && o.depth > 0.3).length;
    if (k > 0) stuck.set(r.group, (stuck.get(r.group) ?? 0) + k);
  }
  const worst = [...stuck].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  lines.push(`  never parted (over 0.3 tile, over 60 s, open at the end), by mission or map: ${worst.map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
  return lines;
}

async function main(argv: readonly string[]): Promise<void> {
  const arg = (name: string): string | undefined => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const missions = arg('missions');
  const versus = arg('versus');
  const files = arg('report');
  let records: GameRecord[];
  let label: string;
  if (missions !== undefined) {
    label = `missions, seed ${missions}`;
    records = await missionRecords(Number(missions));
  } else if (versus !== undefined) {
    const [a, b] = versus.split('..').map(Number);
    label = `versus, seeds ${versus}`;
    records = await versusRecords(a, b ?? a);
  } else if (files !== undefined) {
    label = files;
    records = files.split(',').flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as GameRecord[]);
  } else {
    console.log('A mover from x 6, a Lavi parked at x 14, on open ground, one plain move order:');
    for (const mover of ['dozer_d9', 'mbt_lavi', 'ifv_namer', 'jeep_shoded']) {
      for (let goal = 15; goal <= 17; goal += 0.5) {
        const r = isolatedCase(mover, goal);
        console.log(isolatedLine(mover, goal, r));
      }
    }
    return;
  }
  const json = arg('json');
  if (json !== undefined) writeFileSync(json, JSON.stringify(records));
  console.log(report(label, records).join('\n'));
}

if (isMain(import.meta.url, process.argv[1])) await main(process.argv.slice(2));
