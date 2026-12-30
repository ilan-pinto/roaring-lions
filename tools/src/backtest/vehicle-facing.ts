// GH-3311 (REPORT-ONLY): how often a vehicle slides while its hull is still turning, and how often an order sends it back past an
// enemy it knows about, so that it turns its rear to that enemy. The counting, apart from where the worlds come from
// (`vehicle-facing-probe.ts` plays the winning plans; `vehicle-facing.test.ts` builds a small one).
//
// It reads the sim after each tick and writes nothing. What each figure means:
//
// - VEHICLE: a type with `wheeled` set (the authored boolean: anything that is not on foot) that does not fly.
// - MOVING: the unit is under a move and its place changed this tick by at least a tenth of its own full step. The floor leaves out a
//   hull that is only nudged.
// - HEADING ERROR: the angle between the way it went this tick and the way its hull points AFTER the tick. The sim turns the hull at the
//   end of its step, so this is the smaller of the two readings the tick offers.
// - A LEG STARTS when a unit's goal jumps by at least `MIN_LEG_TILES` in one tick (a unit that has arrived has its own place for a goal) and
//   is at least that far from it. An order given again for the same place, and a goal a pursuit nudges along, are not new legs.
//   Nor is a unit that stood short of its goal and sets off again for the same one.
//   A unit that comes onto the map already under way has that first leg left out of the leg figures; its time moving is counted.
//   A unit that has broken and runs is under no order: the sim sends it straight away from the enemy. A leg that starts so is counted
//   apart (`fled`) and is in none of the figures below but the hits; its time moving is counted.
// - BEHIND: the goal lies in the hull's rear arc, 120 degrees or more off its nose (the arc `resolveHit` reads as the rear).
// - AN ENEMY AHEAD: a living enemy its side has identified (contact level 2) and that can still fight (not wounded, not a prisoner:
//   `outOfFight`), inside the front arc (60 degrees either side) and no further than the vehicle's own sight.
// - REAR SHOWN: of those orders, the ones in which the hull did turn its rear arc to one of the enemies that were ahead. The order alone
//   is not that turn: an attack-move halts and fights when it has a target, and a new order can end the turn early.
// - THE TURN: from such a start until the hull is within `ALIGNED_DEG` of the way it goes, or its order ends. THE REST OF THE LEG: from
//   there until its order ends or a new leg starts. A tick on which it stands (an attack-move that halts to fire) is in neither.
// - HITS: `impact` events, which the sim raises for a round that meets armour, whether it goes through or not (`through` counts those that
//   did: most do not). The hit that ends the vehicle is counted. Splash raises none, and
//   neither does any round at a SOFT vehicle (front armour under 30 mm: jeep, technical, motorbike), so theirs are "not measured", never 0.
import { fx, type Sim, type SimEvent } from '@lions/sim';

export const MIN_LEG_TILES = 1;
export const REAR_DEG = 120;
export const FRONT_DEG = 60;
export const ALIGNED_DEG = 45;
export const MOVING_SHARE = 0.1;

/** What one vehicle type did. Ticks and counts, so rows from many runs add up. */
export interface FacingRow {
  type: string;
  side: number;
  /** The sim raises no `impact` for it, so its hits are unknown. */
  soft: boolean;
  movingTicks: number;
  over45Ticks: number;
  over90Ticks: number;
  legs: number;
  /** Legs that began while it was broken and running; not among `legs`. */
  fled: number;
  /** Legs whose goal lay behind the hull. */
  behind: number;
  /** Of those, the ones with an identified enemy ahead. */
  behindSeen: number;
  /** Of those, the ones in which its rear arc came round to one of those enemies. */
  rearShown: number;
  hits: number;
  rearHits: number;
  /** Rear hits during the turn of a `behindSeen` leg, and on the rest of that leg. */
  rearHitsInTurn: number;
  rearHitsAfterTurn: number;
  /** Of each of the four, the hits that went through the armour. */
  hitsThrough: number;
  rearHitsThrough: number;
  rearHitsInTurnThrough: number;
  rearHitsAfterTurnThrough: number;
}

export function emptyRow(type: string, side: number, soft = false): FacingRow {
  return {
    type, side, soft, movingTicks: 0, over45Ticks: 0, over90Ticks: 0, legs: 0, fled: 0, behind: 0, behindSeen: 0, rearShown: 0,
    hits: 0, rearHits: 0, rearHitsInTurn: 0, rearHitsAfterTurn: 0, hitsThrough: 0, rearHitsThrough: 0, rearHitsInTurnThrough: 0, rearHitsAfterTurnThrough: 0,
  };
}

/** The angle between two bearings in degrees, 0 to 180. */
export function between(aDeg: number, bDeg: number): number {
  const d = Math.abs(aDeg - bDeg) % 360;
  return d > 180 ? 360 - d : d;
}

const bearing = (dx: number, dy: number): number => (Math.atan2(dy, dx) * 180) / Math.PI;
const hullDeg = (facing: number): number => ((facing & 0xffff) * 360) / 65536;

interface Last {
  x: number;
  y: number;
  deg: number;
  moving: boolean;
  gx: number;
  gy: number;
  leg: 'none' | 'turn' | 'rest';
  /** It did not move this tick. */
  stands: boolean;
  /** The enemies that were ahead when it was sent back, until its rear has come round to one of them. */
  ahead: readonly number[];
}

/** Watches one world. Make it before the first tick you want counted, and call `after` with each tick's events. */
export class FacingWatch {
  private readonly last = new Map<number, Last>();
  private readonly byType = new Map<string, FacingRow>();

  constructor(private readonly sim: Sim) {
    for (let i = 0; i < sim.entityCount; i++) if (this.counts(i)) this.last.set(i, this.read(i));
  }

  rows(): FacingRow[] {
    return [...this.byType.values()];
  }

  after(events: readonly SimEvent[]): void {
    const { sim } = this;
    for (let i = 0; i < sim.entityCount; i++) {
      if (!this.counts(i)) continue;
      const now = this.read(i);
      const was = this.last.get(i);
      this.last.set(i, now);
      if (was !== undefined) this.step(i, was, now);
    }
    for (const e of events) {
      if (e.kind !== 'impact') continue;
      const u = this.last.get(e.target);
      if (u === undefined) continue;
      const row = this.row(e.target);
      const through = e.penetrated ? 1 : 0;
      row.hits++;
      row.hitsThrough += through;
      if (e.arc !== 'rear') continue;
      row.rearHits++;
      row.rearHitsThrough += through;
      if (u.stands || u.leg === 'none') continue;
      if (u.leg === 'turn') {
        row.rearHitsInTurn++;
        row.rearHitsInTurnThrough += through;
      } else {
        row.rearHitsAfterTurn++;
        row.rearHitsAfterTurnThrough += through;
      }
    }
    // Only now: the hit that ended a vehicle was read above, with the leg it was on the tick before.
    for (const i of [...this.last.keys()]) if (!this.counts(i)) this.last.delete(i);
  }

  private step(i: number, was: Last, now: Last): void {
    const { sim } = this;
    if (!now.moving) return;
    const row = this.row(i);
    now.leg = was.leg;
    now.ahead = was.ahead;
    const gdx = now.gx - was.x;
    const gdy = now.gy - was.y;
    const starts = Math.hypot(now.gx - was.gx, now.gy - was.gy) >= MIN_LEG_TILES && Math.hypot(gdx, gdy) >= MIN_LEG_TILES;
    if (starts && sim.state.routed[i] === 1) {
      row.fled++;
      now.leg = 'none';
      now.ahead = [];
    } else if (starts) {
      row.legs++;
      const off = between(bearing(gdx, gdy), was.deg);
      const back = off >= REAR_DEG;
      const ahead = back ? this.enemiesAhead(i, was) : [];
      const seen = ahead.length > 0;
      if (back) row.behind++;
      if (seen && was.leg !== 'turn') {
        row.behindSeen++;
        now.ahead = ahead;
      }
      // Sent somewhere else before the turn is done: the same turn, unless the new goal needs none.
      now.leg = seen || (was.leg === 'turn' && off > ALIGNED_DEG) ? 'turn' : 'none';
      if (now.leg === 'none') now.ahead = [];
    }
    if (now.ahead.some((j) => sim.state.alive[j] === 1 && this.offNose(now, j) >= REAR_DEG)) {
      row.rearShown++;
      now.ahead = [];
    }
    const dx = now.x - was.x;
    const dy = now.y - was.y;
    const full = fx.toNumber(sim.unitTypes[sim.state.typeIdx[i]].stepPerTick);
    if (Math.hypot(dx, dy) < full * MOVING_SHARE) return;
    now.stands = false;
    const err = between(bearing(dx, dy), now.deg);
    row.movingTicks++;
    if (err > 45) row.over45Ticks++;
    if (err > 90) row.over90Ticks++;
    if (now.leg === 'turn' && err <= ALIGNED_DEG) now.leg = 'rest';
  }

  private counts(i: number): boolean {
    const st = this.sim.state;
    if (st.alive[i] !== 1 || st.side[i] > 1) return false;
    const type = this.sim.unitTypes[st.typeIdx[i]];
    return type.wheeled && !type.isAir;
  }

  private read(i: number): Last {
    const st = this.sim.state;
    const [gx, gy] = this.sim.goalOf(i);
    return { x: fx.toNumber(st.posX[i]), y: fx.toNumber(st.posY[i]), deg: hullDeg(st.facing[i]), moving: st.moving[i] === 1, gx: fx.toNumber(gx), gy: fx.toNumber(gy), leg: 'none', stands: true, ahead: [] };
  }

  private offNose(u: Last, j: number): number {
    const st = this.sim.state;
    return between(bearing(fx.toNumber(st.posX[j]) - u.x, fx.toNumber(st.posY[j]) - u.y), u.deg);
  }

  private enemiesAhead(i: number, was: Last): number[] {
    const { sim } = this;
    const st = sim.state;
    const side = st.side[i];
    const sight = fx.toNumber(sim.unitTypes[st.typeIdx[i]].sight);
    const out: number[] = [];
    for (let j = 0; j < sim.entityCount; j++) {
      if (st.alive[j] !== 1 || st.side[j] !== 1 - side || sim.contactLevel(side, j) < 2 || sim.outOfFight(j)) continue;
      const dx = fx.toNumber(st.posX[j]) - was.x;
      const dy = fx.toNumber(st.posY[j]) - was.y;
      if (Math.hypot(dx, dy) <= sight && this.offNose(was, j) <= FRONT_DEG) out.push(j);
    }
    return out;
  }

  private row(i: number): FacingRow {
    const st = this.sim.state;
    const { id: type, isSoft } = this.sim.unitTypes[st.typeIdx[i]];
    const key = `${st.side[i]}:${type}`;
    let r = this.byType.get(key);
    if (r === undefined) this.byType.set(key, (r = emptyRow(type, st.side[i], isSoft)));
    return r;
  }
}

const FIGURES = ['movingTicks', 'over45Ticks', 'over90Ticks', 'legs', 'fled', 'behind', 'behindSeen', 'rearShown', 'hits', 'rearHits', 'rearHitsInTurn', 'rearHitsAfterTurn', 'hitsThrough', 'rearHitsThrough', 'rearHitsInTurnThrough', 'rearHitsAfterTurnThrough'] as const;
function add(to: FacingRow, r: FacingRow): void {
  for (const k of FIGURES) to[k] += r[k];
}

/** Adds rows of the same type and side together. */
export function sumRows(all: readonly FacingRow[]): FacingRow[] {
  const out = new Map<string, FacingRow>();
  for (const r of all) {
    const key = `${r.side}:${r.type}`;
    let t = out.get(key);
    if (t === undefined) out.set(key, (t = emptyRow(r.type, r.side, r.soft)));
    add(t, r);
  }
  return [...out.values()];
}

const TICKS_PER_MINUTE = 1200;
const share = (part: number, whole: number): string => (whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`);

/** The one table, most time on the move first within each side, with a total a side. */
export function facingTable(rows: readonly FacingRow[]): string {
  const lines = [
    '| Vehicle | Minutes moving | Over 45° | Over 90° | Legs | Goal behind | ... enemy ahead | ... rear shown to it | Rear hits in the turn | Rear hits after it, same leg | All rear hits | All hits |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  /** Hits, and how many of them went through. */
  const hits = (r: FacingRow, n: number, through: number): string => (r.soft ? 'not measured' : `${n} (${through})`);
  const line = (name: string, r: FacingRow): string =>
    `| ${name} | ${(r.movingTicks / TICKS_PER_MINUTE).toFixed(1)} | ${share(r.over45Ticks, r.movingTicks)} | ${share(r.over90Ticks, r.movingTicks)} | ${r.legs} | ${r.behind} | ${r.behindSeen} | ${r.rearShown} | ${hits(r, r.rearHitsInTurn, r.rearHitsInTurnThrough)} | ${hits(r, r.rearHitsAfterTurn, r.rearHitsAfterTurnThrough)} | ${hits(r, r.rearHits, r.rearHitsThrough)} | ${hits(r, r.hits, r.hitsThrough)} |`;
  for (const side of [0, 1]) {
    const mine = rows.filter((r) => r.side === side && (r.legs > 0 || r.movingTicks > 0 || r.hits > 0)).sort((a, b) => b.movingTicks - a.movingTicks || (a.type < b.type ? -1 : 1));
    if (mine.length === 0) continue;
    for (const r of mine) lines.push(line(r.type, r));
    const total = emptyRow('', side, mine.every((r) => r.soft));
    for (const r of mine) add(total, r);
    lines.push(line(side === 0 ? '**All of the player\'s**' : '**All of the enemy\'s**', total));
  }
  return lines.join('\n');
}
