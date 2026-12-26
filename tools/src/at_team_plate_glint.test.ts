/**
 * GH-2955 (24 Dec 2026): the Anti-Tank Team's garage plate carries no white rod.
 *
 * The Spike's launch tube was part of the `weapon` mesh, which the renderer shades as gunmetal and gives the sun-glint
 * lobe (`sun-glint.ts`: gain 2 on a sun of 2.0 to 2.6, so 4 to 5 scene-linear along every normal within 10 degrees of
 * the half-vector). On 1.2 m of straight tube that is a rod of pure white with a bloom halo, in the game and nowhere
 * in a Blender still. The tube is now the `launcher` role (`gear`: painted, no glint).
 *
 * The limit. The bloom threshold is 1.0 scene-linear, which ACES at exposure 1.0 writes at about sRGB 230; a lit painted
 * or cloth surface and the lit ground sit under it, and a glint sits at 250 and over. Read on the shipped plates of four
 * other teams (the Rifle Squad, the Mortar Team, the Sniper Team, the Combat Engineers): no channel of any pixel is over
 * 218, and the highest LOWEST channel of a pixel is under 190 (the ground is warm sand). The plate shot on 62557a483
 * (the tube in `weapon`) has 220 pixels with every channel at 225 or over, the brightest at 249. So: no pixel of the plate with every channel at `NEAR_WHITE` or over.
 *
 * It reads the plate on disk, so it says what the plate shows, not what the mesh would draw: `art-freshness.test.ts`
 * is what ties the plate to the GLB's bytes.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

const PLATES = fileURLToPath(new URL('../../assets/ui/plates/units/', import.meta.url));
const NEAR_WHITE = 225;
/** The plates of four other teams, read beside the Anti-Tank Team's: each is its own row. */
const OTHER_PLATES = ['inf_squad', 'mortar_team', 'sniper_team', 'demo_squad'] as const;

/** How many pixels have every channel at `limit` or over, and the brightest such lowest channel. */
function nearWhite(data: Uint8Array, limit: number): { pixels: number; brightest: number } {
  let pixels = 0, brightest = 0;
  for (let i = 0; i < data.length; i += 4) {
    const low = Math.min(data[i], data[i + 1], data[i + 2]);
    if (low > brightest) brightest = low;
    if (low >= limit) pixels++;
  }
  return { pixels, brightest };
}

function plate(id: string): { data: Uint8Array; width: number; height: number } {
  const manifest = JSON.parse(readFileSync(`${PLATES}manifest.json`, 'utf8')) as { plates: Record<string, { file: string; width: number; height: number }> };
  const row = manifest.plates[id];
  const img = jpeg.decode(readFileSync(`${PLATES}${row.file}`), { useTArray: true });
  expect([img.width, img.height], `${id}: the plate is the size its manifest row says`).toEqual([row.width, row.height]);
  return img;
}

describe('the Anti-Tank Team\'s plate carries no white rod (GH-2955)', () => {
  it(`at_team: no pixel with every channel at ${NEAR_WHITE} or over`, () => {
    const r = nearWhite(plate('at_team').data, NEAR_WHITE);
    expect(r.pixels, `${r.pixels} near-white pixels, the brightest ${r.brightest}`).toBe(0);
  });

  it('the reading can fail: a rod painted onto the plate is counted', () => {
    const img = plate('at_team');
    const rod = Uint8Array.from(img.data);
    // a white bar 300 px long and 3 px tall across the middle of the plate
    for (let y = 600; y < 603; y++) for (let x = 700; x < 1000; x++) rod.set([254, 254, 254], (y * img.width + x) * 4);
    expect(nearWhite(rod, NEAR_WHITE).pixels).toBeGreaterThanOrEqual(900);
  });

  // Four other plates read under the limit. One row a plate: read in one loop inside one test, the first red plate hid every
  // plate after it (25 Dec 2026: the Mortar Team's one pixel hid the Sniper Team's five).
  for (const id of OTHER_PLATES) {
    it(`${id}: a lit plate with no pixel at ${NEAR_WHITE} or over`, () => {
      const r = nearWhite(plate(id).data, NEAR_WHITE);
      expect(r.pixels, `${id}: ${r.pixels} near-white pixels, the brightest ${r.brightest}`).toBe(0);
      expect(r.brightest, `${id}: a lit plate, not a dark one`).toBeGreaterThan(140);
    });
  }
});
