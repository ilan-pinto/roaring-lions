/**
 * GH-2062: `main.ts` cannot be booted by a unit test, so the edit points that make the replay viewer work are held by what they say. Each
 * assertion names one thing a regression would remove; each was seen red under that removal (the commit lists them). The behaviour behind
 * them is tested where it can be: `net/live-recording` (a real scripted match), `ui/replay-viewer`, `ui/net-end-replay`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from './shell/links';

const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
const kit = readFileSync(join(__dirname, 'versus-kit.ts'), 'utf8');

describe('the replay viewer\'s edit points', () => {
  it('the route is a path written once, in links.ts, and it is the one main.ts registers and the end panel opens', () => {
    expect(routes.replay()).toBe('/replay');
    expect(main).toMatch(/name: 'replay',\s*pattern: '\/replay',\s*focus: false,/);
    expect(main).toMatch(/replay: \(\) => req\.navigate\(routes\.replay\(\)\)/);
    // No screen spells the path: it is `routes.replay()` everywhere but the table that declares it.
    expect(main.match(/'\/replay'/g)).toHaveLength(1);
  });

  it('the viewer boots a SPECTATED battlefield (no order reaches the sim) on the recording\'s map', () => {
    const route = main.slice(main.indexOf("name: 'replay'"), main.indexOf("name: 'versus'"));
    expect(route).toMatch(/spectate,/);
    expect(route).toMatch(/missionId: null,\s*sandboxMap: map,/);
    expect(route).toMatch(/held: heldReplay,/);
    expect(route).toMatch(/build: `\$\{__APP_BUILD__\}\+\$\{__APP_COMMIT__\}`/);
  });

  it('a chosen file is capped before it is read, the saves picker takes no cap, and leaving lets go of the held match', () => {
    const route = main.slice(main.indexOf("name: 'replay'"), main.indexOf("name: 'versus'"));
    expect(route).toMatch(/pickFile: \(\) => pickJsonFile\('\.jsonl,\.json', REPLAY_MAX_BYTES\),/);
    expect(route).toMatch(/return \(\) => \{ try \{ leave\(\); \} finally \{ dropHeldReplay\(\); \} \};/);
    // The saves screen cannot take a rejection, so its picker swallows one into "cancelled".
    expect(main).toMatch(/pickFile: \(\) => pickJsonFile\(\)\.catch\(\(\) => null\),/);
  });

  it('a live versus match records the frames it is about to run, and closes the recording where the end panel is shown', () => {
    expect(main).toMatch(/vk !== null && versusRoom && !spectating && netConfig !== null \? new vk\.LiveRecording\(/);
    // GH-2104: a mission's own recording takes the same slot when there is no room's (`mission-replay-wiring.test.ts`).
    expect(main).toMatch(/\.\.\.\(recording !== null \? \{ beforeFrame: recording\.beforeFrame \} : missionRec !== null \? \{ beforeFrame: missionRec\.beforeFrame \} : \{\}\),/);
    expect(main).toMatch(/const kept = recording !== null && netConfig !== null \? recording\.finish\(sim, result, netConfig, versusWorld\?\.runtime \?\? null\) : null;/);
    // Finished BEFORE the panel, so the button the panel draws is only drawn for a replay that was kept.
    const closed = main.indexOf('recording.finish(sim, result, netConfig,');
    const panel = main.indexOf('netEnd = rk().showNetEnd(');
    expect(closed, 'the search for the recording\'s close found nothing, so the order below would prove nothing').toBeGreaterThan(-1);
    expect(panel, 'the search for the end panel found nothing').toBeGreaterThan(-1);
    expect(closed).toBeLessThan(panel);
    expect(main).toMatch(/\.\.\.\(kept !== null \? \{ replay: \(\) => req\.navigate\(routes\.replay\(\)\) \} : \{\}\),/);
  });

  it('the recorder travels with the versus kit, not the entry chunk', () => {
    expect(kit).toMatch(/export \{ LiveRecording \} from '\.\/net\/live-recording';/);
    expect(main).not.toMatch(/^import [^;]*live-recording/m);
  });
});
