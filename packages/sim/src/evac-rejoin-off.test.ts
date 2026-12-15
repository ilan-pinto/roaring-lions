import { describe, expect, it, vi } from 'vitest';
import { EVAC_REJOIN_TICKS } from './tuning';
import { col, deliver, of, world } from '../../../tools/src/evac_rejoin_world';

// GH-1946 slice 1: the control for `evac-rejoin.test.ts`. EVAC_REJOIN_TICKS is mocked to 0, which is today's behaviour: a man a
// medic delivers to an evacuation point leaves alive, nobody gets him back. If the rule ignored the constant this file is red.
vi.mock('./tuning', async (importOriginal) => ({ ...(await importOriginal<typeof import('./tuning')>()), EVAC_REJOIN_TICKS: 0 }));

describe('EVAC_REJOIN_TICKS 0 is the behaviour before GH-1946', () => {
  it('the mock took (the control is the rule off)', () => {
    expect(EVAC_REJOIN_TICKS).toBe(0);
  });

  it('a friendly squad man is evacuated at delivery: GONE, woundEvacuated, his squad stays at 3 of 4 forever', () => {
    const w = world();
    const [squad, man] = w.down(3.5, 6.5);
    const run = deliver(w, man, 400);
    expect(of(run.evs, 'woundEvacuated').map((e) => [e.entity, e.carrier, e.side])).toEqual([[man, run.amb, 0]]);
    expect(of(run.evs, 'woundRejoined')).toEqual([]);
    expect([w.sim.state.alive[man], w.sim.state.woundState[man], col(w.sim, 'figuresUp')[squad], col(w.sim, 'scars')[squad]]).toEqual([0, 4, 3, 0]);
  });
});
