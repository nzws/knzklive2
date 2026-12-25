import {
  action,
  createLive,
  login,
  loginAsStreamer,
  sql,
  startedLive
} from '../support/helpers.ts';
import { MASTODON, MOCK_URL, WEB_URL } from '../support/config.ts';
import { expect, liveUrl, test } from '../support/browser.ts';

test.describe('言語', () => {
  test('ブラウザの言語で表示し、切り替えを覚える', async ({ page }) => {
    await page.goto('/about');
    await expect(
      page.getByRole('heading', { name: 'このウェブサイトについて' })
    ).toBeVisible();

    await page.locator('[aria-haspopup="menu"]', { hasText: '日本語' }).click();
    await page.getByRole('link', { name: 'English' }).click();
    await page.waitForURL('**/about?lang=en');
    await expect(
      page.getByRole('heading', { name: 'About this website' })
    ).toBeVisible();
    expect(
      (await page.context().cookies()).find(c => c.name === 'KNZK_LOCALE')
    ).toMatchObject({ value: 'en' });

    await page.goto('/about');
    await expect(
      page.getByRole('heading', { name: 'About this website' })
    ).toBeVisible();
  });

  test('未対応の言語は日本語、/app への直接アクセスは拒否', async ({
    request
  }) => {
    const get = (path: string, language: string) =>
      request.get(path, { headers: { 'Accept-Language': language } });

    expect(await (await get('/about', 'fr-FR')).text()).toContain(
      'このウェブサイトについて'
    );
    expect(await (await get('/about', 'en-US,en')).text()).toContain(
      'About this website'
    );
    expect((await get('/app/ja/about', 'ja')).status()).toBe(400);
    expect((await get('/unknown-page', 'ja')).status()).toBe(404);
  });
});

test('about ページに運営者の情報を表示する', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByText('contact@example.com')).toBeVisible();
});

test('公開中の配信をトップページとチャンネルページから開ける', async ({
  page
}) => {
  const streamer = await loginAsStreamer();
  const title = `公開配信 ${streamer.slug}`;
  const live = await startedLive(streamer, { title });
  const hidden = `未公開 ${streamer.slug}`;
  await createLive(await loginAsStreamer(), { title: hidden });

  await page.goto('/');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await expect(page.getByText(hidden)).toHaveCount(0);

  await page.getByRole('link', { name: streamer.slug, exact: true }).click();
  await page.waitForURL(`/@${streamer.slug}`);
  await page.getByRole('link', { name: title }).click();
  await page.waitForURL(liveUrl(streamer, live));
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(`^${title} - `));
});

test('存在しないチャンネルと配信は 404', async ({ request }) => {
  expect((await request.get('/@nobody')).status()).toBe(404);
  expect((await request.get('/@nobody/1')).status()).toBe(404);
});

test('配信を開始すると、キャッシュ済みのページが更新される', async ({
  request
}) => {
  const streamer = await loginAsStreamer();
  const live = await createLive(streamer, { title: '再検証される配信' });
  const path = liveUrl(streamer, live);
  expect(await (await request.get(path)).text()).not.toContain(
    '再検証される配信'
  );

  await action(streamer, live.id, 'publish');
  await expect
    .poll(async () => (await request.get(path)).text())
    .toContain('再検証される配信');
});

test('再検証 API は署名のないリクエストを拒否する', async ({ request }) => {
  const url = '/api/revalidate';
  expect((await request.get(url)).status()).toBe(405);
  expect((await request.post(url, { data: {} })).status()).toBe(400);
  expect(
    (
      await request.post(url, {
        data: { signature: 'invalid', data: { paths: ['/'] } }
      })
    ).status()
  ).toBe(401);
});

test('デフォルトのサムネイルを生成する', async ({ page, request }) => {
  const user = await login();
  const url = `/api/default-thumbnail.png?userId=${user.id}`;
  const size = async (maxAge = 86400) => {
    const res = await request.get(url);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
    expect(res.headers()['cache-control']).toBe(`public, max-age=${maxAge}`);
    const png = await res.body();
    return [png.readUInt32BE(16), png.readUInt32BE(20), png.length] as const;
  };

  await sql('UPDATE "User" SET "avatarUrl" = NULL WHERE id = $1', [user.id]);
  const [width, height, plain] = await size();
  expect([width, height]).toEqual([1920, 1080]);

  // アバターがある場合は中央に合成される
  const avatar = await page.request.get('/static/thumbnail-background.png');
  const file = `/files/${user.name}.png`;
  await fetch(`${MOCK_URL}/host/${MASTODON}${file}`, {
    method: 'PUT',
    body: new Uint8Array(await avatar.body())
  });
  await sql('UPDATE "User" SET "avatarUrl" = $2 WHERE id = $1', [
    user.id,
    `https://${MASTODON}${file}`
  ]);
  expect((await size())[2]).not.toBe(plain);

  // 外部に公開されていないアドレスからは取得せず、背景だけを返す
  await sql('UPDATE "User" SET "avatarUrl" = $2 WHERE id = $1', [
    user.id,
    `${MOCK_URL}/host/${MASTODON}${file}`
  ]);
  expect((await size(60))[2]).toBe(plain);

  expect((await request.get('/api/default-thumbnail.png')).status()).toBe(400);
  expect(
    (await request.get('/api/default-thumbnail.png?userId=999999')).status()
  ).toBe(404);
});

test.describe('お知らせ', () => {
  test('未設定や取得失敗でもページは表示する', async ({ page, request }) => {
    const res = await request.get('/api/announcements');
    expect(res.status()).toBe(400);

    await page.goto('/about');
    await page.waitForLoadState('networkidle');
    await expect(
      page.getByRole('heading', { name: 'このウェブサイトについて' })
    ).toBeVisible();
  });

  test('既読にすると次から表示しない', async ({ page }) => {
    const announcement = {
      id: 'D_1',
      title: 'メンテナンスのお知らせ',
      url: 'https://github.com/nzws/knzklive2/discussions/1'
    };
    await page.route('**/api/announcements', route =>
      route.fulfill({ json: [announcement] })
    );
    await page.goto('/about');
    const link = page.getByRole('link', { name: announcement.title });
    await expect(link).toHaveAttribute('href', announcement.url);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(link).toHaveCount(0);

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(link).toHaveCount(0);
  });
});

test('OGP などの外部クローラーが読む HTML に配信名が含まれる', async ({
  request
}) => {
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer, { title: 'クローラー向け' });
  const html = await (
    await request.get(WEB_URL + liveUrl(streamer, live))
  ).text();
  expect(html).toMatch(/<title[^>]*>クローラー向け - /);
});
