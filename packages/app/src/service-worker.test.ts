// GH-2352: the page half of the service worker. `?nosw` is the recovery path a stuck player is told to type, so it
// must never throw and must purge only this game's own caches; registration happens in a production build only, and
// a refused registration costs a console warning, never a rejection.
//
// The spec runs under Node, whose `navigator` has no `serviceWorker` and whose globalThis has no `caches`; every case
// installs its own stubs (jsdom's differ by Node version, CLAUDE.md) and `vi.unstubAllGlobals()` puts the real ones
// back. Oracles are literal cache names and call counts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker, serviceWorkerDisabled, unregisterServiceWorker } from './service-worker';

interface FakeRegistration {
  unregister: ReturnType<typeof vi.fn>;
}

function registration(): FakeRegistration {
  return { unregister: vi.fn(async () => true) };
}

/** A `navigator` whose `serviceWorker` hands back `regs` (or rejects with `fail`) and records `register` calls. */
function stubServiceWorker(regs: FakeRegistration[], opts: { getFails?: boolean; registerFails?: boolean } = {}) {
  const sw = {
    getRegistrations: vi.fn(async () => {
      if (opts.getFails === true) throw new Error('SecurityError: getRegistrations refused');
      return regs;
    }),
    register: vi.fn(async () => {
      if (opts.registerFails === true) throw new Error('SecurityError: register refused');
      return {};
    }),
  };
  vi.stubGlobal('navigator', { serviceWorker: sw });
  return sw;
}

/** A `caches` holding `names`; `left()` reads back what survived. */
function stubCaches(names: string[]) {
  const held = new Set(names);
  const store = {
    keys: vi.fn(async () => [...held]),
    delete: vi.fn(async (name: string) => held.delete(name)),
  };
  vi.stubGlobal('caches', store);
  return { store, left: (): string[] => [...held].sort() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('serviceWorkerDisabled (GH-2352)', () => {
  it('is true for ?nosw, alone or after another parameter', () => {
    expect(serviceWorkerDisabled('?nosw')).toBe(true);
    expect(serviceWorkerDisabled('?a=1&nosw')).toBe(true);
  });

  it('is false for an empty search and for a longer name that starts with nosw', () => {
    expect(serviceWorkerDisabled('')).toBe(false);
    expect(serviceWorkerDisabled('?noswx')).toBe(false);
  });
});

describe('unregisterServiceWorker (GH-2352)', () => {
  it('unregisters every registration and deletes only the lions- caches', async () => {
    const regs = [registration(), registration(), registration()];
    stubServiceWorker(regs);
    const { store, left } = stubCaches(['lions-1.4.0', 'lions-1.3.2', 'workbox-precache-v2', 'other-lions-app', 'Lions-upper']);

    await unregisterServiceWorker();

    for (const r of regs) expect(r.unregister).toHaveBeenCalledTimes(1);
    expect(left()).toEqual(['Lions-upper', 'other-lions-app', 'workbox-precache-v2']);
    expect(store.delete).toHaveBeenCalledTimes(2);
  });

  it('resolves, and warns, when getRegistrations rejects', async () => {
    stubServiceWorker([registration()], { getFails: true });
    stubCaches(['lions-1.4.0']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(unregisterServiceWorker()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('resolves and still purges the lions- caches when navigator has no serviceWorker', async () => {
    vi.stubGlobal('navigator', {});
    const { left } = stubCaches(['lions-1.4.0', 'someone-else']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(unregisterServiceWorker()).resolves.toBeUndefined();
    expect(left()).toEqual(['someone-else']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('resolves when there is neither a serviceWorker nor a caches global', async () => {
    vi.stubGlobal('navigator', {});
    // Node has no `caches`; this case leans on that rather than deleting a global.
    expect('caches' in globalThis).toBe(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(unregisterServiceWorker()).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('registerServiceWorker (GH-2352)', () => {
  it('with ?nosw unregisters and purges, and never calls register, even in a production build', async () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('__APP_BUILD__', 'test-build');
    const reg = registration();
    const sw = stubServiceWorker([reg]);
    const { left } = stubCaches(['lions-1.4.0']);
    vi.spyOn(console, 'info').mockImplementation(() => {});

    await registerServiceWorker('/', '?a=1&nosw');

    expect(reg.unregister).toHaveBeenCalledTimes(1);
    expect(left()).toEqual([]);
    expect(sw.register).not.toHaveBeenCalled();
  });

  it('in a non-production build never calls register', async () => {
    vi.stubEnv('PROD', false);
    vi.stubGlobal('__APP_BUILD__', 'test-build');
    const reg = registration();
    const sw = stubServiceWorker([reg]);

    await registerServiceWorker('/', '');

    expect(sw.register).not.toHaveBeenCalled();
    expect(reg.unregister).not.toHaveBeenCalled();
  });

  it('in a production build registers the versioned worker on the base scope', async () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('__APP_BUILD__', 'test-build');
    const sw = stubServiceWorker([]);

    await registerServiceWorker('/game/', '');

    expect(sw.register).toHaveBeenCalledTimes(1);
    expect(sw.register).toHaveBeenCalledWith('/game/sw.js?v=test-build', { scope: '/game/' });
  });

  it('in a production build with no serviceWorker, resolves without trying and without a warning', async () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('__APP_BUILD__', 'test-build');
    vi.stubGlobal('navigator', {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(registerServiceWorker('/', '')).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('when register rejects, resolves and warns once', async () => {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('__APP_BUILD__', 'test-build');
    const sw = stubServiceWorker([], { registerFails: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(registerServiceWorker('/', '')).resolves.toBeUndefined();
    expect(sw.register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
