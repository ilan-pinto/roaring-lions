// The scripted winning plans for Mina Sahil (The Long Ground, town 4, Act IV), one file per mission. Side-effect free: exports closures and constants, runs
// nothing. `playtest.ts` runs `MINA_SAHIL_PLANS` down the ledger chain.
import type { Plan } from '../playtest-run';
import { ms1Plan } from './mina_sahil_1';
import { ms2Plan } from './mina_sahil_2';
import { ms3Plan } from './mina_sahil_3';
import { ms4Plan } from './mina_sahil_4';

export { ms1Plan, ms2Plan, ms3Plan, ms4Plan };
export { M, foesIn } from './mina_sahil_util';

export const MINA_SAHIL_CHAIN = ['mina_sahil_1_buildup', 'mina_sahil_2_clearance', 'mina_sahil_3_clearance', 'mina_sahil_4_clearance'] as const;

export const MINA_SAHIL_PLANS: Record<(typeof MINA_SAHIL_CHAIN)[number], Plan> = {
  mina_sahil_1_buildup: ms1Plan,
  mina_sahil_2_clearance: ms2Plan,
  mina_sahil_3_clearance: ms3Plan,
  mina_sahil_4_clearance: ms4Plan,
};
