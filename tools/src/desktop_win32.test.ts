// GH-2953: the unsigned win32-x64 desktop package, cross-built on a Linux or macOS host. What can be checked without
// Windows: which targets a run may build, that each has a pinned Electron zip, that the .exe's integrity record is read
// back, and that the scheme's resolver holds its rules under Windows' path separator. Oracles are literals.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { asarHeaderHash, checkWindowsAsarIntegrity } from '../desktop/asar-integrity.mjs';
import { ELECTRON_SHA256, packageTarget, pinnedElectron, redirectsElectron } from '../desktop/policy.mjs';

const none: ReadonlySet<string> = new Set();
const win: ReadonlySet<string> = new Set(['--win32-x64']);
const HOSTS = [
  ['linux', 'x64'],
  ['linux', 'arm64'],
  ['darwin', 'arm64'],
] as const;

describe('what a run packages', () => {
  it.each(HOSTS)('%s-%s: itself by default, and win32-x64 when asked', (platform, arch) => {
    expect(packageTarget(platform, arch, none)).toEqual({ platform, arch });
    expect(packageTarget(platform, arch, win)).toEqual({ platform: 'win32', arch: 'x64' });
  });
  it.each([
    ['win32', 'arm64'],
    ['win32', 'x64'],
    ['darwin', 'x64'],
    ['linux', 'ia32'],
  ])('refuses the host %s-%s, with the flag and without', (platform, arch) => {
    expect(() => packageTarget(platform, arch, none)).toThrow(`this is ${platform}-${arch}`);
    expect(() => packageTarget(platform, arch, win)).toThrow(`this is ${platform}-${arch}`);
  });
  it.each(['--smoke', '--smoke-crash'])('refuses %s with it: the host cannot launch a Windows .exe', (flag) => {
    expect(() => packageTarget('linux', 'x64', new Set(['--win32-x64', flag]))).toThrow('cannot launch a Windows one');
    expect(packageTarget('linux', 'x64', new Set([flag]))).toEqual({ platform: 'linux', arch: 'x64' });
  });
  it('every target a supported host can build has a pinned Electron zip', () => {
    const targets = HOSTS.flatMap(([p, a]) => [packageTarget(p, a, none), packageTarget(p, a, win)]);
    expect(new Set(targets.map((t) => `${t.platform}-${t.arch}`))).toEqual(new Set(['linux-x64', 'linux-arm64', 'darwin-arm64', 'win32-x64']));
    for (const t of targets) expect(pinnedElectron(t.platform, t.arch)).toMatch(/^[0-9a-f]{64}$/);
    expect(pinnedElectron('win32', 'x64')).toBe('7c342aee45d5b4ccafe5dfe9037028796b082735a576e21e2b4e2d8422ebb727');
  });
  it('refuses a target with no pin, or with one that is not a SHA-256', () => {
    const zip = 'electron-v45.2.1-win32-x64.zip';
    const rest = Object.fromEntries(Object.entries(ELECTRON_SHA256).filter(([name]) => name !== zip));
    expect(Object.keys(rest)).toHaveLength(3);
    expect(() => pinnedElectron('win32', 'x64', rest)).toThrow(`pins no SHA-256 for ${zip}`);
    expect(() => pinnedElectron('win32', 'x64', { ...rest, [zip]: '' })).toThrow(`pins no SHA-256 for ${zip}`);
    expect(() => pinnedElectron('win32', 'arm64')).toThrow('pins no SHA-256 for electron-v45.2.1-win32-arm64.zip');
    expect(() => pinnedElectron('darwin', 'x64')).toThrow('pins no SHA-256 for electron-v45.2.1-darwin-x64.zip');
  });
  it('build-local.mjs decides both before it builds, and hands that target to the packager', () => {
    const src = readFileSync(new URL('../desktop/build-local.mjs', import.meta.url), 'utf8');
    expect(src).toContain('  target = packageTarget(process.platform, process.arch, args);\n  pinnedElectron(target.platform, target.arch);\n');
    expect(src).toContain('const { platform, arch } = target;');
    expect(src).toContain('      platform,\n      arch,\n      electronVersion: ELECTRON_VERSION,\n');
    expect(src.indexOf('pinnedElectron(target.platform')).toBeLessThan(src.indexOf("run('pnpm', ['build']"));
  });
  it('build-local.mjs looks for `zip` before it builds, and only when it will need it', () => {
    const src = readFileSync(new URL('../desktop/build-local.mjs', import.meta.url), 'utf8');
    const line = "if (isWindows && !args.has('--no-tar') && spawnSync('zip', ['-v'], { stdio: 'ignore' }).status !== 0) fail(";
    expect(src).toContain(line);
    expect(src.indexOf(line)).toBeLessThan(src.indexOf("run('pnpm', ['build']"));
  });
  it('build-local.mjs reads the integrity record back on every Windows package, and stops when it is missing', () => {
    const src = readFileSync(new URL('../desktop/build-local.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(
      /\n {2}if \(isWindows\) \{\n {4}try \{\n {6}const hash = checkWindowsAsarIntegrity\(readFileSync\(binary\), readFileSync\(path\.join\(bundle, 'resources', 'app\.asar'\)\)\);\n[^\n]*\n {4}\} catch \(err\) \{\n {6}fail\(String\(err\?\.message \?\? err\)\);\n {4}\}\n {2}\}\n/,
    );
    expect(src).toContain("const isWindows = platform === 'win32';");
  });
  it.each([
    'ELECTRON_MIRROR',
    'ELECTRON_NIGHTLY_MIRROR',
    'ELECTRON_CUSTOM_DIR',
    'ELECTRON_CUSTOM_FILENAME',
    'ELECTRON_CUSTOM_VERSION',
    'npm_config_electron_mirror',
    'NPM_CONFIG_ELECTRON_CUSTOM_VERSION',
    'npm_config_electron_customversion',
    'npm_package_config_electron_custom_version',
  ])('the build drops %s, which would redirect the Electron download', (name) => {
    expect(redirectsElectron(name)).toBe(true);
  });
  it('and drops nothing else, and build-local.mjs asks it for every variable', () => {
    for (const name of ['PATH', 'ELECTRON_RUN_AS_NODE', 'RL_ELECTRON_MIRROR_NOTE', 'npm_config_registry']) expect(redirectsElectron(name), name).toBe(false);
    const src = readFileSync(new URL('../desktop/build-local.mjs', import.meta.url), 'utf8');
    expect(src).toContain('for (const k of Object.keys(process.env)) if (redirectsElectron(k)) delete process.env[k];');
  });
});

/** An asar archive's bytes, by hand: four uint32s, the header's JSON, then the files. */
function asar(header: string, files = 'body'): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(header.length + 8, 4);
  head.writeUInt32LE(header.length + 4, 8);
  head.writeUInt32LE(header.length, 12);
  return Buffer.concat([head, Buffer.from(header), Buffer.from(files)]);
}
const HEADER = '{"files":{}}';
// `printf '{"files":{}}' | shasum -a 256`
const HEADER_SHA256 = 'aae5a71db7cd42382ef749f87ca847684d9d4a517cc8235f53ea31bd492c3577';
const exe = (record: string): Buffer => Buffer.from(`MZ....${record}....`);

describe('the .exe carries its app.asar\'s integrity record', () => {
  it('hashes the header and nothing after it', () => {
    expect(asarHeaderHash(asar(HEADER))).toBe(HEADER_SHA256);
    expect(asarHeaderHash(asar(HEADER, 'another body'))).toBe(HEADER_SHA256);
  });
  it('accepts the record Electron looks up: resources\\app.asar, SHA256, that hash', () => {
    expect(checkWindowsAsarIntegrity(exe(`[{"file":"resources\\\\app.asar","alg":"SHA256","value":"${HEADER_SHA256}"}]`), asar(HEADER))).toBe(HEADER_SHA256);
  });
  it('refuses no record, another hash, and a path with a forward slash', () => {
    for (const bad of [
      '',
      `[{"file":"resources\\\\app.asar","alg":"SHA256","value":"${'0'.repeat(64)}"}]`,
      `[{"file":"resources/app.asar","alg":"SHA256","value":"${HEADER_SHA256}"}]`,
    ]) {
      expect(() => checkWindowsAsarIntegrity(exe(bad), asar(HEADER)), bad).toThrow('would refuse to start on Windows');
    }
  });
  it('refuses a file that is not an asar, or a cut one', () => {
    expect(() => asarHeaderHash(Buffer.from('not an archive at all'))).toThrow('no asar header');
    expect(() => asarHeaderHash(asar(HEADER).subarray(0, 20))).toThrow('truncated header');
  });
});

describe('the app:// resolver under Windows paths', () => {
  const WEB = 'C:\\Games\\Roaring Lions\\resources\\web';
  const files = new Set([`${WEB}\\index.html`, `${WEB}\\draco\\draco_decoder.wasm`]);
  const at = async (p: string) => {
    vi.resetModules();
    vi.doMock('node:path', () => ({ default: path.win32 }));
    try {
      const { resolveRequest } = await import('../desktop/resolve.mjs');
      return resolveRequest(`app://roaring-lions.local${p}`, { host: 'roaring-lions.local', webRoot: WEB, isFile: (f) => files.has(f) });
    } finally {
      vi.doUnmock('node:path');
      vi.resetModules();
    }
  };
  it('serves a file, and the shell for a screen', async () => {
    expect(await at('/draco/draco_decoder.wasm')).toEqual({ status: 200, file: `${WEB}\\draco\\draco_decoder.wasm` });
    expect(await at('/free-play')).toEqual({ status: 200, file: `${WEB}\\index.html` });
  });
  it('answers the API with a 404', async () => {
    expect(await at('/api/match')).toEqual({ status: 404, reason: 'api' });
  });
  it.each(['/..%5C..%5Csecret.txt', '/..%2F..%2Fsecret.txt', '/x/..%5C..%5C..%5Capp.asar', '/..%5Cweb-other%5Cindex.html'])('never leaves the bundle: %s', async (p) => {
    expect(await at(p)).toEqual({ status: 404, reason: 'escape' });
  });
});
