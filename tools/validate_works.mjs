// The field-works rules (#277 Task 8) that validate_data.mjs checks and the runtime would
// otherwise swallow. Its own module because validate_data.mjs runs its whole sweep at import
// time and exits, so a test cannot import it. Rules 1-5 of the plan's Task 8, in order.

const isBuildable = (spec) => spec?.buildable !== undefined;
/** A work: a type that raises or carries an effect (buildable, or an aura). */
const isWork = (spec) => spec?.buildable !== undefined || spec?.aura !== undefined;

/** 1: `buildable` requires `owner` 0. An absent owner is -1 (neutral), which is not 0. GH-73 (B1): a `per_tile` type
 *  may also be neutral, since its owner is the map's for a wall the grid draws and the builder's for one a player lays
 *  (`addStructure`'s `owner`); it may never be the enemy's. And a `buildable.run` type is `per_tile` with a [1, 1]
 *  footprint, as `structureTypeFromJson` refuses at registration. */
export function buildableOwnerFailures(catalogue, file) {
  const out = [];
  for (const [id, spec] of Object.entries(catalogue?.types ?? {})) {
    if (!isBuildable(spec)) continue;
    const owner = spec.owner ?? -1;
    if (owner !== 0 && !(spec.per_tile === true && owner === -1)) {
      out.push(`${file}: "${id}" is buildable and has owner ${owner} -- the player raises only its own side's works (owner 0; a per-tile type may also be neutral)`);
    }
    if (spec.buildable.run === true) {
      const fp = spec.buildable.footprint ?? [2, 2];
      if (spec.per_tile !== true) out.push(`${file}: "${id}" is a run type (buildable.run) and is not per_tile -- a run is laid a tile at a time`);
      if (fp[0] !== 1 || fp[1] !== 1) out.push(`${file}: "${id}" is a run type (buildable.run) with footprint [${fp.join(', ')}] -- a run's tile is [1, 1]`);
    }
  }
  return out;
}

/** 2: every `field_works` key names a type in the catalogue that is `buildable`. */
export function fieldWorksKeyFailures(mission, catalogue, file) {
  const out = [];
  for (const id of Object.keys(mission?.field_works ?? {})) {
    const spec = catalogue?.types?.[id];
    if (spec === undefined) out.push(`${file}: field_works names "${id}", which is not a structure type`);
    else if (!isBuildable(spec)) out.push(`${file}: field_works names "${id}", which is not buildable`);
  }
  return out;
}

/** 3: a mission with `field_works` fields a `construct` carrier in `starting_force`. When it has
 *  `resources` (production could field one later) the absence is a WARNING, not a failure
 *  (R8/L4). Returns `{ failures, warnings }`. */
export function fieldWorksCarrierReport(mission, unitsById, file) {
  const none = { failures: [], warnings: [] };
  if (Object.keys(mission?.field_works ?? {}).length === 0) return none;
  const carrier = (mission.starting_force ?? []).some((p) =>
    (unitsById.get(p.unit)?.abilities ?? []).includes('construct'),
  );
  if (carrier) return none;
  const msg = `${file}: lists field_works and its starting_force has no unit with the "construct" ability -- nobody can raise them`;
  return mission.resources !== undefined
    ? { failures: [], warnings: [`${msg} (production could field one: warning only)`] }
    : { failures: [msg], warnings: [] };
}

/** 10 (GH-73 B4): a mission that offers blade work (`buildable.blade_only`: the earth berm) fields a blade builder -- a
 *  unit with the `construct` ability and `demolition_method: "blade"`, the D9 -- in `starting_force`. The sim gives the work
 *  to no one else. As rule 3, the absence is a WARNING when the mission has `resources` (production could field one).
 *  Returns `{ failures, warnings }`. */
export function bladeWorksCarrierReport(mission, catalogue, unitsById, file) {
  const none = { failures: [], warnings: [] };
  const blade = Object.keys(mission?.field_works ?? {}).filter((id) => catalogue?.types?.[id]?.buildable?.blade_only === true);
  if (blade.length === 0) return none;
  const carrier = (mission.starting_force ?? []).some((p) => {
    const u = unitsById.get(p.unit);
    return (u?.abilities ?? []).includes('construct') && u?.demolition_method === 'blade';
  });
  if (carrier) return none;
  const msg = `${file}: field_works offers blade work (${blade.join(', ')}) and its starting_force has no blade builder (construct + demolition_method "blade", the D9) -- nobody can raise it`;
  return mission.resources !== undefined
    ? { failures: [], warnings: [`${msg} (production could field one: warning only)`] }
    : { failures: [msg], warnings: [] };
}

/** True when the mission authors a `digs` or `in_tunnel` placement anywhere. */
function authorsTunnels(node) {
  if (Array.isArray(node)) return node.some(authorsTunnels);
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'digs' || k === 'in_tunnel') && typeof v === 'string') return true;
      if (authorsTunnels(v)) return true;
    }
  }
  return false;
}

/** 4: no type with `aura.sensor.tunnel_radius > 0` in a mission that authors a `digs` or
 *  `in_tunnel` placement. Keyed on the field, not the id (the lead's rule). A type is "in" the
 *  mission when it is a `field_works` key or a `structures[]` placement. */
export function tunnelSensorFailures(mission, catalogue, file) {
  if (!authorsTunnels(mission)) return [];
  const named = new Set([
    ...Object.keys(mission?.field_works ?? {}),
    ...(mission?.structures ?? []).map((s) => s.type),
  ]);
  const out = [];
  for (const id of named) {
    if ((catalogue?.types?.[id]?.aura?.sensor?.tunnel_radius ?? 0) > 0) {
      out.push(
        `${file}: fields "${id}" (aura.sensor.tunnel_radius > 0) in a mission that authors a digs or in_tunnel placement -- ` +
          `a radius that reads routes without line of sight would solve its tunnels`,
      );
    }
  }
  return out;
}

/** 5: a work's symbol is neither a terrain symbol nor drawn in any shipped map row. A work is
 *  placed by a command or a mission, never by the grid. `maps` is `[{ file, rows }]`. GH-73 (B3): a `per_tile` work
 *  (a barrier the player may lay: sandbags, HESCO, a T-wall, a post) is map content too: its grid tiles are the map's,
 *  with the map's owner, and only a tile the player lays is a work (design §1). Its symbol may stand in a map row. */
export function worksSymbolFailures(catalogue, maps, terrainSymbols) {
  const out = [];
  for (const [id, spec] of Object.entries(catalogue?.types ?? {})) {
    if (!isWork(spec)) continue;
    if (terrainSymbols.has(spec.symbol)) out.push(`data/structures.json: work "${id}" claims symbol "${spec.symbol}", a terrain symbol`);
    if (spec.per_tile === true) continue;
    for (const m of maps) {
      const y = (m.rows ?? []).findIndex((r) => typeof r === 'string' && r.includes(spec.symbol));
      if (y >= 0) out.push(`${m.file}: row ${y} uses "${spec.symbol}", the symbol of work "${id}" -- works are never drawn into a map grid`);
    }
  }
  return out;
}

// ---- GH-277 follow-on: production works (a constructible forward camp) -----------------------------------------
//
// A type with a `production` block opens a second F4 production line where the player raised it. The rules keep it
// what the lead ruled (4 Nov 2026): a field work (buildable, owner 0), never the convoy rear or an income source
// (no `produces_for`), never a way to a unit the start lines cannot build (a `roles` subset only), never placed by a
// mission (the player raises it) and never the enemy's (D7). The line cap is `validate_production.mjs`'s.

/** P1: a `production` type is buildable with owner 0 and carries no `produces_for`; its `roles`, when given, are
 *  non-empty, distinct, and each a role some KDF unit has (so the line never opens a unit the start lines cannot build).
 *  `kdfRoles` is the set of roles of data/units/kdf. */
export function productionTypeFailures(catalogue, kdfRoles, file) {
  const out = [];
  for (const [id, spec] of Object.entries(catalogue?.types ?? {})) {
    const p = spec?.production;
    if (p === undefined) continue;
    if (spec.buildable === undefined) out.push(`${file}: "${id}" has a production block and is not buildable -- a mission cannot place a producing building, the player raises it`);
    if (spec.owner !== 0) out.push(`${file}: "${id}" has a production block and owner ${spec.owner ?? -1} -- only the player's side raises one (the enemy never builds it, D7)`);
    if (spec.produces_for !== undefined) {
      out.push(`${file}: "${id}" has a production block and produces_for ${spec.produces_for} -- it would become the convoy rear and a camp; a production work is neither`);
    }
    const roles = p.roles;
    if (roles === undefined) continue;
    if (!Array.isArray(roles) || roles.length === 0) {
      out.push(`${file}: "${id}" production.roles is empty -- omit it for the whole menu`);
      continue;
    }
    if (new Set(roles).size !== roles.length) out.push(`${file}: "${id}" production.roles repeats a role`);
    for (const r of roles) {
      if (!kdfRoles.has(r)) out.push(`${file}: "${id}" production.roles names "${r}", a role no KDF unit has -- a line never opens a unit the start lines cannot build`);
    }
  }
  return out;
}

/** P2: a mission never places a production type in `structures[]` (it would stand inert: lines are opened by
 *  completing a field work), whatever its side. */
export function productionPlacementFailures(mission, catalogue, file) {
  const out = [];
  for (const st of mission?.structures ?? []) {
    if (catalogue?.types?.[st?.type]?.production !== undefined) {
      out.push(`${file}: structures[] places "${st.type}", a production work -- the player raises it (field_works); a placement opens no line`);
    }
  }
  return out;
}

/** How many of a mission's `field_works` are production works (each can open a line). Used by validate_production.mjs. */
export function productionWorksCount(mission, catalogue) {
  let n = 0;
  for (const [id, count] of Object.entries(mission?.field_works ?? {})) {
    if (catalogue?.types?.[id]?.production !== undefined) n += Number.isInteger(count) ? count : 0;
  }
  return n;
}

// ---- GH-73 (B3): barriers as works (the sited-fortification design, §4 and §2.5) ------------------------------------

/** The most tiles a mission may offer of one run type (`buildable.run`), and the most of any other work. */
export const MAX_RUN_TILE_ALLOWANCE = 48;
export const MAX_WORK_ALLOWANCE = 2;
/** A mission's map structures, its own structures and every works allowance must fit inside this many structure ids, so a
 *  player who spends the whole allowance never meets `no_structure_slot` (MAX_STRUCTURES is 256; design §2.5). */
export const MISSION_STRUCTURE_BUDGET = 240;
/** The most structures a map may author (the lead's GH-66 Q9). */
export const MAP_STRUCTURE_CEILING = 200;

/** How many structures a map's grid authors: parseMap's rule (`@lions/data` map.ts), twinned here because this module is
 *  plain JS. A contiguous run of one building symbol is one structure; every tile of a `per_tile` type is its own.
 *  `tools/src/validate_works.test.ts` holds this equal to parseMap on every shipped map. */
export function authoredStructureCount(map, catalogue) {
  const bySymbol = new Map();
  for (const spec of Object.values(catalogue?.types ?? {})) if (typeof spec?.symbol === 'string') bySymbol.set(spec.symbol, spec);
  const rows = map?.rows ?? [];
  const h = rows.length;
  const w = h > 0 ? rows[0].length : 0;
  const seen = new Uint8Array(w * h);
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sym = rows[y][x];
      const spec = bySymbol.get(sym);
      if (spec === undefined || seen[y * w + x] === 1) continue;
      n++;
      seen[y * w + x] = 1;
      if (spec.per_tile === true) continue;
      const stack = [y * w + x];
      while (stack.length > 0) {
        const cur = stack.pop();
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const t = ny * w + nx;
          if (seen[t] === 1 || rows[ny][nx] !== sym) continue;
          seen[t] = 1;
          stack.push(t);
        }
      }
    }
  }
  return n;
}

/** 6: a `field_works` value is at most 48 for a run type (tiles) and at most 2 for any other work (a count). */
export function fieldWorksAllowanceFailures(mission, catalogue, file) {
  const out = [];
  for (const [id, count] of Object.entries(mission?.field_works ?? {})) {
    const spec = catalogue?.types?.[id];
    if (spec?.buildable === undefined) continue;
    const run = spec.buildable.run === true;
    const max = run ? MAX_RUN_TILE_ALLOWANCE : MAX_WORK_ALLOWANCE;
    if (count > max) {
      out.push(`${file}: field_works offers ${count} of "${id}" -- at most ${max} ${run ? 'tiles of a run type' : 'of a work that is not a run'}`);
    }
  }
  return out;
}

/** 7: the map's structures, plus the mission's own, plus every works allowance (a run's tiles, a work's count), fit in
 *  MISSION_STRUCTURE_BUDGET ids (design §2.5). */
export function structureBudgetFailures(mission, map, catalogue, file) {
  const authored = authoredStructureCount(map, catalogue);
  // A mission structure of a `per_tile` type raises one structure a tile (`raiseMissionStructures`), any other type one.
  let own = 0;
  for (const spec of mission?.structures ?? []) {
    const [w, h] = Array.isArray(spec?.size) ? spec.size : [2, 2];
    own += catalogue?.types?.[spec?.type]?.per_tile === true ? w * h : 1;
  }
  let works = 0;
  for (const count of Object.values(mission?.field_works ?? {})) works += Number.isInteger(count) ? count : 0;
  const total = authored + own + works;
  if (total <= MISSION_STRUCTURE_BUDGET) return [];
  return [
    `${file}: ${authored} map structures + ${own} mission structures + ${works} works allowance = ${total} structure ids, over ` +
      `${MISSION_STRUCTURE_BUDGET} -- a player spending the whole allowance would run out (offer fewer tiles)`,
  ];
}

/** Maps that shipped over the ceiling before it was built (GH-73 B3), by map id, each at the count it shipped with: a
 *  ratchet, never raised. `khan_rafid_3` is a clearance map (no works offered on it). An exempt map over its own count
 *  fails, and one that comes back under the ceiling fails too, so the exemption is deleted then. */
export const MAP_STRUCTURE_CEILING_EXEMPT = Object.freeze({ khan_rafid_3: 219 });

/** 8: a map authors at most MAP_STRUCTURE_CEILING structures (the lead's GH-66 Q9), or its exempt count. */
export function mapStructureCeilingFailures(map, catalogue, file, exempt = MAP_STRUCTURE_CEILING_EXEMPT) {
  const n = authoredStructureCount(map, catalogue);
  const own = map?.id === undefined ? undefined : exempt[map.id];
  if (own !== undefined) {
    if (n <= MAP_STRUCTURE_CEILING) {
      return [`${file}: authors ${n} structures, inside the ceiling of ${MAP_STRUCTURE_CEILING}: delete its MAP_STRUCTURE_CEILING_EXEMPT entry`];
    }
    return n <= own ? [] : [`${file}: authors ${n} structures, over its exempt count of ${own} (GH-66 Q9: an exemption is a ratchet, never raised)`];
  }
  return n <= MAP_STRUCTURE_CEILING ? [] : [`${file}: authors ${n} structures, over the ceiling of ${MAP_STRUCTURE_CEILING} (GH-66 Q9)`];
}

/** Works offered only in a mission whose `phase` is foothold: the T-wall, the expensive slab (the lead's Q1 on the
 *  sited-fortification design). */
export const FOOTHOLD_ONLY_WORKS = Object.freeze(['t_wall']);

/** 9: a FOOTHOLD_ONLY_WORKS type is listed in `field_works` only by a foothold mission. */
export function footholdOnlyFailures(mission, file) {
  if (mission?.phase === 'foothold') return [];
  return Object.keys(mission?.field_works ?? {})
    .filter((id) => FOOTHOLD_ONLY_WORKS.includes(id))
    .map((id) => `${file}: field_works offers "${id}" in a ${mission?.phase ?? 'phaseless'} mission -- it is offered in foothold missions only`);
}
