/**
 * GH-3314: a `webglcontextlost` in a campaign mission writes a saved game that loads to the same sim hash.
 *
 * The app's own listener (`watchContextLoss`) is fired mid-fight on a real campaign world (the playtest harness's `run`, as in
 * `mission_save_campaign.test.ts`), `saveAfterLoss` writes to a store, and the stored text is read back and restored onto a second,
 * freshly built world. NOT proved here: `bootBattlefield`'s handler itself, which `mission-resume-wiring.test.ts` pins.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { run, setSweep } from './backtest/playtest-run';
import { shippedContentDigest } from '../../packages/app/src/net/content-digest';
import { saveAfterLoss, type LossView } from '../../packages/app/src/context-loss-save';
import { watchContextLoss } from '../../packages/app/src/ui/boot-failure';
import { cutMission, prepareResume, restoreMission, sealMission } from '../../packages/app/src/mission-save';
import { readSuspended, type KeyStore } from '../../packages/app/src/mission-save-store';

const MISSION = 'beit_sahwan_4_subterranean';
const SECONDS_BEFORE = 45;

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  setSweep(undefined, true);
});
afterEach(() => { process.exitCode = 0; });

describe('a lost graphics context in a campaign mission (GH-3314)', () => {
  it('writes a saved game that restores to the sim hash at the loss', async () => {
    let text: string | null = null;
    const store: KeyStore = { getItem: () => text, setItem: (_k, v) => { text = v; }, removeItem: () => { text = null; } };
    const views: LossView['kind'][] = [];
    const canvas = new EventTarget();
    let atLoss: number | null = null;
    let pending: Promise<void> = Promise.resolve();

    run(MISSION as never, (sim, runtime, _ids, at) => {
      watchContextLoss(canvas as unknown as HTMLCanvasElement, () => {
        atLoss = sim.hash() >>> 0;
        // Read at the event, as the app does with the sim held: the harness cannot hold it, so nothing is awaited first.
        const cut = cutMission({ sim, runtime, contentDigest: shippedContentDigest(), missionId: MISSION, seed: 424242, build: 'test', savedAt: 1, campaign: {} });
        pending = saveAfterLoss({
          missionId: MISSION,
          record: async () => {
            if (!cut.ok) return null;
            const sealed = await sealMission(cut.cut);
            return sealed.ok ? sealed.record : null;
          },
          store: () => store,
          disposed: () => false,
          show: (v) => views.push(v.kind),
        });
      });
      at(SECONDS_BEFORE, () => { canvas.dispatchEvent(new Event('webglcontextlost')); });
    }, {}, 'defeat');
    await pending;

    expect(atLoss).not.toBeNull();
    expect(views).toEqual(['saved']);
    const read = readSuspended(store);
    if (read.state !== 'ready') throw new Error(`no saved game: ${read.state}`);
    expect(read.record.simTick).toBe(SECONDS_BEFORE * 20);
    const prepared = await prepareResume(read.record, { contentDigest: shippedContentDigest() });
    if (!prepared.ok) throw new Error(prepared.reason);

    let restored = '';
    let hash: number | null = null;
    run(MISSION as never, (sim, runtime, _ids, at) => {
      at(0, () => {
        const r = restoreMission(prepared, { sim, runtime });
        restored = r.ok ? 'ok' : r.reason;
        hash = sim.hash() >>> 0;
      });
    }, {}, 'defeat');
    expect(restored).toBe('ok');
    expect(hash).toBe(atLoss);
  }, 60_000);
});
