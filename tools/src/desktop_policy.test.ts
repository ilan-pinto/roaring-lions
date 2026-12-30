// GH-1418: the packaged desktop build's security and content policy (`tools/desktop/policy.mjs`), and the wiring of it
// into Electron (`tools/desktop/main.mjs`) and into the packager (`tools/desktop/build-local.mjs`), read from source
// because both need Electron or a real build to run. Oracles are literals: a flag, a URL, a host, a permission name.
// The live counterpart (the same rules seen from inside a packaged page) is `pnpm desktop:package --smoke`.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_PERMISSIONS,
  DEMO_CUT_ENV,
  DEMO_CUT_FILE,
  ELECTRON_SHA256,
  ELECTRON_VERSION,
  EXTERNAL_HOSTS,
  FUSES,
  hostSupported,
  HOST,
  ORIGIN,
  SCHEME,
  WEB_PREFERENCES,
  checkBundleCut,
  externalUrlAllowed,
  isAppUrl,
  parseStaticHeaders,
  permissionAllowed,
  readDemoConfig,
  requireCsp,
  smokeAllowed,
} from '../desktop/policy.mjs';
import { telemetryEnabled } from '../../packages/app/src/telemetry/enabled';
import { accountsEnabled } from '../../packages/app/src/account/enabled';
import { feedbackSends } from '../../packages/app/src/feedback/gate';
import { DESKTOP_HOSTNAME, DESKTOP_PROTOCOL, isDesktopPage, playerHost } from '../../packages/app/src/shell/player-host';
import { DEMO_CUT_ENV as APP_DEMO_CUT_ENV, DEMO_CUT_FILE as APP_DEMO_CUT_FILE, demoCutFromEnv } from '../../packages/app/vite-plugin-demo-cut';
import { CREDITS } from '../../packages/app/src/credits-data';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');
/** Source with `//` line comments and `/* *\/` blocks removed, so a comment can never satisfy a pin. */
const code = (rel: string): string =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\/\/.*$/, ''))
    .join('\n');
const count = (s: string, needle: string): number => s.split(needle).length - 1;

describe('the page host is not a real host (telemetry, accounts, feedback stay off)', () => {
  it('serves from app://roaring-lions.local', () => {
    expect(HOST).toBe('roaring-lions.local');
    expect(ORIGIN).toBe('app://roaring-lions.local');
  });

  // Each gate is run on the desktop host AND on the deployed host, so a gate that read "off" for every input fails here.
  const REAL = 'roaring-lions.pint12.workers.dev';
  const q = () => new URLSearchParams();
  const tele = (hostname: string) => telemetryEnabled({ prod: true, hostname, query: q(), gpc: false, dnt: false, optedOut: false });

  it('telemetry: off on the desktop host, on on the deployed one', () => {
    expect(tele(HOST)).toBe(false);
    expect(tele(REAL)).toBe(true);
  });
  it('accounts: off on the desktop host, on on the deployed one', () => {
    expect(accountsEnabled(q(), { prod: true, hostname: HOST })).toBe(false);
    expect(accountsEnabled(q(), { prod: true, hostname: REAL })).toBe(true);
  });
  it('feedback: off on the desktop host, on on the deployed one', () => {
    expect(feedbackSends({ prod: true, hostname: HOST })).toBe(false);
    expect(feedbackSends({ prod: true, hostname: REAL })).toBe(true);
  });
  // GH-1418 (lead, 20 Nov): the three player-facing helpers ask `playerHost`, which counts the desktop page as real.
  it("the helpers' gate (playerHost) knows the desktop page by this scheme and host, and only by both", () => {
    expect(`${SCHEME}:`).toBe(DESKTOP_PROTOCOL);
    expect(HOST).toBe(DESKTOP_HOSTNAME);
    expect(isDesktopPage({ prod: true, hostname: HOST, protocol: `${SCHEME}:` })).toBe(true);
    expect(playerHost({ prod: true, hostname: HOST, protocol: `${SCHEME}:` })).toBe(true);
    expect(playerHost({ prod: true, hostname: HOST, protocol: 'http:' })).toBe(false);
    expect(playerHost({ prod: true, hostname: REAL, protocol: 'https:' })).toBe(true);
  });
  it('main.mjs serves and loads that one host', () => {
    const main = code('tools/desktop/main.mjs');
    expect(main).toMatch(/resolveRequest\(request\.url, \{ host: HOST,/);
    expect(main).toMatch(/win\.loadURL\(`\$\{ORIGIN\}/);
    expect(main).not.toMatch(/roaring-lions\.[a-z]/);
  });
});

describe('webPreferences', () => {
  it('pins every flag', () => {
    expect(WEB_PREFERENCES).toEqual({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
    expect(Object.isFrozen(WEB_PREFERENCES)).toBe(true);
  });

  it('main.mjs passes WEB_PREFERENCES and nothing else, has no preload, and sandboxes every renderer', () => {
    const main = code('tools/desktop/main.mjs');
    expect(count(main, 'webPreferences:')).toBe(1);
    expect(main).toContain('webPreferences: WEB_PREFERENCES,');
    for (const flag of ['contextIsolation', 'nodeIntegration', 'sandbox:', 'webSecurity', 'preload']) expect(main).not.toContain(flag);
    expect(main).toMatch(/^if \(!app\.commandLine\.hasSwitch\('no-sandbox'\)\) app\.enableSandbox\(\);$/m);
  });
});

describe('navigation and external links', () => {
  it.each([
    ['app://roaring-lions.local/', true],
    ['app://roaring-lions.local/mission/beit_sahwan_0_tutorial', true],
    ['app://roaring-lions.local', true],
    ['app://evil.local/', false],
    ['app://roaring-lions.local.evil.com/', false],
    ['app://u:p@roaring-lions.local/', false],
    ['https://roaring-lions.local/', false],
    ['file:///etc/passwd', false],
    ['not a url', false],
  ])('isAppUrl(%s) is %s', (url, want) => {
    expect(isAppUrl(url)).toBe(want);
  });

  it('allow-lists exactly four hosts', () => {
    expect([...EXTERNAL_HOSTS]).toEqual(['github.com', 'threejs.org', 'rapier.rs', 'creativecommons.org']);
  });

  it.each([
    ['https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words', true],
    ['https://threejs.org', true],
    ['https://creativecommons.org/licenses/by/4.0/', true],
    ['http://github.com/', false],
    ['https://evil.example/', false],
    ['https://github.com.evil.example/', false],
    ['https://gist.github.com/', false],
    ['https://user@github.com/', false],
    ['https://github.com:8443/', false],
    ['javascript:alert(1)', false],
    ['app://roaring-lions.local/licenses/x.txt', false],
    ['', false],
  ])('externalUrlAllowed(%s) is %s', (url, want) => {
    expect(externalUrlAllowed(url)).toBe(want);
  });

  it('every link on the Credits screen opens (its host is allow-listed)', () => {
    const urls = JSON.stringify(CREDITS).match(/https?:\/\/[^"\s]+/g) ?? [];
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const u of urls) expect(externalUrlAllowed(u), u).toBe(true);
  });

  it('main.mjs gates openExternal and every navigation on the policy, for every web contents', () => {
    const main = code('tools/desktop/main.mjs');
    expect(main).toMatch(/app\.on\('web-contents-created', \(_event, contents\) => lockDown\(contents\)\);/);
    expect(count(main, 'shell.openExternal(')).toBe(1);
    expect(main).toMatch(/if \(externalUrlAllowed\(url\)\) \{\s*if \(SMOKE\) externalOpened\.push\(url\);\s*else void shell\.openExternal\(url\);/);
    expect(main).toMatch(/return \{ action: 'deny' \};/);
    expect(main).toMatch(/if \(!isAppUrl\(url\)\) event\.preventDefault\(\);/);
    expect(main).toContain("contents.on('will-navigate', stayInBundle);");
    expect(main).toContain("contents.on('will-redirect', stayInBundle);");
    expect(main).toContain("contents.on('will-attach-webview', (event) => event.preventDefault());");
  });
});

describe('permissions', () => {
  it('grants only fullscreen and clipboard writes', () => {
    expect([...ALLOWED_PERMISSIONS]).toEqual(['fullscreen', 'clipboard-sanitized-write']);
  });
  it.each([
    ['fullscreen', 'app://roaring-lions.local/', true],
    ['clipboard-sanitized-write', 'app://roaring-lions.local', true],
    ['fullscreen', 'https://evil.example/', false],
    ['fullscreen', undefined, false],
    ['geolocation', 'app://roaring-lions.local/', false],
    ['media', 'app://roaring-lions.local/', false],
    ['notifications', 'app://roaring-lions.local/', false],
    ['clipboard-read', 'app://roaring-lions.local/', false],
    ['openExternal', 'app://roaring-lions.local/', false],
  ])('%s from %s is %s', (permission, from, want) => {
    expect(permissionAllowed(permission, from)).toBe(want);
  });
  it('main.mjs answers every request, check and device prompt through the policy', () => {
    const main = code('tools/desktop/main.mjs');
    expect(main).toMatch(/setPermissionRequestHandler\(\(_wc, permission, callback, details\) => \{\s*callback\(permissionAllowed\(permission, details\.requestingUrl\)\);/);
    expect(main).toMatch(/setPermissionCheckHandler\(\(_wc, permission, requestingOrigin\) => permissionAllowed\(permission, requestingOrigin\)\)/);
    expect(main).toContain('setDevicePermissionHandler(() => false)');
  });
});

describe('the Content-Security-Policy fails closed', () => {
  it('reads the deployed CSP from assets/_headers', () => {
    expect(requireCsp(parseStaticHeaders(read('assets/_headers')))).toMatch(/^default-src 'self'; script-src 'self' 'wasm-unsafe-eval';/);
  });
  it('refuses a headers file with no CSP, an empty one, and a CSP outside the /* block', () => {
    expect(() => requireCsp(parseStaticHeaders(''))).toThrow(/no Content-Security-Policy/);
    expect(() => requireCsp(parseStaticHeaders('/*\n  X-Frame-Options: DENY\n'))).toThrow(/no Content-Security-Policy/);
    expect(() => requireCsp(parseStaticHeaders('/*\n  Content-Security-Policy:   \n'))).toThrow(/no Content-Security-Policy/);
    expect(() => requireCsp(parseStaticHeaders("/api/*\n  Content-Security-Policy: default-src 'self'\n"))).toThrow(/no Content-Security-Policy/);
  });
  it('main.mjs refuses to start, and build-local.mjs to package, without one', () => {
    expect(code('tools/desktop/main.mjs')).toMatch(/requireCsp\(STATIC_HEADERS\);\s*\} catch \(err\) \{\s*refused = true;/);
    expect(code('tools/desktop/build-local.mjs')).toMatch(/requireCsp\(parseStaticHeaders\(/);
  });
});

describe('the smoke run is a build-time property', () => {
  it.each([
    [{ smoke: true }, { RL_DESKTOP_SMOKE: '1' }, true],
    [{ smoke: false }, { RL_DESKTOP_SMOKE: '1' }, false],
    [{ smoke: 'true' }, { RL_DESKTOP_SMOKE: '1' }, false],
    [{}, { RL_DESKTOP_SMOKE: '1' }, false],
    [null, { RL_DESKTOP_SMOKE: '1' }, false],
    [{ smoke: true }, {}, false],
    [{ smoke: true }, { RL_DESKTOP_SMOKE: 'true' }, false],
  ])('smokeAllowed(%j, %j) is %s', (build, env, want) => {
    expect(smokeAllowed(build, env)).toBe(want);
  });
  it('main.mjs reads it from the manifest and gates the SwiftShader switches on it', () => {
    const main = code('tools/desktop/main.mjs');
    expect(main).toContain('const SMOKE = smokeAllowed(BUILD, process.env);');
    // The variable alone is never read: only smokeAllowed, which also needs the manifest, decides.
    expect(main).not.toMatch(/RL_DESKTOP_SMOKE\b(?!_)/);
    expect(main).toMatch(/if \(SMOKE\) \{\s*if \(process\.platform !== 'darwin'\) \{\s*app\.commandLine\.appendSwitch\('enable-unsafe-swiftshader'\);/);
    expect(count(main, 'enable-unsafe-swiftshader')).toBe(1);
  });
  it('build-local.mjs packages the shipped bundle with smoke:false', () => {
    expect(code('tools/desktop/build-local.mjs')).toMatch(/const shipped = await packageBundle\(\{ smoke: false \}\);/);
  });
});

describe('the binary', () => {
  it('pins every fuse', () => {
    expect(FUSES).toEqual({
      RunAsNode: false,
      EnableCookieEncryption: false,
      EnableNodeOptionsEnvironmentVariable: false,
      EnableNodeCliInspectArguments: false,
      EnableEmbeddedAsarIntegrityValidation: true,
      OnlyLoadAppFromAsar: true,
      LoadBrowserProcessSpecificV8Snapshot: false,
      GrantFileProtocolExtraPrivileges: false,
      WasmTrapHandlers: true,
    });
  });
  it('names exactly the fuses @electron/fuses knows', async () => {
    const { FuseV1Options } = await import('@electron/fuses');
    const names = Object.keys(FuseV1Options).filter((k) => Number.isNaN(Number(k)));
    expect(Object.keys(FUSES).sort()).toEqual(names.sort());
  });
  it('pins the Electron runtime by version and SHA-256', () => {
    expect(ELECTRON_VERSION).toBe('45.2.1');
    expect(ELECTRON_SHA256).toEqual({
      'electron-v45.2.1-linux-x64.zip': '616efc1ae4784af1a4f3f0e8774e73e7030e7bd1708da9d09bcf543dfa499beb',
      'electron-v45.2.1-linux-arm64.zip': 'e04e635e7312f4b361664e18319aefddbcaaebfdee9c8d9a521e520aa8d385bb',
      'electron-v45.2.1-darwin-arm64.zip': 'a9a1a0a5b64df714957f83467c84823cb34792205922c6f136550b2403605922',
      'electron-v45.2.1-win32-x64.zip': '7c342aee45d5b4ccafe5dfe9037028796b082735a576e21e2b4e2d8422ebb727',
    });
  });
  it('builds only on linux-x64, linux-arm64 and (local, unsigned) darwin-arm64', () => {
    expect(hostSupported('linux', 'x64')).toBe(true);
    expect(hostSupported('linux', 'arm64')).toBe(true);
    expect(hostSupported('darwin', 'arm64')).toBe(true);
    expect(hostSupported('darwin', 'x64')).toBe(false);
    expect(hostSupported('win32', 'x64')).toBe(false); // the Windows package is cross-built (desktop_win32.test.ts)
    expect(hostSupported('win32', 'arm64')).toBe(false);
    expect(hostSupported('linux', 'ia32')).toBe(false);
  });
  it('never signs, notarises or publishes: darwin gets the ad-hoc re-sign and nothing else', () => {
    const build = code('tools/desktop/build-local.mjs');
    expect(build).toContain('if (isMac) config.resetAdHocDarwinSignature = true;');
    // Everything else about signing is the structural scan below ("no desktop code signs for distribution").
  });
  it('build-local.mjs ships an asar, checks the download, flips the fuses and reads them back', () => {
    const build = code('tools/desktop/build-local.mjs');
    expect(build).toMatch(/^\s*asar: true,$/m);
    expect(build).toContain('download: { cacheRoot: CACHE, checksums: ELECTRON_SHA256 },');
    expect(build).toContain('await flipFuses(binary, config);');
    expect(build).toContain('const wire = await getCurrentFuseWire(binary);');
    expect(build).not.toMatch(/unsafelyDisableChecksums|mirrorOptions/);
  });
});

// GH-1418: the only signature any desktop build carries is @electron/fuses' ad-hoc re-sign (`codesign --sign -`, no
// certificate, darwin only), asked for by ONE line of build-local.mjs. A single regex over one file let
// `run('codesign', ['--sign', 'Developer ID Application', ...])` through, so this is structural instead: every code line
// of every file in tools/desktop/ (and every `desktop*` script in package.json) is scanned for each signing token
// below, and the only hits allowed are the exact lines in ALLOWED, each of which must still be there exactly once.
// Comment lines are skipped (the file headers say what is never done, in those words); a token on a code line, a
// trailing comment included, fails.
const SIGNING_TOKENS: readonly (readonly [string, RegExp])[] = [
  ['codesign, in any form', /codesign/i],
  ['a --sign flag', /--sign\b/i],
  ['a bare -s argument', /(['"`])-s\1/],
  ['the word sign', /(^|[^a-z])sign(?!al)/i],
  ['a camelCase ...Sign... name', /[a-z]Sign(?!al)/],
  ['osx-sign', /osx[-_]?sign/i],
  ['@electron/osx-sign or @electron/notarize', /@electron\/(osx-sign|notarize)/i],
  ['notarisation (notarize, notarytool)', /notar/i],
  ['altool', /altool/i],
  ['xcrun', /xcrun/i],
  ['a Developer ID identity', /developer[\s_-]*id/i],
  ['--timestamp', /--timestamp/i],
  ['an identity, keychain or installer-signing tool', /keychain|find-identity|signtool|osslsigncode|productsign|productbuild|pkgbuild/i],
];
/** The short, explicit allow-list: file, exact trimmed line, and the tokens that line may hit. */
const ALLOWED: readonly { file: string; line: string; tokens: readonly string[] }[] = [
  { file: 'build-local.mjs', line: 'if (isMac) config.resetAdHocDarwinSignature = true;', tokens: ['a camelCase ...Sign... name'] },
  // xvfb-run's own -s (its X server's arguments), not a signing identity.
  { file: 'build-local.mjs', line: "argv = ['-a', '-s', '-screen 0 1600x900x24', binary, ...electronArgs];", tokens: ['a bare -s argument'] },
];
const tokensIn = (line: string): string[] => SIGNING_TOKENS.filter(([, re]) => re.test(line)).map(([name]) => name);
/** Code lines of a source file: `//` lines and `/* ... *\/` runs are dropped; code after a closing `*\/` is kept. */
function codeLines(src: string): { n: number; text: string }[] {
  const out: { n: number; text: string }[] = [];
  let inBlock = false;
  src.split('\n').forEach((raw, i) => {
    let t = raw.trim();
    if (!inBlock && t.startsWith('/*')) inBlock = true;
    if (inBlock) {
      const end = t.indexOf('*/', t.startsWith('/*') ? 2 : 0);
      if (end < 0) return;
      inBlock = false;
      t = t.slice(end + 2).trim();
    }
    if (t === '' || t.startsWith('//')) return;
    out.push({ n: i + 1, text: t });
  });
  return out;
}
/** Every signing token on a code line that ALLOWED does not cover, plus every ALLOWED line not seen exactly once. */
function signingFindings(files: readonly { file: string; src: string }[]): string[] {
  const findings: string[] = [];
  const seen = new Map<(typeof ALLOWED)[number], number>(ALLOWED.map((a) => [a, 0]));
  for (const { file, src } of files) {
    for (const { n, text } of codeLines(src)) {
      const allow = ALLOWED.find((a) => a.file === file && a.line === text);
      if (allow !== undefined) seen.set(allow, (seen.get(allow) ?? 0) + 1);
      for (const tok of tokensIn(text)) if (!allow?.tokens.includes(tok)) findings.push(`${file}:${n} ${tok}: ${text}`);
    }
  }
  for (const [a, k] of seen) if (k !== 1) findings.push(`ALLOWED line seen ${k} times, want 1: ${a.file}: ${a.line}`);
  return findings;
}
const tokenFindings = (file: string, src: string): string[] => signingFindings([{ file, src }]).filter((f) => !f.startsWith('ALLOWED'));

describe('no desktop code signs for distribution (only the ad-hoc fuse re-sign)', () => {
  const desktopFiles = readdirSync(path.join(ROOT, 'tools', 'desktop')).map((f) => ({ file: f, src: read(`tools/desktop/${f}`) }));
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
  const desktopScripts = Object.entries(scripts)
    .filter(([k]) => k.startsWith('desktop'))
    .map(([k, v]) => ({ file: `package.json scripts.${k}`, src: v }));

  it('scans the real files (not an empty list)', () => {
    const names = desktopFiles.map((f) => f.file);
    for (const f of ['build-local.mjs', 'main.mjs', 'policy.mjs', 'resolve.mjs', 'crash.mjs', 'asar-integrity.mjs']) expect(names).toContain(f);
    expect(codeLines(read('tools/desktop/build-local.mjs')).length).toBeGreaterThan(200);
    expect(desktopScripts.map((s) => s.file)).toContain('package.json scripts.desktop:package');
  });
  it('finds no signing token in tools/desktop/ or the desktop scripts beyond the allow-list', () => {
    expect(signingFindings([...desktopFiles, ...desktopScripts])).toEqual([]);
  });
  // The scanner's own oracle: literal lines, each of which must be refused.
  it.each([
    "run('codesign', ['--sign', 'Developer ID Application', app]);",
    "execFile('codesign', ['-s', 'ABCDE12345', app]);",
    "spawnSync('sh', ['-c', `codesign --deep -s ${id} ${app}`]);",
    "run('xcrun', ['notarytool', 'submit', zip, '--wait']);",
    "run('xcrun', ['altool', '--notarize-app', '-f', zip]);",
    "import { signAsync } from '@electron/osx-sign';",
    "const { notarize } = await import('@electron/notarize');",
    'osxSign: {},',
    'windowsSign: true,',
    "import { sign } from '@electron/windows-sign';",
    "run('osslsigncode', ['-certs', pem, exe]);",
    "run('/usr/bin/security', ['find-identity', '-v']);",
    "const flags = ['--timestamp', '--options', 'runtime'];",
    "const who = 'Developer ID Application: Someone (ABCDE12345)';",
    'config.resetAdHocDarwinSignature = true;',
  ])('refuses %s', (line) => {
    expect(tokenFindings('build-local.mjs', line).length).toBeGreaterThan(0);
  });
  it('accepts exactly the allow-listed lines, and refuses a missing, duplicated or moved one', () => {
    const src = ALLOWED.map((a) => `  ${a.line}`).join('\n');
    expect(signingFindings([{ file: 'build-local.mjs', src }])).toEqual([]);
    expect(signingFindings([{ file: 'build-local.mjs', src: '' }]).length).toBe(ALLOWED.length);
    expect(signingFindings([{ file: 'build-local.mjs', src: `${src}\n${src}` }]).length).toBe(ALLOWED.length);
    expect(tokenFindings('main.mjs', src).length).toBe(ALLOWED.length);
  });
  it('skips comments, but not code after a block comment closes, nor a line with a trailing comment', () => {
    expect(tokenFindings('x', "// run('codesign')\n/*\n codesign\n*/")).toEqual([]);
    expect(tokenFindings('x', "/* note */ run('codesign');").length).toBe(1);
    expect(tokenFindings('x', 'run(cmd); // codesign').length).toBe(1);
  });
});

describe('the demo content cut (the lead\'s ruling of 20 Nov 2026; the desktop ships the whole game since GH-2079)', () => {
  const missionIds = readdirSync(path.join(ROOT, 'data', 'missions'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => (JSON.parse(read(`data/missions/${f}`)) as { id: string }).id);
  // The lead's rulings of 20 Nov 2026: the tutorial, First Light, then Beit Sahwan I to IV.
  const LEAD = [
    'beit_sahwan_0_tutorial',
    'beit_sahwan_breach',
    'beit_sahwan_1_recon',
    'beit_sahwan_2_foothold',
    'beit_sahwan_3_clearance',
    'beit_sahwan_4_subterranean',
  ];

  it('demo.json is null: the desktop ships the whole game, the browser being the demo (GH-2079, GH-2047)', () => {
    expect(readDemoConfig(JSON.parse(read('tools/desktop/demo.json')), missionIds)).toEqual({ missions: null });
  });
  it('a list in demo.json still cuts the desktop to it: the lead\'s six pass the check', () => {
    expect(readDemoConfig({ missions: LEAD }, missionIds)).toEqual({ missions: LEAD });
  });
  it('after the tutorial, the cut is the whole of Beit Sahwan, in world.json\'s order (First Light, then I to IV)', () => {
    const world = JSON.parse(read('data/campaign/world.json')) as { regions: { towns: { id: string; missions: string[] }[] }[] };
    const town = world.regions.flatMap((r) => r.towns).find((t) => t.id === 'beit_sahwan');
    expect(town?.missions).toEqual(LEAD.slice(1));
  });
  it('accepts null (the whole build) and refuses an empty list, an unknown id, a duplicate and a non-string', () => {
    expect(readDemoConfig({ missions: null }, missionIds)).toEqual({ missions: null });
    expect(() => readDemoConfig({ missions: [] }, missionIds)).toThrow(/empty/);
    expect(() => readDemoConfig({ missions: ['beit_sahwan_9_nowhere'] }, missionIds)).toThrow(/no mission beit_sahwan_9_nowhere/);
    expect(() => readDemoConfig({ missions: ['beit_sahwan_1_recon', 'beit_sahwan_1_recon'] }, missionIds)).toThrow(/twice/);
    expect(() => readDemoConfig({ missions: [7] }, missionIds)).toThrow(/not a mission id/);
    expect(() => readDemoConfig({ missions: 'beit_sahwan_1_recon' }, missionIds)).toThrow(/null or a list/);
  });
  it('refuses an unknown key, a missing one and a non-object', () => {
    expect(() => readDemoConfig({ missions: null, maps: [] }, missionIds)).toThrow(/unknown key maps/);
    expect(() => readDemoConfig({}, missionIds)).toThrow(/missing "missions"/);
    expect(() => readDemoConfig([], missionIds)).toThrow(/expected an object/);
  });
  it('the web build must carry exactly the manifest\'s cut', () => {
    const cut = { missions: ['a', 'b'] };
    expect(() => checkBundleCut(cut, '{"missions":["a","b"]}\n')).not.toThrow();
    expect(() => checkBundleCut({ missions: null }, null)).not.toThrow();
    expect(() => checkBundleCut(cut, null)).toThrow(/carries no content cut/);
    expect(() => checkBundleCut({ missions: null }, '{"missions":["a"]}')).toThrow(/names none/);
    expect(() => checkBundleCut(cut, '{"missions":["a"]}')).toThrow(/is not demo.json/);
    expect(() => checkBundleCut(cut, '{"missions":["b","a"]}')).toThrow(/is not demo.json/);
    expect(() => checkBundleCut(cut, 'nope')).toThrow(/not JSON/);
  });
  it('the packager and the web build agree on the variable and the file, and the plugin reads the list back', () => {
    expect(DEMO_CUT_ENV).toBe('RL_DEMO_MISSIONS');
    expect(APP_DEMO_CUT_ENV).toBe(DEMO_CUT_ENV);
    expect(DEMO_CUT_FILE).toBe('demo-cut.json');
    expect(APP_DEMO_CUT_FILE).toBe(DEMO_CUT_FILE);
    expect(demoCutFromEnv(JSON.stringify(LEAD))).toEqual(LEAD);
  });
  it('build-local.mjs reads the cut before the build, hands it to pnpm build, checks the build, and writes it into the manifest', () => {
    const build = code('tools/desktop/build-local.mjs');
    expect(build).toMatch(/demo = readDemoConfig\(JSON\.parse\(readFileSync\(path\.join\(HERE, 'demo\.json'\), 'utf8'\)\), missionIds\);/);
    expect(build).toContain('if (demo.missions !== null) env[DEMO_CUT_ENV] = JSON.stringify(demo.missions);');
    expect(build).toContain("delete env[DEMO_CUT_ENV];");
    expect(build.indexOf('readDemoConfig(')).toBeLessThan(build.indexOf("run('pnpm', ['build'], { env })"));
    expect(build).toContain("checkBundleCut(demo, existsSync(cutFile) ? readFileSync(cutFile, 'utf8') : null);");
    expect(build.indexOf('checkBundleCut(')).toBeGreaterThan(build.indexOf("run('pnpm', ['build'], { env })"));
    expect(build).toMatch(/const manifest = \{[^}]*\bdemo,/);
  });
});
