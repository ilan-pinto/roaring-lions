// GH-3424: which GPU programs does the first full zoom-out compile?
//
//   npx tsx tools/src/perf/zoom-programs.ts [--maps=milh_flats_l,long_crest] [--gpu=metal|swiftshader] [--port=5292] [--out=<json>]
//
// Boots each map in free play, lets the game run a few seconds at the start view, freezes the frame loop, zooms right out
// (`ZOOM_MIN`, 0.35) and draws a few frames by hand. Every program three compiles after the freeze is printed with the
// object, material and pass that asked for it: a player would have waited for it.
//
// Each map is booted three times. The first (`prime`) is thrown away: the operating system keeps compiled shaders between
// browser launches, so without it the first arm would pay for them and the second would not. Then `without`, with the call to `warmScenePrograms` cut out of the served module, and `with`, as
// built. Any program compiled by the zoom-out in the `with` arm is exit 1. `firstFrameMs` runs in both arms from the call's
// place in the first frame, through that frame's draw, to the moment every program has linked, so their difference is what
// the warm-up adds to the load. One load each: read it as a size, not a precise figure.
//
// It serves its own tree on `--port` (a port something holds is refused), runs headless and starts with music off.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const TAG = 'zoom-programs';
const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const maps = flag('maps', 'milh_flats_l,long_crest').split(',').filter(Boolean);
const gpu = resolveGpuBackend(process.argv, process.platform);

/** Runs in the page: freeze, zoom out, draw, and report the programs that appeared. */
const PROBE = `(async () => {
  const L = window.__lions, r = L.renderer, gl = r.renderer;
  const raf = () => new Promise((d) => requestAnimationFrame(d));
  window.__lionsFreezeLoop = true;
  await raf(); await raf();
  const top = () => (gl.info.programs || []).reduce((t, p) => Math.max(t, p.id), -1);
  const atLoad = top();
  const before = (gl.info.programs || []).map((p) => p.cacheKey);
  const asked = new Map();
  // What the scene holds as the camera starts to move, so a straggler says whether the load could have compiled it.
  const held = new Set();
  const scene0 = r.scene;
  scene0.traverse((o) => held.add(o));
  const draw = gl.renderBufferDirect;
  gl.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const was = top();
    const out = draw.apply(this, arguments);
    for (const p of gl.info.programs || []) {
      if (p.id <= was) continue;
      let owner = object, path = [];
      for (; owner && path.length < 4; owner = owner.parent) path.push(owner.name || owner.type);
      asked.set(p.id, {
        object: path.join(' < '), role: object.userData && object.userData.rl_role,
        kind: [object.isSkinnedMesh && 'skinned', object.isInstancedMesh && 'instanced', object.isBatchedMesh && 'batched'].filter(Boolean).join(' '),
        material: (material.name || '') + ' ' + material.type, transparent: material.transparent, side: material.side,
        map: material.map ? (material.map.name || '') + ' ' + ((material.map.image && material.map.image.width) || '?') + 'px' : false,
        camera: camera.type, inSceneAtLoad: held.has(object), attributes: Object.keys(geometry.attributes).join(' '),
        vertices: geometry.attributes.position.count, at: object.getWorldPosition(object.position.clone()).toArray().map(Math.round),
        userData: Object.keys(object.userData || {}).join(' '), renderOrder: object.renderOrder,
      });
    }
    return out;
  };
  r.camera.zoom = 0.35;
  const frameMs = [], pixel = new Uint8Array(4), c2 = gl.getContext();
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    r.frame(1, 16.7);
    c2.readPixels(0, 0, 1, 1, c2.RGBA, c2.UNSIGNED_BYTE, pixel);
    frameMs.push(Math.round(performance.now() - t));
    await raf();
  }
  gl.renderBufferDirect = draw;
  const scene = r.programWarmer && r.programWarmer.byKey.get('scene');
  // Where a new program's key first differs from the closest key that existed at load.
  const nearest = (key) => {
    const a = key.split(',');
    let best = null;
    for (const k of before) {
      const b = k.split(',');
      if (b.length !== a.length || b[0] !== a[0]) continue;
      const diff = a.map((v, i) => v === b[i] ? null : i + ':' + b[i] + '>' + v).filter(Boolean);
      if (!best || diff.length < best.length) best = diff;
    }
    return best ? best.map((d) => d.slice(0, 80)) : ['no program of this shader at load'];
  };
  const programs = (gl.info.programs || []).filter((p) => p.id > atLoad)
    .map((p) => ({ name: p.name, shader: p.cacheKey.split(',', 1)[0].slice(0, 40), differs: nearest(p.cacheKey), ...(asked.get(p.id) || { object: 'not from a draw' }) }));
  const keys = (gl.info.programs || []).map((p) => p.name + ',' + p.cacheKey);
  return { atLoad: before.length, programs, keys, frameMs, firstFrameMs: window.__gh3424FirstFrameMs, sceneWarm: scene || null,
    renderer: (() => { const c = gl.getContext(), e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })() };
})()`;

/** The warm-up's one call in the served module, and what each arm puts in its place (the same wait around it in both). */
const CALL = 'this.warmScenePrograms();';
// The microtask runs when the frame's own call stack is done, so after its draw.
const timed = (call: string): string =>
  `if (!window.__gh3424Clock) { window.__gh3424Clock = true; const t = performance.now(), gl = this.renderer; ` +
  `queueMicrotask(() => { const c = gl.getContext(); for (const p of gl.info.programs) c.getProgramParameter(p.program, c.LINK_STATUS); ` +
  `window.__gh3424FirstFrameMs = Math.round(performance.now() - t); }); } ${call}`;
const ARMS = [
  ['without', timed('')],
  ['with', timed(CALL)],
] as const;

interface Report {
  atLoad: number;
  /** Every program in the cache after the zoom-out, as `name,cacheKey`. */
  keys: string[];
  renderer: string;
  frameMs: number[];
  firstFrameMs: number;
  sceneWarm: { programs: number; ms: number } | null;
  programs: { name: string; object: string; material?: string; kind?: string; camera?: string }[];
}

const port = await claimPort(TAG, 'ZOOM_PROGRAMS_PORT', 5292);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const stopServer = devServerStopper(await ensureDevServer(port, root, TAG), TAG);
const reports: Record<string, Report> = {};
let late = 0;
let browser: Browser | undefined;
try {
  for (const map of maps) {
    for (const [arm, body] of [['prime', timed(CALL)], ...ARMS] as const) {
      // A browser each, with its own program caches off; the system keeps its shader cache across them (hence `prime`).
      browser = await chromium.launch({ headless: true, args: [...gpuLaunchArgs(gpu), '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache'] });
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
      await page.addInitScript(musicOffInitScript());
      page.on('pageerror', (e) => console.log(`[${TAG}] page error: ${e.message}`));
      let cut = 0;
      await page.route(/\/three\/ThreeRenderer\.ts(\?|$)/, async (route) => {
        const response = await route.fetch();
        const source = await response.text();
        cut += source.split(CALL).length - 1;
        await route.fulfill({ response, body: source.replace(CALL, () => body) });
      });
      const t0 = Date.now();
      await page.goto(`http://localhost:${port}/free-play/${map}`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 240_000 });
      await page.waitForTimeout(8000);
      // A probe that changed nothing would compare a tree with itself.
      if (cut !== 1) throw new Error(`${TAG}: expected one "${CALL}" in the served ThreeRenderer.ts, found ${cut}`);
      const report = (await page.evaluate(PROBE)) as Report;
      reports[`${map}:${arm}`] = report;
      if (arm === 'with') late += report.programs.length;
      console.log(
        `[${TAG}] ${map} ${arm}: ${report.renderer}; booted in ${((Date.now() - t0) / 1000).toFixed(0)} s; ${report.atLoad} programs at load, ` +
          `${report.programs.length} compiled by the zoom-out; zoom-out frames ms ${report.frameMs.join(' ')}; first frame, every program linked ${report.firstFrameMs} ms; ` +
          `scene warm-up ${report.sceneWarm ? `${report.sceneWarm.programs} programs, ${report.sceneWarm.ms.toFixed(0)} ms` : 'none'}`
      );
      for (const p of report.programs) console.log(`  ${JSON.stringify(p)}`);
      await browser.close();
    }
    // What the warm-up compiled that neither the load nor the zoom-out asked for without it: the price over what was needed.
    const [without, built] = ARMS.map(([arm]) => reports[`${map}:${arm}`]);
    // Compared by cache key, not name (a program is named for whichever material compiled it first). A custom shader's key
    // opens with two ids that three numbers in compile order, so they differ between the arms: cut them. Counted as a
    // multiset, since two programs may then read alike.
    const plain = new Map<string, number>();
    const same = (k: string): string => k.slice(k.indexOf(',') + 1).replace(/^\d+,\d+,/, '');
    for (const k of without.keys.map(same)) plain.set(k, (plain.get(k) ?? 0) + 1);
    const extra: string[] = [];
    for (const full of built.keys) {
      const k = same(full);
      const left = plain.get(k) ?? 0;
      if (left > 0) plain.set(k, left - 1);
      else extra.push(`${full.split(',', 1)[0] || '(unnamed)'} ...${k.slice(-60)}`);
    }
    console.log(`[${TAG}] ${map}: ${extra.length} program(s) only the warm-up asked for`);
    for (const e of extra) console.log(`  + ${e}`);
  }
} finally {
  await browser?.close();
  stopServer();
}
const out = flag('out', '');
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(reports, null, 1));
if (late > 0) console.error(`[${TAG}] FAIL: ${late} program(s) compiled after load`);
process.exit(late > 0 ? 1 : 0);
