/**
 * GH-1780 probe (report only, never a gate): what does the minimap's ground photograph depend on at capture time?
 *
 * Boots a gated scenario in N fresh pages EXACTLY the way the visual gate does (its URL, its capture script, its freeze), and then,
 * in the page, reads the photograph the capture used (the renderer's memo) and a FRESH photograph taken at the frozen tick, and
 * prints a hash of each beside the clocks the scene holds. If the memos differ between pages while the fresh photographs agree, the
 * capture kept a stale memo and the fix is to retake it at the frozen tick; if the fresh ones differ too, something in the scene
 * still moves and the clocks beside the hashes say which.
 *
 *   npx tsx src/perf/minimap-photo-probe.ts [--port=<n>] [--runs=4] [--scenario=rubble,open-ground]
 *
 * Starts (and stops, by process group) its own dev server on that port unless one already answers there; never kills one it did not
 * start. SwiftShader, music off, one browser at a time.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { captureScript, SCENARIOS, threeUrl } from '../golden-diff/capture-protocol';
import { CAPTURE_VIEWPORT, capture, ensureDevServer, stopDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const arg = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
// port.ts's door (every harness that starts a dev server claims its port: tools/src/ui-review/port-census.test.ts): `--port=<n>`,
// else MINIMAP_PHOTO_PROBE_PORT, else 5192; refused when something else already holds it.
const port = await claimPort('minimap-photo-probe', 'MINIMAP_PHOTO_PROBE_PORT', 5192);
const runs = Number(arg('runs', '4'));
const wanted = arg('scenario', 'rubble,open-ground').split(',');
const outDir = path.resolve(arg('out-dir', '.superpowers/minimap-photo-probe'));
const repoRoot = path.resolve(import.meta.dirname, '../../..');

const READ = `(async () => {
  const r = window.__lions.renderer;
  const hex = async (img) => {
    if (!img) return 'null';
    const d = await crypto.subtle.digest('SHA-256', img.data);
    return Array.from(new Uint8Array(d)).slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
  };
  const num = (v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);
  const clocks = () => ({
    tick: window.__lions.sim.tickCount,
    simSwayTime: num(r.sway.time.value),
    decalNowSec: r.decalMaterial ? num(r.decalMaterial.uniforms.uNowSec.value) : null,
    disturbAmp: num(r.disturbU.amp.value),
    windMode: num(r.windU.mode.value),
    zoom: num(r.camera.zoom),
    camX: num(r.camera.x),
    camY: num(r.camera.y),
    // The FRAME clock and what is alive on it: the photograph sees the whole map, the 3D frame a window.
    smokeClockMs: num(r.smokeClockMs),
    flipbookNowMs: r.flipbook ? num(r.flipbook.nowMs) : null,
    flashLights: r.flashLights ? r.flashLights.liveCount : null,
    particlesLive: r.particleSystem ? r.particleSystem.live : null,
    shroudsLive: r.collapseShrouds ? r.collapseShrouds.liveCount : null,
    decalsPersistent: r.decalsPersistent ? r.decalsPersistent.liveCount : null,
  });
  const px = r.groundPhotoPx;
  const memo = r.groundPhoto;
  const out = { photoPx: px, memoSha: await hex(memo), memoClocks: clocks() };
  r.invalidateGroundPhoto();
  const fresh = r.captureGroundAlbedo(px || 210);
  out.freshSha = await hex(fresh);
  r.invalidateGroundPhoto();
  const fresh2 = r.captureGroundAlbedo(px || 210);
  out.fresh2Sha = await hex(fresh2);
  out.freshClocks = clocks();
  return JSON.stringify(out);
})()`;

const child = await ensureDevServer(port, repoRoot, 'minimap-photo-probe');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
try {
  for (const id of wanted) {
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new Error(`no scenario "${id}"`);
    for (let r = 0; r < runs; r++) {
      const dir = path.join(outDir, id);
      mkdirSync(dir, { recursive: true });
      const page = await browser.newPage({ viewport: { ...CAPTURE_VIEWPORT } });
      await page.addInitScript(musicOffInitScript());
      await capture(page, threeUrl(port, scenario), captureScript(scenario), path.join(dir, `r${r + 1}.png`), `probe/${id}`, scenario.mission !== undefined);
      const read = JSON.parse(String(await page.evaluate(READ))) as Record<string, unknown>;
      console.log(`${id} r${r + 1}: ${JSON.stringify(read)}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  stopDevServer(child, 'minimap-photo-probe');
}
process.exit(0);
