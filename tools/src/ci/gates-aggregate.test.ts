// The `gates` aggregate (tools/ci/gates-aggregate.mjs): the required status check now sits over five slices (gates-core holds three
// since GH-2546 round 2) and the test shards.
// Every case is a literal. The CLI cases run the real script with a real NEEDS_JSON and a real directory of count files, so the
// exit code the workflow sees is the one asserted.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DRAFT_REASON, SLICES, countFileName, countFilesFromJson, decide, decideDraft, draftFlag } from '../../ci/gates-aggregate.mjs';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../ci/gates-aggregate.mjs', import.meta.url));
const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

const ALL_OK = Object.fromEntries(
  ['gates-core', 'gates-test', 'gates-heldout', 'gates-meshes', 'gates-playtest'].map((id) => [id, { result: 'success' }]),
);
const COUNTS4: Record<string, string> = {
  'shard-1-of-4.count': '120\n',
  'shard-2-of-4.count': '118\n',
  'shard-3-of-4.count': '121\n',
  'shard-4-of-4.count': '119\n',
};

describe('decide', () => {
  it('is green with every slice a success and four non-zero shards', () => {
    expect(decide({ needs: ALL_OK, counts: COUNTS4 })).toMatchObject({ ok: true, problems: [] });
  });
  it('is red when a slice failed', () => {
    const r = decide({ needs: { ...ALL_OK, 'gates-core': { result: 'failure' } }, counts: COUNTS4 });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['gates-core did not succeed (failure)']);
  });
  it('is red when a slice was cancelled', () => {
    expect(decide({ needs: { ...ALL_OK, 'gates-playtest': { result: 'cancelled' } }, counts: COUNTS4 }).problems).toEqual([
      'gates-playtest did not succeed (cancelled)',
    ]);
  });
  it('is red when a slice was skipped, or is missing from needs', () => {
    expect(decide({ needs: { ...ALL_OK, 'gates-core': { result: 'skipped' } }, counts: COUNTS4 }).ok).toBe(false);
    const rest: Record<string, { result: string }> = { ...ALL_OK };
    delete rest['gates-meshes'];
    expect(decide({ needs: rest, counts: COUNTS4 }).problems).toEqual(['gates-meshes did not succeed (missing from needs)']);
  });
  it('is red when a shard ran zero test files', () => {
    const r = decide({ needs: ALL_OK, counts: { ...COUNTS4, 'shard-3-of-4.count': '0\n' } });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['shard 3/4 ran zero test files']);
  });
  it('is red when a shard wrote no count, or no shard did', () => {
    const three = { ...COUNTS4 };
    delete three['shard-2-of-4.count'];
    expect(decide({ needs: ALL_OK, counts: three }).problems).toEqual(['shard 2/4 wrote no count']);
    expect(decide({ needs: ALL_OK, counts: {} }).problems).toEqual(['no test shard wrote a file count']);
  });
  it('is red on a non-integer count and on counts that disagree on N', () => {
    expect(decide({ needs: ALL_OK, counts: { ...COUNTS4, 'shard-1-of-4.count': 'NaN' } }).ok).toBe(false);
    expect(decide({ needs: ALL_OK, counts: { ...COUNTS4, 'shard-5-of-6.count': '3' } }).problems[0]).toContain('disagree on the total');
  });
  it('names the count file name the workflow writes', () => {
    expect(countFileName(2, 4)).toBe('shard-2-of-4.count');
  });
});

describe('countFilesFromJson', () => {
  it('counts one per testResults entry', () => {
    expect(countFilesFromJson(JSON.stringify({ numTotalTests: 9, testResults: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] }))).toBe(3);
    expect(countFilesFromJson(JSON.stringify({ testResults: [] }))).toBe(0);
  });
  it('refuses a document that is not a vitest report', () => {
    expect(() => countFilesFromJson('')).toThrow(/not JSON/);
    expect(() => countFilesFromJson('{}')).toThrow(/testResults/);
  });
});

describe('the CLI the workflow runs', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const tmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'gates-agg-'));
    dirs.push(d);
    return d;
  };
  const run = (needs: object, dir: string) =>
    spawnSync('node', [SCRIPT, 'check', `--counts-dir=${dir}`], { env: { ...process.env, NEEDS_JSON: JSON.stringify(needs) }, encoding: 'utf8' });
  const check = (needs: object, counts: Record<string, string>) => {
    const cd = path.join(tmp(), 'shard-counts');
    mkdirSync(cd);
    for (const [k, v] of Object.entries(counts)) writeFileSync(path.join(cd, k), v);
    return run(needs, cd);
  };
  it('exits 0 when green and 1 for a failure, a cancel and a zero shard', () => {
    expect(check(ALL_OK, COUNTS4).status).toBe(0);
    expect(check({ ...ALL_OK, 'gates-test': { result: 'failure' } }, COUNTS4).status).toBe(1);
    expect(check({ ...ALL_OK, 'gates-test': { result: 'cancelled' } }, COUNTS4).status).toBe(1);
    expect(check(ALL_OK, { ...COUNTS4, 'shard-4-of-4.count': '0\n' }).status).toBe(1);
  });
  it('exits 1 when the counts directory does not exist at all', () => {
    expect(run(ALL_OK, path.join(tmp(), 'nope')).status).toBe(1);
  });
  it('still runs, and still refuses, through a symlink and through a path with a space', () => {
    const d = tmp();
    const link = path.join(d, 'link-aggregate.mjs');
    symlinkSync(SCRIPT, link);
    // The copy keeps the tree's shape (ci/ beside the shared entry test it imports, GH-2591), under a folder with a space.
    const spaced = path.join(d, 'with space');
    mkdirSync(path.join(spaced, 'ci'), { recursive: true });
    const copy = path.join(spaced, 'ci', 'gates-aggregate.mjs');
    copyFileSync(SCRIPT, copy);
    copyFileSync(fileURLToPath(new URL('../../is-main.mjs', import.meta.url)), path.join(spaced, 'is-main.mjs'));
    for (const script of [link, copy]) {
      // a NEEDS_JSON that is not JSON: the real script exits 2; a script that never ran main() would exit 0
      const bad = spawnSync('node', [script, 'check'], { env: { ...process.env, NEEDS_JSON: 'not json' }, encoding: 'utf8' });
      expect(bad.status, script).toBe(2);
      const red = spawnSync('node', [script, 'check', `--counts-dir=${path.join(d, 'none')}`], { env: { ...process.env, NEEDS_JSON: JSON.stringify(ALL_OK) }, encoding: 'utf8' });
      expect(red.status, script).toBe(1);
    }
  });
  it('count writes the file count, and exits 1 on zero files', () => {
    const d = tmp();
    const json = path.join(d, 'v.json');
    writeFileSync(json, JSON.stringify({ testResults: [{}, {}] }));
    const out = path.join(d, 'shard-2-of-4.count');
    const args = ['count', `--json=${json}`, '--shard=2', '--total=4', `--out=${out}`];
    expect(spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' }).status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe('2\n');
    writeFileSync(json, JSON.stringify({ testResults: [] }));
    expect(spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' }).status).toBe(1);
  });
});

// GH-2546 round 2: on a draft pull request every slice is skipped at the job level, and `gates` must still report: red, never green,
// because the draft's run shares the head sha with the run that `ready_for_review` starts, whose `gates` check appears only when it
// is scheduled.
describe('decideDraft (a draft pull request) and the --draft flag', () => {
  const SKIPPED = Object.fromEntries(SLICES.map((id) => [id, { result: 'skipped' }]));
  it('is red even when every slice was skipped as designed, and says why first', () => {
    const v = decideDraft({ needs: SKIPPED, slices: SLICES });
    expect(v).toMatchObject({ ok: false, problems: [DRAFT_REASON] });
    expect(DRAFT_REASON).toMatch(/^draft pull request: no gate ran/);
    expect(v.summary).toEqual(['draft pull request: the slices do not run until it is marked ready for review', ...SLICES.map((id) => `${id}: skipped`)]);
  });
  it('names a slice that failed or was cancelled on a draft, or is missing from needs', () => {
    expect(decideDraft({ needs: { ...SKIPPED, 'gates-core': { result: 'failure' } }, slices: SLICES }).problems).toEqual([
      DRAFT_REASON,
      'gates-core on a draft: failure (skipped or success expected)',
    ]);
    expect(decideDraft({ needs: { ...SKIPPED, 'gates-test': { result: 'cancelled' } }, slices: SLICES }).ok).toBe(false);
    const rest: Record<string, { result: string }> = { ...SKIPPED };
    delete rest['gates-meshes'];
    expect(decideDraft({ needs: rest, slices: SLICES }).ok).toBe(false);
  });
  it('the flag is true only for exactly `true`; absent or `false` is false; anything else is a usage error', () => {
    expect(draftFlag(['check', '--draft=true'])).toBe(true);
    expect(draftFlag(['check', '--draft=false'])).toBe(false);
    expect(draftFlag(['check'])).toBe(false);
    expect(draftFlag(['check', '--draft='])).toBeNull();
    expect(draftFlag(['check', '--draft=TRUE'])).toBeNull();
    expect(draftFlag(['check', '--draft=1'])).toBeNull();
  });
  it('the CLI: an all-skipped run is red with or without --draft=true (and says it is a draft), and a bad flag exits 2', () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'gates-draft-'));
    try {
      const env = { ...process.env, NEEDS_JSON: JSON.stringify(SKIPPED) };
      const run = (...extra: string[]) => spawnSync('node', [SCRIPT, 'check', `--counts-dir=${path.join(d, 'none')}`, ...extra], { env, encoding: 'utf8' }).status;
      expect(run()).toBe(1);
      expect(run('--draft=false')).toBe(1);
      expect(run('--draft=true')).toBe(1);
      const r = spawnSync('node', [SCRIPT, 'check', '--draft=true'], { env, encoding: 'utf8' });
      expect(r.stderr).toContain(`::error::${DRAFT_REASON}`);
      expect(r.stdout).toContain('gates-core: skipped');
      expect(run('--draft=yes')).toBe(2);
      // a draft run in which a slice DID run and failed stays red
      const failed = spawnSync('node', [SCRIPT, 'check', '--draft=true'], { env: { ...process.env, NEEDS_JSON: JSON.stringify({ ...SKIPPED, 'gates-core': { result: 'failure' } }) }, encoding: 'utf8' }).status;
      expect(failed).toBe(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('ci.yml wires the aggregate in', () => {
  const job = (id: string): string => {
    const at = ci.indexOf(`\n  ${id}:\n`);
    expect(at, `${id} not in ci.yml`).toBeGreaterThan(0);
    const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
    return ci.slice(at, next < 0 ? undefined : at + 1 + next);
  };
  it('`gates` needs exactly the slices the script checks, and runs after a cancel except on dev', () => {
    const g = job('gates');
    const needs = /needs: \[([^\]]*)\]/.exec(g)?.[1]?.split(',').map((s) => s.trim());
    expect(needs?.slice().sort()).toEqual([...SLICES].sort());
    // GH-2108: `always()` on a PR or main run, cancelled on a dev run (tools/src/ci/dev-push-release.test.ts evaluates the condition).
    expect(g).toMatch(/\n {4}if: \$\{\{ !cancelled\(\) \|\| /);
    expect(g).toContain('node tools/ci/gates-aggregate.mjs check');
    // the draft flag is the PR payload's own field, compared to true, so a push (no pull_request) reads false
    expect(g).toContain('--draft=${{ github.event.pull_request.draft == true }}');
  });
  it('every slice id exists as a job', () => {
    for (const id of SLICES) expect(job(id).length).toBeGreaterThan(20);
  });
  it('gates-core does not run the whole suite again: the shards own `pnpm test`', () => {
    expect(job('gates-core')).not.toMatch(/^\s+- run: pnpm test\s*$/m);
    expect(ci).not.toMatch(/^\s+- run: pnpm test\s*$/m);
  });
  it('`version` still needs gates', () => {
    expect(/needs: \[gates, /.test(job('version'))).toBe(true);
  });
  it('the test shard is a one-list matrix whose spec reads job-total, and its count step reads its own json', () => {
    const t = job('gates-test');
    expect(t).toMatch(/shard: \[[0-9, ]+\]/);
    expect(t).toContain('--shard=${{ matrix.shard }}/${{ strategy.job-total }}');
    expect(t).toContain('--outputFile.json=vitest-shard.json');
    expect(t).toContain('--json=vitest-shard.json');
    expect(t).toContain('fail-fast: false');
  });
  // GH-2032: a file the shards exclude must run somewhere else, or the exclude silently drops a test from every PR.
  it('every file the test shards exclude exists and is run by another job that `gates` needs', () => {
    // Only the shard's own `run:` line: a comment that mentions --exclude is not an exclude.
    const runLines = job('gates-test').split('\n').filter((l) => /^\s+run: .*vitest run /.test(l)).join('\n');
    const excluded = [...runLines.matchAll(/--exclude (\S+)/g)].map((m) => m[1]);
    expect(excluded).toContain('tools/src/tel_marum_heldout.test.ts');
    for (const file of excluded) {
      expect(existsSync(new URL(`../../../${file}`, import.meta.url)), `${file} does not exist`).toBe(true);
      const runners = SLICES.filter((id) => id !== 'gates-test' && new RegExp(`vitest run (\\S+ )*${file.replace(/\./g, '\\.')}`).test(job(id)));
      expect(runners, `${file} is excluded from the shards but no slice runs it`).not.toEqual([]);
    }
  });
});
