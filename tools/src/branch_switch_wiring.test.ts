// GH-1384: the branch switch reaches production through its DEFAULT, as `COINS_COSMETIC_ONLY` does (GH-1415's
// coin-switch-wiring.test.ts). `applyUpgrades`, `tierPatch` and `parseStartInputs` take the switch as a trailing `open`
// argument that only a test passes: a literal `true` in a production call would open branching there alone, and no behaviour
// test of the closed build could see it, since the closed build reads the envelope whatever the picks. So this is the source
// guard, over every non-test source file under packages/, plus the one list of production files allowed to NAME the switch.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** A production source: a `.ts` file that is not a test, a test helper (`*.test-helper.ts`, imported by tests alone, GH-2570:
 *  PR 2286's helper named the switch in a comment and read as an unlisted module) or a declaration file. */
function isProductionSource(name: string): boolean {
  return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && !/\.test-helper\.ts$/.test(name) && !/\.d\.ts$/.test(name);
}

/** Whether `src` imports a test helper: what makes exempting them safe is that no production module does. */
function importsTestHelper(src: string): boolean {
  return /\bfrom\s+['"][^'"]*\.test-helper(\.js|\.ts)?['"]|\bimport\s*\(\s*['"][^'"]*\.test-helper(\.js|\.ts)?['"]|\bimport\s+['"][^'"]*\.test-helper(\.js|\.ts)?['"]|\.test-helper\.ts['"]/.test(src);
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('dist')) continue;
    if (statSync(p).isDirectory()) sources(p, out);
    else if (isProductionSource(name)) out.push(p);
  }
  return out;
}

/** The top-level arguments of every call `name(...)` in `src` (not a declaration), split at depth-0 commas. */
function callArgs(src: string, name: string): string[][] {
  const out: string[][] = [];
  const re = new RegExp(`(?<!function )\\b${name}\\(`, 'g');
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    const args: string[] = [];
    let depth = 0;
    let cur = '';
    for (let i = m.index + m[0].length; i < src.length; i++) {
      const c = src[i];
      if (depth === 0 && c === ')') break;
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      if (depth === 0 && c === ',') {
        args.push(cur.trim());
        cur = '';
      } else cur += c;
    }
    if (cur.trim() !== '') args.push(cur.trim());
    out.push(args);
  }
  return out;
}

const FILES = sources(join(ROOT, 'packages')).map((f) => ({ file: relative(ROOT, f), src: readFileSync(f, 'utf8') }));
/** The switch's own module, its readers' modules in data and economy, the resume record, the replay start (`replayStartPicks`),
 *  the room path's three readers (GH-1384, the net slice), the spend route's one read (the member coin path), the credit
 *  Buy's one read (GH-1680 C4) and the account route table, which registers the member's Switch and Return only while the
 *  switch is open. */
const MAY_NAME_THE_SWITCH = new Set([
  'packages/data/src/branches-open.ts',
  'packages/data/src/upgrades.ts',
  'packages/data/src/index.ts',
  'packages/economy/src/branches.ts',
  'packages/economy/src/brigade.ts',
  'packages/economy/src/wallet.ts',
  'packages/app/src/mission-resume.ts',
  'packages/app/src/feedback/replay.ts',
  // GH-1384, the member coin path: the spend route reads `branch` off a body only while the switch is open.
  'packages/worker/src/account/spend.ts',
  // GH-1680 C4, the credit Buy: `parseCreditAsk` reads `pick` off a body only while the switch is open (its default).
  'packages/worker/src/account/credit-spend.ts',
  // GH-1384, the member's Switch and Return: the account route table registers them only while the switch is open.
  'packages/worker/src/account/routes.ts',
  // GH-1680 C9, the branch-open settle: `settleRow` defaults its `open` to the switch, so a row is settled only once it opens.
  'packages/worker/src/account/credit.ts',
  // GH-1994, the icon's split corner star: `kitSummary` defaults its `open` to the switch, so no account has a branch to show until it opens.
  'packages/app/src/ui/kit-sign.ts',
]);
/** The most arguments a production call may pass: one fewer than the signature, so `open` is always the default. */
const MAX_ARGS: Record<string, number> = { applyUpgrades: 3, tierPatch: 2, kitSummary: 4, parseStartInputs: 1, replayStartPicks: 1, parseCreditAsk: 1, settleRow: 1, branchesOneWay: 1 };

describe('the branch switch reaches production through its default (GH-1384)', () => {
  it('no production call passes `open`', () => {
    const over: string[] = [];
    let seen = 0;
    for (const { file, src } of FILES) {
      for (const [name, max] of Object.entries(MAX_ARGS)) {
        for (const args of callArgs(src, name)) {
          seen++;
          // The one forward allowed: `applyUpgrades` handing its own `open` parameter on to `tierPatch`, in their module.
          const forwarded = file === 'packages/data/src/upgrades.ts' && args.length === max + 1 && args[max] === 'open';
          if (args.length > max && !forwarded) over.push(`${file}: ${name}(${args.join(', ')})`);
        }
      }
    }
    expect(seen).toBeGreaterThan(10); // the guard read real calls
    expect(over).toEqual([]);
  });
  it('a test helper, a test and a declaration file are not production sources; a module is (GH-2570)', () => {
    expect(['spend.ts', 'write-budget.test-helper.ts', 'spend.test.ts', 'env.d.ts', 'helper.ts'].filter(isProductionSource)).toEqual([
      'spend.ts',
      'helper.ts',
    ]);
  });
  it('no production module imports a test helper, which is what makes exempting them safe (GH-2570)', () => {
    expect(importsTestHelper("import { WORLD } from './write-budget.test-helper';")).toBe(true);
    expect(importsTestHelper('const w = await import("../x/world.test-helper.js");')).toBe(true);
    expect(importsTestHelper("import './world.test-helper';")).toBe(true);
    expect(importsTestHelper("const all = import.meta.glob('./*.test-helper.ts');")).toBe(true);
    expect(importsTestHelper("import { spend } from './spend'; // see write-budget.test-helper.ts")).toBe(false);
    expect(FILES.length, 'the walk read the production sources').toBeGreaterThan(100);
    expect(FILES.filter(({ src }) => importsTestHelper(src)).map(({ file }) => file)).toEqual([]);
  });
  it('only the listed modules name BRANCHES_OPEN, and only data/branches-open.ts assigns it', () => {
    const naming = FILES.filter(({ src }) => /\bBRANCHES_OPEN\b/.test(src)).map(({ file }) => file).sort();
    expect(naming.filter((f) => !MAY_NAME_THE_SWITCH.has(f))).toEqual([]);
    const assigning = FILES.filter(({ src }) => /BRANCHES_OPEN\s*(:\s*boolean\s*)?=/.test(src)).map(({ file }) => file);
    expect(assigning).toEqual(['packages/data/src/branches-open.ts']);
    expect(readFileSync(join(ROOT, 'packages/data/src/branches-open.ts'), 'utf8')).toMatch(/export const BRANCHES_OPEN: boolean = false;/);
  });
  // The PR 1584 review's N2: the Bug-note replay start once spread `BRANCHES_OPEN ? { picks } : {}` inline in main.ts, and a
  // `true ?` there passed every test. Its `picks` now come only through `replayStartPicks` (pinned closed in replay.test.ts),
  // called with its one argument (above); this holds main.ts's one `replayLog.begin` to that call and to no `picks:` of its own.
  it('the replay start takes its picks only through replayStartPicks(branchPicks)', () => {
    const main = FILES.find(({ file }) => file === 'packages/app/src/main.ts');
    expect(main).toBeDefined();
    const begins = callArgs(main?.src ?? '', 'replayLog\\.begin');
    expect(begins).toHaveLength(1);
    const body = begins[0]?.join(', ') ?? '';
    expect(body).toContain('...replayStartPicks(branchPicks)');
    expect(body.replace('...replayStartPicks(branchPicks)', '')).not.toMatch(/\bpicks\s*:/);
  });
  // A kept owner's switch names the option (the lead, 27 Dec 2026); dropped on the way, `switchLegacy` refuses and the Garage's Choose does nothing.
  it('the Garage hands a kept owner’s chosen option through main.ts to legacyOnStore', () => {
    const main = FILES.find(({ file }) => file === 'packages/app/src/main.ts');
    expect(main?.src).toMatch(/\(unitId, track, action, pick\) => \{\s*const out = legacyOnStore\(ledgerStore, unitId, track, action, Date\.now\(\), undefined, pick\);/);
  });
  it('the splitter sees a trailing argument (the guard is not vacuous)', () => {
    expect(callArgs('applyUpgrades(u, { a: [1, 2] }, f(x, y), true)', 'applyUpgrades')).toEqual([['u', '{ a: [1, 2] }', 'f(x, y)', 'true']]);
  });
});
