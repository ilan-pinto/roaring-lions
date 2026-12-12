// @vitest-environment jsdom
//
// GH-2047 (premium P0e; the commercial-readiness plan, 4 Dec 2026): the deployed web game is the free demo, the tutorial plus
// Beit Sahwan, and nothing else; the desktop build, dev, CI and every test play the full game. Every oracle is a literal id,
// host or path, never read back out of the code under test.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { world as shippedWorld } from '@lions/data';
import { campaignWorldJson, demoCut, freePlayOpen, missionInDemo, setWebDemo, webDemoActive, WEB_DEMO_MISSIONS, WEB_DEMO_OPEN } from './demo-cut';
import { demoLeaveFor, gateDemoRoutes, type DemoExplain } from './demo-routes';
import { isWebDemoHost } from './player-host';
import type { RouteDef, RouteRequest } from './router';
import { showDemoGate } from '../ui/demo-gate';
import { t } from '../i18n/t';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..', '..', '..');
const read = (...p: string[]): string => readFileSync(path.join(ROOT, ...p), 'utf8');
const ALL_MISSIONS = readdirSync(path.join(ROOT, 'data', 'missions'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => (JSON.parse(read('data', 'missions', f)) as { id: string }).id);

afterEach(() => {
  setWebDemo(false);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('which pages are the web demo (isWebDemoHost)', () => {
  it.each([
    ['the deployed game', { prod: true, hostname: 'roaring-lions.workers.dev' }, true],
    ['a custom domain', { prod: true, hostname: 'play.example.org' }, true],
    ['the desktop page (app://roaring-lions.local)', { prod: true, hostname: 'roaring-lions.local', protocol: 'app:' }, false],
    ['an app: scheme on a foreign host is not the desktop page', { prod: true, hostname: 'play.example.org', protocol: 'app:' }, true],
    ['vite preview / any local production build', { prod: true, hostname: 'localhost' }, false],
    ['a loopback address', { prod: true, hostname: '127.0.0.1' }, false],
    ['pnpm dev on a real hostname', { prod: false, hostname: 'roaring-lions.workers.dev' }, false],
    ['a test host', { prod: true, hostname: 'x.test' }, false],
  ])('%s', (_name, env, web) => expect(isWebDemoHost(env)).toBe(web));
});

describe('the web demo cut', () => {
  it('is no cut until main.ts turns it on: dev, CI, the desktop build and every harness play everything', () => {
    expect(demoCut()).toBeNull();
    expect(webDemoActive()).toBe(false);
    expect(missionInDemo('qasr_liwan_1_recon')).toBe(true);
    expect(freePlayOpen()).toBe(true);
  });
  it('is the tutorial, First Light and Beit Sahwan I to IV once on', () => {
    setWebDemo(true);
    expect(demoCut()).toEqual([
      'beit_sahwan_0_tutorial',
      'beit_sahwan_breach',
      'beit_sahwan_1_recon',
      'beit_sahwan_2_foothold',
      'beit_sahwan_3_clearance',
      'beit_sahwan_4_subterranean',
    ]);
    expect(webDemoActive()).toBe(true);
    for (const id of WEB_DEMO_MISSIONS) expect(missionInDemo(id)).toBe(true);
    for (const id of ['qasr_liwan_1_recon', 'tel_marum_1_recon', 'wadi_halam_5_depot', 'bir_tarsha_1_recon']) expect(missionInDemo(id)).toBe(false);
    expect(freePlayOpen()).toBe(false);
  });
  it('is the six Beit Sahwan missions, every one on disk, while tools/desktop/demo.json cuts nothing: the desktop ships the whole game (GH-2079)', () => {
    expect([...WEB_DEMO_MISSIONS]).toEqual([
      'beit_sahwan_0_tutorial',
      'beit_sahwan_breach',
      'beit_sahwan_1_recon',
      'beit_sahwan_2_foothold',
      'beit_sahwan_3_clearance',
      'beit_sahwan_4_subterranean',
    ]);
    expect([...WEB_DEMO_MISSIONS].sort()).toEqual(ALL_MISSIONS.filter((id) => id.startsWith('beit_sahwan_')).sort());
    expect(JSON.parse(read('tools', 'desktop', 'demo.json')).missions).toBeNull();
  });
  it('a baked cut (the desktop demo, GH-1418) wins over it, and is not the web demo', () => {
    vi.stubGlobal('__DEMO_MISSIONS__', ['beit_sahwan_1_recon']);
    setWebDemo(true);
    expect(demoCut()).toEqual(['beit_sahwan_1_recon']);
    expect(webDemoActive()).toBe(false);
  });
});

describe('a route outside the demo, in the browser build', () => {
  const req = (name: string, params: Record<string, string> = {}, query = ''): RouteRequest =>
    ({ name, params, query: new URLSearchParams(query), path: '/', signal: new AbortController().signal }) as unknown as RouteRequest;
  const mounted: string[] = [];
  const defs: RouteDef[] = ['mission', 'briefing', 'free-play', 'sandbox', 'menu'].map((name) => ({
    name,
    pattern: `/${name}`,
    mount: (_h: HTMLElement, r: RouteRequest) => {
      mounted.push(`${name}:${r.params.id ?? r.params.map ?? ''}`);
      return () => {};
    },
  }));

  it('does not mount: a mission outside the cut never reaches its screen, a mission inside does', () => {
    setWebDemo(true);
    mounted.length = 0;
    const explained: string[] = [];
    const explain: DemoExplain = (_h, r, to) => {
      explained.push(`${r.name}:${r.params.id ?? ''}->${to}`);
      return () => {};
    };
    const gated = gateDemoRoutes(defs, () => {}, demoCut(), explain);
    const by = (n: string): RouteDef => gated.find((d) => d.name === n) as RouteDef;
    const host = document.createElement('div');
    by('mission').mount(host, req('mission', { id: 'qasr_liwan_1_recon' }));
    by('briefing').mount(host, req('briefing', { id: 'tel_marum_1_recon' }));
    by('free-play').mount(host, req('free-play'));
    expect(mounted).toEqual([]);
    expect(explained).toEqual(['mission:qasr_liwan_1_recon->/campaign', 'briefing:tel_marum_1_recon->/campaign', 'free-play:->/']);
    by('mission').mount(host, req('mission', { id: 'beit_sahwan_2_foothold' }));
    by('menu').mount(host, req('menu'));
    expect(mounted).toEqual(['mission:beit_sahwan_2_foothold', 'menu:']);
  });
  it('leaves a versus room alone: it boots through the sandbox route, which the 20 Nov ruling keeps open', () => {
    setWebDemo(true);
    expect(demoLeaveFor(req('sandbox', { map: 'tel_marum' }, 'net=ABCD'))).toBeNull();
    expect(demoLeaveFor(req('sandbox', { map: 'tel_marum' }))).toBe('/');
  });
  it('without the gate the same route mounts: the browser build gate is what stops it', () => {
    mounted.length = 0;
    const open = gateDemoRoutes(defs, () => {}, demoCut(), () => () => {});
    (open.find((d) => d.name === 'mission') as RouteDef).mount(document.createElement('div'), req('mission', { id: 'qasr_liwan_1_recon' }));
    expect(mounted).toEqual(['mission:qasr_liwan_1_recon']);
  });
  it('without an explain hook (the desktop demo) it leaves silently, exactly as GH-1418 shipped', async () => {
    vi.stubGlobal('__DEMO_MISSIONS__', ['beit_sahwan_1_recon']);
    mounted.length = 0;
    const left: string[] = [];
    const gated = gateDemoRoutes(defs, (h) => left.push(h), demoCut());
    (gated.find((d) => d.name === 'mission') as RouteDef).mount(document.createElement('div'), req('mission', { id: 'qasr_liwan_1_recon' }));
    await Promise.resolve();
    expect(mounted).toEqual([]);
    expect(left).toEqual(['/campaign']);
  });
});

describe('the notice screen', () => {
  it('says why, names the mission, and goes back to the campaign', () => {
    const stage = document.createElement('div');
    showDemoGate(stage, { kind: 'mission', missionName: 'Recon at Qasr Liwan', back: '/campaign' });
    expect(stage.querySelector('[role="status"]')?.textContent).toBe(t('demo.gate.mission', { name: 'Recon at Qasr Liwan' }));
    expect(stage.textContent).toContain('Recon at Qasr Liwan');
    expect(stage.textContent).toContain(t('demo.gate.scope'));
    expect(stage.querySelector<HTMLAnchorElement>('a[data-kind="back"]')?.getAttribute('href')).toBe('/campaign');
  });
  it('says Free play is in the full game, for that route', () => {
    const stage = document.createElement('div');
    showDemoGate(stage, { kind: 'free-play', back: '/campaign' });
    expect(stage.querySelector('[role="status"]')?.textContent).toBe(t('demo.gate.freePlay'));
  });
  it('draws no full-game link while there is no destination, and one when there is', () => {
    const none = document.createElement('div');
    showDemoGate(none, { kind: 'mission', missionName: 'x', back: '/campaign' });
    expect(none.querySelectorAll('a').length).toBe(1);
    const some = document.createElement('div');
    showDemoGate(some, { kind: 'mission', missionName: 'x', back: '/campaign', fullGameUrl: 'https://store.example/rl' });
    const a = some.querySelector<HTMLAnchorElement>('a[data-kind="primary"]');
    expect(a?.getAttribute('href')).toBe('https://store.example/rl');
    expect(a?.textContent).toBe(t('demo.gate.full'));
  });
  it('is gone when its disposer runs', () => {
    const stage = document.createElement('div');
    const dispose = showDemoGate(stage, { kind: 'mission', missionName: 'x', back: '/campaign' });
    expect(stage.children).toHaveLength(1);
    dispose();
    expect(stage.children).toHaveLength(0);
  });
});

describe('main.ts wiring', () => {
  const main = readFileSync(path.join(HERE, '..', 'main.ts'), 'utf8');
  it('decides the web demo from the page BEFORE anything asks for the cut, from isWebDemoHost alone', () => {
    const on = main.indexOf('setWebDemo(WEB_DEMO_OPEN && isWebDemoHost({ prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol }));');
    expect(on).toBeGreaterThan(-1);
    expect(on).toBeLessThan(main.indexOf('const world = campaignWorldJson();'));
    expect(main.match(/setWebDemo\(/g)).toHaveLength(1);
  });
  it('turns the demo on through WEB_DEMO_OPEN alone: nothing else in main.ts calls setWebDemo, and it imports the switch', () => {
    expect(main).toMatch(/import \{[^}]*\bWEB_DEMO_OPEN\b[^}]*\} from '\.\/shell\/demo-cut';/);
    expect(main.match(/setWebDemo\(/g)).toHaveLength(1);
    expect(main.match(/WEB_DEMO_OPEN/g)).toHaveLength(3);
  });
  it('hands the explain screen to the gate only for the web demo', () => {
    expect(main).toMatch(/demoCut\(\),[\s\S]{0,200}webDemoActive\(\)\s*\? \(host, req, to\) =>/);
    expect(main).toContain("import('./ui/demo-gate')");
  });
});

// "Hold the cut" (the lead, 12 Dec 2026): the cut stays on dev and does NOT reach players in the 13 Dec release. The deployed browser
// build plays the whole game, as v0.136.0 does; the desktop build is unchanged. `main.ts` decides with this one expression, so the
// test runs it on the deployed host itself rather than assuming the switch is read.
describe('the cut is held: the browser build plays the whole game (GH-2047)', () => {
  const DEPLOYED = { prod: true, hostname: 'roaring-lions.workers.dev', protocol: 'https:' };
  /** `main.ts`'s one decision, run by hand (its wiring is pinned above, as text). */
  const boot = (env: { prod: boolean; hostname: string; protocol?: string }, open: boolean = WEB_DEMO_OPEN): void => setWebDemo(open && isWebDemoHost(env));
  const worldMissions = (w: { regions: { towns: { missions: string[] }[] }[] }): string[] => w.regions.flatMap((r) => r.towns.flatMap((x) => x.missions));

  it('the switch is closed, as a literal', () => {
    expect(WEB_DEMO_OPEN).toBe(false);
  });
  it('on the deployed host the browser build has no cut: every mission, Free play and the whole campaign world', () => {
    boot(DEPLOYED);
    expect(isWebDemoHost(DEPLOYED)).toBe(true);
    expect(demoCut()).toBeNull();
    expect(webDemoActive()).toBe(false);
    expect(freePlayOpen()).toBe(true);
    for (const id of [...WEB_DEMO_MISSIONS, 'qasr_liwan_1_recon', 'tel_marum_1_recon', 'wadi_halam_5_depot', 'bir_tarsha_1_recon']) expect(missionInDemo(id)).toBe(true);
    // The campaign world the board, Continue and the debrief read is the shipped one itself, not a cut copy.
    expect(campaignWorldJson()).toBe(shippedWorld);
    const ids = worldMissions(campaignWorldJson() as never);
    expect(ids.length).toBeGreaterThan(WEB_DEMO_MISSIONS.length);
    for (const id of ['qasr_liwan_1_recon', 'tel_marum_1_recon', 'wadi_halam_5_depot', 'bir_tarsha_1_recon']) expect(ids).toContain(id);
    expect((campaignWorldJson() as { cut?: unknown }).cut).toBeUndefined();
  });
  it('every route mounts on the deployed host: a mission outside the six, a briefing and Free play are not gated', () => {
    boot(DEPLOYED);
    const mounted: string[] = [];
    const defs: RouteDef[] = ['mission', 'briefing', 'free-play'].map((name) => ({
      name,
      pattern: `/${name}`,
      mount: (_h: HTMLElement, r: RouteRequest) => {
        mounted.push(`${name}:${r.params.id ?? ''}`);
        return () => {};
      },
    }));
    const gated = gateDemoRoutes(defs, () => mounted.push('LEFT'), demoCut());
    const r = (name: string, id?: string): RouteRequest => ({ name, params: id === undefined ? {} : { id }, query: new URLSearchParams(), path: '/', signal: new AbortController().signal }) as unknown as RouteRequest;
    for (const d of gated) d.mount(document.createElement('div'), r(d.name, d.name === 'free-play' ? undefined : 'qasr_liwan_1_recon'));
    expect(mounted).toEqual(['mission:qasr_liwan_1_recon', 'briefing:qasr_liwan_1_recon', 'free-play:']);
  });
  it('the desktop build is unchanged: its page is no web demo, and a baked cut still wins and is not the web demo', () => {
    const desktop = { prod: true, hostname: 'roaring-lions.local', protocol: 'app:' };
    boot(desktop);
    expect(demoCut()).toBeNull();
    vi.stubGlobal('__DEMO_MISSIONS__', ['beit_sahwan_1_recon']);
    boot(desktop);
    expect(demoCut()).toEqual(['beit_sahwan_1_recon']);
    expect(webDemoActive()).toBe(false);
    expect(JSON.parse(read('tools', 'desktop', 'demo.json')).missions).toBeNull();
  });
  it('opening the switch still cuts the deployed host to the six ids, and only that host', () => {
    boot(DEPLOYED, true);
    expect(demoCut()).toEqual(['beit_sahwan_0_tutorial', 'beit_sahwan_breach', 'beit_sahwan_1_recon', 'beit_sahwan_2_foothold', 'beit_sahwan_3_clearance', 'beit_sahwan_4_subterranean']);
    expect(webDemoActive()).toBe(true);
    expect(freePlayOpen()).toBe(false);
    expect(missionInDemo('qasr_liwan_1_recon')).toBe(false);
    // The campaign world keeps the five Beit Sahwan missions (the tutorial is not a town's mission).
    expect(worldMissions(campaignWorldJson() as never).sort()).toEqual(['beit_sahwan_1_recon', 'beit_sahwan_2_foothold', 'beit_sahwan_3_clearance', 'beit_sahwan_4_subterranean', 'beit_sahwan_breach']);
    boot({ prod: true, hostname: 'localhost' }, true);
    expect(demoCut()).toBeNull();
    boot({ prod: true, hostname: 'roaring-lions.local', protocol: 'app:' }, true);
    expect(demoCut()).toBeNull();
  });
});
