// GH-3167, case 2: does the shortest build time cover the longest picture? Read from the shipped files.
//
// A build-menu unit's pictures go to the graphics card one step a frame while it is being built (`stepOrderedUnits` in
// `packages/render/src/three/ThreeRenderer.ts`): an allocation, then one step for each 512-texel tile. This spec counts the steps from
// the GLBs on disk and the frames from `build_time_s`, at speed 2x and 30 frames a second. That is a chosen floor, not the least there can
// be: below about 21 frames a second at 2x the tightest unit is ready before its pictures and stalls as it did before. The tile size and
// the pace are literals here on purpose. A red here in play is a vehicle that drives out in a frame of 47 to 72 ms.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES, VEHICLE_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TILE = 512;
/** Frames in one second of build time: 30 a second, at game speed 2. */
const FRAMES_PER_BUILD_SECOND = 30 / 2;
/** The last piece seen, the programs compiled, the figure parked, the figure moving. */
const FIGURE_FRAMES = 4;

/** GH-3173: the metal-roughness picture that is one value all over. The loader makes it two numbers, so it is never sent. A literal. */
const NEVER_SENT = 'cd577d751fc611805c478729a0d9f35759760204a6348f253c28b82c530dc7c0';

/** Width and height of an encoded PNG, WebP or JPEG. */
function sizeOf(b: Buffer): [number, number] {
  if (b.toString('latin1', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 4) === 'RIFF') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') return [(b.readUInt32LE(21) & 0x3fff) + 1, ((b.readUInt32LE(21) >>> 14) & 0x3fff) + 1];
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) {
      if ([0xc0, 0xc1, 0xc2].includes(b[i + 1])) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    }
  }
  throw new Error('a picture that is neither PNG, WebP nor JPEG');
}

/** The queue steps of every picture in a GLB. One tile or less is not queued. */
function stepsOf(file: string): number {
  const glb = readFileSync(path.join(ROOT, 'assets', 'meshes', file));
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as {
    images?: { bufferView: number }[];
    bufferViews: { byteOffset?: number; byteLength: number }[];
  };
  const bin = glb.subarray(20 + jsonLength + 8);
  let steps = 0;
  for (const image of json.images ?? []) {
    const view = json.bufferViews[image.bufferView];
    const bytes = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    if (createHash('sha256').update(bytes).digest('hex') === NEVER_SENT) continue;
    const [w, h] = sizeOf(bytes);
    if (w * h > TILE * TILE) steps += 1 + Math.ceil(w / TILE) * Math.ceil(h / TILE);
  }
  return steps;
}

interface Ordered {
  readonly id: string;
  readonly steps: number;
  readonly frames: number;
}

/** Every KDF unit with a build time and a mesh: what a build menu can order, whether or not a mission holds it cold. */
function ordered(): Ordered[] {
  const out: Ordered[] = [];
  const dir = path.join(ROOT, 'data', 'units');
  for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.json'))) {
    const u = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { id?: string; faction?: string; cost?: { build_time_s?: number } };
    const seconds = u.cost?.build_time_s;
    if (u.id === undefined || u.faction !== 'kdf' || seconds === undefined) continue;
    const file = VEHICLE_UNIT_MESHES[u.id] ?? (u.id in RIGGED_UNIT_MESHES ? `${u.id}.glb` : undefined);
    if (file === undefined || !existsSync(path.join(ROOT, 'assets', 'meshes', file))) continue;
    out.push({ id: u.id, steps: stepsOf(file), frames: seconds * FRAMES_PER_BUILD_SECOND });
  }
  return out.sort((a, b) => a.frames - b.frames || (a.id < b.id ? -1 : 1));
}

const UNITS = ordered();
const longest = Math.max(...UNITS.map((u) => u.steps));

describe('an ordered unit\'s pictures against its build time', () => {
  it('reads the shipped roster: the shortest builds, and the longest pictures', () => {
    expect(UNITS.length).toBeGreaterThanOrEqual(28);
    expect(UNITS.slice(0, 3)).toEqual([
      { id: 'ugv_recon_dog', steps: 17, frames: 150 },
      { id: 'jeep_shoded', steps: 17, frames: 180 },
      { id: 'recon_drone', steps: 34, frames: 180 },
    ]);
    expect(UNITS.filter((u) => u.steps === longest).map((u) => u.id)).toEqual(['scout_shachaf', 'veh_ambulance']);
    expect(longest).toBe(45);
  });

  it('every one is on the card, its first draw ready, before it is built', () => {
    expect(UNITS.filter((u) => u.steps + FIGURE_FRAMES > u.frames)).toEqual([]);
  });

  // No shipped mission has more than two production lines (the camp's and a forward camp's), and an upload under way is not broken off:
  // the worst case is the longest picture in the game starting on the other line one frame before this order.
  it('also when the longest picture in the game is ahead of it, from a second camp', () => {
    expect(UNITS.filter((u) => longest + FIGURE_FRAMES + u.steps + FIGURE_FRAMES > u.frames)).toEqual([]);
  });

  it('no structure shortens a build (`production.build_time_mult`): the frames above are the whole build time', () => {
    const structures = readFileSync(path.join(ROOT, 'data', 'structures.json'), 'utf8');
    expect(structures).toContain('"production"');
    expect(structures).not.toContain('build_time_mult');
  });
});
