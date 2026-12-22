// @vitest-environment jsdom
//
// The after-action report (GH-417, H4 + H5). Its WORDS are `after-action.ts`'s
// and tested there; these hold the screen to drawing them -- the verdict, the
// ladder, the three columns in order, the closing word, the pins -- and to the
// end panel's framing (`end-panel.test.ts` holds the foot and the keys).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMissionLocale } from '@lions/data';
import { missions } from '@lions/data/content';
import type { MissionJson } from '@lions/sim';
import en from '../i18n/en.json';
import { setCatalogue, t } from '../i18n/t';
import { provisionalLine } from '../account/spend-flow';
import { showDebrief, type CoinLineState, type CreditLineState, type DebriefOptions } from './debrief';
import type { AfterAction } from './after-action';
import { outcomeMomentOptions } from './outcome-moment';

// Every report mounted here is disposed after its test: since the report
// traps Tab (keyboard walk), one left mounted would keep its trap live into
// the next test, the way a real one is released by `main.ts`'s teardown.
const mounted: (() => void)[] = [];
afterEach(() => {
  for (const d of mounted.splice(0)) d();
  document.body.innerHTML = '';
});

const REPORT: AfterAction = {
  reason: ['Raze the depot inside five minutes · 4:12', '7:03 on the clock, of about 7:00'],
  ladder: [
    { stars: 1, met: true, text: 'Won the mission' },
    { stars: 2, met: true, text: 'Conduct 84, needed 60' },
    { stars: 3, met: false, text: 'Optional objectives that carry forward: 0 of 1' },
  ],
  well: [{ mark: '4:12', tone: 'good', text: 'Raze the depot inside five minutes' }],
  poor: [{ mark: '', tone: 'bad', text: 'Barzel · Rifle Squad', sub: 'Lost at 5:40', person: { type: 'inf_squad', lost: true } }],
  changed: [{ mark: '+220', tone: 'commend', text: 'Credits paid · brigade now 1460' }],
  pins: [{ kind: 'loss', x: 2, y: 2, label: 'Barzel · 5:40' }],
};

const opts = (over: Partial<DebriefOptions> = {}): DebriefOptions => ({ result: 'victory', stars: 2, report: REPORT, missionId: 'a', ...over });

function mount(o: DebriefOptions): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  mounted.push(showDebrief(host, o));
  return host;
}

describe('the after-action report (GH-417)', () => {
  // The end of the war (campaign-close.ts): the closing exchange is drawn,
  // in order and with its plates, only when main.ts hands it over.
  it('draws the closing exchange when given one, and nothing in its place otherwise', () => {
    const closing = [
      { plate: 'Zohar', text: 'one' },
      { plate: 'Hammai', text: 'two' },
    ];
    const host = mount(opts({ closing }));
    const lines = [...host.querySelectorAll('.rl-aar__closing blockquote')];
    expect(lines.map((q) => q.querySelector('cite')?.textContent)).toEqual(['Zohar', 'Hammai']);
    expect(lines[0].textContent).toContain('one');
    document.body.innerHTML = '';
    expect(mount(opts()).querySelector('.rl-aar__closing')).toBeNull();
  });

  it('draws the verdict, the reason, the ladder and the three columns in order', () => {
    const host = mount(opts());
    expect(host.querySelector('.rl-aar__tier')?.textContent).toBe('Named in brigade orders');
    expect(host.querySelector('.rl-aar__star-on')?.textContent).toBe('★★');
    expect(host.querySelector('.rl-aar__star-off')?.textContent).toBe('★');
    expect([...host.querySelectorAll('.rl-aar__reason li')].map((l) => l.textContent)).toEqual(REPORT.reason);
    expect([...host.querySelectorAll('.rl-aar__rung')].map((r) => r.className.includes('--met'))).toEqual([true, true, false]);
    expect([...host.querySelectorAll('.rl-aar__col-title')].map((h) => h.textContent)).toEqual(['Done well', 'Cost you', 'What changed']);
    expect(host.querySelector('.rl-aar__col--poor .rl-aar__mark--lost')).not.toBeNull();
  });

  // GH-1394 slice 2 (D11): the one line suggesting Easier is drawn on a defeat that main.ts hands one to, and only there.
  it('a defeat draws the posture suggestion it is handed, under the verdict; a win and a defeat without one draw none', () => {
    const line = 'Try Easier from the next deploy.';
    const lost = mount(opts({ result: 'defeat', stars: 0, report: { ...REPORT, ladder: [] }, suggestion: line }));
    const shown = lost.querySelector('.rl-aar__suggest');
    expect(shown?.textContent).toBe(line);
    expect(shown?.previousElementSibling?.className).toBe('rl-aar__verdict');
    expect(shown?.querySelector('button, a, input')).toBeNull(); // words only: nothing on it changes the posture
    document.body.innerHTML = '';
    expect(mount(opts({ suggestion: line })).querySelector('.rl-aar__suggest')).toBeNull();
    document.body.innerHTML = '';
    expect(mount(opts({ result: 'defeat', stars: 0, report: { ...REPORT, ladder: [] } })).querySelector('.rl-aar__suggest')).toBeNull();
  });

  it('a defeat: no ladder, no grade, and the middle column is what went wrong', () => {
    const host = mount(opts({ result: 'defeat', stars: 0, report: { ...REPORT, ladder: [] } }));
    expect(host.querySelector('.rl-aar__ladder')).toBeNull();
    expect(host.querySelector('.rl-aar__tier')).toBeNull();
    expect(host.querySelectorAll('.rl-aar__col-title')[1].textContent).toBe('What went wrong');
    // VR-24: the debrief is a document you read, so it wears the mission
    // rank after a defeat too; defeat is told by the column and the grade.
    expect(host.querySelector('.rl-panel')?.getAttribute('data-rank')).toBe('mission');
  });

  // PA-21: the live HUD must not show through. Falsified: no backdrop.
  it('sits on an opaque backdrop, and its disposer takes both away', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const dispose = showDebrief(host, opts());
    expect(host.querySelector('.rl-aar-backdrop')).not.toBeNull();
    dispose();
    expect(host.childElementCount).toBe(0);
  });

  // Keyboard walk (polish/keyboard-and-saves): the report covers the live
  // HUD, but Tab walked out of it onto the strip behind the backdrop --
  // leave, pause, the speed chips, the audio toggle -- invisible and still
  // live. It traps Tab now, and its disposer releases the trap.
  it('keeps Tab inside itself while it is up, and lets go when disposed', () => {
    const hud = document.createElement('button');
    hud.textContent = 'leave';
    document.body.appendChild(hud);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const dispose = showDebrief(host, opts());
    const panelEl = host.querySelector<HTMLElement>('.rl-aar');
    if (!panelEl) throw new Error('no report');
    hud.focus();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(panelEl.contains(document.activeElement)).toBe(true);
    dispose();
    hud.focus();
    const after = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.body.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(hud);
  });

  // GH-1408 (KS-14): the body scrolls inside the panel and the action row is outside it. A body that overflows is a tab stop the
  // trap can reach, so a keyboard player can scroll to the end of the report; one that fits adds no stop. jsdom has no layout,
  // so the two sizes are stubbed on the prototype for the overflowing case.
  describe('the scrolling body (KS-14)', () => {
    const bodyOf = (host: HTMLElement): HTMLElement => {
      const b = host.querySelector<HTMLElement>('.rl-aar > .rl-panel__body');
      if (!b) throw new Error('no body');
      return b;
    };
    it('a report that fits has no extra tab stop', () => {
      const body = bodyOf(mount(opts()));
      expect(body.hasAttribute('tabindex')).toBe(false);
      expect(body.hasAttribute('role')).toBe(false);
    });
    it('an overflowing report is a named region the trap can Tab to, from the last control round to the first', () => {
      const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
      const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 900 });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 300 });
      try {
        const host = mount(opts());
        const body = bodyOf(host);
        expect(body.getAttribute('tabindex')).toBe('0');
        expect(body.getAttribute('role')).toBe('region');
        expect(body.getAttribute('aria-label')).toBe('After-action report');
        const primary = host.querySelector<HTMLElement>('[data-end-primary]');
        if (!primary) throw new Error('no primary');
        primary.focus();
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        document.body.dispatchEvent(tab);
        expect(document.activeElement).toBe(body);
        // Released with the report: the body is not left holding a tab stop after the disposer ran.
        mounted.splice(0).forEach((d) => d());
        expect(body.hasAttribute('tabindex')).toBe(false);
      } finally {
        if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
        if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
      }
    });
  });

  it('draws the ground with the battle’s pins when it is given the ground', () => {
    const ctx = { fillStyle: '', fillRect: (): void => undefined, putImageData: (): void => undefined };
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
    try {
      const map = { width: 4, height: 4, blocked: new Uint8Array(16), boulder: new Uint8Array(16), cover: new Uint8Array(16) };
      const tones = { open: 'a', blocked: 'b', rock: 'c', cover: ['d', 'e', 'f'] as [string, string, string] };
      const host = mount(opts({ ground: { map, tones, marks: [] } }));
      expect(host.querySelector('.rl-aar__ground .rl-ground__pin--loss')).not.toBeNull();
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });

  describe('the closing word (moved here from the end screen, L-7)', () => {
    it('shows the speaker’s line and plate, uncut at any length', () => {
      const long = 'a'.repeat(240);
      const host = mount(opts({ speaker: { plate: 'CPT. HAMMAI', text: long, speaker: 'shai', portrait: '/p.png' } }));
      expect(host.querySelector('.rl-aar__quote')?.firstChild?.textContent).toBe(`“${long}”`);
      expect(host.querySelector('.rl-aar__cite')?.textContent).toBe('CPT. HAMMAI');
      expect(host.querySelector<HTMLImageElement>('.rl-enddebrief__face-img')?.hidden).toBe(false);
    });

    it('paints the brigade mark, not a face, for the net', () => {
      const host = mount(opts({ speaker: { plate: 'NET', text: 'Twelve minutes out.', speaker: 'net' } }));
      expect(host.querySelector('.rl-enddebrief__face')?.classList.contains('rl-enddebrief__face--net')).toBe(true);
      expect(host.querySelector<HTMLImageElement>('.rl-enddebrief__face-img')?.hidden).toBe(true);
    });

    it('shows nothing when the outcome has no line and no aftermath', () => {
      expect(mount(opts()).querySelector('.rl-aar__word')).toBeNull();
    });

    // From the value the moment is handed (`outcomeMomentOptions` over the
    // locale-applied mission), victory only; text, never markup.
    it('carries a won finale’s aftermath, and a lost one’s not', () => {
      const raw = (missions as Record<string, MissionJson | undefined>).wadi_halam_5_depot;
      if (raw === undefined) throw new Error('fixture: wadi_halam_5_depot is gone');
      const mission = applyMissionLocale(raw, null);
      expect(mission.aftermath, 'premise: the finale authors an aftermath').toMatch(/^The corridor is cut\./);
      const won = mount(opts({ aftermath: outcomeMomentOptions('victory', mission).aftermath }));
      expect(won.querySelector('.rl-aar__aftermath')?.textContent).toBe(mission.aftermath);
      document.body.innerHTML = '';
      const lost = mount(opts({ result: 'defeat', aftermath: outcomeMomentOptions('defeat', mission).aftermath }));
      expect(lost.querySelector('.rl-aar__aftermath')).toBeNull();
      document.body.innerHTML = '';
      const tagged = mount(opts({ aftermath: 'The corridor is <b>cut</b>.' }));
      expect(tagged.querySelector('.rl-aar__aftermath b')).toBeNull();
    });
  });
});

// GH-1075 A2 (§0.9, Review Focus 4): a signed-in win's coin line is provisional and the server's figure replaces it in place.
describe('the signed-in coin line', () => {
  const feed = (initial: CoinLineState) => {
    const subs = new Set<(s: CoinLineState) => void>();
    return {
      coins: { initial, subscribe: (cb: (s: CoinLineState) => void) => (subs.add(cb), () => void subs.delete(cb)) },
      push: (s: CoinLineState) => subs.forEach((cb) => cb(s)),
      live: () => subs.size,
    };
  };

  it('provisional_award_corrects_in_place', () => {
    setCatalogue('en', en);
    const f = feed({ coins: 120, balance: 620, phase: 'provisional' });
    const host = mount(opts({ coins: f.coins }));
    const line = host.querySelector<HTMLElement>('.rl-aar__coins') as HTMLElement;
    const n = line.querySelector<HTMLElement>('.rl-aar__coins-n') as HTMLElement;
    const total = line.querySelector<HTMLElement>('.rl-aar__coins-total') as HTMLElement;
    expect(n.textContent).toBe(t('debrief.coins.earned', { n: 120 }));
    expect(line.querySelector('.rl-aar__coins-status')?.textContent).toBe(t('debrief.coins.provisional'));
    expect(total.textContent).toBe(t('debrief.coins.total', { n: 620 }));
    // The server pays the floor: 0. The same nodes now read 0, saved, and the balance is the server's.
    f.push({ coins: 0, balance: 500, phase: 'saved' });
    expect(host.querySelector('.rl-aar__coins')).toBe(line);
    expect(line.querySelector('.rl-aar__coins-n')).toBe(n);
    expect(n.textContent).toBe(t('debrief.coins.earned', { n: 0 }));
    expect(n.dataset.value).toBe('0');
    expect(line.dataset.phase).toBe('saved');
    expect(line.querySelector('.rl-aar__coins-status')?.textContent).toBe('Saved to your account');
    expect(total.textContent).toBe(t('debrief.coins.total', { n: 500 }));
    // A negative figure is never drawn.
    f.push({ coins: -3, balance: -9, phase: 'willSync' });
    expect(n.dataset.value).toBe('0');
    expect(total.dataset.value).toBe('0');
    expect(line.querySelector('.rl-aar__coins-status')?.textContent).toBe('Saved on this device, will sync');
  });

  it('no_nonce_no_provisional', () => {
    // With no mission/start nonce the server pays no coins, so the app builds no provisional line at all...
    expect(provisionalLine(null, 120, 620)).toBeNull();
    expect(provisionalLine('nonce', 120, 620)).toEqual({ coins: 120, balance: 620, phase: 'provisional' });
    // ...and a report handed none draws none.
    expect(mount(opts()).querySelector('.rl-aar__coins')).toBeNull();
  });

  it('stops listening when the report is disposed', () => {
    const f = feed({ coins: 1, balance: 1, phase: 'provisional' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const dispose = showDebrief(host, opts({ coins: f.coins }));
    expect(f.live()).toBe(1);
    dispose();
    expect(f.live()).toBe(0);
  });
});

describe('the guest save prompt (A2-13)', () => {
  const spy = () => {
    const c = { shown: 0, save: 0, never: 0 };
    return { c, accountPrompt: { onShown: () => void c.shown++, onSave: () => void c.save++, onNever: () => void c.never++ } };
  };
  it('is drawn with a save button and two links, and counts as shown once', () => {
    setCatalogue('en', en);
    const { c, accountPrompt } = spy();
    const host = mount(opts({ accountPrompt }));
    const line = host.querySelector<HTMLElement>('.rl-aar__prompt') as HTMLElement;
    expect(line.textContent).toContain('No email');
    expect(line.querySelector('button[data-action="save"]')?.textContent).toBe('Save your progress');
    expect(line.querySelector('[data-action="notNow"]')?.textContent).toBe('Not now');
    expect(line.querySelector('[data-action="never"]')?.textContent).toBe('Do not ask again');
    expect(c.shown).toBe(1);
    line.querySelector<HTMLButtonElement>('button[data-action="save"]')!.click();
    expect(c.save).toBe(1);
  });
  it('Not now and Never take the line away; Never says so', () => {
    setCatalogue('en', en);
    const a = spy();
    const h1 = mount(opts({ accountPrompt: a.accountPrompt }));
    h1.querySelector<HTMLElement>('[data-action="notNow"]')!.click();
    expect(h1.querySelector('.rl-aar__prompt')).toBeNull();
    expect(a.c.never).toBe(0);
    const b = spy();
    const h2 = mount(opts({ accountPrompt: b.accountPrompt }));
    h2.querySelector<HTMLElement>('[data-action="never"]')!.click();
    expect(h2.querySelector('.rl-aar__prompt')).toBeNull();
    expect(b.c.never).toBe(1);
  });
  it('is absent without the option', () => {
    expect(mount(opts()).querySelector('.rl-aar__prompt')).toBeNull();
  });
});

// GH-1680 C5: while the server holds the member's credits the report's static credit row is replaced by a live line, built
// like the coin line: the local estimate, provisional, corrected in place to what the server granted.
describe('the live credit line (GH-1680 C5)', () => {
  it('draws ONE line and rewrites it: the estimate, then the server\'s figure', () => {
    setCatalogue('en', en);
    const subs = new Set<(s: CreditLineState) => void>();
    const host = mount(opts({ credits: { initial: { paid: 220, balance: 5220, phase: 'provisional' }, subscribe: (cb) => (subs.add(cb), () => void subs.delete(cb)) } }));
    const line = host.querySelector<HTMLElement>('.rl-aar__credits') as HTMLElement;
    expect(line.dataset.phase).toBe('provisional');
    expect(line.querySelector('.rl-aar__credits-n')?.textContent).toBe('+220');
    expect(line.querySelector('.rl-aar__credits-text')?.textContent).toBe(t('aar.changed.credits', { n: 5220 }));
    expect(line.querySelector('.rl-aar__credits-status')?.textContent).toBe(t('debrief.coins.provisional'));
    expect(host.querySelector('.rl-aar__coins')).toBeNull(); // not the coin line's node
    subs.forEach((cb) => cb({ paid: 0, balance: 5000, phase: 'saved' }));
    expect(host.querySelectorAll('.rl-aar__credits')).toHaveLength(1);
    expect(host.querySelector('.rl-aar__credits')).toBe(line);
    expect(line.dataset.phase).toBe('saved');
    expect(line.querySelector('.rl-aar__credits-n')?.textContent).toBe('+0');
    expect(line.querySelector('.rl-aar__credits-text')?.textContent).toBe(t('aar.changed.creditsNone', { n: 5000 }));
    expect(line.querySelector('.rl-aar__credits-status')?.textContent).toBe('Saved to your account');
  });
  it('a report handed none draws none', () => {
    expect(mount(opts()).querySelector('.rl-aar__credits')).toBeNull();
  });
});

describe('"Watch replay" (GH-2104)', () => {
  const watch = (host: HTMLElement): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('[data-act="watch-replay"]');

  it('is drawn when the run was recorded whole, says so in the catalogue\'s words, and opens the replay once per click', () => {
    const open = vi.fn();
    const host = mount(opts({ watchReplay: open }));
    const b = watch(host);
    expect(b).not.toBeNull();
    expect(b?.textContent).toBe('Watch replay');
    expect(b?.textContent).toBe(t('replay.watch'));
    expect(b?.tagName).toBe('BUTTON');
    b?.click();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('sits in the foot of a win, a win with nothing after it, and a defeat alike, and is not drawn without the option', () => {
    const next = { id: 'b', name: 'Next mission' };
    for (const o of [opts({ next }), opts(), opts({ result: 'defeat', stars: 0 })]) {
      const host = mount({ ...o, watchReplay: () => {} });
      expect(watch(host), JSON.stringify(Object.keys(o))).not.toBeNull();
      expect(host.querySelectorAll('[data-act="watch-replay"]')).toHaveLength(1);
    }
    for (const o of [opts({ next }), opts(), opts({ result: 'defeat', stars: 0 })]) expect(watch(mount(o))).toBeNull();
  });

  // The run was meant to be recorded and the recording had to be given up: the report says so, once, where the button would have led.
  it('says there is no replay when the recording was given up, and never beside a button that opens one', () => {
    const note = (host: HTMLElement): HTMLElement | null => host.querySelector<HTMLElement>('.rl-aar__replay-lost');
    for (const o of [opts(), opts({ result: 'defeat', stars: 0 })]) {
      const host = mount({ ...o, replayLost: true });
      expect(note(host)?.textContent).toBe(t('replay.lost'));
      expect(note(host)?.textContent).toBe('This battle could not be recorded, so there is no replay of it.');
      expect(watch(host)).toBeNull();
    }
    expect(note(mount(opts({ watchReplay: () => {}, replayLost: true })))).toBeNull();
    expect(note(mount(opts()))).toBeNull();
    expect(note(mount(opts({ replayLost: false })))).toBeNull();
  });
});
