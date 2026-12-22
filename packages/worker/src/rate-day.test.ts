/**
 * GH-2901: every per-address day count keys an IPv6 address on its /64, and an IPv4 address exactly as before. The keys below
 * are LITERALS, read from `ipKey` on dev before this change (secret 'secret', day 20717): IPv4 and an unparseable address must
 * keep them byte for byte, and an IPv6 address must now take the key its /64 already had (the accounts' and the queue's).
 */
import { describe, expect, it } from 'vitest';
import { ipBudgetAddress, ipKey } from './rate-day';

const NOW = 1_790_000_000_000;
const key = (ip: string, now = NOW): Promise<string> => ipKey('secret', ip, now);

describe('ipKey keys an IPv6 address on its /64 (GH-2901)', () => {
  it('an IPv4 address, and anything unparseable, keep the key they had', async () => {
    expect(await key('198.51.100.4')).toBe('vsVHW5evTTgwFSxoQMTdeg');
    expect(await key('unknown')).toBe('hy996isGmjHA5D3GmuuoFA');
  });

  it('two addresses in one /64 share a key, the key that /64 had; two in different /64s do not', async () => {
    expect(await key('2001:db8:1:2::1')).toBe('_MuiZO7nxcMNzzUFz-D72A');
    expect(await key('2001:DB8:1:2:ffff:0:0:9')).toBe('_MuiZO7nxcMNzzUFz-D72A');
    expect(await key('2001:0db8:0001:0002:abcd:ef01:2345:6789')).toBe('_MuiZO7nxcMNzzUFz-D72A');
    expect(await key('2001:db8:1:3::1')).not.toBe('_MuiZO7nxcMNzzUFz-D72A');
    expect(await key('2001:db8:1:3::1')).toBe(await key('2001:db8:1:3:1:2:3:4'));
  });

  it('an address already reduced keys as it did, so the accounts\' and the queue\'s keys do not move', async () => {
    expect(await key('2001:0db8:0001:0002::/64')).toBe('_MuiZO7nxcMNzzUFz-D72A');
    expect(ipBudgetAddress('2001:0db8:0001:0002::/64')).toBe('2001:0db8:0001:0002::/64');
  });

  it('a dotted IPv4 tail is left as it is: a mapped IPv4 client keys on its own address, never on one shared ::/64', () => {
    // A naive "parse the tail" fix would put every ::ffff:a.b.c.d client under 0000:0000:0000:0000::/64, one key for all of them.
    for (const ip of ['::ffff:198.51.100.4', '64:ff9b::198.51.100.4', '2001:db8:1:2:3:4:198.51.100.4']) expect(ipBudgetAddress(ip), ip).toBe(ip);
    expect(ipBudgetAddress('::ffff:198.51.100.4')).not.toBe(ipBudgetAddress('::ffff:198.51.100.5'));
  });

  it('the /64 still changes key with the UTC day', async () => {
    expect(await key('2001:db8:1:2::1', NOW + 86_400_000)).not.toBe('_MuiZO7nxcMNzzUFz-D72A');
  });
});
