/**
 * GH-3187: a picture of a map's cut rock WITHOUT A BROWSER, for shaping the blocks before the one browser run a check gets.
 *
 *   LAND_CLIFF_PREVIEW=tel_marum_2:20,28,48,44 LAND_CLIFF_PREVIEW_OUT=/abs/path.ppm \
 *     node_modules/.bin/vitest run tools/src/perf/land-cliff-preview.test.ts --disable-console-intercept
 *       [LAND_CLIFF_PREVIEW_ZOOM=2] [LAND_CLIFF_PREVIEW_LAND=today] [LAND_CLIFF_PREVIEW_CLIFFS=worn] [LAND_CLIFF_PREVIEW_SHADE=vertex]
 *
 * A TOOL IN A TEST FILE, skipped unless `LAND_CLIFF_PREVIEW` is set (`land-census.test.ts` says why). It asserts nothing.
 * It builds the ground mesh the renderer builds (`buildGroundTiled`), and draws the triangles of the tiles `x0,y0` to
 * `x1,y1` with a z-buffer, in the game's own dimetric view (2:1, 10 px a level at zoom 1), each triangle in its vertex
 * colour under one sun and a flat sky.
 *
 * `LAND_CLIFF_PREVIEW_CLIFFS` is the value of `land.cliffs` the map is cut with (`blocks` when absent). `LAND_CLIFF_PREVIEW_SHADE=vertex`
 * lights each corner of a triangle with the normal the mesh carries there and blends across it, as the game's light does
 * (GH-3389: a worn bank's brow is a curve only in its normals); absent, each triangle is lit flat by its own plane.
 *
 * WHAT IT IS NOT. No ground image, no grain, no shadow, no ambient occlusion, no plants, no units, no tone mapping: the
 * shapes and their light and shade, nothing of the surface. It is a way to see whether a rule reads as posts or as one rib
 * before a browser is spent on it, never a picture for the lead and never a measurement.
 */
import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '../../../packages/render/src/three/ThreeRenderer';
import { buildGroundTiled, crownMask, liftCrowns, type TerrainInput } from '../../../packages/render/src/three/terrain';
import { landTonesFor } from '../../../packages/app/src/renderer-options';

const ASKED = process.env.LAND_CLIFF_PREVIEW;
const OUT = process.env.LAND_CLIFF_PREVIEW_OUT;
const ZOOM = Number(process.env.LAND_CLIFF_PREVIEW_ZOOM ?? '2');
const TODAY = process.env.LAND_CLIFF_PREVIEW_LAND === 'today';
const CLIFFS = process.env.LAND_CLIFF_PREVIEW_CLIFFS ?? 'blocks';
const SHADE_VERTEX = process.env.LAND_CLIFF_PREVIEW_SHADE === 'vertex';
/** The day sun, as `lighting.ts` has it (restated: this file must not import three). */
const SUN = [-0.406, 0.819, 0.406] as const;
const AMBIENT = 0.38;
/** Screen pixels a tile and a world unit of height take at zoom 1 (`project.ts`: 64 by 32, 10 px a level of 0.255155). */
const HALF_W = 32;
const HALF_H = 16;
const UP = 10 / 0.255155;

describe.skipIf(ASKED === undefined || OUT === undefined)('GH-3187 cut rock, previewed without a browser', () => {
  it('draws the asked tiles', () => {
    const [id, box] = (ASKED as string).split(':') as [string, string];
    const [x0, y0, x1, y1] = box.split(',').map(Number) as [number, number, number, number];
    const json = maps[id as MapId] as MapJson & { land?: Record<string, string> };
    const parsed = parseMap(TODAY ? ({ ...json, land: undefined } as MapJson) : ({ ...json, land: { ...(json.land ?? {}), cliffs: CLIFFS } } as MapJson));
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const typeIdx = new Map<string, number>();
    for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
    for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
    const tones = landTonesFor(parsed, 'high');
    const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
    const bg = paletteColor('shadow.1');
    const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, bg, crown, false);
    const input = built.composed.input as TerrainInput;
    const g = buildGroundTiled(input, tones, bg);
    const P = g.mesh.positions;
    const C = g.mesh.colors;
    const I = g.mesh.indices;
    const N = g.mesh.normals;

    const sx = (x: number, z: number): number => (x - z) * HALF_W * ZOOM;
    const sy = (x: number, z: number, h: number): number => (x + z) * HALF_H * ZOOM - h * UP * ZOOM;
    // The picture's box: the asked tiles' corners on the ground, and room above for six levels.
    const xs = [sx(x0, y0), sx(x1 + 1, y0), sx(x0, y1 + 1), sx(x1 + 1, y1 + 1)];
    const ys = [sy(x0, y0, 0), sy(x1 + 1, y0, 0), sy(x0, y1 + 1, 0), sy(x1 + 1, y1 + 1, 0)];
    const left = Math.floor(Math.min(...xs));
    const top = Math.floor(Math.min(...ys) - 10 * UP * 0.255155 * ZOOM);
    const W = Math.ceil(Math.max(...xs)) - left;
    const H = Math.ceil(Math.max(...ys)) - top;
    const rgb = new Uint8Array(W * H * 3).fill(24);
    const depth = new Float32Array(W * H).fill(-Infinity);
    const toByte = (v: number): number => Math.max(0, Math.min(255, Math.round(255 * Math.pow(Math.max(0, v), 1 / 2.2))));
    const lin = (v: number): number => Math.pow(v, 2.2);
    let drawn = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = y * input.width + x;
        for (let k = g.indexStart[t] as number; k < (g.indexStart[t + 1] as number); k += 3) {
          const a = I[k] as number;
          const b = I[k + 1] as number;
          const c = I[k + 2] as number;
          const ax = P[a * 3] as number, ah = P[a * 3 + 1] as number, az = P[a * 3 + 2] as number;
          const bx = P[b * 3] as number, bh = P[b * 3 + 1] as number, bz = P[b * 3 + 2] as number;
          const cx = P[c * 3] as number, ch = P[c * 3 + 1] as number, cz = P[c * 3 + 2] as number;
          // The face's own normal, turned up or towards the camera.
          let nx = (bh - ah) * (cz - az) - (bz - az) * (ch - ah);
          let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
          let nz = (bx - ax) * (ch - ah) - (bh - ah) * (cx - ax);
          const nl = Math.hypot(nx, ny, nz);
          if (nl < 1e-12) continue;
          nx /= nl; ny /= nl; nz /= nl;
          if (ny < -1e-6 || (Math.abs(ny) <= 1e-6 && nx + nz < 0)) { nx = -nx; ny = -ny; nz = -nz; }
          const light = AMBIENT + (1 - AMBIENT) * Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / Math.hypot(...SUN);
          // Each corner's own light, from the normal the mesh carries there.
          const own = (of: ArrayLike<number>, v: number): number =>
            AMBIENT + ((1 - AMBIENT) * Math.max(0, (of[v * 3] as number) * SUN[0] + (of[v * 3 + 1] as number) * SUN[1] + (of[v * 3 + 2] as number) * SUN[2])) / Math.hypot(...SUN);
          const lights = SHADE_VERTEX && N !== undefined ? [own(N, a), own(N, b), own(N, c)] : [light, light, light];
          const base = [lin(C[a * 3] as number), lin(C[a * 3 + 1] as number), lin(C[a * 3 + 2] as number)];
          const px = [sx(ax, az) - left, sx(bx, bz) - left, sx(cx, cz) - left];
          const py = [sy(ax, az, ah) - top, sy(bx, bz, bh) - top, sy(cx, cz, ch) - top];
          const pd = [ax + az + ah * 2, bx + bz + bh * 2, cx + cz + ch * 2];
          const den = ((py[1] as number) - (py[2] as number)) * ((px[0] as number) - (px[2] as number)) + ((px[2] as number) - (px[1] as number)) * ((py[0] as number) - (py[2] as number));
          if (Math.abs(den) < 1e-9) continue;
          const minX = Math.max(0, Math.floor(Math.min(...px)));
          const maxX = Math.min(W - 1, Math.ceil(Math.max(...px)));
          const minY = Math.max(0, Math.floor(Math.min(...py)));
          const maxY = Math.min(H - 1, Math.ceil(Math.max(...py)));
          for (let v = minY; v <= maxY; v++) {
            for (let u = minX; u <= maxX; u++) {
              const w0 = (((py[1] as number) - (py[2] as number)) * (u + 0.5 - (px[2] as number)) + ((px[2] as number) - (px[1] as number)) * (v + 0.5 - (py[2] as number))) / den;
              const w1 = (((py[2] as number) - (py[0] as number)) * (u + 0.5 - (px[2] as number)) + ((px[0] as number) - (px[2] as number)) * (v + 0.5 - (py[2] as number))) / den;
              const w2 = 1 - w0 - w1;
              if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
              const d = w0 * (pd[0] as number) + w1 * (pd[1] as number) + w2 * (pd[2] as number);
              const at = v * W + u;
              if (d <= (depth[at] as number)) continue;
              depth[at] = d;
              const l = w0 * (lights[0] as number) + w1 * (lights[1] as number) + w2 * (lights[2] as number);
              rgb[at * 3] = toByte((base[0] as number) * l);
              rgb[at * 3 + 1] = toByte((base[1] as number) * l);
              rgb[at * 3 + 2] = toByte((base[2] as number) * l);
            }
          }
          drawn++;
        }
      }
    }
    writeFileSync(OUT as string, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`, 'ascii'), Buffer.from(rgb.buffer)]));
    console.log(`${id} tiles ${x0},${y0} to ${x1},${y1}: ${drawn} triangles drawn, ${W}x${H} px at zoom ${ZOOM}, ${TODAY ? "today's rock" : 'cut rock'} -> ${OUT}`);
  });
});
