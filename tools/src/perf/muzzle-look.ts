/* eslint-disable @typescript-eslint/no-explicit-any -- page.evaluate bodies reach the renderer's private fields (bolts, threeCamera, squad figures) through `window.__lions`; typing them would mean exporting those privates for a report-only instrument. */
/**
 * GH-3083, the look: where does a foot unit's round (and flash) start, against where its rifles are?
 *
 *     tools/node_modules/.bin/tsx src/perf/muzzle-look.ts <out-dir> [--port=5183 | MUZZLE_LOOK_PORT] [--only=inf_squad]
 *
 * A squad is spawned beside one `digger_crew` target five tiles up the lane, the loop is frozen, and the
 * sim is stepped tick by tick until the first shot. Then, at zoom 1 and 2.5, it READS BACK:
 *  - the round's origin: the newest rifle round's `sx, sy` (the renderer's own `bolts`, i.e. `mzX, mzY` of
 *    `onFire`), lifted by the rifle profile's `baseLiftPx` (5 lift pixels) plus the round's own `muzzleLiftPx` (0 before GH-3083), projected through the live camera;
 *  - the flash origin: the same x/y at ground height (the issue's reading of the last `else` branch);
 *  - each living figure's muzzle: the skinned vertex of its `f#_weapon` bone that lies furthest toward the
 *    target, carried through the skeleton as it stands this frame, projected through the same camera.
 * and writes a clean PNG, a marked PNG (red: round start, blue: flash, green: each man's muzzle) and a
 * `muzzle-look.json` of every number. Presentation only: the one write into the sim is `pinned[id] = 1`
 * for the pinned cell, to put the figure in the huddle (a probe; nothing ships from here).
 *
 * The page code is inline loops on purpose: a function assigned to a name inside a `page.evaluate` callback
 * gets tsx's `__name` wrapper, which does not exist in the page (see gait-captures.ts).
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { FREEZE_FRAME_LOOP_SCRIPT, REPAINT_SCRIPT } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';

const TAG = 'muzzle-look';
const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const out = argv.find((a) => !a.startsWith('--')) ?? path.join(process.env.CLAUDE_SCRATCHPAD ?? '/tmp', 'muzzle-look');
const port = await claimPort(TAG, 'MUZZLE_LOOK_PORT', 5183);
const only = arg('only', '');
const postures = arg('postures', 'kneel,standing,pinned').split(',');
const ZOOMS = [1, 2.5] as const;
const VIEWPORT = { width: 1400, height: 900 } as const;
/** `SHELL_PROFILES.rifle.baseLiftPx` (units/shells.ts): the lift the round starts at, a copy, read for this look only. */
const RIFLE_BASE_LIFT_PX = 5;
/** `WORLD_Y_PER_LIFT_PIXEL` = sqrt2 * tan(asin(TILE_H / TILE_W)) / TILE_H, project.ts. */
const WORLD_Y_PER_LIFT_PIXEL = (Math.SQRT2 * Math.tan(Math.asin(32 / 64))) / 32;
/** Bone-local rifle tip and stock per weapon bone (`muzzle-weapon-probe.mts` over art/meshes/<id>.glb: the
 *  rest-pose vertex furthest forward and furthest back of the vertices skinned to that bone). Read, not guessed. */
const TIPS: Record<string, { tip: number[]; butt: number[] }> = Object.assign(
  {},
  ...arg('tips', '').split(',').filter(Boolean).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')))
);
const SUBJECTS = [
  { id: 'inf_squad', x: 12 },
  { id: 'sarim_rifles', x: 12 },
].filter((s) => !only || only.split(',').includes(s.id));

interface FigureRead {
  prefix: string;
  shown: boolean;
  depth: number;
  /** GH-3083: shots this man has recoiled for, and the angle his rifle points off the line to the target (ground plane, degrees). */
  kicks: number;
  bearingDeg: number | null;
  barrelEnd: { x: number; y: number } | null;
  targetEnd: { x: number; y: number } | null;
  muzzle: { x: number; y: number } | null;
  stock: { x: number; y: number } | null;
  lengthPx: number | null;
}
interface Read {
  clip: string | null;
  centre: { x: number; y: number };
  roundStart: { x: number; y: number } | null;
  flashGround: { x: number; y: number } | null;
  figures: FigureRead[];
}

fs.mkdirSync(out, { recursive: true });
const stop = devServerStopper(await ensureDevServer(port, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), TAG), TAG);
const gpu = resolveGpuBackend(process.argv, process.platform);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpu) });
const rows: Record<string, unknown>[] = [];
let inFlight = 'boot';
if (Object.keys(TIPS).length === 0) throw new Error('--tips=<json>,<json> names no weapon bone');
try {
  const page: Page = await browser.newPage({ viewport: VIEWPORT });
  page.setDefaultTimeout(120000);
  await page.addInitScript(musicOffInitScript());
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.route('**/@vite/client**', async (r) => {
    const response = await r.fetch();
    const body = (await response.text()).replaceAll('location.reload()', 'console.warn("[muzzle-look] suppressed an HMR reload")');
    await r.fulfill({ response, body, headers: { 'content-type': 'text/javascript' } });
  });
  await page.goto(`http://localhost:${port}/?sandbox=beit_sahwan_outskirts`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 120000 });
  await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
  await page.evaluate(() => {
    const L = (window as any).__lions;
    for (let i = 0; i < L.sim.entityCount; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
    L.step(1);
  });
  for (const subject of SUBJECTS) {
    for (const posture of postures) {
      inFlight = `${subject.id} / ${posture}`;
      const setup = await page.evaluate(
        async ([typeId, x, posture, later]) => {
          const L = (window as any).__lions;
          const F = 65536;
          for (let i = 0; i < L.sim.entityCount; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
          L.step(1);
          const ti = L.sim.unitTypes.findIndex((t: any) => t.id === typeId);
          const di = L.sim.unitTypes.findIndex((t: any) => t.id === 'digger_crew');
          const id = L.sim.spawn(ti, 0, x * F, 7 * F);
          let target = L.sim.spawn(di, 1, x * F, 2 * F);
          const t0 = Date.now();
          for (;;) {
            L.step(2);
            const e = L.renderer.meshUnitEntities.get(id);
            if (e && e.squad && e.actions.size > 0) break;
            if (Date.now() - t0 > 100000) throw new Error('mesh never loaded');
            await new Promise((r) => setTimeout(r, 200));
          }
          if (posture === 'standing') {
            L.sim.queueCommand({ kind: 'move', ids: [id], x: L.sim.state.posX[id], y: 0 });
            L.step(40);
          }
          const before = L.renderer.lastShotSimS[id];
          let fired = false;
          for (let t = 0; t < 900; t++) {
            if (L.sim.state.alive[target] !== 1) target = L.sim.spawn(di, 1, L.sim.state.posX[id], 2 * F);
            if (posture === 'pinned') L.sim.state.pinned[id] = 1;
            L.step(1);
            if (L.renderer.lastShotSimS[id] !== before) { fired = true; break; }
          }
          // GH-3083: `--later=<n>` reads the n-th shot after the first instead, once the squad has turned to face its target.
          for (let t = 0; t < 900 && fired && later > 0 && L.renderer.meshUnitEntities.get(id).squad.shots < later + 1; t++) {
            if (L.sim.state.alive[target] !== 1) target = L.sim.spawn(di, 1, L.sim.state.posX[id], 2 * F);
            L.step(1);
          }
          return { id, target, fired, pinned: L.sim.state.pinned[id], tick: L.sim.tickCount };
        },
        [subject.id, subject.x, posture, Number(arg('later', '0'))] as const
      );
      console.log(`${subject.id}/${posture}: entity ${setup.id}, fired ${setup.fired}, pinned flag ${setup.pinned}`);
      for (const zoom of ZOOMS) {
        inFlight = `${subject.id} / ${posture} / zoom ${zoom}`;
        const read: Read = await page.evaluate(
          ([id, target, z, liftPx, liftWorld, tips]) => {
            const L = (window as any).__lions;
            const F = 65536;
            const R = L.renderer;
            const ux = L.sim.state.posX[id] / F;
            const uy = L.sim.state.posY[id] / F;
            R.camera.x = ux;
            R.camera.y = uy;
            R.camera.zoom = z;
            R.frame(1, 0);
            const cam = R.threeCamera();
            const W = R.width;
            const H = R.height;
            const e = R.meshUnitEntities.get(id);
            const V = cam.position.clone();
            const root = e.root;
            root.updateWorldMatrix(true, true);
            V.set(0, 0, 0);
            root.getWorldPosition(V);
            const groundY = V.y;
            const centre = V.set(ux, groundY, uy).project(cam);
            const centrePx = { x: ((centre.x + 1) / 2) * W, y: ((1 - centre.y) / 2) * H };
            let roundStart: { x: number; y: number } | null = null;
            let flashGround: { x: number; y: number } | null = null;
            const bolts = R.bolts;
            for (let i = bolts.length - 1; i >= 0; i--) {
              const b = bolts[i];
              if (b.kind !== 'rifle' && b.kind !== 'mg') continue;
              const p = V.set(b.sx, groundY + (liftPx + (b.muzzleLiftPx ?? 0)) * liftWorld, b.sy).project(cam);
              roundStart = { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
              const g = V.set(b.sx, groundY, b.sy).project(cam);
              flashGround = { x: ((g.x + 1) / 2) * W, y: ((1 - g.y) / 2) * H };
              break;
            }
            const mesh = root.getObjectByName('team_merged');
            const bones = mesh.skeleton.bones;
            const figures: any[] = [];
            const fs = e.squad.figures;
            for (let f = 0; f < fs.length; f++) {
              const fig = fs[f];
              let bone: any = null;
              for (let b = 0; b < bones.length; b++) if (bones[b].name === fig.prefix + '_weapon') bone = bones[b];
              const tl = tips[fig.prefix + '_weapon'];
              let m: any = null;
              let s: any = null;
              let bearingDeg: number | null = null;
              let barrelEnd: any = null;
              let targetEnd: any = null;
              if (bone && tl && fig.shown) {
                bone.updateWorldMatrix(true, false);
                const q = bone.localToWorld(cam.position.clone().set(tl.tip[0], tl.tip[1], tl.tip[2])).project(cam);
                m = { x: ((q.x + 1) / 2) * W, y: ((1 - q.y) / 2) * H };
                const r = bone.localToWorld(cam.position.clone().set(tl.butt[0], tl.butt[1], tl.butt[2])).project(cam);
                s = { x: ((r.x + 1) / 2) * W, y: ((1 - r.y) / 2) * H };
                // GH-3083 bearing: the angle between where the rifle points and the line from its tip to the target, in the ground plane.
                const wt = bone.localToWorld(cam.position.clone().set(tl.tip[0], tl.tip[1], tl.tip[2]));
                const wb = bone.localToWorld(cam.position.clone().set(tl.butt[0], tl.butt[1], tl.butt[2]));
                const bx = wt.x - wb.x;
                const bz = wt.z - wb.z;
                const dx = L.sim.state.posX[target] / F - wt.x;
                const dz = L.sim.state.posY[target] / F - wt.z;
                bearingDeg = (Math.abs(Math.atan2(bx * dz - bz * dx, bx * dx + bz * dz)) * 180) / Math.PI;
                // two lines from the tip, both level (same height as the tip), one tile long: along the barrel (butt to tip) and at the target
                const bl = Math.hypot(bx, bz) || 1;
                const dl = Math.hypot(dx, dz) || 1;
                const pb = cam.position.clone().set(wt.x + (bx / bl) * 1.0, wt.y, wt.z + (bz / bl) * 1.0).project(cam);
                const pt = cam.position.clone().set(wt.x + (dx / dl) * 1.0, wt.y, wt.z + (dz / dl) * 1.0).project(cam);
                barrelEnd = { x: ((pb.x + 1) / 2) * W, y: ((1 - pb.y) / 2) * H };
                targetEnd = { x: ((pt.x + 1) / 2) * W, y: ((1 - pt.y) / 2) * H };
              }
              figures.push({ prefix: fig.prefix, shown: fig.shown, depth: fig.depth, kicks: fig.kicks.length, bearingDeg, barrelEnd, targetEnd, muzzle: m, stock: s, lengthPx: m ? Math.hypot(m.x - s.x, m.y - s.y) : null });
            }
            return { clip: e.currentClip, centre: centrePx, roundStart, flashGround, figures };
          },
          [setup.id, setup.target, zoom, RIFLE_BASE_LIFT_PX, WORLD_Y_PER_LIFT_PIXEL, TIPS] as const
        );
        await page.evaluate(REPAINT_SCRIPT);
        const clip = { x: Math.max(0, read.centre.x - 300), y: Math.max(0, read.centre.y - 220), width: 600, height: 400 };
        const base = `${subject.id}-${posture}-z${zoom}`;
        await page.screenshot({ path: path.join(out, `${base}.png`), clip });
        await page.evaluate((lines) => {
          for (const l of lines as { x1: number; y1: number; x2: number; y2: number; color: string }[]) {
            const len = Math.hypot(l.x2 - l.x1, l.y2 - l.y1);
            const d = document.createElement('div');
            d.setAttribute('data-muzzle-look', '1');
            d.style.cssText = `position:fixed;pointer-events:none;z-index:99998;left:${l.x1}px;top:${l.y1 - 1}px;width:${len}px;height:2px;background:${l.color};transform-origin:0 50%;transform:rotate(${Math.atan2(l.y2 - l.y1, l.x2 - l.x1)}rad)`;
            document.body.appendChild(d);
          }
        }, read.figures.flatMap((f) =>
          f.muzzle && f.barrelEnd && f.targetEnd
            ? [
                { x1: f.muzzle.x, y1: f.muzzle.y, x2: f.barrelEnd.x, y2: f.barrelEnd.y, color: '#20e040' },
                { x1: f.muzzle.x, y1: f.muzzle.y, x2: f.targetEnd.x, y2: f.targetEnd.y, color: '#ffe020' },
              ]
            : []
        ));
        await page.evaluate((marks) => {
          for (const m of marks as { x: number; y: number; color: string; r: number; fill: boolean }[]) {
            const d = document.createElement('div');
            d.setAttribute('data-muzzle-look', '1');
            d.style.cssText = `position:fixed;pointer-events:none;z-index:99999;left:${m.x - m.r}px;top:${m.y - m.r}px;width:${2 * m.r}px;height:${2 * m.r}px;border:2px solid ${m.color};border-radius:50%;box-sizing:border-box;${m.fill ? `background:${m.color};` : ''}`;
            document.body.appendChild(d);
          }
        }, [
          ...(read.roundStart ? [{ ...read.roundStart, color: '#ff2020', r: 7, fill: false }] : []),
          ...(read.flashGround ? [{ ...read.flashGround, color: '#2090ff', r: 5, fill: false }] : []),
          ...read.figures.filter((f) => f.muzzle).map((f) => ({ ...(f.muzzle as { x: number; y: number }), color: '#20e040', r: 4, fill: true })),
        ]);
        await page.screenshot({ path: path.join(out, `${base}-marked.png`), clip });
        await page.evaluate(() => document.querySelectorAll('[data-muzzle-look]').forEach((n) => n.remove()));
        const d = (a: { x: number; y: number } | null, b: { x: number; y: number } | null): number | null => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null);
        const dists = read.figures.map((f) => d(read.roundStart, f.muzzle)).filter((v): v is number => v !== null);
        const flashDists = read.figures.map((f) => d(read.flashGround, f.muzzle)).filter((v): v is number => v !== null);
        const row = {
          subject: subject.id, posture, zoom, fired: setup.fired, pinnedFlag: setup.pinned, clip: read.clip,
          roundStart: read.roundStart, flashGround: read.flashGround, figures: read.figures,
          nearestRoundPx: dists.length ? Math.min(...dists) : null, farthestRoundPx: dists.length ? Math.max(...dists) : null,
          nearestFlashPx: flashDists.length ? Math.min(...flashDists) : null,
          file: `${base}-marked.png`,
        };
        rows.push(row);
        console.log(`  zoom ${zoom}: clip ${read.clip}, round->nearest muzzle ${row.nearestRoundPx?.toFixed(1)} px (farthest ${row.farthestRoundPx?.toFixed(1)}), flash(ground)->nearest ${row.nearestFlashPx?.toFixed(1)} px, rifle ${read.figures.map((f) => f.lengthPx?.toFixed(0)).join('/')} px long, bearing off target ${read.figures.map((f) => f.bearingDeg?.toFixed(0)).join('/')} deg, recoiled ${read.figures.map((f) => f.kicks).join('/')}`);
      }
    }
  }
} catch (err) {
  console.error(`FAILED while ${inFlight}:`, err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(out, 'muzzle-look.json'), JSON.stringify({ gpu, rows }, null, 2) + '\n');
  await browser.close().catch(() => undefined);
  stop();
}
