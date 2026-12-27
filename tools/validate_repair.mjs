// The repair rule validate_data.mjs checks and the schema cannot (GH-10 S1, the repair design of GH-2792, ruled 20 Dec 2026).
// Its own module because validate_data.mjs runs its whole sweep at import time and exits, so a test cannot import it. The sim
// reads the `repair` block from S2 on; until then this is its only reader, and it keeps the block and the ability together.

/** The two directions of the rule, as `<file>: <unit> ...` lines. `unit` is one parsed unit file. */
export function repairFailures(unit, file) {
  const out = [];
  if (!unit || typeof unit !== 'object') return out;
  const id = unit.id ?? '?';
  const able = Array.isArray(unit.abilities) && unit.abilities.includes('repair');
  const block = unit.repair !== undefined;
  // R1: an ordered repair needs its numbers. Without them the S2 order would have nothing to work the hull with.
  if (able && !block) out.push(`${file}: ${id} has the "repair" ability and no "repair" block -- an ordered repair needs component_s, hp_per_s and hp_cap`);
  // R2: numbers with no ability are dead data: the order is taken only by a unit with the ability.
  if (block && !able) out.push(`${file}: ${id} declares a "repair" block and has no "repair" ability -- nothing would ever read it`);
  return out;
}
