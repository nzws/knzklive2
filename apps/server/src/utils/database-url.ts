import type { PoolConfig } from 'pg';

/**
 * Prisma の接続 URL のうち、pg が読まないパラメーターを変換する
 * https://www.prisma.io/docs/orm/overview/databases/postgresql#arguments
 */
export const parseDatabaseUrl = (connectionString?: string) => {
  if (!connectionString) {
    // 空のままだと pg は PGHOST などの別の設定で接続しようとする
    throw new Error('DATABASE_URL is required');
  }

  // ホストを省略した形も使えるので、URL としては解析しない
  const params = new URLSearchParams(connectionString.split('?')[1]);
  const getNumber = (key: string) => {
    const value = Number(params.get(key) || NaN);
    return value >= 0 ? value : undefined;
  };
  const timeouts = [
    getNumber('connect_timeout') ?? 5,
    getNumber('pool_timeout') ?? 5
  ];
  // Prisma でも pg でも 0 は無制限
  const connectTimeout = timeouts.includes(0) ? 0 : Math.max(...timeouts);
  const queryTimeout = getNumber('socket_timeout');

  return {
    schema: params.get('schema') || undefined,
    config: {
      connectionString,
      // pg の既定値は無制限なので、DB に繋がらないときに待ち続けないようにする
      connectionTimeoutMillis: connectTimeout * 1000,
      max: getNumber('connection_limit'),
      query_timeout: queryTimeout && queryTimeout * 1000
    } satisfies PoolConfig
  };
};
