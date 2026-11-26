/**
 * `pnpm net:soak` (GH-1790, part of GH-913 and GH-1397): several rooms at once in ONE local relay.
 *
 *   pnpm net:soak -- [--rooms=<n>] [--only=<text in a room's id>] [--maps=milh_flats_l,wadi_tarfan_l,rujm_sawda] [--plays=idle,heavy,battle,mass-heavy,mass-battle]
 *                    [--no-probes] [--tick-ms=50] [--hosts=3] [--cap-ticks=<n>] [--snapshot-every=<ticks>] [--out=<file.json>]
 *
 * The default is the acceptance run: fifteen rooms on `milh_flats_l` and `wadi_tarfan_l` (96x96) and `rujm_sawda`
 * (80x80: the third 96 is not shipped), nine of which run the whole 35-minute cap in real time (the relay's own 50 ms
 * tick), plus the drop injection: a cut of 5, 30 and 59 s, a reload (snapshot rejoin) of 5, 30 and 59 s, and a cut of
 * 61 s that must forfeit its room. It takes a little over 35 minutes. NEVER RUNS IN CI, and no test starts it: the
 * tests (`soak.test.ts`) run a smoke of the same code with `--cap-ticks`.
 *
 * The relay is `local-relay.ts`: the real Worker routes and the real `MatchRoom` over the fake Durable Object, in this
 * process, on 127.0.0.1. It is NOT workerd: a room's input gate here is stricter than a Durable Object's, hibernation
 * and the isolate's memory limit are not modelled, and nothing is billed or measured by Cloudflare. What it does cover
 * is the room's own logic under many rooms at once: the log, the rows, the alarms, the snapshot intake, the forfeit
 * clock and the reconnect path, against the same code the Worker runs. The seats are the browser's own world code
 * (`buildMatchWorld`, `matchTick`, the snapshot producer) in child processes (`soak-child.ts`), one world per seat.
 *
 * Local only: loopback, no D1, no `wrangler`, no production traffic, no secret (the relay mints its ticket secret in
 * memory at start and tickets travel to the children on stdin only).
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { matchCapMinutesOf } from '@lions/net';
import { buildId } from './build-id';
import { countRows, logStats } from './budget-measure';
import { TICK_MS } from '../../../packages/worker/src/match/match-room';
import { startLocalRelay, type LocalRelay } from './local-relay';
import { runJobs } from './soak-child';
import type { SeatJob } from './soak-host';
import { isMass, judgeSoak, parseArgs, planOf, type Args, type RelayReading, type RoomPlan, type RoomReading, type SeatReport, type SoakVerdict } from './soak-plan';

interface OpenRoom {
  plan: RoomPlan;
  code: string;
  tickets: [string, string];
  state: NonNullable<ReturnType<LocalRelay['stateOf']>>;
  counter: ReturnType<typeof countRows>;
  maxSnapshot: number;
  snapshotsSeen: number;
  openedAt: number;
  closedAt: number | null;
  /** What the relay held the moment both seats had reported. The room wipes its storage `PURGE_AFTER_MS` after it ends,
   *  so a room that ended early and is read at the end of a long run would read as empty (and its rows would include the wipe). */
  final: { rows: RelayReading['rows']; log: ReturnType<typeof logStats> } | null;
  seats: (SeatReport | null)[];
  lastTick: [number, number];
}

async function post(relay: LocalRelay, path: string, body: unknown): Promise<Response> {
  return fetch(`${relay.url}${path}`, { method: 'POST', headers: { origin: relay.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** One room, created and joined, with its row counter and snapshot sampler in place. */
async function openRoom(relay: LocalRelay, plan: RoomPlan, n: number, build: string): Promise<OpenRoom> {
  const created = await post(relay, '/api/match', { player: randomUUID(), callsign: `soak-${n}a`, build, map: plan.map, mode: 'versus', matchup: 'mirror' });
  if (created.status !== 201) throw new Error(`${plan.id}: the room refused to open: HTTP ${created.status} ${await created.text()}`);
  const { code, ticket } = (await created.json()) as { code: string; ticket: string };
  const joined = await post(relay, `/api/match/${code}/join`, { player: randomUUID(), callsign: `soak-${n}b` });
  if (joined.status !== 200) throw new Error(`${plan.id}: the room refused the second seat: HTTP ${joined.status}`);
  const j = (await joined.json()) as { ticket: string };
  const state = relay.stateOf(code);
  if (state === undefined) throw new Error(`${plan.id}: the relay holds no state for the room`);
  return { plan, code, tickets: [ticket, j.ticket], state, counter: countRows(state), maxSnapshot: 0, snapshotsSeen: 0, openedAt: Date.now(), closedAt: null, final: null, seats: [null, null], lastTick: [0, 0] };
}

/** Rooms by weight to hosts, heaviest first onto the lightest host, so the 150-a-side rooms do not pile on one core. */
export function assignHosts(plans: readonly RoomPlan[], hosts: number): number[] {
  const load = new Array<number>(hosts).fill(0);
  const out = new Array<number>(plans.length).fill(0);
  const order = plans.map((p, i) => ({ i, w: isMass(p.play) ? 4 : p.play === 'battle' ? 2 : 1 })).sort((a, b) => b.w - a.w || a.i - b.i);
  for (const { i, w } of order) {
    let h = 0;
    for (let k = 1; k < hosts; k++) if (load[k] < load[h]) h = k;
    out[i] = h;
    load[h] += w;
  }
  return out;
}

export interface SoakResult { verdict: SoakVerdict; readings: RoomReading[]; wallSeconds: number; peak: { relayRssMiB: number; eventLoopP99Ms: number; eventLoopMaxMs: number; childRssMiB: number }; args: Args; load: number[] }

/** Runs the soak; `log` takes progress lines. */
export async function runSoak(a: Args, log: (line: string) => void): Promise<SoakResult> {
  const plan = planOf(a);
  if (plan.length === 0) throw new Error('the plan is empty: --maps and --plays leave no room');
  const relay = await startLocalRelay({ tickMs: a.tickMs, ...(a.snapshotEvery === null ? {} : { snapshotEveryTicks: a.snapshotEvery }), log: (l) => { if (/failed/.test(l)) log(l); } });
  const build = buildId();
  const started = Date.now();
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let relayRss = 0;
  let childRss = 0;
  const rooms: OpenRoom[] = [];
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    for (let i = 0; i < plan.length; i++) rooms.push(await openRoom(relay, plan[i], i, build));
    log(`net:soak: ${rooms.length} rooms open in one local relay (${a.tickMs} ms tick): ${rooms.map((r) => r.plan.id).join(', ')}`);
    timers.push(setInterval(() => {
      for (const r of rooms) {
        const row = (r.state.storage as unknown as { snapshotRow: { bytes: ArrayBuffer } | null }).snapshotRow;
        if (row !== null && row.bytes.byteLength !== r.maxSnapshot) {
          r.snapshotsSeen++;
          r.maxSnapshot = Math.max(r.maxSnapshot, row.bytes.byteLength);
        }
      }
      relayRss = Math.max(relayRss, process.memoryUsage().rss / 1048576);
    }, 500));
    const t0 = Date.now();
    const status = setInterval(() => {
      const mins = ((Date.now() - t0) / 60000).toFixed(1);
      const open = rooms.filter((r) => r.closedAt === null).length;
      log(`net:soak: ${mins} min, ${open} of ${rooms.length} rooms playing, relay rss ${Math.round(relayRss)} MiB, event-loop p99 ${(delay.percentile(99) / 1e6).toFixed(1)} ms, load ${loadavg()[0].toFixed(1)}; ticks ${rooms.map((r) => Math.max(...r.lastTick)).join(' ')}`);
    }, 60_000);
    timers.push(status);

    const caps = plan.map((p) => matchCapMinutesOf({ map: p.map }));
    const deadlineMs = Math.ceil(Math.max(...caps) * 60_000 * 1.6) + 600_000;
    const owner = assignHosts(plan, a.hosts);
    const jobsOf = (h: number): SeatJob[] => rooms.flatMap((r, i) => (owner[i] !== h ? [] : ([0, 1] as const).map((seat): SeatJob => ({
      plan: { id: r.plan.id, map: r.plan.map, play: r.plan.play, probe: r.plan.probe, ...(r.plan.massSeats === undefined ? {} : { massSeats: r.plan.massSeats }) }, code: r.code, seat, ticket: r.tickets[seat], build,
      server: relay.url, origin: relay.origin, capTicks: a.capTicks,
    }))));
    const byCode = new Map(rooms.map((r) => [r.code, r]));
    const onLine = (o: { t: string; room?: string; seat?: 0 | 1; tick?: number; rssMiB?: number; report?: SeatReport }): void => {
      const r = o.room === undefined ? undefined : byCode.get(o.room);
      if (r === undefined || o.seat === undefined) return;
      if (o.t === 'progress') { r.lastTick[o.seat] = o.tick ?? 0; childRss = Math.max(childRss, o.rssMiB ?? 0); }
      if (o.t === 'report' && o.report !== undefined) {
        r.seats[o.seat] = o.report;
        childRss = Math.max(childRss, o.report.rssMiB);
        if (r.seats.every((s) => s !== null)) {
          r.closedAt = Date.now();
          r.final = { rows: r.counter.read(), log: logStats(r.state.storage.batches) };
        }
      }
    };
    const used = [...new Set(owner)].sort((x, y) => x - y);
    if (a.inProcess) {
      await Promise.all(used.map((h) => runJobs({ jobs: jobsOf(h), deadlineMs }, (s) => { if (/desync|failed|probe|cut|reload/.test(s)) log(s); }, (o) => { onLine(o as never); })));
    } else {
      const childPath = join(dirname(fileURLToPath(import.meta.url)), 'soak-child.ts');
      await Promise.all(used.map((h) => new Promise<void>((res, rej) => {
        const child = spawn(process.execPath, ['--import', 'tsx', childPath], { cwd: resolve(dirname(childPath), '../..'), stdio: ['pipe', 'pipe', 'pipe'] });
        let buf = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (d: string) => {
          buf += d;
          for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
            const l = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            try { onLine(JSON.parse(l) as never); } catch { log(`host ${h}: unreadable line`); }
          }
        });
        let err = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (d: string) => {
          err += d;
          for (let nl = err.indexOf('\n'); nl >= 0; nl = err.indexOf('\n')) {
            const l = err.slice(0, nl);
            err = err.slice(nl + 1);
            if (/desync|failed|probe|cut for|reload|room ended|refused|Error/.test(l)) log(`host ${h}: ${l}`);
          }
        });
        child.once('error', rej);
        child.once('exit', (code) => { if (code === 0) res(); else rej(new Error(`seat host ${h} exited with ${String(code)}`)); });
        child.stdin.end(JSON.stringify({ jobs: jobsOf(h), deadlineMs }));
      })));
    }
    const readings: RoomReading[] = rooms.map((r) => {
      const logChars = r.final?.log ?? logStats(r.state.storage.batches);
      const relayReading: RelayReading = {
        rows: r.final?.rows ?? r.counter.read(), cmdChars: logChars.cmdChars, commands: logChars.commands, storedChars: logChars.storedChars,
        maxSnapshotGzip: r.maxSnapshot, snapshotUploads: r.snapshotsSeen, wallSeconds: ((r.closedAt ?? Date.now()) - r.openedAt) / 1000,
      };
      const seats = r.seats.map((s, seat): SeatReport => s ?? {
        seat: seat as 0 | 1, width: 0, height: 0, tick: 0, hash: null, result: null, ending: null, status: 'none', desyncs: 0,
        reconnects: { count: 0, lastOutageMs: null, lastReplayMs: null }, rejoin: null, drop: null, orders: 0, maxEntities: 0, capacity: 0, maxFlowFields: 0,
        cells: 0, maxRaw: 0, maxGzip: 0, uploads: null, rssMiB: 0, errors: ['the seat never reported'],
      });
      return { plan: r.plan, seats, relay: relayReading };
    });
    const claim = a.rooms === null && a.only === null && a.maps.length === 3 && a.plays.length === 5 && a.probes && a.capTicks === null;
    const verdict = judgeSoak(readings, { capTicks: a.capTicks, claim, realTime: a.tickMs === TICK_MS });
    return {
      verdict, readings, wallSeconds: (Date.now() - started) / 1000, args: a, load: loadavg(),
      peak: { relayRssMiB: Math.round(relayRss), eventLoopP99Ms: delay.percentile(99) / 1e6, eventLoopMaxMs: delay.max / 1e6, childRssMiB: childRss },
    };
  } finally {
    for (const t of timers) clearInterval(t);
    delay.disable();
    await relay.close({ now: true });
  }
}

/** The report, as text. */
export function report(r: SoakResult): string[] {
  const out: string[] = [];
  const v = r.verdict;
  out.push(`net:soak: ${r.readings.length} rooms, ${v.fullCapRooms} to the full cap on ${v.fullCapMaps.length} maps (${v.fullCapMaps.join(', ')}); ${(r.wallSeconds / 60).toFixed(1)} min wall; load ${r.load.map((n) => n.toFixed(1)).join(' ')}; ${cpus().length} cores`);
  out.push(`  relay rss peak ${r.peak.relayRssMiB} MiB, seat host rss peak ${r.peak.childRssMiB} MiB, relay event-loop delay p99 ${r.peak.eventLoopP99Ms.toFixed(1)} ms, max ${r.peak.eventLoopMaxMs.toFixed(1)} ms`);
  for (const [i, rv] of v.rooms.entries()) {
    const rd = r.readings[i];
    const size = rd?.seats[0] === undefined ? '' : `${rd.seats[0].width}x${rd.seats[0].height}, `;
    out.push(`${rv.ok ? 'PASS' : 'FAIL'} ${rv.id} (${size}${rv.ticks} ticks, ${(rv.ticks / 1200).toFixed(1)} min${rv.fullCap ? ', full cap' : ''})`);
    for (const l of rv.lines) out.push(`    ${l}`);
    for (const f of rv.failures) out.push(`    FAIL: ${f}`);
  }
  for (const f of v.failures.filter((x) => !x.includes(': '))) out.push(`FAIL: ${f}`);
  out.push(v.ok ? 'net:soak: PASS' : 'net:soak: FAIL');
  return out;
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2), cpus().length);
  if ('error' in parsed) { process.stderr.write(`${parsed.error}\n`); return 2; }
  const log = (line: string): void => { process.stderr.write(`${line}\n`); };
  const r = await runSoak(parsed, log);
  const outPath = parsed.out ?? join(tmpdir(), 'net-soak.json');
  mkdirSync(dirname(resolve(outPath)), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify({ args: parsed, wallSeconds: r.wallSeconds, load: r.load, peak: r.peak, verdict: r.verdict, readings: r.readings }, null, 2)}\n`);
  for (const l of report(r)) process.stdout.write(`${l}\n`);
  process.stdout.write(`  written to ${outPath}\n`);
  return r.verdict.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((c) => { process.exit(c); }, (e: unknown) => { process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`); process.exit(2); });
}
