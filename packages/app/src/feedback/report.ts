/**
 * A player's report of the other seat of a PUBLIC match (GH-2911, the app half of GH-2877's `report` category; casual queue design
 * §7 item 3, the chat-safety design's §3.4). The server's contract is `packages/worker/src/feedback-meta.ts` and its schema twin
 * `data/schemas/feedback.schema.json`: source `match`, category `report`, `report: { reported_public_id, reason }`, the reporter's
 * optional note as `text`, the build, and NOTHING else that could name the reporter: no player, session or tester id, no commit,
 * mission, map, tick or `dev`, no contact and an empty context.
 *
 * This is a separate, narrow builder on purpose. `session.ts`'s `send` attaches the telemetry ids by design (a tester's label, the
 * session id), so a report never goes through it: it builds its own meta here and is handed to the same client (`sendFeedback`), so the
 * gate (`feedbackSends`: no request from dev, tests or CI), the deadline, the kill switch and the 429 reading are the feedback form's.
 */
import type { Seat } from '@lions/net';
import { BUILD_PATTERN } from '@lions/data/telemetry';
import { sendFeedback, type ClientDeps, type SendResult } from './client';
import { TEXT_MAX, clip, multiLine } from './meta';

/** The server's fixed list (`REPORT_REASONS` in the Worker's `feedback-meta.ts`); `report.test.ts` pins it to the schema. */
export const REPORT_REASONS = ['cheating', 'abuse', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
/** The note's cap, in code points: the server's `text` cap for a report (`TEXT_MAX`). */
export const REPORT_NOTE_MAX = TEXT_MAX;
/** A report's `t` is floored to this step: the minute (privacy ruling, GH-2911 review). */
export const REPORT_T_STEP_MS = 60_000;
/** A member's public id: 8 characters of Crockford's base32, upper case (the Worker's `PUBLIC_ID_PATTERN`). */
export const PUBLIC_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;

export const isReportReason = (r: unknown): r is ReportReason => (REPORT_REASONS as readonly unknown[]).includes(r);
export const isPublicId = (id: unknown): id is string => typeof id === 'string' && PUBLIC_ID_PATTERN.test(id);

/** GH-2249 (the chat-safety design's §3.4, D6 v1): a report opened from the chat carries the reporter's own copy of the room's last lines.
 *  The server's caps (`feedback-meta.ts`): at most `REPORT_LINES_MAX` lines of 1 to `REPORT_LINE_MAX` code points, no control, separator
 *  or bidi control character (`REPORT_LINE_BAD`), and the whole `report` part at most `REPORT_MAX_BYTES` serialised. */
export const REPORT_LINES_MAX = 10;
export const REPORT_LINE_MAX = 280;
export const REPORT_MAX_BYTES = 9 * 1024;
/** What the server refuses in a line (`feedback-meta.ts`'s `REPORT_LINE_BAD`), the relay's own rule; the room already removed them from
 *  every line it relayed, so this only cleans a line that did not come through it. */
const REPORT_LINE_BAD = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029]+/gu;

/** One line the inbox recorded: who said it, by seat, and what arrived. */
export interface RecordedLine {
  seat: Seat;
  text: string;
}

/** One line as a report carries it: the reported seat's or the reporter's. */
export interface ReportLine {
  by: 'reported' | 'reporter';
  text: string;
}

/** The whole `meta` of a report: these keys and no other. */
export interface ReportMeta {
  v: 1;
  t: number;
  source: 'match';
  category: 'report';
  text: string;
  build: string;
  report: { reported_public_id: string; reason: ReportReason; lines?: ReportLine[] };
  context: Record<string, never>;
}

export interface ReportInput {
  /** The other seat's member public id. */
  publicId: string;
  reason: ReportReason;
  /** The reporter's optional note; '' for none. */
  note: string;
  /** GH-2249: the lines a report from the chat carries (`fitReportLines`; `buildReport` cleans and fits them again); absent or empty for none. */
  lines?: readonly ReportLine[];
}

/** A line's text as the server takes it: control, separator and format characters become a space, the ends are trimmed, and it is
 *  cut to `REPORT_LINE_MAX` code points. Null when nothing is left. */
function cleanLine(by: ReportLine['by'], raw: string): ReportLine | null {
  const text = clip(raw.replace(REPORT_LINE_BAD, ' ').trim(), REPORT_LINE_MAX);
  return text === '' ? null : { by, text };
}

/** One recorded line as a report carries it, named from the REPORTED seat. Null when nothing usable is left. */
export function reportLineOf(l: RecordedLine, reportedSeat: Seat): ReportLine | null {
  return cleanLine(l.seat === reportedSeat ? 'reported' : 'reporter', l.text);
}

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;
const LONGEST_REASON = REPORT_REASONS.reduce((a, r) => (r.length > a.length ? r : a), '');

/** The newest `REPORT_LINES_MAX` of `items` (already usable), less the oldest until the largest `report` part a reason and an id can
 *  make is at most `REPORT_MAX_BYTES`; `dropped` counts only those left out for size. */
function fitTail<T>(items: readonly T[], lineOf: (t: T) => ReportLine): { kept: T[]; dropped: number } {
  const usable = items.slice(-REPORT_LINES_MAX);
  const bytes = (n: number): number =>
    utf8Bytes(JSON.stringify({ reported_public_id: 'ZZZZZZZZ', reason: LONGEST_REASON, lines: usable.slice(usable.length - n).map(lineOf) }));
  let keep = usable.length;
  while (keep > 0 && bytes(keep) > REPORT_MAX_BYTES) keep -= 1;
  return { kept: usable.slice(usable.length - keep), dropped: usable.length - keep };
}

/** One line of a report from the chat: as it is sent, and how the dialog may show it to the reporter (null: their own filter hid it). */
export interface FittedLine {
  line: ReportLine;
  shown: string | null;
}

/**
 * The newest usable recorded lines that fit the server's caps, as a report carries them, each with how the reporter may be shown it,
 * and how many were left out for size (the oldest go first). A line with nothing usable left is dropped BEFORE the newest ten are taken,
 * so it never costs an older line its place (review, GH-2249). `shown` is the inbox snapshot's, index for index with `recorded`.
 * Measured against the largest `report` part a reason and an id can make, so the answer does not depend on the reason the player picks
 * next and the dialog can say so before they send.
 */
export function fitReportLines(
  recorded: readonly RecordedLine[],
  reportedSeat: Seat,
  shown: readonly (string | null)[] = [],
): { lines: FittedLine[]; dropped: number } {
  const usable = recorded
    .map((l, i) => ({ line: reportLineOf(l, reportedSeat), shown: shown[i] ?? null }))
    .filter((z): z is FittedLine => z.line !== null);
  const { kept, dropped } = fitTail(usable, (z) => z.line);
  return { lines: kept, dropped };
}

/** The report's meta, or null when the public id or the reason is not one the server takes (nothing is then sent). */
export function buildReport(i: ReportInput, build: string, now: number): ReportMeta | null {
  if (!isPublicId(i.publicId) || !isReportReason(i.reason) || !BUILD_PATTERN.test(build)) return null;
  // Fitted again here, whatever the caller did: a line the server would refuse loses the whole report (review, GH-2249). For lines
  // `fitReportLines` already fitted this changes nothing.
  const lines = fitTail(
    (i.lines ?? []).map((l) => cleanLine(l.by, l.text)).filter((l): l is ReportLine => l !== null),
    (l) => l,
  ).kept;
  return {
    v: 1,
    // The manager's privacy ruling: a report's time is kept to the MINUTE (a form note's `t` stays exact).
    t: Math.floor(Math.max(0, now) / REPORT_T_STEP_MS) * REPORT_T_STEP_MS,
    source: 'match',
    category: 'report',
    text: clip(multiLine(i.note).trim(), REPORT_NOTE_MAX),
    build,
    report: { reported_public_id: i.publicId, reason: i.reason, ...(lines.length > 0 ? { lines } : {}) },
    context: {},
  };
}

/** Sends a report through the feedback client, with no cookie (`credentials: 'omit'`: the server reads none for a report) and a
 *  report's reading of the answers (`ClientDeps.report`: a 403 is a refusal, and nothing marks feedback closed). A report the server
 *  could not take by shape is refused here, with no request. */
export function sendReport(i: ReportInput, build: string, now: number, d: Omit<ClientDeps, 'credentials' | 'report' | 'keepalive'>): Promise<SendResult> {
  const meta = buildReport(i, build, now);
  if (meta === null) return Promise.resolve({ kind: 'failed', status: null });
  return sendFeedback({ meta }, { ...d, credentials: 'omit', report: true });
}
