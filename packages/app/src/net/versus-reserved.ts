/**
 * GH-1360 S4: the ground a versus end's starting layout must leave empty. A room's win modes and its economy keep ground that no unit
 * may stand on at tick 0 (a seat standing on a scoring ground holds it from the first tick and is paid for it; a unit on a flag ground
 * starts a raid's hold or spoils the other's; a camp's footprint is where a structure stands): `tools/src/validate_versus_modes.test.ts`
 * and `validate_versus_rules.test.ts` hold the shipped forces to it. The assembly layout puts bodies on rows, not on the table's offsets, so
 * it is told which tiles to keep clear, for EVERY mode a map's files carry (the room does not know at spawn which one is played, and
 * a mirror room offers them all).
 *
 * `reservedTiles` returns tile indices (`y * width + x`): the rules file's two camps and, for a win-mode room, the mode file's camps, flag grounds and
 * scoring (points) grounds; for an `economy` room (KDF v Sarim, no win mode, which plays none) the rules file's INCOME zones instead. A unit standing
 * on an income zone at tick 0 holds it from the first tick and is paid for it, so who opens holding income would otherwise depend on where the layout
 * dropped units rather than on the map (the review of PR 1893: the Sarim end's income fell 20 to 0 a minute on `wadi_tarfan` and rose 60 to 80 on
 * `tel_marum` under the first cut of this slice). Pure data, no sim.
 */
import { versusModes, versusRules } from '@lions/data';

type Rect = readonly [number, number, number, number];

/**
 * The rooms that keep the SPAWN TABLE's own offsets and are not laid out in the assembly (the lead's ruling on PR 1893: "Yes, exempt it"). On `tel_marum` the
 * assembly lays Sarim's 26-unit force out in a compressed row set where the table spread it down the lane, and KDF v Sarim there went from fair (21/27 and 25/23 at
 * 48 seeds) to 44/4 and 4/44, KDF 91.7% in both spawn orders. A lobby cell must not ship at 92%, so the cell keeps the table until Sarim's `tel_marum` table is
 * re-authored for the assembly (GH-1900); `tools/src/start_layout_s4.test.ts` holds the demotion check: when the assembly reads fair there, the entry fails and is deleted.
 * Keyed by map; the cell is a room of two different factions (either spawn order).
 */
export const TABLE_LAYOUT_EXEMPT: Readonly<Record<string, 'kdf_v_sarim'>> = { tel_marum: 'kdf_v_sarim' };

/**
 * What a room of `factions` on `map` (a parsed map) lays its ends out against: `reservedTiles` for it, or `null` for a room that keeps the table's offsets
 * (`TABLE_LAYOUT_EXEMPT`). The one call every caller that models a room makes, so none of them forgets it. A room of two factions is the economy room.
 */
export function roomReserved(map: { id: string; width: number; height: number; zones: Readonly<Record<string, readonly number[]>> }, factions: readonly [string, string]): ReadonlySet<number> | null {
  const economy = factions[0] !== factions[1];
  if (economy && Object.hasOwn(TABLE_LAYOUT_EXEMPT, map.id)) return null;
  return reservedTiles(map.id, map.width, map.height, map.zones, economy);
}

/** Every tile (y * width + x) a unit of a versus end must not start on, on `mapId`, from its rules file and its mode file. `zones` is the map's named rectangles. */
export function reservedTiles(mapId: string, width: number, height: number, zones: Readonly<Record<string, readonly number[]>>, economy = false): ReadonlySet<number> {
  const rects: Rect[] = [];
  const add = (at: readonly number[], size: readonly number[]): void => {
    rects.push([at[0], at[1], size[0], size[1]]);
  };
  const rules = (versusRules as Readonly<Record<string, (typeof versusRules)[string] | undefined>>)[mapId];
  if (rules !== undefined) for (const end of ['friendly', 'hostile'] as const) add(rules.ends[end].camp.at, rules.ends[end].camp.size);
  // An ECONOMY room plays no win mode: its scoring ground is the rules file's income zones, kept clear for the same reason a points mode's are.
  if (economy && rules !== undefined) {
    for (const z of rules.income_zones ?? []) {
      const r = zones[z.zone];
      if (r !== undefined) add([r[0], r[1]], [r[2], r[3]]);
    }
  }
  const modes = economy ? undefined : (versusModes as Readonly<Record<string, (typeof versusModes)[string] | undefined>>)[mapId];
  if (modes !== undefined) {
    for (const end of ['friendly', 'hostile'] as const) {
      const camp = modes.camps?.[end];
      if (camp !== undefined) add(camp.at, camp.size);
      const flag = modes.flags?.[end];
      if (flag !== undefined) add(flag.at, flag.size);
    }
    for (const z of modes.modes.points?.zones ?? []) {
      if (z.at !== undefined && z.size !== undefined) add(z.at, z.size);
      else {
        const r = zones[z.zone];
        if (r !== undefined) add([r[0], r[1]], [r[2], r[3]]);
      }
    }
  }
  const out = new Set<number>();
  for (const [x0, y0, w, h] of rects) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < width && y < height) out.add(y * width + x);
    }
  }
  return out;
}
