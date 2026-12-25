/**
 * GH-3181: a mission's first smoke or fireball is drawn on programs that are already built and pictures that are already on the
 * card.
 *
 * The billows (`units/flipbook-fx.ts`) are two meshes that stay hidden until something spawns a billow, and three builds a program
 * and sends a picture when a mesh is first DRAWN. So the first explosion of a mission, or the first building to fall, paid for both
 * inside its own frame. The fake `WebGLRenderer` below keeps the two ledgers three keeps (programs by material, pictures by texture)
 * and says, for each render, what a visible billow mesh made it build or send there and then. The claim is that the frame of the
 * first billow builds and sends nothing. Real costs are read on Metal by `tools/src/perf/frame-gap-trace.ts` (`+names+cpu`).
 *
 * Falsified by hand, each red: the list is in the commit that added this file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { FLIP_FIRE, FLIP_SMOKE, type FlipbookFx } from './units/flipbook-fx';

interface Ledger {
  /** Materials whose program exists, and how it came to: ahead of a draw, or in a frame. */
  built: Map<string, 'ahead' | 'frame'>;
  /** Textures on the card, the same way. */
  sent: Map<string, 'ahead' | 'frame'>;
  /** What each render had to build or send for a billow mesh, by material name. */
  frames: { built: string[]; sent: string[] }[];
  initCalls: number;
}
const seam = vi.hoisted(() => ({ ledger: null as unknown }));
const ledger = (): Ledger => seam.ledger as Ledger;

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  const flipbook = (o: THREE.Object3D): THREE.ShaderMaterial | null => {
    const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
    return (o as THREE.Mesh).isMesh === true && m !== undefined && !Array.isArray(m) && m.name.startsWith('rl-flipbook') ? m : null;
  };
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { type: actual.PCFShadowMap, enabled: false };
    info = { programs: [] as { id: number }[] };
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
    getRenderTarget(): null {
      return null;
    }
    setRenderTarget(): void {}
    /** As three's own: every mesh under `root`, hidden or not, gets its program. No picture is sent. */
    compile(root: THREE.Object3D): void {
      const l = seam.ledger as Ledger;
      root.traverse((o) => {
        const m = flipbook(o);
        if (m === null || l.built.has(m.uuid)) return;
        l.built.set(m.uuid, 'ahead');
        this.info.programs.push({ id: this.info.programs.length });
      });
    }
    initTexture(texture: THREE.Texture): void {
      const l = seam.ledger as Ledger;
      l.initCalls++;
      if (!l.sent.has(texture.uuid)) l.sent.set(texture.uuid, 'ahead');
    }
    /** As three's own: only a VISIBLE mesh is drawn, and a first draw builds its program and sends the pictures its uniforms hold. */
    render(scene: THREE.Scene): void {
      const l = seam.ledger as Ledger;
      const frame = { built: [] as string[], sent: [] as string[] };
      scene.traverseVisible((o) => {
        const m = flipbook(o);
        if (m === null) return;
        if (!l.built.has(m.uuid)) {
          l.built.set(m.uuid, 'frame');
          frame.built.push(m.name);
        }
        for (const u of Object.values(m.uniforms)) {
          const t = u.value as THREE.Texture | null;
          if (t === null || typeof t !== 'object' || t.isTexture !== true || l.sent.has(t.uuid)) continue;
          l.sent.set(t.uuid, 'frame');
          frame.sent.push(m.name);
        }
      });
      l.frames.push(frame);
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};
const OPTS: RendererOptions = {
  background: '#14150F',
  teamColors: ['#C8B494', '#6E7449', '#8E9491'],
  hullColors: ['#8F9464', '#6E7449', '#4E5433'],
  infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
  groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
  terrainTones: TONES,
  tracerColors: ['#F2E8D5', '#E6D8BE'],
  shellColors: ['#FFB43C', '#E8541E'],
  flashColor: '#F2E8D5',
  nearMissColor: '#6E7449',
  interceptColor: '#8E9491',
};

function setUp() {
  seam.ledger = { built: new Map(), sent: new Map(), frames: [], initCalls: 0 } satisfies Ledger;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const renderer = new ThreeRenderer(sim, OPTS);
  const flipbook = (renderer as unknown as { flipbook: FlipbookFx }).flipbook;
  renderer.snapshot();
  renderer.snapshot();
  const frame = (): { built: string[]; sent: string[] } => {
    renderer.frame(1, 16);
    return ledger().frames[ledger().frames.length - 1];
  };
  const fire = new THREE.Texture();
  const smoke = new THREE.Texture();
  /** The two pictures land, as the unawaited load does. */
  const land = (): void => flipbook.setAtlases(fire, smoke);
  /** A fireball and its smoke, as a shell landing or a falling building spawns them. */
  const billow = (): void => {
    flipbook.spawn({ x: 11, y: 0, z: 11, durationMs: 2000, scale: 3, type: FLIP_FIRE });
    flipbook.spawn({ x: 11, y: 0, z: 11, durationMs: 2000, scale: 3, type: FLIP_SMOKE });
  };
  return { renderer, flipbook, frame, land, billow, fire, smoke };
}

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('GH-3181: the first frame builds the billow programs and sends their pictures', () => {
  it('the first billow of a mission builds no program and sends no picture in its own frame', () => {
    const g = setUp();
    g.land();
    g.frame();
    expect([...ledger().built.values()]).toEqual(['ahead', 'ahead']);
    expect(ledger().sent.get(g.fire.uuid)).toBe('ahead');
    expect(ledger().sent.get(g.smoke.uuid)).toBe('ahead');
    g.billow();
    const f = g.frame();
    expect(g.flipbook.meshes.map((m) => m.visible)).toEqual([true, true]); // both are really drawn in that frame
    expect(f).toEqual({ built: [], sent: [] });
  });

  it('without the warm that frame builds both programs and sends both pictures (the check can fail)', () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const g = setUp();
    g.land();
    g.frame();
    expect(ledger().built.size).toBe(0);
    expect(ledger().sent.size).toBe(0);
    g.billow();
    const f = g.frame();
    expect(f.built.sort()).toEqual(['rl-flipbook-fire', 'rl-flipbook-smoke']);
    expect(f.sent.length).toBe(2);
  });

  it('pictures that land after the first frame are sent in the first frame that has them, and the programs did not wait', () => {
    const g = setUp();
    g.frame();
    expect([...ledger().built.values()]).toEqual(['ahead', 'ahead']);
    expect(ledger().sent.size).toBe(0);
    g.frame();
    expect(ledger().initCalls).toBe(0);
    g.land();
    g.frame();
    expect([...ledger().sent.values()]).toEqual(['ahead', 'ahead']);
    g.billow();
    expect(g.frame()).toEqual({ built: [], sent: [] });
  });

  it('they are sent once, not every frame', () => {
    const g = setUp();
    g.land();
    g.frame();
    g.frame();
    g.frame();
    expect(ledger().initCalls).toBe(2);
  });

  it('the warm draws nothing: with no billow alive both meshes stay hidden', () => {
    const g = setUp();
    g.land();
    g.frame();
    expect(g.flipbook.meshes.map((m) => m.visible)).toEqual([false, false]);
    expect(ledger().frames.every((f) => f.built.length === 0 && f.sent.length === 0)).toBe(true);
  });
});
