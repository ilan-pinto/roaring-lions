// packages/app/src/ui/demo-gate.ts
/**
 * The browser demo's "this is in the full game" screen (GH-2047, premium P0e).
 *
 * The free web build plays the tutorial and Beit Sahwan only (`shell/demo-cut.ts`'s `WEB_DEMO_MISSIONS`). A route outside
 * that, reached by a deep link, an old bookmark, a stale save or a board link, used to leave the player on the campaign
 * board with no word said. This screen is what mounts in its place: it says why, offers the way back, and offers the full
 * game when a destination exists.
 *
 * THE FULL-GAME DESTINATION is one constant (`FULL_GAME_URL`), null until the store page exists (the lead's call, with the
 * copy: every string here is HOLD FOR LEAD). While it is null the screen draws no link at all, never a dead one.
 *
 * The desktop build never mounts it: `main.ts` passes it to `gateDemoRoutes` only when `webDemoActive()`.
 */
import { t } from '../i18n/t';
import { footBack, footLink, screenFoot } from './foot';
import { panel } from './panel';
import type { Disposer } from '../shell/router';

/** Where "Get the full game" goes. Null until the store page exists (D6, the lead's call); no link is drawn while it is null. */
export const FULL_GAME_URL: string | null = null;

export type DemoGateKind = 'mission' | 'free-play';

export interface DemoGateDeps {
  kind: DemoGateKind;
  /** The mission's display name, for kind 'mission' (the id when the manifest has none). */
  missionName?: string;
  /** Where the back link goes: the campaign board (`routes.campaign()`). */
  back: string;
  /** Overridable for a test; the shipped value is `FULL_GAME_URL`. */
  fullGameUrl?: string | null;
}

export function showDemoGate(stage: HTMLElement, deps: DemoGateDeps): Disposer {
  const wrap = document.createElement('div');
  wrap.className = 'rl-menu rl-menu--demo-gate';
  wrap.dataset.demoGate = deps.kind;

  const p = panel({ rank: 'alert', title: t('demo.gate.title') });
  wrap.appendChild(p.el);

  const why = document.createElement('p');
  why.className = 'rl-demo-gate__why';
  why.setAttribute('role', 'status');
  why.textContent = deps.kind === 'mission' ? t('demo.gate.mission', { name: deps.missionName ?? '' }) : t('demo.gate.freePlay');
  p.body.appendChild(why);

  const scope = document.createElement('p');
  scope.className = 'rl-demo-gate__scope rl-dim';
  scope.textContent = t('demo.gate.scope');
  p.body.appendChild(scope);

  const foot = screenFoot();
  foot.start.appendChild(footBack(t('demo.gate.back'), deps.back));
  const url = deps.fullGameUrl === undefined ? FULL_GAME_URL : deps.fullGameUrl;
  if (url !== null) {
    const full = footLink(t('demo.gate.full'), url);
    full.dataset.kind = 'primary';
    full.rel = 'noopener noreferrer';
    foot.end.appendChild(full);
  }
  wrap.appendChild(foot.el);

  stage.appendChild(wrap);
  return () => {
    wrap.remove();
  };
}
