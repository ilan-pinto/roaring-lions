import { describe, expect, it } from 'vitest';
import { arrayCensus } from './array-census';

// GH-1819: the census walker, on graphs whose answer is a literal. Each test names the input that turns it red.

const MiB = 1048576;

describe('arrayCensus', () => {
  it('sums every typed array once, by the owner that reaches it', () => {
    const a = { positions: new Float32Array(1000), indices: new Uint32Array(500) };
    const b = { mask: new Uint8Array(300) };
    const c = arrayCensus({ ground: a, control: b });
    expect(c.total).toBe(4000 + 2000 + 300);
    expect(c.owners.map((o) => [o.path, o.bytes])).toEqual([['ground', 6000], ['control', 300]]);
  });

  it('counts a buffer shared by two owners once, under the shorter path (breadth first), and views over one buffer once', () => {
    const shared = new Float32Array(100);
    const deep = { a: { b: { c: shared } } };
    const view = new Uint8Array(shared.buffer, 0, 8);
    const c = arrayCensus({ near: { x: view }, far: deep });
    expect(c.total).toBe(400);
    expect(c.owners).toHaveLength(1);
    expect(c.owners[0].path).toBe('near');
  });

  it('groups by the first `depth` path segments, and names the largest array under a group', () => {
    const r = { ground: { mesh: { positions: new Float32Array(10), colors: new Float32Array(50) }, starts: new Uint32Array(5) } };
    const c1 = arrayCensus({ r }, { depth: 1 });
    expect(c1.owners.map((o) => [o.path, o.bytes])).toEqual([['r', 40 + 200 + 20]]);
    const c3 = arrayCensus({ r }, { depth: 3 });
    expect(c3.owners.map((o) => o.path)).toEqual(['r.ground.mesh', 'r.ground.starts']);
    expect(c3.owners[0].top).toEqual(['r.ground.mesh.colors', 200]);
  });

  it('follows arrays, Maps and Sets, and ignores a plain array of numbers', () => {
    const c = arrayCensus({ r: { list: [{ a: new Uint8Array(10) }, 5, 'x'], map: new Map([['k', { b: new Uint8Array(20) }]]), set: new Set([{ c: new Uint8Array(30) }]), nums: [1, 2, 3] } });
    expect(c.total).toBe(60);
  });

  it('survives a cycle, and does not follow a `parent` back-reference unless asked', () => {
    const scene: Record<string, unknown> = { name: 'scene', big: new Uint8Array(1000) };
    const child: Record<string, unknown> = { parent: scene, own: new Uint8Array(10) };
    scene.children = [child];
    scene.self = scene;
    const c = arrayCensus({ child });
    expect(c.total).toBe(10);
    expect(arrayCensus({ child }, { skipKeys: [] }).total).toBe(1010);
  });

  it('never enters a skipped object, and says when the cap stopped the walk', () => {
    const sim = { cover: new Uint8Array(500) };
    expect(arrayCensus({ r: { sim, mine: new Uint8Array(7) } }, { skip: [sim] }).total).toBe(7);
    const chain: Record<string, unknown> = {};
    let cur = chain;
    for (let i = 0; i < 50; i++) { const n: Record<string, unknown> = {}; cur.next = n; cur = n; }
    cur.data = new Uint8Array(9);
    const capped = arrayCensus({ chain }, { maxObjects: 10 });
    expect(capped.total).toBe(0);
    expect(capped.visited).toBeGreaterThan(10);
    expect(arrayCensus({ chain }).total).toBe(9);
  });

  it('counts whole buffers: 1 MiB is 1 MiB', () => {
    expect(arrayCensus({ x: new Uint8Array(MiB) }).total).toBe(MiB);
  });
});
