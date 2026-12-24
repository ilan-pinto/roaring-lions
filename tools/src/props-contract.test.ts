import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROP_KINDS, PROP_TRI_CAPS, isPropMeshRole } from '../../packages/render/src/three/terrain/prop-role';
import { glbBounds, glbHeight, glbJson, glbTris, glbUvBounds } from './glb-readers';

const PROPS = join(__dirname, '../../art/meshes/props');
interface Nodes { nodes: { mesh?: number; extras?: { rl_role?: string } }[]; materials?: unknown[]; images?: unknown[]; textures?: unknown[] }

describe.each(PROP_KINDS)('props/%s.glb (R-5, R-7)', (kind) => {
  const path = join(PROPS, `${kind}.glb`);
  it('exists', () => expect(existsSync(path)).toBe(true));
  const j = glbJson(path) as ReturnType<typeof glbJson> & Nodes;
  it('carries no material, image or texture', () => {
    expect(j.materials ?? []).toHaveLength(0);
    expect(j.images ?? []).toHaveLength(0);
    expect(j.textures ?? []).toHaveLength(0);
  });
  it('tags every mesh node with a prop role', () => {
    const meshNodes = j.nodes.filter((n) => n.mesh !== undefined);
    expect(meshNodes.length).toBeGreaterThan(0);
    for (const n of meshNodes) expect(isPropMeshRole(n.extras?.rl_role ?? '')).toBe(true);
  });
  it('stays under its triangle cap', () => {
    expect(glbTris(j)).toBeLessThanOrEqual(PROP_TRI_CAPS[kind]);
  });
  it('stands on the ground and is no taller than 1.7 m', () => {
    expect(glbHeight(j)).toBeLessThanOrEqual(1.7);
  });
});

// GH-2648: the one prop sheet. Literal cells (column, row from the top) of a 3 x 3 sheet of 1024 px, 8 px gutter; literal
// counts and ground sizes, not read from the build tool.
const CELLS = {
  jersey_barrier: [0, 0], water_tank: [1, 0], satellite_dish: [2, 0],
  laundry_line: [0, 1], tyre_pile: [1, 1], rebar: [2, 1], wrecked_car: [0, 2],
} as const;
// Real sizes in metres, [along X, along Z] on the ground, written by hand (the manager, 23 Dec: real-world sizes, at most
// 10% uneven from the accepted shape). One tile is 3 m.
const GROUND = {
  jersey_barrier: [1.836, 0.603], water_tank: [1.147, 1.05], satellite_dish: [0.658, 0.699],
  wrecked_car: [4.2, 1.757], tyre_pile: [1.415, 1.286],
} as const;

describe.each(Object.keys(CELLS) as (keyof typeof CELLS)[])('props/%s.glb on the sheet (GH-2648)', (kind) => {
  it('keeps every UV inside its own cell, clear of the gutter', () => {
    const [col, row] = CELLS[kind];
    const b = glbUvBounds(join(PROPS, `${kind}.glb`));
    const px = [b.min[0] * 1024, b.min[1] * 1024, b.max[0] * 1024, b.max[1] * 1024];
    expect(px[0]).toBeGreaterThanOrEqual(col * 341 + 8 - 0.6);
    expect(px[1]).toBeGreaterThanOrEqual(row * 341 + 8 - 0.6);
    expect(px[2]).toBeLessThanOrEqual(col * 341 + 333 + 0.6);
    expect(px[3]).toBeLessThanOrEqual(row * 341 + 333 + 0.6);
  });
});

describe.each(Object.keys(GROUND) as (keyof typeof GROUND)[])('props/%s.glb at its real size (GH-2648)', (kind) => {
  it('covers the ground a real one covers', () => {
    const b = glbBounds(join(PROPS, `${kind}.glb`));
    // glTF is Y up: the ground is X and Z.
    expect(b.max[0] - b.min[0]).toBeCloseTo(GROUND[kind][0], 1);
    expect(b.max[2] - b.min[2]).toBeCloseTo(GROUND[kind][1], 1);
  });
});

/** Width, height and whether an ICC profile is present, from a JPEG's own headers. */
function jpegFacts(buf: Buffer): { w: number; h: number; icc: boolean } {
  let i = 2;
  let icc = false;
  while (i + 4 <= buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1];
    const n = buf.readUInt16BE(i + 2);
    if (marker === 0xe2 && buf.subarray(i + 4, i + 15).toString('latin1') === 'ICC_PROFILE') icc = true;
    if (marker === 0xc0 || marker === 0xc2) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), icc };
    i += 2 + n;
  }
  throw new Error('no frame header');
}

describe('props/prop_sheet.jpg (GH-2648)', () => {
  const source = join(PROPS, 'prop_sheet.jpg');
  const shipped = join(__dirname, '../../assets/meshes/props/prop_sheet.jpg');
  it('is one 1024 px sheet, at most 6 MiB with its mipmaps, with no colour profile', () => {
    const f = jpegFacts(readFileSync(source));
    expect([f.w, f.h]).toEqual([1024, 1024]);
    expect((f.w * f.h * 4 * 4) / 3).toBeLessThanOrEqual(6 * 1024 * 1024);
    expect(f.icc).toBe(false);
  });
  it('ships the source file, byte for byte', () => {
    expect(readFileSync(shipped).equals(readFileSync(source))).toBe(true);
  });
});
