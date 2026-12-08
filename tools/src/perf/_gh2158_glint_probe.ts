// GH-2158 glint probe (THROWAWAY, never merged): with PROBE_RUN=1, each z3 frame also writes <frame>.run.json: every pre-bloom pixel over
// 1.0 with its luminance and whether it lies on the vehicles' `metal` silhouette (and, as the falsifier, the `hull` one), the
// silhouettes taken with AO off. Analyse with tools/src/perf/_gh2158_runs.py <run.json>. Built on the GH-2113 sheet script:
// GH-2113 done-when sheet (THROWAWAY, never merged): the cloth panel on the six marked vehicles, a KDF (side 0) and a Sarim (side 1)
// of each side by side, on arid and highland, in the four colour-vision variants, at zoom 1 and 3. Tick 30, Metal, 1920x1080 at
// DPR 2, high, music off, its own port. Each pair is spawned AT tick 30 by sim.spawn with no tick after (nothing fires), the Sarim
// one identified to side 0, then renderer.snapshot() twice: probe-only calls. `officer_armour` has no roster entry, so it is
// drawn the way look-l3-captures.ts draws a variant: a Lavi spawned on its own page, whose GLB request is served officer_armour.glb.
//   pnpm --filter @lions/tools exec tsx src/perf/_gh2113_sheet.ts <outDir> [--port=5185] [--only=<vehicle,...>] [--cvd=<v,...>] [--themes=<t,...>] [--noload] [--off=<debug layer,...>]
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { devServerStopper, ensureDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { FREEZE_FRAME_LOOP_SCRIPT } from '../golden-diff/capture-protocol';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const flag = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? '');
fs.mkdirSync(out, { recursive: true });
const PORT = Number(flag('port') ?? 5185);
const NOLOAD = args.includes('--noload');
const OFF = flag('off')?.split(',') ?? []; // extra debug layers to hide (diagnosis only; recorded in the manifest)
const ALL = ['mbt_lavi', 'mbt_lavi_camo', 'officer_armour', 'ifv_namer', 'apc_eitan', 'apc_kipod'] as const;
type Vehicle = (typeof ALL)[number];
const VEHICLES = (flag('only')?.split(',') ?? [...ALL]) as Vehicle[];
const CVDS = (flag('cvd')?.split(',') ?? ['default', 'deuteranopia', 'protanopia', 'tritanopia']) as ('default' | 'deuteranopia' | 'protanopia' | 'tritanopia')[];
// Open ground on both maps (checked against the map grids): six columns, the KDF at row y, the Sarim 1.5 tiles in front.
const X: Record<Vehicle, number> = { mbt_lavi: 9, mbt_lavi_camo: 15, officer_armour: 21, ifv_namer: 27, apc_eitan: 33, apc_kipod: 39 };
const THEMES = [
  { theme: 'arid', map: 'beit_sahwan_outskirts', y: 4 },
  { theme: 'highland', map: 'umm_zeitoun_4', y: 45 },
].filter((t) => (flag('themes')?.split(',') ?? ['arid', 'highland']).includes(t.theme));
const FACING = 0.375; // turns
const SWAPPED: readonly Vehicle[] = ['officer_armour']; // no roster entry: a Lavi whose GLB is served as this
const HIDE_CHROME = `(() => { const cs = [...document.querySelectorAll('canvas')]; const main = cs.reduce((a, c) => (c.clientWidth * c.clientHeight > a.clientWidth * a.clientHeight ? c : a), cs[0]); const st = document.createElement('style'); st.textContent = '* { visibility: hidden !important; } canvas.rl-main { visibility: visible !important; }'; main.classList.add('rl-main'); document.head.appendChild(st); })()`;

async function shoot(browser: Browser, gpu: string, t: (typeof THEMES)[number], cvd: string, vehicles: Vehicle[], swap: Vehicle | null, shots: unknown[]): Promise<void> {
  if (vehicles.length === 0) return;
  const url = `http://localhost:${PORT}/?sandbox=${t.map}`;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.addInitScript(musicOffInitScript({}, { quality: 'high' }, { colorVision: cvd as 'default' }));
  if (swap !== null) {
    const bytes = fs.readFileSync(path.join(ROOT, 'assets', 'meshes', 'vehicles', `${swap}.glb`));
    await page.route('**/vehicles/mbt_lavi.glb*', (r) => r.fulfill({ status: 200, contentType: 'model/gltf-binary', body: bytes }));
  }
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined', undefined, { timeout: 180_000 });
  await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
  const spots = Object.fromEntries(vehicles.map((v) => [v, [swap !== null ? 'mbt_lavi' : v, X[v], t.y]]));
  const spawned = (await page.evaluate(`(() => {
    const L = window.__lions, sim = L.sim, spots = ${JSON.stringify(spots)};
    if (sim.tickCount < 30) L.step(30 - sim.tickCount);
    const ids = {};
    for (const [name, [type, x, y]] of Object.entries(spots)) {
      const ti = sim.unitTypes.findIndex((u) => u.id === type);
      if (ti < 0) throw new Error('no unit type ' + type + ' in this sandbox');
      const F = (v) => Math.round(v * 65536);
      ids[name] = [sim.spawn(ti, 0, F(x + 0.5), F(y + 0.5), F(${FACING})), sim.spawn(ti, 1, F(x + 0.5), F(y + 2.0), F(${FACING}))];
    }
    for (const v of Object.values(ids)) sim.identifyTo(0, v[1]);
    L.renderer.snapshot(); L.renderer.snapshot();
    return { tick: sim.tickCount, ids };
  })()`)) as { tick: number; ids: Record<string, number[]> };
  // A type outside the sandbox force has no template yet: main.ts loads it from the frame loop (`ensureUnitMesh`, once a second),
  // which the freeze has stopped, so it would draw NOTHING (no proxy, no error). Load it here, warm a cold one, and wait.
  // `--noload` skips this, to show the guard below failing on that bug.
  if (!NOLOAD) {
    const types = [...new Set(vehicles.map((v) => (swap !== null ? 'mbt_lavi' : v)))];
    await page.route('**/__gh2113/vehicles/*.glb', (r) => {
      const id = new URL(r.request().url()).pathname.split('/').pop() ?? '';
      r.fulfill({ status: 200, contentType: 'model/gltf-binary', body: fs.readFileSync(path.join(ROOT, 'assets', 'meshes', 'vehicles', id)) });
    });
    const loaded = (await page.evaluate(`(async () => {
      const r = window.__lions.renderer, types = ${JSON.stringify(types)}, did = [];
      const urlFor = (t) => '/__gh2113/vehicles/' + t + '.glb'; // served from assets/meshes/vehicles by the page.route above
      for (const t of types) {
        if (!r.vehicleMeshTemplates.has(t)) { await r.loadVehicleMesh(t, urlFor(t)); did.push(t + ' loaded from ' + urlFor(t)); }
        if (r.coldUnitTypes.has(t)) { r.warmUnitMesh(t); did.push(t + ' warmed'); }
      }
      for (let k = 0; k < 600 && types.some((t) => r.coldUnitTypes.has(t)); k++) await new Promise((res) => setTimeout(res, 50));
      if (types.some((t) => !r.vehicleMeshTemplates.has(t) || r.coldUnitTypes.has(t))) throw new Error('a template is missing or still cold: ' + types.join(','));
      r.snapshot(); r.snapshot();
      return did;
    })()`)) as string[];
    if (loaded.length > 0) console.log(`${t.map} ${cvd}: ${loaded.join(', ')}`);
  }
  await page.evaluate(`(() => { const r = window.__lions.renderer; for (const l of ['fog', 'overlays', 'tunnel-xray', ...${JSON.stringify(OFF)}]) r.setDebugLayerVisible(l, false); })()`);
  await page.evaluate(HIDE_CHROME);
  for (let k = 0; k < 10; k++) { await page.evaluate(`window.__lions.renderer.frame(1, 0)`); await page.waitForTimeout(500); }
  for (const v of vehicles) {
    for (const zoom of [1, 3]) {
      const cx = X[v] + 0.5, cy = t.y + 1.25;
      await page.evaluate(`(() => { const r = window.__lions.renderer; r.camera.x = ${cx}; r.camera.y = ${cy}; r.camera.zoom = ${zoom}; r.frame(1, 0); r.frame(1, 0); })()`);
      const file = `${v}_${t.theme}_${cvd}_z${zoom}.png`;
      // The guard: both hulls of the pair must have a live clone in the scene, visible up to the root, or the frame is refused.
      const undrawn = (await page.evaluate(`(() => {
        const r = window.__lions.renderer, bad = [];
        for (const id of ${JSON.stringify(spawned.ids[v])}) {
          const e = r.vehicleMeshEntities.get(id);
          let o = e ? e.root : null, shown = o !== null;
          for (; o; o = o.parent) { if (!o.visible) shown = false; if (!o.parent && o !== r.scene) shown = false; }
          if (!shown) bad.push(id);
        }
        return bad;
      })()`)) as number[];
      if (undrawn.length > 0) throw new Error(`REFUSED ${file}: unit(s) ${undrawn.join(',')} have no drawn mesh`);
      if (process.env.PROBE_RUN && zoom === 3) {
        const res = await page.evaluate(`(() => {
          const r = window.__lions.renderer;
          const h2f = (h) => { const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff; return e === 0 ? s * Math.pow(2, -14) * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + f / 1024); };
          const read = () => r.post.withPreBloomBuffer((t) => { const d = new Uint16Array(t.width * t.height * 4); r.renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, d); return { w: t.width, h: t.height, d }; });
          r.frame(1, 0);
          const A = read();
          const sil = (role) => {
            const ms = [];
            for (const e of r.vehicleMeshEntities.values()) e.root.traverse((o) => { if (o.isMesh && o.visible && (o.userData.rl_role === role || o.name.endsWith('_' + role)) && !Array.isArray(o.material)) ms.push(o); });
            const mats = [...new Set(ms.map((o) => o.material))];
            const keep = mats.map((m) => [m.colorWrite, m.depthWrite]);
            for (const m of mats) { m.colorWrite = false; m.depthWrite = false; }
            r.frame(1, 0);
            const B = read();
            mats.forEach((m, k) => { m.colorWrite = keep[k][0]; m.depthWrite = keep[k][1]; });
            r.frame(1, 0); r.frame(1, 0);
            const on = new Uint8Array(A.w * A.h); let n = 0;
            for (let p = 0; p < A.w * A.h; p++) { const i = p * 4; if (A.d[i] !== B.d[i] || A.d[i + 1] !== B.d[i + 1] || A.d[i + 2] !== B.d[i + 2]) { on[p] = 1; n++; } }
            return { on, n, meshes: ms.length };
          };
          // Silhouettes are taken with AO off (its depth pre-pass would otherwise leak a hidden part's change onto its neighbours);
          // the luminance stays the shipped frame's (A, read above with AO on).
          r.setDebugLayerVisible('ao', false); r.frame(1, 0);
          const Aao = read();
          const silOff = (role) => { const ref = Aao; const out = (() => {
            const ms = [];
            for (const e of r.vehicleMeshEntities.values()) e.root.traverse((o) => { if (o.isMesh && o.visible && (o.userData.rl_role === role || o.name.endsWith('_' + role)) && !Array.isArray(o.material)) ms.push(o); });
            const mats = [...new Set(ms.map((o) => o.material))];
            const keep = mats.map((m) => [m.colorWrite, m.depthWrite]);
            for (const m of mats) { m.colorWrite = false; m.depthWrite = false; }
            r.frame(1, 0);
            const B = read();
            mats.forEach((m, k) => { m.colorWrite = keep[k][0]; m.depthWrite = keep[k][1]; });
            r.frame(1, 0);
            const on = new Uint8Array(ref.w * ref.h); let n = 0;
            for (let p = 0; p < ref.w * ref.h; p++) { const i = p * 4; if (ref.d[i] !== B.d[i] || ref.d[i + 1] !== B.d[i + 1] || ref.d[i + 2] !== B.d[i + 2]) { on[p] = 1; n++; } }
            return { on, n, meshes: ms.length };
          })(); return out; };
          const metalSil = silOff('metal');
          const hullSil = silOff('hull');
          r.setDebugLayerVisible('ao', true); r.frame(1, 0); r.frame(1, 0);
          const pts = [];
          for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) {
            const p = y * A.w + x, i = p * 4;
            const l = 0.2126 * h2f(A.d[i]) + 0.7152 * h2f(A.d[i + 1]) + 0.0722 * h2f(A.d[i + 2]);
            if (l > 1) pts.push([x, A.h - 1 - y, Math.round(l * 1000) / 1000, metalSil.on[p], hullSil.on[p]]);
          }
          const metal = { length: metalSil.meshes }; const silhouette = metalSil.n;
          const offHull = pts.filter((q) => q[4] === 0).length;
          return { w: A.w, h: A.h, metalMeshes: metal.length, silhouette, hullSilhouette: hullSil.n, offHull, pts };
        })()`);
        fs.writeFileSync(path.join(out, file.replace('.png', '.run.json')), JSON.stringify(res));
        const rr = res as { metalMeshes: number; silhouette: number; hullSilhouette: number; offHull: number; pts: number[][] };
        console.log(`RUN ${file} metal meshes ${rr.metalMeshes}, metal silhouette ${rr.silhouette} px, over 1.0 ${rr.pts.length} px, off the metal silhouette ${rr.pts.filter((p) => p[3] === 0).length}; FALSIFIER: hull silhouette ${rr.hullSilhouette} px, off it ${rr.offHull}`);
      }
      await page.screenshot({ path: path.join(out, file) });
      shots.push({ file, vehicle: v, drawnAs: swap !== null ? `mbt_lavi served ${swap}.glb` : v, theme: t.theme, map: t.map, colorVision: cvd, ids: spawned.ids[v], sides: ['KDF (side 0)', 'Sarim (side 1)'], camera: { x: cx, y: cy, zoom }, tick: spawned.tick, url, gpu, viewport: '1920x1080', dpr: 2, quality: 'high', layersOff: ['fog', 'overlays', 'tunnel-xray', ...OFF] });
      console.log(file);
    }
  }
  if (errors.length > 0) console.log(`${t.map} ${cvd}: ${errors.length} console error(s): ${errors.slice(0, 3).join(' | ')}`);
  await page.close();
}

const server = await ensureDevServer(PORT, ROOT, 'gh2113-sheet');
if (server === null) throw new Error(`port ${PORT} is not ours`);
const stop = devServerStopper(server, 'gh2113-sheet');
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs('metal') });
const shots: unknown[] = [];
try {
  const gpu = await readUnmaskedRenderer(browser);
  console.log(`GPU: ${gpu}`);
  if (!/Metal/i.test(gpu)) throw new Error(`not Metal: ${gpu}`);
  for (const t of THEMES) {
    for (const cvd of CVDS) {
      await shoot(browser, gpu, t, cvd, VEHICLES.filter((v) => !SWAPPED.includes(v)), null, shots);
      for (const v of VEHICLES.filter((x) => SWAPPED.includes(x))) await shoot(browser, gpu, t, cvd, [v], v, shots);
    }
  }
} finally {
  await browser.close();
  stop();
}
const build = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ build, shots }, null, 2) + '\n');
console.log(`${shots.length} frames in ${out}`);
