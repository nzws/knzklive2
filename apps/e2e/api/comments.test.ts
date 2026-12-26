import type { Socket } from 'node:net';
import { beforeEach, describe, expect, it } from 'vitest';
import { MASTODON, MOCK_URL, SERVER_URL } from '../support/config.ts';
import {
  action,
  api,
  connect,
  control,
  login,
  loginAsStreamer,
  redis,
  sql,
  startedLive,
  uniqueName,
  until
} from '../support/helpers.ts';

beforeEach(() => control('reset', {}));

type Message = { type?: string; data?: { id: number }[] & { id: number } };

const watch = (liveId: number, query = '') =>
  connect(
    `${SERVER_URL.replace('http', 'ws')}/websocket/v1/live/${liveId}${query}`
  );

const comment = (liveId: number, token: string, content: string) =>
  api('POST', `/v1/lives/${liveId}/comments`, { token, body: { content } });

describe('コメント', () => {
  it('投稿・一覧・リアルタイム配信・削除', async () => {
    const streamer = await loginAsStreamer();
    const viewer = await login();
    const live = await startedLive(streamer);
    const { body: past } = await comment(live.id, viewer.token, ' 過去 ');
    expect(past).toEqual({
      id: expect.any(Number),
      liveId: live.id,
      userId: viewer.id,
      createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
      content: '過去',
      isDeleted: false,
      isHidden: false
    });

    const ws = await watch(live.id);
    expect(await ws.next((m: Message) => m.type === 'comment:created')).toEqual(
      {
        type: 'comment:created',
        data: [past]
      }
    );

    const { body: fresh } = await comment(live.id, viewer.token, '新しい');
    await ws.next((m: Message) => m.data?.[0]?.id === fresh.id);

    ws.socket.send('ping');
    await ws.next((m: unknown) => m === 'pong');

    expect((await api('GET', `/v1/lives/${live.id}/comments`)).body).toEqual([
      fresh,
      past
    ]);

    // 続きから接続
    const resumed = await watch(live.id, `?commentAfter=${past.id}`);
    expect(await resumed.next(() => true)).toMatchObject({ data: [fresh] });

    const remove = (id: number, token: string) =>
      api('DELETE', `/v1/lives/${live.id}/comments?commentId=${id}`, { token });
    expect((await remove(past.id, (await login()).token)).status).toBe(403);

    // 本人が消すと削除、配信者が消すと非表示
    expect((await remove(past.id, viewer.token)).body).toEqual({
      success: true
    });
    await ws.next(
      (m: Message) => m.type === 'comment:deleted' && m.data?.id === past.id
    );
    await remove(fresh.id, streamer.token);
    await ws.next(
      (m: Message) => m.type === 'comment:hidden' && m.data?.id === fresh.id
    );
    // 非表示のコメントは配信者だけが確認できる
    const path = `/v1/lives/${live.id}/comments`;
    expect((await api('GET', path, { token: streamer.token })).body).toEqual([
      { ...fresh, isHidden: true }
    ]);
    expect((await api('GET', path)).body).toEqual([]);
    expect((await api('GET', path, { token: viewer.token })).body).toEqual([]);

    ws.socket.close();
    resumed.socket.close();
  });

  it('配信情報の更新もリアルタイムに届く', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    const ws = await watch(live.id);
    await ws.next(() => true);
    await api('PATCH', `/v1/streams/${live.id}`, {
      token: streamer.token,
      body: { title: '変更後' }
    });
    expect(
      await ws.next((m: Message) => m.type === 'live:update')
    ).toMatchObject({ data: { id: live.id, title: '変更後' } });
    ws.socket.close();
  });

  it('公開範囲が変わって見られなくなったら切断する', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    const guest = await watch(live.id);
    const user = await watch(live.id, `?token=${(await login()).token}`);
    await guest.next(() => true);
    await user.next(() => true);
    await api('PATCH', `/v1/streams/${live.id}`, {
      token: streamer.token,
      body: { privacy: 'Private' }
    });
    await comment(live.id, streamer.token, '変更後');
    await until(() => guest.isClosed());
    expect(guest.messages).toEqual([
      { type: 'comment:created', data: [] },
      { error: 'forbidden_live' }
    ]);
    await user.next((m: Message) => m.type === 'live:update');
    expect(user.isClosed()).toBe(false);
    user.socket.close();
  });

  it('Redis との接続が切れたら、つなぎ直してもらう', async () => {
    const live = await startedLive(await loginAsStreamer());
    const ws = await watch(live.id);
    await ws.next(() => true);
    redis('client', 'kill', 'type', 'pubsub');
    await until(() => ws.isClosed());

    const viewer = await login();
    const resumed = await watch(live.id);
    await resumed.next(() => true);
    const { body } = await comment(live.id, viewer.token, '再開後');
    await resumed.next((m: Message) => m.data?.[0]?.id === body.id);
    resumed.socket.close();
  });

  it('短時間に続けて投稿できる数を制限する', async () => {
    const live = await startedLive(await loginAsStreamer());
    const viewer = await login();
    const results = await Promise.all(
      Array.from({ length: 45 }, (_, i) =>
        comment(live.id, viewer.token, `${i}`)
      )
    );
    const allowed = results.filter(r => r.status === 200).length;
    // 集計の区切りをまたぐと、最大で2回分になる
    expect(allowed).toBeGreaterThanOrEqual(20);
    expect(allowed).toBeLessThanOrEqual(40);
    expect(results.filter(r => r.status === 429)).toHaveLength(45 - allowed);
  });

  it('入力と権限を検証する', async () => {
    const streamer = await loginAsStreamer();
    const viewer = await login();
    const live = await startedLive(streamer);
    const path = `/v1/lives/${live.id}/comments`;

    expect((await api('POST', path, { body: { content: 'a' } })).status).toBe(
      401
    );
    expect((await comment(live.id, viewer.token, '   ')).status).toBe(400);
    expect((await comment(live.id, viewer.token, 'a'.repeat(101))).status).toBe(
      400
    );
    expect((await comment(live.id, viewer.token, 'a'.repeat(100))).status).toBe(
      200
    );
    expect((await comment(999999, viewer.token, 'a')).status).toBe(404);
  });

  it('接続できない場合は理由を返して閉じる', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { privacy: 'Private' });
    const viewer = await login();

    const cases: [number, string, string][] = [
      [999999, '', 'live_not_found'],
      [live.id, '', 'forbidden_live'],
      [live.id, '?token=bad', 'invalid_token'],
      [2 ** 31, '', 'live_not_found'],
      [live.id, '?commentAfter=x', 'invalid_comment_after']
    ];
    for (const [id, query, error] of cases) {
      const ws = await watch(id, query);
      expect(await ws.next(() => true)).toEqual({ error });
      await until(() => ws.isClosed());
    }

    const invalid = await connect(
      `${SERVER_URL.replace('http', 'ws')}/unknown`
    );
    expect(await invalid.next(() => true)).toEqual({ error: 'invalid_path' });

    const ok = await watch(live.id, `?token=${viewer.token}`);
    expect(await ok.next(() => true)).toEqual({
      type: 'comment:created',
      data: []
    });
    ok.socket.close();
  });

  it('接続ごとに独立して切断される', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    const viewer = await watch(live.id);

    const broken = await watch(live.id);
    // クライアントからのフレームはマスクが必要
    (broken.socket as unknown as { _socket: Socket })._socket.write(
      Buffer.from([0x81, 0x01, 0x61])
    );
    await until(() => broken.isClosed());

    await api('POST', `/v1/lives/${live.id}/comments`, {
      token: streamer.token,
      body: { content: 'まだ届く' }
    });
    await viewer.next(m => m.data?.[0]?.content === 'まだ届く');
    viewer.socket.close();
  });

  it('コメントビューワーの URL はログインなしで読める', async () => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { privacy: 'Private' });
    const { body } = await api(
      'GET',
      `/v1/streams/${live.id}/comment-viewer-url`,
      { token: streamer.token }
    );
    const url = new URL(body.url);
    expect(url.origin + url.pathname).toBe(`${MOCK_URL}/embed/comment`);
    expect(url.searchParams.get('liveId')).toBe(String(live.id));

    const token = url.searchParams.get('viewerToken');
    const comments = `/v1/lives/${live.id}/comments`;
    expect((await api('GET', `${comments}?viewerToken=${token}`)).status).toBe(
      200
    );
    expect((await api('GET', `${comments}?viewerToken=bad`)).status).toBe(403);
    const other = await startedLive(await loginAsStreamer());
    expect(
      (await api('GET', `/v1/lives/${other.id}/comments?viewerToken=${token}`))
        .status
    ).toBe(403);

    const ws = await watch(live.id, `?token=${token}`);
    expect(await ws.next(() => true)).toMatchObject({ data: [] });
    ws.socket.close();
  });
});

describe('オートモデレーション', () => {
  const addRule = (
    streamer: { tenantId: number; token: string },
    type: string,
    value: string
  ) =>
    api('POST', `/v1/tenants/${streamer.tenantId}/auto-mod`, {
      token: streamer.token,
      body: { type, value }
    });

  it('テキストは部分一致で隠し、過去のコメントにも適用する', async () => {
    const streamer = await loginAsStreamer();
    const viewer = await login();
    const live = await startedLive(streamer);
    const { body: past } = await comment(live.id, viewer.token, 'This is SPAM');
    expect(past.isHidden).toBe(false);

    await addRule(streamer, 'Text', 'spam');
    const list = await api('GET', `/v1/lives/${live.id}/comments`, {
      token: streamer.token
    });
    expect(list.body[0]).toMatchObject({ id: past.id, isHidden: true });

    const forViewer = await watch(live.id);
    const forStreamer = await watch(live.id, `?token=${streamer.token}`);
    await forViewer.next(() => true);
    await forStreamer.next(() => true);
    await new Promise(r => setTimeout(r, 200));

    const { body: hidden } = await comment(live.id, viewer.token, 'spammer');
    expect(hidden.isHidden).toBe(true);
    const { body: ok } = await comment(live.id, viewer.token, 'ok');
    expect(ok.isHidden).toBe(false);

    const created = (id: number) => (m: Message) =>
      m.type === 'comment:created' && JSON.stringify(m.data).includes(`${id}`);
    await forStreamer.next(created(hidden.id));
    await forViewer.next(created(ok.id));
    expect(JSON.stringify(forViewer.messages)).not.toContain('spammer');
    forViewer.socket.close();
    forStreamer.socket.close();
  });

  it('アカウントとドメインで隠せる', async () => {
    const streamer = await loginAsStreamer();
    const [a, b] = [await login(), await login()];
    const live = await startedLive(streamer);
    await addRule(streamer, 'Account', `${a.name}@${MASTODON}`);
    expect((await comment(live.id, a.token, 'x')).body.isHidden).toBe(true);
    expect((await comment(live.id, b.token, 'x')).body.isHidden).toBe(false);
    await addRule(streamer, 'Domain', 'example.com');
    expect((await comment(live.id, b.token, 'x')).body.isHidden).toBe(true);
  });
});

describe('Mastodon ストリーミング', () => {
  type Sent = { type: string; tag?: string; url?: string };
  const waitMessage = (predicate: (message: Sent) => boolean) =>
    until(async () =>
      ((await control('streaming/messages')) as Sent[]).find(predicate)
    );
  const send = (event: string, payload: unknown) =>
    control('streaming/send', { event, payload });
  const status = (tag: string, id: string, extra = {}) =>
    JSON.stringify({
      id,
      content: '<p>こんにちは <a href="#">#tag</a></p>',
      url: `https://remote.example.com/@bob/${id}`,
      visibility: 'public',
      tags: [{ name: tag, url: '' }],
      account: {
        acct: 'bob@remote.example.com',
        username: 'bob',
        display_name: 'Bob',
        avatar_static: 'https://remote.example.com/bob.png'
      },
      ...extra
    });

  it('ハッシュタグの投稿がコメントになり、削除も同期される', async () => {
    const connected = await waitMessage(m => m.type === '__connected');
    expect(connected.url).toBe(
      '/api/v1/streaming/?access_token=streaming-token'
    );

    const tag = uniqueName('Tag');
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, { hashtag: tag });
    expect(await waitMessage(m => m.tag === tag.toLowerCase())).toEqual({
      type: 'subscribe',
      stream: 'hashtag',
      tag: tag.toLowerCase()
    });

    const ws = await watch(live.id);
    await ws.next(() => true);
    // 公開されていない投稿はコメントにしない
    const hiddenIds = [uniqueName('0'), uniqueName('0')];
    await send('update', status(tag, hiddenIds[0], { visibility: 'private' }));
    await send('update', status(tag, hiddenIds[1], { visibility: 'direct' }));
    const id = uniqueName('1');
    await send('update', status(tag, id));
    const { data } = await ws.next((m: Message) => !!m.data?.[0]);
    expect(data).toEqual([
      expect.objectContaining({
        content: 'こんにちは #tag',
        sourceUrl: `https://remote.example.com/@bob/${id}`,
        isHidden: false
      })
    ]);
    expect((await api('GET', `/v1/users/${data[0].userId}`)).body).toEqual({
      id: data[0].userId,
      account: 'bob@remote.example.com',
      displayName: 'Bob',
      avatarUrl: 'https://remote.example.com/bob.png',
      url: 'https://remote.example.com/@bob'
    });

    // 長い投稿は切り詰める。同じサーバーのユーザーにはドメインを補う
    const longId = uniqueName('2');
    await send(
      'update',
      status(tag, longId, {
        content: 'あ'.repeat(150),
        account: { acct: 'local', username: 'local' }
      })
    );
    const long = await ws.next((m: Message) =>
      JSON.stringify(m).includes(`あ`.repeat(100))
    );
    expect(long.data[0].content).toBe('あ'.repeat(100) + '...');
    expect(
      (await api('GET', `/v1/users/${long.data[0].userId}`)).body.account
    ).toBe(`local@${MASTODON}`);

    await send('delete', id);
    await until(async () => {
      const { body } = await api('GET', `/v1/lives/${live.id}/comments`);
      return body.length === 1;
    });

    expect(
      await sql('SELECT id FROM "Comment" WHERE "sourceId" = ANY($1)', [
        hiddenIds
      ])
    ).toEqual([]);

    await action(streamer, live.id, 'end');
    await waitMessage(
      m => m.type === 'unsubscribe' && m.tag === tag.toLowerCase()
    );
    ws.socket.close();
  });

  it('切断されても再接続し、購読し直す', async () => {
    const tag = uniqueName('re');
    await startedLive(await loginAsStreamer(), { hashtag: tag });
    await waitMessage(m => m.tag === tag);
    const count = async () =>
      ((await control('streaming/messages')) as Sent[]).filter(
        m => m.type === 'subscribe' && m.tag === tag
      ).length;
    const before = await count();
    await control('streaming/disconnect', {});
    await until(async () => (await count()) > before);
  });
});
