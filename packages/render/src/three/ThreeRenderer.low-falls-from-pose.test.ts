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
import { takeDrawnPose } from './units/drawn-pose';
import { beginMeshDeath, stepMeshDeath } from './units/mesh-death';
import { parseGlbHeadless } from './units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { drawnFigureRoots } from './physics/ragdoll-rig';
import { isSilhouette } from './units/silhouette';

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
  meshDying: { phase: string }[];
  cssWidth: number;
  cssHeight: number;
}

/**
 * Where each part of a man is, in its bone's space: the middle of its vertices, and of a forearm, a shin, a hand or a foot the middle of the
 * far end; of a weapon its furthest point. Not the bones: the Charge Squad's men are built leaning on bones that stand upright, 0.4 m from their own heads.
 */
const PARTS = new Map<string, THREE.Vector3>();
function readParts(t: MeshUnitTemplate): void {
  const all = new Map<string, THREE.Vector3[]>();
  t.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const index = mesh.geometry.getAttribute('skinIndex');
    for (let i = 0; i < index.count; i++) {
      const b = heaviest(mesh, i);
      const name = mesh.skeleton.bones[b].name;
      if (!all.has(name)) all.set(name, []);
      all.get(name)?.push(new THREE.Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), i).applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[b]));
    }
  });
  PARTS.clear();
  for (const [name, of] of all) {
    of.sort((a, b) => a.y - b.y);
    const some = /_(forearm|shin|hand|foot)_/.test(name) ? of.slice(-Math.ceil(of.length / 5)) : of;
    const middle = some.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(some.length);
    PARTS.set(name, /_weapon$/.test(name) ? of.reduce((a, b) => (b.distanceTo(middle) > a.distanceTo(middle) ? b : a)).clone() : middle);
  }
}
function heaviest(mesh: THREE.SkinnedMesh, i: number): number {
  const [index, weight] = [mesh.geometry.getAttribute('skinIndex'), mesh.geometry.getAttribute('skinWeight')];
  let c = 0;
  for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, c)) c = k;
  return index.getComponent(i, c);
}
const placeOf = (o: THREE.Object3D): THREE.Vector3 => (PARTS.get(o.name)?.clone() ?? new THREE.Vector3()).applyMatrix4(o.matrixWorld).multiplyScalar(3);

/** How high each man `root` draws has his head, metres (a neck, where a rig has no head bone). */
function heads(root: THREE.Object3D): number[] {
  return drawnFigureRoots(root).map((f) => {
    let top = -Infinity;
    f.traverse((o) => {
      if (/_(head|neck)$/.test(o.name)) top = Math.max(top, placeOf(o).y);
    });
    return top;
  });
}

/** The lowest part of any man drawn, metres. A bone nothing hangs from is no part of him: an officer's own arms are drawn with his trunk. */
function lowest(root: THREE.Object3D): number {
  let low = Infinity;
  for (const f of drawnFigureRoots(root)) {
    f.traverse((o) => {
      if (PARTS.has(o.name) && /_(pelvis|spine|head|thigh|shin|foot|forearm|hand)(_[LRfr])?$/.test(o.name)) low = Math.min(low, placeOf(o).y);
    });
  }
  return low;
}

/** Every man's head, hands, feet and weapon, metres. The far end of a forearm or a shin with nothing below it. */
function ends(root: THREE.Object3D): Map<string, THREE.Vector3> {
  const out = new Map<string, THREE.Vector3>();
  for (const f of drawnFigureRoots(root)) {
    f.traverse((o) => {
      const part = /_(head|hand|foot|forearm|shin|weapon)(_[LRfr])?$/.exec(o.name)?.[1];
      if (!part || ((part === 'forearm' || part === 'shin') && o.children.some((c) => /_(hand|foot)(_[LR])?$/.test(c.name)))) return;
      out.set(o.name, placeOf(o));
    });
  }
  return out;
}

/** Where every vertex of a man lies, by the bone it hangs from, metres: the lowest and the highest. Nothing else sees a rifle in the air, or a man
 *  built leaning, whose bones lie flat while he does not. */
function lying(root: THREE.Object3D): Map<string, { low: number; high: number }> {
  const out = new Map<string, { low: number; high: number }>();
  const v = new THREE.Vector3();
  const drawn = new Set<THREE.Object3D>();
  for (const f of drawnFigureRoots(root)) f.traverse((o) => drawn.add(o));
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || isSilhouette(mesh)) return;
    for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
      const bone = mesh.skeleton.bones[heaviest(mesh, i)];
      if (!drawn.has(bone)) continue;
      const y = mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y * 3;
      const at = out.get(bone.name) ?? { low: Infinity, high: -Infinity };
      out.set(bone.name, { low: Math.min(at.low, y), high: Math.max(at.high, y) });
    }
  });
  return out;
}

/** How far each limb's flesh is from the flesh of the part it hangs from, metres: its fourth nearest vertex. */
function gaps(root: THREE.Object3D): Map<string, number> {
  const parts = new Map<string, THREE.Vector3[]>();
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || isSilhouette(mesh)) return;
    for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
      const { name } = mesh.skeleton.bones[heaviest(mesh, i)];
      if (!/_(pelvis|spine|(thigh|shin|upperarm|forearm)_.)$/.test(name)) continue;
      parts.set(name, [...(parts.get(name) ?? []), mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).clone().multiplyScalar(3)]);
    }
  });
  const out = new Map<string, number>();
  for (const [name, limb] of parts) {
    const on = parts.get(name.replace(/thigh_.$/, 'pelvis').replace('shin_', 'thigh_').replace(/upperarm_.$/, 'spine').replace('forearm_', 'upperarm_'));
    if (!on || /_(pelvis|spine)$/.test(name)) continue;
    const near = limb.map((p) => Math.min(...on.map((q) => q.distanceTo(p)))).sort((a, b) => a - b);
    out.set(name, near[Math.min(3, near.length - 1)]);
  }
  return out;
}

/**
 * How long each man lies, metres: along the line of his trunk, from the top of his head to the middle between his two feet; or how tall he
 * is, standing as the file has him built. Not from his head to his further foot, whichever way that is: a man curled up in a ball reads 0.75
 * of his height by that, for his feet are out in front of him.
 */
function lengths(root: THREE.Object3D, upright = false): Map<string, number> {
  const men = drawnFigureRoots(root).map((f) => {
    const of = new Map<THREE.Object3D, THREE.Vector3[]>();
    const spots = [new THREE.Vector3(), new THREE.Vector3()];
    f.traverse((o) => {
      if (/_(head|shin|foot)(_[LRfr])?$/.test(o.name) && !o.children.some((c) => /_foot(_[LR])?$/.test(c.name))) of.set(o, []);
      if (/_(pelvis|head)$/.test(o.name)) spots[/_head$/.test(o.name) ? 1 : 0] = placeOf(o);
    });
    return { who: f.name, of, along: upright ? new THREE.Vector3(0, 1, 0) : spots[1].sub(spots[0]).setY(0).normalize() };
  });
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || isSilhouette(mesh)) return;
    for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
      const bone = mesh.skeleton.bones[heaviest(mesh, i)];
      const at = men.map((m) => m.of.get(bone)).find((of) => of !== undefined);
      if (at) at.push(mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).multiplyScalar(3));
    }
  });
  return new Map(men.map(({ who, of, along }) => {
    const [head, feet] = [[] as number[], [] as number[]];
    for (const [bone, at] of of) if (at.length > 0) (/_head$/.test(bone.name) ? head : feet).push((/_head$/.test(bone.name) ? Math.max : Math.min)(...at.map((p) => p.dot(along))));
    return [who, head[0] - feet.reduce((a, b) => a + b, 0) / feet.length] as const;
  }));
}

/** For each hand, foot and head, or for each weapon: how far it goes in each frame, metres. */
const movesOf = (after: Fall['after'], guns = false): number[][] =>
  [...after[0].ends.keys()].filter((end) => /_weapon$/.test(end) === guns).map((end) => after.slice(1).map((f, k) => (f.ends.get(end) as THREE.Vector3).distanceTo(after[k].ends.get(end) as THREE.Vector3)));

/** Each man's head and hips over the ground, metres: x, z, x, z. */
function spots(root: THREE.Object3D): number[][] {
  return drawnFigureRoots(root).map((f) => {
    const at = [NaN, NaN, NaN, NaN];
    f.traverse((o) => {
      const { x, z } = placeOf(o);
      if (/_head$/.test(o.name)) at.splice(0, 2, x, z);
      if (/_pelvis$/.test(o.name)) at.splice(2, 2, x, z);
    });
    return at;
  });
}

interface Fall {
  readonly before: number[];
  /** To the end: he is the body that lies there. */
  readonly after: { readonly ms: number; readonly h: number[]; readonly low: number; readonly spots: number[][]; readonly ends: Map<string, THREE.Vector3> }[];
  readonly ragdoll: boolean;
  /** How many wrecks the renderer kept. */
  readonly wrecks: number;
  /** Tipped over, and not given a fall clip of his own. */
  readonly tipped: boolean;
  readonly lies: Map<string, { low: number; high: number }>;
  /** How long each man lies there, metres (`lengths`). */
  readonly long: Map<string, number>;
  /** Bones of the kept body whose place is not a number. */
  readonly nowhere: string[];
  /** Which way the thing that is no man's (the Mortar Team's tube) points, at the kill and at the end; empty where there is none. */
  readonly prop: number[][];
}

/** Two of a prop's axes in the world, and its place: nine numbers, which is all of it but its size. */
function propOf(root: THREE.Object3D): number[] {
  const e = root.getObjectByName('prop')?.matrixWorld.elements;
  return e ? [0, 1, 2, 4, 5, 6, 12, 13, 14].map((i) => e[i]) : [];
}

interface Way {
  readonly quality?: RenderQuality;
  /** Men still up; every man of the file unless said. */
  readonly up?: number;
  /** Killed as an odd id, which takes the file's other fall, and turned to face another way. */
  readonly odd?: boolean;
}

/** One death, drawn: each man's head in the frame before the kill, then in every frame until he lies there. */
function fall(t: MeshUnitTemplate, kind: Kind, bearing: number, { quality = QUALITY_PRESETS.low, up, odd }: Way = {}): Fall {
  const sim = new Sim({ seed: 7, width: 20, height: 20, capacity: 4 });
  const squad: UnitTypeJson = up === undefined ? SQUAD : { ...SQUAD, hull: { ...SQUAD.hull, figures: 3 } };
  const ti = sim.addUnitType(kind === 'carrying' ? { ...SQUAD, rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 } } : squad);
  if (odd) sim.spawn(ti, 0, fx.from(2.5), fx.from(2.5));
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
  if (odd) st.facing[victim] = fx.from(0.3);
  if (up !== undefined) st.figuresUp[victim] = up;
  let prop: number[] = [];
  let root: THREE.Object3D | undefined;
  let before: number[] = [];
  let tipped = false;
  const after: { ms: number; h: number[]; low: number; spots: number[][]; ends: Map<string, THREE.Vector3> }[] = [];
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
      prop = propOf(root);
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
      tipped ||= p.meshDying.some((d) => d.phase === 'toppling');
      root.updateMatrixWorld(true);
      const h = heads(root);
      if (h.length === before.length) after.push({ ms: (k - KILL_TICK + j / FRAMES) * 50, h, low: lowest(root), spots: spots(root), ends: ends(root) });
    }
  }
  const ragdoll = root !== undefined && p.ragdollRoots.has(root);
  const wrecks = p.meshWrecks.length;
  const nowhere: string[] = [];
  root?.updateMatrixWorld(true);
  root?.traverse((o) => {
    if ((o as THREE.Bone).isBone && !o.matrixWorld.elements.every(Number.isFinite)) nowhere.push(o.name);
  });
  const lies = root ? lying(root) : new Map<string, { low: number; high: number }>();
  const long = root ? lengths(root) : new Map<string, number>();
  const end = root && prop.length > 0 ? propOf(root) : [];
  r.dispose();
  return { before, after, ragdoll, wrecks, tipped, lies, long, nowhere, prop: [prop, end] };
}

/** His head, over where it was. A kneeling man who stood up was 0.45 m, a man at his missile 0.85. Worst read 0.11, a mortar man
 *  bent over his tube, lifted as his legs come under him. */
const RISE_M = 0.13;
/** The frame after the kill he is where he was. Worst read 5 mm. */
const FIRST_FRAME_M = 0.03;
/** His lowest joint under the ground on the way. Worst read 0.03, in a clip; it was 0.23. */
const UNDER_M = 0.06;
/** Along the ground in one frame: he lies where he fell and the way he fell. Worst read 0.23, a head. */
const SHIFT_M = 0.3;
/** He has begun to fall: 0.1 m down, for a man whose head is over a sitting man's. Worst read 1.0 s, a Grenadier killed standing,
 *  whose clip has him stagger. */
const STARTED_MS = 1100;
const SITTING_M = 0.8;
/** And no faster than a dropped stone, but for the end of a tip: the top of a toppling body lands faster. A straight man tipped in half a
 *  second is 0.29 ahead by the tip alone, and a sniper under his hood, 0.2 m taller, 0.41. Timed to where a clip had him at the kill, and not to where it had got to, a Grenadier was 0.64. */
const PAST_FREE_FALL_M = 0.45;
/** His hands, his feet and his head: how much further any of them goes in a frame than in the frame before, metres. In the frame his wreck
 *  took over, a hand or a foot went 0.5 to 1.2 m, and lifted only as his head reached the ground, all of him hopped 0.15. Worst read 0.07. */
const JUMP_M = 0.1;
/** And how far in any frame, at 60 a second. A foot at the end of a plain tip goes 0.17. Worst read 0.24, a Charge Squad man uncurling. */
const MOVE_M = 0.25;
/** And the end of a rifle. It turned right round in 0.15 s, 0.63 m in a frame. Worst read 0.35, in a fall clip that swings it there itself. */
const GUN_M = 0.4;
/** Down, the highest of his hands, his feet and his head: a man on his side has one up. */
const FLAT_M = 0.6;
/**
 * And every vertex of him and of what he held, at rest: how far under the ground, and how high his head and his weapon are, metres. A rifle
 * left where he aimed it stood 1.09 m up or 0.80 m under, and a Charge Squad man's head was 0.83 up or 0.58 under. Worst read 0.17, and 0.50
 * and 0.49. His trunk has his pack on it, and he lies on that: a Medic's is 0.38 m deep, and the Digger's pick is a part of his back.
 */
const SUNK_M = 0.2;
const PACK_M = 0.42;
const PICK_M = 0.55;
const HEAD_UP_M = 0.55;
const WEAPON_UP_M = 0.55;
/** How far from level he lies, his head over his hips, metres. Worst read 0.12; a mortar man on his side with his trunk left bent, 0.20. */
const SLOPE_M = 0.15;
/** How long he lies, as a share of his standing height (`lengths`): a man curled up as he was killed looks alive. Worst read 0.87; it was 0.61. */
const LONG = 0.8;
/** And the lowest point of a foot or a shin: the leg on top falls to the ground too. Worst read 0.34; a Medic's stayed up at 0.43. */
const FOOT_UP_M = 0.38;
/** How far a limb's flesh is from the part it hangs from. Alive a Charge Squad man's knee reads 0.11. Worst read 0.16; turned at the bone and not at the
 *  joint, his forearm lay 0.37 from his arm. */
const APART_M = 0.22;
/** And how far a sniper's hood is under the ground. */
const HOOD_M = 0.15;

const templateOf = async (team: string): Promise<MeshUnitTemplate> => {
  const t = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
  readParts(t);
  return t;
};

describe('a man killed with no ragdoll falls from the pose he was drawn in (GH-3170)', () => {
  it.each(TEAMS)('%s', async (team) => {
    const t = await templateOf(team);
    const built = instantiateMeshUnit(t, team).root;
    built.updateMatrixWorld(true);
    const tall = lengths(built, true);
    let men = 0;
    let laid = 0;
    for (const kind of KINDS) {
      if (kind === 'carrying' && team !== 'inf_medic_squad') continue;
      for (const bearing of KINDS.indexOf(kind) < 4 ? [0.3, 0.3 + Math.PI] : [0.3]) {
        const { before, after, ragdoll, wrecks, tipped, lies, long } = fall(t, kind, bearing, { odd: bearing > 1 });
        const how = `${kind}, killed from ${bearing.toFixed(1)}`;
        expect(ragdoll, how).toBe(false);
        expect(wrecks, `${how}: his wreck`).toBe(1);
        // A man already down goes straight to it.
        if (after.length === 0) continue;
        expect.soft(Math.min(...after.map((f) => f.low)), `${how}: his lowest joint, m`).toBeGreaterThan(-UNDER_M);
        const shift = Math.max(...after.slice(1).flatMap((f, k) => f.spots.flatMap((at, i) => at.map((x, j) => Math.abs(x - after[k].spots[i][j]) || 0))));
        expect.soft(shift, `${how}: along the ground in a frame, m`).toBeLessThan(SHIFT_M);
        // All the way down and after: the frame in which he is done falling is one of these.
        expect.soft(after.length, `${how}: frames with every man of them drawn`).toBeGreaterThan(90);
        const moves = movesOf(after);
        expect.soft(moves.length, `${how}: hands, feet and heads`).toBeGreaterThanOrEqual(5 * before.length);
        expect.soft(Math.max(...moves.flat()), `${how}: a hand, a foot or his head in a frame, m`).toBeLessThan(MOVE_M);
        expect.soft(Math.max(...moves.flatMap((m) => m.slice(1).map((x, k) => x - m[k]))), `${how}: ...and more than in the frame before, m`).toBeLessThan(JUMP_M);
        expect.soft(Math.max(0, ...movesOf(after, true).flat()), `${how}: the end of a weapon in a frame, m`).toBeLessThan(GUN_M);
        expect.soft(Math.max(...[...after[after.length - 1].ends].map(([end, p]) => (/_weapon$/.test(end) ? 0 : p.y))), `${how}: how high he lies, m`).toBeLessThan(FLAT_M);
        for (const [part, { low, high }] of tipped ? lies : []) {
          const deep = !/_spine$/.test(part) ? SUNK_M : team === 'digger_crew' ? PICK_M : PACK_M;
          expect.soft(low, `${how}: the lowest of ${part}, m`).toBeGreaterThan(-deep);
          if (/_(foot|shin)_/.test(part)) expect.soft(low, `${how}: the lowest of ${part}, m`).toBeLessThan(FOOT_UP_M);
          if (/_head$/.test(part)) expect.soft(high, `${how}: the top of ${part}, m`).toBeLessThan(HEAD_UP_M);
          // A round he has not picked up yet is drawn at no size.
          if (/_(weapon|shield|round)$/.test(part) && high - low > 0.01) expect.soft(high, `${how}: the top of ${part}, m`).toBeLessThan(WEAPON_UP_M);
        }
        // And level: the middle of his head no higher or lower than his hips by much.
        for (const [part, hips] of tipped ? lies : []) {
          const head = part.endsWith('_pelvis') ? lies.get(part.replace('_pelvis', '_head')) : undefined;
          if (head) expect.soft(Math.abs(head.low + head.high - hips.low - hips.high) / 2, `${how}: his head over ${part}, m`).toBeLessThan(SLOPE_M);
        }
        if (tipped) {
          expect(long.size, `${how}: men lying`).toBe(before.length);
          for (const [who, m] of long) expect.soft(m / (tall.get(who) ?? NaN), `${how}: how long ${who} lies, of his height`).toBeGreaterThan(LONG);
          laid++;
        }
        before.forEach((h0, i) => {
          const who = `${how}, man ${i}: his head,`;
          expect.soft(Math.max(...after.map((f) => f.h[i])) - h0, `${who} m above where it was`).toBeLessThan(RISE_M);
          expect.soft(Math.abs(after[0].h[i] - h0), `${who} m from where it was, one frame on`).toBeLessThan(FIRST_FRAME_M);
          expect.soft(Math.max(...after.map((f) => h0 - f.h[i] - 4.905 * (f.ms / 1000) ** 2)), `${who} m ahead of a dropped stone`).toBeLessThan(PAST_FREE_FALL_M);
          if (h0 > SITTING_M) expect.soft(after.find((f) => f.h[i] < h0 - 0.1)?.ms ?? Infinity, `${who} ms until it is 0.1 m down`).toBeLessThan(STARTED_MS);
          men++;
        });
      }
    }
    expect(men).toBeGreaterThan(0);
    expect(laid, 'deaths tipped over').toBeGreaterThan(0);
  }, 120_000);

  it("a sniper's hood stays over the ground, wherever he is shot from", async () => {
    // Held by the middle of his head alone, it went 0.22 m under in half of these.
    const t = await templateOf('sniper_team');
    for (let k = 0; k < 8; k++) {
      const { tipped, lies } = fall(t, 'walking', (k * Math.PI) / 4 + 0.1, { odd: k % 2 === 1 });
      expect(tipped).toBe(true);
      const hoods = [...lies].filter(([part]) => /_(head|neck)$/.test(part)).map(([, at]) => at.low);
      expect(hoods.length).toBeGreaterThan(1);
      expect.soft(Math.min(...hoods), `shot from side ${k}`).toBeGreaterThan(-HOOD_M);
    }
  });

  it('nobody comes to rest in the air, or comes apart at a joint', async () => {
    // At some moments of his clip a Charge Squad man, whose hips are well off their joint, was led 0.14 m too high, and nothing lets a man down.
    const t = await templateOf('charge_squad');
    const env = { scene: new THREE.Scene(), elevation: null, width: 20, height: 20, isExplored: () => true };
    for (let k = 0; k < 24; k++) {
      const entity = instantiateMeshUnit(t, 'charge_squad');
      entity.actions.get('idle')?.play();
      entity.mixer.update(0.1 * k);
      entity.root.updateMatrixWorld(true);
      const dying = beginMeshDeath(entity, k % 4, { x: k % 3 ? 4 : -4, y: 0 }, takeDrawnPose(entity.root));
      expect(dying.phase).toBe('toppling');
      for (let f = 0; f < 60; f++) if (typeof stepMeshDeath(dying, 1 / 60, env) === 'object') break;
      entity.root.updateMatrixWorld(true);
      const lies = [...lying(entity.root)];
      for (const man of ['chg0_', 'chg1_']) {
        const low = Math.min(...lies.filter(([part]) => part.startsWith(man)).map(([, at]) => at.low));
        expect(low, `${man} at ${(0.1 * k).toFixed(1)} s: his lowest, m`).toBeLessThan(0.05);
      }
      const apart = gaps(entity.root);
      expect(apart.size, 'limbs').toBe(16);
      for (const [limb, m] of apart) expect.soft(m, `${limb} at ${(0.1 * k).toFixed(1)} s: off the part it hangs from, m`).toBeLessThan(APART_M);
    }
  });

  it('a man killed on his feet still has his own fall, and one on his knee is tipped over', async () => {
    // His clip is 2.4 s long and a tip half a second: the rifleman on his feet is still going down when the other lies.
    const t = await templateOf('inf_squad');
    const downBy = (kind: Kind): number => fall(t, kind, 0.3).after.find((f) => Math.max(...f.h) < 0.6)?.ms ?? Infinity;
    expect(downBy('standing')).toBeGreaterThan(1200);
    expect(downBy('kneeling')).toBeLessThan(900);
  });

  it('a squad down to one man falls as he was, and the men it had lost stay where a number can say', async () => {
    // Every file with a fall of its own: the man and his corpse are one skeleton there, and the corpse is moved to where he landed.
    for (const team of ['inf_squad', 'inf_grenadier', 'sarim_rifles', 'yahalom_squad', 'demo_squad']) {
      const { before, after, wrecks, nowhere } = fall(await templateOf(team), 'kneeling', 0.3, { up: 1 });
      expect(before.length, `${team}: men drawn`).toBe(1);
      expect(wrecks, `${team}: his wreck`).toBe(1);
      expect(Math.max(...after.map((f) => f.h[0])) - before[0], `${team}: his head, m above where it was`).toBeLessThan(RISE_M);
      expect(nowhere, `${team}: bones that are nowhere`).toEqual([]);
      expect(after.length, `${team}: frames he is drawn`).toBeGreaterThan(90);
      expect(Math.max(...movesOf(after).flat()), `${team}: a hand, a foot or his head in a frame, m`).toBeLessThan(MOVE_M);
    }
  }, 120_000);

  it("the Mortar Team's tube stands where it stood while its men are tipped over", async () => {
    for (const bearing of [0.3, 1.6]) {
      const [was, is] = fall(await templateOf('mortar_team'), 'kneeling', bearing).prop;
      expect(was.length).toBe(9);
      is.forEach((x, i) => expect(x, `killed from ${bearing}, number ${i}`).toBeCloseTo(was[i], 2));
    }
  });

  it('a launcher is gone when its crew is down, as the wreck clip has it', async () => {
    const [was, is] = fall(await templateOf('atgm_cell'), 'kneeling', 0.3).prop;
    expect(Math.hypot(...was.slice(0, 3))).toBeGreaterThan(0.1);
    expect(Math.hypot(...is.slice(0, 3))).toBe(0);
  });

  it('the same on High where no ragdoll takes him', async () => {
    // Rapier is never loaded in this file, which is what `high` has past its limit of moving bodies: the clip death.
    const { before, after, ragdoll } = fall(await templateOf('inf_medic_squad'), 'kneeling', 0.3, { quality: QUALITY_PRESETS.high });
    expect(ragdoll).toBe(false);
    before.forEach((h0, i) => expect(Math.max(...after.map((f) => f.h[i])) - h0).toBeLessThan(RISE_M));
  });
});
