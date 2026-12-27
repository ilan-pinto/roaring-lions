/**
 * GH-18 B3b: a prisoner kneels in the huddle and, sent to the rear, fades out still kneeling.
 *
 * Read on the REAL shipped `rpg_team` GLB, one of the four Sarim teams drawn as a squad (each man on his own clip
 * player), through the real draw loop. The prisoner and send-to-rear columns are written directly, as the sim's
 * `trySurrender` and `sendToRear` write them (the renderer only reads them). Harness as
 * `ThreeRenderer.kneel-rise.test.ts`'s.
 *
 * What it pins (the tech-artist's review): a squad's figure players are stopped for a death, and three.js's
 * `stop()` puts every bone back in the GLB's rest pose -- a man standing, rifle in hand. A man who departs alive must
 * keep his players running, or the fade shows him upright. And once his suppression decays below the unpin
 * threshold, the suppressed lean must not fold him further on top of the huddle.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './units/textured-infantry';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
  return {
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
  };
}

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  meshDeparting: { entity: MeshUnitEntity }[];
  meshDying: { entity: MeshUnitEntity }[];
  updateMeshUnits(alpha: number, dtMs: number): void;
}

const TICK_MS = 50;
const TEAM = 'rpg_team';

async function setUp() {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 4 });
  const type: UnitTypeJson = {
    id: TEAM,
    role: 'infantry',
    hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
    mobility: { speed_tiles_s: 0.9 },
    sensors: { optics: 1, sight_tiles: 9, signature: 0.6 },
  };
  const id = sim.spawn(sim.addUnitType(type), 1, fx.from(10.5), fx.from(10.5));
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Privates;
  const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${TEAM}.glb`));
  priv.meshUnitTemplates.set(TEAM, [buildMeshUnitTemplate(gltf, 'enemy', `${TEAM}.glb`, TEXTURED_INFANTRY_TYPES.has(TEAM))]);
  renderer.snapshot();
  renderer.snapshot();
  /** A prisoner whose suppression has decayed to `supp` (below the unpin line, so `pinned` 0; `routed` 0). */
  const prisonerFrames = (frames: number, supp: number, prisoner = 1): void => {
    for (let k = 0; k < frames; k++) {
      sim.tick();
      sim.state.prisoner[id] = prisoner;
      sim.state.pinned[id] = 0;
      sim.state.routed[id] = 0;
      sim.state.suppression[id] = fx.from(supp);
      renderer.snapshot();
      priv.updateMeshUnits(1, TICK_MS);
    }
  };
  const entity = (): MeshUnitEntity => {
    const e = priv.meshUnitEntities.get(id);
    if (!e) throw new Error(`${TEAM}: no mesh entity -- the template did not install`);
    return e;
  };
  return { sim, renderer, priv, id, prisonerFrames, entity };
}

describe('GH-18 B3b: a squad-drawn prisoner (rpg_team)', () => {
  it('is drawn as a squad, so this file exercises the figure players', async () => {
    const { prisonerFrames, entity } = await setUp();
    prisonerFrames(2, 0);
    expect(entity().squad?.squad).toBe(true);
  });

  it('every man holds the pinned huddle with his suppression gone, and no lean folds him on top of it', async () => {
    const { prisonerFrames, entity } = await setUp();
    // 0.4: under the unpin line (0.45) and well above the lean's floor, where a pinned-0, unrouted man leans most.
    prisonerFrames(20, 0.4);
    const figs = entity().squad?.figures ?? [];
    expect(figs.length).toBeGreaterThan(1);
    for (const f of figs) {
      expect(f.player?.currentClip).toBe('pinned');
      if (f.spine) expect(f.lean.spine).toBe(0);
    }
  });

  it('sent to the rear he departs (no death), every man still playing the huddle through the fade', async () => {
    const { sim, renderer, priv, id, prisonerFrames, entity } = await setUp();
    prisonerFrames(10, 0);
    const e = entity();
    // `sendToRear` through `leaveBoard`: alive 0, rearSent 1, removed 0.
    sim.state.rearSent[id] = 1;
    sim.state.alive[id] = 0;
    renderer.snapshot();
    priv.updateMeshUnits(1, TICK_MS);
    expect(priv.meshDeparting.map((d) => d.entity)).toContain(e);
    expect(priv.meshDying.some((d) => d.entity === e)).toBe(false);
    for (const f of e.squad?.figures ?? []) {
      expect(f.player?.currentClip).toBe('pinned');
      expect(f.player?.actions.get('pinned')?.isRunning()).toBe(true);
    }
  });

  it('taken mid cross-fade into the huddle, the cross-fade still finishes during the departure', async () => {
    const { sim, renderer, priv, id, prisonerFrames, entity } = await setUp();
    prisonerFrames(10, 0, 0); // a free man standing: idle
    prisonerFrames(1, 0); // he gives up: idle -> pinned begins
    const e = entity();
    const figs = e.squad?.figures ?? [];
    // Precondition: a cross-fade really is in flight on some man, or this case tests nothing.
    expect(figs.some((f) => (f.player?.fades.size ?? 0) > 0)).toBe(true);
    sim.state.rearSent[id] = 1;
    sim.state.alive[id] = 0;
    for (let k = 0; k < 12; k++) {
      renderer.snapshot();
      priv.updateMeshUnits(1, TICK_MS);
    }
    expect(priv.meshDeparting.map((d) => d.entity)).toContain(e); // 0.6 s: still fading (0.8 s)
    for (const f of figs) expect(f.player?.fades.size).toBe(0);
  });

  it('GH-3103: the blood of one who leaves alive dries early, and no death blood is drawn for him', async () => {
    const { sim, renderer, priv, id, prisonerFrames } = await setUp();
    prisonerFrames(4, 0);
    const seen: string[] = [];
    const p = priv as unknown as { bloodOn: boolean; bloodRescued: (i: number) => void; bleedDead: (e: unknown, i: number) => void };
    p.bloodOn = true;
    p.bloodRescued = (i) => void seen.push(`dries ${i}`);
    p.bleedDead = (_e, i) => void seen.push(`bleeds ${i}`);
    sim.state.rearSent[id] = 1;
    sim.state.alive[id] = 0;
    renderer.snapshot();
    priv.updateMeshUnits(1, TICK_MS);
    expect(seen).toEqual([`dries ${id}`]);
  });
});
