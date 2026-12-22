// The versus probe's per-seed file (`--per-seed=<file>`, GH-859 P1b Task 7) and the one reader of it, the
// S4 gate (`s4-gate.ts`). A shared leaf: types and a validator, no sim, so the gate imports nothing heavy.
//
// One file is one probe invocation. It names what was played (the seat table, the cap, the formation arm, the overrides)
// so the gate can refuse a pairing that is not a pairing, and per cell, per seed, the winning END, how the
// game ended and its length. A cell's key is `<map> <cell name> <world>`: the same map and spawn order in
// the placed-force world, the economy world and a tunnel cell are different cells.

import type { Finish, RescueBuy } from './versus-probe';

export const PER_SEED_SCHEMA = 'versus-per-seed/1';

/** One game. `winner` is the END (0 friendly/west, 1 hostile/east), null for a draw. */
export interface PerSeedRow {
  /** The game's index within the cell: seedOf(n) is `seed`. */
  n: number;
  seed: number;
  winner: 0 | 1 | null;
  by: Finish;
  ticks: number;
}

export interface PerSeedCell {
  /** `<map> <cell name> <world>`: unique within a file. */
  key: string;
  map: string;
  /** `<faction>/<faction>` by END, friendly first. */
  arr: string;
  /** `placed`, `economy` or `tunnel-<cell>`. */
  world: string;
  rows: PerSeedRow[];
}

export interface PerSeedFile {
  schema: typeof PER_SEED_SCHEMA;
  seedFrom: number;
  seeds: number;
  rules: 'room' | 'default';
  capSeconds: number;
  /** The formation arm the file was played under: null is the baseline game. `ends` is [friendly, hostile].
   *  `looseAir: 'separate'` is written on a ONE-end arm (S4 (c)) played since the lead's Q2 ruling (GH-859 P1c): the
   *  loose end orders its aircraft with a separate attack-move. A one-end file without it was played with the aircraft
   *  inside the one combined order, a different comparator, and the gate refuses to pair it. */
  formation: { id: string; ends: [boolean, boolean]; looseAir?: 'separate' } | null;
  /** The commit id of the sim that played the file (`build-stamp.ts`, GH-1889 T0), `<sha>+dirty` when its tree had
   *  uncommitted changes. Absent on a file played before T0: the formation arm of the gate does not read it, and the
   *  build arm refuses a file without it. */
  build?: string;
  /** The probe's in-memory overrides the file was played under (GH-2294, M-6). Absent on a file played before GH-2294:
   *  that file is UNRECORDED, and the gate pairs it only with files that record no override at all. */
  overrides?: PerSeedOverrides;
  /** GH-2298: `true` when the placed-force world played the aircraft-only end rule (`--air-only`); absent when it did not (every file
   *  before it). An economy or tunnel file plays the rule whatever this says: its world is a room's own. */
  airOnly?: true;
  cells: PerSeedCell[];
}

/** The overrides one probe invocation played under (GH-2294, M-6), one field per flag: `--start` (start purses, KDF then
 *  Sarim), `--pop-cap` (population caps, the same order), `--rate-scale` (every income zone's rate, a whole percent) and
 *  `--rescue-buy` (the KDF seat's medic purchase mode).
 *
 *  The choice: ALWAYS WRITTEN. The probe writes all four fields in every file, and `null` means the flag was NOT GIVEN
 *  (the shipped data; for `rescueBuy`, the probe's `RESCUE_BUY_DEFAULT`). `null` is about the flag, not the value: a
 *  file played with `--rate-scale=100` records 100, and the gate refuses to pair it with one that records null, though
 *  both read the shipped rates; that costs at worst a replay, never a false pairing. A file with no `overrides` key was
 *  played before GH-2294 and is UNRECORDED: it parses, and the gate pairs it with a file whose four fields are all null
 *  (the probe run with none of the flags) and refuses it beside one that records any of them. */
export interface PerSeedOverrides {
  start: [number, number] | null;
  popCap: [number, number] | null;
  rateScalePercent: number | null;
  rescueBuy: RescueBuy | null;
}

/** The overrides of a probe run with none of the four flags. */
export const NO_OVERRIDES: PerSeedOverrides = { start: null, popCap: null, rateScalePercent: null, rescueBuy: null };

/** The file one probe invocation writes: the played-game fields, the formation arm, the overrides, the cells, and the
 *  build stamp. `overrides` is required here, so a writer cannot leave a new file unrecorded. */
export function perSeedFileOf(f: Omit<PerSeedFile, 'schema' | 'build' | 'overrides'> & { overrides: PerSeedOverrides }, build: string): PerSeedFile {
  return { schema: PER_SEED_SCHEMA, ...f, build };
}

const FINISHES: readonly string[] = ['annihilation', 'mutual', 'stalemate', 'cap', 'airOnly'];
/** `--rescue-buy`'s modes, as `versus-probe.ts`'s `RescueBuy` spells them. */
const RESCUE_BUYS: readonly RescueBuy[] = ['reserve', 'after', 'before', 'save', 'opening', 'off'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The file, checked to the field; a sentence per fault. `where` names the file in the sentences. */
export function parsePerSeed(raw: unknown, where: string): { file: PerSeedFile; faults: string[] } {
  const faults: string[] = [];
  const bad = (m: string): void => { faults.push(`${where}: ${m}`); };
  const empty: PerSeedFile = { schema: PER_SEED_SCHEMA, seedFrom: 0, seeds: 0, rules: 'room', capSeconds: 0, formation: null, cells: [] };
  if (!isObj(raw)) { bad('not a JSON object'); return { file: empty, faults }; }
  if (raw.schema !== PER_SEED_SCHEMA) bad(`schema is ${JSON.stringify(raw.schema)}, not ${PER_SEED_SCHEMA}`);
  if (!Number.isInteger(raw.seedFrom)) bad('seedFrom is not a whole number');
  if (!Number.isInteger(raw.seeds)) bad('seeds is not a whole number');
  if (raw.rules !== 'room' && raw.rules !== 'default') bad('rules is not room or default');
  if (typeof raw.capSeconds !== 'number') bad('capSeconds is not a number');
  let formation: PerSeedFile['formation'] = null;
  if (raw.formation !== null) {
    const f = raw.formation;
    if (isObj(f) && typeof f.id === 'string' && Array.isArray(f.ends) && f.ends.length === 2 && f.ends.every((e) => typeof e === 'boolean')) {
      formation = { id: f.id, ends: [f.ends[0] as boolean, f.ends[1] as boolean] };
      if (f.looseAir === 'separate') formation.looseAir = 'separate';
      else if (f.looseAir !== undefined) bad('formation.looseAir is neither absent nor "separate"');
    } else bad('formation is neither null nor {id, ends: [boolean, boolean]}');
  }
  if (raw.build !== undefined && (typeof raw.build !== 'string' || raw.build.trim() === '')) bad('build is neither absent nor a non-empty string');
  // The overrides (GH-2294): absent is an unrecorded file; present, every field is checked on its own.
  let overrides: PerSeedOverrides | undefined;
  if (raw.overrides !== undefined) {
    const o = raw.overrides;
    if (!isObj(o)) bad('overrides is neither absent nor an object');
    else {
      const pairOf = (v: unknown): [number, number] | null | undefined =>
        (v === null ? null : Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && (n as number) >= 0) ? [v[0] as number, v[1] as number] : undefined);
      const start = pairOf(o.start);
      if (start === undefined) bad('overrides.start is neither null nor [kdf, sarim] as two whole numbers');
      const popCap = pairOf(o.popCap);
      if (popCap === undefined) bad('overrides.popCap is neither null nor [kdf, sarim] as two whole numbers');
      const rate = o.rateScalePercent;
      const rateOk = rate === null || (Number.isInteger(rate) && (rate as number) >= 0);
      if (!rateOk) bad('overrides.rateScalePercent is neither null nor a whole percent');
      const rescue = o.rescueBuy;
      const rescueOk = rescue === null || RESCUE_BUYS.includes(rescue as RescueBuy);
      if (!rescueOk) bad(`overrides.rescueBuy is neither null nor one of ${RESCUE_BUYS.join(', ')}`);
      if (start !== undefined && popCap !== undefined && rateOk && rescueOk) {
        overrides = { start, popCap, rateScalePercent: rate as number | null, rescueBuy: rescue as RescueBuy | null };
      }
    }
  }
  if (raw.airOnly !== undefined && raw.airOnly !== true) bad('airOnly is neither absent nor true');
  const cells: PerSeedCell[] = [];
  if (!Array.isArray(raw.cells)) bad('cells is not an array');
  else {
    raw.cells.forEach((c: unknown, i) => {
      if (!isObj(c) || typeof c.key !== 'string' || typeof c.map !== 'string' || typeof c.arr !== 'string' || typeof c.world !== 'string' || !Array.isArray(c.rows)) {
        bad(`cell ${i} lacks key, map, arr, world or rows`);
        return;
      }
      const rows: PerSeedRow[] = [];
      c.rows.forEach((r: unknown, j) => {
        if (!isObj(r) || !Number.isInteger(r.n) || !Number.isInteger(r.seed) || !(r.winner === 0 || r.winner === 1 || r.winner === null)
          || typeof r.by !== 'string' || !FINISHES.includes(r.by) || !Number.isInteger(r.ticks)) {
          bad(`cell ${c.key as string} row ${j} is not {n, seed, winner: 0|1|null, by, ticks}`);
          return;
        }
        rows.push({ n: r.n as number, seed: r.seed as number, winner: r.winner, by: r.by as Finish, ticks: r.ticks as number });
      });
      cells.push({ key: c.key, map: c.map, arr: c.arr, world: c.world, rows });
    });
  }
  return {
    file: faults.length > 0 ? empty : {
      schema: PER_SEED_SCHEMA, seedFrom: raw.seedFrom as number, seeds: raw.seeds as number, rules: raw.rules as 'room' | 'default',
      capSeconds: raw.capSeconds as number, formation, ...(typeof raw.build === 'string' ? { build: raw.build } : {}),
      ...(raw.airOnly === true ? { airOnly: true as const } : {}), ...(overrides !== undefined ? { overrides } : {}), cells,
    },
    faults,
  };
}
