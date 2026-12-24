/**
 * GH-3135: the change from the generic topple to the wreck, on the SHIPPED files.
 *
 * Every rigged unit with no fall clip of its own dies by the topple in `mesh-death.ts`: each living figure tips a quarter
 * turn over half a second, then the wreck clip is cut in. Two faults sat at that cut:
 *
 *  1. For one frame the living model stood upright again with the wreck drawn through it. The cut stops the living
 *     clip, three puts a stopped action's bones back in their bind pose at once, and the wreck clip was not evaluated
 *     until the next frame. This is every unit that plays the file's own clips: 13 of the 19 files (there are 18 since GH-2955), and a squad drawn
 *     as one. The squads whose figures play their own clips (six then) have no team clip for the cut to stop; they kept their
 *     toppled men for that frame and showed the wreck a frame late.
 *  2. The wreck was turned to the fall's bearing again on every frame of the settle, because the mixer does not write a
 *     held pose back each frame, so the turn piled up: one turn at 20 fps, two at 30, three at 60, seven at 144. All 19.
 *
 * A fixture's one figure and its 0.1 s steps cannot show either, so this reads the bytes that ship.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseGlbHeadless } from './headless-gltf';
import { applyMeshClip } from './mesh-clip';
import { beginMeshDeath, liveFigureRoots, stepMeshDeath, type KillerRef, type MeshDeathEnv } from './mesh-death';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';
import { concealFigures, stopSquadPlayersForDeath } from './squad-rig';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const UP = new THREE.Vector3(0, 1, 0);
/** Where the unit stands (world x and z are the sim's x and y) and which way it faces: not an axis, on purpose. */
const AT = { x: 3, z: 3, facing: 0.7 } as const;
type Living = 'idle' | 'move';
/**
 * Who was moving the bones when the unit died. A squad's figures each play their own clips (`squad`), and the renderer stops
 * those players at the kill, which puts every bone back at rest before the topple; a unit with no squad rig, and a squad
 * drawn as one (two men carrying a casualty), plays the file's own clips (`team`). The two reach the cut differently: with
 * no team clip running, the cut has nothing to stop.
 */
type Driver = 'team' | 'squad';

interface Subject {
  readonly name: string;
  readonly template: MeshUnitTemplate;
  /** The living clips this file topples from. */
  readonly clips: readonly Living[];
}

const env = (scene: THREE.Scene): MeshDeathEnv => ({
  scene,
  elevation: null,
  width: 10,
  height: 10,
  isExplored: () => true,
});

/** The unit as the renderer hands it to `beginMeshDeath`, or null when this file has no squad to drive it. */
function living(s: Subject, scene: THREE.Scene, clip: Living, driver: Driver = 'team'): MeshUnitEntity | null {
  const e = instantiateMeshUnit(s.template, s.name);
  if (driver === 'squad' && e.squad?.squad !== true) return null;
  e.root.position.set(AT.x, 0, AT.z);
  e.root.rotation.y = AT.facing;
  scene.add(e.root);
  if (driver === 'team') applyMeshClip(e, clip, { cut: true });
  else for (const f of e.squad?.figures ?? []) if (f.player) applyMeshClip(f.player, clip, { cut: true });
  e.mixer.update(0.31);
  // `ThreeRenderer`'s own step at the kill, for any unit with a squad rig.
  if (e.squad) stopSquadPlayersForDeath(e.squad);
  return e;
}

const isBone = (o: THREE.Object3D | null): o is THREE.Bone => o !== null && (o as THREE.Bone).isBone === true;

/** The bone of `root`'s figure that is highest right now: alive and standing, the top of its head. */
function topOf(e: MeshUnitEntity, root: THREE.Bone): { bone: THREE.Bone; height: number } {
  e.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let bone = root;
  let height = -Infinity;
  root.traverse((o) => {
    if (!isBone(o)) return;
    const y = o.getWorldPosition(v).y;
    if (y > height) [bone, height] = [o, y];
  });
  return { bone, height };
}

const subjects: Subject[] = [];

beforeAll(async () => {
  for (const file of readdirSync(MESHES)
    .filter((f) => f.endsWith('.glb'))
    .sort()) {
    const gltf = await parseGlbHeadless(readFileSync(`${MESHES}${file}`));
    let skinned = false;
    gltf.scene.traverse((o) => {
      skinned ||= (o as THREE.SkinnedMesh).isSkinnedMesh === true;
    });
    if (!skinned) continue;
    const name = file.slice(0, -'.glb'.length);
    const template = buildMeshUnitTemplate(gltf, 'kdf', file, true);
    const subject: Subject = { name, template, clips: [] };
    const clips: Living[] = [];
    for (const clip of ['idle', 'move'] as const) {
      const probe = instantiateMeshUnit(template, name);
      if (!probe.actions.has(clip) || !probe.actions.has('wreck')) continue;
      applyMeshClip(probe, clip, { cut: true });
      probe.mixer.update(0.31);
      if (beginMeshDeath(probe, 7, null).phase === 'toppling') clips.push(clip);
    }
    if (clips.length > 0) subjects.push({ ...subject, clips });
  }
}, 120_000);

describe('GH-3135: the cut from the topple to the wreck (every shipped file that topples)', () => {
  it('the 18: sixteen teams of men, the Recon Robot and the Motorcycle', () => {
    // By name, so a file that stops toppling (it gained a fall clip) or a new one that starts is read before this passes.
    expect(subjects.map((s) => s.name)).toEqual([
      'at_nlos_team',
      'atgm_cell',
      'breach_team',
      'charge_squad',
      'digger_crew',
      'inf_medic_squad',
      'manpad_team',
      'militia_cell',
      'mortar_crew',
      'moto_rpg',
      'officer_engineer',
      'officer_fires',
      'officer_infantry',
      'recoilless_team',
      'recon_zikit',
      'rpg_team',
      'sniper_team',
      'ugv_recon_dog',
    ]);
  });

  it('no frame shows a living figure once the topple has ended, upright or otherwise', () => {
    const read = { team: 0, squad: 0 };
    for (const s of subjects) {
      for (const clip of s.clips) {
        for (const driver of ['team', 'squad'] as const) {
          for (const fps of [30, 60, 144]) {
            for (const killer of [null, { x: 5, y: 4 }] as (KillerRef | null)[]) {
              const scene = new THREE.Scene();
              const e = living(s, scene, clip, driver);
              if (e === null) continue;
              const figures = liveFigureRoots(e.root).map((root) => ({
                root,
                ...topOf(e, root),
              }));
              const d = beginMeshDeath(e, 7, killer);
              expect(d.phase, `${s.name} ${driver}`).toBe('toppling');
              const world = env(scene);
              let ended = false;
              let result: ReturnType<typeof stepMeshDeath> = 'fading';
              for (let k = 0; k < 20 * fps && result === 'fading'; k++) {
                result = stepMeshDeath(d, 1 / fps, world);
                ended ||= d.phase !== 'toppling';
                if (!ended) continue;
                const when = `${s.name} (${driver}) from ${clip} at ${fps} fps, ${killer ? 'a killer' : 'no killer'}, step ${k + 1}`;
                e.root.updateMatrixWorld(true);
                let livingDrawn = 0;
                for (const f of figures) {
                  // A figure whose root is scaled away is not drawn, wherever its bones are.
                  if (f.root.scale.x <= 0.5) continue;
                  livingDrawn++;
                  const now = f.bone.getWorldPosition(new THREE.Vector3()).y;
                  expect(now / f.height, `${when}: ${f.root.name} stands`).toBeLessThan(0.5);
                }
                // On all 19 the wreck is a twin tree: from the cut on the living figures are gone. That the body is drawn
                // from that same frame, and where, is the next test's.
                expect(livingDrawn, `${when}: living figures still drawn`).toBe(0);
              }
              expect(result, s.name).not.toBe('fading');
              expect(result, s.name).not.toBe('removed');
              read[driver] += figures.filter((f) => f.height > 0.15).length;
            }
          }
        }
      }
    }
    // How many standing figures were followed through their cut, either way of driving the bones. Exact, since the 18
    // are held by name above: a file that stops being read moves these.
    expect(read).toEqual({ team: 408, squad: 120 });
  }, 600_000);

  /** Every body of the wreck `e` rests as: each parentless bone that is drawn and was not a living root, by name. */
  function bodies(e: MeshUnitEntity, was: ReadonlySet<THREE.Bone>): Map<string, THREE.Quaternion> {
    e.root.updateMatrixWorld(true);
    const out = new Map<string, THREE.Quaternion>();
    e.root.traverse((o) => {
      if (isBone(o) && !isBone(o.parent) && !was.has(o) && o.scale.x > 0.5)
        out.set(o.name, o.getWorldQuaternion(new THREE.Quaternion()));
    });
    return out;
  }

  /** One death run to its wreck in steps of `dts` (cycled), and how its bodies rest; null when the file has no such driver. */
  function rest(
    s: Subject,
    killer: KillerRef | null,
    dts: readonly number[],
    driver: Driver
  ): Map<string, THREE.Quaternion> | null {
    const scene = new THREE.Scene();
    const e = living(s, scene, s.clips[0], driver);
    if (e === null) return null;
    const d = beginMeshDeath(e, 7, killer);
    const was = d.topple?.liveRoots ?? new Set<THREE.Bone>();
    const world = env(scene);
    const seen: Map<string, THREE.Quaternion>[] = [];
    let result: ReturnType<typeof stepMeshDeath> = 'fading';
    for (let k = 0; k < 4000 && result === 'fading'; k++) {
      result = stepMeshDeath(d, dts[k % dts.length], world);
      if (d.phase !== 'toppling') seen.push(bodies(e, was));
    }
    expect(result, s.name).not.toBe('fading');
    const rested = bodies(e, was);
    // From the frame of the cut on, the wreck lies as it will rest: it is never drawn unturned and then turned.
    expect(seen.length, s.name).toBeGreaterThan(0);
    for (const [k, frame] of seen.entries()) {
      expect([...frame.keys()].sort(), `${s.name} (${driver}) frame ${k} after the topple`).toEqual([...rested.keys()].sort());
      for (const [name, q] of frame) {
        const off = (q.angleTo(rested.get(name)!) * 180) / Math.PI;
        expect(off, `${s.name} (${driver}) ${name}, frame ${k} after the topple: degrees from where it rests`).toBeLessThan(1e-3);
      }
    }
    return rested;
  }

  // Not read here: a squad figure's group can itself be turned from the unit's facing while the men re-form, and the turn
  // is measured from the unit's facing, so such a figure's body lies off the fall by that much. Older than GH-3135.
  it('the wreck rests turned ONCE from where its clip lays it, by the turn from the facing to the fall, at every frame rate', () => {
    const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, AT.facing);
    // A killer straight behind: the body falls the way it faced, so no turn is asked for and the wreck lies as its clip
    // lays it. The reference.
    const behind: KillerRef = {
      x: AT.x - 2 * forward.x,
      y: AT.z - 2 * forward.z,
    };
    const KILLERS: readonly (KillerRef | null)[] = [{ x: 5, y: 4 }, { x: 0, y: 3 }, { x: 3, y: 9 }, null];
    const RATES: readonly (readonly number[])[] = [[1 / 20], [1 / 30], [1 / 60], [1 / 120], [1 / 144], [1 / 48, 1 / 144, 1 / 90]];
    const read = { team: 0, squad: 0 };
    /** Literals, not the module's own set. */
    const MACHINE_WRECKS: ReadonlySet<string> = new Set(['moto_rpg', 'ugv_recon_dog']);
    expect(subjects.filter((s) => MACHINE_WRECKS.has(s.name))).toHaveLength(2);
    for (const s of subjects)
      for (const driver of ['team', 'squad'] as const) {
        const laid = rest(s, behind, [1 / 60], driver);
        if (laid === null) continue;
        expect(laid.size, `${s.name}: a body to read`).toBeGreaterThan(0);
        for (const killer of KILLERS) {
          // The fall is straight away from the killer on the ground, or straight back from the facing with none: literals,
          // not the module's own reading of them.
          const away = killer ? new THREE.Vector3(AT.x - killer.x, 0, AT.z - killer.y).normalize() : forward.clone().negate();
          const turn = Math.atan2(forward.clone().cross(away).dot(UP), forward.dot(away));
          // The turn about up that takes the facing onto the fall: checked here, so the expectation below is not circular.
          expect(forward.clone().applyAxisAngle(UP, turn).distanceTo(away)).toBeLessThan(1e-9);
          // GH-3147: a machine's wreck (the motorcycle, the robot) is not turned to the fall; it rests as its clip lays it.
          const turned = new THREE.Quaternion().setFromAxisAngle(UP, MACHINE_WRECKS.has(s.name) ? 0 : turn);
          for (const dts of RATES) {
            const got = rest(s, killer, dts, driver);
            if (got === null) throw new Error(`${s.name}: no ${driver} run`);
            expect([...got.keys()].sort(), s.name).toEqual([...laid.keys()].sort());
            for (const [name, q] of got) {
              const want = turned.clone().multiply(laid.get(name)!);
              const off = (want.angleTo(q) * 180) / Math.PI;
              expect(
                off,
                `${s.name} (${driver}) ${name}, ${killer ? `killer at ${killer.x},${killer.y}` : 'no killer'}, ${dts.map((x) => Math.round(1 / x)).join('/')} fps: degrees off`
              ).toBeLessThan(1e-3);
              read[driver]++;
            }
          }
        }
      }
    // Bodies read: every one of the 18 by its own clips, at four bearings and six frame rates, and the five squads by
    // their figures' clips. Exact, for the same reason.
    expect(read).toEqual({ team: 912, squad: 240 });
  }, 600_000);

  it('a man the team had already lost is not drawn at the cut or after it', () => {
    // A squad hides a man by his figure's group, which no clip writes; a team that is not a squad hides his BONES, which
    // the wreck clip does write. Only the second can go wrong here, so it is counted apart.
    let hiddenBonesRead = 0;
    for (const s of subjects) {
      for (const driver of ['team', 'squad'] as const) {
        const scene = new THREE.Scene();
        const e = living(s, scene, s.clips[0], driver);
        if (e === null || !e.squad || e.squad.figures.length < 2) continue;
        // The team is down to its first man: every other figure is hidden, as `ThreeRenderer` does each frame.
        concealFigures(e.squad, 1);
        const hidden = e.squad.figures.filter((f) => !f.shown);
        expect(hidden.length, s.name).toBeGreaterThan(0);
        const d = beginMeshDeath(e, 7, { x: 5, y: 4 });
        const world = env(scene);
        let result: ReturnType<typeof stepMeshDeath> = 'fading';
        for (let k = 0; k < 600 && result === 'fading'; k++) {
          result = stepMeshDeath(d, 1 / 60, world);
          for (const f of hidden) {
            for (const n of f.hideNodes)
              expect(n.scale.x, `${s.name} (${driver}) step ${k + 1}: ${n.name} of a hidden man`).toBe(0);
            hiddenBonesRead += f.hideNodes.filter(isBone).length;
          }
        }
        expect(result, s.name).not.toBe('fading');
      }
    }
    // The Zikit recon team is the one shipped file that topples, is not a squad and has a man to lose.
    expect(hiddenBonesRead).toBeGreaterThan(0);
  }, 600_000);
});
