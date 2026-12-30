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
 * GH-1626: every level also marches as a GROUP (`group`): the fast units are walked out at the slowest unit's pace, so the force arrives together. Without it
 * a Sarim gun truck (2.0 tiles/s against the Kornet team's 0.7) razed a camp alone, 35 s into a Wadi Tarfan Large camp room, at every level. The looser the
 * level, the further its fast units may lead (`groupSlack`), and Hard walks home only from a foe worth `retreatRatio` times it.
 *
 * GH-3296: in a flag room every level guards its flag, answers a raid on it and marches on the enemy flag ground. What differs is the raid (`flagRaid`):
 * Easy sends no raider, Hard sends one round the fight at once, Medium sends one round the fight from 255 s on the room clock (`flagRaidFromSeconds`:
 * 75 s after the bell of a flag room, half the play of a median room; a raider sent straight never arrived, one sent round at once won every game); and the guard
 * (`flagGuard`): Easy and Medium post their cheapest ground unit, which a raiding armed jeep can shoot off the flag, Hard its cheapest armoured one.
 *
 * The fog PR: Medium and Hard also REMEMBER where they last saw a contact, for `rememberSeconds` (`contact-memory.ts`). With nobody in sight they aim by what they
 * remember, each under its own rule, before they fall back to the enemy camp; without it the hill-following fog left Medium marching at the camp like Easy (Tel Marum,
 * 36 seeds: at the camp on 49% of its marches, was 14 to 17%). Easy remembers nothing, and Medium never knows more than Hard.
 *
 * Every one of them reads the same fog-honest `SideView` the commander always read: a level never sees more, it only decides differently. Absent a
 * level (the arena, the probes) the options are `{}`: today's commander, byte for byte. The sim never learns a level exists.
 */
import type { ComputerLevelId } from '@lions/data';
import type { CommanderOptions, FlagGuard, FlagRaid, MarchTarget } from './commander';

export interface LevelBehaviour {
  scout: boolean;
  retreat: boolean;
  target: MarchTarget;
  /** GH-1626: the march leaves as a group (the fast units are walked out at the slowest unit's pace, `CommanderOptions.group`). */
  group: boolean;
  /** `CommanderOptions.groupSlack`. */
  groupSlack: number;
  /** `CommanderOptions.retreatRatio`. */
  retreatRatio: number;
  /** GH-3296, a flag room only: the raid on the enemy flag (`CommanderOptions.flagRaid`). */
  flagRaid: FlagRaid;
  /** GH-3296, a flag room only: the room clock, in seconds, before which the raider is not sent (`CommanderOptions.flagRaidFromSeconds`). */
  flagRaidFromSeconds: number;
  /** GH-3296, a flag room only: the guard on the seat's own flag (`CommanderOptions.flagGuard`). */
  flagGuard: FlagGuard;
  /** `CommanderOptions.rememberSeconds`: how long the level remembers where it last saw a contact; 0 is no memory. */
  rememberSeconds: number;
}

export const LEVEL_BEHAVIOUR: Readonly<Record<ComputerLevelId, LevelBehaviour>> = {
  easy: { scout: false, retreat: false, target: 'camp', group: true, groupSlack: 1, retreatRatio: 1, flagRaid: 'none', flagRaidFromSeconds: 0, flagGuard: 'cheapest', rememberSeconds: 0 },
  medium: { scout: true, retreat: false, target: 'contacts', group: true, groupSlack: 1.15, retreatRatio: 1, flagRaid: 'round', flagRaidFromSeconds: 255, flagGuard: 'cheapest', rememberSeconds: 60 },
  hard: { scout: true, retreat: true, target: 'weakest', group: true, groupSlack: 1.5, retreatRatio: 3, flagRaid: 'round', flagRaidFromSeconds: 0, flagGuard: 'armoured', rememberSeconds: 60 },
};

/** The commander's options for a level; `{}` (today's) for none. */
export function commanderOptionsOf(level: ComputerLevelId | undefined): CommanderOptions {
  if (level === undefined) return {};
  const b = LEVEL_BEHAVIOUR[level];
  return { scout: b.scout, retreat: b.retreat, target: b.target, group: b.group, groupSlack: b.groupSlack, retreatRatio: b.retreatRatio, flagRaid: b.flagRaid, flagRaidFromSeconds: b.flagRaidFromSeconds, flagGuard: b.flagGuard, rememberSeconds: b.rememberSeconds };
}
