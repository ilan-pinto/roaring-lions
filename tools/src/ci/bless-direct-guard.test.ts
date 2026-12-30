// Q6 (code factory design §0, the lead, 24 Nov 2026): the bless workflow's `direct: true` path commits a baseline to
// dev with no review PR, so it is lead-only. This reads the workflow file CI runs and pins the guard: a step that
// refuses when `direct` is set and the actor is not the repository owner, placed before any checkout, capture or
// commit. Line based, like job-timeouts.test.ts: the workflow is plain block YAML.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';

const WORKFLOW = readFileSync(new URL('../../../.github/workflows/visual-baseline-bless.yml', import.meta.url), 'utf8');

/** The `- name:` steps of the job, in order, each with its `if:` and `run:` text. */
function steps(text: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  for (const line of text.split('\n')) {
    const named = /^ {6}- (?:name: (.*)|uses: (.*))$/.exec(line);
    if (named) out.push({ name: (named[1] ?? named[2] ?? '').trim(), body: '' });
    else if (out.length > 0) out[out.length - 1].body += line + '\n';
  }
  return out;
}

// GH-2570: the two describes that run the workflow's steps for real (bash, a stub pnpm, a local git remote); alone up to
// 1 s a test, under load (8 runs at once) up to 5.0 s, at vitest's 5 s default. 60 s is that worst case with margin.
const STUB_RUN_TIMEOUT_MS = 60_000;

describe('the bless workflow: direct is lead-only (Q6)', () => {
  const all = steps(WORKFLOW);
  const guardAt = all.findIndex((s) => /direct bless/i.test(s.name));

  it('has a guard step that refuses a direct bless from anyone but the repository owner', () => {
    expect(guardAt).toBeGreaterThanOrEqual(0);
    const guard = all[guardAt];
    expect(guard.body).toMatch(/if: \$\{\{ inputs\.direct && github\.triggering_actor != github\.repository_owner \}\}/);
    expect(guard.body).toMatch(/exit 1/);
  });

  it('runs the guard before the checkout, the capture and the commit', () => {
    const first = (re: RegExp) => all.findIndex((s) => re.test(s.name));
    const checkout = first(/^actions\/checkout@/);
    const commit = first(/^Commit the new baseline/);
    expect(checkout).toBeGreaterThan(guardAt);
    expect(commit).toBeGreaterThan(guardAt);
  });
});

describe('the bless workflow: three captures, refuse unless identical (Q6)', () => {
  const all = steps(WORKFLOW);
  const capture = all.find((s) => /^Capture a new baseline/.test(s.name));
  const singleGuardAt = all.findIndex((s) => /single-run bless/i.test(s.name));

  it('offers runs 3 by default, and 1 only as a lead-only choice', () => {
    expect(WORKFLOW).toMatch(/runs:\n(?:.*\n)*? {8}type: choice\n {8}options: \['3', '1'\]\n {8}default: '3'/);
    expect(singleGuardAt).toBeGreaterThanOrEqual(0);
    expect(all[singleGuardAt].body).toMatch(/if: \$\{\{ inputs\.runs == '1' && github\.triggering_actor != github\.repository_owner \}\}/);
  });

  it('captures in a loop, hashes the PNGs per run, and refuses when two runs differ', () => {
    expect(capture).toBeDefined();
    const body = capture?.body ?? '';
    expect(body).toMatch(/RUNS: \$\{\{ inputs\.runs \|\| '3' \}\}/);
    expect(body).toMatch(/for i in \$\(seq 1 "\$RUNS"\)/);
    expect(body).toMatch(/-name '\*\.png'.*sha256sum/);
    expect(body).toMatch(/if ! diff "\$SNAP\/run-1\.sha256" "\$SNAP\/run-\$i\.sha256"/);
    expect(body).toMatch(/UNSTABLE" -ne 0[\s\S]*?exit 1/);
  });

  it('gives the job room for three captures', () => {
    // One capture took about 46 minutes on 22 Dec (run 51140288046), so three need about 138: the limit is 180, not the 105 that cut that run off.
    const timeout = /^ {4}timeout-minutes: (\d+)$/m.exec(WORKFLOW);
    expect(Number(timeout?.[1])).toBeGreaterThanOrEqual(180);
  });

  it('uses the triggering actor, never github.actor (which survives a re-run)', () => {
    const code = WORKFLOW.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/github\.actor\b/);
    expect(code.match(/github\.triggering_actor/g)).toHaveLength(2);
  });
});

describe('the bless capture step, run for real with a stub pnpm (Q6)', { timeout: STUB_RUN_TIMEOUT_MS }, () => {
  const bash = spawnSync('bash', ['-c', 'command -v sha256sum xargs']).status === 0;
  const body = steps(WORKFLOW).find((s) => /^Capture a new baseline/.test(s.name))?.body ?? '';
  const script = (body.split(/^ {8}run: \|\n/m)[1] ?? '').split('\n').map((l) => l.slice(10)).join('\n');

  /** What the last `capture` left: the step summary, and whether the differing PNGs of the runs were kept for the artifact. */
  let lastSummary = '';
  let keptRuns: string[] = [];
  let lastOut = '';

  /** Runs the step's own script; the stub pnpm writes two PNGs, and `differAt` changes one of them on that run. */
  function capture(runs: number, differAt: number | null, diffFails = false): number | null {
    const dir = mkdtempSync(join(tmpdir(), 'bless-guard-'));
    try {
      mkdirSync(join(dir, 'tools/golden-baselines/env'), { recursive: true });
      writeFileSync(join(dir, 'script.sh'), script);
      writeFileSync(join(dir, 'stub.sh'), [
        'pnpm() {',
        '  if [ "$2" = "--filter" ] || [ "$1" = "--filter" ]; then echo "  differing pixels: 1 (0.000%)"; echo "  pixels not bit-identical: 1"; echo "  where (50 px cells, busiest first): x1250,y800:1"; echo "  changed pixels (x,y: baseline rgb -> candidate rgb): 1262,811: 1,2,3 -> 4,5,6"; [ "${STUBFAIL:-0}" = "1" ] && return 2; return 0; fi',
        '  n=$(( $(cat "$STUBDIR/n" 2>/dev/null || echo 0) + 1 )); echo $n > "$STUBDIR/n"',
        '  printf same > tools/golden-baselines/env/a.png',
        `  if [ "$n" = "${differAt ?? 0}" ]; then printf different > tools/golden-baselines/env/b.png; else printf same > tools/golden-baselines/env/b.png; fi`,
        '}',
        'source "$STUBDIR/script.sh"',
      ].join('\n'));
      const r = spawnSync('bash', [join(dir, 'stub.sh')], {
        cwd: dir,
        env: { PATH: process.env.PATH, STUBDIR: dir, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), REASON: 'r', SCENARIO: '', RUNS: String(runs), STUBFAIL: diffFails ? '1' : '0' },
      });
      lastOut = r.stdout.toString() + r.stderr.toString();
      lastSummary = (() => {
        try {
          return readFileSync(join(dir, 'summary.md'), 'utf8');
        } catch {
          return '';
        }
      })();
      keptRuns = spawnSync('bash', ['-c', 'cd "$0" && find visual-baseline-output/unstable -type f 2>/dev/null | sort', dir]).stdout.toString().split('\n').filter(Boolean);
      return r.status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.skipIf(!bash)('extracts a non-empty script', () => {
    expect(script).toContain('for i in $(seq 1 "$RUNS")');
  });
  it.skipIf(!bash)('refuses (exit 1) three captures when run 2 differs', () => {
    expect(capture(3, 2)).toBe(1);
  });
  it.skipIf(!bash)('refuses two captures that differ, and accepts three identical ones and a single run', () => {
    expect(capture(2, 2)).toBe(1);
    expect(capture(3, null)).toBe(0);
    expect(capture(1, null)).toBe(0);
  });
  // GH-1780 (report only): when two captures disagree the step says WHERE, and keeps both PNGs for the artifact. It cannot change the verdict.
  it.skipIf(!bash)('names where the differing runs differ in the summary, and keeps both PNGs, without changing the refusal', () => {
    expect(capture(3, 2)).toBe(1);
    expect(lastSummary).toContain('### Run 1 and run 2 differ');
    expect(lastSummary).toContain('Where run 1 and run 2 differ in');
    expect(lastSummary).toContain('where (50 px cells, busiest first): x1250,y800:1');
    expect(lastSummary).toContain('changed pixels (x,y: baseline rgb -> candidate rgb): 1262,811: 1,2,3 -> 4,5,6');
    expect(keptRuns).toEqual(['visual-baseline-output/unstable/run-1/env/b.png', 'visual-baseline-output/unstable/run-2/env/b.png']);
  });
  it.skipIf(!bash)('a failing report cannot swallow the refusal: the bimodal error is still raised and the exit is still 1', () => {
    expect(capture(3, 2, true)).toBe(1);
    expect(lastOut).toContain('Bimodal capture, not blessed');
  });
  it.skipIf(!bash)('says nothing about where when every run is identical', () => {
    expect(capture(3, null)).toBe(0);
    expect(lastSummary).not.toContain('Where run 1');
    expect(keptRuns).toEqual([]);
  });
});

// GH-1780: bless run 45837419814 captured three identical sets and then died here, because the dispatched branch carried
// baselines that differ from dev's and the capture sat in the work tree as modified tracked files, so a plain
// `git checkout -B ... origin/dev` aborted. This runs the step's own script against a real local repository and remote.
describe('the bless commit step, run for real against a local remote (GH-1780)', { timeout: STUB_RUN_TIMEOUT_MS }, () => {
  const git = spawnSync('git', ['--version']).status === 0;
  const body = steps(WORKFLOW).find((s) => /^Commit the new baseline/.test(s.name))?.body ?? '';
  const script = (body.split(/^ {8}run: \|\n/m)[1] ?? '').split('\n').map((l) => l.slice(10)).join('\n');

  /** A dev whose baseline says "dev", a branch that carries "branch", and a capture that says "captured" over it. */
  function commitStep(direct: boolean): { status: number | null; out: string; remoteFile: (ref: string) => string } {
    let files: Record<string, string> = {};
    const dir = mkdtempSync(join(tmpdir(), 'bless-commit-'));
    const sh = (cwd: string, cmd: string) => spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });
    try {
      const id = 'user.name=t';
      sh(dir, `git init -q --bare remote.git && git clone -q remote.git work 2>/dev/null; cd work && git -c ${id} -c user.email=t@t checkout -q -b dev && mkdir -p tools/golden-baselines/env && printf dev > tools/golden-baselines/env/a.png && git add . && git -c ${id} -c user.email=t@t commit -q -m dev && git push -q origin dev && git checkout -q -b feature && printf branch > tools/golden-baselines/env/a.png && git -c ${id} -c user.email=t@t commit -q -am branch`);
      const work = join(dir, 'work');
      writeFileSync(join(work, 'tools/golden-baselines/env/a.png'), 'captured');
      // GH-1927: the dispatched ref carries the scoped-write script the step parks and runs (it ships with the workflow).
      mkdirSync(join(work, 'tools/ci'), { recursive: true });
      copyFileSync(fileURLToPath(new URL('../../ci/bless-scoped.mjs', import.meta.url)), join(work, 'tools/ci/bless-scoped.mjs'));
      writeFileSync(join(dir, 'stub.sh'), 'gh() { echo https://example.invalid/pull/1; }\nsource "$STUBDIR/script.sh"\n');
      writeFileSync(join(dir, 'script.sh'), script);
      const r = spawnSync('bash', [join(dir, 'stub.sh')], {
        cwd: work,
        env: { PATH: process.env.PATH, HOME: dir, STUBDIR: dir, REASON: 'r', SCENARIO: '', DIRECT: direct ? 'true' : 'false', GH_TOKEN: 'x', GITHUB_RUN_ID: '77', GITHUB_SHA: 'abcdef0123', GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), GITHUB_SERVER_URL: 'https://example.invalid', GITHUB_REPOSITORY: 'o/r' },
        encoding: 'utf8',
      });
      const read = (ref: string) => sh(join(dir, 'remote.git'), `git show ${ref}:tools/golden-baselines/env/a.png`).stdout;
      files = { dev: read('dev'), 'visual-bless/77': read('visual-bless/77') };
      return { status: r.status, out: r.stdout + r.stderr, remoteFile: (ref) => files[ref] ?? '' };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.skipIf(!git)('extracts the step', () => {
    expect(script).toContain('git checkout');
  });
  it.skipIf(!git)('the review-PR path lands the capture on visual-bless/<run> even when the dispatched ref carries other baselines', () => {
    const r = commitStep(false);
    expect(r.out).not.toContain('would be overwritten');
    expect(r.status).toBe(0);
    expect(r.remoteFile('visual-bless/77')).toBe('captured');
    expect(r.remoteFile('dev')).toBe('dev');
  });
  it.skipIf(!git)('the direct path lands the capture on dev the same way', () => {
    const r = commitStep(true);
    expect(r.out).not.toContain('would be overwritten');
    expect(r.status).toBe(0);
    expect(r.remoteFile('dev')).toBe('captured');
  });
});
