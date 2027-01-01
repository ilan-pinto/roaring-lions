// GH-1896 (the lead's ruling of 30 Nov 2026): in versus and computer-seat annihilation matches a side whose every living unit is an aircraft loses
// after a 1,200-tick grace, unless it fields a ground unit inside the window. The CHECK is `outcomeOf` (this package); the CLOCK is the sim's
// (`Sim.setAirOnlyRule`, its own tests in packages/sim/src/air-only-rule.test.ts). Campaign missions end on their objectives and never reach it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Frame, MatchTransport } from '@lions/net';
import { fx } from '@lions/sim';
import { runFrames, seatWorldFor } from './frame-step';
import { AIR_ONLY_GRACE_TICKS, buildMatchWorld, matchTick } from './match-world';
import { COMPUTER_SEAT, HUMAN_SEAT, offlineMatch, type OfflineRequest } from './offline-match';
import { decideOnHashTick, goalsOf, outcomeOf, productionOf, type LocalDecision, type OutcomeSim } from './outcome';

const TYPES = [
  { id: 'armed', weapons: [1], stepPerTick: 3000, isAir: false },
  { id: 'heli', weapons: [1], stepPerTick: 3000, isAir: true },
] as const;

/** One row per unit: [side, alive, typeIdx]; `lostAir` names the sides the sim says have lost by the aircraft-only rule. */
function fake(units: [number, number, number][], lostAir: (0 | 1)[] = []): OutcomeSim {
  return {
    entityCount: units.length,
    state: { side: Uint8Array.from(units.map((u) => u[0])), alive: Uint8Array.from(units.map((u) => u[1])), typeIdx: Uint16Array.from(units.map((u) => u[2])), mobilityKilled: new Uint8Array(units.length) },
    unitTypes: TYPES,
    airOnlyLost: (side) => lostAir.includes(side),
  };
}

describe('outcomeOf with the aircraft-only rule (the check)', () => {
  it('a side the sim says has lost by the rule loses although its aircraft are armed and alive: the other side wins by annihilation, cause air_only', () => {
    const sim = fake([[0, 1, 1], [1, 1, 0]], [0]);
    expect(outcomeOf(sim, 1300)).toEqual({ kind: 'won', side: 1, by: 'annihilation', cause: 'air_only' });
  });

  it('without the sim saying so the same board is ongoing: the armed aircraft keeps its side standing (today\'s rule, unchanged)', () => {
    expect(outcomeOf(fake([[0, 1, 1], [1, 1, 0]]), 1300)).toEqual({ kind: 'ongoing' });
    const noMethod: OutcomeSim = { ...fake([[0, 1, 1], [1, 1, 0]]), airOnlyLost: undefined };
    expect(outcomeOf(noMethod, 1300)).toEqual({ kind: 'ongoing' });
  });

  it('the aircraft side wins when the other side has nothing armed left, even if its own clock has run out by the hash tick (sim-guard Q2)', () => {
    // side 0: one armed heli, lost by the rule; side 1: its last armed unit has just died. Before this the pair read as a mutual draw.
    expect(outcomeOf(fake([[0, 1, 1], [1, 0, 0]], [0]), 1300)).toEqual({ kind: 'won', side: 0, by: 'annihilation' });
  });

  it('both sides lost to the rule on one tick is a mutual draw, and a side wiped the ordinary way is annihilation with no cause', () => {
    expect(outcomeOf(fake([[0, 1, 1], [1, 1, 1]], [0, 1]), 1300)).toEqual({ kind: 'draw', by: 'mutual' });
    expect(outcomeOf(fake([[0, 0, 0], [1, 1, 0]]), 1300)).toEqual({ kind: 'won', side: 1, by: 'annihilation' });
  });
});

const REQ: OfflineRequest = { map: 'milh_flats', matchup: 'mirror', callsign: 'Ari', computerName: 'Computer commander', build: 'test+0', seed: 1001 };

/** The battlefield's own loop, minus the DOM (as computer-seat.test.ts's `play`), with a hook on the world before the first tick. */
function play(req: OfflineRequest, prepare: (w: ReturnType<typeof buildMatchWorld>) => void, maxTicks: number): { result: LocalDecision['result'] | null; ticks: number } {
  const { transport, config } = offlineMatch(req);
  const world = buildMatchWorld(config);
  transport.attach(world);
  prepare(world);
  let decided: LocalDecision | null = null;
  const seen = transport as MatchTransport;
  const original = seen.take.bind(seen);
  seen.take = (max: number): Frame[] => original(max);
  const step = {
    transport, sim: world.sim, seatWorld: seatWorldFor(config, world.sim), config,
    runTick: () => { matchTick(world); },
    runtimeDigest: () => world.runtime?.digest() ?? 0,
    stopAfter: (tick: number): boolean => {
      decided = decideOnHashTick(decided, tick, config, world.sim, productionOf(world), goalsOf(world));
      return decided !== null;
    },
  };
  while (world.sim.tickCount < maxTicks && decided === null) if (runFrames(step, 4).ran === 0) break;
  return { result: (decided as LocalDecision | null)?.result ?? null, ticks: world.sim.tickCount };
}

/** The GH-1896 stall as a world, with no luck in it: the human's whole force dies at tick 0 and one `heli_peten` is put on the western edge; the
 *  computer keeps ONE armed ground unit, a `mortar_team`, which has nothing that can fire at an aircraft. Nothing can end the match but the cap. */
function leaveOnlyAHeli(w: ReturnType<typeof buildMatchWorld>): number {
  const sim = w.sim;
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.alive[i] !== 1) continue;
    const id = sim.unitTypes[sim.state.typeIdx[i]].id;
    if (sim.state.side[i] === HUMAN_SEAT || (sim.state.side[i] === COMPUTER_SIDE && id !== 'mortar_team')) sim.debugKill(i);
  }
  const heli = w.typeOf.get('heli_peten');
  if (heli === undefined) throw new Error('the KDF roster has no heli_peten');
  return sim.spawn(heli, HUMAN_SEAT, fx.from(2.5), fx.from(22.5));
}
/** The computer seat's side (seat 1 is side 1 in a mirror room). */
const COMPUTER_SIDE = 1;

describe('the constructed stall (GH-1896): a human left with only a heli_peten that the computer cannot shoot', () => {
  it('ends by the rule: the computer wins by annihilation, cause air_only, on the first hash tick at or after the 1,200-tick grace', () => {
    const run = play(REQ, (w) => { leaveOnlyAHeli(w); }, 6000);
    expect(run.result, `no result after ${run.ticks} ticks`).not.toBeNull();
    expect(run.result).toMatchObject({ kind: 'won', side: COMPUTER_SEAT, by: 'annihilation', cause: 'air_only' });
    expect(run.ticks).toBeGreaterThanOrEqual(AIR_ONLY_GRACE_TICKS);
    expect(run.ticks).toBeLessThanOrEqual(AIR_ONLY_GRACE_TICKS + 20);
  }, 300_000);

  it('a ground unit fielded inside the window does not lose: spawned at tick 600 and left alive, no result by the rule at 1,300 ticks', () => {
    const run = play(REQ, (w) => {
      leaveOnlyAHeli(w);
      const ground = w.typeOf.get('inf_squad');
      if (ground === undefined) throw new Error('the KDF roster has no inf_squad');
      const sim = w.sim;
      const real = sim.tick.bind(sim);
      sim.tick = () => {
        // The reinforcement arrives at tick 600, on the human's far corner, before the computer's force can reach it.
        if (sim.tickCount === 600) sim.spawn(ground, HUMAN_SEAT, fx.from(8.5), fx.from(9.5));
        return real();
      };
    }, 1300);
    expect(run.result?.kind === 'won' && run.result.by === 'annihilation' && (run.result as { cause?: string }).cause === 'air_only', 'the rule must not fire').toBe(false);
  }, 300_000);
});

describe('a ground unit fielded after the grace and before the read (GH-3316)', () => {
  // The force falls at tick 5, so the grace ends at tick 1,205 and the room next reads the outcome at 1,220.
  it('does not cancel the loss: the computer still wins by air_only on that hash tick', () => {
    const run = play(REQ, (w) => {
      const ground = w.typeOf.get('inf_squad');
      if (ground === undefined) throw new Error('the KDF roster has no inf_squad');
      const sim = w.sim;
      const real = sim.tick.bind(sim);
      sim.tick = () => {
        if (sim.tickCount === 5) leaveOnlyAHeli(w);
        if (sim.tickCount === 1210) sim.spawn(ground, HUMAN_SEAT, fx.from(8.5), fx.from(9.5));
        return real();
      };
    }, 1300);
    expect(run.result).toMatchObject({ kind: 'won', side: COMPUTER_SEAT, by: 'annihilation', cause: 'air_only' });
    expect(run.ticks).toBe(1220);
  }, 300_000);
});

describe('both clocks run out before one read, and one side reinforces after its own (GH-3316)', () => {
  // Side 0's grace ends at tick 1,205, side 1's at 1,212, the room reads at 1,220. Side 0's reinforcement used to hand it the match.
  it('is a mutual draw: the reinforcement does not undo side 0\u2019s loss', () => {
    const run = play(REQ, (w) => {
      const ground = w.typeOf.get('inf_squad');
      const air = w.typeOf.get('heli_peten');
      if (ground === undefined || air === undefined) throw new Error('the KDF roster has no inf_squad or heli_peten');
      const sim = w.sim;
      const real = sim.tick.bind(sim);
      sim.tick = () => {
        if (sim.tickCount === 5) leaveOnlyAHeli(w);
        if (sim.tickCount === 12) {
          sim.spawn(air, COMPUTER_SIDE, fx.from(29.5), fx.from(22.5));
          for (let i = 0; i < sim.entityCount; i++) {
            if (sim.state.alive[i] === 1 && sim.state.side[i] === COMPUTER_SIDE && sim.unitTypes[sim.state.typeIdx[i]].id !== 'heli_peten') sim.debugKill(i);
          }
        }
        if (sim.tickCount === 1210) sim.spawn(ground, HUMAN_SEAT, fx.from(8.5), fx.from(9.5));
        return real();
      };
    }, 1300);
    expect(run.result).toEqual({ kind: 'draw', by: 'mutual' });
    expect(run.ticks).toBe(1220);
  }, 300_000);
});

describe('what the rule applies to', () => {
  it('an annihilation room switches the rule on at 1,200 ticks and a win-mode room does not', () => {
    const { config } = offlineMatch(REQ);
    expect(buildMatchWorld(config).sim.airOnlyRule).toBe(1200);
    expect(AIR_ONLY_GRACE_TICKS).toBe(1200);
    const camp = offlineMatch({ ...REQ, map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' });
    expect(buildMatchWorld(camp.config).sim.airOnlyRule).toBe(0);
  });

  it('campaign missions are unchanged: nothing outside match-world.ts turns the rule on, so a mission world keeps it at 0', () => {
    // The one other caller is a tool, never a mission world: versus:probe plays the rule under --air-only (GH-2298).
    const repo = join(__dirname, '..', '..', '..', '..');
    const roots = [join(repo, 'packages'), join(repo, 'tools')];
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\.|test-helper/.test(name) && /\bsetAirOnlyRule\s*\(/.test(readFileSync(p, 'utf8'))) hits.push(relative(repo, p).split(sep).join('/'));
      }
    };
    for (const r of roots) walk(r);
    expect(hits.sort()).toEqual(['packages/app/src/net/match-world.ts', 'packages/sim/src/sim.ts', 'tools/src/backtest/versus-probe.ts']);
  });
});
