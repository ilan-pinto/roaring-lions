/**
 * GH-3349 (the lead's ruling of 29 Dec 2026 on GH-3345: "Yes, swap them"): in an offline match against the computer that has no
 * camp, a Store special the player owns takes the place of the standard unit it resembles. Eight pairs (`data/computer/swaps.json`).
 * In KDF against KDF the computer makes the same swaps, after its level has left its units at home. A match WITH a camp keeps the
 * camp menu (`offline-specials.ts`), and a room fields neither.
 *
 * - `SWAP_PAIRS`: the pairs a world may apply, from the data, in the file's order.
 * - `pickedOfflineSwaps`: what `offlineConfig` writes on the human seat's `swaps`: the specials the player owns AND picked.
 * - `swapsAfterLevel`: of those, the ones a seat can still make once its level's units are home; the computer's list in a mirror.
 * - `swapsRefusal`: THE ROOM GUARD, the app's half. `@lions/net`'s `offlineSwapsAllowed` says where a seat may swap at all; this adds
 *   what that package cannot know: a swap names a unit with a partner, the partner is still in that seat's force, and the
 *   computer's list is exactly the player's less the ones its level made impossible.
 * - `offlineSwapsBySide`: what the WORLD fields, read back from the config alone, so a stored config or a replay rebuilds the same
 *   world. It THROWS on a refused config: a swap is never quietly dropped, and never reaches a world it was refused for.
 *
 * The sim learns none of this: it is handed unit types (`addUnitType`) and a force whose members differ.
 */
import { skirmishSwaps } from '@lions/data';
import { offlineSwapsAllowed, type MatchConfig, type SeatConfig } from '@lions/net';
import { STORE_SPECIAL_IDS } from './offline-specials';
import { versusForceOf, type ForceSwap, type Withhold } from './versus-force';

/** Every pair a world may apply, in the data's order: a row whose special is not a Store special is not one (validate:data
 *  refuses such a row; this is the second lock). */
export const SWAP_PAIRS: readonly ForceSwap[] = skirmishSwaps.pairs.filter((p) => STORE_SPECIAL_IDS.includes(p.special)).map((p) => [p.special, p.base]);
const BASE_OF: ReadonlyMap<string, string> = new Map(SWAP_PAIRS);

/** The specials among `owned` (the account's bought units) that the player `picked` and that have a partner, in the data's order. */
export function pickedOfflineSwaps(owned: Iterable<string>, picked: Iterable<string>): string[] {
  const has = new Set(owned);
  const want = new Set(picked);
  return SWAP_PAIRS.map(([special]) => special).filter((id) => has.has(id) && want.has(id));
}

/** How many placements of each unit a KDF seat's force holds once `withhold` has left its units at home. */
function fieldedAfter(withhold: Withhold | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id] of versusForceOf('kdf', withhold)) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

/** Of `swaps`, the ones a KDF seat can still make with `withhold` applied: those whose partner has a placement left. The order is kept. */
export function swapsAfterLevel(swaps: readonly string[], withhold: Withhold | undefined): string[] {
  const left = fieldedAfter(withhold);
  return swaps.filter((id) => (left.get(BASE_OF.get(id) ?? '') ?? 0) > 0);
}

/** Why `config`'s swaps cannot be fielded, or `null` when they can (a config that carries none included). */
export function swapsRefusal(config: MatchConfig): string | null {
  const swapping = config.seats.filter((s) => s.swaps !== undefined);
  if (swapping.length === 0) return null;
  for (const seat of swapping) {
    const list: unknown = seat.swaps;
    if (!Array.isArray(list) || list.length === 0 || new Set(list).size !== list.length) return `seat ${seat.seat}: its swaps are not a list of distinct units`;
    if (!offlineSwapsAllowed(config, seat)) return `seat ${seat.seat}: a swap is only for a KDF seat in an offline match against the computer that has no camp`;
    const left = fieldedAfter(seat.withhold);
    for (const id of list as unknown[]) {
      const base = typeof id === 'string' ? BASE_OF.get(id) : undefined;
      if (base === undefined) return `seat ${seat.seat}: ${String(id)} has no partner to take the place of`;
      if ((left.get(base) ?? 0) === 0) return `seat ${seat.seat}: ${String(id)} takes the place of ${base}, which this seat left at home`;
    }
  }
  // KDF against KDF: the computer makes every swap the player does that its level left a partner for. It cannot make MORE: the net
  // rule holds its list inside the player's, and the loop above refused any whose partner is at home.
  const human = config.seats.find((s) => s.kind === 'human');
  const bot = config.seats.find((s) => s.kind === 'bot');
  if (human !== undefined && bot !== undefined && human.faction === 'kdf' && bot.faction === 'kdf') {
    const got = new Set(bot.swaps ?? []);
    if (swapsAfterLevel(human.swaps ?? [], bot.withhold).some((id) => !got.has(id))) return `seat ${bot.seat}: the computer makes the same swaps as the player, less those whose partner its level left at home`;
  }
  return null;
}

/** One seat's swaps as pairs, in the data's order whatever order the config lists them in. */
function pairsOf(seat: SeatConfig | undefined): readonly ForceSwap[] {
  const named = new Set(seat?.swaps ?? []);
  return named.size === 0 ? [] : SWAP_PAIRS.filter(([special]) => named.has(special));
}

/** Each SIDE's swaps as the world fields them (see the header). Both `[]` in every room; throws on a refused config. */
export function offlineSwapsBySide(config: MatchConfig): readonly [readonly ForceSwap[], readonly ForceSwap[]] {
  const why = swapsRefusal(config);
  if (why !== null) throw new Error(`offline swaps: ${why}`);
  const out: [readonly ForceSwap[], readonly ForceSwap[]] = [[], []];
  for (const seat of config.seats) out[seat.side] = pairsOf(seat);
  return out;
}
