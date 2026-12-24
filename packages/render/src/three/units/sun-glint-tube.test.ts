/**
 * GH-3125: the infantry `tube` role (bare steel a man carries: an RPG's tube, a machine gun's barrel) glints as the `tube` tier, the
 * point tier's 10-degree cone at the vehicles' barrel gain, 0.45. `weapon` and every other role draw as they did.
 *
 * No model file carries the role yet. The real loader is exercised on the shipped RPG Team with its `weapon` mesh RE-TAGGED IN
 * MEMORY as `tube` (nothing is written), beside the same file untouched, which is also the "without the role" reading.
 * Oracles are LITERALS, and the lobe below is written out by hand, never imported from what is under test.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HDR_GAINS } from './hdr-gains';
import {
  carrySunGlint,
  isSunGlintMaterial,
  setSunGlintPass,
  stepSunGlint,
  SUN_GLINT_PROGRAM_KEY,
  SUN_GLINT_TIERS,
  sunGlintAdd,
  sunGlintGainNow,
  sunGlintMergeShare,
  sunGlintTierOf,
  sunGlintUniforms,
} from './sun-glint';
import { surfaceMaterialFor, sunGlintCloneCount } from './unit-surface';
import { isMeshRole, rampForRole } from './mesh-role';
import { FIGURE_REGIONS } from '../garage/garage-focus';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate } from './mesh-unit';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';
import { isRoleMergeMaterial, ROLE_GLINT_ATTRIBUTE, ROLE_LOOK_ATTRIBUTE } from './role-merge';
import { beginMeshDeathFade, pushMeshWreck } from './mesh-death';
import { SUN_GLINT_SEGMENT, UNIT_SEGMENTS_WITHOUT_NODE_TERM } from '../material-names';

afterEach(() => setSunGlintPass(true));

const COS_10 = 0.984807753; // cos(10 degrees)
const COS_6 = 0.9945218954; // cos(6 degrees)

/** What the program would be compiled from: three's own meshphysical shaders, then the material's hook. */
function compile(m: THREE.Material): { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: number }> } {
  const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: THREE.ShaderChunk.meshphysical_vert, fragmentShader: THREE.ShaderChunk.meshphysical_frag };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
}
const bound = (m: THREE.Material): { gain: number; cos: number } => {
  const u = compile(m).uniforms;
  return { gain: u.uGlintGain.value, cos: u.uGlintCos.value };
};
const figure = (role: string, base: THREE.MeshStandardMaterial = new THREE.MeshStandardMaterial()): THREE.MeshStandardMaterial =>
  surfaceMaterialFor(base, role) as THREE.MeshStandardMaterial;

// ---- The survey's reading, on an ideal straight tube, written out by hand ----------------------------------------------------

/** The half-vector between the sun (-0.406, 0.819, 0.406) and the camera (30 degrees up, at 45 degrees), normalised. */
const H = ((): [number, number, number] => {
  const l = Math.hypot(0.123, 0.786, 0.606);
  return [0.123 / l, 0.786 / l, 0.606 / l];
})();
const SUN = 2.6; // the sun's intensity
/** `smoothstep(cos, mix(cos, 1, 0.6), nh)`: the lobe, as the shader writes it. */
function lobe(nh: number, cos: number): number {
  const t = Math.min(1, Math.max(0, (nh - cos) / ((1 - cos) * 0.6)));
  return t * t * (3 - 2 * t);
}
/**
 * A smooth straight tube raised `elevDeg`, turned through 720 facings. Every ring of it has the same normals, so it is lit along its
 * whole length or not at all: `pct` is the share of facings at which its brightest line is over 1.0 scene-linear (the bloom
 * threshold) from the glint alone, `peak` that line's value, `stripMm` the widest the over-1.0 strip gets round a tube of `radiusM`.
 */
function tubeReading(elevDeg: number, radiusM: number, gain: number, cos: number): { pct: number; peak: number; stripMm: number } {
  const e = (elevDeg * Math.PI) / 180;
  let hits = 0;
  let peak = 0;
  let strip = 0;
  const N = 720;
  for (let k = 0; k < N; k++) {
    const th = (k / N) * Math.PI * 2;
    const ah = Math.cos(e) * Math.cos(th) * H[0] + Math.sin(e) * H[1] + Math.cos(e) * Math.sin(th) * H[2];
    const best = Math.sqrt(1 - ah * ah); // the ring's normal nearest H
    const v = gain * SUN * lobe(best, cos);
    peak = Math.max(peak, v);
    if (v <= 1) continue;
    hits++;
    let lo = 0;
    let hi = Math.PI / 2;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (gain * SUN * lobe(best * Math.cos(mid), cos) > 1) lo = mid;
      else hi = mid;
    }
    strip = Math.max(strip, 2 * radiusM * Math.sin(lo) * 1000);
  }
  return { pct: (100 * hits) / N, peak, stripMm: strip };
}

describe('the numbers (GH-3125: the cheap way, the point tier\'s cone at a lower gain)', () => {
  it('gain 0.45 at 10 degrees; a merged part carries 0.225 of the point gain; the other tiers are untouched', () => {
    expect(HDR_GAINS.sunGlintTube).toBe(0.45);
    expect([HDR_GAINS.sunGlint, HDR_GAINS.sunGlintBarrel]).toEqual([2, 0.45]);
    expect(SUN_GLINT_TIERS).toEqual(['point', 'barrel', 'tube']);
    stepSunGlint();
    expect(sunGlintUniforms('tube').gain.value).toBe(0.45);
    expect(sunGlintUniforms('tube').cos.value).toBeCloseTo(COS_10, 8);
    expect(sunGlintUniforms('point').gain.value).toBe(2);
    expect(sunGlintUniforms('point').cos.value).toBeCloseTo(COS_10, 8);
    expect(sunGlintUniforms('barrel').gain.value).toBe(0.45);
    expect(sunGlintUniforms('barrel').cos.value).toBeCloseTo(COS_6, 8);
  });

  it('the shader\'s lobe is the one read here: the code\'s add equals the hand-written lobe at the tube\'s numbers', () => {
    for (const deg of [0, 3, 6.3, 7.5, 9, 10, 12]) {
      const nh = Math.cos((deg * Math.PI) / 180);
      expect(sunGlintAdd(nh, 0.5, 0.45), `${deg} degrees`).toBeCloseTo(0.45 * lobe(nh, COS_10), 8);
    }
  });

  /** What the product binds for a figure's role: the numbers a lined-up tube of that role is drawn with. */
  const drawnWith = (role: string): { gain: number; cos: number } => {
    stepSunGlint();
    return bound(figure(role));
  };

  it('the reading, RPG tube firing (radius 39 mm by the survey, raised 9 degrees): the glint\'s peak falls from 5.2 to 1.17, a tank barrel\'s', () => {
    const w = drawnWith('weapon');
    const t = drawnWith('tube');
    const weapon = tubeReading(9, 0.039, w.gain, w.cos);
    const tube = tubeReading(9, 0.039, t.gain, t.cos);
    const vehicle = tubeReading(9, 0.039, 0.45, COS_6); // a vehicle's barrel tier, for scale: literals
    expect(weapon.peak).toBeCloseTo(5.2, 6); // the white rod: five times the bloom threshold
    expect(tube.peak).toBeCloseTo(1.17, 6);
    expect(vehicle.peak).toBeCloseTo(1.17, 6);
    // What the cheap way does NOT buy, pinned so nobody reads more into it: the cone is the point's, so the over-1.0 strip is
    // nearly as wide (as a share of the tube's diameter, so of any tube) and shows nearly as often. Six degrees would narrow it.
    const share = (r: { stripMm: number }): number => Math.round((r.stripMm / 78) * 1000) / 1000;
    expect([share(weapon), share(tube), share(vehicle)]).toEqual([0.158, 0.128, 0.077]);
    expect([weapon.pct, tube.pct, vehicle.pct].map((v) => Math.round(v * 10) / 10)).toEqual([16.9, 13.8, 8.3]);
  });

  it('with the steel\'s own shading (about 0.6, the Lavi\'s measured barrel): near 1.8 where weapon reads 5.8, and as often over 1.0', () => {
    // Over 1.0 in all means the glint alone is over 0.4. Read as: gain x SUN x lobe > 0.4, i.e. the same tube at gain / 0.4.
    const t = drawnWith('tube');
    const w = drawnWith('weapon');
    expect(0.6 + tubeReading(9, 0.039, t.gain, t.cos).peak).toBeCloseTo(1.77, 2);
    expect(0.6 + tubeReading(9, 0.039, w.gain, w.cos).peak).toBeCloseTo(5.8, 2);
    const often = (g: { gain: number; cos: number }): number => Math.round(tubeReading(9, 0.039, g.gain / 0.4, g.cos).pct * 10) / 10;
    // The lower gain removes the bloom's excess, not the line: with its base the tube is over 1.0 nearly as often as weapon.
    expect([often(w), often(t)]).toEqual([17.8, 16.4]);
  });

  it('the same peak at every pose the survey read (the lobe saturates), and weapon over 5 at each', () => {
    const t = drawnWith('tube');
    const w = drawnWith('weapon');
    // [elevation, radius]: RPG idle and move, machine gun deployed and carried. One peak, four frequencies.
    const pct: number[] = [];
    for (const [elev, r] of [[42, 0.039], [29, 0.039], [6, 0.04], [14, 0.04]] as const) {
      const tube = tubeReading(elev, r, t.gain, t.cos);
      expect(tube.peak, `raised ${elev}`).toBeCloseTo(1.17, 6);
      expect(tubeReading(elev, r, w.gain, w.cos).peak, `raised ${elev}, as weapon`).toBeCloseTo(5.2, 6);
      pct.push(Math.round(tube.pct * 10) / 10);
    }
    expect(pct).toEqual([16.8, 23.6, 13.5, 14.7]);
  });
});

describe('the role', () => {
  it('`tube` is a mesh role on weapon\'s gunmetal, and the garage\'s firepower focus lights it', () => {
    expect(isMeshRole('tube')).toBe(true);
    // `barrel` is the VEHICLES' glint tier: a role of that name would be read as it.
    expect(isMeshRole('barrel')).toBe(false);
    for (const faction of ['kdf', 'enemy', 'civilian'] as const) expect(rampForRole('tube', faction)).toEqual(rampForRole('weapon', faction));
    expect(FIGURE_REGIONS.firepower.roles).toContain('tube');
  });

  it('its clone glints on the tube tier, bound to 0.45 / cos 10 degrees; weapon and metal stay the point tier at 2', () => {
    stepSunGlint();
    const tube = figure('tube');
    expect(isSunGlintMaterial(tube)).toBe(true);
    expect(sunGlintTierOf(tube)).toBe('tube');
    expect(bound(tube).gain).toBe(0.45);
    expect(bound(tube).cos).toBeCloseTo(COS_10, 8);
    expect(compile(tube).uniforms.uGlintGain).toBe(sunGlintUniforms('tube').gain);
    for (const role of ['weapon', 'metal']) {
      expect(sunGlintTierOf(figure(role)), role).toBe('point');
      expect(bound(figure(role)).gain, role).toBe(2);
    }
    // weapon's own surface: the same roughness and metalness
    expect([tube.roughness, tube.metalness]).toEqual([figure('weapon').roughness, figure('weapon').metalness]);
    // and a role that does not glint still does not
    expect(isSunGlintMaterial(figure('launcher'))).toBe(false);
  });

  it('adds no program: the same key and the same GLSL as a weapon\'s clone', () => {
    const b = figure('tube');
    const w = figure('weapon');
    expect(b.customProgramCacheKey()).toBe(w.customProgramCacheKey());
    expect(b.customProgramCacheKey()).toContain(SUN_GLINT_PROGRAM_KEY);
    expect(compile(b).fragmentShader).toBe(compile(w).fragmentShader);
    expect(compile(b).vertexShader).toBe(compile(w).vertexShader);
  });

  it('one base cut as weapon and as tube gives two clones (they share a ramp, so the memo must keep the tiers apart)', () => {
    const base = new THREE.MeshStandardMaterial();
    const w = figure('weapon', base);
    const b = figure('tube', base);
    expect(b).not.toBe(w);
    expect([sunGlintTierOf(w), sunGlintTierOf(b)]).toEqual(['point', 'tube']);
    expect(figure('tube', base)).toBe(b);
    expect(figure('weapon', base)).toBe(w);
  });

  it('a vehicle\'s gunmetal is still the barrel tier, whatever the role is called', () => {
    for (const role of ['metal', 'turret_metal', 'tube']) {
      const m = surfaceMaterialFor(new THREE.MeshStandardMaterial(), role, undefined, undefined, false, { vehicle: true });
      expect(sunGlintTierOf(m), role).toBe('barrel');
      expect(bound(m).cos, role).toBeCloseTo(COS_6, 8);
    }
  });
});

describe('the glint layer and the clone sites keep the tier', () => {
  it('hiding the layer zeroes the tube tier and a stray write does not bring it back; showing it restores 0.45', () => {
    const b = figure('tube');
    const reached = sunGlintCloneCount();
    expect(reached).toBeGreaterThan(0);
    setSunGlintPass(false);
    expect(sunGlintUniforms('tube').gain.value).toBe(0);
    expect(sunGlintGainNow('tube')).toBe(0);
    expect(bound(b).gain).toBe(0);
    sunGlintUniforms('tube').gain.value = 2;
    stepSunGlint();
    expect(sunGlintUniforms('tube').gain.value).toBe(0);
    setSunGlintPass(true);
    expect(sunGlintUniforms('tube').gain.value).toBe(0.45);
  });

  it('a plain clone re-hooked by carrySunGlint, and a death fade, bind the tube uniforms', () => {
    const src = figure('tube');
    const clone = src.clone();
    carrySunGlint(clone, src);
    expect(sunGlintTierOf(clone)).toBe('tube');
    expect(compile(clone).uniforms.uGlintGain).toBe(sunGlintUniforms('tube').gain);
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), figure('tube')));
    const [swap] = beginMeshDeathFade(root);
    expect(compile(swap.fade).uniforms.uGlintGain).toBe(sunGlintUniforms('tube').gain);
  });

  it('a settled corpse\'s tube binds the constant 0 like any other corpse', () => {
    const live = figure('tube');
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), live));
    pushMeshWreck([], { root, x: 1, y: 1, shown: true }, new THREE.Scene());
    const dead = (root.children[0] as THREE.Mesh).material as THREE.Material;
    expect(dead).not.toBe(live);
    expect(compile(dead).uniforms.uGlintGain.value).toBe(0);
  });
});

describe('what a merged part carries per vertex', () => {
  it('0 for cloth and for the launcher, 1 for a weapon, 0.225 for a tube', () => {
    expect(sunGlintMergeShare(figure('uniform'))).toBe(0);
    expect(sunGlintMergeShare(figure('launcher'))).toBe(0);
    expect(sunGlintMergeShare(figure('weapon'))).toBe(1);
    expect(sunGlintMergeShare(figure('metal'))).toBe(1);
    expect(sunGlintMergeShare(figure('tube'))).toBe(0.225);
    expect(sunGlintMergeShare(new THREE.MeshStandardMaterial())).toBe(0);
  });

  it('refuses a part whose cone is not the merged material\'s (a vehicle\'s 6-degree barrel): a silent 1 would draw it at gain 2', () => {
    const v = surfaceMaterialFor(new THREE.MeshStandardMaterial(), 'metal', undefined, undefined, false, { vehicle: true });
    expect(() => sunGlintMergeShare(v)).toThrow(/barrel tier cannot ride a merged material/);
  });
});

// ---- The real loader, on the RPG Team's shipped file ---------------------------------------------------------------------------

const RPG = fileURLToPath(new URL('../../../../../art/meshes/rpg_team.glb', import.meta.url));
/** The figure roles that carry the team's bake; a headless parse decodes no texture, so they are given one white map, as the browser's decode would. */
const BAKED = new Set(['uniform', 'boot', 'face', 'keffiyeh']);

interface Built {
  meshes: THREE.SkinnedMesh[];
  byName: Map<string, THREE.SkinnedMesh>;
}
async function buildRpg(retag: boolean, merge: boolean): Promise<Built> {
  const gltf = await parseGlbHeadless(readFileSync(RPG));
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  let tagged = 0;
  gltf.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    if (BAKED.has(m.name)) (m.material as THREE.MeshStandardMaterial).map = white;
    if (retag && m.name === 'weapon') {
      m.userData = { ...m.userData, rl_role: 'tube' };
      tagged++;
    }
  });
  if (retag && tagged !== 1) throw new Error(`rpg_team: ${tagged} weapon meshes to re-tag, expected 1`);
  const t = buildMeshUnitTemplate(gltf, 'enemy', 'rpg_team', TEXTURED_INFANTRY_TYPES.has('rpg_team'), undefined, undefined, undefined, merge);
  const meshes: THREE.SkinnedMesh[] = [];
  t.root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });
  return { meshes, byName: new Map(meshes.map((m) => [m.name, m])) };
}
const rangeOf = (merged: THREE.SkinnedMesh, part: string): { start: number; count: number } => {
  const ranges = (merged.userData as { rl_merged_ranges: { name: string; start: number; count: number }[] }).rl_merged_ranges;
  const hit = ranges.find((r) => r.name === part);
  if (!hit) throw new Error(`no part ${part} in ${ranges.map((r) => r.name).join(', ')}`);
  return hit;
};
const arr = (m: THREE.SkinnedMesh, name: string): number[] => Array.from(m.geometry.getAttribute(name).array as ArrayLike<number>);

describe('the RPG Team through the game\'s loader, its weapon mesh re-tagged `tube` in memory', { timeout: 120_000 }, () => {
  it('merged: still ONE mesh; the tube\'s vertices carry 0.225 where they carried 1; every other vertex is byte for byte the same', async () => {
    const before = await buildRpg(false, true);
    const after = await buildRpg(true, true);
    expect(before.meshes.map((m) => m.name)).toEqual(['team_merged']);
    expect(after.meshes.map((m) => m.name)).toEqual(['team_merged']);
    const a = after.meshes[0];
    const b = before.meshes[0];
    const { start, count } = rangeOf(a, 'weapon');
    expect([rangeOf(b, 'weapon').start, rangeOf(b, 'weapon').count]).toEqual([start, count]);
    expect(count).toBeGreaterThan(1000);
    const ga = arr(a, ROLE_GLINT_ATTRIBUTE);
    const gb = arr(b, ROLE_GLINT_ATTRIBUTE);
    expect(ga.length).toBe(gb.length);
    let other = 0;
    for (let i = 0; i < ga.length; i++) {
      if (i >= start && i < start + count) {
        // WITHOUT the role this vertex glints at the full point gain: the white rod.
        expect(gb[i]).toBe(1);
        expect(ga[i]).toBe(Math.fround(0.225));
      } else {
        expect(ga[i]).toBe(gb[i]);
        expect(gb[i] === 0 || gb[i] === 1).toBe(true);
        other++;
      }
    }
    expect(other).toBeGreaterThan(5000);
    // The barrel is weapon's steel: the per-vertex look and colour of the whole team are untouched.
    for (const name of [ROLE_LOOK_ATTRIBUTE, 'color', 'position', 'normal', 'uv', 'skinIndex', 'skinWeight']) expect(arr(a, name), name).toEqual(arr(b, name));
  });

  it('merged: the same program (key and both shader texts) and the point tier\'s uniforms, so no draw call and no program is added', async () => {
    const before = (await buildRpg(false, true)).meshes[0].material as THREE.MeshStandardMaterial;
    const after = (await buildRpg(true, true)).meshes[0].material as THREE.MeshStandardMaterial;
    expect(isRoleMergeMaterial(after)).toBe(true);
    expect(after.customProgramCacheKey()).toBe(before.customProgramCacheKey());
    const ca = compile(after);
    const cb = compile(before);
    expect(ca.fragmentShader).toBe(cb.fragmentShader);
    expect(ca.vertexShader).toBe(cb.vertexShader);
    expect(ca.fragmentShader).toContain('( uGlintGain * vRlGlint * rlGlintLobe');
    expect(ca.uniforms.uGlintGain).toBe(sunGlintUniforms('point').gain);
    expect(ca.uniforms.uGlintCos).toBe(sunGlintUniforms('point').cos);
    // The tube's peak, as this material draws it: the point gain x the vertex's share x the sun.
    expect(ca.uniforms.uGlintGain.value * Math.fround(0.225) * SUN).toBeCloseTo(1.17, 5);
  });

  it('unmerged (what the node path builds): the same five meshes, the tube on the tube tier, the rest as they were', async () => {
    const before = await buildRpg(false, false);
    const after = await buildRpg(true, false);
    expect(after.meshes.map((m) => m.name)).toEqual(before.meshes.map((m) => m.name));
    expect(after.meshes.length).toBe(5);
    for (const [name, mesh] of after.byName) {
      const was = before.byName.get(name)?.material as THREE.MeshStandardMaterial;
      const now = mesh.material as THREE.MeshStandardMaterial;
      if (name === 'weapon') {
        expect([isSunGlintMaterial(was), sunGlintTierOf(was)]).toEqual([true, 'point']);
        expect([isSunGlintMaterial(now), sunGlintTierOf(now)]).toEqual([true, 'tube']);
        expect(bound(now).gain).toBe(0.45);
        expect(now.customProgramCacheKey()).toBe(was.customProgramCacheKey());
        expect([now.roughness, now.metalness, now.color.getHex()]).toEqual([was.roughness, was.metalness, was.color.getHex()]);
      } else {
        expect(isSunGlintMaterial(now), name).toBe(isSunGlintMaterial(was));
        expect(sunGlintTierOf(now), name).toBe('point');
        expect(now.customProgramCacheKey(), name).toBe(was.customProgramCacheKey());
      }
    }
  });

  it('the node path draws no unit glint at all yet, so a tube there is weapon\'s gunmetal without one (the port must give the tube tier its number)', () => {
    expect(UNIT_SEGMENTS_WITHOUT_NODE_TERM.has(SUN_GLINT_SEGMENT)).toBe(true);
  });
});

// ---- Every shipped team: the roles that exist carry what they carried ---------------------------------------------------------

/** What each part of a shipped team carries, by the part's name in the file. Literals: not read from any class table. */
const SHARE_BY_PART: Readonly<Record<string, number>> = {
  // The twelve part names the 27 shipped teams merge (24 Dec 2026): 22 carry a `weapon`, 13 a `metal`, one a `launcher`.
  weapon: 1, metal: 1,
  uniform: 0, boot: 0, face: 0, skin_shadow: 0, keffiyeh: 0, webbing: 0, charge: 0, wood: 0, launcher: 0, sling: 0,
};

describe('every shipped team, merged: a share of exactly 0 or 1 on every vertex, by the part\'s name', { timeout: 240_000 }, () => {
  const DIR = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
  const TEAMS = readdirSync(DIR).filter((n) => n.endsWith('.glb')).map((n) => n.replace(/\.glb$/, ''));

  it('27 teams or more, no part unnamed in the table, weapon and metal 1, cloth and launcher 0', async () => {
    expect(TEAMS.length).toBeGreaterThanOrEqual(27);
    const seen = new Map<string, number>();
    for (const team of TEAMS) {
      const gltf = await parseGlbHeadless(readFileSync(`${DIR}${team}.glb`));
      const faction = team.startsWith('sarim') || team === 'wounded_sarim' ? 'enemy' : 'kdf';
      const t = buildMeshUnitTemplate(gltf, faction, team, TEXTURED_INFANTRY_TYPES.has(team));
      t.root.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        const ranges = (m.userData as { rl_merged_ranges?: { name: string; start: number; count: number }[] }).rl_merged_ranges;
        if (!ranges) return; // a part left alone draws with its own material: the tier tests above
        const glint = m.geometry.getAttribute(ROLE_GLINT_ATTRIBUTE);
        for (const r of ranges) {
          const want = SHARE_BY_PART[r.name];
          expect(want, `${team}: part ${r.name} is not in the table`).toBeDefined();
          let bad = -1;
          for (let i = r.start; i < r.start + r.count && bad < 0; i++) if (glint.getX(i) !== want) bad = i;
          expect(bad, `${team} ${r.name}: vertex ${bad} carries ${bad < 0 ? '' : glint.getX(bad)}, wanted ${want}`).toBe(-1);
          seen.set(r.name, (seen.get(r.name) ?? 0) + r.count);
        }
      });
    }
    expect(seen.get('weapon') ?? 0).toBeGreaterThan(20_000);
    expect(seen.get('uniform') ?? 0).toBeGreaterThan(100_000);
    expect(seen.get('launcher') ?? 0).toBeGreaterThan(3_000);
  });
});

