// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import worldJson from '../../../../data/campaign/world.json';
import countriesJson from '../../../../data/campaign/countries.json';
import commanderJson from '../../../../data/campaign/commander.json';
import type { LedgerData, MissionJson } from '@lions/sim';
import { missions } from '@lions/data/content';
import { parseCommander, parseCountries, parseWorld, type CommanderData } from '../campaign';
import { gatedWorldJson, ledgerBeforeNaharin } from '../gated-town.fixture';
import { ledgerLine, worldMap } from './worldmap';
import { t } from '../i18n/t';
import { showCampaign, showMenu } from './menu';

const world = parseWorld(worldJson);
const countries = parseCountries(countriesJson);
const ALL_BS = world.regions[0]!.towns[0]!.missions;
// The Marj's full roster across all three towns (Beit Sahwan, Khan Rafid,
// Deir Amun) -- used wherever a test needs region-wide completion or a
// region-wide mission count rather than one town's.
const ALL_MARJ = world.regions[0]!.towns.flatMap((t) => t.missions);

const render = (
  ledger: LedgerData,
  commander?: CommanderData,
  missionOf?: (id: string) => { objectives: readonly { type: string; primary: boolean }[]; name?: string } | undefined
): HTMLElement =>
  worldMap({ base: '/', world, countries, ledger, href: (id) => `/mission/${id}`, commander, missionOf });

const statusOf = (el: HTMLElement, region: string): string | null =>
  el.querySelector(`#region-${region}`)?.getAttribute('data-status') ?? null;

describe('worldMap', () => {
  // The end of the war (campaign-close.ts): the flat board has no click line,
  // so it carries the line itself -- once nothing is left to open, never before.
  it('says the war is over once every mission is done, and not a mission sooner', () => {
    const all = world.regions.flatMap((r) => r.towns.flatMap((tw) => tw.missions));
    const line = (el: HTMLElement): string | null => el.querySelector('.rl-world__say')?.textContent ?? null;
    expect(line(render({ 'campaign.completed_missions': [...all] }))).toBe(t('world.complete'));
    expect(line(render({ 'campaign.completed_missions': all.slice(0, -1) }))).toBeNull();
    expect(line(render({}))).toBeNull();
  });

  it('marks each region with its derived status', () => {
    const el = render({});
    expect(statusOf(el, 'marj')).toBe('live');
    expect(statusOf(el, 'sur')).toBe('locked');
  });

  it('flattens a region once every one of its missions is done', () => {
    // The Marj is three towns now (Beit Sahwan, Khan Rafid, Deir Amun), so
    // completing it needs all eleven of their missions, not just Beit
    // Sahwan's five.
    const el = render({ 'campaign.completed_missions': [...ALL_MARJ] });
    expect(statusOf(el, 'marj')).toBe('complete');
  });

  it('opens the next region when its gate is met', () => {
    // Moved with the Marj's completion (design.md C3 / O-KR1): Sur opens
    // once Deir Amun III is cleared, not Beit Sahwan IV.
    const el = render({ 'campaign.completed_missions': ['bir_tarsha_5_subterranean'] });
    expect(statusOf(el, 'sur')).toBe('live');
  });

  // #117 defect 2. The glow listeners were attached to every non-home country
  // regardless of whether the <a class="country-hit"> wrapper was ever built,
  // so a locked country lit up under the cursor and then did nothing when
  // clicked. Hover feedback is the affordance that says "this is a control",
  // and handing it to inert ground is what made a player ask why they could
  // not open a mission that was never there.
  const hoverSetsGlow = (el: HTMLElement, region: string): boolean => {
    const g = el.querySelector(`#region-${region}`) as SVGGElement;
    g.dispatchEvent(new Event('mouseenter'));
    return g.getAttribute('data-hover') === '1';
  };

  it('glows a country you can actually open', () => {
    expect(hoverSetsGlow(render({}), 'marj')).toBe(true);
  });

  it('does not glow a locked country -- there is nothing behind the cursor', () => {
    expect(hoverSetsGlow(render({}), 'sur')).toBe(false);
  });

  it('places one town marker per town, positioned from the data', () => {
    const el = render({});
    const towns = el.querySelectorAll('[data-town]');
    const total = world.regions.reduce((n, r) => n + r.towns.length, 0);
    expect(towns).toHaveLength(total);
    const bs = el.querySelector('[data-town="beit_sahwan"]') as HTMLElement;
    expect(bs.style.left).not.toBe('');
  });

  it('links a live town to its next mission', () => {
    const el = render({});
    const link = el.querySelector('[data-town="beit_sahwan"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(`/mission/${ALL_BS[0]}`);
  });

  it('links a town to its next unfinished mission after one is cleared', () => {
    const el = render({ 'campaign.completed_missions': [ALL_BS[0]!] });
    const link = el.querySelector('[data-town="beit_sahwan"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(`/mission/${ALL_BS[1]}`);
  });

  it('offers no link for a town with nothing left to play', () => {
    const el = render({ 'campaign.completed_missions': [...ALL_BS] });
    expect(el.querySelector('[data-town="beit_sahwan"] a')).toBe(null);
  });

  it('offers no link for a town with nothing authored yet', () => {
    expect(render({}).querySelector('[data-town="tel_marum"] a')).toBe(null);
  });

  it('marks a finished town done, not the region status, so it is struck through', () => {
    const el = render({ 'campaign.completed_missions': [...ALL_BS] });
    const marker = el.querySelector('[data-town="beit_sahwan"]') as HTMLElement;
    expect(marker.dataset.status).toBe('done');
  });

  it('marks a town with nothing authored empty, not live -- it must not read as finished', () => {
    // Every real town in world.json now carries missions -- Khan Rafid and
    // Deir Amun landed theirs -- so this needs a synthetic world with an
    // unauthored town standing in for the case, rather than a real one.
    // marj is a live region (fresh ledger); stamping an empty town with the
    // region's 'live' status is the bug this guards: CSS struck through
    // every non-link townname that wasn't 'locked', so an unauthored town
    // read as complete.
    const marjWithEmptyTown = {
      ...world,
      regions: [
        { ...world.regions[0]!, towns: [...world.regions[0]!.towns, { id: 'empty_town', name: 'Empty Town', at: [500, 500] as [number, number], missions: [] }] },
        ...world.regions.slice(1),
      ],
    };
    const el = worldMap({ base: '/', world: marjWithEmptyTown, countries, ledger: {}, href: (id) => `/mission/${id}` });
    const marker = el.querySelector('[data-town="empty_town"]') as HTMLElement;
    expect(marker.dataset.status).toBe('empty');
  });

  it('leaves a mid-progress town at the region status, not done', () => {
    const el = render({ 'campaign.completed_missions': [ALL_BS[0]!] });
    const marker = el.querySelector('[data-town="beit_sahwan"]') as HTMLElement;
    expect(marker.dataset.status).toBe('live');
    expect(marker.dataset.status).not.toBe('done');
  });

  it('says why a locked region is locked, naming the mission rather than its id', () => {
    const missionOf = (id: string): { objectives: readonly { type: string; primary: boolean }[]; name?: string } | undefined =>
      id === 'bir_tarsha_5_subterranean' ? { objectives: [], name: 'Bir Tarsha V — Under the Fence' } : undefined;
    const panel = render({}, undefined, missionOf).querySelector('[data-region-card="sur"]') as HTMLElement;
    expect(panel.querySelector('.rl-world__cardprogress')?.textContent).toBe('Clear Bir Tarsha V — Under the Fence first');
    expect(panel.textContent).not.toContain('bir_tarsha_5_subterranean');
  });

  it('falls back to a neutral sentence when the catalogue has no name for the gating mission', () => {
    const panel = render({}).querySelector('[data-region-card="sur"]') as HTMLElement;
    expect(panel.querySelector('.rl-world__cardprogress')?.textContent).toBe('Clear an earlier mission first');
  });

  it('shows each region doctrine and mission count', () => {
    const card = render({}).querySelector('[data-region-card="marj"]') as HTMLElement;
    expect(card.textContent).toContain('tunnels');
    expect(card.textContent).toContain(`0 / ${ALL_MARJ.length}`);
  });

  it('shows the campaign Conduct rating when there is one', () => {
    expect(render({ 'roe.mission_ratings': { a: 82 } }).textContent).toContain('Conduct 82');
  });

  it('names the worst-rated mission, so a low rating is explainable', () => {
    const el = render(
      { 'roe.mission_ratings': { beit_sahwan_1_recon: 20, beit_sahwan_2_foothold: 60 } },
      undefined,
      (id) => (id === 'beit_sahwan_1_recon' ? { objectives: [], name: 'First Eyes' } : undefined)
    );
    const line = el.querySelector('.rl-world__ledger')?.textContent ?? '';
    expect(line).toContain('worst First Eyes (20)');
    expect(line).not.toContain('beit_sahwan_1_recon');
    expect(line).toContain('40'); // the mean of 20 and 60, computed here not in the sim
  });

  it('locks every country that has no region authored for it', () => {
    const el = render({});
    for (const c of countries) {
      if (c.home || world.regions.some((r) => r.id === c.id)) continue;
      expect(statusOf(el, c.id), c.id).toBe('locked');
    }
  });

  it('gives the homeland no overlay at all — Kedem carries no campaign state', () => {
    expect(render({}).querySelector('#region-kedem')).toBe(null);
  });

  it('flies the brigade flag over a completed country, anchored to it', () => {
    const el = render({ 'campaign.completed_missions': [...ALL_MARJ] });
    const flag = el.querySelector('#region-marj .country-flag');
    expect(flag).not.toBe(null);
    expect(flag?.getAttribute('href')).toBe('/campaign/flag_brigade.png');
    // And none on a merely live or locked country.
    expect(el.querySelector('#region-sur .country-flag')).toBe(null);
  });

  it('draws a veil polygon for every non-home country, so states have a surface', () => {
    const el = render({});
    for (const c of countries) {
      if (c.home) continue;
      expect(el.querySelector(`#region-${c.id} .country-fill`), c.id).not.toBe(null);
    }
  });

  it('makes a live country itself the link to its next mission', () => {
    const hit = render({}).querySelector('#region-marj a.country-hit');
    expect(hit).not.toBe(null);
    expect(hit?.getAttribute('href')).toBe(`/mission/${ALL_BS[0]}`);
  });

  it('gives a locked country no link — its ground is not playable', () => {
    const el = render({});
    expect(el.querySelector('#region-sur a.country-hit')).toBe(null);
    expect(el.querySelector('#region-amar a.country-hit')).toBe(null);
  });

  it('glows the border from anywhere inside the country, not only its labels', () => {
    const el = render({});
    const g = el.querySelector('#region-marj') as SVGGElement;
    g.dispatchEvent(new Event('mouseenter'));
    expect(g.getAttribute('data-hover')).toBe('1');
    g.dispatchEvent(new Event('mouseleave'));
    expect(g.getAttribute('data-hover')).toBe(null);
  });

  // This used to compare `window.localStorage.length` before and after -- and
  // this vitest jsdom configuration supplies a bare `{}`, so both sides were
  // `undefined` and the spec could not fail (CLAUDE.md, "The campaign
  // board"). It installs a real Map-backed storage now and counts writes.
  it('does not write to localStorage — the map is a view, not a save', () => {
    const box = new Map<string, string>();
    let writes = 0;
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => box.get(k) ?? null,
        setItem: (k: string, v: string) => {
          writes++;
          box.set(k, v);
        },
        removeItem: (k: string) => {
          writes++;
          box.delete(k);
        },
        clear: () => {
          writes++;
          box.clear();
        },
        get length() {
          return box.size;
        },
      },
    });
    try {
      render({});
      expect(writes).toBe(0);
      expect(window.localStorage.length).toBe(0);
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
    }
  });
});

describe('showMenu', () => {
  const mount = (done: boolean): HTMLElement => {
    const stage = document.createElement('div');
    showMenu(stage, {
      base: '/',
      version: 'test',
      world,
      tutorial: { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done },
    });
    return stage;
  };

  it('is a landing, not the map: Campaign leads to the map page', () => {
    const stage = mount(false);
    expect(stage.querySelector('.rl-world')).toBe(null);
    const campaign = stage.querySelector('a[data-kind="secondary"]') as HTMLAnchorElement;
    expect(campaign.getAttribute('href')).toBe('/campaign');
    // The tutorial teaches the mouse, not the war, so it sits beside Campaign.
    const tut = stage.querySelector('[data-kind="tutorial"]') as HTMLAnchorElement;
    expect(tut.getAttribute('href')).toBe('/mission/beit_sahwan_0_tutorial');
  });

  it('drops the tutorial entry once it has been done', () => {
    expect(mount(true).querySelector('[data-kind="tutorial"]')).toBe(null);
  });
});

describe('showCampaign', () => {
  it('mounts the world map with a way back to the menu', () => {
    const stage = document.createElement('div');
    showCampaign(stage, { base: '/', world, countries, ledger: {} });
    expect(stage.querySelector('.rl-world')).not.toBe(null);
    expect(stage.querySelector('[data-town="beit_sahwan"]')).not.toBe(null);
    const back = stage.querySelector('[data-kind="back"]') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/');
  });

  // PA-20: the status line was the last thing in the scrolling region and sat
  // half behind the footer's Main Menu button on a window short enough to
  // scroll. It is the footer's own row now: outside the scroll region, before
  // the button. Falsified by hand: deleting the `nav.appendChild(status)` line
  // in `showCampaign` leaves it inside `.rl-world__scroll` and turns this red.
  it('keeps the status line in the footer, above the way back and outside the scrolling region (PA-20)', () => {
    const stage = document.createElement('div');
    showCampaign(stage, { base: '/', world, countries, ledger: {} });
    // One status line, not two: this jsdom has no WebGL2, so the 3D board built
    // one, fell back, and the flat board built its own into the same footer.
    expect(stage.querySelectorAll('.rl-world__ledger')).toHaveLength(1);
    const nav = stage.querySelector('.rl-menu__nav')!;
    const line = nav.querySelector('.rl-world__ledger');
    expect(line?.textContent).toBe('campaign: fresh start');
    expect(stage.querySelector('.rl-world__scroll .rl-world__ledger')).toBeNull();
    const kids = [...nav.children];
    expect(kids.indexOf(nav.querySelector('.rl-world__ledgerwrap')!)).toBeLessThan(kids.indexOf(nav.querySelector('.rl-foot')!));
  });
});

// PA-20: the board's one primary call to action. Falsified by hand: removing
// the `if (next !== null)` guard in `showCampaign` turns the hidden-state test
// red; pointing the href at `routes.campaign()` turns the target test red.
describe('showCampaign: the next-operation button (PA-20)', () => {
  const mount = (ledger: LedgerData): HTMLElement => {
    const stage = document.createElement('div');
    showCampaign(stage, {
      base: '/',
      world,
      countries,
      ledger,
      missionOf: (id) => (missions as Record<string, MissionJson | undefined>)[id],
    });
    return stage;
  };
  const primary = (stage: HTMLElement): HTMLAnchorElement | null =>
    stage.querySelector<HTMLAnchorElement>('.rl-menu__nav .rl-foot [data-kind="primary"]');

  it('starts the next open mission, named on the button, through the mission route', () => {
    const ledger = { 'campaign.completed_missions': [ALL_BS[0]!] };
    const btn = primary(mount(ledger));
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('href')).toBe(`/mission/${ALL_BS[1]}`);
    expect(btn?.textContent).toBe(`Next: ${(missions as Record<string, MissionJson>)[ALL_BS[1]!]!.name}`);
    expect(btn?.dataset.cue).toBe('confirm');
  });

  // GH-498: the one footer row -- the way back first, on the start edge, and
  // the next mission at the far edge. Falsified by hand: appending the next
  // button to `foot.start` in `showCampaign` turns this red.
  it('sits in the footer row after the way back, at the far edge, and is the only primary on the screen', () => {
    const stage = mount({});
    const foot = stage.querySelector('.rl-menu__nav > .rl-foot')!;
    const back = foot.querySelector('[data-kind="back"]')!;
    expect(back.parentElement?.classList.contains('rl-foot__start')).toBe(true);
    expect(primary(stage)?.parentElement?.classList.contains('rl-foot__end')).toBe(true);
    expect(back.compareDocumentPosition(primary(stage)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stage.querySelectorAll('[data-kind="primary"]')).toHaveLength(1);
  });

  it('is absent when nothing is open: the campaign is complete', () => {
    const all = world.regions.flatMap((r) => r.towns).flatMap((t) => t.missions);
    expect(primary(mount({ 'campaign.completed_missions': all }))).toBeNull();
  });
});

// The footer's "worst <mission> (<conduct>)" read the mission's raw id
// ("worst beit_sahwan_2_foothold (88)"). It names the mission by its display
// name now, through the same `missionOf` the gate sentences use, and drops the
// clause rather than print an id it cannot name.
describe('the ledger line names the worst mission, not its id', () => {
  const results = {
    'roe.mission_ratings': { [ALL_BS[0]!]: 88, [ALL_BS[1]!]: 61 },
  } as unknown as LedgerData;
  const named = (id: string): { objectives: []; name?: string } | undefined =>
    id === ALL_BS[1] ? { objectives: [], name: 'The Foothold' } : undefined;

  it('shows the display name', () => {
    const text = ledgerLine(results, world, (id) => named(id)?.name).textContent ?? '';
    expect(text).toContain('worst The Foothold (61)');
    expect(text).not.toContain(ALL_BS[1]!);
  });

  it('drops the clause, never prints an id, when the mission has no name', () => {
    const text = ledgerLine(results, world, () => undefined).textContent ?? '';
    expect(text).not.toContain('worst');
    expect(text).not.toContain(ALL_BS[1]!);
  });

  it('is wired through both boards: the flat board takes the name from missionOf', () => {
    const el = worldMap({ base: '/', world, countries, ledger: results, href: (id) => `/mission/${id}`, missionOf: named });
    expect(el.querySelector('.rl-world__ledger, .rl-world__ledgerwrap')?.textContent).toContain('worst The Foothold (61)');
  });
});

describe("the board's motivation surfaces", () => {
  it('shows each town\'s stars beside its progress', () => {
    const first = ALL_BS[0]!;
    const el = render({ 'campaign.mission_results': { [first]: { stars: 2, roe: 90, ticks: 1, lost: 0 } } });
    const pin = el.querySelector('[data-town="beit_sahwan"]')!;
    expect(pin.textContent).toContain(`2/${ALL_BS.length * 3}★`);
  });

  it('shows a villain card per front, at large until the front is done', () => {
    const el = render({}, parseCommander(commanderJson), () => undefined);
    const card = el.querySelector('[data-villain="marj"]')!;
    expect(card.textContent).toContain('Nadir Sahim');
    expect(card.getAttribute('data-state')).toBe('at_large');
    expect(card.textContent).toContain('The digger.');
  });

  // The villain's `ends_at` pointer is what makes the card read the RIGHT
  // mission's primaries (see campaign.ts's villainState doc and its own
  // "is what the shipped data says" spec) -- this is that same fact read
  // through the rendered card rather than the bare function, with the real
  // catalogue lookup instead of a stub.
  it('reads the shipped villain state through the card -- Sahim taken at the shaft head', () => {
    const missionOf = (id: string) => (missions as Record<string, MissionJson | undefined>)[id];
    const el = render(
      { 'campaign.completed_missions': ['beit_sahwan_4_subterranean'] },
      parseCommander(commanderJson),
      missionOf
    );
    const card = el.querySelector('[data-villain="marj"]')!;
    expect(card.getAttribute('data-state')).toBe('captured');
    expect(card.textContent).toContain('Taken at the shaft head');
  });

  it('keeps the account of the taken under the cards', () => {
    const el = render({ 'civ.hostages_recovered': { beit_sahwan_4_subterranean: 2 } });
    expect(el.querySelector('.rl-world__taken')?.textContent).toBe('30 still out.'); // Was '22 still out.' (24 taken, 2 back) before Mina Sahil's eight; was 'Seventeen still out.' (19 taken, 2 back): Bir Tarsha's five make 24
  });
});

// GH-912 G1: a town's own gate, on the flat board.
describe('a town-level gate on the flat board (GH-912 G1)', () => {
  const gated = parseWorld(gatedWorldJson());
  const whIII = 'Wadi Halam III \u2014 The Cattle Track';
  const named = (id: string) => (id === 'wadi_halam_3_counterraid' ? { objectives: [], name: whIII } : undefined);

  it('T7 locks the gated marker with the sentence as its title and no link; the open town keeps its link', () => {
    const el = worldMap({
      base: '/',
      world: gated,
      countries,
      ledger: ledgerBeforeNaharin(),
      href: (id) => `/mission/${id}`,
      missionOf: named,
    });
    const eq = el.querySelector('[data-town="ein_qasab"]') as HTMLElement;
    expect(eq.getAttribute('data-status')).toBe('locked');
    expect(eq.title).toBe(`Clear ${whIII} first`);
    expect(eq.title).not.toContain('wadi_halam_3_counterraid');
    expect(eq.querySelector('a')).toBeNull();
    const wh = el.querySelector('[data-town="wadi_halam"] a') as HTMLAnchorElement;
    expect(wh.getAttribute('href')).toBe('/mission/wadi_halam_1_fords');
  });
});
