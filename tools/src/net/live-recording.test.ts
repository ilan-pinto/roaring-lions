// GH-2062: the replay of a finished match reaches the SAME final state as the live match, and a log that lost a command does not.
//
// The live match is a real scripted game (`replay-game.test-helper.ts`): a real world, frames through `runFrames` with the live
// recording wired where `main.ts` wires it, the ownership check dropping a forged order. The replay is the app's own path: the frames the
// recording kept, through the `ReplayTransport` the viewer boots with, `runFrames`, `buildMatchWorld` and `matchTick` (`replayToEnd`).
// The expected values come from the LIVE sim at the end of the match, never from the replay code. Every check was seen red under the
// mutations listed in the commit that landed it.
import { describe, expect, it } from 'vitest';
import { playScriptedMatch, SCRIPT_BUILD, SCRIPT_TICKS } from '../../../packages/app/src/net/replay-game.test-helper';
import { parseReplay, serializeReplay, type ReplayFile } from '../../../packages/app/src/net/replay-file';
import { replayToEnd } from './arena-replay';
import { verifyFile, verifyRecording } from './replay-verify';

const match = playScriptedMatch();
const clone = (f: ReplayFile): ReplayFile => parseReplay(serializeReplay(f), { build: SCRIPT_BUILD });
/** The log without its `index`th command in the frame at `tick` (the frame goes if it had only that one). */
function without(f: ReplayFile, tick: number, index: number): ReplayFile {
  const c = clone(f);
  const fr = c.frames.find((x) => x.t === tick);
  if (fr === undefined) throw new Error(`no frame at tick ${tick}`);
  fr.c.splice(index, 1);
  if (fr.c.length === 0) c.frames.splice(c.frames.indexOf(fr), 1);
  return c;
}

describe('the replay of a finished match ends where the live match did', () => {
  it('the live match ran the whole script and its end state is a state, not a constant', () => {
    expect(match.live.tick).toBe(SCRIPT_TICKS);
    // The same match with nobody ordered ends elsewhere: the hash moved because of the orders.
    expect(replayToEnd({ ...clone(match.file), frames: [] }).hash).not.toBe(match.live.hash);
  });

  it('the held replay, run through the viewer\'s own path, reaches the live tick and hash', () => {
    const replayed = replayToEnd(match.file);
    expect(replayed).toEqual(match.live);
  }, 60_000);

  it('so does the same replay saved to a file and read back, at every speed and any frame size', () => {
    const text = serializeReplay(match.file);
    for (const o of [{ perFrame: 1 }, { perFrame: 16 }, { speed: 0.5 as const }, { speed: 4 as const, frameMs: 33 }]) {
      expect(replayToEnd(parseReplay(text, { build: SCRIPT_BUILD }), o), JSON.stringify(o)).toEqual(match.live);
    }
    const v = verifyRecording(text, { build: SCRIPT_BUILD });
    expect(v.kind).toBe('ok');
    if (v.kind === 'ok') expect(v.digest).toEqual(match.live);
  }, 120_000);

  it('a file from another build is refused before a frame is read', () => {
    const v = verifyRecording(serializeReplay(match.file), { build: '0.0.0+other' });
    expect(v.kind).toBe('refused');
  });
});

describe('a log that lost a command does not reach the live state (falsification)', () => {
  const real = match.file.frames.flatMap((f) => f.c.map((s, i) => ({ tick: f.t, index: i, seat: s.seat, kind: s.cmd.kind })));

  it('control: the script has the four real orders and the forged one', () => {
    expect(real.map((r) => `${r.tick}:${r.seat}:${r.kind}`)).toEqual(['5:0:attackMove', '5:1:attackMove', '10:0:move', '120:1:move', '260:0:attackMove']);
  });

  it('each of the four real orders dropped from the log ends in another state, and the verifier says desync', () => {
    for (const r of real.filter((x) => x.tick !== 10)) {
      const dropped = without(match.file, r.tick, r.index);
      expect(replayToEnd(dropped).hash, `without ${r.tick}:${r.seat}:${r.kind}`).not.toBe(match.live.hash);
      expect(verifyFile(dropped).kind, `without ${r.tick}:${r.seat}:${r.kind}`).toBe('desync');
    }
  }, 240_000);

  it('the forged order dropped from the log changes nothing: the ownership check had already dropped it in the match and does in the replay', () => {
    expect(replayToEnd(without(match.file, 10, 0))).toEqual(match.live);
  }, 60_000);

  it('a RECORDER that loses a real order (it never saw it) is caught by the same equality, which is what makes it a gate', () => {
    // Live runs every frame, the recording is handed one frame without its seat-1 re-route at tick 120.
    const lossy = playScriptedMatch({ dropFromLog: { tick: 120, index: 0 } });
    expect(lossy.live).toEqual(match.live);
    expect(lossy.file.frames.map((f) => f.t)).toEqual([5, 10, 260]);
    expect(replayToEnd(lossy.file).hash).not.toBe(lossy.live.hash);
    expect(verifyFile(lossy.file).kind).toBe('desync');
  }, 120_000);
});
