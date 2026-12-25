import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useStartTimeout } from './use-start-timeout';

let buffered = 0;
let hidden = false;
const video = { current: document.createElement('video') };
const onTimeout = vi.fn();
const start = (key?: string) =>
  renderHook(props => useStartTimeout(video, props.key, onTimeout), {
    initialProps: { key }
  });

beforeEach(() => {
  buffered = 0;
  hidden = false;
  onTimeout.mockClear();
  vi.useFakeTimers();
  vi.spyOn(video.current, 'buffered', 'get').mockImplementation(
    () => ({ length: buffered }) as TimeRanges
  );
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});

afterEach(() => {
  vi.useRealTimers();
});

test('映像が届かないまま時間がたつと、1回だけ知らせる', () => {
  start('flvHttp');
  vi.advanceTimersByTime(11_000);
  expect(onTimeout).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(onTimeout).toHaveBeenCalledTimes(1);
});

test('再生方式が変わると数え直し、再生できたら止める', () => {
  const { rerender } = start('flvHttp');
  vi.advanceTimersByTime(8_000);
  rerender({ key: 'flvWs' });
  vi.advanceTimersByTime(8_000);
  expect(onTimeout).not.toHaveBeenCalled();
  rerender({ key: undefined });
  vi.advanceTimersByTime(60_000);
  expect(onTimeout).not.toHaveBeenCalled();
});

test('映像が届いている間と、裏のタブにいる間は知らせない', () => {
  start('flvHttp');
  buffered = 1;
  vi.advanceTimersByTime(60_000);
  expect(onTimeout).not.toHaveBeenCalled();

  hidden = true;
  buffered = 0;
  start('flvWs');
  onTimeout.mockClear();
  vi.advanceTimersByTime(60_000);
  expect(onTimeout).not.toHaveBeenCalled();
});
