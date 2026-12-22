/**
 * The muzzle flash and blast "light" -- real `THREE.PointLight`s now.
 *
 * Under the palette pipeline this was a ramp-index shift baked into every
 * material's shader; a light could not be a light because nothing consumed
 * three.js lighting. Everything world-side is `MeshStandardMaterial` since
 * Phase 0, so an emitter's `light` block (`data/vfx/*.json`: `color`,
 * `intensity`, `radius_tiles`, `decay_ms`) drives a pooled point light.
 *
 * The pool is FIXED at `FLASH_CAPACITY` lights that are always in the scene:
 * three.js compiles the light COUNT into every shader, so toggling `visible`
 * per flash would recompile every material on the first shot of a fight.
 * Idle lights sit at intensity 0.
 *
 * GH-2002: flashes at ONE point are one light. Flashes spawned in the
 * same frame within `FLASH_MERGE_TILES` of each other, with one colour, radius,
 * decay and tag, are summed into a single light (`spawn`), because eight
 * identical lights at one point ARE one light eight times as bright. A squad's
 * barrels are spread by its figure spacing, so a squad is NOT one light: the
 * merge catches coincident flashes only. Identical flashes filled the pool: every other
 * flash, off screen ones included, then evicted one of them and relit an
 * unrelated frame. Overflow now evicts a light whose reach lies wholly outside
 * the camera's frustum before it evicts the oldest, and an off-screen flash
 * that finds a pool of on-screen lights is dropped, not admitted. Lights add,
 * so merging flashes at one point is exact, and a frame whose pool never filled
 * only moves by the tolerance's shift of a merged light.
 *
 * `spawn` allocates nothing (no per-frame allocation): the `FLASH_CAPACITY` records and their `Color`s are made once,
 * a flash is written into a free one and a finished or evicted one goes back, and a colour string is parsed the first
 * time it is seen. Same lights, same order, same numbers as before.
 */
import * as THREE from 'three';

export const FLASH_CAPACITY = 8;
/** GH-2002: two same-frame flashes closer than this (tiles) are one light. The captures that exposed it had a squad's
 *  flashes at ONE point, so the tolerance only has to absorb float noise and a figure's step; it is measured from the
 *  first flash of a merged light, so a chain cannot drift. */
export const FLASH_MERGE_TILES = 0.3;
/** GH-2002: the most flashes one merged light stands for. It is the pool size on purpose: eight identical lights at
 *  one point was what a saturated pool already drew, so a volley the pool could hold looks exactly as before and a
 *  bigger one cannot out-shine it. */
export const FLASH_MERGE_MAX = FLASH_CAPACITY;
/** Emitter `intensity` is 0.3-4.5 across `data/vfx/` (polish VR-22 ranks it by
 *  event: collapse > vehicle kill > shell landing > muzzle flash); point-light intensity
 *  under physically correct lights is candela-ish, so a flash needs an order
 *  of magnitude more to read on a sunlit surface. Judged on screen. */
export const FLASH_INTENSITY_SCALE = 12;
/** World units above the ground the light sits: a rifle's muzzle height. */
export const FLASH_HEIGHT = 0.6;

export interface FlashLightSpec {
  color?: string;
  intensity?: number;
  radius_tiles?: number;
  decay_ms?: number;
}

interface ActiveFlash {
  x: number;
  y: number;
  z: number;
  /** The summed peak of every flash merged into this light (`unitPeak * count`). */
  peak: number;
  /** One flash's own peak, what each merged flash adds. */
  unitPeak: number;
  /** How many flashes this light stands for (1 unless merged, at most `FLASH_MERGE_MAX`). */
  count: number;
  radius: number;
  decayMs: number;
  ageMs: number;
  color: THREE.Color;
  /** GH-748: who spawned it, so one debug layer can zero its own lights. */
  tag: string | null;
  /** The colour as spawned, to compare for a merge (`color` is a THREE.Color). */
  colorHex: string;
}

/** The camera's frustum, when the owner wants eviction to know what is on screen. Asked lazily and at most once a step. */
export type FlashView = () => THREE.Frustum;

export class FlashLightManager {
  readonly lights: readonly THREE.PointLight[];
  /** Live flashes, oldest first. Holds records from `free` only; never more than the pool. */
  private readonly active: ActiveFlash[] = [];
  /** GH-2002: the records a flash is written into. `capacity` of them, made once, each with its own `Color`, so a
   *  `spawn` allocates no `ActiveFlash`, no `Color` and no closure (the no-per-frame-allocation rule). A retired or
   *  evicted flash puts its record back here; a record is never in `active` and `free` at once. */
  private readonly free: ActiveFlash[];
  /** One parsed `THREE.Color` per distinct spawn colour (a handful of palette keys), so `spawn` copies a colour into a
   *  record and never parses a string once the colour has been seen. */
  private readonly parsed = new Map<string, THREE.Color>();
  private viewProvider: FlashView | null = null;
  /** The frustum read for this step's spawns, dropped by `step`. */
  private view: THREE.Frustum | null = null;
  private readonly reach = new THREE.Sphere();

  constructor(capacity = FLASH_CAPACITY) {
    this.free = Array.from({ length: capacity }, () => ({
      x: 0, y: 0, z: 0, peak: 0, unitPeak: 0, count: 0, radius: 0, decayMs: 0, ageMs: 0,
      color: new THREE.Color(), tag: null, colorHex: '',
    }));
    this.lights = Array.from({ length: capacity }, () => {
      const light = new THREE.PointLight(0xffffff, 0, 0.01, 2);
      light.castShadow = false;
      light.visible = true;
      return light;
    });
  }

  get liveCount(): number {
    return this.active.length;
  }

  /** GH-2002: lets an eviction tell a light on screen from one off it. Without a provider nothing is "outside", which is
   *  the old rule: evict the oldest. */
  setView(provider: FlashView | null): void {
    this.viewProvider = provider;
    this.view = null;
  }

  /** True when this flash's whole reach (a sphere of its radius about its light) misses the frustum, so it can relight
   *  nothing the camera sees. */
  private outsideView(x: number, y: number, z: number, radius: number): boolean {
    if (this.viewProvider === null) return false;
    this.view ??= this.viewProvider();
    this.reach.set(this.reach.center.set(x, y, z), radius);
    return !this.view.intersectsSphere(this.reach);
  }

  /** Takes the record at `i` out of `active` (keeping the order) and returns it to the pool. */
  private retire(i: number): void {
    const gone = this.active[i];
    for (let j = i; j < this.active.length - 1; j++) this.active[j] = this.active[j + 1];
    this.active.pop();
    this.free.push(gone);
  }

  addTo(scene: THREE.Object3D): void {
    for (const light of this.lights) scene.add(light);
  }

  spawn(x: number, z: number, groundY: number, spec: FlashLightSpec, colorHex: string, tag: string | null = null): void {
    const decayMs = spec.decay_ms ?? 0;
    if (decayMs <= 0) return;
    // `intensity <= 0`, NOT `Math.round(intensity) <= 0`. The rounding was a
    // ramp-era guard -- under the toon pipeline a flash was an integer number
    // of ramp STEPS, so a spec that rounded to zero steps genuinely did
    // nothing. A `PointLight` has no such quantum: 0.3 candela over 420 ms is
    // a cigarette ember, and dropping it is dropping the effect. No shipped
    // `data/vfx/` emitter actually fell through the old guard at the one call
    // site that reaches this (`ThreeRenderer`'s `fireEmitterFor`, whose
    // lowest intensity is `fire_hmg`'s 0.6 -- which rounds to 1, not 0), so
    // this changes no pixel today; what it removes is a floor at 0.5 that a
    // future sub-candela emitter would have hit silently.
    const intensity = spec.intensity ?? 0;
    if (intensity <= 0) return;
    const y = groundY + FLASH_HEIGHT;
    const radius = Math.max(0.01, spec.radius_tiles ?? 0);
    const unitPeak = intensity * FLASH_INTENSITY_SCALE;
    // GH-2002: the same frame (`ageMs` is still 0, `step` has not run), the same point, the same look: one light.
    for (const f of this.active) {
      if (f.ageMs !== 0 || f.tag !== tag || f.decayMs !== decayMs || f.radius !== radius || f.colorHex !== colorHex) continue;
      if (Math.abs(f.y - y) > FLASH_MERGE_TILES || Math.hypot(f.x - x, f.z - z) > FLASH_MERGE_TILES) continue;
      if (f.unitPeak !== unitPeak) continue;
      // At the cap the flash is dropped, not started as a light of its own: the pool used to hold eight of them and
      // evict the oldest of the identical ones, which drew the same eight.
      if (f.count < FLASH_MERGE_MAX) {
        f.count++;
        f.peak = f.unitPeak * f.count;
      }
      return;
    }
    if (this.active.length >= this.lights.length) {
      // The oldest light whose reach misses the camera goes first; failing that, a newcomer that misses the camera is
      // not admitted over lights that are in it; failing both, the oldest goes, as it always did.
      let victim = -1;
      for (let i = 0; i < this.active.length; i++) {
        const f = this.active[i];
        if (this.outsideView(f.x, f.y, f.z, f.radius)) {
          victim = i;
          break;
        }
      }
      if (victim < 0) {
        if (this.outsideView(x, y, z, radius)) return;
        victim = 0;
      }
      this.retire(victim);
    }
    const rec = this.free.pop();
    if (rec === undefined) return; // a pool of no lights holds no flash
    let color = this.parsed.get(colorHex);
    if (color === undefined) {
      color = new THREE.Color(colorHex);
      this.parsed.set(colorHex, color);
    }
    rec.x = x;
    rec.y = y;
    rec.z = z;
    rec.peak = unitPeak;
    rec.unitPeak = unitPeak;
    rec.count = 1;
    rec.radius = radius;
    rec.decayMs = decayMs;
    rec.ageMs = 0;
    rec.color.copy(color);
    rec.tag = tag;
    rec.colorHex = colorHex;
    this.active.push(rec);
  }

  /** Ages every flash, retires the finished ones, and writes the survivors
   *  into the pool. `sin(progress * PI)`: rise fast, peak at midlife, fall. */
  step(dtMs: number): void {
    this.view = null;
    for (const f of this.active) f.ageMs += dtMs;
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i].ageMs >= this.active[i].decayMs) this.retire(i);
    }
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i];
      const f = this.active[i];
      if (!f) {
        light.intensity = 0;
        continue;
      }
      const progress = Math.min(1, f.ageMs / f.decayMs);
      light.position.set(f.x, f.y, f.z);
      light.color.copy(f.color);
      light.distance = f.radius;
      light.intensity = f.peak * Math.sin(progress * Math.PI);
    }
  }

  /** GH-748: zeroes the pool lights now carrying a flash spawned with `tag`
   *  (the `support-blast` debug layer, applied after `step` as `blast-light`
   *  is). Returns how many it zeroed. */
  zeroTagged(tag: string): number {
    let n = 0;
    for (let i = 0; i < this.lights.length; i++) {
      if (this.active[i]?.tag !== tag) continue;
      this.lights[i].intensity = 0;
      n++;
    }
    return n;
  }

  /** How many live flashes carry `tag`. */
  countTagged(tag: string): number {
    let n = 0;
    for (const f of this.active) if (f.tag === tag) n++;
    return n;
  }

  dispose(): void {
    for (const light of this.lights) light.dispose();
    while (this.active.length > 0) this.retire(this.active.length - 1);
    this.parsed.clear();
  }
}
