// GH-3008: `pnpm epoch:close`. Every refusal here is driven by a constructed input and was watched going red when its check was removed
// (the falsification table is in the commit message). The happy path runs on the REAL text of the files the tool edits, held in memory,
// so a registry that has drifted from a file (a count, a spelling) is red here and not on the day of a promotion.
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { closeEpoch, contentDirs, parseArgs, realIo, type Io, type Options } from './epoch-close';
import {
  addedRows,
  applySites,
  classifyPlaytest,
  logExitStatus,
  creditSites,
  goldenPins,
  movedPins,
  parseLadder,
  readConstInt,
  readFailures,
  Refusal,
  refuseMovedGates,
  refuseMovedGoldenPins,
  requireCleanTree,
  setConstInt,
  setEpochRecord,
  setWitnessLiteral,
  settleEpochRecord,
  uniformActual,
  witnessLiteral,
} from './epoch-close-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const real = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');
const refusal = (f: () => unknown): Refusal => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refusal) return e;
    throw e;
  }
  throw new Error('expected a Refusal, got none');
};

// ---- the pure core ------------------------------------------------------------------------------------------------------------------

describe('requireCleanTree', () => {
  it('passes an empty status and refuses any change, a new file included', () => {
    expect(() => requireCleanTree('')).not.toThrow();
    expect(refusal(() => requireCleanTree(' M packages/sim/src/sim.ts\n')).code).toBe('dirty-tree');
    expect(refusal(() => requireCleanTree('?? tools/src/new-file.ts\n')).code).toBe('dirty-tree');
  });
});

describe('golden pins', () => {
  const src = 'const ECONOMY_PIN = 111;\nconst X = 5;\nexpect(sim.hash()).toBe(123456789);\n';
  it('reads named pins and unnamed hashes, and nothing else', () => {
    expect(goldenPins(src)).toEqual(['ECONOMY_PIN=111', 'hash=123456789']);
  });
  it('finds the pins the epoch gate itself guards, in the real file', () => {
    const names = goldenPins(real('packages/sim/src/determinism.test.ts')).map((p) => p.split('=')[0]);
    for (const n of ['ECONOMY_PIN', 'WOUNDED_WORLD_PIN', 'FORMATION_WORLD_PIN']) expect(names).toContain(n);
  });
  it('names a moved, an added and a removed pin; a pin equal on both sides is not moved', () => {
    expect(movedPins(['A=1', 'B=2', 'C=3'], ['A=1', 'B=9', 'D=4'])).toEqual(['B: 2 -> 9', 'C: 3 -> (absent)', 'D: (absent) -> 4']);
  });
  it('refuses a moved pin, unless it is named; and refuses to guess when there is no base', () => {
    expect(refusal(() => refuseMovedGoldenPins(['A=1'], ['A=2'], [])).code).toBe('golden-pin-moved');
    expect(() => refuseMovedGoldenPins(['A=1'], ['A=2'], ['A'])).not.toThrow();
    expect(refusal(() => refuseMovedGoldenPins(['A=1'], ['A=2', 'B=3'], ['A'])).code).toBe('golden-pin-moved'); // B is not acknowledged
    expect(refusal(() => refuseMovedGoldenPins(null, ['A=1'], [])).code).toBe('no-base');
  });
});

describe('readFailures and uniformActual', () => {
  const report = (...tests: { file: string; name: string; msg: string }[]) => ({
    testResults: [...new Set(tests.map((t) => t.file))].map((file) => ({
      name: file,
      assertionResults: tests.filter((t) => t.file === file).map((t) => ({ fullName: t.name, status: 'failed', failureMessages: [t.msg] })),
    })),
  });
  it('reads a moved literal, and files anything else as another failure', () => {
    const r = readFailures(report({ file: 'a.test.ts', name: 'pin', msg: 'AssertionError: expected 12 to be 34 // Object.is equality' }, { file: 'a.test.ts', name: 'other', msg: 'Error: boom' }));
    expect(r.literals).toEqual([{ file: 'a.test.ts', test: 'pin', actual: 12, old: 34 }]);
    expect(r.others.map((o) => o.test)).toEqual(['other']);
  });
  it('reads vitest\'s signed zero: it prints `to be +0` for the sentinel record (found by running the tool on a real tree)', () => {
    const r = readFailures(report({ file: 'a.test.ts', name: 'fp', msg: 'AssertionError: expected 2583716487 to be +0 // Object.is equality' }));
    expect(r.literals).toEqual([{ file: 'a.test.ts', test: 'fp', actual: 2583716487, old: 0 }]);
  });
  it('a deep-equality failure is never learned from, even with numbers in it', () => {
    const r = readFailures(report({ file: 'a.test.ts', name: 'x', msg: 'AssertionError: expected { sim: 1 } to deeply equal { sim: 2 }' }));
    expect(r.literals).toEqual([]);
    expect(r.others).toHaveLength(1);
  });
  it('a thrown error whose text happens to say "expected 5 to be 6" is not a moved pin', () => {
    const r = readFailures(report({ file: 'a.test.ts', name: 'x', msg: 'Error: the harness said expected 5 to be 6 while loading' }));
    expect(r.literals).toEqual([]);
    expect(r.others).toHaveLength(1);
  });
  it('one value for every failing check, or a refusal', () => {
    const f = (actual: number) => ({ file: 'a', test: 't', actual, old: 1 });
    expect(uniformActual([], 'x')).toBeNull();
    expect(uniformActual([f(5), f(5)], 'x')).toBe(5);
    expect(refusal(() => uniformActual([f(5), f(6)], 'x')).code).toBe('digest-not-uniform');
  });
});

describe('the playtest verdict', () => {
  const ok = 'a: credits 100\nb: credits 55\ncredit ladder: 155 over 2 missions\n';
  const stale = `${ok}credit ladder: FAILED — expected 150, got 155\ncredits: FAILED — campaign 1 expected 150, got 155\ncredits: FAILED — campaign 2 at base tier expected 150, got 155\n`;
  it('reads the ladder and the per-mission pay, and skips a control run', () => {
    expect(parseLadder(`${ok}c (passive control): credits 0\n`)).toEqual({ total: 155, missions: 2, perMission: { a: 100, b: 55 } });
    expect(parseLadder('nothing here')).toBeNull();
  });
  it('a stale ladder constant is derived, and a report-only failure is neither', () => {
    const l = parseLadder(stale)!;
    expect(classifyPlaytest(`${stale}m [easier]: FAILED — not monotone -- report-only (GH-1)\n`, l)).toEqual({
      derived: expect.arrayContaining([expect.stringContaining('credit ladder: FAILED')]),
      gates: [],
    });
  });
  it('REFUSES a gate that moved: a mission that loses a seed, or a ladder line whose "got" is not this log\'s total', () => {
    expect(refusal(() => refuseMovedGates(`${stale}m: FAILED — the plan does not win on every seed\n`, 1)).code).toBe('playtest-gate');
    expect(refusal(() => refuseMovedGates(`${ok}credit ladder: FAILED — expected 150, got 999\n`, 1)).code).toBe('playtest-gate');
  });
  it('accepts a log whose only failures are the stale constant, and a clean log', () => {
    expect(refuseMovedGates(stale, 1).total).toBe(155);
    expect(refuseMovedGates(ok, 0).total).toBe(155);
  });
  it('REFUSES a crashed log, and a non-zero exit with no recognised failure', () => {
    expect(refusal(() => refuseMovedGates('Error: out of memory', 1)).code).toBe('playtest-unreadable');
    expect(refusal(() => refuseMovedGates(ok, 1)).code).toBe('playtest-gate');
  });
});

describe('the exit status of a log read from a file', () => {
  it('a log whose only FAILED lines are report-only exits 0 (found by running the tool on a real playtest log)', () => {
    expect(logExitStatus('credit ladder: 5 over 1 missions\nm [easier]: FAILED — not monotone -- report-only (GH-1)\n')).toBe(0);
    expect(logExitStatus('credit ladder: 5 over 1 missions\nm: FAILED — the plan does not win on every seed\n')).toBe(1);
  });
  it('a trailing `exit N` line wins', () => {
    expect(logExitStatus('FAILED x\nexit 0\n')).toBe(0);
    expect(logExitStatus('all fine\nexit 7\n')).toBe(7);
  });
});

describe('constants and sites', () => {
  it('reads and sets one integer constant, and refuses a missing or doubled one', () => {
    expect(readConstInt('export const A = 5;\n', 'A', 'f')).toBe(5);
    expect(setConstInt('const A = 5;\nconst B = 6;\n', 'A', 9, 'f')).toBe('const A = 9;\nconst B = 6;\n');
    expect(refusal(() => readConstInt('const B = 1;', 'A', 'f')).code).toBe('site-stale');
    expect(refusal(() => readConstInt('const A = 1;\nconst A = 2;', 'A', 'f')).code).toBe('site-stale');
  });
  it('the credit-site registry matches every file it edits, on this very tree (a drifted file is red here)', () => {
    const oldC = readConstInt(real('packages/economy/src/stores.ts'), 'CAMPAIGN_CREDITS', 'stores.ts');
    const caps = {
      economyHeldBack: Number(/capped\)\.toBe\(([\d_]+)\)/.exec(real('packages/economy/src/credit-migrate.test.ts'))![1].replace(/_/g, '')),
      workerHeldBack: Number(/capped: (\d+) \}/.exec(real('packages/worker/src/account/credit-migrate.test.ts'))![1]),
    };
    const sites = creditSites(oldC, oldC + 1000, caps);
    for (const f of new Set(sites.map((s) => s.file))) {
      const out = applySites(real(f), sites, f);
      expect(out, f).not.toBe(real(f));
      for (const site of sites.filter((x) => x.file === f)) expect(out, `${f}: ${site.to}`).toContain(site.to);
    }
  });
  it('REFUSES a registry that no longer matches a file (a site found the wrong number of times)', () => {
    expect(refusal(() => applySites('toBe(1)', [{ file: 'f', from: 'toBe(1)', to: 'toBe(2)', count: 2 }], 'f')).code).toBe('site-stale');
    expect(applySites('toBe(1) toBe(1)', [{ file: 'f', from: 'toBe(1)', to: 'toBe(2)', count: 2 }], 'f')).toBe('toBe(2) toBe(2)');
  });
});

describe('the witness pin and the epoch record', () => {
  const w = '  it(\'x\', () => {\n    // Was 1. old.\n    expect(h >>> 0).toBe(500);\n  });\n';
  it('moves the one bytes-pin literal and records the old value in a "Was" line', () => {
    expect(witnessLiteral(w)).toBe(500);
    const out = setWitnessLiteral(w, 777, 'Rows appended: a, b.');
    expect(out).toContain('    // Was 500. Rows appended: a, b. 777 is read off a fresh run.\n    expect(h >>> 0).toBe(777);');
    expect(refusal(() => witnessLiteral('nothing')).code).toBe('site-stale');
    expect(refusal(() => witnessLiteral(`${w}${w}`)).code).toBe('site-stale');
  });
  it('the real file has exactly one bytes pin', () => {
    expect(Number.isInteger(witnessLiteral(real('packages/sim/src/snapshot-witness.test.ts')))).toBe(true);
  });
  const e = '// History.\n// Epoch 10, fingerprint 5: why.\nexport const SIM_EPOCH_RECORD = { epoch: 10, fingerprint: 5 } as const;\n';
  it('writes the record and the history line that names it, then settles the real fingerprint into both', () => {
    const first = setEpochRecord(e, 11, 0, 'a batch');
    expect(first).toContain('// Epoch 11, fingerprint 0: a batch\nexport const SIM_EPOCH_RECORD = { epoch: 11, fingerprint: 0 } as const;');
    const done = settleEpochRecord(first, 11, 4242, 'a batch');
    expect(done).toContain('// Epoch 11, fingerprint 4242: a batch\nexport const SIM_EPOCH_RECORD = { epoch: 11, fingerprint: 4242 } as const;');
    expect(done).toContain('// Epoch 10, fingerprint 5: why.'); // the history only grows
    expect(done.match(/fingerprint 0/g)).toBeNull();
  });
  it('reads which rows a diff added', () => {
    expect(addedRows("+  { name: 'demoMode', cls: 'state', kind: x },\n   { name: 'old', cls: 'state' },\n+  // { name: 'c', cls: 'x'\n")).toEqual(['demoMode']);
  });
});

describe('the content directories the report names', () => {
  it('are the fingerprint test\'s own list, read from its text (a list the tool spelled itself could drift from the gate)', () => {
    const dirs = contentDirs(real('tools/src/sim_epoch.test.ts'));
    expect(dirs.length).toBeGreaterThanOrEqual(10);
    for (const d of ['data/units', 'data/maps', 'data/missions']) expect(dirs).toContain(d);
    expect(contentDirs('nothing here')).toEqual([]);
  });
});

describe('the real Io', () => {
  it('reads an absolute path as itself (a --playtest-log outside the tree; found when one was glued onto the root and ENOENT came after a 22-minute run)', () => {
    const f = path.join(os.tmpdir(), `epoch-close-abs-${process.pid}.txt`);
    writeFileSync(f, 'credit ladder: 1 over 1 missions\n');
    try {
      expect(realIo().readText(f)).toContain('credit ladder');
    } finally {
      rmSync(f);
    }
  });
});

describe('closeEpoch: the digest places after the surrender stack (seen red on the GH-3008 sum, where the surrender stack had landed)', () => {
  // That layout, as text: four DIGEST_ constants (two of them the current ones), and the officer_save literal. Synthetic, so it holds on any tree.
  const shipped = [
    '/** the table before E8 */', 'const DIGEST_BEFORE_E8 = 65675699;', 'const DIGEST_ABDUCT = 1626469548;',
    'const DIGEST_SURRENDER = 3001543675;', 'const DIGEST_ABDUCT_SURRENDER = 171936596;', 'it("x", () => { expect(a).toBe(DIGEST_SURRENDER); });', '',
  ].join('\n');
  const officer = "    expect(runtimeSchemaDigestOf(offered.runtime)).toBe(3001543675); // a comment after it\n";
  it('a digest move rewrites the constants that hold the old values, by value, and the officer_save literal', async () => {
    const w: World = mkWorld({
      playtest: cleanLog,
      vitest: (files) => {
        if (files.includes('tools/src/runtime_digest_shipped.test.ts') && !(w.files.get('tools/src/runtime_digest_shipped.test.ts') ?? '').includes('= 777;')) {
          return { testResults: [
            failing('tools/src/runtime_digest_shipped.test.ts', 'a campaign mission', 777, 3001543675),
            failing('tools/src/runtime_digest_shipped.test.ts', 'a mission that abducts', 888, 171936596),
            failing('tools/src/officer_save.test.ts', 'the slot nobody fills', 777, 3001543675),
          ] };
        }
        if (files.includes('tools/src/sim_epoch.test.ts') && files.length === 1) return { testResults: [failing('tools/src/sim_epoch.test.ts', 'the sim epoch follows the golden pins > the fingerprint recorded beside the epoch is the one the pins hash to', 4242, 0)] };
        return { testResults: [] };
      },
    });
    w.files.set('playtest.log', w.playtest);
    w.files.set('tools/src/runtime_digest_shipped.test.ts', shipped);
    w.files.set('tools/src/officer_save.test.ts', officer);
    await closeEpoch(opts({ epoch: 11 }), fakeIo(w));
    const out = w.files.get('tools/src/runtime_digest_shipped.test.ts')!;
    expect(out).toContain('const DIGEST_SURRENDER = 777;');
    expect(out).toContain('const DIGEST_ABDUCT_SURRENDER = 888;');
    expect(out).toContain('const DIGEST_BEFORE_E8 = 65675699;'); // its value did not move: untouched
    expect(w.files.get('tools/src/officer_save.test.ts')).toContain('.toBe(777); // a comment after it');
  });
});

describe('a gate that prints no FAILED', () => {
  it('the min_win_seconds floor line is a gate, and makes a file log exit 1 (found on a real log whose only FAILED lines were the stale ladder)', () => {
    const line = 'min_win_seconds: wadi_halam_5_depot floor 77 s is above a quarter of the fastest win (302 s)';
    const log = `credit ladder: 150 over 2 missions\n${line}\ncredit ladder: FAILED — expected 100, got 150\n`;
    expect(classifyPlaytest(log, parseLadder(log)!).gates).toEqual([line]);
    expect(logExitStatus(`${line}\n`)).toBe(1);
    expect(logExitStatus('min_win_seconds: 48 of 48 floors at or below a quarter of the fastest win over 30 seeds\n')).toBe(0);
  });
});

describe('arguments', () => {
  it('needs a history line, and refuses unknown options', () => {
    expect(typeof parseArgs([])).toBe('string');
    expect(typeof parseArgs(['--why=x', '--bogus=1'])).toBe('string');
    expect(parseArgs(['--', '--why=x', '--epoch=11', '--ack-golden=A,B', '--check'])).toMatchObject({ why: 'x', epoch: 11, ackGolden: ['A', 'B'], check: true, base: 'origin/dev' });
  });
});

// ---- the command, on the real text of the real files, with nothing run -------------------------------------------------------------

const FIX = 'tools/src/fixtures/old-mission-saves';
const fixtureFiles = readdirSync(path.join(ROOT, FIX)).filter((f) => f.endsWith('.json')).sort();
const realPins = goldenPins(real('packages/sim/src/determinism.test.ts'));

interface World {
  files: Map<string, string>;
  removed: string[];
  porcelain: string;
  basePins: string[] | null;
  vitest: (files: string[]) => unknown;
  fixture: (mission: string) => string;
  playtest: string;
  runs: string[][];
  vitestCalls: string[][];
  logs: string[];
}
const mkWorld = (over: Partial<World> = {}): World => ({
  files: new Map(),
  removed: [],
  porcelain: '',
  basePins: realPins,
  vitest: () => ({ testResults: [] }),
  fixture: (mission) => real(`${FIX}/${fixtureFiles.find((f) => f.endsWith(`.${mission}.json`))!}`),
  playtest: '',
  runs: [],
  vitestCalls: [],
  logs: [],
  ...over,
});
function fakeIo(w: World): Io {
  return {
    readText: (rel) => w.files.get(rel) ?? real(rel),
    writeText: (rel, text) => void w.files.set(rel, text),
    exists: (rel) => w.files.has(rel) || (() => { try { real(rel); return true; } catch { return false; } })(),
    list: (rel) => readdirSync(path.join(ROOT, rel)).sort().filter((f) => !w.removed.includes(`${rel}/${f}`)),
    remove: (rel) => void w.removed.push(rel),
    git: (args) => {
      if (args[0] === 'status') return w.porcelain;
      if (args[0] === 'merge-base') return 'abc1234567890\n';
      if (args[0] === 'show') {
        if (w.basePins === null) throw new Error('no such ref');
        return w.basePins.map((p) => (p.startsWith('hash=') ? `.hash()).toBe(${p.slice(5)})` : `const ${p.split('=')[0]} = ${p.split('=')[1]};`)).join('\n');
      }
      return '';
    },
    run: (args) => (w.runs.push(args), { status: 0, out: w.playtest }),
    vitestJson: (files) => (w.vitestCalls.push(files), { status: 0, json: w.vitest(files) }),
    makeFixture: async (mission) => w.fixture(mission),
    log: (l) => void w.logs.push(l),
  };
}
const opts = (over: Partial<Options> = {}): Options => ({ why: 'a test batch', epoch: null, base: 'origin/dev', ackGolden: [], playtestLog: 'playtest.log', baselinePlaytest: null, fixtureTag: 'etest', check: false, ...over });
const failing = (file: string, name: string, actual: number, old: number) => ({ name: path.join(ROOT, file), assertionResults: [{ fullName: name, status: 'failed', failureMessages: [`AssertionError: expected ${actual} to be ${old} // Object.is equality`] }] });
const oldC = readConstInt(real('packages/economy/src/stores.ts'), 'CAMPAIGN_CREDITS', 'stores.ts');
const cleanLog = `m: credits 100\ncredit ladder: ${oldC} over 48 missions\n`;

describe('closeEpoch: refusals write nothing', () => {
  const nothingWritten = (w: World): void => {
    expect([...w.files.keys()].filter((k) => k !== 'playtest.log')).toEqual([]);
    expect(w.removed).toEqual([]);
  };
  const withLog = (w: World): World => (w.files.set('playtest.log', w.playtest), w);

  it('a DIRTY tree is refused before anything is read or run', async () => {
    const w = withLog(mkWorld({ porcelain: ' M packages/sim/src/sim.ts\n', playtest: cleanLog }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'dirty-tree' });
    expect(w.vitestCalls).toEqual([]);
    nothingWritten(w);
  });
  it('a golden pin that DIFFERS from the base is refused, and goes through when named', async () => {
    const moved = realPins.map((p) => (p === realPins[0] ? `${p.split('=')[0]}=1` : p));
    const w = withLog(mkWorld({ basePins: moved, playtest: cleanLog }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'golden-pin-moved' });
    nothingWritten(w);
    const w2 = withLog(mkWorld({ basePins: moved, playtest: cleanLog }));
    w2.vitest = (files) => (files.length === 1 && files[0] === 'tools/src/sim_epoch.test.ts' ? { testResults: [failing('tools/src/sim_epoch.test.ts', 'the fingerprint recorded beside the epoch', 4242, 0)] } : { testResults: [] });
    await expect(closeEpoch(opts({ ackGolden: [realPins[0].split('=')[0]] }), fakeIo(w2))).resolves.toMatchObject({ wrote: true });
  });
  it('a missing base ref is refused: "no pin moved" cannot be asserted without one', async () => {
    const w = withLog(mkWorld({ basePins: null, playtest: cleanLog }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'no-base' });
    nothingWritten(w);
  });
  it('a RED determinism golden pin is refused', async () => {
    const w = withLog(mkWorld({ playtest: cleanLog, vitest: () => ({ testResults: [failing('packages/sim/src/determinism.test.ts', 'the economy replay', 5, 6)] }) }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'golden-pin-red' });
    nothingWritten(w);
  });
  it('a red witness check that is not the bytes pin is refused', async () => {
    const w = withLog(mkWorld({ playtest: cleanLog, vitest: () => ({ testResults: [failing('packages/sim/src/snapshot-witness.test.ts', 'the formation world', 5, 6)] }) }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'witness-pin-other' });
    nothingWritten(w);
  });
  it('a PLAYTEST GATE that moved is refused', async () => {
    const w = withLog(mkWorld({ playtest: `${cleanLog}mina_sahil_3_clearance: FAILED — the plan does not win on every seed\n` }));
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'playtest-gate' });
    nothingWritten(w);
  });
  it('a stale credit-site registry is refused before a single write', async () => {
    const w = withLog(mkWorld({ playtest: `m: credits 1\ncredit ladder: ${oldC + 20} over 48 missions\ncredit ladder: FAILED — expected ${oldC}, got ${oldC + 20}\n` }));
    w.files.set('packages/economy/src/credit-migrate.test.ts', real('packages/economy/src/credit-migrate.test.ts').replaceAll('MIGRATE_MAX, ', 'MIGRATE_CAP, '));
    const before = new Map(w.files);
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'site-stale' });
    expect(w.files).toEqual(before);
    expect(w.removed).toEqual([]);
  });
});

describe('closeEpoch: the bookkeeping, in order, on the real files', () => {
  it('writes the pair, the witness pin, the digest literals, the credits and the fingerprint, and prints old and new', async () => {
    const witnessOld = witnessLiteral(real('packages/sim/src/snapshot-witness.test.ts'));
    // The current shipped digest is the number officer_save pins; whichever DIGEST_ constant holds it today is the site (dev: DIGEST_BEFORE_E8; after the surrender stack: DIGEST_SURRENDER).
    const digestOld = Number(/runtimeSchemaDigestOf\(offered\.runtime\)\)\.toBe\((\d+)\)/.exec(real('tools/src/officer_save.test.ts'))![1]);
    const fpOld = Number(/fingerprint: (\d+) \} as const/.exec(real('packages/sim/src/sim-epoch.ts'))![1]);
    const w: World = mkWorld({
      playtest: `m: credits 100\ncredit ladder: ${oldC + 20} over 48 missions\ncredit ladder: FAILED — expected ${oldC}, got ${oldC + 20}\ncredits: FAILED — campaign 1 expected ${oldC}, got ${oldC + 20}\n`,
      vitest: (files) => {
        if (files.includes('packages/sim/src/snapshot-witness.test.ts') && !w.files.has('packages/sim/src/snapshot-witness.test.ts')) return { testResults: [failing('packages/sim/src/snapshot-witness.test.ts', 'the 1000-tick bytes world', 31337, witnessOld)] };
        if (files.includes('tools/src/runtime_digest_shipped.test.ts') && !w.files.has('tools/src/runtime_digest_shipped.test.ts')) {
          return { testResults: [failing('tools/src/runtime_digest_shipped.test.ts', 'a shipped mission', 99, digestOld), failing('tools/src/officer_save.test.ts', 'the slot nobody fills', 99, digestOld)] };
        }
        if (files.includes('tools/src/sim_epoch.test.ts') && files.length === 1) return { testResults: [failing('tools/src/sim_epoch.test.ts', 'the sim epoch follows the golden pins > the fingerprint recorded beside the epoch is the one the pins hash to', 4242, 0)] };
        return { testResults: [] };
      },
    });
    w.files.set('playtest.log', w.playtest);
    const r = await closeEpoch(opts({ epoch: 11, why: 'GH-9 appended row demoMode' }), fakeIo(w));
    expect(r.stillRed).toEqual([]);
    expect(r.wrote).toBe(true);
    const f = (rel: string): string => w.files.get(rel)!;
    // the pair: the retired files are removed, the new ones written under the tag
    expect(w.removed).toEqual(fixtureFiles.map((x) => `${FIX}/${x}`));
    expect([...w.files.keys()].filter((k) => k.startsWith(FIX) && k.endsWith('.json')).sort()).toEqual(['beit_sahwan_2_foothold', 'wadi_halam_1_fords'].map((m) => `${FIX}/etest.${m}.json`));
    expect(f(`${FIX}/README.txt`)).toContain('etest.<mission>.json');
    // the witness pin
    expect(f('packages/sim/src/snapshot-witness.test.ts')).toContain(`// Was ${witnessOld}.`);
    expect(f('packages/sim/src/snapshot-witness.test.ts')).toContain('toBe(31337);');
    // the digest literals: both registered sites
    expect(f('tools/src/runtime_digest_shipped.test.ts')).toMatch(/const DIGEST_[A-Z0-9_]+ = 99;/);
    expect(f('tools/src/officer_save.test.ts')).toContain('.toBe(99);');
    // the credits: the two constants and a derived literal
    expect(readConstInt(f('tools/src/backtest/playtest.ts'), 'LADDER_CREDITS', 'p')).toBe(oldC + 20);
    expect(readConstInt(f('packages/economy/src/stores.ts'), 'CAMPAIGN_CREDITS', 's')).toBe(oldC + 20);
    expect(f('packages/economy/src/credit-migrate.test.ts')).toContain(`toBe(${(2 * (oldC + 20)).toLocaleString('en-US').replace(/,/g, '_')})`);
    // the fingerprint, LAST: written after every other file
    expect(f('packages/sim/src/sim-epoch.ts')).toContain('{ epoch: 11, fingerprint: 4242 } as const;');
    expect(f('packages/sim/src/sim-epoch.ts')).toContain('// Epoch 11, fingerprint 4242: GH-9 appended row demoMode');
    const order = [...w.files.keys()];
    expect(order.indexOf('packages/sim/src/sim-epoch.ts')).toBeGreaterThan(order.indexOf('packages/economy/src/stores.ts'));
    expect(order.indexOf('packages/sim/src/sim-epoch.ts')).toBeGreaterThan(order.indexOf('packages/sim/src/snapshot-witness.test.ts'));
    // the report prints old and new for each
    const said = w.logs.join('\n');
    expect(said).toContain(`witness bytes pin: ${witnessOld} -> 31337`);
    expect(said).toContain(`runtime digest: ${digestOld} -> 99`);
    expect(said).toContain(`credits: ${oldC} -> ${oldC + 20}`);
    expect(said).toContain(`fingerprint ${fpOld} -> 4242`);
  });
  it('--check writes nothing', async () => {
    const w = mkWorld({ playtest: cleanLog });
    w.files.set('playtest.log', cleanLog);
    await closeEpoch(opts({ check: true }), fakeIo(w));
    expect([...w.files.keys()]).toEqual(['playtest.log']);
    expect(w.removed).toEqual([]);
  });
  it('a digest check that reads a value no registered site holds is refused, with nothing written', async () => {
    const w = mkWorld({
      playtest: cleanLog,
      vitest: (files) => (files.includes('tools/src/runtime_digest_shipped.test.ts') ? { testResults: [failing('tools/src/runtime_digest_shipped.test.ts', 't', 7, 123456789)] } : { testResults: [] }),
    });
    w.files.set('playtest.log', cleanLog);
    await expect(closeEpoch(opts(), fakeIo(w))).rejects.toMatchObject({ code: 'site-stale' });
    expect([...w.files.keys()]).toEqual(['playtest.log']);
    expect(w.removed).toEqual([]);
  });
});
