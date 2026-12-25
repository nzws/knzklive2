import { beforeEach, describe, expect, it } from 'vitest';
import {
  MASTODON,
  MISSKEY,
  MYCROBLOG,
  MOCK_URL,
  PORTS,
  SERVER_TOKEN
} from '../support/config.ts';
import {
  action,
  api,
  CODE_VERIFIER,
  control,
  createLive,
  login,
  loginAsStreamer,
  recorded,
  redis,
  sql,
  startedLive,
  until,
  uniqueName,
  waitForLiveRequest
} from '../support/helpers.ts';

beforeEach(() => control('reset', {}));

const push = (liveId: number, body: Record<string, unknown>) =>
  api('POST', '/v1/internals/push/action', {
    body: { liveId, serverToken: SERVER_TOKEN, ...body }
  });

describe('配信のライフサイクル', () => {
  it('作成 → プッシュ開始 → 公開 → 終了', async () => {
    const streamer = await loginAsStreamer();
    const { token } = streamer;
    const live = await createLive(streamer, {
      title: 'タイトル',
      description: '説明',
      hashtag: 'KnzkTag'
    });
    const publicUrl = `${MOCK_URL}/@${streamer.slug}/1`;
    expect(live).toEqual({
      id: expect.any(Number),
      idInTenant: 1,
      userId: streamer.id,
      title: 'タイトル',
      description: '説明',
      privacy: 'Public',
      sensitive: false,
      hashtag: 'KnzkTag',
      isPushing: false,
      publicUrl,
      tenant: {
        id: streamer.tenantId,
        slug: streamer.slug,
        ownerId: streamer.id
      },
      isRequiredFollowing: false,
      isRequiredFollower: false,
      isRecording: false
    });

    // 開始前は配信者にしか見えない
    expect(await api('GET', `/v1/lives/${live.id}`)).toMatchObject({
      status: 403,
      body: { errorCode: 'forbidden_live' }
    });
    expect((await api('GET', `/v1/lives/${live.id}`, { token })).body).toEqual(
      live
    );

    // 終わっていない配信があると作れない
    const duplicated = await api('POST', '/v1/streams', {
      token,
      body: {
        title: 'x',
        privacy: 'Public',
        sensitive: false,
        tenantId: streamer.tenantId,
        isRecording: false,
        config: {}
      }
    });
    expect(duplicated).toMatchObject({
      status: 400,
      body: { errorCode: 'live_not_ended' }
    });

    expect((await push(live.id, { action: 'stream:start' })).body).toEqual({
      success: true
    });

    expect((await action(streamer, live.id, 'publish')).body).toEqual({
      success: true
    });
    expect(await action(streamer, live.id, 'publish')).toMatchObject({
      status: 400,
      body: { message: '配信は開始済みです' }
    });
    const started = await api('GET', `/v1/lives/${live.id}`);
    expect(started.body).toEqual({
      ...live,
      isPushing: true,
      startedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/)
    });

    // Push サーバーとフロントエンドへの通知
    const startAction = await waitForLiveRequest(
      '/api/externals/v1/action',
      live.id
    );
    expect(startAction.body).toEqual({
      liveId: live.id,
      serverToken: SERVER_TOKEN,
      action: 'start',
      isRecording: false
    });
    const revalidate = await until(async () =>
      (await recorded('/api/revalidate')).find(r =>
        JSON.stringify(r.body).includes(`/${streamer.slug}/`)
      )
    );
    expect(revalidate.body).toEqual({
      data: {
        paths: [
          `/app/ja/tenants/${streamer.slug}/1`,
          `/app/en/tenants/${streamer.slug}/1`
        ]
      },
      signature: expect.any(String)
    });

    expect((await action(streamer, live.id, 'end')).body).toEqual({
      success: true
    });
    expect(await action(streamer, live.id, 'end')).toMatchObject({
      status: 400,
      body: { message: '配信は終了済みです' }
    });
    expect(await action(streamer, live.id, 'publish')).toMatchObject({
      status: 400,
      body: { message: '配信は終了済みです' }
    });
    await until(async () =>
      (await recorded('/api/externals/v1/action')).some(
        r =>
          (r.body as { liveId: number }).liveId === live.id &&
          (r.body as { action: string }).action === 'end'
      )
    );
    expect((await push(live.id, { action: 'stream:stop' })).status).toBe(200);
    expect((await api('GET', `/v1/lives/${live.id}`)).body).toMatchObject({
      isPushing: false,
      endedAt: expect.any(String)
    });

    // 次の配信は連番になる
    expect((await createLive(streamer)).idInTenant).toBe(2);
  });

  it('Push サーバーが応答しない間は、終了の指示を送り直す', async () => {
    const path = '/api/externals/v1/action';
    const streamer = await loginAsStreamer();
    const live = await createLive(streamer);
    const sent = async (name: string) =>
      (await recorded(path)).filter(r => {
        const body = r.body as { liveId: number; action: string };
        return body.liveId === live.id && body.action === name;
      }).length;

    await control('backend', { [path]: { status: 503, body: {} } });
    await action(streamer, live.id, 'publish');
    await until(() => sent('start'));
    await action(streamer, live.id, 'end');
    await until(() => sent('end'));

    const [starts, ends] = [await sent('start'), await sent('end')];
    await control('backend', { [path]: { status: 200, body: {} } });
    await until(async () => (await sent('end')) > ends);
    // 終了した後に、遅れて開始の指示を送らない
    await new Promise(resolve => setTimeout(resolve, 3000));
    expect(await sent('start')).toBe(starts);
    expect(await sent('end')).toBe(ends + 1);
  });

  it('プッシュ開始時にサムネイルを生成し、配信に設定する', async () => {
    const streamer = await loginAsStreamer();
    const live = await createLive(streamer);
    await push(live.id, { action: 'stream:start' });

    const thumbnail = await waitForLiveRequest(
      '/api/externals/v1/thumbnail',
      live.id
    );
    const body = thumbnail.body as {
      liveId: number;
      serverToken: string;
      signedUploadUrl: string;
    };
    expect(body).toEqual({
      liveId: live.id,
      serverToken: SERVER_TOKEN,
      signedUploadUrl: expect.any(String)
    });

    // Push サーバーはボディだけを PUT する。署名にそれ以外の値が必要だと失敗する
    const url = new URL(body.signedUploadUrl);
    expect(url.pathname).toMatch(
      new RegExp(
        `^/s3/static-bucket/live_thumbnails/${streamer.tenantId}/live/${live.id}_[0-9a-f-]{36}\\.png$`
      )
    );
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('x-amz-acl')).toBe('private');
    expect(
      [...url.searchParams.keys()].filter(k => /checksum/i.test(k))
    ).toEqual([]);

    const updated = await until(async () => {
      const { body } = await api('GET', `/v1/lives/${live.id}`, {
        token: streamer.token
      });
      return body.thumbnail && body;
    });
    expect(updated.thumbnail).toEqual({
      id: expect.any(Number),
      publicUrl: MOCK_URL + url.pathname
    });
  });

  it('同時に開始しても Webhook は1度だけ送る', async () => {
    const streamer = await loginAsStreamer();
    const webhookUrl = `https://hook.example.com/${streamer.slug}`;
    await api('PATCH', `/v1/tenants/${streamer.tenantId}`, {
      token: streamer.token,
      body: { config: { webhookUrl } }
    });
    const live = await createLive(streamer, { hashtag: '配信タグ_1' });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => action(streamer, live.id, 'publish'))
    );
    expect(results.map(r => r.status).sort((a, b) => a - b)).toEqual([
      200, 400, 400, 400, 400
    ]);
    await until(
      async () => (await recorded(`/host/hook.example.com/${streamer.slug}`))[0]
    );
    await new Promise(r => setTimeout(r, 300));
    expect(
      await recorded(`/host/hook.example.com/${streamer.slug}`)
    ).toHaveLength(1);
  });

  it('公開設定の配信は開始時に Webhook を送る', async () => {
    const streamer = await loginAsStreamer();
    const webhookUrl = `https://hook.example.com/${streamer.slug}`;
    await api('PATCH', `/v1/tenants/${streamer.tenantId}`, {
      token: streamer.token,
      body: { config: { webhookUrl } }
    });
    const live = await startedLive(streamer);
    const hook = await until(
      async () => (await recorded(`/host/hook.example.com/${streamer.slug}`))[0]
    );
    expect(hook.headers['content-type']).toBe('application/json');
    expect(hook.body).toMatchObject({
      type: 'live:started',
      live: { id: live.id, startedAt: expect.any(String) }
    });
  });
});

describe('作成・編集の検証', () => {
  it('作成時のセンシティブ設定を保存する', async () => {
    const live = await createLive(await loginAsStreamer(), { sensitive: true });
    expect(live.sensitive).toBe(true);
  });

  it('ハッシュタグなしで作成した配信を終了できる', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { hashtag: undefined });
    expect((await action(streamer, live.id, 'end')).status).toBe(200);
    // 非同期の処理でサーバーが落ちていないこと
    await new Promise(r => setTimeout(r, 300));
    expect((await api('GET', `/v1/lives/${live.id}`)).status).toBe(200);
  });

  it.each([
    [{ title: '' }],
    [{ title: 'a'.repeat(101) }],
    [{ description: 'a'.repeat(1001) }],
    [{ privacy: 'Hidden' }],
    [{ unknown: true }],
    [{ config: { unknown: true } }],
    [{ hashtag: 'a b' }],
    [{ hashtag: '@user' }],
    [{ sensitive: undefined }]
  ])('作成: %j は 400', async body => {
    const streamer = await loginAsStreamer();
    await expect(createLive(streamer, body)).rejects.toThrow('invalid_request');
  });

  it('他人のテナントやサムネイルは使えない', async () => {
    const streamer = await loginAsStreamer();
    const other = await loginAsStreamer();
    await expect(
      createLive(streamer, { tenantId: other.tenantId })
    ).rejects.toThrow('tenant_not_found');
    await expect(
      createLive(streamer, { customThumbnailId: 999999 })
    ).rejects.toThrow('not_found');
  });

  it('編集できるのは配信者だけ', async () => {
    const streamer = await loginAsStreamer();
    const other = await login();
    const live = await startedLive(streamer);
    const path = `/v1/streams/${live.id}`;

    expect(
      await api('PATCH', path, { token: other.token, body: { title: 'x' } })
    ).toMatchObject({ status: 403, body: { errorCode: 'forbidden' } });
    expect((await api('GET', path)).status).toBe(401);

    await api('PATCH', path, {
      token: streamer.token,
      body: {
        title: '新しい',
        sensitive: true,
        config: { preferThumbnailType: 'custom' }
      }
    });
    const { body } = await api('GET', path, { token: streamer.token });
    expect(body).toEqual({
      live: {
        ...live,
        title: '新しい',
        sensitive: true,
        startedAt: expect.any(String),
        config: {
          preferThumbnailType: 'custom',
          isRequiredFollowing: false,
          isRequiredFollower: false
        }
      },
      stats: { kbps: { recv_30s: 0, send_30s: 0 } }
    });
  });
});

describe('公開範囲', () => {
  const find = (slug: string, token?: string) =>
    api('GET', `/v1/lives/find/${slug}/1`, { token });

  it('Private はログインが必要', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { privacy: 'Private' });
    expect((await find(streamer.slug)).body).toEqual({
      id: live.id,
      isAccessible: false,
      privacy: 'Private',
      isRequiredFollowing: false,
      isRequiredFollower: false
    });
    expect((await api('GET', `/v1/lives/${live.id}/comments`)).status).toBe(
      403
    );

    const viewer = await login();
    expect((await find(streamer.slug, viewer.token)).body).toMatchObject({
      isAccessible: true,
      live: { id: live.id }
    });
  });

  it.each([
    ['isRequiredFollowing', { following: true, followed_by: false }, true],
    ['isRequiredFollowing', { following: false, followed_by: true }, false],
    ['isRequiredFollower', { following: false, followed_by: true }, true],
    ['isRequiredFollower', { following: true, followed_by: false }, false]
  ])('%s: %j なら閲覧可否は %s', async (config, relation, expected) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      privacy: 'Private',
      config: { [config]: true }
    });
    const viewer = await login();
    await control('relations', { [viewer.name]: relation });
    expect((await find(streamer.slug, viewer.token)).body.isAccessible).toBe(
      false
    );

    const check = await api('POST', `/v1/lives/${live.id}/check-relation`, {
      token: viewer.token,
      body: { mastodonToken: `token-${viewer.name}` }
    });
    expect(check.body).toEqual({ success: expected });
    expect((await find(streamer.slug, viewer.token)).body.isAccessible).toBe(
      expected
    );
    expect(
      (await recorded(`/host/${MASTODON}/api/v1/accounts/relationships`))[0]
        .query
    ).toEqual({ id: `internal-${streamer.name}@${MASTODON}` });
  });

  it('本人のトークンでなければフォロー関係を確認しない', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      privacy: 'Private',
      config: { isRequiredFollowing: true }
    });
    const [viewer, follower] = [await login(), await login()];
    await control('relations', {
      [follower.name]: { following: true, followed_by: false }
    });
    const check = await api('POST', `/v1/lives/${live.id}/check-relation`, {
      token: viewer.token,
      body: { mastodonToken: `token-${follower.name}` }
    });
    expect(check).toMatchObject({
      status: 401,
      body: { errorCode: 'unauthorized' }
    });
    expect(
      await recorded(`/host/${MASTODON}/api/v1/accounts/relationships`)
    ).toEqual([]);
  });

  it('Misskey ユーザーのフォロー関係も確認できる', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      privacy: 'Private',
      config: { isRequiredFollowing: true }
    });
    const { body } = await api('POST', '/v1/auth/misskey/token', {
      body: {
        domain: MISSKEY,
        code: 'code-misaki',
        codeVerifier: CODE_VERIFIER
      }
    });
    await control('relations', {
      misaki: { following: true, followed_by: false }
    });
    const check = await api('POST', `/v1/lives/${live.id}/check-relation`, {
      token: body.liveToken,
      body: { misskeyToken: body.misskeyToken }
    });
    expect(check.body).toEqual({ success: true });
  });

  it('mycroblog ユーザーのフォロー関係も確認できる', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      privacy: 'Private',
      config: { isRequiredFollowing: true }
    });
    const { body } = await api('POST', '/v1/auth/mycroblog/token', {
      body: {
        domain: MYCROBLOG,
        code: 'code-myco',
        codeVerifier: CODE_VERIFIER
      }
    });
    await control('relations', {
      myco: { following: true, followed_by: false }
    });
    const check = await api('POST', `/v1/lives/${live.id}/check-relation`, {
      token: body.liveToken,
      body: { mycroblogToken: body.mycroblogToken }
    });
    expect(check.body).toEqual({ success: true });
  });

  it('未ログインの check-relation は公開配信でのみ成功する', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { privacy: 'Private' });
    const path = `/v1/lives/${live.id}/check-relation`;
    expect((await api('POST', path, { body: {} })).body).toEqual({
      success: false
    });
    await api('PATCH', `/v1/streams/${live.id}`, {
      token: streamer.token,
      body: { privacy: 'Public' }
    });
    expect((await api('POST', path, { body: {} })).body).toEqual({
      success: true
    });
  });

  it('explore には公開中の Public 配信だけが載る', async () => {
    const [pub, priv, hiddenTenant, notStarted] = await Promise.all([
      loginAsStreamer(uniqueName('pub')),
      loginAsStreamer(uniqueName('priv')),
      loginAsStreamer(uniqueName('hid')),
      loginAsStreamer(uniqueName('not'))
    ]);
    await api('PATCH', `/v1/tenants/${hiddenTenant.tenantId}`, {
      token: hiddenTenant.token,
      body: { config: { exploreInOtherTenants: false } }
    });
    const visible = await startedLive(pub);
    const others = [
      await startedLive(priv, { privacy: 'Private' }),
      await startedLive(hiddenTenant),
      await createLive(notStarted)
    ].map(l => l.id);

    const { body } = await api('GET', '/v1/lives/explore');
    const ids = body.map((l: { id: number }) => l.id);
    expect(ids).toContain(visible.id);
    expect(ids.filter((id: number) => others.includes(id))).toEqual([]);
    expect(
      body.find((l: { id: number }) => l.id === visible.id).watchingCurrentCount
    ).toBe(0);
  });
});

describe('視聴', () => {
  it('プッシュ中だけ視聴 URL を返す', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    const path = `/v1/lives/${live.id}/url`;
    expect(await api('GET', path)).toMatchObject({
      status: 403,
      body: { errorCode: 'forbidden_live' }
    });

    await push(live.id, { action: 'stream:start' });
    const { body } = await api('GET', path);
    const [{ watchToken }] = await sql(
      'SELECT "watchToken" FROM "Live" WHERE id = $1',
      [live.id]
    );
    const token = new URL(body.flvHttp).searchParams.get('token');
    const host = `127.0.0.1:${PORTS.mock}`;
    const id = `${live.id}_${watchToken}`;
    expect(body).toEqual({
      flvWs: `ws://${host}/api/externals/websocket/v1/stream-watch/${live.id}?watchToken=${watchToken}&token=${token}`,
      flvHttp: `http://${host}/streaming/live/${id}.flv?token=${token}`,
      hlsHq: `http://${host}/static/live/${id}/high/stream.m3u8?token=${token}`,
      hlsLq: `http://${host}/static/live/${id}/low/stream.m3u8?token=${token}`,
      audio: `http://${host}/static/live/${id}/audio/stream.m3u8?token=${token}`
    });
  });

  it('配信者向けのプッシュ URL とその検証', async () => {
    const streamer = await loginAsStreamer();
    const live = await createLive(streamer);
    const { body } = await api('GET', `/v1/streams/${live.id}/url`, {
      token: streamer.token
    });
    expect(body.rtmp).toMatchObject({
      unsecure_url: 'rtmp://127.0.0.1/live',
      secure_url: 'rtmps://127.0.0.1:1936/live'
    });
    const [, watchToken, pushToken] = /^\d+_([0-9a-f]{96})\?token=(.+)$/.exec(
      body.rtmp.streamKey
    )!;
    expect(body.websocket.url).toBe(
      `ws://127.0.0.1:${PORTS.mock}/api/externals/websocket/v1/stream-push/${live.id}?token=${pushToken}&watchToken=${watchToken}`
    );

    const check = (body: Record<string, unknown>) =>
      api('POST', '/v1/internals/push/check-token', {
        body: {
          liveId: live.id,
          watchToken,
          pushToken,
          serverToken: SERVER_TOKEN,
          ...body
        }
      });
    expect((await check({})).body).toEqual({ success: true });
    expect((await check({ pushToken: 'x' })).status).toBe(400);
    expect((await check({ watchToken: 'x' })).status).toBe(400);
    expect((await check({ liveId: 999999 })).status).toBe(400);
    expect(await check({ serverToken: '' })).toMatchObject({ status: 403 });

    // 配信用に発行したトークンだけを受け付ける
    await push(live.id, { action: 'stream:start' });
    const play = await api('GET', `/v1/lives/${live.id}/url`, {
      token: streamer.token
    });
    const playToken = new URL(play.body.flvHttp).searchParams.get('token');
    expect((await check({ pushToken: playToken })).status).toBe(400);
    const { body: other } = await api(
      'GET',
      `/v1/streams/${(await createLive(await loginAsStreamer())).id}/url`,
      { token: streamer.token }
    );
    expect(other).toMatchObject({ errorCode: 'forbidden_live' });
    expect(await check({ serverToken: 'x' })).toMatchObject({
      status: 403,
      body: { errorCode: 'forbidden' }
    });

    // 公開鍵で検証できる JWT であること
    const jwk = (await api('GET', '/v1/internals/edge/jwt')).body;
    expect(jwk).toMatchObject({
      alg: 'PS256',
      issuer: 'github.com/nzws/knzklive2',
      publicKey: { kty: 'RSA' }
    });
    expect(jwk.publicKey).not.toHaveProperty('d');
    const [header, payload] = pushToken
      .split('.')
      .map(x => Buffer.from(x, 'base64url').toString());
    expect(JSON.parse(header)).toEqual({ alg: 'PS256' });
    const claims = JSON.parse(payload);
    expect(claims).toEqual({
      type: 'push',
      liveId: live.id,
      iss: 'github.com/nzws/knzklive2',
      sub: 'edge',
      iat: expect.any(Number),
      exp: claims.iat + 60 * 60 * 24
    });
  });

  it('視聴者数を IP ごとに数え、終了時に合計を保存する', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    const count = async (ip: string) =>
      (
        await api('GET', `/v1/lives/${live.id}/count`, {
          headers: { 'CF-Connecting-IP': ip }
        })
      ).body;
    expect(await count('192.0.2.1')).toEqual({ current: 1, sum: 1 });
    expect(await count('192.0.2.1')).toEqual({ current: 1, sum: 1 });
    expect(await count('192.0.2.2')).toEqual({ current: 2, sum: 2 });
    // 同じ回線の IPv6 はまとめて数える
    expect(await count('2001:db8::1')).toEqual({ current: 3, sum: 3 });
    expect(await count('2001:db8::2')).toEqual({ current: 3, sum: 3 });
    redis('hdel', `liveWatching:${live.id}`, '2001:db8:0:0::/64');

    // 視聴をやめた扱い
    redis('hset', `liveWatching:${live.id}`, '192.0.2.1', '-1');
    expect(await count('192.0.2.2')).toEqual({ current: 1, sum: 2 });

    await action(streamer, live.id, 'end');
    expect((await api('GET', `/v1/lives/${live.id}`)).body).toMatchObject({
      watchingSumCount: 2
    });
    expect(await count('192.0.2.3')).toEqual({
      errorCode: 'live_already_ended'
    });
    expect(redis('exists', `liveWatching:${live.id}`)).toBe('0');
  });

  it('heartbeat の統計が配信者に見える', async () => {
    const streamer = await loginAsStreamer();
    const live = await createLive(streamer);
    const video = {
      codec: 'H264',
      profile: 'High',
      level: 'Other',
      width: 1920,
      height: 1080
    };
    const audio = {
      codec: 'AAC',
      sample_rate: 44100,
      channel: 2,
      profile: 'LC'
    };
    const res = await push(live.id, {
      action: 'stream:heartbeat',
      stats: { kbps: { recv_30s: 100, send_30s: 200 }, video, audio, extra: 1 }
    });
    expect(res.body).toEqual({ success: true });
    const { body } = await api('GET', `/v1/streams/${live.id}`, {
      token: streamer.token
    });
    expect(body.stats).toEqual({
      kbps: { recv_30s: 100, send_30s: 200 },
      video,
      audio
    });
    expect((await push(live.id, { action: 'stream:heartbeat' })).status).toBe(
      400
    );
    expect((await push(live.id, { action: 'unknown' })).status).toBe(400);
  });
});

describe('録画', () => {
  it('録画完了 → 変換依頼 → 再生', async () => {
    const streamer = await loginAsStreamer();
    const { token } = streamer;
    const live = await createLive(streamer, { isRecording: true });
    await push(live.id, { action: 'stream:start' });
    await action(streamer, live.id, 'publish');
    await push(live.id, { action: 'stream:stop' });
    await action(streamer, live.id, 'end');
    const path = `/v1/videos/${live.id}`;

    expect(
      await api('POST', `/v1/streams/${live.id}/recording`, { token })
    ).toMatchObject({
      status: 400,
      body: { message: 'オリジナルデータが準備中か存在しません' }
    });

    await push(live.id, { action: 'record:processing' });
    expect((await push(live.id, { action: 'record:done' })).status).toBe(400);
    await push(live.id, {
      action: 'record:done',
      recordingKey: 'recordings/1.mp4',
      fileSize: '9007199254740993'
    });

    const publish = await waitForLiveRequest(
      '/api/externals/v1/recording/publish',
      live.id
    );
    const body = publish.body as Record<string, string>;
    expect(body).toMatchObject({
      liveId: live.id,
      serverToken: SERVER_TOKEN,
      originalBytes: '9007199254740993'
    });
    const url = new URL(body.downloadUrl);
    expect(url.pathname).toBe('/s3/video-bucket/recordings/1.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');

    const signal = (data: Record<string, unknown>) =>
      api('POST', '/v1/internals/video/signal', {
        body: { liveId: live.id, serverToken: SERVER_TOKEN, ...data }
      });
    await signal({ action: 'record:processing' });
    expect((await api('GET', path)).body.url).toEqual({});
    await signal({ action: 'record:done', type: 'hq' });
    await signal({ action: 'record:done', cacheSize: '9007199254740993' });

    const { body: video } = await api('GET', path);
    expect(video).toEqual({
      url: {
        hlsHq: expect.stringContaining(
          `http://127.0.0.1:${PORTS.mock}/static/${live.id}_`
        )
      },
      isCacheDeleted: false,
      isOriginalDeleted: false,
      watchCount: 0,
      timestamps: [
        {
          startedAt: expect.any(String),
          endedAt: expect.any(String),
          duration: expect.any(Number)
        }
      ]
    });

    const event = { status: 'playing', seek: 1.5 };
    expect((await api('POST', `${path}/event`, { body: event })).body).toEqual({
      success: true
    });
    expect((await api('GET', path)).body.watchCount).toBe(1);
    expect(
      (await api('POST', `${path}/event`, { body: { ...event, seek: -1 } }))
        .status
    ).toBe(400);

    await signal({ action: 'record:deleted' });
    expect((await api('GET', path)).body).toMatchObject({
      url: {},
      isCacheDeleted: true
    });
  });

  it('録画していない配信は 404', async () => {
    const live = await startedLive(await loginAsStreamer());
    expect(await api('GET', `/v1/videos/${live.id}`)).toMatchObject({
      status: 404,
      body: { errorCode: 'recording_not_found' }
    });
  });
});
