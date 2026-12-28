// packages/app/src/shell/links.ts
/**
 * Every href the shell writes, in one place. Screens import `routes` and never
 * spell a path; the router (`shell/router.ts`) strips the base back off.
 *
 * `import.meta.env.BASE_URL` is `/` in dev and tests and `/<repo>/` on Pages,
 * always with a trailing slash -- so a `routes.*()` href works for a HARD
 * navigation (an anchor the player middle-clicks, or one the browser follows
 * because `interceptLinks` stood aside) as well as for a soft one.
 *
 * Two spellings are deliberate and neither is cosmetic. A mission's options
 * are ordinary `=1` query values, because `main.ts` reads them with
 * `params.get(...) !== null`. A sandbox's flags are BARE (`?tunnel&sur`),
 * because `readFlags` tests `params.has` and that is how they are typed by
 * hand -- `URLSearchParams.toString()` renders an appended empty value as
 * `tunnel=`, which parses the same but is not the spelling `sandbox-help.ts`
 * prints or the one a player copies out of the URL bar, so `flagQuery` joins
 * the names itself.
 */
import { SANDBOX_FLAGS, type SandboxFlagName, type SandboxSide } from '../sandbox-help';
import { STICKY_QUERY_KEYS } from './router';

const BASE: string = import.meta.env.BASE_URL;

/** GH-2250: the Find an opponent screen's path, the route table's pattern and `routes.versusPublic()`'s, spelled once. */
export const VERSUS_PUBLIC_PATH = '/versus/public';

function href(path: string, query?: URLSearchParams): string {
  const qs = query && [...query.keys()].length > 0 ? `?${query.toString()}` : '';
  return `${BASE}${path.startsWith('/') ? path.slice(1) : path}${qs}`;
}

/** Bare flags (`?tunnel&sur`), never `=1` -- `readFlags` tests presence.
 *  Iterates `SANDBOX_FLAGS` rather than the caller's object, so the order is
 *  the table's and one pick has exactly one URL.
 *
 *  GH-1381: a Sarim pick ends with `side=sarim` (a value, after the flags) and
 *  carries no `kdfOnly` flag, which that side drops (`sideFlags`); the KDF, the
 *  default, writes no `side` at all, so every KDF link is the one it always was. */
function flagQuery(on: Partial<Record<SandboxFlagName, boolean>> | undefined, side: SandboxSide = 'kdf', doctrine: string | null = null): string {
  const names = on ? SANDBOX_FLAGS.filter((f) => on[f.name] === true && !(side === 'sarim' && f.kdfOnly === true)).map((f) => f.name) : [];
  // GH-3305: a doctrine is a KDF pick, so the Sarim side's link never carries one.
  const parts = side === 'sarim' ? [...names, 'side=sarim'] : doctrine === null ? names : [...names, `doctrine=${encodeURIComponent(doctrine)}`];
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export const routes = {
  menu: (): string => href('/'),
  campaign: (): string => href('/campaign'),
  brigade: (): string => href('/brigade'),
  freePlay: (): string => href('/free-play'),
  sandbox: (map: string, on?: Partial<Record<SandboxFlagName, boolean>>, side?: SandboxSide, doctrine?: string | null): string =>
    `${href(`/free-play/${encodeURIComponent(map)}`)}${flagQuery(on, side, doctrine)}`,
  mission: (id: string, opts: { tutorial?: boolean; fresh?: boolean; resume?: boolean } = {}): string => {
    const q = new URLSearchParams();
    if (opts.resume) q.set('resume', '1');
    if (opts.tutorial) q.set('tutorial', '1');
    if (opts.fresh) q.set('fresh', '1');
    return href(`/mission/${encodeURIComponent(id)}`, q);
  },
  // Not routed yet -- Phase 1's later tasks mount these. They are spelled here
  // now so that when they arrive there is nowhere else for the path to be
  // written down.
  profile: (): string => href('/profile'),
  // The privacy page is served by the Worker, not the SPA: a hard navigation.
  privacy: (): string => href('/privacy'),
  settings: (): string => href('/settings'),
  credits: (): string => href('/credits'),
  saves: (): string => href('/saves'),
  // Play with a friend (N1b): the host-or-join screen, and one room's lobby.
  versus: (): string => href('/versus'),
  // GH-2058: the offline skirmish against the computer, from the main menu. GH-2250: `pick` preselects a map and the side the
  // player plays (the Find an opponent screen's "Play the computer"); absent, the screen opens with nothing picked.
  skirmish: (pick: { map?: string; side?: 'kdf' | 'sarim' } = {}): string => {
    const q = new URLSearchParams();
    if (pick.map !== undefined) q.set('map', pick.map);
    if (pick.side !== undefined) q.set('side', pick.side);
    return href('/skirmish', q);
  },
  // GH-2250 (casual queue design §5.1): Find an opponent. Registered before `/versus/:code`; `PUBLIC` can never be a room code
  // (the code alphabet has no `I`). `VERSUS_PUBLIC_PATH` is the route table's pattern, so the path is written here only.
  versusPublic: (): string => href(VERSUS_PUBLIC_PATH),
  versusRoom: (code: string): string => href(`/versus/${encodeURIComponent(code)}`),
  // GH-954 W1: the arena watch screen. DEV only: `main.ts` registers the route under `import.meta.env.DEV`, so in
  // a production build this returns the menu and the path is not in the bundle (`import.meta.env.DEV` is
  // `false` there, so the branch is dead code). `pnpm arena --watch` prints the same path with the run's key in
  // the fragment, which an href here never carries.
  arenaWatch: (): string => (import.meta.env.DEV ? href('/arena/watch') : href('/')),
  // GH-954 W2: the arena setup screen, DEV only on the same terms as `arenaWatch` (the menu in a production build).
  arenaSetup: (): string => (import.meta.env.DEV ? href('/arena') : href('/')),
  // GH-954 W3: the arena results list and the replay of one recorded game (`file` is a name from that list, which the
  // server checks again). DEV only, on the same terms: in a production build both are the menu.
  arenaResults: (): string => (import.meta.env.DEV ? href('/arena/results') : href('/')),
  // GH-2062: the replay viewer. A finished versus match plays back from its command log; reached from the match's end panel, and
  // from a recording file the player opens there. Not dev-only: it is the one screen of its kind a player can reach.
  replay: (): string => href('/replay'),
  arenaReplay: (file: string): string => (import.meta.env.DEV ? href('/arena/replay', new URLSearchParams({ game: file })) : href('/')),
} as const;

/**
 * The menu href for a HARD reload (GH-1075 A2): `routes.menu()` plus the sticky keys copied from `search` (the current
 * `location.search`). A router navigation carries them itself; a `location.assign` does not, and a reload that loses
 * `?accounts` lands a signed-in dev-server device on the guest store (on a real host accounts are on without it).
 */
export function reloadMenuHref(search: string): string {
  const here = new URLSearchParams(search);
  const keep = new URLSearchParams();
  for (const k of STICKY_QUERY_KEYS) {
    const v = here.get(k);
    if (v !== null) keep.set(k, v);
  }
  const base = routes.menu();
  return [...keep.keys()].length > 0 ? `${base}?${keep.toString()}` : base;
}
