/**
 * GH-2053 (Visual A5): read the never-seen fog tier off a capture, with and without the floor.
 *
 *   npx tsx src/perf/fog-floor-measure.ts --port=<n> --attach [--scenario=fog-floor,fogged] [--runs=1] [--out-dir=...]
 *   Output lands in --out-dir, read from the repo root (default .superpowers/fog-floor-measure there), wherever the tool is run from (GH-2448).
 *
 * The gate's own capture (URL, capture script, freeze, zero-time repaint), then the page's own fog grid and `worldToScreen` say which
 * tiles are never seen, explored-free and in sight (`golden-diff/fog-floor.ts`), and the frame is read at those points, once as shipped and
 * once with the `fog` layer hidden (every tile read as seen). It prints the mean sRGB of never-seen ground, the same ground with the fog
 * off, and in-sight ground. Report-only: the verdict lives in the gate (`FogFloorSpec`), this is how its numbers were taken.
 *
 * Drives a dev server the CALLER started on that port, confirmed by `--attach`; starts none and kills none.
 */
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { captureScript, layerToggleScript, REPAINT_SCRIPT, SCENARIOS, threeUrl } from '../golden-diff/capture-protocol';
import { CAPTURE_VIEWPORT, capture, launchCaptureBrowser, readUnmaskedRenderer, rephotograph } from '../golden-diff/browser';
import { evaluateFogFloor, FOG_FLOOR_TEL_MARUM_SPEC, FOG_PROBE_SCRIPT, lumaOf, readFogFloor, type FogProbePoint } from '../golden-diff/fog-floor';
import { musicOffInitScript } from '../ui-review/music-off';
import { requireAttach } from '../ui-review/port';

const arg = (n: string, d: string): string => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const port = Number(arg('port', ''));
if (!port) throw new Error('--port=<n> is required: the dev server this measures against');
await requireAttach('fog-floor-measure', [port]);
const runs = Number(arg('runs', '1'));
const wanted = arg('scenario', 'fog-floor').split(',');
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = path.resolve(REPO_ROOT, arg('out-dir', '.superpowers/fog-floor-measure'));

const readPng = (file: string): { data: Uint8Array; width: number; height: number } => {
  const png = PNG.sync.read(readFileSync(file));
  return { data: png.data, width: png.width, height: png.height };
};

const browser = await launchCaptureBrowser();
console.log(`renderer: ${await readUnmaskedRenderer(browser)}`);
try {
  for (const id of wanted) {
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new Error(`no scenario "${id}"`);
    for (let r = 0; r < runs; r++) {
      const dir = path.join(outDir, id, `r${r + 1}`);
      mkdirSync(dir, { recursive: true });
      const page = await browser.newPage({ viewport: { ...CAPTURE_VIEWPORT } });
      await page.addInitScript(musicOffInitScript());
      const res = await capture(page, threeUrl(port, scenario), captureScript(scenario), path.join(dir, 'current.png'), `fog-floor-measure/${id}`, scenario.mission !== undefined);
      const shownFile = path.join(dir, 'shown.png');
      await rephotograph(page, REPAINT_SCRIPT, shownFile, res.rect);
      const probe = JSON.parse((await page.evaluate(FOG_PROBE_SCRIPT)) as string) as { points: FogProbePoint[] };
      const revealedFile = path.join(dir, 'revealed.png');
      await rephotograph(page, layerToggleScript('fog', false), revealedFile, res.rect);
      const shown = readPng(shownFile);
      const revealed = readPng(revealedFile);
      const at = (img: { data: Uint8Array; width: number }, x: number, y: number): [number, number, number] => {
        const cx = Math.round(x * res.dpr);
        const cy = Math.round(y * res.dpr);
        const i = (cy * img.width + cx) * 4;
        return [img.data[i], img.data[i + 1], img.data[i + 2]];
      };
      for (const state of ['never', 'explored', 'visible'] as const) {
        const pts = probe.points.filter((p) => p.state === state);
        if (pts.length === 0) {
          console.log(`${id} r${r + 1} ${state}: 0 points`);
          continue;
        }
        const sum = (img: { data: Uint8Array; width: number }): number[] => {
          const t = [0, 0, 0];
          for (const p of pts) at(img, p.x, p.y).forEach((c, k) => (t[k] += c));
          return t.map((c) => c / pts.length);
        };
        const s = sum(shown);
        const v = sum(revealed);
        console.log(
          `${id} r${r + 1} ${state}: ${pts.length} points  shown ${s.map((c) => c.toFixed(1)).join('/')} (luma ${lumaOf(s[0], s[1], s[2]).toFixed(1)})  ` +
            `fog off ${v.map((c) => c.toFixed(1)).join('/')} (luma ${lumaOf(v[0], v[1], v[2]).toFixed(1)})  ratio ${(lumaOf(s[0], s[1], s[2]) / lumaOf(v[0], v[1], v[2])).toFixed(2)}`
        );
      }
      const reading = readFogFloor(shown, revealed, probe.points, FOG_FLOOR_TEL_MARUM_SPEC, res.dpr);
      const verdict = evaluateFogFloor(reading, FOG_FLOOR_TEL_MARUM_SPEC);
      console.log(
        `${id} r${r + 1} GATE READING: never ${reading.neverPoints} (floorable ${reading.floorable}) mean ${reading.neverMeanRgb.map((c) => c.toFixed(1)).join('/')} luma ${reading.neverMeanLuma.toFixed(1)}, ` +
          `fog off ${reading.revealedMeanLuma.toFixed(1)}, in sight ${reading.visibleMeanLuma.toFixed(1)} (${reading.visiblePoints}) -> ${verdict.ok ? 'PASS' : 'FAIL'} ${verdict.failures.join(' | ')}`
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
}
