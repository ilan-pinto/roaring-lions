/**
 * The game's one community channel (GH-1420, GH-2720). The lead ruled on 27 Nov 2026 that Discord is the one community
 * channel, linked where in-game feedback points players: the feedback dialog and the pause menu.
 *
 * `COMMUNITY_URL` is EMPTY ON PURPOSE. The lead creates the server and supplies the invite; until then no link is drawn
 * anywhere, and nothing else changes. Never invent one: a guessed invite sends players to someone else's server.
 */
import { t } from '../i18n/t';

/** The invite. Empty until the lead supplies it; empty draws nothing. */
export const COMMUNITY_URL: string = '';

/** The "Join the community" link for `url` (the shipped `COMMUNITY_URL` unless a test passes one), opening in a new tab with
 *  no opener; null, and nothing to draw, while the URL is empty. */
export function communityLink(url: string = COMMUNITY_URL): HTMLAnchorElement | null {
  if (url === '') return null;
  const a = document.createElement('a');
  a.className = 'rl-community-link';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = t('community.join');
  return a;
}
