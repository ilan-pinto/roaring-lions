import type { ParticleSpec, Range } from './emitters';

function pick(r: Range | undefined, fallback: number, rand: () => number = Math.random): number {
  if (r === undefined) return fallback;
  if (typeof r === 'number') return r;
  return r[0] + rand() * (r[1] - r[0]);
}

/**
 * Optional determinism for one `spawn()` call (GH-391). `rand` replaces
 * `Math.random` for every roll of that call, and `ageSec` places the
 * particles as if they had been emitted that long ago -- both exist so a
 * caller can date an emission off the SIM clock and make the frozen frame a
 * pure function of sim time. Absent, `spawn` is exactly what it always was.
 * Burst path only: an `emit_over_ms` trickle keeps its own clock.
 */
export interface SpawnDeterminism {
  rand: () => number;
  ageSec: number;
}

const AGE_SUBSTEP_SEC = 0.05;

/** Sample a stepped curve. Stepped, not interpolated: interpolating palette
 *  colours would generate off-palette values the art gate rejects. */
export function sampleStep<T>(curve: T[] | undefined, t: number, fallback: T): T {
  if (!curve || curve.length === 0) return fallback;
  const i = Math.min(curve.length - 1, Math.floor(t * curve.length));
  return curve[i];
}

/** Sample a numeric curve with linear interpolation across its whole span.
 *  Unlike sampleStep, this is for continuous ramps (alpha, size) rather than
 *  palette-quantised colours: stepping those makes every 2-entry fade snap
 *  instead of fading, and every growth curve only take effect for the
 *  invisible second half of a particle's life. */
export function sampleLerp(curve: number[] | undefined, t: number, fallback: number): number {
  if (!curve || curve.length === 0) return fallback;
  if (curve.length === 1) return curve[0];
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  const span = (curve.length - 1) * clamped;
  const i = Math.min(curve.length - 2, Math.floor(span));
  const frac = span - i;
  return curve[i] + (curve[i + 1] - curve[i]) * frac;
}

/**
 * The `sprite` names that mean "this particle is a volume of suspended
 * particulate, not a solid object" -- today exactly one, `smoke_puff`, the
 * only entry in `vfx_emitter.schema.json`'s own sprite enum that names a
 * cloud rather than a thing (`soft_dot`/`hard_dot`/`spark` are points,
 * `streak` is a trail, `shard` is debris, `ring` is a shock front).
 *
 * This is presentation vocabulary, not a new schema field: it is DERIVED
 * from the `sprite` every emitter already authors, so no `data/vfx/*.json`
 * had to change to opt in and none can opt in by accident. `three`'s `createParticleMaterial` reads it to feather the particle's own
 * edge instead of stamping the hard-edged filled circle every sprite used
 * to get. See that function's own doc comment for what the hard circle
 * looked like at collapse scale and why a *shape* fix was needed rather
 * than a size or alpha retune.
 */
const SOFT_PARTICLE_SPRITES: ReadonlySet<string> = new Set(['smoke_puff']);

/** True when this layer's authored `sprite` names a cloud rather than a
 *  solid -- see `SOFT_PARTICLE_SPRITES`. An absent `sprite` defaults to
 *  `soft_dot` (the schema's own default), which is NOT soft: "soft_dot" is
 *  a small round point, and every emitter that wants a cloud says
 *  `smoke_puff` explicitly. */
export function isSoftParticleSprite(sprite: string | undefined): boolean {
  return sprite !== undefined && SOFT_PARTICLE_SPRITES.has(sprite);
}

/**
 * A `spawn()` call whose spec set `emit_over_ms` and has particles still
 * owed to it. `step()` trickles `spawnOne` calls out of this list instead of
 * `spawn()` placing the whole count at once -- the mechanism `emit_over_ms`
 * needed and never had (it validated, typechecked, and was read by nothing).
 *
 * A plain array of small objects, not struct-of-arrays: unlike per-particle
 * state this is bounded by the number of *sustained emitters alive at once*
 * (a handful -- a burning wreck, a collapsing building), not by particle
 * count, so it is nowhere near the per-frame budget the pool itself has to
 * respect.
 */
interface PendingEmission {
  spec: ParticleSpec;
  x: number;
  y: number;
  dirRad: number;
  coneRad: number;
  scale: number;
  resolved: string[];
  priority: number;
  layerIdx: number;
  velX: number;
  velY: number;
  speedScale: number;
  /** GH-1820: the height above the ground every particle of this emission is drawn at (`ParticleSystem.spawn`'s `liftWu`). */
  liftWu: number;
  /** GH-3095: `spawn`'s `centred`. */
  centred: boolean;
  /** Total particles this emission owes, computed once at spawn() time --
   *  the same `pick(count) * (0.5 + magnitude*0.9)` burst has always used. */
  total: number;
  /** How many of `total` have been handed to spawnOne so far, including any
   *  that spawnOne dropped for a full pool -- a starved slot is not retried,
   *  matching the burst path's existing drop-on-full behaviour exactly. */
  spawned: number;
  elapsedMs: number;
  durationMs: number;
}

/**
 * Fixed-capacity particle pool in struct-of-arrays form.
 *
 * Weapon fire is the highest-frequency effect in the game, so this allocates
 * nothing per particle per frame. When the pool is full the lowest-priority
 * live particle is recycled, which is what budget_priority is for.
 */
/** A lowbias32 integer hash step. */
function mix32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** GH-1705 A1 review: a particle's seed from its own drawn spawn values (`ParticleSystem.seed`), quantised to 1e-6 before hashing. */
export function instanceSeed(vx: number, vy: number, life: number, size: number): number {
  let h = 0x811c9dc5;
  for (const v of [vx, vy, life, size]) h = mix32((h ^ (Math.round(v * 1e6) | 0)) >>> 0);
  return h;
}

/** A unit value in [0, 1) from a seed and a lane `k` (`spawn_jitter_tiles`). */
function seedUnit(seed: number, k: number): number {
  return mix32((seed + Math.imul(k + 1, 0x9e3779b9)) >>> 0) / 4294967296;
}

export class ParticleSystem {
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly vx: Float64Array;
  private readonly vy: Float64Array;
  private readonly age: Float64Array;
  private readonly life: Float64Array;
  private readonly size: Float64Array;
  private readonly gravity: Float64Array;
  private readonly drag: Float64Array;
  private readonly priority: Uint8Array;
  private readonly alive: Uint8Array;
  /** 1 when this particle ages on the SIM clock (`step`'s `simDt`) rather than
   *  the frame's -- set by `spawn`'s `SpawnDeterminism`. */
  private readonly simDated: Uint8Array;
  /** Which draw layer a particle belongs to (0 = below units, 1 = above
   *  units). One shared pool, so priority-based eviction still competes
   *  across both layers rather than reserving capacity per layer. */
  private readonly layerIdx: Uint8Array;
  /** 1 when this particle's authored `sprite` names a cloud rather than a
   *  solid (`isSoftParticleSprite`). Read back through `forEachLive` and
   *  used by the three.js backend's particle material. */
  private readonly soft: Uint8Array;
  /** GH-1820: how far above the ground under it this particle is drawn, world units, fixed at spawn (0: on the ground, as
   *  every particle was). A muzzle particle from a measured barrel tip carries the tip's height, so the flash's sparks and
   *  smoke start where the round does and not on the ground beneath the gun. Read back through `forEachLive`. */
  private readonly lift: Float64Array;
  private readonly centred: Uint8Array;
  /** GH-1705 A1 review (the lead's "smoke shading should not be round"): a per-particle SEED, a hash of the particle's own spawn
   *  state (`instanceSeed`: its velocity, lifetime and size, already drawn). Stable for its whole life (a slot never moves), no new
   *  random draw (no other particle's values move), and as history-independent as the spawn itself: a sim-dated spawn (rotor wash,
   *  exhaust) gets the same seed whatever the frame history. The renderer turns it into a puff's shape and alpha (`puffShape`). */
  private readonly seed: Uint32Array;
  /** Resolved hex colours per particle, one ramp step per frame of life. */
  private readonly colors: string[][] = [];
  private readonly alphaCurve: (number[] | undefined)[] = [];
  private readonly sizeCurve: (number[] | undefined)[] = [];
  private readonly capacity: number;
  private readonly resolve: (key: string) => string;
  private liveCount = 0;
  /** Sustained (`emit_over_ms`) emissions still owed particles. See
   *  `PendingEmission`'s own doc comment. */
  private readonly pending: PendingEmission[] = [];

  constructor(capacity: number, resolve: (key: string) => string) {
    this.capacity = capacity;
    this.resolve = resolve;
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vy = new Float64Array(capacity);
    this.age = new Float64Array(capacity);
    this.life = new Float64Array(capacity);
    this.size = new Float64Array(capacity);
    this.gravity = new Float64Array(capacity);
    this.drag = new Float64Array(capacity);
    this.priority = new Uint8Array(capacity);
    this.alive = new Uint8Array(capacity);
    this.simDated = new Uint8Array(capacity);
    this.layerIdx = new Uint8Array(capacity);
    this.soft = new Uint8Array(capacity);
    this.lift = new Float64Array(capacity);
    this.centred = new Uint8Array(capacity);
    this.seed = new Uint32Array(capacity);
    this.colors.length = capacity;
    this.alphaCurve.length = capacity;
    this.sizeCurve.length = capacity;
  }

  get live(): number {
    return this.liveCount;
  }

  private freeSlot(priority: number): number {
    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0) return i;
    }
    // Full: recycle the lowest-priority particle, and only if this one
    // outranks it. Otherwise the spawn is dropped.
    let worst = -1;
    let worstP = priority;
    for (let i = 0; i < this.capacity; i++) {
      if (this.priority[i] < worstP) {
        worstP = this.priority[i];
        worst = i;
      }
    }
    return worst;
  }

  /**
   * Emit one particle layer. `magnitude` is firePower's 0..1 output: it
   * scales count and size so a 120mm reads bigger than a coax MG without
   * needing its own emitter. `layerIdx` selects which draw call later
   * picks this particle up — the pool itself is not split by layer, so
   * priority-based eviction still competes globally.
   *
   * `velX`/`velY` are the emitting entity's own world-space velocity in
   * tiles/s, both defaulting to 0 -- every call site today omits them, so
   * `spec.inherit_velocity` (a 0..1 fraction) blends in exactly nothing
   * until a caller starts passing real motion. That is a caller-side gap
   * once outside this file's scope, not a bug in the blend itself; see the
   * VFX dead-fields report for the constraint that keeps it that way.
   *
   * `spec.emit_over_ms` (absent or 0) is the burst path: every particle is
   * placed the instant this call returns, unchanged from before this field
   * existed. `> 0` spreads the remaining particles across that many
   * milliseconds via `pending`/`step()` -- the first particle still lands
   * immediately, so a sustained effect never has a silent gap at its start.
   *
   * `speedScale` (default 1) multiplies the emitter's authored launch speed,
   * AFTER the speed is drawn, so the random stream is unchanged: rotor wash
   * flings a wider ring the stronger it is (GH-984 N3). Every other caller
   * omits it.
   *
   * `liftWu` (default 0) is the height above the ground, in world units, at which every particle of this call is drawn for
   * its whole life (GH-1820: a muzzle on a measured barrel tip). It changes no motion and draws nothing from `rand`.
   *
   * `centred` (default false) puts the sprite's MIDDLE at `liftWu` instead of standing the sprite on it (GH-3095: a flash at a
   * launch tube's mouth). The draw side still keeps it clear of the ground.
   */
  spawn(
    spec: ParticleSpec,
    x: number,
    y: number,
    dirTurns: number,
    magnitude: number,
    priority: number,
    layerIdx: number,
    velX = 0,
    velY = 0,
    det?: SpawnDeterminism,
    speedScale = 1,
    liftWu = 0,
    centred = false
  ): void {
    const rand = det?.rand ?? Math.random;
    const ageSec = det?.ageSec ?? 0;
    const dated = det !== undefined;
    const scale = 0.75 + magnitude * 1.25;
    const n = Math.max(1, Math.round(pick(spec.count, 1, rand) * (0.5 + magnitude * 0.9)));
    const coneRad = ((spec.cone_deg ?? 360) * Math.PI) / 180;
    const dirRad = dirTurns * Math.PI * 2;
    const resolved = spec.color_over_life.map((k) => this.resolve(k));
    const emitOverMs = spec.emit_over_ms ?? 0;

    // The first particle always lands now, burst or sustained alike -- a
    // sustained emitter with a 900ms window must not read as "nothing for
    // the first frame".
    if (det !== undefined && emitOverMs > 0) {
      // Dated trickle: particle `j` is born `emitOverMs * j / n` after the
      // window opens, so it is `ageSec` minus that old. The caller emits a
      // window only once its whole trickle has elapsed; one not yet born is
      // skipped rather than left to a frame-clock `pending` entry.
      for (let j = 0; j < n; j++) {
        const a = ageSec - (emitOverMs * j) / n / 1000;
        if (a < 0) continue;
        this.spawnOne(spec, x, y, dirRad, coneRad, scale, resolved, priority, layerIdx, velX, velY, rand, a, true, speedScale, liftWu, centred);
      }
      return;
    }

    this.spawnOne(spec, x, y, dirRad, coneRad, scale, resolved, priority, layerIdx, velX, velY, rand, ageSec, dated, speedScale, liftWu, centred);

    if (emitOverMs <= 0 || n <= 1) {
      // Burst path, byte-for-byte the loop this always was: same per-particle
      // work (spawnOne), same order, same count.
      for (let k = 1; k < n; k++) {
        this.spawnOne(spec, x, y, dirRad, coneRad, scale, resolved, priority, layerIdx, velX, velY, rand, ageSec, dated, speedScale, liftWu, centred);
      }
      return;
    }

    this.pending.push({
      spec,
      x,
      y,
      dirRad,
      coneRad,
      scale,
      resolved,
      priority,
      layerIdx,
      velX,
      velY,
      speedScale,
      liftWu,
      centred,
      total: n,
      spawned: 1,
      elapsedMs: 0,
      durationMs: emitOverMs,
    });
  }

  /** Places exactly one particle from `spec` into a free (or reclaimed) pool
   *  slot. The entire per-particle body `spawn()`'s burst loop always ran,
   *  now shared with the `emit_over_ms` trickle in `step()` so the two paths
   *  cannot compute a particle's look differently. */
  private spawnOne(
    spec: ParticleSpec,
    x: number,
    y: number,
    dirRad: number,
    coneRad: number,
    scale: number,
    resolved: string[],
    priority: number,
    layerIdx: number,
    velX: number,
    velY: number,
    rand: () => number = Math.random,
    ageSec = 0,
    dated = false,
    speedScale = 1,
    liftWu = 0,
    centred = false
  ): void {
    const i = this.freeSlot(priority);
    if (i < 0) return;
    if (this.alive[i] === 0) this.liveCount++;
    const a = dirRad + (rand() - 0.5) * coneRad;
    const speed = pick(spec.speed_tiles_s, 0, rand) * speedScale;
    const inherit = spec.inherit_velocity ?? 0;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = Math.cos(a) * speed + velX * inherit;
    this.vy[i] = Math.sin(a) * speed + velY * inherit;
    this.age[i] = 0;
    this.life[i] = pick(spec.lifetime_ms, 200, rand) / 1000;
    this.size[i] = pick(spec.size_px, 6, rand) * scale;
    this.gravity[i] = spec.gravity_tiles_s2 ?? 0;
    this.drag[i] = spec.drag ?? 0;
    this.priority[i] = priority;
    this.layerIdx[i] = layerIdx;
    this.soft[i] = isSoftParticleSprite(spec.sprite) ? 1 : 0;
    this.lift[i] = liftWu;
    this.centred[i] = centred ? 1 : 0;
    const seed = instanceSeed(this.vx[i]!, this.vy[i]!, this.life[i]!, this.size[i]!);
    this.seed[i] = seed;
    // GH-1705 A1 review: an authored spawn jitter, from the particle's seed (no new draw): it starts up to `spawn_jitter_tiles` from the
    // origin on each axis. Absent or 0 leaves x and y exactly as before.
    const jitter = spec.spawn_jitter_tiles ?? 0;
    if (jitter > 0) {
      this.x[i] = this.x[i]! + (seedUnit(seed, 0) * 2 - 1) * jitter;
      this.y[i] = this.y[i]! + (seedUnit(seed, 1) * 2 - 1) * jitter;
    }
    this.alive[i] = 1;
    this.simDated[i] = dated ? 1 : 0;
    this.colors[i] = resolved;
    this.alphaCurve[i] = spec.alpha_over_life;
    this.sizeCurve[i] = spec.size_over_life;
    if (ageSec > 0) this.advance(i, ageSec);
  }

  /** Ages one particle by `sec` in the same fixed sub-steps `step` would
   *  have used, or kills it if that outlives it. Only for a particle that
   *  is born already old (`SpawnDeterminism.ageSec`). */
  private advance(i: number, sec: number): void {
    let left = sec;
    while (left > 0) {
      const dt = Math.min(AGE_SUBSTEP_SEC, left);
      left -= dt;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.alive[i] = 0;
        this.liveCount--;
        return;
      }
      const d = 1 - this.drag[i] * dt;
      this.vx[i] *= d;
      this.vy[i] *= d;
      this.vy[i] += this.gravity[i] * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
    }
  }

  /**
   * Ages every particle by `dt` seconds of frame time -- except those born
   * with `SpawnDeterminism`, which age by `simDt`, the sim time this frame
   * presents beyond the last. A frozen gate frame (sim time jumped, however
   * long the frame was) then holds exactly the particles sim time says are
   * alive. `simDt` defaults to `dt`, so every other caller is unchanged.
   */
  step(frameDt: number, simDt: number = frameDt): void {
    const dt = frameDt;
    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0) continue;
      const pdt = this.simDated[i] === 1 ? simDt : frameDt;
      this.age[i] += pdt;
      if (this.age[i] >= this.life[i]) {
        this.alive[i] = 0;
        this.liveCount--;
        continue;
      }
      const d = 1 - this.drag[i] * pdt;
      this.vx[i] *= d;
      this.vy[i] *= d;
      this.vy[i] += this.gravity[i] * pdt;
      this.x[i] += this.vx[i] * pdt;
      this.y[i] += this.vy[i] * pdt;
    }

    // Trickle sustained emissions. Iterated back-to-front so a finished
    // entry can be spliced out in place without disturbing the next index.
    for (let p = this.pending.length - 1; p >= 0; p--) {
      const e = this.pending[p];
      e.elapsedMs += dt * 1000;
      const t = Math.min(1, e.elapsedMs / e.durationMs);
      const due = Math.min(e.total, Math.round(t * e.total));
      while (e.spawned < due) {
        this.spawnOne(e.spec, e.x, e.y, e.dirRad, e.coneRad, e.scale, e.resolved, e.priority, e.layerIdx, e.velX, e.velY, undefined, 0, false, e.speedScale, e.liftWu, e.centred);
        e.spawned++;
      }
      if (e.spawned >= e.total) this.pending.splice(p, 1);
    }
  }

  /**
   * Backend-agnostic read path: visits every live particle on `layerIdx` and
   * hands the callback its drawable state -- world position, the colour and
   * alpha already sampled off that particle's curves for its current age,
   * and its current radius. No graphics library is named anywhere in this
   * signature (plain numbers and a string), so a three.js caller can build
   * instance-buffer writes directly from it.
   *
   * A slot that is not `alive`, or not on the requested `layerIdx`, is never
   * visited; one whose sampled radius or alpha has collapsed to zero or
   * below is skipped -- `sampleStep`/`sampleLerp` are the one place curve
   * sampling happens. (This was the backend-agnostic half of a pair; Pixi's
   * `draw(g: Graphics)` was the other, and went with that backend, WP-A3.3.)
   *
   * Callback takes flat arguments rather than an object: this method runs
   * over up to `capacity` particles a frame (weapon fire is the
   * highest-frequency effect in the game), and the class-level contract
   * above -- "allocates nothing per particle per frame" -- has to hold for
   * this accessor exactly as it holds for `spawn`/`step`, or the three.js
   * caller inherits a GC-pressure regression.
   *
   * The trailing `soft` argument is `isSoftParticleSprite(spec.sprite)`,
   * latched at spawn -- a sixth flat argument rather than a widened options
   * object for exactly the no-allocation reason the paragraph above gives.
   * The eighth, `lift`, is the particle's height above the ground (world units, `spawn`'s `liftWu`; GH-1820).
   * The ninth, `centred`: that height is the sprite's middle, not the point it stands on (`spawn`; GH-3095).
   */
  forEachLive(
    layerIdx: number,
    cb: (x: number, y: number, color: string, alpha: number, radius: number, soft: boolean, seed: number, lift: number, centred: boolean) => void
  ): void {
    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0 || this.layerIdx[i] !== layerIdx) continue;
      const t = this.age[i] / this.life[i];
      const color = sampleStep(this.colors[i], t, '#FFFFFF');
      const alpha = sampleLerp(this.alphaCurve[i], t, 1 - t);
      const sizeMul = sampleLerp(this.sizeCurve[i], t, 1);
      const r = this.size[i] * sizeMul;
      if (r <= 0 || alpha <= 0) continue;
      cb(this.x[i], this.y[i], color, alpha, r, this.soft[i] === 1, this.seed[i]!, this.lift[i], this.centred[i] === 1);
    }
  }
}
