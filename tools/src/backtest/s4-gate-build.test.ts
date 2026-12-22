// T0 of the turret-traverse design (GH-1889, docs/superpowers/specs/2026-12-01-turret-traverse-design.md section 5.3):
// the S4 gate's second mode, `--arm=build`, which judges two BUILDS of the sim played on the same seeds with no
// formation in either file, under the same bars (D11). Every expectation is a literal written by hand; nothing but
// the code under test is imported. Falsification 7 of the design is run in the commit message: two files of one
// build are refused, two builds with a 10-point shift trip, and the mutations (the build guard skipped, the
// no-formation guard skipped) turn these red.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildStamp } from './build-stamp';
import { NO_OVERRIDES, PER_SEED_SCHEMA, parsePerSeed, perSeedFileOf, type PerSeedFile, type PerSeedOverrides, type PerSeedRow } from './per-seed';
import { gate, main, type GateInput } from './s4-gate';

/** `n` games for end 0: it wins `base` of them in the old build and `arm` in the new one; the first `min` are won by it in
 *  both, so `toward = arm - both` and `away = base - both` (the larger side is the shift). Draws are no one's. */
function games(n: number, from: number, wins: number): PerSeedRow[] {
  return Array.from({ length: n }, (_, i) => ({
    n: from + i, seed: 1000 + 7919 * (from + i), winner: (i < wins ? 0 : 1) as 0 | 1, by: 'annihilation' as const, ticks: 1000 + i,
  }));
}

const KEY = 'tel_marum kdf/kdf placed';
const file = (rows: PerSeedRow[], build: string | undefined, over: Partial<PerSeedFile> = {}, key = KEY): PerSeedFile => ({
  schema: PER_SEED_SCHEMA, seedFrom: rows[0]?.n ?? 0, seeds: rows.length, rules: 'room', capSeconds: 600, formation: null,
  ...(build === undefined ? {} : { build }),
  cells: [{ key, map: 'tel_marum', arr: 'kdf/kdf', world: 'placed', rows }], ...over,
});
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

/** A set-A pairing of two builds: end 0 wins `base` of 100 in the old build and `arm` in the new. */
function input(base: number, arm: number, over: { oldBuild?: string; newBuild?: string | undefined; armFormation?: PerSeedFile['formation'] } = {}): GateInput {
  const newBuild = 'newBuild' in over ? over.newBuild : NEW;
  return {
    kind: 'both', mode: 'build',
    baseA: [{ name: 'old.json', file: file(games(100, 0, base), over.oldBuild ?? OLD) }],
    armA: [{ name: 'new.json', file: file(games(100, 0, arm), newBuild, over.armFormation === undefined ? {} : { formation: over.armFormation }) }],
  };
}

describe('the build stamp', () => {
  it('is the commit id git reports, and carries +dirty when the sim tree has uncommitted changes', () => {
    expect(buildStamp({}, (args) => (args[0] === 'rev-parse' ? `${OLD}\n` : ''))).toBe(OLD);
    expect(buildStamp({}, (args) => (args[0] === 'rev-parse' ? `${OLD}\n` : ' M packages/sim/src/sim.ts\n'))).toBe(`${OLD}+dirty`);
  });
  it('PROBE_BUILD names it outright, and an empty one is refused', () => {
    expect(buildStamp({ PROBE_BUILD: 'abc123' }, () => { throw new Error('git must not be asked'); })).toBe('abc123');
    expect(() => buildStamp({ PROBE_BUILD: '' }, () => OLD)).toThrow(/PROBE_BUILD/);
  });
  it('throws when git cannot say, so a file is never stamped with a guess', () => {
    expect(() => buildStamp({}, () => { throw new Error('not a git repository'); })).toThrow(/build stamp/);
    expect(() => buildStamp({}, () => '\n')).toThrow(/build stamp/);
  });
});

describe('the per-seed file carries the build', () => {
  const rows = games(4, 0, 2);
  it('perSeedFileOf writes the stamp, and the parser reads it back', () => {
    const f = perSeedFileOf({ seedFrom: 0, seeds: 4, rules: 'room', capSeconds: 600, formation: null, overrides: NO_OVERRIDES, cells: file(rows, undefined).cells }, OLD);
    expect(f.build).toBe(OLD);
    const back = parsePerSeed(JSON.parse(JSON.stringify(f)) as unknown, 'x.json');
    expect(back.faults).toEqual([]);
    expect(back.file.build).toBe(OLD);
    // GH-2294: the overrides ride along, and "none" is four literal nulls.
    expect(back.file.overrides).toEqual({ start: null, popCap: null, rateScalePercent: null, rescueBuy: null });
  });
  it('a file with no build still parses (every file before T0), and an empty or non-string one is a fault', () => {
    expect(parsePerSeed(JSON.parse(JSON.stringify(file(rows, undefined))) as unknown, 'old.json')).toMatchObject({ faults: [] });
    expect(parsePerSeed({ ...file(rows, undefined), build: '' }, 'e.json').faults.join('\n')).toContain('build');
    expect(parsePerSeed({ ...file(rows, undefined), build: 7 }, 'n.json').faults.join('\n')).toContain('build');
  });
});

describe('the probe stamps what it writes', () => {
  // A TEXT pin, disclosed as one: the probe plays full games and is not run here. It fails if the writer stops going
  // through `perSeedFileOf` with the build stamp, which is the only way a probe file could lose its `build`.
  const src = readFileSync(join(__dirname, 'versus-probe.ts'), 'utf8');
  it('writes its per-seed file through perSeedFileOf, with buildStamp()', () => {
    expect(src).toMatch(/perSeedFileOf\(\{[\s\S]*?\}, buildStamp\(\)\)/);
  });
});

describe('the build arm of the gate', () => {
  it('is not vacuous: two builds that play the same share pass', () => {
    const r = gate(input(50, 50));
    expect(r.faults).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.lines.join('\n')).toContain('1 PASS');
  });
  it('refuses two files of ONE build, naming it', () => {
    const r = gate(input(50, 50, { newBuild: OLD }));
    expect(r.code).toBe(2);
    expect(r.faults.join('\n')).toMatch(/same build/);
    expect(r.reports).toEqual([]);
  });
  it('trips on a 10-point shift from a baseline already at the bar (60 -> 70), the S4 bars unchanged', () => {
    const r = gate(input(60, 70));
    expect(r.faults).toEqual([]);
    expect(r.code).toBe(1);
    expect(r.reports[0].verdict).toBe('TRIP');
  });
  it('reads the same bars as the formation arm: 55 passes, 56 is a RERUN (exit 3), 66 with a base at 50 trips', () => {
    expect(gate(input(50, 55)).code).toBe(0);
    expect(gate(input(50, 56)).code).toBe(3);
    expect(gate(input(50, 66)).code).toBe(1);
  });
  it('reads the LEADING end, so a build that flips a cell the other way trips just the same', () => {
    // End 1 now wins 70 of 100 in the new build where it won 40 in the old: S = 70 > 65 and the base 40 is not outside.
    const r = gate(input(60, 30));
    expect(r.reports[0].end).toBe(1);
    expect(r.code).toBe(1);
  });
  it('refuses a file with no build stamp (it was played before T0), naming the file', () => {
    const r = gate(input(50, 50, { newBuild: undefined }));
    expect(r.code).toBe(2);
    expect(r.faults.join('\n')).toMatch(/new\.json.*no build stamp/);
  });
  it('refuses a file played under a formation: the arm of this mode is the build alone', () => {
    const r = gate(input(50, 50, { armFormation: { id: 'attack', ends: [true, true] } }));
    expect(r.code).toBe(2);
    expect(r.faults.join('\n')).toMatch(/formation/);
  });
  it('keeps every other guard: different seeds, a different cap, and a set B that overlaps A', () => {
    const seeds = input(50, 50);
    seeds.armA[0].file.cells[0].rows = seeds.armA[0].file.cells[0].rows.map((r) => ({ ...r, seed: r.seed + 1 }));
    expect(gate(seeds).code).toBe(2);
    const cap = input(50, 50);
    cap.armA[0].file.capSeconds = 300;
    expect(gate(cap).code).toBe(2);
    const overlap = input(50, 50);
    overlap.baseB = [{ name: 'old-b.json', file: file(games(100, 50, 50), OLD) }];
    overlap.armB = [{ name: 'new-b.json', file: file(games(100, 50, 50), NEW) }];
    expect(gate(overlap).faults.join('\n')).toContain('seeds are in both sets');
  });
  it('pools set B only when it is the same two builds as set A', () => {
    const ok = input(50, 56);
    ok.baseB = [{ name: 'old-b.json', file: file(games(100, 100, 50), OLD) }];
    ok.armB = [{ name: 'new-b.json', file: file(games(100, 100, 56), NEW) }];
    const good = gate(ok);
    expect(good.faults).toEqual([]);
    expect(good.reports[0].set).toBe('A+B');
    const drift = input(50, 56);
    drift.baseB = [{ name: 'old-b.json', file: file(games(100, 100, 50), 'c'.repeat(40)) }];
    drift.armB = [{ name: 'new-b.json', file: file(games(100, 100, 56), NEW) }];
    expect(gate(drift).code).toBe(2);
    expect(gate(drift).faults.join('\n')).toMatch(/build/);
  });
  it('names the two builds in the table it prints', () => {
    const r = gate(input(50, 50));
    expect(r.lines[0]).toContain('build arm');
    expect(r.lines[0]).toContain('a'.repeat(12));
    expect(r.lines[0]).toContain('b'.repeat(12));
  });
});

describe('the build arm refuses mixed overrides (GH-2294, M-6)', () => {
  // Literals, by hand: what a probe run with none of the four flags records.
  const NONE: PerSeedOverrides = { start: null, popCap: null, rateScalePercent: null, rescueBuy: null };
  /** A set-A pairing of two builds at the same share, the old file recording `base` and the new `arm` (undefined: unrecorded). */
  const pairing = (base: PerSeedOverrides | undefined, arm: PerSeedOverrides | undefined): GateInput => ({
    kind: 'both', mode: 'build',
    baseA: [{ name: 'old.json', file: file(games(100, 0, 50), OLD, base === undefined ? {} : { overrides: base }) }],
    armA: [{ name: 'new.json', file: file(games(100, 0, 50), NEW, arm === undefined ? {} : { overrides: arm }) }],
  });
  const FIELDS: [keyof PerSeedOverrides, string, PerSeedOverrides[keyof PerSeedOverrides], PerSeedOverrides[keyof PerSeedOverrides]][] = [
    ['start', '--start', [2400, 3840], [2000, 3840]],
    ['popCap', '--pop-cap', [60, 80], [60, 90]],
    ['rateScalePercent', '--rate-scale', 125, 100],
    ['rescueBuy', '--rescue-buy', 'save', 'opening'],
  ];
  it('has a row per flag, and pairs two builds that record no override, or one that records none beside an unrecorded one', () => {
    expect(FIELDS.map((f) => f[0])).toEqual(['start', 'popCap', 'rateScalePercent', 'rescueBuy']);
    expect(gate(pairing(NONE, NONE)).code).toBe(0);
    expect(gate(pairing(undefined, NONE)).code).toBe(0);
    expect(gate(pairing(NONE, undefined)).code).toBe(0);
  });
  for (const [field, flag, v, w] of FIELDS) {
    it(`${field}: refuses two builds played under different ${flag}, and an unrecorded old build beside a ${flag} new one`, () => {
      const at = (x: PerSeedOverrides[keyof PerSeedOverrides]): PerSeedOverrides => ({ ...NONE, [field]: x });
      expect(gate(pairing(at(v), at(v))).faults).toEqual([]);
      const differ = gate(pairing(at(v), at(w)));
      expect(differ.code).toBe(2);
      expect(differ.faults.join('\n')).toContain(flag);
      expect(gate(pairing(NONE, at(v))).code).toBe(2);
      const unrecorded = gate(pairing(undefined, at(v)));
      expect(unrecorded.code).toBe(2);
      expect(unrecorded.faults.join('\n')).toMatch(new RegExp(`old\\.json does not record its overrides.*${flag}`));
    });
  }
});

describe('the command line, --arm=build', () => {
  let dir = '';
  afterEach(() => { vi.restoreAllMocks(); if (dir !== '') rmSync(dir, { recursive: true, force: true }); dir = ''; });
  const write = (name: string, f: PerSeedFile): string => {
    if (dir === '') dir = mkdtempSync(join(tmpdir(), 's4-build-'));
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(f));
    return p;
  };
  const run = (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...a) => { err.push(a.join(' ')); });
    return { code: main(args), out: out.join('\n'), err: err.join('\n') };
  };
  it('judges two files of two builds with no --end, and exits 1 on the 10-point shift', () => {
    const old = write('old.json', file(games(100, 0, 60), OLD));
    const now = write('new.json', file(games(100, 0, 70), NEW));
    const r = run(['--arm=build', `--base-a=${old}`, `--arm-a=${now}`]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('TRIP');
  });
  it('exits 2 on two files of one build', () => {
    const a = write('a.json', file(games(100, 0, 50), OLD));
    const b = write('b.json', file(games(100, 0, 50), OLD));
    const r = run(['--arm=build', `--base-a=${a}`, `--arm-a=${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('same build');
    expect(r.out).toBe('');
  });
  it('refuses --end with --arm=build, and an unknown --arm; the default arm still needs --end', () => {
    const a = write('a.json', file(games(100, 0, 50), OLD));
    const b = write('b.json', file(games(100, 0, 50), NEW));
    expect(run(['--arm=build', '--end=both', `--base-a=${a}`, `--arm-a=${b}`]).code).toBe(2);
    expect(run(['--arm=turret', `--base-a=${a}`, `--arm-a=${b}`]).code).toBe(2);
    expect(run([`--base-a=${a}`, `--arm-a=${b}`]).code).toBe(2);
  });
});
