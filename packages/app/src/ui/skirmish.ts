// packages/app/src/ui/skirmish.ts
/**
 * The Skirmish screen (GH-2058, Multiplayer B1): pick a versus map and a side from the main menu and play the computer commander, on
 * this device, with no room. It arms the same offline match the lobby's computer seat does (`deps.playComputer`, `net/offline-match.ts`)
 * and opens it the same way; no sim, commander or rule is touched. What a map offers is `skirmish-model.ts`.
 */
import { t } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { routes } from '../shell/links';
import { callsignOrDefault, type Matchup, type WinMode } from '@lions/net';
import { footBack, screenFoot } from './foot';
import { panel } from './panel';
import { factionName } from './versus-faction';
import { skirmishMaps } from './skirmish-model';

export interface SkirmishDeps {
  /** The versus map list (`versusMaps()`), the same source the lobby draws. */
  maps: readonly { id: string; label: string }[];
  /** Arms an offline match and resolves to the `?net=` value that opens it (`VersusDeps.playComputer`). */
  playComputer(req: { map: string; matchup: Matchup; winMode?: WinMode; callsign: string }): Promise<string>;
  /** Drops a match that armed after this screen was left. */
  discardComputer?(): void;
  /** The callsign the player last used, or ''. */
  callsign(): string;
  navigate(href: string): void;
  back: string;
}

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

  const buttons: HTMLButtonElement[] = [];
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
        deps.playComputer({ map: m.id, matchup: o.matchup, callsign: callsignOrDefault(deps.callsign()) }).then(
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
  return () => {
    disposed = true;
  };
}
