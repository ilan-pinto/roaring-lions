/**
 * GH-3175: a killed machine (the Recon Robot, the Armed Motorcycle) falls the way a machine does and its wreck lies exactly
 * where the fall left it, on the shipped files.
 *
 * Read on eb8e6ca02, before this: both were tipped a quarter turn like a man. The robot ended with a third of itself under
 * the ground, and at the cut the wreck's centre was 0.51 m from the robot's and 1.08 m from the motorcycle's.
 *
 * `tools/src/machine_falls.test.ts` holds the list of machines against the mesh catalogue and the unit data.
 */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { plainTemplate, shippedFigures } from './held-figure.test-support';
import { MACHINE_FALLS } from './machine-fall';
import { applyMeshClip } from './mesh-clip';
import { beginMeshDeath, settleMeshDeath, stepMeshDeath, type KillerRef, type MeshDeathEnv } from './mesh-death';
import { instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';

/** Metres to a world unit: a tile is 3 m (a literal, not the renderer's own constant). */
const M = 3;
const IDS = Object.keys(MACHINE_FALLS).sort();

/** What of the living model becomes which body of the wreck: literals, read off the two rigs. The launcher has no wreck. */
const BECOMES: Record<string, Record<string, readonly string[]>> = {
  moto_rpg: {
    mw_death_root: ['m_root', 'm_wheel0', 'm_wheel1'],
    mw_a_death_root: ['rid_seat'],
    mw_b_death_root: ['pas_seat'],
  },
  ugv_recon_dog: {
    dog_death_root: [
      'dog_root',
      'dog_head',
      ...['fore_%_L', 'hind_%_L', 'hind_%_R'].flatMap((leg) =>
        ['thigh', 'lower', 'foot'].map((s) => `dog_${leg.replace('%', s)}`)
      ),
    ],
    'dog_death_leg_thigh+dog_death_leg_lower': ['dog_fore_thigh_R', 'dog_fore_lower_R', 'dog_fore_foot_R'],
  },
};

const templates = new Map<string, Promise<MeshUnitTemplate>>();
const templateOf = (id: string): Promise<MeshUnitTemplate> => {
  let t = templates.get(id);
  if (!t) {
    const f = shippedFigures().find((x) => x.id === id);
    if (!f) throw new Error(`no shipped figure file ${id}`);
    templates.set(id, (t = plainTemplate(f)));
  }
  return t;
};
const env = (scene: THREE.Scene): MeshDeathEnv => ({ scene, elevation: null, width: 10, height: 10, isExplored: () => true });

interface Reading {
  readonly centre: THREE.Vector3;
  readonly box: THREE.Box3;
  readonly faces: readonly THREE.Triangle[];
}

/** The faces of a geometry that hang from some bones: their vertices, once each, and three places in that list per face. */
interface Hung {
  readonly vertices: readonly number[];
  readonly corners: readonly number[];
}
const hung = new Map<string, Hung>();
/** Sorted once per shipped geometry (every copy of a unit shares its own) and list of bones. */
function hangingFrom(mesh: THREE.SkinnedMesh, names: readonly string[]): Hung {
  const key = `${mesh.geometry.uuid} ${names.join()}`;
  const known = hung.get(key);
  if (known) return known;
  const want = new Set(names);
  const faces = mesh.geometry.index;
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  if (!faces) throw new Error('an indexed mesh');
  const places = new Map<number, number>();
  const corners: number[] = [];
  for (let f = 0; f < faces.count; f += 3) {
    const i = faces.getX(f);
    let c = 0;
    for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, c)) c = k;
    if (!want.has(mesh.skeleton.bones[index.getComponent(i, c)].name)) continue;
    for (let k = 0; k < 3; k++) {
      const v = faces.getX(f + k);
      const place = places.get(v) ?? places.size;
      places.set(v, place);
      corners.push(place);
    }
  }
  const made = { vertices: [...places.keys()], corners };
  hung.set(key, made);
  return made;
}

/** The triangles of `e` that hang from the bones in `names`, in metres: their centre by area (which does not care how finely
 *  a mesh is cut, and a wreck is cut coarser than the living model), their box and, unless `keep` is false, themselves. */
function read(e: MeshUnitEntity, names: readonly string[], keep = true): Reading {
  const centre = new THREE.Vector3();
  const box = new THREE.Box3();
  const kept: THREE.Triangle[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  let area = 0;
  e.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const { vertices, corners } = hangingFrom(mesh, names);
    const at = vertices.map((v) =>
      mesh.getVertexPosition(v, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).multiplyScalar(M)
    );
    for (const v of at) box.expandByPoint(v);
    for (let f = 0; f < corners.length; f += 3) {
      const [a, b, c] = [at[corners[f]], at[corners[f + 1]], at[corners[f + 2]]];
      const size = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
      for (const v of [a, b, c]) centre.addScaledVector(v, size / 3);
      area += size;
      if (keep) kept.push(new THREE.Triangle(a, b, c));
    }
  });
  if (area === 0) throw new Error(`nothing hangs from ${names.join(', ')}`);
  return { centre: centre.multiplyScalar(1 / area), box, faces: kept };
}

/** Solves `a x = b` for the six unknowns of a small motion, by elimination with pivots. */
function solve(a: number[][], b: number[]): number[] {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 6; c++) {
    let best = c;
    for (let r = c + 1; r < 6; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = 0; r < 6; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 7; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[6] / row[i]);
}

/**
 * How far apart a part and its wreck lie, in metres: the most any point of the wreck moves when it is laid on the part, by
 * the turn and shift that bring its faces onto the part's faces best. Their centres will not do: the two are one shape, the
 * wreck cut coarser, and that alone puts the centres 3 to 4 cm apart in the same pose. Nor will the nearest points: sliding a
 * flank along itself leaves none of them far from the other, and the first build of this read 0.7 cm for a bike 12 cm off
 * (the test below holds what this one reads for a known error). It lays the part on as one stiff thing and sees a shift from
 * about 3 cm; one leg or wheel gone wrong in it is lost among what the coarser cut lost, and `offWreck` looks for that.
 */
function apart(part: readonly THREE.Triangle[], wreck: Reading): number {
  const dots = wreck.faces.map((f) => f.getMidpoint(new THREE.Vector3()));
  const every = Math.ceil(dots.length / 120);
  const some = dots.filter((_, i) => i % every === 0);
  const normals = part.map((f) => f.getNormal(new THREE.Vector3()));
  const moved = new THREE.Matrix4();
  const near = new THREE.Vector3();
  for (let round = 0; round < 8; round++) {
    const pairs = some.map((dot) => {
      const at = dot.clone().applyMatrix4(moved);
      const best = { at, to: new THREE.Vector3(), normal: normals[0], gap: Infinity };
      part.forEach((f, i) => {
        f.closestPointToPoint(at, near);
        const gap = near.distanceToSquared(at);
        if (gap >= best.gap) return;
        best.gap = gap;
        best.normal = normals[i];
        best.to.copy(near);
      });
      return best;
    });
    // The nearer seven tenths: what the coarser cut lost has no partner to be near.
    pairs.sort((a, b) => a.gap - b.gap);
    const a = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 1e-9 : 0)));
    const b = new Array<number>(6).fill(0);
    for (const { at, to, normal } of pairs.slice(0, Math.ceil(pairs.length * 0.7))) {
      const arm = at.clone().sub(wreck.centre).cross(normal);
      const row = [arm.x, arm.y, arm.z, normal.x, normal.y, normal.z];
      const gap = to.clone().sub(at).dot(normal);
      row.forEach((x, i) => {
        b[i] += x * gap;
        row.forEach((y, j) => (a[i][j] += x * y));
      });
    }
    const [rx, ry, rz, x, y, z] = solve(a, b);
    const turn = new THREE.Vector3(rx, ry, rz);
    const angle = turn.length();
    const c = wreck.centre;
    moved.premultiply(
      new THREE.Matrix4()
        .makeTranslation(c.x + x, c.y + y, c.z + z)
        .multiply(new THREE.Matrix4().makeRotationAxis(turn.normalize(), angle))
        .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z))
    );
  }
  return Math.max(...dots.map((dot) => dot.distanceTo(dot.clone().applyMatrix4(moved))));
}

/** How far the faces of one bone lie from the nearest of the wreck's, in metres: four in five of them are nearer than this. */
function offWreck(faces: readonly THREE.Triangle[], wreck: Reading): number {
  const every = Math.max(1, Math.floor(faces.length / 60));
  const at = new THREE.Vector3();
  const near = new THREE.Vector3();
  const gaps = faces
    .filter((_, i) => i % every === 0)
    .map((f) => {
      f.getMidpoint(at);
      let gap = Infinity;
      for (const w of wreck.faces) gap = Math.min(gap, w.closestPointToPoint(at, near).distanceTo(at));
      return gap;
    })
    .sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length * 0.8)];
}

const isRider = (body: string): boolean => body === 'mw_a_death_root' || body === 'mw_b_death_root';
const bodiesOf = (id: string): [string, readonly string[]][] => Object.entries(BECOMES[id]);
/** Every living bone of `id` that carries skin, the launcher included. */
const allOf = (id: string): string[] => [
  ...bodiesOf(id).flatMap(([, live]) => live),
  ...(id === 'moto_rpg' ? ['m_launcher'] : []),
];

interface Run {
  /** Per wreck body: the living parts at the kill, then on every frame the fall drew (the faces on the last one only). */
  readonly parts: Map<string, Reading[]>;
  /** The lowest point of the whole living model, the same. */
  readonly low: number[];
  /** Per joint of a machine (a leg's, a wheel, the head): its faces on the last frame of the fall. */
  readonly joints: Map<string, readonly THREE.Triangle[]>;
  /** Per wreck body: itself on the frame of the cut. */
  readonly wreck: Map<string, Reading>;
  /** Seconds from the kill to the cut. */
  readonly seconds: number;
}

const runs = new Map<string, Promise<Run>>();
/** `kill` with no killer, once for all the tests that ask for the same one. */
const killed = (id: string, clip: 'idle' | 'move', at: number, fps: number): Promise<Run> => {
  const key = [id, clip, at, fps].join();
  const run = runs.get(key) ?? kill(id, clip, at, fps);
  runs.set(key, run);
  return run;
};

/** `atRest`: read the last frame of the fall alone (`parts` and `low` then hold that one frame). */
async function kill(
  id: string,
  clip: 'idle' | 'move',
  at: number,
  fps: number,
  killer: KillerRef | null = null,
  atRest = false
): Promise<Run> {
  const scene = new THREE.Scene();
  const e = instantiateMeshUnit(await templateOf(id), id);
  e.root.position.set(3, 0, 3);
  scene.add(e.root);
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(at);
  const parts = new Map(bodiesOf(id).map(([body]) => [body, [] as Reading[]]));
  const low: number[] = [];
  const joints = new Map<string, readonly THREE.Triangle[]>();
  const covered = new Set(bodiesOf(id).flatMap(([, live]) => live));
  const others = allOf(id).filter((name) => !covered.has(name));
  const look = (last = false): void => {
    e.root.updateMatrixWorld(true);
    const lowest = bodiesOf(id).map(([body, live]) => {
      const now = read(e, live, last);
      parts.get(body)?.push(now);
      return now.box.min.y;
    });
    low.push(Math.min(...lowest, ...(others.length > 0 ? [read(e, others, false).box.min.y] : [])));
  };
  const lookAtJoints = (): void => {
    for (const { joints: named } of MACHINE_FALLS[id].bodies)
      for (const bone of Object.keys(named ?? {})) joints.set(bone, read(e, [bone]).faces);
  };
  if (!atRest) look();
  const d = beginMeshDeath(e, 5, killer);
  expect(d.phase, id).toBe('toppling');
  // The kill itself moves nothing: the rest pose is asked for and put back.
  e.root.updateMatrixWorld(true);
  for (const [body, live] of atRest ? [] : bodiesOf(id))
    expect(
      read(e, live, false).centre.distanceTo(parts.get(body)?.[0].centre ?? new THREE.Vector3(NaN)),
      `${id} ${body}`
    ).toBeLessThan(1e-6);
  let frames = 0;
  for (; frames < 5 * fps; frames++) {
    stepMeshDeath(d, 1 / fps, env(scene));
    if (d.phase !== 'toppling') break;
    if (!atRest || d.machine?.landed) look(d.machine?.landed);
    if (!atRest && d.machine?.landed) lookAtJoints();
  }
  expect(d.phase, `${id} from ${clip} at ${fps} fps: cut to its wreck`).toBe('settling');
  e.root.updateMatrixWorld(true);
  // And the machine that stood there is gone on that frame: not one face of it is left through its own wreck.
  for (const [body, live] of bodiesOf(id))
    expect(() => read(e, live, false), `${id} ${body}: still drawn at the cut`).toThrow('nothing hangs');
  const wreck = new Map(bodiesOf(id).map(([body]) => [body, read(e, body.split('+'))]));
  return { parts, low, joints, wreck, seconds: frames / fps };
}

/** Standing, and at five moments of the move: a trot's flight and stance, a wheel anywhere in its turn, and 0.37 s, where the
 *  robot's near fore leg is stretched out behind it. */
const FROM = [['idle', 0.2], ['idle', 1.1], ...[0.03, 0.12, 0.21, 0.34, 0.37].map((t) => ['move', t])] as [
  'idle' | 'move',
  number,
][];

describe('a killed machine falls as a machine and lies where it fell (GH-3175)', () => {
  it('there are two, and this file knows what each becomes', () => {
    expect(IDS).toEqual(Object.keys(BECOMES).sort());
  });

  for (const id of IDS) {
    it(`${id}: the wreck is where the last frame of the fall left it, part by part, under 2 cm`, async () => {
      const first = await killed(id, 'idle', 0.2, 60);
      const rests = new Map([...first.parts].map(([body, frames]) => [body, frames[frames.length - 1]]));
      for (const [body, now] of first.wreck) {
        const last = rests.get(body);
        if (!last) throw new Error(body);
        if (isRider(body)) {
          // His wreck is a body in a pose of its own: his centre stays where it is.
          expect(last.centre.distanceTo(now.centre), `${id} ${body}: jump, m`).toBeLessThan(0.02);
          continue;
        }
        expect(apart(last.faces, now), `${id} ${body}: jump, m`).toBeLessThan(0.02);
        // And the measure sees what it is asked to: of the same part 5 cm off along any axis, or turned 8 degrees about one, it
        // reads at least a third of what the error truly is, and the shift over the 2 cm.
        for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
          const { x, y, z } = last.centre;
          const about = new THREE.Matrix4()
            .makeTranslation(x, y, z)
            .multiply(new THREE.Matrix4().makeRotationAxis(axis, (8 * Math.PI) / 180))
            .multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
          for (const wrong of [new THREE.Matrix4().makeTranslation(axis.clone().multiplyScalar(0.05)), about]) {
            const off = last.faces.map(
              (f) =>
                new THREE.Triangle(
                  f.a.clone().applyMatrix4(wrong),
                  f.b.clone().applyMatrix4(wrong),
                  f.c.clone().applyMatrix4(wrong)
                )
            );
            const error = Math.max(...off.map((f, i) => f.a.distanceTo(last.faces[i].a)));
            const seen = apart(off, now);
            expect(seen, `${id} ${body}: a known error of ${error} m, ${axis.toArray().join(' ')}`).toBeGreaterThan(error / 3);
            if (wrong !== about) expect(seen, `${id} ${body}: 5 cm off, ${axis.toArray().join(' ')}`).toBeGreaterThan(0.02);
          }
        }
      }
      // And joint by joint: every leg's three and both wheels lie on the wreck. The robot's head is cut coarser there than the
      // rest of it. A joint 5 cm off reads 1.6 cm or more, the head 2.7.
      const wreckOf = (bone: string): Reading => {
        const now = first.wreck.get(bodiesOf(id).find(([, live]) => live.includes(bone))?.[0] ?? '');
        if (!now) throw new Error(bone);
        return now;
      };
      expect(first.joints.size).toBe(id === 'moto_rpg' ? 2 : 13);
      for (const [bone, faces] of first.joints)
        expect(offWreck(faces, wreckOf(bone)), `${id} ${bone}: off its wreck, m`).toBeLessThan(
          bone === 'dog_head' ? 0.025 : 0.012
        );
      // It ends in that one pose, point for point, whatever it was killed in and at whatever frame rate.
      let compared = 0;
      for (const [clip, at] of FROM) {
        for (const fps of [20, 60, 144]) {
          const run = await kill(id, clip, at, fps, null, true);
          for (const [body, now] of run.wreck)
            expect(
              now.centre.distanceTo(first.wreck.get(body)?.centre ?? new THREE.Vector3(NaN)),
              `${id} ${body}: one wreck`
            ).toBeLessThan(1e-6);
          for (const [body, frames] of run.parts) {
            const last = frames[frames.length - 1].faces;
            const rest = rests.get(body)?.faces ?? [];
            expect(last.length).toBe(rest.length);
            let worst = 0;
            last.forEach((f, i) => {
              for (const k of ['a', 'b', 'c'] as const) worst = Math.max(worst, f[k].distanceTo(rest[i][k]));
            });
            expect(worst, `${id} ${body} from ${clip}@${at} at ${fps} fps, m`).toBeLessThan(5e-4);
            compared++;
          }
        }
      }
      expect(compared).toBe(FROM.length * 3 * bodiesOf(id).length);
    }, 300_000);

    it(`${id}: nothing of it is more than 5 cm under the ground, and every body of it is down on the ground at rest`, async () => {
      for (const [clip, at] of FROM) {
        const run = await killed(id, clip, at, 60);
        const when = `${id} from ${clip}@${at}`;
        expect(run.low.length, when).toBeGreaterThan(20);
        expect(run.low[run.low.length - 1], `${when}: lowest point at rest, m`).toBeGreaterThan(-0.05);
        // On the way down, the thrown leg of a robot caught at full stride: its foot goes 10 cm under for a tenth of a second.
        const limb = id === 'ugv_recon_dog' && at === 0.37 ? -0.1 : -0.05;
        expect(Math.min(...run.low), `${when}: lowest point through the fall, m`).toBeGreaterThan(limb);
        for (const [body, frames] of run.parts)
          // The thrown leg lies against the robot's shoulder, clear of the ground, in the authored wreck too.
          if (!body.startsWith('dog_death_leg'))
            expect(frames[frames.length - 1].box.min.y, `${when} ${body}: lowest point at rest, m`).toBeLessThan(0.03);
      }
      // At rest, from every stride.
      for (let at = 0.01; at < 0.6; at += 0.04)
        expect(
          (await kill(id, 'move', at, 60, null, true)).low[0],
          `${id} from move@${at}: lowest point at rest, m`
        ).toBeGreaterThan(-0.05);
    }, 300_000);

    it(`${id}: it only goes down, starts from where it stood, and takes a machine's time`, async () => {
      for (const [clip, at] of FROM) {
        const run = await kill(id, clip, at, 144);
        for (const [body, frames] of run.parts) {
          const when = `${id} ${body} from ${clip}@${at}`;
          expect(frames[1].centre.distanceTo(frames[0].centre), `${when}: first frame, m`).toBeLessThan(0.01);
          if (body.startsWith('dog_death_leg')) continue; // The thrown leg goes out and up beside the shoulder.
          let lowest = Infinity;
          let rise = 0;
          for (const f of frames) {
            lowest = Math.min(lowest, f.centre.y);
            rise = Math.max(rise, f.centre.y - lowest);
          }
          expect(rise, `${when}: most its centre comes back up, m`).toBeLessThan(0.025);
          expect(frames[0].centre.y - frames[frames.length - 1].centre.y, `${when}: how far it drops, m`).toBeGreaterThan(0.07);
        }
        // No body lands sooner than one simply let go from its height (0.8 m for a rider: 0.40 s; 0.25 m for the robot: 0.23).
        for (const [body, frames] of run.parts) {
          if (body.startsWith('dog_death_leg')) continue;
          const end = frames[frames.length - 1].centre.y;
          const down = frames.findIndex((f) => f.centre.y < end + 0.005) / 144;
          const free = Math.sqrt((2 * (frames[0].centre.y - end)) / 9.81);
          expect(down, `${id} ${body} from ${clip}@${at}: down in, s`).toBeGreaterThan(free);
        }
        expect(run.seconds, id).toBeLessThan(1);
      }
    }, 300_000);

    it(`${id}: it lands the way up its wreck lies, and falls the same whoever shot it`, async () => {
      const still = await killed(id, 'idle', 0.2, 60);
      const [body] = bodiesOf(id)[0];
      const last = still.parts.get(body)?.at(-1);
      const now = still.wreck.get(body);
      if (!last || !now) throw new Error(id);
      // The machine itself, box against box (a man's body is a pose of its own, so only its centre is held above). The
      // wreck is cut coarser, so its box is a little inside the living one.
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(Math.abs(last.box.min[axis] - now.box.min[axis]), `${id} least ${axis}, m`).toBeLessThan(0.05);
        // The bike's wreck lost the tip of one handlebar, which stands up when it lies.
        const lost = id === 'moto_rpg' && axis === 'y' ? 0.12 : 0.05;
        expect(Math.abs(last.box.max[axis] - now.box.max[axis]), `${id} most ${axis}, m`).toBeLessThan(lost);
      }
      for (const killer of [
        { x: 5, y: 3 },
        { x: 1, y: 3 },
        { x: 3, y: 5 },
        { x: 3, y: 1 },
      ]) {
        const other = await kill(id, 'idle', 0.2, 60, killer);
        for (const [name, frames] of other.parts)
          frames.forEach((f, k) =>
            expect(f.centre.distanceTo(still.parts.get(name)?.[k].centre ?? new THREE.Vector3(NaN))).toBeLessThan(1e-9)
          );
      }
    }, 300_000);

    it(`${id}: placed dead at load it lies as a watched one does`, async () => {
      const watched = (await killed(id, 'idle', 0.2, 60)).wreck;
      const scene = new THREE.Scene();
      const e = instantiateMeshUnit(await templateOf(id), id);
      e.root.position.set(3, 0, 3);
      expect(settleMeshDeath(e, 5, env(scene))).not.toBeNull();
      e.root.updateMatrixWorld(true);
      for (const [body, r] of watched)
        expect(read(e, body.split('+')).centre.distanceTo(r.centre), `${id} ${body}`).toBeLessThan(1e-6);
    }, 120_000);

    it(`${id}: a file without the bones the fall names says so and tips as before, never throws`, async () => {
      const e = instantiateMeshUnit(await templateOf(id), id);
      const scene = new THREE.Scene();
      scene.add(e.root);
      applyMeshClip(e, 'idle', { cut: true });
      e.mixer.update(0.2);
      const [first] = MACHINE_FALLS[id].bodies;
      e.root.getObjectByName(first.bone)?.traverse((o) => (o.name = `x_${o.name}`));
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const d = beginMeshDeath(e, 5, null);
        expect(d.machine).toBeNull();
        expect(d.topple).not.toBeNull();
        expect(said).toHaveBeenCalledTimes(1);
        expect(String(said.mock.calls[0][0])).toContain(id);
        for (let k = 0; k < 120; k++) if (stepMeshDeath(d, 1 / 60, env(scene)) !== 'fading') break;
        expect(d.phase).toBe('settling');
      } finally {
        said.mockRestore();
      }
    }, 120_000);
  }

  it('a rider is thrown: half way through his fall he is half way out and half turned, and a quarter of the way down', async () => {
    const e = instantiateMeshUnit(await templateOf('moto_rpg'), 'moto_rpg');
    const scene = new THREE.Scene();
    scene.add(e.root);
    applyMeshClip(e, 'idle', { cut: true });
    e.mixer.update(0.2);
    const d = beginMeshDeath(e, 5, null);
    const spots = (): Map<string, { at: THREE.Vector3; turn: THREE.Quaternion }> => {
      e.root.updateMatrixWorld(true);
      return new Map(
        MACHINE_FALLS.moto_rpg.bodies
          .filter((b) => b.tumbles)
          .map(({ bone }) => {
            const o = e.root.getObjectByName(bone);
            if (!o) throw new Error(bone);
            const live =
              bone === 'm_launcher' ? [bone] : (bodiesOf('moto_rpg').find(([, names]) => names.includes(bone))?.[1] ?? []);
            return [bone, { at: read(e, live, false).centre, turn: o.getWorldQuaternion(new THREE.Quaternion()) }];
          })
      );
    };
    const start = spots();
    for (let k = 0; k < 18; k++) stepMeshDeath(d, 1 / 60, env(scene));
    const half = spots();
    for (let k = 0; k < 18; k++) stepMeshDeath(d, 1 / 60, env(scene));
    const end = spots();
    expect(start.size).toBe(3);
    for (const [bone, a] of start) {
      const [h, z] = [half.get(bone), end.get(bone)];
      if (!h || !z) throw new Error(bone);
      expect(h.turn.angleTo(a.turn) / z.turn.angleTo(a.turn), `${bone}: turned`).toBeCloseTo(0.5, 2);
      const out = (v: THREE.Vector3): number => Math.hypot(v.x - a.at.x, v.z - a.at.z);
      expect(out(h.at) / out(z.at), `${bone}: out`).toBeGreaterThan(0.4);
      expect((h.at.y - a.at.y) / (z.at.y - a.at.y), `${bone}: down`).toBeLessThan(0.4);
    }
  }, 60_000);

  it('a man has no such fall', async () => {
    const e = instantiateMeshUnit(await templateOf('rpg_team'), 'rpg_team');
    applyMeshClip(e, 'idle', { cut: true });
    e.mixer.update(0.2);
    const d = beginMeshDeath(e, 5, null);
    expect(d.machine).toBeNull();
    expect(d.topple).not.toBeNull();
  });
});
