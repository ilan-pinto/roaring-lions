// The in-page half of the unit value gate (GH-2048; `value-census.ts` drives it, `value-gate-metrics.ts` does the maths).
//
// Dynamically imported by a page from the app's own Vite dev server through `/@fs/`, exactly as `three-units.ts` is: it builds a
// PRIVATE `Sim` on the synthetic fixture map (`value-census-fixture.ts`, an in-code `MapJson` through `parseMap`, never a file
// under data/maps/), a real `ThreeRenderer` with the options a mission on that theme gets (`rendererOptionsFor`), every roster
// type's real GLB, and one unit of each type on each ground class. It draws and moves nothing: no tick is ever run, so every
// repaint at zero elapsed time is the same frame. PRESENTATION only: it reads the sim's unit table and spawns on its own Sim.
//
// What the harness asks of it (all through `window.__vc`, set by `install`):
//   boot(cfg)      build everything; returns the frame plan and what failed to load
//   show(i)        point the camera at frame i, return every unit in view with its projected body point and reach
//   arm(name)      'body' (units, no sun shadow), 'ground' (units hidden, no sun shadow), 'shadow' (units, sun shadow on)
//   tint(levels)   the constructed failing input (`ThreeRenderer.debugTintUnits`), or null to undo it
//
// Held toggles, never one that lasts only until the next frame: `units` is a flag the per-frame path consults
// (`unitsDebugHidden`), the sun shadow a flag `frame()` consults (`debugSetSunShadows`), the overlays and the ambient-occlusion
// pass are `visible` / `enabled` writes nothing re-asserts. Fog is lifted by `setViewer('all')`, the spectator's view.
//
// Inline closures and no named inner helpers inside anything the harness serialises: tsx's `__name` does not exist in a page.

import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { units as unitCatalogue, parseMap, applyTerrain, type ParsedMap } from '@lions/data';
import { rendererOptionsFor } from '../../../packages/app/src/renderer-options';
import { meshManifestFor, meshPlanFor, MISSION_VEHICLE_PICTURES, VEHICLE_UNIT_MESHES } from '../../../packages/app/src/mesh-catalogue';
import { ThreeRenderer } from '../../../packages/render/src/three/ThreeRenderer';
import type { TerrainTheme } from '@lions/data';
import { ISOLATED_GROUNDS, SLOTS_PER_PAGE, fixtureMapJson, pagesFor, patchCentre, siteOf } from './value-census-fixture';

export interface BootConfig {
  theme: TerrainTheme;
  units: string[];
  quality: 'high' | 'medium' | 'low';
  /** Leave the ambient-occlusion pass on (its halo then joins the unit mask). Default off for the body reading. */
  ao: boolean;
  /** Camera zoom; absent keeps the renderer's own default (the zoom a player starts a mission at). */
  zoom?: number;
}

export interface FramePlan {
  index: number;
  /** An index into ISOLATED_GROUNDS and a page of the roster. */
  ground: number;
  page: number;
}

export interface BootReport {
  theme: string;
  map: { width: number; height: number; pages: number };
  frames: FramePlan[];
  zoom: number;
  dpr: number;
  cssWidth: number;
  cssHeight: number;
  backend: string;
  /** Roster types whose GLB did not load, or whose entity never appeared (a proxy box is not a unit). */
  failed: string[];
  placed: number;
  gpu: string;
}

export interface UnitInView {
  id: number;
  type: string;
  cls: 'foot' | 'vehicle' | 'air';
  ground: number;
  page: number;
  slot: number;
  /** Anchor and reach in SCREENSHOT pixels (css px x devicePixelRatio). */
  ax: number;
  ay: number;
  reach: number;
  /** True for the units of THIS frame; the others are in view and only claim their own mask pixels. */
  measured: boolean;
}

export interface ShowReport {
  frame: FramePlan;
  camera: { x: number; y: number; zoom: number };
  units: UnitInView[];
  tilePx: number;
  tick: number;
}

interface PageV3 {
  x: number;
  y: number;
  z: number;
  clone(): PageV3;
  project(camera: unknown): PageV3;
}
interface PageEntity {
  root: { visible: boolean; position: PageV3 };
}
interface PageRenderer {
  camera: { x: number; y: number; zoom: number };
  canvas: HTMLCanvasElement;
  init(host: HTMLElement): Promise<void>;
  frame(alpha: number, dtMs: number): void;
  snapshot(): void;
  setViewer(v: 0 | 1 | 'all'): void;
  setDecor(d: Uint8Array): void;
  setElevation(e: Uint8Array): void;
  setDebugLayerVisible(name: string, visible: boolean): number;
  debugSetSunShadows(on: boolean): boolean;
  debugTintUnits(levels: ReadonlyMap<number, number> | number | null): number;
  groundTexturesSettled(): Promise<void>;
  loadMeshUnit(id: string, urls: readonly string[], faction: 'kdf' | 'enemy' | 'civilian'): Promise<void>;
  loadVehicleMesh(id: string, url: string): Promise<void>;
  threeCamera(): unknown;
  worldToScreen(wx: number, wy: number): { x: number; y: number };
  backendInfo(): { kind: string };
  meshUnitEntities: Map<number, PageEntity>;
  vehicleMeshEntities: Map<number, PageEntity>;
  dispose(): void;
}

interface Placed {
  id: number;
  type: string;
  cls: 'foot' | 'vehicle' | 'air';
  ground: number;
  page: number;
  slot: number;
}

const SEED = 20261204;
/** Reach of a unit's mask, in tiles: how far from its projected body point a pixel can still be its own. */
const REACH_TILES = { foot: 1.5, vehicle: 2.2, air: 2.4 } as const;
/** World height of the point a unit's body is anchored at (its middle), so a tall hull's pixels are nearer its anchor. */
const BODY_MID = { foot: 0.45, vehicle: 0.6, air: 0 } as const;

let renderer: PageRenderer | null = null;
let host: HTMLElement | null = null;
let plan: FramePlan[] = [];
let placed: Placed[] = [];
let tick = 0;

function need<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`value-census-page: ${what} before boot()`);
  return v;
}

export async function boot(cfg: BootConfig): Promise<BootReport> {
  const roster = cfg.units;
  const pages = pagesFor(roster.length);
  const map: ParsedMap = parseMap(fixtureMapJson(cfg.theme, pages));
  const nGrounds = ISOLATED_GROUNDS.length;
  const s = new Sim({ seed: SEED, width: map.width, height: map.height, capacity: roster.length * nGrounds + 8 });
  applyTerrain(map, s);
  const typeIdx = new Map<string, number>();
  for (const id of roster) {
    const u = (unitCatalogue as Record<string, UnitTypeJson | undefined>)[id];
    if (u === undefined) throw new Error(`value-census-page: no unit type "${id}"`);
    typeIdx.set(id, s.addUnitType(u));
  }

  const opts = rendererOptionsFor(map, { colorVision: 'default', quality: cfg.quality }, '/');
  const r = new ThreeRenderer(s, opts) as unknown as PageRenderer;
  renderer = r;
  r.setDecor(map.decor);
  r.setElevation(map.elevation);
  const h = document.createElement('div');
  h.id = 'value-census-host';
  h.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483000;background:#000';
  document.body.appendChild(h);
  for (const el of Array.from(document.body.children) as HTMLElement[]) if (el !== h) el.style.visibility = 'hidden';
  host = h;
  await r.init(h);
  r.setViewer('all');
  if (cfg.zoom !== undefined) r.camera.zoom = cfg.zoom;

  // Every roster type's real GLB, the way the game loads them (`meshManifestFor`, the same call `main.ts` makes).
  const manifest = meshManifestFor(meshPlanFor(map, new Set(roster)), MISSION_VEHICLE_PICTURES);
  const failed: string[] = [];
  await Promise.all([
    ...manifest.rigged.map((m) =>
      r.loadMeshUnit(m.id, m.urls, m.faction).catch((e: unknown) => {
        failed.push(m.id);
        console.error(`value-census-page: ${m.id}: ${e instanceof Error ? e.message : String(e)}`);
      })
    ),
    ...manifest.vehicles.map((m) =>
      r.loadVehicleMesh(m.id, m.url).catch((e: unknown) => {
        failed.push(m.id);
        console.error(`value-census-page: ${m.id}: ${e instanceof Error ? e.message : String(e)}`);
      })
    ),
  ]);
  for (const id of roster) {
    if (!(id in VEHICLE_UNIT_MESHES) && !manifest.rigged.some((m) => m.id === id)) failed.push(id);
  }

  // One unit of each type on each ground class, at its committed site. Facing 0 for all, so the sun meets every body alike.
  placed = [];
  for (let g = 0; g < nGrounds; g++) {
    roster.forEach((type, i) => {
      const page = Math.floor(i / SLOTS_PER_PAGE);
      const slot = i % SLOTS_PER_PAGE;
      const site = siteOf(g, page, slot);
      const t = typeIdx.get(type) as number;
      const faction = (unitCatalogue as Record<string, { faction: string }>)[type].faction;
      const id = s.spawn(t, faction === 'kdf' ? 0 : 1, fx.from(site.x), fx.from(site.y), 0);
      const isAir = s.unitTypes[t].isAir === true;
      placed.push({ id, type, cls: isAir ? 'air' : type in VEHICLE_UNIT_MESHES ? 'vehicle' : 'foot', ground: g, page, slot });
    });
  }
  tick = s.tickCount;
  plan = [];
  for (let page = 0; page < pages; page++) for (let g = 0; g < nGrounds; g++) plan.push({ index: plan.length, ground: g, page });

  await r.groundTexturesSettled();
  r.snapshot();
  // The held layer state of every arm: no overlays (HP bars, rings, the team outline), and the ambient-occlusion halo off unless asked.
  r.setDebugLayerVisible('overlays', false);
  if (!cfg.ao) r.setDebugLayerVisible('ao', false);
  r.debugSetSunShadows(false);
  // Entities appear on the first frames; wait until every placed unit has one.
  const alive = (id: number): boolean => r.meshUnitEntities.has(id) || r.vehicleMeshEntities.has(id);
  for (let i = 0; i < 90 && !placed.every((p) => alive(p.id)); i++) {
    r.frame(1, 0);
    await new Promise((res) => requestAnimationFrame(() => res(null)));
  }
  for (const p of placed) if (!alive(p.id) && !failed.includes(p.type)) failed.push(p.type);
  for (let i = 0; i < 4; i++) r.frame(1, 0);

  const gl = document.createElement('canvas').getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  const rect = r.canvas.getBoundingClientRect();
  return {
    theme: cfg.theme,
    map: { width: map.width, height: map.height, pages },
    frames: plan,
    zoom: r.camera.zoom,
    dpr: window.devicePixelRatio,
    cssWidth: rect.width,
    cssHeight: rect.height,
    backend: r.backendInfo().kind,
    failed: [...new Set(failed)],
    placed: placed.length,
    gpu: ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown',
  };
}

export function show(index: number): ShowReport {
  const r = need(renderer, 'show');
  const f = plan[index];
  if (f === undefined) throw new Error(`value-census-page: no frame ${index}`);
  const c = patchCentre(f.ground, f.page);
  r.camera.x = c.x;
  r.camera.y = c.y;
  r.frame(1, 0);
  const cam = r.threeCamera();
  const rect = r.canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio;
  const o = r.worldToScreen(c.x, c.y);
  const ox = r.worldToScreen(c.x + 1, c.y);
  const oy = r.worldToScreen(c.x, c.y + 1);
  const tilePx = Math.max(Math.hypot(ox.x - o.x, ox.y - o.y), Math.hypot(oy.x - o.x, oy.y - o.y));
  const out: UnitInView[] = [];
  for (const p of placed) {
    const e = r.meshUnitEntities.get(p.id) ?? r.vehicleMeshEntities.get(p.id);
    if (e === undefined) continue;
    const mid = e.root.position.clone();
    mid.y += BODY_MID[p.cls];
    mid.project(cam);
    const ax = ((mid.x + 1) / 2) * rect.width * dpr;
    const ay = ((1 - mid.y) / 2) * rect.height * dpr;
    const reach = REACH_TILES[p.cls] * tilePx * dpr;
    if (ax < -reach || ay < -reach || ax > rect.width * dpr + reach || ay > rect.height * dpr + reach) continue;
    out.push({ id: p.id, type: p.type, cls: p.cls, ground: p.ground, page: p.page, slot: p.slot, ax, ay, reach, measured: p.ground === f.ground && p.page === f.page });
  }
  return { frame: f, camera: { x: r.camera.x, y: r.camera.y, zoom: r.camera.zoom }, units: out, tilePx: tilePx * dpr, tick };
}

/** Switch to an arm and repaint twice at zero elapsed time (the second takes any one-off recompile). */
export function arm(name: 'body' | 'ground' | 'shadow'): { sunCastShadow: boolean } {
  const r = need(renderer, 'arm');
  r.setDebugLayerVisible('units', name !== 'ground');
  const sun = r.debugSetSunShadows(name === 'shadow');
  r.frame(1, 0);
  r.frame(1, 0);
  return { sunCastShadow: sun };
}

/** The constructed failing input: levels by entity id (linear grey), or null to put every material back. */
export function tint(levels: Record<string, number> | null): number {
  const r = need(renderer, 'tint');
  return r.debugTintUnits(levels === null ? null : new Map(Object.entries(levels).map(([k, v]): [number, number] => [Number(k), v])));
}

export function dispose(): void {
  if (renderer !== null) renderer.dispose();
  host?.remove();
  renderer = null;
  host = null;
}
