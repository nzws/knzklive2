import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {
  DATABASE_URL,
  MASTODON,
  MOCK_URL,
  PORTS,
  REDIS_URL,
  ROOT,
  SERVER_TOKEN,
  SERVER_URL,
  TMP,
  WEB_URL
} from './config.ts';

const children: ChildProcess[] = [];

export const waitFor = async (url: string, timeout = 60_000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      await fetch(url, { redirect: 'manual' });
      return;
    } catch {
      await new Promise(r => setTimeout(r, 200));
    }
  }
  throw new Error(`timeout: ${url} (ログは apps/e2e/.tmp/*.log)`);
};

export const start = (
  name: string,
  args: string[],
  env: Record<string, string>,
  cwd = ROOT
) => {
  const log = createWriteStream(path.join(TMP, `${name}.log`));
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  children.push(child);
  return child;
};

export const stopAll = async () => {
  await Promise.all(
    children.splice(0).map(
      child =>
        new Promise<void>(resolve => {
          if (child.exitCode !== null || child.signalCode !== null) {
            return resolve();
          }
          child.once('exit', () => resolve());
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5000).unref();
        })
    )
  );
};

const prepareCertificate = () => {
  mkdirSync(TMP, { recursive: true });
  if (existsSync(`${TMP}/cert.pem`)) {
    return;
  }
  execFileSync(
    'openssl',
    // prettier-ignore
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
      '-keyout', `${TMP}/key.pem`, '-out', `${TMP}/cert.pem`,
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'
    ],
    { stdio: 'ignore' }
  );
};

const recreateDatabase = async () => {
  const url = new URL(DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]*e2e[a-z0-9_]*$/.test(name)) {
    throw new Error('E2E 用データベースの名前には e2e を含めてください');
  }
  url.pathname = '/postgres';

  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();
};

export const yarn = (args: string[], env: Record<string, string> = {}) =>
  execFileSync('yarn', args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8'
  });

export const startMock = async () => {
  prepareCertificate();
  start('mock', [path.join(ROOT, 'apps/e2e/support/mock-server.ts')], {
    E2E_MOCK_PORT: String(PORTS.mock),
    E2E_MOCK_TLS_PORT: String(PORTS.mockTls)
  });
  await waitFor(`${MOCK_URL}/__control/requests`);
};

export const hook = path.join(ROOT, 'apps/e2e/support/fetch-hook.cjs');

export const serverEnv = (frontend = WEB_URL): Record<string, string> => ({
  NODE_ENV: 'production',
  PORT: String(PORTS.server),
  DATABASE_URL,
  REDIS_URL,
  SERVER_ENDPOINT: SERVER_URL,
  FRONTEND_ENDPOINT: frontend,
  USE_HTTP: 'true',
  PUSH_DOMAIN: `127.0.0.1:${PORTS.mock}`,
  VIDEO_DOMAIN: `127.0.0.1:${PORTS.mock}`,
  CONTACT_INFORMATION: 'e2e <contact@example.com>',
  MASTODON_DOMAIN: MASTODON,
  MASTODON_STREAMING_DOMAIN: `localhost:${PORTS.mockTls}`,
  MASTODON_ACCESS_TOKEN: 'streaming-token',
  ENABLE_BOT_FOLLOW: 'true',
  SERVER_TOKEN,
  ALLOW_ANONYMOUS_INVITE: 'true',
  ENABLE_QUEUE_DASHBOARD_YOU_HAVE_TO_PROTECT_IT: 'true',
  STATIC_STORAGE_S3_ID: 'id',
  STATIC_STORAGE_S3_SECRET: 'secret',
  STATIC_STORAGE_S3_BUCKET: 'static-bucket',
  STATIC_STORAGE_S3_ENDPOINT: `${MOCK_URL}/s3`,
  STATIC_STORAGE_S3_REGION: 'auto',
  STATIC_STORAGE_S3_URL_PREFIX: `${MOCK_URL}/s3/static-bucket`,
  STATIC_STORAGE_S3_OVERRIDE_ACL: 'private',
  VIDEO_STORAGE_S3_ID: 'id',
  VIDEO_STORAGE_S3_SECRET: 'secret',
  VIDEO_STORAGE_S3_BUCKET: 'video-bucket',
  VIDEO_STORAGE_S3_ENDPOINT: `${MOCK_URL}/s3`,
  VIDEO_STORAGE_S3_REGION: 'auto',
  E2E_MOCK_URL: MOCK_URL,
  NODE_EXTRA_CA_CERTS: `${TMP}/cert.pem`
});

export const startServer = async (frontend?: string) => {
  await recreateDatabase();
  execFileSync('redis-cli', ['-u', REDIS_URL, 'flushdb'], { stdio: 'ignore' });
  yarn(['workspace', 'server', 'prisma', 'migrate', 'deploy'], {
    DATABASE_URL
  });

  const env = serverEnv(frontend);
  // 鍵の生成には本番と同じ CLI を使う
  const keys = execFileSync(
    process.execPath,
    ['apps/server/dist/cli', 'generateKey'],
    { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8' }
  );
  for (const [, key, value] of keys.matchAll(/^(JWT_\w+)="(.+)"$/gm)) {
    env[key] = value;
  }

  start('server', ['--require', hook, 'apps/server/dist'], env);
  await waitFor(SERVER_URL);
};

export const startAgent = async (
  name: string,
  entry: string,
  port: number,
  env: Record<string, string>
) => {
  start(name, [entry], {
    NODE_ENV: 'production',
    PORT: String(port),
    SERVER_ENDPOINT: MOCK_URL,
    SERVER_TOKEN,
    ...env
  });
  await waitFor(`http://localhost:${port}`);
};
