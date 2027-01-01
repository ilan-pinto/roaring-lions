/**
 * The pointer, read once for both the hover cursor and the click (WP-P4).
 *
 * `main.ts`'s `updateHover` used to do this inline: screen to ground, the
 * nearest hostile, the resolver, the cursor. The click did its own screen to
 * ground. Two things moved here, so a test can drive them from a screen
 * pixel through the real projection with no browser, and so the click and
 * the cursor that predicts it read one function:
 *
 * - PA-14: a pixel that shows a building's upper wall used to resolve to the
 *   hidden ground BEHIND the building (`screenToWorld` meets the ground, and
 *   the wall is in the way). `pointerPoint` asks the renderer which building
 *   the pixel shows first, and resolves the click to that building.
 * - PA-08: what the cursor names over an enemy. `advance` while a right-click
 *   there is an attack-move to the tile (a suspected contact), `attack` when
 *   it is a targeted order (GH-420). That rule is `cursor.ts`'s; this is the
 *   path that reaches it.
 *
 * No DOM. `Sim` is read, never written.
 */
import { ONE, WOUND_DOWN, WOUND_NONE, WOUND_STABILISED, fx, type Sim, type SupportKind } from '@lions/sim';
import { heldBuilding, heldShown, isHostileSide, isOwnSide } from '@lions/render';
import type { BreachTarget, BreachWorld } from './breach';
import { resolveMoveOrder, resolvePointer, type IntentWorld, type Resolution } from './intents';
import { badgeFor, cursorFor, cursorKey, type CursorHints, type CursorName } from './cursor';
import { resolveFormationOrder } from './formation';
import type { FormationClosedReason } from '../net/versus-formations';
import type { FormationId } from '../ui/formation-model';
import { formationClassOfUnit } from '../ui/formation-sim';
import { roleBucket } from '../ui/role';
import { wholeOrderPinned } from '../ui/pinned';

/**
 * The resolver's view of a real `Sim` -- the one adapter, so the click, the
 * hover cursor and a spec ask the same object the same questions. Both
 * `structureAt` and `tunnelAt` take integer tiles; the pointer's world point
 * is fractional, so both floor here rather than in the sim (Math is banned
 * in packages/sim/src -- invariant 2). `inFlaggedZone` is the caller's: a
 * mission's declared zones, or the sandbox's synthesised ones.
 */
export function simIntentWorld(sim: Sim, inFlaggedZone: (x: number, y: number) => boolean, viewer = 0, versusRoom = false): IntentWorld {
  return {
    structureAt: (x, y) => sim.structureAt(Math.floor(x), Math.floor(y)),
    // GH-681, the fog audit: the route under the pointer that THIS seat has
    // identified (`Sim.tunnelAt` asks side 0's contact, which in a room is
    // the other seat's knowledge when this seat is side 1).
    tunnelAt: (x, y) => identifiedRouteAt(sim, viewer, Math.floor(x), Math.floor(y)),
    ownRouteEndAt: (x, y) => ownRouteEndAt(sim, viewer, x, y),
    canEnterTunnel: (i) => canEnterTunnel(sim, i),
    isProtected: (s) => sim.isProtected(s),
    structureRoePenalty: (s) => sim.structureRoePenalty(s),
    garrisonFree: (s) => sim.garrisonFree(s),
    canDemolish: (i) => sim.unitTypes[sim.state.typeIdx[i]].canDemolish,
    canGarrison: (i) => sim.unitTypes[sim.state.typeIdx[i]].canGarrison,
    canTunnelCharge: (i) => sim.unitTypes[sim.state.typeIdx[i]].canTunnelCharge,
    // GH-7 S5: the device this seat knows of under the pointer, read at THIS seat's contact level.
    knownDeviceAt: (x, y) => knownDeviceAt(sim, viewer, Math.floor(x), Math.floor(y)),
    canDefuse: (i) => sim.unitTypes[sim.state.typeIdx[i]].canDefuse,
    inFlaggedZone,
    groundAt: (x, y) => {
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      if (tx < 0 || ty < 0 || tx >= sim.width || ty >= sim.height) return 'offmap';
      return sim.blocked[ty * sim.width + tx] !== 0 ? 'blocked' : 'open';
    },
    flies: (i) => sim.unitTypes[sim.state.typeIdx[i]].isAir,
    // GH-420: the sim's own filter, so the split the click makes and the
    // sim's refusal cannot drift (R-8). Read-only queries.
    canFocus: (i, target) => sim.canFocus(i, target),
    focusHurts: (i, target) => sim.focusHurts(i, target),
    // The lead's ruling of 4 Nov: the sim's own component flag, the one the card's "Gun out" reads.
    gunOut: (i) => sim.state.firepowerKilled[i] === 1,
    // GH-3282: the sim's own answer to "is an empty weapon all that refuses this order" (`emptyFor`), so the click and the sim's
    // refusal cannot drift. A read-only query, false in every world with no weapon magazine.
    outOfRounds: (i, target) => sim.emptyFor(i, target),
    // GH-3436: the sim's own answer to "is this aircraft on its pad having its stores filled".
    rearming: (i) => sim.isRearming(i),
    // GH-3451: read off the unit's own data: no weapon, and either a ground vehicle (the sim's `wheeled`) or a carrier with
    // seats (the medevac helicopter). The recon drone and dog are neither: going to look is their job.
    unarmedVehicle: (i) => {
      const type = sim.unitTypes[sim.state.typeIdx[i]];
      return type.weapons.length === 0 && ((type.wheeled && !type.isAir) || type.transportSlots > 0);
    },
    // In a versus room only your own side's wounded are a target (the lead, 30 Oct 2026): the receiver drops the
    // rest on both machines (`validateCommand`), so the click must not offer it.
    // GH-1946: the sim's own tend gate (a medic that can, a squad that is damaged and its own).
    canTend: (i, target) => sim.canTend(i, target),
    // GH-10 S4: the sim's own repair gate (a fit repairer, an own damaged ground vehicle on the surface). Closed in a versus room by S3's
    // roster strip, so it answers false there with no rule of its own here.
    canRepair: (i, target) => sim.canRepairHull(i, target),
    canRescue: (i, target) => sim.canRescue(i, target) && (!versusRoom || sim.state.side[target] === sim.state.side[i]),
    // The same test H uses (`haltTargets`): a unit inside a building holds.
    garrisoned: (i) => sim.state.garrisonedIn[i] >= 0,
  };
}

/**
 * GH-3031: what structure `s` is to `viewer` for the armed Breach button (`input/breach.ts`), as the viewer may know it.
 *
 * "Shown as held by an enemy" is the banner's own rule (`heldBuilding` and `heldShown`, the one the minimap outline and
 * the HUD's "2 / 4 inside" read): a building held by someone else counts only while a tile of it is in sight, so the
 * button can never be a way to read a garrison off the dark. `unfit` is asked before `enemy` on purpose: a per-tile
 * work (a sandbag post) can hold a man, and the button promises that the building stands.
 *
 * This words the click. It does not decide the breach: the sim accepts or drops the order on its own rules, and
 * `pointer-breach.test.ts` holds this answer against a real `Sim` for every shipped structure type.
 */
export function breachTargetOf(sim: Sim, s: number, viewer: number, isVisible: (wx: number, wy: number) => boolean): BreachTarget {
  const str = sim.structures;
  const held = heldBuilding(sim, s, sim.entityCount);
  const shown = held !== null && heldShown(sim, held, viewer, isVisible) ? held : null;
  if (isOwnSide(str.owner[s], viewer) || isOwnSide(sim.structureProducesFor(s), viewer) || (shown !== null && isOwnSide(shown.holder, viewer))) return 'yours';
  const type = sim.structureTypes[str.typeIdx[s]];
  if (type.perTile || type.garrisonSlots === 0 || str.progress[s] < ONE) return 'unfit';
  return shown !== null && isHostileSide(shown.holder, viewer) ? 'enemy' : 'empty';
}

/** The armed Breach button's view of a real `Sim`: the one adapter, for the click and the hover alike. */
export function simBreachWorld(sim: Sim, viewer: number, isVisible: (wx: number, wy: number) => boolean): BreachWorld {
  return {
    structureAt: (x, y) => sim.structureAt(Math.floor(x), Math.floor(y)),
    canBreach: (i) => sim.unitTypes[sim.state.typeIdx[i]].canBreach,
    targetOf: (s) => breachTargetOf(sim, s, viewer, isVisible),
  };
}

/**
 * The route under integer tile (`tx`, `ty`) that side `viewer` holds
 * identified, or -1: `Sim.tunnelAt`'s rule (alive, contact level 2, the tile
 * on the route) asked for the viewer instead of side 0. For viewer 0 it is
 * the same answer, route for route.
 */
export function identifiedRouteAt(sim: Sim, viewer: number, tx: number, ty: number): number {
  if (tx < 0 || ty < 0 || tx >= sim.width || ty >= sim.height) return -1;
  for (let r = 0; r < sim.tunnelCount; r++) {
    if (sim.tnAlive[r] === 1 && sim.tunnelContactLevel(viewer, r) === 2 && sim.tunnelUnderTile(r, tx, ty)) return r;
  }
  return -1;
}

/**
 * GH-7 S5: the armed device on integer tile (`tx`, `ty`) that side `viewer` knows of -- suspected (contact level 1) or
 * identified (2) -- or null. A device sits at its tile's centre (`Sim.addDevice`), so the tile is the pick. A device the side
 * has not suspected reads exactly as an empty tile: the pointer must never be a way to find one (S3's note 3).
 */
export function knownDeviceAt(sim: Sim, viewer: number, tx: number, ty: number): { device: number; identified: boolean } | null {
  for (let d = 0; d < sim.deviceCount; d++) {
    if (!sim.deviceAlive(d)) continue;
    const level = sim.deviceContactLevel(viewer, d);
    if (level === 0) continue;
    const at = sim.deviceInfo(d);
    if (Math.floor(fx.toNumber(at.x)) === tx && Math.floor(fx.toNumber(at.y)) === ty) return { device: d, identified: level === 2 };
  }
  return null;
}

/** How near a route end's tile centre a right-click must land to name that
 *  end (GH-681): one tile, the reach the sim's own `enterTunnel` snaps to
 *  (`TUNNEL_ENTER_RANGE_SQ`). */
export const ROUTE_END_PICK_TILES = 1;

/**
 * GH-681: the route whose mouth or vent the point (`x`, `y`) is within
 * `ROUTE_END_PICK_TILES` of, among the routes side `viewer` OWNS and could
 * send a unit down (alive, vent open), or -1. The nearest end wins. In
 * single-player, and for the KDF seat, no route is owned, so this is always
 * -1 and the enter verb never appears (T-R4).
 */
export function ownRouteEndAt(sim: Sim, viewer: number, x: number, y: number): number {
  let best = -1;
  let bestD = ROUTE_END_PICK_TILES * ROUTE_END_PICK_TILES;
  for (let r = 0; r < sim.tunnelCount; r++) {
    if (sim.tunnelOwner(r) !== viewer || sim.tnAlive[r] === 0 || sim.tnVentOpen[r] === 0) continue;
    const mouth = sim.tunnelPointAt(r, 0);
    const ends: readonly (readonly [number, number])[] = [
      [fx.toNumber(mouth[0]) + 0.5, fx.toNumber(mouth[1]) + 0.5],
      [fx.toNumber(sim.tunnelVent(r)[0]), fx.toNumber(sim.tunnelVent(r)[1])],
    ];
    for (const [ex, ey] of ends) {
      const d = (ex - x) * (ex - x) + (ey - y) * (ey - y);
      if (d <= bestD) {
        bestD = d;
        best = r;
      }
    }
  }
  return best;
}

/** GH-681: may unit `id` go down a route at all? The sim's own `enterTunnel`
 *  test, read-only: foot (not air, not `mobility.wheeled`) and not carried.
 *  Routed and owner checks are the sim's; a refused id changes nothing. */
export function canEnterTunnel(sim: Sim, id: number): boolean {
  const type = sim.unitTypes[sim.state.typeIdx[id]];
  return !type.isAir && !type.wheeled && sim.state.carriedBy[id] < 0;
}

/** What the pointer needs from the renderer: projection, the unit a pixel
 *  shows, and visibility -- the questions only the renderer can answer -- plus the side this screen
 *  commands (`viewerSideOf`, network design §5.1), which decides who counts
 *  as an enemy under the pointer. */
export interface PointerView {
  screenToWorld(px: number, py: number): { x: number; y: number };
  structureAtScreen(px: number, py: number): number;
  isVisible(wx: number, wy: number): boolean;
  /** The unit a click at this pixel picks within `radiusTiles` of its drawn
   *  body (`Renderer.unitAtScreen`, PR 534), or -1. ANY unit, own or enemy,
   *  visible or not: `pointerPoint` filters. */
  unitAtScreen(px: number, py: number, radiusTiles: number): number;
  readonly viewer: number;
}

/**
 * How near a pixel must land to an enemy's drawn body to be an order on it
 * (GH-420, R-23): half a tile, `hostileUnder`'s generosity before the body
 * pick. The same body segment a left-click selects by, asked tighter -- the
 * left-click keeps its 1.2 tiles -- so a right-click on ground a tile from an
 * identified enemy is still an attack-move to that ground, as it was, and not
 * a fire order (or an R-1 refusal) the player did not point at.
 */
export const ORDER_PICK_RADIUS_TILES = 0.5;

/** GH-1946: how near the ground under the pixel a casualty must lie to be picked over the squad standing on him: a tile and a half's worth of body, no more
 *  than the order pick, so a click meant for ground beside him is still that ground. */
export const WOUNDED_PICK_RADIUS_TILES = 0.7;

/**
 * The enemy the pixel shows, or -1 (GH-420, R-13). One id for the hover, the
 * fire panel, the cursor and the click: the unit the renderer's own pick
 * names (PR 534: measured against the ground each unit's drawn body hides, so a
 * click on a body in a group is that body and not the ground behind it) at
 * `ORDER_PICK_RADIUS_TILES`, kept only if it is alive, hostile to `viewer` --
 * never own, never a civilian, side 2 is never an aimpoint -- and standing
 * where `isVisible` says it is drawn. The visibility check is the fog guard
 * that `hostileUnder` carried: in a versus room sweeping the cursor over fog
 * must not locate a hidden defender through the fire panel.
 */
function enemyAt(view: PointerView, sim: Sim, px: number, py: number): number {
  const hit = view.unitAtScreen(px, py, ORDER_PICK_RADIUS_TILES);
  if (hit < 0 || hit >= sim.entityCount) return -1;
  if (sim.state.alive[hit] === 0 || !isHostileSide(sim.state.side[hit], view.viewer)) return -1;
  return view.isVisible(fx.toNumber(sim.state.posX[hit]), fx.toNumber(sim.state.posY[hit])) ? hit : -1;
}

/**
 * The wounded entity the pixel shows, or -1 (GH-707): the unit `unitAtScreen` picks at the order
 * radius, kept only if it is alive, down (a `wounded`-role unit, or any unit the sim holds at
 * DOWN or STABILISED -- a civilian downed in place), not carried, and standing where `isVisible`
 * says it is drawn. ANY side: a medic rescues the enemy's wounded too (D2).
 */
function woundedAtPixel(view: PointerView, sim: Sim, px: number, py: number): number {
  const st = sim.state;
  const standing = (i: number): boolean => {
    if (i < 0 || i >= sim.entityCount) return false;
    if (st.alive[i] === 0 || st.carriedBy[i] >= 0) return false;
    const down = st.woundState[i] === WOUND_DOWN || st.woundState[i] === WOUND_STABILISED;
    if (!down && !sim.unitTypes[st.typeIdx[i]].isWounded) return false;
    return view.isVisible(fx.toNumber(st.posX[i]), fx.toNumber(st.posY[i]));
  };
  const hit = view.unitAtScreen(px, py, ORDER_PICK_RADIUS_TILES);
  if (standing(hit)) return hit;
  // GH-1946: a man who fell where his squad stands lies UNDER it, and the renderer's pick names the squad (a tile's worth of bodies, one pick).
  // So the ground under the pixel is asked as well: the nearest casualty within `WOUNDED_PICK_RADIUS_TILES` of it wins over whoever stands on him.
  // A casualty is a small target on the ground, and the rescue rung that reads this needs a medic in the selection, so no other order moves.
  const g = view.screenToWorld(px, py);
  let best = -1;
  let bestD = WOUNDED_PICK_RADIUS_TILES * WOUNDED_PICK_RADIUS_TILES;
  for (let i = 0; i < sim.entityCount; i++) {
    if (!standing(i)) continue;
    const dx = fx.toNumber(st.posX[i]) - g.x;
    const dy = fx.toNumber(st.posY[i]) - g.y;
    const d = dx * dx + dy * dy;
    if (d <= bestD) { best = i; bestD = d; }
  }
  return best;
}

/**
 * GH-1946: the own unit the pixel shows, or -1 -- the `unitAtScreen` pick at the order radius, kept only if it is alive, of the viewer's side, not a
 * wounded body, and standing where `isVisible` says it is drawn. Whether a selected medic can tend it, and whether it is damaged at all, is the sim's
 * (`canTend`), asked by the resolver: this is only the pick.
 */
function ownUnitAtPixel(view: PointerView, sim: Sim, px: number, py: number): number {
  const hit = view.unitAtScreen(px, py, ORDER_PICK_RADIUS_TILES);
  if (hit < 0 || hit >= sim.entityCount) return -1;
  const st = sim.state;
  if (st.alive[hit] === 0 || st.side[hit] !== view.viewer || st.carriedBy[hit] >= 0) return -1;
  if (st.woundState[hit] !== WOUND_NONE || sim.unitTypes[st.typeIdx[hit]].isWounded) return -1;
  return view.isVisible(fx.toNumber(st.posX[hit]), fx.toNumber(st.posY[hit])) ? hit : -1;
}

/** Where an order given at this pixel goes, and what the pointer is over. */
export interface PointerPoint {
  /** Where the pixel's ray meets the ground (`screenToWorld`). */
  readonly ground: { x: number; y: number };
  /** The point an order resolves at: `ground`, or the centre of the building
   *  whose wall the pixel shows -- whether or not an enemy was picked (R-24).
   *  NEVER the picked enemy's position (R-18): an enemy that cannot be
   *  focused must leave the structure, tunnel and zone rungs, and the armed
   *  Move, exactly as they are without the pick. */
  readonly x: number;
  readonly y: number;
  /** The enemy the pixel shows (`unitAtScreen` at `ORDER_PICK_RADIUS_TILES`),
   *  or -1. */
  readonly hostile: number;
  /** Where that enemy stands, or null. Only the hostile rung reads it, once
   *  it resolves a focus (`PointerContext.hostileAt`). */
  readonly hostileAt: { x: number; y: number } | null;
  /** The own unit the pixel shows (GH-1946), or -1: a tend target when a medic is selected. */
  readonly damaged: number;
  /** Where it stands, or null. */
  readonly damagedAt: { x: number; y: number } | null;
  /** The wounded entity the pixel shows (GH-707), or -1. */
  readonly wounded: number;
  /** Where he lies, or null. */
  readonly woundedAt: { x: number; y: number } | null;
  /** The building the pixel shows above its footprint, or -1 when the click
   *  is on the ground (including on a footprint the ground pick reached).
   *  Independent of `hostile`. */
  readonly facade: number;
}

/**
 * The PA-14 rule. A pixel that shows a standing building's wall or roof
 * resolves to that building's footprint centre, so the resolver sees the
 * building -- garrison, demolish or an attack-move onto it, whatever the
 * cursor would say over its footprint -- rather than the ground behind it.
 * A ground point already on that building's footprint needs nothing.
 *
 * A picked enemy does not switch it off (R-24). The enemy travels apart, as
 * `hostile`/`hostileAt`, and the resolver's hostile rung comes before its
 * structure rung: an enemy somebody selected can focus still wins (its
 * occlusion outline draws through the wall, so the player can see what they
 * are pointing at), and one nobody can -- a suspected contact at the wall's
 * foot -- leaves the click the building's, exactly as with no enemy there.
 * Before R-24 any picked enemy kept the ground point, which for a wall pixel
 * is the hidden ground BEHIND the building: an attack-move round the back.
 */
export function pointerPoint(view: PointerView, sim: Sim, px: number, py: number): PointerPoint {
  const ground = view.screenToWorld(px, py);
  const hostile = enemyAt(view, sim, px, py);
  const hostileAt =
    hostile >= 0 ? { x: fx.toNumber(sim.state.posX[hostile]), y: fx.toNumber(sim.state.posY[hostile]) } : null;
  const wounded = woundedAtPixel(view, sim, px, py);
  const woundedAt =
    wounded >= 0 ? { x: fx.toNumber(sim.state.posX[wounded]), y: fx.toNumber(sim.state.posY[wounded]) } : null;
  const damaged = ownUnitAtPixel(view, sim, px, py);
  const damagedAt =
    damaged >= 0 ? { x: fx.toNumber(sim.state.posX[damaged]), y: fx.toNumber(sim.state.posY[damaged]) } : null;
  const s = view.structureAtScreen(px, py);
  // GH-681: a shaft of the seat's OWN route outranks the wall in front of it.
  // Tel Marum's Sarim mouths stand a tile from the camp, whose wall covers
  // the mouth's pixels from the game camera; without this the right-click
  // went to the camp's centre, more than a tile from the mouth, and the
  // enter verb could never be reached by pointing at the shaft. Never true
  // in single-player or for the KDF seat (no owned route).
  const atOwnShaft = ownRouteEndAt(sim, view.viewer, ground.x, ground.y) >= 0;
  if (atOwnShaft || s < 0 || sim.structures.alive[s] !== 1 || sim.structureAt(Math.floor(ground.x), Math.floor(ground.y)) === s) {
    return { ground, x: ground.x, y: ground.y, hostile, hostileAt, wounded, woundedAt, damaged, damagedAt, facade: -1 };
  }
  const st = sim.structures;
  return {
    ground,
    x: (st.minX[s] + st.maxX[s] + 1) / 2,
    y: (st.minY[s] + st.maxY[s] + 1) / 2,
    hostile,
    hostileAt,
    wounded,
    woundedAt,
    damaged,
    damagedAt,
    facade: s,
  };
}

/** Everything else the hover cursor reads that the resolver does not. */
export interface CursorContext {
  /** The player's living selection. */
  readonly ids: number[];
  readonly armed: SupportKind | null;
  /** Alt held. */
  readonly confirm: boolean;
  readonly armedSmoke: boolean;
  /** The plain Move order is armed: the click is a move to the ground, so the
   *  cursor reads `resolveMoveOrder`, not the attack-move resolver. Optional
   *  so the other callers compile and read unchanged. */
  readonly armedMove?: boolean;
  /** F4: Set rally is armed -- would a rally stand at this tile point? Null or
   *  absent when no rally is armed. Read at `p` (the `pointerPoint` rule), the
   *  point the click would send. */
  readonly rallyAt?: ((x: number, y: number) => boolean) | null;
  /** An armed patrol (Lane A mock): may a waypoint go at this point
   *  (`patrolPointOk`)? Absent or null: not armed. */
  readonly patrolAt?: ((x: number, y: number) => boolean) | null;
  /** An armed combat formation (GH-859 P1a): which one, who it would be handed (the caller's
   *  `formationIds`-filtered selection) and whether formations are open in this room
   *  (`formationsOpenIn`). The cursor reads `resolveFormationOrder`, the click's own resolver.
   *  Absent or null: not armed. */
  readonly armedFormation?: { readonly id: FormationId; readonly ids: number[]; readonly open: boolean; readonly reason?: FormationClosedReason } | null;
  /** The armed Breach button (GH-3031): would a click at this point send a breach (`resolveBreachOrder`)? Absent or
   *  null: not armed. */
  readonly breachAt?: ((x: number, y: number) => boolean) | null;
}

export interface CursorRead {
  readonly res: Resolution;
  readonly hints: CursorHints;
  readonly name: CursorName;
  /** What `canvas.dataset.cursor` carries, and `__lions.cursorKey()` reads. */
  readonly key: string;
}

/**
 * The cursor for an order at `p` -- the resolver the click uses, ranked by
 * `cursor.ts`. `append` is always false: the hover cursor does not depend on
 * Shift, and passing the live Shift state would make the cursor flicker
 * while a player queues waypoints.
 */
export function cursorAt(sim: Sim, world: IntentWorld, p: PointerPoint, ctx: CursorContext): CursorRead {
  const armedMove = ctx.armedMove === true && ctx.armed === null;
  // F4: an armed rally is nobody's order -- the selection does not move, so it
  // is resolved with no ids and wears no role badge.
  const rallyAt = ctx.armed === null ? (ctx.rallyAt ?? null) : null;
  // An armed patrol is the same shape: the click places a waypoint, not an order.
  const patrolAt = ctx.armed === null && rallyAt === null ? (ctx.patrolAt ?? null) : null;
  // And an armed breach: the click is a breach or nothing, never the order a right-click would give here.
  const breachAt = ctx.armed === null && rallyAt === null && patrolAt === null ? (ctx.breachAt ?? null) : null;
  const ids = rallyAt !== null || patrolAt !== null || breachAt !== null ? [] : ctx.ids;
  // An armed formation spends the click as a march: the plain move's ground, the formation's verb.
  const formation = ctx.armed === null && rallyAt === null && patrolAt === null && breachAt === null ? (ctx.armedFormation ?? null) : null;
  const res = formation !== null
    ? resolveFormationOrder(world, { ids: formation.ids, formation: formation.id, x: p.x, y: p.y, append: false, formationsOpen: formation.open, closedReason: formation.reason, classOf: (i) => formationClassOfUnit(sim, i) })
    : armedMove
    ? resolveMoveOrder(world, { ids, x: p.x, y: p.y, append: false })
    : resolvePointer(world, {
        ids,
        x: p.x,
        y: p.y,
        append: false,
        armed: ctx.armed,
        confirm: ctx.confirm,
        hostile: p.hostile,
        ...(p.hostileAt ? { hostileAt: p.hostileAt } : {}),
        wounded: p.wounded,
        ...(p.woundedAt ? { woundedAt: p.woundedAt } : {}),
        damaged: p.damaged,
        ...(p.damagedAt ? { damagedAt: p.damagedAt } : {}),
      });
  const tx = Math.floor(p.x);
  const ty = Math.floor(p.y);
  const inBounds = tx >= 0 && ty >= 0 && tx < sim.width && ty < sim.height;
  // GH-262: the whole order is pinned -- every id the order intent would
  // move -- so the click is accepted and nobody goes. Read from the order
  // intent's ids rather than the selection, so a pinned unit in a demolish
  // or garrison group never speaks for it.
  // A targeted order (GH-420) is moved by the same pinned units: the intents
  // that send someone somewhere or open fire are `order` and `attack`.
  const orderIds = res.intents.flatMap((i) => (i.kind === 'order' || i.kind === 'attack' ? i.ids : []));
  const hints: CursorHints = {
    hostile: p.hostile >= 0,
    blocked: inBounds && sim.blocked[ty * sim.width + tx] !== 0,
    armedSmoke: ctx.armedSmoke,
    armedMove,
    ...(formation !== null ? { armedFormation: formation.id } : {}),
    pinned: wholeOrderPinned(sim.state, orderIds),
    ...(rallyAt !== null ? { armedRally: rallyAt(p.x, p.y) ? ('ok' as const) : ('refused' as const) } : {}),
    ...(patrolAt !== null ? { armedPatrol: patrolAt(p.x, p.y) ? ('ok' as const) : ('refused' as const) } : {}),
    ...(breachAt !== null ? { armedBreach: breachAt(p.x, p.y) ? ('ok' as const) : ('refused' as const) } : {}),
  };
  const name = cursorFor(res, hints);
  const key = cursorKey(
    name,
    badgeFor(res, hints, { bucketOf: (id) => roleBucket(sim.unitTypes[sim.state.typeIdx[id]]) }, name)
  );
  return { res, hints, name, key };
}
