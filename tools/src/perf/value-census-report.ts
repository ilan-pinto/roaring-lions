// The unit value gate's report (GH-2048): cells in, table lines, summary lines and an exit decision out. Pure: the harness
// (`value-census.ts`) does the browser and the files, this does every word it prints and every exit code, so a test pins both.
//
// REPORT-ONLY. Without `--gate` the exit is 0 unless the instrument itself failed (2). `--gate` needs an explicit `--bar`:
// no bar is hard-coded as a gate (spec section 4). The labels LOW / MID / OK are the `rts-art-direction` skill's estimate (15 to
// 25% in linear luminance, on at least the top surface or the outline), an inference with no sourced rule; they are a print
// label and nothing more.

import {
  PROVISIONAL_LOW_BELOW,
  PROVISIONAL_OK_FROM,
  barsFor,
  cellValue,
  classify,
  type Bars,
  type LabelBasis,
  type ShadowReading,
  type UnitReading,
  type ValueLabel,
} from './value-gate-metrics';
import { CLASS_LABEL, GROUND_CLASSES, UNIT_CLASSES, type UnitClass } from './value-census-fixture';

export interface CellRecord {
  theme: string;
  type: string;
  cls: UnitClass;
  faction: string;
  ground: string;
  /** Null: no unit pixels or no ground left in the annulus (a missing read, which fails the run). */
  body: UnitReading | null;
  shadow: ShadowReading | null;
}

export type CellLabel = ValueLabel | 'n/a' | 'none';

export function labelOf(cell: CellRecord | undefined, bars: Bars, basis: LabelBasis): CellLabel {
  if (cell === undefined) return 'n/a';
  if (cell.body === null) return 'none';
  return classify(cellValue(cell.body, basis), bars);
}

const SIGN = { '-1': '-', '0': '=', '1': '+' } as const;
const f2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : 'inf');

/** `V_body/V_top` and the sign (+ the unit is lighter than its ground, - darker, = equal), then its label. */
export function cellText(cell: CellRecord | undefined, bars: Bars, basis: LabelBasis): string {
  if (cell === undefined) return 'n/a';
  if (cell.body === null) return 'no read';
  return `${f2(cell.body.vBody)}/${f2(cell.body.vTop)}${SIGN[String(cell.body.sign) as '-1' | '0' | '1']} ${labelOf(cell, bars, basis)}`;
}

function grid(title: string, head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
  const line = (cells: readonly string[]): string => cells.map((s, c) => (c === 0 ? s.padEnd(widths[c]) : s.padStart(widths[c]))).join('  ');
  return [title, `  ${line(head)}`, ...rows.map((r) => `  ${line(r)}`)];
}

function tableOf(
  theme: string,
  roster: readonly string[],
  cells: readonly CellRecord[],
  title: string,
  text: (c: CellRecord | undefined) => string
): string[] {
  const at = new Map(cells.filter((c) => c.theme === theme).map((c) => [`${c.type}|${c.ground}`, c] as const));
  const head = ['unit type', ...GROUND_CLASSES.map((g) => g.id)];
  const rows = roster.map((type) => [
    type,
    ...GROUND_CLASSES.map((g) => (g.symbol === null ? 'n/a' : text(at.get(`${type}|${g.id}`)))),
  ]);
  return grid(title, head, rows);
}

/** The per-theme tables: V_body / V_top with sign and label, the CIEDE2000 distance, and the shadow's own contrast. */
export function themeTables(theme: string, roster: readonly string[], cells: readonly CellRecord[], bars: Bars, basis: LabelBasis): string[] {
  const out: string[] = [];
  out.push(
    ...tableOf(theme, roster, cells, `[${theme}] V_body / V_top, sign (+ lighter, - darker than its ground), label on ${basis === 'best' ? 'the larger of the two' : 'V_body'}:`, (c) =>
      cellText(c, bars, basis)
    )
  );
  out.push('');
  out.push(
    ...tableOf(theme, roster, cells, `[${theme}] CIEDE2000, the unit's mean colour against its ground's mean colour:`, (c) =>
      c === undefined ? 'n/a' : c.body === null ? 'no read' : c.body.deltaE.toFixed(1)
    )
  );
  out.push('');
  out.push(
    ...tableOf(theme, roster, cells, `[${theme}] the unit's sun shadow against its ground (Weber, sign; '-' no shadow read), shadow ON, separate from V_body:`, (c) =>
      c === undefined ? 'n/a' : c.shadow === null ? '-' : `${f2(c.shadow.vShadow)}${SIGN[String(c.shadow.sign) as '-1' | '0' | '1']}`
    )
  );
  return out;
}

/** One line per unit class: how many cells, the lowest and the median, and how the labels fell. */
export function classSummary(theme: string, cells: readonly CellRecord[], bars: Bars, basis: LabelBasis): string[] {
  const mine = cells.filter((c) => c.theme === theme);
  const out: string[] = [`[${theme}] by class (V_body: lowest, median; labels on ${basis === 'best' ? 'the larger of V_body and V_top' : 'V_body'}):`];
  for (const cls of UNIT_CLASSES) {
    const inClass = mine.filter((c) => c.cls === cls);
    if (inClass.length === 0) continue;
    const read = inClass.filter((c) => c.body !== null);
    const sorted = read.map((c) => (c.body as UnitReading).vBody).sort((a, b) => a - b);
    const median = sorted.length === 0 ? Number.NaN : sorted[Math.floor((sorted.length - 1) / 2)];
    const lowest = read.reduce<CellRecord | null>((m, c) => (m === null || (c.body as UnitReading).vBody < (m.body as UnitReading).vBody ? c : m), null);
    const count = (l: CellLabel): number => inClass.filter((c) => labelOf(c, bars, basis) === l).length;
    const types = new Set(inClass.map((c) => c.type)).size;
    out.push(
      `  ${CLASS_LABEL[cls].padEnd(22)} ${String(types).padStart(2)} type(s), ${String(inClass.length).padStart(3)} cells: ` +
        (lowest === null
          ? 'no reads'
          : `lowest ${f2((lowest.body as UnitReading).vBody)} (${lowest.type} on ${lowest.ground}), median ${f2(median)}`) +
        `; LOW ${count('LOW')}, MID ${count('MID')}, OK ${count('OK')}` +
        (count('none') > 0 ? `, NO READ ${count('none')}` : '')
    );
  }
  return out;
}

export function barLine(bar: number | null): string[] {
  const b = barsFor(bar);
  return [
    `labels (PRINT ONLY, never a gate): LOW below ${b.lowBelow}, OK from ${b.okFrom}, MID between.` +
      (bar === null
        ? ` These are the rts-art-direction skill's estimate (${PROVISIONAL_LOW_BELOW} to ${PROVISIONAL_OK_FROM} in linear luminance, on at least the top surface or the outline): an inference with no sourced rule.`
        : ` --bar=${bar} replaces the skill's ${PROVISIONAL_LOW_BELOW} as the LOW edge.`),
  ];
}

export interface Verdict {
  exit: 0 | 1 | 2;
  lines: string[];
  low: number;
  cells: number;
  missing: number;
}

/**
 * The exit decision. 2 when the instrument failed (any error string, or any cell with no read: a number that is not there never
 * passes), else 1 when `--gate` is on and any cell is LOW, else 0.
 */
export function verdictOf(cells: readonly CellRecord[], errors: readonly string[], opts: { gate: boolean; bar: number | null; basis: LabelBasis }): Verdict {
  const bars = barsFor(opts.bar);
  const missing = cells.filter((c) => c.body === null);
  const lows = cells.filter((c) => labelOf(c, bars, opts.basis) === 'LOW' && c.body !== null);
  const lines: string[] = [];
  if (errors.length > 0 || missing.length > 0) {
    lines.push(`INSTRUMENT FAILURE (exit 2): ${errors.length} error(s), ${missing.length} cell(s) with no read.`);
    for (const e of errors) lines.push(`  ${e}`);
    for (const c of missing.slice(0, 20)) lines.push(`  no read: [${c.theme}] ${c.type} on ${c.ground}`);
    if (missing.length > 20) lines.push(`  ... and ${missing.length - 20} more`);
    return { exit: 2, lines, low: lows.length, cells: cells.length, missing: missing.length };
  }
  lines.push(`${cells.length} cells read; ${lows.length} LOW at ${opts.bar === null ? `the skill's ${PROVISIONAL_LOW_BELOW}` : `--bar=${opts.bar}`} on ${opts.basis === 'best' ? 'the larger of V_body and V_top' : 'V_body'}.`);
  if (opts.gate && lows.length > 0) {
    lines.push(`--gate: ${lows.length} cell(s) below the bar: exit 1.`);
    for (const c of lows.slice(0, 40)) lines.push(`  LOW: [${c.theme}] ${c.type} on ${c.ground}: V_body ${f2((c.body as UnitReading).vBody)}, V_top ${f2((c.body as UnitReading).vTop)}`);
    if (lows.length > 40) lines.push(`  ... and ${lows.length - 40} more`);
    return { exit: 1, lines, low: lows.length, cells: cells.length, missing: 0 };
  }
  lines.push(opts.gate ? '--gate: no cell below the bar: exit 0.' : 'report-only: exit 0 (pass --gate with --bar to fail on a LOW cell).');
  return { exit: 0, lines, low: lows.length, cells: cells.length, missing: 0 };
}

/** The argument rule: `--gate` judges against a bar the lead named. Null when fine, else the refusal text. */
export function gateArgsRefusal(gate: boolean, bar: number | null): string | null {
  if (gate && bar === null) return '--gate needs an explicit --bar=<fraction>: no bar is hard-coded as a gate (the lead sets it from the first table)';
  if (bar !== null && !(Number.isFinite(bar) && bar > 0 && bar < 10)) return `--bar=${bar} is not a fraction (a Weber contrast, for example 0.15)`;
  return null;
}
