/**
 * The pure half of Task B3.13 -- geometry and per-instance/per-vertex
 * attribute arithmetic are plain numbers, exercised directly here, the same
 * split `instances.test.ts` draws for units. `ParticleInstancer`/
 * `TracerBatch`'s per-frame GPU wiring needs no `WebGLRenderer` to
 * *construct* (three.js's own JS-side objects build fine under
 * `environment: 'node'` -- `instances.test.ts`'s own "render-order
 * tie-break" suite already relies on this for `UnitInstancer`), so the
 * material flags that make depth resolution work are asserted directly too,
 * even though *using* either mesh end to end still needs a real renderer and
 * is covered by the browser verification in the B3.13 report instead.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ParticleSystem } from '../../vfx';
import type { ParticleSpec } from '../../vfx';
import { isoX, isoY, WORLD_Y_PER_LIFT_PIXEL } from '../../project';
import { hexToLinear, screenOffsetToWorld, WORLD_PER_LEVEL } from '../terrain/shared';
import { groundWorldY } from '../ground-height';
import { HULL_RENDER_ORDER, TURRET_RENDER_ORDER } from './render-order';
import { spawnTracer, type TracerModel } from './tracers';
import { HDR_GAINS, hostileStreakGain } from './hdr-gains';
import {
  spawnShell,
  shellPointAt,
  shellTrailSpan,
  SHELL_PROFILES,
  SHELL_TRAIL_SEGMENTS,
  type ShellModel,
} from './shells';
import {
  PARTICLE_CAPACITY,
  PARTICLE_LIFT_PX,
  TRACER_CAPACITY,
  TRACER_LIFT_PX,
  TRACER_WIDTH_PX,
  FX_RENDER_ORDER,
  FX_RENDER_ORDER_ABOVE,
  ParticleInstancer,
  TracerBatch,
  particleBillboardGeometry,
  writeParticleInstances,
  tracerQuadPositions,
  writeTracerInstances,
  tracerIndexBuffer,
  SOFT_PARTICLE_CORE,
  puffShape,
  softParticleOps,
  PUFF_ALPHA_RANGE,
  PUFF_LOBE_AMPLITUDE,
  SHELL_LIFT_PX,
  SHELL_WIDTH_PX,
  SHELL_TAIL_ALPHA,
  ShellBatch,
  createTracerMaterial,
  createParticleMaterial,
  shellSegmentQuad,
  liftedSegmentQuad,
  liftedSegmentQuadInto,
  writeShellInstances,
  shellStreakHex,
  type ParticleInstanceBuffers,
  type TracerInstanceBuffers,
} from './fx';

function makeSpec(overrides: Partial<ParticleSpec> = {}): ParticleSpec {
  return {
    count: 1,
    lifetime_ms: 1000,
    color_over_life: ['#000000'],
    ...overrides,
  };
}

function buffers(capacity: number): ParticleInstanceBuffers {
  return {
    positions: new Float32Array(capacity * 3),
    colors: new Float32Array(capacity * 3),
    alphas: new Float32Array(capacity),
    scales: new Float32Array(capacity),
    softs: new Float32Array(capacity),
    shapes: new Float32Array(capacity * 4),
  };
}

describe('particleBillboardGeometry', () => {
  it('is a centred quad, four verts, six indices, local coords at the unit-circle corners', () => {
    const geo = particleBillboardGeometry();
    expect(geo.positions).toHaveLength(12);
    expect(geo.local).toEqual(Float32Array.from([-1, -1, 1, -1, 1, 1, -1, 1]));
    expect(geo.indices).toEqual(Uint32Array.from([0, 1, 2, 0, 2, 3]));
  });

  it('the vertical (world-Y) span is symmetric about 0 -- centred, not feet-anchored', () => {
    const geo = particleBillboardGeometry();
    // Vertex order bl, br, tr, tl -- Y components at indices 1, 4, 7, 10.
    expect(geo.positions[1]).toBeCloseTo(-WORLD_Y_PER_LIFT_PIXEL, 5);
    expect(geo.positions[4]).toBeCloseTo(-WORLD_Y_PER_LIFT_PIXEL, 5);
    expect(geo.positions[7]).toBeCloseTo(WORLD_Y_PER_LIFT_PIXEL, 5);
    expect(geo.positions[10]).toBeCloseTo(WORLD_Y_PER_LIFT_PIXEL, 5);
  });

  it('the horizontal (X/Z) span matches screenOffsetToWorld(1,0) exactly -- not a placeholder axis', () => {
    // Round 1 tested only the Y span; a swapped or zeroed X/Z axis would
    // have passed every prior assertion here while rendering as a vertical
    // sliver instead of a circle. bl/br (indices 0-2, 3-5) are the two
    // horizontal corners at up = -1.
    const geo = particleBillboardGeometry();
    const right = screenOffsetToWorld(1, 0);
    expect(geo.positions[0]).toBeCloseTo(-right.dx, 5); // bl.x
    expect(geo.positions[2]).toBeCloseTo(-right.dy, 5); // bl.z
    expect(geo.positions[3]).toBeCloseTo(right.dx, 5); // br.x
    expect(geo.positions[5]).toBeCloseTo(right.dy, 5); // br.z
  });

  it('is square in screen space -- horizontal and vertical spans reproject to equal screen-pixel extents, not an ellipse', () => {
    // The load-bearing property this geometry exists for: a particle must
    // render as a CIRCLE (the fragment shader's own circle cutout assumes a
    // square local frame), not an ellipse stretched along one axis. bl -> br
    // is the horizontal span (ground-plane X/Z, reprojects through
    // isoX/isoY); bl -> tl is the vertical span (pure world-Y height, which
    // isoX/isoY do not touch at all -- reprojected independently through
    // the SAME WORLD_Y_PER_LIFT_PIXEL conversion the geometry itself was
    // built from, not assumed equal by construction).
    const geo = particleBillboardGeometry();
    const blX = geo.positions[0];
    const blY = geo.positions[1];
    const blZ = geo.positions[2];
    const brX = geo.positions[3];
    const brZ = geo.positions[5];
    const tlY = geo.positions[10];
    const horizontalScreenPx = Math.hypot(isoX(brX, brZ) - isoX(blX, blZ), isoY(brX, brZ) - isoY(blX, blZ));
    const verticalScreenPx = (tlY - blY) / WORLD_Y_PER_LIFT_PIXEL;
    expect(horizontalScreenPx).toBeCloseTo(verticalScreenPx, 4);
    expect(horizontalScreenPx).toBeCloseTo(2, 4); // spans -1..1 = 2 "px"
  });
});

describe('writeParticleInstances', () => {
  // GH-3095: a flash at a tube's mouth has its CENTRE there. Standing its lower edge on the mouth put a 1.2 m core 1.2 m too high.
  it('a centred particle has its middle at its height; any other stands on it, and neither goes under the ground', () => {
    const heightOf = (liftWu: number, centred: boolean, sizePx: number): number => {
      const ps = new ParticleSystem(4, () => '#FFFFFF');
      ps.spawn({ count: 1, lifetime_ms: 1000, size_px: sizePx, color_over_life: ['x'], cone_deg: 0 }, 1, 1, 0, 0.2, 5, 0, 0, 0, undefined, 1, liftWu, centred);
      const out = buffers(4);
      expect(writeParticleInstances(ps, 0, null, 0, 0, out)).toBe(1);
      return out.positions[1];
    };
    // Magnitude 0.2 draws a 10 px particle at 10 px; a lift pixel is 0.0255155 world units, so its radius is 0.2552.
    expect(heightOf(0.7, true, 10)).toBeCloseTo(0.7, 4);
    expect(heightOf(0.7, false, 10)).toBeCloseTo(0.9552, 4);
    expect(heightOf(0.1, true, 10), 'low down it rests on the ground instead of sinking').toBeCloseTo(0.2552, 4);
    expect(heightOf(0, true, 10)).toBe(heightOf(0, false, 10));
  });
  it('writes position, colour, alpha and radius for one freshly spawned particle', () => {
    const ps = new ParticleSystem(8, () => '#00FF80');
    ps.spawn(makeSpec({ size_px: 4, color_over_life: ['x'] }), 10, 20, 0, 1, 5, 0);
    const out = buffers(8);
    const count = writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(count).toBe(1);
    expect(out.positions[0]).toBe(10);
    // size_px 4, magnitude 1 -> scale = 0.75 + 1*1.25 = 2 -> radius 8, which
    // EXCEEDS PARTICLE_LIFT_PX (3) -- the B3.14 ground-lift fix lifts by
    // max(PARTICLE_LIFT_PX, radius), not the flat PARTICLE_LIFT_PX round 1
    // used unconditionally, so the quad's own bottom edge lands exactly on
    // the ground plane (elevation null -> groundWorldY 0) instead of
    // clipping into it.
    expect(out.positions[1]).toBeCloseTo(8 * WORLD_Y_PER_LIFT_PIXEL, 5);
    expect(out.positions[2]).toBe(20);
    const [r, g, b] = hexToLinear('#00FF80');
    expect(out.colors[0]).toBeCloseTo(r, 6);
    expect(out.colors[1]).toBeCloseTo(g, 6);
    expect(out.colors[2]).toBeCloseTo(b, 6);
    // alpha_over_life absent -> sampleLerp's own fallback (1 - t), t = 0 at spawn.
    expect(out.alphas[0]).toBeCloseTo(1, 6);
    // size_px 4, magnitude 1 -> scale = 0.75 + 1*1.25 = 2 -> radius 8.
    expect(out.scales[0]).toBeCloseTo(8, 6);
  });

  it('a particle smaller than PARTICLE_LIFT_PX keeps the flat lift, comfortably clear of the ground', () => {
    // size_px 2, magnitude 0 -> scale 0.75 -> radius 1.5, below PARTICLE_LIFT_PX
    // (3) -- max(3, 1.5) = 3, the same flat lift round 1 always used for the
    // common small-arms-scale case.
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ size_px: 2 }), 0, 0, 0, 0, 5, 0);
    const out = buffers(8);
    writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(out.positions[1]).toBeCloseTo(PARTICLE_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL, 5);
  });

  it('visits only the requested layerIdx -- the two tiers no longer share one call', () => {
    // B3.14 splits the merged single-mesh read B3.13 shipped with (see this
    // file's own top comment, "The above_units split") into two instancers,
    // each visiting exactly one of ParticleSystem's draw layers -- this is
    // the direct behavioural consequence: a layer-0 particle must not appear
    // when reading layer 1, and vice versa.
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec(), 1, 1, 0, 1, 5, 0); // layer 0 (below)
    ps.spawn(makeSpec(), 2, 2, 0, 1, 5, 1); // layer 1 (above)
    const below = buffers(8);
    const above = buffers(8);
    expect(writeParticleInstances(ps, 0, null, 0, 0, below)).toBe(1);
    expect(below.positions[0]).toBe(1);
    expect(writeParticleInstances(ps, 1, null, 0, 0, above)).toBe(1);
    expect(above.positions[0]).toBe(2);
  });

  it('samples ground height at the particle\'s OWN (x, y), per frame -- not a fixed elevation', () => {
    // 4x4 grid, level 3 at tile (1, 1), flat everywhere else -- the same
    // fixture frame-state.test.ts's own "ground lift" suite uses for units.
    const elevation = new Uint8Array([0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ size_px: 2 }), 1.5, 1.5, 0, 0, 5, 0); // on the raised tile
    ps.spawn(makeSpec({ size_px: 2 }), 0.5, 0.5, 0, 0, 5, 0); // flat ground
    const out = buffers(8);
    writeParticleInstances(ps, 0, elevation, 4, 4, out);
    const liftY = PARTICLE_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL;
    expect(out.positions[1]).toBeCloseTo(3 * WORLD_PER_LEVEL + liftY, 5); // raised
    expect(out.positions[4]).toBeCloseTo(liftY, 5); // flat
    // Cross-checked against the exact function units use for the same job,
    // not merely against a hand-derived number. Precision 5, not 10: `out`
    // is a Float32Array (GPU-facing storage), so it cannot hold a double's
    // full precision regardless of how exactly the formula matches.
    expect(out.positions[1]).toBeCloseTo(groundWorldY(elevation, 4, 4, 1.5, 1.5) + liftY, 5);
  });

  it('stops at the output buffer\'s own capacity rather than overrunning it', () => {
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    for (let i = 0; i < 5; i++) ps.spawn(makeSpec(), i, i, 0, 1, 5, 0);
    const out = buffers(2);
    const count = writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(count).toBe(2);
  });

  it('skips a particle whose alpha or radius has collapsed, matching forEachLive itself', () => {
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ lifetime_ms: 10 }), 5, 5, 0, 1, 5, 0);
    ps.step(1); // well past its 10ms lifetime -> retired, liveCount back to 0
    const out = buffers(8);
    expect(writeParticleInstances(ps, 0, null, 0, 0, out)).toBe(0);
  });
});

describe('PARTICLE_CAPACITY', () => {
  it('matches the capacity Pixi builds its own ParticleSystem with (renderer.ts:644)', () => {
    expect(PARTICLE_CAPACITY).toBe(2048);
  });
});

describe('tracerQuadPositions', () => {
  it('on flat ground (no elevation layer), lifts every vertex by the documented tracer lift -- one pixel more than a particle\'s', () => {
    const t = spawnTracer(0, 0, 5, 0, 0);
    const p = tracerQuadPositions(t, null, 0, 0);
    const liftY = TRACER_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL;
    for (const yIdx of [1, 4, 7, 10]) expect(p[yIdx]).toBeCloseTo(liftY, 5);
    // TRACER_LIFT_PX (4) - PARTICLE_LIFT_PX (3) = 1px, converted the same way.
    expect(liftY - PARTICLE_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL).toBeCloseTo(WORLD_Y_PER_LIFT_PIXEL, 5);
  });

  it('post-review fix: on raised ground, lifts every vertex by the HIGHER of its two endpoints\' own ground height', () => {
    // 4x4 grid, level 3 at tile (1, 1), flat everywhere else -- the same
    // fixture frame-state.test.ts's "ground lift" suite and fx.test.ts's own
    // particle ground-lift test use. Shooter (0.5, 0.5) is on flat ground;
    // target (1.5, 1.5) is on the raised tile -- before this fix, every
    // vertex sat at a flat TRACER_LIFT_PX (4 lift-px), well UNDER the
    // raised tile's own 3 * WORLD_PER_LEVEL (30 lift-px) ground, which is
    // exactly the "buried, not misplaced" bug the review caught.
    const elevation = new Uint8Array([0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const t = spawnTracer(0.5, 0.5, 1.5, 1.5, 0);
    const p = tracerQuadPositions(t, elevation, 4, 4);
    const expectedLift =
      Math.max(groundWorldY(elevation, 4, 4, 0.5, 0.5), groundWorldY(elevation, 4, 4, 1.5, 1.5)) +
      TRACER_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL;
    for (const yIdx of [1, 4, 7, 10]) expect(p[yIdx]).toBeCloseTo(expectedLift, 5);
    // The higher of the two -- the raised tile's, not the flat one's -- so
    // this is strictly above the flat-ground lift, not merely different.
    expect(expectedLift).toBeGreaterThan(TRACER_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL);
  });

  it('the lift stays a SINGLE scalar shared by all four vertices -- the ribbon tilts, it does not kink', () => {
    // A "kink" would need three or more distinct Y values along the
    // ribbon's own length; a tilt needs at most two (one per end), shared
    // by both of that end's two width-offset vertices. This is the direct
    // check that the fix does the latter: s0/s1 (both at the shooter) share
    // one Y, t0/t1 (both at the target) share the other -- never four
    // independent values.
    const elevation = new Uint8Array([0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const t = spawnTracer(0.5, 0.5, 1.5, 1.5, 0);
    const p = tracerQuadPositions(t, elevation, 4, 4);
    // Vertex layout: s0 (0,1,2), s1 (3,4,5), t1 (6,7,8), t0 (9,10,11).
    expect(p[1]).toBe(p[4]); // s0.y === s1.y
    expect(p[7]).toBe(p[10]); // t1.y === t0.y
    expect(p[1]).toBe(p[7]); // and, for THIS max()-based fix, s.y === t.y too
  });

  it('keeps a constant screen-pixel width at the source end regardless of the shot\'s bearing', () => {
    const cases: TracerModel[] = [
      spawnTracer(0, 0, 5, 0, 0), // pure +x tile direction
      spawnTracer(0, 0, 0, 5, 0), // pure +y tile direction
      spawnTracer(0, 0, 3, 4, 0), // diagonal
      spawnTracer(2, 2, -1, 6, 1), // arbitrary, negative delta
      spawnTracer(3, 3, 3, 3, 0), // degenerate: source === target
    ];
    for (const t of cases) {
      const p = tracerQuadPositions(t, null, 0, 0);
      // Vertex layout: s0 (0,1,2), s1 (3,4,5), t1 (6,7,8), t0 (9,10,11).
      const s0Screen = { x: isoX(p[0], p[2]), y: isoY(p[0], p[2]) };
      const s1Screen = { x: isoX(p[3], p[5]), y: isoY(p[3], p[5]) };
      const width = Math.hypot(s1Screen.x - s0Screen.x, s1Screen.y - s0Screen.y);
      expect(width).toBeCloseTo(TRACER_WIDTH_PX, 4);
    }
  });

  it('the target end carries the same width offset as the source end (a true rectangle)', () => {
    const t = spawnTracer(1, 1, 6, 9, 0);
    const p = tracerQuadPositions(t, null, 0, 0);
    // s1 - s0 (width vector at the source) should equal t1 - t0 (width
    // vector at the target) -- both ends offset by the identical perp.
    const sVec = [p[3] - p[0], p[5] - p[2]];
    const tVec = [p[6] - p[9], p[8] - p[11]];
    expect(sVec[0]).toBeCloseTo(tVec[0], 5);
    expect(sVec[1]).toBeCloseTo(tVec[1], 5);
  });

  it('the quad\'s length axis (s0 to t0) reaches exactly the target -- the perp offset cancels', () => {
    const t = spawnTracer(0, 0, 4, 2, 0);
    const p = tracerQuadPositions(t, null, 0, 0);
    // t0 = target - perp, s0 = source - perp -> t0 - s0 = target - source
    // exactly, regardless of the perpendicular's own magnitude or direction.
    const dx = p[9] - p[0];
    const dz = p[11] - p[2];
    expect(dx).toBeCloseTo(4, 5);
    expect(dz).toBeCloseTo(2, 5);
  });
});

describe('writeTracerInstances', () => {
  function tBuffers(capacity: number): TracerInstanceBuffers {
    return {
      positions: new Float32Array(capacity * 4 * 3),
      colors: new Float32Array(capacity * 4 * 3),
      alphas: new Float32Array(capacity * 4),
    };
  }

  it('writes one quad (4 verts) per live tracer, coloured by side', () => {
    const tracers: TracerModel[] = [spawnTracer(0, 0, 1, 1, 0), spawnTracer(2, 2, 3, 3, 1)];
    const out = tBuffers(4);
    const count = writeTracerInstances(tracers, ['#FF0000', '#00FF00'], null, 0, 0, out, 0);
    expect(count).toBe(2);
    const [r0, g0, b0] = hexToLinear('#FF0000');
    for (let v = 0; v < 4; v++) {
      expect(out.colors[v * 3]).toBeCloseTo(r0, 6);
      expect(out.colors[v * 3 + 1]).toBeCloseTo(g0, 6);
      expect(out.colors[v * 3 + 2]).toBeCloseTo(b0, 6);
    }
    const [r1, g1, b1] = hexToLinear('#00FF00');
    for (let v = 0; v < 4; v++) {
      const base = 12 + v * 3; // second tracer's vertex block
      expect(out.colors[base]).toBeCloseTo(r1, 6);
      expect(out.colors[base + 1]).toBeCloseTo(g1, 6);
      expect(out.colors[base + 2]).toBeCloseTo(b1, 6);
    }
  });

  it('colours by side AS THE VIEWER SEES IT: the seat on side 1 draws its own fire in the own half', () => {
    // Network design §5.1. Break to confirm red: index `tracerColors` by the
    // raw side again.
    const tracers: TracerModel[] = [spawnTracer(0, 0, 1, 1, 1), spawnTracer(2, 2, 3, 3, 0)];
    const out = tBuffers(4);
    writeTracerInstances(tracers, ['#FF0000', '#00FF00'], null, 0, 0, out, 1);
    const own = hexToLinear('#FF0000');
    const hostile = hexToLinear('#00FF00');
    for (let c = 0; c < 3; c++) {
      expect(out.colors[c]).toBeCloseTo(own[c], 6);
      expect(out.colors[12 + c]).toBeCloseTo(hostile[c], 6);
    }
  });

  it('a freshly spawned tracer writes full alpha at every one of its four vertices', () => {
    const out = tBuffers(2);
    writeTracerInstances([spawnTracer(0, 0, 1, 0, 0)], ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0);
    for (let v = 0; v < 4; v++) expect(out.alphas[v]).toBeCloseTo(1, 10);
  });

  it('never writes more quads than the output buffer has room for', () => {
    const tracers: TracerModel[] = [
      spawnTracer(0, 0, 1, 0, 0),
      spawnTracer(0, 0, 1, 0, 0),
      spawnTracer(0, 0, 1, 0, 0),
    ];
    const out = tBuffers(2);
    expect(writeTracerInstances(tracers, ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0)).toBe(2);
  });

  it('over capacity, drops the OLDEST tracers and keeps the newest -- not the reverse', () => {
    // tracers is spawn-ordered (oldest at index 0, matching Array.push spawn
    // order and stepTracers's own order-preserving filter). Distinct sx per
    // tracer stands in for "which shot this is". Each kept quad's own s0.x
    // is re-derived by calling the SAME pure tracerQuadPositions -- already
    // independently tested above -- rather than assuming its exact value,
    // so this only asserts what writeTracerInstances itself decides: WHICH
    // tracers survive, not what their geometry looks like.
    const tracers: TracerModel[] = [0, 1, 2, 3, 4].map((sx) => spawnTracer(sx, 0, sx + 1, 0, 0));
    const expectedS0x = tracers.map((t) => tracerQuadPositions(t, null, 0, 0)[0]);
    const out = tBuffers(3);
    const count = writeTracerInstances(tracers, ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0);
    expect(count).toBe(3);
    const keptS0x = [0, 1, 2].map((i) => out.positions[i * 12]);
    // The newest three (index 2, 3, 4 -- sx 2..4) must be present, in
    // order; the oldest two (index 0, 1) must not -- a `break`-at-capacity
    // implementation keeps index 0,1,2 instead and fails this.
    expect(keptS0x).toEqual([expectedS0x[2], expectedS0x[3], expectedS0x[4]]);
  });
});

describe('tracerIndexBuffer', () => {
  it('produces two front-facing triangles per quad slot, offset by 4 vertices each', () => {
    expect(tracerIndexBuffer(2)).toEqual(
      Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
    );
  });
});

describe('TRACER_CAPACITY', () => {
  it('is the actual truncation bound writeTracerInstances enforces -- not a number that merely sits nearby', () => {
    // A vacuous ">0 and integer" check would still pass if TRACER_CAPACITY
    // were changed to a value that no longer matched what writeTracerInstances
    // (called via its own default-sized buffers) actually allows through --
    // this ties the exported constant to that real, observable behaviour:
    // TRACER_CAPACITY + 5 live tracers must truncate to EXACTLY
    // TRACER_CAPACITY, no more and no fewer.
    const tracers: TracerModel[] = Array.from({ length: TRACER_CAPACITY + 5 }, (_, i) =>
      spawnTracer(i, 0, i + 1, 0, 0)
    );
    const out: TracerInstanceBuffers = {
      positions: new Float32Array(TRACER_CAPACITY * 4 * 3),
      colors: new Float32Array(TRACER_CAPACITY * 4 * 3),
      alphas: new Float32Array(TRACER_CAPACITY * 4),
    };
    expect(writeTracerInstances(tracers, ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0)).toBe(TRACER_CAPACITY);
  });

  it('is the value the REAL TracerBatch is actually constructed with, not merely reused to size a fixture', () => {
    // The test above sizes `out` FROM TRACER_CAPACITY, so it only proves
    // writeTracerInstances respects whatever capacity a buffer implies --
    // it would still pass unchanged if TRACER_CAPACITY drifted from what
    // ThreeRenderer.ts actually builds TracerBatch with. `new
    // TracerBatch(TRACER_CAPACITY)` is the one place that constant reaches a
    // real allocation; pushing TRACER_CAPACITY + 5 live tracers through the
    // genuine object and reading its own geometry drawRange back out ties
    // the constant to the thing it is actually meant to size.
    const batch = new TracerBatch(TRACER_CAPACITY);
    const tracers: TracerModel[] = Array.from({ length: TRACER_CAPACITY + 5 }, (_, i) =>
      spawnTracer(i, 0, i + 1, 0, 0)
    );
    batch.update(tracers, ['#FFFFFF', '#FFFFFF'], null, 0, 0, 0);
    expect(batch.mesh.geometry.drawRange.count).toBe(TRACER_CAPACITY * 6);
  });
});

describe('ParticleInstancer construction', () => {
  it('starts with mesh.count 0 and grows to the written instance count on update', () => {
    const instancer = new ParticleInstancer(4, 0, true);
    expect(instancer.mesh.count).toBe(0);
    const ps = new ParticleSystem(4, () => '#FFFFFF');
    ps.spawn(makeSpec(), 1, 1, 0, 1, 5, 0);
    instancer.update(ps, null, 0, 0);
    expect(instancer.mesh.count).toBe(1);
  });

  it('drops back to 0 (not a stale frame) when handed a null ParticleSystem', () => {
    const instancer = new ParticleInstancer(4, 0, true);
    const ps = new ParticleSystem(4, () => '#FFFFFF');
    ps.spawn(makeSpec(), 1, 1, 0, 1, 5, 0);
    instancer.update(ps, null, 0, 0);
    expect(instancer.mesh.count).toBe(1);
    instancer.update(null, null, 0, 0);
    expect(instancer.mesh.count).toBe(0);
  });

  it('only counts instances on its own constructed layerIdx', () => {
    const below = new ParticleInstancer(4, 0, true);
    const above = new ParticleInstancer(4, 1, false);
    const ps = new ParticleSystem(4, () => '#FFFFFF');
    ps.spawn(makeSpec(), 1, 1, 0, 1, 5, 0);
    ps.spawn(makeSpec(), 2, 2, 0, 1, 5, 1);
    below.update(ps, null, 0, 0);
    above.update(ps, null, 0, 0);
    expect(below.mesh.count).toBe(1);
    expect(above.mesh.count).toBe(1);
  });

  it('the particle material is always transparent and NOT depth-written, regardless of tier', () => {
    // depthWrite: false is the round-2 (B3.13) fix -- particles are
    // inherently translucent (alpha_over_life fades by design), and a
    // depth-WRITING particle would depth-reject an overlapping one instead
    // of letting the two blend, which is exactly what a dense burst
    // (catastrophic_kill's 18-26 overlapping discs) needs. Unaffected by the
    // B3.14 depthTest split below -- both tiers keep depthWrite false.
    for (const depthTest of [true, false]) {
      const instancer = new ParticleInstancer(4, 0, depthTest);
      const material = instancer.mesh.material;
      expect(Array.isArray(material)).toBe(false);
      const m = material as THREE.Material;
      expect(m.transparent).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.side).toBe(THREE.FrontSide);
    }
  });

  it('depthTest is the constructor\'s choice -- true for the below tier, false for the above tier', () => {
    // The B3.14 fix for `above_units` (see fx.ts's own top comment, "The
    // above_units split"): a below-tier instancer keeps real occlusion
    // against units/terrain; an above-tier one skips the depth test
    // entirely, matching Pixi's own unconditional `fxAboveG`.
    const below = new ParticleInstancer(4, 0, true);
    const above = new ParticleInstancer(4, 1, false);
    expect((below.mesh.material as THREE.Material).depthTest).toBe(true);
    expect((above.mesh.material as THREE.Material).depthTest).toBe(false);
  });

  it('draws after every unit via an explicit renderOrder, not an accident of construction order', () => {
    // With depthWrite off, the depth buffer no longer arbitrates FX-vs-unit
    // order -- this renderOrder is the declared replacement. UnitInstancer
    // never sets renderOrder, so its default is three.js's own default (0);
    // FX must sort strictly after that.
    const instancer = new ParticleInstancer(4, 0, true);
    expect(instancer.mesh.renderOrder).toBeGreaterThan(0);
  });

  it('the above tier draws after the below tier -- both explicit, not tied', () => {
    const below = new ParticleInstancer(4, 0, true);
    const above = new ParticleInstancer(4, 1, false);
    expect(above.mesh.renderOrder).toBeGreaterThan(below.mesh.renderOrder);
  });

  it('the below tier shares its renderOrder with TracerBatch -- both are Pixi\'s "below" layer', () => {
    // Tracers are unaffected by the B3.14 split -- Pixi's tracers live on
    // fxG (below), exactly where the below-tier particle mesh already sits.
    const below = new ParticleInstancer(4, 0, true);
    const tracers = new TracerBatch(4);
    expect(below.mesh.renderOrder).toBe(tracers.mesh.renderOrder);
  });

  it("CROSS-MODULE INVARIANT: every FX mesh's renderOrder outranks UnitInstancer's own default (0)", () => {
    // This is the invariant that makes "renderOrder 1/2" mean "above units"
    // at all -- if UnitInstancer ever started setting its own renderOrder,
    // every FX-vs-unit ordering claim in this file's top comment would break
    // silently, with no test anywhere catching it. Pinning UnitInstancer's
    // own side of the comparison here, alongside the FX side, rather than
    // trusting the two files to agree by construction.
    // The unit side of the comparison is the band constant itself since the
    // billboard `UnitInstancer` was retired (WP-A3.3): mesh hulls draw at
    // `HULL_RENDER_ORDER`, three.js's own default.
    const units = { mesh: { renderOrder: HULL_RENDER_ORDER } };
    const below = new ParticleInstancer(4, 0, true);
    const above = new ParticleInstancer(4, 1, false);
    const tracers = new TracerBatch(4);
    expect(units.mesh.renderOrder).toBe(0);
    expect(below.mesh.renderOrder).toBeGreaterThan(units.mesh.renderOrder);
    expect(above.mesh.renderOrder).toBeGreaterThan(units.mesh.renderOrder);
    expect(tracers.mesh.renderOrder).toBeGreaterThan(units.mesh.renderOrder);
  });

  it('CROSS-MODULE INVARIANT: every FX mesh also outranks a TURRET instancer, not merely a hull one', () => {
    // The bug this guards: instances.ts's TURRET_RENDER_ORDER and this
    // file's own FX_RENDER_ORDER were both `1` until the band-collision fix
    // -- the test above (against a HULL instancer, renderOrder 0) could not
    // have caught that, because a hull instancer never exercises the band a
    // turret actually occupies. Reaching across both modules' real exported
    // constants (not hand-typed literals, so a future edit to either file
    // fails THIS test rather than silently drifting again) is what this
    // suite could not do before FX_RENDER_ORDER was exported.
    //
    // Task B4.2 had extended this SAME test with `FogMesh` at band 10, the
    // top of the table: a fog quad that ended up BELOW a unit's own
    // renderOrder would have stopped hiding a hostile standing on the tile
    // it covered. Task 10 retired that band with the mesh -- fog is a post
    // pass (`../fog-pass.ts`) running after the whole scene is drawn, so it
    // has no renderOrder to lose and no object to be ordered against. The
    // chain below is the four bands that remain.
    const hull = { mesh: { renderOrder: HULL_RENDER_ORDER } };
    const turret = { mesh: { renderOrder: TURRET_RENDER_ORDER } };
    const below = new ParticleInstancer(4, 0, true);
    const above = new ParticleInstancer(4, 1, false);
    const tracers = new TracerBatch(4);

    // The full band table, asserted as a strict ascending chain rather than
    // pairwise against zero -- HULL < TURRET < FX < FX_ABOVE, with no
    // two bands equal. This is the exact shape of assertion the old
    // collision (TURRET_RENDER_ORDER === FX_RENDER_ORDER, both 1) would fail.
    const bands = [HULL_RENDER_ORDER, TURRET_RENDER_ORDER, FX_RENDER_ORDER, FX_RENDER_ORDER_ABOVE];
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i]).toBeGreaterThan(bands[i - 1]);
    }

    // And against the real, constructed mesh objects -- not merely the
    // constants in isolation -- so a mesh that stopped reading its own
    // module's constant would also fail this.
    expect(hull.mesh.renderOrder).toBe(HULL_RENDER_ORDER);
    expect(turret.mesh.renderOrder).toBe(TURRET_RENDER_ORDER);
    expect(turret.mesh.renderOrder).toBeGreaterThan(hull.mesh.renderOrder);
    expect(below.mesh.renderOrder).toBeGreaterThan(turret.mesh.renderOrder);
    expect(tracers.mesh.renderOrder).toBeGreaterThan(turret.mesh.renderOrder);
    expect(above.mesh.renderOrder).toBeGreaterThan(below.mesh.renderOrder);
  });

  it('writes correct per-instance position and scale into the instance matrix, not merely the right count', () => {
    // mesh.count being right does not prove setMatrixAt wrote the right
    // transform -- an instance could be counted but placed at the origin,
    // or scaled wrong, and every existing test would still pass.
    const instancer = new ParticleInstancer(4, 0, true);
    const ps = new ParticleSystem(4, () => '#FFFFFF');
    // size_px 5, magnitude 1 -> scale = 0.75 + 1*1.25 = 2 -> radius 10.
    ps.spawn(makeSpec({ size_px: 5 }), 3, 7, 0, 1, 5, 0);
    instancer.update(ps, null, 0, 0);
    const m = new THREE.Matrix4();
    instancer.mesh.getMatrixAt(0, m);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    m.decompose(pos, quat, scale);
    expect(pos.x).toBeCloseTo(3, 5);
    expect(pos.z).toBeCloseTo(7, 5);
    // radius 10 exceeds PARTICLE_LIFT_PX (3) -- lifted by its own radius,
    // per the B3.14 ground-lift fix (see writeParticleInstances's tests).
    expect(pos.y).toBeCloseTo(10 * WORLD_Y_PER_LIFT_PIXEL, 5);
    expect(scale.x).toBeCloseTo(10, 5);
    expect(scale.y).toBeCloseTo(10, 5);
    expect(scale.z).toBeCloseTo(10, 5);
  });

  it('mesh is exempt from frustum culling -- particles range across the whole map, not near the origin', () => {
    const instancer = new ParticleInstancer(4, 0, true);
    expect(instancer.mesh.frustumCulled).toBe(false);
  });
});

describe('TracerBatch construction', () => {
  it('starts with an empty draw range and grows it to match live tracers on update', () => {
    const batch = new TracerBatch(4);
    expect(batch.mesh.geometry.drawRange.count).toBe(0);
    batch.update([spawnTracer(0, 0, 1, 1, 0)], ['#FFFFFF', '#FFFFFF'], null, 0, 0, 0);
    expect(batch.mesh.geometry.drawRange.count).toBe(6); // one quad = 6 indices
  });

  it('the tracer material is transparent and depth-tested, but NOT depth-written, and double-sided', () => {
    // depthWrite: false for the same reason as ParticleInstancer's material
    // -- a tracer fades over its lifetime (tracerAlpha) exactly like a
    // particle does, and two crossing tracers should blend rather than
    // depth-reject one of them.
    const batch = new TracerBatch(4);
    const m = batch.mesh.material;
    expect(m.transparent).toBe(true);
    expect(m.depthTest).toBe(true);
    expect(m.depthWrite).toBe(false);
    // Double-sided deliberately -- see fx.ts's own doc comment on
    // createTracerMaterial for why a per-frame, arbitrary-bearing quad
    // cannot reuse the fixed, once-proven winding units/particles rely on.
    expect(m.side).toBe(THREE.DoubleSide);
  });

  it('draws after every unit via an explicit renderOrder, matching ParticleInstancer', () => {
    const batch = new TracerBatch(4);
    expect(batch.mesh.renderOrder).toBeGreaterThan(0);
  });

  it('mesh is exempt from frustum culling, matching ParticleInstancer/UnitInstancer', () => {
    const batch = new TracerBatch(4);
    expect(batch.mesh.frustumCulled).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// GH-145: the indirect-fire arc. A shell segment is a tracer ribbon whose two
// ends sit at DIFFERENT heights -- that is the whole geometric difference,
// and every test below is about one consequence of it.
// ---------------------------------------------------------------------------

describe('shellSegmentQuad', () => {
  const flat = spawnShell(0, 0, 12, 0, 0, 'mortar');

  it('lifts each end by its own arc height, so the ribbon tilts -- unlike a tracer\'s single shared scalar', () => {
    // Vertex layout mirrors tracerQuadPositions: a0 (0,1,2), a1 (3,4,5),
    // b1 (6,7,8), b0 (9,10,11).
    const p = shellSegmentQuad(flat, 0.1, 0.3, null, 0, 0);
    expect(p[1]).toBe(p[4]); // both vertices at the tail end share one Y
    expect(p[7]).toBe(p[10]); // both at the head end share the other
    // ...and the two ends genuinely differ, which is what a tracer never does.
    expect(p[7]).toBeGreaterThan(p[1]);
  });

  it('falls again past the apex -- the segment past halfway tilts DOWN', () => {
    const p = shellSegmentQuad(flat, 0.7, 0.9, null, 0, 0);
    expect(p[7]).toBeLessThan(p[1]);
  });

  it('never lies on the ground it is drawn over: even at launch it clears SHELL_LIFT_PX', () => {
    // Launch and impact are both at arc height 0. With depthTest on, a
    // ribbon exactly ON the ground does not render -- the same "buried, not
    // misplaced" failure TRACER_LIFT_PX exists to prevent.
    const p = shellSegmentQuad(flat, 0, 0, null, 0, 0);
    expect(p[1]).toBeCloseTo(SHELL_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL, 6);
  });

  it('rides between its OWN two endpoints\' ground heights, not the ground under the arc', () => {
    // 4x4 grid, level 3 at tile (1,1). A shot fired from the flat tile
    // (0.5,0.5) at the raised one (1.5,1.5): the round's baseline is the
    // launch tile's ground at u=0 and the impact tile's at u=1. Sampling the
    // ground UNDER the arc instead would make a bomb bulge over every ridge
    // it passes, which is not how a bomb flies -- and with real height and
    // real depth, terrain occlusion is the depth buffer's job, not the
    // baseline's.
    const elevation = new Uint8Array([0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const s = spawnShell(0.5, 0.5, 1.5, 1.5, 0, 'mortar');
    const launchGround = groundWorldY(elevation, 4, 4, 0.5, 0.5);
    const impactGround = groundWorldY(elevation, 4, 4, 1.5, 1.5);
    expect(impactGround).toBeGreaterThan(launchGround);
    const atLaunch = shellSegmentQuad(s, 0, 0, elevation, 4, 4);
    const atImpact = shellSegmentQuad(s, 1, 1, elevation, 4, 4);
    expect(atLaunch[1]).toBeCloseTo(launchGround + SHELL_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL, 6);
    expect(atImpact[1]).toBeCloseTo(impactGround + SHELL_LIFT_PX * WORLD_Y_PER_LIFT_PIXEL, 6);
  });

  it('the width offset is SHELL_WIDTH_PX and runs PERPENDICULAR to the segment on screen, height included', () => {
    // Screen Y of a lifted point is isoY(x,y) - liftPx (worldToScreen's own
    // convention), so a climbing segment's on-screen direction is NOT its
    // ground bearing. Magnitude alone cannot catch getting this wrong --
    // screenOffsetToWorld reprojects any unit screen direction to exactly
    // the length it was given, so a ribbon offset along the WRONG axis is
    // still exactly SHELL_WIDTH_PX wide. Perpendicularity is the property
    // that actually distinguishes them, and a segment steep enough for the
    // two candidate axes to differ is what makes it observable.
    const cases: [ShellModel, number, number][] = [
      [spawnShell(0, 0, 8, 0, 0, 'mortar'), 0, 0.06], // steepest: straight off the tube
      [spawnShell(0, 0, 0, 8, 0, 'mortar'), 0.4, 0.6],
      [spawnShell(0, 0, 5, 7, 1, 'rocket'), 0.88, 1], // steepest: terminal descent
      [spawnShell(3, 3, 3, 3, 0, 'mortar'), 0.2, 0.4], // degenerate: no ground track
    ];
    for (const [s, uA, uB] of cases) {
      const p = shellSegmentQuad(s, uA, uB, null, 0, 0);
      const screen = (xi: number, yi: number, zi: number) => ({
        x: isoX(p[xi], p[zi]),
        y: isoY(p[xi], p[zi]) - p[yi] / WORLD_Y_PER_LIFT_PIXEL,
      });
      const a0 = screen(0, 1, 2);
      const a1 = screen(3, 4, 5);
      const b0 = screen(9, 10, 11);
      const width = { x: a1.x - a0.x, y: a1.y - a0.y };
      expect(Math.hypot(width.x, width.y)).toBeCloseTo(SHELL_WIDTH_PX, 4);
      const along = { x: b0.x - a0.x, y: b0.y - a0.y };
      const alongLen = Math.hypot(along.x, along.y);
      if (alongLen > 1e-6) {
        expect((width.x * along.x + width.y * along.y) / alongLen).toBeCloseTo(0, 4);
      }
    }
  });

  it('tapers: the tail end is narrower than the head end, so the streak reads as a comet', () => {
    const p = shellSegmentQuad(flat, 0.1, 0.3, null, 0, 0, SHELL_WIDTH_PX * 0.25, SHELL_WIDTH_PX);
    const width = (i: number, j: number) =>
      Math.hypot(isoX(p[i], p[i + 2]) - isoX(p[j], p[j + 2]), isoY(p[i], p[i + 2]) - isoY(p[j], p[j + 2]));
    expect(width(0, 3)).toBeCloseTo(SHELL_WIDTH_PX * 0.25, 4);
    expect(width(9, 6)).toBeCloseTo(SHELL_WIDTH_PX, 4);
  });
});

describe('HDR on the tracer / shell materials', () => {
  it('the hotCore particle fragment shader carries the sparks gain (4.00), the other 1.0', () => {
    expect(createParticleMaterial(true, true).fragmentShader).toContain('vColor * 4.00');
    expect(createParticleMaterial(true, false).fragmentShader).toContain('vColor * 1.0');
  });

  it('the tracer material carries a uHdr uniform, 1 by default', () => {
    const m = createTracerMaterial();
    expect(m.uniforms.uHdr.value).toBe(1);
    expect(m.fragmentShader).toContain('uHdr');
  });

  it('a ShellBatch writes bolt 4 for the depth-tested batch and arc 3.5 for the other', () => {
    const bolt = new ShellBatch(4, { depthTest: true });
    const arc = new ShellBatch(4);
    expect((bolt.mesh.material as THREE.ShaderMaterial).uniforms.uHdr.value).toBe(4);
    expect((arc.mesh.material as THREE.ShaderMaterial).uniforms.uHdr.value).toBe(3.5);
  });

  it('a rifle streak instance colour is 0.45x, an mg streak 0.6x, of a bolt-kind colour', () => {
    const buf = (): TracerInstanceBuffers => ({
      positions: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      colors: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      alphas: new Float32Array(SHELL_TRAIL_SEGMENTS * 4),
    });
    const red = (kind: 'bolt' | 'rifle' | 'mg') => {
      const out = buf();
      writeShellInstances([{ ...spawnShell(0, 0, 7, 0, 0, kind), t: 0.05 }], ['#FF8040', '#00FF00'], null, 0, 0, out, 0);
      return out.colors[0];
    };
    expect(red('rifle') / red('bolt')).toBeCloseTo(0.45, 5);
    expect(red('mg') / red('bolt')).toBeCloseTo(0.6, 5);
  });

  it('a grenade is a dark body with a glint at its head only: 0.06x, then 0.4x on the last segment', () => {
    const out: TracerInstanceBuffers = {
      positions: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      colors: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      alphas: new Float32Array(SHELL_TRAIL_SEGMENTS * 4),
    };
    writeShellInstances([{ ...spawnShell(0, 0, 7, 0, 0, 'grenade'), t: 0.2 }], ['#FF8040', '#00FF00'], null, 0, 0, out, 0);
    const [r0] = hexToLinear('#FF8040');
    // Literals (0.06, 0.4), not HDR_GAINS: the oracle must not read the code under test.
    for (let seg = 0; seg < SHELL_TRAIL_SEGMENTS - 1; seg++) {
      for (let v = 0; v < 4; v++) expect(out.colors[seg * 12 + v * 3]).toBeCloseTo(r0 * 0.06, 6);
    }
    const head = (SHELL_TRAIL_SEGMENTS - 1) * 12;
    for (let v = 0; v < 4; v++) expect(out.colors[head + v * 3]).toBeCloseTo(r0 * 0.4, 6);
    // On the arc batch (uHdr 3.5), with the shipped shell colours (palette
    // reserved.vfx.colors fire #FFB43C and ember #E8541E, one per side), the glint's
    // red crosses bloom's 1.0 -- only just, for ember (about 1.1): faint -- and the
    // body stays far under it.
    for (const hex of ['#FFB43C', '#E8541E']) {
      const [red] = hexToLinear(hex);
      expect(red * 0.4 * 3.5, hex).toBeGreaterThan(1);
      expect(red * 0.06 * 3.5, hex).toBeLessThan(0.25);
    }
  });

  it('no other kind changes colour at its head', () => {
    const out: TracerInstanceBuffers = {
      positions: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      colors: new Float32Array(SHELL_TRAIL_SEGMENTS * 4 * 3),
      alphas: new Float32Array(SHELL_TRAIL_SEGMENTS * 4),
    };
    for (const kind of ['mortar', 'rocket', 'bolt', 'rifle', 'mg'] as const) {
      writeShellInstances([{ ...spawnShell(0, 0, 7, 0, 0, kind), t: 0.05 }], ['#FF8040', '#00FF00'], null, 0, 0, out, 0);
      expect(out.colors[(SHELL_TRAIL_SEGMENTS - 1) * 12], kind).toBe(out.colors[0]);
    }
  });
});

describe('writeShellInstances', () => {
  function sBuffers(capacity: number): TracerInstanceBuffers {
    return {
      positions: new Float32Array(capacity * 4 * 3),
      colors: new Float32Array(capacity * 4 * 3),
      alphas: new Float32Array(capacity * 4),
    };
  }

  it('writes one quad per trail segment per live shell, coloured by side from the tracer palette', () => {
    const shells = [
      { ...spawnShell(0, 0, 12, 0, 0, 'mortar'), t: 1 },
      { ...spawnShell(2, 2, 10, 2, 1, 'rocket'), t: 1 },
    ];
    const out = sBuffers(SHELL_TRAIL_SEGMENTS * 2);
    const count = writeShellInstances(shells, ['#FF0000', '#00FF00'], null, 0, 0, out, 0);
    expect(count).toBe(SHELL_TRAIL_SEGMENTS * 2);
    const [r0, g0, b0] = hexToLinear('#FF0000');
    expect(out.colors[0]).toBeCloseTo(r0, 6);
    expect(out.colors[1]).toBeCloseTo(g0, 6);
    expect(out.colors[2]).toBeCloseTo(b0, 6);
    const [r1] = hexToLinear('#00FF00');
    // Second shell's first quad starts after the first shell's own segments.
    expect(out.colors[SHELL_TRAIL_SEGMENTS * 12]).toBeCloseTo(r1, 6);
  });

  it('writes nothing for a burst streak that has not left the gun yet (t < 0)', () => {
    const shells = [
      { ...spawnShell(0, 0, 7, 0, 0, 'mg'), t: 0.05 },
      { ...spawnShell(0, 0, 7, 0, 0, 'mg'), t: -0.05 },
      { ...spawnShell(0, 0, 7, 0, 0, 'mg'), t: -0.1 },
    ];
    const out = sBuffers(SHELL_TRAIL_SEGMENTS * 3);
    expect(writeShellInstances(shells, ['#FF0000', '#00FF00'], null, 0, 0, out, 0)).toBe(SHELL_TRAIL_SEGMENTS);
  });

  it('fades the streak from tail to head, reaching full alpha only at the round itself', () => {
    const shells = [{ ...spawnShell(0, 0, 12, 0, 0, 'mortar'), t: 1 }];
    const out = sBuffers(SHELL_TRAIL_SEGMENTS);
    writeShellInstances(shells, ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0);
    // Vertex alphas per quad: [tail, tail, head, head] (a0, a1, b1, b0).
    const tailOf = (q: number) => out.alphas[q * 4];
    const headOf = (q: number) => out.alphas[q * 4 + 2];
    expect(tailOf(0)).toBeCloseTo(SHELL_TAIL_ALPHA, 6);
    expect(headOf(SHELL_TRAIL_SEGMENTS - 1)).toBeCloseTo(1, 6);
    for (let q = 0; q < SHELL_TRAIL_SEGMENTS; q++) {
      expect(headOf(q)).toBeGreaterThan(tailOf(q));
      // Joins are continuous: one quad's head alpha IS the next one's tail,
      // so the ramp runs across the whole streak rather than resetting at
      // every segment boundary and banding it.
      if (q > 0) expect(tailOf(q)).toBeCloseTo(headOf(q - 1), 6);
    }
  });

  it('drops the OLDEST shells when the buffer cannot hold them all, for the same reason tracers do', () => {
    const capacityShells = 2;
    const shells = [0, 1, 2, 3].map((i) => ({ ...spawnShell(i, 0, i + 10, 0, 0, 'mortar'), t: 1 }));
    const out = sBuffers(SHELL_TRAIL_SEGMENTS * capacityShells);
    const count = writeShellInstances(shells, ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0);
    expect(count).toBe(SHELL_TRAIL_SEGMENTS * capacityShells);
    // The first quad written is the tail of shell index 2, not index 0. The
    // two width-offset vertices at one end straddle the arc symmetrically,
    // so their mean is the arc point itself whatever the taper is doing --
    // the same "the perp offset cancels" identity the tracer suite uses.
    const meanX = (out.positions[0] + out.positions[3]) / 2;
    const kept = shellPointAt(shells[2], shellTrailSpan(shells[2]).tail);
    const dropped = shellPointAt(shells[0], shellTrailSpan(shells[0]).tail);
    expect(meanX).toBeCloseTo(kept.x, 5);
    expect(meanX).not.toBeCloseTo(dropped.x, 5);
  });
});

// N1b task 13 (R-N14): the production draw path honours `hiddenUntil`, not
// only `shellTrailPoints` (which no draw path calls).
describe('writeShellInstances honours hiddenUntil', () => {
  function sBuffers(capacity: number): TracerInstanceBuffers {
    return {
      positions: new Float32Array(capacity * 4 * 3),
      colors: new Float32Array(capacity * 4 * 3),
      alphas: new Float32Array(capacity * 4),
    };
  }
  const at = (frac: number): ShellModel => {
    const s = { ...spawnShell(0, 0, 12, 0, 1, 'mortar'), hiddenUntil: 0.5 };
    return { ...s, t: s.duration * frac };
  };

  it('writes nothing for a round still short of its hidden stretch', () => {
    const out = sBuffers(SHELL_TRAIL_SEGMENTS);
    expect(writeShellInstances([at(0.4)], ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0)).toBe(0);
  });
  it('past it, draws the streak with its tail no further back than hiddenUntil', () => {
    const s = at(0.55);
    const out = sBuffers(SHELL_TRAIL_SEGMENTS);
    expect(writeShellInstances([s], ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0)).toBe(SHELL_TRAIL_SEGMENTS);
    const meanX = (out.positions[0] + out.positions[3]) / 2;
    expect(meanX).toBeCloseTo(shellPointAt(s, 0.5).x, 5);
  });
});

describe('ShellBatch construction', () => {
  it('starts with an empty draw range and grows it by one quad per trail segment', () => {
    const batch = new ShellBatch(SHELL_TRAIL_SEGMENTS);
    expect(batch.mesh.geometry.drawRange.count).toBe(0);
    batch.update([{ ...spawnShell(0, 0, 12, 0, 0, 'mortar'), t: 1 }], ['#FFFFFF', '#FFFFFF'], null, 0, 0, 0);
    expect(batch.mesh.geometry.drawRange.count).toBe(SHELL_TRAIL_SEGMENTS * 6);
  });

  it('is NOT depth-tested, unlike the tracer material it otherwise shares', () => {
    // The one flag that differs, and the reason band 3 is right. A browser
    // walk caught a mortar round 88 lift pixels up -- three tile-heights,
    // higher than any building on any shipped map -- drawing BEHIND a
    // one-storey house it was passing over. See ShellBatch's own doc
    // comment. Everything else is the tracer contract verbatim.
    const m = new ShellBatch(4).mesh.material;
    expect(m.depthTest).toBe(false);
    expect(new TracerBatch(4).mesh.material.depthTest).toBe(true);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.side).toBe(THREE.DoubleSide);
  });

  it('draws in the FX-ABOVE band -- strictly after TracerBatch, and skips frustum culling', () => {
    const batch = new ShellBatch(4);
    expect(batch.mesh.renderOrder).toBe(FX_RENDER_ORDER_ABOVE);
    expect(batch.mesh.renderOrder).toBeGreaterThan(new TracerBatch(4).mesh.renderOrder);
    // A `.toBeLessThan` against the fog band stood here until Task 10
    // retired it -- an arcing shell over unobserved ground is dimmed by the
    // post pass now, not covered by a quad, so there is nothing left to
    // out-rank.
    expect(batch.mesh.renderOrder).toBeGreaterThan(FX_RENDER_ORDER);
    expect(batch.mesh.frustumCulled).toBe(false);
  });

  // GH-149: the same class, constructed the other way for the direct-fire
  // batch. Both flags together, because either alone would be a different
  // effect -- band 2 with no depth test would sit under the arcing rounds
  // AND ignore the wreck in front of it.
  it('takes the opposite treatment on request -- depth-tested, in the tracer band', () => {
    const bolts = new ShellBatch(4, { depthTest: true, renderOrder: FX_RENDER_ORDER });
    expect(bolts.mesh.material.depthTest).toBe(true);
    expect(bolts.mesh.renderOrder).toBe(FX_RENDER_ORDER);
    expect(bolts.mesh.renderOrder).toBe(new TracerBatch(4).mesh.renderOrder);
    // Everything else is still the shared contract.
    expect(bolts.mesh.material.transparent).toBe(true);
    expect(bolts.mesh.material.depthWrite).toBe(false);
    expect(bolts.mesh.material.side).toBe(THREE.DoubleSide);
    expect(bolts.mesh.frustumCulled).toBe(false);
  });
});

describe('per-kind streak width', () => {
  function sBuffers(capacity: number): TracerInstanceBuffers {
    return {
      positions: new Float32Array(capacity * 4 * 3),
      colors: new Float32Array(capacity * 4 * 3),
      alphas: new Float32Array(capacity * 4),
    };
  }

  // SHELL_WIDTH_PX is now the ARCING kinds' value and a default parameter;
  // SHELL_PROFILES[kind].widthPx is what writeShellInstances reads. Pinned
  // so the constant's own doc comment cannot go quietly stale.
  it('still equals SHELL_WIDTH_PX for the kinds it was tuned as', () => {
    expect(SHELL_PROFILES.mortar.widthPx).toBe(SHELL_WIDTH_PX);
    expect(SHELL_PROFILES.rocket.widthPx).toBe(SHELL_WIDTH_PX);
  });

  // Measured in SCREEN pixels, not world units, and that distinction is the
  // whole test. A first draft compared `Math.hypot(dx, dz)` on the raw world
  // positions and PASSED with the per-kind width removed -- because
  // `screenOffsetToWorld` reprojects a fixed screen offset to a world delta
  // whose length depends on its DIRECTION, and a bolt's flat segment points
  // a different way on screen than an arcing mortar's. It was measuring the
  // bearing, not the width. Broken by hand both ways: with the width source
  // reverted to the single constant this now fails on the bolt line.
  it('writes each kind at its OWN width, measured on screen where the taper is 1', () => {
    const headWidthPx = (kind: 'mortar' | 'bolt'): number => {
      const out = sBuffers(SHELL_TRAIL_SEGMENTS);
      writeShellInstances([{ ...spawnShell(0, 0, 12, 0, 0, kind), t: 0.6 }], ['#FFFFFF', '#FFFFFF'], null, 0, 0, out, 0);
      // Head quad (the last one); its b1/b0 pair is the end where the taper
      // factor is exactly 1, so the offset is the profile's own width.
      const base = (SHELL_TRAIL_SEGMENTS - 1) * 12;
      const screen = (i: number) => ({
        x: isoX(out.positions[base + i], out.positions[base + i + 2]),
        y: isoY(out.positions[base + i], out.positions[base + i + 2]) -
          out.positions[base + i + 1] / WORLD_Y_PER_LIFT_PIXEL,
      });
      const b1 = screen(6);
      const b0 = screen(9);
      return Math.hypot(b1.x - b0.x, b1.y - b0.y);
    };
    expect(headWidthPx('mortar')).toBeCloseTo(SHELL_PROFILES.mortar.widthPx, 4);
    expect(headWidthPx('bolt')).toBeCloseTo(SHELL_PROFILES.bolt.widthPx, 4);
    expect(SHELL_PROFILES.bolt.widthPx).toBeLessThan(SHELL_PROFILES.mortar.widthPx);
  });
});

/**
 * The soft-edge path for `smoke_puff` particles -- `createParticleMaterial`'s
 * own `aSoft` section has the measured account of the artefact this fixes
 * (the collapse dust reading as two flat tan discs with a lighter rim).
 */
/**
 * GH-1705 A1 review (the lead's "smoke shading should not be round", 28 Nov): a smoke_puff is an irregular blob, seeded per particle.
 * The radial feather made every puff a perfect disc, and A1's AO weight showed the disc on the ground.
 *
 * Falsify (run red, then put back): seed `puffShape` from the instance slot instead of the particle's seed (`seed` -> `count` in
 * `writeParticleInstances`: the "survives a repack" row goes red); drop the lobes from `softParticleOps` (`dShaped` -> `d`: the
 * "not radial" row goes red); drop the alpha factor (`alpha * sh.alpha` -> `alpha`: the alpha row goes red); let the lobes push the
 * edge OUT (`1 + lobes` -> `1 - lobes`: the "never past the plain feather" row goes red).
 */
describe('smoke_puff shape (GH-1705 A1 review: not round)', () => {
  const NUMBER = {
    lit: (v: number) => v, add: (a: number, b: number) => a + b, sub: (a: number, b: number) => a - b, mul: (a: number, b: number) => a * b,
    div: (a: number, b: number) => a / b, length2: (x: number, y: number) => Math.hypot(x, y),
    smoothstep: (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); },
    mix: (a: number, b: number, t: number) => a + (b - a) * t,
  } as unknown as Parameters<typeof softParticleOps<number>>[0];
  const alphaAt = (r: number, ang: number, shape: { c: number; s: number; amp2: number; amp3: number }) =>
    softParticleOps(NUMBER, { localX: r * Math.cos(ang), localY: r * Math.sin(ang), alpha: 1, soft: 1, shapeC: shape.c, shapeS: shape.s, amp2: shape.amp2, amp3: shape.amp3 }, false).alpha;

  it('puffShape is a pure function of the seed, inside its ranges, and different from seed to seed', () => {
    expect(puffShape(41)).toEqual(puffShape(41));
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const p = puffShape(seed);
      expect(Math.hypot(p.c, p.s)).toBeCloseTo(1, 9);
      for (const a of [p.amp2, p.amp3]) {
        expect(a).toBeGreaterThanOrEqual(PUFF_LOBE_AMPLITUDE[0]);
        expect(a).toBeLessThanOrEqual(PUFF_LOBE_AMPLITUDE[1]);
      }
      expect(p.alpha).toBeGreaterThanOrEqual(PUFF_ALPHA_RANGE[0]);
      expect(p.alpha).toBeLessThanOrEqual(PUFF_ALPHA_RANGE[1]);
      seen.add(`${p.c.toFixed(3)},${p.amp2.toFixed(3)},${p.alpha.toFixed(3)}`);
    }
    expect(seen.size).toBe(200);
  });

  it('a shaped puff is not radial: at one radius its alpha varies by angle; a zero shape is the old radial feather', () => {
    const shape = puffShape(7);
    const ring = Array.from({ length: 24 }, (_, k) => alphaAt(0.6, (k / 24) * 2 * Math.PI, shape));
    expect(Math.max(...ring) - Math.min(...ring)).toBeGreaterThan(0.1);
    const flat = Array.from({ length: 24 }, (_, k) => alphaAt(0.6, (k / 24) * 2 * Math.PI, { c: 1, s: 0, amp2: 0, amp3: 0 }));
    expect(Math.max(...flat) - Math.min(...flat)).toBeLessThan(1e-12);
  });

  it('the lobes only pull the edge in: a shaped puff never reaches past the plain radial feather', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const shape = puffShape(seed);
      for (const r of [0.2, 0.5, 0.8, 0.99]) for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * 2 * Math.PI;
        expect(alphaAt(r, ang, shape)).toBeLessThanOrEqual(alphaAt(r, ang, { c: 1, s: 0, amp2: 0, amp3: 0 }) + 1e-12);
      }
    }
  });

  it('a soft puff gets its seeded shape and an alpha in the seeded range; a hard sprite keeps a zero shape and its own alpha', () => {
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ sprite: 'shard', alpha_over_life: [0.5, 0.5] }), 1, 1, 0, 1, 5, 0);
    ps.spawn(makeSpec({ sprite: 'smoke_puff', alpha_over_life: [0.5, 0.5] }), 2, 2, 0, 1, 5, 0);
    const out = buffers(8);
    expect(writeParticleInstances(ps, 0, null, 0, 0, out)).toBe(2);
    const soft = out.softs[0] === 1 ? 0 : 1;
    const hard = 1 - soft;
    expect([...out.shapes.slice(hard * 4, hard * 4 + 4)]).toEqual([0, 0, 0, 0]);
    expect(out.alphas[hard]).toBeCloseTo(0.5, 6);
    expect(out.shapes[soft * 4 + 2]).toBeGreaterThan(0);
    expect(out.alphas[soft]).toBeGreaterThanOrEqual(0.5 * PUFF_ALPHA_RANGE[0] - 1e-6);
    expect(out.alphas[soft]).toBeLessThanOrEqual(0.5 * PUFF_ALPHA_RANGE[1] + 1e-6);
    expect(out.alphas[soft]).not.toBeCloseTo(0.5, 6);
  });

  it('spawn_jitter_tiles spreads spawns within its bound, the same way every run; absent, every particle starts on the origin', () => {
    // Falsify: drop the jitter in ParticleSystem.spawnOne (the spread reads 0); or seed it from a global counter or Math.random (the
    // two runs, same draws, differ: what `ThreeRenderer.rotor-wash-clock.test.ts` also catches).
    const positions = (jitter: number | undefined): Array<[number, number]> => {
      let draws = 12345;
      const ps = new ParticleSystem(32, () => '#FFFFFF');
      ps.spawn(makeSpec({ sprite: 'smoke_puff', count: 12, speed_tiles_s: [0.5, 2], cone_deg: 360, ...(jitter === undefined ? {} : { spawn_jitter_tiles: jitter }) }), 10, 10, 0, 1, 5, 0, 0, 0, { rand: () => (draws = (draws * 16807) % 2147483647) / 2147483647, ageSec: 0 });
      const out: Array<[number, number]> = [];
      ps.forEachLive(0, (x, y) => out.push([x, y]));
      return out;
    };
    const a = positions(0.5);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(positions(0.5)).toEqual(a);
    for (const [x, y] of a) {
      expect(Math.abs(x - 10)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(y - 10)).toBeLessThanOrEqual(0.5);
    }
    expect(Math.max(...a.map(([x]) => x)) - Math.min(...a.map(([x]) => x))).toBeGreaterThan(0.3);
    for (const [x, y] of positions(undefined)) expect([x, y]).toEqual([10, 10]);
  });

  it("a puff keeps its shape for its whole life: it survives the instancer repacking when an earlier particle dies", () => {
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ sprite: 'smoke_puff', lifetime_ms: 100 }), 1, 1, 0, 1, 5, 0);
    ps.spawn(makeSpec({ sprite: 'smoke_puff', lifetime_ms: 5000 }), 2, 2, 0, 1, 5, 0);
    const before = buffers(8);
    expect(writeParticleInstances(ps, 0, null, 0, 0, before)).toBe(2);
    const longLived = [...before.shapes.slice(4, 8)];
    ps.step(0.5); // the first puff dies; the long-lived one is now instance 0
    const after = buffers(8);
    expect(writeParticleInstances(ps, 0, null, 0, 0, after)).toBe(1);
    expect([...after.shapes.slice(0, 4)]).toEqual(longLived);
  });
});

describe('particle soft edge (aSoft)', () => {
  it('writeParticleInstances marks a smoke_puff instance soft and a shard not', () => {
    const ps = new ParticleSystem(8, () => '#FFFFFF');
    ps.spawn(makeSpec({ sprite: 'smoke_puff' }), 1, 1, 0, 1, 5, 0);
    ps.spawn(makeSpec({ sprite: 'shard' }), 2, 2, 0, 1, 5, 0);
    const out = buffers(8);
    const n = writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(n).toBe(2);
    expect([...out.softs.slice(0, 2)].sort()).toEqual([0, 1]);
  });

  it('every instance is written every frame -- a stale 1 must not leak onto a later hard-edged particle in the same slot', () => {
    const ps = new ParticleSystem(1, () => '#FFFFFF');
    const out = buffers(1);
    ps.spawn(makeSpec({ sprite: 'smoke_puff' }), 1, 1, 0, 1, 5, 0);
    writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(out.softs[0]).toBe(1);
    ps.step(2); // past the 1000ms lifetime; the slot is free again
    ps.spawn(makeSpec({ sprite: 'spark' }), 1, 1, 0, 1, 5, 0);
    writeParticleInstances(ps, 0, null, 0, 0, out);
    expect(out.softs[0]).toBe(0);
  });

  it('ParticleInstancer carries an aSoft instanced attribute the shader can read', () => {
    const instancer = new ParticleInstancer(4, 0, true);
    const attr = instancer.mesh.geometry.getAttribute('aSoft');
    expect(attr).toBeDefined();
    expect(attr.itemSize).toBe(1);
  });

  it('ParticleInstancer uploads the flag, so a smoke_puff reaches the GPU soft', () => {
    const instancer = new ParticleInstancer(4, 0, true);
    const ps = new ParticleSystem(4, () => '#FFFFFF');
    ps.spawn(makeSpec({ sprite: 'smoke_puff' }), 1, 1, 0, 1, 5, 0);
    instancer.update(ps, null, 0, 0);
    const attr = instancer.mesh.geometry.getAttribute('aSoft') as THREE.BufferAttribute;
    expect((attr.array as Float32Array)[0]).toBe(1);
    // `needsUpdate` is a write-only accessor on BufferAttribute; `version`
    // is what it bumps, and an un-flagged attribute never reaches the GPU.
    expect(attr.version).toBeGreaterThan(0);
  });

  it('the fragment shader feathers ONLY when aSoft is set -- every other sprite keeps the hard fill', () => {
    const m = (new ParticleInstancer(4, 0, true).mesh.material) as THREE.ShaderMaterial;
    // `mix(1.0, feather, vSoft)` is the whole guarantee: at vSoft 0 it is
    // exactly 1.0, so a spark/shard/ring composites bit-identically to
    // before this existed.
    //
    // Matched as the ASSIGNMENT, not as a substring of the shader: the
    // GLSL comment two lines above it in the source names the same
    // expression, so a `toContain` here passed happily with the guard
    // deleted from the code -- found by breaking it (this file's own
    // falsification pass) and it is exactly the "test that cannot fail"
    // this repo keeps finding.
    expect(m.fragmentShader).toMatch(/float a = \S+ \* mix\(1\.0, feather, vSoft\);/);
    expect(m.fragmentShader).toMatch(
      new RegExp(`float feather = 1\\.0 - smoothstep\\(${SOFT_PARTICLE_CORE.toFixed(2)}, 1\\.0, dShaped\\);`)
    );
  });

  it('the feather covers most of the disc -- a narrow one leaves a hard core with a fringe, which is a cutout, not a cloud', () => {
    // The interpolated assertion above pins the WIRING (the shader reads
    // this exact constant) and cannot catch a change to its VALUE, because
    // it is written from that same value. This is the range check that
    // can: at 0.7 the puff is flat out to 70% of its radius and reads as a
    // disc with a soft rim again, which is the artefact this exists to
    // remove.
    expect(SOFT_PARTICLE_CORE).toBeGreaterThan(0);
    expect(SOFT_PARTICLE_CORE).toBeLessThanOrEqual(0.3);
  });

  it('the hard-edged circle cutout is still there -- feathering must not silently widen a puff past its own radius', () => {
    const m = (new ParticleInstancer(4, 0, true).mesh.material) as THREE.ShaderMaterial;
    expect(m.fragmentShader).toContain('if (dot(vLocal, vLocal) > 1.0) discard;');
  });
});

describe('liftedSegmentQuadInto writes the quad in place, byte-identical (final fix wave)', () => {
  // The pre-wave body of liftedSegmentQuad, verbatim: the reference every
  // shell streak and missile body must still reproduce bit for bit.
  function reference(ax: number, ay: number, aY: number, bx: number, by: number, bY: number, wA: number, wB: number): Float32Array {
    const dxScreen = isoX(bx, by) - isoX(ax, ay);
    const dyScreen = isoY(bx, by) - bY / WORLD_Y_PER_LIFT_PIXEL - (isoY(ax, ay) - aY / WORLD_Y_PER_LIFT_PIXEL);
    const len = Math.hypot(dxScreen, dyScreen);
    const nx = len > 0 ? -dyScreen / len : 1;
    const ny = len > 0 ? dxScreen / len : 0;
    const perpA = screenOffsetToWorld((nx * wA) / 2, (ny * wA) / 2);
    const perpB = screenOffsetToWorld((nx * wB) / 2, (ny * wB) / 2);
    return Float32Array.from([
      ax - perpA.dx, aY, ay - perpA.dy,
      ax + perpA.dx, aY, ay + perpA.dy,
      bx + perpB.dx, bY, by + perpB.dy,
      bx - perpB.dx, bY, by - perpB.dy,
    ]);
  }
  const CASES: readonly (readonly [number, number, number, number, number, number, number, number])[] = [
    [1, 2, 0.3, 11, 6, 0.9, 5, 3],
    [3.25, 7.5, 1.1, 3.25, 7.5, 1.1, 2.5, 2.5], // zero length: the fixed fallback
    [0.1, 0.2, 0, 17.3, -4.4, 2.7, 2.5, 2.5],
    [9, 9, 4.2, 8.7, 9.4, 0.01, 7, 1],
  ];
  it('matches the old formula bit for bit, at any offset, touching nothing else', () => {
    for (const c of CASES) {
      const out = new Float32Array(36).fill(-1);
      liftedSegmentQuadInto(out, 12, ...c);
      const ref = reference(...c);
      for (let i = 0; i < 12; i++) expect(Object.is(out[12 + i], ref[i])).toBe(true);
      for (let i = 0; i < 12; i++) expect(out[i]).toBe(-1);
      for (let i = 24; i < 36; i++) expect(out[i]).toBe(-1);
      expect(liftedSegmentQuad(...c)).toEqual(ref);
    }
  });
});

describe('liftedSegmentQuad is the one segment maths (GH-250 T5)', () => {
  it('reproduces shellSegmentQuad exactly for every kind, at several points of flight', () => {
    for (const kind of ['mortar', 'rocket', 'bolt'] as const) {
      const s = spawnShell(1, 2, 11, 6, 0, kind);
      for (const [uA, uB] of [[0, 0.1], [0.4, 0.55], [0.9, 1]] as const) {
        const a = shellPointAt(s, uA);
        const b = shellPointAt(s, uB);
        const y = (u: number, lift: number): number =>
          groundWorldY(null, 0, 0, s.sx, s.sy) +
          (groundWorldY(null, 0, 0, s.tx, s.ty) - groundWorldY(null, 0, 0, s.sx, s.sy)) * u +
          (SHELL_LIFT_PX + lift) * WORLD_Y_PER_LIFT_PIXEL;
        expect(liftedSegmentQuad(a.x, a.y, y(uA, a.liftPx), b.x, b.y, y(uB, b.liftPx), 5, 3)).toEqual(
          shellSegmentQuad(s, uA, uB, null, 0, 0, 5, 3)
        );
      }
    }
  });
});

describe('shellStreakHex (GH-941)', () => {
  const pair: [string, string] = ['#B8FF5A', '#E8541E'];
  it('a hostile bolt draws in the hostile team colour, the own half is untouched', () => {
    expect(shellStreakHex('bolt', 1, 0, pair, '#D93A2B')).toBe('#D93A2B');
    expect(shellStreakHex('bolt', 0, 0, pair, '#D93A2B')).toBe('#B8FF5A');
    // the seat decides what is hostile, not the side number
    expect(shellStreakHex('bolt', 0, 1, pair, '#D93A2B')).toBe('#D93A2B');
  });
  it('every direct kind (bolt, rifle, mg) is recoloured for the other army', () => {
    for (const kind of ['bolt', 'rifle', 'mg']) expect(shellStreakHex(kind, 1, 0, pair, '#D93A2B')).toBe('#D93A2B');
  });
  it('an arcing kind keeps the pair, and so does a call without the colour', () => {
    for (const kind of ['mortar', 'rocket', 'grenade']) expect(shellStreakHex(kind, 1, 0, pair, '#D93A2B')).toBe('#E8541E');
    expect(shellStreakHex('bolt', 1, 0, pair)).toBe('#E8541E');
    expect(shellStreakHex('rifle', 1, 0, pair)).toBe('#E8541E');
    // an unknown kind is not a direct round
    expect(shellStreakHex('nonsense', 1, 0, pair, '#D93A2B')).toBe('#E8541E');
  });
});

describe('hostileStreakGain (GH-941)', () => {
  it('lifts a dim red to the own tracer luminance, and the product is what blooms', () => {
    const own = 0.82;
    const red = 0.18;
    const k = hostileStreakGain(own, red);
    expect(k * red).toBeCloseTo(own, 6);
    expect(red * HDR_GAINS.bolt).toBeLessThan(1);
    expect(k * red * HDR_GAINS.bolt).toBeGreaterThan(1);
  });
  it('never dims, is capped, and survives a degenerate luminance', () => {
    expect(hostileStreakGain(0.3, 0.9)).toBe(1);
    expect(hostileStreakGain(0.82, 0.001)).toBe(HDR_GAINS.hostileStreakMax);
    expect(hostileStreakGain(0.82, 0)).toBe(1);
    expect(hostileStreakGain(0, 0.2)).toBe(1);
  });
});
