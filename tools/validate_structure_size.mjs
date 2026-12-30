// GH-3304: how the data checks read a building a mission places with no `size`. The game raises it on 2x2 tiles
// (`MissionRuntime.raiseMissionStructures`, `spec.size ?? [2, 2]`; mission.schema.json documents the same default), so a
// check that reads it as anything else judges a mission nobody plays.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits.

/** Tiles, [width, height], of a mission structure that states none. Pinned to the sim by the test. */
export const DEFAULT_STRUCTURE_SIZE = [2, 2];

/** The footprint of one `structures[]` placement. */
export const structureSize = (placed) => placed.size ?? DEFAULT_STRUCTURE_SIZE;

/** The map symbol of the mission-placed building that covers tile `[bx, by]`, or `undefined` where none does. */
export function placedSymbolAt([bx, by], mission, catalogue) {
  const placed = (mission.structures ?? []).find((s) => {
    if (!s?.type || !Array.isArray(s.at)) return false;
    const [px, py] = s.at;
    const [pw, ph] = structureSize(s);
    return bx >= px && bx < px + pw && by >= py && by < py + ph;
  });
  return placed && catalogue.types[placed.type]?.symbol;
}

/**
 * How many tiles of zone `rect` a unit can stand on: not off the map, not a `^` ridge, not a building drawn in the rows
 * (`structureSymbols`, a set or map of symbols) and not under a mission-placed structure, which the runtime raises on
 * ground the rows still call open.
 */
export function standableTiles([zx, zy, zw, zh], mission, map, structureSymbols) {
  const open = (x, y) => {
    const sym = map.rows?.[y]?.[x];
    return sym !== undefined && sym !== '^' && !structureSymbols.has(sym);
  };
  let passable = 0;
  for (let y = zy; y < zy + zh; y++) {
    for (let x = zx; x < zx + zw; x++) if (open(x, y)) passable += 1;
  }
  for (const placed of mission.structures ?? []) {
    if (!placed?.type || !Array.isArray(placed.at)) continue;
    const [px, py] = placed.at;
    const [pw, ph] = structureSize(placed);
    for (let y = Math.max(py, zy); y < Math.min(py + ph, zy + zh); y++) {
      for (let x = Math.max(px, zx); x < Math.min(px + pw, zx + zw); x++) if (open(x, y)) passable -= 1;
    }
  }
  return passable;
}
