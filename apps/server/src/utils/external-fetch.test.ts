import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import * as undici from 'undici';
import { externalFetch, isPublicAddress } from './external-fetch';

test.each([
  ['203.0.113.1', true],
  ['2001:db8::1', true],
  ['127.0.0.1', false],
  ['10.1.2.3', false],
  ['172.20.0.1', false],
  ['192.168.0.1', false],
  ['169.254.1.1', false],
  ['0.0.0.0', false],
  ['::1', false],
  ['::', false],
  ['fdaa::3', false],
  ['fe80::1', false],
  ['::ffff:127.0.0.1', false],
  ['example.com', false]
])('%s が外部のアドレスか: %s', (address, expected) => {
  expect(isPublicAddress(address)).toBe(expected);
});

const fetch = vi.hoisted(() => vi.fn<typeof undici.fetch>());
vi.mock(import('undici'), async original => {
  const actual = await original();
  fetch.mockImplementation(actual.fetch);
  return { ...actual, fetch };
});

let server: Server;
const handler = vi.fn();
beforeAll(async () => {
  server = createServer((_, res) => {
    handler();
    res.end('ok');
  });
  await new Promise<void>(resolve => server.listen(0, resolve));
});
afterAll(() => server.close());

test.each(['127.0.0.1', '[::1]', 'localhost', '[::ffff:127.0.0.1]'])(
  '%s には接続しない',
  async host => {
    const { port } = server.address() as AddressInfo;
    await expect(
      externalFetch(`http://${host}:${port}/`)
    ).rejects.toMatchObject({
      cause: {
        message: expect.stringContaining('is not a public host') as string
      }
    });
    expect(handler).not.toHaveBeenCalled();
  }
);

const stub = (response: () => undici.Response) => {
  fetch.mockImplementationOnce(() => Promise.resolve(response()));
};

test('応答を読み込み、リダイレクトは追わない', async () => {
  stub(() => undici.Response.json({ a: 1 }, { status: 201 }));
  const res = await externalFetch('https://example.com/', { method: 'POST' });
  expect(res).toMatchObject({ ok: true, status: 201 });
  expect(res.json()).toEqual({ a: 1 });
  expect(fetch.mock.lastCall?.[1]).toMatchObject({
    method: 'POST',
    redirect: 'error'
  });
});

test('maxBytes が 0 なら本文を読まない', async () => {
  stub(() => new undici.Response('x'.repeat(11)));
  const res = await externalFetch(
    'https://example.com/',
    { redirect: 'follow' },
    { maxBytes: 0 }
  );
  expect(res).toMatchObject({ ok: true, body: Buffer.alloc(0) });
  expect(fetch.mock.lastCall?.[1]).toMatchObject({ redirect: 'follow' });
});

test('大きすぎる応答は途中で打ち切る', async () => {
  stub(() => new undici.Response('x'.repeat(11)));
  await expect(
    externalFetch('https://example.com/', {}, { maxBytes: 10 })
  ).rejects.toThrow('too large');
});
