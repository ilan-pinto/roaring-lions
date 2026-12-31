// packages/app/src/ui/skirmish.ts
/**
 * The Skirmish screen (GH-2058, Multiplayer B1): pick a versus map and a side from the main menu and play the computer commander, on
 * this device, with no room. It arms the same offline match the lobby's computer seat does (`deps.playComputer`, `net/offline-match.ts`)
 * and opens it the same way; no sim, commander or rule is touched. What a map offers is `skirmish-model.ts`.
 *
 * GH-2749, the lead's pick of 18 Dec (mock A plus mock B's banner): a setup screen read in one order. On the left, (1) the ground, a
 * grid of map cards, each its own ground painted from its JSON (`mapPreviewCanvas`, Free Play's painter, with relief), its size and
 * the sides it plays. On the right, one panel: the chosen ground large, the face-off ("You: KDF against Computer: Sarim"), (2) the side,
 * three cards with each side's flavour in a line, (3) the computer's level, a segmented control whose line follows it, (4) the
 * Store specials the player owns, a tick list that follows the side (GH-3350, `skirmish-specials.ts`), and one Start.
 * Every choice is a native radio group, so a screen reader names it and arrows walk it; in the map grid Up and Down move a row, and
 * Enter on any choice starts. A closed choice is greyed and says why, in words, on a line of its own.
 */
import { t, hasKey } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { routes } from '../shell/links';
import { callsignOrDefault, COMPUTER_LEVELS, type ComputerLevel, type Faction, type Matchup, type WinMode } from '@lions/net';
import type { MapJson } from '@lions/data';
import { footBack, screenFoot } from './foot';
import { panel } from './panel';
import { factionArt, factionBlurb, matchupLabel } from './versus-faction';
import { skirmishMaps, type SkirmishMap } from './skirmish-model';
import { mapPreviewCanvas } from './menu';
import { specialsPicker } from './skirmish-specials';

export interface SkirmishDeps {
  /** The versus map list (`versusMaps()`), the same source the lobby draws. */
  maps: readonly { id: string; label: string }[];
  /** GH-2749: each listed map's JSON, for its picture and size. A map missing here is a card by its name alone, and still plays. */
  previews?: Readonly<Record<string, MapJson>>;
  /** Arms an offline match and resolves to the `?net=` value that opens it (`VersusDeps.playComputer`). */
  playComputer(req: { map: string; matchup: Matchup; winMode?: WinMode; callsign: string; level?: ComputerLevel; specials?: readonly string[] }): Promise<string>;
  /** Drops a match that armed after this screen was left. */
  discardComputer?(): void;
  /** GH-3350: the unit ids the player's account owns, for the tick list of Store specials. Absent: owns none. */
  ownedUnits?(): Iterable<string>;
  /** The callsign the player last used, or ''. */
  callsign(): string;
  navigate(href: string): void;
  back: string;
  /** GH-2250: a map and the side the player plays, preselected (`routes.skirmish({ map, side })`, from Find an opponent). */
  pick?: SkirmishPick | null;
}

export interface SkirmishPick {
  map: string;
  side: Faction;
}

/** The preselection `routes.skirmish` writes (`?map=<id>&side=kdf|sarim`), read back: a map not in `maps` or any other side is none. */
export function skirmishPick(query: URLSearchParams, maps: readonly { id: string }[]): SkirmishPick | null {
  const map = query.get('map');
  const side = query.get('side');
  if (map === null || !maps.some((m) => m.id === map)) return null;
  return side === 'kdf' || side === 'sarim' ? { map, side } : null;
}

/** The faction the player commands under a pairing: the mirror is KDF against KDF. */
const playerFaction = (m: Matchup): Faction => (m === 'mirror' ? 'kdf' : m);
/** The faction the computer commands under a pairing. */
const computerFaction = (m: Matchup): Faction => (m === 'kdf' ? 'sarim' : 'kdf');

/** The level a skirmish starts at (GH-2202): the middle one. The picker is always on one of the three, so a request always carries a level. */
export const DEFAULT_SKIRMISH_LEVEL: ComputerLevel = 'medium';
/** The map grid's columns where the browser cannot say (`theme.css`'s `.rl-skirmish__maps`, four across). */
const MAP_COLUMNS = 4;

const sideBlurb = (m: Matchup): string => (m === 'mirror' ? t('skirmish.setup.mirror.blurb') : factionBlurb(m));
/** The grid's column count from its computed `grid-template-columns` (one track a column); `fallback` where there is none
 *  (jsdom, or a browser that has not laid it out). */
export function gridColumns(tracks: string, fallback = MAP_COLUMNS): number {
  const s = tracks.trim();
  return s === '' || s === 'none' ? fallback : s.split(/\s+/).length;
}
/** A short list in the catalogue's own separator (`skirmish.setup.list`), so a locale can change it. */
const joinList = (items: readonly string[]): string => items.reduce((a, b) => (a === '' ? b : t('skirmish.setup.list', { a, b })), '');
const sizeOf = (json: MapJson | undefined): string => (json === undefined ? '' : t('skirmish.setup.size', { w: json.width, h: json.height }));

/** One choice: a real radio, hidden visually, inside the label that IS the card. */
function choice(group: string, value: string, className: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement('label');
  label.className = className;
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = group;
  input.value = value;
  input.className = 'rl-sr-only';
  label.appendChild(input);
  return { label, input };
}

/** A numbered step: a fieldset whose legend is the step's name. */
function step(n: number, text: string, className: string): HTMLFieldSetElement {
  const set = document.createElement('fieldset');
  set.className = `rl-skirmish__step ${className}`;
  const legend = document.createElement('legend');
  legend.className = 'rl-skirmish__legend';
  const num = document.createElement('span');
  num.className = 'rl-skirmish__step-n';
  num.setAttribute('aria-hidden', 'true');
  num.textContent = String(n);
  legend.append(num, document.createTextNode(text));
  set.appendChild(legend);
  return set;
}

export function showSkirmish(stage: HTMLElement, deps: SkirmishDeps): Disposer {
  let disposed = false;
  let busy = false;
  const previews = deps.previews ?? {};
  const jsonOf = (id: string): MapJson | undefined => (Object.hasOwn(previews, id) ? previews[id] : undefined);
  const maps = skirmishMaps(deps.maps);
  const pick = deps.pick ?? null;
  let map: SkirmishMap = maps.find((m) => m.id === pick?.map) ?? maps[0];
  /** The pairing that plays the picked side on `map`, open; else KDF's, else the first open one, else the first (then nothing starts). */
  const sideFor = (m: SkirmishMap, side: Faction): Matchup => {
    const open = m.options.filter((o) => o.open);
    return (open.find((o) => playerFaction(o.matchup) === side) ?? open[0] ?? m.options[0]).matchup;
  };
  let matchup: Matchup = sideFor(map, pick?.side ?? 'kdf');
  /** The pairing the player last ASKED for (a side card, or the pick): a new ground plays it where it is open, else the side it
   *  commands, so a detour through a mirror-only ground does not forget Sarim, nor a move between faction grounds the mirror. */
  let wanted: Matchup = pick?.side ?? 'kdf';
  let level: ComputerLevel = DEFAULT_SKIRMISH_LEVEL;

  const wrap = document.createElement('div');
  wrap.className = 'rl-menu rl-menu--skirmish';
  const p = panel({ rank: 'inspect', title: t('skirmish.title') });
  wrap.appendChild(p.el);
  const lead = document.createElement('p');
  lead.className = 'rl-dim rl-skirmish__lead';
  lead.textContent = t('skirmish.lead');
  // GH-2362 (the lead's ruling of 15 Dec 2026): owned Store specials join the KDF camp menu here, and in no room. Copy: the lead, 22 Dec.
  const specials = document.createElement('p');
  specials.className = 'rl-dim rl-skirmish__specials';
  specials.textContent = t('skirmish.specials');
  const grid = document.createElement('div');
  grid.className = 'rl-skirmish__grid';
  p.body.append(lead, specials, grid);

  // --- (1) the ground ----------------------------------------------------------------------------------------------------------
  const mapSet = step(1, t('skirmish.setup.step.map'), 'rl-skirmish__mapset');
  const mapList = document.createElement('div');
  mapList.className = 'rl-skirmish__maps';
  mapSet.appendChild(mapList);
  const mapInputs: HTMLInputElement[] = [];
  for (const m of maps) {
    const { label, input } = choice('rl-skirmish-map', m.id, 'rl-skirmish__map');
    label.dataset.map = m.id;
    input.checked = m.id === map.id;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      // A new ground keeps the pairing the player asked for where it is open, else the side it commands (KDF on a
      // mirror-only ground is its mirror).
      map = m;
      matchup = m.options.some((o) => o.open && o.matchup === wanted) ? wanted : sideFor(m, playerFaction(wanted));
      sync();
    });
    const json = jsonOf(m.id);
    const pic = json === undefined ? null : mapPreviewCanvas(json, { relief: true });
    if (pic) {
      pic.className = 'rl-skirmish__mappic';
      label.appendChild(pic);
    }
    const text = document.createElement('span');
    text.className = 'rl-skirmish__maptext';
    const name = document.createElement('span');
    name.className = 'rl-skirmish__mapname';
    name.textContent = m.label;
    text.appendChild(name);
    const size = sizeOf(json);
    if (size !== '') {
      const el = document.createElement('span');
      el.className = 'rl-skirmish__mapmeta';
      el.textContent = size;
      text.appendChild(el);
    }
    const sides = document.createElement('span');
    sides.className = 'rl-skirmish__mapmeta';
    sides.textContent = joinList(m.options.map((o) => matchupLabel(o.matchup)));
    text.appendChild(sides);
    label.appendChild(text);
    mapList.appendChild(label);
    mapInputs.push(input);
  }
  // Up and Down move a row in the grid (a native radio group walks it as a line, so Down would only be "next").
  mapList.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const at = mapInputs.findIndex((i) => i === document.activeElement);
    if (at < 0) return;
    const cols = gridColumns(getComputedStyle(mapList).gridTemplateColumns);
    const to = at + (e.key === 'ArrowDown' ? cols : -cols);
    e.preventDefault();
    const next = mapInputs[to];
    if (next === undefined) return;
    next.checked = true;
    next.focus();
    next.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // --- the right panel: the chosen ground, the face-off ------------------------------------------------------------------------
  const rail = document.createElement('div');
  rail.className = 'rl-skirmish__rail';
  const hero = document.createElement('section');
  hero.className = 'rl-skirmish__hero';
  const heroPic = document.createElement('div');
  heroPic.className = 'rl-skirmish__heropic';
  const heroText = document.createElement('div');
  heroText.className = 'rl-skirmish__herotext';
  const heroName = document.createElement('h3');
  heroName.className = 'rl-skirmish__heroname';
  const heroDesc = document.createElement('p');
  heroDesc.className = 'rl-skirmish__herodesc';
  const heroFacts = document.createElement('p');
  heroFacts.className = 'rl-skirmish__herofacts';
  heroText.append(heroName, heroDesc, heroFacts);
  hero.append(heroPic, heroText);
  const faceoff = document.createElement('div');
  faceoff.className = 'rl-skirmish__faceoff';
  const seat = (who: string, f: Faction, flip: boolean): HTMLElement => {
    const el = document.createElement('div');
    el.className = 'rl-skirmish__seat';
    el.dataset.faction = f;
    const cap = document.createElement('span');
    cap.className = 'rl-skirmish__seatcap';
    cap.textContent = t('skirmish.setup.seat', { who, side: matchupLabel(f) });
    el.append(factionArt(f, flip ? 'rl-skirmish__flip' : ''), cap);
    return el;
  };

  // --- (2) the side ------------------------------------------------------------------------------------------------------------
  const sideSet = step(2, t('skirmish.setup.step.side'), 'rl-skirmish__sideset');
  const sideRow = document.createElement('div');
  sideRow.className = 'rl-skirmish__sides';
  const why = document.createElement('p');
  why.className = 'rl-skirmish__why';
  why.id = 'rl-skirmish-why';
  sideSet.append(sideRow, why);

  // --- (3) the computer's level --------------------------------------------------------------------------------------------------
  const levelSet = step(3, t('skirmish.level.legend'), 'rl-skirmish__levels');
  const seg = document.createElement('div');
  seg.className = 'rl-skirmish__seg';
  const levelBlurbEl = document.createElement('p');
  levelBlurbEl.className = 'rl-skirmish__level-blurb';
  levelBlurbEl.id = 'rl-skirmish-level-blurb';
  levelSet.append(seg, levelBlurbEl);
  for (const l of COMPUTER_LEVELS) {
    const { label, input } = choice('rl-skirmish-level', l, 'rl-skirmish__level');
    input.checked = l === level;
    input.dataset.level = l;
    input.setAttribute('aria-describedby', levelBlurbEl.id);
    input.addEventListener('change', () => {
      if (!input.checked) return;
      level = l;
      sync();
    });
    const text = document.createElement('span');
    text.textContent = t(`versus.cpu.level.${l}.label`);
    label.appendChild(text);
    seg.appendChild(label);
  }

  // --- (4) the Store specials the player fields (GH-3350) -----------------------------------------------------------------------
  // Every match this screen starts is won by annihilation, so the goal is always null here.
  const fieldSet = step(4, t('skirmish.field.legend'), 'rl-skirmish__fieldset');
  const field = specialsPicker(deps.ownedUnits?.() ?? []);
  fieldSet.appendChild(field.el);

  // --- Start -------------------------------------------------------------------------------------------------------------------
  const go = document.createElement('div');
  go.className = 'rl-skirmish__go';
  const summary = document.createElement('p');
  summary.className = 'rl-skirmish__summary';
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'rl-btn rl-menu__item rl-skirmish__start';
  start.dataset.kind = 'primary';
  start.textContent = t('skirmish.setup.start');
  const msg = document.createElement('p');
  msg.className = 'rl-skirmish__msg';
  msg.setAttribute('role', 'status');
  go.append(summary, start, msg);

  rail.append(hero, faceoff, sideSet, levelSet, fieldSet, go);
  grid.append(mapSet, rail);

  const openNow = (): boolean => map.options.some((o) => o.open && o.matchup === matchup);

  function syncSides(): void {
    sideRow.replaceChildren();
    const closed: string[] = [];
    for (const o of map.options) {
      const { label, input } = choice('rl-skirmish-side', o.matchup, 'rl-skirmish__side');
      label.dataset.matchup = o.matchup;
      input.checked = o.matchup === matchup;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        matchup = o.matchup;
        wanted = o.matchup;
        sync();
      });
      const art = document.createElement('span');
      art.className = 'rl-skirmish__sideart';
      art.appendChild(factionArt(playerFaction(o.matchup)));
      if (o.matchup === 'mirror') art.appendChild(factionArt('kdf', 'rl-skirmish__flip'));
      const name = document.createElement('span');
      name.className = 'rl-skirmish__sidename';
      name.textContent = matchupLabel(o.matchup);
      const blurb = document.createElement('span');
      blurb.className = 'rl-skirmish__sideblurb';
      blurb.textContent = sideBlurb(o.matchup);
      label.append(art, name, blurb);
      if (!o.open) {
        input.disabled = true;
        label.dataset.closed = '1';
        input.setAttribute('aria-describedby', why.id);
        closed.push(matchupLabel(o.matchup));
      }
      sideRow.appendChild(label);
    }
    why.textContent = closed.length === 0 ? '' : t('skirmish.setup.closed', { side: joinList(closed) });
    why.hidden = closed.length === 0;
  }

  let shownMap: string | null = null;
  function sync(): void {
    if (shownMap !== map.id) {
      shownMap = map.id;
      const json = jsonOf(map.id);
      const pic = json === undefined ? null : mapPreviewCanvas(json, { relief: true });
      heroPic.replaceChildren();
      if (pic) {
        pic.className = 'rl-skirmish__heroimg';
        heroPic.appendChild(pic);
      }
      heroName.textContent = map.label;
      const key = `freePlay.map.${map.id}`;
      heroDesc.textContent = hasKey(key) ? t(key) : '';
      heroDesc.hidden = heroDesc.textContent === '';
      heroFacts.textContent = joinList([sizeOf(json), t('skirmish.setup.mode', { mode: t('versus.win.annihilation') })].filter((s) => s !== ''));
      // Rebuilt only for a new ground: a side or level change keeps these nodes, so the radio the keyboard is on keeps its focus.
      syncSides();
    }
    faceoff.replaceChildren(
      seat(t('skirmish.setup.you'), playerFaction(matchup), false),
      Object.assign(document.createElement('span'), { className: 'rl-skirmish__vs', textContent: t('skirmish.setup.vs') }),
      seat(t('skirmish.setup.computer'), computerFaction(matchup), true),
    );
    levelBlurbEl.textContent = t(`versus.cpu.level.${level}.blurb`);
    field.show(matchup, null);
    summary.textContent = t('skirmish.setup.summary', { map: map.label, side: matchupLabel(matchup), level: t(`versus.cpu.level.${level}.label`) });
    start.disabled = busy || !openNow();
    // While a match arms, nothing on the screen may change: the request already carries the choices it was started with.
    for (const set of [mapSet, sideSet, levelSet, fieldSet]) set.disabled = busy;
  }

  function begin(): void {
    if (busy || disposed || !openNow()) return;
    busy = true;
    sync();
    msg.textContent = '';
    const id = map.id;
    deps.playComputer({ map: id, matchup, callsign: callsignOrDefault(deps.callsign()), level, specials: field.fielded() }).then(
      (net) => {
        if (disposed) { deps.discardComputer?.(); return; }
        deps.navigate(`${routes.sandbox(id)}?net=${encodeURIComponent(net)}`);
      },
      () => {
        if (disposed) return;
        busy = false;
        sync();
        msg.textContent = t('skirmish.failed');
      },
    );
  }
  start.addEventListener('click', begin);
  // Enter on any choice starts: the setup is one form, and its one action is Start.
  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'radio') return;
    e.preventDefault();
    begin();
  });

  sync();

  const foot = screenFoot();
  foot.start.appendChild(footBack(t('skirmish.back'), deps.back));
  wrap.appendChild(foot.el);
  stage.appendChild(wrap);
  // A preselection is where the keyboard lands: one key starts the match the player asked for.
  // Only when the screen holds what was asked: a Sarim pick on a mirror-only ground lands on the mirror, which nobody asked for.
  if (pick !== null && openNow() && playerFaction(matchup) === pick.side && map.id === pick.map) start.focus({ preventScroll: true });
  return () => {
    disposed = true;
    // GH-2521: its own root and nothing else; on the router's stale path the stage already holds the winner's screen.
    wrap.remove();
  };
}
