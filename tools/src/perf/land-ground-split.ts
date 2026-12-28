/**
 * GH-3187: where a land map's ground program spends its frame time. REPORT ONLY, one Metal browser, hardware GPU only.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/land-ground-split.ts -- --port=5191 --maps=tel_marum_2:24,24;tel_marum_3:24,24
 *       [--preset=high] [--rounds=6] [--samples=15] [--draws=12] [--out=<json>]
 *
 * WHAT IT DOES. For each map it boots `?sandbox=<map>&sur` under the capture freeze (tick 0, nobody moves), puts the camera
 * on the tile given at zoom 1, paints the game's own frame until the shadow map is made, and then draws THE GROUND ALONE:
 * everything in the scene that is not drawn with the ground's material is hidden, the shadow map is held as it is, and one
 * sample is the ground drawn `--draws` times over into the canvas (2880x1800, cleared each time) and closed with a 1x1
 * `readPixels`, so the clock is read when the pixels exist. A whole frame of this game is about 10 ms on this machine and
 * the ground's share of it is under a tenth, which the first version of this tool (whole frames) could not tell from the
 * machine's own noise; twelve ground draws a sample can. The ground's fragment program is edited in the page, one part left
 * out at a time (`VARIANTS`). Each variant is the shipped program with exact strings replaced; a string that is not in the
 * program exactly once throws, so a variant that silently timed the shipped program cannot be reported.
 *
 * THE ORDER (the manager, 28 Dec 2026). Every variant is timed against the shipped program in a quad A B B A (shipped,
 * variant, variant, shipped: a machine that drifts through the quad favours neither), `--rounds` quads a variant, the
 * variants walked forwards in even rounds and backwards in odd ones. A quad's figure is the shipped blocks' median less the
 * variant blocks' median, ms for ONE ground draw; a variant's is the median of its quads, with the least and the greatest
 * quad beside it. THE CONTROL is the variant `ship-again`: the shipped program with no edit under another program key, so
 * it is compiled anew like every variant. Its figure is the run's noise: a saving that is not clear of the control's range
 * was not measured, and a control far from zero means the run says nothing.
 *
 * Then the map is booted once more with `&terrain2=0` (the calm tones on today's ground program) and its ground is timed
 * alone. That is another boot under another minute's load, so it is NOT paired with anything: a rough floor, no more.
 *
 * WHAT IT IS NOT. Not a gate and not the frame-time table the lead is shown: it reaches into the renderer's private ground
 * material and scene, which only a tool may do, the ground is drawn into the canvas and not into the frame's own target,
 * and the numbers belong to this machine. It answers one question: which part of the program is worth cutting.
 *
 * REFUSED: a software adapter; a ground program whose key does not end `-land` on the first boot or does end so on the
 * second; a console error. Music off. The port is claimed (never 5177).
 */
import { chromium, type Page } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => (argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PRESET = arg('preset', 'high') as 'high' | 'medium' | 'low';
const ROUNDS = Number(arg('rounds', '6'));
const SAMPLES = Number(arg('samples', '15'));
const DRAWS = Number(arg('draws', '12'));
const OUT = arg('out', '');
const MAPS = arg('maps', 'tel_marum_2:24,24;tel_marum_3:24,24')
  .split(';')
  .filter((e) => e !== '')
  .map((e) => {
    const [map, at = '24,24'] = e.split(':');
    const [x, y, zoom = 1] = at.split(',').map(Number);
    return { map: map as string, x: x as number, y: y as number, zoom };
  });

/** One exact replacement in the compiled fragment program. */
type Edit = readonly [from: string, to: string];
const HEX2: Edit = ['vec4 rlT2 = textureGrad(tex, uv + vec2(rlAtHash(rlV2.x + rlSu, rlV2.y), rlAtHash(rlV2.x, rlV2.y + rlSv)), dx, dy);', 'vec4 rlT2 = rlT1;'];
const HEX3: Edit = ['vec4 rlT3 = textureGrad(tex, uv + vec2(rlAtHash(rlV3.x + rlSu, rlV3.y), rlAtHash(rlV3.x, rlV3.y + rlSv)), dx, dy);', 'vec4 rlT3 = rlT1;'];
const NO_ROCK: Edit = ['if (rlAtW[1] > 0.0) rlRockH', 'if (false) rlRockH'];
const NO_SCRUB: Edit = ['if (rlAtW[2] > 0.0) rlScrubH', 'if (false) rlScrubH'];
const NO_GROVE: Edit = ['if (rlAtW[3] > 0.0) rlGroveH', 'if (false) rlGroveH'];
const NO_KNOLL: Edit = ['if (rlAtW[4] > 0.0) rlKnollH', 'if (false) rlKnollH'];
const NO_SOIL: Edit = ['if (rlAtW[5] > 0.0) rlSoilH', 'if (false) rlSoilH'];
const NO_OPEN: Edit = ['if (rlAtTop * rlAtA.r > 0.0) {', 'if (false) {'];
const NO_MOTTLE: Edit = [
  'vec4 rlMot = textureGrad(uMottle, vGroundUv / uMottleTiles, rlGuvDx / uMottleTiles, rlGuvDy / uMottleTiles);',
  'vec4 rlMot = vec4(uMottleMean, 0.5);',
];
const ONE_CTL_A: Edit = ['vec4 rlA = texture2D(uControlA, rlCtlUv);', 'vec4 rlA = rlAtA;'];
const ONE_CTL_B: Edit = ['vec4 rlB = texture2D(uControlB, rlCtlUv);', 'vec4 rlB = rlAtB;'];
const NO_HEIGHT_BLEND: Edit = ['if (rlT2BSum > 0.0) {', 'if (false) {'];
const NO_ROAD: Edit = ['if (rlB.g < 1.0) {', 'if (false) {'];
const NO_TAPS: readonly Edit[] = [NO_ROCK, NO_SCRUB, NO_GROVE, NO_KNOLL, NO_SOIL, NO_OPEN];
const VARIANTS: readonly { name: string; what: string; edits: readonly Edit[] }[] = [
  { name: 'ship', what: 'the shipped land program', edits: [] },
  { name: 'ship-again', what: 'THE CONTROL: the shipped program, no edit, compiled anew under another key', edits: [] },
  { name: 'hex1', what: 'every hex-tiled slot reads one patch, not three', edits: [HEX2, HEX3] },
  { name: 'no-soil', what: 'the earth image is never read', edits: [NO_SOIL] },
  { name: 'no-rock', what: 'the rock image is never read', edits: [NO_ROCK] },
  { name: 'no-small', what: 'the scrub, grove and knoll images are never read', edits: [NO_SCRUB, NO_GROVE, NO_KNOLL] },
  { name: 'no-mottle', what: 'the open ground reads its own image without the under-image', edits: [NO_MOTTLE] },
  { name: 'no-open', what: 'the open ground reads neither of its two images', edits: [NO_OPEN] },
  { name: 'no-taps', what: 'no slot image is read at all (controls, field, blend maths and road only)', edits: NO_TAPS },
  { name: 'one-ctl', what: 'the two control maps are read once a pixel, not twice', edits: [ONE_CTL_A, ONE_CTL_B] },
  { name: 'no-hblend', what: 'the height blend\'s result is not used (its two loops fall away)', edits: [NO_HEIGHT_BLEND] },
  { name: 'no-road', what: 'the road block is never entered', edits: [NO_ROAD] },
  { name: 'bare', what: 'no slot image, no height blend, no road, controls read once', edits: [...NO_TAPS, ONE_CTL_A, ONE_CTL_B, NO_HEIGHT_BLEND, NO_ROAD] },
];

const port = await claimPort('land-split', 'LAND_PORT', 5191);
const stop = devServerStopper(await ensureDevServer(port, REPO_ROOT, 'land-split'), 'land-split');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
});

async function fail(msg: string, code: number): Promise<never> {
  console.error(`land-split: ${msg}`);
  await browser.close();
  stop();
  process.exit(code);
}

async function boot(map: string, query: string): Promise<{ page: Page; gpu: string; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.addInitScript(musicOffInitScript({}, { quality: PRESET }));
  await page.addInitScript('window.__name = (f) => f; window.__lionsFreezeLoop = true;');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`http://localhost:${port}/?sandbox=${map}&sur${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 180000 });
  await page.waitForTimeout(7000); // textures and GLBs land
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  if (/swiftshader|llvmpipe|software/i.test(gpu) || gpu === 'unknown') await fail(`refusing to time on "${gpu}" (need hardware Metal)`, 2);
  return { page, gpu, errors };
}

interface Timed {
  key: string;
  canvas: [number, number];
  /** Objects left visible for the ground-only draws (the ground's own meshes), and how many were hidden. */
  shown: number;
  hidden: number;
  /** By variant name, one entry a quad (A B B A), ms for one ground draw: the two shipped blocks' median and the two
   *  variant blocks' median (each the mean of its two blocks' medians), and the least sample of each side. */
  quads: Record<string, { a: number; b: number; aLeast: number; bLeast: number }[]>;
  /** With one variant and nothing to pair it with (the plain boot): its blocks' medians and its least sample. */
  solo?: { median: number; least: number };
}

/** Times every variant given on the page's current scene; `variants` of one entry with no edits times the program as it is. */
async function time(page: Page, at: { x: number; y: number; zoom: number }, variants: readonly { name: string; edits: readonly Edit[] }[]): Promise<Timed> {
  return page.evaluate(
    ([cx, cy, cz, list, rounds, samples, draws]) => {
      interface Mat {
        onBeforeCompile(shader: { fragmentShader: string }, renderer: unknown): void;
        customProgramCacheKey(): string;
        needsUpdate: boolean;
      }
      interface Obj {
        visible: boolean;
        material?: unknown;
        isMesh?: boolean;
        isPoints?: boolean;
        isLine?: boolean;
        isSprite?: boolean;
        traverse(f: (o: Obj) => void): void;
      }
      const L = (window as unknown as {
        __lions: {
          renderer: {
            canvas: HTMLCanvasElement;
            camera: { x: number; y: number; zoom: number };
            frame(a: number, dt: number): void;
            groundMat: Mat;
            scene: Obj;
            viewCamera: unknown;
            renderer: { render(scene: unknown, camera: unknown): void; setRenderTarget(t: null): void; shadowMap: { autoUpdate: boolean } };
          };
        };
      }).__lions;
      const R = L.renderer;
      R.camera.x = cx;
      R.camera.y = cy;
      R.camera.zoom = cz;
      const mat = R.groundMat;
      const key0 = mat.customProgramCacheKey();
      const compile0 = mat.onBeforeCompile;
      let live: { name: string; edits: readonly (readonly [string, string])[] } = { name: 'ship', edits: [] };
      mat.onBeforeCompile = (shader, renderer) => {
        compile0.call(mat, shader, renderer);
        for (const [from, to] of live.edits) {
          const n = shader.fragmentShader.split(from).length - 1;
          if (n !== 1) throw new Error(`variant ${live.name}: "${from.slice(0, 40)}" is in the program ${n} times, not once`);
          shader.fragmentShader = shader.fragmentShader.replace(from, () => to);
        }
      };
      mat.customProgramCacheKey = () => `${key0}|${live.name}`;
      const gl = R.canvas.getContext('webgl2');
      if (!gl) throw new Error('the renderer canvas has no webgl2 context');
      if (gl.getContextAttributes()?.stencil !== true) throw new Error("this webgl2 context is not the renderer's own");
      // The game's own frames first: the camera is where it was put and the shadow map is this view's.
      for (let i = 0; i < 30; i++) R.frame(1, 16);
      // The ground alone: everything drawn with another material is hidden, and the shadow map is held.
      const hid: Obj[] = [];
      let shown = 0;
      R.scene.traverse((o) => {
        if (o.isMesh !== true && o.isPoints !== true && o.isLine !== true && o.isSprite !== true) return;
        if (o.material === mat) {
          if (o.visible) shown += 1;
          return;
        }
        if (o.visible) {
          o.visible = false;
          hid.push(o);
        }
      });
      if (shown === 0) throw new Error('nothing in the scene is drawn with the ground material');
      const shadowAuto = R.renderer.shadowMap.autoUpdate;
      R.renderer.shadowMap.autoUpdate = false;
      R.renderer.setRenderTarget(null);
      const px = new Uint8Array(4);
      const sample = (): number => {
        const t0 = performance.now();
        for (let k = 0; k < draws; k++) R.renderer.render(R.scene, R.viewCamera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return (performance.now() - t0) / draws;
      };
      type V = { name: string; edits: readonly (readonly [string, string])[] };
      // One block: the program switched to `v`, two samples thrown away (the compile and the first draws), then `samples`.
      const block = (v: V): { median: number; least: number } => {
        live = v;
        mat.needsUpdate = true;
        sample();
        sample();
        const t: number[] = [];
        for (let i = 0; i < samples; i++) t.push(sample());
        t.sort((a, b) => a - b);
        return { median: t[Math.floor(t.length / 2)] as number, least: t[0] as number };
      };
      const quads: Record<string, { a: number; b: number; aLeast: number; bLeast: number }[]> = {};
      let solo: { median: number; least: number } | undefined;
      const first = list[0] as V;
      if (list.length === 1) {
        const blocks = [];
        for (let r = 0; r < rounds * 2; r++) blocks.push(block(first));
        const med = blocks.map((b) => b.median).sort((a, b) => a - b);
        solo = { median: med[Math.floor(med.length / 2)] as number, least: Math.min(...blocks.map((b) => b.least)) };
      } else {
        const rest = list.slice(1);
        for (let r = 0; r < rounds; r++) {
          for (const v of r % 2 === 0 ? rest : [...rest].reverse()) {
            const a1 = block(first);
            const b1 = block(v);
            const b2 = block(v);
            const a2 = block(first);
            (quads[v.name] ??= []).push({
              a: (a1.median + a2.median) / 2,
              b: (b1.median + b2.median) / 2,
              aLeast: Math.min(a1.least, a2.least),
              bLeast: Math.min(b1.least, b2.least),
            });
          }
        }
      }
      live = { name: 'ship', edits: [] };
      mat.needsUpdate = true;
      R.renderer.shadowMap.autoUpdate = shadowAuto;
      for (const o of hid) o.visible = true;
      return { key: key0, canvas: [R.canvas.width, R.canvas.height] as [number, number], shown, hidden: hid.length, quads, solo };
    },
    [at.x, at.y, at.zoom, variants.map((v) => ({ name: v.name, edits: v.edits })), ROUNDS, SAMPLES, DRAWS] as const
  );
}

const report: Record<string, unknown> = {
  conditions: { preset: PRESET, css: '1440x900', dpr: 2, rounds: ROUNDS, samples: SAMPLES, draws: DRAWS, tick: 0, chrome: browser.version(), load: os.loadavg().map((n) => n.toFixed(2)).join(' ') },
  variants: Object.fromEntries(VARIANTS.map((v) => [v.name, v.what])),
  maps: {},
};
for (const m of MAPS) {
  const land = await boot(m.map, '');
  const a = await time(land.page, m, VARIANTS);
  if (!a.key.endsWith('-land')) await fail(`${m.map}: the ground program is "${a.key}", not the land program (does the map carry the block?)`, 3);
  if (land.errors.length > 0) await fail(`${m.map}: console error: ${land.errors[0] as string}`, 3);
  await land.page.close();
  const plain = await boot(m.map, '&terrain2=0');
  const b = await time(plain.page, m, [{ name: 'plain', edits: [] }]);
  if (b.key.endsWith('-land')) await fail(`${m.map}: &terrain2=0 still drew "${b.key}"`, 3);
  if (plain.errors.length > 0) await fail(`${m.map}: console error on the plain boot: ${plain.errors[0] as string}`, 3);
  await plain.page.close();
  const mid = (t: number[]): number => [...t].sort((x, y) => x - y)[Math.floor(t.length / 2)] as number;
  const shipAll = Object.values(a.quads).flatMap((q) => q.map((e) => e.a));
  console.log(`\n${m.map} at (${m.x},${m.y}) zoom ${m.zoom}; ${land.gpu}; buffer ${a.canvas[0]}x${a.canvas[1]}; ground alone (${a.shown} drawn, ${a.hidden} hidden); program ${a.key}`);
  console.log(`  the shipped program, one ground draw: median ${mid(shipAll).toFixed(3)} ms over ${shipAll.length} quads (least block ${Math.min(...shipAll).toFixed(3)}, greatest ${Math.max(...shipAll).toFixed(3)})`);
  console.log(`  saved against it, ms a ground draw: ${'median'.padStart(8)} ${'least quad'.padStart(11)} ${'greatest'.padStart(9)} ${'by least'.padStart(9)}`);
  const rows: Record<string, { saved: number; lo: number; hi: number; byLeast: number }> = {};
  for (const v of VARIANTS.slice(1)) {
    const q = a.quads[v.name] ?? [];
    const d = q.map((e) => e.a - e.b);
    const row = { saved: mid(d), lo: Math.min(...d), hi: Math.max(...d), byLeast: Math.min(...q.map((e) => e.aLeast)) - Math.min(...q.map((e) => e.bLeast)) };
    rows[v.name] = row;
    console.log(`  ${v.name.padEnd(34)} ${row.saved.toFixed(3).padStart(8)} ${row.lo.toFixed(3).padStart(11)} ${row.hi.toFixed(3).padStart(9)} ${row.byLeast.toFixed(3).padStart(9)}   ${v.what}`);
  }
  const p = b.solo as { median: number; least: number };
  console.log(`  plain (unpaired, another boot): median ${p.median.toFixed(3)} ms, least ${p.least.toFixed(3)}; &terrain2=0, program ${b.key}, ${b.shown} drawn`);
  (report.maps as Record<string, unknown>)[m.map] = { at: m, gpu: land.gpu, land: a, rows, plain: b };
}
if (OUT !== '') {
  const file = path.resolve(REPO_ROOT, OUT);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
  console.log(`\nwrote ${file}`);
}
console.log(`load average at end: ${os.loadavg().map((n) => n.toFixed(2)).join(' ')}`);
await browser.close();
stop();
process.exit(0);
