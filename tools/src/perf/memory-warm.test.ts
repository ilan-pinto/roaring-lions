import { describe, expect, it } from 'vitest';
import { warmLine, type WarmReading } from './memory-warm';

const under: WarmReading = {
  soldier: { heldMiB: 720.34, warmed: ['inf_squad', 'moto_rpg', 'rpg_team'] },
  vehicle: { heldMiB: 720.34, warmed: ['mbt_lavi', 'technical'], cold: [] },
};

describe('GH-3181: the first frame\'s warm-up, as perf:memory prints it', () => {
  it('says nothing where no mission runs, or before its first frame', () => {
    expect(warmLine(null)).toBeNull();
    expect(warmLine({ soldier: null, vehicle: null })).toBeNull();
  });

  it('counts what was warmed against the ceiling', () => {
    expect(warmLine(under, 865)).toBe('first frame: 720.3 of 865 MiB counted; warmed 3 soldier model(s) and 2 vehicle type(s)');
  });

  it('names the vehicle types the ceiling left as they were', () => {
    const w = { ...under, vehicle: { heldMiB: 860, warmed: ['mbt_lavi'], cold: ['gun_truck', 'technical'] } };
    expect(warmLine(w, 865)).toMatch(/warmed 3 soldier model\(s\) and 1 vehicle type\(s\); left as they were: gun_truck, technical$/);
  });

  it('a mission over the ceiling is called out: it warmed nothing', () => {
    const over: WarmReading = { soldier: { heldMiB: 880.12, warmed: [] }, vehicle: { heldMiB: 880.12, warmed: [], cold: ['technical'] } };
    expect(warmLine(over, 865)).toMatch(/^first frame: 880\.1 of 865 MiB counted, OVER: nothing warmed/);
    // On the ceiling exactly is not over (`warmWithin` and `warmSoldierTypes` both test `held > ceiling`).
    expect(warmLine({ ...under, soldier: { heldMiB: 865, warmed: ['inf_squad'] } }, 865)).not.toMatch(/OVER/);
  });

  it('reads the ceiling from the rule itself', () => {
    expect(warmLine(under)).toMatch(/ of 865 MiB counted/);
  });

  it('a renderer that reports vehicles only says so', () => {
    expect(warmLine({ ...under, soldier: null }, 865)).toMatch(/warmed 0 soldier model\(s\) and 2 vehicle type\(s\) \(no soldier report\)$/);
  });
});
