/**
 * A desync's Report (N1b task 11, R-B13/R-B16): the status line's button
 * opens the pause menu on its Feedback tab with the form already filled in.
 * The form is reused unchanged -- the prefill goes through its own draft
 * (`feedback/draft.ts`), which it reads when it mounts -- and the note goes
 * out as an ordinary `bug` from the `pause` source. `FeedbackContext`, the
 * schema and the Worker's validator are untouched: the room code in the text
 * is the reference, and the evidence (both seats' hashes) is already in D1
 * under it (`match_desync`, Task 3), so no replay is attached.
 *
 * GH-2061 (B5): the handler is here, not in `main.ts`, so a test can inject a
 * desync and watch a report reach POST /api/feedback (`desync-report-flow.test.ts`),
 * and a report is ANONYMOUS: it shows and carries no contact field, no tester label, no
 * player or session id and none of the match's usage figures (the force, the camera, the
 * feed, the objectives). The room's own D1 row is the evidence; the note needs
 * only the build, the hardware and the room code.
 */
import type { Seat } from '@lions/net';
import type { FeedbackContext } from '../feedback/context';
import type { Draft } from '../feedback/draft';
import { TEXT_MAX, type FeedbackKind } from '../feedback/meta';
import type { SessionNote } from '../feedback/session';
import type { PauseDeps } from '../ui/pause';
import { t } from '../i18n/t';
import { matchClock } from '../ui/net-status';

/** The draft a Report leaves for the form: a bug, the desync line first, the
 *  player's contact and whatever they had already written kept below it (a
 *  second Report does not repeat the line), inside the form's cap. */
export function desyncReportDraft(prev: Draft, line: string): Draft {
  const rest = prev.text.startsWith(line) ? prev.text.slice(line.length) : prev.text.trim() === '' ? '' : `\n\n${prev.text}`;
  // The saved contact STAYS in the draft: it is the player's for their next ordinary note, and a report must not erase it. It does not
  // go out with the report: the desync form has no contact field (`desyncFeedback`) and `desyncNote` takes none.
  return { kind: 'bug', text: [...`${line}${rest}`].slice(0, TEXT_MAX).join(''), contact: prev.contact };
}

export interface DesyncReporterDeps {
  /** The room's code, and this machine's seat: the reference and the seat the line names. */
  code: string;
  seat: Seat;
  readDraft(): Draft;
  holdDraft(d: Draft): void;
  /** Closes whatever dialog or menu is open and opens the pause menu on its Feedback tab (no pause is asked of the room). */
  openReport(): void;
}

/** The desync line's Report button (N1b task 11, GH-2061): writes the desync into the form's draft, as a bug naming the room, the
 *  match time and the seat, then opens the form on it. The returned function is what `NetStatusLine` calls with the desync's tick. */
export function desyncReporter(d: DesyncReporterDeps): (tick: number) => void {
  return (tick) => {
    const line = t('net.desync.draft', { code: d.code, time: matchClock(tick), seat: d.seat });
    d.holdDraft(desyncReportDraft(d.readDraft(), line));
    d.openReport();
  };
}

/** The context a desync report keeps: the build's hardware and settings, which are what a desync needs, and nothing about the match
 *  in progress. `feed`, `force`, `camera`, `objectives`, `conduct` and `floor` are the player's usage figures and are dropped. */
export function desyncContext(c: FeedbackContext): FeedbackContext {
  const kept: FeedbackContext = structuredClone(c);
  delete kept.feed;
  delete kept.force;
  delete kept.camera;
  delete kept.objectives;
  delete kept.conduct;
  delete kept.floor;
  return kept;
}

type FormDeps = NonNullable<PauseDeps['feedback']>;

/** The Feedback form's deps for a desync's Report (GH-2061): anonymous in what it SHOWS as well as what it sends. No "Sent as tester"
 *  line (`who` is anonymous whoever the player is), no contact field and the desync wording of "what else is sent" (`desync`), no
 *  replay, and `send` is the desync note's. `undefined` stays `undefined`: no form offered, no report. */
export function desyncFeedback(fb: FormDeps | undefined, send: FormDeps['send']): FormDeps | undefined {
  return fb === undefined ? undefined : { ...fb, who: { anonymous: true }, replay: undefined, desync: true, send };
}

/** The note a desync's form sends: a `pause` bug, anonymous, with the trimmed context. The mission and the map stay (a map id is not
 *  personal); the contact never goes, even one typed into the form. */
export function desyncNote(sub: { kind: FeedbackKind; text: string; shot: Blob | null }, where: SessionNote['where']): SessionNote {
  return { source: 'pause', category: sub.kind, text: sub.text, anonymous: true, where: { ...where, context: desyncContext(where.context) }, shot: sub.shot, replay: null };
}

/** The pause menu's feedback deps with no replay to offer (R-B16): the form
 *  shows its replay choice only when `replay` is there. */
export function withoutReplay<T extends { replay?: unknown }>(fb: T | undefined): T | undefined {
  return fb === undefined ? undefined : { ...fb, replay: undefined };
}
