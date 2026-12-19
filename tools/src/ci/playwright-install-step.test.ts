// GH-2546 round 2: every "Install Playwright ..." step of ci.yml, RUN. `--with-deps` runs apt-get update and apt-get install on
// every run (0.3 to 1.1 min) even when the runner image already has every package; each step now asks first with
// `playwright install-deps --dry-run <browsers>` (Playwright 1.65: `apt-get install -s` over the same package list, exit
// non-zero when any package is missing or the simulation fails) and pays for apt only then. Here each step's `run:` body is read
// out of the workflow and executed with bash; `pnpm` and `sleep` are stubs that log their arguments, and the stub `pnpm` answers
// the dry run with the exit code a test chooses. GH-2760: the body runs the real tools/ci/apt-drop-microsoft.sh from the repo root,
// against a scratch /etc/apt (APT_ETC) holding the runner's Microsoft source, on the apt path only.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const MS_LIST = 'deb [arch=amd64,armhf,arm64] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n';
const UBUNTU_LIST = 'deb http://azure.archive.ubuntu.com/ubuntu resolute main\n';

/** Run `body` with stub pnpm and sleep, from the repo root, over a scratch /etc/apt whose sources.list.d holds `apt`. The dry run
 * exits `dryRun`; every install exits `install`. `apt` comes back as the names left in sources.list.d. */
function run(body: string, dryRun: number, install: number, sources: Record<string, string> = { 'microsoft-prod.list': MS_LIST }): { code: number; calls: string[]; apt: string[] } {
  const d = mkdtempSync(path.join(os.tmpdir(), 'pw-step-'));
  dirs.push(d);
  const etc = path.join(d, 'etc-apt');
  mkdirSync(path.join(etc, 'sources.list.d'), { recursive: true });
  for (const [name, text] of Object.entries(sources)) writeFileSync(path.join(etc, 'sources.list.d', name), text);
  const log = path.join(d, 'calls.log');
  const stub = (name: string, text: string) => {
    writeFileSync(path.join(d, name), `#!/bin/bash\n${text}\n`);
    chmodSync(path.join(d, name), 0o755);
  };
  stub('pnpm', `echo "pnpm $*" >> "${log}"\ncase "$*" in *install-deps\\ --dry-run*) exit ${dryRun};; *) exit ${install};; esac`);
  stub('sleep', `echo "sleep $*" >> "${log}"`);
  const r = spawnSync('bash', ['-c', body], { cwd: REPO, env: { PATH: `${d}:${process.env.PATH ?? ''}`, APT_ETC: etc }, encoding: 'utf8' });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: r.status ?? -1, calls, apt: readdirSync(path.join(etc, 'sources.list.d')).sort() };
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
  it('every package present: installs the browsers without apt, once, and leaves the apt sources alone', () => {
    const r = run(s.body, 0, 0);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([`pnpm --filter @lions/tools exec playwright install-deps --dry-run ${browsers}`, `pnpm --filter @lions/tools exec playwright install ${browsers}`]);
    expect(r.apt).toEqual(['microsoft-prod.list']);
  });
  it('a package missing (or the dry run failing): moves the Microsoft source aside (GH-2760), then installs WITH the system packages', () => {
    const r = run(s.body, 1, 0, { 'microsoft-prod.list': MS_LIST, 'ubuntu.list': UBUNTU_LIST });
    expect(r.code).toBe(0);
    expect(r.calls[1]).toBe(`pnpm --filter @lions/tools exec playwright install --with-deps ${browsers}`);
    expect(r.apt).toEqual(['ubuntu.list']);
  });
  it('the script refusing (a Microsoft source that also names another host) fails the step before any install', () => {
    const r = run(s.body, 1, 0, { 'mixed.list': MS_LIST + UBUNTU_LIST });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([`pnpm --filter @lions/tools exec playwright install-deps --dry-run ${browsers}`]);
    expect(r.apt).toEqual(['mixed.list']);
  });
  it('an install that keeps failing is tried three times, 30 s apart, then fails the step', () => {
    const r = run(s.body, 1, 1);
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c.includes('playwright install --with-deps')).length).toBe(3);
    expect(r.calls.filter((c) => c === 'sleep 30').length).toBe(3);
  });
});
