/**
 * GH-2362 (the lead's ruling of 15 Dec 2026, option B): the Store specials a player owns join THEIR camp menu in an offline
 * skirmish against the computer, and nowhere else. Rooms with a friend and versus keep the GH-2045 standard kit.
 *
 * - `STORE_SPECIAL_IDS`: what a Store special is, from the data: a KDF unit whose gate is bought-only (`isBoughtOnly`), the
 *   test the Stores' "Special forces" shelf uses (`specialForces`). In `units` order.
 * - `ownedOfflineSpecials`: what `offlineConfig` writes on the human seat's `unlocks`, from the account's bought units
 *   (`main.ts` reads `accountState()`, the single-player view: earned or bought with coins). The wallet never reaches this
 *   folder (`roar_fence.test.ts`); only a list of ids does.
 * - `offlineSpecialsBySide`: what the WORLD fields, read back from the config alone and cleaned again against the data, so a
 *   stored config or a replay rebuilds the same world and a hand-edited one cannot field more. THE ROOM GUARD, the app's
 *   half: `[]` on both sides unless `@lions/net`'s `offlineSpecialsAllowed` passes the seat (an offline code, a human KDF seat
 *   against a bot, an economy match). A room's code is never the offline one, so no room fields a special, whatever its
 *   config carries.
 *
 * The sim learns none of this: it is handed unit types (`addUnitType`) and a runtime whose menu is longer.
 */
import { units } from '@lions/data';
import { offlineSpecialsAllowed, type MatchConfig } from '@lions/net';
import { isBoughtOnly } from '@lions/sim';

type ShippedUnit = (typeof units)[keyof typeof units];

/** The unit's authored `unlock`, read by `isBoughtOnly`. Mapped here rather than through `kdfUnlockGate`: that lives in
 *  `@lions/economy`, and this file is in the match world's import closure, which CI's held-out and sim jobs are scoped by
 *  (`tools/src/ci/scoped-paths.test.ts`). `offline-specials.test.ts` holds the two to the same answer. */
function boughtOnly(u: ShippedUnit): boolean {
  if (!('unlock' in u)) return false;
  const gate = u.unlock as { roe_rating_min?: number; stars_min?: number; after_mission?: string; price?: number };
  return isBoughtOnly({ roeMin: gate.roe_rating_min, starsMin: gate.stars_min, afterMission: gate.after_mission, price: gate.price });
}

/** Every Store special, in `units` order: the order a world registers them and lists them on the menu. */
export const STORE_SPECIAL_IDS: readonly string[] = (Object.values(units) as ShippedUnit[])
  .filter((u) => u.faction === 'kdf' && boughtOnly(u))
  .map((u) => u.id);

/** The Store specials among `bought` (the account's bought units), in `units` order. */
export function ownedOfflineSpecials(bought: Iterable<string>): string[] {
  const owned = new Set(bought);
  return STORE_SPECIAL_IDS.filter((id) => owned.has(id));
}

/** Each SIDE's Store specials as the world fields them (see the header). Both `[]` in every room. */
export function offlineSpecialsBySide(config: MatchConfig): readonly [readonly string[], readonly string[]] {
  const out: [string[], string[]] = [[], []];
  for (const seat of config.seats) {
    if (!Array.isArray(seat.unlocks) || seat.unlocks.length === 0 || !offlineSpecialsAllowed(config, seat)) continue;
    const claimed = new Set<unknown>(seat.unlocks);
    out[seat.side] = STORE_SPECIAL_IDS.filter((id) => claimed.has(id));
  }
  return out;
}
