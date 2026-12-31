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
      'meshes-half/vehicles/mbt_lavi.glb',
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
  interface FakeResponse { status: number; type: string; clones: number; cancelled: number; body: { cancel(): Promise<void> }; clone(): FakeResponse; tag: string }
  const response = (tag: string, status = 200): FakeResponse => {
    const r: FakeResponse = {
      tag, status, type: 'basic', clones: 0, cancelled: 0,
      body: { cancel: async () => { r.cancelled++; } },
      clone: () => { r.clones++; return response(`${tag}:clone`, status); },
    };
    return r;
  };

  /** Evaluates the worker with `stored` in its cache and `network` as every fetch's answer, then runs one fetch event. */
  async function run(path: string, stored: FakeResponse | undefined, network: FakeResponse, fail: { network?: true; put?: true } = {}) {
    const listeners: Record<string, (e: unknown) => void> = {};
    const put: { key: unknown; value: FakeResponse }[] = [];
    let fetches = 0;
    const cache = { match: async () => stored, put: async (key: unknown, value: FakeResponse) => { put.push({ key, value }); if (fail.put) throw new Error('quota'); } };
    const context = vm.createContext({
      URL, URLSearchParams, console,
      self: { location: { href: HREF, origin: new URL(HREF).origin }, addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; } },
      caches: { open: async () => cache, match: async () => stored, keys: async () => [] },
      fetch: async () => { fetches++; if (fail.network) throw new Error('offline'); return network; },
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    let served: Promise<FakeResponse> | undefined;
    const waits: Promise<unknown>[] = [];
    const request = { url: new URL(path, HREF).href, method: 'GET', mode: 'no-cors', headers: { get: () => null } };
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

  it('a MISS with no network rejects, as it always did: there is nothing to serve', async () => {
    await expect(run('/meshes/lavi.glb', undefined, response('fresh'), { network: true })).rejects.toThrow('offline');
  });

  it('a cache-first HIT (Vite\'s hashed output) is served with no fetch at all', async () => {
    const r = await run('/assets/index-abc123.js', response('stored'), response('fresh'));
    expect([r.page?.tag, r.fetches, r.put.length]).toEqual(['stored', 0, 0]);
  });
});

/**
 * GH-2933: the cache is a convenience, so a browser that refuses it (a full disk, a private window, a body that breaks off
 * half-way) must leave the page exactly where it would be with no worker. Driven through the shipped file with REAL
 * `Response` bodies, so a tee behaves as a tee.
 */
describe('the service worker when the cache refuses (GH-2933)', () => {
  const HREF = 'http://localhost:4173/sw.js?v=1';
  const MESH = '/meshes/lavi.glb';
  type Fail = 'open' | 'match' | 'put' | 'put, after reading it';
  /** A 200 the worker will store: a constructed Response is `type: 'default'`, and only `'basic'` is cacheable. */
  const ok = (body: BodyInit, copies: Response[] = []): Response => {
    const basic = (r: Response): Response => {
      const clone = r.clone.bind(r);
      const copy = (): Response => { const c = basic(clone()); copies.push(c); return c; };
      return Object.defineProperties(r, { type: { value: 'basic' }, clone: { value: copy } });
    };
    return basic(new Response(body));
  };

  /** One fetch event. `put` is refused before or after it reads the body if `fails` says so; else it reads it and is held until `release()`. */
  async function drive(path: string, opts: { network?: () => Promise<Response>; fails?: Fail[]; navigate?: boolean; stored?: string; hold?: boolean } = {}) {
    const refused = (what: Fail): void => { if (opts.fails?.includes(what)) throw new DOMException(`${what} refused`, 'QuotaExceededError'); };
    const kept: string[] = [];
    const copies: Response[] = [];
    let release = (): void => {};
    const held = opts.hold ? new Promise<void>((r) => { release = r; }) : Promise.resolve();
    const match = async (): Promise<Response | undefined> => { refused('match'); return opts.stored === undefined ? undefined : ok(opts.stored); };
    const put = async (_: unknown, r: Response): Promise<void> => { refused('put'); const text = await r.text(); refused('put, after reading it'); await held; kept.push(text); };
    const listeners: Record<string, (e: unknown) => void> = {};
    const context = vm.createContext({
      URL, URLSearchParams, console,
      self: { location: { href: HREF, origin: new URL(HREF).origin }, addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; } },
      caches: { open: async () => { refused('open'); return { match, put }; }, match, keys: async () => [] },
      fetch: opts.network ?? (async () => ok('fresh', copies)),
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    const waits: Promise<unknown>[] = [];
    let served: Promise<Response> = Promise.reject(new Error('the worker did not answer'));
    served.catch(() => {});
    const request = { url: new URL(path, HREF).href, method: 'GET', mode: opts.navigate ? 'navigate' : 'no-cors', headers: { get: () => null } };
    listeners.fetch?.({ request, respondWith: (p: Promise<Response>) => { served = p; }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    return { served, waits, kept, copies, release };
  }

  /** The rejections nobody handled while `body` ran and for a macrotask after it. */
  async function unhandledDuring(body: () => Promise<void>): Promise<string[]> {
    const seen: string[] = [];
    const others = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', (e) => seen.push(String(e)));
    try {
      await body();
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of others) process.on('unhandledRejection', l);
    }
    return seen;
  }

  it.each([
    ['a mesh', MESH, false], ['a hashed script', '/assets/index-abc123.js', false], ['the page itself', '/', true],
  ])('%s still arrives from the network when the cache cannot be opened, read or written', async (_, path, navigate) => {
    for (const fail of ['open', 'match', 'put', 'put, after reading it'] as const) {
      let body = '';
      const unhandled = await unhandledDuring(async () => {
        const e = await drive(path, { fails: [fail], navigate });
        body = await (await e.served).text();
        await Promise.all(e.waits);
      });
      expect([fail, body, unhandled]).toEqual([fail, 'fresh', []]);
    }
  });

  it.each([['a mesh', MESH, false], ['the page itself', '/', true]])('%s: the copy a refused cache never read is dropped, not buffered beside the page\'s', async (_, path, navigate) => {
    for (const fail of ['open', 'put'] as const) {
      const e = await drive(path, { fails: [fail], navigate });
      await (await e.served).text();
      await Promise.all(e.waits);
      // `bodyUsed` is true once a body is read or cancelled; an untouched copy is still buffering the file.
      expect([fail, e.copies.map((c) => c.bodyUsed)]).toEqual([fail, [true]]);
    }
  });

  it('a page that never reads its file does not hold the worker alive over a refused copy', async () => {
    const e = await drive(MESH, { fails: ['open'] });
    await e.served;
    const late = new Promise((done) => { setTimeout(() => done('still waiting'), 50); });
    expect(await Promise.race([Promise.all(e.waits).then(() => 'free'), late])).toBe('free');
  });

  it('a download that breaks off half-way fails for the page as it would with no worker, and stores nothing', async () => {
    const broken = (): Response => {
      let sent = false;
      return ok(new ReadableStream<Uint8Array>({
        pull: (c) => { if (sent) c.error(new TypeError('network lost')); else { sent = true; c.enqueue(new Uint8Array(8)); } },
      }));
    };
    let kept: string[] = ['never read'];
    const unhandled = await unhandledDuring(async () => {
      const e = await drive(MESH, { network: async () => broken() });
      await expect((await e.served).text()).rejects.toThrow('network lost');
      await Promise.all(e.waits);
      kept = e.kept;
    });
    expect([kept, unhandled]).toEqual([[], []]);
  });

  it.each([['a mesh', MESH, false], ['the page itself', '/', true]])('%s is served before its copy is stored, and the worker is kept alive until it is', async (_, path, navigate) => {
    const e = await drive(path, { hold: true, navigate });
    expect(await (await e.served).text()).toBe('fresh');
    // Still pending while the store is held: a waitUntil on anything already settled would let the worker stop under it.
    const alive = await Promise.race([Promise.all(e.waits).then(() => 'let go'), new Promise((r) => { setTimeout(() => r('kept alive'), 20); })]);
    expect([e.waits.length, alive, e.kept]).toEqual([1, 'kept alive', []]);
    e.release();
    await Promise.all(e.waits);
    expect(e.kept).toEqual(['fresh']);
  });

  it('offline with a cache that cannot be read, the page gets the NETWORK\'s error', async () => {
    const e = await drive('/', { navigate: true, fails: ['match'], network: async () => { throw new TypeError('offline'); } });
    await expect(e.served).rejects.toThrow('offline');
  });

  it('online with a cached page, the NETWORK\'s page is served: a deploy always reaches a returning player (rule 1)', async () => {
    const e = await drive('/', { navigate: true, stored: 'old page' });
    expect(await (await e.served).text()).toBe('fresh');
  });

  it('offline with a cached page, the cached page is served, even where the cache can be read but not opened', async () => {
    for (const fails of [[], ['open']] as Fail[][]) {
      const e = await drive('/', { navigate: true, stored: 'old page', fails, network: async () => { throw new TypeError('offline'); } });
      expect([fails, await (await e.served).text()]).toEqual([fails, 'old page']);
    }
  });
});

/**
 * GH-3072: three rules every returning player's loading rests on: only a good answer is stored, it is stored under this
 * build's name, and a deploy drops the older builds' caches. The fakes above ignore WHICH cache they are asked for, so none
 * of them can see the last two; here Cache Storage has names.
 */
describe('the service worker\'s caches, by name (GH-3072)', () => {
  const HREF = 'http://localhost:4173/sw.js?v=2.0.0';
  const NOW = 'lions-2.0.0';
  const FILES = [['a mesh', '/meshes/lavi.glb', false], ['a hashed script', '/assets/index-abc123.js', false], ['the page itself', '/', true]] as const;
  const BAD = [[404, 'basic'], [500, 'basic'], [206, 'basic'], [200, 'opaque'], [200, 'cors']] as const;
  type Store = Record<string, Record<string, string>>;
  const answer = (body: string, status = 200, type = 'basic'): Response => {
    const typed = (r: Response): Response => {
      const clone = r.clone.bind(r);
      return Object.defineProperties(r, { type: { value: type }, clone: { value: () => typed(clone()) } });
    };
    return typed(new Response(body, { status }));
  };

  /** A real cache takes time. One that finished at once would make work the worker never waits for look done. */
  const slow = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

  /** The shipped worker over `store` (cache name, then path, then body), which it reads and changes in place. */
  function boot(store: Store, network: () => Response = () => answer('fresh')) {
    const listeners: Record<string, (e: unknown) => void> = {};
    const at = (request: { url: string }): string => new URL(request.url).pathname;
    const read = (name: string, request: { url: string }): Response | undefined => {
      const body = store[name]?.[at(request)];
      return body === undefined ? undefined : answer(body);
    };
    /** Every write, noted when it is ASKED for: one the worker never waits for has not landed yet when a test looks. */
    const writes: string[] = [];
    /** The caches that exist each time the worker takes over the open pages. */
    const claims: string[][] = [];
    const context = vm.createContext({
      URL, URLSearchParams, console,
      self: {
        location: { href: HREF, origin: new URL(HREF).origin },
        addEventListener: (t: string, fn: (e: unknown) => void) => { listeners[t] = fn; },
        clients: { claim: async () => { const names = Object.keys(store); await slow(); claims.push(names); } },
      },
      caches: {
        keys: async () => Object.keys(store),
        delete: async (name: string) => { await slow(); return delete store[name]; },
        open: async (name: string) => {
          const cache = (store[name] ??= {});
          return { match: async (r: { url: string }) => read(name, r), put: async (r: { url: string }, v: Response) => { writes.push(at(r)); const body = await v.text(); await slow(); cache[at(r)] = body; } };
        },
        match: async (r: { url: string }) => Object.keys(store).map((name) => read(name, r)).find(Boolean),
      },
      fetch: async () => network(),
    });
    vm.runInContext(readFileSync(SW_PATH, 'utf8'), context);
    /** Sends one event and waits for everything the worker asked to be kept alive for. */
    const send = async (type: string, event: object = {}): Promise<Response | undefined> => {
      const waits: Promise<unknown>[] = [];
      let served: Promise<Response> | undefined;
      listeners[type]?.({ ...event, respondWith: (p: Promise<Response>) => { served = p; }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
      const page = await served;
      await Promise.all(waits);
      return page;
    };
    const load = (path: string, navigate: boolean): Promise<Response | undefined> =>
      send('fetch', { request: { url: new URL(path, HREF).href, method: 'GET', mode: navigate ? 'navigate' : 'no-cors', headers: { get: () => null } } });
    return { send, load, claims, writes };
  }

  it.each(FILES)('%s: an answer that is not a plain 200 of our own reaches the page and is never stored', async (_, path, navigate) => {
    for (const [status, type] of BAD) {
      const worker = boot({}, () => answer('bad', status, type));
      const page = await worker.load(path, navigate);
      await slow(); // a write nobody waits for has been asked for by now
      expect([status, type, page?.status, await page?.text(), worker.writes]).toEqual([status, type, status, 'bad', []]);
    }
  });

  it('a refresh that is not a plain 200 of our own never replaces the stored mesh', async () => {
    for (const [status, type] of BAD) {
      const store: Store = { [NOW]: { '/meshes/lavi.glb': 'stored' } };
      const worker = boot(store, () => answer('bad', status, type));
      const page = await worker.load('/meshes/lavi.glb', false);
      await slow();
      expect([status, type, await page?.text(), worker.writes, store]).toEqual([status, type, 'stored', [], { [NOW]: { '/meshes/lavi.glb': 'stored' } }]);
    }
  });

  it.each(FILES)('%s is stored under this build\'s name, and an older build\'s copy is neither served nor touched', async (_, path, navigate) => {
    const store: Store = { 'lions-1.0.0': { [path]: 'old' } };
    const page = await boot(store).load(path, navigate);
    expect([await page?.text(), store]).toEqual(['fresh', { 'lions-1.0.0': { [path]: 'old' }, [NOW]: { [path]: 'fresh' } }]);
  });

  it('a stored mesh is served from this build\'s cache, and its refresh lands there too', async () => {
    const store: Store = { 'lions-1.0.0': { '/meshes/lavi.glb': 'old' }, [NOW]: { '/meshes/lavi.glb': 'stored' } };
    const page = await boot(store).load('/meshes/lavi.glb', false);
    expect([await page?.text(), store]).toEqual(['stored', { 'lions-1.0.0': { '/meshes/lavi.glb': 'old' }, [NOW]: { '/meshes/lavi.glb': 'fresh' } }]);
  });

  it('a deploy deletes every older build\'s cache before it takes over the page, and keeps this build\'s and anyone else\'s', async () => {
    const mine = { '/meshes/lavi.glb': 'mine' };
    const store: Store = { 'lions-1.0.0': { '/': 'old' }, 'lions-1.9.0': {}, 'lions-dev': {}, [NOW]: mine, 'another-app': { '/': 'theirs' } };
    const worker = boot(store);
    await worker.send('activate');
    expect(store).toEqual({ [NOW]: mine, 'another-app': { '/': 'theirs' } });
    expect(worker.claims).toEqual([[NOW, 'another-app']]);
  });
});
