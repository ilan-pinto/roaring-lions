// GH-2847 (officers S11): a step is reached by missions survived, and each is a delta of its own. Every number below is a literal.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { units } from './index';
import { SERVICE_PATH, applyService, serviceReached } from './officer-service';

const MAYA = units.officer_infantry;
const radius = (u: typeof MAYA): number => u.aura.area[0].radius;

describe('an officer\'s service', () => {
  it('Maya: a wider presence from her third mission, a third rally from her sixth, and nothing before', () => {
    expect([0, 2, 3, 5, 6, 40].map((n) => [n, radius(applyService(MAYA, n)), applyService(MAYA, n).orders.rally.charges])).toEqual([
      [0, 5, 2], [2, 5, 2], [3, 6, 2], [5, 6, 2], [6, 6, 3], [40, 6, 3],
    ]);
  });
  it('two steps on one path add up: each is a delta of its own, not a total', () => {
    const u = { ...MAYA, service: [{ missions: 1, patch: { 'aura.area[0].radius': 1 } }, { missions: 2, patch: { 'aura.area[0].radius': 2 } }] };
    expect([1, 2].map((n) => applyService(u, n).aura.area[0].radius)).toEqual([6, 8]);
  });
  it('never writes on the shipped data, and hands back the same object when nothing is reached', () => {
    applyService(MAYA, 6);
    expect([radius(MAYA), MAYA.orders.rally.charges]).toEqual([5, 2]);
    expect(applyService(MAYA, 2)).toBe(MAYA);
    expect(applyService(units.inf_squad, 99)).toBe(units.inf_squad);
    expect(serviceReached(units.officer_fires, 99)).toEqual([]);
  });
  it('refuses a path off the list, and one the officer does not have', () => {
    const with_ = (path: string) => ({ ...MAYA, service: [{ missions: 1, patch: { [path]: 1 } }] });
    expect(() => applyService(with_('hull.hp'), 1)).toThrow('service may not touch');
    expect(() => applyService(with_('orders.dig_in.charges'), 1)).toThrow('has no orders.dig_in.charges');
  });
  it('its list of paths is the schema\'s', () => {
    const schema = JSON.parse(readFileSync(new URL('../../../data/schemas/unit.schema.json', import.meta.url), 'utf8'));
    expect(SERVICE_PATH.source).toBe(schema.properties.service.items.properties.patch.propertyNames.pattern);
  });
});
