// The distinctness check (GH-382, docs/campaign/ground-ladder.md section 9): two missions of
// a campaign must not be played on the same ground.
//
// WHY FEATURE IDENTITY AND NOT RAW. Raw identity (the share of all 2,304 tiles that match,
// position for position) is dominated by open ground: `marj_perimeter` and `tutorial_ground`
// read 87% raw and nobody would call them the same map. Feature identity counts only the
// tiles where EITHER map is not open `.`, and puts the same pair at 16% or below. The
// highest figure between two maps of different towns on main is 16%; every repeated pair
// sat at 70% or above. 35% is twice the worst honest pair and half the best repeated one.
//
// ALL EIGHT ORIENTATIONS. A mirrored or rotated copy of a map reads 0% position for
// position, so each pair is compared under the 4 rotations x mirror and the MOST similar
// orientation is the one that counts.
//
// ELEVATION. Where both maps carry a grid, a pair whose grids sit within one level of each
// other on more than 80% of the tiles where EITHER grid is non-zero, in ANY orientation, fails
// too: a flat copy of a relief map would otherwise read as different ground. Counting the flat
// tiles was the original rule and it was wrong the moment a sparse relief (one crest on a
// mostly flat map, GH-161) arrived: a grid that is 98% zeros "matched" every other sparse grid
// at 92-98% on the zeros alone, though their crests stood in different places. The same
// reasoning as the feature metric above, which already skips the tiles both maps leave open.
// Measured on main before this landed: the most alike elevation grids of two DIFFERENT towns
// were 67.8% (`qarn_hadid` / `umm_zeitoun_*`) over all tiles. Under the non-zero rule (GH-161) the
// most alike pair of different campaign missions reads about 77%, then 76.8%, 76.3%, 74.2% and
// 73.7%: the 80% gate still separates them, with a margin of 3 points, not 12.
// Two grids that are zero everywhere have nothing to tell them apart and read 100%, as before.
// A map with NO grid is flat by omission and is not compared.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..', '..');
const read = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

export const FEATURE_GATE = 0.35;
export const ELEVATION_WITHIN = 0.8;

export interface GridMap {
  id: string;
  width: number;
  height: number;
  rows: readonly string[];
  elevation?: readonly string[];
}

export interface CampaignMission {
  mission: string;
  town: string;
  map: string;
}

/** Every mission `world.json` lists, in campaign order, with the map file it plays on. */
export function campaignMissions(): CampaignMission[] {
  const world = read('data/campaign/world.json') as {
    regions: { towns: { id: string; missions: string[] }[] }[];
  };
  const out: CampaignMission[] = [];
  for (const r of world.regions)
    for (const t of r.towns)
      for (const m of t.missions) {
        const mi = read(`data/missions/${m}.json`) as { map: { file: string } };
        out.push({ mission: m, town: t.id, map: mi.map.file });
      }
  return out;
}

export function loadMap(id: string): GridMap {
  return read(`data/maps/${id}.json`) as GridMap;
}

type Grid = string[][];

/** The eight dihedral images of a rectangular grid. A 90 degree turn swaps width and height. */
export function orientations<T>(g: readonly (readonly T[])[]): T[][][] {
  const rot = (a: readonly (readonly T[])[]): T[][] => {
    const h = a.length;
    const w = a[0].length;
    const out: T[][] = [];
    for (let x = 0; x < w; x++) {
      const row: T[] = [];
      for (let y = h - 1; y >= 0; y--) row.push(a[y][x]);
      out.push(row);
    }
    return out;
  };
  const mirror = (a: readonly (readonly T[])[]): T[][] => a.map((r) => [...r].reverse());
  const out: T[][][] = [];
  let cur: T[][] = g.map((r) => [...r]);
  for (let i = 0; i < 4; i++) {
    out.push(cur);
    out.push(mirror(cur));
    cur = rot(cur);
  }
  return out;
}

const grid = (rows: readonly string[]): Grid => rows.map((r) => [...r]);

export interface Comparison {
  /** Share of tiles identical over tiles where either map is not open `.`, in the most similar orientation. */
  feature: number;
  /** Share of ALL tiles identical, in the same orientation (reported, never gated). */
  raw: number;
  /** Which of the eight orientations gave `feature` (0 = as authored). */
  orientation: number;
  /** Largest share, over all eight orientations, of tiles within one level among the tiles where either grid is non-zero; null if either map has no grid. */
  elevationWithin: number | null;
}

export function compare(a: GridMap, b: GridMap): Comparison {
  const A = orientations(grid(a.rows));
  const B0 = grid(b.rows);
  const Ae = a.elevation ? orientations(grid(a.elevation)) : null;
  const be = b.elevation ? grid(b.elevation) : null;
  let best: Comparison = { feature: -1, raw: 0, orientation: -1, elevationWithin: null };
  let bestWithin: number | null = null;
  for (let o = 0; o < A.length; o++) {
    const ga = A[o];
    if (ga.length !== B0.length || ga[0].length !== B0[0].length) continue;
    let same = 0;
    let feat = 0;
    let featSame = 0;
    for (let y = 0; y < ga.length; y++)
      for (let x = 0; x < ga[0].length; x++) {
        const p = ga[y][x];
        const q = B0[y][x];
        if (p === q) same++;
        if (p !== '.' || q !== '.') {
          feat++;
          if (p === q) featSame++;
        }
      }
    const feature = feat === 0 ? 1 : featSame / feat;
    let within: number | null = null;
    if (Ae && be) {
      let ok = 0;
      let relief = 0;
      for (let y = 0; y < ga.length; y++)
        for (let x = 0; x < ga[0].length; x++) {
          const p = Number(Ae[o][y][x]);
          const q = Number(be[y][x]);
          if (p === 0 && q === 0) continue;
          relief++;
          if (Math.abs(p - q) <= 1) ok++;
        }
      within = relief === 0 ? 1 : ok / relief;
    }
    if (within !== null) bestWithin = Math.max(bestWithin ?? 0, within);
    if (feature > best.feature) {
      best = { feature, raw: same / (ga.length * ga[0].length), orientation: o, elevationWithin: null };
    }
  }
  if (best.orientation < 0) return { feature: 0, raw: 0, orientation: -1, elevationWithin: null };
  return { ...best, elevationWithin: bestWithin };
}

export function tooAlike(c: Comparison): boolean {
  if (c.feature > FEATURE_GATE) return true;
  return c.elevationWithin !== null && c.elevationWithin > ELEVATION_WITHIN;
}

export interface PairRow {
  a: CampaignMission;
  b: CampaignMission;
  cmp: Comparison;
  /** Too alike AND not a named exception: the gate's verdict. */
  fails: boolean;
  /** Too alike and excused by a `NAMED_EXCEPTIONS` entry (reported by the demotion assertion, never by `report`). */
  excused: boolean;
}

/** Every pair of distinct missions (a mission pair on one shared file compares a map with itself: 100%). */
export function allPairs(missions: readonly CampaignMission[], load: (id: string) => GridMap = loadMap): PairRow[] {
  const cache = new Map<string, GridMap>();
  const get = (id: string): GridMap => {
    let m = cache.get(id);
    if (!m) cache.set(id, (m = load(id)));
    return m;
  };
  const rows: PairRow[] = [];
  for (let i = 0; i < missions.length; i++)
    for (let j = i + 1; j < missions.length; j++) {
      const cmp = compare(get(missions[i].map), get(missions[j].map));
      const alike = tooAlike(cmp);
      const excused = alike && isNamedException(missions[i].mission, missions[j].mission);
      rows.push({ a: missions[i], b: missions[j], cmp, fails: alike && !excused, excused });
    }
  return rows;
}

/**
 * A NAMED exception to the gate (the lead's ruling of 17 Nov 2026, on PR 1569): a short list of mission pairs that may share one
 * ground, each with its reason. It is not a way to excuse a copy: every other pair, including every other pair inside a town, still
 * fails. The list is closed (a pair is excused only when BOTH ids are named in one entry), and it carries a demotion assertion
 * (`map_distinctness.test.ts`): an entry whose pair no longer reads as alike, or whose mission no longer exists, goes red, so the
 * exception is deleted the day the maps diverge.
 *
 * GH-382 once had an allowlist (`PENDING_ARCS`, a same-town pair excused while its town's rebuild stood); it was deleted with the
 * last arc rebuilt. This is a different thing: a design decision, named, with its source.
 */
export interface NamedException {
  /** The mission ids that may share ground, pairwise (every pair among them is excused). */
  missions: readonly string[];
  reason: string;
}
export const NAMED_EXCEPTIONS: readonly NamedException[] = [
  {
    missions: ['bir_tarsha_1_recon', 'bir_tarsha_2_foothold', 'bir_tarsha_3_clearance'],
    reason: 'one town, three battles: the Gate is one place seen three times, each time with a few rows changed (docs/campaign/bir_tarsha/design.md section 3.2; the MDD, PR 1453)',
  },
  {
    missions: ['jurf_nadi_1_recon', 'jurf_nadi_2_foothold', 'jurf_nadi_3_clearance'],
    reason: 'one town, three battles: the camp quarter is one place seen three times, and with every work in the missions\' structures[] (never drawn in a grid) the three variants are the same rows, so they share ONE file, jurf_nadi (docs/campaign/jurf_nadi/level-script.md F-2, L-JN8; lead ruling 22 Nov 2026, X-5)',
  },
  {
    missions: ['bir_tarsha_4_clearance', 'bir_tarsha_5_subterranean'],
    reason: 'one strip, before and after: V is IV\'s ground with the works razed, a command post and the routes under it (docs/campaign/bir_tarsha/design.md section 3.3b; lead ruling 18 Nov 2026)',
  },
  {
    missions: ['mina_sahil_1_buildup', 'mina_sahil_2_clearance', 'mina_sahil_3_clearance', 'mina_sahil_4_clearance'],
    reason: 'one district, four days: the harbour district is walked three times before the Line is drawn on it, so II to IV are the base map of I with the band razed and a few rows changed (docs/campaign/mina_sahil/design.md LD-10 (a) and section 3; the lead\'s sign-off of 22 Nov 2026; the entry itself is for the lead to confirm on the PR)',
  },
];

export function isNamedException(a: string, b: string): boolean {
  return a !== b && NAMED_EXCEPTIONS.some((e) => e.missions.includes(a) && e.missions.includes(b));
}

export function report(rows: readonly PairRow[]): string {
  const lines: string[] = [];
  for (const r of rows.filter((x) => x.fails)) {
    const tag = 'FAIL   ';
    lines.push(
      `${tag} ${r.a.mission} (${r.a.map}) ~ ${r.b.mission} (${r.b.map}): feature ${(r.cmp.feature * 100).toFixed(0)}% ` +
        `raw ${(r.cmp.raw * 100).toFixed(0)}% orientation ${r.cmp.orientation}` +
        (r.cmp.elevationWithin !== null ? ` elev-within-1 ${(r.cmp.elevationWithin * 100).toFixed(0)}%` : '')
    );
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').slice(-1)[0])) {
  const rows = allPairs(campaignMissions());
  const worst = [...rows].sort((x, y) => y.cmp.feature - x.cmp.feature);
  console.log(report(rows) || '(no pair over the gate)');
  const cross = worst.filter((r) => r.a.town !== r.b.town).slice(0, 8);
  console.log('\nhighest feature identity between DIFFERENT towns:');
  for (const r of cross)
    console.log(
      `  ${(r.cmp.feature * 100).toFixed(0)}% (elev ${r.cmp.elevationWithin === null ? '-' : (r.cmp.elevationWithin * 100).toFixed(0) + '%'}) ${r.a.map} ~ ${r.b.map}`
    );
}
