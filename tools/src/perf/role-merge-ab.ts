/**
 * GH-2066 (Performance C2b): the LOOK A/B of the team role merge. Not a gate: an instrument that prints what the merge moved.
 *
 *   pnpm exec tsx tools/src/perf/role-merge-ab.ts [--port=5244] [--out=<dir>] [--dpr=1] [--zooms=1,2.5,0.5]
 *       [--maps=beit_sahwan_outskirts] [--tods=day,dusk] [--gpu=metal|swiftshader]
 *
 * One browser, ONE page at a time, music off, its own dev server on its own port (never 5177). Three arms of the same sandbox,
 * the same sim tick, the same camera, the frame loop frozen and the frame repainted at zero elapsed time:
 *
 *   A  merged     (the shipped build: `window.__rlRoleMerge` unset)
 *   A' merged     (a second boot of A: the NOISE FLOOR, what two boots of the same code differ by)
 *   B  unmerged   (`window.__rlRoleMerge = false`, the role meshes as they were before `role-merge.ts`)
 *
 * and, per subject (every living friendly infantry group of the sandbox force, found in the page from the sim) at each zoom:
 *   - the pixels A and B differ by (more than 2/255 of a channel), the mean absolute channel delta, and the bounding box of the
 *     differing pixels, in the whole frame and in a window around the subject;
 *   - the same for A against A'.
 * The merge is look-neutral when A-B reads no more than A-A' does. A reading above the noise floor is a finding: look at the
 * pair of PNGs it wrote before saying anything about it.
 *
 * Frame time is NOT here (a still cannot read it). On the RL Old Mac station, on Metal, the frame-time pair is the 300-unit
 * harness with and without the merge, two repeats each, `high`, DPR 1 (`docs/PERFORMANCE.md` R1's instrument):
 *
 *   cd tools && pnpm exec tsx src/perf/backend-curve-gate.ts --only=three-mesh --gpu=metal --dpr=1 --quality=high --repeat=2 --port=5291 --out=../.superpowers/c2b-merged.json
 *   cd tools && pnpm exec tsx src/perf/backend-curve-gate.ts --only=three-mesh --gpu=metal --dpr=1 --quality=high --repeat=2 --port=5291 --out=../.superpowers/c2b-unmerged.json --no-role-merge
 *
 * It refuses another GPU string under `--gpu=metal` (printed with every run); read `render p95` and `synced p95` at the 300 row.
 */
import { chromium, type Browser, type Page } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach } from '../ui-review/port';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';

const TAG = 'role-merge-ab';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const flag = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const OUT = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/role-merge-ab'));
const MAPS = (flag('maps') ?? 'beit_sahwan_outskirts').split(',');
const TODS = (flag('tods') ?? 'day,dusk').split(',');
const ZOOMS = (flag('zooms') ?? '1,2.5,0.5').split(',').map(Number);
const DPR = Number(flag('dpr') ?? 1);
const gpuArm = resolveGpuBackend(args, process.platform);
fs.mkdirSync(OUT, { recursive: true });

const log: string[] = [];
const say = (s: string): void => {
  console.log(s);
  log.push(s);
};

/** The page's own handle, installed by `boot`'s init script (a module-level helper would be a ReferenceError in `page.evaluate`). */
interface L {
  renderer: {
    camera: { x: number; y: number; zoom: number };
    canvas: HTMLCanvasElement;
    frame(a: number, dt: number): void;
  };
  sim: { tickCount: number };
  step(n: number): void;
  units(side?: number): { id: number; type: string; x: number; y: number }[];
}
declare const LL: L;

/** The sandbox force's infantry (named, so a drone or a helicopter is never the subject). */
const INFANTRY_TYPES = ['inf_squad', 'at_team', 'mortar_team', 'inf_grenadier', 'sniper_team', 'inf_medic_squad', 'yahalom_squad'];

type Arm = 'merged' | 'merged2' | 'unmerged';

async function boot(browser: Browser, map: string, tod: string, arm: Arm, tick = 200): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: DPR });
  await page.addInitScript(musicOffInitScript({}, { quality: 'high' }));
  await page.addInitScript("window.__name = (f) => f; Object.defineProperty(window, 'LL', { get() { return window.__lions; } });");
  if (arm === 'unmerged') await page.addInitScript('window.__rlRoleMerge = false;');
  await page.goto(`http://localhost:${port}/?sandbox=${map}&tod=${tod}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 180000 });
  await page.waitForTimeout(5000);
  await page.evaluate(async (tickTo) => {
    const w = window as unknown as { requestAnimationFrame: (f: FrameRequestCallback) => number };
    const raf = w.requestAnimationFrame.bind(window);
    w.requestAnimationFrame = () => 0;
    await new Promise((r) => raf(() => raf(() => r(null))));
    LL.step(Math.max(0, tickTo - LL.sim.tickCount));
  }, tick);
  await page.addStyleTag({ content: '.rl-feed{display:none !important}' });
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    for (const el of Array.from(document.body.children)) {
      if (canvas && el.contains(canvas)) continue;
      (el as HTMLElement).style.display = 'none';
    }
    LL.renderer.frame(1, 0);
  });
  return page;
}

async function gpuString(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = LL.renderer.canvas.getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
}

/** What the page actually drew: skinned meshes in the scene, of which MERGED (`userData.rl_merged_parts`). The guard that an A/B
 *  of two identical arms (a flag nothing read) cannot pass as "the merge moved nothing". */
async function meshCensus(page: Page): Promise<{ skinned: number; merged: number }> {
  return page.evaluate(() => {
    const scene = (LL.renderer as unknown as { scene: { traverse(f: (o: { isSkinnedMesh?: boolean; visible: boolean; userData: Record<string, unknown> }) => void): void } }).scene;
    let skinned = 0;
    let merged = 0;
    scene.traverse((o) => {
      if (o.isSkinnedMesh !== true) return;
      skinned++;
      if (o.userData.rl_merged_parts !== undefined) merged++;
    });
    return { skinned, merged };
  });
}

interface Subject {
  label: string;
  x: number;
  y: number;
}

async function subjectsOf(page: Page): Promise<Subject[]> {
  const groups = await page.evaluate((types) => {
    const by = new Map<string, { x: number; y: number }[]>();
    for (const u of LL.units(0)) if (types.includes(u.type)) (by.get(u.type) ?? by.set(u.type, []).get(u.type)!).push({ x: u.x, y: u.y });
    return [...by.entries()].map(([type, us]) => ({ type, n: us.length, x: us.reduce((t, u) => t + u.x, 0) / us.length, y: us.reduce((t, u) => t + u.y, 0) / us.length }));
  }, INFANTRY_TYPES);
  return groups.map((g) => ({ label: `${g.type}x${g.n}`, x: g.x, y: g.y }));
}

async function shot(page: Page, s: Subject, zoom: number): Promise<PNG> {
  await page.evaluate(
    ([cx, cy, cz]) => {
      const R = LL.renderer;
      R.camera.x = cx;
      R.camera.y = cy;
      R.camera.zoom = cz;
      R.frame(1, 0);
      R.frame(1, 0);
    },
    [s.x, s.y, zoom] as const
  );
  const rect = await page.evaluate(() => {
    const r = LL.renderer.canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  return PNG.sync.read(await page.screenshot({ type: 'png', clip: rect }));
}

interface Delta {
  px: number;
  mad: number;
  box: [number, number, number, number] | null;
}
/** Pixels differing by more than `thr`/255 (mean of channels), the mean absolute channel delta / 255, and the box around the differing pixels. */
function diff(a: PNG, b: PNG, thr = 2): Delta {
  let px = 0;
  let sum = 0;
  let x0 = a.width;
  let y0 = a.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      let d = 0;
      for (let c = 0; c < 3; c++) d += Math.abs(a.data[i + c] - b.data[i + c]);
      d /= 3;
      sum += d;
      if (d > thr) {
        px++;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return { px, mad: sum / (a.width * a.height) / 255, box: px === 0 ? null : [x0, y0, x1, y1] };
}
const fmt = (d: Delta): string => `${String(d.px).padStart(6)} px  mad ${d.mad.toFixed(5)}  box ${d.box ? d.box.join(',') : '-'}`;

const { port } = await claimPortOrAttach(TAG, 'ROLE_MERGE_AB_PORT', 5244);
const stopServer = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpuArm), ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
say(`${TAG}: tree ${REPO_ROOT}; port ${port}; gpu arm ${gpuArm}; dpr ${DPR}; load average ${os.loadavg().map((n) => n.toFixed(1)).join(' ')}`);

let worst = 0;
let worstNoise = 0;
try {
  for (const map of MAPS) {
    for (const tod of TODS) {
      const pages: Record<Arm, Page> = {
        merged: await boot(browser, map, tod, 'merged'),
        merged2: await boot(browser, map, tod, 'merged2'),
        unmerged: await boot(browser, map, tod, 'unmerged'),
      };
      say(`\n[${map} / ${tod}] gpu ${await gpuString(pages.merged)}`);
      const subjects = await subjectsOf(pages.merged);
      say(`[${map} / ${tod}] subjects: ${subjects.map((s) => `${s.label}@${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' ')}`);
      if (subjects.length === 0) throw new Error(`${TAG}: no infantry subject in ${map}: the A/B would compare nothing`);
      const cen = { merged: await meshCensus(pages.merged), merged2: await meshCensus(pages.merged2), unmerged: await meshCensus(pages.unmerged) };
      say(`[${map} / ${tod}] skinned meshes in the scene (of which merged): A ${cen.merged.skinned} (${cen.merged.merged}), A' ${cen.merged2.skinned} (${cen.merged2.merged}), B ${cen.unmerged.skinned} (${cen.unmerged.merged})`);
      if (cen.merged.merged === 0 || cen.unmerged.merged !== 0 || cen.unmerged.skinned <= cen.merged.skinned) {
        throw new Error(`${TAG}: the arms do not differ (A merged ${cen.merged.merged}, B merged ${cen.unmerged.merged}, skinned A ${cen.merged.skinned} / B ${cen.unmerged.skinned}): the A/B would compare a build with itself`);
      }
      for (const s of subjects) {
        for (const zoom of ZOOMS) {
          const a = await shot(pages.merged, s, zoom);
          const a2 = await shot(pages.merged2, s, zoom);
          const b = await shot(pages.unmerged, s, zoom);
          const ab = diff(a, b);
          const aa = diff(a, a2);
          worst = Math.max(worst, ab.px);
          worstNoise = Math.max(worstNoise, aa.px);
          const name = `${map}-${tod}-${s.label}-z${zoom}`;
          fs.writeFileSync(path.join(OUT, `${name}-merged.png`), PNG.sync.write(a));
          fs.writeFileSync(path.join(OUT, `${name}-unmerged.png`), PNG.sync.write(b));
          say(`  ${s.label.padEnd(18)} z${String(zoom).padEnd(4)} A-B ${fmt(ab)}   |   A-A' (noise) ${fmt(aa)}`);
        }
      }
      for (const p of Object.values(pages)) await p.close();
    }
  }
  say(`\nworst A-B ${worst} px; worst A-A' ${worstNoise} px. ${worst <= worstNoise ? 'The merge moved no more than two boots of the same code.' : 'The merge moved MORE than the noise floor: read the PNGs.'}`);
} finally {
  fs.writeFileSync(path.join(OUT, 'report.txt'), log.join('\n') + '\n');
  await browser.close();
  stopServer();
}
