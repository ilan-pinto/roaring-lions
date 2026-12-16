import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, paletteColor, type MapJson } from '../../../data/src/index';
import { maps } from '../../../data/src/content';
import { rendererOptionsFor } from '../../../app/src/renderer-options';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from './fake-gl';
import { attributeBytes, isReleased, releaseAfterUpload } from './array-release';
import { composeTerrainFrom, type ComposedTerrainBuild } from './ThreeRenderer';
import { ChunkedMeshLayer, refreshOnContextRestore } from './terrain/chunk-layer';
import { wholeBuilds } from './terrain/incremental';
import { toGeometry } from './terrain/mesh';
import { buildInventory } from './memory-inventory';

// GH-1819, cut B: the JS arrays of a terrain chunk are dropped when three has uploaded them. Each test names the line
// that turns it red. The renderer is three's REAL WebGLRenderer on `fake-gl.ts`, so the upload callback that frees the
// arrays is three's own, not a call made here.

function renderer(): THREE.WebGLRenderer {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  return new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
}

function quad(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 4, 0, 0, 4, 0, 4, 0, 0, 4]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2, 0, 2, 3]), 1));
  return g;
}

const draw = (r: THREE.WebGLRenderer, g: THREE.BufferGeometry): number => {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  cam.position.set(0, 20, 0);
  cam.lookAt(2, 0, 2);
  r.info.reset();
  r.render(scene, cam);
  return r.info.render.triangles;
};

describe('releaseAfterUpload', () => {
  it('keeps the arrays until three uploads, then drops them and records what they held', () => {
    const g = releaseAfterUpload(quad());
    const pos = g.attributes.position as THREE.BufferAttribute;
    expect(pos.array).not.toBeNull();
    expect(isReleased(pos)).toBe(false);
    expect(attributeBytes(pos)).toBe(48);
    draw(renderer(), g);
    expect(pos.array as unknown).toBeNull();
    expect(g.index?.array as unknown).toBeNull();
    expect(isReleased(pos)).toBe(true);
    expect(attributeBytes(pos)).toBe(48);
    expect(attributeBytes(g.attributes.normal as THREE.BufferAttribute)).toBe(48);
    expect(attributeBytes(g.index as THREE.BufferAttribute)).toBe(24);
  });

  it('draws what it drew with the arrays, from the buffer: 2 triangles before and after, bounds intact', () => {
    const r = renderer();
    const kept = quad();
    expect(draw(r, kept)).toBe(2);
    const freed = releaseAfterUpload(quad());
    expect(freed.boundingSphere).not.toBeNull();
    expect(freed.boundingBox).not.toBeNull();
    const sphere = freed.boundingSphere?.clone();
    expect(draw(r, freed)).toBe(2);
    // a second render, the arrays long gone, still draws and still culls on the same sphere
    expect(draw(r, freed)).toBe(2);
    expect(freed.boundingSphere?.equals(sphere as THREE.Sphere)).toBe(true);
  });

  it('a geometry left alone keeps its arrays through an upload', () => {
    const g = quad();
    draw(renderer(), g);
    expect((g.attributes.position as THREE.BufferAttribute).array).not.toBeNull();
  });

  it('the memory inventory still counts the bytes the GPU holds after the heap has let go', () => {
    const g = releaseAfterUpload(quad());
    const root = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    const before = buildInventory([['g', root]]).groups[0].geometryBytes;
    draw(renderer(), g);
    expect(buildInventory([['g', root]]).groups[0].geometryBytes).toBe(before);
    expect(before).toBe(48 + 48 + 24);
  });

  it('the inventory reports what the heap still holds apart from what the GPU holds (GH-2177)', () => {
    // Red if `heldBytes` is summed from `attributeBytes` (the declared size) instead of the live arrays.
    const g = releaseAfterUpload(quad());
    const root = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    const first = buildInventory([['g', root]]).groups[0];
    expect(first.heldBytes).toBe(120);
    expect(first.geometryBytes).toBe(120);
    draw(renderer(), g);
    const after = buildInventory([['g', root]]).groups[0];
    expect(after.heldBytes).toBe(0);
    expect(after.geometryBytes).toBe(120);
  });
});

describe('an interleaved geometry (a GLB with a byte stride)', () => {
  // GH-2177: a rigged figure's attributes may share ONE buffer; three uploads it, and calls back, once, on the buffer.
  const interleaved = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    // x y z nx ny nz per vertex, four vertices
    const buf = new THREE.InterleavedBuffer(
      new Float32Array([0, 0, 0, 0, 1, 0, 4, 0, 0, 0, 1, 0, 4, 0, 4, 0, 1, 0, 0, 0, 4, 0, 1, 0]), 6);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(buf, 3, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
    return g;
  };

  it('drops the shared buffer once, at its upload, and still counts what it held', () => {
    // Red if `releaseAfterUpload` goes back to arming only `BufferAttribute`s (an interleaved geometry keeps its bytes).
    const g = releaseAfterUpload(interleaved());
    const pos = g.attributes.position as THREE.InterleavedBufferAttribute;
    expect(pos.data.array).not.toBeNull();
    const root = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    const before = buildInventory([['g', root]]).groups[0].geometryBytes;
    expect(before).toBe(96 + 12);
    expect(draw(renderer(), g)).toBe(2);
    expect(pos.data.array as unknown).toBeNull();
    expect(isReleased(pos)).toBe(true);
    expect(attributeBytes(pos)).toBe(96);
    expect(buildInventory([['g', root]]).groups[0].geometryBytes).toBe(before);
  });
});

describe('a chunked terrain layer', () => {
  let build: ComposedTerrainBuild;
  let width = 0;
  let height = 0;
  const layerOf = (id: string): { build: ComposedTerrainBuild; w: number; h: number } => {
    const parsed = parseMap((maps as Record<string, MapJson>)[id]);
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const tones = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' } as never, '/').terrainTones;
    const b = composeTerrainFrom(null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, paletteColor('shadow.1'), null, false);
    return { build: b, w: parsed.width, h: parsed.height };
  };
  beforeAll(() => {
    const r = layerOf('rujm_sawda');
    build = r.build;
    width = r.w;
    height = r.h;
  }, 60_000);

  const rows = (layer: ChunkedMeshLayer): THREE.BufferAttribute[] =>
    layer.chunkMeshes.flatMap((m) => [...Object.values(m.geometry.attributes), m.geometry.index].filter((a): a is THREE.BufferAttribute => a instanceof THREE.BufferAttribute));

  it('drops every chunk\'s arrays at the first render, draws the same triangles, and the inventory keeps its bytes', () => {
    const scene = new THREE.Scene();
    const layer = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(build.state.groundSource, null);
    expect(width * height).toBe(6400);
    expect(layer.meshCount).toBeGreaterThan(1);
    const attrs = rows(layer);
    expect(attrs.length).toBeGreaterThan(layer.meshCount * 4);
    expect(attrs.every((a) => a.array !== null)).toBe(true);
    const before = buildInventory([['ground', scene]]).groups[0].geometryBytes;
    const r = renderer();
    const cam = new THREE.OrthographicCamera(-width, width, height, -height, -1000, 1000);
    cam.position.set(width / 2, 100, height / 2);
    cam.lookAt(width / 2, 0, height / 2);
    r.info.reset();
    r.render(scene, cam);
    const tris = r.info.render.triangles;
    expect(tris).toBeGreaterThan(100_000);
    expect(attrs.every((a) => isReleased(a))).toBe(true);
    expect(buildInventory([['ground', scene]]).groups[0].geometryBytes).toBe(before);
    r.info.reset();
    r.render(scene, cam);
    expect(r.info.render.triangles).toBe(tris);
  }, 120_000);

  it('a map left whole keeps the build\'s own arrays: nothing is released, because a splice reads them again', () => {
    const small = layerOf('milh_flats');
    const scene = new THREE.Scene();
    const layer = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(small.build.state.groundSource, null);
    const mesh = scene.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh) as THREE.Mesh;
    const r = renderer();
    r.render(scene, new THREE.OrthographicCamera(-50, 50, 50, -50, -1000, 1000));
    expect((mesh.geometry.attributes.position as THREE.BufferAttribute).array).not.toBeNull();
    expect(wholeBuilds(small.build.state).ground.mesh.positions.length).toBeGreaterThan(0);
  }, 60_000);

  it('a splice after the release still works: a rebuilt chunk is a new geometry, released in its turn', () => {
    const scene = new THREE.Scene();
    const layer = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(build.state.groundSource, null);
    const r = renderer();
    const cam = new THREE.OrthographicCamera(-width, width, height, -height, -1000, 1000);
    cam.position.set(width / 2, 100, height / 2);
    cam.lookAt(width / 2, 0, height / 2);
    r.render(scene, cam);
    const dirty = new Uint8Array(width * height);
    dirty[10 * width + 10] = 1;
    expect(layer.update(build.state.groundSource, dirty)).toBe(1);
    const fresh = rows(layer).filter((a) => !isReleased(a));
    expect(fresh.length).toBeGreaterThan(4);
    expect(fresh.every((a) => a.array !== null)).toBe(true);
    r.render(scene, cam);
    expect(rows(layer).every((a) => isReleased(a))).toBe(true);
  }, 120_000);
});

describe('a lost graphics context that comes back (GH-1819, review of cut B)', () => {
  /** A canvas that keeps its listeners and can be told a context was lost and then restored, as a browser does. */
  function eventCanvas(): { canvas: HTMLCanvasElement; fire(type: string): void } {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const canvas = {
      width: 640, height: 480, style: {}, clientWidth: 640, clientHeight: 480, getContext: () => null,
      addEventListener: (t: string, f: (e: unknown) => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<(e: unknown) => void>).add(f); },
      removeEventListener: (t: string, f: (e: unknown) => void) => { listeners.get(t)?.delete(f); },
    } as unknown as HTMLCanvasElement;
    return { canvas, fire: (type) => { for (const f of [...(listeners.get(type) ?? [])]) f({ preventDefault: () => {} }); } };
  }

  let build: ComposedTerrainBuild;
  let width = 0;
  let height = 0;
  beforeAll(() => {
    const parsed = parseMap((maps as Record<string, MapJson>).rujm_sawda);
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const tones = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' } as never, '/').terrainTones;
    build = composeTerrainFrom(null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, paletteColor('shadow.1'), null, false);
    width = parsed.width;
    height = parsed.height;
  }, 60_000);

  function setup(wire: boolean): { r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.Camera; layer: ChunkedMeshLayer; lose(): void; restore(): void; off: () => void } {
    (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
    const { gl } = makeFakeGl();
    const ec = eventCanvas();
    // three registers its own context listeners in its constructor, before ours: the order the renderer has.
    const r = new THREE.WebGLRenderer({ canvas: ec.canvas, context: gl });
    const scene = new THREE.Scene();
    const layer = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(build.state.groundSource, null);
    const off = wire ? refreshOnContextRestore(ec.canvas, () => [layer, null]) : () => {};
    const cam = new THREE.OrthographicCamera(-width, width, height, -height, -1000, 1000);
    cam.position.set(width / 2, 100, height / 2);
    cam.lookAt(width / 2, 0, height / 2);
    return { r, scene, cam, layer, lose: () => { ec.fire('webglcontextlost'); }, restore: () => { ec.fire('webglcontextrestored'); }, off };
  }

  it('premise: without the refresh, the first render after a restore throws on a released chunk (the regression the review found)', () => {
    const s = setup(false);
    s.r.render(s.scene, s.cam);
    expect(rowsOf(s.layer).every((a) => isReleased(a))).toBe(true);
    s.lose();
    s.restore();
    expect(() => s.r.render(s.scene, s.cam)).toThrow();
  }, 120_000);

  it('with the refresh, the chunks are cut again from the retained build: the render after a restore draws the same triangles and releases again', () => {
    const s = setup(true);
    s.r.info.reset();
    s.r.render(s.scene, s.cam);
    const tris = s.r.info.render.triangles;
    expect(tris).toBeGreaterThan(100_000);
    const before = new Set(s.layer.chunkMeshes.map((m) => m.geometry));
    s.lose();
    s.restore();
    const after = s.layer.chunkMeshes.map((m) => m.geometry);
    expect(after.length).toBe(before.size);
    expect(after.every((g) => !before.has(g))).toBe(true);
    expect(rowsOf(s.layer).every((a) => a.array !== null)).toBe(true);
    s.r.info.reset();
    expect(() => s.r.render(s.scene, s.cam)).not.toThrow();
    expect(s.r.info.render.triangles).toBe(tris);
    expect(rowsOf(s.layer).every((a) => isReleased(a))).toBe(true);
  }, 120_000);

  it('the listener comes off: a restore after `off` leaves the chunks alone, and a canvas with no listeners is tolerated', () => {
    const s = setup(true);
    s.r.render(s.scene, s.cam);
    const before = s.layer.chunkMeshes.map((m) => m.geometry);
    s.off();
    s.restore();
    expect(s.layer.chunkMeshes.map((m) => m.geometry)).toEqual(before);
    expect(() => refreshOnContextRestore({}, () => [])()).not.toThrow();
  }, 120_000);

  it('the renderer wires it where it makes its WebGL renderer, and takes it off in dispose()', () => {
    const src = readFileSync(new URL('./ThreeRenderer.ts', import.meta.url), 'utf8');
    const make = src.slice(src.indexOf('private makeGlRenderer()'), src.indexOf('private async initNodeBackend'));
    expect(make).toContain('refreshOnContextRestore(r.domElement, () => [this.groundLayer, this.scatterLayer])');
    const dispose = src.slice(src.indexOf('  dispose(): void {\n    if (this.disposed) return;'));
    expect(dispose.slice(0, 400)).toContain('this.unwatchContextRestore()');
  });

  it('a map left whole keeps its arrays through a restore, and refresh has nothing to cut', () => {
    const parsed = parseMap((maps as Record<string, MapJson>).milh_flats);
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const tones = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' } as never, '/').terrainTones;
    const small = composeTerrainFrom(null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, paletteColor('shadow.1'), null, false);
    const layer = new ChunkedMeshLayer(new THREE.Scene(), 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(small.state.groundSource, null);
    expect(layer.refresh()).toBe(0);
  }, 60_000);
});

function rowsOf(layer: ChunkedMeshLayer): THREE.BufferAttribute[] {
  return layer.chunkMeshes.flatMap((m) => [...Object.values(m.geometry.attributes), m.geometry.index].filter((a): a is THREE.BufferAttribute => a instanceof THREE.BufferAttribute));
}

describe('the WebGPU backends do not run the upload hook (GH-2177, the steward\'s S4)', () => {
  /** Whether `source` calls `onUploadCallback` outside a `//` comment. */
  const callsHook = (source: string): boolean => source.split('\n').some((line) => /^[^/]*\bonUploadCallback\s*\(/.test(line.replace(/\/\/.*$/, '')));

  it('the scan sees a live call and ignores a commented one', () => {
    // Red if the scan goes blind: both of its halves are asserted on constructed lines.
    expect(callsHook('\t\tattribute.onUploadCallback();')).toBe(true);
    expect(callsHook('\t\t//attribute.onUploadCallback();')).toBe(false);
    expect(callsHook('foo();\n\t\t// attribute.onUploadCallback();\nbar();')).toBe(false);
  });

  it('in the installed three neither the native WebGPU backend nor its WebGL2 fallback calls it, and the WebGL backend does', () => {
    // A bump that makes the node path call it would release arrays on a path with no restore listener.
    // `three`'s exports map hides its package.json; its main file is `<root>/build/three.cjs`.
    const root = dirname(dirname(createRequire(import.meta.url).resolve('three')));
    const read = (rel: string): string => readFileSync(`${root}/src/renderers/${rel}`, 'utf8');
    expect(callsHook(read('webgl/WebGLAttributes.js'))).toBe(true);
    expect(callsHook(read('webgpu/utils/WebGPUAttributeUtils.js'))).toBe(false);
    expect(callsHook(read('webgl-fallback/utils/WebGLAttributeUtils.js'))).toBe(false);
  });
});
