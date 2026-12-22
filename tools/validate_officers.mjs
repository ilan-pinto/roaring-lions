// Field commanders, "Officers" on screen (GH-298; the build plan is GH-2796, slice S1): the rules unit.schema.json
// cannot hold. Its own module, as validate_garrison.mjs is, because validate_data.mjs runs its whole sweep at import
// time and exits, so a test cannot import it. validate_data.mjs runs these over data/units, data/missions,
// data/doctrines and data/versus; tools/src/officers_staged.test.ts runs them over the staged officers in
// docs/campaign/heroes/staged, which is the only place an officer exists until the types land (plan slice S9).
//
// Rules (design 2026-09-30 §1.3-1.4, numbered as there; 4 and 5, plan slice S7, read a mission):
//   1. an officer carries an EARNED unlock field (after_mission, stars_min or roe_rating_min) AND a price;
//   2. an officer is KDF;
//   3. an officer id is named in no mission, doctrine menu or versus rules file (he comes only through a slot);
//   4. a breach or a recon mission has no officer slot;
//   5. `officer_at` is a marker of the mission's map, on a mission that has a slot;
//   plus: every `orders` key is in `abilities`, and every officer order kind in `abilities` has an `orders` entry;
//   `service` steps strictly increase in `missions` and patch only paths the unit has; the ratio fields sit in 1-1.5;
//   and the officer-only blocks and fields are refused on any unit without an `officer` block, whose aura must keep
//   its `area` (E1's shape, which the sim's aura parse reads).

/** The order kinds only an officer carries (design §1.3). `call_strike` is an older ability name, so it is an order
 *  kind only on an officer; on any other unit it stays what it was. */
export const OFFICER_ORDER_KINDS = ['rally', 'assault_order', 'dig_in', 'smoke_and_bound', 'call_strike'];
const OFFICER_ONLY_ABILITIES = new Set(['rally', 'assault_order', 'dig_in', 'smoke_and_bound']);
const OFFICER_ONLY_AREA_FIELDS = ['supp_recovery_mult', 'rout_delay_mult', 'fire_distribution', 'work_rate_mult', 'build_rate_mult'];
const RATIO_FIELDS = ['work_rate_mult', 'build_rate_mult'];
const EARNED_UNLOCK = ['after_mission', 'stars_min', 'roe_rating_min'];

/** Whether a dotted service path (`aura.area[0].radius`, `orders.rally.charges`) names a number the unit has. */
function hasPath(unit, path) {
  let node = unit;
  for (const part of path.split('.')) {
    const m = /^([a-z_]+)\[(\d+)\]$/.exec(part);
    node = m ? node?.[m[1]]?.[Number(m[2])] : node?.[part];
    if (node === undefined) return false;
  }
  return typeof node === 'number';
}

/** Every rule that reads one unit. */
export function officerUnitFailures(unit, file) {
  if (!unit || typeof unit !== 'object') return [];
  const out = [];
  const id = unit.id ?? '(no id)';
  const abilities = Array.isArray(unit.abilities) ? unit.abilities : [];
  const area = Array.isArray(unit.aura?.area) ? unit.aura.area : [];

  if (!unit.officer) {
    for (const key of ['orders', 'service']) {
      if (unit[key] !== undefined) out.push(`${file}: ${id} carries \`${key}\` but no \`officer\` block -- only an officer has orders or service (GH-298)`);
    }
    for (const key of ['hostile_area', 'observer']) {
      if (unit.aura?.[key] !== undefined) out.push(`${file}: ${id} carries \`aura.${key}\` but no \`officer\` block (GH-298)`);
    }
    if (unit.aura !== undefined && area.length === 0) {
      out.push(`${file}: ${id} carries an \`aura\` with no \`area\` -- only an officer's aura may be hostile_area or observer alone (GH-298)`);
    }
    area.forEach((a, i) => {
      for (const f of OFFICER_ONLY_AREA_FIELDS) {
        if (a?.[f] !== undefined) out.push(`${file}: ${id} aura.area[${i}].${f} is an officer field, and ${id} has no \`officer\` block (GH-298)`);
      }
    });
    for (const a of abilities) {
      if (OFFICER_ONLY_ABILITIES.has(a)) out.push(`${file}: ${id} lists the officer order \`${a}\` but has no \`officer\` block (GH-298)`);
    }
    return out;
  }

  // Rule 1: earned AND bought.
  const unlock = unit.unlock ?? {};
  if (!EARNED_UNLOCK.some((k) => unlock[k] !== undefined) || !(Number.isInteger(unlock.price) && unlock.price > 0)) {
    out.push(`${file}: officer ${id} needs an earned unlock field (${EARNED_UNLOCK.join(', ')}) AND a price (rule 1: an officer is never bought-only, and never free)`);
  }
  // Rule 2: KDF only.
  if (unit.faction !== 'kdf') out.push(`${file}: officer ${id} has faction "${unit.faction}"; officers are KDF only (rule 2)`);

  // Orders and abilities, both ways.
  const orders = unit.orders ?? {};
  for (const k of Object.keys(orders)) {
    if (!abilities.includes(k)) out.push(`${file}: officer ${id} has \`orders.${k}\` but \`${k}\` is not in its abilities`);
  }
  for (const k of OFFICER_ORDER_KINDS) {
    if (abilities.includes(k) && orders[k] === undefined) out.push(`${file}: officer ${id} lists \`${k}\` in abilities with no \`orders.${k}\` entry`);
  }

  // Service: strictly increasing, and every path is one the unit has.
  const service = Array.isArray(unit.service) ? unit.service : [];
  service.forEach((step, i) => {
    if (i > 0 && !(step?.missions > service[i - 1]?.missions)) {
      out.push(`${file}: officer ${id} service[${i}].missions (${step?.missions}) does not exceed service[${i - 1}].missions (${service[i - 1]?.missions})`);
    }
    for (const path of Object.keys(step?.patch ?? {})) {
      if (!hasPath(unit, path)) out.push(`${file}: officer ${id} service[${i}] patches \`${path}\`, which ${id} does not have`);
    }
  });

  // Ratio fields: an exact multiplier in 1.0-1.5 (the schema holds the shape, not the value).
  area.forEach((a, i) => {
    for (const f of RATIO_FIELDS) {
      const r = a?.[f];
      if (Array.isArray(r) && r.length === 2 && r[1] > 0) {
        const v = r[0] / r[1];
        if (!(v >= 1 && v <= 1.5)) out.push(`${file}: officer ${id} aura.area[${i}].${f} is ${r[0]}/${r[1]} = ${v.toFixed(3)}, outside 1.0-1.5`);
      }
    }
  });
  return out;
}

/** Rule 3: no officer id named anywhere in a document that places, waves, reinforces, produces or sells units
 *  (a mission, a doctrine menu, a versus rules file). Every string leaf is checked, so a new list cannot slip past. */
export function officerNamedFailures(doc, officerIds, file) {
  const ids = officerIds instanceof Set ? officerIds : new Set(officerIds);
  if (ids.size === 0) return [];
  const out = [];
  const walk = (node, at) => {
    if (typeof node === 'string') {
      if (ids.has(node)) out.push(`${file}: names the officer "${node}" at ${at} -- an officer comes only through a mission's officer slot (rule 3)`);
    } else if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${at}[${i}]`));
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, at === '' ? k : `${at}.${k}`);
    }
  };
  walk(doc, '');
  return out;
}

/** Rule 4's phases. A breach is held against the clock, and a free suppression aura on a still perimeter is what the passive
 *  control exists to catch; recon runs on drones and scouts, where an officer is inert or a spotter shortcut (design §3.1). */
const NO_OFFICER_PHASES = ['breach', 'recon'];

/** Ground a hull cannot stand on, besides a building's symbol: the ridge, and the boulder, ditch and marsh walls. */
const VEHICLE_SHUT = ['^', 'b', 'd', '~'];

/**
 * Rules 4 and 5: a mission's officer slot. `map` is its map, `structureSyms` the set of building symbols. Where he starts is
 * `officer_at`, else the first `starting_force` placement, and the ground there must take a HULL: Ronen may fill any slot,
 * and `start()` refuses a placement on shut ground at boot, for him alone.
 */
export function officerSlotFailures(mission, map, structureSyms, file) {
  const out = [];
  const slots = mission?.officer_slots ?? 0;
  const markers = map?.markers ?? {};
  if (slots > 0 && NO_OFFICER_PHASES.includes(mission.phase)) {
    out.push(`${file}: officer_slots ${slots} in a ${mission.phase} mission -- a breach or a recon has no officer slot (rule 4)`);
  }
  if (mission?.officer_at !== undefined) {
    if (markers[mission.officer_at] === undefined) out.push(`${file}: officer_at "${mission.officer_at}" is not a marker on "${mission.map?.file}" (rule 5)`);
    if (slots === 0) out.push(`${file}: officer_at with no officer slot (officer_slots is ${slots}): nobody would start there (rule 5)`);
  }
  if (slots > 0) {
    const first = mission.starting_force?.[0];
    const name = mission.officer_at ?? first?.marker;
    const pos = name !== undefined ? markers[name] : first?.at;
    const where = name !== undefined ? `marker "${name}"` : `the first starting placement`;
    if (first === undefined && name === undefined) {
      out.push(`${file}: an officer slot with no officer_at and no starting force: he has nowhere to start (rule 5)`);
    } else if (pos !== undefined) {
      const [x, y] = pos.map(Math.floor);
      const sym = map.rows?.[y]?.[x];
      const built = (mission.structures ?? []).some(({ at, size = [2, 2] }) => at && x >= at[0] && x < at[0] + size[0] && y >= at[1] && y < at[1] + size[1]);
      if (sym === undefined || VEHICLE_SHUT.includes(sym) || structureSyms.has(sym) || built) {
        out.push(`${file}: the officer starts at ${where} (${x},${y}), ground a hull cannot stand on${built ? ' (a mission structure)' : ` ("${sym}")`} (rule 5)`);
      }
    }
  }
  return out;
}

/** GH-298 (officers S5): at most one unit type carries `orders.assault_order`. An assaulted unit keeps only its
 *  window's end ticks, so the sim reads the window's numbers from the one type that has the order, and refuses a
 *  second at load (`Sim.addUnitType`); this says so at validate time, naming both files. */
export function assaultOrderOwnerFailures(unitFiles) {
  const owners = unitFiles.filter(({ doc }) => doc && typeof doc === 'object' && doc.orders?.assault_order !== undefined);
  if (owners.length < 2) return [];
  return [`${owners.map((o) => o.file).join(', ')}: ${owners.length} unit types carry orders.assault_order; a world holds one (GH-298)`];
}

/** The ids of the units that carry an `officer` block. */
export function officerIdsOf(unitDocs) {
  return new Set(unitDocs.filter((u) => u && typeof u === 'object' && u.officer && typeof u.id === 'string').map((u) => u.id));
}
