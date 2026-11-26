import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, paletteColor, type MapJson } from '../../../data/src/index';
import { maps } from '../../../data/src/content';
import { rendererOptionsFor } from '../../../app/src/renderer-options';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from './fake-gl';
import { attributeBytes, isReleased, releaseAfterUpload } from './array-release';
import { composeTerrainFrom, type ComposedTerrainBuild } from './ThreeRenderer';
import { ChunkedMeshLayer } from './terrain/chunk-layer';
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
    layer.update(build.state.ground, null);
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
    layer.update(small.build.state.ground, null);
    const mesh = scene.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh) as THREE.Mesh;
    const r = renderer();
    r.render(scene, new THREE.OrthographicCamera(-50, 50, 50, -50, -1000, 1000));
    expect((mesh.geometry.attributes.position as THREE.BufferAttribute).array).not.toBeNull();
    expect(small.build.state.ground.mesh.positions.length).toBeGreaterThan(0);
  }, 60_000);

  it('a splice after the release still works: a rebuilt chunk is a new geometry, released in its turn', () => {
    const scene = new THREE.Scene();
    const layer = new ChunkedMeshLayer(scene, 'ground', new THREE.MeshBasicMaterial(), true, (d, o) => toGeometry(d, o));
    layer.update(build.state.ground, null);
    const r = renderer();
    const cam = new THREE.OrthographicCamera(-width, width, height, -height, -1000, 1000);
    cam.position.set(width / 2, 100, height / 2);
    cam.lookAt(width / 2, 0, height / 2);
    r.render(scene, cam);
    const dirty = new Uint8Array(width * height);
    dirty[10 * width + 10] = 1;
    expect(layer.update(build.state.ground, dirty)).toBe(1);
    const fresh = rows(layer).filter((a) => !isReleased(a));
    expect(fresh.length).toBeGreaterThan(4);
    expect(fresh.every((a) => a.array !== null)).toBe(true);
    r.render(scene, cam);
    expect(rows(layer).every((a) => isReleased(a))).toBe(true);
  }, 120_000);
});
