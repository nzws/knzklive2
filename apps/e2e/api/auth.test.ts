import { beforeEach, describe, expect, it } from 'vitest';
import {
  MASTODON,
  MISSKEY,
  MOCK_URL,
  MYCROBLOG,
  SERVER_URL
} from '../support/config.ts';
import {
  api,
  CODE_VERIFIER,
  control,
  login,
  loginUrl,
  redis,
  recorded,
  recordedByRequest,
  sql,
  STATE,
  uniqueName
} from '../support/helpers.ts';

beforeEach(() => control('reset', {}));

describe('mastodon', () => {
  it('ログイン画面へリダイレクトし、クライアントは1度だけ登録する', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    for (let i = 0; i < 2; i++) {
      const res = await api('GET', loginUrl('mastodon', domain));
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(
        `https://${domain}/oauth/authorize?response_type=code&client_id=client-id&redirect_uri=${encodeURIComponent(`${SERVER_URL}/v1/auth/mastodon/callback/${domain}`)}&scope=read%3Afollows+read%3Aaccounts+write%3Astatuses&state=${STATE}`
      );
    }

    const apps = await recorded(`/host/${domain}/api/v1/apps`);
    expect(apps.map(r => r.body)).toEqual([
      {
        client_name: 'KnzkLive Platform',
        website: 'https://github.com/nzws/knzklive2',
        redirect_uris: `${SERVER_URL}/v1/auth/mastodon/callback/${domain}`,
        scopes: 'read:follows read:accounts write:statuses'
      }
    ]);
  });

  it('同時にログインを始めても、同じクライアントを使う', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    const start = async () => {
      const res = await api('GET', loginUrl('mastodon', domain));
      return new URL(res.headers.get('location') || '').searchParams.get(
        'client_id'
      );
    };
    const ids = await Promise.all([start(), start(), start()]);
    const [{ clientId }] = await sql(
      'SELECT "clientId" FROM "AuthProvider" WHERE domain = $1',
      [domain]
    );
    expect(ids).toEqual([clientId, clientId, clientId]);
  });

  it('認可画面で拒否した場合はフロントエンドへ知らせる', async () => {
    const res = await api(
      'GET',
      `/v1/auth/mastodon/callback/${MASTODON}?error=access_denied&error_description=denied&state=${STATE}`
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?error=access_denied`
    );
  });

  it('アプリを登録できないサーバーではログインを始めない', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    await control('backend', {
      [`/host/${domain}/api/v1/apps`]: { status: 404, body: {} }
    });
    const res = await api('GET', loginUrl('mastodon', domain));
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?error=unsupported_server`
    );
  });

  it('相手のサーバーが落ちているだけなら、対応していないとは言わない', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    await control('backend', {
      [`/host/${domain}/api/v1/apps`]: { status: 503, body: {} }
    });
    const res = await api('GET', loginUrl('mastodon', domain));
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?error=server_not_found`
    );
  });

  it('コールバックはフロントエンドへ code を渡す', async () => {
    const res = await api(
      'GET',
      `/v1/auth/mastodon/callback/${MASTODON}?code=abc&state=${STATE}`
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?code=abc&state=${STATE}&domain=${MASTODON}`
    );
  });

  it('code をトークンに交換し、プロフィールを保存する', async () => {
    await api('GET', loginUrl('mastodon', MASTODON));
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
      expect(await recordedByRequest()).toEqual([]);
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

    // ログインで発行されたもの以外は受け付けない
    const other = uniqueName();
    await sql(
      `INSERT INTO "User" (account, config, "updatedAt") VALUES ($1, '{}', now())`,
      [`${other}@${MASTODON}`]
    );
    for (const name of ['stranger', other]) {
      const unknown = await api('POST', '/v1/auth/mastodon/refresh', {
        body: { domain: MASTODON, token: `token-${name}` }
      });
      expect(unknown).toMatchObject({
        status: 403,
        body: { errorCode: 'user_not_found' }
      });
    }

    // ログアウトした後は使えない
    await api('POST', '/v1/auth/mastodon/revoke', {
      body: { domain: MASTODON, mastodonToken: `token-${user.name}` }
    });
    expect(
      (
        await api('POST', '/v1/auth/mastodon/refresh', {
          body: { domain: MASTODON, token: `token-${user.name}` }
        })
      ).status
    ).toBe(403);
  });

  it('コールバック URL が変わったクライアントは登録し直す', async () => {
    const domain = `${uniqueName('m')}.example.com`;
    await sql(
      `INSERT INTO "AuthProvider" (type, domain, "clientId", "clientSecret") VALUES ('Mastodon', $1, 'old', 'old')`,
      [domain]
    );
    const res = await api('GET', loginUrl('mastodon', domain));
    expect(res.headers.get('location')).toContain('client_id=client-id');
    expect(
      await sql(
        'SELECT "clientId", "redirectUrl" FROM "AuthProvider" WHERE domain = $1',
        [domain]
      )
    ).toEqual([
      {
        clientId: 'client-id',
        redirectUrl: `${SERVER_URL}/v1/auth/mastodon/callback/${domain}`
      }
    ]);
  });

  it('ユーザー名の形式を検証する', async () => {
    await api('GET', loginUrl('mastodon', MASTODON));
    await control('backend', {
      [`/host/${MASTODON}/api/v1/accounts/verify_credentials`]: {
        status: 200,
        body: { username: 'a@other.example.com' }
      }
    });
    const res = await api('POST', '/v1/auth/mastodon/token', {
      body: { domain: MASTODON, code: 'code-x' }
    });
    expect(res).toMatchObject({
      status: 400,
      body: { errorCode: 'invalid_response_from_provider' }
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
  const clientId = `${SERVER_URL}/v1/auth/misskey/client/${MISSKEY}`;
  const redirectUri = `${SERVER_URL}/v1/auth/misskey/callback/${MISSKEY}`;

  it('OAuth の認可画面へリダイレクトする', async () => {
    const res = await api('GET', loginUrl('misskey', MISSKEY));
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get('location') || '');
    expect(url.origin + url.pathname).toBe(
      `https://${MISSKEY}/oauth/authorize`
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:following read:account write:notes',
      state: STATE,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256'
    });
  });

  it('OAuth に対応していないサーバーではログインを始めない', async () => {
    const res = await api('GET', loginUrl('misskey', 'old.example.com'));
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?error=unsupported_server`
    );
  });

  it('client_id の URL でアプリの情報を返す', async () => {
    const res = await fetch(clientId);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain(`<link rel="redirect_uri" href="${redirectUri}">`);
    expect(html).toContain(
      `<a class="u-url p-name" href="${clientId}">KnzkLive2</a>`
    );

    const invalid = encodeURIComponent('"><b>.example.com');
    expect(
      await api('GET', `/v1/auth/misskey/client/${invalid}`)
    ).toMatchObject({ status: 404, body: { errorCode: 'not_found' } });
  });

  it('コールバックはフロントエンドへ code を渡す', async () => {
    const path = `/v1/auth/misskey/callback/${MISSKEY}?state=${STATE}&iss=https://${MISSKEY}`;
    const res = await api('GET', `${path}&code=abc`);
    expect(res.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?code=abc&state=${STATE}&domain=${MISSKEY}`
    );
    const denied = await api('GET', `${path}&error=access_denied`);
    expect(denied.headers.get('location')).toBe(
      `${MOCK_URL}/auth/callback?error=access_denied`
    );
  });

  it('code をトークンに交換し、refresh / revoke できる', async () => {
    const res = await api('POST', '/v1/auth/misskey/token', {
      body: {
        domain: MISSKEY,
        code: 'code-misaki',
        codeVerifier: CODE_VERIFIER
      }
    });
    expect(res.body).toEqual({
      misskeyToken: 'token-misaki',
      liveToken: expect.any(String)
    });
    expect((await recorded(`/host/${MISSKEY}/oauth/token`))[0].body).toEqual({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code: 'code-misaki',
      code_verifier: CODE_VERIFIER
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

  it('code_verifier の形式が正しくなければ外部に問い合わせない', async () => {
    const res = await api('POST', '/v1/auth/misskey/token', {
      body: { domain: MISSKEY, code: 'code-misaki', codeVerifier: 'short' }
    });
    expect(res.status).toBe(400);
    expect(await recordedByRequest()).toEqual([]);
  });
});

describe('mycroblog', () => {
  const clientId = `${SERVER_URL}/v1/auth/mycroblog/client/${MYCROBLOG}`;
  const redirectUri = `${SERVER_URL}/v1/auth/mycroblog/callback/${MYCROBLOG}`;
  const signIn = async (name: string) => {
    const { body } = await api('POST', '/v1/auth/mycroblog/token', {
      body: {
        domain: MYCROBLOG,
        code: `code-${name}`,
        codeVerifier: CODE_VERIFIER
      }
    });
    return body as { mycroblogToken: string; liveToken: string };
  };
  const refresh = (token: string) =>
    api('POST', '/v1/auth/mycroblog/refresh', {
      body: { domain: MYCROBLOG, token }
    });
  const post = (token: string) =>
    api('POST', '/v1/auth/mycroblog/statuses', {
      body: {
        domain: MYCROBLOG,
        token,
        text: 'hello #knzk',
        visibility: 'unlisted'
      }
    });
  const tokenRequests = async () =>
    (await recorded(`/host/${MYCROBLOG}/oauth/token`)).map(r => r.body);

  it('OAuth の認可画面へリダイレクトする', async () => {
    const res = await api('GET', loginUrl('mycroblog', MYCROBLOG));
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get('location') || '');
    expect(url.origin + url.pathname).toBe(
      `https://${MYCROBLOG}/oauth/authorize`
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:follows read:accounts write:statuses',
      state: STATE,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256'
    });
  });

  it('client_id の URL でアプリの情報を返す', async () => {
    const res = await api('GET', new URL(clientId).pathname);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.body).toMatchObject({
      client_id: clientId,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none'
    });
  });

  it('コールバックは応答したサーバーを確認する', async () => {
    const path = `/v1/auth/mycroblog/callback/${MYCROBLOG}?state=${STATE}&code=abc`;
    const res = await api('GET', `${path}&iss=https://${MYCROBLOG}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.body).toContain(
      `content="0;url=${MOCK_URL}/auth/callback?code=abc&amp;state=${STATE}&amp;domain=${MYCROBLOG}"`
    );
    const denied = await api(
      'GET',
      `/v1/auth/mycroblog/callback/${MYCROBLOG}?state=${STATE}&error=access_denied&iss=https://${MYCROBLOG}`
    );
    expect(denied.body).toContain(
      `content="0;url=${MOCK_URL}/auth/callback?error=access_denied"`
    );
    for (const iss of ['', '&iss=https://other.example.com']) {
      expect((await api('GET', path + iss)).status).toBe(400);
    }
  });

  it('ログインして投稿し、ログアウトすると使えなくなる', async () => {
    const name = uniqueName();
    const { mycroblogToken, liveToken } = await signIn(name);
    // mycroblog のトークンは渡さない
    expect(mycroblogToken).toMatch(/^[0-9a-f]{96}$/);
    expect(
      (await api('GET', '/v1/users/me', { token: liveToken })).body
    ).toMatchObject({
      account: `${name}@${MYCROBLOG}`,
      displayName: `${name} display`,
      avatarUrl: `https://${MYCROBLOG}/avatars/${name}.png`
    });

    expect((await post(mycroblogToken)).body).toEqual({ success: true });
    const [status] = await recorded(`/host/${MYCROBLOG}/api/v1/statuses`);
    expect(status.headers.authorization).toBe(`Bearer token-${name}`);
    expect(status.body).toEqual({
      text: 'hello #knzk',
      visibility: 'unlisted'
    });
    expect((await refresh(mycroblogToken)).status).toBe(200);

    await api('POST', '/v1/auth/mycroblog/revoke', {
      body: { domain: MYCROBLOG, mycroblogToken, liveToken }
    });
    expect(
      (await recorded(`/host/${MYCROBLOG}/oauth/revoke`))[0].body
    ).toMatchObject({ token: `refresh-${name}-0` });
    expect((await post(mycroblogToken)).status).toBe(401);
    expect((await refresh(mycroblogToken)).status).toBe(403);
    expect(
      (await api('GET', '/v1/users/me', { token: liveToken })).status
    ).toBe(401);
  });

  it('保存するデータに、そのまま使えるトークンを含めない', async () => {
    const name = uniqueName();
    const { mycroblogToken } = await signIn(name);
    const keys = redis('keys', 'mycroblogSession:*').split('\n');
    expect(keys.join()).not.toContain(mycroblogToken);
    for (const key of keys) {
      const value = Buffer.from(redis('get', key), 'base64').toString();
      expect(value).not.toContain(name);
    }
  });

  it('期限が切れていれば、同時に使われても1回ずつ順に更新する', async () => {
    const name = uniqueName('short');
    const { mycroblogToken } = await signIn(name);
    const results = await Promise.all(
      Array.from({ length: 3 }, () => post(mycroblogToken))
    );
    expect(results.map(r => r.status)).toEqual([200, 200, 200]);
    // 同じリフレッシュトークンを2回使うと、連携が取り消される
    expect((await tokenRequests()).slice(1)).toEqual(
      [0, 1, 2].map(i => ({
        grant_type: 'refresh_token',
        refresh_token: `refresh-${name}-${i}`,
        client_id: clientId
      }))
    );
  });

  it('連携が取り消されていれば、ログインし直してもらう', async () => {
    const { mycroblogToken } = await signIn(uniqueName('short'));
    await control('backend', {
      [`/host/${MYCROBLOG}/oauth/token`]: {
        status: 400,
        body: { error: 'invalid_grant' }
      }
    });
    expect(await post(mycroblogToken)).toMatchObject({
      status: 401,
      body: { errorCode: 'unauthorized' }
    });
    expect(await refresh(mycroblogToken)).toMatchObject({
      status: 403,
      body: { errorCode: 'user_not_found' }
    });
  });

  it('相手のサーバーが落ちているだけなら、連携を残す', async () => {
    const { mycroblogToken } = await signIn(uniqueName('short'));
    await control('backend', {
      [`/host/${MYCROBLOG}/oauth/token`]: { status: 503, body: {} }
    });
    expect(await refresh(mycroblogToken)).toMatchObject({
      status: 400,
      body: { errorCode: 'invalid_response_from_provider' }
    });
    await control('reset', {});
    expect((await refresh(mycroblogToken)).status).toBe(200);
  });
});

describe('リクエストの検証', () => {
  it.each([
    ['GET', '/v1/auth/server'],
    ['GET', '/v1/auth/mycroblog/login'],
    ['GET', `/v1/auth/mycroblog/callback/${MYCROBLOG}`],
    ['POST', '/v1/auth/mycroblog/token'],
    ['POST', '/v1/auth/mycroblog/refresh'],
    ['POST', '/v1/auth/mycroblog/statuses'],
    ['GET', '/v1/auth/mastodon/login'],
    ['GET', loginUrl('mastodon', '')],
    ['GET', `${loginUrl('mastodon', MASTODON)}&extra=1`],
    ['GET', `/v1/auth/mastodon/login?domain=${MASTODON}&state=short`],
    ['GET', `/v1/auth/mastodon/callback/${MASTODON}`],
    ['GET', `/v1/auth/mastodon/callback/${MASTODON}?code=abc`],
    ['GET', '/v1/auth/misskey/login'],
    ['GET', `/v1/auth/misskey/login?domain=${MISSKEY}&state=${STATE}`],
    ['GET', `/v1/auth/misskey/callback/${MISSKEY}`],
    [
      'GET',
      `/v1/auth/misskey/callback/${MISSKEY}?code=abc&state=${STATE}&iss=https://other.example.com`
    ],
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
    expect(
      await api('GET', '/v1/about', { headers: { Authorization: 'Bearer' } })
    ).toMatchObject({ status: 401, body: { errorCode: 'unauthorized' } });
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
