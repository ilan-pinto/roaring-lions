// packages/app/src/ui/skirmish-model.ts
/**
 * GH-2058 (Multiplayer B1): what the main menu's Skirmish screen offers, as plain data. A skirmish is the offline computer match the
 * versus lobby already arms (`playComputer`, GH-1388), reached from the menu with no room and no network. Nothing here is a second
 * rule: the maps are the versus list the menu hands in, the pairings a map plays are `matchupAllowed`, and whether the commander
 * seats a cell is `computerSeatOpen`, the table the coverage probe writes. A cell the table does not list is shown, closed, with its
 * reason; it is never silently absent (a map missing from this list is the bug the test walks for).
 */
import { matchupAllowed, type Matchup } from '@lions/net';
import { computerSeatOpen } from '../net/computer/open-cells';

/** The pairings in the order the screen draws them: the two factions first, then the mirror. */
const MATCHUPS: readonly Matchup[] = ['kdf', 'sarim', 'mirror'];

export interface SkirmishOption {
  matchup: Matchup;
  /** The commander seats this ground and pairing (annihilation, the default mode). */
  open: boolean;
}

export interface SkirmishMap {
  id: string;
  label: string;
  /** Every pairing the ground plays, open or not: a faction ground has KDF and Sarim and the mirror, a mirror-only ground has the mirror. */
  options: SkirmishOption[];
}

/** One entry per map in `maps`, each with every pairing it plays. */
export function skirmishMaps(maps: readonly { id: string; label: string }[]): SkirmishMap[] {
  return maps.map((m) => ({
    id: m.id,
    label: m.label,
    options: MATCHUPS.filter((p) => matchupAllowed(p, m.id)).map((p) => ({ matchup: p, open: computerSeatOpen(m.id, p, null) })),
  }));
}
