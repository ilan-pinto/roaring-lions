/**
 * GH-1389: a computer level reaches the game as the computer seat's `withhold`, a stated handicap on its placed force, and
 * through nothing else. Absent a level (and at a level that leaves nothing home) the config and the world are today's, byte
 * for byte; at a level, the computer's side spawns its force minus exactly what the level names, and the human's side is
 * untouched. The sim never learns a level exists.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPUTER_LEVEL_IDS, computerLevelOf, withholdOf } from '@lions/data';
import { validateConfig } from '@lions/net';
import { buildMatchWorld, matchTick } from '../match-world';
import { runFrames, seatWorldFor } from '../frame-step';
import { offlineConfig, offlineMatch, COMPUTER_SEAT, HUMAN_SEAT, type OfflineRequest } from '../offline-match';
import { VERSUS_KDF, VERSUS_SARIM_WADI_TARFAN, versusForceOf } from '../versus-force';

const REQ: OfflineRequest = { map: 'tel_marum', matchup: 'mirror', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 };
/** The human on KDF, the computer on SARIM: a camp cell the lobby opens (`open-cells.ts`). Lead ruling, 19 Nov 2026: the
 *  computer's level withholds Kornets here, never Lavis. */
const REQ_SARIM: OfflineRequest = { map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp', callsign: 'Ari', computerName: 'Basic computer', build: 'test+0', seed: 1234 };
/** The human on SARIM, the computer on KDF. */
const REQ_KDF_BOT: OfflineRequest = { ...REQ_SARIM, matchup: 'sarim' };

const typesOn = (w: ReturnType<typeof buildMatchWorld>, side: 0 | 1): string[] => {
  const byIdx = new Map<number, string>();
  for (const [id, idx] of w.typeOfBySide[side]) byIdx.set(idx, id);
  return w.bySide[side].map((e) => byIdx.get(w.sim.state.typeIdx[e]) ?? '?');
};

/** What a force fields against the computer: a KDF force has its medic team too, after it (GH-3508). */
const fielded = (force: readonly (readonly [string, ...unknown[]])[]): string[] => [...force.map(([u]) => u), ...(force === VERSUS_KDF ? ['inf_medic_squad'] : [])];

/** The world's hash after the computer has made its first decisions, both seats played through the shipped transport. */
function playedHash(req: OfflineRequest, ticks: number): number {
  const { transport, config } = offlineMatch(req);
  const w = buildMatchWorld(config);
  transport.attach(w);
  const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config, runTick: () => { matchTick(w); }, runtimeDigest: () => w.runtime?.digest() ?? 0 };
  while (w.sim.tickCount < ticks) if (runFrames(step, 4).ran === 0) break;
  return w.sim.hash();
}

describe('absent a level, the computer seat is today\'s, byte for byte', () => {
  it('versusForceOf with no withhold, or an empty one, is the very array', () => {
    expect(versusForceOf('kdf')).toBe(VERSUS_KDF);
    expect(versusForceOf('kdf', {})).toBe(VERSUS_KDF);
  });

  it.each([['mirror', REQ], ['computer on Sarim', REQ_SARIM], ['computer on KDF v a Sarim human', REQ_KDF_BOT]] as const)('the config names no withhold, and "hard" (which leaves nothing home) mints the identical config but for its name on the computer seat (GH-2202): %s', (_, req) => {
    const none = offlineConfig(req);
    expect(none.seats.some((s) => 'withhold' in s)).toBe(false);
    expect(withholdOf(computerLevelOf('hard'), 'kdf')).toEqual({});
    expect(withholdOf(computerLevelOf('hard'), 'sarim')).toEqual({});
    const hard = offlineConfig({ ...req, level: 'hard' });
    // GH-2202: the one difference is the level's name on the computer seat, so a replay of a Hard match says it was Hard.
    expect(hard.seats[1].level).toBe('hard');
    expect(none.seats.some((s) => 'level' in s)).toBe(false);
    const seat1: Record<string, unknown> = { ...hard.seats[1] };
    delete seat1.level;
    expect(JSON.stringify({ ...hard, seats: [hard.seats[0], seat1] })).toBe(JSON.stringify(none));
  });

  it('the world is identical at spawn, and the play is the same until a level behaves differently (GH-2059)', () => {
    const a = buildMatchWorld(offlineConfig(REQ));
    const b = buildMatchWorld(offlineConfig({ ...REQ, level: 'hard' }));
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(typesOn(a, 1)).toEqual(fielded(VERSUS_KDF));
    // Hard now scouts, retreats and takes the weakest contact first: its play departs from the no-level commander's after its first decisions.
    // Absent a level, the play is what it always was (`commanderOptionsOf(undefined)` is `{}`, pinned in computer-seat.test.ts).
    expect(playedHash({ ...REQ, level: 'hard' }, 260)).not.toBe(playedHash(REQ, 260));
  }, 120_000);

  it('the same on the Sarim cell: hard spawns the identical world, the whole Sarim force on the computer side', () => {
    const ca = offlineConfig(REQ_SARIM);
    const a = buildMatchWorld(ca);
    const b = buildMatchWorld(offlineConfig({ ...REQ_SARIM, level: 'hard' }));
    expect(b.sim.hash()).toBe(a.sim.hash());
    // The whole Sarim force of THIS map: wadi_tarfan has its own table since GH-2990 (the generic one without its last rocket battery).
    expect(typesOn(a, ca.seats[COMPUTER_SEAT].side)).toEqual(VERSUS_SARIM_WADI_TARFAN.map(([id]) => id));
    expect(VERSUS_SARIM_WADI_TARFAN).toHaveLength(25);
  }, 120_000);
});

describe('at a level, the computer fields its force minus exactly what the level names', () => {
  it.each(COMPUTER_LEVEL_IDS.filter((id) => Object.keys(withholdOf(computerLevelOf(id), 'kdf')).length > 0))('%s', (id) => {
    const config = offlineConfig({ ...REQ, level: id });
    const withhold = withholdOf(computerLevelOf(id), 'kdf');
    expect(config.seats[COMPUTER_SEAT].withhold).toEqual(withhold);
    expect(config.seats[HUMAN_SEAT].withhold).toBeUndefined();
    expect(validateConfig(JSON.parse(JSON.stringify(config)))).not.toBeNull();
    const w = buildMatchWorld(config);
    const computerSide = config.seats[COMPUTER_SEAT].side;
    const humanSide = config.seats[HUMAN_SEAT].side;
    // The human's force is the whole force.
    expect(typesOn(w, humanSide)).toEqual(fielded(VERSUS_KDF));
    // The computer's is the whole force less the named units, counted type by type.
    const count = (ids: readonly string[]): Record<string, number> => ids.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {});
    const want = count(fielded(VERSUS_KDF));
    for (const [u, n] of Object.entries(withhold)) want[u] = Math.max(0, (want[u] ?? 0) - n);
    for (const u of Object.keys(want)) if (want[u] === 0) delete want[u];
    expect(count(typesOn(w, computerSide))).toEqual(want);
    expect(w.bySide[computerSide].length).toBe(fielded(VERSUS_KDF).length - Object.values(withhold).reduce((a, b) => a + b, 0));
  });

  // The bot seat reads the withhold of the faction IT plays: Kornets as Sarim, Lavis as KDF, whatever the human plays.
  it.each([
    // Both requests are wadi_tarfan rooms, so Sarim's force is that map's own table (GH-2990).
    ['easy', 'the computer on Sarim', REQ_SARIM, VERSUS_SARIM_WADI_TARFAN, VERSUS_KDF, { atgm_cell: 8 }],
    ['medium', 'the computer on Sarim', REQ_SARIM, VERSUS_SARIM_WADI_TARFAN, VERSUS_KDF, { atgm_cell: 4 }],
    ['easy', 'the computer on KDF v a Sarim human', REQ_KDF_BOT, VERSUS_KDF, VERSUS_SARIM_WADI_TARFAN, { mbt_lavi: 2 }],
    ['medium', 'the computer on KDF v a Sarim human', REQ_KDF_BOT, VERSUS_KDF, VERSUS_SARIM_WADI_TARFAN, { mbt_lavi: 1 }],
  ] as const)('%s, %s', (id, _, req, botForce, humanForce, want) => {
    const config = offlineConfig({ ...req, level: id });
    expect(config.seats[COMPUTER_SEAT].withhold).toEqual(want);
    expect(config.seats[HUMAN_SEAT].withhold).toBeUndefined();
    expect(validateConfig(JSON.parse(JSON.stringify(config)))).not.toBeNull();
    const w = buildMatchWorld(config);
    expect(typesOn(w, config.seats[HUMAN_SEAT].side)).toEqual(fielded(humanForce));
    const [[unit, n]] = Object.entries(want);
    const bot = typesOn(w, config.seats[COMPUTER_SEAT].side);
    expect(bot.length).toBe(fielded(botForce).length - n);
    expect(bot.filter((u) => u === unit).length).toBe(botForce.filter(([u]) => u === unit).length - n);
    const botFaction = config.seats[COMPUTER_SEAT].faction;
    expect(bot).toEqual([...versusForceOf(botFaction, want, w.anchors).map(([u]) => u), ...(botFaction === 'kdf' ? ['inf_medic_squad'] : [])]);
  }, 120_000);

  it('withholds the LAST placements of a type and keeps every other placement in order', () => {
    const out = versusForceOf('kdf', { mbt_lavi: 1, inf_squad: 2 });
    expect(out).toEqual(VERSUS_KDF.filter((p, i) => !(p === VERSUS_KDF[1] || (p[0] === 'inf_squad' && i !== VERSUS_KDF.findIndex(([u]) => u === 'inf_squad')))));
    expect(versusForceOf('kdf', { mbt_lavi: 9 }).some(([u]) => u === 'mbt_lavi')).toBe(false);
    expect(versusForceOf('kdf', { atgm_cell: 3 })).toEqual(VERSUS_KDF);
  });
});

describe('the sim never learns a level exists', () => {
  it('no file in packages/sim/src names a level, a withhold or a difficulty of the computer', () => {
    const dir = join(__dirname, '..', '..', '..', '..', 'sim', 'src');
    const hits: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
      if (!e.isFile() || !e.name.endsWith('.ts')) continue;
      const text = readFileSync(join(e.parentPath, e.name), 'utf8');
      if (/withhold|computerLevel|ComputerLevel|computer_level/.test(text)) hits.push(e.name);
    }
    expect(hits).toEqual([]);
  });
});
