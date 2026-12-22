// packages/app/src/shell/router.test.ts
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Router,
  interceptLinks,
  legacyRedirect,
  matchPath,
  stripBase,
  type Disposer,
  type Mount,
  type RouteRequest,
} from './router';
import { chunkFailedCard } from './chunk-card';

describe('matchPath', () => {
  it('matches a literal path and no other', () => {
    expect(matchPath('/campaign', '/campaign')).toEqual({});
    expect(matchPath('/campaign', '/campaign/')).toEqual({});
    expect(matchPath('/campaign', '/campaigns')).toBeNull();
    expect(matchPath('/', '/')).toEqual({});
    expect(matchPath('/', '/campaign')).toBeNull();
  });
  it('binds a :param and decodes it', () => {
    expect(matchPath('/mission/:id', '/mission/beit_sahwan_1_recon')).toEqual({ id: 'beit_sahwan_1_recon' });
    expect(matchPath('/mission/:id', '/mission/a%20b')).toEqual({ id: 'a b' });
    expect(matchPath('/mission/:id', '/mission')).toBeNull();
    expect(matchPath('/mission/:id', '/mission/a/b')).toBeNull();
  });
});

describe('stripBase', () => {
  it('removes the Pages base and keeps a leading slash', () => {
    expect(stripBase('/', '/campaign')).toBe('/campaign');
    expect(stripBase('/roaring-lions/', '/roaring-lions/campaign')).toBe('/campaign');
    expect(stripBase('/roaring-lions/', '/roaring-lions/')).toBe('/');
    expect(stripBase('/roaring-lions/', '/roaring-lions')).toBe('/');
    expect(stripBase('/roaring-lions/', '/elsewhere')).toBe('/elsewhere');
  });
});

describe('legacyRedirect', () => {
  it('maps every pre-router screen selector to a path and keeps the rest of the query', () => {
    expect(legacyRedirect('?campaign')).toEqual({ path: '/campaign', query: new URLSearchParams('') });
    expect(legacyRedirect('?brigade')).toEqual({ path: '/brigade', query: new URLSearchParams('') });
    expect(legacyRedirect('?sandboxes')).toEqual({ path: '/free-play', query: new URLSearchParams('') });
    expect(legacyRedirect('?mission=beit_sahwan_1_recon&renderer=three')).toEqual({
      path: '/mission/beit_sahwan_1_recon',
      query: new URLSearchParams('renderer=three'),
    });
    expect(legacyRedirect('?sandbox=tel_marum&tunnel&sur&roe&civ')).toEqual({
      path: '/free-play/tel_marum',
      query: new URLSearchParams('tunnel&sur&roe&civ'),
    });
  });
  it('sends a bare ?sandbox to the default map, as main.ts did', () => {
    expect(legacyRedirect('?sandbox')?.path).toBe('/free-play/beit_sahwan_outskirts');
    expect(legacyRedirect('?sandbox=')?.path).toBe('/free-play/beit_sahwan_outskirts');
  });
  it('leaves a URL with no legacy key alone', () => {
    expect(legacyRedirect('')).toBeNull();
    expect(legacyRedirect('?fresh=1')).toBeNull();
    expect(legacyRedirect('?renderer=pixi')).toBeNull();
  });
  it('prefers mission over sandbox when both are present, as the old guard did', () => {
    expect(legacyRedirect('?sandbox=tel_marum&mission=x')?.path).toBe('/mission/x');
  });
});

function makeRouter(opts: { base?: string; start?: string; transitionMs?: number } = {}) {
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const log: string[] = [];
  const disposed: string[] = [];
  const mountOf =
    (name: string): ((stage: HTMLElement, req: RouteRequest) => Disposer) =>
    (host, req) => {
      const el = document.createElement('section');
      el.dataset.screen = name;
      el.textContent = JSON.stringify({ params: req.params, q: req.query.toString() });
      host.appendChild(el);
      log.push(`mount:${name}`);
      return () => {
        el.remove();
        disposed.push(name);
      };
    };
  window.history.replaceState(null, '', opts.start ?? '/');
  const router = new Router({
    base: opts.base ?? '/',
    stage,
    transitionMs: opts.transitionMs ?? 0,
    routes: [
      { name: 'menu', pattern: '/', mount: mountOf('menu') },
      { name: 'campaign', pattern: '/campaign', mount: mountOf('campaign') },
      { name: 'mission', pattern: '/mission/:id', mount: mountOf('mission') },
      {
        name: 'slow',
        pattern: '/slow',
        mount: async (host, req) => {
          await new Promise((r) => setTimeout(r, 20));
          return mountOf('slow')(host, req);
        },
      },
    ],
    notFound: mountOf('404'),
  });
  return { router, stage, log, disposed };
}

describe('Router', () => {
  it('mounts the route for the current location on start', async () => {
    const { router, stage, log } = makeRouter({ start: '/campaign' });
    await router.start();
    expect(log).toEqual(['mount:campaign']);
    expect(stage.querySelector('[data-screen="campaign"]')).not.toBeNull();
    expect(router.current()?.name).toBe('campaign');
  });

  it('redirects a legacy query URL on start with replaceState, keeping the rest of the query', async () => {
    const { router, log } = makeRouter({ start: '/?mission=x&renderer=three' });
    await router.start();
    expect(log).toEqual(['mount:mission']);
    expect(window.location.pathname).toBe('/mission/x');
    expect(window.location.search).toBe('?renderer=three');
    expect(window.history.length).toBeGreaterThan(0);
  });

  it('drops the keys start() is told to drop from the residual query', async () => {
    const { router } = makeRouter({ start: '/?fresh=1' });
    await router.start({ drop: ['fresh'] });
    expect(window.location.search).toBe('');
  });

  it('honours the Pages base when matching and when building hrefs', async () => {
    const { router, log } = makeRouter({ base: '/roaring-lions/', start: '/roaring-lions/campaign' });
    await router.start();
    expect(log).toEqual(['mount:campaign']);
    expect(router.href('/mission/x')).toBe('/roaring-lions/mission/x');
    expect(router.href('/', new URLSearchParams('renderer=pixi'))).toBe('/roaring-lions/?renderer=pixi');
  });

  // The sandbox flags carry no value, and every other place in this repo that
  // writes one spells it bare: `routes.sandbox()`, the picker's own anchor
  // hrefs, `sandboxHelp()`'s console text and CLAUDE.md's examples. Before
  // this, clicking a link whose href read `?tunnel&sur` left `?tunnel=&sur=`
  // in the address bar -- `URLSearchParams.toString()` renders an empty value
  // as `key=` -- so a router-driven navigation and the link it came from
  // disagreed about the spelling of the same URL.
  it('renders a value-less query key bare, the way routes.sandbox() writes it', async () => {
    const { router } = makeRouter({ start: '/' });
    await router.start();
    expect(router.href('/free-play/tel_marum', new URLSearchParams('tunnel&sur'))).toBe(
      '/free-play/tel_marum?tunnel&sur'
    );
    // Mixed: a valued key keeps its `=`, and the two forms coexist.
    expect(router.href('/free-play/tel_marum', new URLSearchParams('tunnel&renderer=pixi'))).toBe(
      '/free-play/tel_marum?tunnel&renderer=pixi'
    );
    // And the bare spelling round-trips: the flag is still `has`-able, which
    // is the only question `readFlags` asks of it.
    const back = new URLSearchParams(
      new URL(router.href('/free-play/tel_marum', new URLSearchParams('tunnel&sur')), 'http://x').search
    );
    expect(back.has('tunnel')).toBe(true);
    expect(back.has('sur')).toBe(true);
  });

  it('navigate() disposes the current screen before mounting the next, and pushes history', async () => {
    const { router, log, disposed, stage } = makeRouter({ start: '/' });
    await router.start();
    await router.navigate('/campaign');
    expect(disposed).toEqual(['menu']);
    expect(log).toEqual(['mount:menu', 'mount:campaign']);
    expect(stage.children.length).toBe(1);
    expect(window.location.pathname).toBe('/campaign');
  });

  it('navigate() to the current route is a no-op unless force is set', async () => {
    const { router, log } = makeRouter({ start: '/campaign' });
    await router.start();
    await router.navigate('/campaign');
    expect(log).toEqual(['mount:campaign']);
    await router.navigate('/campaign', { force: true });
    expect(log).toEqual(['mount:campaign', 'mount:campaign']);
  });

  it('navigate() accepts a base-prefixed href and a legacy query href', async () => {
    const { router, log } = makeRouter({ base: '/roaring-lions/', start: '/roaring-lions/' });
    await router.start();
    await router.navigate('/roaring-lions/campaign');
    await router.navigate('/roaring-lions/?mission=y');
    expect(log).toEqual(['mount:menu', 'mount:campaign', 'mount:mission']);
    expect(window.location.pathname).toBe('/roaring-lions/mission/y');
  });

  it('a stale slow mount is disposed the moment it resolves, never shown', async () => {
    const { router, log, disposed, stage } = makeRouter({ start: '/' });
    await router.start();
    const slow = router.navigate('/slow');
    await router.navigate('/campaign');
    await slow;
    expect(log).toEqual(['mount:menu', 'mount:campaign', 'mount:slow']);
    expect(disposed).toEqual(['menu', 'slow']);
    expect(stage.querySelector('[data-screen="slow"]')).toBeNull();
    expect(stage.querySelector('[data-screen="campaign"]')).not.toBeNull();
  });

  it('hands every mount an AbortSignal that aborts when the route is left', async () => {
    const { router } = makeRouter({ start: '/' });
    // A plain `let` reassigned only inside the mount closure below is narrowed
    // by TS to its initializer's type (`null`) at every later read, since the
    // compiler can't see the closure's assignment from this scope -- `tsc`
    // then rejects `seen?.aborted` as a property access on `never`. Boxing it
    // in an object sidesteps that narrowing without changing what's asserted.
    const box: { seen: AbortSignal | null } = { seen: null };
    router.register({ name: 'probe', pattern: '/probe', mount: (_h, req) => { box.seen = req.signal; return () => {}; } });
    await router.start();
    await router.navigate('/probe');
    expect(box.seen?.aborted).toBe(false);
    await router.navigate('/campaign');
    expect(box.seen?.aborted).toBe(true);
  });

  it('follows popstate', async () => {
    const { router, log } = makeRouter({ start: '/' });
    await router.start();
    await router.navigate('/campaign');
    window.history.back();
    // jsdom applies a pushState-history `back()` over two macrotask ticks
    // before `window.location` itself reflects it; one tick (as in a naive
    // port of this test) leaves the old pathname in place and the router's
    // own "already here" check makes the dispatch below a no-op. Two ticks
    // is the smallest wait that lets `window.location.pathname` catch up
    // before popstate fires.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    window.dispatchEvent(new PopStateEvent('popstate'));
    await router.idle();
    expect(log.at(-1)).toBe('mount:menu');
  });

  it('popstate preempts a pending mount, not queues behind it', async () => {
    const { router, log, disposed } = makeRouter({ start: '/' });
    await router.start();
    const slow = router.navigate('/slow');
    // Simulate the location a real back-navigation would have already
    // applied by the time `popstate` fires (see the "follows popstate" test
    // for why jsdom's own `history.back()` needs extra ticks to do this same
    // thing) -- what's under test here is the router's own preemption, not
    // jsdom's back() timing.
    window.history.pushState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await router.idle();
    expect(log.at(-1)).toBe('mount:menu');
    await slow;
    expect(disposed).toEqual(['menu', 'slow']);
  });

  it('dispose() aborts a mount that is still in flight, not just the mounted one', async () => {
    const { router } = makeRouter({ start: '/' });
    // Same TS-narrowing reason as the AbortSignal test above: box the capture.
    const box: { seen: AbortSignal | null; settle: (() => void) | null } = { seen: null, settle: null };
    router.register({
      name: 'pending',
      pattern: '/pending',
      mount: (_h, req) =>
        new Promise<Disposer>((resolve) => {
          box.seen = req.signal;
          box.settle = () => resolve(() => {});
        }),
    });
    await router.start();
    void router.navigate('/pending');
    router.dispose();
    expect(box.seen?.aborted).toBe(true);
    box.settle?.();
  });

  it('mounts notFound for an unknown path', async () => {
    const { router, log } = makeRouter({ start: '/nope' });
    await router.start();
    expect(log).toEqual(['mount:404']);
  });

  it('interceptLinks routes same-origin anchors and leaves the rest to the browser', async () => {
    const { router, log } = makeRouter({ start: '/' });
    await router.start();
    const off = interceptLinks(document, router);
    const a = document.createElement('a');
    a.href = '/campaign';
    document.body.appendChild(a);
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await router.idle();
    expect(log.at(-1)).toBe('mount:campaign');

    const ext = document.createElement('a');
    ext.href = 'https://example.com/x';
    document.body.appendChild(ext);
    // Leaving this click to the browser's default action is exactly what's
    // under test -- jsdom then tries the real navigation it doesn't support
    // and logs "Not implemented: navigation to another Document" via
    // console.error. That happens on the next macrotask, not synchronously
    // with the click (measured), so the mock has to outlive one tick, not
    // just the dispatch, or it restores before jsdom ever calls it.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ev2 = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    ext.dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    err.mockRestore();

    const mod = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true });
    a.dispatchEvent(mod);
    expect(mod.defaultPrevented).toBe(false);
    off();
  });

  it('interceptLinks leaves a Worker-served page (/privacy) to the browser', async () => {
    const { router, log } = makeRouter({ start: '/' });
    await router.start();
    const off = interceptLinks(document, router);
    const a = document.createElement('a');
    a.href = '/privacy';
    document.body.appendChild(a);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    await router.idle();
    expect(log.some((l) => l.includes('404'))).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    err.mockRestore();
    off();
  });

  // GH-285: the end screen's "try again" is `<a href="/mission/<the id we are
  // on>">`. Before the router that was a real anchor, and a browser follows a
  // link to the page it is already on by loading it again. interceptLinks took
  // the click over and handed it to navigate(), whose same-route no-op then
  // swallowed it: preventDefault, no navigation, nothing on screen.
  it('interceptLinks re-mounts the current route when an anchor points at it, as a browser reloads it', async () => {
    const { router, log, disposed } = makeRouter({ start: '/mission/khan_rafid_3_clearance' });
    await router.start();
    const off = interceptLinks(document, router);
    const depth = window.history.length;
    const a = document.createElement('a');
    a.href = '/mission/khan_rafid_3_clearance';
    document.body.appendChild(a);
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await router.idle();
    expect(log).toEqual(['mount:mission', 'mount:mission']);
    expect(disposed).toEqual(['mission']);
    // Replaced, not pushed -- a browser does the same for a same-URL link, and
    // the attempt just lost must not sit in history as a back-button trap.
    expect(window.history.length).toBe(depth);
    expect(window.location.pathname).toBe('/mission/khan_rafid_3_clearance');
    a.remove();
    off();
    router.dispose();
  });

  it('interceptLinks still re-mounts when the location carries a sticky key the href does not', async () => {
    const { router, log } = makeRouter({ start: '/mission/x?pseudo=1' });
    await router.start();
    const off = interceptLinks(document, router);
    const a = document.createElement('a');
    a.href = '/mission/x';
    document.body.appendChild(a);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await router.idle();
    expect(log).toEqual(['mount:mission', 'mount:mission']);
    expect(window.location.search).toBe('?pseudo=1');
    a.remove();
    off();
    router.dispose();
  });

  it('dispose() tears the current screen down and stops listening', async () => {
    const { router, disposed } = makeRouter({ start: '/' });
    await router.start();
    router.dispose();
    expect(disposed).toEqual(['menu']);
  });
});

describe('Router transition', () => {
  it('marks the stage while a screen leaves and enters', async () => {
    // The leave block only runs when transitionMs > 0 (it mirrors the enter
    // block's own gate), so this test needs a real duration -- the other
    // tests all use the default transitionMs: 0 to stay fast and race-free.
    const { router, stage } = makeRouter({ start: '/', transitionMs: 30 });
    await router.start();
    const seen: string[] = [];
    const obs = new MutationObserver(() => seen.push(stage.className));
    obs.observe(stage, { attributes: true, attributeFilter: ['class'] });
    await router.navigate('/campaign');
    obs.disconnect();
    expect(seen.some((c) => c.includes('rl-stage--leave'))).toBe(true);
    expect(stage.className.includes('rl-stage--leave')).toBe(false);
    vi.restoreAllMocks();
  });

  it('a fast navigation clears a leave class left behind by the one it superseded', async () => {
    const { router, stage } = makeRouter({ start: '/', transitionMs: 30 });
    await router.start();
    const slow = router.navigate('/slow');
    const camp = router.navigate('/campaign');
    await slow;
    await camp;
    expect(stage.classList.contains('rl-stage--leave')).toBe(false);
    expect(stage.querySelector('[data-screen="campaign"]')).not.toBeNull();
  });

  // Minor 12 (final review): `routes.*` hrefs carry no query, and `navigate`
  // took the href's query wholesale -- so the first in-app click dropped
  // `?pseudo=1` / `?lang=` out of the address bar. The catalogue is set once at
  // boot and stays for the document's life, so nothing LOOKED wrong; a reload
  // after that click came back in English, which is precisely what
  // `main.ts:770`'s "a reload keeps carrying them" promises it will not.
  it('carries ?pseudo and ?lang through an in-app navigation that does not name them', async () => {
    const { router } = makeRouter({ start: '/?pseudo=1&lang=he' });
    await router.start();
    await router.navigate('/campaign');
    expect(window.location.pathname).toBe('/campaign');
    expect(new URLSearchParams(window.location.search).get('pseudo')).toBe('1');
    expect(new URLSearchParams(window.location.search).get('lang')).toBe('he');
    // ...and again, so it survives more than one hop rather than being a
    // property of the very first navigation off the landing URL.
    await router.navigate('/mission/x');
    expect(new URLSearchParams(window.location.search).get('pseudo')).toBe('1');
    router.dispose();
  });

  it('?accounts is sticky across an in-app navigation (GH-1075 A1)', async () => {
    const { router } = makeRouter({ start: '/?accounts' });
    await router.start();
    await router.navigate('/campaign');
    expect(new URLSearchParams(window.location.search).has('accounts')).toBe(true);
    router.dispose();
  });

  it('?google is sticky across an in-app navigation (GH-1075 G6)', async () => {
    const { router } = makeRouter({ start: '/?google' });
    await router.start();
    await router.navigate('/campaign');
    expect(new URLSearchParams(window.location.search).has('google')).toBe(true);
    router.dispose();
  });

  it('lets the target override a carried key, and carries nothing the location does not have', async () => {
    const { router } = makeRouter({ start: '/?lang=he' });
    await router.start();
    // A link that NAMES the key means it -- the URL it was clicked from does
    // not get to overrule it.
    await router.navigate('/campaign?lang=en');
    expect(new URLSearchParams(window.location.search).get('lang')).toBe('en');
    expect(new URLSearchParams(window.location.search).has('pseudo')).toBe(false);
    router.dispose();
  });

  it('carries nothing sticky when the landing URL had none, and does not invent a query', async () => {
    const { router } = makeRouter({ start: '/?renderer=pixi' });
    await router.start();
    await router.navigate('/campaign');
    expect(window.location.search).toBe('');
    router.dispose();
  });

  it('a repeat navigation to the same place with a carried key is still a no-op', async () => {
    const { router, log } = makeRouter({ start: '/?pseudo=1' });
    await router.start();
    await router.navigate('/campaign');
    const after = log.length;
    await router.navigate('/campaign');
    expect(log.length).toBe(after); // the carried key did not make it look like a change
    router.dispose();
  });
});
// GH-2490: a screen whose mount throws (a bug, not a chunk that failed to load) used to leave an empty stage and an
// unhandled rejection: mountLocation rethrew after unmount() had emptied the stage, and neither the popstate handler nor
// interceptLinks catches. It now logs the error, takes down whatever the screen put up before it threw (its stage nodes
// and anything it hung on req.signal), and mounts the failure card -- or the not-found screen when none is configured.
// Every router here is disposed after its test, so no popstate listener outlives it, and nothing awaits idle(): awaiting
// it would handle the very rejection the unhandledRejection listener is there to see.
describe('a screen whose mount throws (GH-2490)', () => {
  const made: Router[] = [];
  afterEach(() => {
    for (const r of made.splice(0)) r.dispose();
  });

  const screen = (name: string) => (host: HTMLElement): Disposer => {
    const el = document.createElement('section');
    el.dataset.screen = name;
    host.appendChild(el);
    return () => el.remove();
  };

  /** A route "boom" that puts a node on the stage and a teardown on its signal, then throws. */
  function boomRouter(opts: { card?: (stage: HTMLElement, err: unknown) => Disposer; notFound?: Mount }) {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    window.history.replaceState(null, '', '/');
    const abortedSignals: string[] = [];
    const router = new Router({
      base: '/',
      stage,
      transitionMs: 0,
      routes: [
        { name: 'menu', pattern: '/', mount: screen('menu') },
        {
          name: 'boom',
          pattern: '/boom',
          mount: async (host, req) => {
            const half = document.createElement('section');
            half.dataset.screen = 'half-built';
            host.appendChild(half);
            req.signal.addEventListener('abort', () => abortedSignals.push('boom'));
            await Promise.resolve();
            throw new Error('boom');
          },
        },
      ],
      notFound: opts.notFound ?? screen('404'),
      ...(opts.card !== undefined ? { chunkFailed: opts.card } : {}),
    });
    made.push(router);
    return { router, stage, abortedSignals };
  }

  /** Runs `act` with console.error and unhandled rejections recorded, then lets the rejection queue drain. */
  async function watched(act: () => void | Promise<void>): Promise<{ errors: unknown[][]; unhandled: unknown[] }> {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    let errors: unknown[][];
    try {
      await act();
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.off('unhandledRejection', onUnhandled);
      errors = [...err.mock.calls]; // read before mockRestore(), which clears them
      err.mockRestore();
    }
    return { errors, unhandled };
  }
  const isBoom = (args: unknown[]): boolean => args.some((x) => x instanceof Error && x.message === 'boom');

  it('a link click to it shows the failure card, logs the error once, takes down what it built, and rejects nothing', async () => {
    const { router, stage, abortedSignals } = boomRouter({ card: chunkFailedCard('/') });
    await router.start();
    const off = interceptLinks(document, router);
    const a = document.createElement('a');
    a.href = '/boom';
    document.body.appendChild(a);
    const { errors, unhandled } = await watched(() => {
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    off();
    a.remove();
    expect(unhandled).toEqual([]);
    expect(stage.querySelector('.rl-boot-error')).not.toBeNull();
    expect(stage.querySelector('[data-screen="half-built"]')).toBeNull();
    expect(abortedSignals).toEqual(['boom']);
    expect(errors).toHaveLength(1);
    expect(isBoom(errors[0] ?? [])).toBe(true);
    expect(router.current()?.name).toBe('boom');
    expect(router.current()?.signal.aborted).toBe(false); // the card's own, fresh signal
    // the card is that route's screen: the next navigation takes it down like any other
    await router.navigate('/');
    expect(stage.querySelector('.rl-boot-error')).toBeNull();
    expect(stage.querySelectorAll('[data-screen]')).toHaveLength(1);
  });

  it('back/forward onto it (popstate) does the same', async () => {
    const { router, stage, abortedSignals } = boomRouter({ card: chunkFailedCard('/') });
    await router.start();
    const { errors, unhandled } = await watched(() => {
      window.history.pushState(null, '', '/boom');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(unhandled).toEqual([]);
    expect(stage.querySelector('.rl-boot-error')).not.toBeNull();
    expect(stage.querySelector('[data-screen="half-built"]')).toBeNull();
    expect(abortedSignals).toEqual(['boom']);
    expect(errors).toHaveLength(1);
    expect(isBoom(errors[0] ?? [])).toBe(true);
  });

  it('with no card configured it shows the not-found screen under a fresh signal, and navigate() resolves', async () => {
    const { router, stage } = boomRouter({});
    await router.start();
    const { errors, unhandled } = await watched(async () => {
      await expect(router.navigate('/boom')).resolves.toBeUndefined();
    });
    expect(unhandled).toEqual([]);
    expect(stage.querySelector('[data-screen="404"]')).not.toBeNull();
    expect(stage.querySelector('[data-screen="half-built"]')).toBeNull();
    expect(errors).toHaveLength(1);
    expect(router.current()?.name).toBe('404');
    expect(router.current()?.signal.aborted).toBe(false);
  });

  it('when the not-found screen throws too, both are logged and nothing rejects; the stage is left empty', async () => {
    const { router, stage } = boomRouter({
      notFound: () => {
        throw new Error('the 404 screen is broken too');
      },
    });
    await router.start();
    const { errors, unhandled } = await watched(async () => {
      await expect(router.navigate('/boom')).resolves.toBeUndefined();
    });
    expect(unhandled).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(stage.children).toHaveLength(0);
    expect(router.current()).toBeNull();
  });

  it('when the card throws, it is logged after the error and nothing rejects; the stage is left empty', async () => {
    const { router, stage } = boomRouter({
      card: () => {
        throw new Error('the card is broken too');
      },
    });
    await router.start();
    const { errors, unhandled } = await watched(async () => {
      await expect(router.navigate('/boom')).resolves.toBeUndefined();
    });
    expect(unhandled).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(isBoom(errors[0] ?? [])).toBe(true);
    expect(stage.children).toHaveLength(0);
    expect(router.current()).toBeNull();
  });

  it('a navigation that lands while the not-found screen is still mounting wins: that mount is aborted, and its later throw is quiet', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fallbackSignals: AbortSignal[] = [];
    const { router, stage } = boomRouter({
      notFound: async (_host, req) => {
        fallbackSignals.push(req.signal);
        await gate;
        throw new Error('the 404 screen gave up late');
      },
    });
    await router.start();
    const { errors, unhandled } = await watched(async () => {
      const slow = router.navigate('/boom');
      await new Promise((r) => setTimeout(r, 0)); // the boom mount has thrown; the fallback is waiting on the gate
      expect(fallbackSignals).toHaveLength(1);
      await router.navigate('/');
      release();
      await slow;
    });
    expect(unhandled).toEqual([]);
    expect(fallbackSignals[0]?.aborted).toBe(true);
    expect(errors).toHaveLength(1); // the boom, never the late throw
    expect(stage.querySelectorAll('[data-screen="menu"]')).toHaveLength(1);
    expect(router.current()?.name).toBe('menu');
  });

  it('a navigation that supersedes the failing mount wins quietly: no card, nothing logged', async () => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    window.history.replaceState(null, '', '/');
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const router = new Router({
      base: '/',
      stage,
      transitionMs: 0,
      routes: [
        { name: 'menu', pattern: '/', mount: screen('menu') },
        { name: 'boom', pattern: '/boom', mount: async () => { await gate; throw new Error('boom'); } },
      ],
      notFound: () => () => {},
      chunkFailed: chunkFailedCard('/'),
    });
    made.push(router);
    await router.start();
    const { errors, unhandled } = await watched(async () => {
      const slow = router.navigate('/boom');
      await router.navigate('/');
      release();
      await slow;
    });
    expect(unhandled).toEqual([]);
    expect(errors).toEqual([]);
    expect(stage.querySelector('.rl-boot-error')).toBeNull();
    expect(router.current()?.name).toBe('menu');
  });
});

// GH-2520: mountLocation awaits the leave transition and then, before this fix, made a controller, took `inflight` and
// called the route's mount with no look at `seq`. A link click overtaken inside those 200 ms by Back still mounted the
// first route afterwards, beside the winner, and took the winner's `inflight`, so a third navigation could not abort it.
describe('a navigation overtaken during its leave transition (GH-2520)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never calls its mount, and the overtaking screen is the one mounted', async () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    window.history.replaceState(null, '', '/');
    const mounts: string[] = [];
    const signals: Record<string, AbortSignal> = {};
    let releaseB: () => void = () => {};
    const gateB = new Promise<void>((r) => (releaseB = r));
    const screen = (name: string) => (host: HTMLElement, req: RouteRequest): Disposer => {
      mounts.push(name);
      signals[name] = req.signal;
      const el = document.createElement('section');
      el.dataset.screen = name;
      host.appendChild(el);
      return () => el.remove();
    };
    const router = new Router({
      base: '/',
      stage,
      transitionMs: 200,
      routes: [
        { name: 'menu', pattern: '/', mount: screen('menu') },
        { name: 'a', pattern: '/a', mount: screen('a') },
        {
          name: 'b',
          pattern: '/b',
          mount: async (host, req) => {
            const d = screen('b')(host, req);
            await gateB;
            return d;
          },
        },
      ],
      notFound: screen('404'),
    });
    try {
      await router.start();
      const toA = router.navigate('/a'); // animated: waits 200 ms after taking the menu down
      await vi.advanceTimersByTimeAsync(50);
      window.history.pushState(null, '', '/b');
      window.dispatchEvent(new PopStateEvent('popstate')); // not animated: B mounts at once and is still in flight
      await vi.advanceTimersByTimeAsync(200); // A's leave wait ends
      expect(mounts).toEqual(['menu', 'b']);
      releaseB();
      await vi.advanceTimersByTimeAsync(0);
      await toA;
      expect(stage.querySelectorAll('[data-screen]')).toHaveLength(1);
      expect(stage.querySelector('[data-screen="b"]')).not.toBeNull();
      expect(router.current()?.name).toBe('b');
      expect(signals['b']?.aborted).toBe(false);
    } finally {
      router.dispose();
      stage.remove();
    }
  });

  it('a third navigation while the overtaking mount is still in flight aborts it', async () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    window.history.replaceState(null, '', '/');
    const signals: Record<string, AbortSignal> = {};
    const mounts: string[] = [];
    const never = new Promise<void>(() => {});
    const screen = (name: string) => (host: HTMLElement, req: RouteRequest): Disposer => {
      mounts.push(name);
      signals[name] = req.signal;
      const el = document.createElement('section');
      el.dataset.screen = name;
      host.appendChild(el);
      return () => el.remove();
    };
    const router = new Router({
      base: '/',
      stage,
      transitionMs: 200,
      routes: [
        { name: 'menu', pattern: '/', mount: screen('menu') },
        { name: 'a', pattern: '/a', mount: screen('a') },
        {
          name: 'b',
          pattern: '/b',
          mount: async (host, req) => {
            const d = screen('b')(host, req);
            await never;
            return d;
          },
        },
        { name: 'c', pattern: '/c', mount: screen('c') },
      ],
      notFound: screen('404'),
    });
    try {
      await router.start();
      void router.navigate('/a');
      await vi.advanceTimersByTimeAsync(50);
      window.history.pushState(null, '', '/b');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await vi.advanceTimersByTimeAsync(200); // A's leave wait ends while B is still mounting
      expect(signals['b']?.aborted).toBe(false);
      window.history.pushState(null, '', '/c');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await vi.advanceTimersByTimeAsync(0);
      expect(signals['b']?.aborted).toBe(true);
      expect(mounts).not.toContain('a');
    } finally {
      router.dispose();
      stage.remove();
    }
  });

  it('the overtaken call leaves the leave class alone: a later animated navigation keeps its fade', async () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    window.history.replaceState(null, '', '/');
    const mounts: string[] = [];
    const screen = (name: string) => (host: HTMLElement): Disposer => {
      mounts.push(name);
      const el = document.createElement('section');
      el.dataset.screen = name;
      host.appendChild(el);
      return () => el.remove();
    };
    const router = new Router({
      base: '/',
      stage,
      transitionMs: 200,
      routes: [
        { name: 'menu', pattern: '/', mount: screen('menu') },
        { name: 'a', pattern: '/a', mount: screen('a') },
        { name: 'b', pattern: '/b', mount: screen('b') },
        { name: 'c', pattern: '/c', mount: screen('c') },
      ],
      notFound: screen('404'),
    });
    try {
      await router.start();
      void router.navigate('/a'); // t=0: animated, waits until t=200
      await vi.advanceTimersByTimeAsync(50);
      window.history.pushState(null, '', '/b');
      window.dispatchEvent(new PopStateEvent('popstate')); // t=50: B mounts at once
      await vi.advanceTimersByTimeAsync(10);
      const toC = router.navigate('/c'); // t=60: animated, fading out until t=260
      await vi.advanceTimersByTimeAsync(150); // t=210: A's wait has ended
      expect(stage.classList.contains('rl-stage--leave')).toBe(true);
      await vi.advanceTimersByTimeAsync(100); // t=310: C's wait has ended
      await toC;
      expect(stage.classList.contains('rl-stage--leave')).toBe(false);
      expect(mounts).toEqual(['menu', 'b', 'c']);
    } finally {
      router.dispose();
      stage.remove();
    }
  });
});
