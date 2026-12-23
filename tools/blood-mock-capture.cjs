const { chromium } = require('playwright');
const [strength, tod, out, zoomArg, mapArg] = process.argv.slice(2);
const ZOOM = Number(zoomArg || 2.5);
const MAP = mapArg || 'beit_sahwan_outskirts';
const TIMELINE = (process.env.TIMES || '0.3,3,12,60').split(',').map(Number); // seconds after the kill
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { try { localStorage.setItem('lions.settings', JSON.stringify({ version: 1, musicVolume: 0, sfxVolume: 0 })); } catch (e) {} });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 300)));
  const q = strength === '0' ? '' : `&blood=${strength}`;
  await page.goto(`http://localhost:${process.env.PORT || 5195}/?sandbox=${MAP}&tod=${tod || 'day'}${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lions !== undefined, null, { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.addStyleTag({ content: '.rl-hud, #hud, .hud, header, .rl-topbar, .rl-minimap, .rl-reinforce, .rl-bottom, [class*="reinf"], [class*="toast"], [class*="banner"], [class*="stack"], [class*="field-works"], [class*="fire-support"] { display: none !important; }' });
  const GROUP = process.env.GROUP || 'kdf';
  const pos = [24.5, 20.5];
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
  // frame-clock look at the spatter, then the sim clock ages the pools and the stains
  await frames(8, 16);
  await shot('t0.2');
  await frames(12, Number(process.env.FALL_DT || 130));
  let at = 0.2;
  for (const t of TIMELINE) {
    const ticks = Math.max(1, Math.round((t - at) * 20));
    await page.evaluate((n) => window.__lions.step(n), ticks);
    at = t;
    await frames(4, 16);
    await shot(`t${t}`);
  }
  const probe = await page.evaluate(() => { const r = window.__lions.renderer; let bloodMats = 0, meshes = 0; const roots = [...r.meshDying.map((d) => d.entity.root), ...r.meshWrecks.map((w) => w.root)]; for (const root of roots) root.traverse((o) => { if (o.isMesh) { meshes++; if (o.userData.rlBlood === true) bloodMats++; } }); return { budget: r.bloodDecalBudget, dying: r.meshDying.length, wrecks: r.meshWrecks.length, meshes, bloodMeshes: bloodMats, wounded: [...r.bloodWounded] }; });
  console.log(JSON.stringify({ ids, probe, logs: logs.slice(0, 3) }));
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
