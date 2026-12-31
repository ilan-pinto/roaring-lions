// GH-3031 slice 2: which worlds take the player's breach. A mission's world does, wherever one is built (the app, the mission
// harness, the playtest run); a room's does not (`packages/app/src/net/versus-breach-room.test.ts`). The harness is asked by
// behaviour; `main.ts` and the playtest run, which no unit test can build, are held by their source text, as `room-pause.test.ts`
// holds `main.ts`'s order sink.
//
// Mutations: `breach:` taken out of `missionStage`'s `new Sim` (the squad never leaves its tile); the same line taken out of
// `main.ts`, `match-world.ts`, `playtest-run.ts` or the mission-replay test world, or its argument changed (the source pins).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fx, type Sim } from '@lions/sim';
import { missionStage } from './mission-harness';

const MISSION = 'beit_sahwan_1_recon';

/** A demolition squad four tiles from the first building of two tiles or more, in a mission's world with nobody else in it. */
function squadByAHouse(sim: Sim): { squad: number; house: number } {
  const st = sim.structures;
  const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < sim.width && y < sim.height && sim.blocked[y * sim.width + x] === 0;
  const type = sim.unitTypes.findIndex((t) => t.id === 'demo_squad');
  if (type < 0) throw new Error('no demo_squad type');
  for (let s = 0; s < sim.structureCount; s++) {
    if (st.alive[s] !== 1 || st.maxX[s] === st.minX[s]) continue;
    const cx = Math.floor(st.cx[s] / 65536);
    const cy = Math.floor(st.cy[s] / 65536);
    const spot = ([[st.minX[s] - 4, cy], [st.maxX[s] + 4, cy], [cx, st.minY[s] - 4], [cx, st.maxY[s] + 4]] as const).find(([x, y]) => open(x, y));
    if (spot !== undefined) return { squad: sim.spawn(type, 0, fx.from(spot[0] + 0.5), fx.from(spot[1] + 0.5)), house: s };
  }
  throw new Error('no building with an open tile four tiles off');
}

/** Whether the squad left its tile within 200 ticks of the order. */
function movedOn(order: (squad: number, house: number) => Parameters<Sim['queueCommand']>[0] | null): boolean {
  const { sim } = missionStage(MISSION);
  const { squad, house } = squadByAHouse(sim);
  const x0 = sim.state.posX[squad];
  const y0 = sim.state.posY[squad];
  const cmd = order(squad, house);
  if (cmd !== null) sim.queueCommand(cmd);
  for (let t = 0; t < 200; t++) sim.tick();
  return sim.state.posX[squad] !== x0 || sim.state.posY[squad] !== y0;
}

describe('a mission\'s world takes the player\'s breach (GH-3031 slice 2)', () => {
  it('the harness\'s world: left alone the squad stands; ordered to breach it walks to the wall', () => {
    expect(movedOn(() => null)).toBe(false); // the control: nothing else in this world moves it
    expect(movedOn((squad, house) => ({ kind: 'demolish', ids: [squad], structure: house, mode: 'breach' }))).toBe(true);
  });

  it('every place a played world is built hands the sim the one predicate', () => {
    const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
    const count = (src: string, needle: string): number => src.split(needle).length - 1;
    // A mission, Free play and a sandbox room: the room's mode decides, and a versus room's sim is not built on this line.
    expect(count(read('../../packages/app/src/main.ts'), 'humanHeld: seatRules(netConfig).humanHeld, breach: breachOpenIn(netConfig?.mode) })')).toBe(1);
    // A versus room and an offline skirmish: the same predicate on the room's own mode.
    expect(count(read('../../packages/app/src/net/match-world.ts'), 'humanHeld: seatRules(config).humanHeld, breach: breachOpenIn(config.mode) })')).toBe(1);
    // The two mission worlds the tools build, as the app builds a mission's.
    expect(count(read('./mission-harness.ts'), 'capacity, breach: breachOpenIn(undefined) })')).toBe(1);
    expect(count(read('./backtest/playtest-run.ts'), 'capacity: 256, breach: breachOpenIn(undefined) })')).toBe(1);
    // The mission-replay tests' stand-in for main.ts's mission world (sim-guard's read: it was still built closed).
    expect(count(read('../../packages/app/src/net/mission-game.test-helper.ts'), 'humanHeld: seatRules(null).humanHeld, breach: breachOpenIn(undefined) })')).toBe(1);
    // And nowhere in the app is the option written as a literal: the predicate is the only source.
    for (const rel of ['../../packages/app/src/main.ts', '../../packages/app/src/net/match-world.ts']) {
      expect(read(rel), rel).not.toMatch(/breach: (true|false)\b/);
    }
  });
});
