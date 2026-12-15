/**
 * SPIKE (terrain realism, `&antitile`, lead-approved 22 Nov 2026): the anti-tiling cost and A/B sheets, ONE Metal browser.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/antitile-spike.ts -- --port=5213 --out=<dir> [--rounds=8] [--frames=30]
 *       [--time=beit_sahwan_outskirts,rujm_sawda] [--sheets=beit_sahwan_outskirts,wadi_halam_basin] [--zooms=1,2.5]
 *
 * WIRING (first; `--no-wiring` skips it). Four boots with no door touched: `&antitile` must give the ground the live program key
 * `rl-ground-antitile`, no flag and `&antitile=0` must give `rl-ground`, and `ein_qasab&antitile` (rain) `rl-ground-wet-antitile`,
 * each with `debugAntiTile()` agreeing and no console error (a GPU compile failure logs one). This is the URL -> `withAntiTile` ->
 * constructor path the door bypasses.
 *
 * TIMING. Per `--time` map: boot `?sandbox=<map>` at preset high, 1440x900 CSS at DPR 2 (2880x1800 drawing buffer), refuse anything
 * but hardware GPU (exit 2), freeze the app's rAF loop at the boot camera, zoom 1 (play zoom), and time `renderer.frame(1, 0)`
 * synced by a 1x1 readPixels (`fx-cost.ts`'s reasoning: on ANGLE/Metal `gl.finish()` returns early; each cell is the interquartile
 * mean of `--frames` frames, since performance.now() is coarsened to 0.1 ms) under four configs,
 * INTERLEAVED in every round so load drift lands on all four:
 *   off      today's ground program (`debugSetAntiTile(false)`);
 *   on       the hex-tiled program, skipping zero-weight slots (`debugSetAntiTile(true)`, the spike's form);
 *   full     the hex-tiled program with all fifteen taps (`debugSetAntiTile(true, false)`);
 *   noground every ground mesh hidden (on the off program): `off - noground` is the ground's whole cost in the frame.
 * Each switch is CHECKED, not assumed: after its warm frames, the ground's current program cache key must carry `-antitile` for
 * `on`, `-antitile-full` for `full` and neither for `off`, and `noground` must draw fewer calls than `off`; otherwise the run throws rather than time a no-op.
 * The ground draws in the main pass and the AO pre-pass (decals and the shadow pass never see it), so "ground pass" here is both.
 *
 * SHEETS. Per `--sheets` map and zoom: the same frozen frame drawn on each program, the HUD and (unless `--keep-fog`) the fog of
 * war hidden, the canvas photographed; then a
 * sheet page (off | on, one row per zoom) is composed and photographed. A/B frames are taken in ONE page at one tick, so the only
 * difference is the program.
 *
 * TERRAIN2 (`--t2`, 22 Nov): per map, TWO pages, today and `&terrain2` (the CC0 ground with height), each frozen at its boot
 * camera. Prints each page's program key, texture count, ground-texture GPU bytes and the textures' bytes on the wire; on `--time`
 * maps it times the two pages INTERLEAVED (with each page's ground hidden as its own zero, so both ground passes are measured); on
 * `--sheets` maps it photographs the pair at each zoom and composes `sheet-t2-<map>.png`. Throws when the `&terrain2` page did not
 * draw `rl-ground-t2`, the plain page did, or the `&terrain2` page logged a console error. The two pages boot separately, so their
 * ticks can differ by a few frames: units may sit a step apart.
 *
 * Music off (`musicOffInitScript`). The port is claimed (`claimPort`: never 5177, refused if held); the dev server is started from
 * THIS tree and stopped by this process alone (`devServerStopper`). Prints the adapter, the load average and every condition.
 */
import { chromium, type Page } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { PNG } from 'pngjs';

/** Pixels whose RGB differs at all, and the mean absolute channel delta over the frame (the gate's primary metric). */
function diffPng(a: string, b: string): { px: number; mean: number } {
  const A = PNG.sync.read(readFileSync(a));
  const B = PNG.sync.read(readFileSync(b));
  if (A.width !== B.width || A.height !== B.height) throw new Error(`antitile: ${a} and ${b} differ in size`);
  let px = 0;
  let sum = 0;
  for (let i = 0; i < A.data.length; i += 4) {
    const d = Math.abs((A.data[i] as number) - (B.data[i] as number)) + Math.abs((A.data[i + 1] as number) - (B.data[i + 1] as number)) + Math.abs((A.data[i + 2] as number) - (B.data[i + 2] as number));
    if (d > 0) px++;
    sum += d;
  }
  return { px, mean: sum / ((A.data.length / 4) * 3) };
}

const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => (argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(HERE, '../../..');
const out = path.resolve(arg('out', path.join(root, 'dist-antitile')));
const ROUNDS = Number(arg('rounds', '8'));
const FRAMES = Number(arg('frames', '30'));
const TIME_MAPS = arg('time', 'beit_sahwan_outskirts,rujm_sawda').split(',').filter(Boolean);
const SHEET_MAPS = arg('sheets', 'beit_sahwan_outskirts,wadi_halam_basin').split(',').filter(Boolean);
const ZOOMS = arg('zooms', '1,2.5').split(',').map(Number);
const TIME_ZOOMS = arg('timezooms', '1').split(',').map(Number);
const DPR = Number(arg('dpr', '2'));
/** `--keep-fog`: photograph the sheets with the fog of war as it is (default: the `fog` layer hidden). */
const KEEP_FOG = argv.includes('--keep-fog');
mkdirSync(out, { recursive: true });

const port = await claimPort('antitile', 'ANTITILE_PORT', 5213);
const stop = devServerStopper(await ensureDevServer(port, root, 'antitile'), 'antitile');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
});

async function fail(msg: string, code: number): Promise<never> {
  console.error(`antitile: ${msg}`);
  await browser.close();
  stop();
  process.exit(code);
}

async function boot(mapId: string, query = ''): Promise<{ page: Page; gpu: string; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR });
  await page.addInitScript(musicOffInitScript({}, { quality: 'high' }));
  await page.addInitScript('window.__name = (f) => f;');
  // Room for every resource the boot loads (the default 250 entries drop the textures, which load late).
  await page.addInitScript('performance.setResourceTimingBufferSize(10000);');
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(`[page error] ${e.message}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.error(`[console error] ${m.text()}`);
    }
  });
  await page.goto(`http://localhost:${port}/?sandbox=${mapId}${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 180000 });
  await page.waitForTimeout(6000); // textures and GLBs land
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  if (/swiftshader|llvmpipe|software/i.test(gpu) || gpu === 'unknown') await fail(`refusing to time on "${gpu}" (need hardware Metal)`, 2);
  return { page, gpu, errors };
}

/**
 * The URL wiring, before any door is touched: `&antitile` must reach `RendererOptions.antiTile` through `withAntiTile` and the
 * constructor, so the ground's LIVE program key carries `-antitile` (and `rl-ground-wet-antitile` on a rain map); absent, it must
 * not. Reads `debugAntiTile()` and the compiled program's cache key off the real page. Throws on a mismatch or a console error.
 */
async function wiring(mapId: string, query: string, want: string): Promise<string> {
  const { page, errors } = await boot(mapId, query);
  const got = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (window as any).__lions.renderer;
    r.frame(1, 0);
    const p = r.renderer.properties.get(r.groundMat).currentProgram;
    return { flag: r.debugAntiTile() as boolean, key: String(p?.cacheKey ?? '').slice(-40), own: r.groundMat.customProgramCacheKey() as string };
  });
  await page.close();
  const line = `[wiring] ${mapId}${query || ' (no flag)'}: debugAntiTile ${got.flag}, material key ${got.own}, live program key ...${got.key}`;
  console.log(line);
  if (got.own !== want || !got.key.includes(want)) await fail(`${line}: wanted ${want}`, 1);
  if ((want.includes('-antitile')) !== got.flag) await fail(`${line}: flag disagrees with key`, 1);
  if (errors.length > 0) await fail(`${line}: ${errors.length} console error(s): ${errors[0]}`, 1);
  return line;
}

/** Installs `window.__at`: freeze, the four configs with their checks, the timer, the view setter. */
async function install(page: Page): Promise<{ boot: { x: number; y: number; zoom: number }; canvas: [number, number]; map: [number, number] }> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const L = (window as any).__lions;
    const r = L.renderer;
    if (typeof r.debugSetAntiTile !== 'function') throw new Error('antitile: this tree has no debugSetAntiTile (wrong tree served?)');
    window.requestAnimationFrame = () => 0; // freeze the app's loop; this harness pumps the frames
    const canvas: HTMLCanvasElement = r.canvas;
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
    const px = new Uint8Array(4);
    const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const info = r.renderer.info;
    const gm = r.groundMat;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const grounds: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.scene.traverse((o: any) => {
      if (o.isMesh && o.material === gm) grounds.push(o);
    });
    if (grounds.length === 0) throw new Error('antitile: no mesh draws the ground material');
    const progKey = (): string => {
      const p = r.renderer.properties.get(gm).currentProgram;
      if (!p || typeof p.cacheKey !== 'string') throw new Error('antitile: the ground has no current program');
      return p.cacheKey as string;
    };
    const calls = (): number => {
      info.autoReset = false;
      info.reset();
      r.frame(1, 0);
      const c = info.render.calls as number;
      info.autoReset = true;
      return c;
    };
    const setGround = (visible: boolean): void => {
      for (const g of grounds) g.visible = visible;
    };
    const cfgs: Record<string, () => void> = {
      off: () => {
        setGround(true);
        r.debugSetAntiTile(false);
      },
      on: () => {
        setGround(true);
        r.debugSetAntiTile(true, true);
      },
      full: () => {
        setGround(true);
        r.debugSetAntiTile(true, false);
      },
      noground: () => {
        r.debugSetAntiTile(false);
        setGround(false);
      },
      // `--t2`: the page's own program untouched (today's on the plain page, terrain2 on the `&terrain2` page), ground shown or hidden.
      asis: () => setGround(true),
      asisNoground: () => setGround(false),
    };
    let offCalls = -1;
    const apply = (name: string): void => {
      cfgs[name]();
      for (let i = 0; i < 6; i++) r.frame(1, 0);
      sync();
      if (name === 'off' || name === 'on' || name === 'full') {
        const key = progKey();
        const want = name === 'off' ? '' : name === 'on' ? '-antitile' : '-antitile-full';
        const got = key.includes('-antitile-full') ? '-antitile-full' : key.includes('-antitile') ? '-antitile' : '';
        if (want !== got) throw new Error(`antitile: config ${name} drew program key "${key.slice(-60)}"`);
      }
      const c = calls();
      if (name === 'off' || name === 'asis') offCalls = c;
      if ((name === 'noground' || name === 'asisNoground') && offCalls >= 0 && c >= offCalls) throw new Error(`antitile: hiding the ground drew ${c} calls, not fewer than ${offCalls}`);
    };
    const time = (n: number): number => {
      const t: number[] = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        r.frame(1, 0);
        sync();
        t.push(performance.now() - t0);
      }
      // The interquartile mean: performance.now() is coarsened to 0.1 ms here, so a median alone moves in 0.1 ms steps.
      t.sort((a, b) => a - b);
      const mid = t.slice(Math.floor(t.length / 4), Math.ceil((t.length * 3) / 4));
      return mid.reduce((a, b) => a + b, 0) / mid.length;
    };
    const hideHud = (): void => {
      const keep = new Set<Element>();
      for (let e: Element | null = canvas; e; e = e.parentElement) keep.add(e);
      for (const e of Array.from(document.body.querySelectorAll('*'))) {
        if (!keep.has(e) && !e.contains(canvas) && e !== canvas) (e as HTMLElement).style.visibility = 'hidden';
      }
      canvas.style.visibility = 'visible';
    };
    const boot = { x: r.camera.x, y: r.camera.y, zoom: r.camera.zoom };
    const setView = (zoom: number): void => {
      r.camera.x = boot.x;
      r.camera.y = boot.y;
      r.camera.zoom = zoom;
    };
    /** `--t2`: what the page's ground holds -- program key, texture count, the ground textures' GPU bytes, and what the textures cost
     *  on the wire (resource timing's transfer size for every `/textures/` URL). */
    const facts = (): Record<string, unknown> => {
      const u = gm.uniforms;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const texBytes = (t: any): number => {
        const img = t?.image;
        const w = img?.width ?? 0;
        const h = img?.height ?? 0;
        return w > 1 && h > 1 ? Math.round(w * h * 4 * (t.generateMipmaps === false ? 1 : 4 / 3)) : 0;
      };
      let groundGpu = 0;
      for (const k of ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil']) if (u[k]) groundGpu += texBytes(u[k].value);
      const wire = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter((e) => /\/textures\/[^/]*(\/[^/]*)?\.(png|jpg)/.test(e.name) && !/vfx|insignia/.test(e.name))
        .map((e) => [e.name.split('/textures/')[1], e.encodedBodySize || e.transferSize] as const);
      return {
        key: progKey().slice(-30),
        textures: r.renderer.info.memory.textures,
        groundGpuBytes: groundGpu,
        strengths: Object.fromEntries(['uSandStrength', 'uRockStrength', 'uScrubStrength', 'uKnollStrength', 'uSoilStrength'].filter((k) => u[k]).map((k) => [k, u[k].value])),
        wire,
        wireBytes: wire.reduce((a, [, b]) => a + (b as number), 0),
      };
    };
    (window as unknown as { __at: unknown }).__at = { apply, time, setView, hideHud, calls, progKey, facts, draw: () => r.frame(1, 0) };
    return { boot, canvas: [canvas.width, canvas.height] as [number, number], map: [L.sim.width, L.sim.height] as [number, number] };
  });
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};

const report: Record<string, unknown> = {
  conditions: { dpr: DPR, viewport: '1440x900', preset: 'high', rounds: ROUNDS, framesPerCell: FRAMES, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model },
};

// -- Wiring ---------------------------------------------------------------------------------------------------------------------
if (!argv.includes('--no-wiring')) {
  report.wiring = [
    // Round 4: terrain2 is ON BY DEFAULT on arid and green maps at high, so the plain boot draws it and `=0` is today's ground.
    await wiring('beit_sahwan_outskirts', '&antitile&terrain2=0', 'rl-ground-antitile'),
    await wiring('beit_sahwan_outskirts', '', 'rl-ground-t2'),
    await wiring('beit_sahwan_outskirts', '&antitile=0&terrain2=0', 'rl-ground'),
    await wiring('ein_qasab', '&antitile', 'rl-ground-wet-antitile'),
    await wiring('beit_sahwan_outskirts', '&terrain2', 'rl-ground-t2'),
    await wiring('beit_sahwan_outskirts', '&terrain2=0', 'rl-ground'),
    // A rain map refuses `&terrain2` (a warning, not an error): the wet program, unchanged.
    await wiring('ein_qasab', '&terrain2', 'rl-ground-wet'),
  ];
}

// -- terrain2 (`--t2`): today against the CC0 ground with height, two pages per map ---------------------------------------------
if (argv.includes('--t2')) {
  type AtT2 = { apply(c: string): void; time(n: number): number; setView(z: number): void; hideHud(): void; draw(): void; facts(): Record<string, unknown> };
  const at = (p: Page) => (fn: (a: AtT2, arg: unknown) => unknown, x?: unknown) =>
    p.evaluate(([src, a]) => new Function('a', 'x', `return (${src})(a, x)`)((window as unknown as { __at: AtT2 }).__at, a), [fn.toString(), x] as const);
  const t2Report: Record<string, unknown> = {};
  const maps = [...new Set([...TIME_MAPS, ...SHEET_MAPS])];
  for (const mapId of maps) {
    // Round 4: terrain2 is the default on arid and green maps, so "today" is asked for by its A/B switch.
    const A = await boot(mapId, '&terrain2=0');
    const B = await boot(mapId, '&terrain2');
    await install(A.page);
    await install(B.page);
    const fa = (await at(A.page)((a) => a.facts())) as Record<string, unknown>;
    const fb = (await at(B.page)((a) => a.facts())) as Record<string, unknown>;
    console.log(`[t2 facts] ${mapId} today: ${JSON.stringify(fa)}`);
    console.log(`[t2 facts] ${mapId} terrain2: ${JSON.stringify(fb)}`);
    if (!String(fb.key).includes('rl-ground-t2')) await fail(`${mapId}: the &terrain2 page drew program ...${String(fb.key)}`, 1);
    if (String(fa.key).includes('-t2')) await fail(`${mapId}: the plain page drew a terrain2 program`, 1);
    if (B.errors.length > 0) await fail(`${mapId}: the &terrain2 page logged ${B.errors.length} console error(s): ${B.errors[0]}`, 1);
    const row: Record<string, unknown> = { today: fa, terrain2: fb };
    if (TIME_MAPS.includes(mapId)) {
      for (const zoom of TIME_ZOOMS) {
        for (const p of [A.page, B.page]) await at(p)((a, z) => a.setView(z as number), zoom);
        const cells: Record<string, number[]> = { today: [], todayNoground: [], t2: [], t2Noground: [] };
        for (let round = 0; round < ROUNDS; round++) {
          const order: Array<[Page, string, string]> = [
            [A.page, 'asis', 'today'],
            [B.page, 'asis', 't2'],
            [A.page, 'asisNoground', 'todayNoground'],
            [B.page, 'asisNoground', 't2Noground'],
          ];
          if (round % 2 === 1) order.reverse();
          for (const [p, cfg, cell] of order) {
            const ms = (await at(p)((a, x) => {
              const [c, n] = x as [string, number];
              a.apply(c);
              return a.time(n);
            }, [cfg, FRAMES])) as number;
            (cells[cell] as number[]).push(ms);
          }
        }
        for (const p of [A.page, B.page]) await at(p)((a) => a.apply('asis'));
        const m = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, median(v)]));
        const delta = median(cells.t2.map((v, i) => v - (cells.today[i] as number)));
        const gToday = median(cells.today.map((v, i) => v - (cells.todayNoground[i] as number)));
        const gT2 = median(cells.t2.map((v, i) => v - (cells.t2Noground[i] as number)));
        console.log(`[t2 time] ${mapId} z${zoom}: frame today ${m.today.toFixed(2)} ms, terrain2 ${m.t2.toFixed(2)} ms | ground pass today ${gToday.toFixed(2)} ms, terrain2 ${gT2.toFixed(2)} ms | delta (paired) ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} ms | load ${os.loadavg()[0].toFixed(2)}`);
        row[`z${zoom}`] = { medians: m, delta, groundToday: gToday, groundT2: gT2, rounds: cells };
      }
    }
    if (SHEET_MAPS.includes(mapId)) {
      const shots: Array<{ zoom: number; today: string; t2: string }> = [];
      for (const p of [A.page, B.page]) {
        await at(p)((a, keep) => {
          a.hideHud();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if (!keep) (window as any).__lions.renderer.setDebugLayerVisible('fog', false);
        }, KEEP_FOG);
      }
      for (const zoom of ZOOMS) {
        const pair: Record<string, string> = {};
        for (const [p, tag] of [[A.page, 'today'], [B.page, 't2']] as const) {
          await at(p)((a, z) => {
            a.setView(z as number);
            a.apply('asis');
            a.draw();
          }, zoom);
          const file = path.join(out, `${mapId}-z${zoom}-${tag}.png`);
          await p.locator('canvas').first().screenshot({ path: file });
          pair[tag] = file;
        }
        const d = diffPng(pair.today as string, pair.t2 as string);
        console.log(`[t2 shot] ${mapId} z${zoom}: today vs terrain2 ${d.px} px (mean ${d.mean.toFixed(3)})`);
        shots.push({ zoom, today: pair.today as string, t2: pair.t2 as string });
      }
      const img = (f: string): string => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
      const html = `<!doctype html><html><body style="margin:0;font:16px sans-serif">
<h3 style="margin:8px">${mapId}: today (left) vs &amp;terrain2 (right: CC0 tiles with height, height-aware blend, dry-soil patches, hex tiling). Legacy WebGL2 on ANGLE/Metal, preset high, DPR ${DPR}, frozen frames, HUD ${KEEP_FOG ? '' : 'and fog of war '}hidden.</h3>
${shots.map((r) => `<div style="display:flex;gap:6px;margin:6px"><figure style="margin:0"><figcaption>zoom ${r.zoom}, today</figcaption><img width="720" src="${img(r.today)}"></figure><figure style="margin:0"><figcaption>zoom ${r.zoom}, terrain2</figcaption><img width="720" src="${img(r.t2)}"></figure></div>`).join('\n')}
</body></html>`;
      // music-off: exempt -- a static sheet page set from a string (`setContent`), never the game, so it has no audio to seed.
      const sheet = await browser.newPage({ viewport: { width: 1460, height: 400 }, deviceScaleFactor: 2 });
      await sheet.setContent(html, { waitUntil: 'load' });
      const file = path.join(out, `sheet-t2-${mapId}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      await sheet.close();
      console.log(`[t2 sheet] ${file}`);
    }
    t2Report[mapId] = row;
    await A.page.close();
    await B.page.close();
  }
  writeFileSync(path.join(out, 'terrain2.json'), JSON.stringify(t2Report, null, 2));
  console.log(`[done] ${path.join(out, 'terrain2.json')}`);
  await browser.close();
  stop();
  process.exit(0);
}

// -- Timing ----------------------------------------------------------------------------------------------------------------------
for (const mapId of TIME_MAPS) {
  const { page, gpu } = await boot(mapId);
  const facts = await install(page);
  const load0 = os.loadavg()[0];
  const rows: Record<string, Record<string, number[]>> = {};
  for (const zoom of TIME_ZOOMS) {
    await page.evaluate((z) => (window as unknown as { __at: { setView(z: number): void } }).__at.setView(z), zoom);
    const cells: Record<string, number[]> = { off: [], on: [], full: [], noground: [] };
    const callsOf: Record<string, number> = {};
    for (let round = 0; round < ROUNDS; round++) {
      const order = round % 2 === 0 ? ['off', 'on', 'full', 'noground'] : ['noground', 'full', 'on', 'off'];
      for (const cfg of order) {
        const ms = await page.evaluate(
          ([c, n]) => {
            const at = (window as unknown as { __at: { apply(c: string): void; time(n: number): number; calls(): number } }).__at;
            at.apply(c as string);
            return [at.time(n as number), at.calls()];
          },
          [cfg, FRAMES] as const
        );
        (cells[cfg] as number[]).push(ms[0] as number);
        callsOf[cfg] = ms[1] as number;
      }
    }
    await page.evaluate(() => (window as unknown as { __at: { apply(c: string): void } }).__at.apply('off'));
    rows[`z${zoom}`] = cells;
    const m = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, median(v)]));
    const pairedOn = median(cells.on.map((v, i) => v - (cells.off[i] as number)));
    const pairedGround = median(cells.off.map((v, i) => v - (cells.noground[i] as number)));
    const pairedFull = median(cells.full.map((v, i) => v - (cells.off[i] as number)));
    console.log(
      `[time] ${mapId} (${facts.map.join('x')}) z${zoom} on ${gpu} | off ${m.off.toFixed(2)} ms, on ${m.on.toFixed(2)} ms, noground ${m.noground.toFixed(2)} ms | ` +
        `ground pass (off - noground, paired) ${pairedGround.toFixed(2)} ms -> with anti-tile ${(pairedGround + pairedOn).toFixed(2)} ms | ` +
        `anti-tile delta (on - off, paired) ${pairedOn >= 0 ? '+' : ''}${pairedOn.toFixed(2)} ms, all 15 taps (full - off) ${pairedFull >= 0 ? '+' : ''}${pairedFull.toFixed(2)} ms | ` +
        `calls off ${callsOf.off} on ${callsOf.on} full ${callsOf.full} noground ${callsOf.noground}`
    );
    report[`${mapId}-z${zoom}`] = { gpu, map: facts.map, canvas: facts.canvas, boot: facts.boot, medians: m, pairedOn, pairedFull, pairedGround, rounds: cells, calls: callsOf };
  }
  const load1 = os.loadavg()[0];
  console.log(`[time] ${mapId}: load average ${load0.toFixed(2)} -> ${load1.toFixed(2)} (1-min), canvas ${facts.canvas.join('x')}`);
  (report[`${mapId}-load`] as unknown) = [load0, load1];
  await page.close();
}

// -- Sheets ----------------------------------------------------------------------------------------------------------------------
const shots: Array<{ map: string; zoom: number; off: string; on: string }> = [];
for (const mapId of SHEET_MAPS) {
  const { page } = await boot(mapId);
  await install(page);
  await page.evaluate((keepFog) => {
    (window as unknown as { __at: { hideHud(): void } }).__at.hideHud();
    // The fog of war hidden for the sheets (the `fog` layer: every on-map sample reads as seen), so the ground is what is judged.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!keepFog) (window as any).__lions.renderer.setDebugLayerVisible('fog', false);
  }, KEEP_FOG);
  for (const zoom of ZOOMS) {
    const pair: Record<string, string> = {};
    for (const cfg of ['off', 'on', 'full']) {
      await page.evaluate(
        ([z, c]) => {
          const at = (window as unknown as { __at: { setView(z: number): void; apply(c: string): void; draw(): void } }).__at;
          at.setView(z as number);
          at.apply(c as string);
          at.draw();
        },
        [zoom, cfg] as const
      );
      const file = path.join(out, `${mapId}-z${zoom}-${cfg}.png`);
      await page.locator('canvas').first().screenshot({ path: file });
      pair[cfg] = file;
      console.log(`[shot] ${file}`);
    }
    shots.push({ map: mapId, zoom, off: pair.off as string, on: pair.on as string });
    // The skip is exact (`antiTileBlendGlsl`): the skipping and all-taps programs must draw the same frame.
    const skipVsFull = diffPng(pair.on as string, pair.full as string);
    const offVsOn = diffPng(pair.off as string, pair.on as string);
    console.log(`[diff] ${mapId} z${zoom}: on vs full ${skipVsFull.px} px (mean ${skipVsFull.mean.toFixed(4)}); off vs on ${offVsOn.px} px (mean ${offVsOn.mean.toFixed(3)})`);
    report[`${mapId}-z${zoom}-diff`] = { skipVsFull, offVsOn };
  }
  await page.close();
}

// One sheet per map: rows are zooms, columns off | on, at half size.
for (const mapId of SHEET_MAPS) {
  const rows = shots.filter((s) => s.map === mapId);
  if (rows.length === 0) continue;
  const img = (f: string): string => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
  const html = `<!doctype html><html><body style="margin:0;font:16px sans-serif">
<h3 style="margin:8px">${mapId}: &amp;antitile off (left) vs on (right). Legacy WebGL2 on ANGLE/Metal, preset high, DPR ${DPR}, frozen frame, HUD ${KEEP_FOG ? '' : 'and fog of war '}hidden.</h3>
${rows
  .map(
    (r) => `<div style="display:flex;gap:6px;margin:6px"><figure style="margin:0"><figcaption>zoom ${r.zoom}, off</figcaption><img width="720" src="${img(r.off)}"></figure>
<figure style="margin:0"><figcaption>zoom ${r.zoom}, on</figcaption><img width="720" src="${img(r.on)}"></figure></div>`
  )
  .join('\n')}
</body></html>`;
  // music-off: exempt -- a static sheet page set from a string (`setContent`), never the game, so it has no audio to seed.
  const sheet = await browser.newPage({ viewport: { width: 1460, height: 400 }, deviceScaleFactor: 2 });
  await sheet.setContent(html, { waitUntil: 'load' });
  const file = path.join(out, `sheet-${mapId}.png`);
  await sheet.screenshot({ path: file, fullPage: true });
  await sheet.close();
  console.log(`[sheet] ${file}`);
}

writeFileSync(path.join(out, 'antitile-spike.json'), JSON.stringify(report, null, 2));
console.log(`[done] ${path.join(out, 'antitile-spike.json')}`);
await browser.close();
stop();
process.exit(0);
