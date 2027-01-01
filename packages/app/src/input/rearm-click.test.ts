import { describe, expect, it } from 'vitest';
import { AIR_LANDED, AIR_LANDING, Sim, fx, type UnitTypeJson } from '@lions/sim';
import { applyIntent, orderDenied, resolvePointer } from './intents';
import { simIntentWorld } from './pointer';

// GH-3436: an attack click on an aircraft being rearmed leaves it the order it is holding. Its stores read as empty for
// the enemy clicked, so the click used to send it the halt an out-of-rounds unit gets, and a halt calls a held order off
// (GH-3261). No shipped unit flies a sortie yet, so the types here are literals.

const JET: UnitTypeJson = {
  id: 'rc_jet',
  role: 'gunship',
  hull: { hp: 600, armor: { front: 24, side: 18, rear: 14 } },
  mobility: { speed_tiles_s: 5.5, turn_rate_deg_s: 90, domain: 'air', flight: 'fixed_wing' },
  sensors: { optics: 1.8, sight_tiles: 16, signature: 0.22 },
  sortie: { rearm_s: 10, egress_tiles: 6 },
  weapons: [{ id: 'rc_bomb', type: 'he', range_tiles: 8, effective_range_tiles: 7, accuracy: 0.9, penetration: 250, damage: 450, splash_tiles: 1.6, rof_per_min: 60, magazine: 2, can_target: ['ground', 'structure'] }],
};
/** The same jet with a gun that never runs dry and can do nothing to a tank. */
const GUN_JET: UnitTypeJson = {
  ...JET,
  id: 'rc_gunjet',
  weapons: [...(JET.weapons ?? []), { id: 'rc_gun', type: 'small_arms', range_tiles: 8, accuracy: 0.5, penetration: 1, damage: 1, rof_per_min: 120 }],
};
const UNARMED: UnitTypeJson = {
  id: 'rc_runner',
  role: 'infantry',
  hull: { hp: 200, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 0.4 },
};
const TEAM: UnitTypeJson = {
  id: 'rc_team',
  role: 'at_team',
  hull: { hp: 200, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 16, signature: 0.4 },
  weapons: [{ id: 'rc_missile', type: 'atgm', range_tiles: 10, accuracy: 0.9, penetration: 600, damage: 50, rof_per_min: 6, magazine: 2 }],
};
/** The D9 as `unarmedVehicle` reads it: a ground vehicle with no weapon. */
const D9: UnitTypeJson = {
  id: 'rc_d9',
  role: 'engineer',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 } },
  mobility: { speed_tiles_s: 0.6, wheeled: true },
  sensors: { optics: 1, sight_tiles: 4, signature: 0.6 },
};
const HULK: UnitTypeJson = {
  id: 'rc_hulk',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 200, side: 200, rear: 200 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
};

function world(type: UnitTypeJson = JET) {
  const sim = new Sim({ seed: 0x3436, width: 48, height: 48, capacity: 16 });
  const jetType = sim.addUnitType(type);
  const camp = sim.addStructure(sim.addStructureType({ id: 'rc_camp', name: 'Camp', hp_per_tile: 400, produces_for: 0 }), [
    22 * 48 + 6,
    22 * 48 + 7,
    23 * 48 + 6,
    23 * 48 + 7,
  ]);
  const jet = sim.spawn(jetType, 0, fx.from(12.5), fx.from(24.5));
  sim.setSortieHome(jet, camp);
  const hulk = sim.spawn(sim.addUnitType(HULK), 1, fx.from(24.5), fx.from(30.5));
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks; t++) sim.tick();
  };
  const until = (what: string, done: () => boolean, limit = 1200): void => {
    for (let t = 0; t < limit && !done(); t++) run(1);
    expect(done(), what).toBe(true);
  };
  const landed = (): boolean => sim.state.airState[jet] === AIR_LANDED;
  /** The right-click on the hulk with `ids` selected, resolved and queued as the game queues it. */
  const click = (ids: number[], on = hulk, x = 24.5, y = 30.5) => {
    const res = resolvePointer(simIntentWorld(sim, () => false), {
      ids,
      x,
      y,
      append: false,
      armed: null,
      confirm: false,
      hostile: on,
      hostileAt: { x, y },
    });
    for (const intent of res.intents) applyIntent(sim, intent, { width: 48, height: 48 });
    return res;
  };
  const move = (x: number, y: number): void => sim.queueCommand({ kind: 'move', ids: [jet], x: fx.from(x), y: fx.from(y) });
  sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(24.5), y: fx.from(30.5) });
  const flewTo = (x: number, y: number): void => {
    until('it takes off', () => !landed(), 400);
    until('it flies to where it was sent', () => Math.hypot(fx.toNumber(sim.state.posX[jet]) - x, fx.toNumber(sim.state.posY[jet]) - y) < 4);
  };
  /** Stores gone, home and down, the hulk still in its side's eyes. */
  const rearming = (): void => {
    sim.state.storesLeft[jet * 2] = 0;
    until('the jet is down', landed);
    sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(24.5), y: fx.from(30.5) });
    run(1);
  };
  return { sim, jet, hulk, run, until, landed, click, move, rearming, flewTo };
}

describe('GH-3436: an attack click on a jet that is being rearmed', () => {
  // Mutation: the rearming jet left in the halt list (`resolvePointer`).
  it('sends it nothing: the order it holds is flown at take-off', () => {
    const w = world();
    w.rearming();
    w.move(40.5, 8.5);
    w.run(2);
    expect([w.landed(), w.sim.state.moving[w.jet]]).toEqual([true, 0]);
    expect(w.sim.emptyFor(w.jet, w.hulk)).toBe(true);
    const res = w.click([w.jet]);
    expect(res.intents).toEqual([]);
    expect(res.outOfRounds).toBe('all');
    w.until('it takes off', () => !w.landed(), 400);
    const near = (): boolean => Math.hypot(fx.toNumber(w.sim.state.posX[w.jet]) - 40.5, fx.toNumber(w.sim.state.posY[w.jet]) - 8.5) < 4;
    w.until('it flies to where it was sent', near);
  });

  // Mutation: the exception written for every aircraft in the selection, or the halt list dropped whole.
  it('still halts an empty ground team selected with it', () => {
    const w = world();
    const team = w.sim.spawn(w.sim.addUnitType(TEAM), 0, fx.from(16.5), fx.from(30.5));
    w.rearming();
    w.move(40.5, 8.5);
    w.sim.state.storesLeft[team * 2] = 0;
    w.run(2);
    expect(w.sim.emptyFor(team, w.hulk)).toBe(true);
    const res = w.click([w.jet, team]);
    expect(res.intents).toEqual([{ kind: 'halt', ids: [team] }]);
    w.until('the jet takes off', () => !w.landed(), 400);
  });

  // Mutation: the rearming jet left among the ones walked to the target (`resolveFocus`).
  it('is not walked at the enemy when its gun makes it able to aim and another unit can hurt', () => {
    const w = world(GUN_JET);
    const team = w.sim.spawn(w.sim.addUnitType(TEAM), 0, fx.from(16.5), fx.from(30.5));
    w.rearming();
    w.move(40.5, 8.5);
    w.run(2);
    expect([w.sim.canFocus(w.jet, w.hulk), w.sim.focusHurts(w.jet, w.hulk)]).toEqual([true, false]);
    const res = w.click([w.jet, team]);
    expect(res.intents).toEqual([{ kind: 'attack', ids: [team], target: w.hulk }]);
    w.flewTo(40.5, 8.5);
  });

  // Mutation: the rearming jet left among the movers of the ordinary attack-move (a contact nobody can aim at).
  it('is not walked at a contact nobody can aim at, and alone the click is refused', () => {
    const w = world();
    const runner = w.sim.spawn(w.sim.addUnitType(UNARMED), 0, fx.from(16.5), fx.from(30.5));
    const unseen = w.sim.spawn(w.sim.addUnitType({ ...HULK, id: 'rc_far' }), 1, fx.from(45.5), fx.from(45.5));
    w.rearming();
    w.move(40.5, 8.5);
    w.run(2);
    const alone = w.click([w.jet], unseen, 45.5, 45.5);
    expect([alone.intents, orderDenied(alone, 1)]).toEqual([[], true]);
    const res = w.click([w.jet, runner], unseen, 45.5, 45.5);
    expect(res.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [runner], x: 45.5, y: 45.5, append: false }]);
    expect(res.note).toBeUndefined();
    w.flewTo(40.5, 8.5);
  });

  // With an online room's input delay a halt sent as the jet glides in is applied after it has landed, on top of an order
  // given just before. Mutation: `isRearming` answering for the pad alone.
  it('is sent nothing while it glides in to be rearmed either', () => {
    const w = world();
    w.sim.state.storesLeft[w.jet * 2] = 0;
    w.until('the jet is gliding in', () => w.sim.state.airState[w.jet] === AIR_LANDING);
    w.sim.queueCommand({ kind: 'reveal', side: 0, x: fx.from(24.5), y: fx.from(30.5) });
    w.run(1);
    expect([w.sim.state.airState[w.jet], w.sim.emptyFor(w.jet, w.hulk)]).toEqual([AIR_LANDING, true]);
    expect(w.click([w.jet]).intents).toEqual([]);
  });

  // With GH-3451: one click, one selection, both exceptions. Only the team is named. The jet with bombs alone would be
  // halted, the one with a gun walked at the enemy; the D9 would be attack-moved in both. Mutations: either of
  // `rearming` and `unarmedVehicle` taken out of `simIntentWorld`.
  it.each([
    ['bombs alone', JET],
    ['a gun that cannot hurt it', GUN_JET],
  ])('names neither a D9 nor a rearming jet with %s, and the team still fires', (_, type) => {
    const w = world(type);
    const d9 = w.sim.spawn(w.sim.addUnitType(D9), 0, fx.from(16.5), fx.from(36.5));
    const team = w.sim.spawn(w.sim.addUnitType(TEAM), 0, fx.from(16.5), fx.from(30.5));
    w.rearming();
    w.move(40.5, 8.5);
    w.run(2);
    const res = w.click([d9, w.jet, team]);
    expect(res.intents).toEqual([{ kind: 'attack', ids: [team], target: w.hulk }]);
    w.flewTo(40.5, 8.5);
  });
});
