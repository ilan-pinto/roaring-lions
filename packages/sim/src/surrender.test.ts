import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim } from './snapshot';
import { IDENTIFIED_AT, PRISONER_PROCESS_TICKS, SEP_THRU_CLEAR, SURRENDER_QUIET_TICKS, UNPIN_AT } from './tuning';

// GH-18 B1 (GH-2813): surrender and prisoners, the engine (design GH-2794 §2, §3, §9 T1-T11). Every world here calls
// `enableSurrender()` except T9's, which is the proof that a world that does not is untouched.
//
// The layout most tests share: a routed side-1 rifle cell that is BLIND (sight 1), so it knows of no threat and,
// broken by `debugSuppress` (a shock with no source), holds where it stands instead of fleeing (rout.test.ts, "no
// source, no threat: it holds"). `debugSuppress` is not hostile fire, so the quiet clock never restarts unless a
// test fires on him. Side 0 is told where he is (`identifyTo`) every tick, so the captor scan's contact test never
// depends on sight.

const RIFLE = {
  id: 'rifle',
  type: 'small_arms',
  range_tiles: 7,
  accuracy: 0.6,
  penetration: 8,
  damage: 15,
  suppression: 50,
  rof_per_min: 300,
} as const;

/** The broken enemy: soft foot, tough enough to live through a test, armed (T7), and blind. */
const CELL: UnitTypeJson = {
  id: 's_cell',
  role: 'infantry',
  hull: { hp: 6000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 1, signature: 0.6 },
  weapons: [RIFLE],
};
/** A KDF man on foot with no weapon: he can walk up to a broken unit without firing a round. */
const CAPTOR: UnitTypeJson = {
  id: 's_captor',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
/** A KDF man who cannot see past his own tile: no identification, so no captor. */
const BLIND: UnitTypeJson = { ...CAPTOR, id: 's_blind', sensors: { optics: 1.0, sight_tiles: 1, signature: 0.6 } };
/** A KDF rifle team: the automatic scan (T6) and the fire that keeps a man from giving up (T2). */
const GUNNER: UnitTypeJson = { ...CAPTOR, id: 's_gunner', weapons: [{ ...RIFLE, range_tiles: 8 }] };
/** The same cell with a smoke launcher: the order his side may still try to give him (T6). */
const SMOKER: UnitTypeJson = { ...CELL, id: 's_smoker', abilities: ['smoke'] };
/** A foot kamikaze team (the shipped `charge_squad`'s shape: role infantry, a vest): it steers itself onto a target. */
const VEST: UnitTypeJson = {
  ...CELL,
  id: 's_vest',
  abilities: ['kamikaze'],
  weapons: [{ id: 'vest', type: 'small_arms', range_tiles: 1, accuracy: 0.9, penetration: 20, damage: 2000, suppression: 50, rof_per_min: 60 }],
};
/** A tunnel digger on foot (the shipped `digger_crew`'s ability). */
const DIGGER: UnitTypeJson = { ...CELL, id: 's_digger', abilities: ['dig_tunnel'], weapons: [] };
/** A slow gun (one round in 6 s, longer than the quiet window): the order that must not outlive a surrender. */
const SLOW: UnitTypeJson = { ...CAPTOR, id: 's_slow', weapons: [{ ...RIFLE, id: 'slow', range_tiles: 8, rof_per_min: 10 }] };
/** A soft wheeled vehicle (role not on foot, so `wheeled`): it routs, and it never surrenders. */
const TECHNICAL: UnitTypeJson = { ...CELL, id: 's_technical', role: 'technical' };
/** A KDF tank with no weapon: within reach, and still no captor. */
const TANK: UnitTypeJson = {
  id: 's_tank',
  role: 'mbt',
  hull: { hp: 4000, armor: { front: 400, side: 200, rear: 80 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.9 },
  weapons: [],
};
/** A loitering munition: it picks its own target off its side's contacts (stepKamikaze). */
const KAMIKAZE: UnitTypeJson = {
  id: 's_kamikaze',
  hull: { hp: 100, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { domain: 'air', speed_tiles_s: 2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.5 },
  abilities: ['kamikaze'],
  weapons: [{ id: 'warhead', type: 'small_arms', range_tiles: 1, accuracy: 0.9, penetration: 50, damage: 300, suppression: 50, rof_per_min: 60 }],
};

const S = TICKS_PER_SECOND;
const Y = fx.from(8.5);

interface World {
  sim: Sim;
  types: Record<string, number>;
  enemy: number;
}

/** The shared world: the cell at x 16.5, nothing else yet. Every type registered up front, so a restore target built
 *  by the same function has the same table. */
function world(surrender: boolean, enemyType = CELL): World {
  const sim = new Sim({ seed: 0x18, width: 40, height: 16, capacity: 16 });
  const types: Record<string, number> = {};
  for (const t of [CELL, SMOKER, VEST, DIGGER, SLOW, CAPTOR, BLIND, GUNNER, TECHNICAL, TANK, KAMIKAZE]) types[t.id] = sim.addUnitType(t);
  if (surrender) sim.enableSurrender();
  const enemy = sim.spawn(types[enemyType.id], 1, fx.from(16.5), Y);
  return { sim, types, enemy };
}

/** Tick once, telling side 0 where `ids` are first; returns the events. */
function step(sim: Sim, ids: readonly number[]): SimEvent[] {
  for (const id of ids) if (sim.state.alive[id] === 1) sim.identifyTo(0, id);
  return sim.tick();
}

/** Pin `id` with a sourceless shock until it routs, telling side 0 where he is unless `tell` is false. Returns the
 *  tick of the rout. */
function rout(sim: Sim, id: number, tell = true): number {
  for (let t = 0; t < 60 * S; t++) {
    sim.debugSuppress(id, fx.from(2));
    for (const e of step(sim, tell ? [id] : [])) if (e.kind === 'routed' && e.entity === id) return sim.tickCount;
  }
  throw new Error('never routed');
}

const tiles = (sim: Sim, a: number, b: number): number =>
  Math.hypot(fx.toNumber(sim.state.posX[a]) - fx.toNumber(sim.state.posX[b]), fx.toNumber(sim.state.posY[a]) - fx.toNumber(sim.state.posY[b]));

/** Run up to `ticks`, re-ordering `walker` onto the enemy every 10 ticks. Returns every event. */
function walkOnto(w: World, walker: number, ticks: number, watch: readonly number[] = [w.enemy]): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    if (t % 10 === 0 && w.sim.state.alive[walker] === 1) {
      w.sim.queueCommand({ kind: 'move', ids: [walker], x: w.sim.state.posX[w.enemy], y: w.sim.state.posY[w.enemy] });
    }
    out.push(...step(w.sim, watch));
  }
  return out;
}

const surrenders = (ev: readonly SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { kind: 'surrendered' }> => e.kind === 'surrendered');

/** T1's world, carried to the surrender: the captor walked up from 3 tiles to 1.5 tiles short of him (a captor walked
 *  ONTO him stands at distance 0, which any reach takes, so it would not show which rule fired). Returns the world,
 *  the tick and the state at it. */
function surrendered(enemyType = CELL, before?: (w: World) => void): World & { captor: number; at: number; pinnedAfter: number; dist: number } {
  const w = world(true, enemyType);
  before?.(w);
  rout(w.sim, w.enemy);
  const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y);
  for (let t = 0; t < 20 * S; t++) {
    if (t === 0) w.sim.queueCommand({ kind: 'move', ids: [captor], x: fx.from(15.0), y: Y });
    const ev = step(w.sim, [w.enemy]);
    const s = surrenders(ev)[0];
    if (s !== undefined) {
      expect(s.entity).toBe(w.enemy);
      expect(s.by).toBe(captor);
      return { ...w, captor, at: s.tick, pinnedAfter: w.sim.state.pinned[w.enemy], dist: tiles(w.sim, w.enemy, captor) };
    }
  }
  throw new Error('never surrendered');
}

describe('surrender (GH-18 B1)', () => {
  it('T1: approached while broken and not fired on, he surrenders within 2 tiles, before he would rally', () => {
    const w = surrendered();
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.state.prisoner[w.enemy]).toBe(1);
    expect(w.sim.state.routed[w.enemy]).toBe(0);
    expect(w.sim.state.moving[w.enemy]).toBe(0);
    expect(w.sim.outOfFight(w.enemy)).toBe(true);
    expect(w.sim.isDown(w.enemy)).toBe(false);
    // The close rule, not the rally pre-empt: still pinned (suppression above UNPIN_AT) when he gave up.
    expect(w.pinnedAfter).toBe(1);
    expect(w.sim.state.suppression[w.enemy]).toBeGreaterThan(UNPIN_AT);
    expect(w.dist).toBeLessThanOrEqual(2);
  });

  it('T2: fired on, he does not surrender however close the captor stands', () => {
    const w = world(true);
    rout(w.sim, w.enemy);
    const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y);
    const gunner = w.sim.spawn(w.types[GUNNER.id], 0, fx.from(16.5), fx.from(2.5));
    const ev = walkOnto(w, captor, 15 * S);
    // The scenario holds only if the gunner really was firing on him, and the captor really did get there.
    expect(ev.some((e) => e.kind === 'fire' && e.shooter === gunner && e.target === w.enemy)).toBe(true);
    expect(Math.min(tiles(w.sim, w.enemy, captor), 99)).toBeLessThanOrEqual(2);
    expect(surrenders(ev)).toEqual([]);
    expect(w.sim.isPrisoner(w.enemy)).toBe(false);
  });

  it('T3: on the tick he would rally, a quiet captor 3 tiles off takes him instead', () => {
    const w = world(true);
    rout(w.sim, w.enemy);
    const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y); // 3 tiles: outside 2, inside 4
    const ev: SimEvent[] = [];
    for (let t = 0; t < 20 * S && !w.sim.isPrisoner(w.enemy); t++) ev.push(...step(w.sim, [w.enemy]));
    expect(ev.some((e) => e.kind === 'rallied')).toBe(false);
    const s = surrenders(ev);
    expect(s).toHaveLength(1);
    expect(s[0].by).toBe(captor);
    // The pre-empt fired on the rally tick: the same tick he unpinned.
    expect(ev.some((e) => e.kind === 'unpinned' && e.entity === w.enemy && e.tick === s[0].tick)).toBe(true);
    expect(tiles(w.sim, w.enemy, captor)).toBeCloseTo(3, 5);
  });

  it('T4: a wheeled unit, an exempt unit and a side-0 unit never surrender', () => {
    // A technical: soft, so it routs; wheeled, so it never surrenders.
    const t = world(true, TECHNICAL);
    rout(t.sim, t.enemy);
    const c1 = t.sim.spawn(t.types[CAPTOR.id], 0, fx.from(15.5), Y);
    const evT = walkOnto(t, c1, 15 * S);
    expect(evT.some((e) => e.kind === 'routed' || e.kind === 'rallied') || t.sim.state.routed[t.enemy] === 1).toBe(true);
    expect(surrenders(evT)).toEqual([]);
    // An exempt cell.
    const x = world(true);
    x.sim.exemptFromSurrender(x.enemy);
    rout(x.sim, x.enemy);
    const c2 = x.sim.spawn(x.types[CAPTOR.id], 0, fx.from(15.5), Y);
    expect(surrenders(walkOnto(x, c2, 15 * S))).toEqual([]);
    // KDF never surrenders: a routed side-0 cell with a side-0 man on foot beside it who holds him identified, the
    // setup in which only `canSurrender`'s side clause stands between him and a surrender.
    const k = world(true);
    const own = k.sim.spawn(k.types[CELL.id], 0, fx.from(20.5), Y);
    rout(k.sim, own);
    k.sim.spawn(k.types[CAPTOR.id], 0, fx.from(21.5), Y);
    const evK: SimEvent[] = [];
    for (let i = 0; i < 15 * S; i++) {
      k.sim.identifyTo(0, own);
      evK.push(...k.sim.tick());
    }
    expect(surrenders(evK)).toEqual([]);
  });

  it('T5: a tank within reach takes no prisoner', () => {
    const w = world(true);
    rout(w.sim, w.enemy);
    w.sim.spawn(w.types[TANK.id], 0, fx.from(15.0), Y); // 1.5 tiles
    const ev: SimEvent[] = [];
    for (let t = 0; t < 15 * S; t++) ev.push(...step(w.sim, [w.enemy]));
    expect(surrenders(ev)).toEqual([]);
    expect(ev.some((e) => e.kind === 'rallied' && e.entity === w.enemy)).toBe(true);
  });

  it('T6: hors de combat -- no automatic scan picks a prisoner, his side cannot order him, an ordered attack still can', () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor); // no guard: he stays a prisoner on the board for the whole test
    const gunner = w.sim.spawn(w.types[GUNNER.id], 0, fx.from(16.5), fx.from(4.5)); // 4 tiles, in range and in sight
    const drone = w.sim.spawn(w.types[KAMIKAZE.id], 0, fx.from(16.5), fx.from(12.5));
    const x = w.sim.state.posX[w.enemy];
    w.sim.queueCommand({ kind: 'move', ids: [w.enemy], x: fx.from(30.5), y: Y }); // his own side's order
    const ev: SimEvent[] = [];
    for (let t = 0; t < 5 * S; t++) ev.push(...step(w.sim, [w.enemy]));
    expect(ev.some((e) => e.kind === 'fire' && e.target === w.enemy)).toBe(false);
    expect(w.sim.state.curTarget[drone]).toBe(-1);
    expect(w.sim.state.posX[w.enemy]).toBe(x);
    expect(w.sim.state.moving[w.enemy]).toBe(0);
    // The act stays possible: an explicit order may name him (§5 prices it; the sim does not forbid it).
    expect(w.sim.canFocus(gunner, w.enemy)).toBe(true);
    w.sim.queueCommand({ kind: 'attack', ids: [gunner], target: w.enemy });
    const ev2: SimEvent[] = [];
    for (let t = 0; t < 5 * S; t++) ev2.push(...step(w.sim, [w.enemy]));
    expect(ev2.some((e) => e.kind === 'fire' && e.shooter === gunner && e.target === w.enemy)).toBe(true);
    expect(w.sim.state.prisoner[w.enemy]).toBe(1);
  });

  it('T6: his side cannot hand him an order no other gate refuses (smoke), and he spots nothing for it', () => {
    const w = surrendered(SMOKER);
    const ev: SimEvent[] = [];
    w.sim.queueCommand({ kind: 'smoke', ids: [w.enemy], x: fx.from(18.5), y: Y });
    // A KDF man half a tile off, inside the prisoner's sight 1; nobody else on side 1 can see him.
    const near = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(17.0), Y);
    for (let t = 0; t < 3 * S; t++) ev.push(...step(w.sim, [w.enemy]));
    expect(ev.some((e) => e.kind === 'smokeLaid')).toBe(false);
    expect(w.sim.contactConfidence(1, near)).toBe(0);
  });

  it('T7: a prisoner from a foot kamikaze team never dives, though his side knows where a KDF man stands', () => {
    const w = surrendered(VEST);
    w.sim.removeFromPlay(w.captor); // no guard: he stays a prisoner on the board for the whole test
    const man = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(16.5), fx.from(5.5)); // 3 tiles off
    const x = w.sim.state.posX[w.enemy];
    const y = w.sim.state.posY[w.enemy];
    const ev: SimEvent[] = [];
    for (let t = 0; t < 15 * S; t++) {
      w.sim.identifyTo(1, man);
      ev.push(...step(w.sim, [w.enemy]));
    }
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.state.pinned[w.enemy]).toBe(0); // unpinned long since: nothing but the prisoner rule holds him
    expect(w.sim.state.alive[man]).toBe(1);
    expect(ev.some((e) => e.kind === 'destroyed' && e.by === w.enemy)).toBe(false);
    expect(w.sim.state.posX[w.enemy]).toBe(x);
    expect(w.sim.state.posY[w.enemy]).toBe(y);
    expect(w.sim.state.curTarget[w.enemy]).toBe(-1);
  });

  it('a digger who surrenders digs no further', () => {
    let route = -1;
    const w = surrendered(DIGGER, (v) => {
      route = v.sim.addTunnel({ id: 's_route', points: [[16, 10], [36, 10]], dig_tiles_per_s: 0.1 });
      v.sim.assignDigger(route, v.enemy);
    });
    const at = w.sim.tnProgress[route];
    expect(at).toBeGreaterThan(0); // he was digging while he broke
    for (let t = 0; t < 3 * S; t++) step(w.sim, [w.enemy]);
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.tnProgress[route]).toBe(at);
  });

  // Save epoch 11 (GH-3008), GH-18 x GH-2990: the hand-back below was copied from `stepFocus`'s ended-order branch before the
  // passing rule changed it. A hull clearing the hull it stands in must finish (`stepMovement` drops the clearing of a hull
  // that is not moving, and it then rests inside the other one), so its order ends and its stop is left to the clearing.
  it('a hull clearing a parked hull loses its order when its target gives up, and is not stopped inside the other hull', () => {
    const giveUp = (clearing: boolean): { prisoner: boolean; focus: number; moving: number; pass: number } => {
      const w = world(true);
      rout(w.sim, w.enemy);
      const tank = w.sim.spawn(w.types[TANK.id], 0, fx.from(16.5), fx.from(4.5));
      w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(15.5), Y);
      w.sim.identifyTo(0, w.enemy);
      w.sim.state.focusTarget[tank] = w.enemy;
      w.sim.state.moving[tank] = 1;
      if (clearing) w.sim.state.sepThru[tank] = SEP_THRU_CLEAR + 1;
      (w.sim as unknown as { trySurrender(i: number): void }).trySurrender(w.enemy);
      return { prisoner: w.sim.isPrisoner(w.enemy), focus: w.sim.state.focusTarget[tank], moving: w.sim.state.moving[tank], pass: w.sim.state.sepThru[tank] };
    };
    expect(giveUp(false)).toEqual({ prisoner: true, focus: -1, moving: 0, pass: 0 }); // as before: the order ends and the hull stops
    expect(giveUp(true)).toEqual({ prisoner: true, focus: -1, moving: 1, pass: SEP_THRU_CLEAR + 1 });
  });

  // GH-3451: with that order over, the enemy's tile is not a place this unit is going to. Left as its goal, the next unit
  // sent there took it for the head of a queue and stopped behind it (`short-stop.test.ts`).
  it('a unit with a body whose order ends because its target gave up holds no place but its own', () => {
    const w = world(true);
    rout(w.sim, w.enemy);
    const bodied = w.sim.addUnitType({ ...TANK, id: 's_tank_body', mobility: { speed_tiles_s: 1.1, footprint: { half_length_tiles: 1, half_width_tiles: 0.5 } } });
    const tank = w.sim.spawn(bodied, 0, fx.from(16.5), fx.from(4.5));
    w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(15.5), Y);
    w.sim.identifyTo(0, w.enemy);
    const g = w.sim as unknown as { goalX: Int32Array; goalY: Int32Array; trySurrender(i: number): void };
    w.sim.state.focusTarget[tank] = w.enemy;
    g.goalX[tank] = w.sim.state.posX[w.enemy];
    g.goalY[tank] = w.sim.state.posY[w.enemy];
    g.trySurrender(w.enemy);
    expect(w.sim.state.focusTarget[tank]).toBe(-1);
    expect([g.goalX[tank], g.goalY[tank]]).toEqual([w.sim.state.posX[tank], w.sim.state.posY[tank]]);
  });

  it('an attack order given before he gave up ends at the surrender; one given after it may still name him', () => {
    const w = world(true);
    rout(w.sim, w.enemy);
    const gun = w.sim.spawn(w.types[SLOW.id], 0, fx.from(16.5), fx.from(2.5));
    w.sim.queueCommand({ kind: 'attack', ids: [gun], target: w.enemy });
    const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y);
    w.sim.queueCommand({ kind: 'move', ids: [captor], x: fx.from(15.0), y: Y });
    let at = -1;
    const after: SimEvent[] = [];
    let firedBefore = false;
    for (let t = 0; t < 30 * S; t++) {
      for (const e of step(w.sim, [w.enemy])) {
        if (e.kind === 'surrendered' && e.entity === w.enemy) at = e.tick;
        if (e.kind === 'fire' && e.shooter === gun && e.target === w.enemy) {
          if (at < 0) firedBefore = true;
          else after.push(e);
        }
      }
      if (at >= 0 && w.sim.tickCount >= at + 150) break; // well past a 6 s reload, and before the guard sends him back
    }
    expect(firedBefore).toBe(true); // the order was live and firing
    expect(at).toBeGreaterThan(0); // a 6 s reload leaves the 2 s quiet window open
    expect(after).toEqual([]);
    expect(w.sim.state.focusTarget[gun]).toBe(-1);
    expect(w.sim.isPrisoner(w.enemy) && w.sim.state.alive[w.enemy] === 1).toBe(true);
    // A fresh order is a choice, and the sim does not forbid it.
    expect(w.sim.canFocus(gun, w.enemy)).toBe(true);
  });

  it('T7: a prisoner whose suppression has decayed (so he unpins) still never fires', () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor); // no guard: he stays a prisoner on the board for the whole test
    const target = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(16.5), fx.from(4.5)); // in his rifle's reach
    const ev: SimEvent[] = [];
    for (let t = 0; t < 30 * S; t++) {
      w.sim.identifyTo(1, target); // his side knows exactly where the KDF man stands
      ev.push(...step(w.sim, [w.enemy]));
    }
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.state.alive[w.enemy]).toBe(1);
    expect(w.sim.state.pinned[w.enemy]).toBe(0);
    expect(w.sim.state.suppression[w.enemy]).toBeLessThan(UNPIN_AT);
    expect(ev.some((e) => e.kind === 'fire' && e.shooter === w.enemy)).toBe(false);
    // And nothing pins him again: a shock that would pin anyone else leaves him as he is.
    const before = w.sim.state.suppression[w.enemy];
    w.sim.debugSuppress(w.enemy, fx.from(2));
    expect(w.sim.state.suppression[w.enemy]).toBe(before);
    step(w.sim, [w.enemy]);
    expect(w.sim.state.pinned[w.enemy]).toBe(0);
  });

  it('a prisoner taken at the moment he routs, under the heaviest suppression there is, never routs again', () => {
    const w = world(true);
    const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(15.0), Y); // already within 2 tiles when he breaks
    rout(w.sim, w.enemy);
    const ev: SimEvent[] = [];
    for (let t = 0; t < 2 * PRISONER_PROCESS_TICKS && w.sim.state.alive[w.enemy] === 1; t++) ev.push(...step(w.sim, [w.enemy]));
    expect(surrenders(ev).map((e) => e.by)).toEqual([captor]);
    expect(ev.some((e) => e.kind === 'routed')).toBe(false);
  });

  it('T8: guarded for 200 ticks in all, across two guards and a gap, he is sent to the rear', () => {
    const w = surrendered();
    // The captor stands over him for 120 ticks, then is taken off the board.
    for (let t = 0; t < 120; t++) step(w.sim, [w.enemy]);
    w.sim.removeFromPlay(w.captor);
    // Nobody for 100 ticks: the count holds.
    for (let t = 0; t < 100; t++) step(w.sim, [w.enemy]);
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    // A second man stands beside him. 120 + 100 > PRISONER_PROCESS_TICKS: only the count kept from the first visit
    // gets him to the rear inside this second one.
    const guard = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(17.5), Y);
    const ev: SimEvent[] = [];
    for (let t = 0; t < 100; t++) ev.push(...step(w.sim, [w.enemy]));
    const taken = ev.filter((e) => e.kind === 'prisonerTaken');
    expect(taken).toEqual([{ kind: 'prisonerTaken', tick: expect.any(Number), entity: w.enemy, by: guard }]);
    expect(PRISONER_PROCESS_TICKS).toBeLessThan(220);
    expect(w.sim.state.alive[w.enemy]).toBe(0);
    expect(w.sim.state.rearSent[w.enemy]).toBe(1);
    expect(w.sim.wasSentToRear(w.enemy)).toBe(true);
    expect(w.sim.state.prisoner[w.enemy]).toBe(0);
    // Neither dead nor removed.
    expect(ev.some((e) => (e.kind === 'destroyed' || e.kind === 'removed') && e.entity === w.enemy)).toBe(false);
  });

  it('T9: a world that never calls enableSurrender() is untouched -- no surrender, and its hash ignores the columns', () => {
    const run = (exempt: boolean): { hash: number; ev: SimEvent[] } => {
      const w = world(false);
      // A column write that must not reach the hash while surrender is off.
      if (exempt) w.sim.exemptFromSurrender(w.enemy);
      rout(w.sim, w.enemy);
      const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y);
      const ev = walkOnto(w, captor, 20 * S);
      return { hash: w.sim.hash(), ev };
    };
    const a = run(false);
    const b = run(true);
    expect(surrenders(a.ev)).toEqual([]);
    expect(a.ev.some((e) => e.kind === 'rallied')).toBe(true);
    expect(b.hash).toBe(a.hash);
  });

  it('T10: deterministic, and a snapshot taken with a prisoner on the board restores him', () => {
    const a = surrendered();
    const b = surrendered();
    expect(b.at).toBe(a.at);
    expect(b.sim.hash()).toBe(a.sim.hash());
    const bytes = encodeSim(a.sim);
    const c = world(false); // surrender OFF: the latch must come back with the snapshot
    c.sim.spawn(c.types[CAPTOR.id], 0, fx.from(13.5), Y); // the same table and the same count as `a`
    restoreSim(c.sim, bytes);
    expect(c.sim.surrenderEnabled).toBe(true);
    expect(c.sim.isPrisoner(a.enemy)).toBe(true);
    expect(c.sim.hash()).toBe(a.sim.hash());
    for (let t = 0; t < PRISONER_PROCESS_TICKS + 20; t++) {
      step(a.sim, [a.enemy]);
      step(c.sim, [a.enemy]);
    }
    expect(a.sim.wasSentToRear(a.enemy)).toBe(true);
    expect(c.sim.hash()).toBe(a.sim.hash());
  });

  it('T11: a unit nobody has shot at reads quiet from the tick surrender is enabled; hostile fire restarts the clock', () => {
    const clockOf = (sim: Sim): Int32Array => (sim as unknown as { lastHostileTick: Int32Array }).lastHostileTick;
    // On the board BEFORE surrender is enabled, three ticks in: quiet at once (the fill), not 37 ticks later.
    const sim = new Sim({ seed: 0x18, width: 40, height: 16, capacity: 16 });
    const cell = sim.spawn(sim.addUnitType(CELL), 1, fx.from(16.5), Y);
    const kdf = sim.spawn(sim.addUnitType(CAPTOR), 0, fx.from(4.5), Y);
    for (let t = 0; t < 3; t++) sim.tick();
    sim.enableSurrender();
    expect(sim.tickCount - clockOf(sim)[cell]).toBeGreaterThanOrEqual(SURRENDER_QUIET_TICKS);
    // Spawned after it: quiet too (the fill covered every slot, and ids are never reused).
    sim.tick();
    const late = sim.spawn(sim.addUnitType(TECHNICAL), 1, fx.from(30.5), Y);
    expect(sim.tickCount - clockOf(sim)[late]).toBeGreaterThanOrEqual(SURRENDER_QUIET_TICKS);
    // A near miss from the other side (suppression, no damage) restarts it.
    sim.debugSplash(fx.from(16.5), Y, fx.from(1), 0, fx.from(1), kdf, -1);
    expect(clockOf(sim)[cell]).toBe(sim.tickCount);
    // A shock with no source does not.
    sim.tick();
    sim.debugSuppress(cell, fx.from(1));
    expect(clockOf(sim)[cell]).toBe(sim.tickCount - 1);
  });

  it('T11: a hit that carries no suppression (a loitering munition on a soft target) restarts the clock too', () => {
    const w = world(true);
    const clock = (w.sim as unknown as { lastHostileTick: Int32Array }).lastHostileTick;
    const drone = w.sim.spawn(w.types[KAMIKAZE.id], 0, fx.from(16.5), fx.from(12.5));
    let struck = -1;
    for (let t = 0; t < 20 * S && struck < 0; t++) {
      for (const e of step(w.sim, [w.enemy])) if (e.kind === 'destroyed' && e.entity === drone) struck = e.tick;
    }
    expect(struck).toBeGreaterThan(0);
    expect(w.sim.state.hp[w.enemy]).toBeLessThan(fx.from(6000));
    expect(w.sim.state.suppression[w.enemy]).toBe(0);
    expect(clock[w.enemy]).toBe(struck);
  });

  it('a guard must hold him IDENTIFIED too: a blind man standing over a prisoner nobody sees never sends him back', () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor);
    const blind = w.sim.spawn(w.types[BLIND.id], 0, fx.from(15.0), Y); // 1.5 tiles off, sight 1
    const ev: SimEvent[] = [];
    for (let t = 0; t < 20 * S; t++) ev.push(...w.sim.tick()); // nobody tells side 0 where he is: contact decays
    expect(w.sim.contactConfidence(0, w.enemy)).toBeLessThan(IDENTIFIED_AT);
    expect(tiles(w.sim, w.enemy, blind)).toBeLessThanOrEqual(2);
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.wasSentToRear(w.enemy)).toBe(false);
    expect(ev.some((e) => e.kind === 'prisonerTaken')).toBe(false);
  });

  it('the captor scan needs side 0 to hold him IDENTIFIED: a blind man beside him takes nobody', () => {
    const w = world(true);
    rout(w.sim, w.enemy, false);
    const blind = w.sim.spawn(w.types[BLIND.id], 0, fx.from(15.0), Y); // 1.5 tiles off, sight 1
    const ev: SimEvent[] = [];
    for (let t = 0; t < 15 * S; t++) ev.push(...w.sim.tick()); // nobody tells side 0 where he is
    expect(w.sim.contactConfidence(0, w.enemy)).toBeLessThan(IDENTIFIED_AT);
    expect(tiles(w.sim, w.enemy, blind)).toBeLessThanOrEqual(2);
    expect(surrenders(ev)).toEqual([]);
  });
});

describe('surrender B2: the ground-truth readers a prisoner fooled (GH-18 B2, the leftovers B1 named)', () => {
  it('a KDF ambush does not spring on a prisoner lying inside its radius', () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor); // no guard: he stays on the board
    const ambusher = w.sim.spawn(w.types[GUNNER.id], 0, fx.from(16.5), fx.from(6.5)); // 2 tiles off, in sight
    w.sim.setAmbush(ambusher, fx.from(3));
    const ev: SimEvent[] = [];
    for (let t = 0; t < 3 * S; t++) ev.push(...step(w.sim, [w.enemy]));
    expect(w.sim.isPrisoner(w.enemy)).toBe(true);
    expect(w.sim.ambushRadiusSqOf(ambusher)).toBeGreaterThan(0); // still lying in wait
    expect(ev.some((e) => e.kind === 'ambushSprung')).toBe(false);
  });

  it('a routed KDF man whose side knows of nobody but a prisoner holds; he does not run from him', () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor);
    // 3 tiles off: outside the guard reach (2), so he never sends the prisoner back, and his side knows where he is (step).
    const own = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(16.5), fx.from(5.5));
    const x = w.sim.state.posX[own];
    const y = w.sim.state.posY[own];
    let routed = false;
    for (let t = 0; t < 60 * S && !routed; t++) {
      w.sim.debugSuppress(own, fx.from(2)); // a shock with no source: nothing to run from but a known enemy
      for (const e of step(w.sim, [w.enemy])) if (e.kind === 'routed' && e.entity === own) routed = true;
    }
    expect(routed).toBe(true);
    expect(w.sim.isPrisoner(w.enemy) && w.sim.state.alive[w.enemy] === 1).toBe(true);
    for (let t = 0; t < S; t++) step(w.sim, [w.enemy]);
    expect(w.sim.state.moving[own]).toBe(0);
    expect([w.sim.state.posX[own], w.sim.state.posY[own]]).toEqual([x, y]);
  });

  it("a KDF sweeper's hunt does not walk onto a prisoner it cannot shoot", () => {
    const w = surrendered();
    w.sim.removeFromPlay(w.captor);
    // 12 tiles off: out of its 8-tile reach, so only the hunt could move it. Swept to where it stands: it has arrived.
    const sweeper = w.sim.spawn(w.types[GUNNER.id], 0, fx.from(28.5), Y);
    w.sim.queueCommand({ kind: 'attackMove', ids: [sweeper], x: fx.from(28.5), y: Y, sweep: true });
    const x = w.sim.state.posX[sweeper];
    for (let t = 0; t < 5 * S; t++) step(w.sim, [w.enemy]);
    expect(w.sim.isPrisoner(w.enemy) && w.sim.state.alive[w.enemy] === 1).toBe(true);
    expect(w.sim.state.posX[sweeper]).toBe(x);
  });
});

// A campaign save carries these seven rows, and the tools census (`tools/src/net/snapshot-witness.ts`) exempts them by the
// name of this test, because no witness world there turns surrender on. So this one is cut MID-surrender, with every row off
// the value a freshly built world holds, and each row has its own failure: put back the fresh value, as a restore that
// dropped the row would leave it, and the hash must differ.
describe('T12: a save taken mid-surrender carries every surrender row (GH-18)', () => {
  // Written out, not read from the schema.
  const ROWS = ['prisoner', 'rearSent', 'prisonerBy', 'prisonerGuard', 'lastHostileTick', 'surrenderExempt', 'surrenderLive'] as const;

  /** What a save is restored onto: the same table and the same units, never ticked, with surrender OFF. */
  function fresh(): { sim: Sim; first: number; second: number; spared: number } {
    const w = world(false);
    const captor = w.sim.spawn(w.types[CAPTOR.id], 0, fx.from(13.5), Y);
    const second = w.sim.spawn(w.types[CELL.id], 1, fx.from(16.5), fx.from(9.5));
    const spared = w.sim.spawn(w.types[CELL.id], 1, fx.from(30.5), Y);
    expect(captor).toBe(1);
    return { sim: w.sim, first: w.enemy, second, spared };
  }

  /** The first man sent to the rear, the second a prisoner part-way through being processed, a third exempt. */
  function midSurrender(): ReturnType<typeof fresh> {
    const w = fresh();
    w.sim.enableSurrender();
    w.sim.exemptFromSurrender(w.spared);
    rout(w.sim, w.first);
    w.sim.queueCommand({ kind: 'move', ids: [1], x: fx.from(15.0), y: Y });
    for (let t = 0; t < 40 * S && !w.sim.wasSentToRear(w.first); t++) step(w.sim, [w.first]);
    expect(w.sim.wasSentToRear(w.first)).toBe(true);
    rout(w.sim, w.second);
    for (let t = 0; t < 20 * S && !w.sim.isPrisoner(w.second); t++) step(w.sim, [w.second]);
    expect(w.sim.isPrisoner(w.second)).toBe(true);
    for (let t = 0; t < 40; t++) step(w.sim, [w.second]);
    return w;
  }
  const valueOf = (sim: Sim, row: string): unknown => {
    const v = internals(sim)[row];
    return ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v;
  };

  it('restores to the same hash, and plays on to the same hash through the send-to-rear', () => {
    const a = midSurrender();
    const b = fresh();
    for (const row of ROWS) expect(valueOf(b.sim, row), `${row} is off its fresh value at the cut`).not.toEqual(valueOf(a.sim, row));
    restoreSim(b.sim, encodeSim(a.sim));
    expect(b.sim.hash()).toBe(a.sim.hash());
    for (const row of ROWS) expect(valueOf(b.sim, row), row).toEqual(valueOf(a.sim, row));
    for (let t = 0; t < PRISONER_PROCESS_TICKS + 20; t++) {
      step(a.sim, [a.second]);
      step(b.sim, [b.second]);
      expect(b.sim.hash(), `tick ${a.sim.tickCount}`).toBe(a.sim.hash());
    }
    expect(a.sim.wasSentToRear(a.second)).toBe(true);
  });

  it.each(ROWS)('a restore that dropped %s would not hash the same', (row) => {
    const a = midSurrender();
    const b = fresh();
    const kept = valueOf(b.sim, row);
    restoreSim(b.sim, encodeSim(a.sim));
    const self = internals(b.sim);
    if (Array.isArray(kept)) (self[row] as Int32Array).set(kept as number[]);
    else self[row] = kept;
    expect(b.sim.hash()).not.toBe(a.sim.hash());
  });
});
