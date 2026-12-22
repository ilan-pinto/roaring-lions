/**
 * GH-3007: the profile comes out of an embedded image, and nothing else moves. Inputs are built in bytes here, and
 * the expectations are literals or a slice of those inputs, never a second call of the code under test.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripGlbProfiles, stripImageProfile } from './image-profile';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));

const seg = (marker: number, body: Buffer): Buffer => {
  const h = Buffer.from([0xff, marker, 0, 0]);
  h.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([h, body]);
};
const icc = (n: number): Buffer => seg(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), Buffer.alloc(n, 7)]));
const SOI = Buffer.from([0xff, 0xd8]);
const APP0 = seg(0xe0, Buffer.from('JFIF\0abc', 'latin1'));
const OTHER_APP2 = seg(0xe2, Buffer.from('FPXR\0keep me', 'latin1'));
/** The scan holds the profile's own name: bytes after SOS are pixels and are never searched. */
const SCAN = Buffer.concat([seg(0xda, Buffer.from([1, 2, 3])), Buffer.from('\xff\xe2\x00\x10ICC_PROFILE\0zz\xff\xd9', 'latin1')]);
const chunk = (type: string, body: Buffer): Buffer => {
  const n = Buffer.alloc(4);
  n.writeUInt32BE(body.length);
  return Buffer.concat([n, Buffer.from(type, 'latin1'), body, Buffer.from('crc!', 'latin1')]);
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A GLB with one buffer: `views` in order, each padded to 4 bytes; `image` is the index of the image's view. */
function glb(views: Buffer[], image: number): Buffer {
  const pad = (b: Buffer): Buffer => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  let at = 0;
  const bufferViews = views.map((v) => {
    const o = { buffer: 0, byteOffset: at, byteLength: v.length };
    at += pad(v).length;
    return o;
  });
  const bin = Buffer.concat(views.map(pad));
  const t = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: bin.length }], bufferViews, images: [{ bufferView: image }] }));
  const json = Buffer.concat([t, Buffer.alloc((4 - (t.length % 4)) % 4, 0x20)]);
  const u32 = (...n: number[]): Buffer => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; }));
  return Buffer.concat([Buffer.from('glTF'), u32(2, 28 + json.length + bin.length, json.length), Buffer.from('JSON'), json, u32(bin.length), Buffer.from('BIN\0'), bin]);
}
function read(b: Buffer): { total: number; views: Buffer[]; offsets: number[]; bufferLength: number; binLength: number } {
  const n = b.readUInt32LE(12);
  const js = JSON.parse(b.toString('utf8', 20, 20 + n)) as { buffers: { byteLength: number }[]; bufferViews: { byteOffset: number; byteLength: number }[] };
  const bin = b.subarray(28 + n);
  return {
    total: b.readUInt32LE(8), bufferLength: js.buffers[0].byteLength, binLength: b.readUInt32LE(20 + n),
    views: js.bufferViews.map((v) => bin.subarray(v.byteOffset, v.byteOffset + v.byteLength)), offsets: js.bufferViews.map((v) => v.byteOffset),
  };
}

describe('stripImageProfile', () => {
  it('takes every ICC segment out of a JPEG and keeps every other byte, another APP2 and the scan included', () => {
    const got = stripImageProfile(Buffer.concat([SOI, APP0, icc(480), OTHER_APP2, icc(9), SCAN]));
    expect(got.equals(Buffer.concat([SOI, APP0, OTHER_APP2, SCAN]))).toBe(true);
  });
  it('takes the iCCP chunk out of a PNG and keeps the others', () => {
    const [a, b, c] = [chunk('IHDR', Buffer.alloc(13, 1)), chunk('iCCP', Buffer.alloc(30, 2)), chunk('IDAT', Buffer.from('iCCP in pixels'))];
    expect(stripImageProfile(Buffer.concat([PNG, a, b, c])).equals(Buffer.concat([PNG, a, c]))).toBe(true);
  });
  it('hands back the same buffer when there is no profile', () => {
    for (const b of [Buffer.concat([SOI, APP0, OTHER_APP2, SCAN]), Buffer.concat([PNG, chunk('IDAT', Buffer.from('x'))]), Buffer.from('KTX')]) expect(stripImageProfile(b)).toBe(b);
  });
});

describe('stripGlbProfiles', () => {
  const before = Buffer.from('geometry before');
  const after = Buffer.from('animation after');
  // Four sizes: the bytes removed leave each remainder mod 4 once, so the alignment of what follows is really tested.
  it.each([480, 481, 482, 483])('a %i-byte profile: the views around it keep their bytes and stay on 4', (n) => {
    const r = stripGlbProfiles(glb([before, Buffer.concat([SOI, icc(n), SCAN]), after], 1));
    const g = read(r.glb);
    expect(r.changed).toBe(1);
    expect(g.views.map((v) => v.toString('latin1'))).toEqual([before, Buffer.concat([SOI, SCAN]), after].map((v) => v.toString('latin1')));
    expect(g.offsets.map((o) => o % 4)).toEqual([0, 0, 0]);
    expect(g.total).toBe(r.glb.length);
    expect(g.bufferLength).toBe(g.binLength);
    expect(g.binLength % 4).toBe(0);
  });
  it('hands back the same buffer when no image has one', () => {
    const b = glb([before, Buffer.concat([SOI, SCAN]), after], 1);
    expect(stripGlbProfiles(b)).toEqual({ glb: b, changed: 0 });
    expect(stripGlbProfiles(b).glb).toBe(b);
  });
  it('refuses a file that is not a GLB', () => {
    expect(() => stripGlbProfiles(Buffer.from('<!doctype html><html></html>'))).toThrow('not a binary glTF 2 file');
  });
});

describe('the squads GH-3007 was filed on', () => {
  it.each(['art', 'assets'])('%s/meshes: no team image holds an ICC segment before its first scan', (tree) => {
    const dir = path.join(REPO, tree, 'meshes');
    const names = readdirSync(dir).filter((f) => f.endsWith('.glb'));
    expect(names).toEqual(expect.arrayContaining(['demo_squad.glb', 'inf_squad.glb', 'yahalom_squad.glb']));
    // The raw segment header, searched in the whole file: needs no GLB or JPEG parser.
    expect(names.filter((f) => readFileSync(path.join(dir, f)).includes('ICC_PROFILE\0', 0, 'latin1'))).toEqual([]);
  });
});
