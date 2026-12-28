/**
 * GH-3103: a dead man's pool, and a rescued man's, through REAL frames (`renderer.frame`), on real GLBs.
 *
 * What it pins:
 *  - a body that is still falling keeps its place in the pool's waiting list through a pause and through one long frame (a hidden
 *    tab), and through a burst of ticks in one short frame: the ten seconds a body has to come down (`LIE_TIMEOUT_SEC`) are
 *    counted by the slower of the two clocks;
 *  - a real `woundEvacuated` event, handed to `onEvents`, gives the man's own pool a fade that ends 60 s later, in SECONDS.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import { loadRapier } from './physics/rapier';
import { addBloodParts } from './units/blood';
import type { BloodMarks } from './units/blood-marks';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitTemplate } from './units/mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    render(): void {}
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

const OPTS: RendererOptions = {
  background: '#14150F',
  teamColors: ['#C8B494', '#6E7449', '#8E9491'],
  hullColors: ['#8F9464', '#6E7449', '#4E5433'],
  infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
  groupColors: ['#C8B494'],
  terrainTones: TONES,
  tracerColors: ['#F2E8D5', '#E6D8BE'],
  shellColors: ['#FFB43C', '#E8541E'],
  flashColor: '#F2E8D5',
  nearMissColor: '#6E7449',
  interceptColor: '#8E9491',
  blood: true,
  quality: { ...QUALITY_PRESETS.high, physics: { ragdolls: 16 } },
};

interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitLoads: Map<string, { faction: string }>;
  bloodMarks: BloodMarks | null;
  ragdolls: { readonly incidents: number; readonly ready: boolean };
  decalsPersistent: { stampBirthSec(serial: number): number | null; setBloodFade(serial: number, word: number): boolean };
  isVisible(x: number, y: number): boolean;
}

const TICK_MS = 50;

async function stage(glb: string, more: Partial<UnitTypeJson>, opts: RendererOptions = OPTS) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 4 });
  const type = {
    id: glb,
    role: 'infantry',
    hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 9, signature: 0.6 },
    ...more,
  } as UnitTypeJson;
  const id = sim.spawn(sim.addUnitType(type), 1, fx.from(10.5), fx.from(10.5));
  const renderer = new ThreeRenderer(sim, opts);
  const priv = renderer as unknown as Priv;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${glb}.glb`));
  const template = buildMeshUnitTemplate(gltf, 'enemy', `${glb}.glb`, TEXTURED_INFANTRY_TYPES.has(glb));
  addBloodParts(template.root);
  priv.meshUnitTemplates.set(glb, [template]);
  priv.meshUnitLoads.set(glb, { faction: 'enemy' });
  priv.isVisible = () => true;
  renderer.camera.x = 10.5;
  renderer.camera.y = 10.5;
  renderer.snapshot();
  /** The game runs: one tick, one 50 ms frame, `n` times. */
  const play = (n: number): void => {
    for (let k = 0; k < n; k++) {
      renderer.onEvents(sim.tick());
      renderer.snapshot();
      renderer.frame(1, TICK_MS);
    }
  };
  /** The game stands still, as in the pause menu: `n` frames of `ms`, no tick. */
  const pause = (n: number, ms: number): void => {
    for (let k = 0; k < n; k++) renderer.frame(1, ms);
  };
  return { sim, renderer, priv, id, play, pause };
}

describe('GH-3103: the pool of a man who dies, through real frames', () => {
  beforeAll(async () => {
    await loadRapier();
  });

  it.each([
    ['the game never stops', 0, 0],
    ['the player pauses for 12 s while he falls', 720, 1000 / 60],
    ['one frame lasts 12 s (a hidden tab) while he falls', 1, 12_000],
  ])('is on the ground once he lies: %s', async (_, frames, ms) => {
    const { sim, priv, id, play, pause } = await stage('rpg_team', {});
    await vi.waitFor(() => expect(priv.ragdolls.ready).toBe(true));
    play(4);
    sim.debugKill(id);
    play(8);
    // He is falling, by the physics, and his body waits for its pool.
    expect([priv.ragdolls.incidents, priv.bloodMarks?.lieCount, priv.bloodMarks?.pools]).toEqual([1, 1, 0]);
    pause(frames, ms);
    // A pause moves no body: he is still falling, and still waited for.
    expect([priv.ragdolls.incidents, priv.bloodMarks?.lieCount]).toEqual([1, 1]);
    play(160);
    expect([priv.ragdolls.incidents, priv.bloodMarks?.lieCount]).toEqual([0, 0]);
    expect(priv.bloodMarks?.pools).toBeGreaterThan(0);
  });

  it('is on the ground once he lies: 12 s of game land in one short frame while he falls by his clip (a rejoin)', async () => {
    const { sim, renderer, priv, id, play } = await stage('rpg_team', {}, { ...OPTS, quality: QUALITY_PRESETS.low });
    play(4);
    sim.debugKill(id);
    play(2);
    expect([priv.ragdolls.incidents, priv.bloodMarks?.lieCount, priv.bloodMarks?.pools]).toEqual([0, 1, 0]);
    for (let k = 0; k < 240; k++) renderer.onEvents(sim.tick());
    renderer.snapshot();
    renderer.frame(1, 16);
    expect(priv.bloodMarks?.lieCount).toBe(1);
    play(160);
    expect(priv.bloodMarks?.lieCount).toBe(0);
    expect(priv.bloodMarks?.pools).toBeGreaterThan(0);
  });
});

describe('GH-3103: the pool of a wounded man who is carried out', () => {
  it('a real rescue event dries it: gone 60 s after the rescue', async () => {
    const { sim, renderer, priv, id, play } = await stage('wounded_sarim', { role: 'wounded' });
    const fade = vi.spyOn(priv.decalsPersistent, 'setBloodFade');
    play(40);
    expect(priv.bloodMarks?.pools).toBe(1);
    expect(fade).not.toHaveBeenCalled();
    renderer.onEvents([{ kind: 'woundEvacuated', tick: sim.tickCount, entity: id } as never]);
    expect(fade).toHaveBeenCalledTimes(1);
    const [serial, word] = fade.mock.calls[0];
    const age = sim.tickCount * 0.05 - (priv.decalsPersistent.stampBirthSec(serial) ?? NaN);
    expect(age).toBeGreaterThan(1);
    expect(word).toBeCloseTo(age + 60, 3);
  });
});
