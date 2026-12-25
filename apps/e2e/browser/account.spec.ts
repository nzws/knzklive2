import { createHash } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { SERVER_URL, WEB_URL } from '../support/config.ts';
import {
  api,
  login,
  loginAsStreamer,
  recorded,
  sql,
  uniqueName,
  until
} from '../support/helpers.ts';
import {
  DOMAINS,
  expect,
  openUserMenu,
  signInAs,
  test
} from '../support/browser.ts';

const openLogin = async (page: Page, type: keyof typeof DOMAINS) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'ログイン' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: type }).click();
  await dialog.getByRole('textbox').fill(DOMAINS[type]);
  return dialog.getByRole('button', { name: 'ログイン' });
};

/**
 * 認可画面の代わりに、`answer` が返す URL へ移動させる。
 * リダイレクト先への通信は route で受け取れないので、サーバーの応答を書き換える
 */
const answerAuthorize = (
  context: BrowserContext,
  type: keyof typeof DOMAINS,
  answer: (url: URL) => string
) =>
  context.route(
    `${SERVER_URL}/v1/auth/${type.toLowerCase()}/login**`,
    async route => {
      const response = await route.fetch({ maxRedirects: 0 });
      const url = new URL(response.headers().location || '');
      expect(url.host).toBe(DOMAINS[type]);
      await route.fulfill({
        status: 302,
        headers: { Location: answer(url) }
      });
    }
  );

test('Mastodon でログインし、ログアウトする', async ({ page, context }) => {
  const name = uniqueName();
  await answerAuthorize(context, 'Mastodon', ({ pathname, searchParams }) => {
    expect(pathname).toBe('/oauth/authorize');
    const redirect = searchParams.get('redirect_uri');
    return `${redirect}?code=code-${name}&state=${searchParams.get('state')}`;
  });

  await (await openLogin(page, 'Mastodon')).click();
  await expect(page.getByText('ログインしました')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 再読み込みしてもログイン状態が続く
  await page.reload();
  await openUserMenu(page, { id: 0, name, token: '' });
  await expect(page.getByText(`👋 ${name} display 👋`)).toBeVisible();
  await page.getByRole('menuitem', { name: 'ログアウト' }).click();
  await expect(page.getByText('ログアウトしました')).toBeVisible();
  await expect(page.getByRole('button', { name: 'ログイン' })).toBeVisible();
  await until(async () =>
    (await recorded(`/host/${DOMAINS.Mastodon}/oauth/revoke`)).some(r =>
      JSON.stringify(r.body).includes(`token-${name}`)
    )
  );
  expect(
    await page.evaluate(() => localStorage.getItem('knzklive-token'))
  ).toBeNull();
});

test('Misskey でログインする', async ({ page, context }) => {
  const name = uniqueName();
  let challenge = '';
  await answerAuthorize(context, 'Misskey', ({ pathname, searchParams }) => {
    expect(pathname).toBe('/oauth/authorize');
    challenge = searchParams.get('code_challenge') || '';
    const redirect = searchParams.get('redirect_uri');
    return `${redirect}?code=code-${name}&state=${searchParams.get('state')}`;
  });

  await (await openLogin(page, 'Misskey')).click();
  await expect(page.getByText('ログインしました')).toBeVisible();
  await openUserMenu(page, { id: 0, name, token: '' });
  await expect(page.getByText(`👋 ${name} display 👋`)).toBeVisible();

  const exchanged = (await recorded(`/host/${DOMAINS.Misskey}/oauth/token`))
    .map(r => r.body as Record<string, string>)
    .find(body => body.code === `code-${name}`);
  expect(
    createHash('sha256')
      .update(exchanged?.code_verifier || '')
      .digest('base64url')
  ).toBe(challenge);
});

test('OAuth に対応していない Misskey では理由を表示する', async ({ page }) => {
  const submit = await openLogin(page, 'Misskey');
  await page.getByRole('dialog').getByRole('textbox').fill('old.example.com');
  const popupPromise = page.waitForEvent('popup');
  await submit.click();
  await expect(
    (await popupPromise).getByText('Misskey 2023.9.0 以降')
  ).toBeVisible();
});

test('Misskey の認可画面でキャンセルするとウィンドウを閉じる', async ({
  page,
  context
}) => {
  await answerAuthorize(
    context,
    'Misskey',
    ({ searchParams }) =>
      `${searchParams.get('redirect_uri')}?error=access_denied&state=${searchParams.get('state')}`
  );
  const popupPromise = page.waitForEvent('popup');
  await (await openLogin(page, 'Misskey')).click();
  const popup = await popupPromise;
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(
    await page.evaluate(() => localStorage.getItem('knzklive-token'))
  ).toBeNull();
});

test('始めたログインと一致しない応答は受け付けない', async ({
  page,
  context
}) => {
  // 認可画面の代わり。ログインの応答はテストから直接送る
  let state = '';
  await answerAuthorize(context, 'Mastodon', ({ searchParams }) => {
    state = searchParams.get('state') || '';
    return `${WEB_URL}/about`;
  });
  const popupPromise = page.waitForEvent('popup');
  await (await openLogin(page, 'Mastodon')).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(`${WEB_URL}/about`, { timeout: 15_000 });
  const opener = await popup.evaluate(() => window.opener as unknown);
  expect(opener).toBeNull();

  expect(state).not.toBe('');
  for (const query of [
    `state=${state}&domain=${DOMAINS.Misskey}`,
    `state=${'x'.repeat(36)}&domain=${DOMAINS.Mastodon}`
  ]) {
    await popup.goto(`${WEB_URL}/auth/callback?code=code-x&${query}`);
    await expect(popup.getByText('エラーが発生しました')).toBeVisible();
  }
  expect(
    await page.evaluate(() => localStorage.getItem('knzklive-token'))
  ).toBeNull();
});

test('不正なドメインではログインを始めない', async ({ page }) => {
  const submit = await openLogin(page, 'Mastodon');
  const input = page.getByRole('dialog').getByRole('textbox');
  await input.fill('https://example.com/');
  await submit.click();
  await expect(page.getByText(/無効なドメインです/)).toBeVisible();

  await input.fill('');
  await submit.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
});

test('招待コードでテナントを作り、設定を変更する', async ({
  page,
  context
}) => {
  const user = await login();
  await signInAs(context, user);
  const invite = uniqueName('invite');
  await sql(
    `INSERT INTO "Invite" ("inviteId", "updatedAt") VALUES ($1, now())`,
    [invite]
  );

  await page.goto('/');
  await openUserMenu(page, user);
  await page.getByRole('menuitem', { name: '個人アカウント設定' }).click();
  await page.waitForURL('/account/settings');
  const submit = page.getByRole('button', { name: 'テナントを作成' });
  await page.getByLabel('招待コード').first().fill('wrong');
  await submit.click();
  await expect(page.getByText('エラーが発生しました')).toBeVisible();

  await page.getByLabel('招待コード').first().fill(invite);
  await submit.click();
  await page.waitForURL(`/@${user.name}/settings`);
  await expect(page.getByText('KnzkLive の配信者になりました🎉')).toBeVisible();

  const name = page.getByLabel('チャンネル表示名');
  await expect(page.getByLabel('チャンネルID')).toHaveValue(user.name);
  await name.fill('テストチャンネル');
  await page.getByLabel('Webhook URL').fill('https://hook.example.com/test');
  await page.getByText('トップページや他のページで配信を表示する').click();
  await page.getByRole('button', { name: '保存' }).click();
  await until(async () => {
    const { body } = await api('GET', `/v1/tenants/find/${user.name}`);
    return body.displayName === 'テストチャンネル';
  });

  await page.reload();
  await expect(name).toHaveValue('テストチャンネル');
  await expect(page.getByLabel('Webhook URL')).toHaveValue(
    'https://hook.example.com/test'
  );
  await expect(page.getByRole('checkbox')).not.toBeChecked();
});

test('配信者は招待コードを発行できる', async ({ page, context }) => {
  await signInAs(context, await loginAsStreamer());
  await page.goto('/account/settings');
  await page.getByRole('button', { name: '招待コードを作成' }).click();
  await expect(page.locator('tbody code')).toHaveText(/^\S{8,}$/);
});
