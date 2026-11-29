/**
 * GH-1360 S4: the ground a versus end's starting layout must leave empty. A room's win modes and its economy keep ground that no unit
 * may stand on at tick 0 (a seat standing on a scoring ground holds it from the first tick and is paid for it; a unit on a flag ground
 * starts a raid's hold or spoils the other's; a camp's footprint is where a structure stands): `tools/src/validate_versus_modes.test.ts`
 * and `validate_versus_rules.test.ts` hold the shipped forces to it. The assembly layout puts bodies on rows, not on the table's offsets, so
 * it is told which tiles to keep clear, for EVERY mode a map's files carry (the room does not know at spawn which one is played, and
 * a mirror room offers them all).
 *
 * `reservedTiles` returns tile indices (`y * width + x`): the rules file's two economy camps and, unless `economy` (a KDF-v-Sarim room with no win
 * mode, which plays none), the mode file's camps, flag grounds and scoring (points) grounds. Pure data, no sim.
 */
import { versusModes, versusRules } from '@lions/data';

type Rect = readonly [number, number, number, number];

/** Every tile (y * width + x) a unit of a versus end must not start on, on `mapId`, from its rules file and its mode file. `zones` is the map's named rectangles. */
export function reservedTiles(mapId: string, width: number, height: number, zones: Readonly<Record<string, readonly number[]>>, economy = false): ReadonlySet<number> {
  const rects: Rect[] = [];
  const add = (at: readonly number[], size: readonly number[]): void => {
    rects.push([at[0], at[1], size[0], size[1]]);
  };
  const rules = (versusRules as Readonly<Record<string, (typeof versusRules)[string] | undefined>>)[mapId];
  if (rules !== undefined) for (const end of ['friendly', 'hostile'] as const) add(rules.ends[end].camp.at, rules.ends[end].camp.size);
  // An ECONOMY room (KDF v Sarim, no win mode) plays no win mode: its income zones are the same ground as a points mode's, and the first tick's holders there are
  // part of how it opens (`tools/src/net/view.test.ts` reads the Sarim end holding its own bluff), so only its camps are kept clear.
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
