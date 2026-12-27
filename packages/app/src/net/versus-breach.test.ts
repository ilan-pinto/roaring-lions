import { describe, expect, it } from 'vitest';
import { sidesOfFactions, validateConfig, validateCommand, type MatchConfig } from '@lions/net';
import type { Command } from '@lions/sim';
import { seatWorldFor } from './frame-step';
import { VERSUS_BREACH_OPEN, breachOpenIn } from './versus-breach';

// GH-3031 slice 2: the one predicate behind the sender drop, the receiver gate and the worlds' `SimConfig.breach`.
describe('breachOpenIn', () => {
  it('the gate ships CLOSED: no fairness read has been run for a breach in a room', () => {
    expect(VERSUS_BREACH_OPEN).toBe(false);
  });
  it('a versus room follows the gate; single player and the sandbox room are open whatever it says', () => {
    expect(breachOpenIn('versus')).toBe(false);
    expect(breachOpenIn('versus', false)).toBe(false);
    expect(breachOpenIn('versus', true)).toBe(true);
    for (const mode of [undefined, null, 'sandbox'] as const) {
      expect(breachOpenIn(mode), String(mode)).toBe(true);
      expect(breachOpenIn(mode, false), String(mode)).toBe(true);
      expect(breachOpenIn(mode, true), String(mode)).toBe(true);
    }
  });
});

// GH-3031 slice 2, the receiver's two halves (sim-guard's read of this slice: with only the closed half tested, a receiver that
// dropped every breach in single player and in the sandbox room passed everything). Mutations: `breachAllowed` answering the
// gate alone (`() => versusBreachOpen`), true everywhere, or false everywhere.
describe('seatWorldFor: who may order a breach', () => {
  const sim = { entityCount: 4, width: 48, height: 48, structureCount: 2, tunnelCount: 0, deviceCount: 0, state: { side: [0, 0, 1, 1] }, tunnelOwner: () => -1 };
  const room = (mode: 'versus' | 'sandbox'): MatchConfig => {
    const sides = mode === 'versus' ? sidesOfFactions(['kdf', 'kdf']) : ([0, 0] as const);
    const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
    const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 1, map: 'tel_marum', mode, seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
    if (c === null) throw new Error('bad fixture');
    return c;
  };
  const breach: Command = { kind: 'demolish', ids: [0], structure: 1, mode: 'breach' };

  it('single player and the sandbox room take a breach whatever the versus gate says; a versus room follows the gate', () => {
    for (const gate of [undefined, false, true]) {
      for (const config of [null, room('sandbox')]) {
        const w = seatWorldFor(config, sim, undefined, 'kdf', gate);
        expect(w.breachAllowed?.(0), `${config?.mode} ${gate}`).toBe(true);
        expect(validateCommand(breach, 0, w), `${config?.mode} ${gate}`).toBe(true);
      }
    }
    const versus = room('versus');
    expect(seatWorldFor(versus, sim).breachAllowed?.(0)).toBe(false);
    expect(seatWorldFor(versus, sim).breachAllowed?.(1)).toBe(false);
    expect(validateCommand(breach, 0, seatWorldFor(versus, sim))).toBe(false);
    expect(validateCommand(breach, 0, seatWorldFor(versus, sim, undefined, 'kdf', false))).toBe(false);
    expect(validateCommand(breach, 0, seatWorldFor(versus, sim, undefined, 'kdf', true))).toBe(true);
    // The order is otherwise good in the versus room: its plain form passes, so the refusals above are the mode's.
    expect(validateCommand({ kind: 'demolish', ids: [0], structure: 1 }, 0, seatWorldFor(versus, sim))).toBe(true);
  });
});
