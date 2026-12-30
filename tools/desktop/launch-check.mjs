#!/usr/bin/env node
// GH-3193: start the packaged desktop game on the machine it was packaged FOR, and say whether it worked. The Windows
// package is cross-built on Linux (build-local.mjs, --win32-x64), where nothing can launch it; `desktop.yml`'s
// `windows-launch` job, started by hand only, runs this on a Windows runner over the two archives the package job made:
//
//   node tools/desktop/launch-check.mjs --app=<shipped archive> --smoke=<smoke archive> --out=<dir>
//
//   1. unpacks both archives into a fresh directory under --out;
//   2. starts the SHIPPED bundle and waits for RL_DESKTOP_READY (smoke:false, though its environment asks for the smoke
//      run), then stops it; the line must show the game's own page with the menu drawn, not an error page (GH-3224);
//   3. on Windows, reads that each .exe carries the hash of the app.asar beside it (Electron checks it as it starts);
//   4. runs the SMOKE bundle on First Light with every request that leaves the bundle cancelled and recorded, and has it
//      write a marker into its save folder and close its window, as a player does;
//   5. starts it AGAIN and reads the marker back; both runs also keep the engine's net log from the process's first moment;
//   6. (GH-3224) starts copies of the shipped bundle that must be REFUSED: one without its web files, and on Windows one
//      with changed code and one with a changed header (launch-verdict.mjs's tamperAsar). Each must be refused for the
//      reason it was spoiled, which the log names; anything else is red;
//   7. looks for a process left behind, writes <out>/launch.json, and exits 0 only if nothing failed.
//
// It needs Node and nothing else installed. It also runs on a Linux package (under xvfb-run when there is no display),
// which is how it is developed; Linux Electron validates no asar integrity, so no changed copy is started there. It
// stops only what it started: each launch's own process tree.

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkWindowsAsarIntegrity } from './asar-integrity.mjs';
import { TAMPER_MODES, changedHash, judge, refusalLine, refusalOf, tamperAsar } from './launch-verdict.mjs';
import { outsideRequests } from './policy.mjs';

const WINDOWS = process.platform === 'win32';
const EXECUTABLE = WINDOWS ? 'roaring-lions.exe' : 'roaring-lions';
const MISSION = '/mission/beit_sahwan_breach';
const READY_TIMEOUT_MS = 90_000;
// A copy that must be refused: it ends by itself in seconds, or prints its line.
const REFUSED_TIMEOUT_MS = 40_000;
const SMOKE_TIMEOUT_MS = 180_000;

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
for (const k of Object.keys(args)) {
  if (!['app', 'smoke', 'out'].includes(k)) {
    console.error(`[launch] unknown flag --${k}`);
    process.exit(2);
  }
}
if (!args.app || !args.smoke || !args.out) {
  console.error('usage: node tools/desktop/launch-check.mjs --app=<archive> --smoke=<archive> --out=<dir>');
  process.exit(2);
}

const out = path.resolve(args.out);
mkdirSync(out, { recursive: true });
const work = mkdtempSync(path.join(out, 'work-'));

/** Unpack an archive into its own directory and return the one bundle directory inside it. */
function unpack(archive, name) {
  const dir = path.join(work, name);
  mkdirSync(dir);
  // Windows' own tar reads zip; a `tar` earlier on PATH (Git's) does not.
  const tar = WINDOWS ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const r = spawnSync(tar, ['-xf', path.resolve(archive), '-C', dir], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`could not unpack ${archive}`);
  const entries = readdirSync(dir);
  if (entries.length !== 1) throw new Error(`${archive}: want one directory inside, found ${entries.join(', ')}`);
  const bundle = path.join(dir, entries[0]);
  if (!existsSync(path.join(bundle, EXECUTABLE))) throw new Error(`${archive}: no ${EXECUTABLE} inside`);
  return bundle;
}

/** Stop one launch: the process we spawned and everything it started, and nothing else. */
function stopTree(child) {
  if (child.pid === undefined) return;
  if (WINDOWS) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // The group has already gone.
    }
  }
}

/** Start a bundle and resolve with its output when `doneWhen(stdout)`, when it exits, or at the deadline. */
function launch(bundle, env, { userData, netLog, doneWhen, timeoutMs }) {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  let cmd = path.join(bundle, EXECUTABLE);
  let argv = [...(isRoot ? ['--no-sandbox'] : []), ...(userData ? [`--user-data-dir=${userData}`] : []), ...(netLog ? [`--log-net-log=${netLog}`] : [])];
  if (!WINDOWS && !process.env.DISPLAY) {
    argv = ['-a', '--server-args=-screen 0 1600x900x24', cmd, ...argv];
    cmd = 'xvfb-run';
  }
  console.log(`[launch] ${cmd} ${argv.join(' ')}`);
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd: work, env, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (why) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopTree(child);
      child.stdout.destroy();
      child.stderr.destroy();
      console.log(`[launch] ended: ${why}`);
      resolve({ stdout, stderr, why });
    };
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d;
      if (doneWhen(stdout)) finish('done');
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', (err) => finish(`could not start: ${err.message}`));
    child.on('exit', (code) => setTimeout(() => finish(`exit ${code}`), 500));
  });
}

const lineOf = (stdout, tag) => {
  const line = stdout.split('\n').find((l) => l.startsWith(`${tag} `));
  return line === undefined ? null : JSON.parse(line.slice(tag.length + 1));
};

/** A whole line of `tag` has arrived (a long line can come in pieces). */
const hasLine = (stdout, tag) => stdout.split('\n').slice(0, -1).some((l) => l.startsWith(`${tag} `));

/** Windows: the game's processes of that name. Elsewhere: those whose command line is under `work`. */
function running() {
  if (WINDOWS) {
    const r = spawnSync('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${EXECUTABLE}`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('tasklist failed: cannot say whether a process was left behind');
    return r.stdout
      .split('\n')
      .filter((l) => l.startsWith(`"${EXECUTABLE}"`))
      .map((l) => l.split('","')[1]);
  }
  const r = spawnSync('pgrep', ['-f', work], { encoding: 'utf8' });
  if (r.status !== 0 && r.status !== 1) throw new Error('pgrep failed: cannot say whether a process was left behind');
  return r.stdout.split('\n').filter((l) => l !== '' && l !== String(process.pid));
}

// What was already running before this run: not ours, never counted and never stopped.
const before = new Set(running());
const ours = () => running().filter((pid) => !before.has(pid));

async function leftovers() {
  let left = ours();
  for (let i = 0; i < 20 && left.length > 0; i++) {
    await new Promise((r) => setTimeout(r, 500));
    left = ours();
  }
  return left;
}

const filesUnder = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).length : 0);

function integrityOf(label, bundle) {
  if (!WINDOWS) return { label, error: null, hash: 'not validated on this platform' };
  try {
    const hash = checkWindowsAsarIntegrity(readFileSync(path.join(bundle, EXECUTABLE)), readFileSync(path.join(bundle, 'resources', 'app.asar')));
    return { label, error: null, hash };
  } catch (err) {
    return { label, error: String(err?.message ?? err), hash: null };
  }
}

/**
 * Start the shipped bundle as it is on disk now. Its environment asks for the smoke run, which it must ignore. Electron's
 * own log is on, so a refusal to start says why in the output.
 */
async function startShipped(bundle, timeoutMs) {
  const r = await launch(
    bundle,
    { ...process.env, RL_DESKTOP_SMOKE: '1', RL_DESKTOP_SMOKE_OUT: path.join(work, 'shipped-out'), RL_DESKTOP_NO_CRASH_REPORTS: '1', ELECTRON_ENABLE_LOGGING: '1' },
    { userData: path.join(work, 'shipped-profile'), doneWhen: (s) => hasLine(s, 'RL_DESKTOP_READY') || hasLine(s, 'RL_SMOKE'), timeoutMs },
  );
  const ready = lineOf(r.stdout, 'RL_DESKTOP_READY');
  if (ready === null) console.log(`[launch] output:\n${r.stdout}\n${r.stderr.slice(-4000)}`);
  else console.log(`[launch] ready: ${JSON.stringify(ready)}`);
  return { ready, printedSmoke: lineOf(r.stdout, 'RL_SMOKE') !== null, output: `${r.stdout}\n${r.stderr}`, ended: r.why };
}

/** The addresses outside the bundle in the net log the engine kept from the process's first moment. */
function readStartLog(file) {
  try {
    return { outside: outsideRequests(readFileSync(file, 'utf8'), { start: true }), error: null };
  } catch (err) {
    return { outside: null, error: String(err?.message ?? err) };
  }
}

const token = `rl-${Date.now().toString(36)}`;
const reading = {
  platform: `${process.platform} ${os.release()}`,
  ready: null,
  shippedPrintedSmoke: false,
  ended: {},
  integrity: [],
  write: null,
  read: null,
  startLog: {},
  saveFiles: 0,
  spoiled: {},
  leftovers: [],
  token,
};

/** Start a spoiled copy of the shipped bundle, and say why it was refused, or that it was not. */
async function startSpoiled(kind, bundle, hash) {
  console.log(`[launch] a copy with spoiled ${kind}: it must be refused`);
  const { ready, ended, output } = await startShipped(bundle, REFUSED_TIMEOUT_MS);
  reading.spoiled[kind] = { ready, ended, refusal: hash === null ? null : refusalLine(output, hash), hash };
  const { refused, why } = refusalOf(kind, reading.spoiled[kind]);
  console.log(`[launch] spoiled ${kind}: ${refused ? 'REFUSED' : 'NOT REFUSED'}, ${why}`);
}

let failures;
try {
  const shipped = unpack(args.app, 'app');
  const smoke = unpack(args.smoke, 'smoke');

  // (1) The shipped bundle.
  const first = await startShipped(shipped, READY_TIMEOUT_MS);
  reading.ready = first.ready;
  reading.shippedPrintedSmoke = first.printedSmoke;
  reading.ended.shipped = first.ended;
  reading.integrity = [integrityOf('shipped', shipped), integrityOf('smoke', smoke)];

  // (2) First Light, offline, writing the marker; then a restart that reads it back. The smoke bundle makes its own
  // profile at <SMOKE_OUT>/profile, so the two runs share one save folder.
  const smokeOut = path.join(work, 'smoke-out');
  mkdirSync(smokeOut);
  for (const [phase, screen] of [
    ['write', MISSION],
    ['read', '/'],
  ]) {
    const netLog = path.join(work, `net-log-${phase}.json`);
    const r = await launch(
      smoke,
      { ...process.env, RL_DESKTOP_SMOKE: '1', RL_DESKTOP_SMOKE_OUT: smokeOut, RL_DESKTOP_SMOKE_PATH: screen, RL_DESKTOP_SMOKE_SAVE: `${phase}:${token}` },
      // Never stopped on its line: a smoke run has to end by itself.
      { userData: null, netLog, doneWhen: () => false, timeoutMs: SMOKE_TIMEOUT_MS },
    );
    reading.ended[phase] = r.why;
    reading.startLog[phase] = readStartLog(netLog);
    reading[phase] = lineOf(r.stdout, 'RL_SMOKE');
    if (reading[phase] === null) console.log(`[launch] output:\n${r.stdout}\n${r.stderr.slice(-4000)}`);
    else console.log(`[launch] smoke (${phase}): ${JSON.stringify(reading[phase], null, 2)}`);
    const shot = path.join(smokeOut, 'smoke.png');
    if (existsSync(shot)) copyFileSync(shot, path.join(out, `smoke-${phase}.png`));
    if (phase === 'write') reading.saveFiles = filesUnder(path.join(smokeOut, 'profile', 'Local Storage'));
  }

  // (3) Copies that must be refused, made from the unpacked shipped bundle. `_headers` stays: without it the program
  // refuses to start at all (requireCsp), which would show nothing about the page.
  // The program before it has to be gone, or Windows still holds its files.
  await leftovers();
  const web = path.join(shipped, 'resources', 'web');
  for (const f of readdirSync(web)) if (f !== '_headers') rmSync(path.join(web, f), { recursive: true });
  await startSpoiled('web', shipped, null);
  if (WINDOWS) {
    const asar = path.join(shipped, 'resources', 'app.asar');
    const packed = readFileSync(asar);
    for (const mode of TAMPER_MODES) {
      await leftovers();
      const changed = tamperAsar(packed, mode);
      writeFileSync(asar, changed);
      await startSpoiled(mode, shipped, changedHash(changed, mode));
    }
  }
  reading.leftovers = await leftovers();
  failures = judge(reading);
  // Red already; do not leave them on the machine as well. These are this run's own processes.
  for (const pid of reading.leftovers) {
    if (WINDOWS) spawnSync('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' });
    else {
      try {
        process.kill(Number(pid), 'SIGKILL');
      } catch {
        // Gone meanwhile.
      }
    }
  }
} catch (err) {
  failures = [`the check could not run: ${err?.stack ?? err}`];
}

writeFileSync(path.join(out, 'launch.json'), `${JSON.stringify({ pass: failures.length === 0, failures, ...reading }, null, 2)}\n`);
if (failures.length === 0) {
  const driver = reading.write?.renderer;
  console.log(`[launch] PASS on ${reading.platform}: started, save kept across a restart, WebGL2 on ${driver}`);
  for (const kind of Object.keys(reading.spoiled)) console.log(`[launch] spoiled ${kind} refused: ${refusalOf(kind, reading.spoiled[kind]).why}`);
  console.log(`[launch] integrity: ${reading.integrity.map((i) => `${i.label} ${i.hash}`).join('; ')}`);
} else {
  for (const f of failures) console.error(`[launch] FAIL: ${f}`);
}
process.exit(failures.length === 0 ? 0 : 1);
