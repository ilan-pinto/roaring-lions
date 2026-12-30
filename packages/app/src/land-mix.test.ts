/**
 * GH-3390: the coast ground's own mix is a setting of the map (`land.soil`, `land.dust`, `land.rock_step`), so each town of
 * the coastal plain can have its own, and a map that names none draws the Beit Sahwan ground the lead approved, to the bit.
 *
 * What these serve: a blocked rock top must not read as open sand. On `deir_amun_3` the bank's top is 279 blocked tiles, and
 * in the first real frame it stood 3.4 to 10.9 L* under the open ground where it had stood 20 to 24 before the land block.
 * Oracles are literals: the hexes are typed from `data/palette.json`, the strengths from the block written in the test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, crownMask, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

type Land = NonNullable<MapJson['land']>;
type Preset = 'high' | 'low';
const BG = paletteColor('shadow.1');
const FILE = maps.beit_sahwan_2 as MapJson;

function tones(json: MapJson, timeOfDay?: string, preset: Preset = 'high'): ReturnType<typeof withLandGround>['options']['terrainTones'] {
  const parsed = parseMap(json);
  const before = rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/');
  return withLandGround(before, parsed, { preset, ...(timeOfDay === undefined ? {} : { timeOfDay }) }).options.terrainTones;
}
const withLand = (json: MapJson, more: Partial<Land>): MapJson => ({ ...json, land: { ...(json.land as Land), ...more } });

/** The colour most vertices of the map's `^` tiles are built in: the rock top's. */
function rockTop(json: MapJson): string {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 3390, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const t = tones(json);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, t, paletteColor, BG, crown, false);
  const g = buildGroundTiled(built.composed.input as TerrainInput, t, BG);
  const count = new Map<string, number>();
  let ridges = 0;
  for (let y = 0; y < parsed.height; y++) {
    for (let x = 0; x < parsed.width; x++) {
      if ((json.rows[y] as string)[x] !== '^') continue;
      ridges++;
      const tile = y * parsed.width + x;
      for (let k = g.indexStart[tile] as number; k < (g.indexStart[tile + 1] as number); k++) {
        const v = (g.mesh.indices[k] as number) * 3;
        const hex = '#' + [0, 1, 2].map((c) => Math.round((g.mesh.colors[v + c] as number) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
        count.set(hex, (count.get(hex) ?? 0) + 1);
      }
    }
  }
  expect(ridges).toBeGreaterThan(40);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

describe('GH-3390: the coast ground\'s mix is the map\'s own', () => {
  it('a map that names none of the three draws 0.55, 0.85 and the kurkar\'s own keys, and naming those very numbers changes nothing', () => {
    // Falsify: `map.land?.soil ?? COAST_EARTH_STRENGTH` -> `map.land?.soil ?? 0.5`: the first line reads 0.5.
    expect(FILE.land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'coast' });
    const t = tones(FILE);
    expect([t.earthStrength, t.landDustStrength]).toEqual([0.55, 0.85]);
    expect([t.rockLit, t.rock, t.blocked]).toEqual(['#C8B494', '#A28C6E', '#B8A182']);
    expect(tones(withLand(FILE, { soil: 0.55, dust: 0.85, rock_step: 0 }))).toEqual(t);
    expect(tones(withLand(FILE, { soil: 0.55, dust: 0.85, rock_step: 0 }), 'dusk')).toEqual(tones(FILE, 'dusk'));
  });

  it('soil and dust are read from the block, each alone, and move nothing else', () => {
    // Falsify: `landDustStrength: map.land?.dust ?? ...` -> `map.land?.soil ?? ...`: the dust reads 0.3.
    const base = tones(FILE);
    const t = tones(withLand(FILE, { soil: 0.3, dust: 0.4 }));
    expect([t.earthStrength, t.landDustStrength]).toEqual([0.3, 0.4]);
    expect({ ...t, earthStrength: 0, landDustStrength: 0 }).toEqual({ ...base, earthStrength: 0, landDustStrength: 0 });
    expect(tones(withLand(FILE, { soil: 0 })).landDustStrength).toBe(0.85);
    expect(tones(withLand(FILE, { soil: 0 })).earthStrength).toBe(0);
    expect(tones(withLand(FILE, { dust: 1 })).earthStrength).toBe(0.55);
    // Today's ground program (Low) is handed the same numbers.
    const low = tones(withLand(FILE, { soil: 0.3, dust: 0.4 }), undefined, 'low');
    expect([low.earthStrength, low.landDustStrength]).toEqual([0.3, 0.4]);
  });

  it('a rock step moves the lit rock, the shaded rock and the tone the top is lifted from one key down the limestone ramp, and no other tone', () => {
    // Falsify: drop the `blocked` line from the coast tones: the third hex reads #B8A182 (and the drawn top below stays put).
    const base = tones(FILE);
    const one = tones(withLand(FILE, { rock_step: 1 }));
    expect([one.rockLit, one.rock, one.blocked]).toEqual(['#B8A182', '#8C7659', '#A28C6E']);
    expect({ ...one, rockLit: '', rock: '', blocked: '' }).toEqual({ ...base, rockLit: '', rock: '', blocked: '' });
    const two = tones(withLand(FILE, { rock_step: 2 }));
    expect([two.rockLit, two.rock, two.blocked]).toEqual(['#A28C6E', '#75624A', '#8C7659']);
    // At dusk the two rock keys step once more, as every coast key does; the top's own tone does not (the theme's never did).
    const dusk = tones(withLand(FILE, { rock_step: 1 }), 'dusk');
    expect([dusk.rockLit, dusk.rock, dusk.blocked]).toEqual(['#A28C6E', '#75624A', '#A28C6E']);
  });

  it('the rock top is DRAWN a step darker: limestone.4 without a step, limestone.5 with one, on the map that asks for it', () => {
    // The handed tone is not the drawn one: the top is the blocked tone 0.4 of the way to the lit rock, snapped to the palette.
    // Falsify: step `rockLit` and `rock` alone (drop the `blocked` line): the second line reads #B8A182.
    const json = maps.deir_amun_3 as MapJson;
    expect(json.land).toEqual({ cliffs: 'worn', plants: 'clumps', ground: 'coast', rock_step: 1 });
    expect(rockTop(withLand(json, { rock_step: 0 }))).toBe('#B8A182');
    expect(rockTop(json)).toBe('#A28C6E');
  });

  it('every rock step a block may name stays on the limestone ramp, by day and at dusk: no tone is the palette\'s missing-key answer', () => {
    // The schema allows steps 0 to 2. The shaded rock is limestone.5: two steps and the dusk step is limestone.8, the last key.
    // Falsify: in `rampStep`, `Math.min(Math.max(at, 0), last)` -> `Math.max(at, 0)`: the dusk rows read #FF00FF (the soil).
    // Falsify: `rock: tone(rampStep(COAST_GROUND.rock, rockStep))` -> `rock: tone(COAST_GROUND.rock)`: the first line reads #8C7659.
    expect(tones(withLand(FILE, { rock_step: 2 }), 'dusk').rock).toBe('#5E4E3A');
    expect(tones(withLand(FILE, { rock_step: 2 }), 'dusk').rockLit).toBe('#8C7659');
    let looked = 0;
    for (const step of [0, 1, 2]) {
      for (const timeOfDay of [undefined, 'dawn', 'dusk', 'night']) {
        for (const preset of ['high', 'low'] as const) {
          const t = tones(withLand(FILE, { rock_step: step }), timeOfDay, preset);
          expect(JSON.stringify([t.rock, t.rockLit, t.blocked, t.earth, t.open, t.macroHue, t.landDust, t.haze]).toUpperCase(), `step ${step} ${timeOfDay ?? 'unset'} ${preset}`).not.toContain('#FF00FF');
          looked += 1;
        }
      }
    }
    expect(looked).toBe(24);
  });

  it('only deir_amun_3 names any of the three today: every other coast map draws the approved numbers', () => {
    // Falsify: add `"soil": 0.4` to beit_sahwan_2.json: the list is one longer.
    const naming = Object.entries(maps)
      .filter(([, m]) => {
        const land = (m as MapJson).land;
        return land !== undefined && (land.soil !== undefined || land.dust !== undefined || land.rock_step !== undefined);
      })
      .map(([id]) => id);
    expect(naming).toEqual(['deir_amun_3']);
  });
});

describe('GH-3390: the map loader on the three numbers', () => {
  it('hands them over under their own names, and leaves an unnamed one out', () => {
    // Falsify: `out[num.as] = value` -> `out[key] = value`: rockStep is undefined.
    const land = parseMap(withLand(FILE, { soil: 0.3, dust: 0.4, rock_step: 2 })).land;
    expect(land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'coast', soil: 0.3, dust: 0.4, rockStep: 2 });
    expect(parseMap(FILE).land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'coast' });
  });

  it('refuses a number out of its range, a part step, and a number written as text', () => {
    // Falsify: drop `value > num.max` from the loader's test: the first line does not throw.
    const bad = (more: Record<string, unknown>): (() => unknown) => () => parseMap(withLand(FILE, more as Partial<Land>));
    expect(bad({ soil: 1.2 })).toThrow(/land soil must be a number from 0 to 1, got '1.2'/);
    expect(bad({ dust: -0.1 })).toThrow(/land dust must be a number from 0 to 1/);
    expect(bad({ rock_step: 3 })).toThrow(/land rock_step must be a whole number from 0 to 2, got '3'/);
    expect(bad({ rock_step: 0.5 })).toThrow(/land rock_step must be a whole number/);
    expect(bad({ soil: '0.5' })).toThrow(/land soil must be a number/);
    expect(bad({ soil: Number.NaN })).toThrow(/land soil must be a number/);
    expect(bad({ sand: 0.5 })).toThrow(/land has no part 'sand'/);
  });
});
