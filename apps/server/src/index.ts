import './env';
import * as Sentry from '@sentry/node';

// 完了を待たない処理（通知の送信など）の失敗はログに残して続行する
process.on('unhandledRejection', e => {
  console.error('unhandled rejection', e);
});

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    integrations: defaults => [
      // コマンドの引数や Webhook の URL は送らない
      ...defaults.filter(({ name }) => !['Redis', 'NodeFetch'].includes(name)),
      Sentry.captureConsoleIntegration({
        levels: ['error', 'warn']
      })
    ],
    tracesSampleRate: 1.0,
    // v11 からは既定で本文や Cookie まで送られるので、トークンなどが混ざるものは送らない
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false
    }
  });
}

import { app } from './app';

app().catch(async (e: unknown) => {
  // 一部だけ動いている状態にせず、終了して再起動に任せる
  console.error('failed to start', e);
  await Sentry.close(2000);
  process.exit(1);
});
