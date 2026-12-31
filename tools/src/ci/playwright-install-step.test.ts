// GH-2546 round 2: every "Install Playwright ..." step of ci.yml, RUN. `--with-deps` runs apt-get update and apt-get install on
// every run (0.3 to 1.1 min) even when the runner image already has every package; each step now asks first with
// `playwright install-deps --dry-run <browsers>` (Playwright 1.65: `apt-get install -s` over the same package list, exit
// non-zero when any package is missing or the simulation fails) and pays for apt only then. Here each step's `run:` body is read
// out of the workflow and executed with bash; `pnpm` and `sleep` are stubs that log their arguments, and the stub `pnpm` answers
// the dry run with the exit code a test chooses. GH-2760: the body runs the real tools/ci/apt-drop-microsoft.sh from the repo root,
// against a scratch /etc/apt (APT_ETC) holding the runner's Microsoft source, on the apt path only. GH-2972: the visual-engines
// step also cuts a STALLED install and tries it once more. It has its own cases below, run with `bash -e` (the runner's shell for
// a `run:` body), the real `timeout`, and stubs that hang and leave a child behind.
import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CI_YML, jobIds, job, steps } from './ci-yml';

/** The dedented `run: |` body of one step's text. */
function runBody(step: string): string {
  const lines = step.split('\n');
  const at = lines.findIndex((l) => l.trim() === 'run: |');
  if (at < 0) return '';
  const indent = lines[at].length - lines[at].trimStart().length + 2;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && l.length - l.trimStart().length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

const INSTALLS = jobIds().flatMap((id) =>
  steps(job(id))
    .filter((s) => /\n {8}name: Install Playwright|^ {6}- name: Install Playwright/.test(s))
    .map((s) => ({ id, name: /name: (Install Playwright[^\n]*)/.exec(s)?.[1] ?? '', body: runBody(s) })),
);

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const MS_LIST = 'deb [arch=amd64,armhf,arm64] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n';
const UBUNTU_LIST = 'deb http://azure.archive.ubuntu.com/ubuntu resolute main\n';

/** Run `body` with stub pnpm and sleep, from the repo root, over a scratch /etc/apt whose sources.list.d holds `apt`. The dry run
 * exits `dryRun`; every install exits `install`. `apt` comes back as the names left in sources.list.d. */
function run(body: string, dryRun: number, install: number, sources: Record<string, string> = { 'microsoft-prod.list': MS_LIST }): { code: number; calls: string[]; apt: string[] } {
  const d = mkdtempSync(path.join(os.tmpdir(), 'pw-step-'));
  dirs.push(d);
  const etc = path.join(d, 'etc-apt');
  mkdirSync(path.join(etc, 'sources.list.d'), { recursive: true });
  for (const [name, text] of Object.entries(sources)) writeFileSync(path.join(etc, 'sources.list.d', name), text);
  const log = path.join(d, 'calls.log');
  const stub = (name: string, text: string) => {
    writeFileSync(path.join(d, name), `#!/bin/bash\n${text}\n`);
    chmodSync(path.join(d, name), 0o755);
  };
  stub('pnpm', `echo "pnpm $*" >> "${log}"\ncase "$*" in *install-deps\\ --dry-run*) exit ${dryRun};; *) exit ${install};; esac`);
  stub('sleep', `echo "sleep $*" >> "${log}"`);
  const r = spawnSync('bash', ['-c', body], { cwd: REPO, env: { PATH: `${d}:${process.env.PATH ?? ''}`, APT_ETC: etc }, encoding: 'utf8' });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: r.status ?? -1, calls, apt: readdirSync(path.join(etc, 'sources.list.d')).sort() };
}

describe('the Playwright install steps are found', () => {
  it('ci.yml has eight, one per browser job, each with a body', () => {
    expect(INSTALLS.map((s) => s.id).sort()).toEqual(['gates-core', 'memory-parts', 'visual-backends', 'visual-engines', 'visual-parity', 'visual-routes', 'visual-scenes', 'visual-shots']);
    for (const s of INSTALLS) expect(s.body.length, s.id).toBeGreaterThan(50);
  });
  it('no step anywhere in ci.yml installs with --with-deps unconditionally', () => {
    expect(CI_YML).not.toMatch(/playwright install --with-deps/);
  });
});

describe.each(INSTALLS.filter((s) => s.id !== 'visual-engines').map((s) => [`${s.id}: ${s.name}`, s] as const))('%s', (_label, s) => {
  const browsers = /install-deps --dry-run ([a-z ]+?); then$/m.exec(s.body)?.[1] ?? '';
  it('asks about the same browsers it installs', () => {
    expect(browsers).not.toBe('');
    expect(s.body).toContain(`playwright install $deps ${browsers} && exit 0`);
  });
  it('every package present: installs the browsers without apt, once, and leaves the apt sources alone', () => {
    const r = run(s.body, 0, 0);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([`pnpm --filter @lions/tools exec playwright install-deps --dry-run ${browsers}`, `pnpm --filter @lions/tools exec playwright install ${browsers}`]);
    expect(r.apt).toEqual(['microsoft-prod.list']);
  });
  it('a package missing (or the dry run failing): moves the Microsoft source aside (GH-2760), then installs WITH the system packages', () => {
    const r = run(s.body, 1, 0, { 'microsoft-prod.list': MS_LIST, 'ubuntu.list': UBUNTU_LIST });
    expect(r.code).toBe(0);
    expect(r.calls[1]).toBe(`pnpm --filter @lions/tools exec playwright install --with-deps ${browsers}`);
    expect(r.apt).toEqual(['ubuntu.list']);
  });
  it('the script refusing (a Microsoft source that also names another host) fails the step before any install', () => {
    const r = run(s.body, 1, 0, { 'mixed.list': MS_LIST + UBUNTU_LIST });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([`pnpm --filter @lions/tools exec playwright install-deps --dry-run ${browsers}`]);
    expect(r.apt).toEqual(['mixed.list']);
  });
  it('an install that keeps failing is tried three times, 30 s apart, then fails the step', () => {
    const r = run(s.body, 1, 1);
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c.includes('playwright install --with-deps')).length).toBe(3);
    expect(r.calls.filter((c) => c === 'sleep 30').length).toBe(3);
  });
});

/** How a stubbed install behaves: it works, fails at once, hangs every time or the first time only, hangs with a child that
 * ignores the signal that cuts it, crawls (prints a line every 0.2 s and never finishes), or crawls only while apt's mirror list
 * still names the runner's regional mirror. */
type Stub = 'ok' | 'fail' | 'hang' | 'hang-once' | 'hang-deaf' | 'crawl' | 'crawl-regional';
const REGIONAL = 'http://azure.archive.ubuntu.com/ubuntu/';
/** A stub that hangs does so for this long, far past the attempt limit the test sets, so a step with no limit still ends. */
const HANG_S = 12;
const children: number[] = [];
afterAll(() => {
  for (const pid of children) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Gone already, which is what every case but `hang-deaf` leaves.
    }
  }
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** How long a cut child is given to leave the process table before it counts as left running. */
const GONE_WITHIN_MS = 2000;
const nap = new Int32Array(new SharedArrayBuffer(4));

/**
 * GH-3005: the ids of `pids` still running `GONE_WITHIN_MS` after the step ended. The children a hanging stub records are
 * GRANDCHILDREN of `timeout`, which signals its whole group and then waits for its own child alone. So when the step returns,
 * a grandchild cut a moment ago may not have acted on its signal yet, or may have exited and not been collected by the process
 * that inherits it; signal 0 still finds it either way. Asked once, at once, that read as a survivor (a CI run, 22 Dec: one id,
 * on a test nobody had touched). A child that is really left running outlasts the wait by seconds, so it is still reported:
 * the `hang-deaf` case below is that child. `isAlive` is the probe, so the wait itself is tested with no process and no clock
 * race (the describe below).
 */
function stillRunning(pids: readonly number[], isAlive: (pid: number) => boolean = alive): number[] {
  const until = Date.now() + GONE_WITHIN_MS;
  let left = pids.filter(isAlive);
  while (left.length > 0 && Date.now() < until) {
    Atomics.wait(nap, 0, 0, 20);
    left = left.filter(isAlive);
  }
  return left;
}

describe('the survivor check waits a bounded moment, and no longer (GH-3005)', () => {
  /** A probe that finds `pid` for its first `listedFor` askings, then not; `asked` counts them. */
  function probe(listedFor: (pid: number) => number) {
    const asked = new Map<number, number>();
    const isAlive = (pid: number): boolean => {
      const n = (asked.get(pid) ?? 0) + 1;
      // The wait asks about 100 times in its 2 s. Far past that, it has no bound: fail here, not by hanging the run.
      if (n > 2000) throw new Error(`asked about ${pid} ${n} times: the wait does not end`);
      asked.set(pid, n);
      return n <= listedFor(pid);
    };
    return { isAlive, asked };
  }

  it('a process already gone is not waited for', () => {
    const p = probe(() => 0);
    const t0 = Date.now();
    expect(stillRunning([11, 12], p.isAlive)).toEqual([]);
    expect([p.asked.get(11), p.asked.get(12)]).toEqual([1, 1]);
    expect(Date.now() - t0).toBeLessThan(GONE_WITHIN_MS / 2);
  });

  it('a process still listed for a few askings, then gone, is not a survivor: what the CI run met', () => {
    // 11 is gone at once; 12 is found three times (the first asking and two naps, about 40 ms) and then is not.
    const p = probe((pid) => (pid === 12 ? 3 : 0));
    expect(stillRunning([11, 12], p.isAlive)).toEqual([]);
    expect([p.asked.get(11), p.asked.get(12)]).toEqual([1, 4]);
  });

  it('a process that stays is reported once the wait is over, and the wait is about two seconds', () => {
    const p = probe((pid) => (pid === 12 ? Infinity : 2));
    const t0 = Date.now();
    expect(stillRunning([11, 12, 13], p.isAlive)).toEqual([12]);
    const took = Date.now() - t0;
    expect(took).toBeGreaterThanOrEqual(GONE_WITHIN_MS);
    expect(took).toBeLessThan(GONE_WITHIN_MS + 1500);
    // Those that went are not asked about again.
    expect([p.asked.get(11), p.asked.get(13)]).toEqual([3, 3]);
  });
});

/** Run the visual-engines step. `apt` is how the system packages' install behaves, `browsers` how the browsers' does. */
function runEngines(body: string, o: { dryRun: number; apt?: Stub; browsers?: Stub; sources?: Record<string, string>; mirrorList?: boolean }) {
  const d = mkdtempSync(path.join(os.tmpdir(), 'pw-engines-'));
  dirs.push(d);
  const etc = path.join(d, 'etc-apt');
  mkdirSync(path.join(etc, 'sources.list.d'), { recursive: true });
  mkdirSync(path.join(etc, 'apt.conf.d'), { recursive: true });
  // The image's own Ubuntu source, reading the mirror list or naming its mirror directly, then the test's others.
  const ubuntu = `Types: deb\nURIs: ${o.mirrorList === false ? REGIONAL : 'mirror+file:/etc/apt/apt-mirrors.txt'}\nSuites: resolute\n`;
  for (const [name, text] of Object.entries({ 'ubuntu.sources': ubuntu, ...(o.sources ?? { 'microsoft-prod.list': MS_LIST }) })) {
    writeFileSync(path.join(etc, 'sources.list.d', name), text);
  }
  const log = path.join(d, 'calls.log');
  const kids = path.join(d, 'children');
  const mirrors = path.join(d, 'apt-mirrors.txt');
  writeFileSync(mirrors, `${REGIONAL}\tpriority:1\n`);
  const stub = (name: string, text: string) => {
    writeFileSync(path.join(d, name), `#!/bin/bash\n${text}\n`);
    chmodSync(path.join(d, name), 0o755);
  };
  const act = (how: Stub, mark: string) => {
    const hang = `/bin/sleep ${HANG_S} & echo $! >> "${kids}"; wait; exit 1`;
    if (how === 'hang') return hang;
    // The child ignores SIGTERM (an ignored signal stays ignored across exec), so cutting the stub leaves it running.
    if (how === 'hang-deaf') return `(trap '' TERM; exec /bin/sleep ${HANG_S}) & echo $! >> "${kids}"; wait; exit 1`;
    if (how === 'hang-once') return `if [ ! -e "${d}/${mark}" ]; then touch "${d}/${mark}"; ${hang}; fi; exit 0`;
    const crawl = `echo $$ >> "${kids}"; for n in $(seq 1 ${HANG_S * 5}); do echo "Get:$n libslow"; /bin/sleep 0.2; done; exit 1`;
    if (how === 'crawl') return crawl;
    if (how === 'crawl-regional') return `if grep -q azure "${mirrors}"; then ${crawl}; fi; exit 0`;
    return how === 'fail' ? 'exit 1' : 'exit 0';
  };
  const apt = o.apt ?? 'ok';
  const browsers = o.browsers ?? 'ok';
  // `install --with-deps` (one command for both) behaves as the apt half does, so the same hang reaches a step that installs that way.
  stub(
    'pnpm',
    `echo "pnpm $*" >> "${log}"\ncase "$*" in\n*install-deps\\ --dry-run*) exit ${o.dryRun};;\n*--with-deps*) ${act(apt, 'apt-hung')};;\n*) ${act(browsers, 'browsers-hung')};;\nesac`,
  );
  stub('node', `echo "node $*" >> "${log}"\n${act(apt, 'apt-hung')}`);
  stub('sudo', `echo "sudo $*" >> "${log}"\nexec "$@"`);
  stub('dpkg', `echo "dpkg $*" >> "${log}"`);
  stub('sleep', `echo "sleep $*" >> "${log}"`);
  const out = path.join(d, 'out.log');
  const fd = openSync(out, 'w');
  // A file, not a pipe: a child that outlives the step must not hold this call open.
  const r = spawnSync('bash', ['-e', '-c', body], {
    cwd: REPO,
    env: { PATH: `${d}:${process.env.PATH ?? ''}`, APT_ETC: etc, RL_APT_MIRRORS: mirrors, PW_ATTEMPT_LIMIT: '4' },
    stdio: ['ignore', fd, fd],
    timeout: 25_000,
    killSignal: 'SIGKILL',
  });
  closeSync(fd);
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').trim() : '');
  const calls = read(log).split('\n').filter((c) => c !== '');
  const pids = read(kids).split('\n').filter((c) => c !== '').map(Number);
  children.push(...pids);
  return {
    code: r.status ?? -1,
    calls,
    out: read(out),
    survivors: stillRunning(pids),
    pids,
    hung: pids.length,
    apt: readdirSync(path.join(etc, 'sources.list.d')).sort(),
    lockWait: read(path.join(etc, 'apt.conf.d', '99ci-lock-wait')),
    mirrors: read(mirrors),
  };
}

describe('visual-engines: a stalled install is cut and tried once more (GH-2972)', () => {
  const step = INSTALLS.find((s) => s.id === 'visual-engines');
  const body = step?.body ?? '';
  const B = 'chromium firefox webkit';
  const DRY = `pnpm --filter @lions/tools exec playwright install-deps --dry-run ${B}`;
  const BROWSERS = `pnpm --filter @lions/tools exec playwright install ${B}`;
  const DEPS = `node tools/node_modules/playwright/cli.js install-deps ${B}`;
  const slow = { timeout: 60_000 };

  it('every package present: installs the browsers without apt or root, once, and leaves the apt sources alone', slow, () => {
    const r = runEngines(body, { dryRun: 0 });
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([DRY, BROWSERS]);
    expect(r.apt).toEqual(['microsoft-prod.list', 'ubuntu.sources']);
  });

  it('a package missing: the system packages go in as root UNDER the limit, waiting for the dpkg lock, then the browsers', slow, () => {
    const r = runEngines(body, { dryRun: 1 });
    expect(r.code).toBe(0);
    expect(r.apt).toEqual(['ubuntu.sources']);
    expect(r.lockWait).toBe('DPkg::Lock::Timeout "60";');
    // The limit is root's own: one outside `sudo` cannot signal apt, and the orphan would keep the dpkg lock (GH-1988).
    const rooted = r.calls.filter((c) => c.startsWith('sudo timeout -k 10 ') && c.endsWith(`tools/node_modules/playwright/cli.js install-deps ${B}`));
    expect(rooted).toHaveLength(1);
    expect(r.calls.filter((c) => c === DEPS || c === BROWSERS)).toEqual([DEPS, BROWSERS]);
    expect(r.mirrors).toContain(REGIONAL);
  });

  it('the script refusing (a Microsoft source that also names another host) fails the step before any install', slow, () => {
    const r = runEngines(body, { dryRun: 1, sources: { 'mixed.list': MS_LIST + UBUNTU_LIST } });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([DRY]);
    expect(r.apt).toEqual(['mixed.list', 'ubuntu.sources']);
  });

  it('system packages that stall once: cut, named, dpkg repaired, tried again, nothing left running', slow, () => {
    const r = runEngines(body, { dryRun: 1, apt: 'hang-once' });
    expect(r.hung).toBe(1);
    expect(r.out).toContain('attempt 1 stalled: cut after 4 s');
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c === DEPS)).toHaveLength(2);
    expect(r.calls.indexOf('dpkg --configure -a')).toBeGreaterThan(r.calls.indexOf(DEPS));
    expect(r.calls.indexOf('dpkg --configure -a')).toBeLessThan(r.calls.lastIndexOf(DEPS));
    expect(r.survivors).toEqual([]);
  });

  it('a slow mirror that keeps printing is cut on the clock, and the next attempt goes to ANOTHER mirror and installs', slow, () => {
    const r = runEngines(body, { dryRun: 1, apt: 'crawl-regional' });
    expect(r.out).toContain('Get:1 libslow');
    expect(r.out).toContain('attempt 1 stalled: cut after 4 s');
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c === DEPS)).toHaveLength(2);
    expect(r.mirrors).toBe('http://archive.ubuntu.com/ubuntu/\tpriority:1');
    expect(r.survivors).toEqual([]);
  });

  it('where apt reads no mirror list, the step says so, leaves the list alone and still resumes on a second attempt', slow, () => {
    const r = runEngines(body, { dryRun: 1, apt: 'hang-once', mirrorList: false });
    expect(r.out).toContain('apt reads no mirror list');
    expect(r.out).not.toContain('switching the Ubuntu mirror');
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c === DEPS)).toHaveLength(2);
    expect(r.mirrors).toContain(REGIONAL);
  });

  it('a slow install on every mirror: two cut attempts, then the step fails and says why', slow, () => {
    const r = runEngines(body, { dryRun: 1, apt: 'crawl' });
    expect(r.out).toContain('::error::the Playwright install stalled twice');
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c === DEPS)).toHaveLength(2);
    expect(r.survivors).toEqual([]);
  });

  it('a browser download that stalls twice: two attempts, then the step fails and says why, nothing left running', slow, () => {
    const r = runEngines(body, { dryRun: 0, browsers: 'hang' });
    expect(r.hung).toBe(2);
    expect(r.out).toContain('attempt 1 stalled');
    expect(r.out).toContain('attempt 2 stalled');
    expect(r.out).toContain('::error::the Playwright install stalled twice');
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c === BROWSERS)).toHaveLength(2);
    expect(r.survivors).toEqual([]);
  });

  it('the survivor check still sees a child that is really left running: one that ignores the cut (GH-3005)', slow, () => {
    // The step's `timeout` ends the stub; nothing ends a grandchild that ignores SIGTERM. The second child was started 4 s
    // before the step ended and sleeps for 12, so it is running through the whole wait and for seconds after it.
    const r = runEngines(body, { dryRun: 0, browsers: 'hang-deaf' });
    expect(r.hung).toBe(2);
    expect(r.code).toBe(1);
    expect(r.out).toContain('::error::the Playwright install stalled twice');
    expect(r.survivors).toContain(r.pids[1]);
  });

  it('an install that keeps FAILING is still tried three times, 30 s apart, then fails the step (11 Nov)', slow, () => {
    const r = runEngines(body, { dryRun: 1, apt: 'fail' });
    expect(r.code).toBe(1);
    expect(r.calls.filter((c) => c === DEPS)).toHaveLength(3);
    expect(r.calls.filter((c) => c === 'sleep 30')).toHaveLength(3);
    expect(r.out).not.toContain('stalled');
    // Each retry leaves the mirror that failed (archive, then kernel.org).
    expect(r.mirrors).toBe('http://mirrors.edge.kernel.org/ubuntu/\tpriority:1');
  });

  it('ships a 4 minute limit, and a step limit that outlasts two stalls and fits the job', slow, () => {
    expect(body).toContain('limit=${PW_ATTEMPT_LIMIT:-240}');
    expect(CI_YML).not.toMatch(/PW_ATTEMPT_LIMIT: /);
    const text = steps(job('visual-engines')).find((s) => s.includes('name: Install Playwright')) ?? '';
    const stepMin = Number(/\n {8}timeout-minutes: (\d+)/.exec(text)?.[1]);
    const jobMin = Number(/\n {4}timeout-minutes: (\d+)/.exec(job('visual-engines'))?.[1]);
    // Two stalls: the dry run's 60 s, two attempts of 240 s and their 10 s kill grace, one 30 s wait, one 60 s dpkg repair.
    const twoStalls = 60 + 2 * (240 + 10) + 30 + 60;
    expect(stepMin * 60).toBeGreaterThan(twoStalls);
    // About 3.5 minutes of the job belong to its setup and the engines' own reading (217 s measured, install included).
    expect(stepMin).toBeLessThanOrEqual(jobMin - 4);
  });
});
