import * as Sentry from '@sentry/node';
import Koa from 'koa';
import { bodyParser } from '@koa/bodyparser';
import logger from 'koa-logger';
import cors from '@koa/cors';
import { router } from './router';
import { Streaming } from './streaming';
import { middlewareCatch } from './middlewares/catch';
import { middlewareGetUserId } from './middlewares/user-id';
import { MastodonStreaming } from './streaming/mastodon';
import { createBoard } from './services/queues/_board';
import { initializeQueues } from './services/queues';

export const app = async (): Promise<void> => {
  const app = new Koa();

  app.use(middlewareCatch);
  app.use(bodyParser());
  app.use(
    logger((_, [format, method, url, ...rest]) =>
      // クエリには認可コードなどが含まれる
      console.log(format, method, url.split('?')[0], ...rest)
    )
  );
  app.use(cors());
  app.use(middlewareGetUserId);

  Sentry.setupKoaErrorHandler(app);

  if (process.env.ENABLE_QUEUE_DASHBOARD_YOU_HAVE_TO_PROTECT_IT) {
    app.use(createBoard('/admin/queues').registerPlugin());
  }

  const route = router();

  app.use(route.routes()).use(route.allowedMethods());

  const port = parseInt(process.env.PORT || '8080', 10);

  const server = app.listen(port, '0.0.0.0');
  console.log(`Listening on port ${port}`);

  new Streaming(server);
  const mastodon = new MastodonStreaming();
  await mastodon.prepareHashtag();
  mastodon.connect();

  await initializeQueues();

  process.on('SIGTERM', () => {
    server.close();
    process.exit(0);
  });
};
