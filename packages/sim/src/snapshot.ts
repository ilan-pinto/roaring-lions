import { HASH_SEED, hashWord } from './hash';
import { ONE } from './fixed';
import type { MissionRuntime } from './mission';
import { MAX_RUNTIME_BYTES, encodeRuntimeSection, parseRuntimeSection, planRuntime, runtimeSchemaDigestOf } from './runtime-snapshot';
import { SIM_EVENT_KINDS, STRIKE_SNAPSHOT_KEYS, TICKS_PER_SECOND, type Command, type FieldPoolKeys, type RuntimeCommand, type Sim } from './sim';
import {
  RNG_SNAPSHOT_SCHEMA,
  SIM_SNAPSHOT_SCHEMA,
  rowsOf,
  type SnapshotKind,
  type SnapshotRow,
  type TypedCtor,
} from './snapshot-schema';
import { AIR_LANDING, AIR_WANT_EGRESS, AIR_WANT_REARM_ORDERED, FIRE_SUPPORT_KINDS, MAX_PATROL_WAYPOINTS, MAX_RUN_TILES, ROUT_AFTER_TICKS, SUPP_DECAY } from './tuning';
import { MAX_BARRIER_FOOT_COST, MAX_RESTOCK_S } from './structures';

// encodeSim / restoreSim (net sim snapshot, stage 1, Task 3).
//
// The bytes are canonical: one state gives one byte string, on any engine. The
// format is little-endian, written through a DataView (a typed array's own
// byte order is the platform's, so its memory is never copied raw). It is
// walked off `SIM_SNAPSHOT_SCHEMA`, whose ORDER is the encoding order:
//
//   header   'RLSS' | format u16 | schema digest u32 | matchDigest u32
//            | contentDigest u32 | frameTick u32 | simTick i32 | capacity u32
//            | width u32 | height u32 | hasBoulders u8
//            | hasRuntime u8 | runtime schema digest u32        (44 bytes, fixed)
//            | build (u16 len + UTF-8) | matchId (u16 len + UTF-8)
//   Every fixed-width field comes first and the length-prefixed strings last, so
//   a reader that holds no decoder (the room, spec 5.1) finds `matchDigest` at
//   `SNAPSHOT_MATCH_DIGEST_OFFSET` whatever the build and matchId say.
//   columns  every `state` typed array, schema order: u32 length, then elements
//   scalars  every `state` scalar, schema order: i32, or u8 for a boolean
//   rng      Rng.state: u32 length, then elements
//   tail     u32 length, then canonical JSON of the `aux` rows (events,
//            strikes, patrol leg ids, structure tiles, the command queue and
//            the runtime queue)
//   runtime  only when hasRuntime = 1: u32 length, then the canonical JSON of the
//            `MissionRuntime` state (runtime-snapshot.ts). The runtime schema digest is 0
//            when there is no runtime, so a snapshot without one does not depend on that table.
//
// What is deliberately NOT here: `config` (rebuilt by the setup that built the
// target) and `scratch` (overwritten before any read). The two queues ARE
// here: `MissionRuntime.step` queues a rally order after the tick, so a frame
// boundary of a runtime world can hold queued commands. The flow-field pool is in the tail as its
// KEYS only (`fieldPool`: watermark, per-slot goal/domain/lastIssued, per-domain
// Map order); restoreSim rebuilds every field from them against the restored
// masks, so the field bytes are never written.

/** The format version. Bump it when the byte layout changes; the schema digest covers the table. */
export const SNAPSHOT_FORMAT = 1;

/** What the caller wants written beside the sim state; all optional in S1 (S3 fills them). */
export interface SnapshotMeta {
  build?: string;
  contentDigest?: number;
  matchId?: string;
  frameTick?: number;
  matchDigest?: number;
}

/** GH-298: every officer column hash() folds behind `officerLive`, and what it holds in a world that never had an officer. */
const OFFICER_COLUMNS_AT_REST: readonly (readonly [string, number])[] = [
  ['auraSuppDecay', SUPP_DECAY], ['auraRoutTicks', ROUT_AFTER_TICKS], ['auraDistribute', 0], ['auraWorkRate', ONE], ['auraBuildRate', ONE],
  ['auraSigMult', ONE], ['ordCharges', 0], ['ordCooldown', 0], ['sigBoostUntil', 0], ['assaultUntil', 0], ['recoverUntil', 0],
  ['digSettle', 0], ['dugIn', 0], ['bornOfOfficer', -1],
];

/** A snapshot the decoder will not accept. `reason` says which check failed. */
export class SnapshotRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`snapshot refused: ${reason}`);
    this.name = 'SnapshotRefused';
    this.reason = reason;
  }
}

const MAGIC = [0x52, 0x4c, 0x53, 0x53]; // 'RLSS'
/** The longest build or matchId, in UTF-8 bytes. */
const MAX_META_BYTES = 256;
/** The longest JSON tail the decoder will read. A fixed cap, independent of anything decoded. */
const MAX_TAIL_BYTES = 4 * 1024 * 1024;
/** Nesting the canonical JSON writer and checker will follow. */
const MAX_JSON_DEPTH = 16;

// ---- the one doorway to Sim's private fields --------------------------------
//
// `Sim`'s columns are private (invariant 4: nothing outside the sim mutates sim
// state), and this file is the codec for them, so it reads and writes them by
// name through a cast. This is the ONLY place that does (snapshot-witness.ts and
// the snapshot tests reach it through the export below); the schema table (and
// its completeness test) is what says the names are right. sim.ts takes no
// edit for it.
/** @internal The fork witness and its tests read and mutate the world by schema name through this; nothing else may. */
export function internals(sim: Sim): Record<string, unknown> {
  return sim as unknown as Record<string, unknown>;
}

// ---- schema digest ----------------------------------------------------------

function kindString(kind: SnapshotKind): string {
  switch (kind.t) {
    case 'typed': {
      const len = kind.len;
      const rule = typeof len === 'string' ? len : 'capacityTimes' in len ? `capacityTimes${len.capacityTimes}` : `fixed${len.fixed}`;
      return `typed:${kind.ctor}:${rule}`;
    }
    case 'object':
      return `object:${kind.shape}`;
    default:
      return kind.t;
  }
}

/**
 * The sim's own `hashWord`, folded over every row's name, class and kind (the
 * Sim rows, then Rng's). A build whose table differs in any row, or in their
 * order, gets a different number, and `restoreSim` refuses it.
 */
export function snapshotSchemaDigest(
  rows: readonly SnapshotRow[] = SIM_SNAPSHOT_SCHEMA,
  rngRows: readonly SnapshotRow[] = RNG_SNAPSHOT_SCHEMA
): number {
  let h = HASH_SEED;
  for (const row of [...rows, ...rngRows]) {
    const s = `${row.name}|${row.cls}|${kindString(row.kind)}\n`;
    for (let i = 0; i < s.length; i++) h = hashWord(h, s.charCodeAt(i));
  }
  return h;
}

/**
 * The byte offset of `matchDigest` (a little-endian u32) in every snapshot: after the magic, the
 * format and the schema digest, and before anything of variable length. The room reads it at this
 * offset without parsing the rest (spec 5.1, 5.3). Moving it is a format change.
 */
export const SNAPSHOT_MATCH_DIGEST_OFFSET = 4 + 2 + 4;
/** How many bytes the fixed-width part of the header takes; the build and matchId strings follow it. */
export const SNAPSHOT_FIXED_HEADER_BYTES = SNAPSHOT_MATCH_DIGEST_OFFSET + 4 + 4 + 4 + 4 + 4 + 4 + 4 + 1 + 1 + 4;

/** Unsigned, because the header word is read back as a u32. */
const SCHEMA_DIGEST = snapshotSchemaDigest() >>> 0;

// ---- typed-array codecs -----------------------------------------------------

/** @internal The integer typed arrays the snapshot walks. Not in the package index. */
export type Typed = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;
/** @internal */
export const isTyped = (v: unknown): v is Typed =>
  v instanceof Int8Array || v instanceof Uint8Array || v instanceof Int16Array || v instanceof Uint16Array || v instanceof Int32Array || v instanceof Uint32Array;

interface Codec {
  readonly size: number;
  readonly is: (a: unknown) => a is Typed;
  readonly get: (v: DataView, o: number) => number;
  readonly set: (v: DataView, o: number, x: number) => void;
}

const CODECS: Record<TypedCtor, Codec> = {
  Int8Array: { size: 1, is: (a): a is Typed => a instanceof Int8Array, get: (v, o) => v.getInt8(o), set: (v, o, x) => v.setInt8(o, x) },
  Uint8Array: { size: 1, is: (a): a is Typed => a instanceof Uint8Array, get: (v, o) => v.getUint8(o), set: (v, o, x) => v.setUint8(o, x) },
  Int16Array: { size: 2, is: (a): a is Typed => a instanceof Int16Array, get: (v, o) => v.getInt16(o, true), set: (v, o, x) => v.setInt16(o, x, true) },
  Uint16Array: { size: 2, is: (a): a is Typed => a instanceof Uint16Array, get: (v, o) => v.getUint16(o, true), set: (v, o, x) => v.setUint16(o, x, true) },
  Int32Array: { size: 4, is: (a): a is Typed => a instanceof Int32Array, get: (v, o) => v.getInt32(o, true), set: (v, o, x) => v.setInt32(o, x, true) },
  Uint32Array: { size: 4, is: (a): a is Typed => a instanceof Uint32Array, get: (v, o) => v.getUint32(o, true), set: (v, o, x) => v.setUint32(o, x, true) },
};

// ---- writer / reader --------------------------------------------------------

class Writer {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  pos = 0;

  private ensure(n: number): void {
    if (this.pos + n <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.pos + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf);
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(x: number): void {
    this.ensure(1);
    this.view.setUint8(this.pos, x);
    this.pos += 1;
  }
  u16(x: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, x, true);
    this.pos += 2;
  }
  u32(x: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, x, true);
    this.pos += 4;
  }
  i32(x: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, x, true);
    this.pos += 4;
  }
  bytes(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }
  /** A typed array as u32 length + elements, through its codec. */
  column(codec: Codec, a: Typed): void {
    this.u32(a.length);
    this.ensure(a.length * codec.size);
    for (let i = 0; i < a.length; i++) codec.set(this.view, this.pos + i * codec.size, a[i]);
    this.pos += a.length * codec.size;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

class Reader {
  pos = 0;
  private readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(n: number): void {
    if (n > this.bytes.length - this.pos) throw new SnapshotRefused('truncated');
  }
  u8(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  u16(): number {
    this.need(2);
    const x = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return x;
  }
  u32(): number {
    this.need(4);
    const x = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return x;
  }
  i32(): number {
    this.need(4);
    const x = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return x;
  }
  /** An i32 at an absolute offset, without moving the cursor. */
  i32At(offset: number): number {
    if (offset < 0 || offset + 4 > this.bytes.length) throw new SnapshotRefused('truncated');
    return this.view.getInt32(offset, true);
  }
  take(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /**
   * Reads a column into `target` in place. The length word must equal the
   * target's own length BEFORE anything is read or written: no allocation, and
   * no loop bound, is ever taken from a decoded number.
   */
  column(codec: Codec, target: Typed, what: string, aliasOf?: string): void {
    const len = this.u32();
    if (len !== target.length) throw new SnapshotRefused(`column ${what}: length ${len}, this world has ${target.length}`);
    this.need(len * codec.size);
    for (let i = 0; i < len; i++) {
      const x = codec.get(this.view, this.pos + i * codec.size);
      if (aliasOf === undefined) target[i] = x;
      else if (target[i] !== x) throw new SnapshotRefused(`column ${what} is the same array as ${aliasOf} in this world, and the two differ`);
    }
    this.pos += len * codec.size;
  }
}

/** True when `s` has an unpaired UTF-16 surrogate (`String.prototype.isWellFormed` is past this lib target). */
function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

function writeString(w: Writer, s: string, what: string): void {
  // A lone surrogate would be silently replaced by U+FFFD on the way out, so the string read back would differ.
  if (hasLoneSurrogate(s)) throw new Error(`encodeSim: ${what} holds an unpaired surrogate`);
  const b = new TextEncoder().encode(s);
  if (b.length > MAX_META_BYTES) throw new Error(`encodeSim: ${what} is ${b.length} bytes, the limit is ${MAX_META_BYTES}`);
  w.u16(b.length);
  w.bytes(b);
}

function readString(r: Reader, what: string): string {
  const len = r.u16();
  if (len > MAX_META_BYTES) throw new SnapshotRefused(`${what}: ${len} bytes, the limit is ${MAX_META_BYTES}`);
  // `fatal` refuses malformed UTF-8; `ignoreBOM` keeps a leading BOM so the text re-encodes to the same bytes.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(r.take(len));
}

function u32Meta(x: number | undefined, what: string): number {
  const v = x ?? 0;
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`encodeSim: meta.${what} must be a u32, got ${String(v)}`);
  return v;
}

// ---- canonical JSON ---------------------------------------------------------

/**
 * Canonical JSON for the tail: keys sorted, integers only, `-0` written as `0`,
 * and nothing that is not null, a boolean, a string, an integer, an array or a
 * plain object of those. Refuses NaN, Infinity, fractions, `undefined`,
 * functions, symbols, bigints, and objects with a prototype (Map, Set, class
 * instances). Throws a plain Error: this is the encoder's own contract.
 */
export function canonicalJson(v: unknown, depth = 0): string {
  if (depth > MAX_JSON_DEPTH) throw new Error('canonicalJson: nested too deep');
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean':
      return v ? 'true' : 'false';
    case 'string':
      return JSON.stringify(v);
    case 'number':
      if (!Number.isInteger(v) || v > Number.MAX_SAFE_INTEGER || v < Number.MIN_SAFE_INTEGER) throw new Error(`canonicalJson: ${String(v)} is not a safe integer`);
      return Object.is(v, -0) ? '0' : String(v);
    case 'object': {
      if (Array.isArray(v)) {
        let out = '[';
        for (let i = 0; i < v.length; i++) {
          if (i > 0) out += ',';
          out += canonicalJson(v[i], depth + 1);
        }
        return out + ']';
      }
      const proto = Object.getPrototypeOf(v) as unknown;
      if (proto !== Object.prototype && proto !== null) throw new Error('canonicalJson: not a plain object');
      const o = v as Record<string, unknown>;
      let out = '{';
      let first = true;
      for (const k of Object.keys(o).sort()) {
        if (k === '__proto__') throw new Error('canonicalJson: key "__proto__"');
        if (!first) out += ',';
        first = false;
        out += JSON.stringify(k) + ':' + canonicalJson(o[k], depth + 1);
      }
      return out + '}';
    }
    default:
      throw new Error(`canonicalJson: cannot encode a ${typeof v}`);
  }
}

// ---- the aux rows (the JSON tail) -------------------------------------------

/** The strike's keys, sorted, from the type-checked tuple in sim.ts. */
const STRIKE_KEYS = [...STRIKE_SNAPSHOT_KEYS].sort().join(',');
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const isPlain = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

interface AuxContext {
  readonly self: Record<string, unknown>;
  readonly cells: number;
  readonly maxStructures: number;
  readonly capacity: number;
}

// ---- the command and runtime queues -------------------------------------------

/**
 * The most commands either queue may hold at a snapshot; the decoder refuses more AND the encoder
 * throws a plain Error above it (a snapshot that could not be restored is never written). It bounds
 * what the producers leave queued at a frame boundary, all of them `MissionRuntime` after its tick:
 * a delivered unit's rally order (an `attackMove`, one per line per delivery, so at most
 * `MAX_PRODUCTION_LINES` x 2 sides), the construct, garrison and patrol orders it issues, and the
 * commit, withdraw, dismount and wave orders a mission's triggers fire. A handful on any shipped
 * mission; 64 is a bound on a corrupt or hostile input, not a tuned number.
 */
export const MAX_QUEUED_COMMANDS = 64;
/** The longest string field of a queued command (a unit or works id). */
const MAX_COMMAND_STRING = 64;

/** What one field of a queued command may hold. `ids` is a list of unit ids, each in `0..capacity-1`. */
type FieldSpec = 'int' | 'ids' | 'bool' | 'str' | 'waypoints' | readonly string[];
type Field = FieldSpec | { readonly opt: FieldSpec };
/** Every key of every variant of the union member for kind `K`, bar `kind` (setStance has two variants). */
type KeysOf<T> = T extends unknown ? Exclude<keyof T, 'kind'> : never;

/**
 * The shape of every `Command`, kind by kind. Typed as a mapped type over the `Command` union, so
 * BOTH directions are compile-time proofs: a new command kind with no entry fails to compile, an entry
 * naming no kind fails to compile, and the same holds for the fields of each kind (a new field on a
 * command must be added here, or the table does not type-check). That is the same guard
 * `SIM_EVENT_KINDS` and `STRIKE_SNAPSHOT_KEYS` give their rows, and it keeps sim.ts untouched.
 * Whether a field is required is read from this table: `{ opt }` may be absent.
 */
const COMMAND_FIELDS: { readonly [K in Command['kind']]: { readonly [F in KeysOf<Extract<Command, { kind: K }>>]: Field } } = {
  move: { ids: 'ids', x: 'int', y: 'int', append: { opt: 'bool' }, exact: { opt: 'bool' }, formation: { opt: 'str' } },
  attackMove: { ids: 'ids', x: 'int', y: 'int', append: { opt: 'bool' }, exact: { opt: 'bool' }, sweep: { opt: 'bool' }, formation: { opt: 'str' } },
  halt: { ids: 'ids' },
  setStance: { ids: 'ids', stance: ['hold', 'ambush', 'patrol'], radius: { opt: 'int' }, waypoints: { opt: 'waypoints' } },
  garrison: { ids: 'ids', structure: 'int', spread: { opt: 'bool' } },
  load: { ids: 'ids', carrier: 'int', carriers: { opt: 'ids' } },
  unload: { ids: 'ids', x: { opt: 'int' }, y: { opt: 'int' } },
  reveal: { side: 'int', x: 'int', y: 'int' },
  callStrike: { caller: 'int', x: 'int', y: 'int', profile: { opt: 'int' } },
  smoke: { ids: 'ids', x: 'int', y: 'int' },
  rally: { officer: 'int' }, // GH-298 (officers S5): the officer is named in its own field, never in `ids`
  assaultOrder: { officer: 'int', squads: 'ids' },
  digIn: { officer: 'int' },
  demolish: { ids: 'ids', structure: 'int', mode: { opt: ['breach'] } },
  chargeTunnel: { ids: 'ids', tunnel: 'int' },
  defuse: { ids: 'ids', device: 'int' },
  enterTunnel: { ids: 'ids', tunnel: 'int' },
  vent: { ids: 'ids', mode: ['raid', 'exit'] },
  attack: { ids: 'ids', target: 'int' },
  rescue: { ids: 'ids', target: 'int' },
  tend: { ids: 'ids', target: 'int' },
  repair: { ids: 'ids', target: 'int' },
  build: { side: 'int', unit: 'str', line: { opt: 'int' } },
  cancelBuild: { side: 'int', line: 'int', index: 'int' },
  setRally: { side: 'int', line: 'int', x: 'int', y: 'int' },
  clearRally: { side: 'int', line: 'int' },
  support: { side: 'int', support: FIRE_SUPPORT_KINDS, x: 'int', y: 'int' },
  priorityCall: { side: 'int', x: 'int', y: 'int' }, // GH-298 (officers S6)
  construct: { ids: 'ids', structType: 'int', x: 'int', y: 'int', dir: { opt: 'int' }, len: { opt: 'int' } },
  cancelConstruct: { site: 'int' },
  raiseWorks: { side: 'int', works: 'str', x: 'int', y: 'int', ids: 'ids', dir: { opt: 'int' }, len: { opt: 'int' } },
  cancelWorks: { side: 'int', site: 'int' },
  setupReady: { side: 'int' },
  fortify: { side: 'int', kit: 'int', x: 'int', y: 'int' },
  unfortify: { side: 'int', x: 'int', y: 'int' },
};

/** The eight kinds the sim sets aside for the runtime (`RuntimeCommand`); a `Record` so it too is exhaustive both ways. */
const RUNTIME_KIND_SET: { readonly [K in RuntimeCommand['kind']]: true } = {
  build: true, support: true, cancelBuild: true, setRally: true, clearRally: true, raiseWorks: true, cancelWorks: true, priorityCall: true,
};
const isRuntimeKind = (kind: string): boolean => Object.hasOwn(RUNTIME_KIND_SET, kind);

const isI32 = (x: unknown): x is number => isInt(x) && x >= -0x80000000 && x <= 0x7fffffff;

function fieldOk(spec: FieldSpec, v: unknown, capacity: number): boolean {
  if (Array.isArray(spec)) return typeof v === 'string' && spec.includes(v);
  switch (spec) {
    case 'int':
      return isI32(v);
    case 'bool':
      return typeof v === 'boolean';
    case 'str':
      return typeof v === 'string' && v.length <= MAX_COMMAND_STRING;
    case 'ids':
      return Array.isArray(v) && v.length <= capacity && v.every((id) => isInt(id) && id >= 0 && id < capacity);
    case 'waypoints':
      return (
        Array.isArray(v) &&
        v.length <= MAX_PATROL_WAYPOINTS &&
        v.every((w) => Array.isArray(w) && w.length === 2 && isI32(w[0]) && isI32(w[1]))
      );
    default:
      return false;
  }
}

/**
 * Validates one queue and returns it as the sim would hold it: plain objects with their `undefined`
 * fields dropped (an absent optional field and an explicit `undefined` read the same in the sim, and
 * canonical JSON refuses the second). Returns a problem string instead of an array on the first fault.
 * `runtime` says which of the two queues it is: the runtime queue holds exactly the seven runtime kinds.
 */
function cleanQueue(value: unknown, runtime: boolean, capacity: number): { ok: Record<string, unknown>[] } | { problem: string } {
  if (!Array.isArray(value)) return { problem: 'not an array' };
  if (value.length > MAX_QUEUED_COMMANDS) return { problem: `${value.length} commands, the limit is ${MAX_QUEUED_COMMANDS}` };
  const out: Record<string, unknown>[] = [];
  for (const cmd of value as unknown[]) {
    if (!isPlain(cmd) || typeof cmd.kind !== 'string' || !Object.hasOwn(COMMAND_FIELDS, cmd.kind)) return { problem: 'bad entry' };
    const kind = cmd.kind;
    if (isRuntimeKind(kind) !== runtime) return { problem: `${kind} does not belong in this queue` };
    const fields: Record<string, Field> = COMMAND_FIELDS[kind as Command['kind']];
    const clean: Record<string, unknown> = { kind };
    for (const k of Object.keys(cmd)) {
      if (k === 'kind' || cmd[k] === undefined) continue;
      const field = Object.hasOwn(fields, k) ? fields[k] : undefined;
      if (field === undefined) return { problem: `${kind}: unknown field ${k}` };
      const spec: FieldSpec = typeof field === 'object' && !Array.isArray(field) && 'opt' in field ? field.opt : (field as FieldSpec);
      if (!fieldOk(spec, cmd[k], capacity)) return { problem: `${kind}: bad ${k}` };
      clean[k] = cmd[k];
    }
    for (const [k, field] of Object.entries(fields)) {
      const optional = typeof field === 'object' && !Array.isArray(field) && 'opt' in field;
      if (!optional && !Object.hasOwn(clean, k)) return { problem: `${kind}: missing ${k}` };
    }
    out.push(clean);
  }
  return { ok: out };
}

/** The encoder's view of a queue row: validated and cleaned, or a plain Error (this is the encoder's own contract). */
function queueForTail(name: 'commandQueue' | 'runtimeQueue', value: unknown, capacity: number): Record<string, unknown>[] {
  const r = cleanQueue(value, name === 'runtimeQueue', capacity);
  if ('problem' in r) throw new Error(`encodeSim: ${name}: ${r.problem}`);
  return r.ok;
}

function queueRestore(name: 'commandQueue' | 'runtimeQueue'): (value: unknown, c: AuxContext) => void {
  return (value, c) => {
    const r = cleanQueue(value, name === 'runtimeQueue', c.capacity);
    if ('problem' in r) throw new SnapshotRefused(`${name}: ${r.problem}`);
    // The sim itself replaces both arrays (applyCommands, takeRuntimeCommands), so nothing holds their identity.
    c.self[name] = r.ok;
  };
}

/**
 * One validator-and-writer per `aux` row. A row with no entry here refuses to
 * encode AND to decode, so a new aux row is a red test, not a silent gap.
 * Each takes the decoded JSON value, checks its shape and writes it onto the
 * target (the readonly containers in place, the others by assignment).
 */
const AUX_RESTORE: Record<string, (value: unknown, c: AuxContext) => void> = {
  patrolLegIds(value, c) {
    const t = c.self.patrolLegIds as number[];
    if (!Array.isArray(value) || value.length !== t.length || !value.every(isInt)) throw new SnapshotRefused('patrolLegIds: bad shape');
    for (let i = 0; i < t.length; i++) t[i] = value[i] as number;
  },
  pendingStrikes(value, c) {
    if (!Array.isArray(value)) throw new SnapshotRefused('pendingStrikes: not an array');
    for (const s of value) {
      const keys = isPlain(s) ? Object.keys(s).sort().join(',') : '';
      if (!isPlain(s) || keys !== STRIKE_KEYS || !Object.values(s).every(isInt)) {
        throw new SnapshotRefused('pendingStrikes: bad entry');
      }
    }
    c.self.pendingStrikes = value;
  },
  pendingEvents(value, c) {
    if (!Array.isArray(value)) throw new SnapshotRefused('pendingEvents: not an array');
    const kinds: readonly string[] = SIM_EVENT_KINDS;
    for (const e of value) {
      if (!isPlain(e) || typeof e.kind !== 'string' || !kinds.includes(e.kind) || !isInt(e.tick)) {
        throw new SnapshotRefused('pendingEvents: bad entry');
      }
    }
    c.self.pendingEvents = value;
  },
  commandQueue: queueRestore('commandQueue'),
  runtimeQueue: queueRestore('runtimeQueue'),
  stTiles(value, c) {
    if (!Array.isArray(value) || value.length > c.maxStructures) throw new SnapshotRefused('stTiles: bad shape');
    for (const tiles of value) {
      if (!Array.isArray(tiles) || !tiles.every((t) => isInt(t) && t >= 0 && t < c.cells)) throw new SnapshotRefused('stTiles: bad tile list');
    }
    const t = c.self.stTiles as number[][];
    t.length = 0;
    for (const tiles of value as number[][]) t.push([...tiles]);
  },
};

/** The tail key the flow-field pool's keys live under (not an `aux` row: the pool rows are `pool`). */
const POOL_TAIL_KEY = 'fieldPool';

/** The JSON shape of `FieldPoolKeys`; what the numbers MEAN is `Sim.restoreFieldPool`'s to check. */
function parseFieldPoolKeys(value: unknown): FieldPoolKeys {
  if (!isPlain(value) || Object.keys(value).sort().join(',') !== 'order,slots,watermark') throw new SnapshotRefused('fieldPool: bad shape');
  const { watermark, slots, order } = value;
  if (!isInt(watermark) || !Array.isArray(slots) || !Array.isArray(order)) throw new SnapshotRefused('fieldPool: bad shape');
  const outSlots: FieldPoolKeys['slots'] = [];
  for (const s of slots) {
    if (!isPlain(s) || Object.keys(s).sort().join(',') !== 'domain,goal,lastIssued' || !Object.values(s).every(isInt)) {
      throw new SnapshotRefused('fieldPool: bad slot');
    }
    outSlots.push({ goal: s.goal as number, domain: s.domain as number, lastIssued: s.lastIssued as number });
  }
  const outOrder: number[][] = [];
  for (const list of order) {
    if (!Array.isArray(list) || !list.every(isInt)) throw new SnapshotRefused('fieldPool: bad order list');
    outOrder.push(list as number[]);
  }
  return { watermark, slots: outSlots, order: outOrder };
}

function auxRows(): SnapshotRow[] {
  return rowsOf('state').filter((r) => r.kind.t === 'aux');
}

// ---- encode -----------------------------------------------------------------

function typedRows(rows: readonly SnapshotRow[]): (SnapshotRow & { kind: Extract<SnapshotKind, { t: 'typed' }> })[] {
  return rows.filter((r): r is SnapshotRow & { kind: Extract<SnapshotKind, { t: 'typed' }> } => r.kind.t === 'typed');
}

function typedOf(owner: Record<string, unknown>, row: { name: string; kind: { ctor: TypedCtor } }): { codec: Codec; array: Typed } {
  const codec = CODECS[row.kind.ctor];
  const a = owner[row.name];
  if (!codec.is(a)) throw new Error(`snapshot: ${row.name} is not a ${row.kind.ctor}`);
  return { codec, array: a };
}

/**
 * The tail's value for one `aux` row. The two queues are validated and cleaned (a command the
 * decoder would refuse is a plain Error here, not a snapshot that cannot be restored); every other
 * row is written as the sim holds it.
 */
function auxTailValue(self: Record<string, unknown>, name: string, capacity: number): unknown {
  if (name === 'commandQueue' || name === 'runtimeQueue') return queueForTail(name, self[name], capacity);
  return self[name];
}

/** The canonical JSON the encoder writes for one `aux` row of `sim` (the census reads this to say whether a row moved). */
export function auxJsonOf(sim: Sim, name: string): string {
  return canonicalJson(auxTailValue(internals(sim), name, sim.capacity));
}

/**
 * Encodes `sim` (cut between frames) to canonical bytes. The queued commands, if any, are carried.
 * With `runtime` (the `MissionRuntime` built over this very sim) the runtime section is appended and the
 * header says so; without one the bytes are the sim alone.
 *
 * It throws a PLAIN Error (not `SnapshotRefused`) on a contract fault of its own: a queue over
 * `MAX_QUEUED_COMMANDS` or holding a command the decoder would refuse, an `aux` row with no codec,
 * a scalar that is not an i32 or a boolean, a meta string over its limit or with an unpaired
 * surrogate, a meta number that is not a u32, a value canonical JSON refuses, a runtime that is not this
 * sim's or holds a value its table does not allow (the decoder would refuse the section). The S4 producer must
 * catch it and skip that cadence (log it, send nothing); it must never let it reach the tick loop.
 */
export function encodeSim(sim: Sim, meta: SnapshotMeta = {}, runtime?: MissionRuntime): Uint8Array {
  const self = internals(sim);
  const w = new Writer();
  for (const b of MAGIC) w.u8(b);
  w.u16(SNAPSHOT_FORMAT);
  w.u32(SCHEMA_DIGEST);
  // The fixed-width fields first (matchDigest at SNAPSHOT_MATCH_DIGEST_OFFSET), then the strings.
  w.u32(u32Meta(meta.matchDigest, 'matchDigest'));
  w.u32(u32Meta(meta.contentDigest, 'contentDigest'));
  w.u32(u32Meta(meta.frameTick, 'frameTick'));
  w.i32(sim.tickCount);
  w.u32(sim.capacity);
  w.u32(sim.width);
  w.u32(sim.height);
  w.u8(self.hasBoulders ? 1 : 0);
  w.u8(runtime === undefined ? 0 : 1);
  w.u32(runtime === undefined ? 0 : runtimeSchemaDigestOf(runtime));
  writeString(w, meta.build ?? '', 'meta.build');
  writeString(w, meta.matchId ?? '', 'meta.matchId');

  const state = rowsOf('state');
  for (const row of typedRows(state)) {
    const { codec, array } = typedOf(self, row);
    w.column(codec, array);
  }
  for (const row of state) {
    if (row.kind.t !== 'scalar') continue;
    const v = self[row.name];
    if (typeof v === 'boolean') w.u8(v ? 1 : 0);
    else if (isInt(v) && v >= -0x80000000 && v <= 0x7fffffff) w.i32(v);
    else throw new Error(`encodeSim: scalar ${row.name} is not an i32 or a boolean (${String(v)})`);
  }
  const rng = self.rng as Record<string, unknown>;
  for (const row of typedRows(RNG_SNAPSHOT_SCHEMA)) {
    const { codec, array } = typedOf(rng, row);
    w.column(codec, array);
  }

  // The `pool` rows (fieldByGoal, fieldGoalKey, fieldDomain, fieldLastIssued) are
  // the tail's `fieldPool` key; the `derived` `fields` row is never encoded.
  const tail: Record<string, unknown> = {};
  for (const row of auxRows()) {
    if (!Object.hasOwn(AUX_RESTORE, row.name)) throw new Error(`encodeSim: aux row ${row.name} has no codec`);
    tail[row.name] = auxTailValue(self, row.name, sim.capacity);
  }
  tail[POOL_TAIL_KEY] = sim.fieldPoolKeys();
  const tb = new TextEncoder().encode(canonicalJson(tail));
  w.u32(tb.length);
  w.bytes(tb);
  if (runtime !== undefined) {
    const rb = encodeRuntimeSection(runtime, sim);
    w.u32(rb.length);
    w.bytes(rb);
  }
  return w.done();
}

// ---- restore ----------------------------------------------------------------

/**
 * Writes the snapshot `bytes` onto `sim`, which must be a world freshly built
 * by the same setup (same map, same unit and structure types, same boulders)
 * and still at tick 0. Returns the caller's meta as written.
 *
 * With `runtime` (the `MissionRuntime` of the target world, built over `sim` and `start()`ed by the same
 * setup) the runtime section is restored too, after the sim. A snapshot with a runtime refuses a target
 * without one, and the other way round.
 *
 * It REFUSES rather than clamps: any problem throws `SnapshotRefused` (a
 * malformed input never throws anything else). The header is checked before
 * anything is written, but the columns are then written in place, so a refusal
 * after the header leaves `sim` (and `runtime`) HALF-WRITTEN: the caller must discard it and
 * build another (spec 5.5: restore onto a world built for the purpose). The runtime section
 * itself is decoded and validated in full before its first write.
 */
export function restoreSim(sim: Sim, bytes: Uint8Array, runtime?: MissionRuntime): Required<SnapshotMeta> {
  try {
    return restoreInner(sim, bytes, runtime);
  } catch (e) {
    if (e instanceof SnapshotRefused) throw e;
    throw new SnapshotRefused(`malformed: ${e instanceof Error ? e.message : 'unknown failure'}`);
  }
}

function restoreInner(sim: Sim, bytes: Uint8Array, runtime: MissionRuntime | undefined): Required<SnapshotMeta> {
  const self = internals(sim);
  const r = new Reader(bytes);

  // ---- header: every check here, before the first write.
  for (const b of MAGIC) if (r.u8() !== b) throw new SnapshotRefused('not a snapshot (bad magic)');
  const format = r.u16();
  if (format !== SNAPSHOT_FORMAT) throw new SnapshotRefused(`format ${format}, this build reads ${SNAPSHOT_FORMAT}`);
  const digest = r.u32();
  if (digest !== SCHEMA_DIGEST) throw new SnapshotRefused('schema digest differs: written by a build with another state table');
  const matchDigest = r.u32();
  const contentDigest = r.u32();
  const frameTick = r.u32();
  const simTick = r.i32();
  const capacity = r.u32();
  const width = r.u32();
  const height = r.u32();
  const hasBoulders = r.u8();
  const hasRuntime = r.u8();
  const runtimeDigest = r.u32();
  const build = readString(r, 'build');
  const matchId = readString(r, 'matchId');
  if (capacity !== sim.capacity) throw new SnapshotRefused(`capacity ${capacity}, this world has ${sim.capacity}`);
  if (width !== sim.width) throw new SnapshotRefused(`width ${width}, this world has ${sim.width}`);
  if (height !== sim.height) throw new SnapshotRefused(`height ${height}, this world has ${sim.height}`);
  // `blockedVehicleMask` is `blocked` itself on a map with no boulders: writing
  // one world's columns onto the other's aliasing would corrupt `blocked`.
  // GH-66 S1 gap 3 (GH-73 B1): a source split by a wheeled barrier staked mid-mission (`splitVehicleMask`) restores onto a
  // fresh target that is not split yet; the restore performs that split itself, just before the columns are written (below),
  // and only when the stream's `barrierLive` says a barrier was raised. A split target and an unsplit source, or a source
  // split by boulders the target was set up without, is a target not set up like the source: refused.
  if (hasBoulders > 1 || (hasBoulders === 0 && Boolean(self.hasBoulders))) {
    throw new SnapshotRefused('boulders differ: the target world was not set up like the source');
  }
  // The runtime: present in both or in neither, and written by a build with this runtime table.
  if (hasRuntime > 1) throw new SnapshotRefused(`hasRuntime ${hasRuntime} is not a flag`);
  if (hasRuntime === 1 && runtime === undefined) throw new SnapshotRefused('the snapshot carries a runtime, this world has none');
  if (hasRuntime === 0 && runtime !== undefined) throw new SnapshotRefused('the snapshot carries no runtime, this world has one');
  if (hasRuntime === 0 && runtimeDigest !== 0) throw new SnapshotRefused('runtime schema digest set on a snapshot with no runtime');
  if (hasRuntime === 1 && runtime !== undefined && runtimeDigest !== runtimeSchemaDigestOf(runtime)) {
    throw new SnapshotRefused('runtime schema digest differs: written by a build with another runtime table');
  }
  if (runtime !== undefined && (runtime as unknown as { sim: unknown }).sim !== sim) throw new SnapshotRefused('the runtime does not belong to this sim');

  // ---- columns, in place (.set-equivalent element writes keep every view aliased).
  const state = rowsOf('state');
  // The stream's own tickCount must agree with the header, and is checked HERE, before the first
  // write: every column's length is the target's (checked again as each is read), so the scalar's
  // offset is known, and a mismatch leaves the target untouched.
  const scalarAt = (name: string): number => {
    let at = r.pos;
    for (const row of typedRows(state)) at += 4 + typedOf(self, row).array.length * typedOf(self, row).codec.size;
    for (const row of state) {
      if (row.kind.t !== 'scalar') continue;
      if (row.name === name) return at;
      at += typeof self[row.name] === 'boolean' ? 1 : 4;
    }
    throw new Error(`no scalar row ${name}`);
  };
  if (simTick < 0 || r.i32At(scalarAt('tickCount')) !== simTick) throw new SnapshotRefused('tickCount disagrees with the header');
  // The split the header asked for (gap 3 above), checked against the stream's own `barrierLive` and made now that every
  // header check has passed. Not `splitVehicleMask`: that also moves living vehicles onto vehicle fields, and here the
  // fields come from the snapshot. The column write below fills the new array.
  const splitHere = hasBoulders === 1 && self.hasBoulders !== true;
  if (splitHere) {
    const at = scalarAt('barrierLive');
    if (at >= bytes.length || bytes[at] !== 1) throw new SnapshotRefused('boulders differ: the target world was not set up like the source');
    self.blockedVehicleMask = new Uint8Array(self.blocked as Uint8Array);
    self.hasBoulders = true;
  }
  // A column that IS another column's array in this world (`blockedVehicleMask` is `blocked` on a
  // map with no boulders) is checked against what the first one wrote, not written over it: two
  // different byte strings for one array would otherwise be accepted, the second silently winning.
  const written = new Map<Typed, string>();
  for (const row of typedRows(state)) {
    const { codec, array } = typedOf(self, row);
    r.column(codec, array, row.name, written.get(array));
    if (!written.has(array)) written.set(array, row.name);
  }
  // ---- scalars. The target's current value says boolean or integer.
  for (const row of state) {
    if (row.kind.t !== 'scalar') continue;
    if (typeof self[row.name] === 'boolean') {
      const b = r.u8();
      if (b > 1) throw new SnapshotRefused(`scalar ${row.name}: ${b} is not a boolean`);
      self[row.name] = b === 1;
    } else {
      self[row.name] = r.i32();
    }
  }
  const rng = self.rng as Record<string, unknown>;
  for (const row of typedRows(RNG_SNAPSHOT_SCHEMA)) {
    const { codec, array } = typedOf(rng, row);
    r.column(codec, array, `rng.${row.name}`);
  }

  // ---- the counts, against the capacities they index, and the type tables.
  const within = (name: string, cap: number): void => {
    const v = self[name] as number;
    if (v < 0 || v > cap) throw new SnapshotRefused(`${name} ${v} is outside 0..${cap}`);
  };
  within('count', sim.capacity);
  within('structureCount_', (self.stAlive as Uint8Array).length);
  within('tunnelCount_', (self.tnAlive as Uint8Array).length);
  within('evacCount', (self.evacX as Int32Array).length);
  const alive = self.alive as Uint8Array;
  const typeIdx = self.typeIdx as Uint16Array;
  const unitTypes = (self.unitTypes as unknown[]).length;
  for (let i = 0; i < alive.length; i++) {
    if (alive[i] !== 0 && typeIdx[i] >= unitTypes) throw new SnapshotRefused(`unit ${i}: type ${typeIdx[i]} is not registered`);
  }
  const stAlive = self.stAlive as Uint8Array;
  const stTypeIdx = self.stTypeIdx as Uint16Array;
  const structureTypes = (self.structureTypes as unknown[]).length;
  for (let s = 0; s < stAlive.length; s++) {
    if (stAlive[s] !== 0 && stTypeIdx[s] >= structureTypes) throw new SnapshotRefused(`structure ${s}: type ${stTypeIdx[s]} is not registered`);
  }
  // GH-1438 E1: a gate state outside the four the sim writes would be read as CLOSING by stepGates.
  const gateState = self.stGateState as Uint8Array;
  for (let s = 0; s < gateState.length; s++) {
    if (gateState[s] > 3) throw new SnapshotRefused(`structure ${s}: gate state ${gateState[s]} is not one of 0..3`);
  }
  // GH-1438 E6: the civilian-fire flag is 0 or 1, and a set flag needs the fold on (`setCivFire` writes both together):
  // a 1 with `civFireLive` false would fire on civilians while hash() ignored it, so two peers could part unseen.
  const civFire = self.civFire as Uint8Array;
  for (let i = 0; i < civFire.length; i++) {
    if (civFire[i] > 1) throw new SnapshotRefused(`entity ${i}: civilian-fire flag ${civFire[i]} is not 0 or 1`);
    if (civFire[i] === 1 && self.civFireLive !== true) throw new SnapshotRefused(`entity ${i}: civilian-fire flag set with civFireLive false`);
  }
  // GH-66 S1: the wheeled-barrier column is 0 or 1, and a set tile needs the fold on (`addStructure` writes both together): a 1 with
  // `barrierLive` false would stop vehicles while hash() ignored it, so two peers could part unseen.
  const barrierWheel = self.barrierWheel as Uint8Array;
  for (let t = 0; t < barrierWheel.length; t++) {
    if (barrierWheel[t] > 1) throw new SnapshotRefused(`tile ${t}: barrier column ${barrierWheel[t]} is not 0 or 1`);
    if (barrierWheel[t] === 1 && self.barrierLive !== true) throw new SnapshotRefused(`tile ${t}: barrier column set with barrierLive false`);
  }
  // GH-73 B5: the foot-cost column is inside the data's range, and a costed tile needs the fold on (`addStructure` writes both
  // together): a cost with `footCostLive` false would slow foot units while hash() and the fields ignored it.
  const footCost = self.footCost as Uint8Array;
  for (let t = 0; t < footCost.length; t++) {
    if (footCost[t] > MAX_BARRIER_FOOT_COST) throw new SnapshotRefused(`tile ${t}: foot cost ${footCost[t]} is outside 0..${MAX_BARRIER_FOOT_COST}`);
    if (footCost[t] !== 0 && self.footCostLive !== true) throw new SnapshotRefused(`tile ${t}: foot cost set with footCostLive false`);
    // Only a wheeled barrier carries a cost, and it writes its `barrierWheel` tile in the same op.
    if (footCost[t] !== 0 && barrierWheel[t] !== 1) throw new SnapshotRefused(`tile ${t}: foot cost set with no wheeled barrier on the tile`);
  }
  // A costed barrier is wheeled, so the vehicle mask split before the flag went on: a flag with the masks still one array would
  // hand vehicles the foot fields (`fieldFor` shares them while there are no boulders), costs and all.
  if (self.footCostLive === true && self.hasBoulders !== true) throw new SnapshotRefused('footCostLive set on a world whose vehicle mask never split');

  // GH-73 (B1): the run columns and the seal anchors. A live row's run is a legal shape whose cursor is inside it, a run
  // longer than one tile or any run at all needs the fold on (`applyConstruct` sets `runLive` with the first), and every
  // anchor is a tile or -1: anything else would read past a run or a map while hash() said nothing.
  const siteAlive = self.siteAlive as Uint8Array;
  const siteDir = self.siteDir as Int8Array;
  const siteLen = self.siteLen as Uint8Array;
  const siteCursor = self.siteCursor as Uint8Array;
  const siteType = self.siteType as Int16Array;
  const structTypes = self.structureTypes as { buildable: { run: boolean; fw: number; fh: number } | null }[];
  for (let k = 0; k < siteAlive.length; k++) {
    if (siteAlive[k] === 0) continue;
    const st = structTypes[siteType[k]];
    if (st === undefined || st.buildable === null) throw new SnapshotRefused(`site ${k}: type ${siteType[k]} is not buildable`);
    if (siteDir[k] < 0 || siteDir[k] > 3) throw new SnapshotRefused(`site ${k}: run direction ${siteDir[k]} is not 0..3`);
    if (siteLen[k] < 1 || siteLen[k] > MAX_RUN_TILES || siteCursor[k] >= siteLen[k]) {
      throw new SnapshotRefused(`site ${k}: run of ${siteLen[k]} at cursor ${siteCursor[k]} is not a legal run`);
    }
    if (!st.buildable.run && (siteLen[k] !== 1 || siteDir[k] !== 0 || siteCursor[k] !== 0)) throw new SnapshotRefused(`site ${k}: a footprint work with a run's shape`);
    if (st.buildable.run && self.runLive !== true) throw new SnapshotRefused(`site ${k}: a run with runLive false`);
    // Both ends of the run on the map: the seal bar and the stake index the far end directly (a run past the edge would wrap).
    const dx = siteDir[k] === 0 ? 1 : siteDir[k] === 2 ? -1 : 0;
    const dy = siteDir[k] === 1 ? 1 : siteDir[k] === 3 ? -1 : 0;
    const x0 = (self.siteX as Int32Array)[k];
    const y0 = (self.siteY as Int32Array)[k];
    // ...and a footprint work's far corner too (`markSealBar` and the stake write its whole footprint).
    const x1 = st.buildable.run ? x0 + dx * (siteLen[k] - 1) : x0 + st.buildable.fw - 1;
    const y1 = st.buildable.run ? y0 + dy * (siteLen[k] - 1) : y0 + st.buildable.fh - 1;
    if (x0 < 0 || y0 < 0 || x0 >= sim.width || y0 >= sim.height || x1 < 0 || y1 < 0 || x1 >= sim.width || y1 >= sim.height) {
      throw new SnapshotRefused(`site ${k}: run from (${x0},${y0}) to (${x1},${y1}) leaves the map`);
    }
  }
  // A free row holds no shape (`freeSite` zeroes it), and the run fold hashes whole columns.
  for (let k = 0; k < siteAlive.length; k++) {
    if (siteAlive[k] === 0 && (siteDir[k] !== 0 || siteLen[k] !== 0 || siteCursor[k] !== 0)) throw new SnapshotRefused(`site ${k}: a free row with a run's shape`);
  }
  // A vehicle mask this restore split (gap 3 above) is the target's own boulders plus the stream's blocked and barrier columns,
  // tile for tile: a source split by boulders the target was not set up with is refused here, not carried as a foreign mask.
  if (splitHere) {
    const veh = self.blockedVehicleMask as Uint8Array;
    const blk = self.blocked as Uint8Array;
    const bld = self.boulder as Uint8Array;
    for (let t = 0; t < veh.length; t++) {
      if (veh[t] !== (blk[t] | bld[t] | barrierWheel[t])) throw new SnapshotRefused(`boulders differ: tile ${t} of the vehicle mask is not the target's ground`);
    }
  }
  const anchorTiles = self.sealAnchorTile as Int32Array;
  within('sealAnchorCount', anchorTiles.length / 2);
  const cells = sim.width * sim.height;
  for (let k = 0; k < anchorTiles.length; k++) {
    if (anchorTiles[k] < -1 || anchorTiles[k] >= cells) throw new SnapshotRefused(`sealAnchorTile[${k}]: ${anchorTiles[k]} is not a tile or -1`);
  }

  // GH-1896: each side's aircraft-only clock is -1 or a tick the match has reached, and a set clock needs the rule on in the world it lands
  // in (the target's own `airOnlyGrace`, rebuilt by `buildMatchWorld`): a clock restored into a world with the rule off would run while hash()
  // ignored it, so two peers could part unseen (the same reason as the civilian-fire flag above).
  const airSince = self.airOnlySince as Int32Array;
  for (let side = 0; side < airSince.length; side++) {
    if (airSince[side] < -1) throw new SnapshotRefused(`side ${side}: aircraft-only clock ${airSince[side]} is below -1`);
    if (airSince[side] > (self.tickCount as number)) throw new SnapshotRefused(`side ${side}: aircraft-only clock ${airSince[side]} is after tick ${self.tickCount as number}`);
    if (airSince[side] >= 0 && (self.airOnlyGrace as number) === 0) throw new SnapshotRefused(`side ${side}: aircraft-only clock set with the rule off`);
  }

  // GH-7 S1: the device table. The count is within the table, every placed device names a type the world it lands in registered (the
  // target's own `deviceTypes`, rebuilt by its setup) and a side, an armed flag is 0 or 1 and only on a placed slot, and a placed device
  // needs the fold on (`addDevice` writes both together): a device stepped while hash() ignored it would let two peers part unseen.
  const dvCount = self.dvCount as number;
  const dvAlive = self.dvAlive as Uint8Array;
  const dvType = self.dvType as Int16Array;
  const dvOwner = self.dvOwner as Uint8Array;
  const deviceTypes = (self.deviceTypes as unknown[]).length;
  if (dvCount < 0 || dvCount > dvAlive.length) throw new SnapshotRefused(`device count ${dvCount} is outside 0..${dvAlive.length}`);
  if (dvCount > 0 && self.devLive !== true) throw new SnapshotRefused(`${dvCount} devices placed with devLive false`);
  for (let d = 0; d < dvAlive.length; d++) {
    if (dvAlive[d] > 1) throw new SnapshotRefused(`device ${d}: armed flag ${dvAlive[d]} is not 0 or 1`);
    if (d >= dvCount) {
      if (dvAlive[d] !== 0) throw new SnapshotRefused(`device ${d}: armed past the device count ${dvCount}`);
      continue;
    }
    if (dvType[d] < 0 || dvType[d] >= deviceTypes) throw new SnapshotRefused(`device ${d}: type ${dvType[d]} is not registered`);
    if (dvOwner[d] > 1) throw new SnapshotRefused(`device ${d}: owner ${dvOwner[d]} is not side 0 or 1`);
  }
  // GH-7 S2: the contact ladder. A state is 0, 1 or 2 and a confidence is inside [0, ONE], on every slot of both sides; a slot past
  // the device count is all zero; and the owner holds its own placed device identified at ONE (`addDevice` writes it, and nothing clears it).
  const dvContact = self.dvContact as Int32Array;
  const dvContactState = self.dvContactState as Uint8Array;
  for (let k = 0; k < dvContactState.length; k++) {
    if (dvContactState[k] > 2) throw new SnapshotRefused(`device contact ${k}: state ${dvContactState[k]} is not 0, 1 or 2`);
    if (dvContact[k] < 0 || dvContact[k] > ONE) throw new SnapshotRefused(`device contact ${k}: confidence ${dvContact[k]} is outside [0, ONE]`);
    const d = k % dvAlive.length;
    if (d >= dvCount && (dvContactState[k] !== 0 || dvContact[k] !== 0)) throw new SnapshotRefused(`device contact ${k}: set past the device count ${dvCount}`);
    if (d < dvCount && k === dvOwner[d] * dvAlive.length + d && (dvContactState[k] !== 2 || dvContact[k] !== ONE)) {
      throw new SnapshotRefused(`device contact ${k}: the owner does not hold its own device ${d} identified`);
    }
  }
  // GH-7 S3: a defuse order names a placed device or none, and its clock is never negative (stepDefuse ends an order whose
  // device is gone on the next tick, so a spent one is allowed here).
  const defuseOrder = self.defuseOrder as Int32Array;
  const defuseTicks = self.defuseTicks as Int32Array;
  for (let i = 0; i < defuseOrder.length; i++) {
    if (defuseOrder[i] < -1 || defuseOrder[i] >= dvCount) throw new SnapshotRefused(`unit ${i}: defuse order ${defuseOrder[i]} names no placed device`);
    if (defuseTicks[i] < 0) throw new SnapshotRefused(`unit ${i}: defuse clock ${defuseTicks[i]} is negative`);
    // A slot past the spawn count holds no unit, so it holds no order (a later spawn would inherit a working one).
    if (i >= (self.count as number) && (defuseOrder[i] !== -1 || defuseTicks[i] !== 0)) throw new SnapshotRefused(`unit ${i}: a defuse order past the unit count`);
  }
  // GH-298: the officer columns. A scrape's cap is a cover level (`dugCover` adds one level to a tile's own and indexes the cover tables,
  // which hold 0..3), a settle is never negative, and a fallen man's officer is a spawned unit or none. `officerLive` is latched by the
  // first officer's spawn and never cleared, so with it false no officer lives and every column is at rest: a set one would be read by
  // nothing hash() folds, and two peers could part unseen (the same reason as the civilian-fire flag above).
  const officerLive = self.officerLive === true;
  const dugIn = self.dugIn as Uint8Array;
  const digSettle = self.digSettle as Int16Array;
  const bornOfOfficer = self.bornOfOfficer as Int32Array;
  const types = self.unitTypes as { readonly isOfficer: boolean }[];
  for (let i = 0; i < alive.length; i++) {
    if (!officerLive && alive[i] !== 0 && types[typeIdx[i]].isOfficer) throw new SnapshotRefused(`unit ${i}: a living officer with officerLive false`);
    if (dugIn[i] > 3) throw new SnapshotRefused(`unit ${i}: dig-in cover cap ${dugIn[i]} is outside 0..3`);
    if (digSettle[i] < 0) throw new SnapshotRefused(`unit ${i}: dig-in settle ${digSettle[i]} is negative`);
    if (bornOfOfficer[i] < -1 || bornOfOfficer[i] >= (self.count as number)) throw new SnapshotRefused(`unit ${i}: fallen from officer ${bornOfOfficer[i]}, which is no unit`);
  }
  if (!officerLive) {
    for (const [name, rest] of OFFICER_COLUMNS_AT_REST) {
      const col = self[name] as ArrayLike<number>;
      for (let k = 0; k < col.length; k++) {
        if (col[k] !== rest) throw new SnapshotRefused(`${name}[${k}] is ${col[k]} with officerLive false`);
      }
    }
  }
  // GH-3016: weapon stores. The latch is a function of the registered types, which the target's own setup rebuilt, so it must agree with
  // them: a count that is read while hash() ignores it would let two peers part unseen. A slot with a magazine holds 0 to its full
  // load; every other slot (no magazine, no weapon, no unit) holds 0.
  const stores = self.storesLeft as Int32Array;
  const armed = self.unitTypes as { readonly weapons: readonly { readonly magazine: number }[] }[];
  const wantStores = armed.some((t) => t.weapons.some((w) => w.magazine >= 0));
  if ((self.storesLive === true) !== wantStores) throw new SnapshotRefused(`storesLive is ${String(self.storesLive)} and the registered types say ${wantStores}`);
  for (let k = 0; k < stores.length; k++) {
    const id = k >> 1;
    const rounds = id < (self.count as number) ? (armed[typeIdx[id]].weapons[k & 1]?.magazine ?? 0) : 0;
    const load = rounds > 0 ? rounds : 0;
    if (stores[k] < 0 || stores[k] > load) throw new SnapshotRefused(`unit ${id}: ${stores[k]} rounds left in slot ${k & 1}, outside 0..${load}`);
  }
  // GH-3282: restock. `restockLive` is a function of the registered types too (a unit or a structure type with a `restock_s`
  // effect), and hash() folds the two columns only while it AND `storesLive` are set, so with either off a value in them would
  // part two peers unseen: both columns are then all zero. With both on: a cover time is a load-time tick count, 0 for a slot
  // past the unit count and for a unit with no magazine (the aura pass writes only a `stocked` type), and a clock runs only
  // under a cover and never reaches it (`stepRestock` hands the round over and starts again).
  const supplyUnits = self.unitTypes as { readonly stocked: boolean; readonly aura: readonly { readonly restockTicks: number }[] | null }[];
  const supplyPosts = self.structureTypes as { readonly aura: { readonly supplies: boolean } | null }[];
  const wantRestock = supplyUnits.some((t) => t.aura !== null && t.aura.some((e) => e.restockTicks > 0)) || supplyPosts.some((t) => t.aura !== null && t.aura.supplies);
  if ((self.restockLive === true) !== wantRestock) throw new SnapshotRefused(`restockLive is ${String(self.restockLive)} and the registered types say ${wantRestock}`);
  const cover = self.auraRestock as Int32Array;
  const clock = self.restockClock as Int32Array;
  const restockOn = wantStores && wantRestock;
  for (let id = 0; id < cover.length; id++) {
    const may = restockOn && id < (self.count as number) && supplyUnits[typeIdx[id]].stocked;
    if (cover[id] < 0 || cover[id] > MAX_RESTOCK_S * TICKS_PER_SECOND || (!may && cover[id] !== 0)) {
      throw new SnapshotRefused(`unit ${id}: a restock time of ${cover[id]} ticks, ${may ? `outside 0..${MAX_RESTOCK_S * TICKS_PER_SECOND}` : 'where nothing restocks'}`);
    }
    if (clock[id] < 0 || (cover[id] === 0 ? clock[id] !== 0 : clock[id] >= cover[id])) {
      throw new SnapshotRefused(`unit ${id}: a restock clock of ${clock[id]} under a restock time of ${cover[id]}`);
    }
  }
  // GH-3261: sorties. The latch is a function of the registered types, as `storesLive` is, and a type with a `sortie` has the air block folded too.
  // A home is a raised structure or none, on the map, and only an aircraft that flies sorties has one or is on its way there; one that is coming
  // down has a tick left to do it in (`glideIn` divides by them).
  const sorties = self.unitTypes as { readonly sortie: object | null }[];
  const wantSorties = sorties.some((t) => t.sortie !== null);
  if ((self.sortieLive === true) !== wantSorties) throw new SnapshotRefused(`sortieLive is ${String(self.sortieLive)} and the registered types say ${wantSorties}`);
  if (wantSorties && self.airLive !== true) throw new SnapshotRefused('a type that flies sorties is registered with airLive false');
  const sortieHome = self.sortieHome as Int32Array;
  const homeX = self.sortieHomeX as Int32Array;
  const homeY = self.sortieHomeY as Int32Array;
  const airWant = self.airWant as Uint8Array;
  for (let i = 0; i < sortieHome.length; i++) {
    const flies = i < (self.count as number) && sorties[typeIdx[i]].sortie !== null;
    if (airWant[i] > AIR_WANT_REARM_ORDERED) throw new SnapshotRefused(`unit ${i}: air want ${airWant[i]} is not a want`);
    if (!flies) {
      if (sortieHome[i] !== -1 || homeX[i] !== 0 || homeY[i] !== 0) throw new SnapshotRefused(`unit ${i}: a home on a unit that flies no sorties`);
      if (airWant[i] >= AIR_WANT_EGRESS) throw new SnapshotRefused(`unit ${i}: going home (${airWant[i]}) and it flies no sorties`);
      continue;
    }
    if (sortieHome[i] < -1 || sortieHome[i] >= (self.structureCount_ as number)) throw new SnapshotRefused(`unit ${i}: home ${sortieHome[i]} is no structure`);
    if (homeX[i] < 0 || homeX[i] >= (self.width as number) * ONE || homeY[i] < 0 || homeY[i] >= (self.height as number) * ONE) throw new SnapshotRefused(`unit ${i}: a home off the map`);
    if ((self.airState as Uint8Array)[i] === AIR_LANDING && (self.airTimer as Uint16Array)[i] === 0) throw new SnapshotRefused(`unit ${i}: coming down with no time left`);
  }
  // GH-3031: the breach columns. A mode is 0, 1 or 2, and a slot past the unit count holds none. `breachLive` is latched by the
  // first accepted breach order and never cleared; with it false hash() does not fold `demoMode`, so a set byte would part two
  // peers unseen (the officer columns' reason), and a world built without the option (`breachOpen`) refuses every breach
  // order, so no unit of its can be ON a breach (mode 1). GH-3290: such a world can still have latched, and can hold mode 2:
  // a repair order holds a demolisher off the automatic demolition in the breach's own mode, in every world. So the refusal
  // is on the breach itself, not on the latch. A unit on a breach is alive or was (the order outlives nobody: stepDemolition
  // skips the dead), so no order check is made on the dead.
  const demoMode = self.demoMode as Uint8Array;
  const breachLive = self.breachLive === true;
  const breachOpen = self.breachOpen === true;
  for (let i = 0; i < demoMode.length; i++) {
    if (demoMode[i] > 2) throw new SnapshotRefused(`unit ${i}: demolition mode ${demoMode[i]} is not 0, 1 or 2`);
    if (demoMode[i] === 1 && !breachOpen) throw new SnapshotRefused('the snapshot holds a breach, this world does not take the order');
    if (demoMode[i] !== 0 && !breachLive) throw new SnapshotRefused(`unit ${i}: demolition mode ${demoMode[i]} with breachLive false`);
    if (demoMode[i] !== 0 && i >= (self.count as number)) throw new SnapshotRefused(`unit ${i}: a demolition mode past the unit count`);
  }

  // ---- the tail: bounded by a fixed cap and by what is left of the input.
  const tailLen = r.u32();
  if (tailLen > MAX_TAIL_BYTES) throw new SnapshotRefused(`tail ${tailLen} bytes, the limit is ${MAX_TAIL_BYTES}`);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(r.take(tailLen));
  // The runtime section's framing: a length word under a fixed cap, then exactly that many bytes.
  let runtimeBytes: Uint8Array | null = null;
  if (hasRuntime === 1) {
    const runtimeLen = r.u32();
    if (runtimeLen > MAX_RUNTIME_BYTES) throw new SnapshotRefused(`runtime ${runtimeLen} bytes, the limit is ${MAX_RUNTIME_BYTES}`);
    runtimeBytes = r.take(runtimeLen);
  }
  const tail: unknown = JSON.parse(text);
  if (!isPlain(tail)) throw new SnapshotRefused('tail is not an object');
  // Canonical or refused: one state, one byte string, so a re-encode is identical.
  if (canonicalJson(tail) !== text) throw new SnapshotRefused('tail is not canonical JSON');
  const names = auxRows().map((row) => row.name);
  if (Object.keys(tail).sort().join(',') !== [...names, POOL_TAIL_KEY].sort().join(',')) throw new SnapshotRefused('tail keys differ from the table');
  const ctx: AuxContext = { self, cells: sim.width * sim.height, maxStructures: stAlive.length, capacity: sim.capacity };
  for (const name of names) {
    if (!Object.hasOwn(AUX_RESTORE, name)) throw new SnapshotRefused(`aux row ${name} has no codec`);
    AUX_RESTORE[name](tail[name], ctx);
  }
  if (r.pos !== bytes.length) throw new SnapshotRefused('trailing bytes');

  // The flow-field pool, rebuilt from its keys against the masks and elevation written above.
  // `restoreFieldPool` validates before it writes and throws a plain Error, which `restoreSim` wraps.
  sim.restoreFieldPool(parseFieldPoolKeys(tail[POOL_TAIL_KEY]));
  // GH-2779: the deferred slot-field queue, after the pool its anchors index.
  const queueFault = sim.slotQueueFault();
  if (queueFault !== null) throw new SnapshotRefused(queueFault);

  // The runtime, last: it reads the restored sim (tunnel count, masks for its flow fields). The whole section
  // is decoded and validated before its first write.
  if (runtime !== undefined && runtimeBytes !== null) planRuntime(runtime, sim, parseRuntimeSection(runtimeBytes)).apply();
  return { build, contentDigest, matchId, frameTick, matchDigest };
}
