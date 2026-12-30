// GH-2079 (Store D6a): `.github/workflows/desktop.yml` packages the desktop build in CI as an artifact and boots First Light through it. These pins
// read the workflow and the packager's own source straight off disk, so the text tested is the text CI runs. What each one guards:
//  - the smoke step is the whole check and cannot be made to pass quietly (no continue-on-error, no `|| true`, no `if:` that skips it);
//  - the smoke path is a MISSION that exists, the first one (First Light), and the app's route for it is /mission/<id>;
//  - the artifact is the tarball the packager writes, and the job has an integer timeout (no 40-minute hang);
//  - no secret is read and the token is read-only: signing is never done here (a signed build is the lead's call);
//  - main.mjs's smoke run really checks a mission boot and the offline rule, and fails the run on either.
// The cases that need a workflow to be RED once were run by hand; the commit message that added this file holds them.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gateFor, parseArgs } from '../perf/memory-args';
import { DESKTOP_TAB_BUDGETS } from '../perf/memory-budgets';

const ROOT = new URL('../../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf8');
const workflow = read('.github/workflows/desktop.yml');
const main = read('tools/desktop/main.mjs');
const builder = read('tools/desktop/build-local.mjs');

/** The text of one named step: from its `- name:` line to the next `- ` at the same indent (or the end). */
function step(text: string, name: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) return '';
  const indent = lines[at].indexOf('-');
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i].trim() !== '' && lines[i].indexOf('-') === indent && lines[i].trimStart().startsWith('- ')) {
      end = i;
      break;
    }
  }
  return lines.slice(at, end).join('\n');
}
const noComments = (text: string): string =>
  text
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

describe('desktop.yml: the smoke step is the whole check', () => {
  const smoke = step(workflow, 'Package the desktop build and boot First Light offline');
  it('exists, runs the packager with --smoke and opens First Light', () => {
    expect(smoke).not.toBe('');
    expect(smoke).toContain('run: pnpm desktop:package --smoke');
    expect(smoke).toContain('RL_DESKTOP_SMOKE_PATH: /mission/beit_sahwan_breach');
  });
  it('cannot be skipped or passed quietly: no continue-on-error, no `|| true`, no `if:`, and a step timeout', () => {
    expect(smoke).not.toMatch(/continue-on-error/);
    expect(smoke).not.toMatch(/\|\|/);
    expect(smoke).not.toMatch(/^\s*if:/m);
    expect(smoke).toMatch(/timeout-minutes: \d+/);
  });
  // GH-3249: the retry's rules are tested in desktop_smoke_retry.test.ts; here, that the packager uses it, for the smoke bundle's run alone.
  it('the packager starts the smoke bundle through the counted retry, and the shipped bundle once', () => {
    expect(builder.match(/smokeWithRetry\(/g)).toHaveLength(1);
    expect(builder).toContain('const result = await smokeWithRetry(smokeOnce, { log: (line) => console.log(line), summaryFile: process.env.GITHUB_STEP_SUMMARY });');
    expect(builder.match(/await launch\(/g)).toHaveLength(2);
    expect(builder).toMatch(/const shippedRun = await launch\(/);
    expect(builder).toMatch(/const smokeOnce = async \(\) => \{[\s\S]*?const r = await launch\(\s*smokeBundle\.binary,[\s\S]*?return got;\n {2}\};/);
    expect(builder).toContain('if (!result.pass) process.exit(1);');
    // The retry is the packager's: it is not one of the files that go into the package.
    expect(builder).toContain("for (const f of ['main.mjs', 'policy.mjs', 'resolve.mjs', 'crash.mjs']) cpSync(");
  });
  it('the mission it opens is a mission, and the first of the campaign (First Light)', () => {
    const ids = readdirSync(new URL('data/missions/', ROOT))
      .filter((f) => f.endsWith('.json'))
      .map((f) => (JSON.parse(read(`data/missions/${f}`)) as { id: string }).id);
    expect(ids).toContain('beit_sahwan_breach');
    const world = JSON.parse(read('data/campaign/world.json')) as { regions: { towns: { id: string; missions: string[] }[] }[] };
    const town = world.regions.flatMap((r) => r.towns).find((t) => t.id === 'beit_sahwan');
    expect(town?.missions[0]).toBe('beit_sahwan_breach');
  });
});

describe('desktop.yml: the artifact, the timeout, the privileges', () => {
  it('uploads the tarball the packager writes, with the smoke reading, and an upload failure never hides the smoke result', () => {
    const up = step(workflow, 'Upload the packaged build and the smoke reading');
    expect(up).toContain('uses: actions/upload-artifact@');
    expect(up).toContain('dist-desktop/roaring-lions-linux-x64.tar.gz');
    expect(up).toContain('dist-desktop/smoke.json');
    // GH-2546 (storage): pushes and dispatches only, one day; still after a failed smoke on those.
    expect(up).toContain("if: ${{ always() && github.event_name != 'pull_request' }}");
    expect(up).toMatch(/\n {10}retention-days: 1\n/);
    // The packager's own name for the file is the same text.
    expect(builder).toContain('`roaring-lions-${platform}-${arch}.${ext}`');
    expect(builder).toContain("const ext = isMac || isWindows ? 'zip' : 'tar.gz';");
  });
  // GH-2953: the unsigned Windows package, cross-built on the same runner from the web build the smoke step has just made.
  it('cross-builds the Windows package after the smoke, on every run but a push, and it cannot pass quietly', () => {
    const win = step(workflow, 'Cross-build the unsigned Windows package');
    expect(win).toContain('run: pnpm desktop:package --skip-build --win32-x64');
    expect(win).not.toMatch(/continue-on-error/);
    expect(win).not.toMatch(/\|\|/);
    expect(win.match(/^\s*if:.*$/gm)?.map((l) => l.trim())).toEqual(["if: github.event_name != 'push'"]);
    expect(win).toMatch(/timeout-minutes: \d+/);
    expect(workflow.indexOf('Package the desktop build and boot First Light offline')).toBeLessThan(workflow.indexOf('Cross-build the unsigned Windows package'));
  });
  it('keeps the Windows package only from a dispatch, for one day (GH-2546)', () => {
    const up = step(workflow, 'Upload the Windows package');
    expect(up).toContain("if: github.event_name == 'workflow_dispatch'");
    expect(up).toContain('path: dist-desktop/roaring-lions-win32-x64.zip');
    expect(up).toMatch(/\n {10}retention-days: 1\n/);
  });
  it('the job has an integer timeout-minutes at the job level, above the packager\'s two launch deadlines', () => {
    const m = /^ {4}timeout-minutes: (\d+)\s*(#.*)?$/m.exec(workflow);
    expect(m).not.toBeNull();
    const minutes = Number(m?.[1]);
    expect(minutes).toBeGreaterThanOrEqual(10);
    expect(minutes).toBeLessThanOrEqual(60);
    // The two launches' deadlines, in the packager: 90 s and 180 s.
    expect(builder).toContain('timeoutMs: 90_000');
    expect(builder).toContain('timeoutMs: 180_000');
  });
  it('reads no secret, has a read-only token, and never signs or publishes', () => {
    const code = noComments(workflow);
    expect(code).not.toMatch(/secrets\./);
    expect(code).toMatch(/permissions:\n {2}contents: read\n/);
    expect(code).not.toMatch(/contents: write|id-token|osx-sign|notarize|codesign|signtool|steam|publish|deploy/i);
  });
  it('lets the user-namespace sandbox work on the runner and never turns the sandbox off', () => {
    const lift = step(workflow, 'Allow the user-namespace sandbox (Ubuntu 24.04 and later)');
    expect(lift).toContain('sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0');
    // That one setting and no other: the workflow never writes a second kernel parameter.
    expect(noComments(workflow).match(/sysctl -w/g)?.length).toBe(1);
    // It runs before the smoke step, which launches the app.
    expect(workflow.indexOf('Allow the user-namespace sandbox')).toBeLessThan(workflow.indexOf('Package the desktop build and boot First Light offline'));
    expect(noComments(workflow)).not.toMatch(/--no-sandbox|--disable-setuid-sandbox|--no-zygote|ELECTRON_DISABLE_SANDBOX|chmod 4755/);
  });
  it('checks out without leaving the token in the clone: persist-credentials is false', () => {
    const checkout = /- uses: actions\/checkout@[^\n]*\n( {8}with:\n(?: {10}[^\n]*\n)+)?/.exec(workflow);
    expect(checkout).not.toBeNull();
    expect(checkout?.[1]).toContain('persist-credentials: false');
  });
  it('is not a job of ci.yml: the `gates` aggregate neither waits for it nor is slowed by it', () => {
    expect(read('.github/workflows/ci.yml')).not.toMatch(/desktop:package/);
  });
});

describe('desktop.yml: the per-tab memory walk (GH-2070)', () => {
  const walk = step(workflow, 'Walk one tab against the per-tab logical memory budget');
  it('runs the desktop budget as a gate on the production bundle, and cannot be passed quietly', () => {
    expect(walk).toContain('run: pnpm perf:memory -- --desktop --gate');
    expect(walk).not.toMatch(/continue-on-error/);
    expect(walk).not.toMatch(/\|\|/);
    expect(walk).not.toMatch(/^\s*if:/m);
    expect(walk).toMatch(/timeout-minutes: \d+/);
  });
  it('is its own job with its own integer timeout, so the packaging check does not wait for a walk', () => {
    const jobs = workflow.split('\njobs:\n')[1] ?? '';
    const memory = /^ {2}tab-memory:\n((?: {4}[^\n]*\n|\n)+)/m.exec(jobs)?.[1] ?? '';
    expect(memory).toMatch(/^ {4}timeout-minutes: \d+/m);
    expect(Number(/^ {4}timeout-minutes: (\d+)/m.exec(memory)?.[1])).toBeLessThanOrEqual(60);
    expect(memory).toContain('Walk one tab against the per-tab logical memory budget');
    // the packaging job does not contain it
    const pkg = /^ {2}package:\n((?: {4}[^\n]*\n|\n)+)/m.exec(jobs)?.[1] ?? '';
    expect(pkg).not.toContain('perf:memory');
  });
  // Devops review of the walk (PR 2130): the walk step alone was sliced, so a job-level `continue-on-error` or `if:` (which also turn a red walk green or skip it)
  // would pass. The only step in the job allowed either is the readings upload, and then only in exactly the form written.
  const jobBody = (): string => {
    const jobs = workflow.split('\njobs:\n')[1] ?? '';
    return /^ {2}tab-memory:\n((?: {4}[^\n]*\n|\n)+)/m.exec(jobs)?.[1] ?? '';
  };
  it('has no continue-on-error and no `if:` anywhere in the job except the readings upload, and at job level only the path filter (GH-2155)', () => {
    const body = noComments(jobBody());
    expect(body).toContain('perf:memory -- --desktop --gate');
    const upload = step(body, 'Upload the readings');
    expect(upload).not.toBe('');
    // the upload's own lines are pinned, so a second `if:` or a `continue-on-error: false` swap on it is seen too
    expect(upload.match(/^\s*(if|continue-on-error):.*$/gm)?.map((l) => l.trim())).toEqual(['if: always()', 'continue-on-error: true']);
    const rest = body.replace(upload, '');
    expect(rest).not.toMatch(/continue-on-error/);
    // the path filter's job-level `if:` (pinned below, GH-2155) is the only other one
    expect(rest.replace(/^ {4}if: needs\.changes\.outputs\.desktop != 'false'$/m, '')).not.toMatch(/^\s*if:/m);
    // the two job-level spellings, named: they sit at the job's own indent. GH-2155 allows ONE job-level `if:`, the path filter, in exactly this form;
    // a skip it causes when the filter did not say 'false' is red in `tab-memory-gate` (tools/src/ci/desktop-memory-aggregate.test.ts).
    expect(body).not.toMatch(/^ {4}continue-on-error:/m);
    expect(body.match(/^ {4}if:.*$/gm)).toEqual(["    if: needs.changes.outputs.desktop != 'false'"]);
  });
  it('pins every action in the workflow to a 40-hex commit SHA, so a moved tag cannot change what the walk runs', () => {
    const uses = noComments(workflow)
      .split('\n')
      .map((l) => /^\s*(?:- )?uses:\s*(\S+)/.exec(l)?.[1])
      .filter((u): u is string => u !== undefined);
    expect(uses.length).toBeGreaterThanOrEqual(8); // a regex that stopped matching would leave nothing to check
    for (const u of uses) expect(u, u).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
  });
  it('builds the bundle it walks, before it walks it', () => {
    expect(workflow.indexOf('Build the production bundle')).toBeGreaterThan(0);
    expect(workflow.indexOf('Build the production bundle')).toBeLessThan(workflow.indexOf('Walk one tab against the per-tab logical memory budget'));
  });
  it('is not a step of ci.yml\'s `memory` job (that one judges the dev server)', () => {
    expect(read('.github/workflows/ci.yml')).not.toMatch(/perf:memory -- --desktop/);
  });
  // Driven, not read: the workflow's own flags go through the instrument's parser and its budget pick (`memory-args.ts`, GH-2905), so a flag the
  // instrument stopped knowing, or one that picked another budget, is red wherever that code lives. `memory.ts` runs its walk on import, so that it
  // calls these two is the one thing still read from its text.
  it('the flags it passes make the instrument judge the desktop per-tab budget, keyed for the runner (linux x64 SwiftShader)', () => {
    const flags = /^\s*run: pnpm perf:memory -- (.+)$/m.exec(walk)?.[1].trim().split(/\s+/) ?? [];
    expect(flags.slice(0, 2)).toEqual(['--desktop', '--gate']); // the rest say where it serves and writes
    const args = parseArgs(flags, '/repo');
    expect([args.desktop, args.gate, args.serve]).toEqual([true, true, 'preview']);
    const tab = DESKTOP_TAB_BUDGETS['linux-x64-swiftshader'];
    expect(tab).toBeDefined();
    const judged = gateFor('linux-x64-swiftshader', args);
    expect(judged?.conditions).toBe(tab?.conditions);
    expect(gateFor('linux-x64-swiftshader', parseArgs(['--gate'], '/repo'))?.conditions).not.toBe(tab?.conditions);
    const instrument = read('tools/src/perf/memory.ts');
    expect(instrument).toMatch(/= parseArgs\(process\.argv\.slice\(2\), /);
    expect(instrument).toContain('const budget = gateFor(env, args);');
  });
});

describe('main.mjs: the smoke run checks a mission boot, and offline', () => {
  it('takes the mission from the smoke path, presses the deploy button, and needs the battlefield, a moving sim and units', () => {
    expect(main).toContain("const SMOKE_MISSION = /^\\/mission\\/([a-z0-9_]+)\\/?$/.exec(SMOKE_PATH)?.[1] ?? null;");
    expect(main).toContain("document.querySelector('.rl-loading__deploy')");
    expect(main).toContain('const missionBooted = mission === null || (mission.booted === true && mission.tickAfter > mission.tickBefore && mission.units > 0);');
    expect(main).toMatch(/pass: loadedIndex && probe\.webgl2 && missionBooted && /);
  });
  it('cancels and records every request that leaves the bundle, and fails the run on one', () => {
    expect(main).toContain("urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*']");
    expect(main).toContain('callback({ cancel: true });');
    expect(main).toContain('offline: networkAttempts.length === 0,');
    // It sits inside the policy object, which `pass` requires every member of.
    expect(main).toMatch(/offline: networkAttempts\.length === 0,\n {2}\};/);
    expect(main).toContain('Object.values(policy).every(Boolean)');
  });
});
