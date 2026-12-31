// Counts what became of every enemy foot unit that broke (GH-3266), from the sim's own events. Report instrument only:
// it reads, and `surrenderOff` is the one thing that changes a world, for the "off" arm of a reading.
import { Sim, fx, type MissionEvent, type SimEvent } from '@lions/sim';

export interface SurrenderCounts {
  /** Casualties (role `wounded`) on side 1: the sim routs and rallies them as it does a team, and they can never
   *  surrender. The design's foot count (`!wheeled && !isAir`) took them in; every count below leaves them out. */
  casualties: number;
  casualtyRouts: number;
  casualtyRallies: number;
  /** Side-1 foot units able to fight, ever seen on the board. */
  enemyFoot: number;
  /** Foot routs, and how each ended: rallied, surrendered (two ways), died while routed, or still routed. */
  routs: number;
  rallies: number;
  routDeaths: number;
  routedAtEnd: number;
  /** A captor within 2 tiles when he gave up. */
  surrenderClose: number;
  /** A captor further off (within 4), at the tick he would have rallied. */
  surrenderRally: number;
  /** Prisoners sent to the rear, killed, and still kneeling on the map at the end. */
  rear: number;
  prisonersKilled: number;
  prisonersHeldAtEnd: number;
  /** Routs during which any KDF soft ground unit came within 2 / 4 tiles, with the rule on or off. */
  within2: number;
  within4: number;
  /** Routs during which a man who could take him (the sim's own `canTakePrisoners`) came within 2 / 4 tiles. */
  captor2: number;
  captor4: number;
  /** Routs with a soft unit of ours within 4 and never such a man: why the nearest of them could not. In this order,
   *  one per rout: a foot unit pinned or routed (or down), one indoors, one carried, else only vehicles. */
  soft4Pinned: number;
  soft4Indoors: number;
  soft4Carried: number;
  soft4Vehicles: number;
  /** Why each rally was not a surrender, read at the rally tick: he cannot surrender (indoors, carried, exempt);
   *  fired on in the last 2 s; no man who could take him within 4; nobody of ours has him identified; or every
   *  condition met (with the rule on, the sim takes him instead, so this stays 0). */
  rallyHeld: number;
  rallyUnderFire: number;
  rallyNoCaptor: number;
  rallyUnidentified: number;
  rallyAllMet: number;
  /** Units of ours destroyed (teams and vehicles; a casualty on the ground is not counted again). */
  ourLosses: number;
  /** Conduct actually gained for prisoners (after the shared cap), and lost for killing one. */
  conductTaken: number;
  conductKilled: number;
}

interface UnitType {
  wheeled: boolean;
  isAir: boolean;
  isSoft: boolean;
  isWounded: boolean;
}

/** The sim's private columns and captor test, read (never written) by this tool. */
interface Inside {
  unitTypes: UnitType[];
  typeIdx: ArrayLike<number>;
  tickCount: number;
  lastHostileTick: ArrayLike<number>;
  surrenderExempt: ArrayLike<number>;
  woundState: ArrayLike<number>;
  passengers: ArrayLike<number>;
  garrisonedIn: ArrayLike<number>;
  carriedBy: ArrayLike<number>;
  tunnelIn: ArrayLike<number>;
  pinned: ArrayLike<number>;
  routed: ArrayLike<number>;
  canTakePrisoners(j: number): boolean;
  nearestCaptor(i: number, reachSq: number, identified: boolean): number;
}
const inside = (sim: Sim): Inside => sim as unknown as Inside;
const typeOf = (sim: Sim, i: number): UnitType => inside(sim).unitTypes[inside(sim).typeIdx[i]];

const REACH_2_SQ = fx.from(4);
const REACH_4_SQ = fx.from(16);
const REACH_4 = fx.from(4);

interface Rout {
  soft2: boolean;
  soft4: boolean;
  captor2: boolean;
  captor4: boolean;
  pinned: boolean;
  indoors: boolean;
  carried: boolean;
}
const newRout = (): Rout => ({ soft2: false, soft4: false, captor2: false, captor4: false, pinned: false, indoors: false, carried: false });

/** How one rout ended, as the counter saw it. */
export type RoutEnd = 'close' | 'rally' | 'rallyHeld' | 'rallyUnderFire' | 'rallyNoCaptor' | 'rallyUnidentified' | 'rallyAllMet' | 'died';

export class SurrenderCounter {
  /** `onEnd` hears each rout end as it happens, with the captor for a surrender (else -1). */
  constructor(private readonly onEnd: (id: number, how: RoutEnd, by: number) => void = () => {}) {}

  private readonly c: SurrenderCounts = {
    casualties: 0, casualtyRouts: 0, casualtyRallies: 0, enemyFoot: 0, routs: 0, rallies: 0, routDeaths: 0, routedAtEnd: 0, surrenderClose: 0, surrenderRally: 0, rear: 0,
    prisonersKilled: 0, prisonersHeldAtEnd: 0, within2: 0, within4: 0, captor2: 0, captor4: 0, soft4Pinned: 0, soft4Indoors: 0,
    soft4Carried: 0, soft4Vehicles: 0, rallyHeld: 0, rallyUnderFire: 0, rallyNoCaptor: 0, rallyUnidentified: 0,
    rallyAllMet: 0, ourLosses: 0, conductTaken: 0, conductKilled: 0,
  };
  private readonly seen = new Set<number>();
  private readonly bodies = new Set<number>();
  private readonly broken = new Map<number, Rout>();
  private readonly prisoners = new Set<number>();

  /** Call once after every tick, with that tick's sim events and the runtime's events for it. */
  observe(sim: Sim, events: readonly SimEvent[], missionEvents: readonly MissionEvent[]): void {
    const st = sim.state;
    const foot = (i: number): boolean => st.side[i] === 1 && !typeOf(sim, i).wheeled && !typeOf(sim, i).isAir;
    for (let i = 0; i < sim.entityCount; i++) {
      if (!this.seen.has(i) && foot(i)) {
        this.seen.add(i);
        if (typeOf(sim, i).isWounded) {
          this.bodies.add(i);
          this.c.casualties++;
        } else this.c.enemyFoot++;
      }
    }
    for (const e of events) {
      if (e.kind === 'destroyed' && st.side[e.entity] === 0 && !typeOf(sim, e.entity).isWounded) this.c.ourLosses++;
      if ((e.kind === 'routed' || e.kind === 'rallied') && this.bodies.has(e.entity)) {
        if (e.kind === 'routed') this.c.casualtyRouts++;
        else this.c.casualtyRallies++;
      } else if (e.kind === 'routed') {
        if (!foot(e.entity)) continue;
        this.c.routs++;
        this.broken.set(e.entity, newRout());
      } else if (e.kind === 'rallied') {
        const rout = this.broken.get(e.entity);
        if (rout === undefined) continue;
        this.c.rallies++;
        const why = this.whyNot(sim, e.entity);
        this.c[why]++;
        this.close(e.entity, rout);
        this.onEnd(e.entity, why, -1);
      } else if (e.kind === 'surrendered') {
        // The sim only takes a surrender with the captor within 4 tiles, so the squares stay small.
        const dx = fx.sub(st.posX[e.by], st.posX[e.entity]);
        const dy = fx.sub(st.posY[e.by], st.posY[e.entity]);
        const close = fx.mul(dx, dx) + fx.mul(dy, dy) <= REACH_2_SQ;
        if (close) this.c.surrenderClose++;
        else this.c.surrenderRally++;
        this.measureReach(sim, e.entity);
        const rout = this.broken.get(e.entity);
        if (rout !== undefined) this.close(e.entity, rout);
        this.prisoners.add(e.entity);
        this.onEnd(e.entity, close ? 'close' : 'rally', e.by);
      } else if (e.kind === 'prisonerTaken') {
        this.c.rear++;
        this.prisoners.delete(e.entity);
      } else if (e.kind === 'destroyed') {
        if (this.prisoners.delete(e.entity)) this.c.prisonersKilled++;
        else {
          const rout = this.broken.get(e.entity);
          if (rout === undefined) continue;
          this.c.routDeaths++;
          this.close(e.entity, rout);
          this.onEnd(e.entity, 'died', -1);
        }
      }
    }
    for (const id of this.broken.keys()) if (st.alive[id] === 1) this.measureReach(sim, id);
    for (const e of missionEvents) {
      if (e.kind === 'roeGain' && e.reason === 'prisoner taken') this.c.conductTaken += e.gain;
      else if (e.kind === 'roe' && e.reason === 'prisoner killed') this.c.conductKilled += e.penalty;
    }
  }

  /** The sim's surrender conditions, read after the tick in the order a player would meet them. */
  private whyNot(sim: Sim, i: number): 'rallyHeld' | 'rallyUnderFire' | 'rallyNoCaptor' | 'rallyUnidentified' | 'rallyAllMet' {
    const s = inside(sim);
    if (s.surrenderExempt[i] === 1 || s.woundState[i] !== 0 || s.passengers[i] > 0 || s.garrisonedIn[i] >= 0 || s.carriedBy[i] >= 0 || s.tunnelIn[i] >= 0) return 'rallyHeld';
    // `tickCount` has moved on one since the sim asked; 40 is `SURRENDER_QUIET_TICKS`.
    if (s.tickCount - 1 - s.lastHostileTick[i] < 40) return 'rallyUnderFire';
    if (s.nearestCaptor(i, REACH_4_SQ, false) < 0) return 'rallyNoCaptor';
    return s.nearestCaptor(i, REACH_4_SQ, true) < 0 ? 'rallyUnidentified' : 'rallyAllMet';
  }

  private measureReach(sim: Sim, id: number): void {
    const rout = this.broken.get(id);
    if (rout === undefined) return;
    const st = sim.state;
    const s = inside(sim);
    for (let j = 0; j < sim.entityCount; j++) {
      if (st.side[j] !== 0 || st.alive[j] !== 1) continue;
      const dx = fx.sub(st.posX[j], st.posX[id]);
      const dy = fx.sub(st.posY[j], st.posY[id]);
      // Far pairs first: a square of 4 tiles keeps the Q16.16 product small on the largest map.
      if (dx > REACH_4 || dx < -REACH_4 || dy > REACH_4 || dy < -REACH_4) continue;
      const d = fx.mul(dx, dx) + fx.mul(dy, dy);
      if (d > REACH_4_SQ) continue;
      const captor = s.canTakePrisoners(j);
      if (captor) {
        rout.captor4 = true;
        if (d <= REACH_2_SQ) rout.captor2 = true;
      }
      const t = typeOf(sim, j);
      if (t.isAir || !t.isSoft) continue;
      rout.soft4 = true;
      if (d <= REACH_2_SQ) rout.soft2 = true;
      if (captor || t.wheeled) continue;
      if (s.garrisonedIn[j] >= 0) rout.indoors = true;
      else if (s.carriedBy[j] >= 0) rout.carried = true;
      else rout.pinned = true;
    }
  }

  /** A rout is over (or the run is): count who came near it. */
  private close(id: number, rout: Rout, into: SurrenderCounts = this.c): void {
    if (rout.soft2) into.within2++;
    if (rout.soft4) into.within4++;
    if (rout.captor2) into.captor2++;
    if (rout.captor4) into.captor4++;
    if (rout.soft4 && !rout.captor4) {
      if (rout.pinned) into.soft4Pinned++;
      else if (rout.indoors) into.soft4Indoors++;
      else if (rout.carried) into.soft4Carried++;
      else into.soft4Vehicles++;
    }
    if (into === this.c) this.broken.delete(id);
  }

  counts(): SurrenderCounts {
    const out = { ...this.c, routedAtEnd: this.broken.size, prisonersHeldAtEnd: this.prisoners.size };
    for (const [id, rout] of this.broken) this.close(id, rout, out);
    return out;
  }
}

/** The "off" arm: the runtime still asks for surrender, and the sim is never told. Returns the undo. */
export function surrenderOff(): () => void {
  const real = Sim.prototype.enableSurrender;
  Sim.prototype.enableSurrender = function noSurrender(): void {};
  return () => {
    Sim.prototype.enableSurrender = real;
  };
}
