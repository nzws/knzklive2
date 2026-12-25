import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
export const TMP = path.join(ROOT, 'apps/e2e/.tmp');

const port = (name: string, fallback: number) =>
  Number(process.env[name] || fallback);

export const PORTS = {
  server: port('E2E_SERVER_PORT', 18080),
  web: port('E2E_WEB_PORT', 13000),
  mock: port('E2E_MOCK_PORT', 18090),
  mockTls: port('E2E_MOCK_TLS_PORT', 18443),
  pushServerless: port('E2E_PUSH_SERVERLESS_PORT', 18001),
  video: port('E2E_VIDEO_PORT', 18002)
};

export const SERVER_URL = `http://localhost:${PORTS.server}`;
export const WEB_URL = `http://localhost:${PORTS.web}`;
export const MOCK_URL = `http://127.0.0.1:${PORTS.mock}`;

export const SERVER_TOKEN = 'e2e-server-token';
export const MASTODON = 'mastodon.example.com';
export const MISSKEY = 'misskey.example.com';
export const MYCROBLOG = 'mycroblog.example.com';
/** OAuth に対応する前の Misskey */
export const OLD_MISSKEY = 'old.example.com';

// このデータベースは実行のたびに作り直されるので、開発用とは必ず分けること
export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ||
  'postgresql://postgres:postgres@localhost:5432/knzklive_e2e';
export const REDIS_URL =
  process.env.E2E_REDIS_URL || 'redis://localhost:6379/9';
