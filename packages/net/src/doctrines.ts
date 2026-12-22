// The doctrine picks a versus config may carry (GH-1383 slice 3, GH-3050; design
// docs/superpowers/specs/2026-11-17-doctrines-design.md §2.6).
//
// `@lions/net` imports sim and nothing of `@lions/data`, and the Worker imports net but not data, so the ids a seat may
// hold are a TWIN table here, as `KIT_TRACKS` is. `tools/src/validate_doctrine.test.ts` pins it to `@lions/data`'s
// `doctrinePicks` both ways: a pick file added without a line here, or a line with no file, fails there.
import type { Faction } from './config';

/** Whether a room may carry a doctrine pick at all. FALSE until the lead opens it (the lead's ruling, GH-3050): while false
 *  no config may carry the field (`validateConfig` refuses it, so a stale or forged one fails loudly, as a build mismatch
 *  does), the Worker mints none and refuses a lobby `doctrine`, and no screen offers one. */
export const DOCTRINES_OPEN = false;

/** The ids a seat of each faction may pick: `data/doctrines/picks/<id>.json`, grouped by `extends`. Order is the files'. */
export const DOCTRINE_IDS: Readonly<Record<Faction, readonly string[]>> = Object.freeze({
  kdf: Object.freeze(['kdf_airmobile', 'kdf_armour', 'kdf_urban']),
  sarim: Object.freeze(['sarim_militia', 'sarim_raid', 'sarim_standoff']),
});

/** The longest pick id a lobby message may carry: every shipped id is well under it, and a longer string is no pick. */
export const DOCTRINE_ID_MAX_CHARS = 48;

/** Whether `id` is a pick a seat of `faction` may hold. `includes` over a frozen array, never a key lookup, so `__proto__`,
 *  `constructor` and `prototype` are no pick, and neither is another faction's id. */
export function isDoctrineId(faction: Faction, id: unknown): id is string {
  return typeof id === 'string' && DOCTRINE_IDS[faction].includes(id);
}

/** The pick a room's seat carries, or null: the field read from a seat of a config or of the room's own claim. */
export function doctrineOfSeat(seat: { readonly doctrine?: string }): string | null {
  return seat.doctrine === undefined ? null : seat.doctrine;
}

/** A pick for a computer seat, from the room's seed (the lead's rule 3, GH-3050). Integer arithmetic only, and the seat
 *  index keeps the two computer seats of a bot-v-bot room from always choosing alike. The same seed and seat always
 *  gives the same pick, so a revived room mints what it minted before. */
export function botDoctrine(faction: Faction, seed: number, seat: 0 | 1): string {
  const ids = DOCTRINE_IDS[faction];
  const mixed = Math.imul((seed | 0) ^ Math.imul(seat + 1, 0x9e3779b1), 0x85ebca6b) >>> 0;
  return ids[(mixed >>> 16) % ids.length];
}
