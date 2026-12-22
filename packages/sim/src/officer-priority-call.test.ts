// GH-298 (officers, build plan GH-2796 slice S6): the priority call at the runtime. Who may make it, onto what, when, what
// it costs, and that a save carries it. The rounds themselves, and what "can see" means, are `officer-fires.test.ts`.
//
// Every expected number is a literal: the first call is free, every later one costs an air strike's 250; 60 s = 1200 ticks
// between two; the round lands 60 ticks after the call is applied.
import { describe, expect, it } from 'vitest';
import { PC_OFFICER, PC_SEEN, PC_UNSEEN, priorityWorld } from './runtime-priority-world.test-helper';
import { encodeRuntimeSection } from './runtime-snapshot';
import { encodeSim, restoreSim } from './snapshot';

const SEEN = PC_SEEN;
const UNSEEN = PC_UNSEEN;
const world = priorityWorld;
const OFFICER = PC_OFFICER;

describe('the priority call (runtime)', () => {
  it('as a command: queued, applied by the runtime, and the profile\'s round lands 60 ticks on, his', () => {
    const w = world(0);
    w.step(5);
    w.sim.queueCommand({ kind: 'priorityCall', side: 0, x: SEEN[0], y: SEEN[1] });
    expect(w.rt.applyQueued()).toBe(1);
    w.step(61); // applied on tick 5, lands on tick 65
    expect(w.strikes()).toEqual([{ tick: 65, by: OFFICER, profile: 3 }]);
  });

  it('the first is free, the second waits 1200 ticks and costs 250', () => {
    const w = world(300);
    w.step(5);
    expect([w.rt.priorityCallCost, w.rt.priorityCallCooldown]).toEqual([0, 0]);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(true); // tick 5: ready again on tick 1205
    expect([w.rt.intel, w.rt.priorityCallCost, w.rt.priorityCallCooldown]).toEqual([300, 250, 1200]);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(false);
    w.step(1199);
    expect(w.sim.tickCount).toBe(1204);
    expect(w.rt.priorityCallCooldown).toBe(1);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(false);
    expect(w.rt.intel).toBe(300); // a refusal charges nothing
    w.step(1);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(true);
    expect(w.rt.intel).toBe(50);
    w.step(1200); // the cooldown is over, and 50 does not buy a third
    expect(w.rt.priorityCallCooldown).toBe(0);
    expect(w.rt.canPriorityCall(...SEEN)).toBe(false);
    expect(w.strikes().map((s) => s.tick)).toEqual([65, 1265]);
  });

  it('only onto ground he can see; a refusal starts no cooldown and leaves the free call', () => {
    const w = world(0);
    w.step(5);
    expect(w.rt.requestPriorityCall(...UNSEEN)).toBe(false);
    expect([w.rt.priorityCallCost, w.rt.priorityCallCooldown]).toEqual([0, 0]);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(true);
  });

  it('not while he is pinned, and not once he is dead', () => {
    const a = world(0);
    a.sim.debugSuppress(OFFICER, 131072);
    a.step(1);
    expect(a.sim.state.pinned[OFFICER]).toBe(1);
    expect(a.rt.requestPriorityCall(...SEEN)).toBe(false);
    const b = world(1000);
    b.sim.debugKill(OFFICER);
    b.step(1);
    expect(b.rt.requestPriorityCall(...SEEN)).toBe(false);
  });

  it('not in a set-up: refused before it is paid for, and free again at the bell', () => {
    const w = world(300);
    w.sim.beginSetup({ untilTick: 20, region: new Int8Array(40 * 12) });
    w.step(5);
    w.sim.queueCommand({ kind: 'priorityCall', side: 0, x: SEEN[0], y: SEEN[1] });
    expect(w.rt.applyQueued()).toBe(0);
    expect([w.rt.priorityCallCost, w.rt.priorityCallCooldown]).toEqual([0, 0]);
    w.step(15);
    expect(w.sim.setupActive).toBe(false);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(true);
  });

  it('nobody else makes it: no officer, another officer, or the other side', () => {
    for (const officer of [null, 'pc_maya']) {
      const w = world(1000, officer);
      w.step(5);
      expect(w.rt.requestPriorityCall(...SEEN), String(officer)).toBe(false);
    }
    const w = world(1000, 'pc_sagi', [true, true]); // a person holds side 1 too, so its command reaches the runtime
    w.step(5);
    for (const [side, taken] of [[1, 0], [0, 1]]) {
      w.sim.queueCommand({ kind: 'priorityCall', side, x: SEEN[0], y: SEEN[1] });
      expect(w.rt.applyQueued(), `side ${side}`).toBe(taken);
    }
  });

  it('not underground, and not once the mission has ended', () => {
    const a = world(0);
    a.step(5);
    a.sim.state.tunnelIn[OFFICER] = 0;
    expect(a.rt.requestPriorityCall(...SEEN)).toBe(false);
    a.sim.state.tunnelIn[OFFICER] = -1;
    expect(a.rt.requestPriorityCall(...SEEN)).toBe(true);
    const b = world(0);
    b.step(5);
    b.sim.debugKill(1); // the whole enemy: the one objective is met
    b.step(2);
    expect(b.sim.canObserve(OFFICER, ...SEEN)).toBe(true);
    expect(b.rt.requestPriorityCall(...SEEN)).toBe(false);
  });

  it('a fall before the sim applies it spends the call: no round, no refund', () => {
    const w = world(300);
    w.step(5);
    expect(w.rt.requestPriorityCall(...SEEN)).toBe(true);
    w.sim.debugKill(OFFICER);
    w.step(70);
    expect(w.strikes()).toEqual([]);
    expect([w.rt.priorityCallCost, w.rt.priorityCallCooldown]).toEqual([250, 1130]);
  });

  it('`digest()` reads both words once a call was made, and nothing before', () => {
    const w = world(0);
    const twin = world(0);
    w.step(5);
    twin.step(5);
    expect(w.rt.digest()).toBe(twin.rt.digest());
    const words = w.rt as unknown as { priorityCalls: number; priorityReadyTick: number };
    words.priorityReadyTick = 9; // no call was made, so this is no state yet
    expect(w.rt.digest()).toBe(twin.rt.digest());
    words.priorityCalls = 1;
    const one = w.rt.digest();
    expect(one).not.toBe(twin.rt.digest());
    words.priorityCalls = 2;
    expect(w.rt.digest()).not.toBe(one);
    words.priorityCalls = 1;
    words.priorityReadyTick = 10;
    expect(w.rt.digest()).not.toBe(one);
  });

  it('a save carries it: restored at tick 600, the second call is still refused until tick 1205 and still costs 250', () => {
    const a = world(300);
    a.step(5);
    expect(a.rt.requestPriorityCall(...SEEN)).toBe(true);
    a.step(595);
    const bytes = encodeSim(a.sim, {}, a.rt);
    const b = world(300);
    restoreSim(b.sim, bytes, b.rt);
    expect([b.rt.priorityCallCost, b.rt.priorityCallCooldown]).toEqual([250, 605]);
    expect(b.rt.digest()).toBe(a.rt.digest());
    expect(encodeRuntimeSection(b.rt, b.sim)).toEqual(encodeRuntimeSection(a.rt, a.sim));
    b.step(604);
    expect(b.rt.requestPriorityCall(...SEEN)).toBe(false);
    b.step(1);
    expect(b.rt.requestPriorityCall(...SEEN)).toBe(true);
    expect(b.rt.intel).toBe(50);
  });

  it.each([
    ['fewer calls than none', { priorityCalls: -5 }, /priorityCalls: -5 is outside/],
    ['a ready tick before the first', { priorityCalls: 1, priorityReadyTick: -1 }, /priorityReadyTick: -1 is outside/],
    // The digest folds neither word before the first call, so nothing else would see this one.
    ['a cooldown running with no call made', { priorityReadyTick: 99999 }, /priorityReadyTick: 99999 with no call made/],
  ])('a restore refuses %s', (_what, edit, reason) => {
    const a = world(300);
    a.step(5);
    const restore = (): void => {
      const b = world(300);
      restoreSim(b.sim, encodeSim(a.sim, {}, a.rt), b.rt);
    };
    expect(restore).not.toThrow();
    Object.assign(a.rt, edit);
    expect(restore).toThrow(reason);
  });
});
