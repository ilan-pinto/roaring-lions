import { describe, it, expect, afterEach } from 'vitest';
import { constants, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';
import { Sim, encodeSim } from '@lions/sim';
import {
  SNAPSHOT_FRAME_TICK_OFFSET, SNAPSHOT_MAX_COMPRESSED_BYTES, SNAPSHOT_MAX_RAW_BYTES, SNAPSHOT_META_OFFSET,
  gunzipCapped, gzipBytes, readSnapshotHeader, readSnapshotMeta, sha256Hex,
} from './snapshot-wire';

describe('snapshot wire constants', () => {
  it('pin the caps and the frameTick offset to literals', () => {
    expect(SNAPSHOT_MAX_COMPRESSED_BYTES).toBe(65_536);
    expect(SNAPSHOT_MAX_RAW_BYTES).toBe(1_048_576);
    expect(SNAPSHOT_FRAME_TICK_OFFSET).toBe(18);
    expect(SNAPSHOT_META_OFFSET).toBe(44);
  });
});

describe('SNAPSHOT_FORMAT re-export', () => {
  it('the package index names the format, pinned to the literal 1 (the worker reads it from here)', async () => {
    const net = await import('./index');
    expect(net.SNAPSHOT_FORMAT).toBe(1);
  });
});

describe('readSnapshotHeader', () => {
  const snap = () => encodeSim(new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }),
    { matchDigest: 0xdeadbeef, frameTick: 1199, build: 'b', matchId: 'ABCDEF' });

  it('reads the real encoder\'s format, matchDigest and frameTick (not contentDigest)', () => {
    expect(readSnapshotHeader(snap())).toEqual({ format: 1, matchDigest: 3735928559, frameTick: 1199 });
  });
  it('refuses a wrong magic and a truncated header', () => {
    const bad = snap().slice();
    bad[0] = 0x58;
    expect(readSnapshotHeader(bad)).toBeNull();
    expect(readSnapshotHeader(snap().slice(0, 10))).toBeNull();
    expect(readSnapshotHeader(new Uint8Array(0))).toBeNull();
  });
  it('needs room for the whole frameTick word: 21 bytes is null, 22 reads', () => {
    expect(readSnapshotHeader(snap().slice(0, 21))).toBeNull();
    expect(readSnapshotHeader(snap().slice(0, 22))).toEqual({ format: 1, matchDigest: 3735928559, frameTick: 1199 });
  });
  it('reads a view onto a larger buffer by its own offset', () => {
    const s = snap();
    const wide = new Uint8Array(s.byteLength + 7);
    wide.set(s, 7);
    expect(readSnapshotHeader(wide.subarray(7))?.frameTick).toBe(1199);
  });
});

describe('gunzipCapped', () => {
  const MAX = 1_048_576;
  const real = globalThis.DecompressionStream;
  afterEach(() => { globalThis.DecompressionStream = real; });

  it('admits exactly the ceiling and refuses one byte more', async () => {
    const exact = await gunzipCapped(gzipSync(new Uint8Array(MAX)), MAX);
    expect(exact.ok).toBe(true);
    if (exact.ok) expect(exact.bytes.byteLength).toBe(1_048_576);
    expect(await gunzipCapped(gzipSync(new Uint8Array(MAX + 1)), MAX)).toEqual({ ok: false, reason: 'too_large' });
  });
  it('round-trips ordinary bytes unchanged', async () => {
    const src = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 0xff);
    const r = await gunzipCapped(gzipSync(src), MAX);
    expect(r.ok && Buffer.compare(Buffer.from(r.bytes), Buffer.from(src))).toBe(0);
  });
  it('a 4 MiB all-zero bomb is too_large, the reader is cancelled, and no more than max + one chunk was pulled', async () => {
    const bomb = gzipSync(new Uint8Array(4 * 1024 * 1024));
    expect(bomb.byteLength).toBeLessThan(8 * 1024);
    let pulled = 0, biggest = 0, cancelled = false;
    globalThis.DecompressionStream = class Spy {
      readonly writable: WritableStream<BufferSource>;
      readonly readable: ReadableStream<Uint8Array>;
      constructor(fmt: CompressionFormat) {
        const ds = new real(fmt);
        this.writable = ds.writable;
        const rd = ds.readable;
        this.readable = new Proxy(rd, {
          get(t, k) {
            if (k === 'getReader') {
              return () => {
                const r = t.getReader();
                return {
                  read: async () => {
                    const x = await r.read();
                    if (x.value) { pulled += x.value.byteLength; biggest = Math.max(biggest, x.value.byteLength); }
                    return x;
                  },
                  cancel: (why?: unknown) => { cancelled = true; return r.cancel(why); },
                };
              };
            }
            const v: unknown = Reflect.get(t, k, t);
            return typeof v === 'function' ? v.bind(t) : v;
          },
        });
      }
    } as unknown as typeof DecompressionStream;
    expect(await gunzipCapped(bomb, MAX)).toEqual({ ok: false, reason: 'too_large' });
    expect(cancelled).toBe(true);
    expect(pulled).toBeGreaterThan(MAX);
    expect(pulled).toBeLessThanOrEqual(MAX + biggest);
  });
  /** A DecompressionStream that behaves as the Worker runtime's does: each write is inflated at once and its output queued,
   *  whatever the reader has asked for. It records the compressed bytes it accepted. */
  function installEagerInflater(lagTurns = 0, lagTimer = false): { accepted: () => number } {
    let accepted = 0;
    globalThis.DecompressionStream = class Eager {
      readonly writable: WritableStream<BufferSource>;
      readonly readable: ReadableStream<Uint8Array>;
      constructor() {
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        this.readable = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } }, { highWaterMark: Infinity });
        const input: Buffer[] = [];
        let out = 0;
        let queued: Promise<void> = Promise.resolve();
        this.writable = new WritableStream<BufferSource>({
          write(chunk) {
            const b = Buffer.from(chunk as Uint8Array);
            accepted += b.byteLength;
            input.push(b);
            let whole: Buffer;
            try { whole = gunzipSync(Buffer.concat(input), { finishFlush: constants.Z_SYNC_FLUSH }); } catch (e) { ctl.error(e); throw e; }
            const from = out;
            out = whole.byteLength;
            // The write is taken at once; with a lag the output shows a few promise turns later.
            queued = queued.then(async () => {
              for (let i = 0; i < lagTurns; i++) await undefined;
              // A runtime that shows inflate output on a later event-loop turn, not a later promise turn.
              if (lagTimer) await new Promise<void>((r) => setTimeout(r, 0));
              for (let at = from; at < whole.byteLength; at += 65536) ctl.enqueue(whole.subarray(at, Math.min(at + 65536, whole.byteLength)));
            });
          },
          async close() {
            await queued;
            try { gunzipSync(Buffer.concat(input)); } catch (e) { ctl.error(e); return; }
            ctl.close();
          },
        });
      }
    } as unknown as typeof DecompressionStream;
    return { accepted: () => accepted };
  }
  it('security review: the largest admissible bomb (64 KiB of gzip, about 64 MiB inflated) is refused after at most two 4 KiB slices were accepted, with no unhandled rejection', async () => {
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024), { level: 9 });
    expect(bomb.byteLength).toBeGreaterThan(60_000);
    expect(bomb.byteLength).toBeLessThanOrEqual(65_536);
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => { unhandled.push(e); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const spy = installEagerInflater();
      expect(await gunzipCapped(bomb, MAX)).toEqual({ ok: false, reason: 'too_large' });
      expect(spy.accepted()).toBeLessThanOrEqual(8 * 1024);
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }, 20_000);
  it('security review: the same bomb when each slice\'s output shows a few promise turns after its write is taken: still at most two slices', async () => {
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024), { level: 9 });
    const spy = installEagerInflater(10);
    expect(await gunzipCapped(bomb, MAX)).toEqual({ ok: false, reason: 'too_large' });
    expect(spy.accepted()).toBeLessThanOrEqual(8 * 1024);
  }, 20_000);
  it('security review: the same bomb when each slice\'s output shows only on a later event-loop turn (a timer): still at most two slices accepted', async () => {
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024), { level: 9 });
    const spy = installEagerInflater(0, true);
    expect(await gunzipCapped(bomb, MAX)).toEqual({ ok: false, reason: 'too_large' });
    expect(spy.accepted()).toBeLessThanOrEqual(8 * 1024);
  }, 20_000);
  it('slicing changes nothing for honest input: the same bytes come back from the eager inflater, and the whole body is accepted', async () => {
    const src = new Uint8Array(60_000);
    let x = 0x9e3779b9;
    for (let i = 0; i < src.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; src[i] = x & 255; }
    const gz = gzipSync(src);
    expect(gz.byteLength).toBeGreaterThan(4096 * 3);
    const spy = installEagerInflater();
    let turns = 0;
    const r = await gunzipCapped(gz, MAX, async () => { turns++; });
    expect(r.ok && Buffer.compare(Buffer.from(r.bytes), Buffer.from(src))).toBe(0);
    expect(spy.accepted()).toBe(gz.byteLength);
    // One yielded turn per 4 KiB slice.
    expect(turns).toBe(Math.ceil(gz.byteLength / 4096));
  }, 20_000);
  it('an aborted signal stops the inflate: no slice is written after it (S4 security review I4)', async () => {
    const src = new Uint8Array(60_000);
    let x = 0x9e3779b9;
    for (let i = 0; i < src.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; src[i] = x & 255; }
    const gz = gzipSync(src);
    const slices = Math.ceil(gz.byteLength / 4096);
    expect(slices).toBeGreaterThan(8);
    const spy = installEagerInflater();
    const ctl = new AbortController();
    let turns = 0;
    // The caller times out while the second slice is being awaited.
    const r = await gunzipCapped(gz, MAX, async () => { if (++turns === 2) ctl.abort(); }, ctl.signal);
    expect(r).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(turns).toBe(2);
    expect(spy.accepted()).toBe(2 * 4096);
    // The same call with the signal unused still inflates the lot (the premise of the count above).
    const whole = await gunzipCapped(gz, MAX, async () => {}, new AbortController().signal);
    expect(whole.ok).toBe(true);
  }, 20_000);
  it('a second gzip member, or bytes after the member, are bad_gzip however the runtime treats them (security review)', async () => {
    const a = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) & 0xff);
    const b = Uint8Array.from({ length: 2000 }, (_, i) => (i * 11 + 3) & 0xff);
    expect((await gunzipCapped(gzipSync(a), MAX)).ok).toBe(true);
    const two = new Uint8Array(Buffer.concat([gzipSync(a), gzipSync(b)]));
    expect(await gunzipCapped(two, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    const tail = new Uint8Array(Buffer.concat([gzipSync(a), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])]));
    expect(await gunzipCapped(tail, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    // An empty second member adds no output and is refused all the same.
    const empty = new Uint8Array(Buffer.concat([gzipSync(a), gzipSync(new Uint8Array(0))]));
    expect(await gunzipCapped(empty, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
  });
  /** A DecompressionStream that takes every write and inflates the whole body on close, with one of two rules for what
   *  follows the first gzip member (GH-2976). `reads-every-member` is Node 22's (CI's runtime): zlib inflates each member
   *  in turn and joins their output. `first-member-only` is workerd's, the runtime that serves the Worker: any byte after
   *  the first member is an error ("Trailing bytes after end of compressed data", workerd 1.20261216.1 at the Worker's
   *  compatibility date 2026-09-01, measured through miniflare); Node 26 behaves the same. */
  function installRuntime(rule: 'reads-every-member' | 'first-member-only'): { unmodelled: () => number } {
    // An input the stand-in cannot measure is counted, so it can never pass as a runtime's refusal.
    let unmodelled = 0;
    globalThis.DecompressionStream = class Runtime {
      readonly writable: WritableStream<BufferSource>;
      readonly readable: ReadableStream<Uint8Array>;
      constructor() {
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        this.readable = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } }, { highWaterMark: Infinity });
        const input: Buffer[] = [];
        this.writable = new WritableStream<BufferSource>({
          write(chunk) { input.push(Buffer.from(chunk as Uint8Array)); },
          close() {
            const body = Buffer.concat(input);
            try {
              if (rule === 'first-member-only') {
                // gzipSync writes a bare 10-byte header (no FEXTRA/FNAME), so the member is header + deflate + 8-byte trailer.
                if (body[3] !== 0) { unmodelled++; throw new Error('the stand-in reads bare headers only'); }
                // `{ info: true }` returns the zlib engine beside the output; @types/node types the call as a Buffer.
                const inflated = inflateRawSync(body.subarray(10), { info: true }) as unknown as { engine: { bytesWritten: number } };
                const end = 10 + inflated.engine.bytesWritten + 8;
                if (end !== body.byteLength) throw new Error('Trailing bytes after end of compressed data');
              }
              const out = gunzipSync(body);
              if (out.byteLength > 0) ctl.enqueue(new Uint8Array(out));
              ctl.close();
            } catch (e) { ctl.error(e); throw e; }
          },
        });
      }
    } as unknown as typeof DecompressionStream;
    return { unmodelled: () => unmodelled };
  }
  const memberCases = () => {
    const a = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) & 0xff);
    const b = Uint8Array.from({ length: 2000 }, (_, i) => (i * 11 + 3) & 0xff);
    const gz = (x: Uint8Array) => gzipSync(x);
    const join = (...xs: Uint8Array[]) => new Uint8Array(Buffer.concat(xs));
    return {
      a,
      single: join(gz(a)),
      two: join(gz(a), gz(b)),
      emptyTrailing: join(gz(a), gz(new Uint8Array(0))),
      emptyLeading: join(gz(new Uint8Array(0)), gz(a)),
    };
  };
  it('where the runtime reads every member (Node 22), the length check refuses a later member, and an empty LEADING member is the known pass', async () => {
    installRuntime('reads-every-member');
    const c = memberCases();
    const single = await gunzipCapped(c.single, MAX);
    expect(single.ok && Buffer.compare(Buffer.from(single.bytes), Buffer.from(c.a))).toBe(0);
    // Here the runtime hands back both members' output, so only the length check stands between them and `ok`.
    expect(await gunzipCapped(c.two, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(await gunzipCapped(c.emptyTrailing, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    // Not caught: the heuristic (see gunzipCapped) cannot see an empty member in front. Harmless, since the inflated bytes,
    // and so their SHA, equal the single-member upload's. Pinned so that a change to it is a decision.
    const lead = await gunzipCapped(c.emptyLeading, MAX);
    expect(lead.ok && Buffer.compare(Buffer.from(lead.bytes), Buffer.from(c.a))).toBe(0);
  });
  it('workerd, which serves the Worker, refuses every byte after the first member, the empty leading member included', async () => {
    const rt = installRuntime('first-member-only');
    const c = memberCases();
    const single = await gunzipCapped(c.single, MAX);
    expect(single.ok && Buffer.compare(Buffer.from(single.bytes), Buffer.from(c.a))).toBe(0);
    // The length check would refuse these two as well; the empty leading member is the one only the runtime refuses.
    expect(await gunzipCapped(c.two, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(await gunzipCapped(c.emptyTrailing, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(await gunzipCapped(c.emptyLeading, MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(rt.unmodelled()).toBe(0);
  });
  it('on the runtime running this test, an empty leading member is one of those two answers and nothing else', async () => {
    // Node 22 inflates it (the known pass), Node 26 refuses it as workerd does: both are harmless; anything else is a fault.
    const c = memberCases();
    const r = await gunzipCapped(c.emptyLeading, MAX);
    if (r.ok) expect(Buffer.compare(Buffer.from(r.bytes), Buffer.from(c.a))).toBe(0);
    else expect(r).toEqual({ ok: false, reason: 'bad_gzip' });
  });
  it('truncated gzip, garbage and an empty body are bad_gzip', async () => {
    const whole = gzipSync(Uint8Array.from({ length: 4000 }, (_, i) => (i * 7) & 0xff));
    expect(await gunzipCapped(whole.subarray(0, whole.byteLength - 12), MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(await gunzipCapped(Uint8Array.from({ length: 64 }, (_, i) => (i * 13 + 5) & 0xff), MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
    expect(await gunzipCapped(new Uint8Array(0), MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
  });
  it('a valid gzip of nothing is bad_gzip', async () => {
    expect(await gunzipCapped(gzipSync(new Uint8Array(0)), MAX)).toEqual({ ok: false, reason: 'bad_gzip' });
  });
});

describe('sha256Hex', () => {
  it('matches the FIPS 180-2 vector for "abc"', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('hashes empty input to the known SHA-256 of nothing', async () => {
    expect(await sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('readSnapshotMeta (snapshot S4)', () => {
  const snap = () => encodeSim(new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }),
    { build: 'b-1', matchId: 'ABCDEF', contentDigest: 0xcafebabe, frameTick: 1199, matchDigest: 0xdeadbeef }).slice();

  it('reads the real encoder\'s build, matchId and contentDigest', () => {
    expect(readSnapshotMeta(snap())).toEqual({ build: 'b-1', matchId: 'ABCDEF', contentDigest: 3405691582 });
  });
  it('reads multi-byte UTF-8 and empty strings', () => {
    const e = encodeSim(new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }), { build: '', matchId: 'é', contentDigest: 7 });
    expect(readSnapshotMeta(e)).toEqual({ build: '', matchId: 'é', contentDigest: 7 });
  });
  it('a length past the end of the buffer is null', () => {
    const s = snap();
    expect(readSnapshotMeta(s.slice(0, SNAPSHOT_META_OFFSET + 2 + 3 + 2 + 5))).toBeNull();   // matchId cut one byte short
    expect(readSnapshotMeta(s.slice(0, SNAPSHOT_META_OFFSET + 1))).toBeNull();                // not even a length word
    expect(readSnapshotMeta(s.slice(0, SNAPSHOT_META_OFFSET + 2 + 3 + 2 + 6))).toEqual({ build: 'b-1', matchId: 'ABCDEF', contentDigest: 3405691582 });
  });
  it('a length of 257 is null, and 256 is read', () => {
    const big = encodeSim(new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }), { build: 'x'.repeat(256), matchId: 'ABCDEF' });
    expect(readSnapshotMeta(big)?.build.length).toBe(256);
    const bad = big.slice();
    new DataView(bad.buffer).setUint16(SNAPSHOT_META_OFFSET, 257, true);
    expect(readSnapshotMeta(bad)).toBeNull();
  });
  it('keeps a leading U+FEFF in a string, as the sim\'s own reader does (the bytes round-trip)', () => {
    const bom = '\uFEFF';
    const m = readSnapshotMeta(encodeSim(new Sim({ seed: 1, width: 8, height: 8, capacity: 4 }), { build: `${bom}b-1`, matchId: `${bom}ABCDEF` }));
    expect(m?.matchId).toBe('\uFEFFABCDEF');
    expect(m?.matchId.length).toBe(7);
    expect(m?.build).toBe('\uFEFFb-1');
  });
  it('invalid UTF-8 is null', () => {
    const bad = snap();
    bad[SNAPSHOT_META_OFFSET + 2] = 0xff;
    expect(readSnapshotMeta(bad)).toBeNull();
  });
  it('a wrong magic and a short header are null', () => {
    const bad = snap();
    bad[0] = 0x58;
    expect(readSnapshotMeta(bad)).toBeNull();
    expect(readSnapshotMeta(new Uint8Array(0))).toBeNull();
  });
  it('reads a view onto a larger buffer by its own offset', () => {
    const s = snap();
    const wide = new Uint8Array(s.byteLength + 5);
    wide.set(s, 5);
    expect(readSnapshotMeta(wide.subarray(5))).toEqual({ build: 'b-1', matchId: 'ABCDEF', contentDigest: 3405691582 });
  });
});

describe('gzipBytes (snapshot S4)', () => {
  it('round-trips through gunzipCapped and through node:zlib', async () => {
    const src = Uint8Array.from({ length: 20_000 }, (_, i) => (i * 31) & 0xff);
    const gz = await gzipBytes(src);
    expect(gz.byteLength).toBeLessThan(src.byteLength);
    const r = await gunzipCapped(gz, SNAPSHOT_MAX_RAW_BYTES);
    expect(r.ok && Buffer.compare(Buffer.from(r.bytes), Buffer.from(src))).toBe(0);
    expect(Buffer.compare(gunzipSync(gz), Buffer.from(src))).toBe(0);
  });
  it('compresses an all-zero buffer far below its size', async () => {
    expect((await gzipBytes(new Uint8Array(100_000))).byteLength).toBeLessThan(1000);
  });
});
