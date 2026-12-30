// The sortie rules validate_data.mjs checks and the schema cannot (GH-57 S1, the lead's ruling of 28 Nov 2026: a ground-attack strike
// aircraft that flies one pass, lands and rearms). Its own module because validate_data.mjs runs its whole sweep at import time and exits,
// so a test cannot import it. The sim reads a weapon's `magazine` (S2, GH-3016) and neither `flight` nor `sortie` yet (S3); until it does,
// this is their only reader, and it keeps a unit file from declaring a sortie the engine could not honour. The magazine rules (R8) and the
// resupply rules (R9, R10, GH-3282) are the sim loader's own, repeated here so a bad file fails `validate:data` and not a mission's boot.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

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
    // R3: a strike aircraft, not an air-superiority one (GDD section 10): no weapon of it can target aircraft.
    weapons.forEach((w, i) => {
      if (Array.isArray(w?.can_target) && w.can_target.includes('air')) {
        out.push(`${file}: ${id} is fixed_wing and weapons[${i}] "${w.id}" can target "air" -- a fixed-wing unit is ground-attack only (GDD section 10)`);
      }
    });
    // R4: a wing cannot hover, so it cannot land to load or unload passengers.
    if (seats > 0) out.push(`${file}: ${id} is fixed_wing and has "hull.transport_slots" ${seats} -- the carrier landing states assume a unit that can hover`);
    // R4b: a fixed-wing unit that halts to fire contradicts its own flight.
    if (unit.mobility?.halts_to_fire === true) out.push(`${file}: ${id} is fixed_wing and declares "mobility.halts_to_fire": true -- it fires on the run`);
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
