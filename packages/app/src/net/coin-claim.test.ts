// GH-317 gate G-V1, kept by GH-2045: coin-bought units and tiers never reach a versus room. The old room that could carry
// them (the brigade kit) is gone, so the gate is now a plain fact about the wire and the world: a coin-only account's create
// and join send nothing of it, a config that names a kit or a bought tier is refused, and a standard room replays to
// the hashes it had before the room kind was removed (literals recorded on origin/dev, `5147ce2`'s successor, before the removal).
import { describe, expect, it } from 'vitest';
import { sidesOfFactions, validateConfig, type MatchConfig } from '@lions/net';
import { accountView } from '../account-view';
import { memoryLedgerStore } from '../ledger-store';
import { emptyRoar } from '../roar-wallet';
import { openRoom, type OpenDeps } from './connect';
import { buildMatchWorld, matchTick } from './match-world';

/** An account that earned nothing and bought a unit and two tiers with coins. */
function coinOnly() {
  const store = memoryLedgerStore();
  store.writeRoar({
    ...emptyRoar(),
    coins: { free: 40, paid: 0 },
    entitlements: { units: { apc_kipod: { free: true } }, upgrades: { mbt_lavi: { armour: { tier: 2, paidTiers: 0 } } } },
  });
  return store;
}

describe('G-V1: a coin-only account in a versus room', () => {
  it('the fixture is real: single-player sees the coin kit', () => {
    const sp = accountView(coinOnly());
    expect(sp.ownedTiers).toEqual({ mbt_lavi: { armour: 2 } });
    expect(sp.boughtUnits.has('apc_kipod')).toBe(true);
  });

  const answering = () => {
    const calls: Record<string, unknown>[] = [];
    const f = (async (_url: string, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  const deps = (f: typeof fetch): OpenDeps => ({
    fetch: f,
    origin: 'http://x',
    openSocket: () => ({ send() {}, close() {}, onopen: null, onmessage: null, onclose: null }) as never,
    store: { getItem: () => 'pid', setItem: () => {} },
    session: { getItem: () => null, setItem: () => {} },
  });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('a create and a join send no kit, tiers, picks, specials or units, whatever the account owns', async () => {
    for (const req of [{ kind: 'create' as const, map: 'tel_marum', callsign: 'Ari' }, { kind: 'join' as const, code: 'ABCDEF', callsign: 'Ari' }]) {
      const { f, calls } = answering();
      void openRoom(req, 'b', deps(f)).catch(() => {});
      await tick();
      expect(calls).toHaveLength(1);
      expect(Object.keys(calls[0]).filter((k) => ['kit', 'tiers', 'picks', 'unlocks', 'units', 'boughtUnits', 'specials'].includes(k)), req.kind).toEqual([]);
    }
  });

  /** A versus config whose seats carry `extra` on top of the standard seat. */
  function room(extra: Record<string, unknown>, factions: ['kdf' | 'sarim', 'kdf' | 'sarim'] = ['kdf', 'kdf'], map = 'tel_marum', winMode?: string): MatchConfig | null {
    const sides = sidesOfFactions(factions);
    const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human', ...extra });
    return validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 1234, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0, ...(winMode ? { winMode } : {}) });
  }

  it('a config that names the brigade kit, a bought tier, a branch pick or a Store special is refused before any world is built from it', () => {
    const claim = accountView(coinOnly()).ownedTiers;
    expect(room({})).not.toBeNull();
    expect(room({ kit: 'brigade', tiers: claim })).toBeNull();
    expect(room({ tiers: claim })).toBeNull();
    expect(room({ picks: { mbt_lavi: { firepower: 2 } } })).toBeNull();
    expect(room({ unlocks: ['demo_tzav'] })).toBeNull();
  });

  // Literals recorded by running this same world on origin/dev BEFORE the brigade room was removed (tick 0, then 300 ticks of
  // an idle room): the standard room is the room it was, byte for byte. An oracle takes literals, never the code's own output.
  // Re-read for GH-1889 T3 (turret traverse): every room fields Lavis, whose turret column folds into hash() from tick 0, so all twelve
  // moved, idle room or not; the T2 branch (dev) reads the old ones. Were, in row order, (2332184991, 546846075), (3811230471, 1057606393),
  // (2837525470, 1746508014), (2988762410, 2932931478), (4135369040, 3795790516), (1200664289, 337093325).
  // With the fold disabled (`if (this.turretLive)` -> `if (false)` in `hash()`) all twelve old values read back (watched): no Lavi engages
  // in these windows, so the fold alone moved them.
  const BEFORE: [string, ['kdf' | 'sarim', 'kdf' | 'sarim'], string | undefined, number, number][] = [
    ['tel_marum', ['kdf', 'kdf'], undefined, 4221626754, 444532758],
    ['tel_marum', ['kdf', 'sarim'], undefined, 1458465130, 3825943920],
    ['tel_marum', ['sarim', 'kdf'], undefined, 4170613205, 869561669],
    ['wadi_tarfan', ['kdf', 'kdf'], 'points', 508659641, 3840975277],
    ['milh_flats', ['kdf', 'kdf'], 'flag', 3483125115, 3740438823],
    ['wadi_tarfan', ['kdf', 'kdf'], undefined, 2455962840, 3629980908],
  ];
  for (const [map, factions, mode, t0, t300] of BEFORE) {
    it(`a standard room replays to the same state hash as before: ${map} ${factions.join('-')} ${mode ?? 'annihilation'}`, () => {
      const c = room({}, factions, map, mode);
      if (c === null) throw new Error('bad fixture');
      const w = buildMatchWorld(c);
      expect(w.sim.hash() >>> 0).toBe(t0);
      for (let i = 0; i < 300; i++) matchTick(w);
      expect(w.sim.hash() >>> 0).toBe(t300);
    });
  }
});
