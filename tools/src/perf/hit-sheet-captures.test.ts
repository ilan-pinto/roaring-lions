import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HIT_SUBJECTS, LANDING_OFFSETS_MS, backendMismatch, hitSheetHtml, landingName } from './hit-sheet-captures';

const REPO = path.resolve(__dirname, '../../..');
const munitions = JSON.parse(fs.readFileSync(path.join(REPO, 'data/vfx/munitions.json'), 'utf8')) as { structure_hits: { weapons: Record<string, string> } };

describe('the GH-3088 hit sheet (the pure half)', () => {
  it('shows its weapons by step, by literal: rifle on small_arms, 30 mm on light_he, the missiles, RPGs and 120 mm on warhead', () => {
    const step = (id: string): string | undefined => munitions.structure_hits.weapons[HIT_SUBJECTS.find((s) => s.id === id)!.weapon];
    expect(HIT_SUBJECTS.map((s) => s.id)).toEqual(['rifle', '30mm', 'kornet', '120mm', 'hellfire', 'moto-rpg', 'rpg7']);
    expect(HIT_SUBJECTS.map((s) => step(s.id))).toEqual(['small_arms', 'light_he', 'warhead', 'warhead', 'warhead', 'warhead', 'warhead']);
  });
  it('each row\'s unit ships, and carries the weapon the row fires', () => {
    const units = path.join(REPO, 'data/units');
    const weaponsOf = (unit: string): string[] => {
      const file = fs.readdirSync(units).map((side) => path.join(units, side, `${unit}.json`)).find((f) => fs.existsSync(f));
      return file === undefined ? [] : (JSON.parse(fs.readFileSync(file, 'utf8')) as { weapons: { id: string }[] }).weapons.map((w) => w.id);
    };
    for (const s of HIT_SUBJECTS) expect(weaponsOf(s.unit), `${s.id}: ${s.unit}`).toContain(s.weapon);
  });
  it('lays one row per subject, zoom and rung, one column per label, and escapes a label', () => {
    const html = hitSheetHtml(['before', 'a<b'], [{ subject: 'rifle', zoom: 1, tMs: 150, files: { before: 'b.png', 'a<b': 'a.png' } }]);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('a&lt;b');
    expect(html).toContain('src="b.png"');
  });
  it('refuses a sheet taken on a backend other than the one asked for', () => {
    const metal = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)';
    const soft = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
    expect(backendMismatch('metal', metal)).toBeNull();
    expect(backendMismatch('swiftshader', soft)).toBeNull();
    expect(backendMismatch('metal', soft)).toContain('asked for Metal');
    expect(backendMismatch('swiftshader', metal)).toContain('asked for SwiftShader');
  });
  it('--landing: seven pictures, 0 to 300 ms after the landing, every 50 ms (3 frames at 60 fps), named by the offset', () => {
    expect([...LANDING_OFFSETS_MS]).toEqual([0, 50, 100, 150, 200, 250, 300]);
    for (let i = 1; i < LANDING_OFFSETS_MS.length; i++) expect((LANDING_OFFSETS_MS[i] - LANDING_OFFSETS_MS[i - 1]) / (1000 / 60)).toBeCloseTo(3, 9);
    expect(landingName('120mm', 2.5, 50)).toBe('120mm-z2.5-land+050.png');
    expect(landingName('rifle', 1, 0)).toBe('rifle-z1-land+000.png');
  });
});
