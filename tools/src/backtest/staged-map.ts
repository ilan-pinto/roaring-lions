// GH-2358: play a STAGED large map (docs/campaign/staged_maps/<dir>) through the probes without offering it. The staged map's
// own `id` is the shipped id (`milh_flats_l`), so the seat table, the cap and the camps all key on it: registering is replacing
// the shipped entry of `maps`, `versusRules` and `versusModes` IN MEMORY for this process. Nothing is written. Probe-only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versusModes, versusRules } from '@lions/data';
import { maps } from '@lions/data/content';

/** The staged specs this knows: directory, and the two lane markers (tile indices, an exact half-turn pair on a 96-tile map: a + b = 95) it adds, because the staged map names fords as ZONES, not markers. */
export const STAGED: Readonly<Record<string, { dir: string; lanes: Readonly<Record<string, readonly [number, number]>> }>> = {
  // ford_nw is the zone [32,29,4,4] and ford_se [60,63,4,4]: the tile at each zone's centre, (33,30) and (62,65), is the half-turn pair.
  milh_flats_l_redo: { dir: 'milh_flats_l_redo', lanes: { lane_nw: [33, 30], lane_se: [62, 65] } },
  // The staged Rujm redo keeps the shipped id `rujm_sawda` and the shipped `ford_ne` / `ford_sw` markers, so it adds none.
  rujm_sawda_redo: { dir: 'rujm_sawda_redo', lanes: {} },
};

export interface Registered {
  /** The shipped id the staged map now answers to. */
  id: string;
  /** Puts the shipped `maps`, `versusRules` and `versusModes` entries back (or removes one that was absent). */
  restore: () => void;
}

export function registerStaged(id: string): Registered {
  const spec = STAGED[id];
  if (spec === undefined) throw new Error(`--staged: no staged map "${id}" (${Object.keys(STAGED).join(', ')})`);
  const root = join(fileURLToPath(new URL('../../..', import.meta.url)), 'docs', 'campaign', 'staged_maps', spec.dir);
  const read = (f: string): Record<string, unknown> => JSON.parse(readFileSync(join(root, f), 'utf8')) as Record<string, unknown>;
  const map = read('map.json') as { id: string; markers: Record<string, readonly [number, number]> };
  map.markers = { ...map.markers, ...spec.lanes };
  const tables = [maps, versusRules, versusModes].map((t) => t as unknown as Record<string, unknown>);
  const had = tables.map((t) => Object.hasOwn(t, map.id));
  const before = tables.map((t) => t[map.id]);
  tables[0][map.id] = map;
  tables[1][map.id] = read('versus.json');
  tables[2][map.id] = read('modes.json');
  const restore = (): void => {
    tables.forEach((t, k) => {
      if (had[k]) t[map.id] = before[k];
      else delete t[map.id];
    });
  };
  return { id: map.id, restore };
}
