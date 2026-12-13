/**
 * The desktop demo's content cut (GH-1418; the lead's rulings of 20 Nov 2026: the demo plays the tutorial, First Light,
 * then Beit Sahwan I to IV). The ONE module the app reads it through.
 *
 * HEADLESS-SAFE. This module is loaded by the playtest and backtest harnesses through `challenge.ts`, `mission-save.ts` and
 * the campaign world, under plain Node or tsx (no Vite). So it imports nothing that needs Vite (`shell/links.ts` reads
 * `import.meta.env` at load, which is why the route gate lives in `demo-routes.ts`), and the constant is read behind a
 * `typeof` guard: outside a Vite build it is undefined, and that reads as no cut.
 *
 * WHERE IT COMES FROM. `tools/desktop/demo.json` lists the mission ids, or is null for no cut (null since GH-2079: the
 * desktop ships the whole game, so the desktop bakes null today); `tools/desktop/build-local.mjs` hands a list to
 * `pnpm build` as `RL_DEMO_MISSIONS`, and `packages/app/vite-plugin-demo-cut.ts` bakes them into the bundle as the
 * build-time constant `__DEMO_MISSIONS__`. Every other build (the deployed web game, `pnpm dev`, CI, every test that
 * stubs nothing) bakes `null`, which is "no cut": every function below then answers exactly what the full game did, so
 * the web build is unchanged in behaviour.
 *
 * THE BROWSER DEMO (GH-2047, premium P0e; HELD OFF by `WEB_DEMO_OPEN`, below, until the lead opens it). The deployed web game is itself a demo: `setWebDemo(true)`, called once by `main.ts`
 * from `player-host.ts`'s `isWebDemoHost` (a production build on a real host, never dev, CI, a test or the desktop page),
 * makes `demoCut()` answer `WEB_DEMO_MISSIONS` (the six above). It is a RUNTIME switch, not a baked one, so every build still
 * bakes null and only the page's origin decides; a baked cut (the desktop demo's) wins over it. Outside the cut the routes
 * mount `ui/demo-gate.ts` (why, back, and the full game) instead of leaving silently; the desktop demo keeps its silent leave.
 *
 * WHAT A CUT CLOSES. Each surface asks here and nowhere else:
 *   - the campaign WORLD (`campaignWorldJson`): every town keeps only the cut's missions, a town left with none is not
 *     drawn, a region left with no town is "no operations yet", and the world is marked `cut`, so it is never a won war
 *     (`@lions/economy`'s `campaignComplete`). Every board pin, the menu's Continue, the board's Next, the debrief's next
 *     mission (none after Beit Sahwan IV) and the credit and coin pay read this world;
 *   - the ROUTES (`gateDemoRoutes`, in `demo-routes.ts`): `/mission/<id>` and `/briefing/<id>` outside the cut leave
 *     softly for the campaign board, so a deep link, an old `?mission=` URL, a board link and a resumed save all meet the
 *     same gate;
 *   - FREE PLAY (`freePlayOpen`): closed. It has no notion of a mission set: its sandbox fields the full task force on
 *     any of the shipped maps. The menu does not offer it, and `/free-play` and `/free-play/<map>` leave for the menu.
 *     The one exception is a versus room (`/free-play/<map>?net=...`): versus boots through the sandbox route, and
 *     hiding versus on desktop is not approved by the lead (20 Nov, ruling 3), so a room's URL is left exactly as it was;
 *   - a SAVED mission (`missionInDemo`, read by `mission-save.ts`'s shipped-mission test): a save of a mission outside
 *     the cut is refused as one this build does not ship, and the board's Resume row says so and offers Discard.
 */
import { world as shippedWorld } from '@lions/data';

/**
 * The browser's free demo (GH-2047, premium P0e; the commercial-readiness plan, 4 Dec 2026): the tutorial, First Light and
 * Beit Sahwan I to IV. `shell/web-demo.test.ts` pins the six ids as literals and every one to a mission on disk, and pins
 * `tools/desktop/demo.json`'s `missions` to null: the desktop ships the whole game (GH-2079).
 * Applied at RUNTIME on the deployed web origin only (`setWebDemo`), never baked, so dev, CI and the desktop build play the
 * full game. A baked cut (the desktop demo's, GH-1418) wins over it.
 */
export const WEB_DEMO_MISSIONS: readonly string[] = [
  'beit_sahwan_0_tutorial',
  'beit_sahwan_breach',
  'beit_sahwan_1_recon',
  'beit_sahwan_2_foothold',
  'beit_sahwan_3_clearance',
  'beit_sahwan_4_subterranean',
];

/**
 * THE SWITCH (the lead's ruling of 12 Dec 2026, "Hold the cut"): is the browser demo open? `false`: the deployed web game plays the
 * WHOLE game, exactly as v0.136.0 did, and `main.ts` never turns `setWebDemo` on. Everything above stays on dev (the list, the
 * runtime switch, the notice screen, the route gate) and is exercised by `shell/web-demo.test.ts` through `setWebDemo(true)`;
 * only `main.ts` reads this, so opening the cut later is this one line (and its release-notes line, which was held with it).
 */
export const WEB_DEMO_OPEN = false;

/** Set once at boot by `main.ts` from `WEB_DEMO_OPEN && isWebDemoHost`; false everywhere else (every harness, test and tool never calls it). */
let webDemoOn = false;

/** Turns the browser demo on or off. `main.ts` is the one caller; a test that turns it on turns it off again. */
export function setWebDemo(on: boolean): void {
  webDemoOn = on;
}

/** The build-time constant, or null when the build defined none (outside a Vite build it is undefined). */
function bakedCut(): unknown {
  return typeof __DEMO_MISSIONS__ === 'undefined' ? null : __DEMO_MISSIONS__;
}

/** The cut: the mission ids the demo plays, or null for the full game. */
export type DemoCut = readonly string[] | null;

/**
 * The cut this build was made with. Null for every build but the desktop demo's. A value that is neither null nor a
 * non-empty list of ids (the plugin refuses one at build time, so only a hand-edited bundle could carry it) is read as
 * an EMPTY cut, which closes every mission: a malformed cut fails closed, never open.
 */
export function demoCut(): DemoCut {
  const v = bakedCut();
  if (v === null) return webDemoOn ? WEB_DEMO_MISSIONS : null;
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string') ? (v as readonly string[]) : [];
}

/** Is this the browser's free demo (a runtime cut, not a baked one)? The notice screen is shown only here. */
export function webDemoActive(): boolean {
  return webDemoOn && bakedCut() === null;
}

/** May this mission be played in this build? Always, without a cut. */
export function missionInDemo(missionId: string, cut: DemoCut = demoCut()): boolean {
  return cut === null || cut.includes(missionId);
}

/** Does this build offer Free play? Not in a cut (see the header). */
export function freePlayOpen(cut: DemoCut = demoCut()): boolean {
  return cut === null;
}

interface TownShape {
  missions: readonly string[];
}
interface RegionShape {
  unlock?: unknown;
  towns: readonly TownShape[];
}
interface WorldShape {
  regions: readonly RegionShape[];
}

/**
 * `world.json` cut to `cut`'s missions, or `json` itself (the same object) with no cut. A town keeps the cut's missions
 * in their authored order and is dropped when none is left; a region with no town left loses its gate as well (a gate on
 * a mission the demo does not ship would only say "locked" about content that is not there), so it reads as "no
 * operations yet". The result carries `cut: true`, which `parseWorld` keeps: a cut world is never a finished war.
 */
export function cutWorld<W extends WorldShape>(json: W, cut: DemoCut): W | (W & { cut: true }) {
  if (cut === null) return json;
  const keep = new Set(cut);
  const regions = json.regions.map((r) => {
    const towns = r.towns.map((t) => ({ ...t, missions: t.missions.filter((m) => keep.has(m)) })).filter((t) => t.missions.length > 0);
    if (towns.length > 0) return { ...r, towns };
    const bare: RegionShape = { ...r, towns };
    delete bare.unlock;
    return bare;
  });
  return { ...json, regions, cut: true } as unknown as W & { cut: true };
}

/** The campaign world this build plays: `@lions/data`'s `world`, cut when the build carries a cut. */
export function campaignWorldJson(cut: DemoCut = demoCut()): typeof shippedWorld {
  return cutWorld(shippedWorld, cut) as typeof shippedWorld;
}
