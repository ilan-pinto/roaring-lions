/**
 * One report per match (GH-2249, folding in GH-2920 part 2; the lead's ruling of 22 Dec). While a report is on its way, and once one the
 * server STORED has answered, every Report entry of that match (the chat, the pause menu, the end panel) is disabled and opens nothing;
 * once stored it says it was sent. A dry run, a closed switch, a refusal or a failure end the wait and leave it open, so the player may
 * try again.
 *
 * The wait matters (review, GH-2249): a dialog's close does not abort its send, so without it a player could cancel a dialog whose send
 * was in flight, or see the match end over it, and send a second report from another entry before the first answered.
 *
 * A client courtesy, not a limit: the server's `report` buckets (GH-2877) cap reports per day and per address. It lives for the
 * battlefield screen, so a reload of the match starts it afresh.
 */

/** What an entry reads. */
export interface ReportState {
  /** A report of this match was stored. */
  sent(): boolean;
  /** No report may be opened or sent now: one is on its way, or one was stored. */
  busy(): boolean;
  /** Calls `fn` on every change of the two; returns the unsubscribe. */
  onChange(fn: () => void): () => void;
}

export interface ReportOnce extends ReportState {
  /** Starts a send; false (and nothing changes) when one is on its way or one was stored. */
  begin(): boolean;
  /** Ends the send that `begin` started: `stored` marks the match's report sent, anything else leaves it open again. */
  settle(stored: boolean): void;
}

export function reportOnce(): ReportOnce {
  let done = false;
  let pending = false;
  const listeners = new Set<() => void>();
  // One listener that throws never stops the others, nor the caller (the mute and the dialog's answer come after).
  const notify = (): void => {
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch (err) {
        console.error(err);
      }
    }
  };
  return {
    sent: () => done,
    busy: () => done || pending,
    begin: () => {
      if (done || pending) return false;
      pending = true;
      notify();
      return true;
    },
    settle: (stored) => {
      if (!pending) return;
      pending = false;
      if (stored) done = true;
      notify();
    },
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
