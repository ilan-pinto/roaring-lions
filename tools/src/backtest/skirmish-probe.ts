// The skirmish probe (GH-3351, slice S3 of the GH-3345 design): what do the Store specials do to a skirmish against the computer?
//
//   pnpm skirmish:probe [-- --tables=mirror,mirror-points,...] [--seeds=12] [--seed-base=335100] [--jobs=2] [--out=<json>]
//   pnpm skirmish:probe -- --from=<json>      print the tables again from a saved run's games; nothing is played
//
// REPORT ONLY. It tunes nothing, changes no data and gates nothing: it prints the tables of the design's section 5 that the
// game itself can play, from seeds it names, and the S3 reading beside them (with the swap on both sides, each level stays
// within 8 points of the standard force). Every match is the shipped offline skirmish through the real swap field and the real
// camp menu (`skirmish-probe-match.ts`); the player is a stand-in, the shipped commander on the human seat.
//
// Six tables: KDF against KDF to annihilation on the seven maps (standard, swap both sides), the same in points, flag and
// camp, KDF against Sarim to the camp (swap, player only: the computer is Sarim), and KDF against Sarim to annihilation
// (standard menu, all twelve on the menu). NOT PLAYED, because the game has no input for them and this probe adds none: the
// design's "add for free" rows, its one-unit rows, its "save for one unit" rows and the medical table. Those came from a
// trial patch that was never committed.
//
// IT REFUSES AN INCOMPLETE SET (exit 2, before a game is played): `--maps` that leave out an open ground of a table's kind,
// `--levels` that are not the three, an unknown table. And it prints no table whose games are not all there (exit 1): a game
// missing, played twice, or not the arm it claims.
//
// Cells run in child processes, at most `--jobs` at a time (default 2), each printing one JSON line a match.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Matchup, WinMode } from '@lions/net';
import { PROBE_LEVELS, SEEDS_A_CELL, SEED_BASE, TABLES, cellsOf, planRefusal, playSkirmish, report, type ProbeCell, type SkirmishRun, type TableSpec } from './skirmish-probe-match';

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

function worker(t: TableSpec, cell: ProbeCell, seeds: number, base: number): void {
  for (const level of PROBE_LEVELS) for (const standIn of t.standIns) for (const arm of t.arms) for (let n = 0; n < seeds; n++) {
    process.stdout.write(`${JSON.stringify(playSkirmish(t.id, cell, level, arm, base + n, standIn))}\n`);
  }
}

function runCell(t: TableSpec, cell: ProbeCell, seeds: number, base: number): Promise<SkirmishRun[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--worker', `--table=${t.id}`, `--map=${cell.map}`, `--seeds=${seeds}`, `--seed-base=${base}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    const runs: SkirmishRun[] = [];
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.startsWith('{')) runs.push(JSON.parse(line) as SkirmishRun);
      }
    });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(runs) : reject(new Error(`${t.id} ${cell.map}: worker exited ${code}`))));
  });
}

async function main(): Promise<void> {
  const seeds = Number(arg('seeds') ?? SEEDS_A_CELL);
  const base = Number(arg('seed-base') ?? SEED_BASE);
  if (process.argv.includes('--worker')) {
    const t = TABLES.find((x) => x.id === arg('table'));
    const map = arg('map');
    if (t === undefined || map === undefined) throw new Error('--worker needs --table and --map');
    worker(t, { map, matchup: t.matchup as Matchup, winMode: t.winMode as WinMode | null }, seeds, base);
    return;
  }
  // A saved run, printed again: its own tables, seeds and games, held to the same completeness check as a fresh one.
  const from = arg('from');
  const saved = from === undefined ? null : (JSON.parse(readFileSync(from, 'utf8')) as { seeds: number; base: number; tables: string[]; runs: SkirmishRun[] });
  if (saved !== null) {
    const tables = TABLES.filter((t) => saved.tables.includes(t.id));
    const refused = planRefusal({ tables, maps: null, levels: [...PROBE_LEVELS], seeds: saved.seeds, base: saved.base });
    if (refused !== null) {
      process.stderr.write(`skirmish probe: refused. ${refused}\n`);
      process.exitCode = 2;
      return;
    }
    const printed = report(tables, saved.runs, saved.seeds, saved.base, `printed again from a saved run, nothing played`);
    process.stdout.write(`${printed.text}\n`);
    if (printed.short) process.exitCode = 1;
    return;
  }
  const names = (arg('tables') ?? TABLES.map((t) => t.id).join(',')).split(',').filter(Boolean);
  const unknown = names.filter((n) => !TABLES.some((t) => t.id === n));
  const tables = TABLES.filter((t) => names.includes(t.id));
  const maps = arg('maps')?.split(',').filter(Boolean) ?? null;
  const levels = (arg('levels') ?? PROBE_LEVELS.join(',')).split(',').filter(Boolean);
  const refused = unknown.length > 0 ? `unknown table ${unknown.join(', ')}: one of ${TABLES.map((t) => t.id).join(', ')}` : planRefusal({ tables, maps, levels, seeds, base });
  if (refused !== null) {
    process.stderr.write(`skirmish probe: refused. ${refused}\n`);
    process.exitCode = 2;
    return;
  }
  const jobs = Math.max(1, Number(arg('jobs') ?? 2));
  const t0 = Date.now();
  const runs: SkirmishRun[] = [];
  const queue = tables.flatMap((t) => cellsOf(t).map((cell) => ({ t, cell })));
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      const got = await runCell(job.t, job.cell, seeds, base);
      process.stderr.write(`${job.t.id} ${job.cell.map}: ${got.length} games, ${((Date.now() - t0) / 1000).toFixed(0)} s in\n`);
      runs.push(...got);
    }
  }));
  const printed = report(tables, runs, seeds, base, `${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.stdout.write(`${printed.text}\n`);
  const json = arg('out');
  if (json !== undefined) writeFileSync(json, `${JSON.stringify({ seeds, base, tables: tables.map((t) => t.id), runs })}\n`);
  if (printed.short) process.exitCode = 1;
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exitCode = 2;
});
