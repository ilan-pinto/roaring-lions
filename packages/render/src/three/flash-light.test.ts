import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FlashLightManager, FLASH_CAPACITY, FLASH_INTENSITY_SCALE, FLASH_HEIGHT, FLASH_MERGE_MAX, FLASH_MERGE_TILES } from './flash-light';

const spec = { intensity: 3.5, radius_tiles: 7, decay_ms: 500 };

describe('FlashLightManager (point-light pool)', () => {
  it('owns FLASH_CAPACITY lights, all always in the scene at zero intensity when idle', () => {
    const m = new FlashLightManager();
    const scene = new THREE.Scene();
    m.addTo(scene);
    expect(m.lights).toHaveLength(FLASH_CAPACITY);
    expect(scene.children.filter((c) => (c as THREE.PointLight).isPointLight)).toHaveLength(FLASH_CAPACITY);
    for (const l of m.lights) {
      expect(l.intensity).toBe(0);
      expect(l.visible).toBe(true); // a changing light COUNT recompiles every material
      expect(l.castShadow).toBe(false);
    }
  });

  it('spawns nothing without decay_ms or at intensity 0, but a FRACTIONAL intensity is a light', () => {
    // The rule changed on 2026-09-15: the guard was `Math.round(intensity) <=
    // 0`, a leftover from the toon era's integer ramp STEPS, and it silently
    // discarded the 0.3 of `cigarette_ember` (since deleted) -- an emitter that declares a light
    // and got none. A `PointLight` is continuous, so the only meaningless
    // intensity is a non-positive one.
    const m = new FlashLightManager();
    m.spawn(1, 2, 0, { intensity: 3 }, '#FFB43C'); // no decay_ms
    m.spawn(1, 2, 0, { intensity: 0, radius_tiles: 0.5, decay_ms: 420 }, '#FFB43C');
    m.spawn(1, 2, 0, { intensity: -1, radius_tiles: 0.5, decay_ms: 420 }, '#FFB43C');
    expect(m.liveCount).toBe(0);
    // The numbers `cigarette_ember` shipped (the emitter is deleted).
    m.spawn(1, 2, 0, { intensity: 0.3, radius_tiles: 0.5, decay_ms: 420 }, '#FFB43C');
    expect(m.liveCount).toBe(1);
    m.step(210);
    expect(m.lights[0].intensity).toBeCloseTo(0.3 * FLASH_INTENSITY_SCALE, 6);
  });

  it('a live flash drives one light: position above ground, colour, distance, peak at midlife, gone after decay', () => {
    const m = new FlashLightManager();
    m.spawn(4, 6, 0.5, spec, '#FFB43C');
    expect(m.liveCount).toBe(1);
    m.step(250);
    const l = m.lights[0];
    expect(l.position.toArray()).toEqual([4, 0.5 + FLASH_HEIGHT, 6]);
    expect(l.color.getHexString().toUpperCase()).toBe('FFB43C');
    expect(l.distance).toBe(7);
    expect(l.intensity).toBeCloseTo(3.5 * FLASH_INTENSITY_SCALE, 6);
    m.step(300);
    expect(m.liveCount).toBe(0);
    expect(l.intensity).toBe(0);
  });

  it('evicts the OLDEST flash past capacity, keeping the newest', () => {
    const m = new FlashLightManager();
    for (let i = 0; i < FLASH_CAPACITY + 1; i++) m.spawn(i, 0, 0, spec, '#FFB43C');
    expect(m.liveCount).toBe(FLASH_CAPACITY);
    m.step(250);
    const xs = m.lights.map((l) => l.position.x).sort((a, b) => a - b);
    expect(xs[0]).toBe(1); // x=0 (the oldest) was evicted
  });

  // GH-2002: flashes at one point are one light, and an eviction knows what the camera sees.
  describe('merging and eviction (GH-2002)', () => {
    const volley = { intensity: 1.2, radius_tiles: 1, decay_ms: 90 }; // a muzzle flash: peak 14.4, as in the captures
    /** A box over x in [0, 10] and height y in [0, 10], z in [-100, 100]: a flash's light sits at y = groundY + FLASH_HEIGHT, inside it, so a light 1 tile wide is in or out by its x. */
    const box = (): THREE.Frustum => new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeOrthographic(0, 10, 10, 0, -100, 100));
    const sumAt = (m: FlashLightManager): number => m.lights.reduce((n, l) => n + l.intensity, 0);

    it('one squad volley (eight same-frame flashes at one point) is ONE light of the summed peak', () => {
      const m = new FlashLightManager();
      for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(24.39, 32.5, 0, volley, '#FFB43C');
      expect(m.liveCount).toBe(1);
      m.step(45); // midlife: sin(pi/2) = 1
      expect(m.lights[0].intensity).toBeCloseTo(FLASH_CAPACITY * 1.2 * FLASH_INTENSITY_SCALE, 6);
      expect(m.lights.slice(1).every((l) => l.intensity === 0)).toBe(true);
    });

    it('the merged peak is capped at FLASH_MERGE_MAX flashes: a bigger volley is the same light, the extras are dropped', () => {
      const m = new FlashLightManager();
      for (let i = 0; i < 30; i++) m.spawn(5, 5, 0, volley, '#FFB43C');
      expect(m.liveCount).toBe(1);
      m.step(45);
      expect(m.lights[0].intensity).toBeCloseTo(FLASH_MERGE_MAX * 1.2 * FLASH_INTENSITY_SCALE, 6);
    });

    it('flashes that differ in frame, place, tag, colour, radius, decay or peak stay separate lights', () => {
      const m = new FlashLightManager();
      m.spawn(5, 5, 0, volley, '#FFB43C');
      m.spawn(5 + FLASH_MERGE_TILES * 1.01, 5, 0, volley, '#FFB43C'); // a hair too far
      m.spawn(5, 5, 0, volley, '#FFB43C', 'support-blast'); // another tag
      m.spawn(5, 5, 0, volley, '#FF0000'); // another colour
      m.spawn(5, 5, 0, { ...volley, radius_tiles: 2 }, '#FFB43C');
      m.spawn(5, 5, 0, { ...volley, decay_ms: 120 }, '#FFB43C');
      m.spawn(5, 5, 0, { ...volley, intensity: 2 }, '#FFB43C');
      expect(m.liveCount).toBe(7);
      m.step(10);
      m.spawn(5, 5, 0, volley, '#FFB43C'); // the next frame: the first light has aged, so this is its own
      expect(m.liveCount).toBe(8);
    });

    it('a squad spread 0.5 tiles apart (a figure spacing) stays eight lights: the tolerance does not fuse barrels', () => {
      const m = new FlashLightManager();
      for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(2 + i * 0.5, 5, 0, volley, '#FFB43C');
      expect(m.liveCount).toBe(FLASH_CAPACITY);
    });

    it('an off-screen flash added to a full pool of one volley moves no on-screen light (the GH-2002 witness)', () => {
      const lightAt4 = (extra: boolean): { at4: number; total: number } => {
        const m = new FlashLightManager();
        m.setView(box);
        for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(4, 4, 0, volley, '#FFB43C');
        if (extra) m.spawn(60, 40, 0, { intensity: 4.5, radius_tiles: 3, decay_ms: 420 }, '#FFB43C');
        m.step(16.7);
        return { at4: m.lights.find((l) => l.position.x === 4)?.intensity ?? 0, total: sumAt(m) };
      };
      const without = lightAt4(false);
      const withExtra = lightAt4(true);
      expect(without.at4).toBeGreaterThan(0);
      expect(withExtra.at4).toBe(without.at4); // the on-screen light is exactly what it was
      expect(withExtra.total).toBeGreaterThan(without.total); // and the off-screen flash is in the pool, there being room
    });

    it('a full pool evicts a light outside the frustum before the oldest, and the oldest on-screen one otherwise', () => {
      const m = new FlashLightManager();
      m.setView(box);
      const one = { intensity: 1, radius_tiles: 1, decay_ms: 500 };
      m.spawn(1, 5, 0, one, '#FFB43C'); // the oldest, on screen
      m.spawn(50, 5, 0, one, '#FFB43C'); // off screen
      for (let i = 2; i < FLASH_CAPACITY; i++) m.spawn(1 + i, 5, 0, one, '#FFB43C');
      expect(m.liveCount).toBe(FLASH_CAPACITY);
      m.spawn(9, 9, 0, one, '#FFB43C'); // on screen: evicts the off-screen light, not the oldest
      m.step(250);
      const xs = m.lights.map((l) => l.position.x);
      expect(xs).not.toContain(50);
      expect(xs).toContain(1);
      expect(m.liveCount).toBe(FLASH_CAPACITY);
      m.spawn(8.5, 9, 0, one, '#FFB43C'); // all on screen now: the oldest (x = 1) goes, as before
      m.step(1);
      expect(m.lights.map((l) => l.position.x)).not.toContain(1);
    });

    it('with several lights off screen, the OLDEST of them is the one evicted (the loop is findIndex)', () => {
      const m = new FlashLightManager();
      m.setView(box);
      const one = { intensity: 1, radius_tiles: 1, decay_ms: 500 };
      m.spawn(1, 5, 0, one, '#FFB43C');
      m.spawn(50, 5, 0, one, '#FFB43C'); // off screen, older
      m.spawn(60, 5, 0, one, '#FFB43C'); // off screen, newer
      for (let i = 3; i < FLASH_CAPACITY; i++) m.spawn(1 + i, 5, 0, one, '#FFB43C');
      m.spawn(9, 9, 0, one, '#FFB43C');
      m.step(1);
      const xs = m.lights.map((l) => l.position.x);
      expect(xs).not.toContain(50);
      expect(xs).toContain(60);
    });

    it('an off-screen flash that finds the pool full of on-screen lights is not admitted', () => {
      const m = new FlashLightManager();
      m.setView(box);
      const one = { intensity: 1, radius_tiles: 1, decay_ms: 500 };
      for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(1 + i, 5, 0, one, '#FFB43C');
      m.spawn(50, 5, 0, one, '#FFB43C');
      m.step(250);
      const xs = m.lights.map((l) => l.position.x).sort((a, b) => a - b);
      expect(xs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('a flash whose reach overlaps the frustum counts as on screen (the sphere, not the point)', () => {
      const m = new FlashLightManager();
      m.setView(box);
      const wide = { intensity: 1, radius_tiles: 4, decay_ms: 500 };
      m.spawn(13, 5, 0, wide, '#FFB43C'); // 3 tiles past the edge, reach 4: it lights the screen's edge
      for (let i = 1; i < FLASH_CAPACITY; i++) m.spawn(1 + i, 5, 0, { ...wide, radius_tiles: 1 }, '#FFB43C');
      m.spawn(9, 9, 0, { ...wide, radius_tiles: 1 }, '#FFB43C'); // nothing is outside: the oldest, the wide one, goes
      m.step(1);
      expect(m.lights.map((l) => l.position.x)).not.toContain(13);
    });

    it('asks for the view at most once a step, and only when the pool is full', () => {
      const m = new FlashLightManager();
      let asked = 0;
      m.setView(() => { asked++; return box(); });
      const one = { intensity: 1, radius_tiles: 1, decay_ms: 500 };
      for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(1 + i, 5, 0, one, '#FFB43C');
      expect(asked).toBe(0);
      m.spawn(9, 9, 0, one, '#FFB43C');
      m.spawn(9.5, 9, 0, one, '#FFB43C');
      expect(asked).toBe(1);
      m.step(1);
      m.spawn(9, 8, 0, one, '#FFB43C');
      expect(asked).toBe(2);
    });
  });

  // GH-2002 follow-up: `spawn` allocates nothing, so the records (and their Colors) are the same objects for ever.
  describe('allocation-free spawn (records are pooled)', () => {
    interface Rec { color: THREE.Color }
    interface Inner { active: Rec[]; free: Rec[] }
    const inner = (m: FlashLightManager): Inner => m as unknown as Inner;
    const every = (m: FlashLightManager): Rec[] => [...inner(m).active, ...inner(m).free];
    const one = { intensity: 1, radius_tiles: 1, decay_ms: 100 };

    it('the pool is FLASH_CAPACITY records made up front, each with its own Color', () => {
      const m = new FlashLightManager();
      const recs = every(m);
      expect(recs).toHaveLength(FLASH_CAPACITY);
      expect(new Set(recs).size).toBe(FLASH_CAPACITY);
      expect(new Set(recs.map((r) => r.color)).size).toBe(FLASH_CAPACITY);
    });

    it('spawn, retire and evict only ever move the same record objects (and their Colors) between live and free', () => {
      const m = new FlashLightManager();
      const before = every(m);
      const colors = before.map((r) => r.color);
      // 3 full rounds: fill, overflow (evicts the oldest), let them all expire, again.
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i < FLASH_CAPACITY + 4; i++) m.spawn(i, 0, 0, one, i % 2 ? '#FFB43C' : '#FF0000');
        expect(m.liveCount).toBe(FLASH_CAPACITY);
        expect(inner(m).free).toHaveLength(0);
        m.step(150);
        expect(m.liveCount).toBe(0);
        expect(inner(m).free).toHaveLength(FLASH_CAPACITY);
      }
      const after = every(m);
      expect(after).toHaveLength(FLASH_CAPACITY);
      for (const r of after) expect(before).toContain(r); // no record is new
      for (const r of after) expect(colors).toContain(r.color); // and none has a new Color
    });

    it('a recycled record is fully rewritten: no colour, count or tag of its last flash survives', () => {
      const m = new FlashLightManager();
      for (let i = 0; i < FLASH_CAPACITY; i++) m.spawn(5, 5, 0, one, '#FF0000', 'support-blast');
      expect(m.countTagged('support-blast')).toBe(1);
      m.step(150); // all gone
      m.spawn(5, 5, 0, one, '#00FF00'); // reuses a record that was red, merged and tagged
      m.step(50);
      expect(m.liveCount).toBe(1);
      expect(m.countTagged('support-blast')).toBe(0);
      expect(m.lights[0].color.getHexString().toUpperCase()).toBe('00FF00');
      expect(m.lights[0].intensity).toBeCloseTo(1 * FLASH_INTENSITY_SCALE, 5); // count 1, not the old 8
    });

    it('dispose returns every record to the pool', () => {
      const m = new FlashLightManager();
      m.spawn(1, 1, 0, one, '#FFB43C');
      m.dispose();
      expect(m.liveCount).toBe(0);
      expect(inner(m).free).toHaveLength(FLASH_CAPACITY);
    });
  });
});
