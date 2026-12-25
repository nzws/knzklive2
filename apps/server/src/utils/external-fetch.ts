import { lookup } from 'dns';
import { BlockList, isIP, LookupFunction } from 'net';
import { Agent, buildConnector, fetch, RequestInit, Response } from 'undici';

const TIMEOUT = 10 * 1000;
const MAX_BYTES = 1024 * 1024;

const reserved = new BlockList();
(
  [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ] as const
).forEach(([net, prefix]) => reserved.addSubnet(net, prefix, 'ipv4'));
(
  [
    ['::', 127],
    ['64:ff9b::', 96],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8]
  ] as const
).forEach(([net, prefix]) => reserved.addSubnet(net, prefix, 'ipv6'));

export const isPublicAddress = (address: string) => {
  const family = isIP(address);

  return (
    family !== 0 && !reserved.check(address, family === 6 ? 'ipv6' : 'ipv4')
  );
};

// 名前解決の結果をそのまま接続に使うので、確認した後に接続先が変わることはない
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      return callback(err, '');
    }

    const allowed = addresses.filter(({ address }) => isPublicAddress(address));
    if (allowed.length === 0) {
      return callback(new Error(`${hostname} is not a public host`), '');
    }

    if (options.all) {
      callback(null, allowed);
    } else {
      callback(null, allowed[0].address, allowed[0].family);
    }
  });
};

const connect = buildConnector({ lookup: publicLookup, timeout: TIMEOUT });

const dispatcher = new Agent({
  connect: (options, callback) => {
    // IP アドレスを直接指定した場合は名前解決が行われない
    const hostname = options.hostname.replace(/^\[|\]$/g, '');
    if (isIP(hostname) && !isPublicAddress(hostname)) {
      return callback(new Error(`${hostname} is not a public host`), null);
    }

    connect(options, callback);
  }
});

const readBody = async (response: Response, maxBytes: number) => {
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of (response.body ||
    []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new Error('Response is too large');
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

/**
 * 利用者が指定した外部のサーバーへのリクエスト
 *
 * リダイレクト先にも同じ接続先の確認が行われる。maxBytes が 0 のときは本文を読まない
 */
export const externalFetch = async (
  url: string,
  init: RequestInit = {},
  { timeout = TIMEOUT, maxBytes = MAX_BYTES } = {}
) => {
  const response = await fetch(url, {
    redirect: 'error',
    ...init,
    signal: AbortSignal.timeout(timeout),
    dispatcher
  });
  if (maxBytes === 0) {
    await response.body?.cancel();
  }
  const body =
    maxBytes === 0 ? Buffer.alloc(0) : await readBody(response, maxBytes);

  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body,
    json: () => JSON.parse(body.toString()) as unknown
  };
};
