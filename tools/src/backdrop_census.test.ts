/**
 * GH-1402 S0: the backdrop census. Every shipped map has a `backdrop` block, or a one-line reason why not yet, and
 * every map has one line in the region table (`tools/backdrop/regions.json`): the landscape it stands for (a terrain
 * class for the Marj's maps, never a named real place: GH-2153 finding A-29), where that comes from, the kit that
 * will draw it and the valley axis. Design: `docs/superpowers/specs/2026-12-01-map-backdrops-design.md` (D1 to D6,
 * ruled 1 Dec 2026), section 3 item 6.
 *
 * Falsification, run and watched (each red against a literal fixture below, and once against the real files):
 * a map with neither a block nor a pending line; a table row naming no map; a block whose kit disagrees with its
 * row; a shipped block still carrying a pending line; a two-line reason; a kit nobody registered; an empty table.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** The kits a row may name: the registry's (`tools/backdrop/kits.json`, GH-1402 S1). K1 ships; K2 and K3 are ruled (D2). */
export const CENSUS_KITS: ReadonlySet<string> = new Set(
  Object.keys((JSON.parse(readFileSync(path.join(REPO, 'tools/backdrop/kits.json'), 'utf8')) as { kits: Record<string, unknown> }).kits)
);
/** A reason is one line, short enough to read in a table cell. */
export const REASON_MAX = 160;

export interface RegionRow {
  region: string;
  source: string;
  kit: string;
  valley: 'ns' | 'ew' | null;
  pending?: string;
}
export interface MapBackdrop {
  kit: string;
  valley?: string;
}

/** Every reason the census fails, or [] when it holds. `blocks` maps each shipped map id to its block (or null). */
export function censusProblems(blocks: ReadonlyMap<string, MapBackdrop | null>, rows: Readonly<Record<string, RegionRow>>): string[] {
  const out: string[] = [];
  if (blocks.size === 0) out.push('no shipped map was read');
  for (const id of Object.keys(rows)) if (!blocks.has(id)) out.push(`${id}: a row in the region table, but no such map`);
  for (const [id, block] of blocks) {
    const r = rows[id];
    if (r === undefined) {
      out.push(`${id}: no row in tools/backdrop/regions.json`);
      continue;
    }
    if (!r.region?.trim() || !r.source?.trim()) out.push(`${id}: the row needs a region and the source it was read from`);
    if (!CENSUS_KITS.has(r.kit)) out.push(`${id}: kit ${JSON.stringify(r.kit)} is not one of ${[...CENSUS_KITS].join(', ')}`);
    if (r.valley !== null && r.valley !== 'ns' && r.valley !== 'ew') out.push(`${id}: valley must be "ns", "ew" or null`);
    if (block) {
      if (block.kit !== r.kit) out.push(`${id}: the block draws ${block.kit}, the row says ${r.kit}`);
      if ((block.valley ?? 'ns') !== (r.valley ?? 'ns')) out.push(`${id}: the block's valley is ${block.valley}, the row says ${r.valley}`);
      if (r.pending !== undefined) out.push(`${id}: the block has shipped, so the row's pending line goes`);
    } else if (r.pending === undefined || !r.pending.trim()) {
      out.push(`${id}: no backdrop block and no pending reason`);
    } else if (/[\r\n]/.test(r.pending) || r.pending.length > REASON_MAX) {
      out.push(`${id}: the pending reason must be one line of at most ${REASON_MAX} characters`);
    }
  }
  return out;
}

/**
 * GH-2153 finding A-29: the real names the re-key took out of the region table, so none comes back. A Marj map's
 * region is a terrain class. A literal list on purpose: it is the oracle, read from nothing under test.
 */
export const A29_REMOVED_NAMES: readonly string[] = [
  'Gaza',
  'Beit Hanoun',
  'Beit Lahia',
  'Khan Yunis',
  'Rafah',
  'Deir al-Balah',
  'Balah',
  'Mawasi',
  'Israeli',
  'kibbutz',
  'moshav',
];

/** Every name from `names` that `text` contains as a whole word, case ignored, in list order; [] when none does. */
export function deniedNames(text: string, names: readonly string[] = A29_REMOVED_NAMES): string[] {
  return names.filter((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
}

function shippedBlocks(): Map<string, MapBackdrop | null> {
  const dir = path.join(REPO, 'data', 'maps');
  const out = new Map<string, MapBackdrop | null>();
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const m = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { id: string; backdrop?: MapBackdrop };
    out.set(m.id, m.backdrop ?? null);
  }
  return out;
}

function regionRows(): Record<string, RegionRow> {
  return (JSON.parse(readFileSync(path.join(REPO, 'tools', 'backdrop', 'regions.json'), 'utf8')) as { maps: Record<string, RegionRow> }).maps;
}

describe('the backdrop census (GH-1402 S0)', () => {
  it('every shipped map has a block or a named reason, and one row in the region table', () => {
    expect(censusProblems(shippedBlocks(), regionRows())).toEqual([]);
  });

  it('reads every shipped map (the census is not vacuous)', () => {
    // 58 on 2 Dec 2026; a floor, so a new map is welcome and a lost directory is not.
    expect(shippedBlocks().size).toBeGreaterThanOrEqual(58);
    expect(Object.keys(regionRows()).length).toBe(shippedBlocks().size);
  });

  // Literal fixtures: nothing below is read from the code under test.
  const K1 = 'wadi_halam_kit';
  const blocks = new Map<string, MapBackdrop | null>([
    ['shipped', { kit: K1, valley: 'ns' }],
    ['waiting', null],
  ]);
  const good: Record<string, RegionRow> = {
    shipped: { region: 'Hula valley', source: 'skill', kit: K1, valley: 'ns' },
    waiting: { region: 'sandy coastal plain', source: 'skill', kit: 'coastal_plain_kit', valley: null, pending: 'S6 (K2 not built)' },
  };

  it('holds on a well-formed fixture', () => {
    expect(censusProblems(blocks, good)).toEqual([]);
  });

  it('refuses a map with neither a block nor a reason, and a map with no row', () => {
    // mutation: drop the `pending === undefined` arm -> the first goes green
    expect(censusProblems(blocks, { ...good, waiting: { ...good.waiting, pending: undefined } })).toEqual([
      'waiting: no backdrop block and no pending reason',
    ]);
    const noRow = Object.fromEntries(Object.entries(good).filter(([k]) => k !== 'waiting'));
    expect(censusProblems(blocks, noRow)).toEqual(['waiting: no row in tools/backdrop/regions.json']);
  });

  it('refuses a row that names no map, an unregistered kit and a missing source', () => {
    expect(censusProblems(blocks, { ...good, ghost: good.waiting })).toEqual(['ghost: a row in the region table, but no such map']);
    expect(censusProblems(blocks, { ...good, waiting: { ...good.waiting, kit: 'sand_kit' } })[0]).toMatch(/kit "sand_kit" is not one of/);
    expect(censusProblems(blocks, { ...good, waiting: { ...good.waiting, source: ' ' } })).toEqual([
      'waiting: the row needs a region and the source it was read from',
    ]);
  });

  it('refuses a block that disagrees with its row, or a shipped block still marked pending', () => {
    // mutation: compare `r.kit` with itself -> the first goes green
    expect(censusProblems(blocks, { ...good, shipped: { ...good.shipped, kit: 'coastal_plain_kit' } })).toEqual([
      'shipped: the block draws wadi_halam_kit, the row says coastal_plain_kit',
    ]);
    expect(censusProblems(blocks, { ...good, shipped: { ...good.shipped, valley: 'ew' } })).toEqual([
      "shipped: the block's valley is ns, the row says ew",
    ]);
    expect(censusProblems(blocks, { ...good, shipped: { ...good.shipped, pending: 'S3' } })).toEqual([
      "shipped: the block has shipped, so the row's pending line goes",
    ]);
  });

  it('refuses a reason longer than one line', () => {
    expect(censusProblems(blocks, { ...good, waiting: { ...good.waiting, pending: 'S6\nand more' } })).toEqual([
      `waiting: the pending reason must be one line of at most ${REASON_MAX} characters`,
    ]);
    expect(censusProblems(blocks, { ...good, waiting: { ...good.waiting, pending: 'x'.repeat(REASON_MAX + 1) } })).toHaveLength(1);
  });

  it('refuses an empty read', () => {
    // mutation: drop the size check -> an empty maps directory passes every map vacuously
    expect(censusProblems(new Map(), {})).toEqual(['no shipped map was read']);
  });
});

describe('the region table names no real place A-29 removed (GH-2153)', () => {
  it('the whole file, comment and sources included, carries none of the removed names', () => {
    const text = readFileSync(path.join(REPO, 'tools', 'backdrop', 'regions.json'), 'utf8');
    expect(deniedNames(text)).toEqual([]);
  });

  // Literal fixtures: nothing below is read from the code under test.
  it('names a removed place in a region, a source or a comment, whatever its case', () => {
    // mutation: return [] -> every red line here goes green
    expect(deniedNames('{"region": "Khan Yunis and Rafah, the southern coastal plain"}')).toEqual(['Khan Yunis', 'Rafah']);
    expect(deniedNames('{"source": "the GAZA coast"}')).toEqual(['Gaza']);
    expect(deniedNames('a Kibbutz-like compound')).toEqual(['kibbutz']);
    expect(deniedNames('Deir al-Balah')).toEqual(['Deir al-Balah', 'Balah']);
  });

  it('matches whole words only, so a fictional name that shares letters passes', () => {
    // mutation: drop the \b anchors -> "Gazala" and "Rafahi" go red
    expect(deniedNames('Gazala ridge, Rafahi street, khan_rafid')).toEqual([]);
    expect(deniedNames('sandy coastal plain, kurkar ridges and hamra fields')).toEqual([]);
  });

  it('is never vacuous', () => {
    // mutation: an empty list -> the real file passes whatever it says
    expect(A29_REMOVED_NAMES.length).toBeGreaterThanOrEqual(11);
  });
});
