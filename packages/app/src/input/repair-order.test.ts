/**
 * The repair order from input (GH-10 S4, the repair design §3): a repairer in the selection that the sim says `canRepairHull` a damaged own
 * ground vehicle, and a right-click on that hull, is a `repair` command with the repair cursor. Shift does not append. Oracles are
 * literals; the sim half is a real `Sim` with the shipped engineer and Lavi.
 */
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { INTENT_KINDS, applyIntent, resolvePointer, type IntentWorld } from './intents';
import { CURSOR_ALIAS, cursorFor, cursorKey, winningVerb, type CursorHints } from './cursor';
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

describe('resolvePointer: the repair rung', () => {
  const engineerWorld = fake({ canRepair: (i) => i === 1 || i === 2 });
  it('sends the repairers to the hull, and the rest attack-move to its tile (the tend\'s shape)', () => {
    const r = click(engineerWorld, [1, 2, 3]);
    expect(r.intents).toEqual([
      { kind: 'repair', ids: [1, 2], target: 9 },
      { kind: 'order', verb: 'attackMove', ids: [3], x: 7.5, y: 8.5, append: false },
    ]);
    expect(r.marker).toBe(true);
    expect(r.at).toEqual({ x: 7.5, y: 8.5 });
  });
  it('the hull itself, selected, is not sent to its own tile', () => {
    expect(click(engineerWorld, [1, 9]).intents).toEqual([{ kind: 'repair', ids: [1], target: 9 }]);
  });
  it('is no repair without a repairer that can, nor in a world that cannot answer: the click falls through', () => {
    const plain = [{ kind: 'order', verb: 'attackMove', ids: [3, 4], x: 5.5, y: 5.5, append: false }];
    expect(click(fake({ canRepair: () => false }), [3, 4]).intents).toEqual(plain);
    expect(click(fake(), [3, 4]).intents).toEqual(plain);
  });
  it('Shift does not append a repair: the plain appended order instead', () => {
    const r = click(engineerWorld, [1, 3], { append: true });
    expect(r.intents.some((i) => i.kind === 'repair')).toBe(false);
  });
  it('a squad a medic can tend stays a tend (the rung above)', () => {
    const r = click(fake({ canTend: (i) => i === 1, canRepair: (i) => i === 2 }), [1, 2]);
    expect(r.intents[0]).toEqual({ kind: 'tend', ids: [1], target: 9 });
  });
});

describe('the cursor and the intent table', () => {
  it('repair is an intent kind, reads as its own cursor key drawn by the rescue\'s sight, and dispatches a repair command', () => {
    expect(INTENT_KINDS).toContain('repair');
    const res = click(fake({ canRepair: (i) => i === 1 }), [1]);
    expect(winningVerb(res, HINTS)).toBe('repair');
    expect(cursorFor(res, HINTS)).toBe('repair');
    expect(cursorFor(res, { ...HINTS, blocked: true })).toBe('repair');
    // A hull on a flagged zone or by a protected structure: the repair still names the click (the ROE tier does not), as a rescue.
    expect(cursorFor({ ...res, roe: 'protected' }, HINTS)).toBe('repair');
    expect(cursorFor({ ...res, roe: 'costly' }, HINTS)).toBe('repair');
    expect(cursorKey('repair', 'soft')).toBe('repair');
    expect(CURSOR_ALIAS.repair).toBe('rescue');
    const sent: unknown[] = [];
    applyIntent({ queueCommand: (c) => sent.push(c) }, res.intents[0], { width: 40, height: 40 });
    expect(sent).toEqual([{ kind: 'repair', ids: [1], target: 9 }]);
  });
});

describe('simIntentWorld.canRepair is the sim\'s own gate', () => {
  it('true for the engineer onto a damaged own Lavi; false once sound, for a non-repairer, for an enemy hull and onto a squad', () => {
    const sim = new Sim({ seed: 1, width: 24, height: 16, capacity: 8 });
    const eng = sim.addUnitType(units.demo_squad as unknown as UnitTypeJson);
    const lavi = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
    const e = sim.spawn(eng, 0, fx.from(4.5), fx.from(8.5));
    const own = sim.spawn(lavi, 0, fx.from(8.5), fx.from(8.5));
    const foe = sim.spawn(lavi, 1, fx.from(14.5), fx.from(8.5));
    sim.state.firepowerKilled[own] = 1;
    sim.state.firepowerKilled[foe] = 1;
    const w = simIntentWorld(sim, () => false);
    expect(w.canRepair?.(e, own)).toBe(true);
    expect(w.canRepair?.(own, own)).toBe(false); // a hull is no repairer
    expect(w.canRepair?.(e, foe)).toBe(false);
    expect(w.canRepair?.(own, e)).toBe(false);
    sim.state.firepowerKilled[own] = 0;
    expect(w.canRepair?.(e, own)).toBe(false);
  });
});
