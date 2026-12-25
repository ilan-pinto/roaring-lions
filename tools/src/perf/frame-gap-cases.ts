/**
 * GH-3181: the pages `frame-gap-trace.ts` can open, by name. Pure, so a mistyped case is refused before a browser starts.
 */
export type GapCase = {
  /** The name as typed: the stem of the files the page writes. */
  readonly name: string;
  readonly mission: string;
  /** A one-pixel read after every frame. */
  readonly sync: boolean;
  /** Log what first reached the graphics card in a frame, by name. */
  readonly names: boolean;
  /** Sample the page's main thread for the whole page (`frame-gap-cpu.ts` reads it). */
  readonly cpu: boolean;
} & (
  | {
      readonly kind: 'order';
      readonly unit: string;
      readonly speed: 1 | 2;
      /** One press on open ground before the order. */ readonly press: boolean;
      /** A real hover on a menu button and a real press on the menu, before the mission is opened. */ readonly menu: boolean;
    }
  | {
      readonly kind: 'qasab';
      /** Played by the running loop from the start; else stepped by hand to tick 4700 first. */ readonly live: boolean;
    }
);

const ORDERS: Readonly<Record<string, { unit: string; speed: 1 | 2 }>> = {
  jeep1x: { unit: 'jeep_shoded', speed: 1 },
  jeep2x: { unit: 'jeep_shoded', speed: 2 },
  eitan1x: { unit: 'apc_eitan', speed: 1 },
  drone1x: { unit: 'recon_drone', speed: 1 },
  drone2x: { unit: 'recon_drone', speed: 2 },
};
const SUFFIXES = ['sync', 'names', 'press', 'cpu', 'menu'] as const;

/** `jeep1x+press`, `eq-live+names`, ... Throws on a base it does not know, a suffix it does not know, or `+press` or `+menu` on a Qasab page. */
export function caseOf(name: string): GapCase {
  const [base, ...rest] = name.split('+');
  for (const s of rest)
    if (!(SUFFIXES as readonly string[]).includes(s))
      throw new Error(`unknown suffix +${s} in ${name} (known: ${SUFFIXES.join(', ')})`);
  if (new Set(rest).size !== rest.length) throw new Error(`a suffix twice in ${name}`);
  const sync = rest.includes('sync');
  const names = rest.includes('names');
  const press = rest.includes('press');
  const cpu = rest.includes('cpu');
  const menu = rest.includes('menu');
  if (base === 'eq-live' || base === 'eq-ff') {
    if (press || menu) throw new Error(`+press and +menu are for an order page, not ${base}`);
    return { name, mission: 'ein_qasab_3_buildup', sync, names, cpu, kind: 'qasab', live: base === 'eq-live' };
  }
  const order = ORDERS[base];
  if (order === undefined)
    throw new Error(`unknown case ${name} (known: ${[...Object.keys(ORDERS), 'eq-live', 'eq-ff'].join(', ')})`);
  return { name, mission: 'jurf_nadi_2_foothold', sync, names, cpu, kind: 'order', unit: order.unit, speed: order.speed, press, menu };
}
