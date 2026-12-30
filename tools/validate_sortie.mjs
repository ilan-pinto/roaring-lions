// The sortie rules validate_data.mjs checks and the schema cannot (GH-57 S1, the lead's ruling of 28 Nov 2026: a ground-attack strike
// aircraft that flies one pass, lands and rearms). Its own module because validate_data.mjs runs its whole sweep at import time and exits,
// so a test cannot import it. The sim reads a weapon's `magazine` (GH-3016), `flight` (GH-3260) and `sortie` (GH-3261), and its loader refuses what it could not honour.
// The magazine rules (R8), the fixed-wing ones (R1, R2, R2b, R4 to R4c), the sortie ones (R5 to R7) and the resupply rules (`hold_last` and R10, GH-3282) are the sim loader's own,
// repeated here so a bad file fails `validate:data` and not a mission's boot. R3 and the wing with no `sortie` are the roster's rules alone: the engine flies an armed-for-air wing
// (GDD section 10), or one with no `sortie`, as readily. The number R9 names two rules below, one from each slice that joined here (the wing with no `sortie`, GH-3261; `hold_last`, GH-3282).

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Mirrors FOOT_ROLES in packages/sim/src/sim.ts. */
const FOOT_ROLES = ['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support'];

/** The rules, as `<file>: <unit> ...` lines. `unit` is one parsed unit file. */
export function sortieFailures(unit, file) {
  const out = [];
  if (!unit || typeof unit !== 'object') return out;
  const id = unit.id ?? '?';
  const air = unit.mobility?.domain === 'air';
  const fixed = unit.mobility?.flight === 'fixed_wing';
  const weapons = Array.isArray(unit.weapons) ? unit.weapons : [];
  const seats = unit.hull?.transport_slots ?? 0;

  if (fixed) {
    // R1: a wing flies.
    if (!air) out.push(`${file}: ${id} declares "mobility.flight": "fixed_wing" and is not "mobility.domain": "air" -- only an aircraft has a flight envelope`);
    // R2: its turn radius is speed / turn rate; the engine's default turn rate would make it a number nobody chose.
    if (!(typeof unit.mobility?.turn_rate_deg_s === 'number' && unit.mobility.turn_rate_deg_s > 0)) {
      out.push(`${file}: ${id} is fixed_wing and authors no positive "mobility.turn_rate_deg_s" -- its turn radius is speed over turn rate, so the rate must be chosen`);
    }
    // R2b: the flight rule holds for a circle of these sizes (`packages/sim/src/wing.ts`, WING_RADIUS_MAX and WING_RADIUS_STEPS).
    else if (typeof unit.mobility?.speed_tiles_s === 'number') {
      const radius = (unit.mobility.speed_tiles_s * 180) / (unit.mobility.turn_rate_deg_s * Math.PI);
      if (radius > 12 || radius < (4 * unit.mobility.speed_tiles_s) / 20) {
        out.push(`${file}: ${id} is fixed_wing and its turning circle, speed over turn rate, is ${radius.toFixed(2)} tiles in radius -- it must be 12 at most and at least 4 ticks' flight`);
      }
    }
    // R3: a strike aircraft, not an air-superiority one (GDD section 10): no weapon of it can target aircraft.
    weapons.forEach((w, i) => {
      if (Array.isArray(w?.can_target) && w.can_target.includes('air')) {
        out.push(`${file}: ${id} is fixed_wing and weapons[${i}] "${w.id}" can target "air" -- a fixed-wing unit is ground-attack only (GDD section 10)`);
      }
    });
    // R9: with no sortie to go home on it would stand still in the air where its orders end, which no jet can do (GH-3261's physics review).
    if (unit.sortie === undefined) out.push(`${file}: ${id} is fixed_wing and has no "sortie" block -- it would hang in the air where its orders end`);
    // R4: a wing cannot hover, so it cannot land to load or unload passengers.
    if (seats > 0) out.push(`${file}: ${id} is fixed_wing and has "hull.transport_slots" ${seats} -- the carrier landing states assume a unit that can hover`);
    // R4b: a fixed-wing unit that halts to fire contradicts its own flight.
    if (unit.mobility?.halts_to_fire === true) out.push(`${file}: ${id} is fixed_wing and declares "mobility.halts_to_fire": true -- it fires on the run`);
    // R4c: a job is done standing still, and a wing cannot stand (`WING_ABILITIES` and the foot rules in sim.ts).
    for (const a of unit.abilities ?? []) {
      if (!['smoke', 'mark_target', 'mark_tunnel', 'call_strike'].includes(a)) {
        out.push(`${file}: ${id} is fixed_wing and has the "${a}" ability -- ${a === 'kamikaze' ? 'a dive steers by its own rule' : 'it is done standing still'}`);
      }
    }
    if (unit.swarm !== undefined) out.push(`${file}: ${id} is fixed_wing and has a "swarm" block -- a dive steers by its own rule`);
    if (unit.rescue !== undefined || unit.hull?.can_embark === true || unit.hull?.wounds !== undefined || FOOT_ROLES.includes(unit.role)) {
      out.push(`${file}: ${id} is fixed_wing and has a "rescue" block, "hull.can_embark", "hull.wounds" or a foot role -- it is not on foot`);
    }
  }

  // R8: a magazine counts rounds fired (GH-3016). Only a `restock_s` effect of another unit or a building refills one (GH-3282); the
  // weapon's own `reload_s` is still refused.
  weapons.forEach((w, i) => {
    if (w?.magazine === undefined) return;
    const at = `${file}: ${id} weapons[${i}] "${w.id}" declares a "magazine"`;
    if (i >= 2) out.push(`${at} and only a unit's first two weapons fire`);
    if (w.type === 'directed_energy') out.push(`${at} and is a beam -- a beam fires no rounds`);
    if ((unit.abilities ?? []).includes('kamikaze')) out.push(`${at} on a kamikaze -- it is its own warhead and fires no rounds`);
    if (w.reload_s !== undefined) out.push(`${at} and a "reload_s" -- nothing reloads a weapon in the field yet`);
  });

  // R9 (GH-3282, missile resupply): the rounds a weapon keeps for vehicles and aircraft are rounds of its magazine.
  weapons.forEach((w, i) => {
    if (w?.hold_last === undefined) return;
    const at = `${file}: ${id} weapons[${i}] "${w.id}" declares "hold_last" ${w.hold_last}`;
    if (w.magazine === undefined) out.push(`${at} and no "magazine" -- there is nothing to keep`);
    else if (!(Number.isInteger(w.hold_last) && w.hold_last >= 1 && w.hold_last <= w.magazine)) out.push(`${at} outside 1-${w.magazine}, its magazine`);
    if (weapons.length > 1) out.push(`${at} and the unit has ${weapons.length} weapons -- "hold_last" is for a unit with one weapon`);
  });
  // R10 (GH-3282): a carrier hands rounds out only while it stands.
  (Array.isArray(unit.aura?.area) ? unit.aura.area : []).forEach((e, i) => {
    if (e?.restock_s === undefined || e.stationary === true) return;
    out.push(`${file}: ${id} aura.area[${i}] declares "restock_s" and is not "stationary": true -- a unit restocks others only while it stands`);
  });

  if (unit.sortie !== undefined) {
    // R5: a sortie is an air unit's.
    if (!air) out.push(`${file}: ${id} declares a "sortie" block and is not "mobility.domain": "air"`);
    // R6: there must be stores to rearm.
    if (!weapons.some((w) => Number.isInteger(w?.magazine) && w.magazine >= 1)) {
      out.push(`${file}: ${id} declares a "sortie" block and no weapon declares a "magazine" -- there is nothing to rearm`);
    }
    // R7: a carrier lands through the seat path; a unit spent by diving never comes home.
    if (seats > 0) out.push(`${file}: ${id} declares a "sortie" block and has "hull.transport_slots" ${seats} -- a carrier lands through the seat path, not a sortie`);
    if ((unit.abilities ?? []).includes('kamikaze') || unit.swarm !== undefined) {
      out.push(`${file}: ${id} declares a "sortie" block and is a kamikaze or a swarm -- it is spent by diving and never comes home`);
    }
  }
  return out;
}

/**
 * The same rules over every staged unit file under `dir` (docs/campaign/special_units/<set>/*.json). A staged unit is not in
 * data/units, so the data/units walk never reads it (GH-3262). Returns the files read, so a caller can see the walk was not empty.
 */
export function stagedSortieFailures(dir, root) {
  const files = readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => join(dir, f));
  const failures = files.flatMap((f) => sortieFailures(JSON.parse(readFileSync(f, 'utf8')), relative(root, f)));
  return { files: files.map((f) => relative(root, f)), failures };
}
