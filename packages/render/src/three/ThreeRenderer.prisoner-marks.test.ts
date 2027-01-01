/**
 * GH-3245 and GH-3251: a prisoner wears a NEUTRAL ring and no enemy marker; a pinned enemy who still fights keeps both of his.
 *
 * Through the REAL `updateOverlays`, on `ThreeRenderer.selection-ring.test.ts`'s fixture. The prisoner is made by the sim's
 * own rule (`enableSurrender`: a broken man our squad stands beside), never by writing the column. The two men are the same
 * type on the same side, two tiles apart, so nothing but the surrender can part them. The colours are literals.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, encodeSim, fx, restoreSim, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { cachedHexToLinear, type OverlayBatch } from './units/overlays';
import type { RingPlacement, SelectionRingBatch } from './units/selection-ring';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    render(): void {}
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

type Triple = [own: string, hostile: string, neutral: string];
/** The default set's shape, and a colour-vision set in which all three differ from it. */
const DEFAULT: Triple = ['#2F6FD9', '#C8402A', '#8E9491'];
const OTHER_SET: Triple = ['#0F9ED5', '#E0A000', '#D9D2C0'];

function makeOpts(): RendererOptions {
  return {
    background: '#14150F',
    teamColors: DEFAULT,
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#B8FF5A'],
    terrainTones: TONES,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
  };
}

const RIFLES: UnitTypeJson = {
  id: 'marks_rifles',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};

/** The same men, who go down wounded where they stand instead of dying. */
const WOUNDABLE: UnitTypeJson = { ...RIFLES, hull: { ...RIFLES.hull, wounds: { wound_chance: 1, bleed_s: 60, type: 'marks_rifles', in_place: true } } };

/** The same men armed, for the range area a selected man shows. A feeble gun, so that our unarmed squad outlives the wait. */
const ARMED: UnitTypeJson = {
  ...RIFLES,
  id: 'marks_armed',
  weapons: [
    { id: 'rifles', type: 'small_arms', range_tiles: 9, effective_range_tiles: 7, accuracy: 0.1, penetration: 1, damage: 1, suppression: 0, rof_per_min: 6 },
  ],
};

interface Priv {
  overlayBatch: OverlayBatch;
  selectionRing: SelectionRingBatch;
  teamRing: SelectionRingBatch;
  woundRing: SelectionRingBatch;
  fireLinkPulses: { target: number; bornS: number }[];
  fireLinkClockS: number;
  meshUnitEntities: Map<number, { root: THREE.Object3D }>;
  fireLinkFlashes: { target: number; startS: number }[];
  stepFireLinkFlashes(): void;
  stepPrisonerOutlines(): void;
  silhouetteMaterialFor(side: number): THREE.MeshBasicMaterial;
  isVisible(x: number, y: number): boolean;
  updateOverlays(alpha: number): void;
}

function makeSim(unit: UnitTypeJson = RIFLES): { sim: Sim; guard: number; prisoner: number; pinned: number } {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const rifles = sim.addUnitType(unit);
  // Our squad is never armed: a shot landing on the broken man would keep him from giving up.
  const guard = sim.spawn(unit === ARMED ? sim.addUnitType(RIFLES) : rifles, 0, fx.from(6.5), fx.from(6.5));
  const prisoner = sim.spawn(rifles, 1, fx.from(8), fx.from(6.5));
  const pinned = sim.spawn(rifles, 1, fx.from(10.5), fx.from(6.5));
  sim.enableSurrender();
  return { sim, guard, prisoner, pinned };
}

/** Our squad stands 1.5 tiles off: the first man breaks and gives himself up, the second is only pinned. */
function surrendered(unit: UnitTypeJson = RIFLES): ReturnType<typeof makeSim> {
  return giveUp(makeSim(unit));
}

function giveUp(w: ReturnType<typeof makeSim>): ReturnType<typeof makeSim> {
  const { sim, prisoner, pinned } = w;
  for (let t = 0; t < 400 && !sim.isPrisoner(prisoner); t++) {
    sim.identifyTo(0, prisoner);
    if (sim.state.routed[prisoner] === 0) sim.debugSuppress(prisoner, fx.from(2));
    sim.tick();
  }
  for (let t = 0; t < 3; t++) {
    sim.identifyTo(0, pinned);
    sim.debugSuppress(pinned, fx.from(2));
    sim.tick();
  }
  expect([sim.state.prisoner[prisoner], sim.state.alive[prisoner]]).toEqual([1, 1]);
  expect([sim.state.prisoner[pinned], sim.state.pinned[pinned], sim.state.routed[pinned]]).toEqual([0, 1, 0]);
  return w;
}

function draw(w: ReturnType<typeof makeSim>, colors: Triple = DEFAULT, selection: number[] = []) {
  const renderer = new ThreeRenderer(w.sim, makeOpts());
  const priv = renderer as unknown as Priv;
  renderer.snapshot();
  renderer.snapshot();
  priv.isVisible = () => true;
  if (colors !== DEFAULT) renderer.setTeamColors(colors, () => '#14150F');
  renderer.selection = selection;
  const rings = new Map<number, RingPlacement['color']>();
  for (const batch of [priv.teamRing, priv.selectionRing, priv.woundRing]) {
    const real = batch.push.bind(batch);
    vi.spyOn(batch, 'push').mockImplementation((p, sampleY, key, ...arc) => {
      rings.set(key ?? -1, [...p.color] as unknown as RingPlacement['color']);
      return real(p, sampleY, key, ...arc);
    });
  }
  const triangle = vi.spyOn(priv.overlayBatch, 'triangle');
  priv.updateOverlays(1);
  /** The overlay triangles whose anchor stands on entity `id`: the only ones on an unarmed man are his marker. */
  const marker = (id: number): string[] =>
    triangle.mock.calls.filter((c) => Math.abs((c[0] as readonly number[])[0] - fx.toNumber(w.sim.state.posX[id])) < 0.6).map((c) => c[2]);
  return { renderer, priv, rings, marker };
}

describe('a prisoner is drawn as neutral (GH-3245)', () => {
  it.each([['the default set', DEFAULT], ['another colour-vision set', OTHER_SET]] as const)('his ring is the neutral colour, the pinned man keeps the hostile one: %s', (_, set) => {
    const w = surrendered();
    const { rings } = draw(w, [...set] as Triple);
    expect(rings.get(w.prisoner)).toEqual(cachedHexToLinear(set[2]));
    expect(rings.get(w.pinned)).toEqual(cachedHexToLinear(set[1]));
    expect(rings.get(w.guard)).toEqual(cachedHexToLinear(set[0]));
  });

  it('no marker stands over him; the pinned man keeps his', () => {
    const w = surrendered();
    const { marker } = draw(w);
    expect(marker(w.prisoner)).toEqual([]);
    expect(marker(w.pinned)).toContain(DEFAULT[1]);
  });

  it('his SELECTED ring is neutral too', () => {
    const w = surrendered();
    const one = draw(w, DEFAULT, [w.prisoner]);
    expect(one.rings.get(w.prisoner)).toEqual(cachedHexToLinear(DEFAULT[2]));
    expect(draw(w, DEFAULT, [w.pinned]).rings.get(w.pinned)).toEqual(cachedHexToLinear(DEFAULT[1]));
  });

  it('the ring that answers an attack order on him is neutral too', () => {
    const w = surrendered();
    const { priv } = draw(w);
    const ellipse = vi.spyOn(priv.overlayBatch, 'ellipseRing');
    const pulse = (target: number): string[] => {
      ellipse.mockClear();
      priv.fireLinkPulses = [{ target, bornS: priv.fireLinkClockS - 0.1 }];
      priv.updateOverlays(1);
      return ellipse.mock.calls.map((c) => c[4]);
    };
    expect(pulse(w.pinned)).toContain(DEFAULT[1]);
    expect(pulse(w.prisoner)).toContain(DEFAULT[2]);
    expect(pulse(w.prisoner)).not.toContain(DEFAULT[1]);
  });

  it('shot down and wounded, his wounded ring is neutral; a wounded enemy keeps the hostile one', () => {
    const w = surrendered(WOUNDABLE);
    for (const id of [w.prisoner, w.pinned]) w.sim.debugSplash(w.sim.state.posX[id], w.sim.state.posY[id], fx.from(0.5), fx.from(400), 0, -1, -1);
    w.sim.tick();
    expect([w.prisoner, w.pinned].map((id) => [w.sim.isDown(id), w.sim.isPrisoner(id), w.sim.state.alive[id]])).toEqual([[true, true, 1], [true, false, 1]]);
    const { rings, priv } = draw(w);
    expect(priv.woundRing.count).toBe(2);
    expect(rings.get(w.prisoner)).toEqual(cachedHexToLinear(DEFAULT[2]));
    expect(rings.get(w.pinned)).toEqual(cachedHexToLinear(DEFAULT[1]));
  });

  it('a mission loaded from a save draws him the same, though this renderer never saw him give up', () => {
    const w = surrendered();
    const bytes = encodeSim(w.sim);
    const loaded = makeSim();
    restoreSim(loaded.sim, bytes);
    const { rings, marker } = draw(loaded);
    expect(rings.get(loaded.prisoner)).toEqual(cachedHexToLinear(DEFAULT[2]));
    expect(marker(loaded.prisoner)).toEqual([]);
    expect(rings.get(loaded.pinned)).toEqual(cachedHexToLinear(DEFAULT[1]));
    expect(marker(loaded.pinned)).toContain(DEFAULT[1]);
  });
});

describe('nothing else on a prisoner reads as an enemy (GH-3251)', () => {
  /** A stand-in body for each man, wearing the outline his side is given when his figure is first stood up. */
  function bodies(w: ReturnType<typeof makeSim>, colors: Triple = DEFAULT) {
    const renderer = new ThreeRenderer(w.sim, { ...makeOpts(), resolveColor: (key: string) => ({ 'team.kedem': colors[0], 'team.hostile': colors[1] })[key] ?? colors[2] });
    const priv = renderer as unknown as Priv;
    if (colors !== DEFAULT) renderer.setTeamColors(colors, (key) => ({ 'team.kedem': colors[0], 'team.hostile': colors[1] })[key] ?? colors[2]);
    const mesh = new Map<number, THREE.Mesh>();
    for (const id of [w.prisoner, w.pinned]) {
      const root = new THREE.Group();
      const m = new THREE.Mesh(new THREE.BufferGeometry(), priv.silhouetteMaterialFor(w.sim.state.side[id]));
      m.userData.rl_silhouette = true;
      const skin = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#123456' }));
      root.add(m, skin);
      priv.meshUnitEntities.set(id, { root });
      mesh.set(id, m);
    }
    const hex = (id: number): string => '#' + ((mesh.get(id) as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHexString().toUpperCase();
    const skin = (id: number): string => (((priv.meshUnitEntities.get(id) as { root: THREE.Object3D }).root.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHexString();
    const frame = (): void => { priv.stepFireLinkFlashes(); priv.stepPrisonerOutlines(); };
    const done = (): void => { priv.meshUnitEntities.clear(); renderer.dispose(); };
    return { priv, hex, skin, frame, done };
  }

  it.each([['the default set', DEFAULT], ['another colour-vision set', OTHER_SET]] as const)('his outline behind a wall is neutral, the pinned man keeps the hostile one: %s', (_, set) => {
    const w = surrendered();
    const b = bodies(w, [...set] as Triple);
    b.frame();
    expect(b.hex(w.prisoner)).toBe(set[2]);
    expect(b.hex(w.pinned)).toBe(set[1]);
    expect(b.skin(w.prisoner)).toBe('123456'); // the outline alone: his body is not touched
    b.done();
  });

  it('his outline turns when he gives up, not before: drawn as an enemy first, neutral after', () => {
    const w = makeSim();
    const b = bodies(w);
    w.sim.debugSuppress(w.prisoner, fx.from(2));
    w.sim.tick();
    b.frame();
    expect([w.sim.state.pinned[w.prisoner], b.hex(w.prisoner)]).toEqual([1, DEFAULT[1]]);
    giveUp(w);
    b.frame();
    expect([b.hex(w.prisoner), b.hex(w.pinned)]).toEqual([DEFAULT[2], DEFAULT[1]]);
    b.done();
  });

  it('the flash of a hit on him is neutral, and so is what he wears after it', () => {
    const w = surrendered();
    const b = bodies(w);
    b.priv.fireLinkFlashes = [w.prisoner, w.pinned].map((target) => ({ target, startS: 0 }));
    b.priv.fireLinkClockS = 0.01;
    b.frame();
    expect([b.hex(w.prisoner), b.hex(w.pinned)]).toEqual([DEFAULT[2], DEFAULT[1]]);
    b.priv.fireLinkClockS = 99;
    b.frame();
    expect([b.hex(w.prisoner), b.hex(w.pinned)]).toEqual([DEFAULT[2], DEFAULT[1]]);
    b.done();
  });

  it('every frame asks, after the hit flashes are stepped', () => {
    const renderer = new ThreeRenderer(makeSim().sim, makeOpts());
    const calls: string[] = [];
    vi.spyOn(renderer as unknown as Priv, 'stepFireLinkFlashes').mockImplementation(() => void calls.push('flashes'));
    vi.spyOn(renderer as unknown as Priv, 'stepPrisonerOutlines').mockImplementation(() => void calls.push('prisoners'));
    renderer.snapshot();
    renderer.frame(1, 0);
    expect(calls).toEqual(['flashes', 'prisoners']);
    renderer.dispose();
  });

  it('selected, he shows no range area; the pinned man still shows his', () => {
    const w = surrendered(ARMED);
    expect(draw(w, DEFAULT, [w.pinned]).renderer.overlayCensus.envelopes).toBe(1);
    expect(draw(w, DEFAULT, [w.prisoner]).renderer.overlayCensus.envelopes).toBe(0);
  });
});
