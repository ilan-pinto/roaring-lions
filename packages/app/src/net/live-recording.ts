/**
 * The recording a live versus match keeps of itself (GH-2062): `MatchRecorder` (GH-1398) wired for a battlefield that is not allowed
 * to fail because of it. The battlefield hands every frame it is about to run to `beforeFrame`, and at the end `finish` closes the
 * recording on the sim's own tick and hash and keeps it as the held replay (`replay-store.ts`).
 *
 * WHAT IT REFUSES TO DO. It never throws into the frame loop and never changes what the sim runs: a recording is a copy of the frames,
 * read after the ownership check would have dropped nothing yet (the same point a replay will drop the same orders). A recording that
 * cannot be whole -- the match began from a snapshot (a rejoin: the first frame is not tick 0), ran past `REPLAY_MAX_TICKS`, or a frame
 * came out of order -- is dropped whole and the match plays on unrecorded, because a replay missing its first frames would reproduce
 * another battle under this one's name. No checkpoints are taken (no `sim` is given to the recorder): the viewer needs the end state
 * only, and a per-second `sim.hash()` is work the match does not need to do.
 *
 * The viewer's own check is the same one the arena's replay page makes: its sim's `hash()` at the last frame against the one written
 * here (`ReplayFile.end.referee`), and (GH-2316) in a room with an economy runtime, its runtime's `economyHash()` against `end.economy`.
 */
import type { Frame, MatchConfig } from '@lions/net';
import type { MatchResult } from './outcome';
import { MatchRecorder } from './match-recorder';
import type { ReplayFile } from './replay-file';
import { holdReplay } from './replay-store';

/** How a decided match reads in the file: the arena's words, `seat0`, `seat1` or `draw`, and the rule that decided it. */
export function recordedEnd(result: MatchResult, config: MatchConfig): { outcome: string; by: string } {
  if (result.kind === 'draw') return { outcome: 'draw', by: result.by };
  return { outcome: config.seats[0].side === result.side ? 'seat0' : 'seat1', by: result.by };
}

export class LiveRecording {
  private recorder: MatchRecorder | null;

  constructor(o: { build: string; config: MatchConfig }) {
    try {
      this.recorder = new MatchRecorder({ build: o.build, config: o.config });
    } catch (err) {
      console.warn('[replay] this match is not recorded:', err);
      this.recorder = null;
    }
  }

  /** Whether the recording is still whole. */
  get whole(): boolean {
    return this.recorder !== null;
  }

  /** `FrameStep.beforeFrame`: keep the frame the battlefield is about to run. */
  readonly beforeFrame = (frame: Frame): void => {
    if (this.recorder === null) return;
    try {
      this.recorder.record(frame);
    } catch (err) {
      // Out of order, past the cap, or a match that did not begin at tick 0: not a replay any more.
      console.warn('[replay] this match is no longer recorded:', err);
      this.recorder = null;
    }
  };

  /**
   * Close the recording at the sim's tick and hash and hold it for the viewer. Returns it, or null when it was not whole or does not
   * fit the sim (the sim ran other frames than were recorded). Once: a second call finds nothing to close.
   *
   * `runtime` (GH-2316) is the room's economy runtime, or null in a room without one: its `economyHash()` is read once here, after the
   * match, and written as `end.economy`, so a replay whose purses or lines left the match's reads as different although the sim hash
   * agrees. A read for the record only: nothing here writes to the runtime or the sim (invariant 4).
   */
  finish(sim: { readonly tickCount: number; hash(): number }, result: MatchResult, config: MatchConfig, runtime?: { economyHash(): number } | null): ReplayFile | null {
    const recorder = this.recorder;
    if (recorder === null) return null;
    this.recorder = null;
    try {
      const file = recorder.finish({ digest: { tick: sim.tickCount, hash: sim.hash() }, ...recordedEnd(result, config), ...(runtime == null ? {} : { economy: runtime.economyHash() }) });
      holdReplay(file);
      return file;
    } catch (err) {
      console.warn('[replay] this match could not be kept:', err);
      return null;
    }
  }
}
