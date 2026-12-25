import { expect, it } from 'vitest';
import { SERVER_URL } from '../support/config.ts';
import { api } from '../support/helpers.ts';

it('/ は外部へリダイレクトする', async () => {
  const res = await api('GET', '/');
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('https://youtu.be/8C7s7BiRxdA');
});

it('about は連絡先を返す', async () => {
  expect((await api('GET', '/v1/about')).body).toEqual({
    contact: 'e2e <contact@example.com>'
  });
});

it('存在しないパスは 404、未対応のメソッドは 405', async () => {
  expect((await api('GET', '/v1/unknown')).status).toBe(404);
  const res = await api('PUT', '/v1/about');
  expect(res.status).toBe(405);
  expect(res.headers.get('allow')).toBe('HEAD, GET');
});

it('CORS: 別オリジンからの呼び出しを許可する', async () => {
  const headers = { Origin: 'https://web.example.com' };
  const res = await api('GET', '/v1/about', { headers });
  expect(res.headers.get('access-control-allow-origin')).toBeTruthy();

  const preflight = await api('OPTIONS', '/v1/streams/1', {
    headers: {
      ...headers,
      'Access-Control-Request-Method': 'PATCH',
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-methods')).toBe(
    'GET,HEAD,PUT,POST,DELETE,PATCH'
  );
  expect(preflight.headers.get('access-control-allow-headers')).toBe(
    'authorization,content-type'
  );
});

it('form 形式の body も受け取れる', async () => {
  const res = await fetch(`${SERVER_URL}/v1/auth/misskey/revoke`, {
    method: 'POST',
    body: new URLSearchParams({ liveToken: 'unknown' })
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true });
});

it('壊れた JSON でもサーバーは落ちない', async () => {
  const res = await fetch(`${SERVER_URL}/v1/auth/mastodon/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{'
  });
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect((await api('GET', '/v1/about')).status).toBe(200);
});

it('キューのダッシュボードを配信する', async () => {
  const page = await api('GET', '/admin/queues');
  expect(page.status).toBe(200);
  expect(page.body).toContain('<html');

  const queues = await api('GET', '/admin/queues/api/queues');
  expect(
    queues.body.queues.map((q: { name: string }) => q.name).sort()
  ).toEqual(['background', 'bot-follow', 'cron', 'webhook']);
});

it.each(['0', '-1', 'abc'])('ユーザーID %s は 404', async id => {
  expect(await api('GET', `/v1/users/${id}`)).toMatchObject({
    status: 404,
    body: { errorCode: 'user_not_found' }
  });
});
