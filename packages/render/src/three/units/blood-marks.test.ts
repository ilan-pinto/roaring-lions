// GH-3103: when and where a blood mark is stamped (the bookkeeping, with a fake renderer). Each rule has its own failing input.
import { describe, expect, it } from 'vitest';
import { BLOOD_RESCUE_FADE_SEC } from '../decal-maths';
import {
  AIR_LIMIT,
  BloodMarks,
  LIE_TIMEOUT_SEC,
  PENDING_CAP,
  RESCUE_EVENT_KINDS,
  rescuedEntityOf,
  POOL_BUDGET,
  SMALL_CAP_BASE,
  SMALL_CAP_MAX,
  SMALL_CAP_PER_POOL,
  SMALL_HURRY_SEC,
  SMALL_LIFE_SEC,
  type BloodSink,
} from './blood-marks';

interface Stamped {
  x: number;
  z: number;
  half: number;
  simMs: number;
  fade: number;
}
function fake(opts: { visible?: (x: number, z: number) => boolean; ground?: number } = {}): { sink: BloodSink; stamps: Stamped[]; fades: Map<number, number>; seen: { fn: (x: number, z: number) => boolean } } {
  const stamps: Stamped[] = [];
  const fades = new Map<number, number>();
  const seen = { fn: opts.visible ?? ((): boolean => true) };
  const sink: BloodSink = {
    visible: (x, z) => seen.fn(x, z),
    groundY: () => opts.ground ?? 0,
    stamp: (x, z, half, simMs, fade) => {
      stamps.push({ x, z, half, simMs, fade });
      return stamps.length - 1;
    },
    setFade: (serial, word) => {
      fades.set(serial, word);
      return true;
    },
    birthSec: (serial) => (stamps[serial]?.simMs ?? 0) / 1000,
  };
  return { sink, stamps, fades, seen };
}
const body = (): object => ({});
const at = (x: number, y: number, z: number) => (): readonly (readonly [number, number, number])[] => [[x, y, z]];

describe('a pool goes under the body as it lies', () => {
  it('stamps nothing at death, and at the settle stamps at the torso place then, dated then', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    const key = body();
    let torso: [number, number, number] = [5, 0.5, 5];
    m.beginLie(key, () => [torso], () => true);
    expect(f.stamps).toHaveLength(0);
    torso = [6.2, 0.05, 5.4]; // the ragdoll carried it before it came to rest
    m.settle(key, 9000, 0.44);
    expect(f.stamps).toEqual([{ x: 6.2, z: 5.4, half: 0.44, simMs: 9000, fade: 0 }]);
  });
  it('leaves no pool for a body that never settles, or was cleared first, and does not stall the list', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    const stuck = body();
    const gone = body();
    let there = true;
    m.beginLie(stuck, at(1, 0, 1), () => true);
    m.beginLie(gone, at(2, 0, 2), () => there);
    there = false;
    m.step(1);
    expect(m.lieCount).toBe(1); // the cleared one is dropped at once
    m.step(LIE_TIMEOUT_SEC + 1);
    expect(m.lieCount).toBe(0); // the stuck one times out
    m.settle(stuck, 1, 0.4);
    m.settle(gone, 1, 0.4);
    expect(f.stamps).toHaveLength(0);
  });
  it('leaves no pool in the air (a torso well above the ground)', () => {
    const f = fake({ ground: 0 });
    const m = new BloodMarks(f.sink);
    const key = body();
    m.beginLie(key, at(3, AIR_LIMIT + 0.1, 3), () => true);
    m.settle(key, 1, 0.4);
    expect(f.stamps).toHaveLength(0);
  });
});

describe('nothing is stamped in the fog', () => {
  it('an enemy dying on ground seen once but dark now leaves no pool; one of ours walks up and the pool is there, already aged', () => {
    const f = fake({ visible: () => false });
    const m = new BloodMarks(f.sink);
    const key = body();
    m.beginLie(key, at(10, 0, 10), () => true);
    m.settle(key, 5000, 0.44);
    m.step(0.016);
    expect(f.stamps).toHaveLength(0);
    expect(m.pendingCount).toBe(1);
    f.seen.fn = (x, z) => Math.hypot(x - 10, z - 10) < 4; // our men arrive
    m.step(0.016);
    expect(f.stamps).toEqual([{ x: 10, z: 10, half: 0.44, simMs: 5000, fade: 0 }]); // dated at the settle: 35 s old when first seen
    expect(m.pendingCount).toBe(0);
  });
  it('the waiting list is bounded and drops the oldest', () => {
    const f = fake({ visible: () => false });
    const m = new BloodMarks(f.sink);
    for (let i = 0; i < PENDING_CAP + 10; i++) m.pool(i, 0, 0.4, i, -1);
    expect(m.pendingCount).toBe(PENDING_CAP);
    f.seen.fn = () => true;
    m.step(0.016);
    expect(f.stamps[0].x).toBe(10); // the first ten were dropped
  });
});

describe('a wounded man\'s pool', () => {
  it('after a rescue dries and fades sooner: its fade word is its age plus the rescue fade, a positive one', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    m.wounded(7, 4, 4, 0.4, 20000);
    m.rescued(7, 50);
    expect(f.fades.get(0)).toBe(30 + BLOOD_RESCUE_FADE_SEC);
    m.rescued(7, 60); // a second rescue is nothing
    expect(f.fades.size).toBe(1);
  });
  it('a rescue before the pool was ever seen stamps nothing at all', () => {
    const f = fake({ visible: () => false });
    const m = new BloodMarks(f.sink);
    m.wounded(7, 4, 4, 0.4, 0);
    m.rescued(7, 5);
    f.seen.fn = () => true;
    m.step(0.016);
    expect(f.stamps).toHaveLength(0);
  });
  it('his death later keeps the pool he has and starts no second record', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    m.wounded(7, 4, 4, 0.4, 0);
    expect(m.hasWounded(7)).toBe(true);
    m.woundedDied(7);
    expect(m.hasWounded(7)).toBe(false);
    expect(f.stamps).toHaveLength(1);
  });
});

describe('bodies stay the larger mark', () => {
  it('stamps small marks only on ground in sight, up to the cap, and then hurries the OLDEST out instead of adding', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    const cap = SMALL_CAP_BASE; // no pools yet
    for (let i = 0; i < cap; i++) m.small(i, 0, 0.09, i * 1000, i);
    expect(f.stamps).toHaveLength(cap);
    for (const s of f.stamps) expect(s.fade).toBe(-SMALL_LIFE_SEC);
    m.small(99, 0, 0.09, 9000, 9);
    expect(f.stamps).toHaveLength(cap); // not added
    expect(f.fades.get(0)).toBe(-(9 + SMALL_HURRY_SEC)); // the oldest (serial 0, born at 0 s) fades first
    expect(f.fades.size).toBe(1);
    m.small(98, 0, 0.09, 9500, 9.5);
    expect(f.fades.get(1)).toBe(-(9.5 - 1 + SMALL_HURRY_SEC)); // then the next oldest
  });
  it('the cap grows with the bodies\' pools, never past the maximum', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    for (let i = 0; i < 10; i++) m.pool(i, 0, 0.4, 0, -1);
    for (let i = 0; i < 500; i++) m.small(i, 1, 0.09, 0, 0);
    expect(m.smallCount).toBe(Math.min(SMALL_CAP_MAX, SMALL_CAP_BASE + SMALL_CAP_PER_POOL * 10));
    for (let i = 0; i < 100; i++) m.pool(i, 2, 0.4, 0, -1);
    for (let i = 0; i < 500; i++) m.small(i, 3, 0.09, 0, 0);
    expect(m.smallCount).toBe(SMALL_CAP_MAX);
  });
  it('a small mark that has faded frees its place, and none is stamped on ground out of sight', () => {
    const f = fake({ visible: () => false });
    const m = new BloodMarks(f.sink);
    m.small(1, 1, 0.09, 0, 0);
    expect(f.stamps).toHaveLength(0);
    f.seen.fn = () => true;
    for (let i = 0; i < SMALL_CAP_BASE; i++) m.small(i, 1, 0.09, 0, 0);
    m.small(50, 1, 0.09, 0, SMALL_LIFE_SEC + 1);
    expect(m.smallCount).toBe(1);
  });
  it('the pool budget is a ceiling', () => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    for (let i = 0; i < POOL_BUDGET + 20; i++) m.pool(i, 0, 0.4, 0, -1);
    expect(f.stamps).toHaveLength(POOL_BUDGET);
  });
});

describe('which way a wounded man leaves decides whether his pool fades (GH-3103)', () => {
  // One row per reason a wounded man stops being on the board. `removed` is 1 for the first five and `evacuated` is false for all of them,
  // which is why neither is the signal: only the sim event says why. Event shapes are the sim's own (`SimEvent`).
  const reasons: readonly { why: string; event: { kind: string; entity: number }; rescued: boolean }[] = [
    { why: 'carried to an evacuation point', event: { kind: 'woundEvacuated', entity: 7 }, rescued: true },
    { why: 'admitted at an aid post', event: { kind: 'woundAdmitted', entity: 7 }, rescued: true },
    { why: 'released from the field hold to his squad', event: { kind: 'woundRejoined', entity: 7 }, rescued: true },
    { why: 'taken off the board by a script', event: { kind: 'removed', entity: 7 }, rescued: false },
    { why: 'lost when the post he was admitted at fell (his admission has already dried the pool)', event: { kind: 'woundLost', entity: 7 }, rescued: false },
    { why: 'shot dead where he lay', event: { kind: 'destroyed', entity: 7 }, rescued: false },
    { why: 'stabilised by a medic (still on the ground)', event: { kind: 'woundStabilised', entity: 7 }, rescued: false },
    { why: 'went down wounded (the start, not the end)', event: { kind: 'woundedDown', entity: 7 }, rescued: false },
  ];
  it.each(reasons)('$why: pool fades = $rescued', ({ event, rescued }) => {
    const f = fake();
    const m = new BloodMarks(f.sink);
    m.wounded(7, 3, 3, 0.4, 1000);
    m.step(0);
    const id = rescuedEntityOf(event);
    if (id >= 0) m.rescued(id, 5);
    expect(id).toBe(rescued ? 7 : -1);
    expect(f.fades.size).toBe(rescued ? 1 : 0);
  });
  it('the rescue list is exactly these three kinds, and an event with no entity names nobody', () => {
    expect([...RESCUE_EVENT_KINDS].sort()).toEqual(['woundAdmitted', 'woundEvacuated', 'woundRejoined']);
    expect(rescuedEntityOf({ kind: 'woundEvacuated' })).toBe(-1);
  });
});
