// packages/app/src/shell/router.ts
/**
 * The shell's router: one persistent stage, one screen mounted at a time,
 * real paths under the Pages base, and a redirect for every pre-router
 * query URL so the tools and bookmarks that drive the app by `?sandbox=`,
 * `?mission=` and `?campaign` keep working for a release.
 *
 * Pure parts first (matchPath, stripBase, legacyRedirect) so the shapes are
 * testable without a DOM; the Router class below is the thin history layer.
 *
 * Three things a reader may get wrong:
 * - A mount may be async (a mission boots for seconds). A navigation that
 *   arrives while an earlier mount is still pending must WIN: the earlier
 *   mount's disposer is called the moment it resolves and its screen is
 *   never shown. `seq` is that guard, and `req.signal` lets a long mount
 *   stop early instead of finishing work nobody will see.
 * - The stage's own children are the only thing the router removes. Screens
 *   that mount chrome on document.body (the HUD does) remove it in their
 *   own disposer — that is the contract, not an oversight.
 * - `href()` is base-prefixed; `navigate()` accepts base-prefixed hrefs,
 *   base-relative paths and legacy query URLs alike, and normalises.
 */

import { closeOpenDialog } from '../ui/confirm';
import { ChunkLoadError } from './chunk';

export type Disposer = () => void;

export interface RouteRequest {
  name: string;
  params: Readonly<Record<string, string>>;
  query: URLSearchParams;
  /** Base-relative path, e.g. `/mission/x`. */
  path: string;
  /** Aborted when this route is left, including while its mount is pending. */
  signal: AbortSignal;
}

export type Mount = (stage: HTMLElement, req: RouteRequest) => Disposer | Promise<Disposer>;

export interface RouteDef {
  name: string;
  /** `/`, `/campaign`, `/mission/:id` — one `:param` per segment, no wildcards. */
  pattern: string;
  mount: Mount;
  /** False for a screen that owns its own focus for its whole life -- a
   *  battlefield, whose keys must reach the game rather than a control the
   *  router picked. Every other screen is focused on arrival (`arrivalFocus`). */
  focus?: boolean;
}

export interface RouterOptions {
  /** `import.meta.env.BASE_URL`: `/` in dev, `/<repo>/` on Pages. Always ends in `/`. */
  base: string;
  stage: HTMLElement;
  routes: readonly RouteDef[];
  notFound: Mount;
  /** Crossfade length; 0 in tests. Reduced motion is honoured by the CSS, not here. */
  transitionMs?: number;
  /** A route whose lazy chunk failed twice (`shell/chunk.ts`), or whose mount threw (GH-2490), would leave a blank stage.
   *  When this is given, the router mounts what it returns in the route's place, as that route's own screen: the next
   *  navigation disposes it like any other. `err` is the `ChunkLoadError`, or whatever the mount threw. Absent: the
   *  not-found screen stands in. An aborted or superseded mount asks for neither. */
  chunkFailed?: (stage: HTMLElement, err: unknown) => Disposer;
}

const DEFAULT_SANDBOX_MAP = 'beit_sahwan_outskirts';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Where focus goes when a screen arrives (KS-08, `docs/polish/keyboard-and-saves.md`):
 * on a RETURN (`cameFrom` given), the control that leads to where the player
 * just was -- the menu's "Brigade" after the brigade screen -- else the
 * screen's first control. Only a return asks for the match: going forward,
 * every screen has a link back to where it was opened from, and focusing that
 * would point the player at the way out. Null when there is nothing focusable. A control inside a `[hidden]`
 * subtree is skipped, as the browser's own tab order skips it.
 */
export function arrivalFocus(stage: HTMLElement, cameFrom: string | null, base: string): HTMLElement | null {
  const all = [...stage.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.closest('[hidden]') === null);
  if (cameFrom !== null) {
    const back = all.find((el) => el instanceof HTMLAnchorElement && stripBase(base, new URL(el.href, window.location.href).pathname) === cameFrom);
    if (back) return back;
  }
  return all[0] ?? null;
}

export function matchPath(pattern: string, path: string): Readonly<Record<string, string>> | null {
  const want = pattern.split('/').filter((s) => s.length > 0);
  const got = path.split('/').filter((s) => s.length > 0);
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const w = want[i];
    const g = got[i];
    if (w.startsWith(':')) {
      try {
        params[w.slice(1)] = decodeURIComponent(g);
      } catch {
        return null;
      }
    } else if (w !== g) {
      return null;
    }
  }
  return params;
}

export function stripBase(base: string, pathname: string): string {
  const b = base.endsWith('/') ? base.slice(0, -1) : base;
  if (b.length === 0) return pathname.length === 0 ? '/' : pathname;
  if (pathname === b) return '/';
  if (pathname.startsWith(`${b}/`)) return pathname.slice(b.length);
  return pathname;
}

/**
 * The pre-router URL contract, exactly as `main.ts` read it: `mission` beats
 * `sandbox` (the old guard checked mission first); a bare or empty `sandbox`
 * meant the default map; `sandboxes` (plural) was the picker. Every other key
 * — `renderer`, `fresh`, `tutorial`, the sandbox flags, `nosw` — rides along.
 */
export function legacyRedirect(search: string): { path: string; query: URLSearchParams } | null {
  const q = new URLSearchParams(search);
  const take = (k: string): string | null => {
    const v = q.get(k);
    q.delete(k);
    return v;
  };
  if (q.has('mission')) return { path: `/mission/${encodeURIComponent(take('mission') ?? '')}`, query: q };
  if (q.has('sandbox')) {
    const map = take('sandbox');
    return { path: `/free-play/${encodeURIComponent(map && map.length > 0 ? map : DEFAULT_SANDBOX_MAP)}`, query: q };
  }
  if (q.has('sandboxes')) {
    take('sandboxes');
    return { path: '/free-play', query: q };
  }
  if (q.has('campaign')) {
    take('campaign');
    return { path: '/campaign', query: q };
  }
  if (q.has('brigade')) {
    take('brigade');
    return { path: '/brigade', query: q };
  }
  return null;
}

/**
 * `URLSearchParams.toString()`, except that a value-less key renders BARE.
 *
 * `toString()` spells an empty value as `tunnel=`, and the sandbox flags are
 * value-less by design: `routes.sandbox()` writes `?tunnel&sur`, `sandboxHelp()`
 * prints `&sur`, CLAUDE.md's examples say `&sur`, and `readFlags` asks `has`.
 * Without this, clicking a picker link whose own `href` says `?tunnel&sur`
 * left `?tunnel=&sur=` in the address bar -- the same URL, in a second
 * spelling, which is exactly the drift `shell/links.ts` exists to prevent.
 *
 * Built per pair through `URLSearchParams` rather than `encodeURIComponent`
 * so a key or value with a `&`, `=` or space is escaped by the same rules
 * `toString()` would have used; only the trailing `=` of an empty value is
 * dropped. Both spellings parse back identically, so this changes what the
 * player SEES and nothing about what the app reads.
 */
function queryString(query: URLSearchParams): string {
  return [...query]
    .map(([k, v]) => {
      const pair = new URLSearchParams([[k, v]]).toString();
      return v === '' ? pair.slice(0, -1) : pair;
    })
    .join('&');
}

/**
 * Query keys an in-app navigation carries forward when the target does not name
 * them itself.
 *
 * Minor 12 (final review): `routes.*` hrefs carry no query, and `navigate` took
 * the href's query wholesale, so the FIRST click inside the app dropped
 * `?pseudo=1` and `?lang=` from the address bar. The catalogue is set once at
 * boot and stays put for the document's life, so the walk still worked and
 * nothing looked wrong -- until a reload, which came back in English and
 * undercut `main.ts`'s own claim that "a reload keeps carrying them". A
 * capture pass that reloads between shots is exactly the case this breaks.
 *
 * Only these, and only when the TARGET is silent: a link that names
 * `?lang=he` means it, and must not be overruled by the URL it was clicked
 * from. `fresh`, `renderer` and the sandbox flags are deliberately NOT here --
 * `fresh` is a one-shot landing instruction (`start({ drop })` strips it),
 * `renderer` persists per origin in `localStorage` instead, and a sandbox flag
 * belongs to one map's URL rather than to the session.
 */
export const STICKY_QUERY_KEYS = ['lang', 'pseudo', 'accounts', 'google'] as const;

interface Mounted {
  req: RouteRequest;
  dispose: Disposer;
  abort: AbortController;
}

export class Router {
  private readonly routes: RouteDef[];
  private readonly base: string;
  private readonly stage: HTMLElement;
  private readonly notFound: Mount;
  private readonly chunkFailed: RouterOptions['chunkFailed'];
  private readonly transitionMs: number;
  private mounted: Mounted | null = null;
  /** The paths mounted so far, minus every one returned from: what tells a
   *  return (KS-08's focus on the control you left from) from a step forward. */
  private readonly trail: string[] = [];
  /** The abort controller for a mount currently in flight (awaiting its `mount()` call), or null between navigations. */
  private inflight: AbortController | null = null;
  private seq = 0;
  private pending: Promise<void> = Promise.resolve();
  private readonly onPop = (): void => {
    // Dispatched immediately, exactly like navigate() below: a back/forward
    // that arrives while an earlier navigation is still mounting must be able
    // to preempt it right away rather than queue behind it.
    this.pending = this.mountLocation(false, null, true);
  };

  constructor(opts: RouterOptions) {
    this.routes = [...opts.routes];
    this.base = opts.base.endsWith('/') ? opts.base : `${opts.base}/`;
    this.stage = opts.stage;
    this.notFound = opts.notFound;
    this.chunkFailed = opts.chunkFailed;
    this.transitionMs = opts.transitionMs ?? 200;
  }

  register(route: RouteDef): void {
    this.routes.push(route);
  }

  current(): RouteRequest | null {
    return this.mounted?.req ?? null;
  }

  href(path: string, query?: URLSearchParams): string {
    const p = path.startsWith('/') ? path.slice(1) : path;
    const qs = query && [...query.keys()].length > 0 ? `?${queryString(query)}` : '';
    return `${this.base}${p}${qs}`;
  }

  /** Mounts the current location, redirecting a legacy query URL to its path first. */
  async start(opts: { drop?: readonly string[] } = {}): Promise<void> {
    window.addEventListener('popstate', this.onPop);
    const legacy = legacyRedirect(window.location.search);
    if (legacy) {
      for (const k of opts.drop ?? []) legacy.query.delete(k);
      window.history.replaceState(null, '', this.href(legacy.path, legacy.query));
    } else if (opts.drop && opts.drop.length > 0) {
      const q = new URLSearchParams(window.location.search);
      for (const k of opts.drop) q.delete(k);
      window.history.replaceState(null, '', this.href(stripBase(this.base, window.location.pathname), q));
    }
    // No arrival focus on the first load: the player has not touched the page
    // yet, and a script focus then would draw a ring on the menu at boot.
    await this.mountLocation(false, null, false);
  }

  /** Resolves once every navigation issued so far has settled. */
  idle(): Promise<void> {
    return this.pending;
  }

  /**
   * `reload` is what a followed LINK asks for: if the target is the route
   * already mounted, re-mount it in place (forced, replacing history) the way
   * a browser loads a page again when a link on it points at itself. Without
   * it a same-route navigation is a no-op, which is right for code that asks
   * "make sure we are here" and wrong for a player who clicked "try again"
   * (GH-285). A target that is NOT the current route ignores it entirely.
   */
  navigate(href: string, opts: { replace?: boolean; force?: boolean; reload?: boolean } = {}): Promise<void> {
    const url = new URL(href, window.location.href);
    const legacy = legacyRedirect(url.search);
    const path = legacy ? legacy.path : stripBase(this.base, url.pathname);
    const query = legacy ? legacy.query : new URLSearchParams(url.search);
    // Before `same` is computed, so a re-navigation to the location we are
    // already on still compares equal rather than looking like a change.
    const here = new URLSearchParams(window.location.search);
    for (const k of STICKY_QUERY_KEYS) {
      const v = here.get(k);
      if (v !== null && !query.has(k)) query.set(k, v);
    }
    const target = this.href(path, query);
    const same = this.mounted !== null && this.mounted.req.path === path && this.mounted.req.query.toString() === query.toString();
    if (same && opts.reload) opts = { ...opts, force: true, replace: true };
    if (same && !opts.force) return this.pending;
    if (opts.replace) window.history.replaceState(null, '', target);
    else window.history.pushState(null, '', target);
    // Dispatched immediately, not chained behind `this.pending`: a mount can be
    // async and slow (a mission boots for seconds), and a navigation that
    // arrives while an earlier one is still mounting must be able to win the
    // race right away rather than queue behind it. `mountLocation`'s `seq`
    // guard is what makes the loser's eventual resolution a no-op disposal.
    const p = this.mountLocation(true, opts.force ? path : null, true);
    this.pending = p;
    return p;
  }

  dispose(): void {
    window.removeEventListener('popstate', this.onPop);
    this.seq++;
    this.unmount();
  }

  private unmount(): void {
    // A confirm dialog is a screen's, but it is not a screen's CHILD: it mounts
    // on the stage (or on document.body) as a sibling, so `replaceChildren()`
    // below removes its node while its two `window` keydown listeners -- one of
    // them a capture-phase guard that swallows every game key -- stay
    // registered for the life of the page. The screen's own disposer cannot
    // close it because the screen never had a handle on it. This is C1 in the
    // final review, and it is created BY the router: before it, a confirm could
    // not be navigated away from without a page load. See
    // `ui/confirm.ts`'s `closeOpenDialog`.
    closeOpenDialog();
    // A mount still in flight (never reached `this.mounted`) is aborted here
    // too, not just the currently-mounted screen -- otherwise dispose() (which
    // calls this) or a navigation arriving mid-mount would leave that mount's
    // `req.signal` unaborted until it happens to resolve on its own.
    this.inflight?.abort();
    this.inflight = null;
    const m = this.mounted;
    this.mounted = null;
    if (!m) return;
    m.abort.abort();
    m.dispose();
    this.stage.replaceChildren();
  }

  private async mountLocation(animate: boolean, force: string | null, focus: boolean): Promise<void> {
    const path = stripBase(this.base, window.location.pathname);
    const query = new URLSearchParams(window.location.search);
    if (
      force === null &&
      this.mounted !== null &&
      this.mounted.req.path === path &&
      this.mounted.req.query.toString() === query.toString()
    ) {
      return;
    }
    const seq = ++this.seq;
    let def: RouteDef | null = null;
    let params: Readonly<Record<string, string>> = {};
    for (const r of this.routes) {
      const p = matchPath(r.pattern, path);
      if (p) {
        def = r;
        params = p;
        break;
      }
    }
    // Unmount happens synchronously, right after claiming `seq`, with no
    // `await` in between: that atomicity is what lets a second, overlapping
    // navigate() call see the correct (already-cleared) `this.mounted` the
    // moment it runs, rather than racing this one to decide who tears the
    // old screen down. The leave animation is cosmetic and comes after --
    // and since an interrupted earlier call may still be mid-fade, every
    // call clears any leftover leave class unconditionally right here. That
    // makes the earlier call's own (guarded, below) removal a harmless
    // no-op instead of the winner inheriting someone else's faded-out stage.
    const hadPrevious = this.mounted !== null;
    const cameFrom = this.mounted?.req.path ?? null;
    this.unmount();
    this.stage.classList.remove('rl-stage--leave');
    if (animate && hadPrevious && this.transitionMs > 0) {
      this.stage.classList.add('rl-stage--leave');
      await new Promise((r) => setTimeout(r, this.transitionMs));
      // A newer navigation may have taken over while this one was waiting. It
      // owns the stage, its class list and `inflight` now, so this call leaves
      // before it makes a controller or calls a mount (GH-2520): mounting here
      // put a second screen beside the winner and took the winner's `inflight`.
      if (seq !== this.seq) return;
      this.stage.classList.remove('rl-stage--leave');
    }
    let abort = new AbortController();
    this.inflight = abort;
    let req: RouteRequest = { name: def?.name ?? '404', params, query, path, signal: abort.signal };
    const mount = def?.mount ?? this.notFound;
    let dispose: Disposer;
    try {
      dispose = await mount(this.stage, req);
    } catch (err) {
      if (this.inflight === abort) this.inflight = null;
      if (abort.signal.aborted || seq !== this.seq) return;
      const failed = await this.mountFailure(err, req, abort, seq);
      if (failed === null) return;
      ({ req, dispose, abort } = failed);
    }
    if (this.inflight === abort) this.inflight = null;
    if (seq !== this.seq) {
      abort.abort();
      dispose();
      return;
    }
    this.mounted = { req, dispose, abort };
    // KS-08: a soft navigation used to leave focus on <body> (the control
    // that had it went with the old screen), so the next Tab started wherever
    // the browser's starting point happened to be. A screen that placed focus
    // itself keeps it; a route that owns its focus (`focus: false`) is left
    // alone. Never scrolls (the PA-13 lesson).
    const returning = this.trail.length >= 2 && this.trail[this.trail.length - 2] === path && this.trail[this.trail.length - 1] === cameFrom;
    if (returning) this.trail.pop();
    else if (this.trail[this.trail.length - 1] !== path) this.trail.push(path);
    if (this.trail.length > 32) this.trail.shift();
    if (focus && def?.focus !== false) {
      const active = document.activeElement;
      if (active === null || active === document.body || !active.isConnected) {
        arrivalFocus(this.stage, returning ? cameFrom : null, this.base)?.focus({ preventScroll: true });
      }
    }
    if (animate && this.transitionMs > 0) {
      this.stage.classList.add('rl-stage--enter');
      // Unconditional, unlike the leave removal above: `classList.add` on an
      // already-present class does not retrigger its CSS animation, so if
      // this call went stale before its own timer fired, leaving the class
      // stuck would silently break the next navigation's enter animation.
      // There is no "winner inherits it at the wrong opacity" risk here the
      // way there is for leave, since entering is additive, not exclusive.
      setTimeout(() => this.stage.classList.remove('rl-stage--enter'), this.transitionMs);
    }
  }

  /**
   * GH-2490: a mount that threw, and was neither aborted nor superseded. A bug in a screen's builder used to be rethrown
   * here, after `unmount()` had already emptied the stage, and neither caller (the popstate handler, `interceptLinks`)
   * catches: a blank stage and an unhandled rejection. Instead:
   *   - it is logged (a chunk failure that goes to the card is logged by the card, with the load's own reason);
   *   - whatever the screen put up before it threw is taken down, the disposer contract's half the router can reach: its
   *     `req.signal` is aborted (teardowns hung on it run) and the stage's children are removed. Anything else it made it
   *     had no disposer to hand back for, exactly as before;
   *   - the failure card (`chunkFailed`) is mounted as this route's screen under a fresh signal, or, with none configured,
   *     the not-found screen. If that throws too, it is logged, the stage is emptied again and nothing is mounted. A
   *     not-found screen that is still mounting when a newer navigation lands is aborted by it (`inflight`) and leaves
   *     quietly, whatever it does after.
   * Returns the screen to register, or null when there is none (the caller then returns quietly).
   */
  private async mountFailure(
    err: unknown,
    req: RouteRequest,
    abort: AbortController,
    seq: number,
  ): Promise<{ req: RouteRequest; dispose: Disposer; abort: AbortController } | null> {
    if (!(err instanceof ChunkLoadError) || this.chunkFailed === undefined) console.error(`route "${req.name}" failed to mount:`, err);
    abort.abort();
    this.stage.replaceChildren();
    const next = new AbortController();
    if (this.chunkFailed !== undefined) {
      try {
        return { req: { ...req, signal: next.signal }, dispose: this.chunkFailed(this.stage, err), abort: next };
      } catch (again) {
        console.error('the failure card failed to mount too:', again);
        this.stage.replaceChildren();
        return null;
      }
    }
    this.inflight = next;
    const fallback: RouteRequest = { ...req, name: '404', signal: next.signal };
    try {
      return { req: fallback, dispose: await this.notFound(this.stage, fallback), abort: next };
    } catch (again) {
      if (this.inflight === next) this.inflight = null;
      if (next.signal.aborted || seq !== this.seq) return null;
      console.error('the not-found screen failed to mount too:', again);
      next.abort();
      this.stage.replaceChildren();
      return null;
    }
  }
}

/** Paths the Worker answers itself, not the SPA: a click on one must be a real page load (GH-1075 A1, /privacy). */
export const WORKER_PAGE_PATHS: readonly string[] = ['/privacy'];

/**
 * Same-origin anchors become navigations. A modifier click, a middle click,
 * `target`, `download` or a foreign origin is left to the browser — a player
 * who wants the campaign in a new tab gets one.
 */
export function interceptLinks(root: HTMLElement | Document, router: Router): Disposer {
  const onClick = (ev: Event): void => {
    if (!(ev instanceof MouseEvent)) return;
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const a = target.closest('a[href]');
    if (!(a instanceof HTMLAnchorElement)) return;
    if (a.target.length > 0 || a.hasAttribute('download')) return;
    const url = new URL(a.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (WORKER_PAGE_PATHS.includes(url.pathname)) return;
    ev.preventDefault();
    // `reload`: taking the click over must not change what it does. A browser
    // follows a link to the page it is on by loading that page again, and the
    // end screen's "try again" relies on exactly that (GH-285).
    void router.navigate(url.pathname + url.search, { reload: true });
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}
