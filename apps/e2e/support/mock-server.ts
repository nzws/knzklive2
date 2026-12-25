/**
 * 外部サービス（Mastodon / Misskey / mycroblog / S3 / Push / Video / Webhook の受け口）の代役。
 * 受け取ったリクエストを全て記録し、`/__control/*` から参照・操作できる。
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { WebSocketServer, type WebSocket } from 'ws';
import { MASTODON, MISSKEY, MYCROBLOG, OLD_MISSKEY, TMP } from './config.ts';

export type RecordedRequest = {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  body: unknown;
  bodyBase64: string;
};

type Relation = { following: boolean; followed_by: boolean };

let requests: RecordedRequest[] = [];
let relations: Record<string, Relation> = {};
let streamingMessages: unknown[] = [];
let srsStream: unknown;
let pushedBytes = 0;
let backend: Record<
  string,
  { status: number; body: unknown; headers?: Record<string, string> }
> = {};
/** 使われたリフレッシュトークン */
let usedRefreshTokens = new Set<string>();
const files = new Map<string, Buffer>();
const sockets = new Set<WebSocket>();

/**
 * 配信中のように、FLV を実際の時間に合わせて送る。
 * 一度に送ると、プレイヤーが末尾まで飛んですぐに再生し終えてしまう
 */
const sendFlv = (send: (data: Buffer) => void) => {
  const file = readFileSync(`${TMP}/media/stream.flv`);
  const startedAt = Date.now();
  // ファイルヘッダー（9バイト）と、最初の PreviousTagSize（4バイト）
  let offset = 13;
  send(file.subarray(0, offset));

  const timer = setInterval(() => {
    const begin = offset;
    while (offset < file.length) {
      const timestamp =
        file.readUIntBE(offset + 4, 3) + file.readUInt8(offset + 7) * 2 ** 24;
      if (timestamp > Date.now() - startedAt) {
        break;
      }
      // タグヘッダー（11バイト）、本体、PreviousTagSize（4バイト）
      offset += 11 + file.readUIntBE(offset + 1, 3) + 4;
    }
    if (offset > begin) {
      send(file.subarray(begin, offset));
    }
    if (offset >= file.length) {
      clearInterval(timer);
    }
  }, 30);

  return () => clearInterval(timer);
};

const reset = () => {
  requests = [];
  relations = {};
  srsStream = undefined;
  backend = {};
  usedRefreshTokens = new Set();
  files.clear();
};

const userFromToken = (authorization?: string) =>
  /^(?:Bearer )?token-([a-z0-9]+)$/.exec(authorization || '')?.[1];

/** mycroblog の API。Mastodon とパスが同じものも、応答の形が違う */
const handleMycroblog = (
  host: string,
  path: string,
  req: RecordedRequest
): [number, unknown] | undefined => {
  const body = (req.body || {}) as Record<string, string>;
  const user = userFromToken(req.headers.authorization);
  const issueTokens = (name: string, count: number): [number, unknown] => [
    200,
    {
      access_token: `token-${name}`,
      refresh_token: `refresh-${name}-${count}`,
      token_type: 'Bearer',
      // short から始まる名前は、すぐに期限が切れる
      expires_in: name.startsWith('short') ? 1 : 3600
    }
  ];

  switch (`${req.method} ${path}`) {
    case 'GET /api/v1/instance':
      return [200, { domain: host, name: host, version: '0.1.0' }];
    case 'POST /oauth/token': {
      const code = /^code-(.+)$/.exec(body.code || '')?.[1];
      if (code) {
        return issueTokens(code, 0);
      }
      const refresh = /^refresh-(.+)-(\d+)$/.exec(body.refresh_token || '');
      if (!refresh || usedRefreshTokens.has(body.refresh_token)) {
        return [400, { error: 'invalid_grant' }];
      }
      usedRefreshTokens.add(body.refresh_token);
      return issueTokens(refresh[1], Number(refresh[2]) + 1);
    }
    case 'GET /api/v1/accounts/verify_credentials':
      return user
        ? [
            200,
            {
              id: `internal-${user}`,
              username: user,
              acct: user,
              domain: host,
              display_name: `${user} display`,
              avatar: {
                small: { url: `https://${host}/avatars/${user}.png` }
              },
              url: `https://${host}/@${user}`
            }
          ]
        : [401, { status: 401, type: '/api/v1/problems/invalid-token' }];
    case 'GET /api/v1/accounts/relationships': {
      const relation = relations[user || ''];
      return [200, { items: [{ id: req.query.id, ...relation }] }];
    }
    case 'POST /api/v1/statuses':
      return user ? [201, { id: '1' }] : [401, { status: 401 }];
  }

  return undefined;
};

const SOFTWARE: Record<string, string> = {
  [MASTODON]: 'mastodon',
  [MISSKEY]: 'misskey',
  [OLD_MISSKEY]: 'misskey',
  [MYCROBLOG]: 'my'
};

const handleFediverse = (
  host: string,
  req: RecordedRequest
): [number, unknown] => {
  const path = req.path.replace(`/host/${host}`, '');
  const mycroblog =
    host === MYCROBLOG ? handleMycroblog(host, path, req) : undefined;
  if (mycroblog) {
    return mycroblog;
  }

  const body = (req.body || {}) as Record<string, string>;
  const user = userFromToken(req.headers.authorization);
  const profile = (name: string) => ({
    id: `internal-${name}`,
    username: name,
    acct: name,
    display_name: `${name} display`,
    avatar: `https://${host}/avatars/${name}.png`,
    url: `https://${host}/@${name}`
  });

  switch (`${req.method} ${path}`) {
    case 'GET /.well-known/nodeinfo':
      return SOFTWARE[host]
        ? [
            200,
            {
              links: [
                {
                  rel: 'http://nodeinfo.diaspora.software/ns/schema/2.0',
                  href: `https://${host}/nodeinfo/2.0`
                }
              ]
            }
          ]
        : [404, { error: 'not found' }];
    case 'GET /nodeinfo/2.0':
      return [200, { software: { name: SOFTWARE[host], version: '1.0.0' } }];

    // Mastodon
    case 'GET /api/v1/instance':
      return host === MASTODON
        ? [200, { uri: host, title: host, version: '4.6.0' }]
        : [404, { error: 'not found' }];
    case 'POST /api/v1/apps':
      // 登録のたびに別のクライアントになる
      return [
        200,
        {
          client_id: [
            'client-id',
            requests.filter(r => r.path === req.path).length
          ]
            .filter(v => v !== 1)
            .join('-'),
          client_secret: 'client-secret'
        }
      ];
    case 'POST /oauth/token': {
      const name = /^code-(.+)$/.exec(body.code || '')?.[1];
      return name
        ? [200, { access_token: `token-${name}` }]
        : [400, { error: 'invalid_grant' }];
    }
    case 'POST /oauth/revoke':
      return [200, {}];
    case 'GET /api/v1/accounts/verify_credentials':
      return user ? [200, profile(user)] : [401, { error: 'unauthorized' }];
    case 'GET /api/v1/accounts/lookup':
      return [200, { ...profile('x'), id: `internal-${req.query.acct}` }];
    // bot でのフォロー。完全に一致するもの以外も返す
    case 'GET /api/v1/accounts/search': {
      const [username, domain] = req.query.q.split('@');
      const remote = (name: string) => ({
        ...profile(name),
        id: `internal-${name}@${domain}`,
        acct: `${name}@${domain}`,
        url: `https://${domain}/@${name}`
      });
      return [200, [remote(`${username}2`), remote(username)]];
    }
    case 'GET /api/v1/accounts/relationships':
      return [
        200,
        [
          {
            id: req.query.id,
            ...(relations[user || ''] || {
              following: false,
              followed_by: false
            })
          }
        ]
      ];
    case 'POST /api/v1/statuses':
      return [200, { id: '1' }];

    // Misskey
    case 'POST /api/meta':
      return SOFTWARE[host] === 'misskey'
        ? [200, { version: '2026.12.0' }]
        : [404, { error: 'not found' }];
    case 'GET /.well-known/oauth-authorization-server':
      return host === MISSKEY || host === MYCROBLOG
        ? [
            200,
            {
              issuer: `https://${host}`,
              authorization_endpoint: `https://${host}/oauth/authorize`,
              token_endpoint: `https://${host}/oauth/token`,
              code_challenge_methods_supported: ['S256'],
              ...(host === MYCROBLOG && {
                client_id_metadata_document_supported: true
              })
            }
          ]
        : [404, { error: 'not found' }];
    case 'POST /api/i': {
      const name = userFromToken(body.i);
      return name
        ? [
            200,
            {
              id: `internal-${name}`,
              username: name,
              name: `${name} display`,
              avatarUrl: `https://${host}/avatars/${name}.png`
            }
          ]
        : [401, { error: { code: 'AUTHENTICATION_FAILED' } }];
    }
    case 'POST /api/users/show':
      return [
        200,
        {
          id: `internal-${body.username}@${body.host}`,
          username: body.username
        }
      ];
    case 'POST /api/users/relation': {
      const relation = relations[userFromToken(body.i) || ''];
      return [
        200,
        {
          id: body.userId,
          isFollowing: relation?.following ?? false,
          isFollowed: relation?.followed_by ?? false
        }
      ];
    }
    case 'POST /api/notes/create':
      return [200, { createdNote: { id: '1' } }];
  }
  if (req.method === 'POST' && /^\/api\/v1\/accounts\/.+\/follow$/.test(path)) {
    return [200, { following: true, requested: false }];
  }

  return [404, { error: 'not found' }];
};

const handleControl = (req: RecordedRequest): [number, unknown] => {
  const body = req.body as Record<string, never>;

  switch (req.path) {
    case '/__control/requests':
      return [200, requests];
    case '/__control/reset':
      reset();
      return [200, {}];
    case '/__control/relations':
      relations = { ...relations, ...body };
      return [200, {}];
    case '/__control/srs-stream':
      srsStream = body;
      return [200, {}];
    case '/__control/backend':
      backend = { ...backend, ...body };
      return [200, {}];
    case '/__control/pushed-bytes':
      return [200, pushedBytes];
    case '/__control/streaming/messages':
      return [200, streamingMessages];
    case '/__control/streaming/send':
      sockets.forEach(socket => socket.send(JSON.stringify(body)));
      return [200, { clients: sockets.size }];
    case '/__control/streaming/disconnect':
      sockets.forEach(socket => socket.terminate());
      return [200, {}];
  }

  return [404, {}];
};

const listener: http.RequestListener = (req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const url = new URL(req.url || '/', 'http://localhost');
    const raw = Buffer.concat(chunks);
    let body: unknown;
    try {
      body = req.headers['content-type']?.startsWith(
        'application/x-www-form-urlencoded'
      )
        ? Object.fromEntries(new URLSearchParams(raw.toString()))
        : JSON.parse(raw.toString());
    } catch {
      body = undefined;
    }

    const recorded: RecordedRequest = {
      method: req.method || '',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      body,
      bodyBase64: raw.toString('base64')
    };
    const send = (
      status: number,
      data: unknown,
      headers?: Record<string, string>
    ) => {
      res.writeHead(status, {
        ...headers,
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(JSON.stringify(data));
    };

    if (url.pathname.startsWith('/__control/')) {
      return send(...handleControl(recorded));
    }
    requests.push(recorded);

    if (backend[url.pathname]) {
      const { status, body, headers } = backend[url.pathname];
      return send(status, body, headers);
    }

    const host = /^\/host\/([^/]+)/.exec(url.pathname)?.[1];
    if (host && !url.pathname.startsWith(`/host/${host}/files/`)) {
      return send(...handleFediverse(host, recorded));
    }

    // HLS（配信エージェントと動画変換サーバーの代役）
    if (/^\/static\/.+\.m3u8$/.test(url.pathname)) {
      const isLive = url.pathname.startsWith('/static/live/');
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Access-Control-Allow-Origin': '*'
      });
      return res.end(
        [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:20',
          '#EXTINF:20,',
          'segment.ts',
          isLive ? '' : '#EXT-X-ENDLIST'
        ].join('\n')
      );
    }
    if (url.pathname.endsWith('/segment.ts')) {
      res.writeHead(200, {
        'Content-Type': 'video/mp2t',
        'Access-Control-Allow-Origin': '*'
      });
      return res.end(readFileSync(`${TMP}/media/segment.ts`));
    }

    // FLV。配信中のように、送り終えても接続は開いたままにする
    if (/^\/streaming\/live\/.+\.flv$/.test(url.pathname)) {
      res.writeHead(200, {
        'Content-Type': 'video/x-flv',
        'Access-Control-Allow-Origin': '*'
      });
      res.on(
        'close',
        sendFlv(data => res.write(data))
      );
      return;
    }

    if (/^\/(s3|files|host\/[^/]+\/files)\//.test(url.pathname)) {
      if (req.method === 'PUT') {
        files.set(url.pathname, raw);
        res.writeHead(200, { ETag: '"etag"' });
        return res.end();
      }
      const file = files.get(url.pathname);
      res.writeHead(file ? 200 : 404, { 'Content-Type': 'image/png' });
      return res.end(file);
    }

    if (url.pathname.startsWith('/api/v1/streams/')) {
      return send(200, { code: 0, stream: srsStream });
    }

    // Push / Video / Web / Webhook の受け口、SRS の kickoff など
    return send(200, { success: true, code: 0, message: 'OK' });
  });
};

const plain = http
  .createServer(listener)
  .listen(Number(process.env.E2E_MOCK_PORT), '127.0.0.1');

const tls = https
  .createServer(
    {
      key: readFileSync(`${TMP}/key.pem`),
      cert: readFileSync(`${TMP}/cert.pem`)
    },
    listener
  )
  .listen(Number(process.env.E2E_MOCK_TLS_PORT), '127.0.0.1');

new WebSocketServer({ server: tls }).on('connection', (socket, req) => {
  sockets.add(socket);
  streamingMessages.push({ type: '__connected', url: req.url });
  socket.on('message', data =>
    streamingMessages.push(JSON.parse(data.toString()))
  );
  socket.on('close', () => sockets.delete(socket));
});

// 配信エージェントの代役。視聴者には FLV を送り、ブラウザからの配信は受け取ったサイズを記録する
new WebSocketServer({ server: plain }).on('connection', (socket, req) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname.includes('/stream-watch/')) {
    socket.on(
      'close',
      sendFlv(data => socket.send(data))
    );
  } else {
    socket.on('message', data => {
      pushedBytes += (data as Buffer).length;
    });
    socket.send(JSON.stringify({ type: 'ready' }));
  }
});
