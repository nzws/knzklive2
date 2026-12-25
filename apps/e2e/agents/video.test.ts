import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { realFfmpeg } from '../support/agent.ts';
import { MOCK_URL, PORTS, SERVER_TOKEN, TMP } from '../support/config.ts';
import { control, recorded, request, until } from '../support/helpers.ts';
import { startAgent, stopAll } from '../support/process.ts';

const call = (path: string, body: Record<string, unknown>) =>
  request(
    `http://localhost:${PORTS.video}`,
    'POST',
    `/api/externals/v1/recording/${path}`,
    { body }
  );
const signals = async () =>
  (await recorded('/v1/internals/video/signal')).map(r => r.body);

const source = `${TMP}/recording.mp4`;

beforeAll(async () => {
  // prettier-ignore
  execFileSync(realFfmpeg(), [
    '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10',
    '-f', 'lavfi', '-i', 'sine', '-t', '12', '-pix_fmt', 'yuv420p', source
  ], { stdio: 'ignore' });
  await startAgent('video', 'apps/video/dist/index.js', PORTS.video, {
    CACHE_DIR_SAFE_QUOTA_GB: '10'
  });
});
beforeEach(() => control('reset', {}));
afterAll(stopAll);

it('録画をダウンロードして HLS に変換し、削除もできる', async () => {
  await fetch(`${MOCK_URL}/files/recording.mp4`, {
    method: 'PUT',
    body: new Uint8Array(readFileSync(source))
  });
  const base = { liveId: 501, watchToken: 'watch', serverToken: SERVER_TOKEN };
  const dir = '/home/node/static/501_watch';

  expect(
    await call('publish', {
      ...base,
      downloadUrl: `${MOCK_URL}/files/recording.mp4`,
      originalBytes: String(statSync(source).size)
    })
  ).toMatchObject({ status: 200, body: { code: 0, message: 'OK' } });

  const done = await until(async () => {
    const list = (await signals()) as { action: string; cacheSize?: string }[];
    return list.find(s => s.cacheSize) && list;
  }, 25_000);
  const common = { liveId: 501, serverToken: SERVER_TOKEN };
  const files = readdirSync(`${dir}/hq`).sort();
  const size = files.reduce((n, f) => n + statSync(`${dir}/hq/${f}`).size, 0);
  expect(done).toEqual([
    { ...common, action: 'record:processing' },
    { ...common, action: 'record:done', type: 'hq' },
    { ...common, action: 'record:done', cacheSize: String(size) }
  ]);

  const playlist = readFileSync(`${dir}/hq/index.m3u8`, 'utf8');
  expect(playlist).toContain('#EXT-X-ENDLIST');
  expect(playlist.match(/^index\d+\.ts$/gm)).toEqual(
    files.filter(f => f.endsWith('.ts'))
  );
  const duration = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce(
    (n, m) => n + Number(m[1]),
    0
  );
  expect(duration).toBeGreaterThan(11.5);
  expect(duration).toBeLessThan(12.5);
  expect(existsSync('/home/node/recordings/501_watch.mp4')).toBe(false);

  await control('reset', {});
  expect((await call('unpublish', base)).status).toBe(200);
  await until(() => !existsSync(dir));
  await until(async () => (await signals()).length);
  expect(await signals()).toEqual([{ ...common, action: 'record:deleted' }]);
});

it('サイズが一致しない録画は失敗として通知する', async () => {
  await fetch(`${MOCK_URL}/files/broken.mp4`, { method: 'PUT', body: 'x' });
  await call('publish', {
    liveId: 502,
    watchToken: 'watch',
    serverToken: SERVER_TOKEN,
    downloadUrl: `${MOCK_URL}/files/broken.mp4`,
    originalBytes: '100'
  });
  await until(async () =>
    ((await signals()) as { action: string }[]).some(
      s => s.action === 'record:failed'
    )
  );
});

it.each(['publish', 'unpublish'])('%s: 認証と入力を検証する', async path => {
  expect(await call(path, { serverToken: 'bad' })).toMatchObject({
    status: 403,
    body: { errorCode: 'forbidden' }
  });
  expect((await call(path, { serverToken: SERVER_TOKEN })).status).toBe(400);
});
