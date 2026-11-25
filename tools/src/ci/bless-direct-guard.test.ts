// Q6 (code factory design §0, the lead, 24 Nov 2026): the bless workflow's `direct: true` path commits a baseline to
// dev with no review PR, so it is lead-only. This reads the workflow file CI runs and pins the guard: a step that
// refuses when `direct` is set and the actor is not the repository owner, placed before any checkout, capture or
// commit. Line based, like job-timeouts.test.ts: the workflow is plain block YAML.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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
    const timeout = /^ {4}timeout-minutes: (\d+)$/m.exec(WORKFLOW);
    expect(Number(timeout?.[1])).toBeGreaterThanOrEqual(100);
  });

  it('uses the triggering actor, never github.actor (which survives a re-run)', () => {
    const code = WORKFLOW.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/github\.actor\b/);
    expect(code.match(/github\.triggering_actor/g)).toHaveLength(2);
  });
});

describe('the bless capture step, run for real with a stub pnpm (Q6)', () => {
  const bash = spawnSync('bash', ['-c', 'command -v sha256sum xargs']).status === 0;
  const body = steps(WORKFLOW).find((s) => /^Capture a new baseline/.test(s.name))?.body ?? '';
  const script = (body.split(/^ {8}run: \|\n/m)[1] ?? '').split('\n').map((l) => l.slice(10)).join('\n');

  /** Runs the step's own script; the stub pnpm writes two PNGs, and `differAt` changes one of them on that run. */
  function capture(runs: number, differAt: number | null): number | null {
    const dir = mkdtempSync(join(tmpdir(), 'bless-guard-'));
    try {
      mkdirSync(join(dir, 'tools/golden-baselines/env'), { recursive: true });
      writeFileSync(join(dir, 'script.sh'), script);
      writeFileSync(join(dir, 'stub.sh'), [
        'pnpm() {',
        '  n=$(( $(cat "$STUBDIR/n" 2>/dev/null || echo 0) + 1 )); echo $n > "$STUBDIR/n"',
        '  printf same > tools/golden-baselines/env/a.png',
        `  if [ "$n" = "${differAt ?? 0}" ]; then printf different > tools/golden-baselines/env/b.png; else printf same > tools/golden-baselines/env/b.png; fi`,
        '}',
        'source "$STUBDIR/script.sh"',
      ].join('\n'));
      const r = spawnSync('bash', [join(dir, 'stub.sh')], {
        cwd: dir,
        env: { PATH: process.env.PATH, STUBDIR: dir, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), REASON: 'r', SCENARIO: '', RUNS: String(runs) },
      });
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
});
