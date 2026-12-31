// GH-3031 slice 4: the armed Breach button's click. The lead approved every line below word for word on 23 Dec 2026;
// a line that drifts from the catalogue fails here.
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import { breachHoverLine, breachTeamSelected, resolveBreachOrder, type BreachTarget, type BreachWorld } from './breach';
import { applyIntent, type CommandSink } from './intents';
import { orderVerbOf } from '../telemetry/events';

/** Structure 3 stands on tile (10, 10); units 1 and 2 can breach, unit 7 cannot. */
const world = (target: BreachTarget): BreachWorld => ({
  structureAt: (x, y) => (Math.floor(x) === 10 && Math.floor(y) === 10 ? 3 : -1),
  canBreach: (i) => i === 1 || i === 2,
  targetOf: () => target,
});
const at = { x: 10.4, y: 10.6 };

describe('the armed Breach button: what the click means', () => {
  // Mutations: every id sent (the rifle squad walks to the wall too); the mode left off the intent (the house is
  // levelled); the marker dropped; the note's key swapped for a refusal's.
  it('sends the teams that can breach, and only them, to the enemy-held building, as a breach', () => {
    const res = resolveBreachOrder(world('enemy'), { ids: [1, 7, 2], ...at, open: true });
    expect(res.intents).toEqual([{ kind: 'demolish', ids: [1, 2], structure: 3, mode: 'breach' }]);
    expect(res.marker).toBe(true);
    expect(res.refused).toBe(false);
    expect(res.structure).toBe(3);
    expect(res.note).toEqual({ text: '<b>breach</b> — team moving to the wall', tone: 'info' });
  });

  // Mutations: a refusal that still sends the order; two lines swapped; a refusal with the order's marker.
  it.each([
    ['empty', '<b>nothing to breach</b> — no enemy inside'],
    ['unfit', "<b>can't breach that</b> — demolish it instead"],
    ['yours', '<b>that one is yours</b>'],
  ] as const)('refuses a building that is %s, with its own line, and sends nothing', (target, line) => {
    const res = resolveBreachOrder(world(target), { ids: [1, 2], ...at, open: true });
    expect(res.intents).toEqual([]);
    expect(res.marker).toBe(false);
    expect(res.refused).toBe(true);
    expect(res.structure).toBe(-1);
    expect(res.note).toEqual({ text: line, tone: 'mute' });
  });

  // Mutation: the room gate not asked (a closed room sends the order and the receiver drops it without a word).
  it('in a room that is closed to the breach it sends nothing and says so, even on an enemy-held building', () => {
    const res = resolveBreachOrder(world('enemy'), { ids: [1, 2], ...at, open: false });
    expect(res.intents).toEqual([]);
    expect(res.refused).toBe(true);
    expect(res.note).toEqual({ text: 'Breach is not open in versus matches yet', tone: 'mute' });
  });

  // Mutations: open ground treated as structure 0; a selection with no breacher sent anyway.
  it('open ground, or nobody left who can breach, is refused without a line', () => {
    const ground = resolveBreachOrder(world('enemy'), { ids: [1, 2], x: 4.5, y: 4.5, open: true });
    expect(ground).toEqual({ intents: [], marker: false, refused: true, structure: -1 });
    const nobody = resolveBreachOrder(world('enemy'), { ids: [7], ...at, open: true });
    expect(nobody).toEqual({ intents: [], marker: false, refused: true, structure: -1 });
  });
});

describe('an armed Breach button with nobody left to send', () => {
  // Mutations: `some` for `every` (a squad selected beside the team puts the mode down); the answer inverted.
  it('stays armed while anybody selected can breach, and not otherwise', () => {
    const w = world('enemy');
    expect(breachTeamSelected(w, [1])).toBe(true);
    expect(breachTeamSelected(w, [7, 2])).toBe(true);
    expect(breachTeamSelected(w, [7])).toBe(false);
    expect(breachTeamSelected(w, [])).toBe(false);
  });
});

describe('the breach intent on its way to the sim', () => {
  const sink = (): CommandSink & { out: Command[] } => {
    const out: Command[] = [];
    return { out, queueCommand: (c) => void out.push(c) };
  };

  // Mutation: `applyIntent` dropping the mode: the command is a plain demolish and the house comes down.
  it('queues a demolish that carries the breach mode, and a plain demolish carries none', () => {
    const s = sink();
    applyIntent(s, { kind: 'demolish', ids: [1, 2], structure: 3, mode: 'breach' }, { width: 48, height: 48 });
    applyIntent(s, { kind: 'demolish', ids: [1, 2], structure: 3 }, { width: 48, height: 48 });
    expect(s.out).toEqual([
      { kind: 'demolish', ids: [1, 2], structure: 3, mode: 'breach' },
      { kind: 'demolish', ids: [1, 2], structure: 3 },
    ]);
    expect('mode' in s.out[1]).toBe(false);
  });

  // Mutations: the breach counted under `demolish` (the stats page would report houses levelled that still stand); the
  // breach not counted at all (GH-3252).
  it('telemetry counts a demolition as a demolition and a breach as a breach', () => {
    expect(orderVerbOf({ kind: 'demolish', ids: [1], structure: 3 })).toBe('demolish');
    expect(orderVerbOf({ kind: 'demolish', ids: [1], structure: 3, mode: 'breach' })).toBe('breach');
  });
});

describe('the line beside the armed cursor', () => {
  // Mutations: the price dropped from the line; a free breach reading "Conduct −0".
  it('names the price of this building, and reads as the bare word when there is nothing to pay', () => {
    expect(breachHoverLine(2)).toBe('Breach · Conduct −2');
    expect(breachHoverLine(10)).toBe('Breach · Conduct −10');
    expect(breachHoverLine(0)).toBe('Breach');
  });
});
