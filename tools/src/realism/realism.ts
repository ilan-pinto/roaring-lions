// The realism checks (code factory design §9.7, step 12): REPORT ONLY. Each row puts one shipped number beside the
// domain skill's sourced value for it. Nothing here is a gate, and nothing here edits data (sim balance tuning is
// parked).
//
// How the skills are read, and why it is safe. Only two shapes are machine-read, and both FAIL CLOSED:
//   - a markdown table found by its exact header, whose cell is read only if it is strictly numeric (`6.86`, `~4.0`,
//     `6.1 / 6.5`, optionally bold): any word in the cell, and the cell is not read;
//   - a labelled line matched by one exact pattern (`- **Pivot rate:** 15–40°/s`).
// When a table, row, column or line is not found, or a cell is not strictly numeric, the row's status is `manual`
// with the reason. Prose is never parsed loosely. Whole skills whose reference tables are not numbers against a
// shipped data field (levant-terrain's palettes, rts-art-direction's PBR bands, which apply in code) are listed as
// `manual`, with what a human compares.
//
// The band. The skills state no tolerance, so `in-range` uses this tool's own band, TOLERANCE either side of the
// skill's value or range. It is the tool's choice, uncalibrated, and printed in the report header.

import type { MunitionClassRow } from '../../../packages/render/src/three/munitions';

export const TOLERANCE = 0.25;

export type Status = 'in-range' | 'out-of-range' | 'compressed' | 'not-in-data' | 'manual' | 'exception';

export interface Row {
  skill: string;
  check: string;
  subject: string;
  /** The shipped number in real units, or null. */
  game: number | null;
  /** The skill's value as [low, high] in the same units, or null. */
  real: readonly [number, number] | null;
  unit: string;
  source: string;
  status: Status;
  note?: string;
}

/** A cell read strictly: `n`, `~n`, `n / m`, optionally bold. Anything else is null. */
export function numberCell(cell: string): [number, number] | null {
  const c = cell.replace(/\*\*/g, '').trim();
  let m = /^~?(\d+(?:\.\d+)?)$/.exec(c);
  if (m) return [Number(m[1]), Number(m[1])];
  m = /^~?(\d+(?:\.\d+)?) \/ ~?(\d+(?:\.\d+)?)$/.exec(c);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return [Math.min(a, b), Math.max(a, b)];
  }
  return null;
}

export interface Table {
  header: string[];
  rows: string[][];
}

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.replace(/\*\*/g, '').replace(/`/g, '').trim());

/** The table whose header row starts with `headerStart` (exact, after the leading pipe), or null. */
export function tableAfter(text: string, headerStart: string): Table | null {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim().startsWith(`| ${headerStart}`));
  if (at < 0 || !/^\|[-| ]+\|$/.test((lines[at + 1] ?? '').trim())) return null;
  const header = cellsOf(lines[at]);
  const rows: string[][] = [];
  for (const l of lines.slice(at + 2)) {
    if (!l.trim().startsWith('|')) break;
    rows.push(cellsOf(l));
  }
  return { header, rows };
}

/** One cell of a table by row name (first column) and column name, read strictly; with the reason when it cannot be. */
export function cellOf(t: Table | null, row: string, column: string): { value: [number, number] } | { reason: string } {
  if (!t) return { reason: 'table not found' };
  const ci = t.header.indexOf(column);
  if (ci < 0) return { reason: `column "${column}" not found` };
  const r = t.rows.find((x) => x[0] === row);
  if (!r) return { reason: `row "${row}" not found` };
  const v = numberCell(r[ci] ?? '');
  return v ? { value: v } : { reason: `cell "${r[ci]}" is not strictly numeric` };
}

/** The first capture groups of one exact pattern, as numbers, or null. */
export function anchor(text: string, re: RegExp): number[] | null {
  const m = re.exec(text);
  if (!m) return null;
  const out = m.slice(1).map(Number);
  return out.every((n) => Number.isFinite(n)) ? out : null;
}

/** The verdict for a game number against the skill's band, widened by TOLERANCE. */
export function verdict(game: number, real: readonly [number, number], tolerance = TOLERANCE): 'in-range' | 'out-of-range' {
  return game >= real[0] * (1 - tolerance) && game <= real[1] * (1 + tolerance) ? 'in-range' : 'out-of-range';
}

export const ratio = (game: number | null, real: readonly [number, number] | null): number | null =>
  game === null || real === null ? null : game / ((real[0] + real[1]) / 2);

// --- the anchors, each one exact pattern -----------------------------------------------------------------------------------

export const ANCHORS = {
  tile_m: /\*\*1 tile = (\d+(?:\.\d+)?) m\./,
  pivot_deg_s: /^- \*\*Pivot rate:\*\* (\d+)–(\d+)°\/s/m,
  accel_tiles_s2: /^- \*\*Acceleration:\*\* .*?, or (\d+(?:\.\d+)?) tiles\/s²\.$/m,
  march_m_s: /^- Road-march pace: .*?, about (\d+(?:\.\d+)?) m\/s while moving/m,
  sprint_30m_s: /^- A 30 m sprint takes (\d+(?:\.\d+)?) s unloaded and (\d+(?:\.\d+)?) s with /m,
  /** explosion-physics/references/physics.md §4.5, the one dense-column RANGE the skill states (for the 155 alone). */
  dense_column_155_m: /for a 155, the fast central fraction\s+reaches roughly (\d+)-(\d+) m within 1-2 s/,
} as const;

/**
 * The table row each stated dense-column range belongs to. The skill states a range for the 155 only; every other row
 * keeps its [est.] point. A range is never scaled onto another class here: that would set the scope of a lead ruling
 * (GH-1962), so a new range enters the skill as a strict `a / b` cell or a new anchor, never as arithmetic in this tool.
 */
export const COLUMN_RANGE_ROWS = { dense_column_155_m: '155 mm M107' } as const;

// --- explosions: munitions-table.md §2 against data/vfx/munitions.json ------------------------------------------------------

/** Each munition class and the table row the skill itself names for it (munitions-table.md §5 and §6). */
export const CLASS_ROWS: Readonly<Record<string, string | null>> = {
  grenade: '40 mm HE, M406', // §6 (GH-3288): the launcher round `gl_40` throws, not the M67 hand grenade
  mortar: '82 mm mortar', // §6: "82 mm against 155 mm", "Mortar fireball ... for the 82 mm"
  direct_he: '120 mm tank HE [est. W]', // §6: "Tank HE, RPG (`direct_he` ...)"
  heavy_artillery: '155 mm M107', // §5: "Physics is the M107 row"
  air_strike: 'Mk 82', // §6: "If read as a Mk 82"
  demolition: null, // no row: a placed charge, not a munition of the table
  blade: null, // the D9's blade: no blast
  tank_gun: '120 mm tank HE [est. W]', // GH-1930: the tank gun's multi-purpose HE round, sized as this row
  missile_he: null, // GH-1947: the Hellfire and the kamikaze warhead; munitions-table.md has no Hellfire row
  vest: null, // GH-1947: a suicide vest, split off `demolition`; no row in the table
};

export const MUNITIONS_TABLE_HEADER = 'Item | W (kg TNT) | Fireball D (m)';

export interface MunitionClass {
  blast_from?: MunitionClassRow['blast_from'];
  jets?: MunitionClassRow['jets'];
  fireball_f?: number | null;
  reference_splash_tiles?: number;
  dust?: { column_tiles?: number } | null;
}

export function explosionRows(table: Table | null, classes: Readonly<Record<string, MunitionClass>>, tileM: number | null, columnRanges: Readonly<Record<string, readonly [number, number]>> = {}, emitterFire: Readonly<Record<string, number>> = {}): Row[] {
  const out: Row[] = [];
  const skill = 'explosion-physics';
  for (const [cls, c] of Object.entries(classes)) {
    const rowName = CLASS_ROWS[cls];
    const subject = `munitions.json ${cls}`;
    if (rowName === undefined) {
      out.push({ skill, check: 'fireball radius', subject, game: null, real: null, unit: 'm', source: 'munitions-table.md §2', status: 'manual', note: `class ${cls} has no named row: add it to CLASS_ROWS with the skill's citation` });
      continue;
    }
    if (rowName === null) {
      out.push({ skill, check: 'fireball and dust', subject, game: null, real: null, unit: 'm', source: 'munitions-table.md §2', status: 'manual', note: 'no row in the table for this class' });
      continue;
    }
    const source = `munitions-table.md §2, row "${rowName}"`;
    const fb = cellOf(table, rowName, 'Fireball D (m)');
    // GH-3288: a class drawn from an emitter never reads its `fireball_f` in the renderer; it draws the emitter's fire.
    const fromEmitter = c.blast_from === 'emitter';
    const fbTiles = fromEmitter ? emitterFire[cls] : typeof c.fireball_f === 'number' && typeof c.reference_splash_tiles === 'number' ? c.fireball_f * c.reference_splash_tiles : undefined;
    const fbGame = fbTiles !== undefined && tileM !== null ? fbTiles * tileM : null;
    if ('reason' in fb) out.push({ skill, check: 'fireball radius', subject, game: fbGame, real: null, unit: 'm', source, status: 'manual', note: fb.reason });
    else if (fromEmitter && emitterFire[cls] === undefined) out.push({ skill, check: 'fireball radius', subject, game: null, real: [fb.value[0] / 2, fb.value[1] / 2], unit: 'm', source, status: 'manual', note: 'drawn from an emitter and no size was read for it: name its landing in EMITTER_LANDINGS' });
    else if (fbGame === null) out.push({ skill, check: 'fireball radius', subject, game: null, real: [fb.value[0] / 2, fb.value[1] / 2], unit: 'm', source, status: 'not-in-data', note: 'no fireball_f: the class keeps its emitter look' });
    else {
      const real = [fb.value[0] / 2, fb.value[1] / 2] as const;
      out.push({ skill, check: 'fireball radius', subject, game: fbGame, real, unit: 'm', source, status: verdict(fbGame, real), ...(fromEmitter ? { note: "the emitter's fire at 200 ms, not `fireball_f`" } : {}) });
    }
    const dc = cellOf(table, rowName, 'Dense column (m) [est.]');
    const dcGame = typeof c.dust?.column_tiles === 'number' && tileM !== null ? c.dust.column_tiles * tileM : null;
    if ('reason' in dc) out.push({ skill, check: 'dense dust column height', subject, game: dcGame, real: null, unit: 'm', source, status: 'manual', note: dc.reason });
    else if (dcGame === null) out.push({ skill, check: 'dense dust column height', subject, game: null, real: dc.value, unit: 'm', source, status: 'not-in-data' });
    else {
      const range = columnRanges[rowName];
      if (range) {
        const note = `the skill's range for the first 1-2 s (physics.md §4.5), not the [est.] point ${fmt(dc.value[0])} m; in range from ${fmt(range[0] * (1 - TOLERANCE))} m with the tool's band`;
        out.push({ skill, check: 'dense dust column height', subject, game: dcGame, real: range, unit: 'm', source: `${source}; physics.md §4.5`, status: verdict(dcGame, range), note });
      } else out.push({ skill, check: 'dense dust column height', subject, game: dcGame, real: dc.value, unit: 'm', source, status: verdict(dcGame, dc.value), note: 'the skill marks the column [est.]' });
    }
  }
  return out;
}

// --- vehicles: vehicle-movement SKILL.md against data/units -----------------------------------------------------------------

export interface UnitDoc {
  id: string;
  role?: string;
  mobility?: { speed_tiles_s?: number; turn_rate_deg_s?: number; accel_tiles_s2?: number; footprint?: unknown; gear?: string; wheeled?: boolean; domain?: string };
}

/** The sim's dismounted roles (packages/sim/src/sim.ts FOOT_ROLES; pinned against it by the spec). */
export const FOOT_ROLES = ['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support'];

const isVehicle = (u: UnitDoc) => u.mobility?.footprint !== undefined;
const isTracked = (u: UnitDoc) => isVehicle(u) && (u.mobility?.gear ?? 'tracks') === 'tracks';
/** Foot, by the authored `wheeled` first and the role only when it is absent (CLAUDE.md: FOOT_ROLES alone is wrong both ways). */
const isFoot = (u: UnitDoc) => !isVehicle(u) && (u.mobility?.wheeled === false || (u.mobility?.wheeled !== true && FOOT_ROLES.includes(u.role ?? '')));
/** Roles on foot that are not a soldier walking: a robot and a casualty. Data, not names: the role is authored. */
export const NOT_SOLDIER_ROLES = ['drone', 'wounded'];
/** A soldier on foot: foot by the sim's rule, not in the air, and not a robot or a casualty. */
const isSoldier = (u: UnitDoc) => isFoot(u) && u.mobility?.domain !== 'air' && !NOT_SOLDIER_ROLES.includes(u.role ?? '');

/** The real vehicle the skill compares each shipped unit with (vehicles-and-game.md §7.4), by the short-form table's column. */
export const UNIT_COLUMNS: Readonly<Record<string, string>> = {
  mbt_lavi: 'Merkava 4',
  ifv_namer: 'Namer',
  apc_eitan: 'Eitan 8x8',
  jeep_shoded: 'HMMWV',
  technical: 'Technical',
  dozer_d9: 'D9R',
};

export function vehicleRows(skillText: string, units: readonly UnitDoc[], tileM: number | null): Row[] {
  const skill = 'vehicle-movement';
  const out: Row[] = [];
  const pivot = anchor(skillText, ANCHORS.pivot_deg_s);
  const accel = anchor(skillText, ANCHORS.accel_tiles_s2);
  for (const u of units.filter(isTracked).sort((a, b) => a.id.localeCompare(b.id))) {
    const game = u.mobility?.turn_rate_deg_s ?? null;
    const source = 'SKILL.md, "Pivot rate" (estimate)';
    if (!pivot) out.push({ skill, check: 'pivot rate (tracked)', subject: u.id, game, real: null, unit: '°/s', source, status: 'manual', note: 'the "Pivot rate" line was not found' });
    else if (game === null) out.push({ skill, check: 'pivot rate (tracked)', subject: u.id, game: null, real: [pivot[0], pivot[1]], unit: '°/s', source, status: 'not-in-data' });
    else out.push({ skill, check: 'pivot rate (tracked)', subject: u.id, game, real: [pivot[0], pivot[1]], unit: '°/s', source, status: verdict(game, [pivot[0], pivot[1]]) });
  }
  for (const u of units.filter(isVehicle).sort((a, b) => a.id.localeCompare(b.id))) {
    const a = u.mobility?.accel_tiles_s2;
    if (a === undefined) continue;
    const source = 'SKILL.md, "Acceleration"';
    if (!accel) out.push({ skill, check: 'acceleration', subject: u.id, game: a, real: null, unit: 'tiles/s²', source, status: 'manual', note: 'the "Acceleration" line was not found' });
    else out.push({ skill, check: 'acceleration', subject: u.id, game: a, real: [accel[0], accel[0]], unit: 'tiles/s²', source, status: verdict(a, [accel[0], accel[0]]) });
  }
  if (!units.some((u) => isVehicle(u) && u.mobility?.accel_tiles_s2 !== undefined)) {
    out.push({ skill, check: 'acceleration', subject: 'every vehicle', game: null, real: accel ? [accel[0], accel[0]] : null, unit: 'tiles/s²', source: 'SKILL.md, "Acceleration"', status: 'not-in-data', note: 'no unit sets accel_tiles_s2 (in the schema, unread by the sim)' });
  }
  // Road speed: the skill says distance is compressed by design ("Scale facts"), so this row reports the ratio, never a verdict.
  const speedTable = tableAfterEmptyFirst(skillText, 'Merkava 4');
  for (const [id, column] of Object.entries(UNIT_COLUMNS)) {
    const u = units.find((x) => x.id === id);
    const game = u?.mobility?.speed_tiles_s !== undefined && tileM !== null ? (u.mobility.speed_tiles_s * tileM * 3600) / 1000 : null;
    const source = `SKILL.md, calibration table, "${column}"`;
    const c = cellOf(speedTable, 'Road / cross-country km/h', column);
    if (!u) out.push({ skill, check: 'speed (compressed by design)', subject: id, game: null, real: null, unit: 'km/h', source, status: 'not-in-data', note: 'no shipped unit with this id' });
    else if ('reason' in c) out.push({ skill, check: 'speed (compressed by design)', subject: id, game, real: null, unit: 'km/h', source, status: 'manual', note: c.reason });
    else out.push({ skill, check: 'speed (compressed by design)', subject: id, game, real: c.value, unit: 'km/h', source, status: 'compressed', note: 'distance is compressed by design: a ratio, never a verdict' });
  }
  out.push({ skill, check: 'turret traverse', subject: 'every turreted vehicle', game: null, real: null, unit: '°/s', source: 'SKILL.md, "Turret traverse"', status: 'manual', note: 'no data field: the traverse is the renderer\'s turret spring (gap 3)' });
  return out;
}

/** The calibration table, whose header's first cell is empty (`| | Merkava 4 | ...`). */
export function tableAfterEmptyFirst(text: string, secondHeader: string): Table | null {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^\|\s*\|/.test(l.trim()) && cellsOf(l)[1] === secondHeader);
  if (at < 0 || !/^\|[-| ]+\|$/.test((lines[at + 1] ?? '').trim())) return null;
  const header = cellsOf(lines[at]);
  const rows: string[][] = [];
  for (const l of lines.slice(at + 2)) {
    if (!l.trim().startsWith('|')) break;
    rows.push(cellsOf(l));
  }
  return { header, rows };
}

// --- infantry: infantry-movement SKILL.md against data/units ----------------------------------------------------------------

export function infantryRows(skillText: string, units: readonly UnitDoc[], tileM: number | null): Row[] {
  const skill = 'infantry-movement';
  const march = anchor(skillText, ANCHORS.march_m_s);
  const sprint = anchor(skillText, ANCHORS.sprint_30m_s);
  const real: [number, number] | null = march && sprint ? [march[0], 30 / sprint[0]] : null;
  const source = 'SKILL.md, "Road-march pace" to "A 30 m sprint ... unloaded"';
  const out: Row[] = [];
  for (const u of units.filter(isSoldier).sort((a, b) => a.id.localeCompare(b.id))) {
    const s = u.mobility?.speed_tiles_s;
    const game = s !== undefined && tileM !== null ? s * tileM : null;
    if (!real) out.push({ skill, check: 'moving pace, between march and sprint', subject: u.id, game, real: null, unit: 'm/s', source, status: 'manual', note: 'the march or sprint line was not found' });
    else if (game === null) out.push({ skill, check: 'moving pace, between march and sprint', subject: u.id, game: null, real, unit: 'm/s', source, status: 'not-in-data' });
    else out.push({ skill, check: 'moving pace, between march and sprint', subject: u.id, game, real, unit: 'm/s', source, status: verdict(game, real, 0) });
  }
  out.push({ skill, check: 'gait, kneel and clip timing', subject: 'every team', game: null, real: null, unit: '', source: 'SKILL.md and game-and-animation.md', status: 'manual', note: 'not data: clip timing lives in the GLBs (rl_gait) and kneel time in tuning.ts, which the lead set by backtest' });
  return out;
}

/** The two skills whose references are not numbers against a data field. */
export const MANUAL_SKILLS: readonly Row[] = [
  { skill: 'levant-terrain', check: 'terrain palette and vegetation per region', subject: 'data/palette.json, data/maps', game: null, real: null, unit: '', source: 'references/materials-and-palette.md, regions.md', status: 'manual', note: 'colour ramps and species lists, judged by eye against the region profiles' },
  { skill: 'rts-art-direction', check: 'PBR albedo, roughness and metalness bands', subject: 'units/unit-surface.ts (code)', game: null, real: null, unit: '', source: 'references/materials-and-lighting.md', status: 'manual', note: 'the shipped values are renderer code, not data; the tech-artist reviews them' },
];

// --- the exceptions register (tools/src/realism/exceptions.json) -----------------------------------------------------------
//
// A lead ruling that set a shipped number away from the physics on purpose. An exception matches ONE row exactly (skill,
// check and subject, never the check alone), and only while the row ships the RULED value, which the register pins as a
// literal: when the number moves, the ruling no longer covers it and the row reads as before, with a note. An exception
// never applies to a row already in range. A bound is a ruled cap that no row measures: it is printed, never applied.

/** Where a ruling is recorded: an issue comment, by its exact timestamp, and words that appear in it verbatim. */
export interface RulingRecord {
  issue: string;
  comment_at: string;
  excerpt: string;
}

/**
 * A ruling's provenance. `summary` is the register's own words, never presented as the lead's. `records` point at the
 * comments that record it (`recordProblems` checks each excerpt verbatim). `quote` is the lead's own words, present only
 * when they appear verbatim in `file`, a file in this repository (the specs check it).
 */
export interface Ruling {
  issue: string;
  by: string;
  date: string;
  summary: string;
  records: RulingRecord[];
  quote?: { text: string; file: string };
}

export interface Exception {
  id: string;
  skill: string;
  check: string;
  subject: string;
  ruled: { value: number; unit: string; as_shipped: string };
  ruling: Ruling;
  reason: string;
  /** Why the row does not exist yet; absent once it does. */
  awaits?: string;
}

export interface Bound {
  id: string;
  ruling: Ruling;
  text: string;
  /** The cap's words in a repository file, checked verbatim. Absent when the cap is stated only in its record, whose
   *  excerpt must then carry the cap's numbers (checked by `--check-records`). */
  source?: { file: string; quote: string };
}

export interface Register {
  exceptions: Exception[];
  bounds: Bound[];
}

/** How close a shipped number must be to the ruled one: a float's rounding, nothing a person could ship. */
export const RULED_EPSILON = 1e-6;

const ISSUE_RE = /^GH-\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const nonEmpty = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';

/** Every problem with the register, one line each; empty means fit to use. Pure. */
export function registerProblems(reg: unknown): string[] {
  const p: string[] = [];
  if (!reg || typeof reg !== 'object') return ['the register is not an object'];
  const r = reg as Partial<Register>;
  if (!Array.isArray(r.exceptions)) p.push('"exceptions" must be an array');
  if (!Array.isArray(r.bounds)) p.push('"bounds" must be an array');
  if (p.length) return p;
  const ruling = (where: string, x: Ruling | undefined) => {
    if (!x || !ISSUE_RE.test(x.issue ?? '')) p.push(`${where}: ruling.issue must be GH-NNN`);
    if (!x || !DATE_RE.test(x.date ?? '')) p.push(`${where}: ruling.date must be YYYY-MM-DD`);
    if (!x || !nonEmpty(x.by) || !nonEmpty(x.summary)) p.push(`${where}: ruling.by and ruling.summary must say who ruled and what`);
    if (!x || !Array.isArray(x.records) || x.records.length === 0) p.push(`${where}: ruling.records must point at where the ruling is recorded`);
    else
      for (const [j, rec] of x.records.entries())
        if (!ISSUE_RE.test(rec?.issue ?? '') || !STAMP_RE.test(rec?.comment_at ?? '') || !nonEmpty(rec?.excerpt))
          p.push(`${where}: ruling.records[${j}] needs issue GH-NNN, comment_at YYYY-MM-DDTHH:MM:SSZ and a non-empty excerpt`);
    if (x && 'quote' in x && (!x.quote || !nonEmpty(x.quote.text) || !nonEmpty(x.quote.file)))
      p.push(`${where}: ruling.quote, when present, must give the lead's words and the file they appear in`);
  };
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const [i, e] of (r.exceptions as Exception[]).entries()) {
    const where = `exceptions[${i}]`;
    if (!nonEmpty(e?.id)) p.push(`${where}: id must be named`);
    else if (ids.has(e.id)) p.push(`${where}: id "${e.id}" is used twice`);
    else ids.add(e.id);
    if (!nonEmpty(e?.skill) || !nonEmpty(e?.check) || !nonEmpty(e?.subject)) p.push(`${where}: skill, check and subject must all be named (an exception matches one row, never a check alone)`);
    const key = `${e?.skill}|${e?.check}|${e?.subject}`;
    if (keys.has(key)) p.push(`${where}: a second exception for the same row`);
    keys.add(key);
    if (!e?.ruled || typeof e.ruled.value !== 'number' || !Number.isFinite(e.ruled.value) || !nonEmpty(e.ruled.unit) || !nonEmpty(e.ruled.as_shipped)) p.push(`${where}: ruled must pin the value, its unit and what ships`);
    ruling(where, e?.ruling);
    if (!nonEmpty(e?.reason)) p.push(`${where}: reason must say why the ruling left physics`);
    if (e && 'awaits' in e && !nonEmpty(e.awaits)) p.push(`${where}: awaits, when present, must say what the row waits for`);
  }
  for (const [i, b] of (r.bounds as Bound[]).entries()) {
    const where = `bounds[${i}]`;
    if (!nonEmpty(b?.id)) p.push(`${where}: id must be named`);
    else if (ids.has(b.id)) p.push(`${where}: id "${b.id}" is used twice`);
    else ids.add(b.id);
    ruling(where, b?.ruling);
    if (!nonEmpty(b?.text)) p.push(`${where}: text must state the cap`);
    if (b && 'source' in b && (!b.source || !nonEmpty(b.source.file) || !nonEmpty(b.source.quote))) p.push(`${where}: source, when present, must name the file and a quote from it`);
    if (b && !('source' in b) && !(b.ruling?.records ?? []).some((rec) => /\d/.test(rec?.excerpt ?? ''))) p.push(`${where}: with no source file, a record's excerpt must state the cap's numbers`);
  }
  return p;
}

/** Every ruling in the register, with where it sits, for the provenance checks. */
export const rulingsOf = (reg: Register): { id: string; ruling: Ruling }[] => [...reg.exceptions, ...reg.bounds].map((e) => ({ id: e.id, ruling: e.ruling }));

/**
 * Every record whose comment cannot be found, or whose excerpt is not in that comment verbatim. `comments` maps an issue
 * (GH-NNN) to its comments as the REST API returns them; an issue missing from the map is a problem, not a pass. Pure.
 */
export function recordProblems(reg: Register, comments: ReadonlyMap<string, readonly { created_at: string; body: string | null }[]>): string[] {
  const p: string[] = [];
  for (const { id, ruling } of rulingsOf(reg))
    for (const rec of ruling.records) {
      const list = comments.get(rec.issue);
      if (!list) {
        p.push(`${id}: ${rec.issue}'s comments were not read`);
        continue;
      }
      const c = list.find((x) => x.created_at === rec.comment_at);
      if (!c) p.push(`${id}: ${rec.issue} has no comment at ${rec.comment_at}`);
      else if (!(c.body ?? '').includes(rec.excerpt)) p.push(`${id}: the ${rec.issue} comment at ${rec.comment_at} does not contain "${rec.excerpt}"`);
    }
  return p;
}

/**
 * Every quote of the lead's words that its cited file does not contain verbatim, and every bound whose cap text is not in
 * its source file. `readFile` returns a repository file's text, or null when there is none. Pure.
 */
export function quoteProblems(reg: Register, readFile: (path: string) => string | null): string[] {
  const p: string[] = [];
  for (const { id, ruling } of rulingsOf(reg)) {
    if (!ruling.quote) continue;
    const text = readFile(ruling.quote.file);
    if (text === null) p.push(`${id}: ruling.quote cites ${ruling.quote.file}, which does not exist`);
    else if (!text.includes(ruling.quote.text)) p.push(`${id}: ${ruling.quote.file} does not contain the lead's quote "${ruling.quote.text}"`);
  }
  for (const b of reg.bounds) {
    if (!b.source) continue;
    const text = readFile(b.source.file);
    if (text === null) p.push(`${b.id}: source cites ${b.source.file}, which does not exist`);
    else if (!text.includes(b.source.quote)) p.push(`${b.id}: ${b.source.file} does not contain "${b.source.quote}"`);
  }
  return p;
}

const sameRow = (r: Row, e: Exception) => r.skill === e.skill && r.check === e.check && r.subject === e.subject;

/**
 * The rows with the register applied. A row an exception matches, still shipping the ruled value and not in range, reads
 * `exception`; a moved value or an in-range row keeps its status and gains a note. `unmatched` is every exception no row
 * matched, so a caller can tell a waiting entry from a stale one. Pure.
 */
export function applyExceptions(rows: readonly Row[], exceptions: readonly Exception[]): { rows: Row[]; unmatched: Exception[] } {
  const used = new Set<Exception>();
  const out = rows.map((r) => {
    const e = exceptions.find((x) => sameRow(r, x));
    if (!e) return r;
    used.add(e);
    const add = (note: string) => (r.note ? `${r.note}; ${note}` : note);
    if (r.game === null || r.unit !== e.ruled.unit || Math.abs(r.game - e.ruled.value) > RULED_EPSILON) {
      return { ...r, note: add(`${e.id} lapsed: ruled at ${fmt(e.ruled.value)} ${e.ruled.unit}, ships ${r.game === null ? 'nothing' : `${fmt(r.game)} ${r.unit}`}`) };
    }
    if (r.status !== 'out-of-range') return { ...r, note: add(`${e.id} not applied: the row reads ${r.status}`) };
    return { ...r, status: 'exception' as const, note: add(`${e.id}, ruled ${e.ruling.date} (${e.ruling.issue}): ${e.reason}`) };
  });
  return { rows: out, unmatched: exceptions.filter((e) => !used.has(e)) };
}

// --- the report ---------------------------------------------------------------------------------------------------------

const fmt = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(2).replace(/\.?0+$/, ''));
const band = (r: readonly [number, number] | null) => (r === null ? '—' : r[0] === r[1] ? fmt(r[0]) : `${fmt(r[0])}–${fmt(r[1])}`);

export function formatRealism(rows: readonly Row[], register: { awaiting?: readonly Exception[]; bounds?: readonly Bound[] } = {}): string {
  const count = (s: Status) => rows.filter((r) => r.status === s).length;
  const awaiting = register.awaiting ?? [];
  const bounds = register.bounds ?? [];
  const lines = [
    '# Realism checks (REPORT ONLY)',
    '',
    `${rows.length} rows: ${count('in-range')} in range, ${count('out-of-range')} out of range, ${count('exception')} by ruling, ${count('compressed')} compressed by design, ${count('not-in-data')} not in data, ${count('manual')} manual.`,
    `In range means within the skill's value widened by ±${TOLERANCE * 100}%: this tool's own band, uncalibrated (the skills state no tolerance). Nothing here is a gate, and nothing edits data.`,
    '',
    '| Skill | Check | Subject | Game | Skill value | Ratio | Status | Source | Note |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => {
      const q = ratio(r.game, r.real);
      return `| ${r.skill} | ${r.check} | ${r.subject} | ${r.game === null ? '—' : `${fmt(r.game)} ${r.unit}`.trim()} | ${r.real === null ? '—' : `${band(r.real)} ${r.unit}`.trim()} | ${q === null ? '—' : `${q.toFixed(2)}x`} | ${r.status} | ${r.source} | ${r.note ?? ''} |`;
    }),
  ];
  if (awaiting.length) {
    lines.push('', '## Rulings waiting for their row', '');
    for (const e of awaiting) lines.push(`- ${e.id} (${e.ruling.issue}, ruled ${e.ruling.date}): ${e.check}, ${e.subject}, ruled at ${fmt(e.ruled.value)} ${e.ruled.unit}. Waits for: ${e.awaits ?? 'nothing named'}.`);
  }
  if (bounds.length) {
    lines.push('', '## Ruled bounds (no row measures them; a realism step may not break one)', '');
    for (const b of bounds) lines.push(`- ${b.id} (${b.ruling.issue}, ruled ${b.ruling.date}): ${b.text}`);
  }
  return `${lines.join('\n')}\n`;
}
