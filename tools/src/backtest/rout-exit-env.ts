// GH-3058: the one place the rout-exit MEASUREMENT switch is read from the environment, for the harnesses that build a `Sim`
// (`playtest-run.ts`, `versus-probe.ts`). `RL_ROUT_EXIT=1|2` turns it on (1: a broken garrison leaves by today's exit; 2: by the
// far side); unset or anything else leaves it off, and an off world is today's sim to the bit. The game never reads this.
import type { Sim } from '@lions/sim';

export function routExitModeOf(v: string | undefined): 0 | 1 | 2 {
  return v === '1' ? 1 : v === '2' ? 2 : 0;
}

/** How often the switch did something across every `Sim` this process built: printed once, on exit, when the switch was on. */
export const routExitTally = { left: 0, dropped: 0 };
let exitHook = false;

export function routExitFromEnv(sim: Sim, v: string | undefined = process.env.RL_ROUT_EXIT): void {
  const mode = routExitModeOf(v);
  if (mode === 0) return;
  sim.probeRoutExit(mode, (kind) => {
    routExitTally[kind]++;
  });
  if (!exitHook) {
    exitHook = true;
    process.on('exit', () => {
      console.log(`RL_ROUT_EXIT=${mode}: broken men put out of a house ${routExitTally.left}, wishes to enter dropped ${routExitTally.dropped}`);
    });
  }
}
