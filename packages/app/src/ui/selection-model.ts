// The selection cluster's arithmetic, with no DOM and no sim in it.
//
// Two questions, both of which the HUD used to answer inline and both of which
// have a wrong answer that looks right:
//
//   1. What does a mixed selection say? One chip per unit TYPE, with the
//      group's aggregate health and one line of condition. Grouping by type is
//      what makes a 40-unit selection readable at all, and the aggregate is
//      what stops "Rifle Squad x8" from reporting one squad's health as the
//      whole group's.
//
//   2. Which orders can this selection give, and which of those would do
//      nothing if given right now? Those are two different facts and the spec
//      draws them differently -- absent versus 45% -- because "this unit
//      cannot unload" and "this transport is empty" are different things to
//      tell a player. Collapsing them loses the second one entirely.
//
// The inputs are structural (plain fields, not a Sim), so a test can describe a
// selection instead of building a world, and so this file takes no live `Sim` --
// invariant 4: the HUD renders what the sim reports and mutates
// nothing. (It does import `./formation-model` for the chip's formation line: a pure module whose
// only sim contact is the compiled formation shapes.)

import { t } from '../i18n/t';
import type { RoleBucket } from './role';
import { combatBand, vehicleDamage } from './combat-state';
import { formationChip, type FormationChipCounts, type FormationId } from './formation-model';

/** The seven verbs the order row offers (patrol since the Lane A mock). Named rather than positional so the
 *  armed state, the dispatch table and the tests all say the same word. */
export type OrderId = 'attackMove' | 'move' | 'patrol' | 'halt' | 'smoke' | 'load' | 'unload';

export interface OrderSpec {
  /** Also the key the mark is drawn by: `symbolSvg(id)` (S3e, the G1 sheet)
   *  and `ORDER_SIGHT[id].family` for its colour -- one id, no second field
   *  that could name a different picture. */
  id: OrderId;
  /** A catalogue KEY, not the label text -- the same lesson `input/keymap.ts`'s
   *  `ActionSpec.label` follows (that file's own header comment has the
   *  full reasoning). `hud.ts`'s `renderOrders` calls `t()` on this at
   *  render time, which is what lets this table stay static data. */
  label: string;
  /** The key that does the same thing, shown dim beside the label. Since
   *  Task 5 this is an `input/keymap.ts` ACTION id (`'halt'`, `'smoke'`,
   *  `'load'`, `'unload'`), not a letter — the HUD resolves it to a label
   *  through `HudDeps.keyFor`, which is what lets a rebind change the button
   *  along with the key. `attackMove` is the one exception: it keeps the
   *  literal `'RMB'`, which is not an action id and `keyFor` passes through
   *  unchanged (see its own comment below for why it is not bound to a key
   *  at all). Empty for an order the keyboard does not bind. */
  key: string;
}

/**
 * The row, in the spec's order.
 *
 * `attackMove`'s key is the literal `'RMB'`, not an `input/keymap.ts` ACTION
 * id — there is no `attackMove` action, and `rebindable` does not apply to
 * it — and that is a deliberate and reversible decision rather than an
 * oversight. `a` is bound to pan the camera left (`main.ts`, the rAF loop's
 * `keys.has('panLeft')`), and with no edge-scroll and no drag-pan in the
 * game, WASD and the arrows are the only two ways to move the camera at all.
 * Binding `a` here would pan the map a couple of tiles on every arm; taking
 * `a` off the pan set would leave `w`, `s` and `d` panning around a hole.
 * Both are worse than a label naming the gesture that actually exists — and
 * a button whose printed key does something else is exactly the drift this
 * row is built to make impossible. Moving the camera off WASD would make `A`
 * available and is a controls decision, not a HUD one.
 */
export const ORDERS: readonly OrderSpec[] = [
  { id: 'attackMove', label: 'order.attackMove', key: 'RMB' },
  // L1 reopened: the plain move, armed from the row or by its key. It has an
  // action id, unlike attack-move, so a rebind repaints the button.
  { id: 'move', label: 'order.move', key: 'move' },
  // Lane A mock (Q6): the patrol, armed from the row or by its key, between Move and Halt.
  { id: 'patrol', label: 'order.patrol', key: 'patrol' },
  { id: 'halt', label: 'order.halt', key: 'halt' },
  { id: 'smoke', label: 'order.smoke', key: 'smoke' },
  { id: 'load', label: 'order.load', key: 'load' },
  { id: 'unload', label: 'order.unload', key: 'unload' },
];

/**
 * What the selection is made of, as counts.
 *
 * Counts and not ids because nothing here needs to name a unit: every rule is
 * "is there at least one of these". Building this is the HUD's one job that
 * touches the sim, and it is a single pass.
 */
export interface SelectionFacts {
  /** Living, own-side units selected. Zero hides the row entirely. */
  count: number;
  /** How many are moving or still hold a waypoint — what a halt would stop. */
  underway: number;
  /** How many carry smoke. */
  smokers: number;
  /** How many are transports (any seats at all: Unload's question). */
  carriers: number;
  /** Seats across those transports. */
  slots: number;
  /** Passengers currently in them. */
  aboard: number;
  /** GH-2201: how many of those transports a rider can be loaded into (`isMountCarrier`: not one that
   *  carries only the wounded, the medevac or the ambulance). Load's question, as the `g` key asks it. */
  mountCarriers: number;
  /** Seats across those mount carriers. */
  mountSlots: number;
  /** Passengers currently in them. */
  mountAboard: number;
  /** How many selected units could board a transport. */
  riders: number;
}

export interface OrderView extends OrderSpec {
  /** Lime: this is the armed order, and the next click on the map spends it. */
  armed: boolean;
  /**
   * The selection can give this order, but giving it right now would issue no
   * command — an empty transport asked to unload, a transport with no infantry
   * selected asked to load, a force standing still asked to halt.
   */
  inert: boolean;
  /**
   * Why it is inert: a catalogue key for the line naming the missing thing
   * ("{label} — no one is aboard"). Present exactly when `inert` is, and read
   * from the same `SelectionFacts` counts the rule itself reads, so the reason
   * cannot disagree with the dimming (K-09).
   */
  inertReason?: string;
  /** `0/8` beside Load, for a selection holding transports. */
  capacity?: string;
}

/**
 * Which orders to show, and which of them are inert.
 *
 * SHOWN is a question about the units: can anything in this selection perform
 * this verb at all. INERT is a question about the moment: asked right now,
 * would the order produce a command.
 *
 * For the three verbs `input/intents.ts` resolves, inert is defined as
 * "`resolveKeyVerb` would return no intents", which is why the load rule reads
 * `riders === 0` and not `aboard >= slots`: `sortMount` does not check capacity
 * either, so a full transport still issues a load command that the sim then
 * declines. Mirroring the resolver rather than second-guessing it is the whole
 * point — the row must promise exactly what the key delivers.
 *
 * `halt` is the exception and is judged here, because the `h` key dispatches a
 * halt directly with no resolver in front of it. Nothing moving and no
 * waypoints queued means a halt changes nothing.
 */
export function orderRow(facts: SelectionFacts, armed: OrderId | null): OrderView[] {
  if (facts.count === 0) return [];
  const rows: OrderView[] = [];
  for (const spec of ORDERS) {
    let shown = false;
    let inert = false;
    let inertReason: string | undefined;
    let capacity: string | undefined;
    switch (spec.id) {
      case 'attackMove':
      case 'move':
      case 'patrol':
        // Anything alive can be sent somewhere.
        shown = true;
        break;
      case 'halt':
        shown = true;
        inert = facts.underway === 0;
        inertReason = 'hud.order.inert.halt';
        break;
      case 'smoke':
        shown = facts.smokers > 0;
        break;
      case 'load':
        // GH-2201: a wounded-only carrier is not one the key loads, so it neither shows Load nor counts in it.
        shown = facts.mountCarriers > 0;
        inert = facts.riders === 0;
        inertReason = 'hud.order.inert.load';
        capacity = `${facts.mountAboard}/${facts.mountSlots}`;
        break;
      case 'unload':
        shown = facts.carriers > 0;
        inert = facts.aboard === 0;
        inertReason = 'hud.order.inert.unload';
        break;
    }
    if (!shown) continue;
    rows.push({
      ...spec,
      armed: armed === spec.id,
      inert,
      ...(inert && inertReason !== undefined ? { inertReason } : {}),
      ...(capacity !== undefined ? { capacity } : {}),
    });
  }
  return rows;
}

/**
 * The Breach button (GH-3031 slice 4), which sits at the end of the order row and is NOT one of `ORDERS`: every id
 * there has a drawn mark (`order-sight.ts` holds that at compile time), and the breach has none yet. It is drawn as
 * its word alone until a mark is approved.
 */
export interface BreachButtonFacts {
  /** This boot offers the breach at all (today: a Free play with `&breach`; no shipped mission does). */
  offered: boolean;
  /** The room takes a breach (`breachOpenIn`): false in a versus room. */
  open: boolean;
  /** Living own selected units with the `breach` ability. */
  breachers: number;
  /** The button is armed and the next click on the map spends it. */
  armed: boolean;
}

export interface BreachButtonView {
  armed: boolean;
  inert: boolean;
  /** Why it is inert, as a catalogue key. Present exactly when `inert` is. */
  inertReason?: string;
}

/**
 * Whether the Breach button shows, and how. SHOWN is about the units (somebody selected can breach) and the boot
 * (the breach is on offer); INERT is the room being closed to it, with the line that says so. Like the order row, an
 * inert button is not disabled: its handler prints the same line.
 */
export function breachButton(f: BreachButtonFacts): BreachButtonView | null {
  if (!f.offered || f.breachers === 0) return null;
  if (!f.open) return { armed: false, inert: true, inertReason: 'intent.breach.closed' };
  return { armed: f.armed, inert: false };
}

/** One selected unit, as the chip row needs it. Structural for the same reason
 *  SelectionFacts is. */
export interface UnitFacts {
  typeId: string;
  name: string;
  bucket: RoleBucket;
  hp: number;
  hpMax: number;
  routed: boolean;
  pinned: boolean;
  moving: boolean;
  /** Pass C2/C4 (D5): suppression (0..2), and the two component kills.
   *  Optional, so a caller with no combat facts reads healthy. */
  suppression?: number;
  mobilityKilled?: boolean;
  firepowerKilled?: boolean;
  /** GH-706: running gear hit, moving at half pace (`mobilityDamaged`). */
  slowed?: boolean;
  /** Riding in a transport. */
  aboard: boolean;
  /** Active protection, where the type has any. `reserve` (GH-884) is present only for a type that carries one. */
  aps?: { ammo: number; magazine: number; reserve?: number };
  /** GH-3264: the rounds left in each of the unit's weapons that can run out, in the weapons' order (`rounds-card.ts`'s facts). Absent
   *  or empty for a unit that cannot run out, and for one that is not the viewer's: an enemy's count is not the player's to read. */
  rounds?: readonly { left: number; full: number }[];
  /** GH-859 P1a: the combat formation this unit stands in, if any. */
  formation?: FormationId;
  /** GH-859 P1b: the checkpoint (k) of the route's (m) the unit's marching group is dressing, when it has more than one. */
  formationCp?: { k: number; m: number };
  /** Side 0 -- the player's own. Absent reads as not own, so a chip never
   *  claims kit it cannot prove (plan 2b). */
  own?: boolean;
  /** Issued for this mission and returning to its lender afterwards (F3,
   *  `MissionRuntime.isOnLoan`). Required, not optional: a caller that does
   *  not know must say `false`, so no path stamps a unit by omission. */
  onLoan: boolean;
}

export type ChipLine = 'combat' | 'rounds' | 'calm';

export interface ChipView {
  typeId: string;
  name: string;
  bucket: RoleBucket;
  count: number;
  /** 0..1 over the whole sub-group, not over its first member. */
  hpPct: number;
  hpTone: 'good' | 'warn' | 'bad';
  /** The chip's one line of condition, and what colour it is in. */
  status: string;
  statusTone: ChipTone;
  /** What the line is, whatever its ink: a combat state, the rounds left, or a calm state ("holding" and the like).
   *  A small card shows the first two and only reads the third out. */
  line: ChipLine;
  /** Every unit in the chip is the player's -- the kit sign's guard (plan 2b). */
  own: boolean;
  /** Draw the pinned mark on the chip art (GH-262): at least one unit is
   *  pinned and none is broken. It follows `chipStatus`'s precedence rather
   *  than a raw count, so the mark and the status line can never disagree --
   *  a broken unit's chip says BROKEN and carries no pinned mark. */
  pinned: boolean;
  /** The mark on the chip art (pass C2/C4, D5), from the same precedence as
   *  the status line, or null. `pinned` above stays the pinned case of it. */
  mark: ChipMark | null;
  /** A muted second clause naming the next state down, or null. */
  detail: string | null;
  /** How many of the chip's `total` are on loan (F3 Task 8). A chip is never
   *  split into lent and owned: `loaned > 0` stamps the whole chip and the
   *  tooltip says "{loaned} of {total} on loan". */
  loaned: number;
  /** The chip's unit count -- `count`, named beside `loaned` so the pair
   *  reads as a fraction. */
  total: number;
}

/** Which status mark a chip's art carries. */
export type ChipMark = 'broken' | 'pinned' | 'gunOut' | 'immobilised' | 'slowed';

/**
 * The ink a chip's condition line is set in. Its own union rather than
 * `hud-model`'s `Tone`, because the two tones this line can take are `bad` and
 * `hot`, and `hot` is not a notice tone — the feed never uses it. `null` is the
 * ordinary case and means the line inherits the chip's dim ink.
 */
export type ChipTone = 'bad' | 'hot' | null;

/** The health track's three bands, shared by the chip and the card so a unit
 *  cannot be amber in one and green in the other. `own` is the player's side:
 *  VR-03 (lead, 8 Oct) -- `bad` is the ENEMY red (`--bad`), so the player's
 *  own unit stays on `warn` however low it falls, the track's length saying
 *  how low, exactly as the world bar does (`hpBarColorKey`). */
export function hpTone(pct: number, own: boolean): 'good' | 'warn' | 'bad' {
  return pct > 0.5 ? 'good' : pct > 0.25 || own ? 'warn' : 'bad';
}

/**
 * Group a selection into one chip per unit type.
 *
 * Order is first-appearance in the selection, which is stable across the 4 Hz
 * rebuild for as long as the selection is: sorting by count would make chips
 * swap places as casualties land, and the chip a player is reaching for must
 * not move while they reach for it.
 *
 * The status line reports the WORST thing true of the group, in a fixed
 * precedence, because there is room for exactly one line and a player scanning
 * a row of chips is looking for the one in trouble. Broken outranks pinned
 * outranks aboard; APS outranks moving, which is the spec's own reading — a
 * Namer shown as `APS 3/4` while it was moving. The rounds left in weapons that
 * can run out (GH-3264) sit just over APS.
 */
export function groupChips(units: UnitFacts[]): ChipView[] {
  const order: string[] = [];
  const byType = new Map<string, UnitFacts[]>();
  for (const u of units) {
    const bucket = byType.get(u.typeId);
    if (bucket) bucket.push(u);
    else {
      byType.set(u.typeId, [u]);
      order.push(u.typeId);
    }
  }
  return order.map((typeId) => {
    const group = byType.get(typeId) ?? [];
    const head = group[0];
    let hp = 0;
    let hpMax = 0;
    let routed = 0;
    let pinned = 0;
    let outOfAction = 0;
    let gunOut = 0;
    let immobilised = 0;
    let slowed = 0;
    let suppressed = 0;
    let shaken = 0;
    let aboard = 0;
    let moving = 0;
    let loaned = 0;
    let apsAmmo = 0;
    let apsMag = 0;
    let apsReserve = -1; // -1: no unit in the group carries a reserve (GH-884)
    // GH-3264: a sum a weapon slot (one type, so every unit's list lines up), and how many units have a weapon at zero.
    const roundsSlots: { left: number; full: number }[] = [];
    let roundsEmpty = 0;
    const inFormation: FormationChipCounts = {};
    for (const u of group) {
      hp += u.hp;
      hpMax += u.hpMax;
      if (u.routed) routed++;
      if (u.pinned) pinned++;
      const damage = vehicleDamage(u.mobilityKilled === true, u.firepowerKilled === true, u.slowed === true);
      if (damage === 'outOfAction') outOfAction++;
      else if (damage === 'gunOut') gunOut++;
      else if (damage === 'immobilised') immobilised++;
      else if (damage === 'slowed') slowed++;
      const band = combatBand(u.suppression ?? 0, u.pinned, u.routed);
      if (band === 'suppressed') suppressed++;
      else if (band === 'shaken') shaken++;
      if (u.aboard) aboard++;
      if (u.moving) moving++;
      if (u.onLoan) loaned++;
      if (u.formation !== undefined) {
        inFormation[u.formation] = (inFormation[u.formation] ?? 0) + 1;
        // The chip names the EARLIEST checkpoint among its marching groups (a chip mixing groups can name only one).
        const cp = u.formationCp;
        const seen = inFormation.cp?.[u.formation];
        if (cp !== undefined && (seen === undefined || cp.k < seen.k)) inFormation.cp = { ...inFormation.cp, [u.formation]: cp };
      }
      if (u.aps) {
        apsAmmo += u.aps.ammo;
        apsMag += u.aps.magazine;
        if (u.aps.reserve !== undefined) apsReserve = (apsReserve < 0 ? 0 : apsReserve) + u.aps.reserve;
      }
      if (u.rounds !== undefined && u.rounds.length > 0) {
        u.rounds.forEach((r, i) => {
          const sum = (roundsSlots[i] ??= { left: 0, full: 0 });
          sum.left += r.left;
          sum.full += r.full;
        });
        if (u.rounds.some((r) => r.left === 0)) roundsEmpty++;
      }
    }
    const pct = hpMax > 0 ? Math.max(0, Math.min(1, hp / hpMax)) : 0;
    const own = group.every((u) => u.own === true);
    const { status, statusTone, line, mark, detail } = chipStatus({
      count: group.length,
      routed,
      pinned,
      outOfAction,
      gunOut,
      immobilised,
      slowed,
      suppressed,
      shaken,
      aboard,
      moving,
      aps: apsMag > 0 ? { ammo: apsAmmo, magazine: apsMag, ...(apsReserve >= 0 ? { reserve: apsReserve } : {}) } : undefined,
      rounds: roundsSlots.length > 0 ? { slots: roundsSlots, empty: roundsEmpty } : undefined,
      formation: inFormation,
    });
    return {
      typeId,
      name: head.name,
      bucket: head.bucket,
      count: group.length,
      hpPct: pct,
      hpTone: hpTone(pct, own),
      status,
      statusTone,
      line,
      own,
      pinned: mark === 'pinned',
      mark,
      detail,
      loaned,
      total: group.length,
    };
  });
}

interface StatusCounts {
  count: number;
  routed: number;
  pinned: number;
  /** Pass C2/C4 (D5): optional, so a caller that knows none of them reads 0. */
  outOfAction?: number;
  gunOut?: number;
  immobilised?: number;
  slowed?: number;
  suppressed?: number;
  shaken?: number;
  aboard: number;
  moving: number;
  aps?: { ammo: number; magazine: number; reserve?: number };
  /** GH-3264: the group's rounds, summed a weapon slot, and how many of its units have a weapon at zero. */
  rounds?: { slots: readonly { left: number; full: number }[]; empty: number };
  /** GH-859 P1a: how many of the group stand in each combat formation. */
  formation?: FormationChipCounts;
}

/** The combat states in the chip's precedence, worst first (pass C2/C4,
 *  D5): broken › pinned › out of action › gun out › immobilised ›
 *  slowed (GH-706) › suppressed › shaken. Each with its line, its ink and its mark. */
const COMBAT_STATES: readonly {
  readonly key: 'routed' | 'pinned' | 'outOfAction' | 'gunOut' | 'immobilised' | 'slowed' | 'suppressed' | 'shaken';
  readonly label: string;
  readonly tone: ChipTone;
  readonly mark: ChipMark | null;
}[] = [
  { key: 'routed', label: 'selection.chip.broken', tone: 'bad', mark: 'broken' },
  // 'hot' and not 'bad': pinned is recoverable and broken is not, and the top
  // strip already draws that same distinction in those same two colours.
  { key: 'pinned', label: 'selection.chip.pinned', tone: 'hot', mark: 'pinned' },
  { key: 'outOfAction', label: 'selection.chip.outOfAction', tone: 'bad', mark: 'gunOut' },
  { key: 'gunOut', label: 'selection.chip.gunOut', tone: 'bad', mark: 'gunOut' },
  { key: 'immobilised', label: 'selection.chip.immobilised', tone: 'bad', mark: 'immobilised' },
  // GH-706: below immobilised, as the half-ink mark says -- still moving, at half
  // pace. 'hot', the recoverable-looking ink, rather than the kills' 'bad'.
  { key: 'slowed', label: 'selection.chip.slowed', tone: 'hot', mark: 'slowed' },
  { key: 'suppressed', label: 'selection.chip.suppressed', tone: 'hot', mark: null },
  { key: 'shaken', label: 'selection.chip.shaken', tone: null, mark: null },
];

/** The single condition line, exported so its precedence can be tested without
 *  assembling a group around it. The worst combat state present wins the
 *  line and the mark; the next one down, if any, is the muted `detail`. */
export function chipStatus(c: StatusCounts): { status: string; statusTone: ChipTone; line: ChipLine; mark: ChipMark | null; detail: string | null } {
  const present = COMBAT_STATES.filter((s) => (c[s.key] ?? 0) > 0);
  const detail = present.length > 1 ? t(present[1].label, { n: c[present[1].key] ?? 0 }) : null;
  if (present.length > 0) {
    const top = present[0];
    return { status: t(top.label, { n: c[top.key] ?? 0 }), statusTone: top.tone, line: 'combat', mark: top.mark, detail };
  }
  const plain = (status: string): { status: string; statusTone: ChipTone; line: ChipLine; mark: null; detail: null } =>
    ({ status, statusTone: null, line: 'calm', mark: null, detail: null });
  if (c.aboard > 0) return plain(t('selection.chip.aboard', { n: c.aboard }));
  // GH-3264: the rounds left, over APS (a unit that cannot shoot is the nearer trouble) and under every combat state. The sum alone
  // would hide one empty unit among full ones, so an empty unit is counted in words beside it, and the line takes the warm ink.
  // A chip that stands for one unit does not count it: its own "0 of 4" already says so (the manager, 28 Dec 2026).
  // The one-weapon line is the card's own key (`hud.rounds.count`), as the card borrows the chip's APS line.
  if (c.rounds && c.rounds.slots.length > 0) {
    const [a, b] = c.rounds.slots;
    return {
      status: b === undefined ? t('hud.rounds.count', { left: a.left, full: a.full }) : t('hud.rounds.count2', { left: a.left, full: a.full, left2: b.left, full2: b.full }),
      statusTone: c.rounds.empty > 0 ? 'hot' : null,
      line: 'rounds',
      mark: null,
      detail: c.rounds.empty > 0 && c.count > 1 ? t('hud.rounds.emptyUnits', { n: c.rounds.empty }) : null,
    };
  }
  if (c.aps) {
    return plain(
      c.aps.reserve === undefined
        ? t('selection.chip.aps', { ammo: c.aps.ammo, magazine: c.aps.magazine })
        : t('selection.chip.apsReserve', { ammo: c.aps.ammo, magazine: c.aps.magazine, reserve: c.aps.reserve }),
    );
  }
  // GH-859 P1a: a formation member says so, below APS and above moving; the combat states above still win.
  const inFormation = formationChip(c.formation);
  if (inFormation !== null) return plain(inFormation);
  if (c.moving > 0) return plain(t('selection.chip.moving', { n: c.moving }));
  return plain(t('selection.chip.holding'));
}

/** Step the chip focus, wrapping. Tab is a cycle: reaching the end and stopping
 *  would leave the last chip with no way back to the first without a mouse. */
export function stepFocus(index: number, total: number): number {
  if (total <= 0) return 0;
  return (index + 1) % total;
}
