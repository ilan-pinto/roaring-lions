/* global window */
// GH-3103: photograph the blood in the sandbox (SwiftShader here; Metal is the real instrument). One browser, music off.
//   GROUP=kdf|sar|civ tools/node_modules/.bin/tsx tools/blood-capture.mjs <day|dusk> <out-prefix> <zoom> [map]      PORT=<dev server port>
// Run it through `tsx` (the music-off seed is `tools/src/ui-review/music-off.ts`, the one place that builds it).
// Blood is the Settings > Video switch (on at first), so there is no flag: the picture with it off is a run with `lions.settings.video.blood`
// false, which comes from the Settings screen, never a hand-written key (`parseSettings` drops anything it does not know).
// TIMES=0.6,4,12,60 (seconds after the kill), NOSEE=1 (no watcher: the place is in the fog, so no pool must appear), BLOODOFF=1 (the control: the renderer's own switch off after boot), FALL_DT=130 (ms per frame while the fall plays), NOSHOT=1 (probe only), RAGDOLL=1 (adds &ragdoll).
import { chromium } from 'playwright';
import { musicOffInitScript } from './src/ui-review/music-off.ts';
const [tod, out, zoomArg, mapArg] = process.argv.slice(2);
const ZOOM = Number(zoomArg || 2.5);
const MAP = mapArg || 'beit_sahwan_outskirts';
const TIMELINE = (process.env.TIMES || '0.3,3,12,60').split(',').map(Number);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(musicOffInitScript());
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 300)));
  await page.goto(`http://localhost:${process.env.PORT || 5196}/?sandbox=${MAP}&tod=${tod || 'day'}${process.env.RAGDOLL ? '&ragdoll' : ''}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lions !== undefined, null, { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.addStyleTag({ content: '.rl-hud, #hud, .hud, header, .rl-topbar, .rl-minimap, .rl-reinforce, .rl-bottom, [class*="reinf"], [class*="toast"], [class*="banner"], [class*="stack"], [class*="field-works"], [class*="fire-support"] { display: none !important; }' });
  const GROUP = process.env.GROUP || 'kdf';
  const pos = [24.5, 20.5];
  await page.evaluate(([v, off]) => { window.__noSee = v; if (off) window.__lions.renderer.bloodOn = false; }, [!!process.env.NOSEE, !!process.env.BLOODOFF]);
  const ids = await page.evaluate(([GROUP, pos]) => {
    const L = window.__lions; const F = 65536;
    for (let i = 0; i < L.sim.entityCount; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
    L.freezeLoop(true);
    L.step(5);
    const ty = (id) => L.sim.unitTypes.findIndex((u) => u.id === id);
    const out = {};
    const sp = (key, name, side, x, y) => { const t = ty(name); if (t < 0) return; out[key] = L.sim.spawn(t, side, Math.round(x * F), Math.round(y * F)); };
    const [x, y] = pos;
    if (GROUP === 'kdf') { sp('men', 'inf_squad', 0, x, y); sp('wounded', 'wounded_kdf', 0, x + 0.8, y + 3.6); }
    else if (GROUP === 'sar') { sp('men', 'sarim_rifles', 1, x, y); sp('wounded', 'wounded_sarim', 1, x + 0.8, y + 3.6); }
    const civ = L.sim.unitTypes.findIndex((u) => /civ/.test(u.id));
    if (civ >= 0) { out.civType = L.sim.unitTypes[civ].id; out.civ = L.sim.spawn(civ, 2, Math.round((x + 4) * F), Math.round(y * F)); }
    // Blood is drawn only on ground in sight, and the sandbox is emptied: a watcher of ours stands 5 tiles off so the place is in sight (NOSEE=1: none, the pools must wait).
    if (!window.__noSee) { const t = ty('inf_squad'); if (t >= 0) out.watcher = L.sim.spawn(t, 0, Math.round((x - 5) * F), Math.round((y + 1) * F)); }
    window.__ids = out;
    return out;
  }, [GROUP, pos]);
  const cx = pos[0] + 2, cy = pos[1] + 1.8;
  const frames = (n, dt) => page.evaluate(([cx, cy, n, dt, z]) => { const r = window.__lions.renderer; r.camera.x = cx; r.camera.y = cy; r.camera.zoom = z; for (let i = 0; i < n; i++) r.frame(1, dt); }, [cx, cy, n, dt, ZOOM]);
  const shot = async (name) => {
    const sp = await page.evaluate(([cx, cy]) => window.__lions.renderer.worldToScreen(cx, cy), [cx, cy]);
    const clip = { x: Math.max(0, Math.round(sp.x - 330)), y: Math.max(0, Math.round(sp.y - 230)), width: 660, height: 440 };
    if (!process.env.NOSHOT) await page.screenshot({ path: `${out}_${GROUP}_${name}.png`, clip, timeout: 180000 });
  };
  await frames(1, 16); await page.evaluate(() => window.__lions.step(2)); await frames(6, 16);
  await shot('alive');
  await page.evaluate(() => { const L = window.__lions; for (const k of ['men', 'civ']) if (window.__ids[k] !== undefined) L.sim.debugKill(window.__ids[k]); L.step(1); });
  await frames(8, 16);
  await shot('t0.2');
  await frames(30, Number(process.env.FALL_DT || 130));
  let at = 0.2;
  for (const t of TIMELINE) {
    const ticks = Math.max(1, Math.round((t - at) * 20));
    await page.evaluate((n) => window.__lions.step(n), ticks);
    at = t;
    await frames(4, 16);
    await shot(`t${t}`);
  }
  const probe = await page.evaluate(() => { const r = window.__lions.renderer; const m = r.bloodMarks; let bloodMeshes = 0; const roots = [...r.meshDying.map((d) => d.entity.root), ...r.meshWrecks.map((w) => w.root)]; for (const root of roots) root.traverse((o) => { if (o.isMesh && o.userData.rlBlood === true) bloodMeshes++; }); return { on: r.bloodOn, pools: m ? m.pools : null, pending: m ? m.pendingCount : null, lies: m ? m.lieCount : null, smalls: m ? m.smallCount : null, dying: r.meshDying.length, wrecks: r.meshWrecks.length, bloodMeshes }; });
  console.log(JSON.stringify({ ids, probe, logs: logs.slice(0, 4) }));
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
