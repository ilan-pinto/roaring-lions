/**
 * GH-2952 (the trailer's T2 sound; design GH-2798, section 3.4): one sound stem per captured shot, from the game's own mixer.
 * Not a gate, and never run in CI.
 *
 *   pnpm trailer:audio -- --dir=<a trailer:capture --out> [--shot=<id>]
 *
 * For each shot under --dir that `trailer:capture` logged (`<shot>/sound-log.json`, beside its frames and `conditions.json`),
 * it hands the log, tick by tick, to the shipped `BattleAudio` (`packages/render/src/audio.ts`, type-stripped as-is into a
 * bare headless page, the `pnpm audio:mix` technique) in an `OfflineAudioContext`:
 *  - `onEvents(events, board)`: the cues `audio.ts` maps to each event (a shot by its weapon class, a hit, a near miss, an
 *    intercept, a kill, a round landing), placed and attenuated from the listener as the game places them;
 *  - `updateEngines(board, fog)`: the engine loops `engines.ts` steers from each vehicle's speed, fog-gated as in the game;
 *  - the map's ambience bed as the app picks it (`ambienceBedToPlay`). The lead switched the beds off on 2026-10-09
 *    (`AMBIENCE_ENABLED`), so today no bed is laid, exactly as no bed plays in the game.
 * No music (the bed is the edit's, Q1), no voices, nothing captured from a browser and nothing generated. The mixer's own
 * randomness is a seeded xorshift, so the same log renders the same stem.
 *
 * A stem whose shot has cue events in its window and whose peak is under -80 dBFS is refused: silence there is a fault.
 * A tick's sound starts on the first frame painted after it (`tickSample`, through `renderPlan`, which schedules every tick
 * and cuts the stem); the render may stop only on its 128-sample quantum, and a render that slips a frame from the plan is
 * refused. The stem is exactly its frame run long (frames x 800 samples
 * at 48 kHz), or refused. A cue file that is missing is refused by name, before the render (from `data/audio.json`) and in it
 * (any clip the page could not fetch), because the game would play a synth tone or nothing in its place.
 *
 * Writes `<shot>/<shot>-sfx.wav` (48 kHz, stereo, 32-bit float) and `<shot>/sound.json` (what was laid). The fire-support jet
 * flyby and incoming whistles are not events (the renderer builds their plan), so a stem does not carry them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMap, type MapJson } from '@lions/data';
import { chromium } from 'playwright';
import { ambienceBedToPlay } from '../../../packages/app/src/ambience';
import { DEFAULT_SETTINGS } from '../../../packages/app/src/settings';
import { MIX_ORIGIN, serveAudioFile, servedAudioModules, wav } from '../audio/mixer-page';
import {
  cueFiles,
  frameCount,
  logRefusal,
  missingCueRefusal,
  SAMPLE_RATE,
  silentStemRefusal,
  voicedInWindow,
  SAMPLES_PER_FRAME,
  stemLengthRefusal,
  renderPlan,
  timingRefusal,
  type SoundLog,
} from './trailer-sound';

const TAG = 'trailer:audio';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const argv = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): string | undefined => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
for (const a of argv) {
  const name = a.startsWith('--') ? a.slice(2).split('=')[0] : '';
  if (!['dir', 'shot'].includes(name) || !a.includes('=')) {
    console.error(`[${TAG}] unknown argument ${a}; usage: trailer:audio -- --dir=<capture out> [--shot=<id>]`);
    process.exit(2);
  }
}
const dirArg = flag('dir');
if (dirArg === undefined) {
  console.error(`[${TAG}] --dir=<the trailer:capture --out directory> is required`);
  process.exit(2);
}
const DIR = path.resolve(ROOT, dirArg);
const only = flag('shot');
const shots = fs
  .readdirSync(DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && (only === undefined || d.name === only) && fs.existsSync(path.join(DIR, d.name, 'sound-log.json')))
  .map((d) => d.name)
  .sort();
if (shots.length === 0) {
  console.error(`[${TAG}] no ${only ?? 'shot'} under ${DIR} has a sound-log.json (a trailer:capture run writes one; trailer:frames does not)`);
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/audio.json'), 'utf8')) as Parameters<typeof cueFiles>[0];
const modules = servedAudioModules(ROOT);

/** The bed the app hands `setAmbience` for this mission's map (null while the beds are switched off). */
function bedFor(mission: string): string | null {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/missions', `${mission}.json`), 'utf8')) as { map: { file: string } };
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/maps', `${m.map.file}.json`), 'utf8')) as MapJson;
  return ambienceBedToPlay(parseMap(map));
}

interface Rendered {
  b64: string;
  samples: number;
  timing: { tick: number; planned: number; actual: number }[];
  laid: Record<string, number>;
  engineVoicesMax: number;
  bedPlaying: boolean;
}

/** The render, in the page. Plain data in and out; the page imports the shipped mixer from the stub origin. */
async function render(page: import('playwright').Page, log: SoundLog, bed: string | null): Promise<Rendered> {
  const d = DEFAULT_SETTINGS.audio;
  const plan = renderPlan(log);
  return page.evaluate(
    async ({ log, bed, manifest, gains, origin, sr, at, total }): Promise<Rendered> => {
      // ---- a clock the mixer's timers run on, moved by the render (as `audio:mix` does) ----
      type Timer = { id: number; due: number; fn: () => void };
      let now = 0;
      let seq = 1;
      const timers: Timer[] = [];
      const w = window as unknown as Record<string, unknown>;
      w.setTimeout = (fn: () => void, ms?: number): number => {
        const id = seq++;
        timers.push({ id, due: now + Math.max(0, ms ?? 0), fn });
        return id;
      };
      w.clearTimeout = (id: number): void => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      };
      const advance = (to: number): void => {
        for (;;) {
          let best: Timer | null = null;
          for (const t of timers) if (t.due <= to && (best === null || t.due < best.due || (t.due === best.due && t.id < best.id))) best = t;
          if (best === null) break;
          timers.splice(timers.indexOf(best), 1);
          now = best.due;
          best.fn();
        }
        now = to;
      };
      // The music is `<audio>` elements in the game, outside the graph: inert stand-ins here (the stem carries no music).
      w.Audio = function (): HTMLAudioElement {
        const el = document.createElement('audio');
        el.play = (): Promise<void> => Promise.resolve();
        el.pause = (): void => undefined;
        return el;
      };

      const first = log.ticks[0].tick;
      const ctx = new OfflineAudioContext(2, total, sr);
      Object.defineProperty(ctx, 'state', { get: () => 'running' });
      w.AudioContext = function (): OfflineAudioContext {
        return ctx;
      };
      type Audio = typeof import('../../../packages/render/src/audio');
      const mod = (await import(`${origin}/audio.js`)) as Audio;
      const audio = new mod.BattleAudio();
      audio.useManifest(manifest as Parameters<typeof audio.useManifest>[0], `${origin}/audio/`);
      audio.setGains(gains);
      audio.attach();
      window.dispatchEvent(new Event('pointerdown'));
      await audio.decoded();
      // A mission plays every engine loop's data pick (`enginesOf` with a mission: null).
      audio.startEngines(null);

      const board = (k: number): { sim: unknown; vis: Map<string, number> } => {
        const t = log.ticks[k];
        const b = t.board;
        const vis = new Map<string, number>();
        for (let i = 0; i < b.posX.length; i++) vis.set(`${b.posX[i] / 65536},${b.posY[i] / 65536}`, b.vis[i]);
        return {
          vis,
          sim: {
            state: {
              posX: Int32Array.from(b.posX), posY: Int32Array.from(b.posY), alive: Uint8Array.from(b.alive), removed: Uint8Array.from(b.removed),
              typeIdx: Uint16Array.from(b.typeIdx), side: Uint8Array.from(b.side), carriedBy: Int32Array.from(b.carriedBy), tunnelIn: Int32Array.from(b.tunnelIn),
            },
            unitTypes: log.types,
            tickCount: t.tick,
            entityCount: b.posX.length,
          },
        };
      };
      type SimArg = Parameters<typeof audio.onEvents>[1];
      type EventsArg = Parameters<typeof audio.onEvents>[0];
      // Decode every engine loop before the first tick: an empty board starts the decode and voices nothing.
      audio.updateEngines({ state: {}, unitTypes: log.types, tickCount: first - 1, entityCount: 0 } as unknown as SimArg, () => false);
      for (let tries = 0; tries < 600; tries++) {
        const st = audio.engineState();
        if (st.decoded >= st.wanted) break;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      const es = audio.engineState();
      if (es.decoded < es.wanted) throw new Error(`only ${es.decoded} of ${es.wanted} engine loops decoded`);
      if (bed !== null) {
        audio.setAmbience(bed);
        for (let tries = 0; tries < 600 && !audio.ambienceState().playing; tries++) await new Promise((r) => requestAnimationFrame(() => r(null)));
        if (!audio.ambienceState().playing) throw new Error(`the ambience bed ${bed} did not start`);
      }

      const laid: Record<string, number> = {};
      const timing: { tick: number; planned: number; actual: number }[] = [];
      let engineVoicesMax = 0;
      const runTick = (k: number): void => {
        const t = log.ticks[k];
        advance(t.tick * 50);
        const { sim, vis } = board(k);
        audio.setListener(t.listener);
        audio.onEvents(t.events as unknown as EventsArg, sim as SimArg);
        audio.updateEngines(sim as SimArg, (wx, wy) => vis.get(`${wx},${wy}`) === 1);
        for (const e of t.events) laid[String(e.kind)] = (laid[String(e.kind)] ?? 0) + 1;
        engineVoicesMax = Math.max(engineVoicesMax, audio.engineState().voices.length);
        timing.push({ tick: t.tick, planned: at[k], actual: Math.round(ctx.currentTime * sr) });
      };
      runTick(0);
      for (let k = 1; k < log.ticks.length; k++) {
        void ctx.suspend(at[k] / sr).then(() => {
          runTick(k);
          void ctx.resume();
        });
      }
      const out = await ctx.startRendering();
      const inter = new Float32Array(out.length * 2);
      const l = out.getChannelData(0);
      const r = out.getChannelData(1);
      for (let i = 0; i < out.length; i++) {
        inter[i * 2] = l[i] ?? 0;
        inter[i * 2 + 1] = r[i] ?? 0;
      }
      const bytes = new Uint8Array(inter.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const bedPlaying = audio.ambienceState().playing;
      audio.dispose();
      return { b64: btoa(bin), samples: out.length, timing, laid, engineVoicesMax, bedPlaying };
    },
    { log, bed, manifest, gains: { master: d.master, music: 0, sfx: d.sfx, voice: 0 }, origin: MIX_ORIGIN, sr: SAMPLE_RATE, at: plan.at, total: plan.samples }
  );
}

let exitCode = 0;
const browser = await chromium.launch();
try {
  for (const id of shots) {
    const dir = path.join(DIR, id);
    try {
      const log = JSON.parse(fs.readFileSync(path.join(dir, 'sound-log.json'), 'utf8')) as SoundLog;
      const lr = logRefusal(log);
      if (lr !== null) throw new Error(`REFUSED: ${lr}`);
      const cond = JSON.parse(fs.readFileSync(path.join(dir, 'conditions.json'), 'utf8')) as { frames: string[] };
      const frames = frameCount(log.fromTick, log.toTick);
      if (cond.frames.length !== frames)
        throw new Error(`REFUSED: conditions.json lists ${cond.frames.length} frames; ticks ${log.fromTick + 1} to ${log.toTick} paint ${frames}`);
      const bed = bedFor(log.mission);
      const mr = missingCueRefusal(cueFiles(manifest, bed), (f) => fs.existsSync(path.join(ROOT, 'assets/audio', f)));
      if (mr !== null) throw new Error(`REFUSED: ${mr}`);

      // music-off: exempt -- the mixer runs on a stub page against an OfflineAudioContext; nothing plays.
      const context = await browser.newContext();
      const fetchedMissing: string[] = [];
      try {
        const page = await context.newPage();
        await page.route(`${MIX_ORIGIN}/**`, (route) => {
          const p = new URL(route.request().url()).pathname;
          const js = modules[p];
          if (js !== undefined) return route.fulfill({ contentType: 'text/javascript', body: js });
          if (p.startsWith('/audio/')) {
            const body = serveAudioFile(ROOT, p.slice('/audio/'.length));
            if (body === null) fetchedMissing.push(decodeURIComponent(p.slice('/audio/'.length)));
            return body ? route.fulfill({ body }) : route.fulfill({ status: 404, body: '' });
          }
          return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>trailer audio</title><body></body>' });
        });
        await page.addInitScript('globalThis.__name = (f) => f;');
        await page.goto(`${MIX_ORIGIN}/`);
        const r = await render(page, log, bed);
        // The mixer fetches the .ogg and falls back to the .m4a only where the browser cannot play Ogg; a missing .ogg is
        // the only miss that would change the stem.
        const lost = fetchedMissing.filter((f) => !f.endsWith('.m4a'));
        if (lost.length > 0) throw new Error(`REFUSED: the mixer could not fetch ${lost.map((f) => `assets/audio/${f}`).join(', ')}`);
        const tr = timingRefusal(r.timing);
        if (tr !== null) throw new Error(`REFUSED: ${tr}`);

        // The stem: cut where `renderPlan` opens it (the pre-roll is dropped), frames x 800 samples. The length check guards a
        // render that came back short; it cannot fail on a log `logRefusal` passed and a render of `plan.samples`.
        const start = renderPlan(log).stemStart;
        const buf = Buffer.from(r.b64, 'base64');
        const all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
        const n = Math.max(0, Math.min(frames * SAMPLES_PER_FRAME, r.samples - start));
        const left = new Float32Array(n);
        const right = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          left[i] = all[(start + i) * 2] ?? 0;
          right[i] = all[(start + i) * 2 + 1] ?? 0;
        }
        const sr = stemLengthRefusal(left.length, frames);
        if (sr !== null) throw new Error(`REFUSED: ${sr}`);
        let peak = 0;
        for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
        const voiced = voicedInWindow(log);
        const silent = silentStemRefusal(peak, voiced);
        if (silent !== null) throw new Error(`REFUSED: ${silent}`);
        const file = path.join(dir, `${id}-sfx.wav`);
        fs.writeFileSync(file, wav([left, right], SAMPLE_RATE, 32));
        const lateMax = Math.max(...r.timing.map((t) => t.actual - t.planned));
        const report = { shot: id, frames, samples: n, seconds: n / SAMPLE_RATE, bed, bedPlaying: r.bedPlaying, events: r.laid, cueEventsInWindow: voiced, engineVoicesMax: r.engineVoicesMax, peak, tickLateMaxSamples: lateMax };
        fs.writeFileSync(path.join(dir, 'sound.json'), JSON.stringify(report, null, 2) + '\n');
        console.log(`[${TAG}] ${id}: ${path.relative(ROOT, file)}: ${frames} frames, ${(n / SAMPLE_RATE).toFixed(3)} s; events ${JSON.stringify(r.laid)}; ` +
          `engines up to ${r.engineVoicesMax} voices; bed ${bed ?? 'none (AMBIENCE_ENABLED is false)'}; peak ${peak.toFixed(3)}; ticks at most ${lateMax} samples late`);
      } finally {
        await context.close();
      }
    } catch (e) {
      exitCode = 1;
      console.error(`[${TAG}] ${id}: ${(e as Error).message}`);
    }
  }
} finally {
  await browser.close();
}
process.exit(exitCode);
