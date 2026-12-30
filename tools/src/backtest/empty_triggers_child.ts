// One seed of `empty_triggers.ts`: `playtest.ts` as the plan sweep's seed child runs it, watched.
import { watch } from './empty_triggers';
import { runLog } from './playtest-run';

const watching = watch(() => runLog.length);
await import('./playtest');

/** The mission's own winning-plan run: labelled with its id and expected to win. The first, if it ran twice. */
const own = new Map<string, number>();
runLog.forEach((r, at) => {
  if (r.expect === 'victory' && r.label === r.id && !own.has(r.id)) own.set(r.id, at);
});
const kept = new Set(own.values());
process.send?.(
  {
    emptyTriggers: {
      seed: Number(process.env.PT_SEED),
      firings: watching.firings().filter((f) => kept.has(f.run)),
      won: Object.fromEntries([...own].map(([id, at]) => [id, runLog[at].result === 'victory'])),
    },
  },
  () => process.disconnect?.()
);
