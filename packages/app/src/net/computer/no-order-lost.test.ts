/**
 * GH-3156: every order the commander gives reaches the room before it decides again. The desk holds 12 queued commands and refuses the rest, and
 * the seat ignored the refusal: a big march sent one command per paced unit, the units left over never moved, were read as stuck, and drove in
 * alone. Every versus map and matchup the ladder offers, at Hard, over the opening `DECISIONS` decisions (where the whole force is ordered at once)
 * and, on the map that found it, over a whole game. Red on the code before the fix.
 */
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import { createCommander, type CommanderPolicy } from './commander';
import { commanderOptionsOf } from './level-behaviour';
import { OPEN_COMPUTER_CELLS } from './open-cells';
import { playMatch } from '../../../../../tools/src/backtest/computer-ladder-match';

/** Every unit id the commander ordered at one decision and no released command named before the next one, as `decision:id`. */
function lostOrders(map: string, mode: Parameters<typeof playMatch>[4], decisions: number, inner: CommanderPolicy = createCommander(commanderOptionsOf('hard'))): { lost: string[]; ordered: number } {
  let pending = new Set<number>();
  let asked = 0;
  let ordered = 0;
  const lost: string[] = [];
  const commander: CommanderPolicy = (view, ctx) => {
    for (const id of pending) if (view.units.some((u) => u.id === id)) lost.push(`${asked}:${id}`);
    const out = inner(view, ctx);
    asked++;
    pending = new Set(asked <= decisions ? out.commands.flatMap((c) => ('ids' in c ? [...c.ids] : [])) : []);
    ordered += pending.size;
    return out;
  };
  const released = (cmd: Command): void => { if ('ids' in cmd) for (const id of cmd.ids) pending.delete(id); };
  playMatch(map, 'hard', 'passive', 71_000, mode, released, undefined, { commander });
  return { lost, ordered };
}

describe('no order of the computer is lost at the desk (GH-3156)', () => {
  const cells = OPEN_COMPUTER_CELLS.flatMap((o) => o.winModes.map((winMode) => ({ map: o.map, matchup: o.matchup, winMode })));

  it.each(cells)('$map $matchup $winMode', ({ map, matchup, winMode }) => {
    const r = lostOrders(map, { matchup, winMode }, 12);
    expect(r.ordered).toBeGreaterThan(0);
    expect(r.lost).toEqual([]);
  }, 120_000);

  it('more orders than the desk holds wait their turn: twenty one-unit orders at one decision all reach the room before the next', () => {
    let first = true;
    const twenty: CommanderPolicy = (view) => {
      const ids = first ? view.units.slice(0, 20).map((u) => u.id) : [];
      first = false;
      const commands: Command[] = ids.map((id) => ({ kind: 'attackMove', ids: [id], x: view.enemyCamp[0] << 16, y: view.enemyCamp[1] << 16 }));
      return { commands, keep: new Set(view.units.map((u) => u.id)) };
    };
    const r = lostOrders('wadi_tarfan_l', { matchup: 'kdf', winMode: 'camp' }, 1, twenty);
    expect(r.ordered).toBe(20);
    expect(r.lost).toEqual([]);
  }, 120_000);

  it('a whole game on wadi_tarfan_l, the KDF human against the Sarim computer', () => {
    const r = lostOrders('wadi_tarfan_l', { matchup: 'kdf', winMode: 'camp' }, Infinity);
    expect(r.ordered).toBeGreaterThan(20);
    expect(r.lost).toEqual([]);
  }, 120_000);
});
