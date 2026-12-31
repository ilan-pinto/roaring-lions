/**
 * The recording a single-player mission keeps of itself (GH-2104): the command log of `LiveRecording` (GH-2062) for a campaign mission,
 * plus the one thing a mission has that a room has not, what it STARTED from. A room's config is shared by both seats and rebuilds the
 * world on its own; a mission is built from the ledger, the kit, the bought units, the deploy pick and the amendments the player walked
 * in with, none of which is a command, so they are written into the header (`replay-file.ts`, the v3 mission header) and a replay builds
 * its world from them and not from whatever this machine holds the day it is watched.
 *
 * HOW IT HOOKS IN. `beforeFrame` has the shape of `FrameStep.beforeFrame`: the frame the battlefield is about to run, which in
 * single-player is what `LocalTransport` handed over (every order the player gave, on the tick after it was given, stamped seat 0), BEFORE
 * the ownership check drops anything, so a replay drops the same orders. `afterFrame` has the shape of `FrameStep.afterFrame`. The
 * battlefield calls `markEnded` from the `missionEnd` event, which is raised INSIDE the frame that decided the mission, and the recording
 * closes in the `afterFrame` of that same frame: after the whole tick body has run, so the hash it writes is the one a replay reads at
 * the same point and not a hash from the middle of a tick.
 *
 * WHAT IT REFUSES TO DO. It never throws into the frame loop and never changes what the sim runs. A recording that cannot be whole is
 * dropped whole and the mission plays on unrecorded: a frame out of order, past `REPLAY_MAX_TICKS`, a descriptor over
 * `MISSION_START_MAX_CHARS`, or a sim that ran other frames than were recorded. A replay missing its start would be another battle under
 * this one's name. It is never made for a resumed mission (the save holds the world, not the orders that made it: `feedback/replay.ts`),
 * for the tutorial (its steps complete objectives from the camera and the player's clicks, which are not commands) or for a replay.
 */
import type { Frame } from '@lions/net';
import { FrameLog } from './match-recorder';
import { MISSION_START_MAX_CHARS, REPLAY_MISSION_VERSION, type MissionReplayFile } from './replay-file';
import { holdReplay } from './replay-store';

export interface MissionRecordingOptions {
  /** `<version>+<commit>`: a replay is refused by any other build. */
  build: string;
  missionId: string;
  /** The sim's seed, which is part of what the world was built from. */
  seed: number;
  /** What the mission was started from, as JSON (`mission-resume.ts`'s `startInputsJson`). */
  start: Record<string, unknown>;
  /** The sim being run: its tick and hash close the recording. */
  sim: { readonly tickCount: number; hash(): number };
  /** GH-2316: the mission's runtime, whose `economyHash()` is read once when the recording closes and written as `end.economy`. A read
   *  for the record only, never written back (invariant 4). Absent or null: the file carries no economy word. */
  runtime?: { economyHash(): number } | null;
}

export class MissionRecording {
  private log: FrameLog | null;
  private ended: { outcome: 'victory' | 'defeat'; by: string } | null = null;
  private done = false;
  /** The recording once it is closed and held for the viewer; null while the mission runs and when it was not whole. */
  kept: MissionReplayFile | null = null;
  private lost = false;

  constructor(private readonly o: MissionRecordingOptions) {
    this.log = JSON.stringify(o.start).length > MISSION_START_MAX_CHARS ? null : new FrameLog();
    if (this.log === null) this.drop('its start is too large');
  }

  /** A recording that cannot be whole is given up, and said so beside the log line: the debrief tells the player there is no replay
   *  (`dropped`), so that a missing "Watch replay" is explained and not a button that vanished. */
  private drop(why: string, err?: unknown): void {
    this.lost = true;
    this.log = null;
    if (err === undefined) console.warn(`[replay] this mission is not recorded: ${why}`);
    else console.warn(`[replay] this mission is not recorded: ${why}:`, err);
  }

  /** Whether this mission was meant to be recorded and could not be (as opposed to one that is still being recorded or was kept). */
  get dropped(): boolean {
    return this.lost;
  }

  /** Whether the recording is still whole. */
  get whole(): boolean {
    return this.log !== null;
  }

  /** `FrameStep.beforeFrame`: keep the frame the battlefield is about to run. */
  readonly beforeFrame = (frame: Frame): void => {
    // `log` is null once the recording closed or was dropped: nothing is kept after the end, and nothing past a refusal.
    if (this.log === null) return;
    try {
      this.log.record(frame);
    } catch (err) {
      // Out of order or past the cap: not a replay any more.
      this.drop('a frame was out of order or past the cap', err);
    }
  };

  /** The mission was decided on the frame now running (the `missionEnd` event). The recording closes when that frame is over. */
  markEnded(outcome: 'victory' | 'defeat', by: string): void {
    if (this.ended === null) this.ended = { outcome, by };
  }

  /** `FrameStep.afterFrame`: once the deciding frame has run, close the recording at the sim's own tick and hash and hold it. */
  readonly afterFrame = (): void => {
    if (this.ended === null || this.done) return;
    this.done = true;
    const log = this.log;
    this.log = null;
    if (log === null) return;
    try {
      const { sim } = this.o;
      // The sim must have run exactly the frames recorded; any other tick count is a world this log cannot rebuild.
      if (sim.tickCount !== log.ticks) throw new Error(`the sim stopped at tick ${sim.tickCount} but ${log.ticks} frames were recorded`);
      const file: MissionReplayFile = {
        header: { kind: 'header', v: REPLAY_MISSION_VERSION, build: this.o.build, mission: { id: this.o.missionId, seed: this.o.seed, start: this.o.start } },
        frames: log.sparse(),
        end: {
          kind: 'end', ticks: log.ticks, referee: { tick: sim.tickCount, hash: sim.hash() }, watcher: null, outcome: this.ended.outcome, by: this.ended.by,
          ...(this.o.runtime == null ? {} : { economy: this.o.runtime.economyHash() }),
        },
      };
      holdReplay(file);
      this.kept = file;
    } catch (err) {
      this.drop('it could not be closed', err);
    }
  };
}
