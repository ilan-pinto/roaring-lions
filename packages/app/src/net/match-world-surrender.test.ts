import { describe, expect, it } from 'vitest';
import { validateConfig, type MatchConfig } from '@lions/net';
import { buildMatchWorld } from './match-world';

// GH-18 B2, M5 (design GH-2794 §7, the lead's ruling of 20 Dec, Q6): surrender is OFF in every versus room, Skirmish
// included. Every kind of world `buildMatchWorld` makes -- a mirror room with no runtime, an economy room, a works-only
// room and a goals-only (win-mode) room -- leaves `surrenderLive` false, so nothing of it folds into `hash()`. The room
// hashes themselves are the pins `match-world.test.ts` and `field-works-room.test.ts` already hold, unmoved by B2.

function room(map: string, factions: ['kdf' | 'sarim', 'kdf' | 'sarim'], extra: Record<string, unknown> = {}): MatchConfig {
  const sides: [0 | 1, 0 | 1] = factions[0] === 'sarim' ? [1, 0] : [0, 1];
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({
    matchId: 'M', code: 'ABCDEF', seed: 1234, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' },
    hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0, ...extra,
  });
  if (c === null) throw new Error('bad fixture');
  return c;
}

describe('M5: surrender is off in every versus room', () => {
  for (const [label, config, hasRuntime] of [
    ['a mirror annihilation room (KDF v KDF)', room('tel_marum', ['kdf', 'kdf']), false],
    ['an economy room (KDF v Sarim)', room('tel_marum', ['kdf', 'sarim']), true],
    ['a works-only room (field works)', room('tel_marum', ['kdf', 'kdf'], { fieldWorks: true }), true],
    ['a goals-only room (win mode: flag)', room('wadi_tarfan', ['kdf', 'kdf'], { winMode: 'flag' }), true],
  ] as const) {
    it(`${label}: no surrender, before or after 200 ticks`, () => {
      const w = buildMatchWorld(config);
      expect(w.runtime !== null && w.runtime !== undefined, 'the fixture builds the room kind it names').toBe(hasRuntime);
      expect(w.sim.surrenderEnabled).toBe(false);
      for (let i = 0; i < 200; i++) w.sim.tick();
      expect(w.sim.surrenderEnabled).toBe(false);
    });
  }
});
