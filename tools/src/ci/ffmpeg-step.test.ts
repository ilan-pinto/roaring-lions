// GH-1988: the "Install ffmpeg (audio gate)" step of ci.yml's gates-audio job, RUN. On 1-2 Dec it failed PR 1961 and PR 1945 the same
// way: the runner's regional Ubuntu mirror served the 66 MB of ffmpeg at 105 kB/s, so the FIRST try ran for 10.5 min and the step hit its
// 11-minute limit before any retry could start (dev's run 46726949842 was a concurrency cancel, not this). apt retries a FAILED fetch and
// drops a STALLED one, but a slow one is neither. Here the `run:` block is read out of the workflow and executed with bash; only `sudo`,
// `timeout`, `apt-get`, `dpkg` and `sleep` are stubs, and the stub `timeout` reports a try that ran past its deadline as 124, as the real
// one does.
//
// GH-2097: the step's last word is `command -v ffmpeg && command -v ffprobe`, so the PATH it runs under must reach no ffmpeg but the
// one a stub install puts there. It used to end in `/usr/bin:/bin`, and the daily dev check's container keeps a real ffmpeg in
// /usr/bin: there the two FAILS LOUDLY tests read exit 0. The PATH now holds the stubs, the stub install's directory, and a directory
// of links to the few host tools the step and the stubs call by name (HOST_TOOLS), and no system directory at all.
//
// GH-2760: the step first runs the real tools/ci/apt-drop-microsoft.sh (copied under the scratch directory it runs in) against a
// scratch /etc/apt (APT_ETC) holding the runner's Microsoft source; the stub `apt-get update` records whether that source was still
// in apt's lists when it ran.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKFLOW = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const STEP_NAME = 'Install ffmpeg (audio gate)';

/** The dedented `run:` body of the step called `name`, and the step's own `timeout-minutes`. */
function stepOf(yml: string, name: string): { run: string; timeoutMinutes: number } {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) throw new Error(`no step named "${name}"`);
  const run = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const tm = lines.slice(at, run).find((l) => /^\s*timeout-minutes:/.test(l));
  const indent = lines[run].length - lines[run].trimStart().length;
  const body: string[] = [];
  for (let i = run + 1; i < lines.length; i++) {
    const ind = lines[i].length - lines[i].trimStart().length;
    if (lines[i].trim() !== '' && ind <= indent) break;
    body.push(lines[i].slice(indent + 2));
  }
  return { run: body.join('\n'), timeoutMinutes: tm === undefined ? NaN : Number(tm.split(':')[1]) };
}
const STEP = stepOf(WORKFLOW, STEP_NAME);

/** Every external the step and the stubs below call by name (`sudo`, `timeout`, `apt-get`, `dpkg` and `sleep` are stubs). */
const HOST_TOOLS = ['bash', 'chmod', 'grep', 'mkdir', 'mv', 'sed', 'seq', 'tee'] as const;

/** A directory of links to HOST_TOOLS, found on the test's own PATH; never a whole system directory, which may hold an ffmpeg. */
function hostToolsDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-step-tools-'));
  const searched = (process.env.PATH ?? '').split(path.delimiter).filter((d) => d !== '');
  for (const name of HOST_TOOLS) {
    const found = searched.map((d) => path.join(d, name)).find((f) => existsSync(f) && statSync(f).isFile());
    if (found === undefined) throw new Error(`the ffmpeg step spec needs \`${name}\` on PATH`);
    // A link keeps the tool's own name as argv[0], so a multi-call coreutils still knows what it is.
    symlinkSync(found, path.join(dir, name));
  }
  return dir;
}
const HOST = hostToolsDir();

interface Outcome {
  code: number;
  out: string;
  /** Every `apt-get install` try, in order. */
  tries: number;
  /** Every `sleep` the step asked for, in seconds. */
  sleeps: number[];
  /** Every deadline `timeout` was given, in seconds. */
  deadlines: number[];
  /** Every `timeout` call's full argument list, as the step wrote it. */
  timeoutCalls: string[];
  /** The mirror list after the step. */
  mirrors: string;
  /** What `command -v ffmpeg` and `command -v ffprobe` find under the step's PATH after it ran (empty: nothing). */
  probe: string;
  /** How many `apt-get update` calls ran while the Microsoft source was still in apt's lists (GH-2760). */
  updatesWithMicrosoft: number;
  /** What is left in the scratch sources.list.d after the step. */
  aptSources: string[];
}

/**
 * Runs the step with each `apt-get install` try's outcome taken from `plan`: `ok` installs (puts `ffmpeg` and `ffprobe` on PATH unless
 * `noBinaries`), `slow` runs past the deadline (the stub `timeout` reports 124), `fail` exits 100 as a broken fetch does.
 */
function run(plan: readonly ('ok' | 'slow' | 'fail')[], opts: { noBinaries?: boolean } = {}): Outcome {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-step-'));
  const bin = path.join(dir, 'bin');
  const tools = path.join(dir, 'installed');
  mkdirSync(bin);
  mkdirSync(tools);
  const log = path.join(dir, 'log');
  const mirrors = path.join(dir, 'apt-mirrors.txt');
  writeFileSync(mirrors, 'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\nhttp://archive.ubuntu.com/ubuntu/\tpriority:2\n');
  writeFileSync(path.join(dir, 'plan'), plan.join('\n') + '\n');
  mkdirSync(path.join(dir, 'tools', 'ci'), { recursive: true });
  copyFileSync(new URL('../../../tools/ci/apt-drop-microsoft.sh', import.meta.url), path.join(dir, 'tools', 'ci', 'apt-drop-microsoft.sh'));
  const aptParts = path.join(dir, 'etc-apt', 'sources.list.d');
  mkdirSync(aptParts, { recursive: true });
  writeFileSync(path.join(aptParts, 'microsoft-prod.list'), 'deb [arch=amd64] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n');
  writeFileSync(path.join(aptParts, 'ubuntu.list'), 'deb http://azure.archive.ubuntu.com/ubuntu resolute main\n');
  const stub = (name: string, body: string): void => {
    writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  stub('sudo', 'exec "$@"');
  stub('dpkg', `echo "dpkg $*" >> "${log}"`);
  stub('sleep', `echo "sleep $1" >> "${log}"`);
  // The real `timeout [-k K] N cmd` runs cmd and answers 124 when N ran out; the apt-get stub says which happened by exiting 124 itself.
  stub('timeout', `echo "timeout $*" >> "${log}"; if [ "$1" = -k ]; then shift 2; fi; shift; "$@"`);
  stub(
    'apt-get',
    [
      `if [ "$1" = update ] || [ "$2" = update ]; then [ -e "${path.join(aptParts, 'microsoft-prod.list')}" ] && echo "update-with-microsoft" >> "${log}"; exit 0; fi`,
      `n=$(grep -c '^install' "${log}" 2>/dev/null || true); n=$((n + 1)); echo "install $n" >> "${log}"`,
      `what=$(sed -n "\${n}p" "${path.join(dir, 'plan')}")`,
      `case "$what" in`,
      `  ok) ${opts.noBinaries ? 'exit 0' : `for t in ffmpeg ffprobe; do printf '#!/usr/bin/env bash\\necho "$t version 7.1"\\n' > "${tools}/$t"; chmod +x "${tools}/$t"; done; exit 0`} ;;`,
      `  slow) exit 124 ;;`,
      `  *) exit 100 ;;`,
      `esac`,
    ].join('\n')
  );
    // As GitHub runs a `run:` block: bash -eo pipefail.
  const env = { PATH: `${bin}:${tools}:${HOST}`, RL_APT_MIRRORS: mirrors, HOME: dir, APT_ETC: path.join(dir, 'etc-apt') };
  const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', STEP.run], { cwd: dir, encoding: 'utf8', env });
  const probe = spawnSync('bash', ['-c', 'command -v ffmpeg; command -v ffprobe; true'], { cwd: dir, encoding: 'utf8', env });
  const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [];
  return {
    code: r.status ?? -1,
    out: `${r.stdout}${r.stderr}`,
    tries: lines.filter((l) => l.startsWith('install ')).length,
    sleeps: lines.filter((l) => l.startsWith('sleep ')).map((l) => Number(l.split(' ')[1])),
    deadlines: lines.filter((l) => l.startsWith('timeout ')).map((l) => {
      const a = l.split(' ');
      return Number(a[1] === '-k' ? a[3] : a[1]);
    }),
    timeoutCalls: lines.filter((l) => l.startsWith('timeout ')).map((l) => l.slice('timeout '.length)),
    mirrors: readFileSync(mirrors, 'utf8'),
    probe: probe.stdout.trim(),
    updatesWithMicrosoft: lines.filter((l) => l === 'update-with-microsoft').length,
    aptSources: readdirSync(aptParts).sort(),
  };
}

describe('the ffmpeg install step survives a slow mirror (GH-1988)', { timeout: 30_000 }, () => {
  it('the step\'s PATH reaches no ffmpeg or ffprobe of the host\'s (GH-2097)', () => {
    // Falsify: put /usr/bin back on the spawned PATH on a host that keeps ffmpeg there (the daily check's container), or the host's
    // ffmpeg directory on any host that has one: this finds it, and both FAILS LOUDLY tests below read exit 0.
    const r = run(['fail', 'fail', 'fail']);
    expect(r.probe, 'command -v ffmpeg || command -v ffprobe, under the step\'s own PATH').toBe('');
  });

  it('moves the Microsoft apt source aside before the first apt-get update, and keeps the Ubuntu one (GH-2760)', () => {
    // Falsify: move the script's call below the retry loop, or drop it: the stub apt-get update then runs with the source in place.
    const r = run(['ok']);
    expect(r.code, r.out).toBe(0);
    expect(r.updatesWithMicrosoft).toBe(0);
    expect(r.aptSources).toEqual(['ubuntu.list']);
    expect(r.out).toContain('apt-drop-microsoft: moving');
  });

  it('a healthy first try installs once, sleeps not at all and leaves the mirror list alone', () => {
    const r = run(['ok']);
    expect(r.code, r.out).toBe(0);
    expect([r.tries, r.sleeps.length]).toEqual([1, 0]);
    expect(r.mirrors).toContain('us-west-2.ec2.archive.ubuntu.com');
  });

  it('the deadline is on apt-get ITSELF, with a kill-after: killing a wrapper left apt-get holding the dpkg lock (PR 1993\'s own CI)', () => {
    // PR 1993's first CI run: `timeout 200 sudo sh -c "apt-get ..."` killed sudo and the shell at 200 s, but apt-get (a grandchild)
    // kept downloading and held /var/lib/dpkg/lock-frontend, so both retries failed on the lock. The deadline must reach apt-get.
    const r = run(['slow', 'ok']);
    expect(r.timeoutCalls.length).toBeGreaterThan(0);
    // Falsify (the wrapper form): the command after timeout's options is sudo or sh, not apt-get.
    for (const c of r.timeoutCalls) expect(c, c).toMatch(/^-k \d+ \d+ apt-get (update|install)\b/);
    // And apt waits for a lock a dying holder still has, rather than failing at once.
    expect(STEP.run).toMatch(/DPkg::Lock::Timeout=\d+/);
  });

  it('every try is bounded: a crawl is cut off at its deadline, so the retries fit inside the step', () => {
    const r = run(['slow', 'slow', 'slow']);
    expect(r.timeoutCalls.filter((c) => / apt-get install\b/.test(c)).length, 'every install try runs under `timeout`').toBe(3);
    // Falsify (the try unbounded, as on 1-2 Dec): no deadline, and the first crawl eats the step.
    // Each deadline plus its kill-after grace, and the waits between tries.
    const grace = r.timeoutCalls.reduce((a, c) => {
      const w = c.split(' ');
      return a + (w[0] === '-k' ? Number(w[1]) : 0);
    }, 0);
    const worst = r.deadlines.reduce((a, b) => a + b, 0) + grace + r.sleeps.reduce((a, b) => a + b, 0);
    expect(worst, 'three deadlines and the waits between them').toBeLessThan(STEP.timeoutMinutes * 60);
    // A healthy install is ~30 s (an update ~1 s): each deadline gives it several times that.
    for (const c of r.timeoutCalls) expect(Number(c.split(' ')[2]), c).toBeGreaterThanOrEqual(/ apt-get install\b/.test(c) ? 120 : 20);
  });

  it('a first try that crawls is cut off and the retry goes to ANOTHER mirror, after a backoff, and installs', () => {
    const r = run(['slow', 'ok']);
    expect(r.code, r.out).toBe(0);
    expect(r.tries).toBe(2);
    // Falsify (the retry on the same mirror, as before): the slow regional mirror is still first.
    expect(r.mirrors).not.toContain('us-west-2.ec2.archive.ubuntu.com');
    expect(r.mirrors.split('\n')[0]).toMatch(/^https?:\/\//);
    expect(r.sleeps).toEqual([15]);
  });

  it('backs off longer each time, and a third mirror differs from the second', () => {
    const seen: string[] = [];
    const a = run(['fail', 'ok']);
    seen.push(a.mirrors.split('\n')[0]);
    const b = run(['fail', 'fail', 'ok']);
    expect(b.code, b.out).toBe(0);
    expect(b.tries).toBe(3);
    expect(b.sleeps).toEqual([15, 30]);
    seen.push(b.mirrors.split('\n')[0]);
    expect(seen[1]).not.toBe(seen[0]);
  });

  it('still FAILS LOUDLY when every try fails: three tries, an ::error:: line, exit 1', () => {
    const r = run(['fail', 'fail', 'fail']);
    expect(r.code).toBe(1);
    expect(r.tries).toBe(3);
    expect(r.out).toMatch(/::error::.*ffmpeg/);
  });

  it('FAILS LOUDLY when apt says it installed but ffmpeg or ffprobe does not run (never a named skip later)', () => {
    // Falsify (trusting apt's exit code, as before): the step passes and validate:audio skips every ffmpeg check.
    const r = run(['ok'], { noBinaries: true });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/::error::.*ffprobe|::error::.*ffmpeg/);
  });
});
