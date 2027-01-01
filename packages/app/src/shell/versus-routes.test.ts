// @vitest-environment jsdom
//
// GH-2250: `/versus/public` is the queue screen, never a lobby for a room called PUBLIC, and it exists only with accounts on and the
// server's queue open. A real `Router` over the very list `main.ts` spreads into its table; the screens are stand-ins that record
// what was mounted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from './router';
import { askSearch, takeSearchAsk } from '../net/search-ask';
import { versusRoutes, type VersusRouteDeps } from './versus-routes';
import type { VersusDeps } from '../ui/versus';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

function harness(over: Partial<VersusRouteDeps> = {}) {
  const mounted: string[] = [];
  const searchNow: (boolean | undefined)[] = [];
  const navigated: string[] = [];
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const d: VersusRouteDeps = {
    accountsOn: true,
    queueOpen: async () => true,
    navigate: (href) => void navigated.push(href),
    loadVersus: async () => ({
      showVersusRoom: (host: HTMLElement, code: string) => {
        mounted.push(`lobby:${code}`);
        host.appendChild(document.createElement('p'));
        return () => {};
      },
      openPublicRoom: async () => {},
    }),
    loadVersusPublic: async () => ({
      showVersusPublic: (host: HTMLElement, deps: { searchNow?: boolean }) => {
        mounted.push('queue');
        searchNow.push(deps.searchNow);
        host.appendChild(document.createElement('p'));
        return () => {};
      },
    }),
    versusDeps: {} as VersusDeps,
    publicDeps: () => ({}) as ReturnType<VersusRouteDeps['publicDeps']>,
    ...over,
  };
  const router = new Router({ base: '/', stage, routes: versusRoutes(d), notFound: () => () => {}, transitionMs: 0 });
  return { router, mounted, navigated, stage, searchNow };
}

afterEach(() => {
  takeSearchAsk();
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
});

describe('route order (the PM design §4, P1 "Route order")', () => {
  it('/versus/public mounts the queue screen, not a lobby', async () => {
    const h = harness();
    await h.router.navigate('/versus/public');
    await settle();
    expect(h.mounted).toEqual(['queue']);
  });

  it('a room code still mounts its lobby', async () => {
    const h = harness();
    await h.router.navigate('/versus/abcdef');
    await settle();
    expect(h.mounted).toEqual(['lobby:ABCDEF']);
  });
});

describe('Find another opponent: one visit searches at once', () => {
  it('the ask reaches the screen once; the next visit draws Set up', async () => {
    const h = harness();
    askSearch();
    await h.router.navigate('/versus/public');
    await settle();
    await h.router.navigate('/versus/abcdef');
    await settle();
    await h.router.navigate('/versus/public');
    await settle();
    expect(h.searchNow).toEqual([true, false]);
  });

  it('an ask that met a closed queue is spent: it starts no search later', async () => {
    let open = false;
    const h = harness({ queueOpen: async () => open });
    askSearch();
    await h.router.navigate('/versus/public');
    await settle();
    expect(h.mounted).toEqual([]);
    open = true;
    await h.router.navigate('/versus/abcdef');
    await settle();
    await h.router.navigate('/versus/public');
    await settle();
    expect(h.searchNow).toEqual([false]);
  });
});

describe('availability (the factory manager\'s ruling: GET /api/account/open\'s queue)', () => {
  const cases: [string, Partial<VersusRouteDeps>][] = [
    ['the queue is closed (queue: false)', { queueOpen: async () => false }],
    ['the read fails', { queueOpen: () => Promise.reject(new Error('offline')) }],
    ['accounts are off (dev, CI, ?fresh)', { accountsOn: false }],
  ];
  it.each(cases)('%s: /versus/public mounts nothing and leaves softly for /versus', async (_name, over) => {
    const ask = vi.fn(over.queueOpen ?? (async () => true));
    const h = harness({ ...over, queueOpen: ask });
    await h.router.navigate('/versus/public');
    await settle();
    expect(h.mounted).toEqual([]);
    expect(h.stage.childElementCount).toBe(0);
    expect(h.navigated).toEqual(['/versus']);
    // With accounts off the server is never asked.
    if (over.accountsOn === false) expect(ask).not.toHaveBeenCalled();
  });
});
