// GH-3193: the Windows launch check (tools/desktop/launch-check.mjs, run by desktop.yml's `windows-launch` job on a
// dispatch). A Windows runner is not available here, so this holds what can be held without one: every reading the check
// judges has an input that turns it red, the two ways it changes app.asar really change it, and the workflow starts the
// job by hand only. Fixtures and oracles are literals.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asarHeaderHash } from '../desktop/asar-integrity.mjs';
import { parseDesktopFlags } from '../desktop/flags.mjs';
import { type LaunchReading, type SpoiledCopy, changedHash, judge, refusalLine, refusalOf, tamperAsar } from '../desktop/launch-verdict.mjs';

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
  it('changedHash is the hash of the changed part as it is now, not the recorded one', () => {
    expect(changedHash(tamperAsar(asar, 'code'), 'code')).toBe(sha(Buffer.from('// gH-1: a main process.\nprocess.exit(0);\n')));
    const header = tamperAsar(asar, 'header');
    expect(changedHash(header, 'header')).toBe(sha(header.subarray(16, 16 + header.readUInt32LE(12))));
    expect(changedHash(header, 'header')).not.toBe(changedHash(asar, 'header'));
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
  const refused = (hash: string): SpoiledCopy => ({ ready: null, ended: 'exit 1', refusal: `Integrity check failed (${hash})`, hash });
  return {
    platform: 'win32',
    ready: { smoke: false, page: { href: 'app://roaring-lions.local/', title: 'Roaring Lions', menu: true } },
    shippedPrintedSmoke: false,
    ended: { shipped: 'done', write: 'exit 0', read: 'exit 0' },
    integrity: [
      { label: 'shipped', error: null },
      { label: 'smoke', error: null },
    ],
    write: smoke({ booted: true, tickBefore: 0, tickAfter: 40, units: 9 }),
    read: smoke(null),
    startLog: { write: { outside: [], error: null }, read: { outside: [], error: null } },
    saveFiles: 6,
    spoiled: {
      web: { ready: { smoke: false, page: { href: 'chrome-error://chromewebdata/', title: '', menu: false } }, ended: 'done', refusal: null, hash: null },
      code: refused('c0de'),
      header: refused('4ead'),
    },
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
    ['the ready line names no page', (r) => (r.ready = { smoke: false }), 'the shipped bundle: the loaded page could not be read'],
    ['an error page printed the ready line', (r) => (r.ready = { smoke: false, page: { href: 'chrome-error://chromewebdata/', title: '', menu: false } }), 'the shipped bundle: loaded "chrome-error://chromewebdata/"'],
    ['a page that is not the game\'s', (r) => (r.ready = { smoke: false, page: { href: 'app://roaring-lions.local/', title: 'Not found', menu: true } }), 'the page\'s title is "Not found"'],
    ['the game\'s page with nothing drawn', (r) => (r.ready = { smoke: false, page: { href: 'app://roaring-lions.local/', title: 'Roaring Lions', menu: false } }), 'the game did not draw its menu'],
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
    ['the engine asked for something as it started', (r) => (r.startLog.write = { outside: ['https://x.test/a'], error: null }), 'first run: the log from the program\'s first moment: ["https://x.test/a"]'],
    ['the start log could not be read', (r) => (r.startLog.read = { outside: null, error: 'ENOENT' }), 'after restart: the log from the program\'s first moment: "ENOENT"'],
    ['the start log was never read', (r) => delete r.startLog.read, 'after restart: the log from the program\'s first moment: null'],
    ['the copy without web files was not started', (r) => delete r.spoiled.web, 'the copy with spoiled web: it was never started'],
    ['the changed code was not refused', (r) => (r.spoiled.code = { ready: { smoke: false }, ended: 'done', refusal: null, hash: 'c0de' }), 'the copy with spoiled code: THE CHANGED PACKAGE STARTED'],
    ['the changed header was not tried on Windows', (r) => delete r.spoiled.header, 'the copy with spoiled header: it was never started'],
    ['a process left behind', (r) => (r.leftovers = ['4242']), 'processes left behind: 4242'],
  ])('%s', (_name, break_, message) => {
    const r = good();
    break_(r);
    expect(judge(r).join('\n')).toContain(message);
  });
});

describe('refusalOf: a spoiled copy counts as refused only for the reason it was spoiled', () => {
  const HASH = 'ab'.repeat(32);
  const integrity = `ASAR Integrity Violation: got a hash mismatch (${HASH} vs ${'cd'.repeat(32)})`;
  const page = (href: string, title: string, menu: boolean): SpoiledCopy => ({ ready: { smoke: false, page: { href, title, menu } }, ended: 'done', refusal: null, hash: null });
  const changed = (over: Partial<SpoiledCopy>): SpoiledCopy => ({ ready: null, ended: 'exit 1', refusal: integrity, hash: HASH, ...over });
  it.each<[string, string, SpoiledCopy, string]>([
    ['web: the engine\'s error page', 'web', page('chrome-error://chromewebdata/', '', false), 'loaded "chrome-error://chromewebdata/", not the game\'s own page'],
    ['web: a "not found" answer', 'web', page('app://roaring-lions.local/', '', false), 'the page\'s title is ""'],
    ['code: the changed file\'s hash', 'code', changed({}), 'got a hash mismatch (abab'],
    ['header: Electron\'s fatal line', 'header', changed({ ended: 'exit 2147483651', refusal: `Integrity check failed for asar archive entry 'x' (cd vs ${HASH}, 9 bytes)` }), 'it ended (exit 2147483651): Integrity check failed'],
  ])('refused, %s', (_name, kind, copy, why) => {
    const r = refusalOf(kind, copy);
    expect(r.refused).toBe(true);
    expect(r.why).toContain(why);
  });
  it.each<[string, string, SpoiledCopy | undefined, string]>([
    ['web: never started', 'web', undefined, 'never started'],
    ['web: it shows the game', 'web', page('app://roaring-lions.local/', 'Roaring Lions', true), 'IT PASSED AS THE GAME'],
    ['web: no ready line', 'web', { ready: null, ended: 'exit 3', refusal: null, hash: null }, 'no ready line (exit 3)'],
    ['web: a page that could not be asked', 'web', { ready: { smoke: false, page: null }, ended: 'done', refusal: null, hash: null }, 'does not come from the missing files'],
    ['web: the game\'s page, only slow', 'web', page('app://roaring-lions.local/', 'Roaring Lions', false), 'does not come from the missing files'],
    ['code: it started', 'code', changed({ ready: { smoke: false } }), 'THE CHANGED PACKAGE STARTED'],
    ['code: a hang', 'code', changed({ ended: 'timeout' }), 'did not end by itself (timeout)'],
    ['code: it could not be started', 'code', changed({ ended: 'could not start: EBUSY', refusal: null }), 'did not end by itself (could not start: EBUSY)'],
    ['code: an unrelated crash', 'code', changed({ ended: 'exit 3', refusal: null }), 'nothing in its output names integrity'],
    ['code: an integrity failure of something else', 'code', changed({ refusal: `ASAR Integrity Violation: got a hash mismatch (${'ee'.repeat(32)} vs ${'cd'.repeat(32)})` }), 'does not name the changed code'],
  ])('not refused, %s', (_name, kind, copy, why) => {
    const r = refusalOf(kind, copy);
    expect(r.refused).toBe(false);
    expect(r.why).toContain(why);
  });
  it('finds the line that names the integrity failure, the one with the hash first', () => {
    expect(refusalLine('a\n[1:FATAL:x.cc] Integrity check failed for asar archive\nb', HASH)).toBe('[1:FATAL:x.cc] Integrity check failed for asar archive');
    expect(refusalLine(`integrity level: low\n${integrity}\nb`, HASH)).toBe(integrity);
    expect(refusalLine('a\nb', HASH)).toBeNull();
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
    expect(step).toContain('run: node tools/desktop/launch-check.mjs --app=dist-desktop/roaring-lions-win32-x64.zip --smoke=dist-desktop/roaring-lions-win32-x64-smoke.zip --out=desktop-launch');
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
  it('main.mjs ends the writing run by closing the window, with nothing flushed for it, and fails the run when the marker does not read back', () => {
    const main = read('tools/desktop/main.mjs');
    expect(main).not.toMatch(/flushStorageData|flushStore/);
    expect(main).toMatch(/if \(result\.pass && save\?\.phase === 'write'\) \{[^}]*\}\\n`\);\n {4}win\.close\(\);\n {4}return;\n {2}\}\n {2}smokeExit\(result\);/);
    expect(main).toContain("app.on('window-all-closed', () => app.quit());");
    expect(main).toContain('return { phase, value, pass: value === token };');
    expect(main).toContain('(save === null || save.pass) &&');
  });
  it('main.mjs asks the page itself what it is, and both launch checks judge that', () => {
    const main = read('tools/desktop/main.mjs');
    expect(main).toContain('return { href: location.href, title: document.title, menu: menu() };');
    // The menu's entries carry that class, and the card a failed start shows does not.
    expect(main).toContain("document.querySelector('#stage .rl-menu__item')");
    expect(read('packages/app/src/ui/menu.ts')).toContain("a.className = 'rl-btn rl-menu__item';");
    expect(read('packages/app/src/ui/boot-failure.ts')).not.toContain('rl-menu__item');
    expect(main).toMatch(/const page = await readPage\(win\);\n {4}const ready = \{ page, /);
    expect(read('tools/desktop/build-local.mjs')).toMatch(/const wrongPage = pageFailures\(ready\);\n {2}if \(wrongPage\.length > 0 \|\| /);
  });
});
