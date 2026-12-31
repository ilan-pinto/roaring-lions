// GH-2454: a tutorial step's predicate names things in the world it teaches, and the runtime
// (packages/app/src/tutorial/runtime.ts, `matches`) compares them as strings. A name nothing carries
// never matches, and an unsatisfied step "simply does not advance" (tutorial.schema.json), so a typo
// stalls the tutorial with no error. This is the authoring-time check:
//   - a `mission` predicate on event `trigger` names a trigger id of the tutorial's mission, and on
//     event `objective` an objective id of it;
//   - an `id` on any other mission event can never match either (the runtime reads an authored id on
//     `trigger` and `objective` only), so it is refused too;
//   - a `field` predicate's `zone` names a zone of the mission's map (GH-1408);
//   - an `intent` predicate's `unit` and a `sim` predicate's `by_unit` name a unit id under data/units.
// Only the fields the runtime reads on that kind are checked, so nothing that can match is refused.
// Every predicate is walked, the ones nested in `all_of` and `any_of` included.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits.

/** The mission events whose `id` the runtime compares against an authored id. */
const AUTHORED_ID_EVENTS = new Set(['trigger', 'objective']);

/** The field that names a unit type, by the predicate kind whose runtime branch reads it. */
const UNIT_FIELD_BY_KIND = { intent: 'unit', sim: 'by_unit' };

/** The kinds whose runtime branch reads `of`. */
const NESTING_KINDS = new Set(['any_of', 'all_of']);

function objectiveIdsOf(objectives) {
  const out = new Set();
  for (const o of objectives ?? []) if (typeof o?.id === 'string') out.add(o.id);
  return out;
}

/** The id each trigger fires under: its own, or `trigger_<index>` when it has none
 *  (packages/sim/src/mission.ts, the one place a `trigger` event is pushed). */
function triggerIdsOf(triggers) {
  const out = new Set();
  for (const [i, t] of (triggers ?? []).entries()) out.add(typeof t?.id === 'string' ? t.id : `trigger_${i}`);
  return out;
}

/**
 * @param {unknown} tutorial a parsed data/tutorial/*.json
 * @param {unknown} mission the mission that tutorial names
 * @param {Set<string>} unitIds every unit id under data/units
 * @param {string} file the tutorial's path, for the message
 * @param {Set<string>} zoneNames every zone of the mission's map; with none given, no zone resolves
 * @returns {string[]} one line per name that resolves to nothing
 */
export function tutorialPredicateRefFailures(tutorial, mission, unitIds, file, zoneNames = new Set()) {
  const out = [];
  const triggerIds = triggerIdsOf(mission?.triggers);
  const objectiveIds = objectiveIdsOf(mission?.objectives);
  const missionId = mission?.id;
  const visit = (pred, step) => {
    if (pred === null || typeof pred !== 'object') return;
    const field = UNIT_FIELD_BY_KIND[pred.kind];
    const unit = field === undefined ? undefined : pred[field];
    if (typeof unit === 'string' && !unitIds.has(unit)) {
      out.push(`${file}: step "${step}" ${field} "${unit}" is not a unit in data/units`);
    }
    if (pred.kind === 'mission' && pred.id !== undefined) {
      if (pred.event === 'trigger' && !triggerIds.has(pred.id)) {
        out.push(`${file}: step "${step}" trigger id "${pred.id}" is not a trigger of mission "${missionId}"`);
      } else if (pred.event === 'objective' && !objectiveIds.has(pred.id)) {
        out.push(`${file}: step "${step}" objective id "${pred.id}" is not an objective of mission "${missionId}"`);
      } else if (!AUTHORED_ID_EVENTS.has(pred.event)) {
        out.push(`${file}: step "${step}" id "${pred.id}" on mission event "${pred.event}", which carries no authored id, so the step can never advance`);
      }
    }
    if (pred.kind === 'field' && pred.zone !== undefined && !zoneNames.has(pred.zone)) {
      out.push(`${file}: step "${step}" zone "${pred.zone}" is not a zone on the map of mission "${missionId}"`);
    }
    if (NESTING_KINDS.has(pred.kind)) for (const child of Array.isArray(pred.of) ? pred.of : []) visit(child, step);
  };
  for (const step of tutorial?.steps ?? []) visit(step?.await, step?.id);
  return out;
}
