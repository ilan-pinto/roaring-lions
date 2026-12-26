/**
 * GH-3179: a mission fetches `meshes-half/<path>`, a unit's pictures at half size. A capture tool whose output stands in
 * for the Garage, which draws the full ones, answers that request with the full file. Without this the next Garage plate would be
 * photographed from half pictures while the manifest recorded the full file's hash, which no freshness test can see.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { RIGGED_UNIT_MESHES, VEHICLE_UNIT_MESHES } from '../../../packages/app/src/mesh-catalogue';

export const HALF_GLOB = '**/meshes-half/**/*.glb*';

/** Which mesh a request asks for, as a path under `assets/meshes/`, and whether from the half set; null for anything else. */
export function meshRequest(url: string): { file: string; half: boolean } | null {
  const m = /\/meshes(-half)?\/([^?]+\.glb)(?:\?|$)/.exec(url);
  return m ? { file: m[2] as string, half: m[1] !== undefined } : null;
}

/** The full file behind a half-size request. */
export function fullFileFor(url: string, repoRoot: string): string {
  const asked = meshRequest(url);
  if (!asked?.half) throw new Error(`not a half-size mesh request: ${url}`);
  return path.join(repoRoot, 'assets/meshes', asked.file);
}

/** Answers every half-size request of `page` with the full file; returns the paths answered so far (it grows as they load). */
export async function serveFullPictures(page: Pick<Page, 'route'>, repoRoot: string): Promise<readonly string[]> {
  const served: string[] = [];
  await page.route(HALF_GLOB, async (route) => {
    const file = fullFileFor(route.request().url(), repoRoot);
    served.push(meshRequest(route.request().url())!.file);
    await route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: fs.readFileSync(file) });
  });
  return served;
}

/** Throws for a unit photographed without any of its files having been served full. A type with no model has nothing to serve. */
export function assertShotFull(id: string, served: readonly string[]): void {
  const vehicle = VEHICLE_UNIT_MESHES[id];
  const files = vehicle !== undefined ? [vehicle] : (RIGGED_UNIT_MESHES[id]?.files ?? []);
  if (files.length > 0 && !files.some((file) => served.includes(file))) {
    throw new Error(`${id}: photographed without a full-size file being served (GH-3179)`);
  }
}
