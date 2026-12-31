import { describe, expect, it } from 'vitest';
import { validateCommand } from '@lions/net';
import { units } from '@lions/data';
import { fx, unitTypeFromJson, type Command, type UnitTypeJson } from '@lions/sim';
import { isMountCarrier } from '../ui/role';
import {
  applyIntent,
  issueOrder,
  orderDenied,
  resolvePointer,
  sortMount,
  sortStructureOrder,
  INTENT_KINDS,
  type CommandSink,
  type IntentWorld,
  type OrderSink,
  type PlayerIntent,
} from './intents';

/** Recording sink — `applyIntent` must not need a real Sim to be testable. */
function sink(): CommandSink & { out: Command[] } {
  const out: Command[] = [];
  return { out, queueCommand: (c: Command) => out.push(c) };
}

const MAP = { width: 48, height: 48 };

describe('applyIntent', () => {
  it('turns an attackMove order into one attackMove command', () => {
    const s = sink();
    applyIntent(s, { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 4.5, y: 6.5, append: false }, MAP);
    expect(s.out).toEqual([
      { kind: 'attackMove', ids: [1, 2], x: fx.from(4.5), y: fx.from(6.5), append: false },
    ]);
  });

  it('carries the append flag, so shift queues a route instead of replacing it', () => {
    const s = sink();
    applyIntent(s, { kind: 'order', verb: 'move', ids: [3], x: 1, y: 2, append: true }, MAP);
    expect(s.out[0]).toMatchObject({ kind: 'move', append: true });
  });

  it('clamps an order past the map edge into the box validateCommand accepts, on both axes', () => {
    const s = sink();
    const F = 65536;
    applyIntent(s, { kind: 'order', verb: 'move', ids: [1], x: -3, y: 60, append: false }, MAP);
    applyIntent(s, { kind: 'order', verb: 'attackMove', ids: [1], x: 48, y: -0.5, append: false }, MAP);
    applyIntent(s, { kind: 'order', verb: 'move', ids: [1], x: 47.99, y: 0, append: false }, { width: 48, height: 30 });
    // ...so the ownership check keeps every one of them.
    const world = { sideOfSeat: () => 0, sideOfEntity: () => 0, width: 48, height: 48, structureExists: () => true, tunnelExists: () => true, deviceExists: () => true, factionOfSeat: () => 'kdf' as const, tunnelOwner: () => -1, versus: false, economy: false, setupRoom: false, formationAllowed: () => true };
    expect(s.out.slice(0, 2).map((c) => validateCommand(c, 0, world))).toEqual([true, true]);
    expect(s.out).toMatchObject([
      { kind: 'move', x: 0, y: 48 * F - 1 },
      { kind: 'attackMove', x: 48 * F - 1, y: 0 },
      { kind: 'move', x: fx.from(47.99), y: 0 },
    ]);
  });

  it('issues nothing for intents the sim has no command for', () => {
    // Selection, overlay and group recall are pure UI. If any of them reached
    // the sim, UI state would be influencing simulation (invariant 4).
    const s = sink();
    applyIntent(s, { kind: 'select', ids: [1], via: 'click' }, MAP);
    applyIntent(s, { kind: 'overlay', on: true }, MAP);
    applyIntent(s, { kind: 'group', slot: 2, action: 'recall' }, MAP);
    expect(s.out).toEqual([]);
  });

  it('GH-972: a mount that names several carriers sends them, and one that names none sends none', () => {
    const s = sink();
    applyIntent(s, { kind: 'mount', riders: [5, 6], carrier: 9, carriers: [9, 10, 11] }, MAP);
    expect(s.out).toEqual([{ kind: 'load', ids: [5, 6], carrier: 9, carriers: [9, 10, 11] }]);
  });

  it('GH-698: a dismount at a point sends the point in Q16.16, inside the map box; without one, the plain unload', () => {
    const s = sink();
    applyIntent(s, { kind: 'dismount', carriers: [4], x: 2.5, y: 3 }, MAP);
    applyIntent(s, { kind: 'dismount', carriers: [4], x: -1, y: 1e6 }, MAP);
    applyIntent(s, { kind: 'dismount', carriers: [4] }, MAP);
    expect(s.out).toEqual([
      { kind: 'unload', ids: [4], x: 163840, y: 196608 },
      { kind: 'unload', ids: [4], x: 0, y: 48 * 65536 - 1 },
      { kind: 'unload', ids: [4] },
    ]);
  });

  it('GH-972: a garrison of two or more is a spread order, of one is the plain order', () => {
    const s = sink();
    applyIntent(s, { kind: 'garrison', ids: [5, 6], structure: 3 }, MAP);
    applyIntent(s, { kind: 'garrison', ids: [5], structure: 3 }, MAP);
    expect(s.out).toEqual([
      { kind: 'garrison', ids: [5, 6], structure: 3, spread: true },
      { kind: 'garrison', ids: [5], structure: 3 },
    ]);
  });

  it('loads riders into the carrier on a mount intent', () => {
    const s = sink();
    applyIntent(s, { kind: 'mount', riders: [5, 6], carrier: 9 }, MAP);
    expect(s.out).toEqual([{ kind: 'load', ids: [5, 6], carrier: 9 }]);
  });
});

describe('sortMount', () => {
  it('never puts a tank in the passenger list', () => {
    // The shipped bug this replaces: a box-select over an armoured force
    // loaded Merkavas into the APC and left the infantry behind, because
    // riders were filtered on "has no transport slots" rather than on
    // "can embark".
    const isCarrier = (i: number) => i === 1; // the APC
    const canEmbark = (i: number) => i >= 3; // infantry only
    expect(sortMount([1, 2, 3, 4], isCarrier, canEmbark)).toEqual({ carrier: 1, riders: [3, 4] });
  });

  it('reports no carrier when nothing selected can carry', () => {
    expect(sortMount([3, 4], () => false, () => true)).toEqual({ carrier: undefined, riders: [3, 4] });
  });

  it('reports no riders when nothing selected can embark', () => {
    expect(sortMount([1], (i) => i === 1, () => false)).toEqual({ carrier: 1, riders: [] });
  });

  it('GH-707: never picks a medic team, an ambulance or a medevac as the carrier a squad mounts', () => {
    // The real unit types, through the same `isMountCarrier` main.ts's `isCarrier` reads. All
    // three wound carriers have seats (`transport_slots` 1 / 4 / 4) but `can_carry: ['wounded']`,
    // so a squad selected with any of them must not be ordered into it.
    const ids = ['inf_medic_squad', 'veh_ambulance', 'air_medevac_heli', 'inf_squad', 'apc_eitan'] as const;
    const types = ids.map((id) => unitTypeFromJson(units[id] as unknown as UnitTypeJson));
    expect(types.slice(0, 3).map((t) => t.transportSlots > 0)).toEqual([true, true, true]);
    const isCarrier = (i: number) => isMountCarrier(types[i]);
    const canEmbark = (i: number) => types[i].canEmbark;
    // medic + ambulance + medevac + squad: nothing a squad can board.
    expect(sortMount([0, 1, 2, 3], isCarrier, canEmbark).carrier).toBeUndefined();
    // add an Eitan, LAST, and it is the carrier -- not any of the wound carriers before it.
    expect(sortMount([0, 1, 2, 3, 4], isCarrier, canEmbark).carrier).toBe(4);
  });
});

describe('INTENT_KINDS', () => {
  it('lists every kind in the PlayerIntent union', () => {
    // Task 5's step cross-check validates tutorial JSON against this list, so
    // a kind missing here becomes a step nobody can complete.
    const kinds: PlayerIntent['kind'][] = [
      'select', 'order', 'attack', 'rescue', 'tend', 'repair', 'garrison', 'demolish', 'chargeTunnel', 'enterTunnel', 'vent',
      'mount', 'dismount', 'smoke', 'halt', 'patrol', 'group', 'overlay', 'support', 'defuse',
    ];
    expect([...INTENT_KINDS].sort()).toEqual([...kinds].sort());
  });
});

describe('defuse intent (GH-7 S3)', () => {
  // Mutation: the intent mapped to any other command, or its device dropped.
  it('turns a defuse designation into one defuse command', () => {
    const s = sink();
    applyIntent(s, { kind: 'defuse', ids: [4, 6], device: 2 }, MAP);
    expect(s.out).toEqual([{ kind: 'defuse', ids: [4, 6], device: 2 }]);
  });
});

describe('chargeTunnel intent', () => {
  it('turns a tunnel-charge designation into one chargeTunnel command', () => {
    const s = sink();
    applyIntent(s, { kind: 'chargeTunnel', ids: [4], tunnel: 1 }, MAP);
    expect(s.out).toEqual([{ kind: 'chargeTunnel', ids: [4], tunnel: 1 }]);
  });
});

// Right-clicking a building splits the selection three ways: demolishers level
// it, garrisoners enter it, everyone else attack-moves at it. That is fine for
// a shed and catastrophic for a hall.
//
// The sim already refuses to level a protected site on a unit's own initiative
// (`PROTECTED_ROE`, and the carve-outs in selectStructureTarget, the demolition
// auto-search, and selectBreachTarget). What it cannot refuse is an explicit
// `demolish` order, because an explicit order means the player accepted the
// bill. The trap was that the app manufactured that order out of an ambiguous
// click: select the whole force, right-click east past a hall to advance, and
// the D9 in the selection quietly took a demolish order worth 30 ROE while
// everything else attack-moved and it looked like a move.
//
// So a protected site is only ever ordered down by a selection that is nothing
// but demolishers -- isolating the engineers IS the act of taking
// responsibility. Anything else, and the click is a move.
describe('sortStructureOrder', () => {
  const DEMOLISHERS = new Set([10, 11]);
  const GARRISONERS = new Set([20, 21]);
  const canDemolish = (id: number) => DEMOLISHERS.has(id);
  const canGarrison = (id: number) => GARRISONERS.has(id);

  it('sends demolishers at an ordinary building even in a mixed selection', () => {
    const got = sortStructureOrder([10, 20, 30], canDemolish, canGarrison, false);
    expect(got).toEqual({ razers: [10], enterers: [20], rest: [30] });
  });

  it('refuses to level a protected site when the selection is not all demolishers', () => {
    const got = sortStructureOrder([10, 20, 30], canDemolish, canGarrison, true);
    expect(got.razers).toEqual([]);
  });

  it('attack-moves the demolisher instead, so the click reads as the move it was', () => {
    const got = sortStructureOrder([10, 30], canDemolish, canGarrison, true);
    expect(got).toEqual({ razers: [], enterers: [], rest: [10, 30] });
  });

  it('still lets garrisoners enter a protected site — going in harms nothing', () => {
    const got = sortStructureOrder([20, 30], canDemolish, canGarrison, true);
    expect(got).toEqual({ razers: [], enterers: [20], rest: [30] });
  });

  it('levels a protected site when every selected unit is a demolisher', () => {
    const got = sortStructureOrder([10, 11], canDemolish, canGarrison, true);
    expect(got).toEqual({ razers: [10, 11], enterers: [], rest: [] });
  });

  it('treats an empty selection as nothing to order', () => {
    const got = sortStructureOrder([], canDemolish, canGarrison, true);
    expect(got).toEqual({ razers: [], enterers: [], rest: [] });
  });
});

// --- carrying a right-click out, wherever it landed (Task 10) -------------
//
// The minimap became a control, and its right-click issues the same order the
// battlefield's does. `issueOrder` is the ONE place that happens: two
// implementations would be two answers to one question, and the one that
// would drift first is the protected-structure refusal, which is invisible on
// open ground and is exactly what a player right-clicking a clinic through
// the minimap would meet.

/** A world where nothing exists unless a test says it does. */
function world(over: Partial<IntentWorld> = {}): IntentWorld {
  return {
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
    ...over,
  };
}

type Effect =
  | { did: 'dispatch'; intent: PlayerIntent }
  | { did: 'note'; text: string; tone: string }
  | { did: 'marker'; x: number; y: number }
  | { did: 'deny' };

/** Records the three things a resolved click can do, in the order it did
 *  them — the order matters, because a note explaining a refusal that arrived
 *  after the marker would read as a note about the next click. */
function orderSink(): OrderSink & { log: Effect[] } {
  const log: Effect[] = [];
  return {
    log,
    dispatch: (intent) => log.push({ did: 'dispatch', intent }),
    note: (text, tone) => log.push({ did: 'note', text, tone }),
    marker: (x, y) => log.push({ did: 'marker', x, y }),
    deny: () => log.push({ did: 'deny' }),
  };
}

describe('issueOrder', () => {
  it('dispatches the resolution, then notes it, then drops the marker', () => {
    const s = orderSink();
    const res = issueOrder(world(), s, [1, 2], 4.5, 6.5, { append: false, confirm: false });
    expect(res.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 4.5, y: 6.5, append: false },
    ]);
    expect(s.log).toEqual([
      { did: 'dispatch', intent: res.intents[0] },
      { did: 'marker', x: 4.5, y: 6.5 },
    ]);
  });

  it('carries append through, so shift from either surface queues a route', () => {
    const s = orderSink();
    issueOrder(world(), s, [1], 1, 2, { append: true, confirm: false });
    expect(s.log[0]).toMatchObject({ did: 'dispatch', intent: { append: true } });
  });

  // The falsification target. An order that reached the sim without going
  // through `resolvePointer` would queue an attack on a clinic and report
  // nothing, and NOTHING else in this tree would notice: the ROE deduction
  // lands minutes later, in the debrief.
  it('refuses a protected structure, dispatches nothing, and says why', () => {
    const s = orderSink();
    const res = issueOrder(
      world({ structureAt: () => 7, isProtected: () => true }),
      s,
      [1],
      3.5,
      3.5,
      { append: false, confirm: false }
    );
    expect(res.intents).toEqual([]);
    expect(res.refused).toBe(true);
    expect(res.roe).toBe('protected');
    expect(s.log.filter((e) => e.did === 'dispatch')).toEqual([]);
    expect(s.log.filter((e) => e.did === 'marker')).toEqual([]);
    expect(s.log.filter((e) => e.did === 'note')).toHaveLength(1);
    // Polish pass F: and the refusal is HEARD, once, after the note.
    expect(s.log.at(-1)).toEqual({ did: 'deny' });
    expect(s.log.filter((e) => e.did === 'deny')).toHaveLength(1);
  });

  it('an order that lands plays no deny, and neither does an empty selection', () => {
    const s = orderSink();
    issueOrder(world(), s, [1], 2, 2, { append: false, confirm: false });
    issueOrder(world(), s, [], 2, 2, { append: false, confirm: false });
    // Alt over a protected site is an order the player meant: no deny either.
    issueOrder(world({ structureAt: () => 7, isProtected: () => true }), s, [1], 2, 2, { append: false, confirm: true });
    expect(s.log.filter((e) => e.did === 'deny')).toEqual([]);
  });

  it('honours confirm, so Alt is the override on both surfaces alike', () => {
    const s = orderSink();
    const res = issueOrder(
      world({ structureAt: () => 7, isProtected: () => true }),
      s,
      [1],
      3.5,
      3.5,
      { append: false, confirm: true }
    );
    expect(res.refused).toBeUndefined();
    expect(res.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1], x: 3.5, y: 3.5, append: false },
    ]);
    expect(s.log.filter((e) => e.did === 'dispatch')).toHaveLength(1);
  });

  it('never spends an armed support call', () => {
    // Only pointerup's left click may do that. A right-click made while a
    // call is armed must give the ordinary order it looks like, whichever
    // surface it arrived on — and `issueOrder` is the reason neither surface
    // gets to decide that for itself.
    const s = orderSink();
    const res = issueOrder(world(), s, [1], 2, 2, { append: false, confirm: false });
    expect(res.armed).toBeUndefined();
  });

  it('does nothing at all with an empty selection', () => {
    const s = orderSink();
    const res = issueOrder(world(), s, [], 2, 2, { append: false, confirm: false });
    expect(res.intents).toEqual([]);
    expect(s.log).toEqual([]);
  });

  /**
   * DISCLOSED: this one cannot fail on its own, and that is the point of it
   * rather than an oversight. It compares one function with itself, because
   * one function is exactly what the minimap and the battlefield now share --
   * there is no second implementation left for it to disagree with. It is
   * kept as the written-down statement of the contract the tests above
   * actually gate; the mutation that reddens the pair is a change to
   * `issueOrder` (proved against the protected-structure case above), not a
   * change to this.
   */
  it('gives the field and the minimap the identical order for the same tile', () => {
    const ev = { shiftKey: true, altKey: false };
    const w = world({ structureAt: () => 7, isProtected: () => true });
    const field = orderSink();
    const minimap = orderSink();
    const a = issueOrder(w, field, [1, 2], 4.5, 6.5, { append: ev.shiftKey, confirm: ev.altKey });
    const b = issueOrder(w, minimap, [1, 2], 4.5, 6.5, { append: ev.shiftKey, confirm: ev.altKey });
    expect(b).toEqual(a);
    expect(minimap.log).toEqual(field.log);
  });
});

describe('K-08: a click on ground nobody can enter', () => {
  const rock = world({ groundAt: () => 'blocked' });
  it('drops no marker, dispatches nothing, says why, and denies', () => {
    const s = orderSink();
    const res = issueOrder(rock, s, [1, 2], 4.5, 6.5, { append: false, confirm: false });
    expect(res.groundRefused).toBe('blocked');
    expect(s.log.map((e) => e.did)).toEqual(['note', 'deny']);
    expect(s.log[0]).toMatchObject({ text: 'that ground is impassable \u2014 pick open ground to move there' });
  });
  it('off the map says so in its own words', () => {
    const s = orderSink();
    issueOrder(world({ groundAt: () => 'offmap' }), s, [1], -3, 2, { append: false, confirm: false });
    expect(s.log[0]).toMatchObject({ did: 'note', text: 'that is off the map \u2014 pick a tile on the map' });
    expect(s.log.some((e) => e.did === 'marker')).toBe(false);
  });
  it('a Shift-queued click is refused the same way', () => {
    const s = orderSink();
    issueOrder(rock, s, [1], 4.5, 6.5, { append: true, confirm: false });
    expect(s.log.map((e) => e.did)).toEqual(['note', 'deny']);
  });
  it('a drone in the selection keeps the order: it flies over rock', () => {
    const s = orderSink();
    issueOrder(world({ groundAt: () => 'blocked', flies: (i) => i === 2 }), s, [1, 2], 4.5, 6.5, { append: false, confirm: false });
    expect(s.log.map((e) => e.did)).toEqual(['dispatch', 'marker']);
  });
  it('a building on blocked ground is still ordered onto (garrison / demolish / attack-move)', () => {
    const s = orderSink();
    issueOrder(world({ groundAt: () => 'blocked', structureAt: () => 7 }), s, [1], 4.5, 6.5, { append: false, confirm: false });
    expect(s.log.map((e) => e.did)).toEqual(['dispatch', 'marker']);
  });
});

describe('applyIntent: attack (GH-420)', () => {
  it('queues the sim attack command with the ids and the target, untouched', () => {
    const s = sink();
    applyIntent(s, { kind: 'attack', ids: [3, 4], target: 9 }, MAP);
    expect(s.out).toEqual([{ kind: 'attack', ids: [3, 4], target: 9 }]);
  });
});

// GH-420 Task 3: the hostile rung. Ids 1 and 2 are a rifle squad, id 3 an AA
// team, id 4 a tank; the target is id 9. Each case builds the world it needs,
// so "can focus" and "can hurt" are declared per unit, never assumed.
describe('resolvePointer: the hostile rung (GH-420)', () => {
  const ctx = (ids: number[], over: Partial<Parameters<typeof resolvePointer>[1]> = {}) => ({
    ids,
    x: 12.5,
    y: 7.5,
    append: false,
    armed: null,
    confirm: false,
    hostile: 9,
    ...over,
  });
  const everyoneHurts = world({ canFocus: () => true, focusHurts: () => true });

  it('an identified enemy everybody can hurt: one attack naming it, no attack-move', () => {
    const r = resolvePointer(everyoneHurts, ctx([1, 2]));
    expect(r.intents).toEqual([{ kind: 'attack', ids: [1, 2], target: 9 }]);
    expect(r.marker).toBe(true);
    expect(r.refused).toBeUndefined();
  });

  it('T-D7: a rifle squad and an AA team on a helicopter: the AA fires, the rifles advance to its tile', () => {
    // Rifles cannot aim at the air at all; the AA team can, and can hurt it.
    const w = world({ canFocus: (i) => i === 3, focusHurts: (i) => i === 3 });
    const r = resolvePointer(w, ctx([1, 2, 3]));
    expect(r.intents).toEqual([
      { kind: 'attack', ids: [3], target: 9 },
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: false },
    ]);
    expect(r.marker).toBe(true);
    expect(r.refused).toBeUndefined();
  });

  it('T-D7: a unit that can focus but would only bounce advances while the hurting one fires', () => {
    const w = world({ canFocus: () => true, focusHurts: (i) => i === 4 });
    const r = resolvePointer(w, ctx([1, 4]));
    expect(r.intents).toEqual([
      { kind: 'attack', ids: [4], target: 9 },
      { kind: 'order', verb: 'attackMove', ids: [1], x: 12.5, y: 7.5, append: false },
    ]);
  });

  it('nobody can focus it (a suspected contact): today\'s attack-move for the whole selection', () => {
    const w = world({ canFocus: () => false, focusHurts: () => true });
    const r = resolvePointer(w, ctx([1, 2, 3]));
    expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [1, 2, 3], x: 12.5, y: 7.5, append: false }]);
    expect(r.refused).toBeUndefined();
  });

  it('R-1: somebody can aim at it and nobody can hurt it: refused, no intents, a reason, and a denial', () => {
    const w = world({ canFocus: () => true, focusHurts: () => false });
    const r = resolvePointer(w, ctx([1, 2]));
    expect(r.intents).toEqual([]);
    // Its own flag (R-17): `refused` is the protected-site refusal and draws
    // another cursor. The deny cue needs no flag -- units were selected and no
    // intent came of it.
    expect(r.cantPenetrate).toBe(true);
    expect(r.refused).toBeUndefined();
    expect(r.marker).toBe(false);
    expect(r.note).toEqual({ text: "Can't penetrate: nothing selected can hurt that armour", tone: 'mute' });
    expect(orderDenied(r, 2)).toBe(true);
    // Through the one carrying-out: the note, then the deny cue, no marker.
    const s = orderSink();
    issueOrder(w, s, [1, 2], 12.5, 7.5, { append: false, confirm: false, hostile: 9 });
    expect(s.log).toEqual([
      { did: 'note', text: "Can't penetrate: nothing selected can hurt that armour", tone: 'mute' },
      { did: 'deny' },
    ]);
  });

  it('R-1: a wrong-domain unit beside one that can aim but not hurt does not rescue the click', () => {
    // Rifles (1) cannot aim at the helicopter, the AA team (3) can but cannot
    // hurt it: somebody can focus and nobody can hurt, so it is refused.
    const w = world({ canFocus: (i) => i === 3, focusHurts: () => false });
    expect(resolvePointer(w, ctx([1, 3])).cantPenetrate).toBe(true);
  });

  // GH-3282 (missile resupply, design section 5): a team with no rounds for the enemy the click picked is never walked at it.
  // Id 5 is a missile team with an empty launcher: the sim refuses it the order (`canFocus` false) only for want of a round.
  describe('GH-3282: an empty team stays put', () => {
    const dry = (...ids: number[]) => (i: number) => ids.includes(i);
    /** GH-3284: the words. */
    const OUT = 'No rounds left: an empty team stays where it is. A move order still moves it.';

    it('alone: a halt where it stands, no attack-move, no marker, and the click is denied', () => {
      const w = world({ canFocus: () => false, outOfRounds: dry(5) });
      const r = resolvePointer(w, ctx([5]));
      expect(r.intents).toEqual([{ kind: 'halt', ids: [5] }]);
      expect(r.outOfRounds).toBe('all');
      expect(r.marker).toBe(false);
      expect(r.note).toEqual({ text: OUT, tone: 'mute' });
      expect(orderDenied(r, 1)).toBe(true);
      const s = orderSink();
      issueOrder(w, s, [5], 12.5, 7.5, { append: false, confirm: false, hostile: 9 });
      expect(s.log).toEqual([{ did: 'dispatch', intent: { kind: 'halt', ids: [5] } }, { did: 'note', text: OUT, tone: 'mute' }, { did: 'deny' }]);
    });

    it('without the sim\'s answer the same click is today\'s attack-move onto the enemy (what this rule replaces)', () => {
      const r = resolvePointer(world({ canFocus: () => false }), ctx([5]));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [5], x: 12.5, y: 7.5, append: false }]);
      expect(r.outOfRounds).toBeUndefined();
    });

    it('in a mixed group only the empty team stays: the tank fires, the rifles advance, the team halts', () => {
      // 4 is a tank that can hurt it, 1 a rifle squad that cannot aim at it.
      const w = world({ canFocus: (i) => i === 4, focusHurts: (i) => i === 4, outOfRounds: dry(5) });
      const r = resolvePointer(w, ctx([1, 4, 5], { hostileAt: { x: 20.5, y: 3.5 } }));
      expect(r.intents).toEqual([
        { kind: 'attack', ids: [4], target: 9 },
        { kind: 'order', verb: 'attackMove', ids: [1], x: 20.5, y: 3.5, append: false },
        { kind: 'halt', ids: [5] },
      ]);
      expect(r.outOfRounds).toBe('some');
      expect(r.note).toEqual({ text: OUT, tone: 'info' });
      expect(r.marker).toBe(true);
      expect(orderDenied(r, 3)).toBe(false);
      // No intent but the halt names the empty team.
      expect(r.intents.filter((i) => i.kind !== 'halt' && 'ids' in i && i.ids.includes(5))).toEqual([]);
    });

    it('beside units that would only have advanced: they still advance, and the team does not go with them', () => {
      const w = world({ canFocus: () => false, outOfRounds: dry(5) });
      const r = resolvePointer(w, ctx([1, 2, 5]));
      expect(r.intents).toEqual([
        { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: false },
        { kind: 'halt', ids: [5] },
      ]);
      expect(r.outOfRounds).toBe('some');
    });

    it('beside a refusal: the can\'t-penetrate answer stands, the team halts, and the click is still denied', () => {
      const w = world({ canFocus: (i) => i !== 5, focusHurts: () => false, outOfRounds: dry(5) });
      const r = resolvePointer(w, ctx([1, 5]));
      expect(r.intents).toEqual([{ kind: 'halt', ids: [5] }]);
      expect(r.cantPenetrate).toBe(true);
      expect(r.note?.text).toBe("Can't penetrate: nothing selected can hurt that armour"); // one note a click: the refusal's own
      expect(r.outOfRounds).toBe('all');
      expect(orderDenied(r, 2)).toBe(true);
    });

    it('inside a building it keeps its post: no halt (a halt would empty the house), and nothing else', () => {
      const w = world({ canFocus: () => false, outOfRounds: dry(5), garrisoned: dry(5) });
      const r = resolvePointer(w, ctx([5]));
      expect(r.intents).toEqual([]);
      expect(r.outOfRounds).toBe('all');
      expect(orderDenied(r, 1)).toBe(true);
    });

    it('a shift-click is not this rung: the queued attack-move is kept, as for every hostile click', () => {
      const w = world({ canFocus: () => false, outOfRounds: dry(5) });
      const r = resolvePointer(w, ctx([5], { append: true }));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [5], x: 12.5, y: 7.5, append: true }]);
    });

    it('a click on ground, with no enemy picked, never asks', () => {
      let asked = 0;
      const w = world({ outOfRounds: () => (asked++, true) });
      const r = resolvePointer(w, { ids: [5], x: 12.5, y: 7.5, append: false, armed: null, confirm: false });
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [5], x: 12.5, y: 7.5, append: false }]);
      expect(asked).toBe(0);
    });
  });

  // R-20: a click on an enemy never empties a building. Ids 1 and 2 are
  // infantry squads, 3 an AT team; `held` names who is inside a building.
  describe('R-20: garrisoned units keep their post', () => {
    const held = (...ids: number[]) => (i: number) => ids.includes(i);

    it('a garrisoned squad and a garrisoned AT team on a tank: one attack for the AT team, the squad in no intent', () => {
      const w = world({ canFocus: () => true, focusHurts: (i) => i === 3, garrisoned: held(1, 3) });
      const r = resolvePointer(w, ctx([1, 3]));
      expect(r.intents).toEqual([{ kind: 'attack', ids: [3], target: 9 }]);
      expect(JSON.stringify(r.intents)).not.toMatch(/"ids":\[[^\]]*\b1\b/);
      expect(r.note).toBeUndefined(); // the remainder stays silent
    });

    it('a free squad that cannot hurt it still advances beside the garrisoned one that stays', () => {
      const w = world({ canFocus: () => true, focusHurts: (i) => i === 3, garrisoned: held(1) });
      const r = resolvePointer(w, ctx([1, 2, 3]));
      expect(r.intents).toEqual([
        { kind: 'attack', ids: [3], target: 9 },
        { kind: 'order', verb: 'attackMove', ids: [2], x: 12.5, y: 7.5, append: false },
      ]);
    });

    it('a garrisoned squad and a free squad on an unidentified enemy: the free one advances, one note', () => {
      const w = world({ canFocus: () => false, garrisoned: held(1) });
      const r = resolvePointer(w, ctx([1, 2]));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [2], x: 12.5, y: 7.5, append: false }]);
      expect(r.marker).toBe(true);
      expect(r.note).toEqual({ text: 'Garrisoned units keep their post', tone: 'mute' });
      const s = orderSink();
      issueOrder(w, s, [1, 2], 12.5, 7.5, { append: false, confirm: false, hostile: 9 });
      expect(s.log.filter((e) => e.did === 'note')).toHaveLength(1);
      expect(s.log.some((e) => e.did === 'deny')).toBe(false);
    });

    it('an identified enemy nobody selected can aim at takes the same path', () => {
      const w = world({ canFocus: () => false, focusHurts: () => true, garrisoned: held(1, 2) });
      const r = resolvePointer(w, ctx([1, 2, 3]));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [3], x: 12.5, y: 7.5, append: false }]);
    });

    it('an all-garrisoned selection on an unidentified enemy: no intents, the note, and the click is denied', () => {
      const w = world({ canFocus: () => false, garrisoned: held(1, 2) });
      const r = resolvePointer(w, ctx([1, 2]));
      expect(r.intents).toEqual([]);
      expect(r.marker).toBe(false);
      expect(r.note?.text).toBe('Garrisoned units keep their post');
      expect(orderDenied(r, 2)).toBe(true);
      const s = orderSink();
      issueOrder(w, s, [1, 2], 12.5, 7.5, { append: false, confirm: false, hostile: 9 });
      expect(s.log).toEqual([
        { did: 'note', text: 'Garrisoned units keep their post', tone: 'mute' },
        { did: 'deny' },
      ]);
    });

    it('Shift (the appended attack-move) on a picked enemy keeps the post too', () => {
      const w = world({ canFocus: () => true, focusHurts: () => true, garrisoned: held(1) });
      const r = resolvePointer(w, ctx([1, 2], { append: true }));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [2], x: 12.5, y: 7.5, append: true }]);
      // And says so, once, as the unqueued click does.
      expect(r.note).toEqual({ text: 'Garrisoned units keep their post', tone: 'mute' });
    });

    it('a click on plain ground with no picked enemy is unchanged: the garrisoned unit is still ordered', () => {
      const w = world({ garrisoned: held(1) });
      const r = resolvePointer(w, ctx([1, 2], { hostile: -1 }));
      expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: false }]);
      expect(r.note).toBeUndefined();
    });
  });

  it('R-18: the remainder\'s attack-move and the marker go to the target\'s tile, not the click\'s ground point', () => {
    const w = world({ canFocus: (i) => i === 3, focusHurts: (i) => i === 3 });
    const at = { x: 13.5, y: 8.5 };
    const r = resolvePointer(w, ctx([1, 3], { hostileAt: at }));
    expect(r.intents).toEqual([
      { kind: 'attack', ids: [3], target: 9 },
      { kind: 'order', verb: 'attackMove', ids: [1], x: 13.5, y: 8.5, append: false },
    ]);
    expect(r.at).toEqual(at);
    const s = orderSink();
    issueOrder(w, s, [1, 3], 12.5, 7.5, { append: false, confirm: false, hostile: 9, hostileAt: at });
    expect(s.log.find((e) => e.did === 'marker')).toEqual({ did: 'marker', x: 13.5, y: 8.5 });
  });

  it('R-18: an enemy picked but not focusable leaves the structure, tunnel and ground rungs exactly as without the pick', () => {
    // Nobody can focus it (a suspected contact). Its position is on the far
    // side of the map from the click; none of the other rungs may notice it.
    const far = { x: 40.5, y: 3.5 };
    const rungs: Partial<IntentWorld>[] = [
      { structureAt: () => 7, canGarrison: () => true, garrisonFree: () => 4 },
      { tunnelAt: () => 2, canTunnelCharge: () => true },
      { groundAt: () => 'blocked' },
      { structureAt: () => 7, isProtected: () => true, structureRoePenalty: () => 5 },
    ];
    for (const over of rungs) {
      const w = world({ canFocus: () => false, focusHurts: () => true, ...over });
      const picked = resolvePointer(w, ctx([1, 2], { hostileAt: far }));
      const unpicked = resolvePointer(w, ctx([1, 2], { hostile: -1 }));
      expect(picked).toEqual(unpicked);
      expect(picked.at).toBeUndefined();
    }
  });

  // M-1: once the rung resolves, the order is about the target, so its ROE
  // tier is read where the target stands, not where the click met the ground
  // (with the body pick that can be most of a tile apart). The zone is one
  // tile, so exactly one of the two points is inside it.
  describe('M-1: a focused order reads the ROE tier at the target', () => {
    const clickAt = { x: 12.5, y: 7.5 };
    const targetAt = { x: 13.5, y: 8.5 };
    const zoneOn = (p: { x: number; y: number }) => (x: number, y: number) =>
      Math.floor(x) === Math.floor(p.x) && Math.floor(y) === Math.floor(p.y);

    it('a target inside a flagged zone, clicked from outside it, reads protected', () => {
      const w = world({ canFocus: () => true, focusHurts: () => true, inFlaggedZone: zoneOn(targetAt) });
      const r = resolvePointer(w, ctx([1, 2], { ...clickAt, hostileAt: targetAt }));
      expect(r.intents).toEqual([{ kind: 'attack', ids: [1, 2], target: 9 }]);
      expect(r.roe).toBe('protected');
    });

    it('a target outside the zone, clicked from inside it, does not', () => {
      const w = world({ canFocus: () => true, focusHurts: () => true, inFlaggedZone: zoneOn(clickAt) });
      const r = resolvePointer(w, ctx([1, 2], { ...clickAt, hostileAt: targetAt }));
      expect(r.intents).toEqual([{ kind: 'attack', ids: [1, 2], target: 9 }]);
      expect(r.roe).toBe('free');
      // The same click with no focus resolved is still the ground's to judge.
      const ground = resolvePointer(world({ inFlaggedZone: zoneOn(clickAt) }), ctx([1, 2], { ...clickAt, hostileAt: targetAt }));
      expect(ground.roe).toBe('protected');
    });
  });

  it('T-D9: Shift keeps today\'s appended attack-move, no attack', () => {
    const r = resolvePointer(everyoneHurts, ctx([1, 2], { append: true }));
    expect(r.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: true }]);
  });

  it('R-12: it outranks the structure rung and the ground refusal', () => {
    const onBuilding = world({ canFocus: () => true, focusHurts: () => true, structureAt: () => 7, groundAt: () => 'blocked' });
    const r = resolvePointer(onBuilding, ctx([1, 2]));
    expect(r.intents).toEqual([{ kind: 'attack', ids: [1, 2], target: 9 }]);
    expect(r.groundRefused).toBeUndefined();
    // And the same enemy click with no body picked is the structure rung as before.
    expect(resolvePointer(onBuilding, ctx([1, 2], { hostile: -1 })).intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: false },
    ]);
  });

  it('an armed support call and an empty selection still come first', () => {
    expect(resolvePointer(everyoneHurts, ctx([1], { armed: 'air_strike' })).intents).toEqual([]);
    expect(resolvePointer(everyoneHurts, ctx([1], { armed: 'air_strike' })).armed).toBe('air_strike');
    expect(resolvePointer(everyoneHurts, ctx([])).intents).toEqual([]);
  });

  it('no enemy picked: the ordinary attack-move, whatever the world would say about focus', () => {
    const r = resolvePointer(everyoneHurts, ctx([1, 2], { hostile: undefined }));
    expect(r.intents.map((i) => i.kind)).toEqual(['order']);
  });

  it('issueOrder carries the picked enemy through to the resolver', () => {
    const s = orderSink();
    issueOrder(everyoneHurts, s, [1, 2], 12.5, 7.5, { append: false, confirm: false, hostile: 9 });
    expect(s.log.filter((e) => e.did === 'dispatch')).toEqual([
      { did: 'dispatch', intent: { kind: 'attack', ids: [1, 2], target: 9 } },
    ]);
    const plain = orderSink();
    issueOrder(everyoneHurts, plain, [1, 2], 12.5, 7.5, { append: false, confirm: false });
    expect(plain.log.find((e) => e.did === 'dispatch')).toEqual({
      did: 'dispatch',
      intent: { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 7.5, append: false },
    });
  });
});

describe('orderDenied (polish pass F)', () => {
  const base = { intents: [], roe: 'free' as const, marker: false };
  it('a refusal is a denial', () => {
    expect(orderDenied({ ...base, refused: true }, 1)).toBe(true);
  });
  it('a selection that came to nothing is a denial; no selection is not', () => {
    expect(orderDenied(base, 2)).toBe(true);
    expect(orderDenied(base, 0)).toBe(false);
  });
  it('an armed support call is never one: only the runtime knows if it lands', () => {
    expect(orderDenied({ ...base, armed: 'air_strike' }, 0)).toBe(false);
    expect(orderDenied({ ...base, armed: 'drone_sweep', refused: true }, 3)).toBe(false);
  });
  it('an order that produced an intent is not one', () => {
    const order = { kind: 'order' as const, verb: 'attackMove' as const, ids: [1], x: 1, y: 1, append: false };
    expect(orderDenied({ ...base, intents: [order] }, 1)).toBe(false);
  });
});
