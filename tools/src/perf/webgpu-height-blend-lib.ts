// GH-1226 S7 (design 2026-11-12 sections 5 and 7, GH-1167's decision 12): the instruments' half of the node ground's height blend. Pure, so each decision
// can be driven red by a constructed input in `webgpu-height-blend-lib.test.ts`. The shape follows `webgpu-grass-lib.ts` on purpose.
//
// Two jobs:
//  1. The L-vs-G tools (the ABBA runner, the submit probe, the banding probe and sheet, the P1 and P2 sheets, the units probe, the rAF hypothesis) HIDE the
//     blend and print `height-blend: hidden` in their conditions. The harness's own arid tones carry the blend since S5 (a record is installed on every node
//     boot), and a G-only albedo change would land on the GH-1152 ratio and on every layer-toggle delta: so `hidden` boots G WITHOUT the record (today's node graph).
//  2. The blend's cost is its own column, G with the record on against G with no record (`webgpu-height-blend-probe.ts` counts it on SwiftShader;
//     `webgpu:abba --height-blend=on|off` times it on Metal). It refuses an `on` arm that has no record, or whose field is still the 1x1 placeholder, so it
//     cannot pass vacuously.
import type { PerPass } from './webgpu-submit-probe-lib';

/** The debug layer (`three/debug-layers.ts`): `amp` to 0 and back. A no-op on a boot with no record. */
export const HEIGHT_BLEND_LAYER = 'height-blend';
/** The non-enumerable `userData` key the record lives under on the ground material (`terrain/height-blend-record.ts`'s `HEIGHT_BLEND_KEY`; `webgpu-height-blend-lib.test.ts` pins the copy). */
export const HEIGHT_BLEND_RECORD_KEY = 'rlHeightBlendRecord';
/** The zooms of the budget (design 5): z0.5, z1 and z2.5. */
export const HEIGHT_BLEND_ZOOMS: readonly number[] = [0.5, 1, 2.5];

/** `hidden`: the L-vs-G tools' mode (no record). `on` / `off`: the cost column, G with the record against G with none; both are real boots. */
export type HeightBlendMode = 'hidden' | 'on' | 'off';

/** The token every conditions line carries. */
export const heightBlendCondition = (mode: HeightBlendMode): string => `height-blend: ${mode}`;

/** Whether a boot in `mode` installs the record: `on` only. `hidden` and `off` boot without it, which is today's node graph. */
export const modeHasRecord = (mode: HeightBlendMode): boolean => mode === 'on';

/** What a page tells its driver about the blend it booted with, so the driver prints the page's word and not its own. */
export interface HeightBlendState {
  readonly mode: HeightBlendMode;
  /** The ground material carries a record. */
  readonly record: boolean;
  /** The record's field is the 1x1 placeholder (the bake has not landed). Meaningless without a record. */
  readonly placeholder: boolean;
  /** The field texture's size in texels (0 without a record). */
  readonly fieldWidth: number;
  readonly fieldHeight: number;
  /** The record's `amp` (1 shipped, 0 hidden by the layer), null without a record. */
  readonly amp: number | null;
}

/** The page-side shape the in-page reader looks at. */
export interface GroundOwnerLike {
  readonly userData: Record<string, unknown>;
}
interface RecordLike {
  readonly field?: { readonly image?: { readonly width?: number; readonly height?: number } };
  readonly amp?: number;
}

/** Reads the ground material's record into a `HeightBlendState`. The placeholder is the 1x1 texture; the baked field is the map's size. */
export function readHeightBlendState(owner: GroundOwnerLike, mode: HeightBlendMode): HeightBlendState {
  const rec = owner.userData[HEIGHT_BLEND_RECORD_KEY] as RecordLike | undefined;
  if (rec === undefined) return { mode, record: false, placeholder: false, fieldWidth: 0, fieldHeight: 0, amp: null };
  const w = rec.field?.image?.width ?? 0;
  const h = rec.field?.image?.height ?? 0;
  return { mode, record: true, placeholder: w <= 1 && h <= 1, fieldWidth: w, fieldHeight: h, amp: rec.amp ?? null };
}

/**
 * Every reason a page's boot state does not match the mode it was asked for. Empty is "the page is what the driver thinks it is".
 *  - `on`: no record (the tones carry no `heightBlend`, or the node boot did not install it), or the field is still the placeholder (the bake never landed:
 *    the stage contributes 0 and the arm measures nothing), or `amp` is not 1;
 *  - `off` / `hidden`: a record is installed (the arm is not the no-record graph).
 */
export function stateRefusals(state: HeightBlendState): string[] {
  const out: string[] = [];
  if (modeHasRecord(state.mode)) {
    if (!state.record) out.push(`${heightBlendCondition(state.mode)}: the ground has no record (the tones carry no heightBlend, or the node boot did not install it): the on arm draws today's graph`);
    else {
      if (state.placeholder) out.push(`${heightBlendCondition(state.mode)}: the record's field is still the 1x1 placeholder (${state.fieldWidth}x${state.fieldHeight}): the bake never landed, so the stage contributes 0`);
      if (state.amp !== 1) out.push(`${heightBlendCondition(state.mode)}: the record's amp is ${String(state.amp)}, not 1: the layer is hidden`);
    }
  } else if (state.record) {
    out.push(`${heightBlendCondition(state.mode)}: the ground still has a record: the arm is not the no-record graph`);
  }
  return out;
}

/** A page-side wait that the bake lands: polls `state()` until the record's field is no longer the placeholder, or throws after `maxPolls`. Returns the settled state. */
export async function settleHeightBlendField(state: () => HeightBlendState, poll: () => Promise<void>, maxPolls = 600): Promise<HeightBlendState> {
  let last = state();
  for (let i = 0; i < maxPolls; i++) {
    last = state();
    if (last.record && !last.placeholder) return last;
    await poll();
  }
  throw new Error(`settleHeightBlendField: the field did not leave the placeholder in ${maxPolls} polls (record ${String(last.record)}, ${last.fieldWidth}x${last.fieldHeight}): no bake landed`);
}

/** One stats frame of the G arm, record on or off, at one zoom. */
export interface HeightBlendReading {
  readonly zoom: number;
  readonly mode: 'on' | 'off';
  readonly perPass: PerPass;
  readonly triangles: number;
  readonly state: HeightBlendState;
}

/** The on-minus-off difference at one zoom: the budget says the stage adds +0 calls to every pass (it is inside the one ground program). */
export interface HeightBlendRow {
  readonly zoom: number;
  readonly sceneCalls: number;
  readonly shadowCalls: number;
  readonly aoCalls: number;
  readonly triangles: number;
  readonly fieldBound: number;
  readonly onSceneCalls: number;
  readonly offSceneCalls: number;
}

const pick = (rs: readonly HeightBlendReading[], zoom: number, mode: 'on' | 'off'): HeightBlendReading | undefined => rs.find((r) => r.zoom === zoom && r.mode === mode);

export function heightBlendRows(rs: readonly HeightBlendReading[]): HeightBlendRow[] {
  const out: HeightBlendRow[] = [];
  for (const zoom of [...new Set(rs.map((r) => r.zoom))].sort((a, b) => a - b)) {
    const on = pick(rs, zoom, 'on');
    const off = pick(rs, zoom, 'off');
    if (on === undefined || off === undefined) continue;
    out.push({
      zoom,
      sceneCalls: on.perPass.scene.calls - off.perPass.scene.calls,
      shadowCalls: on.perPass.shadow.calls - off.perPass.shadow.calls,
      aoCalls: on.perPass.ao.calls - off.perPass.ao.calls,
      triangles: on.triangles - off.triangles,
      fieldBound: (on.state.record && !on.state.placeholder ? 1 : 0) - (off.state.record && !off.state.placeholder ? 1 : 0),
      onSceneCalls: on.perPass.scene.calls,
      offSceneCalls: off.perPass.scene.calls,
    });
  }
  return out;
}

/**
 * Every reason these readings must not be reported. Empty is "report them".
 *  - a zoom with no on/off pair (a table with a hole in it);
 *  - an `on` arm whose ground twin has no record, or whose field is still the placeholder (the probe passing vacuously: a stage that was never fed measures nothing);
 *  - an `off` arm that still has a record (the A/B toggled nothing).
 * A nonzero call delta is a finding for the budget table (the design says +0, +0, +0), not a refusal.
 */
export function heightBlendRefusals(rs: readonly HeightBlendReading[], zooms: readonly number[] = HEIGHT_BLEND_ZOOMS): string[] {
  const out: string[] = [];
  for (const zoom of zooms) {
    const on = pick(rs, zoom, 'on');
    const off = pick(rs, zoom, 'off');
    if (on === undefined || off === undefined) {
      out.push(`z${zoom}: ${on === undefined ? 'no on' : 'no off'} reading`);
      continue;
    }
    for (const m of stateRefusals({ ...on.state, mode: 'on' })) out.push(`z${zoom}: ${m}`);
    for (const m of stateRefusals({ ...off.state, mode: 'off' })) out.push(`z${zoom}: ${m}`);
  }
  return out;
}

/** The probe's table: the per-pass call deltas (the budget: 0, 0, 0), triangles, and whether the field was bound, per zoom. */
export function heightBlendTable(rs: readonly HeightBlendReading[]): string[] {
  return [
    '| zoom | scene calls on / off | scene d | shadow d | ao d | triangles d | field bound (on - off) |',
    '|---|---|---|---|---|---|---|',
    ...heightBlendRows(rs).map((r) => `| z${r.zoom} | ${r.onSceneCalls} / ${r.offSceneCalls} | ${r.sceneCalls} | ${r.shadowCalls} | ${r.aoCalls} | ${r.triangles} | ${r.fieldBound} |`),
  ];
}

/** The count of RGBA pixels (4 bytes each) that differ between two equal-size frames, or null when the sizes differ. */
export function changedPixelCount(a: ArrayLike<number>, b: ArrayLike<number>): number | null {
  if (a.length !== b.length || a.length % 4 !== 0) return null;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) n++;
  return n;
}

/**
 * The `quiet` row (flat `beit_sahwan_outskirts`): the changed pixels between a record-on boot and a record-off boot. The stage adds 0 on flat ground, so the
 * number reads only what the compiler did to the rest of the program. Refuses two frames of different size, and a record-on boot that was not one (`stateRefusals`).
 */
export function quietRowRefusals(on: HeightBlendState, off: HeightBlendState, changed: number | null): string[] {
  const out = [...stateRefusals({ ...on, mode: 'on' }), ...stateRefusals({ ...off, mode: 'off' })];
  if (changed === null) out.push('quiet: the record-on and record-off frames differ in size: nothing to compare');
  return out;
}

/** One G page of the abba column, as the runner saw it. */
export interface HeightBlendColumnArm {
  readonly mode: 'on' | 'off';
  readonly state: HeightBlendState;
}

/** The abba column's refusals: the on page must have a record with the baked field, the off page none. */
export function heightBlendColumnRefusals(on: HeightBlendColumnArm, off: HeightBlendColumnArm): string[] {
  return [...stateRefusals({ ...on.state, mode: 'on' }).map((m) => `on page: ${m}`), ...stateRefusals({ ...off.state, mode: 'off' }).map((m) => `off page: ${m}`)];
}

// ---------------------------------------------------------------------------------------------------------------------------
// The L-vs-G tools that boot the REAL app (`__lions`, the app's own tones: arid and highland carry the blend since S5) hide it the way they hide
// the grass field: the debug layer to `amp` 0 after the boot settles, read back off the ground material so the hide is verified and not assumed.
// ---------------------------------------------------------------------------------------------------------------------------

/**
 * Injected into a booted battlefield page: hides the `height-blend` layer and reads back what the ground material then carries. Returns JSON
 * `{ changed, record, amp }`. A boot with no record (legacy, a `ground_blend: false` map, a theme with no `heightBlend`) reports `record` false:
 * that is a pass, the hide held vacuously (the same rule as the grass hide).
 */
export const HIDE_HEIGHT_BLEND_SCRIPT = `(() => {
  const R = window.__lions.renderer;
  const changed = R.setDebugLayerVisible(${JSON.stringify(HEIGHT_BLEND_LAYER)}, false);
  const rec = R.groundMat && R.groundMat.userData ? R.groundMat.userData[${JSON.stringify(HEIGHT_BLEND_RECORD_KEY)}] : undefined;
  return JSON.stringify({ changed, record: rec !== undefined, amp: rec === undefined ? null : rec.amp });
})()`;

/** A hide that left a record with `amp` other than 0 measured a ground with the blend in it. */
export function hideRefusal(tool: string, got: { record: boolean; amp: number | null }): string | null {
  if (!got.record || got.amp === 0) return null;
  return `${tool}: ${heightBlendCondition('hidden')} was asked for but the ground record's amp is ${String(got.amp)} (the layer did not hide the blend)`;
}

/** Hides the blend on a booted page and refuses (throws) unless the record, if any, reads `amp` 0. Call it once `__lions` exists, before anything is read or photographed. */
export async function hideHeightBlendOnPage(page: { evaluate(script: string): Promise<unknown> }, tool: string): Promise<{ changed: number; record: boolean; amp: number | null }> {
  const got = JSON.parse((await page.evaluate(HIDE_HEIGHT_BLEND_SCRIPT)) as string) as { changed: number; record: boolean; amp: number | null };
  const refusal = hideRefusal(tool, got);
  if (refusal !== null) throw new Error(refusal);
  return got;
}
