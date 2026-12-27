// @vitest-environment jsdom
//
// GH-2250 (casual queue slice 3): the Find an opponent screen. Oracles are literals: the socket URL, the skirmish href, the reach of
// each side and the stored key are written out here, never recomputed from the code under test.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueServerMsg, SocketLike } from '@lions/net';
import { missingKeys, setCatalogue } from '../i18n/t';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { closeOpenDialog } from './confirm';
import { RoomRefused, type OpenedRoom } from '../net/connect';
import type { WsTransport } from '@lions/net';
import { openPublicRoom, showVersusRoom, type VersusDeps } from './versus';
import { HELD_FALLBACK_MS, HELD_MAX_MS, ageLine, computerPick, defaultPrefs, feasible, parseQueueMsg, readPrefs, resetVersusPublicMemory, writePrefs, showVersusPublic, sideReach, type PublicMember, type VersusPublicDeps } from './versus-public';

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed = false;
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  constructor(readonly url: string) {}
  send(data: string): void {
    if (this.closed) throw new Error('send on a closed socket');
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.({});
  }
  say(m: QueueServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  msgs(): unknown[] {
    return this.sent.map((s) => JSON.parse(s) as unknown);
  }
}

const MEMBER: PublicMember = { displayName: '<b>Ari</b>', publicId: 'ABCD2345', showRecord: true };
const MAPS = [
  { id: 'beit_sahwan_outskirts', label: 'Beit Sahwan Outskirts' },
  { id: 'milh_flats', label: 'Milh Flats — Bir Milh' },
  { id: 'tel_marum', label: 'Tel Marum' },
  { id: 'wadi_tarfan', label: 'Wadi Tarfan — The Three Fords' },
];

/** A store that keeps what it is given. */
function memoryStore() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

/** `member` is the member itself (null: a guest) or the deps' own reader. */
type Over = Omit<Partial<VersusPublicDeps>, 'member'> & { member?: PublicMember | null | VersusPublicDeps['member'] };
function setup(over: Over = {}) {
  const sockets: FakeSocket[] = [];
  const openCount = (): number => sockets.filter((s) => !s.closed).length;
  /** Each navigation with the number of queue sockets still open at that moment. */
  const navigated: { href: string; open: number }[] = [];
  const entered: { code: string; seat: number; ticket: string }[] = [];
  const store = memoryStore();
  const foundSound = vi.fn();
  let clock = 1_000_000;
  const { member: who, ...rest } = over;
  const member: VersusPublicDeps['member'] = typeof who === 'function' ? who : async () => (who === undefined ? MEMBER : who);
  const d: VersusPublicDeps = {
    member,
    openSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    origin: 'https://game.test',
    build: 'b1+abc',
    maps: MAPS,
    storage: () => store,
    navigate: (href) => void navigated.push({ href, open: openCount() }),
    enterRoom: async (m) => void entered.push(m),
    reload: vi.fn(),
    foundSound,
    now: () => clock,
    ...rest,
  };
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const dispose = showVersusPublic(stage, d);
  disposers.push(dispose);
  return {
    d, stage, dispose, sockets, openCount, navigated, entered, store, foundSound,
    tick: (ms: number) => { clock += ms; vi.advanceTimersByTime(ms); },
    now: () => clock,
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const q = <T extends Element = HTMLElement>(stage: HTMLElement, sel: string): T | null => stage.querySelector<T>(sel);
const click = (stage: HTMLElement, sel: string): void => {
  const el = q<HTMLElement>(stage, sel);
  if (el === null) throw new Error(`nothing matches ${sel}`);
  el.click();
};

/** Presses Search and lets the member re-read that comes before any join land (GH-2714). */
const pressSearch = async (stage: HTMLElement): Promise<void> => {
  click(stage, '.rl-versus__public-search');
  await flush();
};

/** Signed in, on Set up, then Search pressed and the socket open. */
async function searching(over: Parameters<typeof setup>[0] = {}) {
  const h = setup(over);
  await flush();
  await pressSearch(h.stage);
  const s = h.sockets[0]!;
  s.open();
  return { ...h, s };
}

const disposers: (() => void)[] = [];

beforeAll(() => {
  // jsdom has no 2D canvas: the map pictures paint nothing.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  resetVersusPublicMemory();
  setCatalogue('en', en);
});
afterEach(() => {
  for (const d of disposers.splice(0)) d();
  closeOpenDialog();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('signed out', () => {
  it('shows sign in, the computer and a friend, and opens no socket', async () => {
    const h = setup({ member: null });
    await flush();
    expect(q<HTMLAnchorElement>(h.stage, '.rl-versus__public-signin')?.getAttribute('href')).toBe('/profile');
    expect(q<HTMLAnchorElement>(h.stage, 'a.rl-versus__public-cpu')?.getAttribute('href')).toBe('/skirmish');
    expect(q<HTMLAnchorElement>(h.stage, 'a.rl-versus__public-friend')?.getAttribute('href')).toBe('/versus');
    expect(h.stage.textContent).toContain('Sign in to find an opponent');
    expect(h.stage.querySelector('.rl-versus__public-search')).toBeNull();
    expect(h.sockets).toHaveLength(0);
  });

  it('a failed member read is signed out too, with no socket', async () => {
    const h = setup({ member: () => Promise.reject(new Error('offline')) });
    await flush();
    expect(q(h.stage, '.rl-versus__public-signin')).not.toBeNull();
    expect(h.sockets).toHaveLength(0);
  });
});

describe('Set up', () => {
  it('says what the opponent sees, with the display name and id as text, and opens no socket until Search', async () => {
    const h = setup();
    await flush();
    expect(h.stage.textContent).toContain('Your opponent will see your display name and your Player ID, and your record.');
    // The display name is the member's text: never parsed as markup.
    expect(q(h.stage, '.rl-versus__public-name')?.textContent).toBe('<b>Ari</b>');
    expect(h.stage.querySelector('.rl-versus__public-name b')).toBeNull();
    expect(q(h.stage, '.rl-versus__public-id')?.textContent).toBe('ABCD2345');
    expect(h.stage.textContent).toContain('Public match: standard kit, a stranger, quick chat only. Fog hides the enemy on your screen; a modified game could show it.');
    expect(h.stage.querySelector('input[type="text"]')).toBeNull();   // no callsign field
    expect(h.sockets).toHaveLength(0);
  });

  it('without "Show my record" the notice leaves the record out', async () => {
    const h = setup({ member: { ...MEMBER, showRecord: false } });
    await flush();
    expect(h.stage.textContent).toContain('Your opponent will see your display name and your Player ID.');
  });

  it('prints each side\'s reach: KDF plays on four maps, Sarim on two', async () => {
    const h = setup();
    await flush();
    expect(q(h.stage, '[data-side="kdf"] .rl-versus__public-reach')?.textContent).toBe('KDF plays on 4 maps');
    expect(q(h.stage, '[data-side="sarim"] .rl-versus__public-reach')?.textContent).toBe('Sarim plays on 2 maps');
    expect(sideReach('sarim', ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'])).toBe(2);
    expect([...h.stage.querySelectorAll<HTMLInputElement>('.rl-versus__public-maps input[type="checkbox"]')].map((b) => b.value)).toEqual(['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats']);
  });

  it('refuses a join with no feasible pairing: Sarim alone on mirror-only maps', async () => {
    const h = setup();
    await flush();
    const box = (sel: string): HTMLInputElement => q<HTMLInputElement>(h.stage, sel)!;
    box('[data-side="kdf"] input').click();          // Sarim only
    box('[data-map="tel_marum"] input').click();     // off
    box('[data-map="wadi_tarfan"] input').click();   // off: beit and milh are left, mirror-only grounds
    const go = q<HTMLButtonElement>(h.stage, '.rl-versus__public-search')!;
    expect(go.disabled).toBe(true);
    expect(h.stage.textContent).toContain('Choose a side and a map that side plays on.');
    go.click();
    expect(h.sockets).toHaveLength(0);
    box('[data-map="tel_marum"] input').click();     // Sarim plays Tel Marum
    expect(go.disabled).toBe(false);
    expect(feasible({ sides: ['sarim'], maps: ['beit_sahwan_outskirts', 'milh_flats'] })).toBe(false);
    expect(feasible({ sides: ['kdf'], maps: ['milh_flats'] })).toBe(true);
    expect(computerPick({ sides: ['sarim'], maps: ['beit_sahwan_outskirts', 'wadi_tarfan'] })).toEqual({ map: 'wadi_tarfan', side: 'sarim' });
  });

  it('keeps the ticks in lions.versus.public.prefs and reads them back', async () => {
    const h = setup();
    await flush();
    q<HTMLInputElement>(h.stage, '[data-side="kdf"] input')!.click();
    expect(JSON.parse(h.store.m.get('lions.versus.public.prefs')!)).toEqual({ v: 1, sides: ['sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] });
    expect([...h.store.m.keys()]).toEqual(['lions.versus.public.prefs']);
    expect(readPrefs(() => h.store)).toEqual({ sides: ['sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] });
  });
});

describe('storage that throws', () => {
  it('a store whose very access throws: the screen mounts with both sides and every map ticked', async () => {
    const h = setup({ storage: () => { throw new DOMException('blocked', 'SecurityError'); } });
    await flush();
    const ticked = [...h.stage.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter((b) => b.checked).map((b) => b.value);
    expect(ticked).toEqual(['kdf', 'sarim', 'beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats']);
    // A tick change writes through the same refusing access, and nothing throws.
    q<HTMLInputElement>(h.stage, '[data-side="kdf"] input')!.click();
    expect(q<HTMLButtonElement>(h.stage, '.rl-versus__public-search')?.disabled).toBe(false);
  });

  it('a store whose getItem throws, or holds junk, reads as the defaults', () => {
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('quota'); } };
    expect(readPrefs(() => throwing)).toEqual({ sides: ['kdf', 'sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] });
    const junk = { getItem: () => '{not json', setItem: () => {} };
    expect(readPrefs(() => junk).sides).toEqual(['kdf', 'sarim']);
    expect(() => writePrefs(() => { throw new DOMException('blocked', 'SecurityError'); }, defaultPrefs())).not.toThrow();
    expect(() => writePrefs(() => throwing, defaultPrefs())).not.toThrow();
    const odd = { getItem: () => JSON.stringify({ sides: ['sarim', 'sarim', 'red'], maps: [] }), setItem: () => {} };
    expect(readPrefs(() => odd)).toEqual({ sides: ['sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] });
  });
});

describe('the socket', () => {
  it('upgrades to the same origin\'s queue path, wss on https, with NO query string', async () => {
    const { s } = await searching();
    expect(s.url).toBe('wss://game.test/api/queue/ws');
    expect(new URL(s.url).search).toBe('');
  });

  it('joins with the build, the ticked sides and maps, and nothing else', async () => {
    const { s } = await searching();
    expect(s.msgs()).toEqual([{ t: 'join', build: 'b1+abc', sides: ['kdf', 'sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] }]);
  });

  it('a socket that closes before it says anything is Closed, unreachable, with the computer and a friend', async () => {
    const { s, stage } = await searching();
    s.closed = true;
    s.onclose?.({});
    expect(q(stage, '.rl-versus__public-reason')?.textContent).toBe('The matchmaker cannot be reached.');
    expect(q(stage, 'button.rl-versus__public-cpu')).not.toBeNull();
    expect(q<HTMLAnchorElement>(stage, 'a.rl-versus__public-friend')?.getAttribute('href')).toBe('/versus');
  });
});

describe('a new account is told before the button', () => {
  const HOUR = 3_600_000;
  const young = (publicFrom: number): PublicMember => ({ ...MEMBER, publicFrom });
  const go = (stage: HTMLElement): HTMLButtonElement => q<HTMLButtonElement>(stage, '.rl-versus__public-search')!;
  const ageOf = (stage: HTMLElement): HTMLElement => q(stage, '.rl-versus__public-age')!;

  it('says the rule and the time it opens, above a button that opens no socket', async () => {
    const h = setup({ member: young(1_000_000 + 21 * HOUR) });
    await flush();
    expect(ageOf(h.stage).hidden).toBe(false);
    expect(ageOf(h.stage).textContent).toMatch(/^New accounts can play public matches after 24 hours\. Yours can from (today|tomorrow), \d{1,2}:\d{2}(\s?[AP]M)?\.$/);
    expect(ageOf(h.stage).compareDocumentPosition(go(h.stage)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(go(h.stage).disabled).toBe(true);
    go(h.stage).click();
    await flush();
    expect(h.sockets).toHaveLength(0);
    // The computer needs no age.
    expect(q<HTMLButtonElement>(h.stage, 'button.rl-versus__public-cpu')?.disabled).toBe(false);
  });

  it('a tick changed keeps the button off; at the time itself it comes alive and searches', async () => {
    const h = setup({ member: young(1_000_000 + 2000) });
    await flush();
    const side = q<HTMLInputElement>(h.stage, '.rl-versus__side-radio')!;
    side.click();
    expect(go(h.stage).disabled).toBe(true);
    h.tick(1000);
    expect(go(h.stage).disabled).toBe(true);
    h.tick(1000);
    expect(ageOf(h.stage).hidden).toBe(true);
    expect(go(h.stage).disabled).toBe(false);
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(1);
  });

  it('an older account reads nothing of it', async () => {
    const h = setup();
    await flush();
    expect(ageOf(h.stage).hidden).toBe(true);
    expect(go(h.stage).disabled).toBe(false);
  });

  it('ageLine: the day and the time are by the player\'s own time zone, the time in the game\'s language', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0);
    const opens = Date.UTC(2026, 11, 20, 22, 30);
    const zone = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(ageLine(opens, now).replace(/\s/g, ' ')).toBe('New accounts can play public matches after 24 hours. Yours can from today, 5:30 PM.');
      // The same moment is past midnight there.
      process.env.TZ = 'Asia/Jerusalem';
      expect(ageLine(opens, now).replace(/\s/g, ' ')).toBe('New accounts can play public matches after 24 hours. Yours can from tomorrow, 12:30 AM.');
      setCatalogue('de', en);
      expect(ageLine(opens, now)).toBe('New accounts can play public matches after 24 hours. Yours can from tomorrow, 0:30.');
    } finally {
      setCatalogue('en', en);
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('a refusal that names the time says it; one that does not keeps the plain words', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'new', until: h.now() + HOUR });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toMatch(/^Your account is too new for public matches\. You can play them from (today|tomorrow), \d{1,2}:\d{2}(\s?[AP]M)?\.$/);
  });
});

describe('Searching', () => {
  it('shows the time waited, the band in words and the count of others; offers the computer at 30 s', async () => {
    const h = await searching();
    h.s.say({ t: 'queued', position: 'few', others: 0, requeue: 'w1' });
    expect(q(h.stage, '.rl-versus__public-band')?.textContent).toBe('Looking for a close match');
    expect(q(h.stage, '.rl-versus__public-count')?.textContent).toBe('You are the only one here right now.');
    h.tick(1000);
    expect(q(h.stage, '.rl-versus__public-waited')?.textContent).toBe('Waited 1 second');
    h.s.say({ t: 'band', stage: 1 });
    expect(q(h.stage, '.rl-versus__public-band')?.textContent).toBe('Looking for a close match');
    h.s.say({ t: 'band', stage: 2 });
    expect(q(h.stage, '.rl-versus__public-band')?.textContent).toBe('Widening the search');
    h.s.say({ t: 'band', stage: 3 });
    expect(q(h.stage, '.rl-versus__public-band')?.textContent).toBe('Any opponent');
    // The count changes by the server's own word, and the page sends nothing for it.
    for (const [others, words] of [[1, '1 other player is searching'], [2, '2 others are searching'], [9, '9 others are searching'], [10, '10 or more others are searching'], [0, 'You are the only one here right now.']] as const) {
      h.s.say({ t: 'count', others });
      expect(q(h.stage, '.rl-versus__public-count')?.textContent).toBe(words);
    }
    expect(h.s.msgs()).toHaveLength(1);
    expect(h.sockets).toHaveLength(1);
    expect(q<HTMLButtonElement>(h.stage, 'button.rl-versus__public-cpu')?.hidden).toBe(true);
    h.tick(28_000);
    expect(q<HTMLButtonElement>(h.stage, 'button.rl-versus__public-cpu')?.hidden).toBe(true);
    h.tick(1000);
    expect(q(h.stage, '.rl-versus__public-waited')?.textContent).toBe('Waited 30 seconds');
    expect(q<HTMLButtonElement>(h.stage, 'button.rl-versus__public-cpu')?.hidden).toBe(false);
    // The search goes on until the button is pressed.
    expect(h.s.closed).toBe(false);
  });

  it('Cancel says leave, closes the socket and goes back to Set up', async () => {
    const h = await searching();
    click(h.stage, '.rl-versus__public-cancel');
    expect(h.s.msgs().at(-1)).toEqual({ t: 'leave' });
    expect(h.s.closed).toBe(true);
    expect(q(h.stage, '.rl-versus__public-search')).not.toBeNull();
  });

  it('a message from the socket of a cancelled search is dropped', async () => {
    const h = await searching();
    const old = h.s;
    const late = old.onmessage;
    click(h.stage, '.rl-versus__public-cancel');
    await pressSearch(h.stage);
    h.sockets[1]!.open();
    late?.({ data: JSON.stringify({ t: 'closed', reason: 'idle' }) });
    expect(q(h.stage, '.rl-versus__public-reason')).toBeNull();
    expect(q(h.stage, '.rl-versus__public-cancel')).not.toBeNull();
    expect(h.sockets[1]!.closed).toBe(false);
  });
});

describe('"Play the computer"', () => {
  it('from Searching, closes the queue socket and THEN opens /skirmish with the ticked side and a ticked map', async () => {
    const h = setup();
    await flush();
    q<HTMLInputElement>(h.stage, '[data-side="kdf"] input')!.click();          // Sarim only
    q<HTMLInputElement>(h.stage, '[data-map="tel_marum"] input')!.click();     // Tel Marum off: Wadi Tarfan is Sarim's first ticked map
    await pressSearch(h.stage);
    h.sockets[0]!.open();
    h.tick(90_000);
    click(h.stage, 'button.rl-versus__public-cpu');
    expect(h.navigated).toEqual([{ href: '/skirmish?map=wadi_tarfan&side=sarim', open: 0 }]);
    expect(h.sockets[0]!.msgs().at(-1)).toEqual({ t: 'leave' });
  });

  it('from Set up, with nothing open, opens /skirmish with the first ticked side and map', async () => {
    const h = setup();
    await flush();
    click(h.stage, 'button.rl-versus__public-cpu');
    expect(h.navigated).toEqual([{ href: '/skirmish?map=beit_sahwan_outskirts&side=kdf', open: 0 }]);
  });
});

describe('Found: the sound and the tab title', () => {
  const FOUND = 'Opponent found! Roaring Lions';
  /** Searching, with the page's own title in place, then an offer. */
  const offered = async (over: Parameters<typeof setup>[0] = {}) => {
    document.title = 'Roaring Lions';
    const h = await searching(over);
    expect(h.foundSound).not.toHaveBeenCalled();
    expect(document.title).toBe('Roaring Lions');
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    return h;
  };

  it('one sound, and the title says it for as long as the player has not answered', async () => {
    const h = await offered();
    expect(h.foundSound).toHaveBeenCalledTimes(1);
    expect(document.title).toBe(FOUND);
    h.tick(14_000);
    expect(document.title).toBe(FOUND);
    expect(h.foundSound).toHaveBeenCalledTimes(1);
  });

  it('Accept puts the title back at once', async () => {
    const h = await offered();
    click(h.stage, '.rl-versus__public-accept');
    expect(document.title).toBe('Roaring Lions');
  });

  it('the time running out puts it back, with no word from the server', async () => {
    const h = await offered();
    h.tick(15_000);
    expect(document.title).toBe('Roaring Lions');
  });

  it('a confirmed Decline puts it back; the question alone does not', async () => {
    const h = await offered();
    click(h.stage, '.rl-versus__public-decline');
    expect(document.title).toBe(FOUND);
    document.querySelector<HTMLButtonElement>('.rl-confirm__yes')!.click();
    await flush();
    expect(document.title).toBe('Roaring Lions');
  });

  // A hidden tab's timers may be held back for a minute: the server's own word must end it too.
  it.each<QueueServerMsg>([{ t: 'requeued' }, { t: 'closed', reason: 'cooldown', until: 2_000_000 }, { t: 'matched', code: 'ABCDEF', seat: 0, ticket: 'tk', requeue: 'rq' }])('the server saying $t puts it back', async (m) => {
    const h = await offered();
    h.s.say(m);
    expect(document.title).toBe('Roaring Lions');
  });

  it('leaving the screen puts it back; a second offer sounds again', async () => {
    const h = await offered();
    h.s.say({ t: 'requeued' });
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    expect(h.foundSound).toHaveBeenCalledTimes(2);
    expect(document.title).toBe(FOUND);
    h.dispose();
    expect(document.title).toBe('Roaring Lions');
  });
});

describe('Find another opponent searches at once', () => {
  it('no Set up, one member read, one socket, the ticks the player left', async () => {
    const store = memoryStore();
    store.setItem('lions.versus.public.prefs', JSON.stringify({ v: 1, sides: ['sarim'], maps: ['tel_marum'] }));
    const member = vi.fn(async () => MEMBER);
    const h = setup({ searchNow: true, member, storage: () => store });
    await flush();
    expect(q(h.stage, '.rl-versus__public-search')).toBeNull();
    expect(h.sockets).toHaveLength(1);
    h.sockets[0]!.open();
    expect(h.sockets[0]!.msgs()).toEqual([{ t: 'join', build: 'b1+abc', sides: ['sarim'], maps: ['tel_marum'] }]);
    expect(member).toHaveBeenCalledTimes(1);
    // Cancel is Set up, as in any search.
    click(h.stage, '.rl-versus__public-cancel');
    expect(q(h.stage, '.rl-versus__public-search')).not.toBeNull();
    expect(h.openCount()).toBe(0);
  });

  it('a player who has played the day out is refused before any search, told when it opens, and not asked for again', async () => {
    const h = setup({ searchNow: true });
    await flush();
    h.sockets[0]!.open();
    h.sockets[0]!.say({ t: 'closed', reason: 'daily', until: h.now() + 3_600_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toMatch(/^You have played today's public matches\. Back at /);
    expect(h.openCount()).toBe(0);
    // The next "Find another opponent" of the day opens no socket at all.
    const again = setup({ searchNow: true, now: h.now });
    await flush();
    expect(q(again.stage, '.rl-versus__public-reason')?.textContent).toMatch(/^You have played today's public matches\./);
    expect(again.sockets).toHaveLength(0);
  });

  it('a player signed out meanwhile is asked to sign in, with no socket', async () => {
    const h = setup({ searchNow: true, member: null });
    await flush();
    expect(q(h.stage, '.rl-versus__public-signin')).not.toBeNull();
    expect(h.sockets).toHaveLength(0);
  });
});

describe('Found', () => {
  it('counts the 15 s down; Accept says accept; the map is not shown', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    expect(q(h.stage, '.rl-versus__public-countdown')?.textContent).toBe('Accept within 15 seconds');
    expect(h.stage.querySelector('.rl-versus__mapcard, .rl-versus__pic')).toBeNull();
    h.tick(14_000);
    expect(q(h.stage, '.rl-versus__public-countdown')?.textContent).toBe('Accept within 1 second');
    click(h.stage, '.rl-versus__public-accept');
    expect(h.s.msgs().at(-1)).toEqual({ t: 'accept' });
    expect(q<HTMLButtonElement>(h.stage, '.rl-versus__public-decline')?.disabled).toBe(true);
    h.tick(1000);
    expect(q(h.stage, '.rl-versus__public-countdown')?.textContent).toBe('Time is up');
  });

  it('a deadline on a skewed clock counts the window from arrival', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() - 60_000 });
    expect(q(h.stage, '.rl-versus__public-countdown')?.textContent).toBe('Accept within 15 seconds');
  });

  it('Decline asks first; yes says decline, and the cooldown that follows is Closed with its minutes', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    click(h.stage, '.rl-versus__public-decline');
    expect(h.s.msgs().some((m) => (m as { t: string }).t === 'decline')).toBe(false);
    const confirm = document.querySelector<HTMLButtonElement>('.rl-confirm__yes');
    expect(confirm).not.toBeNull();
    confirm!.click();
    await flush();
    expect(h.s.msgs().at(-1)).toEqual({ t: 'decline' });
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 60_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('Cooling down: 1 minute before you can search again.');
    expect(h.s.closed).toBe(true);
    // A search during the cooldown shows Closed again without a socket.
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('Cooling down: 1 minute before you can search again.');
  });

  it('Decline answered No sends nothing and leaves Accept and Decline live (GH-2691)', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    click(h.stage, '.rl-versus__public-decline');
    const no = document.querySelector<HTMLButtonElement>('.rl-confirm__no');
    expect(no).not.toBeNull();
    no!.click();
    await flush();
    expect(h.s.msgs()).toEqual([{ t: 'join', build: 'b1+abc', sides: ['kdf', 'sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] }]);
    expect(q<HTMLButtonElement>(h.stage, '.rl-versus__public-accept')?.disabled).toBe(false);
    expect(q<HTMLButtonElement>(h.stage, '.rl-versus__public-decline')?.disabled).toBe(false);
  });

  it('requeued goes back to Searching (the open dialog closed); the requeue token rides the next join', async () => {
    const h = await searching();
    h.s.say({ t: 'queued', position: 'some', requeue: 'wait-tok' });
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    click(h.stage, '.rl-versus__public-decline');
    expect(document.querySelector('.rl-confirm')).not.toBeNull();
    h.s.say({ t: 'requeued' });
    expect(document.querySelector('.rl-confirm')).toBeNull();
    expect(q(h.stage, '.rl-versus__public-cancel')).not.toBeNull();
    click(h.stage, '.rl-versus__public-cancel');
    await pressSearch(h.stage);
    h.sockets[1]!.open();
    expect(h.sockets[1]!.msgs()[0]).toEqual({ t: 'join', build: 'b1+abc', sides: ['kdf', 'sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'], requeue: 'wait-tok' });
  });
});

describe('matched', () => {
  it('hands the room over (code, seat, ticket), closes the queue socket, and keeps the requeue token for a later join', async () => {
    const h = await searching();
    h.s.say({ t: 'matched', code: 'QRSTUV', seat: 1, ticket: 'tk', requeue: 'room-tok' });
    await flush();
    expect(h.entered).toEqual([{ code: 'QRSTUV', seat: 1, ticket: 'tk' }]);
    expect(h.s.closed).toBe(true);
    // A later search (after "Your opponent did not arrive") carries the token.
    h.dispose();
    const again = await searching();
    expect(again.s.msgs()[0]).toMatchObject({ t: 'join', requeue: 'room-tok' });
  });

  it('a room that refuses this build is the build Closed: Reload to update, no computer', async () => {
    const h = await searching({ enterRoom: () => Promise.reject(new RoomRefused('build', 'room refused: build_mismatch')) });
    h.s.say({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' });
    await flush();
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('A new version of the game is out.');
    expect(q(h.stage, '.rl-versus__public-reload')).not.toBeNull();
    expect(q(h.stage, 'button.rl-versus__public-cpu')).toBeNull();
  });

  it('a room that will not open is Closed with its reason', async () => {
    const h = await searching({ enterRoom: () => Promise.reject(new Error('refused')) });
    h.s.say({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' });
    await flush();
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('The match could not be opened.');
  });
});

describe('the disposer', () => {
  it('sends leave, then closes the socket, once', async () => {
    const h = await searching();
    h.dispose();
    expect(h.s.msgs().at(-1)).toEqual({ t: 'leave' });
    expect(h.s.closed).toBe(true);
    h.dispose();
    expect(h.s.msgs().filter((m) => (m as { t: string }).t === 'leave')).toHaveLength(1);
    expect(h.stage.childElementCount).toBe(0);
  });

  it('a matched (or found) delivered after dispose opens no room and draws nothing', async () => {
    const h = await searching();
    // A message already on its way: its listener was taken before the screen went.
    const late = h.s.onmessage!;
    h.dispose();
    late({ data: JSON.stringify({ t: 'found', deadline: h.now() + 15_000 }) });
    late({ data: JSON.stringify({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' }) });
    await flush();
    expect(h.entered).toEqual([]);
    expect(h.stage.childElementCount).toBe(0);
  });

  it('from Searching, no interval outlives the screen', async () => {
    const h = await searching();
    expect(vi.getTimerCount()).toBe(1);
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('from Found, no interval outlives the screen', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    expect(vi.getTimerCount()).toBe(1);
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('from Found with the Decline confirm open, the dialog goes with the screen', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    click(h.stage, '.rl-versus__public-decline');
    expect(document.querySelector('.rl-confirm')).not.toBeNull();
    h.dispose();
    expect(document.querySelector('.rl-confirm')).toBeNull();
  });

  it('left after matched but before the room opened: the signal is aborted, the room is closed, never parked or navigated to', async () => {
    const close = vi.fn();
    const transport = { setHooks: vi.fn(), close, detach: vi.fn(), ready: vi.fn(), chat: vi.fn() } as unknown as WsTransport;
    let answer: (o: OpenedRoom) => void = () => {};
    const navigated: string[] = [];
    const versusDeps = {
      open: () => new Promise<OpenedRoom>((r) => (answer = r)),
      navigate: (href: string) => void navigated.push(href),
      maps: MAPS,
    } as unknown as VersusDeps;
    let seen: AbortSignal | null = null;
    const h = await searching({ enterRoom: (m, signal) => { seen = signal; return openPublicRoom(m, versusDeps, signal); } });
    h.s.say({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' });
    h.dispose();
    expect(seen).not.toBeNull();
    expect(seen!.aborted).toBe(true);
    answer({ code: 'QRSTUV', seat: 0, transport, lobby: { seats: [], map: 'tel_marum', factions: ['kdf', 'kdf'], kit: 'matched' } });
    await flush();
    expect(close).toHaveBeenCalledTimes(1);
    expect(navigated).toEqual([]);
    expect(h.navigated).toEqual([]);
    // Nothing parked: the lobby for that code finds no room and asks to join.
    const stage = document.createElement('div');
    disposers.push(showVersusRoom(stage, 'QRSTUV', { ...versusDeps, callsign: { get: () => '', set: () => {} } } as VersusDeps));
    expect(stage.querySelector('.rl-versus__prompt')).not.toBeNull();
  });

  it('a member read that lands after dispose draws nothing and opens nothing', async () => {
    let resolve: (m: PublicMember) => void = () => {};
    const h = setup({ member: () => new Promise<PublicMember>((r) => (resolve = r)) });
    h.dispose();
    resolve(MEMBER);
    await flush();
    expect(h.sockets).toHaveLength(0);
    expect(h.stage.childElementCount).toBe(0);
  });
});

describe('the held state (GH-2691)', () => {
  /** Searching with a queued token, then Cancel: back on Set up with `tok` held. */
  async function heldToken(over: Over = {}) {
    const h = await searching(over);
    h.s.say({ t: 'queued', position: 'some', requeue: 'tok' });
    click(h.stage, '.rl-versus__public-cancel');
    return h;
  }
  const joinOf = (s: FakeSocket): Record<string, unknown> => s.msgs()[0] as Record<string, unknown>;

  it('F1 (R5 read): a 1-minute rung on a client clock 10 minutes BEHIND holds 1 minute, from the relative `ms`, not 11', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 10 * 60_000 + 60_000, ms: 60_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent, 'the words follow `ms`, not the skewed until').toBe('Cooling down: 1 minute before you can search again.');
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'held inside the minute').toHaveLength(1);
    h.tick(60_001);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'a socket once the minute has passed, though the skewed until is 10 minutes off').toHaveLength(2);
  });

  it('the top rung, 15 minutes, on a clock an hour behind: `ms` holds the whole 15 minutes (GH-2723)', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 3_600_000 + 900_000, ms: 900_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('Cooling down: 15 minutes before you can search again.');
    h.tick(14 * 60_000);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'still held at 14 minutes; a held Closed drawn again does not restart the hold').toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('Cooling down: 1 minute before you can search again.');
    h.tick(60_001);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(2);
  });

  it('an `ms` past the top rung is held for the top rung only', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 3_600_000, ms: 3_600_000 });
    h.tick(900_001);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(2);
  });

  it('a server that sends no `ms` (older): a clock an hour BEHIND holds 60 s of this clock, as before the ladder (GH-2691)', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 3_600_000 + 60_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent, 'the words agree with the hold, not the skewed until').toBe('Cooling down: 1 minute before you can search again.');
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'held inside the first minute').toHaveLength(1);
    h.tick(30_000);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'still held at 30 s; a held Closed drawn again does not restart the hold').toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('Cooling down: 1 minute before you can search again.');
    h.tick(30_001);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'a socket once 60 s of this clock have passed').toHaveLength(2);
  });

  it('the parser keeps a finite, non-negative `ms` and drops any other', () => {
    expect(parseQueueMsg(JSON.stringify({ t: 'closed', reason: 'cooldown', until: 5, ms: 1_000 }))).toEqual({ t: 'closed', reason: 'cooldown', until: 5, ms: 1_000 });
    for (const ms of [-1, 'x', null]) expect(parseQueueMsg(JSON.stringify({ t: 'closed', reason: 'cooldown', until: 5, ms })), String(ms)).toEqual({ t: 'closed', reason: 'cooldown', until: 5 });
  });

  it('the hold\'s ceiling for `ms` is the server ladder\'s top rung, read from @lions/net; with no `ms` it is 60 s', () => {
    expect(HELD_MAX_MS).toBe(900_000);
    expect(HELD_FALLBACK_MS).toBe(60_000);
  });

  // Unchanged behaviour, pinned beside its twin above: this case was already right before GH-2691.
  it('a cooldown on a client clock AHEAD of the server (its end already past here) holds nothing', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() - 30_000 });
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(2);
  });
  it('idle forgets the requeue token: the next join carries none', async () => {
    const h = await searching();
    h.s.say({ t: 'queued', position: 'some', requeue: 'tok' });
    h.s.say({ t: 'closed', reason: 'idle' });
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    h.sockets[1]!.open();
    expect(joinOf(h.sockets[1]!)).not.toHaveProperty('requeue');
  });
  it('control: the same member on a later mount keeps the token', async () => {
    (await heldToken()).dispose();
    const g = await searching();
    expect(joinOf(g.s)).toMatchObject({ requeue: 'tok' });
  });
  it('a different member on the same tab gets neither the token nor the limit', async () => {
    const h = await heldToken();
    h.dispose();
    const a = await searching();
    a.s.say({ t: 'closed', reason: 'cooldown', until: a.now() + 60_000 });
    a.dispose();
    const b = await searching({ member: { displayName: 'Bea', publicId: 'WXYZ6789', showRecord: false } });
    expect(b.sockets, 'the first member\'s cooldown does not hold the second').toHaveLength(1);
    expect(joinOf(b.s)).not.toHaveProperty('requeue');
  });
  it('a logout (a mount with no member) forgets the token, even for the same member signing back in', async () => {
    (await heldToken()).dispose();
    const out = setup({ member: null });
    await flush();
    out.dispose();
    const g = await searching();
    expect(joinOf(g.s)).not.toHaveProperty('requeue');
  });
  it('a failed member read forgets the token too', async () => {
    (await heldToken()).dispose();
    const out = setup({ member: () => Promise.reject(new Error('offline')) });
    await flush();
    out.dispose();
    const g = await searching();
    expect(joinOf(g.s)).not.toHaveProperty('requeue');
  });
  it('closed{signin} (the server says signed out) forgets the token', async () => {
    const h = await heldToken();
    await pressSearch(h.stage);
    h.sockets[1]!.open();
    h.sockets[1]!.say({ t: 'closed', reason: 'signin' });
    h.dispose();
    const g = await searching();
    expect(joinOf(g.s)).not.toHaveProperty('requeue');
  });
});

describe('the held state, pinned (GH-2714)', () => {
  async function heldToken(over: Over = {}) {
    const h = await searching(over);
    h.s.say({ t: 'queued', position: 'some', requeue: 'tok' });
    click(h.stage, '.rl-versus__public-cancel');
    return h;
  }
  const joinOf = (s: FakeSocket): Record<string, unknown> => s.msgs()[0] as Record<string, unknown>;

  it('a skewed cooldown holds to 59 999 ms of this clock and opens a socket at exactly 60 000 ms', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 3_600_000 });
    h.tick(59_999);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'still held 1 ms before the hold ends').toHaveLength(1);
    h.tick(1);
    click(h.stage, '.rl-versus__public-again');
    await pressSearch(h.stage);
    expect(h.sockets, 'the hold ends at 60 000 ms: a socket').toHaveLength(2);
  });
  it('the token is keyed on the public id: the same display name with another id gets none', async () => {
    (await heldToken()).dispose();
    const b = await searching({ member: { displayName: '<b>Ari</b>', publicId: 'WXYZ6789', showRecord: true } });
    expect(joinOf(b.s)).not.toHaveProperty('requeue');
  });
  it('the token is keyed on the public id: the same id under a new display name keeps it', async () => {
    (await heldToken()).dispose();
    const g = await searching({ member: { displayName: 'Ari, renamed', publicId: 'ABCD2345', showRecord: true } });
    expect(joinOf(g.s)).toMatchObject({ requeue: 'tok' });
  });
  it('a lock keeps the server\'s until: two hours ahead reads 120 minutes, not the cooldown\'s clamped minute', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'locked', until: h.now() + 7_200_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe('This account cannot join public matches for 120 minutes.');
  });
});

describe('publicId (GH-2714)', () => {
  const bad: [string, unknown][] = [['empty', ''], ['missing', undefined], ['a number', 42], ['null', null]];
  it.each(bad)('a member whose publicId is %s is signed out: the sign-in link, and no Search', async (_label, publicId) => {
    const out = setup({ member: { displayName: 'Ari', publicId, showRecord: true } as unknown as PublicMember });
    await flush();
    expect(q(out.stage, '.rl-versus__public-signin')).not.toBeNull();
    expect(q(out.stage, '.rl-versus__public-search')).toBeNull();
  });
  it('a re-read before a join that returns an empty publicId is signed out, with no socket', async () => {
    let who: PublicMember = MEMBER;
    const h = setup({ member: async () => who });
    await flush();
    who = { ...MEMBER, publicId: '' };
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(0);
    expect(q(h.stage, '.rl-versus__public-signin')).not.toBeNull();
  });
});

describe('the member is read again before a join (GH-2714)', () => {
  const BEA: PublicMember = { displayName: 'Bea', publicId: 'WXYZ6789', showRecord: false };
  /** A screen whose member reader answers `who()` at each call, with Ari's token `tok` held and Set up on screen. */
  async function held(who: () => Promise<PublicMember | null>) {
    let reads = 0;
    const h = await searching({ member: () => { reads++; return who(); } });
    h.s.say({ t: 'queued', position: 'some', requeue: 'tok' });
    click(h.stage, '.rl-versus__public-cancel');
    return { ...h, reads: () => reads };
  }
  const joinOf = (s: FakeSocket): Record<string, unknown> => s.msgs()[0] as Record<string, unknown>;

  it('control: the same member joins, and the token rides', async () => {
    const h = await held(async () => MEMBER);
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(2);
    h.sockets[1]!.open();
    expect(joinOf(h.sockets[1]!)).toMatchObject({ requeue: 'tok' });
  });
  it('another member signed in since (another tab): no socket, Set up drawn for them; their own Search joins with no token', async () => {
    let who: PublicMember = MEMBER;
    const h = await held(async () => who);
    who = BEA;
    await pressSearch(h.stage);
    expect(h.sockets, 'no join for the member Set up was drawn for').toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-id')?.textContent).toBe('WXYZ6789');
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(2);
    h.sockets[1]!.open();
    expect(joinOf(h.sockets[1]!)).not.toHaveProperty('requeue');
  });
  it('signed out since: the signed-out view, no socket', async () => {
    let who: PublicMember | null = MEMBER;
    const h = await held(async () => who);
    who = null;
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-signin')).not.toBeNull();
  });
  it('a failed re-read: the signed-out view, no socket', async () => {
    let fail = false;
    const h = await held(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve(MEMBER)));
    fail = true;
    await pressSearch(h.stage);
    expect(h.sockets).toHaveLength(1);
    expect(q(h.stage, '.rl-versus__public-signin')).not.toBeNull();
  });
  it('left while the re-read is out: no socket is opened after the disposer has run', async () => {
    const h = await held(async () => MEMBER);
    click(h.stage, '.rl-versus__public-search');
    h.dispose();
    await flush();
    expect(h.sockets).toHaveLength(1);
  });
  it('every side unticked while the re-read is out: no join is sent, and Set up stays with Search off', async () => {
    const h = await held(async () => MEMBER);
    click(h.stage, '.rl-versus__public-search');
    q<HTMLInputElement>(h.stage, '[data-side="kdf"] input')!.click();
    q<HTMLInputElement>(h.stage, '[data-side="sarim"] input')!.click();
    await flush();
    expect(h.sockets).toHaveLength(1);
    expect(q<HTMLButtonElement>(h.stage, '.rl-versus__public-search')?.disabled).toBe(true);
  });
  it('a second press while the re-read is out reads nothing more and opens one socket', async () => {
    const h = await held(async () => MEMBER);
    expect(h.reads()).toBe(2);
    click(h.stage, '.rl-versus__public-search');
    click(h.stage, '.rl-versus__public-search');
    await flush();
    expect(h.reads()).toBe(3);
    expect(h.sockets).toHaveLength(2);
  });
});

describe('parseQueueMsg (GH-2691)', () => {
  const matched = { t: 'matched', code: 'QRSTUV', seat: 1, ticket: 'tk', requeue: 'r' };
  it('takes a whole matched', () => {
    expect(parseQueueMsg(JSON.stringify(matched))).toEqual(matched);
  });
  it('reads a count from 0 to 10 and refuses anything else; a queued with a bad count is still a queued', () => {
    expect(parseQueueMsg('{"t":"count","others":0}')).toEqual({ t: 'count', others: 0 });
    expect(parseQueueMsg('{"t":"count","others":10}')).toEqual({ t: 'count', others: 10 });
    for (const bad of ['-1', '11', '1.5', '"2"', 'null']) expect(parseQueueMsg(`{"t":"count","others":${bad}}`), bad).toBeNull();
    expect(parseQueueMsg('{"t":"queued","position":"few","others":99}')).toEqual({ t: 'queued', position: 'few' });
  });
  it('refuses a matched with no ticket, or an empty one', () => {
    expect(parseQueueMsg(JSON.stringify({ t: 'matched', code: 'QRSTUV', seat: 1, requeue: 'r' }))).toBeNull();
    expect(parseQueueMsg(JSON.stringify({ ...matched, ticket: '' }))).toBeNull();
    expect(parseQueueMsg(JSON.stringify({ ...matched, ticket: 7 }))).toBeNull();
  });
});

describe('Closed', () => {
  it('the free first miss: no "No public match right now", and Search again opens a new search at once', async () => {
    const h = await searching();
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    h.tick(15_000);
    h.s.say({ t: 'closed', reason: 'missed' });
    expect(h.stage.textContent).not.toContain('No public match right now');
    expect(h.openCount(), 'out of the queue until the player asks').toBe(0);
    click(h.stage, '.rl-versus__public-again');
    click(h.stage, '.rl-versus__public-search');
    await flush();
    expect(h.openCount()).toBe(1);
  });
  const words: [string, string][] = [
    ['switch', 'Public matches are closed right now.'],
    ['new', 'Your account is too new for public matches. Try again tomorrow.'],
    ['unavailable', 'The matchmaker could not check your account. Try again in a moment.'],
    ['cap', 'Public matches are closed for today.'],
    ['full', 'The queue is full. Try again in a minute.'],
    ['build', 'A new version of the game is out.'],
    ['cooldown', 'Cooling down after a declined match.'],
    ['missed', 'You missed a match. You can search again now. Next time today there is a short wait.'],
    ['daily', "You have played today's public matches."],
    ['busy', 'You are already in a public match.'],
    ['locked', 'This account cannot join public matches.'],
    ['idle', 'No opponent was found in 10 minutes, so the search stopped.'],
    ['replaced', 'You started searching somewhere else.'],
    ['rate', 'The search stopped: too many messages.'],
    ['bad', 'The search stopped: the matchmaker did not understand this game.'],
  ];
  it.each(words)('%s is said in words, with a friend link; the computer on every reason but build', async (reason, text) => {
    const h = await searching();
    h.s.say({ t: 'closed', reason } as QueueServerMsg);
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toBe(text);
    expect(q<HTMLAnchorElement>(h.stage, 'a.rl-versus__public-friend')?.getAttribute('href')).toBe('/versus');
    expect(q(h.stage, 'button.rl-versus__public-cpu') !== null).toBe(reason !== 'build');
    expect(q(h.stage, '.rl-versus__public-reload') !== null).toBe(reason === 'build');
  });

  it('build offers Reload to update', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'build' });
    click(h.stage, '.rl-versus__public-reload');
    expect(h.d.reload).toHaveBeenCalledTimes(1);
  });

  it('cap with an until names the time; signin shows the signed-out view', async () => {
    const h = await searching();
    h.s.say({ t: 'closed', reason: 'cap', until: h.now() + 3 * 3_600_000 });
    expect(q(h.stage, '.rl-versus__public-reason')?.textContent).toMatch(/^Public matches are closed for today, back at \d{1,2}:\d{2}( ?[AP]M)?\.$/);
    // The cap is held: a search before its end opens nothing. Forget it, as a new day would.
    resetVersusPublicMemory();
    const g = await searching();
    g.s.say({ t: 'closed', reason: 'signin' });
    expect(q(g.stage, '.rl-versus__public-signin')).not.toBeNull();
  });
});

describe('i18n', () => {
  it('walking every state asks for no key the catalogue lacks', async () => {
    const reasons = ['signin', 'switch', 'new', 'unavailable', 'cap', 'full', 'build', 'cooldown', 'missed', 'daily', 'busy', 'locked', 'idle', 'replaced', 'rate', 'bad'] as const;
    const out = setup({ member: null });
    await flush();
    out.dispose();
    for (const reason of reasons) {
      for (const until of [undefined, 1_000_000 + 120_000]) {
        resetVersusPublicMemory();
        const h = await searching();
        h.s.say({ t: 'queued', position: 'few', requeue: 'x' });
        for (const stage of [0, 1, 2, 3] as const) h.s.say({ t: 'band', stage });
        h.tick(90_000);
        h.s.say({ t: 'found', deadline: h.now() + 15_000 });
        click(h.stage, '.rl-versus__public-accept');
        h.tick(16_000);
        h.s.say({ t: 'closed', reason, ...(until === undefined ? {} : { until: h.now() + 120_000 }) });
        h.dispose();
      }
    }
    const m = await searching();
    m.s.say({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' });
    const r = await searching({ enterRoom: () => Promise.reject(new Error('x')) });
    r.s.say({ t: 'matched', code: 'QRSTUV', seat: 0, ticket: 'tk', requeue: 'r' });
    await flush();
    r.s.closed = true;
    expect(missingKeys()).toEqual([]);
  });

  it('under the pseudo-locale every word on Set up, Searching and Found went through t(), the member\'s own text aside', async () => {
    setCatalogue('pseudo', en, pseudo);
    const unbracketed = (root: HTMLElement): string[] => {
      const out: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
        // Innermost spans first: a `t()` string passed as another's parameter nests one span in another.
        let text = n.textContent ?? '';
        for (let prev = ''; prev !== text; ) { prev = text; text = text.replace(/⟦[^⟦⟧]*⟧/g, ' '); }
        if (/\p{L}/u.test(text)) out.push(text.trim());
      }
      return out;
    };
    const h = await searching({ member: { displayName: 'Ari', publicId: 'ABCD2345', showRecord: false } });
    h.s.say({ t: 'queued', position: 'few' });
    h.tick(90_000);
    expect(unbracketed(h.stage)).toEqual([]);
    h.s.say({ t: 'found', deadline: h.now() + 15_000 });
    expect(unbracketed(h.stage)).toEqual([]);
    h.s.say({ t: 'closed', reason: 'cooldown', until: h.now() + 60_000 });
    expect(unbracketed(h.stage)).toEqual([]);
    const s = setup({ member: { displayName: 'Ari', publicId: 'ABCD2345', showRecord: false } });
    await flush();
    // The map names are data (the catalogue's, as on the host screen) and the member's name and id are theirs.
    expect(unbracketed(s.stage).sort()).toEqual(['ABCD2345', 'Ari', 'Beit Sahwan Outskirts', 'Milh Flats', 'Tel Marum', 'Wadi Tarfan'].sort());
  });
});
