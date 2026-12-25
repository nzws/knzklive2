import { renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { usePlaybackComments } from './use-playback-comments';

const at = (second: number) => new Date(second * 1000).toISOString();

vi.mock('./api/use-comments', () => {
  const comments = [150, 110, 105, 90].map(second => ({
    id: second,
    createdAt: new Date(second * 1000)
  }));
  return { useComments: () => [comments] };
});

// 100〜110 秒に配信したあと切断され、150〜160 秒に再開した録画
const timestamps = [
  { startedAt: at(100), endedAt: at(110), duration: 10 },
  { startedAt: at(150), endedAt: at(160), duration: 10 }
];

test.each([
  [0, [90]],
  [5, [105, 90]],
  [10, [110, 105, 90]],
  [11, [150, 110, 105, 90]]
])('再生位置 %d 秒までのコメントを表示する', (seek, expected) => {
  const { result } = renderHook(() => usePlaybackComments(1, seek, timestamps));
  expect(result.current[0]?.map(c => c.id)).toEqual(expected);
});
