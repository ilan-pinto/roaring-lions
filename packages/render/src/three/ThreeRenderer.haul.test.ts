/**
 * GH-3158: a fallen man is pulled to the medics' hands, drawn whole from the moment he goes aboard.
 *
 * Read on the shipped GLBs through the real snapshot and draw loop, with the real sim deciding the drag. Two scenes: a medic
 * who drags him some way, and one already standing where he means to go, whose drag lasts a single tick (the correction of
 * 24 Dec: a haul keyed on the drag state is cut off exactly there).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MED_DRAGGING, MED_TREATING, Sim, fx, type Fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { CASUALTY_BONE_SUFFIX, HAUL_S, type HaulLines, type Hauls } from './units/haul';
import { parseGlbHeadless } from './units/headless-gltf';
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
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  hauls: Hauls;
  haulLines: HaulLines | null;
  updateMeshUnits(alpha: number, dtMs: number): void;
  teamRing: SelectionRingBatch;
  updateOverlays(alpha: number): void;
  tendedMan(w: number, x: number, y: number, alpha: number): unknown;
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
/** Reaches 8 tiles and does nothing when it hits, so the nearest safe tile is just past 8 tiles from him. */
const GUNNER: UnitTypeJson = {
  ...QUIET, id: 'hl_gun',
  weapons: [{ id: 'g', type: 'small_arms', range_tiles: 8, effective_range_tiles: 8, accuracy: 0.01, penetration: 0, damage: 0, suppression: 0, rof_per_min: 6 }],
};

const templates = new Map<string, readonly MeshUnitTemplate[]>();
beforeAll(async () => {
  for (const id of ['inf_medic_squad', 'wounded_kdf']) {
    const gltf = await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${id}.glb`));
    templates.set(id, [buildMeshUnitTemplate(gltf, 'kdf', `${id}.glb`, TEXTURED_INFANTRY_TYPES.has(id))]);
  }
});

const FRAMES = 3;

interface Frame {
  readonly t: number;
  readonly state: number;
  /** The wounded man's own figure: drawn or not, its clip, where. */
  readonly man: { readonly shown: boolean; readonly clip: string | null; readonly x: number; readonly y: number; readonly yaw: number };
  /** The casualty in the medics' own rig: his bone's scale. */
  readonly inHands: number;
  readonly lines: number;
  /** The faint team ring is drawn for him, and whether he is aboard. */
  readonly ringed: boolean;
  readonly aboard: boolean;
  readonly medic: { readonly x: number; readonly y: number; readonly yaw: number; readonly clip: string | null };
  /** Each medic in the casualty's own frame, metres (along: towards his head; side: his right), how far off facing him he
   *  is drawn (radians), and his clip. */
  readonly medics: readonly { readonly along: number; readonly side: number; readonly off: number; readonly twisted: boolean; readonly clip: string | null; readonly x: number; readonly z: number }[];
}

/** The man lies at (9.5, 5.5), the enemy 7 tiles east of him; plays from the tick he is taken aboard, 3 frames a tick. */
function play(medicAt: readonly [number, number], ticks: number, tweak: (p: Privates) => void = () => {}, fallsLate = false): Frame[] {
  const sim = new Sim({ seed: 0x3158_0001, width: 20, height: 12, capacity: 32 });
  const types = new Map<string, number>();
  const put = (t: UnitTypeJson, side: number, x: number, y: number): number => {
    if (!types.has(t.id)) types.set(t.id, sim.addUnitType(t));
    return sim.spawn(types.get(t.id)!, side, fx.from(x), fx.from(y));
  };
  put(WOUNDED, 0, 0.5, 0.5);
  sim.debugKill(0);
  const enemy = put(GUNNER, 1, 16.5, 5.5);
  const squad = put(BLEEDER, 0, 9.5, 5.5);
  const fall = (): void => {
    (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(squad, fx.fromInt(100), enemy);
    sim.state.facing[man] = 0x4000; // a quarter turn off the way they drag him
  };
  const man = fallsLate ? sim.entityCount + 1 : sim.entityCount;
  if (!fallsLate) fall();
  const medic = put(MEDIC, 0, medicAt[0], medicAt[1]);
  const contact = (sim as unknown as { contact: Int32Array }).contact;
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Privates;
  for (const [id, t] of templates) priv.meshUnitTemplates.set(id, t);
  tweak(priv);
  const ringed: number[] = [];
  const push = priv.teamRing.push.bind(priv.teamRing);
  priv.teamRing.push = (at, sampleY, key) => {
    ringed.push(key ?? -1);
    return push(at, sampleY, key);
  };
  const frame = (alpha: number): void => {
    priv.updateMeshUnits(alpha, 50 / FRAMES);
    ringed.length = 0;
    priv.updateOverlays(alpha);
  };
  const tick = (): void => {
    contact[enemy] = 65536; // side 0 knows him
    sim.tick();
    renderer.snapshot();
  };
  renderer.snapshot(); // he has lain there since before the medic reaches him
  if (fallsLate) fall(); // ... or falls now, and is taken in the same tick
  frame(1);
  let guard = 0;
  while (sim.state.medState[medic] !== MED_DRAGGING) {
    if (guard++ > 400) throw new Error('no drag');
    tick();
    for (let k = 1; k <= FRAMES; k++) if (sim.state.medState[medic] !== MED_DRAGGING) frame(k / FRAMES);
  }
  const out: Frame[] = [];
  for (let n = 0; n < ticks; n++) {
    if (n > 0) tick();
    for (let k = n === 0 ? 0 : 1; k <= FRAMES; k++) {
      frame(k / FRAMES);
      const m = priv.meshUnitEntities.get(man)!;
      const t = priv.meshUnitEntities.get(medic)!;
      let bone: THREE.Object3D | null = null;
      t.root.traverse((o) => {
        if (o.name.endsWith(CASUALTY_BONE_SUFFIX)) bone = o;
      });
      out.push({
        t: (n + k / FRAMES) * 0.05,
        state: sim.state.medState[medic],
        man: { shown: m.root.visible, clip: m.currentClip, x: m.root.position.x, y: m.root.position.z, yaw: m.root.rotation.y },
        inHands: bone === null ? NaN : (bone as THREE.Object3D).scale.x,
        lines: priv.haulLines?.mesh.visible === true ? priv.haulLines.mesh.count : 0,
        ringed: ringed.includes(man),
        aboard: sim.state.carriedBy[man] >= 0,
        medic: { x: t.root.position.x, y: t.root.position.z, yaw: t.root.rotation.y, clip: t.currentClip },
        medics: t.squad!.figures.map((f) => {
          t.root.updateMatrixWorld(true);
          // Read off the drawn figure: his rest slot carried by his group, and where his own +x points.
          const at = f.group!.localToWorld(f.slot.clone());
          const ahead = f.group!.localToWorld(f.slot.clone().setX(f.slot.x + 1)).sub(at);
          const dx = (at.x - m.root.position.x) * 3;
          const dz = (at.z - m.root.position.z) * 3;
          const c = Math.cos(m.root.rotation.y);
          const s = Math.sin(m.root.rotation.y);
          const side = dx * s + dz * c;
          // Facing him is facing his long axis from the side he is on.
          const toX = -Math.sign(side) * s;
          const toZ = -Math.sign(side) * c;
          return { along: dx * c - dz * s, side, off: Math.acos(Math.min(1, (ahead.x * toX + ahead.z * toZ) / Math.hypot(ahead.x, ahead.z))), twisted: f.turned, clip: f.player!.currentClip, x: at.x * 3, z: at.z * 3 };
        }),
      });
    }
  }
  return out;
}

/** What is wrong with a pull, by name. `whole` is how long it has to last. */
function faults(f: readonly Frame[], whole = HAUL_S): string[] {
  const out = new Set<string>();
  const pull = f.filter((x) => x.t < whole - 1e-6);
  const after = f.filter((x) => x.t > whole + 1e-6);
  if (Math.hypot(f[0].man.x - 9.5, f[0].man.y - 5.5) > 0.01) out.add('does not start where he lay');
  if (pull.some((x) => !x.man.shown)) out.add('hidden during the pull');
  if (pull.some((x) => x.man.clip !== 'idleWounded')) out.add('not lying during the pull');
  if (pull.some((x) => x.lines !== 2)) out.add('no lines during the pull');
  if (f.some((x) => x.aboard && x.ringed)) out.add('his own ring while aboard');
  if (after.some((x) => x.lines !== 0)) out.add('lines after the pull');
  if (f.some((x) => x.man.shown && x.inHands > 0.001)) out.add('drawn twice');
  if (after.some((x) => !x.man.shown && x.inHands < 0.999)) out.add('drawn nowhere');
  const gap = (x: Frame): number => Math.hypot(x.man.x - x.medic.x, x.man.y - x.medic.y);
  if (gap(pull[pull.length - 1]) > 0.05) out.add('not at their hands at the end');
  const off = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  if (off(pull[pull.length - 1].man.yaw, pull[pull.length - 1].medic.yaw) > 0.15) out.add('not in line with them at the end');
  for (let k = 1; k < f.length; k++) {
    if (f[k].man.shown && f[k - 1].man.shown && off(f[k].man.yaw, f[k - 1].man.yaw) > 0.35) out.add('swings round at once');
    if (f[k].man.shown && f[k - 1].man.shown && Math.hypot(f[k].man.x - f[k - 1].man.x, f[k].man.y - f[k - 1].man.y) > 0.25) out.add('jumps');
  }
  return [...out].sort();
}

describe('a fallen man is pulled to the medics` hands (GH-3158)', () => {
  it('a drag of some way: he slides in lying, on two lines, for the whole half second, then their own rig has him', () => {
    const f = play([5.5, 5.5], 30);
    expect(faults(f)).toEqual([]);
    expect(f.at(-1)!.state).toBe(MED_DRAGGING);
    expect(f.at(-1)!.medic.clip).toBe('drag');
    expect(f.at(-1)!.man.shown).toBe(false);
    expect(f.at(-1)!.inHands).toBe(1);
  });

  it('a drag of one tick draws the whole pull all the same, and he then lies where they treat him', () => {
    const f = play([8.5, 4.5], 30);
    expect(f.filter((x) => x.state === MED_DRAGGING).length).toBeLessThanOrEqual(FRAMES + 1);
    expect(f.at(-1)!.state).toBe(MED_TREATING);
    expect(faults(f)).toEqual([]);
    expect(f.at(-1)!.man.shown).toBe(true);
  });

  it('a man who falls beside the medic and is taken in the same tick is pulled from where he fell', () => {
    const f = play([8.5, 4.5], 30, undefined, true);
    expect(faults(f)).toEqual([]);
  });

  it('the team faces the way it goes during the drag, and he does not swing round once put down', () => {
    const f = play([5.5, 5.5], 90);
    const drag = f.filter((x) => x.state === MED_DRAGGING);
    const at = (t: number): Frame => drag.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    const last = drag.at(-1)!;
    const mid = at(last.t - 0.5);
    const travel = -Math.atan2(last.medic.y - mid.medic.y, last.medic.x - mid.medic.x);
    const off = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    expect(off(last.medic.yaw, travel)).toBeLessThan(0.1);
    const down = f.filter((x) => x.state === MED_TREATING);
    expect(down.length).toBeGreaterThan(10);
    expect(down.every((x) => x.man.shown && x.inHands < 0.001)).toBe(true);
    for (const x of down) expect(off(x.man.yaw, down[0].man.yaw)).toBeLessThan(0.02);
    expect(off(down[0].man.yaw, last.medic.yaw)).toBeLessThan(0.1);
    expect(Math.hypot(down[0].man.x - last.medic.x, down[0].man.y - last.medic.y)).toBeLessThan(0.1);
  });

  it('put down, he is treated from both sides: each medic steps to his own, on his feet, and kneels facing him', () => {
    // The offset a figure carries from an earlier casualty is dropped with the drag: seeded here, it must change nothing.
    const seeded = (p: Privates): void => {
      const draw = p.updateMeshUnits.bind(p);
      p.updateMeshUnits = (alpha, dtMs) => {
        for (const e of p.meshUnitEntities.values()) if (e.squad?.asOne) for (const g of e.squad.figures) g.tendX = 2;
        draw(alpha, dtMs);
      };
    };
    const f = play([5.5, 5.5], 110, seeded).filter((x) => x.state === MED_TREATING);
    expect(f.length).toBeGreaterThan(90);
    for (const x of f.filter((y) => y.t > f[0].t + 1.25)) {
      expect(Math.sign(x.medics[0].side)).toBe(-Math.sign(x.medics[1].side));
      for (const m of x.medics) {
        expect(Math.abs(Math.abs(m.side) - 0.75)).toBeLessThan(0.05);
        expect(Math.abs(m.along - 0.5)).toBeLessThan(0.05);
        expect(m.off).toBeLessThan(0.05);
        expect(m.clip).toBe('treat');
        expect(m.twisted).toBe(false); // his body faces the casualty, and his chest with it
      }
    }
    for (const m of f[0].medics) {
      expect(m.off).toBeGreaterThan(1); // from the way they dragged him ...
      expect(Math.abs(m.side)).toBeLessThan(0.5); // ... and from where they stood
    }
    for (let k = 1; k < f.length; k++) {
      for (const j of [0, 1]) {
        const step = Math.hypot(f[k].medics[j].x - f[k - 1].medics[j].x, f[k].medics[j].z - f[k - 1].medics[j].z);
        expect(step).toBeLessThan(0.05); // 60 frames a second: 3 m/s at most, no jump
        expect(Math.abs(f[k].medics[j].off - f[k - 1].medics[j].off)).toBeLessThan(0.15); // and no swing
        if (step > 0.015) expect(f[k].medics[j].clip).toBe('move');
      }
    }
  });

  it('a team treating him from further off keeps its places', () => {
    let p: Privates | null = null;
    const f = play([5.5, 5.5], 110, (q) => { p = q; }).at(-1)!;
    const man = 3; // the placeholder, the enemy, the squad, then him
    expect((p as unknown as Privates).tendedMan(man, f.man.x + 0.4, f.man.y, 1)).not.toBeNull();
    expect((p as unknown as Privates).tendedMan(man, f.man.x + 0.6, f.man.y, 1)).toBeNull();
  });

  it('control: without the kneeling places both kneel on him, facing the same way', () => {
    const f = play([5.5, 5.5], 110, (p) => { p.tendedMan = () => null; }).filter((x) => x.state === MED_TREATING);
    const last = f.at(-1)!.medics;
    expect(Math.min(...last.map((m) => Math.abs(m.side)))).toBeLessThan(0.6);
    expect(Math.max(...last.map((m) => m.off))).toBeGreaterThan(1);
  });

  it('control: without the pull he is gone at once; cut short at the end of the drag, the one-tick drag breaks', () => {
    expect(faults(play([5.5, 5.5], 30, (p) => { p.hauls.begin = () => {}; }))).toEqual(
      expect.arrayContaining(['hidden during the pull', 'no lines during the pull']));
    expect(faults(play([8.5, 4.5], 30, (p) => { p.hauls.durationS = 0.05; }))).toEqual(
      expect.arrayContaining(['jumps', 'no lines during the pull']));
    expect(faults(play([5.5, 5.5], 30, (p) => { p.hauls.pulledBy = () => false; }))).toContain('drawn twice');
  });
});
