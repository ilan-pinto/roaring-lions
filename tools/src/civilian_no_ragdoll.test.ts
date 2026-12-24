/**
 * GH-3106: no civilian is ever offered to the ragdolls. A killed civilian on `high` or `medium` was drawn as giant strips
 * across the map, and they stayed; she falls by her clip instead, as on `low`.
 *
 * Over EVERY unit type in `data/units` whose faction is `civilian`, and every figure the app's catalogue ships for it:
 * the REAL renderer (WebGLRenderer stubbed, no GL) with the real Rapier and the ragdolls on, the type registered under the
 * faction the catalogue gives it, one of each figure killed in the player's view. None becomes a ragdoll; each goes through
 * the animated death and is gone.
 *
 * Two locks hold her out, and each is shown alone:
 * - the FACTION (GH-3106): a soldier's file registered as a civilian is not taken, and under a soldier's faction it is, so the
 *   harness can offer and the faction decides;
 * - the RIG (GH-3108): the civilians' own files under a soldier's faction are not taken either. Their bones are in
 *   centimetres, and the ragdolls refuse a rig they cannot carry (`rigFault`).
 * Whether civilians get ragdolls back is the lead's call, on a picture (GH-3108): making their rig sound opens the second lock
 * only.
 *
 * What "taken" costs, read on dev 586b5549c with this file's own world: each of the four figures is taken and its corpse's
 * bones lie 9.6 to 15.8 tiles from where it fell (12.0 to 21.3 on the released v0.139.0 for three of them). A person is under 1.
 *
 * Falsified by (run red, then put back): see the commit message.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type * as ThreeTypes from '../../packages/render/node_modules/@types/three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../../packages/render/src/api';
import { QUALITY_PRESETS, type RenderQuality } from '../../packages/render/src/quality';
import { ThreeRenderer } from '../../packages/render/src/three/ThreeRenderer';
import { parseGlbHeadless } from '../../packages/render/src/three/units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitTemplate } from '../../packages/render/src/three/units/mesh-unit';
import { RIGGED_UNIT_MESHES, type MeshFactionName } from '../../packages/app/src/mesh-catalogue';

vi.mock('../../packages/render/node_modules/three/build/three.module.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ThreeTypes>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every unit JSON under `data/units`, read off the disk. */
function unitFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = join(dir, name);
    return statSync(file).isDirectory() ? unitFiles(file) : name.endsWith('.json') ? [file] : [];
  });
}
type UnitFile = UnitTypeJson & { faction?: string };
const CIVILIAN_TYPES = unitFiles(join(ROOT, 'data', 'units'))
  .map((file) => JSON.parse(readFileSync(file, 'utf8')) as UnitFile)
  .filter((u) => u.faction === 'civilian');

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};
const WATCHER: UnitTypeJson = {
  id: 'inf_squad',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};
const ON: RenderQuality = { ...QUALITY_PRESETS.high, physics: { ragdolls: 16 } };
const OPTS: RendererOptions = {
  background: '#14150F',
  teamColors: ['#C8B494', '#6E7449', '#8E9491'],
  hullColors: ['#8F9464', '#6E7449', '#4E5433'],
  infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
  groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
  terrainTones: TONES,
  tracerColors: ['#F2E8D5', '#E6D8BE'],
  shellColors: ['#FFB43C', '#E8541E'],
  flashColor: '#F2E8D5',
  nearMissColor: '#6E7449',
  interceptColor: '#8E9491',
  quality: ON,
};

interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitLoads: Map<string, { glbUrl: string | readonly string[]; faction: MeshFactionName; opts: { cold?: boolean } }>;
  meshDying: unknown[];
  meshWrecks: unknown[];
  cssWidth: number;
  cssHeight: number;
  ragdolls: { incidents: number; ready: boolean };
  ragdollRoots: Set<unknown>;
}

/**
 * One of each figure of `unit` on open ground, registered as the app registers it but under `faction`, all killed at tick
 * 2 and run for 7 s of sim time. Returns the most ragdolls alive at once, how many figures the ragdolls ever took, the
 * most in the animated death at once, and what is left at the end.
 */
async function killOneOfEach(unit: UnitFile, files: readonly string[], faction: MeshFactionName) {
  const templates = await Promise.all(
    files.map(async (file) => buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(join(ROOT, 'art', 'meshes', file))), faction, file, true))
  );
  const sim = new Sim({ seed: 7, width: 20, height: 20, capacity: 16 });
  const t = sim.addUnitType(unit);
  // Entity `n` draws figure `n % files.length` (`units/mesh-variant.ts`): one of each, side 2 as a mission places them.
  const victims = files.map((_, n) => sim.spawn(t, 2, fx.from(8.5 + n), fx.from(10.5)));
  // One of the player's squads to see them. The fog hides a civilian nobody sees, and a figure that is not drawn is never
  // offered: without the squad this world kills four civilians and tests nothing (the control below is what catches that).
  sim.spawn(sim.addUnitType(WATCHER), 0, fx.from(10.5), fx.from(12.5));
  const r = new ThreeRenderer(sim, OPTS);
  const p = r as unknown as Priv;
  // `loadMeshUnit`'s two writes, without its fetch: the templates, and the faction the catalogue names.
  p.meshUnitTemplates.set(unit.id, templates);
  p.meshUnitLoads.set(unit.id, { glbUrl: files, faction, opts: {} });
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.camera.x = 10.5;
  r.camera.y = 10.5;
  // The renderer loads the physics itself, through its own door (the physics fence keeps this file out of that folder).
  await vi.waitFor(() => expect(p.ragdolls.ready).toBe(true), { timeout: 60_000, interval: 20 });
  r.snapshot();
  r.snapshot();
  r.frame(1, 16);
  const step = (): void => {
    const ev = sim.tick();
    r.snapshot();
    r.onEvents(ev);
    r.frame(1, 50);
  };
  step();
  step();
  for (const v of victims) sim.debugKill(v);
  let most = 0;
  let falling = 0;
  for (let i = 0; i < 140; i++) {
    step();
    most = Math.max(most, p.ragdolls.incidents);
    falling = Math.max(falling, p.meshDying.length);
  }
  const out = { ready: p.ragdolls.ready, most, taken: p.ragdollRoots.size, falling, corpses: p.meshWrecks.length, dying: p.meshDying.length };
  r.dispose();
  return out;
}

describe('GH-3106: a civilian is never offered to the ragdolls', () => {
  it('data/units has a civilian type to test', () => {
    expect(CIVILIAN_TYPES.map((u) => u.id)).toContain('civilians');
  });

  for (const unit of CIVILIAN_TYPES) {
    const entry = RIGGED_UNIT_MESHES[unit.id];

    it(`${unit.id}: the catalogue loads it under the civilian faction, which is what the renderer reads`, () => {
      expect(entry?.faction).toBe('civilian');
      expect(entry?.files.length ?? 0).toBeGreaterThan(0);
    });

    it(`${unit.id}: killed with the ragdolls on, every figure falls by its clip and none is taken`, async () => {
      const got = await killOneOfEach(unit, entry.files, entry.faction);
      expect(got.ready).toBe(true);
      expect(got.most).toBe(0);
      expect(got.taken).toBe(0);
      // Every one went through the animated death, which is the whole of `low`: a civilian's GLB has no `fall` and no
      // `wreck`, so she topples, fades and is gone (`units/mesh-death.ts`), and leaves no body.
      expect(got.falling).toBe(entry.files.length);
      expect(got.dying).toBe(0);
      expect(got.corpses).toBe(0);
    }, 120_000);

    it(`${unit.id}: the faction alone decides for a sound rig (a soldier's file is taken as a soldier, not as a civilian)`, async () => {
      const soldier = await killOneOfEach(unit, ['sarim_rifles.glb'], 'enemy');
      expect(soldier.ready).toBe(true);
      expect(soldier.most).toBe(1);
      expect(soldier.taken).toBe(1);
      const dressed = await killOneOfEach(unit, ['sarim_rifles.glb'], 'civilian');
      expect(dressed.ready).toBe(true);
      expect(dressed.most).toBe(0);
      expect(dressed.taken).toBe(0);
    }, 120_000);

    it(`${unit.id}: the same figures under a soldier's faction are not taken either (GH-3108: the rig is refused)`, async () => {
      const got = await killOneOfEach(unit, entry.files, 'enemy');
      expect(got.ready).toBe(true);
      expect(got.most).toBe(0);
      expect(got.taken).toBe(0);
      expect(got.falling).toBe(entry.files.length);
      expect(got.dying).toBe(0);
      expect(got.corpses).toBe(0);
    }, 120_000);
  }
});
