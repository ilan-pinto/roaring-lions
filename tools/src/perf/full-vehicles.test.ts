import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page, Route } from 'playwright';
import { describe, expect, it } from 'vitest';
import { HALF_VEHICLE_GLOB, assertShotFull, fullFileFor, serveFullVehicles } from './full-vehicles';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const URL_HALF = 'http://localhost:5190/meshes-half/vehicles/mbt_lavi.glb';

describe('a capture that stands in for the Garage is shot from the full pictures (GH-3179)', () => {
  it('answers a half-size request with the full file', async () => {
    let handler: ((route: Route) => Promise<void>) | undefined;
    let glob: unknown;
    const page = {
      route: async (g: unknown, h: (route: Route) => Promise<void>) => {
        glob = g;
        handler = h;
      },
    } as unknown as Pick<Page, 'route'>;
    const served = await serveFullVehicles(page, ROOT);
    let body: Buffer | undefined;
    await handler!({
      request: () => ({ url: () => URL_HALF }),
      fulfill: async (r: { body: Buffer }) => {
        body = r.body;
      },
    } as unknown as Route);
    expect(glob).toBe(HALF_VEHICLE_GLOB);
    const full = readFileSync(path.join(ROOT, 'assets/meshes/vehicles/mbt_lavi.glb'));
    const half = readFileSync(path.join(ROOT, 'assets/meshes-half/vehicles/mbt_lavi.glb'));
    expect(half.length).toBeLessThan(full.length);
    expect(body!.equals(full)).toBe(true);
    expect(served).toEqual(['mbt_lavi']);
  });

  it('keeps the query off the file name and refuses any other request', () => {
    expect(fullFileFor(`${URL_HALF}?t=1`, ROOT)).toBe(path.join(ROOT, 'assets/meshes/vehicles/mbt_lavi.glb'));
    expect(() => fullFileFor('http://localhost:5190/meshes/vehicles/mbt_lavi.glb', ROOT)).toThrow(/not a half-size/);
  });

  it('refuses a vehicle shot without its full file, and lets a figure team pass', () => {
    expect(() => assertShotFull('mbt_lavi', [], ROOT)).toThrow(/without the full-size file/);
    expect(() => assertShotFull('mbt_lavi', ['mbt_lavi'], ROOT)).not.toThrow();
    expect(() => assertShotFull('inf_squad', [], ROOT)).not.toThrow();
  });
});
