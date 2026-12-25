import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createFakeFfmpeg,
  isAlive,
  mask,
  normalize
} from '../support/agent.ts';
import { MOCK_URL, PORTS, SERVER_TOKEN } from '../support/config.ts';
import {
  api,
  connect,
  control,
  createLive,
  loginAsStreamer,
  recorded,
  request,
  until
} from '../support/helpers.ts';
import { startAgent, stopAll } from '../support/process.ts';

const stats = {
  kbps: { recv_30s: 1, send_30s: 2 },
  video: {
    codec: 'H264',
    profile: 'High',
    level: 'Other',
    width: 1920,
    height: 1080
  },
  audio: null
};

/** 本物の server が発行した公開鍵とトークンで検証させる */
const issueToken = async () => {
  const jwk = (await api('GET', '/v1/internals/edge/jwt')).body;
  await control('backend', {
    '/v1/internals/edge/jwt': { status: 200, body: jwk }
  });
  const streamer = await loginAsStreamer();
  const live = await createLive(streamer);
  const { body } = await api('GET', `/v1/streams/${live.id}/url`, {
    token: streamer.token
  });
  const [, watchToken, token] = /^\d+_(\w+)\?token=(.+)$/.exec(
    body.rtmp.streamKey
  )!;
  return { liveId: live.id as number, watchToken, token };
};

const signals = async (liveId: number) =>
  (await recorded('/v1/internals/push/action'))
    .map(r => r.body as { liveId: number; action: string; stats?: unknown })
    .filter(b => b.liveId === liveId);

const waitForSignal = (liveId: number, action: string) =>
  until(async () => (await signals(liveId)).find(s => s.action === action));

const RTMP = 'rtmp://localhost:1935/live';
const DIR = '/tmp/knzklive/static/live';
const port = PORTS.pushServerless;

describe('push-serverless', () => {
  const fake = createFakeFfmpeg('push-serverless');
  const base = `http://localhost:${port}`;
  const call = (path: string, body: unknown) =>
    request(base, 'POST', path, { body });

  beforeAll(async () => {
    await control('reset', {});
    await control('srs-stream', stats);
    await startAgent(
      'push-serverless',
      'apps/push-serverless/dist/index.js',
      port,
      {
        FFMPEG_PATH: fake.path,
        SRS_ENDPOINT: MOCK_URL,
        DISABLE_AUTO_SLEEP: 'true',
        ...fake.env
      }
    );
  });

  const publish = (
    id: number,
    watchToken: string,
    token: string,
    clientId = 'client1'
  ) =>
    call('/api/v1/on_publish', {
      action: 'on_publish',
      client_id: clientId,
      stream: `${id}_${watchToken}`,
      stream_id: 'stream1',
      param: `?token=${token}`
    });

  it('配信開始で変換を始め、終了で止める', async () => {
    const { liveId, watchToken, token } = await issueToken();
    const id = `${liveId}_${watchToken}`;

    const res = await publish(liveId, watchToken, token);
    expect(res).toMatchObject({
      status: 200,
      body: { code: 0, message: 'OK' }
    });
    expect(
      (await recorded('/v1/internals/push/check-token')).at(-1)?.body
    ).toEqual({
      liveId,
      watchToken,
      pushToken: token,
      serverToken: SERVER_TOKEN
    });
    await waitForSignal(liveId, 'stream:start');

    const low = await fake.waitForRun(`${DIR}/${id}/low/stream.m3u8`);
    const internalToken = /token=(\w{64})$/.exec(
      low.args[low.args.indexOf('-i') + 1]
    )?.[1];
    const source = `${RTMP}/${id}?token=${internalToken}`;
    const inputOptions = [
      '-re',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-i',
      source,
      '-y'
    ];
    expect(
      mask(normalize(low.args), { [source]: '<source>', [id]: '<id>' })
    ).toMatchSnapshot(`push-serverless-low`);
    expect(low.args.slice(0, inputOptions.length)).toEqual(inputOptions);

    const audio = await fake.waitForRun(`${DIR}/${id}/audio/stream.m3u8`);
    expect(
      mask(normalize(audio.args), {
        [source]: '<source>',
        [id]: '<id>'
      })
    ).toMatchSnapshot(`push-serverless-audio`);
    const pids = [low.pid, audio.pid];

    const high = await fake.waitForRun(`${DIR}/${id}/high/stream.m3u8`);
    expect(
      mask(normalize(high.args), {
        [source]: '<source>',
        [id]: '<id>'
      })
    ).toMatchSnapshot(`push-serverless-high`);
    pids.push(high.pid);
    expect(await waitForSignal(liveId, 'stream:heartbeat')).toMatchObject({
      stats
    });

    // 変換が途中で止まったら、同じプレイリストの続きから再開する
    process.kill(low.pid, 'SIGKILL');
    const restarted = await fake.waitForRun(`${DIR}/${id}/low/stream.m3u8`, 1);
    expect(restarted.args[restarted.args.indexOf('-hls_flags') + 1]).toBe(
      'delete_segments+omit_endlist+append_list'
    );
    pids.push(restarted.pid);

    // 再生時の認証
    const play = (param: string, stream = id) =>
      call('/api/v1/on_play', { action: 'on_play', stream, param });
    expect((await play(`?token=${internalToken}`)).status).toBe(200);
    expect((await play(`?token=${token}`)).status).toBe(200);
    expect((await play('?token=invalid')).status).toBe(401);
    expect((await play('')).status).toBe(400);
    expect((await play(`?token=${token}`, '999999_x')).status).toBe(404);

    // サムネイル
    const put = `/files/push-serverless.png`;
    expect(
      await call('/api/externals/v1/thumbnail', {
        liveId,
        serverToken: SERVER_TOKEN,
        signedUploadUrl: MOCK_URL + put
      })
    ).toMatchObject({ status: 200, body: { code: 0 } });
    const [uploaded] = await recorded(put);
    expect(uploaded.method).toBe('PUT');
    expect(
      Buffer.from(uploaded.bodyBase64, 'base64').subarray(1, 4).toString()
    ).toBe('PNG');
    const thumbnail = await fake.waitForRun('/thumbnails/');
    expect(
      mask(normalize(thumbnail.args), {
        [source]: '<source>',
        [id]: '<id>'
      })
    ).toMatchSnapshot(`push-serverless-thumbnail`);

    const unpublish = (clientId: string) =>
      call('/api/v1/on_unpublish', {
        action: 'on_unpublish',
        client_id: clientId,
        stream: id,
        param: ''
      });

    // つなぎ直す前の接続の終了通知では止めない
    expect((await unpublish('old-client')).status).toBe(200);
    expect(await recorded('/api/v1/clients/client1')).toEqual([]);

    await unpublish('client1');
    await waitForSignal(liveId, 'stream:stop');
    await until(() => !pids.some(isAlive));
    await until(() => !existsSync(`${DIR}/${id}`));
    expect(await recorded('/api/v1/clients/client1')).toMatchObject([
      { method: 'DELETE' }
    ]);
  });

  it('つなぎ直しが重なっても、終了時にすべての接続を閉じる', async () => {
    const { liveId, watchToken, token } = await issueToken();
    const clients = ['multi1', 'multi2', 'multi3', 'multi4'];

    await publish(liveId, watchToken, token, clients[0]);
    const results = await Promise.all(
      clients.slice(1).map(client => publish(liveId, watchToken, token, client))
    );
    await call('/api/externals/v1/action', {
      liveId,
      action: 'end',
      serverToken: SERVER_TOKEN
    });

    // 受け付けた接続はすべて切断する。拒否した接続は SRS が自分で閉じる
    const closed = (await recorded('/api/v1/clients/multi')).map(r => r.path);
    const accepted = clients.filter(
      (_, i) => i === 0 || results[i - 1].status !== 409
    );
    expect(accepted.length).toBeGreaterThan(1);
    expect(closed).toEqual(
      expect.arrayContaining(accepted.map(c => `/api/v1/clients/${c}`))
    );

    // 終了の通知は最後に1度だけ届く
    await waitForSignal(liveId, 'stream:stop');
    const actions = (await signals(liveId)).map(s => s.action);
    expect(actions.indexOf('stream:stop')).toBe(actions.length - 1);
  });

  it('server に拒否されたトークンでは配信できない', async () => {
    const path = '/v1/internals/push/check-token';
    await control('backend', { [path]: { status: 400, body: {} } });
    expect((await publish(999, 'watch', 'bad')).status).toBe(401);
    const ws = await connect(
      `ws://localhost:${port}/api/externals/websocket/v1/stream-push/999?token=bad&watchToken=watch`
    );
    expect(await ws.next(() => true)).toEqual({ error: 'invalid_token' });
    await until(() => ws.isClosed());
    await control('backend', {
      [path]: { status: 200, body: { success: true } }
    });
  });

  it('不正なリクエストを拒否する', async () => {
    const post = async (path: string, body: unknown) =>
      (await call(path, body)).status;
    expect(
      await post('/api/v1/on_publish', { action: 'x', stream: '1', param: '' })
    ).toBe(400);
    expect(
      await post('/api/v1/on_unpublish', { action: 'x', stream: '1' })
    ).toBe(400);
    for (const path of ['action', 'thumbnail']) {
      expect(await post(`/api/externals/v1/${path}`, {})).toBe(400);
    }
    expect(
      await post('/api/externals/v1/action', {
        liveId: 1,
        action: 'start',
        serverToken: 'bad'
      })
    ).toBe(401);
    expect(
      await post('/api/externals/v1/thumbnail', {
        liveId: 999999,
        serverToken: SERVER_TOKEN,
        signedUploadUrl: MOCK_URL
      })
    ).toBe(404);
    expect((await request(base, 'GET', '/unknown')).status).toBe(404);
  });

  it('ブラウザからの映像を ffmpeg へ流す', async () => {
    const path = `ws://localhost:${port}/api/externals/websocket/v1/stream-push`;
    const noToken = await connect(`${path}/1`);
    expect(await noToken.next(() => true)).toEqual({
      error: 'Token is required'
    });

    const ws = await connect(`${path}/77?token=push&watchToken=watch`);
    await ws.next(m => m.type === 'ready');
    const run = await fake.waitForRun('pipe:0');
    expect(mask(run.args, {})).toMatchSnapshot(`push-serverless-browser`);

    ws.socket.send(Buffer.from('first-'));
    ws.socket.send(Buffer.from('second'));
    await until(
      () =>
        existsSync(fake.stdinPath) &&
        readFileSync(fake.stdinPath, 'utf8') === 'first-second'
    );
    ws.socket.close();
    await until(() => !isAlive(run.pid));
  });

  it('ブラウザからつなぎ直すと、前の接続を置き換える', async () => {
    const url = `ws://localhost:${port}/api/externals/websocket/v1/stream-push/78?token=push&watchToken=watch`;
    const first = await connect(url);
    await first.next(m => m.type === 'ready');
    const second = await connect(url);
    await second.next(m => m.type === 'ready');
    await until(() => first.isClosed());
    expect(second.isClosed()).toBe(false);
    second.socket.close();
    await until(() => second.isClosed());
  });

  it('視聴者が切断したら SRS への接続も閉じる', async () => {
    let isClosed = false;
    const srs = http.createServer((req, res) => {
      res.write('FLV');
      req.on('close', () => (isClosed = true));
    });
    await new Promise<void>(resolve => srs.listen(8080, resolve));
    try {
      const ws = await connect(
        `ws://localhost:${port}/api/externals/websocket/v1/stream-watch/6?watchToken=watch&token=ok`
      );
      await ws.next(() => true);
      ws.socket.close();
      await until(() => isClosed);
    } finally {
      srs.closeAllConnections();
      srs.close();
    }
  });

  it('stream-watch は SRS の FLV をそのまま中継する', async () => {
    const srs = http.createServer((req, res) => {
      if (req.url !== '/streaming/live/5_watch.flv?token=ok') {
        res.writeHead(401);
        return res.end();
      }
      res.write('FLV-1');
      setTimeout(() => res.end('FLV-2'), 100);
    });
    await new Promise<void>(resolve => srs.listen(8080, resolve));
    try {
      const path = `ws://localhost:${port}/api/externals/websocket/v1/stream-watch/5?watchToken=watch`;
      const ok = await connect(`${path}&token=ok`);
      await until(() => ok.isClosed());
      expect(ok.messages.join('')).toBe('FLV-1FLV-2');

      const ng = await connect(`${path}&token=ng`);
      expect(await ng.next(() => true)).toEqual({
        error: 'Failed to connect: 401'
      });
    } finally {
      srs.close();
    }
  });
});

afterAll(stopAll);
