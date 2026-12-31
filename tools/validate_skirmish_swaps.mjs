// GH-3349: the cross-file rules for data/computer/swaps.json that skirmish_swaps.schema.json cannot see.
//
//   - every `special` is a KDF unit whose ONLY gate is a price (no earned field beside it): a Store special, the test the
//     Stores' "Special forces" shelf and `STORE_SPECIAL_IDS` use;
//   - every `base` is a placement of the KDF placed force (`VERSUS_KDF`), so there is a slot for the special to stand in;
//   - a `base` is not a Store special itself (so no unit can be a special in one row and a base in another);
//   - no unit is named twice: one special takes one place, and one base gives up one place.
//
// The placed force is app code, which this plain-node sweep cannot import: the caller hands in what
// `placedForcesFromSource` (validate_computer_levels.mjs) read out of the source.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits.

/** Whether a unit's authored `unlock` is the Store special shape: a price and no earned field (`isBoughtOnly` in the sim). */
export function isStoreSpecial(u) {
  const g = u?.unlock;
  if (g === null || typeof g !== 'object') return false;
  return g.price !== undefined && g.roe_rating_min === undefined && g.stars_min === undefined && g.after_mission === undefined;
}

/**
 * @param {{ file: string, doc: unknown }} swaps the parsed data/computer/swaps.json and its repo-relative path
 * @param {Map<string, any>} unitsById every unit in data/units, by id
 * @param {string[] | null | undefined} placedKdf the KDF placed force, one unit id a placement
 * @returns {string[]} one line per failure
 */
export function skirmishSwapFailures({ file, doc }, unitsById, placedKdf) {
  const pairs = Array.isArray(doc?.pairs) ? doc.pairs : null;
  if (pairs === null) return [`${file}: no "pairs" array`];
  const out = [];
  const force = Array.isArray(placedKdf) && placedKdf.length > 0 ? new Set(placedKdf) : null;
  if (force === null) out.push(`${file}: no placed force (VERSUS_KDF) was given -- nothing to check a base against`);
  const specials = new Set();
  const bases = new Set();
  for (const p of pairs) {
    const special = p?.special;
    const base = p?.base;
    if (specials.has(special)) out.push(`${file}: "${special}" is the special of two rows -- one special takes one place`);
    if (bases.has(base)) out.push(`${file}: "${base}" is the base of two rows -- one base gives up one place`);
    specials.add(special);
    bases.add(base);
    const s = unitsById.get(special);
    const b = unitsById.get(base);
    if (!s) out.push(`${file}: special "${special}" is not a unit id in data/units`);
    else if (s.faction !== 'kdf') out.push(`${file}: special "${special}" is a ${s.faction} unit -- every Store special is KDF`);
    else if (!isStoreSpecial(s)) out.push(`${file}: special "${special}" is not a Store special -- its only gate must be a price`);
    if (!b) out.push(`${file}: base "${base}" is not a unit id in data/units`);
    else if (isStoreSpecial(b)) out.push(`${file}: base "${base}" is a Store special itself -- a base is a standard unit`);
    else if (force !== null && !force.has(base)) out.push(`${file}: base "${base}" is not in the KDF placed force (VERSUS_KDF) -- there is no slot for "${special}" to stand in`);
  }
  return out;
}
