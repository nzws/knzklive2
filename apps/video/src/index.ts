import Router from '@koa/router';
import Koa from 'koa';
import { bodyParser } from '@koa/bodyparser';
import logger from 'koa-logger';
import { middlewareAuthorizeServer } from './middleware/server-token';
import { apiExternalRecordingPublish } from './controllers/externals/recording/publish';
import { apiExternalRecordingUnPublish } from './controllers/externals/recording/unpublish';
import * as Sentry from '@sentry/node';
import { Action } from './services/action';
import { describeError, withoutQuery } from './utils/redact';

// 完了を待たない処理（通知の送信など）の失敗はログに残して続行する
process.on('unhandledRejection', e => {
  console.error('unhandled rejection', describeError(e));
});

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    integrations: defaults => [
      // 上の unhandledRejection で処理する
      ...defaults.filter(({ name }) => name !== 'OnUnhandledRejection'),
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

const app = new Koa();
app.use(bodyParser());
app.use(
  logger((_, [format, method, url, ...rest]) =>
    console.log(format, method, withoutQuery(url), ...rest)
  )
);

Sentry.setupKoaErrorHandler(app);

const route = new Router();

route.post(
  '/api/externals/v1/recording/publish',
  middlewareAuthorizeServer,
  apiExternalRecordingPublish
);
route.post(
  '/api/externals/v1/recording/unpublish',
  middlewareAuthorizeServer,
  apiExternalRecordingUnPublish
);

app.use(route.routes()).use(route.allowedMethods());

const port = process.env.PORT || 8000;

const server = app.listen(port);
console.log(`Listening on port ${port}`);

process.on('SIGTERM', () => {
  server.close();
  process.exit(0);
});

void Action.checkQuota();
