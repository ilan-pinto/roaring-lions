import type { KVLike } from './account/kv';

/** The slice of Cloudflare's D1 API this Worker uses. Declared here rather than
 *  imported from @cloudflare/workers-types: those redeclare Request/Response and
 *  collide with the DOM lib the repo's root typecheck runs under. */
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  run(): Promise<unknown>;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(statements: D1Stmt[]): Promise<unknown[]>;
}
export interface RateLimiter {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}
export interface DurableObjectStubLike { fetch(request: Request): Promise<Response> }
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}
export interface Env {
  /** GH-954 P3: any value but empty, `0` or `false` makes /arena-results and /arena-results.json answer 404, no deploy. */
  ARENA_RESULTS_HIDDEN?: string;
  DB: D1Like;
  ASSETS: { fetch(request: Request): Promise<Response> };
  INGEST_LIMIT?: RateLimiter;
  /** GH-3004: the size of the telemetry database, in bytes, at which /api/events stores no more that day (`ingest.ts`,
   *  `DB_FULL_BYTES`, 320,000,000). A `vars` value of digits; anything else is the default. */
  TELEMETRY_DB_FULL_BYTES?: string;
  /** Comma-separated extra origins allowed to POST (e.g. a custom domain). */
  ALLOWED_ORIGINS?: string;
  /** Rate limit on POST /stats/login, keyed on the connecting IP (its /64 for IPv6, GH-2906). */
  LOGIN_LIMIT?: RateLimiter;
  /** The /stats password, set as a Worker secret. Unset or empty fails closed:
   *  every /stats* path answers 403. */
  STATS_PASSWORD?: string;
  /** GH-464: POST /api/feedback, keyed on the connecting IP (its /64 for IPv6, GH-2906) (5 a minute). */
  FEEDBACK_LIMIT?: RateLimiter;
  /** GH-464 kill switch, the deploy-free half: any non-empty value other than
   *  "0"/"false" closes feedback. Set with `npx wrangler secret put
   *  FEEDBACK_CLOSED` (a secret survives deploys; a dashboard var does not).
   *  The other half is the D1 `flags` row, flipped from /stats/feedback. */
  FEEDBACK_CLOSED?: string;
  /** GH-1414: POST /api/crash, keyed on the connecting IP (its /64 for IPv6, GH-2906) (5 a minute). */
  CRASH_LIMIT?: RateLimiter;
  /** GH-1414 kill switch, the deploy-free half: any non-empty value other than "0"/"false" closes /api/crash, with no
   *  database read (`npx wrangler secret put CRASH_CLOSED`). The other half is the D1 `flags` row `crash`, which must read
   *  'open' (no row is closed). */
  CRASH_CLOSED?: string;
  /** GH-2718 (GH-1417 S4, the lead's D8): the versus chat kill switch, the deploy-free half: any non-empty value other than
   *  "0"/"false" makes every match room drop chat and quick chat and tell both seats `chat: false` in the lobby. Rooms run on
   *  the relay, so set it there (`npx wrangler secret put CHAT_CLOSED --config wrangler.relay.jsonc`). The other half is the
   *  D1 `flags` row `chat` (`chat-switch.ts`), flipped from /stats/feedback. */
  CHAT_CLOSED?: string;
  /** GH-3004: the room-creation switch, the deploy-free half: any non-empty value other than "0"/"false" makes `POST /api/match`
   *  (versus and sandbox) answer 503 `rooms are closed`, read before any database statement; running rooms are untouched. Set on
   *  the GAME Worker (`npx wrangler secret put ROOMS_CLOSED`). The other half is the ACCOUNTS `flags` row `rooms` (`match/room-switch.ts`). */
  ROOMS_CLOSED?: string;
  /** N0: the MatchRoom Durable Object namespace (wrangler.jsonc `durable_objects`). GH-1397: from the lead's cut on,
   *  the relay Worker's (`script_name: roaring-lions-relay`); before it, the game Worker's own. Read only through
   *  `match/routes.ts`'s `roomsOf`. */
  ROOMS?: DurableObjectNamespaceLike;
  /** GH-1397 (D-R4): the game Worker's own MatchRoom namespace, bound by the cut PR as the rollback lever's target and
   *  otherwise idle. Unbound before the cut. Read only through `roomsOf`. */
  ROOMS_LEGACY?: DurableObjectNamespaceLike;
  /** GH-1397 (D-R4): the no-deploy rollback switch. Exactly `'0'`, with `ROOMS_LEGACY` bound, makes every route use the
   *  legacy namespace; unset or any other value uses `ROOMS`. Set by the lead as a secret (`npx wrangler secret put
   *  ROOMS_NEW`, like FEEDBACK_CLOSED: a secret survives deploys, a dashboard var does not). */
  ROOMS_NEW?: string;
  /** N0: room creation and joins, keyed on the connecting IP (its /64 for IPv6, GH-2906) (6 a minute). */
  ROOM_LIMIT?: RateLimiter;
  /** #559 M-1: socket upgrades, keyed on the connecting IP (its /64 for IPv6, GH-2906) (60 a minute):
   *  its own limiter, so a reconnect once a second never trips ROOM_LIMIT. The 60 is shared by everyone behind one address, as an
   *  IPv4 NAT always shared it and now an IPv6 /64 too (GH-2906): two seats in one home both in a once-a-second reconnect loop
   *  can trip it. */
  WS_LIMIT?: RateLimiter;
  /** Snapshot S3, Ruling 12: POST and GET of a room's snapshot, keyed on the
   *  connecting IP, its /64 for IPv6 (12 a minute; GH-2906). Its own limiter, so ROOM_LIMIT's six is not spent on it. */
  SNAP_LIMIT?: RateLimiter;
  /** N0: signs seat tickets. Its own secret, never STATS_PASSWORD. Unset fails
   *  closed: every /api/match path answers 503. */
  TICKET_SECRET?: string;
  /** GH-954 W1: "1" lets `POST /api/match/:code/watch` mint a spectator ticket. Set ONLY by the local
   *  relay (`tools/src/net/local-relay.ts`), never in `wrangler.jsonc` and never as a secret: without it the
   *  route answers 404 and the Worker cannot be watched. */
  ARENA_WATCH?: string;
  /** GH-687 P0: the most rooms a UTC day, every room counted (default 37, GH-2154). GH-2879 (the casual queue design's Q3):
   *  guests' friend rooms and public rooms share `ROOM_DAY_OPEN_CAP` of them (default 30), public at most `ROOM_DAY_PUBLIC_CAP`
   *  (default 22) and guests at most `ROOM_DAY_GUEST_CAP` (default 8); a member's friend room is refused by the total alone.
   *  Whole numbers as text, like every `vars` value; a bad one is the default. `match/room-budget.ts`. */
  ROOM_DAY_CAP?: string;
  ROOM_DAY_OPEN_CAP?: string;
  ROOM_DAY_PUBLIC_CAP?: string;
  ROOM_DAY_GUEST_CAP?: string;
  /** GH-687 P0: the most versus rooms one address makes a UTC day (default 10); the address is hashed with a daily key and never stored. */
  ROOM_DAY_IP_CAP?: string;
  /** GH-2891: a GUEST's friend room is refused once its address has this many rooms today (default 3, never above
   *  `ROOM_DAY_IP_CAP`), so one address cannot spend all 8 guest places. Members keep `ROOM_DAY_IP_CAP`. */
  ROOM_DAY_GUEST_IP_CAP?: string;
  /** GH-687 P0: the pepper of `pidOf` (the anonymous player id the server may keep). A secret of its own, never `TICKET_SECRET`. Unset: no pid is made. */
  RATING_PEPPER?: string;
  /** GH-2877 (casual queue slice 4): the pepper of the identity lock's key (`queue/lock-key.ts`), a secret of its own, apart from
   *  `RATING_PEPPER` and `TICKET_SECRET`. Unset: no lock key can be made, so `flags.casual` = 'open' reads as 'testers' and the lock
   *  admin answers 503. Rotating it drops every lock. The lead sets it; no agent does. */
  QUEUE_LOCK_PEPPER?: string;
  /** GH-687 slice 1: the `Matchmaker` Durable Object namespace (the casual queue, one object `mm:casual`, `queue/contract.ts`).
   *  Unbound until the lead's production step (migration tag `mm-v1`, binding `QUEUE`): the one queue path, `/api/queue/ws`,
   *  answers 503 (`handleQueue`). The relay Worker has NO such binding: the room never calls the object, the object polls it. */
  QUEUE?: DurableObjectNamespaceLike;
  /** GH-687 slice 1: the queue socket's upgrade, keyed on the address's `ipBudgetAddress` (the /64 for IPv6; 6 a minute; namespace
   *  1009, the lead's step). Bound `QUEUE` with this unbound answers 503: a queue with no limiter is never open. */
  QUEUE_LIMIT?: RateLimiter;
  /** GH-1075 A1: the accounts database. Unbound answers 503 on every /api/account/* path. */
  ACCOUNTS?: D1Like;
  /** GH-1075: deletion tombstones (90 days). */
  ACCOUNT_TOMBSTONES?: KVLike;
  /** GH-1075: 10 a minute per IP (its /64 for IPv6, GH-2906). */
  ACCOUNT_LIMIT?: RateLimiter;
  /** GH-1075: 60 a minute per IP (its /64 for IPv6, GH-2906), for the cheap ops. */
  ACCOUNT_OP_LIMIT?: RateLimiter;
  /** GH-1075: comma-separated extra origins for WebAuthn client data and the Steam realm. A local relay needs this and ALLOWED_ORIGINS both set. */
  ACCOUNT_ORIGINS?: string;
  /** GH-1075 G3: Google OAuth client id, a Worker secret. Unset (or empty) with the secret below: `google/start` answers 503 `provider_off`. */
  GOOGLE_CLIENT_ID?: string;
  /** GH-1075 G3: Google OAuth client secret, a Worker secret. Never logged, never in a response. */
  GOOGLE_CLIENT_SECRET?: string;
}
