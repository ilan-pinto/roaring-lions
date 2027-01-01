import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Sim, TICKS_PER_SECOND } from '@lions/sim';
import { routExitFromEnv, routExitModeOf, routExitTally } from './rout-exit-env';
import { clearHouse } from './clear-house';

describe('the rout-exit environment switch (GH-3058)', () => {
  it('reads 1 and 2, and everything else is off', () => {
    expect([routExitModeOf('1'), routExitModeOf('2'), routExitModeOf(undefined), routExitModeOf('0'), routExitModeOf('true'), routExitModeOf('')]).toEqual([1, 2, 0, 0, 0, 0]);
  });
  it('an unset variable leaves a Sim exactly as it was (same hash after a run)', () => {
    const run = (v: string | undefined): number => {
      const sim = new Sim({ seed: 3, width: 16, height: 16, capacity: 8 });
      routExitFromEnv(sim, v);
      for (let k = 0; k < 2 * TICKS_PER_SECOND; k++) sim.tick();
      return sim.hash();
    };
    expect(run(undefined)).toBe(run('0'));
  });
  it('a world built through routExitFromEnv puts its broken men out and the tally counts them', () => {
    const before = routExitTally.left;
    const r = clearHouse([{ id: 'inf_squad', n: 1 }], 'sarim_rifles', 2, 'west', 0, 3000, 40, 8, true, (sim) => routExitFromEnv(sim, '1'));
    expect(r.out).toBe(200);
    expect(routExitTally.left - before).toBe(2); // both defenders
    const off = clearHouse([{ id: 'inf_squad', n: 1 }], 'sarim_rifles', 2, 'west', 0, 3000, 40, 8, true, (sim) => routExitFromEnv(sim, undefined));
    expect(off.out).toBeNull();
    expect(routExitTally.left - before).toBe(2); // switch off: nothing more
  });
  it('the two harnesses that the table is read from build their world through the switch (a read of the source: the measurement is void if either stops)', () => {
    for (const f of ['playtest-run.ts', 'versus-probe.ts']) {
      expect(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), f).toMatch(/routExitFromEnv\(sim\);/);
    }
  });
});
