// The unit value gate (GH-2048, A1 of the commercial-readiness plan): `pnpm value:census`.
//
// Does each unit type differ from the ground under it by a clear step in LUMINANCE, on every theme, in the frame a player sees?
// (docs/superpowers/specs/2026-12-04-unit-value-gate-design.md; the maths is `value-gate-metrics.ts`, the words are
// `value-census-report.ts`, the page half is `value-census-page.ts`, the ground is `value-census-fixture.ts`.)
//
//   pnpm value:census -- --port=5268 --themes=arid --units=inf_squad,mbt_lavi          # a smoke: one theme, two types
//   pnpm value:census -- --port=5268 --gpu=metal                                          # the full table, on RL Mac
//   pnpm value:census -- --port=5268 --bar=0.15 --gate                                    # exit 1 on any LOW cell
//   pnpm value:census -- --port=5268 --themes=arid --units=inf_squad,mbt_lavi --tint --bar=0.15 --gate   # the failing input: exit 1
//
// REPORT-ONLY. It prints today's numbers and exits 0 unless the instrument itself failed (2); `--gate` (with an explicit `--bar`)
// exits 1 on a LOW cell. No bar is hard-coded as a gate. LOW / MID / OK are the `rts-art-direction` skill's estimate, a print label.
//
// What it reads. A private Sim and a real ThreeRenderer on a synthetic fixture map (one patch of each ground class, one unit of
// every roster type on each), at the renderer's own default zoom, and per frame: arm A (units drawn), arm B (the `units` layer
// hidden), both with the sun shadow OFF (a held toggle) and with the overlays and the ambient-occlusion halo off; and arm C
// (units drawn, shadow ON) for the shadow's own contrast. The frames are screenshots of the final composited canvas.
//
// Numbers from SwiftShader (CI) and from Metal (RL Mac) are NEVER compared with each other: the capture-conditions block says which
// one a table is, and `--gpu=` refuses (exit 2) a browser that is not what was asked for. Locally only a smoke run; the full table is
// for Metal or CI.
//
// Flags: --themes=arid,highland,green,wetland  --units=default|all|<ids>  --port=<n>  --gpu=metal|swiftshader  --dpr=<n>
//        --size=1440x900  --zoom=<n> (absent: the renderer's default)  --bar=<fraction>  --gate  --basis=body|best
//        --ao=on|off (default off)  --tint  --out=<json>  --chromium=<path>  --quality=high|medium|low
//        --shots=<dir>  (keep each frame's three screenshots, and the last tinted one, for a look)

import { chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { units as unitCatalogue, type TerrainTheme } from '@lions/data';
import { conditionsBlock, readConditions } from './capture-conditions';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimGpuBackend, gpuLaunchArgs } from '../ui-review/gpu';
import { claimPort } from '../ui-review/port';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import {
  ALL_UNIT_TYPES,
  DEFAULT_ROSTER,
  ISOLATED_GROUNDS,
  THEMES,
  UNIT_CLASS_OF,
  GROUND_CLASSES,
  type UnitClass,
} from './value-census-fixture';
import type { BootConfig, BootReport, ShowReport } from './value-census-page';
import {
  MASK_THRESHOLD,
  barsFor,
  measureFrame,
  nextTintLevel,
  unitMask,
  type Anchor,
  type CellReading,
  type Frame,
  type LabelBasis,
} from './value-gate-metrics';
import {
  barLine,
  classSummary,
  gateArgsRefusal,
  labelOf,
  themeTables,
  verdictOf,
  type CellRecord,
} from './value-census-report';

const TAG = 'value-census';
const LEAD_PORT = 5177;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MODULE_PATH = `/@fs${REPO_ROOT}/tools/src/perf/value-census-page.ts`;
/** The constructed failing input stops when every unit's body is within this of its ground (the gate asks for under 0.02). */
const TINT_CONVERGED = 0.01;
const TINT_MAX_ITERATIONS = 10;
/** A shadow pixel is still a unit's own within this many tiles of its body. */
const SHADOW_REACH_TILES = 3;

const args = process.argv.slice(2);
const arg = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const flag = (n: string): boolean => args.includes(`--${n}`);

function fail(msg: string): never {
  console.error(`[${TAG}] ${msg}`);
  process.exit(2);
}

const portFlag = args.find((a) => a.startsWith('--port='));
if (portFlag !== undefined && Number(portFlag.slice(7)) === LEAD_PORT) fail(`refusing port ${LEAD_PORT}: it is the lead's dev server`);
const gpuArm = claimGpuBackend(TAG);
const port = await claimPort(TAG, 'VALUE_CENSUS_PORT', 5268);
if (port === LEAD_PORT) fail(`refusing port ${LEAD_PORT}: it is the lead's dev server`);

const themes = (arg('themes') ?? THEMES.join(',')).split(',').filter(Boolean) as TerrainTheme[];
for (const t of themes) if (!THEMES.includes(t)) fail(`--themes: "${t}" is not one of ${THEMES.join(', ')}`);
const unitsArg = arg('units') ?? 'default';
const roster: string[] = unitsArg === 'default' ? [...DEFAULT_ROSTER] : unitsArg === 'all' ? [...ALL_UNIT_TYPES] : unitsArg.split(',').filter(Boolean);
for (const u of roster) {
  if (!(u in UNIT_CLASS_OF)) fail(`--units: "${u}" is not in the fixture's class table (value-census-fixture.ts UNIT_CLASS_OF)`);
}
if (roster.length === 0) fail('--units: no unit types');
const barRaw = arg('bar');
const bar = barRaw === undefined ? null : Number(barRaw);
const gate = flag('gate');
const refusal = gateArgsRefusal(gate, bar);
if (refusal !== null) fail(refusal);
const basis = (arg('basis') ?? 'body') as LabelBasis;
if (basis !== 'body' && basis !== 'best') fail('--basis must be body or best');
const ao = (arg('ao') ?? 'off') === 'on';
const tint = flag('tint');
const quality = (arg('quality') ?? 'high') as BootConfig['quality'];
const dpr = Number(arg('dpr') ?? (gpuArm === 'metal' ? 2 : 1));
if (!(dpr > 0 && dpr <= 2)) fail('--dpr must be in (0, 2] (the renderer caps its pixel ratio at 2)');
const [vw, vh] = (arg('size') ?? '1440x900').split('x').map(Number);
if (!(vw > 0 && vh > 0)) fail('--size must be <width>x<height>');
const zoomArg = arg('zoom');
const outFile = path.resolve(REPO_ROOT, arg('out') ?? path.join('.superpowers', `value-census${tint ? '-tint' : ''}.json`));
const chromiumPath = arg('chromium') ?? '';
const shotsDir = arg('shots');
const bars = barsFor(bar);

interface PageApi {
  boot(cfg: BootConfig): Promise<BootReport>;
  show(i: number): ShowReport;
  arm(name: 'body' | 'ground' | 'shadow'): { sunCastShadow: boolean };
  tint(levels: Record<string, number> | null): number;
  dispose(): void;
}
type W = { __vc: PageApi; __name?: (f: unknown) => unknown };

const errors: string[] = [];
const cells: CellRecord[] = [];
const themeReports: Record<string, unknown> = {};
let conditions: ReturnType<typeof readConditions> | null = null;

const stop = devServerStopper(await ensureDevServer(port, REPO_ROOT, TAG), TAG);
const browser = await chromium.launch({
  headless: true,
  args: gpuLaunchArgs(gpuArm),
  ...(chromiumPath === '' ? {} : { executablePath: chromiumPath }),
});

async function shot(page: Page): Promise<Buffer> {
  return page.screenshot({ type: 'png', timeout: 180_000 });
}
function decode(buf: Buffer): Frame {
  const p = PNG.sync.read(buf);
  return { width: p.width, height: p.height, data: p.data };
}

let gpuString = 'unknown';
try {
  for (const theme of themes) {
    const pageErrors: string[] = [];
    const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr });
    page.setDefaultTimeout(0);
    page.on('pageerror', (e) => pageErrors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(`console.error: ${m.text()}`);
    });
    try {
      await page.addInitScript(musicOffInitScript({}, { quality }));
      await page.addInitScript('window.__name = (f) => f;');
      console.log(`[${TAG}] ${theme}: booting (${roster.length} types x ${ISOLATED_GROUNDS.length} grounds)...`);
      await page.goto(`http://localhost:${port}/`, { waitUntil: 'load', timeout: 120_000 });
      const boot = await page.evaluate(
        async ([modulePath, cfg]) => {
          (window as unknown as W).__vc = (await import(/* @vite-ignore */ modulePath as string)) as PageApi;
          return (window as unknown as W).__vc.boot(cfg as BootConfig);
        },
        [MODULE_PATH, { theme, units: roster, quality, ao, ...(zoomArg === undefined ? {} : { zoom: Number(zoomArg) }) }] as const
      );
      gpuString = boot.gpu;
      const software = /swiftshader|software/i.test(boot.gpu);
      if (gpuArm === 'metal' && !/metal/i.test(boot.gpu)) throw new Error(`--gpu=metal asked for Metal and the page reports "${boot.gpu}"`);
      if (gpuArm === 'swiftshader' && !software) throw new Error(`--gpu=swiftshader asked for SwiftShader and the page reports "${boot.gpu}"`);
      if (boot.backend !== 'legacy-gl') throw new Error(`the legacy backend is the shipped one; the page drew on "${boot.backend}"`);
      if (boot.failed.length > 0) throw new Error(`these types did not load or never drew as a unit (a proxy box is not a unit): ${boot.failed.join(', ')}`);
      if (conditions === null) {
        conditions = readConditions(`three.js WebGLRenderer (legacy path, the shipped one) on ${boot.gpu}`);
        for (const line of conditionsBlock(conditions)) console.log(line);
        console.log(`  gpu arm:      --gpu=${gpuArm}`);
        console.log(`  resolution:   ${vw}x${vh} CSS px at DPR ${dpr} = ${Math.round(vw * dpr)}x${Math.round(vh * dpr)} px (renderer pixel ratio cap 2)`);
        console.log(`  zoom:         ${boot.zoom} (${zoomArg === undefined ? "the renderer's default camera zoom" : '--zoom'})`);
        console.log(`  tick:         0 (no tick is ever run; every frame is a repaint at zero elapsed time)`);
        console.log(`  quality:      ${quality}; time of day: the theme's default (day); ambient occlusion: ${ao ? 'ON (its halo joins the unit mask)' : 'off in every arm'}; overlays, team outline and fog veil: off`);
        console.log(`  roster:       ${roster.length} type(s) x ${ISOLATED_GROUNDS.length} grounds (${ISOLATED_GROUNDS.map((g) => g.id).join(', ')}); not isolated: ${GROUND_CLASSES.filter((g) => g.symbol === null).map((g) => g.id).join(', ')}`);
        console.log(`  mask:         arm A vs arm B differ by more than ${MASK_THRESHOLD} of 255 in any channel; sun shadow disabled in both`);
        for (const l of barLine(bar)) console.log(`  ${l}`);
        if (tint) console.log('  TINT:         the constructed failing input: every unit flat-tinted until its body reads the ground\'s luminance');
        console.log(software ? '  NOTE: SOFTWARE rasteriser. These numbers are never compared with a Metal run.' : '');
      }

      // Pass 1, shadow off: the body arm, the ground arm, and a second ground arm as the repaint control.
      const shown: ShowReport[] = [];
      const bodyPng: Buffer[] = [];
      const groundPng: Buffer[] = [];
      for (const f of boot.frames) {
        const info = await page.evaluate((i) => (window as unknown as W).__vc.show(i), f.index);
        shown.push(info);
        await page.evaluate(() => (window as unknown as W).__vc.arm('body'));
        bodyPng.push(await shot(page));
        await page.evaluate(() => (window as unknown as W).__vc.arm('ground'));
        const g = await shot(page);
        groundPng.push(g);
        const again = await shot(page);
        const control = unitMask(decode(g), decode(again)).reduce((s, v) => s + v, 0);
        if (control > 0) errors.push(`[${theme}] frame ${f.index}: two repaints of the same ground differ in ${control} px at the mask threshold: the repaint control must read 0`);
        process.stdout.write('.');
      }
      // Pass 2, shadow on.
      const shadowPng: Buffer[] = [];
      for (const f of boot.frames) {
        await page.evaluate((i) => (window as unknown as W).__vc.show(i), f.index);
        const arm = await page.evaluate(() => (window as unknown as W).__vc.arm('shadow'));
        if (!arm.sunCastShadow) errors.push(`[${theme}] the sun shadow did not come on for the shadow reading`);
        shadowPng.push(await shot(page));
        process.stdout.write('.');
      }
      await page.evaluate(() => (window as unknown as W).__vc.arm('body')); // shadow off again

      if (shotsDir !== undefined) {
        mkdirSync(shotsDir, { recursive: true });
        for (const f of boot.frames) {
          writeFileSync(path.join(shotsDir, `${theme}-f${f.index}-body.png`), bodyPng[f.index]);
          writeFileSync(path.join(shotsDir, `${theme}-f${f.index}-ground.png`), groundPng[f.index]);
          writeFileSync(path.join(shotsDir, `${theme}-f${f.index}-shadow.png`), shadowPng[f.index]);
        }
      }
      const expectW = Math.round(vw * dpr);
      const expectH = Math.round(vh * dpr);
      const themeCells: CellRecord[] = [];
      for (const f of boot.frames) {
        const A0 = decode(bodyPng[f.index]);
        const B0 = decode(groundPng[f.index]);
        const A1 = decode(shadowPng[f.index]);
        if (A0.width !== expectW || A0.height !== expectH) errors.push(`[${theme}] frame ${f.index}: the screenshot is ${A0.width}x${A0.height}, expected ${expectW}x${expectH}`);
        const info = shown[f.index];
        const anchors: Anchor[] = info.units.map((u) => ({ x: u.ax, y: u.ay }));
        const reach = info.units.map((u) => u.reach);
        const shadowReachPx = Math.round(SHADOW_REACH_TILES * info.tilePx);
        let readings: CellReading[] = measureFrame({ body: A0, ground: B0, shadowOn: A1, anchors, reachPx: reach, shadowReachPx });

        if (tint) {
          // The constructed failing input: drive every measured unit's rendered luminance onto its own ground's.
          const mine = info.units.map((u, k) => ({ u, k })).filter((x) => x.u.measured);
          const levels: Record<string, number> = {};
          for (const { u, k } of mine) levels[String(u.id)] = readings[k].body?.yGround ?? 0.2;
          await page.evaluate((i) => (window as unknown as W).__vc.show(i), f.index);
          let converged = false;
          for (let it = 0; it < TINT_MAX_ITERATIONS && !converged; it++) {
            await page.evaluate((l) => (window as unknown as W).__vc.tint(l), levels);
            await page.evaluate(() => (window as unknown as W).__vc.arm('body'));
            const tintedPng = await shot(page);
            if (shotsDir !== undefined) writeFileSync(path.join(shotsDir, `${theme}-f${f.index}-tinted.png`), tintedPng);
            const At = decode(tintedPng);
            readings = measureFrame({ body: At, maskFrom: A0, ground: B0, shadowOn: At, anchors, reachPx: reach, shadowReachPx });
            converged = true;
            for (const { u, k } of mine) {
              const r = readings[k].body;
              if (r === null) {
                converged = false;
                continue;
              }
              if (r.vBody >= TINT_CONVERGED) {
                converged = false;
                levels[String(u.id)] = nextTintLevel(levels[String(u.id)], r.yUnit, r.yGround);
              }
            }
          }
          await page.evaluate(() => (window as unknown as W).__vc.tint(null));
          if (!converged) errors.push(`[${theme}] frame ${f.index}: the tint did not bring every body within ${TINT_CONVERGED} of its ground in ${TINT_MAX_ITERATIONS} steps`);
        }

        info.units.forEach((u, k) => {
          if (!u.measured) return;
          const type = u.type;
          const faction = (unitCatalogue as Record<string, { faction: string }>)[type].faction;
          themeCells.push({
            theme,
            type,
            cls: UNIT_CLASS_OF[type] as UnitClass,
            faction,
            ground: ISOLATED_GROUNDS[f.ground].id,
            body: readings[k].body,
            shadow: readings[k].shadow,
          });
        });
      }
      // A unit the frame never showed is a missing read too.
      for (const type of roster) {
        for (const g of ISOLATED_GROUNDS) {
          if (!themeCells.some((c) => c.type === type && c.ground === g.id)) {
            themeCells.push({ theme, type, cls: UNIT_CLASS_OF[type] as UnitClass, faction: (unitCatalogue as Record<string, { faction: string }>)[type].faction, ground: g.id, body: null, shadow: null });
          }
        }
      }
      cells.push(...themeCells);
      themeReports[theme] = {
        map: boot.map,
        zoom: boot.zoom,
        cells: themeCells.map((c) => ({ ...c, label: labelOf(c, bars, basis) })),
        pageErrors,
      };
      console.log('');
      for (const l of themeTables(theme, roster, themeCells, bars, basis)) console.log(l);
      for (const l of classSummary(theme, themeCells, bars, basis)) console.log(l);
      console.log('');
      if (pageErrors.length > 0) errors.push(...pageErrors.map((e) => `[${theme}] ${e}`));
      await page.evaluate(() => (window as unknown as W).__vc.dispose());
    } catch (err) {
      errors.push(`[${theme}] ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  stop();
}

const verdict = verdictOf(cells, errors, { gate, bar, basis });
for (const l of verdict.lines) console.log(`[${TAG}] ${l}`);
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(
  outFile,
  JSON.stringify(
    {
      tool: 'value:census',
      spec: 'docs/superpowers/specs/2026-12-04-unit-value-gate-design.md',
      reportOnly: !gate,
      tinted: tint,
      conditions,
      run: { gpuArm, gpu: gpuString, dpr, viewport: `${vw}x${vh}`, quality, ao, themes, roster, bar, basis, bars },
      verdict: { exit: verdict.exit, cells: verdict.cells, low: verdict.low, missing: verdict.missing },
      errors,
      themes: themeReports,
    },
    null,
    1
  )
);
console.log(`[${TAG}] wrote ${outFile}`);
process.exitCode = verdict.exit;
