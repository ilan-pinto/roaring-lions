// GH-3349 (the lead's ruling of 29 Dec 2026 on GH-3345: "Yes, swap them"): the Store specials that can take the place of a
// standard unit in the KDF placed force, `data/computer/swaps.json` (skirmish_swaps.schema.json). In an offline match
// against the computer that has no camp, a special stands where one placement of its `base` stood. A Store special with
// no row has no partner and stays on the camp menu only. The app reads this (`offline-swaps.ts`); the sim only ever sees
// the units that were spawned.
import swapsJson from '../../../data/computer/swaps.json';

export interface SkirmishSwapJson {
  /** The Store special that is fielded. */
  special: string;
  /** The unit of the KDF placed force whose place it takes. */
  base: string;
}

export interface SkirmishSwapCatalogue {
  pairs: readonly SkirmishSwapJson[];
}

/** The shipped pairs, in the file's order. */
export const skirmishSwaps: SkirmishSwapCatalogue = swapsJson as unknown as SkirmishSwapCatalogue;

/** The unit `special` stands in for, or `undefined` for a unit with no partner. */
export function swapBaseOf(special: string, catalogue: SkirmishSwapCatalogue = skirmishSwaps): string | undefined {
  return catalogue.pairs.find((p) => p.special === special)?.base;
}
