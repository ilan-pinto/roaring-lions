/**
 * GH-3317 (part of GH-943): does the tone mapper pull the team colours together? A REPORT, not a gate.
 *
 * `grade_team_colours.ts` starts from a colour taken as already tone mapped. The renderer does not: the world is drawn linear,
 * `OutputPass` runs ACES at exposure 1.0 over the whole frame, encodes to sRGB, and only then looks the grade up. This reads each
 * team pair before the mapper and after it, under no grade and under each grade on disk, with the gate's own colour sets, pairs,
 * colour difference, simulation and floor.
 *
 * Levels. 0.5, 0.75 and 1 are the gate's: the sRGB swatch times the level, decoded, is what enters the mapper. The fourth is a
 * LINEAR gain above 1, the one the renderer puts on a team colour: the dusk team ring's (`hdr-gains.ts`). "Before" is the same
 * colour with no mapper, clipped to what a screen can show.
 *
 * Not modelled: the light's own colour, a ring's alpha blend over the ground, haze, vignette and bloom. The above-1 level is a
 * gain the renderer applies to rings at dusk only, so its day and dawn columns are the same colour under a stage it never meets.
 *
 *     tools/node_modules/.bin/tsx tools/src/tone_map_team_colours.ts            # prints the report
 *     tools/node_modules/.bin/tsx tools/src/tone_map_team_colours.ts --write    # rewrites docs/agent-notes/tone-map-team-colours.md
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gradeColor, resolveGrade, type Rgb } from '../../packages/render/src/three/grade-maths';
import { HDR_GAINS } from '../../packages/render/src/three/units/hdr-gains';
import { FLOOR, KEEP, LEVELS, PAIRS, TEAM_SETS, gradesOnDisk, seen, toHex, toRgb, type TeamSet } from './grade_team_colours';
import type { CvdKind } from './cvd';
import { isMain } from '../is-main.mjs';

/** The game's exposure (`ThreeRenderer`: `toneMappingExposure = 1.0`). */
export const EXPOSURE = 1.0;

type Mat3 = readonly [Rgb, Rgb, Rgb];
/** three's `ACESFilmicToneMapping` (`tonemapping_pars_fragment`), ROWS here; the GLSL lists columns. */
export const ACES_INPUT: Mat3 = [
  [0.59719, 0.35458, 0.04823],
  [0.076, 0.90834, 0.01566],
  [0.0284, 0.13383, 0.83777],
];
export const ACES_OUTPUT: Mat3 = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];
export const RRT = { a: 0.0245786, b: 0.000090537, c: 0.983729, d: 0.432951, e: 0.238081, scale: 0.6 } as const;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const mul = (m: Mat3, c: Rgb): Rgb => m.map((r) => r[0] * c[0] + r[1] * c[1] + r[2] * c[2]) as unknown as Rgb;
const fit = (v: number): number => (v * (v + RRT.a) - RRT.b) / (v * (RRT.c * v + RRT.d) + RRT.e);

/** Linear scene colour in, linear display colour out, as the game's shader has it. */
export function acesFilmic(linear: Rgb, exposure = EXPOSURE): Rgb {
  const scaled = linear.map((v) => (v * exposure) / RRT.scale) as unknown as Rgb;
  return mul(ACES_OUTPUT, mul(ACES_INPUT, scaled).map(fit) as unknown as Rgb).map(clamp01) as unknown as Rgb;
}

const decode = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const encode = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const map3 = (c: Rgb, f: (v: number) => number): Rgb => c.map(f) as unknown as Rgb;

export interface Level {
  readonly label: string;
  /** What enters the mapper, from the swatch as sRGB. */
  scene(swatch: Rgb): Rgb;
}

export const RING_GAIN: number = HDR_GAINS.duskTeamRing;
export const READING_LEVELS: readonly Level[] = [
  ...LEVELS.map((l) => ({ label: String(l), scene: (s: Rgb): Rgb => map3(map3(s, (v) => v * l), decode) })),
  { label: `${RING_GAIN} linear`, scene: (s: Rgb): Rgb => map3(map3(s, decode), (v) => v * RING_GAIN) },
];

/** `none` is day (no grade file); the rest are the grades on disk. */
export const GRADE_NAMES: readonly string[] = ['none', ...gradesOnDisk().map((g) => g.id)];

export interface Row {
  readonly set: string;
  readonly level: string;
  readonly pair: string;
  /** null is normal vision. */
  readonly vision: CvdKind | null;
  readonly before: number;
  /** After the mapper and sRGB, then each grade, in `GRADE_NAMES` order. */
  readonly after: readonly number[];
}

export type Tonemap = (linear: Rgb) => Rgb;

export function reading(tonemap: Tonemap = acesFilmic): Row[] {
  const grades = gradesOnDisk().map((g) => resolveGrade(g, 1));
  const rows: Row[] = [];
  for (const set of TEAM_SETS) {
    for (const level of READING_LEVELS) {
      const shown = (name: string, map: (scene: Rgb) => Rgb): string => toHex(map(level.scene(toRgb(set.colors[name]))));
      const before: (s: Rgb) => Rgb = (s) => map3(map3(s, clamp01), encode);
      const mapped: (s: Rgb) => Rgb = (s) => map3(tonemap(s), encode);
      const afters: ((s: Rgb) => Rgb)[] = [mapped, ...grades.map((g) => (s: Rgb): Rgb => gradeColor(mapped(s), g))];
      for (const vision of visionsOf(set)) {
        for (const [a, b] of PAIRS) {
          rows.push({
            set: set.name,
            level: level.label,
            pair: `${a}/${b}`,
            vision,
            before: seen(shown(a, before), shown(b, before), vision),
            after: afters.map((f) => seen(shown(a, f), shown(b, f), vision)),
          });
        }
      }
    }
  }
  return rows;
}

/** Plain for every set, and the set's own simulation too where it has one. */
function visionsOf(set: TeamSet): (CvdKind | null)[] {
  return set.kind === null ? [null] : [null, set.kind];
}

/** The reading a player on this set has: simulated for a colour-vision set, plain for the default. */
export const isPlayersView = (r: Row): boolean => r.vision !== null || r.set === 'default';

export const underFloor = (delta: number): boolean => delta < FLOOR;
export const losesOverATenth = (before: number, after: number): boolean => after < before * KEEP;

/** Every row with a grade where the pair is under the floor, or has lost more than a tenth. */
export function listed(rows: readonly Row[]): Row[] {
  return rows.filter((r) => r.after.some((d) => underFloor(d) || losesOverATenth(r.before, d)));
}

/**
 * GH-3326: THE GATE over what the reading found. The grade gate (`grade_team_colours.ts`) starts from a colour taken as already
 * tone mapped, so it read 32.7 where a deuteranope's enemy colour against the warning yellow is 23.6 on screen at dawn. This
 * holds the grade gate's own rule (`FLOOR`, `KEEP`, its three levels; at level 1 the floor alone) AFTER the mapper, by day as well as under each grade on
 * disk, at the two strengths the grade gate reads.
 *
 * The colours are the four a player has to tell apart, per colour set: their own, the enemy's, the civilians' (the third slot
 * of `paletteTeamColors`: `limestone.0` in every set, never `team.neutral`) and the warning yellow (`team.neutral`: an HP bar's
 * middle band, an unheld objective zone, a cut supply route). Every pair of the four is held.
 *
 * As in the report, these are figures computed from the swatches: the light's colour, a blend over the ground, haze, vignette
 * and bloom are not in them. The picture of 30 Dec 2026 (deuteranopia, dawn) bears them out on the bright marks, a zone's dashes
 * and an HP bar's fill, against the enemy's: 23.4 to 23.9 with #F0E442 and 29.5 to 29.6 with #F5EB6E, where this reads 23.6 and
 * 30.5 (strength 1). A zone's faint inner stripes are drawn far darker, and barely move.
 */
export const SCREEN_ROLES = ['own', 'enemy', 'civilian', 'warning'] as const;
export type ScreenRole = (typeof SCREEN_ROLES)[number];
export interface ScreenSet {
  readonly name: string;
  readonly kind: CvdKind | null;
  readonly colors: Readonly<Record<ScreenRole, string>>;
}
export const SCREEN_STRENGTHS: readonly number[] = [1, 1.5];

/** The four colours of each set on disk. `civilian` is passed in: the caller reads it where the renderer does. */
export function screenSets(civilian: string): ScreenSet[] {
  return TEAM_SETS.map((s) => ({ name: s.name, kind: s.kind, colors: { own: s.colors.kedem, enemy: s.colors.hostile, civilian, warning: s.colors.neutral } }));
}

export interface ScreenReading {
  readonly set: string;
  readonly level: number;
  readonly pair: string;
  /** `day`, or `<grade>@<strength>`. */
  readonly stage: string;
  readonly before: number;
  readonly after: number;
  readonly need: number;
}

/** Every (set, level, pair, stage) as that set's player sees it: before the mapper, and on screen. */
export function screenReadings(sets: readonly ScreenSet[], tonemap: Tonemap = acesFilmic): ScreenReading[] {
  const mapped = (s: Rgb): Rgb => map3(tonemap(s), encode);
  const stages: [string, (s: Rgb) => Rgb][] = [['day', mapped]];
  for (const strength of SCREEN_STRENGTHS) {
    for (const g of gradesOnDisk()) {
      const resolved = resolveGrade(g, strength);
      stages.push([`${g.id}@${strength}`, (s) => gradeColor(mapped(s), resolved)]);
    }
  }
  const out: ScreenReading[] = [];
  for (const set of sets) {
    for (const level of LEVELS) {
      const scene = (role: ScreenRole): Rgb => map3(map3(toRgb(set.colors[role]), (v) => v * level), decode);
      const plain = (role: ScreenRole): string => toHex(map3(scene(role), encode));
      for (let i = 0; i < SCREEN_ROLES.length; i++) {
        for (let j = i + 1; j < SCREEN_ROLES.length; j++) {
          const [a, b] = [SCREEN_ROLES[i], SCREEN_ROLES[j]];
          const before = seen(plain(a), plain(b), set.kind);
          // At full strength the colour drawn IS the swatch, so nothing under the floor is excused: the relaxed arm there would pass
          // two identical colours (0 needs 0). It is for the shaded levels, where a pair can start under the floor.
          const need = level === 1 || before >= FLOOR ? FLOOR : before * KEEP;
          for (const [stage, f] of stages) {
            out.push({ set: set.name, level, pair: `${a}/${b}`, stage, before, after: seen(toHex(f(scene(a))), toHex(f(scene(b))), set.kind), need });
          }
        }
      }
    }
  }
  return out;
}

/** Every reading that breaks the rule. Empty is a pass. */
export function screenFailures(sets: readonly ScreenSet[], tonemap: Tonemap = acesFilmic): string[] {
  return screenReadings(sets, tonemap)
    .filter((r) => r.after < r.need)
    .map((r) => `${r.set} level ${r.level} ${r.stage}: ${r.pair} is ${r.after.toFixed(1)} on screen (${r.before.toFixed(1)} before the mapper); needs ${r.need.toFixed(1)}`);
}

const n = (v: number): string => v.toFixed(1);
const vision = (v: CvdKind | null): string => v ?? 'plain';

/** A cell: the figure, `!` when it is under the floor, `-12%` when more than a tenth is gone. */
const cell = (before: number, after: number): string =>
  `${n(after)}${underFloor(after) ? ' !' : ''}${losesOverATenth(before, after) ? ` (-${Math.round((1 - after / before) * 100)}%)` : ''}`;

export function table(rows: readonly Row[]): string {
  const head = ['set', 'level', 'pair', 'seen as', 'before', ...GRADE_NAMES.map((g) => (g === 'none' ? 'ACES' : `ACES + ${g}`))];
  return [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((r) =>
      `| ${[r.set, r.level, r.pair, vision(r.vision), `${n(r.before)}${underFloor(r.before) ? ' !' : ''}`, ...r.after.map((d) => cell(r.before, d))].join(' | ')} |`
    ),
  ].join('\n');
}

export interface Summary {
  /** Player's-view readings (one per set, level, pair and grade). */
  readonly readings: number;
  /** Cleared the floor before and do not after. */
  readonly pushedUnder: number;
  /** Under the floor before and after. */
  readonly alreadyUnder: number;
  readonly lostOverATenth: number;
  readonly gained: number;
}

export const GATE_LABELS: readonly string[] = LEVELS.map(String);
export const ABOVE_ONE_LABEL = `${RING_GAIN} linear`;

export function summarise(rows: readonly Row[], grade: string, levels: readonly string[] = [...GATE_LABELS, ABOVE_ONE_LABEL]): Summary {
  const i = GRADE_NAMES.indexOf(grade);
  const view = rows.filter((r) => isPlayersView(r) && levels.includes(r.level));
  return {
    readings: view.length,
    pushedUnder: view.filter((r) => !underFloor(r.before) && underFloor(r.after[i])).length,
    alreadyUnder: view.filter((r) => underFloor(r.before) && underFloor(r.after[i])).length,
    lostOverATenth: view.filter((r) => losesOverATenth(r.before, r.after[i])).length,
    gained: view.filter((r) => r.after[i] > r.before).length,
  };
}

const VERDICT_END = '<!-- numbers: generated below -->';

export function report(rows: readonly Row[] = reading()): string {
  const summary = [GATE_LABELS, [ABOVE_ONE_LABEL]].flatMap((levels) =>
    GRADE_NAMES.map((g) => {
      const s = summarise(rows, g, levels);
      const stage = g === 'none' ? 'ACES (day)' : `ACES + ${g}`;
      return `| ${levels.join(', ')} | ${stage} | ${s.readings} | ${s.pushedUnder} | ${s.alreadyUnder} | ${s.lostOverATenth} | ${s.gained} |`;
    })
  );
  const bad = listed(rows);
  return [
    VERDICT_END,
    '',
    `Floor ${FLOOR} (CIE76 ΔE). \`!\` is under it; \`(-N%)\` is more than a tenth lost against "before". Levels 0.5, 0.75 and 1 are the`,
    `gate's (the sRGB swatch times the level); \`${RING_GAIN} linear\` is the dusk team ring's gain.`,
    '',
    "### As each player sees it (the default plainly, each colour-vision set under its own simulation)",
    '',
    '| levels | stage | readings | pushed under the floor | under it before and after | lost over a tenth | gained |',
    '|---|---|---|---|---|---|---|',
    ...summary,
    '',
    `### Listed: under the floor, or more than a tenth lost (${bad.length} of ${rows.length} rows)`,
    '',
    table(bad),
    '',
    '### Every row',
    '',
    table(rows),
    '',
  ].join('\n');
}

export const REPORT_PATH = fileURLToPath(new URL('../../docs/agent-notes/tone-map-team-colours.md', import.meta.url));

/** Keeps the hand-written head of the note (the verdict) and replaces everything from the marker down. */
export function withNumbers(note: string, numbers: string): string {
  const at = note.indexOf(VERDICT_END);
  return (at < 0 ? `${note.trimEnd()}\n\n` : note.slice(0, at)) + numbers;
}

if (isMain(import.meta.url, process.argv[1])) {
  if (process.argv.includes('--write')) {
    const { readFileSync, existsSync } = await import('node:fs');
    const head = existsSync(REPORT_PATH) ? readFileSync(REPORT_PATH, 'utf8') : '# The tone mapper and the team colours\n';
    writeFileSync(REPORT_PATH, withNumbers(head, report()));
    console.log(`wrote ${REPORT_PATH}`);
  } else {
    console.log(report());
  }
}
