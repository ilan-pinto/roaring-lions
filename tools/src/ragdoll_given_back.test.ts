/**
 * GH-3108: a death the ragdolls take and then give back. The incident's guard ends a ragdoll whose bodies fly apart
 * (`packages/render/src/three/physics/ragdoll-world.ts`); this is the rest of the way, through the REAL renderer (WebGLRenderer
 * stubbed, no GL) with the real Rapier: the figure is a dying unit again, falls by its clip and leaves the corpse it leaves
 * with the ragdolls off.
 *
 * The ragdoll that goes wrong is a soldier's, whose rig is sound: its incident's guard is told to say no once the incident is
 * running. (The physics folder is fenced off from `tools/`, so the incident is reached through the renderer, by name.)
 *
 * And the two shipped units whose rig the ragdolls cannot carry at all (`rigFault`): the Recon Dog and the RPG Bike are never
 * taken, and die with the ragdolls on exactly as they do with them off.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type * as ThreeTypes from '../../packages/render/node_modules/@types/three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RagdollTally, RendererOptions, TerrainTones } from '../../packages/render/src/api';
import { QUALITY_PRESETS, type RenderQuality } from '../../packages/render/src/quality';
import { ThreeRenderer } from '../../packages/render/src/three/ThreeRenderer';
import { parseGlbHeadless } from '../../packages/render/src/three/units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../../packages/render/src/three/units/mesh-unit';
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



function unitFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = join(dir, name);
    return statSync(file).isDirectory() ? unitFiles(file) : name.endsWith('.json') ? [file] : [];
  });
}
const UNIT_FILES = unitFiles(join(ROOT, 'data', 'units'));
const unitJson = (id: string): UnitTypeJson => {
  const file = UNIT_FILES.find((f) => f.endsWith(`/${id}.json`));
  if (file === undefined) throw new Error(`no unit ${id}`);
  return JSON.parse(readFileSync(file, 'utf8')) as UnitTypeJson;
};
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

interface Incident {
  sound: () => boolean;
  broke: boolean;
}
interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitLoads: Map<string, { glbUrl: string | readonly string[]; faction: MeshFactionName; opts: { cold?: boolean } }>;
  meshDying: { entity: { root: ThreeTypes.Object3D }; phase: string }[];
  meshWrecks: { root: ThreeTypes.Object3D }[];
  cssWidth: number;
  cssHeight: number;
  ragdolls: { incidents: number; ready: boolean; active: { inc: Incident }[]; claim(death: unknown): boolean };
  ragdollRoots: Set<unknown>;
  scene: ThreeTypes.Scene;
}

/** Every bone's local transform under `root`, as numbers. */
function locals(root: ThreeTypes.Object3D): number[] {
  const out: number[] = [];
  root.traverse((o) => {
    if ((o as ThreeTypes.Bone).isBone) out.push(...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray());
  });
  return out;
}

interface Killed {
  /** The most incidents the ragdolls held at once, and how many they gave back. */
  held: number;
  refused: number;
  /** After the refusal's own frame: is the figure a dying unit again, and no ragdoll's. */
  dyingAfter: number;
  rootsAfter: number;
  corpses: number;
  stillDying: number;
  /** The corpse: its root, and every bone, and the step after the kill on which it was first there (-1: never). */
  corpse: number[];
  root: number[];
  corpseAt: number;
  /** On the frame that gave him back: is his root drawn. */
  visibleAfter: boolean | null;
  /** How many different roots the corpses are (a root filed twice is one). */
  corpseRoots: number;
  /** The renderer's own count at the end (`Renderer.ragdollTally`), and what the console was told. */
  tally: RagdollTally;
  said: string[];
}
const NO_TALLY: RagdollTally = {
  handed: 0, settled: 0, settledAtLimit: 0, ended: 0, endedByType: {}, endedBy: { place: 0, spin: 0, speed: 0, ground: 0, joint: 0 }, unfitByType: {},
};

/**
 * One man of `id`, the enemy's, killed in the player's view, and the 7 s after it. With `breakIt`, the first incident the
 * ragdolls run has its guard say no once it has run for `HELD_STEPS` steps of 50 ms.
 */
const HELD_STEPS = 10;
interface How {
  /** Hide the `ragdolls` debug layer while the incident runs. */
  hideLayer?: boolean;
  /** After the death is noticed: this many frames of 50 ms with the sim stopped (a pause at the death). */
  pausedFrames?: number;
}
/** The world every case here runs in: one man of `id`, the enemy's, in the player's view, two ticks in. */
async function world(id: string, quality: RenderQuality) {
  const entry = RIGGED_UNIT_MESHES[id];
  const templates = await Promise.all(
    entry.files.map(async (file) => buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(join(ROOT, 'art', 'meshes', file))), entry.faction, file, true))
  );
  const sim = new Sim({ seed: 7, width: 20, height: 20, capacity: 16 });
  const victim = sim.spawn(sim.addUnitType(unitJson(id)), 1, fx.from(8.5), fx.from(10.5));
  sim.spawn(sim.addUnitType(WATCHER), 0, fx.from(10.5), fx.from(12.5));
  const r = new ThreeRenderer(sim, { ...OPTS, quality });
  const p = r as unknown as Priv;
  p.meshUnitTemplates.set(id, templates);
  p.meshUnitLoads.set(id, { glbUrl: entry.files, faction: entry.faction, opts: {} });
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.camera.x = 10.5;
  r.camera.y = 10.5;
  const on = (quality.physics?.ragdolls ?? 0) > 0;
  if (on) await vi.waitFor(() => expect(p.ragdolls.ready).toBe(true), { timeout: 60_000, interval: 20 });
  r.snapshot();
  r.snapshot();
  r.frame(1, 16);
  const step = (): void => {
    const events = sim.tick();
    r.snapshot();
    r.onEvents(events);
    r.frame(1, 50);
  };
  step();
  step();
  return { sim, r, p, on, step, victim, templates };
}

async function killOne(id: string, quality: RenderQuality, breakIt: boolean, how: How = {}): Promise<Killed> {
  const { sim, r, p, on, step, victim } = await world(id, quality);
  const said: string[] = [];
  // What the ragdolls say, and only that: another part of the renderer may warn about something else.
  const warn = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => {
    if (String(line).startsWith('ragdolls:')) said.push(String(line));
  });
  sim.debugKill(victim);
  const out: Killed = {
    held: 0, refused: 0, dyingAfter: -1, rootsAfter: -1, corpses: 0, stillDying: 0, corpse: [], root: [], corpseAt: -1, visibleAfter: null, corpseRoots: 0,
    tally: NO_TALLY, said,
  };
  let broken: Incident | null = null;
  let running = 0;
  for (let i = 0; i < 140; i++) {
    step();
    // The frames go on and the sim does not: the death plays on the wall clock, the handoff waits on the sim's.
    if (i === 0) for (let f = 0; f < (how.pausedFrames ?? 0); f++) r.frame(1, 50);
    if (out.corpseAt < 0 && p.meshWrecks.length > 0) out.corpseAt = i;
    if (!on) continue;
    out.held = Math.max(out.held, p.ragdolls.incidents);
    if (broken !== null && out.dyingAfter < 0 && p.ragdolls.incidents === 0) {
      // The frame that gave it back.
      out.refused = broken.broke ? 1 : 0;
      out.dyingAfter = p.meshDying.length;
      out.rootsAfter = p.ragdollRoots.size;
      out.visibleAfter = p.meshDying.length === 1 ? p.meshDying[0].entity.root.visible : null;
    }
    if (breakIt && broken === null && p.ragdolls.active.length > 0 && ++running >= HELD_STEPS) {
      broken = p.ragdolls.active[0].inc;
      broken.sound = () => false;
      if (how.hideLayer) r.setDebugLayerVisible('ragdolls', false);
    }
  }
  out.corpses = p.meshWrecks.length;
  out.corpseRoots = new Set(p.meshWrecks.map((w) => w.root)).size;
  out.stillDying = p.meshDying.length;
  if (p.meshWrecks.length === 1) {
    const root = p.meshWrecks[0].root;
    out.corpse = locals(root);
    out.root = [...root.position.toArray(), root.rotation.y];
  }
  out.tally = r.ragdollTally();
  warn.mockRestore();
  r.dispose();
  return out;
}

const worstGap = (a: readonly number[], b: readonly number[]): number => a.reduce((w, v, i) => Math.max(w, Math.abs(v - b[i])), 0);

describe('GH-3108: a soldier whose ragdoll goes wrong falls by his clip', () => {
  it('given back, he is a dying unit again and leaves the corpse he leaves with the ragdolls off', async () => {
    const off = await killOne('sarim_rifles', QUALITY_PRESETS.low, false);
    const back = await killOne('sarim_rifles', ON, true);
    expect(off.corpses).toBe(1);
    expect(off.stillDying).toBe(0);

    expect(back.held).toBe(1);
    expect(back.refused).toBe(1);
    // That frame: no ragdoll's any more, and stepped by the dying list.
    expect(back.rootsAfter).toBe(0);
    expect(back.dyingAfter).toBe(1);
    // And to the end: one corpse, nothing left dying, the wreck pose bone for bone, where he fell.
    expect(back.corpses).toBe(1);
    expect(back.stillDying).toBe(0);
    expect(back.corpse).toHaveLength(off.corpse.length);
    expect(off.corpse.length).toBeGreaterThan(100);
    expect(worstGap(back.corpse, off.corpse)).toBeLessThan(1e-6);
    expect(worstGap(back.root, off.root)).toBeLessThan(1e-6);
    // The ragdolls had him for half a second, and his fall is moved on by it: the corpse is there when it is with them off
    // (to 3 steps of 50 ms), not half a second late after standing him up to fall again.
    expect(off.corpseAt).toBeGreaterThan(0);
    expect(Math.abs(back.corpseAt - off.corpseAt)).toBeLessThanOrEqual(3);
    // Counted, and said: one ending, the Sarim Rifles', in one line. (This guard was TOLD to say no, so no cause was read.)
    expect(back.tally).toEqual({ ...NO_TALLY, handed: 1, ended: 1, endedByType: { sarim_rifles: 1 } });
    expect(back.said.filter((l) => l.startsWith('ragdolls: the guard ended a sarim_rifles ragdoll'))).toHaveLength(1);
    // With the ragdolls off the system took nothing and counted nothing.
    expect(off.tally).toEqual(NO_TALLY);
    expect(off.said).toEqual([]);
  }, 120_000);

  it('left alone, the same death is a ragdoll to the end: a corpse the wreck clip never made', async () => {
    const off = await killOne('sarim_rifles', QUALITY_PRESETS.low, false);
    const kept = await killOne('sarim_rifles', ON, false);
    // The ordinary case, as the count has it: handed, at rest, not ended, and nothing said.
    expect(kept.tally).toEqual({ ...NO_TALLY, handed: 1, settled: 1, settledAtLimit: kept.tally.settledAtLimit });
    expect(kept.said).toEqual([]);
    expect(kept.held).toBe(1);
    expect(kept.refused).toBe(0);
    expect(kept.corpses).toBe(1);
    expect(kept.stillDying).toBe(0);
    expect(worstGap(kept.corpse, off.corpse)).toBeGreaterThan(0.01);
  }, 120_000);
});

describe('GH-3108: given back in the corners', () => {
  it('with the ragdolls debug layer hidden, a man given back is drawn again: he is no ragdoll now', async () => {
    const back = await killOne('sarim_rifles', ON, true, { hideLayer: true });
    expect(back.refused).toBe(1);
    expect(back.dyingAfter).toBe(1);
    expect(back.visibleAfter).toBe(true);
    expect(back.corpses).toBe(1);
  }, 120_000);

  it('a game paused at the death: the ragdolls already have him (GH-3132), so the frames play out no death of their own under them', async () => {
    // 4 s of frames with the sim stopped, right after the death. Until GH-3132 the ragdolls came 0.2 s later on the sim clock: the
    // fall played out in the pause, a corpse was filed, and the ragdolls then took the corpse's root.
    const back = await killOne('sarim_rifles', ON, true, { pausedFrames: 80 });
    expect(back.held).toBe(1);
    expect(back.refused).toBe(1);
    // Given back, he dies by his clip and leaves one corpse, as with no pause.
    expect(back.dyingAfter).toBe(1);
    expect(back.stillDying).toBe(0);
    expect(back.corpses).toBe(1);
    expect(back.corpseRoots).toBe(1);
  }, 120_000);
});

describe('GH-3108: a body nothing else animates (the showcase\'s) is taken off the map when its ragdoll goes wrong', () => {
  it('claimed with no death sequence, then given back: off the scene, and no ragdoll\'s, no dying unit, no corpse', async () => {
    const { sim, r, p, step, templates } = await world('sarim_rifles', ON);
    // As `stampRagdollShowcase` places one: an entity of its own on the scene, claimed with a null handle.
    const entity = instantiateMeshUnit(templates[0], 'sarim_rifles');
    entity.root.position.set(12.5, 0, 10.5);
    p.scene.add(entity.root);
    p.ragdollRoots.add(entity.root);
    const claimed = p.ragdolls.claim({
      entityId: 900, deathTick: sim.tickCount, entity, template: templates[0], at: { x: 12.5, y: 0, z: 10.5, yaw: 0 }, away: [1, 0], handle: null,
    });
    expect(claimed).toBe(true);
    let broken: Incident | null = null;
    for (let i = 0; i < 40; i++) {
      step();
      if (broken === null && p.ragdolls.active.length > 0) {
        expect(entity.root.parent).toBe(p.scene);
        broken = p.ragdolls.active[0].inc;
        broken.sound = () => false;
      }
    }
    expect(broken?.broke).toBe(true);
    expect(p.ragdolls.incidents).toBe(0);
    expect(entity.root.parent).toBeNull();
    expect(p.ragdollRoots.size).toBe(0);
    expect(p.meshDying.length).toBe(0);
    expect(p.meshWrecks.length).toBe(0);
    r.dispose();
  }, 120_000);
});

describe('GH-3108: a unit whose rig the ragdolls cannot carry dies as it does with them off', () => {
  // Read on dev 90c57af4e, before this: with the ragdolls on, each was taken and its "corpse" was the living model where it
  // stood (the dog's body 0.61 m up on fallen legs; the bike upright with its riders seated), its wreck model never shown.
  for (const id of ['ugv_recon_dog', 'moto_rpg']) {
    it(`${id}: never taken, and the same wreck, bone for bone`, async () => {
      const off = await killOne(id, QUALITY_PRESETS.low, false);
      const on = await killOne(id, ON, false);
      expect(off.corpses).toBe(1);
      expect(off.stillDying).toBe(0);
      expect(on.held).toBe(0);
      // Counted as a rig the ragdolls do not take, and never said: this is how the unit dies, not a fault in flight.
      expect(on.tally).toEqual({ ...NO_TALLY, unfitByType: { [id]: 1 } });
      expect(on.said).toEqual([]);
      expect(on.corpses).toBe(1);
      expect(on.stillDying).toBe(0);
      expect(on.corpse).toHaveLength(off.corpse.length);
      expect(off.corpse.length).toBeGreaterThan(50);
      expect(worstGap(on.corpse, off.corpse)).toBeLessThan(1e-6);
      expect(worstGap(on.root, off.root)).toBeLessThan(1e-6);
    }, 120_000);
  }
});
