// packages/app/src/shell/versus-routes.ts
/**
 * GH-2250 (casual queue design §5.1, the PM design §4): the two `/versus/...` routes, in the ORDER they must be registered.
 * `/versus/public` comes first: `/versus/:code` would otherwise take `public` as a room code and mount a lobby. (`PUBLIC` can never
 * be minted as a code, because the code alphabet has no `I`, but the router matches patterns, not alphabets.) `main.ts` spreads
 * this list into its route table; `versus-routes.test.ts` mounts `/versus/public` through a real `Router` over it.
 *
 * Find an opponent exists only with accounts on AND the server's queue open (the account server's `GET open` answer, its `queue` (`AccountClient.queue()`)). Otherwise the path
 * leaves softly for `/versus`, as `/profile` leaves with accounts off: nothing is mounted, no socket opened, no error drawn.
 */
import type { VersusDeps } from '../ui/versus';
import type { VersusPublicDeps } from '../ui/versus-public';
import { takeSearchAsk } from '../net/search-ask';
import { routes, VERSUS_PUBLIC_PATH } from './links';
import type { RouteDef } from './router';

export interface VersusRouteDeps {
  /** `accountsEnabled(query)`: off under `?fresh` and in dev/CI without `?accounts`. */
  accountsOn: boolean;
  /** The queue's availability (`AccountClient.queue()`); a rejection is false. Asked at each mount of `/versus/public`. */
  queueOpen: () => Promise<boolean>;
  navigate: (href: string, opts?: { replace?: boolean }) => void;
  loadVersus: () => Promise<Pick<typeof import('../ui/versus'), 'showVersusRoom' | 'openPublicRoom'>>;
  loadVersusPublic: () => Promise<Pick<typeof import('../ui/versus-public'), 'showVersusPublic'>>;
  versusDeps: VersusDeps;
  /** The queue screen's deps, less `enterRoom`, which is the lobby's own hand-over (`openPublicRoom`), and `searchNow`, the route's. */
  publicDeps: () => Omit<VersusPublicDeps, 'enterRoom' | 'searchNow'>;
}

export function versusRoutes(d: VersusRouteDeps): RouteDef[] {
  return [
    {
      name: 'versus-public',
      pattern: VERSUS_PUBLIC_PATH,
      mount: async (host, req) => {
        const searchNow = takeSearchAsk();
        const open = d.accountsOn ? await d.queueOpen().catch(() => false) : false;
        if (open !== true) {
          // Not offered: this screen does not exist. Leave softly once the router has finished mounting.
          if (!req.signal.aborted) queueMicrotask(() => d.navigate(routes.versus(), { replace: true }));
          return () => {};
        }
        const [{ showVersusPublic }, { openPublicRoom }] = await Promise.all([d.loadVersusPublic(), d.loadVersus()]);
        return showVersusPublic(host, { ...d.publicDeps(), searchNow, enterRoom: (m, signal) => openPublicRoom(m, d.versusDeps, signal) });
      },
    },
    // Room codes are upper case; a link typed in lower case is the same room.
    { name: 'versus-room', pattern: '/versus/:code', mount: (host, req) => d.loadVersus().then(({ showVersusRoom }) => showVersusRoom(host, req.params.code.toUpperCase(), d.versusDeps)) },
  ];
}
