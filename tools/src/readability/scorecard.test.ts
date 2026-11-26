// The readability scorecard, "What can be seen" row (factory design §9.7, step 12). REPORT ONLY (ruling Q15).
//
// The oracles are LITERALS. The last block runs a real synthetic map through the shipped instrument (measureVersus,
// at the building's shipped size, as map_visibility.test.ts does): one house in the scoring zone must turn its row from
// ok to outside, and nothing else.
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '../../../packages/data/src/index';
import { VERSUS_CAPS, measureVersus } from '../map_visibility';
import { campaignReadings, formatScorecard, score, versusReadings, type Reading } from './scorecard';

const caps = { wholeMap: 0.95, corridorAndZones: 0.92, maxBuiltShare: 0.03, maxHouseShare: 0.4 };

describe('score', () => {
  it('a floor: margin is measured minus cap, and exactly at the cap is ok', () => {
    const rows = score([
      { map: 'a', kind: 'campaign', check: 'fight visible', measured: 0.9, cap: 0.84, dir: 'floor' },
      { map: 'b', kind: 'campaign', check: 'fight visible', measured: 0.84, cap: 0.84, dir: 'floor' },
      { map: 'c', kind: 'campaign', check: 'fight visible', measured: 0.8, cap: 0.84, dir: 'floor' },
    ]);
    expect(rows.map((r) => [r.map, Number(r.margin.toFixed(4)), r.status])).toEqual([
      ['a', 0.06, 'ok'],
      ['b', 0, 'ok'],
      ['c', -0.04, 'outside'],
    ]);
  });

  it('a ceiling: margin is cap minus measured', () => {
    const rows = score([
      { map: 'a', kind: 'versus', check: 'house share of buildings', measured: 0.53, cap: 0.4, dir: 'ceiling' },
      { map: 'b', kind: 'versus', check: 'building share', measured: 0.01, cap: 0.03, dir: 'ceiling' },
    ]);
    expect(rows.map((r) => [r.map, Number(r.margin.toFixed(4)), r.status])).toEqual([
      ['a', -0.13, 'outside'],
      ['b', 0.02, 'ok'],
    ]);
  });
});

describe('the readings', () => {
  it('a campaign map gives one floor reading', () => {
    expect(campaignReadings('beit_sahwan_3', 0.799, 0.84)).toEqual([
      { map: 'beit_sahwan_3', kind: 'campaign', check: 'fight visible', measured: 0.799, cap: 0.84, dir: 'floor' },
    ]);
  });

  it('a versus map: whole map, corridor, each scoring zone (floors), building and house shares (ceilings)', () => {
    const facts = { visible_whole_map: 0.99, visible_corridor: 0.97, visible_w1: 0.9, visible_w2: 1, building_share: 0.01, house_share: 0.5, corridor_tiles: 300 };
    expect(versusReadings('m', facts, ['w1', 'w2'], caps)).toEqual([
      { map: 'm', kind: 'versus', check: 'whole map visible', measured: 0.99, cap: 0.95, dir: 'floor' },
      { map: 'm', kind: 'versus', check: 'seat corridor visible', measured: 0.97, cap: 0.92, dir: 'floor' },
      { map: 'm', kind: 'versus', check: 'zone w1 visible', measured: 0.9, cap: 0.92, dir: 'floor' },
      { map: 'm', kind: 'versus', check: 'zone w2 visible', measured: 1, cap: 0.92, dir: 'floor' },
      { map: 'm', kind: 'versus', check: 'building share', measured: 0.01, cap: 0.03, dir: 'ceiling' },
      { map: 'm', kind: 'versus', check: 'house share of buildings', measured: 0.5, cap: 0.4, dir: 'ceiling' },
    ]);
  });

  it('a fact the instrument did not report is left out, never read as zero or as a pass', () => {
    expect(versusReadings('m', { visible_whole_map: 0.99, visible_corridor: 'n/a' }, ['missing'], caps)).toEqual([
      { map: 'm', kind: 'versus', check: 'whole map visible', measured: 0.99, cap: 0.95, dir: 'floor' },
    ]);
  });
});

describe('formatScorecard', () => {
  const readings: Reading[] = [
    { map: 'b', kind: 'campaign', check: 'fight visible', measured: 0.9, cap: 0.84, dir: 'floor' },
    { map: 'a', kind: 'versus', check: 'house share of buildings', measured: 0.533, cap: 0.4, dir: 'ceiling' },
  ];

  it('says REPORT ONLY, counts the rows outside, and puts the tightest margin first', () => {
    expect(formatScorecard(score(readings), ['t: not measured'])).toBe(
      [
        '# Readability scorecard: what can be seen (REPORT ONLY)',
        '',
        '2 readings on 2 maps; 1 outside their cap. Nothing here is a gate (ruling Q15).',
        '',
        '| Map | Kind | Check | Measured | Cap | Margin (points) | Status |',
        '|---|---|---|---|---|---|---|',
        '| a | versus | house share of buildings | 53.3% | <= 40.0% | -13.3 | outside |',
        '| b | campaign | fight visible | 90.0% | >= 84.0% | +6.0 | ok |',
        '',
        '## Other findings of the instrument',
        '',
        '- t: not measured',
        '',
      ].join('\n'),
    );
  });
});

describe('through the shipped instrument: one house in a scoring zone turns its row outside', () => {
  const SIDE = 64;
  const rows = () => Array.from({ length: SIDE }, () => Array<string>(SIDE).fill('.'));
  const mapOf = (g: string[][]) =>
    parseMap({ id: 'v', name: 'v', width: SIDE, height: SIDE, rows: g.map((r) => r.join('')), markers: { versus_0: [8, 56], versus_1: [56, 8] }, zones: { z: [44, 44, 8, 8] } } as unknown as MapJson);
  const read = async (g: string[][]) => {
    const r = await measureVersus(mapOf(g), { towns: [], scoring: ['z'] }, 'off');
    return score(versusReadings('v', r.facts, ['z'], VERSUS_CAPS));
  };
  const zoneRow = (rs: Awaited<ReturnType<typeof read>>) => rs.find((r) => r.check === 'zone z visible');

  it('open ground: every row ok, the zone row present at 100%', async () => {
    const rs = await read(rows());
    expect(zoneRow(rs)).toMatchObject({ measured: 1, status: 'ok' });
    expect(rs.filter((r) => r.status === 'outside')).toEqual([]);
  });

  it('the same ground with one 2x2 house in the zone: that row, and only the zone and house rows, go outside', async () => {
    const g = rows();
    for (const [x, y] of [[44, 44], [45, 44], [44, 45], [45, 45]]) g[y][x] = 'h';
    const rs = await read(g);
    expect(zoneRow(rs)?.status).toBe('outside');
    expect(zoneRow(rs)?.measured).toBeLessThan(0.92);
    expect(rs.filter((r) => r.status === 'outside').map((r) => r.check).sort()).toEqual(['house share of buildings', 'zone z visible']);
  });
});

describe('cli.ts reads the instrument and its caps, never copies of them', () => {
  it('imports VISIBLE_FLOOR and VERSUS_CAPS from map_visibility and passes them to the readings', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./cli.ts', import.meta.url), 'utf8');
    expect(src).toContain("from '../map_visibility';");
    expect(src).toContain('campaignReadings(id, v.visible, VISIBLE_FLOOR)');
    expect(src).toContain('versusReadings(id, r.facts, scoring, VERSUS_CAPS)');
    expect(src).not.toMatch(/0\.(84|85|92|95)\b/);
  });
});
