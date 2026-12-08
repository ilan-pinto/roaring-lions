/**
 * GH-2057 (Visual A9): the hero sheet instrument. Not a gate.
 *
 *   pnpm exec tsx tools/src/perf/hero-sheet-captures.ts --out=<dir> [--port=5241]
 *       [--only=01,06,rubble-aftermath] [--gpu=metal|swiftshader] [--dpr=2] [--chromium=<path>]
 *
 * Ten frames (`hero-sheet-frames.ts`, `docs/art/hero-sheet.md`), each photographed through the visual gate's own
 * plumbing (`golden-diff/browser.ts`'s `capture`, `capture-protocol.ts`'s `captureScript`): boot freeze, absolute target
 * tick, frozen frame loop, a repaint at zero elapsed time. One Chromium, ONE page at a time, music off, `high`, on its
 * own port (never 5177), 1920x1080 CSS pixels at DPR 2. The HUD, minimap, alert feed and selection are hidden, so a
 * frame is the world and nothing else (fog veil lifted too).
 *
 * `--gpu=metal` (the default) REFUSES to write a frame if the page's `WEBGL_debug_renderer_info` reads a software
 * rasteriser or does not name Metal: "captured on Metal" is read off the page, not taken on trust. `--gpu=swiftshader`
 * is the author's dry run; it writes `DRY-RUN-NOT-EVIDENCE.txt` and marks every record `evidence: false`.
 *
 * Writes, under --out: `NN-<id>.png` and `NN-<id>.json` (the conditions, beside each frame), `manifest.json`,
 * `sheet.html` (the contact sheet the lead opens) and `what-was-not-shot.txt`.
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissDeployGateByState } from '../golden-diff/capture-guard';
import { capture, devServerStopper, ensureDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { threeUrl } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach } from '../ui-review/port';
import {
  FIRE_READ_EXPRESSION,
  HERO_FRAMES,
  MAP_CORNERS_EXPRESSION,
  mapCoverage,
  SHEET_CONDITIONS,
  conditionsLine,
  frameRefusal,
  frameScript,
  frameStem,
  gpuRefusal,
  selectFrames,
  sheetHtml,
  type DemolitionProbe,
  type FireProbe,
  type FrameRecord,
  type SheetGpu,
} from './hero-sheet-frames';

const TAG = 'hero-sheet';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const flag = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

const gpuMode = (flag('gpu') ?? 'metal') as SheetGpu;
if (gpuMode !== 'metal' && gpuMode !== 'swiftshader') {
  console.error(`[${TAG}] --gpu must be metal or swiftshader, got "${gpuMode}"`);
  process.exit(2);
}
const dpr = Number(flag('dpr') ?? SHEET_CONDITIONS.dpr);
const evidence = gpuMode === 'metal' && dpr === SHEET_CONDITIONS.dpr;
const OUT = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/hero-sheet'));
const frames = selectFrames(flag('only'));
const chromiumPath = flag('chromium');

/** Metal: the look-l1 launch (`perf/look-l1-captures.ts`). SwiftShader: Chromium's default, as the visual gate runs. */
const METAL_ARGS = ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'];

const git = (...a: string[]): string => {
  try {
    return execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

const { port } = await claimPortOrAttach(TAG, 'HERO_SHEET_PORT', 5241);
fs.mkdirSync(OUT, { recursive: true });
const stopServer = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
const browser = await chromium.launch({
  headless: true,
  ...(chromiumPath !== undefined ? { executablePath: chromiumPath } : {}),
  args: [...(gpuMode === 'metal' ? METAL_ARGS : []), ...(chromiumPath !== undefined ? ['--no-sandbox'] : [])],
});

let exitCode = 0;
const records: FrameRecord[] = [];
try {
  const gpu = await readUnmaskedRenderer(browser);
  console.log(`[${TAG}] tree ${REPO_ROOT} @ ${git('rev-parse', '--short', 'HEAD')}; port ${port}; gpu ${gpuMode}; renderer "${gpu}"; dpr ${dpr}; load ${os.loadavg().map((n) => n.toFixed(1)).join(' ')}`);
  const refusal = gpuRefusal(gpuMode, gpu);
  if (refusal !== null) {
    console.error(`[${TAG}] REFUSED: ${refusal}`);
    exitCode = 2;
  } else {
    if (!evidence) {
      fs.writeFileSync(
        path.join(OUT, 'DRY-RUN-NOT-EVIDENCE.txt'),
        `Shot with --gpu=${gpuMode} at DPR ${dpr} on "${gpu}". The lead judges Metal at DPR ${SHEET_CONDITIONS.dpr} only; this is the author's own check.\n`
      );
    }
    for (const f of frames) {
      const stem = frameStem(f);
      const png = path.join(OUT, `${stem}.png`);
      // One page per frame, closed before the next: ONE browser page at a time.
      const page = await browser.newPage({ viewport: SHEET_CONDITIONS.viewport, deviceScaleFactor: dpr });
      try {
        await page.addInitScript(musicOffInitScript({}, { quality: SHEET_CONDITIONS.quality }));
        const url = threeUrl(port, f.scenario);
        const script = frameScript(f);
        // The deploy gate is dismissed by its STATE (the button enabled, one click, the overlay gone), never by a retry count.
        const got = await capture(page, url, script, png, `${TAG}:${f.scenario.id}`, f.scenario.mission !== undefined, undefined, dismissDeployGateByState);
        const corners = (await page.evaluate(MAP_CORNERS_EXPRESSION)) as { x: number; y: number }[];
        const coverage = mapCoverage(corners, got.rect.w, got.rect.h);
        const demolition = f.demolishes !== undefined ? ((await page.evaluate('window.__heroProbe ?? null')) as DemolitionProbe | null) : undefined;
        // After the photograph: ten more ticks in the page, to count the fire events either side of the frame's tick.
        const fire = f.exchange === true ? ((await page.evaluate(FIRE_READ_EXPRESSION)) as FireProbe) : undefined;
        const wrong = frameRefusal(f, { ...got, mapCoverage: coverage, demolition, fire });
        if (wrong !== null) throw new Error(wrong);
        const rec: FrameRecord = {
          slot: f.slot,
          id: f.scenario.id,
          title: f.title,
          conditions: conditionsLine(f),
          file: `${stem}.png`,
          sha256: crypto.createHash('sha256').update(fs.readFileSync(png)).digest('hex'),
          url,
          tick: got.tick,
          camera: got.camera,
          rect: got.rect,
          dpr: got.dpr,
          viewport: SHEET_CONDITIONS.viewport,
          quality: SHEET_CONDITIONS.quality,
          gpu,
          mapCoverage: Number(coverage.toFixed(3)),
          ...(demolition !== undefined && demolition !== null ? { demolition } : {}),
          ...(fire !== undefined ? { fire } : {}),
          backend: got.backend !== undefined ? `${got.backend.kind} ${got.backend.adapter ?? ''}`.trim() : 'unknown',
          evidence,
        };
        fs.writeFileSync(path.join(OUT, `${stem}.json`), JSON.stringify(rec, null, 2) + '\n');
        records.push(rec);
        console.log(`[${TAG}] ${stem}: ${rec.conditions}; tick ${rec.tick}; map ${Math.round(coverage * 100)}% of frame; ${got.rect.w}x${got.rect.h} css at dpr ${got.dpr}`);
      } catch (err) {
        exitCode = 1;
        console.error(`[${TAG}] ${stem} FAILED: ${(err as Error).message}`);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  stopServer();
}

if (exitCode !== 2) {
  const shotIds = new Set(records.map((r) => r.id));
  const notShot = [
    ...HERO_FRAMES.filter((f) => !shotIds.has(f.scenario.id)).map((f) => `${frameStem(f)}: not shot in this run`),
    'No frame at any zoom but 1, and none at a time of day the map does not carry (frames 07 and 09 name tod=dusk on purpose).',
    'No `kit` toggle frame and no selection or HUD frame: the sheet is the world with the interface off, and the fog-of-war veil lifted (`fog` debug layer).',
    'The faint team rings under own units stay (they are part of the shipped unit overlay, `overlays` layer); no frame shows a selection.',
    'No motion: each frame is one frozen tick. The 3-second test shows stills.',
    evidence ? 'Metal at DPR 2, as the sheet requires.' : `NOT Metal at DPR ${SHEET_CONDITIONS.dpr}: a dry run, not evidence.`,
  ];
  fs.writeFileSync(path.join(OUT, 'what-was-not-shot.txt'), notShot.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'sheet.html'), sheetHtml(records, notShot));
  fs.writeFileSync(
    path.join(OUT, 'manifest.json'),
    JSON.stringify(
      {
        issue: 'GH-2057',
        tree: git('rev-parse', 'HEAD'),
        branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
        capturedAt: new Date().toISOString(),
        gpuMode,
        evidence,
        conditions: SHEET_CONDITIONS,
        frames: records,
        notShot,
      },
      null,
      2
    ) + '\n'
  );
}
if (exitCode !== 2) console.log(`[${TAG}] wrote ${records.length} of ${frames.length} frame(s) to ${OUT}${evidence ? '' : ' (DRY RUN, not evidence)'}`);
process.exit(exitCode);
