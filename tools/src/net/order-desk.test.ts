import { describe, expect, it } from 'vitest';
import { MAX_CMDS_PER_SEAT_PER_FRAME, cleanCommand } from '@lions/net';
import { CMD_BUDGET, MAX_PENDING_CMDS_PER_SEAT, STALL_BEHIND_TICKS } from '../../../packages/worker/src/match/room-core';
import { DESK_FLUSH_TICKS, DESK_LOST_AFTER_TICKS, DESK_MAX_QUEUE, OrderDesk } from './order-desk';
import type { Command } from '@lions/sim';

const halt = (id: number): Command => ({ kind: 'halt', ids: [id] });

describe('OrderDesk', () => {
  it('matches the room it feeds (constants pinned against room-core, not copied)', () => {
    expect(DESK_MAX_QUEUE).toBe(MAX_PENDING_CMDS_PER_SEAT);
    expect(DESK_LOST_AFTER_TICKS).toBe(STALL_BEHIND_TICKS);
    expect(MAX_CMDS_PER_SEAT_PER_FRAME * (20 / DESK_FLUSH_TICKS)).toBeLessThanOrEqual(CMD_BUDGET.perSecond);
  });
  it('100 orders in one second: 12 queued, the rest refused, 4 sent per flush, one flush per 20 ticks', () => {
    const sent: Command[] = [];
    let now = 0;
    const perTick = new Map<number, number>();
    const desk = new OrderDesk((c) => {
      sent.push(c);
      perTick.set(now, (perTick.get(now) ?? 0) + 1);
    });
    const results = Array.from({ length: 100 }, (_, i) => desk.submit(halt(i), 0));
    expect(results.filter((r) => 'error' in r).length).toBe(88);
    for (let t = 0; t < 60; t++) {
      now = t;
      desk.onTick(t);
    }
    expect(sent.length).toBe(12);
    expect([...perTick.entries()]).toEqual([[0, MAX_CMDS_PER_SEAT_PER_FRAME], [20, MAX_CMDS_PER_SEAT_PER_FRAME], [40, MAX_CMDS_PER_SEAT_PER_FRAME]]);
    const flushTicks = desk.records(12).map((r) => r.sentTick);
    expect(new Set(flushTicks)).toEqual(new Set([0, 20, 40]));
  });
  it('reports applied, dropped and lost', () => {
    const desk = new OrderDesk(() => {});
    const a = desk.submit(halt(1), 0) as { ref: number };
    const b = desk.submit(halt(2), 0) as { ref: number };
    const c = desk.submit(halt(3), 0) as { ref: number };
    desk.onTick(0);
    desk.onOwnCommands([{ cmd: halt(1), valid: true }, { cmd: halt(2), valid: false }], 3);
    for (let t = 1; t <= 41; t++) desk.onTick(t);
    const byRef = new Map(desk.records(10).map((r) => [r.ref, r.status]));
    expect([byRef.get(a.ref), byRef.get(b.ref), byRef.get(c.ref)]).toEqual(['applied', 'dropped', 'lost']);
  });
  it('two identical orders settle oldest first', () => {
    const desk = new OrderDesk(() => {});
    const a = desk.submit(halt(1), 0) as { ref: number };
    desk.onTick(0);
    const b = desk.submit(halt(1), 5) as { ref: number };
    desk.onTick(20);
    desk.onOwnCommands([{ cmd: halt(1), valid: true }], 21);
    const byRef = new Map(desk.records(10).map((r) => [r.ref, r.status]));
    expect([byRef.get(a.ref), byRef.get(b.ref)]).toEqual(['applied', 'sent']);
  });
  it('matches the room\'s cleaned echo: shuffled keys and repeated ids still settle applied; a malformed command is refused', () => {
    const sent: Command[] = [];
    const desk = new OrderDesk((c) => sent.push(c));
    // What a model may hand over: keys in any order, an id twice.
    const raw = { ids: [7, 7, 8], x: 5 * 65536, kind: 'move', y: 6 * 65536 } as unknown as Command;
    const a = desk.submit(raw, 0) as { ref: number };
    expect(desk.submit({ kind: 'halt', ids: [1.5] } as Command, 0)).toEqual({ error: 'invalid' });
    desk.onTick(0);
    // The room stamps `cleanCommand`'s output into the frame, and that is what comes back.
    const echo = cleanCommand(raw);
    expect(echo).not.toBeNull();
    expect(sent).toEqual([echo]);
    desk.onOwnCommands([{ cmd: echo as Command, valid: true }], 3);
    expect(desk.records(10).map((r) => [r.ref, r.status])).toEqual([[a.ref, 'applied']]);
  });
  // GH-3031 slice 2. Mutation: `cleanCommand` dropping `mode` (the desk would send, and settle, a plain demolition).
  it('GH-3031: a breach is sent WITH its mode and settles as the room rules on it: dropped in a closed room, never applied as a demolition', () => {
    const sent: Command[] = [];
    const desk = new OrderDesk((c) => sent.push(c));
    const raw = { mode: 'breach', structure: 3, ids: [7, 7], kind: 'demolish' } as unknown as Command;
    const a = desk.submit(raw, 0) as { ref: number };
    expect(desk.submit({ kind: 'demolish', ids: [7], structure: 3, mode: 'raze' } as unknown as Command, 0)).toEqual({ error: 'invalid' });
    desk.onTick(0);
    const breach: Command = { kind: 'demolish', ids: [7], structure: 3, mode: 'breach' };
    expect(sent).toEqual([breach]);
    expect(JSON.stringify(sent[0])).toBe('{"kind":"demolish","ids":[7],"structure":3,"mode":"breach"}');
    // A plain demolition's echo is NOT this order's: the desk matches by the cleaned JSON, mode included.
    desk.onOwnCommands([{ cmd: { kind: 'demolish', ids: [7], structure: 3 }, valid: true }], 2);
    expect(desk.records(10).map((r) => [r.ref, r.status])).toEqual([[a.ref, 'sent']]);
    // The closed room's verdict on the breach itself.
    desk.onOwnCommands([{ cmd: breach, valid: false, reason: 'refused by the room' }], 3);
    expect(desk.records(10).map((r) => [r.ref, r.status, r.reason])).toEqual([[a.ref, 'dropped', 'refused by the room']]);
  });
  it('a desk with no way to send (an advisor\'s) refuses every order, so its ledger never reports an order nobody sent', () => {
    const desk = new OrderDesk(null);
    expect(desk.submit(halt(1), 0)).toEqual({ error: 'not in this scope' });
    expect(desk.submit({ kind: 'halt', ids: 'x' } as unknown as Command, 0)).toEqual({ error: 'not in this scope' });
    for (let t = 0; t < 200; t++) desk.onTick(t);
    expect(desk.records(10)).toEqual([]);
  });
});
