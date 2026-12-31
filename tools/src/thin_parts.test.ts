// GH-3318: the report's own arithmetic, on parts whose width is known. It gates the READING, never a model.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FLAG_PX, PX_PER_M, grouped, isMeasured, isThinPart, measureFile, shells, type Part } from './thin_parts';

interface Tube {
  name: string;
  role: string;
  diameter: number;
  length: number;
  /** The tube's axis: 'x' lies flat like a barrel, 'y' stands like an antenna. */
  axis: 'x' | 'y';
}

/** A capped 64-sided tube, its vertices split per triangle as a flat-shaded export splits them. */
function triangles({ diameter, length, axis }: Tube, at: number): number[] {
  const r = diameter / 2;
  const point = (end: number, k: number): number[] => {
    const a = (k / 64) * 2 * Math.PI;
    const along = end * length;
    return axis === 'x' ? [along, 1 + r * Math.cos(a), at + r * Math.sin(a)] : [r * Math.cos(a), 1 + along, at + r * Math.sin(a)];
  };
  const cap = (end: number): number[] => (axis === 'x' ? [end * length, 1, at] : [0, 1 + end * length, at]);
  const out: number[] = [];
  for (let k = 0; k < 64; k++) {
    out.push(...point(0, k), ...point(1, k), ...point(1, k + 1), ...point(0, k), ...point(1, k + 1), ...point(0, k + 1));
    out.push(...cap(0), ...point(0, k), ...point(0, k + 1), ...cap(1), ...point(1, k + 1), ...point(1, k));
  }
  return out;
}

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'thin-parts-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A rifle as one welded shell: a 20 x 40 cm receiver with a 3 cm barrel out of its front face. */
function fusedRifle(): number[] {
  const box: number[][] = [];
  for (const x of [0, 0.5]) for (const y of [0.8, 1.2]) for (const z of [-0.1, 0.1]) box.push([x, y, z]);
  const face = (a: number, b: number, c: number, d: number): number[] => [a, b, c, a, c, d].flatMap((i) => box[i]);
  const block = [face(0, 1, 3, 2), face(4, 6, 7, 5), face(0, 4, 5, 1), face(2, 3, 7, 6), face(0, 2, 6, 4), face(1, 5, 7, 3)].flat();
  const barrel = triangles(tube({ diameter: 0.03, length: 0.6 }), 0).map((v, i) => (i % 3 === 0 ? v + 0.5 : v));
  // one sliver in the joint plane ties the barrel to the block, so they are one shell
  const tie = [...box[4], 0.5, 1.015, 0, ...box[5]];
  return [...block, ...barrel, ...tie];
}

/** Writes one GLB, a node per entry, each node holding its tubes side by side in ONE mesh; node scale 2 with half-size geometry. */
async function glb(file: string, nodes: Record<string, Tube[]>, raw: Record<string, number[]> = {}): Promise<Part[]> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const meshes: [string, string, number[]][] = [
    ...Object.entries(nodes).map(([name, tubes]): [string, string, number[]] => [name, tubes[0].role, tubes.flatMap((t, i) => triangles(t, i))]),
    ...Object.entries(raw).map(([name, soup]): [string, string, number[]] => [name, 'weapon', soup]),
  ];
  for (const [name, role, soup] of meshes) {
    const positions = Float32Array.from(soup.map((v) => v / 2));
    const prim = doc.createPrimitive().setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
    scene.addChild(doc.createNode(name).setExtras({ rl_role: role }).setScale([2, 2, 2]).setMesh(doc.createMesh(name).addPrimitive(prim)));
  }
  const at = path.join(dir, file);
  await new NodeIO().write(at, doc);
  return measureFile(at, file);
}

const tube = (over: Partial<Tube> = {}): Tube => ({ name: 't', role: 'metal', diameter: 0.12, length: 2, axis: 'x', ...over });

describe('a part of known width (GH-3318)', () => {
  it('draws a metre as 15.085 pixels at zoom 1', () => {
    // 64 px tile width: a tile is 32 * sqrt(2) = 45.255 px along the view plane, and a tile is 3 m.
    expect(PX_PER_M).toBeCloseTo(15.085, 3);
    expect(FLAG_PX).toBe(1.5);
  });

  it.each(['x', 'y'] as const)('reads a 12 cm tube on %s within a tenth of a pixel, and does not flag it', async (axis) => {
    const [part, ...rest] = await glb(`wide-${axis}.glb`, { barrel: [tube({ axis })] });
    expect(rest).toHaveLength(0);
    expect(Math.abs(part.widthPx - 1.81)).toBeLessThan(0.1); // 0.12 m * 15.085
    expect(part.lengthM).toBeCloseTo(2, 2);
    expect(isThinPart(part)).toBe(false);
  });

  it.each(['x', 'y'] as const)('halved (6 cm on %s) it reads 0.905 and flags', async (axis) => {
    const [part] = await glb(`thin-${axis}.glb`, { barrel: [tube({ diameter: 0.06, axis })] });
    expect(Math.abs(part.widthPx - 0.905)).toBeLessThan(0.1);
    expect(isThinPart(part)).toBe(true);
  });

  it('measures two tubes in one mesh apart, and splits a flat-shaded tube no further', async () => {
    const parts = await glb('pair.glb', { both: [tube(), tube({ diameter: 0.02 })] });
    expect(parts.map((p) => Math.round(p.widthM * 100)).sort((a, b) => a - b)).toEqual([2, 12]);
    const soup = Float32Array.from(triangles(tube(), 0));
    expect(shells(soup, Uint32Array.from({ length: soup.length / 3 }, (_, i) => i))).toHaveLength(1);
  });

  it('finds the thin barrel inside one welded rifle', async () => {
    const [rifle, ...rest] = await glb('rifle.glb', {}, { rifle: fusedRifle() });
    expect(rest).toHaveLength(0);
    expect(rifle.lengthM).toBeCloseTo(1.1, 1);
    expect(isThinPart(rifle)).toBe(true);
    expect(Math.abs(rifle.widthPx - 0.453)).toBeLessThan(0.1); // 0.03 m * 15.085
    expect(rifle.thinM).toBeCloseTo(0.6, 1);
  });

  // Each cut-off alone: the first stub is slim enough but too short on screen, the second long enough but too fat for its length.
  it.each([
    { what: 'a 12 cm pin, 1 cm across', diameter: 0.01, length: 0.12 },
    { what: 'a 30 cm post, 9 cm across', diameter: 0.09, length: 0.3 },
  ])('counts $what as a detail, not a thin part', async ({ diameter, length }) => {
    const [stub] = await glb(`stub-${length}.glb`, { stub: [tube({ diameter, length })] });
    expect(stub.widthPx).toBeLessThan(FLAG_PX);
    expect(isThinPart(stub)).toBe(false);
  });

  it('reads weapon and metal nodes and no other, and no wreck or far copy', async () => {
    const parts = await glb('roles.glb', {
      gun: [tube({ role: 'weapon' })],
      mast: [tube({ role: 'metal' })],
      shell: [tube({ role: 'hull' })],
      WRECK_mast: [tube()],
      kit_mast_far: [tube()],
      kit_mast_near: [tube()],
    });
    expect(parts.map((p) => p.node).sort()).toEqual(['gun', 'kit_mast_near', 'mast']);
    expect(isMeasured('turret_metal', 'metal')).toBe(true);
    expect(isMeasured('x', null)).toBe(false);
  });

  it('groups the same shape on the same node into one row with a count', async () => {
    const rows = grouped(await glb('twins.glb', { rails: [tube({ diameter: 0.02 }), tube({ diameter: 0.02 })] }));
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(2);
  });
});
