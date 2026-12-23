import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HIT_SUBJECTS, backendMismatch, hitSheetHtml } from './hit-sheet-captures';

const REPO = path.resolve(__dirname, '../../..');
const munitions = JSON.parse(fs.readFileSync(path.join(REPO, 'data/vfx/munitions.json'), 'utf8')) as { structure_hits: { weapons: Record<string, string> } };

describe('the GH-3088 hit sheet (the pure half)', () => {
  it('shows one weapon from each step, by literal: rifle on small_arms, 30 mm on light_he, Kornet and 120 mm on warhead', () => {
    const step = (id: string): string | undefined => munitions.structure_hits.weapons[HIT_SUBJECTS.find((s) => s.id === id)!.weapon];
    expect(HIT_SUBJECTS.map((s) => s.id)).toEqual(['rifle', '30mm', 'kornet', '120mm']);
    expect([step('rifle'), step('30mm'), step('kornet'), step('120mm')]).toEqual(['small_arms', 'light_he', 'warhead', 'warhead']);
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
});
