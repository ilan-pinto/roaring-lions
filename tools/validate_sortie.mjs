// The sortie rules validate_data.mjs checks and the schema cannot (GH-57 S1, the lead's ruling of 28 Nov 2026: a ground-attack strike
// aircraft that flies one pass, lands and rearms). Its own module because validate_data.mjs runs its whole sweep at import time and exits,
// so a test cannot import it. The sim reads none of these fields yet (S2, S3); until it does, this is the only reader, and it keeps a
// unit file from declaring a sortie the engine could not honour.

/** The five rules, as `<file>: <unit> ...` lines. `unit` is one parsed unit file. */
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
