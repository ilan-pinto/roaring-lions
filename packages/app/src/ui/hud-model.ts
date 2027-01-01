// The HUD's arithmetic, with no DOM in it.
//
// Split out of hud.ts for one reason: the floating layout reports the same
// fact in two places at once. The hold clock is drawn big and centred AND
// stamped inline beside its objective in the top strip; the ROE tone colours a
// numeral in the strip and nothing else. A second derivation of either is a
// bug that shows up as two parts of the HUD disagreeing with each other, which
// is exactly the failure a player cannot diagnose and cannot ignore.
//
// So: one function per fact, called from every place that draws it.
//
// The only sim imports here are constants (TICKS_PER_SECOND, the AIR_* flight states), not state
// (invariant 4: the HUD renders what the sim reports and mutates nothing).

import { AIR_LANDED, AIR_LANDING, AIR_LIFTING, TICKS_PER_SECOND, WOUND_DOWN, WOUND_STABILISED } from '@lions/sim';
import type { TunnelTally } from '@lions/sim';
import { isOwnSide } from '@lions/render';
import { t } from '../i18n/t';
import { symbolSvg } from './symbol';
import type { IncomeView } from './income-view';

export interface ObjectiveView {
  id: string;
  /** The schema's objective type. The strip reads it for one thing only:
   *  whether a clock is a DEADLINE that loses the mission when it runs out. */
  type?: string;
  text: string;
  primary: boolean;
  status: string;
  ticksLeft?: number;
  paused?: 'contested' | 'unheld';
  /** GH-3374: a collapse objective over more than one route, counted. */
  tunnels?: TunnelTally;
  /** Your units just outside an UNHELD zone (`hold-outside.ts`). They do not
   *  count, and the clock says so rather than a bare "nobody holding". */
  outside?: number;
}

/** The objective types whose `seconds` is a deadline: the objective FAILS when it
 *  expires, and a primary one loses the mission. `hold_for`/`survive_until` clocks
 *  are the opposite kind: running out is how they complete.
 *
 *  THE ONE LIST (GH-3257). The briefing (`briefing-glance.ts`), the strip, the
 *  one-minute warning (`mission-failure.ts`) and the stall hint all read this set;
 *  `hud-model.test.ts` fails if a second one is written anywhere in the app.
 *
 *  An `escort` (GH-3189) is the one type here that usually has NO deadline: its
 *  `seconds` is optional, and without it the sim reports no `ticksLeft` and the
 *  mission JSON carries no `seconds`. Every reader already asks for the clock as
 *  well as the type, so such an escort is no deadline anywhere; the stall hint,
 *  which asks for the type alone, asks for the escort's clock too. */
export const DEADLINE_TYPES: ReadonlySet<string> = new Set(['raze', 'collapse', 'evacuate_before', 'escort']);

export interface MissionView {
  name: string;
  objectives: ObjectiveView[];
  result: 'ongoing' | 'victory' | 'defeat';
  /** One-line campaign summary (roster size, cumulative ROE). */
  campaign?: string;
  /** Live mission ROE score 0-100 — always visible (GDD §6). */
  roe?: number;
  /** Logistics in hand, and what the mission pays per minute. Structured
   *  rather than the prose line this used to be: the strip stamps the two
   *  resources as separate fields with their own glyphs, and splitting a
   *  sentence back apart in the renderer is how the two drift. */
  logistics?: number;
  logisticsRate?: number;
  /** S-F F2: held-ground income (`incomeViewOf`, taken once per HUD beat). When
   *  present the strip's rate reads `income.total` and the tip breaks it down;
   *  null or absent falls back to `logisticsRate`, byte-identical to before. */
  income?: IncomeView | null;
  intel?: number;
  /** F-Q11: the last intel earn (`ui/intel-moments.ts`'s `lastEarn`), shown
   *  beside intel for as long as that module says; absent shows none. Intel
   *  is earned by doing, so the strip names the last thing it was earned for
   *  where logistics names its rate. */
  intelLastEarn?: { amount: number; cause: 'identified' | 'objective' | 'highGround' | 'mixed'; tick: number };
  /** The story voice's closing line (GDD §11), shown on the victory banner
   *  only -- `mission.ts`'s own doc comment on the field: "Shown on the
   *  victory banner." */
  aftermath?: string;
  /** GH-540: `MissionRuntime.timeLimitTicksLeft`. The strip reads it only in the last minute
   *  (`limitClock`); absent where the mission has no limit. */
  limitTicksLeft?: number;
}

/** Semantic tone for a notice or a value. Never a colour — the mapping from
 *  meaning to colour belongs to theme.css, in one place. */
export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'live' | 'mute';

/** m:ss, rounded up so a clock never shows 0:00 with time still on it. */
export function clockText(ticksLeft: number): string {
  const secs = Math.ceil(ticksLeft / TICKS_PER_SECOND);
  const mm = Math.floor(secs / 60);
  const ss = (secs % 60).toString().padStart(2, '0');
  return `${mm}:${ss}`;
}

export interface HoldClock {
  /** Which objective the clock belongs to, so the strip can tell whether the
   *  clock it is about to stamp is the one beside the objective it is showing
   *  or a different objective's entirely. */
  id: string;
  /** Ready to draw, including the reason a paused clock is paused. */
  text: string;
  tone: '' | 'warn' | 'bad';
  /** Contested is the only state that pulses. */
  contested: boolean;
}

/**
 * The mission's live clock, or null when nothing is timed.
 *
 * A paused clock must say why, or it reads as a broken game. Amber under a
 * minute: the last stretch of a hold is the part worth watching.
 */
export function holdClock(m: MissionView | null): HoldClock | null {
  const timed = m?.objectives.find((o) => o.status === 'active' && o.ticksLeft !== undefined);
  return countOf(timed, m?.result);
}

/** The count of ONE objective, ready to draw, or null when it is not active or
 *  not timed. The big clock draws the first timed row's (`holdClock`); the
 *  strip draws the one of the objective it shows (`stripObjectives`, GH-3258).
 *  One function, so the two cannot word the same count differently. */
function countOf(timed: ObjectiveView | null | undefined, result: MissionView['result'] | undefined): HoldClock | null {
  if (!timed || timed.status !== 'active' || timed.ticksLeft === undefined) return null;
  // A lost mission freezes every clock where it stood, and a frozen count
  // reads as a stuck game (Umm Zeitoun II, 3 Oct 2026). Say it is over.
  if (result === 'defeat') return { id: timed.id, text: t('hud.clock.failed'), tone: 'bad', contested: false };
  const secs = Math.ceil(timed.ticksLeft / TICKS_PER_SECOND);
  const why =
    timed.paused === 'contested'
      ? t('hud.hold.contested')
      : timed.paused === 'unheld'
        ? timed.outside !== undefined && timed.outside > 0
          ? t('hud.hold.outside', { n: timed.outside })
          : t('hud.hold.unheld')
        : '';
  return {
    id: timed.id,
    text: why ? `${clockText(timed.ticksLeft)}  ${why}` : clockText(timed.ticksLeft),
    tone:
      timed.paused === 'contested' ? 'bad' : timed.paused === 'unheld' || secs <= 60 ? 'warn' : '',
    contested: timed.paused === 'contested',
  };
}

/** GH-540: the strip counts the time limit down in its LAST MINUTE ONLY (Ruling (lead, 2026-10-13),
 *  D2). Before that the limit is a backstop at twice the target, and a clock from the first second
 *  would make every mission a timed one. The same window as the feed's one-minute line
 *  (`DEADLINE_WARN_TICKS`; a test holds the two equal, since importing it here would be a cycle). */
export const LIMIT_CLOCK_TICKS = 60 * TICKS_PER_SECOND;

/** The strip's time-limit segment, or null: no limit, more than a minute left, none left, or the
 *  mission already over (the end screen says why). Amber, red from 0:30, as the deadline line. */
export function limitClock(m: MissionView | null): { text: string; tone: 'warn' | 'bad' } | null {
  const left = m?.limitTicksLeft;
  if (!m || m.result !== 'ongoing' || left === undefined || left <= 0 || left > LIMIT_CLOCK_TICKS) return null;
  return {
    text: t('hud.limit.clock', { left: clockText(left) }),
    tone: left <= 30 * TICKS_PER_SECOND ? 'bad' : 'warn',
  };
}

/**
 * The one-line definition of the Conduct rating, for the strip's hover and anywhere
 * else the figure appears without room to explain itself. "ROE" is the design and
 * ledger term; the player never sees the acronym (renamed 2026-09-10).
 *
 * A function, not the plain string constant this used to be — the same
 * lesson `role.ts`'s `ROLE_LABEL` fix round 1 and `roe-notice.ts`'s
 * `protectedZoneHint` follow: a module-level value resolved once at import
 * time freezes in whatever locale was active before `main.ts`'s boot ever
 * calls `setCatalogue`, and renders plain English under `?pseudo=1` forever.
 * `hud.ts` calls it fresh on every strip repaint.
 */
export function conductDefinition(): string {
  return t('hud.conductDefinition');
}

/** Conduct gates campaign progression, so its colour is a verdict, not decoration. */
export function roeTone(roe: number): 'good' | 'warn' | 'bad' {
  return roe >= 80 ? 'good' : roe >= 50 ? 'warn' : 'bad';
}

export interface StripObjectives {
  /** The one objective the strip has room for. */
  primary: ObjectiveView | null;
  /** That objective's OWN count, stamped inline beside it; null when it is not
   *  timed or not active. Never another row's (GH-3258): the strip used to
   *  stamp the first timed row's count only when that row was this objective,
   *  so a deadline in hand had no count while an earlier row (Tel Marum I's
   *  optional screen, listed before its evacuation) was still counting. */
  clock: HoldClock | null;
  /** A second line the strip makes room for: the most urgent active FAILABLE
   *  primary with a clock, when it is not the primary already shown. Null
   *  when there is none, or when the shown primary is itself that deadline
   *  (its clock is then stamped inline instead, `clock`). With `clock` this is
   *  every running count the strip shows: the one in hand and ONE other. */
  deadline: StripDeadline | null;
  /** Active primaries the strip is NOT showing -- neither as the primary
   *  nor as the deadline. Zero when the strip is telling the whole story. */
  primaryOpen: number;
  /** Everything else, as a count. */
  secondaryOpen: number;
}

export interface StripDeadline {
  objective: ObjectiveView;
  /** Ready to draw. */
  text: string;
  tone: '' | 'warn' | 'bad';
}

/**
 * What the top strip says about objectives: one primary, a deadline if one is
 * running out of sight, and counts.
 *
 * The strip has room for a single line, so it shows the primary the player is
 * currently working — the first ACTIVE one. Falling back to the first primary
 * rather than to nothing matters at the end of a mission: with every primary
 * complete the strip should say so, not go blank.
 *
 * The deadline line exists because of Tel Marum II (2026-09-06): three
 * primaries, the strip showing the hold, and a 300 s `raze` deadline on the
 * cache that no surface showed anywhere. The player held the approach for
 * four minutes, the hold ticked complete, and the mission was lost on a clock
 * they had never seen. A clock that loses the mission when it runs out is
 * never allowed to run out of sight: when the most urgent active failable
 * primary is not the one the strip is showing, it gets its own line, with
 * its own clock. Amber under a minute, red under thirty seconds.
 *
 * Secondaries are counted only while still active. A completed secondary is
 * not something the player has left to do, and counting it would leave the
 * strip advertising work that is finished.
 */
export function stripObjectives(m: MissionView): StripObjectives {
  const primaries = m.objectives.filter((o) => o.primary);
  const active = primaries.filter((o) => o.status === 'active');
  const primary = active[0] ?? primaries[0] ?? null;
  const urgent = active
    .filter((o) => o.ticksLeft !== undefined && o.type !== undefined && DEADLINE_TYPES.has(o.type))
    .sort((a, b) => (a.ticksLeft ?? 0) - (b.ticksLeft ?? 0))[0];
  let deadline: StripDeadline | null = null;
  if (urgent && urgent.ticksLeft !== undefined && primary && urgent.id !== primary.id) {
    const secs = Math.ceil(urgent.ticksLeft / TICKS_PER_SECOND);
    deadline =
      m.result === 'defeat'
        ? { objective: urgent, text: t('hud.clock.failed'), tone: 'bad' }
        : {
            objective: urgent,
            text: clockText(urgent.ticksLeft),
            tone: secs <= 30 ? 'bad' : secs <= 60 ? 'warn' : '',
          };
  }
  const shown = new Set([primary?.id, deadline?.objective.id]);
  return {
    primary,
    clock: countOf(primary, m.result),
    deadline,
    primaryOpen: active.filter((o) => !shown.has(o.id)).length,
    secondaryOpen: m.objectives.filter((o) => !o.primary && o.status === 'active').length,
  };
}

/**
 * GH-345: drop the countdown from every objective its mission authored with
 * `clock: false`, so the strip, the big clock and the tracker count down only
 * the deadline that can fail. App-side only: the sim's own objective list is
 * untouched, so the hold still completes on time.
 *
 * WP-P3 (PA-05, the lead's ruling of 6 Oct, partly reversing PR 357's "one
 * countdown"): the clock is withheld only WHILE another objective is
 * counting. Once nothing else is -- First Light's families are in, and
 * `evac_settlements` has no clock left to show -- the hold's own countdown
 * comes back, in the same strip, big clock and tracker style as any other.
 * Still one countdown at a time; never none for the last four minutes of a
 * hold. The objective's text no longer names the time, since the clock does.
 */
export function withoutHiddenClocks<O extends { id: string; ticksLeft?: number }>(
  objectives: readonly O[],
  clockless: ReadonlySet<string>
): O[] {
  if (clockless.size === 0) return [...objectives];
  // `ticksLeft` is set only on an ACTIVE timed objective (the sim's
  // `objectiveList`), so this is "is another clock running right now".
  const otherClock = objectives.some((o) => !clockless.has(o.id) && o.ticksLeft !== undefined);
  if (!otherClock) return [...objectives];
  return objectives.map((o) => {
    if (!clockless.has(o.id) || o.ticksLeft === undefined) return o;
    const rest = { ...o };
    delete rest.ticksLeft;
    return rest;
  });
}

/** The ids of a mission's objectives authored with `clock: false`. */
export function clocklessObjectives(objectives: readonly { id: string; clock?: boolean }[] | undefined): Set<string> {
  return new Set((objectives ?? []).filter((o) => o.clock === false).map((o) => o.id));
}

/** The mark an objective wears, by status, as inline SVG (GH-261, Military
 *  set B): the dashed "planned" frame while open, the solid frame with its
 *  tick once done, the framed X once failed. Done and failed carry the
 *  theme's own tone classes; open takes the ink of whatever it sits in. */
export function objectiveGlyph(status: string, size = 14): string {
  if (status === 'complete') return symbolSvg('objectiveDone', size, { className: 'rl-good' });
  if (status === 'failed') return symbolSvg('objectiveFailed', size, { className: 'rl-bad-text' });
  return symbolSvg('objectiveOpen', size);
}

/**
 * The class for a tone read as TEXT — the strip, a notice, a chip's status
 * line, every one of them sitting on `--panel-bg` (`.rl-strip`, `.rl-notice`
 * via `.rl-plate`, `.rl-chip`). `--bad`'s fill token reads 4.01:1 there;
 * `--bad-text` is the same red lightened to clear WCAG AA
 * (tools/src/bad-text-contrast.test.ts). Every call site that builds a tone
 * class for TEXT should route through here rather than interpolating
 * `` `rl-${tone}` `` by hand, so a new one cannot reintroduce the defect —
 * `.rl-bad` itself stays reserved for a FILL (the ROE gauge), which this
 * function is never used for. The debrief list read as a fill in this
 * comment until I2 (shell-upgrade Phase 0 final fix wave) moved it, and
 * four other CSS-only sites, onto `--bad-text` directly — `theme.css`'s own
 * comment on that token has the list.
 *
 * `tone` may be falsy (an unset hold/deadline tone renders no class at all).
 */
export function textToneClass(tone: string): string {
  if (!tone) return '';
  return tone === 'bad' ? 'rl-bad-text' : `rl-${tone}`;
}

/** Structural, so this needs no sim import and a test can hand it four plain
 *  arrays instead of building a battle. */
export interface SuppressionSource {
  alive: ArrayLike<number>;
  side: ArrayLike<number>;
  routed: ArrayLike<number>;
  pinned: ArrayLike<number>;
  /** GH-1946: the wound state, when the caller has one. A man DOWN or STABILISED is a casualty, not a broken unit. */
  woundState?: ArrayLike<number>;
}

export interface Suppression {
  pinned: number;
  broken: number;
}

/**
 * Force-wide suppression — visible even when the units are not.
 *
 * Broken outranks pinned rather than adding to it: a routed unit is also
 * flagged pinned in the sim, and counting it twice would have the strip
 * reporting more suppressed men than the player owns. `viewer` is the side
 * the player commands (0 in single-player): the strip counts that force.
 */
export function countSuppressed(s: SuppressionSource, entityCount: number, viewer = 0): Suppression {
  let pinned = 0;
  let broken = 0;
  for (let i = 0; i < entityCount; i++) {
    if (s.alive[i] === 0 || !isOwnSide(s.side[i], viewer)) continue;
    // GH-1946: a man lying wounded is waiting to be rescued, not running from the fire: the sim flags him routed, the strip must not say so.
    if (s.woundState !== undefined && (s.woundState[i] === WOUND_DOWN || s.woundState[i] === WOUND_STABILISED)) continue;
    if (s.routed[i] === 1) broken++;
    else if (s.pinned[i] === 1) pinned++;
  }
  return { pinned, broken };
}

/**
 * The two factors actually degrading a shot, worst first.
 *
 * Anything at or above 99.5% is dropped: it rounds to a penalty of "−0%", and a penalty
 * row that says a factor costs nothing is noise in a panel the player reads
 * mid-fight. The weapon's own accuracy is deliberately not a candidate — it is
 * the baseline, not something the player can act on.
 */
export function worstPenalties(factors: [string, number][]): string[] {
  return factors
    .filter(([, v]) => v < 0.995)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2)
    // GH-345 (decision 5): printed as the PENALTY, 1 - multiplier, with a
    // minus sign -- "cover −86%", never the multiplier "cover 14%", which read
    // as almost no cover. The number is the same factor; only the sign and the
    // wording changed.
    .map(([label, v]) => t('hud.fire.penalty', { label, n: Math.round((1 - v) * 100) }));
}

/** Whose a fire-panel factor is (pass C2/C4, D4, PA-15): the TARGET's
 *  (range, cover, it moving) or OURS (firing on the move, our own
 *  suppression). "suppressed −20%" beside "cover −91%" read as the target's. */
export type FactorSide = 'them' | 'us';

/**
 * `worstPenalties`' two worst factors, grouped by whose they are -- "them"
 * first, then "us", each group named once -- as catalogue-formatted parts.
 * The group words come from the caller (`t()` lives there), so this stays
 * the same pure selection `worstPenalties` makes.
 */
export function groupedPenalties(
  factors: readonly [string, number, FactorSide][],
  words: Readonly<Record<FactorSide, string>>
): string[] {
  const worst = factors
    .filter(([, v]) => v < 0.995)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2);
  const out: string[] = [];
  for (const side of ['them', 'us'] as const) {
    const mine = worst.filter((f) => f[2] === side);
    if (mine.length === 0) continue;
    out.push(
      `${words[side]} ` + mine.map(([label, v]) => t('hud.fire.penalty', { label, n: Math.round((1 - v) * 100) })).join(' · ')
    );
  }
  return out;
}

/** Why a shooter has no shot at a target (pass C2/C4, D4). */
export type NoShotReason = 'gunOut' | 'contained' | 'outOfRange' | 'tooClose' | 'noSight' | 'mixed';

export interface ShooterReach {
  readonly gunOut: boolean;
  /** Distance to the target, tiles. */
  readonly distTiles: number;
  readonly weapons: readonly { readonly range: number; readonly minRange: number }[];
}

/**
 * The reason the sim's `projectHit` answered `noSolution`, derived from what
 * it reads, in its own order: the shooter's gun knocked out
 * (`firepowerKilled`), the target inside a building, a vehicle or a tunnel,
 * then each weapon's range and minimum range -- and LOS as the remainder,
 * which is exact: inside `projectHit`'s weapon loop, once range and minimum
 * range pass, `losRay` is the only check left (an indirect weapon needs no
 * sight and would have produced a shot). One reason for the whole selection
 * when every shooter shares it, else `mixed`.
 */
export function noShotReason(shooters: readonly ShooterReach[], targetContained: boolean): NoShotReason {
  const reasons = new Set<NoShotReason>();
  for (const s of shooters) {
    if (s.gunOut) {
      reasons.add('gunOut');
      continue;
    }
    if (targetContained) {
      reasons.add('contained');
      continue;
    }
    const inReach = s.weapons.some((w) => s.distTiles <= w.range && s.distTiles >= w.minRange);
    if (inReach) reasons.add('noSight');
    else if (s.weapons.some((w) => s.distTiles < w.minRange)) reasons.add('tooClose');
    else reasons.add('outOfRange');
  }
  if (reasons.size === 1) return [...reasons][0];
  return 'mixed';
}

/**
 * Page the commander's briefing beats.
 *
 * Clamped rather than wrapping. A briefing is an ordered account of what is
 * about to happen, so running off the end onto beat 1 again would misreport
 * the order of events; the arrows disable instead, which is what the spec
 * draws.
 */
export function stepBeat(index: number, total: number, dir: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, index + dir));
}

/**
 * The label a `say` line's speaker wears on the commander bar: the plate for
 * the three named voices (Shai, Idit and, from Jurf Nadi I, Gal: GH-2176), or
 * a literal word for the other two --
 * `commander.schema.json`'s own comment on `people`: "net and enemy are not
 * people on this roster -- the HUD names them literally (NET, ENEMY) rather
 * than looking them up here." `.rl-cmd__who`'s own CSS uppercases
 * unconditionally, so the casing returned here is cosmetic either way.
 */
export function speakerPlate(
  people: { shai: { plate: string }; idit: { plate: string }; gal?: { plate: string } },
  speaker: string
): string {
  if (speaker === 'shai') return people.shai.plate;
  if (speaker === 'idit') return people.idit.plate;
  // Before this branch a `gal` line fell through to the last one and wore ENEMY.
  if (speaker === 'gal' && people.gal) return people.gal.plate;
  return speaker === 'net' ? t('hud.speaker.net') : t('hud.speaker.enemy');
}

/**
 * The photo `.rl-cmd__face` shows for whoever is currently speaking on the
 * bar -- the same `speaker` string `speakerPlate` reads, resolved against
 * each person's ALREADY-RESOLVED portrait URL (`HudCommanderInfo`'s own doc
 * comment; this function does no path-to-URL resolution of its own).
 * `net` is not a person on this roster and has no portrait to look up, so it
 * falls to `undefined` exactly like a named person who simply has none
 * authored yet -- both mean "show the hatch". `enemy` gets the SAME
 * treatment as `net` only when `people.enemy` is absent (a sandbox with no
 * owning town, or a front whose villain has no portrait authored yet,
 * `main.ts`'s own resolution via `villainPortrait`, `campaign.ts`) --
 * `speakerPlate` still never names him (storyline.md G18: a face, never a
 * name).
 */
export function speakerPortrait(
  people: { shai: { portrait?: string }; idit: { portrait?: string }; gal?: { portrait?: string }; enemy?: { portrait?: string } },
  speaker: string
): string | undefined {
  if (speaker === 'shai') return people.shai.portrait;
  if (speaker === 'idit') return people.idit.portrait;
  if (speaker === 'gal') return people.gal?.portrait;
  if (speaker === 'enemy') return people.enemy?.portrait;
  return undefined;
}

/** How long a beat stays open before the bar folds back to the portrait.
 *
 *  Proportional to its own length, because the beats are split on sentence
 *  boundaries and differ by a factor of three — a fixed dwell either clips the
 *  long ones or leaves the short ones sitting over the map. ~13 characters a
 *  second is unhurried adult reading; the floor covers a one-word beat. */
export function beatDwellMs(text: string): number {
  return Math.max(6000, Math.round((text.length / 13) * 1000));
}

/** GH-698: the unit card's flight line for an air carrier, as a catalogue key.
 *  The sim's own four states (tuning.ts); anything else reads as airborne,
 *  which is the spawn default. */
export type FlightKey = 'hud.card.air.airborne' | 'hud.card.air.landing' | 'hud.card.air.landed' | 'hud.card.air.lifting';
export function flightKey(airState: number): FlightKey {
  if (airState === AIR_LANDING) return 'hud.card.air.landing';
  if (airState === AIR_LANDED) return 'hud.card.air.landed';
  if (airState === AIR_LIFTING) return 'hud.card.air.lifting';
  return 'hud.card.air.airborne';
}

/** GH-698: the living units riding in `carrier`, in entity order -- the card's
 *  rider chips. A read of `carriedBy`, nothing more. */
export function ridersOf(
  st: { readonly carriedBy: ArrayLike<number>; readonly alive: ArrayLike<number> },
  count: number,
  carrier: number
): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) if (st.alive[i] === 1 && st.carriedBy[i] === carrier) out.push(i);
  return out;
}
