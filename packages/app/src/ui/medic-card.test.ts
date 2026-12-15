import { describe, expect, it } from 'vitest';
import { medicCardLine } from './medic-card';

// GH-1946: the medic's card line. The states are LITERALS (tuning.ts: MED_IDLE 0, MED_TENDING 5, MED_TENDING_ORDERED 6), not imported from the code under test.
describe('medicCardLine', () => {
  const RADIUS_8 = 8 * 8 * 65536; // tend_radius_tiles 8, squared, Q16.16
  it('says what a tending medic is doing, for an automatic and an ordered tend alike', () => {
    expect(medicCardLine({ tendRadiusSq: RADIUS_8, state: 5, patientName: 'Rifle Squad' })).toEqual({ key: 'hud.card.medic.tending', params: { name: 'Rifle Squad' } });
    expect(medicCardLine({ tendRadiusSq: RADIUS_8, state: 6, patientName: 'Rifle Squad' })).toEqual({ key: 'hud.card.medic.tending', params: { name: 'Rifle Squad' } });
  });
  it('an idle medic says what it does, with the reach in whole tiles', () => {
    expect(medicCardLine({ tendRadiusSq: RADIUS_8, state: 0, patientName: null })).toEqual({ key: 'hud.card.medic.idle', params: { n: 8 } });
    expect(medicCardLine({ tendRadiusSq: RADIUS_8, state: 1, patientName: null })).toEqual({ key: 'hud.card.medic.idle', params: { n: 8 } }); // rescuing: the idle line, not a tend
  });
  it('a tend with no patient named falls back to the idle line, never an empty name', () => {
    expect(medicCardLine({ tendRadiusSq: RADIUS_8, state: 5, patientName: null })?.key).toBe('hud.card.medic.idle');
  });
  it('no line for a unit without the job: a non-medic, or a medic whose data has it off', () => {
    expect(medicCardLine({ tendRadiusSq: 0, state: 0, patientName: null })).toBeNull();
    expect(medicCardLine({ tendRadiusSq: 0, state: 5, patientName: 'x' })).toBeNull();
  });
});
