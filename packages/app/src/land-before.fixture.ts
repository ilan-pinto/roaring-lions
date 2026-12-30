// GH-3187: every shipped map as its file drew it before it was given a `land` block. The land tests measure a block
// against what it replaces: they take the map without one as "today" and put the block on themselves. Once a map's
// file carries its block (the lead sees each map's picture first), "today" has to be that file with the block left
// out, or the comparison would be the new look against itself.
import type { MapJson } from '@lions/data';
import { maps as shipped } from '@lions/data/content';

/** The ids of the maps whose files carry a `land` block, in file order. */
export const LANDED: readonly string[] = Object.entries(shipped)
  .filter(([, m]) => (m as MapJson).land !== undefined)
  .map(([id]) => id);

/** Every shipped map with its `land` block left out; a map that has none is its own object. */
export const maps = Object.fromEntries(
  Object.entries(shipped).map(([id, m]) => {
    if ((m as MapJson).land === undefined) return [id, m];
    const bare = { ...(m as MapJson) };
    delete bare.land;
    return [id, bare];
  })
) as typeof shipped;
