/**
 * G9 of the mid-mission save design (GH-1393): a golden pin that moves must move the sim epoch with it.
 *
 * A save records `SIM_EPOCH`, and a resume refuses a save from another epoch (`mission-save.ts`). The epoch is bumped by hand, so something
 * has to notice the day a sim change was made and the epoch was forgotten. The golden pins in `determinism.test.ts` are the sim's own
 * statement of "the behaviour changed deliberately" (CLAUDE.md: the golden hash changes only when sim code or tuning changes deliberately),
 * so this test reads them from that file's TEXT, folds them into one number, and holds it against `SIM_EPOCH_RECORD.fingerprint`, which lives
 * in the same literal as the epoch. Moving a pin turns this red; the fix is to bump the epoch and the fingerprint in one edit
 * (`packages/sim/src/sim-epoch.ts`), which is exactly the moment saves made before it should be refused.
 *
 * It reads text rather than importing the pins because they are file-local constants inside a test file; importing that file would run it.
 *
 * TUNING JOINS THE FINGERPRINT, BY VALUE (slice 2, the sim-guard review of PR 1457, note 1). A tuning edit changes what a match does, so a
 * save made before it would resume into other rules; and a constant that no pin world happens to exercise would move no pin. So the
 * fingerprint also folds every non-function export of `packages/sim/src/tuning.ts`, serialised by VALUE: a comment, a rename of an unexported
 * local or a reformat changes nothing, a changed number does. The price is deliberate: every tuning edit now touches `sim-epoch.ts` (the
 * epoch, if the change matters to a save, and always the fingerprint), exactly as a moved golden hash already does. Balance is parked, so
 * the first such edit is some time off; when it comes this test is what makes it ask the question.
 *
 * SHIPPED CONTENT JOINS THE FINGERPRINT, BY VALUE (GH-2208, sim-guard's finding on PR 1968). A data-only change (one `tend_radius_tiles` on
 * a medic) moves no pin and no tuning export, so the epoch had nothing to make it ask, and a mid-mission save from before it resumed into
 * other rules: `prepareResume` computes `contentChanged` and nothing reads it. So the fingerprint also folds every JSON file the sim plays
 * a mission from (`SIM_CONTENT_DIRS`), parsed and written canonically (a reformat or a key reorder is not a change), with the text a
 * player reads stripped from the missions and the presentation-only `backdrop` and `land` blocks stripped from the maps (`contentPin`). A data PR
 * therefore turns this test red until it edits `SIM_EPOCH_RECORD`, and the next test requires a HISTORY LINE in `sim-epoch.ts` naming the
 * new fingerprint, which is where the author says whether the epoch moves (the data changes play: saves made before it are refused) or
 * stays (it does not). That is the CI gate GH-2208 asked for; the alternative, refusing every save whose content digest differs, was not
 * taken because it would refuse saves across data updates that do not change play (the lead's GH-1393 ruling), and the old-save
 * fixtures here prove such updates exist: they were made under another content digest and still play the same hashes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import { fnv1a32 } from '@lions/net';
import { canonicalJson } from '../../packages/app/src/net/canonical-json';
import { SIM_EPOCH, SIM_EPOCH_RECORD } from '@lions/sim';
import * as tuning from '../../packages/sim/src/tuning';

const SOURCE = readFileSync(join(__dirname, '../../packages/sim/src/determinism.test.ts'), 'utf8');

/** Every named pin (`const X_PIN = 123;`) and every unnamed golden (`.hash()).toBe(123456789)`), as sorted `name=value` pairs. */
function goldenPins(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^const ([A-Z][A-Z0-9_]*PIN[A-Z0-9_]*) = (\d+);/gm)) out.push(`${m[1]}=${m[2]}`);
  for (const m of source.matchAll(/\.hash\(\)\)\.toBe\((\d{8,})\)/g)) out.push(`hash=${m[1]}`);
  return [...new Set(out)].sort();
}
/** The tuning module's values, as one pin: every non-function export, by name, serialised by value (Map and Set included). */
function tuningPin(mod: Readonly<Record<string, unknown>>): string {
  const plain = (_k: string, v: unknown): unknown => (v instanceof Map ? ['Map', [...v]] : v instanceof Set ? ['Set', [...v]] : typeof v === 'bigint' ? `${v}n` : v);
  const parts = Object.keys(mod)
    .sort()
    .filter((k) => typeof mod[k] !== 'function')
    .map((k) => `${k}:${JSON.stringify(mod[k], plain)}`);
  return `tuning=${fnv1a32(parts.join('|')) >>> 0}/${parts.length}`;
}
/**
 * The data a mission's sim and runtime are built from, as paths under the repository root: a directory is read recursively, so a new file
 * in one is in the pin with no edit here. `data/locales/` is not here (text overlays), nor `vfx`, `audio`, `palette` and the rest
 * (presentation), nor `campaign` and `accounts` (a save freezes its campaign inputs; `min_win_seconds` is the playtest's).
 */
export const SIM_CONTENT_DIRS = [
  'data/units', 'data/structures.json', 'data/devices.json', 'data/maps', 'data/missions', 'data/formations',
  'data/doctrines', 'data/versus', 'data/difficulty', 'data/challenges', 'data/computer', 'data/layouts',
] as const;
const ROOT = join(__dirname, '../..');
function jsonFiles(rel: string): string[] {
  const abs = join(ROOT, rel);
  if (!statSync(abs).isDirectory()) return rel.endsWith('.json') ? [rel] : [];
  return readdirSync(abs).sort().flatMap((f) => jsonFiles(`${rel}/${f}`));
}
/** Keys a mission shows and the sim never plays: its name, briefing, objective text, a trigger's label and a `say` line's text,
 *  and (GH-2236) the story-voice `dispatch` and `aftermath`, the board's `hostages_place` and the deploy screen's `briefing_video`.
 *  Stripped by NAME at any depth when the value is a string (sim-guard, GH-2208 review F4): every such path is presentation today
 *  (checked against mission.schema.json); a future play field with one of these names would need a by-path strip instead.
 *  The four GH-2236 names are top-level `MissionJson` fields that no code in packages/sim reads (no property access, no
 *  destructuring; the runtime snapshot holds the mission as a `ref` row, never its text); only packages/app and packages/data do. */
const MISSION_TEXT_KEYS = new Set(['name', 'briefing', 'briefing_image', 'label', 'text', 'dispatch', 'aftermath', 'hostages_place', 'briefing_video']);
function stripMissionText(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripMissionText);
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => !(MISSION_TEXT_KEYS.has(k) && typeof x === 'string')).map(([k, x]) => [k, stripMissionText(x)]));
}
/** A map's top-level blocks that say how it is DRAWN and that `parseMap` hands to the app and the renderer only: the valley
 *  `backdrop` (GH-161) and the `land` block (GH-3187: cliffs, plants, ground, trees). Neither reaches `applyTerrain` or the sim, so
 *  turning one on for a map changes no play and must not ask for a sim-epoch history line. `terrain`, `grove` and `wind` are
 *  presentation too and stay in the pin, as they always were: this set is not "everything drawn", only what was added since. */
const MAP_DRAWN_BLOCKS = new Set(['backdrop', 'land']);
/** What the pin reads of one file: its parsed JSON, minus the text (missions) or the drawn-only blocks (maps). */
export function contentOf(rel: string, json: unknown): unknown {
  if (rel.startsWith('data/missions/')) return stripMissionText(json);
  if (rel.startsWith('data/maps/') && typeof json === 'object' && json !== null && !Array.isArray(json)) {
    return Object.fromEntries(Object.entries(json).filter(([k]) => !MAP_DRAWN_BLOCKS.has(k)));
  }
  return json;
}
/** The shipped content, as one pin: `content=<fnv of the canonical {path: content} map>/<file count>`. */
export function contentPin(files: Readonly<Record<string, unknown>>): string {
  const keys = Object.keys(files).sort();
  const body = Object.fromEntries(keys.map((k) => [k, contentOf(k, files[k])]));
  return `content=${fnv1a32(canonicalJson(body)) >>> 0}/${keys.length}`;
}
const shippedFiles = (): Record<string, unknown> =>
  Object.fromEntries(SIM_CONTENT_DIRS.flatMap((d) => jsonFiles(d)).map((rel) => [rel, JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as unknown]));

const fingerprintOf = (pins: readonly string[]): number => fnv1a32(pins.join(';')) >>> 0;
const allPins = (): string[] => [...goldenPins(SOURCE), tuningPin(tuning), contentPin(shippedFiles())].sort();
const EPOCH_SOURCE = readFileSync(join(__dirname, '../../packages/sim/src/sim-epoch.ts'), 'utf8');
/** The `Epoch N, fingerprint F` mentions in `sim-epoch.ts`'s history comments, in file order. */
export function historyLines(source: string): { epoch: number; fingerprint: number }[] {
  const out: { epoch: number; fingerprint: number }[] = [];
  for (const line of source.split('\n')) {
    if (!/^\s*\/\//.test(line)) continue;
    for (const m of line.matchAll(/Epoch (\d+), fingerprint (\d+)/g)) out.push({ epoch: Number(m[1]), fingerprint: Number(m[2]) });
  }
  return out;
}

describe('the sim epoch follows the golden pins (GH-1393 G9)', () => {
  it('finds the pins it is meant to guard: a broken pattern would pass for any sim change', () => {
    const pins = goldenPins(SOURCE);
    const names = pins.map((p) => p.split('=')[0]);
    for (const n of ['ECONOMY_PIN', 'ECONOMY_PIN_RELIEF', 'WOUNDED_WORLD_PIN', 'FORMATION_WORLD_PIN']) expect(names, n).toContain(n);
    expect(pins.filter((p) => p.startsWith('hash=')).length).toBeGreaterThanOrEqual(3);
  });

  it('the fingerprint recorded beside the epoch is the one the pins hash to; if this fails, bump SIM_EPOCH_RECORD.epoch and its fingerprint in one edit', () => {
    expect(fingerprintOf(allPins())).toBe(SIM_EPOCH_RECORD.fingerprint);
  });

  it('the tuning pin reads values: a changed number moves it, a comment-only or unrelated change does not, and it covers the whole module', () => {
    const base = tuningPin(tuning);
    const count = Number(base.split('/')[1]);
    expect(count).toBeGreaterThan(100); // 168 exports today, most of them values
    // a changed value moves it (the constructed input that makes the check fail)
    const edited = { ...tuning, [Object.keys(tuning).find((k) => typeof (tuning as Record<string, unknown>)[k] === 'number') ?? '']: 12345.5 };
    expect(tuningPin(edited)).not.toBe(base);
    // a function export, or the same values in another key order, is not a change
    expect(tuningPin({ ...tuning, someFunction: () => 1 })).toBe(base);
    expect(tuningPin(Object.fromEntries(Object.entries(tuning).reverse()))).toBe(base);
    // an object value is read inside, not by reference
    expect(tuningPin({ a: { x: 1 } })).not.toBe(tuningPin({ a: { x: 2 } }));
    expect(tuningPin({ a: new Map([[1, 2]]) })).not.toBe(tuningPin({ a: new Map([[1, 3]]) }));
  });

  it('the newest history line in sim-epoch.ts names the record (GH-2208): a fingerprint edit with no line saying why is red', () => {
    const lines = historyLines(EPOCH_SOURCE);
    expect(lines.length).toBeGreaterThan(5);
    // Only comments count: a code line or a string that spells one is not a history line.
    expect(historyLines('const s = "Epoch 9, fingerprint 1";\n// Epoch 8, fingerprint 2: why')).toEqual([{ epoch: 8, fingerprint: 2 }]);
    expect(lines.at(-1), 'add a `// Epoch N, fingerprint F: why` line to packages/sim/src/sim-epoch.ts for the record you wrote').toEqual(SIM_EPOCH_RECORD);
  });

  it('the content pin (GH-2208) reads the data the sim plays, by value: one unit field moves it, text and backdrop do not', () => {
    const files = shippedFiles();
    const base = contentPin(files);
    const count = Number(base.split('/')[1]);
    expect(count).toBeGreaterThan(150); // 190 files today
    for (const d of SIM_CONTENT_DIRS) expect(Object.keys(files).some((k) => k === d || k.startsWith(`${d}/`)), d).toBe(true);
    // The falsification GH-2208 asks for: PR 1968's one field, a medic's tend radius, moves the pin (and so the fingerprint).
    const medic = 'data/units/kdf/inf_medic_squad.json';
    const m = structuredClone(files[medic]) as { rescue: Record<string, unknown> };
    m.rescue.tend_radius_tiles = Number(m.rescue.tend_radius_tiles ?? 0) + 8; // differs from whatever ships
    expect(contentPin({ ...files, [medic]: m })).not.toBe(base);
    // A mission's objective text, a trigger's label and a map's backdrop are not play.
    const mission = 'data/missions/beit_sahwan_2_foothold.json';
    const ms = structuredClone(files[mission]) as { name: string; objectives: { text: string }[]; triggers: { label?: string; on: unknown }[] };
    ms.name += ' (renamed)';
    ms.objectives[0].text += ' (reworded)';
    ms.triggers[0].label = 'relabelled';
    expect(contentPin({ ...files, [mission]: ms })).toBe(base);
    const map = Object.keys(files).find((k) => k.startsWith('data/maps/') && (files[k] as { backdrop?: unknown }).backdrop !== undefined) ?? '';
    expect(map, 'a shipped map with a backdrop block').not.toBe('');
    expect(contentPin({ ...files, [map]: { ...(files[map] as object), backdrop: { kit: 'other', pieces: [] } } })).toBe(base);
    // Nor is a map's land block (GH-3187): Tel Marum drawn with cut cliffs plays as Tel Marum. Its ridge tiles are play.
    const marum = 'data/maps/tel_marum.json';
    const tm = files[marum] as { rows: string[]; land?: object };
    // The file carries its block now, so the two ways it could move the pin: the block taken out, and another block.
    expect(tm.land).toEqual({ cliffs: 'blocks', outline: 'strong', plants: 'clumps', ground: 'calm', trees: 'olive' });
    const bare: { rows: string[]; land?: object } = { ...tm };
    delete bare.land;
    expect(contentPin({ ...files, [marum]: bare })).toBe(base);
    expect(contentPin({ ...files, [marum]: { ...tm, land: { cliffs: 'blocks' } } })).toBe(base);
    expect(tm.rows[0]).toContain('^');
    expect(contentPin({ ...files, [marum]: { ...tm, rows: [tm.rows[0].replace('^', '.'), ...tm.rows.slice(1)] } })).not.toBe(base);
    // ...but what a trigger does, and a new file, are.
    const mt = structuredClone(files[mission]) as { triggers: { on: unknown }[] };
    mt.triggers[0].on = { kind: 'never' };
    expect(contentPin({ ...files, [mission]: mt })).not.toBe(base);
    expect(contentPin({ ...files, 'data/units/kdf/zz_new.json': { id: 'zz_new' } })).not.toBe(base);
    // Key order and formatting are not a change (the files are parsed and written canonically).
    expect(contentPin(Object.fromEntries(Object.entries(files).reverse()))).toBe(base);
  });

  it('the content pin ignores a mission\'s display-only lines (GH-2236) and still reads a wave\'s count', () => {
    const files = shippedFiles();
    const base = contentPin(files);
    // Mina Sahil IV authors all three display-only lines and a wave with counts, so one file exercises both halves.
    const mission = 'data/missions/mina_sahil_4_clearance.json';
    type Ms = { dispatch?: string; aftermath?: string; hostages_place?: string; briefing_video?: string; enemy: { waves: { units: { count: number }[] }[] } };
    const shipped = files[mission] as Ms;
    for (const k of ['dispatch', 'aftermath', 'hostages_place'] as const) expect(typeof shipped[k], `${mission} authors ${k}`).toBe('string');
    // A copy-only edit to each display-only line leaves the pin, so a dispatch or aftermath rewrite needs no epoch record.
    for (const k of ['dispatch', 'aftermath', 'hostages_place', 'briefing_video'] as const) {
      const ms = structuredClone(shipped);
      ms[k] = `${ms[k] ?? ''} (reworded)`;
      expect(contentPin({ ...files, [mission]: ms }), k).toBe(base);
    }
    // ...but one more body in one wave is play, and moves it.
    const mw = structuredClone(shipped);
    mw.enemy.waves[0].units[0].count += 1;
    expect(contentPin({ ...files, [mission]: mw })).not.toBe(base);
  });

  it('the epoch is a positive integer and is the one the record holds', () => {
    expect(Number.isInteger(SIM_EPOCH) && SIM_EPOCH >= 1).toBe(true);
    expect(SIM_EPOCH).toBe(SIM_EPOCH_RECORD.epoch);
  });
});
