/**
 * The tend order from input (GH-1946, the medic heal design D3): a medic in the selection that the sim says `canTend` a damaged friendly squad, and a
 * right-click on that squad, is a `tend` command, and the cursor reads the rescue's sight. Oracles are literals; the sim half is a real `Sim`.
 */
import { describe, expect, it } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { INTENT_KINDS, applyIntent, resolvePointer, type IntentWorld } from './intents';
import { cursorFor, winningVerb, type CursorHints } from './cursor';
import { simIntentWorld } from './pointer';

const HINTS: CursorHints = { hostile: false, blocked: false };

function fake(over: Partial<IntentWorld> = {}): IntentWorld {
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
const click = (world: IntentWorld, ids: number[], extra: Record<string, unknown> = {}) =>
  resolvePointer(world, { ids, x: 5.5, y: 5.5, append: false, armed: null, confirm: false, damaged: 9, damagedAt: { x: 7.5, y: 8.5 }, ...extra });

describe('resolvePointer: the tend rung', () => {
  const medicWorld = fake({ canTend: (i) => i === 1 || i === 2 });
  it('sends the medics to the squad, and the rest attack-move to its tile (the rescue\'s shape)', () => {
    const r = click(medicWorld, [1, 2, 3]);
    expect(r.intents).toEqual([
      { kind: 'tend', ids: [1, 2], target: 9 },
      { kind: 'order', verb: 'attackMove', ids: [3], x: 7.5, y: 8.5, append: false },
    ]);
    expect(r.marker).toBe(true);
    expect(r.at).toEqual({ x: 7.5, y: 8.5 });
  });
  it('the squad itself, selected, is not sent to its own tile', () => {
    expect(click(medicWorld, [1, 9]).intents).toEqual([{ kind: 'tend', ids: [1], target: 9 }]);
  });
  it('is not a tend without a medic that can: the click falls through to the ordinary order', () => {
    expect(click(fake(), [3, 4]).intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [3, 4], x: 5.5, y: 5.5, append: false }]);
  });
  it('Shift keeps the appended order, never a tend (as a rescue)', () => {
    const r = click(medicWorld, [1, 3], { append: true });
    expect(r.intents.some((i) => i.kind === 'tend')).toBe(false);
  });
  it('no damaged squad under the pointer is no tend, whoever is selected', () => {
    expect(click(medicWorld, [1], { damaged: -1 }).intents.some((i) => i.kind === 'tend')).toBe(false);
  });
});

describe('the cursor and the intent table', () => {
  it('tend is an intent kind, reads as the rescue\'s cursor, and dispatches a tend command', () => {
    expect(INTENT_KINDS).toContain('tend');
    const res = click(fake({ canTend: (i) => i === 1 }), [1]);
    expect(winningVerb(res, HINTS)).toBe('rescue');
    expect(cursorFor(res, HINTS)).toBe('rescue');
    const sent: unknown[] = [];
    applyIntent({ queueCommand: (c) => sent.push(c) }, res.intents[0], { width: 40, height: 40 });
    expect(sent).toEqual([{ kind: 'tend', ids: [1], target: 9 }]);
  });
});

describe('simIntentWorld.canTend is the sim\'s own gate', () => {
  const MEDIC: UnitTypeJson = {
    id: 'to_medic', name: 'M', role: 'support', abilities: ['rescue'],
    hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'], wounds: { wound_chance: 1, bleed_s: 60, type: 'to_w' } },
    mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 }, weapons: [],
    rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75, tend_radius_tiles: 8 },
    aura: { area: [{ radius: 2.5, affects: 'foot', heal_per_s: 0.02, heal_cap: 1.0, stationary: true }] }, // the loader requires the heal a tend job relies on
  };
  const W: UnitTypeJson = { id: 'to_w', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 } };
  const SQ: UnitTypeJson = { id: 'to_sq', name: 'S', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 0.9 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 }, weapons: [] };
  it('true for a medic and a damaged own squad; false once healed, for a non-medic and for an enemy', () => {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 8 });
    const m = sim.spawn(sim.addUnitType(MEDIC), 0, fx.from(3.5), fx.from(3.5));
    sim.addUnitType(W);
    const sq = sim.addUnitType(SQ);
    const own = sim.spawn(sq, 0, fx.from(6.5), fx.from(3.5));
    const foe = sim.spawn(sq, 1, fx.from(9.5), fx.from(3.5));
    sim.state.hp[own] = fx.fromInt(100);
    sim.state.hp[foe] = fx.fromInt(100);
    const w = simIntentWorld(sim, () => false);
    expect(w.canTend(m, own)).toBe(true);
    expect(w.canTend(own, m)).toBe(false); // a squad is no medic
    expect(w.canTend(m, foe)).toBe(false);
    sim.state.hp[own] = fx.fromInt(400);
    expect(w.canTend(m, own)).toBe(false);
  });
});
