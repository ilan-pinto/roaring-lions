// The player's HUD: the top strip, the hold clock, the commander, the event
// feed, and the bottom-centre selection cluster.
//
// This used to live inside DebugOverlay, in @lions/render, which put the face
// of the game inside the development instrument and inside the rendering
// package. Both were wrong. The HUD is shell (CLAUDE.md: app owns "shell,
// input, UI"), and it is what a player looks at continuously; the roll feed and
// the detection maths that stayed behind in the overlay are what a developer
// looks at while tuning the model.
//
// The layout is map-first as of GH-153. Three stacked `rl-panel` sections in
// the corners covered about a third of a 1440x900 viewport and hid the corner
// a player pans toward most; everything a player reads continuously is now
// edge-anchored, unpanelled, and 8px off the frame. The one panel left on the
// mission screen is projected fire, and it earns its box by being dense,
// transient, and read against whatever the cursor is over.
//
// The bottom-right inspect panel is gone as of slice 2, replaced by the
// cluster at the bottom centre: the order row over either a row of 150px chips
// (one per unit type in the selection) or one 460px card. What still draws the
// way it did is the production panel in production.ts, which the
// reinforcements dock replaces in a later slice.
//
// Nothing here reads or writes sim state — it renders what the sim reports
// (invariant 4). The arithmetic is in hud-model.ts and selection-model.ts, so
// that the strip's inline clock and the big centred clock cannot derive the
// same number twice, and so that "can this selection unload" is answered once.

import { FIELD_FIX_TICKS, WOUND_DOWN, WOUND_STABILISED, fx, type HitProjection, type Sim } from '@lions/sim';
import type { KitLevel } from '@lions/data';
import { isOwnSide } from '@lions/render';
import type { ResolvedCommander } from '../campaign';
import type { RosterEntry } from '../ledger-store';
import type { HintLine } from './hint-model';
import type { AlertTier } from './alerts';
import { bearingBetween } from './alert-place';
import { showCard, sidewaysWheel } from './card-row';
import { placePhrase } from './mission-notice';
import { FeedModel } from './feed-model';
import { t } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { confirmDialog } from './confirm';
import { leaveCopy } from './leave-copy';
import { escapeHtml } from './escape-html';
import { kitIconSignDecorHtml, kitIconSignHtml, kitPipsHtml, withKitSign, type IconBranch, type KitSummary } from './kit-sign';
import { flash, leave, titleCard } from './motion';
import { markSvg } from './mark';
import { fireState } from './fire-state';
import { bleedView, type BleedView } from './bleed';
import { SayQueue, type SayLine } from './say-queue';
import { woundRecordText } from './service-record';
import { invoiceClock, type InvoiceLine } from './conduct-invoice';
import type { HudElement } from './hud-elements';
import type { CursorName } from '../input/cursor';
import { ORDER_SIGHT } from './order-sight';
import { isMountCarrier, roleBadgeSvg, roleBucket } from './role';
import { HALF_INK_CLASS, slowedSymbolSvg, symbolLabel, symbolSvg, type SymbolId } from './symbol';
import { aimPenaltyPct, breakSeconds, combatBand, hpWord, recoverySeconds, repairTicksLeft, suppressionMeter, SHAKEN_FROM, vehicleDamage } from './combat-state';
import { bindDelegatedTip, bindTip } from './tooltip';
import { VoiceCaption } from './voice-caption';
import { weaponName } from './weapon-name';
import { restockCardLine, restockStanding, roundsCardLines, roundsFacts, roundsSpent, suppliesRounds } from './rounds-card';
import type { FormationClosedReason } from '../net/versus-formations';
import { patchChildren } from './dom-patch';
import {
  FORMATION_IDS,
  classCounts,
  formationCardLines,
  formationLabel,
  formationReason,
  formationRow,
  formationTag,
  type FormationCounts,
  type FormationId,
  type FormationView,
} from './formation-model';
import { formationCheckpointOf, formationMemberView, formationOfUnit, formationUnitFacts } from './formation-sim';
import { formationGlyphHtml, formationTipHtml } from './formation-view';
import { heldHoverTarget, heldReadout, silentInBuilding, type HeldReadout } from './held-readout';
import { auraChipKey, worksCardProgressText, type WorksCardModel } from './works-model';
import { medicCardLine } from './medic-card';
import { engineerChip, patientStepLine, repairerCardLine, repairResetCue } from './repair-card';
import {
  beatDwellMs,
  clockText,
  conductDefinition,
  countSuppressed,
  holdClock,
  limitClock,
  objectiveGlyph,
  roeTone,
  speakerPlate,
  speakerPortrait,
  stepBeat,
  stripObjectives,
  textToneClass,
  groupedPenalties,
  noShotReason,
  flightKey,
  ridersOf,
  type MissionView,
  type ObjectiveView,
  type Tone,
} from './hud-model';
import { tunnelTallyText } from './tunnel-tally';
import {
  ORDERS,
  breachButton,
  groupChips,
  hpTone,
  orderRow,
  stepFocus,
  type ChipMark,
  type ChipView,
  type OrderId,
  type OrderSpec,
  type SelectionFacts,
  type UnitFacts,
} from './selection-model';

export type { MissionView, ObjectiveView, Tone } from './hud-model';
export type { OrderId } from './selection-model';

/**
 * Who delivers the orders, and who else can speak on the bar.
 *
 * `shai` is Shai's rank and plate ALREADY resolved for the current mission
 * (`commanderForMission`, `campaign.ts`) -- this file has no mission id and
 * no `world`/`commander.json` to resolve one from, so the caller (`main.ts`)
 * hands over the answer rather than the ingredients. `idit` is her static
 * plate, needed only when a `say` line is hers.
 *
 * `portrait`, on both, is the RESOLVED URL (`portrait-catalogue.ts`'s
 * `commanderPortraitUrl`, called in `main.ts`) -- not the bare file name
 * `commander.json` authors. `.rl-cmd__face` shows whichever one belongs to
 * the current speaker and falls back to its hatch when that person's is
 * `undefined`, which covers both "never authored" and "authored, file not
 * on disk yet" identically.
 *
 * `enemy` carries a portrait ONLY -- no name, no plate (storyline.md G18:
 * the bar shows the front's villain a face, never a name; `speakerPlate`
 * still answers the literal word `ENEMY` regardless of this field).
 * `main.ts` resolves it from the current mission's `town`, through
 * `regionForTown` and `villainPortrait` (`campaign.ts`), to
 * `commander.json`'s `villains` block -- absent on a sandbox (no owning
 * town), on a front whose villain has no portrait authored yet, or on any
 * mission the enemy has not spoken on at all, which is also fine: this
 * field is read only while an `enemy` `say` line is showing.
 */
export interface HudCommanderInfo {
  shai: ResolvedCommander;
  idit: { name: string; plate: string; portrait?: string };
  /** Gal Sela (GH-2176): a plate, and no portrait until hers is made, which shows the hatch. */
  gal?: { name: string; plate: string; portrait?: string };
  enemy?: { portrait?: string };
}

/** The feed is punctuation, not a log. Four lines is what fits above the dock
 *  without the stack reaching the reinforcements tiles. */
const FEED_LINES = 4;
/** GH-3347: hands each HUD its own `data-battle` value. */
let battleMarks = 0;

/** How long a feed line stays, by tier (WP-P5, C3). The untiered 9 s is what
 *  every line held before tiers existed; a minor line goes sooner, a major
 *  one is still up for a player who looked away. Each restarts on a merge. */
const FEED_DWELL_MS: Readonly<Record<AlertTier | 'none', number>> = {
  minor: 7000,
  important: 9000,
  major: 12000,
  none: 9000,
};

/** How far the projected-fire panel sits from the target it describes. Right
 *  and slightly up, so it never covers the unit the player is aiming at. */
const FIRE_OFFSET = { x: 36, y: -8 };
/** The held tag's anchor offset: it ends this far LEFT of the building's
 *  centre (its CSS right-aligns it on `left`), mirroring the fire panel. */
const HELD_OFFSET = { x: 36, y: -8 };

/** Task 9: consecutive HUD ticks the projected-fire panel must stay visible
 *  before `deps.onProjectedFireShown` fires -- 3 ticks at the 4Hz
 *  `renderFire` cadence is ~0.75s, long enough that a player actually read
 *  it rather than swept the cursor past a hostile on the way somewhere else. */
const FIRE_TAUGHT_STREAK = 3;

/** The badge size in each of the two places a unit is pictured. Both are small
 *  enough that the mark is a shape rather than a drawing — the same reason the
 *  cursor's badge is seven buckets and not fourteen roles. S3e (Q7): the chip
 *  went 8 -> 10 when the badge became the G1 sheet's APP-6 mark, which is a
 *  smudge at 8; 10 is the floor wherever a unit is badged. */
const CHIP_BADGE = 10;
const CARD_BADGE = 10;
/** The order row's drawn mark. The px is only the attribute fallback: theme.css
 *  sizes every `.rl-sym` at 1em, and `.rl-order__glyph`'s own 0.875rem (14 px
 *  at scale 1) is what it draws at -- so `--ui-scale` still reaches it. */
const ORDER_GLYPH_PX = 14;
/** The top strip's two currency marks, likewise 1em of the strip's own type. */
const STRIP_GLYPH_PX = 14;

/** How long the intel figure pulses after an earn, ms on the frame clock.
 *  `theme.css`'s `.rl-earn-pulse` duration is the same number; a test pins it. */
export const EARN_PULSE_MS = 900;
/** And the size the same mark is drawn at when it is standing IN for missing
 *  art rather than labelling it — big enough to read as the picture. */
const CHIP_MARK = 18;
const CARD_MARK = 32;
/** The pinned status mark (GH-262, candidate A "pressed flat", G-PIN 28 Sep)
 *  in the art's bottom-left corner -- the kit sign holds top-right, the
 *  card's role badge top-left. 12 px on the 40 px chip art (the chip's kit
 *  star is 10, and r2 proved the family legible at 10), 16 px on the card's
 *  72 px frame. As with the kit sign, the px is the attribute floor and
 *  theme.css's rem rule is what draws, so `--ui-scale` reaches it. */
const PIN_MARK_CHIP = 12;
const PIN_MARK_CARD = 16;

/** The corner mark: one named image, so a screen reader hears "Pinned" once
 *  for the art rather than nothing (the svg itself is aria-hidden). Since
 *  pass C2/C4 (D5) the corner carries whichever status mark wins the line --
 *  broken, pinned, gun out or immobilised -- in its own ink (`data-mark`,
 *  theme.css), in the slot and at the size GH-262 gave the pinned mark. */
const MARK_SYMBOL: Readonly<Record<ChipMark, SymbolId>> = {
  broken: 'broken',
  pinned: 'pinned',
  gunOut: 'gunOut',
  immobilised: 'immobilised',
  // GH-706: no symbol of its own -- the immobilised mark at half ink (statusMarkHtml).
  slowed: 'immobilised',
};
/** A chip fact's optional formation field: absent for a unit in none, so a plain unit's facts are unchanged. */
function formationFact(f: FormationId | undefined, cp: { k: number; m: number } | undefined): { formation?: FormationId; formationCp?: { k: number; m: number } } {
  return f === undefined ? {} : { formation: f, ...(cp !== undefined ? { formationCp: cp } : {}) };
}

function markLabel(mark: ChipMark): string {
  switch (mark) {
    case 'broken':
      return t('hud.state.broken');
    case 'pinned':
      return t('hud.pinned.label');
    case 'gunOut':
      return t('hud.state.gunOut');
    case 'immobilised':
      return t('hud.state.immobilised');
    case 'slowed':
      return t('hud.state.slowed');
  }
}
/** The card's suppression meter (pass C2/C4, D2): two cells -- shaken,
 *  suppressed -- and the pinned mark, lit at the pin. No number. */
function suppressionMeterHtml(m: { shaken: number; suppressed: number; pin: boolean }): string {
  const cell = (f: number): string => `<b class="rl-supp__cell"><i style="width:${(f * 100).toFixed(0)}%"></i></b>`;
  return (
    `<div class="rl-supp" role="img" aria-label="${t('hud.supp.label')}">` +
    `<span class="rl-label">${t('hud.supp.label')}</span>` +
    cell(m.shaken) +
    cell(m.suppressed) +
    `<span class="rl-supp__pin"${m.pin ? ' data-on="1"' : ''}>${symbolSvg('pinned', STRIP_GLYPH_PX)}</span>` +
    `</div>`
  );
}

/** GH-707 P2: the unit card's bleed ring for a down wounded -- a conic ring that empties as he
 *  bleeds, with the seconds beside it; held (stabilised or carried) it stops and says so. */
function bleedRingHtml(v: BleedView): string {
  const word = v.stabilised ? t('hud.bleed.stabilised') : v.held ? t('hud.bleed.held') : t('hud.bleed.value', { s: v.seconds });
  return (
    `<div class="rl-bleed" role="img" aria-label="${t('hud.bleed.label')}: ${word}"${v.held ? ' data-held="1"' : ''}>` +
    `<span class="rl-bleed__ring" style="--bleed:${(v.fraction * 100).toFixed(0)}%"></span>` +
    `<span class="rl-label">${t('hud.bleed.label')}</span> ` +
    `<span class="rl-bleed__text">${word}</span>` +
    `</div>`
  );
}

function statusMarkHtml(mark: ChipMark, size: number): string {
  return `<span class="rl-pin-mark" data-mark="${mark}" role="img" aria-label="${markLabel(mark)}">${symbolSvg(MARK_SYMBOL[mark], size, mark === 'slowed' ? { className: HALF_INK_CLASS } : undefined)}</span>`;
}

/** The chip art with its corner marks. Unpinned, exactly `withKitSign`'s
 *  output, so an unpinned chip is byte-identical to one drawn before GH-262.
 *  Pinned, the same positioned host `withKitSign` builds for a kitted icon --
 *  built here for an unkitted one too -- with the kit sign kept IMMEDIATELY
 *  after the art (theme.css sizes the chip's stars by the adjacent-sibling
 *  selector `.rl-chip__art + .rl-kit-icon`) and the pinned mark after it. */
function chipArtHtml(artHtml: string, kit: KitLevel, mark: ChipMark | null, branches?: readonly IconBranch[]): string {
  if (mark === null) return withKitSign(artHtml, kit, branches);
  return `<span class="rl-kit-host">${artHtml}${kitIconSignHtml(kit, branches)}${statusMarkHtml(mark, PIN_MARK_CHIP)}</span>`;
}

/** The attributes that name a strip control across `renderStrip`'s 4 Hz
 *  rebuild, tried in this order: an objective row by its objective's id, a
 *  field by its tooltip key, the objectives button by its own marker. Every
 *  focusable thing the rebuild creates carries exactly one of them. */
const STRIP_FOCUS_KEYS = ['data-obj', 'data-tip', 'data-open-objectives'] as const;

/** A selector that finds `el`'s successor once `renderStrip` has replaced it:
 *  the one stable key it carries, never its position. Null when `el` carries
 *  none of the keys, and then nothing is restored.
 *
 *  Deliberately not its tag as well. Every key the strip renders is carried
 *  by exactly one element type, so a tag in the selector could never find a
 *  better successor -- measured: taking it out left every spec green -- and
 *  its one effect would be to drop focus on the rebuild where a control
 *  changes element (a field that becomes a button). */
function stripFocusSelector(el: Element): string | null {
  for (const attr of STRIP_FOCUS_KEYS) {
    const value = el.getAttribute(attr);
    if (value !== null) return `[${attr}="${CSS.escape(value)}"]`;
  }
  return null;
}

/**
 * The five order buttons, wired to whatever `main.ts` binds its keys to.
 *
 * A record and not five optional callbacks, so adding a sixth order is a
 * compile error here rather than a button that silently does nothing. Each
 * value is the SAME function object the keydown listener calls — that is the
 * whole contract of this type, and it is why the row cannot promise something
 * the key does not deliver.
 */
export type OrderHandlers = Record<OrderId, () => void>;

/** A zone this close to the map's centre (tiles) reads "centre", not a bearing. */
const ZONE_CENTRE_TILES = 2;

export interface HudDeps {
  sim: Sim;
  getSelection: () => number[];
  getMission: () => MissionView | null;
  /** Called at the end of every strip render, once the strip has drawn what
   *  `getMission` handed it: `main.ts` seals the intel last-earn batch here
   *  (`IntelMoments.sealEarn`). Optional: tests of other things omit it. */
  onStripRendered?: () => void;
  hoverStructure: () => number;
  hoverEntity: () => number;
  /** Field works (GH-277): the structure row of the own works the player has selected, -1
   *  none, or `-2 - site` for an unstaked site (`siteSelection`). With no unit selected and a card to show, the cluster draws the works card. */
  selectedWorks?: () => number;
  /** The card for that structure, or null for a complete works (rings only, no cancel). */
  worksCardOf?: (s: number) => WorksCardModel | null;
  /** The card's "Cancel works" button. */
  onCancelWorks?: (s: number) => void;
  /** The renderer's projection of a map point to the screen
   *  (`renderer.worldToScreen`). The logistics tip names each income zone by
   *  its bearing from the MAP's centre, read from two projected points, which
   *  no pan or zoom changes. Optional: absent, the zone lines carry no place. */
  project?: (x: number, y: number) => { x: number; y: number };
  /** The cursor the pointer shows right now, bare (`input/cursor.ts`'s
   *  `CursorName`). The fire panel reads it to say what a right-click on its
   *  target does (PA-08), so the panel and the cursor are one decision.
   *  Optional: a caller with no cursor (a test of something else) gets no
   *  line. */
  hoverCursor?: () => CursorName;
  gameVersion: string;
  /** PA-25: where the player is when there is no mission -- the sandbox
   *  map's own name -- so the strip names the ground, as a mission's does,
   *  rather than the game. Absent (tests, or nothing to name) keeps the
   *  game's name. */
  placeName?: string;
  /** A versus room's own faction (2026-10-14, KDF vs Sarim): the strip's
   *  objective slot names the force this seat commands instead of the Free
   *  Play line. Absent everywhere else, which keeps the strip as it was. */
  versusFaction?: 'kdf' | 'sarim';
  /** The win mode a versus room plays (GH-976 P2): the strip's line says how THIS match is won ("win the points race")
   *  rather than "destroy their force". Absent is annihilation, which keeps the line exactly as it was. */
  versusMode?: 'camp' | 'points' | 'flag';
  /** An economy room's purse (N3 Task 6, KDF against Sarim): the VIEWER's side's logistics
   *  and what its held zones pay a minute, and Conduct only for the KDF seat (LD7). Read
   *  only with no mission. A room shows no intel figure (LD5). Absent, or null: no purse --
   *  every mirror room, Free Play and every mission, which reads its own off `getMission`. */
  roomEconomy?: () => { logistics: number; ratePerMin: number; conduct?: number } | null;
  /** Shai's rank/plate for the mission in play, and Idit's static plate --
   *  see `HudCommanderInfo`'s own doc comment. */
  commander: HudCommanderInfo;
  /** What each order button does. Absent in tests that do not exercise the row
   *  — the buttons then render and are inert, which is also what a mission with
   *  no input wiring should look like. */
  orders?: OrderHandlers;
  /** Which order is armed and waiting for a click on the map, if any. */
  armedOrder?: () => OrderId | null;
  /** The Breach button (GH-3031 slice 4), at the end of the order row: whether this boot offers it, whether the room
   *  takes a breach, whether it is armed, and what a press does. Absent (every test that does not exercise it, and
   *  every boot that does not offer the breach): the button never shows. */
  breach?: { offered: () => boolean; open: () => boolean; armed: () => boolean; press: () => void };
  /** The formation row's buttons (GH-859 P1a), one handler per formation: the very objects the
   *  keys R/T/Y call, so a button and its key are one function (as `orders`). Absent in tests that
   *  do not exercise the row: the buttons then render and do nothing. */
  formations?: Record<FormationId, () => void>;
  /** Which formation is armed and waiting for a click on the map, if any. */
  armedFormation?: () => FormationId | null;
  /** `formationsOpenIn(netConfig?.mode)`: false in a versus room until P1b, where the row draws with
   *  every button inert and the versus reason. Absent: open (single-player, and every test that
   *  does not exercise the room). */
  formationsOpen?: () => boolean;
  /** Why it is closed when `formationsOpen()` is false (`formationClosedReason`, GH-859): the room kind's own line. Absent: the versus line. */
  formationClosedReason?: () => FormationClosedReason | undefined;
  /** The label an order button prints for the key that does the same thing.
   *  `row.key` (from `selection-model.ts`'s `ORDERS`) is an `input/keymap.ts`
   *  ACTION id for every bound order and the literal `'RMB'` for `attackMove`
   *  — this is how the row turns that id into the CURRENT keycap, honouring a
   *  rebind, rather than printing the id itself. Absent in tests that do not
   *  exercise the row, which prints `row.key` unchanged (the same as an
   *  identity mapping). */
  keyFor?: (action: string) => string;
  /** The picture URL for a unit type, or null where the type has none.
   *  Resolved once at boot in main.ts: the Blender portrait (GH-153), else the
   *  cropped icon, else a sheet frame. `slot` is `'chip'` for the selection
   *  chip -- where a figure team shows its ONE lead figure -- and `'full'`
   *  for the unit card. */
  portrait?: (typeId: string, slot: 'chip' | 'full') => string | null;
  /** True when the URL `portrait` above returned for this type came from a
   *  cropped `unitIcon` rather than a whole sheet frame -- `artHtml` uses this
   *  only to set `data-icon="1"`, which `theme.css` reads to pick
   *  `image-rendering` (a resampled crop must not be nearest-neighboured the
   *  way a palette-quantised sheet frame is). Absent in tests that do not
   *  exercise it, which is the same as every type reading as a sheet frame. */
  portraitIsIcon?: (typeId: string) => boolean;
  /** The campaign roster entry a fielded unit was drawn from, if any -- the
   *  card's callsign and service record. Absent in tests and for a fresh spawn
   *  with no campaign history. Readonly, matching `MissionRuntime.rosterEntryOf`:
   *  this is the runtime's own entry, not a copy, and the HUD only ever reads it.
   *  Widened to `RosterEntry` (app-side, `slot` optional) rather than the sim's
   *  own `LedgerRosterEntry` -- `main.ts` hands over the runtime's entry
   *  unchanged, and the widening is free because `slot` is optional. */
  rosterEntryOf?: (id: number) => Readonly<RosterEntry> | undefined;
  /** True when this unit was issued for the mission and returns to its lender
   *  afterwards (F3, `MissionRuntime.isOnLoan`). Absent -- a test, the sandbox,
   *  a mission-less boot -- means never: nothing is stamped by omission. */
  isOnLoan?: (id: number) => boolean;
  /** The memorial record for whoever last held this slot before it was
   *  refilled (WP-G-E4, R-6), or `undefined` if the slot has never been lost --
   *  the common case, and a fresh spawn's absent `entry.slot` never calls this
   *  at all. It reads the ledger `main.ts` booted this battlefield with -- a
   *  `const`, never rebound -- which is the right one mid-mission: this
   *  mission's own losses reach `roster.lost` only through the victory write
   *  at mission end. `type` already carries a resolved display name
   *  (the same lookup `units[type]?.name ?? type` the debrief uses) -- never a
   *  raw sim type id -- so `cardHtml`'s own fallback never has to resolve one. */
  predecessorOf?: (slot: number) => { name?: string; type: string; cause?: string } | undefined;
  /** The kit a KDF type carried INTO this mission (WP-S3g §3.4, D2): three
   *  tracks' pips and the hit points it bought, or null for a type with no
   *  account behind it. Tiers are type-wide and fixed for the mission (brigade
   *  D3), so `main.ts` reads them once at boot -- the account can change
   *  between missions, and the card must show what the sim actually applied.
   *  Only ever asked about the VIEWER's own units (`deps.viewer`), so in a
   *  versus room it is that side's kit (`net/room-kit.ts`): side 1's kitted
   *  types share side 0's ids. Absent in tests that do not exercise it. */
  kitOf?: (typeId: string) => KitSummary | null;
  /** Pass C2/C4 (D3): ticks this unit has been pinned without breaking,
   *  from the sim's own `pinned` event (`ui/pinned-since.ts`), or null. */
  pinnedTicks?: (id: number) => number | null;
  /** The kit level every HUD icon carries (plan 2b): main.ts's one read of
   *  upgradePrepass.unitKit. Asked only about the viewer's own units (the
   *  viewer's side's table in a versus room); absent reads as 0 everywhere. */
  kitLevelOf?: (typeId: string) => KitLevel;
  /** Narrow the selection to one chip's sub-group. */
  setSelection?: (ids: number[]) => void;
  /** Game speed as a multiplier: 0 paused, 1 normal, 2 double. The strip owns
   *  the buttons; the frame loop owns the number. */
  getSpeed?: () => number;
  setSpeed?: (speed: number) => void;
  /** Audio state, mirrored by the `m` key. Returns the new muted state. */
  isMuted?: () => boolean;
  toggleMute?: () => void;
  /** Task 6: whether the pause modal is up. `paintSpeed` reads this to dim
   *  the speed chips -- distinct from `getSpeed() === 0`, which is a player
   *  choice (a deliberate hold at 0x) rather than the mission being paused. */
  isPaused?: () => boolean;
  /** The navigation behind "leave the mission", confirmed first -- the Hud
   *  reads no `window.location` of its own and spells no path (`ui/confirm.ts`'s
   *  own header: this used to be a plain `<a href="?campaign">` with no confirm
   *  at all). `main.ts` passes
   *  `() => window.location.assign(routes.campaign())` -- still a FULL
   *  navigation, because a mission's teardown does not exist yet; absent in
   *  tests that do not exercise the click. */
  leave?: () => void;
  /** K-13: a free-play sandbox, not a mission -- the leave confirm words
   *  itself for it. Absent means a mission. */
  freePlay?: boolean;
  /** GH-1393: this mission was resumed from a save, which a leave keeps (the confirm says so). */
  resumed?: boolean;
  /** A room's exit (N1b final fix wave, M-1): the leave control's tooltip
   *  and what its click runs, in place of the HUD's own leave confirm. The
   *  battlefield passes the pause menu's own confirmed Surrender (or Quit,
   *  once the match is over); `run` asks its own confirm. `tip` is a function
   *  because the answer changes under a HUD that outlives the match (L-3);
   *  it is read at build and on every hover or focus. Absent -- every
   *  screen but a room -- the leave control is exactly as it was. */
  exit?: { tip: () => string; run: () => void };
  /** Task 6: opens (or, on a second call, closes) the in-mission objective
   *  tracker -- the strip's `+N` control is the one thing on this bar that
   *  reads the mission's FULL objective list rather than the one primary
   *  `renderStrip` already stamps inline. `main.ts` mounts the shared
   *  `objectivesPanel` lazily behind this call; absent in tests that do not
   *  exercise the click, which is the same as the control doing nothing. */
  openObjectives?: () => void;
  /** Task 9: what the bottom-centre hint line says, right now -- built by
   *  `main.ts` from `hint-model.ts`'s `hintFor` and the facts only the shell
   *  has (the selection, the hover, and the two `lions.seen` first-use
   *  flags). Absent in tests that do not exercise it, which falls back to
   *  today's plain controls line -- the same "a HUD built without this dep
   *  behaves as before" rule every other optional dep here follows. `hud.ts`
   *  itself carries no facts and no storage: it only asks the question and
   *  paints the answer, merging in a live key cap (`keyFor`) for the one
   *  hint that names a key. */
  hint?: () => HintLine | null;
  /** Task 9: the projected-fire panel has now held the screen for three
   *  consecutive HUD ticks (~0.75s at 4Hz) -- `renderFire`'s own streak
   *  counter, not a raw "is it visible this frame" signal, so a panel that
   *  flickers past on one hover does not teach the same lesson a panel the
   *  player actually read does. Called once per streak; `main.ts` marks
   *  `lions.seen.projectedFire` from it. Absent in tests that do not
   *  exercise it, which is the same as never marking it. */
  onProjectedFireShown?: () => void;
  /** GH-345: whether one HUD surface is on screen right now -- the
   *  progressive-disclosure set (`tutorial/hud-visibility.ts`), asked every
   *  tick. A hidden surface is inert, not merely invisible: a hidden feed
   *  drops its notes, a hidden Conduct field opens no tooltip. Absent shows
   *  everything, which is every HUD built before this existed. */
  isShown?: (el: HudElement) => boolean;
  /** GH-345: the running Conduct invoice and the mission's floor, for the
   *  strip's Conduct field (hover for the tip, click to pin it open). Absent
   *  in tests that do not exercise it, which keeps the definition-only tip. */
  conductInvoice?: () => { lines: readonly InvoiceLine[]; floor?: number };
  /** The side the player commands (network design §5.1), 0 in single-player
   *  and when absent: the orders, the own-unit card, the kit and the
   *  suppression count are that side's. */
  viewer?: number;
  /** Fog: is this world point in the viewer's sight right now
   *  (`Renderer.isVisible`). The held readout ("2 / 4 inside") follows the
   *  banner's rule through it -- another side's building only while in
   *  sight. Absent reads nothing as in sight, so only the viewer's own
   *  buildings are counted. */
  isVisible?: (wx: number, wy: number) => boolean;
  /** The friendly unit under the pointer (`Renderer.rangeRingPreview`), -1
   *  for none: hovering one inside a building shows that building's count. */
  hoverFriendly?: () => number;
}

/** GH-3374: a collapse objective's route count, as a segment of its own after the line it belongs to. Outside that
 *  line because the line is the strip's one shrinking field and is cut to nothing on a narrow screen. */
function tallySegment(o: ObjectiveView): string[] {
  if (!o.tunnels) return [];
  return [
    `<span class="rl-strip__obj rl-strip__tally" data-tally="${escapeHtml(o.id)}">` +
      `${escapeHtml(tunnelTallyText(o.tunnels, 'strip'))}</span>`,
  ];
}

export class Hud {
  private readonly strip: HTMLDivElement;
  /** S-F F2 C3: the logistics figure under the pointer / holding focus. */
  private logisticsHover = false;
  private logisticsFocus = false;
  private readonly stripBody: HTMLDivElement;
  private readonly stripInfo: HTMLDivElement;
  private readonly speedChips: { el: HTMLButtonElement; speed: number }[] = [];
  /** The chip row itself, so `paintSpeed` can dim it as a whole with
   *  `data-paused` (theme.css) rather than each chip individually. */
  private readonly speedCluster: HTMLDivElement;
  private readonly muteChip: HTMLButtonElement;
  /** The bottom-centre cluster: the order row over the chips or the card. */
  private readonly sel: HTMLDivElement;
  /** GH-3347: the formation row and the order row, side by side where they fit. */
  private readonly orderRows: HTMLDivElement;
  /** GH-3347: the card or the chips, with the hint line beside them where it fits. */
  private readonly cardRow: HTMLDivElement;
  /** GH-3347: this HUD's own value of the root's `data-battle` mark (see the constructor). */
  private readonly battleMark = String(++battleMarks);
  private readonly orderBar: HTMLDivElement;
  private readonly orderBtns = new Map<OrderId, HTMLButtonElement>();
  /** GH-3031 slice 4: the Breach button, after the order row's own. Built once, repainted by `renderOrders`. */
  private readonly breachBtn: HTMLButtonElement;
  /** The formation row above the order row (GH-859 P1a): built once, repainted at 4 Hz like the orders. */
  private readonly formationBar: HTMLDivElement;
  private readonly formationTagEl: HTMLSpanElement;
  private readonly formationBtns = new Map<FormationId, HTMLButtonElement>();
  /** The row as last painted, so a tooltip shown later words each inert reason with the row's own parameters. */
  private formationViews = new Map<FormationId, FormationView>();
  /** The free, placeable units of the last painted selection by legend class: the tooltip's schematic. */
  private formationCounts: FormationCounts = classCounts([]);
  private readonly cluster: HTMLDivElement;
  /** Which sub-group the lime frame is on, and the type ids it indexes into.
   *  Kept as an index rather than a type id so Tab has something to step, and
   *  re-clamped on every rebuild so a sub-group wiped out by casualties does
   *  not leave the frame pointing past the end of the row. */
  private chipFocus = 0;
  private chipTypes: string[] = [];
  /** What the cluster's children currently are, so `renderCard` knows whether
   *  it may PATCH them in place (card over card) or must assign `innerHTML`
   *  (anything else: first render, after chips, after an empty selection). */
  private clusterShows: 'card' | 'chips' | 'works' | null = null;
  /** The works card's identity (site + name); the beat patches numbers in place while it holds. */
  private worksCardKey = '';
  /** The unit id the cluster's card was last drawn for. A card is patched only
   *  for the SAME unit: a different unit gets a fresh `innerHTML`, so the hp
   *  fill (which eases its width) does not slide from one unit's health to
   *  another's. */
  private clusterCardUnit = -1;
  /** The selection the card row was last drawn for (GH-3387). */
  private rowSel = new Set<number>();
  /** The chip row's own data from the last `renderChips`, so the delegated
   *  chip tooltip (bound once, in the constructor) can look a hovered chip's
   *  name and count back up by `data-tip` at SHOW time, rather than needing
   *  the html baked into the chip's own markup the way `title` used to carry
   *  it -- `groupChips` is already recomputed at 4 Hz, so this is never more
   *  than one tick stale. */
  private chipViews: ChipView[] = [];
  private readonly clock: HTMLDivElement;
  private readonly feed: HTMLDivElement;
  /** WP-P5: which feed lines are live, for merging repeats. */
  private readonly feedModel = new FeedModel();
  private readonly feedRows = new Map<number, { el: HTMLElement; timer: number }>();
  /** WP-AU1 D8: the caption slot under the feed, never inside it -- see
   *  `voice-caption.ts`. Owns its own hold timer, released in `destroy()`. */
  private readonly captionBox = new VoiceCaption();
  private readonly hint: HTMLDivElement;
  private readonly fire: HTMLDivElement;
  private readonly cmd: HTMLDivElement;
  private readonly cmdFace: HTMLDivElement;
  private readonly cmdFaceImg: HTMLImageElement;
  private readonly cmdQuote: HTMLDivElement;
  private readonly cmdWho: HTMLSpanElement;
  private readonly cmdFill: HTMLElement;
  private readonly cmdPrev: HTMLButtonElement;
  private readonly cmdNext: HTMLButtonElement;
  private readonly banner: HTMLDivElement;
  /** GH-345: the Conduct invoice pinned open under the strip -- by a click on
   *  the Conduct field, or by tutorial beat 9. */
  private readonly invoice: HTMLDivElement;
  private invoiceOpen = false;
  private bannerShown = false;
  private tickN = 0;
  /** Task 9: consecutive HUD ticks (the 4Hz `renderFire` cadence, not raw
   *  `onTick` calls) the projected-fire panel has been visible without a
   *  gap -- reset to 0 the instant it hides. `renderFire` calls
   *  `deps.onProjectedFireShown` once it reaches `FIRE_TAUGHT_STREAK`, and
   *  only once per streak: a panel a player glances past on one hover has
   *  not taught them anything, where one they held over for ~0.75s has. */
  private fireVisibleStreak = 0;
  /** PA-19: the entity the projected-fire panel and the card's "Engaging"
   *  line were last built naming, or -1. `onTick` rebuilds the one whose
   *  target has died since, on that tick rather than the next 4 Hz one --
   *  a killed tank's name hung over its own fireball for up to 250 ms. */
  private fireShownFor = -1;
  /** The held tag (lead ruling 2026-10-14): "House · 2 / 4 inside" beside a
   *  hovered held building, placed from the frame loop like the fire panel. */
  private readonly held: HTMLDivElement;
  /** The placement tooltip beside the cursor while a field work is armed (GH-277): the
   *  refusal, and for an intel centre the ring legend. Plain text lines; hidden otherwise. */
  private readonly worksTip: HTMLDivElement;
  /** The structure the held tag is showing, -1 when it is hidden. */
  private heldShownFor = -1;
  private engagingShownFor = -1;

  /** Fix round 1 (task 6 review, I1/I3): whether the in-mission tracker is
   *  open, mirrored onto the strip control's own `aria-expanded` every
   *  rebuild. `data-open` on `this.strip` (below) is for CSS; this is for a
   *  screen reader, and `renderStrip` rebuilds the button from THIS field
   *  every 4 Hz, so the attribute cannot go stale the way a plain DOM write
   *  made once, on the button `main.ts` will replace on the next tick, would. */
  private objectivesOpen = false;

  /** "${rank} ${name}", precomputed once from `deps.commander.shai` --
   *  the combined line the face tooltip and the open bar's `who` line both
   *  show, exactly what the retired `COMMANDER.rank` constant used to hold
   *  as one hard-coded string. */
  private readonly commanderLine: string;

  /** The mission's briefing, split into the beats it is delivered in. */
  private beats: string[] = [];
  private beatIdx = 0;
  private beatTimer = 0;
  /** H3: the commander bar's landing pulse (`landCommander`). */
  private landTimer = 0;
  /** A `say` line (GDD §11) currently overriding the bar's own beat display
   *  -- see `say()`. Cleared by paging (`pageCommander`) or replaced by the
   *  next line; never by a timer, so a radio transmission does not vanish
   *  mid-read the way a beat's own timed fold would. */
  private activeSay: SayLine | null = null;
  /** GH-3061: the lines waiting for the one above to be read. */
  private readonly sayQueue = new SayQueue();

  /** Objective status and ROE from the previous refresh, so a change can be
   *  punctuated. Without this the HUD can only show state, never report that
   *  state just changed — and a completed objective is exactly the thing a
   *  player misses while looking somewhere else on the map. */
  private lastStatus = new Map<string, string>();
  private lastRoe: number | null = null;

  /** The markup `renderStrip` last wrote into `stripBody` and `stripInfo`.
   *  A run whose new markup is identical is not rewritten, so its nodes --
   *  and the keyboard focus or open tip on one of them -- survive the 4 Hz
   *  rebuild untouched (Task 10, fix round 1). Null until the first paint. */
  private paintedStripBody: string | null = null;
  private paintedStripInfo: string | null = null;

  /** GH-77 / F-Q7: the intel earn last seen (by its sim tick, its identity) and
   *  the frame-clock moment it was first seen, so the figure pulses once per
   *  earn for `EARN_PULSE_MS` and not once per 4 Hz rebuild. */
  private earnSeen: { tick: number; atMs: number } | null = null;

  /** True only for the length of the `focus()` call that hands focus to a
   *  rebuilt node whose predecessor had NO tip open. That call fires
   *  `focusin`, which the strip's delegated tip opens on; the resolver
   *  answers null while this is set, so a restore never opens a tip by
   *  itself -- only the player's own hover or focus does. */
  private stripTipQuiet = false;
  /** True only while `renderCard` re-focuses a card flag it just rebuilt:
   *  the restore fires `focusin`, which would otherwise open a tip the
   *  keyboard player had not asked for (same rule as `stripTipQuiet`). */
  private clusterTipQuiet = false;

  /** Everything this HUD put directly on `host`, in append order, so
   *  `destroy()` has one list to walk rather than a hand-kept set of field
   *  names that goes stale the next time a pane is added. Filled at the single
   *  `host.append(...)` in the constructor. */
  private readonly roots: HTMLElement[] = [];

  /** Every `bindTip`/`bindDelegatedTip` disposer this HUD registered --
   *  released in `destroy()`. `Element.remove()` on `roots` (below) already
   *  drops every hover/focus listener these calls added, since they live on
   *  descendants of `this.strip`/`this.cluster`; what it cannot reach is the
   *  shared tooltip's app-wide Escape listener on `window`, which is why the
   *  disposers still run first. All ten of this HUD's tooltips share one
   *  `.rl-tip` element, hosted on `this.strip` rather than on `document.body`
   *  -- `document.body` is what `host` (this HUD's own mount point) actually
   *  is in the real app, and a tip element that lived there directly would be
   *  a body child that outlives every `destroy()`, which is exactly the kind
   *  of leftover node `pnpm ui:routes` exists to catch. */
  private readonly tipDisposers: Disposer[] = [];

  /**
   * The strip and chip delegated tips' own `refresh()` (`./tooltip`'s
   * `DelegatedTip`), called after every `renderStrip`/`renderChips` — both
   * rebuild their container's tipped descendants wholesale via `innerHTML`
   * and fire no event of their own, so a tip shown for the OLD node would
   * otherwise freeze on stale content (a `{rate}` that stopped ticking, a
   * chip's `×{count}` that stopped counting) until the pointer physically
   * left and re-entered. Assigned once in the constructor, where the two
   * `bindDelegatedTip` calls that produce them live.
   */
  private readonly refreshStripTip: () => void;
  private readonly refreshChipTip: () => void;

  /** The live title card (`titleCard` in `motion.ts`) and its own dismisser,
   *  held rather than discarded: the card registers two window listeners and a
   *  timer to take itself down, and holds for up to five seconds with
   *  `dispatch`. Leaving a mission inside that window has to cancel all three
   *  AND remove the element, because the dismisser only starts a 250 ms fade.
   *  The ELEMENT is held rather than found again by selector -- this HUD's host
   *  is `document.body` in the real app, and a `.rl-titlecard` sweep of the
   *  shared body could match a card this HUD did not create. Null whenever no
   *  card is up. */
  private title: { el: HTMLElement; dismiss: () => void } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly deps: HudDeps
  ) {
    this.commanderLine = `${deps.commander.shai.rank} ${deps.commander.shai.name}`;
    this.strip = document.createElement('div');
    this.strip.className = 'rl-strip';

    // Three runs, for two different reasons.
    //
    // Left and right, because the strip's two halves report different things:
    // what the mission wants (name, ROE, the objective in hand) and what the
    // force has (resources, suppression, the controls). The right half is
    // pushed over by `rl-strip__gap`.
    //
    // Rebuilt and persistent, because the mission fields are innerHTML'd
    // wholesale four times a second while the speed chips, the campaign link
    // and the mute toggle carry listeners. One innerHTML over both would drop
    // those listeners 4 Hz and break the very first click on any of them.
    //
    // `display: contents` on the rebuilt runs so the strip's own flex gap
    // falls between the fields rather than around a wrapper holding them all.
    this.stripBody = document.createElement('div');
    this.stripBody.style.display = 'contents';
    this.stripInfo = document.createElement('div');
    this.stripInfo.style.display = 'contents';

    const mark = document.createElement('span');
    mark.className = 'rl-strip__mark';
    mark.innerHTML = markSvg(15, 12);
    mark.title = `Roaring Lions${deps.gameVersion ? ` v${deps.gameVersion}` : ''}`; /* i18n-ok: proper noun */

    const right = document.createElement('div');
    right.className = 'rl-strip__right rl-strip__gap';
    right.appendChild(this.stripInfo);
    this.strip.append(mark, this.stripBody, right);

    // Delegated, once, here -- exactly the lesson `stripBody`'s own three-run
    // comment above already records for the speed chips and the mute toggle,
    // and the same fix `this.cluster`'s click listener below applies for the
    // selection chips: `renderStrip` innerHTMLs `stripBody` at 4 Hz (task 6),
    // so a listener bound to the `.rl-strip__more` button ITSELF would be
    // dropped on the very next rebuild and the first click would land only if
    // it beat that rebuild. Bound on `this.strip`, which is never replaced,
    // the listener outlives every rebuild the button underneath it goes
    // through.
    this.strip.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-open-objectives]');
      if (!btn) return;
      // A MOUSE click lets go of the button (`detail` counts clicks; Enter or
      // Space on a focused button arrives as a click with `detail` 0). Left
      // focused, it takes Space -- `jumpToAlert` yields to a focused button
      // (`shouldYieldSpace`) -- and the next Space toggles the tracker
      // instead of jumping. The same "keep the keyboard on the battlefield"
      // rule the dock's tiles and the speed chips follow (Task 10, fix round 1).
      if (ev.detail > 0) btn.blur();
      this.deps.openObjectives?.();
    });

    // Same delegation, same reason, for the strip's five field tooltips
    // (Conduct, Logistics, Intel, Pinned, Broken) -- `stripBody`/`stripInfo`
    // are innerHTML'd at 4 Hz, so a `bindTip` on one of their spans would be
    // dropped on the very next rebuild. `this.strip` also hosts the tip
    // element itself (`host` below): it is a node this HUD owns and removes
    // in `destroy()`, not `document.body`, which is what `host` (the
    // constructor parameter) actually is in the real app.
    const stripTip = bindDelegatedTip(
      this.strip,
      (target) => (this.stripTipQuiet ? null : this.stripTipHtml(target.dataset.tip)),
      { host: this.strip }
    );
    this.tipDisposers.push(stripTip.dispose);
    this.refreshStripTip = stripTip.refresh;

    // S-F F2 C3: the logistics figure HELD -- hovered or keyboard-focused,
    // the two alike (Review Focus 4) -- is what shows the world supply route
    // (`main.ts` reads `logisticsHeld` every frame). Delegated on the strip
    // for the tip's reason: the figure is rewritten at 4 Hz. Hover and focus
    // are tracked apart, so the pointer leaving a focused figure does not
    // drop it; each is the answer to "is the event's node inside the figure",
    // on enter from its target and on leave from where it went.
    const inLogistics = (n: EventTarget | null): boolean =>
      n instanceof Element && this.strip.contains(n) && n.closest('[data-tip="logistics"]') !== null;
    const onOver = (ev: Event): void => {
      this.logisticsHover = inLogistics(ev.target);
    };
    const onOut = (ev: Event): void => {
      this.logisticsHover = inLogistics((ev as MouseEvent).relatedTarget);
    };
    const onFocusIn = (ev: Event): void => {
      this.logisticsFocus = inLogistics(ev.target);
    };
    const onFocusOut = (ev: Event): void => {
      this.logisticsFocus = inLogistics((ev as FocusEvent).relatedTarget);
    };
    this.strip.addEventListener('mouseover', onOver);
    this.strip.addEventListener('mouseout', onOut);
    this.strip.addEventListener('focusin', onFocusIn);
    this.strip.addEventListener('focusout', onFocusOut);
    this.tipDisposers.push(() => {
      this.strip.removeEventListener('mouseover', onOver);
      this.strip.removeEventListener('mouseout', onOut);
      this.strip.removeEventListener('focusin', onFocusIn);
      this.strip.removeEventListener('focusout', onFocusOut);
      this.logisticsHover = false;
      this.logisticsFocus = false;
    });

    // Speed. Rendered even where the frame loop has not wired it, because a
    // strip that grows a control the moment a dependency appears is a strip
    // whose layout nobody has actually looked at.
    const chips = document.createElement('div');
    chips.className = 'rl-strip__chips';
    this.speedCluster = chips;
    for (const spec of [
      // Pause is a drawn mark (GH-261: bars in the unit frame); 1x/2x stay
      // type -- a figure, not a dingbat.
      { speed: 0, label: null, title: 'hud.speed.pause' },
      { speed: 1, label: '1×', title: 'hud.speed.normal' },
      { speed: 2, label: '2×', title: 'hud.speed.double' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-strip__chip';
      if (spec.label === null) {
        b.innerHTML = symbolSvg('pause', STRIP_GLYPH_PX);
        b.setAttribute('aria-label', t(spec.title)); // the mark is aria-hidden
      } else b.textContent = spec.label;
      b.title = t(spec.title);
      b.addEventListener('click', () => {
        deps.setSpeed?.(spec.speed);
        // Repainted here and not on the next tick, deliberately: at speed 0 no
        // tick ever comes, so a pause button that waits for one never lights.
        this.paintSpeed();
        b.blur(); // keep the keyboard on the battlefield, not the button
      });
      this.speedChips.push({ el: b, speed: spec.speed });
      chips.appendChild(b);
    }

    // The map page is always one click away, mid-mission included -- but
    // leaving a fight costs the attempt, so it is confirmed first rather than
    // a plain navigation (task 6: this used to be a bare `<a href="?campaign">`,
    // and there was no way to change your mind once the click landed). Moved
    // to the strip's far left, ahead of the mission's own fields, and out of
    // this right-hand instrument cluster -- it is not a speed or mute toggle,
    // it is the one control here that ends the attempt.
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    // `rl-strip__link` styles it; `rl-hud__leave` names it. The second class
    // carries no CSS at all and exists so an instrument can find the one
    // control that ends the attempt -- `tools/src/ui-review/routes-check.ts`
    // clicks it to walk a mission's exit. Styling it by the same hook the
    // walk selects on would make a restyle silently break the walk.
    leaveBtn.className = 'rl-strip__link rl-hud__leave';
    leaveBtn.innerHTML = symbolLabel('leave', t('hud.leave.link')); // GH-261: line of departure
    const leaveText = leaveCopy(deps.freePlay === true, deps.resumed === true);
    const exit = deps.exit;
    leaveBtn.title = exit ? exit.tip() : leaveText.tip;
    if (exit) {
      const retitle = (): void => {
        leaveBtn.title = exit.tip();
      };
      leaveBtn.addEventListener('pointerenter', retitle);
      leaveBtn.addEventListener('focus', retitle);
    }
    leaveBtn.addEventListener('click', () => {
      if (exit) {
        exit.run();
        return;
      }
      void confirmDialog(document.body, {
        title: leaveText.title,
        body: leaveText.body,
        confirm: leaveText.confirm,
        danger: true,
      }).answer.then((ok) => {
        if (ok) deps.leave?.();
      });
    });
    this.strip.prepend(leaveBtn);

    this.muteChip = document.createElement('button');
    this.muteChip.type = 'button';
    this.muteChip.className = 'rl-strip__chip';
    this.muteChip.addEventListener('click', () => {
      deps.toggleMute?.();
      this.paintMute();
      this.muteChip.blur();
    });

    right.append(chips, this.muteChip);
    this.paintSpeed();
    this.paintMute();

    // --- the selection cluster --------------------------------------------
    //
    // Bottom centre: one column (`.rl-sel`) holding, in order, the feed, the
    // order row, the card/chips, and the controls hint -- the bottom-centre
    // STACK, never hidden as a whole. `renderCard` shows or hides only the
    // order row and the card/chips body; `renderHint` (Task 9) no longer
    // hides the hint at all -- it is on screen with a selection exactly as
    // it is with none, and what it says is `hintFor`'s call
    // (`hint-model.ts`), not a visibility toggle. Splitting the stack this
    // way (fix round 1) is what keeps a live notice on screen with nothing
    // selected -- the default state, and true for most of a mission -- where
    // hiding the whole column used to take the feed down with it. Before
    // that it was three separate absolutely-positioned blocks at fixed
    // `bottom` offsets, which drew over each other the moment more than one
    // was on screen at once.
    //
    // The order buttons are built ONCE and only repainted, while the chips and
    // the card are innerHTML'd wholesale four times a second. That split is not
    // tidiness — it is the same lesson the top strip's three runs record. A
    // single innerHTML over both would drop every button's listener 4 Hz, and
    // the symptom is an order button that fires only if you click it fast
    // enough.
    // .rl-sel is never hidden as a whole -- it is the bottom-centre STACK
    // (feed, order row, card/chips, hint), and hiding the whole thing
    // whenever nothing was selected took the feed and the hint down with it
    // (task-5 review, fix round 1: the feed is invisible in the default
    // no-selection state, true for most of a mission). `renderCard` hides
    // only `orderBar` and `cluster`; `renderHint` hides only `hint`.
    this.sel = document.createElement('div');
    this.sel.className = 'rl-sel';

    this.orderBar = document.createElement('div');
    this.orderBar.className = 'rl-orders';
    // Nothing is selected at construction, same as the order row and card
    // used to start hidden via the parent's own display:none.
    this.orderBar.style.display = 'none';
    for (const spec of ORDERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-btn rl-order';
      b.dataset.order = spec.id;
      b.addEventListener('click', () => {
        // Straight through to whatever main.ts bound the key to. No local
        // eligibility check: an inert order still calls its handler, and the
        // handler's own resolver is what explains the refusal in the feed
        // ("select a transport and the infantry to load"). Second-guessing it
        // here would mean two answers to one question.
        this.deps.orders?.[spec.id]();
        b.blur(); // keep the keyboard on the battlefield
      });
      this.orderBtns.set(spec.id, b);
      this.orderBar.appendChild(b);
      // Bound once, directly on the button -- unlike the chips and the strip
      // fields, the order row is built ONCE and only repainted (the comment
      // below explains why), so there is no rebuild to lose this listener to.
      this.tipDisposers.push(bindTip(b, () => this.orderTipHtml(spec), { host: this.strip }));
    }

    // GH-3031 slice 4: the Breach button, last in the row. Hidden until `renderOrders` shows it (a boot that offers the
    // breach, a selection that can). Its word alone: the breach has no approved mark yet.
    this.breachBtn = document.createElement('button');
    this.breachBtn.type = 'button';
    this.breachBtn.className = 'rl-btn rl-order';
    this.breachBtn.dataset.order = 'breach';
    this.breachBtn.style.display = 'none';
    this.breachBtn.addEventListener('click', () => {
      // As the order row's: an inert button still calls its handler, which says why in the feed.
      this.deps.breach?.press();
      this.breachBtn.blur(); // keep the keyboard on the battlefield
    });
    this.orderBar.appendChild(this.breachBtn);
    this.tipDisposers.push(bindTip(this.breachBtn, () => this.breachTipHtml(), { host: this.strip }));

    // GH-859 P1a: the formation row, led by its tag, above the order row. Built once, repainted only.
    this.formationBar = document.createElement('div');
    this.formationBar.className = 'rl-orders rl-orders--formation';
    this.formationBar.style.display = 'none';
    this.formationTagEl = document.createElement('span');
    this.formationTagEl.className = 'rl-plate rl-label rl-orders__tag';
    this.formationBar.appendChild(this.formationTagEl);
    for (const id of FORMATION_IDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-btn rl-order rl-order--formation';
      b.dataset.formation = id;
      b.addEventListener('click', () => {
        // The handler explains an inert button's refusal in the feed, as the order row's do.
        this.deps.formations?.[id]();
        b.blur(); // keep the keyboard on the battlefield
      });
      this.formationBtns.set(id, b);
      this.formationBar.appendChild(b);
      this.tipDisposers.push(bindTip(b, () => this.formationTipFor(id), { host: this.strip, modifier: 'rl-tip--formation' }));
    }

    this.cluster = document.createElement('div');
    this.cluster.className = 'rl-cluster';
    this.cluster.style.display = 'none';
    // Delegated, because the chips themselves are replaced 4 Hz. Clicking a
    // chip narrows the selection to that sub-group, which is what makes the
    // focus frame worth having: Tab picks, the click commits.
    this.cluster.addEventListener('click', (ev) => {
      const cancel = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-works-cancel]');
      if (cancel) {
        this.deps.onCancelWorks?.(Number(cancel.dataset.worksCancel));
        return;
      }
      const chip = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.rl-chip');
      const typeId = chip?.dataset.type;
      if (typeId === undefined) return;
      const sim = this.deps.sim;
      const ids = this.deps
        .getSelection()
        .filter((i) => sim.state.alive[i] === 1 && sim.unitTypes[sim.state.typeIdx[i]].id === typeId);
      if (ids.length > 0) this.deps.setSelection?.(ids);
    });
    // Same delegation, for the same reason, as the tooltip: a chip's own
    // `data-tip` names the type id, and `chipTipHtml` looks its name and
    // count up in `this.chipViews` from the last `renderChips` rather than
    // needing the html baked into markup that is rebuilt out from under it.
    const chipTip = bindDelegatedTip(this.cluster, (target) => this.chipTipHtml(target.dataset.tip), {
      host: this.strip,
    });
    this.tipDisposers.push(chipTip.dispose);
    this.refreshChipTip = chipTip.refresh;
    this.tipDisposers.push(sidewaysWheel(this.cluster));
    this.orderRows = document.createElement('div');
    this.orderRows.className = 'rl-sel__orders';
    this.orderRows.append(this.formationBar, this.orderBar);
    this.cardRow = document.createElement('div');
    this.cardRow.className = 'rl-sel__cards';
    this.cardRow.append(this.cluster);
    this.sel.append(this.orderRows, this.cardRow);

    this.clock = document.createElement('div');
    // A number over the world too -- the plate through the same class rather
    // than a second copy of the background rule (task-4 brief resolution).
    this.clock.className = 'rl-clock rl-plate';
    this.clock.style.display = 'none';

    this.feed = document.createElement('div');
    this.feed.className = 'rl-feed';
    // GH-3347: the messages stand at the top right, off the units and the
    // order row, so the feed is a pane of its own on the host (`roots`).
    // WP-AU1 D8: the caption is not a notice and stays with the bottom stack,
    // above the order row.
    this.sel.prepend(this.captionBox.el);

    this.hint = document.createElement('div');
    // A plate, not the shadow halo -- .rl-onmap alone measured ~1.3:1 over
    // sand for this line. The halo stays available through .rl-onmap for
    // glyph-only marks; the hint no longer uses it.
    this.hint.className = 'rl-hint rl-plate';
    // Beside the card or chips, in the last row of the stack (GH-3347): it
    // takes a row of its own only when there is no room beside them.
    this.cardRow.append(this.hint);

    this.fire = document.createElement('div');
    this.fire.className = 'rl-fire';
    this.fire.style.display = 'none';

    this.held = document.createElement('div');
    this.held.className = 'rl-held';
    this.held.style.display = 'none';

    this.worksTip = document.createElement('div');
    this.worksTip.className = 'rl-works-tip';
    this.worksTip.style.display = 'none';

    // --- commander ---------------------------------------------------------
    this.cmd = document.createElement('div');
    this.cmd.className = 'rl-cmd';
    this.cmd.dataset.open = '0';
    this.cmd.style.display = 'none';

    this.cmdFace = document.createElement('div');
    this.cmdFace.className = 'rl-cmd__face';
    this.cmdFace.title = this.commanderLine;
    // The collapsed frame is the way back in. A briefing the player dismissed
    // by looking away is otherwise unreadable for the rest of the mission.
    this.cmdFace.addEventListener('click', () => this.openCommander());
    // The photo of whoever is currently speaking. Hidden by default, so the
    // frame's own hatch (theme.css: "reads as reserved") shows through until
    // `renderCommander` has a speaker to paint -- and again whenever that
    // speaker has no portrait, since a hidden `<img>` with no `src` cannot
    // show a broken-image glyph. The `error` handler is the one case the
    // build-time glob in `portrait-catalogue.ts` cannot see: a URL it
    // resolved that still fails to load at runtime.
    this.cmdFaceImg = document.createElement('img');
    this.cmdFaceImg.className = 'rl-cmd__face-img';
    this.cmdFaceImg.alt = '';
    this.cmdFaceImg.hidden = true;
    this.cmdFaceImg.addEventListener('error', () => {
      this.cmdFaceImg.hidden = true;
      this.cmdFaceImg.removeAttribute('src');
    });
    const plate = document.createElement('span');
    plate.className = 'rl-cmd__plate';
    plate.textContent = deps.commander.shai.plate;
    // The brigade net (`net`, GDD §11) is a system voice, not a person on the
    // roster -- `speakerPortrait` already returns `undefined` for it exactly
    // as it does for an unauthored portrait, and the hatch that answer used
    // to paint reads as "reserved for art nobody drew yet". That is the wrong
    // message for a speaker with no face to draw at all, so `paintFace`
    // recognises `net` by name and swaps in this mark instead -- always in
    // the DOM like `cmdFaceImg`, shown or hidden purely by the
    // `rl-cmd__face--net` modifier class (theme.css) so CSS owns the look.
    const faceMark = document.createElement('div');
    faceMark.className = 'rl-cmd__face-mark';
    faceMark.innerHTML = markSvg(86, 52);
    this.cmdFace.append(this.cmdFaceImg, plate, faceMark);

    const bar = document.createElement('div');
    bar.className = 'rl-cmd__bar';
    const head = document.createElement('div');
    head.className = 'rl-cmd__head';
    this.cmdWho = document.createElement('span');
    this.cmdWho.className = 'rl-cmd__who';
    const paging = document.createElement('div');
    paging.className = 'rl-cmd__page';
    this.cmdPrev = document.createElement('button');
    this.cmdPrev.type = 'button';
    // GH-261: phase-line arrows, the step and the line it lands on.
    this.cmdPrev.innerHTML = symbolSvg('pagePrev', STRIP_GLYPH_PX);
    this.cmdPrev.title = t('hud.commander.previous');
    this.cmdPrev.setAttribute('aria-label', t('hud.commander.previous'));
    this.cmdNext = document.createElement('button');
    this.cmdNext.type = 'button';
    this.cmdNext.innerHTML = symbolSvg('pageNext', STRIP_GLYPH_PX);
    this.cmdNext.title = t('hud.commander.next');
    this.cmdNext.setAttribute('aria-label', t('hud.commander.next'));
    this.cmdPrev.addEventListener('click', () => this.pageCommander(-1));
    this.cmdNext.addEventListener('click', () => this.pageCommander(1));
    paging.append(this.cmdPrev, this.cmdNext);
    head.append(this.cmdWho, paging);

    this.cmdQuote = document.createElement('div');
    this.cmdQuote.className = 'rl-cmd__quote';
    const track = document.createElement('div');
    track.className = 'rl-cmd__track';
    this.cmdFill = document.createElement('i');
    track.appendChild(this.cmdFill);
    bar.append(head, this.cmdQuote, track);
    this.cmd.append(this.cmdFace, bar);

    this.banner = document.createElement('div');
    this.banner.className = 'rl-bigbanner';
    this.banner.style.display = 'none';

    this.invoice = document.createElement('div');
    this.invoice.className = 'rl-invoice rl-plate';
    this.invoice.style.display = 'none';
    // Click the Conduct field to pin the invoice open; click again to close.
    // Delegated on the strip for the same reason as the objectives button:
    // the field is rebuilt at 4 Hz.
    this.strip.addEventListener('click', (ev) => {
      const field = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-tip="conduct"]');
      if (!field || !this.deps.conductInvoice) return;
      this.setInvoiceOpen(!this.invoiceOpen);
    });

    // The panes this HUD owns on the host. Recorded as they are appended
    // -- `destroy()` walks `roots`, so a pane added here is torn down
    // by construction rather than by remembering to name it twice.
    this.roots.push(this.strip, this.cmd, this.clock, this.feed, this.sel, this.fire, this.held, this.worksTip, this.banner, this.invoice);
    host.append(...this.roots);
    // GH-3347: theme.css reads this to step the automatic UI scale by the screen's
    // height as well as its width while a battle is up.
    document.documentElement.dataset.battle = this.battleMark;
  }

  /**
   * S-F F2 C3: the strip's logistics figure is hovered or keyboard-focused
   * (the two alike), and is on the strip at all. What shows side 0's supply
   * routes in the world; `main.ts` reads it every frame.
   */
  get logisticsHeld(): boolean {
    if (!this.logisticsHover && !this.logisticsFocus) return false;
    return this.strip.querySelector('[data-tip="logistics"]') !== null;
  }

  /**
   * Take the HUD off the host.
   *
   * The HUD mounts on `document.body` in `main.ts`, not on the stage the
   * router clears between screens, so leaving a mission softly strands all six
   * panes unless the battlefield's own disposer says otherwise -- which is
   * exactly what was measured before this: the strip and the minimap survived
   * a Back out of a battlefield and sat over the screen underneath.
   *
   * Idempotent. `Element.remove()` on an already-detached node is a no-op, and
   * a stale battlefield mount resolving onto an aborted route runs its
   * disposer after the teardown that aborted it.
   *
   * The button listeners go with their buttons -- `Element.remove()` on
   * `roots` takes every hover/focus/click listener a descendant carries with
   * it. Two things here are registered on `window` rather than on anything
   * `roots` reaches: `titleCard`'s own pair, dismissed explicitly below, and
   * the shared tooltip's single Escape listener (`tooltip.ts`), which is why
   * `tipDisposers` runs first rather than being left to the DOM removal that
   * follows it.
   */
  destroy(): void {
    // WP-AU1 D8: the caption's own pending `setTimeout` first -- R-18, a DOM
    // builder whose timer dies with it. `roots.remove()` below takes the
    // element off the host either way, but only `dispose()` clears the timer
    // that would otherwise fire against a node nobody holds any more.
    this.captionBox.dispose();
    // GH-469: the feed rows' dwell timers (7-12 s) and the commander bar's
    // beat-fold timer. Each closes over `this`, `this` holds `deps`, and
    // `deps` holds the sim, the renderer and the runtime -- so a timer left
    // pending kept the WHOLE battlefield reachable until it fired, measured
    // by `pnpm perf:memory` as the left mission's heap (+18-25 MiB) and its
    // lost WebGL context still reachable after a forced GC, released only
    // when the last feed line's dwell ran out.
    for (const row of this.feedRows.values()) window.clearTimeout(row.timer);
    this.feedRows.clear();
    window.clearTimeout(this.beatTimer);
    window.clearTimeout(this.landTimer);
    this.sayQueue.clear();
    // `dismiss()` releases the card's two window listeners and its timer, then
    // fades it over 250 ms before removing the node -- so the element is still
    // on the host when this returns. Teardown has to be synchronous (the
    // router mounts the next screen immediately), so THIS card is taken off by
    // the reference `announce` kept, not by a selector sweep of a body other
    // screens also mount on.
    this.title?.dismiss();
    this.title?.el.remove();
    this.title = null;
    for (const off of this.tipDisposers) off();
    for (const root of this.roots) root.remove();
    // Identity-scoped: a late `destroy()` of an older HUD leaves a newer one's mark.
    if (document.documentElement.dataset.battle === this.battleMark) delete document.documentElement.dataset.battle;
  }

  /**
   * Move the lime frame to the next sub-group. Returns false when there is
   * nothing to cycle, which is what lets main.ts leave Tab alone — swallowing
   * the browser's own focus traversal on a screen with no chips on it would be
   * taking a key for nothing.
   */
  cycleChipFocus(): boolean {
    if (this.chipTypes.length < 2) return false;
    this.chipFocus = stepFocus(this.chipFocus, this.chipTypes.length);
    this.paintChipFocus();
    return true;
  }

  /** Repaint the frame without rebuilding the row — Tab has to answer on the
   *  keystroke, not on the next 4 Hz rebuild 250 ms later. */
  private paintChipFocus(): void {
    const chips = this.cluster.querySelectorAll<HTMLElement>('.rl-chip');
    chips.forEach((el, i) => {
      el.dataset.focus = i === this.chipFocus ? '1' : '0';
    });
    const picked = chips[this.chipFocus];
    if (picked !== undefined) showCard(this.cluster, picked);
  }

  /** Mission start punctuation. `dispatch` is the story voice (GDD §11):
   *  present, it holds the card for a full read (`titleCard`'s own
   *  default); absent, the card behaves exactly as it always has. */
  announce(name: string, subtitle: string, dispatch?: string): void {
    // Any previous card goes first, so its window listeners and timer are
    // released rather than left running against a node about to be covered.
    this.title?.dismiss();
    this.title = titleCard(this.host, name, subtitle, dispatch);
  }

  /**
   * H3: take the title card down now, the way a click on it would (its own
   * 250 ms fade). The intro's skip input is consumed before the card's own
   * window listeners can see it, so the skip dismisses the card through
   * here. A no-op with no card up.
   */
  dismissTitle(): void {
    this.title?.dismiss();
  }

  /** H3: where the briefing card folds to -- the commander bar's viewport
   *  rect, or null when the bar is not drawn (no orders, or disclosure has
   *  it hidden), where the card only fades. */
  commanderRect(): DOMRect | null {
    if (this.cmd.style.display === 'none' || this.cmd.hasAttribute('data-hud-hidden')) return null;
    const r = this.cmd.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }

  /** H3: the card has landed -- one `--band-mission` outline pulse on the
   *  bar, so the eye follows the orders to where they now live. */
  landCommander(ms: number): void {
    window.clearTimeout(this.landTimer);
    this.landTimer = flash(this.cmd, 'rl-cmd--landed', ms);
  }

  /**
   * Hand the commander his orders.
   *
   * Beats come from `briefingBeats()` in loading.ts, which is the same split
   * the deployment screen reads the briefing out in — so the bar continues a
   * conversation the player has already started rather than opening a second,
   * differently-punctuated one.
   */
  brief(beats: string[]): void {
    this.beats = beats;
    this.beatIdx = 0;
    if (beats.length === 0 && !this.activeSay) {
      this.cmd.style.display = 'none';
      return;
    }
    this.cmd.style.display = '';
    this.openCommander();
  }

  /**
   * The story voice (GDD §11): a `say` line takes over the commander bar,
   * showing the speaker's own plate in place of the rank/beat line, until
   * the next line replaces it or the player pages a beat (`pageCommander`
   * clears it -- see that method's own comment). A line that arrives while
   * another is still being read waits its turn (GH-3061, `say-queue.ts`); a
   * briefing beat is not waited for. Independent of `brief()`:
   * a mission can carry `say` events on its triggers with no authored
   * `briefing` prose at all, so this forces the bar visible and cancels any
   * pending beat-fold timer rather than assuming `brief()` already ran.
   */
  say(speaker: string, text: string): void {
    if (this.sayQueue.offer({ speaker, text })) this.showSay({ speaker, text });
  }

  private showSay(line: SayLine): void {
    this.activeSay = line;
    window.clearTimeout(this.beatTimer);
    this.cmd.style.display = '';
    this.cmd.dataset.open = '1';
    this.renderCommander();
  }

  /** GH-345: is this surface on screen right now? */
  private shown(el: HudElement): boolean {
    return this.deps.isShown?.(el) ?? true;
  }

  /**
   * Hide or show the persistent panes by the disclosure set. An attribute,
   * never `style.display`: every one of these already drives its own
   * `display` for its own reasons (a clock with no timer, a card with no
   * selection), and the two must compose rather than fight -- theme.css's
   * `[data-hud-hidden]` wins over whatever the pane says about itself. Every
   * tick, not 4 Hz, so a beat's reveal lands on the frame it opens.
   */
  private applyVisibility(): void {
    const set = (el: HTMLElement, on: boolean): void => {
      el.toggleAttribute('data-hud-hidden', !on);
    };
    set(this.speedCluster, this.shown('speed'));
    set(this.muteChip, this.shown('mute'));
    set(this.cmd, this.shown('radio'));
    set(this.feed, this.shown('feed'));
    set(this.captionBox.el, this.shown('feed'));
    set(this.hint, this.shown('hint'));
    set(this.orderBar, this.shown('orders'));
    set(this.formationBar, this.shown('orders'));
    set(this.cluster, this.shown('card'));
    set(this.clock, this.shown('clock'));
    set(this.fire, this.shown('fire'));
    // Building information, revealed with the card it complements.
    set(this.held, this.shown('card'));
  }

  /**
   * GH-345: pin the Conduct invoice open under the strip, or close it. Public
   * for tutorial beat 9, which opens it for the beat ("watch the invoice").
   * A hidden Conduct field cannot be opened: the invoice belongs to it.
   */
  setInvoiceOpen(open: boolean): void {
    this.invoiceOpen = open;
    this.renderInvoice();
  }

  /** The running ledger: cause, first time, total. Null with nothing to show
   *  (no invoice wired, or a clean fight), and the definition stands in. */
  private invoiceHtml(): string | null {
    const inv = this.deps.conductInvoice?.();
    if (!inv || inv.lines.length === 0) return null;
    const roe = this.deps.getMission()?.roe;
    const head =
      roe !== undefined
        ? `<div class="rl-label">${
            inv.floor !== undefined
              ? t('conduct.invoice.head', { roe, floor: inv.floor })
              : t('conduct.invoice.headNoFloor', { roe })
          }</div>`
        : '';
    const rows = inv.lines
      .map(
        (l) =>
          `<div class="rl-invoice__line"><span>${escapeHtml(l.count > 1 ? `${l.label} ×${l.count}` : l.label)}</span>` +
          `<span class="rl-dim">${l.ticks.length > 0 ? invoiceClock(l.ticks[0]) : ''}</span>` +
          `<b class="rl-bad-text">−${l.total}</b></div>`
      )
      .join('');
    return head + rows;
  }

  private renderInvoice(): void {
    // PA-11: the invoice is a battle instrument. Tutorial beat 9 leaves it
    // open past the last beat, and an open invoice hung over the end panel
    // and the debrief header; once the result is in, it is closed for good.
    const result = this.deps.getMission()?.result;
    if (result !== undefined && result !== 'ongoing') this.invoiceOpen = false;
    const on = this.invoiceOpen && this.shown('conduct');
    if (!on) {
      this.invoice.style.display = 'none';
      return;
    }
    this.invoice.innerHTML = this.invoiceHtml() ?? `<div class="rl-dim">${conductDefinition()}</div>`;
    this.invoice.style.display = '';
  }

  onTick(): void {
    this.applyVisibility();
    this.updateBanner();
    // Before the 4 Hz gate: the queue's clock is the gap between two of these calls.
    const m = this.deps.getMission();
    const line = m && m.result !== 'ongoing' ? this.sayQueue.finish() : this.sayQueue.tick(performance.now());
    if (line !== null) this.showSay(line);
    // A full innerHTML rebuild at 20 Hz stalls the page exactly when combat
    // floods events. 4 Hz reads identically.
    if (this.tickN++ % 5 !== 0) {
      // PA-19: a named target that died since the last content tick goes
      // now. Only on a death, so a living target costs no extra rebuild.
      const alive = this.deps.sim.state.alive;
      if (this.engagingShownFor >= 0 && alive[this.engagingShownFor] === 0) this.renderCard();
      if (this.fireShownFor >= 0 && alive[this.fireShownFor] === 0) this.renderFire();
      return;
    }
    this.renderStrip();
    this.renderInvoice();
    // `renderStrip` innerHTML's `stripBody`/`stripInfo` wholesale; a strip
    // tip shown for the pre-rebuild node would otherwise freeze on stale
    // content (fix round 1, I1) with no event of its own to notice by.
    this.refreshStripTip();
    this.renderCard();
    this.renderClock();
    this.renderHint();
    this.renderFire();
    this.renderHeld();
    this.placeFeed();
  }

  /** GH-3347: the messages stand at the top right. A versus room's score table stands there too
   *  (`ui/net-score.ts`), so while it is up they start below it. */
  private placeFeed(): void {
    const box = document.querySelector<HTMLElement>('.rl-net-score:not([hidden])');
    this.feed.style.top = box ? `calc(${Math.ceil(box.getBoundingClientRect().bottom)}px + var(--s2))` : '';
  }

  /**
   * Put the projected-fire panel beside the thing it describes.
   *
   * Called from the frame loop rather than from `onTick`, because at 4 Hz a
   * panel anchored to a moving target visibly steps along behind it. Only the
   * position moves here; the rows are rebuilt on the tick with everything
   * else, which is the cadence the content actually changes at.
   */
  placeFire(x: number, y: number): void {
    this.fire.style.left = `${Math.round(x + FIRE_OFFSET.x)}px`;
    this.fire.style.top = `${Math.round(y + FIRE_OFFSET.y)}px`;
  }

  /** The structure the held tag describes, -1 when it is hidden: `main.ts`
   *  places the tag beside it every frame (`placeHeld`). */
  get heldTarget(): number {
    return this.heldShownFor;
  }

  /** Put the held tag beside the building it describes -- left of the
   *  anchor, so it never lands under the fire panel, which sits right of a
   *  hovered unit. Per frame, for `placeFire`'s reason. */
  placeHeld(x: number, y: number): void {
    this.held.style.left = `${Math.round(x - HELD_OFFSET.x)}px`;
    this.held.style.top = `${Math.round(y + HELD_OFFSET.y)}px`;
  }

  /** Field works placement tooltip (GH-277): `lines` are plain text, `bad` marks a refusal;
   *  null hides it. Placed beside the cursor, per frame, like `placeFire`. */
  showWorksTip(lines: readonly { text: string; bad: boolean }[] | null, x: number, y: number): void {
    if (lines === null || lines.length === 0) {
      this.worksTip.style.display = 'none';
      return;
    }
    if (this.worksTip.childElementCount !== lines.length || [...this.worksTip.children].some((c, i) => c.textContent !== lines[i].text)) {
      this.worksTip.replaceChildren(
        ...lines.map((l) => {
          const d = document.createElement('div');
          d.textContent = l.text;
          if (l.bad) d.className = 'rl-bad-text';
          return d;
        })
      );
    }
    this.worksTip.style.display = '';
    // Beside the cursor, flipped to its left near the right edge so the line is never cut off.
    const w = this.worksTip.offsetWidth;
    const left = x + 16 + w > window.innerWidth ? x - 16 - w : x + 16;
    this.worksTip.style.left = `${Math.max(0, Math.round(left))}px`;
    this.worksTip.style.top = `${Math.round(y + 18)}px`;
  }

  /** What the viewer may know about structure `s` (`held-readout.ts`). */
  private heldOf(s: number): HeldReadout | null {
    const sim = this.deps.sim;
    return heldReadout(sim, s, sim.entityCount, this.viewer, this.deps.isVisible ?? (() => false));
  }

  /** The held tag: the building under the pointer, or the one a hovered unit
   *  is inside, when the viewer may know it is held (lead ruling 2026-10-14:
   *  the count left the world with the badge). */
  private renderHeld(): void {
    const target = heldHoverTarget(this.deps.sim.state.garrisonedIn, this.deps.hoverStructure(), [
      this.deps.hoverEntity(),
      this.deps.hoverFriendly?.() ?? -1,
    ]);
    const r = target >= 0 ? this.heldOf(target) : null;
    this.heldShownFor = r ? r.s : -1;
    if (!r) {
      this.held.style.display = 'none';
      return;
    }
    this.held.dataset.side = r.own ? 'own' : 'hostile';
    this.held.innerHTML = `<b>${escapeHtml(r.name)}</b> · ${t('hud.held.inside', { n: r.n, cap: r.cap })}`;
    this.held.style.display = '';
  }

  /** Mirror the audio state the `m` key just changed. */
  paintMute(): void {
    const muted = this.deps.isMuted?.() ?? false;
    // VR-15: a speaker, struck through when muted (the GH-261 bolt read as power).
    this.muteChip.innerHTML = symbolSvg(muted ? 'audioOff' : 'audioOn', STRIP_GLYPH_PX);
    this.muteChip.title = muted ? t('hud.mute.muted') : t('hud.mute.unmuted');
    this.muteChip.setAttribute('aria-label', this.muteChip.title);
    this.muteChip.dataset.on = muted ? '0' : '1';
  }

  /** Public since Task 6: `main.ts`'s `pause`/`resume` call this directly so
   *  the strip repaints the moment either one runs, rather than waiting for a
   *  tick that a pause guarantees never comes. */
  paintSpeed(): void {
    const now = this.deps.getSpeed?.() ?? 1;
    for (const { el, speed } of this.speedChips) el.dataset.on = speed === now ? '1' : '0';
    this.speedCluster.dataset.paused = this.deps.isPaused?.() ? '1' : '0';
  }

  /** Task 6: paints the strip's own knowledge of the in-mission tracker's
   *  open/closed state via `data-open` on `this.strip` -- `main.ts` calls this
   *  from `openObjectives`'s own toggle, since the control's element is
   *  rebuilt at 4 Hz (`renderStrip`) and cannot hold that state itself the
   *  way a persistent button's own `dataset` would. CSS reads it to mark the
   *  control while the panel is up, the same pattern `paintSpeed` already
   *  uses for the speed chips. Fix round 1: also stores the flag for
   *  `renderStrip` to read back onto the button's own `aria-expanded` on the
   *  very next rebuild, so a screen-reader user is told the tracker's state
   *  without depending on `data-open` alone. */
  setObjectivesOpen(open: boolean): void {
    this.objectivesOpen = open;
    this.strip.dataset.open = open ? '1' : '0';
  }

  /** The feed's lines as the player sees them, newest first -- a feedback
   *  note's `feed` (GH-464). A read of the DOM this class already owns, never
   *  a second record of the lines. */
  feedLines(): string[] {
    return [...this.feed.children].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()).filter((l) => l !== '');
  }

  /** Mission-level narration — objectives, triggers, waves, refusals.
   *
   *  `html` is set as `innerHTML`, and it is HTML on purpose: callers pass a
   *  `t()` result whose catalogue markup (`<b>…</b>`) is meant to render. So
   *  every value a caller interpolates that the catalogue did not write -- an
   *  objective's `text`, a trigger's `label`, a unit's or a mission's `name`,
   *  a zone's name inside an ROE reason -- goes through `escapeHtml`
   *  (`escape-html.ts`) before it reaches `t()`, never after:
   *  `describeMissionEvent` in `main.ts`, `alertNotice` (`mission-notice.ts`),
   *  `roeNotice` (`roe-notice.ts`) and the dock's notes (`production.ts`) all
   *  do. What is interpolated unescaped is only a unit-type or structure id
   *  (`e.unit`, the art- and mesh-failed ids), which `unit.schema.json` and
   *  `structure.schema.json` pin to `^[a-z0-9_]+$` -- not every id is so
   *  constrained (a map zone's name is not), so this is a list, not a rule. */
  note(html: string, tone: Tone = 'live', opts: { tier?: AlertTier } = {}): void {
    // GH-345: a hidden feed is inert. A line written while it is hidden would
    // otherwise surface, stale, the moment a beat reveals it.
    if (!this.shown('feed')) return;
    const tier = opts.tier;
    // WP-P5 (PA-06): an identical line merges into the one already saying it
    // (`feed-model.ts`) -- same words, same tone, same tier -- and the merged
    // line carries the count, goes back to the top, and starts its dwell
    // again. Four "under fire" lines for one fact were four of the feed's
    // four slots.
    const pushed = this.feedModel.push(`${tone}|${tier ?? ''}|${html}`, performance.now());
    let row = this.feedRows.get(pushed.line.id);
    if (pushed.kind === 'merged' && row) {
      window.clearTimeout(row.timer);
      let count = row.el.querySelector<HTMLElement>('.rl-notice__count');
      if (!count) {
        count = document.createElement('span');
        count.className = 'rl-notice__count';
        row.el.append(count);
      }
      count.textContent = t('hud.feed.repeat', { n: pushed.line.count });
      // Back to the top, re-entering, so a repeat is SEEN to repeat.
      row.el.classList.remove('rl-enter');
      void row.el.offsetWidth;
      row.el.classList.add('rl-enter');
      this.feed.prepend(row.el);
    } else {
      const el = document.createElement('div');
      // textToneClass, not `rl-${tone}` by hand: a 'bad'-tone notice sits on
      // this same rl-plate, and `rl-bad`'s fill red reads 4.01:1 there.
      el.className = `rl-notice rl-enter rl-plate ${textToneClass(tone)}`;
      // The tier is a data attribute the theme styles (WP-P5, C3): minor
      // smaller and quieter, major heavier and marked. An untiered line --
      // a dock note, a refusal -- keeps the plain style.
      if (tier) el.dataset.tier = tier;
      el.innerHTML = html;
      this.feed.prepend(el);
      row = { el, timer: 0 };
      this.feedRows.set(pushed.line.id, row);
    }
    const id = pushed.line.id;
    const live = row;
    // Notices are punctuation, not a log — the roll feed in the debug overlay
    // is where history lives. These clear themselves so the map stays
    // visible, and a heavier line stays up longer (`FEED_DWELL_MS`).
    live.timer = window.setTimeout(() => this.dropFeedRow(id), FEED_DWELL_MS[tier ?? 'none']);
    while (this.feed.childElementCount > FEED_LINES) {
      const last = this.feed.lastElementChild;
      const lastId = [...this.feedRows].find(([, r]) => r.el === last)?.[0];
      if (lastId !== undefined) this.dropFeedRow(lastId, false);
      else last?.remove();
    }
  }

  /** Take back a line this caller posted (`note`, same text, tone and tier): the promise it made is over (an armed
   *  formation spent or put down), or a newer line says it better (civilian drama E4: "clear (17)" supersedes
   *  "clear (12)", `CivilianFeed`). A no-op when it has already left the feed or never reached it. `fade: false`
   *  removes the row at once, for a caller about to post its successor: a fading row still holds one of the
   *  `FEED_LINES` slots for its 120 ms, so the successor's `note` would push the oldest live line off the end. */
  retireNote(html: string, tone: Tone = 'live', opts: { tier?: AlertTier; fade?: boolean } = {}): void {
    const id = this.feedModel.idOf(`${tone}|${opts.tier ?? ''}|${html}`);
    if (id >= 0) this.dropFeedRow(id, opts.fade ?? true);
  }

  /** A feed line leaves: off the model (nothing merges into it any more), off
   *  the map of rows, and out of the DOM -- faded when its dwell ran out,
   *  removed at once when a newer line pushed it off the end. */
  private dropFeedRow(id: number, fade = true): void {
    const row = this.feedRows.get(id);
    if (!row) return;
    window.clearTimeout(row.timer);
    this.feedRows.delete(id);
    this.feedModel.drop(id);
    if (fade) leave(row.el);
    else row.el.remove();
  }

  /** WP-AU1 D8: show a unit's spoken line as text, in the caption slot under
   *  the feed. The voice runtime (T9) calls this with the manifest line's
   *  own `en` text and its length in seconds, and only once a line actually
   *  played -- gated upstream by `accessibility.captions` (T6), ON by
   *  default since PA-23 (lead, 2026-10-09; D8 had it off), so a HUD built
   *  with the setting switched off never calls this. */
  caption(text: string, seconds: number): void {
    this.captionBox.show(text, seconds);
  }

  /** AU-5: take the caption down now -- the line it belonged to was cut
   *  short, or the mission's verdict landed. Idempotent. */
  clearCaption(): void {
    this.captionBox.clear();
  }

  /**
   * Stand the big end-of-mission banner down for good (final review of
   * shell-upgrade Phase 3, ruling 9). `main.ts` calls this when it mounts the
   * held victory/defeat moment (`ui/outcome-moment.ts`): the moment is the
   * verdict, and with this banner still up behind it and the end screen
   * under both, one outcome was told three times in three wordings. Hides a
   * banner a tick already put up, and keeps `updateBanner` from putting one
   * up later. Idempotent. A mission end that shows no moment never calls
   * this and keeps the banner.
   */
  suppressEndBanner(): void {
    this.bannerShown = true;
    this.banner.style.display = 'none';
  }

  private updateBanner(): void {
    const m = this.deps.getMission();
    if (!m || m.result === 'ongoing' || this.bannerShown) return;
    this.bannerShown = true;
    this.banner.innerHTML = '<div class="rl-bigbanner__head"></div>';
    (this.banner.firstChild as HTMLElement).textContent =
      m.result === 'victory' ? t('hud.banner.victory') : t('hud.banner.defeat');
    // The story voice's closing line (GDD §11) -- victory only, matching
    // `mission.ts`'s own doc comment on `aftermath`: "Shown on the victory
    // banner." A defeat gets no second line; the retry prompt speaks for
    // itself.
    if (m.result === 'victory' && m.aftermath) {
      const line = document.createElement('div');
      line.className = 'rl-bigbanner__aftermath';
      line.textContent = m.aftermath;
      this.banner.appendChild(line);
    }
    this.banner.dataset.result = m.result;
    this.banner.style.display = 'block';
    this.banner.classList.add('rl-banner-in');
  }

  // ------------------------------------------------------------------
  // Commander: the briefing, delivered a beat at a time.
  // ------------------------------------------------------------------

  private openCommander(): void {
    if (this.beats.length === 0 && !this.activeSay) return;
    this.cmd.dataset.open = '1';
    this.renderCommander();
  }

  /** The pager (prev/next): always steps the underlying BEAT position, whether or not a `say`
   *  line is currently showing over it -- "keep the beat paging working"
   *  means the buttons' enabled state and what they step are unaffected by
   *  the overlay. A manual page is also how a `say` line is dismissed by
   *  hand, short of waiting for the next one: it clears `activeSay` before
   *  stepping, so the very next render shows the beat paging landed on --
   *  or the next line, when one was waiting for this one to be read. */
  private pageCommander(dir: number): void {
    this.activeSay = this.sayQueue.dismiss();
    this.beatIdx = stepBeat(this.beatIdx, this.beats.length, dir);
    this.renderCommander();
  }

  private renderCommander(): void {
    const total = this.beats.length;
    this.cmdPrev.disabled = this.beatIdx === 0;
    this.cmdNext.disabled = total === 0 || this.beatIdx === total - 1;
    // Beats are always delivered by Shai, so the default speaker (no active
    // `say` line) is his -- the same default `commanderLine` above already
    // assumes.
    this.paintFace(this.activeSay?.speaker ?? 'shai');
    if (this.activeSay) {
      const { speaker, text } = this.activeSay;
      this.cmdWho.textContent = speakerPlate(this.deps.commander, speaker);
      this.cmdQuote.textContent = `“${text}”`;
      this.cmdFill.style.width = '100%';
      return;
    }
    const text = this.beats[this.beatIdx] ?? '';
    this.cmdWho.textContent = `${this.commanderLine} · ${this.beatIdx + 1} / ${total}`;
    this.cmdQuote.textContent = `“${text}”`;
    this.cmdFill.style.width = `${(((this.beatIdx + 1) / total) * 100).toFixed(0)}%`;
    // Each beat gets its own dwell, restarted by paging. The bar folds back to
    // the portrait rather than vanishing: the orders stay one click away.
    window.clearTimeout(this.beatTimer);
    this.beatTimer = window.setTimeout(() => {
      this.cmd.dataset.open = '0';
    }, beatDwellMs(text));
  }

  /**
   * `.rl-cmd__face` tracks whoever is currently speaking -- Shai while the
   * bar shows his own beats, whoever a `say` line names otherwise
   * (`speakerPortrait`, `hud-model.ts`). `net` is carved out FIRST and
   * always paints the brigade mark (`rl-cmd__face--net`, theme.css) rather
   * than looking up a portrait at all -- it is the brigade radio net, never
   * a person, so there is no face to reserve a hatch for. `undefined` from
   * `speakerPortrait` still covers the remaining cases the caller does not
   * need to tell apart: the person has no portrait authored, `commander.json`
   * names a file this build never found on disk, or the speaker is `enemy`
   * and this mission's front has no villain portrait resolved
   * (`deps.commander.enemy`, absent on a sandbox or a front not yet
   * reached) -- every one of THOSE means "show the hatch", because each is
   * art not yet produced rather than art that will never exist. When it IS
   * resolved, `enemy` paints the villain's face while `speakerPlate` still
   * answers the literal word `ENEMY` on the line beside it (storyline.md
   * G18: a face, never a name).
   */
  private paintFace(speaker: string): void {
    this.cmdFace.classList.toggle('rl-cmd__face--net', speaker === 'net');
    if (speaker === 'net') {
      this.cmdFaceImg.hidden = true;
      this.cmdFaceImg.removeAttribute('src');
      return;
    }
    const url = speakerPortrait(this.deps.commander, speaker);
    if (url === undefined) {
      this.cmdFaceImg.hidden = true;
      this.cmdFaceImg.removeAttribute('src');
      return;
    }
    this.cmdFaceImg.hidden = false;
    if (this.cmdFaceImg.getAttribute('src') !== url) this.cmdFaceImg.src = url;
  }

  // ------------------------------------------------------------------
  // Top strip: the mission, in one line, always.
  // ------------------------------------------------------------------

  private renderStrip(): void {
    const m = this.deps.getMission();
    const rows: string[] = [];
    if (m) {
      // The campaign summary has no field of its own in a 30px strip. It rides
      // the mission name's tooltip rather than being dropped: it is a
      // between-missions fact, not something read mid-fight.
      rows.push(
        `<span class="rl-strip__name"${m.campaign ? ` title="${escapeHtml(m.campaign)}"` : ''}>${escapeHtml(m.name)}</span>`
      );
      if (m.roe !== undefined && this.shown('conduct')) {
        rows.push(
          `<span data-tip="conduct" tabindex="0"><b class="rl-${roeTone(m.roe)}" data-roe>${m.roe}</b> <span class="rl-dim">${t('hud.strip.conduct')}</span></span>`
        );
      }
      const { primary, clock, deadline, primaryOpen, secondaryOpen } = stripObjectives(m);
      const hold = this.shown('clock') ? clock : null;
      if (primary && this.shown('objective')) {
        // The count stamped inline is this objective's OWN (GH-3258), never
        // another row's: a hold running on a secondary while the strip shows
        // a primary would otherwise read as the primary's own timer, and a
        // timed secondary listed first must not take the primary's count away.
        const tone =
          primary.status === 'complete' ? 'rl-good' : primary.status === 'failed' ? 'rl-bad-text' : '';
        const words = `${objectiveGlyph(primary.status)} ${escapeHtml(primary.text)}`;
        // `tabindex="0"`: the row is reachable by Tab, so a keyboard or
        // screen-reader player can land on the objective and have it read --
        // and so the focus `renderStrip` restores below has somewhere to go.
        // With a count, the words get a span of their own: this row is the one
        // field that shrinks, and the count riding at the end of the same text
        // was what the ellipsis cut first (Tel Marum I's evacuation at 1440 px,
        // seen in the browser: the strip read exactly as it had before
        // GH-3258). theme.css shrinks the words and never the count. The space
        // between the two draws nothing in a flex row and is there for what
        // READS the row as text (a screen reader, a copy). A row with no count
        // is written as it always was.
        rows.push(
          hold
            ? `<span class="rl-strip__obj rl-strip__obj--counted ${tone}" data-obj="${escapeHtml(primary.id)}" tabindex="0">` +
                `<span class="rl-strip__obj-text">${words}</span> <b class="${textToneClass(hold.tone)}">${hold.text}</b></span>`
            : `<span class="rl-strip__obj ${tone}" data-obj="${escapeHtml(primary.id)}" tabindex="0">${words}</span>`
        );
        rows.push(...tallySegment(primary));
      }
      if (deadline && this.shown('objective') && this.shown('clock')) {
        // A failable primary's clock, running out while the strip shows a
        // different primary. Tel Marum II was lost on exactly this clock with
        // the hold ticked complete beside it (2026-09-06).
        rows.push(
          // Clock FIRST: this span shrinks with an ellipsis at the end, and
          // the clock is the part that must survive the cut -- at 1440 px with
          // two long objectives it was the clock that vanished.
          `<span class="rl-strip__obj rl-strip__deadline" data-obj="${escapeHtml(deadline.objective.id)}" tabindex="0">` +
            `${objectiveGlyph(deadline.objective.status)} ` +
            `<b class="${textToneClass(deadline.tone)}">${escapeHtml(deadline.text)}</b> ` +
            `${escapeHtml(deadline.objective.text)}</span>`
        );
        rows.push(...tallySegment(deadline.objective));
      }
      // GH-540: the time limit's last minute (Ruling (lead, 2026-10-13), D2). Its own segment, after
      // the deadline line, so it never displaces an objective's clock.
      const limit = this.shown('clock') ? limitClock(m) : null;
      if (limit) {
        rows.push(
          `<span class="rl-strip__obj rl-strip__limit">` +
            `<b class="${textToneClass(limit.tone)}">${escapeHtml(limit.text)}</b></span>`
        );
      }
      // Task 6: the two `+N` counts above (primaries/secondaries the inline
      // fields do not already name) collapse into ONE control -- two buttons
      // that open the same tracker would be two answers to one question. It
      // is a control to open the FULL list, not merely a display of the extra
      // counts, so it shows whenever the mission has anything open at all
      // (including the one primary already stamped inline above): "nothing
      // left open" -- every objective complete or failed -- is the one case
      // with no control at all, never a disabled one.
      if (m.objectives.some((o) => o.status === 'active') && this.shown('objectives')) {
        // Fix round 1 (I3): `aria-expanded` mirrors `this.objectivesOpen`,
        // which `setObjectivesOpen` writes -- read back here on every 4 Hz
        // rebuild so the attribute tracks the tracker even though the button
        // element itself is torn down and recreated each time.
        rows.push(
          `<button type="button" class="rl-strip__more" data-open-objectives ` +
            `aria-expanded="${this.objectivesOpen ? 'true' : 'false'}">` +
            `${t('hud.strip.open', { primary: primaryOpen, secondary: secondaryOpen })}</button>`
        );
      }
    } else {
      const place = this.deps.placeName;
      rows.push(
        place
          ? `<span class="rl-strip__name">${escapeHtml(place)}</span>`
          : /* i18n-ok: proper noun */ '<span class="rl-strip__name">Roaring Lions</span>'
      );
      // N3 Task 6, LD7: an economy room's Conduct is the KDF seat's; the Sarim seat's view
      // carries none, so it draws no field (and so no invoice to open).
      const roomConduct = this.deps.roomEconomy?.()?.conduct;
      if (roomConduct !== undefined && this.shown('conduct')) {
        rows.push(
          `<span data-tip="conduct" tabindex="0"><b class="rl-${roeTone(roomConduct)}" data-roe>${roomConduct}</b> <span class="rl-dim">${t('hud.strip.conduct')}</span></span>`
        );
      }
      // PA-25: a place with no mission is a Free Play sandbox (`placeName`
      // is set only then). Its objective slot says so, and how to leave,
      // rather than standing empty -- an empty slot read as a mission that
      // had failed to load. Dim, and no glyph: it is not an objective.
      const versus = this.deps.versusFaction;
      if (place && this.shown('objective')) {
        rows.push(
          versus !== undefined
            ? `<span class="rl-strip__obj rl-dim" data-versus="${versus}">${escapeHtml(t('hud.strip.versus', { f: versus, mode: this.deps.versusMode ?? 'annihilation' }))}</span>`
            : `<span class="rl-strip__obj rl-dim" data-free-play>${escapeHtml(t('hud.strip.freePlay'))}</span>`
        );
      }
    }

    const info: string[] = [];
    // N3 Task 6: an economy room's purse, the viewer's side's, where a mission's would be.
    const purse = m ? null : (this.deps.roomEconomy?.() ?? null);
    if (purse !== null && this.shown('logistics')) {
      const rate = purse.ratePerMin > 0 ? ` <span class="rl-dim">${t('hud.strip.rate', { n: purse.ratePerMin })}</span>` : '';
      info.push(
        `<span class="rl-info" data-tip="logistics" tabindex="0">${symbolSvg('logistics', STRIP_GLYPH_PX)} <b>${purse.logistics}</b> ` +
          `<span class="rl-dim">${t('hud.strip.logistics.word')}</span>${rate}</span>`
      );
    }
    if (m?.logistics !== undefined && this.shown('logistics')) {
      // S-F F2: with held-ground income the figure is base + zones, and a `½`
      // in --warn follows while anything is halved (the cause lives in the tip).
      const inc = m.income ?? null;
      const rateN = inc !== null ? inc.total : m.logisticsRate;
      const rate =
        rateN !== undefined && rateN > 0
          ? ` <span class="rl-dim">${t('hud.strip.rate', { n: rateN })}</span>` +
            (inc !== null && inc.halved ? `<span class="rl-warn">${t('hud.strip.rate.halved')}</span>` : '')
          : '';
      // GH-229 fix round 2, the minimal slice of GH-77: the icon alone named
      // nothing to a player who had not memorised it, and the dock's own
      // credit balance beside a bare number on its tiles made that worse --
      // "520" with no word reads as the credits sitting right next to it. The
      // word is its own dim span rather than folded into `hud.strip.rate`,
      // so a mission with no rate (`+N/min`) still names the figure. S3e: the
      // mark is the G1 sheet's `logistics`, the same one `production.ts`'s
      // tile cost draws -- one id, so the two cannot drift.
      info.push(
        `<span class="rl-info" data-tip="logistics" tabindex="0">${symbolSvg('logistics', STRIP_GLYPH_PX)} <b>${m.logistics}</b> ` +
          `<span class="rl-dim">${t('hud.strip.logistics.word')}</span>${rate}</span>`
      );
    }
    if (m?.intel !== undefined && this.shown('intel')) {
      // F-Q11: the last earn, not a rate -- intel comes in lumps now.
      const lastEarn =
        m.intelLastEarn !== undefined
          ? ` <span class="rl-dim">${
              m.intelLastEarn.cause === 'mixed'
                ? t('hud.strip.intel.lastEarnMixed', { n: m.intelLastEarn.amount })
                : t('hud.strip.intel.lastEarn', { n: m.intelLastEarn.amount, cause: m.intelLastEarn.cause })
            }</span>`
          : '';
      // GH-77 / F-Q7: an objective's earn writes no feed line, so the figure
      // itself registers it, once. The strip is rebuilt as markup at 4 Hz,
      // which would restart a CSS animation every time; the negative delay
      // resumes it from how long ago the earn was first seen.
      const nowMs = performance.now();
      if (m.intelLastEarn !== undefined && m.intelLastEarn.tick !== this.earnSeen?.tick) {
        this.earnSeen = { tick: m.intelLastEarn.tick, atMs: nowMs };
      }
      const sinceEarn = this.earnSeen !== null ? nowMs - this.earnSeen.atMs : Infinity;
      const figure =
        sinceEarn < EARN_PULSE_MS
          ? `<b class="rl-earn-pulse" style="animation-delay:-${Math.round(sinceEarn)}ms">${m.intel}</b>`
          : `<b>${m.intel}</b>`;
      info.push(
        `<span class="rl-info" data-tip="intel" tabindex="0">${symbolSvg('intel', STRIP_GLYPH_PX)} ${figure} ` +
          `<span class="rl-dim">${t('hud.strip.intel.word')}</span>${lastEarn}</span>`
      );
    }
    // Suppression: shown only when there is some. A permanent "0 pinned" is
    // the kind of field a player learns to stop reading.
    const { pinned, broken } = this.shown('status')
      ? countSuppressed(this.deps.sim.state, this.deps.sim.entityCount, this.viewer)
      : { pinned: 0, broken: 0 };
    if (pinned > 0)
      info.push(
        // GH-262: the drawn mark where the retired dingbat stood, 1em of the
        // strip's type like the logistics and intel marks beside it.
        `<span class="rl-hot" data-tip="pinned" tabindex="0">${symbolSvg('pinned', STRIP_GLYPH_PX)} ` +
          `<b>${t('hud.strip.pinned', { n: pinned })}</b></span>`
      );
    if (broken > 0)
      info.push(
        `<span class="rl-bad-text" data-tip="broken" tabindex="0">${symbolSvg('broken', STRIP_GLYPH_PX)} <b>${t('hud.strip.broken', { n: broken })}</b></span>`
      );

    // Keyboard focus survives the swap (shell upgrade Phase 3, Task 10; the
    // Phase 2 deferral). The innerHTML below destroys whichever strip node
    // holds focus, four times a second, and focus falls to <body> -- so a
    // keyboard player's place in the strip lasted 250 ms. What is carried
    // across is the node's KEY (`stripFocusSelector`), read before the swap
    // and looked up after it: never the node, which is about to be destroyed,
    // and never its position, which moves when an objective completes and
    // the deadline row is promoted to the primary one. Two refusals matter as
    // much as the restore. Focus that is not in these two runs is left
    // exactly where it is -- `activeElement` is read afresh every rebuild and
    // nothing is remembered between them, so a player who has tabbed back to
    // the battlefield is never pulled out of it 4 Hz. And a key that no
    // longer exists (its objective completed and left the strip) restores
    // nothing: focus falls to <body>, the same place the keyboard goes when
    // any control it was on is removed, rather than onto a neighbour the
    // player never chose.
    //
    // Fix round 1 (review). Two more rules, both because the restore's
    // `focus()` fires `focusin` and the strip's delegated tip OPENS on
    // `focusin`. First, a run whose markup has not changed is not rewritten
    // at all: the common rebuild keeps the very node, so there is no focus
    // move, no tip, and nothing for a screen reader to announce again four
    // times a second. Second, when a run is rewritten, the successor is
    // focused QUIETLY unless the old node had its tip open (it carried
    // `aria-describedby`) -- a field the mouse clicked has focus but no tip
    // once the pointer has gone, and a restore must not open one. The check
    // is read BEFORE the swap on purpose: an engine that fires `focusout` as
    // the node is removed closes the tip mid-swap, so afterwards neither the
    // tip nor `refreshStripTip` would still know it had been open.
    const bodyHtml = rows.join('');
    const infoHtml = info.join('');
    const bodyStale = bodyHtml !== this.paintedStripBody;
    const infoStale = infoHtml !== this.paintedStripInfo;
    const active = document.activeElement;
    const holding = active !== null && (this.stripBody.contains(active) || this.stripInfo.contains(active));
    const refocus = holding ? stripFocusSelector(active) : null;
    const tipWasOpen = holding && active.hasAttribute('aria-describedby');
    if (bodyStale) {
      this.stripBody.innerHTML = bodyHtml;
      this.paintedStripBody = bodyHtml;
    }
    if (infoStale) {
      this.stripInfo.innerHTML = infoHtml;
      this.paintedStripInfo = infoHtml;
    }
    // When the focused node's own run was NOT rewritten, the lookup finds
    // that same node, and focusing the node that already has focus is a no-op
    // (the HTML focusing steps return early: no event, no tip), so there is no
    // separate "was it replaced" test to get wrong.
    if (refocus !== null) {
      const successor =
        this.stripBody.querySelector<HTMLElement>(refocus) ?? this.stripInfo.querySelector<HTMLElement>(refocus);
      this.stripTipQuiet = !tipWasOpen;
      try {
        successor?.focus({ preventScroll: true });
      } finally {
        this.stripTipQuiet = false;
      }
    }
    this.punctuate(m);
    // The strip now shows every earn it was handed: the next one starts a
    // new batch. Only here -- a tooltip's re-read of `getMission` must not seal.
    this.deps.onStripRendered?.();
  }

  /** Flash what just changed. Runs after the rebuild, on the fresh nodes. */
  private punctuate(m: MissionView | null): void {
    if (!m) return;
    for (const o of m.objectives) {
      const prev = this.lastStatus.get(o.id);
      this.lastStatus.set(o.id, o.status);
      if (prev === undefined || prev === o.status) continue;
      const row = this.stripBody.querySelector<HTMLElement>(`[data-obj="${CSS.escape(o.id)}"]`);
      if (row) flash(row, o.status === 'complete' ? 'rl-flash-good' : 'rl-flash-bad', 400);
    }
    if (m.roe !== undefined) {
      const dropped = this.lastRoe !== null && m.roe < this.lastRoe;
      this.lastRoe = m.roe;
      const el = this.stripBody.querySelector<HTMLElement>('[data-roe]');
      if (dropped && el) flash(el, 'rl-flash-bad', 300);
    }
  }

  /** The logistics tip. With no income view it is today's sentence, unchanged;
   *  with one, the sentence (minus the mission-adds clause the breakdown now
   *  says) is followed by the convoy line, then one line per zone side 0 holds
   *  or is contesting, each cut's cause in --warn. Empty and enemy-held zones
   *  say nothing. */
  private logisticsTipHtml(): string {
    const m = this.deps.getMission();
    const inc = m?.income ?? null;
    // N3 Task 6: an economy room's rate is its held zones' (`roomEconomy`).
    const roomRate = m ? undefined : this.deps.roomEconomy?.()?.ratePerMin;
    if (inc === null) return t('hud.strip.logistics.tip', { rate: m?.logisticsRate ?? roomRate ?? 0 });
    const rows: string[] = [t('hud.strip.logistics.tip', { rate: 0 })];
    const line = (cls: string, text: string): void => {
      rows.push(`<div class="rl-tip__blurb ${cls}">${escapeHtml(text)}</div>`);
    };
    if (inc.base > 0 || inc.halvedBy !== null) {
      line('rl-info', t('hud.strip.logistics.convoy', { n: inc.base }));
      if (inc.halvedBy !== null) line('rl-warn', t(`hud.strip.logistics.cut.${inc.halvedBy}`));
    }
    // A zone is named by where it LIES ON THE MAP, never by its authoring id
    // (no player language) and never relative to the camera (two zones in
    // view would both read "in view"): its screen-frame bearing from the
    // map's centre, from two projected points. No `project` dep leaves the
    // line unplaced.
    const project = this.deps.project;
    const cx = this.deps.sim.width / 2;
    const cy = this.deps.sim.height / 2;
    const phrases = inc.zoneViews.map((z): string => {
      if (!project || (z.state !== 'held' && z.state !== 'contested')) return '';
      const zx = z.rect[0] + z.rect[2] / 2;
      const zy = z.rect[1] + z.rect[3] / 2;
      if (Math.hypot(zx - cx, zy - cy) <= ZONE_CENTRE_TILES) return t('hud.strip.logistics.centre');
      const from = project(cx, cy);
      const to = project(zx, zy);
      if (![from.x, from.y, to.x, to.y].every(Number.isFinite)) return '';
      return placePhrase([bearingBetween(to, from)]);
    });
    const shown = inc.zoneViews.map((z, i) => (z.state === 'held' || z.state === 'contested' ? phrases[i] : ''));
    const where = (i: number): { where: string; place: string } => {
      const ph = shown[i];
      if (ph === '') return { where: 'no', place: '' };
      const sharing = shown.reduce((n, x) => (x === ph ? n + 1 : n), 0);
      const nth = shown.slice(0, i + 1).reduce((n, x) => (x === ph ? n + 1 : n), 0);
      return { where: 'yes', place: sharing > 1 ? `${ph} ${nth}` : ph };
    };
    inc.zoneViews.forEach((z, i) => {
      if (z.state === 'held') {
        line('rl-info', t('hud.strip.logistics.held', { n: z.paysPerMin, ...where(i) }));
        if (z.cut !== null) line('rl-warn', t(`hud.strip.logistics.cut.${z.cut}`));
      } else if (z.state === 'contested') {
        line('rl-warn', t('hud.strip.logistics.contested', where(i)));
      }
    });
    return rows.join('');
  }

  /**
   * The strip's five field tooltips, keyed by the `data-tip` the hovered
   * span carries -- Conduct first, the one §6 names, since the ROE numeral
   * is the least self-explanatory thing on screen. `null` for anything else
   * `bindDelegatedTip`'s `[data-tip]` selector could in principle match,
   * which there is currently nothing of, but a resolver that cannot say "no
   * tip here" is a resolver that will show stale content the day something
   * else in the strip picks up the same attribute by accident.
   */
  private stripTipHtml(key: string | undefined): string | null {
    switch (key) {
      case 'conduct':
        return this.invoiceHtml() ?? conductDefinition();
      case 'logistics':
        return this.logisticsTipHtml();
      case 'intel':
        return t('hud.strip.intel.tip');
      case 'pinned':
        // Final fix wave (GH-262): reads the same key as the card and chip
        // (`hud.pinned.explain`) rather than its own now-deleted
        // `hud.strip.pinned.tip`, so the three surfaces cannot drift again.
        return t('hud.pinned.explain');
      case 'broken':
        return t('hud.strip.broken.tip');
      default:
        return null;
    }
  }

  // ------------------------------------------------------------------
  // Bottom centre: the hint line -- always on, one line, never hidden.
  // ------------------------------------------------------------------

  /**
   * Task 9: the line used to hide the moment anything was selected, which is
   * exactly when a new player most needs it -- so it no longer hides for
   * that reason at all. What it SAYS is `this.deps.hint`'s call: a thunk
   * `main.ts` builds from `hint-model.ts`'s `hintFor` and the facts only the
   * shell has (the selection, the hover, the two `lions.seen` first-use
   * flags, and whether this mission fields a dock). Absent in tests that do
   * not exercise it -- the same as every other optional dep here -- which
   * falls back to today's plain controls line, so a HUD built without the
   * dep behaves exactly as it did before this task.
   *
   * One line, not the three-line block this replaces. That block was a panel
   * section with room to spare; on bare map it is a wall, and measured at
   * 1440 the full key list wrapped to two lines and read as a paragraph
   * sitting on the battlefield. The verb keys (h/f/g/u) are deliberately not
   * here: the order row a later slice puts in this same place names them as
   * buttons, and the unit card's Capabilities section already does.
   */
  private renderHint(): void {
    this.hint.style.display = '';
    // No `hint` dep at all is a HUD built without the shell (tests): today's
    // plain controls line. A dep that answers NULL is `hintFor` saying there
    // is nothing worth a line (WP-P5: the retired order-row line), and then
    // the line is not drawn at all -- an empty plate is still a plate.
    if (!this.deps.hint) {
      this.hint.textContent = t('hud.controlHint');
      // The hint is ellipsised at narrow widths (GH-920); the title keeps the whole line.
      this.hint.title = this.hint.textContent;
      return;
    }
    const hint = this.deps.hint();
    if (!hint) {
      this.hint.textContent = '';
      this.hint.title = '';
      this.hint.style.display = 'none';
      return;
    }
    // `hintFor` answers from facts alone and never sees a binding -- the key
    // name inside the dock hint's copy comes from HERE, the same way the
    // order row's own key caps do (`this.deps.keyFor`, above), so a rebind
    // keeps the hint true instead of quietly starting to lie.
    const keyCaps: Record<string, string> = {};
    for (const [param, action] of Object.entries(hint.keys ?? {})) {
      keyCaps[param] = this.deps.keyFor?.(action) ?? action;
    }
    const params: Readonly<Record<string, string | number>> | undefined =
      hint.key === 'hud.hint.dock'
        ? { ...hint.params, key: this.deps.keyFor?.('production') ?? 'production' }
        : hint.keys
          ? { ...hint.params, ...keyCaps }
          : hint.params;
    this.hint.textContent = t(hint.key, params);
    this.hint.title = this.hint.textContent;
  }

  // ------------------------------------------------------------------
  // Projected fire: what a shot costs, before it is taken.
  // ------------------------------------------------------------------

  /**
   * Projected P(hit) for each selected unit against the hovered enemy.
   *
   * GDD 5.8: the player should know what a shot costs before taking it. Rows
   * are capped because selecting the whole force must not bury the map, and
   * units that cannot engage are counted rather than listed — "3 cannot reach"
   * is information, three empty rows are not.
   *
   * Task 9: also the panel's own first-use instrument. Counted HERE, where
   * visibility is actually decided, rather than in `main.ts` re-deriving the
   * same condition a second time -- `fireVisibleStreak` resets to 0 the
   * instant the panel hides, so a player who sweeps past a hostile without
   * pausing never trips `onProjectedFireShown`, and `=== FIRE_TAUGHT_STREAK`
   * (not `>=`) is what makes the call fire exactly once per streak rather
   * than once more on every tick the panel stays up after that.
   */
  private renderFire(): void {
    const html = this.projectedFireHtml();
    const visible = html !== '';
    this.fireShownFor = visible ? this.deps.hoverEntity() : -1;
    this.fire.style.display = visible ? '' : 'none';
    if (visible) this.fire.innerHTML = html + this.fireClickLine();
    if (!visible) {
      this.fireVisibleStreak = 0;
      return;
    }
    this.fireVisibleStreak++;
    if (this.fireVisibleStreak === FIRE_TAUGHT_STREAK) this.deps.onProjectedFireShown?.();
  }

  /**
   * What a right-click on this panel's target does, when the cursor says it
   * is an attack-move (`advance`) -- every plain order over a suspected or
   * unreachable enemy (PA-08) -- or a targeted order (`attack`, GH-420). The panel's heading names ONE
   * target and gives odds against it, and until this line nothing said the
   * click does not aim at it: the order goes to the tile and the sim chooses what each unit
   * shoots, so a clicked AA truck read "Engaging: Militia Cell". Read off
   * the cursor rather than recomputed, so a refused click (`protected` for a
   * protected site, `blocked` for an armour nothing selected can penetrate),
   * a pinned order (`pinned`) or a building verb never gets this line.
   */
  private fireClickLine(): string {
    // The armed Move (L1 reopened) hovers `moveOnly` over an enemy: the click
    // goes to the ground and nobody stops to fight, and the panel says so.
    if (this.deps.hoverCursor?.() === 'moveOnly') {
      return `<div class="rl-fire__click">${t('hud.fire.clickMoves')}</div>`;
    }
    // GH-420: over an identified enemy someone selected can hurt, the click is
    // a targeted order. Over a suspected one it is still the attack-move.
    const cursor = this.deps.hoverCursor?.();
    if (cursor === 'attack') return `<div class="rl-fire__click">${t('hud.fire.clickTargets')}</div>`;
    if (cursor !== 'advance') return '';
    return `<div class="rl-fire__click">${t('hud.fire.clickAdvances')}</div>`;
  }

  /** GH-1946: is this man lying wounded (down, or stabilised and waiting)? */
  private isDown(id: number): boolean {
    const w = this.deps.sim.state.woundState[id];
    return w === WOUND_DOWN || w === WOUND_STABILISED;
  }

  private projectedFireHtml(): string {
    const sim = this.deps.sim;
    // Not named `t`: this class is the one place in the file that would
    // shadow the catalogue's own `t()` import with a local of the same name.
    const hoverId = this.deps.hoverEntity();
    if (hoverId < 0 || sim.state.alive[hoverId] === 0) return '';
    const sel = this.deps.getSelection().filter((i) => sim.state.alive[i] === 1);
    if (sel.length === 0) return '';
    // GH-1946: over a casualty a selected medic can reach, the click is a rescue, and the panel says so in place of the odds of a shot
    // nobody is taking (the cursor is the one word for "this click rescues", `resolvePointer`'s rescue rung).
    if (this.deps.hoverCursor?.() === 'rescue') {
      const man = sim.unitTypes[sim.state.typeIdx[hoverId]].name;
      return `<div class="rl-label">${t('hud.rescue.heading', { target: escapeHtml(man) })}</div><div class="rl-fire__click">${t('hud.rescue.click')}</div>`;
    }
    // GH-2951: over an own damaged vehicle that no selected engineer or D9 can reach with a clear line (the lead's ruling: no wall or
    // building between), the right-click does nothing, and the panel says why. The sim decides (`repairNoClearSpot`); a selection one of
    // which can repair it draws the repair cursor instead, and says nothing here.
    if (
      this.deps.hoverCursor?.() !== 'repair' &&
      isOwnSide(sim.state.side[hoverId], this.viewer) &&
      sel.some((i) => sim.repairNoClearSpot(i, hoverId))
    ) {
      const hull = sim.unitTypes[sim.state.typeIdx[hoverId]].name;
      return `<div class="rl-fire__click rl-bad">${t('hud.repair.refused', { name: escapeHtml(hull) })}</div>`;
    }

    const MAX_ROWS = 6;
    const rows: string[] = [];
    const projections: HitProjection[] = [];
    let cannot = 0;
    let unidentified = 0;
    let holdingFire = 0;
    for (const s of sel) {
      const p = sim.projectHit(s, hoverId);
      projections.push(p);
      if (p.kind === 'unidentified') {
        unidentified++;
        continue;
      }
      if (p.kind === 'noSolution') {
        cannot++;
        continue;
      }
      if (p.kind === 'holdingFire') {
        holdingFire++;
        continue;
      }
      if (rows.length >= MAX_ROWS) continue;
      const name = sim.unitTypes[sim.state.typeIdx[s]].name;
      const chance = Math.round(fx.toNumber(p.pHit) * 100);
      // Name only the factors actually degrading the shot, worst first, as
      // PENALTIES (GH-345 decision 5: "cover −86%", not the multiplier).
      // accuracy is the weapon's baseline, not a penalty the player can act on.
      // Pass C2/C4 (D4, PA-15): grouped by WHOSE -- the target's ("them")
      // and the shooter's own ("us") -- and our suppression named by its
      // band, so "suppressed −20%" can no longer read as the target's.
      const ourBand = combatBand(fx.toNumber(sim.state.suppression[s]), false, false);
      const worst = groupedPenalties(
        [
          [t('hud.fire.factor.range'), fx.toNumber(p.factors.rangeFalloff), 'them'],
          [t('hud.fire.factor.cover'), fx.toNumber(p.factors.coverMod), 'them'],
          [t('hud.fire.factor.targetMoving'), fx.toNumber(p.factors.motionMod), 'them'],
          [t('hud.fire.factor.smallTarget'), fx.toNumber(p.factors.sizeMod), 'them'],
          [t('hud.fire.factor.firingOnTheMove'), fx.toNumber(p.factors.stanceMod), 'us'],
          [ourBand === 'suppressed' ? t('hud.fire.factor.suppressed') : t('hud.fire.factor.shaken'), fx.toNumber(p.factors.suppressionMod), 'us'],
        ],
        { them: `<span class="rl-fire__grp">${t('hud.fire.them')}</span>`, us: `<span class="rl-fire__grp">${t('hud.fire.us')}</span>` }
      );
      const why = worst.length > 0 ? ` · ${worst.join(' · ')}` : '';
      const bounce = p.hurts ? '' : ` · <span class="rl-bad-text">${t('hud.fire.cannotPenetrate')}</span>`;
      rows.push(
        `<div>${escapeHtml(name)} <b>${chance}%</b> <span class="rl-dim">${escapeHtml(weaponName(p.weaponId))}${why}</span>${bounce}</div>`
      );
    }

    // GH-345: one word for what this panel is saying (`fire-state.ts`), the
    // same word the tutorial's hover lesson is gated on. It chooses the
    // remedy line under the verdict; it never changes a number.
    const state = fireState(projections);
    const remedy = (key: string): string => `<div class="rl-fire__why">${t(key)}</div>`;

    const target = sim.unitTypes[sim.state.typeIdx[hoverId]].name;
    // Pass C2/C4 (D4): a pinned target cannot shoot back -- the tutorial's
    // own lesson (`hud.hint.first.pins`), said where the shot is weighed.
    // GH-18 B3a: a prisoner is named as one instead, whatever his decaying suppression still says.
    const targetPinned = sim.state.prisoner[hoverId] === 1
      ? ` <span class="rl-info rl-fire__note">${t('unit.state.prisoner')}</span>`
      : sim.state.pinned[hoverId] === 1 && sim.state.routed[hoverId] !== 1
        ? ` <span class="rl-hot rl-fire__note">${symbolSvg('pinned', STRIP_GLYPH_PX)} ${t('hud.fire.targetPinned')}</span>`
        : '';
    const head = `<div class="rl-label">${t('hud.fire.heading', { target: escapeHtml(target) })}${targetPinned}</div>`;
    if (rows.length === 0 && unidentified > 0 && cannot === 0 && holdingFire === 0) {
      return head + `<div class="rl-dim">${t('hud.fire.unidentifiedOnly')}</div>` + remedy('hud.fire.why.unidentified');
    }
    // Pinned or lying in ambush is a different fact from "cannot reach" —
    // the shot exists, the unit is choosing (or forced) not to take it.
    if (rows.length === 0 && holdingFire > 0 && cannot === 0 && unidentified === 0) {
      return head + `<div class="rl-dim">${t('hud.fire.holdingFireOnly')}</div>`;
    }
    if (rows.length === 0) {
      // Was a bare "no unit can engage", which did not say whether the answer
      // was range or sight. The sim's `noSolution` does not either (a Stage 4
      // reason would), so this names both and gives the one number the
      // player can act on: how far the selection's longest weapon reaches,
      // read from unit data.
      const reach = this.longestReach(sel);
      if (reach === null) return head + `<div class="rl-dim">${t('hud.fire.noneCanEngage')}</div>`;
      return head + `<div class="rl-dim">${this.noShotLine(sel, hoverId, reach)}</div>`;
    }

    const extra = sel.length - rows.length - cannot - unidentified - holdingFire;
    const tail: string[] = [];
    if (extra > 0) tail.push(t('hud.fire.andMore', { n: extra }));
    if (cannot > 0) tail.push(t('hud.fire.cannotReach', { n: cannot }));
    if (holdingFire > 0) tail.push(t('hud.fire.holdingFire', { n: holdingFire }));
    if (unidentified > 0) tail.push(t('hud.fire.unidentified', { n: unidentified }));
    const foot = tail.length > 0 ? `<div class="rl-dim">${tail.join(' · ')}</div>` : '';
    // GH-560 follow-up: roughly how many penetrating hits end a hard hull, from the weapon each row
    // priced. The sim answers (`penetrationsToKill`, null for soft targets and weapons that cannot hurt
    // that face); the fewest across the selection is the line. Read-only, card/DOM only.
    let fewest = 0;
    projections.forEach((p, k) => {
      if (p.kind !== 'shot' || !p.hurts) return;
      const n = sim.penetrationsToKill(sel[k], hoverId, p.weaponId);
      if (n !== null && (fewest === 0 || n < fewest)) fewest = n;
    });
    const kill = fewest > 0 ? `<div class="rl-dim rl-fire__kill">${t('hud.fire.hitsToKill', { n: fewest })}</div>` : '';
    const advice =
      state === 'cover' ? remedy('hud.fire.why.cover') : state === 'moving' ? remedy('hud.fire.why.moving') : '';
    return head + rows.join('') + foot + kill + advice;
  }

  /**
   * Which reason the selection has no shot (pass C2/C4, D4) -- "Out of range
   * or out of sight" said neither. Derived from what `projectHit` reads, in
   * its order (`noShotReason`), and worded with the one number to act on.
   */
  private noShotLine(sel: readonly number[], target: number, reach: { weapon: string; tiles: number }): string {
    const sim = this.deps.sim;
    const st = sim.state;
    const tx = fx.toNumber(st.posX[target]);
    const ty = fx.toNumber(st.posY[target]);
    const shooters = sel.map((s) => ({
      gunOut: st.firepowerKilled[s] === 1,
      distTiles: Math.hypot(fx.toNumber(st.posX[s]) - tx, fx.toNumber(st.posY[s]) - ty),
      weapons: sim.unitTypes[st.typeIdx[s]].weapons.map((w) => ({
        range: fx.toNumber(w.range),
        minRange: Math.sqrt(Math.max(0, fx.toNumber(w.minRangeSq))),
      })),
    }));
    const contained = st.garrisonedIn[target] >= 0 || st.carriedBy[target] >= 0 || st.tunnelIn[target] >= 0;
    const weapon = escapeHtml(weaponName(reach.weapon));
    const nearest = Math.round(Math.min(...shooters.map((s) => s.distTiles)));
    const minRange = Math.round(Math.max(0, ...shooters.flatMap((s) => s.weapons.map((w) => w.minRange))));
    const head = (key: string, cls = 'rl-mute'): string => `<b class="${cls}">${t(key)}</b>`;
    switch (noShotReason(shooters, contained)) {
      case 'gunOut':
        return `<b class="rl-bad-text">${symbolSvg('gunOut', STRIP_GLYPH_PX)} ${t('hud.state.gunOut')}</b> · ${t('hud.fire.why.gunOut')}`;
      case 'contained':
        return `${head('hud.fire.contained')} · ${t('hud.fire.why.contained')}`;
      case 'outOfRange':
        return `${head('hud.fire.outOfRange')} · ${t('hud.fire.why.outOfRange', { weapon, n: reach.tiles, d: nearest })}`;
      case 'tooClose':
        return `${head('hud.fire.tooClose')} · ${t('hud.fire.why.tooClose', { n: minRange })}`;
      case 'noSight':
        return `${head('hud.fire.noSight')} · ${t('hud.fire.why.noSight')}`;
      case 'mixed':
        return t('hud.fire.outOfReach', { weapon, n: reach.tiles });
    }
  }

  /** The longest weapon any selected unit carries, by its authored range in
   *  whole tiles -- read from unit data, never from the sim's answer, which
   *  does not say why it found no solution. Null when nobody is armed. */
  private longestReach(sel: readonly number[]): { weapon: string; tiles: number } | null {
    const sim = this.deps.sim;
    let best: { weapon: string; tiles: number } | null = null;
    for (const s of sel) {
      for (const w of sim.unitTypes[sim.state.typeIdx[s]].weapons) {
        const tiles = Math.round(fx.toNumber(w.range));
        if (best === null || tiles > best.tiles) best = { weapon: w.id, tiles };
      }
    }
    return best;
  }

  // ------------------------------------------------------------------
  // The selection cluster: the order row, and either a chip per unit type or
  // one wide card.
  //
  // One entry point rather than two, because the two states share the order
  // row above them and share the decision of whether the order row and the
  // card/chips body are on screen at all. `sel.length` picks the body: one
  // unit gets the 460px card with its armament and capabilities, more than
  // one gets 150px chips grouped by type. A player is asking a different
  // question in each case — "what is this thing" versus "what have I got" —
  // and answering both with the same widget is what the old bottom-right
  // panel did.
  //
  // `.rl-sel` itself is NEVER hidden here (fix round 1) — only `orderBar` and
  // `cluster` are, the two elements this method owns. Hiding the shared
  // column used to take the feed and the hint down with the order row and
  // the card, which is the wrong scope: a live notice or the controls hint
  // must survive an empty selection exactly as well as a full one.
  // ------------------------------------------------------------------

  /** What the cluster holds, kept in the field and on the element: theme.css narrows the hint
   *  only where there is something for it to stand beside. */
  private shows(view: 'card' | 'chips' | 'works' | null): void {
    this.clusterShows = view;
    if (view === null) delete this.cluster.dataset.view;
    else this.cluster.dataset.view = view;
  }

  private renderCard(): void {
    const sim = this.deps.sim;
    // Alive only. A selection outlives its units by up to a tick, and a chip
    // reporting a corpse's health reads as a bug in the health bar.
    const sel = this.deps.getSelection().filter((i) => sim.state.alive[i] === 1);
    this.engagingShownFor = -1;
    if (sel.length === 0) {
      this.orderBar.style.display = 'none';
      this.formationBar.style.display = 'none';
      this.chipTypes = [];
      this.clusterCardUnit = -1;
      this.rowSel.clear();
      // Field works: a selected own works under construction gets its card here.
      const ws = this.deps.selectedWorks?.() ?? -1;
      const card = ws !== -1 ? (this.deps.worksCardOf?.(ws) ?? null) : null;
      if (card !== null) {
        // Built once per works+name; the 4 Hz beat patches the numbers in place so the
        // Cancel button node survives between mousedown and mouseup.
        const key = `${ws}|${card.name}`;
        if (this.clusterShows !== 'works' || key !== this.worksCardKey || this.cluster.querySelector('[data-works-cancel]') === null) {
          this.cluster.innerHTML = this.worksCardMarkup(ws, card);
          this.worksCardKey = key;
        } else {
          const pct = this.cluster.querySelector('.rl-card__hp');
          if (pct) pct.textContent = worksCardProgressText(card);
          const fill = this.cluster.querySelector<HTMLElement>('.rl-track > i');
          if (fill) fill.style.width = `${card.percent}%`;
          const btn = this.cluster.querySelector('[data-works-cancel]');
          if (btn) btn.textContent = t('hud.works.cancel', { n: card.refund });
        }
        this.cluster.style.display = '';
        this.shows('works');
        return;
      }
      this.cluster.style.display = 'none';
      this.shows(null);
      this.worksCardKey = '';
      return;
    }
    const wasHidden = this.cluster.style.display === 'none';
    this.orderBar.style.display = '';
    this.cluster.style.display = '';

    this.renderOrders(sel);
    this.renderFormations(sel);
    // GH-3387: a new selection starts the card row at its left end. A unit that dies leaves the row where it was.
    const picked = new Set(sel);
    const dropped = [...this.rowSel].some((i) => !picked.has(i) && sim.state.alive[i] === 1);
    if (dropped || sel.some((i) => !this.rowSel.has(i))) this.cluster.scrollLeft = 0;
    this.rowSel = picked;
    if (sel.length === 1) {
      this.chipTypes = [];
      // The card is PATCHED in place when the last render was also a card
      // (`patchChildren`): a focused flag (the PINNED state, the "On loan"
      // stamp) keeps its node, so focus never moves and nothing is
      // re-announced. Only when the patch had to REPLACE the focused node (a
      // structure change) does the older fallback run: carry the node's
      // `data-tip` KEY across the swap, never the node, and restore quietly
      // unless its tip was open (read BEFORE the swap).
      const active = document.activeElement;
      const held = active !== null && this.cluster.contains(active) ? active.getAttribute('data-tip') : null;
      const tipWasOpen = held !== null && active !== null && active.hasAttribute('aria-describedby');
      const html = this.cardHtml(sel[0]);
      if (this.clusterShows === 'card' && this.clusterCardUnit === sel[0]) patchChildren(this.cluster, html);
      else this.cluster.innerHTML = html;
      this.shows('card');
      this.clusterCardUnit = sel[0];
      // "Survived" means the focused node is still in the cluster AND still
      // the same flag. Since `patchChildren` treats `data-tip` as identity a
      // kept node cannot change key, so the key check is belt-and-braces for a
      // real browser's lazy focus fix-up (a node that lost its tabindex).
      const now = document.activeElement;
      const survived = now !== null && this.cluster.contains(now) && now.getAttribute('data-tip') === held;
      if (held !== null && !survived) {
        const successor = this.cluster.querySelector<HTMLElement>(`[data-tip="${CSS.escape(held)}"]`);
        this.clusterTipQuiet = !tipWasOpen;
        try {
          successor?.focus({ preventScroll: true });
        } finally {
          this.clusterTipQuiet = false;
        }
      }
    } else {
      this.renderChips(sel);
    }
    // The cluster's children were just rebuilt (chips, or a card that may
    // have replaced some of its nodes) -- so a chip tip shown for the
    // pre-rebuild node needs the same rescue `renderStrip` needs above (fix
    // round 1, I1). Dropping to one unit removes every `[data-tip]` from the
    // cluster entirely, which `refresh` reads as "no replacement" and hides.
    this.refreshChipTip();
    // The order row and the card/chips body arrive from below the frame edge
    // the first time they are needed, and then hold still: re-running the
    // entrance on every rebuild would make them twitch four times a second.
    // Restarted on both elements individually now, since `.rl-sel` itself no
    // longer transitions between hidden and shown.
    if (wasHidden) {
      this.orderBar.classList.remove('rl-enter');
      this.cluster.classList.remove('rl-enter');
      void this.orderBar.offsetWidth; // restart the animation rather than resume it
      void this.cluster.offsetWidth;
      this.orderBar.classList.add('rl-enter');
      this.cluster.classList.add('rl-enter');
    }
  }

  // ------------------------------------------------------------------
  // Order row.
  // ------------------------------------------------------------------

  /**
   * Show the orders this selection can give, and dim the ones that would do
   * nothing right now.
   *
   * Only own-side living units count: an enemy or a civilian can be
   * click-selected (pickUnit does not filter by side, deliberately — inspecting
   * a contact is how a player reads the battlefield) and no order in this row
   * applies to one.
   */
  private renderOrders(sel: number[]): void {
    const sim = this.deps.sim;
    const st = sim.state;
    const mine = sel.filter((i) => isOwnSide(st.side[i], this.viewer));
    const facts: SelectionFacts = {
      count: mine.length,
      underway: 0,
      smokers: 0,
      carriers: 0,
      slots: 0,
      aboard: 0,
      mountCarriers: 0,
      mountSlots: 0,
      mountAboard: 0,
      riders: 0,
    };
    let breachers = 0;
    for (const i of mine) {
      const type = sim.unitTypes[st.typeIdx[i]];
      if (type.canBreach) breachers++;
      if (st.moving[i] === 1 || sim.waypointCount(i) > 0) facts.underway++;
      if (type.canSmoke) facts.smokers++;
      if (type.canEmbark) facts.riders++;
      if (type.transportSlots > 0) {
        facts.carriers++;
        facts.slots += type.transportSlots;
        facts.aboard += sim.passengerCount(i);
        if (isMountCarrier(type)) {
          facts.mountCarriers++;
          facts.mountSlots += type.transportSlots;
          facts.mountAboard += sim.passengerCount(i);
        }
      }
    }
    const rows = orderRow(facts, this.deps.armedOrder?.() ?? null);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [id, btn] of this.orderBtns) {
      const row = byId.get(id);
      if (!row) {
        btn.style.display = 'none';
        continue;
      }
      btn.style.display = '';
      btn.dataset.armed = row.armed ? '1' : '0';
      // Not `disabled`: an inert order still runs its handler, and the
      // handler's own note is what tells the player why nothing happened.
      // A disabled button answers "why?" with silence.
      btn.dataset.inert = row.inert ? '1' : '0';
      // K-09: the reason travels with the flag, as a catalogue key, so the
      // tooltip can say WHY (read at show time, like `inert` itself).
      if (row.inertReason !== undefined) btn.dataset.inertReason = row.inertReason;
      else delete btn.dataset.inertReason;
      const cap =
        row.capacity !== undefined ? ` <b class="rl-dim">${row.capacity}</b>` : '';
      // `row.label` is a catalogue key (`selection-model.ts`'s `ORDERS[].label`
      // own doc comment), not text -- resolved here, at render time.
      const label = t(row.label);
      btn.innerHTML =
        // S3e (Q6): the G1 sheet's order surround at rest, in one ink; the
        // family colour is theme.css's, keyed on `data-family`, on this span
        // alone -- the label and key cap beside it stay in the button's ink.
        `<span class="rl-order__glyph" data-family="${ORDER_SIGHT[row.id].family}">` +
        `${symbolSvg(row.id, ORDER_GLYPH_PX)}</span>${label}` +
        `${cap} <b class="rl-dim">${escapeHtml(this.deps.keyFor?.(row.key) ?? row.key)}</b>`;
      // `btn.title` used to carry this; `orderTipHtml` (bound once, in the
      // constructor) reads `dataset.inert` back off the button at SHOW time
      // instead, so the tooltip's "why inert" clause is never one tick stale
      // behind this repaint.
    }
    // GH-3031 slice 4: the Breach button. Shown only where the boot offers the breach and somebody selected can.
    const breach = this.deps.breach;
    const view = breachButton({ offered: breach?.offered() ?? false, open: breach?.open() ?? false, breachers, armed: breach?.armed() ?? false });
    if (view === null) {
      this.breachBtn.style.display = 'none';
    } else {
      this.breachBtn.style.display = '';
      this.breachBtn.dataset.armed = view.armed ? '1' : '0';
      this.breachBtn.dataset.inert = view.inert ? '1' : '0';
      if (view.inertReason !== undefined) this.breachBtn.dataset.inertReason = view.inertReason;
      else delete this.breachBtn.dataset.inertReason;
      this.breachBtn.textContent = t('order.breach');
    }
  }

  /** The Breach button's tooltip: what a breach does and, while the room is closed to it, the line that says so
   *  (read off the button at show time, as `orderTipHtml` does). */
  private breachTipHtml(): string {
    const reasonKey = this.breachBtn.dataset.inert === '1' ? this.breachBtn.dataset.inertReason : undefined;
    const why = reasonKey !== undefined ? `<div class="rl-tip__blurb rl-dim">${t(reasonKey)}</div>` : '';
    return `<div class="rl-tip__head"><span class="rl-tip__name">${t('order.breach')}</span></div><div class="rl-tip__blurb">${t('hud.order.tip.breach')}</div>${why}`;
  }

  /**
   * What a verb DOES -- its key is already on the button's own face, so the
   * tooltip does not repeat it -- and, only while `row.inert` is true, why
   * giving it right now would do nothing. Read fresh from the button's own
   * `dataset.inert` on every show (`bindTip`'s thunk contract), rather than
   * captured at bind time, since `renderOrders` repaints that dataset
   * without rebuilding the button itself.
   */
  private orderTipHtml(spec: OrderSpec): string {
    const label = t(spec.label);
    const btn = this.orderBtns.get(spec.id);
    const inert = btn?.dataset.inert === '1';
    const reasonKey = btn?.dataset.inertReason;
    const does = `<div class="rl-tip__blurb">${t(`hud.order.tip.${spec.id}`)}</div>`;
    const why = inert
      ? `<div class="rl-tip__blurb rl-dim">${t(reasonKey ?? 'hud.order.inertTitle', { label })}</div>`
      : '';
    return `<div class="rl-tip__head"><span class="rl-tip__name">${label}</span></div>${does}${why}`;
  }

  /**
   * The formation row (GH-859 P1a): drawn when the selection holds two or more own placeable units,
   * with a button inert for want of members or ground (or, in a versus room, for every one).
   * Like the order row, an inert button is not `disabled`: its handler in `main.ts` explains why.
   */
  private renderFormations(sel: number[]): void {
    const sim = this.deps.sim;
    const st = sim.state;
    const mine = sel.filter((i) => isOwnSide(st.side[i], this.viewer));
    const units = formationUnitFacts(sim, mine);
    const rows = formationRow({ formationsOpen: this.deps.formationsOpen?.() ?? true, closedReason: this.deps.formationClosedReason?.(), units }, this.deps.armedFormation?.() ?? null);
    this.formationCounts = classCounts(units.filter((u) => u.free));
    if (rows.length === 0) {
      this.formationBar.style.display = 'none';
      return;
    }
    this.formationBar.style.display = '';
    this.formationTagEl.textContent = formationTag();
    this.formationViews = new Map(rows.map((r) => [r.id, r]));
    for (const row of rows) {
      const btn = this.formationBtns.get(row.id);
      if (!btn) continue;
      btn.dataset.armed = row.armed ? '1' : '0';
      btn.dataset.inert = row.inert ? '1' : '0';
      if (row.reasonKey !== undefined) btn.dataset.inertReason = row.reasonKey;
      else delete btn.dataset.inertReason;
      btn.innerHTML =
        `${formationGlyphHtml(row.id)}${formationLabel(row.id)} ` +
        `<b class="rl-dim">${escapeHtml(this.deps.keyFor?.(row.key) ?? row.key)}</b>`;
    }
  }

  /** A formation button's tooltip, read fresh at SHOW time: the schematic counts and the reason it is inert. */
  private formationTipFor(id: FormationId): string {
    const btn = this.formationBtns.get(id);
    const view = this.formationViews.get(id);
    const reason = btn?.dataset.inert === '1' && view !== undefined ? formationReason(view) : null;
    return formationTipHtml(id, this.formationCounts, reason);
  }

  /** `deps.viewer`, 0 when absent. */
  private get viewer(): number {
    return this.deps.viewer ?? 0;
  }

  /** The kit level `deps.kitLevelOf` reports for a type, or 0 when the dep is
   *  absent -- the same "no dep, no change" rule every optional `HudDeps`
   *  field follows. */
  private kitLevel(typeId: string): KitLevel {
    return this.deps.kitLevelOf?.(typeId) ?? 0;
  }

  /** The branches `deps.kitOf` reports for a type (GH-1384): what the kit sign splits its corner star for. Undefined with no dep or no branch, so the sign is today's. */
  private kitBranches(typeId: string): readonly IconBranch[] | undefined {
    return this.deps.kitOf?.(typeId)?.branches;
  }

  // ------------------------------------------------------------------
  // Multi-select: one chip per unit type.
  // ------------------------------------------------------------------

  private renderChips(sel: number[]): void {
    const sim = this.deps.sim;
    const st = sim.state;
    const facts: UnitFacts[] = sel.map((i) => {
      const type = sim.unitTypes[st.typeIdx[i]];
      return {
        typeId: type.id,
        name: type.name,
        bucket: roleBucket(type),
        hp: fx.toNumber(st.hp[i]),
        hpMax: fx.toNumber(type.hp),
        routed: st.routed[i] === 1 && st.woundState[i] !== WOUND_DOWN && st.woundState[i] !== WOUND_STABILISED,
        pinned: st.pinned[i] === 1,
        moving: st.moving[i] === 1,
        suppression: fx.toNumber(st.suppression[i]),
        mobilityKilled: st.mobilityKilled[i] === 1,
        firepowerKilled: st.firepowerKilled[i] === 1,
        slowed: st.mobilityDamaged[i] === 1,
        aboard: st.carriedBy[i] >= 0,
        own: isOwnSide(st.side[i], this.viewer),
        onLoan: this.deps.isOnLoan?.(i) === true,
        // GH-859 P1a: only our own formation membership is ours to read.
        ...(isOwnSide(st.side[i], this.viewer) ? formationFact(formationOfUnit(sim, i), formationCheckpointOf(sim, i)) : {}),
        ...(type.hasAps
          ? { aps: { ammo: st.apsAmmo[i], magazine: type.apsMagazine, ...(type.apsReserve >= 0 ? { reserve: st.apsReserveLeft[i] } : {}) } }
          : {}),
        // GH-3264: the rounds left in weapons that can run out. Our own units only: an enemy's count is not ours to read.
        ...(isOwnSide(st.side[i], this.viewer) ? { rounds: roundsFacts(type.weapons, st.storesLeft, i) } : {}),
      };
    });
    const chips = groupChips(facts);
    this.chipTypes = chips.map((c) => c.typeId);
    // The chip tooltip's own lookup table -- see `chipTipHtml` -- kept
    // alongside `chipTypes` rather than derived from it, since the tooltip
    // needs the name and count too, not only the id.
    this.chipViews = chips;
    // Clamp rather than reset: losing the last sub-group should walk the frame
    // back one, not throw it to the front of the row.
    if (this.chipFocus >= chips.length) this.chipFocus = Math.max(0, chips.length - 1);

    this.shows('chips');
    this.cluster.innerHTML = chips
      .map((c, i) => {
        const tone = c.statusTone === null ? 'rl-dim' : textToneClass(c.statusTone);
        const kit = c.own ? this.kitLevel(c.typeId) : 0;
        return (
          `<div class="rl-chip" data-type="${escapeHtml(c.typeId)}" ` +
          `data-tip="${escapeHtml(c.typeId)}" ` +
          `data-focus="${i === this.chipFocus ? '1' : '0'}"` +
          // G-P3 "Tinted border": the chip root carries the level for
          // theme.css's per-level border tint. Absent at level 0, so an
          // unkitted chip is byte-identical to one drawn before the kit.
          `${kit > 0 ? ` data-kit="${kit}"` : ''}` +
          // F3 Task 8 (C2): the "On loan" tab sits on the frame's top edge,
          // so the root is positioned only for a chip that has one -- every
          // other chip stays byte-identical to the one drawn before.
          `${c.loaned > 0 ? ' data-loan="1"' : ''}>` +
          chipArtHtml(this.artHtml(c.typeId, c.bucket, 'rl-chip__art', CHIP_MARK, 'chip'), kit, c.mark, c.own ? this.kitBranches(c.typeId) : undefined) +
          `<div class="rl-chip__body">` +
          `<div class="rl-chip__top">` +
          // The name in its own span: `text-overflow`/wrapping does nothing
          // to a flex CONTAINER's own text (`theme.css`'s
          // `.rl-chip__name > span`), so "AH-64 Peten" was being cut to
          // "AH-64 Pete" with no ellipsis glyph at all before it had one.
          `<span class="rl-chip__name">${roleBadgeSvg(c.bucket, CHIP_BADGE)}` +
          `<span class="rl-sr-only">${escapeHtml(c.name)}</span></span>` +
          `<b>×${c.count}</b>` +
          `</div>` +
          // The unit's name on a wide screen (theme.css); hidden from readers, which have it above.
          `<span class="rl-chip__label" aria-hidden="true">${escapeHtml(c.name)}</span>` +
          `<div class="rl-track"><i class="rl-fill-${c.hpTone}" ` +
          `style="width:${(c.hpPct * 100).toFixed(0)}%"></i></div>` +
          // GH-3347: a small card shows a combat state, with the second one under way dimmed, or the rounds left
          // (GH-3264); a calm line ("holding" and the like) is read out and on the hover tip.
          `<div class="rl-chip__status ${tone}${c.line === 'calm' ? ' rl-sr-only' : ''}"${
            c.mark === 'pinned' ? ' data-tip="pinned" tabindex="0"' : ''
          }>${c.status}${c.detail !== null ? ` <span class="rl-dim">· ${c.detail}</span>` : ''}</div>` +
          `</div>` +
          // A child of the chip FRAME, after the body: not in `.rl-chip__top`
          // (the name column would lose its width and wrap, measured in the
          // mock) and not in the status line (combat state only).
          (c.loaned > 0 ? `<span class="rl-loan rl-loan--tab">${t('hud.onLoan')}</span>` : '') +
          `</div>`
        );
      })
      .join('');
  }

  /** The chip's own name and count -- what `title` used to carry, before a
   *  chip that is rebuilt at 4 Hz could keep a `bindTip` of its own. `null`
   *  for a stale `data-tip` whose sub-group vanished (a casualty, a rebuild
   *  mid-hover) between the mouse landing on it and this lookup running,
   *  which `bindDelegatedTip` treats as "no tip here" rather than showing
   *  whatever the last render happened to leave behind. */
  private chipTipHtml(typeId: string | undefined): string | null {
    // Task 4 (GH-262): the chip's status line and the single-unit card's
    // PINNED flag share this same delegated binding -- both are drawn into
    // `this.cluster` -- so the pinned explanation is resolved here, ahead of
    // the type-id lookup below, rather than in a second resolver.
    if (this.clusterTipQuiet) return null;
    if (typeId === 'pinned') return t('hud.pinned.explain');
    // GH-18 B3a: the enemy card's "Prisoner", by the same delegation.
    if (typeId === 'prisoner') return t('unit.state.prisoner.tip');
    // The single-unit card's "On loan" stamp: same delegation, same reason.
    if (typeId === 'onLoan') return t('hud.onLoan.tip');
    const chip = this.chipViews.find((c) => c.typeId === typeId);
    if (!chip) return null;
    const state = chip.detail === null ? chip.status : `${chip.status} · ${chip.detail}`;
    const base =
      t('hud.chip.selectOnly', { name: escapeHtml(chip.name), count: chip.count }) +
      `<div class="rl-tip__blurb rl-dim">${state}</div>`;
    if (chip.loaned === 0) return base;
    // Q3: every stamped chip says how many of it are lent, then why.
    return (
      `${base}<div class="rl-tip__blurb rl-dim">${t('hud.onLoan.some', { n: chip.loaned, count: chip.total })}</div>` +
      `<div class="rl-tip__blurb rl-dim">${t('hud.onLoan.tip')}</div>`
    );
  }

  /**
   * A unit's own art, or a deliberate stand-in for a type that ships none.
   *
   * The stand-in is the commander portrait's hatch with the role mark on it —
   * the same "reserved, not broken" language the briefing bar already uses —
   * and never an empty box. `civilians` is the one shipped type with no
   * portrait, and it is reachable: a left click picks any unit, not only your
   * own. (Until WP-A3.3 a sprite sheet that failed to fetch landed here too;
   * the sheets are retired and portraits come from the bundle.)
   */
  private artHtml(
    typeId: string,
    bucket: ReturnType<typeof roleBucket>,
    cls: string,
    markSize: number,
    slot: 'chip' | 'full'
  ): string {
    const src = this.deps.portrait?.(typeId, slot) ?? null;
    if (src === null) {
      // Same wording as the brigade screen's own art gap (`brigade.art.noSprite`,
      // `en.json`): one sentence for "this type has no picture", wherever it
      // is drawn -- by the unit's name, never its id (PA-01).
      const typeName = this.deps.sim.unitTypes.find((u) => u.id === typeId)?.name ?? '';
      return (
        `<div class="${cls}" data-nosprite="1" title="${escapeHtml(t('brigade.art.noSprite', { name: typeName }))}">` +
        `${roleBadgeSvg(bucket, markSize)}</div>`
      );
    }
    const icon = this.deps.portraitIsIcon?.(typeId) === true;
    return (
      `<img class="${cls}"${icon ? ` data-icon="1"` : ''} src="${escapeHtml(src)}" alt="" draggable="false">`
    );
  }

  // ------------------------------------------------------------------
  // Single unit: the wide card.
  // ------------------------------------------------------------------

  /** The works card (GH-277): name, progress, and the one button. Built from the model's
   *  numbers; the name is data and goes through `escapeHtml`. */
  private worksCardMarkup(s: number, card: WorksCardModel): string {
    return (
      `<div class="rl-card rl-card--works"><div class="rl-card__body">` +
      `<div class="rl-card__top"><span class="rl-card__name">${escapeHtml(card.name)}</span>` +
      `<span class="rl-card__hp rl-dim">${worksCardProgressText(card)}</span></div>` +
      `<div class="rl-track"><i class="rl-fill-good" style="width:${card.percent}%"></i></div>` +
      `<button type="button" class="rl-btn rl-btn--danger" data-works-cancel="${s}">${t('hud.works.cancel', { n: card.refund })}</button>` +
      `</div></div>`
    );
  }

  private cardHtml(id: number): string {
    const sim = this.deps.sim;
    const st = sim.state;
    const type = sim.unitTypes[st.typeIdx[id]];
    const hpNow = fx.toNumber(st.hp[id]);
    const hpMax = fx.toNumber(type.hp);
    const hpPct = hpMax > 0 ? Math.max(0, hpNow / hpMax) : 0;
    // VR-03: the player's own unit never reads its health in the enemy red.
    const own = isOwnSide(st.side[id], this.viewer);
    const vet = st.veterancy[id];
    const bucket = roleBucket(type);
    // The kit (WP-S3g §3.4): the viewer's own side only -- an enemy's kit is
    // not the player's to read -- and a level-0 or absent summary adds
    // NOTHING, so a fresh account's card, and every gated golden frame, draws
    // byte-identical.
    const kit = own ? (this.deps.kitOf?.(type.id) ?? null) : null;
    const kitted = kit !== null && kit.level !== 0;

    // PA-28: a named veteran LEADS the card at the title size, and its type
    // steps back to a smaller line beside it (`.rl-card__name--type`).
    // Callsign and service record, from the campaign roster this unit was
    // drawn from -- both absent for a fresh spawn with no history.
    const entry = this.deps.rosterEntryOf?.(id);
    const callsign = entry?.name ? `<span class="rl-card__callsign">${escapeHtml(entry.name)}</span> ` : '';
    const record =
      entry && (entry.missions !== undefined || entry.kills !== undefined)
        ? `<div class="rl-card__record rl-dim">${t('hud.card.record', { missions: entry.missions ?? 0, kills: entry.kills ?? 0 })}</div>`
        : '';
    // GH-707 P2: the wound half of the same record, only once there is one to show.
    const woundLine = woundRecordText(entry);
    const recordWounds = woundLine === '' ? '' : `<div class="rl-card__record rl-dim">${woundLine}</div>`;

    // Whose place this is (WP-G-E4, R-6): only looked up when the entry
    // actually carries a slot -- a fresh spawn's `entry?.slot` is `undefined`
    // and must never reach `predecessorOf` at all, since a save with no
    // ledger behind it has no `roster.lost` to search. `predecessor.name`
    // already carries a resolved display name when absent, so this never
    // shows a raw sim id, and `escapeHtml` is not optional: a callsign is
    // player-visible data that arrives from a save file.
    const predecessor = entry?.slot !== undefined ? this.deps.predecessorOf?.(entry.slot) : undefined;
    const replaces =
      predecessor !== undefined
        ? `<div class="rl-card__replaces rl-dim">${
            predecessor.cause === undefined
              ? t('hud.card.replaces', { predecessor: escapeHtml(predecessor.name ?? predecessor.type) })
              : t('hud.card.replacesBy', { predecessor: escapeHtml(predecessor.name ?? predecessor.type), cause: escapeHtml(predecessor.cause) })
          }</div>`
        : '';

    // Condition: only what is actually true right now. Since pass C2/C4
    // (D1-D3) it LEADS with the unit's combat state -- one word in display
    // caps, then what that state costs in plain words -- and suppression is
    // never a percentage: "suppression 170%" became the two numbers a player
    // can act on, how long after the fire stops the unit gets up, and how
    // long before a soft one breaks (`ui/combat-state.ts`, every number the
    // sim's own).
    const supp = fx.toNumber(st.suppression[id]);
    const pinned = st.pinned[id] === 1;
    // GH-1946: a man lying wounded is not broken: the sim flags him routed, and the card must not say he is running.
    const routed = st.routed[id] === 1 && !this.isDown(id);
    // GH-18 B3a: a prisoner is out of the fight, so his decaying suppression is nobody's business: no band, no "up in ~n s",
    // no "may break", no meter and no corner mark. The word below says all of it.
    const prisoner = st.prisoner[id] === 1;
    const band = prisoner ? 'steady' : combatBand(supp, pinned, routed);
    const damage = vehicleDamage(st.mobilityKilled[id] === 1, st.firepowerKilled[id] === 1, st.mobilityDamaged[id] === 1);
    const state = (cls: string, word: string, mark?: string, tip?: 'pinned' | 'prisoner'): string =>
      `<span class="rl-card__state ${cls}"${tip ? ` data-tip="${tip}" tabindex="0"` : ''}>${mark ?? ''}${mark ? ' ' : ''}${word}</span>`;
    const flags: string[] = [];
    const why: string[] = [];
    if (prisoner) flags.push(state('rl-info', t('unit.state.prisoner'), undefined, 'prisoner'));
    if (band === 'broken') {
      flags.push(state('rl-bad-text', t('hud.state.broken'), symbolSvg('broken', STRIP_GLYPH_PX)));
      flags.push(`<span class="rl-dim">${t('hud.state.broken.why')}</span>`);
      why.push(t('hud.state.rally', { s: recoverySeconds(supp) }));
    } else if (band === 'pinned') {
      flags.push(state('rl-hot', t('hud.state.pinned'), symbolSvg('pinned', STRIP_GLYPH_PX), 'pinned'));
      flags.push(`<span class="rl-dim">${type.isSoft ? t('hud.state.pinned.why') : t('hud.state.vehiclePinned')}</span>`);
      why.push(t('hud.state.recover', { s: recoverySeconds(supp) }));
      const ticks = this.deps.pinnedTicks?.(id) ?? null;
      const breaks = ticks === null ? null : breakSeconds(ticks, type.isSoft, st.mobilityKilled[id] === 1);
      if (breaks !== null) why.push(`<span class="rl-bad-text">${t('hud.state.breakIn', { s: breaks })}</span>`);
    } else if (band === 'suppressed') {
      flags.push(state('rl-hot', t('hud.state.suppressed')));
      flags.push(`<span class="rl-dim">${t('hud.state.aim', { n: aimPenaltyPct(supp) })} · ${t('hud.state.closeToPin')}</span>`);
    } else if (band === 'shaken') {
      flags.push(state('rl-warn', t('hud.state.shaken')));
      flags.push(`<span class="rl-dim">${t('hud.state.aim', { n: aimPenaltyPct(supp) })}</span>`);
    }
    if (damage === 'slowed') {
      // GH-706: running gear hit -- still moving, at half pace. The immobilised
      // mark at half ink, the chip's own.
      flags.push(state('rl-bad-text', t('hud.state.slowed'), slowedSymbolSvg(STRIP_GLYPH_PX)));
      flags.push(`<span class="rl-dim">${t('hud.state.slowed.why')}</span>`);
    } else if (damage !== null) {
      const word = damage === 'outOfAction' ? t('hud.state.outOfAction') : damage === 'gunOut' ? t('hud.state.gunOut') : t('hud.state.immobilised');
      const what =
        damage === 'outOfAction' ? t('hud.state.outOfAction.why') : damage === 'gunOut' ? t('hud.state.gunOut.why') : t('hud.state.immobilised.why');
      flags.push(state('rl-bad-text', word, symbolSvg(damage === 'immobilised' ? 'immobilised' : 'gunOut', STRIP_GLYPH_PX)));
      flags.push(`<span class="rl-dim">${what}</span>`);
    }
    // GH-706: a stuck GROUND hull of ours counts down its crew's field fix, from
    // the sim's hashed clock at the sim's own rate (2 while an engineer
    // assists). `fieldFixRate` is 0 for an aircraft, so it never shows there.
    // GH-10 S4: with an ordered repairer in place that rate is the job's (`fieldFixRate` 3), so this same line counts at it.
    const repairLeft = own && st.mobilityKilled[id] === 1 ? repairTicksLeft(st.fieldFixTicks[id], sim.fieldFixRate(id), FIELD_FIX_TICKS) : null;
    // GH-10 S4: the ordered repair on this hull (`repairJobOf`, null with no repairer in place), and its crew's last hit (GH-2939,
    // `repairCrewTicksSinceHit`: the worker or a stand-by in reach), which zeroes the clock as the hull's own does (§2.5): the cue answers both.
    const job = own ? sim.repairJobOf(id) : null;
    const resetCue = repairResetCue(sim.ticksSinceDamaged(id), job === null ? null : sim.repairCrewTicksSinceHit(id));
    if (repairLeft !== null) {
      flags.push(`<span class="rl-info">${t('hud.state.repairing', { left: clockText(repairLeft) })}</span>`);
      // GH-560 N-4: a hit, or a bounce that could have come through, zeroes the clock (the sim's
      // stepFieldFix). Say why the countdown is not moving, only while fire is what holds it.
      if (resetCue) flags.push(`<span class="rl-warn">${t('hud.state.repairReset')}</span>`);
    }
    // GH-10 S4: the job's next two steps, running gear then the gun, each its own countdown at the job's rate (card text, never a mark).
    const stepLine = patientStepLine({ job });
    if (stepLine !== null) {
      flags.push(`<span class="rl-info">${t(stepLine.key, { left: clockText(stepLine.left) })}</span>`);
      if (resetCue) flags.push(`<span class="rl-warn">${t('hud.state.repairReset')}</span>`);
    }
    if (st.garrisonedIn[id] >= 0) {
      flags.push(`<span class="rl-live">${t('hud.card.inBuilding')}</span>`);
      // How full it is (lead ruling 2026-10-14): the count the retired
      // world badge drew as pips, under the banner's own fog rule.
      const held = this.heldOf(st.garrisonedIn[id]);
      if (held) flags.push(t('hud.held.inside', { n: held.n, cap: held.cap }));
    }
    // GH-588 (G4): why a garrisoned mortar is quiet, and how to make it fire.
    // Derived from its weapons' `fires_from_building`, on the card and never in the world.
    if (silentInBuilding(st.garrisonedIn[id] >= 0, type.weapons)) why.push(t('hud.card.silentInside'));
    // Lane A mock (Q13): a patroller says so, and how many points its beat has, on the card --
    // never as a mark in the world. It stands in for "moving": walking the beat IS the moving.
    const beat = own ? sim.patrolCountOf(id) : 0;
    if (beat > 0 && band !== 'broken') flags.push(`<span class="rl-live">${t('hud.card.patrolling', { n: beat })}</span>`);
    // GH-3284: not beside a restock line that says it stands (own units only, as that line is).
    else if (st.moving[id] === 1 && band !== 'broken' && !(own && restockStanding(sim.restockState(id)))) flags.push(t('hud.card.moving'));
    // GH-859 P1a: a member of a combat formation says which, and what its ring is doing. Own units only.
    if (own && band !== 'broken') {
      const member = formationMemberView(sim, id);
      if (member !== null) for (const l of formationCardLines(member)) flags.push(l.dim ? `<span class="rl-dim">${l.text}</span>` : l.text);
    }
    // Field works (GH-277): what a medic station or workshop is doing for this unit, on the
    // card and never in the world. Own units only; the rate must clear field regen.
    const auraChip = own
      ? auraChipKey({
          domain: type.moveDomain,
          healRate: st.auraHealRate[id],
          hp: st.hp[id],
          maxHp: type.hp,
          compAt: st.auraCompAt[id],
          componentKilled: st.mobilityKilled[id] === 1 || st.firepowerKilled[id] === 1,
        })
      : null;
    if (auraChip !== null) flags.push(`<span class="rl-good">${t(auraChip)}</span>`);
    // GH-10 S4: an engineer (or a D9) at work on this hull, as the workshop's chip says the workshop is.
    if (engineerChip(job)) flags.push(`<span class="rl-good">${t('hud.card.chip.engineer')}</span>`);
    // GH-1946: a medic with the tend job says what it is doing (own units only; card text, never a world mark).
    const medicLine = own && type.rescue !== null ? medicCardLine({ tendRadiusSq: type.rescue.tendRadiusSq, state: st.medState[id], patientName: st.medTarget[id] >= 0 ? sim.unitTypes[st.typeIdx[st.medTarget[id]]].name : null }) : null;
    if (medicLine !== null) flags.push(t(medicLine.key, medicLine.params));
    // GH-10 S4: a repairer with a job says what it is repairing and the step's time left, or why it waits (own units only; card text).
    const repairTarget = own && type.repair !== null ? sim.repairTargetOf(id) : -1;
    if (repairTarget >= 0) {
      const line = repairerCardLine({
        self: id,
        selfMoving: st.moving[id] !== 0,
        target: repairTarget,
        // The type's display name, escaped as the card's own name is (`rl-card__name`).
        hullName: escapeHtml(sim.unitTypes[st.typeIdx[repairTarget]].name),
        job: sim.repairJobOf(repairTarget),
        hullMoving: st.moving[repairTarget] !== 0 && st.mobilityKilled[repairTarget] === 0,
        sinceHitCrew: sim.repairCrewTicksSinceHit(repairTarget),
        sinceHitHull: sim.ticksSinceDamaged(repairTarget),
      });
      if (line !== null) {
        const text = line.key === 'hud.repair.by' ? t(line.key, { name: line.params.name, left: clockText(line.params.left) }) : t(line.key, line.params);
        flags.push(`<span class="${line.tone === 'warn' ? 'rl-warn' : line.tone === 'dim' ? 'rl-dim' : 'rl-info'}">${text}</span>`);
      }
    }
    if (type.hasAps) {
      // GH-884: a type with a reserve names it (card text only, never a world mark).
      const apsText =
        type.apsReserve >= 0
          ? t('selection.chip.apsReserve', { ammo: st.apsAmmo[id], magazine: type.apsMagazine, reserve: st.apsReserveLeft[id] })
          : t('selection.chip.aps', { ammo: st.apsAmmo[id], magazine: type.apsMagazine });
      flags.push(`<span class="rl-info">${apsText}</span>`);
    }
    // GH-3264: the rounds left in each weapon that can run out, read from the sim's stores (own units only; card text, never a world
    // mark). An empty weapon says so in words and carries `data-rounds="empty"`, so it does not rest on its ink. GH-3284: a low one is
    // amber with a note, and a unit that can refill says where the sim's restock clock stands.
    if (own) {
      for (const line of roundsCardLines(roundsFacts(type.weapons, st.storesLeft, id), type.weapons.length, (w) => escapeHtml(weaponName(w)))) {
        flags.push(`<span class="${line.state === 'stocked' ? 'rl-info' : 'rl-warn'}" data-rounds="${line.state}">${t(line.key, line.params)}</span>`);
        if (line.note !== undefined) flags.push(`<span class="rl-dim">${t(line.note.key, line.note.params)}</span>`);
      }
      const restock = restockCardLine(sim.restockState(id), sim.restockTicksLeft(id), roundsSpent(type.weapons, st.storesLeft, id), st.garrisonedIn[id] >= 0);
      if (restock !== null) flags.push(`<span class="rl-${restock.tone}" data-restock="${restock.tone}">${t(restock.key, restock.params)}</span>`);
    }
    const wp = sim.waypointCount(id);
    if (wp > 0) flags.push(t('hud.card.waypoints', { n: wp }));
    // The meter (D2): shown from the first band up, never on a steady unit.
    const meter = !prisoner && (supp >= SHAKEN_FROM || pinned || routed) ? suppressionMeterHtml(suppressionMeter(supp, pinned, routed)) : '';
    // GH-707 P2: a down wounded's remaining bleed. Null (so nothing is drawn) for every other unit.
    const bleed = bleedView(sim, id);
    const bleedHtml = bleed === null ? '' : bleedRingHtml(bleed);
    const hpSay = hpWord(hpPct);
    // The art's corner (D5): the mark that wins the line -- broken, pinned,
    // then the vehicle's damage.
    const cornerMark: ChipMark | null =
      band === 'broken'
        ? 'broken'
        : band === 'pinned'
          ? 'pinned'
          : damage === 'immobilised' || damage === 'slowed'
            ? damage
            : damage !== null
              ? 'gunOut'
              : null;

    // GH-698: the carry line. An air carrier says where it is in the land-and-lift
    // cycle; an own carrier says how full it is, in the garrison's own "n / cap"
    // form, with each rider's role badge beside it. Its own line rather than the
    // condition's, so a parked carrier still reads "holding position". Status on
    // the card, never in the world.
    const carry: string[] = [];
    if (type.isAirCarrier) carry.push(`<span class="rl-info">${t(flightKey(st.airState[id]))}</span>`);
    if (type.transportSlots > 0 && own) {
      const badges = ridersOf(st, sim.entityCount, id)
        .map((r) => roleBadgeSvg(roleBucket(sim.unitTypes[st.typeIdx[r]]), CHIP_BADGE))
        .join('');
      carry.push(t('hud.card.seats', { n: sim.passengerCount(id), cap: type.transportSlots }) + (badges ? ` ${badges}` : ''));
    }
    // GH-3284: a carrier that hands out rounds says so here, for the same reason: it reads "holding position" while it does it.
    if (own && suppliesRounds(type.aura)) carry.push(`<span class="rl-info">${t('hud.card.restocks')}</span>`);
    const carryHtml = carry.length > 0 ? `<div class="rl-card__carry">${carry.join(' · ')}</div>` : '';

    // Armament, so the player can tell what this unit is for.
    const arms: string[] = [];
    if (type.weapons.length > 0) {
      for (const w of type.weapons) {
        const pen = fx.toNumber(w.penetration);
        arms.push(
          `<div>${t('hud.card.weapon', { weapon: escapeHtml(weaponName(w.id)), effective: fx.toNumber(w.effectiveRange).toFixed(1), range: fx.toNumber(w.range).toFixed(0) })}` +
            (pen > 0 ? ` · ${t('hud.card.weaponPen', { n: pen.toFixed(0) })}` : '') +
            (fx.toNumber(w.collateralRisk) >= 0.5 ? ` <span class="rl-warn">${symbolLabel('heavy', t('hud.card.weaponHeavy'))}</span>` : '') +
            `</div>`
        );
      }
    } else {
      arms.push(`<div class="rl-dim">${t('hud.card.unarmed')}</div>`);
    }

    // Special controls: what this unit can do beyond move and shoot.
    const caps: string[] = [];
    if (type.canSmoke) caps.push(t('hud.card.cap.smoke'));
    if (st.carriedBy[id] >= 0) caps.push(t('hud.card.cap.aboard'));
    if (type.canGarrison) caps.push(t('hud.card.cap.garrison'));
    // Two sentences because there are now two rules: charges go in wherever the
    // unit halts, except at a protected site, which takes an order by name.
    // Saying only the first left the player with a dozer that silently refused
    // to touch a mosque and no hint that right-clicking it would work.
    if (type.canDemolish) caps.push(t('hud.card.cap.demolish'));
    if (type.isKamikaze) caps.push(t('hud.card.cap.kamikaze'));
    if (type.transportSlots > 0) caps.push(t('hud.card.cap.transport', { n: type.transportSlots }));
    if (caps.length === 0) caps.push(t('hud.card.cap.none'));

    return (
      `<div class="rl-card" data-type="${escapeHtml(type.id)}">` +
      `<div class="rl-card__frame">` +
      this.artHtml(type.id, bucket, 'rl-card__art', CARD_MARK, 'full') +
      // The corner badge only where there IS art. Without it the placeholder
      // already carries the mark, and two of the same shape in one 72px frame
      // reads as a rendering fault rather than as emphasis.
      (this.deps.portrait?.(type.id, 'full') != null
        ? `<span class="rl-card__badge">${roleBadgeSvg(bucket, CARD_BADGE)}</span>`
        : '') +
      // The frame's summary level, beside the name's three-track pips (D2).
      // `kitPipsHtml` below already names the level to a screen reader, so
      // this copy is decorative only -- one announcement, not two.
      kitIconSignDecorHtml(isOwnSide(st.side[id], this.viewer) ? this.kitLevel(type.id) : 0, isOwnSide(st.side[id], this.viewer) ? this.kitBranches(type.id) : undefined) +
      // GH-262, pass C2/C4: the status mark, bottom-left -- the one the
      // condition line below leads with.
      (cornerMark !== null ? statusMarkHtml(cornerMark, PIN_MARK_CARD) : '') +
      `</div>` +
      `<div class="rl-card__body">` +
      `<div class="rl-card__top">` +
      callsign +
      `<span class="rl-card__name${entry?.name ? ' rl-card__name--type' : ''}">${escapeHtml(type.name)}</span>` +
      (this.deps.isOnLoan?.(id) === true
        ? `<span class="rl-loan" data-tip="onLoan" tabindex="0">${t('hud.onLoan')}</span>`
        : '') +
      (vet > 0 ? `<span class="rl-commend">${'★'.repeat(vet)}</span>` : '') +
      (kitted ? `<span class="rl-card__kit">${kitPipsHtml(kit.pips)}</span>` : '') +
      `<span class="rl-card__hp rl-dim">` +
      (hpSay !== null ? `<span class="${hpSay === 'critical' && !own ? 'rl-bad-text' : 'rl-warn'}">${t(hpSay === 'critical' ? 'hud.hp.critical' : 'hud.hp.damaged')}</span> · ` : '') +
      `${t('hud.card.hp', { now: hpNow.toFixed(0), max: hpMax.toFixed(0) })}` +
      (kitted && kit.hpKit > 0 ? ` · ${t('hud.card.kit', { n: kit.hpKit })}` : '') +
      `</span>` +
      `</div>` +
      record +
      recordWounds +
      replaces +
      `<div class="rl-track"><i class="rl-fill-${hpTone(hpPct, own)}" ` +
      `style="width:${(hpPct * 100).toFixed(0)}%"></i></div>` +
      `<div class="rl-card__cond">${flags.length > 0 ? flags.join(' · ') : t('hud.card.holdingPosition')}</div>` +
      (why.length > 0 ? `<div class="rl-card__why">${why.join(' · ')}</div>` : '') +
      meter +
      bleedHtml +
      carryHtml +
      this.engagingHtml(id) +
      `<div class="rl-card__cols">` +
      `<div><div class="rl-label">${t('hud.card.armamentLabel')}</div>${arms.join('')}</div>` +
      `<div><div class="rl-label">${t('hud.card.capabilitiesLabel')}</div>${caps.map((c) => `<div>${c}</div>`).join('')}</div>` +
      `</div></div></div>`
    );
  }

  /** "Engaging: <enemy>" with the enemy's chip portrait, for a friendly
   *  unit with a live target -- the card half of the fire link (the world
   *  half is the renderer's pulse and hit flash). Reads `curTarget`, which
   *  the sim already exposes; writes nothing. */
  private engagingHtml(id: number): string {
    const st = this.deps.sim.state;
    if (!isOwnSide(st.side[id], this.viewer)) return '';
    // GH-420: a unit with a living focus is under a fire order, and the card
    // says so ("Ordered") in place of what it merely picked ("Engaging"). The
    // focus is also what it shoots whenever it can, so it is the target the
    // fire link should pulse onto.
    const focus = st.focusTarget[id];
    const ordered = focus >= 0 && focus < st.alive.length && st.alive[focus] === 1;
    const tgt = ordered ? focus : st.curTarget[id];
    if (tgt < 0 || tgt >= st.alive.length || st.alive[tgt] === 0) return '';
    const ttype = this.deps.sim.unitTypes[st.typeIdx[tgt]];
    this.engagingShownFor = tgt;
    const hits = this.deps.sim.penetrationsToKill(id, tgt);
    return (
      `<div class="rl-card__engaging">` +
      this.artHtml(ttype.id, roleBucket(ttype), 'rl-card__engaging-art', 14, 'chip') +
      `<span>${t(ordered ? 'hud.card.ordered' : 'hud.card.engaging', { target: escapeHtml(ttype.name) })}</span>` +
      // GH-560 follow-up: how many penetrating hits from this unit's gun end that hull (null, so
      // nothing, for a soft target or a gun that cannot hurt the face it shows).
      (hits !== null ? `<span class="rl-dim">· ${t('hud.fire.hitsToKill', { n: hits })}</span>` : '') +
      `</div>`
    );
  }

  // ------------------------------------------------------------------
  // Clock: in a timed hold you watch this more than anything else.
  // ------------------------------------------------------------------

  private renderClock(): void {
    const hold = holdClock(this.deps.getMission());
    if (!hold) {
      this.clock.style.display = 'none';
      delete this.clock.dataset.up;
      return;
    }
    this.clock.textContent = hold.text;
    this.clock.dataset.tone = hold.tone;
    this.clock.classList.toggle('rl-pulse', hold.contested);
    this.clock.style.display = 'block';
    this.clock.dataset.up = '1'; // theme.css keeps the commander's line under it
  }
}
