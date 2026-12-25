import { beforeEach, describe, expect, it } from 'vitest';
import { MASTODON, MISSKEY, MOCK_URL, SERVER_URL } from '../support/config.ts';
import {
  api,
  control,
  login,
  recorded,
  uniqueName
} from '../support/helpers.ts';

beforeEach(() => control('reset', {}));

describe('mastodon', () => {
  it('ログイン画面へリダイレクトし、クライアントは1度だけ登録する', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    for (let i = 0; i < 2; i++) {
      const res = await api('GET', `/v1/auth/mastodon/login?domain=${domain}`);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(
        `https://${domain}/oauth/authorize?response_type=code&client_id=client-id&redirect_uri=${SERVER_URL}/v1/auth/mastodon/callback&scope=read:follows+read:accounts+write:statuses`
      );
    }

    const apps = await recorded(`/host/${domain}/api/v1/apps`);
    expect(apps.map(r => r.body)).toEqual([
      {
        client_name: 'KnzkLive Platform',
        website: 'https://github.com/nzws/knzklive2',
        redirect_uris: `${SERVER_URL}/v1/auth/mastodon/callback`,
        scopes: 'read:follows read:accounts write:statuses'
      }
    ]);
  });

  it('コールバックはフロントエンドへ code を渡す', async () => {
    const res = await api('GET', '/v1/auth/mastodon/callback?code=abc');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?code=abc`
    );
  });

  it('code をトークンに交換し、プロフィールを保存する', async () => {
    await api('GET', `/v1/auth/mastodon/login?domain=${MASTODON}`);
    const name = uniqueName('Alice');
    const res = await api('POST', '/v1/auth/mastodon/token', {
      body: { domain: MASTODON, code: `code-${name.toLowerCase()}` }
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      mastodonToken: `token-${name.toLowerCase()}`,
      liveToken: expect.stringMatching(/^[0-9a-f]{96}$/)
    });

    const me = await api('GET', '/v1/users/me', { token: res.body.liveToken });
    const account = `${name.toLowerCase()}@${MASTODON}`;
    expect(me).toMatchObject({
      status: 200,
      body: {
        id: expect.any(Number),
        account,
        displayName: `${name.toLowerCase()} display`,
        avatarUrl: `https://${MASTODON}/avatars/${name.toLowerCase()}.png`,
        url: `https://${MASTODON}/@${name.toLowerCase()}`,
        config: { allowUnstableFeatures: false }
      }
    });

    const publicUser = await api('GET', `/v1/users/${me.body.id}`);
    const { config: _, ...expected } = me.body;
    expect(publicUser.body).toEqual(expected);
  });

  it('2回目のログインでも同じユーザーになる', async () => {
    const first = await login('repeater');
    const second = await login('repeater');
    expect(second.id).toBe(first.id);
    expect(second.token).not.toBe(first.token);
  });

  it('不正な code は 400', async () => {
    const res = await api('POST', '/v1/auth/mastodon/token', {
      body: { domain: MASTODON, code: 'bad' }
    });
    expect(res).toMatchObject({
      status: 400,
      body: { errorCode: 'invalid_response_from_provider' }
    });
  });

  it.each(['localhost', '127.0.0.1', 'example.com:8080', 'example.com/path'])(
    'ドメインとして不正な %s は拒否する',
    async domain => {
      const res = await api('POST', '/v1/auth/mastodon/token', {
        body: { domain, code: 'code-x' }
      });
      expect(res.status).toBe(400);
      expect(await recorded('/host/')).toEqual([]);
    }
  );

  it('refresh は既存ユーザーにだけ新しいトークンを返す', async () => {
    const user = await login();
    const ok = await api('POST', '/v1/auth/mastodon/refresh', {
      body: { domain: MASTODON, token: `token-${user.name}` }
    });
    expect(ok.body).toEqual({ liveToken: expect.any(String) });
    expect(
      (await api('GET', '/v1/users/me', { token: ok.body.liveToken })).body.id
    ).toBe(user.id);

    const unknown = await api('POST', '/v1/auth/mastodon/refresh', {
      body: { domain: MASTODON, token: 'token-stranger' }
    });
    expect(unknown).toMatchObject({
      status: 403,
      body: { errorCode: 'user_not_found' }
    });
  });

  it('revoke するとトークンが使えなくなる', async () => {
    const user = await login();
    const res = await api('POST', '/v1/auth/mastodon/revoke', {
      body: {
        domain: MASTODON,
        mastodonToken: 'token-x',
        liveToken: user.token
      }
    });
    expect(res).toMatchObject({ status: 200, body: { success: true } });
    expect((await recorded(`/host/${MASTODON}/oauth/revoke`))[0].body).toEqual({
      client_id: 'client-id',
      client_secret: 'client-secret',
      token: 'token-x'
    });
    expect(
      await api('GET', '/v1/users/me', { token: user.token })
    ).toMatchObject({ status: 401, body: { errorCode: 'unauthorized' } });
  });
});

describe('misskey', () => {
  it('MiAuth へリダイレクトする', async () => {
    const res = await api('GET', `/v1/auth/misskey/login?domain=${MISSKEY}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(
      new RegExp(
        `^https://${MISSKEY}/miauth/[0-9a-f-]{36}\\?name=KnzkLive2&icon=https://knzk.live/static/surprized_knzk.png&callback=${SERVER_URL}/v1/auth/misskey/callback&permission=read:following,read:account,write:notes$`
      )
    );
  });

  it('コールバックはフロントエンドへ session を渡す', async () => {
    const res = await api('GET', '/v1/auth/misskey/callback?session=abc');
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?code=abc`
    );
  });

  it('session をトークンに交換し、refresh / revoke できる', async () => {
    const res = await api('POST', '/v1/auth/misskey/token', {
      body: { domain: MISSKEY, session: crypto.randomUUID() }
    });
    expect(res.body).toEqual({
      misskeyToken: 'token-misaki',
      liveToken: expect.any(String)
    });
    const me = await api('GET', '/v1/users/me', { token: res.body.liveToken });
    expect(me.body).toMatchObject({
      account: `misaki@${MISSKEY}`,
      displayName: 'misaki display'
    });

    const refreshed = await api('POST', '/v1/auth/misskey/refresh', {
      body: { domain: MISSKEY, token: 'token-misaki' }
    });
    expect(refreshed.status).toBe(200);

    await api('POST', '/v1/auth/misskey/revoke', {
      body: { liveToken: refreshed.body.liveToken }
    });
    expect(
      (await api('GET', '/v1/users/me', { token: refreshed.body.liveToken }))
        .status
    ).toBe(401);
  });

  it('UUID でない session は外部に問い合わせず拒否する', async () => {
    const res = await api('POST', '/v1/auth/misskey/token', {
      body: { domain: MISSKEY, session: '../../evil' }
    });
    expect(res.status).toBe(400);
    expect(await recorded('/host/')).toEqual([]);
  });
});

describe('リクエストの検証', () => {
  it.each([
    ['GET', '/v1/auth/mastodon/login'],
    ['GET', '/v1/auth/mastodon/login?domain='],
    ['GET', `/v1/auth/mastodon/login?domain=${MASTODON}&extra=1`],
    ['GET', '/v1/auth/mastodon/callback'],
    ['GET', '/v1/auth/misskey/login'],
    ['GET', '/v1/auth/misskey/callback'],
    ['POST', '/v1/auth/mastodon/token'],
    ['POST', '/v1/auth/mastodon/refresh'],
    ['POST', '/v1/auth/misskey/token'],
    ['POST', '/v1/auth/misskey/refresh']
  ])('%s %s は 400', async (method, path) => {
    const res = await api(method, path, {
      body: method === 'POST' ? {} : undefined
    });
    expect(res).toMatchObject({
      status: 400,
      body: { errorCode: 'invalid_request' }
    });
  });

  it('Authorization ヘッダーの種類と値を検証する', async () => {
    expect(
      await api('GET', '/v1/about', { headers: { Authorization: 'Basic abc' } })
    ).toMatchObject({
      status: 401,
      body: { errorCode: 'invalid_authorization_type' }
    });
    expect(await api('GET', '/v1/about', { token: 'unknown' })).toMatchObject({
      status: 401,
      body: { errorCode: 'unauthorized' }
    });
    expect(await api('GET', '/v1/users/me')).toMatchObject({
      status: 401,
      body: { errorCode: 'unauthorized' }
    });
  });
});
