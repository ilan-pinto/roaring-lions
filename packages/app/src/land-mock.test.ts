/**
 * MOCK (GH-3187): the land mock's three sandbox switches, held on the map the mock is drawn on, Tel Marum.
 *
 * The rule every check here serves: what the player sees equals what the sim does. The drawn cliff keeps the blocked tiles'
 * outline, the stones at its foot are too low to read as cover, and a boot without a switch is today's land to the bit.
 * Oracles are literals: the numbers below are restated from the issue and the plan, never imported from the code under test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import type { RendererOptions } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import {
  buildGroundTiled,
  buildLandField,
  buildScatterTiled,
  chipCorners,
  cliffCollapsed,
  cliffContext,
  cliffSeeds,
  cliffTile,
  crownEdgeMask,
  crownMask,
  crownRockWeightAt,
  liftCrowns,
  buildTerrainSurface,
  isTerrace,
  smoothLevel,
  surfaceWorldY,
  type DecorPlacement,
  type TerrainInput,
} from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { landMockDecor, withLandMock } from './land-mock-flag';
import { decorFamiliesFor } from './mesh-catalogue';

const MAP = 'tel_marum' as MapId;
const BG = paletteColor('shadow.1');
/** One elevation level in world units (`WORLD_PER_LEVEL`), restated: 0.7655 m at 3 m a tile. */
const LEVEL = 0.255155;

function optionsFor(preset: 'high' | 'medium' | 'low' = 'high'): RendererOptions {
  return rendererOptionsFor(parseMap(maps[MAP]), { colorVision: 'default', quality: preset }, '/');
}

function compose(extra: { cliffs?: true; clumps?: true } = {}): { input: TerrainInput; decor: readonly DecorPlacement[]; tones: RendererOptions['terrainTones'] } {
  const parsed = parseMap(maps[MAP]);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  // The plants switch also names the tree, so it is taken through the switch itself.
  const tones = extra.clumps === true ? withLandMock(optionsFor(), new URLSearchParams(extra.cliffs === true ? 'clumps&cliffs' : 'clumps'), true, { theme: 'highland', preset: 'high' }).options.terrainTones : { ...optionsFor().terrainTones, ...extra };
  // As the renderer composes it (`ThreeRenderer.applyCrowns`): the small rock summit is lifted and drawn smooth, not terraced.
  const crown = crownMask(parsed.decor as Uint8Array, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, tones };
}

/** The drawn surface of tile `t` of a built ground at `(px, pz)` seen from above: the highest up-facing triangle over the point
 *  (with `faces`, a face counts too), or null. */
function drawnOn(g: ReturnType<typeof buildGroundTiled>, t: number, px: number, pz: number, faces = false): number | null {
  const P = g.mesh.positions;
  const I = g.mesh.indices;
  const wall = g.mesh.wallAlbedo as Float32Array;
  let best: number | null = null;
  for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
    const a = I[k] as number;
    const b = I[k + 1] as number;
    const c = I[k + 2] as number;
    if (!faces && (wall[a] as number) >= 0) continue;
    const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
    const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
    const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-12) continue;
    const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
    const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
    if (best === null || h > best) best = h;
  }
  return best;
}

const today = compose();
const cliffs = compose({ cliffs: true });
const clumps = compose({ clumps: true });
/** The mock as the capture draws its plants and its rock: both switches. */
const both = compose({ cliffs: true, clumps: true });

describe('GH-3187 the switches', () => {
  const base = optionsFor();
  const candidate = { theme: 'highland', preset: 'high' };

  it('hands back the same options object when no switch is asked for, or each is asked off', () => {
    expect(withLandMock(base, new URLSearchParams(''), true, candidate).options).toBe(base);
    expect(withLandMock(base, new URLSearchParams('cliffs=0&calmground=off&clumps=false'), true, candidate).options).toBe(base);
  });

  it('is sandbox only: a mission keeps its options and is told why', () => {
    const got = withLandMock(base, new URLSearchParams('cliffs&calmground&clumps'), false, candidate);
    expect(got.options).toBe(base);
    expect(got.on).toEqual([]);
    expect(got.warnings).toHaveLength(1);
  });

  it('each switch changes only what it names', () => {
    const c = withLandMock(base, new URLSearchParams('cliffs'), true, candidate);
    expect(c.on).toEqual(['cliffs']);
    // ... and the loose slabs' tint, which goes from the theme's karst.3 to the plateau top's own karst.2 (literals).
    expect(base.terrainTones.decorColors?.['slab:rock']).toBe('#6E6960');
    expect(c.options).toEqual({
      ...base,
      terrainTones: { ...base.terrainTones, cliffs: true, decorColors: { ...base.terrainTones.decorColors, 'slab:rock': '#8A857A' } },
    });
    // No other theme's slabs are retinted: its plateau top is another key.
    const elsewhere = withLandMock(base, new URLSearchParams('cliffs'), true, { theme: 'arid', preset: 'high' });
    expect(elsewhere.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, cliffs: true } });
    const p = withLandMock(base, new URLSearchParams('clumps'), true, candidate);
    expect(p.on).toEqual(['clumps']);
    // ... and the species of a single tree on the highland's open ground: an olive (`tree`) where the theme has a cedar.
    expect(base.terrainTones.openScatter?.tree).toBe('cedar');
    expect(p.options).toEqual({ ...base, terrainTones: { ...base.terrainTones, clumps: true, openScatter: { ...base.terrainTones.openScatter, tree: 'tree' } } });
    // No other theme's trees change.
    expect(withLandMock(base, new URLSearchParams('clumps'), true, { theme: 'arid', preset: 'high' }).options).toEqual({ ...base, terrainTones: { ...base.terrainTones, clumps: true } });
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate);
    expect(g.on).toEqual(['calmground']);
    expect(g.options.terrainTones.cliffs).toBeUndefined();
    expect(g.options.terrainTones.clumps).toBeUndefined();
  });

  it('the calmer ground is terrain2 with round 1\'s sand a step darker, the fine-gravel image, terrain2\'s rock and the land field', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options;
    expect(g.terrain2).toBe(true);
    expect(g.groundTextureUrl).toBe('/textures/t2/gravelly_sand.png'.replace('/textures/', (base.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '')));
    // The rock is terrain2's own image, the one with height, so a rock top's earth lies in the rock's joints.
    expect(g.rockTextureUrl).toBe('/textures/t2/rock_face_03.png'.replace('/textures/', (base.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '')));
    expect(g.rockTextureUrl).not.toBe(base.rockTextureUrl);
    // Literals, read from data/palette.json: limestone.6 (round 1 drew limestone.5, one step lighter), karst.1 and mud.0 for the
    // slow drift, mud.1 for the earth, and limestone.7 / limestone.5 for the flecks: one step each side of the ground.
    expect(g.terrainTones.open).toBe('#8C7659');
    expect(g.terrainTones.macroHue).toEqual(['#ABA698', '#8E6F55']);
    expect(g.terrainTones.earth).toBe('#725944');
    expect(g.terrainTones.calmScatter).toEqual(['#75624A', '#A28C6E']);
    expect(g.terrainTones.soilSoft).toBe(true);
    // Round 3: the land field carries no tone of its own. No pale ground and no grey stone on the open ground.
    expect(g.terrainTones.landform).toBe(true);
    expect([g.terrainTones.open, g.terrainTones.earth, ...(g.terrainTones.calmScatter ?? [])]).toEqual(['limestone.6', 'mud.1', 'limestone.7', 'limestone.5'].map((k) => paletteColor(k)));
    // GH-1226's height blend is the theme's own, untouched.
    expect(g.terrainTones.heightBlend).toBe(base.terrainTones.heightBlend);
    // Every tone it does not name is today's.
    const rest = (t: typeof g.terrainTones): unknown => ({ ...t, open: '', macroHue: undefined, earth: '', calmScatter: undefined, soilSoft: undefined, landform: undefined });
    expect(rest(g.terrainTones)).toEqual(rest(base.terrainTones));
  });

  // CIE L*a*b* (D65) of an sRGB hex, written out here so the check owns its own colour maths.
  const lab = (hex: string): [number, number, number] => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as [number, number, number];
    const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
    const X = f((0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.95047);
    const Y = f(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
    const Z = f((0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.08883);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  };
  const far = (a: string, b: string): number => Math.hypot(...lab(a).map((v, i) => v - (lab(b)[i] as number)));

  // What the ground program draws: a mix in LINEAR light of the ground's tone and another, at `k` of the other.
  const mixed = (ground: string, other: string, k: number): string => {
    const lin = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const a = lin(ground);
    const b = lin(other);
    const out = a.map((v, i) => v + ((b[i] as number) - v) * k).map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
    return `#${out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  };

  it('the open ground is a step darker than round 1\'s and still lighter than today\'s', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options.terrainTones;
    // Literals: round 1 drew limestone.5 (`#A28C6E`, L* 59.5) and today's highland draws dust.5 (`#806032`, L* 43.0). The two
    // KDF units and the two Sarim units all stood out less on round 1's ground at dusk than on today's, so the ground goes
    // one step down its own ramp, not up.
    const L = lab(g.open)[0];
    expect(L).toBeLessThan(lab('#A28C6E')[0] - 6);
    expect(L).toBeGreaterThan(lab('#806032')[0] + 6);
    // And it is sand still, not today's orange: under two thirds of today's chroma.
    const chroma = (hex: string): number => Math.hypot(lab(hex)[1], lab(hex)[2]);
    expect(chroma(g.open)).toBeLessThan(0.67 * chroma('#806032'));
    expect(base.terrainTones.open).toBe('#806032');
  });

  it('at dusk, and only at dusk, each of the land\'s tones is one step further down its own ramp: the open ground is as dark as today\'s', () => {
    const at = (timeOfDay?: string): RendererOptions['terrainTones'] => withLandMock(base, new URLSearchParams('calmground'), true, { ...candidate, ...(timeOfDay === undefined ? {} : { timeOfDay }) }).options.terrainTones;
    const day = at();
    const dusk = at('dusk');
    // Literals: limestone.6, .7 and .8, karst.1 and .2, mud.0, .1 and .2, limestone.5.
    expect(day.open).toBe('#8C7659');
    expect(dusk.open).toBe('#75624A');
    expect(day.macroHue).toEqual(['#ABA698', '#8E6F55']);
    expect(dusk.macroHue).toEqual(['#8A857A', '#725944']);
    expect(day.earth).toBe('#725944');
    expect(dusk.earth).toBe('#584535');
    expect(day.calmScatter).toEqual(['#75624A', '#A28C6E']);
    expect(dusk.calmScatter).toEqual(['#5E4E3A', '#8C7659']);
    // Every other time of day is the day's land.
    for (const t of ['day', 'dawn', 'night', 'noon']) expect(at(t)).toEqual(day);
    // Run 5 measured the dusk ground at 1.6 times today's luminance. The dusk tone has about two thirds of the day tone's
    // luminance, and the lightness of today's own dust.5 (`#806032`) to within one L*.
    const lum = (hex: string): number => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
    };
    expect(lum(dusk.open) / lum(day.open)).toBeGreaterThan(0.6);
    expect(lum(dusk.open) / lum(day.open)).toBeLessThan(0.75);
    expect(Math.abs(lab(dusk.open)[0] - lab('#806032')[0])).toBeLessThan(1);
  });

  it('the earth is brown and weak: at its strongest a visible step from the ground, weaker than round 1\'s patch, darker, and not red', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options.terrainTones;
    // The first mock run mixed terracotta.1 (`#9E4F30`) in at 0.55 and it read as a brick-red stain. Round 1 answered with the
    // brown mud.0 (`#8E6F55`) at 0.55 on limestone.5; round 2 tried terracotta.1 at 0.35 over broad areas and the real frame
    // read that as a stain again. Round 3: the earth is one step down the brown (mud.1) and is drawn at 0.4 at its strongest
    // (`LAND_EARTH_TONE`, a literal here; `mesh.terrain2.test.ts` pins the number in the program), at a cliff's foot only.
    const R1 = '#A28C6E';
    const round1 = far(R1, mixed(R1, '#8E6F55', 0.55));
    const stain = far(R1, mixed(R1, '#9E4F30', 0.55));
    const now = far(g.open, mixed(g.open, g.earth, 0.4));
    // Weak: under round 1's patch, and under a third of the stain.
    expect(now).toBeLessThan(0.85 * round1);
    expect(now).toBeLessThan(stain / 3);
    // Still a patch one can see: over 3 (a just-noticeable step is about 2).
    expect(now).toBeGreaterThan(3);
    // Not red: next to no move to the red side (a*) of the ground; the tone the frame read as a stain moved 7.2.
    const red = lab(mixed(g.open, g.earth, 0.4))[1] - lab(g.open)[1];
    expect(Math.abs(red)).toBeLessThan(1.5);
    expect(lab(mixed(R1, '#9E4F30', 0.35))[1] - lab(R1)[1]).toBeGreaterThan(6);
    // And darker than the ground, as damp earth is.
    expect(lab(mixed(g.open, g.earth, 0.4))[0]).toBeLessThan(lab(g.open)[0] - 2);
  });

  it('a stone fleck is one small step from the ground, on either side of it, and no greyer than the ground is', () => {
    const g = withLandMock(base, new URLSearchParams('calmground'), true, candidate).options.terrainTones;
    const [dark, light] = g.calmScatter as readonly [string, string];
    for (const fleck of [dark, light]) {
      expect(far(g.open, fleck)).toBeLessThan(9);
      expect(Math.hypot(lab(fleck)[1], lab(fleck)[2])).toBeGreaterThan(Math.hypot(lab(g.open)[1], lab(g.open)[2]) - 4);
    }
    expect(lab(dark)[0]).toBeLessThan(lab(g.open)[0]);
    expect(lab(light)[0]).toBeGreaterThan(lab(g.open)[0]);
  });

  it('the calmer ground is refused on Low and on another theme, with the options untouched', () => {
    const low = withLandMock(optionsFor('low'), new URLSearchParams('calmground'), true, { theme: 'highland', preset: 'low' });
    expect(low.on).toEqual([]);
    expect(low.warnings).toHaveLength(1);
    expect(low.options.terrain2).toBeUndefined();
    const arid = withLandMock(base, new URLSearchParams('calmground'), true, { theme: 'arid', preset: 'high' });
    expect(arid.options).toBe(base);
    expect(arid.warnings).toHaveLength(1);
  });
});

describe('GH-3187 &cliffs on Tel Marum: the drawn cliff keeps the blocked tiles\' outline', () => {
  const { input, tones } = cliffs;
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('Tel Marum has no cliff tile under &cliffs');
  const before = buildGroundTiled(today.input, today.tones, BG);
  // karst.2 (#8A857A), a literal: the theme's blocked tone karst.3 lifted 0.4 of the way to its lit rock karst.1.
  const PLATEAU_TONE = [0x8a, 0x85, 0x7a];
  const after = buildGroundTiled(input, tones, BG);
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);
  // Tel Marum's one rock summit drawn smooth is the 3 by 2 crown at columns 23-25, rows 20-21 (read off the map file); with
  // the ring of ground round it, columns 22-26 by rows 19-22: twenty tiles, as literals.
  const SUMMIT_RING = new Set<number>();
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) SUMMIT_RING.add(y * 48 + x);

  it('finds the cliff tiles: every one is a blocked ridge tile with lower ground beside it', () => {
    expect(cliffTiles.length).toBeGreaterThan(150);
    for (const t of cliffTiles) {
      expect(input.blocked[t]).not.toBe(0);
      // 4 is `DECOR_RIDGE`: a building's wall is never stepped.
      expect((input.decor as Uint8Array)[t]).toBe(4);
      const x = t % width;
      const y = (t - x) / width;
      let lower = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if ((elevation[ny * width + nx] as number) <= (elevation[t] as number) - 1) lower = true;
        }
      }
      expect(lower).toBe(true);
    }
  });

  it('steps a ridge and never a building: a blocked tile that is not a `^` keeps its straight wall', () => {
    // No Tel Marum building stands on a step, so this one rule is held on a hand-built 3x3: a ridge and a building, each two
    // levels above open ground.
    const n = 9;
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 4, 0, 0, 0, 0, 0]),
      elevation: Uint8Array.from([0, 0, 0, 2, 0, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 0, 1, 0, 0, 0]),
      cover: new Uint8Array(n),
      cliffs: true,
    };
    const got = cliffContext(tiny, buildTerrainSurface(tiny));
    expect(got).not.toBeNull();
    expect(Array.from((got as NonNullable<typeof got>).mask)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0]);
  });

  it('no key on today\'s input, so today\'s build never asks', () => {
    expect('cliffs' in today.input).toBe(false);
    expect(cliffContext(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('changes no tile but a ridge tile: every other tile\'s vertices are today\'s, byte for byte; a plain ridge tile moves in colour only', () => {
    let compared = 0;
    let plainRidge = 0;
    let lifted = 0;
    let mixedTiles = 0;
    for (let t = 0; t < width * height; t++) {
      if (ctx.mask[t] !== 0) continue;
      const a0 = before.vertexStart[t] as number;
      const a1 = before.vertexStart[t + 1] as number;
      const b0 = after.vertexStart[t] as number;
      const b1 = after.vertexStart[t + 1] as number;
      expect(b1 - b0).toBe(a1 - a0);
      // `4` is DECOR_RIDGE, written as a literal: the plateau behind the cut blocks takes the lifted top tone and nothing else.
      const ridge = input.decor !== null && input.decor[t] === 4;
      // A smooth summit's tiles and the ring round them are mixed-tone patches (their own block below): colour only.
      const mixed = SUMMIT_RING.has(t);
      if (mixed) mixedTiles++;
      for (const [arr, size] of [['positions', 3], ['colors', 3], ['normals', 3], ['wallAlbedo', 1], ['groundUv', 2]] as const) {
        if ((ridge || mixed) && arr === 'colors') continue;
        const A = (before.mesh[arr] as Float32Array).subarray(a0 * size, a1 * size);
        const B = (after.mesh[arr] as Float32Array).subarray(b0 * size, b1 * size);
        expect(Buffer.from(B.buffer, B.byteOffset, B.byteLength).equals(Buffer.from(A.buffer, A.byteOffset, A.byteLength))).toBe(true);
      }
      if (ridge && !mixed) {
        plainRidge++;
        // Its top vertices (wallAlbedo -1) are the plateau tone, the same one a cut block's plain top carries: karst.2,
        // brighter than today's karst.3. Its faces keep today's colours.
        const C0 = before.mesh.colors;
        const C1 = after.mesh.colors;
        const W = after.mesh.wallAlbedo as Float32Array;
        for (let v = b0; v < b1; v++) {
          const same = C1[v * 3] === C0[(a0 + v - b0) * 3] && C1[v * 3 + 1] === C0[(a0 + v - b0) * 3 + 1] && C1[v * 3 + 2] === C0[(a0 + v - b0) * 3 + 2];
          if (W[v] !== -1) {
            expect(same).toBe(true);
            continue;
          }
          expect([C1[v * 3], C1[v * 3 + 1], C1[v * 3 + 2]].map((c) => Math.round((c as number) * 255))).toEqual(PLATEAU_TONE);
          lifted++;
        }
      }
      compared++;
    }
    expect(compared).toBe(width * height - cliffTiles.length);
    expect(mixedTiles).toBe(20);
    expect(plainRidge).toBeGreaterThan(20);
    expect(lifted).toBeGreaterThan(80);
  });

  it('draws nothing outside the blocked tile and nothing above its own level (no spire)', () => {
    const P = after.mesh.positions;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = (elevation[t] as number) * LEVEL;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        expect(P[v * 3] as number).toBeGreaterThanOrEqual(x);
        expect(P[v * 3] as number).toBeLessThanOrEqual(x + 1);
        expect(P[v * 3 + 2] as number).toBeGreaterThanOrEqual(y);
        expect(P[v * 3 + 2] as number).toBeLessThanOrEqual(y + 1);
        expect(P[v * 3 + 1] as number).toBeLessThanOrEqual(top + 1e-4);
      }
    }
  });

  /** The feet of a cliff tile: its neighbours on the map at least one level below it, as `[dx, dy, level]`. */
  const feetOf = (t: number): [number, number, number][] => {
    const x = t % width;
    const y = (t - x) / width;
    const out: [number, number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const level = elevation[ny * width + nx] as number;
        if (level <= (elevation[t] as number) - 1) out.push([dx, dy, level]);
      }
    }
    return out;
  };
  /** Tiles from `(px, pz)` to the nearest foot's square. */
  const footDistance = (t: number, px: number, pz: number): number => {
    const x = t % width;
    const y = (t - x) / width;
    let best = Infinity;
    for (const [dx, dy] of feetOf(t)) {
      best = Math.min(best, Math.hypot(Math.max(x + dx - px, 0, px - x - dx - 1), Math.max(y + dy - pz, 0, pz - y - dy - 1)));
    }
    return best;
  };
  /** The drawn surface of tile `t` at `(px, pz)` seen from above: the highest up-facing triangle over the point, or null. */
  const P = after.mesh.positions;
  const I = after.mesh.indices;
  const wall = after.mesh.wallAlbedo as Float32Array;
  const drawnAt = (t: number, px: number, pz: number, faces = false): number | null => {
    let best: number | null = null;
    for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
      const a = I[k] as number;
      const b = I[k + 1] as number;
      const c = I[k + 2] as number;
      if (!faces && (wall[a] as number) >= 0) continue;
      const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
      const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
      const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
      if (best === null || h > best) best = h;
    }
    return best;
  };

  it('cuts each cliff tile into blocks that cover it exactly once', () => {
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      let area = 0;
      for (const part of cliffTile(ctx, x, y).parts) {
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        // The ground's own winding: every block's outline turns the same way.
        expect(a).toBeGreaterThan(0);
        area += a / 2;
      }
      expect(area).toBeCloseTo(1, 9);
      expect(area).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('no bay runs deeper than 0.45 of a tile from the line it opens on, and a bay opens on a side, never on a corner alone', () => {
    let bays = 0;
    let tallBays = 0;
    let atCorner = 0;
    const dropsFrom = (top: number, nx: number, ny: number): boolean => nx >= 0 && ny >= 0 && nx < width && ny < height && top - (elevation[ny * width + nx] as number) >= 1;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        const s = part.seed;
        if (!s.bay) continue;
        bays++;
        expect(Math.abs(s.bayDx) + Math.abs(s.bayDy)).toBe(1);
        if ((elevation[s.tile] as number) - (elevation[((s.tile - (s.tile % width)) / width + s.bayDy) * width + (s.tile % width) + s.bayDx] as number) >= 2) tallBays++;
        const ox = s.tile % width;
        const oy = (s.tile - ox) / width;
        // Its seed's place along the side: within 0.4 of an end where the tile drops round that end too, it would cut the corner.
        const f = s.bayDx !== 0 ? s.z - oy : s.x - ox;
        const top = elevation[s.tile] as number;
        const lo = s.bayDx !== 0 ? dropsFrom(top, ox, oy - 1) : dropsFrom(top, ox - 1, oy);
        const hi = s.bayDx !== 0 ? dropsFrom(top, ox, oy + 1) : dropsFrom(top, ox + 1, oy);
        if ((f < 0.4 && lo) || (f > 0.6 && hi)) atCorner++;
        // The foot it opens on is lower ground, by a level or more.
        expect(elevation[(oy + s.bayDy) * width + ox + s.bayDx] as number).toBeLessThanOrEqual((elevation[s.tile] as number) - 1);
        for (let i = 0; i < part.xs.length; i++) {
          const vx = part.xs[i] as number;
          const vz = part.zs[i] as number;
          const depth = s.bayDx > 0 ? ox + 1 - vx : s.bayDx < 0 ? vx - ox : s.bayDy > 0 ? oy + 1 - vz : vz - oy;
          expect(depth).toBeLessThanOrEqual(0.45 + 1e-9);
          expect(depth).toBeGreaterThanOrEqual(-1e-9);
        }
        // Where its floor runs on into the next tile along the face, that tile drops to the same side.
        expect(elevation[(y + s.bayDy) * width + x + s.bayDx] as number).toBeLessThanOrEqual((elevation[t] as number) - 1);
      }
    }
    // Round 3: bays are shallow (0.15 to 0.42 m) and none opens beside a corner. Round 4: on a wall two levels high only the
    // wide ones stay (the slot check below), so there are fewer than round 3's 150 and more: the low rocks' 57 and the walls'.
    console.log(`[bays] ${bays}, on walls two levels high ${tallBays}`);
    expect(bays).toBeGreaterThan(80);
    expect(tallBays).toBeGreaterThan(30);
    expect(atCorner).toBe(0);
  });

  it('a pit has walls: a block below the flat-topped tile to its west gets a face that closes the step', () => {
    // The camera sees faces that look east or south, and the tile to the west draws none towards a cliff tile of its own
    // level. Tel Marum has no such place (a ridge tile beside a drop is itself a cliff tile, and open ground sags towards a
    // drop with the bay beside it), so this is held on a hand-built 3x3: a ridge tile two levels up, a building of its own
    // level to its west, and a drop of two levels along the south.
    const tiny: TerrainInput = {
      width: 3,
      height: 3,
      decor: Uint8Array.from([0, 0, 0, 0, 4, 0, 0, 0, 0]),
      elevation: Uint8Array.from([2, 2, 2, 2, 2, 2, 0, 0, 0]),
      blocked: Uint8Array.from([0, 0, 0, 1, 1, 0, 0, 0, 0]),
      cover: new Uint8Array(9),
      cliffs: true,
    };
    const s = buildTerrainSurface(tiny);
    const g = buildGroundTiled(tiny, tones, BG);
    const GP = g.mesh.positions;
    const GI = g.mesh.indices;
    const GW = g.mesh.wallAlbedo as Float32Array;
    const t = 4;
    const from = g.indexStart[t] as number;
    const to = g.indexStart[t + 1] as number;
    const topAt = (px: number, pz: number): number | null => {
      let best: number | null = null;
      for (let k = from; k < to; k += 3) {
        const [a, b, c] = [GI[k] as number, GI[k + 1] as number, GI[k + 2] as number];
        if ((GW[a] as number) >= 0) continue;
        const ax = GP[a * 3] as number, az = GP[a * 3 + 2] as number;
        const bx = GP[b * 3] as number, bz = GP[b * 3 + 2] as number;
        const cx = GP[c * 3] as number, cz = GP[c * 3 + 2] as number;
        const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(den) < 1e-12) continue;
        const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
        const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
        if (w0 < -1e-9 || w1 < -1e-9 || 1 - w0 - w1 < -1e-9) continue;
        const h = w0 * (GP[a * 3 + 1] as number) + w1 * (GP[b * 3 + 1] as number) + (1 - w0 - w1) * (GP[c * 3 + 1] as number);
        if (best === null || h > best) best = h;
      }
      return best;
    };
    let low = 0;
    let closed = 0;
    expect(isTerrace(s, 0, 1)).toBe(true);
    {
      for (let k = 0; k < 40; k++) {
        const at = (k + 0.5) / 40;
        const px = 1.002;
        const pz = 1 + at;
        // What stands across the line: the building's flat top.
        const across = 2 * LEVEL;
        const h = topAt(px, pz);
        if (h === null || h > across - 0.02) continue;
        low++;
        let found = false;
        for (let q = from; q < to && !found; q += 3) {
          const ids = [GI[q] as number, GI[q + 1] as number, GI[q + 2] as number];
          if ((GW[ids[0] as number] as number) < 1) continue;
          if (!ids.every((v) => Math.abs((GP[v * 3] as number) - 1) < 1e-6)) continue;
          const span = ids.map((v) => (GP[v * 3 + 2] as number) - 1);
          const ys = ids.map((v) => GP[v * 3 + 1] as number);
          if (Math.min(...span) <= at + 1e-6 && Math.max(...span) >= at - 1e-6 && Math.max(...ys) >= across - 0.02 && Math.min(...ys) <= h + 0.03) found = true;
        }
        if (found) closed++;
      }
    }
    expect(low).toBeGreaterThanOrEqual(3);
    expect(closed).toBe(low);
  });

  it('a blocked tile never looks open: beyond half a tile from every drop, the rock stands at least 0.23 m over the lowest ground beside it', () => {
    // 0.3 of a level is 0.23 m. A bay's floor lies at the open ground's height, so this is the rule that keeps a bay shallow.
    let seen = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const feet = feetOf(t);
      const lowest = Math.min(...feet.map((f) => f[2]));
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 9; i++) {
          const px = x + (i + 0.5) / 9;
          const pz = y + (j + 0.5) / 9;
          if (footDistance(t, px, pz) <= 0.5) continue;
          // Something is drawn over every point: a block's top, or the leaning face of the block beside it.
          expect(drawnAt(t, px, pz, true)).not.toBeNull();
          const h = drawnAt(t, px, pz);
          if (h === null) continue;
          expect(h).toBeGreaterThanOrEqual((lowest + 0.3) * LEVEL);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(2000);
  });

  it('the first face: walking in from a drop\'s tile line, rock at least half the drop high, and at least 0.4 m, is met within half a tile', () => {
    // 0.52 of a level is 0.4 m. Before it lies either nothing (the face stands on the line) or a bay's floor at the ground's
    // own height, which a low talus lifts by 0.24 of a level at most.
    let onLine = 0;
    let inBay = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy, foot] of feetOf(t)) {
        if (dx !== 0 && dy !== 0) continue;
        const need = (foot + Math.max(0.5 * (top - foot), 0.52)) * LEVEL;
        for (let k = 0; k < 9; k++) {
          const along = (k + 0.5) / 9;
          // The open ground's own height on the line; a lower ridge terrace is flat.
          const lx = dx > 0 ? x + 1 : dx < 0 ? x : x + along;
          const lz = dy > 0 ? y + 1 : dy < 0 ? y : y + along;
          const ground = (isTerrace(surface, x + dx, y + dy) ? foot : smoothLevel(surface, lx, lz)) * LEVEL;
          let met = -1;
          // The deepest point of the walk that is this foot's own and still open floor.
          let open = 0;
          for (let step = 0; step <= 25 && met < 0; step++) {
            const d = 0.004 + step * 0.02;
            const px = dx !== 0 ? (dx > 0 ? x + 1 - d : x + d) : x + along;
            const pz = dy !== 0 ? (dy > 0 ? y + 1 - d : y + d) : y + along;
            // At a corner the walk runs into the bay of the tile's other dropping side. A point nearer another foot belongs to
            // that foot's own walk.
            if (footDistance(t, px, pz) < d - 1e-9) continue;
            // Tops and leaning faces alike: both are rock.
            const h = drawnAt(t, px, pz, true);
            if (h === null) continue;
            if (h >= need - 1e-6) met = d;
            else if (h <= ground + 0.3 * LEVEL) open = d;
            else {
              // Rock below the least face may only be a bevel, a joint or a face's lean on the way up: the full height stands
              // within 0.2 of a tile in, and 0.06 to either side (a walk can run along a joint).
              let peak = h;
              for (let more = 1; more <= 10; more++) {
                const e = d + more * 0.02;
                for (const side of [-0.06, -0.03, 0, 0.03, 0.06]) {
                  const at = Math.min(0.999, Math.max(0.001, along + side));
                  const qx = dx !== 0 ? (dx > 0 ? x + 1 - e : x + e) : x + at;
                  const qz = dy !== 0 ? (dy > 0 ? y + 1 - e : y + e) : y + at;
                  peak = Math.max(peak, drawnAt(t, qx, qz, true) ?? -Infinity);
                }
              }
              expect(peak).toBeGreaterThanOrEqual(need - 1e-6);
              met = d;
            }
          }
          // Rock is met, or the floor that is this foot's own stops within 0.45 of a tile.
          expect(open).toBeLessThanOrEqual(0.45);
          if (met < 0) continue;
          if (met < 0.1) onLine++;
          else inBay++;
        }
      }
    }
    // The foot is broken, and not gone: both kinds of stretch are common.
    expect(onLine).toBeGreaterThan(400);
    // Round 4: a tall wall keeps its wide bays only.
    expect(inBay).toBeGreaterThan(100);
  });

  it('no face overhangs: each stands plumb or leans back, with a unit normal of its own', () => {
    const Nn = after.mesh.normals as Float32Array;
    let faces = 0;
    let lit = 0;
    let flat = 0;
    for (const t of cliffTiles) {
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        const nx = Nn[v * 3] as number;
        const ny = Nn[v * 3 + 1] as number;
        const nz = Nn[v * 3 + 2] as number;
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
        expect(ny).toBeGreaterThanOrEqual(-1e-6);
        if ((wall[v] as number) < 0) continue;
        faces++;
        // Steep is within 45 degrees of plumb.
        if (ny >= 0.71) flat++;
        // Towards the sun (-0.406, 0.819, 0.406): the scene's own light can reach it.
        if (-0.406 * nx + 0.819 * ny + 0.406 * nz > 0.05) lit++;
      }
    }
    // Round 4: a face is one plane from its top to its foot (the bed lines cut into it are gone), so there are fewer.
    expect(faces).toBeGreaterThan(4000);
    // A low step's face may lie flatter: fewer than one face vertex in fifty.
    expect(flat / faces).toBeLessThan(0.02);
    // Today's walls carry the UP normal; these carry their own, and between a quarter and three quarters of them face the sun.
    expect(lit / faces).toBeGreaterThan(0.25);
    expect(lit / faces).toBeLessThan(0.75);
  });

  it('no joint follows the tile grid: of the faces off a tile line, fewer than one in eight runs within 3 degrees of an axis', () => {
    // Faces at every angle would put 12 in 180, one in fifteen, that near an axis.
    let off = 0;
    let onAxis = 0;
    for (const t of cliffTiles) {
      for (let k = after.indexStart[t] as number; k < (after.indexStart[t + 1] as number); k += 3) {
        const a = I[k] as number;
        const b = I[k + 1] as number;
        if ((wall[a] as number) < 0 || (wall[b] as number) < 0) continue;
        const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
        const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
        const len = Math.hypot(bx - ax, bz - az);
        // The pair down a face's own side, and a face too short to read.
        if (len < 0.05) continue;
        // A face that stands on a tile line, and leans back from it by 0.06 of a tile at most, is the foot itself.
        const by = (u: number, v: number): boolean => Math.abs(u - Math.round(u)) < 0.065 && Math.abs(v - Math.round(v)) < 0.065 && Math.round(u) === Math.round(v);
        if (by(ax, bx) || by(az, bz)) continue;
        off++;
        const turn = (Math.atan2(Math.abs(bz - az), Math.abs(bx - ax)) * 180) / Math.PI;
        if (turn < 3 || turn > 87) onAxis++;
      }
    }
    expect(off).toBeGreaterThan(1200);
    expect(onAxis / off).toBeLessThan(0.125);
  });

  it('blocks of clearly different sizes, and wide ones at the face: no row of upright prisms along a foot', () => {
    // A tile is 9 square metres. A block is every part that shares a seed.
    const areas = new Map<number, number>();
    const atFace = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        if (part.seed.plain) continue;
        if (!part.seed.bay && part.seed.reach < 0.3) atFace.add(part.seed.key);
        let a = 0;
        for (let i = 0; i < part.xs.length; i++) {
          const j = (i + 1) % part.xs.length;
          a += (part.xs[i] as number) * (part.zs[j] as number) - (part.xs[j] as number) * (part.zs[i] as number);
        }
        areas.set(part.seed.key, (areas.get(part.seed.key) ?? 0) + (a / 2) * 9);
      }
    }
    const all = [...areas.values()].sort((a, b) => a - b);
    // Round 3 cuts fewer and larger blocks than round 1's 1,500 and more: a steep face is cut by its own cracks alone.
    expect(all.length).toBeGreaterThan(700);
    expect(all.length).toBeLessThan(1300);
    const big = all.filter((m2) => m2 >= 1).length / all.length;
    const small = all.filter((m2) => m2 < 0.33).length / all.length;
    expect(big).toBeGreaterThan(0.25);
    expect(big).toBeLessThan(0.45);
    expect(small).toBeGreaterThan(0.1);
    // And the largest is over 3.5 square metres, at least four and a half times the middle one.
    expect(all[all.length - 1] as number).toBeGreaterThan(3.5);
    expect(all[all.length - 1] as number).toBeGreaterThan(4.5 * (all[all.length >> 1] as number));
    // The face: of the rock blocks seeded within 0.3 of a tile of a drop, few are under a third of a square metre. A face
    // cut from many of those stood as a row of upright prisms (the first Metal sheet showed it).
    const face = [...atFace].map((k) => areas.get(k) as number);
    const faceSmall = face.filter((m2) => m2 < 0.33).length / face.length;
    const faceMid = face.sort((a, b) => a - b)[face.length >> 1] as number;
    expect(faceSmall).toBeLessThan(0.15);
    expect(faceMid).toBeGreaterThan(0.7);
    // One face block in ten is over two square metres.
    expect(face.filter((m2) => m2 >= 2).length / face.length).toBeGreaterThan(0.1);
    // About two and a half rock blocks a cliff tile at the face (180 tiles), not five.
    expect(face.length).toBeGreaterThan(380);
    expect(face.length).toBeLessThan(560);
  });

  // ---- Round 3: layered limestone. The walls the camera sees: a tile's east and south sides.
  /** The block of tile `(x, y)` under `(px, pz)`. */
  const blockAt = (x: number, y: number, px: number, pz: number): ReturnType<typeof cliffSeeds>[number] | null => {
    for (const part of cliffTile(ctx, x, y).parts) {
      let sign = 0;
      let inside = true;
      const n = part.xs.length;
      for (let i = 0; i < n && inside; i++) {
        const j = (i + 1) % n;
        const cr = ((part.xs[j] as number) - (part.xs[i] as number)) * (pz - (part.zs[i] as number)) - ((part.zs[j] as number) - (part.zs[i] as number)) * (px - (part.xs[i] as number));
        if (Math.abs(cr) < 1e-12) continue;
        if (sign === 0) sign = Math.sign(cr);
        else if (Math.sign(cr) !== sign) inside = false;
      }
      if (inside) return part.seed;
    }
    return null;
  };
  /** A seen wall: a run of tiles along one line that each drop two levels or more to the east (`side` 0) or the south (1). */
  interface Wall {
    side: number;
    line: number;
    from: number;
    to: number;
  }
  const walls: Wall[] = [];
  for (const side of [0, 1]) {
    for (let line = 0; line < 48; line++) {
      let from = -1;
      for (let q = 0; q <= 48; q++) {
        const x = side === 0 ? line : q;
        const y = side === 0 ? q : line;
        const nx = side === 0 ? x + 1 : x;
        const ny = side === 0 ? y : y + 1;
        const tall = q < 48 && nx < width && ny < height && ctx.mask[y * width + x] !== 0 && (elevation[y * width + x] as number) - (elevation[ny * width + nx] as number) >= 2;
        if (tall && from < 0) from = q;
        if (!tall && from >= 0) {
          walls.push({ side, line, from, to: q - 1 });
          from = -1;
        }
      }
    }
  }
  const wallTile = (w: Wall, q: number): [number, number, number, number] => (w.side === 0 ? [w.line, q, 1, 0] : [q, w.line, 0, 1]);
  const collapsedAt = (w: Wall, q: number): boolean => {
    const [x, y, dx, dy] = wallTile(w, q);
    return cliffCollapsed(ctx, x, y, dx, dy, x + 0.5, y + 0.5);
  };

  it('finds the seen walls of two levels or more: the west ridge\'s face in two lengths, the plateau\'s south face in three, and two short ones', () => {
    // Literals, read off the map file: the west ridge is columns 0-5 and the plateau band crosses it on rows 12-17; the band's
    // south face is row 17, broken by the boulder gully (columns 10-11) and by the pass and its benches (columns 19-29).
    expect(walls.map((w) => `${w.side === 0 ? 'east' : 'south'} ${w.line}: ${w.from}-${w.to}`)).toEqual(['east 5: 0-11', 'east 5: 18-47', 'east 17: 10-11', 'east 21: 12-14', 'south 17: 6-9', 'south 17: 12-18', 'south 17: 30-41']);
  });

  it('a long wall has collapsed in two or three places, two or three tiles each, with steep rock between; a wall\'s ends step down', () => {
    const shape = (w: Wall): string => {
      let out = '';
      for (let q = w.from; q <= w.to; q++) out += collapsedAt(w, q) ? 'C' : 's';
      return out;
    };
    // Literals for the two long walls of the west ridge, counted on the map: rows 0-11 and rows 18-47.
    const [north, south] = [walls[0] as Wall, walls[1] as Wall].map(shape) as [string, string];
    expect(north.match(/C+/g)).toHaveLength(1);
    expect(south.match(/C+/g)?.length).toBeGreaterThanOrEqual(2);
    expect(south.match(/C+/g)?.length).toBeLessThanOrEqual(3);
    let ended = 0;
    for (const w of walls) {
      const s = shape(w);
      // No collapse is wider than three tiles (9 m) or, away from a wall's end, narrower than two.
      for (const r of s.match(/C+/g) ?? []) expect(r.length).toBeLessThanOrEqual(3);
      for (const r of s.slice(1, -1).match(/(?<=s)C+(?=s)/g) ?? []) expect(r.length).toBeGreaterThanOrEqual(2);
      // Steep rock stands at least four tiles (12 m) between two collapses.
      for (const r of s.match(/(?<=C)s+(?=C)/g) ?? []) if (s.length >= 10) expect(r.length).toBeGreaterThanOrEqual(2);
      // Steep rock is the larger part of every wall of ten tiles or more.
      if (s.length >= 10) expect(s.split('s').length - 1).toBeGreaterThan(0.5 * s.length);
      // A wall's end steps down: where the tile beyond its last one is open ground or lower rock, that last tile has
      // collapsed. The map's edge is no end, and neither is an inside corner under higher rock.
      const ends: [number, number][] = [[w.from, -1], [w.to, 1]];
      for (const [q, step] of ends) {
        if (q + step < 0 || q + step > 47) continue;
        const [x, y] = wallTile(w, q);
        const [bx, by] = wallTile(w, q + step);
        if (input.blocked[by * width + bx] !== 0 && (elevation[by * width + bx] as number) >= (elevation[y * width + x] as number)) continue;
        ended++;
        expect(collapsedAt(w, q)).toBe(true);
      }
    }
    expect(ended).toBeGreaterThanOrEqual(6);
  });

  it('where a wall has collapsed the rock is low and far back; where it stands the face is tall and the top is near', () => {
    // Read off the drawn mesh, in the middle third of each tile so a neighbour's stretch does not count: the height 0.17 of
    // a tile in from the line (the first face) and half a tile in, as shares of the drop.
    const first: Record<string, number[]> = { steep: [], collapsed: [] };
    const half: Record<string, number[]> = { steep: [], collapsed: [] };
    for (const w of walls) {
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx, dy] = wallTile(w, q);
        const t = y * width + x;
        const top = elevation[t] as number;
        const foot = elevation[(y + dy) * width + x + dx] as number;
        const kind = collapsedAt(w, q) ? 'collapsed' : 'steep';
        for (let k = 0; k < 7; k++) {
          const a = 0.35 + (0.3 * (k + 0.5)) / 7;
          for (const [d, into] of [[0.17, first], [0.5, half]] as const) {
            const h = drawnAt(t, dx > 0 ? x + 1 - d : x + a, dy > 0 ? y + 1 - d : y + a);
            if (h === null) continue;
            (into[kind] as number[]).push((h / LEVEL - foot) / (top - foot));
          }
        }
      }
    }
    const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
    const med = (a: number[]): number => [...a].sort((p, q) => p - q)[a.length >> 1] as number;
    expect((first.steep as number[]).length).toBeGreaterThan(200);
    expect((first.collapsed as number[]).length).toBeGreaterThan(100);
    // The first face: 0.74 to 0.9 of the drop where the wall stands, half the drop (the least the outline rule allows) where
    // it has collapsed.
    expect(med(first.steep as number[])).toBeGreaterThan(0.7);
    // And not on the median alone: three quarters of a standing wall's length shows two thirds of the drop or more in one
    // face (0.72 measured), so the wall's height is seen in most places.
    expect([...(first.steep as number[])].sort((p, q) => p - q)[(first.steep as number[]).length >> 2] as number).toBeGreaterThan(0.65);
    // Round 4: on a wall two levels high the collapsed face is 1.16 or 1.28 levels (0.89 or 0.98 m), not one: 0.58 or 0.64.
    expect(med(first.collapsed as number[])).toBeLessThan(0.66);
    expect(med(first.collapsed as number[])).toBeGreaterThanOrEqual(0.5 - 1e-6);
    // Half a tile in: a standing wall is at its top over four tenths of its length; a collapsed one is still on its ledges.
    const atTop = (a: number[]): number => a.filter((v) => v > 0.95).length / a.length;
    expect(atTop(half.steep as number[])).toBeGreaterThan(0.4);
    // Round 4: the collapsed face of a two-level wall stands higher, so its one ledge above reaches the top sooner (0.13).
    expect(atTop(half.collapsed as number[])).toBeLessThan(0.2);
    // 0.79 against 0.885 of the drop (round 3: 0.71 against 0.885; a two-level collapse is shallower now).
    expect(mean(half.collapsed as number[])).toBeLessThan(mean(half.steep as number[]) - 0.08);
  });

  it('no slot: on a wall two levels high every bay is a block set back, 0.75 m wide or more at its mouth, never a gap between two near blocks', () => {
    // Walk each wall the camera sees 0.02 of a tile in from its line: where the drawn top there is the foot's own ground (under
    // 0.3 of a level over it) the wall is set back in a bay. Round 3's bays between two near seeds were 0.3 to 0.6 m wide and
    // ran to the ground: the gap between two books. Round 4 opens a bay only between two wide gaps of the run. Its back is
    // turned off the line, so a bay is a wedge that runs out to one side: 0.27 of a tile at the least, 0.62 in the middle.
    const runs: number[] = [];
    let walked = 0;
    // And where each bay ends on its wall: two of one wall never stand side by side.
    let nearestPair = Infinity;
    for (const w of walls) {
      let run = 0;
      let lastEnd = -Infinity;
      for (let i = 0; i <= (w.to - w.from + 1) * 100; i++) {
        const q = w.from + i / 100;
        const [x, y, dx, dy] = wallTile(w, Math.min(w.to, Math.floor(q)));
        const t = y * width + x;
        const foot = elevation[(y + dy) * width + x + dx] as number;
        const h = i === (w.to - w.from + 1) * 100 ? null : drawnAt(t, dx > 0 ? x + 0.98 : q + 0.005, dy > 0 ? y + 0.98 : q + 0.005);
        walked++;
        const bay = h !== null && h / LEVEL < foot + 0.3;
        if (bay && run === 0 && q - lastEnd < nearestPair) nearestPair = q - lastEnd;
        if (bay) run++;
        else if (run > 0) {
          runs.push(run / 100);
          lastEnd = q;
          run = 0;
        }
      }
    }
    runs.sort((p, q) => p - q);
    console.log(`[slots] ${runs.length} bays on the seen walls, widths ${runs[0]} to ${runs[runs.length - 1]}, median ${runs[runs.length >> 1]}; walked ${walked}; nearest two ${nearestPair.toFixed(2)} apart`);
    // Round 4's second preview: three bays in a tile and a half at the west end were three dark gaps side by side, the slots
    // again. No two bays of a wall open within 2 tiles, so a tile of whole wall or more stands between two.
    expect(nearestPair).toBeGreaterThanOrEqual(1);
    expect(walked).toBeGreaterThan(5000);
    expect(runs.length).toBeGreaterThanOrEqual(12);
    for (const r of runs) expect(r).toBeGreaterThanOrEqual(0.25);
    expect(runs[runs.length >> 1] as number).toBeGreaterThan(0.45);
    // And a bay is a part of the wall, not most of it: under a third of the seen walls' length.
    expect(runs.reduce((p, q) => p + q, 0) / (walked / 100)).toBeLessThan(0.33);
  });

  it('a tall face is cut very unevenly: some blocks under half a metre wide, some over two metres', () => {
    // Walk each wall 0.17 of a tile in from its line and note where the block underfoot changes. A tile is 3 m.
    const widths: number[] = [];
    for (const w of walls) {
      let last: number | null = null;
      let run = 0;
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx] = wallTile(w, q);
        for (let k = 0; k < 150; k++) {
          const a = (k + 0.5) / 150;
          const b = blockAt(x, y, dx > 0 ? x + 1 - 0.17 : x + a, dx > 0 ? y + a : y + 1 - 0.17);
          const key = b === null ? null : b.key;
          if (key !== last) {
            if (last !== null) widths.push(run * 0.02);
            last = key;
            run = 0;
          }
          run++;
        }
      }
    }
    widths.sort((a, b) => a - b);
    expect(widths.length).toBeGreaterThan(150);
    // Round 1 cut every tile's face on its own, 0.3 to 0.97 of a tile, and nothing came out over 2.1 m: a row of books.
    // Round 4: without the bays' own narrow blocks, 45 (63 in round 3).
    expect(widths.filter((v) => v < 0.5).length).toBeGreaterThan(38);
    expect(widths.filter((v) => v > 2).length).toBeGreaterThanOrEqual(8);
    expect(widths[widths.length - 1] as number).toBeGreaterThan(2.3);
    const mid = widths[widths.length >> 1] as number;
    expect(mid).toBeGreaterThan(0.6);
    expect(mid).toBeLessThan(1.3);
  });

  it('the ledges of a stretch lie on two or three bedding planes, level, and a standing stretch has one ledge height or two', () => {
    // The bed lines every face draws, in levels, restated: 0.46, 0.76, 1.42, 1.64, 2.16 and 2.52 of every 2.52. A wall's first
    // rock is not a plane where the outline rule sets it: half the drop over the foot, and 0.52 of a level at least.
    const PLANES = [0, 0.46, 0.76, 1.42, 1.64, 2.16, 2.52];
    const groups = new Map<string, Map<number, number>>();
    let ledges = 0;
    for (const w of walls) {
      for (let q = w.from; q <= w.to; q++) {
        const [x, y, dx] = wallTile(w, q);
        const top = elevation[y * width + x] as number;
        // The outline rule's own heights: over each foot of the tile, half the drop and 0.52 of a level at least.
        const least = feetOf(y * width + x).map(([, , foot]) => foot + Math.max(0.5 * (top - foot), 0.52));
        for (const s of cliffSeeds(ctx, x, y)) {
          if (s.bay || !s.ledge || s.notch || s.tile !== y * width + x) continue;
          const d = dx > 0 ? x + 1 - s.x : y + 1 - s.z;
          // The ledges of THIS face: nearer to it than to the tile's other sides.
          if (d > 0.6 || Math.abs(s.reach - d) > 1e-9) continue;
          ledges++;
          expect(Math.abs(s.tx) + Math.abs(s.tz)).toBe(0);
          // Round 4: no ledge of a wall two levels high stands under 0.88 m (1.15 levels) over its foot, collapsed or not: a
          // lower one read as a step a man could take. (The pass's collapsed walls had theirs at 0.77 m, one level.)
          if (s.drop >= 2) expect(s.level - (top - s.drop)).toBeGreaterThanOrEqual(1.15);
          const onPlane = PLANES.some((plane) => Math.abs(plane - (s.level % 2.52)) < 1e-6) || least.some((at) => Math.abs(s.level - at) < 1e-6);
          expect(onPlane).toBe(true);
          const stretch = `${w.side}:${w.line}:${Math.floor((dx > 0 ? s.z : s.x) / 4)}:${s.collapsed ? 'C' : 's'}`;
          const g = groups.get(stretch) ?? new Map<number, number>();
          groups.set(stretch, g);
          const h = Math.round(s.level * 1e4) / 1e4;
          g.set(h, (g.get(h) ?? 0) + 1);
        }
      }
    }
    let n = 0;
    let top2 = 0;
    let top3 = 0;
    let standing = 0;
    for (const [k, g] of groups) {
      const counts = [...g.values()].sort((a, b) => b - a);
      n += counts.reduce((a, b) => a + b, 0);
      top2 += (counts[0] ?? 0) + (counts[1] ?? 0);
      top3 += (counts[0] ?? 0) + (counts[1] ?? 0) + (counts[2] ?? 0);
      if (!k.endsWith(':s')) continue;
      // A standing stretch: one face height for 12 m of wall, and the second height is a neighbour stretch's or a notch's.
      standing++;
      expect(g.size).toBeLessThanOrEqual(2);
    }
    expect(ledges).toBeGreaterThan(150);
    expect(standing).toBeGreaterThanOrEqual(12);
    // Of all ledges, nearly nine in ten lie on their stretch's two commonest planes, and nearly all on its three.
    expect(top2 / n).toBeGreaterThan(0.8);
    expect(top3 / n).toBeGreaterThan(0.92);
  });

  it('the rim: a few blocks just behind a tall ledge sit a bed or two down', () => {
    let notches = 0;
    let rim = 0;
    const depths: number[] = [];
    const seenKeys = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const s of cliffSeeds(ctx, x, y)) {
        if (s.tile !== t || s.bay || seenKeys.has(s.key)) continue;
        seenKeys.add(s.key);
        if (s.drop >= 2 && s.reach < 0.8 && (!s.ledge || s.notch)) rim++;
        if (!s.notch) continue;
        notches++;
        depths.push((elevation[t] as number) - s.level);
        expect(s.drop).toBeGreaterThanOrEqual(2);
        expect(s.reach).toBeLessThan(0.82);
      }
    }
    // A few: Tel Marum has about 130 top blocks at the rim of its tall walls, and one in five or so is a notch.
    expect(notches).toBeGreaterThanOrEqual(12);
    expect(notches).toBeLessThan(0.3 * rim);
    // One bed or two down: 0.15 to 0.95 of a level (0.1 to 0.7 m), on a bedding plane.
    for (const d of depths) {
      expect(d).toBeGreaterThan(0.15);
      expect(d).toBeLessThan(0.95);
    }
  });

  it('cut rock meets the plain rock behind it with no step: along that line the cut tile stands at its own level', () => {
    let sides = 0;
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const nt = ny * width + nx;
        // A neighbour that is plain: blocked rock, not cut, at this tile's level or above.
        if (ctx.mask[nt] !== 0 || input.blocked[nt] === 0 || (elevation[nt] as number) < top) continue;
        sides++;
        // Along the line but for its last 0.06 at either end, where at the map's edge the tile's outer face leans in.
        for (let k = 0; k < 20; k++) {
          const a = 0.06 + (0.88 * (k + 0.5)) / 20;
          const h = drawnAt(t, dx > 0 ? x + 0.995 : dx < 0 ? x + 0.005 : x + a, dy > 0 ? y + 0.995 : dy < 0 ? y + 0.005 : y + a, true);
          expect(h).not.toBeNull();
          expect((h as number) / LEVEL).toBeGreaterThan(top - 0.02);
        }
      }
    }
    expect(sides).toBeGreaterThan(100);
  });

  it('lights no straight top edge on a stepped tile: the ground dressing draws nothing on its tile line', () => {
    const count = (inp: TerrainInput, tn: typeof tones): number => {
      const s = buildScatterTiled(inp, tn, BG);
      let n = 0;
      for (const t of cliffTiles) {
        const x = t % width;
        const y = (t - x) / width;
        for (let v = s.vertexStart[t] as number; v < (s.vertexStart[t + 1] as number); v++) {
          const px = s.mesh.positions[v * 3] as number;
          const pz = s.mesh.positions[v * 3 + 2] as number;
          const py = s.mesh.positions[v * 3 + 1] as number;
          if ((px === x + 1 || pz === y + 1) && py > ((elevation[t] as number) - 0.5) * LEVEL) n++;
        }
      }
      return n;
    };
    expect(count(today.input, today.tones)).toBeGreaterThan(150);
    expect(count(input, tones)).toBe(0);
  });

  it('adds no more than 60,000 triangles to the ground, in the same one mesh', () => {
    const a = before.mesh.indices.length / 3;
    const b = after.mesh.indices.length / 3;
    expect(b).toBeGreaterThan(a + 10000);
    expect(b).toBeLessThanOrEqual(a + 60000);
  });
});

describe('GH-3187 &cliffs on Tel Marum: the smooth rock summit meets the sand along a broken edge', () => {
  const { input, tones } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const mask = crownEdgeMask(input, surface);
  if (mask === null) throw new Error('Tel Marum has no smooth rock summit under &cliffs');
  // Literals, read off the map file: the crown is columns 23-25, rows 20-21; with its ring, columns 22-26 by rows 19-22.
  const isSummit = (x: number, y: number): boolean => x >= 23 && x <= 25 && y >= 20 && y <= 21;
  const ring: [number, number][] = [];
  for (let y = 19; y <= 22; y++) for (let x = 22; x <= 26; x++) ring.push([x, y]);
  const weight = (px: number, pz: number): number => crownRockWeightAt(input, surface, px, pz, false);

  it('selects the summit and the ring of ground round it, twenty tiles; today\'s build selects none', () => {
    const got: number[] = [];
    for (let t = 0; t < mask.length; t++) if (mask[t] !== 0) got.push(t);
    expect(got).toEqual(ring.map(([x, y]) => y * 48 + x));
    for (const [x, y] of ring) expect(isTerrace(surface, x, y)).toBe(false);
    expect(crownEdgeMask(today.input, buildTerrainSurface(today.input))).toBeNull();
  });

  it('the summit\'s middle is all rock, and the ring\'s outer side is all ground: the edge never runs off the patch', () => {
    expect(weight(24.5, 21)).toBe(1);
    for (let k = 0; k <= 100; k++) {
      const a = k / 100;
      expect(weight(22 + a * 5, 19)).toBe(0);
      expect(weight(22 + a * 5, 23)).toBe(0);
      expect(weight(22, 19 + a * 4)).toBe(0);
      expect(weight(27, 19 + a * 4)).toBe(0);
    }
  });

  it('sand runs into the rock and rock into the sand: the edge crosses the tile line both ways, in several places', () => {
    // Walk round the summit a quarter of a tile INSIDE its outline and a quarter OUTSIDE it, 0.05 of a tile a step. On a
    // straight edge every inside point is rock and every outside point is ground.
    const walk = (inset: number): number[] => {
      const x0 = 23 + inset;
      const x1 = 26 - inset;
      const y0 = 20 + inset;
      const y1 = 22 - inset;
      // One side after another, so a tongue is a stretch of neighbouring points.
      const out: number[] = [];
      for (let x = x0; x <= x1 + 1e-9; x += 0.05) out.push(weight(x, y0));
      for (let y = y0; y <= y1 + 1e-9; y += 0.05) out.push(weight(x1, y));
      for (let x = x1; x >= x0 - 1e-9; x -= 0.05) out.push(weight(x, y1));
      for (let y = y1; y >= y0 - 1e-9; y -= 0.05) out.push(weight(x0, y));
      return out;
    };
    const inside = walk(0.25);
    const outside = walk(-0.25);
    const runs = (w: number[], sand: boolean): number => {
      // Count stretches, not points: how many separate tongues cross the line.
      let n = 0;
      let was = false;
      for (const v of w) {
        const is = sand ? v < 0.5 : v > 0.5;
        if (is && !was) n++;
        was = is;
      }
      return n;
    };
    const sandIn = inside.filter((v) => v < 0.5).length / inside.length;
    const rockOut = outside.filter((v) => v > 0.5).length / outside.length;
    console.log(`[summit] a quarter inside: ${(sandIn * 100).toFixed(0)}% sand in ${runs(inside, true)} tongues; a quarter outside: ${(rockOut * 100).toFixed(0)}% rock in ${runs(outside, false)} tongues`);
    expect(runs(inside, true)).toBeGreaterThanOrEqual(3);
    expect(runs(outside, false)).toBeGreaterThanOrEqual(3);
    // Broken, not moved: most of the inside walk is still rock, most of the outside walk still ground.
    expect(sandIn).toBeGreaterThan(0.08);
    expect(sandIn).toBeLessThan(0.45);
    expect(rockOut).toBeGreaterThan(0.08);
    expect(rockOut).toBeLessThan(0.45);
    // An edge, not a fog: most points are wholly one or the other.
    const all = [...inside, ...outside];
    expect(all.filter((v) => v === 0 || v === 1).length / all.length).toBeGreaterThan(0.6);
  });

  it('draws it: each top vertex of the twenty tiles is the ground\'s tone mixed towards the rock\'s by that weight, and shared vertices agree', () => {
    const before = buildGroundTiled(today.input, today.tones, BG);
    const after = buildGroundTiled(input, tones, BG);
    // karst.2 (#8A857A), the plateau top, as unit sRGB.
    const rock = [0x8a / 255, 0x85 / 255, 0x7a / 255];
    // The ground's tone: what today draws on a ring tile, the same on all fourteen.
    const groundOf = (x: number, y: number): number[] => {
      const v = before.vertexStart[y * width + x] as number;
      return [before.mesh.colors[v * 3] as number, before.mesh.colors[v * 3 + 1] as number, before.mesh.colors[v * 3 + 2] as number];
    };
    const ground = groundOf(22, 19);
    for (const [x, y] of ring) if (!isSummit(x, y)) expect(groundOf(x, y)).toEqual(ground);
    const seen = new Map<string, number[]>();
    let partial = 0;
    let tops = 0;
    const W = after.mesh.wallAlbedo as Float32Array;
    for (const [x, y] of ring) {
      const t = y * width + x;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        if (W[v] !== -1) continue;
        tops++;
        const px = after.mesh.positions[v * 3] as number;
        const pz = after.mesh.positions[v * 3 + 2] as number;
        const w = crownRockWeightAt(input, surface, px, pz, isSummit(x, y));
        if (w > 0 && w < 1) partial++;
        const got = [after.mesh.colors[v * 3] as number, after.mesh.colors[v * 3 + 1] as number, after.mesh.colors[v * 3 + 2] as number];
        for (let c = 0; c < 3; c++) expect(got[c] as number).toBeCloseTo((ground[c] as number) + ((rock[c] as number) - (ground[c] as number)) * w, 5);
        const k = `${px}|${pz}`;
        const other = seen.get(k);
        if (other !== undefined) expect(got).toEqual(other);
        seen.set(k, got);
      }
    }
    // Twenty tiles of 5 by 5 top vertices each.
    expect(tops).toBe(20 * 25);
    expect(partial).toBeGreaterThan(20);
  });
});

describe('GH-3187 &cliffs on Tel Marum: stones at the foot, too low to read as cover', () => {
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const had = new Set(today.decor.map(key));
  const rubble = cliffs.decor.filter((p) => !had.has(key(p)));
  const { input } = cliffs;
  const { width } = input;
  const surface = buildTerrainSurface(input);
  const elevation = input.elevation as Uint8Array;
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('no cliff');

  // A flat-topped ridge tile: `4` is DECOR_RIDGE, a literal, and the draw mask terraces it (the smooth summit is not one).
  const flatTop = (t: number): boolean => input.decor !== null && input.decor[t] === 4 && isTerrace(surface, t % width, Math.floor(t / width));
  const tileOf = (p: DecorPlacement): number => Math.floor(p.z) * width + Math.floor(p.x);

  it('keeps today\'s slab on no flat-topped ridge tile, and moves nothing else', () => {
    let kept = 0;
    for (const p of cliffs.decor) {
      if (p.family !== 'slab' || !had.has(key(p))) continue;
      expect(flatTop(tileOf(p))).toBe(false);
      kept++;
    }
    // The smooth summit keeps the slabs it has today.
    expect(kept).toBeGreaterThan(0);
    const now = new Set(cliffs.decor.map(key));
    let gone = 0;
    for (const p of today.decor) {
      if (now.has(key(p))) continue;
      expect(p.family).toBe('slab');
      expect(flatTop(tileOf(p))).toBe(true);
      gone++;
    }
    expect(gone).toBeGreaterThan(300);
  });

  // An added object on a cliff tile is on the plateau's rim, on the tile's own top; every other one lies on the open ground at
  // a foot.
  const onRim = (p: DecorPlacement): boolean => {
    const t = Math.floor(p.z) * width + Math.floor(p.x);
    return ctx.mask[t] !== 0 && p.y > ((elevation[t] as number) - 0.5) * LEVEL;
  };
  // The flat top behind the cut blocks: an added object on a ridge tile that is not cut.
  const onPlateau = (p: DecorPlacement): boolean => ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p));
  // Its stones, and (round 2) the low shrubs in its earth pockets, which have their own check below.
  const plateau = rubble.filter((p) => onPlateau(p) && (p.family === 'rock' || p.family === 'slab'));
  const topShrubs = rubble.filter((p) => onPlateau(p) && p.family !== 'rock' && p.family !== 'slab');
  const rim = rubble.filter((p) => !onPlateau(p) && onRim(p));
  /** The ground as drawn, to ask what an object stands on. */
  const ground = buildGroundTiled(input, cliffs.tones, BG);
  const foot = rubble.filter((p) => !onPlateau(p) && !onRim(p));

  it('the flat top\'s shrubs: a few cushions under half a metre, each in a pocket of earth the ground draws', () => {
    // The land field is asked independently, through the bytes the ground program reads (blue: the pocket, 0 to 255).
    const field = buildLandField(input);
    const pocketAt = (p: DecorPlacement): number => {
      const i = Math.min(field.size - 1, Math.floor((p.x / width) * field.size));
      const j = Math.min(field.size - 1, Math.floor((p.z / input.height) * field.size));
      return (field.data[(j * field.size + i) * 4 + 2] as number) / 255;
    };
    const bushes = topShrubs.filter((p) => p.family === 'bush');
    const grass = topShrubs.filter((p) => p.family === 'grass');
    console.log(`[plateau] ${bushes.length} shrubs and ${grass.length} tufts in the top's pockets`);
    expect(topShrubs.length).toBe(bushes.length + grass.length);
    expect(bushes.length).toBeGreaterThanOrEqual(8);
    expect(bushes.length).toBeLessThanOrEqual(45);
    expect(grass.length).toBeLessThanOrEqual(bushes.length);
    for (const p of bushes) {
      // A pocket of 0.3 or more at the shrub's place (literal), less a texel's rounding.
      expect(pocketAt(p)).toBeGreaterThanOrEqual(0.23);
      // The bush model is 0.9 m tall at scale 1.
      expect(0.9 * p.scale).toBeLessThanOrEqual(0.5);
      expect(p.y).toBeCloseTo((elevation[tileOf(p)] as number) * LEVEL, 5);
    }
    // A tuft stands beside its shrub, on the same tile.
    for (const p of grass) expect(bushes.some((b) => tileOf(b) === tileOf(p) && Math.hypot(b.x - p.x, b.z - p.z) <= 0.2)).toBe(true);
  });

  describe('the flat top: bare rock, with a few uneven groups of stones at the foot of steps and behind the rim', () => {
    // An independent reading of "beside a cut tile", from the elevation digits alone: a ridge neighbour that itself has a
    // neighbour a level or more below it. `higher` says the cut tile stands above this one (the foot of a step).
    const cutBeside = (t: number): { any: boolean; higher: boolean } => {
      const x = t % width;
      const y = Math.floor(t / width);
      let any = false;
      let higher = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          const n = ny * width + nx;
          if (input.decor === null || input.decor[n] !== 4) continue;
          let drops = false;
          for (let ey = -1; ey <= 1; ey++) {
            for (let ex = -1; ex <= 1; ex++) {
              const mx = nx + ex;
              const my = ny + ey;
              if (mx < 0 || my < 0 || mx >= width || my >= input.height) continue;
              if ((elevation[my * width + mx] as number) <= (elevation[n] as number) - 1) drops = true;
            }
          }
          if (!drops) continue;
          any = true;
          if ((elevation[n] as number) > (elevation[t] as number)) higher = true;
        }
      }
      return { any, higher };
    };
    const plain: number[] = [];
    for (let t = 0; t < width * input.height; t++) if (ctx.mask[t] === 0 && flatTop(t)) plain.push(t);
    const todaySlabs = today.decor.filter((p) => p.family === 'slab' && ctx.mask[tileOf(p)] === 0 && flatTop(tileOf(p)));
    const perTile = new Map<number, DecorPlacement[]>();
    for (const p of plateau) perTile.set(tileOf(p), [...(perTile.get(tileOf(p)) ?? []), p]);

    it('about a quarter as many as the one slab on six tiles in ten it replaces', () => {
      console.log(`[plateau] ${plateau.length} stones on ${perTile.size} of ${plain.length} plain tiles; today ${todaySlabs.length} slabs there`);
      expect(todaySlabs.length).toBeGreaterThan(200);
      expect(plateau.length).toBeGreaterThanOrEqual(todaySlabs.length * 0.18);
      expect(plateau.length).toBeLessThanOrEqual(todaySlabs.length * 0.32);
    });

    it('every stone lies on its tile\'s own top, on a tile beside a cut one; a tile with no cut tile beside it is bare', () => {
      for (const p of plateau) {
        const t = tileOf(p);
        expect(cutBeside(t).any).toBe(true);
        expect(p.y).toBeCloseTo((elevation[t] as number) * LEVEL, 5);
        expect(p.x - Math.floor(p.x)).toBeGreaterThanOrEqual(0.06 - 1e-9);
        expect(p.x - Math.floor(p.x)).toBeLessThanOrEqual(0.94 + 1e-9);
      }
      const deep = plain.filter((t) => !cutBeside(t).any);
      expect(deep.length).toBeGreaterThan(100);
      for (const t of deep) expect(perTile.has(t)).toBe(false);
    });

    it('in uneven groups with bare rock between: most tiles beside a cut one hold nothing, the foot of a step holds more, group sizes differ', () => {
      const beside = plain.filter((t) => cutBeside(t).any);
      const atFoot = beside.filter((t) => cutBeside(t).higher);
      const behindRim = beside.filter((t) => !cutBeside(t).higher);
      const share = (tiles: number[]): number => tiles.filter((t) => perTile.has(t)).length / tiles.length;
      console.log(`[plateau] beside ${beside.length} (foot ${atFoot.length}, rim ${behindRim.length}); held: foot ${share(atFoot).toFixed(2)}, rim ${share(behindRim).toFixed(2)}`);
      // Tel Marum has eight such tiles: the ridge's one inner step, beside the boulder gap.
      expect(atFoot.length).toBeGreaterThanOrEqual(6);
      expect(behindRim.length).toBeGreaterThan(100);
      expect(share(beside)).toBeLessThan(0.4);
      expect(share(beside)).toBeGreaterThan(0.1);
      expect(share(atFoot)).toBeGreaterThanOrEqual(0.5);
      expect(share(atFoot)).toBeGreaterThan(share(behindRim) * 1.3);
      const sizes = new Set([...perTile.values()].map((g) => g.length));
      expect(sizes.size).toBeGreaterThanOrEqual(3);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
      // Gathered, not sown one a tile: a held tile's stones lie within 0.62 of a tile of each other (twice the spread).
      for (const g of perTile.values()) for (const a of g) for (const b of g) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(0.62);
      // Uneven along the rim: a run of at least six bare tiles in a row lies somewhere behind it.
      let run = 0;
      let longest = 0;
      for (const t of behindRim) {
        run = perTile.has(t) ? 0 : run + 1;
        longest = Math.max(longest, run);
      }
      expect(longest).toBeGreaterThanOrEqual(6);
    });

    it('mixed sizes and both stone families: most stones small, a few large, the largest four times the smallest', () => {
      const scales = plateau.map((p) => p.scale).sort((a, b) => a - b);
      const families = new Set(plateau.map((p) => p.family));
      expect([...families].sort()).toEqual(['rock', 'slab']);
      expect(scales[0] as number).toBeLessThan(0.36);
      expect(scales[scales.length - 1] as number).toBeGreaterThan(0.95);
      expect(scales[scales.length - 1] as number).toBeLessThanOrEqual(1.15);
      // The median sits in the lower third of the range 0.3 to 1.15.
      expect(scales[Math.floor(scales.length / 2)] as number).toBeLessThan(0.3 + (1.15 - 0.3) / 3);
    });
  });

  /** The stones at the feet, by wall: for each east-looking (side 0) or south-looking (side 1) line, where along it they lie. */
  const stonesByWall = (): Map<string, number[]> => {
    const walls = new Map<string, number[]>();
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      const west = fromWest && (!fromNorth || p.x - tx <= p.z - ty);
      const k = west ? `0:${tx}` : `1:${ty}`;
      walls.set(k, [...(walls.get(k) ?? []), west ? p.z : p.x]);
    }
    for (const alongs of walls.values()) alongs.sort((a, b) => a - b);
    return walls;
  };

  it('lays each added stone at a foot: on open ground, within 0.7 of a tile of a face the camera sees', () => {
    expect(foot.length).toBeGreaterThan(150);
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const t = ty * width + tx;
      expect(ctx.mask[t]).toBe(0);
      expect(input.blocked[t]).toBe(0);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      expect(fromWest || fromNorth).toBe(true);
    }
  });

  it('fallen stone lies in heaps under the collapsed stretches: every stone is in a group, the large groups are all under a collapse, and a standing wall is mostly bare', () => {
    // A stretch is told from the drawn rock alone: walking in from the line, the first rock stands at 0.66 of the drop or less
    // (collapsed: the wall steps back in ledges above it; 0.5 of it, or 1.28 levels of a two-level drop) or at 0.7 or more
    // (standing).
    const firstRock = (side: number, line: number, along: number): number | null => {
      const tx = side === 0 ? line - 1 : Math.floor(along);
      const ty = side === 0 ? Math.floor(along) : line - 1;
      const t = ty * width + tx;
      if (tx < 0 || ty < 0 || tx >= width || ty >= input.height || ctx.mask[t] === 0) return null;
      const top = elevation[t] as number;
      const low = elevation[(side === 0 ? ty : line) * width + (side === 0 ? line : tx)] as number;
      if (top - low < 2) return null;
      for (let step = 0; step <= 20; step++) {
        const d = 0.004 + step * 0.01;
        const h = drawnOn(ground, t, side === 0 ? line - d : along, side === 0 ? along : line - d);
        if (h !== null && h >= (low + 0.4 * (top - low)) * LEVEL) return (h / LEVEL - low) / (top - low);
      }
      return null;
    };
    const walls = stonesByWall();
    // A group: stones of one wall no more than 0.35 of a tile apart along it.
    let groups = 0;
    let grouped = 0;
    let underBroken = 0;
    let judged = 0;
    const sizesBroken: number[] = [];
    const sizesSteep: number[] = [];
    for (const [k, alongs] of walls) {
      const [side, line] = k.split(':').map(Number) as [number, number];
      let start = 0;
      for (let i = 1; i <= alongs.length; i++) {
        if (i < alongs.length && (alongs[i] as number) - (alongs[i - 1] as number) <= 0.35) continue;
        groups++;
        if (i - start >= 3) grouped += i - start;
        // Round 4: a group is under what most of its stones are under (a collapse's pile runs into the fan beside it, so its
        // middle alone can lie past the collapse's end).
        let votes = 0;
        let broke = 0;
        for (let k = start; k < i; k++) {
          const share = firstRock(side, line, alongs[k] as number);
          if (share === null) continue;
          votes++;
          if (share <= 0.66) broke++;
        }
        if (votes > 0) {
          judged++;
          if (broke * 2 > votes) underBroken++;
          (broke * 2 > votes ? sizesBroken : sizesSteep).push(i - start);
        }
        start = i;
      }
    }
    // Round 3 gathers the stone: fewer groups than round 1's twenty and more, and larger ones.
    expect(groups).toBeGreaterThan(12);
    expect(groups).toBeLessThan(30);
    expect(grouped / foot.length).toBeGreaterThan(0.9);
    expect(judged).toBeGreaterThan(12);
    // Round 4: a collapse's fans run into one pile, so its groups are fewer and larger; by groups, half and more.
    expect(underBroken / judged).toBeGreaterThan(0.5);
    // The heaps: under a collapse a fan is fuller toward the collapse's middle and its fans run together. Five groups of
    // fourteen stones or more, every one of them under a collapse; under a standing wall no group passes ten.
    expect(sizesBroken.filter((n) => n >= 14).length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...sizesSteep)).toBeLessThanOrEqual(10);
    const sum = (a: number[]): number => a.reduce((p, q) => p + q, 0);
    expect(sum(sizesBroken) / (sum(sizesBroken) + sum(sizesSteep))).toBeGreaterThan(0.75);
    // And along every wall the camera sees: a stone within 0.3 of a tile of most places under a broken stretch, of few under a steep one.
    let steep = 0;
    let steepStone = 0;
    let broken = 0;
    let brokenStone = 0;
    for (let ty = 0; ty < input.height; ty++) {
      for (let tx = 0; tx < width; tx++) {
        if (ctx.mask[ty * width + tx] === 0) continue;
        for (const side of [0, 1]) {
          const line = side === 0 ? tx + 1 : ty + 1;
          for (let q = 0; q < 10; q++) {
            const along = (side === 0 ? ty : tx) + (q + 0.5) / 10;
            const share = firstRock(side, line, along);
            if (share === null) continue;
            const has = (walls.get(`${side}:${line}`) ?? []).some((a) => Math.abs(a - along) <= 0.3);
            if (share >= 0.7) {
              steep++;
              if (has) steepStone++;
            } else if (share <= 0.66) {
              broken++;
              if (has) brokenStone++;
            }
          }
        }
      }
    }
    expect(steep).toBeGreaterThan(200);
    expect(broken).toBeGreaterThan(100);
    expect(steepStone / steep).toBeLessThan(0.3);
    expect(brokenStone / broken).toBeGreaterThan(0.75);
    // Round 4, the pile: under a collapse some stones lie on the ones under them, lifted 0.28 m (0.093 of a world unit) at
    // most, within 0.2 of a tile (0.6 m) of the face. With its lift the tallest stands 0.61 m over the ground, against the rock.
    const tallOf: Record<string, number> = { rock: 0.55, slab: 0.28 };
    let lifted = 0;
    let liftedJudged = 0;
    let liftedBroken = 0;
    let close = 0;
    for (const p of foot) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const fromWest = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && p.x - tx <= 0.7 + 1e-9;
      const fromNorth = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && p.z - ty <= 0.7 + 1e-9;
      const west = fromWest && (!fromNorth || p.x - tx <= p.z - ty);
      const out = west ? p.x - tx : p.z - ty;
      const lift = p.y - surfaceWorldY(surface, p.x, p.z);
      expect(lift).toBeGreaterThanOrEqual(-1e-9);
      expect(lift).toBeLessThanOrEqual(0.093 + 1e-9);
      expect(lift * 3 + (tallOf[p.family] as number) * p.scale).toBeLessThanOrEqual(0.62);
      if (out <= 0.2 + 1e-9) close++;
      if (lift <= 1e-6) continue;
      lifted++;
      expect(out).toBeLessThanOrEqual(0.2 + 1e-9);
      const share = firstRock(west ? 0 : 1, west ? tx : ty, west ? p.z : p.x);
      if (share === null) continue;
      liftedJudged++;
      if (share <= 0.66) liftedBroken++;
    }
    expect(lifted).toBeGreaterThan(60);
    expect(liftedJudged).toBeGreaterThan(40);
    // A pile lies under its own collapse: a stone thrown past the collapse's end is not laid (134 of 138; without that rule
    // 138 of 147).
    expect(liftedBroken / liftedJudged).toBeGreaterThan(0.95);
    // More than half of all the foot's stones are against the rock now (a third were).
    expect(close / foot.length).toBeGreaterThan(0.5);
  });

  it('no stone at a foot stands above 0.35 m', () => {
    // The tallest `rock` model is 0.55 m and the thickest `slab` 0.28 m at scale 1 (measured from art/meshes/decor).
    const tall: Record<string, number> = { rock: 0.55, slab: 0.28 };
    for (const p of foot) {
      expect(['rock', 'slab']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(0.35);
    }
  });

  it('the plateau rim: dry plants in clumps and a few gravel patches on the top itself, within 0.97 of a tile of a drop, none tall', () => {
    // Model heights at scale 1, measured from art/meshes/decor: grass 0.40 m, bush 0.90 m, rock 0.552 m.
    const tall: Record<string, number> = { grass: 0.4, bush: 0.9, rock: 0.552 };
    const cap: Record<string, number> = { grass: 0.37, bush: 0.41, rock: 0.14 };
    const count: Record<string, number> = { grass: 0, bush: 0, rock: 0 };
    for (const p of rim) {
      expect(['grass', 'bush', 'rock']).toContain(p.family);
      expect((tall[p.family] as number) * p.scale).toBeLessThanOrEqual(cap[p.family] as number);
      count[p.family] = (count[p.family] as number) + 1;
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      const top = elevation[ty * width + tx] as number;
      // On the top, not on a ledge: no higher than the tile's level and at most 0.27 of a level under it.
      expect(p.y).toBeLessThanOrEqual(top * LEVEL + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual((top - 0.27) * LEVEL);
      // And the top is under it: a plant thrown past the top's own edge would hang in the air over a ledge.
      expect(drawnOn(ground, ty * width + tx, p.x, p.z)).toBeCloseTo(p.y, 3);
      // Near the edge, by brute force: the nearest tile that lies a level or more below, as a distance to its square.
      let best = Infinity;
      for (let ny = ty - 2; ny <= ty + 2; ny++) {
        for (let nx = tx - 2; nx <= tx + 2; nx++) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= input.height) continue;
          if ((elevation[ny * width + nx] as number) > top - 1) continue;
          const dx = Math.max(nx - p.x, 0, p.x - (nx + 1));
          const dz = Math.max(ny - p.z, 0, p.z - (ny + 1));
          best = Math.min(best, Math.hypot(dx, dz));
        }
      }
      expect(best).toBeLessThanOrEqual(0.97);
    }
    expect((count.grass as number) + (count.bush as number)).toBeGreaterThan(40);
    expect(count.rock as number).toBeGreaterThan(20);
    expect(count.bush as number).toBeGreaterThan(2);
  });

  it('draws at most a fifth more objects than today', () => {
    expect(cliffs.decor.length).toBeLessThanOrEqual(today.decor.length * 1.2);
  });
});

describe('GH-3187 &clumps on Tel Marum: plants gather at the edges and leave the field clear', () => {
  const { input } = today;
  const { width, height } = input;
  // An independent, brute-force edge distance: tiles to the nearest `^` ridge or boulder tile.
  const features: (readonly [number, number])[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y * width + x;
      if ((input.decor && input.decor[t] === 4) || (input.boulder && input.boulder[t] !== 0)) features.push([x + 0.5, y + 0.5]);
    }
  }
  const edge = (p: DecorPlacement): number => {
    let best = Infinity;
    for (const [fx, fz] of features) best = Math.min(best, Math.hypot(p.x - fx, p.z - fz));
    return best;
  };
  const plants = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'grass' || p.family === 'bush');
  const before = plants(today.decor);
  const after = plants(clumps.decor);

  it('no key on today\'s input', () => {
    expect('clumps' in today.input).toBe(false);
  });

  it('draws no more plants than today', () => {
    expect(before.length).toBeGreaterThan(600);
    expect(after.length).toBeLessThanOrEqual(before.length);
    expect(after.length).toBeGreaterThan(before.length * 0.7);
  });

  it('puts at least twice the share of them within two tiles of a cliff or a boulder field', () => {
    const share = (list: DecorPlacement[]): number => list.filter((p) => edge(p) <= 2).length / list.length;
    expect(share(after)).toBeGreaterThanOrEqual(share(before) * 2);
  });

  it('leaves at most two fifths of today\'s plants beyond six tiles', () => {
    // Not a fifth: a bench of two levels gathers plants too, and this oracle counts cliffs and boulder fields only.
    const far = (list: DecorPlacement[]): number => list.filter((p) => edge(p) > 6).length;
    expect(far(before)).toBeGreaterThan(60);
    expect(far(after)).toBeLessThanOrEqual(far(before) * 0.4);
  });

  it('a bush is a low cushion or oak scrub: most are cushions at most 0.7 m, none stands over a man (1.8 m), and the tall ones are the clumps', () => {
    // The bush model is 0.9 m tall at scale 1. Run 4's frame: clumps under a metre vanished at play zoom and the plain read
    // as empty, so a clump at the foot of relief is 1.0 to 1.7 m, as oak scrub is; today's cedars there were 3.3 to 5.4 m.
    const bushes = after.filter((p) => p.family === 'bush');
    expect(bushes.length).toBeGreaterThan(30);
    for (const p of bushes) expect(0.9 * p.scale).toBeLessThan(1.8);
    expect(bushes.filter((p) => 0.9 * p.scale <= 0.7 + 1e-9).length / bushes.length).toBeGreaterThan(0.5);
    const tall = bushes.filter((p) => 0.9 * p.scale > 0.7 + 1e-9);
    expect(tall.length).toBeGreaterThan(30);
    for (const p of tall) expect(0.9 * p.scale).toBeGreaterThanOrEqual(0.99 - 1e-9);
  });

  const TREES = ['tree', 'cedar', 'desert_tree', 'oak', 'willow'];
  const trees = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => TREES.includes(p.family));
  /** Whether relief stands within two tiles of the tile: a `^` ridge, a knoll (`4` and `5`, literals) or higher ground. */
  const atFoot = (p: DecorPlacement): boolean => {
    const x = Math.floor(p.x);
    const y = Math.floor(p.z);
    const elevation = input.elevation as Uint8Array;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const d = input.decor ? (input.decor[ny * width + nx] as number) : 0;
        if (d === 4 || d === 5 || (elevation[ny * width + nx] as number) > (elevation[y * width + x] as number)) return true;
      }
    }
    return false;
  };

  /** The capture's play view, restated: zoom 1 centred on tile (33, 22) in a 1440 by 900 window, a tile 64 by 32 pixels. */
  const inPlayView = (p: DecorPlacement): boolean => Math.abs(p.x - 33 - (p.z - 22)) * 32 <= 720 && Math.abs(p.x - 33 + (p.z - 22)) * 16 <= 450;

  it('no cedar: the plain\'s trees are olives in loose groups of two or three, twelve or more of them in the play view, and a tree at the foot of relief is a clump of bushes', () => {
    const were = trees(today.decor);
    expect(were.length).toBeGreaterThan(15);
    for (const p of were) expect(p.family).toBe('cedar');
    const now = trees(clumps.decor);
    for (const p of now) {
      // The theme's `tree` family is the shipped olive: the stand-in for the tree the lead chose (a terebinth, GH-2050).
      expect(p.family).toBe('tree');
      expect(atFoot(p)).toBe(false);
      // Out on the plain: no tree within three and a half tiles of a cliff or a boulder field (a group's first tree stands
      // three tiles off at least, by its tile; the nearest stands 3.8 off).
      expect(edge(p)).toBeGreaterThan(3.5);
      // Round 4: 5 m, give or take 0.3 (the olive model is 3.4 m tall at scale 1, a literal measured from the file). Round
      // 3's were 2.9 to 3.9 m and did not read as trees at play zoom; today's cedars are 3.7 to 6.2 m.
      expect(3.4 * p.scale).toBeGreaterThanOrEqual(4.69);
      expect(3.4 * p.scale).toBeLessThanOrEqual(5.31);
    }
    // More trees than today's 26, and the play view holds twelve or more (today's holds 15 cedars).
    expect(now.length).toBeGreaterThan(30);
    expect(now.length).toBeLessThan(70);
    expect(now.filter(inPlayView).length).toBeGreaterThanOrEqual(12);
    expect(were.filter(inPlayView).length).toBe(15);
    // Groups whose crowns meet (round 4). A group's others stand 0.8 to 1.3 tiles (2.4 to 3.9 m) from its first tree, and a
    // crown is 4.5 m across; two groups' first trees stand 5.3 tiles apart at least. So join every two trees within 1.4
    // tiles: every group is of one, two or three, most of two or three, and 2.6 tiles of open ground or more lie between
    // two groups.
    const group = now.map((_, i) => i);
    const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i] as number)));
    let nearest = Infinity;
    for (let i = 0; i < now.length; i++) {
      for (let j = i + 1; j < now.length; j++) {
        const d = Math.hypot((now[i] as DecorPlacement).x - (now[j] as DecorPlacement).x, (now[i] as DecorPlacement).z - (now[j] as DecorPlacement).z);
        nearest = Math.min(nearest, d);
        if (d <= 1.4) group[find(i)] = find(j);
      }
    }
    // No two trunks within 0.6 of a tile (1.8 m), and the nearest pair stands under 1.3 tiles apart: crowns that meet.
    expect(nearest).toBeGreaterThan(0.6);
    expect(nearest).toBeLessThan(1.3);
    const sizes = new Map<number, number>();
    for (let i = 0; i < now.length; i++) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
    const counts = [...sizes.values()];
    expect(counts.length).toBeGreaterThanOrEqual(12);
    expect(counts.filter((n) => n === 2 || n === 3).length / counts.length).toBeGreaterThan(0.7);
    expect(Math.max(...counts)).toBeLessThanOrEqual(3);
    let gap = Infinity;
    for (let i = 0; i < now.length; i++) {
      for (let j = i + 1; j < now.length; j++) {
        if (find(i) === find(j)) continue;
        gap = Math.min(gap, Math.hypot((now[i] as DecorPlacement).x - (now[j] as DecorPlacement).x, (now[i] as DecorPlacement).z - (now[j] as DecorPlacement).z));
      }
    }
    expect(gap).toBeGreaterThanOrEqual(2.6);
    // A single tree is a group whose others would have stood on a road, a building's edge or the foot of relief: few.
    expect(counts.filter((n) => n === 1).length).toBeLessThanOrEqual(0.25 * counts.length);
    // And each of today's trees at a foot is a clump: the wide bush (model 1) on the tree's own spot at 1.26 to 1.71 m, and
    // two to four round ones (model 0) of 0.99 to 1.53 m, 0.45 to 1 tile from it.
    const bushes = clumps.decor.filter((p) => p.family === 'bush');
    let clumped = 0;
    for (const t of were.filter(atFoot)) {
      const wide = bushes.filter((p) => p.x === t.x && p.z === t.z);
      expect(wide).toHaveLength(1);
      expect((wide[0] as DecorPlacement).variant).toBe(1);
      expect(0.9 * (wide[0] as DecorPlacement).scale).toBeGreaterThanOrEqual(1.26 - 1e-9);
      expect(0.9 * (wide[0] as DecorPlacement).scale).toBeLessThanOrEqual(1.71 + 1e-9);
      // A cushion of another group may stand in reach too: the clump's own are the taller ones.
      const round = bushes.filter((p) => p.variant === 0 && 0.9 * p.scale >= 0.99 - 1e-9 && Math.hypot(p.x - t.x, p.z - t.z) <= 1 + 1e-9 && Math.hypot(p.x - t.x, p.z - t.z) >= 0.45 - 1e-9);
      for (const p of round) expect(0.9 * p.scale).toBeLessThanOrEqual(1.53 + 1e-9);
      // Another clump's bushes may stand in reach as well, so this is an upper bound for two clumps side by side.
      expect(round.length).toBeLessThanOrEqual(8);
      if (round.length >= 2) clumped++;
    }
    // A companion that would stand on a road, a building's edge or rock is not placed, so a few clumps are one bush.
    expect(clumped).toBeGreaterThan(10);
    expect(clumped / were.filter(atFoot).length).toBeGreaterThan(0.8);
  });

  // Model heights at scale 1, measured from art/meshes/decor: boulder_0 2.50 m (the pointed one), boulder_1 2.16 m, boulder_2
  // 0.91 m; the tallest `rock` model 0.55 m.
  const TALL = [2.5, 2.16, 0.91];
  const inField = (p: DecorPlacement): boolean => input.boulder !== undefined && input.boulder !== null && input.boulder[Math.floor(p.z) * width + Math.floor(p.x)] !== 0;
  const boulders = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'boulder');
  const rocks = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family === 'rock');
  const at = (p: DecorPlacement): string => `${p.x}|${p.z}`;
  /** The plain's stone groups: each boulder off the field that belongs to none of today's outcrops at the foot of relief
   *  (an outcrop's own stones lie within 0.8 of a tile of its spot). */
  const groupCentres = (): DecorPlacement[] => {
    const spots = boulders(today.decor).filter((p) => !inField(p) && atFoot(p));
    return boulders(clumps.decor).filter((p) => !inField(p) && !spots.some((t) => Math.hypot(p.x - t.x, p.z - t.z) <= 0.8 + 1e-9));
  };

  it('no pointed cone: a boulder on open ground is the low or the blunt model under 0.9 m, at the foot of relief or in a stone group; the boulder field is today\'s', () => {
    // The field stops a vehicle and must look as if it does: not a stone of it moves.
    expect(boulders(clumps.decor).filter(inField)).toEqual(boulders(today.decor).filter(inField));
    expect(boulders(today.decor).filter(inField).length).toBeGreaterThan(10);
    const were = boulders(today.decor).filter((p) => !inField(p));
    const now = boulders(clumps.decor).filter((p) => !inField(p));
    expect(were.length).toBeGreaterThan(20);
    // Today a third of them are the pointed model and some stand over 1.8 m, a man's height.
    expect(were.filter((p) => p.variant === 0).length).toBeGreaterThan(5);
    expect(Math.max(...were.map((p) => (TALL[p.variant] as number) * p.scale))).toBeGreaterThan(1.8);
    for (const p of now) {
      expect(p.variant).not.toBe(0);
      expect((TALL[p.variant] as number) * p.scale).toBeLessThan(0.9);
    }
    // At the foot of relief each of today's outcrops is a group: the low model on its spot and one or two more within 0.8 of
    // a tile. Out on the plain today's outcrop is gone: the plain's stones are its stone groups.
    // Round 4: at the foot they lie in patches, not one after another down the foot's two tiles (a dotted row in the real
    // frame). The foot is cut into squares three tiles a side: a square keeps all of today's outcrops or none.
    const centres = groupCentres();
    const squares = new Map<string, Set<number>>();
    let kept = 0;
    for (const t of were) {
      const main = now.filter((p) => p.x === t.x && p.z === t.z);
      if (!atFoot(t)) {
        expect(main).toHaveLength(0);
        continue;
      }
      expect(main.length).toBeLessThanOrEqual(1);
      if (main.length === 1) expect((main[0] as DecorPlacement).variant).toBe(2);
      kept += main.length;
      const sq = `${Math.floor(Math.floor(t.x) / 3)}:${Math.floor(Math.floor(t.z) / 3)}`;
      squares.set(sq, (squares.get(sq) ?? new Set<number>()).add(main.length));
    }
    for (const seen of squares.values()) expect(seen.size).toBe(1);
    // Two squares in five hold stones.
    expect(kept / were.filter(atFoot).length).toBeGreaterThan(0.2);
    expect(kept / were.filter(atFoot).length).toBeLessThan(0.6);
    expect([...squares.values()].filter((seen) => seen.has(1)).length).toBeGreaterThanOrEqual(3);
    expect(were.filter(atFoot).length).toBeGreaterThan(8);
    expect(were.filter((t) => !atFoot(t)).length).toBeGreaterThan(8);
    for (const p of now) expect(centres.includes(p) || were.some((t) => atFoot(t) && Math.hypot(p.x - t.x, p.z - t.z) <= 0.8 + 1e-9)).toBe(true);
  });

  it('the plain\'s stones are gathered: a few groups of one low boulder and three to seven small stones, and no other stone out on the plain', () => {
    const centres = groupCentres();
    // A few: Tel Marum's plain is some 1,300 open tiles, and today 100 and more loose stones lie evenly over it.
    expect(centres.length).toBeGreaterThanOrEqual(4);
    expect(centres.length).toBeLessThanOrEqual(14);
    const was = new Set(rocks(today.decor).map(at));
    const added = rocks(clumps.decor).filter((p) => !was.has(at(p)));
    const sizes = centres.map(() => 0);
    for (const p of added) {
      // Every added stone belongs to a group: within 1.15 tiles of its boulder (nearer ones are more common), and small:
      // 0.5 to 1.1 of a model 0.55 m tall at most.
      let best = -1;
      let bestD = Infinity;
      centres.forEach((c, i) => {
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      expect(bestD).toBeLessThanOrEqual(1.15);
      expect(bestD).toBeGreaterThanOrEqual(0.3 - 1e-9);
      expect(0.55 * p.scale).toBeLessThanOrEqual(0.61);
      expect(p.scale).toBeGreaterThanOrEqual(0.5);
      sizes[best] = (sizes[best] as number) + 1;
    }
    for (const n of sizes) {
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);
    }
    for (const c of centres) {
      expect(c.variant).toBe(2);
      expect(atFoot(c)).toBe(false);
      expect(edge(c)).toBeGreaterThan(2.5);
    }
    // Groups differ in size, and most of a group lies close in: over half its stones within 0.6 of a tile of the boulder.
    expect(new Set(sizes).size).toBeGreaterThanOrEqual(2);
    const close = added.filter((p) => centres.some((c) => Math.hypot(p.x - c.x, p.z - c.z) <= 0.6)).length;
    expect(close / added.length).toBeGreaterThan(0.5);
    // The plain is otherwise bare: of today's loose stones off the foot of relief, not one is left. (A stone that lies
    // within 0.9 of a tile of one at a foot is of that one's cluster, and stays with it.)
    const feet = rocks(today.decor).filter(atFoot);
    const plain = rocks(today.decor).filter((p) => !atFoot(p) && !feet.some((q) => Math.hypot(p.x - q.x, p.z - q.z) <= 0.9 + 1e-9));
    expect(plain.length).toBeGreaterThan(60);
    const kept = new Set(rocks(clumps.decor).map(at));
    for (const p of plain) expect(kept.has(at(p))).toBe(false);
  });

  it('moves nothing else: a slab is today\'s, and every loose stone at the foot of relief is today\'s own where its patch keeps it, never moved', () => {
    const others = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((p) => p.family !== 'grass' && p.family !== 'bush' && p.family !== 'boulder' && p.family !== 'rock' && !TREES.includes(p.family));
    expect(others(clumps.decor)).toEqual(others(today.decor));
    expect(others(today.decor).length).toBeGreaterThan(300);
    const now = new Map(rocks(clumps.decor).map((p) => [at(p), p]));
    const foot = rocks(today.decor).filter(atFoot);
    expect(foot.length).toBeGreaterThan(100);
    // Round 4: kept where its tile lies in a patch, dropped elsewhere; never moved.
    let keptRocks = 0;
    // By squares three tiles a side: a square keeps all of its stones or none, so they lie in patches.
    const squares = new Map<string, number[]>();
    for (const p of foot) {
      const got = now.get(at(p));
      const sq = `${Math.floor(Math.floor(p.x) / 3)}:${Math.floor(Math.floor(p.z) / 3)}`;
      const tally = squares.get(sq) ?? [0, 0];
      tally[got === undefined ? 0 : 1] = (tally[got === undefined ? 0 : 1] as number) + 1;
      squares.set(sq, tally);
      if (got === undefined) continue;
      expect(got).toEqual(p);
      keptRocks++;
    }
    expect(keptRocks / foot.length).toBeGreaterThan(0.2);
    expect(keptRocks / foot.length).toBeLessThan(0.6);
    let several = 0;
    let mixed = 0;
    for (const [dropped, kept] of squares.values()) {
      if ((dropped as number) + (kept as number) < 2) continue;
      several++;
      // A stone lies up to half a tile from the tile that laid it, so a square's edge stone may belong to the next square.
      if (Math.min(dropped as number, kept as number) > 1) mixed++;
    }
    console.log(`[patches] ${several} squares of two stones or more, ${mixed} mixed; kept ${keptRocks} of ${foot.length}`);
    expect(several).toBeGreaterThanOrEqual(15);
    expect(mixed / several).toBeLessThan(0.15);
  });

  it('draws at most a tenth more objects than today', () => {
    expect(clumps.decor.length).toBeLessThanOrEqual(today.decor.length * 1.1);
  });
});

describe('GH-3187 &calmground round 3 on Tel Marum: the land field puts brown earth at the foot of the cliffs and in the pass, and earth in the joints near a rock top\'s edge', () => {
  const { input } = today;
  const { width, height } = input;
  const field = buildLandField(input);
  const N = field.size;
  // Literals: the field is 256 texels a side, so a texel is 0.1875 of a tile on this 48-tile map.
  const TEXEL_TILES2 = (48 / 256) * (48 / 256);
  /** A `^` cliff tile: blocked, and decor 4 (literal). */
  const cliffTileAt = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && input.blocked[y * width + x] !== 0 && input.decor !== undefined && input.decor !== null && input.decor[y * width + x] === 4;
  /** Brute force: tiles from a point to the nearest cliff tile's edge, searched five tiles out. */
  const cliffDist = (px: number, pz: number): number => {
    let best = Infinity;
    const hx = Math.floor(px);
    const hz = Math.floor(pz);
    for (let dz = -5; dz <= 5; dz++) {
      for (let dx = -5; dx <= 5; dx++) {
        if (!cliffTileAt(hx + dx, hz + dz)) continue;
        best = Math.min(best, Math.hypot(Math.max(hx + dx - px, 0, px - (hx + dx + 1)), Math.max(hz + dz - pz, 0, pz - (hz + dz + 1))));
      }
    }
    return best;
  };
  interface Texel { px: number; pz: number; tx: number; tz: number; r: number; g: number; b: number; a: number; open: boolean; top: boolean }
  const texels: Texel[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const o = (j * N + i) * 4;
      const px = ((i + 0.5) / N) * width;
      const pz = ((j + 0.5) / N) * height;
      const tx = Math.floor(px);
      const tz = Math.floor(pz);
      texels.push({ px, pz, tx, tz, r: field.data[o] as number, g: (field.data[o + 1] as number) / 255, b: (field.data[o + 2] as number) / 255, a: (field.data[o + 3] as number) / 255, open: input.blocked[tz * width + tx] === 0, top: cliffTileAt(tx, tz) });
    }
  }
  /** The areas, in tiles squared and largest first, of the connected groups of texels `on` marks (4-neighbour). */
  const areas = (on: (k: number) => boolean): number[] => {
    const seen = new Uint8Array(N * N);
    const out: number[] = [];
    for (let s0 = 0; s0 < N * N; s0++) {
      if (seen[s0] !== 0 || !on(s0)) continue;
      let n = 0;
      const stack = [s0];
      seen[s0] = 1;
      while (stack.length > 0) {
        const c = stack.pop() as number;
        n++;
        const ci = c % N;
        const cj = (c - ci) / N;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const ni = ci + di;
          const nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const q = nj * N + ni;
          if (seen[q] === 0 && on(q)) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
      out.push(n * TEXEL_TILES2);
    }
    return out.sort((x, y) => y - x);
  };

  /** Whether a cliff stands within eight tiles of tile `(x, y)` on two opposite sides, along its row or along its column. */
  const between = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height || cliffTileAt(x, y)) return false;
    const sees = (dx: number, dy: number): boolean => [1, 2, 3, 4, 5, 6, 7, 8].some((k) => cliffTileAt(x + dx * k, y + dy * k));
    return (sees(-1, 0) && sees(1, 0)) || (sees(0, -1) && sees(0, 1));
  };
  /** Whether a texel may hold a pass's earth: a tile between two cliffs within two tiles of it (the pass's ends fade). */
  const nearPass = (t: Texel): boolean => {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (between(t.tx + dx, t.tz + dz)) return true;
    return false;
  };
  const ground = texels.filter((t) => !t.top);
  const earth = (t: Texel): number => t.r / 255;

  it('brown earth lies at the foot of a cliff and in a pass, and nowhere else: the plain is the ground\'s own sand', () => {
    let far = 0;
    for (const t of ground) {
      const d = cliffDist(t.px, t.pz);
      if (d <= 2.8 || nearPass(t)) continue;
      far++;
      expect(t.r).toBe(0);
    }
    // Six tenths of the ground and more is that far plain; the earth touches a sixth to a third of the ground, and is over
    // half strength on less than a sixth.
    expect(far / ground.length).toBeGreaterThan(0.6);
    const some = ground.filter((t) => t.r > 0).length / ground.length;
    const strong = ground.filter((t) => earth(t) > 0.5).length / ground.length;
    expect(some).toBeGreaterThan(0.15);
    expect(some).toBeLessThan(0.33);
    expect(strong).toBeLessThan(0.15);
    // Tel Marum's southern plain, literals from the map: columns 10 to 38 on rows 32 to 46, some 430 tiles of open ground
    // with no rock within six tiles. Not a texel of earth.
    const plain = ground.filter((t) => t.tx >= 10 && t.tx <= 38 && t.tz >= 32 && t.tz <= 46);
    expect(plain.length).toBeGreaterThan(10000);
    for (const t of plain) expect(t.r).toBe(0);
    // No other byte is in use off a rock top.
    for (const t of ground) expect(t.g + t.b + t.a).toBe(0);
  });

  it('the earth is strongest at the foot and fades out: no edge to it', () => {
    const mean = (list: Texel[]): number => list.reduce((x, t) => x + earth(t), 0) / list.length;
    const band = (lo: number, hi: number): Texel[] => ground.filter((t) => !nearPass(t) && cliffDist(t.px, t.pz) > lo && cliffDist(t.px, t.pz) <= hi);
    const foot = band(0, 0.3);
    const mid = band(0.9, 1.4);
    const out = band(2, 2.8);
    expect(foot.length).toBeGreaterThan(1000);
    expect(out.length).toBeGreaterThan(2000);
    // At the foot: three quarters on average and never under 0.45. A tile out: a third. Two tiles out and more: next to none.
    expect(mean(foot)).toBeGreaterThan(0.6);
    expect(Math.min(...foot.map(earth))).toBeGreaterThan(0.45);
    expect(mean(mid)).toBeGreaterThan(0.2);
    expect(mean(mid)).toBeLessThan(0.5);
    expect(mean(out)).toBeLessThan(0.03);
    // Soft: between two neighbouring texels of ground (0.19 of a tile) the earth never moves by more than a third.
    let worst = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const t = texels[j * N + i] as Texel;
        if (t.top) continue;
        for (const [di, dj] of [[1, 0], [0, 1]] as const) {
          if (i + di >= N || j + dj >= N) continue;
          const q = texels[(j + dj) * N + i + di] as Texel;
          if (q.top) continue;
          worst = Math.max(worst, Math.abs(earth(t) - earth(q)));
        }
      }
    }
    expect(worst).toBeGreaterThan(0.05);
    expect(worst).toBeLessThan(0.25);
  });

  it('the pass holds earth from wall to wall', () => {
    // Literals from the map: the pass through the plateau band is columns 22 to 26 on rows 12 to 17, rock to rock on rows
    // 12 to 14 and between the two open benches (columns 19 to 21 and 27 to 29) on rows 15 to 17.
    const pass = ground.filter((t) => t.tx >= 22 && t.tx <= 26 && t.tz >= 12 && t.tz <= 17);
    expect(pass.length).toBeGreaterThan(700);
    const values = pass.map(earth).sort((x, y) => x - y);
    const lower = ground.filter((t) => t.tx >= 22 && t.tx <= 26 && t.tz >= 15 && t.tz <= 17).map(earth).sort((x, y) => x - y);
    const benches = ground.filter((t) => ((t.tx >= 19 && t.tx <= 21) || (t.tx >= 27 && t.tx <= 29)) && t.tz >= 15 && t.tz <= 17).map(earth).sort((x, y) => x - y);
    // Everywhere some, and over four tenths on half of it; the benches' own earth is their cliff's foot.
    expect(values[0] as number).toBeGreaterThan(0.1);
    expect(values[values.length >> 1] as number).toBeGreaterThan(0.4);
    expect(lower[lower.length >> 1] as number).toBeGreaterThan(0.4);
    expect(benches[benches.length >> 1] as number).toBeGreaterThan(0.3);
  });

  /** Brute force: a top texel's distance to the nearest tile that is not a cliff tile, three tiles out (the map's own edge
   *  is no edge). */
  const edgeDistance = (px: number, pz: number): number => {
    let best = Infinity;
    const hx = Math.floor(px);
    const hz = Math.floor(pz);
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const tx = hx + dx;
        const tz = hz + dz;
        if (tx < 0 || tz < 0 || tx >= width || tz >= height || cliffTileAt(tx, tz)) continue;
        best = Math.min(best, Math.hypot(Math.max(tx - px, 0, px - tx - 1), Math.max(tz - pz, 0, pz - tz - 1)));
      }
    }
    return best;
  };

  it('a rock top takes earth in small joints near its edges only: none at the rim, none further in, and no large patch', () => {
    const tops = texels.filter((t) => t.top);
    expect(tops.length).toBeGreaterThan(15000);
    for (const t of tops) expect(t.r + t.g + t.a).toBe(0);
    const rim = tops.filter((t) => edgeDistance(t.px, t.pz) <= 0.35);
    const inner = tops.filter((t) => edgeDistance(t.px, t.pz) >= 2.3);
    const bandTexels = tops.filter((t) => edgeDistance(t.px, t.pz) > 0.85 && edgeDistance(t.px, t.pz) < 1.5);
    expect(rim.length).toBeGreaterThan(1500);
    expect(inner.length).toBeGreaterThan(3000);
    // Run 4's frame: earth at the rim matched the open ground beside it, so a blocked edge read as walkable.
    for (const t of rim) expect(t.b).toBe(0);
    for (const t of inner) expect(t.b).toBe(0);
    const pockets = areas((k) => (texels[k] as Texel).top && (texels[k] as Texel).b >= 0.3);
    // Small: under a twelfth of all the top is earth (round 2 gave it a quarter), all of it in the band, where it is a tenth
    // to a third; in dozens of pockets, the largest under three tiles squared.
    const share = tops.filter((t) => t.b >= 0.3).length / tops.length;
    expect(share).toBeGreaterThan(0.02);
    expect(share).toBeLessThan(0.08);
    const inBand = bandTexels.filter((t) => t.b >= 0.3).length / bandTexels.length;
    expect(inBand).toBeGreaterThan(0.1);
    expect(inBand).toBeLessThan(0.33);
    expect(pockets.length).toBeGreaterThan(40);
    expect(pockets[0] as number).toBeLessThan(3);
    // The height blend, written out (terrain2: each weight lifted by 0.6 of its image's height; what is within 0.1 of the
    // highest survives). In the strongest pocket, rock at its image's full height against earth at half height is still
    // drawn, and rock at a fifth of its height (a joint) is not: the earth has it.
    const strongest = Math.max(...tops.map((t) => t.b));
    const survives = (rockHeight: number): boolean => {
      const rock = 1 - strongest + 0.6 * rockHeight;
      const soil = strongest + 0.6 * 0.5;
      return rock > Math.max(rock, soil) - 0.1;
    };
    expect(strongest).toBeGreaterThan(0.4);
    expect(strongest).toBeLessThan(0.55);
    expect(survives(1)).toBe(true);
    expect(survives(0.2)).toBe(false);
  });
});

describe('GH-3187 &calmground on Tel Marum: fewer flecks, near the ground\'s own tone, and none of them a square', () => {
  const { input, tones } = today;
  const { width, height } = input;
  // limestone.7 and limestone.5, literals: one step down and one step up the open tone's ramp.
  const FLECKS = ['#75624A', '#A28C6E'] as const;
  const unit = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const before = buildScatterTiled(input, tones, BG);
  const after = buildScatterTiled(input, { ...tones, calmScatter: FLECKS }, BG);
  const same = (t: number): boolean => {
    const a0 = before.vertexStart[t] as number;
    const a1 = before.vertexStart[t + 1] as number;
    const b0 = after.vertexStart[t] as number;
    const b1 = after.vertexStart[t + 1] as number;
    if (a1 - a0 !== b1 - b0) return false;
    for (let k = 0; k < (a1 - a0) * 3; k++) {
      if (before.mesh.positions[a0 * 3 + k] !== after.mesh.positions[b0 * 3 + k] || before.mesh.colors[a0 * 3 + k] !== after.mesh.colors[b0 * 3 + k]) return false;
    }
    return true;
  };
  // A tile whose marks change is plain open ground and nothing else: no cover, not blocked, no decor (0), written as literals.
  const moved: number[] = [];
  for (let t = 0; t < width * height; t++) if (!same(t)) moved.push(t);

  it('moves the marks of plain open tiles only', () => {
    expect(moved.length).toBeGreaterThan(600);
    for (const t of moved) {
      expect(input.blocked[t]).toBe(0);
      expect(input.decor === null ? 0 : input.decor[t]).toBe(0);
    }
  });

  it('draws about half as many marks there, every one in one of the two tones', () => {
    let was = 0;
    let now = 0;
    const tonesSeen = new Set<string>();
    for (const t of moved) {
      was += ((before.vertexStart[t + 1] as number) - (before.vertexStart[t] as number)) / 4;
      now += ((after.vertexStart[t + 1] as number) - (after.vertexStart[t] as number)) / 4;
      if ((input.cover[t] as number) !== 0) continue;
      for (let v = after.vertexStart[t] as number; v < (after.vertexStart[t + 1] as number); v++) {
        const c = [after.mesh.colors[v * 3], after.mesh.colors[v * 3 + 1], after.mesh.colors[v * 3 + 2]] as number[];
        const which = FLECKS.find((h) => unit(h).every((u, i) => Math.abs(u - (c[i] as number)) < 1e-6));
        expect(which).toBeDefined();
        tonesSeen.add(which as string);
      }
    }
    console.log(`[flecks] ${moved.length} open tiles: ${was} marks today, ${now} calm (${((now / was) * 100).toFixed(0)}%)`);
    expect(now / was).toBeGreaterThan(0.35);
    expect(now / was).toBeLessThan(0.55);
    expect(tonesSeen.size).toBe(2);
  });

  describe('with the land field: the chips lie in gravel and the worn ground between is bare', () => {
    const gathered = buildScatterTiled(input, { ...tones, calmScatter: FLECKS, landform: true }, BG);
    const marks = (m: typeof after, t: number): number => ((m.vertexStart[t + 1] as number) - (m.vertexStart[t] as number)) / 4;
    /** Plain open tiles that hold chips on the calm ground of round 1. */
    const chipped = moved.filter((t) => (input.cover[t] as number) === 0 && marks(after, t) > 0);
    const kept = chipped.filter((t) => marks(gathered, t) > 0);
    /** Brute force: tiles from tile `t`'s nearest edge to the nearest `^` cliff tile (decor 4, blocked), by Chebyshev rings. */
    const ringsToCliff = (t: number): number => {
      const x = t % width;
      const y = Math.floor(t / width);
      for (let r = 1; r <= 6; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const n = ny * width + nx;
            if (input.blocked[n] !== 0 && input.decor !== null && input.decor[n] === 4) return r;
          }
        }
      }
      return Infinity;
    };

    it('a tile either keeps its chips whole or loses them all, and a quarter of the tiles or so keep them', () => {
      expect(chipped.length).toBeGreaterThan(600);
      for (const t of chipped) expect([0, marks(after, t)]).toContain(marks(gathered, t));
      console.log(`[flecks] gathered: ${kept.length} of ${chipped.length} chipped tiles keep their chips`);
      // Round 3: the gravel patches are smaller than round 2's four tiles in ten, so the open plain is nearly bare.
      expect(kept.length / chipped.length).toBeGreaterThan(0.18);
      expect(kept.length / chipped.length).toBeLessThan(0.35);
      // Nothing else moves: a tile that is not plain open ground is drawn as on the calm ground.
      for (let t = 0; t < width * height; t++) if (!chipped.includes(t)) expect(marks(gathered, t)).toBe(marks(after, t));
    });

    it('every tile beside a cliff keeps its chips, and far from one nearly all of the ground is bare', () => {
      const beside = chipped.filter((t) => ringsToCliff(t) === 1);
      expect(beside.length).toBeGreaterThan(60);
      for (const t of beside) expect(marks(gathered, t)).toBeGreaterThan(0);
      const farOut = chipped.filter((t) => ringsToCliff(t) >= 4);
      expect(farOut.length).toBeGreaterThan(300);
      expect(farOut.filter((t) => marks(gathered, t) > 0).length / farOut.length).toBeLessThan(0.15);
    });

    it('the chips far from a cliff lie in patches, not tile by tile: nine in ten have a chipped neighbour, and the bare ground is one sheet', () => {
      const has = new Set(kept);
      const farKept = kept.filter((t) => ringsToCliff(t) >= 4);
      expect(farKept.length).toBeGreaterThan(40);
      const neighboured = farKept.filter((t) => [1, -1, width, -width].some((d) => has.has(t + d)));
      expect(neighboured.length / farKept.length).toBeGreaterThan(0.9);
      // The largest connected sheet of bare chipped-before tiles holds most of the bare ground.
      const bare = new Set(chipped.filter((t) => !has.has(t)));
      let largest = 0;
      const seen = new Set<number>();
      for (const s0 of bare) {
        if (seen.has(s0)) continue;
        let n = 0;
        const stack = [s0];
        seen.add(s0);
        while (stack.length > 0) {
          const c = stack.pop() as number;
          n++;
          for (const d of [1, -1, width, -width]) {
            const q = c + d;
            if (d === 1 && c % width === width - 1) continue;
            if (d === -1 && c % width === 0) continue;
            if (bare.has(q) && !seen.has(q)) {
              seen.add(q);
              stack.push(q);
            }
          }
        }
        largest = Math.max(largest, n);
      }
      expect(largest).toBeGreaterThan(150);
      expect(largest / bare.size).toBeGreaterThan(0.9);
    });
  });

  it('cuts no fleck as a diamond: a chip\'s diagonals do not cross at their middles', () => {
    // A diamond (and any parallelogram) has p0 + p2 = p1 + p3. Draping a mark on the ground keeps that, so it can be read off
    // the drawn quads: today nearly every fleck passes it, calm almost none.
    const parallelograms = (m: typeof before, tiles: readonly number[]): [number, number] => {
      let n = 0;
      let par = 0;
      for (const t of tiles) {
        if ((input.cover[t] as number) !== 0) continue;
        for (let v = m.vertexStart[t] as number; v < (m.vertexStart[t + 1] as number); v += 4) {
          const P = m.mesh.positions;
          const dx = (P[v * 3] as number) + (P[(v + 2) * 3] as number) - (P[(v + 1) * 3] as number) - (P[(v + 3) * 3] as number);
          const dz = (P[v * 3 + 2] as number) + (P[(v + 2) * 3 + 2] as number) - (P[(v + 1) * 3 + 2] as number) - (P[(v + 3) * 3 + 2] as number);
          n++;
          if (Math.hypot(dx, dz) < 1e-4) par++;
        }
      }
      return [n, par];
    };
    const [n0, p0] = parallelograms(before, moved);
    const [n1, p1] = parallelograms(after, moved);
    expect(p0 / n0).toBeGreaterThan(0.9);
    expect(n1).toBeGreaterThan(600);
    expect(p1 / n1).toBeLessThan(0.02);
  });

  it('a chip has four unequal arms, never longer than its radius, turned every way, wound like the diamond', () => {
    const firstAngles: number[] = [];
    const spreads: number[] = [];
    for (let i = 0; i < 400; i++) {
      const a = (i * 0.61803398875) % 1;
      const b = (i * 0.41421356237) % 1;
      const c = chipCorners(2, a, b);
      expect(c).toHaveLength(4);
      // y is squashed by 0.62: undo it to read the arms.
      const arms = c.map(([x, y]) => Math.hypot(x, y / 0.62));
      expect(Math.max(...arms)).toBeLessThanOrEqual(2 + 1e-9);
      expect(Math.min(...arms)).toBeGreaterThanOrEqual(2 * 0.45 - 1e-9);
      spreads.push(Math.max(...arms) / Math.min(...arms));
      // Convex and clockwise on a y-down screen, as `diamondCorners` is: every turn has the same sign.
      for (let k = 0; k < 4; k++) {
        const p = c[k] as readonly [number, number];
        const q = c[(k + 1) % 4] as readonly [number, number];
        const r = c[(k + 2) % 4] as readonly [number, number];
        expect((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])).toBeGreaterThan(0);
      }
      firstAngles.push(Math.atan2((c[0] as readonly [number, number])[1] / 0.62, (c[0] as readonly [number, number])[0]));
    }
    // Unequal arms: the longest is a third longer than the shortest on the median chip, and nearly none is even.
    spreads.sort((x, y) => x - y);
    expect(spreads[200] as number).toBeGreaterThan(1.33);
    expect(spreads.filter((v) => v < 1.1).length).toBeLessThan(20);
    // Turned every way: the first corner's bearing covers the circle, not one side of it.
    const quarters = new Set(firstAngles.map((t) => Math.floor(((t + Math.PI) / (2 * Math.PI)) * 4) % 4));
    expect(quarters.size).toBe(4);
  });
});

describe('GH-3187 round 4 on Tel Marum: one rock tone, grain on the faces, a darker far rim, scrub at the seen foot, fans turned to the camera', () => {
  const { input, tones } = cliffs;
  const { width, height } = input;
  const surface = buildTerrainSurface(input);
  const ctx = cliffContext(input, surface);
  if (ctx === null) throw new Error('no cliff');
  const g = buildGroundTiled(input, tones, BG);
  const P = g.mesh.positions;
  const C = g.mesh.colors;
  const I = g.mesh.indices;
  const W = g.mesh.wallAlbedo as Float32Array;
  const UV = g.mesh.groundUv as Float32Array;
  const elevation = input.elevation as Uint8Array;
  const cliffTiles: number[] = [];
  for (let t = 0; t < width * height; t++) if (ctx.mask[t] !== 0) cliffTiles.push(t);
  // Literals: karst.1, karst.2 and karst.3, the highland's lit rock, its plateau top and its rock.
  const KARST_1 = '171,166,152';
  const KARST_2 = '138,133,122';
  const KARST_3 = '110,105,96';
  const rgb = (v: number): string => [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]].map((c) => Math.round((c as number) * 255)).join(',');

  it('every face of a cut tile is the top\'s own tone, and a top is that tone or the darker rock: no brown beside a blue-grey, no pale slab', () => {
    let faces = 0;
    const tops = new Map<string, number>();
    for (const t of cliffTiles) {
      for (let v = g.vertexStart[t] as number; v < (g.vertexStart[t + 1] as number); v++) {
        if ((W[v] as number) >= 0) {
          faces++;
          expect(rgb(v)).toBe(KARST_2);
        } else tops.set(rgb(v), (tops.get(rgb(v)) ?? 0) + 1);
      }
    }
    expect(faces).toBeGreaterThan(4000);
    // The top's tone and the darker rock, and two more: the earth in a joint and a bay's floor. No lighter slab (karst.1):
    // on the first preview those read as new paving.
    for (const k of [KARST_2, KARST_3]) expect(tops.has(k)).toBe(true);
    expect(tops.has(KARST_1)).toBe(false);
    expect(tops.size).toBeLessThanOrEqual(4);
    let all = 0;
    for (const n of tops.values()) all += n;
    // Most of the top is the one tone.
    expect((tops.get(KARST_2) as number) / all).toBeGreaterThan(0.5);
    expect((tops.get(KARST_3) as number) / all).toBeGreaterThan(0.04);
  });

  it('a face\'s rock image is laid twice as fine along the wall and five times as fine up it: grain that shows, in level streaks', () => {
    let edges = 0;
    let verts = 0;
    for (const t of cliffTiles) {
      for (let v = g.vertexStart[t] as number; v < (g.vertexStart[t + 1] as number); v++) {
        if ((W[v] as number) < 0) continue;
        // A face is four vertices: its top's two ends, then its foot's two, back the other way.
        for (let k = 0; k < 4; k++) {
          expect(W[v + k] as number).toBeGreaterThanOrEqual(0);
          verts++;
          expect(UV[(v + k) * 2 + 1] as number).toBeCloseTo(5 * (P[(v + k) * 3 + 1] as number), 4);
        }
        const len = Math.hypot((P[v * 3] as number) - (P[(v + 1) * 3] as number), (P[v * 3 + 2] as number) - (P[(v + 1) * 3 + 2] as number));
        expect(Math.abs((UV[v * 2] as number) - (UV[(v + 1) * 2] as number))).toBeCloseTo(2 * len, 4);
        expect(UV[(v + 3) * 2] as number).toBe(UV[v * 2] as number);
        expect(UV[(v + 2) * 2] as number).toBe(UV[(v + 1) * 2] as number);
        if (len > 0.05) edges++;
        v += 3;
      }
    }
    expect(verts).toBeGreaterThan(4000);
    expect(edges).toBeGreaterThan(300);
  });

  it('the darker rock lies in patches: three ledges in ten, and two ledges side by side are mostly of one tone', () => {
    // `1` is the darker ledge tone and `0` the top's, literals. A roll a block would give one tone to 58% of neighbours.
    const ledges: { x: number; z: number; tone: number }[] = [];
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      for (const part of cliffTile(ctx, x, y).parts) {
        const sd = part.seed;
        if (!sd.ledge || sd.bay) continue;
        expect([0, 1]).toContain(sd.tone);
        ledges.push({ x: sd.x, z: sd.z, tone: sd.tone });
      }
    }
    expect(ledges.length).toBeGreaterThan(300);
    const dark = ledges.filter((l) => l.tone === 1).length / ledges.length;
    expect(dark).toBeGreaterThan(0.1);
    expect(dark).toBeLessThan(0.4);
    let pairs = 0;
    let alike = 0;
    for (let i = 0; i < ledges.length; i++) {
      for (let j = i + 1; j < ledges.length; j++) {
        const a = ledges[i] as (typeof ledges)[number];
        const b = ledges[j] as (typeof ledges)[number];
        if (Math.hypot(a.x - b.x, a.z - b.z) > 0.3) continue;
        pairs++;
        if (a.tone === b.tone) alike++;
      }
    }
    console.log(`[ledges] ${ledges.length}, dark ${dark.toFixed(3)}; neighbours ${pairs}, alike ${(alike / pairs).toFixed(3)}`);
    expect(pairs).toBeGreaterThan(300);
    expect(alike / pairs).toBeGreaterThan(0.75);
  });

  /** The colour of the drawn top of tile `t` at a point: the highest up-facing triangle over it. */
  const topColour = (t: number, px: number, pz: number): string | null => {
    let best: number | null = null;
    let col: string | null = null;
    for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
      const a = I[k] as number;
      const b = I[k + 1] as number;
      const c = I[k + 2] as number;
      if ((W[a] as number) >= 0) continue;
      const ax = P[a * 3] as number, az = P[a * 3 + 2] as number;
      const bx = P[b * 3] as number, bz = P[b * 3 + 2] as number;
      const cx = P[c * 3] as number, cz = P[c * 3 + 2] as number;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = w0 * (P[a * 3 + 1] as number) + w1 * (P[b * 3 + 1] as number) + w2 * (P[c * 3 + 1] as number);
      if (best === null || h > best) {
        best = h;
        col = rgb(a);
      }
    }
    return col;
  };

  it('the far rim: along a north or west side with lower ground beyond, the top\'s edge is the darker rock, 0.1 to 0.35 of a tile wide, with breaks', () => {
    // No face shows on those two sides, and the top met the sand past it at nearly its own brightness. One width a tile side,
    // and one side in seven has none: an even band with a ruled edge read as a painted stripe.
    let near = 0;
    let nearDark = 0;
    let inside = 0;
    let insideDark = 0;
    let sides = 0;
    let bare = 0;
    const widths = new Set<number>();
    for (const t of cliffTiles) {
      const x = t % width;
      const y = (t - x) / width;
      const top = elevation[t] as number;
      for (const side of [0, 1]) {
        const fx = side === 0 ? x : x - 1;
        const fy = side === 0 ? y - 1 : y;
        if (fx < 0 || fy < 0 || top - (elevation[fy * width + fx] as number) < 1) continue;
        sides++;
        let darkHere = 0;
        // How far in the darker rock runs at the side's middle, to a hundredth of a tile.
        let reach = 0;
        for (let d = 0.005; d < 0.5; d += 0.01) {
          if (topColour(t, side === 0 ? x + 0.5 : x + d, side === 0 ? y + d : y + 0.5) !== KARST_3) break;
          reach = d + 0.005;
        }
        for (let q = 0; q < 9; q++) {
          const along = (q + 0.5) / 9;
          const at = (d: number): string | null => topColour(t, side === 0 ? x + along : x + d, side === 0 ? y + d : y + along);
          const a = at(0.05);
          if (a !== null) {
            near++;
            if (a === KARST_3) {
              nearDark++;
              darkHere++;
            }
          }
          const b = at(0.42);
          if (b !== null) {
            inside++;
            if (b === KARST_3) insideDark++;
          }
        }
        if (darkHere === 0) bare++;
        else if (reach > 0.02 && reach < 0.45) widths.add(Math.round(reach * 100));
      }
    }
    console.log(`[rim] ${sides} far sides, ${bare} bare; dark at 0.05 ${(nearDark / near).toFixed(3)}, at 0.42 ${(insideDark / inside).toFixed(3)}; widths ${[...widths].sort((p, q) => p - q).join(' ')}`);
    expect(near).toBeGreaterThan(300);
    // A bay's floor there is its own tone and some sides are bare, so not every point.
    expect(nearDark / near).toBeGreaterThan(0.6);
    // Further in only a darker ledge is that tone.
    expect(insideDark / inside).toBeLessThan(0.3);
    // Broken: some sides bare, under a third of them.
    expect(bare).toBeGreaterThanOrEqual(5);
    expect(bare / sides).toBeLessThan(0.33);
    // Uneven: a dozen widths or more at the sides' middles, four in five of them 0.1 to 0.35 of a tile (a darker ledge
    // behind the rim, or a block's own edge before it, makes the rest).
    expect(widths.size).toBeGreaterThanOrEqual(12);
    expect([...widths].filter((wd) => wd >= 10 && wd <= 36).length / widths.size).toBeGreaterThanOrEqual(0.8);
  });

  it('no row of scree marks along a cut wall\'s foot: its fallen stone is the fans and the piles', () => {
    const was = buildScatterTiled(today.input, today.tones, BG);
    const now = buildScatterTiled(input, tones, BG);
    // A mark past a tile's own east or south line lies on the foot below it.
    const past = (m: ReturnType<typeof buildScatterTiled>, t: number): number => {
      const x = t % width;
      const y = (t - x) / width;
      let n = 0;
      for (let v = m.vertexStart[t] as number; v < (m.vertexStart[t + 1] as number); v++) {
        if ((m.mesh.positions[v * 3] as number) > x + 1 + 0.01 || (m.mesh.positions[v * 3 + 2] as number) > y + 1 + 0.01) n++;
      }
      return n;
    };
    let had = 0;
    for (const t of cliffTiles) {
      had += past(was, t);
      expect(past(now, t)).toBe(0);
    }
    expect(had).toBeGreaterThan(400);
  });

  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.scale}`;
  const known = new Set([...cliffs.decor, ...clumps.decor].map(key));
  /** The scrub: every bush both switches draw that neither draws alone. */
  const scrub = both.decor.filter((p) => p.family === 'bush' && !known.has(key(p)));
  const inPlayView = (p: DecorPlacement): boolean => Math.abs(p.x - 33 - (p.z - 22)) * 32 <= 720 && Math.abs(p.x - 33 + (p.z - 22)) * 16 <= 450;
  /** How much the fan of a plant shows to the camera, which looks from +X and +Z: 1 face-on, 0 edge-on, negative from behind.
   *  A turn about the vertical takes the model's thin axis (0, 0, 1) to (sin, 0, cos). */
  const facing = (p: DecorPlacement): number => (Math.sin(2 * Math.PI * p.yawTurns) + Math.cos(2 * Math.PI * p.yawTurns)) * Math.SQRT1_2;

  it('oak scrub stands against the seen foot of a standing wall: on open ground 0.2 to 0.4 of a tile out, under a man\'s height, and in the play view', () => {
    expect(scrub.length).toBeGreaterThanOrEqual(20);
    expect(scrub.filter(inPlayView).length).toBeGreaterThanOrEqual(8);
    let wide = 0;
    let standing = 0;
    for (const p of scrub) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.z);
      expect(input.blocked[ty * width + tx]).toBe(0);
      const here = elevation[ty * width + tx] as number;
      const west = tx > 0 && ctx.mask[ty * width + tx - 1] !== 0 && (elevation[ty * width + tx - 1] as number) - here >= 2 && p.x - tx >= 0.22 - 1e-9 && p.x - tx <= 0.4 + 1e-9;
      const north = ty > 0 && ctx.mask[(ty - 1) * width + tx] !== 0 && (elevation[(ty - 1) * width + tx] as number) - here >= 2 && p.z - ty >= 0.22 - 1e-9 && p.z - ty <= 0.4 + 1e-9;
      expect(west || north).toBe(true);
      // The bush model is 0.9 m tall at scale 1: the wide one 1.17 to 1.62 m, the round ones 0.9 to 1.35 m.
      expect(0.9 * p.scale).toBeGreaterThanOrEqual((p.variant === 1 ? 1.17 : 0.9) - 1e-9);
      expect(0.9 * p.scale).toBeLessThanOrEqual((p.variant === 1 ? 1.62 : 1.35) + 1e-9);
      if (p.variant !== 1) continue;
      wide++;
      // Under a STANDING stretch: walking in from the line at the wide bush's own place, the first rock is 0.7 of the drop
      // high or more (a collapse's is 0.66 or less).
      const ct = west ? ty * width + tx - 1 : (ty - 1) * width + tx;
      const top = elevation[ct] as number;
      // (A bay's back stands up to 0.45 of a tile in.)
      for (let step = 0; step <= 46; step++) {
        const d = 0.004 + step * 0.01;
        const h = drawnOn(g, ct, west ? tx - d : p.x, west ? p.z : ty - d);
        if (h === null || h < (here + 0.4 * (top - here)) * LEVEL) continue;
        if ((h / LEVEL - here) / (top - here) >= 0.7) standing++;
        break;
      }
    }
    expect(wide).toBeGreaterThanOrEqual(10);
    expect(standing / wide).toBeGreaterThan(0.9);
  });

  it('a tree or a bush of the mock is a flat fan turned to the camera, 18 to 36 degrees off it to either side, half of them seen from behind', () => {
    const fans = [...both.decor.filter((p) => p.family === 'tree'), ...clumps.decor.filter((p) => p.family === 'bush'), ...scrub];
    expect(fans.length).toBeGreaterThan(150);
    let left = 0;
    let back = 0;
    for (const p of fans) {
      const f = facing(p);
      // cos 36 degrees is 0.809 and cos 18 degrees is 0.951.
      expect(Math.abs(f)).toBeGreaterThanOrEqual(0.809 - 1e-6);
      expect(Math.abs(f)).toBeLessThanOrEqual(0.9511 + 1e-6);
      if (f < 0) back++;
      // Which side of the camera's line it is turned to: the cross term.
      if ((Math.sin(2 * Math.PI * p.yawTurns) - Math.cos(2 * Math.PI * p.yawTurns)) * Math.sign(f) < 0) left++;
    }
    expect(back / fans.length).toBeGreaterThan(0.35);
    expect(back / fans.length).toBeLessThan(0.65);
    expect(left / fans.length).toBeGreaterThan(0.35);
    expect(left / fans.length).toBeLessThan(0.65);
    // Today a third of the highland's bushes stand within 30 degrees of edge-on (a random turn puts 33% there).
    const todays = today.decor.filter((p) => p.family === 'bush');
    expect(todays.filter((p) => Math.abs(facing(p)) < 0.5).length / todays.length).toBeGreaterThan(0.2);
  });

  it('every model the mock places is one the boot fetches: the map\'s own plan and the mock\'s extra, the olive', () => {
    // Run 6: the highland's plan fetches its cedar, the mock places an olive, and a family with no model loses its objects
    // without a word. Rounds 3 and 4 counted 42 trees in the placements and drew none.
    const planned = decorFamiliesFor(parseMap(maps.tel_marum));
    const on = withLandMock(optionsFor(), new URLSearchParams('clumps&cliffs&calmground'), true, { theme: 'highland', preset: 'high' }).on;
    expect(on).toEqual(['calmground', 'cliffs', 'clumps']);
    const extra = landMockDecor(on, 'highland');
    expect(extra).toEqual(['tree']);
    const placed = new Set(both.decor.map((p) => p.family));
    expect(placed.has('tree')).toBe(true);
    expect(planned.has('tree' as never)).toBe(false);
    for (const f of placed) expect(planned.has(f as never) || (extra as readonly string[]).includes(f)).toBe(true);
    // Nothing extra without the switch, on another theme, or for the other two switches.
    expect(landMockDecor([], 'highland')).toEqual([]);
    expect(landMockDecor(['cliffs', 'calmground'], 'highland')).toEqual([]);
    expect(landMockDecor(['clumps'], 'arid')).toEqual([]);
    // And today's placements are all in the map's own plan.
    for (const f of new Set(today.decor.map((p) => p.family))) expect(planned.has(f as never)).toBe(true);
  });

  it('costs no more than round 3: both switches together draw no more decor triangles, on the whole map and in the play view', () => {
    // Triangles a model, counted from art/meshes/decor (literals).
    const TRIS: Record<string, readonly number[]> = {
      boulder: [347, 326, 330], bush: [456, 430, 446], cedar: [1523, 1523, 1523], grass: [152, 168, 142], rock: [229, 200, 218],
      sand: [117, 121, 98], slab: [280, 269, 233], tree: [2998, 2847, 2847],
    };
    const cost = (list: readonly DecorPlacement[]): number => {
      let n = 0;
      for (const p of list) {
        const t = TRIS[p.family];
        if (t === undefined) throw new Error(`no triangle count for ${p.family}`);
        n += t[p.variant] as number;
      }
      return n;
    };
    console.log(`[cost] both switches: ${both.decor.length} objects, ${cost(both.decor)} triangles; in the play view ${both.decor.filter(inPlayView).length} objects, ${cost(both.decor.filter(inPlayView))} triangles`);
    // Round 3 (7c82478fc), both switches: 495,287 triangles on the map and 272,910 in the play view.
    expect(cost(both.decor)).toBeLessThanOrEqual(495287);
    expect(cost(both.decor.filter(inPlayView))).toBeLessThanOrEqual(272910);
  });
});
