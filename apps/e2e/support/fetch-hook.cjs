/**
 * テスト対象プロセスに `node --require` で差し込むフック。
 * *.example.com への HTTPS リクエストだけをモックサーバーへ転送する。
 */
const { createRequire } = require('node:module');

const mock = process.env.E2E_MOCK_URL;

const wrap = originalFetch => (input, init) => {
  const raw =
    typeof input === 'string' ? input : input instanceof URL ? input.href : '';
  const matched = /^https:\/\/([a-z0-9.-]+\.example\.com)(\/.*)?$/.exec(raw);

  return matched
    ? originalFetch(`${mock}/host/${matched[1]}${matched[2] || '/'}`, {
        ...init,
        // 外部のアドレスだけに接続する設定を外す
        dispatcher: undefined
      })
    : originalFetch(input, init);
};

globalThis.fetch = wrap(globalThis.fetch);

const undici = createRequire(`${process.cwd()}/package.json`)('undici');
undici.fetch = wrap(undici.fetch);
