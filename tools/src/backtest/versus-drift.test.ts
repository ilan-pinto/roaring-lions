// GH-2950: the drift check's list, its warning rule and its refusals. Every expected number is a literal worked out by hand or by an
// independent calculation (the Wilson bounds and the binomial rates below were computed outside this module), never read back from it.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACTION_MATCHUP_MAPS, VERSUS_FAIR_MAPS, WIN_MODE_FAIR_FACTION_CELLS } from '@lions/net';
import {
  EXTENDED_SEEDS,
  FIRST_SEEDS,
  SEED_FROM,
  main,
  controlsOf,
  judgeCell,
  mergeShards,
  needsMoreSeeds,
  offeredCells,
  playCells,
  playGame,
  pool,
  render,
  shardOf,
  wilson,
  type CellRows,
  type DriftFile,
  type DriftRow,
  type Players,
} from './versus-drift';

/** `n` games from the block's start: the first `west` won by end 0, then `draws` drawn, the rest won by end 1. */
const rows = (n: number, west: number, draws = 0): DriftRow[] =>
  Array.from({ length: n }, (_, i) => ({ n: SEED_FROM + i, w: i < west ? 0 : i < west + draws ? null : 1 }));

/** `rows(n, west, draws)` of a flag room, the first `goal` games decided by the flag. */
const flagRows = (n: number, west: number, goal: number, draws = 0): DriftRow[] => rows(n, west, draws).map((r, i) => ({ ...r, goal: i < goal }));

const keys = (): string[] => offeredCells().map((c) => c.key);

describe('the cells are the rooms the code offers', () => {
  it('reads every room kind: the mirror of each map, and KDF v Sarim in economy and camp rooms', () => {
    const k = keys();
    for (const map of ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l', 'long_crest']) {
      expect(k).toContain(`${map} mirror annihilation`);
    }
    for (const map of ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l']) for (const host of ['kdf', 'sarim']) expect(k).toContain(`${map} ${host} economy`);
    for (const map of ['wadi_tarfan', 'wadi_tarfan_l']) for (const host of ['kdf', 'sarim']) expect(k).toContain(`${map} ${host} camp`);
    expect(k).toContain('milh_flats mirror camp');
    expect(k).toContain('rujm_sawda mirror points');
    expect(k).toContain('wadi_tarfan mirror flag');
    expect(new Set(k).size).toBe(k.length);
  });

  it('leaves out the pairings no room can play (GH-2898 read four of them outside 60/40)', () => {
    const k = keys();
    for (const map of ['beit_sahwan_outskirts', 'milh_flats', 'milh_flats_l', 'rujm_sawda', 'long_crest']) {
      expect(k.filter((c) => c.startsWith(`${map} kdf `) || c.startsWith(`${map} sarim `))).toEqual([]);
    }
    expect(k.filter((c) => c.startsWith('tel_marum') && c.endsWith(' camp'))).toEqual([]);
  });

  it('a map or a pairing added to the lists joins by itself', () => {
    const fair = VERSUS_FAIR_MAPS as string[];
    const matchup = FACTION_MATCHUP_MAPS as string[];
    const camp = WIN_MODE_FAIR_FACTION_CELLS.camp as Record<string, readonly string[]>;
    const before = keys();
    try {
      fair.push('qarn_hadid');
      matchup.push('milh_flats');
      camp.milh_flats = ['sarim'];
      expect(keys().filter((c) => !before.includes(c)).sort()).toEqual(['milh_flats kdf economy', 'milh_flats sarim camp', 'milh_flats sarim economy', 'qarn_hadid mirror annihilation']);
    } finally {
      fair.pop();
      matchup.pop();
      delete camp.milh_flats;
    }
    expect(keys()).toEqual(before);
  });

  it('every cell goes to exactly one shard, and no shard is left with nothing', () => {
    const all = offeredCells();
    const shards = [0, 1, 2, 3].map((i) => shardOf(all, i, 4));
    expect(shards.flat().map((c) => c.key).sort()).toEqual(all.map((c) => c.key).sort());
    for (const s of shards) expect(s.length).toBeGreaterThan(0);
  });
});

describe('the warning rule', () => {
  it('the interval is the 95% Wilson interval', () => {
    // 58 of 100 and 0 of 10, from the closed form worked separately.
    expect(wilson(58, 100)[0]).toBeCloseTo(0.4821, 4);
    expect(wilson(58, 100)[1]).toBeCloseTo(0.672, 4);
    expect(wilson(0, 10)[0]).toBeCloseTo(0, 6);
    expect(wilson(0, 10)[1]).toBeCloseTo(0.2775, 4);
  });

  it('a lopsided cell warns, whichever end leads', () => {
    expect(judgeCell('x mirror annihilation', rows(960, 672))).toMatchObject({ state: 'warn', leader: 'west', share: 0.7 });
    expect(judgeCell('x mirror annihilation', rows(960, 288))).toMatchObject({ state: 'warn', leader: 'east', share: 0.7 });
  });

  it('names a KDF v Sarim cell by faction, whichever end hosts', () => {
    expect(judgeCell('x kdf economy', rows(960, 672)).leader).toBe('KDF');
    expect(judgeCell('x sarim economy', rows(960, 672)).leader).toBe('Sarim');
    expect(judgeCell('x sarim camp', rows(960, 288)).leader).toBe('KDF');
  });

  it('Beit Sahwan at 58% passes, and so does a point over 60 whose interval still holds 60', () => {
    expect(judgeCell('beit_sahwan_outskirts mirror annihilation', rows(960, 557)).state).toBe('ok');
    // 605 of 960 is 63.0% (59.9 to 66.0): over the bar by the point, not by the interval. 606 is 63.1% (60.02): the first that warns.
    expect(judgeCell('x mirror annihilation', rows(960, 605)).state).toBe('ok');
    expect(judgeCell('x mirror annihilation', rows(960, 606)).state).toBe('warn');
  });

  it('draws cannot hide a lopsided cell: the share is of the decided games', () => {
    // 480 west, 240 drawn, 240 east: 50% of all the games, 66.7% of the decided ones.
    expect(judgeCell('x mirror flag', rows(960, 480, 240).map((r) => ({ ...r, goal: false })))).toMatchObject({ state: 'warn', leader: 'west', decided: 720, draws: 240 });
  });

  it('a cell whose leader reads 58% or more in the first block is played on; a level one is not', () => {
    expect([FIRST_SEEDS, EXTENDED_SEEDS]).toEqual([192, 960]);
    expect(needsMoreSeeds(rows(192, 111))).toBe(false); // 57.8%
    expect(needsMoreSeeds(rows(192, 112))).toBe(true); // 58.3%
    expect(needsMoreSeeds(rows(192, 80))).toBe(true); // 58.3% to the other end
    expect(needsMoreSeeds(rows(192, 96))).toBe(false);
  });
});

describe('a flag room the flag does not decide is a plain fight (GH-3286)', () => {
  const key = 'wadi_tarfan mirror flag';
  /** `rows(n, west)` with the first `goal` games decided by the flag. */
  const cell = () => {
    const found = offeredCells().find((c) => c.key === key);
    if (found === undefined) throw new Error(`${key} is not offered`);
    return found;
  };
  const playedBy = (by: 'objective' | 'annihilation' | 'cap') => ({ play: vi.fn(), playMode: vi.fn(() => ({ winner: 0 as const, by, ticks: 1 })) });

  it('a game records whether the flag decided it', () => {
    expect(playGame(cell(), 2, playedBy('objective'))).toEqual({ n: 2, w: 0, goal: true });
    expect(playGame(cell(), 2, playedBy('annihilation'))).toEqual({ n: 2, w: 0, goal: false });
    expect(playGame(cell(), 2, playedBy('cap'))).toEqual({ n: 2, w: 0, goal: false });
  });

  it('a script that never goes for the flag gets its row named a plain fight', () => {
    const never = playedBy('annihilation');
    const games = Array.from({ length: FIRST_SEEDS }, (_, i) => playGame(cell(), SEED_FROM + i, never)).map((r, i): DriftRow => ({ ...r, w: i < 96 ? 0 : 1 }));
    const read = judgeCell(key, games);
    expect(read).toMatchObject({ state: 'ok', flagGames: 0, plain: true });
    const out = render([read], [], 'abc');
    expect(out).toContain('| wadi_tarfan mirror flag (plain fight) |');
    expect(out).toContain('wadi_tarfan mirror flag: the flag decided 0 of 192 games');
  });

  it('the bar is the probe\'s 70% of the games played: 135 of 192 is flag play and 134 is not', () => {
    expect(judgeCell(key, flagRows(192, 96, 135))).toMatchObject({ flagGames: 135, plain: false });
    expect(judgeCell(key, flagRows(192, 96, 134))).toMatchObject({ flagGames: 134, plain: true });
    // Drawn games count, as in the probe's own goal share: 130 of 192 played is 67.7%, though it is 75.6% of the 172 decided.
    expect(judgeCell(key, flagRows(192, 80, 130, 20))).toMatchObject({ decided: 172, plain: true });
    const out = render([judgeCell(key, flagRows(192, 96, 135))], [], 'abc');
    expect(out).not.toContain('plain fight');
  });

  it('a flag row that does not say how its games ended is not read', () => {
    expect(() => judgeCell(key, rows(192, 96))).toThrow(/how 192 of its games ended/);
  });

  it('no other room kind is named', () => {
    const read = judgeCell('wadi_tarfan mirror camp', rows(192, 96));
    expect(read).not.toHaveProperty('plain');
  });
});

describe('an empty or partial read fails', () => {
  const key = 'x mirror annihilation';
  it('no games, a missing game, a doubled game and a game outside the block', () => {
    expect(() => judgeCell(key, [])).toThrow(/0 games/);
    expect(() => judgeCell(key, rows(191, 90))).toThrow(/191 games/);
    const doubled = rows(192, 90);
    doubled[5] = { ...doubled[4] };
    expect(() => judgeCell(key, doubled)).toThrow(/seeds/);
    const outside = rows(192, 90);
    outside[191] = { n: 7, w: 0 };
    expect(() => judgeCell(key, outside)).toThrow(/seeds/);
  });

  it('a leaning first block that was never played on is a partial read, not a pass', () => {
    expect(() => judgeCell(key, rows(192, 130))).toThrow(/played on/);
  });

  it('a cell that decided under half its games says nothing about a share', () => {
    expect(() => judgeCell(key, rows(192, 48, 97))).toThrow(/decided 95 of 192/);
    expect(judgeCell(key, rows(192, 48, 96)).state).toBe('ok');
  });

  const cells = offeredCells().slice(0, 4);
  const fileOf = (part: typeof cells, build = 'abc'): DriftFile => ({ schema: 'versus-drift/1', build, seedFrom: SEED_FROM, cells: part.map((c): CellRows => ({ key: c.key, rows: rows(192, 96) })) });
  const wanted = cells.map((c) => c.key);

  it('the shards must hold every offered cell once, from one build', () => {
    expect(mergeShards([fileOf(cells.slice(0, 2)), fileOf(cells.slice(2))], wanted).map((c) => c.key)).toEqual(wanted);
    expect(() => mergeShards([], wanted)).toThrow(/no shard/);
    expect(mergeShards([fileOf(cells.slice(0, 3))], wanted).map((c) => c.unread)).toEqual([undefined, undefined, undefined, 'no part read it']);
    expect(() => mergeShards([fileOf(cells), fileOf(cells.slice(0, 1))], wanted)).toThrow(/twice/);
    expect(() => mergeShards([fileOf(cells.slice(0, 2)), fileOf(cells.slice(2), 'def')], wanted)).toThrow(/build/);
    expect(() => mergeShards([fileOf(cells)], wanted.slice(0, 3))).toThrow(/not offered/);
    expect(() => mergeShards([{ ...fileOf(cells), seedFrom: 5 }], wanted)).toThrow(/seed block/);
    expect(() => mergeShards([{ ...fileOf(cells), schema: 'versus-per-seed/1' as never }], wanted)).toThrow(/not a drift file/);
  });

  it('nothing offered is a failure too', () => {
    expect(() => mergeShards([fileOf([])], [])).toThrow(/no cell/);
  });
});

describe('the run', () => {
  it('plays the first block of every cell, and the rest only where it leans', async () => {
    const cells = offeredCells().slice(0, 2);
    const asked: [string, number, number][] = [];
    const read = await playCells(cells, 1, (key, from, count) => {
      asked.push([key, from, count]);
      return Promise.resolve(Array.from({ length: count }, (_, i): DriftRow => ({ n: from + i, w: key === cells[0].key ? 0 : ((i % 2) as 0 | 1) })));
    });
    const played = (key: string): number => asked.filter((a) => a[0] === key).reduce((s, a) => s + a[2], 0);
    expect([played(cells[0].key), played(cells[1].key)]).toEqual([960, 192]);
    expect(judgeCell(read[0].key, read[0].rows).state).toBe('warn');
    expect(judgeCell(read[1].key, read[1].rows).state).toBe('ok');
  });

  it('a chunk that comes back short fails the run', async () => {
    await expect(playCells(offeredCells().slice(0, 1), 1, (_k, from) => Promise.resolve([{ n: from, w: 0 }]))).rejects.toThrow(/came back with 1 of/);
  });

  it('opens the room of each kind, to its own cap', () => {
    const play = vi.fn(() => ({ winner: 0 as const, by: 'annihilation' as const, ticks: 1 }));
    const playMode = vi.fn(() => ({ winner: 1 as const, by: 'objective' as const, ticks: 1 }));
    const ask = (key: string): DriftRow => {
      const cell = offeredCells().find((c) => c.key === key);
      if (cell === undefined) throw new Error(`${key} is not offered`);
      return playGame(cell, 2, { play, playMode });
    };
    // Seed 2 of the probe is 1000 + 2 * 7919; caps are 25 minutes at 20 ticks a second, 35 on the large maps.
    ask('tel_marum mirror annihilation');
    expect(play).toHaveBeenLastCalledWith('tel_marum', ['kdf', 'kdf'], 16838, { airOnly: true, capTicks: 30000 });
    ask('wadi_tarfan_l sarim economy');
    expect(play).toHaveBeenLastCalledWith('wadi_tarfan_l', ['sarim', 'kdf'], 16838, { economy: true, capTicks: 42000 });
    expect(ask('wadi_tarfan sarim camp')).toEqual({ n: 2, w: 1 });
    expect(playMode).toHaveBeenLastCalledWith('wadi_tarfan', 'camp', 16838, { arr: ['sarim', 'kdf'], flagSetup: true });
  });

  it('plays the controls in the cell\'s own room', () => {
    const play = vi.fn(() => ({ winner: 0 as const, by: 'annihilation' as const, ticks: 900, econ: { built: [1, 1] as [number, number], purse: [0, 0] as [number, number] } }));
    const playMode = vi.fn(() => ({ winner: 0 as const, by: 'objective' as const, ticks: 900 }));
    const controls = (key: string): string[] => {
      const cell = offeredCells().find((c) => c.key === key);
      if (cell === undefined) throw new Error(`${key} is not offered`);
      play.mockClear();
      return controlsOf(cell, { play, playMode });
    };
    // A player whose west always wins fails the control that cuts the west.
    expect(controls('tel_marum mirror annihilation')).toHaveLength(1);
    expect(play.mock.calls.length).toBeGreaterThan(3);
    for (const c of play.mock.calls as unknown[][]) expect(c[3]).toMatchObject({ airOnly: true, capTicks: 30000 });
    expect(controls('wadi_tarfan_l kdf economy')).toHaveLength(1);
    for (const c of play.mock.calls as unknown[][]) expect(c[3]).toMatchObject({ economy: true, capTicks: 42000 });
    expect(controls('wadi_tarfan sarim camp')).toHaveLength(1);
    for (const c of playMode.mock.calls as unknown[][]) expect(c[3]).toMatchObject({ arr: ['sarim', 'kdf'], flagSetup: true });
  });

  it('plays a real economy room and a real camp room', () => {
    for (const key of ['wadi_tarfan sarim economy', 'wadi_tarfan sarim camp']) {
      const cell = offeredCells().find((c) => c.key === key);
      if (cell === undefined) throw new Error(`${key} is not offered`);
      expect([0, 1, null]).toContain(playGame(cell, SEED_FROM).w);
    }
  }, 60_000);
});

describe('the command line', () => {
  let dir = '';
  let log = vi.spyOn(console, 'log');
  const printed = (): string => log.mock.calls.flat().join('\n');
  /** Players that answer at once: every control passes and every game goes to alternate ends, unless told otherwise. */
  /** What a real part carries: a flag room's games say whether the flag decided them (GH-3286). */
  const saying = (key: string, got: DriftRow[]): DriftRow[] => (key.endsWith(' flag') ? got.map((r) => ({ goal: false, ...r })) : got);
  const stub = (over: { failures?: string[]; error?: string; w?: (key: string, n: number) => 0 | 1 | null } = {}) => (): Players => ({
    ask: (a) => Promise.resolve(over.error !== undefined ? { error: over.error } : 'check' in a ? { failures: over.failures ?? [], cpuMs: 1 } : { rows: saying(a.key, Array.from({ length: a.count }, (_, i): DriftRow => ({ n: a.from + i, w: over.w ? over.w(a.key, a.from + i) : ((i % 2) as 0 | 1) }))), cpuMs: 1 }),
    close: () => undefined,
  });
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'versus-drift-')); vi.stubEnv('GITHUB_STEP_SUMMARY', join(dir, 'summary.md')); vi.stubEnv('PROBE_BUILD', 'abc'); log = vi.spyOn(console, 'log').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });
  const part = (rowsOf: (key: string) => DriftRow[], keep = Infinity): void => {
    const file: DriftFile = { schema: 'versus-drift/1', build: 'abc', seedFrom: SEED_FROM, cells: offeredCells().slice(0, keep).map((c) => ({ key: c.key, rows: saying(c.key, rowsOf(c.key)) })) };
    mkdirSync(join(dir, 'part-0'), { recursive: true });
    writeFileSync(join(dir, 'part-0', 'part.json'), JSON.stringify(file));
  };

  it('a drifted cell is one warning line and exit 0', async () => {
    part((key) => (key === 'tel_marum kdf economy' ? rows(960, 672) : rows(192, 96)));
    expect(await main([`--merge=${dir}`])).toBe(0);
    const out = printed();
    expect(out).toContain('::warning title=Versus pairing outside 60/40::tel_marum kdf economy: KDF wins 70.0% of 960 decided games (95% range 67.0% to 72.8%)');
    expect(out.match(/::warning/g)).toHaveLength(1);
    const summary = readFileSync(join(dir, 'summary.md'), 'utf8');
    expect(summary).toContain('| tel_marum kdf economy | KDF | 70.0% | 67.0% to 72.8% | 960 | 0 | WARN |');
    expect(summary).not.toContain('::');
    expect(summary).toContain('No warning is not proof of balance: a room truly at 62% warns only about one time in four');
  });

  it('one cell that drew most of its games is UNREAD and exit 2, and hides no drifted one', async () => {
    part((key) => (key === 'tel_marum kdf economy' ? rows(960, 672) : key === 'wadi_tarfan mirror flag' ? flagRows(192, 40, 0, 110) : rows(192, 96)));
    expect(await main([`--merge=${dir}`])).toBe(2);
    expect(printed()).toContain('::warning title=Versus pairing outside 60/40::tel_marum kdf economy');
    expect(printed()).toContain('::error title=Versus drift could not read a cell::versus drift: wadi_tarfan mirror flag decided 82 of 192');
  });

  it('a part that never arrived leaves its rooms UNREAD and exit 2, and the drift in the others still warns', async () => {
    part((key) => (key === 'beit_sahwan_outskirts mirror annihilation' ? rows(960, 672) : rows(192, 96)), 5);
    expect(await main([`--merge=${dir}`])).toBe(2);
    expect(printed()).toMatch(/ 5 cells read, 1 outside 60\/40, \d\d UNREAD/);
    expect(printed()).toContain('::warning title=Versus pairing outside 60/40::beit_sahwan_outskirts mirror annihilation: west wins 70.0%');
    expect(printed()).toContain('UNREAD: versus drift: long_crest mirror annihilation: no part read it');
  });

  it('parts played on another build than this checkout are refused', async () => {
    part(() => rows(192, 96));
    vi.stubEnv('PROBE_BUILD', 'def');
    await expect(main([`--merge=${dir}`])).rejects.toThrow(/build abc and this checkout is def/);
  });

  it('plays the offered cells, and a probe that fails its self-check or throws reads nothing', async () => {
    expect(await main([], stub({ w: (key, n) => (key === 'long_crest mirror annihilation' ? 1 : ((n % 2) as 0 | 1)) }))).toBe(0);
    expect(printed()).toMatch(/\d+ cells read, 1 outside 60\/40, 0 UNREAD/);
    expect(printed()).toContain('long_crest mirror annihilation: east wins 100.0%');
    log.mockClear();
    expect(await main([], stub({ failures: ['side 0 should win'] }))).toBe(2);
    expect(printed()).toMatch(/ 0 cells read, 0 outside 60\/40, \d\d UNREAD/);
    expect(printed()).toContain("::error title=Versus drift could not read a cell::versus drift: tel_marum kdf economy: it failed the probe's self-check: side 0 should win");
    log.mockClear();
    expect(await main([], stub({ error: 'boom' }))).toBe(2);
    expect(printed()).toContain('UNREAD: versus drift: tel_marum kdf economy: its controls threw: boom');
  });

  it('a cell that fails its control or throws in a game hides no drift in the other parts', async () => {
    const players = stub({ w: (key, n) => (key === 'long_crest mirror annihilation' ? 1 : ((n % 2) as 0 | 1)) });
    const broken = (): Players => ({
      close: () => undefined,
      ask: (a) => 'check' in a && a.check === 'tel_marum kdf economy' ? Promise.resolve({ failures: ['cut end won'], cpuMs: 1 })
        : 'key' in a && a.key === 'wadi_tarfan mirror flag' && a.from > SEED_FROM + 24 ? Promise.resolve({ error: 'bad order' })
          : players().ask(a),
    });
    for (const i of [0, 1, 2]) expect(await main([`--shard=${i}/3`, `--out=${join(dir, `p${i}.json`)}`], broken)).toBe(0);
    expect(await main([`--merge=${dir}`])).toBe(2);
    const out = printed();
    expect(out).toContain('::warning title=Versus pairing outside 60/40::long_crest mirror annihilation: east wins 100.0%');
    expect(out).toContain('1 outside 60/40, 2 UNREAD');
    expect(out).toMatch(/UNREAD: versus drift: wadi_tarfan mirror flag: games 300\d\d\d to 300\d\d\d threw: bad order/);
  });

  it('a relative folder is read from the repo root, wherever the script was started', async () => {
    const ignored = fileURLToPath(new URL('../../../.superpowers/', import.meta.url));
    mkdirSync(ignored, { recursive: true });
    const made = mkdtempSync(join(ignored, 'versus-drift-test-'));
    const rel = `.superpowers/${basename(made)}`;
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    try {
      for (const i of [0, 1]) expect(await main([`--shard=${i}/2`, `--out=${rel}/p${i}.json`], stub())).toBe(0);
      expect(readdirSync(made).sort()).toEqual(['p0.json', 'p1.json']);
      expect(await main([`--merge=${rel}`])).toBe(0);
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
  });

  it('parts from a tree with uncommitted changes are refused', async () => {
    vi.stubEnv('PROBE_BUILD', 'abc+dirty');
    for (const i of [0, 1]) await main([`--shard=${i}/2`, `--out=${join(dir, `p${i}.json`)}`], stub());
    await expect(main([`--merge=${dir}`])).rejects.toThrow(/uncommitted/);
  });

  it('the script itself exits 2 on a refusal, and on a child flag given by hand', async () => {
    const tools = fileURLToPath(new URL('../../', import.meta.url));
    const run = (arg: string): Promise<number | null> => new Promise((done) => {
      spawn(process.execPath, ['--import', 'tsx', 'src/backtest/versus-drift.ts', arg], { cwd: tools, stdio: 'ignore', timeout: 30_000 }).on('exit', done);
    });
    expect(await Promise.all([run('--cells=no_such_map'), run('--serve')])).toEqual([2, 2]);
  }, 60_000);

  describe('the player processes', () => {
    /** A pool of one whose player is a script of our own. */
    const poolOf = (body: string, limitMs = 20_000): Players => {
      const script = join(dir, 'player.mjs');
      writeFileSync(script, body);
      return pool(1, script, limitMs);
    };
    const ask = { key: 'x', from: 0, count: 1 };
    it('answers in turn, one ask at a time', async () => {
      const p = poolOf('process.on("message", (a) => process.send({ rows: [{ n: a.from, w: 0 }], cpuMs: 1 }));');
      expect(await Promise.all([p.ask(ask), p.ask({ ...ask, from: 1 })])).toEqual([{ rows: [{ n: 0, w: 0 }], cpuMs: 1 }, { rows: [{ n: 1, w: 0 }], cpuMs: 1 }]);
      p.close();
    });
    it('a player that dies fails the ask it held, the one waiting and every later one', async () => {
      const p = poolOf('process.on("message", () => process.exit(3));');
      expect((await Promise.allSettled([p.ask(ask), p.ask(ask)])).map((x) => x.status)).toEqual(['rejected', 'rejected']);
      await expect(p.ask(ask)).rejects.toThrow(/exited 3/);
      p.close();
    });
    it('a player that never answers fails the ask instead of holding the run', async () => {
      const p = poolOf('process.on("message", () => undefined);', 300);
      await expect(p.ask(ask)).rejects.toThrow(/did not answer in 0.3 s/);
      p.close();
    });
  });

  it('writes its part, which the merge then reads, and a look at some cells says it is one', async () => {
    for (const i of [0, 1]) expect(await main([`--shard=${i}/2`, `--out=${join(dir, `p${i}.json`)}`], stub())).toBe(0);
    expect(printed()).toBe('');
    expect(await main([`--merge=${dir}`])).toBe(0);
    expect(printed()).toContain('0 outside 60/40, 0 UNREAD');
    log.mockClear();
    expect(await main(['--cells=long_crest'], stub())).toBe(0);
    expect(printed()).toMatch(/^A look at 1 of the \d+ offered cells, not the check/);
  });

  it('an empty folder and an unknown flag are refused', async () => {
    await expect(main([`--merge=${dir}`])).rejects.toThrow(/no shard/);
    await expect(main(['--seed=4'])).rejects.toThrow(/unknown argument/);
    await expect(main(['--cells=no_such_map'])).rejects.toThrow(/no cell/);
  });
});
