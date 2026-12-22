import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HEIGHT_BLEND_LAYER,
  HEIGHT_BLEND_RECORD_KEY,
  HEIGHT_BLEND_ZOOMS,
  changedPixelCount,
  heightBlendColumnRefusals,
  heightBlendCondition,
  heightBlendRefusals,
  heightBlendRows,
  heightBlendTable,
  HIDE_HEIGHT_BLEND_SCRIPT,
  hideHeightBlendOnPage,
  hideRefusal,
  modeHasRecord,
  quietRowRefusals,
  readHeightBlendState,
  settleHeightBlendField,
  stateRefusals,
  type HeightBlendReading,
  type HeightBlendState,
} from './webgpu-height-blend-lib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (rel: string): string => readFileSync(path.resolve(HERE, rel), 'utf8');

const pass = (sceneCalls: number, shadow = 20, ao = 30): HeightBlendReading['perPass'] => ({
  shadow: { calls: shadow, objects: shadow },
  scene: { calls: sceneCalls, objects: sceneCalls },
  ao: { calls: ao, objects: ao },
  post: { calls: 6, objects: 6 },
});
// Literal states: a baked 48x48 field with the blend shown, the 1x1 placeholder, and no record.
const BAKED: HeightBlendState = { mode: 'on', record: true, placeholder: false, fieldWidth: 48, fieldHeight: 48, amp: 1 };
const PLACEHOLDER: HeightBlendState = { mode: 'on', record: true, placeholder: true, fieldWidth: 1, fieldHeight: 1, amp: 1 };
const NONE: HeightBlendState = { mode: 'off', record: false, placeholder: false, fieldWidth: 0, fieldHeight: 0, amp: null };
const good = (): HeightBlendReading[] =>
  HEIGHT_BLEND_ZOOMS.flatMap((zoom): HeightBlendReading[] => [
    { zoom, mode: 'on', perPass: pass(140), triangles: 590_000, state: BAKED },
    { zoom, mode: 'off', perPass: pass(140), triangles: 590_000, state: NONE },
  ]);

describe('the constants', () => {
  it('the record key and the layer name are the render package\'s own, copied: a rename there fails here', () => {
    expect(src('../../../packages/render/src/three/terrain/height-blend-record.ts')).toContain(`HEIGHT_BLEND_KEY = '${HEIGHT_BLEND_RECORD_KEY}'`);
    expect(src('../../../packages/render/src/three/debug-layers.ts')).toContain(`'${HEIGHT_BLEND_LAYER}'`);
  });
  it('the zooms are the design\'s budget zooms', () => {
    expect([...HEIGHT_BLEND_ZOOMS]).toEqual([0.5, 1, 2.5]);
  });
  it('only an on boot installs a record; the condition token carries the mode', () => {
    expect(modeHasRecord('on')).toBe(true);
    expect(modeHasRecord('off')).toBe(false);
    expect(modeHasRecord('hidden')).toBe(false);
    expect(heightBlendCondition('hidden')).toBe('height-blend: hidden');
  });
});

describe('readHeightBlendState reads the material the twin reads', () => {
  it('no record', () => {
    expect(readHeightBlendState({ userData: {} }, 'off')).toEqual(NONE);
  });
  it('the 1x1 placeholder is a placeholder; the baked field is not', () => {
    expect(readHeightBlendState({ userData: { [HEIGHT_BLEND_RECORD_KEY]: { field: { image: { width: 1, height: 1 } }, amp: 1 } } }, 'on')).toEqual(PLACEHOLDER);
    expect(readHeightBlendState({ userData: { [HEIGHT_BLEND_RECORD_KEY]: { field: { image: { width: 48, height: 48 } }, amp: 1 } } }, 'on')).toEqual(BAKED);
  });
  it('a record with no readable field is a placeholder, never a baked one (fail closed)', () => {
    expect(readHeightBlendState({ userData: { [HEIGHT_BLEND_RECORD_KEY]: { amp: 1 } } }, 'on').placeholder).toBe(true);
  });
});

describe('stateRefusals: an arm that is not the mode it was asked for', () => {
  it('a baked on page and a record-free off or hidden page are clean', () => {
    expect(stateRefusals(BAKED)).toEqual([]);
    expect(stateRefusals(NONE)).toEqual([]);
    expect(stateRefusals({ ...NONE, mode: 'hidden' })).toEqual([]);
  });
  it('on with no record (the on arm draws today\'s graph)', () => {
    expect(stateRefusals({ ...NONE, mode: 'on' }).join('\n')).toContain('no record');
  });
  it('on with the placeholder still bound (the bake never landed): refused', () => {
    expect(stateRefusals(PLACEHOLDER).join('\n')).toContain('1x1 placeholder');
  });
  it('on with amp 0 (the layer hidden): refused', () => {
    expect(stateRefusals({ ...BAKED, amp: 0 }).join('\n')).toContain('amp is 0');
  });
  it('off or hidden with a record: refused', () => {
    expect(stateRefusals({ ...BAKED, mode: 'off' }).join('\n')).toContain('still has a record');
    expect(stateRefusals({ ...BAKED, mode: 'hidden' }).join('\n')).toContain('still has a record');
  });
});

describe('settleHeightBlendField', () => {
  it('returns as soon as the field is baked, polling while it is the placeholder', async () => {
    let polls = 0;
    const out = await settleHeightBlendField(
      () => (polls < 3 ? PLACEHOLDER : BAKED),
      async () => {
        polls++;
      }
    );
    expect(out).toEqual(BAKED);
    expect(polls).toBe(3);
  });
  it('throws, naming the placeholder, when the bake never lands', async () => {
    await expect(settleHeightBlendField(() => PLACEHOLDER, async () => {}, 5)).rejects.toThrow(/did not leave the placeholder in 5 polls/);
  });
  it('throws on a page with no record at all', async () => {
    await expect(settleHeightBlendField(() => ({ ...NONE, mode: 'on' }), async () => {}, 3)).rejects.toThrow(/record false/);
  });
});

describe('heightBlendRefusals: the probe cannot pass vacuously', () => {
  it('a good on/off pair at every zoom reads clean, and its call deltas are the budget\'s zeros', () => {
    expect(heightBlendRefusals(good())).toEqual([]);
    for (const r of heightBlendRows(good())) expect([r.sceneCalls, r.shadowCalls, r.aoCalls, r.triangles, r.fieldBound]).toEqual([0, 0, 0, 0, 1]);
  });
  it('REFUSES an on arm whose field is the placeholder (the falsification: the baked field is never bound)', () => {
    const rs = good().map((r) => (r.mode === 'on' ? { ...r, state: PLACEHOLDER } : r));
    const out = heightBlendRefusals(rs);
    expect(out.length).toBe(HEIGHT_BLEND_ZOOMS.length);
    expect(out.join('\n')).toContain('placeholder');
  });
  it('REFUSES an on arm with no record, and an off arm that still has one', () => {
    expect(heightBlendRefusals(good().map((r) => (r.mode === 'on' ? { ...r, state: { ...NONE, mode: 'on' as const } } : r))).join('\n')).toContain('no record');
    expect(heightBlendRefusals(good().map((r) => (r.mode === 'off' ? { ...r, state: { ...BAKED, mode: 'off' as const } } : r))).join('\n')).toContain('still has a record');
  });
  it('REFUSES a table with a hole in it', () => {
    expect(heightBlendRefusals(good().filter((r) => !(r.zoom === 1 && r.mode === 'off'))).join('\n')).toContain('z1: no off reading');
    expect(heightBlendRefusals([]).length).toBe(HEIGHT_BLEND_ZOOMS.length);
  });
  it('a placeholder on page reads as NOT bound in the table (fieldBound 0), so the table cannot show a field that was never bound', () => {
    const rs = good().map((r) => (r.mode === 'on' ? { ...r, state: PLACEHOLDER } : r));
    expect(heightBlendRows(rs).map((r) => r.fieldBound)).toEqual([0, 0, 0]);
  });
  it('a nonzero call delta is reported in the table, not refused (a finding for the budget)', () => {
    const rs = good().map((r) => (r.mode === 'on' && r.zoom === 1 ? { ...r, perPass: pass(143, 22, 30) } : r));
    expect(heightBlendRefusals(rs)).toEqual([]);
    const row = heightBlendRows(rs).find((r) => r.zoom === 1);
    expect([row?.sceneCalls, row?.shadowCalls, row?.aoCalls]).toEqual([3, 2, 0]);
    expect(heightBlendTable(rs).join('\n')).toContain('| z1 | 143 / 140 | 3 | 2 | 0 | 0 | 1 |');
  });
});

describe('the quiet row', () => {
  it('counts changed RGBA pixels, and refuses frames of different size', () => {
    expect(changedPixelCount([1, 2, 3, 255, 4, 5, 6, 255], [1, 2, 3, 255, 4, 5, 7, 255])).toBe(1);
    expect(changedPixelCount([1, 2, 3, 255], [1, 2, 3, 255])).toBe(0);
    expect(changedPixelCount([1, 2, 3, 255], [1, 2, 3, 255, 0, 0, 0, 0])).toBeNull();
  });
  it('a count in the alpha byte alone is a change', () => {
    expect(changedPixelCount([1, 2, 3, 255], [1, 2, 3, 254])).toBe(1);
  });
  it('refuses a placeholder on page, a record on the off page, and a size mismatch', () => {
    expect(quietRowRefusals(BAKED, NONE, 0)).toEqual([]);
    expect(quietRowRefusals(PLACEHOLDER, NONE, 0).join('\n')).toContain('placeholder');
    expect(quietRowRefusals(BAKED, { ...BAKED, mode: 'off' }, 0).join('\n')).toContain('still has a record');
    expect(quietRowRefusals(BAKED, NONE, null).join('\n')).toContain('differ in size');
  });
});

describe('the abba column\'s refusals', () => {
  it('clean for a baked on page and a record-free off page', () => {
    expect(heightBlendColumnRefusals({ mode: 'on', state: BAKED }, { mode: 'off', state: NONE })).toEqual([]);
  });
  it('names which page is wrong', () => {
    expect(heightBlendColumnRefusals({ mode: 'on', state: PLACEHOLDER }, { mode: 'off', state: NONE })[0]).toMatch(/^on page: .*placeholder/);
    expect(heightBlendColumnRefusals({ mode: 'on', state: BAKED }, { mode: 'off', state: { ...BAKED, mode: 'off' } })[0]).toMatch(/^off page: .*record/);
  });
});

describe('the hide the real-app L-vs-G tools apply', () => {
  it('passes a record at amp 0 and a boot with no record (the hide held, vacuously)', () => {
    expect(hideRefusal('t', { record: true, amp: 0 })).toBeNull();
    expect(hideRefusal('t', { record: false, amp: null })).toBeNull();
  });
  it('REFUSES a record still at amp 1 (the layer did not hide it), naming the tool and the condition', () => {
    const r = hideRefusal('banding-probe G', { record: true, amp: 1 });
    expect(r).toContain('banding-probe G');
    expect(r).toContain('height-blend: hidden');
  });
  it('the injected script toggles the layer by name and reads the record under the same key', () => {
    expect(HIDE_HEIGHT_BLEND_SCRIPT).toContain(JSON.stringify(HEIGHT_BLEND_LAYER));
    expect(HIDE_HEIGHT_BLEND_SCRIPT).toContain(JSON.stringify(HEIGHT_BLEND_RECORD_KEY));
    expect(HIDE_HEIGHT_BLEND_SCRIPT).toContain('setDebugLayerVisible');
  });
  it('hideHeightBlendOnPage throws on a page whose record stayed at amp 1, and returns the reading otherwise', async () => {
    await expect(hideHeightBlendOnPage({ evaluate: async () => JSON.stringify({ changed: 0, record: true, amp: 1 }) }, 'x')).rejects.toThrow(/amp is 1/);
    await expect(hideHeightBlendOnPage({ evaluate: async () => JSON.stringify({ changed: 1, record: true, amp: 0 }) }, 'x')).resolves.toEqual({ changed: 1, record: true, amp: 0 });
  });
});
