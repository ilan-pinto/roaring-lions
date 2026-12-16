import { describe, expect, it } from 'vitest';
import { gaitShape } from './replant';

describe('gaitShape, the walk, run and sprint bands', () => {
  it('walks below 2.0 m/s: stance 0.6, lift 0.1', () => {
    expect(gaitShape(0)).toEqual({ stance: 0.6, lift: 0.1 });
    expect(gaitShape(1.9)).toEqual({ stance: 0.6, lift: 0.1 });
  });

  it('runs from 2.0 m/s up to 4.0: stance 0.42, lift 0.15', () => {
    expect(gaitShape(2.0)).toEqual({ stance: 0.42, lift: 0.15 });
    expect(gaitShape(3.9)).toEqual({ stance: 0.42, lift: 0.15 });
  });

  it('sprints from 4.0 m/s: stance 0.32, lift 0.2', () => {
    expect(gaitShape(4.0)).toEqual({ stance: 0.32, lift: 0.2 });
    expect(gaitShape(7)).toEqual({ stance: 0.32, lift: 0.2 });
  });
});
