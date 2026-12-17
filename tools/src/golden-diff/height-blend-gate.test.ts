// GH-1226 S7: the parity hide (`height-blend-gate.ts`). Every case is a literal; each decision is driven red by a constructed input (the mutations are in the commit message).
import { describe, expect, it } from 'vitest';
import { HEIGHT_BLEND_HIDDEN_CONDITION, HEIGHT_BLEND_LAYER, HEIGHT_BLEND_PARITY_SCENARIOS, heightBlendHiddenLine, heightBlendStep, holdsHeightBlendHidden } from './height-blend-gate';
import { PARITY_ROWS } from './parity-bands';

describe('the parity hide: which node arms hold height-blend hidden (GH-1226 S7)', () => {
  it('the layer and the scenarios are literals: the four highland parity scenarios', () => {
    expect(HEIGHT_BLEND_LAYER).toBe('height-blend');
    expect([...HEIGHT_BLEND_PARITY_SCENARIOS]).toEqual(['relief', 'aftermath', 'rubble', 'ragdoll']);
    expect(HEIGHT_BLEND_HIDDEN_CONDITION).toBe('height-blend: hidden');
  });

  it('a NODE arm holds it hidden on each parity scenario; the LEGACY arm never does (the layer is a no-op there)', () => {
    for (const id of ['relief', 'aftermath', 'rubble', 'ragdoll']) {
      expect(holdsHeightBlendHidden('webgl2', id), id).toBe(true);
      expect(holdsHeightBlendHidden('webgpu', id), id).toBe(true);
      expect(holdsHeightBlendHidden('legacy', id), id).toBe(false);
    }
  });

  it('no other scenario holds it: quiet (flat: its own zero check needs the layer shown) and every gate scenario outside the list', () => {
    for (const id of ['quiet', 'open-ground', 'vehicle', 'kitted', 'fogged', 'graded', 'soft-smoke', 'wetland', 'dusk', 'combat']) {
      expect(holdsHeightBlendHidden('webgpu', id), id).toBe(false);
    }
  });

  it('every layer a parity row reads on a parity scenario is covered by the hide (the rows are the readings the hide protects)', () => {
    const rows = PARITY_ROWS.filter((r) => HEIGHT_BLEND_PARITY_SCENARIOS.includes(r.scenario));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(heightBlendStep('webgpu', r.scenario, r.layer), `${r.scenario}/${r.layer}`).toBe('held');
  });

  it('the height-blend checks themselves are asked with the layer SHOWN (`own`), every other check with it held hidden, on a node arm only', () => {
    expect(heightBlendStep('webgpu', 'relief', 'height-blend')).toBe('own');
    expect(heightBlendStep('webgl2', 'aftermath', 'height-blend')).toBe('own');
    expect(heightBlendStep('webgpu', 'relief', 'ground-albedo')).toBe('held');
    expect(heightBlendStep('legacy', 'relief', 'height-blend')).toBe('none');
    expect(heightBlendStep('webgpu', 'quiet', 'height-blend')).toBe('none');
  });

  it('the line names the arm and carries the `height-blend: hidden` token; absent where nothing is held', () => {
    const line = heightBlendHiddenLine('webgl2', 'rubble');
    expect(line).toContain('height-blend: hidden');
    expect(line).toContain('webgl2');
    expect(heightBlendHiddenLine('legacy', 'rubble')).toBeNull();
    expect(heightBlendHiddenLine('webgpu', 'quiet')).toBeNull();
  });
});
