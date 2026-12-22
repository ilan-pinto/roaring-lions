/**
 * A real scripted versus match, played the way the battlefield plays one, with the live recording wired where `main.ts` wires it
 * (GH-2062): frames from a transport go through `runFrames` (`beforeFrame: live.beforeFrame`), the ownership check, `matchTick`, and
 * the match is closed with `LiveRecording.finish` on the sim's own tick and hash. The script has both seats attack-move at each other,
 * re-route, and one forged order (seat 0 naming seat 1's units), which the ownership check drops: it is in the log on purpose, because a
 * replay has to drop it too.
 *
 * Shared by the recording's spec, the viewer's spec and `tools/src/net/live-recording.test.ts`. A helper, not a spec: it asserts nothing.
 *
 * GH-2293: beside the mirror room, an ECONOMY room (`economyConfig`, `playEconomyMatch`): KDF v Sarim on a map whose versus rules
 * give both ends a camp, so the match runs the economy runtime, and each seat's script buys from its own camp. The purchases are
 * picked off the room's own doctrine menu and prices (`economyBuilds`), never a copied table.
 */
import { fx, type Command, type MissionEvent } from '@lions/sim';
import { canonicalOrder, sidesOfFactions, validateConfig, type Faction, type Frame, type MatchConfig, type MatchTransport, type Stamped, type TransportStatus } from '@lions/net';
import { seatWorldFor, runFrames } from './frame-step';
import { buildMatchWorld, matchTick, matchUnitInfo, type MatchWorld } from './match-world';
import { LiveRecording } from './live-recording';
import { heldReplay } from './replay-store';
import { isMissionReplay, type ReplayDigest, type ReplayFile } from './replay-file';

export const SCRIPT_BUILD = '0.0.0+scripted';
export const SCRIPT_TICKS = 500;

/** A versus room on a shipped map, the seed fixed: seat 0 plays `factions[0]`, seat 1 `factions[1]`. */
function roomConfig(map: string, seed: number, factions: readonly [Faction, Faction], what: string, doctrines?: readonly [string | undefined, string | undefined]): MatchConfig {
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human', ...(doctrines?.[s] === undefined ? {} : { doctrine: doctrines[s] }) });
  // GH-3050: a doctrine fixture is built with the gate OPEN (the constant ships shut); every other fixture is judged by the shipped gate.
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'test', dataDigest: 0 }, doctrines === undefined ? undefined : true);
  if (c === null) throw new Error(`${what}: the fixture no longer validates`);
  return c;
}

/** A mirror room on a shipped map, the seed fixed. */
export function scriptedConfig(map = 'beit_sahwan_outskirts', seed = 77): MatchConfig {
  return roomConfig(map, seed, ['kdf', 'kdf'], 'scriptedConfig');
}

/** GH-2293: the economy room's map. Its rules file (`data/versus/wadi_tarfan.json`) gives both ends a camp with an authored exit. */
export const ECONOMY_MAP = 'wadi_tarfan';
/** Long enough for every scripted purchase to come out of its camp (`economyBuilds` refuses a script that would not). */
export const ECONOMY_TICKS = 600;
/** The tick both seats order their purchases at. */
export const ECONOMY_BUILD_TICK = 5;
/** How many purchases each seat orders. */
export const ECONOMY_BUILDS_PER_SEAT = 2;

/** GH-2293: a KDF-host KDF v Sarim room, camps on (`economyRoom`): seat 0 KDF on side 0, seat 1 Sarim on side 1. */
export function economyConfig(map = ECONOMY_MAP, seed = 77, doctrines?: readonly [string | undefined, string | undefined]): MatchConfig {
  return roomConfig(map, seed, ['kdf', 'sarim'], 'economyConfig', doctrines);
}

/** One scripted purchase: what seat `seat` orders from its own side's first camp line. */
export interface ScriptedBuild { seat: 0 | 1; side: 0 | 1; unit: string; logistics: number; buildTimeS: number }

/**
 * Each seat's purchases, read off a FRESH world of `config` (never the match's own, so asking moves nothing): the
 * `ECONOMY_BUILDS_PER_SEAT` quickest builds on that side's doctrine menu (`doctrineBySide`, the one source of a camp menu), ties in
 * menu order, priced by the runtime's own catalogue (`matchUnitInfo`). Throws, rather than script an order the room would refuse,
 * when a pick is off the menu, its line has no living camp, `canBuild` says no, the purse cannot pay for both, or the line cannot
 * finish them inside `ECONOMY_TICKS`.
 */
export function economyBuilds(config: MatchConfig = economyConfig()): ScriptedBuild[] {
  const w = buildMatchWorld(config);
  const rt = w.runtime;
  if (rt === null) throw new Error('economyBuilds: the room has no economy runtime');
  const info = matchUnitInfo(w);
  const out: ScriptedBuild[] = [];
  for (const seat of [0, 1] as const) {
    const side = config.seats[seat].side as 0 | 1;
    const menu = w.doctrineBySide[side].menu;
    const priced = menu.flatMap((unit, i) => {
      const u = info(unit, side);
      return u === null ? [] : [{ unit, i, logistics: u.logistics, buildTimeS: u.buildTimeS }];
    });
    priced.sort((a, b) => a.buildTimeS - b.buildTimeS || a.i - b.i);
    const picks = priced.slice(0, ECONOMY_BUILDS_PER_SEAT);
    if (picks.length < ECONOMY_BUILDS_PER_SEAT) throw new Error(`economyBuilds: side ${side}'s menu prices ${picks.length} units`);
    const lines = rt.productionLines(side);
    if (lines.length === 0 || !lines[0].alive) throw new Error(`economyBuilds: side ${side} has no living camp line`);
    let spend = 0;
    let ticks = ECONOMY_BUILD_TICK;
    for (const p of picks) {
      if (!menu.includes(p.unit) || !rt.canBuild(p.unit, 0, side)) throw new Error(`economyBuilds: side ${side} may not build ${p.unit}`);
      spend += p.logistics;
      ticks += p.buildTimeS * 20;
      out.push({ seat, side, unit: p.unit, logistics: p.logistics, buildTimeS: p.buildTimeS });
    }
    if (spend > rt.logisticsOf(side)) throw new Error(`economyBuilds: side ${side} cannot pay ${spend} from ${rt.logisticsOf(side)}`);
    if (ticks >= ECONOMY_TICKS) throw new Error(`economyBuilds: side ${side}'s line finishes at tick ${ticks}, past ${ECONOMY_TICKS}`);
  }
  return out;
}

/** A frame stream handed out from a list. */
class Feed implements MatchTransport {
  readonly local = false;
  private frames: Frame[];
  constructor(frames: readonly Frame[]) { this.frames = [...frames]; }
  queueCommand(): void {}
  take(max: number): Frame[] { return this.frames.splice(0, max); }
  reportTick(): void {}
  status(): TransportStatus { return { kind: 'live', behind: this.frames.length }; }
  close(): void {}
}

export interface ScriptedMatch {
  /** What the match left for the viewer, read back from the store (`heldReplay()`), not from `finish`'s return. */
  file: ReplayFile;
  /** The live sim's own tick and hash when the match ended. */
  live: ReplayDigest;
  config: MatchConfig;
}

/** What a scripted match left in the log or the room, read by the spec. */
interface Played extends ScriptedMatch {
  /** Every `built` mission event the live match's runtime raised, in order (none in a mirror room). */
  built: Extract<MissionEvent, { kind: 'built' }>[];
  /** The live runtime's own digest at the end (null in a mirror room). */
  runtimeDigest: number | null;
  /** Each SIDE's purse at the end, `[side 0, side 1]` (null in a mirror room). */
  purse: [number, number] | null;
  /** Each SIDE's logistics earned over the match (`logisticsEarned`: the income zones), `[side 0, side 1]` (null in a mirror room). */
  earned: [number, number] | null;
}

/** One frame per tick for `ticks` ticks, the scripted commands on theirs. */
function framesOf(byTick: ReadonlyMap<number, Stamped[]>, ticks: number): Frame[] {
  const frames: Frame[] = [];
  for (let t = 0; t < ticks; t++) frames.push({ tick: t, cmds: canonicalOrder(byTick.get(t) ?? []) });
  return frames;
}

/**
 * The match body both scripts share: `frames` through `runFrames` over `matchTick`, the live recording wired at `beforeFrame`, closed
 * on the live sim's own tick and hash. `dropFromLog` hands `beforeFrame` a copy of that frame without one command (see below).
 */
function play(config: MatchConfig, w: MatchWorld, frames: readonly Frame[], o: { dropFromLog?: { tick: number; index: number }; minDropped: number }): Played {
  const ticks = frames.length;
  const live = new LiveRecording({ build: SCRIPT_BUILD, config });
  const beforeFrame = (f: Frame): void => {
    const d = o.dropFromLog;
    if (d !== undefined && f.tick === d.tick) live.beforeFrame({ tick: f.tick, cmds: f.cmds.filter((_, i) => i !== d.index) });
    else live.beforeFrame(f);
  };
  const built: Played['built'] = [];
  const runTick = (): void => {
    for (const e of matchTick(w).mission) if (e.kind === 'built') built.push(e);
  };
  const step = { transport: new Feed(frames), sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config: null, runTick, beforeFrame };
  const ran = runFrames(step, ticks);
  if (ran.ran !== ticks) throw new Error(`the script ran ${ran.ran} of ${ticks} frames`);
  if (ran.dropped < o.minDropped) throw new Error('the forged order was not dropped by the ownership check: the script no longer proves the drop');
  const end = { tick: w.sim.tickCount, hash: w.sim.hash() };
  if (live.finish(w.sim, { kind: 'won', side: 0, by: 'surrender' }, config) === null) throw new Error('the live recording was not whole');
  const held = heldReplay();
  if (held === null || isMissionReplay(held)) throw new Error('finish held nothing');
  const rt = w.runtime;
  return {
    file: held, live: end, config, built,
    runtimeDigest: rt === null ? null : rt.digest(),
    purse: rt === null ? null : [rt.logisticsOf(0), rt.logisticsOf(1)],
    earned: rt === null ? null : [rt.logisticsEarned(0), rt.logisticsEarned(1)],
  };
}

/**
 * Play the script. `skip` names a frame by tick: the live match still RUNS it, but `beforeFrame` is handed a copy with one command
 * removed (the index into that frame's commands), which is what a recorder that lost a command would do. Used only to prove the
 * checks below go red; the shipping call is `playScriptedMatch()`.
 */
export function playScriptedMatch(o: { dropFromLog?: { tick: number; index: number } } = {}): ScriptedMatch {
  const config = scriptedConfig();
  const w = buildMatchWorld(config);
  const [hx, hy] = w.anchors.hostile;
  const [fx0, fy0] = w.anchors.friendly;
  const forged = w.bySide[1].slice(0, 2);
  const byTick = new Map<number, Stamped[]>([
    [5, [
      { seat: 0, seq: 0, cmd: { kind: 'attackMove', ids: w.bySide[0], x: fx.from(hx + 0.5), y: fx.from(hy + 0.5) } },
      { seat: 1, seq: 0, cmd: { kind: 'attackMove', ids: w.bySide[1], x: fx.from(fx0 + 0.5), y: fx.from(fy0 + 0.5) } },
    ]],
    // Seat 0 orders seat 1's units: the ownership check drops it, in the match and in every replay.
    [10, [{ seat: 0, seq: 1, cmd: { kind: 'move', ids: forged, x: fx.from(hx), y: fx.from(hy) } }]],
    [120, [{ seat: 1, seq: 1, cmd: { kind: 'move', ids: w.bySide[1], x: fx.from(fx0 + 4.5), y: fx.from(fy0 + 2.5) } }]],
    [260, [{ seat: 0, seq: 2, cmd: { kind: 'attackMove', ids: w.bySide[0], x: fx.from(hx + 3.5), y: fx.from(hy - 2.5) } }]],
  ]);
  const { file, live, config: c } = play(config, w, framesOf(byTick, SCRIPT_TICKS), { ...o, minDropped: 1 });
  return { file, live, config: c };
}

/** GH-2293: what the economy match left: the recording, and what the live room did with the purchases. */
export interface EconomyMatch extends ScriptedMatch {
  /** The purchases the script ordered, in order (`economyBuilds`). */
  builds: ScriptedBuild[];
  /** Every unit a camp put out in the live match (`built` events), in order. */
  built: Extract<MissionEvent, { kind: 'built' }>[];
  /** The live runtime's digest at the end: the purses and the lines, which the sim's hash does not see. */
  runtimeDigest: number;
  /** Each SIDE's purse at the end. */
  purse: [number, number];
  /** Each SIDE's logistics earned over the match (the income zones). */
  earned: [number, number];
}

/**
 * GH-2293: the economy room played. At `ECONOMY_BUILD_TICK` each seat attack-moves its force at the other end and orders its
 * purchases (`economyBuilds`) on its own side's first camp line, through frames, as a player's dock does; the camps put them out
 * and the match runs to `ECONOMY_TICKS`. `dropFromLog` is as `playScriptedMatch`'s.
 */
export function playEconomyMatch(o: { dropFromLog?: { tick: number; index: number }; doctrines?: readonly [string | undefined, string | undefined] } = {}): EconomyMatch {
  const config = economyConfig(ECONOMY_MAP, 77, o.doctrines);
  const builds = economyBuilds(config);
  const w = buildMatchWorld(config);
  const seq: [number, number] = [0, 0];
  const stamped = (seat: 0 | 1, cmd: Command): Stamped => ({ seat, seq: seq[seat]++, cmd });
  const opening: Stamped[] = [];
  for (const seat of [0, 1] as const) {
    const side = config.seats[seat].side as 0 | 1;
    const [tx, ty] = w.anchors[w.endOfSide[side === 0 ? 1 : 0]];
    opening.push(stamped(seat, { kind: 'attackMove', ids: w.bySide[side], x: fx.from(tx + 0.5), y: fx.from(ty + 0.5) }));
    for (const b of builds) if (b.seat === seat) opening.push(stamped(seat, { kind: 'build', side: b.side, unit: b.unit, line: 0 }));
  }
  const p = play(config, w, framesOf(new Map([[ECONOMY_BUILD_TICK, opening]]), ECONOMY_TICKS), { ...(o.dropFromLog === undefined ? {} : { dropFromLog: o.dropFromLog }), minDropped: 0 });
  if (p.runtimeDigest === null || p.purse === null || p.earned === null) throw new Error('playEconomyMatch: the room ran no economy runtime');
  return { file: p.file, live: p.live, config: p.config, builds, built: p.built, runtimeDigest: p.runtimeDigest, purse: p.purse, earned: p.earned };
}
