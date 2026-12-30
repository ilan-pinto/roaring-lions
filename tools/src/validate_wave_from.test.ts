// GH-2277: a wave unit's `from` is a spawn marker; a tunnel id there is refused by name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { waveFromFailures } from '../validate_wave_from.mjs';

const markers = new Set(['spawn_n', 'spawn_s']);
const tunnels = new Set(['tun_a']);
const wave = (from: string): object[] => [{ at: 10, to: 'spawn_s', units: [{ unit: 'militia_cell', count: 2, from }] }];

describe('waveFromFailures', () => {
  it('accepts a spawn marker', () => {
    expect(waveFromFailures(wave('spawn_n'), markers, tunnels, 'm.json')).toEqual([]);
  });
  it('refuses a tunnel id, naming it', () => {
    const f = waveFromFailures(wave('tun_a'), markers, tunnels, 'm.json');
    expect(f).toHaveLength(1);
    expect(f[0]).toContain('tunnel id');
    expect(f[0]).toContain('tun_a');
  });
  it('refuses a wave unit with no from (the schema does not require one; the runtime throws when the wave comes)', () => {
    const f = waveFromFailures([{ at: 10, to: 'spawn_s', units: [{ unit: 'militia_cell', count: 2 }] }], markers, tunnels, 'm.json');
    expect(f).toEqual(['m.json: wave unit "militia_cell" has no from; name a spawn marker']);
  });
  it('still refuses an unknown name', () => {
    expect(waveFromFailures(wave('nowhere'), markers, tunnels, 'm.json')[0]).toContain('unknown marker');
  });
});

// The wiring: validate_data.mjs runs its sweep at import time, so the gate is pinned by its source. It must hand every mission's
// waves to waveFromFailures with the map's tunnel ids, and must not keep the old marker-only check of `from` beside it.
describe('validate_data.mjs runs it on every mission', () => {
  const src = readFileSync(join(__dirname, '..', 'validate_data.mjs'), 'utf8');
  it('calls waveFromFailures with the waves, the markers and the tunnel ids', () => {
    expect(src).toMatch(/failures\.push\(\.\.\.waveFromFailures\(mi\.enemy\?\.waves, markerNames, new Set\(tunnelsById\.keys\(\)\), rel\(file\)\)\)/);
  });
  it('no longer checks a wave unit\'s from as a bare marker', () => {
    expect(src).not.toMatch(/wantMarker\(u\.from/);
  });
});
