// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { paletteTeamColors } from '@lions/data';
import { maps } from '@lions/data/content';
import { FACTION_MATCHUP_MAPS, FLAG_SETUP_MAPS, VERSUS_FAIR_MAPS, WIN_MODE_FAIR_FACTION_CELLS, WIN_MODE_FAIR_MAPS, type MatchConfig, type SeatState, type WsTransport, type WsTransportHooks } from '@lions/net';
import { ANNOUNCE_AFTER_MOUNT_MS, CODE_ALPHABET, PENDING_LOBBY_EXPIRE_MS, filterCode, openPublicRoom, showVersus, showVersusRoom, versusMaps, type VersusDeps } from './versus';
import { RoomRefused, RoomStarted, openRoom, type OpenedRoom, type RoomRequest } from '../net/connect';
import { loadSeat } from '../net/ticket-store';
import { takeHanded } from '../net/handoff';
import { isDialogOpen } from './confirm';
import { AdvisorRefused } from '../net/connect';
import { missingKeys, setCatalogue } from '../i18n/t';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { loadChatFilter, resetChatFilterGateForTests } from './chat-filter-gate';
import { createBlockList } from '../chat/block-list';
import { nameFrom } from '../net/seat-label';

/** The methods the screens call on a transport, recorded. */
function fakeTransport() {
  const hooks: Partial<WsTransportHooks> = {};
  const t = {
    hooks,
    ready: vi.fn(),
    doctrine: vi.fn(),
    chat: vi.fn(),
    close: vi.fn(),
    detach: vi.fn(),
    setHooks: vi.fn((h: Partial<WsTransportHooks>) => { Object.assign(hooks, h); }),
  };
  return { fake: t, transport: t as unknown as WsTransport };
}

const SEATS_TWO: SeatState[] = [
  { seat: 0, callsign: 'Ari', connected: true, ready: false },
  { seat: 1, callsign: 'Bo', connected: true, ready: false },
];

/** What the lobby is handed in the build: `versusMaps()`, the maps opened for versus (#561), in catalogue order. */
const MAPS = [
  { id: 'beit_sahwan_outskirts', label: 'Beit Sahwan Outskirts' },
  { id: 'milh_flats', label: 'Milh Flats — Bir Milh' },
  { id: 'tel_marum', label: 'Tel Marum' },
  { id: 'wadi_tarfan', label: 'Wadi Tarfan — The Three Fords' },
];
/** Wadi Tarfan (large), a map KDF against Sarim plays: added to a lobby by the tests that need it. */
const WADI_TARFAN_L = { id: 'wadi_tarfan_l', label: 'Wadi Tarfan (large) — The Three Fords' };
/** Runs `fn` with a points cell for Wadi Tarfan (large) in the faction table and takes it out again, also on a throw. The table is
 *  empty (GH-976 P4 review: the one cell that passed was a kill race), so the lobby's handling of a faction cell is exercised with
 *  a cell the test adds. */
async function withFactionPoints(hosts: ('kdf' | 'sarim')[], fn: () => Promise<void>): Promise<void> {
  const cells = WIN_MODE_FAIR_FACTION_CELLS.points as Record<string, readonly ('kdf' | 'sarim')[]>;
  cells.wadi_tarfan_l = hosts;
  try { await fn(); } finally { delete cells.wadi_tarfan_l; }
}

function deps(overrides: Partial<VersusDeps> = {}): VersusDeps & { saved: string[]; navigated: [string, { replace?: boolean } | undefined][] } {
  const saved: string[] = [];
  const navigated: [string, { replace?: boolean } | undefined][] = [];
  return {
    saved,
    navigated,
    open: vi.fn(),
    maps: MAPS,
    callsign: { get: () => 'Ari', set: (v: string) => { saved.push(v); } },
    navigate: (href, opts) => { navigated.push([href, opts]); },
    copy: vi.fn().mockResolvedValue(true),
    linkFor: (code) => `https://game.test/versus/${code}`,
    serverOrigin: 'https://game.test',
    advisorTicket: vi.fn().mockResolvedValue('ADV-TICKET-SECRET'),
    ...overrides,
  };
}

const opened = (transport: WsTransport, over: Partial<OpenedRoom> = {}): OpenedRoom => ({
  code: 'ABCDEF', seat: 0, transport, lobby: { seats: [SEATS_TWO[0]!], map: 'tel_marum', factions: ['kdf', 'kdf'], kit: 'matched' }, ...over,
});

const flush = () => new Promise((r) => setTimeout(r, 0));

/** Every screen a test mounts is left in `afterEach`, as the router would:
 *  a lobby left mounted keeps its window Escape listener for the next test. */
const mounted: (() => void)[] = [];
const room = (stage: HTMLElement, code: string, d: VersusDeps): (() => void) => {
  const dispose = showVersusRoom(stage, code, d);
  mounted.push(dispose);
  return dispose;
};

/** Hosts a room on `/versus`, then mounts `/versus/ABCDEF` as the router would. */
async function hostedRoom(over: Partial<VersusDeps> = {}) {
  const { fake, transport } = fakeTransport();
  const d = deps({ open: vi.fn().mockResolvedValue(opened(transport)), ...over });
  const entry = document.createElement('div');
  const leaveEntry = showVersus(entry, d);
  entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
  await flush();
  leaveEntry();
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const dispose = room(stage, 'ABCDEF', d);
  return { fake, transport, d, stage, dispose };
}

// jsdom has no 2D canvas: the map pictures paint nothing (the painter's own
// null path), without jsdom's "not implemented" line per picture.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  for (const leave of mounted.splice(0)) leave();
  takeHanded('ABCDEF');
  document.body.replaceChildren();
});

describe('versusMaps (R-B9, #561)', () => {
  it('offers only the maps the lead opened for versus, by their own names (2026-10-14)', () => {
    const offered = versusMaps();
    const catalogue = maps as Record<string, { name: string }>;
    // Exactly the shared rule's list, each of which the build ships: a typo in
    // the rule would leave the lobby with no map at all.
    expect(offered.map((m) => m.id).sort()).toEqual([...VERSUS_FAIR_MAPS].sort());
    expect(offered.map((m) => m.id)).toContain('tel_marum');
    for (const m of offered) expect(m.label).toBe(catalogue[m.id]!.name);
  });
  it('drops every other map of a catalogue: the tile studies, the tutorial ground and the maps nobody has measured', () => {
    const catalogue = {
      beit_sahwan_outskirts: { name: 'Beit Sahwan Outskirts' },
      tel_marum: { name: 'Tel Marum' },
      qarn_hadid: { name: 'Qarn Hadid' },
      wadi_halam_basin: { name: 'Wadi Halam Basin' },
      tile_road: { name: 'Road tile' },
      tutorial_ground: { name: 'Tutorial' },
    };
    expect(versusMaps(catalogue)).toEqual([
      { id: 'beit_sahwan_outskirts', label: 'Beit Sahwan Outskirts' },
      { id: 'tel_marum', label: 'Tel Marum' },
    ]);
  });
});

describe('the room code alphabet', () => {
  // The app cannot import the Worker; the copy is pinned against its source text.
  it('is the Worker\'s own', () => {
    const src = readFileSync(`${process.cwd()}/packages/worker/src/match/code.ts`, 'utf8'); // vitest runs from the repo root
    expect(src).toContain(`export const CODE_ALPHABET = '${CODE_ALPHABET}';`);
  });
  it('drops 0, O, 1 and I, upper-cases, and stops at six', () => {
    expect(filterCode('ab0o1icdefgh')).toBe('ABCDEF');
    expect(filterCode('x7-y8 z9')).toBe('X7Y8Z9');
  });
});

// The pick screen's controls (the face-off, 2026-10-16): real radios inside
// labels, a role="switch" button, and one code input over six drawn cells.
const sideRadio = (stage: ParentNode, m: string) => stage.querySelector<HTMLInputElement>(`input.rl-versus__side-radio[value="${m}"]`)!;
const mapRadio = (stage: ParentNode, id: string) => stage.querySelector<HTMLInputElement>(`input.rl-versus__map-radio[value="${id}"]`)!;
const pick = (radio: HTMLInputElement): void => {
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
};
const enabledMaps = (stage: ParentNode) => [...stage.querySelectorAll<HTMLInputElement>('input.rl-versus__map-radio')].filter((r) => !r.disabled).map((r) => r.value);
const checkedMap = (stage: ParentNode) => stage.querySelector<HTMLInputElement>('input.rl-versus__map-radio:checked')?.value;
/** The text an element's `aria-describedby` points at, as a screen reader would read it. */
const describedBy = (el: Element): string =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(' ');
/** A screen mounted into the document, so ids resolve. */
function mountPick(d: VersusDeps): HTMLElement {
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  mounted.push(showVersus(stage, d));
  return stage;
}
const typeCode = (stage: ParentNode, raw: string): HTMLInputElement => {
  const code = stage.querySelector<HTMLInputElement>('.rl-versus__code-input')!;
  code.value = raw;
  code.dispatchEvent(new Event('input'));
  return code;
};

describe('showVersus (/versus)', () => {
  it('draws a foot whose back control goes to the menu', () => {
    const stage = mountPick(deps());
    const back = stage.querySelector<HTMLAnchorElement>('.rl-versus__frame > .rl-foot [data-kind="back"]');
    expect(back?.getAttribute('href')).toBe('/');
  });

  it('prefills the callsign, caps it at 24 and saves it on change', () => {
    const d = deps();
    const stage = mountPick(d);
    const input = stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!;
    expect(input.value).toBe('Ari');
    expect(input.maxLength).toBe(24);
    input.value = 'Gal';
    input.dispatchEvent(new Event('change'));
    expect(d.saved).toEqual(['Gal']);
  });

  it('cleans the callsign as the room will: change shows and saves the cleaned name, and the prefill is cleaned (N1b follow-up)', () => {
    const d = deps();
    const stage = mountPick(d);
    const input = stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!;
    input.value = '  G\u202eal\u0000  ＢＯ ';
    input.dispatchEvent(new Event('change'));
    expect(input.value).toBe('Gal BO');
    expect(d.saved).toEqual(['Gal BO']);
    // Nothing usable left: the field empties and the empty name is saved ('Lion' is only where it is sent).
    input.value = '\u200b\u0007';
    input.dispatchEvent(new Event('change'));
    expect(input.value).toBe('');
    expect(d.saved.at(-1)).toBe('');
  });

  it('sends the cleaned callsign, and Lion when it is empty', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    const stage = mountPick(deps({ open }));
    const field = stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!;
    field.value = 'D\u202eov\u0000';
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    expect((open.mock.calls[0] as [RoomRequest])[0]).toMatchObject({ kind: 'create', callsign: 'Dov' });
  });

  it('picks tel_marum by default and lists the maps as radios, by name, in one labelled group', () => {
    const stage = mountPick(deps());
    const radios = [...stage.querySelectorAll<HTMLInputElement>('input.rl-versus__map-radio')];
    expect(radios.map((r) => r.type)).toEqual(['radio', 'radio', 'radio', 'radio']);
    expect(radios.map((r) => r.value)).toEqual(MAPS.map((m) => m.id));
    expect(checkedMap(stage)).toBe('tel_marum');
    // Each radio is named by its map's name (the part before the dash).
    const names = radios.map((r) => document.getElementById(r.getAttribute('aria-labelledby') ?? '')?.textContent);
    expect(names).toEqual(['Beit Sahwan Outskirts', 'Milh Flats', 'Tel Marum', 'Wadi Tarfan']);
    const group = radios[0]!.closest('fieldset');
    expect(group?.querySelector('legend')?.textContent).toBe('Choose the ground');
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
  });

  it('hosting opens a room on the chosen map with the typed callsign, then goes to its lobby', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    const d = deps({ open });
    const stage = mountPick(d);
    pick(mapRadio(stage, 'beit_sahwan_outskirts'));
    stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!.value = '  Dov ';
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect((open.mock.calls[0] as [RoomRequest])[0]).toEqual({ kind: 'create', map: 'beit_sahwan_outskirts', matchup: 'mirror', callsign: 'Dov' });
    expect(d.navigated).toEqual([['/versus/ABCDEF', undefined]]);
  });

  it('the host picks its side from a radio group -- KDF, Sarim, Mirror -- the mirror by default, and the create carries it (2026-10-14)', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    const stage = mountPick(deps({ open }));
    const radios = [...stage.querySelectorAll<HTMLInputElement>('.rl-versus__sides:not(.rl-versus__win) input.rl-versus__side-radio')];
    expect(radios.map((r) => r.value)).toEqual(['kdf', 'sarim', 'mirror']);
    expect(radios.map((r) => r.type)).toEqual(['radio', 'radio', 'radio']);
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['KDF', 'Sarim', 'Mirror']);
    expect(radios.find((r) => r.checked)?.value).toBe('mirror');
    expect(radios[0]!.closest('fieldset')?.querySelector('legend')?.textContent).toBe('Pick your side');
    pick(sideRadio(stage, 'sarim'));
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    expect((open.mock.calls[0] as [RoomRequest])[0]).toMatchObject({ kind: 'create', matchup: 'sarim' });
  });

  it('side first: a faction pick greys the mirror-only maps out, each with a reason a screen reader hears, and moves the pick onto ground it plays on; the mirror opens every map (the lead, 2026-10-14; ruling 2026-10-16)', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    const stage = mountPick(deps({ open }));
    const note = stage.querySelector<HTMLElement>('.rl-versus__side-note')!;
    expect(note.hidden).toBe(true);
    expect(enabledMaps(stage)).toEqual(['beit_sahwan_outskirts', 'milh_flats', 'tel_marum', 'wadi_tarfan']);
    pick(mapRadio(stage, 'milh_flats'));
    pick(sideRadio(stage, 'sarim'));
    expect(enabledMaps(stage)).toEqual(['tel_marum', 'wadi_tarfan']);
    for (const id of ['beit_sahwan_outskirts', 'milh_flats']) {
      const r = mapRadio(stage, id);
      expect(r.disabled).toBe(true);
      expect(r.closest('label')?.dataset.off).toBe('1');
      expect(describedBy(r)).toBe('Mirror only: pick Mirror to play here');
    }
    expect(describedBy(mapRadio(stage, 'tel_marum'))).toBe('KDF or Sarim');
    expect(checkedMap(stage)).toBe('tel_marum');
    expect(note.hidden).toBe(false);
    // Was 'Tel Marum and Wadi Tarfan only': Wadi Tarfan (large) is a faction-matchup map from GH-920 B7.
    expect(note.textContent).toBe('KDF against Sarim is played on Tel Marum, Wadi Tarfan and Wadi Tarfan (large) only');
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    expect((open.mock.calls[0] as [RoomRequest])[0]).toMatchObject({ kind: 'create', map: 'tel_marum', matchup: 'sarim' });
    pick(sideRadio(stage, 'mirror'));
    expect(enabledMaps(stage)).toEqual(['beit_sahwan_outskirts', 'milh_flats', 'tel_marum', 'wadi_tarfan']);
    expect(describedBy(mapRadio(stage, 'milh_flats'))).toBe('Mirror only');
    expect(note.hidden).toBe(true);
  });

  it('GH-913 L8: Rujm Sawda is a mirror-only map with a lobby card: 80 x 80, "Mirror only", greyed out for a faction pick', () => {
    const rujm = { id: 'rujm_sawda', label: (maps as Record<string, { name: string }>).rujm_sawda!.name };
    const stage = mountPick(deps({ maps: [...MAPS, rujm] }));
    expect(enabledMaps(stage)).toEqual(['beit_sahwan_outskirts', 'milh_flats', 'tel_marum', 'wadi_tarfan', 'rujm_sawda']);
    expect(describedBy(mapRadio(stage, 'rujm_sawda'))).toBe('Mirror only');
    pick(mapRadio(stage, 'rujm_sawda'));
    const card = stage.querySelector<HTMLElement>('.rl-versus__mapcard')!;
    expect(card.querySelector('.rl-versus__mapcard-name')?.textContent).toBe('Rujm Sawda');
    expect(card.querySelector('.rl-versus__mapcard-desc')?.textContent).toMatch(/\blarge\b/i);
    expect(card.textContent).toContain('80 × 80 tiles');
    expect(card.querySelector('.rl-versus__chip[data-kind="quiet"]')?.textContent).toBe('Mirror only');
    expect(card.querySelector('.rl-versus__pic-canvas, .rl-versus__pic')).not.toBeNull();
    pick(sideRadio(stage, 'sarim'));
    expect(enabledMaps(stage)).toEqual(['tel_marum', 'wadi_tarfan']);
    expect(mapRadio(stage, 'rujm_sawda').disabled).toBe(true);
    expect(describedBy(mapRadio(stage, 'rujm_sawda'))).toBe('Mirror only: pick Mirror to play here');
  });

  it('GH-920 B7: Wadi Tarfan (large) is a map for BOTH faction cells with a lobby card: 96 x 96, "KDF or Sarim", enabled for a faction pick', () => {
    const large = { id: 'wadi_tarfan_l', label: (maps as Record<string, { name: string }>).wadi_tarfan_l!.name };
    const stage = mountPick(deps({ maps: [...MAPS, large] }));
    expect(enabledMaps(stage)).toEqual(['beit_sahwan_outskirts', 'milh_flats', 'tel_marum', 'wadi_tarfan', 'wadi_tarfan_l']);
    expect(describedBy(mapRadio(stage, 'wadi_tarfan_l'))).toBe('KDF or Sarim');
    pick(mapRadio(stage, 'wadi_tarfan_l'));
    const card = stage.querySelector<HTMLElement>('.rl-versus__mapcard')!;
    expect(card.querySelector('.rl-versus__mapcard-name')?.textContent).toBe('Wadi Tarfan (large)');
    expect(card.querySelector('.rl-versus__mapcard-desc')?.textContent).toMatch(/^A large 96 by 96 map/);
    expect(card.textContent).toContain('96 × 96 tiles');
    expect(card.querySelector('.rl-versus__chip[data-kind="quiet"]')).toBeNull(); // not "Mirror only"
    pick(sideRadio(stage, 'sarim'));
    expect(enabledMaps(stage)).toEqual(['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l']);
    expect(mapRadio(stage, 'wadi_tarfan_l').disabled).toBe(false);
    expect(checkedMap(stage)).toBe('wadi_tarfan_l'); // a faction pick keeps ground it plays on
  });

  it('GH-920 B7: Milh Flats (large) is a MIRROR-ONLY map with a lobby card: 96 x 96, "Mirror only", greyed out for a faction pick', () => {
    const large = { id: 'milh_flats_l', label: (maps as Record<string, { name: string }>).milh_flats_l!.name };
    const stage = mountPick(deps({ maps: [...MAPS, large] }));
    expect(enabledMaps(stage)).toEqual(['beit_sahwan_outskirts', 'milh_flats', 'tel_marum', 'wadi_tarfan', 'milh_flats_l']);
    expect(describedBy(mapRadio(stage, 'milh_flats_l'))).toBe('Mirror only');
    pick(mapRadio(stage, 'milh_flats_l'));
    const card = stage.querySelector<HTMLElement>('.rl-versus__mapcard')!;
    expect(card.querySelector('.rl-versus__mapcard-name')?.textContent).toBe('Milh Flats (large)');
    expect(card.querySelector('.rl-versus__mapcard-desc')?.textContent).toMatch(/^A large 96 by 96 map/);
    expect(card.textContent).toContain('96 × 96 tiles');
    expect(card.querySelector('.rl-versus__chip[data-kind="quiet"]')?.textContent).toBe('Mirror only');
    expect(card.querySelector('.rl-versus__pic-canvas, .rl-versus__pic')).not.toBeNull();
    pick(sideRadio(stage, 'sarim'));
    expect(enabledMaps(stage)).toEqual(['tel_marum', 'wadi_tarfan']);
    expect(mapRadio(stage, 'milh_flats_l').disabled).toBe(true);
    expect(describedBy(mapRadio(stage, 'milh_flats_l'))).toBe('Mirror only: pick Mirror to play here');
  });

  it('GH-920 B7: the side note names every KDF-v-Sarim map by its name (it is a catalogue string, so a map added to the list without it is red)', () => {
    const stage = mountPick(deps());
    const note = stage.querySelector<HTMLElement>('.rl-versus__side-note')!.textContent!;
    for (const id of FACTION_MATCHUP_MAPS) {
      const full = (maps as Record<string, { name: string }>)[id]!.name;
      // The catalogue spells the map's short name: "Wadi Tarfan (large) — The Three Fords" -> "Wadi Tarfan (large)".
      expect(note, id).toContain(full.split(' — ')[0]);
    }
    // 'Wadi Tarfan' is a substring of 'Wadi Tarfan (large)', so the loop alone cannot see the plain map dropped.
    expect(note).toBe('KDF against Sarim is played on Tel Marum, Wadi Tarfan and Wadi Tarfan (large) only');
  });

  it('N3 Task 6: the KDF-v-Sarim options say the economy is on; the mirror says nothing of it', () => {
    const stage = mountPick(deps());
    const note = stage.querySelector<HTMLElement>('.rl-versus__matchup-note')!;
    expect(note.hidden).toBe(true);
    for (const m of ['kdf', 'sarim']) {
      pick(sideRadio(stage, m));
      expect(note.hidden).toBe(false);
      expect(note.textContent).toBe('Camps, income and production on');
      expect(describedBy(sideRadio(stage, m))).toBe('Camps, income and production on');
    }
    pick(sideRadio(stage, 'mirror'));
    expect(note.hidden).toBe(true);
    expect(sideRadio(stage, 'mirror').hasAttribute('aria-describedby')).toBe(false);
  });

  it('a build that ships neither faction map offers the mirror alone, and says why on the greyed sides', () => {
    const stage = mountPick(deps({ maps: [MAPS[0]!] }));
    const radios = [...stage.querySelectorAll<HTMLInputElement>('.rl-versus__sides:not(.rl-versus__win) input.rl-versus__side-radio')];
    expect(radios.filter((r) => !r.disabled).map((r) => r.value)).toEqual(['mirror']);
    expect(describedBy(sideRadio(stage, 'kdf'))).toBe('No ground for KDF against Sarim in this build');
  });

  it('the face-off: your card under your callsign, your friend\'s across from it, each in its side\'s faction', () => {
    const stage = mountPick(deps());
    const card = (who: string) => stage.querySelector<HTMLElement>(`.rl-versus__fcard[data-who="${who}"]`)!;
    // The mirror: KDF against KDF.
    expect(card('you').dataset.faction).toBe('kdf');
    expect(card('friend').dataset.faction).toBe('kdf');
    expect(card('you').querySelector('.rl-versus__fcard-who')?.textContent).toBe('Ari');
    expect(card('friend').querySelector('.rl-versus__fcard-who')?.textContent).toBe('Your friend');
    pick(sideRadio(stage, 'sarim'));
    expect(card('you').dataset.faction).toBe('sarim');
    expect(card('you').querySelector('.rl-versus__fcard-name')?.textContent).toBe('Sarim');
    expect(card('friend').dataset.faction).toBe('kdf');
    expect(card('friend').querySelector('.rl-versus__fcard-name')?.textContent).toBe('KDF');
    // The callsign typed is the card's name as it is typed.
    const input = stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!;
    input.value = 'Noa';
    input.dispatchEvent(new Event('input'));
    expect(card('you').querySelector('.rl-versus__fcard-who')?.textContent).toBe('Noa');
    // The portraits are decoration: hidden from a screen reader, alt empty.
    for (const art of stage.querySelectorAll('.rl-versus__art')) expect(art.getAttribute('aria-hidden')).toBe('true');
    expect(missingKeys()).toEqual([]);
  });

  it('the map card shows the chosen ground: its starts, its line and the plain fairness label', () => {
    const stage = mountPick(deps());
    const cardEl = stage.querySelector<HTMLElement>('.rl-versus__mapcard')!;
    expect(cardEl.querySelector('.rl-versus__mapcard-name')?.textContent).toBe('Tel Marum');
    expect(cardEl.querySelectorAll('.rl-versus__start')).toHaveLength(2);
    const chips = [...cardEl.querySelectorAll('.rl-versus__chip')].map((c) => c.textContent);
    expect(chips).toContain('Measured even');
    expect(chips).toContain('KDF or Sarim');
    pick(mapRadio(stage, 'milh_flats'));
    const again = stage.querySelector<HTMLElement>('.rl-versus__mapcard')!;
    expect(again.querySelector('.rl-versus__mapcard-name')?.textContent).toBe('Milh Flats');
    expect(again.querySelector('.rl-versus__mapcard-sub')?.textContent).toBe('Bir Milh');
    expect([...again.querySelectorAll('.rl-versus__chip')].map((c) => c.textContent)).toContain('Mirror only');
  });

  it('the code entry upper-cases and drops 0, O, 1 and I as typed, draws it in six cells, and Join opens a join for it', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport, { seat: 1 }));
    const d = deps({ open });
    const stage = mountPick(d);
    const go = stage.querySelector<HTMLButtonElement>('.rl-versus__join')!;
    expect(go.disabled).toBe(true);
    const code = typeCode(stage, 'ab0cO1dIef');
    expect(code.value).toBe('ABCDEF');
    const cells = [...stage.querySelectorAll('.rl-versus__code-cell')].map((c) => c.textContent);
    expect(cells).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(stage.querySelector('.rl-versus__code-cells')?.getAttribute('aria-hidden')).toBe('true');
    expect(go.disabled).toBe(false);
    go.click();
    await flush();
    expect((open.mock.calls[0] as [RoomRequest])[0]).toEqual({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' });
    expect(d.navigated).toEqual([['/versus/ABCDEF', undefined]]);
  });

  for (const [reason, line] of [
    ['not_found', 'No room with that code'],
    ['full', 'That room is full'],
    ['build', 'Your friend is on a different version: both reload the page'],
  ] as const) {
    it(`a refused join (${reason}) says so and stays`, async () => {
      const d = deps({ open: vi.fn().mockRejectedValue(new RoomRefused(reason, 'x')) });
      const stage = mountPick(d);
      typeCode(stage, 'ABCDEF');
      stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
      await flush();
      expect(stage.querySelector('.rl-versus__msg')?.textContent).toBe(line);
      expect(d.navigated).toEqual([]);
    });
  }

  it('the join bar\'s error line is reserved: there, empty and live before any error, the same node after, and the stylesheet holds its height', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new RoomRefused('not_found', 'x')) });
    const stage = mountPick(d);
    const msg = stage.querySelector<HTMLElement>('.rl-versus__join-bar .rl-versus__msg')!;
    expect(msg).not.toBeNull();
    expect(msg.textContent).toBe('');
    expect(msg.hidden).toBe(false);
    expect(msg.getAttribute('aria-live')).toBe('polite');
    const code = typeCode(stage, 'ABCDEF');
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__join-bar .rl-versus__msg')).toBe(msg);
    expect(msg.textContent).toBe('No room with that code');
    expect(code.getAttribute('aria-invalid')).toBe('true');
    // Typing again clears the error, and the line stays where it was.
    typeCode(stage, 'ABCDE');
    expect(msg.textContent).toBe('');
    expect(code.getAttribute('aria-invalid')).toBe(null);
    // The height is reserved by the sheet, not by the text: one line, always.
    const css = readFileSync(`${process.cwd()}/packages/app/src/ui/theme.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((s) => s.trim()).includes('.rl-versus__msg'));
    expect(rule.some((m) => /min-height\s*:\s*calc\(var\(--lh-body\) \* 1em\)/.test(m[2]))).toBe(true);
    expect(/\.rl-versus__msg:empty[^{]*\{[^}]*display\s*:\s*none/.test(css)).toBe(false);
  });

  it('a room that fails to open says so on its own reserved line beside Open a room, not under the join cells', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new Error('offline')) });
    const stage = mountPick(d);
    const openMsg = stage.querySelector<HTMLElement>('.rl-versus__act .rl-versus__open-msg');
    expect(openMsg).not.toBeNull();
    expect(openMsg!.textContent).toBe('');
    expect(openMsg!.getAttribute('role')).toBe('status');
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    expect(openMsg!.textContent).toBe('Could not reach the room: try again');
    expect(openMsg!.dataset.tone).toBe('bad');
    expect(stage.querySelector('.rl-versus__join-bar .rl-versus__msg')?.textContent).toBe('');
    // Reserved like the join line: the sheet holds its height, not the text.
    const css = readFileSync(`${process.cwd()}/packages/app/src/ui/theme.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((x) => x.trim()).includes('.rl-versus__open-msg'));
    expect(rule.some((m) => /min-height\s*:/.test(m[2]))).toBe(true);
  });

  it('"Measured even" says why to a screen reader, not only in a tooltip', () => {
    const stage = mountPick(deps());
    const fair = stage.querySelector<HTMLElement>('.rl-versus__chip[data-kind="fair"]')!;
    expect(describedBy(fair)).toBe('Both starts were measured close to even in test matches');
  });

  it('a room that opens after the screen was left is closed, not navigated to', async () => {
    const stage = document.createElement('div');
    const { fake, transport } = fakeTransport();
    let resolveOpen: (r: OpenedRoom) => void = () => {};
    const d = deps({ open: vi.fn(() => new Promise<OpenedRoom>((r) => { resolveOpen = r; })) });
    const dispose = showVersus(stage, d);
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    dispose();
    resolveOpen(opened(transport));
    await flush();
    expect(fake.close).toHaveBeenCalledTimes(1);
    expect(d.navigated).toEqual([]);
  });

  it('draws the menu\'s still plate behind it, decoration only; save-data and a missing plate draw none', () => {
    const stage = mountPick(deps({ plateUrl: '/ui/menu_host_plate.jpg' }));
    const back = stage.querySelector<HTMLElement>('.rl-versus__backdrop');
    expect(back?.getAttribute('aria-hidden')).toBe('true');
    expect(back?.querySelector('img')?.getAttribute('src')).toBe('/ui/menu_host_plate.jpg');
    expect(back?.querySelector('img')?.getAttribute('alt')).toBe('');
    const saving = mountPick(deps({ plateUrl: '/ui/menu_host_plate.jpg', saveData: () => true }));
    expect(saving.querySelector('.rl-versus__backdrop')).toBeNull();
    const none = mountPick(deps());
    expect(none.querySelector('.rl-versus__backdrop')).toBeNull();
  });

  it('every string it draws went through t()', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new RoomRefused('not_found', 'x')), maps: [MAPS[0]!] });
    const stage = mountPick(d);
    typeCode(stage, 'ABCDEF');
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    stage.querySelector<HTMLButtonElement>('.rl-versus__kit-toggle')!.click();
    expect(missingKeys()).toEqual([]);
  });
});

// GH-2045: versus offers the standard kit only. The host's "Bring your brigade" switch, the room's kit line and the
// per-seat line-up are gone; what is left must stay gone.
describe('GH-2045: no brigade room on offer', () => {
  it('the create form has no kit switch (the field-works row is its own switch) and says nothing of a brigade', () => {
    const stage = mountPick(deps());
    expect(stage.querySelectorAll('.rl-versus__kit:not(.rl-versus__works)')).toHaveLength(0);
    expect(stage.textContent).not.toMatch(/brigade/i);
  });

  it('a create names no kit', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    const stage = mountPick(deps({ open }));
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    const req = (open.mock.calls[0] as [RoomRequest])[0];
    expect(req).toMatchObject({ kind: 'create' });
    expect('kit' in req).toBe(false);
    // The room opened here is parked for its lobby; mounting it takes it, as the router would.
    room(document.createElement('div'), 'ABCDEF', deps());
  });

  it('a joined room shows no kit line and no line-up on either card', async () => {
    const { fake, stage } = await hostedRoom();
    expect(stage.querySelector('.rl-versus__lineup')).toBeNull();
    expect(stage.querySelector('[data-kit]')).toBeNull();
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum', ['kdf', 'kdf'], 'matched');
    expect(stage.querySelector('[data-kit]')).toBeNull();
    expect(missingKeys()).toEqual([]);
  });
});

// GH-976 P2: the host picks how the match is won; the lobby offers a mode only where it was read fair.
describe('how to win: the host\'s pick and the room\'s line (GH-976 P2)', () => {
  // GH-976 relist (12 Nov): flag is offered on the five staged maps only. Most of these tests drive the flag path on tel_marum too,
  // so they stand the seven v1 maps in for their own run; the test that reads what the lobby offers TODAY puts the table back
  // as it ships first.
  const V1_FLAG_MAPS = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];
  const flagList = WIN_MODE_FAIR_MAPS.flag as string[];
  const SHIPPED = [...flagList];
  const asShipped = (): void => { flagList.splice(0, flagList.length, ...SHIPPED); };
  beforeEach(() => { flagList.push(...V1_FLAG_MAPS.filter((m) => !flagList.includes(m))); });
  afterEach(asShipped);
  const winRadios = (stage: ParentNode) => [...stage.querySelectorAll<HTMLInputElement>('.rl-versus__win input.rl-versus__side-radio')];
  const winGroup = (stage: ParentNode) => stage.querySelector<HTMLElement>('fieldset.rl-versus__win')!;
  const created = async (stage: HTMLElement, open: ReturnType<typeof vi.fn>): Promise<RoomRequest> => {
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    // The room opened here is parked for its lobby; mounting it takes it, as the router would.
    room(document.createElement('div'), 'ABCDEF', deps());
    return (open.mock.calls[0] as [RoomRequest])[0];
  };
  const mount = (extra: { id: string; label: string }[] = []) => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    return { open, stage: mountPick(deps({ open, maps: [...MAPS, ...extra] })) };
  };

  it('is hidden where no mode was read fair (KDF against Sarim on Tel Marum), and a create from there says nothing of a mode', async () => {
    const { open, stage } = mount();
    expect(checkedMap(stage)).toBe('tel_marum');
    // GH-976 P4: the mirror on Tel Marum offers both modes now; the pairing with Sarim was read and offers none.
    expect(winRadios(stage).map((r) => r.value)).toEqual(['annihilation', 'points', 'flag']);
    pick(sideRadio(stage, 'kdf'));
    expect(checkedMap(stage)).toBe('tel_marum');
    expect(winGroup(stage).hidden).toBe(true);
    expect(winRadios(stage)).toEqual([]);
    expect('winMode' in (await created(stage, open))).toBe(false);
  });

  it('on a fair map it is Annihilation (the default), Points race and Capture the flag, in one labelled group with a hint', async () => {
    const { open, stage } = mount();
    pick(mapRadio(stage, 'tel_marum'));
    expect(winGroup(stage).hidden).toBe(false);
    expect(winGroup(stage).querySelector('legend')?.textContent).toBe('How to win');
    expect(winRadios(stage).map((r) => r.value)).toEqual(['annihilation', 'points', 'flag']);
    expect(winRadios(stage).map((r) => r.closest('label')?.textContent)).toEqual(['Annihilation', 'Points race', 'Capture the flag']);
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('annihilation');
    expect(describedBy(winRadios(stage)[0]!)).toBe('Destroy every enemy combat unit');
    expect('winMode' in (await created(stage, open))).toBe(false);   // the default asks for no mode at all
  });

  it('picking Points race says its target and the create carries it', async () => {
    const { open, stage } = mount();
    pick(mapRadio(stage, 'milh_flats'));
    pick(winRadios(stage).find((r) => r.value === 'points')!);
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('points');
    expect(describedBy(winRadios(stage).find((r) => r.checked)!)).toContain('First to 600. Hold a zone alone to earn its points every minute (10 to 50 a minute)');
    expect(await created(stage, open)).toMatchObject({ kind: 'create', map: 'milh_flats', matchup: 'mirror', winMode: 'points' });
  });

  it('GH-976 P3: picking Capture the flag says its hold and the create carries it', async () => {
    const { open, stage } = mount();
    pick(mapRadio(stage, 'wadi_tarfan'));
    pick(winRadios(stage).find((r) => r.value === 'flag')!);
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('flag');
    expect(describedBy(winRadios(stage).find((r) => r.checked)!)).toContain('for 45 seconds');   // wadi_tarfan plays the set-up rules
    expect(await created(stage, open)).toMatchObject({ kind: 'create', map: 'wadi_tarfan', matchup: 'mirror', winMode: 'flag' });
  });

  it('GH-976 v2 R0.22: the lobby reads the hold through flagBlockOf: 45 seconds on a map in FLAG_SETUP_MAPS, 30 on every other', () => {
    const listed = FLAG_SETUP_MAPS as string[];
    const before = [...listed]; // restored below, never left cleared
    listed.splice(0, listed.length, 'wadi_tarfan'); // exactly one map listed, whatever ships, so 'every other' is true
    try {
      const { stage } = mount();
      pick(mapRadio(stage, 'wadi_tarfan'));
      pick(winRadios(stage).find((r) => r.value === 'flag')!);
      expect(describedBy(winRadios(stage).find((r) => r.checked)!)).toContain('for 45 seconds');
      pick(mapRadio(stage, 'milh_flats'));
      pick(winRadios(stage).find((r) => r.value === 'flag')!);
      expect(describedBy(winRadios(stage).find((r) => r.checked)!)).toContain('for 30 seconds');
    } finally { listed.splice(0, listed.length, ...before); }
  });

  it('a pick that the next pairing does not offer is dropped, not carried to a cell it was never read fair on', async () => withFactionPoints(['kdf'], async () => {
    const { open, stage } = mount([WADI_TARFAN_L]);
    pick(mapRadio(stage, 'wadi_tarfan_l'));
    pick(winRadios(stage).find((r) => r.value === 'flag')!);
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('flag');
    // KDF against Sarim is offered the shipped camp (GH-1381) and the points race (a cell the test adds) on this map, not the flag: the flag pick is dropped, annihilation is the default again.
    pick(sideRadio(stage, 'kdf'));
    expect(winRadios(stage).map((r) => r.value)).toEqual(['annihilation', 'camp', 'points']);
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('annihilation');
    pick(winRadios(stage).find((r) => r.value === 'points')!);
    // ...and a map the pairing was not read fair on drops the points pick too: absent from the DOM, not merely hidden.
    pick(mapRadio(stage, 'tel_marum'));
    expect(winGroup(stage).hidden).toBe(true);
    expect(winRadios(stage)).toEqual([]);
    const req = await created(stage, open);
    expect(req).toMatchObject({ matchup: 'kdf', map: 'tel_marum' });
    expect('winMode' in req).toBe(false);
  }));

  it('a faction pick on a map KDF-against-Sarim was not read fair on offers no mode and drops the pick', async () => {
    const { open, stage } = mount();
    pick(mapRadio(stage, 'tel_marum'));
    pick(winRadios(stage).find((r) => r.value === 'points')!);
    pick(sideRadio(stage, 'sarim'));
    expect(checkedMap(stage)).toBe('tel_marum');   // a map KDF-v-Sarim plays, so the ground stays
    expect(winRadios(stage)).toEqual([]);
    const req = await created(stage, open);
    expect(req).toMatchObject({ matchup: 'sarim' });
    expect('winMode' in req).toBe(false);
    // and back to the mirror: Annihilation again, not the dropped Points race
    pick(sideRadio(stage, 'mirror'));
    expect(winRadios(stage).find((r) => r.checked)?.value).toBe('annihilation');
  });

  it('GH-1381: KDF against Sarim on Wadi Tarfan is offered Destroy the camp alone, from either host, as shipped; a points pick is dropped', async () => {
    asShipped();
    for (const side of ['kdf', 'sarim'] as const) {
      const { open, stage } = mount();
      pick(mapRadio(stage, 'wadi_tarfan'));
      pick(winRadios(stage).find((r) => r.value === 'points')!);
      pick(sideRadio(stage, side));
      expect(winRadios(stage).map((r) => r.value), side).toEqual(['annihilation', 'camp']);
      expect(winRadios(stage).find((r) => r.checked)?.value, side).toBe('annihilation');
      pick(winRadios(stage).find((r) => r.value === 'camp')!);
      expect(await created(stage, open)).toMatchObject({ kind: 'create', map: 'wadi_tarfan', matchup: side, winMode: 'camp' });
    }
  });

  it('GH-976 P4: a faction cell in the table is offered, the create carries it, and the economy line gives way to the placed-forces one', async () => withFactionPoints(['kdf', 'sarim'], async () => {
    for (const side of ['kdf', 'sarim'] as const) {
      const { open, stage } = mount([WADI_TARFAN_L]);
      const economy = stage.querySelector<HTMLElement>('.rl-versus__matchup-note:not([id*="placed"])')!;
      const placed = [...stage.querySelectorAll<HTMLElement>('.rl-versus__matchup-note')].find((n) => n.textContent === 'Both forces start on the field; nothing is built or bought')!;
      pick(mapRadio(stage, 'wadi_tarfan_l'));
      pick(sideRadio(stage, side));
      expect(checkedMap(stage)).toBe('wadi_tarfan_l');
      expect(winGroup(stage).hidden).toBe(false);
      expect(winRadios(stage).map((r) => r.value)).toEqual(['annihilation', 'camp', 'points']);   // the camp is the shipped cell (GH-1381), points the test's
      // Annihilation on a faction pairing is the economy room: the economy line shows and the placed-forces line does not.
      expect(economy.hidden).toBe(false);
      expect(placed.hidden).toBe(true);
      expect(describedBy(sideRadio(stage, side))).toBe('Camps, income and production on');
      pick(winRadios(stage).find((r) => r.value === 'points')!);
      expect(describedBy(winRadios(stage).find((r) => r.checked)!)).toContain('First to 600. Hold a zone alone to earn its points every minute (10 to 40 a minute)');
      // A mode on a faction pairing is the placed forces with no economy, so the economy line would be untrue.
      expect(economy.hidden).toBe(true);
      expect(placed.hidden).toBe(false);
      expect(describedBy(sideRadio(stage, side))).toBe('Both forces start on the field; nothing is built or bought');
      expect(await created(stage, open)).toMatchObject({ kind: 'create', map: 'wadi_tarfan_l', matchup: side, winMode: 'points' });
    }
  }));

  it('offers exactly the modes WIN_MODE_FAIR_MAPS lists, on every map of the lobby: Destroy the camp on wadi_tarfan, milh_flats and wadi_tarfan_l, and Capture the flag on wadi_tarfan and wadi_tarfan_l (the lobby here shows these maps), never on milh_flats (delisted 12 Nov; milh_flats_l kept), tel_marum or beit_sahwan_outskirts (GH-976)', () => {
    asShipped();   // the table as it ships
    const stage = mountPick(deps({ maps: [...MAPS, WADI_TARFAN_L] }));
    const offered: Record<string, string[]> = {};
    for (const m of [...MAPS, WADI_TARFAN_L]) {
      pick(mapRadio(stage, m.id));
      offered[m.id] = winRadios(stage).map((r) => r.value);
    }
    expect(offered).toEqual({
      beit_sahwan_outskirts: ['annihilation', 'points'], milh_flats: ['annihilation', 'camp', 'points'], tel_marum: ['annihilation', 'points'],
      wadi_tarfan: ['annihilation', 'camp', 'points', 'flag'], wadi_tarfan_l: ['annihilation', 'camp', 'points', 'flag'],
    });
  });

  it('the room screen names the win mode to the host and the guest alike, and a lobby repaint moves it', async () => {
    for (const mode of ['points', 'flag', undefined] as const) {
      const { transport } = fakeTransport();
      const open = vi.fn().mockResolvedValue(opened(transport, { seat: 1, lobby: { seats: SEATS_TWO, map: 'wadi_tarfan', factions: ['kdf', 'kdf'], kit: 'matched', ...(mode === undefined ? {} : { winMode: mode }) } }));
      const stage = document.createElement('div');
      room(stage, 'ABCDEF', deps({ open }));
      stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
      await flush();
      const line = stage.querySelector('.rl-versus__room-win');
      expect(line?.querySelector('.rl-versus__label')?.textContent).toBe('How to win');
      expect(line?.querySelector('.rl-versus__kit-name')?.textContent, String(mode)).toBe(mode === 'points' ? 'Points race' : mode === 'flag' ? 'Capture the flag' : 'Annihilation');
    }
    const { fake, stage } = await hostedRoom();
    expect(stage.querySelector('.rl-versus__room-win .rl-versus__kit-name')?.textContent).toBe('Annihilation');
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'wadi_tarfan', ['kdf', 'kdf'], 'matched', 'points');
    expect(stage.querySelector('.rl-versus__room-win .rl-versus__kit-name')?.textContent).toBe('Points race');
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'wadi_tarfan', ['kdf', 'kdf'], 'matched');
    expect(stage.querySelector('.rl-versus__room-win .rl-versus__kit-name')?.textContent).toBe('Annihilation');
  });

  it('?pseudo=1: every string of the win group and of the room line is bracketed, so none bypassed t()', async () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const stage = mountPick(deps());
      pick(mapRadio(stage, 'tel_marum'));
      pick(winRadios(stage).find((r) => r.value === 'points')!);
      const shown = [
        winGroup(stage).querySelector('legend')!.textContent!,
        ...[...winGroup(stage).querySelectorAll('.rl-versus__side-name, .rl-versus__win-hint')].map((e) => e.textContent!),
      ];
      expect(shown.length).toBe(5);   // the legend, three options, the hint
      for (const text of shown) expect(text, text).toMatch(/^⟦[\s\S]*⟧$/);
      // the room line, for both modes
      const { transport } = fakeTransport();
      const open = vi.fn().mockResolvedValue(opened(transport, { seat: 1, lobby: { seats: SEATS_TWO, map: 'wadi_tarfan', factions: ['kdf', 'kdf'], kit: 'matched', winMode: 'points' } }));
      const roomStage = document.createElement('div');
      room(roomStage, 'ABCDEF', deps({ open }));
      roomStage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
      await flush();
      for (const sel of ['.rl-versus__room-win .rl-versus__label', '.rl-versus__room-win .rl-versus__kit-name']) {
        const text = roomStage.querySelector(sel)!.textContent!;
        expect(text, sel).toMatch(/^⟦[\s\S]*⟧$/);
      }
      expect(missingKeys()).toEqual([]);
    } finally {
      setCatalogue('en', en);
    }
  });
});

// The face-off's tints (ruling 2026-10-16, made relational in fix round 1):
// the match colours by RELATION, not faction -- `ThreeRenderer` paints
// `teamColors[colorSlot(side, viewer)]`, so each player sees their own force
// in team.kedem and the other in team.hostile, whatever the faction. The lobby
// does the same: two semantic tokens in theme.css, --side-you and
// --side-friend, mapped from the team colours and re-pointed by every
// colour-vision block, keyed on who a card is, never on its faction.
describe('the side tints are by relation, as the match draws them, and follow the colour-vision setting', () => {
  const css = readFileSync(`${process.cwd()}/packages/app/src/ui/theme.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const palette = JSON.parse(readFileSync(`${process.cwd()}/data/palette.json`, 'utf8')) as {
    reserved: { team: { colors: Record<string, string>; variants: Record<string, Record<string, string>> } };
  };
  /** The hex a `--rl-team-…` property carries (`vite-plugin-palette.ts`'s naming). */
  const hexOf = (prop: string): string | undefined => {
    const m = /^--rl-team-(?:(deuteranopia|protanopia|tritanopia)-)?(kedem|hostile)$/.exec(prop);
    if (m === null) return undefined;
    const table = m[1] === undefined ? palette.reserved.team.colors : palette.reserved.team.variants[m[1]];
    return table?.[m[2]!]?.toLowerCase();
  };
  const block = (selector: string): string => rules.filter((r) => r.sel === selector).map((r) => r.body).join(';');
  const tokenIn = (body: string, name: string): string | undefined => new RegExp(`${name}\\s*:\\s*var\\((--rl-[\\w-]+)\\)`).exec(body)?.[1];
  /** The --side-* token the sheet tints an element's bottom edge with, read
   *  from every rule whose selector the element matches. */
  const tintOf = (el: Element): string[] => {
    const out: string[] = [];
    for (const r of rules) {
      const hit = r.sel.split(',').some((one) => {
        try { return el.matches(one.trim()); } catch { return false; }
      });
      const m = /border-bottom-color\s*:\s*var\((--side-[\w-]+)\)/.exec(r.body);
      if (hit && m !== null) out.push(m[1]!);
    }
    return out;
  };

  for (const variant of ['default', 'deuteranopia', 'protanopia', 'tritanopia'] as const) {
    it(`${variant}: --side-you and --side-friend are the resolver's own and hostile team colours`, () => {
      const body = variant === 'default' ? block(':root') : block(`:root[data-cvd='${variant}']`);
      const [kedem, hostile] = paletteTeamColors(variant);
      expect(hexOf(tokenIn(body, '--side-you') ?? '')).toBe(kedem.toLowerCase());
      expect(hexOf(tokenIn(body, '--side-friend') ?? '')).toBe(hostile.toLowerCase());
    });
  }

  it('no faction token survives and no faction-keyed rule tints anything; nothing else names a team colour for the lobby', () => {
    expect(css).not.toMatch(/--side-(kdf|sarim)/);
    expect(rules.filter((r) => /rl-versus/.test(r.sel) && /data-(faction|side)=/.test(r.sel) && /--side-/.test(r.body))).toEqual([]);
    expect(css).not.toMatch(/--vl-/);
    expect(rules.filter((r) => /rl-versus/.test(r.sel) && /--rl-team/.test(r.body))).toEqual([]);
  });

  it('on the pick screen: your card wears your colour and your friend\'s the other, a Sarim pick and a mirror alike', () => {
    const stage = mountPick(deps());
    const card = (who: string) => stage.querySelector<HTMLElement>(`.rl-versus__fcard[data-who="${who}"]`)!;
    // The mirror: two KDF cards, two colours.
    expect(tintOf(card('you'))).toEqual(['--side-you']);
    expect(tintOf(card('friend'))).toEqual(['--side-friend']);
    pick(sideRadio(stage, 'sarim'));
    expect(card('you').dataset.faction).toBe('sarim');
    expect(tintOf(card('you'))).toEqual(['--side-you']);
    expect(tintOf(card('friend'))).toEqual(['--side-friend']);
  });

  it('in the room: your seat wears your colour whichever seat and faction you hold', async () => {
    const { fake, stage } = await hostedRoom();
    const seat = (who: string) => stage.querySelector<HTMLElement>(`.rl-versus__seat[data-who="${who}"]`)!;
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum', ['sarim', 'kdf']);
    expect(seat('you').dataset.faction).toBe('sarim');
    expect(tintOf(seat('you'))).toEqual(['--side-you']);
    expect(tintOf(seat('friend'))).toEqual(['--side-friend']);
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum', ['kdf', 'kdf']);
    expect(tintOf(seat('you'))).toEqual(['--side-you']);
    expect(tintOf(seat('friend'))).toEqual(['--side-friend']);
  });

  it('the KDF / Sarim / Mirror segments are not faction-coloured: the checked one wears your colour', () => {
    const checked = rules.filter((r) => r.sel.split(',').map((x) => x.trim()).includes('.rl-versus__side:has(.rl-versus__side-radio:checked)'));
    expect(checked.some((r) => /border-bottom-color\s*:\s*var\(--side-you\)/.test(r.body))).toBe(true);
    expect(rules.filter((r) => /\.rl-versus__side\[data-side=/.test(r.sel) && /border/.test(r.body))).toEqual([]);
  });
});

describe('showVersusRoom (/versus/:code) with the lobby handed from /versus', () => {
  it('shows the code large, and takes the transport without a second open', async () => {
    const { d, stage } = await hostedRoom();
    expect(stage.querySelector('.rl-versus__code')?.textContent).toBe('ABCDEF');
    expect(d.open).toHaveBeenCalledTimes(1);
  });

  it('puts the big code where your friend will stand: in their empty card, spelled for a screen reader and announced; it moves out once they are in', async () => {
    const { fake, stage } = await hostedRoom();
    const friend = () => stage.querySelector<HTMLElement>('.rl-versus__seat[data-who="friend"]')!;
    const code = stage.querySelector<HTMLElement>('.rl-versus__code')!;
    expect(friend().dataset.empty).toBe('1');
    expect(friend().contains(code)).toBe(true);
    expect(friend().querySelector('.rl-versus__copy')).not.toBeNull();
    expect(code.getAttribute('aria-label')).toBe('A B C D E F');
    expect([...code.querySelectorAll('.rl-versus__code-char')].map((c) => c.textContent)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    const live = stage.querySelector<HTMLElement>('.rl-versus__live')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    // The region enters the document EMPTY and is filled afterwards: a screen
    // reader announces a change to a live region, not a region that arrives
    // already holding its text (fix round 1, Important 1).
    expect(live.isConnected).toBe(true);
    expect(live.textContent).toBe('');
    await new Promise((r) => setTimeout(r, ANNOUNCE_AFTER_MOUNT_MS + 20));
    expect(live.textContent).toBe('Room ABCDEF is open. Send your friend the code or the link.');
    // The player lands on the control that sends it.
    expect(document.activeElement).toBe(friend().querySelector('.rl-versus__copy'));
    // The friend sits down: their card is theirs, and the code is still on screen.
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum');
    expect(friend().dataset.empty).toBeUndefined();
    expect(friend().textContent).toContain('Bo');
    expect(friend().querySelector('.rl-versus__code')).toBeNull();
    expect(stage.querySelector('.rl-versus__code')?.textContent).toBe('ABCDEF');
    expect(missingKeys()).toEqual([]);
  });

  it('keeps the focus on Copy link when the code moves out of the friend\'s card to the head', async () => {
    const { fake, stage } = await hostedRoom();
    const copy = stage.querySelector<HTMLButtonElement>('.rl-versus__copy')!;
    expect(document.activeElement).toBe(copy);
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum');
    expect(stage.querySelector('.rl-versus__head-end')?.contains(copy)).toBe(true);
    expect(document.activeElement).toBe(copy);
    // A focus elsewhere is left where it is.
    const ready = stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!;
    ready.focus();
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum');
    expect(document.activeElement).toBe(ready);
  });

  it('Copy link copies the absolute link and says it was copied', async () => {
    const { d, stage } = await hostedRoom();
    stage.querySelector<HTMLButtonElement>('.rl-versus__copy')!.click();
    await flush();
    expect(d.copy).toHaveBeenCalledWith('https://game.test/versus/ABCDEF');
    const line = stage.querySelector('.rl-versus__copied');
    expect(line?.getAttribute('role')).toBe('status');
    expect(line?.textContent).toBe('Link copied');
  });

  it('a refused copy offers the code instead', async () => {
    const { stage } = await hostedRoom({ copy: vi.fn().mockResolvedValue(false) });
    stage.querySelector<HTMLButtonElement>('.rl-versus__copy')!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__copied')?.textContent).toBe('Copy failed: send the code instead');
  });

  it('shows one callsign and a waiting seat, then both callsigns once the friend is in, with the map by name', async () => {
    const { fake, stage } = await hostedRoom();
    const cards = () => [...stage.querySelectorAll('.rl-versus__seat')];
    expect(cards()).toHaveLength(2);
    expect(cards()[0]!.textContent).toContain('Ari');
    expect(cards()[1]!.textContent).toContain('Waiting for your friend');
    fake.hooks.onLobby?.([...SEATS_TWO.slice(0, 1), { ...SEATS_TWO[1]!, ready: true }], 0, 'tel_marum');
    expect(cards()[0]!.textContent).toContain('Ari');
    expect(cards()[0]!.textContent).toContain('Not ready');
    expect(cards()[1]!.textContent).toContain('Bo');
    expect(cards()[1]!.textContent).toContain('Ready');
    expect(stage.querySelector('.rl-versus__room-map')?.textContent).toContain('Tel Marum');
  });

  it('each seat card names the force that seat commands, from the lobby\'s factions', async () => {
    const { fake, stage } = await hostedRoom();
    const forces = () => [...stage.querySelectorAll('.rl-versus__seat .rl-versus__force')].map((e) => e.textContent);
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum', ['sarim', 'kdf']);
    expect(forces()).toEqual(['Sarim', 'KDF']);
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum', ['kdf', 'kdf']);
    expect(forces()).toEqual(['KDF', 'KDF']);
  });

  it('renders an untrusted callsign as text, never as markup', async () => {
    const { fake, stage } = await hostedRoom();
    const evil = '<img src=x onerror=alert(1)>';
    fake.hooks.onLobby?.([SEATS_TWO[0]!, { ...SEATS_TWO[1]!, callsign: evil }], 0, 'tel_marum');
    expect(stage.querySelector('img[onerror]')).toBeNull();
    expect(stage.querySelectorAll('.rl-versus__seat')[1]!.textContent).toContain(evil);
  });

  it('Ready sends ready once, however often it is clicked', async () => {
    const { fake, stage } = await hostedRoom();
    const ready = stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!;
    ready.click();
    ready.click();
    ready.dispatchEvent(new MouseEvent('click'));
    expect(fake.ready).toHaveBeenCalledTimes(1);
    expect(ready.getAttribute('aria-pressed')).toBe('true');
  });

  it('mounts the lobby chat in its labelled slot: Enter sends through the transport (task 9, R-B10)', async () => {
    const { fake, stage } = await hostedRoom();
    const slot = stage.querySelector('.rl-versus__chat');
    expect(slot?.getAttribute('aria-label')).toBeTruthy();
    const input = slot?.querySelector<HTMLInputElement>('.rl-chat__input');
    expect(input).not.toBeNull();
    expect(input!.closest<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
    input!.value = '  glhf ';
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(fake.chat).toHaveBeenCalledWith('glhf');
  });

  it('GH-2719, GH-2736: the room saying chat is closed (a lobby\'s chat: false or a chatState, both through onChatState) hides the chat\'s input and quick chat, draws the closed line, and drops a line that still arrives', async () => {
    const { fake, stage } = await hostedRoom();
    const slot = stage.querySelector<HTMLElement>('.rl-versus__chat')!;
    expect(slot.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
    fake.hooks.onChatState?.(false);
    expect(slot.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
    expect(slot.querySelector<HTMLElement>('.rl-chat__off')!.hidden).toBe(false);
    expect(slot.querySelector('.rl-chat__off')!.textContent).toBe('Chat is switched off for now.');
    fake.hooks.onChat?.(1, 'still here');
    fake.hooks.onQuick?.(1, 'gg');
    expect(slot.querySelectorAll('.rl-chat__line')).toHaveLength(0);
    // the room reopening it (a lobby that says nothing of chat, or a chatState true)
    fake.hooks.onChatState?.(true);
    expect(slot.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
    fake.hooks.onChat?.(1, 'back');
    expect(slot.querySelectorAll('.rl-chat__line')).toHaveLength(1);
  });

  it('GH-2719: a room whose FIRST lobby said chat: false opens with the chat closed', async () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport, { lobby: { seats: SEATS_TWO, map: 'tel_marum', factions: ['kdf', 'kdf'], kit: 'matched', chat: false } }));
    const stage = document.createElement('div');
    room(stage, 'ABCDEF', deps({ open }));
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect(stage.querySelector<HTMLElement>('.rl-versus__chat .rl-chat__entry')!.hidden).toBe(true);
    expect(stage.querySelector('.rl-versus__chat .rl-chat__off')!.textContent).toBe('Chat is switched off for now.');
  });

  it('an incoming lobby chat line is drawn as TEXT under the sender\'s callsign (task 9, R-B10)', async () => {
    const { fake, stage } = await hostedRoom();
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum');
    fake.hooks.onChat?.(1, '<img src=x onerror=alert(1)><b>x</b>');
    const lines = stage.querySelectorAll('.rl-versus__chat .rl-chat__line');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe('Bo: <img src=x onerror=alert(1)><b>x</b>');
    expect(stage.querySelector('img[onerror]')).toBeNull();
    expect(stage.querySelector('b')).toBeNull();
  });

  it('the lobby log masks the other seat\'s mask word and leaves this player\'s own echo as typed (CR4)', async () => {
    setCatalogue('en', en);
    expect(await loadChatFilter()).toBe(true);
    const { fake, stage } = await hostedRoom();
    fake.hooks.onLobby?.(SEATS_TWO, 0, 'tel_marum');
    fake.hooks.onChat?.(0, 'well shit');
    fake.hooks.onChat?.(1, 'well shit');
    const lines = [...stage.querySelectorAll('.rl-versus__chat .rl-chat__line')].map((l) => l.textContent);
    expect(lines).toEqual(['Ari: well shit', 'Bo: well ***']);
  });

  it('Escape typed into the lobby chat clears it and does not ask to leave', async () => {
    const { stage } = await hostedRoom();
    const input = stage.querySelector<HTMLInputElement>('.rl-chat__input')!;
    input.value = 'oops';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(input.value).toBe('');
    expect(stage.querySelector('.rl-confirm')).toBeNull();
  });

  it('the lobby\'s disposer takes the chat with it, and a late line draws nothing', async () => {
    const { fake, stage, dispose } = await hostedRoom();
    dispose();
    expect(stage.querySelector('.rl-chat')).toBeNull();
    expect(() => fake.hooks.onChat?.(1, 'late')).not.toThrow();
    expect(stage.querySelector('.rl-chat__line')).toBeNull();
  });

  it('at the start hands the transport over and goes to the match, replacing history; the disposer then says nothing', async () => {
    const { fake, transport, d, dispose } = await hostedRoom();
    const config = { code: 'ABCDEF', map: 'tel_marum', mode: 'versus' } as unknown as MatchConfig;
    fake.hooks.onStart?.(config);
    expect(d.navigated.at(-1)).toEqual(['/free-play/tel_marum?net=ABCDEF', { replace: true }]);
    dispose();
    expect(fake.close).not.toHaveBeenCalled();
    expect(fake.detach).not.toHaveBeenCalled();
    expect(takeHanded('ABCDEF')).toMatchObject({ transport, seat: 0, config });
  });

  it('the disposer before the start says bye (closes)', async () => {
    const { fake, dispose } = await hostedRoom();
    dispose();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it('Leave asks first; confirmed, it closes the room and goes back to /versus', async () => {
    const { fake, d, stage, dispose } = await hostedRoom();
    const leave = stage.querySelector<HTMLButtonElement>('.rl-versus__frame > .rl-foot [data-kind="back"]')!;
    expect(leave.tagName).toBe('BUTTON');
    leave.click();
    expect(fake.close).not.toHaveBeenCalled();
    const confirm = stage.querySelector('.rl-confirm');
    expect(confirm?.textContent).toContain('Leave the room?');
    expect(confirm?.textContent).toContain('The room closes for both of you.');
    stage.querySelector<HTMLButtonElement>('.rl-confirm__yes')!.click();
    await flush();
    expect(fake.close).toHaveBeenCalledTimes(1);
    expect(d.navigated.at(-1)).toEqual(['/versus', undefined]);
    dispose();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it('Escape opens the same confirm; cancelled, nothing is closed', async () => {
    const { fake, stage } = await hostedRoom();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(stage.querySelector('.rl-confirm')?.textContent).toContain('Leave the room?');
    stage.querySelector<HTMLButtonElement>('.rl-confirm__no')!.click();
    await flush();
    expect(stage.querySelector('.rl-confirm')).toBeNull();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it('leaving the screen with the confirm open takes the confirm (and its key guard) with it', async () => {
    const { stage, dispose } = await hostedRoom();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(isDialogOpen()).toBe(true);
    dispose();
    expect(isDialogOpen()).toBe(false);
    expect(stage.querySelector('.rl-confirm')).toBeNull();
    // The screen's own Escape listener is gone too: nothing answers the key.
    const late = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    window.dispatchEvent(late);
    expect(late.defaultPrevented).toBe(false);
    expect(isDialogOpen()).toBe(false);
  });

  for (const [code, line] of [
    ['bad_ticket', 'The room has closed'],
    ['build_mismatch', 'Your friend is on a different version: both reload the page'],
  ] as const) {
    it(`a terminal error after the lobby opened (${code}) ends it: the line says why and Ready stops (Task 6 review (e))`, async () => {
      const { fake, d, stage } = await hostedRoom();
      fake.hooks.onError?.(code);
      expect(stage.querySelector('.rl-versus__status')?.textContent).toBe(line);
      const ready = stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!;
      expect(ready.disabled).toBe(true);
      ready.click();
      expect(fake.ready).not.toHaveBeenCalled();
      // Ended: Leave has nothing to close for anyone, so it does not ask.
      stage.querySelector<HTMLButtonElement>('.rl-versus__frame > .rl-foot [data-kind="back"]')!.click();
      expect(stage.querySelector('.rl-confirm')).toBeNull();
      expect(d.navigated.at(-1)).toEqual(['/versus', undefined]);
    });
  }

  it('an error that is not terminal leaves the lobby open', async () => {
    const { fake, stage } = await hostedRoom();
    fake.hooks.onError?.('full');
    expect(stage.querySelector('.rl-versus__status')?.textContent).toBe('');
    expect(stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!.disabled).toBe(false);
  });

  it('says the room closed when the friend leaves, and Ready stops', async () => {
    const { fake, stage } = await hostedRoom();
    fake.hooks.onEnded?.('left');
    expect(stage.querySelector('.rl-versus__status')?.textContent).toBe('The room has closed');
    expect(stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!.disabled).toBe(true);
  });
});

describe('the parked lobby (Task 6 review (f))', () => {
  it('is taken once: a second mount of the same code shows the prompt, not the closed transport', async () => {
    const { fake, d, dispose } = await hostedRoom();
    dispose();
    expect(fake.close).toHaveBeenCalledTimes(1);
    const again = document.createElement('div');
    room(again, 'ABCDEF', d);
    expect(again.querySelector('.rl-versus__seat')).toBeNull();
    expect(again.querySelector('.rl-versus__callsign')).not.toBeNull();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it('an entry nobody takes is closed after its expiry, and a later mount shows the prompt', async () => {
    vi.useFakeTimers();
    try {
      const { fake, transport } = fakeTransport();
      const d = deps({ open: vi.fn().mockResolvedValue(opened(transport)) });
      const entry = document.createElement('div');
      const leaveEntry = showVersus(entry, d);
      entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
      await vi.advanceTimersByTimeAsync(0);
      leaveEntry();
      expect(d.navigated).toEqual([['/versus/ABCDEF', undefined]]);
      await vi.advanceTimersByTimeAsync(PENDING_LOBBY_EXPIRE_MS - 1);
      expect(fake.close).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.close).toHaveBeenCalledTimes(1);
      const stage = document.createElement('div');
      room(stage, 'ABCDEF', d);
      expect(stage.querySelector('.rl-versus__seat')).toBeNull();
      expect(stage.querySelector('.rl-versus__callsign')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an entry taken in time is not closed by its expiry', async () => {
    vi.useFakeTimers();
    try {
      const { fake, transport } = fakeTransport();
      const d = deps({ open: vi.fn().mockResolvedValue(opened(transport)) });
      const entry = document.createElement('div');
      const leaveEntry = showVersus(entry, d);
      entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
      await vi.advanceTimersByTimeAsync(0);
      leaveEntry();
      const stage = document.createElement('div');
      room(stage, 'ABCDEF', d);
      expect(stage.querySelector('.rl-versus__code')?.textContent).toBe('ABCDEF');
      await vi.advanceTimersByTimeAsync(PENDING_LOBBY_EXPIRE_MS * 2);
      expect(fake.close).not.toHaveBeenCalled();
      expect(stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a lobby reload into a room that has already started (Task 7 review (g))', () => {
  it('goes to the match on the started map, replacing history, so the battlefield rejoins with the stored ticket', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new RoomStarted('qarn_hadid', 'ABCDEF')) });
    const stage = document.createElement('div');
    room(stage, 'ABCDEF', d);
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect(d.navigated).toEqual([['/free-play/qarn_hadid?net=ABCDEF', { replace: true }]]);
    expect(stage.querySelector('.rl-versus__msg')?.textContent).toBe('');
  });

  it('a join by code from /versus into a started room goes to the match too', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new RoomStarted('tel_marum', 'ABCDEF')) });
    const stage = document.createElement('div');
    showVersus(stage, d);
    const code = stage.querySelector<HTMLInputElement>('.rl-versus__code-input')!;
    code.value = 'ABCDEF';
    code.dispatchEvent(new Event('input'));
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect(d.navigated).toEqual([['/free-play/tel_marum?net=ABCDEF', { replace: true }]]);
  });
});

describe('showVersusRoom by a direct link (the guest\'s path)', () => {
  it('asks for a callsign, joins this code, then shows the lobby on the same transport', async () => {
    const { fake, transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport, { seat: 1, lobby: { seats: SEATS_TWO, map: 'tel_marum', factions: ['kdf', 'kdf'], kit: 'matched' } }));
    const d = deps({ open, callsign: { get: () => '', set: () => {} } });
    const stage = document.createElement('div');
    const dispose = room(stage, 'ABCDEF', d);
    expect(open).not.toHaveBeenCalled();
    expect(stage.querySelector('.rl-versus__seat')).toBeNull();
    stage.querySelector<HTMLInputElement>('.rl-versus__callsign')!.value = 'Bo';
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect((open.mock.calls[0] as [RoomRequest])[0]).toEqual({ kind: 'join', code: 'ABCDEF', callsign: 'Bo' });
    expect(stage.querySelectorAll('.rl-versus__seat')).toHaveLength(2);
    expect(stage.querySelector('.rl-versus__code')?.textContent).toBe('ABCDEF');
    stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!.click();
    expect(fake.ready).toHaveBeenCalledTimes(1);
    dispose();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it('a full room says so and offers no lobby', async () => {
    const d = deps({ open: vi.fn().mockRejectedValue(new RoomRefused('full', 'x')) });
    const stage = document.createElement('div');
    room(stage, 'ABCDEF', d);
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__msg')?.textContent).toBe('That room is full');
    expect(stage.querySelector('.rl-versus__seat')).toBeNull();
  });

  it('a second try clears the last error, its tone with it', async () => {
    const open = vi.fn().mockRejectedValueOnce(new RoomRefused('full', 'x')).mockReturnValueOnce(new Promise<OpenedRoom>(() => {}));
    const stage = document.createElement('div');
    room(stage, 'ABCDEF', deps({ open }));
    const go = stage.querySelector<HTMLButtonElement>('.rl-versus__join')!;
    const msg = stage.querySelector<HTMLElement>('.rl-versus__msg')!;
    go.click();
    await flush();
    expect(msg.dataset.tone).toBe('bad');
    go.click();
    expect(msg.textContent).toBe('');
    expect(msg.dataset.tone).toBeUndefined();
  });

  it('a join that lands after the screen was left is closed', async () => {
    const { fake, transport } = fakeTransport();
    let resolveOpen: (r: OpenedRoom) => void = () => {};
    const d = deps({ open: vi.fn(() => new Promise<OpenedRoom>((r) => { resolveOpen = r; })) });
    const stage = document.createElement('div');
    const dispose = room(stage, 'ABCDEF', d);
    stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
    dispose();
    resolveOpen(opened(transport));
    await flush();
    expect(fake.close).toHaveBeenCalledTimes(1);
  });
});

// N4a Task 9 (decision D1): a seat invites its OWN advisor from the lobby, and
// both seat cards wear a badge for whichever advisors the room says are seated.
describe('the lobby: invite an advisor, and the advisor badge (N4a Task 9)', () => {
  const COMMAND = 'pnpm --silent agent -- --server https://game.test --code ABCDEF --scope assist --ticket-file ~/.roaring-lions/advisor-ticket';

  /** A lobby for `seat`, both seats in. */
  async function lobbyAs(seat: 0 | 1, over: Partial<VersusDeps> = {}) {
    const { fake, transport } = fakeTransport();
    const d = deps({ open: vi.fn().mockResolvedValue(opened(transport, { seat })), ...over });
    const entry = document.createElement('div');
    const leaveEntry = showVersus(entry, d);
    entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    leaveEntry();
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    room(stage, 'ABCDEF', d);
    fake.hooks.onLobby?.(SEATS_TWO, seat, 'tel_marum');
    const cards = () => [...stage.querySelectorAll<HTMLElement>('.rl-versus__seat')];
    return { fake, d, stage, cards };
  }

  it('renders the control in the viewer\'s own seat card only, for either seat', async () => {
    for (const seat of [0, 1] as const) {
      const { cards, stage } = await lobbyAs(seat);
      // Your card first, your friend's across from it (the face-off), whichever seat you hold.
      expect(cards().map((c) => c.dataset.seat)).toEqual(seat === 0 ? ['0', '1'] : ['1', '0']);
      const has = cards().map((c) => c.querySelector('.rl-versus__advisor-invite') !== null);
      expect(has).toEqual([true, false]);
      expect(stage.querySelectorAll('.rl-versus__advisor-invite')).toHaveLength(1);
      document.body.replaceChildren();
    }
  });

  it('offers Advise (the default) and Assist, with a hint for the one chosen', async () => {
    const { stage } = await lobbyAs(0);
    const radios = [...stage.querySelectorAll<HTMLInputElement>('.rl-versus__advisor-scope input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual(['advise', 'assist']);
    expect(radios.map((r) => r.checked)).toEqual([true, false]);
    const hint = stage.querySelector('.rl-versus__advisor-hint')!;
    expect(hint.textContent).toMatch(/^Advise:/);
    radios[1]!.checked = true;
    radios[1]!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(hint.textContent).toMatch(/^Assist:/);
  });

  it('mints a ticket for the chosen scope and shows the ready-to-paste command, the ticket nowhere in it', async () => {
    const { d, stage } = await lobbyAs(0);
    const assist = stage.querySelector<HTMLInputElement>('.rl-versus__advisor-scope input[value="assist"]')!;
    assist.checked = true;
    assist.dispatchEvent(new Event('change', { bubbles: true }));
    expect(stage.querySelector('.rl-versus__advisor-command')).toBeNull();
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!.click();
    await flush();
    expect(d.advisorTicket).toHaveBeenCalledWith('ABCDEF', 'assist');
    const cmd = stage.querySelector('.rl-versus__advisor-command')!;
    expect(cmd.textContent).toBe(COMMAND);
    expect(cmd.textContent).toContain('--ticket-file ');
    expect(cmd.textContent).toContain('pnpm --silent agent');
    // The ticket is on the clipboard path alone: not in the command, a URL, an attribute or any text.
    expect(stage.textContent).not.toContain('ADV-TICKET-SECRET');
    expect(stage.innerHTML).not.toContain('ADV-TICKET-SECRET');
    expect(stage.querySelector('.rl-versus__advisor-note')?.textContent).toBe('Your advisor sees what your side sees. Your friend is told you have one.');
    expect(stage.querySelector('.rl-versus__advisor-file')?.textContent).toContain('~/.roaring-lions/advisor-ticket');
  });

  it('Copy ticket puts the ticket on the clipboard and says so; a refused copy says that', async () => {
    const { d, stage } = await lobbyAs(0);
    expect(stage.querySelector('.rl-versus__advisor-copy')).toBeNull();
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!.click();
    await flush();
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-copy')!.click();
    await flush();
    expect(d.copy).toHaveBeenCalledWith('ADV-TICKET-SECRET');
    expect(stage.querySelector('.rl-versus__advisor-copied')?.textContent).toBe('Ticket copied');
    (d.copy as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-copy')!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__advisor-copied')?.textContent).toMatch(/^Copy failed/);
    expect(stage.textContent).not.toContain('ADV-TICKET-SECRET');
  });

  it('a changed scope retires the ticket and command shown for the old one', async () => {
    const { stage } = await lobbyAs(0);
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__advisor-command')).not.toBeNull();
    const assist = stage.querySelector<HTMLInputElement>('.rl-versus__advisor-scope input[value="assist"]')!;
    assist.checked = true;
    assist.dispatchEvent(new Event('change', { bubbles: true }));
    expect(stage.querySelector('.rl-versus__advisor-command')).toBeNull();
    expect(stage.querySelector('.rl-versus__advisor-copy')).toBeNull();
  });

  it('survives the lobby\'s repaint: a ready toggle does not lose the minted command', async () => {
    const { fake, stage } = await lobbyAs(0);
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!.click();
    await flush();
    fake.hooks.onLobby?.([{ ...SEATS_TWO[0]!, ready: true }, SEATS_TWO[1]!], 0, 'tel_marum');
    expect(stage.querySelector('.rl-versus__advisor-command')?.textContent).toContain('--scope advise');
    expect(stage.querySelectorAll('.rl-versus__advisor-invite')).toHaveLength(1);
  });

  it('a refusal (403) says the advisor failed, shows no command, and lets the player ask again', async () => {
    const advisorTicket = vi.fn().mockRejectedValueOnce(new AdvisorRefused(403)).mockResolvedValue('ADV-TICKET-SECRET');
    const { stage } = await lobbyAs(0, { advisorTicket });
    const mint = stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!;
    mint.click();
    await flush();
    const status = stage.querySelector('.rl-versus__advisor-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('The room refused the advisor ticket. Try again.');
    expect(stage.querySelector('.rl-versus__advisor-command')).toBeNull();
    expect(mint.disabled).toBe(false);
    mint.click();
    await flush();
    expect(status.textContent).toBe('');
    expect(stage.querySelector('.rl-versus__advisor-command')).not.toBeNull();
  });

  it('asks once at a time: a second click while the room is answering does nothing', async () => {
    let resolve!: (t: string) => void;
    const advisorTicket = vi.fn().mockReturnValue(new Promise<string>((r) => { resolve = r; }));
    const { stage } = await lobbyAs(0, { advisorTicket });
    const mint = stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!;
    mint.click();
    mint.click();
    expect(advisorTicket).toHaveBeenCalledTimes(1);
    expect(mint.disabled).toBe(true);
    resolve('ADV-TICKET-SECRET');
    await flush();
    expect(mint.disabled).toBe(false);
  });

  it('the badge on each seat card follows the room\'s advisors, seat by seat', async () => {
    const { fake, cards } = await lobbyAs(0);
    const badges = () => cards().map((c) => c.querySelector('.rl-versus__advisor-badge')?.textContent ?? null);
    expect(badges()).toEqual([null, null]);
    fake.hooks.onAdvisors?.(['advise', null]);
    expect(badges()).toEqual(['Advisor: advise', null]);
    fake.hooks.onAdvisors?.([null, 'assist']);
    expect(badges()).toEqual([null, 'Advisor: assist']);
    fake.hooks.onAdvisors?.(['assist', 'advise']);
    expect(badges()).toEqual(['Advisor: assist', 'Advisor: advise']);
    fake.hooks.onAdvisors?.([null, null]);
    expect(badges()).toEqual([null, null]);
  });

  it('the badge survives a lobby repaint and shows on the friend\'s card too', async () => {
    const { fake, cards } = await lobbyAs(1);
    fake.hooks.onAdvisors?.(['advise', null]);
    fake.hooks.onLobby?.(SEATS_TWO.map((s) => ({ ...s, ready: true })), 1, 'tel_marum');
    const seat0 = cards().find((c) => c.dataset.seat === '0')!;
    expect(seat0.dataset.who).toBe('friend');
    expect(seat0.querySelector('.rl-versus__advisor-badge')?.textContent).toBe('Advisor: advise');
    expect(seat0.querySelector('.rl-versus__advisor-invite')).toBeNull();
  });

  it('every string it draws went through t()', async () => {
    const advisorTicket = vi.fn().mockRejectedValueOnce(new AdvisorRefused(403)).mockResolvedValue('ADV-TICKET-SECRET');
    const { fake, stage } = await lobbyAs(0, { advisorTicket });
    fake.hooks.onAdvisors?.(['advise', 'assist']);
    const mint = stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!;
    mint.click();
    await flush();
    mint.click();
    await flush();
    stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-copy')!.click();
    await flush();
    const assist = stage.querySelector<HTMLInputElement>('.rl-versus__advisor-scope input[value="assist"]')!;
    assist.checked = true;
    assist.dispatchEvent(new Event('change', { bubbles: true }));
    expect(missingKeys()).toEqual([]);
  });
});

describe('members, guests and bots (GH-1075 A3, Task 3.7)', () => {
  const lobbyOf = (seats: SeatState[]) => ({ seats, map: 'tel_marum', factions: ['kdf', 'kdf'] as ['kdf', 'kdf'], kit: 'matched' as const });
  const MEMBER_SEATS: SeatState[] = [
    { seat: 0, callsign: 'Ari', connected: true, ready: false },
    { seat: 1, callsign: 'ignored', connected: true, ready: false, member: { name: 'Ilan', publicId: 'K7Q2M4XA', record: { won: 3, lost: 1, drawn: 0 } } },
  ];
  async function hosted(seats: SeatState[], over: Partial<VersusDeps> = {}) {
    const { fake, transport } = fakeTransport();
    const d = deps({ open: vi.fn().mockResolvedValue(opened(transport, { lobby: lobbyOf(seats) })), ...over });
    const entry = document.createElement('div');
    const leave = showVersus(entry, d);
    entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    leave();
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    room(stage, 'ABCDEF', d);
    return { fake, transport, stage };
  }

  // GH-2249: the lobby's chat blocks a member by the public id its labels name; a guest has none and is muted instead.
  it('the lobby chat offers Block for a member seat, blocks that public id, and hides the member\'s later lines', async () => {
    const blocks = createBlockList(null);
    const { fake, stage } = await hosted(MEMBER_SEATS, { blocks });
    const slot = stage.querySelector<HTMLElement>('.rl-versus__chat')!;
    const block = slot.querySelector<HTMLButtonElement>('.rl-chat__block')!;
    expect(block.hidden).toBe(false);
    expect(block.textContent).toBe('Block Ilan · K7Q2M4XA');
    // The lobby has no Report: a friend room offers none (GH-2911's gate), and a public room has no lobby chat.
    expect(slot.querySelector('.rl-chat__report')).toBeNull();
    fake.hooks.onChat?.(1, 'before');
    block.click();
    expect(blocks.has('K7Q2M4XA')).toBe(true);
    expect(block.textContent).toBe('Unblock Ilan · K7Q2M4XA');
    fake.hooks.onChat?.(1, 'after');
    expect([...slot.querySelectorAll('.rl-chat__line')].map((l) => l.textContent)).toEqual(['Ilan · K7Q2M4XA: before']);
    expect(missingKeys()).toEqual([]);
  });

  it('the lobby chat hides Block for a guest seat (nothing to recognise next room)', async () => {
    const { stage } = await hosted([MEMBER_SEATS[0]!, { seat: 1, callsign: 'Bo', connected: true, ready: false }], { blocks: createBlockList(null) });
    expect(stage.querySelector<HTMLButtonElement>('.rl-versus__chat .rl-chat__block')!.hidden).toBe(true);
  });

  it('the lobby shows members, guests and bots', async () => {
    setCatalogue('en', en);
    const { stage } = await hosted([...MEMBER_SEATS.slice(0, 1), { ...MEMBER_SEATS[1]! }]);
    const card1 = stage.querySelector('.rl-versus__seat[data-seat="1"]')!;
    expect(card1.querySelector('.rl-versus__name')!.textContent).toBe('Ilan · K7Q2M4XA');
    expect(card1.querySelector('.rl-versus__record')!.textContent).toBe('3-1');
    const card0 = stage.querySelector('.rl-versus__seat[data-seat="0"]')!;
    expect(card0.querySelector('.rl-versus__name')!.textContent).toBe('Ari');
    expect(card0.querySelector('.rl-versus__tag')!.textContent).toBe('Guest');
    const bot = await hosted([{ seat: 0, callsign: 'Ari', connected: true, ready: false }, { seat: 1, callsign: 'B', connected: true, ready: false, kind: 'bot' }]);
    expect(bot.stage.querySelector('.rl-versus__seat[data-seat="1"] .rl-versus__tag')!.textContent).toBe('Bot');
  });
  it('relabels the lobby when the word filter arrives: a name that read as the fallback while it loaded reads as typed (finding 5)', async () => {
    setCatalogue('en', en);
    const mod = await import('./chat-filter');
    resetChatFilterGateForTests();
    // The gate's one shared load, held open by the test: the lobby's own `loadChatFilter()` joins it.
    let arrive: (m: typeof mod) => void = () => undefined;
    const held = loadChatFilter(() => new Promise<typeof mod>((r) => { arrive = r; }));
    try {
      const { stage } = await hosted(MEMBER_SEATS);
      const name = (n: 0 | 1) => stage.querySelector(`.rl-versus__seat[data-seat="${n}"] .rl-versus__name`)!.textContent;
      expect([name(0), name(1)]).toEqual(['Lion', 'Lion · K7Q2M4XA']);
      arrive(mod);
      expect(await held).toBe(true);
      await flush();
      // Literal oracle: no onLobby has come since, so only the relabel on arrival can have changed them.
      expect([name(0), name(1)]).toEqual(['Ari', 'Ilan · K7Q2M4XA']);
    } finally {
      arrive(mod);
      await held;
    }
  });
  it('a match that starts while the word filter loads reads the names as typed once it arrives, not the fallback name (CR5)', async () => {
    setCatalogue('en', en);
    const mod = await import('./chat-filter');
    resetChatFilterGateForTests();
    let arrive: (m: typeof mod) => void = () => undefined;
    const held = loadChatFilter(() => new Promise<typeof mod>((r) => { arrive = r; }));
    try {
      const { fake } = await hosted(MEMBER_SEATS);
      const config = { code: 'ABCDEF', map: 'tel_marum', mode: 'versus', seats: [{ callsign: 'Ari' }, { callsign: 'Lion' }] } as unknown as MatchConfig;
      fake.hooks.onStart?.(config);
      const handed = takeHanded('ABCDEF');
      expect([nameFrom(handed?.labels, 0, ''), nameFrom(handed?.labels, 1, '')]).toEqual(['Lion', 'Lion · K7Q2M4XA']);
      arrive(mod);
      expect(await held).toBe(true);
      await flush();
      // Literal oracle: the tuple the battlefield was handed, read as the battlefield reads it (`seatName`), after the start.
      expect([nameFrom(handed?.labels, 0, ''), nameFrom(handed?.labels, 1, '')]).toEqual(['Ari', 'Ilan · K7Q2M4XA']);
    } finally {
      arrive(mod);
      await held;
    }
  });
  it('?pseudo=1 brackets every tag', async () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const { stage } = await hosted(MEMBER_SEATS);
      const tags = [...stage.querySelectorAll('.rl-versus__tag')].map((x) => x.textContent ?? '');
      expect(tags.length).toBe(2);
      for (const tg of tags) expect(tg).toMatch(/^⟦[\s\S]*⟧$/);
    } finally { setCatalogue('en', en); }
  });
  it('a_typed_model_is_text_not_html', async () => {
    setCatalogue('en', en);
    const { stage } = await hosted([{ seat: 0, callsign: 'Ari', connected: true, ready: false }, { seat: 1, callsign: 'B', connected: true, ready: false, kind: 'bot', botModel: { id: 'other', name: '<b>x</b>' } }]);
    expect(stage.querySelector('.rl-versus__model')!.textContent).toBe('<b>x</b>');
    expect(stage.querySelector('.rl-versus__seat b')).toBeNull();
  });
  it('chat_names_use_the_label', async () => {
    setCatalogue('en', en);
    const { fake, stage } = await hosted(MEMBER_SEATS);
    fake.hooks.onChat?.(1, 'hello');
    expect(stage.querySelector('.rl-chat__line')!.textContent).toContain('Ilan · K7Q2M4XA');
  });
  it('labels_reach_the_match', async () => {
    setCatalogue('en', en);
    const { fake, transport } = await hosted(MEMBER_SEATS);
    const config = { code: 'ABCDEF', map: 'tel_marum', mode: 'versus', seats: [{ callsign: 'Ari' }, { callsign: 'Lion' }] } as unknown as MatchConfig;
    fake.hooks.onStart?.(config);
    const handed = takeHanded('ABCDEF');
    expect(handed?.transport).toBe(transport);
    expect(handed?.labels?.[1]?.text).toBe('Ilan · K7Q2M4XA');
    expect(handed?.labels?.[0]?.text).toBe('Ari');
  });
});

// GH-1388: the basic computer opponent, offered in the lobby with no flag and no URL parameter.
describe('the computer seat in the lobby', () => {
  const cpuButton = (stage: ParentNode): HTMLButtonElement | null => stage.querySelector<HTMLButtonElement>('.rl-versus__cpu-start');

  it('is offered when the build can arm one, labelled as a commander, with a note that says only what the commander does', () => {
    const stage = mountPick(deps({ playComputer: vi.fn().mockResolvedValue('OFFLINE') }));
    const b = cpuButton(stage);
    expect(b?.textContent).toBe(en['versus.cpu.start']);
    expect(b?.textContent).toMatch(/commander/i);
    expect(b?.textContent).not.toMatch(/basic/i);
    expect(describedBy(b!)).toBe(en['versus.cpu.note']);
    expect(missingKeys()).toEqual([]);
  });

  it('?pseudo=1: the heading, the note, the button and the failure line are bracketed, so none bypassed t()', async () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const stage = mountPick(deps({ playComputer: vi.fn().mockRejectedValue(new Error('x')) }));
      cpuButton(stage)!.click();
      await flush();
      const shown = [
        stage.querySelector('.rl-versus__cpu .rl-versus__join-lead'),
        stage.querySelector('.rl-versus__cpu-note'),
        cpuButton(stage),
        stage.querySelector('.rl-versus__cpu-msg'),
      ].map((e) => e?.textContent ?? '');
      expect(shown.length).toBe(4);
      for (const text of shown) expect(text, text).toMatch(/^⟦[\s\S]*⟧$/);
    } finally {
      setCatalogue('en', en);
    }
  });

  it('is not drawn when the build cannot arm one', () => {
    expect(cpuButton(mountPick(deps()))).toBeNull();
  });

  it('a click arms the match for the picked map, side and callsign and opens the battlefield on the offline code, with no room opened', async () => {
    const playComputer = vi.fn().mockResolvedValue('OFFLINE');
    const d = deps({ playComputer });
    const stage = mountPick(d);
    cpuButton(stage)!.click();
    await flush();
    expect(playComputer).toHaveBeenCalledTimes(1);
    const arg = playComputer.mock.calls[0]![0] as { map: string; matchup: string; callsign: string };
    expect(arg.matchup).toBe('mirror');
    expect(arg.callsign).toBe('Ari');
    expect(MAPS.some((m) => m.id === arg.map)).toBe(true);
    expect(d.navigated).toEqual([[`/free-play/${arg.map}?net=OFFLINE`, undefined]]);
    expect(d.open).not.toHaveBeenCalled();
  });

  const pickSide = (stage: ParentNode, m: 'mirror' | 'kdf' | 'sarim'): void => {
    const r = stage.querySelector<HTMLInputElement>(`.rl-versus__side-radio[value="${m}"]`)!;
    r.click();
    r.dispatchEvent(new Event('change'));
  };
  const pickMap = (stage: ParentNode, id: string): void => {
    const r = stage.querySelector<HTMLInputElement>(`.rl-versus__map-radio[value="${id}"]`)!;
    r.click();
    r.dispatchEvent(new Event('change'));
  };

  it('GH-1390: an economy pairing keeps the computer seat in annihilation too (the lead\'s ruling of 20 Nov opened the six skirmish-economy cells), on the camp race, and the mirror brings it back', async () => {
    const playComputer = vi.fn().mockResolvedValue('OFFLINE');
    const stage = mountPick(deps({ playComputer }));
    const section = stage.querySelector<HTMLElement>('.rl-versus__cpu')!;
    expect(section.hidden).toBe(false);
    // An economy pairing in annihilation was closed on every ground until the lead ruled (20 Nov) that a guard held at home is not a stall; it is open now, and so is the camp race.
    pickSide(stage, 'kdf');
    for (const id of ['tel_marum', 'wadi_tarfan']) {
      pickMap(stage, id);
      expect(section.hidden, `${id} kdf annihilation`).toBe(false);
    }
    // And the button arms it, on a fresh mount (the first click leaves the button busy).
    const armed = vi.fn().mockResolvedValue('OFFLINE');
    const other = mountPick(deps({ playComputer: armed }));
    pickSide(other, 'kdf');
    pickMap(other, 'tel_marum');
    cpuButton(other)!.click();
    await flush();
    expect(armed, 'tel_marum kdf annihilation').toHaveBeenCalledTimes(1);
    expect(armed.mock.calls[0]![0], 'tel_marum kdf annihilation').toMatchObject({ map: 'tel_marum', matchup: 'kdf' });
    const camp = stage.querySelector<HTMLInputElement>('.rl-versus__win-options input[value="camp"]')!;
    camp.click();
    camp.dispatchEvent(new Event('change'));
    expect(section.hidden, 'wadi_tarfan kdf camp').toBe(false);
    cpuButton(stage)!.click();
    await flush();
    expect(playComputer).toHaveBeenCalledTimes(1);
    expect(playComputer.mock.calls[0]![0]).toMatchObject({ map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' });
    pickSide(stage, 'mirror');
    expect(section.hidden).toBe(false);
  });

  it('GH-1390: a win mode rides to the arming call (the mirror camp race on Wadi Tarfan), and the seat stays on offer there', async () => {
    const playComputer = vi.fn().mockResolvedValue('OFFLINE');
    const stage = mountPick(deps({ playComputer }));
    pickMap(stage, 'wadi_tarfan');
    const camp = stage.querySelector<HTMLInputElement>('.rl-versus__win-options input[value="camp"]')!;
    camp.click();
    camp.dispatchEvent(new Event('change'));
    expect(stage.querySelector<HTMLElement>('.rl-versus__cpu')!.hidden).toBe(false);
    cpuButton(stage)!.click();
    await flush();
    expect(playComputer.mock.calls[0]![0]).toMatchObject({ map: 'wadi_tarfan', matchup: 'mirror', winMode: 'camp' });
  });

  it('a failure to arm says so on its own line, re-enables the button, and navigates nowhere', async () => {
    const d = deps({ playComputer: vi.fn().mockRejectedValue(new Error('chunk')) });
    const stage = mountPick(d);
    cpuButton(stage)!.click();
    await flush();
    expect(stage.querySelector('.rl-versus__cpu-msg')?.textContent).toBe(en['versus.cpu.failed']);
    expect(cpuButton(stage)!.disabled).toBe(false);
    expect(d.navigated).toEqual([]);
  });

  it('the screen left while the match arms: nothing is opened, and the armed match is dropped (the disposer contract)', async () => {
    let release: (v: string) => void = () => {};
    const discardComputer = vi.fn();
    const d = deps({ playComputer: vi.fn(() => new Promise<string>((r) => { release = r; })), discardComputer });
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    const leave = showVersus(stage, d);
    cpuButton(stage)!.click();
    leave();
    release('OFFLINE');
    await flush();
    expect(discardComputer).toHaveBeenCalledTimes(1);
    expect(d.navigated).toEqual([]);
  });

  it('a second click while it arms is ignored', async () => {
    const playComputer = vi.fn(() => new Promise<string>(() => {}));
    const stage = mountPick(deps({ playComputer }));
    const b = cpuButton(stage)!;
    b.click();
    b.click();
    expect(playComputer).toHaveBeenCalledTimes(1);
    expect(b.disabled).toBe(true);
  });
});

// Versus field works (the lead's ruling, 18 Nov 2026): the host's switch, offered for an annihilation KDF-v-KDF room only.
describe('field works: the host\'s switch and the room\'s line', () => {
  const worksRow = (stage: ParentNode) => stage.querySelector<HTMLElement>('.rl-versus__works')!;
  const worksSwitch = (stage: ParentNode) => worksRow(stage).querySelector<HTMLButtonElement>('[role="switch"]')!;
  const winRadios = (stage: ParentNode) => [...stage.querySelectorAll<HTMLInputElement>('.rl-versus__win input.rl-versus__side-radio')];
  const created = async (stage: HTMLElement, open: ReturnType<typeof vi.fn>): Promise<RoomRequest> => {
    stage.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
    await flush();
    room(document.createElement('div'), 'ABCDEF', deps());
    return (open.mock.calls[0] as [RoomRequest])[0];
  };
  const mount = () => {
    const { transport } = fakeTransport();
    const open = vi.fn().mockResolvedValue(opened(transport));
    return { open, stage: mountPick(deps({ open })) };
  };

  it('off by default, shown for the mirror in annihilation, and a create with it on asks for it', async () => {
    const { open, stage } = mount();
    expect(worksRow(stage).hidden).toBe(false);
    expect(worksSwitch(stage).getAttribute('aria-checked')).toBe('false');
    expect(worksSwitch(stage).textContent).toBe('Field works');
    worksSwitch(stage).click();
    expect(worksSwitch(stage).getAttribute('aria-checked')).toBe('true');
    expect(describedBy(worksSwitch(stage))).toContain('1000 logistics');
    expect(await created(stage, open)).toMatchObject({ kind: 'create', matchup: 'mirror', fieldWorks: true });
  });

  it('hidden, and switched off, for KDF against Sarim or a win mode; a create from there says nothing of it', async () => {
    const { open, stage } = mount();
    worksSwitch(stage).click();
    pick(sideRadio(stage, 'kdf'));
    expect(worksRow(stage).hidden).toBe(true);
    pick(sideRadio(stage, 'mirror'));
    expect(worksRow(stage).hidden).toBe(false);
    expect(worksSwitch(stage).getAttribute('aria-checked')).toBe('false');
    worksSwitch(stage).click();
    const points = winRadios(stage).find((r) => r.value === 'points');
    if (points !== undefined) {
      pick(points);
      expect(worksRow(stage).hidden).toBe(true);
    }
    pick(sideRadio(stage, 'kdf'));
    expect('fieldWorks' in (await created(stage, open))).toBe(false);
  });

  it('the room screen names it to both seats when on, and says nothing when off', async () => {
    for (const on of [true, false]) {
      const { transport } = fakeTransport();
      const open = vi.fn().mockResolvedValue(opened(transport, { seat: 1, lobby: { seats: SEATS_TWO, map: 'tel_marum', factions: ['kdf', 'kdf'], kit: 'matched', ...(on ? { fieldWorks: true as const } : {}) } }));
      const stage = document.createElement('div');
      room(stage, 'ABCDEF', deps({ open }));
      stage.querySelector<HTMLButtonElement>('.rl-versus__join')!.click();
      await flush();
      const line = stage.querySelector<HTMLElement>('.rl-versus__room-works');
      expect(line?.hidden, String(on)).toBe(!on);
      if (on) expect(line?.querySelector('.rl-versus__kit-name')?.textContent).toBe('On: 1000 logistics each, no income');
    }
  });

  it('?pseudo=1: the switch, its hint and the room line are bracketed', () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const stage = mountPick(deps());
      for (const text of [worksSwitch(stage).textContent!, worksRow(stage).querySelector('.rl-versus__kit-hint')!.textContent!]) expect(text, text).toMatch(/^⟦[\s\S]*⟧$/);
      expect(missingKeys()).toEqual([]);
    } finally {
      setCatalogue('en', en);
    }
  });
});

describe('GH-2250: Find an opponent on /versus, and the public face-off', () => {
  const entry = async (queueOpen: VersusDeps['queueOpen']) => {
    const stage = document.createElement('div');
    mounted.push(showVersus(stage, deps(queueOpen === undefined ? {} : { queueOpen })));
    await flush();
    return stage.querySelector<HTMLAnchorElement>('.rl-versus__public-entry');
  };
  it('is drawn, linking to /versus/public, only when the queue is open', async () => {
    expect((await entry(async () => true))?.getAttribute('href')).toBe('/versus/public');
    expect((await entry(async () => true))?.textContent).toBe('Find an opponent');
  });
  it('is absent when the queue is closed, when the read fails, and with accounts off (no reader at all)', async () => {
    expect(await entry(async () => false)).toBeNull();
    expect(await entry(() => Promise.reject(new Error('offline')))).toBeNull();
    expect(await entry(undefined)).toBeNull();
  });

  /** The queue said `matched`: the room opens with its ticket and the lobby mounts as the router would. */
  async function publicRoom() {
    const { fake, transport } = fakeTransport();
    const d = deps({ open: vi.fn().mockResolvedValue(opened(transport, { seat: 1, public: true, lobby: { seats: [SEATS_TWO[1]!], map: 'wadi_tarfan', factions: ['kdf', 'sarim'], kit: 'matched' } })) });
    await openPublicRoom({ code: 'ABCDEF', seat: 1, ticket: 'queue-ticket' }, d, new AbortController().signal);
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    room(stage, 'ABCDEF', d);
    return { fake, d, stage };
  }
  it('opens the room with the queue\'s seat and ticket (no request of its own) and parks it for the lobby', async () => {
    const { d } = await publicRoom();
    expect(d.open).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.open).mock.calls[0]![0]).toEqual({ kind: 'ticket', code: 'ABCDEF', seat: 1, ticket: 'queue-ticket' });
    expect(d.navigated).toEqual([['/versus/ABCDEF', undefined]]);
  });
  it('the lobby is read-only: no code to share, no Ready, no advisor, no chat; the map is shown', async () => {
    const { stage } = await publicRoom();
    expect(stage.querySelector('.rl-versus__code')).toBeNull();
    expect(stage.querySelector('.rl-versus__copy')).toBeNull();
    expect(stage.querySelector<HTMLButtonElement>('.rl-versus__ready')?.hidden).toBe(true);
    expect(stage.querySelector('.rl-versus__advisor-invite')).toBeNull();
    expect(stage.querySelector('.rl-versus__chat')).toBeNull();
    expect(stage.querySelector('.rl-versus__mapcard')).not.toBeNull();
    expect(stage.querySelector('.rl-versus__title')?.textContent).toBe('Public match');
    expect(stage.querySelector('.rl-versus__seat[data-who="friend"] .rl-versus__fcard-who')?.textContent).toBe('Your opponent');
    expect(stage.querySelector('.rl-versus__status')?.textContent).toBe('The match starts a few seconds after both players are in.');
  });
  // GH-2948: the battlefield's chat offers no text input in a public room, so the hand-over says which kind of room it was.
  it('the hand-over to the battlefield says the room is public, and a friend room\'s says nothing', async () => {
    const config = { code: 'ABCDEF', map: 'wadi_tarfan', mode: 'versus', seats: [{ callsign: 'Ari' }, { callsign: 'Bo' }] } as unknown as MatchConfig;
    const { fake } = await publicRoom();
    fake.hooks.onStart?.(config);
    expect(takeHanded('ABCDEF')?.publicRoom).toBe(true);
    const friend = await hostedRoom();
    friend.fake.hooks.onStart?.(config);
    const handed = takeHanded('ABCDEF');
    expect(handed?.config).toBe(config);
    expect(handed?.publicRoom).toBeUndefined();
  });
  it('a face-off that ends expired says the opponent did not arrive, and offers the search again', async () => {
    const { fake, stage } = await publicRoom();
    fake.hooks.onEnded?.('expired');
    expect(stage.querySelector('.rl-versus__status')?.textContent).toBe('Your opponent did not arrive.');
    const again = stage.querySelector<HTMLAnchorElement>('.rl-versus__public-again');
    expect(again?.hidden).toBe(false);
    expect(again?.getAttribute('href')).toBe('/versus/public');
  });
  it('a room opened after the queue screen was left is closed, never parked', async () => {
    const { fake, transport } = fakeTransport();
    const d = deps({ open: vi.fn().mockResolvedValue(opened(transport)) });
    const gone = new AbortController();
    const p = openPublicRoom({ code: 'ABCDEF', seat: 0, ticket: 't' }, d, gone.signal);
    gone.abort();
    await p;
    expect(fake.close).toHaveBeenCalledTimes(1);
    expect(d.navigated).toEqual([]);
    // Nothing was parked: a lobby for that code finds no room and asks to join instead.
    const stage = document.createElement('div');
    room(stage, 'ABCDEF', d);
    expect(stage.querySelector('.rl-versus__seat')).toBeNull();
    expect(stage.querySelector('.rl-versus__prompt')).not.toBeNull();
  });
});

describe('GH-2250: a reload in the public face-off draws the public face-off again', () => {
  const LOBBY = { t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'Ari', connected: true, ready: false }, { seat: 1, callsign: 'Bo', connected: true, ready: false }], you: 1, map: 'wadi_tarfan', factions: ['kdf', 'sarim'] };
  const socket = () => ({
    sent: [] as string[],
    send(d: string) { this.sent.push(d); },
    close() {},
    onopen: null as null | ((e: unknown) => void),
    onmessage: null as null | ((e: { data: unknown }) => void),
    onclose: null,
  });
  it('the seat is stored as public, and the lobby reached with nothing parked rejoins it read-only, with no Join prompt', async () => {
    // One tab's sessionStorage, shared by the open and the reload, exactly as the browser keeps it.
    const data = new Map<string, string>();
    const session = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const sockets: ReturnType<typeof socket>[] = [];
    const noFetch = (() => Promise.reject(new Error('no request'))) as unknown as typeof fetch;
    const real = (req: RoomRequest, signal?: AbortSignal) =>
      openRoom(req, 'b', { fetch: noFetch, origin: 'http://x', openSocket: () => { const s = socket(); sockets.push(s); return s; }, store: null, session, ...(signal ? { signal } : {}) });
    const answer = async (i: number) => {
      await flush();
      sockets[i]!.onopen?.({});
      sockets[i]!.onmessage?.({ data: JSON.stringify(LOBBY) });
    };
    // The queue's matched: the room is opened by its ticket.
    const first = real({ kind: 'ticket', code: 'ABCDEF', seat: 1, ticket: 'queue-ticket' });
    await answer(0);
    (await first).transport.detach();
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'queue-ticket', seat: 1, public: true });
    // The reload: a fresh page, nothing parked, the same tab's storage.
    const d = deps({ open: vi.fn(real), publicSeat: (code) => loadSeat(session, code)?.public === true });
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    room(stage, 'ABCDEF', d);
    expect(stage.querySelector('.rl-versus__prompt')).toBeNull();
    await answer(1);
    await flush();
    expect(vi.mocked(d.open).mock.calls[0]![0]).toEqual({ kind: 'join', code: 'ABCDEF', callsign: '' });
    expect(stage.querySelector('.rl-versus__title')?.textContent).toBe('Public match');
    expect(stage.querySelector('.rl-versus__code')).toBeNull();
    expect(stage.querySelector<HTMLButtonElement>('.rl-versus__ready')?.hidden).toBe(true);
    expect(stage.querySelector('.rl-versus__chat')).toBeNull();
    expect(stage.querySelector('.rl-versus__advisor-invite')).toBeNull();
    expect(stage.querySelector('.rl-versus__status')?.textContent).toBe('The match starts a few seconds after both players are in.');
  });
  it('a public seat the room no longer takes says so, and offers the search again', async () => {
    const d = deps({ open: vi.fn(() => Promise.reject(new RoomRefused('failed', 'room refused: bad_ticket', true))), publicSeat: () => true });
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    room(stage, 'ABCDEF', d);
    const again = stage.querySelector<HTMLAnchorElement>('.rl-versus__public-again');
    expect(again?.hidden).toBe(true);
    await flush();
    expect(again?.hidden).toBe(false);
    expect(again?.getAttribute('href')).toBe('/versus/public');
    expect(stage.querySelector('.rl-versus__msg')?.getAttribute('data-tone')).toBe('bad');
  });

  it('a friend room keeps its title, Play with a friend', async () => {
    const friend = await hostedRoom();
    expect(friend.stage.querySelector('.rl-versus__title')?.textContent).toBe('Play with a friend');
  });
});

describe('the doctrine cards in the room (GH-3305, GH-1383 slice 4)', () => {
  type Setup = { open?: boolean; factions?: ['kdf' | 'sarim', 'kdf' | 'sarim']; winMode?: 'points'; public?: boolean; seats?: SeatState[] };
  const lobbyOf = (o: Setup) => ({ seats: o.seats ?? SEATS_TWO, map: 'tel_marum', factions: o.factions ?? (['kdf', 'sarim'] as ['kdf', 'sarim']), kit: 'matched' as const, ...(o.winMode ? { winMode: o.winMode } : {}) });
  async function lobby(o: Setup = {}) {
    const { fake, transport } = fakeTransport();
    const d = deps({ open: vi.fn().mockResolvedValue(opened(transport, { lobby: lobbyOf(o), ...(o.public ? { public: true } : {}) })), ...(o.open === false ? {} : { doctrinesOpen: true }) });
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    if (o.public) await openPublicRoom({ code: 'ABCDEF', seat: 0, ticket: 'T' }, d, new AbortController().signal);
    else {
      const entry = document.createElement('div');
      const leaveEntry = showVersus(entry, d);
      entry.querySelector<HTMLButtonElement>('.rl-versus__open')!.click();
      await flush();
      leaveEntry();
    }
    room(stage, 'ABCDEF', d);
    /** The room says these seats, as it does after every change. */
    const says = (seats: SeatState[]) => fake.hooks.onLobby!(seats, 0, 'tel_marum', lobbyOf(o).factions, 'matched', o.winMode);
    const ready = () => stage.querySelector<HTMLButtonElement>('.rl-versus__ready')!;
    const cards = () => stage.querySelector<HTMLElement>('.rl-doctrine');
    const why = () => stage.querySelector<HTMLElement>('.rl-versus__ready-why');
    const pickCard = (id: string) => stage.querySelector<HTMLElement>(`.rl-doctrine__card[data-doctrine="${id}"]`)!.click();
    return { fake, stage, says, ready, cards, why, pickCard };
  }
  const withPick = (mine?: string, theirs?: string, theirKind?: 'bot'): SeatState[] => [
    { ...SEATS_TWO[0]!, ...(mine ? { doctrine: mine } : {}) },
    { ...SEATS_TWO[1]!, ...(theirs ? { doctrine: theirs } : {}), ...(theirKind ? { kind: theirKind } : {}) },
  ];

  it('stand below the face-off and above Ready in a KDF against Sarim room, for your own faction', async () => {
    const { stage, cards } = await lobby();
    expect([...stage.querySelectorAll('.rl-doctrine__card')].map((c) => (c as HTMLElement).dataset.doctrine)).toEqual(['kdf_armour', 'kdf_airmobile', 'kdf_urban']);
    const faceoff = stage.querySelector('.rl-versus__faceoff')!;
    const lower = stage.querySelector('.rl-versus__room-lower')!;
    expect(faceoff.nextElementSibling).toBe(cards());
    expect(cards()!.nextElementSibling!.nextElementSibling).toBe(lower);
  });

  it('put Ready and its reason in a row right after the cards, so Tab goes from the cards to Ready', async () => {
    const { fake, stage, cards, ready, why } = await lobby();
    const row = cards()!.nextElementSibling!;
    expect(row.className).toBe('rl-versus__ready-row');
    expect([...row.children]).toEqual([ready(), why(), stage.querySelector('.rl-versus__status')]);
    fake.hooks.onEnded?.('expired');
    expect(row.querySelector('.rl-versus__status')!.textContent).toBe('The room has closed');
    expect(stage.querySelector('.rl-versus')!.getAttribute('data-doctrine')).toBe('1');
  });

  it('move the advisor invite out of the side panel, below the cards, while the lobby is open', async () => {
    const { fake, stage, says } = await lobby();
    const invite = () => stage.querySelector('.rl-versus__advisor-invite');
    expect(invite()!.parentElement!.className).toBe('rl-versus__room-side');
    says(withPick('kdf_armour'));
    expect(stage.querySelectorAll('.rl-versus__advisor-invite')).toHaveLength(1);
    expect(invite()!.parentElement!.className).toBe('rl-versus__room-side');
    fake.hooks.onEnded?.('expired');
    expect(invite()).toBeNull();
  });

  it('keep the focus on the moved invite while the room repaints', async () => {
    const { stage, says } = await lobby();
    const mint = stage.querySelector<HTMLButtonElement>('.rl-versus__advisor-mint')!;
    mint.focus();
    expect(document.activeElement).toBe(mint);
    says(withPick(undefined, 'sarim_raid'));
    expect(document.activeElement).toBe(mint);
  });

  it('a room with no cards keeps its panels, its invite and Ready where they are', async () => {
    const { stage, ready } = await lobby({ open: false });
    expect(stage.querySelector('.rl-versus__ready-row')).toBeNull();
    expect(stage.querySelector('.rl-versus')!.hasAttribute('data-doctrine')).toBe(false);
    expect(stage.querySelector('.rl-versus__advisor-invite')!.parentElement!.dataset.seat).toBe('0');
    expect(ready().parentElement!.className).toBe('rl-versus__room-side');
  });

  it('Ready waits for a pick, says why, and stays reachable', async () => {
    const { fake, ready, why, says, pickCard, stage } = await lobby();
    expect(ready().getAttribute('aria-disabled')).toBe('true');
    expect(ready().disabled).toBe(false);
    expect(why()!.hidden).toBe(false);
    expect(why()!.textContent).toBe('Pick a doctrine to get ready.');
    expect(ready().getAttribute('aria-describedby')).toBe(why()!.id);
    ready().click();
    expect(fake.ready).not.toHaveBeenCalled();
    pickCard('kdf_airmobile');
    expect(fake.doctrine).toHaveBeenCalledWith('kdf_airmobile');
    says(withPick('kdf_airmobile'));
    expect(ready().hasAttribute('aria-disabled')).toBe(false);
    expect(ready().hasAttribute('aria-describedby')).toBe(false);
    expect(why()!.hidden).toBe(true);
    await new Promise((r) => setTimeout(r, ANNOUNCE_AFTER_MOUNT_MS + 20));
    expect(stage.querySelector('.rl-versus__live')!.textContent).toBe('Airmobile, Picked');
    ready().click();
    expect(fake.ready).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the room expires', (h: ReturnType<typeof fakeTransport>['fake']['hooks']) => h.onEnded?.('expired')],
    ['the builds do not match', (h: ReturnType<typeof fakeTransport>['fake']['hooks']) => h.onError?.('build_mismatch')],
  ])('stops asking for a pick once %s', async (_name, end) => {
    const { fake, why } = await lobby();
    expect(why()!.hidden).toBe(false);
    end(fake.hooks);
    expect(why()!.hidden).toBe(true);
  });

  it('a pick can change until you are Ready, and not after', async () => {
    const { fake, ready, says, pickCard } = await lobby();
    says(withPick('kdf_armour'));
    pickCard('kdf_urban');
    expect(fake.doctrine).toHaveBeenLastCalledWith('kdf_urban');
    says(withPick('kdf_urban'));
    ready().click();
    fake.doctrine.mockClear();
    pickCard('kdf_armour');
    expect(fake.doctrine).not.toHaveBeenCalled();
  });

  it("says a friend has picked, never what; says the computer picks when the match starts", async () => {
    const { says, stage } = await lobby();
    const other = () => stage.querySelector('.rl-doctrine__other')!.textContent;
    expect(other()).toContain("Bo's doctrine");
    expect(other()).toContain('Still choosing…');
    says(withPick(undefined, 'sarim_raid'));
    expect(other()).toContain('Picked');
    expect(other()).not.toContain('Raid');
    says(withPick(undefined, 'sarim_raid', 'bot'));
    expect(other()).toContain("Computer's doctrine");
    expect(other()).toContain('The computer picks when the match starts.');
    expect(other()).not.toContain('Raid');
  });

  it.each([
    ['the switch is off', { open: false }],
    ['both seats are KDF', { factions: ['kdf', 'kdf'] as ['kdf', 'kdf'] }],
    ['the room plays a win mode', { winMode: 'points' as const }],
    ['the room is public', { public: true }],
  ])('%s: no cards, and Ready as it always was', async (_name, setup) => {
    const { cards, ready, why } = await lobby(setup);
    expect(cards()).toBeNull();
    expect(why()).toBeNull();
    expect(ready().hasAttribute('aria-disabled')).toBe(false);
  });

  // "In every other room the page is unchanged to the byte": the same room with the switch on and off.
  it.each([
    ['a KDF mirror', { factions: ['kdf', 'kdf'] as ['kdf', 'kdf'] }],
    ['a win-mode room', { winMode: 'points' as const }],
  ])('%s is the same page to the byte with the switch on', async (_name, setup) => {
    const strip = (html: string) => html.replace(/rl-[a-z-]*-\d+/g, 'ID');
    const off = strip((await lobby({ ...setup, open: false })).stage.innerHTML);
    for (const leave of mounted.splice(0)) leave();
    document.body.replaceChildren();
    const on = strip((await lobby(setup)).stage.innerHTML);
    expect(on).toBe(off);
  });
});
