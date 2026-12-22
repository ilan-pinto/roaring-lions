/**
 * The service worker's routing policy, driven THROUGH THE FILE THAT SHIPS.
 *
 * `assets/sw.js` is a classic worker script, not a module, so there is
 * nothing to import. Rather than restate its rules in a testable copy -- the
 * shape that lets a gate go green while the artifact is wrong -- this
 * evaluates the real file in a `node:vm` context with a stubbed worker
 * global, then calls `strategyFor` out of that context. A top-level
 * `function` declaration in a script becomes a property of its context's
 * global, which is what makes that reachable.
 *
 * What is worth pinning here is every rule whose violation is silent and
 * expensive:
 *
 *  - a NAVIGATION that went cache-first would pin every returning player to
 *    the build they first saw, and no deploy would ever reach them;
 *  - a RANGE request stored as a 200 is a corrupt media file;
 *  - `/video/` cached at all is 6.1 MiB of once-watched briefing;
 *  - a cross-origin or non-GET request touched at all is a class of bug this
 *    worker has no business being able to have.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, it, expect } from 'vitest';

const SW_PATH = fileURLToPath(new URL('../../../assets/sw.js', import.meta.url));

/** Evaluates the shipped worker with `self.location` set to `href`, and
 *  hands back its `strategyFor`. */
function loadWorker(href: string): (url: URL, request: RequestLike) => string {
  const listeners: Record<string, unknown> = {};
  const context = vm.createContext({
    URL,
    URLSearchParams,
    self: {
      location: { href, origin: new URL(href).origin },
      addEventListener: (type: string, fn: unknown) => {
        listeners[type] = fn;
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      registration: {},
    },
    caches: { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true), open: () => Promise.resolve({}) },
    fetch: () => Promise.reject(new Error('no network in this test')),
    console,
  });
  vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
  const fn = (context as { strategyFor?: unknown }).strategyFor;
  expect(typeof fn, 'assets/sw.js should declare a top-level `strategyFor`').toBe('function');
  return fn as (url: URL, request: RequestLike) => string;
}

interface RequestLike {
  method: string;
  mode?: string;
  headers?: { get(name: string): string | null };
}

const GET: RequestLike = { method: 'GET', mode: 'no-cors', headers: { get: () => null } };
const NAVIGATE: RequestLike = { method: 'GET', mode: 'navigate', headers: { get: () => null } };
const RANGED: RequestLike = { method: 'GET', mode: 'no-cors', headers: { get: (n) => (n === 'range' ? 'bytes=0-' : null) } };

/** Both the deployments this worker has to be correct on: local/preview at
 *  the origin root, and GitHub Pages under a repository sub-path. Every case
 *  below runs against both, because `BASE` is derived from the worker's own
 *  URL and a rule that only holds at `/` would be a Pages-only bug. */
const DEPLOYMENTS = [
  { name: 'root', sw: 'http://localhost:4173/sw.js?v=0.56.0', base: 'http://localhost:4173/' },
  { name: 'pages sub-path', sw: 'https://x.github.io/roaring-lions/sw.js?v=0.56.0', base: 'https://x.github.io/roaring-lions/' },
];

describe.each(DEPLOYMENTS)('the service worker policy ($name)', ({ sw, base }) => {
  const strategyFor = loadWorker(sw);
  const at = (path: string): URL => new URL(path, base);

  it('serves a NAVIGATION network-first, so a deploy always reaches a returning player', () => {
    // The rule that keeps a bad cache from being permanent. index.html is not
    // content-hashed, so cache-first here pins the player to one build.
    expect(strategyFor(at(''), NAVIGATE)).toBe('network-first');
    expect(strategyFor(at('?mission=beit_sahwan_1_recon'), NAVIGATE)).toBe('network-first');
  });

  it("takes Vite's hashed output cache-first, because those bytes cannot change", () => {
    expect(strategyFor(at('assets/main-DEADBEEF.js'), GET)).toBe('cache-first');
    expect(strategyFor(at('assets/index-CAFE1234.css'), GET)).toBe('cache-first');
  });

  it('takes the unhashed publicDir binaries stale-while-revalidate', () => {
    // Not cache-first: re-exporting a mesh changes the bytes under the same
    // URL, so a returning player has to be able to pick the new one up.
    for (const p of [
      'meshes/inf_squad.glb',
      'meshes/vehicles/mbt_lavi.glb',
      'textures/desert_sand_tile.jpg',
      'fonts/inter.woff2',
      'audio/ui_click.ogg',
      'ui/portraits/shai.png',
      'ui/plates/units/kit/mbt_lavi.jpg',
      'ui/garage/closeups/mbt_lavi_armour.jpg',
      'campaign/board.png',
      'draco/draco_decoder.wasm',
    ]) {
      expect(strategyFor(at(p), GET), p).toBe('swr');
    }
  });

  // `sprites/` left PUBLIC_DIRS with the sheets (WP-A3.3); a stale request
  // for one is the network's to answer, never the cache's.
  it('no longer caches the retired sprite sheets', () => {
    expect(strategyFor(at('sprites/INF_SQUAD/idle_f03_000.png'), GET)).not.toBe('swr');
  });

  it('never touches the briefing videos', () => {
    // 6.1 MiB, watched once, and read with range requests -- the two reasons
    // this directory is absent from PUBLIC_DIRS by name.
    expect(strategyFor(at('video/tel_marum_3.mp4'), GET)).toBe('passthrough');
  });

  it('never touches a RANGE request, whatever it is for', () => {
    // A 206 stored in the Cache API and replayed as a 200 is a corrupt file.
    // Asserted on a path that WOULD otherwise be cached, so this proves the
    // range check wins rather than merely agreeing with the directory rule.
    expect(strategyFor(at('meshes/inf_squad.glb'), GET)).toBe('swr');
    expect(strategyFor(at('meshes/inf_squad.glb'), RANGED)).toBe('passthrough');
  });

  it('ignores anything that is not a same-origin GET', () => {
    expect(strategyFor(at('meshes/inf_squad.glb'), { ...GET, method: 'POST' })).toBe('passthrough');
    expect(strategyFor(new URL('https://example.com/meshes/x.glb'), GET)).toBe('passthrough');
  });

  it('ignores anything outside its own base, which is what makes the Pages sub-path safe', () => {
    // On Pages the worker is scoped to /roaring-lions/; a sibling project at
    // /other/ on the same origin must be none of its business.
    expect(strategyFor(new URL('/other/meshes/x.glb', base), GET)).toBe('passthrough');
    expect(strategyFor(new URL('/favicon.ico', base), GET)).toBe('passthrough');
  });

  it('passes through an unrecognised path rather than defaulting to storing it', () => {
    expect(strategyFor(at('some/new/thing.bin'), GET)).toBe('passthrough');
  });

  it('never caches the account API (A2-15): a stale /api/account GET would show a signed-out or old campaign', () => {
    for (const path of ['api/account/state', 'api/account/me', 'api/account/slot/abc']) {
      expect(strategyFor(at(path), GET), path).toBe('passthrough');
      expect(strategyFor(at(path), NAVIGATE), path).toBe('passthrough');
    }
  });

  it('never touches the telemetry endpoint or the stats dashboard', () => {
    for (const path of ['stats', 'stats/', 'stats/api/summary', 'api/events']) {
      expect(strategyFor(at(path), GET), path).toBe('passthrough');
      expect(strategyFor(at(path), NAVIGATE), path).toBe('passthrough');
    }
    expect(strategyFor(at('api/events'), { ...GET, method: 'POST' })).toBe('passthrough');
    // A lookalike path is still an ordinary document.
    expect(strategyFor(at('statsheet'), NAVIGATE)).toBe('network-first');
  });
});

describe.each(DEPLOYMENTS)('the service worker and the public arena results ($name)', ({ sw, base }) => {
  const strategyFor = loadWorker(sw);
  it('never caches /arena-results or its JSON (GH-954 P3: a cached page would outlive the kill switch)', () => {
    for (const path of ['arena-results', 'arena-results.json']) {
      expect(strategyFor(new URL(path, base), GET), path).toBe('passthrough');
      expect(strategyFor(new URL(path, base), NAVIGATE), path).toBe('passthrough');
    }
  });
});

describe('the service worker cache name', () => {
  it('carries the ?v= it was registered with, so a version bump is a new cache', () => {
    // The activate handler deletes every `lions-` cache that is not the
    // current one, so this string is what makes a release drop the old one.
    // Read out of the evaluated file rather than restated.
    const context = vm.createContext({
      URL,
      URLSearchParams,
      self: {
        location: { href: 'https://x.github.io/roaring-lions/sw.js?v=1.2.3', origin: 'https://x.github.io' },
        addEventListener: () => {},
      },
      caches: {},
      console,
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    // Evaluated as an EXPRESSION in the same context rather than read off its
    // global: `const` bindings live in the context's lexical scope and never
    // become properties of `globalThis`, unlike the `function` declaration
    // `loadWorker` above reaches for.
    expect(vm.runInContext('CACHE', context)).toBe('lions-1.2.3');
    expect(vm.runInContext('BASE', context)).toBe('/roaring-lions/');
  });
});

/**
 * GH-2929: what the fetch handler does with a response body, driven through the shipped file with a fake `fetch` and Cache
 * Storage. A `clone()` tees the body, and a branch no one reads buffers the whole body until the response is collected: in
 * the browser that was a second copy of every mesh and texture a refresh fetched, about half the worker's renderer cost after
 * a mission. So the refresh of a stale-while-revalidate HIT is stored whole and never cloned; a MISS clones once, because the
 * page and the cache both read it.
 */
describe('the service worker and response bodies (GH-2929)', () => {
  const HREF = 'http://localhost:4173/sw.js?v=1';
  interface FakeResponse { status: number; type: string; clones: number; cancelled: number; body: { cancel(): Promise<void> }; clone(): FakeResponse; tag: string; copies: FakeResponse[] }
  const response = (tag: string, status = 200, cancelRejects = false): FakeResponse => {
    const r: FakeResponse = {
      tag, status, type: 'basic', clones: 0, cancelled: 0, copies: [],
      body: { cancel: async () => { r.cancelled++; if (cancelRejects) throw new TypeError('locked'); } },
      clone: () => { r.clones++; const c = response(`${tag}:clone`, status, cancelRejects); r.copies.push(c); return c; },
    };
    return r;
  };

  /** Evaluates the worker with `stored` in its cache and `network` as every fetch's answer, then runs one fetch event. */
  async function run(path: string, stored: FakeResponse | undefined, network: FakeResponse, fail: { network?: true; put?: true | 'hang'; open?: true } = {}, mode = 'no-cors') {
    const listeners: Record<string, (e: unknown) => void> = {};
    const put: { key: unknown; value: FakeResponse }[] = [];
    let fetches = 0;
    const cache = { match: async () => stored, put: async (key: unknown, value: FakeResponse) => { put.push({ key, value }); if (fail.put === 'hang') return new Promise<void>(() => {}); if (fail.put) throw new Error('quota'); } };
    const context = vm.createContext({
      URL, URLSearchParams, console,
      self: { location: { href: HREF, origin: new URL(HREF).origin }, addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; } },
      caches: { open: async () => { if (fail.open) throw new Error('open refused'); return cache; }, match: async () => stored, keys: async () => [] },
      fetch: async () => { fetches++; if (fail.network) throw new Error('offline'); return network; },
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    let served: Promise<FakeResponse> | undefined;
    const waits: Promise<unknown>[] = [];
    const request = { url: new URL(path, HREF).href, method: 'GET', mode, headers: { get: () => null } };
    listeners.fetch?.({ request, respondWith: (p: Promise<FakeResponse>) => { served = p; }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    const page = await served;
    await Promise.all(waits);
    return { page, put, fetches };
  }

  it('a stale-while-revalidate HIT serves the cached copy and stores the refresh itself, never a clone', async () => {
    const stored = response('stored');
    const fresh = response('fresh');
    const r = await run('/meshes/lavi.glb', stored, fresh);
    expect(r.page?.tag).toBe('stored');
    expect(r.fetches).toBe(1);
    expect(r.put.map((p) => p.value.tag)).toEqual(['fresh']);
    expect(fresh.clones).toBe(0);
    expect(stored.clones).toBe(0);
  });

  it('a refresh not worth storing has its body cancelled, and nothing is stored', async () => {
    const fresh = response('fresh', 404);
    const r = await run('/meshes/lavi.glb', response('stored'), fresh);
    expect(r.page?.tag).toBe('stored');
    expect(r.put).toEqual([]);
    expect([fresh.clones, fresh.cancelled]).toEqual([0, 1]);
  });

  it('a MISS serves the network response and stores ONE clone of it: both branches are read', async () => {
    const fresh = response('fresh');
    const r = await run('/meshes/lavi.glb', undefined, fresh);
    expect(r.page).toBe(fresh);
    expect(r.put.map((p) => p.value.tag)).toEqual(['fresh:clone']);
    expect(fresh.clones).toBe(1);
  });

  it('a HIT whose refresh fails, or whose store is refused, still serves the cached copy and throws nothing', async () => {
    for (const fail of [{ network: true }, { put: true }] as const) {
      const r = await run('/meshes/lavi.glb', response('stored'), response('fresh'), fail);
      expect([fail, r.page?.tag]).toEqual([fail, 'stored']);
    }
  });

  // GH-3046: a store the browser refuses (quota, or a body that errors part-way). `put` is not awaited by the handler, so a
  // refusal was an unhandled rejection, and the clone's branch kept the body. Both paths that clone: a MISS, and a navigation
  // (network-first). Vitest fails a run on an unhandled rejection, so the rejection check below is also what it would report.
  async function unhandledDuring(go: () => Promise<unknown>): Promise<unknown[]> {
    const seen: unknown[] = [];
    const on = (reason: unknown): void => { seen.push(reason); };
    process.on('unhandledRejection', on);
    try {
      await go();
      await new Promise((resolve) => setImmediate(resolve)); // let a stray rejection surface
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', on);
    }
    return seen;
  }

  it('a MISS whose store is refused still serves the file, leaves no unhandled rejection, and cancels the clone', async () => {
    const fresh = response('fresh');
    let r: Awaited<ReturnType<typeof run>> | undefined;
    const unhandled = await unhandledDuring(async () => { r = await run('/meshes/lavi.glb', undefined, fresh, { put: true }); });
    expect(r?.page).toBe(fresh); // the player still gets the file
    expect(r?.put.length).toBe(1); // the store was attempted, once, as it always was
    expect(unhandled).toEqual([]);
    expect(fresh.copies.map((c) => c.cancelled)).toEqual([1]); // nothing holds the refused clone's body
    expect(fresh.cancelled).toBe(0); // the page's own branch is untouched
  });

  it('a NAVIGATION whose store is refused still serves the page, leaves no unhandled rejection, and cancels the clone', async () => {
    const fresh = response('fresh');
    let r: Awaited<ReturnType<typeof run>> | undefined;
    const unhandled = await unhandledDuring(async () => { r = await run('/', undefined, fresh, { put: true }, 'navigate'); });
    expect(r?.page).toBe(fresh);
    expect(r?.put.length).toBe(1);
    expect(unhandled).toEqual([]);
    expect(fresh.copies.map((c) => c.cancelled)).toEqual([1]);
    expect(fresh.cancelled).toBe(0);
  });

  it('a store that succeeds is unchanged: one clone stored, its body not cancelled (both paths)', async () => {
    for (const [path, mode] of [['/meshes/lavi.glb', 'no-cors'], ['/', 'navigate']] as const) {
      const fresh = response('fresh');
      const r = await run(path, undefined, fresh, {}, mode);
      expect([path, r.page, r.put.map((p) => p.value.tag), fresh.copies.map((c) => c.cancelled)]).toEqual([path, fresh, ['fresh:clone'], [0]]);
    }
  });

  it('the store is not awaited before the response is served (when a miss is stored is unchanged), on both paths', async () => {
    for (const [path, mode] of [['/meshes/lavi.glb', 'no-cors'], ['/', 'navigate']] as const) {
      const fresh = response('fresh');
      const r = await run(path, undefined, fresh, { put: 'hang' }, mode); // a store that never settles must not hold the page
      expect([path, r.page, r.put.length]).toEqual([path, fresh, 1]);
    }
  });

  it('a cancel that rejects (a body the cache already locked) is swallowed, on both paths', async () => {
    for (const [path, mode] of [['/meshes/lavi.glb', 'no-cors'], ['/', 'navigate']] as const) {
      const fresh = response('fresh', 200, true);
      let r: Awaited<ReturnType<typeof run>> | undefined;
      const unhandled = await unhandledDuring(async () => { r = await run(path, undefined, fresh, { put: true }, mode); });
      expect([path, r?.page, unhandled]).toEqual([path, fresh, []]);
      expect(fresh.copies.map((c) => c.cancelled)).toEqual([1]);
    }
  });

  it('a NAVIGATION whose cache cannot be opened still serves the page just fetched, not the old copy (GH-3046)', async () => {
    const fresh = response('fresh');
    const old = response('old');
    let r: Awaited<ReturnType<typeof run>> | undefined;
    const unhandled = await unhandledDuring(async () => { r = await run('/', old, fresh, { open: true }, 'navigate'); });
    expect(r?.page).toBe(fresh);
    expect(unhandled).toEqual([]);
  });

  it('a store that throws at once (not a rejection) is handled the same way', async () => {
    const fresh = response('fresh');
    const listeners: Record<string, (e: unknown) => void> = {};
    const context = vm.createContext({
      URL, URLSearchParams, console,
      self: { location: { href: HREF, origin: new URL(HREF).origin }, addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; } },
      caches: { open: async () => ({ match: async () => undefined, put: () => { throw new Error('sync refusal'); } }), match: async () => undefined, keys: async () => [] },
      fetch: async () => fresh,
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    let served: Promise<FakeResponse> | undefined;
    listeners.fetch?.({ request: { url: new URL('/meshes/lavi.glb', HREF).href, method: 'GET', mode: 'no-cors', headers: { get: () => null } }, respondWith: (p: Promise<FakeResponse>) => { served = p; }, waitUntil: () => {} });
    expect(await served).toBe(fresh);
    expect(fresh.copies.map((c) => c.cancelled)).toEqual([1]);
    // and on the navigation path
    const nav = response('nav');
    const ctx2 = vm.createContext({
      URL, URLSearchParams, console,
      self: { location: { href: HREF, origin: new URL(HREF).origin }, addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; } },
      caches: { open: async () => ({ match: async () => undefined, put: () => { throw new Error('sync refusal'); } }), match: async () => undefined, keys: async () => [] },
      fetch: async () => nav,
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), ctx2);
    let served2: Promise<FakeResponse> | undefined;
    listeners.fetch?.({ request: { url: new URL('/', HREF).href, method: 'GET', mode: 'navigate', headers: { get: () => null } }, respondWith: (p: Promise<FakeResponse>) => { served2 = p; }, waitUntil: () => {} });
    expect(await served2).toBe(nav);
    await new Promise((resolve) => setImmediate(resolve));
    expect(nav.copies.map((c) => c.cancelled)).toEqual([1]);
  });

  it('a MISS with no network rejects, as it always did: there is nothing to serve', async () => {
    await expect(run('/meshes/lavi.glb', undefined, response('fresh'), { network: true })).rejects.toThrow('offline');
  });

  it('a cache-first HIT (Vite\'s hashed output) is served with no fetch at all', async () => {
    const r = await run('/assets/index-abc123.js', response('stored'), response('fresh'));
    expect([r.page?.tag, r.fetches, r.put.length]).toEqual(['stored', 0, 0]);
  });
});
