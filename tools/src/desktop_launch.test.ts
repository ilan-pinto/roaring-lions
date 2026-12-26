// GH-3193: the Windows launch check (tools/desktop/launch-check.mjs, run by desktop.yml's `windows-launch` job on a
// dispatch). A Windows runner is not available here, so this holds what can be held without one: every reading the check
// judges has an input that turns it red, the two ways it changes app.asar really change it, and the workflow starts the
// job by hand only. Fixtures and oracles are literals.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asarHeaderHash } from '../desktop/asar-integrity.mjs';
import { parseDesktopFlags } from '../desktop/flags.mjs';
import { type LaunchReading, judge, refusalLine, tamperAsar } from '../desktop/launch-verdict.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf8');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const MAIN = '// GH-1: a main process.\nprocess.exit(0);\n';

/** A two-file asar: the four little-endian words, the header JSON padded to 4 bytes, then the files. */
function asarOf(main: string): Buffer {
  const file = Buffer.from(main);
  const other = Buffer.from('{}');
  const entry = (b: Buffer, offset: number): object => ({ size: b.length, offset: String(offset), integrity: { algorithm: 'SHA256', hash: sha(b), blockSize: 4194304, blocks: [sha(b)] } });
  const json = Buffer.from(JSON.stringify({ files: { 'main.mjs': entry(file, 0), 'package.json': entry(other, file.length) } }));
  const pad = (4 - (json.length % 4)) % 4;
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(json.length + pad + 8, 4);
  head.writeUInt32LE(json.length + pad + 4, 8);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, json, Buffer.alloc(pad), file, other]);
}
const mainOf = (asar: Buffer): string => {
  const start = 8 + asar.readUInt32LE(4);
  return asar.subarray(start, start + Buffer.byteLength(MAIN)).toString();
};

describe('tamperAsar: app.asar really is changed after packing', () => {
  const asar = asarOf(MAIN);
  it('the fixture reads as packed', () => {
    expect(mainOf(asar)).toBe(MAIN);
  });
  it('code: one letter of main.mjs\'s first comment, the header untouched', () => {
    const out = tamperAsar(asar, 'code');
    expect(mainOf(out)).toBe('// gH-1: a main process.\nprocess.exit(0);\n');
    expect(asarHeaderHash(out)).toBe(asarHeaderHash(asar));
    expect(out.length).toBe(asar.length);
    expect(mainOf(asar)).toBe(MAIN); // a copy: the input is not written to
  });
  it('header: the header\'s hash changes, the files do not, and the header still parses', () => {
    const out = tamperAsar(asar, 'header');
    expect(asarHeaderHash(out)).not.toBe(asarHeaderHash(asar));
    expect(mainOf(out)).toBe(MAIN);
    expect(out.length).toBe(asar.length);
    const header = JSON.parse(out.subarray(16, 16 + out.readUInt32LE(12)).toString()) as { files: Record<string, { integrity: { hash: string } }> };
    expect(header.files['main.mjs'].integrity.hash).not.toBe(sha(Buffer.from(MAIN)));
  });
  it('refuses rather than changing nothing', () => {
    expect(() => tamperAsar(asarOf('process.exit(0);\n'), 'code')).toThrow('does not start with a comment');
    expect(() => tamperAsar(Buffer.from('not an asar at all'), 'header')).toThrow('not an asar');
    expect(() => tamperAsar(asar, 'none')).toThrow('unknown mode');
  });
});

/** A reading of a good run, as the Windows job should produce it. */
function good(): LaunchReading {
  const smoke = (mission: object | null): Record<string, unknown> => ({
    pass: true,
    webgl2: true,
    renderer: 'ANGLE (SwiftShader)',
    policy: { noNodeInPage: true, permissionsDenied: true, externalOnlyAllowListed: true, navigationRefused: true, offline: true },
    networkAttempts: [],
    outsideRequests: [],
    textInput: true,
    consoleErrors: [],
    mission,
    save: { phase: 'write', value: 'rl-abc', pass: true },
  });
  return {
    tamper: 'none',
    platform: 'win32',
    ready: { smoke: false },
    shippedPrintedSmoke: false,
    refusal: null,
    ended: { shipped: 'done', write: 'exit 0', read: 'exit 0' },
    integrity: [
      { label: 'shipped', error: null },
      { label: 'smoke', error: null },
    ],
    write: smoke({ booted: true, tickBefore: 0, tickAfter: 40, units: 9 }),
    read: smoke(null),
    saveFiles: 6,
    leftovers: [],
    token: 'rl-abc',
  };
}
type Smoke = Record<string, unknown>;
const set =
  (run: 'write' | 'read', key: string, value: unknown) =>
  (r: LaunchReading): void => {
    (r[run] as Smoke)[key] = value;
  };
const policyOff =
  (run: 'write' | 'read', key: string) =>
  (r: LaunchReading): void => {
    ((r[run] as Smoke).policy as Smoke)[key] = false;
  };

describe('judge: every reading has an input that turns it red', () => {
  it('a good run has no failure', () => {
    expect(judge(good())).toEqual([]);
  });
  it.each<[string, (r: LaunchReading) => void, string]>([
    ['no ready line', (r) => (r.ready = null), 'no RL_DESKTOP_READY'],
    ['the shipped bundle is a smoke bundle', (r) => (r.ready = { smoke: true }), 'reported itself as a smoke bundle'],
    ['the shipped bundle ran the smoke', (r) => (r.shippedPrintedSmoke = true), 'ran the smoke check'],
    ['the .exe lacks the asar hash', (r) => (r.integrity[0].error = 'would refuse to start'), 'shipped: would refuse'],
    ['the smoke run printed nothing', (r) => (r.write = null), 'first run: printed no RL_SMOKE'],
    ['the smoke run failed', set('write', 'pass', false), 'first run: the smoke run failed'],
    ['no WebGL2', set('write', 'webgl2', false), 'WebGL2 is not available'],
    ['no driver read', set('write', 'renderer', null), 'no WebGL2 driver'],
    ['Node in the page', policyOff('write', 'noNodeInPage'), 'safety reading noNodeInPage'],
    ['a permission granted', policyOff('write', 'permissionsDenied'), 'safety reading permissionsDenied'],
    ['a link off the allow-list', policyOff('write', 'externalOnlyAllowListed'), 'safety reading externalOnlyAllowListed'],
    ['a navigation allowed', policyOff('read', 'navigationRefused'), 'after restart: safety reading navigationRefused'],
    ['a request left the bundle', set('write', 'networkAttempts', ['https://x.test/']), 'requests left the bundle'],
    ['the engine asked for something', set('write', 'outsideRequests', ['https://dictionaries.test/en.bdic']), 'asked for something outside the bundle: ["https://dictionaries.test/en.bdic"]'],
    ['the net log was not read', set('read', 'outsideRequests', null), 'after restart: asked for something outside the bundle'],
    ['typing does not work', set('write', 'textInput', false), 'text could not be typed'],
    ['a console error', set('read', 'consoleErrors', ['boom']), 'after restart: console errors'],
    ['the mission did not tick', set('write', 'mission', { booted: true, tickBefore: 40, tickAfter: 40, units: 9 }), 'the mission did not boot'],
    ['the mission has no units', set('write', 'mission', { booted: true, tickBefore: 0, tickAfter: 40, units: 0 }), 'the mission did not boot'],
    ['the save was not read back', set('read', 'save', { phase: 'read', value: null, pass: false }), 'after restart: the save marker read null'],
    ['an old save was read', set('read', 'save', { phase: 'read', value: 'rl-old', pass: true }), 'the save marker read "rl-old"'],
    ['no save folder on disk', (r) => (r.saveFiles = 0), 'no local storage files'],
    ['the program hung after its line', (r) => (r.ended.write = 'timeout'), 'first run: the program did not end by itself with exit 0 (timeout)'],
    ['the restart never ran', (r) => delete r.ended.read, 'after restart: the program did not end by itself'],
    ['a process left behind', (r) => (r.leftovers = ['4242']), 'processes left behind: 4242'],
  ])('%s', (_name, break_, message) => {
    const r = good();
    break_(r);
    expect(judge(r).join('\n')).toContain(message);
  });
  it('a tamper run is red whether the changed package was refused or started', () => {
    const refused = { ...good(), tamper: 'header', ready: null, refusal: 'Integrity check failed', ended: { shipped: 'exit 1' } };
    expect(judge(refused)).toEqual(['tamper=header: the changed package did not start (exit 1), as it must not: Integrity check failed']);
    const started = { ...good(), tamper: 'code' };
    expect(judge(started)).toEqual(['tamper=code: THE CHANGED PACKAGE STARTED. The integrity check did not stop it.']);
  });
  it.each<[string, string | undefined, string | null, string]>([
    ['a hang', 'timeout', null, 'nothing in the output names integrity'],
    ['a hang that mentions it', 'timeout', 'Integrity check failed', 'the program did not end by itself'],
    ['a program that could not be started', 'could not start: ENOENT', null, 'nothing in the output names integrity'],
    ['an unrelated crash', 'exit 3', null, 'nothing in the output names integrity'],
    ['no launch at all', undefined, null, '(never started)'],
  ])('a tamper run claims no refusal from %s', (_name, shipped, refusal, message) => {
    const [line] = judge({ ...good(), tamper: 'header', ready: null, refusal, ended: { shipped } });
    expect(line).toContain('NOT PROVEN');
    expect(line).toContain(message);
    expect(line).not.toContain('as it must not');
  });
  it('finds the line that names the integrity failure', () => {
    expect(refusalLine('a\n[1:FATAL:archive.cc] Integrity check failed for asar archive\nb')).toBe('[1:FATAL:archive.cc] Integrity check failed for asar archive');
    expect(refusalLine('a\nb')).toBeNull();
  });
});

describe('desktop.yml: the Windows launch is started by hand and nothing else', () => {
  const workflow = read('.github/workflows/desktop.yml');
  const job = /^ {2}windows-launch:\n((?: {4}[^\n]*\n|\n)+)/m.exec(workflow)?.[1] ?? '';
  it('runs on a Windows runner, on a dispatch only, after the package job, with a timeout', () => {
    expect(job.match(/^ {4}if:.*$/gm)).toEqual(["    if: github.event_name == 'workflow_dispatch'"]);
    expect(job).toMatch(/^ {4}runs-on: windows-latest$/m);
    expect(job).toMatch(/^ {4}needs: package$/m);
    expect(job).toMatch(/^ {4}timeout-minutes: \d+$/m);
  });
  it('is the only job on a Windows runner', () => {
    expect(workflow.match(/runs-on: windows/g)).toHaveLength(1);
  });
  it('the launch step cannot be skipped or passed quietly', () => {
    const at = job.indexOf('- name: Start the Windows build and boot First Light offline');
    const end = job.indexOf('- name: Upload the Windows launch reading');
    expect(at).toBeGreaterThan(0);
    const step = job.slice(at, end);
    expect(step).not.toMatch(/continue-on-error|\|\| true|^\s*if:/m);
    expect(step).toContain('run: node tools/desktop/launch-check.mjs --app=dist-desktop/roaring-lions-win32-x64.zip --smoke=dist-desktop/roaring-lions-win32-x64-smoke.zip --out=desktop-launch --tamper="$TAMPER"');
    // The input reaches the script through the environment, never spliced into the command.
    expect(step).toContain("TAMPER: ${{ inputs.tamper || 'none' }}");
    expect(job).not.toMatch(/continue-on-error: true\n(?:(?! {6}- ).*\n)*.*launch-check/);
  });
  it('both zips it starts are made in the same run, by dispatch-only steps or before them', () => {
    expect(workflow).toContain('run: pnpm desktop:package --skip-build --win32-x64 --smoke-zip');
    expect(job).toContain('name: desktop-win32-x64\n');
    expect(job).toContain('name: desktop-win32-x64-smoke\n');
  });
  it('a push to the branch cannot cancel a dispatched run', () => {
    expect(workflow).toContain("github.event_name == 'workflow_dispatch' && format('dispatch-{0}', github.run_id)");
  });
  it('the packager takes --smoke-zip, and it launches nothing', () => {
    expect(parseDesktopFlags(['--skip-build', '--win32-x64', '--smoke-zip'])).toEqual({ ok: true, flags: new Set(['--skip-build', '--win32-x64', '--smoke-zip']) });
    const builder = read('tools/desktop/build-local.mjs');
    const branch = /\nif \(args\.has\('--smoke-zip'\)\) \{\n([\s\S]*?)\n\}\n/.exec(builder)?.[1] ?? '';
    expect(branch).toContain('packageBundle({ smoke: true })');
    expect(branch).toContain('-smoke.${ext}');
    expect(branch).not.toMatch(/launch\(/);
    expect(branch).toContain('process.exit(0)');
  });
  it('main.mjs writes the save marker to disk before it goes on, and fails the run when it does not read back', () => {
    const main = read('tools/desktop/main.mjs');
    expect(main).toContain('session.defaultSession.flushStorageData();');
    expect(main).toContain('return { phase, value, pass: value === token };');
    expect(main).toContain('(save === null || save.pass) &&');
  });
});
