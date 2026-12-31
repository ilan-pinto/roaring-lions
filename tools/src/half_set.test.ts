// GH-3179: the units' half-size set, `assets/meshes-half/` (vehicles, foot teams, civilians, the wounded), which a mission
// loads. What `encode:meshes -- --check` cannot see is what is IN a copy, so this reads them: every picture but the
// metal-roughness one half each way, every other buffer untouched, and one copy for every unit mesh.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { HALF_RECIPE, halfState, type HalfManifest } from './meshes/half-set';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const ASSETS = path.join(REPO, 'assets');
/** Every unit mesh, by folder: foot teams at the root, civilians and vehicles in their own. Buildings, decor, props,
 *  the backdrop and the effects have folders of their own and no copy. */
const glbsIn = (root: string, folder: string): string[] =>
  readdirSync(path.join(root, folder))
    .filter((f) => f.endsWith('.glb'))
    .map((f) => (folder ? `${folder}/${f}` : f));
const unitsUnder = (root: string): string[] => ['', 'civilians', 'vehicles'].flatMap((folder) => glbsIn(root, folder)).sort();
const units = unitsUnder(path.join(REPO, 'art', 'meshes'));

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

describe("the units' half-size set", () => {
  it('has a copy for every unit mesh and nothing else', () => {
    expect(units.filter((u) => u.startsWith('vehicles/')).length).toBeGreaterThan(20);
    expect(units.filter((u) => u.startsWith('civilians/')).length).toBeGreaterThan(3);
    expect(units.filter((u) => !u.includes('/')).length).toBeGreaterThan(25);
    const half = path.join(ASSETS, 'meshes-half');
    expect(unitsUnder(half)).toEqual(units);
    expect(readdirSync(half).filter((f) => !f.endsWith('.glb')).sort()).toEqual(['civilians', 'vehicles']);
  });

  it('is current with the committed tree', () => {
    const manifest = JSON.parse(readFileSync(path.join(ASSETS, 'meshes', 'manifest.json'), 'utf8')) as { half?: HalfManifest };
    expect(halfState(ASSETS, units, manifest.half)).toEqual({ stale: [], orphans: [] });
  });

  it.each(units)('%s: every picture but metal-roughness at half size each way, everything else byte for byte', (name) => {
    const full = readGlb(path.join(ASSETS, 'meshes', name));
    const half = readGlb(path.join(ASSETS, 'meshes-half', name));
    const images = full.json.images ?? [];
    const halved = new Set<number>();
    for (const image of images) {
      if (image.name?.includes('metallic_roughness')) continue;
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
  const rels = ['vehicles/a.glb', 'at_team.glb', 'civilians/c.glb', 'buildings/b.glb'];
  const unit = ['vehicles/a.glb', 'at_team.glb', 'civilians/c.glb'];
  const good: HalfManifest = { recipe: HALF_RECIPE, files: Object.fromEntries(unit.map((rel) => [rel, { from: sha('full'), sha: sha('half') }])) };

  function tree(files: Record<string, string>): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'half-set-'));
    made.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  }
  const both: Record<string, string> = Object.fromEntries(unit.flatMap((rel) => [[`meshes/${rel}`, 'full'], [`meshes-half/${rel}`, 'half']]));
  const without = (file: string): Record<string, string> => Object.fromEntries(Object.entries(both).filter(([f]) => f !== file));

  it('passes copies cut from these files by this recipe, and asks nothing of a mesh that is not a unit', () => {
    expect(halfState(tree(both), rels, good)).toEqual({ stale: [], orphans: [] });
  });
  it.each([
    ['the vehicle changed', { ...both, 'meshes/vehicles/a.glb': 'repainted' }, ['vehicles/a.glb']],
    ['a team changed', { ...both, 'meshes/at_team.glb': 'repainted' }, ['at_team.glb']],
    ['a copy was replaced', { ...both, 'meshes-half/civilians/c.glb': 'full' }, ['civilians/c.glb']],
    ['a copy is gone', without('meshes-half/at_team.glb'), ['at_team.glb']],
  ] as const)('calls it stale when %s', (_why, files, stale) => {
    expect(halfState(tree(files), rels, good).stale).toEqual(stale);
  });
  it.each([
    ['the recipe moved on', { ...good, recipe: 'an older filter' }],
    ['nothing was ever recorded', undefined],
  ] as const)('calls every copy stale when %s', (_why, manifest) => {
    expect(halfState(tree(both), rels, manifest).stale).toEqual(unit);
  });
  it('names a copy with no mesh behind it', () => {
    const files = { ...both, 'meshes-half/vehicles/gone.glb': 'x', 'meshes-half/gone_team.glb': 'x' };
    expect(halfState(tree(files), rels, good).orphans.sort()).toEqual(['gone_team.glb', 'vehicles/gone.glb']);
  });
});
