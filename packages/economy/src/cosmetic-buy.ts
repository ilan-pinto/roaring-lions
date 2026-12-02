/**
 * The spend rule for a cosmetic from the shelf (GH-1416 C3c, lead rulings of 27 and 28 Nov: D-C1).
 *
 * **A shelf item is bought with PAID Roar coins only.** Free coins, the ones a player earns in play, never buy a cosmetic and never count towards one:
 * `buyUnitWithCoins` spends free first and then paid (G-M2), and a cosmetic must not, so this is its own function and does not go through that spend.
 * It touches nothing else. The brigade credits, `earned_total` and `creditsFor` are not arguments and not results, so a cosmetic can neither buy
 * credits nor move them (guard C6), and no cosmetic id leaves this module for the sim (guards C2, C3).
 *
 * It is a PURE rule and nothing calls it yet. The shelf is closed (`PURCHASES_OPEN` is false, guard C10): while it is, every call refuses `closed`, and
 * `migrateRoar` clamps the paid balance to 0 anyway (G-M1), so nothing here can succeed in a shipped build. `open` is a parameter only so a test can
 * exercise the rest of the rule; a caller never passes it. The first caller is the server's purchase route (ST6 and ST7: the server holds the ledger
 * before purchases open, GH-205), which writes the new coin split and the owned list in ONE wallet row at a revision, with its journal line.
 */
import { cosmetics } from '@lions/data';
import { MAX_COINS, PURCHASES_OPEN, type CoinSplit } from './wallet';

/** Why a purchase was refused, in the order the rule checks. */
export type CosmeticRefusal = 'closed' | 'price' | 'unknown' | 'owned' | 'short';

/** What a member holds that this rule reads: the two coin balances and the cosmetic ids they own. */
export interface CosmeticHeld {
  readonly coins: CoinSplit;
  readonly cosmetics: readonly string[];
}

export type CosmeticBuy =
  | { readonly ok: true; readonly coins: CoinSplit; readonly cosmetics: readonly string[]; readonly spent: CoinSplit }
  | { readonly ok: false; readonly reason: CosmeticRefusal };

const isPrice = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_COINS;

/**
 * Buys `cosmeticId` for `price` paid coins. Refuses, never throws, and never mutates `held`:
 * `closed` while the shelf is closed; `price` for a price that is not a whole number of coins from 1 to the cap; `unknown` for an id the catalogue does not
 * hold; `owned` for one already held; `short` when the PAID balance is below the price, however many free coins the member has.
 * On success only `coins.paid` falls (`spent.free` is 0 always) and the id joins the owned list, sorted.
 */
export function buyCosmetic(held: CosmeticHeld, cosmeticId: string, price: number, open: boolean = PURCHASES_OPEN): CosmeticBuy {
  if (!open) return { ok: false, reason: 'closed' };
  if (!isPrice(price)) return { ok: false, reason: 'price' };
  if (!cosmetics.some((c) => c.id === cosmeticId)) return { ok: false, reason: 'unknown' };
  if (held.cosmetics.includes(cosmeticId)) return { ok: false, reason: 'owned' };
  if (held.coins.paid < price) return { ok: false, reason: 'short' };
  return {
    ok: true,
    coins: { free: held.coins.free, paid: held.coins.paid - price },
    cosmetics: [...held.cosmetics, cosmeticId].sort(),
    spent: { free: 0, paid: price },
  };
}
