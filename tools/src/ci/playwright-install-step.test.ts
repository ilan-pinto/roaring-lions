// GH-2546 round 2: every "Install Playwright ..." step of ci.yml, RUN. `--with-deps` runs apt-get update and apt-get install on
// every run (0.3 to 1.1 min) even when the runner image already has every package; each step now asks first with
// `playwright install-deps --dry-run <browsers>` (Playwright 1.65: `apt-get install -s` over the same package list, exit
// non-zero when any package is missing or the simulation fails) and pays for apt only then. Here each step's `run:` body is read
// out of the workflow and executed with bash; `pnpm` and `sleep` are stubs that log their arguments, and the stub `pnpm` answers
// the dry run with the exit code a test chooses.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CI_YML, jobIds, job, steps } from './ci-yml';

/** The dedented `run: |` body of one step's text. */
function runBody(step: string): string {
  const lines = step.split('\n');
  const at = lines.findIndex((l) => l.trim() === 'run: |');
  if (at < 0) return '';
  const indent = lines[at].length - lines[at].trimStart().length + 2;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && l.length - l.trimStart().length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

const INSTALLS = jobIds().flatMap((id) =>
  steps(job(id))
    .filter((s) => /\n {8}name: Install Playwright|^ {6}- name: Install Playwright/.test(s))
    .map((s) => ({ id, name: /name: (Install Playwright[^\n]*)/.exec(s)?.[1] ?? '', body: runBody(s) })),
);

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Run `body` with stub pnpm and sleep. The dry run exits `dryRun`; every install exits `install`. */
function run(body: string, dryRun: number, install: number): { code: number; calls: string[] } {
  const d = mkdtempSync(path.join(os.tmpdir(), 'pw-step-'));
  dirs.push(d);
  const log = path.join(d, 'calls.log');
  const stub = (name: string, text: string) => {
    writeFileSync(path.join(d, name), `#!/bin/bash\n${text}\n`);
    chmodSync(path.join(d, name), 0o755);
  };
  stub('pnpm', `echo "pnpm $*" >> "${log}"\ncase "$*" in *install-deps\\ --dry-run*) exit ${dryRun};; *) exit ${install};; esac`);
  stub('sleep', `echo "sleep $*" >> "${log}"`);
  const r = spawnSync('bash', ['-c', body], { env: { PATH: `${d}:${process.env.PATH ?? ''}` }, encoding: 'utf8' });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: r.status ?? -1, calls };
}

describe('the Playwright install steps are found', () => {
  it('ci.yml has eight, one per browser job, each with a body', () => {
    expect(INSTALLS.map((s) => s.id).sort()).toEqual(['gates-core', 'memory', 'visual-backends', 'visual-engines', 'visual-parity', 'visual-routes', 'visual-scenes', 'visual-shots']);
    for (const s of INSTALLS) expect(s.body.length, s.id).toBeGreaterThan(50);
  });
  it('no step anywhere in ci.yml installs with --with-deps unconditionally', () => {
    expect(CI_YML).not.toMatch(/playwright install --with-deps/);
  });
});

describe.each(INSTALLS.map((s) => [`${s.id}: ${s.name}`, s] as const))('%s', (_label, s) => {
  const browsers = /install-deps --dry-run ([a-z ]+?); then$/m.exec(s.body)?.[1] ?? '';
  it('asks about the same browsers it installs', () => {
    expect(browsers).not.toBe('');
    expect(s.body).toContain(`playwright install $deps ${browsers} && exit 0`);
  });
  it('every package present: installs the browsers without apt, once', () => {
    const r = run(s.body, 0, 0);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([`pnpm --filter @lions/tools exec playwright install-deps --dry-run ${browsers}`, `pnpm --filter @lions/tools exec playwright install ${browsers}`]);
  });
  it('a package missing (or the dry run failing): installs WITH the system packages', () => {
    const r = run(s.body, 1, 0);
    expect(r.code).toBe(0);
    expect(r.calls[1]).toBe(`pnpm --filter @lions/tools exec playwright install --with-deps ${browsers}`);
  });
  it('an install that keeps failing is tried three times, 30 s apart, then fails the step', () => {
    const r = run(s.body, 1, 1);
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c.includes('playwright install --with-deps')).length).toBe(3);
    expect(r.calls.filter((c) => c === 'sleep 30').length).toBe(3);
  });
});
