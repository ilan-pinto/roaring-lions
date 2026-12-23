// GH-2958: the pure parts of `pnpm net:hidden-tab`. The browser run itself never runs in CI. Oracles are literals.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_KEYCHAIN_FLAGS, THROTTLE_OFF_FLAGS, ackGaps, chromiumArgs, devtoolsUrl, exitCode, failures, outcome, parseArgs, preflightHttp, stalledMs, type EngineRow, type PreflightCtx } from './hidden-tab-proof';
import { buildId } from './build-id';

function row(over: Partial<EngineRow>): EngineRow {
  return {
    engine: 'chromium', hiddenBy: 'cdp-minimize', hideTries: [],
    visible: { acks: 60, longestMs: 600, overStall: 0 },
    hidden: { acks: 840, longestMs: 1100, overStall: 0 },
    rafWhileHidden: 0, stalledHiddenMs: 0,
    atReturn: { seat0: 9000, page: 8998, status: { kind: 'live', behind: 2 } },
    heapMiB: null, consoleErrors: [], live: true, notLive: null, notHidden: null, error: null,
    ...over,
  };
}

describe('parseArgs', () => {
  it('defaults: all three engines, 7 minutes hidden, headless, this checkout', () => {
    expect(parseArgs([])).toEqual({ engines: ['chromium', 'firefox', 'webkit'], hiddenMs: 420_000, appRepo: null, headed: false, out: null });
  });
  it('reads engines, minutes, headed and an app checkout; refuses what it does not know', () => {
    const a = parseArgs(['--', '--engines=webkit,chromium', '--hidden-min=6.5', '--headed', '--app-repo=/x/y', '--port=5300']);
    expect(a).toEqual({ engines: ['webkit', 'chromium'], hiddenMs: 390_000, appRepo: '/x/y', headed: true, out: null });
    expect(parseArgs(['--engines=edge'])).toEqual({ error: 'unknown engine "edge": chromium, firefox, webkit' });
    expect(parseArgs(['--hidden-min=0.5'])).toEqual({ error: '--hidden-min is 1-20 minutes' });
    expect(parseArgs(['--engines=webkit,webkit'])).toEqual({ error: '--engines entries must be distinct' });
    expect('error' in parseArgs(['--loud'])).toBe(true);
  });
});

describe('ackGaps', () => {
  it('counts the acks inside the window and the longest gap, the window edges included', () => {
    expect(ackGaps([500, 1000, 1500, 2000], 1000, 3000)).toEqual({ acks: 3, longestMs: 1000, overStall: 0 });
  });
  it('a gap over 2 s is a stall the room raised; exactly 2 s is not', () => {
    expect(ackGaps([0, 2000, 4500, 5000], 0, 5000)).toEqual({ acks: 4, longestMs: 2500, overStall: 1 });
  });
  it('a window with no ack is one gap its whole length', () => {
    expect(ackGaps([100, 9000], 1000, 8000)).toEqual({ acks: 0, longestMs: 7000, overStall: 1 });
  });
  it('a silent tail after the last ack counts', () => {
    expect(ackGaps([1000, 1500], 1000, 6000)).toEqual({ acks: 2, longestMs: 4500, overStall: 1 });
  });
});

describe('stalledMs', () => {
  it('sums the time seat 0 saw the room behind-stalled on seat 1, clipped to the window', () => {
    const s = [
      { t: 0, behindOnSeat1: true },
      { t: 100, behindOnSeat1: false },
      { t: 200, behindOnSeat1: true },
      { t: 450, behindOnSeat1: true },
      { t: 500, behindOnSeat1: false },
    ];
    expect(stalledMs(s, 50, 1000)).toBe(50 + 300);
    expect(stalledMs(s, 0, 300)).toBe(100 + 100);
  });
  it('the last sample holds to the window end', () => {
    expect(stalledMs([{ t: 0, behindOnSeat1: false }, { t: 400, behindOnSeat1: true }], 0, 1000)).toBe(600);
  });
});

describe('failures', () => {
  it('a seat that kept up has none', () => {
    expect(failures(row({}))).toEqual([]);
  });
  it('names a gap over the stall threshold, no acks at all, stalled time and a page left behind at the return', () => {
    expect(failures(row({ hidden: { acks: 12, longestMs: 61_000, overStall: 7 } }))).toEqual(['7 ack gap(s) over 2000 ms while hidden (longest 61000 ms)']);
    expect(failures(row({ hidden: { acks: 0, longestMs: 420_000, overStall: 1 } }))).toEqual(['no ack was sent while hidden']);
    expect(failures(row({ stalledHiddenMs: 2050 }))).toEqual(['seat 0 saw 2050 ms behind-stalled on seat 1 while hidden']);
    expect(failures(row({ atReturn: { seat0: 9000, page: 8989, status: null } }))).toEqual(['at the return the page was at tick 8989, seat 0 at 9000']);
    expect(failures(row({ atReturn: { seat0: 9000, page: 8990, status: null } }))).toEqual([]);
  });
});

describe('outcome and exit code (RL Old Mac: a control that never joined read as FAILS)', () => {
  const failing = { hidden: { acks: 12, longestMs: 61_000, overStall: 7 } };
  it('a measured row keeps up or fails; nothing else is a measurement', () => {
    expect(outcome(row({}))).toBe('keeps-up');
    expect(outcome(row(failing))).toBe('fails');
  });
  it('a page that never went live is NEVER LIVE, whatever else the row holds, and never FAILS', () => {
    expect(outcome(row({ ...failing, live: false, notLive: 'build_mismatch' }))).toBe('never-live');
    expect(outcome(row({ live: false, hiddenBy: null, hidden: null }))).toBe('never-live');
  });
  it('a live page no strategy hid, or one seen visible inside the window, is NOT HIDDEN, never FAILS', () => {
    expect(outcome(row({ ...failing, hiddenBy: null }))).toBe('not-hidden');
    expect(outcome(row({ ...failing, notHidden: 'the page reported visible inside the hidden window' }))).toBe('not-hidden');
  });
  it('a run that could not measure is ERROR', () => {
    expect(outcome(row({ error: 'no in-process client', live: false }))).toBe('error');
    expect(outcome(row({ hidden: null }))).toBe('error');
  });
  it('the exit code: 0 only when every row keeps up; each other outcome its own non-zero code; the worst row decides', () => {
    expect(exitCode([row({})])).toBe(0);
    expect(exitCode([row({}), row(failing)])).toBe(1);
    expect(exitCode([row(failing), row({ hiddenBy: null })])).toBe(3);
    expect(exitCode([row({ hiddenBy: null }), row({ live: false })])).toBe(4);
    expect(exitCode([row({ live: false }), row({ error: 'x' })])).toBe(5);
    expect(exitCode([])).toBe(5);
  });
});

describe('the room is labelled with the SERVED checkout\'s build', () => {
  it('buildId(env, root) reads that checkout\'s version and commit, not this one\'s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lions-build-id-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '9.9.9' }));
      const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      git('init', '-q');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
      const sha = git('rev-parse', 'HEAD');
      expect(buildId({}, dir)).toBe(`9.9.9+${sha}`);
      expect(buildId({}, dir)).not.toBe(buildId({}));
      // The env still wins over git, as vite.config.ts's appCommit() does.
      expect(buildId({ WORKERS_CI_COMMIT_SHA: 'ABCDEF1' }, dir)).toBe('9.9.9+abcdef1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
  it('the tool asks for the build of --app-repo when it is given', () => {
    const src = readFileSync(new URL('./hidden-tab-proof.ts', import.meta.url), 'utf8');
    expect(src).toContain('const build = buildId(process.env, args.appRepo ?? REPO);');
    expect(src).toContain('dev = await ensureDevServer(port, args.appRepo ?? REPO, TAG);');
  });
});

describe('Chromium as this tool starts it (RL Old Mac: Playwright\'s launch never lets a page hide)', () => {
  it('names the three flags that keep a hidden page running', () => {
    expect(THROTTLE_OFF_FLAGS).toEqual(['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']);
  });
  it('names the two flags that keep it off the macOS keychain (RL Old Mac: every http page hung without them)', () => {
    expect(NO_KEYCHAIN_FLAGS).toEqual(['--use-mock-keychain', '--password-store=basic']);
  });
  it('new headless, its own profile, the DevTools port, no keychain, the GPU args, and none of the throttle-off flags', () => {
    const a = chromiumArgs({ headed: false, userDataDir: '/tmp/p', gpu: ['--use-angle=metal'] });
    expect(a).toEqual(['--headless=new', '--remote-debugging-port=0', '--user-data-dir=/tmp/p', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--window-size=1280,720', '--use-angle=metal', 'about:blank']);
    expect(a.filter((x) => x.startsWith('--disable-'))).toEqual([]);
    expect(chromiumArgs({ headed: true, userDataDir: '/tmp/p', gpu: [] })).not.toContain('--headless=new');
  });
  it('refuses a throttle-off flag that arrives through the GPU args', () => {
    expect(() => chromiumArgs({ headed: false, userDataDir: '/tmp/p', gpu: ['--disable-renderer-backgrounding'] }))
      .toThrow('chromiumArgs would keep a hidden page running: --disable-renderer-backgrounding');
  });
  it('reads the DevTools URL off stderr, and nothing before it is printed', () => {
    expect(devtoolsUrl('[0101/0:INFO] starting\nDevTools listening on ws://127.0.0.1:53012/devtools/browser/ab-12\nmore')).toBe('ws://127.0.0.1:53012/devtools/browser/ab-12');
    expect(devtoolsUrl('[0101/0:INFO] starting\n')).toBeNull();
  });
  it('attaches with no Playwright defaults, uses the default context, and stops the browser by its own pid', () => {
    const src = readFileSync(new URL('./hidden-tab-proof.ts', import.meta.url), 'utf8');
    const launch = src.slice(src.indexOf('async function launchChromium('), src.indexOf('async function launchOther('));
    expect(launch).toContain('await chromium.connectOverCDP(url, { noDefaults: true });');
    expect(launch).toContain('const ctx = browser.contexts()[0];');
    expect(launch).not.toContain('newContext(');
    expect(launch).toContain("process.kill(proc.pid, 'SIGTERM');");
    expect(launch).not.toMatch(/chromium\.launch\(/);
    expect(src).toContain("engine === 'chromium' ? await launchChromium(args.headed) : await launchOther(engine, args.headed)");
  });
});

describe('the self-check: one real http page loads before anything is measured (RL Old Mac: about:blank loaded, http hung)', () => {
  const ctxFor = (goto: () => Promise<{ ok(): boolean; status(): number } | null>, log: string[]): PreflightCtx => ({
    async newPage() {
      return {
        async goto(url: string, o: { waitUntil: string; timeout: number }) { log.push(`goto ${url} ${o.waitUntil} ${o.timeout}`); return goto(); },
        async close() { log.push('close'); },
      };
    },
  });
  it('passes on a page that answers 200, and closes it', async () => {
    const log: string[] = [];
    await preflightHttp(ctxFor(async () => ({ ok: () => true, status: () => 200 }), log), 'http://localhost:5253');
    expect(log).toEqual(['goto http://localhost:5253/ domcontentloaded 20000', 'close']);
  });
  it('a page that never loads is an error naming the URL and the keychain, and the page is still closed', async () => {
    const log: string[] = [];
    await expect(preflightHttp(ctxFor(async () => { throw new Error('Timeout 20000ms exceeded.'); }, log), 'http://localhost:5253'))
      .rejects.toThrow('self-check: http://localhost:5253/ did not load in 20 s (a keychain prompt? see NO_KEYCHAIN_FLAGS): Timeout 20000ms exceeded.');
    expect(log).toEqual(['goto http://localhost:5253/ domcontentloaded 20000', 'close']);
  });
  it('a 404, or no response at all, is an error too', async () => {
    await expect(preflightHttp(ctxFor(async () => ({ ok: () => false, status: () => 404 }), []), 'http://localhost:5253')).rejects.toThrow('self-check: http://localhost:5253/ answered 404');
    await expect(preflightHttp(ctxFor(async () => null, []), 'http://localhost:5253')).rejects.toThrow('self-check: http://localhost:5253/ answered nothing');
  });
  it('runs for every engine, after the launch and before the measurement', () => {
    const src = readFileSync(new URL('./hidden-tab-proof.ts', import.meta.url), 'utf8');
    const loop = src.slice(src.indexOf('for (const engine of args.engines)'), src.indexOf('const conditions ='));
    const at = (s: string): number => { const i = loop.indexOf(s); expect(i, s).toBeGreaterThanOrEqual(0); return i; };
    expect(at('engaged = engine ===')).toBeLessThan(at('await preflightHttp(engaged.ctx, origin);'));
    expect(at('await preflightHttp(engaged.ctx, origin);')).toBeLessThan(at('await measureEngine('));
  });
});
