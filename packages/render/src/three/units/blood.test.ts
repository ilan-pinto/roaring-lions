// GH-3103: the shader patch's anchors against three's own standard shader, the per-vertex part mask on a real THREE skeleton, and the
// per-entity material cut (only the parts that can take blood get a clone). The roster-wide claims live in tools/src/blood_parts.test.ts.
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BLOOD_PART_ATTRIBUTE,
  BLOOD_USERDATA_KEY,
  addBloodParts,
  bloodRigOfRoot,
  bloodTones,
  bloodifyEntity,
  patchBloodFragment,
  warmBloodBody,
  patchBloodVertex,
} from './blood';

import { BLOOD_SEGMENT, UNIT_HOOK_SEGMENTS, UNIT_SEGMENTS_WITHOUT_NODE_TERM } from '../material-names';
import { PROGRAM_KEY, smallMarkShape } from './blood';
import { ProgramWarmer } from './program-warm';
import { BLOOD_RECORD_KEY } from './blood-maths';
import { PORTED_MATERIAL_KEYS } from '../backend/unported';

describe('the node census (GH-3103)', () => {
  it('names the blood hook as a unit segment WITH a node term, equal to the legacy program key', () => {
    expect(BLOOD_SEGMENT).toBe(PROGRAM_KEY);
    expect(UNIT_HOOK_SEGMENTS.has(BLOOD_SEGMENT)).toBe(true);
    expect(UNIT_SEGMENTS_WITHOUT_NODE_TERM.has(BLOOD_SEGMENT)).toBe(false);
    expect(PORTED_MATERIAL_KEYS.has(BLOOD_SEGMENT)).toBe(true);
  });
});

describe('the shader patch', () => {
  it('patches three\'s own standard shader (every chunk it anchors on exists) and a role-merged fragment with no map_fragment', () => {
    const v = patchBloodVertex(THREE.ShaderLib.standard.vertexShader);
    const f = patchBloodFragment(THREE.ShaderLib.standard.fragmentShader);
    expect(v).toContain(`attribute float ${BLOOD_PART_ATTRIBUTE}`);
    expect(v).toContain('vRlRest = position;');
    expect(f).toContain('uBloodW[');
    expect(f).toContain('metalnessFactor *= 1.0 - rlStainK;');
    const merged = 'void main() {\n#include <color_fragment>\n#include <metalnessmap_fragment>\n}';
    expect(patchBloodFragment(merged)).toContain('rlStainK');
  });
  it('a ROLE-MERGED material has no metalness chunk (role-merge.ts replaced it with a declaration): the stain rule goes after that declaration', () => {
    // The shape the live unit materials have (seen in a browser: `rl-role-merge-v1|rl-sun-glint|rl-wounded-floor`), which threw before.
    const decl = 'float metalnessFactor = mix( metalness, vRlLook.y, uRlSurfOn );';
    const f = patchBloodFragment(`void main() {\n#include <color_fragment>\nfloat roughnessFactor = mix( roughness, vRlLook.x, uRlSurfOn );\n${decl}\n#include <emissivemap_fragment>\n}`);
    expect(f.indexOf('metalnessFactor *= 1.0 - rlStainK;')).toBeGreaterThan(f.indexOf(decl));
    expect(f.indexOf('roughnessFactor = mix(roughnessFactor, 0.72, rlStainK);')).toBeLessThan(f.indexOf('#include <emissivemap_fragment>'));
  });
  it('throws, rather than silently drawing nothing, when three drops a chunk', () => {
    expect(() => patchBloodFragment('void main() {\n}')).toThrow(/color_fragment/);
    expect(() => patchBloodFragment('void main() {\n#include <color_fragment>\n}')).toThrow(/neither/);
  });
});

/** A one-figure rig: a hip-height pelvis, a spine above it, an arm and a weapon, four vertices each owned by one bone. */
function figure(withTorso = true): THREE.Group {
  const names = withTorso ? ['f0_pelvis', 'f0_spine', 'f0_upperarm_L', 'f0_weapon'] : ['f0_upperarm_L', 'f0_weapon'];
  const bones = names.map((n, i) => {
    const b = new THREE.Bone();
    b.name = n;
    b.position.set(0, 0.2 * i, 0);
    return b;
  });
  const geometry = new THREE.BufferGeometry();
  const nv = names.length;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(Array.from({ length: nv }, (_, v) => [v, 0, 0, 0]).flat()), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(Array.from({ length: nv }, () => [1, 0, 0, 0]).flat()), 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  const root = new THREE.Group();
  bones.forEach((b) => root.add(b));
  root.add(mesh);
  root.updateMatrixWorld(true); // the Skeleton reads each bone's matrixWorld for its inverses: a loaded GLB has been through this already
  mesh.bind(new THREE.Skeleton(bones));
  return root;
}

describe('addBloodParts', () => {
  it('marks a spine or pelvis vertex and leaves an arm or a weapon vertex at 0', () => {
    const root = figure();
    const rig = addBloodParts(root);
    expect(rig?.figs).toHaveLength(1);
    const mesh = root.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    expect([...(mesh.geometry.getAttribute(BLOOD_PART_ATTRIBUTE).array as Float32Array)]).toEqual([1, 1, 0, 0]);
    expect(bloodRigOfRoot(root)).toBe(rig);
  });
  it('reads the bones in the MESH\'s own bind space even when the template root is scaled (three overwrites bindMatrixInverse with the scaled world matrix)', () => {
    const root = figure();
    // The shipped GLB roots are scaled (a man about 1 tall is drawn through a 2.5 scale): the stock `Object3D.updateMatrixWorld`
    // path then rewrites the skinned mesh's bindMatrixInverse from its world matrix, which the bind pose never was.
    root.scale.setScalar(2.5);
    root.updateMatrixWorld(true);
    const rig = addBloodParts(root);
    expect(rig?.figs).toHaveLength(1);
    // The figure's bones sit at y = 0 (pelvis) and 0.2 (spine) in the bind pose, whatever the root's scale.
    expect(rig?.figs[0]?.pelvisPos[1]).toBeCloseTo(0, 6);
    expect(rig?.figs[0]?.spinePos[1]).toBeCloseTo(0.2, 6);
  });
  it('a rig with no spine and pelvis has nobody to bleed: no rig, no attribute', () => {
    const root = figure(false);
    expect(addBloodParts(root)).toBeNull();
    const mesh = root.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    expect(mesh.geometry.getAttribute(BLOOD_PART_ATTRIBUTE)).toBeUndefined();
  });
  it('refuses to run after the skin arrays are released, rather than baking nothing', () => {
    const root = figure();
    const mesh = root.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    (mesh.geometry.getAttribute('skinIndex') as unknown as { array: unknown }).array = null;
    expect(() => addBloodParts(root)).toThrow(/released/);
  });
});

describe('bloodifyEntity', () => {
  const tones = bloodTones({ fresh: '#8E1210', mid: '#5C0F0E', dry: '#4C2012' });
  it('cuts a material only for a mesh that can take blood, once, and marks it', () => {
    const root = figure();
    const rig = addBloodParts(root);
    if (rig === null) throw new Error('no rig');
    const mesh = root.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    const shared = mesh.material;
    expect(bloodifyEntity(root, rig, 7, false, 0, tones)).toBe(true);
    expect(mesh.material).not.toBe(shared);
    expect(mesh.userData[BLOOD_USERDATA_KEY]).toBe(true);
    const cut = mesh.material;
    expect(bloodifyEntity(root, rig, 7, false, 0, tones)).toBe(false);
    expect(mesh.material).toBe(cut);
  });
  it('leaves a mesh with no part attribute (a weapon, a boot) on its shared material', () => {
    const root = figure();
    const rig = addBloodParts(root);
    if (rig === null) throw new Error('no rig');
    const weapon = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    root.add(weapon);
    const before = weapon.material;
    bloodifyEntity(root, rig, 7, false, 0, tones);
    expect(weapon.material).toBe(before);
  });
  it('60 bodies of one template: the part mask is baked ONCE on the template geometry, every body shares it, and each costs one material clone and no vertex data', () => {
    const template = figure();
    const rig = addBloodParts(template);
    if (rig === null) throw new Error('no rig');
    const tmesh = template.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
    const geometry = tmesh.geometry;
    const mask = geometry.getAttribute(BLOOD_PART_ATTRIBUTE);
    const attributes = Object.keys(geometry.attributes).sort();
    const bodies = Array.from({ length: 60 }, () => template.clone());
    const materials = new Set<THREE.Material>();
    for (const [i, body] of bodies.entries()) {
      expect(bloodifyEntity(body, rig, i, i % 2 === 0, 0, tones)).toBe(true);
      const mesh = body.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
      expect(mesh.geometry, `body ${i} shares the template's geometry`).toBe(geometry);
      materials.add(mesh.material as THREE.Material);
    }
    // Nothing was added to or rebuilt in the shared geometry by 60 men dying.
    expect(geometry.getAttribute(BLOOD_PART_ATTRIBUTE)).toBe(mask);
    expect(Object.keys(geometry.attributes).sort()).toEqual(attributes);
    expect(materials.size).toBe(60);
  });
});

describe('the renderer wires the rescue signal to the sim event (GH-3103)', () => {
  const src = readFileSync(new URL('../ThreeRenderer.ts', import.meta.url), 'utf8');
  const onEvents = src.slice(src.indexOf('  onEvents(events: SimEvent[]): void {'), src.indexOf('  onEvents(events: SimEvent[]): void {') + 4000);
  it('onEvents fades the pool of the entity a rescue event names, and nothing keys it off the removed flag', () => {
    expect(onEvents).toContain('rescuedEntityOf(e');
    expect(onEvents).toContain('this.bloodRescued(rescued)');
    expect(src).not.toMatch(/st\.removed\[id\] === 1\)\s*this\.bloodRescued/);
    expect(src).not.toMatch(/removed\[[a-z]+\] === 1[^\n]*\n?[^\n]*bloodRescued/);
  });
  it('the dusk-lifted ramp reaches the decal palette (all three tones) and both tone sets (one source, the body\'s on its own factors)', () => {
    for (const [k, t] of [['blood', 'fresh'], ['bloodMid', 'mid'], ['bloodDry', 'dry']] as const) {
      expect(src).toContain(`${k}: bloodToneHexFor(this.overlayColor(decalKeys.${k}), resolveTimeOfDay(opts.timeOfDay), '${t}')`);
    }
    expect(src.match(/bloodTones\(\s*this\.bloodRampHex\((BLOOD_BODY_DUSK_LIFT)?\)/g)).toHaveLength(2);
    expect(src).toContain("fresh: bloodToneHexFor(this.overlayColor('blood.0'), this.timeOfDay, 'fresh', lift)");
    expect(src).toContain("dry: bloodToneHexFor(this.overlayColor('blood.2'), this.timeOfDay, 'dry', lift)");
  });
});

describe('the first pool compiles nothing (GH-3103): the blood programs are warmed when a type is first cloned', () => {
  /** A renderer that records, per `compile`, the material program keys the compiled subtree carries at that moment. */
  function recorder() {
    const seen: { camera: string; keys: string[]; blood: number }[] = [];
    let target: unknown = null;
    const r = {
      shadowMap: { type: THREE.PCFShadowMap },
      info: { programs: [] as { id: number }[] },
      compile(root: THREE.Object3D, camera: THREE.Camera): void {
        const keys: string[] = [];
        let blood = 0;
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | undefined;
          if (m === undefined) return;
          keys.push(m.customProgramCacheKey());
          if ((m.userData as Record<string, unknown>)[BLOOD_RECORD_KEY] !== undefined) blood++;
        });
        seen.push({ camera: camera.type, keys, blood });
      },
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => {
        target = t;
      },
    };
    return { r: r as unknown as THREE.WebGLRenderer, seen };
  }
  const tones = bloodTones({ fresh: '#8E1210', mid: '#6A1511', dry: '#4A2012' });

  it('compiles the figure CUT for blood (the program a dying man draws with), keeps the cut materials, and warms a key once', () => {
    const { r, seen } = recorder();
    const warmer = new ProgramWarmer(r);
    const probe = figure();
    addBloodParts(probe);
    warmBloodBody(warmer, 'blood:test', probe, new THREE.PerspectiveCamera(), new THREE.Scene(), tones);
    // The plain figure first, then the figure with blood clones: the SECOND compile is the one that holds the program.
    expect(seen[0].blood).toBe(0);
    expect(seen.some((c) => c.blood > 0 && c.keys.some((k) => k.endsWith(`|${PROGRAM_KEY}`)))).toBe(true);
    const before = seen.length;
    warmBloodBody(warmer, 'blood:test', probe, new THREE.PerspectiveCamera(), new THREE.Scene(), tones);
    expect(seen.length, 'a second warm of the same key compiles nothing').toBe(before);
    warmer.dispose();
  });

  it('a template with no bleeding part (no rig) warms nothing', () => {
    const { r, seen } = recorder();
    const probe = new THREE.Group();
    probe.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
    expect(warmBloodBody(new ProgramWarmer(r), 'blood:none', probe, new THREE.PerspectiveCamera(), new THREE.Scene(), tones)).toBe(0);
    expect(seen).toHaveLength(0);
  });

  const src = readFileSync(new URL('../ThreeRenderer.ts', import.meta.url), 'utf8');
  it('the renderer warms at a type\'s first clone, only with Blood on and only for a type that may bleed, and the spatter with it', () => {
    expect(src).toContain('if (this.bloodOn) this.warmBloodForType(type.id, st.side[i], variants);');
    const at = src.indexOf('private warmBloodForType(');
    const body = src.slice(at, at + 2600);
    expect(body).toContain('!this.bloodFor(typeId, side)');
    expect(body).toContain("this.programWarmer.warm('blood:spatter'");
    expect(body).toContain('warmBloodBody(');
    expect(body).toContain('this.nodeDrawn() ||');
  });

  it('NODE: a bleeding man draws his twin only once adopted, so bleedDead and bleedWounded queue the adoption right after the cut', () => {
    for (const [fn, call] of [['bleedDead', 'bloodifyEntity(entity.root, rig, id, false,'], ['bleedWounded', 'bloodifyEntity(entity.root, rig, id, true,']] as const) {
      const at = src.indexOf(`private ${fn}(`);
      const body = src.slice(at, at + 2400);
      const cut = body.indexOf(call);
      expect(cut, `${fn} cuts the figure for blood`).toBeGreaterThan(0);
      expect(body.slice(cut, cut + 420), `${fn} queues node adoption of the cut root`).toContain('this.queueNodeAdoption(entity.root)');
    }
  });

  it('NODE: there is no blood warm on the node path (GH-3117): the warm returns before it, and no backend carries a compileObject', () => {
    const at = src.indexOf('private warmBloodForType(');
    const body = src.slice(at, at + 1200);
    expect(body).toContain('if (this.nodeDrawn() || this.bloodWarmedLists.has(variants)');
    for (const file of ['../ThreeRenderer.ts', '../backend/backend.ts', '../backend/node-backend.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).not.toContain('compileObject');
    }
  });
});

describe('a landed drop\'s mark is no dot (GH-3103, Old Mac\'s dusk pictures)', () => {
  const src = readFileSync(new URL('../ThreeRenderer.ts', import.meta.url), 'utf8');
  const marks = (half: number): ReturnType<typeof smallMarkShape>[] => {
    const out: ReturnType<typeof smallMarkShape>[] = [];
    for (let i = 0; i < 300; i++) out.push(smallMarkShape(half, 10 + i * 0.37, 20 + (i % 17) * 0.91, 1, 0.4));
    return out;
  };
  it('the sizes spread over 0.65x to 1.65x of the class (the old marks were one size per class)', () => {
    const ms = marks(0.09);
    const sizes = ms.map((m) => Math.sqrt(m.halfLength * m.halfWidth));
    expect(Math.min(...sizes)).toBeLessThan(0.09 * 0.75);
    expect(Math.max(...sizes)).toBeGreaterThan(0.09 * 1.5);
  });
  it('a third of them are round, a third short ovals and a third long streaks, all of the same area as the round mark of their size', () => {
    const ms = marks(0.09);
    const ratios = ms.map((m) => m.halfLength / m.halfWidth);
    const round = ratios.filter((r) => Math.abs(r - 1) < 1e-9).length;
    const oval = ratios.filter((r) => Math.abs(r - 1.6) < 1e-9).length;
    const streak = ratios.filter((r) => Math.abs(r - 2.5) < 1e-9).length;
    expect(round + oval + streak).toBe(300);
    for (const n of [round, oval, streak]) expect(n).toBeGreaterThan(60);
  });
  it('the long axis points along the drop\'s flight, whatever it is, and the same landing gives the same mark', () => {
    for (const [vx, vz] of [[1, 0], [0, 1], [-1, 0], [0.6, -0.8]] as const) {
      expect(smallMarkShape(0.09, 5, 5, vx, vz).facingRad).toBeCloseTo(Math.atan2(vz, vx), 12);
    }
    expect(smallMarkShape(0.09, 5.2, 6.7, 1, 1)).toEqual(smallMarkShape(0.09, 5.2, 6.7, 1, 1));
  });
  it('the renderer stamps a small mark with its shape and a seed of 1 + seed (the shader\'s "not a pool"), and the ground\'s drops pass their flight', () => {
    expect(src).toContain('seed: 1 + st.seed');
    expect(src).toContain('smallMarkShape(half, x, z, vx, vz)');
    expect(src).toContain('(x, z, big, vx, vz) => {');
  });
  it('the body\'s ramp rides BLOOD_BODY_DUSK_LIFT and the ground\'s keeps the shared one', () => {
    expect(src).toContain('this.bloodRampHex(BLOOD_BODY_DUSK_LIFT)');
    expect(src).toContain('this.bloodToneSet = bloodTones(this.bloodRampHex());');
  });
});

