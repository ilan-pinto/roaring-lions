// The data gate's rules for a map's `land` block (GH-3187).
//
// The schema checks the block's shape (which parts, which values). This module holds the rules a schema cannot: which
// themes may carry a block, and what a part needs from the rest of the map. It is its own module, like
// validate_map_grid.mjs, because validate_data.mjs runs its whole sweep at import time and a test cannot import it.
//
// A block that asks for something the map cannot draw is refused here and not skipped at run time: a switch that
// draws nothing reads, in a picture, exactly like a switch that was never set.

/** The themes a `land` block is legal on, each with the one `ground` its maps may name. Twin of `LAND_GROUND_BY_THEME` in
 *  packages/data/src/map.ts, held equal by tools/src/land_block.test.ts (this script runs with no build step and cannot
 *  import the package). */
export const LAND_GROUND_BY_THEME = { highland: ['calm'], arid: ['coast', 'gravel', 'salt'] };
export const LAND_THEMES = Object.keys(LAND_GROUND_BY_THEME);
/** The theme whose land the block was first made for: its maps may name any part alone. */
const FIRST_THEME = 'highland';
/** GH-3390: the numbers of a ground's own mix, and the grounds that read them (GH-3394: the wadi and the salt flat too). Twin of the keys of `LAND_NUMBERS`
 *  in packages/data/src/map.ts, held equal by tools/src/land_block.test.ts. */
export const LAND_MIX_KEYS = ['soil', 'dust', 'rock_step'];
export const LAND_MIX_GROUNDS = ['coast', 'gravel', 'salt'];
/** `"a"`, `"a" or "b"`, `"a", "b" or "c"`. */
const either = (names) => names.map((n) => `"${n}"`).join(', ').replace(/, ([^,]*)$/, ' or $1');

export function landFailures(m, label) {
  const out = [];
  const land = m.land;
  if (land === undefined) return out;
  if (typeof land !== 'object' || land === null || Array.isArray(land)) return out; // the schema's failure, reported there
  const theme = m.terrain ?? 'arid';
  if (!LAND_THEMES.includes(theme)) {
    out.push(
      `${label}: a land block is legal on terrain ${LAND_THEMES.map((t) => `"${t}"`).join(', ')} only, ` +
        `but this map's terrain is "${theme}" (its look needs that theme's own tones first)`
    );
  } else {
    const grounds = LAND_GROUND_BY_THEME[theme];
    if (land.ground !== undefined && !grounds.includes(land.ground)) {
      out.push(`${label}: land.ground "${land.ground}" is not this theme's: a "${theme}" map's ground is ${either(grounds)}`);
    }
    if (theme !== FIRST_THEME) {
      // The cut cliffs and the clumps are drawn in the ground's tones; without it they would wear the theme's old ones.
      if (land.ground === undefined) out.push(`${label}: a land block on a "${theme}" map must name ground: ${either(grounds)}`);
      if (land.trees !== undefined) out.push(`${label}: land.trees is not legal on a "${theme}" map: it keeps its own tree`);
    }
  }
  if (land.outline !== undefined && land.cliffs === undefined) {
    out.push(`${label}: land.outline curves the cut cliffs' outline, but land.cliffs is not set, so nothing is cut`);
  }
  for (const key of LAND_MIX_KEYS) {
    // A number the ground does not read would draw nothing, and in a picture that is a setting that looks set.
    if (land[key] !== undefined && !LAND_MIX_GROUNDS.includes(land.ground)) {
      out.push(`${label}: land.${key} is read by ground: ${either(LAND_MIX_GROUNDS)} alone, but this block's ground is ${land.ground === undefined ? 'not named' : `"${land.ground}"`}`);
    }
  }
  if (land.tree_groups !== undefined) {
    const rows = Array.isArray(m.rows) ? m.rows : [];
    if (land.plants === undefined) out.push(`${label}: land.tree_groups places the clumps' trees, but land.plants is not set, so there are none`);
    if (!rows.some((row) => typeof row === 'string' && row.includes('o'))) out.push(`${label}: land.tree_groups keeps the trees by the groves, but the map has no "o" tile, so none would stand`);
  }
  if (land.cliffs !== undefined) {
    const rows = Array.isArray(m.rows) ? m.rows : [];
    if (!rows.some((row) => typeof row === 'string' && row.includes('^'))) {
      out.push(`${label}: land.cliffs is set but the map has no "^" tile, so there is no cliff to cut`);
    }
    if (!Array.isArray(m.elevation)) {
      out.push(`${label}: land.cliffs is set but the map has no elevation grid, so no "^" tile stands above its neighbours`);
    }
  }
  return out;
}
