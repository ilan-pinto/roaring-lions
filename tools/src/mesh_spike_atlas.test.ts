// GH-1847: at_team's Spike keeps its bake. The Meshy remesh is lost, so the importer recovers the Spike from the shipped
// GLB (`import_meshy_kdf_team._recovered_spike`), its colour the right half of the 2048 x 1024 figure+Spike atlas. The
// first rebuild shipped that half ALL ZERO (a copy of a generated Blender image regenerates it, black) and nothing read
// the texture: the Spike drew black in the garage. Pinned on the colour the shipped half had before the rebuild
// (65526e65d: mean sRGB 58.3, 50.2, 27.1 of 255; the rebuild reads 58.4, 50.2, 27.2, one JPEG generation later).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../art/meshes/at_team.glb');
const SPIKE_MEAN = [58.3, 50.2, 27.1] as const;
const MEAN_TOL = 2;

describe("at_team's atlas carries the Spike's own bake (GH-1847)", () => {
  it('the right half is the Spike olive, not black, and it varies like a bake', async () => {
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(FILE);
    const textures = doc.getRoot().listTextures();
    expect(textures.length).toBe(1);
    const img = jpeg.decode(textures[0].getImage()!, { useTArray: true, formatAsRGBA: true });
    expect([img.width, img.height]).toEqual([2048, 1024]);
    const sum = [0, 0, 0];
    const sq = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = img.width / 2; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        for (let c = 0; c < 3; c++) {
          sum[c] += img.data[i + c];
          sq[c] += img.data[i + c] ** 2;
        }
        n++;
      }
    }
    const mean = sum.map((s) => s / n);
    const sd = sq.map((s, c) => Math.sqrt(s / n - mean[c] ** 2));
    for (let c = 0; c < 3; c++) expect(Math.abs(mean[c] - SPIKE_MEAN[c]), `channel ${c} mean ${mean[c].toFixed(1)}`).toBeLessThanOrEqual(MEAN_TOL);
    // a flat fill (black, or any one colour) has no spread; the bake does
    for (let c = 0; c < 3; c++) expect(sd[c], `channel ${c} spread`).toBeGreaterThan(5);
  });
});
