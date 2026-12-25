/**
 * GH-3181: what fills a gap between two frames. One headless Metal browser, one page a case, the page's own log of every
 * frame, and Chrome's own trace (main thread, GPU process, JS sampling) around the moment.
 *
 *   tsx src/perf/frame-gap-trace.ts --cases=jeep1x,jeep2x,drone1x,eq-ff,eq-live [--port=5196] [--out=<dir>] [--trace=0]
 *   tsx src/perf/frame-gap-read.ts <dir>/<case>.trace.json        what filled each gap
 *
 * Cases
 *   jeep1x / jeep2x / eitan1x / drone1x / drone2x: `jurf_nadi_2_foothold`, the type ordered through the dock with a real
 *     pointer press, the trace from 0.7 s before it to 2.5 s after.
 *   eq-live: `ein_qasab_3_buildup` played by the running loop at 2x from the start to tick 5320. No orders.
 *   eq-ff: the same mission stepped by hand to tick 4700, then the running loop at 2x to tick 5320.
 * Suffixes, in any order
 *   +sync   a one-pixel read after every frame (how GH-3167's reading timed the graphics card).
 *   +names  what first reached the graphics card in a frame, by name (pictures and programs), read after the frame is timed.
 *   +press  an order case only: one press on open ground three seconds before the order, inside the same trace. The
 *           first real press on a page starts the sound system, so this page says which of the two a gap belongs to.
 *   +cpu    samples the page's main thread every 250 microseconds from the deploy screen's going to the page's end, into
 *           `<case>.cpuprofile` (it opens in DevTools). `frame-gap-cpu.ts` prints each long busy stretch as a call tree
 *           with times: what a frame's time went on, by function. A sampled page runs a little slower; read shares off
 *           it, not frame times.
 *   +menu   an order case only: before the mission is opened, the pointer really comes to rest on the menu's first
 *           button and really presses a blank corner of the menu, as a player's has by then. The log's `menu` holds the
 *           longest wait between two animation frames in the half second before, after the hover and after the press.
 *           A cost the page pays once, at its first hover or press, is then paid there and not in the mission.
 * `--wide=1` adds the browser's own categories (style, compositor, messages between its processes) to the trace, to
 *   name work that is not the page's script. A wider trace is heavier: read what ran off it, not how long it took.
 * `--trace=0` takes no trace: the page's own log only, for a timing no trace has slowed.
 *
 * Three things this tool does to the page it measures. Know them before reading a number off it.
 * 1. STARTING A TRACE STALLS EVERY PROCESS for about 370 ms, and stopping one for 120 to 160 ms (Metal, M5 Pro). A trace
 *    is therefore started once a page, before the part that is read, and never restarted. The first version saved a
 *    trace each time the page reported a stretch; each save's stall was the next stretch, 44 ticks apart, for as long
 *    as it was allowed to. The frame that follows a trace start is the tool's.
 * 2. STEPPING A MISSION BY HAND (`__lions.step`) IS NOT PLAYING IT. A hand paint starts no upload and no warm-up
 *    (GH-3168), so whatever came into view during the hand-stepped ticks is met all at once when the running loop takes
 *    over, and again at each thing's first sight afterwards: pictures uploaded whole and programs linked in the frame
 *    that draws them. `eq-ff` shows frames of 96 to 600 ms that `eq-live` passes in 4 ms at the same ticks. A long frame
 *    on a fast-forwarded page says nothing about the game until the same tick has been read on a page played live.
 * 3. The first real pointer press on a page starts the sound system (`audio.ts`): if the press under study is the first,
 *    its trace holds both. `+press` separates them.
 *
 * An order case evaluates nothing in the page while its trace is on. A Qasab case reads one number four times a second.
 */
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDevServer, stopDevServer } from '../golden-diff/browser';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { GARAGE_SEED_ACCOUNT, garageSeedScript } from '../ui-review/garage-seed';
import { gpuLaunchArgs } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { caseOf, type GapCase } from './frame-gap-cases';

const TAG = 'frame-gaps';
const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const ROOT = path.resolve(import.meta.dirname, '../../..');
const OUT = path.resolve(arg('out', path.join(ROOT, 'dist-frame-gaps')));
const TRACE = arg('trace', '1') !== '0';
const WIDE = arg('wide', '0') === '1';
/** The newest events kept by a Qasab page's trace: about 40 s of a mission at 2x. */
const RING_KB = 60_000;
/** Ein Qasab III is watched until this tick: past both stretches of the reading on RL Old Mac (4760-4840, 5160-5200). */
const QASAB_UNTIL = Number(arg('until', '5320'));
const QASAB_FF_TO = 4700;
/** `+cpu`: microseconds between two samples of the main thread. */
const CPU_INTERVAL_US = 250;
const VIEWPORT = { width: 1280, height: 720 } as const;
const STEP_MS = 120_000;

const CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'v8',
  'v8.execute',
  'disabled-by-default-v8.gc',
  'disabled-by-default-v8.cpu_profiler',
  'blink.user_timing',
  'loading',
  'gpu',
  'gpu.angle',
  'disabled-by-default-gpu.service',
  'viz',
  'toplevel',
  'input',
  'latencyInfo',
  'audio',
  'media',
  '__metadata',
  ...(WIDE
    ? [
        'blink',
        'blink_style',
        'blink.animations',
        'cc',
        'ipc',
        'mojom',
        'scheduler',
        'renderer.scheduler',
        'disabled-by-default-devtools.timeline.invalidationTracking',
        'disabled-by-default-blink.debug',
        'disabled-by-default-toplevel.ipc',
        'disabled-by-default-renderer.scheduler',
      ]
    : []),
];

/** The page's own log. A rAF chain of its own (the app's is left alone) and, once the battlefield is up, a wrap of the
 *  renderer's `frame`. A string, not a function: tsx's `keepNames` helper does not exist in the page. */
const PAGE_LOG = `(() => {
  // A dev server sends thousands of files and the browser keeps the first 250 resource timings: the physics files' were lost.
  performance.setResourceTimingBufferSize(30000);
  const G = (window.__gap = { raf: [], frames: [], input: [], sync: false, names: false, hooked: false, alarms: [], firsts: [] });
  // The longest wait between two animation frames that both began in [from, to) page ms.
  G.worstBeat = (from, to) => {
    let worst = 0;
    for (let i = 1; i < G.raf.length; i++) if (G.raf[i - 1] >= from && G.raf[i] < to) worst = Math.max(worst, G.raf[i] - G.raf[i - 1]);
    return worst;
  };
  const seenTex = new Set();
  const seenProg = new Set();
  const pathOf = (o) => {
    const parts = [];
    for (let p = o; p && parts.length < 4; p = p.parent) if (p.name) parts.push(p.name);
    return parts.join(' < ');
  };
  // '+names'. Walks the scene for pictures the renderer has given a GL texture since the last walk, and lists the
  // programs it has gained. Called after the frame is timed, and only when a count rose.
  const firstsOf = (r, gl, tick, quiet) => {
    const t0 = performance.now();
    const tex = [];
    const see = (slot, v, m, o) => {
      if (!v || !v.isTexture || seenTex.has(v.uuid)) return;
      if (!gl.properties.has(v) || !gl.properties.get(v).__webglTexture) return;
      seenTex.add(v.uuid);
      const im = v.image || {};
      tex.push([slot, v.name || '', im.width || 0, im.height || 0, m ? m.name || m.type : o.type, pathOf(o)]);
    };
    if (r.scene && r.scene.traverse)
      r.scene.traverse((o) => {
        const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of ms) {
          for (const k in m) see(k, m[k], m, o);
          // A shader material keeps its pictures in its uniforms (the flipbook, the fog, the decals).
          if (m.uniforms) for (const k in m.uniforms) see('u:' + k, m.uniforms[k] && m.uniforms[k].value, m, o);
        }
        // three's own small pictures: one a skeleton, and a batched mesh's matrices, indirection and colours.
        if (o.skeleton) see('bones', o.skeleton.boneTexture, null, o);
        for (const k of ['_matricesTexture', '_indirectTexture', '_colorsTexture']) see(k, o[k], null, o);
      });
    const progs = [];
    for (const p of gl.info.programs || [])
      if (!seenProg.has(p.id)) {
        seenProg.add(p.id);
        progs.push([p.name, String(p.cacheKey).length]);
      }
    if (!quiet) G.firsts.push({ tick, tex, progs, walkMs: performance.now() - t0 });
  };
  let last = 0;
  let slow = [];
  const beat = () => {
    const now = performance.now();
    G.raf.push(now);
    // A stretch: one beat over 80 ms, or two over 40 ms within twelve beats. Logged, never acted on (header, 1).
    const dt = last === 0 ? 0 : now - last;
    last = now;
    slow.push(dt > 40 ? 1 : 0);
    if (slow.length > 12) slow.shift();
    if (G.hooked && (dt > 80 || slow.reduce((a, b) => a + b, 0) >= 2)) {
      G.alarms.push([window.__lions.sim.tickCount, now, dt]);
      slow = [];
    }
    if (!G.hooked && window.__lions && window.__lions.renderer) {
      G.hooked = true;
      const r = window.__lions.renderer;
      const sim = window.__lions.sim;
      const inner = r.frame;
      const px = new Uint8Array(4);
      let lastTex = -1;
      let lastProg = -1;
      r.frame = function (...a) {
        const t0 = performance.now();
        const out = inner.apply(this, a);
        const t1 = performance.now();
        let t2 = t1;
        const gl = this.glRenderer;
        if (G.sync && gl) {
          const c = gl.getContext();
          c.readPixels(0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, px);
          t2 = performance.now();
        }
        const up = typeof this.tiledUploadStats === 'function' ? this.tiledUploadStats() : null;
        const nt = gl ? gl.info.memory.textures : -1;
        const np = gl ? gl.info.programs.length : -1;
        // The last two: ragdoll incidents begun so far, and soldiers mid-fall (the first man killed is where either first rises).
        const rag = this.ragdolls && typeof this.ragdolls.incidents === 'number' ? this.ragdolls.incidents : -1;
        const dying = Array.isArray(this.meshDying) ? this.meshDying.length : -1;
        G.frames.push([t0, t1 - t0, t2 - t1, sim.tickCount, np, nt, gl ? gl.info.memory.geometries : -1, up ? up.queued : -1, up ? up.steps : -1, a.length, rag, dying]);
        performance.measure('gap:frame', { start: t0, end: t2 });
        if (G.names && gl) {
          if (lastTex < 0) firstsOf(this, gl, sim.tickCount, true);
          else if (nt > lastTex || np > lastProg) firstsOf(this, gl, sim.tickCount, false);
          lastTex = nt;
          lastProg = np;
        }
        return out;
      };
    }
    requestAnimationFrame(beat);
  };
  requestAnimationFrame(beat);
  for (const type of ['pointerdown', 'pointerup', 'click'])
    document.addEventListener(type, (e) => {
      if (!e.isTrusted) return;
      G.input.push([type, performance.now(), e.timeStamp]);
      performance.mark('gap:' + type);
    }, true);
})();`;

interface PageLog {
  raf: number[];
  frames: number[][];
  input: [string, number, number][];
  alarms: [tick: number, at: number, dt: number][];
  firsts: unknown[];
  /** The ragdoll physics' files as the page fetched them: `[file, page ms it had arrived]`. GH-3000 rehearses the first
   *  ragdoll only if they are in before the first frame is drawn, so the two times are logged side by side. */
  physics?: [string, number][];
  boot?: number[];
  /** Page ms at which the deploy screen had gone. */
  gateGone?: number;
}
type W = {
  __lions?: { sim: { tickCount: number }; step(n: number): number; renderer: { coldUnitTypes: Set<string> } };
  __gap: PageLog & { sync: boolean; names: boolean };
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function softNav(page: Page, href: string): Promise<void> {
  await page.evaluate((h) => {
    const a = document.createElement('a');
    a.href = h;
    a.textContent = 'frame-gaps';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, href);
}

/** `ring`: keep only the newest events (a buffer of `RING_KB`), for a page watched for minutes. Stalls the page: header, 1. */
async function startTrace(cdp: CDPSession, ring = false): Promise<void> {
  if (!TRACE) return;
  await cdp.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: ring
      ? { recordMode: 'recordContinuously', traceBufferSizeInKb: RING_KB, includedCategories: CATEGORIES }
      : { recordMode: 'recordUntilFull', includedCategories: CATEGORIES },
    bufferUsageReportingInterval: 0,
  } as never);
}

/** `+cpu`: the sampler on this page's main thread, and the call that stops it and writes the profile. */
async function startCpu(page: Page, on: boolean, file: string): Promise<() => Promise<number>> {
  if (!on) return async () => 0;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: CPU_INTERVAL_US });
  await cdp.send('Profiler.start');
  return async () => {
    const { profile } = await cdp.send('Profiler.stop');
    const text = JSON.stringify(profile);
    fs.writeFileSync(file, text);
    return text.length;
  };
}

async function stopTrace(cdp: CDPSession, file: string): Promise<number> {
  if (!TRACE) return 0;
  const done = new Promise<string>((resolve, reject) => {
    cdp.once('Tracing.tracingComplete', (e: { stream?: string }) =>
      e.stream ? resolve(e.stream) : reject(new Error('the trace came back with no stream'))
    );
  });
  await cdp.send('Tracing.end');
  const handle = await done;
  const out = fs.createWriteStream(file);
  let bytes = 0;
  for (;;) {
    const part = (await cdp.send('IO.read', { handle, size: 4 << 20 })) as {
      data: string;
      eof: boolean;
      base64Encoded?: boolean;
    };
    const buf = Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8');
    bytes += buf.length;
    out.write(buf);
    if (part.eof) break;
  }
  await cdp.send('IO.close', { handle });
  await new Promise<void>((r) => out.end(r));
  return bytes;
}

const tickNow = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as W).__lions?.sim.tickCount ?? -1);
const pageLog = (page: Page): Promise<PageLog> =>
  page.evaluate(() => {
    const g = (window as unknown as W).__gap;
    const physics = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((e) => /rapier/i.test(e.name))
      .map((e) => [e.name.split('/').pop() ?? e.name, e.responseEnd] as [string, number]);
    const boot = performance.getEntriesByName('rl:boot').map((e) => e.startTime);
    return {
      raf: g.raf,
      frames: g.frames,
      input: g.input,
      alarms: g.alarms,
      firsts: g.firsts,
      physics,
      boot,
      gateGone: g.gateGone,
    };
  });

/** The HUD's own 2x chip. Its handler is run from the page, so it is not a press and does not start the sound system. */
async function setSpeed(page: Page, speed: 1 | 2): Promise<string> {
  if (speed === 1) return 'left at 1x';
  return page.evaluate(() => {
    const chips = [...document.querySelectorAll<HTMLButtonElement>('.rl-strip__chip')];
    const two = chips.find((b) => /^2/.test((b.textContent ?? '').trim()));
    if (!two) return 'NO 2x chip among: ' + chips.map((b) => b.textContent).join('|');
    two.click();
    return 'pressed ' + two.textContent + ', on=' + two.dataset.on;
  });
}

/** `+menu`: a real hover on the menu's first button, then a real press on a blank corner. What each cost, in animation frames. */
async function touchMenu(page: Page): Promise<Record<string, unknown>> {
  const button = page.locator('#stage a[href]:visible, #stage button:visible').first();
  const box = await button.boundingBox();
  if (!box) throw new Error('no menu button to hover');
  const label = ((await button.textContent()) ?? '').trim().slice(0, 40);
  await sleep(1500);
  const now = (): Promise<number> => page.evaluate(() => performance.now());
  const worst = (from: number, to: number): Promise<number> =>
    page.evaluate(([a, b]) => (window as unknown as { __gap: { worstBeat(a: number, b: number): number } }).__gap.worstBeat(a, b), [from, to] as const);
  const t0 = await now();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await sleep(700);
  const t1 = await now();
  // A blank corner: a press there opens nothing.
  await page.mouse.move(3, 3, { steps: 4 });
  await page.mouse.down();
  await page.mouse.up();
  await sleep(700);
  const t2 = await now();
  return { hovered: label, beforeMs: await worst(t0 - 500, t0), hoverMs: await worst(t0, t1), pressMs: await worst(t1, t2) };
}

async function boot(
  browser: Browser,
  base: string,
  c: GapCase,
  errors: string[],
  menuLog: Record<string, unknown> = {}
): Promise<{ page: Page; close(): Promise<void> }> {
  const context = await browser.newContext({ viewport: { ...VIEWPORT }, deviceScaleFactor: 1 });
  await context.addInitScript(musicOffInitScript({}, { quality: 'high' }));
  // As `perf:memory`'s orders reading seeds it: no campaign behind the mission, no upgrade kit, and an account that owns the two
  // aircraft the dock would otherwise lock.
  await context.addInitScript(
    garageSeedScript({} as never, { ...GARAGE_SEED_ACCOUNT, upgrades: {}, unlocks: ['recon_drone', 'scout_shachaf'] })
  );
  await context.addInitScript(PAGE_LOG);
  const page = await context.newPage();
  page.setDefaultTimeout(STEP_MS);
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const h = document.querySelector('.rl-scene-host')?.getAttribute('data-host');
    return h !== undefined && h !== null && h !== 'pending';
  });
  if (c.kind === 'order' && c.menu) menuLog.menu = await touchMenu(page);
  await softNav(page, `/mission/${c.mission}`);
  await dismissDeployGate(page, `${TAG} ${c.mission}`, { selectorTimeoutMs: STEP_MS, timeoutMs: STEP_MS });
  await page.evaluate(() => ((window as unknown as W).__gap.gateGone = performance.now()));
  await page.waitForFunction(() => (window as unknown as W).__lions !== undefined);
  await page.evaluate(
    ([sync, names]) => {
      const g = (window as unknown as W).__gap;
      g.sync = sync;
      g.names = names;
    },
    [c.sync, c.names] as const
  );
  return { page, close: () => context.close() };
}

async function conditions(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      gpu: gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown',
      settings: localStorage.getItem('lions.settings'),
      dpr: devicePixelRatio,
      inner: [innerWidth, innerHeight],
      tick: (window as unknown as W).__lions?.sim.tickCount,
    };
  });
}

async function orderCase(
  browser: Browser,
  cdp: CDPSession,
  base: string,
  c: GapCase & { kind: 'order' },
  log: Record<string, unknown>,
  errors: string[]
): Promise<void> {
  const { page, close } = await boot(browser, base, c, errors, log);
  try {
    // The buildable's file has landed and its pictures are still encoded: else the run says nothing.
    await page.waitForFunction((u) => (window as unknown as W).__lions?.renderer.coldUnitTypes.has(u) === true, c.unit);
    log.conditions = await conditions(page);
    const stopCpu = await startCpu(page, c.cpu, path.join(OUT, `${c.name}.cpuprofile`));
    log.speed = await setSpeed(page, c.speed);
    const tile = page.locator(`.rl-dock [data-unit="${c.unit}"]`).first();
    const box = await tile.boundingBox();
    if (!box) throw new Error(`no dock tile for ${c.unit}`);
    log.tile = box;
    await sleep(4000);
    log.coldBefore = await page.evaluate((u) => (window as unknown as W).__lions?.renderer.coldUnitTypes.has(u), c.unit);
    log.tickBefore = await tickNow(page);
    await startTrace(cdp);
    // The trace's own stall (header, 1) is over well before anything is pressed.
    await sleep(1500);
    if (c.press) {
      // Open ground in the middle of the view: a left press there selects nothing and orders nothing.
      await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 3, { steps: 4 });
      await page.mouse.down();
      await page.mouse.up();
      await sleep(3000);
    }
    // The pointer comes to rest on the tile before the press, as a player's does.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await sleep(700);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(2500);
    log.traceBytes = await stopTrace(cdp, path.join(OUT, `${c.name}.trace.json`));
    log.cpuBytes = await stopCpu();
    log.page = await pageLog(page);
    log.after = await page.evaluate((u) => {
      const L = (window as unknown as W).__lions as unknown as {
        sim: { tickCount: number };
        renderer: { coldUnitTypes: Set<string>; tiledUploadStats(): unknown };
      };
      return { tick: L.sim.tickCount, cold: L.renderer.coldUnitTypes.has(u), uploads: L.renderer.tiledUploadStats() };
    }, c.unit);
  } finally {
    await close();
  }
}

async function qasabCase(
  browser: Browser,
  cdp: CDPSession,
  base: string,
  c: GapCase & { kind: 'qasab' },
  log: Record<string, unknown>,
  errors: string[]
): Promise<void> {
  const { page, close } = await boot(browser, base, c, errors);
  try {
    log.conditions = await conditions(page);
    const stopCpu = await startCpu(page, c.cpu, path.join(OUT, `${c.name}.cpuprofile`));
    await sleep(3000);
    if (!c.live) {
      // By hand, in slices, as the reading on RL Old Mac did to earn the logistics: no frame of the running loop sees
      // these ticks (header, 2).
      for (;;) {
        const t = await tickNow(page);
        if (t >= QASAB_FF_TO) break;
        await page.evaluate((n) => (window as unknown as W).__lions?.step(n), Math.min(200, QASAB_FF_TO - t));
        await sleep(30);
      }
    }
    log.speed = await setSpeed(page, 2);
    // One trace, started here and stopped once at the end (header, 1). The frames before `readFromTick` are the tool's.
    await startTrace(cdp, true);
    await sleep(1000);
    log.readFromTick = await tickNow(page);
    for (;;) {
      if ((await tickNow(page)) >= QASAB_UNTIL) break;
      await sleep(250);
    }
    log.readToTick = await tickNow(page);
    log.traceBytes = await stopTrace(cdp, path.join(OUT, `${c.name}.trace.json`));
    log.cpuBytes = await stopCpu();
    log.page = await pageLog(page);
  } finally {
    await close();
  }
}

async function main(): Promise<boolean> {
  fs.mkdirSync(OUT, { recursive: true });
  const cases = arg('cases', 'jeep1x').split(',').map(caseOf);
  const port = await claimPort(TAG, 'FRAME_GAPS_PORT', Number(arg('port', '5196')));
  const server = await ensureDevServer(port, ROOT, TAG);
  const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs('metal') });
  let ok = true;
  try {
    const cdp = await browser.newBrowserCDPSession();
    const base = `http://localhost:${port}`;
    for (const c of cases) {
      const log: Record<string, unknown> = { case: c.name, trace: TRACE, started: new Date().toISOString() };
      const errors: string[] = [];
      const t0 = Date.now();
      // The machine's 1-, 5- and 15-minute load as the page starts: a frame time read on a busy machine is not usable.
      log.loadBefore = os.loadavg();
      try {
        if (c.kind === 'qasab') await qasabCase(browser, cdp, base, c, log, errors);
        else await orderCase(browser, cdp, base, c, log, errors);
      } catch (err) {
        ok = false;
        log.failed = String(err);
        console.error(`[${TAG}] ${c.name} FAILED: ${String(err)}`);
        // A trace left running would make the next case's start throw.
        if (TRACE) await cdp.send('Tracing.end').catch(() => undefined);
      }
      log.errors = errors;
      log.loadAfter = os.loadavg();
      log.seconds = (Date.now() - t0) / 1000;
      fs.writeFileSync(path.join(OUT, `${c.name}.log.json`), JSON.stringify(log) + '\n');
      const frames = ((log.page as PageLog | undefined)?.frames ?? []).length;
      const p = log.page as PageLog | undefined;
      if (p?.physics?.length)
        console.log(
          `[${TAG}] ${c.name}: the physics files were in at ${Math.max(...p.physics.map((f) => f[1])).toFixed(0)} ms, the first frame was logged at ${(p.frames[0]?.[0] ?? -1).toFixed(0)} ms, the deploy screen had gone at ${(p.gateGone ?? -1).toFixed(0)} ms`
        );
      console.log(
        `[${TAG}] ${c.name}: ${frames} frames logged, ${errors.length} page error(s), ${log.seconds} s, load ${os.loadavg()[0].toFixed(1)}${log.failed ? ', FAILED' : ''}`
      );
    }
  } finally {
    await browser.close();
    stopDevServer(server, TAG);
  }
  return ok;
}
main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
