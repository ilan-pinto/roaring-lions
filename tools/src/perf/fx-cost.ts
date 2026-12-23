/**
 * The FX frame-cost instrument (smoke uplift P1; reused by P2 and P3+P4).
 *
 *   pnpm perf:fx -- --root=<tree> --port=<n> --label=<name> [--query=<extra>]
 *
 * Serves <tree> (run the SAME script against BEFORE and AFTER trees by pointing
 * --root at each), boots `?sandbox=beit_sahwan_outskirts` on HARDWARE Metal and,
 * per quality preset (high/medium/low, or `--presets=high,medium`), times
 * `renderer.frame(1, 0)` synced by a 1x1 `readPixels` (GPU wall, rAF frozen) for:
 *   quiet z0.5 / z2.5 / z1.6 -- the three mocked views
 *   smoke                    -- a dense screen: ten side-0 Eitans lay at tiles
 *                               ringed round the zoom-1.6 centre
 *   kill                     -- 8 Lavi kills, one per 250 ms of FX time; timed
 *                               500 ms and 4 s after the last
 *   grad                     -- 24 Grad landings, timed at 250 ms and 1.75 s
 *   inf-kill                 -- GH-1400: the cap's worth of two-figure infantry teams killed over four
 *                               ticks, plus one more the cap must refuse, timed on a LIVE schedule (the
 *                               ragdolls step on the sim clock) from the first kill to 4.5 s after the
 *                               last, in windows @250ms / @1s / @4s; with a quiet and a settled control
 *
 * GH-1400 `--ragdoll-ab [--ab-rounds=<n>]` (default 3): ONLY the infantry-kill rows, per preset, as ABBA rounds of a
 * fresh boot per arm. The OFF arm is the tree as it is; the ON arm serves `preset-live.ts` with
 * `RAGDOLL_PRESETS_LIVE` rewritten to true by a Playwright route (nothing on disk changes, nothing ships), and must
 * read back the ruled cap (16 / 8 / 0). Prints on-minus-off against the gate (`fx-ragdoll-plan.ts`).
 * Draw calls come from `renderer.info` with autoReset off. The 60 Hz verdict is
 * p95 <= 16.7 ms. Refuses SwiftShader (exit 2). Frame time only: tick time is a
 * different budget and is not measured here.
 *
 * GH-974 `--no-instancing` draws per-tile structures (walls, fence, HESCO) as clones, the BEFORE arm of that A/B.
 *
 * GH-829 `--breakdown` (with `--map=<id> --dpr=<n> --rounds=<n> --burn=<k>`): swaps the FX rows
 * for a per-pass frame breakdown on one map. Each config switches ONE thing off (a composer
 * pass's `enabled`, the shadow casting pass, or a debug layer), is timed readPixels-synced, and
 * switches it back; rounds interleave the configs so load drift lands on all of them. Rows carry
 * the median over rounds, the per-round medians, p95, CPU submit time (`cpu`, frame() return
 * before the sync) and draw calls / triangles read by hand with `autoReset` off. A toggle that
 * does nothing shows as unchanged calls AND a ~0 delta. It first prints the free-running rAF
 * CADENCE (app loop live) per view: the synced rows are serialised latency, the cadence is what
 * a player's loop sees, and the two disagree (docs/PERFORMANCE.md, GH-829). `--burn=2` draws two
 * extra frames per rAF, the falsification: the cadence must stop reading 16.7 ms.
 *
 * GH-2954 `--breakdown --glint-pairs=<blocks>x<frames>` (with `--map=`): the sun glint alone, on the force (the side-0 unit
 * nearest its median tile) at zoom 1, 1.6 and 2.5. Each arm is timed against the baseline in ABBA blocks, and the arms take turns within a block so load
 * drift lands on all of them: `null` (baseline against baseline, the noise floor), `glint` (the debug layer hidden: the gain
 * uniform is 0 but the lobe still runs, so it cannot see the lobe's cost), `glint-program` (the glint materials recompiled
 * without the lobe: `GLINT_PROGRAM_EDIT`) and `glint-same` (the same recompile with nothing changed: its control).
 * Differences are baseline minus arm, so a cost reads POSITIVE, and the verdict rule is `glintVerdict`.
 *
 * WHY readPixels AND NOT gl.finish() (GH-777, `_coord/high-perf/report.md` point 1):
 * on ANGLE/Metal `gl.finish()` does not wait for the whole frame when no pass
 * samples a render target back -- `medium` read 3 ms with it and 13.9 ms with a
 * 1x1 readPixels, `low` ~3 -> 10.5 ms. A readPixels cannot return before every
 * command that writes the default framebuffer has run.
 */
import { chromium, type Page } from 'playwright';
import os from 'node:os';
import path from 'node:path';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import {
  BASELINE,
  BREAKDOWN_LAYERS,
  GLINT_ARMS,
  GLINT_PROGRAM_EDIT,
  glintVerdict,
  pairStats,
  buildSchedule,
  deltaRow,
  formatDelta,
  formatLoadLine,
  formatNetLayers,
  formatNetTotal,
  medianOf as planMedianOf,
  netCost,
  blockPairedNet,
  pairedMedian,
  pairedTotalNet,
  quantileOf,
  totalNetCost,
  parseCostArgs,
  PROBE_PREFIX,
  PROGRAM_PROBES,
  RAIN_PROBES,
  RAIN_SHADER_PROBES,
  resolveWetConfigs,
  wetConfigList,
  type Resolution,
  type ViewSpec,
  WET_BUDGET_MS,
  type WetFacts,
} from './fx-cost-plan';
import {
  BURST_TIMED_UNTIL_MS,
  EXPECTED_LIVE_CAP,
  CONTROL_BOUND_MS,
  RAGDOLL_GATE_MS,
  TWO_FIGURE_TEAMS,
  depletedVictims,
  abSchedule,
  abVerdict,
  isPresetLiveModule,
  parseRagdollArgs,
  armPlan,
  setPresetSwitches,
  stats as ragdollStats,
  sweepRowName,
  windowStats,
  type ArmRows,
  type Sample,
  type Stats as RagdollStats,
} from './fx-ragdoll-plan';

const args = process.argv.slice(2);
const arg = (n: string, d: string): string => (args.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const root = path.resolve(arg('root', process.cwd()));
// `--port=<n>`, else FX_COST_PORT, else 5211; a port something already holds
// is refused (`ui-review/port.ts`), so this never times someone else's server.
const port = await claimPort('fx-cost', 'FX_COST_PORT', 5211);
const label = arg('label', 'run');
const extra = arg('query', '');
const BUDGET_MS = 16.7;
// GH-829: `--breakdown` replaces the FX rows with a per-pass frame breakdown on
// `--map=<id>` at `--dpr=<n>` (default 2), `--rounds=<n>` interleaved passes.
// The options are parsed by the pure half (`fx-cost-plan.ts`, tested): the GH-829 command line
// (`--breakdown --map=<id>`) parses as it always did; `--maps=<a>,<b>` is the wet two-map mode
// (GH-871 P4 T10), `--views=`, `--frames=` and `--rounds=` shaping it.
const COST = parseCostArgs(args);
const BREAKDOWN = COST.breakdown;
const MAP = COST.maps[0] as string;
const DPR = COST.dpr;
const ROUNDS = COST.rounds;
const FRAMES = COST.frames;
// `--burn=<k>`: draw k extra frames per rAF in the cadence rows. The falsification
// of the cadence check: at k=2 it must stop reading 16.7 ms.
const BURN = COST.burn;
// GH-1400: `--ragdoll-ab [--ab-rounds=<n>]` replaces the FX rows with the ragdoll A/B (`fx-ragdoll-plan.ts`).
const RAGDOLL = parseRagdollArgs(args);

const VIEWS: [number, number, number][] = [
  [22, 24, 0.5],
  [5, 22, 2.5],
  [26, 22, 1.6],
];

const PRESETS = arg('presets', 'high,medium,low')
  .split(',')
  .map((q) => q.trim())
  .filter((q): q is 'high' | 'medium' | 'low' => q === 'high' || q === 'medium' || q === 'low');
if (PRESETS.length === 0) throw new Error('--presets names no preset (high, medium, low)');

const stop = devServerStopper(await ensureDevServer(port, root, 'fx-cost'), 'fx-cost');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
});

/** Boots `?sandbox=<mapId>` on a fresh page at the requested preset and refuses (exit 2)
 *  anything but hardware GPU. Shared by the GH-829 single-map run and the wet two-map run. */
async function bootPage(quality: 'high' | 'medium' | 'low', mapId: string, before?: (page: Page) => Promise<void>): Promise<{ page: Page; gpu: string }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR });
  // GH-1400: the ragdoll A/B's ON arm installs its `preset-live.ts` route here, before anything is fetched.
  if (before) await before(page);
  await page.addInitScript(musicOffInitScript({}, { quality }));
  await page.addInitScript('window.__name = (f) => f;');
  await page.goto(`http://localhost:${port}/?sandbox=${mapId}${extra}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 120000 });
  await page.waitForTimeout(4000);
  // GH-974: `--no-instancing` is the BEFORE arm of the per-tile instancing A/B -- walls, fences and HESCO are
  // clones again (`ThreeRenderer.debugPerTileInstancing`). Both arms run the same build, so nothing else differs.
  if (args.includes('--no-instancing')) {
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__lions.renderer.debugPerTileInstancing(false);
    });
    await page.waitForTimeout(1500);
  }
  const gpu = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  if (/swiftshader|llvmpipe|software/i.test(gpu) || gpu === 'unknown') {
    console.error(`fx-cost: refusing to time on "${gpu}" (need hardware Metal)`);
    await browser.close();
    stop();
    process.exit(2);
  }
  return { page, gpu };
}

/** GH-2954: the sun glint's paired arms on the force (see the header). Prints what each arm had to act on: a
 *  `glint` row with 0 glint clones, or a `glint-program` row with 0 materials drawn without the lobe, is an instrument
 *  fault and reads n/a, never 0.00. */
async function runGlintPairs(page: Page, quality: string, gpu: string, pairs: { blocks: number; frames: number }): Promise<void> {
  await page.waitForTimeout(4000);
  const before = os.loadavg();
  const out = await page.evaluate(
    ([arms, edit, blocks, per]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const r = L.renderer;
      window.requestAnimationFrame = () => 0; // freeze the app's loop; we pump frames
      const canvas: HTMLCanvasElement = r.canvas;
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      const info = r.renderer.info;
      const syncPx = new Uint8Array(4);
      const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const materials = new Set<any>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      r.scene.traverse((o: any) => {
        if (!o.isMesh) return;
        for (const m of [o.material].flat()) if (m?.userData?.rlSunGlint) materials.add(m);
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const kept = new Map<any, { hook: unknown; key: () => string }>();
      // Recompile the glint materials under a new cache key, without the lobe or (`glint-same`) with nothing changed.
      const swap = (suffix: string, change: readonly [string, string] | null) => (): void => {
        for (const m of materials) {
          const hook = m.onBeforeCompile;
          const key = m.customProgramCacheKey;
          kept.set(m, { hook, key });
          m.customProgramCacheKey = () => `${key.call(m)}|${suffix}`;
          m.onBeforeCompile = (shader: { fragmentShader: string }, renderer: unknown) => {
            hook.call(m, shader, renderer);
            if (change === null) return;
            if (!shader.fragmentShader.includes(change[0])) throw new Error(`fx-cost: glint-program: a glint shader has no "${change[0]}" to change`);
            shader.fragmentShader = shader.fragmentShader.replace(change[0], change[1]);
          };
          m.needsUpdate = true;
        }
      };
      const restore = (): void => {
        for (const [m, k] of kept) {
          m.onBeforeCompile = k.hook;
          m.customProgramCacheKey = k.key;
          m.needsUpdate = true;
        }
      };
      let clones = 0;
      const arm: Record<string, { off: () => void; on: () => void }> = {
        null: { off: () => {}, on: () => {} },
        glint: {
          off: () => {
            clones = r.setDebugLayerVisible('glint', false);
          },
          on: () => void r.setDebugLayerVisible('glint', true),
        },
        'glint-program': { off: swap('fx-no-glint', edit), on: restore },
        'glint-same': { off: swap('fx-same-glint', null), on: restore },
      };

      // One span over the block's synced frames, divided by their count: `performance.now` steps 0.1 ms here, too coarse
      // to time the frames one by one against an estimate of 0.05 ms.
      const block = (): number => {
        for (let i = 0; i < 2; i++) r.frame(1, 16);
        sync();
        const t0 = performance.now();
        for (let i = 0; i < per; i++) {
          r.frame(1, 0);
          sync();
        }
        return (performance.now() - t0) / per;
      };
      let timerStep = Infinity;
      for (let i = 0; i < 20; i++) {
        const t0 = performance.now();
        let t1 = t0;
        while (t1 === t0) t1 = performance.now();
        timerStep = Math.min(timerStep, t1 - t0);
      }
      /** What the arm draws: calls, triangles, the pre-bloom peak and the drawn materials it recompiled. */
      const facts = (): { calls: number; tris: number; max: number | null; over: number | null; compiledOut: number; same: number } => {
        info.autoReset = false;
        info.reset();
        r.frame(1, 16);
        const { calls, triangles: tris } = info.render;
        info.autoReset = true;
        sync();
        const under = (mark: string): number => [...materials].filter((m) => String(r.renderer.properties.get(m).currentProgram?.cacheKey).includes(mark)).length;
        const compiledOut = under('fx-no-glint');
        const same = under('fx-same-glint');
        const lum = r.debugPreBloomLuminance(2);
        return { calls, tris, max: lum ? lum.max : null, over: lum ? lum.fracOverThreshold : null, compiledOut, same };
      };

      // The sandbox boots looking at the middle of the map, so the force is at the edge of that frame or out of it and
      // nothing that glints is drawn. Frame the side-0 unit nearest the force's median tile instead.
      const st = L.sim.state;
      const own: [number, number][] = [];
      for (let i = 0; i < L.sim.entityCount; i++) if (st.side[i] === 0 && st.alive[i] === 1) own.push([st.posX[i] / 65536, st.posY[i] / 65536]);
      if (own.length === 0) throw new Error('fx-cost: glint: no side-0 unit to frame');
      const mid = (k: 0 | 1): number => own.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(own.length / 2)] as number;
      const [mx, my] = [mid(0), mid(1)];
      const at = own.reduce((best, p) => (Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(best[0] - mx, best[1] - my) ? p : best));
      const views = [['force-z1', 1], ['force-z1.6', 1.6], ['force-z2.5', 2.5]] as const;
      const res = views.map(([view, zoom]) => {
        r.camera.x = at[0];
        r.camera.y = at[1];
        r.camera.zoom = zoom;
        for (let i = 0; i < 40; i++) r.frame(1, 16);
        const base = facts();
        // Compile both sides of every arm once, outside the timed blocks.
        const seen: Record<string, ReturnType<typeof facts>> = {};
        for (const name of arms) {
          arm[name].off();
          seen[name] = facts();
          arm[name].on();
          r.frame(1, 16);
        }
        const diffs: Record<string, number[]> = {};
        const bases: number[] = [];
        for (let b = 0; b < blocks; b++) {
          for (const name of arms) {
            const a = (): number => block();
            const x = (): number => {
              arm[name].off();
              try {
                return block();
              } finally {
                arm[name].on();
              }
            };
            let av: number;
            let xv: number;
            if (b % 2 === 1) {
              xv = x();
              av = a();
            } else {
              av = a();
              xv = x();
            }
            (diffs[name] ??= []).push(av - xv);
            bases.push(av);
          }
        }
        bases.sort((p, q) => p - q);
        return { view, zoom, base, baseMs: bases[Math.floor(bases.length / 2)], seen, diffs };
      });
      return { res, timerStep, at, clones, materials: materials.size, tick: L.sim.tickCount as number, pr: r.renderer.getPixelRatio(), size: [canvas.width, canvas.height] };
    },
    [GLINT_ARMS, GLINT_PROGRAM_EDIT, pairs.blocks, pairs.frames] as const
  );
  const after = os.loadavg();
  console.log(
    `${label} GLINT map=${MAP}${extra ? ` query=${extra}` : ''} quality=${quality} gpu=${gpu} dprRequested=${DPR} pixelRatio=${out.pr} canvas=${out.size.join('x')} tick=${out.tick} framedTile=${out.at.map((v: number) => v.toFixed(1)).join(',')} blocks=${pairs.blocks} frames=${pairs.frames} glintClones=${out.clones} glintMaterialsInScene=${out.materials} timerStepMs=${out.timerStep.toFixed(3)}`
  );
  console.log(formatLoadLine(quality, before, after));
  const peak = (f: { max: number | null; over: number | null }): string => (f.max === null ? 'n/a' : `${f.max.toFixed(2)} over=${(100 * (f.over as number)).toFixed(3)}%`);
  const pooled: Record<string, number[]> = {};
  const fmt = (s: ReturnType<typeof pairStats>): string => `mean ${s.mean.toFixed(3)} +-${s.half.toFixed(3)} ms (median ${s.median.toFixed(3)}, q1 ${s.q1.toFixed(3)}, q3 ${s.q3.toFixed(3)}) n=${s.n}`;
  for (const v of out.res) {
    console.log(` view ${v.view} zoom=${v.zoom} baseline med ${v.baseMs.toFixed(2)} ms calls ${v.base.calls} tris ${(v.base.tris / 1000).toFixed(0)}k preBloomPeak ${peak(v.base)}`);
    for (const name of GLINT_ARMS) {
      const s = pairStats(v.diffs[name] as number[]);
      const f = v.seen[name] as { calls: number; tris: number; max: number | null; over: number | null; compiledOut: number; same: number };
      const dead = (name === 'glint' && out.clones === 0) || (name === 'glint-program' && f.compiledOut === 0) || (name === 'glint-same' && f.same === 0);
      if (!dead) (pooled[name] ??= []).push(...(v.diffs[name] as number[]));
      const cost = dead ? 'n/a (instrument fault: nothing to hide)' : fmt(s);
      console.log(`  ${name.padEnd(14)} baseline - arm ${cost}  calls ${f.calls} tris ${(f.tris / 1000).toFixed(0)}k preBloomPeak ${peak(f)} lobeCompiledOut=${f.compiledOut} sameRecompiled=${f.same}`);
    }
  }
  console.log(` pooled over the views above`);
  for (const name of GLINT_ARMS) console.log(`  ${name.padEnd(14)} ${pooled[name] ? fmt(pairStats(pooled[name])) : 'n/a'}`);
  const program = pooled['glint-program'];
  if (program) console.log(`  lobe: ${glintVerdict(pairStats(program), [pairStats(pooled['null'] as number[]), ...(pooled['glint-same'] ? [pairStats(pooled['glint-same'])] : [])])}`);
}

/** Free-running cadence with the app's own loop on (GH-829): rAF-to-rAF intervals per view,
 *  BEFORE the loop is frozen. This is what a player sees; the readPixels rows are serialised GPU
 *  latency. `tag` (e.g. ` map=ein_qasab quality=high`) is empty in the single-map run. */
async function reportCadence(page: Page, tag: string): Promise<void> {
  const cadence = await page.evaluate(async (burn) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const L = (window as any).__lions;
    const r = L.renderer;
    const base = { x: r.camera.x, y: r.camera.y, zoom: r.camera.zoom };
    const out: Record<string, { med: number; p95: number; over20: number; over25: number; frames: number }> = {};
    for (const z of [base.zoom, 1.6, 2.5]) {
      r.camera.x = base.x;
      r.camera.y = base.y;
      r.camera.zoom = z;
      await new Promise<void>((res) => requestAnimationFrame(() => res()));
      const d: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 300; i++) {
        const now = await new Promise<number>((res) =>
          requestAnimationFrame((t) => {
            for (let b = 0; b < burn; b++) r.frame(1, 0);
            res(t);
          })
        );
        d.push(now - last);
        last = now;
      }
      const sorted = [...d].sort((a, b) => a - b);
      out[`z${z}`] = { med: sorted[150], p95: sorted[285], over20: d.filter((v) => v > 20).length / d.length, over25: d.filter((v) => v > 25).length / d.length, frames: d.length };
    }
    r.camera.x = base.x;
    r.camera.y = base.y;
    r.camera.zoom = base.zoom;
    return out;
  }, BURN);
  console.log(`${label} CADENCE${tag} burn=${BURN} (app loop live, rAF intervals, loadavg ${os.loadavg().map((v) => v.toFixed(1)).join('/')}, visibility ${await page.evaluate(() => document.visibilityState)})`);
  for (const [k, v] of Object.entries(cadence)) {
    console.log(`  ${k.padEnd(6)} med ${v.med.toFixed(2)} ms  p95 ${v.p95.toFixed(2)}  >20ms ${(v.over20 * 100).toFixed(1)}%  >25ms ${(v.over25 * 100).toFixed(1)}%  (${v.frames} frames)`);
  }
}

// ---------------------------------------------------------------------------
// GH-871 P4 T10: `--breakdown --maps=<a>,<b>`, the wet two-map run.
//
// One page per map per preset, booted and cadence-read one after the other (each page's own
// rAF loop is frozen before the next boots, so a cadence never shares the GPU with another
// page), then ONE interleaved timing loop over `buildSchedule`: round -> view slot -> map ->
// config, so the reference map shares the run's load drift. Each timing is one `page.evaluate`
// that switches ONE thing off, times it readPixels-synced, and switches it back.
// ---------------------------------------------------------------------------

interface WetCell {
  /** `--pairs`: this cell's per-block differences, config minus the baseline timed in the same cell. */
  diffs?: number[];
  med: number;
  p95: number;
  cpu: number;
  calls: number;
  tris: number;
}

interface WetInstall {
  facts: WetFacts;
  pixelRatio: number;
  canvas: [number, number];
  passes: string;
  entities: number;
  mapSize: [number, number];
  boot: { x: number; y: number; zoom: number };
}

/** Installs `window.__fx` on a page whose rAF loop is about to be frozen: the config table, the
 *  view setter and the timer. Reads the renderer's wet facts, which `resolveWetConfigs` turns
 *  into which configs have something to act on. A renderer that no longer has the private
 *  fields this reads throws (never a silently-dry reading). */
async function installWetHarness(page: Page, frames: number, probeNames: readonly string[], pairs: { blocks: number; frames: number } | null): Promise<WetInstall> {
  return page.evaluate(([n, probes, programProbes, rainProbes, rainShaderProbes, pairOpt]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const L = (window as any).__lions;
    const r = L.renderer;
    for (const k of ['opts', 'rain', 'groundMat', 'reducedNow', 'ripplesAllowed']) {
      if (!(k in r)) throw new Error(`fx-cost: the renderer has no "${k}" (ThreeRenderer renamed it? the wet facts cannot be read)`);
    }
    window.requestAnimationFrame = () => 0; // freeze the app's loop; we pump frames
    const canvas: HTMLCanvasElement = r.canvas;
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
    const info = r.renderer.info;
    const syncPx = new Uint8Array(4);
    const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sun: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.scene.traverse((o: any) => {
      if (!sun && o.isDirectionalLight && o.castShadow) sun = o;
    });
    const boot = { x: r.camera.x, y: r.camera.y, zoom: r.camera.zoom };
    const shadowCurrent: number | null = sun ? sun.shadow.mapSize.x : null;
    const q = r.opts?.quality;
    const shadowPreset: number | null = q && typeof q.shadowMapSize === 'number' ? q.shadowMapSize : null;
    const facts = {
      rainMap: r.opts?.weather === 'rain',
      wetGround: r.groundMat?.wet === true,
      rainBatch: r.rain != null,
      wetDefine: r.groundMat?.defines?.THEME_WET !== undefined,
      ripplesAllowed: r.ripplesAllowed() === true,
      reducedMotion: r.reducedNow === true,
      shadowCurrent,
      shadowPreset,
    };

    interface Cfg {
      off: () => void;
      on: () => void;
      check?: () => void;
    }
    const layers = (names: string[], what: string): Cfg => {
      const flip = (visible: boolean): void => {
        let changed = 0;
        for (const l of names) changed += r.setDebugLayerVisible(l, visible);
        if (changed === 0) throw new Error(`fx-cost: ${visible ? 'showing' : 'hiding'} ${what} changed nothing (layer(s) ${names.join('+')})`);
      };
      return { off: () => flip(false), on: () => flip(true) };
    };
    // The shadow map back at the preset's own size: set mapSize, drop the render target so three
    // reallocates it on the next shadow pass, and restore both afterwards.
    const reshape = (size: number): void => {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) sun.shadow.map.dispose();
      sun.shadow.map = null;
      if (sun.shadow.mapPass) {
        sun.shadow.mapPass.dispose();
        sun.shadow.mapPass = null;
      }
    };
    const cfgs: Record<string, Cfg> = {
      baseline: { off: () => {}, on: () => {} },
      rain: layers(['rain'], 'the rain'),
      wet: layers(['wet'], 'the puddle and water amplitude'),
      marsh: layers(['marsh'], 'the marsh water'),
      ripples: layers(['ripples'], 'the ripples'),
      'wet-all': layers(['rain', 'wet', 'marsh', 'ripples'], 'the wet layers'),
    };
    // The wet ground PROGRAM off (`wet-program`): `wet-all` only zeroes uniforms, and the compiled
    // THEME_WET blocks (control-C fetch, rim derivatives, mix, roughness, normal) run in both of its
    // arms. Deleting the define changes the program's cache key (three folds `defines` into it) and
    // `needsUpdate` makes it relink; the blocks are `#ifdef THEME_WET`, so the dry ground results.
    // The rain and the ripples are hidden too. Asserted, not assumed: the program's own cacheKey
    // must differ from the wet one after the warm frames, or this throws instead of timing a no-op.
    if (facts.wetGround && facts.wetDefine) {
      const gm = r.groundMat;
      const progKey = (): string => {
        const prog = r.renderer.properties.get(gm).currentProgram;
        if (!prog || typeof prog.cacheKey !== 'string') throw new Error('fx-cost: the ground material has no current program to read a cacheKey from');
        return prog.cacheKey as string;
      };
      let wetKey = '';
      const hide = layers(['rain', 'ripples'], 'the rain and the ripples');
      cfgs['wet-program'] = {
        off: () => {
          if (gm.defines.THEME_WET === undefined) throw new Error('fx-cost: wet-program: the ground has no THEME_WET define to remove');
          r.frame(1, 0); // the previous restore has not drawn yet: make the current program the wet one before reading it
          wetKey = progKey();
          hide.off();
          delete gm.defines.THEME_WET;
          gm.needsUpdate = true;
        },
        on: () => {
          gm.defines.THEME_WET = '';
          gm.needsUpdate = true;
          hide.on();
        },
        check: () => {
          const dry = progKey();
          if (dry === wetKey) throw new Error('fx-cost: wet-program: removing THEME_WET left the same compiled program (' + dry.slice(0, 80) + '), the timing would be a no-op');
        },
      };
    }
    // Probes (`--probes=`): one thing swapped on the live page, timed against the preset's own frame.
    for (const name of probes) {
      const key = `probe:${name}`;
      if (name in programProbes) {
        if (!facts.wetGround || typeof r.debugSetWetProgram !== 'function') throw new Error(`fx-cost: probe ${name}: no wet ground program to swap`);
        const want = programProbes[name];
        const orig = r.debugWetProgram();
        const keyOf = (): string => {
          const prog = r.renderer.properties.get(r.groundMat).currentProgram;
          if (!prog || typeof prog.cacheKey !== 'string') throw new Error('fx-cost: probe: the ground material has no current program to read a cacheKey from');
          return prog.cacheKey as string;
        };
        const same = want.rim === orig.rim && want.ripples === orig.ripples && want.roughness === orig.roughness && want.glitter === orig.glitter;
        let origKey = '';
        cfgs[key] = {
          off: () => {
            r.frame(1, 0);
            origKey = keyOf();
            r.debugSetWetProgram(want);
          },
          on: () => r.debugSetWetProgram(orig),
          check: () => {
            if (!same && keyOf() === origKey) throw new Error(`fx-cost: probe ${name}: the swap left the same compiled program, the timing would be a no-op`);
            // GH-1361 slice 2: with no gain the glitter's branch is never taken, and the row would time nothing.
            if (!want.glitter && orig.glitter && !(r.groundMat.uniforms.uGlitterGain?.value > 0)) throw new Error(`fx-cost: probe ${name}: the glitter's gain is 0 (reduced motion, or the glint layer is hidden)`);
            if (same && keyOf() !== origKey) throw new Error(`fx-cost: probe ${name}: names the preset's own program but the key moved`);
          },
        };
      } else if (name in rainShaderProbes) {
        const want = rainShaderProbes[name];
        cfgs[key] = {
          off: () => {
            if (r.rain == null) throw new Error(`fx-cost: probe ${name}: no rain batch`);
            const m = r.rain.mesh.material;
            const keep = { depthTest: m.depthTest, vertexShader: m.vertexShader, fragmentShader: m.fragmentShader };
            (m as unknown as { __fxKeep?: typeof keep }).__fxKeep = keep;
            if (want.depthTest !== undefined) m.depthTest = want.depthTest;
            for (const [stage, pair] of [['vertexShader', want.vertex], ['fragmentShader', want.fragment]] as const) {
              if (!pair) continue;
              if (!m[stage].includes(pair[0])) throw new Error(`fx-cost: probe ${name}: ${stage} has no "${pair[0]}" to change (rain-batch.ts drifted?)`);
              m[stage] = m[stage].replace(pair[0], pair[1]);
            }
            m.needsUpdate = true;
          },
          on: () => {
            const m = r.rain.mesh.material;
            const keep = (m as unknown as { __fxKeep?: { depthTest: boolean; vertexShader: string; fragmentShader: string } }).__fxKeep;
            if (!keep) return;
            m.depthTest = keep.depthTest;
            m.vertexShader = keep.vertexShader;
            m.fragmentShader = keep.fragmentShader;
            m.needsUpdate = true;
          },
        };
      } else {
        const want = rainProbes[name] as number;
        cfgs[key] = {
          off: () => {
            if (r.rain == null) throw new Error(`fx-cost: probe ${name}: no rain batch`);
            r.rain.mesh.geometry.instanceCount = want;
          },
          on: () => {
            r.rain.mesh.geometry.instanceCount = r.opts.quality?.rain?.drops ?? 6000;
          },
          check: () => {
            if (r.rain.mesh.geometry.instanceCount !== want) throw new Error(`fx-cost: probe ${name}: instanceCount did not hold`);
          },
        };
      }
    }
    if (sun && shadowPreset !== null && shadowCurrent !== null && shadowPreset > shadowCurrent) {
      cfgs['shadow-full'] = {
        off: () => reshape(shadowPreset),
        on: () => reshape(shadowCurrent),
        check: () => {
          const w = sun.shadow.map?.width;
          if (w !== shadowPreset) throw new Error(`fx-cost: shadow-full timed a ${String(w)} px shadow map, expected ${shadowPreset}`);
        },
      };
    }
    const time = (): WetCell => {
      for (let i = 0; i < 20; i++) r.frame(1, 16);
      info.autoReset = false;
      info.reset();
      r.frame(1, 16);
      const calls = info.render.calls;
      const tris = info.render.triangles;
      info.autoReset = true;
      sync();
      const w: number[] = [];
      const c: number[] = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        r.frame(1, 0);
        const t1 = performance.now();
        sync();
        w.push(performance.now() - t0);
        c.push(t1 - t0);
      }
      w.sort((a, b) => a - b);
      c.sort((a, b) => a - b);
      return { med: w[Math.floor(n / 2)], p95: w[Math.floor(n * 0.95)], cpu: c[Math.floor(n / 2)], calls, tris };
    };
    // `--pairs`: ONE cell is `blocks` ABBA blocks of `per` timed frames (after 2 discarded warm frames
    // each), the baseline state against the config's, a few frames apart, so a drift slow against a
    // block cancels in the difference. The baseline config is timed against itself: the null control
    // (its pooled difference is the instrument's noise floor).
    const timePair = (cfg: Cfg, isBaseline: boolean): WetCell => {
      if (!pairOpt) throw new Error('fx-cost: timePair without --pairs');
      const per = pairOpt.frames;
      const block = (): number => {
        for (let i = 0; i < 2; i++) r.frame(1, 16);
        sync();
        const w: number[] = [];
        for (let i = 0; i < per; i++) {
          const t0 = performance.now();
          r.frame(1, 0);
          sync();
          w.push(performance.now() - t0);
        }
        w.sort((a, b) => a - b);
        return w[Math.floor(per / 2)];
      };
      const counts = (): { calls: number; tris: number } => {
        info.autoReset = false;
        info.reset();
        r.frame(1, 16);
        const out = { calls: info.render.calls, tris: info.render.triangles };
        info.autoReset = true;
        return out;
      };
      for (let i = 0; i < 20; i++) r.frame(1, 16);
      const diffs: number[] = [];
      const bs: number[] = [];
      const cpu: number[] = [];
      let seen: { calls: number; tris: number } | null = null;
      for (let b = 0; b < pairOpt.blocks; b++) {
        const runA = (): number => block();
        const runB = (): number => {
          cfg.off();
          try {
            const v = block();
            if (seen === null) {
              seen = counts();
              cfg.check?.();
            }
            return v;
          } finally {
            cfg.on();
          }
        };
        let a: number;
        let bv: number;
        if (b % 2 === 1) {
          bv = runB();
          a = runA();
        } else {
          a = runA();
          bv = runB();
        }
        diffs.push(bv - a);
        bs.push(bv);
        cpu.push(0);
      }
      void isBaseline;
      bs.sort((x, y) => x - y);
      const s = seen as { calls: number; tris: number } | null;
      return { diffs, med: bs[Math.floor(bs.length / 2)], p95: bs[Math.floor(bs.length * 0.95)], cpu: 0, calls: s ? s.calls : 0, tris: s ? s.tris : 0 };
    };
    const setView = (v: { at: { kind: string; marker?: string; x?: number; y?: number }; zoom: number | null }): void => {
      if (v.at.kind === 'boot') {
        r.camera.x = boot.x;
        r.camera.y = boot.y;
      } else if (v.at.kind === 'marker') {
        const p = L.goto(v.at.marker);
        if (!p) throw new Error(`fx-cost: marker "${v.at.marker}" is not on this map (goto returned null)`);
      } else {
        r.camera.x = v.at.x;
        r.camera.y = v.at.y;
      }
      r.camera.zoom = v.zoom ?? boot.zoom;
    };
    (window as unknown as { __fx: unknown }).__fx = { cfgs, time, timePair, setView };
    return {
      facts,
      pixelRatio: r.renderer.getPixelRatio(),
      canvas: [canvas.width, canvas.height] as [number, number],
      passes: r.post.passNames.join('>'),
      entities: L.sim.entityCount,
      mapSize: [L.sim.width, L.sim.height] as [number, number],
      boot,
    };
  }, [frames, probeNames, PROGRAM_PROBES, RAIN_PROBES, RAIN_SHADER_PROBES, pairs] as const);
}

/** One timing: set the view, switch ONE config off, time it, and switch it back (always). With
 *  `--pairs` the cell is ABBA blocks against the baseline instead (`timePair`). */
async function timeWetStep(page: Page, view: ViewSpec, config: string, paired: boolean): Promise<WetCell> {
  return page.evaluate(
    ([v, cfgName, pairedRun]) => {
      const fx = (window as unknown as {
        __fx: {
          cfgs: Record<string, { off: () => void; on: () => void; check?: () => void } | undefined>;
          time: () => WetCell;
          timePair: (cfg: { off: () => void; on: () => void; check?: () => void }, isBaseline: boolean) => WetCell;
          setView: (v: unknown) => void;
        };
      }).__fx;
      const cfg = fx.cfgs[cfgName as string];
      if (!cfg) throw new Error(`fx-cost: config "${String(cfgName)}" was scheduled but never built (its resolution said it could run)`);
      fx.setView(v);
      if (pairedRun) return fx.timePair(cfg, cfgName === 'baseline');
      cfg.off();
      try {
        const cell = fx.time();
        cfg.check?.();
        return cell;
      } finally {
        cfg.on();
      }
    },
    [view, config, paired] as const
  );
}

async function runWet(): Promise<void> {
  const configs = wetConfigList(COST.probes, COST.configs);
  for (const quality of PRESETS) {
    const loadBefore = os.loadavg();
    const booted = new Map<string, { page: Page; gpu: string; install: WetInstall; res: Record<string, Resolution> }>();
    for (const mapId of COST.maps) {
      const { page, gpu } = await bootPage(quality, mapId);
      await page.waitForTimeout(4000);
      await reportCadence(page, ` map=${mapId} quality=${quality}`);
      const install = await installWetHarness(page, FRAMES, COST.probes, COST.pairs);
      const res: Record<string, Resolution> = { [BASELINE]: { resolves: true }, ...resolveWetConfigs(install.facts) };
      for (const pr of COST.probes) res[`${PROBE_PREFIX}${pr}`] = { resolves: true };
      booted.set(mapId, { page, gpu, install, res });
    }
    const schedule = buildSchedule({ maps: COST.maps, rounds: ROUNDS, views: COST.views, configs });
    // cells[map][view][config] = one Cell per round.
    const cells: Record<string, Record<string, Record<string, WetCell[]>>> = {};
    let last: Page | null = null;
    for (const step of schedule) {
      const b = booted.get(step.map) as NonNullable<ReturnType<typeof booted.get>>;
      if (!(b.res[step.config] as Resolution).resolves) continue;
      if (last !== b.page) {
        await b.page.bringToFront();
        last = b.page;
      }
      const view = (COST.views[step.map] as readonly ViewSpec[])[step.viewIndex] as ViewSpec;
      const cell = await timeWetStep(b.page, view, step.config, COST.pairs !== null);
      (((cells[step.map] ??= {})[step.view] ??= {})[step.config] ??= []).push(cell);
    }
    for (const mapId of COST.maps) {
      const b = booted.get(mapId) as NonNullable<ReturnType<typeof booted.get>>;
      const i = b.install;
      console.log(
        `${label} BREAKDOWN map=${mapId} quality=${quality} dprRequested=${DPR} pixelRatio=${i.pixelRatio} canvas=${i.canvas.join('x')} gpu=${b.gpu} rounds=${ROUNDS} frames=${FRAMES} passes=${i.passes} entities=${i.entities} map=${i.mapSize.join('x')} boot=${JSON.stringify(i.boot)} facts=${JSON.stringify(i.facts)}`
      );
      for (const view of COST.views[mapId] as readonly ViewSpec[]) {
        console.log(` view ${view.name}`);
        const byCfg = cells[mapId]?.[view.name] ?? {};
        const base = planMedianOf((byCfg[BASELINE] ?? []).map((c) => c.med));
        for (const name of configs) {
          const resolution = b.res[name] as Resolution;
          const cs = byCfg[name];
          if (!resolution.resolves) {
            console.log(`  ${name.padEnd(26)} ${formatDelta(deltaRow(base, base, resolution))}`);
            continue;
          }
          if (!cs) throw new Error(`fx-cost: ${mapId} view ${view.name} config ${name} resolved but was never timed (the schedule skipped it)`);
          const meds = cs.map((c) => c.med);
          const m = planMedianOf(meds);
          const baseMeds = (byCfg[BASELINE] ?? []).map((c) => c.med);
          const pooled = cs.flatMap((c) => c.diffs ?? []);
          const paired =
            pooled.length > 0
              ? `${planMedianOf(pooled).toFixed(2)} [${quantileOf(pooled, 0.25).toFixed(2)},${quantileOf(pooled, 0.75).toFixed(2)}] n=${pooled.length}`
              : name === BASELINE || baseMeds.length !== meds.length
                ? 'n/a'
                : pairedMedian(meds, baseMeds).toFixed(2);
          console.log(
            `  ${name.padEnd(26)} med ${m.toFixed(2)} ms (rounds ${meds.map((v) => v.toFixed(1)).join('/')})  p95 ${planMedianOf(cs.map((c) => c.p95)).toFixed(2)}  cpu ${planMedianOf(cs.map((c) => c.cpu)).toFixed(2)}  ${formatDelta(deltaRow(base, m, resolution))}  paired ${paired}  calls ${(cs[0] as WetCell).calls}  tris ${((cs[0] as WetCell).tris / 1000).toFixed(0)}k`
          );
        }
        const medOf = (name: string): number => planMedianOf((byCfg[name] ?? []).map((c) => c.med));
        const rainCalls = byCfg['rain']?.[0]?.calls;
        const baseCalls = byCfg[BASELINE]?.[0]?.calls;
        if (rainCalls !== undefined && baseCalls !== undefined && rainCalls !== baseCalls - 1) {
          console.log(`  WARN: hiding the rain changed draw calls ${baseCalls} -> ${rainCalls}, expected exactly -1 (one instanced draw)`);
        }
        const netIn = {
          base,
          wetAll: { med: byCfg['wet-all'] ? medOf('wet-all') : 0, resolution: b.res['wet-all'] as Resolution },
          wetProgram: { med: byCfg['wet-program'] ? medOf('wet-program') : 0, resolution: b.res['wet-program'] as Resolution },
          shadowFull: { med: byCfg['shadow-full'] ? medOf('shadow-full') : 0, resolution: b.res['shadow-full'] as Resolution },
        };
        const fullSet = ['wet-all', 'wet-program', 'shadow-full'].every((n) => configs.includes(n) || !(b.res[n] as Resolution).resolves);
        if (fullSet) {
          console.log(`  ${formatNetLayers(netCost(netIn))}`);
          console.log(`  ${formatNetTotal(quality, totalNetCost(netIn))}`);
        }
        const pooledOf = (n: string): number[] | null => (byCfg[n] && byCfg[n].some((c) => c.diffs) ? byCfg[n].flatMap((c) => c.diffs ?? []) : null);
        const bp = blockPairedNet({ offDiffs: pooledOf('wet-program'), shadowFullDiffs: pooledOf('shadow-full') });
        if (bp !== null) {
          console.log(
            `  NET (total wet, block-paired) ${bp.net.toFixed(2)} ms = gross ${bp.gross.toFixed(2)} - saving ${bp.saving.toFixed(2)}  budget +${WET_BUDGET_MS[quality].toFixed(1)} ms: ${bp.net <= WET_BUDGET_MS[quality] ? 'within' : 'OVER'}  [pooled ABBA block differences; the baseline row above is the null control]`
          );
        }
        const pn = COST.pairs !== null ? null : pairedTotalNet({
          base: (byCfg[BASELINE] ?? []).map((c) => c.med),
          off: byCfg['wet-program'] ? byCfg['wet-program'].map((c) => c.med) : null,
          shadowFull: byCfg['shadow-full'] ? byCfg['shadow-full'].map((c) => c.med) : null,
        });
        if (pn !== null) {
          console.log(
            `  NET (total wet, paired) ${pn.net.toFixed(2)} ms = gross ${pn.gross.toFixed(2)} - saving ${pn.saving.toFixed(2)}  budget +${WET_BUDGET_MS[quality].toFixed(1)} ms: ${pn.net <= WET_BUDGET_MS[quality] ? 'within' : 'OVER'}  [median of per-round differences; the rows above are differences of medians]`
          );
        }
        console.log('  note: `wet` zeroes the ripple branch as well, so the rain/wet/marsh/ripples deltas are not additive; wet-program removes the whole wet ground program and the rain and ripples.');
      }
    }
    // The whole frame against the reference map's, view slot by view slot (the plan's decision-13 target).
    if (COST.maps.length >= 2) {
      const [a, ref] = COST.maps as [string, string, ...string[]];
      const av = COST.views[a] as readonly ViewSpec[];
      const rv = COST.views[ref] as readonly ViewSpec[];
      for (let k = 0; k < Math.min(av.length, rv.length); k++) {
        const ma = planMedianOf((cells[a]?.[(av[k] as ViewSpec).name]?.[BASELINE] ?? []).map((c) => c.med));
        const mr = planMedianOf((cells[ref]?.[(rv[k] as ViewSpec).name]?.[BASELINE] ?? []).map((c) => c.med));
        console.log(`WHOLE-FRAME ${quality} ${a}[${(av[k] as ViewSpec).name}] ${ma.toFixed(2)} ms vs ${ref}[${(rv[k] as ViewSpec).name}] ${mr.toFixed(2)} ms  gap ${(ma - mr).toFixed(2)}`);
      }
    }
    console.log(formatLoadLine(quality, loadBefore, os.loadavg()));
    for (const b of booted.values()) await b.page.close();
  }
}

interface Row {
  med: number;
  p95: number;
  calls: number;
  note?: string;
}

// ---- GH-1400: the infantry-kill row (ragdolls) ------------------------------------------------------------------
//
// `fx-ragdoll-plan.ts` holds the burst, the windows, the schedule and the verdict (tested). This is the browser half.

interface RagdollRead {
  team: string;
  cap: number;
  ready: boolean;
  killed: number;
  victims: number;
  /** Each victim's men still up at the kill (0: already dead). */
  menUp: number[];
  peakActiveFigures: number;
  peakInUse: number;
  maxSteps: number;
  samples: Sample[];
  quiet: number[];
  settled: number[];
  canvas: string;
  pixelRatio: number;
  tickAtLastKill: number;
  facts: string;
  sweep: { atMs: number; ms: number[] }[];
}

/**
 * The scenario, run INSIDE the page (serialised by Playwright; `window.__name` is shimmed at boot). Kills
 * `perTick` two-figure teams over four ticks at the zoom-1.6 view and times every frame from the first kill to
 * `timedUntil` ms after the last, on a LIVE schedule (a tick every three frames, alpha 1/3, 2/3, 1): ragdolls step on
 * the presentation SIM clock, so a frozen sim would time the same frame in both arms. Only `frame()` and its 1x1
 * readPixels sync are inside the bracket; the tick, `snapshot` and `onEvents` are not. Before the burst: a quiet live
 * row (no deaths); after it and a settle: a settled live row. Both are controls whose delta must read about 0.
 */
async function ragdollScenarioInPage(cfg: { view: [number, number, number]; perTick: number[]; teams: string[]; timedUntil: number; quietTicks: number; settleTicks: number; sweepMs: number[] }): Promise<RagdollRead> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const L = (window as any).__lions;
  const r = L.renderer;
  const FIXED = 65536;
  window.requestAnimationFrame = () => 0; // the app's loop is frozen; this pumps every frame
  const canvas: HTMLCanvasElement = r.canvas;
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
  const px = new Uint8Array(4);
  const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));
  const [cx, cy, cz] = cfg.view;
  r.camera.x = cx;
  r.camera.y = cy;
  r.camera.zoom = cz;
  const idx = (id: string): number => L.sim.unitTypes.findIndex((t: { id: string }) => t.id === id);
  const team = cfg.teams.find((id) => idx(id) >= 0 && !!r.infantryTemplates(id, 0));
  if (team === undefined) throw new Error(`fx-ragdoll: none of ${cfg.teams.join(', ')} is registered with a mesh in this sandbox`);
  // Open tiles near the view centre, nearest first, every other one so teams do not stack: all inside the zoom-1.6 frame.
  const open = (x: number, y: number): boolean => L.sim.blocked[y * L.sim.width + x] === 0;
  const spots: [number, number][] = [];
  for (let dy = -4; dy <= 4; dy++) for (let dx = -6; dx <= 6; dx++) if (open(cx + dx, cy + dy)) spots.push([cx + dx, cy + dy]);
  spots.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  const spread = spots.filter((_, i) => i % 2 === 0);
  const total = cfg.perTick.reduce((a, b) => a + b, 0);
  if (spread.length < total) throw new Error(`fx-ragdoll: ${spread.length} open spots for ${total} victims`);
  // GH-2960: the sandbox's opposition shoots (and its raiders blow up) whatever stands here, and a team down a man fills one
  // place under the cap, not two. It is taken out of play before the victims arrive, in both arms alike: `removeFromPlay`, which
  // draws no death and offers no ragdoll. Headless on this map and seed: with it nine whole teams and no death in 400 ticks,
  // without it eight of nine dead inside 90. `depletedVictims` refuses a read where a victim was hit anyway.
  const st = L.sim.state;
  for (let i = 0; i < st.alive.length; i++) if (st.alive[i] === 1 && st.side[i] === 1) L.sim.removeFromPlay(i);
  const victims: number[] = [];
  for (let i = 0; i < total; i++) victims.push(L.sim.spawn(idx(team), 0, spread[i][0] * FIXED, spread[i][1] * FIXED));
  r.snapshot();
  // Warm the team's mesh (a cold type is never drawn) and let the renderer place the figures.
  for (let i = 0; i < 200 && r.coldUnitTypes.has(team); i++) {
    r.frame(1, 16);
    await sleep(50);
  }
  if (r.coldUnitTypes.has(team)) throw new Error(`fx-ragdoll: ${team} never warmed`);
  let peakActiveFigures = 0;
  let maxSteps = 0;
  let peakInUse = 0;
  const watch = (): void => {
    const rs = r.ragdolls;
    let fig = 0;
    let steps = 0;
    for (const a of rs.active as { figures: number; inc: { steps: number } }[]) {
      fig += a.figures;
      steps = Math.max(steps, a.inc.steps);
    }
    peakActiveFigures = Math.max(peakActiveFigures, fig);
    peakInUse = Math.max(peakInUse, rs.figuresInUse);
    maxSteps = Math.max(maxSteps, steps);
  };
  // One live frame: the tick first when owed (outside the bracket), then frame + sync, timed.
  const liveFrame = (tick: boolean, alpha: number): number => {
    if (tick) {
      const ev = L.sim.tick();
      r.snapshot();
      r.onEvents(ev);
    }
    const t0 = performance.now();
    r.frame(alpha, 16.7);
    sync();
    const ms = performance.now() - t0;
    watch();
    return ms;
  };
  const liveTicks = (ticks: number): number[] => {
    const out: number[] = [];
    for (let t = 0; t < ticks; t++) for (let k = 1; k <= 3; k++) out.push(liveFrame(k === 1, k / 3));
    return out;
  };
  liveTicks(60); // the warm-up (3 s of sim): shaders, the figures placed, the sync settled
  // GH-1400 idle sweep (`--idle-sweep`): quiet live rows at declared wall-clock delays after this point, the app loop frozen
  // between them, so both arms take each point on the same sim tick. Each point pumps 5 untimed ticks first (an idle
  // headless page can resume slowly), then times `quietTicks`. Informational rows: the controls stay the quiet row timed
  // AFTER the sweep and the settled row.
  const sweep: { atMs: number; ms: number[] }[] = [];
  const sweepT0 = performance.now();
  for (const at of cfg.sweepMs) {
    const wait = at - (performance.now() - sweepT0);
    if (wait > 0) await sleep(wait);
    liveTicks(5);
    sweep.push({ atMs: Math.round(performance.now() - sweepT0), ms: liveTicks(cfg.quietTicks) });
  }
  // Discrete facts of the quiet frame: if any differs between arms, the flip changes the frame beyond ragdolls.
  const info = r.renderer.info;
  info.autoReset = false;
  info.reset();
  r.frame(1, 0);
  const facts = `calls ${info.render.calls} tris ${info.render.triangles} programs ${(info.programs ?? []).length} passes ${r.post.passNames.join('>')}`;
  info.autoReset = true;
  const quiet = liveTicks(cfg.quietTicks);
  // ---- the burst: `perTick[k]` victims dead before tick k; their `destroyed` events arrive with that tick.
  const samples: Sample[] = [];
  const presentation = (alpha: number): number => Math.max(0, (L.sim.tickCount - 1 + alpha) * 50);
  const recorded: { simMs: number; ms: number }[] = [];
  let next = 0;
  const menUp: number[] = victims.map((v) => (st.alive[v] === 1 ? st.figuresUp[v] : 0));
  for (let k = 0; k < cfg.perTick.length; k++) {
    for (let j = 0; j < cfg.perTick[k]; j++) L.sim.debugKill(victims[next++]);
    for (let f = 1; f <= 3; f++) {
      const ms = liveFrame(f === 1, f / 3);
      recorded.push({ simMs: presentation(f / 3), ms });
    }
  }
  // The last kill's death tick is the tick the last batch was killed BEFORE: the tick count when it was killed.
  const tickAtLastKill = L.sim.tickCount - 1;
  const lastKillMs = tickAtLastKill * 50;
  // Bounded: a sim clock that stopped advancing would otherwise hang the page. 4.5 s is 90 ticks; 400 is far past it.
  for (let guard = 0; presentation(1) - lastKillMs < cfg.timedUntil; guard++) {
    if (guard > 400) throw new Error(`fx-ragdoll: the sim clock stalled at ${presentation(1) - lastKillMs} ms after the last kill`);
    for (let f = 1; f <= 3; f++) {
      const ms = liveFrame(f === 1, f / 3);
      recorded.push({ simMs: presentation(f / 3), ms });
    }
  }
  for (const rec of recorded) samples.push({ t: rec.simMs - lastKillMs, ms: rec.ms });
  let killed = 0;
  for (const v of victims) if (L.sim.state.alive[v] === 0) killed++;
  liveTicks(cfg.settleTicks);
  const settled = liveTicks(cfg.quietTicks);
  return {
    team,
    cap: r.ragdolls.cap,
    ready: r.ragdolls.ready,
    killed,
    victims: victims.length,
    menUp,
    peakActiveFigures,
    peakInUse,
    maxSteps,
    samples,
    quiet,
    settled,
    canvas: `${canvas.width}x${canvas.height}`,
    pixelRatio: r.renderer.getPixelRatio(),
    tickAtLastKill,
    facts,
    sweep,
  };
}

const RAGDOLL_VIEW: [number, number, number] = [26, 22, 1.6];

/** Runs the scenario on a booted page at `cap` (read back first), refusing every way the read could be empty. */
async function runRagdollRows(page: Page, expectCap: number, liveCap: number, rapierRequests: () => number, sweepMs: readonly number[] = []): Promise<{ rows: ArmRows; read: RagdollRead }> {
  // The cap first: an override that did not take must say so, not time out waiting for a Rapier that cap 0 never loads.
  const cap = await page.evaluate(() => (window as unknown as { __lions: { renderer: { ragdolls: { cap: number } } } }).__lions.renderer.ragdolls.cap);
  if (cap !== expectCap) throw new Error(`fx-ragdoll: the renderer reads ragdoll cap ${cap}, this arm expects ${expectCap}`);
  if (expectCap > 0) {
    // Rapier loads asynchronously; a claim before it is ready is refused and the death keeps the animated fall.
    await page.waitForFunction(() => (window as unknown as { __lions: { renderer: { ragdolls: { ready: boolean } } } }).__lions.renderer.ragdolls.ready, null, { timeout: 60000 });
  }
  // Both arms idle the same 3 s here, so the ON arm's WASM compile and its GC are behind it before any row is timed
  // (a one-round smoke read the quiet control at +1.2 ms without this).
  await page.waitForTimeout(3000);
  // The burst is the LIVE cap's in both arms (`armPlan`): the arms must kill the same teams.
  const { burst: plan, expectedPeakFigures } = armPlan(liveCap, expectCap > 0 ? 'on' : 'off');
  const read = await page.evaluate(ragdollScenarioInPage, {
    view: RAGDOLL_VIEW,
    perTick: [...plan.perTick],
    teams: [...TWO_FIGURE_TEAMS],
    timedUntil: BURST_TIMED_UNTIL_MS,
    quietTicks: 30,
    settleTicks: 120,
    sweepMs: [...sweepMs],
  });
  if (read.killed !== plan.victims) throw new Error(`fx-ragdoll: ${read.killed} of ${plan.victims} victims died`);
  const depleted = depletedVictims(read.menUp);
  if (depleted !== null) throw new Error(depleted);
  // The cap held and was full: every figure it allows was IN FLIGHT (active, stepping), and the extra team was refused.
  if (read.peakActiveFigures !== expectedPeakFigures) {
    throw new Error(`fx-ragdoll: peak active ragdoll figures ${read.peakActiveFigures}, expected ${expectedPeakFigures} (cap ${cap})`);
  }
  if (expectCap > 0 && read.maxSteps < 30) throw new Error(`fx-ragdoll: the ragdolls took at most ${read.maxSteps} physics steps: the sim clock did not move them`);
  if (expectCap === 0 && rapierRequests() > 0) throw new Error(`fx-ragdoll: cap 0 fetched Rapier (${rapierRequests()} requests)`);
  if (expectCap > 0 && rapierRequests() === 0) throw new Error('fx-ragdoll: ragdolls are live but no Rapier request was seen');
  const idle: ArmRows = {};
  sweepMs.forEach((at, i) => {
    const pt = read.sweep[i];
    if (pt === undefined) throw new Error(`fx-ragdoll: idle sweep point ${at} ms was not taken`);
    idle[sweepRowName(at)] = ragdollStats(pt.ms);
  });
  const rows: ArmRows = { ...idle, 'quiet live': ragdollStats(read.quiet), ...windowStats(read.samples), 'settled live': ragdollStats(read.settled) };
  return { rows, read };
}

function fmtStats(s: RagdollStats): string {
  return `med ${s.med.toFixed(2)}  p95 ${s.p95.toFixed(2)}  max ${s.max.toFixed(2)}  n ${s.n}`;
}

/** `--ragdoll-ab`: per preset, `rounds` ABBA rounds of a fresh boot per arm; the ON arm serves the switch flipped. */
async function runRagdollAb(): Promise<void> {
  const browserVersion = browser.version();
  for (const quality of PRESETS) {
    const off: ArmRows[] = [];
    const on: ArmRows[] = [];
    for (const [i, arm] of abSchedule(RAGDOLL.rounds).entries()) {
      let rewrites = 0;
      let rapier = 0;
      const { page, gpu } = await bootPage(quality, MAP, async (p) => {
        p.on('request', (req) => {
          if (/rapier3d/i.test(req.url())) rapier++;
        });
        // BOTH arms route the module, so the arms differ in the switch alone: enabling routing turns Playwright's HTTP
        // cache off for the page, and the first read installed the route in the ON arm only. OFF passes the body through.
        await p.route(
          (u) => isPresetLiveModule(u.pathname),
          async (route) => {
            const resp = await route.fetch();
            const text = await resp.text();
            // Both arms SET the switch (on: true, off: false), whatever the tree ships, so the A/B survives the flip itself.
            const body = setPresetSwitches(text, { ragdolls: arm === 'on' });
            rewrites++;
            await route.fulfill({ response: resp, body });
          }
        );
      });
      if (rewrites === 0) throw new Error(`fx-ragdoll: the ${arm} arm never served preset-live.ts through its route`);
      const expectCap = arm === 'on' ? EXPECTED_LIVE_CAP[quality] : 0;
      const loadBefore = os.loadavg()[0].toFixed(2);
      const { rows, read } = await runRagdollRows(page, expectCap, EXPECTED_LIVE_CAP[quality], () => rapier, RAGDOLL.sweepMs);
      if (read.sweep.length > 0) console.log(`    idle sweep taken at ${read.sweep.map((p) => `${(p.atMs / 1000).toFixed(1)} s`).join(' / ')} after the scenario start`);
      (arm === 'on' ? on : off).push(rows);
      console.log(
        `${label} RAGDOLL quality=${quality} round=${Math.floor(i / 2) + 1} arm=${arm} cap=${read.cap} team=${read.team} ` +
          `killed=${read.killed}/${read.victims} peakActiveFigures=${read.peakActiveFigures} peakInUse=${read.peakInUse} maxSteps=${read.maxSteps} ` +
          `rapierRequests=${rapier} rewrites=${rewrites} tickAtLastKill=${read.tickAtLastKill} canvas=${read.canvas} pixelRatio=${read.pixelRatio} ` +
          `gpu=${gpu} chrome=${browserVersion} load=${loadBefore}->${os.loadavg()[0].toFixed(2)}`
      );
      console.log(`    frame facts (quiet, one frame): ${read.facts}`);
      // The quiet control in 500 ms bins (30 frames), so a decaying offset reads apart from a steady one.
      const bins: string[] = [];
      for (let b = 0; b < read.quiet.length; b += 30) bins.push(ragdollStats(read.quiet.slice(b, b + 30)).med.toFixed(1));
      console.log(`    quiet bins (500 ms medians): ${bins.join(' / ')}`);
      for (const [name, s] of Object.entries(rows)) console.log(`    ${name.padEnd(14)} ${fmtStats(s)}`);
      await page.close();
    }
    const v = abVerdict(off, on);
    console.log(`${label} RAGDOLL VERDICT quality=${quality} cap=${EXPECTED_LIVE_CAP[quality]} rounds=${RAGDOLL.rounds} (on minus off, median over boots; gate dMed <= ${RAGDOLL_GATE_MS.median} and dP95 <= ${RAGDOLL_GATE_MS.p95} on burst rows)`);
    for (const r of v.rows) {
      console.log(
        `    ${r.row.padEnd(14)} off med ${r.offMed.toFixed(2)} p95 ${r.offP95.toFixed(2)} | on med ${r.onMed.toFixed(2)} p95 ${r.onP95.toFixed(2)} | ` +
          `dMed ${r.dMed >= 0 ? '+' : ''}${r.dMed.toFixed(2)} dP95 ${r.dP95 >= 0 ? '+' : ''}${r.dP95.toFixed(2)} | off spread ${r.offSpread.toFixed(2)} | ` +
          `per round ${r.perRound.map((d) => (d >= 0 ? '+' : '') + d.toFixed(1)).join(' ')} | ${r.gated ? (r.pass ? 'PASS' : 'FAIL') : r.informational ? 'sweep (informational)' : `control (bound ${CONTROL_BOUND_MS})`}`
      );
    }
    console.log(`${label} RAGDOLL ${quality}: ${v.outcome.toUpperCase()}${v.outcome === 'inconclusive' ? ' (a control row moved more than the bound: flips nothing)' : ''}`);
  }
}

try {
  if (COST.wet) await runWet();
  // The GH-829 breakdown and the FX rows: a wet run has done its work above and has no preset left here.
  if (RAGDOLL.ab) await runRagdollAb();
  for (const quality of COST.wet || RAGDOLL.ab ? [] : PRESETS) {
    let rapier = 0;
    const { page, gpu } = await bootPage(quality, MAP, async (p) => {
      p.on('request', (req) => {
        if (/rapier3d/i.test(req.url())) rapier++;
      });
    });
    if (BREAKDOWN && COST.glintPairs) {
      await runGlintPairs(page, quality, gpu, COST.glintPairs);
      await page.close();
      continue;
    }
    if (BREAKDOWN) {
      await page.waitForTimeout(4000);
      await reportCadence(page, '');
      const out = await page.evaluate(
        ([rounds, n, layers]) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const L = (window as any).__lions;
          const r = L.renderer;
          window.requestAnimationFrame = () => 0; // freeze the app's loop; we pump frames
          const canvas: HTMLCanvasElement = r.canvas;
          const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
          const info = r.renderer.info;
          const syncPx = new Uint8Array(4);
          const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);
          const post = r.post;
          const passes: { constructor: { name: string }; enabled: boolean }[] = post.composer.passes;
          const byName = (nm: string) => passes.find((p) => p.constructor.name === nm);
          const sun = (() => {
            let found: { castShadow: boolean } | null = null;
            r.scene.traverse((o: { isDirectionalLight?: boolean; castShadow?: boolean }) => {
              if (!found && o.isDirectionalLight && o.castShadow) found = o as { castShadow: boolean };
            });
            return found as { castShadow: boolean } | null;
          })();
          const sm = r.renderer.shadowMap;
          interface Cfg {
            name: string;
            off: () => void;
            on: () => void;
          }
          const passCfg = (label: string, nm: string): Cfg => ({
            name: `-${label}`,
            off: () => {
              const p = byName(nm);
              if (!p) throw new Error(`no pass ${nm}`);
              p.enabled = false;
            },
            on: () => {
              const p = byName(nm);
              if (p) p.enabled = true;
            },
          });
          const layerCfg = (label: string, layer: string): Cfg => ({
            name: `-${label}`,
            off: () => r.setDebugLayerVisible(layer, false),
            on: () => r.setDebugLayerVisible(layer, true),
          });
          const present = (nm: string): boolean => !!byName(nm);
          const cfgs: Cfg[] = [{ name: 'baseline', off: () => {}, on: () => {} }];
          // Shadow casting pass only (map goes stale, sampling remains) vs the whole shadow (light stops casting).
          cfgs.push({ name: '-shadow-cast-pass', off: () => { sm.autoUpdate = false; sm.needsUpdate = false; }, on: () => { sm.autoUpdate = true; } });
          if (sun) cfgs.push({ name: '-shadow-all', off: () => { sun.castShadow = false; }, on: () => { sun.castShadow = true; } });
          cfgs.push(passCfg('RenderPass(scene)', 'RenderPass'));
          if (present('FogOfWarPass')) cfgs.push(passCfg('fog-pass', 'FogOfWarPass'));
          if (present('WorldGTAOPass')) cfgs.push(passCfg('GTAO', 'WorldGTAOPass'));
          const bloomName = passes.map((p) => p.constructor.name).find((nm) => /bloom/i.test(nm));
          if (bloomName) cfgs.push(passCfg('bloom', bloomName));
          cfgs.push(passCfg('OutputPass', 'OutputPass'));
          if (present('VignettePass')) cfgs.push(passCfg('vignette', 'VignettePass')); // retired from the chain; the legacy breakdown threw on it (GH-913 L7)
          if (present('SMAAPass')) cfgs.push(passCfg('SMAA', 'SMAAPass'));
          for (const [l, k] of layers) {
            cfgs.push(layerCfg(l, k));
          }
          // Ground only: every object layer hidden, the ground shader still drawn.
          const OBJECT_LAYERS = ['units', 'buildings', 'decals', 'scatter', 'decor', 'props', 'overlays'];
          cfgs.push({
            name: '-ALL-objects(ground only)',
            off: () => { for (const l of OBJECT_LAYERS) r.setDebugLayerVisible(l, false); },
            on: () => { for (const l of OBJECT_LAYERS) r.setDebugLayerVisible(l, true); },
          });
          // Everything but the scene + output: the post chain's whole cost by difference.
          const postNames = passes.map((p) => p.constructor.name).filter((nm) => nm !== 'RenderPass' && nm !== 'OutputPass');
          cfgs.push({
            name: '-ALL-POST(except Output)',
            off: () => { for (const nm of postNames) { const p = byName(nm); if (p) p.enabled = false; } },
            on: () => { for (const nm of postNames) { const p = byName(nm); if (p) p.enabled = true; } },
          });
          cfgs.push({
            name: '-ALL-POST+shadow-cast',
            off: () => { for (const nm of postNames) { const p = byName(nm); if (p) p.enabled = false; } sm.autoUpdate = false; sm.needsUpdate = false; },
            on: () => { for (const nm of postNames) { const p = byName(nm); if (p) p.enabled = true; } sm.autoUpdate = true; },
          });

          interface Cell {
            med: number;
            p95: number;
            cpu: number;
            calls: number;
            tris: number;
          }
          const time = (): Cell => {
            for (let i = 0; i < 20; i++) r.frame(1, 16);
            info.autoReset = false;
            info.reset();
            r.frame(1, 16);
            const calls = info.render.calls;
            const tris = info.render.triangles;
            info.autoReset = true;
            sync();
            const w: number[] = [];
            const c: number[] = [];
            for (let i = 0; i < n; i++) {
              const t0 = performance.now();
              r.frame(1, 0);
              const t1 = performance.now();
              sync();
              w.push(performance.now() - t0);
              c.push(t1 - t0);
            }
            w.sort((a, b) => a - b);
            c.sort((a, b) => a - b);
            return { med: w[Math.floor(n / 2)], p95: w[Math.floor(n * 0.95)], cpu: c[Math.floor(n / 2)], calls, tris };
          };
          const views: Record<string, [number, number, number]> = {};
          const boot = { x: r.camera.x, y: r.camera.y, zoom: r.camera.zoom };
          views['boot'] = [boot.x, boot.y, boot.zoom];
          views['boot-z1.6'] = [boot.x, boot.y, 1.6];
          views['boot-z2.5'] = [boot.x, boot.y, 2.5];
          const res: Record<string, Record<string, Cell[]>> = {};
          for (const [vn, [x, y, z]] of Object.entries(views)) {
            r.camera.x = x;
            r.camera.y = y;
            r.camera.zoom = z;
            res[vn] = {};
            for (let round = 0; round < rounds; round++) {
              for (const cfg of cfgs) {
                cfg.off();
                (res[vn][cfg.name] ??= []).push(time());
                cfg.on();
              }
            }
          }
          return { res, boot, passes: post.passNames.join('>'), size: [canvas.width, canvas.height], map: [L.sim.width, L.sim.height], pr: r.renderer.getPixelRatio(), sunFound: !!sun, entities: L.sim.entityCount };
        },
        [ROUNDS, FRAMES, BREAKDOWN_LAYERS] as const
      );
      console.log(`${label} BREAKDOWN map=${MAP} quality=${quality} dprRequested=${DPR} pixelRatio=${out.pr} canvas=${out.size.join('x')} gpu=${gpu} loadavg=${os.loadavg().map((v) => v.toFixed(1)).join('/')} (before) passes=${out.passes} sun=${out.sunFound} entities=${out.entities} map=${out.map.join('x')} boot=${JSON.stringify(out.boot)}`);
      type Cell = { med: number; p95: number; cpu: number; calls: number; tris: number };
      const medianOf = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
      for (const [vn, cfgs] of Object.entries(out.res as Record<string, Record<string, Cell[]>>)) {
        console.log(` view ${vn}`);
        const base = medianOf(cfgs['baseline'].map((c) => c.med));
        for (const [name, cells] of Object.entries(cfgs)) {
          const meds = cells.map((c) => c.med);
          const m = medianOf(meds);
          console.log(
            `  ${name.padEnd(26)} med ${m.toFixed(2)} ms (rounds ${meds.map((v) => v.toFixed(1)).join('/')})  p95 ${medianOf(cells.map((c) => c.p95)).toFixed(2)}  cpu ${medianOf(cells.map((c) => c.cpu)).toFixed(2)}  delta ${(m - base).toFixed(2)}  calls ${cells[0].calls}  tris ${(cells[0].tris / 1000).toFixed(0)}k`
          );
        }
      }
      console.log(`loadavg after: ${os.loadavg().map((v) => v.toFixed(1)).join('/')}`);
      await page.close();
      continue;
    }
    // Warm the two vehicle types the stress spawns, off-view, with the app loop
    // still running so their meshes load; then take them out of play.
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const idx = (id: string): number => L.sim.unitTypes.findIndex((t: { id: string }) => t.id === id);
      const warm: number[] = [];
      for (const id of ['mbt_lavi', 'apc_eitan']) {
        if (idx(id) < 0) throw new Error(`fx-cost: unit type ${id} missing from the sandbox sim`);
        warm.push(L.sim.spawn(idx(id), 0, 3 * 65536, 3 * 65536));
      }
      (window as unknown as { __warm: number[] }).__warm = warm;
    });
    await page.waitForTimeout(6000);
    const res = await page.evaluate(
      ([views, budget]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const L = (window as any).__lions;
        const r = L.renderer;
        const FIXED = 65536;
        for (const id of (window as unknown as { __warm: number[] }).__warm) L.sim.removeFromPlay(id);
        window.requestAnimationFrame = () => 0; // freeze the app's loop; we pump frames
        const canvas: HTMLCanvasElement = r.canvas;
        const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
        const info = r.renderer.info;
        const syncPx = new Uint8Array(4);
        const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);
        const time = (n: number): Row => {
          for (let i = 0; i < 20; i++) r.frame(1, 16);
          info.autoReset = false;
          info.reset();
          r.frame(1, 16);
          const calls = info.render.calls;
          info.autoReset = true;
          sync();
          const w: number[] = [];
          for (let i = 0; i < n; i++) {
            const t0 = performance.now();
            r.frame(1, 0);
            sync();
            w.push(performance.now() - t0);
          }
          w.sort((a, b) => a - b);
          return { med: w[Math.floor(n / 2)], p95: w[Math.floor(n * 0.95)], calls };
        };
        const pump = (ms: number): void => {
          for (let t = 0; t < ms - 1e-6; t += 16.7) r.frame(1, 16.7);
        };
        const handTick = (): unknown[] => {
          const ev = L.sim.tick();
          r.snapshot();
          r.onEvents(ev);
          return ev;
        };
        const idx = (id: string): number => L.sim.unitTypes.findIndex((t: { id: string }) => t.id === id);
        const open = (x: number, y: number): boolean => L.sim.blocked[y * L.sim.width + x] === 0;
        const rows: Record<string, Row> = {};
        for (const [x, y, z] of views as [number, number, number][]) {
          r.camera.x = x;
          r.camera.y = y;
          r.camera.zoom = z;
          rows[`quiet z${z}`] = time(120);
        }
        const [cx, cy, cz] = (views as [number, number, number][])[2];
        r.camera.x = cx;
        r.camera.y = cy;
        r.camera.zoom = cz;

        // Open tiles on a ring-ish scatter round the view centre.
        const spots: [number, number][] = [];
        for (let dy = -6; dy <= 6; dy += 1) for (let dx = -8; dx <= 8; dx += 1) if (open(cx + dx, cy + dy)) spots.push([cx + dx, cy + dy]);
        spots.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
        // Thin to every other tile of the sorted list so units are not stacked.
        const spread = spots.filter((_, i) => i % 3 === 0);
        spots.length = 0;
        spots.push(...spread);

        // ---- smoke: ten Eitans, each laying at a tile 2-4 round the centre.
        const smokers: number[] = [];
        for (let i = 0; i < 10 && i < spots.length; i++) smokers.push(L.sim.spawn(idx('apc_eitan'), 0, spots[i][0] * FIXED, spots[i][1] * FIXED));
        r.snapshot();
        // Also every pre-existing side-0 unit that can smoke.
        const canSmokeIdx = new Set<number>();
        L.sim.unitTypes.forEach((t: { canSmoke?: boolean }, i: number) => {
          if (t.canSmoke) canSmokeIdx.add(i);
        });
        for (let i = 0; i < L.sim.entityCount; i++) {
          if (L.sim.state.alive[i] === 1 && L.sim.state.side[i] === 0 && canSmokeIdx.has(L.sim.state.typeIdx[i]) && !smokers.includes(i) && Math.hypot(L.sim.state.posX[i] / FIXED - cx, L.sim.state.posY[i] / FIXED - cy) < 5) smokers.push(i);
        }
        smokers.forEach((id, k) => {
          const a = (k / smokers.length) * Math.PI * 2;
          const d = 2 + (k % 3);
          L.sim.queueCommand({ kind: 'smoke', ids: [id], x: Math.round((cx + Math.cos(a) * d) * FIXED), y: Math.round((cy + Math.sin(a) * d) * FIXED) });
        });
        let laid = 0;
        let ticks = 0;
        while (ticks < 200 && laid < smokers.length) {
          const ev = handTick() as { kind: string }[];
          laid += ev.filter((e) => e.kind === 'smokeLaid').length;
          ticks++;
          r.frame(1, 50);
        }
        pump(1000);
        let smokedTiles = 0;
        for (let i = 0; i < L.sim.smoke.length; i++) if (L.sim.smoke[i] > 0) smokedTiles++;
        rows['smoke z1.6'] = { ...time(90), note: `smokers ${smokers.length}, smokeLaid ${laid} in ${ticks} ticks, smoked tiles ${smokedTiles}` };

        // Let the screen decay away in the SIM (SMOKE_DECAY 1 a tick from 255),
        // so the kill and grad rows below time no smoke. Before this, the
        // screen was still drawn in every later row (P1 review).
        for (let i = 0; i < 260; i++) handTick();
        pump(100);

        // ---- kill: 8 Lavis, one every 250 ms of FX time.
        const victims: number[] = [];
        const used = new Set(spots.slice(0, 10).map((s) => `${s[0]},${s[1]}`));
        for (const s of spots.slice(10)) {
          if (victims.length >= 8) break;
          if (used.has(`${s[0]},${s[1]}`)) continue;
          victims.push(L.sim.spawn(idx('mbt_lavi'), 0, s[0] * FIXED, s[1] * FIXED));
        }
        handTick();
        pump(500);
        let killed = 0;
        for (const v of victims) {
          L.sim.debugKill(v);
          handTick();
          pump(250);
        }
        for (const v of victims) if (L.sim.state.alive[v] === 0) killed++;
        pump(250); // settle to 500 ms after the last kill (250 already pumped after it)
        rows['kill z1.6 @500ms'] = { ...time(90), note: `kills ${killed}/${victims.length} (spawned ${victims.length})` };
        pump(3500);
        rows['kill z1.6 @4s'] = time(90);

        // ---- grad: 24 landings.
        pump(6000);
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          const d = 2 + (k % 4) * 1.5;
          r.spawnShellLandingAt('rocket', cx + Math.cos(a) * d, cy + Math.sin(a) * d);
        }
        pump(250);
        rows['grad z1.6 @250ms'] = time(90);
        pump(1500);
        rows['grad z1.6 @1.75s'] = time(90);
        return { rows, budget, passes: r.post.passNames.join('>') };
      },
      [VIEWS, BUDGET_MS] as const
    );
    console.log(`${label} quality=${quality} gpu=${gpu} passes=${res.passes}`);
    for (const [k, v] of Object.entries(res.rows as Record<string, Row>)) {
      const verdict = v.p95 <= BUDGET_MS ? 'holds 60' : 'LOSES 60';
      console.log(`  ${k.padEnd(18)} med ${v.med.toFixed(2)} ms  p95 ${v.p95.toFixed(2)} ms  calls ${v.calls}  ${verdict}${v.note ? `  [${v.note}]` : ''}`);
    }
    // ---- infantry kill (GH-1400): two-figure teams over four ticks, at the cap this tree ships for the preset.
    const shippedCap = await page.evaluate(() => (window as unknown as { __lions: { renderer: { ragdolls: { cap: number } } } }).__lions.renderer.ragdolls.cap);
    const inf = await runRagdollRows(page, shippedCap, shippedCap, () => rapier);
    const infNote = `team ${inf.read.team}, killed ${inf.read.killed}/${inf.read.victims}, ragdoll cap ${inf.read.cap}, peak figures ${inf.read.peakActiveFigures}, max steps ${inf.read.maxSteps}`;
    for (const [k, v] of Object.entries(inf.rows)) {
      const name = k === 'quiet live' || k === 'settled live' ? `inf ${k}` : `inf-kill ${k.replace('burst ', '')}`;
      console.log(`  ${name.padEnd(18)} med ${v.med.toFixed(2)} ms  p95 ${v.p95.toFixed(2)} ms  max ${v.max.toFixed(2)} ms  ${v.p95 <= BUDGET_MS ? 'holds 60' : 'LOSES 60'}  [${infNote}]`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  stop();
}
