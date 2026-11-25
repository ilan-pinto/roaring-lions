// The readability scorecard, "What can be seen" row (code factory design §9.7, step 12; ruling Q15: REPORT ONLY until its
// noise floors are measured). It reuses the existing instrument and its caps, never a copy of them:
//
//   campaign maps   `measureMap` (map_visibility.ts): the visible share of each map's fight tiles, against VISIBLE_FLOOR
//   versus maps     `measureVersus` against VERSUS_CAPS: whole map, seat corridor and each scoring zone (floors), and the
//                   building and house shares (ceilings)
//
// This module turns readings into rows and rows into a table. It is pure: the CLI (cli.ts) does the measuring. A row's
// margin is how far it sits inside its cap (negative = outside). Nothing here fails a build: a row outside its cap is
// REPORTED, never gated, and the campaign gate with its named exemptions stays in map_visibility.test.ts.

export type Direction = 'floor' | 'ceiling';

export interface Reading {
  map: string;
  kind: 'campaign' | 'versus';
  check: string;
  measured: number;
  cap: number;
  dir: Direction;
}

export interface Row extends Reading {
  /** measured - cap for a floor, cap - measured for a ceiling: negative means outside the cap. */
  margin: number;
  status: 'ok' | 'outside';
}

export function score(readings: readonly Reading[]): Row[] {
  return readings.map((r) => {
    const margin = r.dir === 'floor' ? r.measured - r.cap : r.cap - r.measured;
    return { ...r, margin, status: margin >= 0 ? 'ok' : 'outside' };
  });
}

/** A campaign map's one reading: the visible share of its fight tiles against the floor. */
export function campaignReadings(map: string, visible: number, floor: number): Reading[] {
  return [{ map, kind: 'campaign', check: 'fight visible', measured: visible, cap: floor, dir: 'floor' }];
}

export interface VersusCapsLike {
  wholeMap: number;
  corridorAndZones: number;
  maxBuiltShare: number;
  maxHouseShare: number;
}

/**
 * A versus map's readings, from `measureVersus`'s facts. A fact the instrument did not report is left out, never read
 * as zero, so a missing measurement cannot pass.
 */
export function versusReadings(map: string, facts: Readonly<Record<string, string | number>>, scoring: readonly string[], caps: VersusCapsLike): Reading[] {
  const out: Reading[] = [];
  const add = (key: string, check: string, cap: number, dir: Direction) => {
    const v = facts[key];
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ map, kind: 'versus', check, measured: v, cap, dir });
  };
  add('visible_whole_map', 'whole map visible', caps.wholeMap, 'floor');
  add('visible_corridor', 'seat corridor visible', caps.corridorAndZones, 'floor');
  for (const z of scoring) add(`visible_${z}`, `zone ${z} visible`, caps.corridorAndZones, 'floor');
  add('building_share', 'building share', caps.maxBuiltShare, 'ceiling');
  add('house_share', 'house share of buildings', caps.maxHouseShare, 'ceiling');
  return out;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pts = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`;

/** The report: a summary line, then the rows outside their caps first, then every row, tightest margin first. */
export function formatScorecard(rows: readonly Row[], notes: readonly string[] = []): string {
  const outside = rows.filter((r) => r.status === 'outside');
  const maps = new Set(rows.map((r) => r.map));
  const sorted = [...rows].sort((a, b) => a.margin - b.margin || a.map.localeCompare(b.map) || a.check.localeCompare(b.check));
  const lines = [
    '# Readability scorecard: what can be seen (REPORT ONLY)',
    '',
    `${rows.length} readings on ${maps.size} maps; ${outside.length} outside their cap. Nothing here is a gate (ruling Q15).`,
    '',
    '| Map | Kind | Check | Measured | Cap | Margin (points) | Status |',
    '|---|---|---|---|---|---|---|',
    ...sorted.map((r) => `| ${r.map} | ${r.kind} | ${r.check} | ${pct(r.measured)} | ${r.dir === 'floor' ? '>=' : '<='} ${pct(r.cap)} | ${pts(r.margin)} | ${r.status} |`),
  ];
  if (notes.length) lines.push('', '## Other findings of the instrument', '', ...notes.map((n) => `- ${n}`));
  return `${lines.join('\n')}\n`;
}
