/**
 * GH-1704: the structure types that author a `garrison_floor_share` (`data/structures.json`, presentation only), as the renderer's
 * `garrisonFloorShares` option. Built here because `@lions/render` imports no `@lions/data` and `@lions/sim` does not carry the field.
 * Only a finite share in (0, 1) is handed over; the schema holds the same bounds, so a bad value never reaches the renderer from shipped data.
 */
export function garrisonFloorSharesOf(types: Readonly<Record<string, object | undefined>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, t] of Object.entries(types)) {
    const share = (t as { garrison_floor_share?: unknown } | undefined)?.garrison_floor_share;
    if (typeof share === 'number' && Number.isFinite(share) && share > 0 && share < 1) out[id] = share;
  }
  return out;
}
