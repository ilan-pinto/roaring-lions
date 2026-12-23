/* global window */
// GH-3103: which GPU programs does the FIRST blood pool of a mission compile? (legacy backend, SwiftShader or Metal; one browser, music off.)
//   PORT=<dev server port> [WARM=0] node tools/blood-programs.mjs [map]
// Boots the sandbox, spawns a Rifle Squad and a watcher, lets the scene draw a few frames, notes the programs, kills the squad, draws the fall and
// the first pool, and prints every program that appeared in between; it exits 1 if there is one (GH-3103: the first pool compiles nothing, the warm is
// `warmBloodForType`). `WARM=0` sets `window.__rlProgramWarm = false`: the falsification arm, which exits 1 with 2 programs (the stained body, the spatter).
// `BLOODOFF=1` turns the renderer's Blood switch off after boot: no pool, no gate.
import { chromium } from 'playwright';
const MAP = process.argv[2] || 'beit_sahwan_outskirts';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript((warm) => {
    try { localStorage.setItem('lions.settings', JSON.stringify({ version: 1, musicVolume: 0, sfxVolume: 0 })); } catch { /* storage blocked */ }
    if (warm === '0') window.__rlProgramWarm = false;
  }, process.env.WARM ?? '1');
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${process.env.PORT || 5196}/?sandbox=${MAP}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lions !== undefined, null, { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const L = window.__lions; const F = 65536;
    for (let i = 0; i < L.sim.entityCount; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
    L.freezeLoop(true); L.step(5);
    const ty = (id) => L.sim.unitTypes.findIndex((u) => u.id === id);
    window.__men = L.sim.spawn(ty('inf_squad'), 0, Math.round(24.5 * F), Math.round(20.5 * F));
    L.sim.spawn(ty('inf_squad'), 0, Math.round(19.5 * F), Math.round(21.5 * F));
  });
  const frames = (n, dt) => page.evaluate(([n, dt]) => { const r = window.__lions.renderer; r.camera.x = 26.5; r.camera.y = 22.3; r.camera.zoom = 2.5; for (let i = 0; i < n; i++) r.frame(1, dt); }, [n, dt]);
  const programs = () => page.evaluate(() => (window.__lions.renderer.glRenderer.info.programs ?? []).map((p) => ({ id: p.id, name: p.name, key: String(p.cacheKey).slice(0, 400) })));
  if (process.env.BLOODOFF) await page.evaluate(() => { window.__lions.renderer.bloodOn = false; });
  await frames(1, 16); await page.evaluate(() => window.__lions.step(2)); await frames(8, 16);
  const before = await programs();
  await page.evaluate(() => { window.__lions.sim.debugKill(window.__men); window.__lions.step(1); });
  await frames(8, 16); await frames(30, 130);
  await page.evaluate(() => window.__lions.step(20)); await frames(6, 16);
  const after = await programs();
  const seen = new Set(before.map((p) => p.id));
  const fresh = after.filter((p) => !seen.has(p.id));
  const pools = await page.evaluate(() => window.__lions.renderer.bloodMarks?.pools ?? null);
  console.log(JSON.stringify({ pools, programsBefore: before.length, newPrograms: fresh.length, fresh }, null, 1));
  await b.close();
  // The gate: with the warm on and Blood on, the first pool compiles NOTHING. `WARM=0` is the falsification arm (it reads 2).
  if (!process.env.BLOODOFF && (pools === null || fresh.length > 0)) { console.error('FAIL: the first pool compiled', fresh.length, 'program(s)'); process.exit(1); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
