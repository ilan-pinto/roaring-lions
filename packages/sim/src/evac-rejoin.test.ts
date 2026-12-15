import { describe, expect, it, vi } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent } from './sim';
import { AMBULANCE, CIVILIAN, MEDEVAC, OTHER_SQUAD, RIFLES, SQUAD, col, deliver, hit, of, world } from '../../../tools/src/evac_rejoin_world';

// GH-1946 slice 1 (the lead, 1 Dec 2026): a rescued man rejoins his squad without an aid post. The rule is ON here:
// EVAC_REJOIN_TICKS is mocked to 200 whatever the shipped constant is, so this file means the same before and after the
// switch-on commit. `evac-rejoin-off.test.ts` is its control at 0.
vi.mock('./tuning', async (importOriginal) => ({ ...(await importOriginal<typeof import('./tuning')>()), EVAC_REJOIN_TICKS: 200 }));

const REJOIN = 200;
const DRIVE = 160; // ticks for the ambulance to cover the 9 tiles at 2 tiles/s, with room

/** Tick on until `n` ticks after the man left the board (`at`, the sim tick he was handed off), collecting events. */
function tickTo(w: { sim: Sim }, at: number, n: number): SimEvent[] {
  const evs: SimEvent[] = [];
  while (w.sim.tickCount < at + n) evs.push(...w.sim.tick());
  return evs;
}

/** Tick until `pred`, at most `n` ticks; the sim's tick count when it held, or -1. */
function until(sim: Sim, n: number, pred: () => boolean): number {
  for (let t = 0; t < n; t++) {
    sim.tick();
    if (pred()) return sim.tickCount;
  }
  return -1;
}

describe('a rescued man rejoins his squad 20 s after delivery (GH-1946)', () => {
  it('held off the board for exactly 200 ticks, then figuresUp + 1 and scars + 1, with a woundRejoined and no woundEvacuated', () => {
    const w = world();
    const [squad, man] = w.down(3.5, 6.5);
    expect(col(w.sim, 'figuresUp')[squad]).toBe(3);
    expect(w.sim.state.hp[squad]).toBe(fx.fromInt(300));
    const run = deliver(w, man, DRIVE);
    expect(run.at).toBeGreaterThan(0);
    // Handed off: off the board, ADMITTED at the field, no event of either kind, his squad unchanged.
    expect([w.sim.state.alive[man], w.sim.state.woundState[man], col(w.sim, 'admittedAt')[man], col(w.sim, 'woundTimer')[man]]).toEqual([0, 3, -2, REJOIN - (w.sim.tickCount - run.at)]);
    expect(of(run.evs, 'woundEvacuated')).toEqual([]);
    // 199 ticks after the hand-off he is still held; the 200th puts him back.
    const evs = tickTo(w, run.at, REJOIN - 1);
    expect([col(w.sim, 'figuresUp')[squad], w.sim.state.woundState[man]]).toEqual([3, 3]);
    evs.push(...w.sim.tick());
    expect(col(w.sim, 'figuresUp')[squad]).toBe(4);
    expect(col(w.sim, 'scars')[squad]).toBe(1);
    expect(w.sim.state.hp[squad]).toBe(fx.fromInt(400)); // 300 + one share of 100, capped at 4 men's 400
    expect(of(evs, 'woundRejoined').map((e) => [e.entity, e.squad])).toEqual([[man, squad]]);
    expect(of(evs, 'woundEvacuated')).toEqual([]);
    expect([w.sim.state.woundState[man], col(w.sim, 'admittedAt')[man], col(w.sim, 'woundTimer')[man]]).toEqual([4, -1, 0]);
  });

  it('with scars: a squad that has been rescued twice gets scarredShare(100, 2) = 60, not 100', () => {
    const w = world();
    const [squad, man] = w.down(3.5, 6.5);
    col(w.sim, 'scars')[squad] = 2; // the squad is already scarred twice (WOUND_SCAR_STEP 0.2: x0.6)
    const run = deliver(w, man, DRIVE);
    tickTo(w, run.at, REJOIN);
    expect(col(w.sim, 'figuresUp')[squad]).toBe(4);
    expect(col(w.sim, 'scars')[squad]).toBe(3);
    // 300 + fx.mul(100, 1 - 2 x 0.2): the whole share would be 400 (capped); 60 is 360.
    expect(w.sim.state.hp[squad]).toBe(fx.fromInt(300) + fx.mul(fx.fromInt(100), fx.from(0.6)));
  });

  it('his parent is dead: the nearest same-type squad of his side below full takes him, measured from where he was delivered', () => {
    const w = world();
    const [parent, man] = w.down(3.5, 6.5);
    const [near] = w.down(13.5, 8.5); // near the evac point at (12.5, 5.5)
    const [far] = w.down(1.5, 1.5); // nearest to the map's origin, far from the delivery point: a rule that measured from (0, 0) would pick him
    w.sim.debugKill(parent);
    const run = deliver(w, man, DRIVE);
    tickTo(w, run.at, REJOIN);
    expect([col(w.sim, 'figuresUp')[near], col(w.sim, 'figuresUp')[far]]).toEqual([4, 3]);
  });

  it('never a squad of another type, an enemy squad, or a full one: with none below full he leaves alive (woundEvacuated, carrier -1)', () => {
    const w = world();
    const [parent, man] = w.down(3.5, 6.5);
    const [other] = w.down(12.5, 7.5, 0, OTHER_SQUAD); // nearest, below full, the wrong type
    const [enemy] = w.down(12.5, 4.5, 1); // an enemy squad below full
    const full = w.put(SQUAD, 0, 11.5, 5.5); // same type, at full strength
    w.sim.debugKill(parent);
    const run = deliver(w, man, DRIVE);
    const evs = tickTo(w, run.at, REJOIN);
    expect([col(w.sim, 'figuresUp')[other], col(w.sim, 'figuresUp')[enemy], col(w.sim, 'figuresUp')[full]]).toEqual([3, 3, 4]);
    expect(of(evs, 'woundRejoined')).toEqual([]);
    expect(of(evs, 'woundEvacuated').map((e) => [e.entity, e.carrier, e.side])).toEqual([[man, -1, 0]]);
    expect([w.sim.state.alive[man], w.sim.state.woundState[man]]).toEqual([0, 4]);
  });

  it('an enemy wounded, a civilian wounded and a last man are NOT held: they leave alive at delivery, as today', () => {
    // Enemy: the carrier is side 0, the man side 1.
    const e = world();
    const [, enemyMan] = e.down(3.5, 6.5, 1);
    const re = deliver(e, enemyMan, 400);
    expect(of(re.evs, 'woundEvacuated').map((x) => [x.entity, x.carrier, x.side])).toEqual([[enemyMan, re.amb, 0]]);
    expect([e.sim.state.woundState[enemyMan], of(re.evs, 'woundRejoined')]).toEqual([4, []]);
    // Civilian downed in place.
    const c = world();
    const civ = c.put(CIVILIAN, 2, 3.5, 6.5);
    hit(c.sim, civ, 100, c.shooter);
    expect(c.sim.state.woundState[civ]).toBe(1);
    const rc = deliver(c, civ, 400);
    expect(of(rc.evs, 'woundEvacuated').map((x) => [x.entity, x.carrier])).toEqual([[civ, rc.amb]]);
    expect(c.sim.state.woundState[civ]).toBe(4);
    // A last man: no parent (-1).
    const l = world();
    const [lsquad, last] = l.down(3.5, 6.5);
    col(l.sim, 'woundParent')[last] = -1;
    const rl = deliver(l, last, 400);
    // At the delivery, by the carrier (a held man would be evacuated 200 ticks later with carrier -1, if at all).
    expect(of(rl.evs, 'woundEvacuated').map((x) => [x.entity, x.carrier])).toEqual([[last, rl.amb]]);
    expect([l.sim.state.woundState[last], col(l.sim, 'figuresUp')[lsquad]]).toEqual([4, 3]);
  });

  it('a medevac lifting off holds him too, and he rejoins from the heli\'s position', () => {
    const w = world();
    const [squad, man] = w.down(5.5, 6.5);
    const heli = w.put(MEDEVAC, 0, 5.5, 5.5);
    w.sim.state.airState[heli] = 2; // AIR_LANDED
    expect(w.sim.embarkAtSpawn(heli, man)).toBe(true);
    w.sim.tick();
    w.sim.queueCommand({ kind: 'move', ids: [heli], x: fx.from(15.5), y: fx.from(5.5) });
    const evs = w.sim.tick();
    expect(of(evs, 'woundEvacuated')).toEqual([]);
    expect([w.sim.state.alive[man], w.sim.state.woundState[man], col(w.sim, 'admittedAt')[man]]).toEqual([0, 3, -2]);
    // Exactly 200 ticks after the lift, as on the ground: 199 later he is still held, the 200th puts him back.
    for (let t = 0; t < REJOIN - 1; t++) w.sim.tick();
    expect([col(w.sim, 'figuresUp')[squad], w.sim.state.woundState[man]]).toEqual([3, 3]);
    w.sim.tick();
    expect(col(w.sim, 'figuresUp')[squad]).toBe(4);
  });

  it('the aid post is untouched: a man admitted at a post still waits his own treat_s, not the field delay', () => {
    // A held man must never be mistaken for a post patient: stepAidPosts skips admittedAt < 0 and reads a post's index otherwise.
    const w = world();
    const [, man] = w.down(3.5, 6.5);
    // A post far from the evac point, so `stepAidPosts` runs its patient loop (it returns at once with no post at all).
    w.sim.addStructure(w.sim.addStructureType({ id: 'er_aid', hp_per_tile: 200, aid: { admit_radius: 2, treat_s: 10, dispatch_radius: 12 } }), [10 * 24 + 22], { owner: 0 });
    const run = deliver(w, man, DRIVE);
    // If stepAidPosts read admittedAt -2 as a structure index it would index out of range or lose him (GONE, `woundLost`).
    expect(until(w.sim, run.at + REJOIN - 1 - w.sim.tickCount, () => w.sim.state.woundState[man] !== 3)).toBe(-1);
    expect(col(w.sim, 'admittedAt')[man]).toBe(-2);
    expect(run.at).toBeGreaterThan(0);
  });

  it('a world with no wound content never reaches the rule: two builds hash alike and nobody is held', () => {
    const mk = (): Sim => {
      const sim = new Sim({ seed: 5, width: 12, height: 12, capacity: 8 });
      sim.addUnitType(RIFLES);
      sim.addUnitType(AMBULANCE);
      sim.spawn(0, 0, fx.from(3.5), fx.from(3.5));
      sim.addEvacPoint(0, fx.from(6.5), fx.from(3.5));
      return sim;
    };
    const a = mk();
    const b = mk();
    for (let t = 0; t < 100; t++) {
      a.tick();
      b.tick();
    }
    expect(a.hash()).toBe(b.hash());
    expect(col(a, 'woundState').every((v) => v === 0)).toBe(true);
  });
});
