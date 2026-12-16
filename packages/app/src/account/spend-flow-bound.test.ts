// GH-2493: one spend flow lives for the whole signed-in page (account/boot.ts), and its victory `answers` and per-op
// `watchers` maps used to gain an entry and a closure per won mission and never lose one. These drive the flow alone,
// with a sync handle and a store that answer nothing, and read the two maps through the test-only spendFlowSizes.
import { describe, expect, it } from 'vitest';
import type { AccountLedgerStore } from './account-store';
import type { VictoryAnswer } from './client';
import { ANSWERS_KEPT, spendFlow, spendFlowSizes, type SpendFlow } from './spend-flow';
import type { SyncHandle } from './sync';
import type { CoinLineState } from '../ui/debrief';

const store = { sync: { ops: () => [] } } as unknown as AccountLedgerStore;
const sync = { flush: () => Promise.resolve() } as unknown as SyncHandle;
const answer = (coins: number, free: number): VictoryAnswer => ({ coins, awards: [], wallet: { free } as VictoryAnswer['wallet'], campaign: null });
const opening: CoinLineState = { coins: 1, balance: 1, phase: 'provisional' };

function flowFor(): SpendFlow {
  const flow = spendFlow({ store, online: () => true });
  flow.attach(sync);
  return flow;
}

describe('spendFlow keeps its victory answers and watchers bounded (GH-2493)', () => {
  it('keeps 16 answers', () => {
    expect(ANSWERS_KEPT).toBe(16);
  });

  it('a retried op\'s answer moves to the newest end, so it outlives answers that landed after its first', () => {
    const flow = flowFor();
    flow.onVictory('retried', answer(3, 30));
    for (let i = 0; i < 15; i++) flow.onVictory(`mid-${i}`, answer(i, i));
    flow.onVictory('retried', answer(3, 30));
    flow.onVictory('last', answer(4, 40));
    const told: string[] = [];
    flow.coinLine('retried', opening).subscribe((s) => told.push(s.phase));
    expect(told).toEqual(['saved']);
    expect(spendFlowSizes(flow).answers).toBe(16);
  });

  it('100 answered victories, lines subscribed and left around some: both maps stay bounded, and end empty of watchers', () => {
    const flow = flowFor();
    const most = { answers: 0, watchers: 0 };
    for (let i = 0; i < 100; i++) {
      const id = `op-${i}`;
      const line = flow.coinLine(id, opening);
      const off = i % 3 === 0 ? line.subscribe(() => undefined) : null;
      if (i % 5 === 0) off?.(); // this one's last subscriber leaves before its answer
      flow.onVictory(id, answer(i, 1000 + i));
      off?.();
      const now = spendFlowSizes(flow);
      most.answers = Math.max(most.answers, now.answers);
      most.watchers = Math.max(most.watchers, now.watchers);
    }
    expect(most.answers).toBeLessThanOrEqual(16);
    expect(spendFlowSizes(flow)).toEqual({ answers: 16, watchers: 0 });
    expect(most.watchers).toBeLessThanOrEqual(2);
  });

  it('a live line still receives its own answer after 50 others land first', () => {
    const flow = flowFor();
    const seen: CoinLineState[] = [];
    flow.coinLine('mine', opening).subscribe((s) => seen.push(s));
    for (let i = 0; i < 50; i++) flow.onVictory(`other-${i}`, answer(i, i));
    flow.onVictory('mine', answer(120, 5120));
    expect(seen).toEqual([{ coins: 120, balance: 5120, phase: 'saved' }]);
    expect(spendFlowSizes(flow).watchers).toBe(0);
  });

  it('a line opened after its answer is told at once; one opened after its answer was evicted starts from its initial value', () => {
    const flow = flowFor();
    flow.onVictory('early', answer(7, 70));
    const told: string[] = [];
    flow.coinLine('early', opening).subscribe((s) => told.push(s.phase));
    expect(told).toEqual(['saved']);
    for (let i = 0; i < 16; i++) flow.onVictory(`later-${i}`, answer(i, i));
    const late = flow.coinLine('early', opening);
    const lateSeen: string[] = [];
    late.subscribe((s) => lateSeen.push(s.phase));
    expect(late.initial).toEqual(opening);
    expect(lateSeen).toEqual([]);
  });

  it('a line whose subscriber left before its answer, then came back, is told the answer on its return', () => {
    const flow = flowFor();
    const line = flow.coinLine('away', opening);
    const off = line.subscribe(() => undefined);
    off();
    expect(spendFlowSizes(flow).watchers).toBe(0);
    flow.onVictory('away', answer(9, 900));
    const back: CoinLineState[] = [];
    line.subscribe((s) => back.push(s));
    expect(back).toEqual([{ coins: 9, balance: 900, phase: 'saved' }]);
    expect(spendFlowSizes(flow).watchers).toBe(0);
  });

  it('an answer that lands before the first subscribe and is then evicted still reaches the line (the watcher made with it)', () => {
    const flow = flowFor();
    const line = flow.coinLine('quiet', opening);
    flow.onVictory('quiet', answer(5, 500));
    for (let i = 0; i < 16; i++) flow.onVictory(`after-${i}`, answer(i, i));
    const seen: CoinLineState[] = [];
    line.subscribe((s) => seen.push(s));
    expect(seen).toEqual([{ coins: 5, balance: 500, phase: 'saved' }]);
  });

  it('a subscriber returning after its answer was delivered and evicted holds no watcher', () => {
    const flow = flowFor();
    const line = flow.coinLine('done', opening);
    const off = line.subscribe(() => undefined);
    flow.onVictory('done', answer(6, 600));
    off();
    for (let i = 0; i < 16; i++) flow.onVictory(`after-${i}`, answer(i, i));
    const seen: string[] = [];
    line.subscribe((s) => seen.push(s.phase));
    expect(seen).toEqual(['saved']);
    expect(spendFlowSizes(flow).watchers).toBe(0);
  });
});
