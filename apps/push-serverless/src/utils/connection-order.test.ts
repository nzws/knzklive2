import { expect, test } from 'vitest';
import { ConnectionOrder } from './connection-order';

test('後から来た接続を優先する', () => {
  const connections = new ConnectionOrder();
  const first = connections.next();
  const second = connections.next();

  expect(connections.accept(1, second)).toBe(true);
  expect(connections.accept(1, first)).toBe(false);
  expect(connections.accept(2, first)).toBe(true);
  expect(connections.accept(1, connections.next())).toBe(true);
});
