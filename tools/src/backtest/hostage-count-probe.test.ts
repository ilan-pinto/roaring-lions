import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { placedPeople, readings } from './hostage-count-probe';

const IDS = new Set(['a', 'b']);
const log = [
  { id: 'a', label: 'a (no orders)', result: 'defeat', evacuated: 0 },
  { id: 'a', label: 'a', result: 'victory', evacuated: 3 },
  { id: 'c', label: 'c', result: 'victory', evacuated: 9 },
  { id: 'b', label: 'b', result: 'victory' },
];

describe('the hostage-count probe reader', () => {
  it('pairs each winning run with ITS own end, not the earlier defeat of the same mission', () => {
    const ends = [
      { index: 0, id: 'a', written: 0 },
      { index: 1, id: 'a', written: 3 },
      { index: 2, id: 'c', written: 1 },
      { index: 3, id: 'b', written: 2 },
    ];
    expect(readings(log, ends, IDS)).toEqual([
      { id: 'a', label: 'a', arrived: 3, written: 3 },
      { id: 'b', label: 'b', arrived: 0, written: 2 },
    ]);
  });
  it('reads a run that never ended as undefined, not as 0', () => {
    expect(readings(log, [], IDS).map((r) => r.written)).toEqual([undefined, undefined]);
  });
  it('knows which shipped missions flag a hostages evacuation: the seven the issue lists', () => {
    const ids = Object.entries(missions as unknown as Record<string, Parameters<typeof placedPeople>[0]>)
      .filter(([, m]) => placedPeople(m).hostages)
      .map(([id]) => id)
      .sort();
    expect(ids).toEqual([
      'beit_sahwan_4_subterranean',
      'bir_tarsha_3_clearance',
      'bir_tarsha_5_subterranean',
      'khan_rafid_4_clearance',
      'mina_sahil_4_clearance',
      'qasr_liwan_1_recon',
      'qasr_liwan_3_buildup',
    ]);
  });
});
