/**
 * テスト対象プロセスに `node --require` で差し込むフック。
 * *.example.com への HTTPS リクエストだけをモックサーバーへ転送する。
 */
const mock = process.env.E2E_MOCK_URL;
const originalFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const raw =
    typeof input === 'string' ? input : input instanceof URL ? input.href : '';
  const matched = /^https:\/\/([a-z0-9.-]+\.example\.com)(\/.*)?$/.exec(raw);

  return matched
    ? originalFetch(`${mock}/host/${matched[1]}${matched[2] || '/'}`, init)
    : originalFetch(input, init);
};
