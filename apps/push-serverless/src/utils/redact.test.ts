import { expect, test } from 'vitest';
import { describeError, redact, withoutQuery } from './redact';

const token = '0123456789abcdef0123456789abcdef';

test.each([
  [
    `rtmp://localhost:1935/live/12_${token}?token=aaa.bbb-ccc_ddd: I/O error`,
    'rtmp://localhost:1935/live/12_***?token=*** I/O error'
  ],
  [
    `/api/externals/websocket/v1/stream-watch/12?watchToken=${token}&token=abc`,
    '/api/externals/websocket/v1/stream-watch/12?watchToken=***&token=***'
  ],
  [
    `/tmp/static/live/12_${token}/high/stream.m3u8`,
    '/tmp/static/live/12_***/high/stream.m3u8'
  ],
  ['frame= 100 fps=30', 'frame= 100 fps=30']
])('%s', (input, expected) => {
  expect(redact(input)).toBe(expected);
});

test('エラーに含まれるパスからも取り除く', () => {
  const error = Object.assign(new Error('ENOENT'), {
    path: `/home/node/static/12_${token}`
  });
  expect(describeError(error)).toContain('/home/node/static/12_***');
  expect(describeError(error)).not.toContain(token);
});

test('クエリを取り除く', () => {
  expect(withoutQuery(`/stream-watch/12?%74oken=${token}`)).toBe(
    '/stream-watch/12'
  );
});
