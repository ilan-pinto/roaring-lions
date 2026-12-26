// GH-3182: the art audit reads the half-size files a mission loads (`assets/meshes-half/`, GH-3179), and `halfFindings`
// is red when one is missing, was cut from an older full file, or is not half the size. Nothing here names a file: the
// set is whatever is under `assets/meshes-half/` and whatever the mesh manifest records there.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HALF_RECIPE, type HalfManifest } from '../meshes/half-set';
import { judgeRoster, listAssets, renderReport, type AuditEntry } from './audit';
import { classify } from './classify';
import { halfFindings } from './half-sets';
import { measureGlb, type Measures } from './measure-asset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ASSETS = path.join(ROOT, 'assets');

/** A GLB of nothing but pictures: each a PNG header, which is all a size is read from. `slot` draws picture 0 through a material. */
function glb(pictures: Record<string, readonly [number, number]>, salt = '', slot?: 'metallicRoughnessTexture' | 'baseColorTexture'): Buffer {
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const parts: Buffer[] = [];
  let at = 0;
  const images = Object.entries(pictures).map(([name, [w, h]]) => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(w, 16);
    png.writeUInt32BE(h, 20);
    views.push({ buffer: 0, byteOffset: at, byteLength: png.length });
    parts.push(png);
    at += png.length;
    return { name, mimeType: 'image/png', bufferView: views.length - 1 };
  });
  const drawn = slot ? { textures: [{ source: 0 }], materials: [{ pbrMetallicRoughness: { [slot]: { index: 0 } } }] } : {};
  let json = JSON.stringify({ asset: { version: '2.0', generator: salt }, images, ...drawn, bufferViews: views, buffers: [{ byteLength: at }] });
  json += ' '.repeat((4 - (json.length % 4)) % 4);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + json.length + at, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(at, 0);
  bin.write('BIN\0', 4);
  return Buffer.concat([head, Buffer.from(json), bin, ...parts]);
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const FULL = glb({ 'x_base_color': [2048, 1024], x_normal: [2048, 1024], x_metallic_roughness: [512, 512] });
const HALF = glb({ 'x_base_color': [1024, 512], x_normal: [1024, 512], x_metallic_roughness: [512, 512] });

const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** An `assets/` directory with these files, and a manifest that records each half file as cut from its full one. */
function tree(files: Record<string, Buffer>, recorded?: Record<string, { from: Buffer; sha: Buffer }>, recipe = HALF_RECIPE): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'half-sets-'));
  made.push(dir);
  const put = (rel: string, data: Buffer | string): void => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), data);
  };
  for (const [rel, data] of Object.entries(files)) put(rel, data);
  const rec =
    recorded ??
    Object.fromEntries(
      Object.keys(files)
        .filter((r) => r.startsWith('meshes-half/'))
        .map((r) => r.slice('meshes-half/'.length))
        .filter((r) => files[`meshes/${r}`] !== undefined)
        .map((r) => [r, { from: files[`meshes/${r}`]!, sha: files[`meshes-half/${r}`]! }]),
    );
  const half: HalfManifest = { recipe, files: Object.fromEntries(Object.entries(rec).map(([r, e]) => [r, { from: sha(e.from), sha: sha(e.sha) }])) };
  put('meshes/manifest.json', JSON.stringify({ half }));
  return dir;
}

/** One vehicle, one foot team and one civilian, each with its half file. */
const GOOD: Record<string, Buffer> = {
  'meshes/vehicles/tank.glb': FULL, 'meshes-half/vehicles/tank.glb': HALF,
  'meshes/team.glb': FULL, 'meshes-half/team.glb': HALF,
  'meshes/civilians/woman.glb': FULL, 'meshes-half/civilians/woman.glb': HALF,
};
const recordedGood = Object.fromEntries(['vehicles/tank.glb', 'team.glb', 'civilians/woman.glb'].map((r) => [r, { from: FULL, sha: HALF }]));
const without = (rel: string): Record<string, Buffer> => Object.fromEntries(Object.entries(GOOD).filter(([r]) => r !== rel));
const said = (dir: string): string[] => halfFindings(dir).map((f) => `${f.file}: ${f.fault}`);

describe('halfFindings', () => {
  it('passes half files of vehicles, foot teams and civilians, and asks nothing of a folder with none', () => {
    expect(said(tree({ ...GOOD, 'meshes/buildings/house.glb': FULL }))).toEqual([]);
  });

  it.each(['vehicles/tank.glb', 'team.glb', 'civilians/woman.glb'])('missing: %s recorded and gone', (rel) => {
    expect(said(tree(without(`meshes-half/${rel}`), recordedGood))).toEqual([`${rel}: missing`]);
  });
  it('missing: a new full file in a folder that has half files, with nothing recorded for it', () => {
    expect(said(tree({ ...GOOD, 'meshes/vehicles/new.glb': FULL, 'meshes/new_team.glb': FULL }))).toEqual(['new_team.glb: missing', 'vehicles/new.glb: missing']);
  });

  const newer = glb({ 'x_base_color': [2048, 1024], x_normal: [2048, 1024], x_metallic_roughness: [512, 512] }, 'repainted');
  it.each(['vehicles/tank.glb', 'team.glb'])('stale: %s changed after its half file was cut', (rel) => {
    expect(said(tree({ ...GOOD, [`meshes/${rel}`]: newer }, recordedGood))).toEqual([`${rel}: stale`]);
  });
  it('stale: an older half file left beside a new record', () => {
    const newHalf = glb({ 'x_base_color': [1024, 512], x_normal: [1024, 512], x_metallic_roughness: [512, 512] }, 'repainted');
    const record = { ...recordedGood, 'team.glb': { from: newer, sha: newHalf } };
    expect(said(tree({ ...GOOD, 'meshes/team.glb': newer }, record))).toEqual(['team.glb: stale']);
  });
  it('stale: no record of what a half file was cut from, or cut by an older recipe', () => {
    const rest = Object.fromEntries(Object.entries(recordedGood).filter(([rel]) => rel !== 'team.glb'));
    expect(said(tree(GOOD, rest))).toEqual(['team.glb: stale']);
    expect(said(tree(GOOD, undefined, 'an older filter'))).toEqual(['civilians/woman.glb: stale', 'team.glb: stale', 'vehicles/tank.glb: stale']);
  });

  it.each([
    ['the full file copied over it', FULL],
    ['one picture left full', glb({ 'x_base_color': [1024, 512], x_normal: [2048, 1024], x_metallic_roughness: [512, 512] })],
    ['halved across only', glb({ 'x_base_color': [1024, 1024], x_normal: [1024, 512], x_metallic_roughness: [512, 512] })],
    ['halved twice', glb({ 'x_base_color': [512, 256], x_normal: [1024, 512], x_metallic_roughness: [512, 512] })],
    ['a picture dropped', glb({ 'x_base_color': [1024, 512], x_metallic_roughness: [512, 512] })],
  ])('not half: %s, with the record naming it', (_why, copy) => {
    expect(said(tree({ ...GOOD, 'meshes-half/team.glb': copy }))).toEqual(['team.glb: not half']);
  });
  it('leaves a picture drawn only as metal-roughness at full size, whatever it is called', () => {
    const at = (slot: 'metallicRoughnessTexture' | 'baseColorTexture'): string[] => {
      const file = glb({ texture_1: [1024, 1024] }, '', slot);
      return said(tree({ 'meshes/team.glb': file, 'meshes-half/team.glb': file }));
    };
    expect(at('metallicRoughnessTexture')).toEqual([]);
    expect(at('baseColorTexture')).toEqual(['team.glb: not half']);
  });
  it('says nothing of a file with no picture to halve', () => {
    expect(said(tree({ 'meshes/vehicles/a.glb': glb({}), 'meshes-half/vehicles/a.glb': glb({}) }))).toEqual([]);
  });
  it('names a half file with no full one', () => {
    expect(said(tree({ ...GOOD, 'meshes-half/vehicles/gone.glb': HALF }))).toEqual(['vehicles/gone.glb: orphan']);
  });

  it('passes the committed tree, and reads every half file in it', () => {
    expect(listAssets(ROOT).filter((f) => f.startsWith('meshes-half/')).length).toBeGreaterThan(0);
    expect(halfFindings(ASSETS)).toEqual([]);
  });

  it('is red on a real vehicle whose half file is the full one', () => {
    const rel = 'vehicles/mbt_lavi.glb';
    const dir = mkdtempSync(path.join(tmpdir(), 'half-sets-'));
    made.push(dir);
    for (const to of [`meshes/${rel}`, `meshes-half/${rel}`]) {
      mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
      copyFileSync(path.join(ASSETS, 'meshes', rel), path.join(dir, to));
    }
    expect(said(dir)).toContain(`${rel}: not half`);
    copyFileSync(path.join(ASSETS, 'meshes-half', rel), path.join(dir, 'meshes-half', rel));
    expect(said(dir)).not.toContain(`${rel}: not half`);
  });
});

describe('the audit reads the half set', () => {
  let ref: Measures;
  beforeAll(async () => {
    ref = await measureGlb(path.join(ASSETS, 'meshes/vehicles/mbt_lavi.glb'), { cls: 'tracked_vehicle', name: 'mbt_lavi' });
  }, 120_000);

  it('lists every half file on disk, in the same class as its full one and named as half', () => {
    const half = listAssets(ROOT).filter((f) => f.startsWith('meshes-half/'));
    const onDisk = readdirSync(path.join(ASSETS, 'meshes-half'), { recursive: true }).map(String).filter((f) => f.endsWith('.glb'));
    expect(half.length).toBe(onDisk.length);
    for (const rel of half) {
      const full = rel.replace('meshes-half/', 'meshes/');
      expect(existsSync(path.join(ASSETS, full)), full).toBe(true);
      expect(classify(rel)).toMatchObject({ set: 'half', cls: classify(full).cls, base: classify(full).base });
      expect(classify(full).set).toBe('full');
    }
  });

  const entry = (set: 'full' | 'half', n: number, density: number): AuditEntry => ({
    id: `${set === 'full' ? 'meshes' : 'meshes-half'}/vehicles/t${n}`,
    cls: 'tracked_vehicle',
    variant: 'live',
    set,
    m: { ...ref, texelDensity: density },
    file: `assets/${set === 'full' ? 'meshes' : 'meshes-half'}/vehicles/t${n}.glb`,
    base: `t${n}`,
    variantExposure: 1,
  });
  // Built in the test, not at collection: `ref` is measured in `beforeAll`.
  const eight = (set: 'full' | 'half', density: number): AuditEntry[] => Array.from({ length: 8 }, (_, n) => entry(set, n, density + n / 2));
  const dense = (findings: readonly string[]): boolean => findings.some((f) => f.startsWith('Texel density'));

  it('judges a half file against the half files band, and a full file left in the half set is out', () => {
    const full = eight('full', 400);
    const swapped = [...full, ...eight('half', 200).slice(0, 7), entry('half', 7, 400)];
    const { rows, halfBands, bands } = judgeRoster(swapped, 'x');
    const of = (id: string): boolean => dense(rows.find((r) => r.id === id)!.openFindings);
    expect(of('meshes/vehicles/t0')).toBe(false);
    expect(of('meshes-half/vehicles/t0')).toBe(false);
    expect(of('meshes-half/vehicles/t7')).toBe(true);
    const ref_ = (b: typeof bands): number => b.get('tracked_vehicle')!.bands.find((x) => x.check === 'texel_density')!.ref!;
    expect(ref_(bands)).toBeGreaterThan(390);
    expect(ref_(halfBands)).toBeLessThan(210);
    // The full files read exactly as they do without the half set.
    expect(rows.filter((r) => r.set === 'full')).toEqual(judgeRoster(full, 'x').rows);
  });

  it('says in the report which set a row is from, and keeps half files out of the full tables', () => {
    const { rows, bands, halfBands } = judgeRoster([...eight('full', 400), ...eight('half', 200).slice(0, 7), entry('half', 7, 400)], 'x');
    const report = renderReport(rows, bands, 'x', halfBands, [{ file: 'vehicles/t7.glb', fault: 'not half', why: 'seeded' }]);
    const [before, after] = report.split('## The half-size set');
    expect(before).not.toContain('meshes-half/');
    expect(after).toContain('`meshes-half/vehicles/t7`');
    expect(after).toContain('vehicles/t7.glb: not half (seeded)');
    expect(before).toContain('| tracked_vehicle | 8 |');
  });
});
