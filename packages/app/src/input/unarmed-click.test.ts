/**
 * GH-3451, the lead's ruling of 31 Dec 2026: a right-click on an enemy gives a vehicle with no weapon at all (the D9, the armoured
 * ambulance, the medevac helicopter) no order, so it keeps the one it had. The recon drone and dog still go: looking is their job. Before, it was attack-moved onto the enemy's own spot and, with no gun, never
 * stopped short of it. Real `Sim`, shipped units; the fake world at the end stands the rungs a real map would need scenery for.
 */
import { describe, expect, it } from 'vitest';
import { Sim, fx } from '@lions/sim';
import { units } from '@lions/data';
import { cursorFor } from './cursor';
import { orderDenied, resolvePointer, type IntentWorld, type PlayerIntent } from './intents';
import { simIntentWorld } from './pointer';

const HINTS = { hostile: true, blocked: false };

function setup() {
  const sim = new Sim({ seed: 3, width: 48, height: 48, capacity: 64 });
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  const spawn = (id: string, side: number, x: number, y: number): number => sim.spawn(typeOf.get(id) as number, side, fx.from(x), fx.from(y));
  const d9 = spawn('dozer_d9', 0, 5.5, 5.5);
  const ambulance = spawn('veh_ambulance', 0, 5.5, 8.5);
  const tank = spawn('mbt_lavi', 0, 5.5, 11.5);
  const squad = spawn('inf_squad', 0, 5.5, 14.5);
  const enemy = (id: string, identified = true): number => {
    const e = spawn(id, 1, 20.5, 11.5);
    if (identified) sim.identifyTo(0, e);
    return e;
  };
  return { sim, typeOf, spawn, d9, ambulance, tank, squad, enemy, world: simIntentWorld(sim, () => false) };
}

const click = (world: IntentWorld, ids: number[], hostile: number, append = false) =>
  resolvePointer(world, { ids, x: 20.5, y: 11.5, append, armed: null, confirm: false, hostile, hostileAt: { x: 20.5, y: 11.5 } });

/** Every unit any order of the click moves or aims. */
const ordered = (intents: PlayerIntent[]): number[] => intents.flatMap((i) => ('ids' in i ? i.ids : [])).sort((a, b) => a - b);

describe('a right-click on an enemy leaves a vehicle with no weapon where it is (GH-3451)', () => {
  it('in a mixed group the armed units fire and the D9 and the ambulance get nothing', () => {
    const s = setup();
    const militia = s.enemy('militia_cell');
    const res = click(s.world, [s.d9, s.ambulance, s.tank, s.squad], militia);
    expect(res.intents).toEqual([{ kind: 'attack', ids: [s.tank, s.squad], target: militia }]);
  });

  it('a unit with a gun that cannot hurt this target still goes up; only the gunless stay', () => {
    const s = setup();
    const armour = s.enemy('mbt_lavi');
    expect(s.sim.focusHurts(s.squad, armour), 'the rifles cannot hurt a tank').toBe(false);
    const res = click(s.world, [s.d9, s.tank, s.squad], armour);
    expect(res.intents).toEqual([
      { kind: 'attack', ids: [s.tank], target: armour },
      { kind: 'order', verb: 'attackMove', ids: [s.squad], x: 20.5, y: 11.5, append: false },
    ]);
  });

  it('a Shift-click queues the armed units only', () => {
    const s = setup();
    const militia = s.enemy('militia_cell');
    const res = click(s.world, [s.d9, s.ambulance, s.tank, s.squad], militia, true);
    expect(res.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [s.tank, s.squad], x: 20.5, y: 11.5, append: true }]);
  });

  it('a contact nobody can aim at yet is the same', () => {
    const s = setup();
    const unknown = s.enemy('militia_cell', false);
    const res = click(s.world, [s.d9, s.ambulance, s.tank], unknown);
    expect(res.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [s.tank], x: 20.5, y: 11.5, append: false }]);
  });

  const WORDS = 'No weapon: an unarmed vehicle stays where it is. A move order still drives it.';

  it.each([false, true])('a D9 and an ambulance alone: refused out loud, no marker, the dim X (Shift %s)', (append) => {
    const s = setup();
    const militia = s.enemy('militia_cell');
    const res = click(s.world, [s.d9, s.ambulance], militia, append);
    expect(res.intents).toEqual([]);
    expect(res.marker).toBe(false);
    expect(res.note).toEqual({ text: WORDS, tone: 'mute' });
    expect(orderDenied(res, 2)).toBe(true);
    expect(cursorFor(res, HINTS)).toBe('blocked');
  });

  it('with somebody else going, nothing is said', () => {
    const s = setup();
    const militia = s.enemy('militia_cell');
    expect(click(s.world, [s.d9, s.tank], militia).note).toBeUndefined();
  });

  it('a click on the ground still sends them', () => {
    const s = setup();
    const res = resolvePointer(s.world, { ids: [s.d9, s.ambulance], x: 20.5, y: 11.5, append: false, armed: null, confirm: false });
    expect(ordered(res.intents)).toEqual([s.d9, s.ambulance].sort((a, b) => a - b));
  });

  it('of the shipped units, exactly the D9, the armoured ambulance and the medevac helicopter stay', () => {
    const s = setup();
    const stays = Object.values(units)
      .map((u) => u.id as string)
      .filter((id, n) => s.world.unarmedVehicle?.(s.spawn(id, 0, 1.5 + (n % 40), 40.5)) === true);
    expect(stays.sort()).toEqual(['air_medevac_heli', 'dozer_d9', 'veh_ambulance']);
  });
});

describe('the other things the same click can do (GH-3451)', () => {
  const D9 = 1;
  const CHARGER = 2;
  const MEDIC = 3;
  const AMBULANCE = 4;
  const world = (over: Partial<IntentWorld> = {}): IntentWorld => ({
    structureAt: () => -1,
    tunnelAt: () => -1,
    isProtected: () => false,
    structureRoePenalty: () => 0,
    garrisonFree: () => 0,
    canDemolish: () => false,
    canGarrison: () => false,
    canTunnelCharge: () => false,
    inFlaggedZone: () => false,
    groundAt: () => 'open',
    flies: () => false,
    canFocus: () => false,
    focusHurts: () => false,
    canRescue: () => false,
    canTend: () => false,
    garrisoned: () => false,
    unarmedVehicle: (i) => i === D9 || i === AMBULANCE,
    ...over,
  });

  it('an enemy on a tunnel: the team charges it and the ambulance stays', () => {
    const res = click(world({ tunnelAt: () => 0, canTunnelCharge: (i) => i === CHARGER }), [CHARGER, AMBULANCE], 9);
    expect(res.intents).toEqual([{ kind: 'chargeTunnel', ids: [CHARGER], tunnel: 0 }]);
  });

  it('a D9 alone on an enemy in a building still pulls the building down: that is an order it can carry out', () => {
    const res = click(world({ structureAt: () => 0, canDemolish: (i) => i === D9 }), [D9], 9);
    expect(res.intents).toEqual([{ kind: 'demolish', ids: [D9], structure: 0 }]);
  });

  it('an empty missile team beside a D9 says it has no rounds, not that somebody is unarmed', () => {
    const DRY = 5;
    const res = click(world({ outOfRounds: (i) => i === DRY }), [DRY, D9], 9);
    expect(res.intents).toEqual([{ kind: 'halt', ids: [DRY] }]);
    expect(res.outOfRounds).toBe('all');
    expect(res.note?.text).toBe('No rounds left: an empty team stays where it is. A move order still moves it.');
    expect(cursorFor(res, HINTS)).toBe('blocked');
  });

  it('a garrison holding its post beside a D9 keeps its own words', () => {
    const RIFLES = 6;
    const res = click(world({ garrisoned: (i) => i === RIFLES }), [RIFLES, D9], 9);
    expect(res.intents).toEqual([]);
    expect(res.note?.text).toBe('Garrisoned units keep their post');
  });

  it('a click that is a rescue is left alone: the ambulance still goes up with the medic to an enemy casualty', () => {
    const w = world({ canRescue: (i) => i === MEDIC });
    const res = resolvePointer(w, { ids: [MEDIC, AMBULANCE], x: 20.5, y: 11.5, append: false, armed: null, confirm: false, hostile: 9, wounded: 9 });
    expect(ordered(res.intents)).toEqual([MEDIC, AMBULANCE]);
  });
});
