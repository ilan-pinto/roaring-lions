// packages/app/src/shell/links.test.ts
//
// The one table every href in the shell comes from. These assertions are the
// spelling contract: `router.ts`'s `matchPath` patterns and these strings are
// the two halves of one URL, and nothing else in the app is allowed to write a
// path. The round-trip test at the bottom is the one that matters -- a href
// this table builds that `legacyRedirect`/`stripBase`/`matchPath` disagree
// with is a link that looks right and lands nowhere.
import { describe, expect, it } from 'vitest';
import { reloadMenuHref, routes } from './links';
import { matchPath, STICKY_QUERY_KEYS, stripBase } from './router';
import { readFlags, sandboxSideOf, unknownParams } from '../sandbox-help';

describe('routes', () => {
  it('spells every route once, under the base', () => {
    expect(routes.menu()).toBe('/');
    expect(routes.campaign()).toBe('/campaign');
    expect(routes.brigade()).toBe('/brigade');
    expect(routes.freePlay()).toBe('/free-play');
    expect(routes.settings()).toBe('/settings');
    expect(routes.credits()).toBe('/credits');
    expect(routes.saves()).toBe('/saves');
    expect(routes.versus()).toBe('/versus');
  });

  it('GH-2250: spells Find an opponent, and a skirmish with a preselected map and side', () => {
    expect(routes.versusPublic()).toBe('/versus/public');
    expect(matchPath('/versus/public', stripBase('/', new URL(routes.versusPublic(), 'http://x').pathname))).toEqual({});
    expect(routes.skirmish()).toBe('/skirmish');
    expect(routes.skirmish({ map: 'tel_marum', side: 'sarim' })).toBe('/skirmish?map=tel_marum&side=sarim');
    expect(routes.skirmish({ map: 'milh_flats' })).toBe('/skirmish?map=milh_flats');
  });

  it('spells a versus room by its code, and the router reads the code back', () => {
    expect(routes.versusRoom('ABCDEF')).toBe('/versus/ABCDEF');
    // A pasted code is the player's: a slash in it must not become a path.
    expect(routes.versusRoom('AB/CD')).toBe('/versus/AB%2FCD');
    const url = new URL(routes.versusRoom('AB/CD'), 'http://x');
    expect(matchPath('/versus/:code', stripBase('/', url.pathname))).toEqual({ code: 'AB/CD' });
  });

  it('encodes a mission id and carries the tutorial replay flag', () => {
    expect(routes.mission('beit_sahwan_1_recon')).toBe('/mission/beit_sahwan_1_recon');
    expect(routes.mission('a b')).toBe('/mission/a%20b');
    expect(routes.mission('x', { tutorial: true })).toBe('/mission/x?tutorial=1');
  });

  it('carries the fresh flag, and both flags together, in a stable order', () => {
    expect(routes.mission('x', { fresh: true })).toBe('/mission/x?fresh=1');
    expect(routes.mission('x', { tutorial: true, fresh: true })).toBe('/mission/x?tutorial=1&fresh=1');
    // An explicitly-false option is absent, not `=0`: `readFlags`-style
    // presence tests read `=0` as on, and `main.ts` reads `tutorial` with
    // `!== null`.
    expect(routes.mission('x', { tutorial: false, fresh: false })).toBe('/mission/x');
  });

  it('builds a sandbox href with bare flags in table order, like sandboxUrl did', () => {
    expect(routes.sandbox('tel_marum')).toBe('/free-play/tel_marum');
    expect(routes.sandbox('tel_marum', { sur: true, tunnel: true })).toBe('/free-play/tel_marum?tunnel&sur');
    // Table order, not call order -- `SANDBOX_FLAGS` declares roe before
    // tunnel before sur, and a picker that reordered them per click would
    // produce two different URLs for one pick.
    expect(routes.sandbox('tel_marum', { sur: true, roe: true })).toBe('/free-play/tel_marum?roe&sur');
    expect(routes.sandbox('tel_marum', { sur: false })).toBe('/free-play/tel_marum');
  });

  it('GH-1381: a Sarim pick ends with side=sarim and carries no KDF-only flag; the KDF writes no side at all', () => {
    expect(routes.sandbox('tel_marum', { civ: true, roe: true }, 'kdf')).toBe(routes.sandbox('tel_marum', { civ: true, roe: true }));
    expect(routes.sandbox('tel_marum', { civ: true, roe: true }, 'kdf')).toBe('/free-play/tel_marum?roe&civ');
    expect(routes.sandbox('tel_marum', undefined, 'sarim')).toBe('/free-play/tel_marum?side=sarim');
    expect(routes.sandbox('tel_marum', { civ: true, tunnel: true, kit: true, works: true, sur: true, roe: true }, 'sarim')).toBe(
      '/free-play/tel_marum?roe&civ&side=sarim',
    );
    // And it parses back: the router's map, the side, and only the flags the link kept.
    const url = new URL(routes.sandbox('wadi_tarfan', { ditch: true, tunnel: true }, 'sarim'), 'http://localhost:5173');
    expect(matchPath('/free-play/:map', stripBase('/', url.pathname))).toEqual({ map: 'wadi_tarfan' });
    expect(sandboxSideOf(url.searchParams, true)).toEqual({ value: 'sarim' });
    expect(Object.entries(readFlags(url.searchParams)).filter(([, on]) => on).map(([k]) => k)).toEqual(['ditch']);
    expect(unknownParams(url.searchParams)).toEqual([]);
  });

  it('round-trips through the router and the flag parser it was built for', () => {
    // Not "it looks like a URL": the href has to survive the same three
    // readers the running app puts it through.
    const href = routes.sandbox('wadi_halam_basin', { roe: true, kit: true });
    const url = new URL(href, 'http://localhost:5173');
    expect(matchPath('/free-play/:map', stripBase('/', url.pathname))).toEqual({
      map: 'wadi_halam_basin',
    });
    expect(readFlags(url.searchParams)).toEqual({
      roe: true,
      tunnel: false,
      sur: false,
      civ: false,
      ditch: false,
      decals: false,
      rubble: false,
      ragdoll: false,
      kit: true,
      works: false,
      soft: false,
      gate: false,
    });
    expect(unknownParams(url.searchParams)).toEqual([]);

    const mission = new URL(routes.mission('beit_sahwan_0_tutorial', { tutorial: true }), 'http://x');
    expect(matchPath('/mission/:id', stripBase('/', mission.pathname))).toEqual({
      id: 'beit_sahwan_0_tutorial',
    });
    expect(unknownParams(mission.searchParams)).toEqual([]);
  });
});

describe('reloadMenuHref (GH-1075 A2: a hard reload keeps the sticky keys)', () => {
  it('copies accounts, google, lang and pseudo from the current search onto the menu href, and nothing else', () => {
    const href = reloadMenuHref('?accounts&google&lang=he&pseudo=1&fresh=1&sandbox=x');
    const u = new URL(href, 'http://x.test');
    expect(u.pathname + '/').toContain(new URL(routes.menu(), 'http://x.test').pathname);
    expect([...u.searchParams.keys()].sort()).toEqual([...STICKY_QUERY_KEYS].sort());
    expect(u.searchParams.get('lang')).toBe('he');
    expect(u.searchParams.has('accounts')).toBe(true);
    expect(u.searchParams.has('google')).toBe(true);
  });
  it('is exactly routes.menu() when nothing sticky is present', () => {
    expect(reloadMenuHref('?fresh=1')).toBe(routes.menu());
    expect(reloadMenuHref('')).toBe(routes.menu());
  });
});
