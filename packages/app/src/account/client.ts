/**
 * The ONLY file under packages/app/src that names the account API (a source scan pins that). With the client
 * disabled no method calls `fetch` (GH-1075 A1, A1-11).
 */
import type { AvatarView } from '@lions/data';
import type { BranchPick } from '@lions/data';
import type { CampaignView, ClaimBody, ClaimResult, CoinAskWire, CoinsView, CreditAskWire, CreditSpendAnswer, CreditsView, ConflictAnswer, EarnAward, MatchesView, SaveSlot, ServerState, SlotMetaView, WalletView } from '@lions/economy';
import type { OutboxOp } from './outbox';

export interface IdentityView {
  id: string;
  provider: string;
  label: string | null;
  createdAt: number;
  lastUsedDay: number | null;
  steamId?: string;
}

export interface AccountError {
  error: string;
  status: number;
  /** The answer's `retry-after`, in seconds, when it carried one: `isDayLimit` reads it. */
  retryAfter?: number;
}

/**
 * GH-3004: true when the server refused this call because the member is at one of their day limits: a 429 that says when to come
 * back (midnight UTC). The per-minute limit's 429 says nothing of the kind, and a network failure is status 0, so neither is
 * mistaken for it. The screens use it for wording; the sync loop rests until then (GH-3131).
 */
export function isDayLimit(r: { status: number; retryAfter?: number }): boolean {
  return r.status === 429 && r.retryAfter !== undefined;
}

export type MeResult =
  | { kind: 'signedIn'; publicId: string; displayName: string; showRecord: boolean; avatar: AvatarView; createdDay: number; fresh: boolean; identities: IdentityView[] }
  | { kind: 'signedOut' }
  | { kind: 'off' };

/** The A2 routes' answers (GH-1075 A2): a 200 with its body, or any other status with whatever the server said. Network failure is status 0. */
export type CallResult<T> = { ok: true; status: 200; body: T } | { ok: false; status: number; body: unknown; retryAfter?: number };

export interface VictoryAnswer {
  coins: number;
  awards: EarnAward[];
  wallet: WalletView;
  campaign: CampaignView | { revision: number; digest: string } | null;
  conflict?: ConflictAnswer;
  /** GH-1680 C3/C5: present while `flags.credits` is open. `granted` is what the server paid for this win (the debrief's
   *  credit line is corrected to it); `row` is the member's credits after it (absent for a member with no row). */
  credits?: { granted: number; balance: number | null; row?: CreditsView };
}
export interface CouponAnswer {
  result: 'ok' | 'unknown' | 'used';
  ids: string[];
  coins: number;
  credits: number;
  wallet: WalletView;
  campaign: CampaignView | { revision: number; digest: string } | null;
}
export interface ResetFreeAnswer {
  wallet: WalletView;
  campaign: CampaignView | { revision: number; digest: string } | null;
}
export type CampaignOp = Extract<OutboxOp, { kind: 'campaign' }>;
export type VictoryOp = Extract<OutboxOp, { kind: 'victory' }>;
export type SlotPutOp = Extract<OutboxOp, { kind: 'slot.put' }>;
export type SlotDeleteOp = Extract<OutboxOp, { kind: 'slot.delete' }>;
export type CreditSettleOp = Extract<OutboxOp, { kind: 'credits.settle' }>;
export type MissionStartOp = Extract<OutboxOp, { kind: 'mission.start' }>;

/** GH-1384: what `branch/switch` and `branch/return` answer: the wallet, the campaign and, while the server holds them, the credits. */
export interface BranchAnswer {
  wallet: WalletView;
  campaign: CampaignView | null;
  creditsRow?: CreditsView;
}
export type BranchAction = 'switch' | 'return';
export interface BranchAsk {
  unitId: string;
  track: string;
  /** The option a kept owner switches to; absent for a switch to the other one, and for a return. */
  pick?: BranchPick;
}

export interface AccountClient {
  enabled: boolean;
  open(): Promise<boolean>;
  /** The providers the server lists in `GET open` (spec U1): the buttons follow this, never a constant. Unknown names are dropped. */
  providers(): Promise<readonly Provider[]>;
  /** GH-2250: `GET open`'s `queue`, true only when the server's casual queue is configured AND its switch is open. Anything but a
   *  literal `true` (missing, not a boolean, a failed read, the client disabled) is false: the Find an opponent screen is not offered. */
  queue(): Promise<boolean>;
  me(): Promise<MeResult>;
  steamStart(purpose: 'steam-login' | 'steam-link'): Promise<{ url: string } | AccountError>;
  googleStart(purpose: 'google-login' | 'google-link'): Promise<{ url: string } | AccountError>;
  logout(): Promise<'ok' | AccountError>;
  logoutAll(): Promise<'ok' | AccountError>;
  patchProfile(p: { displayName?: string; showRecord?: boolean; avatar?: string | null }): Promise<'ok' | AccountError>;
  deleteIdentity(id: string): Promise<'ok' | AccountError>;
  exportData(): Promise<Blob | AccountError>;
  deleteAccount(o: { telemetryPlayer?: string }): Promise<'ok' | AccountError>;
  gone(idHash: string): Promise<'deleted' | 'unknown'>;
  // The A2 routes. `base` is the campaign revision at SEND time, never at queue time.
  state(): Promise<CallResult<ServerState>>;
  slot(id: string): Promise<CallResult<{ slot: SlotMetaView; body: SaveSlot }>>;
  /** `opId` (GH-3131) is the start's id when the caller keeps it to send the same start again; absent, the client makes one. */
  missionStart(missionId: string, opId?: string): Promise<CallResult<{ start: string; missionId: string; at: number }>>;
  victory(op: VictoryOp, base: number): Promise<CallResult<VictoryAnswer>>;
  /** GH-1680 C6: `credits` is the member's row while `flags.credits` is open (seeded by this PUT when there was none). */
  putCampaign(op: CampaignOp, base: number): Promise<CallResult<{ campaign: CampaignView | { revision: number; digest: string }; credits?: CreditsView }>>;
  spend(ask: CoinAskWire): Promise<CallResult<{ wallet: WalletView }>>;
  /** GH-1680 C4: a credit Buy, sent only while the server holds the member's credits (`ServerState.credits`). No price. */
  creditSpend(ask: CreditAskWire): Promise<CallResult<CreditSpendAnswer>>;
  /** GH-1680 C5: "New campaign"'s credit half (clears `campaign_paid`), sent only while the server holds the credits. */
  creditNewCampaign(): Promise<CallResult<CreditSpendAnswer>>;
  /** GH-1384: a member's one-time Switch or Return. The server decides and prices it: the ask names no price and no flag. */
  branchMove(action: BranchAction, ask: BranchAsk): Promise<CallResult<BranchAnswer>>;
  /** GH-1680 C10: the credits work a claim leaves (the seed from the stored campaign), an outbox op. `credits` is the row, or null. */
  creditSettle(op: CreditSettleOp): Promise<CallResult<{ credits: CreditsView | null }>>;
  coupon(code: string): Promise<CallResult<CouponAnswer>>;
  resetFree(): Promise<CallResult<ResetFreeAnswer>>;
  putSlot(op: SlotPutOp): Promise<CallResult<{ slot: SlotMetaView }>>;
  deleteSlot(op: SlotDeleteOp): Promise<CallResult<{ ok: true }>>;
  claim(body: ClaimBody): Promise<CallResult<ClaimResult>>;
  /** The member's match history, newest first (GH-1075 A3): `before` is the previous page's `next`. */
  matches(before?: string): Promise<CallResult<MatchesView>>;
  /** The member's own coin history, newest first (GH-1370 C1): `before` is the previous page's `next`. */
  coins(before?: string): Promise<CallResult<CoinsView>>;
}

/** The `r=` codes the provider returns append to the profile path (plan section 0, ruling 12; `google` and `already` are GH-1075 §3.4). */
export const RETURN_CODES = ['ok', 'linked', 'cancelled', 'expired', 'nocookie', 'invalid', 'steam', 'closed', 'limit', 'taken', 'google', 'already'] as const;
export type ReturnCode = (typeof RETURN_CODES)[number];

/** The providers `GET open` and the `p=` return parameter may name. An allow-list: anything else is dropped. */
export const PROVIDERS = ['google', 'steam'] as const;
export type Provider = (typeof PROVIDERS)[number];

/** `p=` on the profile path: which provider the return was about. Selects wording only, never behaviour. Unknown or missing is null. */
export function readReturnProvider(query: URLSearchParams): Provider | null {
  const p = query.get('p');
  return PROVIDERS.find((c) => c === p) ?? null;
}

export function readReturnCode(query: URLSearchParams): ReturnCode | null {
  const r = query.get('r');
  return RETURN_CODES.find((c) => c === r) ?? null;
}

const BASE = '/api/account/';

/**
 * GH-2516: how long `call()` waits for an answer's headers before it aborts the request. A timed-out call is the network
 * failure every caller already handles (`{ error: 'network', status: 0 }`), and op ids keep a write that lands late
 * idempotent. 10 s is `HEARTBEAT_MS` (sync.ts): one hung request then holds the cross-tab flush lock, and every Buy
 * queued behind it, for about one heartbeat (a drain that makes several calls in a row can wait that long on each). It
 * is twice boot's `FIRST_STATE_MS` (5 s, its wait for one small GET). A literal, not an import: sync.ts imports this file.
 */
export const ACCOUNT_CALL_DEADLINE_MS = 10_000;
/**
 * GH-2516: the slowest upload the deadline still allows for. Every whole 32 KiB of request body adds a second, so a claim
 * at `CLAIM_BODY_MAX` (1 MiB, claim.ts) gets 10 + 32 s and still lands over a 0.26 Mbit/s uplink; a body under 32 KiB
 * (every Buy, a logout, most campaign PUTs) keeps the bare 10 s.
 */
export const ACCOUNT_UPLOAD_FLOOR_BYTES_PER_S = 32_768;
/** The deadline for a request whose body is `bodyBytes` long. */
export function accountCallDeadlineMs(bodyBytes: number): number {
  return ACCOUNT_CALL_DEADLINE_MS + Math.floor(bodyBytes / ACCOUNT_UPLOAD_FLOOR_BYTES_PER_S) * 1000;
}
/** The answer's `retry-after` as a field to spread: nothing when it has none, or one that is not whole seconds. */
function retryAfterOf(res: Response): { retryAfter?: number } {
  const v = res.headers.get('retry-after');
  return v !== null && /^\d{1,9}$/.test(v) ? { retryAfter: Number(v) } : {};
}
const OFF: AccountError = { error: 'off', status: 0 };

export function createAccountClient(o: { enabled: boolean; fetch: typeof fetch; newOpId: () => string }): AccountClient {
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { 'x-rl-account': '1' };
    const init: RequestInit = { method, headers, credentials: 'same-origin' };
    // The worker answers 415 to a body method without this header, so an empty body is '{}', never nothing.
    let bytes = 0;
    if (method !== 'GET') {
      headers['content-type'] = 'application/json';
      const text = JSON.stringify(body ?? {});
      init.body = text;
      bytes = new TextEncoder().encode(text).length;
    }
    // The deadline covers the request (its upload included) up to its answer's headers: the abort drops it, and the race
    // settles the call even for a fetch that ignores the signal. The timer is cleared once the headers land, so a body
    // being read is never cut.
    const ms = accountCallDeadlineMs(bytes);
    const abort = new AbortController();
    init.signal = abort.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error(`account call ${method} ${path}: no answer in ${ms} ms`));
      }, ms);
    });
    try {
      return await Promise.race([o.fetch(BASE + path, init), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function failure(res: Response): Promise<AccountError> {
    let error = 'error';
    try {
      const j = (await res.json()) as { error?: unknown };
      if (typeof j.error === 'string') error = j.error;
    } catch {
      /* a non-JSON body keeps the generic code */
    }
    return { error, status: res.status, ...retryAfterOf(res) };
  }
  async function okOrError(method: string, path: string, body?: unknown): Promise<'ok' | AccountError> {
    if (!o.enabled) return OFF;
    try {
      const res = await call(method, path, body);
      return res.ok ? 'ok' : await failure(res);
    } catch {
      return { error: 'network', status: 0 };
    }
  }
  async function signOut(path: string, goneIsOk: boolean): Promise<'ok' | AccountError> {
    const r = await okOrError('POST', path);
    return goneIsOk && r !== 'ok' && r.status === 401 ? 'ok' : r;
  }
  async function result<T>(method: string, path: string, body?: unknown): Promise<CallResult<T>> {
    if (!o.enabled) return { ok: false, status: 0, body: { error: 'off' } };
    try {
      const res = await call(method, path, body);
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        /* a non-JSON body is null */
      }
      return res.status === 200 ? { ok: true, status: 200, body: parsed as T } : { ok: false, status: res.status, body: parsed, ...retryAfterOf(res) };
    } catch {
      return { ok: false, status: 0, body: { error: 'network' } };
    }
  }
  async function start(path: string, purpose: string): Promise<{ url: string } | AccountError> {
    if (!o.enabled) return OFF;
    try {
      const res = await call('POST', path, { purpose });
      if (!res.ok) return await failure(res);
      const j = (await res.json()) as { url?: unknown };
      return typeof j.url === 'string' ? { url: j.url } : { error: 'error', status: res.status };
    } catch {
      return { error: 'network', status: 0 };
    }
  }
  /** `GET open`'s body, or null when the client is disabled, the call fails, or the answer is not a JSON object. `open()`,
   *  `providers()` and `queue()` each read their own field of it. */
  async function readOpen(): Promise<{ open?: unknown; providers?: unknown; queue?: unknown } | null> {
    if (!o.enabled) return null;
    try {
      const res = await call('GET', 'open');
      if (!res.ok) return null;
      const j: unknown = await res.json();
      return typeof j === 'object' && j !== null ? (j as { open?: unknown; providers?: unknown; queue?: unknown }) : null;
    } catch {
      return null;
    }
  }
  const slotPath = (id: string): string => `slots/${encodeURIComponent(id)}`;
  return {
    enabled: o.enabled,
    async open() {
      return (await readOpen())?.open === true;
    },
    async providers() {
      const j = await readOpen();
      return j !== null && Array.isArray(j.providers) ? PROVIDERS.filter((p) => (j.providers as unknown[]).includes(p)) : [];
    },
    async queue() {
      return (await readOpen())?.queue === true;
    },
    async me() {
      if (!o.enabled) return { kind: 'off' };
      try {
        const res = await call('GET', 'me');
        if (res.status === 401) return { kind: 'signedOut' };
        if (!res.ok) return { kind: 'off' };
        const j = (await res.json()) as Omit<Extract<MeResult, { kind: 'signedIn' }>, 'kind'>;
        return { kind: 'signedIn', publicId: j.publicId, displayName: j.displayName, showRecord: j.showRecord, avatar: j.avatar, createdDay: j.createdDay, fresh: j.fresh, identities: j.identities };
      } catch {
        return { kind: 'off' };
      }
    },
    steamStart: (purpose) => start('steam/start', purpose),
    googleStart: (purpose) => start('google/start', purpose),
    // For logout a 401 means this session is already gone, which is what the caller wanted. For logoutAll it means
    // nothing was ended (the other sessions are still live), so it stays a failure.
    logout: () => signOut('logout', true),
    logoutAll: () => signOut('logout-all', false),
    patchProfile: (p) => okOrError('PATCH', 'profile', { op_id: o.newOpId(), ...p }),
    deleteIdentity: (id) => okOrError('DELETE', `identity/${encodeURIComponent(id)}`, { op_id: o.newOpId() }),
    async exportData() {
      if (!o.enabled) return OFF;
      try {
        const res = await call('GET', 'export');
        return res.ok ? await res.blob() : await failure(res);
      } catch {
        return { error: 'network', status: 0 };
      }
    },
    deleteAccount: (a) => okOrError('POST', 'delete', a.telemetryPlayer === undefined ? {} : { telemetryPlayer: a.telemetryPlayer }),
    state: () => result('GET', 'state'),
    slot: (id) => result('GET', slotPath(id)),
    missionStart: (missionId, opId) => result('POST', 'mission/start', { op_id: opId ?? o.newOpId(), missionId }),
    victory: (op, base) =>
      result('POST', 'victory', { op_id: op.opId, missionId: op.missionId, stars: op.stars, start: op.start, base, campaign: op.campaign, challenge: op.challenge, credit: op.credit }),
    putCampaign: (op, base) => result('PUT', 'campaign', { op_id: op.opId, base, ...op.campaign }),
    spend: (ask) => result('POST', 'spend', { op_id: o.newOpId(), ...ask }),
    creditSpend: (ask) => result('POST', 'credits/spend', { op_id: o.newOpId(), ...ask }),
    creditNewCampaign: () => result('POST', 'credits/new-campaign', { op_id: o.newOpId() }),
    branchMove: (action, ask) => result('POST', `branch/${action}`, { op_id: o.newOpId(), ...ask }),
    creditSettle: (op) => result('POST', 'credits/settle', { op_id: op.opId }),
    coupon: (code) => result('POST', 'coupon', { op_id: o.newOpId(), code }),
    resetFree: () => result('POST', 'reset-free', { op_id: o.newOpId() }),
    putSlot: (op) =>
      result('PUT', slotPath(op.slotId), { op_id: op.opId, name: op.slot.name, savedAt: op.slot.savedAt, build: op.slot.build, body: op.slot, origin: op.origin }),
    deleteSlot: (op) => result('DELETE', slotPath(op.slotId), { op_id: op.opId }),
    claim: (body) => result('POST', 'claim', body),
    matches: (before) => result('GET', before === undefined ? 'matches' : `matches?before=${encodeURIComponent(before)}`),
    coins: (before) => result('GET', before === undefined ? 'coins' : `coins?before=${encodeURIComponent(before)}`),
    async gone(idHash) {
      if (!o.enabled) return 'unknown';
      try {
        return (await call('POST', 'gone', { idHash })).status === 410 ? 'deleted' : 'unknown';
      } catch {
        return 'unknown';
      }
    },
  };
}
