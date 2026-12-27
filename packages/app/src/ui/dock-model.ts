// The reinforcements dock's arithmetic, with no DOM in it (GH-153 slice 3).
//
// Every rule the dock draws lives here so it can be falsified without a
// browser: what makes a tile affordable, what a lock says in sixty pixels,
// which two words describe a unit's doctrine, and how a queue entry becomes a
// bar and a countdown. `production.ts` does the DOM and nothing else.
//
// The split matters more here than it looks. Four of the five tile states are
// decided from numbers that change every 250 ms, and a state that is wrong for
// one frame of a live mission is invisible; the same wrongness in a pure
// function is one assertion.

import { NOT_ON_LINE, TICKS_PER_SECOND, fx, conductAtLeast, isBoughtOnly, starsEarned, type LedgerData, type UnlockGate, type WorksOffer, type WorksRefusal } from '@lions/sim';
import type { KitLevel } from '@lions/data';
import { gateSentence } from '../gate-sentence';
import { t } from '../i18n/t';
import type { IconBranch } from './kit-sign';
import type { RoleBucket } from './role';

/** A type the player may build, as the dock needs it. Assembled in `main.ts`,
 *  which is the only place that can see the unit JSON, the sim's own unit type
 *  and the sprite catalogue at once. */
export interface DockUnit {
  id: string;
  name: string;
  /** The cost badge, and what affordability is judged against. */
  logistics: number;
  /** Seconds from `requestBuild` to deployment — the tooltip's second figure. */
  buildTimeS: number;
  /** The same bucket the selection chip badges the unit with, computed from the
   *  same `roleBucket` call, so the dock and the cluster cannot disagree about
   *  what a unit IS while both are on screen. */
  bucket: RoleBucket;
  /** The portrait frame, or null when the sheet never loaded. Null is a real
   *  runtime state and not a theoretical one: the manifest fetch that produces
   *  these has its own failure path in `main.ts` and deliberately does not hold
   *  up the art gate, so a 404 costs the HUD a picture and nothing else. */
  sprite: string | null;
  /** True when `sprite` above is a cropped `unitIcon` rather than a whole
   *  sheet frame -- `main.ts` sets this beside `sprite` from the same
   *  resolution, and the tile uses it only to pick `image-rendering`
   *  (`data-icon="1"`): a smooth Lanczos crop must not be nearest-neighboured
   *  the way a palette-quantised sheet frame is. Absent/false for a sheet
   *  frame or no sprite at all. */
  spriteIsIcon?: boolean;
  /** `doctrineTags` output, computed once at construction. */
  tags: readonly string[];
  /** The one-line description, from the unit JSON's optional `blurb`. */
  blurb?: string;
  /** The type's kit level this mission (plan 2b) -- main.ts's kitLevelOf, the same read the chips and the card make. Absent or 0: no sign. */
  kit?: KitLevel;
  /** GH-1384: the branches the kit's sign splits its corner star for (`KitSummary.branches`); absent or empty draws today's star. */
  kitBranches?: readonly IconBranch[];
  /** The campaign gate, structured -- the same `kdfUnlockGate(u)` `main.ts` already
   *  hands `MissionRuntime`'s own `unitInfo`. `lockLabel`/`tileState` read this
   *  directly through `gateSentence` rather than parsing the runtime's own
   *  `buildBlockedReason` sentence, so the tile can never show the sim's own
   *  bare wording -- a floor with a parenthetical, or an id verbatim. */
  unlock?: UnlockGate;
  /** What one of these takes of the side's population cap -- the unit JSON's
   *  `cost.population`, schema default 1 (a drone is 0). Absent reads as 1, so
   *  a caller that never heard of the cap is judged as the runtime judges it.
   *  Used only to word the capped tile's "needs N" line; WHETHER it is capped
   *  is the runtime's call (`DockView.popCapped`), never recomputed here. */
  population?: number;
}

/** The live numbers a tile is judged against. A narrow view of
 *  `ProductionRuntime` so a test can supply four fields instead of a
 *  `MissionRuntime`. */
export interface DockView {
  readonly logistics: number;
  readonly production: readonly {
    unit: string;
    ticksLeft: number;
    doneTicks: number;
    totalTicks: number;
  }[];
  buildBlockedReason(unitId: string): string | null;
  /** GH-277 forward camp: the same walk with a line NAMED -- what a tile pinned to that line is judged by.
   *  A unit the line does not build reads `NOT_ON_LINE`. Optional so a view that predates production
   *  works judges every pinned tile as it always did. */
  buildBlockedReasonOn?(unitId: string, line: number): string | null;
  /** MissionRuntime's own question: is the population cap the FIRST thing
   *  refusing this build (after the unlock gate and the camp)? Optional so a
   *  view that predates the cap reads as never capped. */
  popCapped?(unitId: string): boolean;
  /** Side 0's population against its cap, or null when uncapped (every
   *  campaign mission today, where the dock shows no readout). */
  populationView?(): { used: number; cap: number } | null;
}

export interface QueueState {
  /** Whole seconds until the next one of these deploys. */
  secs: number;
  /** 0-100, for the bar along the bottom of the tile. */
  percent: number;
  /** How many of this type are in the queue — the bar only shows the nearest. */
  count: number;
}

export interface TileState {
  /** Enough logistics right now. Affordability is not a lock: a price the
   *  player is saving towards reads as dim, not as refused. */
  affordable: boolean;
  /** A campaign gate refusing this type, or null. `short` is what fits in the
   *  tile; `full` goes on the `title` -- `gateSentence`'s human sentence when a
   *  structured gate is what is blocking, the runtime's own (already plain
   *  English) text for a non-gate block such as a destroyed field camp. */
  lock: { short: string; full: string } | null;
  /** The population cap is what refuses this build, or null. Exclusive with
   *  `lock`: a campaign lock outranks it (`popCapped` only speaks when the gate
   *  and the camp did not), so a locked tile reads its lock, never "pop full".
   *  `short` fits the tile; `full` is the numbers sentence (`title`, the rich
   *  tip, the click's note); `title` is the same sentence WITHOUT the unit's
   *  name, for the tile's `title`/`aria-label`, which already open with it. */
  capped: { short: string; full: string; title: string } | null;
  queue: QueueState | null;
}

/**
 * What a lock says inside a 60px tile.
 *
 * Reads the unit's own STRUCTURED gate through `conductAtLeast`/`starsEarned`
 * -- the same predicates `gateSentence` and the brigade's `bindingGate` use --
 * rather than parsing `buildBlockedReason`'s sentence with a regex. A tile has
 * about eleven characters, so the Conduct gate becomes its number and
 * everything else becomes the word `locked`; the full sentence is not thrown
 * away, it goes on the tile's `title` via `tileState`, and the click's own
 * note repeats it in the feed.
 *
 * Deliberately a match on the gates that have a NUMBER worth showing rather
 * than a table of every reason: a unit with no `unlock` at all, an
 * `afterMission`-only gate (no number to show), or a gate that is not
 * actually what is blocking right now (the runtime may still report a
 * non-gate reason, e.g. a destroyed field camp) all degrade to `locked`,
 * which is honest; a table would degrade to a missing case.
 */
export function lockLabel(unlock: UnlockGate | undefined, ledger: LedgerData | undefined): string {
  if (unlock?.roeMin !== undefined && !conductAtLeast(ledger, unlock.roeMin)) {
    return t('dock.lock.conduct', { n: unlock.roeMin });
  }
  if (unlock?.starsMin !== undefined && starsEarned(ledger) < unlock.starsMin) {
    return t('dock.lock.stars', { n: unlock.starsMin });
  }
  // No earned field failed above. A gate with no earned field at all is bought-only
  // (D1, the special forces shape): the tile's number is the price, same as `bindingGate`.
  if (unlock !== undefined && isBoughtOnly(unlock) && unlock.price !== undefined) {
    return t('dock.lock.price', { n: unlock.price });
  }
  return t('dock.lock.locked');
}

/**
 * Abilities that change how a unit is USED, in the order they earn a tag.
 *
 * The order is a priority, not the JSON's order, and that is the whole point:
 * `yahalom_squad` declares `tunnel_charge, mark_tunnel, garrison, smoke` and
 * the spec draws `soft · demolition · garrisons`. Taking the first two as
 * authored would have said "finds tunnels" instead of "garrisons", which is
 * true and much less useful — every engineer marks tunnels, and only this one
 * can bring one down.
 *
 * `kamikaze` is deliberately absent: `roleBucket` already returns that word, so
 * an entry here would make `attack_drone` read `one-way · one-way` (the bucket's label is "one-way" since the naming review).
 *
 * Values are catalogue KEYS, not English text — `doctrineTags` below calls
 * `t()` on each one it selects. This table is module-level (lesson from
 * `selection-model.ts`'s `ORDERS` and `input/keymap.ts`'s `ACTIONS`): if the
 * VALUES here were resolved text instead of keys, they would have to be
 * either frozen at import time (wrong locale under `?pseudo=1`, the bug
 * `role.ts`'s `ROLE_LABEL` fix round 1 closed) or translated a second time
 * by every caller. Keeping them as keys and translating once, inside
 * `doctrineTags`, avoids both.
 */
const ABILITY_TAGS: readonly (readonly [string, string])[] = [
  ['demolish', 'dock.tag.demolition'],
  ['tunnel_charge', 'dock.tag.demolition'],
  // GH-7 S5: the EOD work, the Yahalom team's own (D1). Above `garrison`, so with the bucket and `demolition` it is one of the
  // three the line has room for: the Yahalom tile reads `soft · demolition · defuses devices`, where it read `garrisons`.
  ['defuse', 'dock.tag.defuses'],
  ['breach', 'dock.tag.breach'],
  ['garrison', 'dock.tag.garrisons'],
  ['mark_tunnel', 'dock.tag.findsTunnels'],
  ['mark_target', 'dock.tag.spots'],
  ['smoke', 'dock.tag.smoke'],
];

/** `RoleBucket` id -> catalogue key, the same table shape `role.ts`'s
 *  `ROLE_KEYS` uses for the unit `role` field. */
const BUCKET_KEYS: Readonly<Record<RoleBucket, string>> = {
  kamikaze: 'dock.bucket.kamikaze',
  drone: 'dock.bucket.drone',
  gunship: 'dock.bucket.gunship',
  sniper: 'dock.bucket.sniper',
  transport: 'dock.bucket.transport',
  soft: 'dock.bucket.soft',
  armour: 'dock.bucket.armour',
};

/** Three fits the tooltip's line at 230px. The bucket is always one of them, so
 *  a unit contributes at most two abilities. */
export const MAX_TAGS = 3;

/**
 * The doctrine line: what this unit is, then the most decisive things it does.
 *
 * The bucket leads because it is the one tag every unit has and the one the
 * badge beside it draws. Two abilities follow because a third crowds the line
 * and because past the second the tags stop distinguishing units — `garrison`
 * and `mark_target` are held by most of the infantry.
 */
export function doctrineTags(bucket: RoleBucket, abilities: readonly string[]): string[] {
  // Collected as KEYS first, deduplicated by key, and translated only at the
  // very end -- so two abilities that map to the same catalogue entry
  // dedupe correctly regardless of locale, rather than comparing already-
  // translated text (which two different keys could coincidentally share).
  const keys: string[] = [BUCKET_KEYS[bucket]];
  const have = new Set(abilities);
  for (const [ability, tagKey] of ABILITY_TAGS) {
    if (keys.length >= MAX_TAGS) break;
    // Two abilities map to `demolition`; a unit holding both earns it once.
    if (have.has(ability) && !keys.includes(tagKey)) keys.push(tagKey);
  }
  return keys.map((key) => t(key));
}

/**
 * The queue entry a tile draws, or null when nothing of this type is building.
 *
 * The NEAREST to done, not the first in the array. In practice the two are the
 * same — the queue is push-ordered and every entry of one type has the same
 * total — but the countdown on the tile is a promise about when the next one
 * arrives, and reading it off array order would make that promise depend on an
 * implementation detail of `MissionRuntime.buildQueue`.
 */
export function queueFor(view: DockView, unitId: string): QueueState | null {
  let best: DockView['production'][number] | null = null;
  let count = 0;
  for (const item of view.production) {
    if (item.unit !== unitId) continue;
    count++;
    if (best === null || item.ticksLeft < best.ticksLeft) best = item;
  }
  if (best === null) return null;
  return {
    secs: Math.ceil(best.ticksLeft / TICKS_PER_SECOND),
    // A zero-length build is instant, so it is finished, not un-started.
    percent: best.totalTicks > 0 ? (best.doneTicks / best.totalTicks) * 100 : 100,
    count,
  };
}

/**
 * Every state one unit tile is in, this frame.
 *
 * `view.buildBlockedReason` is still asked FIRST, and still decides whether the
 * tile is locked at all -- it is the only thing that knows about a destroyed
 * field camp, and invariant 4 forbids recomputing sim state on this side. But
 * the SENTENCE a locked tile shows never comes from that string: when the
 * unit's own `unlock` gate is what is closed, `gateSentence` (the same
 * app-side helper the campaign map and brigade use) recomputes it from the
 * gate and the ledger, independently of the sim's wording. Only a reason with
 * no gate behind it at all -- "field camp destroyed", "no field camp", "not
 * available in the field" -- falls back to the runtime's own text, and none of
 * those three are ever the sim's `requires ...` phrasing.
 */
export function tileState(
  unit: DockUnit,
  view: DockView,
  ledger?: LedgerData,
  missionName: (id: string) => string | undefined = () => undefined,
  /** The pinned row, when one is pinned: the tile is judged against THAT line (a forward camp's menu may
   *  leave the unit out), and its name goes in the lock sentence. */
  onLine?: { readonly index: number; readonly label: string }
): TileState {
  const reason = onLine !== undefined && view.buildBlockedReasonOn !== undefined ? view.buildBlockedReasonOn(unit.id, onLine.index) : view.buildBlockedReason(unit.id);
  const affordable = view.logistics >= unit.logistics;
  if (reason === null) {
    return { affordable, lock: null, capped: null, queue: queueFor(view, unit.id) };
  }
  // GH-277 forward camp: the line does not build this unit. A code from the runtime, worded here (never shown as is).
  if (reason === NOT_ON_LINE) {
    return {
      affordable,
      lock: { short: t('dock.lock.notOnLine'), full: t('dock.lock.notOnLineFull', { camp: onLine?.label ?? '' }) },
      capped: null,
      queue: queueFor(view, unit.id),
    };
  }
  const sentence = unit.unlock ? gateSentence(unit.unlock, ledger, missionName) : null;
  // The cap is the runtime's call (`popCapped` already puts the gate and the
  // camp first), but a gate that is still closed on this side of the wire wins
  // too: a lock is the more useful thing to read, and "pop full" on a unit the
  // campaign has not opened would be a second, wrong reason.
  if (sentence === null && view.popCapped?.(unit.id) === true) {
    return { affordable, lock: null, capped: { short: t('dock.cap.short'), full: capSentence(unit, view, true), title: capSentence(unit, view, false) }, queue: queueFor(view, unit.id) };
  }
  return {
    affordable,
    lock: { short: lockLabel(unit.unlock, ledger), full: sentence ?? reason },
    capped: null,
    queue: queueFor(view, unit.id),
  };
}

/**
 * The feed note for a build the runtime's pre-check (`canBuild`) refused after
 * the lock and the cap had their say (error-states K-10). A purse short of the
 * price names both numbers; anything else (the mission has ended, a named camp
 * fell between the tile's paint and the click) is worded without blaming
 * logistics, because the purse was not what refused it. Built from the same
 * `logistics` the tile's `affordable` reads, so the note and the dimmed tile
 * cannot disagree. `name` arrives already escaped.
 */
export function refusedBuildNote(unit: DockUnit, view: Pick<DockView, 'logistics'>, name: string): string {
  if (view.logistics < unit.logistics) {
    return t('dock.note.cannotAfford', { name, cost: unit.logistics, have: view.logistics });
  }
  return t('dock.note.notAccepted', { name });
}

/**
 * The capped tile's full line, with the numbers (Q6). At the cap it is "A unit
 * must fall first."; with room left but not enough for THIS unit (11/12 and a
 * 2-population Eitan) it names what the unit needs. A view that says capped
 * without saying how full gets the short label's own words: the sim's English
 * (`population cap reached (...)`) never reaches the player by construction.
 */
function capSentence(unit: DockUnit, view: DockView, named: boolean): string {
  const pop = view.populationView?.() ?? null;
  if (pop === null) return t('dock.cap.short');
  if (pop.used < pop.cap) {
    const need = unit.population ?? 1;
    return named
      ? t('dock.cap.need', { used: pop.used, cap: pop.cap, name: unit.name, need })
      : t('dock.cap.needTitle', { used: pop.used, cap: pop.cap, need });
  }
  return t('dock.cap.full', { used: pop.used, cap: pop.cap });
}

// ---------------------------------------------------------------------------
// F4: one row per camp (WP-S-F GH-184 Lane A, the lead's direction B, 18 Oct).
//
// The runtime builds on several production lines -- one per standing camp --
// and reports each through `productionLines(side)`. The dock draws a row per
// line ABOVE the grid, and only when there is something to say: a mission with
// one camp whose line is idle and has no rally draws exactly today's dock
// (`linesShown`). Nothing here decides who builds where: an unpinned dock sends
// `build` with no `line`, which is the runtime's own "shortest queue" rule, and
// a pinned one names the line (`buildLine`).
// ---------------------------------------------------------------------------

/** One line as `MissionRuntime.productionLines(0)` reports it -- the fields the
 *  dock reads, kept structural so a test hands in a literal. Points are Q16.16. */
export interface LineSnapshot {
  readonly exit: readonly [number, number];
  readonly current: string | null;
  /** The queued unit ids, in order, the item in progress excluded. */
  readonly items: readonly string[];
  /** The item in progress, 0-1000. */
  readonly progress: number;
  /** The item in progress's remaining ticks (0 with none). */
  readonly ticksLeft: number;
  readonly contested: boolean;
  readonly rally: readonly [number, number] | null;
  /** False once the line's camp has fallen; the row stays, refused. */
  readonly alive: boolean;
  /** GH-277 forward camp: the line was opened by a completed production work, not authored. Absent reads false. */
  readonly appended?: boolean;
}

/** How many queued chips a row draws before folding the rest into `+n`. Three
 *  keeps a row inside the grid's width with the camp label, the item in
 *  progress, the state word and the rally button beside them. */
export const LINE_QUEUE_CHIPS = 3;

export type LineState = 'idle' | 'building' | 'paused' | 'lost';

/** One camp's row, worded. */
export interface LineView {
  readonly index: number;
  readonly state: LineState;
  /** The item in progress, or null. `secs` is the whole-second countdown. */
  readonly current: { readonly unit: string; readonly percent: number; readonly secs: number } | null;
  /** The first `LINE_QUEUE_CHIPS` queued items, with their index into the queue
   *  (what `cancelBuild` takes). */
  readonly chips: readonly { readonly unit: string; readonly index: number }[];
  /** Queued items past the chips. */
  readonly more: number;
  readonly hasRally: boolean;
}

/**
 * Whether the dock draws its rows at all. More than one line always does (the
 * player needs to see which camps exist to pin one). A single line does only
 * once it has something to show -- an item, a queue or a rally -- so a mission
 * with one idle camp keeps today's dock to the pixel (the golden captures and
 * every mission shipped before a second camp).
 */
export function linesShown(lines: readonly LineSnapshot[]): boolean {
  if (lines.length > 1) return true;
  const l = lines[0];
  // A forward camp's line is always worth a row: the player raised it, and the row is where it is pinned and rallied.
  if (l !== undefined && l.appended === true) return true;
  return l !== undefined && (l.current !== null || l.items.length > 0 || l.rally !== null);
}

/**
 * A row's name as a catalogue key and its number: an authored camp is "Camp {index + 1}" (as it always was), a line a
 * production work opened is "Forward {n}", n counting the forward lines up to and including this one. The appended
 * lines are the tail of the list, so the camps' numbers never move when a forward camp stands.
 */
export function lineName(lines: readonly LineSnapshot[], index: number): { readonly key: 'dock.camp' | 'dock.line.forward'; readonly n: number } {
  if (lines[index]?.appended !== true) return { key: 'dock.camp', n: index + 1 };
  let n = 0;
  for (let i = 0; i <= index; i++) if (lines[i]?.appended === true) n++;
  return { key: 'dock.line.forward', n };
}

export function lineView(l: LineSnapshot, index: number): LineView {
  const state: LineState = !l.alive ? 'lost' : l.current === null ? 'idle' : l.contested ? 'paused' : 'building';
  const current =
    l.current === null
      ? null
      : { unit: l.current, percent: l.progress / 10, secs: Math.ceil(l.ticksLeft / TICKS_PER_SECOND) };
  const chips = l.items.slice(0, LINE_QUEUE_CHIPS).map((unit, i) => ({ unit, index: i }));
  return { index, state, current, chips, more: Math.max(0, l.items.length - LINE_QUEUE_CHIPS), hasRally: l.rally !== null };
}

/**
 * The `line` a tile click sends: the pinned row's, or undefined for the
 * runtime's shortest queue. A pin on a line that has since fallen, or that no
 * longer exists, is dropped rather than sent: the runtime would refuse a build
 * naming a dead line, and the player asked for "build", not for "build there or
 * nowhere".
 */
export function buildLine(pinned: number | null, lines: readonly LineSnapshot[]): number | undefined {
  if (pinned === null) return undefined;
  return lines[pinned]?.alive === true ? pinned : undefined;
}

/** What makes one line's rally show in the world (the lead's R3 ruling): its row
 *  pinned, hovered or focused, Set rally armed for it, or the few seconds after
 *  its rally was set (`flashUntil`, frame-clock ms). */
export interface RallyFocus {
  readonly pinned: number | null;
  readonly hovered: number | null;
  readonly focused: number | null;
  readonly armed: number | null;
  readonly flashUntil: ReadonlyMap<number, number>;
}

/** How long a newly set rally stays drawn, in ms -- the refuge ping's span. */
export const RALLY_FLASH_MS = 3000;

/** A rally as the renderer's `rallyMarks` seam takes it: from the camp exit to
 *  the point, in tiles. */
export interface RallyMark {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

/**
 * The rally marks to draw this frame: on demand only, never standing. A line
 * with no rally draws nothing, armed or not -- there is no point to mark yet,
 * and the move cursor is the armed state's own picture.
 */
export function rallyMarks(lines: readonly LineSnapshot[], focus: RallyFocus, nowMs: number): RallyMark[] {
  const out: RallyMark[] = [];
  lines.forEach((l, i) => {
    if (l.rally === null || !l.alive) return;
    const shown =
      focus.pinned === i ||
      focus.hovered === i ||
      focus.focused === i ||
      focus.armed === i ||
      nowMs < (focus.flashUntil.get(i) ?? -Infinity);
    if (!shown) return;
    out.push({
      from: { x: fx.toNumber(l.exit[0]), y: fx.toNumber(l.exit[1]) },
      to: { x: fx.toNumber(l.rally[0]), y: fx.toNumber(l.rally[1]) },
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Field works (GH-277): the dock's third group.
// ---------------------------------------------------------------------------

/** What one "Field works" tile shows. `ready` is the only state a click arms. */
export interface WorksTileState {
  typeId: string;
  state: 'ready' | 'locked' | 'unaffordable' | 'none_left' | 'needs_engineers' | 'needs_blade' | 'no_line_slot';
  left: number;
  max: number;
  logistics: number;
}

/**
 * The tile's state from the runtime's own answer. `reason` is
 * `constructReason(typeId)` with no tile, so it is one of the dock-level
 * refusals or null; a placement refusal (which that call never returns) and
 * `not_listed` read as the tile being unavailable, never as a crash.
 */
export function worksTileState(offer: WorksOffer, reason: WorksRefusal | null): WorksTileState {
  let state: WorksTileState['state'];
  switch (reason) {
    case null:
      state = 'ready';
      break;
    case 'unaffordable':
      state = 'unaffordable';
      break;
    case 'none_left':
      state = 'none_left';
      break;
    case 'needs_engineers':
      state = 'needs_engineers';
      break;
    case 'needs_blade':
      state = 'needs_blade';
      break;
    case 'no_line_slot':
      state = 'no_line_slot';
      break;
    case 'locked':
    case 'not_listed':
      state = 'locked';
      break;
    default:
      // A placement refusal needs a tile, which the dock never asks about.
      state = 'ready';
  }
  return { typeId: offer.typeId, state, left: offer.left, max: offer.max, logistics: offer.logistics };
}
