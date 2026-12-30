// packages/app/src/ui/objectives.ts
/**
 * The one objective tracker (§6, R-7: one component, three mounts). This task
 * mounts it once, on the briefing (`loading.ts`); task 6 mounts the SAME
 * component from the strip's `+N` and from the pause menu -- which is the
 * whole point of building it here rather than a fourth copy of `pause.ts`'s
 * own list.
 *
 * A thunk, not a snapshot: `deps.rows()` is read fresh on every `refresh()`,
 * so an in-mission mount (task 6) can call `refresh()` on the same tick
 * cadence the strip already repaints on, without this module knowing
 * anything about ticks, the sim, or the clock. The briefing calls it once
 * and never again -- nothing changes on a screen the player has not deployed
 * from yet.
 *
 * Primaries sort first, stable within each half -- the exact comparator
 * `pause.ts`'s own objective list already uses, so a player who opens this
 * panel mid-mission after having read the briefing sees the same order both
 * times.
 */
import type { ObjectiveStatus, TunnelTally } from '@lions/sim';
import { t } from '../i18n/t';
import type { Disposer } from '../shell/router';
import { objectiveGlyph, clockText } from './hud-model';
import { objectiveStatusLabel } from './objective-status';
import { rewardFor } from './objective-reward';
import { panel } from './panel';
import { tunnelTallyText } from './tunnel-tally';

export interface ObjectiveRow {
  id: string;
  text: string;
  primary: boolean;
  carries: boolean;
  status: ObjectiveStatus;
  ticksLeft?: number;
  /** GH-3374: a collapse objective over more than one route, counted. Drawn under the row. */
  tunnels?: TunnelTally;
  /** Ground this row can put the camera on, in tiles -- today only an active
   *  evacuation's refuge (`evacuation.ts`, GH-279). Drawn as a button only
   *  when the mount also passes `onJump`. */
  jumpTo?: { x: number; y: number };
  /** The briefing's clock for this row (`briefing-glance.ts`'s
   *  `objectiveClock`: "5:00 limit", "hold 4:00"). Read only by the
   *  briefing mount, beside the row's kind; the live mounts show `ticksLeft`. */
  clock?: string;
}

export interface ObjectivesDeps {
  rows(): readonly ObjectiveRow[];
  /** Whether this mission pays credits at all (`ledger.produces.length > 0`)
   *  -- threaded straight through to `rewardFor` so a tutorial mount never
   *  promises a payout `main.ts`'s `payMission` gate will not make. */
  paysCredits: boolean;
  /** Renders a close control when given. The briefing passes none -- there
   *  is nothing else on that screen for Escape to mean, and the panel is
   *  read once, not dismissed. Task 6's popover and pause-menu mounts pass
   *  one. */
  onClose?: () => void;
  /** Puts the camera on a row's `jumpTo`. The in-mission tracker passes it;
   *  the briefing does not -- there is no battlefield under that screen yet. */
  onJump?: (x: number, y: number) => void;
  /** The briefing's mount (GH-417 B-04): nothing has started, so a row's
   *  live status ("In progress" on every row) is not true yet. The status
   *  column names the row's KIND instead -- primary or optional -- and an
   *  optional row's "Optional" reward line, which would now say it twice, is
   *  dropped. A carrying row keeps its line: that one says what it pays. */
  briefing?: boolean;
}

export function objectivesPanel(
  host: HTMLElement,
  deps: ObjectivesDeps
): { el: HTMLElement; refresh(): void; dispose: Disposer } {
  const p = panel({ rank: 'inspect', title: t('objectives.title') });
  // `.rl-panel` is absolutely positioned and pointer-events:none by default --
  // right for a HUD panel pinned over the map, wrong wherever this mounts
  // inline in ordinary document flow (the briefing's beat column, a
  // popover's own box). `.rl-pause__panel` overrides the same two
  // properties for the same reason; this is that pattern's third user.
  p.el.classList.add('rl-obj-panel');

  if (deps.onClose) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'rl-btn rl-obj-close';
    close.textContent = t('objectives.close');
    close.addEventListener('click', () => deps.onClose?.());
    p.body.appendChild(close);
  }

  const list = document.createElement('ul');
  list.className = 'rl-obj-list';
  p.body.appendChild(list);

  // ONE click listener, on the list, never on a row's own button: the list
  // outlives every repaint, so a click lands whatever `paint` did between the
  // press and the release. The coordinates ride on the button itself.
  list.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.rl-obj__jump');
    if (!btn || !list.contains(btn)) return;
    deps.onJump?.(Number(btn.dataset.x), Number(btn.dataset.y));
  });

  /** Everything a row draws EXCEPT its clock's digits, which change every
   *  second and are updated in place. When this is unchanged, nothing is
   *  rebuilt -- the in-mission mount refreshes at 4 Hz, and rebuilding the
   *  rows every time destroyed the button under a player's pointer mid-click
   *  and dropped the focus trap's focus to `body` (GH-279 review). */
  let lastShape: string | null = null;

  const paint = (): void => {
    // The same comparator pause.ts's own objective list sorts with --
    // `Array.prototype.sort` is stable (ES2019+), so units within a half
    // keep the order `rows()` handed them in.
    const sorted = [...deps.rows()].sort((a, b) => Number(b.primary) - Number(a.primary));
    const shape = JSON.stringify(
      sorted.map((o) => [
        o.id,
        o.primary,
        o.carries,
        o.status,
        o.text,
        o.ticksLeft !== undefined,
        o.tunnels ? tunnelTallyText(o.tunnels, 'panel') : null,
        o.clock ?? null,
        deps.onJump ? (o.jumpTo ?? null) : null,
      ])
    );
    if (shape === lastShape) {
      sorted.forEach((o, i) => {
        if (o.ticksLeft === undefined) return;
        const clock = list.children[i]?.querySelector('.rl-obj__clock');
        if (clock) clock.textContent = clockText(o.ticksLeft);
      });
      return;
    }
    lastShape = shape;

    // A real change (a status flipped, a tally moved): rebuild, and hand the
    // focus to the same control in the new row if it was on one.
    const focused = document.activeElement;
    const refocus =
      focused instanceof HTMLElement && list.contains(focused)
        ? { id: focused.closest<HTMLElement>('.rl-obj')?.dataset.id, cls: focused.className }
        : null;
    list.innerHTML = '';
    for (const o of sorted) {
      const li = document.createElement('li');
      li.className = 'rl-obj';
      li.dataset.id = o.id;
      li.dataset.primary = o.primary ? '1' : '0';
      li.dataset.status = o.status;

      const glyph = document.createElement('span');
      glyph.className = 'rl-obj__glyph';
      glyph.innerHTML = objectiveGlyph(o.status);
      li.appendChild(glyph);

      const text = document.createElement('span');
      text.className = 'rl-obj__text';
      text.textContent = o.text;
      li.appendChild(text);

      const status = document.createElement('span');
      status.className = 'rl-obj__status';
      // I10's rule, unbroken here: the catalogue label, never `o.status`
      // (the sim's own enum) printed raw.
      const kind = t(o.primary ? 'objective.kind.primary' : 'objective.kind.optional');
      status.textContent = deps.briefing
        ? o.clock
          ? t('objective.kind.clock', { kind, clock: o.clock })
          : kind
        : objectiveStatusLabel(o.status);
      li.appendChild(status);

      if (o.ticksLeft !== undefined) {
        const clock = document.createElement('span');
        clock.className = 'rl-obj__clock';
        clock.textContent = clockText(o.ticksLeft);
        li.appendChild(clock);
      }

      // The refuge, while an evacuation is still being scored (GH-279): the
      // one place the families walk to, and the only way to find it short of
      // watching them run.
      if (o.jumpTo && deps.onJump) {
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'rl-btn rl-obj__jump';
        jump.textContent = t('objectives.jumpRefuge');
        jump.dataset.x = String(o.jumpTo.x);
        jump.dataset.y = String(o.jumpTo.y);
        li.appendChild(jump);
      }

      // A primary is the mission, not a reward -- `rewardFor` already
      // returns null for one, but the primary case is checked here too so a
      // primary's row never even builds the (empty) span.
      if (!o.primary) {
        const reward = rewardFor({ primary: o.primary, carries: o.carries, paysCredits: deps.paysCredits });
        if (reward && !(deps.briefing && reward.key === 'objective.reward.none')) {
          const rewardEl = document.createElement('span');
          rewardEl.className = 'rl-obj__reward';
          rewardEl.textContent = t(reward.key, reward.params);
          li.appendChild(rewardEl);
        }
      }

      // GH-3374: on a line of its own under the words of the objective it counts, so it starts where they do.
      if (o.tunnels) {
        const tally = document.createElement('span');
        tally.className = 'rl-obj__tally';
        tally.textContent = tunnelTallyText(o.tunnels, 'panel');
        text.appendChild(tally);
      }

      list.appendChild(li);
    }
    const classes = refocus?.cls.split(/\s+/).filter(Boolean) ?? [];
    if (refocus?.id !== undefined && classes.length > 0) {
      const row = [...list.children].find((li) => (li as HTMLElement).dataset.id === refocus.id);
      row?.querySelector<HTMLElement>(`.${classes.map((c) => CSS.escape(c)).join('.')}`)?.focus({ preventScroll: true });
    }
  };
  paint();

  host.appendChild(p.el);

  let disposed = false;
  return {
    el: p.el,
    refresh: paint,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      p.el.remove();
    },
  };
}
