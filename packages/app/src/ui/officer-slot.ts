// GH-2845 (officers S10a): the commander's card on the page. `officer-card.ts` says what is on it; this draws it, in the
// bottom-centre stack beside the order row (above it where the window is too narrow), and only while an officer is on the field (no officer, no element).
//
// Repainted four times a second by PATCHING (`dom-patch.ts`), with one listener on the root: a button rebuilt between the
// press and the release would lose the click, which is why the order row is built once.
import { t } from '../i18n/t';
import { patchChildren } from './dom-patch';
import { escapeHtml } from './escape-html';
import type { OfficerCardView, OfficerOrderId, OfficerOrderView } from './officer-card';
import { bindDelegatedTip } from './tooltip';

/** The lead's glyphs (the field-commanders mock, 4 Oct): one ink, coloured by the order's family. */
const GLYPHS: Readonly<Record<OfficerOrderId, string>> = {
  rally: '<path d="M3 9l5-5 5 5M3 13l5-5 5 5" fill="none" stroke="currentColor" stroke-width="2"/>',
  assault_order: '<path d="M2 8h9M8 4l4 4-4 4M13 3v10" fill="none" stroke="currentColor" stroke-width="2"/>',
  call_strike: '<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1v4M8 11v4M1 8h4M11 8h4" stroke="currentColor" stroke-width="1.6"/>',
  smoke_and_bound: '<circle cx="5" cy="10" r="3" fill="currentColor"/><circle cx="9" cy="7" r="3.4" fill="currentColor"/><circle cx="12" cy="10.5" r="2.6" fill="currentColor"/>',
  dig_in: '<path d="M2 7v4h12V7M5 5h6" fill="none" stroke="currentColor" stroke-width="2"/>',
};

const glyph = (id: OfficerOrderId): string => `<svg class="rl-officer__glyph" viewBox="0 0 16 16" aria-hidden="true">${GLYPHS[id]}</svg>`;

/** The rank tab (M-3): on the commander's card, his unit card and his selection chip, and nowhere else. */
export function rankTabHtml(): string {
  return '<svg class="rl-rank" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 3l5 3 5-3v3l-5 3-5-3z" fill="currentColor"/></svg>';
}

export interface OfficerSlotModel {
  readonly view: OfficerCardView;
  readonly typeId: string;
  readonly down: boolean;
  /** The order the last tick refused, for as long as its button stays red; null for none. */
  readonly refused: OfficerOrderId | null;
  /** He is in the selection: his orders stand in the order row too (the mock, section 2). */
  readonly selected: boolean;
}

export interface OfficerSlotDeps {
  portrait(typeId: string): string | null;
  /** The bound key's cap, or null while the action is not in the table. */
  keyCap(action: 'officerSelect' | 'officerOrder1' | 'officerOrder2'): string | null;
  /** One line on what the order does, with its own numbers. */
  tip(id: OfficerOrderId): string;
  select(centre: boolean): void;
  order(id: OfficerOrderId): void;
  tipHost: HTMLElement;
}

export interface OfficerSlot {
  readonly el: HTMLElement;
  /** His orders for the order row, empty while he is not selected. */
  readonly row: HTMLElement;
  render(m: OfficerSlotModel | null): void;
  dispose(): void;
}

function pipsHtml(o: OfficerOrderView): string {
  if (o.pips === null) return '';
  const { left, max } = o.pips;
  return `<span class="rl-officer__pips" aria-label="${left}/${max}">${Array.from({ length: max }, (_, i) => `<i${i < left ? '' : ' data-spent="1"'}></i>`).join('')}</span>`;
}

export function createOfficerSlot(deps: OfficerSlotDeps): OfficerSlot {
  const el = document.createElement('div');
  el.className = 'rl-officer';
  el.style.display = 'none';
  const row = document.createElement('div');
  row.className = 'rl-orders__officer';

  const cap = (action: Parameters<OfficerSlotDeps['keyCap']>[0]): string => {
    const key = deps.keyCap(action);
    return key === null ? '' : `<kbd class="rl-officer__key">${escapeHtml(key)}</kbd>`;
  };
  const orderHtml = (o: OfficerOrderView, i: number, refused: OfficerOrderId | null, extra = ''): string =>
    `<button type="button" class="rl-btn${extra} rl-officer__order" data-officer-order="${o.id}" data-tip="${o.id}" ` +
    `data-family="${o.family}" data-armed="${o.armed ? '1' : '0'}" data-inert="${o.inert ? '1' : '0'}" data-refused="${refused === o.id ? '1' : '0'}">` +
    `${glyph(o.id)}<span>${t(o.label)}</span>${pipsHtml(o)}` +
    `<span class="rl-officer__wait">${o.wait > 0 ? t('hud.officer.wait', { s: o.wait }) : ''}</span>` +
    `${cap(i === 0 ? 'officerOrder1' : 'officerOrder2')}</button>`;

  const html = (m: OfficerSlotModel): string => {
    const { view } = m;
    const src = deps.portrait(m.typeId);
    return (
      `<button type="button" class="rl-officer__frame" data-officer-select="1">` +
      (src === null ? '' : `<img class="rl-officer__art" src="${escapeHtml(src)}" alt="" draggable="false">`) +
      `${rankTabHtml()}${cap('officerSelect')}</button>` +
      `<div class="rl-officer__body"><div class="rl-officer__top"><span class="rl-officer__name">${escapeHtml(view.name)}</span>` +
      `<span class="rl-officer__branch">${t(view.branch)}</span></div>` +
      `<div class="rl-officer__status" data-tone="${view.status.tone}">${t(view.status.key, view.status.params)}</div>` +
      `<div class="rl-officer__orders">${view.orders.map((o, i) => orderHtml(o, i, m.refused)).join('')}</div>` +
      (view.sub === null ? '' : `<div class="rl-officer__sub">${t(view.sub.key, view.sub.params)}</div>`) +
      `</div>`
    );
  };

  const press = (ev: MouseEvent): void => {
    const target = ev.target as HTMLElement | null;
    const order = target?.closest<HTMLElement>('[data-officer-order]') ?? null;
    if (order !== null) deps.order(order.dataset.officerOrder as OfficerOrderId);
    else if (target?.closest('[data-officer-select]')) deps.select(ev.detail > 1);
    else return;
    if (document.activeElement instanceof HTMLElement && (el.contains(document.activeElement) || row.contains(document.activeElement))) document.activeElement.blur(); // keep the keyboard on the battlefield
  };
  const tips = [el, row].map((root) => {
    root.addEventListener('click', press);
    return bindDelegatedTip(root, (n) => {
      const id = n.dataset.tip as OfficerOrderId;
      return `<div class="rl-tip__head"><span class="rl-tip__name">${t(`hud.officer.order.${id}`)}</span></div><div class="rl-tip__blurb">${deps.tip(id)}</div>`;
    }, { host: deps.tipHost });
  });

  return {
    el,
    row,
    render(m) {
      patchChildren(row, m === null || !m.selected ? '' : m.view.orders.map((o, i) => orderHtml(o, i, m.refused, ' rl-order')).join(''));
      if (m === null) {
        el.style.display = 'none';
        return;
      }
      el.style.display = '';
      el.dataset.down = m.down ? '1' : '0';
      patchChildren(el, html(m));
      for (const tip of tips) tip.refresh();
    },
    dispose: () => tips.forEach((tip) => tip.dispose()),
  };
}
