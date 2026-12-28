/**
 * GH-3103: WHEN and WHERE a blood mark goes on the ground, as plain bookkeeping with no three and no sim (`ThreeRenderer` feeds it,
 * `blood-marks.test.ts` drives it). Four rules, each the lead's reading of the trial:
 *
 *  1. A pool goes under the body AS IT LIES: a dead man is registered at his death (`beginLie`) and his pools are stamped only when the
 *     body is down (`settle`), at the torso bone's place at that moment, so growth starts when he is down. A body that never settles in
 *     `LIE_TIMEOUT_SEC`, or is gone before it does, leaves nothing, and a torso off the ground (`AIR_LIMIT`) leaves no pool in the air.
 *  2. Nothing is stamped in the fog: a pool whose tile is not IN SIGHT right now waits in a bounded list (`PENDING_CAP`, oldest dropped)
 *     and is stamped, already aged by the date it carries, the first frame the tile is seen. After that it is an ordinary mark on the
 *     ground, and stays when the fog closes. "Explored" is not enough: ground seen once and dark again would show where an unseen
 *     enemy just died.
 *  3. A wounded man's pool is his: it is kept by his id, so a rescue can hand it to the fade (dries `BLOOD_RESCUE_DRY_EXTRA + 1` times as
 *     fast and is gone `BLOOD_RESCUE_FADE_SEC` later), and his death later throws no second pool.
 *  4. Small marks (the drops of a hit) are fewer than the bodies' own: at most `SMALL_CAP_BASE + SMALL_CAP_PER_POOL` per pool, never more
 *     than `SMALL_CAP_MAX`; each fades out `SMALL_LIFE_SEC` after it fell, and at the cap the OLDEST is hurried out first.
 */
import { BLOOD_RESCUE_FADE_SEC } from '../decal-maths';

export const LIE_TIMEOUT_SEC = 10;
export const PENDING_CAP = 128;
export const POOL_BUDGET = 400;
export const AIR_LIMIT = 0.6;
export const SMALL_LIFE_SEC = 75;
export const SMALL_HURRY_SEC = 8;
export const SMALL_CAP_BASE = 6;
export const SMALL_CAP_PER_POOL = 3;
export const SMALL_CAP_MAX = 100;

/** What `BloodMarks` needs of the renderer; tests fake it. */
export interface BloodSink {
  /** Is (x, z) in sight of the viewer RIGHT NOW (not merely seen once)? */
  visible(x: number, z: number): boolean;
  groundY(x: number, z: number): number;
  /** Stamps one `blood` decal; returns its serial, or -1 when the ground refuses it (a terrace). `fade` is the decal's fade word. */
  stamp(x: number, z: number, half: number, simMs: number, fade: number): number;
  setFade(serial: number, word: number): boolean;
  birthSec(serial: number): number | null;
}

interface Lie {
  readonly spots: () => readonly (readonly [number, number, number])[];
  readonly alive: () => boolean;
  wait: number;
}
interface Pending {
  readonly x: number;
  readonly z: number;
  readonly half: number;
  readonly simMs: number;
  readonly woundedId: number;
}
interface Small {
  readonly serial: number;
  endSec: number;
  hurried: boolean;
}

export class BloodMarks {
  private readonly lies = new Map<object, Lie>();
  private pending: Pending[] = [];
  private readonly woundedPool = new Map<number, number>();
  private smalls: Small[] = [];
  /** Body pools stamped so far (the budget's count, and the small marks' allowance). */
  pools = 0;

  constructor(private readonly sink: BloodSink) {}

  get pendingCount(): number {
    return this.pending.length;
  }
  get smallCount(): number {
    return this.smalls.length;
  }
  get lieCount(): number {
    return this.lies.size;
  }

  /** A man died: his body is `key` (its root); `spots` reads the torso places NOW, `alive` says the body is still in the scene. */
  beginLie(key: object, spots: Lie['spots'], alive: Lie['alive']): void {
    this.lies.set(key, { spots, alive, wait: 0 });
  }

  /** The body `key` is down: stamp its pools where it lies, dated `simMs`. */
  settle(key: object, simMs: number, half: number): void {
    const lie = this.lies.get(key);
    if (lie === undefined) return;
    this.lies.delete(key);
    if (!lie.alive()) return;
    for (const [x, y, z] of lie.spots()) {
      if (y - this.sink.groundY(x, z) > AIR_LIMIT) continue;
      this.pool(x, z, half, simMs, -1);
    }
  }

  /** The body `key` will leave no pool (it was cleared, or is not a body). */
  forget(key: object): void {
    this.lies.delete(key);
  }

  /** A pool of one's own at (x, z), dated `simMs`: now when the tile is in sight, else when it first is. */
  pool(x: number, z: number, half: number, simMs: number, woundedId: number): void {
    if (this.pools >= POOL_BUDGET) {
      this.woundedPool.delete(woundedId);
      return;
    }
    if (this.sink.visible(x, z)) {
      this.stampNow({ x, z, half, simMs, woundedId });
      return;
    }
    this.pending.push({ x, z, half, simMs, woundedId });
    while (this.pending.length > PENDING_CAP) {
      const dropped = this.pending.shift();
      if (dropped !== undefined) this.woundedPool.delete(dropped.woundedId);
    }
  }

  private stampNow(p: Pending): void {
    const serial = this.sink.stamp(p.x, p.z, p.half, p.simMs, 0);
    if (serial < 0) {
      this.woundedPool.delete(p.woundedId);
      return;
    }
    this.pools += 1;
    if (p.woundedId >= 0 && this.woundedPool.has(p.woundedId)) this.woundedPool.set(p.woundedId, serial);
  }

  /** A wounded man `id` lies at (x, z): his pool is kept by id for a rescue. */
  wounded(id: number, x: number, z: number, half: number, simMs: number): void {
    this.woundedPool.set(id, -1);
    this.pool(x, z, half, simMs, id);
  }

  /** The wounded man `id` died: his pool stays as it is (no second one), his record goes. */
  woundedDied(id: number): void {
    this.woundedPool.delete(id);
  }

  /** The wounded man `id` was rescued: his pool dries faster and fades out, or is never stamped if it was still waiting. */
  rescued(id: number, nowSec: number): void {
    const serial = this.woundedPool.get(id);
    if (serial === undefined) return;
    this.woundedPool.delete(id);
    if (serial < 0) {
      this.pending = this.pending.filter((p) => p.woundedId !== id);
      return;
    }
    const born = this.sink.birthSec(serial);
    if (born !== null) this.sink.setFade(serial, Math.max(0, nowSec - born) + BLOOD_RESCUE_FADE_SEC);
  }

  hasWounded(id: number): boolean {
    return this.woundedPool.has(id);
  }

  /** A small mark where a drop fell (only if the tile is in sight), under the cap, oldest-first fading. */
  small(x: number, z: number, half: number, simMs: number, nowSec: number): void {
    if (!this.sink.visible(x, z)) return;
    this.smalls = this.smalls.filter((m) => m.endSec > nowSec);
    const cap = Math.min(SMALL_CAP_MAX, SMALL_CAP_BASE + SMALL_CAP_PER_POOL * this.pools);
    if (this.smalls.length >= cap) {
      const oldest = this.smalls.find((m) => !m.hurried);
      if (oldest !== undefined) {
        const born = this.sink.birthSec(oldest.serial);
        if (born !== null) this.sink.setFade(oldest.serial, -(Math.max(0, nowSec - born) + SMALL_HURRY_SEC));
        oldest.hurried = true;
        oldest.endSec = nowSec + SMALL_HURRY_SEC;
      }
      return;
    }
    const serial = this.sink.stamp(x, z, half, simMs, -SMALL_LIFE_SEC);
    if (serial >= 0) this.smalls.push({ serial, endSec: nowSec + SMALL_LIFE_SEC, hurried: false });
  }

  /** Once a frame, with the time the GAME moved (0 in a pause): ages the lies (dropping the cleared and the stuck) and stamps any waiting pool whose tile is now in sight. */
  step(dtSec: number): void {
    for (const [key, lie] of this.lies) {
      lie.wait += dtSec;
      if (!lie.alive() || lie.wait > LIE_TIMEOUT_SEC) this.lies.delete(key);
    }
    if (this.pending.length === 0) return;
    const still: Pending[] = [];
    for (const p of this.pending) {
      if (this.sink.visible(p.x, p.z)) {
        if (this.pools < POOL_BUDGET) this.stampNow(p);
        else this.woundedPool.delete(p.woundedId);
      } else still.push(p);
    }
    this.pending = still;
  }
}

/**
 * The sim events that mean a wounded man was RESCUED (GH-707): carried to an evacuation point (`woundEvacuated`), admitted at an aid post
 * (`woundAdmitted`), or released from the field hold to rejoin his squad (`woundRejoined`). His `removed` flag is NOT that signal: a script's
 * `remove` trigger, an abduction and the two rescue ends all leave `removed` 1 with `evacuated` false, so only the event says why he went.
 * A man shot dead (`destroyed`), removed by a script (`removed`) or stabilised on the spot (`woundStabilised`) is NOT rescued: his
 * pool stays and ages as any other. A man lost at a fallen post (`woundLost`) was admitted there first, so his pool is already fading.
 */
export const RESCUE_EVENT_KINDS: readonly string[] = ['woundEvacuated', 'woundAdmitted', 'woundRejoined'];

/** The entity a rescue event names, or -1 for any other event. */
export function rescuedEntityOf(e: { readonly kind: string; readonly entity?: number }): number {
  return RESCUE_EVENT_KINDS.includes(e.kind) && e.entity !== undefined ? e.entity : -1;
}
