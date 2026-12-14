/**
 * GH-2030: the draw-call census of clone-built buildings, before and after they draw as instanced sets.
 *
 *   pnpm perf:building-census -- --port=5267 --maps=milh_flats_l,beit_sahwan_outskirts --views="centre,1;centre,0.5"
 *
 * Boots `?sandbox=<map>` on SwiftShader (the CI rasteriser: a count is the same there as on Metal, because what a frame
 * submits is decided on the CPU) in ONE page per map, freezes the app's loop, and for each view reads `renderer.info`
 * for one frame in two arms at the same tick and camera:
 *
 *   clones     `debugBuildingInstancing(false)`: houses, sheds, concrete and pump houses as one clone each (the pre-GH-2030 path)
 *   instanced  `debugBuildingInstancing(true)`:  the shipped path (walls stay instanced in both arms)
 *
 * and, in each arm, again with the `buildings` debug layer hidden. BUILDING CALLS are the difference: what the layer
 * submits, shadow pass included, and nothing else (units, ground, decor and FX are untouched). Triangles likewise.
 * `--max-instanced=<n>` fails the run when any view's instanced building calls exceed n (the falsification: run with 1).
 *
 * A count, not a time: the 0.0036 ms a call plus 0.65 ns a triangle of GH-2017 prices it. Never a frame-time claim.
 */
import { chromium } from 'playwright';
import path from 'node:path';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';

const args = process.argv.slice(2);
const arg = (n: string, d: string): string => (args.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const LEAD_PORT = 5177;
const root = path.resolve(arg('root', process.cwd()));
const portArg = args.find((a) => a.startsWith('--port='));
if (portArg !== undefined && Number(portArg.slice(7)) === LEAD_PORT) {
  console.error(`[building-census] refusing port ${LEAD_PORT}: it is the lead's dev server`);
  process.exit(2);
}
const port = await claimPort('building-census', 'BUILDING_CENSUS_PORT', 5267);
if (port === LEAD_PORT) {
  console.error(`[building-census] refusing port ${LEAD_PORT}: it is the lead's dev server`);
  process.exit(2);
}
const maps = arg('maps', 'milh_flats_l').split(',');
const views = arg('views', 'centre,1;centre,0.5')
  .split(';')
  .map((v) => v.split(','))
  .map(([marker, zoom]) => ({ marker, zoom: Number(zoom) }));
const maxInstanced = Number(arg('max-instanced', 'Infinity'));
const quality = arg('quality', 'high') as 'high' | 'medium' | 'low';

const stop = devServerStopper(await ensureDevServer(port, root, 'building-census'), 'building-census');
// `--chromium=<path>`: a browser build the installed Playwright was not bundled with (a cloud container's /opt/pw-browsers/chromium).
const chromiumPath = arg('chromium', '');
const browser = await chromium.launch({
  headless: true,
  args: gpuLaunchArgs('swiftshader'),
  ...(chromiumPath === '' ? {} : { executablePath: chromiumPath }),
});
let failed = false;
const rows: string[] = [];
try {
  for (const map of maps) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    try {
      await page.addInitScript(musicOffInitScript({}, { quality }));
      await page.addInitScript('window.__name = (f) => f;');
      await page.goto(`http://localhost:${port}/?sandbox=${map}`, {
        waitUntil: 'load',
      });
      await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, {
        timeout: 240000,
      });
      await page.waitForTimeout(4000);
      const gpu = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
      });
      if (!/swiftshader/i.test(gpu)) {
        console.error(`building-census: ${map}: expected SwiftShader, got "${gpu}"`);
        process.exitCode = 2;
        await page.close();
        break;
      }
      await page.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      await page.waitForTimeout(500);
      for (const v of views) {
        const r = await page.evaluate(
          async ([marker, zoom]) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const L = (window as any).__lions;
            const rr = L.renderer;
            const at = /^@(-?[\d.]+):(-?[\d.]+)$/.exec(marker);
            if (at) {
              rr.camera.x = Number(at[1]);
              rr.camera.y = Number(at[2]);
            } else if (!L.goto(marker)) {
              // Not every map names a `centre` marker: the middle of the grid is the same view.
              if (marker !== 'centre') throw new Error(`marker ${marker} not on this map`);
              rr.camera.x = rr.sim.width / 2;
              rr.camera.y = rr.sim.height / 2;
            }
            rr.camera.zoom = zoom;
            const info = rr.renderer.info;
            const read = (): { calls: number; tris: number } => {
              for (let i = 0; i < 12; i++) rr.frame(1, 16);
              info.autoReset = false;
              info.reset();
              rr.frame(1, 16);
              const o = {
                calls: info.render.calls as number,
                tris: info.render.triangles as number,
              };
              info.autoReset = true;
              return o;
            };
            const arm = (
              instanced: boolean
            ): {
              all: { calls: number; tris: number };
              none: { calls: number; tris: number };
            } => {
              rr.debugBuildingInstancing(instanced);
              rr.setDebugLayerVisible('buildings', true);
              const all = read();
              rr.setDebugLayerVisible('buildings', false);
              const none = read();
              rr.setDebugLayerVisible('buildings', true);
              return { all, none };
            };
            const clones = arm(false);
            const inst = arm(true);
            const again = arm(true);
            const st = rr.structureInstances;
            return {
              clones,
              inst,
              again,
              instanceMeshes: st ? [...st.meshes()].length : -1,
            };
          },
          [v.marker, v.zoom] as const
        );
        const b = (a: { all: { calls: number; tris: number }; none: { calls: number; tris: number } }) => ({
          calls: a.all.calls - a.none.calls,
          tris: a.all.tris - a.none.tris,
        });
        const c = b(r.clones);
        const i = b(r.inst);
        const j = b(r.again);
        const line = `[building-census] ${map} ${v.marker} z${v.zoom}: building calls ${c.calls} -> ${i.calls} (total ${r.clones.all.calls} -> ${r.inst.all.calls})  tris ${(c.tris / 1000).toFixed(0)}k -> ${(i.tris / 1000).toFixed(0)}k  | control (instanced twice) ${i.calls}/${j.calls}  gpu "${gpu}"`;
        console.log(line);
        rows.push(line);
        if (i.calls !== j.calls) failed = true;
        if (i.calls > maxInstanced) failed = true;
      }
    } catch (err) {
      // A map the sandbox cannot boot is reported and counted, never allowed to end the sweep silently.
      const line = `[building-census] ${map}: FAILED ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`;
      console.log(line);
      rows.push(line);
      failed = true;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  stop();
}
if (failed) process.exitCode = 1;
