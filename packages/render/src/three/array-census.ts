// What a live object graph holds in typed-array memory, by owner (GH-1819, step 1).
//
// `pnpm perf:memory` reads the browser's ArrayBuffer total and `debugMemoryInventory()` names the geometry and texture
// part of it. Neither can say who owns the rest: the arrays a renderer or a sim keeps in plain fields (masks, fog
// grids, the flow-field pool, the whole-map terrain build kept for splices). This walks an object graph and sums
// every ArrayBuffer once, under the first path that reaches it, so the owners sum to a total with no double count.
//
// A group is the first `depth` path segments (`depth` 1: the field; 2: `field.member`). The walk follows own
// enumerable properties, Map and Set values and array elements; it never follows a function, a DOM node, a
// WeakMap or `skip`ped objects. A typed array is counted by its whole ArrayBuffer, so two views over one buffer
// count once.
//
// Debug only: it allocates its answer, and nothing in a frame calls it.

export interface ArrayOwner {
  /** The group's path, e.g. `terrainState.ground`. */
  path: string;
  /** Bytes of ArrayBuffer first reached under this path. */
  bytes: number;
  /** Arrays (buffers) counted here. */
  arrays: number;
  /** The largest single buffer under the path: its member path and bytes. */
  top: [string, number];
}

export interface ArrayCensus {
  owners: ArrayOwner[];
  total: number;
  /** Objects visited (a guard against a walk that ran away). */
  visited: number;
}

export interface CensusOptions {
  /** Path segments that make a group (default 1). */
  depth?: number;
  /** Objects never entered (the sim, when the walk is of the renderer alone). */
  skip?: readonly object[];
  /** A cap on objects visited; the walk stops and says so by `visited` reaching it. */
  maxObjects?: number;
  /** Property names never followed (default `parent`, which would let a child claim its whole scene). */
  skipKeys?: readonly string[];
}

const isBuffer = (v: unknown): v is ArrayBuffer | SharedArrayBuffer => v instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && v instanceof SharedArrayBuffer);

/** Sums every ArrayBuffer reachable from `roots` (named), grouped by the first `depth` segments of the path. */
export function arrayCensus(roots: Readonly<Record<string, unknown>>, o: CensusOptions = {}): ArrayCensus {
  const depth = o.depth ?? 1;
  const maxObjects = o.maxObjects ?? 5_000_000;
  const skip = new Set<object>(o.skip ?? []);
  const seenObj = new WeakSet<object>();
  const seenBuf = new Set<ArrayBuffer | SharedArrayBuffer>();
  const groups = new Map<string, ArrayOwner>();
  let visited = 0;
  const groupOf = (segments: string[]): string => segments.slice(0, depth).join('.');
  const count = (buf: ArrayBuffer | SharedArrayBuffer, segments: string[]): void => {
    if (seenBuf.has(buf)) return;
    seenBuf.add(buf);
    const key = groupOf(segments);
    let g = groups.get(key);
    if (g === undefined) {
      g = { path: key, bytes: 0, arrays: 0, top: ['', 0] };
      groups.set(key, g);
    }
    g.bytes += buf.byteLength;
    g.arrays++;
    if (buf.byteLength > g.top[1]) g.top = [segments.join('.'), buf.byteLength];
  };
  const skipKeys = new Set(o.skipKeys ?? ['parent']);
  // Breadth first, so a buffer is owned by the SHORTEST path that reaches it (a field of the renderer, not a far
  // back-reference), and an explicit queue: a scene graph is deep, and a recursive walk would overflow on a long chain.
  const stack: { v: unknown; segs: string[] }[] = Object.entries(roots).map(([k, v]) => ({ v, segs: [k] }));
  let head = 0;
  while (head < stack.length) {
    const { v, segs } = stack[head++];
    if (v === null || typeof v !== 'object') continue;
    if (isBuffer(v)) { count(v, segs); continue; }
    if (ArrayBuffer.isView(v)) { count(v.buffer, segs); continue; }
    if (skip.has(v) || seenObj.has(v)) continue;
    seenObj.add(v);
    if (++visited > maxObjects) break;
    if (typeof Node !== 'undefined' && v instanceof Node) continue;
    if (v instanceof WeakMap || v instanceof WeakSet) continue;
    if (v instanceof Map) { for (const [k, x] of v) stack.push({ v: x, segs: [...segs, `[${String(k)}]`] }); continue; }
    if (v instanceof Set) { let i = 0; for (const x of v) stack.push({ v: x, segs: [...segs, `[${i++}]`] }); continue; }
    if (Array.isArray(v)) {
      // A long array of numbers is not a buffer holder: look only at object elements.
      for (let i = 0; i < v.length; i++) {
        const x: unknown = v[i];
        if (x !== null && typeof x === 'object') stack.push({ v: x, segs: [...segs, '[]'] });
      }
      continue;
    }
    for (const k of Object.keys(v)) {
      if (skipKeys.has(k)) continue;
      let x: unknown;
      try { x = (v as Record<string, unknown>)[k]; } catch { continue; }
      if (x !== null && typeof x === 'object') stack.push({ v: x, segs: [...segs, k] });
    }
  }
  const owners = [...groups.values()].sort((a, b) => b.bytes - a.bytes);
  return { owners, total: owners.reduce((n, g) => n + g.bytes, 0), visited };
}
