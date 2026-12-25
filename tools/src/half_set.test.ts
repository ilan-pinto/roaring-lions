// GH-3179: the vehicles' half-size set, `assets/meshes-half/`, which a mission loads. What `encode:meshes -- --check`
// cannot see is what is IN a copy, so this reads them: colour and normal pictures half each way, the metal-roughness
// picture and every other buffer untouched, and one copy for every vehicle.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HALF_RECIPE, halfState, type HalfManifest } from './meshes/half-set';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const ASSETS = path.join(REPO, 'assets');
const vehicles = readdirSync(path.join(REPO, 'art', 'meshes', 'vehicles'))
  .filter((f) => f.endsWith('.glb'))
  .sort();

interface Glb {
  json: {
    images?: { name?: string; bufferView: number }[];
    bufferViews: { byteOffset?: number; byteLength: number }[];
    [key: string]: unknown;
  };
  view: (i: number) => Buffer;
}

function readGlb(file: string): Glb {
  const bytes = readFileSync(file);
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as Glb['json'];
  const bin = 28 + jsonLength;
  return {
    json,
    view: (i) => {
      const v = json.bufferViews[i]!;
      return bytes.subarray(bin + (v.byteOffset ?? 0), bin + (v.byteOffset ?? 0) + v.byteLength);
    },
  };
}

/** Width and height off a PNG's IHDR or a JPEG's frame header. */
function sizeOf(picture: Buffer): [number, number] {
  if (picture.readUInt32BE(0) === 0x89504e47) return [picture.readUInt32BE(16), picture.readUInt32BE(20)];
  for (let at = 2; at < picture.length; at += 2 + picture.readUInt16BE(at + 2)) {
    const marker = picture[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) return [picture.readUInt16BE(at + 7), picture.readUInt16BE(at + 5)];
  }
  throw new Error('a JPEG with no frame header');
}

describe("the vehicles' half-size set", () => {
  it('has a copy for every vehicle and nothing else', () => {
    expect(vehicles.length).toBeGreaterThan(20);
    expect(readdirSync(path.join(ASSETS, 'meshes-half', 'vehicles')).sort()).toEqual(vehicles);
  });

  it('is current with the committed tree', () => {
    const manifest = JSON.parse(readFileSync(path.join(ASSETS, 'meshes', 'manifest.json'), 'utf8')) as { half?: HalfManifest };
    expect(halfState(ASSETS, vehicles.map((f) => `vehicles/${f}`), manifest.half)).toEqual({ stale: [], orphans: [] });
  });

  it.each(vehicles)('%s: colour and normal pictures at half size each way, everything else byte for byte', (name) => {
    const full = readGlb(path.join(ASSETS, 'meshes', 'vehicles', name));
    const half = readGlb(path.join(ASSETS, 'meshes-half', 'vehicles', name));
    const images = full.json.images ?? [];
    const halved = new Set<number>();
    for (const image of images) {
      if (image.name?.includes('metallic_roughness')) continue;
      expect(image.name, 'a picture this set has a rule for').toMatch(/base_color|normal/);
      halved.add(image.bufferView);
      const [w, h] = sizeOf(full.view(image.bufferView));
      expect(sizeOf(half.view(image.bufferView)), `${image.name} of ${w}x${h}`).toEqual([w / 2, h / 2]);
    }
    expect(half.json.bufferViews.length).toBe(full.json.bufferViews.length);
    full.json.bufferViews.forEach((_, i) => {
      if (!halved.has(i)) expect(half.view(i).equals(full.view(i)), `buffer view ${i}`).toBe(true);
    });
    // The nodes, materials, extras and accessors: the JSON apart from where the buffers sit and how long they are.
    const rest = ({ json }: Glb): object => ({ ...json, buffers: undefined, bufferViews: undefined });
    expect(rest(half)).toEqual(rest(full));
  });
});

describe('halfState', () => {
  const made: string[] = [];
  afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
  const rels = ['vehicles/a.glb', 'at_team.glb'];
  const good: HalfManifest = { recipe: HALF_RECIPE, files: { 'vehicles/a.glb': { from: sha('full'), sha: sha('half') } } };

  function tree(files: Record<string, string>): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'half-set-'));
    made.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  }
  const both = { 'meshes/vehicles/a.glb': 'full', 'meshes-half/vehicles/a.glb': 'half' };

  it('passes a copy cut from this file by this recipe, and asks nothing of a mesh that is not a vehicle', () => {
    expect(halfState(tree(both), rels, good)).toEqual({ stale: [], orphans: [] });
  });
  it.each([
    ['the vehicle changed', { ...both, 'meshes/vehicles/a.glb': 'repainted' }, good],
    ['the copy was replaced', { ...both, 'meshes-half/vehicles/a.glb': 'full' }, good],
    ['the copy is gone', { 'meshes/vehicles/a.glb': 'full' }, good],
    ['the recipe moved on', both, { ...good, recipe: 'an older filter' }],
    ['nothing was ever recorded', both, undefined],
  ] as const)('calls it stale when %s', (_why, files, manifest) => {
    expect(halfState(tree(files), rels, manifest).stale).toEqual(['vehicles/a.glb']);
  });
  it('names a copy with no vehicle behind it', () => {
    expect(halfState(tree({ ...both, 'meshes-half/vehicles/gone.glb': 'x' }), rels, good).orphans).toEqual(['vehicles/gone.glb']);
  });
});
