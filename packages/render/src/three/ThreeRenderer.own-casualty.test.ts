/**
 * GH-3184: whoever a medic team treats, pulls and carries is drawn as himself, start to end.
 *
 * The real sim plays the rescue and the real snapshot and draw loop draw it, on the shipped files: each civilian, the Sarim
 * fighter, and the KDF soldier, who alone is the man in the medics' own file.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MED_CARRYING, MED_DELIVERING, MED_DRAGGING, MED_TREATING, Sim, fx, type Fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { TakeHold } from './units/take-hold';
import { casualtyMeshes, putCasualtyAway } from './units/light-casualty';
import { parseGlbHeadless } from './units/headless-gltf';
import { backingsOfGeometry } from './array-release';
import { holdMeshTemplateOnGpu } from './units/mesh-geometry-hold';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { FALL_S, type OwnCasualty } from './units/own-casualty';
import { type DyingMeshUnit } from './units/mesh-death';
import type { SelectionRingBatch } from './units/selection-ring';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    dispose(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => true };
    }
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
  background: '#14150F', teamColors: ['#C8B494', '#6E7449', '#8E9491'], hullColors: ['#8F9464', '#6E7449', '#4E5433'],
  infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
  groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
  terrainTones: TONES, tracerColors: ['#F2E8D5', '#E6D8BE'], shellColors: ['#FFB43C', '#E8541E'],
  flashColor: '#F2E8D5', nearMissColor: '#6E7449', interceptColor: '#8E9491',
};

const BASE: UnitTypeJson = {
  id: 'hl_inf', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 }, sensors: { optics: 1, sight_tiles: 12, signature: 0.6 }, weapons: [],
};
const body = (id: string): UnitTypeJson => ({
  id, role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 }, sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
});
const bleeder = (type: string): UnitTypeJson => ({ ...BASE, id: `hl_${type}`, hull: { ...BASE.hull, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type } } });
const CIVILIAN: UnitTypeJson = {
  ...BASE, id: 'civilians', role: 'support',
  hull: { hp: 400, armor: { front: 0, side: 0, rear: 0 }, figures: 1, wounds: { wound_chance: 1, bleed_s: 60, type: 'civilians', in_place: true } },
};
const MEDIC: UnitTypeJson = {
  ...BASE, id: 'inf_medic_squad', abilities: ['rescue'],
  hull: { hp: 2000, armor: { front: 10, side: 10, rear: 10 }, figures: 2, transport_slots: 1, can_carry: ['wounded'] },
  mobility: { speed_tiles_s: 0.95 }, rescue: { radius_tiles: 8, treat_s: 2, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};
/** Reaches 8 tiles and does nothing when it hits: the medics pull him just out of its reach. */
const GUNNER: UnitTypeJson = {
  ...BASE, id: 'hl_gun',
  weapons: [{ id: 'g', type: 'small_arms', range_tiles: 8, effective_range_tiles: 8, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 6 }],
};

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  meshDying: DyingMeshUnit[];
  takeHolds: Map<number, TakeHold>;
  ownCasualties: Map<number, OwnCasualty>;
  dressCasualties(loaded: string): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
  updateOverlays(alpha: number): void;
  drawOwnCasualties(dt: number): void;
  ownShape(...a: unknown[]): unknown;
  headYaw(i: number, yaw: number): number;
  restOnHim(...a: unknown[]): void;
  clearLightBodies(): void;
  evacuated: Set<number>;
  handsFull: Map<number, unknown>;
  leftBehind: Map<number, THREE.Group>;
  fogVisibleAt(x: number, y: number): boolean;
  setDebugLayerVisible(layer: string, visible: boolean): number;
  hideForGroundPhoto(): () => void;
  dispose(): void;
  scene: THREE.Scene;
  meshDeparting: unknown[];
  isDown(i: number): boolean;
  teamRing: SelectionRingBatch;
}

const CIVILIANS = ['civilian_woman', 'office_worker', 'farm_worker', 'civilian_child'] as const;
type Who = (typeof CIVILIANS)[number] | 'wounded_sarim' | 'wounded_kdf';
const OTHERS: readonly Who[] = [...CIVILIANS, 'wounded_sarim'];
const files = new Map<string, MeshUnitTemplate>();
/** The vertices of each geometry, for this file's own readings. */
const whole = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
/** What is drawn under `root`, with its vertices. */
function skins(root: THREE.Object3D, see: (m: THREE.SkinnedMesh, g: THREE.BufferGeometry) => void): void {
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    const g = whole.get(m.geometry);
    if (!m.isSkinnedMesh || !g || m.userData.rl_silhouette === true) return;
    const drawn = m.geometry;
    m.geometry = g;
    see(m, g);
    m.geometry = drawn;
  });
}
beforeAll(async () => {
  for (const id of [...OTHERS, 'wounded_kdf', 'inf_medic_squad']) {
    const civ = (CIVILIANS as readonly string[]).includes(id);
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${civ ? 'civilians/' : ''}${id}.glb`));
    // The address as a build serves it.
    const template = buildMeshUnitTemplate(gltf, civ ? 'civilian' : id === 'wounded_sarim' ? 'enemy' : 'kdf', `/assets/${id}-Bx3_k9Qz.glb`, true);
    template.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) whole.set((o as THREE.Mesh).geometry, (o as THREE.Mesh).geometry.clone()); });
    // As in the game: the vertices are let go once they are on the graphics card.
    const held = holdMeshTemplateOnGpu(template);
    for (const g of held) if (!whole.has(g)) whole.set(g, g.clone()); // the outlines'
    for (const g of held) for (const b of backingsOfGeometry(g)) b.onUploadCallback();
    files.set(id, template);
  }
});

type V = THREE.Vector3;
interface Frame {
  readonly t: number;
  readonly state: 'waits' | 'reach' | 'drag' | 'treat' | 'carry';
  /** Whose figure is on the screen. */
  readonly himself: boolean;
  readonly soldier: boolean;
  readonly neck: V;
  readonly hips: V;
  readonly low: number;
  /** Where his unit is drawn, metres. */
  readonly at: { readonly x: number; readonly z: number };
  /** The nape of the man in the medics' rig. */
  readonly nape: V;
  readonly ringed: boolean;
  /** How far off the medics have the way his head points, radians; null while they have not taken hold. */
  readonly taken: number | null;
}

const FRAMES = 3;
const LIES = [9.5, 5.5] as const;

function headOff(p: Privates, medic: number, man: number): number | null {
  const [hold, own] = [p.takeHolds.get(medic), p.ownCasualties.get(man)];
  return hold?.phase === 'reach' && own ? Math.acos(Math.min(1, Math.cos(hold.yaw - own.yaw))) : null;
}

/** The casualty of the rescue that runs: the only civilian. */
const man0 = (p: Privates): number => [...p.ownCasualties.keys()][0] ?? -1;

/** One rescue, from the tick he falls to the end of `carryS` seconds on the stretcher. */
function rescue(who: Who, { quiet = false, tweak = () => {}, carryS = 1, untilS = Infinity, blind = 0, cover, each = () => {}, at = [9.7, 9.5], facing }: { quiet?: boolean; tweak?: (p: Privates) => void; carryS?: number; /** Stop this long after he fell. */ untilS?: number; /** This many ticks after he falls go by between two frames, as at high speed. */ blind?: number; /** A tile of full cover. */ cover?: readonly [number, number]; /** Before each tick after he fell. */ each?: (p: Privates, sim: Sim, medic: number) => void; at?: readonly [number, number]; /** The way he stands, turns / 65536. */ facing?: number } = {}): { frames: Frame[]; priv: Privates; sim: Sim; man: number; medic: number; step: () => void; draw: () => void } {
  const civ = (CIVILIANS as readonly string[]).includes(who);
  const sim = new Sim({ seed: 0x3184_0001, width: 24, height: 14, capacity: 32 });
  const types = new Map<string, number>();
  const put = (t: UnitTypeJson, side: number, x: number, y: number): number => {
    if (!types.has(t.id)) types.set(t.id, sim.addUnitType(t));
    return sim.spawn(types.get(t.id)!, side, fx.from(x), fx.from(y));
  };
  const typeId = civ ? 'civilians' : who;
  if (!civ) {
    put(body(who), who === 'wounded_sarim' ? 1 : 0, 0.5, 0.5);
    sim.debugKill(0);
  }
  put(BASE, 0, 2.5, 2.5); // somebody still sees him when the medics are dead
  const enemy = put(quiet ? BASE : GUNNER, 1, 16.5, 5.5);
  const from = put(civ ? CIVILIAN : bleeder(who), civ ? 2 : who === 'wounded_sarim' ? 1 : 0, LIES[0], LIES[1]);
  if (facing !== undefined) sim.state.facing[from] = facing;
  const man = civ ? from : sim.entityCount + 1;
  const medic = put(MEDIC, 0, at[0], at[1]);
  sim.addEvacPoint(0, fx.from(3.5), fx.from(9.5));
  if (cover) sim.setCover(cover[0], cover[1], 3);
  const contact = (sim as unknown as { contact: Int32Array }).contact;
  const renderer = new ThreeRenderer(sim, OPTS);
  const priv = renderer as unknown as Privates;
  priv.meshUnitTemplates.set('inf_medic_squad', [files.get('inf_medic_squad')!]);
  priv.meshUnitTemplates.set('wounded_kdf', [files.get('wounded_kdf')!]);
  priv.meshUnitTemplates.set(typeId, [files.get(who)!]);
  priv.dressCasualties('inf_medic_squad');
  tweak(priv);
  const ringed: number[] = [];
  const push = priv.teamRing.push.bind(priv.teamRing);
  priv.teamRing.push = (p, y, key) => { ringed.push(key ?? -1); return push(p, y, key); };

  const frames: Frame[] = [];
  let n = 0;
  let fell = -1;
  const frame = (alpha: number): void => {
    priv.updateMeshUnits(alpha, 50 / FRAMES);
    ringed.length = 0;
    priv.updateOverlays(alpha);
    const [m, t] = [priv.meshUnitEntities.get(man), priv.meshUnitEntities.get(medic)];
    if (fell < 0 || !m || !t) return;
    for (const r of [m.root, t.root]) r.updateMatrixWorld(true);
    const of = (root: THREE.Object3D, name: string): V => root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()).multiplyScalar(3);
    const names = civ ? ['neck', 'Hips'] : ['w0_neck', 'w0_pelvis'];
    let low = Infinity;
    const v = new THREE.Vector3();
    if (n % 2 === 0 && alpha === 1) {
      skins(m.root, (k, g) => {
        for (let i = 0; i < g.getAttribute('position').count; i += 3) low = Math.min(low, k.getVertexPosition(i, v).applyMatrix4(k.matrixWorld).y * 3);
      });
    }
    const st = sim.state;
    const phase = priv.takeHolds.get(medic)?.phase;
    const state = phase === 'reach' ? 'reach' : phase === 'pull' || st.medState[medic] === MED_DRAGGING ? 'drag' : st.medState[medic] === MED_TREATING ? 'treat' : st.medState[medic] === MED_CARRYING || st.medState[medic] === MED_DELIVERING ? 'carry' : 'waits';
    const light = m.root.children.some((c) => c.name === 'light_casualty');
    frames.push({
      t: (n - fell - 1 + alpha) * 0.05, state,
      himself: m.root.visible && !light,
      soldier: light || (t.root.visible && t.root.getObjectByName('med_a_casualty')!.scale.x > 0.5 && casualtyMeshes(t.root).some((c) => c.visible)),
      neck: of(m.root, names[0]), hips: of(m.root, names[1]), low, at: { x: m.root.position.x * 3, z: m.root.position.z * 3 }, nape: of(t.root, 'med_a_casualty_nape'), ringed: ringed.includes(man), taken: headOff(priv, medic, man),
    });
  };
  const step = (): void => {
    contact[enemy] = quiet ? 0 : 65536;
    if (fell >= 0) { contact[man] = 65536; each(priv, sim, medic); }
    sim.tick();
    renderer.snapshot();
    n++;
    if (fell < 0 || n - fell > blind) for (let k = 1; k <= FRAMES; k++) frame(k / FRAMES);
  };
  renderer.snapshot();
  for (let k = 0; k < 4; k++) step(); // he stands there first
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(from, fx.fromInt(civ ? 400 : 100), enemy);
  fell = n;
  if (man >= sim.entityCount) throw new Error('nobody fell');
  sim.queueCommand({ kind: 'rescue', ids: [medic], target: man });
  let carried = 0;
  for (let guard = 0; carried < carryS * 20 && (n - fell) * 0.05 < untilS && sim.state.alive[man] === 1; guard++) {
    if (guard > 900) throw new Error(`no stretcher: medic state ${sim.state.medState[medic]}`);
    step();
    if (frames.at(-1)?.state === 'carry') carried++;
  }
  return { frames, priv, sim, man, medic, step, draw: () => frame(1) };
}

/** What is wrong with a rescue, by name. */
function faults(f: readonly Frame[], who: Who): string[] {
  const out = new Set<string>();
  const soldier = who === 'wounded_kdf';
  let changed = 0;
  let lay = 0;
  let slid = 0;
  for (const [k, x] of f.entries()) {
    if (x.soldier && !soldier) out.add('drawn as a KDF soldier');
    if (!x.soldier && !x.himself) out.add('drawn nowhere');
    if (x.soldier && x.himself) out.add('drawn twice');
    if (k > 0 && f[k - 1].state !== x.state) changed = x.t;
    if (soldier || !x.himself) continue;
    // He was on his feet when he was hit, and is seen to fall.
    if (who !== 'wounded_sarim' && x.t < 0.06 && x.neck.y < 0.8) out.add('lies at once');
    if (x.taken !== null && x.taken > 0.1) out.add('taken by the feet');
    if (x.low < -0.006) out.add('under the ground');
    const held = x.state === 'drag' || x.state === 'carry';
    if (held && x.ringed) out.add('a ring under the medics');
    // Taken up and put down he is eased, over 0.3 s.
    const settled = x.t - changed > 0.36;
    if (!held && settled && x.t > FALL_S + 0.02 && (x.neck.y > 0.3 || x.hips.y > 0.3)) out.add('not lying');
    // On the stretcher each lies at his own height.
    if (held && settled && (Math.hypot(x.neck.x - x.nape.x, x.neck.z - x.nape.z) > 0.02 || Math.abs(x.neck.y - x.nape.y) > (x.state === 'carry' ? 0.13 : 0.02))) out.add('out of their hands');
    const was = f[k - 1];
    lay = x.neck.y < 0.3 && x.hips.y < 0.3 ? lay + 1 : 0;
    // The Sarim fighter crawls. A civilian whom the rules walk on starts to get up within a tick or two.
    slid = lay > 1 && who !== 'wounded_sarim' && x.state === 'waits' && Math.hypot(x.at.x - was.at.x, x.at.z - was.at.z) > 0.01 ? slid + 1 : 0;
    if (slid > 9) out.add('slides');
    // Onto the stretcher and off it is a cut. A fall is fast.
    if (was && x.state !== 'carry' && was.state !== 'carry' && x.t > FALL_S + 0.02 && Math.max(x.neck.distanceTo(was.neck), x.hips.distanceTo(was.hips)) > 0.1) out.add('jumps');
  }
  return [...out].sort();
}

describe('a casualty is himself in the medics\' hands (GH-3184)', () => {
  it.each(OTHERS)('%s: from the ground, through the pull and the treatment, onto the stretcher', (who) => {
    const { frames } = rescue(who);
    expect([...new Set(frames.map((f) => f.state))]).toEqual(expect.arrayContaining(['reach', 'drag', 'treat', 'carry']));
    expect(faults(frames, who)).toEqual([]);
  });

  it('the KDF soldier is still the man in the medics\' own file', () => {
    const { frames } = rescue('wounded_kdf');
    expect(faults(frames, 'wounded_kdf')).toEqual([]);
    expect(frames.filter((f) => f.state === 'carry').every((f) => f.soldier)).toBe(true);
  });

  it('control: with nobody told apart, everyone turns into the soldier', () => {
    const { frames } = rescue('farm_worker', { tweak: (p) => { p.ownShape = () => null; } });
    expect(faults(frames, 'farm_worker')).toEqual(expect.arrayContaining(['drawn as a KDF soldier', 'not lying']));
  });

  it('control: with the medics\' own man not put away, he is drawn twice', () => {
    const { frames } = rescue('wounded_sarim', { tweak: (p) => {
      const draw = p.drawOwnCasualties.bind(p);
      p.drawOwnCasualties = (dt) => { draw(dt); for (const e of p.meshUnitEntities.values()) putCasualtyAway(e.root, false); };
    } });
    expect(faults(frames, 'wounded_sarim')).toEqual(expect.arrayContaining(['drawn as a KDF soldier', 'drawn twice']));
  });

  it('treated where they lie, a civilian and a Sarim fighter stay as they are', () => {
    for (const who of ['civilian_child', 'wounded_sarim'] as const) {
      const { frames } = rescue(who, { quiet: true });
      expect(frames.some((f) => f.state === 'drag')).toBe(false);
      expect(faults(frames, who)).toEqual([]);
    }
  });

  it('one who falls beside the medics and is taken before a frame shows it is pulled by the shoulders, not by the feet', () => {
    const { frames } = rescue('office_worker', { at: [9.6, 5.9], blind: 4 });
    expect(frames[0].state).toBe('reach'); // taken before he was drawn lying
    // He is still falling when they pull, so nothing is asked here of how he lies.
    expect(faults(frames, 'office_worker').filter((x) => !['jumps', 'not lying', 'under the ground'].includes(x))).toEqual([]);
  });

  it('put down by medics who die, he lies there as himself', () => {
    const { priv, sim, man, medic, step } = rescue('office_worker');
    const rig = priv.meshUnitEntities.get(medic)!.root;
    expect(casualtyMeshes(rig).some((m) => m.visible)).toBe(false);
    const yaw = priv.ownCasualties.get(man)!.yaw;
    sim.debugKill(medic);
    step();
    expect(sim.state.carriedBy[man]).toBe(-1);
    const root = priv.meshUnitEntities.get(man)!.root;
    root.updateMatrixWorld(true);
    expect(root.visible).toBe(true);
    expect(root.getObjectByName('neck')!.getWorldPosition(new THREE.Vector3()).y * 3).toBeLessThan(0.3);
    expect(Math.cos(root.rotation.y - yaw)).toBeGreaterThan(0.99);
    step();
    expect(priv.handsFull.size).toBe(0);
    // They fall over as they were, without a soldier who was never there.
    rig.updateMatrixWorld(true);
    expect(casualtyMeshes(rig).some((m) => m.visible)).toBe(false);
  });

  it('a civilian who dies of a wound fades where he lies: he does not fall again, nor stand up', () => {
    const { priv, sim, man, step } = rescue('farm_worker', { quiet: true, untilS: 1 });
    const root = priv.meshUnitEntities.get(man)!.root;
    // Where every joint of him is, metres, but for the fade's sinking.
    const pose = (): V[] => {
      root.updateMatrixWorld(true);
      return ['Head', 'neck', 'Hips', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'].map((name) => root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()).setY(root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()).y - root.position.y).multiplyScalar(3));
    };
    const lay = pose();
    expect(Math.max(...lay.map((v) => v.y))).toBeLessThan(0.45);
    sim.debugKill(man);
    for (let k = 0; k < 7; k++) { // gone after 0.4 s, as every dead civilian is
      step();
      expect(Math.max(...pose().map((v, j) => v.distanceTo(lay[j]))), `tick ${k}`).toBeLessThan(0.001);
    }
    expect(priv.ownCasualties.has(man)).toBe(false);
  });

  it('models that finish loading while he lies, is pulled and is carried change nothing', () => {
    for (const who of ['farm_worker', 'wounded_sarim'] as const) expect(faults(rescue(who, { each: (p) => p.clearLightBodies() }).frames, who)).toEqual([]);
  });

  it('a civilian who makes for cover gets there on foot and falls there', () => {
    const { frames } = rescue('office_worker', { quiet: true, cover: [11, 5], at: [2.5, 12.5], untilS: 4 });
    // He falls later than the others, and that is all.
    expect(faults(frames, 'office_worker').filter((x) => x !== 'jumps' && x !== 'not lying')).toEqual([]);
    const moved = frames.filter((f, k) => k > 0 && Math.hypot(f.hips.x - frames[k - 1].hips.x, f.hips.z - frames[k - 1].hips.z) > 0.02 && f.t > 0.1 && f.t < 1);
    expect(moved.length).toBeGreaterThan(30);
    expect(moved.every((f) => f.neck.y > 1)).toBe(true);
    expect(frames.at(-1)!.neck.y).toBeLessThan(0.3);
  });

  /** Every drawn vertex under `root` that belongs to a bone `bones` names, metres in the world. */
  const vertices = (root: THREE.Object3D, bones: RegExp, but: ReadonlySet<unknown> = new Set()): V[] => {
    const out: V[] = [];
    root.updateMatrixWorld(true);
    skins(root, (m, g) => {
      if (!m.visible || but.has(m)) return;
      const [index, weight] = [g.getAttribute('skinIndex'), g.getAttribute('skinWeight')];
      for (let i = 0; i < index.count; i++) {
        let k = 0;
        for (let j = 1; j < 4; j++) if (weight.getComponent(i, j) > weight.getComponent(i, k)) k = j;
        if (bones.test(m.skeleton.bones[index.getComponent(i, k)].name)) out.push(m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld).multiplyScalar(3));
      }
    });
    return out;
  };
  /** The four treating hands to him, metres: the widest gap of each once it has had its time to get there. */
  const treatingHands = (who: Who, pulled: boolean, tweak?: (p: Privates) => void): number[] => {
    const { priv, sim, man, medic, step } = rescue(who, { quiet: !pulled, untilS: 0.05, at: pulled ? [9.7, 9.5] : [9.6, 5.9], tweak });
    const gaps = [0, 0, 0, 0];
    let [ticks, read] = [0, 0];
    for (let k = 0; k < 400 && sim.state.medState[medic] !== MED_CARRYING; k++) {
      step();
      const team = priv.meshUnitEntities.get(medic)!;
      const treats = sim.state.medState[medic] === MED_TREATING && !priv.takeHolds.has(medic) && team.squad!.figures.every((f) => f.player!.currentClip === 'treat');
      ticks = treats ? ticks + 1 : 0;
      if (ticks < 11 || ticks % 2 === 0) continue;
      read++;
      const him = vertices(priv.meshUnitEntities.get(man)!.root, /./);
      ['med_a_forearm_L', 'med_a_forearm_R', 'med_b_forearm_L', 'med_b_forearm_R'].forEach((bone, h) => {
        const elbow = team.root.getObjectByName(bone)!.getWorldPosition(new THREE.Vector3()).multiplyScalar(3);
        const hand = vertices(team.root, new RegExp(`^${bone}$`), new Set<unknown>(casualtyMeshes(team.root))).sort((a, b) => b.distanceTo(elbow) - a.distanceTo(elbow)).slice(0, 40);
        let gap = Infinity;
        for (const a of hand) for (const b of him) gap = Math.min(gap, a.distanceTo(b));
        gaps[h] = Math.max(gaps[h], gap);
      });
    }
    expect(read).toBeGreaterThan(1);
    return gaps;
  };

  it.each(OTHERS)('%s: the hands that treat are on the body, pulled first or not', (who) => {
    // A child is so low that one arm is at its full stretch and still short.
    const most = who === 'civilian_child' ? 0.11 : 0.08;
    for (const pulled of [true, false]) for (const [h, gap] of treatingHands(who, pulled).entries()) expect(gap, `hand ${h}, ${pulled ? 'pulled' : 'where he fell'}`).toBeLessThan(most);
  });

  it('control: with the hands where the clip has them over the soldier, they are in the air', () => {
    const off = (p: Privates): void => { p.restOnHim = () => {}; };
    expect(Math.max(...treatingHands('office_worker', true, off))).toBeGreaterThan(0.13);
    expect(Math.max(...treatingHands('civilian_child', true, off))).toBeGreaterThan(0.13);
  });

  it('the hands come down onto the body without a snap, and a paused frame leaves them there', () => {
    const { priv, medic, sim, step } = rescue('office_worker', { quiet: true, untilS: 0.05, at: [9.6, 5.9] });
    const team = priv.meshUnitEntities.get(medic)!;
    const hands = () => team.squad!.figures.flatMap((f) => f.hands ?? []);
    let was = new Map<unknown, V>();
    let moved = 0;
    for (let k = 0; k < 40 && sim.state.medState[medic] === MED_TREATING; k++) {
      for (const h of hands()) {
        const before = was.get(h) ?? new THREE.Vector3();
        expect(h.by.distanceTo(before) * 3, `tick ${k}`).toBeLessThan(0.075);
        moved = Math.max(moved, h.by.length() * 3);
      }
      was = new Map(hands().map((h) => [h, h.by.clone()]));
      if (k === 30) {
        const at = (): V[] => { team.root.updateMatrixWorld(true); return hands().map((h) => h.tip.clone().applyMatrix4(h.fore.matrixWorld).multiplyScalar(3)); };
        priv.updateMeshUnits(1, 0);
        const lay = at();
        for (let n = 0; n < 20; n++) priv.updateMeshUnits(1, 0);
        at().forEach((p, h) => expect(p.distanceTo(lay[h]), `hand ${h}`).toBeLessThan(0.002));
      }
      step();
    }
    expect(moved).toBeGreaterThan(0.08);
  });

  /** Metres he goes with his nape under 0.3 m, over 0.6 m, and in all; and how often he goes down. */
  const ways = (f: readonly Frame[]): { lying: number; walking: number; falls: number } => {
    const out = { lying: 0, walking: 0, falls: 0 };
    for (let k = 1; k < f.length; k++) {
      const d = Math.hypot(f[k].at.x - f[k - 1].at.x, f[k].at.z - f[k - 1].at.z);
      if (f[k].neck.y < 0.3) out.lying += d;
      if (f[k].neck.y > 1) out.walking += d;
      if (f[k].neck.y < 0.3 && f[k - 1].neck.y >= 0.3) out.falls++;
    }
    return out;
  };

  it('a civilian who lies in poor cover and makes for better gets up for it, and falls again', () => {
    const { frames, priv, sim, man } = rescue('farm_worker', { quiet: true, at: [2.5, 12.5], untilS: 9, each: (_, s) => { s.setCover(11, 5, 1); if (s.tickCount > 80) s.setCover(13, 5, 3); } });
    expect(Math.floor(fx.toNumber(sim.state.posX[man]))).toBe(13);
    expect(faults(frames, 'farm_worker').filter((x) => x !== 'jumps' && x !== 'not lying')).toEqual([]);
    const w = ways(frames);
    expect(w.falls).toBe(2);
    expect(w.walking).toBeGreaterThan(8);
    expect(w.lying).toBeLessThan(0.6);
    expect(frames.at(-1)!.neck.y).toBeLessThan(0.3);
    expect(priv.ownCasualties.get(man)!.root.getObjectByName('own_casualty')!.children.some((c) => c.name === 'own_casualty')).toBe(false);
  });

  it('a civilian killed while getting up is not left standing as they fade', () => {
    for (const late of [false, true]) {
      const { priv, sim, man, step } = rescue('farm_worker', { quiet: true, at: [2.5, 12.5], untilS: 3, each: (_, s) => { s.setCover(11, 5, 1); } });
      expect(priv.ownCasualties.get(man)!.fallen).toBe(FALL_S);
      sim.setCover(13, 5, 3);
      for (let k = 0; k < 60; k++) {
        const own = priv.ownCasualties.get(man);
        if (own && own.fallen < FALL_S * (late ? 0.4 : 0.95)) break;
        step();
      }
      const own = priv.ownCasualties.get(man)!;
      expect(own.fallen).toBeGreaterThan(0);
      sim.debugKill(man);
      step();
      const dead = priv.meshDying.find((d) => d.entity.root === own.root)!;
      expect(dead).toBeDefined();
      own.root.updateMatrixWorld(true);
      const neck = own.root.getObjectByName('neck')!.getWorldPosition(new THREE.Vector3()).y * 3;
      if (late) expect(own.root.getObjectByName('own_casualty')).toBeUndefined(); // he falls by his own clip
      else expect(neck).toBeLessThan(0.3);
    }
  });

  it('the farm worker\'s hoe stays where he fell, from the pull until after he is delivered', () => {
    const seen: { state: string; hoe: boolean; left: number }[] = [];
    let [lay, stayed] = [null as V | null, null as V | null];
    const { priv, sim, man, step } = rescue('farm_worker', {
      each: (p) => {
        const root = p.meshUnitEntities.get(man0(p))?.root;
        if (!root) return;
        const left = p.scene.children.filter((c) => c.name === 'left_behind');
        seen.push({ state: p.ownCasualties.get(man0(p))?.held ?? 'none', hoe: root.getObjectByName('wood')!.visible, left: left.length });
        if (left.length === 0) lay = root.position.clone();
        else stayed = left[0].position.clone();
      },
    });
    expect(seen.filter((s) => s.state === 'drag').length).toBeGreaterThan(3);
    expect(seen.filter((s) => s.state === 'carry').length).toBeGreaterThan(3);
    // The sim's tick comes before the frame, so the first look at a new hold is the next one's.
    for (const s of seen) if (s.state !== 'none') expect(s.hoe).toBe(s.left === 0);
    expect(seen.some((s) => s.hoe && s.state === 'ground')).toBe(true);
    for (const s of seen.filter((x) => x.state === 'drag' || x.state === 'carry')) expect(s).toMatchObject({ hoe: false, left: 1 });
    expect(stayed!.distanceTo(lay!)).toBeLessThan(0.02);
    expect(stayed!.y).toBe(lay!.y);
    for (let k = 0; k < 400 && sim.state.alive[man] === 1; k++) step();
    expect(sim.state.alive[man]).toBe(0);
    step();
    expect(priv.scene.children.filter((c) => c.name === 'left_behind').length).toBe(1);
  });

  /** Whether anything that is drawn of `root`, his outline too, has a point of the hoe. */
  const drawsHoe = (root: THREE.Object3D): boolean => {
    const key = (g: THREE.BufferGeometry, i: number): string => [0, 1, 2].map((k) => g.getAttribute('position').getComponent(i, k)).join();
    const each = (g: THREE.BufferGeometry): string[] => Array.from({ length: g.getAttribute('position').count }, (_, i) => key(g, i));
    const hoe = new Set(['wood', 'metal'].flatMap((n) => each(whole.get((root.getObjectByName(n) as THREE.Mesh).geometry)!)));
    let [found, outlines] = [false, 0];
    root.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.userData.rl_silhouette === true) outlines++;
      if (each(whole.get(m.geometry)!).some((k) => hoe.has(k))) found = true;
    });
    expect(outlines).toBe(found ? 2 : 1); // his own, and one for all of the hoe
    return found;
  };
  /** Until the medics pull him. */
  const pulled = (o: Parameters<typeof rescue>[1] = {}): ReturnType<typeof rescue> & { root: () => THREE.Object3D; left: () => THREE.Object3D[] } => {
    const x = rescue('farm_worker', { untilS: 0.05, ...o });
    for (let k = 0; k < 200 && x.priv.ownCasualties.get(x.man)?.held !== 'drag'; k++) x.step();
    return { ...x, root: () => x.priv.meshUnitEntities.get(x.man)!.root, left: () => x.priv.scene.children.filter((c) => c.name === 'left_behind') };
  };

  it('behind a building the farm worker\'s outline has no hoe in his hand once it lies on the ground', () => {
    const { priv, man, step } = rescue('farm_worker', { untilS: 0.05 });
    const root = priv.meshUnitEntities.get(man)!.root;
    expect(drawsHoe(root)).toBe(true); // control: he has it until they take him
    for (let k = 0; k < 200 && priv.ownCasualties.get(man)?.held !== 'drag'; k++) step();
    expect(priv.leftBehind.size).toBe(1);
    expect(drawsHoe(root)).toBe(false);
  });

  it('the hoe lies the way he fell, whichever way he stood', () => {
    for (const facing of [0x1500, 0x9000]) {
      let lay = NaN;
      const { priv, man, left } = pulled({ facing, each: (p) => {
        const e = p.meshUnitEntities.get(man0(p));
        if (e && p.leftBehind.size === 0) lay = e.root.rotation.y;
      } });
      expect(priv.ownCasualties.get(man)!.held).toBe('drag');
      const off = left()[0].rotation.y - lay;
      expect(Math.abs(Math.sin(lay))).toBeGreaterThan(0.3); // not a way a missing turn would get right
      expect(Math.cos(off)).toBeGreaterThan(0.999);
    }
  });

  it('the hoe on the ground is in no fog, not for one frame, and in no ground photograph', () => {
    const shown: boolean[] = [];
    const fog = pulled({ tweak: (p) => {
      const sees = p.fogVisibleAt.bind(p);
      p.fogVisibleAt = (x, y) => (p.takeHolds.size > 0 ? false : sees(x, y));
      const draws = p.drawOwnCasualties.bind(p);
      p.drawOwnCasualties = (dt) => { draws(dt); for (const l of p.leftBehind.values()) shown.push(l.visible); };
    } });
    expect(fog.left().length).toBe(1);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).not.toContain(true);

    const { priv, left } = pulled();
    expect(left().map((l) => l.visible)).toEqual([true]);
    const restore = priv.hideForGroundPhoto(); // no frame is drawn in between
    expect(left().map((l) => l.visible)).toEqual([false]);
    restore();
    expect(left().map((l) => l.visible)).toEqual([true]);
  });

  it('a model that is loaded again has the hoe on the ground, or in his hand once he walks, and never both', () => {
    const { priv, sim, man, medic, step, root, left } = pulled();
    const reload = (): void => {
      const was = root();
      was.removeFromParent();
      priv.meshUnitEntities.delete(man);
      step();
      expect(root()).not.toBe(was);
    };
    reload();
    expect(left().length).toBe(1);
    expect(root().getObjectByName('wood')!.visible).toBe(false);
    sim.debugKill(medic);
    step();
    const x = Math.floor(sim.state.posX[man] / 65536), y = Math.floor(sim.state.posY[man] / 65536);
    sim.setCover(x + 1, y, 3);
    step();
    step();
    expect(left().length).toBe(1);
    reload(); // as he sets off
    expect(left().length).toBe(0);
    expect(root().getObjectByName('wood')!.visible).toBe(true);
  });

  it('nothing of the hoe is left when the renderer goes', () => {
    const { priv, left } = pulled();
    let freed = 0;
    for (const m of left()[0].children) (m as THREE.Mesh).geometry.addEventListener('dispose', () => freed++);
    priv.dispose();
    expect(freed).toBe(2);
    expect(left()).toEqual([]);
    expect(priv.leftBehind.size).toBe(0);
  });

  it('put down by medics who die and walked on by the rules, the farm worker has his hoe again', () => {
    const { priv, sim, man, medic, step } = rescue('farm_worker', { untilS: 0.05 });
    for (let k = 0; k < 200 && priv.ownCasualties.get(man)?.held !== 'drag'; k++) step();
    for (let k = 0; k < 6; k++) step();
    sim.debugKill(medic);
    step();
    expect(priv.scene.children.some((c) => c.name === 'left_behind')).toBe(true);
    const x = Math.floor(sim.state.posX[man] / 65536), y = Math.floor(sim.state.posY[man] / 65536);
    sim.setCover(x + 1, y, 3);
    for (let k = 0; k < 90 && priv.leftBehind.size > 0; k++) step();
    expect(priv.leftBehind.size).toBe(0);
    expect(priv.scene.children.some((c) => c.name === 'left_behind')).toBe(false);
    expect(priv.meshUnitEntities.get(man)!.root.getObjectByName('wood')!.visible).toBe(true);
  });

  it('back on their feet after the stretcher, the medics have the hands of their clip', () => {
    const { priv, medic } = rescue('office_worker');
    expect(priv.meshUnitEntities.get(medic)!.squad!.figures.flatMap((f) => f.hands ?? []).map((h) => h.by.length())).toEqual([0, 0, 0, 0]);
  });

  it('a civilian left by the medics who treated them gets up for cover', () => {
    let treated = 0;
    let faced: number | null = null;
    let turned = 0;
    const { frames } = rescue('civilian_woman', { quiet: true, at: [9.6, 5.9], untilS: 7, each: (p, s, medic) => {
      // Which way she faces while she is up, from shoulder to shoulder.
      const root = p.meshUnitEntities.get(2)!.root;
      root.updateMatrixWorld(true);
      const [l, r, neck] = ['LeftArm', 'RightArm', 'neck'].map((n) => root.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()).multiplyScalar(3));
      const now = Math.atan2(r.z - l.z, r.x - l.x);
      if (faced !== null) turned = Math.max(turned, Math.acos(Math.cos(now - faced)));
      faced = neck.y > 0.9 ? now : null;
      if (treated < 25 && s.state.medState[medic] === MED_TREATING && ++treated === 25) {
        s.setCover(11, 5, 3);
        s.queueCommand({ kind: 'move', ids: [medic], x: fx.from(2.5), y: fx.from(12.5) });
      }
    } });
    expect(treated).toBe(25);
    expect(turned).toBeLessThan(0.8);
    expect(faults(frames, 'civilian_woman').filter((x) => x !== 'jumps' && x !== 'not lying')).toEqual([]);
    const w = ways(frames);
    expect(w.falls).toBe(2);
    expect(w.walking).toBeGreaterThan(2);
    expect(w.lying).toBeLessThan(0.6);
  });

  /** Whether the medics' rig draws the soldier of their own file. */
  const soldierShown = (rig: THREE.Object3D): boolean => {
    rig.updateMatrixWorld(true);
    return rig.getObjectByName('med_a_casualty')!.scale.x > 0.5 && casualtyMeshes(rig).some((m) => m.visible);
  };

  const putAway = (rig: THREE.Object3D): boolean => (casualtyMeshes(rig)[0] as THREE.Object3D & { putAway?: boolean }).putAway === true;

  it('medics who take a KDF soldier next, between two frames, have their own man at once', () => {
    const { priv, sim, man, medic, draw } = rescue('civilian_woman');
    const rig = priv.meshUnitEntities.get(medic)!.root;
    expect(putAway(rig)).toBe(true);
    sim.state.carriedBy[man] = -1;
    sim.state.medTarget[medic] = [...sim.state.alive].findIndex((a, i) => a === 1 && i !== man && i !== medic);
    draw();
    expect(putAway(rig)).toBe(false);
  });

  it('handed over, no soldier is left on the stretcher and nobody fades on the ground; then the medics have their own man back', () => {
    const { priv, sim, man, medic, step } = rescue('civilian_woman');
    const rig = priv.meshUnitEntities.get(medic)!.root;
    priv.evacuated.add(man); // as a mission that counts the rescued says it
    let after = 0;
    for (let k = 0; k < 600 && after < 20; k++) {
      step();
      expect(soldierShown(rig), `tick ${k}`).toBe(false);
      expect([priv.meshDeparting.length, priv.meshDying.length], `tick ${k}`).toEqual([0, 0]);
      if (sim.state.alive[man] === 0) after++;
    }
    expect(after).toBe(20);
    expect(putAway(rig)).toBe(false);
  });

  it('in the tick his carriers are shot he is already on the ground, and no soldier falls with them', () => {
    const { priv, sim, man, medic, draw } = rescue('civilian_woman');
    const [rig, root] = [priv.meshUnitEntities.get(medic)!.root, priv.meshUnitEntities.get(man)!.root];
    sim.state.alive[medic] = 0; // as the shot leaves it until the next tick
    expect(sim.state.carriedBy[man]).toBe(medic);
    draw();
    root.updateMatrixWorld(true);
    expect(root.visible).toBe(true);
    expect(root.getObjectByName('neck')!.getWorldPosition(new THREE.Vector3()).y * 3).toBeLessThan(0.3);
    expect(soldierShown(rig)).toBe(false);
  });

  it('a Sarim fighter whose medics died is left to his own clip, and is taken again the way he lies', () => {
    const { priv, sim, man, medic, step } = rescue('wounded_sarim');
    const root = priv.meshUnitEntities.get(man)!.root;
    sim.debugKill(medic);
    for (let k = 0; k < 8; k++) step();
    expect(priv.handsFull.size).toBe(0);
    expect(priv.ownCasualties.has(man)).toBe(false);
    expect(root.getObjectByName('own_casualty')).toBeUndefined();
    expect(priv.headYaw(man, 1.25)).toBe(1.25);
  });
});
