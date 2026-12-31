/**
 * GH-3187: a map's `land.ground: "calm"`, held on Tel Marum with the block written into its JSON here (no shipped map
 * carries it yet; the first test pins that).
 *
 * What these serve: a unit stands out from the ground it stands on. The open ground is quieter and less saturated than
 * today's and still darker than the pale ground that cost the units their step; earth is weak, brown and only where the
 * land explains it (a cliff's foot, the pass, the joints near a rock top's edge); loose stone lies in a few gravel patches
 * and the plain between is bare. And a map without the key boots exactly as today.
 * Oracles are literals: the hexes are typed from `data/palette.json`, the distances and shares restated from the rule.
 * The field and fleck checks are the approved mock's own (`land-mock.test.ts` on the mock branch), run on the built code.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson, type ParsedMap } from '@lions/data';
import { maps } from './land-before.fixture';
import type { RendererOptions } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import { buildLandField, buildScatterTiled, chipCorners, crownMask, isTerrace, liftCrowns, buildTerrainSurface, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';
import { applyTerrain2, withTerrain2 } from './terrain2-flag';
import { decorFamiliesFor } from './mesh-catalogue';

const MAP = 'tel_marum' as MapId;
const BG = paletteColor('shadow.1');
type Land = NonNullable<MapJson['land']>;
type Preset = 'high' | 'medium' | 'low';

const withLand = (land: Land | null, id: MapId = MAP): ParsedMap => parseMap(land === null ? (maps[id] as MapJson) : { ...(maps[id] as MapJson), land });
/** The options as the boot composes them: the map's own, then the terrain2 default, then the land's ground. */
function boot(land: Land | null, preset: Preset = 'high', timeOfDay?: string, query = '', id: MapId = MAP): { before: RendererOptions; choice: ReturnType<typeof withLandGround> } {
  const parsed = withLand(land, id);
  const params = new URLSearchParams(query);
  const before = withTerrain2(rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/'), params, false, { theme: parsed.terrain, preset }).options;
  return { before, choice: withLandGround(before, parsed, { preset, ...(timeOfDay === undefined ? {} : { timeOfDay }) }, params) };
}

function compose(land: Land | null): { parsed: ParsedMap; input: TerrainInput; decor: readonly DecorPlacement[]; tones: RendererOptions['terrainTones'] } {
  const parsed = withLand(land);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const tones = boot(land).choice.options.terrainTones;
  // As the renderer composes it (`ThreeRenderer.applyCrowns`): the small rock summit is lifted and drawn smooth, not terraced.
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, BG, crown, false);
  return { parsed, input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements, tones };
}

const today = compose(null);

describe('GH-3187 land.ground: the options a map with the key boots with', () => {
  const base = boot(null).before;
  const calm = (preset: Preset = 'high', timeOfDay?: string, query = ''): RendererOptions => boot({ ground: 'calm' }, preset, timeOfDay, query).choice.options;

  it('no shipped map carries the key, and a map without it is handed back the same options object on every preset', () => {
    for (const [id, json] of Object.entries(maps)) expect(parseMap(json as MapJson).land?.ground, id).toBeUndefined();
    for (const preset of ['high', 'medium', 'low'] as const) {
      for (const land of [null, { cliffs: 'blocks' }, { plants: 'clumps', trees: 'olive' }] as (Land | null)[]) {
        const b = boot(land, preset, 'dusk');
        expect(b.choice.options).toBe(b.before);
        expect(b.choice.ground).toBe('none');
      }
    }
    // Today's highland draws no terrain2 ground.
    expect(base.terrain2).toBeUndefined();
  });

  it('on High and Medium it is terrain2 with the fine-gravel image, terrain2\'s rock, the calm tones, the soft soil and the land field', () => {
    for (const preset of ['high', 'medium'] as const) {
      const b = boot({ ground: 'calm' }, preset);
      const g = b.choice.options;
      expect(b.choice.ground).toBe('land');
      expect(b.choice.warning).toBeUndefined();
      expect(g.terrain2).toBe(true);
      const dir = (b.before.groundTextureUrl ?? '').replace(/[a-z0-9_]+\.jpg$/, '');
      expect(dir.length).toBeGreaterThan(0);
      expect(g.groundTextureUrl).toBe(`${dir}t2/gravelly_sand.png`);
      // The rock is terrain2's own image, the one with height, so a rock top's earth lies in the rock's joints.
      expect(g.rockTextureUrl).toBe(`${dir}t2/rock_face_03.png`);
      // No earth image: the land program draws the earth with the grain of the ground it lies on. terrain2 alone names one.
      // Falsify: spread `t2.options` whole into the land options in `withLandGround`: the earth image is fetched for nothing.
      expect('soilTextureUrl' in g).toBe(false);
      expect(applyTerrain2(b.before).options.soilTextureUrl).toBe(`${dir}t2/dry_ground_01.png`);
      // No scrub image and no grove image either: both covers take the open ground's grain (the grain route). The knoll's
      // image is still handed over, because the road's grain reads it.
      // Falsify: drop `delete land.scrubTextureUrl` (or the grove's) in `withLandGround`: an image is fetched for nothing.
      expect('scrubTextureUrl' in g).toBe(false);
      expect('groveTextureUrl' in g).toBe(false);
      expect(applyTerrain2(b.before).options.scrubTextureUrl).toBe(`${dir}t2/dry_ground_rocks.png`);
      expect(typeof b.before.groveTextureUrl).toBe('string');
      expect(g.knollTextureUrl).toBe(`${dir}t2/gravelly_sand.png`);
      // Literals, read from data/palette.json: limestone.6, karst.1 and mud.0 for the slow drift, mud.1 for the earth, and
      // limestone.7 / limestone.5 for the flecks: one step each side of the ground.
      expect(g.terrainTones.open).toBe('#8C7659');
      expect(g.terrainTones.macroHue).toEqual(['#ABA698', '#8E6F55']);
      expect(g.terrainTones.earth).toBe('#725944');
      expect(g.terrainTones.calmScatter).toEqual(['#75624A', '#A28C6E']);
      expect(g.terrainTones.soilSoft).toBe(true);
      expect(g.terrainTones.landform).toBe(true);
      expect([g.terrainTones.open, g.terrainTones.earth, ...(g.terrainTones.calmScatter ?? [])]).toEqual(['limestone.6', 'mud.1', 'limestone.7', 'limestone.5'].map((k) => paletteColor(k)));
      // GH-1226's height blend is the theme's own, untouched; so is every tone the calm ground does not name.
      expect(g.terrainTones.heightBlend).toBe(b.before.terrainTones.heightBlend);
      const rest = (t: typeof g.terrainTones): unknown => ({ ...t, open: '', macroHue: undefined, earth: '', calmScatter: undefined, soilSoft: undefined, landform: undefined, wear: undefined });
      expect(rest(g.terrainTones)).toEqual(rest(b.before.terrainTones));
      // And every option but the ground's own is the boot's.
      const others = (o: RendererOptions): unknown => ({ ...o, terrain2: undefined, groundTextureUrl: '', scrubTextureUrl: '', groveTextureUrl: '', rockTextureUrl: '', knollTextureUrl: '', soilTextureUrl: '', mottleTextureUrl: '', terrainTones: undefined });
      expect(others(g)).toEqual(others(b.before));
    }
  });

  it('on Low, and with &terrain2=0 on any preset, the ground program and every image are today\'s: the tones, the flecks and the layout only', () => {
    for (const [preset, query] of [['low', ''], ['high', 'terrain2=0'], ['medium', 'terrain2=off']] as [Preset, string][]) {
      const b = boot({ ground: 'calm' }, preset, undefined, query);
      const g = b.choice.options;
      expect(b.choice.ground, preset).toBe('tones');
      expect(g.terrain2).toBeUndefined();
      expect({ ...g, terrainTones: undefined }).toEqual({ ...b.before, terrainTones: undefined });
      expect(g.terrainTones.open).toBe('#8C7659');
      expect(g.terrainTones.earth).toBe('#725944');
      expect(g.terrainTones.calmScatter).toEqual(['#75624A', '#A28C6E']);
      expect(g.terrainTones.landform).toBe(true);
      // No soft soil without the program that draws it.
      expect(g.terrainTones.soilSoft).toBeUndefined();
      // Today's open image at HALF its strength under these colours (a literal): at full strength it read as paving.
      expect(g.terrainTones.openGrain, preset).toBe(0.5);
      // And today's rock image, which a cut cliff's flat top showed as laid flagstones (a literal).
      expect(g.terrainTones.rockGrain, preset).toBe(0.5);
    }
  });

  it('only today\'s program is told to draw its open image fainter: not the calm program, not a map with no calm ground', () => {
    for (const key of ['openGrain', 'rockGrain']) {
      for (const preset of ['high', 'medium'] as Preset[]) expect(key in boot({ ground: 'calm' }, preset).choice.options.terrainTones, `${key} ${preset}`).toBe(false);
      for (const preset of ['high', 'medium', 'low'] as Preset[]) {
        expect(key in boot(null, preset).choice.options.terrainTones, `${key} ${preset}`).toBe(false);
        expect(key in boot({ cliffs: 'blocks', plants: 'clumps' }, preset).choice.options.terrainTones, `${key} ${preset}`).toBe(false);
      }
    }
  });

  it('GH-3389: the worn paths take limestone.2 on the calm ground, on every preset and at dusk too, and no other ground names a tone for them', () => {
    // The lead's ruling of 31 Dec 2026. A literal, `limestone.2` in data/palette.json.
    // Falsify: drop the `wear` line in `withLandGround`; or give it `tone(` for `color(`, and dusk reads #C8B494.
    for (const preset of ['high', 'medium', 'low'] as const) for (const at of [undefined, 'dusk']) expect(calm(preset, at).terrainTones.wear, `${preset} ${at}`).toBe('#D9C7A7');
    // Falsify: set the tone for every land ground, outside the calm branch.
    // Or set it in `plain`, the tones Low draws with: High alone does not see that.
    for (const [ground, id] of [['coast', 'beit_sahwan_outskirts'], ['gravel', 'wadi_tarfan'], ['salt', 'milh_flats']] as const)
      for (const preset of ['high', 'medium', 'low'] as const) {
        const g = boot({ ground }, preset, undefined, '', id).choice;
        expect(g.ground, `${ground} ${preset}`).toBe(preset === 'low' ? 'tones' : 'land');
        expect('wear' in g.options.terrainTones, `${ground} ${preset}`).toBe(false);
      }
    expect('wear' in base.terrainTones).toBe(false);
  });

  it('a rain map keeps its wet ground whole, and is told why', () => {
    // LITERAL: ein_qasab is a wetland (rain) map. The data gate allows the block on highland maps only; this is the app's own answer.
    const b = boot({ ground: 'calm' }, 'high', undefined, '', 'ein_qasab' as MapId);
    expect(b.before.weather).toBe('rain');
    expect(b.choice.options).toBe(b.before);
    expect(b.choice.ground).toBe('none');
    expect(b.choice.warning).toMatch(/rain/);
  });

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
    const g = calm().terrainTones;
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
    const at = (timeOfDay?: string): RendererOptions['terrainTones'] => calm('high', timeOfDay).terrainTones;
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

  it('the earth is brown, not red: at its strongest a step like the first brown patch the lead saw, far under the red stain, and darker than the ground', () => {
    const g = calm().terrainTones;
    // The first mock run mixed terracotta.1 (`#9E4F30`) in at 0.55 and it read as a brick-red stain: a step of 15.0. Round 1
    // answered with the brown mud.0 (`#8E6F55`) at 0.55 on limestone.5: a step of 5.8. The approved ground draws mud.1 at
    // 0.55 at its strongest (`LAND_EARTH_TONE`, a literal here; `mesh.terrain2.test.ts` pins the number in the program), where
    // the field is whole; the field is broken down to 0.55 of that, so a typical foot is a step of about 4.
    // (The mock's own check held 0.4 here, a strength the program never drew at a foot's strongest, and so claimed the earth
    // weaker than round 1's patch. At the drawn 0.55 it is 6.1: 5% over that patch, not under it.)
    const R1 = '#A28C6E';
    const round1 = far(R1, mixed(R1, '#8E6F55', 0.55));
    const stain = far(R1, mixed(R1, '#9E4F30', 0.55));
    const strongest = far(g.open, mixed(g.open, g.earth, 0.55));
    const typical = far(g.open, mixed(g.open, g.earth, 0.55 * 0.75));
    expect(round1).toBeCloseTo(5.77, 1);
    expect(stain).toBeCloseTo(14.96, 1);
    expect(strongest).toBeCloseTo(6.09, 1);
    // No more than a tenth over round 1's patch, and under half the stain.
    expect(strongest).toBeLessThan(1.1 * round1);
    expect(strongest).toBeLessThan(0.45 * stain);
    // A typical foot: under round 1's patch, and still a patch one can see (a just-noticeable step is about 2).
    expect(typical).toBeLessThan(0.85 * round1);
    expect(typical).toBeGreaterThan(3);
    // Not red: under 2 to the red side (a*) of the ground at its strongest; the tone the frame read as a stain moved over 6.
    const red = lab(mixed(g.open, g.earth, 0.55))[1] - lab(g.open)[1];
    expect(Math.abs(red)).toBeLessThan(2);
    expect(lab(mixed(R1, '#9E4F30', 0.35))[1] - lab(R1)[1]).toBeGreaterThan(6);
    // And darker than the ground, as damp earth is.
    expect(lab(mixed(g.open, g.earth, 0.55))[0]).toBeLessThan(lab(g.open)[0] - 2);
  });

  it('a stone fleck is one small step from the ground, on either side of it, and no greyer than the ground is', () => {
    const g = calm().terrainTones;
    const [dark, light] = g.calmScatter as readonly [string, string];
    for (const fleck of [dark, light]) {
      expect(far(g.open, fleck)).toBeLessThan(9);
      expect(Math.hypot(lab(fleck)[1], lab(fleck)[2])).toBeGreaterThan(Math.hypot(lab(g.open)[1], lab(g.open)[2]) - 4);
    }
    expect(lab(dark)[0]).toBeLessThan(lab(g.open)[0]);
    expect(lab(light)[0]).toBeGreaterThan(lab(g.open)[0]);
  });

});

describe('GH-3187 land.ground on Tel Marum: the land field puts brown earth at the foot of the cliffs and in the pass, and earth in the joints near a rock top\'s edge', () => {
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


describe('GH-3187 land.ground on Tel Marum: fewer flecks, near the ground\'s own tone, and none of them a square', () => {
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
    const offQuarter: number[] = [];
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
      // The bearing from one corner to the next, in degrees off a quarter turn: 0 for a chip whose corners sit on a cross.
      const bearing = c.map(([x, y]) => Math.atan2(y / 0.62, x));
      offQuarter.push(Math.max(...bearing.map((t, k) => Math.abs(((((bearing[(k + 1) % 4] as number) - t) / (2 * Math.PI)) % 1 + 1) % 1 - 0.25) * 360)));
    }
    // No chip's corners sit on a cross: on the median chip one corner is over 10 degrees off its quarter (a literal; the rule
    // allows up to 22.5 each way, so 45 between two), and nearly none is within 3.
    offQuarter.sort((x, y) => x - y);
    expect(offQuarter[200] as number).toBeGreaterThan(10);
    expect(offQuarter[399] as number).toBeLessThanOrEqual(45 + 1e-6);
    expect(offQuarter.filter((v) => v < 3).length).toBeLessThan(20);
    // Unequal arms: the longest is a third longer than the shortest on the median chip, and nearly none is even.
    spreads.sort((x, y) => x - y);
    expect(spreads[200] as number).toBeGreaterThan(1.33);
    expect(spreads.filter((v) => v < 1.1).length).toBeLessThan(20);
    // Turned every way: the first corner's bearing covers the circle, not one side of it.
    const quarters = new Set(firstAngles.map((t) => Math.floor(((t + Math.PI) / (2 * Math.PI)) * 4) % 4));
    expect(quarters.size).toBe(4);
  });
});


describe('GH-3187 land.ground with land.cliffs on Tel Marum: low shrubs stand in the earth of a flat rock top, and nowhere else is anything added', () => {
  const cut = compose({ cliffs: 'blocks', plants: 'clumps' });
  const calm = compose({ cliffs: 'blocks', plants: 'clumps', ground: 'calm' });
  const { input } = calm;
  const { width } = input;
  const key = (p: DecorPlacement): string => `${p.family}|${p.variant}|${p.x}|${p.z}|${p.y}|${p.yawTurns}|${p.scale}`;
  const had = new Set(cut.decor.map(key));
  const added = calm.decor.filter((p) => !had.has(key(p)));
  const tileOf = (p: DecorPlacement): number => Math.floor(p.z) * width + Math.floor(p.x);
  const bushes = added.filter((p) => p.family === 'bush');
  const grass = added.filter((p) => p.family === 'grass');

  it('the switch reaches the builders, and the calm ground takes no placement away', () => {
    expect(calm.input.landform).toBe(true);
    expect(cut.input.landform).toBeUndefined();
    const has = new Set(calm.decor.map(key));
    expect(cut.decor.filter((p) => !has.has(key(p)))).toEqual([]);
    expect(calm.decor.length).toBe(cut.decor.length + added.length);
  });

  it('a few cushions under half a metre, each on a flat rock top in a pocket of earth the ground draws, some with a tuft beside them', () => {
    // The land field is asked independently, through the bytes the ground program reads (blue: the pocket, 0 to 255).
    const field = buildLandField(input);
    const pocketAt = (p: DecorPlacement): number => {
      const i = Math.min(field.size - 1, Math.floor((p.x / width) * field.size));
      const j = Math.min(field.size - 1, Math.floor((p.z / input.height) * field.size));
      return (field.data[(j * field.size + i) * 4 + 2] as number) / 255;
    };
    const surface = buildTerrainSurface(input);
    console.log(`[plateau] ${bushes.length} shrubs and ${grass.length} tufts in the top's pockets`);
    expect(added.length).toBe(bushes.length + grass.length);
    expect(bushes.length).toBeGreaterThanOrEqual(8);
    expect(bushes.length).toBeLessThanOrEqual(45);
    expect(grass.length).toBeLessThanOrEqual(bushes.length);
    for (const p of bushes) {
      const t = tileOf(p);
      // On a `^` cliff tile (blocked, decor 4: literals) that is drawn flat.
      expect(input.blocked[t]).not.toBe(0);
      expect((input.decor as Uint8Array)[t]).toBe(4);
      expect(isTerrace(surface, Math.floor(p.x), Math.floor(p.z))).toBe(true);
      // A pocket of 0.3 or more at the shrub's place (literal), less a texel's rounding.
      expect(pocketAt(p)).toBeGreaterThanOrEqual(0.23);
      // The bush model is 0.9 m tall at scale 1.
      expect(0.9 * p.scale).toBeLessThanOrEqual(0.5);
    }
    // A tuft stands beside its shrub, on the same tile.
    for (const p of grass) expect(bushes.some((b) => tileOf(b) === tileOf(p) && Math.hypot(b.x - p.x, b.z - p.z) <= 0.2)).toBe(true);
  });

  it('without cut cliffs the calm ground adds no object, and every family the whole block places is fetched', () => {
    const plain = compose({ plants: 'clumps' });
    const ground = compose({ plants: 'clumps', ground: 'calm' });
    expect(ground.decor).toEqual(plain.decor);
    const whole = compose({ cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' });
    const planned = decorFamiliesFor(whole.parsed);
    expect([...new Set(whole.decor.map((p) => p.family))].filter((f) => !planned.has(f)).sort()).toEqual([]);
  });
});
