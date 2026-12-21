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

/** The whole `meta` of a report: these keys and no other. */
export interface ReportMeta {
  v: 1;
  t: number;
  source: 'match';
  category: 'report';
  text: string;
  build: string;
  report: { reported_public_id: string; reason: ReportReason };
  context: Record<string, never>;
}

export interface ReportInput {
  /** The other seat's member public id. */
  publicId: string;
  reason: ReportReason;
  /** The reporter's optional note; '' for none. */
  note: string;
}

/** The report's meta, or null when the public id or the reason is not one the server takes (nothing is then sent). */
export function buildReport(i: ReportInput, build: string, now: number): ReportMeta | null {
  if (!isPublicId(i.publicId) || !isReportReason(i.reason) || !BUILD_PATTERN.test(build)) return null;
  return {
    v: 1,
    // The manager's privacy ruling: a report's time is kept to the MINUTE (a form note's `t` stays exact).
    t: Math.floor(Math.max(0, now) / REPORT_T_STEP_MS) * REPORT_T_STEP_MS,
    source: 'match',
    category: 'report',
    text: clip(multiLine(i.note).trim(), REPORT_NOTE_MAX),
    build,
    report: { reported_public_id: i.publicId, reason: i.reason },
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
