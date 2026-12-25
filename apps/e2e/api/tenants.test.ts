import { describe, expect, it } from 'vitest';
import {
  api,
  createLive,
  login,
  loginAsStreamer,
  sql,
  startedLive,
  uniqueName
} from '../support/helpers.ts';

describe('テナント作成', () => {
  it('招待コードは1回だけ使える', async () => {
    const streamer = await loginAsStreamer();
    const {
      body: { invite }
    } = await api('POST', '/v1/invites', {
      token: streamer.token
    });
    expect(invite).toEqual({
      inviteId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdBy: streamer.id
    });

    const user = await login();
    const slug = uniqueName('Slug');
    const created = await api('POST', '/v1/tenants', {
      token: user.token,
      body: { inviteCode: invite.inviteId, slug }
    });
    expect(created.body).toEqual({
      tenant: {
        id: expect.any(Number),
        slug: slug.toLowerCase(),
        ownerId: user.id
      }
    });

    const again = await api('POST', '/v1/tenants', {
      token: user.token,
      body: { inviteCode: invite.inviteId, slug: uniqueName() }
    });
    expect(again).toMatchObject({
      status: 400,
      body: { message: '招待コードはすでに使われています' }
    });

    const list = await api('GET', '/v1/invites', { token: streamer.token });
    expect(list.body).toEqual([{ ...invite, usedBy: user.id }]);
  });

  it('同時に使っても、招待コードで作れるのは1つだけ', async () => {
    const streamer = await loginAsStreamer();
    const {
      body: { invite }
    } = await api('POST', '/v1/invites', { token: streamer.token });
    const user = await login();
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        api('POST', '/v1/tenants', {
          token: user.token,
          body: { inviteCode: invite.inviteId, slug: uniqueName() }
        })
      )
    );
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.filter(r => r.status === 400)).toHaveLength(19);
  });

  it('不正な入力はそれぞれの理由で拒否する', async () => {
    const streamer = await loginAsStreamer();
    const {
      body: { invite }
    } = await api('POST', '/v1/invites', {
      token: streamer.token
    });
    const user = await login();
    const post = async (inviteCode: string, slug: string) =>
      (
        await api('POST', '/v1/tenants', {
          token: user.token,
          body: { inviteCode, slug }
        })
      ).body.message;

    expect(await post('unknown', 'abc')).toBe('招待コードが見つかりません');
    expect(await post(invite.inviteId, 'あいう')).toBe(
      '配信者IDには半角英数字のみ使用できます'
    );
    expect(await post(invite.inviteId, streamer.slug.toUpperCase())).toBe(
      '配信者IDはすでに使われています'
    );
  });
});

describe('招待コード', () => {
  it('配信者でなければ作れない / 5個まで', async () => {
    const user = await login();
    expect(
      (await api('POST', '/v1/invites', { token: user.token })).body.message
    ).toBe('招待コードを作成するには、既に配信者である必要があります。');

    const streamer = await loginAsStreamer();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        api('POST', '/v1/invites', { token: streamer.token })
      )
    );
    expect(results.filter(r => r.status === 200)).toHaveLength(5);
    expect(
      await api('POST', '/v1/invites', { token: streamer.token })
    ).toMatchObject({
      status: 400,
      body: { message: '招待コードは5個まで発行できます。' }
    });
  });
});

describe('テナントの取得と更新', () => {
  it('slug と ID のどちらでも引ける', async () => {
    const streamer = await loginAsStreamer(uniqueName('s'));
    const expected = {
      id: streamer.tenantId,
      slug: streamer.slug,
      ownerId: streamer.id
    };
    expect(
      (await api('GET', `/v1/tenants/find/${streamer.slug}`)).body
    ).toEqual(expected);
    expect(
      (await api('GET', `/v1/tenants/find/${streamer.tenantId}`)).body
    ).toEqual(expected);
    expect(await api('GET', '/v1/tenants/find/unknownslug')).toMatchObject({
      status: 404,
      body: { errorCode: 'tenant_not_found' }
    });
  });

  it('所有者だけが設定を参照・更新できる', async () => {
    const streamer = await loginAsStreamer();
    const other = await login();
    const path = `/v1/tenants/${streamer.tenantId}`;
    const slug = uniqueName('New');

    expect(
      await api('PATCH', path, {
        token: streamer.token,
        body: {
          displayName: '表示名',
          slug,
          config: {
            exploreInOtherTenants: false,
            webhookUrl: 'https://hook.example.com/'
          }
        }
      })
    ).toMatchObject({ status: 200, body: { success: true } });
    expect((await api('GET', path, { token: streamer.token })).body).toEqual({
      tenant: {
        id: streamer.tenantId,
        slug: slug.toLowerCase(),
        ownerId: streamer.id,
        displayName: '表示名'
      },
      config: {
        exploreInOtherTenants: false,
        webhookUrl: 'https://hook.example.com/'
      }
    });

    expect((await api('GET', path)).status).toBe(401);
    expect(await api('GET', path, { token: other.token })).toMatchObject({
      status: 403,
      body: { errorCode: 'forbidden' }
    });
    expect(
      (await api('PATCH', path, { token: other.token, body: { config: {} } }))
        .status
    ).toBe(403);
    expect(
      await api('PATCH', path, {
        token: streamer.token,
        body: { slug: 'a b', config: {} }
      })
    ).toMatchObject({ status: 400 });
    expect(
      (await api('PATCH', path, { token: streamer.token, body: {} })).status
    ).toBe(400);
  });

  it('自分のテナント一覧に直近の配信が付く', async () => {
    const streamer = await loginAsStreamer();
    const before = await api('GET', '/v1/tenants', { token: streamer.token });
    expect(before.body).toEqual([
      {
        tenant: {
          id: streamer.tenantId,
          slug: streamer.slug,
          ownerId: streamer.id
        }
      }
    ]);

    const live = await createLive(streamer);
    const after = await api('GET', '/v1/tenants', { token: streamer.token });
    expect(after.body[0].recentLive).toEqual({
      ...live,
      config: {
        preferThumbnailType: 'generate',
        isRequiredFollowing: false,
        isRequiredFollower: false
      }
    });
  });
});

describe('配信一覧', () => {
  it('21件ごとにページングする', async () => {
    const streamer = await loginAsStreamer();
    await sql(
      `INSERT INTO "Live" ("idInTenant", "userId", "tenantId", "startedAt", "endedAt", "title", "privacy")
       SELECT i, $1, $2, now() - (i || ' minutes')::interval, now(), 'live ' || i, 'Public'
       FROM generate_series(1, 25) i`,
      [streamer.id, streamer.tenantId]
    );
    const get = async (query: string) =>
      (await api('GET', `/v1/tenants/find/${streamer.slug}/lives${query}`))
        .body;

    const first = await get('');
    expect(first.lives).toHaveLength(21);
    expect(first.hasNext).toBe(true);
    expect(first.lives[0].title).toBe('live 1');

    const second = await get('?page=2');
    expect(second.lives.map((l: { title: string }) => l.title)).toEqual([
      'live 22',
      'live 23',
      'live 24',
      'live 25'
    ]);
    expect(second.hasNext).toBe(false);

    expect(
      await api('GET', `/v1/tenants/find/${streamer.slug}/lives?page=0`)
    ).toMatchObject({ status: 400 });
  });

  it('見る権限のない配信は含めない', async () => {
    const streamer = await loginAsStreamer();
    await startedLive(streamer, { privacy: 'Private' });
    const path = `/v1/tenants/find/${streamer.slug}/lives`;
    expect((await api('GET', path)).body).toEqual({
      lives: [],
      hasNext: false
    });

    const viewer = await login();
    const { body } = await api('GET', path, { token: viewer.token });
    expect(body.lives).toHaveLength(1);
    expect(body.lives[0]).toMatchObject({
      privacy: 'Private',
      watchingCurrentCount: 0
    });
  });
});

describe('オートモデレーション', () => {
  it('追加・一覧・削除ができ、重複は拒否する', async () => {
    const streamer = await loginAsStreamer();
    const path = `/v1/tenants/${streamer.tenantId}/auto-mod`;
    const { token } = streamer;
    const body = { type: 'Text', value: 'spam' };

    expect((await api('POST', path, { token, body })).body).toEqual({
      success: true
    });
    expect(await api('POST', path, { token, body })).toMatchObject({
      status: 400,
      body: { message: 'そのルールは既に存在します' }
    });
    expect(
      (await api('POST', path, { token, body: { ...body, type: 'X' } })).status
    ).toBe(400);

    const { body: list } = await api('GET', path, { token });
    expect(list).toEqual([{ id: expect.any(Number), ...body }]);

    const other = await loginAsStreamer();
    expect((await api('GET', path, { token: other.token })).status).toBe(403);
    // 他人のテナント経由では消せない
    await api(
      'DELETE',
      `/v1/tenants/${other.tenantId}/auto-mod/${list[0].id}`,
      {
        token: other.token
      }
    );
    expect((await api('GET', path, { token })).body).toHaveLength(1);

    expect(
      (await api('DELETE', `${path}/${list[0].id}`, { token })).body
    ).toEqual({ success: true });
    expect((await api('GET', path, { token })).body).toEqual([]);
  });
});
