/**
 * What a member owns from the cosmetics shelf (GH-1416 C3b). One column, `wallet.cosmetics` (0006_cosmetics.sql): a JSON array of cosmetic ids.
 * Read-only here: nothing grants one yet (the shelf is closed; C3c is the purchase, and it writes the column in the same batch as the coin spend).
 * The column is DATA the server trusts, so it is read defensively: anything that is not a JSON array of well-formed ids is an empty set, never an error,
 * and a duplicate or an id the catalogue no longer holds is harmless (it unlocks nothing the resolver does not know).
 */
const ID = /^[a-z][a-z0-9_]{0,47}$/;

/** The owned ids, sorted and de-duplicated. Never throws. */
export function parseOwned(stored: string | null | undefined): string[] {
  if (typeof stored !== 'string') return [];
  try {
    const v: unknown = JSON.parse(stored);
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((x): x is string => typeof x === 'string' && ID.test(x)))].sort();
  } catch {
    return [];
  }
}

export const ownsCosmetic = (owned: readonly string[], id: string): boolean => owned.includes(id);
