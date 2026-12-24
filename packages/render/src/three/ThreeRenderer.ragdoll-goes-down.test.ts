/**
 * GH-3132: a man killed on High or Medium GOES DOWN, at once. Every soldier's rig, played through the real renderer (WebGLRenderer
 * stubbed, no GL) with the real Rapier, killed standing, walking, on one knee and pinned, and his head read off the drawn bones
 * frame by frame, blend and all.
 *
 * What held him up before (24 Dec, 23 rigs): his pose was thrown away at the kill, so a kneeling man stood up 0.35 m and a pinned
 * one 0.56 m; the physics took over 0.2 s late, from a standing pose; and a bullet's push had a lift that ate gravity's first 0.1 s.
 * The muscle tone was not it.
 *
 * The bounds are a body's own: dropped, a head is 4.9 cm down after 0.1 s and 44 cm after 0.3 s. No fall is faster than that.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BRACE_KNEELING, MED_CARRYING, Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { drawnFigureRoots } from './physics/ragdoll-rig';
import { loadRapier } from './physics/rapier';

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
  ragdollRoots: Map<THREE.Object3D, unknown>;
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

/** One death, drawn: each man's head in the frame before the kill, then in every frame of the 0.6 s after it. */
async function fall(t: MeshUnitTemplate, kind: Kind, bearing: number): Promise<{ before: number[]; after: { ms: number; h: number[] }[]; ragdoll: boolean }> {
  const sim = new Sim({ seed: 7, width: 20, height: 20, capacity: 4 });
  const ti = sim.addUnitType(kind === 'carrying' ? { ...SQUAD, rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 } } : SQUAD);
  const victim = sim.spawn(ti, 0, fx.from(10.5), fx.from(10.5));
  const killer = sim.spawn(ti, 1, fx.from(10.5 + 4 * Math.cos(bearing)), fx.from(10.5 + 4 * Math.sin(bearing)));
  const r = new ThreeRenderer(sim, makeOpts(QUALITY_PRESETS.high));
  const p = r as unknown as Priv;
  p.meshUnitTemplates.set(SQUAD.id, [t]);
  p.cssWidth = 1400;
  p.cssHeight = 900;
  r.camera.x = 10.5;
  r.camera.y = 10.5;
  // The loader's promise has resolved; let the system's `then` run.
  await new Promise((res) => setTimeout(res, 0));
  r.snapshot();
  r.snapshot();
  r.frame(1, 16);
  if (kind === 'walking') sim.queueCommand({ kind: 'move', ids: [victim], x: fx.from(16.5), y: fx.from(14.5) });
  const st = sim.state;
  let root: THREE.Object3D | undefined;
  let before: number[] = [];
  const after: { ms: number; h: number[] }[] = [];
  for (let k = 0; k < KILL_TICK + 12; k++) {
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
      after.push({ ms: (k - KILL_TICK + j / FRAMES) * 50, h: heads(root) });
    }
  }
  const ragdoll = root !== undefined && p.ragdollRoots.has(root);
  r.dispose();
  return { before, after, ragdoll };
}

beforeAll(async () => {
  await loadRapier();
}, 60_000);

/** Not a rise anyone sees: the worst read is 10 mm for two frames, a medic killed in the middle of his recoil (24 Dec), and 3 mm for
 *  a man who was not firing. A kneeling man who stood up was 350, a man leaning under fire 46. A blast's push does lift; none is here. */
const RISE_M = 0.015;
/** Lower than he was killed, by at least this: 0.1 s and 0.3 s after the kill. Worst read: 24 mm and 130 mm (a crew already low). */
const DOWN_100_M = 0.018;
const DOWN_300_M = 0.1;
/** How far under a dropped stone's height a head may be: the trunk swings it down as he folds. Worst read 131 mm, a pinned man of the ATGM Cell, who folds
 *  over his thighs now that a hip bends as far as one does (GH-3169; 60 before). */
const PAST_FREE_FALL_M = 0.15;
/** GH-3153: and a walking man trips over the feet the ground stops: he turns about them, and his head goes down faster than it would drop,
 *  late in the fall: a stiff man tripped at this test's 3.6 m/s is 0.50 m ahead of the stone after 0.4 s. So for him the bound above holds for the
 *  first 0.3 s and this one after it: the worst read, 0.215 m (the Officer of Infantry, GH-3169; 0.125 before), and a margin. */
const PAST_TRIPPED_M = 0.25;
/** But a man already leaning into his huddle topples head first, and the top of a toppling body falls at up to 1.5 g: a Grenadier's
 *  head is 1.05 m down at 0.4 s, 26 cm under the stone, and 1.5 g gives 1.18. What a stale clip did was 0.5 m in the first 0.1 s. */
const TOPPLE = 1.5;
/**
 * The one man drawn sitting. The rebuilt Anti-Tank Team's gunner kneels to fire sat on the ground behind the launcher, his pelvis
 * on it and his head at 0.7 m where a kneeling man's is over 1 m. He has no height to lose at once: killed from one side he is 3 cm
 * down at 0.3 s and 11 cm at 0.6 s, from the others 13 to 23 cm at 0.3 s, and all come to rest with the head at 16 to 26 cm. A harder
 * tip of his trunk was tried and made him slower under fire. So he is asked to be down by 0.6 s, and to rise no more than anyone.
 * Once his clips no longer seat him (a head at `SEATED_HEAD_M` or higher), the check below fails and this goes.
 */
const SEATED = { team: 'at_team', man: 0, kinds: /kneel/ };
const SEATED_HEAD_M = 0.85;
const DOWN_600_SEATED_M = 0.1;

describe('a killed man goes down at once (GH-3132)', () => {
  it.each(TEAMS)('%s', async (team) => {
    const t = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
    let men = 0;
    for (const kind of KINDS) {
      // A Sniper Team lies down in everything but its walk, and a man already down is no ragdoll.
      if (team === 'sniper_team' && kind !== 'walking') continue;
      if (kind === 'carrying' && team !== 'inf_medic_squad') continue;
      for (const bearing of KINDS.indexOf(kind) < 4 ? [0.3, 0.3 + Math.PI] : [0.3]) {
        const { before, after, ragdoll } = await fall(t, kind, bearing);
        expect(ragdoll, `${kind}: a ragdoll took him`).toBe(true);
        expect(before.length, `${kind}: men drawn`).toBeGreaterThan(0);
        const at = (ms: number): number[] => after.find((f) => Math.abs(f.ms - ms) < 1)!.h;
        before.forEach((h0, i) => {
          const who = `${kind}, man ${i}, killed from ${bearing.toFixed(1)}: his head,`;
          expect.soft(Math.max(...after.map((f) => f.h[i])) - h0, `${who} m above where it was`).toBeLessThan(RISE_M);
          if (team === SEATED.team && i === SEATED.man && SEATED.kinds.test(kind)) {
            expect.soft(h0, `${who} drawn height, m: no longer seated, drop SEATED`).toBeLessThan(SEATED_HEAD_M);
            expect.soft(h0 - at(600)[i], `${who} m down after 0.6 s`).toBeGreaterThan(DOWN_600_SEATED_M);
          } else {
            expect.soft(h0 - at(100)[i], `${who} m down after 0.1 s`).toBeGreaterThan(DOWN_100_M);
            expect.soft(h0 - at(300)[i], `${who} m down after 0.3 s`).toBeGreaterThan(DOWN_300_M);
          }
          const ahead = (from: number, to: number): number =>
            Math.max(...after.filter((f) => f.ms > from && f.ms <= to).map((f) => h0 - f.h[i] - (kind === 'just pinned' ? TOPPLE : 1) * 4.905 * (f.ms / 1000) ** 2));
          expect.soft(ahead(0, 301), `${who} m ahead of a dropped stone in the first 0.3 s`).toBeLessThan(PAST_FREE_FALL_M);
          expect.soft(ahead(301, Infinity), `${who} m ahead of a dropped stone after that`).toBeLessThan(kind === 'walking' ? PAST_TRIPPED_M : PAST_FREE_FALL_M);
          men++;
        });
      }
    }
    expect(men).toBeGreaterThanOrEqual(2);
  }, 120_000);
});
