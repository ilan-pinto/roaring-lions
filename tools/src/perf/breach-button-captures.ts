/**
 * The player's Breach button, for the lead's look at the words (GH-3031 slice 4): the armed button with the cursor
 * over a building the enemy holds and the line beside it, and the feed's order line just after the click.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/breach-button-captures.ts <out dir> [--port=5191] [--gpu=metal|swiftshader] [--attach]
 *
 * It serves its own tree on `--port=<n>` (else BREACH_BUTTON_CAPTURE_PORT, else 5191), and refuses a port something already
 * holds (`ui-review/port.ts`). One dev server, one browser, music off before boot. Metal on macOS; a software GPU is
 * refused, because these pictures go to the lead.
 *
 * What it does, on `?sandbox=beit_sahwan_outskirts&sur&breach` (`&breach` is the Free-play-only key that offers the
 * Breach order; no shipped mission and no room offers it):
 *  1. kills the sandbox's own enemy, sends one enemy rifle cell into the house at (36, 30) and puts a demolition squad of
 *     ours 3.5 tiles south of its wall, with NO order (outside the 2-tile reach at which an idle demolisher sets charges
 *     by its own rule), selected;
 *  2. drives the REAL interface from here, with the game's own frame loop running: clicks the Breach button in the
 *     order row, moves the mouse over the house, and waits for the game's own cursor key and the line beside the cursor;
 *  3. photographs that at zoom 1 (play zoom) and 2.5: `button-1-armed-hover-z<zoom>.png`;
 *  4. clicks the house, waits for the feed's order line, and photographs it at zoom 2.5 and then 1:
 *     `button-2-ordered-z<zoom>.png`;
 *  5. lets the game play on until that same order's breach (the cell is out of the house), kills the cell so nobody
 *     fights in the picture, gives the dust six seconds, and photographs the opening and its stones at zoom 2.5 and 1:
 *     `button-3-opening-z<zoom>.png`. This is the one frame of the set where a PLAYER'S click made the opening.
 *     When no breach comes within a minute (the squad pinned on its way in, as on 23 Dec) it says so, takes no
 *     picture and ends; the opening is then photographed by `breach-opening-captures.ts`, whose squad starts at the wall.
 *
 * STAGED, and the captions must say so:
 *  - the cell and the squad are spawned by this script, and the squad is selected through `__lions.sel`;
 *  - a headless screenshot never contains the mouse pointer, so the pointer is PAINTED IN: an image element at the
 *    mouse position showing the cursor the game has applied to its canvas at that moment (read from the canvas's
 *    computed style, hotspot included). Nothing else is drawn by this script.
 *
 * The line beside the cursor is logged as read. In a Free play it is the bare word: a Free play has no mission
 * runtime and no Conduct, and the price in "Breach · Conduct −N" has no source until the sim exposes one.
 *
 * It REFUSES (exit 1) when a picture would not show what it claims: no Breach button, the button not armed, the
 * cursor not the breach's, no line beside it, the building gone or the cell out before the click, or no order line
 * in the feed after it, or, once a breach has come, the building down, or not exactly one cut and one heap of twelve
 * stones on the renderer's own lists.
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach } from '../ui-review/port';

const TAG = 'breach-button-captures';
const FIXED = 65536;
const TEAM_TYPE = 'demo_squad';
const CELL_TYPE = 'sarim_rifles';
const HOUSE_TYPE = 'house';
/** The house's tiles are x 36..39, y 30..32 (`data/maps/beit_sahwan_outskirts.json`). */
const HOUSE_TILE: readonly [number, number] = [36, 30];
/** Where the mouse goes: the middle of the house. */
const AIM: readonly [number, number] = [38.0, 31.5];
/** The squad: open ground, 3.5 tiles from the house's south wall and 6 from the apartment block. */
const TEAM_AT: readonly [number, number] = [38.0, 36.5];
const CELL_AT: readonly [number, number] = [41.0, 31.5];
/** The camera's centre: the house and the squad both in frame at either zoom. */
const VIEW: readonly [number, number] = [38.0, 33.6];
/** The feed's order line, as text (the catalogue's `intent.breach` without its markup). A literal on purpose. */
const ORDER_LINE = 'breach — team moving to the wall';
const BUTTON = '[data-order="breach"]';
const WAIT_MS = 20_000;
/** The squad walks 3.5 tiles and waits its clock: a minute is three times that, in the game's own time. */
const BREACH_WAIT_MS = 60_000;
const DUST_MS = 6000;
/** The breach's opening (half extents, tiles) and its heap: literals, not the renderer's constants. */
const CUT: readonly [number, number] = [0.167, 0.317];
const STONES = 12;

interface LionsWindow {
  __lions: {
    step(n: number): number;
    sel(ids: number[]): number[];
    units(side?: number): { id: number; type: string; x: number; y: number }[];
    renderer: {
      /** Private on the renderer, read for the refusals only: the cuts and the stones it lists for a building. */
      buildingHoles?: unknown;
      breachStones?: { heapsOf(s: number): { size: number }[][] } | null;
      canvas: HTMLCanvasElement;
      camera: { x: number; y: number; zoom: number };
      worldToScreen(wx: number, wy: number): { x: number; y: number };
    };
    sim: {
      tickCount: number;
      unitTypes: { id: string }[];
      structureTypes: { id: string }[];
      structures: { typeIdx: Int32Array | number[]; alive: Uint8Array | number[] };
      state: { garrisonedIn: Int32Array | number[]; alive: Uint8Array | number[] };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      structureAt(x: number, y: number): number;
      queueCommand(c: unknown): void;
      debugKill(id: number): void;
    };
  };
}

const argv = process.argv.slice(2);
const [outArg] = argv.filter((a) => !a.startsWith('--'));
if (!outArg) {
  console.error('usage: breach-button-captures.ts <out dir> [--port=<n>] [--gpu=metal|swiftshader] [--attach]');
  process.exit(2);
}
const out = path.resolve(outArg);
const { port } = await claimPortOrAttach(TAG, 'BREACH_BUTTON_CAPTURE_PORT', 5191);
fs.mkdirSync(out, { recursive: true });
const stopServer = devServerStopper(
  await ensureDevServer(port, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), TAG),
  TAG
);

const backend = resolveGpuBackend(process.argv, process.platform);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) });
const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.addInitScript(musicOffInitScript());

const log: string[] = [];
const say = (s: string): void => {
  console.log(s);
  log.push(s);
};
page.on('pageerror', (e) => say(`pageerror ${e.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') say(`page error: ${msg.text()}`);
});

async function finish(code: number): Promise<never> {
  fs.writeFileSync(path.join(out, 'run-button.log'), log.join('\n') + '\n');
  await browser.close();
  stopServer();
  process.exit(code);
}

async function refuse(why: string): Promise<never> {
  say(`REFUSED: ${why}`);
  return finish(1);
}

/** Wait for a condition on the page; false when it never came. */
async function until(what: string, fn: () => boolean): Promise<boolean> {
  try {
    await page.waitForFunction(fn, null, { timeout: WAIT_MS });
    return true;
  } catch {
    say(`timed out after ${WAIT_MS / 1000} s waiting for: ${what}`);
    return false;
  }
}

/** Put the camera on `VIEW` at `zoom`, let two of the game's own frames pass, and return the mouse point of `AIM` in
 *  page pixels, or null when that pixel is not the battlefield's canvas (a HUD element is over it). */
async function aimAt(zoom: number): Promise<{ x: number; y: number } | null> {
  return page.evaluate(
    async ([vx, vy, z, ax, ay]) => {
      const r = (window as unknown as LionsWindow).__lions.renderer;
      r.camera.x = vx;
      r.camera.y = vy;
      r.camera.zoom = z;
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
      const p = r.worldToScreen(ax, ay);
      const box = r.canvas.getBoundingClientRect();
      const x = box.left + p.x;
      const y = box.top + p.y;
      return document.elementFromPoint(x, y) === r.canvas ? { x, y } : null;
    },
    [VIEW[0], VIEW[1], zoom, AIM[0], AIM[1]] as const
  );
}

/** The mouse to (`x`, `y`), in two steps so a move event always fires. */
async function mouseTo(x: number, y: number): Promise<void> {
  await page.mouse.move(x + 4, y + 3);
  await page.mouse.move(x, y);
}

/**
 * Paint the pointer in: the cursor the game has applied to its canvas right now, at the mouse position. Read from the
 * canvas's computed style (`url("...") <hot x> <hot y>, auto`), never redrawn. Returns what was painted, for the log.
 */
async function paintPointer(x: number, y: number): Promise<string> {
  return page.evaluate(
    ([mx, my]) => {
      document.getElementById('rl-capture-pointer')?.remove();
      const canvas = (window as unknown as LionsWindow).__lions.renderer.canvas;
      const css = getComputedStyle(canvas).cursor;
      const m = /^url\("(.*?)"\)\s+([\d.]+)\s+([\d.]+)/.exec(css);
      if (m === null) return `no image cursor applied (computed: ${css.slice(0, 40)})`;
      const img = document.createElement('img');
      img.id = 'rl-capture-pointer';
      img.src = m[1];
      img.style.position = 'fixed';
      img.style.left = `${mx - Number(m[2])}px`;
      img.style.top = `${my - Number(m[3])}px`;
      img.style.pointerEvents = 'none';
      img.style.zIndex = '2147483647';
      document.body.appendChild(img);
      return `cursor "${canvas.dataset.cursor ?? '(unset)'}" painted at (${Math.round(mx)}, ${Math.round(my)}), hotspot (${m[2]}, ${m[3]})`;
    },
    [x, y] as const
  );
}

async function shot(name: string): Promise<void> {
  // Let the painted pointer's image decode before the picture.
  await page.waitForTimeout(150);
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  say(`saved ${file}`);
}

// --- boot ---------------------------------------------------------------------
await page.goto(`http://localhost:${port}/?sandbox=beit_sahwan_outskirts&sur&breach`, { waitUntil: 'load' });
await page.waitForFunction(() => !!(window as unknown as LionsWindow).__lions?.renderer, null, { timeout: 120_000 });
await page.waitForTimeout(4000);
const gpu = await page.evaluate(() => {
  const gl = (window as unknown as LionsWindow).__lions.renderer.canvas.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
});
say(`${TAG}: gpu ${gpu}; backend asked ${backend}; viewport 1440x900 at DPR 2; port ${port}`);
if (/SwiftShader/i.test(gpu)) await refuse('software GPU (these pictures are judged on Metal)');

// --- the scene: a cell inside, the squad standing off with no order, selected ---------
const ids = await page.evaluate(
  ([tile, teamAt, cellAt, teamType, cellType, fixed]) => {
    const L = (window as unknown as LionsWindow).__lions;
    // No named helper in here: tsx wraps one in `__name(...)`, which the page does not have.
    for (const u of L.units(1)) L.sim.debugKill(u.id);
    L.step(300);
    const [tx, ty] = tile as readonly [number, number];
    const house = L.sim.structureAt(tx, ty);
    const houseType = house >= 0 ? L.sim.structureTypes[L.sim.structures.typeIdx[house]].id : 'nothing';
    const cellTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === cellType);
    const teamTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === teamType);
    if (cellTypeIdx < 0 || teamTypeIdx < 0) throw new Error(`this sandbox lacks "${cellTypeIdx < 0 ? cellType : teamType}"`);
    const [cellX, cellY] = cellAt as readonly [number, number];
    const [teamX, teamY] = teamAt as readonly [number, number];
    const cell = house >= 0 ? L.sim.spawn(cellTypeIdx, 1, Math.round(cellX * (fixed as number)), Math.round(cellY * (fixed as number))) : -1;
    if (cell >= 0) L.sim.queueCommand({ kind: 'garrison', ids: [cell], structure: house });
    let inside = false;
    for (let k = 0; k < 400 && cell >= 0 && !inside; k++) {
      L.step(1);
      inside = L.sim.state.garrisonedIn[cell] === house;
    }
    const team = inside ? L.sim.spawn(teamTypeIdx, 0, Math.round(teamX * (fixed as number)), Math.round(teamY * (fixed as number))) : -1;
    const selected = team >= 0 ? L.sel([team]) : [];
    return { house, houseType, cell, team, inside, selected: selected.length, tick: L.sim.tickCount };
  },
  [HOUSE_TILE, TEAM_AT, CELL_AT, TEAM_TYPE, CELL_TYPE, FIXED] as const
);
say(`scene: structure #${ids.house} (${ids.houseType}) at (${HOUSE_TILE.join(',')}), cell #${ids.cell} inside ${ids.inside}, team #${ids.team} at (${TEAM_AT.join(', ')}), selected ${ids.selected}, tick ${ids.tick}`);
if (ids.house < 0 || ids.houseType !== HOUSE_TYPE) await refuse(`expected a ${HOUSE_TYPE} at (${HOUSE_TILE.join(',')}), found ${ids.houseType}`);
if (!ids.inside || ids.team < 0 || ids.selected !== 1) await refuse('the cell never got inside, or the squad was not selected');

/** The building standing, the cell still inside it and the squad alive: what both pictures claim. */
const sceneHolds = (): Promise<boolean> =>
  page.evaluate(
    ([house, cell, team]) => {
      const s = (window as unknown as LionsWindow).__lions.sim;
      return s.structures.alive[house] === 1 && s.state.garrisonedIn[cell] === house && s.state.alive[team] === 1;
    },
    [ids.house, ids.cell, ids.team] as const
  );

// --- the button, armed --------------------------------------------------------------
const buttonUp = await until('the Breach button in the order row', () => {
  const b = document.querySelector<HTMLElement>('[data-order="breach"]');
  return b !== null && b.style.display !== 'none' && b.offsetParent !== null;
});
if (!buttonUp) await refuse('the Breach button never showed (is `&breach` read, and can the selected squad breach?)');
say(`the button reads "${await page.textContent(BUTTON)}"`);
await page.click(BUTTON);
const armed = await until('the Breach button armed', () => document.querySelector<HTMLElement>('[data-order="breach"]')?.dataset.armed === '1');
if (!armed) await refuse('the Breach button did not arm');

// --- 1: armed, the cursor over the house, the line beside it -----------------------------
let at: { x: number; y: number } | null = null;
for (const zoom of [1.0, 2.5] as const) {
  at = await aimAt(zoom);
  if (at === null) await refuse(`at zoom ${zoom} the house's pixel is not the battlefield (a HUD element is over it)`);
  else {
    await mouseTo(at.x, at.y);
    const cursorOk = await until('the breach cursor', () => (window as unknown as LionsWindow).__lions.renderer.canvas.dataset.cursor === 'demolish');
    if (!cursorOk) {
      const key = await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.canvas.dataset.cursor ?? '(unset)');
      await refuse(`at zoom ${zoom} the cursor over the held house reads "${key}", not the breach's`);
    }
    const tipOk = await until('the line beside the cursor', () => {
      const tip = document.querySelector<HTMLElement>('.rl-works-tip');
      return tip !== null && tip.style.display !== 'none' && (tip.textContent ?? '').length > 0;
    });
    if (!tipOk) await refuse(`at zoom ${zoom} no line showed beside the cursor`);
    if (!(await sceneHolds())) await refuse(`at zoom ${zoom} the scene no longer holds (the building, the cell inside it, or the squad is gone)`);
    say(`zoom ${zoom}: the line beside the cursor reads "${await page.textContent('.rl-works-tip')}"`);
    say(`zoom ${zoom}: ${await paintPointer(at.x, at.y)}`);
    await shot(`button-1-armed-hover-z${zoom}`);
  }
}

// --- 2: the click, and the order line ------------------------------------------------------
if (at === null) await refuse('no mouse point');
else {
  await page.evaluate(() => document.getElementById('rl-capture-pointer')?.remove());
  await page.mouse.click(at.x, at.y);
  const ordered = await until(
    'the order line in the feed',
    () => (document.querySelector<HTMLElement>('.rl-feed')?.textContent ?? '').includes('breach — team moving to the wall')
  );
  if (!ordered) {
    const feed = await page.evaluate(() => document.querySelector<HTMLElement>('.rl-feed')?.textContent ?? '(no feed)');
    await refuse(`the feed never showed "${ORDER_LINE}"; it reads "${feed}"`);
  }
  const armedAfter = await page.evaluate(() => document.querySelector<HTMLElement>('[data-order="breach"]')?.dataset.armed ?? '(gone)');
  say(`after the click: the feed shows "${ORDER_LINE}"; the button's armed flag reads ${armedAfter}`);
  if (armedAfter === '1') await refuse('the button is still armed after an order was sent');
  for (const zoom of [2.5, 1.0] as const) {
    const p = await aimAt(zoom);
    if (p === null) await refuse(`after the click, at zoom ${zoom} the house's pixel is not the battlefield`);
    else {
      await mouseTo(p.x, p.y);
      await page.waitForTimeout(200);
      const still = await page.evaluate(() => (document.querySelector<HTMLElement>('.rl-feed')?.textContent ?? '').includes('breach — team moving to the wall'));
      if (!still) await refuse(`at zoom ${zoom} the order line had already left the feed`);
      say(`zoom ${zoom}: ${await paintPointer(p.x, p.y)}`);
      await shot(`button-2-ordered-z${zoom}`);
    }
  }
}

// --- 3: the breach that click ordered, and the opening it leaves -----------------------------
let breached = true;
try {
  await page.waitForFunction(
    ([house, cell]) => (window as unknown as LionsWindow).__lions.sim.state.garrisonedIn[cell] !== house,
    [ids.house, ids.cell] as const,
    { timeout: BREACH_WAIT_MS }
  );
} catch {
  breached = false;
}
if (!breached) {
  // Not a refusal: no picture is taken, so none claims anything. The run of 23 Dec ended here: the squad walked at a
  // held house under the cell's fire and was pinned, and a pinned team does not breach. The words' pictures stand.
  const team = await page.evaluate(
    ([id]) => {
      const u = (window as unknown as LionsWindow).__lions.units(0).find((q) => q.id === id);
      return u === undefined ? 'not alive' : `alive at (${u.x.toFixed(1)}, ${u.y.toFixed(1)})`;
    },
    [ids.team] as const
  );
  say(`NO OPENING PICTURE: no breach within ${BREACH_WAIT_MS / 1000} s of the order; the cell is still inside and the squad is ${team}`);
  say(`${TAG}: done, without button-3-opening`);
  await finish(0);
}
const after = await page.evaluate(
  ([house, cell, team]) => {
    const L = (window as unknown as LionsWindow).__lions;
    L.sim.debugKill(cell);
    const map = L.renderer.buildingHoles;
    const holes = map instanceof Map ? ((map as Map<number, { holes: { hw: number; hh: number }[] }>).get(house)?.holes ?? []) : null;
    return {
      tick: L.sim.tickCount,
      up: L.sim.structures.alive[house] === 1,
      teamAlive: L.sim.state.alive[team] === 1,
      holes: holes === null ? null : holes.map((h) => [h.hw, h.hh] as [number, number]),
      heaps: (L.renderer.breachStones?.heapsOf(house) ?? []).map((h) => h.length),
    };
  },
  [ids.house, ids.cell, ids.team] as const
);
say(`the breach: tick ${after.tick}; building up ${after.up}; squad alive ${after.teamAlive}; cuts ${JSON.stringify(after.holes)}; heaps ${JSON.stringify(after.heaps)}`);
if (!after.up) await refuse('the building is down: that is a demolition, not a breach');
if (after.holes === null) await refuse("the renderer's list of cuts could not be read");
else if (after.holes.length !== 1 || Math.abs(after.holes[0][0] - CUT[0]) > 0.002 || Math.abs(after.holes[0][1] - CUT[1]) > 0.002) {
  await refuse(`expected one cut of ${CUT.join(' x ')} tiles (half extents) on the house, found ${JSON.stringify(after.holes)}`);
}
if (after.heaps.length !== 1 || after.heaps[0] !== STONES) await refuse(`expected one heap of ${STONES} stones, found ${JSON.stringify(after.heaps)}`);
await page.waitForTimeout(DUST_MS);
for (const zoom of [2.5, 1.0] as const) {
  await aimAt(zoom);
  // The mouse off the battlefield's middle, so no hover is drawn on the house or the squad.
  await mouseTo(700, 120);
  await page.waitForTimeout(300);
  await shot(`button-3-opening-z${zoom}`);
}

say(`${TAG}: done`);
await finish(0);
