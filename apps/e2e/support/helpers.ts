import { execFileSync } from 'node:child_process';
import pg from 'pg';
import WebSocket from 'ws';
import {
  DATABASE_URL,
  MASTODON,
  MOCK_URL,
  REDIS_URL,
  SERVER_URL
} from './config.ts';
import type { RecordedRequest } from './mock-server.ts';

type Json = any;

export const request = async (
  base: string,
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; body: Json; headers: Headers }> => {
  const isForm = options.body instanceof FormData;
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
      ...(options.body !== undefined &&
        !isForm && { 'Content-Type': 'application/json' }),
      ...options.headers
    },
    body: isForm
      ? (options.body as FormData)
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : undefined
  });
  const text = await res.text();
  let body: Json = text;
  try {
    body = JSON.parse(text);
  } catch {
    // JSON 以外はそのまま返す
  }
  return { status: res.status, body, headers: res.headers };
};

export const api = (
  method: string,
  path: string,
  options?: Parameters<typeof request>[3]
) => request(SERVER_URL, method, path, options);

export const control = async (path: string, body?: unknown): Promise<Json> =>
  (
    await fetch(`${MOCK_URL}/__control/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  ).json();

export const recorded = async (path: string): Promise<RecordedRequest[]> =>
  ((await control('requests')) as RecordedRequest[]).filter(r =>
    r.path.startsWith(path)
  );

/** 前のテストのログインで予約された、bot でのフォローは除く */
export const recordedByRequest = async () =>
  (await recorded('/host/')).filter(
    r => !/\/api\/v1\/accounts\/(?:search|.+\/follow)$/.test(r.path)
  );

export const until = async <T>(
  fn: () => Promise<T | undefined | false> | T | undefined | false,
  timeout = 10_000
): Promise<T> => {
  const limit = Date.now() + timeout;
  for (;;) {
    const result = await fn();
    if (result) {
      return result;
    }
    if (Date.now() > limit) {
      throw new Error(`until: timeout ${fn.toString()}`);
    }
    await new Promise(r => setTimeout(r, 50));
  }
};

/** 他のテストの非同期ジョブが混ざるため、配信 ID で絞り込んで待つ */
export const waitForLiveRequest = (path: string, liveId: number) =>
  until(async () =>
    (await recorded(path)).find(
      r => (r.body as { liveId?: number })?.liveId === liveId
    )
  );

export const sql = async (query: string, values: unknown[] = []) => {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(query, values)).rows;
  } finally {
    await client.end();
  }
};

export const redis = (...args: string[]) =>
  execFileSync('redis-cli', ['-u', REDIS_URL, ...args], {
    encoding: 'utf8'
  }).trim();

/** ログインを始めたブラウザーが発行する値の代わり */
export const STATE = 'e2e-state-0123456789';
export const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

let counter = 0;
// 半角英数字のみ（slug にも使うため）
export const uniqueName = (prefix = 'user') =>
  `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

export const loginUrl = (
  type: 'mastodon' | 'misskey' | 'mycroblog',
  domain: string
) =>
  `/v1/auth/${type}/login?domain=${domain}&state=${STATE}${
    type !== 'mastodon' ? `&codeChallenge=${CODE_CHALLENGE}` : ''
  }`;

export type TestUser = { id: number; name: string; token: string };

/** Mastodon の OAuth を通してログインする */
export const login = async (name = uniqueName()): Promise<TestUser> => {
  await api('GET', loginUrl('mastodon', MASTODON));
  const { body } = await api('POST', '/v1/auth/mastodon/token', {
    body: { domain: MASTODON, code: `code-${name}` }
  });
  const me = await api('GET', '/v1/users/me', { token: body.liveToken });
  return { id: me.body.id, name, token: body.liveToken };
};

export type TestStreamer = TestUser & { tenantId: number; slug: string };

/** 招待コードを使って配信者になる */
export const loginAsStreamer = async (name?: string): Promise<TestStreamer> => {
  const user = await login(name);
  const inviteId = uniqueName('invite');
  await sql(
    `INSERT INTO "Invite" ("inviteId", "updatedAt") VALUES ($1, now())`,
    [inviteId]
  );
  const { body } = await api('POST', '/v1/tenants', {
    token: user.token,
    body: { inviteCode: inviteId, slug: user.name }
  });
  return { ...user, tenantId: body.tenant.id, slug: body.tenant.slug };
};

export const createLive = async (
  streamer: TestStreamer,
  body: Record<string, unknown> = {}
): Promise<Json> => {
  const res = await api('POST', '/v1/streams', {
    token: streamer.token,
    body: {
      title: 'test live',
      privacy: 'Public',
      sensitive: false,
      tenantId: streamer.tenantId,
      isRecording: false,
      // Web クライアントと同じく、未入力なら空文字を送る
      hashtag: '',
      config: {},
      ...body
    }
  });
  if (res.status !== 200) {
    throw new Error(`createLive: ${JSON.stringify(res.body)}`);
  }
  return res.body.live;
};

export const action = (
  streamer: TestStreamer,
  liveId: number,
  command: string
) =>
  api('POST', `/v1/streams/${liveId}/action`, {
    token: streamer.token,
    body: { command }
  });

export const startedLive = async (
  streamer: TestStreamer,
  body?: Record<string, unknown>
) => {
  const live = await createLive(streamer, body);
  await action(streamer, live.id, 'publish');
  return live;
};

/** 受信したメッセージを溜めておく WebSocket クライアント */
export const connect = async (url: string) => {
  const messages: Json[] = [];
  const socket = new WebSocket(url);
  let closed = false;
  socket.on('message', data => {
    const text = data.toString();
    try {
      messages.push(JSON.parse(text));
    } catch {
      messages.push(text);
    }
  });
  socket.on('close', () => (closed = true));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return {
    socket,
    messages,
    isClosed: () => closed,
    next: (predicate: (message: Json) => boolean) =>
      until(() => messages.find(predicate))
  };
};
