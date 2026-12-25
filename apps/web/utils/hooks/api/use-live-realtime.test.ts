import { CommentPublic } from 'api-types/common/types';
import { expect, test } from 'vitest';
import { commentReducer } from './use-live-realtime';

const comment = (id: number, props: Partial<CommentPublic> = {}) => ({
  id,
  liveId: 1,
  userId: 1,
  createdAt: new Date(0),
  content: `comment ${id}`,
  isDeleted: false,
  isHidden: false,
  ...props
});
const ids = (comments: CommentPublic[]) => comments.map(c => c.id);

test('新しい順に並べ、再接続で重複したコメントを除く', () => {
  const state = commentReducer([comment(3), comment(1)], {
    type: 'comment:created',
    data: [comment(2), comment(3), comment(4)]
  });
  expect(ids(state)).toEqual([4, 3, 2, 1]);
});

test('最新の 100 件だけを残す', () => {
  const state = commentReducer([], {
    type: 'comment:created',
    data: Array.from({ length: 150 }, (_, i) => comment(i + 1))
  });
  expect(state).toHaveLength(100);
  expect(state[0].id).toBe(150);
  expect(state[99].id).toBe(51);
});

test('削除・非表示・リセット', () => {
  const state = [comment(2), comment(1)];
  expect(
    ids(commentReducer(state, { type: 'comment:deleted', data: { id: 2 } }))
  ).toEqual([1]);
  expect(
    commentReducer(state, { type: 'comment:hidden', data: { id: 1 } }).map(
      c => c.isHidden
    )
  ).toEqual([false, true]);
  expect(commentReducer(state, undefined)).toEqual([]);
});
