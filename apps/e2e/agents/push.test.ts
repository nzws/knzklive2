/**
 * push と push-serverless は同じ HTTP / WebSocket インターフェースを持つので、
 * 共通の挙動は両方に対して同じテストを実行する。
 */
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

type Agent = {
  name: string;
  entry: string;
  port: number;
  rtmp: string;
  dir: string;
  env: (ffmpeg: string) => Record<string, string>;
};

const agents: Agent[] = [
  {
    name: 'push',
    entry: 'apps/push/dist',
    port: PORTS.push,
    rtmp: 'rtmp://srs:1935/live',
    dir: '/home/node/static/live',
    env: ffmpeg => ({
      FFMPEG_BIN: ffmpeg,
      VIDEO_STORAGE_S3_ID: 'id',
      VIDEO_STORAGE_S3_SECRET: 'secret',
      VIDEO_STORAGE_S3_BUCKET: 'video-bucket',
      VIDEO_STORAGE_S3_ENDPOINT: `${MOCK_URL}/s3`,
      VIDEO_STORAGE_S3_REGION: 'auto'
    })
  },
  {
    name: 'push-serverless',
    entry: 'apps/push-serverless/dist',
    port: PORTS.pushServerless,
    rtmp: 'rtmp://localhost:1935/live',
    dir: '/tmp/knzklive/static/live',
    env: ffmpeg => ({
      FFMPEG_PATH: ffmpeg,
      FFPROBE_PATH: '/usr/bin/ffprobe',
      SRS_ENDPOINT: MOCK_URL,
      DISABLE_AUTO_SLEEP: 'true'
    })
  }
];

describe.each(agents)('$name', ({ name, entry, port, rtmp, dir, env }) => {
  const fake = createFakeFfmpeg(name);
  const base = `http://localhost:${port}`;
  const call = (path: string, body: unknown) =>
    request(base, 'POST', path, { body });
  const isServerless = name === 'push-serverless';

  beforeAll(async () => {
    await control('reset', {});
    await control('srs-stream', stats);
    await startAgent(name, `${entry}/index.js`, port, {
      ...env(fake.path),
      ...fake.env
    });
  });

  const publish = (id: number, watchToken: string, token: string) =>
    call('/api/v1/on_publish', {
      action: 'on_publish',
      client_id: 'client1',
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

    const low = await fake.waitForRun(`${dir}/${id}/low/stream.m3u8`);
    const internalToken = /token=(\w{64})$/.exec(
      low.args[low.args.indexOf('-i') + 1]
    )?.[1];
    const source = `${rtmp}/${id}?token=${internalToken}`;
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
    ).toMatchSnapshot(`${name}-low`);
    expect(low.args.slice(0, inputOptions.length)).toEqual(inputOptions);

    const audio = await fake.waitForRun(`${dir}/${id}/audio/stream.m3u8`);
    expect(
      mask(normalize(audio.args), {
        [source]: '<source>',
        [id]: '<id>'
      })
    ).toMatchSnapshot(`${name}-audio`);
    const pids = [low.pid, audio.pid];

    if (isServerless) {
      const high = await fake.waitForRun(`${dir}/${id}/high/stream.m3u8`);
      expect(
        mask(normalize(high.args), {
          [source]: '<source>',
          [id]: '<id>'
        })
      ).toMatchSnapshot(`${name}-high`);
      pids.push(high.pid);
      expect(await waitForSignal(liveId, 'stream:heartbeat')).toMatchObject({
        stats
      });
    }

    // 再生時の認証
    const play = (param: string, stream = id) =>
      call('/api/v1/on_play', { action: 'on_play', stream, param });
    expect((await play(`?token=${internalToken}`)).status).toBe(200);
    expect((await play(`?token=${token}`)).status).toBe(200);
    expect((await play('?token=invalid')).status).toBe(401);
    expect((await play('')).status).toBe(400);
    expect((await play(`?token=${token}`, '999999_x')).status).toBe(404);

    // サムネイル
    const put = `/files/${name}.png`;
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
    ).toMatchSnapshot(`${name}-thumbnail`);

    await call('/api/v1/on_unpublish', {
      action: 'on_unpublish',
      stream: id,
      param: ''
    });
    await waitForSignal(liveId, 'stream:stop');
    await until(() => !pids.some(isAlive));
    await until(() => !existsSync(`${dir}/${id}`));
    if (isServerless) {
      expect(await recorded('/api/v1/clients/client1')).toMatchObject([
        { method: 'DELETE' }
      ]);
    }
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
    expect(mask(run.args, {})).toMatchSnapshot(`${name}-browser`);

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

  if (isServerless) {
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
  } else {
    it('録画を結合してアップロードし、結果を server に伝える', async () => {
      const { liveId, watchToken, token } = await issueToken();
      const id = `${liveId}_${watchToken}`;
      const act = (action: string, extra = {}) =>
        call('/api/externals/v1/action', {
          liveId,
          action,
          serverToken: SERVER_TOKEN,
          ...extra
        });
      const chunk = `/home/node/persistent/${id}/chunks/`;

      await act('start', { isRecording: true });
      for (let i = 0; i < 2; i++) {
        await publish(liveId, watchToken, token);
        const run = await fake.waitForRun(chunk, i);
        const source = run.args[run.args.indexOf('-i') + 1];
        const seconds = run.args[run.args.indexOf('-t') + 1];
        expect(Number(seconds)).toBeGreaterThan(3590);
        expect(
          mask(
            normalize(run.args.map(a => (a === seconds ? '<seconds>' : a))),
            {
              [source]: '<source>',
              [id]: '<id>'
            }
          )
        ).toMatchSnapshot('push-recording');
        await until(() => existsSync(run.args.at(-1)!));
        // ダミーの mp4 を書き終えるのを待つ
        await new Promise(r => setTimeout(r, 1500));
        if (i === 0) {
          await call('/api/v1/on_unpublish', {
            action: 'on_unpublish',
            stream: id,
            param: ''
          });
          await until(() => !isAlive(run.pid));
        }
      }

      await act('end');
      await waitForSignal(liveId, 'record:processing');
      const done = (await waitForSignal(liveId, 'record:done')) as unknown as {
        recordingKey: string;
        fileSize: string;
      };
      expect(done.recordingKey).toMatch(
        new RegExp(`^video_original/${liveId}_[0-9a-f]{64}/recording\\.mp4$`)
      );
      const [put] = await recorded(`/s3/video-bucket/${done.recordingKey}`);
      expect(put.headers).toMatchObject({
        'content-type': 'video/mp4',
        'x-amz-acl': 'private',
        'content-length': done.fileSize
      });
      expect(put.headers).not.toHaveProperty('content-encoding');
      const file = Buffer.from(put.bodyBase64, 'base64');
      expect(file.length).toBe(Number(done.fileSize));
      expect(file.subarray(4, 8).toString()).toBe('ftyp');

      const merge = await fake.waitForRun(`${id}/recording.mp4`);
      expect(
        mask(normalize(merge.args), {
          [id]: '<id>'
        })
      ).toMatchSnapshot('push-merge');
      await until(() => !existsSync(`/home/node/persistent/${id}`));
    });
  }
});

afterAll(stopAll);
