// GH-2849 (officers S12): what each field commander buys on the backtest's own fights. The report below is REPORT-ONLY.
// But `townRun` (Maya's plan) and `veteran` are also what `pnpm balance`'s gate runs (`officer-step.ts`): a change there moves it. Run: pnpm --filter @lions/tools exec tsx src/backtest/officer-probes.ts
//   [--seeds=60] [--only=maya,sagi,ronen,dalia] [--no-max]     (--only=gate prints one table: what the gate lets by)
//
// The ruling it reads against (GH-298, G-NUM `docs/campaign/heroes/numbers.md`): an officer buys AT MOST ONE ratio step. 1:1 with
// an officer, with or without smoke, must still fail (<= 25%). G-NUM measured this on 2 Oct with an emulation; this is the sim's
// own code. The officers are read from `data/units/kdf`, the shipped files, never retyped here.
//
// Every urban arm is `urbanAssault`'s own town, plan and seeds, through its hooks. The officer is spawned LAST, so every other
// unit keeps its id and its random stream and an arm is paired seed for seed with the same fight without him. A win counts rifle
// squads only toward the 25% still standing: `urbanAssault`'s own `won` would count the officer as a squad.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sim, TICKS_PER_SECOND, fx, type UnitTypeJson } from '@lions/sim';
import { countAlive, units, unitsAtMaxTier, withRoster } from './harness';
import { urbanAssault } from './targets';
import { isMain } from '../../is-main.mjs';

const KDF = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'units', 'kdf');
export const officer = (id: string): UnitTypeJson => JSON.parse(readFileSync(join(KDF, `${id}.json`), 'utf8')) as UnitTypeJson;
/** Him with no command: the same body, no aura and no orders. */
const bodyOnly = (o: UnitTypeJson): UnitTypeJson => ({ ...o, aura: undefined, orders: undefined, abilities: [] });
/** Maya after six missions: both service steps (radius 5 to 6, a third rally). The strongest Maya a player can field. */
export function veteran(o: UnitTypeJson): UnitTypeJson {
  const c = structuredClone(o);
  const area = c.aura?.area?.[0];
  if (area === undefined || c.orders?.rally === undefined) throw new Error(`${o.id}: no presence or no rally to raise`);
  area.radius += 1;
  c.orders.rally.charges += 1;
  return c;
}

const WEST = 32768;
const tile = (v: number): number => v / 65536;
const dist = (sim: Sim, a: number, b: number): number =>
  Math.hypot(tile(sim.state.posX[a] - sim.state.posX[b]), tile(sim.state.posY[a] - sim.state.posY[b]));
const up = (sim: Sim, id: number): boolean => sim.state.alive[id] === 1;

// ---- the urban town -----------------------------------------------------------------------------------------------------

/** 'follow': three tiles behind group 1's lead, giving her orders (G-NUM §2.3's plan). 'fight': attack-moves with group 1.
 *  'strike': no officer; one defender, rotating by seed, is dead at tick 0 (the best a free priority call could do). */
export type TownPlan = 'follow' | 'fight' | 'strike';
export interface TownArm {
  name: string;
  who: UnitTypeJson | null;
  plan?: TownPlan;
}
export interface TownRun {
  won: boolean;
  /** `urbanAssault`'s own verdict, which counts every living unit of side 0. */
  raw: boolean;
  officerId: number;
  squads: readonly number[];
  rallies: number;
  assaults: number;
  officerDown: boolean;
}

/** Group 1's block front, as `URBAN_FRONTS[0]` in `targets.ts`. */
const FRONT: readonly [number, number] = [27.5, 8];
const DEFENDERS = 6;

export function townRun(arm: TownArm, attackers: number, seed: number, smoke: boolean): TownRun {
  let world: Sim | null = null;
  let id = -1;
  let squads: readonly number[] = [];
  const out = urbanAssault(attackers, seed, smoke, undefined, {
    setup: (sim, groups) => {
      world = sim;
      squads = groups.flat();
      if (arm.plan === 'strike') {
        const foes: number[] = [];
        for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1) foes.push(i);
        sim.debugKill(foes[seed % foes.length]);
      }
      if (arm.who === null) return;
      id = sim.spawn(sim.addUnitType(arm.who), 0, fx.from(1), fx.from(3));
      if (arm.plan === 'fight') sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.fromInt(36), y: fx.fromInt(7), sweep: true });
    },
    tick: (sim, t, groups) => {
      if (arm.who === null || arm.plan !== 'follow' || !up(sim, id)) return;
      const lead = groups[0].find((g) => up(sim, g)) ?? groups.flat().find((g) => up(sim, g));
      if (lead === undefined) return;
      if (t % 40 === 0) sim.queueCommand({ kind: 'move', ids: [id], x: fx.max(fx.from(0.5), sim.state.posX[lead] - fx.from(3)), y: sim.state.posY[lead] });
      if (t % 10 !== 0 || sim.state.pinned[id] === 1) return;
      const rally = sim.officerOrderOf(id, 'rally');
      if (rally !== null && rally.charges > 0 && t >= rally.readyTick) {
        const shaken = groups.flat().filter((g) => up(sim, g) && dist(sim, id, g) <= 4 && (sim.state.pinned[g] === 1 || sim.state.routed[g] === 1));
        if (shaken.length >= 2) sim.queueCommand({ kind: 'rally', officer: id });
      }
      const assault = sim.officerOrderOf(id, 'assault_order');
      if (assault !== null && assault.charges > 0) {
        const near = groups.flat().filter((g) => up(sim, g) && dist(sim, id, g) <= 6);
        const range = Math.hypot(tile(sim.state.posX[lead]) - FRONT[0], tile(sim.state.posY[lead]) - FRONT[1]);
        if (near.length > 0 && range <= 8) sim.queueCommand({ kind: 'assaultOrder', officer: id, squads: near });
      }
    },
  });
  if (world === null) throw new Error('officer probe: the town never called setup');
  const sim: Sim = world;
  const standing = squads.filter((g) => up(sim, g)).length;
  const spent = (a: 'rally' | 'assault_order', full: number): number => (id < 0 ? 0 : full - (sim.officerOrderOf(id, a)?.charges ?? full));
  return {
    won: countAlive(sim)[1] === 0 && standing >= Math.ceil(attackers * 0.25),
    raw: out.won,
    officerId: id,
    squads,
    rallies: spent('rally', arm.who?.orders?.rally?.charges ?? 0),
    assaults: spent('assault_order', arm.who?.orders?.assault_order?.charges ?? 0),
    officerDown: id >= 0 && !up(sim, id),
  };
}

export interface TownCell {
  wins: number;
  seeds: number;
  /** Seeds won with the arm that the no-officer arm lost, and the other way round. */
  gained: number;
  lost: number;
  rallies: number;
  assaults: number;
  officerDown: number;
  /** Seeds where the no-officer arm's verdict is not `urbanAssault`'s own at the seed `urbanRatio` and `urbanSmokeStep` use. */
  unlike: number;
}
export const CELLS = [
  { ratio: 1, smoke: false },
  { ratio: 1, smoke: true },
  { ratio: 2, smoke: false },
  { ratio: 2, smoke: true },
] as const;

/** Every arm on every cell, at the gate's own seeds (60000 + ratio x 1000 + s). The first arm is the one the others are paired to. */
export function townTable(arms: readonly TownArm[], seeds: number): TownCell[][] {
  const base = CELLS.map(() => [] as boolean[]);
  return arms.map((arm, ai) =>
    CELLS.map((c, ci) => {
      const cell: TownCell = { wins: 0, seeds, gained: 0, lost: 0, rallies: 0, assaults: 0, officerDown: 0, unlike: 0 };
      for (let s = 0; s < seeds; s++) {
        const r = townRun(arm, DEFENDERS * c.ratio, 60000 + c.ratio * 1000 + s, c.smoke);
        if (r.officerId >= 0 && r.squads.some((g) => g > r.officerId)) throw new Error('officer probe: the officer was not spawned last');
        if (ai === 0) base[ci].push(r.won);
        if (r.won) cell.wins++;
        if (arm.who === null && arm.plan === undefined) {
          const gate = urbanAssault(c.ratio === 1 ? 6 : 12, (c.ratio === 1 ? 61000 : 62000) + s, c.smoke).won;
          if (gate !== r.won || gate !== r.raw) cell.unlike++;
        }
        if (r.won && !base[ci][s]) cell.gained++;
        if (!r.won && base[ci][s]) cell.lost++;
        cell.rallies += r.rallies;
        cell.assaults += r.assaults;
        if (r.officerDown) cell.officerDown++;
      }
      return cell;
    })
  );
}

// ---- what the gate can notice -------------------------------------------------------------------------------------------------

/** The enforced clause (`officer-step.ts`) is "1:1 + Maya <= 25%", with and without smoke. This is how much extra force that clause lets by:
 *  the 1:1 fight at the gate's own seeds with `extra` more rifle squads, with and without her. Wins of `seeds`. */
export const EXTRA_SQUADS = [0, 1, 2, 3, 4, 5, 6] as const;
export function gateReach(who: UnitTypeJson | null, smoke: boolean, seeds: number): number[] {
  const arm: TownArm = { name: 'reach', who, plan: 'follow' };
  return EXTRA_SQUADS.map((extra) => {
    let wins = 0;
    for (let s = 0; s < seeds; s++) if (townRun(arm, DEFENDERS + extra, 61000 + s, smoke).won) wins++;
    return wins;
  });
}

// ---- holding a line (the defence, and Dalia's dig-in) -------------------------------------------------------------------

export interface HoldArm {
  name: string;
  who: UnitTypeJson | null;
  /** 'two': one order from two tiles behind the middle, which reaches the two middle squads. 'near': one order from one tile
   *  behind, which reaches all four. 'line': both charges, one from behind each half. Where she stands is the whole difference
   *  between the first two, so both are printed. */
  digIn?: 'two' | 'near' | 'line';
}
/** How the wave comes on: 'wide' two tiles apart over the whole map edge, so it arrives strung out; 'massed' one tile apart on the
 *  line's own front, so it arrives together. What a level of cover is worth depends on it, so both are printed. */
export const SHAPES = ['wide', 'massed'] as const;
export type Shape = (typeof SHAPES)[number];
/** Four rifle squads hold a line on `cover` against `wave` militia. Held: a squad alive at 240 s, routed or not (counting only squads still at the post lowers every breakpoint and changes no
 *  comparison, measured in review). He stands 2 tiles behind the
 *  middle, and digs in before the wave starts: every arm waits the same 35 s. */
export function holdRun(arm: HoldArm, cover: number, wave: number, seed: number, shape: Shape): { held: boolean; dug: number } {
  const sim = new Sim({ seed, width: 40, height: 28, capacity: 200 });
  const inf = sim.addUnitType(units.inf_squad);
  const mil = sim.addUnitType(units.militia_cell);
  for (let y = 8; y < 20; y++) sim.setCover(10, y, cover);
  const line = [0, 1, 2, 3].map((k) => sim.spawn(inf, 0, fx.from(10.5), fx.from(11.5 + k * 1.5)));
  const foes = Array.from({ length: wave }, (_, k) => {
    const [row, y] = shape === 'wide' ? [12, 2.5 + (k % 12) * 2] : [6, 11.25 + (k % 6)];
    return sim.spawn(mil, 1, fx.from(32.5 + Math.floor(k / row) * 1.5), fx.from(y), WEST);
  });
  const y = arm.digIn === 'line' ? 12.25 : 13.75;
  const id = arm.who === null ? -1 : sim.spawn(sim.addUnitType(arm.who), 0, fx.from(arm.digIn === 'near' ? 9.5 : 8.5), fx.from(y));
  if (arm.digIn !== undefined) sim.queueCommand({ kind: 'digIn', officer: id });
  if (arm.digIn === 'line') sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(8.5), y: fx.from(15.25) });
  for (let t = 0; t < 35 * TICKS_PER_SECOND; t++) {
    if (t === 10 * TICKS_PER_SECOND && arm.digIn === 'line') sim.queueCommand({ kind: 'digIn', officer: id });
    sim.tick();
  }
  const dug = line.filter((g) => sim.isDugIn(g)).length;
  sim.queueCommand({ kind: 'attackMove', ids: foes, x: fx.from(10.5), y: fx.from(13.75), sweep: true });
  for (let t = 0; t < 240 * TICKS_PER_SECOND; t++) {
    sim.tick();
    if ((t & 31) === 0 && (line.every((g) => !up(sim, g)) || foes.every((f) => !up(sim, f)))) break;
  }
  return { held: line.some((g) => up(sim, g)), dug };
}

export const WAVES = [4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 20, 24] as const;
/** The wave half the lines hold against, interpolated; NaN when the table never crosses a half. */
export function breakpoint(held: readonly number[], seeds: number): number {
  for (let i = 1; i < held.length; i++) {
    const a = held[i - 1] / seeds;
    const b = held[i] / seeds;
    if (a >= 0.5 && b < 0.5) return WAVES[i - 1] + ((a - 0.5) / (a - b)) * (WAVES[i] - WAVES[i - 1]);
  }
  return NaN;
}

// ---- Sagi: observed fire ------------------------------------------------------------------------------------------------

/** `tubes` mortar teams shell `targets` cells 14 tiles off; he watches from 10 tiles off in every arm, so contact is the same and
 *  only his observer flag differs. Seconds until all are dead, 180 when they are not, and how many are dead by then. */
export function mortarRun(who: UnitTypeJson, tubes: number, targets: number, cover: number, seed: number): { seconds: number; killed: number } {
  const sim = new Sim({ seed, width: 40, height: 28, capacity: 32 });
  const mortar = sim.addUnitType(units.mortar_team);
  // Unarmed, so nobody walks or shoots back and the clock is the mortar's alone.
  const cell = sim.addUnitType({ ...units.militia_cell, weapons: [] });
  for (let y = 0; y < 28; y++) for (let x = 0; x < 40; x++) sim.setCover(x, y, cover);
  const foes = Array.from({ length: targets }, (_, k) => sim.spawn(cell, 1, fx.from(24.5 + (k % 2) * 1.5), fx.from(13.5 + Math.floor(k / 2) * 1.5), WEST));
  for (let k = 0; k < 2; k++) if (k < tubes) sim.spawn(mortar, 0, fx.from(10.5), fx.from(13.5 + k * 2));
  sim.spawn(sim.addUnitType({ ...who, weapons: [] }), 0, fx.from(14.5), fx.from(13.5));
  for (let t = 0; t < 180 * TICKS_PER_SECOND; t++) {
    sim.tick();
    if (foes.every((f) => !up(sim, f))) return { seconds: t / TICKS_PER_SECOND, killed: targets };
  }
  return { seconds: 180, killed: foes.filter((f) => !up(sim, f)).length };
}

// ---- Ronen: the armour fight ----------------------------------------------------------------------------------------------

export interface ArmourArm {
  name: string;
  lavis: number;
  who: UnitTypeJson | null;
}
export const ARMOUR_FOES: readonly { name: string; cover: number; force: readonly (readonly [string, number])[] }[] = [
  { name: '5 technicals', cover: 0, force: [['technical', 5]] },
  { name: '4 recoilless + 2 technicals, cover 1', cover: 1, force: [['recoilless_team', 4], ['technical', 2]] },
  { name: '4 ATGM cells, cover 2', cover: 2, force: [['atgm_cell', 4]] },
];
export function armourRun(arm: ArmourArm, foe: (typeof ARMOUR_FOES)[number], seed: number): { won: boolean; seconds: number; hullsLost: number } {
  const sim = new Sim({ seed, width: 48, height: 28, capacity: 32 });
  const lavi = sim.addUnitType(units.mbt_lavi);
  for (let y = 0; y < 28; y++) for (let x = 30; x < 46; x++) sim.setCover(x, y, foe.cover);
  const roster = units as Readonly<Record<string, UnitTypeJson | undefined>>;
  const foes: number[] = [];
  for (const [id, n] of foe.force) {
    const json = roster[id];
    if (json === undefined) throw new Error(`officer probe: no unit ${id}`);
    const type = sim.addUnitType(json);
    for (let k = 0; k < n; k++) foes.push(sim.spawn(type, 1, fx.from(34.5 + (foes.length % 2) * 3), fx.from(8.5 + foes.length * 2.2), WEST));
  }
  // One line abreast, his tank the last in it: every hull starts the same distance from the enemy, so an arm with more of
  // them is not held back by where the extra ones stand.
  const ours = Array.from({ length: arm.lavis }, (_, k) => sim.spawn(lavi, 0, fx.from(6.5), fx.from(5.5 + k * 3)));
  if (arm.who !== null) ours.push(sim.spawn(sim.addUnitType(arm.who), 0, fx.from(6.5), fx.from(5.5 + arm.lavis * 3)));
  sim.queueCommand({ kind: 'attackMove', ids: ours, x: fx.from(38), y: fx.from(14), sweep: true });
  let t = 0;
  for (; t < 240 * TICKS_PER_SECOND; t++) {
    sim.tick();
    if (foes.every((f) => !up(sim, f)) || ours.every((o) => !up(sim, o))) break;
  }
  return { won: foes.every((f) => !up(sim, f)), seconds: t / TICKS_PER_SECOND, hullsLost: ours.filter((o) => !up(sim, o)).length };
}

// ---- the report -------------------------------------------------------------------------------------------------------------

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const cellName = (c: (typeof CELLS)[number]): string => `${c.ratio}:1${c.smoke ? '+smoke' : ''}`;

function printTown(label: string, arms: readonly TownArm[], seeds: number): void {
  console.log(`\nThe §5.7 town, ${label}, ${seeds} seeds. Wins (seeds gained / lost against no officer).`);
  console.log(`  ${'arm'.padEnd(34)}${CELLS.map((c) => cellName(c).padStart(17)).join('')}`);
  const rows = townTable(arms, seeds);
  rows.forEach((row, i) => {
    console.log(`  ${arms[i].name.padEnd(34)}${row.map((c) => `${c.wins}/${c.seeds} (+${c.gained} -${c.lost})`.padStart(17)).join('')}`);
    const orders = row.map((c) => `${(c.rallies / c.seeds).toFixed(1)} ral ${(c.assaults / c.seeds).toFixed(1)} asl`.padStart(17)).join('');
    if (row.some((c) => c.rallies + c.assaults > 0)) console.log(`  ${'  orders accepted a run'.padEnd(34)}${orders}`);
    if (row.some((c) => c.officerDown > 0)) console.log(`  ${'  officer down'.padEnd(34)}${row.map((c) => `${c.officerDown}/${c.seeds}`.padStart(17)).join('')}`);
  });
  const unlike = rows[0].map((c) => c.unlike);
  console.log(`  no officer against the gate's own town, seed for seed: ${unlike.every((n) => n === 0) ? 'the same on every seed' : `DIFFERENT on ${unlike.join(' / ')} seeds`}`);
}

function main(): void {
  const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const seeds = Number(arg('seeds') ?? 60);
  if (!Number.isInteger(seeds) || seeds < 1) throw new Error('--seeds must be a whole number above 0');
  const only = new Set((arg('only') ?? 'maya,sagi,ronen,dalia').split(','));
  const maya = officer('officer_infantry');
  const sagi = officer('officer_fires');
  const ronen = officer('officer_armour');
  const dalia = officer('officer_engineer');
  const none: TownArm = { name: 'no officer', who: null };
  const list = Array.from({ length: seeds }, (_, s) => s);
  console.log('REPORT ONLY: this table gates nothing. The gate is `officerStep`, in `pnpm balance`.');
  if (only.has('gate')) {
    const table = (label: string): void => {
      console.log(`\nWhat "1:1 + Maya <= 25%" lets by, ${label}: wins of ${seeds} at 1:1 with extra rifle squads (6 defenders; +6 is 2:1). 25% is ${Math.floor(seeds / 4)}.`);
      console.log(`  ${'arm'.padEnd(22)}${EXTRA_SQUADS.map((e) => `+${e}`.padStart(5)).join('')}`);
      for (const [name, who, smoke] of [['no officer', null, false], ['Maya', maya, false], ['no officer, smoke', null, true], ['Maya, smoke', maya, true]] as const) {
        console.log(`  ${name.padEnd(22)}${gateReach(who, smoke, seeds).map((w) => String(w).padStart(5)).join('')}`);
      }
    };
    table('base roster');
    if (!process.argv.includes('--no-max')) withRoster(unitsAtMaxTier(1), () => table('max tier'));
    return;
  }

  const town: TownArm[] = [none];
  if (only.has('maya')) {
    town.push(
      { name: 'Maya, body only', who: bodyOnly(maya), plan: 'follow' },
      { name: 'Maya', who: maya, plan: 'follow' },
      { name: 'Maya, both service steps', who: veteran(maya), plan: 'follow' }
    );
  }
  if (only.has('sagi')) town.push({ name: 'Sagi: a perfect free strike', who: null, plan: 'strike' });
  // Not Ronen as he is fielded: N-2 has his tank REPLACE a Lavi, and this town fields none. It is what the rule prevents.
  if (only.has('ronen')) town.push({ name: 'a free extra tank (N-2 bars it)', who: ronen, plan: 'fight' });
  if (only.has('dalia')) town.push({ name: 'Dalia, fighting', who: dalia, plan: 'fight' });
  printTown('base roster', town, seeds);
  if (!process.argv.includes('--no-max')) withRoster(unitsAtMaxTier(1), () => printTown('max tier', town, seeds));

  const holds: HoldArm[] = [{ name: 'no officer', who: null }];
  if (only.has('maya')) holds.push({ name: 'Maya, body only', who: bodyOnly(maya) }, { name: 'Maya', who: maya });
  if (only.has('dalia')) holds.push({ name: 'Dalia, no order', who: dalia }, { name: 'Dalia, one order, 2 back', who: dalia, digIn: 'two' },
      { name: 'Dalia, one order, 1 back', who: dalia, digIn: 'near' },
      { name: 'Dalia, both charges', who: dalia, digIn: 'line' });
  if (holds.length > 1) {
    for (const [cover, shape] of [[0, 'wide'], [0, 'massed'], [1, 'wide'], [1, 'massed']] as const) {
      console.log(`\nHolding: 4 rifle squads on cover ${cover}, a ${shape} militia wave, held at 240 s, of ${seeds}. Force x = breakpoint against no officer.`);
      console.log(`  ${'arm'.padEnd(26)}${WAVES.map((w) => `W${w}`.padStart(5)).join('')}   half   force  squads dug`);
      let first = NaN;
      for (const arm of holds) {
        const dug: number[] = [];
        const held = WAVES.map((w) => list.filter((s) => {
          const r = holdRun(arm, cover, w, 71000 + w * 1000 + s, shape);
          dug.push(r.dug);
          return r.held;
        }).length);
        const half = breakpoint(held, seeds);
        if (arm.who === null) first = half;
        console.log(`  ${arm.name.padEnd(26)}${held.map((h) => String(h).padStart(5)).join('')}  ${half.toFixed(1).padStart(5)}  x${(half / first).toFixed(2)}  ${mean(dug).toFixed(1)}`);
      }
    }
  }

  if (only.has('sagi')) {
    console.log(`\nSagi: mortar fire at 14 tiles, mean seconds (180 = the cap) and cells dead, ${seeds} seeds. x = dead a second against one unobserved tube.`);
    for (const [n, cover] of [[1, 2], [1, 0], [4, 1]] as const) {
      const row = (who: UnitTypeJson, tubes: number): string => {
        const rs = list.map((k) => mortarRun(who, tubes, n, cover, 72000 + k));
        const sec = mean(rs.map((x) => x.seconds));
        const killed = mean(rs.map((x) => x.killed));
        first ||= killed / sec;
        return `${sec.toFixed(1)} s, ${killed.toFixed(2)} dead (x${(killed / sec / first).toFixed(2)})`;
      };
      let first = 0;
      console.log(`  ${n} cell${n > 1 ? 's' : ''}, cover ${cover}: 1 tube ${row(bodyOnly(sagi), 1)}   observed ${row(sagi, 1)}   2 tubes ${row(bodyOnly(sagi), 2)}`);
    }
  }

  if (only.has('ronen')) {
    const plain = bodyOnly(ronen);
    const arms: ArmourArm[] = [
      { name: '3 Lavis', lavis: 3, who: null },
      { name: '4 Lavis', lavis: 4, who: null },
      { name: '2 Lavis + Ronen (N-2: he replaces one)', lavis: 2, who: ronen },
      { name: '3 Lavis + Ronen, no aura', lavis: 3, who: plain },
      { name: '3 Lavis + Ronen', lavis: 3, who: ronen },
      { name: '5 Lavis', lavis: 5, who: null },
      { name: '6 Lavis', lavis: 6, who: null },
    ];
    for (const foe of ARMOUR_FOES) {
      console.log(`\nRonen: against ${foe.name}, ${seeds} seeds, 240 s cap.`);
      for (const arm of arms) {
        const r = list.map((s) => armourRun(arm, foe, 73000 + s));
        console.log(`  ${arm.name.padEnd(42)} won ${String(r.filter((x) => x.won).length).padStart(3)}/${seeds}   ${mean(r.map((x) => x.seconds)).toFixed(1).padStart(6)} s   ${mean(r.map((x) => x.hullsLost)).toFixed(2)} hulls lost`);
      }
    }
  }
  console.log('\nNot measured here: Dalia\'s prove-the-route and work rates, Ronen\'s smoke-and-bound, a real priority call in play.');
}

if (isMain(import.meta.url, process.argv[1])) main();
