// packages/app/src/ui/skirmish.ts
/**
 * The Skirmish screen (GH-2058, Multiplayer B1): pick a versus map and a side from the main menu and play the computer commander, on
 * this device, with no room. It arms the same offline match the lobby's computer seat does (`deps.playComputer`, `net/offline-match.ts`)
 * and opens it the same way; no sim, commander or rule is touched. What a map offers is `skirmish-model.ts`.
 */
import { t } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { routes } from '../shell/links';
import { callsignOrDefault, COMPUTER_LEVELS, type ComputerLevel, type Faction, type Matchup, type WinMode } from '@lions/net';
import { COMPUTER_FACTIONS, computerLevelOf } from '@lions/data';
import { footBack, screenFoot } from './foot';
import { panel } from './panel';
import { factionName } from './versus-faction';
import { skirmishMaps } from './skirmish-model';

export interface SkirmishDeps {
  /** The versus map list (`versusMaps()`), the same source the lobby draws. */
  maps: readonly { id: string; label: string }[];
  /** Arms an offline match and resolves to the `?net=` value that opens it (`VersusDeps.playComputer`). */
  playComputer(req: { map: string; matchup: Matchup; winMode?: WinMode; callsign: string; level?: ComputerLevel }): Promise<string>;
  /** Drops a match that armed after this screen was left. */
  discardComputer?(): void;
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

/** The level a skirmish starts at (GH-2202): the middle one. The picker is always on one of the three, so a request always carries a level. */
export const DEFAULT_SKIRMISH_LEVEL: ComputerLevel = 'medium';
const levelLabel = (l: ComputerLevel): string => t(`versus.cpu.level.${l}.label`);
/** GH-2732: a level's handicap in words, one line per side the computer can play, each from the data's `blurb_keys` for that side.
 *  The two placed forces share no unit, so one sentence cannot say what each leaves at home; and the level is picked here BEFORE the
 *  map and side (a side button starts the match), so the screen states both, each led by the side's name. */
const levelBlurbs = (l: ComputerLevel): HTMLElement[] =>
  COMPUTER_FACTIONS.map((f) => {
    const p = document.createElement('p');
    p.dataset.side = f;
    p.textContent = t('skirmish.level.as', { side: factionName(f), blurb: t(computerLevelOf(l).blurb_keys[f]) });
    return p;
  });

const sideLabel = (m: Matchup): string => (m === 'mirror' ? t('skirmish.side.mirror') : t('skirmish.side.play', { side: factionName(m) }));

export function showSkirmish(stage: HTMLElement, deps: SkirmishDeps): Disposer {
  let disposed = false;
  let busy = false;
  const wrap = document.createElement('div');
  wrap.className = 'rl-menu rl-menu--skirmish';
  const p = panel({ rank: 'inspect', title: t('skirmish.title') });
  wrap.appendChild(p.el);

  const lead = document.createElement('p');
  lead.className = 'rl-dim';
  lead.textContent = t('skirmish.lead');
  const msg = document.createElement('p');
  msg.className = 'rl-skirmish__msg';
  msg.setAttribute('role', 'status');
  p.body.append(lead, msg);

  // GH-2202 (Multiplayer B2b): the computer's level, one of three, chosen before the map and side. A radio group, so a keyboard walks it.
  let level: ComputerLevel = DEFAULT_SKIRMISH_LEVEL;
  const levelSet = document.createElement('fieldset');
  levelSet.className = 'rl-skirmish__levels';
  const levelLegend = document.createElement('legend');
  levelLegend.textContent = t('skirmish.level.legend');
  const levelBlurbEl = document.createElement('div');
  levelBlurbEl.className = 'rl-dim rl-skirmish__level-blurb';
  levelBlurbEl.id = 'rl-skirmish-level-blurb';
  levelBlurbEl.replaceChildren(...levelBlurbs(level));
  levelSet.appendChild(levelLegend);
  for (const l of COMPUTER_LEVELS) {
    const lab = document.createElement('label');
    lab.className = 'rl-skirmish__level';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'rl-skirmish-level';
    radio.value = l;
    radio.checked = l === level;
    radio.dataset.level = l;
    radio.setAttribute('aria-describedby', levelBlurbEl.id);
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      level = l;
      levelBlurbEl.replaceChildren(...levelBlurbs(l));
    });
    const text = document.createElement('span');
    text.textContent = levelLabel(l);
    lab.append(radio, text);
    levelSet.appendChild(lab);
  }
  levelSet.appendChild(levelBlurbEl);
  p.body.appendChild(levelSet);

  const buttons: HTMLButtonElement[] = [];
  /** The preselected button (GH-2250): the first OPEN pairing on the picked map in which the player commands the picked side. */
  let picked: HTMLButtonElement | null = null;
  const list = document.createElement('ul');
  list.className = 'rl-skirmish__maps';
  for (const m of skirmishMaps(deps.maps)) {
    const li = document.createElement('li');
    li.className = 'rl-skirmish__map';
    li.dataset.map = m.id;
    const name = document.createElement('h3');
    name.textContent = m.label;
    const row = document.createElement('div');
    row.className = 'rl-skirmish__sides';
    for (const o of m.options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rl-btn';
      b.dataset.matchup = o.matchup;
      b.textContent = sideLabel(o.matchup);
      if (!o.open) {
        b.disabled = true;
        b.title = t('skirmish.closed');
      }
      b.addEventListener('click', () => {
        if (busy || disposed || !o.open) return;
        busy = true;
        for (const x of buttons) x.disabled = true;
        msg.textContent = '';
        deps.playComputer({ map: m.id, matchup: o.matchup, callsign: callsignOrDefault(deps.callsign()), level }).then(
          (net) => {
            if (disposed) { deps.discardComputer?.(); return; }
            deps.navigate(`${routes.sandbox(m.id)}?net=${encodeURIComponent(net)}`);
          },
          () => {
            if (disposed) return;
            busy = false;
            for (const x of buttons) x.disabled = x.dataset.closed === '1';
            msg.textContent = t('skirmish.failed');
          },
        );
      });
      if (!o.open) b.dataset.closed = '1';
      if (picked === null && o.open && deps.pick?.map === m.id && playerFaction(o.matchup) === deps.pick.side) {
        picked = b;
        b.dataset.picked = '1';
        li.dataset.picked = '1';
      }
      buttons.push(b);
      row.appendChild(b);
    }
    li.append(name, row);
    list.appendChild(li);
  }
  p.body.appendChild(list);

  const foot = screenFoot();
  foot.start.appendChild(footBack(t('skirmish.back'), deps.back));
  wrap.appendChild(foot.el);
  stage.appendChild(wrap);
  // The preselection is where the keyboard lands: one key starts the match the player asked for.
  picked?.focus({ preventScroll: true });
  return () => {
    disposed = true;
    // GH-2521: its own root and nothing else; on the router's stale path the stage already holds the winner's screen.
    wrap.remove();
  };
}
