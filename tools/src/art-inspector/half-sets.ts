// GH-3182: is every half-size file a mission loads (`assets/meshes-half/`, GH-3179) there, current and half the size?
// No list of files: the half set is whatever is under that directory plus whatever `assets/meshes/manifest.json` records
// there, and a folder with any half file in it must have one for each of its full files. So a new kind of half file
// (foot teams, civilians) is read the day it lands. A folder nobody has halved asks nothing.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { HALF_DIR, HALF_RECIPE, type HalfManifest } from '../meshes/half-set';

export type HalfFault = 'missing' | 'stale' | 'not half' | 'orphan';

export interface HalfFinding {
  /** Path under `assets/meshes/` (and under `assets/meshes-half/`). */
  file: string;
  fault: HalfFault;
  why: string;
}

/** The GLBs of one folder, or with `deep` of it and every folder below, as paths under `root`, sorted. */
function glbs(root: string, folder = '', deep = true): string[] {
  const dir = path.join(root, folder);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const rel = folder ? `${folder}/${e.name}` : e.name;
      if (e.isDirectory()) return deep ? glbs(root, rel) : [];
      return e.name.endsWith('.glb') ? [rel] : [];
    })
    .sort();
}

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Width and height off a PNG's IHDR or a JPEG's frame header. */
function sizeOf(picture: Buffer, file: string): [number, number] {
  if (picture.readUInt32BE(0) === 0x89504e47) return [picture.readUInt32BE(16), picture.readUInt32BE(20)];
  if (picture.readUInt16BE(0) === 0xffd8) {
    for (let at = 2; at + 9 <= picture.length; at += 2 + picture.readUInt16BE(at + 2)) {
      const marker = picture[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) return [picture.readUInt16BE(at + 7), picture.readUInt16BE(at + 5)];
    }
  }
  throw new Error(`half-sets: ${file} has a picture that is neither a PNG nor a JPEG`);
}

/** The size of each picture in a GLB, by name. The metal-roughness picture is left out, known by its name or by the only
 *  material slot that draws it: a half file keeps it as it is (GH-3179). */
function pictures(file: string): Map<string, [number, number]> {
  const bytes = readFileSync(file);
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
    images?: { name?: string; bufferView: number }[];
    bufferViews?: { byteOffset?: number; byteLength: number }[];
    textures?: { source?: number }[];
    materials?: {
      pbrMetallicRoughness?: { baseColorTexture?: { index: number }; metallicRoughnessTexture?: { index: number } };
      normalTexture?: { index: number };
      emissiveTexture?: { index: number };
    }[];
  };
  const drawnBy = (slot: 'metal' | 'other'): Set<number> =>
    new Set(
      (json.materials ?? [])
        .flatMap((m) =>
          slot === 'metal'
            ? [m.pbrMetallicRoughness?.metallicRoughnessTexture]
            : [m.pbrMetallicRoughness?.baseColorTexture, m.normalTexture, m.emissiveTexture],
        )
        .flatMap((ref) => (ref === undefined ? [] : [json.textures![ref.index]!.source!])),
    );
  const [metal, other] = [drawnBy('metal'), drawnBy('other')];
  const bin = 28 + jsonLength;
  const out = new Map<string, [number, number]>();
  for (const [i, image] of (json.images ?? []).entries()) {
    if (image.name?.includes('metallic_roughness') || (metal.has(i) && !other.has(i))) continue;
    const view = json.bufferViews![image.bufferView]!;
    const start = bin + (view.byteOffset ?? 0);
    out.set(image.name ?? `picture ${i}`, sizeOf(bytes.subarray(start, start + view.byteLength), file));
  }
  return out;
}

/** What in the half file `copy` is not half of `full`, or null. */
function notHalf(full: string, copy: string): string | null {
  const [was, is] = [pictures(full), pictures(copy)];
  for (const [name, [w, h]] of was) {
    const half = is.get(name);
    if (half === undefined) return `${name} is not in it`;
    if (half[0] * 2 !== w || half[1] * 2 !== h) return `${name} is ${half[0]}x${half[1]}, and the full one is ${w}x${h}`;
  }
  return null;
}

/** Every fault in the half set under `assets`, sorted by file. Empty is a pass. */
export function halfFindings(assets: string): HalfFinding[] {
  const full = path.join(assets, 'meshes');
  const half = path.join(assets, HALF_DIR);
  const manifestFile = path.join(full, 'manifest.json');
  const manifest = existsSync(manifestFile) ? (JSON.parse(readFileSync(manifestFile, 'utf8')) as { half?: HalfManifest }).half : undefined;
  const onDisk = glbs(half);
  const recorded = Object.keys(manifest?.files ?? {});
  const folders = new Set([...onDisk, ...recorded].map((rel) => rel.split('/').slice(0, -1).join('/')));
  const wanted = new Set([...onDisk, ...[...folders].flatMap((folder) => glbs(full, folder, false))]);

  return [...wanted].sort().flatMap((rel): HalfFinding[] => {
    const [source, copy] = [path.join(full, rel), path.join(half, rel)];
    const say = (fault: HalfFault, why: string): HalfFinding[] => [{ file: rel, fault, why }];
    if (!existsSync(source)) return say('orphan', 'there is no full file of this name');
    if (!existsSync(copy)) return say('missing', 'there is no half file');
    const small = notHalf(source, copy);
    if (small !== null) return say('not half', small);
    const entry = manifest?.files[rel];
    if (entry === undefined) return say('stale', 'the manifest does not record which full file it was cut from');
    if (manifest!.recipe !== HALF_RECIPE) return say('stale', 'it was cut by an older recipe');
    if (entry.from !== sha(source)) return say('stale', 'the full file has changed since it was cut');
    if (entry.sha !== sha(copy)) return say('stale', 'it is not the half file the manifest recorded');
    return [];
  });
}
