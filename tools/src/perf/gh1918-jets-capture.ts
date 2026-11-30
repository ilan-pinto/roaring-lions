/**
 * GH-1918's before/after crops, for the lead's look: TEMPORARY, removed from the branch before its PR is opened.
 *
 * One mortar bomb, one 155 mm round and one bomb, each landing ALONE on the open north band of `tutorial_ground`, through the
 * renderer's own landing paths, photographed at +250, +500, +1000 and +3000 ms, in the game's dimetric view ("side") and
 * straight down ("top": the one orthographic camera re-aimed after `threeCamera()` builds it, a probe-only view), at play zoom
 * (1) and close (2.5). HUD off, fog-of-war and overlays hidden, the frame loop frozen and frames pumped by hand at 60 fps. Each
 * class lands only after the previous one's dust has had 14 s to clear, at its own spot 16 tiles from the next.
 *
 * It runs the SAME impacts on two trees, one after the other, on one port: `--before=<tree>` (the branch's base, e.g. a worktree
 * at this commit's parent) and the tree this file is in. Then it builds one sheet per class, view and zoom (12): today on top,
 * the branch below, columns +250 / +500 / +1000 / +3000 ms. Metal only (it refuses anything else); `high`; 1440x900 CSS px at
 * DPR 2; music off. A port something already holds is refused, so it never photographs someone else's server.
 *
 *   git worktree add --detach ../gh1918-before <branch>~1 && (cd ../gh1918-before && pnpm install --frozen-lockfile)
 *   cd tools && npx tsx src/perf/gh1918-jets-capture.ts --before=../../gh1918-before --out=<dir> [--port=5183]
 *
 * Writes <out>/raw/<before|after>-<class>-<side|top>-z<1|2.5>-t<ms>.png, <out>/gh1918-<class>-<view>-z<zoom>.png and
 * <out>/conditions.txt. About 3 minutes a tree. `--sheets-only` rebuilds the sheets from <out>/raw without a browser.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { musicOffInitScript } from '../ui-review/music-off';

const arg = (n: string, d = ''): string => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const OUT = path.resolve(arg('out', 'gh1918-crops'));
const BEFORE = arg('before');
const PORT = Number(arg('port', '5183'));
const HERE = path.resolve(process.cwd().replace(/[\\/]tools$/, ''));
const TIMES_MS = [250, 500, 1000, 3000];
const CLASSES = ['mortar', '155mm', 'bomb'] as const;

// [label, x, y, the landing call]
const SHOTS: [(typeof CLASSES)[number], number, number, string][] = [
  ['mortar', 8, 41, `r.spawnShellLandingAt('mortar', 8, 41, { cls: 'mortar', splash: 1.8 }, 0, 101)`],
  ['155mm', 24, 41, `r.spawnShellLandingAt('mortar', 24, 41, { cls: 'heavy_artillery', splash: 2.4 }, 0, 201)`],
  ['bomb', 40, 41, `r.onStrike({ x: 40 * 65536, y: 41 * 65536, tick: L.sim.tickCount, profile: 0 })`],
];

const TOP_PATCH = `(() => {
  const r = window.__lions.renderer;
  if (r.__topPatched) return 'already';
  const orig = r.threeCamera.bind(r);
  r.threeCamera = () => {
    const c = orig();
    if (!window.__top) return c;
    const d = new c.position.constructor(); c.getWorldDirection(d);
    const t = -c.position.y / d.y;
    const tx = c.position.x + d.x * t, tz = c.position.z + d.z * t;
    c.position.set(tx, 150, tz); c.up.set(0, 0, -1); c.lookAt(tx, 0, tz); c.updateMatrixWorld(true);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    return c;
  };
  r.__topPatched = true;
  return 'ok';
})()`;

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => (s.destroy(), resolve(false)));
    s.once('error', () => resolve(true));
  });
}

async function captureTree(root: string, tag: 'before' | 'after', log: string[]): Promise<void> {
  if (!(await portFree(PORT))) throw new Error(`port ${PORT} is already held: refusing to photograph someone else's server`);
  const { ensureDevServer, stopDevServer, readUnmaskedRenderer } = await import('../golden-diff/browser');
  const { FREEZE_FRAME_LOOP_SCRIPT, hideHudExceptCanvas } = await import('../golden-diff/capture-protocol');
  const server = await ensureDevServer(PORT, root, `gh1918-${tag}`);
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'] });
  try {
    const gpu = await readUnmaskedRenderer(browser);
    if (!/Metal/i.test(gpu)) throw new Error(`asked for Metal, got ${gpu}`);
    log.push(`${tag}: ${root}; ${gpu}`);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await page.addInitScript(musicOffInitScript({}, { quality: 'high' }));
    page.setDefaultTimeout(300_000);
    await page.goto(`http://localhost:${PORT}/?sandbox=tutorial_ground`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
    await page.waitForTimeout(5000);
    await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
    await page.evaluate(hideHudExceptCanvas);
    await page.evaluate(TOP_PATCH);
    const pump = (ms: number): Promise<unknown> =>
      page.evaluate(`(() => { const r = window.__lions.renderer; for (let i = 0; i < ${Math.round((ms * 60) / 1000)}; i++) r.frame(1, 1000 / 60); })()`);
    for (const [name, x, y, call] of SHOTS) {
      await page.evaluate(`(() => { const r = window.__lions.renderer; r.camera.x = ${x}; r.camera.y = ${y}; r.camera.zoom = 1; r.setDebugLayerVisible('overlays', false); r.setDebugLayerVisible('fog', false); r.frame(1, 0); })()`);
      await page.evaluate(`(() => { const L = window.__lions, r = L.renderer; ${call}; return 'ok'; })()`);
      let at = 0;
      for (const t of TIMES_MS) {
        await pump(t - at);
        at = t;
        for (const view of ['side', 'top']) {
          for (const zoom of [1, 2.5]) {
            await page.evaluate(`(() => { window.__top = ${view === 'top'}; const r = window.__lions.renderer; r.camera.x = ${x}; r.camera.y = ${y}; r.camera.zoom = ${zoom}; r.frame(1, 0); })()`);
            await page.screenshot({ path: path.join(OUT, 'raw', `${tag}-${name}-${view}-z${zoom}-t${t}.png`) });
          }
        }
      }
      await page.evaluate('window.__top = false');
      await pump(14000 - at);
    }
  } finally {
    await browser.close();
    stopDevServer(server, `gh1918-${tag}`);
  }
}

/** One sheet: rows before/after, columns the four times; each tile a crop round the impact, scaled to 480 px wide. */
function sheet(name: string, view: string, zoom: string): string {
  const [cw, ch] = zoom === '1' ? [1100, 900] : [1800, 1400];
  const cy = ({ 'side-1': 420, 'top-1': 450, 'side-2.5': 250, 'top-2.5': 200 } as Record<string, number>)[`${view}-${zoom}`]!;
  const k = cw / 480;
  const w = 480;
  const h = Math.floor(ch / k);
  const G = 8;
  const o = new PNG({ width: 4 * w + 5 * G, height: 2 * h + 3 * G });
  o.data.fill(255);
  ['before', 'after'].forEach((tag, r) =>
    TIMES_MS.forEach((t, c) => {
      const im = PNG.sync.read(fs.readFileSync(path.join(OUT, 'raw', `${tag}-${name}-${view}-z${zoom}-t${t}.png`)));
      const x0 = Math.floor((im.width - cw) / 2);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const si = ((cy + Math.floor(y * k)) * im.width + x0 + Math.floor(x * k)) * 4;
          const di = ((G + r * (h + G) + y) * o.width + G + c * (w + G) + x) * 4;
          for (let q = 0; q < 4; q++) o.data[di + q] = im.data[si + q]!;
        }
    })
  );
  const file = path.join(OUT, `gh1918-${name}-${view}-z${zoom}.png`);
  fs.writeFileSync(file, PNG.sync.write(o));
  return file;
}

async function main(): Promise<void> {
  const sheetsOnly = process.argv.includes('--sheets-only');
  if (!BEFORE && !sheetsOnly) throw new Error('--before=<tree> is required: the branch base, served for the top row');
  fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
  const log = ['GH-1918 crops: 1440x900 CSS px at DPR 2, quality high, music off, sandbox tutorial_ground north band, HUD off, fog and overlays hidden, frames pumped at 60 fps; "top" is a probe-only straight-down camera'];
  if (!sheetsOnly) {
    await captureTree(path.resolve(BEFORE), 'before', log);
    await captureTree(HERE, 'after', log);
  }
  for (const name of CLASSES) for (const view of ['side', 'top']) for (const zoom of ['1', '2.5']) log.push(sheet(name, view, zoom));
  log.push('each sheet: top row before, bottom row after; columns +250, +500, +1000, +3000 ms after the impact');
  fs.writeFileSync(path.join(OUT, 'conditions.txt'), log.join('\n') + '\n');
  console.log(log.join('\n'));
}
main().then(() => process.exit(0), (e: unknown) => { console.error(e); process.exit(1); });
