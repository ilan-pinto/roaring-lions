/**
 * GH-2182 item 1: the instanced running gear's two terms hand the tread texel from the vertex stage to the colour stage. That hand-over
 * used to sit in a variable of the term table's closure, so a table used for a second twin, or two builds that interleave, read the
 * OTHER twin's varying. It is keyed on the twin's own build context now. The terms run here against a recording stub of three's TSL
 * (every node is a proxy that remembers which twin made it; the maths records what the colour term asked of the tread), so the
 * interleaving the shipped code never produces can be produced on purpose.
 *
 * Falsified by hand, listed in the commit message: the old closure variable (`let trackState`) reads twin B's varying for twin A's colour.
 */
import { describe, expect, it } from 'vitest';
import { RUNNING_GEAR_INSTANCED_SEGMENT, runningGearInstancedTerms, type RunningGearMaths } from './running-gear.node';
import type { UnitTermContext } from './unit-material.node';

/** A node that is whatever is asked of it, and remembers its twin. `toVarying` makes the tread's varying, tagged with the twin. */
type StubNode = ((...args: unknown[]) => StubNode) & { readonly [key: string]: StubNode };
function node(tag: string): StubNode {
  return new Proxy(function () {}, {
    get: (_t, p) => (p === 'toVarying' ? () => ({ tag, x: `${tag}.x`, y: `${tag}.y`, z: `${tag}.z` }) : node(tag)),
    apply: () => node(tag),
  }) as unknown as StubNode;
}

function contextFor(tag: string): UnitTermContext {
  const T = new Proxy({}, { get: () => node(tag) });
  const ops = new Proxy({}, { get: () => () => node(tag) });
  return {
    W: { Vector4: class {}, Vector2: class {} },
    T,
    o: ops,
    legacy: {},
    objectArray: () => node(tag),
    objectUniform: () => node(tag),
    position: node(tag),
    normal: node(tag),
    color: node(tag),
  } as unknown as UnitTermContext;
}

function stubMaths(asked: unknown[][]): RunningGearMaths {
  const flat = (_o: unknown, p: readonly unknown[]): unknown[] => [p[0], p[1], p[2]];
  return {
    rgVertexOps: flat,
    rgNormalOps: flat,
    // What the colour term asked of the tread: `[track.x, track.y]`.
    rgPhaseOps: (_o: unknown, _loop: unknown, _side: unknown, _pitch: unknown, track: unknown[]) => {
      asked.push(track);
      return node('phase');
    },
    rgBarOps: () => node('bar'),
    uniformsOf: () => undefined,
    instancedUniformsOf: () => ({ uRgState: { value: {} }, uRgAxle: { value: [] }, uRgRowBase: { value: 0 }, uRgPitchInv: { value: [0, 0] } }),
    trackTexel: 2,
    matrixTexel: 3,
    maxWheels: 2,
    wheelAttribute: '_rl_wheel',
    trackAttribute: '_rl_track',
  } as unknown as RunningGearMaths;
}

describe('the instanced running gear hands the tread varying to the right twin', () => {
  it('two twins built from ONE term table, interleaved, each colour term reads its own twin\'s varying', () => {
    const asked: unknown[][] = [];
    const terms = runningGearInstancedTerms(stubMaths(asked));
    expect(terms.map((t) => t.segment)).toEqual([RUNNING_GEAR_INSTANCED_SEGMENT, RUNNING_GEAR_INSTANCED_SEGMENT]);
    const [vertex, colour] = terms;
    const a = contextFor('A');
    const b = contextFor('B');
    vertex.apply(a);
    vertex.apply(b);
    colour.apply(a);
    colour.apply(b);
    expect(asked).toEqual([['A.x', 'A.y'], ['B.x', 'B.y']]);
  });

  it('a colour term that runs before its twin\'s vertex term says so, even when another twin has built one', () => {
    const terms = runningGearInstancedTerms(stubMaths([]));
    terms[0].apply(contextFor('A'));
    expect(() => terms[1].apply(contextFor('B'))).toThrow(/before the vertex term/);
  });
});
