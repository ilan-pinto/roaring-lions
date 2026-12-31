// GH-3311 (REPORT-ONLY, no gate, not in CI): how often vehicles slide while they turn, and turn their rear to an enemy they know about.
//
//   pnpm vehicle-facing:probe [-- --seeds=5] [--workers=4] [--out=<file.md>]
//
// It plays every mission's winning plan on the first `--seeds` seeds of `pnpm playtest`'s own set (`SWEEP_SEEDS`: 424242, then 1, 2, ...).
// A plan is a closure in `playtest.ts` and its ledger comes from the plans before it, so a seed is a whole campaign, played as
// `plan-sweep.ts` plays one: a child process of `playtest.ts` with `PT_PLAN_CHILD=1`, here with `vehicle-facing-tap.ts` loaded first.
// The tap reads the sim after each tick and changes nothing.
//
// It exits 0 whatever the figures say, and 1 only when a seed gave no reading.
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SWEEP_SEEDS } from './passive-sweep';
import { facingReport, type SeedSummary } from './vehicle-facing-read';

const flag = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function count(name: string, fallback: number, max: number): number {
  const raw = flag(name);
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} must be a whole number in 1-${max}, got ${raw}`);
  return n;
}

function play(seed: number, dir: string): Promise<void> {
  const here = (f: string): string => fileURLToPath(new URL(f, import.meta.url));
  return new Promise((done) => {
    const child = fork(here('./playtest.ts'), [], {
      execArgv: [...process.execArgv, '--import', here('./vehicle-facing-tap.ts')],
      env: { ...process.env, PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_POSTURE: 'standard', PT_FACING_OUT: dir },
      silent: true,
    });
    // The child's own lines are `pnpm playtest`'s report, not this one.
    child.stdout?.resume();
    let err = '';
    child.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    child.on('close', (code, signal) => {
      if (!existsSync(join(dir, `${seed}.json`))) console.error(`vehicle-facing: seed ${seed} gave no reading: ${/^.*Error: .*$/m.exec(err)?.[0] ?? `exit ${code ?? signal}`}`);
      done();
    });
  });
}

const seeds = SWEEP_SEEDS.slice(0, count('seeds', 5, SWEEP_SEEDS.length));
const workers = count('workers', 4, 16);
const dir = mkdtempSync(join(tmpdir(), 'vehicle-facing-'));
try {
  const queue = [...seeds];
  await Promise.all(
    Array.from({ length: Math.min(workers, seeds.length) }, async () => {
      for (let s = queue.shift(); s !== undefined; s = queue.shift()) await play(s, dir);
    }),
  );
  const read: SeedSummary[] = [];
  const failed: number[] = [];
  for (const s of seeds) {
    const file = join(dir, `${s}.json`);
    if (existsSync(file)) read.push(JSON.parse(readFileSync(file, 'utf8')) as SeedSummary);
    else failed.push(s);
  }
  const page = facingReport(read, failed);
  console.log(page);
  const out = flag('out');
  if (out !== undefined) writeFileSync(out, `${page}\n`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
