/**
 * The client half of `POST /api/feedback` (GH-464). The contract is the spec's
 * §5.2 as the Worker builds it (`packages/worker/src/feedback-ingest.ts`,
 * `data/schemas/feedback.schema.json`):
 *
 * - `multipart/form-data` with a `meta` part (JSON, <= 24 KB), an optional
 *   `shot` part (WebP only, fitted under 64 KB by `picture.ts`, from the pause
 *   form only) and an optional `replay` part (JSON, <= 96 KB, a Bug from the
 *   pause form only).
 * - Answers: 201 `{ ref }`, 400, 403 origin, 410 closed, 413, 429
 *   `{ retryAfter }`, 503. A 201 may also say the note was stored WITHOUT an
 *   attachment -- `dropped: { picture?, replay? }`, each `too_large` or
 *   `storage_full` (the D1 attachment budget is spent) -- which the form
 *   reports as a calm line, never an error. The player is told which, and nothing here ever
 *   retries on its own (telemetry's rule): a failure keeps the draft and the
 *   form offers Retry.
 * - 403 and 410 both read as "feedback is closed right now" (the lead's
 *   ruling): a calm state, never an error, held for the session.
 *
 * Nothing leaves the machine unless `feedbackSends` said so (`gate.ts`): a
 * send anywhere else is a dry run, answered without a network request.
 */
import { markClosed } from './gate';
import type { FeedbackMeta } from './meta';
import type { ReportMeta } from './report';

export interface FeedbackNote {
  /** A form's note, or a report of the other seat of a public match (GH-2911, `report.ts`, which names no reporter). */
  meta: FeedbackMeta | ReportMeta;
  /** The picture, already encoded as WebP. Sent only from the pause form. */
  shot?: Blob | null;
  /** The replay log as JSON. Sent only with a Bug from the pause form. */
  replay?: string | null;
}

/** Why the Worker stored a note without one of its attachments (spec §12.2). */
export type DropReason = 'too_large' | 'storage_full';
export interface Dropped {
  picture?: DropReason;
  replay?: DropReason;
}

export type SendResult =
  | { kind: 'sent'; ref: string; dropped?: Dropped }
  | { kind: 'dry-run' }
  | { kind: 'closed' }
  | { kind: 'busy'; retryAfter: number }
  | { kind: 'failed'; status: number | null }
  | { kind: 'aborted' };

export interface ClientDeps {
  /** `feedbackSends(...)`: false means a dry run, with no request at all. */
  sends: boolean;
  /** The endpoint, e.g. `https://<host>/api/feedback`. */
  url: string;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
  /** Let the request outlive the page (the debrief's rating on leave). */
  keepalive?: boolean;
  /** The request's cookie policy. Absent: `same-origin`, as every form note has always been sent. A report (GH-2911) sends
   *  `omit`: the server reads no cookie for one, so none is sent. */
  credentials?: RequestCredentials;
  /** GH-2911: a REPORT's answers. A 403 (the origin check) is a refusal (`failed`, 403), not the kill switch, and a 410 is `closed`
   *  for this send only: a report never calls `markClosed()`, so it cannot hide the feedback form for the session. */
  report?: true;
}

/** May this note carry a picture / a replay? The Worker refuses either part
 *  outside these cases with a 400, so the client never builds one. */
export const mayAttachShot = (m: Pick<FeedbackMeta | ReportMeta, 'source'>): boolean => m.source === 'pause';
export const mayAttachReplay = (m: Pick<FeedbackMeta | ReportMeta, 'source' | 'category'>): boolean =>
  m.source === 'pause' && m.category === 'bug';

/** The multipart body. Exported for its test: the parts are the contract. */
export function feedbackBody(note: FeedbackNote): FormData {
  const form = new FormData();
  form.append('meta', new Blob([JSON.stringify(note.meta)], { type: 'application/json' }));
  if (note.shot && mayAttachShot(note.meta)) form.append('shot', note.shot, 'shot.webp');
  if (note.replay && mayAttachReplay(note.meta)) {
    form.append('replay', new Blob([note.replay], { type: 'application/json' }), 'replay.json');
  }
  return form;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const v: unknown = await res.json();
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const isReason = (v: unknown): v is DropReason => v === 'too_large' || v === 'storage_full';
/** `dropped`, kept only for the two attachments and the two reasons the
 *  Worker names; anything else is read as nothing dropped. */
function droppedOf(v: unknown): Dropped | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const out: Dropped = {};
  if (isReason(o.picture)) out.picture = o.picture;
  if (isReason(o.replay)) out.replay = o.replay;
  return out.picture === undefined && out.replay === undefined ? undefined : out;
}

/** How long a send may take, answer included (GH-2518). Past it the send is `failed` with no status, so the form
 *  leaves Sending, keeps the draft and offers Retry, and the request is aborted -- except a `keepalive` one (the
 *  debrief's rating sent on leave, `ui/feedback-prompt.ts`), which nobody waits on and which is let land. */
export const FEEDBACK_SEND_DEADLINE_MS = 30_000;

export async function sendFeedback(note: FeedbackNote, d: ClientDeps): Promise<SendResult> {
  if (!d.sends) return { kind: 'dry-run' };
  // GH-2518: the request carries its own signal, aborted by the caller's or by the deadline. Only the caller's is
  // `aborted`; the deadline is `failed`.
  const ctl = new AbortController();
  const onOuter = (): void => ctl.abort();
  if (d.signal?.aborted === true) ctl.abort();
  d.signal?.addEventListener('abort', onOuter, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    // Resolved BEFORE the abort: an aborting fetch rejects at once, and the race must be won by the deadline.
    timer = setTimeout(() => { resolve('late'); if (d.keepalive !== true) ctl.abort(); }, FEEDBACK_SEND_DEADLINE_MS);
  });
  /** A body that does not arrive by the deadline reads as an unreadable one: `{}`. */
  const bodyOf = async (res: Response): Promise<Record<string, unknown>> => {
    const body = await Promise.race([readJson(res), late]);
    return body === 'late' ? {} : body;
  };
  try {
    let res: Response | 'late';
    try {
      res = await Promise.race([d.fetch(d.url, {
        method: 'POST',
        body: feedbackBody(note),
        signal: ctl.signal,
        keepalive: d.keepalive === true,
        credentials: d.credentials ?? 'same-origin',
      }), late]);
    } catch (err) {
      if (d.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return { kind: 'aborted' };
      return { kind: 'failed', status: null };
    }
    if (res === 'late') return { kind: 'failed', status: null };
    if (res.status === 201) {
      const body = await bodyOf(res);
      const ref = typeof body.ref === 'string' ? body.ref : '';
      const dropped = droppedOf(body.dropped);
      return dropped === undefined ? { kind: 'sent', ref } : { kind: 'sent', ref, dropped };
    }
    if (d.report === true && res.status === 403) return { kind: 'failed', status: 403 };
    if (d.report === true && res.status === 410) return { kind: 'closed' };
    if (res.status === 403 || res.status === 410) {
      markClosed();
      return { kind: 'closed' };
    }
    if (res.status === 429) {
      const body = await bodyOf(res);
      const s = typeof body.retryAfter === 'number' && body.retryAfter > 0 ? Math.ceil(body.retryAfter) : 60;
      return { kind: 'busy', retryAfter: s };
    }
    return { kind: 'failed', status: res.status };
  } finally {
    clearTimeout(timer);
    d.signal?.removeEventListener('abort', onOuter);
  }
}

/** How long the open probe may take (GH-2518). Past it the request is aborted and the probe answers open, as a
 *  network failure does, so the entry points still show. */
export const FEEDBACK_PROBE_DEADLINE_MS = 5_000;

/** `GET /api/feedback` answers `{ open }`, so the entry points can stand
 *  down when the switch is off without an app deploy. Asked at most once a
 *  session, and only where a send could happen at all. */
let probed: Promise<boolean> | null = null;
export function feedbackOpen(d: Pick<ClientDeps, 'sends' | 'url' | 'fetch'>): Promise<boolean> {
  if (!d.sends) return Promise.resolve(true);
  if (probed === null) {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // GH-2518. The order matches the send's; here either order answers open, since an aborted probe is caught as open.
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => { resolve(true); ctl.abort(); }, FEEDBACK_PROBE_DEADLINE_MS);
    });
    const asked = d
      .fetch(d.url, { method: 'GET', credentials: 'same-origin', signal: ctl.signal })
      .then(async (res) => {
        if (res.status === 403 || res.status === 410) return false;
        if (!res.ok) return true;
        const body = await readJson(res);
        return body.open !== false;
      })
      .catch(() => true);
    probed = Promise.race([asked, late]).then((open) => {
      clearTimeout(timer);
      if (!open) markClosed();
      return open;
    });
  }
  return probed;
}
/** Tests only. */
export function resetProbeForTest(): void {
  probed = null;
}
