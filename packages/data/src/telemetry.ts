/**
 * The telemetry event contract (WP-T1, spec docs/superpowers/specs/2026-09-24-telemetry-design.md).
 *
 * `data/schemas/telemetry_event.schema.json` is the authority. This file is its
 * hand-written twin for the two places that cannot carry Ajv: the browser bundle
 * (size) and the Worker (no `new Function` in the Workers runtime).
 * `telemetry.test.ts` runs every fixture through both and fails on any
 * disagreement, so a change to one without the other cannot pass.
 *
 * Event types: session_start, heartbeat, tutorial_step, mission_start, objective,
 * mission_end, campaign_progress, account, client_error, perf_sample, boot. `account`
 * and the loadout counts on mission_start/mission_end are GH-254 (the /stats account
 * plan). The last three are the field signal (GH-1410): a crash, a frame-time sample
 * and a boot. They carry no IP, email or user agent; the GPU string is the graphics
 * card's own name (`WEBGL_debug_renderer_info`), and an error message is scrubbed on the
 * client before it is sent (`app/src/telemetry/errors.ts`).
 */

export const TELEMETRY_VERSION = 1;

export const TELEMETRY_EVENT_TYPES = [
  'session_start',
  'heartbeat',
  'tutorial_step',
  'mission_start',
  'objective',
  'mission_end',
  'campaign_progress',
  'account',
  'client_error',
  'perf_sample',
  'boot',
] as const;
export type TelemetryEventType = (typeof TELEMETRY_EVENT_TYPES)[number];

export const TELEMETRY_ORDER_VERBS = [
  'move',
  'attackMove',
  'attack',
  'garrison',
  'demolish',
  'chargeTunnel',
  'mount',
  'dismount',
  'smoke',
  'halt',
  'strike',
  'sweep',
  // S-F: appended after 'sweep' so every existing count keeps its key.
  'barrage',
  'smokeScreen',
  // GH-3031 slice 2: the player's breach has its own count (the lead will want it beside `demolish`), appended so every
  // stored count keeps its key. Nothing counts it until slice 4 maps the click to it (`orderVerbOf`).
  'breach',
] as const;
export type TelemetryOrderVerb = (typeof TELEMETRY_ORDER_VERBS)[number];

export const ACCOUNT_REASONS = ['mission_start', 'payout', 'purchase', 'reset'] as const;
export type AccountReason = (typeof ACCOUNT_REASONS)[number];

export const UNIT_ID_PATTERN = /^[a-z0-9_]{1,32}$/;
/** `unit.track.N`, with `a` or `b` after N on a BRANCHED tier (GH-1384): the branch the account holds there. Absent while branching is closed. */
export const TIER_PATTERN = /^[a-z0-9_]{1,32}\.[a-z0-9_]{1,32}\.[1-9][ab]?$/;

export type CountMap = Record<string, number>;

/** GH-1410. An error's class name (`TypeError`), never its text. */
export const ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** A scrubbed, truncated message: printable ASCII only, 120 characters at most (`app/src/telemetry/errors.ts` does the scrubbing). */
export const ERROR_MESSAGE_PATTERN = /^[\x20-\x7e]{0,120}$/;
/** A 32-bit hash of the normalised stack, 8 lower-case hex digits. */
export const STACK_HASH_PATTERN = /^[0-9a-f]{8}$/;
/**
 * The graphics card's FAMILY, as `gpuFamily` returns it (`Apple M3`, `NVIDIA RTX 30-series`, `Intel UHD`): letters, digits, spaces and ( ) . + -,
 * 40 characters at most. NEVER the raw `WEBGL_debug_renderer_info` string, which on Windows and Linux carries PCI device ids and driver versions.
 */
export const GPU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ().+-]{0,39}$/;
export const TELEMETRY_PRESETS = ['high', 'medium', 'low'] as const;
export const TELEMETRY_BACKENDS = ['webgl2', 'webgpu'] as const;
export type TelemetryPreset = (typeof TELEMETRY_PRESETS)[number];
export type TelemetryBackend = (typeof TELEMETRY_BACKENDS)[number];

export const TELEMETRY_SCREENS = ['menu', 'campaign', 'brigade', 'mission', 'tutorial', 'sandbox', 'other'] as const;
export type TelemetryScreen = (typeof TELEMETRY_SCREENS)[number];

export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TESTER_PATTERN = /^[A-Za-z0-9_.-]{1,32}$/;
export const MISSION_PATTERN = /^[a-z0-9_]{1,64}$/;
export const BUILD_PATTERN = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$/;
const OBJECTIVE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const OBJECTIVE_TYPE_PATTERN = /^[a-z_]{1,32}$/;
const CAUSE_PATTERN = /^(force_destroyed|roe_collapse|withdrawn|objective:[A-Za-z0-9_.-]{1,64})$/;
/** A tutorial beat id (`data/tutorial/*.json` step ids). Sent since GH-345's
 *  nine-beat cut; events from before it carry only the index. */
export const TUTORIAL_STEP_ID_PATTERN = /^[a-z0-9_]{1,40}$/;
export const ITEM_PATTERN = /^[a-z0-9_]{1,32}(\.[a-z0-9_]{1,32}\.[1-9][ab]?)?$/;

export interface TelemetryEnvelope {
  v: 1;
  player: string;
  session: string;
  tester?: string;
  build: string;
  /** Client epoch milliseconds. */
  t: number;
  /** Present only on sandbox traffic, which `/stats` excludes by default. */
  dev?: true;
}

export type TelemetryEvent = TelemetryEnvelope &
  (
    | { type: 'session_start'; screen: TelemetryScreen; renderer: 'three' | 'pixi'; viewport: [number, number]; returning: boolean }
    | { type: 'heartbeat'; mission: string; tick: number }
    | { type: 'tutorial_step'; step: number; steps: number; prevMs: number; id?: string }
    | { type: 'mission_start'; mission: string; replay: boolean; deployed?: CountMap; fromRoster?: CountMap }
    | {
        type: 'objective';
        mission: string;
        objective: string;
        objectiveType: string;
        primary: boolean;
        status: 'complete' | 'failed';
        tick: number;
      }
    | {
        type: 'mission_end';
        mission: string;
        result: 'victory' | 'defeat' | 'abandoned';
        /** `force_destroyed`, `roe_collapse`, `withdrawn` (#540) or `objective:<id>`; defeats only. */
        cause?: string;
        tick: number;
        roe: number;
        fielded: number;
        lost: number;
        objectivesDone: number;
        objectivesTotal: number;
        bought?: CountMap;
        orders?: Partial<Record<TelemetryOrderVerb, number>>;
      }
    | { type: 'campaign_progress'; mission: string; missionsWon: number }
    | {
        type: 'account';
        reason: AccountReason;
        mission?: string;
        credits: number;
        earned: number;
        unlocks: string[];
        tiers: string[];
        item?: string;
        price?: number;
        paid?: number;
      }
    | { type: 'client_error'; name: string; message: string; hash: string; screen?: TelemetryScreen; mission?: string }
    | {
        type: 'perf_sample';
        mission: string;
        /** Living units of both sides when the sample closed. */
        units: number;
        preset: TelemetryPreset;
        backend: TelemetryBackend;
        gpu?: string;
        /** Frames in the sample. */
        frames: number;
        /** Frame time percentiles, milliseconds, to 0.1. */
        p50: number;
        p95: number;
        p99: number;
      }
    | { type: 'boot'; ttffMs: number; backend: TelemetryBackend; preset: TelemetryPreset; gpu?: string }
  );


/**
 * A raw graphics-card string reduced to a family, so one card's many driver spellings are one row and no device id or driver version leaves the
 * browser. Anything it does not recognise is `Other`, never the raw text. Every result satisfies `GPU_PATTERN`.
 */
export function gpuFamily(gpu: string | null | undefined): string {
  if (gpu === null || gpu === undefined || gpu.trim() === '') return 'Unknown';
  const g = gpu;
  if (/swiftshader|llvmpipe|software|softpipe|microsoft basic render/i.test(g)) return 'Software (no GPU)';
  // GH-2599: one or two digits, and no third after them. Every Apple chip so far (M1 to M4, A12 to A18) is one or two; a longer run
  // is no chip name, and taken whole it was raw browser text that could run past GPU_PATTERN's 40 and lose the event.
  const apple = /Apple ([MA]\d{1,2})(?!\d)/i.exec(g);
  if (apple?.[1]) return `Apple ${apple[1].toUpperCase()}`;
  if (/Apple/i.test(g)) return 'Apple (other)';
  const nv = /(RTX|GTX)\s*(\d{2})\d{2}/i.exec(g);
  if (nv?.[1] && nv[2]) return `NVIDIA ${nv[1].toUpperCase()} ${nv[2]}-series`;
  if (/NVIDIA|GeForce|Quadro/i.test(g)) return 'NVIDIA (other)';
  const amd = /Radeon\s*(RX|Pro|Vega|HD)?\s*(\d)?/i.exec(g);
  if (/AMD|Radeon/i.test(g)) {
    if (amd?.[1]?.toUpperCase() === 'RX' && amd[2]) return `AMD Radeon RX ${amd[2]}000-series`;
    return 'AMD (other)';
  }
  if (/Intel/i.test(g)) {
    if (/Arc/i.test(g)) return 'Intel Arc';
    if (/Iris(?:\(R\))?\s*Xe/i.test(g)) return 'Intel Iris Xe';
    if (/Iris/i.test(g)) return 'Intel Iris';
    if (/UHD/i.test(g)) return 'Intel UHD';
    if (/HD Graphics/i.test(g)) return 'Intel HD';
    return 'Intel (other)';
  }
  const adreno = /Adreno.*?(\d)\d{2}/i.exec(g);
  if (adreno?.[1]) return `Qualcomm Adreno ${adreno[1]}xx`;
  if (/Adreno/i.test(g)) return 'Qualcomm Adreno (other)';
  if (/Mali/i.test(g)) return 'ARM Mali';
  return 'Other';
}

type Rec = Record<string, unknown>;
const ENVELOPE_KEYS = ['v', 'type', 'player', 'session', 'tester', 'build', 't', 'dev'];
const BODY_KEYS: Record<TelemetryEventType, readonly string[]> = {
  session_start: ['screen', 'renderer', 'viewport', 'returning'],
  heartbeat: ['mission', 'tick'],
  tutorial_step: ['step', 'steps', 'prevMs', 'id'],
  mission_start: ['mission', 'replay', 'deployed', 'fromRoster'],
  objective: ['mission', 'objective', 'objectiveType', 'primary', 'status', 'tick'],
  mission_end: [
    'mission',
    'result',
    'cause',
    'tick',
    'roe',
    'fielded',
    'lost',
    'objectivesDone',
    'objectivesTotal',
    'bought',
    'orders',
  ],
  campaign_progress: ['mission', 'missionsWon'],
  account: ['reason', 'mission', 'credits', 'earned', 'unlocks', 'tiers', 'item', 'price', 'paid'],
  client_error: ['name', 'message', 'hash', 'screen', 'mission'],
  perf_sample: ['mission', 'units', 'preset', 'backend', 'gpu', 'frames', 'p50', 'p95', 'p99'],
  boot: ['ttffMs', 'backend', 'preset', 'gpu'],
};

const OPTIONAL_KEYS: Record<TelemetryEventType, readonly string[]> = {
  session_start: [],
  heartbeat: [],
  tutorial_step: ['id'],
  objective: [],
  campaign_progress: [],
  mission_start: ['deployed', 'fromRoster'],
  mission_end: ['cause', 'bought', 'orders'],
  account: ['mission', 'item', 'price', 'paid'],
  client_error: ['screen', 'mission'],
  perf_sample: ['gpu'],
  boot: ['gpu'],
};

const isInt = (x: unknown, min: number, max: number): boolean =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const matches = (x: unknown, re: RegExp): boolean => typeof x === 'string' && re.test(x);
const isBool = (x: unknown): boolean => typeof x === 'boolean';
const TICK_MAX = 1_000_000_000;
const isMs = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 10_000;
const COUNT_MAX = 100_000;

const isCountMap = (x: unknown, keyOk: (k: string) => boolean, maxKeys: number): boolean => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const entries = Object.entries(x as Rec);
  return entries.length <= maxKeys && entries.every(([k, v]) => keyOk(k) && isInt(v, 0, COUNT_MAX));
};
const isIdList = (x: unknown, re: RegExp, max: number): boolean =>
  Array.isArray(x) && x.length <= max && x.every((s) => matches(s, re));
const unitKey = (k: string): boolean => UNIT_ID_PATTERN.test(k);
const verbKey = (k: string): boolean => (TELEMETRY_ORDER_VERBS as readonly string[]).includes(k);
const optional = (e: Rec, k: string, ok: (v: unknown) => boolean): boolean => e[k] === undefined || ok(e[k]);

function bodyValid(e: Rec, type: TelemetryEventType): boolean {
  switch (type) {
    case 'session_start':
      return (
        (TELEMETRY_SCREENS as readonly unknown[]).includes(e.screen) &&
        // 'pixi' stays accepted after the backend's retirement (WP-A3.3): a
        // build cached before it can still post one, and old rows carry it.
        // The app itself sends 'three' only (`app/src/telemetry/events.ts`).
        (e.renderer === 'three' || e.renderer === 'pixi') &&
        Array.isArray(e.viewport) &&
        e.viewport.length === 2 &&
        e.viewport.every((n) => isInt(n, 0, 20000)) &&
        isBool(e.returning)
      );
    case 'heartbeat':
      return matches(e.mission, MISSION_PATTERN) && isInt(e.tick, 0, TICK_MAX);
    case 'tutorial_step':
      return (
        isInt(e.step, 0, 200) &&
        isInt(e.steps, 1, 200) &&
        isInt(e.prevMs, 0, Number.MAX_SAFE_INTEGER) &&
        optional(e, 'id', (v) => matches(v, TUTORIAL_STEP_ID_PATTERN))
      );
    case 'mission_start':
      return (
        matches(e.mission, MISSION_PATTERN) &&
        isBool(e.replay) &&
        optional(e, 'deployed', (v) => isCountMap(v, unitKey, 64)) &&
        optional(e, 'fromRoster', (v) => isCountMap(v, unitKey, 64))
      );
    case 'objective':
      return (
        matches(e.mission, MISSION_PATTERN) &&
        matches(e.objective, OBJECTIVE_PATTERN) &&
        matches(e.objectiveType, OBJECTIVE_TYPE_PATTERN) &&
        isBool(e.primary) &&
        (e.status === 'complete' || e.status === 'failed') &&
        isInt(e.tick, 0, TICK_MAX)
      );
    case 'mission_end':
      return (
        matches(e.mission, MISSION_PATTERN) &&
        (e.result === 'victory' || e.result === 'defeat' || e.result === 'abandoned') &&
        (e.cause === undefined || matches(e.cause, CAUSE_PATTERN)) &&
        isInt(e.tick, 0, TICK_MAX) &&
        isInt(e.roe, 0, 100) &&
        isInt(e.fielded, 0, COUNT_MAX) &&
        isInt(e.lost, 0, COUNT_MAX) &&
        isInt(e.objectivesDone, 0, COUNT_MAX) &&
        isInt(e.objectivesTotal, 0, COUNT_MAX) &&
        optional(e, 'bought', (v) => isCountMap(v, unitKey, 64)) &&
        optional(e, 'orders', (v) => isCountMap(v, verbKey, TELEMETRY_ORDER_VERBS.length))
      );
    case 'campaign_progress':
      return matches(e.mission, MISSION_PATTERN) && isInt(e.missionsWon, 0, COUNT_MAX);
    case 'account':
      return (
        (ACCOUNT_REASONS as readonly unknown[]).includes(e.reason) &&
        optional(e, 'mission', (v) => matches(v, MISSION_PATTERN)) &&
        isInt(e.credits, 0, COUNT_MAX) &&
        isInt(e.earned, 0, COUNT_MAX) &&
        isIdList(e.unlocks, UNIT_ID_PATTERN, 64) &&
        isIdList(e.tiers, TIER_PATTERN, 256) &&
        optional(e, 'item', (v) => matches(v, ITEM_PATTERN)) &&
        optional(e, 'price', (v) => isInt(v, 0, COUNT_MAX)) &&
        optional(e, 'paid', (v) => isInt(v, 0, COUNT_MAX))
      );
    case 'client_error':
      return (
        matches(e.name, ERROR_NAME_PATTERN) &&
        matches(e.message, ERROR_MESSAGE_PATTERN) &&
        matches(e.hash, STACK_HASH_PATTERN) &&
        optional(e, 'screen', (v) => (TELEMETRY_SCREENS as readonly unknown[]).includes(v)) &&
        optional(e, 'mission', (v) => matches(v, MISSION_PATTERN))
      );
    case 'perf_sample':
      return (
        matches(e.mission, MISSION_PATTERN) &&
        isInt(e.units, 0, COUNT_MAX) &&
        (TELEMETRY_PRESETS as readonly unknown[]).includes(e.preset) &&
        (TELEMETRY_BACKENDS as readonly unknown[]).includes(e.backend) &&
        optional(e, 'gpu', (v) => matches(v, GPU_PATTERN)) &&
        isInt(e.frames, 1, COUNT_MAX) &&
        isMs(e.p50) &&
        isMs(e.p95) &&
        isMs(e.p99)
      );
    case 'boot':
      return (
        isInt(e.ttffMs, 0, 600_000) &&
        (TELEMETRY_BACKENDS as readonly unknown[]).includes(e.backend) &&
        (TELEMETRY_PRESETS as readonly unknown[]).includes(e.preset) &&
        optional(e, 'gpu', (v) => matches(v, GPU_PATTERN))
      );
  }
}

export function isTelemetryEvent(x: unknown): x is TelemetryEvent {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const e = x as Rec;
  if (!(TELEMETRY_EVENT_TYPES as readonly unknown[]).includes(e.type)) return false;
  const type = e.type as TelemetryEventType;
  const allowed = new Set([...ENVELOPE_KEYS, ...BODY_KEYS[type]]);
  for (const k of Object.keys(e)) if (!allowed.has(k)) return false;
  const required = BODY_KEYS[type].filter((k) => !OPTIONAL_KEYS[type].includes(k));
  for (const k of required) if (!(k in e)) return false;
  if (e.v !== TELEMETRY_VERSION) return false;
  if (!matches(e.player, ID_PATTERN) || !matches(e.session, ID_PATTERN)) return false;
  if (e.tester !== undefined && !matches(e.tester, TESTER_PATTERN)) return false;
  if (!matches(e.build, BUILD_PATTERN)) return false;
  if (!isInt(e.t, 0, Number.MAX_SAFE_INTEGER)) return false;
  if (e.dev !== undefined && e.dev !== true) return false;
  return bodyValid(e, type);
}
