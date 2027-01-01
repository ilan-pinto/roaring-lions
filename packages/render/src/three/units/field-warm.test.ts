/**
 * GH-3424: the two pure pieces of the load warm (`field-warm.ts`): the one list of the unit types on the field, and the first use of
 * programs that have linked. The renderer's wiring of both is `ThreeRenderer.field-warm.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { LinkedFirstUse, unitsOnField } from './field-warm';

/** Five slots: a KDF tank, a second one, an enemy rifle team, a dead enemy mortar, and the same tank type on the enemy's side. */
const state = { alive: [1, 1, 1, 0, 1], side: [0, 0, 1, 1, 1], typeIdx: [0, 0, 1, 2, 0] };
const ids = ['tank', 'rifles', 'mortar'];
const typeIdOf = (i: number): string => ids[i];
const plain = (typeId: string): string => typeId;

describe('the unit types on the field', () => {
  it('names each type once per side, both sides, and never a dead one', () => {
    expect(unitsOnField(state, 5, typeIdOf, plain)).toEqual([
      { key: 'tank', typeId: 'tank', side: 0 },
      { key: 'rifles', typeId: 'rifles', side: 1 },
      { key: 'tank', typeId: 'tank', side: 1 },
    ]);
  });

  it('carries the template key the renderer draws that side with', () => {
    const bySide = (typeId: string, side: number): string => (side === 1 ? `${typeId}#s1` : typeId);
    expect(unitsOnField(state, 5, typeIdOf, bySide).map((u) => u.key)).toEqual(['tank', 'rifles#s1', 'tank#s1']);
  });

  it('reads no further than the count it is given', () => {
    expect(unitsOnField(state, 2, typeIdOf, plain).map((u) => u.typeId)).toEqual(['tank']);
  });
});

function program(ready: boolean) {
  const p = {
    ready,
    uniforms: 0,
    attributes: 0,
    isReady: (): boolean => p.ready,
    getUniforms: (): unknown => p.uniforms++,
    getAttributes: (): unknown => p.attributes++,
  };
  return p;
}

describe('the first use of a linked program', () => {
  it('waits while the link has not ended, then uses the program once', () => {
    const use = new LinkedFirstUse();
    const p = program(false);
    use.step([p]);
    use.step([p]);
    expect([p.uniforms, p.attributes]).toEqual([0, 0]);
    p.ready = true;
    use.step([p]);
    use.step([p]);
    expect([p.uniforms, p.attributes]).toEqual([1, 1]);
  });

  it('does not let one unlinked program hold up the others, and picks up a program that arrives later', () => {
    const use = new LinkedFirstUse();
    const slow = program(false);
    const linked = program(true);
    use.step([slow, linked]);
    expect([slow.uniforms, linked.uniforms]).toEqual([0, 1]);
    const late = program(true);
    use.step([slow, linked, late]);
    expect([slow.uniforms, linked.uniforms, late.uniforms]).toEqual([0, 1, 1]);
  });

  it('leaves alone a program that answers nothing (a lost context returns null)', () => {
    const use = new LinkedFirstUse();
    const p = program(false);
    (p as unknown as { isReady: () => null }).isReady = () => null;
    use.step([p]);
    expect(p.uniforms).toBe(0);
  });
});
