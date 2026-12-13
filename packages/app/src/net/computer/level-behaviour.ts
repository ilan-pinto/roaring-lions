/**
 * GH-2059 (Multiplayer B2): how the computer seat PLAYS at each level, beside what it fields (`data/computer/levels.json`, GH-1389).
 *
 * A level is still a stated handicap on the force (the catalogue is closed and has no behaviour field: a ruling of the lead's, and the data gate
 * scans it for vision vocabulary). What the seat does with the force is the commander's options, chosen here by level id:
 *
 *   easy    no scout, no retreat, and the march walks at the enemy camp whatever it can see (`target: camp`);
 *   medium  one scout, no retreat, and the march goes where the contacts in sight are (`contacts`, the commander as it was);
 *   hard    one scout, retreat (a group worth less than the foe in its face walks home, regroups, goes out again), and the march takes the
 *           weakest contact in sight first (`weakest`).
 *
 * GH-1626: easy and medium also march as a GROUP (`group`): the fastest units of a force are held at home until the slowest could be on its way, so
 * the force arrives together. Without it a Sarim gun truck (2.0 tiles/s against the Kornet team's 0.7) razed a camp alone, 35 s into a Wadi Tarfan Large
 * camp room, at every level. Hard marches as it always did.
 *
 * Every one of them reads the same fog-honest `SideView` the commander always read: a level never sees more, it only decides differently. Absent a
 * level (the arena, the probes) the options are `{}`: today's commander, byte for byte. The sim never learns a level exists.
 */
import type { ComputerLevelId } from '@lions/data';
import type { CommanderOptions, MarchTarget } from './commander';

export interface LevelBehaviour {
  scout: boolean;
  retreat: boolean;
  target: MarchTarget;
  /** GH-1626: the march leaves as a group (the fast units hold at home until the slowest could be on its way, `CommanderOptions.group`). */
  group: boolean;
}

export const LEVEL_BEHAVIOUR: Readonly<Record<ComputerLevelId, LevelBehaviour>> = {
  easy: { scout: false, retreat: false, target: 'camp', group: true },
  medium: { scout: true, retreat: false, target: 'contacts', group: true },
  hard: { scout: true, retreat: true, target: 'weakest', group: false },
};

/** The commander's options for a level; `{}` (today's) for none. */
export function commanderOptionsOf(level: ComputerLevelId | undefined): CommanderOptions {
  if (level === undefined) return {};
  const b = LEVEL_BEHAVIOUR[level];
  return { scout: b.scout, retreat: b.retreat, target: b.target, group: b.group };
}
