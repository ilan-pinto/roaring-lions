/* global window, GPUDevice */
// GH-3103: which GPU programs does the FIRST blood pool of a mission compile, and does a bleeding man draw the blood material?
//   PORT=<dev server port> [GPU=legacy|webgpu|webgl2] [WARM=0] [BLOODOFF=1] node tools/blood-programs.mjs [map]
// One browser, music off. Boots the sandbox, spawns two Rifle Squads, lets the scene draw, notes the programs, kills a squad, draws the fall and
// the first pool, and prints every program that appeared in between; then a wounded man joins (after the measure: his own bleeding is blood too). Exit 1 on any of:
//   - a program compiled by the first pool (GH-3103: the first pool compiles nothing; the warm is `warmBloodForType`);
//   - no pool at all;
//   - on a node boot (GPU=webgpu or webgl2): a man who bleeds (the dead squad, the wounded man) whose DRAWN material is not the unit twin
//     carrying the blood term (`rl-node-material-unit:...blood`): a twin that merely exists is not enough, the mesh must draw it.
// GPU=legacy (the default) counts three's programs (`info.programs`). GPU=webgpu counts the render pipelines the page asks the device for (the
// page's `GPUDevice.createRenderPipeline[Async]` is wrapped before the game boots), and needs a WebGPU adapter: here SwiftShader's, through
// `--use-webgpu-adapter=swiftshader`; a pipeline is named by its label and its colour/depth formats, so a target mismatch reads as a new line.
// GPU=webgl2 is the node renderer on WebGL2: no program list, so only the drawn-material check runs.
// `WARM=0` sets `window.__rlProgramWarm = false` (legacy only): the falsification arm, which exits 1 with 2 programs (the stained body, the spatter).
// `BLOODOFF=1` turns the renderer's Blood switch off after boot: no pool, no gate.
import { chromium } from 'playwright';
const MAP = process.argv[2] || 'beit_sahwan_outskirts';
const GPU = process.env.GPU || 'legacy';
(async () => {
  const args = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  // The arm's own arguments (`tools/src/golden-diff/backend.ts`, `chromiumArgsFor`): without `--use-vulkan=swiftshader` the Dawn instance is dropped and nothing draws.
  if (GPU === 'webgpu') args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader');
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium', args });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript((warm) => {
    try { localStorage.setItem('lions.settings', JSON.stringify({ version: 1, musicVolume: 0, sfxVolume: 0 })); } catch { /* storage blocked */ }
    if (warm === '0') window.__rlProgramWarm = false;
    window.__pipes = [];
    const proto = typeof GPUDevice === 'undefined' ? null : GPUDevice.prototype;
    if (proto) {
      const note = (d) => window.__pipes.push(`${d.label || '(no label)'} | colour ${(d.fragment?.targets ?? []).map((t) => t?.format ?? '-').join(',')} | depth ${d.depthStencil?.format ?? '-'}`);
      for (const k of ['createRenderPipeline', 'createRenderPipelineAsync']) {
        const was = proto[k];
        proto[k] = function (d) { note(d); return was.call(this, d); };
      }
    }
  }, process.env.WARM ?? '1');
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 300)));
  const gpuArg = GPU === 'legacy' ? '' : `&gpu=${GPU}`;
  await page.goto(`http://localhost:${process.env.PORT || 5196}/?sandbox=${MAP}${gpuArg}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lions !== undefined, null, { timeout: 120000 });
  await page.waitForTimeout(GPU === 'legacy' ? 3000 : 8000);
  await page.evaluate(() => {
    const L = window.__lions; const F = 65536;
    for (let i = 0; i < L.sim.entityCount; i++) if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
    L.freezeLoop(true); L.step(5);
    const ty = (id) => L.sim.unitTypes.findIndex((u) => u.id === id);
    window.__men = L.sim.spawn(ty('inf_squad'), 0, Math.round(24.5 * F), Math.round(20.5 * F));
    L.sim.spawn(ty('inf_squad'), 0, Math.round(19.5 * F), Math.round(21.5 * F));
  });
  const frames = (n, dt) => page.evaluate(([n, dt]) => { const r = window.__lions.renderer; r.camera.x = 26.5; r.camera.y = 22.3; r.camera.zoom = 2.5; for (let i = 0; i < n; i++) r.frame(1, dt); }, [n, dt]);
  const programs = () => page.evaluate((gpu) => gpu === 'legacy'
    ? (window.__lions.renderer.glRenderer.info.programs ?? []).map((p) => ({ id: p.id, name: p.name, key: String(p.cacheKey).slice(0, 400) }))
    : window.__pipes.map((key, id) => ({ id, name: key, key })), GPU);
  if (process.env.BLOODOFF) await page.evaluate(() => { window.__lions.renderer.bloodOn = false; });
  await frames(1, 16); await page.evaluate(() => window.__lions.step(2)); await frames(8, 16);
  if (GPU !== 'legacy') { await frames(20, 16); await page.waitForTimeout(3000); await frames(4, 16); }
  const before = await programs();
  await page.evaluate(() => { window.__lions.sim.debugKill(window.__men); window.__lions.step(1); });
  await frames(8, 16); await frames(30, 130);
  await page.evaluate(() => window.__lions.step(20)); await frames(6, 16);
  // The pool is stamped when the body lies: give the fall up to ~25 s of frame time (a node boot draws it later than legacy).
  for (let k = 0; k < 6 && !(await page.evaluate(() => (window.__lions.renderer.bloodMarks?.pools ?? 0) > 0)); k++) { await page.evaluate(() => window.__lions.step(20)); await frames(30, 130); }
  if (GPU !== 'legacy') { await page.waitForTimeout(3000); await frames(4, 16); }
  const after = await programs();
  const seen = new Set(before.map((p) => p.id));
  const fresh = after.filter((p) => !seen.has(p.id));
  const pools = await page.evaluate(() => window.__lions.renderer.bloodMarks?.pools ?? null);
  const marks = await page.evaluate(() => { const R = window.__lions.renderer; const m = R.bloodMarks; return m ? { pools: m.pools, pending: m.pendingCount, lies: m.lieCount, smalls: m.smallCount, dying: R.meshDying.length, wrecks: R.meshWrecks.length, on: R.bloodOn } : null; });
  // The wounded man comes AFTER the measured fall (his own bleeding would otherwise be the first blood and hide what the fall compiles).
  await page.evaluate(() => {
    const L = window.__lions; const F = 65536;
    const w = L.sim.unitTypes.findIndex((u) => u.id === 'wounded_kdf');
    window.__wounded = w >= 0 ? L.sim.spawn(w, 0, Math.round(25.3 * F), Math.round(24.1 * F)) : -1;
    L.step(2);
  });
  await frames(8, 16);
  if (GPU !== 'legacy') { await page.waitForTimeout(2000); await frames(4, 16); }
  // What the bleeding men DRAW: the material on every mesh that carries the blood record, for the fallen squad and the wounded man.
  const drawn = await page.evaluate(() => {
    const R = window.__lions.renderer; const out = [];
    const roots = [...(R.meshDying ?? []).map((d) => ['dead', d.entity.root]), ...(R.meshWrecks ?? []).map((w) => ['dead', w.root]), ...(R.meshUnitEntities ? [...R.meshUnitEntities.entries()].filter(([id]) => id === window.__wounded).map(([, e]) => ['wounded', e.root]) : [])];
    for (const [who, root] of roots) root.traverse((o) => {
      if (!o.isMesh || o.userData.rlBlood !== true) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) out.push({ who, name: m.name, node: m.isNodeMaterial === true, record: m.userData?.rlBloodRecord !== undefined });
    });
    return out;
  });
  console.log(JSON.stringify({ gpu: GPU, pools, marks, programsBefore: before.length, newPrograms: fresh.length, fresh: fresh.map((p) => p.key), ...(process.env.DUMP ? { all: after.map((p) => p.key) } : {}), drawn: [...new Set(drawn.map((d) => `${d.who}: ${d.name} node=${d.node}`))], logs: logs.slice(0, 3) }, null, 1));
  await b.close();
  const problems = [];
  if (!process.env.BLOODOFF) {
    // A pool waits in a bounded list until its place is in sight; the fog on a node boot under SwiftShader settles later than legacy's, so only legacy is held to it.
    if (GPU === 'legacy' && !pools) problems.push('no pool was stamped');
    if (GPU !== 'webgl2' && fresh.length > 0) problems.push(`the first pool compiled ${fresh.length} program(s)`);
    if (GPU !== 'legacy') {
      for (const who of ['dead', 'wounded']) {
        const mine = drawn.filter((d) => d.who === who);
        if (mine.length === 0) problems.push(`no bleeding mesh found for the ${who} man`);
        for (const d of mine) if (!(d.node && /unit/.test(d.name) && /blood/.test(d.name))) problems.push(`the ${who} man draws "${d.name}" (node=${d.node}), not the blood twin`);
      }
    }
  }
  if (problems.length > 0) { console.error('FAIL:', [...new Set(problems)].join('; ')); process.exit(1); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
