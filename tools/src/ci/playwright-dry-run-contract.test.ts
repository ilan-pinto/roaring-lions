// GH-2548 (9): the exit contract every "Install Playwright ..." step of ci.yml leans on (GH-2546 round 2). The step runs
// `playwright install-deps --dry-run <browsers>` and skips `--with-deps` (apt-get update and install) when it exits 0, so a dry
// run that exits 0 with a package missing would ship a runner without it. tools/src/ci/playwright-install-step.test.ts runs the
// step's shell against a STUB pnpm; this file holds the real Playwright to the stub's half of the bargain:
//   - exit 0 only when `apt-get install -s` over the browsers' package list simulates no install (`Inst <pkg>` lines);
//   - exit non-zero when a package is missing, when the simulation exits non-zero, and when apt-get cannot be run;
//   - and never install anything.
// The two functions that do it are run here as Playwright ships them, cut out of the installed playwright-core's bundle and given
// a stub `spawnAsync` (no apt-get on a Mac, and none needed); the CLI wrapper that turns a throw into exit 1 is pinned by its text.
// A Playwright bump that changes any of this turns the file red, and the step must be re-read before the pins move.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const req = createRequire(import.meta.url);
const playwrightDir = path.dirname(req.resolve('playwright/package.json'));
const coreDir = path.dirname(createRequire(path.join(playwrightDir, 'package.json')).resolve('playwright-core/package.json'));
const BUNDLE = readFileSync(path.join(coreDir, 'lib', 'coreBundle.js'), 'utf8');

/** A top-level function of the bundle, from its `function` line to the next top-level declaration. */
function topLevel(name: string): string {
  const at = BUNDLE.search(new RegExp(`\\n(async )?function ${name}\\(`));
  if (at < 0) return '';
  const next = BUNDLE.slice(at + 1).search(/\n(async function|function|var|const|let|class|\/\/) /);
  return BUNDLE.slice(at + 1, next < 0 ? undefined : at + 1 + next);
}

const PLATFORM = 'ubuntu24.04-x64';
interface Spawned { code?: number; stdout?: string; stderr?: string; error?: Error }
/** Run Playwright's own installDependenciesLinux(['chromium'], dryRun) with `spawnAsync` answering `answer`. */
async function dryRun(answer: Spawned, dry = true) {
  const calls: { cmd: string; args: string[] }[] = [];
  const proc: { exitCode?: number } = {};
  const logs: string[] = [];
  const fn = new Function(
    'hostPlatform', 'isOfficiallySupportedPlatform', 'deps', 'getPlaywrightVersion', 'spawnAsync', 'transformCommandsForRoot', 'childProcess2',
    'console', 'process',
    `${topLevel('installDependenciesLinux')}\n${topLevel('reportMissingDependenciesLinux')}\nreturn installDependenciesLinux;`,
  )(
    PLATFORM,
    true,
    { [PLATFORM]: { chromium: ['libnss3', 'libgbm1'], tools: ['xvfb'] } },
    () => 'test',
    async (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
      return { code: answer.code ?? 0, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '', error: answer.error };
    },
    async () => { throw new Error('a dry run must never build an install command'); },
    { spawn: () => { throw new Error('a dry run must never spawn an install'); } },
    { log: (s: string) => logs.push(s), warn: (s: string) => logs.push(s) },
    proc,
  ) as (targets: string[], dryRun: boolean) => Promise<void>;
  let thrown: unknown = null;
  try {
    await fn(['chromium', 'tools'], dry);
  } catch (e) {
    thrown = e;
  }
  return { calls, exitCode: proc.exitCode, thrown, logs };
}

describe('the installed Playwright\'s dry run', () => {
  it('is found in the bundle (not vacuous)', () => {
    expect(topLevel('installDependenciesLinux')).toMatch(/^async function installDependenciesLinux\(targets, dryRun\)/);
    expect(topLevel('reportMissingDependenciesLinux')).toMatch(/^async function reportMissingDependenciesLinux\(packages\)/);
  });
  it('simulates one install over the whole package list, and installs nothing', async () => {
    const r = await dryRun({ code: 0, stdout: 'Reading package lists...\n0 upgraded, 0 newly installed, 0 to remove and 3 not upgraded.\n' });
    expect(r.calls).toEqual([{ cmd: 'apt-get', args: ['install', '-s', '--no-install-recommends', 'libnss3', 'libgbm1', 'xvfb'] }]);
  });
  it('exit 0 (no exit code set, nothing thrown) when every package is installed', async () => {
    const r = await dryRun({ code: 0, stdout: 'Reading package lists...\n0 upgraded, 0 newly installed\n' });
    expect(r.thrown).toBeNull();
    expect(r.exitCode).toBeUndefined();
  });
  it('exit code 1 when apt would install a package', async () => {
    const r = await dryRun({ code: 0, stdout: 'Reading package lists...\nInst libgbm1 (24.0.5-1ubuntu1 Ubuntu:24.04/noble [amd64])\nConf libgbm1\n' });
    expect(r.thrown).toBeNull();
    expect(r.exitCode).toBe(1);
  });
  it('throws (the CLI\'s exit 1) when the simulation exits non-zero, or apt-get cannot be run', async () => {
    expect(String((await dryRun({ code: 100, stderr: 'E: Unable to locate package libgbm1' })).thrown)).toContain("'apt-get install -s' exited with code 100");
    expect(String((await dryRun({ error: new Error('spawn apt-get ENOENT') })).thrown)).toContain('Failed to run');
  });
});

describe('the CLI around it', () => {
  it('documents the contract on `--dry-run`', () => {
    expect(BUNDLE).toContain('simulate the install via apt-get and exit with a non-zero code if any required packages are missing');
  });
  it('`install-deps` turns any throw into exit 1', () => {
    const at = BUNDLE.indexOf('command("install-deps [browser...]")');
    expect(at).toBeGreaterThan(0);
    const action = BUNDLE.slice(at, at + 900);
    expect(action).toMatch(/try \{\s*await installDeps\(args, options\);\s*} catch \(e\) \{[\s\S]{0,200}?gracefullyProcessExitDoNotHang\(1\);/);
  });
  it('passes --dry-run through to the Linux path', () => {
    expect(BUNDLE).toMatch(/await registry\.installDeps\(registry\.resolveBrowsers\(args, \{\}\), !!options\.dryRun\);/);
    expect(BUNDLE).toMatch(/platform\(\) === "linux"\)\s*return await installDependenciesLinux\(targets, dryRun\);/);
  });
});
