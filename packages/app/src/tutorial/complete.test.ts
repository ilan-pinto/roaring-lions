// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryLedgerStore } from '../ledger-store';
import { finishTutorial } from './complete';

// Literal keys (oracles take literals): the claim marker and the tutorial flag.
const CLAIMING = 'lions.account.claiming';
const TUTORIAL_DONE = 'lions.tutorial.done';

function finish(store: ReturnType<typeof memoryLedgerStore>, completes: string | null = 'obj_tutorial') {
  const calls: string[] = [];
  const completed: string[] = [];
  finishTutorial({
    store,
    note: () => void calls.push('note'),
    completes: completes ?? undefined,
    completeObjective: (id) => void completed.push(id),
    end: () => void calls.push('end'),
  });
  return { calls, completed };
}

afterEach(() => vi.restoreAllMocks());

describe('the tutorial finishes when its flag write is refused (GH-2443)', () => {
  it('precondition: under the claim marker the guest store refuses the tutorial-done write', () => {
    const store = memoryLedgerStore({ [CLAIMING]: '1' });
    expect(() => store.setTutorialDone(true)).toThrow();
  });

  it('a refused write is logged, and the note, the objective and the take-down all run, once each', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = memoryLedgerStore({ [CLAIMING]: '1' });
    let out: ReturnType<typeof finish> | undefined;
    expect(() => (out = finish(store))).not.toThrow();
    expect(out?.calls).toEqual(['note', 'end']);
    expect(out?.completed).toEqual(['obj_tutorial']);
    expect(error).toHaveBeenCalledTimes(1);
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
  });

  it('a step list with no objective still takes the tutorial down under a refusal', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = finish(memoryLedgerStore({ [CLAIMING]: '1' }), null);
    expect(out.calls).toEqual(['note', 'end']);
    expect(out.completed).toEqual([]);
  });

  it('a write that lands stores the flag and logs nothing, as today', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = memoryLedgerStore();
    const out = finish(store);
    expect(store.raw(TUTORIAL_DONE)).not.toBeNull();
    expect(store.tutorialDone()).toBe(true);
    expect(out.calls).toEqual(['note', 'end']);
    expect(out.completed).toEqual(['obj_tutorial']);
    expect(error).not.toHaveBeenCalled();
  });
});
