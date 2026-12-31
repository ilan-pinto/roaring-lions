// packages/app/src/ui/skirmish-specials-model.ts
/**
 * GH-3350 (slice S2 of GH-3345; the lead's ruling of 29 Dec 2026, "Yes, swap them"): what a setup screen offers of the Store
 * specials a player owns, for a match against the computer, as plain data. Both doors read it: the Skirmish screen and the versus
 * screen's "Play a computer commander".
 *
 * This is what the screen SAYS; it decides nothing. What a match fields is decided where it always was: `offlineConfig` writes the
 * camp menu (`offlineSpecialsAllowed`, GH-2362) or the swaps (`offlineSwapsAllowed`, `swapsRefusal`, GH-3349) from the request, and the
 * world reads them back from the config. `skirmish-specials-model.test.ts` holds the two together: for every kind the computer
 * plays, what this file says is what that config carries.
 *
 * - `menu`: KDF against Sarim, to annihilation. The match has a camp; every owned special the player ticks joins its menu.
 * - `swap`: any other match with the player on KDF. No camp; each ticked special with a partner takes that standard unit's place
 *   (`data/computer/swaps.json`), and one with no partner stays home.
 * - `standard`: the player is Sarim. Every Store special is KDF, so there is nothing to field.
 */
import type { Matchup, WinMode } from '@lions/net';
import { STORE_SPECIAL_IDS } from '../net/offline-specials';
import { SWAP_PAIRS } from '../net/offline-swaps';

export type SpecialsWay = 'menu' | 'swap' | 'standard';

/** How owned specials reach a match of this pairing and goal (`winMode` null is annihilation, as on both screens). */
export function specialsWay(matchup: Matchup, winMode: WinMode | null): SpecialsWay {
  if (matchup === 'sarim') return 'standard';
  return matchup === 'kdf' && winMode === null ? 'menu' : 'swap';
}

export interface SpecialRow {
  /** The Store special. */
  id: string;
  /** The standard unit it takes the place of, or null where it joins the camp menu. */
  base: string | null;
}

export interface SpecialsOffer {
  way: SpecialsWay;
  /** The owned specials the player may tick, in the order the match fields them. */
  rows: SpecialRow[];
  /** Owned specials this match has no place for: no camp, and no standard unit to replace. */
  home: string[];
  /** What the computer fields: `same` in KDF against KDF (it makes the player's swaps), else its standard kit. */
  computer: 'same' | 'standard';
  /** The computer plays Sarim, which has no special: the player's are an advantage nothing answers. */
  easier: boolean;
}

const BASE_OF: ReadonlyMap<string, string> = new Map(SWAP_PAIRS);

/** What the screen offers of `owned` (the account's bought units; anything that is not a Store special is ignored). */
export function specialsOffer(matchup: Matchup, winMode: WinMode | null, owned: Iterable<string>): SpecialsOffer {
  const way = specialsWay(matchup, winMode);
  const has = new Set(owned);
  const mine = STORE_SPECIAL_IDS.filter((id) => has.has(id));
  const computer = matchup === 'mirror' ? 'same' : 'standard';
  if (way === 'standard') return { way, rows: [], home: [], computer, easier: false };
  if (way === 'menu') return { way, rows: mine.map((id) => ({ id, base: null })), home: [], computer, easier: mine.length > 0 };
  const rows = SWAP_PAIRS.filter(([special]) => has.has(special)).map(([id, base]) => ({ id, base }));
  return { way, rows, home: mine.filter((id) => !BASE_OF.has(id)), computer, easier: matchup === 'kdf' && rows.length > 0 };
}

/** The specials a request carries: the rows the player left ticked. `unticked` may name anything; only this offer's rows count. */
export function fieldedSpecials(offer: SpecialsOffer, unticked: ReadonlySet<string>): string[] {
  return offer.rows.map((r) => r.id).filter((id) => !unticked.has(id));
}
