// The tag references a mission makes that JSON Schema cannot check. A `tag` sits on a unit placement (starting force, garrison,
// wave, civilian group, a trigger's units, passengers) or on an explosive device (GH-7, `devices[].tag`), and two readers name one:
//   - a `tag_killed` trigger (GH-298, officers S2, design rule 6) watches UNITS alone. The runtime counts the living bodies
//     carrying the tag, and a device is no body, so a trigger naming a device's tag waits for ever.
//   - the ledger key `intel.marked_positions` marks and reveals BOTH: a mission that tags only its devices is a real contract.
// So there are two censuses here, and a device's tag belongs in the second only.
//
// Its own module because validate_data.mjs runs its whole sweep at import time and exits, so a rule inside it has no unit test.

/** Every node of a mission that places a unit, wherever it sits. */
function unitPlacements(node, out = []) {
  if (Array.isArray(node)) {
    for (const v of node) unitPlacements(v, out);
  } else if (node && typeof node === 'object') {
    if (typeof node.unit === 'string') out.push(node);
    for (const v of Object.values(node)) unitPlacements(v, out);
  }
  return out;
}

/** The tags unit placements carry: what `tag_killed` may name. */
export function unitTags(mission) {
  return new Set(unitPlacements(mission).map((p) => p.tag).filter(Boolean));
}

/** The tags the ledger can mark or match: the units' and the devices'. */
export function markableTags(mission) {
  const out = unitTags(mission);
  for (const d of mission?.devices ?? []) if (d.tag) out.add(d.tag);
  return out;
}

/** GH-298 (officers S2): when (`start` or `later`) and on which side (0 player, 1 enemy, 2 civilian) the placements
 *  carrying `tag` spawn, by the section each sits in. A carrier's `passengers` inherit their carrier's section. */
function tagKilledUse(mission, tag) {
  const times = new Set();
  const sides = new Set();
  const read = (section, time, side) => {
    for (const p of unitPlacements(section)) {
      if (p.tag !== tag) continue;
      times.add(time);
      sides.add(side);
    }
  };
  read(mission.starting_force, 'start', 0);
  read(mission.enemy?.garrison, 'start', 1);
  read(mission.civilians?.groups, 'start', 2);
  read(mission.enemy?.waves, 'later', 1);
  for (const t of mission.triggers ?? []) {
    if (t.do?.kind === 'spawn') read(t.do.units, 'later', 1);
    if (t.do?.kind === 'reinforce') read(t.do.units, 'later', 0);
  }
  return { times, sides };
}

/**
 * The `tag_killed` triggers that could never fire, or would fire early. The trigger reads the tag as it stands when evaluated, so
 * a tag carried by a placement there at the start AND by one that arrives later (a wave, a `spawn`, a `reinforce`) fires once the
 * first batch is dead, before the later one exists; and a tag spanning sides mixes a leader with someone else's men.
 */
export function tagKilledFailures(mission, file) {
  const out = [];
  const tags = unitTags(mission);
  for (const t of mission.triggers ?? []) {
    if (t.on?.kind !== 'tag_killed') continue;
    const head = `${file}: tag_killed trigger "${t.id ?? '(unnamed)'}" watches tag "${t.on.tag}"`;
    if (!tags.has(t.on.tag)) {
      out.push(`${head}, which no placement declares`);
      continue;
    }
    const use = tagKilledUse(mission, t.on.tag);
    if (use.times.size > 1) {
      out.push(`${head}, carried both by placements present at the start and by ones that arrive later -- it would fire before the later ones exist`);
    }
    if (use.sides.size > 1) out.push(`${head}, carried on more than one side (${[...use.sides].sort().join(', ')})`);
  }
  return out;
}

/**
 * GH-3015: `tag_identified` and `group_down` triggers that could never fire. An identification is the player's side seeing an ENEMY
 * unit, so a tag no enemy placement carries (only the player's own, or civilians') waits for ever, as does a tag nothing declares.
 */
export function tagIdentifiedFailures(mission, file) {
  const out = [];
  const tags = unitTags(mission);
  for (const t of mission.triggers ?? []) {
    if (t.on?.kind !== 'tag_identified') continue;
    const head = `${file}: tag_identified trigger "${t.id ?? '(unnamed)'}" watches tag "${t.on.tag}"`;
    if (!tags.has(t.on.tag)) out.push(`${head}, which no placement declares`);
    else if (!tagKilledUse(mission, t.on.tag).sides.has(1)) out.push(`${head}, which no enemy placement carries -- only an enemy can be identified`);
  }
  return out;
}

/**
 * GH-3015: a `group_down` trigger watches a group no placement declares, or one none of whose unit types can go down wounded. A man
 * goes down wounded only from a type with `hull.wounds` (GH-707): a group of vehicles never fires it. `canWound(unitId)` says
 * whether a type carries them.
 */
export function groupDownFailures(mission, file, canWound) {
  const out = [];
  const members = new Map(); // group -> the unit ids placed in it
  for (const p of unitPlacements(mission)) {
    if (p.group) members.set(p.group, [...(members.get(p.group) ?? []), p.unit]);
  }
  for (const t of mission.triggers ?? []) {
    if (t.on?.kind !== 'group_down') continue;
    const head = `${file}: group_down trigger "${t.id ?? '(unnamed)'}" watches group "${t.on.group}"`;
    if (!members.has(t.on.group)) out.push(`${head}, which no placement declares`);
    else if (!members.get(t.on.group).some(canWound)) out.push(`${head}, none of whose unit types can go down wounded (no hull.wounds)`);
  }
  return out;
}

/** A mission that declares it consumes or produces `intel.marked_positions` but tags nothing is a no-op: the requirement reads a
 *  list that can never match anything it places. Invisible in play, which is the failure the carry-over spine exists to remove. */
export function intelTagFailures(mission, file) {
  const key = 'intel.marked_positions';
  const declares = [...(mission.ledger?.requires ?? []), ...(mission.ledger?.produces ?? [])].includes(key);
  if (!declares || markableTags(mission).size > 0) return [];
  return [`${file}: declares ${key} in its ledger contract but no placement or device carries a "tag" — nothing can be marked or matched`];
}
