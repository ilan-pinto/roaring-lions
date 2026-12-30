// GH-2546 round 2: the two setup caches.
//   - pip: every job that installs numpy and pillow does it from tools/ci/requirements-ci.txt, through setup-python's pip
//     cache keyed on that file, so the versions are pinned in one place and the download is cached;
//   - ffmpeg (gates-core's audio part): apt's downloaded packages are kept in a cache and offered back to apt's own archive
//     before the unchanged install step, which still runs `apt-get update` and `apt-get install` and takes a cached .deb
//     only when its version and hash match the index. The two shell steps are RUN here, with a scratch apt archive
//     (RL_APT_ARCHIVES) and HOME, and `sudo` stubbed to run its command.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CI_YML, job, jobIds, scopeRuns, steps } from './ci-yml';

const REQUIREMENTS = readFileSync(new URL('../../../tools/ci/requirements-ci.txt', import.meta.url), 'utf8');

describe('pip', () => {
  it('the requirements file pins numpy and pillow exactly, and nothing else', () => {
    const pins = REQUIREMENTS.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'));
    expect(pins.map((l) => l.split('==')[0]).sort()).toEqual(['numpy', 'pillow']);
    for (const l of pins) expect(l).toMatch(/^[a-z]+==\d+\.\d+\.\d+$/);
  });
  const pyJobs = jobIds().filter((id) => job(id).includes('uses: actions/setup-python@'));
  it('the jobs that set up Python are gates-core, gates-test and gates-meshes', () => {
    expect(pyJobs.sort()).toEqual(['gates-core', 'gates-meshes', 'gates-test']);
  });
  it.each(pyJobs)('%s caches pip on the requirements file and installs from it', (id) => {
    const setup = steps(job(id)).find((s) => s.includes('uses: actions/setup-python@')) ?? '';
    expect(setup).toMatch(/\n {10}cache: pip(\n|$)/);
    expect(setup).toMatch(/\n {10}cache-dependency-path: tools\/ci\/requirements-ci\.txt(\n|$)/);
    expect(job(id)).toContain('pip install -r tools/ci/requirements-ci.txt');
  });
  it('a change to the requirements file runs the gates that use Python, though tools/ci/ is otherwise in every safe set', () => {
    for (const key of ['runtime', 'heldout', 'simgates', 'memory']) expect(scopeRuns(key, ['tools/ci/requirements-ci.txt']), key).toBe(true);
    // and its neighbours still do not
    expect(scopeRuns('runtime', ['tools/ci/dev-nightly.mjs'])).toBe(false);
  });
  it('no job installs a Python package by name any more', () => {
    expect(CI_YML).not.toMatch(/pip install (?!-r )/);
  });
  it('the balance report installs the same pins, so an update moves both', () => {
    const yml = readFileSync(new URL('../../../.github/workflows/balance-report.yml', import.meta.url), 'utf8');
    expect(yml.match(/pip install .*/g)).toEqual(['pip install -r tools/ci/requirements-ci.txt']);
  });
});

/** The dedented `run: |` body of the gates-core step named `name`. */
function body(name: string): string {
  const s = steps(job('gates-core')).find((t) => t.includes(`- name: ${name}\n`)) ?? '';
  const lines = s.split('\n');
  const at = lines.findIndex((l) => l.trim() === 'run: |');
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && !l.startsWith('          ')) break;
    out.push(l.slice(10));
  }
  return out.join('\n');
}

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function sandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-cache-'));
  dirs.push(root);
  const home = path.join(root, 'home');
  const archives = path.join(root, 'archives');
  const bin = path.join(root, 'bin');
  for (const d of [home, archives, bin]) mkdirSync(d);
  writeFileSync(path.join(bin, 'sudo'), '#!/bin/bash\nexec "$@"\n');
  chmodSync(path.join(bin, 'sudo'), 0o755);
  const run = (script: string) =>
    spawnSync('bash', ['-c', script], { env: { HOME: home, RL_APT_ARCHIVES: archives, PATH: `${bin}:${process.env.PATH ?? ''}` }, encoding: 'utf8' });
  return { home, archives, run };
}

describe('the ffmpeg package cache', () => {
  const offer = body('Offer the cached ffmpeg packages to apt');
  const keep = body('Keep the ffmpeg packages for the cache');
  it('both steps are found, and sit either side of the unchanged install step', () => {
    expect(offer).toContain('ARCHIVES=');
    expect(keep).toContain('ARCHIVES=');
    const names = steps(job('gates-core')).map((s) => /name: ([^\n]+)/.exec(s)?.[1] ?? '');
    const i = names.indexOf('Install ffmpeg (audio gate)');
    expect(names.indexOf('Offer the cached ffmpeg packages to apt')).toBe(i - 1);
    expect(names.indexOf('Keep the ffmpeg packages for the cache')).toBe(i + 1);
    expect(names.indexOf('Cache the ffmpeg packages (audio gate)')).toBe(i - 2);
  });
  it('the default archive is apt\'s own', () => {
    for (const b of [offer, keep]) expect(b).toContain('ARCHIVES="${RL_APT_ARCHIVES:-/var/cache/apt/archives}"');
  });
  it('a restored cache is copied into the archive', () => {
    const s = sandbox();
    mkdirSync(path.join(s.home, 'ffmpeg-debs'));
    writeFileSync(path.join(s.home, 'ffmpeg-debs', 'ffmpeg_6.1_amd64.deb'), 'x');
    writeFileSync(path.join(s.home, 'ffmpeg-debs', 'libavcodec60_6.1_amd64.deb'), 'y');
    const r = s.run(offer);
    expect(r.status).toBe(0);
    expect(readdirSync(s.archives).sort()).toEqual(['ffmpeg_6.1_amd64.deb', 'libavcodec60_6.1_amd64.deb']);
    // `wc -l` pads its number on macOS, not on Linux
    expect(r.stdout).toMatch(/offered\s+2 cached packages/);
  });
  it('an empty or missing cache copies nothing and does not fail', () => {
    const s = sandbox();
    const r = s.run(offer);
    expect(r.status).toBe(0);
    expect(readdirSync(s.archives)).toEqual([]);
    expect(r.stdout).toContain('no cached ffmpeg packages');
  });
  it('after the install, the archive replaces what the cache held (nothing stale carries over)', () => {
    const s = sandbox();
    mkdirSync(path.join(s.home, 'ffmpeg-debs'));
    writeFileSync(path.join(s.home, 'ffmpeg-debs', 'ffmpeg_6.0_amd64.deb'), 'old');
    writeFileSync(path.join(s.archives, 'ffmpeg_6.1_amd64.deb'), 'new');
    const r = s.run(keep);
    expect(r.status).toBe(0);
    expect(readdirSync(path.join(s.home, 'ffmpeg-debs'))).toEqual(['ffmpeg_6.1_amd64.deb']);
    expect(r.stdout).toMatch(/kept\s+1 packages/);
  });
  it('an empty archive leaves an empty (existing) cache directory, and does not fail', () => {
    const s = sandbox();
    const r = s.run(keep);
    expect(r.status).toBe(0);
    expect(existsSync(path.join(s.home, 'ffmpeg-debs'))).toBe(true);
    expect(readdirSync(path.join(s.home, 'ffmpeg-debs'))).toEqual([]);
  });
  it('the keep step runs only when the cache was not an exact hit, and only with the audio part', () => {
    const s = steps(job('gates-core')).find((t) => t.includes('- name: Keep the ffmpeg packages for the cache\n')) ?? '';
    expect(s).toContain("if: ${{ !cancelled() && env.RUN_AUDIO == 'true' && steps.ffmpegdebs.outputs.cache-hit != 'true' }}");
  });
});
