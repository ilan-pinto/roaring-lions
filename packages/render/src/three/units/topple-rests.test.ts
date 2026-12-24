/**
 * GH-3147: where a toppled body comes to rest, on the shipped files.
 *
 * The cut from a topple to the wreck (GH-3135 made it one frame, turned once) still moved the body: measured on every
 * shipped file that topples, a man's wreck lay 0.8 to 1 m back from where he landed and a third of a metre higher, and
 * the two files whose wreck is a machine were turned to the fall as if they were men.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { plainTemplate, shippedFigures, type ShippedFigure } from './held-figure.test-support';
import { applyMeshClip } from './mesh-clip';
import {
  WRECK_KEEPS_HEADING,
  beginMeshDeath,
  liveFigureRoots,
  stepMeshDeath,
  type DyingMeshUnit,
  type KillerRef,
  type MeshDeathEnv,
} from './mesh-death';
import { instantiateMeshUnit, type MeshUnitEntity } from './mesh-unit';

const FIGURES = shippedFigures();
const figure = (id: string): ShippedFigure => {
  const f = FIGURES.find((x) => x.id === id);
  if (!f) throw new Error(`no shipped figure file ${id}`);
  return f;
};
/** The unit stands at world (3, 3) facing +x; the killers are in front, behind, to each side, and nobody. */
const KILLERS: readonly (readonly [string, KillerRef | null])[] = [
  ['in front', { x: 5, y: 3 }],
  ['behind', { x: 1, y: 3 }],
  ['to one side', { x: 3, y: 5 }],
  ['to the other', { x: 3, y: 1 }],
  ['nobody', null],
];
const env = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

/**
 * Turns each squad figure about its own slot by its entry of `turns` (radians), as the renderer does for a man who faces
 * off his unit's heading (`ThreeRenderer`, the squad placement: the group at `slot - R(turn) slot`, turned by `turn`).
 * Returns how many it turned.
 */
function turnFigures(e: MeshUnitEntity, turns: readonly number[]): number {
  let turned = 0;
  for (const f of e.squad?.figures ?? []) {
    if (!f.group) continue;
    const turn = turns[f.index % turns.length];
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    f.group.position.set(f.slot.x - (f.slot.x * c + f.slot.z * s), 0, f.slot.z - (-f.slot.x * s + f.slot.z * c));
    f.group.rotation.set(0, turn, 0);
    turned++;
  }
  e.root.updateMatrixWorld(true);
  return turned;
}

/** Kills `f` standing and steps it at `fps` until its wreck has settled. */
async function wrecked(
  f: ShippedFigure,
  killer: KillerRef | null,
  fps = 60,
  turns: readonly number[] | null = null
): Promise<{ e: MeshUnitEntity; d: DyingMeshUnit }> {
  const scene = new THREE.Scene();
  const e = instantiateMeshUnit(await plainTemplate(f), f.id);
  e.root.position.set(3, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, 'idle', { cut: true });
  e.mixer.update(0.2);
  if (turns) turnFigures(e, turns);
  const d = beginMeshDeath(e, 5, killer);
  expect(d.phase, `${f.id} topples`).toBe('toppling');
  let out = stepMeshDeath(d, 1 / fps, env(scene));
  for (let k = 0; k < 20 * fps && out === 'fading'; k++) out = stepMeshDeath(d, 1 / fps, env(scene));
  expect(out, `${f.id}: the death never ended`).not.toBe('fading');
  e.root.updateMatrixWorld(true);
  return { e, d };
}

/** The world heading (about the upright axis, radians) of every parentless bone that is shown, by name. */
function headings(e: MeshUnitEntity): Map<string, number> {
  const out = new Map<string, number>();
  const x = new THREE.Vector3();
  e.root.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone || (b.parent as THREE.Bone | null)?.isBone || b.scale.x <= 0.5) return;
    x.set(1, 0, 0).applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()));
    out.set(b.name, Math.atan2(-x.z, x.x));
  });
  return out;
}

/** Where every parentless bone that is shown stands, in world units, by name. */
function places(e: MeshUnitEntity): Map<string, THREE.Vector3> {
  const out = new Map<string, THREE.Vector3>();
  e.root.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone || (b.parent as THREE.Bone | null)?.isBone || b.scale.x <= 0.5) return;
    out.set(b.name, b.getWorldPosition(new THREE.Vector3()));
  });
  return out;
}

/** Literals, not read from the code under test. */
const MACHINES = ['moto_rpg', 'ugv_recon_dog'] as const;

const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('a machine that topples leaves its wreck as it stood, not turned to the fall (GH-3147)', () => {
  it('names the two shipped files whose wreck is a machine, and both are there and topple', async () => {
    expect([...WRECK_KEEPS_HEADING].sort()).toEqual([...MACHINES]);
    for (const id of MACHINES) await wrecked(figure(id), null);
  });

  it.each(MACHINES)('%s: the wreck rests at one heading and on one spot whoever killed it, at 20, 60 and 144 fps', async (id) => {
    const first = (await wrecked(figure(id), { x: 1, y: 3 })).e;
    const reference = headings(first);
    const stands = places(first);
    expect(reference.size, id).toBeGreaterThan(0);
    for (const fps of [20, 60, 144]) {
      for (const [name, killer] of KILLERS) {
        const e = (await wrecked(figure(id), killer, fps)).e;
        const got = headings(e);
        expect([...got.keys()], `${id}, killer ${name}`).toEqual([...reference.keys()]);
        for (const [bone, h] of got)
          expect(turn(h, reference.get(bone) ?? NaN), `${id} ${bone}, killer ${name}, ${fps} fps`).toBeLessThan(1e-6);
        // And where it stood: a man's wreck is put where he landed, a machine's is not moved.
        for (const [bone, at] of places(e))
          expect(
            at.distanceTo(stands.get(bone) ?? new THREE.Vector3(NaN)),
            `${id} ${bone}, killer ${name}, ${fps} fps`
          ).toBeLessThan(1e-6);
      }
    }
  });

  it('a man is still turned to his fall: the same reading tells two killers apart on a team of men', async () => {
    const behind = headings((await wrecked(figure('rpg_team'), { x: 1, y: 3 })).e);
    const front = headings((await wrecked(figure('rpg_team'), { x: 5, y: 3 })).e);
    expect(behind.size).toBeGreaterThan(0);
    for (const [bone, h] of behind) expect(turn(h, front.get(bone) ?? NaN), bone).toBeCloseTo(Math.PI, 5);
  });
});

/** Metres to a world unit: a tile is 3 m (a literal, not the renderer's own constant). */
const M = 3;

/** One body: the skinned vertices whose heaviest bone hangs from one parentless bone. */
interface Body {
  readonly top: THREE.Bone;
  readonly verts: (readonly [THREE.SkinnedMesh, number])[];
  /** Where its top bone stood at the kill. */
  readonly stood: THREE.Vector3;
}

function bodies(e: MeshUnitEntity): Body[] {
  e.root.updateMatrixWorld(true);
  const by = new Map<THREE.Bone, Body>();
  e.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const index = mesh.geometry.attributes.skinIndex;
    const weight = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < index.count; i++) {
      let c = 0;
      for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, c)) c = k;
      let top = mesh.skeleton.bones[index.getComponent(i, c)];
      while ((top.parent as THREE.Bone | null)?.isBone) top = top.parent as THREE.Bone;
      let body = by.get(top);
      if (!body) by.set(top, (body = { top, verts: [], stood: top.getWorldPosition(new THREE.Vector3()) }));
      body.verts.push([mesh, i]);
    }
  });
  return [...by.values()];
}

/** The lowest vertex of `b` over the ground (y = 0), in metres, and the mean of its vertices, in world units. */
function readBody(b: Body): { low: number; centre: THREE.Vector3; under: number } {
  const v = new THREE.Vector3();
  const centre = new THREE.Vector3();
  let low = Infinity;
  let under = 0;
  for (const [mesh, i] of b.verts) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    low = Math.min(low, v.y * M);
    if (v.y * M < -0.05) under++;
    centre.add(v);
  }
  return { low, centre: centre.multiplyScalar(1 / b.verts.length), under: under / b.verts.length };
}

interface Fall {
  /** Per living figure, by the name of its root: its lowest point at the kill and on every toppling frame, in metres. */
  readonly lows: Map<string, { stood: number; frames: number[]; centre: number; under: number }>;
  /** Per living figure whose wreck is another body: how far that body's centre is from where his was on the last
   *  toppling frame, on the ground plane and in height, in metres. */
  readonly cut: Map<string, { along: number; up: number }>;
  /** The most any wreck body's root moved between the frame of the cut and the end of the settle, in metres. */
  readonly drift: number;
}

/** Kills `f` standing and steps it to the frame after the cut, reading every skinned vertex on the way. */
async function fall(
  f: ShippedFigure,
  killer: KillerRef | null,
  fps = 60,
  turns: readonly number[] | null = null,
  clip: 'idle' | 'move' = 'idle'
): Promise<Fall> {
  const scene = new THREE.Scene();
  const e = instantiateMeshUnit(await plainTemplate(f), f.id);
  e.root.position.set(3, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(0.2);
  if (turns) turnFigures(e, turns);
  const all = bodies(e);
  const live = new Set(liveFigureRoots(e.root));
  const men = all.filter((b) => live.has(b.top));
  const lows = new Map(men.map((b) => [b.top.name, { stood: readBody(b).low, frames: [] as number[], centre: NaN, under: NaN }]));
  const d = beginMeshDeath(e, 5, killer);
  expect(d.phase, `${f.id} topples`).toBe('toppling');
  let last = new Map<Body, THREE.Vector3>();
  for (let k = 0; k < 20 * fps && d.phase === 'toppling'; k++) {
    stepMeshDeath(d, 1 / fps, env(scene));
    if (d.phase !== 'toppling') break;
    e.root.updateMatrixWorld(true);
    last = new Map();
    for (const b of men) {
      const r = readBody(b);
      const row = lows.get(b.top.name);
      if (row) {
        row.frames.push(r.low);
        row.centre = r.centre.y * M;
        row.under = r.under;
      }
      last.set(b, r.centre);
    }
  }
  expect(d.phase, `${f.id}: cut to its wreck`).toBe('settling');
  e.root.updateMatrixWorld(true);
  const cut = new Map<string, { along: number; up: number }>();
  const shown = all.filter((b) => b.top.scale.x > 0.5 && !live.has(b.top));
  for (const [b, centre] of last) {
    // His wreck body, by the rigs' naming: `<man>_death_root` for the man on `<man>_root`, or on his walker
    // `<man>w_root`.
    const wreck =
      shown.find((w) => w.top.name === b.top.name.replace(/_root$/, '_death_root')) ??
      shown.find((w) => w.top.name === b.top.name.replace(/w_root$/, '_death_root'));
    if (!wreck) continue;
    const now = readBody(wreck).centre;
    cut.set(b.top.name, { along: Math.hypot(now.x - centre.x, now.z - centre.z) * M, up: (now.y - centre.y) * M });
  }
  // On through the settle: a body put where he landed is put there once, however many frames the settle takes.
  const atCut = shown.map((w) => w.top.getWorldPosition(new THREE.Vector3()));
  let out = stepMeshDeath(d, 1 / fps, env(scene));
  for (let k = 0; k < 20 * fps && out === 'fading'; k++) out = stepMeshDeath(d, 1 / fps, env(scene));
  expect(out, `${f.id}: the death never ended`).not.toBe('fading');
  e.root.updateMatrixWorld(true);
  const drift = Math.max(0, ...shown.map((w, i) => w.top.getWorldPosition(new THREE.Vector3()).distanceTo(atCut[i]) * M));
  return { lows, cut, drift };
}

describe('a man who topples stays on the ground, and his wreck lies where he landed (GH-3147)', () => {
  // Every shipped file that topples into a wreck, found by killing each: a list written here would go stale.
  const topples = async (): Promise<ShippedFigure[]> => {
    const out: ShippedFigure[] = [];
    for (const f of FIGURES) {
      const t = await plainTemplate(f);
      if (!t.clips.has('wreck')) continue;
      const e = instantiateMeshUnit(t, f.id);
      applyMeshClip(e, 'idle', { cut: true });
      if (beginMeshDeath(e, 5, null).phase === 'toppling') out.push(f);
    }
    return out;
  };

  it('finds the 17 files that topple into a wreck', async () => {
    // `at_team` left the list when it got its own fall clip (GH-2955).
    expect((await topples()).map((f) => f.id)).toHaveLength(17);
  });

  it("he lands lying on the ground: his centre at a lying body's height, nothing of him resting above it", async () => {
    let seen = 0;
    let flat = 0;
    for (const f of await topples()) {
      for (const [name, killer] of KILLERS) {
        const { lows } = await fall(f, killer);
        expect(lows.size, f.id).toBeGreaterThan(0);
        for (const [man, { stood, frames, centre, under }] of lows) {
          const when = `${f.id} ${man}, killer ${name}`;
          expect(frames.length, when).toBeGreaterThan(20);
          const landed = frames.at(-1) ?? NaN;
          // The mean of his vertices, landed: where a lying body's is. Tipped about the ground under his feet with
          // nothing holding him, it was AT the ground, half of him under it.
          expect(centre, `${when}: centre landed, m`).toBeGreaterThan(0.15);
          expect(centre, `${when}: centre landed, m`).toBeLessThan(0.5);
          // He is not left resting on a limb with air under him.
          expect(landed, `${when}: lowest point landed, m`).toBeLessThan(0.03);
          // Whatever goes under the ground goes there as he tips, never deeper on the way than it ends.
          expect(Math.min(...frames), `${when}: lowest point through the fall, m`).toBeGreaterThan(
            Math.min(landed, stood, 0) - 0.03
          );
          // A frozen pose cannot fold, so a limb or a tube that points at the ground when he lands goes under it. That is
          // the small part of him: at most a fifth of his vertices more than 5 cm under (before: a third of the median
          // man, and up to nine tenths), and for many none at all.
          // Men only. A machine tipped a quarter turn stands on its nose: longer than a lying body is thick, a third of
          // the robot is under the ground with its centre at lying height. Its fall is wrong in kind until it has one of
          // its own; what is held here is that its centre meets its wreck's.
          if (!MACHINES.includes(f.id as (typeof MACHINES)[number])) {
            expect(under, `${when}: share of him over 5 cm under the ground, landed`).toBeLessThan(0.2);
            if (under === 0) flat++;
          }
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(150);
    expect(flat).toBeGreaterThan(30);
  }, 600_000);

  it.each(['wounded_kdf', 'wounded_sarim'])(
    '%s, dead in his rest pose (as placed at load), is not tipped: straight to his wreck',
    async (id) => {
      for (const [name, killer] of KILLERS) {
        const e = instantiateMeshUnit(await plainTemplate(figure(id)), id);
        e.root.position.set(3, 0, 3);
        new THREE.Scene().add(e.root);
        applyMeshClip(e, 'idle', { cut: true });
        e.mixer.update(0.2);
        const man = bodies(e).find((b) => b.top.scale.x > 0.5);
        // The file has no `idle`: asked for it, he is in his rest pose, as `settleMeshDeath` leaves him. A man on the
        // ground: tipped, his wreck would be put a body's length away.
        expect(man ? readBody(man).centre.y * M : NaN, id).toBeLessThan(0.3);
        expect(beginMeshDeath(e, 5, killer).phase, `${id}, killer ${name}`).toBe('settling');
      }
    }
  );

  // Measured before: 0.81 to 1.05 m back along the fall, and 0.2 to 0.45 m higher. Measured now, over the 165 falls of
  // the first loop at 60 fps: at most 0.44 m on the ground (half of them under 0.13 m; what is left is the two bodies'
  // different shapes, and across the fall the 0.2 to 0.3 m two files author between man and body), and 0.26 m under
  // to 0.20 m over in height. Killed on the move (the test after this one): at most 0.51 m, and 0.27 m under to 0.18 m over.
  it('the wreck body is where he landed: within 0.55 m on the ground and 0.3 m in height of his last toppling frame', async () => {
    let seen = 0;
    for (const f of await topples()) {
      if (MACHINES.includes(f.id as (typeof MACHINES)[number])) continue;
      for (const fps of [20, 60, 144]) {
        for (const [name, killer] of KILLERS) {
          const { cut, lows, drift } = await fall(f, killer, fps);
          expect(drift, `${f.id}, killer ${name}, ${fps} fps: the wreck moved after the cut, m`).toBeLessThan(1e-4);
          // Every man of the file has a wreck body that was found: none is passed over unread.
          expect([...cut.keys()].sort(), `${f.id}: the men with a wreck body`).toEqual([...lows.keys()].sort());
          for (const [man, { along, up }] of cut) {
            const when = `${f.id} ${man}, killer ${name}, ${fps} fps`;
            expect(along, `${when}: on the ground, m`).toBeLessThan(0.55);
            // In height at 60 fps and up, where the last toppling frame is within six degrees of landed; at 20 fps it is
            // seventeen short, and his centre is still a quarter of a metre from the ground it is falling to.
            if (fps >= 60) expect(Math.abs(up), `${when}: in height, m`).toBeLessThan(0.3);
            seen++;
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(400);
  }, 900_000);

  it("killed on the move, on his walker's body where his file gives him one, he lands and is found the same way", async () => {
    // Every shipped file that topples from its walk: the 17 above less the wounded (no walk), and the sniper pair, who
    // lie when they are still and so are not among them.
    const walkers: ShippedFigure[] = [];
    for (const f of FIGURES) {
      const t = await plainTemplate(f);
      if (!t.clips.has('wreck') || !t.clips.has('move')) continue;
      const e = instantiateMeshUnit(t, f.id);
      applyMeshClip(e, 'move', { cut: true });
      e.mixer.update(0.2);
      if (beginMeshDeath(e, 5, null).phase === 'toppling') walkers.push(f);
    }
    expect(walkers.map((f) => f.id)).toHaveLength(18);
    let seen = 0;
    for (const f of walkers) {
      if (MACHINES.includes(f.id as (typeof MACHINES)[number])) continue;
      for (const [name, killer] of KILLERS) {
        const { lows, cut, drift } = await fall(f, killer, 60, null, 'move');
        expect(lows.size, f.id).toBeGreaterThan(0);
        expect([...cut.keys()].sort(), `${f.id}: the men with a wreck body`).toEqual([...lows.keys()].sort());
        expect(drift, `${f.id}, killer ${name}`).toBeLessThan(1e-4);
        for (const [man, { centre, under }] of lows) {
          expect(centre, `${f.id} ${man}, killer ${name}: centre landed, m`).toBeGreaterThan(0.15);
          expect(centre, `${f.id} ${man}, killer ${name}: centre landed, m`).toBeLessThan(0.5);
          expect(under, `${f.id} ${man}, killer ${name}: share over 5 cm under the ground`).toBeLessThan(0.2);
        }
        for (const [man, { along, up }] of cut) {
          expect(along, `${f.id} ${man}, killer ${name}: on the ground, m`).toBeLessThan(0.55);
          expect(Math.abs(up), `${f.id} ${man}, killer ${name}: in height, m`).toBeLessThan(0.3);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(150);
  }, 600_000);

  it('a wreck root the mixer writes again (an animated collapse, should one ship) is put along the fall again, once', async () => {
    const scene = new THREE.Scene();
    const e = instantiateMeshUnit(await plainTemplate(figure('rpg_team')), 'rpg_team');
    e.root.position.set(3, 0, 3);
    scene.add(e.root);
    applyMeshClip(e, 'idle', { cut: true });
    e.mixer.update(0.2);
    let body: THREE.Bone | null = null;
    e.root.traverse((o) => {
      if ((o as THREE.Bone).isBone && o.name === 'rpg_fire_death_root') body = o as THREE.Bone;
    });
    const root = body as THREE.Bone | null;
    if (!root) throw new Error('rpg_team has no rpg_fire_death_root');
    const authored = root.position.clone();
    const d = beginMeshDeath(e, 5, { x: 5, y: 3 });
    for (let k = 0; k < 200 && d.phase === 'toppling'; k++) stepMeshDeath(d, 1 / 60, env(scene));
    expect(d.phase).toBe('settling');
    // The cut put it where he landed: more than half a metre from where the file keeps it.
    const shift = root.position.clone().sub(authored);
    expect(shift.length() * M).toBeGreaterThan(0.5);
    // The next key of a collapse that moves its root, written as the mixer would: the settle puts it along the fall
    // from THERE, by the same shift, and not a second time on the frame after.
    const key = authored.clone().add(new THREE.Vector3(0.1, 0, 0.05));
    root.position.copy(key);
    stepMeshDeath(d, 1 / 600, env(scene));
    expect(root.position.distanceTo(key.clone().add(shift))).toBeLessThan(1e-6);
    stepMeshDeath(d, 1 / 600, env(scene));
    expect(root.position.distanceTo(key.clone().add(shift))).toBeLessThan(1e-6);
  });
});

/** Literals: the shipped files that topple and whose men are squad figures, each in a group the renderer turns. */
const SQUAD_TOPPLERS = ['breach_team', 'inf_medic_squad', 'manpad_team', 'militia_cell', 'rpg_team'] as const;
/** How far each man of the pair faces off his unit's heading, radians. */
const TURNS = [0.7, -1.1] as const;

describe("a squad man who faces off his unit's heading when he is killed (GH-3147)", () => {
  it('names the five shipped files that topple with squad figures, and each has two to turn', async () => {
    const found: string[] = [];
    for (const f of FIGURES) {
      const t = await plainTemplate(f);
      if (!t.clips.has('wreck')) continue;
      const e = instantiateMeshUnit(t, f.id);
      applyMeshClip(e, 'idle', { cut: true });
      if (!e.squad?.squad || beginMeshDeath(e, 5, null).phase !== 'toppling') continue;
      found.push(f.id);
      expect(turnFigures(instantiateMeshUnit(t, f.id), TURNS), f.id).toBe(2);
    }
    expect(found.sort()).toEqual([...SQUAD_TOPPLERS]);
  });

  it.each(SQUAD_TOPPLERS)('%s: his wreck lies along the fall, as it does when he faces with his unit', async (id) => {
    let seen = 0;
    for (const [name, killer] of KILLERS) {
      const straight = headings((await wrecked(figure(id), killer)).e);
      const turned = headings((await wrecked(figure(id), killer, 60, TURNS)).e);
      expect([...turned.keys()], `${id}, killer ${name}`).toEqual([...straight.keys()]);
      for (const [bone, h] of turned) {
        if (!bone.endsWith('_death_root')) continue;
        expect(turn(h, straight.get(bone) ?? NaN), `${id} ${bone}, killer ${name}: off the fall, rad`).toBeLessThan(1e-5);
        seen++;
      }
    }
    expect(seen).toBe(10);
  });

  it.each(SQUAD_TOPPLERS)('%s: turned, he still lands on the ground and his wreck lies where he landed', async (id) => {
    for (const [name, killer] of KILLERS) {
      const { lows, cut, drift } = await fall(figure(id), killer, 60, TURNS);
      expect(lows.size, id).toBe(2);
      expect([...cut.keys()].sort(), id).toEqual([...lows.keys()].sort());
      expect(drift, `${id}, killer ${name}`).toBeLessThan(1e-4);
      for (const [man, { centre, under }] of lows) {
        expect(centre, `${id} ${man}, killer ${name}: centre landed, m`).toBeGreaterThan(0.15);
        expect(centre, `${id} ${man}, killer ${name}: centre landed, m`).toBeLessThan(0.5);
        expect(under, `${id} ${man}, killer ${name}: share over 5 cm under the ground`).toBeLessThan(0.2);
      }
      for (const [man, { along, up }] of cut) {
        expect(along, `${id} ${man}, killer ${name}: on the ground, m`).toBeLessThan(0.55);
        expect(Math.abs(up), `${id} ${man}, killer ${name}: in height, m`).toBeLessThan(0.3);
      }
    }
  });
});
