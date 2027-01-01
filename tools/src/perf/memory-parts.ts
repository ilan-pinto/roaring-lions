// GH-3430: the walk runs as two parts on two runners (`--part=walk`, `--part=orders`), and `--judge` reads them back as one walk for the same
// budgets. Everything that would let half a walk, or two different walks, pass as one is refused here.
import type { Reading } from './memory-budgets';
import { InstrumentError, type Args } from './memory-args';

/** What a part writes with `--out`. `fullFetched` is there only when the ordered readings ran. */
export interface PartDoc {
  env: string;
  args: Args;
  readings: Reading[];
  fullFetched?: string[];
}

/** The arguments both parts must share: each changes what a reading reads. */
const SAME = ['serve', 'inspector', 'desktop', 'width', 'height', 'dpr', 'playS', 'sliceS'] as const;

export function mergeParts(docs: readonly PartDoc[]): Required<PartDoc> {
  const walk = docs.find((d) => d.args?.part === 'walk');
  const orders = docs.find((d) => d.args?.part === 'orders');
  if (docs.length !== 2 || !walk || !orders) throw new InstrumentError(`--judge takes one walk part and one orders part, got: ${docs.map((d) => d.args?.part).join(', ')}`);
  if (walk.env !== orders.env) throw new InstrumentError(`the parts were read in different environments: ${walk.env} and ${orders.env}`);
  for (const k of SAME) {
    if (walk.args[k] !== orders.args[k]) throw new InstrumentError(`the parts differ in ${k}: ${String(walk.args[k])} and ${String(orders.args[k])}`);
  }
  if (!Array.isArray(orders.fullFetched)) throw new InstrumentError('the orders part does not say which full-size files its missions fetched (GH-3179)');
  return { env: walk.env, args: walk.args, readings: [...walk.readings, ...orders.readings], fullFetched: orders.fullFetched };
}
