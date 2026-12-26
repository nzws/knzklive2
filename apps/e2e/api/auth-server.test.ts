import { beforeEach, expect, it } from 'vitest';
import {
  MASTODON,
  MISSKEY,
  MYCROBLOG,
  OLD_MISSKEY
} from '../support/config.ts';
import {
  api,
  control,
  recorded,
  recordedByRequest,
  uniqueName
} from '../support/helpers.ts';

let ip = 0;
beforeEach(() => {
  ip++;
  return control('reset', {});
});

const detect = (domain: string) =>
  api('GET', `/v1/auth/server?domain=${encodeURIComponent(domain)}`, {
    headers: { 'CF-Connecting-IP': `192.0.2.${ip}` }
  });

const uniqueDomain = () => `${uniqueName('s')}.example.com`;
const nodeinfo = (host: string) => ({
  status: 200,
  body: {
    links: [
      {
        rel: 'http://nodeinfo.diaspora.software/ns/schema/2.0',
        href: `https://${host}/nodeinfo/2.0`
      }
    ]
  }
});
const software = (name: string) => ({
  status: 200,
  body: { software: { name } }
});

it.each([
  ['mastodon', MASTODON],
  ['misskey', MISSKEY],
  ['mycroblog', MYCROBLOG]
])('%s を見分ける', async (type, domain) => {
  const res = await detect(domain);
  expect(res).toMatchObject({ status: 200, body: { type, domain } });
  // 確認しただけでは、相手のサーバーに何も登録しない
  expect(await recorded(`/host/${domain}/api/v1/apps`)).toEqual([]);
});

it.each([
  `https://${MASTODON}/@user`,
  `@user@${MASTODON}`,
  ` ${MASTODON.toUpperCase()} `
])('%s からもドメインを読み取る', async input => {
  expect((await detect(input)).body).toEqual({
    type: 'mastodon',
    domain: MASTODON
  });
});

it.each(['localhost', '127.0.0.1', 'example.com:8080', '@user', '日本語'])(
  'ドメインとして不正な %s には問い合わせない',
  async input => {
    expect(await detect(input)).toMatchObject({
      status: 400,
      body: { errorCode: 'invalid_domain' }
    });
    expect(await recordedByRequest()).toEqual([]);
  }
);

it('OAuth に対応していない Misskey は、古いことを知らせる', async () => {
  expect(await detect(OLD_MISSKEY)).toMatchObject({
    status: 422,
    body: { errorCode: 'unsupported_server_version' }
  });
});

it('Fediverse のサーバーでなければ断る', async () => {
  expect(await detect(uniqueDomain())).toMatchObject({
    status: 422,
    body: { errorCode: 'unsupported_server' }
  });
});

it('応答しないサーバーは、見つからないものとして扱う', async () => {
  const domain = uniqueDomain();
  await control('backend', {
    [`/host/${domain}/.well-known/nodeinfo`]: { status: 502, body: {} },
    [`/host/${domain}/api/v1/instance`]: { status: 502, body: {} }
  });
  expect(await detect(domain)).toMatchObject({
    status: 422,
    body: { errorCode: 'server_not_found' }
  });
});

it('外部のアプリを受け付けない mycroblog は断る', async () => {
  const domain = uniqueDomain();
  await control('backend', {
    [`/host/${domain}/.well-known/nodeinfo`]: nodeinfo(domain),
    [`/host/${domain}/nodeinfo/2.0`]: software('my')
  });
  expect((await detect(domain)).body).toEqual({
    errorCode: 'server_login_disabled'
  });
});

it('サーバーの情報を公開していない Mastodon も見分ける', async () => {
  const domain = uniqueDomain();
  await control('backend', {
    [`/host/${domain}/.well-known/nodeinfo`]: nodeinfo(domain),
    [`/host/${domain}/nodeinfo/2.0`]: software('mastodon'),
    [`/host/${domain}/api/v1/instance`]: { status: 401, body: {} }
  });
  expect((await detect(domain)).body).toEqual({ type: 'mastodon', domain });
});

it('Mastodon の API を持つ Misskey の派生は Mastodon として扱う', async () => {
  const domain = uniqueDomain();
  await control('backend', {
    [`/host/${domain}/.well-known/nodeinfo`]: nodeinfo(domain),
    [`/host/${domain}/nodeinfo/2.0`]: software('sharkey'),
    [`/host/${domain}/api/v1/instance`]: {
      status: 200,
      body: { uri: domain, version: '4.2.1 (compatible; Sharkey 2026.1.0)' }
    },
    [`/host/${domain}/api/meta`]: { status: 200, body: { version: '2026.1.0' } }
  });
  expect((await detect(domain)).body).toEqual({ type: 'mastodon', domain });
});

it('ユーザー名用のドメインからは、実際のサーバーをたどる', async () => {
  const [moved, linked] = [uniqueDomain(), uniqueDomain()];
  await control('backend', {
    [`/host/${moved}/.well-known/nodeinfo`]: {
      status: 301,
      body: {},
      headers: { Location: `https://${MYCROBLOG}/.well-known/nodeinfo` }
    },
    [`/host/${linked}/.well-known/nodeinfo`]: nodeinfo(MASTODON)
  });
  expect((await detect(moved)).body).toEqual({
    type: 'mycroblog',
    domain: MYCROBLOG
  });
  expect((await detect(linked)).body).toEqual({
    type: 'mastodon',
    domain: MASTODON
  });
});

it('入力されたドメインでログインできるなら、ほかのドメインに変えない', async () => {
  const domain = uniqueDomain();
  await control('backend', {
    [`/host/${domain}/.well-known/nodeinfo`]: nodeinfo(MASTODON),
    [`/host/${domain}/api/v1/instance`]: {
      status: 200,
      body: { uri: MASTODON, version: '4.6.0' }
    }
  });
  expect((await detect(domain)).body).toEqual({ type: 'mastodon', domain });
});

it('同じサーバーには続けて問い合わせず、回数も制限する', async () => {
  const domain = uniqueDomain();
  const statuses: number[] = [];
  for (let i = 0; i < 61; i++) {
    statuses.push((await detect(domain)).status);
  }
  expect(statuses[0]).toBe(422);
  expect(statuses).toContain(429);
  expect(await recorded(`/host/${domain}/api/v1/instance`)).toHaveLength(1);
});
