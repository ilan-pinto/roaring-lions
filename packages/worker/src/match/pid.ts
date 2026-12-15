/**
 * The anonymous player id the server may keep (GH-687 P0, design spec §1.3 and §3.3). The client's `lions.versus.player` UUID
 * names a person to the rating, so the server never stores it: it stores `pid = HMAC-SHA256(RATING_PEPPER, "pid:" + uuid)`,
 * truncated to 16 bytes and written base64url (22 characters). The pepper is its own secret, kept apart from `TICKET_SECRET`, so
 * rotating either leaves the other alone. Nothing in a row, a log or a message may carry the UUID; a row carries this.
 *
 * With no pepper set there is NO pid (`null`): a caller that needs one skips the write, and nothing falls back to the raw id or
 * to another secret. The helper is a pure function of its arguments; it stores nothing and reads no clock.
 */
export const PID_BYTES = 16;

export async function pidOf(pepper: string | undefined, uuid: string): Promise<string | null> {
  if (pepper === undefined || pepper === '' || uuid === '') return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`pid:${uuid}`)));
  let bin = '';
  for (const b of mac.subarray(0, PID_BYTES)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
