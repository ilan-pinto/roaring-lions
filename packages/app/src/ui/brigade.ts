// The garage: one unit standing in a lit bay, the roster on a rail beside it,
// and an upgrade board that says what every rung DOES in that unit's own
// numbers.
//
// What it replaces was a list. Twenty rows, each a 40px sprite frame, a name,
// a role, a reason and — for a unit already in the brigade — a strip of pips
// and a button reading `tier 2 · 300`. A player could read the price of every
// upgrade in the game off that screen and not one thing any of them did. The
// project lead's own words (design §6 Phase 1, Decision 8): *"redesign the
// brigade page to look more robust, themed like a shop or garage … better
// explains the benefit of each upgrade … use better graphics and bigger
// font."*
//
// So: the plate (Task 15's engine-rendered capture, the same camera and sun a
// mission uses) large in the bay, the roster as a rail of cards with a status
// chip, and every rung of every track carrying its `formatBenefit` lines —
// `Front armour 700 → 714`, not `tier 1`. Hovering a rung previews it in the
// stat panel above, which is the one thing a shop can do that a list cannot:
// show the change before the money is spent.
//
// What is DELIBERATELY unchanged, because none of it is a look:
//   * `showBrigade`'s signature and every option and callback contract.
//   * `classifyRow` / `bindingGate` — which unit is locked, which gate binds,
//     and the order locked units sort in. Those are economy rules with their
//     own tests, and this task is a re-draw.
//   * The purchase protocol: this screen only ever ASKS (`onBuy`,
//     `onBuyUpgrade`, `onReset`); the caller buys and saves. It never mutates
//     the account itself. What changed (WP-S3g T3, F3) is that the caller
//     may now also ANSWER, returning the account as the store holds it
//     afterwards (`GarageState`); the screen redraws around that answer in
//     place -- same node, tab, unit, scroll and a focused control -- instead
//     of the caller remounting the whole route. A caller that answers nothing
//     leaves the screen exactly as the click left it. The answer also says
//     whether THIS ask was the one that bought (`landed`); only then is the
//     purchase an event (§3.5).
//   * The two-click reset, and the rule that a Buy control renders only when
//     the caller supplied BOTH a balance and a callback.
import { applyUpgrades, maxPicks, maxTiers, readPath, type BranchPick, type BranchPicks, type UpgradableUnit, type UpgradeTracks } from '@lions/data';
import { conductAtLeast, isBoughtOnly, starsEarned, type LedgerData, type UnlockGate } from '@lions/sim';
import { campaignRoe } from '../campaign';
import { gateSentence, gateShort } from '../gate-sentence';
import { expandedTrack, trackEl, type TrackDeps } from './garage-board';
import { branchName, type ForkDeps, type ForkLegacy, type LegacyFault } from './garage-fork';
import { confirmDialog, type ConfirmHandle, type ConfirmOptions } from './confirm';
import { shippedBranched, type BranchedTable } from '@lions/economy';
import { PANEL_PATHS, statPanel, type StatPanel } from './garage-stats';
import { t } from '../i18n/t';
import { creditAsk } from '../upgrade-pay';
import type { CampaignLedger } from '../ledger-store';
import { ROSTER_CAP } from '../roster-cap';
import {
  BAR_GROW_MS,
  STAMP_MS,
  WALLET_COUNT_MS,
  cardStatus,
  countAt,
  cueFor,
  restoreFocus,
  retainSelection,
  rovingStep,
  sortByKit,
  trackForDigit,
  type PurchaseAsk,
  type PurchaseCue,
} from './garage-model';
import { kitIconSignDecorHtml, kitLevelLabel, kitPipsHtml, kitPlateSvg, kitSummary } from './kit-sign';
import { markSvg } from './mark';
import { plateFit } from './plate-fit';
import { garageModel, type GarageModelDeps, type GarageModelHandle } from './garage-viewer';
import { flash, prefersReducedMotion } from './motion';
import { routes } from '../shell/links';
import { footBack, footLink, screenFoot } from './foot';
import type { Disposer } from '../shell/router';
import { bucketVisible, roleBadgeSvg, roleBucket, roleLabel, type RoleBucket } from './role';
import { showStores, type CoinAsk, type StoresShelf, type StoresWallet } from './stores';
import { blockText, creditBlock, netText, type SpendGate } from './spend-gate';
import type { CoinHalf } from './stores-model';
import { localizedUnit } from '../unit-text';

export interface BrigadeUnit {
  id: string;
  name: string;
  role: string;
  unlock?: UnlockGate;
  /**
   * What `roleBucket` needs to pick a role mark for a mesh-only unit's
   * stand-in hatch (F2) — the same four structural fields hud.ts's own card
   * reads off a live `Sim.unitTypes` entry (`packages/sim/src/sim.ts`'s
   * `addUnitType`: `isKamikaze` from `abilities.includes('kamikaze')`,
   * `transportSlots` from `hull.transport_slots ?? 0`, `isSoft` from
   * `hull.armor.front < 30` — the SOFT_ARMOR_LIMIT tuning.ts pins at 30mm),
   * reproduced here from the unit's own JSON because this screen has no
   * running Sim to read them off of. The garage reads them twice over: for
   * the stand-in hatch, and for the rail's role tabs.
   */
  isKamikaze: boolean;
  transportSlots: number;
  isSoft: boolean;
  /** GH-707 P2: `hull.can_carry` (null = the ordinary seating rule) and the
   *  sim's `canEmbark` -- what lets `roleBucket` tell the medic team's
   *  stretcher seat (soft) from the ambulance's (transport). */
  canCarry: readonly string[] | null;
  canEmbark: boolean;
  /** Brigade economy step 3 upgrade tracks (`@lions/data`'s `UpgradeTracks`) --
   *  absent for a unit with none. Rendered on a locked unit too (F7): read-only,
   *  as what the type could become once it is unlocked -- tier 1 of every track
   *  expanded, its price and benefits shown, no Buy anywhere on it. */
  upgrades?: UpgradeTracks;
}

/** The account as a purchase or a reset left it, which is what the caller
 *  hands back from `onBuy`, `onBuyUpgrade` and `onReset` (R-3). The same
 *  three fields `BrigadeOptions` opens with, because a redraw is the mount
 *  with newer numbers. */
export interface GarageState {
  readonly units: BrigadeUnit[];
  readonly credits?: number;
  readonly owned?: Record<string, Record<string, number>>;
  /** The account's own `upgrades` (paid in credits), from the same read as `owned`. A credit
   *  Buy fills the earned path, so its ask is `creditAsk(prices, earned, owned)`. Absent reads
   *  as `owned` (no coin tier ahead of the account), the one-tier Buy. */
  readonly earned?: Record<string, Record<string, number>>;
  /** GH-1384: the branch owned per branched (unit, track) held at its branched tier, from the
   *  same read as `owned` (`accountView`'s `ownedPicks`). Absent reads as none. */
  readonly picks?: Record<string, Record<string, BranchPick>>;
  /** GH-1384: per branched (unit, track) with a standing legacy marker, what its owner is offered
   *  (`garage-legacy.ts`'s `legacyOffers`). Read only beside `BrigadeOptions.onLegacy`. */
  readonly legacy?: Record<string, Record<string, ForkLegacy>>;
  /** Whether the purchase this answers is the one the store made -- the
   *  caller's own `ok`, never inferred from the account (final review M1).
   *  The account alone cannot say it: with two tabs open, tab B buys armour
   *  tier 1, tab A's stale Buy asks for tier 1 again, the store refuses, and
   *  the true state it answers with owns armour tier 1 all the same. Only
   *  `true` celebrates (§3.5: the cue, the stamps, the counted wallet);
   *  absent -- a reset, or a caller that does not say -- is silent. */
  readonly landed?: boolean;
  /** GH-1384: a member's Switch or Return that did not (or may not) happen. */
  readonly fault?: LegacyFault;
}

export interface BrigadeOptions {
  units: BrigadeUnit[];
  ledger: CampaignLedger;
  /** Resolves a mission id to its player-facing title, for an `afterMission` gate's
   *  sentence -- the same catalogue lookup `showCampaign` hands the world map. A unit
   *  gated on a mission this cannot name still reads as a sentence (`gateSentence`'s
   *  neutral fallback), never as the raw id. */
  missionName: (id: string) => string | undefined;
  /** Resolves a unit type to its selection-chip frame, the same lookup the
   *  HUD's own card uses (`ui/hud.ts`'s `portrait` dependency). `null` — for
   *  a type with no sheet, or when the caller has no resolver at all — draws
   *  the reserved hatch instead of a broken image. The garage uses it on the
   *  RAIL, at 3rem; the bay wants a plate, not a chip frame. */
  portrait?: (typeId: string) => string | null;
  /** Which unit ids `portrait` above resolved from a cropped `unitIcon` rather
   *  than a whole sheet frame -- checked only to set the card art's
   *  `data-icon="1"`, which `theme.css` reads to pick `image-rendering` (a
   *  resampled crop must not be nearest-neighboured the way a
   *  palette-quantised sheet frame is). Absent reads as "none of them", the
   *  same as every id reading as a sheet frame. */
  iconIds?: ReadonlySet<string>;
  /** The engine-rendered plate for the bay (Task 15's `unitPlate`): a JPEG of
   *  the unit on lit sand, captured through the game's own camera, with the
   *  plate's own pixel `size` and the unit's measured `extent` inside it.
   *  Both are needed: `ui/plate-fit.ts` divides one by the other to decide how
   *  far to zoom, and a footprint without the frame it was measured in is a
   *  number that means nothing. `null`, or no resolver at all, draws the
   *  reserved hatch — the same "reserved, not broken" language the rail's card
   *  art uses. `kitLevel` is the unit's kit level (0-3, the same reading the
   *  plate's kit mark draws): from L2 a kitted vehicle's plate is its KITTED
   *  photograph (`plates:units --kit`, GH-238), which is the picture the bay
   *  keeps when no model can be drawn (no WebGL2). */
  plate?: (
    typeId: string,
    kitLevel: number
  ) => { url: string; size: readonly [number, number]; extent: readonly [number, number] } | null;
  /** A track's close-up (`garage-closeup.ts`, GH-238 K11), drawn in the
   *  board's track head where its hatch is; `null`, or no resolver, keeps
   *  the hatch. */
  closeup?: (typeId: string, track: string) => string | null;
  /** The turnable 3D model that replaces the plate in the bay (GH-316,
   *  `ui/garage-viewer.ts`). The plate above is still built first: it is the
   *  picture until the model's first frame is up, and the one the bay keeps
   *  whenever the model cannot be drawn. Absent: the plate, always. */
  model?: GarageModelDeps;
  /** The unit's raw JSON, for the bay's stat panel and for every rung's
   *  benefit lines. Required, not optional: a garage with no numbers is the
   *  list this screen replaced. An id the caller does not know should hand
   *  back a bare `{ id }` — the panel then reads em-dashes rather than
   *  throwing. */
  baseOf: (typeId: string) => UpgradableUnit;
  /** Every campaign mission grades to 3 stars; the tutorial carries none. */
  possibleStars: number;
  /** The brigade account's balance, for the wallet. Absent when the caller has no
   *  account (tests, or a boot where storage is blocked): the header then prints no
   *  wallet, and no purchase control renders anywhere on the screen. */
  credits?: number;
  /** Called after the second click on the reset control. The caller resets the account
   *  and answers with the account as it now stands, which the screen redraws around in
   *  place; this screen only asks twice. Answering nothing leaves the control disabled. */
  onReset?: () => GarageState | void | Promise<GarageState | void>;
  /** Called when the player submits a coupon code. The caller redeems against the
   *  account, saves, and answers with the account as it now stands plus the outcome;
   *  this screen only asks and reads the outcome out in an aria-live line. Rendered
   *  only alongside `credits`, like the reset. */
  onRedeem?: (code: string) => RedeemAnswer | void | Promise<RedeemAnswer | void>;
  /** Called when the player clicks a locked, priced unit's Buy control. The caller buys,
   *  saves and answers with the account as the store now holds it -- a refusal answers
   *  too, off the true state. This screen only asks; it never mutates the account itself. */
  onBuy?: (unitId: string, price: number) => GarageState | void | Promise<GarageState | void>;
  /** The brigade account's own `upgrades` map: unit id -> track -> owned tier (0 = none).
   *  Absent tiers read as 0. Absent entirely (no account) draws every rung unbought --
   *  still informative as a read-only view of what a track offers. */
  owned?: Record<string, Record<string, number>>;
  /** The account's own `upgrades`, apart from `owned` (the single-player view, which coins can
   *  run ahead of). See `GarageState.earned`. */
  earned?: Record<string, Record<string, number>>;
  /** GH-1384: `GarageState.picks` as the screen opens. */
  picks?: Record<string, Record<string, BranchPick>>;
  /** GH-1384: `GarageState.legacy` as the screen opens. */
  legacy?: Record<string, Record<string, ForkLegacy>>;
  /** GH-1384: the legacy owner's Switch or Return on (unit, track), asked after the player confirmed.
   *  The caller writes (a guest) or asks the server (a member) and answers, as `onBuyUpgrade` does.
   *  Absent (no storage): the notice and the controls are not drawn. */
  onLegacy?: (unitId: string, track: string, action: 'switch' | 'return', pick?: BranchPick) => GarageState | void | Promise<GarageState | void>;
  /** GH-1384: keys `unitId.track` whose last Switch or Return has no known outcome: their buttons stay closed. */
  legacyUnconfirmed?: () => ReadonlySet<string>;
  /** GH-1384: asked once as the screen opens; a promise when there is an unconfirmed move to read the account for. */
  confirmLegacy?: () => Promise<GarageState> | undefined;
  /** GH-1384: which (unit, track)s draw the fork. Defaults to the economy's shipped table, which is
   *  EMPTY while the branch switch is closed, so a closed build draws no fork; a test passes its own. */
  branched?: BranchedTable;
  /** Called when the player clicks a rung's Buy control. The caller buys,
   *  saves and answers, exactly as `onBuy` does; this screen only asks. Rendered only
   *  alongside `credits` -- both present or neither, the same rule the unit-unlock Buy
   *  control follows. */
  onBuyUpgrade?: (unitId: string, track: string, tier: number, price: number, pick?: BranchPick) => GarageState | void | Promise<GarageState | void>;
  /** Sounded once per purchase the store actually made (§3.5) -- never on a
   *  refusal, never on a reset. The screen names the cue; the caller owns the
   *  audio (`CUE_SET` maps each to its manifest set). */
  onCue?: (cue: PurchaseCue) => void;
  /** Whether to drop the purchase's movement (the count steps, the bars jump).
   *  Absent reads `motion.ts`'s `prefersReducedMotion()` -- the setting, then
   *  the OS. A seam for tests, which have neither. */
  reducedMotion?: () => boolean;
  /** The Stores tab (GH-317): visible to everyone, sells for the free Roar-coin
   *  wallet (`ui/stores.ts`). Absent: the garage draws no view tabs at all, exactly
   *  as before -- a test or a caller that never asked for the Stores does not
   *  get one. */
  stores?: GarageStoresOptions;
  /** Signed in (GH-1142): as `stores.pendingTracks`, for the Garage's own credit Buys (the track rungs and the unit unlock). */
  pendingTracks?: () => ReadonlySet<string>;
  /** Signed in (GH-1075 A2, §0.18, §0.39): the connection, the outbox and the campaign freeze, read whenever a control draws.
   *  Absent for a guest, whose controls are the synchronous ones they always were. */
  gate?: SpendGate;
}

/** What a coupon submit answers. Signed in it is a promise: the server decides, and the form reads `stores.pending` until it lands. */
export interface RedeemAnswer {
  state: GarageState;
  result: 'ok' | 'unknown' | 'used' | 'failed';
  credits?: number;
  coins?: number;
}

/** What the Stores tab needs beyond what the garage already holds. */
export interface GarageStoresOptions {
  /** The Roar coin art (`assets/ui/roar_coin/`), by pixel size. */
  coinSrc: (size: 16 | 24 | 48) => string;
  /** The account's per-mission pay record, for the honest line's mean pay. */
  paid?: Readonly<Record<string, number>>;
  /** Open on the Stores tab rather than the brigade. */
  open?: boolean;
  /** The coin half of the account and the wallet (absent with no durable
   *  storage) -- read afresh on every draw of the Stores, so a purchase is seen
   *  at once. */
  read?: () => { coin: CoinHalf; wallet?: StoresWallet };
  /** A Buy pressed with coins. The caller buys and saves, then answers
   *  with the garage's account as it now stands (a coin-bought unit opens, a
   *  coin tier lands); the Stores redraws in place either way. */
  onBuy?: (ask: CoinAsk) => GarageState | void | Promise<GarageState | void>;
  /** Signed in (GH-1142): keys `unitId.track` and `unit:<id>` of coin Buys in flight (`store.pendingSpends`). A credit Buy of
   *  one of them is drawn disabled, with the reason `stores.pendingCoin`. Absent for a guest. */
  pendingTracks?: () => ReadonlySet<string>;
}

const el = (tag: string, cls: string, text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** The role mark's size inside a rail card's 3rem art frame. */
const CARD_MARK = 22;
/** And inside the bay's own reserved-plate hatch, which is the whole width of
 *  the bay rather than a chip. */
const BAY_MARK = 72;

/** A unit purchase's beat (§3.5): the plate's hatch lifts for this long
 *  (`rl-garage-lift` in theme.css), and the ENLISTED stamp stays for it. */
const ENLIST_MS = 900;
/** The stamp's own fade on the way out, with motion (`.rl-garage__stamp--out`). */
const STAMP_OUT_MS = 160;

/** Each stat row's base and kit bar widths, by `PANEL_PATHS` path -- what a
 *  purchase's bars grow FROM (§3.5). */
type BarWidths = Map<string, { fill: string; kit: string }>;

/** The rail's tab order. `roleBucket`'s seven buckets (`ui/role.ts`) are what
 *  this codebase already has for "what kind of thing is this", and they are
 *  what the cursor badge and the HUD card both speak — a second taxonomy here
 *  would be a third answer to the same question on the same screen. Heaviest
 *  first, which is how a player thinks about a motor pool; `all` leads, and is
 *  the default, so the screen opens on the whole roster rather than on
 *  whichever bucket happened to sort first. */
const BUCKET_ORDER: readonly RoleBucket[] = [
  'armour',
  'transport',
  'soft',
  'sniper',
  'drone',
  'gunship',
  'kamikaze',
];

/** A unit once it is known to be locked: `unlock` narrowed to defined (never a
 *  cast) because `classifyRow` only builds this variant when `u.unlock` is
 *  itself checked non-undefined, and `reason` narrowed to a real string for
 *  the same reason (F2 minor 5: `brigade.ts:79-80` used to cast `u.unlock as
 *  UnlockGate` twice instead of typing this). */
type Row =
  | { u: BrigadeUnit; locked: false }
  | { u: BrigadeUnit; locked: true; unlock: UnlockGate; reason: string; short: string };

function classifyRow(u: BrigadeUnit, ledger: LedgerData, missionName: (id: string) => string | undefined): Row {
  if (u.unlock === undefined) return { u, locked: false };
  const reason = gateSentence(u.unlock, ledger, missionName);
  if (reason === null) return { u, locked: false };
  // `gateShort` is null on exactly the gates `gateSentence` is null on -- both
  // read one `gateRequirement` -- so this branch always has both. The `??` is
  // the type system's price for that, not a real fallback.
  const short = gateShort(u.unlock, ledger, missionName) ?? reason;
  return { u, locked: true, unlock: u.unlock, reason, short };
}

/** A special-forces unit: one the brigade opens only by buying it. The one predicate
 *  (`isBoughtOnly`), never an id list, and it stays true once bought -- the price and the
 *  absence of an earned field are still on the gate, so a bought row keeps its tag. */
function isSpecialForces(u: BrigadeUnit): boolean {
  return u.unlock !== undefined && isBoughtOnly(u.unlock);
}

/** The plate reads "Special forces"; a visually-hidden span after it carries the
 *  explanation for a screen reader (an `aria-label` on a role-less span is not reliably
 *  announced). */
function specialTag(className: string): HTMLElement {
  const tag = el('span', className, t('garage.tag.special'));
  tag.appendChild(el('span', 'rl-sr-only', t('garage.tag.special.hidden')));
  return tag;
}

/**
 * Which of `gateSentence`'s three checks (the sim's `unlockReason`, spoken as a
 * sentence) is the one actually holding a unit back, and the number that check reads
 * by. Needed only to ORDER locked units "by the gate that opens soonest" — the reason
 * sentence itself still comes from `gateSentence`, unparsed. Mirrors that function's
 * own precedence (Conduct, then stars, then a named mission) so a unit that is locked
 * by its stars gate is never mistaken for one locked by Conduct just because it also
 * declares a `roeMin` it has already cleared.
 *
 * The Conduct check uses `conductAtLeast` -- the exact `sum >= floor * count`
 * predicate `gateSentence` (and the sim's `unlockReason`) itself checks -- and not
 * `campaignRoe`'s rounded mean: two ratings of 39 and 40 against a floor of 40 round
 * to a mean of 40 (reads as cleared) while the exact sum, 79, is short of 80 (still
 * locked). Sorting off the rounded figure could disagree with `gateSentence`'s own
 * verdict about which gate is binding.
 */
function bindingGate(unlock: UnlockGate, ledger: LedgerData): readonly [rank: number, value: number] {
  if (unlock.roeMin !== undefined && !conductAtLeast(ledger, unlock.roeMin)) {
    return [0, unlock.roeMin];
  }
  if (unlock.starsMin !== undefined) {
    if (starsEarned(ledger) < unlock.starsMin) return [1, unlock.starsMin];
  }
  // No earned field failed above, and none of Conduct/stars/mission is declared at all: a
  // bought-only gate (D1, the special forces shape). Sorts after every earned-gated unit,
  // by price.
  if (isBoughtOnly(unlock) && unlock.price !== undefined) return [3, unlock.price];
  return [2, 0]; // the mission gate — "last" among earned gates, and no threshold to sort within
}

/** The owned tier of every track of one unit, clamped to what the data still
 *  declares. Data may SHRINK a track after a purchase (`applyUpgrades`'s own
 *  rule): an owned tier past the track's length reads as maxed, never as a
 *  crash or a phantom rung. */
function ownedTiers(u: BrigadeUnit, owned: Record<string, Record<string, number>> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, track] of Object.entries(u.upgrades ?? {})) {
    out[name] = Math.min(owned?.[u.id]?.[name] ?? 0, track.tiers.length);
  }
  return out;
}

/** Whether a control is actually drawn, so focus could land on it. A card
 *  the current tab hides still carries its key, and so does a rung or Buy
 *  under a track the accordion has collapsed (`trackEl` always builds the
 *  full ladder; `[data-expanded='0']` is what hides it) -- `.focus()` on
 *  either is refused by a real browser, which drops focus to `<body>`
 *  silently, and Tab skips both. `checkVisibility()` is the real check where
 *  a browser has it (it already accounts for every ancestor's `display`, not
 *  just this element's own); jsdom carries no such method at all, so the
 *  fallback -- no `[hidden]` ancestor and nothing a collapsed track hides --
 *  is what `brigade.test.ts` actually exercises. */
function isRendered(e: HTMLElement): boolean {
  return typeof e.checkVisibility === 'function'
    ? e.checkVisibility()
    : e.closest('[hidden]') === null && e.closest(COLLAPSED) === null;
}

/** What `theme.css` hides under a collapsed track -- its ladder and its
 *  "maxed" line, and NOT its head, which stays a Tab stop (I1). The jsdom
 *  fallback above has to say exactly that: an ancestor test on the track
 *  wrapper alone reads a collapsed track's head as hidden too. */
const COLLAPSED = '[data-expanded="0"] .rl-garage__rungs, [data-expanded="0"] .rl-garage__track-max';

/** The controls a Tab walk stops on inside `root`, in document order (no
 *  positive `tabindex` exists on this screen, so document order IS tab
 *  order): enabled, rendered, and not taken out by a roving `tabIndex` -1. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')].filter(
    (e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && isRendered(e)
  );
}

/** What an accepted code granted, naming each grant that was made. */
function redeemedLine(credits: number, coins: number): string {
  if (credits > 0 && coins > 0) return t('garage.redeem.ok.both', { credits, coins });
  if (coins > 0) return t('garage.redeem.ok.coins', { n: coins });
  return t('garage.redeem.ok', { n: credits });
}

export function showBrigade(host: HTMLElement, opts: BrigadeOptions): Disposer {
  /** The account this screen is drawing. Opens as the options hand it in and
   *  is replaced whole by each answer a purchase or a reset gets back
   *  (`answer()` below); nothing here edits it. */
  let state: GarageState = { units: opts.units, credits: opts.credits, owned: opts.owned, earned: opts.earned, picks: opts.picks, legacy: opts.legacy };
  /** GH-1384: the (unit, track)s that draw the fork (empty while the switch is closed). */
  const branched: BranchedTable = opts.branched ?? shippedBranched();
  /** The fork's one open confirm (a choice is final, Q2), closed by the disposer. */
  let forkDialog: ConfirmHandle | null = null;
  const askConfirm = (o: ConfirmOptions): Promise<boolean> => {
    forkDialog?.close();
    const h = confirmDialog(host, o);
    forkDialog = h;
    return h.answer.then((yes) => {
      if (forkDialog === h) forkDialog = null;
      // An answer that lands after the screen went asks for nothing.
      return yes && !gone;
    });
  };
  /** GH-1384: the branch this account owns per branched track of `unitId` (none below the branched tier). */
  const picksOf = (unitId: string): BranchPicks => state.picks?.[unitId] ?? {};
  const wrap = el('div', 'rl-menu rl-menu--garage');
  // Signed in (GH-1075 A2): a coin Buy, a coupon and the reset are server calls that may answer later. `busy` is the Stores
  // key of the coin Buy in flight; `serverBusy` a coupon or reset. Both read false for a guest, whose handlers answer at once.
  let busy: string | null = null;
  let serverBusy = false;
  let gone = false;
  const pendingSet = (): ReadonlySet<string> | undefined => (opts.pendingTracks ?? opts.stores?.pendingTracks ?? opts.gate?.pendingTracks)?.();
  const frozen = (): boolean => opts.gate?.campaignFrozen() ?? false;
  /** Why a server control is off right now, or null: an op in flight, then the outbox and the connection. */
  const serverWhy = (): string | null => {
    if (serverBusy || busy !== null || frozen()) return t('stores.pending');
    return opts.gate !== undefined ? netText(opts.gate.net()) : null;
  };
  const isPromise = <T,>(x: unknown): x is Promise<T> => typeof x === 'object' && x !== null && typeof (x as { then?: unknown }).then === 'function';

  // --- header: the mark, the title, the campaign line, and the wallet -------
  const head = el('header', 'rl-garage__head');
  const brand = el('div', 'rl-garage__brand');
  brand.innerHTML = markSvg(43, 26, 'rl-garage__mark');
  const titles = el('div', 'rl-garage__titles');
  titles.appendChild(el('h1', 'rl-garage__title', t('garage.title')));
  const roe = campaignRoe(opts.ledger);
  const active = opts.ledger['roster.surviving_units'] ?? [];
  const stoodDown = opts.ledger['roster.reserve'] ?? [];
  titles.appendChild(
    el(
      'div',
      'rl-garage__campaign',
      `${t('garage.stars', { n: starsEarned(opts.ledger), m: opts.possibleStars })} · ${
        roe !== null ? t('garage.conduct', { mean: roe.mean }) : t('garage.conduct.none')
      } · ${
        stoodDown.length > 0
          ? t('garage.brigade.reserve', { n: active.length, cap: ROSTER_CAP, r: stoodDown.length })
          : t('garage.brigade', { n: active.length, cap: ROSTER_CAP })
      }`
    )
  );
  brand.appendChild(titles);
  head.appendChild(brand);

  // The two views (GH-317): the brigade -- the rail, bay and board below --
  // and the Stores. Drawn only when the caller asked for a Stores at all.
  // Left/Right/Home/End move between them, the rail tabs' own F8 pattern.
  type View = 'brigade' | 'stores';
  let view: View = 'brigade';
  const viewEls = new Map<View, HTMLButtonElement>();
  if (opts.stores !== undefined) {
    const views = el('div', 'rl-garage__views');
    views.setAttribute('role', 'tablist');
    views.setAttribute('aria-label', t('garage.view.label'));
    for (const v of ['brigade', 'stores'] as const) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'rl-garage__view';
      tab.dataset.view = v;
      tab.dataset.focusKey = `view:${v}`;
      tab.setAttribute('role', 'tab');
      tab.textContent = t(`garage.view.${v}`);
      tab.addEventListener('click', () => setView(v));
      viewEls.set(v, tab);
      views.appendChild(tab);
    }
    views.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight' && ev.key !== 'Home' && ev.key !== 'End') return;
      const order = [...viewEls.entries()];
      const at = order.findIndex(([, tab]) => tab === document.activeElement);
      const to = rovingStep(ev.key, at, order.length);
      if (to === null) return;
      ev.preventDefault();
      setView(order[to][0]);
      order[to][1].focus();
    });
    head.appendChild(views);
  }

  // The wallet is built ONCE and survives every purchase: `renderWallet`
  // repaints its figure, so the spend flash below runs on a node that is still
  // on screen afterwards (F3: it used to run on one the remount had removed).
  let wallet: HTMLElement | null = null;
  let walletN: HTMLElement | null = null;
  let walletWord: HTMLElement | null = null;
  if (state.credits !== undefined) {
    wallet = el('div', 'rl-garage__wallet');
    // The figure carries no words of its own, so it is set from the number
    // rather than through the catalogue; the WORD beside it is pluralised
    // (`1 credit`), which is the part a locale changes.
    walletN = el('span', 'rl-garage__wallet-n');
    walletWord = el('span', 'rl-garage__wallet-word');
    wallet.append(walletN, walletWord);
    head.appendChild(wallet);
  }
  let redeemControls: { input: HTMLInputElement; go: HTMLButtonElement } | null = null;
  // Redeem a code (coupons): a small form beside the wallet. Its answer line is
  // polite-live, so the outcome is announced; the field is cleared on success only.
  if (state.credits !== undefined && opts.onRedeem) {
    const form = document.createElement('form');
    form.className = 'rl-garage__redeem';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rl-garage__redeem-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 128;
    input.setAttribute('aria-label', t('garage.redeem.label'));
    const go = document.createElement('button');
    go.type = 'submit';
    go.className = 'rl-btn rl-garage__redeem-go';
    go.textContent = t('garage.redeem.button');
    const said = el('span', 'rl-garage__redeem-said');
    said.setAttribute('aria-live', 'polite');
    form.append(input, go, said);
    input.addEventListener('input', () => {
      said.textContent = '';
      delete said.dataset.result;
    });
    const showRedeem = (out: RedeemAnswer): void => {
      said.dataset.result = out.result;
      said.textContent = '';
      said.textContent =
        out.result === 'ok'
          ? redeemedLine(out.credits ?? 0, out.coins ?? 0)
          : out.result === 'used'
            ? t('garage.redeem.used')
            : out.result === 'failed'
              ? t('garage.redeem.failed')
              : t('garage.redeem.unknown');
      if (out.result === 'ok') input.value = '';
      answer(out.state, null);
    };
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (input.value.trim() === '' || serverWhy() !== null) return;
      const out = opts.onRedeem?.(input.value);
      if (out === undefined) return;
      if (!isPromise<RedeemAnswer | void>(out)) {
        showRedeem(out);
        return;
      }
      // The server decides: the field reads `stores.pending` until it answers, and the campaign-writing controls are frozen.
      serverBusy = true;
      said.textContent = t('stores.pending');
      delete said.dataset.result;
      refreshControls();
      void out.then(
        (r) => {
          serverBusy = false;
          if (gone) return;
          if (r === undefined) {
            said.textContent = '';
            refreshControls();
          } else showRedeem(r);
        },
        (err: unknown) => {
          console.error('the coupon was not redeemed:', err);
          serverBusy = false;
          if (gone) return;
          said.dataset.result = 'failed';
          said.textContent = t('garage.redeem.failed');
          refreshControls();
        }
      );
    });
    redeemControls = { input, go };
    head.appendChild(form);
  }
  wrap.appendChild(head);

  /** The wallet's figure and word off `state.credits`. `data-value` is the
   *  true balance whatever the text says, so a later count-up animation of
   *  the text (Task 10) never leaves a reader of the number mid-count. */
  function renderWallet(): void {
    if (walletN === null || walletWord === null || state.credits === undefined) return;
    walletN.textContent = String(state.credits);
    walletN.dataset.value = String(state.credits);
    walletWord.textContent = t('garage.wallet.word', { n: state.credits });
  }
  renderWallet();

  // The purchase event's own clocks (§3.5): every flash's timeout and the
  // wallet count's frame, held here so the disposer can stop all of them.
  // A timer that outlives the screen reaches a node nobody draws any more.
  // Ids already fired stay in the set (a handful per purchase); clearing a
  // spent timeout is a no-op, and pruning would cost a second timer apiece.
  const timers: number[] = [];
  let countRaf = 0;
  /** `motion.ts`'s `flash`, with its timeout kept for the disposer. */
  const pulse = (target: Element | null, className: string, ms: number): void => {
    if (target instanceof HTMLElement) timers.push(flash(target, className, ms));
  };
  /** The setting, then the OS -- or the caller's own answer (tests). */
  const reduced = (): boolean => opts.reducedMotion?.() ?? prefersReducedMotion();

  /** Spent: the wallet flashes when a purchase LANDS (`celebrate`), never on
   *  the click that merely asks -- a refusal spent nothing (final review
   *  M1). The wallet node persists across every redraw, so the flash is seen
   *  through to its end. */
  const spend = (): void => {
    pulse(wallet, 'rl-garage__wallet--spent', 600);
  };

  // --- the roster, classified and ordered exactly as it always was ---------
  // Available first; ties keep their given order (no gate to sort by).
  // Locked units follow, ordered by the gate that opens soonest — a Conduct
  // floor, then a star count, then a named mission, then a bought-only gate
  // (D1, sorted by price) last — ties broken by name. Re-run on every answer:
  // a unit bought open moves from the locked tail to the available head.
  function classify(): Row[] {
    const out = state.units.map((u) => classifyRow(u, opts.ledger, opts.missionName));
    out.sort((a, b2) => {
      if (a.locked !== b2.locked) return a.locked ? 1 : -1;
      if (!a.locked || !b2.locked) return 0; // both available: stable, preserves input order
      const [rankA, valA] = bindingGate(a.unlock, opts.ledger);
      const [rankB, valB] = bindingGate(b2.unlock, opts.ledger);
      if (rankA !== rankB) return rankA - rankB;
      if (valA !== valB) return valA - valB;
      return a.u.name.localeCompare(b2.u.name);
    });
    return out;
  }
  let rows: Row[] = classify();

  // Every bar in the stat panel is scaled against the ROSTER's own maximum for
  // that stat, not against the unit's own: a rifleman's 400 hit points and a
  // Lavi's 3000 have to draw at different lengths or the panel says they are
  // the same tank. Read off each unit's FULLY KITTED numbers (R-5) -- base
  // JSON alone would leave the roster's own strongest unit with a full bar
  // and no room to draw what it bought. Computed once, like the tabs below: a
  // purchase changes neither which units are on the roster nor their base
  // JSON or upgrade tracks.
  const rosterMax = new Map<string, number>();
  for (const row of rows) {
    const base = opts.baseOf(row.u.id);
    const merged: UpgradableUnit = { ...base, id: row.u.id, upgrades: row.u.upgrades };
    // GH-1384: a branched track is kitted at EITHER branch, so the bar's ceiling is the
    // larger of the two, per path: no owned branch can draw past a full bar.
    for (const pick of [1, 2] as const) {
      let kitted: UpgradableUnit;
      try {
        kitted = applyUpgrades(merged, maxTiers(merged), maxPicks(merged, pick));
      } catch {
        // Same fault `renderBay` already tolerates: a patch path the unit does
        // not itself declare. Falling back to the unmodified unit still gives
        // every OTHER unit's bar something honest to measure against.
        kitted = merged;
      }
      for (const path of PANEL_PATHS) {
        const v = readPath(kitted, path);
        if (v === undefined) continue;
        rosterMax.set(path, Math.max(rosterMax.get(path) ?? 0, v));
      }
    }
  }

  const body = el('div', 'rl-garage__body');
  const rail = el('nav', 'rl-garage__rail');
  const bay = el('section', 'rl-garage__bay');
  const board = el('aside', 'rl-garage__board');
  body.append(rail, bay, board);
  wrap.appendChild(body);

  // The Stores' slot: the body's own grid row, shown in its place. Rebuilt on
  // every visit, so it always reads the account as the brigade last left it
  // (a credit purchase on the board moves its "you have" figures).
  const storesHost = el('div', 'rl-garage__stores');
  storesHost.hidden = true;
  wrap.appendChild(storesHost);
  let storesDispose: Disposer | null = null;
  let storesShelf: StoresShelf = 'early';
  let storesOwned = false;
  let storesAdds: string | undefined;
  /** A coin purchase's answer: the garage redraws around the account as the
   *  store now holds it -- quietly, since it is not on screen -- and the
   *  Stores is drawn again with focus back on the control that asked. */
  function storesAnswered(next: GarageState | void | Promise<GarageState | void>, focusKey: string, pendingKey: string = focusKey): void {
    if (isPromise<GarageState | void>(next)) {
      // A server-backed Buy (§0.18): the Stores redraws at once with the Buy reading `stores.pending` and every other coin
      // Buy held, the board's credit Buys of this track held too (GH-1142), and the real answer redraws it again. The
      // answer may land after the player went to the brigade tab: it then updates the screen but does not pull them back.
      busy = pendingKey;
      refreshControls(pendingKey);
      void next.then(
        (r) => {
          busy = null;
          if (gone) return;
          adopt(r);
          if (view === 'stores') setView('stores', focusKey);
        },
        (err: unknown) => {
          console.error('the Roar-coin purchase failed:', err);
          busy = null;
          if (!gone) refreshControls(pendingKey);
        }
      );
      return;
    }
    adopt(next);
    setView('stores', focusKey);
  }
  /** Redraw the garage around the account as the store now holds it (quietly, as the Stores is what is on screen). */
  function adopt(next: GarageState | void): void {
    if (next === undefined) return;
    state = next;
    rows = classify();
    selectedId = retainSelection(selectedId, rows.map((r) => r.u.id));
    renderWallet();
    renderCards();
    syncTabs();
    renderBay();
    renderNotice();
    syncServerControls();
  }
  /** Redraw what the server state changes (a Buy, coupon or reset in flight, the outbox draining, the connection): the board,
   *  the Stores and the redeem and reset controls. Reads the gate afresh; keeps the screen, the tab and the unit. */
  function refreshControls(focusKey?: string): void {
    if (gone) return;
    renderBay();
    if (view === 'stores') setView('stores', focusKey);
    syncServerControls();
    showSaid();
  }
  function setView(v: View, focusKey?: string): void {
    view = v;
    for (const [k, tab] of viewEls) {
      tab.setAttribute('aria-selected', k === v ? 'true' : 'false');
      tab.tabIndex = k === v ? 0 : -1;
    }
    body.hidden = v !== 'brigade';
    storesHost.hidden = v !== 'stores';
    // The header's credit wallet stays off the Stores (spec §1.8, §4: neither
    // header shows the other currency's balance).
    if (wallet !== null) wallet.hidden = v === 'stores';
    storesDispose?.();
    storesDispose = null;
    const so = opts.stores;
    if (v !== 'stores' || so === undefined) return;
    const live = so.read?.();
    const onBuy = so.onBuy;
    storesDispose = showStores(storesHost, {
      coin: live?.coin,
      wallet: live?.wallet,
      shelf: storesShelf,
      onShelf: (s) => {
        storesShelf = s;
      },
      showOwned: storesOwned,
      onShowOwned: (on) => {
        storesOwned = on;
      },
      adds: storesAdds,
      onAdds: (id) => {
        storesAdds = id ?? undefined;
      },
      focusKey,
      pending: busy,
      ...(opts.gate !== undefined || opts.pendingTracks !== undefined || so.pendingTracks !== undefined
        ? { pendingTracks: (): ReadonlySet<string> => pendingSet() ?? new Set<string>(), frozen }
        : {}),
      ...(opts.gate !== undefined ? { net: () => opts.gate?.net() ?? 'ok' } : {}),
      // GH-1680 C4: a member whose credits the server holds has the credit Buys held for the network too (Q6).
      ...(opts.gate?.creditNet !== undefined ? { creditNet: () => opts.gate?.creditNet?.() ?? null } : {}),
      ...(opts.gate?.pendingCredits !== undefined ? { pendingCredits: () => opts.gate?.pendingCredits?.() ?? new Set<string>() } : {}),
      onBuy:
        onBuy === undefined
          ? undefined
          : (ask) => {
              const key = ask.kind === 'unit' ? `unit:${ask.unitId}` : `tier:${ask.unitId}.${ask.track}.${ask.tier + 1}`;
              // The control that asked is the one reading `stores.pending`; focus lands on the NEXT tier's once it answers.
              // GH-1384: a branch Buy's own key carries its branch.
              const own =
                ask.kind === 'unit' ? key : `tier:${ask.unitId}.${ask.track}.${ask.tier}${ask.branch === undefined ? '' : `:${ask.branch}`}`;
              storesAnswered(onBuy(ask), key, own);
            },
      // The Garage's own purchase, at the unit's credit price (GH-317).
      onBuyCredits:
        opts.onBuy === undefined ? undefined : (unitId, price) => storesAnswered(opts.onBuy?.(unitId, price), `unit:${unitId}`),
      // The tier row's credit Buy (D5) is the Garage's own: `onBuyUpgrade` runs `buyTierWithCredits`, which
      // recomputes the ask from a fresh read (one path; the button's price is checked there, never trusted).
      onBuyTierCredits:
        opts.onBuyUpgrade === undefined
          ? undefined
          : (unitId, track, to, price, pick) =>
              storesAnswered(
                pick === undefined ? opts.onBuyUpgrade?.(unitId, track, to, price) : opts.onBuyUpgrade?.(unitId, track, to, price, pick),
                `credits:${unitId}.${track}`
              ),
      // GH-1384: a branched tier row's two Buys (none while the switch is closed) ask through the Garage's one confirm.
      branched,
      confirm: askConfirm,
      units: state.units,
      ledger: opts.ledger,
      credits: state.credits,
      owned: state.owned,
      paid: so.paid,
      coinSrc: so.coinSrc,
      missionName: opts.missionName,
      portrait: opts.portrait,
    });
  }

  /** The bay's stat panel (`garage-stats.ts`'s `statPanel`), rebuilt with the
   *  bay. A rung's hover and focus address it through `panel.preview`, which
   *  is why it lives in a variable that outlives one `renderBay` call rather
   *  than being read back out of the DOM. */
  // Declared ahead of the rail: `renderCards` repaints the comparison ghost
  // into it (GH-243), and runs during construction, before the bay exists.
  let panel: StatPanel | null = null;

  // --- the rail -------------------------------------------------------------
  const present = new Set(rows.map((r) => roleBucket(r.u)));
  const buckets: readonly (RoleBucket | 'all')[] = ['all', ...BUCKET_ORDER.filter((b) => present.has(b))];
  let bucket: RoleBucket | 'all' = 'all';
  let selectedId: string = retainSelection('', rows.map((r) => r.u.id));

  const tabs = el('div', 'rl-garage__tabs');
  tabs.setAttribute('role', 'tablist');
  const tabEls = new Map<RoleBucket | 'all', HTMLButtonElement>();
  for (const b of buckets) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'rl-garage__tab';
    tab.dataset.bucket = b;
    tab.setAttribute('role', 'tab');
    tab.dataset.focusKey = `tab:${b}`;
    tab.textContent = t(`garage.bucket.${b}`);
    tab.addEventListener('click', () => {
      bucket = b;
      syncTabs();
    });
    tabEls.set(b, tab);
    tabs.appendChild(tab);
  }
  // Left/Right/Home/End only (F8) -- Up/Down are the cards' own keys, one
  // row below, and a tablist that also answered to them would make a
  // vertical arrow ambiguous between the two rails. Moves the filter WITH
  // focus: `syncTabs` below resets the roving card stop, since the filter
  // this lands on may hide the card that used to hold it.
  tabs.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight' && ev.key !== 'Home' && ev.key !== 'End') return;
    const order = [...tabEls.entries()];
    const at = order.findIndex(([, tab]) => tab === document.activeElement);
    const to = rovingStep(ev.key, at, order.length);
    if (to === null) return;
    ev.preventDefault();
    bucket = order[to][0];
    syncTabs();
    order[to][1].focus();
  });
  rail.appendChild(tabs);

  // Sort by kit level (GH-243, spec §4 "Comparison": "the rail can sort by
  // kit level beside role"). A toggle, not a third tab row: the role tabs
  // FILTER and this ORDERS, and the two compose -- "Armour, most kitted
  // first" is one reading. Outside the tablist on purpose (a tablist holds
  // tabs only), so it is its own Tab stop between the tabs and the cards.
  // Off by default: the rail's own order (available first, locked by the gate
  // that opens soonest) is what every earlier visit showed. Held for the
  // screen's life, through every purchase's redraw; never persisted.
  let sortKit = false;
  const sort = document.createElement('button');
  sort.type = 'button';
  sort.className = 'rl-garage__sort';
  sort.dataset.focusKey = 'sort';
  sort.textContent = t('garage.sort.kit');
  sort.setAttribute('aria-pressed', 'false');
  sort.addEventListener('click', () => {
    sortKit = !sortKit;
    sort.setAttribute('aria-pressed', sortKit ? 'true' : 'false');
    renderCards();
    syncTabs();
  });
  rail.appendChild(sort);

  // --- comparison (GH-243, spec §4): Shift over a card ghosts that type's
  // bars against the unit in the bay. What is compared is the pointer's card
  // while Shift is down -- or, for a keyboard player, the card focus sits on
  // (Shift+arrow walks the rail WITHOUT selecting, see the cards' keydown
  // below). Never the bay unit against itself.
  let shiftHeld = false;
  let hoverId: string | null = null;
  /** The unit the panel currently ghosts, so an unchanged answer does not
   *  repaint -- and does not re-announce the caption's live region. */
  let comparedId: string | null = null;

  const cards = el('div', 'rl-garage__cards');
  cards.setAttribute('role', 'listbox');
  const cardEls = new Map<string, HTMLButtonElement>();
  /** The rail's cards off `rows`. The `.rl-garage__cards` container itself is
   *  never replaced -- only its children -- so its scroll offset and its
   *  keydown listener outlive a purchase. */
  function renderCards(): void {
    cards.replaceChildren();
    cardEls.clear();
    // Status and kit (WP-S3g T5, §3.1): the same `applyUpgrades`-ready merge
    // the bay itself builds, so a card's Maxed reading can never disagree
    // with what the board would show for the same unit. Read before the
    // loop, since the kit-level sort (GH-243) orders by it.
    const drawn = rows.map((row) => {
      const merged: UpgradableUnit = { ...opts.baseOf(row.u.id), id: row.u.id, upgrades: row.u.upgrades };
      return { row, kit: kitSummary(merged, ownedTiers(row.u, state.owned), picksOf(row.u.id)) };
    });
    for (const { row, kit } of sortKit ? sortByKit(drawn, (d) => d.kit.level) : drawn) {
      const { u } = row;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'rl-garage__card';
      card.dataset.unit = u.id;
      card.dataset.locked = row.locked ? '1' : '0';
      card.dataset.bucket = roleBucket(u);
      card.dataset.focusKey = `card:${u.id}`;
      card.setAttribute('role', 'option');

      const status = cardStatus({ locked: row.locked, bought: u.unlock?.bought === true, maxed: kit.maxed });
      card.dataset.status = status;
      card.dataset.kit = String(kit.level);

      const src = opts.portrait?.(u.id) ?? null;
      let art: HTMLElement;
      if (src !== null) {
        const img = document.createElement('img');
        img.className = 'rl-garage__card-art';
        img.src = src;
        img.alt = '';
        if (opts.iconIds?.has(u.id) === true) img.dataset.icon = '1';
        art = img;
      } else {
        // The HUD's own "reserved, not broken" hatch — the role mark on top,
        // never a bare frame, so a type with no sheet (`civilians` is the
        // shipped case) reads as reserved rather than as a broken image.
        const hatch = el('div', 'rl-garage__card-art');
        hatch.dataset.nosprite = '1';
        // Named, not silent: the hatch says WHICH type has no picture, which
        // is the difference between "reserved" and "this build is broken" for
        // anyone looking at the roster -- by its name, not its id (PA-01).
        hatch.title = t('garage.card.noSprite', { name: u.name });
        hatch.innerHTML = roleBadgeSvg(roleBucket(u), CARD_MARK);
        art = hatch;
      }

      // The kit sign on the icon (plan 2b), from the SAME `kit` this card's
      // pips and `data-kit` read -- the garage is the account itself, so
      // there is no mission prepass here. Wrapped only at L >= 1: an
      // unkitted card's markup is unchanged (R-9). Decorative only: the
      // pips built below already name the level to a screen reader.
      if (kit.level !== 0) {
        const iconHost = el('span', 'rl-kit-host');
        iconHost.append(art);
        iconHost.insertAdjacentHTML('beforeend', kitIconSignDecorHtml(kit.level, kit.branches));
        card.appendChild(iconHost);
      } else {
        card.appendChild(art);
      }

      const text = el('div', 'rl-garage__card-text');
      text.appendChild(el('div', 'rl-garage__card-name', u.name));
      if (isSpecialForces(u)) text.appendChild(specialTag('rl-garage__card-tag'));
      // The chip is the REQUIREMENT, not the instruction: `Locked · Conduct 55`,
      // not a sentence clipped to `Locked · Needs a campaign Conduc…`, which is
      // the same eleven characters for a floor of 35 and one of 75 and therefore
      // distinguishes nothing. The sentence is not lost -- it is the card's
      // `title` here and the bay prints it in full the moment the card is
      // picked.
      text.appendChild(
        el(
          'div',
          'rl-garage__card-chip',
          row.locked ? t('garage.chip.locked', { why: row.short }) : t(`garage.chip.${status}`)
        )
      );
      if (row.locked) card.title = row.reason;
      card.appendChild(text);

      // The kit, drawn only for a type that HAS tracks -- a card with none
      // carries no pip column at all rather than three empty ones, and
      // `data-kit="0"` (set above regardless) is what a type-with-no-tracks
      // reads as.
      if (u.upgrades !== undefined && Object.keys(u.upgrades).length > 0) {
        const pips = el('span', 'rl-garage__card-kit');
        pips.innerHTML = kitPipsHtml(kit.pips);
        card.appendChild(pips);
      }

      card.addEventListener('click', () => {
        selectedId = u.id;
        // A different unit: the accordion starts over rather than carrying
        // an old track name across (fix round 1). The one deliberate place
        // `activeTrack` is ever cleared (fix round 2, issue 2) -- everywhere
        // else it is only ever set to a new track, never reset to null.
        activeTrack = null;
        syncCards();
        renderBay();
      });
      // Comparison (GH-243): which card the pointer is over, and whether
      // Shift was down as it arrived or moved -- a Shift pressed while the
      // window lacked focus never reaches the window's own keydown, but it
      // does ride along on every mouse event.
      card.addEventListener('mouseenter', (ev: MouseEvent) => {
        hoverId = u.id;
        shiftHeld = ev.shiftKey;
        syncCompare();
      });
      card.addEventListener('mousemove', (ev: MouseEvent) => {
        if (ev.shiftKey === shiftHeld) return;
        shiftHeld = ev.shiftKey;
        syncCompare();
      });
      card.addEventListener('mouseleave', () => {
        if (hoverId === u.id) hoverId = null;
        syncCompare();
      });
      cardEls.set(u.id, card);
      cards.appendChild(card);
    }
    syncCompare(true);
  }
  renderCards();
  rail.appendChild(cards);

  // Listbox semantics (F8): selection follows focus. An arrow both moves
  // focus AND picks the card it lands on -- unlike the tabs' own rail, where
  // moving off a role filter would be a strange thing for a Buy click to
  // answer to, a card IS the thing a mouse player picks by looking at it, so
  // a keyboard player's arrow does the same job a click already does.
  //
  // Shift+arrow is the one exception (GH-243): it moves focus ONLY, leaving
  // the bay where it is, so the focused card can be compared against it --
  // the keyboard's way to do what Shift over a card does for a mouse. Enter
  // or Space on the card it lands on then selects it, as a click would.
  cards.addEventListener('keydown', (ev: KeyboardEvent) => {
    const order = [...cardEls.values()].filter((c) => !c.hidden);
    const at = order.indexOf(document.activeElement as HTMLButtonElement);
    const to = rovingStep(ev.key, at, order.length);
    if (to === null) return;
    ev.preventDefault();
    if (ev.shiftKey) {
      shiftHeld = true;
      order[to].focus();
      syncCompare();
      return;
    }
    selectedId = order[to].dataset.unit ?? selectedId;
    // A different unit: the accordion starts over (fix round 1).
    activeTrack = null;
    syncCards();
    renderBay();
    order[to].focus();
  });

  // 1-9 jumps straight to a track's own next decision (F8): the digit maps
  // onto the BOARD's own order (`trackForDigit`), never a fixed
  // armour/sensors/firepower slot, so a unit missing a track shifts every
  // digit after it. Left alone for an `input`/`textarea` target -- none
  // lives on this screen today, but a content author's stray one must never
  // have its own digits hijacked by the board.
  //
  // A chord is not a digit (final review M5): Alt, Ctrl and Meta with a digit
  // belong to the browser and the OS (tab switching, bookmarks, a screen
  // reader's own keys), so they are left alone. Shift is NOT: on AZERTY the
  // digit row types `&é"'...` unshifted and the digits themselves only WITH
  // Shift, so `key === '1'` arrives with `shiftKey` set; and on a layout
  // where Shift+1 is `!`, `trackForDigit` never sees a digit anyway.
  wrap.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    // The board is not drawn while the Stores is: a digit there is not a jump.
    if (view !== 'brigade') return;
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    const trackNames = [...board.querySelectorAll<HTMLElement>('[data-track]')].map((e) => e.dataset.track ?? '');
    const trackName = trackForDigit(ev.key, trackNames);
    if (trackName === null) return;
    // The accordion (fix round 1): a digit jump points at its own track too,
    // and has to expand it BEFORE the search below -- a rung under
    // `display: none` cannot receive focus at all.
    activeTrack = trackName;
    applyExpansion();
    const trackWrap = board.querySelector<HTMLElement>(`.rl-garage__track[data-track="${trackName}"]`);
    const landing =
      trackWrap?.querySelector<HTMLElement>('.rl-garage__rung[data-state="next"]') ??
      trackWrap?.querySelector<HTMLElement>('.rl-garage__track-head') ??
      null;
    if (landing === null) return;
    ev.preventDefault();
    landing.focus();
  });

  // Focus leaving or reaching a card changes what a held Shift compares (a
  // Shift+Tab out of the rail, say, must not leave a ghost behind).
  cards.addEventListener('focusin', () => syncCompare());
  cards.addEventListener('focusout', () => syncCompare());

  // Shift itself, wherever focus is: the pointer can be over a card while
  // focus sits anywhere on the page. A window blur loses the key-up with it
  // (Alt+Tab away with Shift down), so it drops the comparison too.
  const onShiftDown = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Shift' || shiftHeld) return;
    shiftHeld = true;
    syncCompare();
  };
  const onShiftUp = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Shift') return;
    shiftHeld = false;
    syncCompare();
  };
  const onBlur = (): void => {
    shiftHeld = false;
    syncCompare();
  };
  window.addEventListener('keydown', onShiftDown);
  window.addEventListener('keyup', onShiftUp);
  window.addEventListener('blur', onBlur);

  /** Paints the comparison off the three facts above. `force` repaints even
   *  an unchanged answer -- for a panel `renderBay` has just rebuilt, or cards
   *  `renderCards` has, which carry none of the old paint. */
  function syncCompare(force = false): void {
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && cards.contains(active) ? (active.dataset.unit ?? null) : null;
    let id = shiftHeld ? (hoverId ?? focused) : null;
    if (id === selectedId || (id !== null && !rows.some((r) => r.u.id === id))) id = null;
    if (id === comparedId && !force) return;
    comparedId = id;
    for (const [cid, c] of cardEls) {
      if (cid === id) c.dataset.compare = '1';
      else delete c.dataset.compare;
    }
    const row = id === null ? undefined : rows.find((r) => r.u.id === id);
    panel?.compare(row === undefined ? null : { name: row.u.name, unit: asOwnedOf(row.u) });
  }

  /** A unit as it stands -- base JSON plus what the account has bought for
   *  it -- for the comparison ghost. `renderBay`'s own read of the same
   *  thing warns on a patch the unit does not declare; this one falls back
   *  to base quietly, since that warning has already been said once for the
   *  unit that matters (the one in the bay). */
  function asOwnedOf(u: BrigadeUnit): UpgradableUnit {
    const merged: UpgradableUnit = { ...opts.baseOf(u.id), id: u.id, upgrades: u.upgrades };
    try {
      return applyUpgrades(merged, ownedTiers(u, state.owned), picksOf(u.id));
    } catch {
      return merged;
    }
  }

  // Shift+Tab reaches every track's Buy (GH-243, the final review's Minor).
  // The accordion hides a collapsed track's ladder with `display: none`, so a
  // walk BACK up the board used to land on the previous track's head and
  // skip its Buy: the Buy sits after the head in the DOM, and it was not
  // drawn when the browser chose where Shift+Tab goes. Forward Tab never had
  // the problem -- it reaches a head first, and the head's own `focusin`
  // opens the track before the next Tab looks for its Buy. So: when the stop
  // behind this one is a COLLAPSED track's head, open that track BEFORE the
  // browser moves focus. The key's default runs after this listener, so the
  // Buy is then the stop behind, and Shift+Tab lands on it naturally -- no
  // focus is moved by script. Covers entering the board from below too
  // (Shift+Tab off the footer lands on the last track's Buy, not its head).
  wrap.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key !== 'Tab' || !ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    if (target === null) return;
    const stops = tabStops(wrap);
    const at = stops.indexOf(target);
    const behind = at > 0 ? stops[at - 1] : null;
    if (behind === null || !behind.classList.contains('rl-garage__track-head')) return;
    const track = behind.closest<HTMLElement>('.rl-garage__track');
    if (track === null || track.dataset.expanded !== '0') return;
    activeTrack = track.dataset.track ?? activeTrack;
    applyExpansion();
  });

  // Enter on a rung buys it -- the digit jump's own landing spot, and the
  // only way this screen puts real keyboard focus ON a rung at all (a rung's
  // own `tabIndex` is -1, script-focusable only). Silent when there is
  // nothing to buy: an owned or future rung's disabled/absent Buy, or a
  // locked unit's "Unlock first" in its place.
  //
  // The key's own default is cancelled BEFORE the click (final review C1,
  // Critical). The click answers synchronously, and `answer()` moves focus to
  // the next tier's Buy (R-4); Chromium then delivers this same press's
  // activation to whatever is focused by then, and a button activates on
  // Enter -- so one press bought two tiers whenever the second was
  // affordable, on both keyboard paths: the digit jump's rung, and a Buy
  // focused after an earlier purchase. jsdom runs no default actions, so the
  // unit specs can only check the cancel; `ui:routes`' real-Enter leg is the
  // behavioural proof.
  board.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key !== 'Enter') return;
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    const rung = target?.closest<HTMLElement>('.rl-garage__rung') ?? null;
    const buy = rung?.querySelector<HTMLButtonElement>('.rl-garage__buy-tier') ?? null;
    if (buy === null || buy.disabled) return;
    ev.preventDefault();
    buy.click();
  });

  function syncTabs(): void {
    for (const [b, tab] of tabEls) {
      const isSelected = b === bucket;
      tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      tab.tabIndex = isSelected ? 0 : -1;
    }
    for (const row of rows) {
      const card = cardEls.get(row.u.id);
      if (card === undefined) continue;
      card.hidden = !bucketVisible(roleBucket(row.u), bucket);
    }
    // Controller ruling (T9): a filter change can hide the card the roving
    // tab stop was on, and a stop Tab can no longer reach is worse than one
    // on the wrong unit -- every tab change resets it.
    syncCards();
  }

  function syncCards(): void {
    const visible = [...cardEls.values()].filter((c) => !c.hidden);
    const selectedCard = cardEls.get(selectedId);
    const stop = selectedCard !== undefined && !selectedCard.hidden ? selectedCard : (visible[0] ?? null);
    for (const [id, card] of cardEls) {
      card.setAttribute('aria-selected', id === selectedId ? 'true' : 'false');
      card.tabIndex = card === stop ? 0 : -1;
    }
  }

  // --- the bay and the board ------------------------------------------------

  // The accordion's own state: which track the player last pointed at, by
  // mouse or by keyboard (fix round 1, §2 goal 3). Fix round 2, issue 2's
  // ruling made this SET-ONLY: nothing in this screen ever nulls it except
  // picking a different unit (the card click and card-arrow handlers below).
  // Leaving a track's head, or blurring out of it, asks for nothing -- the
  // last track pointed at stays expanded through anything short of pointing
  // at a different one, which is also what makes a keyboard purchase safe
  // (`renderBay`'s own `board.replaceChildren()` blurs the focused rung, but
  // with no `focusout` listener anywhere on the accordion, that blur has
  // nothing to clear). Persists ACROSS a `renderBay()` call on purpose -- a
  // purchase rebuilds the board's DOM but the track just bought into must
  // stay the one expanded, so focus can land back on its own next Buy.
  let activeTrack: string | null = null;

  /** True only while `answer()` is putting focus back after a redraw (M2).
   *  That `.focus()` is programmatic: the rung it lands on fires `focusin`,
   *  which previews ITS tier -- the next one -- so a mouse purchase left the
   *  panel reading "new → next" while the bars grew. The panel must show
   *  the purchase that just landed; a player who then points at a rung, or
   *  Tabs, previews as before. */
  let restoringFocus = false;

  /** Sets `data-expanded` on every track wrapper the board currently holds,
   *  off `expandedTrack`'s own decision. Reads each track's `data-state`
   *  (set by `trackEl` itself) rather than recomputing `trackSummary`, so
   *  this never has its own opinion about what "maxed" means. */
  function applyExpansion(): void {
    const wraps = [...board.querySelectorAll<HTMLElement>('.rl-garage__track')];
    const order = wraps.map((w) => w.dataset.track ?? '');
    const maxed = new Set(wraps.filter((w) => w.dataset.state === 'maxed').map((w) => w.dataset.track ?? ''));
    const expanded = expandedTrack(order, maxed, activeTrack);
    for (const w of wraps) {
      const open = w.dataset.track === expanded;
      w.dataset.expanded = open ? '1' : '0';
      // The head's own disclosure state (I1), said the same way the CSS reads it.
      w.querySelector('.rl-garage__track-head')?.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  /** The bay's live model, kept ACROSS `renderBay` calls for the same unit:
   *  a purchase rebuilds the bay around the unit it already shows, and the
   *  model moves into the new plate with its context, its angle and its
   *  idle clock intact. A different unit gets a new one, and the old one
   *  gives its WebGL context back first. */
  let bayModel: GarageModelHandle | null = null;
  const dropModel = (): void => {
    bayModel?.dispose();
    bayModel = null;
  };
  /** The bay's model wears the account's tiers as they now stand (GH-238,
   *  GH-826). Asked for EVERY unit: whether a model has parts to bolt on is the
   *  door's to know, from the kit its GLB declares (a vehicle's kit nodes, a
   *  team's packed `kit_*` nodes), and it does nothing for a GLB with none and
   *  for tiers that draw what is already shown. A hand-kept list of kitted
   *  types here would be a second source that goes stale with the next team. */
  const syncKit = (): void => {
    if (bayModel === null) return;
    const id = bayModel.unitId;
    const u = rows.find((r) => r.u.id === id)?.u;
    if (u === undefined) return;
    // A rebuild that throws (a kit contract error on a GLB) must not cut the
    // purchase short: the door keeps the figure it was showing.
    try {
      bayModel.setKit(ownedTiers(u, state.owned));
    } catch (err) {
      console.warn(`garage model: ${id}'s kit could not be re-merged -- keeping the figure on show`, err);
    }
  };

  /** GH-1384: the fork deps for (unit, track), or nothing: only a (unit, track) in `branched`. */
  /** GH-1384: per `unitId.track`, how the last Switch or Return ended when it did not happen. */
  const legacyFaults = new Map<string, LegacyFault>();
  /** GH-1384: the track whose Switch or Return was just pressed. What its card says is brought into view on each redraw up to
   *  and including the one that draws the answer; a later redraw leaves the player's own scroll alone. */
  let pressed: { readonly track: string; answered: boolean } | null = null;
  function showSaid(): void {
    if (pressed === null) return;
    // Optional call: jsdom has no `scrollIntoView`.
    board.querySelector<HTMLElement>(`.rl-garage__track[data-track="${pressed.track}"] .rl-garage__fork-legacy-said`)?.scrollIntoView?.({ block: 'nearest' });
    if (pressed.answered) pressed = null;
  }
  function forkFor(unitId: string, track: string): { fork?: ForkDeps } {
    const b = branched[unitId]?.[track];
    if (b === undefined) return {};
    const onLegacy = opts.onLegacy;
    const key = `${unitId}.${track}`;
    // An unknown outcome is read from the caller each time, and only while the offer is still drawn: once any answer shows the
    // move's result, the card says nothing about it.
    const unknown = opts.legacyUnconfirmed?.().has(key) === true && state.legacy?.[unitId]?.[track] !== undefined;
    const fault = unknown ? 'unknown' : legacyFaults.get(key);
    const note = (s: GarageState | void): GarageState | void => {
      if (typeof s === 'object' && s.fault !== undefined && s.fault !== 'unknown') legacyFaults.set(key, s.fault);
      if (pressed !== null) pressed.answered = true;
      return s;
    };
    const fork: ForkDeps = {
      tier: b.tier,
      pick: picksOf(unitId)[track],
      kept: b.keeps === true,
      confirm: askConfirm,
      legacy: onLegacy === undefined ? null : (state.legacy?.[unitId]?.[track] ?? null),
      // A Switch or Return is always a server call for a member, so it waits on `net()`, whoever holds the credits.
      ...(opts.gate === undefined ? {} : { block: creditBlock(unitId, track, pendingSet(), frozen(), opts.gate.net(), opts.gate.pendingCredits?.()) }),
      ...(fault === undefined ? {} : { fault }),
      ...(onLegacy === undefined
        ? {}
        : {
            onLegacy: (action: 'switch' | 'return', pick?: BranchPick) => {
              legacyFaults.delete(key);
              pressed = { track, answered: false };
              const next = pick === undefined ? onLegacy(unitId, track, action) : onLegacy(unitId, track, action, pick);
              answer(isPromise<GarageState | void>(next) ? next.then(note) : note(next), `rung:${track}:${b.tier}`);
            },
          }),
    };
    return { fork };
  }

  /** GH-1384: the one notice naming every (unit, track) whose old Tier 3 became a choice, while its
   *  marker stands (Switch or Return clears it). Drawn only beside `onLegacy`, and only when one stands. */
  let notice: HTMLElement | null = null;
  function renderNotice(): void {
    notice?.remove();
    notice = null;
    if (opts.onLegacy === undefined) return;
    const items: string[] = [];
    let chosen = false; // some item counts as a pick already (switch or return)
    let kept = false; // some item is still whole (the lead, 27 Dec 2026)
    for (const u of state.units) {
      for (const track of Object.keys(state.legacy?.[u.id] ?? {})) {
        const pick = picksOf(u.id)[track];
        const whole = pick === undefined && branched[u.id]?.[track]?.keeps === true;
        if ((pick === undefined && !whole) || u.upgrades?.[track] === undefined) continue;
        const merged: UpgradableUnit = { ...opts.baseOf(u.id), id: u.id, upgrades: u.upgrades };
        const key = `garage.track.${track}`;
        const label = t(key);
        const args = { name: u.name, track: label === key ? track.replace(/_/g, ' ') : label };
        if (pick === undefined) {
          kept = true;
          items.push(t('garage.branch.kept.notice.item', args));
        } else {
          chosen = true;
          items.push(t('garage.branch.notice.item', { ...args, branch: branchName(merged, track, pick) }));
        }
      }
    }
    if (items.length === 0) return;
    const n = el('div', 'rl-garage__branch-notice');
    n.setAttribute('role', 'status');
    n.appendChild(el('div', 'rl-garage__branch-notice-title', t('garage.branch.notice.title')));
    const list = el('ul', 'rl-garage__branch-notice-list');
    for (const text of items) list.appendChild(el('li', '', text));
    n.appendChild(list);
    if (chosen) n.appendChild(el('div', 'rl-garage__branch-notice-hint', t('garage.branch.notice.hint')));
    if (kept) n.appendChild(el('div', 'rl-garage__branch-notice-hint', t('garage.branch.kept.notice.hint')));
    notice = n;
    wrap.insertBefore(n, body);
  }

  function renderBay(): void {
    bay.replaceChildren();
    board.replaceChildren();
    panel = null;
    const row = rows.find((r) => r.u.id === selectedId);
    if (row === undefined) {
      dropModel();
      return;
    }
    const { u } = row;
    // F7: zero credits, and only zero -- five is still an account with a
    // future, and no account at all (this screen's own "as before" reading)
    // says nothing here either. Prepended to the board, ahead of every track,
    // since it is the one thing on this screen that answers "why can't I buy
    // anything" before a player goes looking for a reason on a rung.
    if (state.credits === 0) {
      board.appendChild(el('div', 'rl-garage__empty', t('garage.empty.credits')));
    }
    const base = opts.baseOf(u.id);
    // The board draws the tracks the CALLER declared on the unit
    // (`BrigadeUnit.upgrades`, the option that already existed) and reads its
    // numbers off `baseOf`'s JSON — merged into one object so a rung's
    // benefit lines are computed from exactly the tiers the rung was drawn
    // from, and the two can never disagree about a track's length.
    const upgradable: UpgradableUnit = { ...base, id: u.id, upgrades: u.upgrades };
    const tiers = ownedTiers(u, state.owned);
    // The panel shows the unit AS IT STANDS — base plus what has been bought —
    // so the next rung's `before` is the number already on screen.
    //
    // Guarded, and this is the one place in the screen that swallows a throw:
    // `applyUpgrades` refuses a patch path the unit does not itself declare
    // (a schema violation upstream, or a `baseOf` that handed back a bare
    // `{ id }` for an id it does not know). That is a real fault and it says
    // so in the console — but a garage that cannot draw is worse than one
    // drawing base numbers, and this screen is reached between missions.
    let asOwned = upgradable;
    try {
      asOwned = applyUpgrades(upgradable, tiers, picksOf(u.id));
    } catch (err) {
      console.warn(`[lions] garage: ${u.id}'s owned tiers do not fit its own JSON:`, err);
    }

    // One reading of "how kitted is this unit" drives both the plate's mark
    // and the credits line below it -- never two arithmetics for one idea.
    // `spent` counts credits PAID, so it reads the earned tiers (GH-1143); absent `earned` reads owned.
    const kit = kitSummary(upgradable, tiers, picksOf(u.id), state.earned === undefined ? tiers : (state.earned[u.id] ?? {}));

    // M3 (lead ruling L2): a locked unit that still OWNS tiers -- one a gate
    // re-locked after it was kitted -- keeps them, dormant; the sim's
    // pre-pass applies them regardless. The board draws them owned and
    // read-only, and this says why nothing on it can be bought. Absent for a
    // locked unit that owns nothing, which has nothing kept to explain.
    if (row.locked && kitSummary(upgradable, tiers, picksOf(u.id)).spent > 0) {
      board.appendChild(el('div', 'rl-garage__kept', t('garage.locked.kitKept')));
    }

    // The plate, zoomed so the UNIT is large rather than the sand. Every plate
    // is the same frame at the same camera zoom, so a rifleman occupies 154 of
    // its 1800 pixels and a Namer 823; drawn at the plate's own scale the
    // rifleman is a speck. `plateFit` turns the measured footprint into a
    // scale factor and the bay's `overflow: hidden` crops the rest. The unit
    // is centred in the plate by construction (the capture frames it), so a
    // centred transform keeps it centred.
    const plate = el('div', 'rl-garage__plate');
    plate.dataset.kit = String(kit.level);
    const picture = opts.plate?.(u.id, kit.level) ?? null;
    if (picture !== null) {
      const img = document.createElement('img');
      img.className = 'rl-garage__plate-img';
      img.src = picture.url;
      img.alt = '';
      const { scale } = plateFit(picture.extent, picture.size);
      // Read back by `brigade.test.ts`, which cannot compute a transform in
      // jsdom -- and worth having on the element regardless, since "how far is
      // this one zoomed" is otherwise only discoverable by measuring pixels.
      plate.dataset.zoom = String(scale);
      img.style.transform = `scale(${scale})`;
      plate.appendChild(img);
    } else {
      plate.dataset.noplate = '1';
      plate.title = t('garage.plate.none', { name: u.name });
      plate.innerHTML = roleBadgeSvg(roleBucket(u), BAY_MARK);
    }
    // The kit mark: a bevelled plate with `kit.level` bars and its own label
    // (`Kit I`/`II`/`III`), drawn only once something on this type has
    // actually been bought -- an unkitted bay is left exactly as it was.
    if (kit.level !== 0) {
      const mark = el('div', 'rl-garage__plate-kit rl-kit-mark');
      mark.innerHTML = kitPlateSvg(48, kit.level);
      mark.appendChild(el('span', 'rl-garage__plate-kit-label', kitLevelLabel(kit.level)));
      plate.appendChild(mark);
    }
    // F7: stamped only when every tier on every track is owned -- level 3
    // (kitLevel's own top third, reached at 7 of 9 tiers) is a DIFFERENT
    // question from "everything is bought" (R-11), and this reads `kit.maxed`
    // rather than the level for exactly that reason.
    if (kit.maxed) {
      plate.appendChild(el('div', 'rl-garage__plate-maxed', t('garage.chip.maxed')));
    }
    bay.appendChild(plate);
    // The model draws over the plate's own picture (GH-316), prepended so the
    // kit mark and the Maxed stamp above stay on top of it.
    if (opts.model) {
      if (bayModel !== null && bayModel.unitId === u.id) {
        bayModel.adopt(plate);
      } else {
        dropModel();
        bayModel = garageModel(
          plate,
          { id: u.id, name: u.name, kitTiers: tiers },
          { ...opts.model, reducedMotion: opts.model.reducedMotion ?? reduced }
        );
      }
    }

    bay.appendChild(el('h2', 'rl-garage__name', u.name));
    bay.appendChild(el('div', 'rl-garage__role', roleLabel(u.role)));
    if (isSpecialForces(u)) bay.appendChild(specialTag('rl-garage__tag'));

    // The stat panel -- base, kit and (while a rung is hovered) preview, all
    // one reading -- sits straight under the name and role, and stays in
    // view for as long as the bay does (it no longer scrolls away inside the
    // board's own aside).
    panel = statPanel(base, asOwned, rosterMax);
    bay.appendChild(panel.el);

    // What this type's kit cost, directly under the numbers it bought.
    // Absent when nothing has been spent -- the same "nothing to say" rule
    // the kit mark above follows.
    if (kit.spent > 0) {
      bay.appendChild(el('div', 'rl-garage__kit-total', t('garage.kit.total', { n: kit.spent })));
    }

    // The blurb is the unit's own JSON — data, in the unit's file, beside its
    // name. Not chrome, and not routed through the catalogue for the same
    // reason a mission's briefing is not.
    const blurb = readBlurb(base);
    if (blurb !== undefined) bay.appendChild(el('p', 'rl-garage__blurb', blurb));

    if (row.locked) {
      bay.appendChild(el('p', 'rl-garage__gate', row.reason));
      if (row.unlock.price !== undefined && state.credits !== undefined && opts.onBuy) {
        const price = row.unlock.price;
        const credits = state.credits;
        const buy = document.createElement('button');
        buy.type = 'button';
        buy.className = 'rl-btn rl-garage__buy';
        buy.textContent = t('garage.buy', { price });
        buy.setAttribute('aria-label', t('garage.buy.aria', { name: u.name, price }));
        buy.dataset.focusKey = 'unit-buy';
        // Short balance: the control stays visible so the price is legible, and disabled so
        // a click cannot reach `buyUnlock`'s refusal path from here.
        // Signed in (GH-1142, §0.39): held while a coin Buy of this unit, a coupon or a reset is in flight.
        const block = creditBlock(u.id, null, pendingSet(), frozen(), opts.gate?.creditNet?.(), opts.gate?.pendingCredits?.());
        buy.disabled = credits < price || block !== null;
        if (block !== null) {
          buy.title = blockText(block);
          buy.dataset.block = block;
        }
        buy.addEventListener('click', () => {
          if (buy.disabled) return;
          buy.disabled = true; // one purchase per render; the answer redraws
          answer(opts.onBuy?.(u.id, price), 'unit-buy', { kind: 'unit', unitId: u.id });
        });
        bay.appendChild(buy);
        if (credits < price) {
          bay.appendChild(el('div', 'rl-garage__short', t('garage.buy.short', { n: price - credits })));
        }
      }
    }

    // --- the tracks ---
    // F7: a locked unit is not in the brigade yet, but its tracks still draw
    // -- read-only, what the type could become once it is unlocked -- rather
    // than nothing at all. Task 7 moved the track's own DOM into
    // `garage-board.ts`'s `trackEl`; this loop's only job now is to hand it
    // the one unit's numbers, the locked flag, and the purchase/preview
    // callbacks -- the Task 3 answer path, unchanged.
    if (u.upgrades) {
      for (const [trackName, track] of Object.entries(u.upgrades)) {
        const owned = tiers[trackName] ?? 0;
        // The control (Buy or "maxed") renders only when the caller supplied
        // both a balance and a purchase callback -- without them, this is a
        // read-only view of what a track offers and what has been bought.
        const buy: TrackDeps['buy'] =
          state.credits !== undefined && opts.onBuyUpgrade
            ? {
                credits: state.credits,
                block: creditBlock(u.id, trackName, pendingSet(), frozen(), opts.gate?.creditNet?.(), opts.gate?.pendingCredits?.()),
                // R3 with R0.1: the Buy's tier and price are the run `creditAsk` states, off the
                // account's earned tier and the single-player tier, never the rung's own price.
                ask: creditAsk(
                  track.tiers.map((x) => x.price),
                  Math.min(state.earned === undefined ? owned : (state.earned[u.id]?.[trackName] ?? 0), track.tiers.length),
                  owned
                ),
                onBuy: (tier, price, asked, pick) => {
                  // GH-1384: a fork card's Choose names its branch; every other rung asks as it always has.
                  const next =
                    pick === undefined ? opts.onBuyUpgrade?.(u.id, trackName, tier, price) : opts.onBuyUpgrade?.(u.id, trackName, tier, price, pick);
                  answer(next, asked, {
                    kind: 'upgrade',
                    unitId: u.id,
                    track: trackName,
                    tier,
                  });
                },
              }
            : undefined;
        board.appendChild(
          trackEl(trackName, track, {
            unit: upgradable,
            unitId: u.id,
            unitName: u.name,
            owned,
            earned: Math.min(state.earned === undefined ? owned : (state.earned[u.id]?.[trackName] ?? 0), owned),
            buy,
            locked: row.locked,
            closeup: opts.closeup?.(u.id, trackName) ?? null,
            ...forkFor(u.id, trackName),
            // Held off while `answer()` puts focus back (M2): the rung it
            // lands on is the NEXT tier's, and its `focusin` would paint that
            // tier's preview over the purchase that just landed.
            preview: (d) => {
              if (!restoringFocus) panel?.preview(d);
            },
            onActivate: () => {
              activeTrack = trackName;
              applyExpansion();
            },
          })
        );
      }
      // The accordion's own first paint for this unit (fix round 1): decides
      // off whatever `activeTrack` already is -- null for a freshly picked
      // unit, carried over from before a purchase's redraw otherwise.
      applyExpansion();
    }
    // A new panel carries no ghost: put back whatever is being compared (a
    // purchase's redraw with Shift still down), or -- a new unit picked
    // while Shift is held over it -- clear what was.
    syncCompare(true);
  }

  syncTabs();
  renderBay();
  renderNotice();

  // --- footer ---------------------------------------------------------------
  // The one footer row (`foot.ts`, GH-498): the way back first, at the rail's
  // edge, and the reset alone at the board's far edge -- a destructive control
  // set apart from navigation, never a sibling of it.
  const foot = screenFoot();
  foot.start.append(footBack(t('nav.campaignMap'), routes.campaign()), footLink(t('nav.menu'), routes.menu()));
  // Built once, like the wallet: the reset survives a purchase, and its own
  // answer puts it back to its first label rather than replacing it.
  let reset: HTMLButtonElement | null = null;
  let keep: HTMLButtonElement | null = null;
  let armed = false;
  /** The reset control as it stands before its first click: unarmed, live,
   *  first label, and no way out showing because there is nothing to back out
   *  of. Run by every answer, which is what makes the two-click confirmation
   *  start over after a reset that was answered in place. */
  function resetUi(): void {
    if (reset === null) return;
    armed = false;
    reset.disabled = serverWhy() !== null;
    reset.textContent = t('garage.reset.button');
    delete reset.dataset.confirm;
    if (keep !== null) keep.hidden = true;
  }
  if (state.credits !== undefined && opts.onReset) {
    // The way out of an armed reset: shown only between the two clicks, it
    // puts the control back as it was and hands focus back to it.
    const escape = document.createElement('button');
    escape.type = 'button';
    escape.className = 'rl-btn rl-garage__keep';
    escape.textContent = t('garage.reset.keep');
    keep = escape;
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'rl-btn rl-btn--danger rl-garage__reset';
    control.dataset.focusKey = 'reset';
    reset = control;
    resetUi();
    escape.addEventListener('click', () => {
      resetUi();
      control.focus({ preventScroll: true });
    });
    control.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        control.textContent = t('garage.reset.confirm');
        control.dataset.confirm = '1';
        escape.hidden = false;
        return;
      }
      // Disabled BEFORE the handler runs, so the second click is provably the
      // last one this control can fire until the caller answers: a caller
      // that answers nothing leaves it disabled, and a control that says
      // "cannot be undone" must not be able to fire twice on one ask.
      control.disabled = true;
      escape.hidden = true;
      const out = opts.onReset?.();
      if (!isPromise<GarageState | void>(out)) {
        answer(out, 'reset');
        return;
      }
      // Signed in, the reset is the server's (reset-free): frozen until it answers, then the account as it now stands.
      serverBusy = true;
      refreshControls();
      void out.then(
        (r) => {
          serverBusy = false;
          if (gone) return;
          if (r === undefined) refreshControls();
          else answer(r, 'reset');
        },
        (err: unknown) => {
          console.error('the reset failed:', err);
          serverBusy = false;
          if (gone) return;
          resetUi();
          refreshControls();
        }
      );
    });
    foot.end.append(escape, control);
  }
  wrap.appendChild(foot.el);

  /** The redeem form and the reset, off while a server op is in flight or the outbox / connection is not ready. */
  function syncServerControls(): void {
    const why = serverWhy();
    if (redeemControls !== null) {
      redeemControls.input.disabled = why !== null;
      redeemControls.go.disabled = why !== null;
      if (why === null) redeemControls.go.removeAttribute('title');
      else redeemControls.go.title = why;
    }
    if (reset !== null && !armed) {
      reset.disabled = why !== null;
      if (why === null) reset.removeAttribute('title');
      else reset.title = why;
    }
  }
  syncServerControls();
  const unsubscribe = opts.gate?.subscribe?.(() => refreshControls());

  /** The caller's answer to a purchase or a reset: the account as the store
   *  holds it now (R-3). Redraws around it -- same screen node, same tab,
   *  same unit, same scroll -- and puts focus where `restoreFocus` says.
   *
   *  A keyboard purchase used to strand focus here: `renderBay`'s own
   *  `board.replaceChildren()` blurs the just-focused rung, and on the old
   *  hover/focus-tracked accordion that blur's `focusout` nulled the active
   *  track, collapsing the very one just bought into before this function's
   *  own `applyExpansion` (inside `renderBay`) ever ran. Fix round 2, issue
   *  2 closed that at the source instead of patching it here: `activeTrack`
   *  is SET-ONLY now (no `focusout`/`mouseleave` listener exists anywhere on
   *  the accordion to clear it), so it survives a purchase's redraw
   *  unchanged and needs no re-assertion after the fact.
   *
   *  `ask` is what a Buy asked for (a reset asks for nothing). When the
   *  caller says THIS ask is the one the store made (`next.landed`, M1), the
   *  purchase is an event (§3.5): `celebrate` below. The figures it animates
   *  FROM are read here, before the redraw replaces them. */
  function answer(next: GarageState | void | Promise<GarageState | void>, asked: string | null, ask?: PurchaseAsk): void {
    if (isPromise<GarageState | void>(next)) {
      // GH-1680 C4: a member's credit Buy is a server call (`credits/spend`). The button disabled itself on the click, and
      // the gate's `pendingCredits` holds it drawn pending through any redraw meanwhile; the answer redraws as a sync one.
      void next.then(
        (r) => {
          if (!gone) answer(r, asked, ask);
        },
        (err: unknown) => {
          console.error('the credit purchase failed:', err);
          if (!gone) refreshControls();
        }
      );
      return;
    }
    if (next === undefined) return; // a caller that answers nothing: as before
    // The stat panel scrolls in place too (T9) and `renderBay` rebuilds it,
    // so its offset is carried over like the three scrollers that outlive
    // the redraw (M4) -- otherwise a purchase snapped it back to the top.
    const scroll = {
      rail: cards.scrollTop,
      bay: bay.scrollTop,
      board: board.scrollTop,
      stats: panel?.el.scrollTop ?? 0,
    };
    // The figure ON SCREEN, not `state.credits`: a second purchase landing
    // mid-count carries on down from where the eye is rather than jumping
    // back up to the last true balance.
    const shown = walletN !== null ? Number(walletN.textContent) : Number.NaN;
    const fromCredits = Number.isFinite(shown) ? shown : state.credits;
    const fromBars = barWidths();
    // Whatever answers -- a refusal, a reset, or the next purchase -- the
    // count in flight stops here: its target is the OLD answer, and it would
    // otherwise keep writing over the figure `renderWallet` is about to set.
    cancelAnimationFrame(countRaf);
    countRaf = 0;
    state = next;
    rows = classify();
    selectedId = retainSelection(selectedId, rows.map((r) => r.u.id));
    renderWallet();
    renderCards();
    syncTabs();
    renderBay();
    renderNotice();
    resetUi();
    // Children replaced under a scroller clamp its offset to the new height
    // for a frame; put it back after the content is whole again.
    cards.scrollTop = scroll.rail;
    bay.scrollTop = scroll.bay;
    board.scrollTop = scroll.board;
    if (panel !== null) panel.el.scrollTop = scroll.stats;
    // Only controls a player can actually SEE are candidates (`isRendered`).
    const keys = [...wrap.querySelectorAll<HTMLElement>('[data-focus-key]')].filter(isRendered);
    // Nothing closer is left when the unit's own card is filtered out (the
    // bay keeps a unit the tab has hidden): the tab the player is on is the
    // nearest visible control to where they were.
    const want =
      restoreFocus(asked, keys.map((e) => e.dataset.focusKey ?? ''), selectedId) ??
      (asked !== null ? `tab:${bucket}` : null);
    restoringFocus = true;
    try {
      keys.find((e) => e.dataset.focusKey === want)?.focus({ preventScroll: true });
    } finally {
      restoringFocus = false;
    }
    if (ask !== undefined && next.landed === true) celebrate(ask, fromCredits, fromBars);
    // A reset, or a refusal answering with a state another tab moved on:
    // the model follows the account, silently.
    else syncKit();
    // Last, after the scroll offsets are back: the answer's line may be below the fold.
    showSaid();
  }

  /** Each stat row's base and kit widths, by path, as the panel draws them
   *  now -- the "old" a purchase's bars grow from. */
  function barWidths(): BarWidths {
    const out = new Map<string, { fill: string; kit: string }>();
    for (const row of bay.querySelectorAll<HTMLElement>('.rl-garage__stat[data-path]')) {
      const fill = row.querySelector<HTMLElement>('.rl-garage__stat-fill');
      const kit = row.querySelector<HTMLElement>('.rl-garage__stat-kit');
      if (fill === null || kit === null) continue;
      out.set(row.dataset.path ?? '', { fill: fill.style.width, kit: kit.style.width });
    }
    return out;
  }

  /** A purchase the store made, made to feel like one (§3.5): the cue, the
   *  wallet counted down, the rung and its pip swept into the kit colour, the
   *  plate's mark stamped (on EVERY purchase, level change or not), the bars
   *  grown old -> new, and for a unit the plate's hatch lifted under an
   *  ENLISTED stamp. Runs after the redraw, on the nodes it left behind.
   *
   *  Reduced motion: the count and the bars STEP -- they are movement and
   *  nothing else. The stamps and the sweep still go on as classes, because
   *  the sheet's own global reduced-motion rules (`theme.css`, both the media
   *  query and `data-motion='reduce'`, the same two checks `reduced()` makes)
   *  already collapse their durations to 1 ms, and what is left is the
   *  colour, which reports. */
  function celebrate(ask: PurchaseAsk, fromCredits: number | undefined, fromBars: BarWidths): void {
    opts.onCue?.(cueFor(ask));
    // The part appears WITH the sound (kitted vehicles spec §8): the re-merge
    // and its one frame happen in the same task as the cue.
    syncKit();
    spend();
    countWallet(fromCredits, state.credits);
    pulse(bay.querySelector('.rl-garage__plate-kit'), 'rl-garage__plate-kit--stamp', STAMP_MS);
    if (ask.kind === 'upgrade') {
      const track = `[data-track="${ask.track}"]`;
      const rung = board.querySelector(`.rl-garage__track${track} .rl-garage__rung[data-tier="${ask.tier}"]`);
      pulse(rung, 'rl-garage__rung--stamp', STAMP_MS);
      const pips = cardEls.get(ask.unitId)?.querySelectorAll(`.rl-kit-pips__col${track} .rl-kit-pips__pip`);
      pulse(pips?.[ask.tier - 1] ?? null, 'rl-kit-pips__pip--new', STAMP_MS);
    } else {
      const plate = bay.querySelector('.rl-garage__plate');
      if (plate instanceof HTMLElement) {
        const stamp = el('div', 'rl-garage__stamp', t('garage.plate.enlisted'));
        plate.appendChild(stamp);
        pulse(plate, 'rl-garage__plate--enlisted', ENLIST_MS);
        clearStamp(stamp);
      }
    }
    growBars(fromBars);
  }

  /** The ENLISTED stamp belongs to the purchase's beat, not to the plate
   *  (final review M7): it used to stay until the next `renderBay`, so it was
   *  there after a purchase and gone once the same unit was re-selected.
   *  With motion it fades over `STAMP_OUT_MS` once the hatch's lift is done;
   *  under reduced motion there is no fade to watch, so it simply goes at
   *  the same moment. Both timers are the disposer's to clear. */
  function clearStamp(stamp: HTMLElement): void {
    if (reduced()) {
      timers.push(window.setTimeout(() => stamp.remove(), ENLIST_MS));
      return;
    }
    timers.push(
      window.setTimeout(() => {
        stamp.classList.add('rl-garage__stamp--out');
        timers.push(window.setTimeout(() => stamp.remove(), STAMP_OUT_MS));
      }, ENLIST_MS)
    );
  }

  /** The bars, old -> new over `BAR_GROW_MS`. The width transition exists ONLY
   *  under `rl-garage__stats--grow` (theme.css), so picking another unit --
   *  which rebuilds the panel at its own widths -- never animates. Order is
   *  the whole trick: old widths written and laid out first, THEN the class,
   *  THEN the new widths, so the transition's start is the old figure. A
   *  frame lost anywhere in the middle still ends on the new widths, which
   *  are written here synchronously; the class coming off early only cuts
   *  the tween short. */
  function growBars(fromBars: BarWidths): void {
    if (reduced() || panel === null) return;
    const rows: { fill: HTMLElement; kit: HTMLElement; to: { fill: string; kit: string } }[] = [];
    for (const row of panel.el.querySelectorAll<HTMLElement>('.rl-garage__stat[data-path]')) {
      const from = fromBars.get(row.dataset.path ?? '');
      const fill = row.querySelector<HTMLElement>('.rl-garage__stat-fill');
      const kit = row.querySelector<HTMLElement>('.rl-garage__stat-kit');
      if (from === undefined || fill === null || kit === null) continue;
      rows.push({ fill, kit, to: { fill: fill.style.width, kit: kit.style.width } });
      fill.style.width = from.fill;
      kit.style.width = from.kit;
    }
    if (rows.length === 0) return;
    void panel.el.offsetWidth;
    pulse(panel.el, 'rl-garage__stats--grow', BAR_GROW_MS);
    for (const r of rows) {
      r.fill.style.width = r.to.fill;
      r.kit.style.width = r.to.kit;
    }
  }

  /** The wallet's figure from `from` down to `to` over `WALLET_COUNT_MS`.
   *  `data-value` already holds the true balance (`renderWallet`), so only the
   *  TEXT counts. The clock starts on the FIRST FRAME's own timestamp, never
   *  `performance.now()` -- the two are not the same clock in a harness that
   *  fakes one and not the other -- and `requestAnimationFrame` is the bare
   *  global, looked up at call time: a reference captured at module load
   *  would miss both a test's fake and a frame-loop freeze. */
  function countWallet(from: number | undefined, to: number | undefined): void {
    cancelAnimationFrame(countRaf);
    countRaf = 0;
    if (walletN === null || to === undefined) return;
    const figure = walletN;
    if (from === undefined || from === to || reduced()) {
      figure.textContent = String(to);
      return;
    }
    figure.textContent = String(from);
    let start: number | null = null;
    const step = (now: number): void => {
      start ??= now;
      const v = countAt(from, to, now - start, WALLET_COUNT_MS);
      figure.textContent = String(v);
      countRaf = v === to ? 0 : requestAnimationFrame(step);
    };
    countRaf = requestAnimationFrame(step);
  }

  if (opts.stores !== undefined) setView(opts.stores.open === true ? 'stores' : 'brigade');
  host.appendChild(wrap);
  // GH-1384: a Switch or Return left without a known outcome is read again as the screen opens.
  const confirming = opts.confirmLegacy?.();
  if (confirming !== undefined) answer(confirming, null);
  // Leaving mid-purchase stops the count's frame and every flash's timeout
  // BEFORE the node goes, so nothing this screen started writes to it after.
  return () => {
    gone = true;
    forkDialog?.close();
    forkDialog = null;
    unsubscribe?.();
    window.removeEventListener('keydown', onShiftDown);
    window.removeEventListener('keyup', onShiftUp);
    window.removeEventListener('blur', onBlur);
    cancelAnimationFrame(countRaf);
    for (const id of timers) window.clearTimeout(id);
    dropModel();
    storesDispose?.();
    storesDispose = null;
    wrap.remove();
  };
}

/** The unit's own one-line description, when its JSON carries one.
 *  `UpgradableUnit` describes only what `applyUpgrades` needs, so this reads
 *  the field structurally rather than widening that type with a display
 *  field the data package has no use for. */
function readBlurb(unit: UpgradableUnit): string | undefined {
  const v = localizedUnit(unit as unknown as { id: string; blurb?: string }).blurb;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
