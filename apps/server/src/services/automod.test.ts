import type { CommentAutoModPrivate } from 'api-types/common/types';
import { expect, test, vi } from 'vitest';
import { AutoModService } from './automod';

const get = vi.hoisted(() => vi.fn());
vi.mock('./redis/comment-auto-mod', () => ({
  CommentAutoModCache: class {
    get = get;
  }
}));

const shouldHidden = (
  type: CommentAutoModPrivate['type'],
  value: string,
  [account, name, content]: [string?, string?, string?]
) => {
  get.mockResolvedValue([{ id: 1, type, value }]);
  return new AutoModService(1).shouldHidden(account, name, content || '');
};

test.each([
  ['Account', 'Bad@Example.com', ['bad@example.com'], true],
  ['Account', 'bad@example.com', ['notbad@example.com'], false],
  ['Domain', 'example.com', ['a@example.com'], true],
  ['Domain', 'Example.com', ['a@sub.example.com'], true],
  ['Domain', 'example.com', ['a@example.org'], false],
  ['Text', 'NG', ['a@example.com', 'name', 'this is ng word'], true],
  ['Text', 'ng', ['a@example.com', 'NG name', 'hello'], true],
  ['Text', 'example', ['a@example.com', 'name', 'hello'], false],
  ['Account', 'a@example.com', [undefined, 'name', 'hello'], false]
] as const)('%s "%s" と %j → %s', async (type, value, comment, hidden) => {
  expect(await shouldHidden(type, value, [...comment])).toBe(hidden);
});

test('ルールがなければ表示する', async () => {
  get.mockResolvedValue([]);
  expect(await new AutoModService(1).shouldHidden('a@b.c', 'a', 'b')).toBe(
    false
  );
});
