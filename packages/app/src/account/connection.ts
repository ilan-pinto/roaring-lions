/** As much of `window` as the account modules use: the browser's word that the connection came back or went. */
export interface ConnectionEvents {
  addEventListener(type: 'online' | 'offline', cb: () => void): void;
  removeEventListener(type: 'online' | 'offline', cb: () => void): void;
}

/** `window`, or null where there is none. */
export const windowEvents = (): ConnectionEvents | null => (typeof window === 'undefined' ? null : window);
