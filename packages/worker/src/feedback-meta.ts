/**
 * The `meta` part of POST /api/feedback (GH-464, spec
 * docs/superpowers/specs/2026-10-08-in-game-feedback-design.md §5.2 and its
 * "Server contract as built" section).
 *
 * `data/schemas/feedback.schema.json` is the authority the client builds
 * against. This file is its hand-written twin for the Worker, which cannot run
 * Ajv (no `new Function` in the Workers runtime) -- the same arrangement as
 * `@lions/data/telemetry`. `feedback-meta.test.ts` runs every fixture through
 * both and fails on any disagreement. Two rules the schema cannot say live
 * only here and are listed in its description: `context` serialises to at
 * most 8 KB, and the multipart part caps (picture, replay, whole body).
 */
import { BUILD_PATTERN, ID_PATTERN, MISSION_PATTERN, TESTER_PATTERN } from '@lions/data/telemetry';

export const FEEDBACK_VERSION = 1;
export const FEEDBACK_SOURCES = ['pause', 'debrief', 'menu', 'privacy', 'match'] as const;
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];
/** The five a player picks in the pause/menu form, plus `rating`, which only
 *  the debrief prompt sends. */
export const FEEDBACK_KINDS = ['bug', 'balance', 'confusing', 'idea', 'praise'] as const;
/** `privacy` (GH-1417 C2) is a private request from the Worker's own /privacy/request form: stored like a note,
 *  readable only on /stats, never turned into a GitHub issue link. It travels with source `privacy` and no other. */
export const FEEDBACK_CATEGORIES = [...FEEDBACK_KINDS, 'rating', 'privacy', 'report'] as const;
/** `report` (GH-2877, the chat-safety design's report path, built for the casual queue's slice 4) is a player's report of another member from a
 *  public match: source `match`, the reported member's PUBLIC id and a reason in `report`, and no other id (no player, session or tester, no
 *  mission, map, tick or commit, and an empty context). The lead reads it on /stats/feedback and may lock the identity from /stats/members;
 *  nothing is actioned automatically, and it is never turned into a GitHub issue link. */
export const REPORT_REASONS = ['cheating', 'abuse', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
/** A member's public id: 8 characters of Crockford's base32, upper case (`account/member.ts`). */
export const PUBLIC_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;
/** GH-2249 (the chat-safety design's §3.4, D6 v1): a report may carry the reporter's OWN copy of the room's last chat lines, each marked
 *  as the reported seat's or the reporter's. Client-supplied and unverified: /stats says so. They are scrubbed with the note at 180 days
 *  (`purgeExpired` clears a report's stored part), and the row stays as a count. */
export const REPORT_LINE_BY = ['reported', 'reporter'] as const;
export type ReportLineBy = (typeof REPORT_LINE_BY)[number];
export interface ReportLine {
  by: ReportLineBy;
  text: string;
}
/** At most this many lines, each at most `REPORT_LINE_MAX` code points, and the whole `report` part at most `REPORT_MAX_BYTES` serialised.
 *  9 KB because the room itself relays ten lines of 280 three-byte characters (`cleanChat` caps a line at 280 UTF-16 units), which an
 *  honest report serialises to 8,743 bytes: an 8 KB cap would let the reported player make their own lines unreportable. */
export const REPORT_LINES_MAX = 10;
export const REPORT_LINE_MAX = 280;
export const REPORT_MAX_BYTES = 9 * 1024;
/** A line is one line of plain text, the relay's own rule (`cleanChat`, `packages/net/src/callsign.ts`): no control, format (bidi
 *  controls, LRM, RLM, zero-width), private-use or surrogate code point, and no line or paragraph separator. They could make the triage
 *  page show one player's words as the other's (GH-2263). An honest line never has one, since the room removed them. The schema's
 *  `lines` pattern says the same. */
export const REPORT_LINE_BAD = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029]/u;
export interface ReportPart {
  reported_public_id: string;
  reason: ReportReason;
  lines?: ReportLine[];
}
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

/** Caps, in code points for text and bytes for everything else (spec §7). */
export const TEXT_MAX = 2000;
export const LINE_MAX = 280;
export const CONTACT_MAX = 120;
export const CONTEXT_MAX_BYTES = 8 * 1024;
export const META_MAX_BYTES = 24 * 1024;
export const SHOT_MAX_BYTES = 64 * 1024;
export const REPLAY_MAX_BYTES = 96 * 1024;
export const BODY_MAX_BYTES = 448 * 1024;
export const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/;
const TICK_MAX = 1_000_000_000;

export interface FeedbackMeta {
  v: 1;
  /** Client epoch milliseconds. */
  t: number;
  source: FeedbackSource;
  category: FeedbackCategory;
  text: string;
  /** 1-5, present exactly when `category` is `rating`. */
  rating?: number;
  contact?: string;
  build: string;
  commit?: string;
  /** Telemetry identity; all three absent when the player opted out (§7). */
  player?: string;
  session?: string;
  tester?: string;
  mission?: string;
  map?: string;
  tick?: number;
  dev?: true;
  /** Present exactly when `category` is `report`. */
  report?: ReportPart;
  context: Record<string, unknown>;
}

type Rec = Record<string, unknown>;
const KEYS = new Set([
  'v', 't', 'source', 'category', 'text', 'rating', 'contact', 'build', 'commit',
  'player', 'session', 'tester', 'mission', 'map', 'tick', 'dev', 'report', 'context',
]);

/** Fields a `privacy` request may not carry; `context` must also be `{}`. The schema says the same. */
export const PRIVACY_FORBIDDEN = ['player', 'session', 'tester', 'mission', 'map', 'tick', 'commit', 'dev'] as const;

const codePoints = (s: string): number => [...s].length;
/** C0 controls and DEL. Text may keep \t \n \r; a one-line field keeps none. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const TEXT_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const LINE_BAD = /[\u0000-\u001F\u007F]/;
const isInt = (x: unknown, min: number, max: number): boolean =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const matches = (x: unknown, re: RegExp): boolean => typeof x === 'string' && re.test(x);
const optional = (e: Rec, k: string, ok: (v: unknown) => boolean): boolean => e[k] === undefined || ok(e[k]);

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** 1 to `REPORT_LINES_MAX` lines, each exactly `{ by, text }` with a known `by` and a text of 1 to `REPORT_LINE_MAX` code points that
 *  `REPORT_LINE_BAD` does not match. */
function reportLinesOk(x: unknown): boolean {
  if (!Array.isArray(x) || x.length < 1 || x.length > REPORT_LINES_MAX) return false;
  for (const l of x as unknown[]) {
    if (typeof l !== 'object' || l === null || Array.isArray(l)) return false;
    const r = l as Rec;
    for (const k of Object.keys(r)) if (k !== 'by' && k !== 'text') return false;
    if (!(REPORT_LINE_BY as readonly unknown[]).includes(r.by)) return false;
    // Not blank: the room trims every line, so a whitespace-only one is not a line (the Worker's rule alone, like a note's).
    if (typeof r.text !== 'string' || REPORT_LINE_BAD.test(r.text) || r.text.trim() === '') return false;
    const n = codePoints(r.text);
    if (n < 1 || n > REPORT_LINE_MAX) return false;
  }
  return true;
}

/** Null when valid, otherwise a short reason (it goes back in the 400 body). */
export function feedbackMetaProblem(x: unknown): string | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return 'meta is not an object';
  const e = x as Rec;
  for (const k of Object.keys(e)) if (!KEYS.has(k)) return 'unknown field';
  if (e.v !== FEEDBACK_VERSION) return 'v';
  if (!isInt(e.t, 0, Number.MAX_SAFE_INTEGER)) return 't';
  if (!(FEEDBACK_SOURCES as readonly unknown[]).includes(e.source)) return 'source';
  if (!(FEEDBACK_CATEGORIES as readonly unknown[]).includes(e.category)) return 'category';
  const isRating = e.category === 'rating';
  const isPrivacy = e.category === 'privacy';
  const isReport = e.category === 'report';
  // The debrief prompt sends ratings and nothing else; the forms never do. The privacy form sends privacy and nothing else.
  if (isRating !== (e.source === 'debrief')) return 'category does not match source';
  if (isPrivacy !== (e.source === 'privacy')) return 'category does not match source';
  if (isReport !== (e.source === 'match')) return 'category does not match source';
  // A privacy request names no player, session or tester and carries no game context (GH-1417): nothing ties it to a person but what they write.
  if (isPrivacy || isReport) for (const k of PRIVACY_FORBIDDEN) if (e[k] !== undefined) return k;
  // A report names ONE id, the reported member's public id, inside `report`; the reporter is named by nothing (GH-2877).
  if (isReport) {
    const r = e.report;
    if (typeof r !== 'object' || r === null || Array.isArray(r)) return 'report';
    const rr = r as Rec;
    for (const k of Object.keys(rr)) if (k !== 'reported_public_id' && k !== 'reason' && k !== 'lines') return 'report';
    if (!matches(rr.reported_public_id, PUBLIC_ID_PATTERN)) return 'report';
    if (!(REPORT_REASONS as readonly unknown[]).includes(rr.reason)) return 'report';
    if (rr.lines !== undefined && !reportLinesOk(rr.lines)) return 'report lines';
    if (utf8Bytes(JSON.stringify(rr)) > REPORT_MAX_BYTES) return 'report over 9 KB';
  } else if (e.report !== undefined) return 'report';
  if (typeof e.text !== 'string' || TEXT_BAD.test(e.text)) return 'text';
  const n = codePoints(e.text);
  // A report's text is the reporter's optional note, so it may be empty (the reason says what it is).
  if (isRating ? n > LINE_MAX || LINE_BAD.test(e.text) : isReport ? n > TEXT_MAX : n < 1 || n > TEXT_MAX || e.text.trim() === '') return 'text';
  if (isRating ? !isInt(e.rating, 1, 5) : e.rating !== undefined) return 'rating';
  if (!optional(e, 'contact', (v) => typeof v === 'string' && codePoints(v) >= 1 && codePoints(v) <= CONTACT_MAX && !LINE_BAD.test(v))) return 'contact';
  if (!matches(e.build, BUILD_PATTERN)) return 'build';
  if (!optional(e, 'commit', (v) => matches(v, COMMIT_PATTERN))) return 'commit';
  if (!optional(e, 'player', (v) => matches(v, ID_PATTERN))) return 'player';
  if (!optional(e, 'session', (v) => matches(v, ID_PATTERN))) return 'session';
  if (!optional(e, 'tester', (v) => matches(v, TESTER_PATTERN))) return 'tester';
  if (!optional(e, 'mission', (v) => matches(v, MISSION_PATTERN))) return 'mission';
  if (!optional(e, 'map', (v) => matches(v, MISSION_PATTERN))) return 'map';
  if (!optional(e, 'tick', (v) => isInt(v, 0, TICK_MAX))) return 'tick';
  if (!optional(e, 'dev', (v) => v === true)) return 'dev';
  const c = e.context;
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return 'context';
  if (Object.keys(c).length > 64) return 'context';
  if ((isPrivacy || isReport) && Object.keys(c).length > 0) return 'context';
  if (utf8Bytes(JSON.stringify(c)) > CONTEXT_MAX_BYTES) return 'context over 8 KB';
  return null;
}

export const isFeedbackMeta = (x: unknown): x is FeedbackMeta => feedbackMetaProblem(x) === null;

/** `FB-0042`. Four digits at least; it grows past 9999 rather than wrapping. */

export const feedbackRef = (id: number): string => `FB-${String(id).padStart(4, '0')}`;
