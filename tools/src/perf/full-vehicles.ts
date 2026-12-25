/**
 * GH-3179: a mission fetches `meshes-half/vehicles/<id>.glb`, its pictures at half size. A capture tool whose output stands in
 * for the Garage, which draws the full ones, answers that request with the full file. Without this the next Garage plate would be
 * photographed from half pictures while the manifest recorded the full file's hash, which no freshness test can see.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';

export const HALF_VEHICLE_GLOB = '**/meshes-half/vehicles/*.glb*';

/** The full file behind a half-size request. */
export function fullFileFor(url: string, repoRoot: string): string {
  const name = /\/meshes-half\/vehicles\/([^/?]+\.glb)(?:\?|$)/.exec(url)?.[1];
  if (name === undefined) throw new Error(`not a half-size vehicle request: ${url}`);
  return path.join(repoRoot, 'assets/meshes/vehicles', name);
}

/** Answers every half-size request of `page` with the full file; returns the ids answered so far (it grows as they load). */
export async function serveFullVehicles(page: Pick<Page, 'route'>, repoRoot: string): Promise<readonly string[]> {
  const served: string[] = [];
  await page.route(HALF_VEHICLE_GLOB, async (route) => {
    const file = fullFileFor(route.request().url(), repoRoot);
    served.push(path.basename(file, '.glb'));
    await route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: fs.readFileSync(file) });
  });
  return served;
}

/** Throws for a vehicle photographed without its full file having been served: a figure team has no half set. */
export function assertShotFull(id: string, served: readonly string[], repoRoot: string): void {
  if (!fs.existsSync(path.join(repoRoot, 'assets/meshes/vehicles', `${id}.glb`))) return;
  if (!served.includes(id)) throw new Error(`${id}: photographed without the full-size file being served (GH-3179)`);
}
