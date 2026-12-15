/**
 * A real scripted versus match, played the way the battlefield plays one, with the live recording wired where `main.ts` wires it
 * (GH-2062): frames from a transport go through `runFrames` (`beforeFrame: live.beforeFrame`), the ownership check, `matchTick`, and
 * the match is closed with `LiveRecording.finish` on the sim's own tick and hash. The script has both seats attack-move at each other,
 * re-route, and one forged order (seat 0 naming seat 1's units), which the ownership check drops: it is in the log on purpose, because a
 * replay has to drop it too.
 *
 * Shared by the recording's spec, the viewer's spec and `tools/src/net/live-recording.test.ts`. A helper, not a spec: it asserts nothing.
 * `playEconomyMatch` (GH-2316) is the same for an economy room, whose recording also carries the runtime's `economyHash()`.
 */
import { fx } from '@lions/sim';
import { canonicalOrder, sidesOfFactions, validateConfig, type Frame, type MatchConfig, type MatchTransport, type Stamped, type TransportStatus } from '@lions/net';
import { seatWorldFor, runFrames } from './frame-step';
import { buildMatchWorld, matchTick } from './match-world';
import { LiveRecording } from './live-recording';
import { heldReplay } from './replay-store';
import { isMissionReplay, type ReplayDigest, type ReplayFile } from './replay-file';
import { economyStreamConfig, economyStreamFrames } from './economy-stream.test-helper';

export const SCRIPT_BUILD = '0.0.0+scripted';
export const SCRIPT_TICKS = 500;

/** A mirror room on a shipped map, the seed fixed. */
export function scriptedConfig(map = 'beit_sahwan_outskirts', seed = 77): MatchConfig {
  const sides = sidesOfFactions(['kdf', 'kdf']);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'test', dataDigest: 0 });
  if (c === null) throw new Error('scriptedConfig: the fixture no longer validates');
  return c;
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
  const frames: Frame[] = [];
  for (let t = 0; t < SCRIPT_TICKS; t++) frames.push({ tick: t, cmds: canonicalOrder(byTick.get(t) ?? []) });

  const live = new LiveRecording({ build: SCRIPT_BUILD, config });
  const beforeFrame = (f: Frame): void => {
    const d = o.dropFromLog;
    if (d !== undefined && f.tick === d.tick) live.beforeFrame({ tick: f.tick, cmds: f.cmds.filter((_, i) => i !== d.index) });
    else live.beforeFrame(f);
  };
  const step = { transport: new Feed(frames), sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config: null, runTick: () => { matchTick(w); }, beforeFrame };
  const ran = runFrames(step, SCRIPT_TICKS);
  if (ran.ran !== SCRIPT_TICKS) throw new Error(`the script ran ${ran.ran} of ${SCRIPT_TICKS} frames`);
  if (ran.dropped < 1) throw new Error('the forged order was not dropped by the ownership check: the script no longer proves the drop');
  const end = { tick: w.sim.tickCount, hash: w.sim.hash() };
  if (live.finish(w.sim, { kind: 'won', side: 0, by: 'surrender' }, config) === null) throw new Error('the live recording was not whole');
  const held = heldReplay();
  if (held === null || isMissionReplay(held)) throw new Error('finish held nothing');
  const file = held;
  return { file, live: end, config };
}

/** How many of the economy stream's frames `playEconomyMatch` plays: the opening builds (ticks 5-6), the cancel (40), the rallies (60) and
 *  the forged build (100) are all inside it, so both purses and both lines have moved by the end. */
export const ECONOMY_MATCH_TICKS = 300;

export interface EconomyMatch extends ScriptedMatch {
  /** The live runtime's `economyHash()` when the match ended, read off the world here and not from the file. */
  economy: number;
}

/**
 * GH-2316: a real ECONOMY room (`economy-stream.test-helper.ts`'s Sarim-host `wadi_tarfan`, both seats building through frames), played the
 * way the battlefield plays one with the live recording wired, and closed with the room's runtime handed to `finish`.
 */
export function playEconomyMatch(): EconomyMatch {
  const config = economyStreamConfig();
  const w = buildMatchWorld(config);
  if (w.runtime === null) throw new Error('playEconomyMatch: a kdf-v-sarim room must have a runtime');
  const frames = economyStreamFrames().slice(0, ECONOMY_MATCH_TICKS);
  const live = new LiveRecording({ build: SCRIPT_BUILD, config });
  const step = { transport: new Feed(frames), sim: w.sim, seatWorld: seatWorldFor(config, w.sim), config: null, runTick: () => { matchTick(w); }, beforeFrame: live.beforeFrame };
  const ran = runFrames(step, ECONOMY_MATCH_TICKS);
  if (ran.ran !== ECONOMY_MATCH_TICKS) throw new Error(`the economy match ran ${ran.ran} of ${ECONOMY_MATCH_TICKS} frames`);
  const end = { tick: w.sim.tickCount, hash: w.sim.hash() };
  const economy = w.runtime.economyHash();
  if (live.finish(w.sim, { kind: 'won', side: 0, by: 'surrender' }, config, w.runtime) === null) throw new Error('the live recording was not whole');
  const held = heldReplay();
  if (held === null || isMissionReplay(held)) throw new Error('finish held nothing');
  return { file: held, live: end, config, economy };
}
