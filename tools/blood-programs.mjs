/* global window, GPUDevice */
// GH-3103: which GPU programs does the FIRST blood pool of a mission compile, and does a bleeding man draw the blood material?
//   PORT=<dev server port> [GPU=legacy|webgpu|webgl2] [WARM=0] [BLOODOFF=1] tools/node_modules/.bin/tsx tools/blood-programs.mjs [map]
// (through `tsx`, because the music-off seed is `tools/src/ui-review/music-off.ts`, the one place that builds it.)
// One browser, music off. Boots the sandbox, spawns two Rifle Squads, lets the scene draw, notes the programs, kills a squad, draws the fall and
// the first pool, and prints every program that appeared in between; then a wounded man joins (after the measure: his own bleeding is blood too). Exit 1 on any of:
//   - a program compiled by the first pool (GPU=legacy) or a render pipeline built by the first pool or by the first wounded man, his ring apart (GPU=webgpu):
//     the warm is `warmBloodForType` (GH-3103), on a node boot `warmBloodOnNode` (GH-3117);
//   - GPU=webgpu and not one pipeline counted before the fall: the counter is not wired, so a 0 after it would mean nothing;
//   - no pool at all, after waiting for the stamp (a pool waits until its place is in sight, so the run steps and draws until one lands, up to a bound);
//   - any console error or page error (a failed pipeline creation is one);
//   - on a node boot (GPU=webgpu or webgl2): a man who bleeds (the dead squad, the wounded man) whose DRAWN material is not the unit twin
//     carrying the blood term (`rl-node-material-unit:...blood`): a twin that merely exists is not enough, the mesh must draw it.
// Only a METAL reading of GPU=webgpu proves the warm-up: `METAL=1` on a Mac. SwiftShader has read 0 new pipelines with no warm at all (GH-3117), so
// a pass there says nothing about pipelines (its drawn-material and console checks still count).
// GPU=legacy (the default) counts three's programs (`info.programs`). GPU=webgpu counts the render pipelines the page asks the device for (the
// page's `GPUDevice.createRenderPipeline[Async]` is wrapped before the game boots), and needs a WebGPU adapter: here SwiftShader's, through
// `--use-webgpu-adapter=swiftshader`; a pipeline is named by its label and its colour/depth formats, so a target mismatch reads as a new line.
// GPU=webgl2 is the node renderer on WebGL2: no program list, so only the drawn-material check runs.
// `IGNORE=<regex>` drops a named error from the error gate (and says so).
// `WARM=0` sets `window.__rlProgramWarm = false`: the falsification arm, which exits 1 with 2 programs on legacy (the stained body, the spatter) and
// 3 pipelines on GPU=webgpu METAL=1 (those two in the scene pass, and the AO pre-pass's for the instanced spatter).
// `BLOODOFF=1` turns the renderer's Blood switch off after boot: no pool, no gate.
import { chromium } from 'playwright';
import { gpuLaunchArgs } from './src/ui-review/gpu.ts';
import { musicOffInitScript } from './src/ui-review/music-off.ts';
const MAP = process.argv[2] || 'beit_sahwan_outskirts';
const GPU = process.env.GPU || 'legacy';
const METAL = process.env.METAL === '1';
(async () => {
  const args = METAL ? [...gpuLaunchArgs('metal'), '--enable-unsafe-webgpu'] : ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  // The arm's own arguments (`tools/src/golden-diff/backend.ts`, `chromiumArgsFor`): without `--use-vulkan=swiftshader` the Dawn instance is dropped and nothing draws.
  if (GPU === 'webgpu' && !METAL) args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader');
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || (METAL ? undefined : '/opt/pw-browsers/chromium'), args });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(musicOffInitScript());
  await ctx.addInitScript((warm) => {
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
  page.on('console', (m) => { if (m.type() === 'error') logs.push(`console.error: ${m.text().slice(0, 300)} ${m.location().url ?? ''}`.trim()); });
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
    L.sim.spawn(ty('inf_squad'), 0, Math.round(26.5 * F), Math.round(22.5 * F)); // the watcher: its sight reaches the body's tile (24.5,20.5); the guard below checks it
  });
  // One `frame()` per animation frame on a node boot: a second one in the same animation frame runs the post chain and does not draw the scene.
  const frames = (n, dt) => page.evaluate(async ([n, dt, paced]) => { const r = window.__lions.renderer; r.camera.x = 26.5; r.camera.y = 22.3; r.camera.zoom = 2.5; for (let i = 0; i < n; i++) { if (paced) await new Promise((q) => window.requestAnimationFrame(q)); r.frame(1, dt); } }, [n, dt, GPU !== 'legacy']);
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
  // The guard before the wait, AFTER the kill (a living man sees his own tile, so before it the answer is always yes): blood is drawn only on ground in sight, so a body whose tile the fog hides gets its pool by luck of timing, not by the warm.
  const seen = await page.evaluate(() => window.__lions.renderer.isVisible(24.5, 20.5));
  if (!seen) { console.error('FAIL: the fallen man\'s tile (24.5,20.5) is not in sight, so no pool can be stamped: move the watcher'); await b.close(); process.exit(1); }
  // The pool is stamped when the body lies AND its place is in sight: step and draw until a pool lands (up to 40 rounds of 30 frames), not for a fixed time.
  for (let k = 0; k < (process.env.BLOODOFF ? 0 : 40) && !(await page.evaluate(() => (window.__lions.renderer.bloodMarks?.pools ?? 0) > 0)); k++) { await page.evaluate(() => window.__lions.step(20)); await frames(30, 130); }
  if (GPU !== 'legacy') { await page.waitForTimeout(3000); await frames(4, 16); }
  const after = await programs();
  const known = new Set(before.map((p) => p.id));
  const fresh = after.filter((p) => !known.has(p.id));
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
  const afterWounded = await programs();
  const knownAfter = new Set(after.map((p) => p.id));
  const newForWounded = GPU === 'webgpu' ? afterWounded.filter((p) => !knownAfter.has(p.id)) : [];
  // The ring under a wounded man is not blood (it is drawn with Blood off too) and nothing warms it: its bleed-clock arc is a pipeline of its own,
  // so selecting a unit first does not build it either (Metal: 2 for the selection, 2 more for him). Reported, not failed.
  const freshRing = newForWounded.filter((p) => /selection-ring/.test(p.key));
  const freshWounded = newForWounded.filter((p) => !/selection-ring/.test(p.key));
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
  console.log(JSON.stringify({ gpu: GPU, pools, marks, programsBefore: before.length, newPrograms: fresh.length, fresh: fresh.map((p) => p.key), freshWounded: freshWounded.map((p) => p.key), ringForWounded: freshRing.length, ...(process.env.DUMP ? { all: after.map((p) => p.key) } : {}), drawn: [...new Set(drawn.map((d) => `${d.who}: ${d.name} node=${d.node}`))], logs: logs.slice(0, 6) }, null, 1));
  await b.close();
  const problems = [];
  if (!process.env.BLOODOFF) {
    if (!pools) problems.push(`no pool was stamped (${marks?.pending ?? '?'} pending)`);
    if (GPU === 'legacy' && fresh.length > 0) problems.push(`the first pool compiled ${fresh.length} program(s)`);
if (GPU === 'webgpu' && before.length === 0) problems.push('no render pipeline was counted before the fall: the counter is not wired');
    if (GPU === 'webgpu' && fresh.length > 0) problems.push(`the first fall built ${fresh.length} render pipeline(s): ${fresh.map((p) => p.key).join(' / ')}`);
    if (freshWounded.length > 0) problems.push(`the first wounded man built ${freshWounded.length} render pipeline(s): ${freshWounded.map((p) => p.key).join(' / ')}`);
    if (GPU !== 'legacy') {
      for (const who of ['dead', 'wounded']) {
        const mine = drawn.filter((d) => d.who === who);
        if (mine.length === 0) problems.push(`no bleeding mesh found for the ${who} man`);
        for (const d of mine) if (!(d.node && /unit/.test(d.name) && /blood/.test(d.name))) problems.push(`the ${who} man draws "${d.name}" (node=${d.node}), not the blood twin`);
      }
    }
  }
  // `IGNORE=<regex>` drops a known, named error from the gate (printed when used): a worktree whose node_modules sit outside the dev server's root gets a 403 on rapier's .wasm, which is the checkout, not the game.
  const ignore = process.env.IGNORE ? new RegExp(process.env.IGNORE) : null;
  if (ignore) console.log(`IGNORE=${process.env.IGNORE}: ${logs.filter((l) => ignore.test(l)).length} matching error(s) not counted`);
  const errors = logs.filter((l) => /^(pageerror|console\.error)/.test(l) && !(ignore && ignore.test(l)));
  if (errors.length > 0) problems.push(`${errors.length} console/page error(s): ${errors[0]}`);
  if (problems.length > 0) { console.error('FAIL:', [...new Set(problems)].join('; ')); process.exit(1); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
