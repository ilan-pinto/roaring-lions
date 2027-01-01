/**
 * Player intents — what the player did, named.
 *
 * Two jobs. It gives the tutorial something to observe that is not sim state
 * (selection and overlay are UI facts the sim must never learn), and it makes
 * the input verbs testable, which they were not while every listener called
 * `sim.queueCommand` inline.
 *
 * No DOM here on purpose: tests run in `environment: 'node'`. Listeners build
 * intents; this module interprets them.
 */

import { fx, type Command, type SupportKind } from '@lions/sim';
import { t } from '../i18n/t';

/** The narrow slice of Sim `applyIntent` needs — so a test can record instead
 *  of constructing a world. */
export interface CommandSink {
  queueCommand(cmd: Command): void;
}

export type PlayerIntent =
  | { kind: 'select'; ids: number[]; via: 'click' | 'box' | 'group' }
  /** `formation` (GH-859 P1a): the id of a shipped combat formation the units form around the click
   *  (`input/formation.ts`). Absent for a plain order. */
  | { kind: 'order'; verb: 'move' | 'attackMove'; ids: number[]; x: number; y: number; append: boolean; formation?: string }
  /** Targeted fire (GH-420): these units shoot THIS unit when they can, and
   *  close on it until they can. Only the right-click on an identified enemy
   *  makes one; the sim queues the `attack` command it names. */
  | { kind: 'attack'; ids: number[]; target: number }
  /** GH-707: these medics go treat and carry THIS wounded entity (friendly, civilian or an
   *  identified enemy's). Only the right-click on a wounded makes one. */
  | { kind: 'rescue'; ids: number[]; target: number }
  /** GH-1946 (the medic heal design, D3): these medics go and stand beside THIS damaged friendly squad until it is healed. Only the right-click on one makes it. */
  | { kind: 'tend'; ids: number[]; target: number }
  /** GH-10 S4 (the repair design, §3): these repairers (an engineer, a D9) go to THIS damaged own ground vehicle's flank and work it step by
   *  step until it is done or they are given another order. Only the right-click on one makes it; shift does not append (as `tend`). */
  | { kind: 'repair'; ids: number[]; target: number }
  | { kind: 'garrison'; ids: number[]; structure: number }
  /** `mode: 'breach'` (GH-3031): blow a way into the building and leave it standing. Only the armed Breach button makes one
   *  (`input/breach.ts`); a right-click never does, so every existing click keeps its meaning (the lead, 23 Dec 2026). */
  | { kind: 'demolish'; ids: number[]; structure: number; mode?: 'breach' }
  | { kind: 'chargeTunnel'; ids: number[]; tunnel: number }
  /** GH-7 S3: these `defuse` units work THIS device until it is safe. Made by the right-click on a device the viewer's side has
   *  identified (GH-7 S5, `resolvePointer`'s device rung), and never on one it has not: the sim walks a team to any device it is
   *  ordered onto, so an order on an unfound one would show where it is (S3's note 3). */
  | { kind: 'defuse'; ids: number[]; device: number }
  /** GH-681: these foot units walk to the nearer end of the seat's own route
   *  and go below. Only a right-click on an own mouth or vent makes one. */
  | { kind: 'enterTunnel'; ids: number[]; tunnel: number }
  /** GH-681: these buried units come up at their vent -- `raid` for the
   *  pop-up and back down, `exit` to stay. The "Below ground" strip's verb. */
  | { kind: 'vent'; ids: number[]; mode: 'raid' | 'exit' }
  /** `carriers` (GH-972): every carrier the selection held, when it held two or more. The sim shares the
   *  riders across the ground ones (`load.carriers`); absent, everyone boards `carrier`. */
  | { kind: 'mount'; riders: number[]; carrier: number; carriers?: number[] }
  /** `x`/`y` (GH-698, world tiles): unload-at-point, for air carriers only. The sim lands each at the
   *  footprint nearest the point and unloads there; absent, the plain unload. */
  | { kind: 'dismount'; carriers: number[]; x?: number; y?: number }
  | { kind: 'smoke'; ids: number[]; x: number; y: number }
  | { kind: 'halt'; ids: number[] }
  /** A patrol beat (Lane A mock, approved 22 Oct): 2 to `MAX_PATROL_WAYPOINTS`
   *  points in world tiles, point 1 where the selection stood when P was
   *  pressed (`input/patrol.ts`). Queues one `setStance{patrol}`. */
  | { kind: 'patrol'; ids: number[]; points: { x: number; y: number }[] }
  | { kind: 'group'; slot: number; action: 'assign' | 'recall' }
  | { kind: 'overlay'; on: boolean }
  | { kind: 'support'; call: SupportKind; x: number; y: number; accepted: boolean };

/** Every kind in the union. Kept as a value so data can be validated against
 *  it — a `type` alone cannot be iterated at runtime. */
export const INTENT_KINDS = [
  'select', 'order', 'attack', 'rescue', 'tend', 'repair', 'garrison', 'demolish', 'chargeTunnel', 'enterTunnel', 'vent', 'mount',
  'dismount', 'smoke', 'halt', 'patrol', 'group', 'overlay', 'support', 'defuse',
] as const satisfies readonly PlayerIntent['kind'][];

/** The map's size in tiles: what `clampToMap` fits an order's point into. */
export interface MapSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Fit one Q16.16 coordinate of an order into `[0, tiles * 65536 - 1]`, the box
 * the net ownership check (`validateCommand`) accepts. R-N11: the sim already
 * clamps a move or attack-move goal to `[HALF, tiles * ONE - HALF]`
 * (`clampX`/`clampY`, sim.ts, "Orders past the border are common ... must not
 * walk anyone off the world") and reads `cmd.x`/`cmd.y` of those two kinds
 * nowhere else. This box CONTAINS that range, and a value is only changed when
 * it lies outside this box, i.e. below 0 (< HALF) or above `tiles * ONE - 1`
 * (> `tiles * ONE - HALF`): the sim would have clamped each of those to the same
 * HALF or `tiles * ONE - HALF` anyway. So the sim's final target is identical
 * to what the unclamped point produced -- a drone sent past the edge still
 * flies to the border.
 */
export function clampToMap(coord: number, tiles: number): number {
  const hi = tiles * 65536 - 1;
  return coord < 0 ? 0 : coord > hi ? hi : coord;
}

/**
 * Issue the sim command an intent implies, if any.
 *
 * `select`, `overlay`, `group` and `support` produce nothing: selection and the
 * overlay are presentation, and a support call goes through MissionRuntime
 * rather than a raw command. The tutorial still sees them as intents.
 */
export function applyIntent(sink: CommandSink, intent: PlayerIntent, map: MapSize): void {
  switch (intent.kind) {
    case 'order':
      sink.queueCommand({
        kind: intent.verb,
        ids: intent.ids,
        x: clampToMap(fx.from(intent.x), map.width),
        y: clampToMap(fx.from(intent.y), map.height),
        append: intent.append,
        ...(intent.formation !== undefined ? { formation: intent.formation } : {}),
      });
      return;
    case 'attack':
      sink.queueCommand({ kind: 'attack', ids: intent.ids, target: intent.target });
      return;
    case 'rescue':
      sink.queueCommand({ kind: 'rescue', ids: intent.ids, target: intent.target });
      return;
    case 'tend':
      sink.queueCommand({ kind: 'tend', ids: intent.ids, target: intent.target });
      return;
    case 'repair':
      sink.queueCommand({ kind: 'repair', ids: intent.ids, target: intent.target });
      return;
    case 'garrison':
      // GH-972: two or more units are a group, and a group is shared out across the houses in reach by the
      // sim (`spread`); a lone unit keeps the plain order and waits at a full door as before.
      sink.queueCommand({
        kind: 'garrison',
        ids: intent.ids,
        structure: intent.structure,
        ...(intent.ids.length >= 2 ? { spread: true } : {}),
      });
      return;
    case 'demolish':
      // GH-3031: the mode travels or the order is not sent as a breach at all. It is never dropped to a plain `demolish`
      // here: that would level the building the player meant to leave standing.
      sink.queueCommand({
        kind: 'demolish',
        ids: intent.ids,
        structure: intent.structure,
        ...(intent.mode !== undefined ? { mode: intent.mode } : {}),
      });
      return;
    case 'chargeTunnel':
      sink.queueCommand({ kind: 'chargeTunnel', ids: intent.ids, tunnel: intent.tunnel });
      return;
    case 'defuse':
      sink.queueCommand({ kind: 'defuse', ids: intent.ids, device: intent.device });
      return;
    case 'enterTunnel':
      sink.queueCommand({ kind: 'enterTunnel', ids: intent.ids, tunnel: intent.tunnel });
      return;
    case 'vent':
      sink.queueCommand({ kind: 'vent', ids: intent.ids, mode: intent.mode });
      return;
    case 'mount':
      sink.queueCommand({
        kind: 'load',
        ids: intent.riders,
        carrier: intent.carrier,
        ...(intent.carriers !== undefined ? { carriers: intent.carriers } : {}),
      });
      return;
    case 'dismount':
      // GH-698: with a point, the order every machine sees carries it (Q16.16, inside the map box, as a move's).
      sink.queueCommand(
        intent.x !== undefined && intent.y !== undefined
          ? { kind: 'unload', ids: intent.carriers, x: clampToMap(fx.from(intent.x), map.width), y: clampToMap(fx.from(intent.y), map.height) }
          : { kind: 'unload', ids: intent.carriers }
      );
      return;
    case 'smoke':
      sink.queueCommand({ kind: 'smoke', ids: intent.ids, x: fx.from(intent.x), y: fx.from(intent.y) });
      return;
    case 'halt':
      sink.queueCommand({ kind: 'halt', ids: intent.ids });
      return;
    case 'patrol':
      // Every waypoint inside the box `validateCommand` accepts, as an order's point is.
      sink.queueCommand({
        kind: 'setStance',
        ids: intent.ids,
        stance: 'patrol',
        waypoints: intent.points.map((p) => [clampToMap(fx.from(p.x), map.width), clampToMap(fx.from(p.y), map.height)]),
      });
      return;
    case 'select':
    case 'group':
    case 'overlay':
    case 'support':
      return;
  }
}

/**
 * Sort a selection into one carrier and its passengers.
 *
 * Riders are chosen by `canEmbark`, never by "has no transport slots" — that
 * inversion is what put tanks in the passenger list and left the infantry
 * standing in the open.
 */
export function sortMount(
  ids: number[],
  isCarrier: (id: number) => boolean,
  canEmbark: (id: number) => boolean
): { carrier: number | undefined; riders: number[] } {
  return {
    carrier: ids.find(isCarrier),
    riders: ids.filter(canEmbark),
  };
}

/**
 * Sort a selection for a right-click on a building: who levels it, who enters
 * it, and who merely attacks toward it.
 *
 * Demolition is tested before garrison because a unit that can do both is a
 * sapper, and a sapper sent at a building is being sent to demolish it —
 * main.ts's rule, kept here so the split is one stated fact rather than three
 * filters that have to agree.
 *
 * `isProtected` is the hall case (`roePenalty >= PROTECTED_ROE`), and it is
 * the whole reason this function exists. The sim already refuses to level a
 * protected site on a unit's own initiative; what it cannot refuse is an
 * explicit `demolish` order, because an explicit order is how the player takes
 * responsibility for the ROE bill. The bug was that an ambiguous click
 * manufactured that order — select the force, right-click east past a hall to
 * advance, and the D9 in the selection took a 30-point demolish order while
 * everything else attack-moved, so it read as a move and cost a third of the
 * mission's ROE budget.
 *
 * So a protected site comes down only for a selection that is nothing but
 * demolishers. Isolating the engineers IS the act of taking responsibility, and
 * it needs no modifier key to say so. Any other selection and the demolishers
 * fall in with `rest`: the click becomes the move it looked like.
 */
export function sortStructureOrder(
  ids: number[],
  canDemolish: (id: number) => boolean,
  canGarrison: (id: number) => boolean,
  isProtected: boolean
): { razers: number[]; enterers: number[]; rest: number[] } {
  // Deliberate: every selected body can work a charge. An empty selection is
  // not deliberate — there is nobody to have decided anything.
  const deliberate = ids.length > 0 && ids.every((id) => canDemolish(id));
  const razeAllowed = !isProtected || deliberate;
  const razers: number[] = [];
  const enterers: number[] = [];
  const rest: number[] = [];
  for (const id of ids) {
    if (canDemolish(id)) (razeAllowed ? razers : rest).push(id);
    else if (canGarrison(id)) enterers.push(id);
    else rest.push(id);
  }
  return { razers, enterers, rest };
}

/** How much a click here costs against the rules of engagement. Three tiers,
 *  because the data supports three: a hall (30) is protected, an apartment
 *  (14) is costly, a wall (0) is free. */
export type RoeTier = 'free' | 'costly' | 'protected';

/** The narrow slice of the world the resolver needs — so a test can describe
 *  a situation instead of building a Sim, exactly as CommandSink does for
 *  applyIntent. No Sim import: intents.ts has no sim dependency and must not
 *  gain one. */
export interface IntentWorld {
  structureAt(x: number, y: number): number;
  tunnelAt(x: number, y: number): number;
  isProtected(structIdx: number): boolean;
  structureRoePenalty(structIdx: number): number;
  garrisonFree(structIdx: number): number;
  canDemolish(id: number): boolean;
  canGarrison(id: number): boolean;
  canTunnelCharge(id: number): boolean;
  /** GH-681: the route whose mouth or vent the point is within a tile of,
   *  among the routes the viewer's own side OWNS, or -1. Optional: a world
   *  with no owned routes (every fixture, single-player, the KDF seat)
   *  leaves it out and the enter rung never fires. */
  ownRouteEndAt?(x: number, y: number): number;
  /** GH-681: may this unit go down a route -- foot, not carried. */
  canEnterTunnel?(id: number): boolean;
  /** Mission-declared no-fire zone. Wired in slice 2; false until then. */
  inFlaggedZone(x: number, y: number): boolean;
  /** What is under a ground point: open, a tile no foot or wheel can enter
   *  (the sim's own `blocked` mask), or past the map's edge. K-08. */
  groundAt(x: number, y: number): GroundState;
  /** True for a unit that is not held to the ground (a drone), which a move
   *  order over a rock is still a good order for. */
  flies(id: number): boolean;
  /** GH-420: may `id` be ordered to fire on `target` at all? The sim's own
   *  `canFocus` -- target identified, hostile, reachable by some slot's
   *  domain. Geometry-free. */
  canFocus(id: number, target: number): boolean;
  /** GH-420: could `id`, standing where it is now, hurt `target` (the sim's
   *  `focusHurts`)? Facing-dependent, true for soft targets. */
  focusHurts(id: number, target: number): boolean;
  /**
   * Is this unit's main gun knocked out? The sim's own component state (`firepowerKilled`, the flag the card's
   * "Gun out" reads), asked, never worked out: the order is still accepted (the sim stops the unit where it
   * stands) and the click says why it will not fire. Optional so a fake world need not answer it.
   */
  gunOut?(id: number): boolean;
  /**
   * GH-3282 (missile resupply): is an empty weapon the ONLY thing that keeps `id` from an order to fire on `target`? The sim's own
   * `emptyFor`, asked, never worked out: true when `canFocus` refuses the pair and would accept it with a round in the tube. Such a
   * unit is not sent at the enemy by the click (`resolvePointer`'s hostile rung). Optional so a fake world need not answer it.
   */
  outOfRounds?(id: number, target: number): boolean;
  /**
   * GH-3436: is `id` on its pad, or gliding in to it, to have its stores filled? The sim's own `isRearming`. A click on
   * an enemy gives such an aircraft the `attack` order if it can take one and otherwise nothing: the stay-put halt, or the
   * attack-move of the rest, would call off or replace the order it is holding (GH-3261). Optional so a fake world need
   * not answer it.
   */
  rearming?(id: number): boolean;
  /** GH-3451: is `id` a vehicle with no weapon at all that has no business at an enemy (the D9, the armoured ambulance, the medevac
   *  helicopter)? A right-click on one gives it no order (`holdUnarmed`). Optional so a fake world need not answer it. */
  unarmedVehicle?(id: number): boolean;
  /** GH-707: may `id` be sent to rescue the wounded `target`? The sim keeps its own `canRescue`
   *  private, so the adapter asks the one thing it can read -- the unit is a medic -- and the
   *  sim's command gate refuses the rest (a refused `rescue` changes nothing). */
  canRescue(id: number, target: number): boolean;
  /** GH-1946: may medic `id` be sent to tend the damaged friendly squad `target`? The sim's own gate (`Sim.canTend`), asked, never re-derived. */
  canTend(id: number, target: number): boolean;
  /**
   * GH-7 S5: the armed explosive device on the tile under the point that the viewer's side KNOWS of, or null: `identified` true
   * once found (contact level 2), false while only suspected (level 1). A device the side has not even suspected is null, the
   * same as no device, so nothing the pointer does can tell the two apart (S3's note 3). Optional: a world with no devices
   * (every fixture, every versus room) leaves it out and the rung never fires.
   */
  knownDeviceAt?(x: number, y: number): { device: number; identified: boolean } | null;
  /** GH-7 S5: may this unit be ordered to defuse (the `defuse` ability, `UnitType.canDefuse`). Optional with `knownDeviceAt`. */
  canDefuse?(id: number): boolean;
  /** GH-10 S4: may repairer `id` be sent onto the damaged own ground vehicle `target`? The sim's own gate (`Sim.canRepairHull`), asked,
   *  never re-derived. Optional so a fake world need not answer it (absent: nobody can). */
  canRepair?(id: number, target: number): boolean;
  /** True for a unit inside a building. A click on an enemy never sends one
   *  out (R-20): the sim's order branches all call `leaveStructure`, so an
   *  attack-move would empty the building. The test `haltTargets` takes. */
  garrisoned(id: number): boolean;
}

export type GroundState = 'open' | 'blocked' | 'offmap';

export interface PointerContext {
  /** Already filtered to the viewer's own living units by the caller. */
  ids: number[];
  x: number;
  y: number;
  append: boolean;
  /**
   * The support call currently armed via the production bar, or null.
   * Required rather than optional on purpose: a caller must say what it
   * means, one way or the other, rather than inherit a default. Only
   * pointerup's left-click may pass a non-null value — it is the only click
   * that can spend an armed call. The right-click path (contextmenu) must
   * always pass null explicitly, or a right-click made while a call is
   * armed would silently consume it instead of issuing the ordinary order
   * it looks like.
   */
  armed: SupportKind | null;
  /** Alt is held. Only a protected STRUCTURE is gated on it; a flagged zone
   *  raises the tier without refusing the order. Required rather than
   *  optional so typecheck names every call site when it changes. */
  confirm: boolean;
  /**
   * The enemy unit under the pointer (`Renderer.unitAtScreen` at the order
   * radius, R-23, filtered to a living, visible, hostile-side unit by
   * `pointerPoint`), or -1 / absent.
   * It reaches the resolver so the hover cursor, the fire panel and the click
   * all name ONE unit (GH-420, R-13). Optional because most callers (a
   * minimap click, an armed support call) point at ground, never a body.
   */
  hostile?: number;
  /**
   * Where that enemy stands. Only the hostile rung reads it, and only once it
   * resolves a focus: the T-D7 remainder's attack-move and the order marker go
   * to the target's own tile (R-18). `x`/`y` stay the click's own point (the
   * ground, or the building whose wall it shows, R-24), so an enemy that is
   * picked but cannot be focused leaves every other rung (structure, tunnel,
   * protected zone) exactly as it was without the pick.
   * Absent: the rung falls back to `x`/`y`.
   */
  hostileAt?: { x: number; y: number };
  /**
   * GH-707: the wounded entity under the pointer (`woundedAt`), own, civilian or enemy, or -1 /
   * absent. The rescue rung reads it BEFORE the hostile rung: with a medic selected, a click on
   * a wounded man is a rescue even when he is an enemy's.
   */
  wounded?: number;
  /** Where that wounded man lies (the order marker goes there). */
  woundedAt?: { x: number; y: number };
  /** GH-1946: the own unit under the pointer (`damagedAtPixel`), or -1 / absent. With a medic selected that `canTend` it, the click is a tend. */
  damaged?: number;
  damagedAt?: { x: number; y: number };
}

/** Everything the click does, as data: the intents to dispatch in order, the
 *  ROE tier of what is under the pointer, whether to drop an order marker,
 *  and any HUD note. */
export interface Resolution {
  intents: PlayerIntent[];
  roe: RoeTier;
  marker: boolean;
  note?: { text: string; tone: 'info' | 'mute' };
  /**
   * Set when `ctx.armed` was non-null: the pointer means "call for support
   * here." resolvePointer stops there rather than issuing an order, because
   * whether the runtime accepts the call is not knowable inside a pure
   * function — the caller (pointerup) still owns making the runtime call,
   * dispatching the `support` intent with the real outcome, and choosing the
   * note from it.
   */
  armed?: SupportKind;
  /**
   * Set when a protected structure gated part of the selection's click and
   * the player did not hold Alt to override it -- i.e. `suppressed` below --
   * and ONLY then: it draws the `protected` cursor ("protected site, hold
   * Alt"). `intents` alone cannot carry this: an empty `intents` array already
   * means "nothing selected" (the `ids.length === 0` branch above), so the
   * cursor needs an explicit signal to tell "nothing to do" apart from
   * "refused." The other two refusals have flags of their own, because each
   * draws a different cursor: `groundRefused` and `cantPenetrate`.
   */
  refused?: boolean;
  /**
   * K-08: the click landed on ground nobody selected can enter -- a rock
   * ridge, a wall, or past the map's edge. No intent, no order marker, a
   * short note, and the `blocked` cursor (`cursorFor`). Not `refused`: that
   * is the protected-site rung and draws the other cursor.
   */
  groundRefused?: 'blocked' | 'offmap';
  /**
   * GH-420 (R-1, R-17): the click picked an enemy somebody selected can aim at
   * and NOBODY can hurt from where they stand. No intent, no marker, a short
   * note, the deny cue (`orderDenied`: units were selected and no intent came
   * of it) and the `blocked` cursor (`cursorFor`) -- the same dim X as K-08,
   * not `protected`, which means a protected site.
   */
  cantPenetrate?: boolean;
  /**
   * GH-681: the click named one of the seat's own route ends and NOBODY
   * selected can go below (all wheeled, airborne or carried). No intent, a
   * short note, the deny cue and the `blocked` cursor -- the cursor reads
   * `tunnel-enter` only when the click will send somebody down.
   */
  tunnelRefused?: boolean;
  /**
   * GH-3282 (missile resupply, design section 5): the click picked an enemy and somebody selected has no rounds left for it
   * (`IntentWorld.outOfRounds`). Those units are NOT walked at the enemy: they get a `halt` where they stand (one inside a
   * building keeps its post and gets nothing), and the rest of the selection gets exactly the order it would have had without
   * them. `'all'` when nothing but that halt came of the click: the deny cue (`orderDenied`) and the `blocked` cursor, although
   * `intents` is not empty. `'some'` when somebody else acts. GH-3284: the resolution carries a `note` that says so, unless the
   * others' order already has one.
   */
  outOfRounds?: 'all' | 'some';
  /**
   * GH-3451: the click named an enemy and came to nothing, the only units it would have moved being vehicles with no weapon:
   * the deny cue (`orderDenied`, no intents) and the `blocked` cursor.
   */
  unarmedHeld?: boolean;
  /**
   * Where the order's marker goes, when that is not the click's ground point:
   * the target's own tile, set only when the hostile rung resolved a focus
   * (R-18). `issueOrder` reads it.
   */
  at?: { x: number; y: number };
}

/**
 * The lead's ruling of 31 Dec 2026 (GH-3451): a click that named an enemy sends no vehicle with no weapon anywhere. It keeps the
 * order it had. Before, it was attack-moved onto the enemy's own spot and, with no gun, never stopped short of it. Only the
 * attack-move is withheld: a demolish, a charge or a garrison the same click makes is an order the unit can carry out. A click
 * that is a rescue is a rescue, whoever the casualty belongs to, and is left alone.
 */
function holdUnarmed(world: IntentWorld, res: Resolution): Resolution {
  if (world.unarmedVehicle === undefined || res.intents.some((i) => i.kind === 'rescue')) return res;
  let held = false;
  const intents = res.intents.flatMap((intent): PlayerIntent[] => {
    if (intent.kind !== 'order' || intent.verb !== 'attackMove') return [intent];
    const ids = intent.ids.filter((i) => !world.unarmedVehicle?.(i));
    if (ids.length === intent.ids.length) return [intent];
    held = true;
    return ids.length > 0 ? [{ ...intent, ids }] : [];
  });
  if (!held) return res;
  return intents.length > 0 ? { ...res, intents } : { ...res, intents, marker: false, unarmedHeld: true };
}

/** `resolveClick`, less the attack-moves of the unarmed where the click named an enemy. */
function resolveHeld(world: IntentWorld, ctx: PointerContext): Resolution {
  const res = resolveClick(world, ctx);
  return (ctx.hostile ?? -1) >= 0 ? holdUnarmed(world, res) : res;
}

/**
 * What a right-click here means.
 *
 * Lifted verbatim from main.ts's contextmenu handler so that one decision can
 * serve two callers: the click dispatches the result, and slice 2's cursor
 * draws it. Written as two code paths they would drift, and the failure mode
 * is a cursor that confidently promises an order the click does not issue.
 *
 * Order matters and is preserved: an enemy body the player picked (GH-420,
 * `ctx.hostile`), then structure, then identified tunnel, then ordinary
 * attack-move. A structure wins a tile it shares with a tunnel
 * because the structure branch returns first. An armed support call outranks
 * all of it — checked before the empty-selection and structure branches, so
 * that a click over a building or with nothing selected still reports the
 * call rather than falling into either of those shapes.
 */
export function resolvePointer(world: IntentWorld, ctx: PointerContext): Resolution {
  const res = resolveHeld(world, ctx);
  // GH-3451: a click that came to nothing says why, unless something else already has.
  return res.unarmedHeld && !res.note ? { ...res, note: { text: t('intent.attack.unarmed'), tone: 'mute' } } : res;
}

/** `resolvePointer`'s rungs, before `holdUnarmed`. */
function resolveClick(world: IntentWorld, ctx: PointerContext): Resolution {
  const { ids, x, y, append, armed } = ctx;
  const roe = roeTierAt(world, x, y);
  if (armed) return { intents: [], roe, marker: false, armed };
  if (ids.length === 0) return { intents: [], roe, marker: false };

  // GH-420: a body-picked enemy is the player's explicit target, so this rung
  // sits ABOVE the structure and ground rungs (R-12): an enemy in a doorway or
  // on a boulder tile is still shootable.
  // GH-707: a wounded man under the pointer, and a medic in the selection, is a rescue. The
  // medics get the `rescue`; everyone else attack-moves to the casualty's tile to cover the
  // pick-up -- the GH-420 attack rule's `rest` (`resolveFocus`), approved for the rescue in the
  // Lane A mock (Q4, 22 Oct). A garrisoned unit keeps its post silently (R-20). Before this the
  // rest got no order at all and stood where they were.
  const woundedId = ctx.wounded ?? -1;
  if (woundedId >= 0 && !append) {
    const medics = ids.filter((i) => world.canRescue(i, woundedId));
    if (medics.length > 0) {
      const at = ctx.woundedAt ?? { x, y };
      const medicSet = new Set(medics);
      const rest = haltTargets(
        // Not the casualty himself, when he is ours and in the selection (review M-1).
        ids.filter((i) => !medicSet.has(i) && i !== woundedId),
        (i) => world.garrisoned(i)
      );
      const intents: PlayerIntent[] = [{ kind: 'rescue', ids: medics, target: woundedId }];
      if (rest.length > 0) intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x: at.x, y: at.y, append: false });
      return {
        intents,
        roe: roeTierAt(world, at.x, at.y),
        marker: true,
        at,
      };
    }
  }

  // GH-1946: an own damaged squad under the pointer, and a medic in the selection that can tend it, is a tend: the medics get the order, the
  // rest of the selection attack-moves to the squad's tile, as a rescue does (the same approved shape).
  const damagedId = ctx.damaged ?? -1;
  if (damagedId >= 0 && !append) {
    const tenders = ids.filter((i) => world.canTend(i, damagedId));
    if (tenders.length > 0) {
      const at = ctx.damagedAt ?? { x, y };
      const tenderSet = new Set(tenders);
      const rest = haltTargets(
        ids.filter((i) => !tenderSet.has(i) && i !== damagedId),
        (i) => world.garrisoned(i)
      );
      const intents: PlayerIntent[] = [{ kind: 'tend', ids: tenders, target: damagedId }];
      if (rest.length > 0) intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x: at.x, y: at.y, append: false });
      return { intents, roe: roeTierAt(world, at.x, at.y), marker: true, at };
    }
    // GH-10 S4 (the repair design, §3): beside the tend, the same shape -- an own damaged ground vehicle under the pointer and a repairer
    // in the selection the sim says can work it: the repairers get the `repair`, the rest attack-move to the hull's tile. A squad is the
    // medic's and a hull the engineer's, so the two never answer the same click; the tend rung keeps its place. Shift does not append:
    // the job ends only when it is done or replaced (`append` falls through to the plain order below).
    const repairers = world.canRepair === undefined ? [] : ids.filter((i) => world.canRepair?.(i, damagedId) === true);
    if (repairers.length > 0) {
      const at = ctx.damagedAt ?? { x, y };
      const repairerSet = new Set(repairers);
      const rest = haltTargets(
        ids.filter((i) => !repairerSet.has(i) && i !== damagedId),
        (i) => world.garrisoned(i)
      );
      const intents: PlayerIntent[] = [{ kind: 'repair', ids: repairers, target: damagedId }];
      if (rest.length > 0) intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x: at.x, y: at.y, append: false });
      return { intents, roe: roeTierAt(world, at.x, at.y), marker: true, at };
    }
  }

  const target = ctx.hostile ?? -1;
  if (target >= 0 && !append) {
    // GH-3282: a unit whose only weapon for this enemy is empty stays where it is. Before this it failed `canFocus`, fell into
    // the remainder and was attack-moved onto the enemy's tile with nothing to fire. The others are resolved as if it had not
    // been selected (no empty unit is among them, so this does not come back here), and the stay-put halt rides along.
    const dry = world.outOfRounds === undefined ? [] : ids.filter((i) => world.outOfRounds?.(i, target) === true);
    if (dry.length > 0) {
      const drySet = new Set(dry);
      const others = ids.filter((i) => !drySet.has(i));
      // GH-3436: nor a halt for an aircraft being rearmed. It stays on its pad and keeps the order it is holding.
      const stay = haltTargets(dry, (i) => world.garrisoned(i)).filter((i) => world.rearming?.(i) !== true);
      const halt: PlayerIntent[] = stay.length > 0 ? [{ kind: 'halt', ids: stay }] : [];
      // `resolveHeld`, not `resolvePointer`: the empty team's words come before the unarmed vehicle's (GH-3451).
      const res: Resolution =
        others.length > 0 ? resolveHeld(world, { ...ctx, ids: others }) : { intents: [], roe: roeTierAt(world, (ctx.hostileAt ?? { x, y }).x, (ctx.hostileAt ?? { x, y }).y), marker: false };
      const all = res.intents.length === 0;
      // GH-3284: say why the team did not go. One note a click: what the others' order has to say wins, and the card says the rest.
      return {
        ...res,
        intents: [...res.intents, ...halt],
        outOfRounds: all ? 'all' : 'some',
        note: res.note ?? { text: t('intent.attack.noRounds'), tone: all ? 'mute' : 'info' },
      };
    }
    const focused = resolveFocus(world, ids, target, ctx.hostileAt ?? { x, y });
    if (focused) return focused;
  }

  // GH-681: the seat's own route end (T-R4). Above the structure rung, so
  // a mouth beside a camp is still the mouth within a tile of it. Foot units
  // get the `enterTunnel`; the rest of a mixed selection attack-moves to the
  // point, as the attack rule's remainder does. Never reached in
  // single-player or by the KDF seat: they own no route.
  const ownEnd = append ? -1 : (world.ownRouteEndAt?.(x, y) ?? -1);
  if (ownEnd >= 0) {
    const goers = ids.filter((i) => world.canEnterTunnel?.(i) === true);
    if (goers.length === 0) {
      return {
        intents: [],
        roe,
        marker: false,
        tunnelRefused: true,
        note: { text: t('intent.tunnelEnter.footOnly'), tone: 'mute' },
      };
    }
    const goSet = new Set(goers);
    const rest = ids.filter((i) => !goSet.has(i));
    const intents: PlayerIntent[] = [{ kind: 'enterTunnel', ids: goers, tunnel: ownEnd }];
    if (rest.length > 0) intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x, y, append: false });
    return { intents, roe, marker: true, note: { text: t('intent.tunnelEnter'), tone: 'info' } };
  }

  const struct = world.structureAt(x, y);
  if (struct >= 0) {
    const { razers, enterers, rest } = sortStructureOrder(
      ids,
      (i) => world.canDemolish(i),
      (i) => world.canGarrison(i),
      world.isProtected(struct)
    );
    // Attacking a protected site is refused unless the player says so with a
    // modifier. Demolition is NOT gated here -- sortStructureOrder already
    // governs it through selection purity, and garrisoning is not an attack.
    //
    // The note follows the drop itself, not the empty-result shape: a mixed
    // selection can still have a demolisher or garrisoner survive while the
    // rest group's attack-move is suppressed, and the player still needs to
    // learn why part of the click did nothing. Only the fully-empty case
    // (nothing survives) also drops the marker -- an order marker implies
    // something was ordered, and here nothing was.
    const gated = world.isProtected(struct) && !ctx.confirm;
    const suppressed = gated && rest.length > 0;
    const intents: PlayerIntent[] = [];
    if (razers.length > 0) intents.push({ kind: 'demolish', ids: razers, structure: struct });
    if (enterers.length > 0) intents.push({ kind: 'garrison', ids: enterers, structure: struct });
    if (!gated && rest.length > 0) {
      intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x, y, append: false });
    }
    return {
      intents,
      roe,
      marker: intents.length > 0,
      ...(suppressed
        ? {
            refused: true,
            note: { text: t('intent.protectedSite'), tone: 'mute' as const },
          }
        : {}),
    };
  }

  // K-08. After the structure branch (a building is a blocked tile you CAN
  // order onto: garrison, demolish, attack-move) and before the tunnel and
  // plain-order branches. A selection with a flyer in it keeps the order: a
  // drone over a rock is fine, and what the sim does with the order is
  // unchanged either way -- this only stops the UI confirming one the ground
  // refuses.
  const ground = world.groundAt(x, y);
  if (ground !== 'open' && !ids.some((i) => world.flies(i))) {
    return {
      intents: [],
      roe,
      marker: false,
      groundRefused: ground,
      note: { text: t(ground === 'offmap' ? 'intent.ground.offmap' : 'intent.ground.blocked'), tone: 'mute' },
    };
  }

  // GH-7 S5: an explosive device the side knows of. A FOUND one and a `defuse` team in the selection is the defuse order: the
  // team gets it and nobody else is sent (an attack-move to the device's tile would walk the rest onto it). A SUSPECTED one
  // offers no defuse ("find it first", the order's refusal line) and keeps today's click: the team's own search finds the
  // device as it closes, and the find halts it (S2). Not on a Shift-click, which appends a leg (a defuse cannot be queued).
  const known = append ? null : (world.knownDeviceAt?.(x, y) ?? null);
  const defusers = known === null ? [] : ids.filter((i) => world.canDefuse?.(i) === true);
  if (known !== null && known.identified && defusers.length > 0) {
    return {
      intents: [{ kind: 'defuse', ids: defusers, device: known.device }],
      roe,
      marker: true,
      note: { text: t('intent.defuse'), tone: 'info' },
    };
  }
  const unfoundDevice = known !== null && !known.identified && defusers.length > 0;

  const route = world.tunnelAt(x, y);
  if (route >= 0) {
    const chargers = ids.filter((i) => world.canTunnelCharge(i));
    if (chargers.length > 0) {
      const rest = ids.filter((i) => !world.canTunnelCharge(i));
      const intents: PlayerIntent[] = [{ kind: 'chargeTunnel', ids: chargers, tunnel: route }];
      if (rest.length > 0) {
        intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x, y, append: false });
      }
      return {
        intents,
        roe,
        marker: true,
        note: { text: t('intent.tunnelCharge'), tone: 'info' },
      };
    }
    // Nobody can charge: fall through to the ordinary order, as main.ts does.
  }

  // The ordinary attack-move. When it came from a click on a picked enemy
  // (a suspected contact, or one nobody selected can aim at), a garrisoned
  // unit keeps its post (R-20): ONE note says so, and if nobody is left the
  // click comes to nothing and `orderDenied` plays the deny cue.
  const outside = target >= 0 ? haltTargets(ids, (i) => world.garrisoned(i)) : ids;
  const held = outside.length < ids.length;
  // GH-3436: a click on an enemy leaves a rearming aircraft its held order. A Shift-click only adds a leg behind it.
  const movers = target >= 0 && !append ? outside.filter((i) => world.rearming?.(i) !== true) : outside;
  return {
    intents: movers.length > 0 ? [{ kind: 'order', verb: 'attackMove', ids: movers, x, y, append }] : [],
    roe,
    marker: movers.length > 0,
    ...(held
      ? { note: { text: t('intent.garrisonHolds'), tone: 'mute' as const } }
      : unfoundDevice
        ? { note: { text: t('intent.defuse.refused'), tone: 'mute' as const } }
        : {}),
  };
}

/**
 * The hostile rung of `resolvePointer` (GH-420): fire on THIS unit.
 *
 * Per selected unit, three outcomes. It can focus the target and could hurt it
 * from where it stands: it gets the `attack`. It can focus it but would only
 * bounce off (facing-dependent): it is not walked into an armoured target's
 * guns on a click, it gets today's attack-move to the target's tile (T-D7).
 * It cannot aim at the target's domain at all (rifles at a helicopter): the
 * same attack-move. Both groups come back in one resolution.
 *
 * Two edges. NOBODY can focus the target (a suspected contact the side cannot
 * yet shoot, or only the wrong weapons): null, so the caller falls through to
 * the ordinary attack-move, which is what the fire panel's footer already
 * promises. And somebody can focus it but NOBODY can hurt it (R-1): the click
 * is refused outright (`cantPenetrate`) with a reason, the deny cue and the
 * `blocked` cursor (R-17), rather than sending a squad to plink at a tank.
 *
 * `at` is the target's own position (R-18): the remainder's attack-move and
 * the order marker go there, and only when a focus resolves. The ROE tier is
 * read there too (M-1): once the rung answers, the order is about the target,
 * so a target inside a flagged zone reads `protected` however far outside it
 * the click's ground point landed, and one outside a zone does not borrow the
 * tier of the ground the click happened to meet.
 *
 * Shift never reaches here (T-D9): a queued click keeps its appended
 * attack-move.
 */
function resolveFocus(
  world: IntentWorld,
  ids: number[],
  target: number,
  at: { x: number; y: number }
): Resolution | null {
  const able = ids.filter((i) => world.canFocus(i, target));
  if (able.length === 0) return null;
  const roe = roeTierAt(world, at.x, at.y);
  const firing = able.filter((i) => world.focusHurts(i, target));
  if (firing.length === 0) {
    return {
      intents: [],
      roe,
      marker: false,
      cantPenetrate: true,
      note: { text: t('intent.cantPenetrate'), tone: 'mute' },
    };
  }
  const firingSet = new Set(firing);
  // The rest advance to the target's tile -- except those inside a building,
  // which keep their post silently (R-20: the order would empty it), and, GH-3436, an aircraft being rearmed,
  // which keeps the order it is holding.
  const rest = haltTargets(
    ids.filter((i) => !firingSet.has(i) && world.rearming?.(i) !== true),
    (i) => world.garrisoned(i)
  );
  const intents: PlayerIntent[] = [{ kind: 'attack', ids: firing, target }];
  if (rest.length > 0) intents.push({ kind: 'order', verb: 'attackMove', ids: rest, x: at.x, y: at.y, append: false });
  // The lead's ruling of 4 Nov: a tank whose gun is out takes the order, cannot fire it, and the sim holds it where it
  // stands (`stepFocus` stops a firepower-killed shooter). Say so, rather than leave the click looking ignored; a
  // plain move order still drives it, which is the card's own "can still drive".
  const gunOut = firing.some((i) => world.gunOut?.(i) === true);
  return {
    intents,
    roe,
    marker: true,
    at,
    ...(gunOut ? { note: { text: t('intent.attack.gunOut'), tone: 'info' as const } } : {}),
  };
}

/**
 * What a click means once the Move order is armed (L1 reopened, 2026-10-11).
 *
 * Every right-click is an attack-move, and a fighting attack-mover stays and
 * fights, so a player had no way to just pull a unit out. This is the other
 * order: the sim's plain `move`, to the GROUND under the pointer. It is not
 * `resolvePointer` with a different verb, on purpose -- the structure, tunnel
 * and protected-site rungs are all ways of attacking something, and a plain
 * move onto a building is no order at all, so a blocked tile is refused here
 * exactly as K-08 refuses it for every other order (a flyer, which a rock does
 * not stop, keeps the order). Shift queues, as it does for any order.
 *
 * Pure, and the one decision for three callers: the left click, the right
 * click and the hover cursor, which draws this resolution rather than guessing.
 */
export function resolveMoveOrder(
  world: IntentWorld,
  ctx: { ids: number[]; x: number; y: number; append: boolean }
): Resolution {
  const { ids, x, y, append } = ctx;
  const roe = roeTierAt(world, x, y);
  if (ids.length === 0) return { intents: [], roe, marker: false };
  const ground = world.groundAt(x, y);
  if (ground !== 'open' && !ids.some((i) => world.flies(i))) {
    return {
      intents: [],
      roe,
      marker: false,
      groundRefused: ground,
      note: { text: t(ground === 'offmap' ? 'intent.ground.offmap' : 'intent.ground.blocked'), tone: 'mute' },
    };
  }
  return { intents: [{ kind: 'order', verb: 'move', ids, x, y, append }], roe, marker: true };
}

/** `issueOrder` for the armed Move: resolve, dispatch, note, mark, deny. */
export function issueMove(
  world: IntentWorld,
  sink: OrderSink,
  ids: number[],
  x: number,
  y: number,
  mods: { append: boolean }
): Resolution {
  const res = resolveMoveOrder(world, { ids, x, y, append: mods.append });
  for (const intent of res.intents) sink.dispatch(intent);
  if (res.note) sink.note(res.note.text, res.note.tone);
  if (res.marker) sink.marker(x, y);
  if (orderDenied(res, ids.length)) sink.deny();
  return res;
}

export interface KeyContext {
  ids: number[];
  /** Where the cursor is, for smoke. Ignored by mount and dismount. */
  x: number;
  y: number;
  isCarrier(id: number): boolean;
  canEmbark(id: number): boolean;
  canSmoke(id: number): boolean;
  passengerCount(id: number): number;
  /** GH-698: a carrier that flies (the Yanshuf). It lands to take riders aboard
   *  and lands to unload, so the verb's note says so. Absent reads as never. */
  isAirCarrier?(id: number): boolean;
  /** GH-698 unload-at-point: `dismount` at (x, y) -- the armed Unload's click. The air carriers land
   *  there; a ground carrier in the same selection unloads where it stands. Absent: the plain dismount. */
  atPoint?: boolean;
}

/**
 * The three verbs the keyboard owns, resolved through the same door as the
 * mouse. Their bindings are unchanged — g, u and f still trigger them. What
 * moves is the decision, so that slice 2's cursor can ask what `g` would do
 * right now instead of re-deriving the eligibility rules a second time.
 */
export function resolveKeyVerb(
  world: IntentWorld,
  verb: 'mount' | 'dismount' | 'smoke',
  ctx: KeyContext
): Resolution {
  const free: RoeTier = 'free';
  if (verb === 'mount') {
    const { carrier, riders } = sortMount(ctx.ids, ctx.isCarrier, ctx.canEmbark);
    if (carrier === undefined || riders.length === 0) {
      return {
        intents: [],
        roe: free,
        marker: false,
        note: { text: t('intent.load.needsTransport'), tone: 'mute' },
      };
    }
    // GH-972: more than one carrier selected means the riders spread across them (the sim picks the ground ones).
    const carriers = ctx.ids.filter(ctx.isCarrier);
    return {
      intents: [{ kind: 'mount', riders, carrier, ...(carriers.length >= 2 ? { carriers } : {}) }],
      roe: free,
      marker: false,
      note: { text: t(ctx.isAirCarrier?.(carrier) === true ? 'intent.load.airLanding' : 'intent.load.mounting'), tone: 'info' },
    };
  }
  if (verb === 'dismount') {
    const carriers = ctx.ids.filter((i) => ctx.passengerCount(i) > 0);
    // Pass K: a refused verb says why, like mount and smoke beside it -- this
    // one used to do nothing at all, which reads as a dead key.
    if (carriers.length === 0) {
      return { intents: [], roe: free, marker: false, note: { text: t('intent.dismount.none'), tone: 'mute' } };
    }
    if (ctx.atPoint === true) {
      const air = carriers.filter((i) => ctx.isAirCarrier?.(i) === true);
      const ground = carriers.filter((i) => ctx.isAirCarrier?.(i) !== true);
      // Past the edge is refused, as smoke's point is: the clamp would land them somewhere not clicked.
      if (air.length > 0 && world.groundAt(ctx.x, ctx.y) === 'offmap') {
        return { intents: [], roe: free, marker: false, groundRefused: 'offmap', note: { text: t('intent.ground.offmap'), tone: 'mute' } };
      }
      if (air.length > 0) {
        return {
          intents: [
            { kind: 'dismount', carriers: air, x: ctx.x, y: ctx.y },
            ...(ground.length > 0 ? [{ kind: 'dismount' as const, carriers: ground }] : []),
          ],
          roe: free,
          marker: true,
          note: { text: t('intent.dismount.atPoint'), tone: 'info' },
        };
      }
    }
    return {
      intents: [{ kind: 'dismount', carriers }],
      roe: free,
      marker: false,
      // GH-698: only when every carrier unloading flies; a mixed lift reads as the plain dismount.
      note: {
        text: t(carriers.every((i) => ctx.isAirCarrier?.(i) === true) ? 'intent.dismount.airLanding' : 'intent.dismount'),
        tone: 'info',
      },
    };
  }
  const smokers = ctx.ids.filter((i) => ctx.canSmoke(i));
  if (smokers.length === 0) {
    return {
      intents: [],
      roe: free,
      marker: false,
      note: { text: t('intent.smoke.none'), tone: 'mute' },
    };
  }
  // Smoke aimed past the edge is refused, as K-08 refuses a ground unit's
  // order there. Clamping would move the screen's centre (a different
  // outcome), and the ownership check would drop it silently anyway.
  if (world.groundAt(ctx.x, ctx.y) === 'offmap') {
    return {
      intents: [],
      roe: free,
      marker: false,
      groundRefused: 'offmap',
      note: { text: t('intent.ground.offmap'), tone: 'mute' },
    };
  }
  return {
    intents: [{ kind: 'smoke', ids: smokers, x: ctx.x, y: ctx.y }],
    roe: free,
    marker: true,
  };
}

/**
 * Where a resolved right-click's three outputs go.
 *
 * Named separately from the sim's `CommandSink` because none of these three
 * is a command: `dispatch` is the app's own intent stream (the tutorial
 * listens to it), `note` is the HUD, and `marker` is the renderer. Keeping
 * them as one interface is what lets `issueOrder` below be the single
 * carrying-out that both pointing surfaces call.
 */
export interface OrderSink {
  dispatch(intent: PlayerIntent): void;
  note(text: string, tone: 'info' | 'mute'): void;
  marker(x: number, y: number): void;
  /** The order resolved to nothing (`orderDenied`): the deny cue (polish
   *  pass F). Before it, a refused click was silent and only the cursor said
   *  so -- and the cursor is gone the moment the click lands. */
  deny(): void;
}

/**
 * Did a click with `selected` units under command come to nothing? Either a
 * protected structure refused it (`refused`), or units were selected and not
 * one intent came of it, or the only thing that came of it was the halt of
 * units with no rounds left for the enemy it picked (`outOfRounds: 'all'`). An empty selection is not a denial -- there was no
 * order to refuse -- and neither is an armed support call, whose acceptance
 * only the runtime knows.
 */
export function orderDenied(res: Resolution, selected: number): boolean {
  if (res.armed) return false;
  if (res.refused === true) return true;
  // GH-3282: only the stay-put halt of units with no rounds came of the click.
  if (res.outOfRounds === 'all') return selected > 0;
  return selected > 0 && res.intents.length === 0;
}

/**
 * Carry out what a right-click at a tile means, whatever surface it arrived
 * on -- the battlefield canvas, or the minimap since Task 10.
 *
 * `resolvePointer` was already the one DECISION; this is the one ACTION, and
 * it exists because the five lines that follow a resolution (dispatch every
 * intent, show the note, drop the marker) are exactly the sort of thing a
 * second surface copies and then quietly diverges from. The divergence that
 * matters is invisible on open ground: a minimap click that skipped the
 * resolver would attack a protected structure without the Alt override and
 * without the note, and the player would learn about it in the debrief.
 *
 * `armed` is always null here, deliberately and not by omission. Only
 * pointerup's LEFT click may spend an armed support call; a right-click made
 * while a call is armed must give the ordinary order it looks like. Neither
 * surface gets to decide that for itself.
 *
 * Returns the `Resolution` so a caller that wants more than the three
 * standard effects -- the cursor, say -- can have it without resolving twice.
 */
export function issueOrder(
  world: IntentWorld,
  sink: OrderSink,
  ids: number[],
  x: number,
  y: number,
  mods: {
    append: boolean;
    confirm: boolean;
    hostile?: number;
    hostileAt?: { x: number; y: number };
    wounded?: number;
    woundedAt?: { x: number; y: number };
    damaged?: number;
    damagedAt?: { x: number; y: number };
  }
): Resolution {
  const res = resolvePointer(world, {
    ids,
    x,
    y,
    append: mods.append,
    armed: null,
    confirm: mods.confirm,
    ...(mods.hostile !== undefined ? { hostile: mods.hostile } : {}),
    ...(mods.hostileAt !== undefined ? { hostileAt: mods.hostileAt } : {}),
    ...(mods.wounded !== undefined ? { wounded: mods.wounded } : {}),
    ...(mods.woundedAt !== undefined ? { woundedAt: mods.woundedAt } : {}),
    ...(mods.damaged !== undefined ? { damaged: mods.damaged } : {}),
    ...(mods.damagedAt !== undefined ? { damagedAt: mods.damagedAt } : {}),
  });
  for (const intent of res.intents) sink.dispatch(intent);
  if (res.note) sink.note(res.note.text, res.note.tone);
  if (res.marker) sink.marker(res.at?.x ?? x, res.at?.y ?? y);
  if (orderDenied(res, ids.length)) sink.deny();
  return res;
}

/** The tier of whatever is under the pointer. A mission-flagged zone is
 *  protected regardless of what stands on it. */
function roeTierAt(world: IntentWorld, x: number, y: number): RoeTier {
  if (world.inFlaggedZone(x, y)) return 'protected';
  const struct = world.structureAt(x, y);
  if (struct < 0) return 'free';
  if (world.isProtected(struct)) return 'protected';
  return world.structureRoePenalty(struct) > 0 ? 'costly' : 'free';
}

/** Pass K: the halt key with nothing of ours selected used to do nothing, in
 *  silence. It still dispatches nothing; it now says what the key wants. */
export function haltNote(
  mine: number,
  outside: number = mine,
): { text: string; tone: 'mute' } | null {
  if (mine <= 0) return { text: t('intent.halt.none'), tone: 'mute' };
  if (outside <= 0) return { text: t('intent.halt.garrisoned'), tone: 'mute' };
  return null;
}

/** Which of the selected ids the halt key may be handed. The sim's `halt`
 *  ejects a garrisoned unit (`leaveStructure`), so H would empty a building;
 *  a unit inside is already holding, so it is left out here and the sim is
 *  untouched (the lead's ruling, 2026-10-11). Leaving stays a move order. */
export function haltTargets(ids: readonly number[], isGarrisoned: (id: number) => boolean): number[] {
  return ids.filter((i) => !isGarrisoned(i));
}
