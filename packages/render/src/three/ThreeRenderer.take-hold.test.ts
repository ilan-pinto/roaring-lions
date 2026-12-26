/**
 * GH-3158: two medics take hold of a fallen man where he lies and drag him from there, with no jump and no slide.
 *
 * Read on the shipped GLBs through the real snapshot and draw loop, with the real sim deciding the drag. The man is followed
 * by his own hips and neck whichever model draws him: his own full figure until they turn him over, the light body on the ground
 * from then on (GH-3152), and the same body in the medics' rig while they pull or carry him. The change from one to the next is
 * where a jump would hide.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BRACE_KNEELING, DRAG_HOLD_REACH_SQ, DRAG_KNEEL_TICKS, MED_CARRYING, MED_DRAGGING, MED_TO_WOUNDED, MED_TO_WOUNDED_ORDERED, MED_TREATING, Sim, fx, type Fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { KNEEL_S, type TakeHold } from './units/take-hold';
import { TAKE_REACH_TILES, TEND_PLACES } from './units/tend';
import { casualtyMeshes, CRAWLED_S, type LightBody } from './units/light-casualty';
import { isSilhouette } from './units/silhouette';
import { parseGlbHeadless } from './units/headless-gltf';
import { holdMeshTemplateOnGpu } from './units/mesh-geometry-hold';
import { keepOffGround, putBackClean } from './units/squad-rig';
import { backingsOfGeometry } from './array-release';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import type { SelectionRingBatch } from './units/selection-ring';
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
  meshUnitLoads: Map<string, unknown>;
  loadMeshUnit(id: string): Promise<void>;
  reloadHeldMeshUnits(): void;
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  takeHolds: Map<number, TakeHold>;
  lightBodies: Map<number, LightBody>;
  onBack: Set<number>;
  dressCasualties(loaded: string): void;
  beginTakeHold(medic: number, man: number, x: number, y: number, yaw: number): void;
  riseFrom(...a: unknown[]): unknown;
  updateMeshUnits(alpha: number, dtMs: number): void;
  teamRing: SelectionRingBatch;
  updateOverlays(alpha: number): void;
  farShadow: boolean;
  lostPlaces: number;
  rollOf(...a: unknown[]): unknown;
  tendedMan(w: number, x: number, y: number, alpha: number, within: number): unknown;
}

const QUIET: UnitTypeJson = {
  id: 'hl_inf',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 0, signature: 0.6 },
  weapons: [],
};
/** Sheds one man DOWN for a 100-hp hit. */
const BLEEDER: UnitTypeJson = {
  ...QUIET, id: 'hl_bleeder',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'wounded_kdf' } },
};
const WOUNDED: UnitTypeJson = {
  id: 'wounded_kdf', role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
const MEDIC: UnitTypeJson = {
  ...QUIET, id: 'inf_medic_squad', abilities: ['rescue'],
  hull: { hp: 2000, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 0.95 },
  rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};
/** As shipped, they are armed: a team that sees an enemy turns to him, whatever its hands are doing. */
const ARMED: UnitTypeJson = {
  ...MEDIC, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [{ id: 'c', type: 'small_arms', range_tiles: 6, effective_range_tiles: 5, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 60 }],
};
/** Goes down where he stands, on his own entity, for a 400-hp hit. */
const CIVILIAN: UnitTypeJson = {
  ...QUIET, id: 'civilians', role: 'support',
  hull: { hp: 400, armor: { front: 0, side: 0, rear: 0 }, figures: 1, wounds: { wound_chance: 1, bleed_s: 60, type: 'civilians', in_place: true } },
};
/** Reaches 8 tiles and does nothing when it hits, so the nearest safe tile is just past 8 tiles from him. */
const GUNNER: UnitTypeJson = {
  ...QUIET, id: 'hl_gun',
  weapons: [{ id: 'g', type: 'small_arms', range_tiles: 8, effective_range_tiles: 8, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 6 }],
};

/** A copy of each geometry, for the checks to read. */
const whole = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
const templates = new Map<string, readonly MeshUnitTemplate[]>();
beforeAll(async () => {
  for (const id of ['inf_medic_squad', 'wounded_kdf']) {
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${id}.glb`));
    const template = buildMeshUnitTemplate(gltf, 'kdf', `${id}.glb`, TEXTURED_INFANTRY_TYPES.has(id));
    templates.set(id, [template]);
    const hips = template.root.getObjectByName('med_a_casualty');
    if (hips) {
      const sk = template.casualty!.meshes[0].skeleton;
      const inv = sk.boneInverses[sk.bones.findIndex((b) => b.name === 'med_a_casualty')];
      REST = new THREE.Quaternion().setFromRotationMatrix(inv.clone().invert());
    }
    template.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) whole.set((o as THREE.Mesh).geometry, (o as THREE.Mesh).geometry.clone()); });
    // As in the game: once a team is on the graphics card its vertices are let go, and nothing drawn later may read them.
    for (const g of holdMeshTemplateOnGpu(template)) for (const b of backingsOfGeometry(g)) (b as unknown as { onUploadCallback(): void }).onUploadCallback();
  }
});

const FRAMES = 3;
/** The way his hips' bone lies in the file at rest (`beforeAll`). */
let REST = new THREE.Quaternion();

interface P { readonly x: number; readonly y: number; readonly z: number }
interface Frame {
  readonly t: number;
  readonly state: number;
  readonly phase: string;
  /** His own figure: drawn or not, its clip, the way his head points. */
  readonly man: { readonly shown: boolean; readonly clip: string | null; readonly x: number; readonly y: number; readonly yaw: number };
  /** Whether the medics' rig draws him, and everything that does: his full figure, the light body, their rig. */
  readonly inHands: boolean;
  readonly by: readonly ('full' | 'light' | 'hands')[];
  /** 1 on his back, -1 on his front. */
  readonly up: number;
  /** The man as drawn, whoever draws him, metres in the world. */
  readonly hips: P;
  readonly shoulders: P;
  readonly ringed: boolean;
  readonly aboard: boolean;
  /** Where the sim has the team, tiles, and how far off (metres) it is drawn. */
  readonly behind: number;
  readonly at: { readonly x: number; readonly y: number };
  readonly medic: { readonly x: number; readonly y: number; readonly yaw: number; readonly clip: string | null; readonly rate: number; /** How far into the drag clip, seconds. */ readonly dragAt: number };
  /** Each medic's hips in the world, and against the casualty: along (towards his head), side (his right), how far off
   *  facing him he is drawn (radians), and his clip. */
  readonly medics: readonly { readonly along: number; readonly side: number; readonly off: number; readonly twisted: boolean; readonly clip: string | null; readonly x: number; readonly z: number; readonly head: readonly [number, number, number]; readonly rifle: readonly [number, number, number]; readonly boots: number; /** The way he faces, three.js yaw. */ readonly yaw: number;
    /** While he is at the clip that turns the man over: from his nearer hand to him, both as drawn. */ readonly reach: number }[];
}

/** The lowest drawn point of a medic's boots and shins, world units: every vertex, skinned as the shader does. */
function lowest(root: THREE.Object3D, prefix: string): number {
  let low = Infinity;
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const sk = o as THREE.SkinnedMesh;
    const drawn = sk.geometry;
    const copy = whole.get(drawn);
    if (!sk.isSkinnedMesh || !copy) return;
    sk.geometry = copy;
    const bones = copy.getAttribute('skinIndex');
    const own = new Set(['foot_L', 'foot_R', 'shin_L', 'shin_R'].map((n) => sk.skeleton.bones.findIndex((b) => b.name === `${prefix}_${n}`)));
    for (let k = 0; k < bones.count; k++) if (own.has(bones.getX(k))) low = Math.min(low, sk.getVertexPosition(k, v).applyMatrix4(sk.matrixWorld).y);
    sk.geometry = drawn;
  });
  return low;
}

/** Every drawn point of `root`, metres in the world, `of` the bones given (all), and at least `out` metres along from the bone's own head. */
function points(root: THREE.Object3D, of: ((bone: string) => boolean) | null = null, out = 0): THREE.Vector3[] {
  const all: THREE.Vector3[] = [];
  const head = new THREE.Vector3();
  root.traverseVisible((o) => {
    const sk = o as THREE.SkinnedMesh;
    const copy = whole.get(sk.geometry);
    if (!sk.isSkinnedMesh || !copy) return;
    const drawn = sk.geometry;
    sk.geometry = copy;
    const bones = copy.getAttribute('skinIndex');
    for (let k = 0; k < bones.count; k++) {
      const bone = sk.skeleton.bones[bones.getX(k)];
      if (of && !of(bone.name)) continue;
      const v = sk.getVertexPosition(k, new THREE.Vector3()).applyMatrix4(sk.matrixWorld).multiplyScalar(3);
      if (out === 0 || v.distanceTo(bone.getWorldPosition(head).multiplyScalar(3)) > out) all.push(v);
    }
    sk.geometry = drawn;
  });
  return all;
}

/** From the nearer hand of the medic to the man, metres. */
function handToMan(team: THREE.Object3D, prefix: string, man: THREE.Object3D): number {
  const his = points(man);
  let near = Infinity;
  for (const h of points(team, (b) => b.startsWith(`${prefix}_forearm`), 0.25)) for (const v of his) near = Math.min(near, h.distanceTo(v));
  return near;
}

interface Scene {
  readonly man?: readonly [number, number];
  readonly medic: readonly [number, number];
  readonly ticks?: number;
  /** The way his head points, turns / 65536. */
  readonly facing?: number;
  readonly tweak?: (p: Privates) => void;
  readonly fallsLate?: boolean;
  /** The team has been down on its knee, where it is, for this many ticks when he falls, and the sim keeps it there. */
  readonly settled?: number;
  /** No enemy near: he is treated where he lies, and the scene plays from the tick that starts. */
  readonly quiet?: boolean;
  /** Before each tick after the first: its number, and who is who. */
  readonly during?: (tick: number, sim: Sim, medic: number, man: number, p: Privates) => void;
  /** After each frame, whoever still lives. */
  readonly seen?: (p: Privates, man: number, tick: number) => void;
  /** A wall at x = 8 from the north edge to y = 8: he takes hold from where he stands. */
  readonly wall?: boolean;
  /** How much of the walk up is kept, seconds. */
  readonly walk?: number;
  /** The player sends the medics to him. */
  readonly ordered?: boolean;
  /** The medics carry their carbines, and know of the enemy from this tick of the scene on. */
  readonly armedFrom?: number;
  /** The scene spoils one place on purpose. */
  readonly loses?: boolean;
  /** He is a civilian. No model of him is loaded, so the scene has no frames: read it through `seen`. */
  readonly civilian?: boolean;
}

/** The enemy is 7 tiles east of (9.5, 5.5), where the man lies unless the scene says; plays from the tick he is taken aboard,
 *  3 frames a tick, and keeps the last second (`walk`) before it. */
function play({ man: lies = [9.5, 5.5], medic: medicAt, ticks = 30, facing = 0x4000, tweak = () => {}, fallsLate: late = false, settled = 0, quiet = false, wall = false, ordered = false, armedFrom, civilian = false, walk = 1, loses = false, during = () => {}, seen = () => {} }: Scene): Frame[] {
  const fallsLate = late || settled > 0;
  const sim = new Sim({ seed: 0x3158_0001, width: 20, height: 12, capacity: 32 });
  if (wall) for (let y = 0; y <= 8; y++) sim.setBlocked(8, y, true);
  const types = new Map<string, number>();
  const put = (t: UnitTypeJson, side: number, x: number, y: number): number => {
    if (!types.has(t.id)) types.set(t.id, sim.addUnitType(t));
    return sim.spawn(types.get(t.id)!, side, fx.from(x), fx.from(y));
  };
  put(WOUNDED, 0, 0.5, 0.5);
  sim.debugKill(0);
  const enemy = put(quiet ? QUIET : GUNNER, 1, 16.5, 5.5);
  const squad = put(civilian ? CIVILIAN : BLEEDER, civilian ? 2 : 0, lies[0], lies[1]);
  const man = civilian ? squad : fallsLate ? sim.entityCount + 1 : sim.entityCount;
  const fall = (): void => {
    (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(civilian ? 400 : 100), enemy);
    sim.state.facing[man] = facing;
  };
  if (!fallsLate) fall();
  const medic = put(armedFrom === undefined ? MEDIC : ARMED, 0, medicAt[0], medicAt[1]);
  const contact = (sim as unknown as { contact: Int32Array }).contact;
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Privates;
  for (const [id, t] of templates) priv.meshUnitTemplates.set(id, t);
  priv.dressCasualties('inf_medic_squad');
  tweak(priv);
  const ringed: number[] = [];
  const push = priv.teamRing.push.bind(priv.teamRing);
  priv.teamRing.push = (at, sampleY, key) => {
    ringed.push(key ?? -1);
    return push(at, sampleY, key);
  };
  if (ordered) sim.queueCommand({ kind: 'rescue', ids: [medic], target: man });
  const out: Frame[] = [];
  let n = 0;
  let started = -1;
  const frame = (alpha: number): void => {
    priv.updateMeshUnits(alpha, 50 / FRAMES);
    ringed.length = 0;
    priv.updateOverlays(alpha);
    const m = priv.meshUnitEntities.get(man);
    const t = priv.meshUnitEntities.get(medic);
    seen(priv, man, n);
    if (!m || !t) return;
    t.root.updateMatrixWorld(true);
    m.root.updateMatrixWorld(true);
    const bone = (name: string, root: THREE.Object3D = t.root): THREE.Object3D => {
      let hit: THREE.Object3D | null = null;
      root.traverse((o) => { if (o.name === name) hit = o; });
      if (!hit) throw new Error(`no ${name}`);
      return hit;
    };
    const inHands = bone('med_a_casualty').scale.x > 0.5;
    const light = priv.lightBodies.get(man);
    const by: Frame['by'][number][] = [];
    if (m.root.visible && m.root.children.some((c) => c !== light?.root && c.visible)) by.push('full');
    if (m.root.visible && light?.root.visible) by.push('light');
    if (inHands) by.push('hands');
    const [body, hipBone, neckBone] = by[0] === 'full' ? [m.root, 'w0_pelvis', 'w0_neck'] : [by[0] === 'light' ? light!.root : t.root, 'med_a_casualty', 'med_a_casualty_nape'];
    const of = (name: string): P => {
      const v = bone(name, body).getWorldPosition(new THREE.Vector3()).multiplyScalar(3);
      return { x: v.x, y: v.y, z: v.z };
    };
    const hips = of(hipBone);
    // His bones rest as he lies on his back.
    const turn = by[0] === 'full' ? null : bone(hipBone, body).getWorldQuaternion(new THREE.Quaternion()).multiply(REST.clone().invert());
    const up = turn ? new THREE.Vector3(0, 1, 0).applyQuaternion(turn).y : -1;
    const yaw = inHands ? t.root.rotation.y : m.root.rotation.y;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const st = sim.state;
    const px = fx.toNumber(st.posX[medic]);
    const py = fx.toNumber(st.posY[medic]);
    out.push({
      t: (n + alpha) * 0.05,
      state: st.medState[medic],
      phase: priv.takeHolds.get(medic)?.phase ?? 'none',
      man: { shown: m.root.visible, clip: m.currentClip, x: m.root.position.x, y: m.root.position.z, yaw: m.root.rotation.y },
      inHands,
      by,
      up,
      hips,
      shoulders: of(neckBone),
      ringed: ringed.includes(man),
      aboard: st.carriedBy[man] >= 0,
      at: { x: px, y: py },
      behind: Math.hypot(t.root.position.x - px, t.root.position.z - py) * 3,
      medic: { x: t.root.position.x, y: t.root.position.z, yaw: t.root.rotation.y, clip: t.currentClip, rate: t.actions.get('drag')!.timeScale, dragAt: t.actions.get('drag')!.time },
      medics: t.squad!.figures.map((f) => {
        const hip = bone(`${f.index === 0 ? 'med_a' : 'med_b'}_spine`).getWorldPosition(new THREE.Vector3());
        const at = f.group!.localToWorld(f.slot.clone());
        const ahead = f.group!.localToWorld(f.slot.clone().setX(f.slot.x + 1)).sub(at);
        const head = bone(`${f.prefix}_head`).getWorldPosition(new THREE.Vector3());
        const rifle = bone(`${f.prefix}_weapon`).getWorldPosition(new THREE.Vector3());
        const dx = at.x * 3 - m.root.position.x * 3;
        const dz = at.z * 3 - m.root.position.z * 3;
        const side = dx * s + dz * c;
        // Facing him is facing his long axis from the side he is on.
        const toX = -Math.sign(side) * s;
        const toZ = -Math.sign(side) * c;
        return { along: dx * c - dz * s, side, off: Math.acos(Math.min(1, (ahead.x * toX + ahead.z * toZ) / Math.hypot(ahead.x, ahead.z))), twisted: f.turned, clip: t.squad!.asOne ? t.currentClip : f.player!.currentClip, x: hip.x * 3, z: hip.z * 3, head: [head.x * 3, head.y * 3, head.z * 3], rifle: [rifle.x * 3, rifle.y * 3, rifle.z * 3], boots: (lowest(t.root, f.prefix) - t.root.position.y) * 3, yaw: Math.atan2(-ahead.z, ahead.x), reach: !t.squad!.asOne && f.player!.currentClip === 'roll' ? handToMan(t.root, f.prefix, m.root) : Infinity };
      }),
    });
  };
  const tick = (): void => {
    contact[enemy] = armedFrom === undefined || (started >= 0 && n - started >= armedFrom) ? 65536 : 0; // side 0 knows him
    if (civilian) contact[man] = 65536;
    sim.tick();
    if (settled > 0) sim.state.brace[medic] = BRACE_KNEELING;
    renderer.snapshot();
    n++;
  };
  renderer.snapshot(); // he has lain there since before the medic reaches him
  for (let k = 0; k < settled; k++) { tick(); for (let j = 1; j <= FRAMES; j++) frame(j / FRAMES); }
  if (fallsLate) fall(); // ... or falls now, and is taken in the same tick
  frame(1);
  let guard = 0;
  const from = quiet ? MED_TREATING : MED_DRAGGING;
  while (sim.state.medState[medic] !== from) {
    if (guard++ > 400) throw new Error('no drag');
    tick();
    if (sim.state.medState[medic] !== from) for (let k = 1; k <= FRAMES; k++) frame(k / FRAMES);
  }
  const before = out.splice(0, out.length).slice(-walk * 20 * FRAMES);
  const t0 = n;
  started = n;
  for (let j = 0; j < ticks; j++) {
    if (j > 0) { during(j, sim, medic, man, priv); tick(); }
    for (let k = j === 0 ? 0 : 1; k <= FRAMES; k++) frame(k / FRAMES);
  }
  expect(priv.lostPlaces > 0).toBe(loses); // the last resort has nothing to do in any scene
  return [...before, ...out].map((f) => ({ ...f, t: f.t - t0 * 0.05 }));
}

const angle = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const gap = (a: Omit<P, 'y'>, b: Omit<P, 'y'>): number => Math.hypot(a.x - b.x, a.z - b.z);
/** How far a medic is from his kneeling place on the side he is on. */
const offPlace = (m: { readonly side: number; readonly along: number }): number => {
  const at = TEND_PLACES[m.side >= 0 ? 1 : -1];
  return Math.hypot(Math.abs(m.side) - at.out, m.along - at.along);
};

/** `up` of a man who has been turned 5 degrees off his front. */
const TURNED_5 = -Math.cos((5 * Math.PI) / 180);

/** What is wrong with a take-hold, by name. */
function faults(f: readonly Frame[]): string[] {
  const out = new Set<string>();
  const taken = f.filter((x) => x.t >= 0);
  const reach = taken.filter((x) => x.phase === 'reach');
  const lay = f.filter((x) => x.t < 0 && x.man.shown).at(-1) ?? taken[0];
  if (reach.length < 9) out.add('no take-hold');
  if (reach.some((x) => !x.man.shown || x.man.clip !== 'idleWounded')) out.add('not lying while they take hold');
  if (reach.length > 0 && reach.at(-1)!.up < 0.95) out.add('not on his back when they pull');
  // They turn him, so his hips go a hand's width to the side on the way.
  if (reach.some((x) => gap(x.hips, lay.hips) > 0.08 || angle(x.man.yaw, lay.man.yaw) > 0.01)) out.add('moved before they pull');
  if (f.some((x) => x.aboard && x.ringed)) out.add('his own ring while aboard');
  if (f.some((x) => x.by.length > 1)) out.add('drawn twice');
  if (f.some((x) => x.by.length < 1)) out.add('drawn nowhere');
  const hold = reach.at(-1);
  if (hold?.medics.some((m) => offPlace(m) > 0.2 || m.clip !== 'roll')) out.add('not at his sides when they pull');
  if (reach.some((x) => x.medics.some((m) => (m.clip === 'treat' || m.clip === 'roll' || m.clip?.startsWith('kneel')) && offPlace(m) > 0.35))) out.add('slides on his knees');
  const turning = reach.filter((x) => x.up > TURNED_5 && x.up < 0.5);
  if (turning.some((x) => x.medics.every((m) => m.reach > 0.06))) out.add('turns over by himself');
  else if (turning.some((x) => x.medics.some((m) => m.reach > 0.06))) out.add('one man turns him');
  if (f.some((x) => x.t < 0 && x.medics.some((m) => m.clip === 'roll' && offPlace(m) > 0.25))) out.add('bends down on the way');
  // On the walk up nobody runs on ahead and waits there: the furthest off the team's own position is when it takes hold, but for
  // the 0.18 s they are there before it (`TAKE_LEAD_S`), half a metre at the team's pace.
  const ahead = f.filter((x) => x.t < 0).map((x) => Math.max(...x.medics.map((m) => Math.hypot(m.x - x.at.x * 3, m.z - x.at.y * 3))));
  if (ahead.length > 0 && Math.max(...ahead) > ahead.at(-1)! + 0.15 + 0.51) out.add('ran on ahead of the team');
  // Their bodies go from one pose to the next: no head and no rifle is somewhere else a frame later.
  for (let k = 1; k < f.length; k++) f[k].medics.forEach((m, j) => {
    const was = f[k - 1].medics[j];
    const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (f[k].t < 0.02) return; // the walk up, and the tick he is taken in, are the squad's own business
    if (far(m.head, was.head) > 0.12) out.add('a head jumps');
    if (far(m.rifle, was.rifle) > 0.2) out.add('a rifle jumps');
  });
  if (f.some((x) => x.t >= 0 && x.medics.some((m) => m.boots < -0.015))) out.add('a boot is under the ground');
  if (taken.some((x) => x.medic.clip === 'drag' && x.medics.some((m) => m.twisted))) out.add('a chest is turned off the man they drag');
  if (reach.some((x) => x.t > 0.41)) out.add('still kneeling when the sim sets off');
  for (let k = 1; k < taken.length; k++) {
    // Not the frame the take-hold ends in: its last centimetres are walked at the clip's own pace.
    if (taken[k].medic.clip !== 'drag' || taken[k].phase !== taken[k - 1].phase) continue;
    const tilesS = Math.hypot(taken[k].medic.x - taken[k - 1].medic.x, taken[k].medic.y - taken[k - 1].medic.y) / (taken[k].t - taken[k - 1].t);
    if (tilesS > 0.475 * taken[k].medic.rate * 1.05 + 0.01) out.add('their feet slide');
  }
  for (let k = 1; k < f.length; k++) {
    const dt = Math.max(f[k].t - f[k - 1].t, 1 / 60); // the tick he is taken in is drawn from its very start
    const swap = f[k].by[0] !== f[k - 1].by[0];
    // The drag at its fastest is 2.1 m/s, and a swing adds to it. The change of model may shift him by 5 cm.
    if (gap(f[k].hips, f[k - 1].hips) > (swap ? 0.05 : 0) + 3 * dt) out.add(swap ? 'his hips jump at the change' : 'his hips jump');
    if (gap(f[k].shoulders, f[k - 1].shoulders) > (swap ? 0.05 : 0) + 3.5 * dt) out.add(swap ? 'his shoulders jump at the change' : 'his shoulders jump');
    if (Math.max(Math.abs(f[k].hips.y - f[k - 1].hips.y), Math.abs(f[k].shoulders.y - f[k - 1].shoulders.y)) > 0.05 + 2 * dt) out.add('he hops');
    if (taken.includes(f[k]) && f[k].medics.some((m, j) => gap(m, f[k - 1].medics[j]) > (f[k].inHands !== f[k - 1].inHands ? 0.12 : 6 * dt))) out.add(swap ? 'a medic jumps at the change' : 'a medic jumps');
  }
  // He lies up to 1.05 m from where the sim has him. The worst here are 1.23 m, 0.5 m until 1.8 s, and 2.4 s in all.
  if (taken.some((x) => x.t > 1.9 && x.behind > 0.5)) out.add('half a metre off too long');
  if (taken.some((x) => x.behind > 1.3)) out.add('drawn too far behind');
  if (taken.some((x) => x.t > 2.6 && x.phase !== 'none')) out.add('too long behind');
  if (taken.at(-1)!.phase !== 'none' || taken.at(-1)!.behind > 0.1) out.add('never caught up');
  return [...out].sort();
}

describe('two medics take hold of a fallen man and drag him (GH-3158)', () => {
  for (const [name, facing] of [['towards the enemy', 0], ['across', 0x4000], ['away', 0x8000], ['a little past away', 0x8800]] as const) {
    it(`he lies with his head ${name}: he keeps still until they pull, and nobody jumps`, () => {
      const f = play({ medic: [5.5, 5.5], ticks: 110, facing });
      expect(faults(f)).toEqual([]);
      expect(f.some((x) => x.phase === 'pull' && x.medic.clip === 'drag')).toBe(true);
    });
  }

  it('sent to him by the player, they walk up the same way', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 110, ordered: true });
    const states = new Set(f.filter((x) => x.t < 0).map((x) => x.state));
    expect(states.has(MED_TO_WOUNDED_ORDERED)).toBe(true); // it is the ordered walk that was drawn
    expect(states.has(MED_TO_WOUNDED)).toBe(false);
    expect(faults(f)).toEqual([]);
  });

  /** The last seconds before the sim takes hold: how near to each other the two come, when the second of them is down to him, and
   *  how fast the faster one goes, metres a second. */
  const passing = (tiles: number, deg: number, over: Partial<Scene>): { apart: number; down: number; top: number; end: Frame } => {
    const a = (deg * Math.PI) / 180;
    const man = over.man ?? [9.5, 5.5];
    const f = play({ ...over, medic: [man[0] + tiles * Math.cos(a), man[1] + tiles * Math.sin(a)], ticks: 9, walk: 4 });
    const walked = f.filter((x) => x.t < 0);
    expect(walked.length).toBeGreaterThan(40);
    return {
      apart: Math.min(...walked.map((x) => gap(x.medics[0], x.medics[1]))),
      down: Math.max(...[0, 1].map((j) => f.find((x) => x.t > -1.5 && x.medics[j].clip === 'roll')?.t ?? Infinity)),
      top: Math.max(...walked.flatMap((x, k) => (k === 0 || x.t < -1.5 ? [] : [0, 1].map((j) => gap(x.medics[j], walked[k - 1].medics[j]) / (x.t - walked[k - 1].t))))),
      end: f.filter((x) => x.phase === 'reach').at(-1)!,
    };
  };

  it('from any side, however he lies, they change places on the walk up without going through each other', () => {
    // Two men with their packs are half a metre wide. Without the rule 292 of 1200 such walks bring them nearer than that, the worst to
    // 1 cm; with it the worst is 44 cm. From near by one of them runs, and is behind all the same.
    const scenes: [number, number, Partial<Scene>][] = [
      [2.291, 4.64, { man: [9.8, 5.6], facing: 0 }], [6, 37.5, { facing: 0 }], [1.8, 7.5, { facing: 0x4000 }], [1.8, 0, { facing: 0x4000 }],
      [1.2, 180, { facing: 0x4000 }], [2.6, 97.5, { facing: 0x1500 }], [1.2, 120, { facing: 0x1500 }], [1.2, 120, { facing: 0x8000 }]];
    for (const tiles of [2.6, 4]) for (let deg = 0; deg < 360; deg += 30) scenes.push([tiles, deg, { facing: 0 }]);
    for (const facing of [0x1500, 0x4000, 0x8000, 0xc000]) for (const tiles of [1.2, 2.6]) for (let deg = 0; deg < 360; deg += 45) scenes.push([tiles, deg, { facing }]);
    for (const [tiles, deg, over] of scenes) {
      const p = passing(tiles, deg, over);
      const from = `from ${deg} degrees, ${tiles} tiles, his head at ${over.facing}`;
      expect(p.apart, from).toBeGreaterThan(0.4);
      expect(p.down, from).toBeLessThan(KNEEL_S - 0.1);
      if (tiles < 2) continue;
      expect(p.top, from).toBeLessThan(6);
      expect(p.end.medics.every((m) => offPlace(m) < 0.2), from).toBe(true);
    }
  }, 120000);

  it('and nobody comes late for it: both are down to him before the sim takes hold', () => {
    // As in the film. Pushed off his way anew in every frame, the one who gave way was still on his feet when it did.
    const p = passing(4.95, 192, { man: [9.59, 5.43], facing: 0x6000 });
    expect(p.down).toBeLessThan(-0.05);
    expect(p.apart).toBeGreaterThan(0.5);
  }, 30000);

  it('sent on to somebody else on the way, they settle it anew: nobody jumps, or goes through the other', () => {
    // For the first half second they go to a man 4 m to the side, who lies the other way round.
    const elsewhere = (p: Privates): void => {
      const his = p.tendedMan.bind(p);
      let n = 0;
      p.tendedMan = (...a) => {
        const m = his(...a) as { x: number; z: number; yaw: number } | null;
        return m !== null && n++ < 0.5 * 20 * FRAMES ? { x: m.x, z: m.z + 4, yaw: m.yaw + Math.PI } : m;
      };
    };
    for (const deg of [60, 180, 300]) {
      const p = passing(4, deg, { facing: 0, tweak: elsewhere });
      expect(p.apart, `from ${deg} degrees`).toBeGreaterThan(0.5);
      expect(p.top, `from ${deg} degrees`).toBeLessThan(6);
    }
  }, 60000);

  it.each([9.02, 9.1, 9.9, 9.96, 10, 8.5])('at work on him from x = %s when a gunner comes and they are ordered to pull him: they are there already, and stay there', (x) => {
    // From 9.1 to 10 both kneel at their places when they set out for him, so neither has any way to go.
    let gun = -1;
    const f = play({ medic: [x, 5.5], ticks: 110, quiet: true, facing: 0, during: (k, sim, medic, man) => {
      if (k === 28) gun = sim.spawn(sim.addUnitType({ ...GUNNER, id: 'hl_late_gunner' }), 1, fx.from(16.5), fx.from(5.5));
      if (gun >= 0) (sim as unknown as { contact: Int32Array }).contact[gun] = 65536;
      if (k === 30) sim.queueCommand({ kind: 'rescue', ids: [medic], target: man });
    } });
    const pulled = f.filter((q) => q.state === MED_DRAGGING);
    expect(pulled.length).toBeGreaterThan(30);
    for (const q of f) for (const m of q.medics) expect(Number.isFinite(m.along + m.side + m.x + m.z + m.head[1] + m.yaw), `at ${q.t.toFixed(2)} s`).toBe(true);
    for (const m of f.filter((q) => q.phase === 'reach').at(-1)!.medics) expect(offPlace(m)).toBeLessThan(0.2);
  });

  it('first drawn when they are on their way already, their file having come in late, they keep clear of each other too', () => {
    const team = templates.get('inf_medic_squad')!;
    for (const [tiles, deg, facing] of [[1.8, 7.5, 0x4000], [1.2, 120, 0x8000]] as const) {
      const a = (deg * Math.PI) / 180;
      const f = play({ medic: [9.5 + tiles * Math.cos(a), 5.5 + tiles * Math.sin(a)], facing, ticks: 9, walk: 4, tweak: (p) => { p.meshUnitTemplates.delete('inf_medic_squad'); }, seen: (p, _man, tick) => {
        if (tick >= 2) p.meshUnitTemplates.set('inf_medic_squad', team);
      } });
      const walked = f.filter((x) => x.t < 0);
      expect(walked.length).toBeGreaterThan(20);
      for (const x of walked) {
        expect(gap(x.medics[0], x.medics[1])).toBeGreaterThan(0.4);
        // With their team from the first frame: neither is reckoned from a place he never had, the corner of the map.
        for (const m of x.medics) expect(gap(m, { x: x.at.x * 3, z: x.at.y * 3 })).toBeLessThan(3);
      }
    }
  }, 30000);

  it('a place that is no number never gets to the model: he stays where he was, and goes on from there', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 30, loses: true, tweak: (p) => {
      const his = p.tendedMan.bind(p);
      let n = 0;
      p.tendedMan = (...a) => {
        const m = his(...a) as { x: number; z: number; yaw: number } | null;
        return m !== null && ++n === 40 ? { ...m, x: NaN } : m;
      };
    } });
    for (const [k, q] of f.entries()) for (const [j, m] of q.medics.entries()) {
      expect(Number.isFinite(m.x + m.z + m.yaw)).toBe(true);
      if (k > 0) expect(gap(m, f[k - 1].medics[j])).toBeLessThan(0.35);
    }
    for (const m of f.filter((q) => q.phase === 'reach').at(-1)!.medics) expect(offPlace(m)).toBeLessThan(0.2);
  });

  it('they kneel as long as the sim stands still', () => {
    expect(KNEEL_S).toBeCloseTo(DRAG_KNEEL_TICKS * 0.05, 9);
    expect(TAKE_REACH_TILES).toBeCloseTo(Math.sqrt(DRAG_HOLD_REACH_SQ / 65536), 3);
  });

  it('they are down to him early in the halt, so that he does not have to be thrown over', () => {
    const f = play({ medic: [9.5, 8.5], ticks: 9 }).filter((x) => x.phase === 'reach');
    const [from, to] = [f.find((x) => x.up > TURNED_5)!.t, f.find((x) => x.up > 0.99)!.t];
    expect(from).toBeLessThan(0.12);
    expect(to - from).toBeGreaterThan(0.15);
    expect(to).toBeLessThan(KNEEL_S - 0.05);
  });

  it('from two steps away, starting from a halt', () => {
    // No time for both to get there before the sim takes hold: the first of them starts to turn him, the other joins in.
    expect(faults(play({ medic: [9.5, 6.4], ticks: 110 }))).toEqual(['one man turns him']);
  });

  it('from the side, and from beyond him', () => {
    expect(faults(play({ medic: [9.5, 8.5], ticks: 110 }))).toEqual([]);
    // Coming up on his left, the man who pulls has the way to the far side: the other starts to turn him a tenth of a second before
    // he has hold too.
    expect(faults(play({ medic: [11.5, 5.5], ticks: 110 }))).toEqual(['one man turns him']);
  });

  it('a drag of a few steps is drawn whole all the same: the take-hold outlasts it', () => {
    const f = play({ man: [8.5, 5.05], medic: [8.5, 4.75], ticks: 60 });
    expect(f.filter((x) => x.state === MED_DRAGGING).at(-1)!.t).toBeLessThan(1); // 0.4 s of it kneeling
    expect(f.some((x) => x.phase === 'pull' && x.state === MED_TREATING)).toBe(true);
    // He stood beside him already, so the far medic has 0.4 s to get round: he takes hold from where he has got to.
    // Nobody has got down to him in that time either, and the sim gives no more: he is turned with no hands on him.
    expect(faults(f)).toEqual(['not at his sides when they pull', 'turns over by himself']);
    expect(f.at(-1)!.man.shown).toBe(true);
  });

  it('a man who falls beside the medic and is taken in the same tick lies where he fell', () => {
    // The two are still on their way round him when the 0.4 s are up (see above).
    expect(faults(play({ medic: [9.3, 5.5], ticks: 110, fallsLate: true }))).toEqual(['turns over by himself']);
  });

  it('the team faces the way it goes during the drag, and he does not swing round once put down', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 110 });
    const drag = f.filter((x) => x.medic.clip === 'drag');
    const at = (t: number): Frame => drag.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    const last = drag.at(-1)!;
    const mid = at(last.t - 0.5);
    const travel = -Math.atan2(last.medic.y - mid.medic.y, last.medic.x - mid.medic.x);
    const off = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    expect(off(last.medic.yaw, travel)).toBeLessThan(0.1);
    const down = f.filter((x) => x.state === MED_TREATING && x.phase === 'none');
    expect(down.length).toBeGreaterThan(10);
    expect(down.every((x) => x.by.join() === 'light' && x.up > 0.85)).toBe(true); // from how they pulled him ...
    expect(down.at(-1)!.up).toBeGreaterThan(0.99); // ... flat onto his back
    for (const x of down) expect(off(x.man.yaw, down[0].man.yaw)).toBeLessThan(0.02);
    expect(off(down[0].man.yaw, last.medic.yaw)).toBeLessThan(0.1);
    expect(Math.hypot(down[0].man.x - last.medic.x, down[0].man.y - last.medic.y)).toBeLessThan(0.1);
  });

  it('put down, he is treated from both sides: each medic goes down on his own, facing him, and takes no rifle in hand', () => {
    // The offset a figure carries from an earlier casualty is dropped with the drag: seeded here, it must change nothing.
    const seeded = (p: Privates): void => {
      const draw = p.updateMeshUnits.bind(p);
      p.updateMeshUnits = (alpha, dtMs) => {
        for (const e of p.meshUnitEntities.values()) if (e.squad?.asOne) for (const g of e.squad.figures) g.tendX = 2;
        draw(alpha, dtMs);
      };
    };
    const f = play({ medic: [5.5, 5.5], ticks: 130, tweak: seeded }).filter((x) => x.state === MED_TREATING && x.phase === 'none');
    expect(f.length).toBeGreaterThan(90);
    expect(Math.min(...f.flatMap((x) => x.medics.map((m) => m.boots)))).toBeGreaterThan(-0.015);
    for (const x of f.filter((y) => y.t > f[0].t + 1.25)) {
      expect(Math.sign(x.medics[0].side)).toBe(-Math.sign(x.medics[1].side));
      for (const m of x.medics) {
        expect(offPlace(m)).toBeLessThan(0.07);
        expect(m.off).toBeLessThan(0.05);
        expect(m.clip).toBe('treat');
        expect(m.twisted).toBe(false); // his body faces the casualty, and his chest with it
      }
    }
    for (const m of f[0].medics) {
      expect(m.off).toBeGreaterThan(1); // from the way they dragged him ...
      expect(Math.abs(Math.abs(m.side) - 0.57)).toBeLessThan(0.05); // ... and from where they walked beside him
    }
    for (let k = 1; k < f.length; k++) {
      for (const j of [0, 1]) {
        const step = Math.hypot(f[k].medics[j].x - f[k - 1].medics[j].x, f[k].medics[j].z - f[k - 1].medics[j].z);
        expect(step).toBeLessThan(0.05); // 60 frames a second: 3 m/s at most, no jump
        expect(Math.abs(f[k].medics[j].off - f[k - 1].medics[j].off)).toBeLessThan(0.15); // and no swing
        expect(f[k].medics[j].clip).toBe('treat'); // never through the walk or the armed kneel: his rifle stays on his back
      }
    }
  });

  it('treated where he lies, they step to him on their feet and never go down with a rifle in hand', () => {
    const f = play({ medic: [9.9, 5.5], ticks: 100, quiet: true }).filter((x) => x.state === MED_TREATING);
    const clips = new Set(f.flatMap((x) => x.medics.map((m) => m.clip)));
    expect(clips).toContain('move'); // they do have steps to take
    expect([...clips].filter((c) => c?.startsWith('kneel'))).toEqual([]);
    for (const m of f.at(-1)!.medics) expect(m.clip).toBe('treat');
  });

  /** From the tick they start to treat him: how far past his head or his feet a medic is each time he goes from one side of him to
   *  the other, the longest step a frame of one who is on his knee, how near the two come to each other, all in metres, and the seconds
   *  until they turn him. His head is 0.96 m from his origin and his boots 0.85 (the file). */
  const round = (f: readonly Frame[]) => {
    const t = f.filter((x) => x.state === MED_TREATING);
    const crossed: number[] = [];
    let slid = 0;
    let near = Infinity;
    for (let k = 1; k < t.length; k++) {
      near = Math.min(near, gap(t[k].medics[0], t[k].medics[1]));
      t[k].medics.forEach((m, j) => {
        const was = t[k - 1].medics[j];
        if (Math.sign(m.side) !== Math.sign(was.side)) crossed.push(m.along > 0 ? m.along - 0.96 : -0.85 - m.along);
        if (m.clip !== 'move' && m.clip !== 'idle' && offPlace(m) > 0.25) slid = Math.max(slid, gap(m, was));
      });
    }
    return { crossed, slid, near, turned: t.find((x) => x.up > -0.95)!.t };
  };

  it.each([['neither', 0xc000, 0], ['one', 0, 1], ['both', 0x4000, 2]] as const)('a team that knelt beside him already gets up and goes round him: %s on the wrong side', (_, facing, wrong) => {
    const f = play({ man: [9.5, 5.5], medic: [9.5, 5.25], ticks: 110, quiet: true, facing, settled: 40 });
    expect(f.filter((x) => x.state === MED_TREATING)[0].medics.every((m) => m.clip === 'kneelOut')).toBe(true);
    const r = round(f);
    expect(r.crossed).toHaveLength(wrong);
    for (const past of r.crossed) expect(past).toBeGreaterThan(0.25);
    expect(r.slid).toBeLessThan(0.02);
    expect(r.near).toBeGreaterThan(0.6);
    expect(r.turned).toBeLessThan(2.6);
    for (const m of f.filter((x) => x.state === MED_TREATING).at(-1)!.medics) expect(offPlace(m)).toBeLessThan(0.1);
  });

  it('with him on the stretcher no chest is turned off the way they walk', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 240 }).filter((x) => x.medic.clip === 'carry');
    expect(f.length).toBeGreaterThan(20);
    expect(f.some((x) => x.medics.some((m) => m.twisted))).toBe(false);
  });

  it('a medic who would sink is lifted by just that much, and put back to the height his clip gave him', () => {
    let p: Privates | null = null;
    play({ medic: [5.5, 5.5], ticks: 130, tweak: (q) => { p = q; } });
    const e = [...(p as unknown as Privates).meshUnitEntities.values()].find((x) => x.squad?.squad)!;
    const f = e.squad!.figures[0];
    const legs = f.legs!.root;
    const y = legs.position.y;
    legs.position.y = y - 0.1;
    keepOffGround(e.root, f);
    e.root.updateMatrixWorld(true);
    expect((lowest(e.root, f.prefix) - e.root.position.y) * 3).toBeCloseTo(0, 2);
    putBackClean(e.squad!);
    expect(legs.position.y).toBe(y - 0.1);
    legs.position.y = y + 0.1; // off the ground: left alone
    keepOffGround(e.root, f);
    expect(legs.position.y).toBe(y + 0.1);
  });

  it('a team treating him from further off keeps its places', () => {
    let p: Privates | null = null;
    const f = play({ medic: [5.5, 5.5], ticks: 130, tweak: (q) => { p = q; } }).at(-1)!;
    const man = 3; // the placeholder, the enemy, the squad, then him
    expect((p as unknown as Privates).tendedMan(man, f.man.x + 0.4, f.man.y, 1, 0.5)).not.toBeNull();
    expect((p as unknown as Privates).tendedMan(man, f.man.x + 0.6, f.man.y, 1, 0.5)).toBeNull();
  });

  it('control: without the kneeling places both kneel on him, facing the same way', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 130, tweak: (p) => { p.tendedMan = () => null; } }).filter((x) => x.state === MED_TREATING);
    const last = f.at(-1)!.medics;
    expect(Math.min(...last.map((m) => Math.abs(m.side)))).toBeLessThan(0.6);
    expect(Math.max(...last.map((m) => m.off))).toBeGreaterThan(1);
  });

  it('taken from further off than they can be drawn, he is in their hands at once', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 5, tweak: (p) => {
      const begin = p.beginTakeHold.bind(p);
      p.beginTakeHold = (medic, man, x, y, yaw) => begin(medic, man, x + 0.8, y, yaw);
    } }).filter((x) => x.state === MED_DRAGGING);
    expect(f.length).toBeGreaterThan(10);
    expect(f.every((x) => x.phase === 'none' && !x.man.shown && x.inHands)).toBe(true);
  });

  it('with a wall between them he is in their hands at once, in the first pose of the drag, and they do not walk on the spot', () => {
    const f = play({ medic: [7.9, 5.5], ticks: 40, wall: true }).filter((x) => x.state === MED_DRAGGING);
    expect(f.every((x) => x.phase === 'none' && !x.man.shown && x.inHands && x.medic.clip === 'drag')).toBe(true);
    const still = f.filter((x) => Math.hypot(x.at.x - f[0].at.x, x.at.y - f[0].at.y) < 1e-6);
    expect(still.length).toBeGreaterThanOrEqual(DRAG_KNEEL_TICKS * FRAMES);
    for (const x of still) expect(x.medic.dragAt).toBe(0);
    expect(f.at(-1)!.medic.dragAt).toBeGreaterThan(0.1);
  });

  it('control: the checks see a man taken at once, one hidden too soon, and medics who do not rise from where they knelt', () => {
    expect(faults(play({ medic: [5.5, 5.5], ticks: 110, tweak: (p) => { p.beginTakeHold = () => {}; } }))).toEqual(
      expect.arrayContaining(['his hips jump at the change', 'his shoulders jump at the change', 'no take-hold']));
    expect(faults(play({ medic: [5.5, 5.5], ticks: 110, tweak: (p) => {
      const draw = p.updateMeshUnits.bind(p);
      p.updateMeshUnits = (alpha, dtMs) => { draw(alpha, dtMs); for (const h of p.takeHolds.values()) if (h.phase === 'reach') h.x -= 0.02; };
    } }))).toContain('moved before they pull');
    expect(faults(play({ medic: [5.5, 5.5], ticks: 110, tweak: (p) => { p.riseFrom = () => null; } }))).toContain('a medic jumps at the change');
  });
});

/** What draws him, read without the medics. */
function drawnBy(p: Privates, man: number): 'full' | 'light' | 'nothing' {
  const m = p.meshUnitEntities.get(man);
  if (!m?.root.visible) return 'nothing';
  const light = p.lightBodies.get(man);
  if (light?.root.visible) return m.root.children.some((c) => c !== light.root && c.visible) ? 'nothing' : 'light';
  return m.root.children.every((c) => c.visible) ? 'full' : 'nothing';
}

describe('one wounded man for the whole rescue (GH-3152)', () => {
  const treated = (f: readonly Frame[]): Frame[] => f.filter((x) => x.state === MED_TREATING);

  it('treated where he lies: they turn him over by hand, once, and he goes from his front to the stretcher with no hop on the way', () => {
    const f = play({ medic: [9.9, 5.5], ticks: 150, quiet: true });
    const t = treated(f);
    const first = t.findIndex((x) => x.up > -0.99);
    expect(first).toBeGreaterThan(0);
    // Both are down at his sides, and at the clip that turns him, for as long as it takes.
    const turning = t.filter((x) => x.up > -0.99 && x.up < 0.99);
    expect(turning.length).toBeGreaterThan(20);
    for (const x of turning) for (const m of x.medics) {
      expect(m.clip).toBe('roll');
      expect(offPlace(m)).toBeLessThan(0.25);
      if (x.up < 0.5) expect(m.reach).toBeLessThan(0.06); // a hand of each on him: he does not turn by himself
    }
    for (let k = 1; k < t.length; k++) expect(t[k].up).toBeGreaterThan(t[k - 1].up - 0.01); // never back
    expect(t.at(-1)!.up).toBeGreaterThan(0.99);
    expect(t.at(-1)!.medics.map((m) => m.clip)).toEqual(['treat', 'treat']);
    for (let k = 1; k < t.length; k++) {
      expect(gap(t[k].hips, t[k - 1].hips)).toBeLessThan(0.03);
      expect(gap(t[k].shoulders, t[k - 1].shoulders)).toBeLessThan(0.05);
      expect(Math.abs(t[k].hips.y - t[k - 1].hips.y)).toBeLessThan(0.04);
      expect(Math.abs(t[k].shoulders.y - t[k - 1].shoulders.y)).toBeLessThan(0.06);
    }
    // The medics too go from one pose to the next: into the roll, and out of it into the treatment.
    for (let k = 1; k < t.length; k++) t[k].medics.forEach((m, j) => {
      const was = t[k - 1].medics[j].head;
      expect(Math.hypot(m.head[0] - was[0], m.head[1] - was[1], m.head[2] - was[2])).toBeLessThan(0.12);
    });
    const scales = templates.get('inf_medic_squad')![0].clipScale;
    for (const c of ['treat', 'roll'] as const) expect(scales.get(c)).toBe(scales.get('move')); // else the switch is a cut
    expect(f.at(-1)!.state).toBe(MED_CARRYING);
    expect(f.at(-1)!.by).toEqual(['hands']);
    for (const x of f) expect(x.by).toHaveLength(1);
  });

  it('treated from further off, with no hands on him, he stays on his front and they stay on one knee, carbines ready', () => {
    const f = play({ medic: [11.3, 5.5], ticks: 100, quiet: true });
    expect(treated(f)[0].at.x - 9.5).toBeGreaterThan(1.5); // the sim has them stop there
    for (const x of treated(f)) expect(x.by).toEqual(['full']);
    const clips = treated(f).filter((x) => x.t > 1).flatMap((x) => x.medics.map((m) => m.clip));
    expect(clips.length).toBeGreaterThan(100);
    expect(new Set(clips)).toEqual(new Set(['kneel']));
  });

  it('... and with nobody to shoot at neither points his carbine at him: each watches his own side; an enemy they turn to', () => {
    const away = (x: Frame, m: Frame['medics'][number]): number => {
      const [dx, dz] = [x.man.x * 3 - m.x, x.man.y * 3 - m.z];
      return angle(m.yaw, -Math.atan2(dz, dx));
    };
    const alone = treated(play({ medic: [11.3, 5.5], ticks: 60, quiet: true })).filter((x) => x.t > 2);
    expect(alone.length).toBeGreaterThan(30);
    for (const x of alone) {
      for (const m of x.medics) expect(away(x, m)).toBeGreaterThan(Math.PI / 3);
      expect(angle(x.medics[0].yaw, x.medics[1].yaw)).toBeGreaterThan(2);
    }
    // He is 5 tiles past them, the other way.
    const met = treated(play({ medic: [11.3, 5.5], ticks: 100, quiet: true, armedFrom: 40 })).at(-1)!;
    for (const m of met.medics) expect(angle(m.yaw, 0)).toBeLessThan(0.3);
  });

  it('he is the same picture in every drawing: the very materials of the full man, with nothing of his own on the card', () => {
    const worn = new Set<unknown>();
    templates.get('wounded_kdf')![0].root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) for (const x of [m.material].flat()) worn.add(x); });
    const seenOn = new Set<string>();
    play({ medic: [5.5, 5.5], ticks: 100, seen: (p, man) => {
      const light = p.lightBodies.get(man);
      const team = [...p.meshUnitEntities.values()].find((e) => e.typeId === 'inf_medic_squad')!;
      for (const [name, root] of [['ground', light?.root], ['hands', team.root]] as const) root?.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.userData.rl_wears === undefined) return;
        seenOn.add(name);
        for (const x of [m.material].flat()) if (!worn.has(x)) throw new Error(`${name}: a material of his own`);
      });
    } });
    expect([...seenOn].sort()).toEqual(['ground', 'hands']);
  });

  it('a pull the player breaks off leaves nothing behind: put down later, he lies where he is put', () => {
    const f = play({ medic: [5.5, 5.5], ticks: 130, during: (k, sim, medic) => {
      if (k === 25) sim.queueCommand({ kind: 'move', ids: [medic], x: fx.from(5.5), y: fx.from(9.5) });
      if (k === 100) sim.queueCommand({ kind: 'unload', ids: [medic] });
    } });
    const down = f.filter((x) => x.t > 4.9 && x.by[0] === 'light');
    expect(down.length).toBeGreaterThan(20);
    expect(gap(f.find((x) => x.phase === 'pull')!.hips, { x: down[0].man.x * 3, z: down[0].man.y * 3 })).toBeGreaterThan(6); // it was somewhere else
    for (const x of down) expect(Math.hypot(x.hips.x - x.man.x * 3, x.hips.z - x.man.y * 3)).toBeLessThan(1);
  });

  it('they turn to no enemy while they treat him: both stay on their knees, where they knelt', () => {
    const f = play({ man: [11.5, 5.5], medic: [11.9, 5.5], ticks: 115, quiet: true, armedFrom: 65,
      during: (k, sim, medic) => { if (k < 3) sim.state.facing[medic] = 0x8000; } });
    const t = treated(f).filter((x) => x.t > 3);
    const aim = treated(f).map((x) => x.medic.yaw);
    expect(Math.max(...aim.map((y) => angle(y, aim[60])))).toBeGreaterThan(1.5); // the team did turn
    for (const x of t) for (const m of x.medics) {
      expect(offPlace(m)).toBeLessThan(0.1);
      expect(m.clip).toBe('treat');
    }
  });

  it('a wounded civilian at their feet is treated by hand too', () => {
    const clips = new Set<string | null>();
    play({ medic: [9.8, 5.5], ticks: 100, quiet: true, civilian: true, seen: (p, _man, tick) => {
      const team = [...p.meshUnitEntities.values()].find((e) => e.typeId === 'inf_medic_squad');
      if (tick > 60) for (const f of team!.squad!.figures) clips.add(f.player!.currentClip);
    } });
    expect([...clips]).toContain('treat');
  });

  it('the picture is lost with him on his back: until the medics are read in again he is his full figure', () => {
    const by: string[] = [];
    play({ medic: [9.9, 5.5], ticks: 100, quiet: true, during: (k, _sim, _medic, _man, p) => {
      if (k !== 60) return;
      p.meshUnitLoads.set('inf_medic_squad', { glbUrl: 'x', faction: 'kdf', opts: {} });
      p.meshUnitLoads.set('wounded_kdf', { glbUrl: 'x', faction: 'kdf', opts: {} });
      p.loadMeshUnit = async () => {};
      p.meshUnitTemplates.clear();
      p.reloadHeldMeshUnits();
      p.meshUnitTemplates.set('wounded_kdf', templates.get('wounded_kdf')!); // the smaller file, so the first
      p.dressCasualties('wounded_kdf');
    }, seen: (p, man, tick) => { by.push(`${tick} ${drawnBy(p, man)}`); } });
    expect(by.at(-1)).toMatch(/full$/);
  });

  it('the medics fall while they treat him: he lies on as he was', () => {
    const by: string[] = [];
    play({ medic: [9.9, 5.5], ticks: 100, quiet: true,
      during: (k, sim, medic) => { if (k === 60) sim.debugKill(medic); },
      seen: (p, man, tick) => { by.push(`${tick} ${drawnBy(p, man)}`); } });
    expect(by.slice(-90).every((x) => x.endsWith('light'))).toBe(true);
  });

  it('left on his back, he turns over by himself once he crawls to cover: the full man, who crawls', () => {
    const by: { at: number; drawn: string }[] = [];
    play({ medic: [9.9, 5.5], ticks: 160, quiet: true, during: (k, sim, medic) => {
      if (k !== 60) return;
      sim.debugKill(medic);
      sim.setCover(11, 5, 3);
    }, seen: (p, man) => { by.push({ at: p.meshUnitEntities.get(man)!.root.position.x, drawn: drawnBy(p, man) }); } });
    const lay = by.findIndex((x) => x.drawn === 'light');
    const crawls = by.findIndex((x, k) => k > lay && x.at !== by[k - 1].at);
    expect(lay).toBeGreaterThan(0);
    expect(crawls).toBeGreaterThan(lay + 60);
    expect(by.slice(lay, crawls).every((x) => x.drawn === 'light')).toBe(true);
    const over = Math.round((CRAWLED_S + 0.1) * 20 * FRAMES);
    expect(by.length - crawls).toBeGreaterThan(over + 20);
    expect(by.slice(crawls + over).every((x) => x.drawn === 'full')).toBe(true);
  });

  it('the man on the ground has the outline of his side, and his shadow goes with everyone\'s when the camera is far', () => {
    for (const far of [false, true]) {
      let read = 0;
      play({ medic: [9.9, 5.5], ticks: 70, quiet: true, tweak: (p) => { p.farShadow = far; }, seen: (p, man) => {
        const light = p.lightBodies.get(man);
        if (!light) return;
        read++;
        const [shells, his]: [THREE.Mesh[], THREE.Mesh[]] = [[], []];
        light.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (isSilhouette(o) ? shells : his).push(o as THREE.Mesh); });
        expect(his.length).toBeGreaterThan(0);
        expect(his.every((m) => m.castShadow === !far)).toBe(true);
        expect(shells.length).toBeGreaterThan(0);
        // The very outline his full figure has.
        const full = new Set<unknown>();
        for (const c of p.meshUnitEntities.get(man)!.root.children) if (c !== light.root) c.traverse((o) => { if (isSilhouette(o)) full.add((o as THREE.Mesh).material); });
        expect(full.size).toBeGreaterThan(0);
        expect(shells.every((m) => full.has(m.material))).toBe(true);
      } });
      expect(read).toBeGreaterThan(20);
    }
  });

  it('dying on his back he is the full man again, whom the death sequence knows', () => {
    let dead: MeshUnitEntity | null = null;
    let left: Privates | null = null;
    let id = -1;
    play({ medic: [9.9, 5.5], ticks: 80, quiet: true, during: (k, sim, _medic, man, p) => {
      left = p;
      id = man;
      if (k === 60) { dead = p.meshUnitEntities.get(man)!; expect(p.lightBodies.has(man)).toBe(true); sim.debugKill(man); }
    } });
    expect((left as unknown as Privates).lightBodies.has(id)).toBe(false);
    expect((left as unknown as Privates).onBack.has(id)).toBe(false);
    expect((dead as unknown as MeshUnitEntity).root.children.every((c) => c.visible && c.userData.rl_wears === undefined)).toBe(true);
  });

  it('whichever file comes in second, he is dressed then, and not before', () => {
    const plain = new THREE.MeshBasicMaterial();
    const worn = (): boolean[] => casualtyMeshes(templates.get('inf_medic_squad')![0].root).map((m) => m.material !== plain);
    for (const order of [['inf_medic_squad', 'wounded_kdf'], ['wounded_kdf', 'inf_medic_squad']]) {
      for (const m of casualtyMeshes(templates.get('inf_medic_squad')![0].root)) m.material = plain;
      play({ medic: [9.9, 5.5], ticks: 1, quiet: true, tweak: (p) => {
        for (const m of casualtyMeshes(templates.get('inf_medic_squad')![0].root)) m.material = plain;
        p.meshUnitTemplates.clear();
        p.meshUnitTemplates.set(order[0], templates.get(order[0])!);
        p.dressCasualties(order[0]);
        expect(worn().some(Boolean)).toBe(false);
        p.meshUnitTemplates.set(order[1], templates.get(order[1])!);
        p.dressCasualties(order[1]);
        expect(worn().length).toBeGreaterThan(0);
        expect(worn().every(Boolean)).toBe(true);
      } });
    }
  });

  it('medics who are on the screen before his file comes in are dressed when it does', () => {
    const plain = new THREE.MeshBasicMaterial();
    const full = templates.get('wounded_kdf')!;
    const worn = new Set<unknown>();
    full[0].root.traverse((o) => { if ((o as THREE.Mesh).isMesh) worn.add((o as THREE.Mesh).material); });
    let read = 0;
    play({ medic: [9.9, 5.5], ticks: 20, quiet: true, tweak: (p) => {
      for (const m of casualtyMeshes(templates.get('inf_medic_squad')![0].root)) m.material = plain;
      p.meshUnitTemplates.delete('wounded_kdf');
    }, during: (k, _sim, medic, _man, p) => {
      const his = casualtyMeshes(p.meshUnitEntities.get(medic)!.root);
      expect(his.length).toBeGreaterThan(0);
      if (k === 10) {
        expect(his.some((m) => worn.has(m.material))).toBe(false);
        p.meshUnitTemplates.set('wounded_kdf', full);
        p.dressCasualties('wounded_kdf');
      }
      if (k < 10) return;
      expect(his.every((m) => worn.has(m.material))).toBe(true);
      read++;
    } });
    expect(read).toBe(10);
  });

  it('control: a body that is put on his back at once, and one that lies elsewhere, are seen', () => {
    const cut = treated(play({ medic: [9.9, 5.5], ticks: 60, quiet: true, seen: (p, man) => { const b = p.lightBodies.get(man); if (b) b.left = 0; } }));
    expect(cut.filter((x) => x.up > -0.99 && x.up < 0.99).length).toBeLessThan(3);
    const moved = play({ medic: [5.5, 5.5], ticks: 110, seen: (p, man) => { p.lightBodies.get(man)?.root.position.set(0.2, 0, 0); } });
    expect(faults(moved)).toContain('his hips jump at the change');
  }, 30000);
});
