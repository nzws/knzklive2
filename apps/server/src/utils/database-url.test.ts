import { expect, test } from 'vitest';
import { parseDatabaseUrl } from './database-url';

const url = 'postgresql://user:pass@db.example.com:5432/app';

test('指定がなければ既定値を使う', () => {
  expect(parseDatabaseUrl(url)).toEqual({
    schema: undefined,
    config: { connectionString: url, connectionTimeoutMillis: 5000 }
  });
});

test('Prisma のパラメーターを引き継ぐ', () => {
  expect(
    parseDatabaseUrl(
      `${url}?schema=live&connection_limit=3&pool_timeout=30&socket_timeout=10`
    )
  ).toMatchObject({
    schema: 'live',
    config: { max: 3, connectionTimeoutMillis: 30000, query_timeout: 10000 }
  });
});

test.each([undefined, ''])('未設定ならエラーにする: %j', value => {
  expect(() => parseDatabaseUrl(value)).toThrow('DATABASE_URL');
});
