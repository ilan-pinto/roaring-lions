import { describe, expect, it } from 'vitest';
import { glbPictureBytes } from './glb-pictures';

/** A GLB holding these image bytes and nothing else. */
function glb(images: readonly Buffer[]): Buffer {
  let offset = 0;
  const bufferViews = images.map((b) => {
    const view = { byteOffset: offset, byteLength: b.length };
    offset += b.length;
    return view;
  });
  const json = Buffer.from(JSON.stringify({ images: images.map((_, i) => ({ bufferView: i })), bufferViews }));
  const head = Buffer.alloc(20);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, json, Buffer.alloc(8), ...images]);
}

function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

/** Start of image, one 4-byte table segment to skip, then the frame header with height before width. */
function jpeg(w: number, h: number): Buffer {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xc4, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1]);
  b.writeUInt16BE(h, 13);
  b.writeUInt16BE(w, 15);
  return b;
}

describe('GH-3223 glbPictureBytes', () => {
  it('counts 4 bytes a texel and a third more for the mip chain, once per picture', () => {
    // 1024 x 768 x 4 x 4/3 = 4 MiB, twice.
    expect(glbPictureBytes(glb([png(1024, 768), png(1024, 768)]))).toBe(8 * 1024 * 1024);
  });

  it('reads a JPEG frame header past the segments before it', () => {
    expect(glbPictureBytes(glb([jpeg(768, 1024)]))).toBe(4 * 1024 * 1024);
  });

  it('refuses a picture it cannot size instead of counting nothing', () => {
    expect(() => glbPictureBytes(glb([Buffer.from('RIFF....WEBP')]))).toThrow(/neither/);
  });
});
