import type { Locator, Page } from '@playwright/test';
import {
  action,
  api,
  control,
  createLive,
  login,
  loginAsStreamer,
  recorded,
  startedLive,
  uniqueName,
  until
} from '../support/helpers.ts';
import {
  DOMAINS,
  expect,
  expectPlaying,
  liveUrl,
  openUserMenu,
  pushAction,
  signInAs,
  test,
  videoSignal
} from '../support/browser.ts';

const post = async (page: Page, text: string) => {
  const input = page.getByPlaceholder(/コメントを投稿/);
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
};

/** コメント本文から、そのコメントのメニューを開く */
const openCommentMenu = (page: Page, text: string) =>
  page
    .locator('div', { has: page.getByText(text, { exact: true }) })
    .filter({ has: page.getByRole('button') })
    .last()
    .getByRole('button')
    .last()
    .click();

const activeTab = (page: Page): Locator =>
  page.locator('[role=tabpanel]:visible');

test('配信を作成し、開始から終了まで操作する', async ({ page, context }) => {
  const streamer = await loginAsStreamer();
  await signInAs(context, streamer);
  await page.goto('/');
  await openUserMenu(page, streamer);
  await page.getByRole('menuitem', { name: '配信を開始' }).click();

  const dialog = page.getByRole('dialog');
  const hashtag = uniqueName('tag');
  await dialog.getByLabel('配信タイトル').fill('はじめての配信');
  await dialog.getByLabel('配信の説明文').fill('説明です');
  await dialog.getByLabel('コメント用ハッシュタグ').fill(hashtag);
  await dialog.getByRole('button', { name: '配信枠を作成' }).click();
  await page.waitForURL(`/@${streamer.slug}/1`);

  await expect(
    page.getByRole('heading', { name: 'はじめての配信' })
  ).toBeVisible();
  await expect(page.getByText('説明です')).toBeVisible();
  await expect(
    page.getByText('現在、配信者がプッシュしていません。')
  ).toBeVisible();
  const start = page.getByRole('button', { name: '配信を開始', exact: true });
  await expect(start).toBeDisabled();

  const { body: found } = await api('GET', `/v1/lives/find/${streamer.slug}/1`);
  const liveId = found.id as number;
  await pushAction(liveId, 'stream:start');
  await expect(start).toBeEnabled();
  await start.click();

  // SNS への告知
  await expect(dialog.getByLabel('投稿文')).toHaveValue(
    new RegExp(`^KnzkLive で配信中！ http.+/@${streamer.slug}/1 #${hashtag}$`)
  );
  await dialog.getByRole('button', { name: '配信を開始＆投稿' }).click();
  await expect(dialog.getByLabel('投稿文')).toHaveCount(0);
  // 閉じた後のカーソル位置に別のポップオーバーが開かないようにする
  await page.mouse.move(0, 0);
  const status = await until(async () =>
    (await recorded(`/host/${DOMAINS.Mastodon}/api/v1/statuses`)).find(r =>
      JSON.stringify(r.body).includes(hashtag)
    )
  );
  expect(status.headers.authorization).toBe(`Bearer token-${streamer.name}`);
  expect(status.body).toMatchObject({ visibility: 'public' });
  await expect(page.getByText(/人が視聴中/)).toBeVisible();

  // 配信中の編集
  await page.getByRole('button', { name: '配信情報を編集' }).click();
  await dialog.getByLabel('配信タイトル').fill('タイトル変更');
  await dialog.getByRole('button', { name: '編集', exact: true }).click();
  await expect(dialog.getByLabel('配信タイトル')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'タイトル変更' })
  ).toBeVisible();

  await page.getByRole('button', { name: '配信を終了' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '配信を終了' })
    .click();
  await expect(page.getByText('配信者パネル')).toHaveCount(0);
  await expect(page.getByText(/人が生配信で視聴/)).toBeVisible();
  expect((await api('GET', `/v1/lives/${liveId}`)).body.endedAt).toBeTruthy();
});

test('コメントの投稿・受信・削除', async ({ page, context }) => {
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer);
  const viewer = await login();
  await signInAs(context, viewer);
  await page.goto(liveUrl(streamer, live));

  await post(page, '自分のコメント');
  await expect(page.getByText('自分のコメント', { exact: true })).toBeVisible();
  await expect(
    page.getByText(`${viewer.name} display`, { exact: true })
  ).toBeVisible();

  await api('POST', `/v1/lives/${live.id}/comments`, {
    token: streamer.token,
    body: { content: '配信者のコメント' }
  });
  await expect(
    page.getByText('配信者のコメント', { exact: true })
  ).toBeVisible();

  // 他人のコメントは削除できない
  await openCommentMenu(page, '配信者のコメント');
  await expect(
    page.getByRole('menuitem', { name: 'アカウントページ' })
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'コメントを削除' })
  ).toHaveCount(0);
  // メニューは表示の直後にフォーカスを受け取る。それより前の Escape は効かない
  await expect(
    page.getByRole('menuitem', { name: 'アカウントページ' })
  ).toBeFocused();
  await page.keyboard.press('Escape');

  await openCommentMenu(page, '自分のコメント');
  await page.getByRole('menuitem', { name: 'コメントを削除' }).click();
  await expect(page.getByText('自分のコメント', { exact: true })).toHaveCount(
    0
  );
});

test('ハッシュタグ付きの配信では SNS にコメントを投稿する', async ({
  page,
  context
}) => {
  const hashtag = uniqueName('tag');
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer, { hashtag });
  await signInAs(context, await login());
  await page.goto(liveUrl(streamer, live));
  // 同期についての説明が自動で開く
  await expect(
    page.getByText(/あなたのアカウント .+ でコメント/)
  ).toBeVisible();

  await post(page, '連携コメント');
  const status = await until(async () =>
    (await recorded(`/host/${DOMAINS.Mastodon}/api/v1/statuses`)).find(r =>
      JSON.stringify(r.body).includes(hashtag)
    )
  );
  expect(status.body).toEqual({
    status: `連携コメント #${hashtag}`,
    visibility: 'unlisted'
  });

  // 同期を切ると KnzkLive にだけ投稿される
  await page.keyboard.press('Escape');
  await page.locator('form label', { has: page.getByRole('checkbox') }).click();
  await post(page, 'ローカルのみ');
  await expect(page.getByText('ローカルのみ', { exact: true })).toBeVisible();
});

test('未ログインでは閲覧のみできる', async ({ page }) => {
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer);
  await page.goto(liveUrl(streamer, live));
  await expect(
    page.getByPlaceholder('コメントを投稿するにはログインが必要です')
  ).toBeDisabled();
  await expect(page.getByText('配信者パネル')).toHaveCount(0);
});

test('オートモデレーションで非表示にする', async ({ page, context }) => {
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer);
  await pushAction(live.id, 'stream:start');
  const viewer = await login();
  const comment = (content: string, { token } = viewer) =>
    api('POST', `/v1/lives/${live.id}/comments`, {
      token,
      body: { content }
    });
  await signInAs(context, streamer);
  await page.goto(liveUrl(streamer, live));

  await page.getByRole('tab', { name: /モデレーション/ }).click();
  await activeTab(page).getByPlaceholder('テキスト').fill('禁止ワード');
  await activeTab(page).getByRole('button', { name: '追加' }).click();
  await expect(
    activeTab(page).getByRole('cell', { name: '禁止ワード' })
  ).toBeVisible();

  // 映像に重ねて流れるコメント
  const danmaku = page.locator('.box2d');
  // 描画の準備ができるまでに届いたものは流れない
  await expect(async () => {
    await comment('最初のコメント', streamer);
    await expect(danmaku.first()).toHaveText('最初のコメント', {
      timeout: 1000
    });
  }).toPass();

  await comment('これは禁止ワードです');
  await expect(page.getByText('モデレーションにより非表示')).toHaveCount(1);
  await comment('普通のコメント');
  await expect(page.getByText('普通のコメント').last()).toBeVisible();
  await expect(danmaku.filter({ hasText: '普通のコメント' })).toHaveCount(1);
  // 時間がたつと消えるので、待たずに確かめる
  expect(await danmaku.allTextContents()).not.toContain('これは禁止ワードです');

  await openCommentMenu(page, '普通のコメント');
  await page
    .getByRole('menuitem', { name: new RegExp(`^${viewer.name}@.+ を非表示`) })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '非表示', exact: true })
    .click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByText('モデレーションにより非表示')).toHaveCount(2);

  await activeTab(page)
    .getByRole('row', { name: '禁止ワード' })
    .getByRole('button', { name: '削除' })
    .click();
  await expect(
    activeTab(page).getByRole('cell', { name: '禁止ワード' })
  ).toHaveCount(0);
});

test('コメントビューワー', async ({ page, context, browser }) => {
  const streamer = await loginAsStreamer();
  const live = await startedLive(streamer);
  await signInAs(context, streamer);
  await page.goto(liveUrl(streamer, live));
  await page.getByRole('tab', { name: '配信ソフトウェア設定' }).click();
  await page
    .getByRole('button', { name: 'コメントビューワー URL を取得' })
    .click();
  const url = await page.getByLabel('コメントビューワー URL').inputValue();

  // OBS と同じく、ログインしていないブラウザで開く
  const obs = await browser.newPage();
  await obs.goto(url);
  await post(page, 'OBS に出るコメント');
  await expect(obs.getByText('OBS に出るコメント')).toBeVisible();
  expect(
    await obs.evaluate(() => getComputedStyle(document.body).backgroundColor)
  ).toBe('rgba(0, 0, 0, 0)');
  await obs.close();
});

test('配信ソフト用のキーを表示する', async ({ page, context }) => {
  const streamer = await loginAsStreamer();
  const live = await createLive(streamer);
  await signInAs(context, streamer);
  await page.goto(liveUrl(streamer, live));
  await page.getByRole('tab', { name: '配信ソフトウェア設定' }).click();
  await activeTab(page)
    .getByRole('button', { name: /表示|取得/ })
    .first()
    .click();
  await expect
    .poll(async () =>
      activeTab(page)
        .locator('input')
        .evaluateAll(inputs =>
          inputs.map(input => (input as HTMLInputElement).value).join('\n')
        )
    )
    .toMatch(/^rtmp:\/\//m);
});

test.describe('視聴制限', () => {
  test('センシティブな配信は確認してから表示する', async ({ page }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      title: '注意が必要な配信',
      sensitive: true
    });
    await page.goto(liveUrl(streamer, live));
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('注意が必要な配信');
    await expect(
      page.getByRole('heading', { name: '注意が必要な配信' })
    ).toHaveCount(0);
    await dialog.getByRole('button', { name: '観る' }).click();
    await expect(
      page.getByRole('heading', { name: '注意が必要な配信' })
    ).toBeVisible();
  });

  test('フォロワー限定の配信', async ({ page, context }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      title: '限定配信',
      privacy: 'Private',
      config: { isRequiredFollowing: true }
    });
    const heading = page.getByRole('heading', { name: '限定配信' });
    await page.goto(liveUrl(streamer, live));
    await expect(
      page.getByText(/この配信を観る権限がありません/)
    ).toBeVisible();
    await expect(heading).toHaveCount(0);

    const viewer = await login();
    await control('relations', {
      [viewer.name]: { following: true, followed_by: false }
    });
    await signInAs(context, viewer);
    await page.goto(liveUrl(streamer, live));
    await expect(heading).toBeVisible();
    await expect(page.getByText(/ログインが必要 \(/)).toBeVisible();
  });

  test('サーバーのトークンが使えないときはログインし直してもらう', async ({
    page,
    context
  }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      privacy: 'Private',
      config: { isRequiredFollowing: true }
    });
    await signInAs(context, { ...(await login()), name: 'unknown' });
    await page.goto(liveUrl(streamer, live));
    await expect(page.getByText('ログアウトしました')).toBeVisible();
  });
});

test.describe('再生', () => {
  test('FLV と HLS を切り替えて視聴する', async ({ page }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    await pushAction(live.id, 'stream:start');
    await page.goto(liveUrl(streamer, live));
    await expectPlaying(page);

    await page.locator('video').hover();
    await page.getByRole('button', { name: 'ソース画質' }).click();
    await expect(
      page.getByRole('menuitemradio', { name: /FLV-HTTP/ })
    ).toBeChecked();
    await page.getByRole('menuitemradio', { name: /FLV-WS/ }).click();
    await expectPlaying(page);

    await page.locator('video').hover();
    await page.getByRole('button', { name: 'ソース画質' }).click();
    await page.getByRole('menuitemradio', { name: /低画質/ }).click();
    await expect(page.getByRole('button', { name: '低画質' })).toBeVisible();
    await expectPlaying(page);

    // 選んだ再生方式は次回も使われる
    await page.reload();
    await expect(page.getByRole('button', { name: '低画質' })).toBeVisible();
    await expectPlaying(page);
  });

  test('映像が届かない方式は、次の方式に切り替える', async ({ page }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer);
    await pushAction(live.id, 'stream:start');
    // 応答しないまま待たせる
    await page.route('**/streaming/live/**', () => undefined);
    await page.goto(liveUrl(streamer, live));
    await expectPlaying(page);

    await page.locator('video').hover();
    await page.getByRole('button', { name: 'ソース画質' }).click();
    await expect(
      page.getByRole('menuitemradio', { name: /FLV-WS/ })
    ).toBeChecked();

    // 次に開いたときは、また標準の方式から試す
    await page.unroute('**/streaming/live/**');
    await page.reload();
    await expectPlaying(page);
    await page.locator('video').hover();
    await page.getByRole('button', { name: 'ソース画質' }).click();
    await expect(
      page.getByRole('menuitemradio', { name: /FLV-HTTP/ })
    ).toBeChecked();
  });

  test('録画とコメントのリプレイを再生する', async ({ page }) => {
    const streamer = await loginAsStreamer();
    const live = await createLive(streamer, {
      title: '録画配信',
      isRecording: true
    });
    await pushAction(live.id, 'stream:start');
    await action(streamer, live.id, 'publish');
    await api('POST', `/v1/lives/${live.id}/comments`, {
      token: streamer.token,
      body: { content: 'リプレイされるコメント' }
    });
    await new Promise(r => setTimeout(r, 1500));
    await pushAction(live.id, 'stream:stop');
    await action(streamer, live.id, 'end');

    await page.goto(liveUrl(streamer, live));
    await expect(page.getByText(/動画の処理中です/)).toBeVisible();

    await pushAction(live.id, 'record:done', {
      recordingKey: 'recordings/1.mp4',
      fileSize: '1000'
    });
    await videoSignal(live.id, 'record:done', { type: 'hq' });
    await videoSignal(live.id, 'record:done', { cacheSize: '1000' });
    await page.reload();
    await expectPlaying(page);
    await expect(
      page.getByText('リプレイされるコメント').first()
    ).toBeVisible();

    const video = page.locator('video');
    await video.click();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.paused))
      .toBe(true);
  });
});

test('ブラウザのマイクから配信する', async ({ page, context }) => {
  const streamer = await loginAsStreamer();
  const live = await createLive(streamer);
  await signInAs(context, streamer);
  const before = (await control('pushed-bytes')) as number;

  await page.goto(`${liveUrl(streamer, live)}/broadcast-via-browser`);
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: '配信を始める' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^配信を開始/ })
    .click();
  await until(
    async () => ((await control('pushed-bytes')) as number) > before + 1000
  );
  await pushAction(live.id, 'stream:start');
  await expect(page.getByRole('button', { name: 'ミュート' })).toBeVisible();
  await until(
    async () => (await api('GET', `/v1/lives/${live.id}`)).body.startedAt
  );
});

test('別の端末で終了したら、ブラウザからの配信も止まる', async ({
  page,
  context
}) => {
  const streamer = await loginAsStreamer();
  const live = await createLive(streamer);
  await signInAs(context, streamer);
  // マイクが止まったかを確かめるため、取得したトラックを覚えておく
  await page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { micTracks: tracks });
    const devices = navigator.mediaDevices;
    const original = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async constraints => {
      const media = await original(constraints);
      tracks.push(...media.getTracks());
      return media;
    };
  });
  const micStates = () =>
    page.evaluate(() =>
      (window as unknown as { micTracks: MediaStreamTrack[] }).micTracks.map(
        track => track.readyState
      )
    );
  const before = (await control('pushed-bytes')) as number;

  await page.goto(`${liveUrl(streamer, live)}/broadcast-via-browser`);
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: '配信を始める' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^配信を開始/ })
    .click();
  await until(
    async () => ((await control('pushed-bytes')) as number) > before + 1000
  );
  await pushAction(live.id, 'stream:start');
  await expect(page.getByRole('button', { name: 'ミュート' })).toBeVisible();
  await expect.poll(micStates).toEqual(['live']);

  await action(streamer, live.id, 'end');
  await expect(
    page.getByRole('button', { name: '配信は終了しました' })
  ).toBeVisible();
  await expect.poll(micStates).toEqual(['ended']);
});

test.describe('スマートフォン', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('配信の説明はタップで開く', async ({ page }) => {
    const streamer = await loginAsStreamer();
    const live = await startedLive(streamer, {
      title: 'モバイル配信',
      description: '折りたたまれた説明'
    });
    await page.goto(liveUrl(streamer, live));
    const description = page.getByText('折りたたまれた説明');
    // 最初の数秒だけ自動で開き、その後は折りたたまれる
    await expect(description).toBeInViewport();
    await expect(description).not.toBeInViewport();
    await page.getByText('モバイル配信').first().tap();
    await expect(description).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
});
