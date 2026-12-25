import { isIP, SocketAddress } from 'net';
import { Context } from 'koa';

/** IPv6 は1人が大量のアドレスを使えるので、/64 単位でまとめる */
export const normalizeIP = (value: string) => {
  const ip = value.trim();
  if (isIP(ip) !== 6) {
    return isIP(ip) ? ip : undefined;
  }

  const { address } = new SocketAddress({ address: ip, family: 'ipv6' });
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) {
    return mapped[1];
  }

  const [head, tail] = address.split('::');
  const heads = head ? head.split(':') : [];
  const tails = tail ? tail.split(':') : [];
  const zeros = Array<string>(8 - heads.length - tails.length).fill('0');
  const groups = tail === undefined ? heads : [...heads, ...zeros, ...tails];

  return `${groups.slice(0, 4).join(':')}::/64`;
};

export const getIP = (ctx: Context) => {
  const header = ctx.get('cf-connecting-ip');

  return normalizeIP(header) || normalizeIP(ctx.ip) || 'unknown';
};
