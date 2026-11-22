/**
 * GH-1438 E14 crowd readback: 64 civilians from the REAL shipped GLBs through `instantiateMeshUnit(template, type, entityId)`,
 * then the colour each instance's DRAWN meshes actually hold. A tint table that is built but never bound reads as one tone here.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseGlbHeadless } from './headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, liftWoundedMeshTemplate, type MeshUnitTemplate } from './mesh-unit';
import { civilianHueAB, civilianHueOf, hueAngleDeg, hueChroma, hueLuma, shiftRgb, CIVILIAN_HUE_BOUNDS, CIVILIAN_HUE_PROGRAM_KEY } from './civilian-hue';
import { civilianHueAxis, civilianTones, civilianTintMultiplier } from './civilian-tint';
import { readRamp } from './mesh-role';
import { hexToLinear } from '../terrain/shared';
import { meshRoleOf } from './civilian-tint';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const FIGURES = ['civilian_child', 'civilian_woman', 'farm_worker', 'office_worker'] as const;
const N = 256;

async function loadTemplates(): Promise<MeshUnitTemplate[]> {
  const templates: MeshUnitTemplate[] = [];
  for (const f of FIGURES) {
    const bytes = readFileSync(fileURLToPath(new URL(`../../../../../art/meshes/civilians/${f}.glb`, import.meta.url)));
    const gltf = await parseGlbHeadless(bytes);
    // The headless parse decodes no image: stand a placeholder map in, so this exercises the TEXTURED path that ships.
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map = new THREE.Texture();
    });
    templates.push(buildMeshUnitTemplate(gltf, 'civilian', `${f}.glb`, TEXTURED_INFANTRY_TYPES.has('civilians')));
  }
  return templates;
}

const wrapDeg = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;
const HUED_ROLES = ['face', 'uniform', 'keffiyeh'] as const;
/** The anchor of a role: the mid colour of the ramp its tone is read from (`water` cloth, `skin`), linear. */
const anchorOf = (role: string): [number, number, number] => {
  const ramp = readRamp(role === 'face' ? 'skin' : 'water');
  const a = hexToLinear(ramp[0]);
  const b = hexToLinear(ramp[ramp.length - 1]);
  return [0, 1, 2].map((c) => (a[c] + b[c]) / 2) as [number, number, number];
};

describe('civilian crowd: tones in use (GH-1438 E14)', () => {
  it('256 shipped civilians (64 per figure) draw at least 5 skin and 5 cloth colours per figure, on materials that differ', async () => {
    const templates = [];
    for (const f of FIGURES) {
      const bytes = readFileSync(fileURLToPath(new URL(`../../../../../art/meshes/civilians/${f}.glb`, import.meta.url)));
      const gltf = await parseGlbHeadless(bytes);
      // The headless parse decodes no image, so `material.map` is null and the template takes the PALETTE path. The browser decodes
      // the bake and takes the TEXTURED path: stand a placeholder map in, so this exercises the path that ships.
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map = new THREE.Texture();
      });
      templates.push(buildMeshUnitTemplate(gltf, 'civilian', `${f}.glb`, TEXTURED_INFANTRY_TYPES.has('civilians')));
    }
    const skin = new Set<string>();
    const cloth = new Set<string>();
    const scarf = new Set<string>();
    const faceMats = new Set<THREE.Material>();
    const clothMats = new Set<THREE.Material>();
    const report: string[] = [];
    for (let id = 0; id < N; id++) {
      const root = instantiateMeshUnit(templates[id % 4], 'civilians', id).root;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const role = meshRoleOf(m);
        const mat = m.material as THREE.MeshStandardMaterial;
        const key = `${id % 4}:${[mat.color.r, mat.color.g, mat.color.b].map((v) => v.toFixed(4)).join(",")}`;
        if (role === 'face') { skin.add(key); faceMats.add(mat); }
        if (role === 'uniform') { cloth.add(key); clothMats.add(mat); }
        if (role === 'keffiyeh') scarf.add(key);
        if (id < 4) report.push(`fig${id} role=${role} mat=${mat.name} color=${mat.color.getHexString()}`);
      });
    }
    console.log(report.join('\n'));
    console.log(`distinct skin(fig:color)=${skin.size} cloth=${cloth.size} scarf=${scarf.size} faceMats=${faceMats.size} clothMats=${clothMats.size}`);
    for (let f = 0; f < 4; f++) {
      expect([...skin].filter((k) => k.startsWith(`${f}:`)).length, `figure ${f} skin tones`).toBeGreaterThanOrEqual(5);
      expect([...cloth].filter((k) => k.startsWith(`${f}:`)).length, `figure ${f} cloth tones`).toBeGreaterThanOrEqual(5);
    }
    expect(faceMats.size).toBeGreaterThanOrEqual(20);
    expect(clothMats.size).toBeGreaterThanOrEqual(20);
  });
});

describe('civilian crowd: clothing hue and chroma in use (GH-1438 E14, lead ruling 22 Nov option 1)', () => {
  it('256 shipped civilians: at least 5 cloth hues per figure, each within 25 degrees of the ramp hue and inside the palette band, luminance untouched', async () => {
    const templates = await loadTemplates();
    type Seen = { hues: Set<string>; looks: Set<string> };
    const perFigure = Array.from({ length: 4 }, (): Seen & { skinHues: Set<string> } => ({ hues: new Set(), looks: new Set(), skinHues: new Set() }));
    let maxDeg = 0;
    let minChroma = Infinity;
    let maxChroma = 0;
    let maxSkinDeg = 0;
    for (let id = 0; id < N; id++) {
      const tones = civilianTones(id);
      const root = instantiateMeshUnit(templates[id % 4], 'civilians', id).root;
      const look: string[] = [];
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const role = meshRoleOf(m);
        if (!(HUED_ROLES as readonly string[]).includes(role)) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        const axis = civilianHueAxis(role)!;
        const want = civilianHueAB(role, tones[axis]);
        // Read back what the DRAWN material carries (the pair the shader's uniform is made from), not what the hash says.
        const got = civilianHueOf(mat) ?? { a: 1, b: 0 };
        expect(got.a, `id ${id} ${role} a`).toBeCloseTo(want.a, 9);
        expect(got.b, `id ${id} ${role} b`).toBeCloseTo(want.b, 9);
        if (tones[axis] !== 2) expect(mat.customProgramCacheKey(), `id ${id} ${role} carries the hook`).toContain(CIVILIAN_HUE_PROGRAM_KEY);
        // Applied to the ramp's own mid colour: within the bound of the anchor, chroma within the bound, luma unchanged.
        const anchor = anchorOf(role);
        const out = shiftRgb(anchor, got.a, got.b);
        const deg = Math.abs(wrapDeg(hueAngleDeg(out) - hueAngleDeg(anchor)));
        const ch = hueChroma(out) / hueChroma(anchor);
        const band = role === 'face' ? CIVILIAN_HUE_BOUNDS.skin : CIVILIAN_HUE_BOUNDS.cloth;
        expect(deg, `id ${id} ${role} hue offset`).toBeLessThanOrEqual(band.maxDeg + 0.5);
        expect(Math.abs(ch - 1), `id ${id} ${role} chroma`).toBeLessThanOrEqual(band.maxChroma + 0.02);
        expect(hueLuma(out), `id ${id} ${role} luma`).toBeCloseTo(hueLuma(anchor), 4);
        // The luminance tone is unchanged: the material's colour IS the luminance-only tone's (the hue is not in `color`).
        const lumOnly = civilianTintMultiplier(role, tones[role === 'face' ? 'skin' : role === 'uniform' ? 'cloth' : 'scarf']);
        const shipped = templates[id % 4].civilianTint!.byRole.get(role)!.look(2, 2) as THREE.MeshStandardMaterial;
        [mat.color.r / shipped.color.r, mat.color.g / shipped.color.g, mat.color.b / shipped.color.b].forEach((x, c) => expect(x, `id ${id} ${role} tone`).toBeCloseTo(lumOnly[c], 6));
        if (role === 'face') maxSkinDeg = Math.max(maxSkinDeg, deg);
        else maxDeg = Math.max(maxDeg, deg);
        minChroma = Math.min(minChroma, ch);
        maxChroma = Math.max(maxChroma, ch);
        const f = perFigure[id % 4];
        if (role === 'uniform') f.hues.add(`${got.a.toFixed(4)},${got.b.toFixed(4)}`);
        if (role === 'face') f.skinHues.add(`${got.a.toFixed(4)},${got.b.toFixed(4)}`);
        look.push(`${role}:${mat.color.getHexString()}:${got.a.toFixed(3)},${got.b.toFixed(3)}`);
      });
      perFigure[id % 4].looks.add(look.join('|'));
    }
    for (let f = 0; f < 4; f++) {
      expect(perFigure[f].hues.size, `figure ${f} distinct cloth hues`).toBeGreaterThanOrEqual(5);
      expect(perFigure[f].skinHues.size, `figure ${f} distinct skin hues`).toBeGreaterThanOrEqual(5);
    }
    // The span is really used (not a bound nothing reaches).
    expect(maxDeg).toBeGreaterThan(24);
    expect(maxSkinDeg).toBeGreaterThan(7);
    console.log(
      `hue span cloth=+-${maxDeg.toFixed(1)}deg skin=+-${maxSkinDeg.toFixed(1)}deg chroma=${minChroma.toFixed(2)}..${maxChroma.toFixed(2)}; ` +
        perFigure.map((f, i) => `fig${i}: ${f.hues.size} cloth hues, ${f.skinHues.size} skin hues, ${f.looks.size} distinct looks`).join('; ')
    );
    for (const t of templates) {
      const entries = [...t.civilianTint!.byRole.values()];
      console.log(`template materials: own=${t.materials.length} tintOwned=${t.civilianTint!.owned.length} roles=${entries.length}`);
    }
  });

  it('a WOUNDED civilian type: every tone and hue material takes the albedo floor, and keeps its hue (the lift reaches the extra looks)', async () => {
    const templates = (await loadTemplates()).map(liftWoundedMeshTemplate);
    for (let id = 0; id < N; id++) {
      const root = instantiateMeshUnit(templates[id % 4], 'civilians', id).root;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        expect(mat.userData.rlWoundedUniforms, `id ${id} ${meshRoleOf(m)} has the wounded floor`).toBeDefined();
        expect(mat.customProgramCacheKey(), `id ${id} ${meshRoleOf(m)} key`).toContain('rl-wounded-floor');
        const role = meshRoleOf(m);
        const axis = civilianHueAxis(role);
        if (axis !== null && civilianTones(id)[axis] !== 2) expect(civilianHueOf(mat), `id ${id} ${role} keeps its hue`).not.toBeNull();
      });
    }
    // The lifted looks are the template's to free.
    for (const t of templates) for (const e of t.civilianTint!.byRole.values()) for (let tone = 0; tone < 5; tone++) for (let hue = 0; hue < 5; hue++) { const l = e.look(tone, hue); expect(t.materials.includes(l) || t.civilianTint!.owned.includes(l)).toBe(true); }
  });
});
