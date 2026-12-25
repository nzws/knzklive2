import type { ServerErrorCode, ServerType } from 'api-types/common/types';
import type { RequestInit } from 'undici';
import { parseDomain } from '../../utils/domain';
import { externalFetch } from '../../utils/external-fetch';
import { redis } from '../redis/_client';
import { AuthMisskey } from './misskey';
import { AuthMycroblog } from './mycroblog';

export type DetectedServer =
  | {
      type: ServerType;
      /** 実際にログインするサーバー。入力されたドメインと違うことがある */
      domain: string;
    }
  | { errorCode: ServerErrorCode };

type NodeInfoLinks = { links?: { rel?: string; href?: string }[] } | null;
type NodeInfo = { software?: { name?: string } } | null;
type MastodonInstance = { uri?: unknown; version?: unknown } | null;
type MisskeyMeta = { version?: unknown } | null;

const REQUEST_TIMEOUT = 5 * 1000;
const TOTAL_TIMEOUT = 15 * 1000;

const fetchJson = async (url: string, init: RequestInit = {}) => {
  try {
    const response = await externalFetch(
      url,
      { redirect: 'manual', ...init },
      { timeout: REQUEST_TIMEOUT }
    );
    let body: unknown;
    try {
      body = response.ok ? response.json() : undefined;
    } catch {
      // HTML など
    }

    return {
      status: response.status,
      location: response.headers.get('location') || undefined,
      body
    };
  } catch (e) {
    console.warn('[detect]', url, String(e));
    return undefined;
  }
};

const getHost = (url: string | undefined, base: string) =>
  url && URL.canParse(url, base)
    ? parseDomain(new URL(url, base).host)
    : undefined;

/** NodeInfo を読む。ユーザー名用のドメインでは、実際のサーバーへ案内されることがある */
const getNodeInfo = async (domain: string) => {
  const url = `https://${domain}/.well-known/nodeinfo`;
  const response = await fetchJson(url);
  const links = (response?.body as NodeInfoLinks)?.links;
  const href = Array.isArray(links)
    ? links.find(link =>
        String(link?.rel).includes('nodeinfo.diaspora.software/ns/')
      )?.href
    : undefined;
  const host = getHost(href || response?.location, url);

  // 種類は、そのサーバー自身の NodeInfo だけから決める
  const info =
    href && host === domain
      ? await fetchJson(new URL(href, url).href.replace(/^http:/, 'https:'))
      : undefined;

  return {
    status: response?.status,
    software: (info?.body as NodeInfo)?.software?.name,
    host
  };
};

const detectOn = async (
  domain: string
): Promise<{ result: DetectedServer; host?: string }> => {
  const [{ software, host, status }, instance] = await Promise.all([
    getNodeInfo(domain),
    fetchJson(`https://${domain}/api/v1/instance`)
  ]);
  const found = (type: ServerType) => ({ result: { type, domain } });
  const failed = (errorCode: ServerErrorCode) => ({
    result: { errorCode },
    host
  });

  // 応答がない、またはサーバーが落ちている
  if ([status, instance?.status].every(s => !s || s >= 500)) {
    return failed('server_not_found');
  }

  if (software === 'my') {
    return (await new AuthMycroblog(domain).isSupported())
      ? found('mycroblog')
      : failed('server_login_disabled');
  }

  // Misskey から派生していても Mastodon の API でログインするもの（Sharkey など）があるので、
  // ソフトウェアの名前ではなく API で見分ける
  const body = instance?.body as MastodonInstance;
  if (
    (typeof body?.uri === 'string' && typeof body.version === 'string') ||
    // 連合先を限定しているサーバーは、サーバーの情報も公開しない
    (software === 'mastodon' && [401, 403].includes(instance?.status || 0))
  ) {
    return found('mastodon');
  }

  const meta = await fetchJson(`https://${domain}/api/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ detail: false })
  });
  if (typeof (meta?.body as MisskeyMeta)?.version === 'string') {
    return (await new AuthMisskey(domain).isSupported())
      ? found('misskey')
      : failed('unsupported_server_version');
  }

  return failed('unsupported_server');
};

const detect = async (domain: string): Promise<DetectedServer> => {
  const { result, host } = await detectOn(domain);
  if ('type' in result || !host || host === domain) {
    return result;
  }

  return (await detectOn(host)).result;
};

const getCacheSeconds = (result: DetectedServer) => {
  if ('type' in result) {
    return 60 * 10;
  }

  return result.errorCode === 'server_not_found' ? 10 : 60;
};

/** ドメインから、ログインに使うサーバーの種類を調べる */
export const detectServer = async (domain: string): Promise<DetectedServer> => {
  const key = `detectedServer:${domain}`;
  const cache = await redis.get(key);
  if (cache) {
    return JSON.parse(cache) as DetectedServer;
  }

  let timer: NodeJS.Timeout | undefined;
  const result = await Promise.race([
    detect(domain),
    new Promise<DetectedServer>(resolve => {
      timer = setTimeout(
        () => resolve({ errorCode: 'server_not_found' }),
        TOTAL_TIMEOUT
      );
    })
  ]);
  clearTimeout(timer);
  await redis.set(key, JSON.stringify(result), 'EX', getCacheSeconds(result));

  return result;
};
