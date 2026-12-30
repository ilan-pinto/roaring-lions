// GH-1927: the "Commit the new baseline" step of visual-baseline-bless.yml, RUN. The step used to copy the dispatched ref's whole baseline directory over
// dev's tip, so a bless dispatched on a branch that predates another bless on dev put that other bless's pictures back (PR 1878's `rubble`, PR 1903's
// `vehicle`, `kitted`, `graded` and `fogged`). Here the `run:` block is read out of the workflow and executed with bash, against a local origin
// whose `dev` carries a NEWER `rubble.png` than the dispatched branch, with a capture that blessed `aftermath` laid over the branch's work tree (as the
// capture step leaves it). Only `gh` is a stub. What dev holds afterwards is read back with git, byte for byte.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';

const WORKFLOW = readFileSync(new URL('../../../.github/workflows/visual-baseline-bless.yml', import.meta.url), 'utf8');
const SCRIPT = fileURLToPath(new URL('../../ci/bless-scoped.mjs', import.meta.url));
const STEP_NAME = 'Commit the new baseline (review PR against dev by default, dev itself if direct)';
const ENV = 'tools/golden-baselines/linux-x64-swiftshader';

/** The dedented `run:` body of the step called `name`. */
function runOf(yml: string, name: string): string {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) throw new Error(`no step named "${name}"`);
  const run = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = lines[run].length - lines[run].trimStart().length;
  const body: string[] = [];
  for (let i = run + 1; i < lines.length; i++) {
    const ind = lines[i].length - lines[i].trimStart().length;
    if (lines[i].trim() !== '' && ind <= indent) break;
    body.push(lines[i].slice(indent + 2));
  }
  return body.join('\n');
}
const STEP = runOf(WORKFLOW, STEP_NAME);

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
/** A stand-in picture: bytes that name the scenario and which version of it this is. */
const png = (id: string, version: string): Buffer => Buffer.from(`PNG:${id}:${version}`);
const IDS = ['quiet', 'vehicle', 'aftermath', 'rubble'];

interface Manifest {
  version: number;
  envKey: string;
  commit: string;
  blessedAt: string;
  reason: string;
  scenarios: Record<string, { tick: number; sha256: string }>;
}
function manifest(versions: Record<string, string>, header: { commit: string; blessedAt: string; reason: string }): string {
  const m: Manifest = { version: 1, envKey: 'linux-x64-swiftshader', ...header, scenarios: {} };
  for (const id of IDS) m.scenarios[id] = { tick: 200, sha256: sha(png(id, versions[id])) };
  return JSON.stringify(m, null, 2) + '\n';
}
function lay(root: string, versions: Record<string, string>, header: { commit: string; blessedAt: string; reason: string }): void {
  mkdirSync(path.join(root, ENV), { recursive: true });
  for (const id of IDS) writeFileSync(path.join(root, ENV, `${id}.png`), png(id, versions[id]));
  writeFileSync(path.join(root, ENV, 'manifest.json'), manifest(versions, header));
}

function git(cwd: string, ...a: string[]): string {
  return spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' }).stdout.trim();
}
function gitOk(cwd: string, ...a: string[]): void {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
}

const OLD = { quiet: 'v1', vehicle: 'v1', aftermath: 'v1', rubble: 'v1' };
const DEV_HEADER = { commit: 'devbless', blessedAt: '2026-11-30T09:00:00.000Z', reason: 'dev reason: debris as stones' };

interface World {
  clone: string;
  origin: string;
  devBefore: string;
  summary: string;
  bin: string;
}

/**
 * origin/dev = the pictures the PR's branch was cut from, then a bless on dev that re-blessed `rubble` (and `vehicle` when `devAlsoVehicle`).
 * The PR branch is checked out in `clone` with the capture of `scenariosBlessed` laid over its work tree, as the capture step leaves it.
 */
function world(opts: { blessed: string[]; devAlsoVehicle?: boolean; devAlsoQuiet?: boolean; headerOnly?: boolean; readmeOnly?: boolean } = { blessed: ['aftermath'] }): World {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bless-step-'));
  const origin = path.join(dir, 'origin.git');
  gitOk(dir, 'init', '-q', '--bare', '-b', 'dev', origin);
  const seed = path.join(dir, 'seed');
  gitOk(dir, 'clone', '-q', origin, seed);
  gitOk(seed, 'checkout', '-q', '-b', 'dev');
  lay(seed, OLD, { commit: 'old', blessedAt: '2026-11-01T00:00:00.000Z', reason: 'first bless' });
  writeFileSync(path.join(seed, 'tools/golden-baselines/README.md'), 'readme v1\n');
  gitOk(seed, 'add', '.');
  gitOk(seed, 'commit', '-q', '-m', 'dev: baselines at the point the PR was cut');
  gitOk(seed, 'push', '-q', 'origin', 'dev');
  gitOk(seed, 'branch', 'pr');
  gitOk(seed, 'push', '-q', 'origin', 'pr');
  // dev moves on: another PR's bless re-blessed rubble (and maybe vehicle).
  const devNow = { ...OLD, rubble: 'v2-dev', ...(opts.devAlsoVehicle === true ? { vehicle: 'v2-dev' } : {}), ...(opts.devAlsoQuiet === true ? { quiet: 'v2-dev' } : {}) };
  lay(seed, devNow, DEV_HEADER);
  gitOk(seed, 'add', '.');
  gitOk(seed, 'commit', '-q', '-m', 'dev: another PR re-blessed rubble');
  gitOk(seed, 'push', '-q', 'origin', 'dev');
  const devBefore = git(seed, 'rev-parse', 'HEAD');

  const clone = path.join(dir, 'clone');
  gitOk(dir, 'clone', '-q', '-b', 'pr', origin, clone);
  // The dispatched ref carries the script (it ships with the workflow).
  mkdirSync(path.join(clone, 'tools/ci'), { recursive: true });
  copyFileSync(SCRIPT, path.join(clone, 'tools/ci/bless-scoped.mjs'));
  gitOk(clone, 'add', 'tools/ci/bless-scoped.mjs');
  gitOk(clone, 'commit', '-q', '-m', 'pr: the workflow and its script');
  // The capture: the blessed scenarios re-rendered on the PR's code, and a new header, over the branch's committed baseline.
  if (opts.readmeOnly === true) writeFileSync(path.join(clone, 'tools/golden-baselines/README.md'), 'readme v2\n');
  const captured = { ...OLD };
  for (const id of opts.blessed) captured[id as keyof typeof captured] = 'v2-pr';
  if (opts.headerOnly !== true && opts.readmeOnly !== true) for (const id of opts.blessed) writeFileSync(path.join(clone, ENV, `${id}.png`), png(id, 'v2-pr'));
  if (opts.readmeOnly !== true) writeFileSync(path.join(clone, ENV, 'manifest.json'), manifest(opts.headerOnly === true ? OLD : captured, { commit: 'prsha', blessedAt: '2026-11-30T12:00:00.000Z', reason: 'craters' }));

  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "https://example.invalid/pull/9"\n');
  chmodSync(path.join(bin, 'gh'), 0o755);
  return { clone, origin, devBefore, summary: path.join(dir, 'summary.md'), bin };
}

function runStep(w: World, o: { scenario: string; direct: boolean }): { code: number; out: string } {
  writeFileSync(w.summary, '');
  const r = spawnSync('bash', ['-e', '-c', STEP], {
    cwd: w.clone,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${w.bin}:${process.env.PATH}`,
      REASON: 'craters',
      SCENARIO: o.scenario,
      DIRECT: o.direct ? 'true' : 'false',
      GH_TOKEN: 'x',
      GITHUB_STEP_SUMMARY: w.summary,
      GITHUB_RUN_ID: '42',
      GITHUB_SHA: 'prsha0000000',
      GITHUB_SERVER_URL: 'https://example.invalid',
      GITHUB_REPOSITORY: 'o/r',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

/** What the commit changed against dev's tip as it was before: `git diff --name-only`. */
function changedAgainstDev(w: World, ref: string): string[] {
  return git(w.origin, 'diff', '--name-only', w.devBefore, ref).split('\n').filter((l) => l !== '').sort();
}
const blob = (w: World, ref: string, file: string): Buffer => Buffer.from(spawnSync('git', ['show', `${ref}:${file}`], { cwd: w.origin }).stdout);
const manifestAt = (w: World, ref: string): Manifest => JSON.parse(blob(w, ref, `${ENV}/manifest.json`).toString('utf8')) as Manifest;

// Each case builds a git origin and runs the step with bash: ~0.3 s alone, past vitest's 5 s default when the whole directory runs on a loaded box (seen on the follow-up's first full run).
describe('the commit step writes only what the bless blessed onto dev\'s tip (GH-1927)', { timeout: 60_000 }, () => {
  it('review branch: a bless of aftermath on a ref behind dev\'s rubble changes aftermath.png and the manifest, and nothing else', () => {
    const w = world({ blessed: ['aftermath'] });
    const r = runStep(w, { scenario: 'aftermath', direct: false });
    expect(r.code, r.out).toBe(0);
    const ref = 'visual-bless/42';
    expect(changedAgainstDev(w, ref)).toEqual([`${ENV}/aftermath.png`, `${ENV}/manifest.json`]);
    // The picture dev blessed in between is still dev's, byte for byte, and so is its manifest entry.
    expect(blob(w, ref, `${ENV}/rubble.png`).equals(png('rubble', 'v2-dev'))).toBe(true);
    const m = manifestAt(w, ref);
    expect(m.scenarios.rubble.sha256).toBe(sha(png('rubble', 'v2-dev')));
    // The blessed one is the capture's, and the header is the bless's own.
    expect(blob(w, ref, `${ENV}/aftermath.png`).equals(png('aftermath', 'v2-pr'))).toBe(true);
    expect(m.scenarios.aftermath.sha256).toBe(sha(png('aftermath', 'v2-pr')));
    expect(m.commit).toBe('prsha');
    expect(m.reason).toBe('craters');
    // Every scenario the bless did not name keeps dev's own entry.
    expect(m.scenarios.quiet).toEqual(manifestAt(w, w.devBefore).scenarios.quiet);
  });

  it('direct: true: the commit on dev changes the same two files and nothing else', () => {
    const w = world({ blessed: ['aftermath'] });
    const r = runStep(w, { scenario: 'aftermath', direct: true });
    expect(r.code, r.out).toBe(0);
    expect(changedAgainstDev(w, 'dev')).toEqual([`${ENV}/aftermath.png`, `${ENV}/manifest.json`]);
    expect(blob(w, 'dev', `${ENV}/rubble.png`).equals(png('rubble', 'v2-dev'))).toBe(true);
    expect(blob(w, 'dev', `${ENV}/aftermath.png`).equals(png('aftermath', 'v2-pr'))).toBe(true);
  });

  it('a bless with the scenario input BLANK re-blesses what the capture changed against the ref, and still leaves dev\'s newer pictures alone', () => {
    const w = world({ blessed: ['aftermath'], devAlsoVehicle: true });
    const r = runStep(w, { scenario: '', direct: false });
    expect(r.code, r.out).toBe(0);
    expect(changedAgainstDev(w, 'visual-bless/42')).toEqual([`${ENV}/aftermath.png`, `${ENV}/manifest.json`]);
    expect(blob(w, 'visual-bless/42', `${ENV}/vehicle.png`).equals(png('vehicle', 'v2-dev'))).toBe(true);
  });

  it('the summary\'s "Scenarios:" line names exactly the pictures the commit changes against dev, not the ones dev was already ahead on', () => {
    const w = world({ blessed: ['aftermath'], devAlsoVehicle: true });
    const r = runStep(w, { scenario: 'aftermath', direct: false });
    expect(r.code, r.out).toBe(0);
    // The expected line is read off the commit itself (every PNG that differs from dev's tip), so it is the files changed and not a list the step believes.
    const pictures = changedAgainstDev(w, 'visual-bless/42').filter((f) => f.endsWith('.png')).map((f) => path.basename(f, '.png'));
    expect(pictures).toEqual(['aftermath']);
    const summary = readFileSync(w.summary, 'utf8');
    expect(summary).toContain(`Scenarios: ${pictures.join(',')}\n`);
    expect(summary).not.toMatch(/rubble|vehicle/);
  });

  it('two blessed scenarios are both written, and only those', () => {
    const w = world({ blessed: ['aftermath', 'quiet'], devAlsoVehicle: true });
    const r = runStep(w, { scenario: 'aftermath,quiet', direct: false });
    expect(r.code, r.out).toBe(0);
    expect(changedAgainstDev(w, 'visual-bless/42')).toEqual([`${ENV}/aftermath.png`, `${ENV}/manifest.json`, `${ENV}/quiet.png`]);
    expect(readFileSync(w.summary, 'utf8')).toMatch(/^Scenarios: aftermath,quiet$/m);
  });

  it('a scenario the dispatcher NAMED but whose capture equals the ref\'s is still written onto dev, and the summary names it (the line follows the commit, not the capture)', () => {
    const w = world({ blessed: ['aftermath'], devAlsoQuiet: true });
    const r = runStep(w, { scenario: 'aftermath,quiet', direct: false });
    expect(r.code, r.out).toBe(0);
    expect(changedAgainstDev(w, 'visual-bless/42')).toEqual([`${ENV}/aftermath.png`, `${ENV}/manifest.json`, `${ENV}/quiet.png`]);
    expect(blob(w, 'visual-bless/42', `${ENV}/quiet.png`).equals(png('quiet', 'v1'))).toBe(true);
    expect(readFileSync(w.summary, 'utf8')).toContain('Scenarios: aftermath,quiet\n');
  });

  it('a bless whose pictures are unchanged still writes the header onto dev\'s manifest and leaves every picture dev\'s', () => {
    const w = world({ blessed: ['aftermath'], headerOnly: true });
    const r = runStep(w, { scenario: '', direct: false });
    expect(r.code, r.out).toBe(0);
    expect(changedAgainstDev(w, 'visual-bless/42')).toEqual([`${ENV}/manifest.json`]);
    expect(manifestAt(w, 'visual-bless/42').reason).toBe('craters');
    expect(manifestAt(w, 'visual-bless/42').scenarios.rubble.sha256).toBe(sha(png('rubble', 'v2-dev')));
    expect(readFileSync(w.summary, 'utf8')).toMatch(/^Scenarios: \(none named: manifest only\)$/m);
  });

  it('fails the step when the capture changed paths but the scoped write wrote nothing (here only the README changed): no branch, no silent "unchanged"', () => {
    const w = world({ blessed: ['aftermath'], readmeOnly: true });
    const r = runStep(w, { scenario: '', direct: false });
    expect(r.code, r.out).not.toBe(0);
    expect(r.out).toContain('wrote nothing');
    expect(git(w.origin, 'branch', '--list', 'visual-bless/42')).toBe('');
  });

  it('warns, and does not refuse, that the dispatched ref is behind dev on a picture outside the blessed set (GH-1927 option 3, as a notice)', () => {
    const w = world({ blessed: ['aftermath'] });
    const r = runStep(w, { scenario: 'aftermath', direct: false });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('::warning title=Bless scoped::');
    expect(r.out).toContain('rubble.png');
  });
});
