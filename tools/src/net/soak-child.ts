/**
 * The seat host as a child process (GH-1790): `soak.ts` starts one per `--hosts`, writes a JSON job on its stdin,
 * and reads JSON lines back on stdout. Nothing else is written to stdout; logs go to stderr.
 *
 * In:  `{ "jobs": SeatJob[], "deadlineMs": number }` (one line, then stdin closes). A ticket is in the job, so it is
 *      never an argument and never logged.
 * Out: `{"t":"progress","room":<id>,"seat":<n>,"tick":<n>,"rssMiB":<n>}` every `PROGRESS_MS`, and
 *      `{"t":"report","room":<id>,"seat":<n>,"report":SeatReport}` as each seat finishes.
 */
import { memoryUsage } from 'node:process';
import { runSeat, type SeatJob, type SeatRun } from './soak-host';
import type { SeatReport } from './soak-plan';
import { isMain } from '../../is-main.mjs';

export const PROGRESS_MS = 30_000;

interface HostJob { jobs: SeatJob[]; deadlineMs: number }

const emit = (o: unknown): void => { process.stdout.write(`${JSON.stringify(o)}\n`); };

async function readStdin(): Promise<string> {
  const parts: Buffer[] = [];
  for await (const c of process.stdin) parts.push(c as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

/** Plays every job's seat, returns when all are done or the deadline cut them. */
export async function runJobs(job: HostJob, log: (s: string) => void, out: (o: unknown) => void): Promise<SeatReport[]> {
  const runs: { job: SeatJob; run: SeatRun }[] = job.jobs.map((j) => ({ job: j, run: runSeat(j, log) }));
  const timer = setInterval(() => {
    for (const r of runs) out({ t: 'progress', room: r.job.code, seat: r.job.seat, tick: r.run.tick(), rssMiB: Math.round(memoryUsage().rss / 1048576) });
  }, PROGRESS_MS);
  const cut = setTimeout(() => { for (const r of runs) r.run.abort(`the seat did not finish in ${Math.round(job.deadlineMs / 1000)} s`); }, job.deadlineMs);
  try {
    return await Promise.all(runs.map(async (r) => {
      const report = await r.run.done;
      out({ t: 'report', room: r.job.code, seat: r.job.seat, report });
      return report;
    }));
  } finally {
    clearInterval(timer);
    clearTimeout(cut);
  }
}

async function main(): Promise<number> {
  const job = JSON.parse(await readStdin()) as HostJob;
  await runJobs(job, (s) => { process.stderr.write(`${s}\n`); }, emit);
  return 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  main().then((c) => { process.exit(c); }, (e: unknown) => { process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`); process.exit(2); });
}
