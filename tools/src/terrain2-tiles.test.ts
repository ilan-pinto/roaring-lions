/**
 * SPIKE (`&terrain2`, 22 Nov 2026): the five CC0 RGBA tiles in `assets/textures/t2/` against the tables that read them.
 *
 * - `T2_ALBEDOS` (render) has exactly one row per PNG, and each row's `mean` is the PNG's own RGB mean within 0.15 of a byte (the
 *   ratio form divides by it: a stale mean moves the slot's average off its palette tone).
 *   Falsify: change `aerial_sand`'s mean red 158.5 -> 160.
 * - Every alpha byte is at least `T2_HEIGHT_FLOOR`, and the encoder writes that same floor (`encode_cc0_tiles.py`'s HEIGHT_FLOOR).
 *   Falsify: set `T2_HEIGHT_FLOOR` to 60 (the encoder's constant no longer matches).
 * - The app's swaps and soil (`terrain2-flag.ts`) name only `T2_ALBEDOS` rows, and swap away only images `GROUND_ALBEDOS` knows.
 *   Falsify: misspell `T2_SOIL`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { T2_ALBEDOS, T2_GREEN_SOIL_BIAS as RENDER_GREEN_BIAS, T2_HEIGHT_FLOOR, T2_MOTTLE } from '../../packages/render/src/three/terrain/terrain2';
import { GROUND_ALBEDOS } from '../../packages/render/src/three/terrain/mesh';
import { T2_GREEN_SOIL_BIAS, T2_MOTTLE_TILE, T2_SOIL, T2_SWAPS } from '../../packages/app/src/terrain2-flag';

const root = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));

describe('the terrain2 CC0 tiles', () => {
  const files = readdirSync(root('assets/textures/t2')).filter((f) => f.endsWith('.png')).map((f) => f.replace(/\.png$/, '')).sort();

  it('one T2_ALBEDOS row per PNG, and each mean is the PNG\'s own', () => {
    expect(files).toEqual(Object.keys(T2_ALBEDOS).sort());
    for (const id of files) {
      const png = PNG.sync.read(readFileSync(root(`assets/textures/t2/${id}.png`)));
      expect([png.width, png.height], id).toEqual([1024, 1024]);
      const n = png.width * png.height;
      const sum = [0, 0, 0];
      let minA = 255;
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 3; c++) sum[c] = (sum[c] as number) + (png.data[i * 4 + c] as number);
        minA = Math.min(minA, png.data[i * 4 + 3] as number);
      }
      const mean = T2_ALBEDOS[id as keyof typeof T2_ALBEDOS].mean;
      for (let c = 0; c < 3; c++) expect(Math.abs((sum[c] as number) / n - (mean[c] as number)), `${id} channel ${c}`).toBeLessThan(0.15);
      expect(minA, `${id} alpha floor`).toBeGreaterThanOrEqual(T2_HEIGHT_FLOOR);
    }
  });

  it('the encoder writes the floor the shader decodes', () => {
    const py = readFileSync(root('tools/textures/encode_cc0_tiles.py'), 'utf8');
    expect(/^HEIGHT_FLOOR = (\d+)$/m.exec(py)?.[1]).toBe(String(T2_HEIGHT_FLOOR));
  });

  it('the app swaps only known images to known CC0 rows', () => {
    for (const [from, to] of Object.entries(T2_SWAPS)) {
      expect(Object.keys(GROUND_ALBEDOS), from).toContain(from);
      expect(Object.keys(T2_ALBEDOS), to).toContain(to);
    }
    expect(Object.keys(T2_ALBEDOS)).toContain(T2_SOIL);
    // Round 3: the mottle tile is the render side's, and the app's green soil bias is the render side's constant.
    expect(T2_MOTTLE_TILE).toBe(T2_MOTTLE);
    expect(Object.keys(T2_ALBEDOS)).toContain(T2_MOTTLE_TILE);
    expect(T2_GREEN_SOIL_BIAS).toBe(RENDER_GREEN_BIAS);
    // The open-ground images are never swapped (the lead: keep the ripples).
    expect(Object.keys(T2_SWAPS)).not.toContain('desert_sand_tile');
    expect(Object.keys(T2_SWAPS)).not.toContain('green_basin_tile');
  });
});
