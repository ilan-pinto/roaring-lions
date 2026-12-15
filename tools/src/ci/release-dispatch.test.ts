// GH-1883: after a promotion, main's `version` job pushes `chore(release): vX [skip ci]`. The main -> dev back-merge PR's head is that
// commit, and a commit carrying the skip marker gets no `push` or `pull_request` run, so dev's required checks (gates, determinism,
// memory) never report on it and the merge is refused (PR 1881, 29 Nov; rebuilt by hand as PR 1890). A `workflow_dispatch` run is not
// skipped by the marker, and the dispatch is one of the two events GITHUB_TOKEN may start, so the version job dispatches ci.yml on main
// right after it pushes: the dispatched run's checks attach to main's tip, which IS the back-merge PR's head.
//
// The step is run for real here (the `run:` block out of ci.yml, executed with bash against a local origin; only `gh` is a stub that
// records its arguments), and the permission, placement and guard are pinned on the workflow text.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const STEP_NAME = 'Dispatch ci on the release commit (the back-merge PR head)';

const versionJob = ((): string => {
  const at = ci.indexOf('\n  version:\n');
  if (at < 0) throw new Error('no version job');
  return ci.slice(at + 1);
})();

/** The text of the step called `name` inside `block`: its `- name:` line down to the next step at the same indent. */
function stepBlock(block: string, name: string): string {
  const lines = block.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) throw new Error(`no step named "${name}"`);
  const indent = lines[at].length - lines[at].trimStart().length;
  let end = at + 1;
  while (end < lines.length && (lines[end].trim() === '' || lines[end].length - lines[end].trimStart().length > indent)) end++;
  return lines.slice(at, end).join('\n');
}

/** The dedented body of a step's `run: |`. */
function runOf(step: string): string {
  const lines = step.split('\n');
  const at = lines.findIndex((l) => l.trim() === 'run: |');
  if (at < 0) throw new Error('no run block');
  const indent = lines[at].length - lines[at].trimStart().length;
  const body: string[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const ind = lines[i].length - lines[i].trimStart().length;
    if (lines[i].trim() !== '' && ind <= indent) break;
    body.push(lines[i].slice(indent + 2));
  }
  return body.join('\n');
}

const STEP = ((): string => {
  try {
    return stepBlock(versionJob, STEP_NAME);
  } catch {
    return '';
  }
})();

function git(cwd: string, ...a: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' }).trim();
}

/** A clone whose HEAD is the release commit; `mainMovedOn` puts another commit on origin's main after it. */
function world(opts: { mainMovedOn?: boolean } = {}): { clone: string; bin: string; calls: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'release-dispatch-'));
  const origin = path.join(dir, 'origin.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  const clone = path.join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  writeFileSync(path.join(clone, 'a.txt'), 'promotion merge\n');
  git(clone, 'add', '.');
  git(clone, 'commit', '-q', '-m', 'Merge pull request from dev');
  writeFileSync(path.join(clone, 'package.json'), '{}\n');
  git(clone, 'add', '.');
  git(clone, 'commit', '-q', '-m', 'chore(release): v9.9.9');
  git(clone, 'push', '-q', 'origin', 'HEAD:main');
  if (opts.mainMovedOn === true) {
    const other = path.join(dir, 'other');
    git(dir, 'clone', '-q', origin, other);
    git(other, 'commit', '-q', '--allow-empty', '-m', 'a later push');
    git(other, 'push', '-q', 'origin', 'HEAD:main');
  }
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const calls = path.join(dir, 'gh-calls.txt');
  writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$GH_CALLS"\nexit "${GH_EXIT:-0}"\n');
  chmodSync(path.join(bin, 'gh'), 0o755);
  return { clone, bin, calls };
}

function runStep(w: { clone: string; bin: string; calls: string }, ghExit = 0): { code: number; out: string; ghCalls: string[] } {
  const r = spawnSync('bash', ['-e', '-c', runOf(STEP)], {
    cwd: w.clone,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${w.bin}:${process.env.PATH}`, GH_CALLS: w.calls, GH_EXIT: String(ghExit), GIT_TERMINAL_PROMPT: '0' },
  });
  const ghCalls = ((): string[] => {
    try {
      return readFileSync(w.calls, 'utf8').split('\n').filter((l) => l.length > 0);
    } catch {
      return []; // gh was never called: the stub writes the file on its first call
    }
  })();
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, ghCalls };
}

describe('the release commit gets a ci run (GH-1883)', () => {
  it('the version job has a step that dispatches ci.yml on main', () => {
    expect(STEP, `no step "${STEP_NAME}" in the version job`).not.toBe('');
    expect(runOf(STEP)).toContain('gh workflow run ci.yml --ref main');
  });

  it('it is guarded by a release having been cut, and a failure costs the dispatch only (the tag and the release are already out)', () => {
    expect(STEP).toMatch(/^\s+if: steps\.decide\.outputs\.next != ''\s*$/m);
    expect(STEP).toMatch(/^\s+continue-on-error: true\s*$/m);
  });

  it('it comes right after the push and before the GitHub release step, so a failed release publication cannot skip it', () => {
    const pushAt = versionJob.indexOf('git push origin HEAD:main');
    const stepAt = versionJob.indexOf(`- name: ${STEP_NAME}`);
    const publishAt = versionJob.indexOf('- name: Publish the GitHub release');
    expect(pushAt).toBeGreaterThan(0);
    expect(stepAt).toBeGreaterThan(pushAt);
    expect(publishAt).toBeGreaterThan(stepAt);
  });

  it('the job may dispatch (actions: write beside contents: write) and nothing broader', () => {
    const head = versionJob.slice(0, versionJob.indexOf('\n    steps:')).split('\n');
    const at = head.findIndex((l) => l === '    permissions:');
    expect(at).toBeGreaterThan(0);
    const grants: string[] = [];
    for (let i = at + 1; i < head.length && head[i].startsWith('      '); i++) if (!head[i].trimStart().startsWith('#')) grants.push(head[i].trim());
    expect(grants).toEqual(['contents: write', 'actions: write']);
  });

  it('dispatches once when main is still at the release commit', () => {
    const r = runStep(world());
    expect(r.code, r.out).toBe(0);
    expect(r.ghCalls).toEqual(['workflow run ci.yml --ref main']);
  });

  it('does not dispatch when main has moved on (the later push has its own run), and says so', () => {
    const r = runStep(world({ mainMovedOn: true }));
    expect(r.code, r.out).toBe(0);
    expect(r.ghCalls).toEqual([]);
    expect(r.out).toContain('moved on');
  });

  it('fails the step (so the run shows it) when the dispatch itself is refused', () => {
    const r = runStep(world(), 1);
    expect(r.code).not.toBe(0);
    expect(r.ghCalls).toEqual(['workflow run ci.yml --ref main']);
  });

  it("the factory-manager skill's Promotion section says how: the release step dispatches, how to see the run, and the by-hand command", () => {
    const skill = readFileSync(new URL('../../../.claude/skills/factory-manager/SKILL.md', import.meta.url), 'utf8');
    const at = skill.indexOf('\n## Promotion\n');
    const section = skill.slice(at, skill.indexOf('\n## ', at + 1));
    expect(at).toBeGreaterThan(0);
    expect(section).toContain('dispatches `ci.yml` on `main`');
    expect(section).toContain('gh run list --workflow ci.yml --branch main --event workflow_dispatch');
    expect(section).toContain('gh workflow run ci.yml --ref main');
    expect(section).toContain('GH-1883');
  });
});
