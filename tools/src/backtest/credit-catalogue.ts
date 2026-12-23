/**
 * The credits it takes to buy everything the Stores sell: each unit's price and every tier of its upgrades. The playtest
 * prints it. `listedUnit` decides what is on sale, so the field commanders are out while `OFFICERS_OPEN` is false (GH-298).
 */
import { OFFICERS_OPEN, listedUnit, units } from '@lions/data';

interface PricedUnit {
  readonly faction: string;
  readonly role: string;
  readonly unlock?: { readonly price?: number };
  readonly upgrades?: Readonly<Record<string, { readonly tiers?: readonly { readonly price?: number }[] }>>;
}

export function creditCatalogue(of: Readonly<Record<string, unknown>> = units, open: boolean = OFFICERS_OPEN): number {
  let credits = 0;
  for (const u of Object.values(of) as PricedUnit[]) {
    if (!listedUnit(u, open)) continue;
    credits += u.unlock?.price ?? 0;
    for (const track of Object.values(u.upgrades ?? {})) for (const tier of track.tiers ?? []) credits += tier.price ?? 0;
  }
  return credits;
}
