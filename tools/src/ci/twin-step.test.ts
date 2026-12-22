// GH-1882: the "Twin check (same-PR rule)" STEP of ci.yml, run for real. twin-check.ts was always right about merge-bases
// (twin-check.test.ts); the step around it fetched `origin HEAD` last, so FETCH_HEAD was MAIN's tip, and every PR was diffed against
// merge-base(main, HEAD) instead of merge-base(PR base, HEAD): while main lags dev, a PR was charged for twin changes made on dev
// since the last promotion, and the deepen loop could fail outright. Nothing ever ran the step, so it is run here: the `run:` block is
// read out of ci.yml, executed with bash in a shallow clone of a merge commit (what `actions/checkout` leaves on a pull_request) with a
// local origin, and the base it hands twin-check is judged by twin-check itself on that clone. Only `pnpm` is a stub.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { realIo, runTwinCheck } from './twin-check';
import { pathToFileURL } from 'node:url';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const FOG = 'packages/render/src/three/fog-pass.ts';
const FOG_NODE = 'packages/render/src/three/fog-pass.node.ts';

/** The `run:` body of the step called `name`, dedented, with `${{ github.base_ref }}` left in place. */
function stepRun(yml: string, name: string): string {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) throw new Error(`no step named "${name}"`);
  const stepIndent = lines[at].length - lines[at].trimStart().length;
  let i = at + 1;
  while (i < lines.length && lines[i].trim() !== 'run: |') {
    const ind = lines[i].length - lines[i].trimStart().length;
    if (lines[i].trim() !== '' && ind <= stepIndent) throw new Error(`step "${name}" has no run block`);
    i++;
  }
  const body: string[] = [];
  const runIndent = lines[i].length - lines[i].trimStart().length;
  for (i++; i < lines.length; i++) {
    const ind = lines[i].length - lines[i].trimStart().length;
    if (lines[i].trim() !== '' && ind <= runIndent) break;
    body.push(lines[i].slice(runIndent + 2));
  }
  return body.join('\n');
}

/** The whole text of the step called `name`: its `- name:` line down to the next line at or above its indent. */
function stepBlock(yml: string, name: string): string {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) throw new Error(`no step named "${name}"`);
  const indent = lines[at].length - lines[at].trimStart().length;
  let end = at + 1;
  while (end < lines.length && (lines[end].trim() === '' || lines[end].length - lines[end].trimStart().length > indent)) end++;
  return lines.slice(at, end).join('\n');
}

const STEP_NAME = 'Twin check (same-PR rule)';
const STEP = stepRun(ci, STEP_NAME);

interface World {
  /** The shallow clone the step runs in (HEAD = the PR's merge commit, depth 1). */
  clone: string;
  /** Advance dev by `n` empty commits AFTER the merge commit was made (the base moves on). */
  bin: string;
}

function git(cwd: string, ...a: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' }).trim();
}

/**
 * main (m1) <- dev (m1, then `devCommits` ...) <- the PR branch, cut from dev BEFORE the dev-only legacy change. `refs/pull/1/merge` is
 * the PR merged into dev's tip. After it, dev moves on by `devAfter` empty commits. The origin's HEAD is main, as GitHub's default branch.
 */
function world(opts: { prTouchesLegacy?: boolean; devAfter?: number; unrelatedBase?: boolean; staleMerge?: boolean } = {}): World {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'twin-step-'));
  const w = path.join(dir, 'work');
  mkdirSync(w);
  git(w, 'init', '-q', '-b', 'main');
  mkdirSync(path.join(w, 'packages/render/src/three'), { recursive: true });
  for (const f of [FOG, FOG_NODE, 'other.txt']) writeFileSync(path.join(w, f), 'a\nb\nc\n');
  git(w, 'add', '.');
  git(w, 'commit', '-q', '-m', 'm1');
  git(w, 'checkout', '-q', '-b', 'dev');
  git(w, 'commit', '-q', '--allow-empty', '-m', 'd0'); // the point the PR was cut from
  git(w, 'checkout', '-q', '-b', 'pr');
  writeFileSync(path.join(w, opts.prTouchesLegacy === true ? FOG : 'other.txt'), 'a\nb\nPR EDIT\n');
  git(w, 'commit', '-q', '-am', 'pr work');
  git(w, 'checkout', '-q', 'dev');
  // dev-only change to a twinned legacy file (its PR was exempted, or the twin followed in another PR): not this PR's doing.
  writeFileSync(path.join(w, FOG), 'DEV-ONLY EDIT\nb\nc\n');
  git(w, 'commit', '-q', '-am', 'd1: dev moves a legacy file');
  git(w, 'checkout', '-q', '-b', 'merge');
  git(w, 'merge', '-q', '--no-ff', '-m', 'merge pr into dev', 'pr');
  git(w, 'update-ref', 'refs/pull/1/merge', 'HEAD');
  git(w, 'update-ref', 'refs/pull/1/head', 'pr'); // GitHub keeps the PR's own head under refs/pull/<n>/head
  git(w, 'checkout', '-q', 'dev');
  if (opts.unrelatedBase === true) {
    git(w, 'checkout', '-q', '--orphan', 'dev2');
    git(w, 'rm', '-rfq', '.');
    writeFileSync(path.join(w, 'x.txt'), 'x\n');
    git(w, 'add', 'x.txt');
    git(w, 'commit', '-q', '-m', 'an unrelated root');
    git(w, 'branch', '-M', 'dev');
  }
  for (let i = 0; i < (opts.devAfter ?? 0); i++) git(w, 'commit', '-q', '--allow-empty', '-m', `dev ${i}`);
  const origin = path.join(dir, 'origin.git');
  git(dir, 'clone', '-q', '--mirror', w, origin);
  git(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  // what actions/checkout leaves on a pull_request: the merge commit at depth 1, detached.
  const clone = path.join(dir, 'clone');
  mkdirSync(clone);
  git(clone, 'init', '-q');
  git(clone, 'remote', 'add', 'origin', pathToFileURL(origin).href);
  git(clone, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', '+refs/pull/1/merge:refs/remotes/pull/1/merge');
  git(clone, 'checkout', '-q', '--detach', 'refs/remotes/pull/1/merge');
  if (opts.staleMerge === true) {
    // GH-1939: the run's merge commit is no longer the PR's merge ref. dev moves on, GitHub recomputes refs/pull/1/merge onto a NEW merge commit, and the commit this run
    // checked out stays on the server as an unreachable object whose parents it will not walk. Here the server serves only reachable shas, which is the same refusal.
    git(w, 'checkout', '-q', 'dev');
    git(w, 'commit', '-q', '--allow-empty', '-m', 'd2: dev moves on after the run began');
    git(w, 'checkout', '-q', '-b', 'merge2');
    git(w, 'merge', '-q', '--no-ff', '--allow-unrelated-histories', '-m', 'merge pr into the newer dev', 'pr');
    git(w, 'push', '-q', '--force', origin, 'merge2:refs/pull/1/merge', 'dev:refs/heads/dev');
    git(origin, 'update-ref', '-d', 'refs/heads/merge'); // the old merge commit is on no ref now
    git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'false');
    git(origin, 'config', 'uploadpack.allowReachableSHA1InWant', 'true');
  }
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$STUB_OUT"\n');
  chmodSync(path.join(bin, 'pnpm'), 0o755);
  return { clone, bin };
}

/** Runs the step as ci.yml has it, then twin-check on the base the step handed it. */
function runStep(w: World): { stepCode: number; stderr: string; args?: string[]; check?: { code: number; out: string[] } } {
  const out = path.join(w.bin, 'args.txt');
  const r = spawnSync('bash', ['-e', '-c', STEP], {
    cwd: w.clone,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${w.bin}:${process.env.PATH}`, STUB_OUT: out, BASE_REF: 'dev', PR_NUMBER: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  if (r.status !== 0) return { stepCode: r.status ?? -1, stderr: `${r.stdout}${r.stderr}` };
  const args = readFileSync(out, 'utf8').split('\n').filter((a) => a.length > 0);
  const base = args.find((a) => a.startsWith('--base='));
  if (base === undefined) throw new Error('the step never called twin-check with --base');
  const lines: string[] = [];
  const code = runTwinCheck([base], { ...realIo, root: w.clone, log: (l) => lines.push(l), err: (l) => lines.push(l) });
  return { stepCode: 0, stderr: r.stderr, args, check: { code, out: lines } };
}

// GH-1974: every case but the first two builds throwaway repos and runs the step's git against them (the deepen loop fetches
// 250 commits one deepening at a time). On a loaded runner that ran 5.37 s against vitest's 5 s default; on RL Mac, under load,
// the deepen loop took 17.8 s, the two no-merge-base refusals 6.5 s and 7.0 s. 60 s is 3.4x the slowest run measured.
describe('the twin-check step of ci.yml (GH-1882)', { timeout: 60_000 }, () => {
  it('reads the step out of the workflow, and it is the twin check', () => {
    expect(STEP).toContain('twin-check.ts');
  });

  it('keeps expressions out of the script: no `${{` in the run block, and the base ref arrives through the step\'s env', () => {
    // The script above runs as written, so an expression left in it would not be expanded here and would pass unseen: it is refused outright.
    expect(STEP).not.toContain('${{');
    const block = stepBlock(ci, STEP_NAME);
    const env = block.slice(block.indexOf('env:'), block.indexOf('run: |'));
    expect(env).toMatch(/^\s+BASE_REF: \$\{\{ github\.base_ref \}\}\s*$/m);
    expect(env).toMatch(/^\s+PR_NUMBER: \$\{\{ github\.event\.pull_request\.number \}\}\s*$/m);
    expect(block.indexOf('env:')).toBeGreaterThan(-1);
  });

  it('does NOT charge a PR for a legacy-file change made on dev after it was cut (main lags dev)', () => {
    const r = runStep(world());
    expect(r.stepCode, r.stderr).toBe(0);
    expect(r.check?.out.join('\n')).toContain('1 changed file(s)'); // other.txt, the PR's own
    expect(r.check?.code).toBe(0);
    // The exact call: the tools package's tsx runs twin-check on the named base, and nothing follows it.
    expect(r.args).toEqual(['--filter', '@lions/tools', 'exec', 'tsx', 'src/ci/twin-check.ts', '--base=origin/dev']);
  });

  it('still FAILS a PR that changes the legacy file without its twin', () => {
    const r = runStep(world({ prTouchesLegacy: true }));
    expect(r.stepCode, r.stderr).toBe(0);
    expect(r.check?.out.join('\n')).toContain('VIOLATION');
    expect(r.check?.code).toBe(1);
  });

  it('finds the merge-base when the base has moved 250 commits since the merge commit was made (the deepen loop)', () => {
    const r = runStep(world({ devAfter: 250 }));
    expect(r.stepCode, r.stderr).toBe(0);
    expect(r.check?.out.join('\n')).toContain('1 changed file(s)');
    expect(r.check?.code).toBe(0);
  });

  it('fails the STEP with a message that names the missing merge-base when there is none', () => {
    const r = runStep(world({ unrelatedBase: true }));
    expect(r.stepCode).not.toBe(0);
    expect(r.stderr).toContain('merge-base');
  });

  // GH-1939: a re-run (or a run whose merge ref GitHub recomputed) keeps a merge sha the server will not deepen: it stays shallow with no parents and no merge-base is ever found.
  // The step falls back to the PR's own head through refs/pull/<n>/head, and diffs THAT against the base's merge-base: the same question, what did this PR change.
  it('GH-1939: a STALE merge commit (unreachable, no parents served) still finds the base through the PR head, and diffs only the PR\'s own change', () => {
    const w = world({ staleMerge: true });
    // The fixture is the failure: the checked-out commit has no parents, so the base cannot be reached from it.
    expect(spawnSync('git', ['rev-list', '--parents', '-n1', 'HEAD'], { cwd: w.clone, encoding: 'utf8' }).stdout.trim().split(' ')).toHaveLength(1);
    const r = runStep(w);
    expect(r.stepCode, r.stderr).toBe(0);
    expect(r.check?.out.join('\n')).toContain('1 changed file(s)'); // other.txt, the PR's own: dev's legacy-file edit is not charged to it
    expect(r.check?.code).toBe(0);
  });

  it('GH-1939: the fallback still FAILS a PR that changes the legacy file without its twin', () => {
    const r = runStep(world({ staleMerge: true, prTouchesLegacy: true }));
    expect(r.stepCode, r.stderr).toBe(0);
    expect(r.check?.out.join('\n')).toContain('VIOLATION');
    expect(r.check?.code).toBe(1);
  });

  it('GH-1939: the refusal stays when there is no merge-base at all, on the merge commit AND on the PR head', () => {
    const r = runStep(world({ staleMerge: true, unrelatedBase: true }));
    expect(r.stepCode).not.toBe(0);
    expect(r.stderr).toContain('merge-base');
  });
});
