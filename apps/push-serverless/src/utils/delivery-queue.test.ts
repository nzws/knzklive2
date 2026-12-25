import { HTTPError } from '@aspida/fetch';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DeliveryQueue } from './delivery-queue';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('相手が復旧するまで送り直し、順番を保つ', async () => {
  const queue = new DeliveryQueue();
  const sent: string[] = [];
  let isDown = true;
  const send = (name: string) => () => {
    if (isDown) {
      return Promise.reject(new Error('down'));
    }
    sent.push(name);
    return Promise.resolve();
  };

  queue.add(1, send('start'));
  queue.add(1, send('stop'));
  await vi.advanceTimersByTimeAsync(60 * 1000);
  expect(sent).toEqual([]);
  expect(queue.isActive).toBe(true);

  isDown = false;
  await vi.advanceTimersByTimeAsync(30 * 1000);
  expect(sent).toEqual(['start', 'stop']);
  expect(queue.isActive).toBe(false);
});

test('受け付けられない内容は送り直さない', async () => {
  const queue = new DeliveryQueue();
  const send = vi.fn(() =>
    Promise.reject(new HTTPError(new Response(null, { status: 400 })))
  );

  queue.add(1, send);
  await vi.advanceTimersByTimeAsync(60 * 1000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(queue.isActive).toBe(false);
});
