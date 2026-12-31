// GH-3293 (GH-1360 S5c): every ground unit has a body other units keep clear of. Rules the schema cannot hold, because they
// read two fields of one file together. Pure JSON, like its siblings; the two literals that mirror the sim are pinned against it by
// tools/src/validate_footprint.test.ts.
//
//   F1  a ground type (`mobility.domain` not "air") declares `mobility.footprint`. With none the sim's spacing skips it: other units
//       walk through it and it through them.
//   F2  a foot type's body is a circle: `half_length_tiles` equals `half_width_tiles`, with no `centre_along_tiles`. A team has no
//       nose and no tail.
//   F3  a circle's radius is at most FOOT_RADIUS_MAX (half the infantry slot spacing). Every order hands out infantry slots one tile
//       apart; two bodies wider than that would be inside contact on neighbouring slots, each leg would end short of its slot, and
//       a formation would never dress (design section 3.1).

/** INFANTRY_SPACING / 2 (packages/sim/src/formation.ts), in tiles. */
export const FOOT_RADIUS_MAX = 0.5;
/** FOOT_ROLES of packages/sim/src/sim.ts: what "foot" means where `mobility.wheeled` is not authored. */
export const FOOT_ROLES = ['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support'];

const wheeledOf = (u) => u.mobility?.wheeled ?? !FOOT_ROLES.includes(u.role ?? '');

/** @param {any} unit a parsed data/units file  @param {string} file its path, for the message  @returns {string[]} */
export function footprintFailures(unit, file) {
  const out = [];
  const id = unit?.id ?? '?';
  const m = unit?.mobility;
  if (!m || m.domain === 'air') return out;
  const f = m.footprint;
  if (f === undefined) {
    out.push(`${file}: ${id} is a ground unit with no "mobility.footprint" -- other units would walk through it (GH-1360)`);
    return out;
  }
  const circle = f.half_length_tiles === f.half_width_tiles && (f.centre_along_tiles ?? 0) === 0;
  if (!wheeledOf(unit) && !circle) {
    out.push(`${file}: ${id} is on foot and its "mobility.footprint" is not a circle -- "half_length_tiles" and "half_width_tiles" must be equal, with no "centre_along_tiles"`);
  }
  if (f.half_length_tiles === f.half_width_tiles && f.half_width_tiles > FOOT_RADIUS_MAX) {
    out.push(`${file}: ${id} "mobility.footprint" is a circle of radius ${f.half_width_tiles}, above ${FOOT_RADIUS_MAX} (half the infantry spacing) -- neighbouring formation slots would be inside contact`);
  }
  return out;
}
