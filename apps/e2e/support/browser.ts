import {
  expect,
  test as base,
  type BrowserContext,
  type Page
} from '@playwright/test';
import {
  MASTODON,
  MISSKEY,
  MOCK_URL,
  MYCROBLOG,
  SERVER_TOKEN
} from './config.ts';
import { api, type TestStreamer, type TestUser } from './helpers.ts';

/** ブラウザから *.example.com への通信をモックへ向ける */
export const mockFediverse = (context: BrowserContext) =>
  context.route(/^https:\/\/[a-z]+\.example\.com\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*'
        }
      });
    }
    if (url.pathname.startsWith('/avatars/')) {
      return route.fulfill({ status: 404 });
    }
    const res = await fetch(
      `${MOCK_URL}/host/${url.host}${url.pathname}${url.search}`,
      {
        method: request.method(),
        headers: {
          'Content-Type': 'application/json',
          Authorization: request.headers().authorization || ''
        },
        body: request.postData()
      }
    );
    return route.fulfill({
      status: res.status,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: await res.text()
    });
  });

type Fixtures = {
  /** 予期しない例外を検出するため、全ページのエラーを集める */
  pageErrors: string[];
};

export const test = base.extend<Fixtures>({
  context: async ({ context }, use) => {
    await mockFediverse(context);
    await use(context);
  },
  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on('weberror', e => errors.push(String(e.error())));
      await use(errors);
      // mpegts.js の Worker が、再生を止めた直後に破棄済みのバッファを読むことがある（動作には影響しない）
      expect(
        errors.filter(e => !e.includes('Worker MediaSource attachment'))
      ).toEqual([]);
    },
    { auto: true }
  ]
});
export { expect };

/** ログイン済みの状態でページを開けるようにする */
export const signInAs = (context: BrowserContext, user: TestUser) =>
  context.addInitScript(
    ([name, token, domain]) => {
      if (sessionStorage.getItem('e2e-signed-in')) {
        return;
      }
      sessionStorage.setItem('e2e-signed-in', '1');
      localStorage.setItem('knzklive-token', token);
      localStorage.setItem('knzklive-mastodon-token', `token-${name}`);
      localStorage.setItem('knzklive-mastodon-domain', domain);
    },
    [user.name, user.token, MASTODON]
  );

export const DOMAINS = {
  Mastodon: MASTODON,
  Misskey: MISSKEY,
  Mycroblog: MYCROBLOG
};

/** 配信エージェントからの通知（映像の受信開始・終了、録画） */
export const pushAction = (
  liveId: number,
  action: string,
  body: Record<string, unknown> = {}
) =>
  api('POST', '/v1/internals/push/action', {
    body: { liveId, action, serverToken: SERVER_TOKEN, ...body }
  });

/** 動画変換エージェントからの通知 */
export const videoSignal = (
  liveId: number,
  action: string,
  body: Record<string, unknown> = {}
) =>
  api('POST', '/v1/internals/video/signal', {
    body: { liveId, action, serverToken: SERVER_TOKEN, ...body }
  });

export const liveUrl = (streamer: TestStreamer, live: { idInTenant: number }) =>
  `/@${streamer.slug}/${live.idInTenant}`;

/** Chakra UI の実装に依存しないよう、見た目の文言で操作する */
export const openUserMenu = async (page: Page, user: TestUser) => {
  const menu = page.getByRole('navigation').locator('[aria-haspopup="menu"]');
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(page.getByText(`👋 ${user.name} display 👋`)).toBeVisible();
};

const videoState = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) => ({
    width: v.videoWidth,
    time: v.currentTime
  }));

/** デコードされ、再生位置が進んでいることを確認する */
export const expectPlaying = async (page: Page) => {
  await expect
    .poll(async () => (await videoState(page)).width, { timeout: 20_000 })
    .toBe(320);
  const { time } = await videoState(page);
  await expect
    .poll(async () => (await videoState(page)).time)
    .toBeGreaterThan(time);
};
