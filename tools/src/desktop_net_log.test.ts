// GH-3198: the packaged app asks for nothing outside its own bundle. The smoke run reads Chromium's net log, which holds
// the requests the page's filter never sees (the spelling dictionary the engine downloaded by itself was one); these hold
// the reading of that log, the fix, and the order main.mjs does them in. Fixtures and oracles are literals.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NET_LOG_CANARY, outsideRequests } from '../desktop/policy.mjs';

const CANARY = 'http://127.0.0.1:65535/rl-net-log-canary';
const log = (...urls: string[]): string => JSON.stringify({ constants: {}, events: [{ params: {} }, {}, ...urls.map((url) => ({ params: { url } }))] });

describe('outsideRequests', () => {
  it('the canary is the address this suite spells, on this machine only', () => {
    expect(NET_LOG_CANARY).toBe(CANARY);
  });
  it('a log with the canary and the bundle alone has nothing outside', () => {
    expect(outsideRequests(log(CANARY, 'app://roaring-lions.local/assets/a.js', 'data:text/plain,x', 'blob:app://x/1'))).toEqual([]);
  });
  it.each(['https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic', 'http://wpad/wpad.dat', 'ws://x.test/', 'wss://x.test/', 'ftp://x.test/', 'http://127.0.0.1:65535/other'])(
    'names %s, once',
    (url) => {
      expect(outsideRequests(log(CANARY, url, url))).toEqual([url]);
    },
  );
  it('refuses a log that saw nothing, is cut short, or is not one', () => {
    expect(() => outsideRequests(log())).toThrow('the canary request is not in it');
    expect(() => outsideRequests(log('https://x.test/'))).toThrow('the canary request is not in it');
    expect(() => outsideRequests('{"constants":{},"events":[')).toThrow();
    expect(() => outsideRequests('{}')).toThrow('no events');
  });
});

describe('main.mjs: no dictionary is asked for, and the smoke run would see it', () => {
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
  const ready = main.slice(main.indexOf('app.whenReady()'));
  const at = (text: string): number => {
    const i = ready.indexOf(text);
    expect(i, text).toBeGreaterThan(0);
    return i;
  };
  it('sets no spell-check language, for every bundle, before the window exists', () => {
    expect(ready).toContain('\n  session.defaultSession.setSpellCheckerLanguages([]);\n');
    expect(at('setSpellCheckerLanguages([])')).toBeLessThan(at('createWindow();'));
  });
  it('records the net log before the window, lets only the canary through the filter, and fails on what it finds', () => {
    expect(at('if (SMOKE) await startNetLog();')).toBeLessThan(at('createWindow();'));
    expect(ready).toContain('if (details.url === NET_LOG_CANARY) {\n        callback({});');
    expect(main).toContain('onlyBundle: outside !== null && outside.length === 0,');
    expect(main.indexOf('await readNetLog()')).toBeLessThan(main.indexOf('await forceCrashes(win)'));
  });
  it('types into an input and a textarea, and fails the run when it cannot', () => {
    expect(main).toContain("for (const tag of ['input', 'textarea']) {");
    expect(main).toContain('(save === null || save.pass) && textInput,');
  });
});
