// GH-2293 (part of GH-2062): an ECONOMY room recorded live and replayed. The match is `playEconomyMatch` (`replay-game.test-helper.ts`):
// KDF v Sarim on a map whose rules give both ends a camp, each seat buying from its own camp through frames, recorded by
// `LiveRecording` where `main.ts` wires it. The replay is the viewer's own pieces: the file's frames (`denseFrames`) through a
// `ReplayTransport` into a fresh `buildMatchWorld`, stepped by `runFrames` over `matchTick`. Every expected value comes from the LIVE
// match, never from the replay code.
import { describe, expect, it } from 'vitest';
import { economyRoom, type Frame } from '@lions/net';
import type { MissionEvent } from '@lions/sim';
import { runFrames, seatWorldFor } from './frame-step';
import { buildMatchWorld, matchTick } from './match-world';
import { denseFrames, parseReplay, serializeReplay, type ReplayFile } from './replay-file';
import { ReplayTransport } from './replay-transport';
import { ECONOMY_BUILD_TICK, ECONOMY_BUILDS_PER_SEAT, ECONOMY_TICKS, SCRIPT_BUILD, playEconomyMatch } from './replay-game.test-helper';

interface Replayed { tick: number; hash: number; runtimeDigest: number | null; built: Extract<MissionEvent, { kind: 'built' }>[] }

/** The file played to its end the way the viewer plays one. `feed` may change the dense frame list the transport is handed: the
 *  seam AFTER the log is read, as against a change to the log itself. */
function replay(file: ReplayFile, feed: (frames: Frame[]) => Frame[] = (f) => f): Replayed {
  const config = file.header.config;
  const w = buildMatchWorld(config);
  let clock = 0;
  const transport = new ReplayTransport(feed(denseFrames(file)), { now: () => clock });
  const built: Replayed['built'] = [];
  const runTick = (): void => {
    for (const e of matchTick(w).mission) if (e.kind === 'built') built.push(e);
  };
  const step = { transport, sim: w.sim, seatWorld: seatWorldFor(config, w.sim), runTick, config: null };
  while (transport.position < transport.total) {
    clock += 16;
    runFrames(step, 4);
  }
  return { tick: w.sim.tickCount, hash: w.sim.hash(), runtimeDigest: w.runtime?.digest() ?? null, built };
}

const match = playEconomyMatch();
const clone = (f: ReplayFile): ReplayFile => parseReplay(serializeReplay(f), { build: SCRIPT_BUILD });
const isBuild = (s: { cmd: { kind: string } }): boolean => s.cmd.kind === 'build';
/** The log with every `build` command taken out (a frame left empty goes). */
function withoutBuilds(f: ReplayFile): ReplayFile {
  const c = clone(f);
  c.frames = c.frames.map((fr) => ({ ...fr, c: fr.c.filter((s) => !isBuild(s)) })).filter((fr) => fr.c.length > 0);
  return c;
}

describe('an economy room with purchases, recorded live, replays to the live end', () => {
  it('the room is an economy room: KDF v Sarim, its runtime on', () => {
    const c = match.file.header.config;
    expect(economyRoom(c)).toBe(true);
    expect(c.seats.map((s) => s.faction)).toEqual(['kdf', 'sarim']);
    expect(buildMatchWorld(c).runtime).not.toBeNull();
  });

  it('every seat\'s purchases are in the recorded log, as build commands for its own side', () => {
    const builds = match.file.frames.flatMap((f) => f.c.filter(isBuild).map((s) => ({ t: f.t, seat: s.seat, cmd: s.cmd })));
    for (const seat of [0, 1] as const) {
      const side = match.config.seats[seat].side;
      const mine = builds.filter((b) => b.seat === seat);
      expect(mine.length, `seat ${seat}`).toBeGreaterThanOrEqual(1);
      expect(mine.length, `seat ${seat}`).toBe(ECONOMY_BUILDS_PER_SEAT);
      for (const b of mine) {
        expect(b.t).toBe(ECONOMY_BUILD_TICK);
        expect(b.cmd).toMatchObject({ kind: 'build', side, line: 0 });
      }
    }
    // The log's build commands are exactly the scripted purchases, in order.
    expect(builds.map((b) => (b.cmd.kind === 'build' ? [b.seat, b.cmd.unit] : null))).toEqual(match.builds.map((b) => [b.seat, b.unit]));
  });

  it('the purchases had an effect: each camp put out exactly what its seat ordered, and paid for it', () => {
    for (const seat of [0, 1] as const) {
      const side = match.config.seats[seat].side;
      const ordered = match.builds.filter((b) => b.seat === seat);
      expect(ordered.length, `seat ${seat} ordered`).toBeGreaterThanOrEqual(1);
      expect(match.built.filter((e) => e.side === side).map((e) => e.unit), `side ${side} built`).toEqual(ordered.map((b) => b.unit));
    }
    // A CONSERVATION check, not an oracle: each purse is its opening purse, plus what its income zones paid, less exactly the prices
    // (whole logistics, so the floors agree). Every term comes from the runtime, so it catches a wrong charge but not a wrong price or
    // income; the literal pins in the next test do that.
    const fresh = buildMatchWorld(match.config).runtime;
    expect(fresh).not.toBeNull();
    for (const side of [0, 1] as const) {
      const spent = match.builds.filter((b) => b.side === side).reduce((n, b) => n + b.logistics, 0);
      expect(spent).toBeGreaterThan(0);
      expect(match.purse[side], `side ${side} purse`).toBe((fresh?.logisticsOf(side) ?? 0) + match.earned[side] - spent);
    }
  });

  it('pins this seed and map by literal: what each seat bought, at what price, and the purses it ends with', () => {
    // Literals for wadi_tarfan, seed 77, 600 ticks (the review of GH-2293): a change to a price, a menu, an opening purse or the
    // income zones moves one of these, where the conservation check above would still balance.
    expect(match.builds.map((b) => [b.seat, b.unit, b.logistics])).toEqual([
      [0, 'jeep_shoded', 317], [0, 'recon_drone', 210], [1, 'moto_rpg', 244], [1, 'technical', 331],
    ]);
    // Re-read for GH-3051: all twelve Sarim units are on the camp menu, and the Sarim seat's two purchases are now two of the
    // six added ones (they were a gun truck at 324 and a recoilless team at 205).
    // Re-read for GH-2962 / GH-2990: the purchases and their prices do not move; the income does, by 4 a seat (were [9, 26] and [982, 1897]). The match is tick for tick
    // the same to 192. At 193 a Sarim gun truck halts to fire 0.74 tile inside the hull of the gun truck held behind it; with the change it rolls on seven ticks, until it is
    // under 0.1 tile inside, and halts there, half a tile further on. The fight at the ford goes another way from that tick: KDF takes its near farm at tick 561 and not at 212
    // (Sarim holds it from 395 to 453), and Sarim does not get the centre ford back at 509. The same two pairs read with and without Sarim's own starting tables (GH-2990).
    // Re-read for GH-3293 (foot teams have bodies): the purchases and their prices do not move; the income does, by 1 and 4. Were [5, 22] and [978, 1847].
    expect(match.earned).toEqual([4, 18]);
    expect(match.purse).toEqual([977, 1843]); // 1893 before GH-3051 (and before GH-3293): 575 spent where it was 529
  });

  it('the replayed end tick, hash and economy equal the live ones, from the held file and from the file read back', () => {
    expect(match.live.tick).toBe(ECONOMY_TICKS);
    expect(match.file.end.referee).toEqual(match.live);
    for (const file of [match.file, clone(match.file)]) {
      const r = replay(file);
      expect({ tick: r.tick, hash: r.hash }).toEqual(match.live);
      expect(r.runtimeDigest).toBe(match.runtimeDigest);
      expect(r.built).toEqual(match.built);
    }
  }, 60_000);
});

describe('the purchases are what the replay hangs on (falsification)', () => {
  it('the log without its build commands ends in another state', () => {
    const r = replay(withoutBuilds(match.file));
    expect(r.built).toEqual([]);
    expect(r.hash).not.toBe(match.live.hash);
    expect(r.runtimeDigest).not.toBe(match.runtimeDigest);
  }, 60_000);

  it('the log read whole, but the build commands kept out of the transport\'s feed, ends in another state', () => {
    const r = replay(match.file, (frames) => frames.map((f) => ({ ...f, cmds: f.cmds.filter((s) => !isBuild(s)) })));
    expect(r.built).toEqual([]);
    expect(r.hash).not.toBe(match.live.hash);
    expect(r.runtimeDigest).not.toBe(match.runtimeDigest);
  }, 60_000);

  it('a recorder that loses one seat\'s purchase is caught by the same equality', () => {
    const frame = match.file.frames.find((f) => f.t === ECONOMY_BUILD_TICK);
    const index = frame?.c.findIndex((s) => s.seat === 1 && isBuild(s)) ?? -1;
    expect(index).toBeGreaterThanOrEqual(0);
    const lossy = playEconomyMatch({ dropFromLog: { tick: ECONOMY_BUILD_TICK, index } });
    expect(lossy.live).toEqual(match.live);
    expect(lossy.file.frames.flatMap((f) => f.c).filter(isBuild)).toHaveLength(2 * ECONOMY_BUILDS_PER_SEAT - 1);
    expect(replay(lossy.file).hash).not.toBe(lossy.live.hash);
  }, 60_000);
});
