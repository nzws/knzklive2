import { afterEach, beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

const load = async (env: Record<string, string>) => {
  Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
  return import('./constants.js');
};

test('CDN のドメインがあれば視聴用 URL にだけ使う', async () => {
  const constants = await load({
    USE_HTTP: '',
    PUSH_DOMAIN: 'push.example.com:8443',
    PUSH_CDN_DOMAIN: 'cdn.example.com',
    VIDEO_DOMAIN: 'video.example.com',
    VIDEO_CDN_DOMAIN: ''
  });
  expect(constants).toMatchObject({
    basePushStream: 'https://push.example.com:8443',
    basePushPlay: 'https://cdn.example.com',
    basePushPlayWs: 'wss://cdn.example.com',
    baseVideoPlay: 'https://video.example.com',
    pushDomain: 'push.example.com',
    enableVideo: true
  });
});

test('USE_HTTP では暗号化なしの URL になる', async () => {
  const constants = await load({
    USE_HTTP: 'true',
    PUSH_DOMAIN: 'localhost:8000',
    PUSH_CDN_DOMAIN: '',
    VIDEO_DOMAIN: ''
  });
  expect(constants).toMatchObject({
    basePushPlay: 'http://localhost:8000',
    basePushPlayWs: 'ws://localhost:8000',
    enableVideo: false
  });
  expect(constants.getPushWebsocketUrl(1, 'push', 'watch')).toBe(
    'ws://localhost:8000/api/externals/websocket/v1/stream-push/1?token=push&watchToken=watch'
  );
});

test('ストリームキー', async () => {
  const { getPushStreamKey } = await load({});
  expect(getPushStreamKey(1, 'push')).toBe('1?token=push');
  expect(getPushStreamKey(1, 'push', 'watch')).toBe('1_watch?token=push');
});
