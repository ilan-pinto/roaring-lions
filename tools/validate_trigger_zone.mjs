// The map names a trigger carries: its `do.zone` (GH-1438 E5) and its placed units' `marker` (GH-2562).
//
// GH-1438 E5 (docs/campaign/civilian-drama.md §10.2, N24 and L-2): a trigger's `do.zone`. The runtime reads it on
// four kinds: `remove` takes only the group members standing in it, `commit` and `withdraw_to` order only the
// members standing in it (`MissionRuntime.stepTriggers`), and `abduct` (E8) takes a captive who reaches it. On any other kind it would be accepted by the schema and
// ignored by the runtime, which is the footgun N24 names: refuse it. And a name the map lacks resolves to no zone,
// which every one of the three reads as "the whole group", so a typo takes or moves everyone: refuse that too (the
// runtime's `start()` throws on it as well; this is the same rule at authoring time, with the file named).
//
// GH-2562: the other map name a trigger carries that nothing checked. A `spawn` or `reinforce` trigger places each of
// its `do.units` at its `marker`, and the runtime resolves that name only when the trigger FIRES
// (`MissionRuntime.markerPos` throws `unknown marker`), so a typo passed the data gate and crashed the mission minutes
// in. Refuse a name the map's `markers` lacks, naming the trigger and the unit's index. A passenger takes its carrier's
// origin and never reads a marker of its own (`spawnPlacement`'s `origin`), so passengers are not checked.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits.

/** The `do.kind`s whose runtime reads `do.zone`. */
export const ZONED_TRIGGER_KINDS = new Set(['remove', 'commit', 'withdraw_to', 'abduct']);
/** The `do.kind`s whose runtime places `do.units`, each at its `marker` when it has one (GH-2562). */
export const PLACING_TRIGGER_KINDS = new Set(['spawn', 'reinforce']);

export function triggerZoneFailures(mission, map, file) {
  const out = [];
  const zoneNames = new Set(Object.keys(map?.zones ?? {}));
  const markerNames = new Set(Object.keys(map?.markers ?? {}));
  for (const [i, t] of (mission?.triggers ?? []).entries()) {
    if (PLACING_TRIGGER_KINDS.has(t?.do?.kind)) {
      for (const [j, u] of (t.do.units ?? []).entries()) {
        const marker = u?.marker;
        if (marker !== undefined && !markerNames.has(marker)) {
          out.push(`${file}: trigger "${t.id ?? `trigger_${i}`}" (${t.do.kind}) do.units[${j}] names unknown marker "${marker}"; the mission would throw when the trigger fires`);
        }
      }
    }
    const zone = t?.do?.zone;
    if (zone === undefined) continue;
    const name = t.id ?? `trigger_${i}`;
    const kind = t.do.kind;
    if (!ZONED_TRIGGER_KINDS.has(kind)) {
      out.push(`${file}: trigger "${name}" (${kind}) carries do.zone "${zone}", which only remove, commit, withdraw_to and abduct read (GH-1438 E5)`);
      continue;
    }
    if (!zoneNames.has(zone)) {
      out.push(`${file}: trigger "${name}" (${kind}) do.zone names unknown zone "${zone}"; with no zone it would act on the whole group`);
    }
  }
  return out;
}
