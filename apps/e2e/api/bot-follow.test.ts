import { beforeEach, describe, expect, it } from 'vitest';
import { MASTODON, MISSKEY } from '../support/config.ts';
import {
  api,
  CODE_VERIFIER,
  control,
  login,
  recorded,
  redis,
  uniqueName,
  until
} from '../support/helpers.ts';

beforeEach(() => control('reset', {}));

const SEARCH = `/host/${MASTODON}/api/v1/accounts/search`;
const followPath = (name: string) =>
  `/host/${MASTODON}/api/v1/accounts/${encodeURIComponent(`internal-${name}@${MISSKEY}`)}/follow`;

const signIn = async (name: string) => {
  const { status, body } = await api('POST', '/v1/auth/misskey/token', {
    body: {
      domain: MISSKEY,
      code: `code-${name}`,
      codeVerifier: CODE_VERIFIER
    }
  });
  expect(status).toBe(200);
  const me = await api('GET', '/v1/users/me', { token: body.liveToken });
  return {
    misskeyToken: body.misskeyToken as string,
    key: `botFollow:${MASTODON}:${me.body.id}`
  };
};
const searches = async (name: string) =>
  (await recorded(SEARCH)).filter(r => r.query.q === `${name}@${MISSKEY}`);
const waitForState = (key: string, state: string) =>
  until(() => redis('get', key) === state);

describe('bot でのフォロー', () => {
  it('ログインした人を1度だけフォローする', async () => {
    const name = uniqueName();
    const { key, misskeyToken } = await signIn(name);
    await waitForState(key, 'done');

    const [search] = await searches(name);
    expect(search.query).toMatchObject({ resolve: 'true' });
    expect(search.headers.authorization).toBe('Bearer streaming-token');
    expect(await recorded(followPath(name))).toMatchObject([
      { method: 'POST', headers: { authorization: 'Bearer streaming-token' } }
    ]);
    expect(redis('ttl', key)).toBe('-1');

    await signIn(name);
    const refreshed = await api('POST', '/v1/auth/misskey/refresh', {
      body: { domain: MISSKEY, token: misskeyToken }
    });
    expect(refreshed.status).toBe(200);
    // 後から登録した人の処理が終わっても、増えていない
    await waitForState((await signIn(uniqueName())).key, 'done');
    expect(await searches(name)).toHaveLength(1);
  });

  it('すでにログインしている人は、トークンを更新したときにフォローする', async () => {
    const name = uniqueName();
    const { key, misskeyToken } = await signIn(name);
    await waitForState(key, 'done');
    redis('del', key);

    await api('POST', '/v1/auth/misskey/refresh', {
      body: { domain: MISSKEY, token: misskeyToken }
    });
    await waitForState(key, 'done');
  });

  it('bot と同じサーバーの人はフォローしない', async () => {
    const { name, id } = await login();
    await waitForState((await signIn(uniqueName())).key, 'done');
    expect(redis('exists', `botFollow:${MASTODON}:${id}`)).toBe('0');
    expect(
      (await recorded(SEARCH)).filter(r => r.query.q.startsWith(name))
    ).toEqual([]);
  });

  it('相手に拒否されていたら、次からは試さない', async () => {
    const name = uniqueName();
    await control('backend', {
      [followPath(name)]: {
        status: 403,
        body: { error: 'This action is not allowed' }
      }
    });
    await waitForState((await signIn(name)).key, 'done');
  });

  it('トークンの権限が足りなければ、次のログインで試し直す', async () => {
    const name = uniqueName();
    await control('backend', {
      [followPath(name)]: {
        status: 403,
        body: { error: 'This action is outside the authorized scopes' }
      }
    });
    const { key } = await signIn(name);
    await until(async () => (await recorded(followPath(name))).length === 1);
    expect(redis('exists', key)).toBe('0');

    await control('reset', {});
    // 前の処理が終わるまでは追加されない
    await until(async () => {
      await signIn(name);
      return redis('get', key) === 'done';
    });
  });

  it('見つからなければ間隔を空けて試し、似た名前の人もフォローしない', async () => {
    const name = uniqueName();
    await control('backend', {
      [SEARCH]: {
        status: 200,
        body: [
          {
            id: '1',
            username: name,
            acct: `${name}@other.example.com`,
            url: `https://other.example.com/@${name}`
          }
        ]
      }
    });
    const { key } = await signIn(name);
    await until(async () => (await searches(name)).length === 1);
    await signIn(name);
    await new Promise(r => setTimeout(r, 1000));
    expect(await searches(name)).toHaveLength(1);
    expect(redis('exists', key)).toBe('0');
    expect(await recorded(`/host/${MASTODON}/api/v1/accounts/1/`)).toEqual([]);
  });

  // キュー全体が止まるので最後に行う
  it('回数制限を受けたら、解除されるまで待つ', async () => {
    await control('backend', {
      [SEARCH]: { status: 429, body: { error: 'Too many requests' } }
    });
    const first = uniqueName();
    const { key } = await signIn(first);
    await until(async () => (await searches(first)).length === 1);

    const second = uniqueName();
    await signIn(second);
    await new Promise(r => setTimeout(r, 1000));
    expect(await searches(second)).toEqual([]);
    expect(await searches(first)).toHaveLength(1);
    expect(redis('exists', key)).toBe('0');
  });
});
