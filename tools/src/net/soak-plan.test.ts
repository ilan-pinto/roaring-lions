import { describe, expect, it } from 'vitest';
import { FORFEIT_MS, SNAPSHOT_MAX_COMPRESSED_BYTES, SNAPSHOT_MAX_RAW_BYTES } from '@lions/net';
import {
  MASS_PER_SIDE, SOAK_BAR, SOAK_MAPS, defaultPlan, judgeRoom, judgeSoak, parseArgs, planOf, restoreFieldBudget,
  type Probe, type RelayReading, type RoomPlan, type RoomReading, type SeatReport,
} from './soak-plan';

// GH-1790: the parts of `pnpm net:soak` that need no room. The numbers are LITERALS from the design and the M0
// audit (GH-920, 25 Nov 2026): the 35-minute cap is 42,000 ticks on these three maps, the log cap 2,800,000
// characters, a snapshot 64 KiB gzip and 1 MiB raw, the restore budget 64 MiB at 5 bytes a cell (1,456 fields at
// 96x96, 2,097 at 80x80), FORFEIT_MS 60 s, and the design's heavy pair 120 orders a minute a seat.

const CAP = 42_000;

const seat = (n: 0 | 1, over: Partial<SeatReport> = {}): SeatReport => ({
  seat: n, width: 96, height: 96, tick: CAP, hash: 123456, result: 'side 0 won (time)', ending: 'over', status: 'closed', desyncs: 0,
  reconnects: { count: 0, lastOutageMs: null, lastReplayMs: null }, rejoin: null, drop: null, orders: 0, maxEntities: 300, capacity: 512,
  maxFlowFields: 300, cells: 9216, maxRaw: 430_000, maxGzip: 30_000, uploads: { encodes: 30, stored: 29, held: 0, recorded: 1, mismatch: 0, refused: 0, failed: 0 },
  rssMiB: 300, errors: [], ...over,
});

const relay = (over: Partial<RelayReading> = {}): RelayReading => ({
  rows: { total: 3000, batch: 2800, snapshot: 35, alarm: 100, state: 65 }, cmdChars: 1_000_000, commands: 8000, storedChars: 3_000_000,
  maxSnapshotGzip: 30_000, snapshotUploads: 34, wallSeconds: 2100, ...over,
});

const plan = (play: RoomPlan['play'], probe: Probe | null = null, map = 'milh_flats_l'): RoomPlan => ({ id: `${map}:${play}`, map, play, probe });
const room = (over: Partial<RoomReading> = {}): RoomReading => ({ plan: plan('heavy'), seats: [seat(0), seat(1)], relay: relay(), ...over });

describe('the default plan', () => {
  const p = defaultPlan();
  it('has nine rooms that run the whole cap, three on each of the three maps', () => {
    const cap = p.filter((r) => ['idle', 'heavy', 'mass-heavy'].includes(r.play) && r.probe?.expect !== 'forfeit');
    expect(cap).toHaveLength(9);
    for (const m of SOAK_MAPS) expect(cap.filter((r) => r.map === m).map((r) => r.play).sort()).toEqual(['heavy', 'idle', 'mass-heavy']);
    expect(SOAK_MAPS).toEqual(['milh_flats_l', 'wadi_tarfan_l', 'rujm_sawda']);
  });
  it('drops a seat for 5, 30 and 59 s two ways and for 61 s once, and the 61 s one is expected to forfeit', () => {
    const probes = p.flatMap((r) => (r.probe === null ? [] : [r.probe]));
    expect(probes.map((x) => `${x.kind}${x.dropMs / 1000}`).sort()).toEqual(['cut30', 'cut5', 'cut59', 'cut61', 'reload30', 'reload5', 'reload59']);
    for (const x of probes) expect(x.expect).toBe(x.dropMs < FORFEIT_MS ? 'resume' : 'forfeit');
    expect(probes.filter((x) => x.expect === 'forfeit')).toHaveLength(1);
  });
  it('puts every drop after a snapshot exists, so a reload has one to come back on (cadence 1,200 ticks)', () => {
    for (const x of p.flatMap((r) => (r.probe === null ? [] : [r.probe]))) if (x.kind === 'reload') expect(x.afterTick).toBeGreaterThan(1200);
  });
  it('has 150 living a side in a mass room', () => {
    expect(MASS_PER_SIDE).toBe(150);
  });
  it('ids are unique, so a verdict names its room', () => {
    expect(new Set(p.map((r) => r.id)).size).toBe(p.length);
  });
});

describe('planOf and parseArgs', () => {
  const a = (...argv: string[]) => {
    const r = parseArgs(argv, 4);
    if ('error' in r) throw new Error(r.error);
    return r;
  };
  it('a filter keeps the plan\'s order and --rooms cuts from the head', () => {
    expect(planOf(a('--maps=rujm_sawda', '--plays=idle,heavy')).map((r) => r.id)).toEqual(['rujm_sawda:idle', 'rujm_sawda:heavy+cut59s']);
    expect(planOf(a('--rooms=2')).map((r) => r.id)).toHaveLength(2);
  });
  it('--only keeps the rooms whose id holds the text, so the 61 s room can be run alone', () => {
    expect(planOf(a('--only=cut61')).map((r) => r.id)).toEqual(['wadi_tarfan_l:idle+cut61s']);
    expect(planOf(a('--only=mass-heavy')).map((r) => r.id)).toHaveLength(3);
    expect(planOf(a('--only=nothing-like-this'))).toEqual([]);
  });
  it('--no-probes drops the 61 s room and every suffix', () => {
    const ids = planOf(a('--no-probes')).map((r) => r.id);
    expect(ids).toHaveLength(defaultPlan().length - 1);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((i) => !i.includes('+'))).toBe(true);
  });
  it('refuses what it does not know', () => {
    expect(parseArgs(['--nope'], 4)).toEqual({ error: 'unknown option --nope' });
    expect(parseArgs(['--maps=tel_marum'], 4)).toMatchObject({ error: expect.stringContaining('--maps names') });
    expect(parseArgs(['--plays=sneak'], 4)).toMatchObject({ error: expect.stringContaining('--plays names') });
    expect(parseArgs(['--tick-ms=0'], 4)).toMatchObject({ error: expect.stringContaining('--tick-ms') });
    expect(parseArgs(['--hosts=x'], 4)).toMatchObject({ error: expect.stringContaining('--hosts') });
  });
  it('hosts default to three, or one less than the cores', () => {
    expect(a().hosts).toBe(3);
    expect((parseArgs([], 2) as { hosts: number }).hosts).toBe(1);
  });
});

describe('restoreFieldBudget: 64 MiB of fields at 5 bytes a cell', () => {
  it('is 1,456 at 96x96 and 2,097 at 80x80, the M0 audit\'s figures', () => {
    expect(restoreFieldBudget(9216)).toBe(1456);
    expect(restoreFieldBudget(6400)).toBe(2097);
  });
});

describe('judgeRoom: a room inside every cap passes, and each breach is named', () => {
  it('passes a heavy 35-minute room and counts it as a full-cap room', () => {
    const v = judgeRoom(room());
    expect(v.failures).toEqual([]);
    expect(v.fullCap).toBe(true);
    // every cap is stated with its margin
    const text = v.lines.join('\n');
    for (const needle of ['rows:', 'command-log characters', 'largest snapshot held', 'largest world encoded, raw', 'largest world encoded, gzip', 'lifetime spawns', 'flow-field pool high-water', 'desyncs: 0', 'margin']) expect(text).toContain(needle);
    expect(v.lines.find((l) => l.startsWith('lifetime spawns'))).toBe('lifetime spawns (entity slots used): 300 of 512 (58.6%), margin 212');
    expect(v.lines.find((l) => l.startsWith('command-log characters'))).toContain('1,000,000 of 2,800,000 (35.7%), margin 1,800,000');
  });

  const red = (r: RoomReading, text: string): void => {
    const v = judgeRoom(r);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' | ')).toContain(text);
  };

  it('a desync a seat saw, or the room ending desync', () => {
    red(room({ seats: [seat(0, { desyncs: 1 }), seat(1)] }), '1 desync(s) reported');
    red(room({ seats: [seat(0), seat(1, { ending: 'desync' })] }), 'the room ended desync');
  });
  it('two worlds that differ at the same tick', () => {
    red(room({ seats: [seat(0, { hash: 1 }), seat(1, { hash: 2 })] }), 'hashes differ at tick 42000');
  });
  it('seats that stop at different ticks', () => {
    red(room({ seats: [seat(0), seat(1, { tick: CAP - 20 })] }), 'ended at different ticks');
  });
  it('a room that stops short of its cap, or is decided before it', () => {
    red(room({ seats: [seat(0, { tick: 30_000 }), seat(1, { tick: 30_000 })] }), 'short of its cap 42000');
    red(room({ seats: [seat(0, { result: 'side 0 won (annihilation)' }), seat(1, { result: 'side 0 won (annihilation)' })] }), 'not a decision on time');
  });
  it('a room that ended void, forfeit or expired when it should not', () => {
    for (const e of ['void', 'forfeit', 'expired']) red(room({ seats: [seat(0, { ending: e }), seat(1)] }), `the room ended ${e}`);
  });
  it('a seat that reached no result', () => {
    red(room({ seats: [seat(0, { result: null }), seat(1)] }), 'a seat reached no result');
  });
  it('rows over the busy bound: 4,655 at 35 minutes', () => {
    red(room({ relay: relay({ rows: { total: 4656, batch: 4000, snapshot: 35, alarm: 500, state: 121 } }) }), 'rows 4656 exceed the busy bound 4655');
    expect(judgeRoom(room({ relay: relay({ rows: { total: 4655, batch: 4000, snapshot: 35, alarm: 500, state: 120 } }) })).ok).toBe(true);
  });
  it('rows are judged only in real time: a compressed clock reports them and says it did not judge', () => {
    const over = room({ relay: relay({ rows: { total: 9999, batch: 9000, snapshot: 35, alarm: 900, state: 64 } }) });
    expect(judgeRoom(over, null, true).failures.join()).toContain('rows 9999 exceed the busy bound');
    const c = judgeRoom(over, null, false);
    expect(c.failures).toEqual([]);
    expect(c.lines.join('\n')).toContain('rows are not judged');
  });
  it('command characters over 90% of the cap, and over the cap', () => {
    red(room({ relay: relay({ cmdChars: 2_520_001 }) }), 'over 90% of the cap 2800000');
    red(room({ relay: relay({ cmdChars: 2_800_001 }) }), 'exceed the cap 2800000');
    expect(judgeRoom(room({ relay: relay({ cmdChars: 2_520_000 }) })).ok).toBe(true);
  });
  it('a snapshot over 64 KiB gzip or 1 MiB raw', () => {
    red(room({ relay: relay({ maxSnapshotGzip: SNAPSHOT_MAX_COMPRESSED_BYTES + 1 }) }), 'a stored snapshot exceeded the compressed cap');
    red(room({ seats: [seat(0, { maxGzip: SNAPSHOT_MAX_COMPRESSED_BYTES + 1 }), seat(1)] }), 'gzip, over 65536');
    red(room({ seats: [seat(0, { maxRaw: SNAPSHOT_MAX_RAW_BYTES + 1 }), seat(1)] }), 'B raw, over 1048576');
    expect(judgeRoom(room({ seats: [seat(0, { maxRaw: SNAPSHOT_MAX_RAW_BYTES, maxGzip: SNAPSHOT_MAX_COMPRESSED_BYTES }), seat(1)] })).ok).toBe(true);
  });
  it('lifetime spawns past the capacity', () => {
    red(room({ seats: [seat(0, { maxEntities: 513 }), seat(1)] }), 'lifetime spawns 513 exceed the capacity 512');
  });
  it('a flow-field pool past what a snapshot restore allows', () => {
    red(room({ seats: [seat(0, { maxFlowFields: 1457 }), seat(1)] }), 'reached 1457, past the 1456');
    expect(judgeRoom(room({ seats: [seat(0, { maxFlowFields: 1456 }), seat(1)] })).ok).toBe(true);
  });
  it('a snapshot upload the room called a mismatch, or refused, or that failed', () => {
    const u = { encodes: 3, stored: 1, held: 0, recorded: 0, mismatch: 0, refused: 0, failed: 0 };
    red(room({ seats: [seat(0, { uploads: { ...u, mismatch: 1 } }), seat(1)] }), 'snapshot uploads: 1 mismatch');
    red(room({ seats: [seat(0), seat(1, { uploads: { ...u, refused: 2 } })] }), 'snapshot uploads: 0 mismatch, 2 refused');
    red(room({ seats: [seat(0), seat(1, { uploads: { ...u, failed: 1 } })] }), '1 failed');
  });
  it('a seat\'s own error', () => {
    red(room({ seats: [seat(0, { errors: ['the seat did not finish in 3960 s'] }), seat(1)] }), 'seat 0: the seat did not finish');
  });
});

describe('judgeRoom: the injected drops', () => {
  const cut = (s: number): Probe => ({ kind: 'cut', seat: 1, afterTick: 6000, dropMs: s * 1000, expect: s * 1000 < FORFEIT_MS ? 'resume' : 'forfeit' });
  const reload = (s: number): Probe => ({ kind: 'reload', seat: 1, afterTick: 12_000, dropMs: s * 1000, expect: 'resume' });
  const dropped = (awayMs: number, over: Partial<SeatReport> = {}): SeatReport => seat(1, { drop: { atTick: 6000, awayMs, backAtTick: 6040 }, reconnects: { count: 1, lastOutageMs: awayMs, lastReplayMs: 3 }, ...over });

  it('a 59 s cut that came back passes, with its margin to the forfeit stated', () => {
    const v = judgeRoom(room({ plan: plan('heavy', cut(59)), seats: [seat(0), dropped(59_100)] }));
    expect(v.failures).toEqual([]);
    expect(v.lines.find((l) => l.startsWith('cut 59 s'))).toContain('margin 0.90 s');
  });
  it('a drop that never happened, or a seat that never came back, fails', () => {
    expect(judgeRoom(room({ plan: plan('heavy', cut(5)), seats: [seat(0), seat(1)] })).failures).toContain('the injected drop never happened');
    expect(judgeRoom(room({ plan: plan('heavy', cut(5)), seats: [seat(0), seat(1, { drop: { atTick: 6000, awayMs: 5000, backAtTick: null }, reconnects: { count: 1, lastOutageMs: 5000, lastReplayMs: 1 } })] })).failures.join()).toContain('never came back');
    expect(judgeRoom(room({ plan: plan('heavy', cut(5)), seats: [seat(0), dropped(5000, { reconnects: { count: 0, lastOutageMs: null, lastReplayMs: null } })] })).failures.join()).toContain('the cut seat never reconnected');
  });
  it('a reload that fell back to a full replay is a failure; one that came back by snapshot passes', () => {
    const ok = judgeRoom(room({ plan: plan('mass-heavy', reload(30)), seats: [seat(0), dropped(30_400, { rejoin: 'snapshot from tick 12000 (restore 140 ms)' })] }));
    expect(ok.failures).toEqual([]);
    const bad = judgeRoom(room({ plan: plan('mass-heavy', reload(30)), seats: [seat(0), dropped(30_400, { rejoin: 'full replay (stale)' })] }));
    expect(bad.failures.join()).toContain('did not rejoin by snapshot');
  });
  it('a 61 s drop MUST forfeit the room: it is not a full-cap room, and a room that played on is a failure', () => {
    const short = relay({ rows: { total: 150, batch: 120, snapshot: 2, alarm: 20, state: 8 }, cmdChars: 0, commands: 0 });
    const forfeited = judgeRoom(room({ plan: plan('idle', cut(61)), relay: short, seats: [seat(0, { tick: 1500, result: 'side 0 won (forfeit)', ending: 'forfeit' }), seat(1, { tick: 1500, result: 'side 0 won (forfeit)', ending: 'forfeit' })] }));
    expect(forfeited.failures).toEqual([]);
    expect(forfeited.fullCap).toBe(false);
    const playedOn = judgeRoom(room({ plan: plan('idle', cut(61)), seats: [seat(0), seat(1)] }));
    expect(playedOn.failures.join()).toContain('did not forfeit the room');
  });
});

describe('judgeSoak: the bar is 8 rooms to the cap on 3 maps', () => {
  const full = (map: string, play: RoomPlan['play']): RoomReading => room({ plan: plan(play, null, map) });
  const nine = SOAK_MAPS.flatMap((m) => (['idle', 'heavy', 'mass-heavy'] as const).map((p) => full(m, p)));
  it('nine full-cap rooms on three maps meet it', () => {
    const v = judgeSoak(nine, { capTicks: null, claim: true });
    expect(v.failures).toEqual([]);
    expect(v.fullCapRooms).toBe(9);
    expect(v.fullCapMaps).toEqual([...SOAK_MAPS]);
    expect(SOAK_BAR).toEqual({ rooms: 8, maps: 3 });
  });
  it('seven rooms, or two maps, do not, when the run claims the bar', () => {
    expect(judgeSoak(nine.slice(0, 7), { capTicks: null, claim: true }).failures.join()).toContain('only 7 rooms ran to the cap, the bar is 8');
    const two = nine.filter((r) => r.plan.map !== 'rujm_sawda').concat(nine.filter((r) => r.plan.map === 'milh_flats_l'));
    expect(judgeSoak(two, { capTicks: null, claim: true }).failures.join()).toContain('cover 2 maps, the bar is 3');
  });
  it('a filtered run claims nothing and so does not fail for being small', () => {
    expect(judgeSoak(nine.slice(0, 2), { capTicks: null, claim: false }).failures).toEqual([]);
  });
  it('a room that failed is named in the soak verdict with its id', () => {
    const bad = [...nine];
    bad[4] = room({ plan: nine[4].plan, seats: [seat(0, { desyncs: 1 }), seat(1)] });
    const v = judgeSoak(bad, { capTicks: null, claim: true });
    expect(v.ok).toBe(false);
    expect(v.failures.some((f) => f.startsWith('wadi_tarfan_l:heavy: '))).toBe(true);
  });
});
