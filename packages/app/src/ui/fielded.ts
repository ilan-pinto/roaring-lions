// Which units a player can meet or buy (GH-2802): named anywhere in a mission, on a doctrine's menu, or added by a
// pick. A unit in the data and nowhere else is not named to a player. Pure and import-free, because the Stores panel
// and the "Hurt by" table's generator (tools/src/store/threat-table.ts) both ask it.

export interface FieldingSources {
  /** Mission JSON, read whole: a force, a wave, a trigger and a passenger list all count, and so would a new one. */
  readonly missions: readonly unknown[];
  readonly menus: readonly { readonly menu?: readonly string[] }[];
  readonly picks: readonly { readonly ops?: readonly { readonly op: string; readonly units?: readonly string[] }[] }[];
}

/** Every string that fields something. Intersect it with unit ids: it also holds mission text, which no id matches. */
export function fieldedIds({ missions, menus, picks }: FieldingSources): ReadonlySet<string> {
  const out = new Set<string>();
  const read = (v: unknown): void => {
    if (typeof v === 'string') out.add(v);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(read);
  };
  read(missions);
  for (const d of menus) for (const id of d.menu ?? []) out.add(id);
  // Only an addition fields a unit: a price or a removal names one without putting it in play.
  for (const p of picks) for (const o of p.ops ?? []) if (o.op === 'menu_add') for (const id of o.units ?? []) out.add(id);
  return out;
}
