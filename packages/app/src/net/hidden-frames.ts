/**
 * GH-2958: a room seat keeps up while its tab is hidden.
 *
 * The battlefield's frame loop is `requestAnimationFrame`, which every browser
 * stops in a hidden tab. The seat then runs no frame and sends no ack, the room
 * behind-stalls on it 2 s later, and both players wait for as long as the tab
 * stays hidden (and, under the stall clock GH-2958 adds next, the hidden seat
 * would lose the match by forfeit).
 *
 * The driver is the room's own frame arriving on the socket, not a timer.
 * Browsers throttle timers in a hidden tab to about one a second, and Chrome
 * cuts a chained timer to about one a MINUTE after five minutes hidden
 * (intensive wake-up throttling): at that rate the room would stall for most of
 * every minute. A socket's message event is not throttled that way, and it fires
 * exactly when there is something to run, 20 times a second while the room
 * runs, never while it is stalled or paused.
 *
 * Presentation only, and the sim never sees it: the tick still comes from the
 * room's frame (invariant 1), the batch is the frame loop's own (`runRoomFrames`),
 * quiet throughout (no burst, sound or line), and nothing is drawn. When the tab
 * is shown again the frame loop takes over with nothing owed.
 */
export class HiddenFrames {
  private running = false;
  private disposed = false;

  /**
   * @param wanted whether a frame that arrives now should be run here: the tab is
   *   hidden and the match on this screen is not over. Read at each arrival.
   * @param run runs what the room has released, quiet and undrawn.
   */
  constructor(
    private readonly wanted: () => boolean,
    private readonly run: () => void,
  ) {}

  /** A frame (or a log) arrived. Runs a batch when wanted; never re-entered (a batch acks on the socket, and a
   *  transport that answered synchronously must not start a second batch inside the first). */
  onFrame(): void {
    if (this.disposed || this.running || !this.wanted()) return;
    this.running = true;
    try {
      this.run();
    } finally {
      this.running = false;
    }
  }

  /** The battlefield is gone: a frame that still arrives runs nothing. */
  dispose(): void {
    this.disposed = true;
  }
}
