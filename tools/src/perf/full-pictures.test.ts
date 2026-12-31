import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page, Route } from 'playwright';
import { describe, expect, it } from 'vitest';
import { HALF_GLOB, assertShotFull, fullFileFor, meshRequest, serveFullPictures } from './full-pictures';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const at = (rel: string): string => `http://localhost:5190/${rel}`;

describe('a capture that stands in for the Garage is shot from the full pictures (GH-3179)', () => {
  it.each(['vehicles/mbt_lavi.glb', 'inf_squad.glb', 'civilians/farm_worker.glb'])('answers a half-size request for %s with the full file', async (rel) => {
    let handler: ((route: Route) => Promise<void>) | undefined;
    let glob: unknown;
    const page = {
      route: async (g: unknown, h: (route: Route) => Promise<void>) => {
        glob = g;
        handler = h;
      },
    } as unknown as Pick<Page, 'route'>;
    const served = await serveFullPictures(page, ROOT);
    let body: Buffer | undefined;
    await handler!({
      request: () => ({ url: () => at(`meshes-half/${rel}`) }),
      fulfill: async (r: { body: Buffer }) => {
        body = r.body;
      },
    } as unknown as Route);
    expect(glob).toBe(HALF_GLOB);
    const full = readFileSync(path.join(ROOT, 'assets/meshes', rel));
    const half = readFileSync(path.join(ROOT, 'assets/meshes-half', rel));
    expect(half.length).toBeLessThan(full.length);
    expect(body!.equals(full)).toBe(true);
    expect(served).toEqual([rel]);
  });

  it('keeps the query off the file name and refuses any other request', () => {
    expect(fullFileFor(at('meshes-half/inf_squad.glb?t=1'), ROOT)).toBe(path.join(ROOT, 'assets/meshes/inf_squad.glb'));
    expect(() => fullFileFor(at('meshes/inf_squad.glb'), ROOT)).toThrow(/not a half-size/);
  });

  it('reads which mesh a request is for, from either set', () => {
    expect(meshRequest(at('meshes-half/civilians/farm_worker.glb?t=1'))).toEqual({ file: 'civilians/farm_worker.glb', half: true });
    expect(meshRequest(at('meshes/buildings/house.glb'))).toEqual({ file: 'buildings/house.glb', half: false });
    expect(meshRequest(at('meshes/manifest.json'))).toBeNull();
    expect(meshRequest(at('textures/desert_sand_tile.jpg'))).toBeNull();
  });

  it.each([
    ['mbt_lavi', 'vehicles/mbt_lavi.glb'],
    ['inf_squad', 'inf_squad.glb'],
    ['civilians', 'civilians/farm_worker.glb'],
  ])('refuses %s shot without its full file', (id, file) => {
    expect(() => assertShotFull(id, [])).toThrow(/without a full-size file/);
    expect(() => assertShotFull(id, ['technical.glb'])).toThrow(/without a full-size file/);
    expect(() => assertShotFull(id, [file])).not.toThrow();
  });

  it('lets a type with no model pass', () => {
    expect(() => assertShotFull('mbt_nobody', [])).not.toThrow();
  });
});
