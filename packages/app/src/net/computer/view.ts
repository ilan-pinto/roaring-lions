/**
 * What one seat's player sees, as data: its own force in full, enemy contacts
 * only while they stand in sight, and the buildings it may be told are held.
 * The AI harness's `observe` serialises this and nothing else, so a model is
 * shown the board its human counterpart is shown (spec §11). Every rule is the
 * renderer's own predicate -- `unitIsObserved`, `heldShown` -- called with this
 * seat's fog, not a copy. A pure read: it never writes to the sim.
 */
import { flagBlockOf, versusModes } from '@lions/data';
import { matchCapMinutesOf, type Faction, type WinMode } from '@lions/net';
import { campOf } from '../versus-force';
import { flagViewOf, type FlagLine, type FlagView } from '../flag-view';
import { pointsViewOf, type PointsView } from '../points-view';
import type { MatchWorld } from '../match-world';
import { scoreFor, scoreOf, type SideScore } from '../scoreboard';
import { heldBuildings, heldShown, unitIsObserved } from '@lions/render';
import { fx, FM_DUTY_WAIT, WOUND_DOWN, WOUND_NONE, WOUND_STABILISED, type Command } from '@lions/sim';
import { isIdle } from '../../ui/idle';
import { economyView, type EconomyView } from './economy-view';
import { winConditionOf } from './win-rule';
import type { FogTracker } from './fog-tracker';

/** What `setStance` takes: `Command['kind']`'s own union, so a stance the sim adds is a compile error here. */
export type StanceName = Extract<Command, { kind: 'setStance' }>['stance'];
const STANCE_NAMES: Record<StanceName, true> = { hold: true, ambush: true, patrol: true };
/** The stances `order` with verb `setStance` accepts, in the order `observe` lists them. */
export const STANCES = Object.keys(STANCE_NAMES) as StanceName[];
/** A unit's stance as the sim keeps it: `hold` is a halt and leaves no state behind, so a held unit reads `free`. */
export type StanceNow = 'free' | 'ambush' | 'patrol';

export interface UnitLine {
  /** `flags` (in this order, each only when it holds): moving, pinned, routed, garrisoned, carried, buried, immobile, disarmed,
   *  engaging, idle, smoke, then GH-2414's two: `aircraft` when its TYPE flies (`sim.isAircraft`: a helicopter or a drone, landed
   *  or not), and `airborne` while it is in the air right now (`sim.isAirborne`: false while it is landing or landed -- a
   *  carrier set down at an LZ, or an aircraft brought down by a mobility kill -- when it is a ground target and only ground weapons
   *  reach it). A unit with neither is a ground unit. */
  id: number; type: string; tile: [number, number]; hp: number; flags: string[];
  /** Own units only (GH-954). */
  stance: StanceNow;
  /** Ambush: the radius, in tiles, a target must close to before the unit springs it. */
  radius?: number;
  /** Patrol: how many points its beat has. */
  points?: number;
  /** Why a unit that was ordered to move is not going anywhere (GH-1098); absent when nothing holds it. `moving` is the
   *  sim's order flag, not progress. See `heldReasonOf` for the reasons and their order. */
  held?: HeldReason;
  /** GH-1097: the cover (1-3) of the tile it stands on, absent on open ground (0) and inside a building or a vehicle,
   *  where the building's or the carrier's protection is what counts, and underground. The live grid: a fallen building's cover goes. */
  cover?: number;
  /** GH-1097: the elevation level (1-9) of its tile, absent at 0. Higher ground sees over lower obstacles, never further. */
  elev?: number;
}
/**
 * `routed`: broken and fleeing, it ignores its goal. `immobilised`: mobility killed by component damage, the goal stays live
 * but the hull never steps. `carried`: a passenger in a transport, it goes where its carrier goes until an `unload`.
 * `tunnel`: underground in a tunnel, it takes no surface order until it comes up at the vent (`stepMovement` skips a
 * buried body). `garrisoned`: inside a building, it walks nowhere until it leaves. `pinned`: suppressed, so the sim
 * slows it to 1/64 of its speed (`PIN_SPEED_SHIFT`, GDD 5.5) until the fire lifts. `checkpoint`: a formation member
 * waiting at a waypoint for its group's dress (`fmMarchHold`, duty WAIT).
 */
export type HeldReason = 'routed' | 'immobilised' | 'carried' | 'tunnel' | 'garrisoned' | 'pinned' | 'checkpoint';

/** Why unit `i` holds, from the sim's public reads (`sim.state`, `formationDutyOf`); the strongest cause first. */
export function heldReasonOf(sim: MatchWorld['sim'], i: number): HeldReason | undefined {
  const st = sim.state;
  if (st.routed[i] !== 0) return 'routed';
  if (st.mobilityKilled[i] !== 0) return 'immobilised';
  if (st.carriedBy[i] >= 0) return 'carried';
  if (st.tunnelIn[i] >= 0) return 'tunnel';
  if (st.garrisonedIn[i] >= 0) return 'garrisoned';
  if (st.pinned[i] !== 0) return 'pinned';
  if (sim.formationDutyOf(i) === FM_DUTY_WAIT) return 'checkpoint';
  return undefined;
}
/**
 * An enemy unit in sight. `observe` lists a contact only while it stands in sight, so `inSight` is always true here, and
 * `tile` is where it stands now (read from the sim, not remembered). `seenTick` is the sim tick of the fog refresh that
 * confirmed it in sight (the fog refreshes every fourth tick, so it is at most 3 ticks old). What the seat remembers of
 * a unit that left sight is never a contact: it is `lastSeen` on an order or a refusal.
 */
export interface ContactLine {
  id: number; type: string; tile: [number, number]; hp: number; inSight: true; seenTick: number;
  /** GH-2414: present (true) only on an aircraft by type (`sim.isAircraft`), landed or not; absent on a ground contact. */
  aircraft?: true;
  /** GH-2414: present (true) only while that aircraft is in the air (`sim.isAirborne`); absent on a landed one and on every
   *  ground contact. Only an anti-air weapon reaches an airborne contact. */
  airborne?: true;
  /** GH-1097: the cover and elevation of the tile it stands on, as `UnitLine`'s (the map is public; the contact is in sight). */
  cover?: number;
  elev?: number;
}
/** GH-1097: a combat formation this seat may order in this room now, and the verb that carries it. */
export interface FormationLine { id: string; verb: 'move' | 'attackMove' | 'either' }
/** A wounded man (GH-973): down on the field, in nobody's order of battle. Never an orderable combat unit. */
export interface CasualtyLine { id: number; type: string; tile: [number, number]; state: 'down' | 'stabilised' | 'other'; bleeding?: number }
export interface HeldLine { structure: number; tile: [number, number]; side: 0 | 1 }
export interface SideView {
  tick: number;
  clock: string;
  side: 0 | 1;
  faction: Faction;
  map: string;
  size: [number, number];
  camp: [number, number];
  enemyCamp: [number, number];
  units: UnitLine[];
  contacts: ContactLine[];
  /** Wounded bodies, listed apart from `units` and `contacts`: `mine` (rescue is a medic's job; none are orderable) and `theirs` in sight. */
  casualties: { mine: CasualtyLine[]; theirs: CasualtyLine[] };
  held: HeldLine[];
  /** The stances `order` accepts with verb `setStance` (GH-954): every room allows all three. */
  stances: StanceName[];
  /** GH-1097: the formations `order` accepts here (a `formation` on a `move` or `attackMove`), from the room's own gate
   *  (`seatWorld.formationAllowed`, the predicate the receiver applies); `[]` where the room closes them. Filled by the
   *  agent client, which holds the gate; absent from a bare `sideView`. */
  formations?: FormationLine[];
  /** Your production, purse and menu (GH-954); absent in a room with no economy (a mirror room, a win-mode room). Yours alone. */
  economy?: EconomyView;
  score: { mine: SideScore; theirs: SideScore };
  /** How this room is won (GH-976 P2): `annihilation`, or the win mode the host picked. */
  mode: 'annihilation' | WinMode;
  /** A points race only: both sides' points, the target, what each side's zones pay a minute and who holds each zone.
   *  PUBLIC by design (see `net/points-view.ts`): the board of a race is read by both seats, as the HUD shows it to a human;
   *  the units on it stay behind the fog (`contacts`). */
  points?: PointsView;
  /** A flag raid only (GH-976 P3): where each flag stands, how long the hold is, and how each raid is going. PUBLIC by design (see
   *  `net/flag-view.ts`): both flags' state is read by both seats; the units in the zones stay behind the fog. */
  flags?: FlagBoard;
  /** How THIS match is won, in words, from the room's own rules (GH-1139): the mode, its numbers, the fallback at the limit. */
  win: string;
  result: string | null;
  /** How the match was decided, once it has been (`annihilation`, `objective`, `stalemate`, `time`, `mutual`, `surrender`, `left`, `forfeit`); null while it runs. */
  by: string | null;
}

/** Who a flag line's raid or hold belongs to, from the reading seat's chair. */
export type FlagParty = 'you' | 'enemy';
/**
 * One flag as `observe` lists it (GH-1139): `flag-view.ts`'s line, the board the browser draws, with three facts it
 * leaves to the label and a model could not recover. A `state` of `raiding` on `mine` is the ENEMY's raid, so both lines
 * read `raiding` while each side raids the other, and the lead's bot took both counts for its own.
 *  - `raider`: whose raid this line is (`enemy` on `mine`, `you` on `theirs`), constant;
 *  - `holder`: whose count is running now: the raider while `raiding` or once `captured`, null while `open` or `contested`;
 *  - `secondsLeft`: seconds until the running raid wins (0 once captured), null when no count runs.
 * Derived from the line alone: nothing new is read from the world, so the fog rule of `flag-view.ts` holds unchanged.
 */
export interface FlagBoardLine extends FlagLine { raider: FlagParty; holder: FlagParty | null; secondsLeft: number | null }
export interface FlagBoard { holdSeconds: number; mine: FlagBoardLine; theirs: FlagBoardLine }

function boardLine(line: FlagLine, raider: FlagParty, holdSeconds: number): FlagBoardLine {
  const counting = line.state === 'raiding' || line.state === 'captured';
  return {
    ...line,
    raider,
    holder: counting ? raider : null,
    secondsLeft: line.state === 'captured' ? 0 : line.state === 'raiding' ? Math.max(0, holdSeconds - line.held) : null,
  };
}

/** The flag board `observe` lists, from the browser's own `FlagView`. */
export function flagBoardOf(v: FlagView): FlagBoard {
  return { holdSeconds: v.holdSeconds, mine: boardLine(v.mine, 'enemy', v.holdSeconds), theirs: boardLine(v.theirs, 'you', v.holdSeconds) };
}

const TICKS_PER_SECOND = 20;

function clockOf(tick: number): string {
  const s = Math.floor(tick / TICKS_PER_SECOND);
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * Whether the enemy-side entity `i` is in sight of `side` right now: the renderer's draw gate, with this seat's fog.
 * Hidden inside a building, a carrier or a tunnel, and fog-gated in the open. The one copy: `sideView` lists contacts
 * and enemy wounded by it, and the harness's last-seen memory (`seat-memory.ts`) records a position by it, so a
 * remembered tile is always one `observe` would have listed.
 */
export function inSightOf(sim: MatchWorld['sim'], i: number, side: 0 | 1, visibleAt: (x: number, y: number) => boolean): boolean {
  const st = sim.state;
  if (st.garrisonedIn[i] >= 0 || st.carriedBy[i] >= 0 || st.tunnelIn[i] >= 0) return false;
  return unitIsObserved(st.side[i], side, st.posX[i] / 65536, st.posY[i] / 65536, visibleAt);
}

/** GH-1097: write the live cover and the elevation of `tile` onto a row, each only when it is above 0 (a quiet row on open ground). */
function groundOf<T extends { cover?: number; elev?: number }>(sim: MatchWorld['sim'], tile: readonly [number, number], row: T): T {
  const [x, y] = tile;
  if (x < 0 || y < 0 || x >= sim.width || y >= sim.height) return row;
  const t = y * sim.width + x;
  if (sim.cover[t] > 0) row.cover = sim.cover[t];
  if (sim.elevation[t] > 0) row.elev = sim.elevation[t];
  return row;
}

export function sideView(w: MatchWorld, side: 0 | 1, fog: FogTracker, result: string | null, by: string | null = null): SideView {
  const sim = w.sim;
  const st = sim.state;
  const visibleAt = (x: number, y: number): boolean => fog.visibleTile(x, y);
  const units: UnitLine[] = [];
  const contacts: ContactLine[] = [];
  const casualties: { mine: CasualtyLine[]; theirs: CasualtyLine[] } = { mine: [], theirs: [] };
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] === 0) continue;
    const s = st.side[i];
    if (s !== 0 && s !== 1) continue; // civilians are not a seat's concern
    const type = sim.unitTypes[st.typeIdx[i]];
    const hp = Math.round((fx.toNumber(st.hp[i]) * 100) / fx.toNumber(type.hp));
    const tile: [number, number] = [st.posX[i] >> 16, st.posY[i] >> 16];
    // A wounded body (a `wounded` role, or any wound state) is a casualty, not a unit: it takes no order.
    const down = st.woundState[i] !== WOUND_NONE || type.isWounded;
    if (down) {
      const state = st.woundState[i] === WOUND_DOWN ? 'down' : st.woundState[i] === WOUND_STABILISED ? 'stabilised' : 'other';
      if (s === side) {
        casualties.mine.push({ id: i, type: type.id, tile, state, bleeding: sim.woundBleedRate(i) });
      } else if (inSightOf(sim, i, side, visibleAt)) {
        casualties.theirs.push({ id: i, type: type.id, tile, state });
      }
      continue;
    }
    if (s === side) {
      const flags: string[] = [];
      if (st.moving[i] !== 0) flags.push('moving');
      if (st.pinned[i] !== 0) flags.push('pinned');
      if (st.routed[i] !== 0) flags.push('routed');
      if (st.garrisonedIn[i] >= 0) flags.push('garrisoned');
      if (st.carriedBy[i] >= 0) flags.push('carried');
      if (st.tunnelIn[i] >= 0) flags.push('buried');
      if (st.mobilityKilled[i] !== 0) flags.push('immobile');
      if (st.firepowerKilled[i] !== 0) flags.push('disarmed');
      // What the player's own HUD shows of its own units: the unit card's
      // "Engaging" (the sim's current target), and the idle finder's key
      // (`isIdle`, the app's own predicate, built the way `main.ts` builds it).
      // Never computed for a contact.
      if (st.curTarget[i] >= 0 || st.curStructure[i] >= 0) flags.push('engaging');
      if (isIdle({
        alive: true, side: s, moving: st.moving[i] !== 0, waypoints: sim.waypointCount(i),
        curTarget: st.curTarget[i], curStructure: st.curStructure[i], demoTarget: st.demoTarget[i],
        carriedBy: st.carriedBy[i], garrisonedIn: st.garrisonedIn[i],
      }, side)) flags.push('idle');
      // GH-1097: a unit that carries smoke (its type's `smoke` ability; one screen a unit every 45 s, within about 9 tiles).
      if (type.canSmoke) flags.push('smoke');
      // GH-2414: an aircraft by type, and whether it is in the air this tick (see `UnitLine`).
      if (sim.isAircraft(i)) flags.push('aircraft');
      if (sim.isAirborne(i)) flags.push('airborne');
      const unit: UnitLine = { id: i, type: type.id, tile, hp, flags, stance: 'free' };
      const held = heldReasonOf(sim, i);
      if (held !== undefined) unit.held = held;
      if (st.garrisonedIn[i] < 0 && st.carriedBy[i] < 0 && st.tunnelIn[i] < 0) groundOf(sim, tile, unit);
      if (sim.isPatrolling(i)) {
        unit.stance = 'patrol';
        unit.points = sim.patrolCountOf(i);
      } else if (sim.ambushRadiusSqOf(i) > 0) {
        unit.stance = 'ambush';
        unit.radius = Math.round(Math.sqrt(fx.toNumber(sim.ambushRadiusSqOf(i))) * 10) / 10;
      }
      units.push(unit);
      continue;
    }
    // The renderer's draw gate, with this seat's fog: hidden inside a
    // building, a carrier or a tunnel, and fog-gated in the open.
    if (!inSightOf(sim, i, side, visibleAt)) continue;
    const contact: ContactLine = { id: i, type: type.id, tile, hp, inSight: true, seenTick: fog.refreshedTick };
    // GH-2414: the two optional markers, on an aircraft only (see `ContactLine`), before the ground's, in the interface's order.
    if (sim.isAircraft(i)) contact.aircraft = true;
    if (sim.isAirborne(i)) contact.airborne = true;
    contacts.push(groundOf(sim, tile, contact));
  }
  const held: HeldLine[] = [];
  for (const b of heldBuildings(sim, sim.entityCount)) {
    if (b.holder !== 0 && b.holder !== 1) continue;
    if (!heldShown(sim, b, side, visibleAt)) continue;
    held.push({
      structure: b.s,
      tile: [sim.structures.cx[b.s] >> 16, sim.structures.cy[b.s] >> 16],
      side: b.holder,
    });
  }
  // By END, which follows the seat (LD1): a Sarim host is side 1 on `friendly`.
  const camp = campOf(w.anchors, w.endOfSide[side]);
  const enemyCamp = campOf(w.anchors, w.endOfSide[side === 0 ? 1 : 0]);
  const economy = economyView(w, side);
  const pointsRules = w.winMode === 'points' ? versusModes[w.mapJson.id]?.modes.points : undefined;
  const points = pointsRules !== undefined && w.runtime !== null ? pointsViewOf(w.runtime, pointsRules, side) : undefined;
  // GH-976 R0.22: the flag block through the one reader; a set-up room (`w.setup`) reads the staged block.
  const flagFile = w.winMode === 'flag' ? versusModes[w.mapJson.id] : undefined;
  const flagView = flagFile !== undefined && w.runtime !== null ? flagViewOf(w.runtime, flagBlockOf(flagFile, w.setup !== null), side, w.endOfSide[side]) : undefined;
  const flags = flagView === undefined ? undefined : flagBoardOf(flagView);
  const mode = w.winMode ?? 'annihilation';
  const win = winConditionOf({
    mode,
    capMinutes: matchCapMinutesOf({ map: w.mapJson.id, winMode: w.winMode ?? undefined, flagSetup: w.setup !== null ? true : undefined }),
    ...(flags === undefined ? {} : { holdSeconds: flags.holdSeconds, groundOnly: w.setup !== null }),
    ...(points === undefined ? {} : { pointsTarget: points.target }),
    airOnlySeconds: sim.airOnlyRule / 20, // GH-2375: the room's own rule, 20 ticks a second (0: off)
  });
  return {
    tick: sim.tickCount,
    clock: clockOf(sim.tickCount),
    side,
    faction: w.factions[side],
    map: w.mapJson.id,
    size: [sim.width, sim.height],
    camp: [camp[0], camp[1]],
    enemyCamp: [enemyCamp[0], enemyCamp[1]],
    units,
    contacts,
    casualties,
    held,
    stances: [...STANCES],
    ...(economy === null ? {} : { economy }),
    score: scoreFor(scoreOf(sim), side),
    mode,
    ...(points === undefined ? {} : { points }),
    ...(flags === undefined ? {} : { flags }),
    win,
    result,
    by,
  };
}

/** GH-1097: what `terrain` answers. */
export interface TerrainView {
  map: string;
  size: [number, number];
  /** The window's top-left tile; `rows[0][0]` is this tile. */
  origin: [number, number];
  legend: Record<string, string>;
  /** One string a row, one character a tile. A tile the seat sees NOW reads the live ground (a building that fell in
   *  sight reads as its rubble's cover); every other tile reads the ground as the match began (`OpeningGround`), so a
   *  collapse under the fog is never told. */
  rows: string[];
  /** One digit a tile (0-9), the same window, as authored (the sim never changes a level); absent when every tile of
   *  the window is level 0. */
  elevation?: string[];
}

/**
 * The ground as the match began (GH-1097 review): the map as authored and the structures the room places on it, copied
 * from a world built fresh from the room's config and never ticked. It holds nothing the match has done, so `terrain`
 * reads it for every tile out of the seat's sight. It is built from the config, not from the seat's own world, because a
 * seat that rejoined from a snapshot holds a world already part-way through.
 */
export interface OpeningGround { width: number; blocked: Uint8Array; boulder: Uint8Array; cover: Uint8Array; elevation: Uint8Array }

export function openingGroundOf(fresh: MatchWorld): OpeningGround {
  const sim = fresh.sim;
  return { width: sim.width, blocked: sim.blocked.slice(), boulder: sim.boulder.slice(), cover: sim.cover.slice(), elevation: sim.elevation.slice() };
}

export const TERRAIN_LEGEND: Readonly<Record<string, string>> = {
  '.': 'open ground: no cover',
  '1': 'light cover', '2': 'medium cover', '3': 'heavy cover',
  '#': 'building or wall: blocks movement and sight (garrison a building through observe `held` and `garrison`)',
  '^': 'rock ridge: blocks movement and sight',
  'b': 'boulder field: open ground on foot, a wall to wheels and tracks',
  'd': 'ditch: open on foot, a wall to wheels and tracks',
  '~': 'marsh: light cover on foot, a wall to wheels and tracks',
};

/**
 * The ground of a window of the map (GH-1097), as a human seat knows it: the opening ground for every tile, and the
 * sim's live `blocked`, `boulder` and `cover` only where `visibleAt` says the seat sees the tile now (the fog's own
 * test, `FogTracker.visibleTile`). The authored symbol only tells a ridge from a building and a boulder field from a
 * ditch or a marsh. Never an entity, never smoke: a pure read.
 */
export function terrainView(w: MatchWorld, opening: OpeningGround, visibleAt: (x: number, y: number) => boolean, x0: number, y0: number, wTiles: number, hTiles: number): TerrainView {
  const sim = w.sim;
  const rows: string[] = [];
  const elev: string[] = [];
  let anyElev = false;
  for (let y = y0; y < y0 + hTiles; y++) {
    let row = '';
    let er = '';
    const authored = w.mapJson.rows[y];
    for (let x = x0; x < x0 + wTiles; x++) {
      const t = y * sim.width + x;
      const a = authored[x];
      const g = visibleAt(x, y) ? sim : opening;
      if (g.blocked[t] !== 0) row += a === '^' ? '^' : '#';
      else if (g.boulder[t] !== 0) row += a === 'd' || a === '~' ? a : 'b';
      else if (g.cover[t] > 0) row += String(Math.min(3, g.cover[t]));
      else row += '.';
      const e = opening.elevation[t];
      if (e > 0) anyElev = true;
      er += String(e);
    }
    rows.push(row);
    elev.push(er);
  }
  return {
    map: w.mapJson.id,
    size: [sim.width, sim.height],
    origin: [x0, y0],
    legend: { ...TERRAIN_LEGEND },
    rows,
    ...(anyElev ? { elevation: elev } : {}),
  };
}
