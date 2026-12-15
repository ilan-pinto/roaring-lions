// GH-2277: a wave unit's `from` is a SPAWN MARKER id. A tunnel id is not one: the runtime resolves `from`
// through markerPos only, so a tunnel there is an unknown marker and the wave never comes from the route.
// Tunnel-sourced waves are not built (docs/agent-notes/mission-findings.md); `in_tunnel` is how units start
// in a tunnel. Its own module because validate_data.mjs runs its whole sweep at import time.
//
//   waves:     the mission's enemy.waves array
//   markerNames: Set of the map's marker ids
//   tunnelIds:   Set of the map's tunnels[].id
export function waveFromFailures(waves, markerNames, tunnelIds, label) {
  const out = [];
  for (const w of waves ?? []) {
    for (const u of w.units ?? []) {
      // The schema does not require `from`, and the runtime only throws on a missing one when the wave comes, mid-mission.
      if (typeof u.from !== 'string') {
        if (u.from === undefined) out.push(`${label}: wave unit "${u.unit}" has no from; name a spawn marker`);
        continue;   // any other non-string is refused by the schema's own type check
      }
      if (tunnelIds.has(u.from)) {
        out.push(
          `${label}: wave unit "${u.unit}" has from "${u.from}", which is a tunnel id; a wave cannot spawn from a ` +
            `tunnel, name a spawn marker (use an in_tunnel placement to start units in a tunnel)`
        );
      } else if (!markerNames.has(u.from)) {
        out.push(`${label}: wave references unknown marker "${u.from}"`);
      }
    }
  }
  return out;
}
