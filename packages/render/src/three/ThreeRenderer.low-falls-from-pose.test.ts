/**
 * GH-3170: a man killed on LOW, or past the limit of moving bodies on High and Medium, falls from the pose he was drawn in. Every
 * soldier's rig through the real renderer (WebGLRenderer stubbed, no GL) with no ragdolls, killed in eleven states, his head and his
 * limbs read off the drawn bones frame by frame.
 *
 * Before (24 Dec, 23 rigs): the kill put a squad's bones back in the file's own pose, on their feet, in one frame: a kneeling
 * man's head jumped 0.45 m, a pinned one's 0.68, a man's behind his missile 0.84. Then he fell.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BRACE_KNEELING, MED_CARRYING, Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { drawnFigureRoots } from './physics/ragdoll-rig';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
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

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

function makeOpts(quality: RenderQuality): RendererOptions {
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
    quality,
  };
}

const SQUAD: UnitTypeJson = {
  id: 'inf_squad',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};


const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const TEAMS = [
  'at_team', 'at_nlos_team', 'atgm_cell', 'breach_team', 'charge_squad', 'demo_squad', 'digger_crew', 'inf_grenadier', 'inf_medic_squad',
  'inf_squad', 'manpad_team', 'militia_cell', 'mortar_crew', 'mortar_team', 'officer_engineer', 'officer_fires', 'officer_infantry',
  'recoilless_team', 'recon_zikit', 'rpg_team', 'sarim_rifles', 'sniper_team', 'yahalom_squad',
];
/**
 * The last seven are what the screen adds after a clip (`applyFigureAdditives`, a fade): leaning under fire just short of the pin,
 * firing, killed the tick after the pin lifts, the tick after it falls and the tick after his first shot, and the medics with a man on
 * their litter. A man on his way DOWN into a huddle falls no faster than one at rest.
 */
const KINDS = ['standing', 'walking', 'kneeling', 'pinned', 'under fire', 'kneeling under fire', 'firing', 'unpinned', 'just pinned', 'first shot', 'carrying'] as const;
type Kind = (typeof KINDS)[number];
const KILL_TICK = 24;
const FRAMES = 3;

interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  ragdollRoots: { has(root: THREE.Object3D): boolean };
  meshWrecks: readonly unknown[];
  cssWidth: number;
  cssHeight: number;
}

/** The highest bone of each man `root` draws, metres: his head (a neck, where a rig has no head bone). */
function heads(root: THREE.Object3D): number[] {
  return drawnFigureRoots(root).map((f) => {
    let top = -Infinity;
    f.traverse((o) => {
      if (/_(head|neck)$/.test(o.name)) top = Math.max(top, o.matrixWorld.elements[13] * 3);
    });
    return top;
  });
}

/** The lowest joint of any man drawn, metres. */
function lowest(root: THREE.Object3D): number {
  let low = Infinity;
  for (const f of drawnFigureRoots(root)) {
    f.traverse((o) => {
      if (/_(pelvis|spine|head|thigh|shin|foot|forearm|hand)(_[LR])?$/.test(o.name)) low = Math.min(low, o.matrixWorld.elements[13] * 3);
    });
  }
  return low;
}

/** Each man's head and hips over the ground, metres: x, z, x, z. */
function spots(root: THREE.Object3D): number[][] {
  return drawnFigureRoots(root).map((f) => {
    const at = [NaN, NaN, NaN, NaN];
    f.traverse((o) => {
      const e = o.matrixWorld.elements;
      if (/_head$/.test(o.name)) at.splice(0, 2, e[12] * 3, e[14] * 3);
      if (/_pelvis$/.test(o.name)) at.splice(2, 2, e[12] * 3, e[14] * 3);
    });
    return at;
  });
}

interface Fall {
  readonly before: number[];
  /** Until his wreck lies there: a body of its own in most files, and not one of the men drawn. */
  readonly after: { readonly ms: number; readonly h: number[]; readonly low: number; readonly spots: number[][] }[];
  readonly ragdoll: boolean;
  /** How many wrecks the renderer kept. */
  readonly wrecks: number;
}

/** One death, drawn: each man's head in the frame before the kill, then in every frame until he lies there. */
function fall(t: MeshUnitTemplate, kind: Kind, bearing: number, quality: RenderQuality = QUALITY_PRESETS.low): Fall {
  const sim = new Sim({ seed: 7, width: 20, height: 20, capacity: 4 });
  const ti = sim.addUnitType(kind === 'carrying' ? { ...SQUAD, rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 } } : SQUAD);
  const victim = sim.spawn(ti, 0, fx.from(10.5), fx.from(10.5));
  const killer = sim.spawn(ti, 1, fx.from(10.5 + 4 * Math.cos(bearing)), fx.from(10.5 + 4 * Math.sin(bearing)));
  const r = new ThreeRenderer(sim, makeOpts(quality));
  const p = r as unknown as Priv;
  p.meshUnitTemplates.set(SQUAD.id, [t]);
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.camera.x = 10.5;
  r.camera.y = 10.5;
  r.snapshot();
  r.snapshot();
  r.frame(1, 16);
  if (kind === 'walking') sim.queueCommand({ kind: 'move', ids: [victim], x: fx.from(16.5), y: fx.from(14.5) });
  const st = sim.state;
  let root: THREE.Object3D | undefined;
  let before: number[] = [];
  const after: { ms: number; h: number[]; low: number; spots: number[][] }[] = [];
  for (let k = 0; k < KILL_TICK + 110; k++) {
    if (k <= KILL_TICK) {
      if (kind === 'kneeling' || kind === 'kneeling under fire') st.brace[victim] = BRACE_KNEELING;
      if (kind === 'under fire' || kind === 'kneeling under fire') st.suppression[victim] = fx.from(0.68);
      if (kind === 'pinned' || kind === 'unpinned' || kind === 'just pinned') {
        const pinned = kind === 'pinned' || (kind === 'unpinned' ? k < KILL_TICK - 1 : k >= KILL_TICK - 1);
        st.pinned[victim] = pinned ? 1 : 0;
        st.suppression[victim] = fx.from(pinned ? 1 : 0);
      }
      if (kind === 'carrying') st.medState[victim] = MED_CARRYING;
    }
    if (k === KILL_TICK) {
      root = p.meshUnitEntities.get(victim)!.root;
      root.updateMatrixWorld(true);
      before = heads(root);
      sim.debugKill(victim);
    }
    // The two never shoot: the killer is there for the side the push comes from.
    const events: SimEvent[] = sim.tick().filter((e) => e.kind !== 'fire').map((e) => (e.kind === 'destroyed' ? { ...e, by: killer } : e));
    if ((kind === 'firing' && k >= KILL_TICK - 12 && k < KILL_TICK) || (kind === 'first shot' && k === KILL_TICK - 1)) {
      events.push({ kind: 'fire', tick: sim.tickCount, shooter: victim, target: killer, weaponId: 'rifles', pHit: 0, roll: 0, willHit: false, breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0, suppressionMod: 0 } });
    }
    r.snapshot();
    r.onEvents(events as SimEvent[]);
    for (let j = 1; j <= FRAMES; j++) {
      r.frame(j / FRAMES, 50 / FRAMES);
      if (root === undefined) continue;
      root.updateMatrixWorld(true);
      const h = heads(root);
      if (h.length === before.length) after.push({ ms: (k - KILL_TICK + j / FRAMES) * 50, h, low: lowest(root), spots: spots(root) });
    }
  }
  const ragdoll = root !== undefined && p.ragdollRoots.has(root);
  const wrecks = p.meshWrecks.length;
  r.dispose();
  return { before, after, ragdoll, wrecks };
}

/** His head, over where it was. A kneeling man who stood up was 0.45 m, a man at his missile 0.85. Worst read 0.11, a mortar man
 *  bent over his tube, lifted as his legs come under him. */
const RISE_M = 0.13;
/** The frame after the kill he is where he was. Worst read 5 mm. */
const FIRST_FRAME_M = 0.03;
/** His lowest joint under the ground on the way. Worst read 0.14; it was 0.23. */
const UNDER_M = 0.17;
/** Along the ground in one frame, as his corpse takes him: he lies where he fell and the way he fell. Worst read 0.23, a head. */
const SHIFT_M = 0.3;
/** He has begun to fall: 0.1 m down, for a man whose head is over a sitting man's. Worst read 1.0 s, a Grenadier killed standing,
 *  whose clip has him stagger. */
const STARTED_MS = 1100;
const SITTING_M = 0.8;

const templateOf = async (team: string): Promise<MeshUnitTemplate> =>
  buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);

describe('a man killed with no ragdoll falls from the pose he was drawn in (GH-3170)', () => {
  it.each(TEAMS)('%s', async (team) => {
    const t = await templateOf(team);
    let men = 0;
    for (const kind of KINDS) {
      if (kind === 'carrying' && team !== 'inf_medic_squad') continue;
      for (const bearing of KINDS.indexOf(kind) < 4 ? [0.3, 0.3 + Math.PI] : [0.3]) {
        const { before, after, ragdoll, wrecks } = fall(t, kind, bearing);
        const how = `${kind}, killed from ${bearing.toFixed(1)}`;
        expect(ragdoll, how).toBe(false);
        expect(wrecks, `${how}: his wreck`).toBe(1);
        // A man already down goes straight to it.
        if (after.length === 0) continue;
        expect.soft(Math.min(...after.map((f) => f.low)), `${how}: his lowest joint, m`).toBeGreaterThan(-UNDER_M);
        const shift = Math.max(...after.slice(1).flatMap((f, k) => f.spots.flatMap((at, i) => at.map((x, j) => Math.abs(x - after[k].spots[i][j]) || 0))));
        expect.soft(shift, `${how}: along the ground in a frame, m`).toBeLessThan(SHIFT_M);
        before.forEach((h0, i) => {
          const who = `${how}, man ${i}: his head,`;
          expect.soft(Math.max(...after.map((f) => f.h[i])) - h0, `${who} m above where it was`).toBeLessThan(RISE_M);
          expect.soft(Math.abs(after[0].h[i] - h0), `${who} m from where it was, one frame on`).toBeLessThan(FIRST_FRAME_M);
          if (h0 > SITTING_M) expect.soft(after.find((f) => f.h[i] < h0 - 0.1)?.ms ?? Infinity, `${who} ms until it is 0.1 m down`).toBeLessThan(STARTED_MS);
          men++;
        });
      }
    }
    expect(men).toBeGreaterThan(0);
  }, 120_000);

  it('a man killed on his feet still has his own fall, and one on his knee is tipped over', async () => {
    // His clip is 2.4 s long and a tip half a second: the rifleman on his feet is still going down when the other lies.
    const t = await templateOf('inf_squad');
    const downBy = (kind: Kind): number => fall(t, kind, 0.3).after.find((f) => Math.max(...f.h) < 0.6)?.ms ?? Infinity;
    expect(downBy('standing')).toBeGreaterThan(1200);
    expect(downBy('kneeling')).toBeLessThan(900);
  });

  it('the same on High where no ragdoll takes him', async () => {
    // Rapier is never loaded in this file, which is what `high` has past its limit of moving bodies: the clip death.
    const { before, after, ragdoll } = fall(await templateOf('inf_medic_squad'), 'kneeling', 0.3, QUALITY_PRESETS.high);
    expect(ragdoll).toBe(false);
    before.forEach((h0, i) => expect(Math.max(...after.map((f) => f.h[i])) - h0).toBeLessThan(RISE_M));
  });
});
