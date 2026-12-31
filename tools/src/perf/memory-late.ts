// GH-3173: the mission as it is LATE, for `pnpm perf:memory`.
//
// The walk plays two minutes with nobody giving orders, so no building falls and most vehicles never arrive. A player's mission
// gets heavier than that: each vehicle and infantry type uploads its pictures when it is first drawn, each building type its full art when it
// is first hit or looked at from close by, and its ruin's own pictures when the first one falls. This script makes all of it
// happen, one of each, in the page: every unit type the mission loaded stands in view, then for every building type on the
// map the camera goes to one of them, close, and it falls. A fire-support helicopter and a strike jet fly over too. What the card holds
// after that is the most the mission can ask for with what IT loads. A player whose brigade has bought more unit types can order
// those on top, and this script does not count them: 13 more vehicles on `beit_sahwan_3_clearance` were 580 MiB more.
//
// It uses the sim's own dev hooks (`spawn`, `addStructure`, `debugDestroyStructure`), so the mission is spent afterwards:
// read it last.

export interface LateReport {
  /** Vehicle types put in view: every one the mission loaded that it can field. Empty for a mission on foot. */
  vehicles: string[];
  /** Infantry types put in view, the same way. Left out, one that never walked into the camera was not counted: 16 MiB on
   *  `mina_sahil_1_buildup`, there in one run and not in the next. */
  infantry: string[];
  /** Building types of which one stood and then fell in view. */
  fell: string[];
  /** Building types the mission loaded with none standing (a field work nobody has built), and the tile each was raised on
   *  so it could be read (GH-3446): `type at x,y`. */
  raised: string[];
  /** Those that could not be raised, as `type: why`. */
  unraised: string[];
  /** Ruins drawn, by type. */
  ruins: string[];
  /** The aircraft of a fire-support call that flew: `barrage` is the helicopter, `strike` the jet. */
  aircraft: string[];
  /** Loaded models with a picture that is still not on the card, as `type what: slot (at x,y)`: what this script never put
   *  in view, and where it looked. */
  unseen: string[];
  /** Pictures of a type above that never reached the graphics card, as `type: slot`. */
  missing: string[];
  /** Did every ruin's file load and decode? */
  wrecksReady: boolean;
}

/** Runs in the page; resolves to a `LateReport`. */
export const LATE_SCRIPT = `(async () => {
  const L = window.__lions, r = L.renderer, sim = L.sim, gl = r.renderer, F = 65536;
  const raf = () => new Promise((d) => requestAnimationFrame(d));
  window.__lionsFreezeLoop = true;
  const draw = async (n) => { for (let i = 0; i < n; i++) { r.frame(1, 16.7); await raf(); } };
  const missing = [];
  // Where each type was last put in front of the camera, so that a picture that never arrives names a tile.
  const where = {};
  const at = (id) => where[id] ? ' (at ' + where[id] + ')' : '';
  const owed = (template) => [...new Set(template.materials)].flatMap((m) => Object.entries(m).filter(([, v]) => v && v.isTexture && !gl.properties.get(v).__webglTexture).map(([slot]) => slot));
  // A building stands under its own collapse cloud until its ruin's pictures are ready: paint until they are, at most 6 s of clock.
  const onCard = async (type, template) => {
    for (let i = 0; i < 60 && owed(template).length > 0; i++) { L.step(2, { paint: false }); r.frame(1, 100); await raf(); }
    for (const slot of owed(template)) missing.push(type + ': ' + slot + at(type.split(' ')[0]));
  };
  const vehicles = [];
  const cx = r.camera.x, cy = r.camera.y;
  const on = (v, n) => Math.round(Math.min(n - 1.5, Math.max(1.5, v)) * F);
  const put = (k, x, y) => {
    where[sim.unitTypes[k].id] = Math.floor(on(x, sim.width) / F) + ',' + Math.floor(on(y, sim.height) / F);
    return sim.spawn(k, 0, on(x, sim.width), on(y, sim.height));
  };
  for (const id of r.vehicleMeshTemplates.keys()) {
    const k = sim.unitTypes.findIndex((u) => u.id === id);
    if (k < 0) continue;
    const i = vehicles.push(id) - 1;
    put(k, cx - 5 + 2 * (i % 6), cy + 2 * Math.floor(i / 6));
  }
  // A type drawn as one of several figures (the civilians) picks by entity id, so that many in a row show each of them.
  const infantry = [];
  let men = 0;
  for (const [id, variants] of r.meshUnitTemplates) {
    const k = sim.unitTypes.findIndex((u) => u.id === id);
    if (k < 0) continue;
    infantry.push(id);
    for (let v = 0; v < variants.length; v++, men++) put(k, cx - 5 + 2 * (men % 6), cy - 2 - 1.5 * Math.floor(men / 6));
  }
  for (let i = 0; i < 6; i++) { L.step(1, { paint: false }); await draw(1); }
  for (const id of vehicles) await onCard(id, r.vehicleMeshTemplates.get(id));
  for (const id of infantry) for (const t of r.meshUnitTemplates.get(id)) await onCard(id, t);
  // Any mission with Intel can call them, and the first call is what puts them on the card.
  const aircraft = [], air = r.supportAircraft;
  for (const kind of ['barrage', 'strike']) {
    const mats = () => kind === 'strike' ? air.jetOwned.materials : air.heliTemplate ? air.heliTemplate.materials : [];
    r.camera.x = cx; r.camera.y = cy;
    air.call(kind, sim.tickCount, cx, cy, cx - 6, cy);
    for (let i = 0; i < 600 && !air.isWarm; i++) await raf();
    for (let i = 0; i < 200 && owed({ materials: mats() }).length > 0; i++) { L.step(1, { paint: false }); await draw(1); }
    if (mats().length === 0 || !air.isWarm) missing.push(kind + ': not loaded');
    else { aircraft.push(kind); for (const slot of owed({ materials: mats() })) missing.push(kind + ': ' + slot); }
  }
  const wrecksReady = await L.wrecksReady();
  const st = sim.structures, one = new Map();
  for (let s = 0; s < sim.structureCount; s++) { const id = sim.structureTypes[st.typeIdx[s]].id; if (st.alive[s] === 1 && !one.has(id)) one.set(id, s); }
  // A type with no building standing is one the mission only offers: nothing would ever draw it, so one is raised on the
  // open tile nearest the camera, as a player building it would (GH-3446).
  const openTile = () => {
    const ox = Math.min(sim.width - 1, Math.max(0, Math.floor(cx))), oy = Math.min(sim.height - 1, Math.max(0, Math.floor(cy)));
    for (let d = 0; d < Math.max(sim.width, sim.height); d++) {
      for (let y = oy - d; y <= oy + d; y++) {
        for (let x = ox - d; x <= ox + d; x++) {
          if (x < 0 || y < 0 || x >= sim.width || y >= sim.height) continue;
          const k = y * sim.width + x;
          if (!sim.blocked[k] && sim.structureAt(x, y) < 0) return k;
        }
      }
    }
    return -1;
  };
  const raised = [], unraised = [];
  for (const id of r.buildingMeshIdleTemplates.keys()) {
    if (one.has(id)) continue;
    const k = sim.structureTypes.findIndex((t) => t.id === id);
    if (k < 0) { unraised.push(id + ': the sim has no such building type'); continue; }
    const tile = openTile();
    if (tile < 0) { unraised.push(id + ': no open tile'); continue; }
    one.set(id, sim.addStructure(k, [tile]));
    raised.push(id + ' at ' + (tile % sim.width) + ',' + Math.floor(tile / sim.width));
  }
  if (raised.length > 0) L.step(1, { paint: false });
  const zoom = r.camera.zoom, fell = [], ruins = [];
  r.camera.zoom = 2.3;
  for (const [id, s] of one) {
    const t = sim.stTiles[s];
    r.camera.x = t.reduce((q, k) => q + (k % sim.width), 0) / t.length + 0.5;
    r.camera.y = t.reduce((q, k) => q + Math.floor(k / sim.width), 0) / t.length + 0.5;
    where[id] = Math.floor(r.camera.x) + ',' + Math.floor(r.camera.y);
    await draw(2);
    const idle = r.buildingMeshIdleTemplates.get(id);
    if (idle) await onCard(id, idle);
    sim.debugDestroyStructure(s);
    fell.push(id);
    L.step(1, { paint: false });
    await draw(3);
    const wreck = r.buildingMeshWreckTemplates.get(id);
    if (wreck) { ruins.push(id); await onCard(id + ' ruin', wreck); }
  }
  r.camera.zoom = zoom; r.camera.x = cx; r.camera.y = cy;
  await draw(1);
  const unseen = [];
  const stores = { vehicle: r.vehicleMeshTemplates, building: r.buildingMeshIdleTemplates, far: r.buildingMeshLod1Templates, ruin: r.buildingMeshWreckTemplates, site: r.buildingMeshConstructionTemplates };
  for (const [what, map] of Object.entries(stores)) for (const [id, t] of map) for (const slot of owed(t)) unseen.push(id + ' ' + what + ': ' + slot + at(id));
  for (const [id, ts] of r.meshUnitTemplates) for (const t of ts) for (const slot of owed(t)) unseen.push(id + ' infantry: ' + slot + at(id));
  return { vehicles, infantry, fell, raised, unraised, ruins, aircraft, unseen, missing, wrecksReady };
})()`;

/** Why a report is not the late mission, or null. A script that placed nothing would read exactly like a mission that needs nothing. */
export function lateProblem(r: LateReport): string | null {
  if (r.vehicles.length + r.infantry.length === 0) return 'no unit type was put in view';
  if (r.unraised.length > 0) return `${r.unraised.length} building type(s) the mission loaded were never raised: ${r.unraised.join(', ')}`;
  if (r.fell.length === 0) return 'no building fell';
  if (r.ruins.length === 0) return 'no ruin was drawn';
  if (!r.wrecksReady) return 'a ruin failed to load';
  if (r.missing.length > 0) return `${r.missing.length} picture(s) of a type in view never reached the graphics card: ${r.missing.slice(0, 5).join(', ')}`;
  if (r.aircraft.length < 2) return `only ${r.aircraft.length} of the two fire-support aircraft flew`;
  if (r.unseen.length > 0) return `${r.unseen.length} picture(s) of a loaded model never came into view: ${r.unseen.slice(0, 5).join(', ')}`;
  return null;
}
