// The garrison rules that validate_data.mjs checks and the runtime would otherwise swallow
// (garrison overhaul, lead rulings 2026-10-14). Its own module because validate_data.mjs runs its
// whole sweep at import time and exits, so a test cannot import it.

/** Weapon types that fire indirect (the sim's INDIRECT_MASK classes). A weapon of any other type
 *  is indirect when it declares `indirect: true` (E2, GH-709), as the sim's `isIndirect` reads. */
const INDIRECT_TYPES = new Set(['mortar', 'rocket']);

/** G4: an indirect weapon on a unit that can garrison must say it holds fire inside. */
export function garrisonWeaponFailures(unit, file) {
  if (!(unit?.abilities ?? []).includes('garrison')) return [];
  const out = [];
  for (const w of unit.weapons ?? []) {
    if ((INDIRECT_TYPES.has(w.type) || w.indirect === true) && w.fires_from_building !== false) {
      out.push(
        `${file}: ${unit.id} can garrison and its ${w.type} weapon "${w.id}" does not declare ` +
          `"fires_from_building": false -- indirect fire does not go out of a window (G4)`
      );
    }
  }
  return out;
}

/** B2: every placement with a garrison stance, anywhere in the mission, names a unit that can
 *  garrison. The runtime's `garrison` command silently skips a unit without the ability, so the
 *  body stands where it spawned -- on the building's own blocked tile, three times in eight. */
export function garrisonStanceFailures(mission, unitsById, file) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const v of node) walk(v);
    } else if (node && typeof node === 'object') {
      if (typeof node.unit === 'string' && node.stance?.kind === 'garrison') {
        if (!(unitsById.get(node.unit)?.abilities ?? []).includes('garrison')) {
          out.push(
            `${file}: "${node.unit}" has a garrison stance and no garrison ability -- the order is ` +
              `silently refused and the unit stands where it spawned`
          );
        }
      }
      for (const v of Object.values(node)) walk(v);
    }
  };
  walk(mission);
  return out;
}

/** GH-1907: the `breach` stance (an enemy placement ordered to cut the neutral wall in reach, from the first tick) is for a GROUND unit
 *  of the authored enemy garrison and nowhere else. The schema's placement definition is shared by the starting force, the civilians, the
 *  reinforcements and the passengers, none of which may take it (the runtime throws on a side-0 placement, and a `reinforce` throws mid-mission
 *  after the body has spawned), and an aircraft never breaches (the sim returns before it looks), so a breach stance on one would do nothing. */
export function breachStanceFailures(mission, unitsById, file) {
  const out = [];
  const garrison = new Set(Array.isArray(mission?.enemy?.garrison) ? mission.enemy.garrison : []);
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const v of node) walk(v);
    } else if (node && typeof node === 'object') {
      if (typeof node.unit === 'string' && node.stance?.kind === 'breach') {
        if (!garrison.has(node)) {
          out.push(`${file}: "${node.unit}" has a breach stance outside enemy.garrison -- it is for the authored enemy only (a side-0 placement throws at runtime)`);
        } else if (unitsById.get(node.unit)?.mobility?.domain === 'air') {
          out.push(`${file}: "${node.unit}" has a breach stance and is an aircraft -- an aircraft never breaches, so the stance does nothing`);
        }
      }
      for (const v of Object.values(node)) walk(v);
    }
  };
  walk(mission);
  return out;
}
