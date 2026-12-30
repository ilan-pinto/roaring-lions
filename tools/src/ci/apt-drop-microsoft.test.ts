// GH-2760: tools/ci/apt-drop-microsoft.sh, RUN against scratch apt directories (APT_ETC), and every workflow step that runs apt
// through Playwright calls it first. On 19 Dec the runner's packages.microsoft.com source answered 403 "no longer signed" on
// some edges; `apt-get update` exited 100 and visual-engines failed all three tries. The script moves that source, and only
// that source, out of apt's lists, so every other apt failure still fails the step.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { job, jobIds, scopeRuns, steps } from './ci-yml';

const SCRIPT = fileURLToPath(new URL('../../../tools/ci/apt-drop-microsoft.sh', import.meta.url));
const WORKFLOWS = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));

// Literal fixtures, shaped like the ubuntu-26.04 image's own files.
const UBUNTU_SOURCES = [
  'Types: deb',
  'URIs: http://azure.archive.ubuntu.com/ubuntu/',
  'Suites: resolute resolute-updates resolute-backports',
  'Components: main universe restricted multiverse',
  'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg',
  '',
].join('\n');
const MS_LIST = 'deb [arch=amd64,armhf,arm64] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n';
const MS_SOURCES = ['Types: deb', 'URIs: https://packages.microsoft.com/ubuntu/26.04/prod', 'Suites: resolute', 'Components: main', ''].join('\n');

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A scratch /etc/apt holding `parts` under sources.list.d (and `main` as sources.list, when given). */
function aptEtc(parts: Record<string, string>, main?: string): string {
  const etc = mkdtempSync(path.join(os.tmpdir(), 'apt-etc-'));
  dirs.push(etc);
  mkdirSync(path.join(etc, 'sources.list.d'));
  for (const [name, text] of Object.entries(parts)) writeFileSync(path.join(etc, 'sources.list.d', name), text);
  if (main !== undefined) writeFileSync(path.join(etc, 'sources.list'), main);
  return etc;
}
const run = (etc: string, pathPrefix = '') =>
  spawnSync('bash', [SCRIPT], { env: { PATH: `${pathPrefix}${process.env.PATH ?? ''}`, APT_ETC: etc }, encoding: 'utf8' });
const listed = (etc: string, sub = 'sources.list.d') => (existsSync(path.join(etc, sub)) ? readdirSync(path.join(etc, sub)).sort() : []);

describe('tools/ci/apt-drop-microsoft.sh', () => {
  it('moves a one-line .list for packages.microsoft.com aside and leaves the Ubuntu archive in place', () => {
    const etc = aptEtc({ 'ubuntu.sources': UBUNTU_SOURCES, 'microsoft-prod.list': MS_LIST });
    const r = run(etc);
    expect(r.status, r.stderr).toBe(0);
    expect(listed(etc)).toEqual(['ubuntu.sources']);
    expect(listed(etc, 'sources.list.d.off')).toEqual(['microsoft-prod.list']);
    expect(readFileSync(path.join(etc, 'sources.list.d', 'ubuntu.sources'), 'utf8')).toBe(UBUNTU_SOURCES);
    // the log says what it moved, with the line apt would have read
    expect(r.stdout).toContain('microsoft-prod.list');
    expect(r.stdout).toContain('https://packages.microsoft.com/ubuntu/26.04/prod');
  });
  it('moves a deb822 .sources file for it too, and every such file', () => {
    const etc = aptEtc({ 'ubuntu.sources': UBUNTU_SOURCES, 'microsoft-prod.sources': MS_SOURCES, 'azure-cli.list': MS_LIST });
    expect(run(etc).status).toBe(0);
    expect(listed(etc)).toEqual(['ubuntu.sources']);
    expect(listed(etc, 'sources.list.d.off')).toEqual(['azure-cli.list', 'microsoft-prod.sources']);
  });
  it('does nothing, and succeeds, when no source names it (an image without it, or a commented-out line)', () => {
    const etc = aptEtc({ 'ubuntu.sources': UBUNTU_SOURCES, 'old.list': `# ${MS_LIST}` });
    const r = run(etc);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('no apt source names packages.microsoft.com');
    expect(listed(etc)).toEqual(['old.list', 'ubuntu.sources']);
    expect(existsSync(path.join(etc, 'sources.list.d.off'))).toBe(false);
  });
  it('refuses, moving nothing, a file that also names another host: that would drop the Ubuntu archive with it', () => {
    const etc = aptEtc({ 'mixed.list': `${MS_LIST}deb http://azure.archive.ubuntu.com/ubuntu resolute main\n`, 'microsoft-prod.list': MS_LIST });
    const r = run(etc);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('azure.archive.ubuntu.com');
    expect(listed(etc)).toEqual(['microsoft-prod.list', 'mixed.list']);
    expect(existsSync(path.join(etc, 'sources.list.d.off'))).toBe(false);
  });
  it('refuses a mixed deb822 .sources file the same way', () => {
    const etc = aptEtc({ 'mixed.sources': `${MS_SOURCES}\n${UBUNTU_SOURCES}` });
    expect(run(etc).status).toBe(1);
    expect(listed(etc)).toEqual(['mixed.sources']);
  });
  it('a commented-out other host does not make a Microsoft file mixed', () => {
    const etc = aptEtc({ 'microsoft-prod.list': `# deb http://azure.archive.ubuntu.com/ubuntu resolute main\n${MS_LIST}` });
    expect(run(etc).status).toBe(0);
    expect(listed(etc, 'sources.list.d.off')).toEqual(['microsoft-prod.list']);
  });
  it('refuses when sources.list itself names it, which it does not edit, and moves nothing', () => {
    const etc = aptEtc({ 'ubuntu.sources': UBUNTU_SOURCES, 'microsoft-prod.list': MS_LIST }, MS_LIST);
    const r = run(etc);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('sources.list names packages.microsoft.com');
    expect(listed(etc)).toEqual(['microsoft-prod.list', 'ubuntu.sources']);
    expect(existsSync(path.join(etc, 'sources.list.d.off'))).toBe(false);
  });
  it('finds the host in a large file: a match never stops reading early, so pipefail cannot turn it into no match', () => {
    // lines the comment filter passes on (no host in them), so the filter is still writing when the match is found
    const filler = 'X-Filler: a line that names no host, to make the file large\n'.repeat(20_000);
    const etc = aptEtc({ 'microsoft-prod.list': `${MS_LIST}${filler}` });
    expect(run(etc).status).toBe(0);
    expect(listed(etc, 'sources.list.d.off')).toEqual(['microsoft-prod.list']);
  });
  it('moves through sudo when sources.list.d is not writable (the runner user), and without it when it is', () => {
    const etc = aptEtc({ 'microsoft-prod.list': MS_LIST });
    const bin = mkdtempSync(path.join(os.tmpdir(), 'apt-sudo-'));
    dirs.push(bin);
    const log = path.join(bin, 'log');
    // stands in for root: logs, makes the directory writable for the command, runs it
    writeFileSync(path.join(bin, 'sudo'), `#!/bin/bash\necho "sudo $1" >> "${log}"\nchmod u+w "${path.join(etc, 'sources.list.d')}"\n"$@"\n`);
    chmodSync(path.join(bin, 'sudo'), 0o755);
    chmodSync(path.join(etc, 'sources.list.d'), 0o555);
    const r = run(etc, `${bin}:`);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['sudo mkdir', 'sudo mv']);
    expect(listed(etc, 'sources.list.d.off')).toEqual(['microsoft-prod.list']);
    // writable: no sudo at all
    const etc2 = aptEtc({ 'microsoft-prod.list': MS_LIST });
    rmSync(log);
    expect(run(etc2, `${bin}:`).status).toBe(0);
    expect(existsSync(log)).toBe(false);
  });
});

/** Every step of every workflow, with its file and job. */
const ALL_STEPS = readdirSync(WORKFLOWS)
  .filter((f) => /\.ya?ml$/.test(f))
  .flatMap((file) => {
    const text = readFileSync(path.join(WORKFLOWS, file), 'utf8');
    return jobIds(text).flatMap((id) => steps(job(id, text)).map((s) => ({ where: `${file} ${id}`, step: s })));
  });
/** The offset of the first line (not a comment) that runs apt against its sources: Playwright's install with its system
 * packages, install-deps that is not a dry run (by name, or through Playwright's `cli.js` where root runs it, GH-2972), or
 * apt-get update/install itself; -1 when there is none. */
function aptAt(step: string): number {
  let at = 0;
  for (const line of step.split('\n')) {
    const code = line.trim().replace(/^run: /, '');
    if (!code.startsWith('#') && /playwright(\/cli\.js)? (install (\$deps|--with-deps) |install-deps (?!--dry-run))|apt-get (-\S+ )*(update|install)\b/.test(code)) return at;
    at += line.length + 1;
  }
  return -1;
}

describe('every workflow step that runs apt moves the Microsoft source aside first', () => {
  const apt = ALL_STEPS.filter((s) => aptAt(s.step) >= 0);
  it('finds them: nine in ci.yml (eight Playwright installs and the ffmpeg install), two in desktop.yml, one each in the two visual-baseline workflows, six in webgpu-noise.yml', () => {
    const count = (f: string) => apt.filter((s) => s.where.startsWith(`${f} `)).length;
    expect([count('ci.yml'), count('desktop.yml'), count('visual-baseline.yml'), count('visual-baseline-bless.yml'), count('webgpu-noise.yml')]).toEqual([9, 2, 1, 1, 6]);
    expect(apt.length).toBe(19);
    expect(apt.filter((s) => s.step.includes('name: Install ffmpeg (audio gate)')).map((s) => s.where)).toEqual(['ci.yml gates-core']);
  });
  it.each(apt.map((s) => [s.where, s.step] as const))('%s', (_where, step) => {
    const call = step.indexOf('bash tools/ci/apt-drop-microsoft.sh');
    expect(call).toBeGreaterThan(-1);
    // before the line that runs apt, so the first try already has it
    expect(call).toBeLessThan(aptAt(step));
  });
});

describe('a change to the script alone runs every job that calls it, though tools/ci/ is otherwise in every safe set', () => {
  // gates-core (runtime), memory (memory) and the visual slices (visual, which reads tools/ci/**) call it; heldout and simgates hold
  // every runtime read by design (scoped-paths.test.ts), as they do tools/ci/requirements-ci.txt.
  it.each(['runtime', 'heldout', 'simgates', 'memory', 'visual'])('%s', (key) => {
    expect(scopeRuns(key, ['tools/ci/apt-drop-microsoft.sh'])).toBe(true);
  });
});
