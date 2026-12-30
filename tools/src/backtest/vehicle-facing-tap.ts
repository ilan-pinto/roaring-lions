// GH-3311 (REPORT-ONLY): the preload `vehicle-facing-probe.ts` starts `playtest.ts` with. It wraps `Sim.prototype.tick`, calls the original
// unchanged and lets a `FacingWatch` read the world after it, so every plan plays exactly as `pnpm playtest` plays it. When the process
// ends it writes one file, `<PT_FACING_OUT>/<seed>.json`: the rows of each mission's own winning plan. A process that ends on an error
// writes none, so half a campaign never passes for a seed. Loaded by hand without `PT_FACING_OUT` it does nothing.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Sim, type SimEvent } from '@lions/sim';
import { runLog } from './playtest-run';
import { FacingWatch } from './vehicle-facing';
import { summaryOf, watchedRuns, type WatchedWorld } from './vehicle-facing-read';

const OUT = process.env.PT_FACING_OUT;
if (OUT !== undefined && OUT !== '') {
  const watched: { index: number; sim: Sim; watch: FacingWatch }[] = [];
  const seen = new WeakMap<Sim, FacingWatch>();
  const tick = Sim.prototype.tick;
  Sim.prototype.tick = function (this: Sim): SimEvent[] {
    let watch = seen.get(this);
    if (watch === undefined) {
      watch = new FacingWatch(this);
      seen.set(this, watch);
      watched.push({ index: runLog.length, sim: this, watch });
    }
    const events = tick.call(this);
    watch.after(events);
    return events;
  };
  // The exit code cannot tell: a plan child that played everything also leaves with 1, for pins that only hold on a full `pnpm playtest`.
  let failed = false;
  process.on('uncaughtExceptionMonitor', () => (failed = true));
  process.on('exit', () => {
    if (failed) return;
    const worlds: WatchedWorld[] = watched.map(({ index, sim, watch }) => ({ index, ticks: sim.tickCount, rows: watch.rows() }));
    const seed = Number(process.env.PT_SEED);
    writeFileSync(join(OUT, `${seed}.json`), JSON.stringify(summaryOf(seed, watchedRuns(runLog, worlds))));
  });
}
