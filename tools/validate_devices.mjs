// GH-7 S4: the authoring guards on explosive devices (the EOD and IED design, GH-2791, section 3.4). A device type lives in
// data/devices.json (device.schema.json) and a mission places devices with its `devices` block (mission.schema.json);
// MissionRuntime.start() hands each to `Sim.addDevice`, which throws on an unknown type, a blocked or off-map tile and a full
// table. Each rule below is a way a placement passes the schema and then fails at load, traps the player, or cannot be
// cleared.
//
// The catalogue (`deviceTypeFailures`):
//   T1. Each type's `id` is its key (the sim registers by `id`; a mission names the key).
//   T2. `munition` is a class of data/vfx/munitions.json (what the renderer draws).
//   T3. A defuse team can stop short of the trigger. The defuse order walks the team at the device and stops it once its
//       centroid is within `DEFUSE_REACH_TILES` (the sim's `DEFUSE_RANGE_SQ`, 1 tile) of the device. That stop runs in
//       `stepDefuse`, AFTER `stepDevices` has checked the trigger the same tick, so on its stopping tick the team can stand
//       anywhere down to the reach less one step closer: a unit's step a tick is `speed_tiles_s / 20` and nothing in
//       `stepMovement` lengthens it (wounds, pins, routs, formation pace and running-gear damage only shorten it, and
//       `mobility.speed_tiles_s` is not an upgrade path). So a type is refused when, for any unit that carries `defuse`,
//       `trigger_radius_tiles + speed_tiles_s / 20 + DEFUSE_MARGIN_TILES >= DEFUSE_REACH_TILES`: that team could set off
//       the device it was sent to clear. The margin (1/256 tile) covers Q16.16 rounding: the sim's `DT` is 3277/65536, a
//       hair over 1/20, and `fx.from` rounds the radius, so a type within a few millionths of the bound must not pass. Chosen over a per-device reach in the sim (GH-7 S3's note 1) because it is data and changes no
//       sim code; at the shipped numbers `roadside_charge` (0.75) and the Yahalom team (0.85 t/s, 0.0425 a tick) leave
//       0.2075 tiles.
//
// A mission's placements (`deviceFailures`), the design's six rules:
//   1. The type exists, and a `tag` is unique among the mission's devices.
//   2. `at` is inside the map and on an open tile: no `^`, no structure symbol of data/structures.json (`#` is one), and
//      not inside the footprint of a structure the mission raises (`at` + `size`, default [2,2]). Nor on the DOOR of a
//      building a unit can garrison: a unit that leaves one is put down on its exit tile (`Sim.exitTile`: the first open
//      tile of the one-tile ring round its bounding box, rows top to bottom, each row left to right), not walked there,
//      so a device on that tile goes off under the first player unit that steps out, the defuse team sent from inside
//      included (S3's note 2, found again by the S4 sim-guard review). Read from the grid as the sim builds it at load: a
//      4-connected run of one symbol is one structure (one tile each for a `per_tile` type), blocked tiles are `^`, every
//      structure symbol and every mission-raised footprint. A structure raised mid-mission (a field work, a forward camp)
//      can move a door, and this rule cannot see it.
//   3. No device lies within `DEVICE_CLEARANCE_TILES` (4) of the player's start (`map.player_start`) or of a
//      `starting_force` body as `spawnPlacement` first puts it (`authoredBodies`: the AUTHORED spread, before any start
//      layout, the reading validate_force_to_gate.mjs's rule (b) takes). Distance from the device's tile centre. The
//      start layout (an `assembly`, on 46 of 49 shipped missions) moves bodies several tiles, so this reading alone does
//      not keep a device off the force: tools/src/validate_devices.test.ts's laid-out twin (`laidOutDeviceFailures`,
//      after `start()`) is the other half, and a mission must pass both. An officer slot's `officer_at` marker counts as a
//      body too (GH-298 S7: he spawns there, away from the force, so nothing else here would see him). With no `officer_at`
//      he starts at the first placement, which is read already, or on the nearest clear ground: officer_save.test.ts's.
//   4. A mission with any device fields a carrier of the `defuse` ability: a `starting_force` placement (on loan when its
//      unlock gate is shut) or a `reinforce` trigger's, passengers included. Otherwise its devices can only be walked
//      round or set off.
//   5. At most `MAX_DEVICES` (16, the sim's table).
//   6. A device's `tag` is not also a unit placement's tag in the same mission: the ledger marks and reveals both by tag.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits.
import { authoredBodies } from './validate_force_to_gate.mjs';

/** The sim's device table size (`MAX_DEVICES`, packages/sim/src/devices.ts; pinned by the test). */
export const MAX_DEVICES = 16;
/** The defuse reach, tiles: `DEFUSE_RANGE_SQ = 65536` (1 tile squared) in packages/sim/src/tuning.ts (pinned by the test). */
export const DEFUSE_REACH_TILES = 1;
/** Sim ticks a second (`TICKS_PER_SECOND`, packages/sim/src/sim.ts; pinned by the test). */
export const TICKS_PER_SECOND = 20;
/** T3's allowance for Q16.16 rounding, tiles. */
export const DEFUSE_MARGIN_TILES = 1 / 256;
/** Rule 3's clearance, tiles (the design, section 3.4). */
export const DEVICE_CLEARANCE_TILES = 4;

/** Every door (`Sim.exitTile`) of a garrisonable structure, as "x,y" keys: map runs and mission-raised footprints. */
export function garrisonDoors(mission, map, structureTypes) {
  const rows = map?.rows ?? [];
  const width = map?.width ?? 0;
  const height = map?.height ?? 0;
  const types = Object.values(structureTypes ?? {});
  const symbols = new Set(types.map((t) => t?.symbol).filter((s) => typeof s === 'string'));
  const blocked = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (rows[y]?.[x] === '^' || symbols.has(rows[y]?.[x])) blocked[y * width + x] = 1;
  const boxes = [];
  for (const s of mission?.structures ?? []) {
    const w = s.size?.[0] ?? 2;
    const h = s.size?.[1] ?? 2;
    for (let y = s.at[1]; y < s.at[1] + h && y < height; y++) for (let x = s.at[0]; x < s.at[0] + w && x < width; x++) blocked[y * width + x] = 1;
    const type = structureTypes?.[s.type];
    if ((type?.garrison_slots ?? 0) <= 0) continue;
    // A `per_tile` type is raised one structure a tile (MissionRuntime.start()), so each tile has its own door.
    if (type.per_tile === true) {
      for (let y = s.at[1]; y < s.at[1] + h; y++) for (let x = s.at[0]; x < s.at[0] + w; x++) boxes.push([x, y, x, y]);
    } else {
      boxes.push([s.at[0], s.at[1], s.at[0] + w - 1, s.at[1] + h - 1]);
    }
  }
  const seen = new Uint8Array(width * height);
  for (const t of types) {
    if (typeof t?.symbol !== 'string' || (t.garrison_slots ?? 0) <= 0) continue;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (rows[y]?.[x] !== t.symbol || seen[y * width + x] === 1) continue;
        const box = [x, y, x, y];
        const stack = [[x, y]];
        seen[y * width + x] = 1;
        while (stack.length > 0) {
          const [cx, cy] = stack.pop();
          box[0] = Math.min(box[0], cx);
          box[1] = Math.min(box[1], cy);
          box[2] = Math.max(box[2], cx);
          box[3] = Math.max(box[3], cy);
          if (t.per_tile === true) continue;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            if (seen[ny * width + nx] === 1 || rows[ny][nx] !== t.symbol) continue;
            seen[ny * width + nx] = 1;
            stack.push([nx, ny]);
          }
        }
        boxes.push(box);
      }
    }
  }
  const doors = new Set();
  for (const [x0, y0, x1, y1] of boxes) {
    scan: for (let y = y0 - 1; y <= y1 + 1; y++) {
      for (let x = x0 - 1; x <= x1 + 1; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        if (blocked[y * width + x] === 0) {
          doors.add(`${x},${y}`);
          break scan;
        }
      }
    }
  }
  return doors;
}

const carriesDefuse = (u) => Array.isArray(u?.abilities) && u.abilities.includes('defuse');

/**
 * Rules T1-T3 over the device catalogue (`data/devices.json`'s parsed body). `units` iterates unit documents;
 * `munitionClasses` is the set of keys of data/vfx/munitions.json's `classes`.
 */
export function deviceTypeFailures(catalogue, units, munitionClasses, file) {
  const out = [];
  const carriers = [...units].filter(carriesDefuse);
  for (const [key, t] of Object.entries(catalogue?.types ?? {})) {
    if (t?.id !== key) out.push(`${file}: device type "${key}" has id "${t?.id}" -- the id is its key`);
    if (!munitionClasses.has(t?.munition)) {
      out.push(`${file}: device type "${key}" names munition "${t?.munition}", which is no class of data/vfx/munitions.json`);
    }
    const radius = t?.trigger_radius_tiles;
    if (typeof radius !== 'number') continue;
    for (const u of carriers) {
      const step = (u.mobility?.speed_tiles_s ?? 0) / TICKS_PER_SECOND;
      if (radius + step + DEFUSE_MARGIN_TILES >= DEFUSE_REACH_TILES) {
        out.push(
          `${file}: device type "${key}": trigger radius ${radius} + "${u.id}"'s step ${step.toFixed(4)} a tick (+ 1/256) reaches the ` +
            `defuse reach of ${DEFUSE_REACH_TILES} tile -- the team sent to defuse it could set it off on its stopping tick`
        );
      }
    }
  }
  return out;
}

/** Every unit placement in the mission, wherever it sits (the walk validate_data.mjs's tag census takes). */
function unitPlacements(mission) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const v of node) walk(v);
    } else if (node && typeof node === 'object') {
      if (typeof node.unit === 'string') out.push(node);
      for (const v of Object.values(node)) walk(v);
    }
  };
  walk(mission);
  return out;
}

/** A placement and its passengers, as unit ids. */
const withRiders = (list) => (list ?? []).flatMap((p) => [p.unit, ...(p.passengers ?? []).map((q) => q.unit)]);

/**
 * Rules 1-6 over one mission's `devices`. `structureTypes` is data/structures.json's `types`, `deviceTypes` data/devices.json's
 * `types`, `unitsById` a Map of unit documents.
 */
export function deviceFailures(mission, map, structureTypes, deviceTypes, unitsById, file) {
  const devices = mission?.devices ?? [];
  if (devices.length === 0) return [];
  const out = [];
  // 5. The count.
  if (devices.length > MAX_DEVICES) {
    out.push(`${file}: ${devices.length} devices -- at most ${MAX_DEVICES} (the sim's device table)`);
  }
  const rows = map?.rows ?? [];
  const width = map?.width ?? 0;
  const height = map?.height ?? 0;
  const structureSymbols = new Set(Object.values(structureTypes ?? {}).map((t) => t?.symbol).filter((s) => typeof s === 'string'));
  const raised = (mission?.structures ?? []).map((s) => ({ x: s.at[0], y: s.at[1], w: s.size?.[0] ?? 2, h: s.size?.[1] ?? 2 }));
  const doors = garrisonDoors(mission, map, structureTypes);
  const placementTags = new Set(unitPlacements(mission).map((p) => p.tag).filter((t) => t !== undefined));
  const playerStart = mission?.map?.player_start;
  const bodies = authoredBodies(mission?.starting_force, map?.markers ?? {}, playerStart);
  if (Array.isArray(playerStart)) bodies.push({ label: 'the player start', x: playerStart[0], y: playerStart[1] });
  const officerAt = (mission?.officer_slots ?? 0) > 0 ? map?.markers?.[mission.officer_at] : undefined;
  if (officerAt !== undefined) bodies.push({ label: `the officer's start "${mission.officer_at}"`, x: Math.floor(officerAt[0]) + 0.5, y: Math.floor(officerAt[1]) + 0.5 });
  const seenTags = new Set();
  devices.forEach((dv, k) => {
    const name = `device ${k} ("${dv.type}" at [${dv.at}])`;
    // 1. The type, and the tag's uniqueness.
    if (deviceTypes?.[dv.type] === undefined) out.push(`${file}: ${name} names no type of data/devices.json`);
    if (dv.tag !== undefined) {
      if (seenTags.has(dv.tag)) out.push(`${file}: ${name} repeats the device tag "${dv.tag}"`);
      seenTags.add(dv.tag);
      // 6. Not a unit placement's tag.
      if (placementTags.has(dv.tag)) out.push(`${file}: ${name} has tag "${dv.tag}", which a unit placement also carries`);
    }
    // 2. Inside the map, on an open tile.
    const [x, y] = dv.at;
    if (x >= width || y >= height) {
      out.push(`${file}: ${name} is off the ${width}x${height} map`);
      return;
    }
    const sym = rows[y]?.[x];
    if (sym === '^' || structureSymbols.has(sym)) out.push(`${file}: ${name} stands on "${sym}", a blocked tile`);
    for (const s of raised) {
      if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) {
        out.push(`${file}: ${name} lies inside a structure the mission raises at [${s.x},${s.y}]`);
      }
    }
    if (doors.has(`${x},${y}`)) out.push(`${file}: ${name} is on the exit tile of a building a unit can garrison -- a unit stepping out lands on it`);
    // 3. Clear of the player's start and the starting force.
    const cx = x + 0.5;
    const cy = y + 0.5;
    for (const b of bodies) {
      const d = Math.hypot(b.x - cx, b.y - cy);
      if (d <= DEVICE_CLEARANCE_TILES) {
        out.push(`${file}: ${name} is ${d.toFixed(2)} tiles from ${b.label} -- a device stays more than ${DEVICE_CLEARANCE_TILES} tiles from the start`);
      }
    }
  });
  // 4. A defuse carrier is fielded.
  const fielded = [
    ...withRiders(mission?.starting_force),
    ...(mission?.triggers ?? []).flatMap((t) => (t.do?.kind === 'reinforce' ? withRiders(t.do.units) : [])),
  ];
  if (!fielded.some((id) => carriesDefuse(unitsById?.get?.(id)))) {
    out.push(`${file}: places ${devices.length} device(s) but fields no unit with the "defuse" ability (starting_force or a reinforce trigger)`);
  }
  return out;
}
