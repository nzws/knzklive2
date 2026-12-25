import Router from '@koa/router';
import type { Context, Middleware } from 'koa';
import Multer from '@koa/multer';
import { getV1TenantsOnce } from './controllers/v1/tenants/get-once';
import { getV1UsersMe } from './controllers/v1/users/me';
import { middlewareAuthorizeUser } from './middlewares/user-auth';
import { v1AuthMastodonCallback } from './controllers/v1/auth/mastodon/callback';
import { v1AuthMastodonLogin } from './controllers/v1/auth/mastodon/login';
import { v1AuthMastodonToken } from './controllers/v1/auth/mastodon/token';
import { v1AuthMastodonRefresh } from './controllers/v1/auth/mastodon/refresh';
import { v1AuthMastodonRevoke } from './controllers/v1/auth/mastodon/revoke';
import { middlewareLive } from './middlewares/live';
import { middlewareTenant } from './middlewares/tenant';
import { getV1LivesExplore } from './controllers/v1/lives/explore';
import { getV1UsersOnce } from './controllers/v1/users/get';
import { getV1LivesFindById } from './controllers/v1/lives/find-by-id';
import { middlewareMyStream } from './middlewares/stream';
import { getV1InternalsEdgeJwt } from './controllers/v1/internals/edge/jwt';
import { getV1LivesUrl } from './controllers/v1/lives/get-url';
import { getV1StreamsUrl } from './controllers/v1/streams/get-url';
import { postV1LivesComment } from './controllers/v1/lives/post-comment';
import { getV1Streams } from './controllers/v1/streams/get';
import { postV1Streams } from './controllers/v1/streams/create';
import { patchV1Streams } from './controllers/v1/streams/patch';
import { postV1StreamsAction } from './controllers/v1/streams/action';
import { getV1LivesComment } from './controllers/v1/lives/get-comment';
import { deleteV1LivesComment } from './controllers/v1/lives/delete-comment';
import { getV1TenantsMe } from './controllers/v1/tenants/get-me';
import { getV1About } from './controllers/v1/about';
import { getV1Lives } from './controllers/v1/lives/get';
import { middlewareMyTenant } from './middlewares/my-tenant';
import { postV1InternalsPushCheckToken } from './controllers/v1/internals/push/check-token';
import { getV1LivesCount } from './controllers/v1/lives/get-count';
import { getV1TenantsMeOnce } from './controllers/v1/tenants/get-me-once';
import { patchV1Tenants } from './controllers/v1/tenants/patch';
import { middlewareAuthorizeServer } from './middlewares/server-token';
import { postV1InternalsPushAction } from './controllers/v1/internals/push/action';
import { getV1StreamsCommentViewerUrl } from './controllers/v1/streams/get-comment-viewer-url';
import { postV1StreamsThumbnail } from './controllers/v1/streams/post-thumbnail';
import { getV1InternalsWebInternalJwt } from './controllers/v1/internals/web-internal/jwt';
import { getV1TenantsLives } from './controllers/v1/tenants/get-lives';
import { v1AuthMisskeyLogin } from './controllers/v1/auth/misskey/login';
import { v1AuthMisskeyClient } from './controllers/v1/auth/misskey/client';
import { v1AuthMisskeyCallback } from './controllers/v1/auth/misskey/callback';
import { v1AuthMisskeyToken } from './controllers/v1/auth/misskey/token';
import { v1AuthMisskeyRefresh } from './controllers/v1/auth/misskey/refresh';
import { v1AuthMisskeyRevoke } from './controllers/v1/auth/misskey/revoke';
import { getV1AuthServer } from './controllers/v1/auth/server';
import { v1AuthMycroblogLogin } from './controllers/v1/auth/mycroblog/login';
import { v1AuthMycroblogClient } from './controllers/v1/auth/mycroblog/client';
import { v1AuthMycroblogCallback } from './controllers/v1/auth/mycroblog/callback';
import { v1AuthMycroblogToken } from './controllers/v1/auth/mycroblog/token';
import { v1AuthMycroblogRefresh } from './controllers/v1/auth/mycroblog/refresh';
import { v1AuthMycroblogRevoke } from './controllers/v1/auth/mycroblog/revoke';
import { v1AuthMycroblogStatuses } from './controllers/v1/auth/mycroblog/statuses';
import { getV1InvitesGetList } from './controllers/v1/invites/get-list';
import { postV1Invites } from './controllers/v1/invites/create';
import { postV1Tenants } from './controllers/v1/tenants/create';
import { getV1TenantsAutoMod } from './controllers/v1/tenants/get-auto-mod';
import { postV1TenantsAutoMod } from './controllers/v1/tenants/create-auto-mod';
import { deleteV1TenantsAutoMod } from './controllers/v1/tenants/delete-auto-mod';
import { postV1LivesCheckRelation } from './controllers/v1/lives/check-relation';
import { postV1InternalsVideoCheckOutdated } from './controllers/v1/internals/video/check-outdated';
import { postV1InternalsVideoSignal } from './controllers/v1/internals/video/signal';
import { getV1Video } from './controllers/v1/videos/get-video';
import { postV1VideoEvent } from './controllers/v1/videos/post-event';
import { postV1StreamsRecording } from './controllers/v1/streams/post-recording';

const multer = Multer({
  limits: {
    fileSize: 1024 * 1024 * 5, // 5MB
    files: 1,
    fields: 5,
    parts: 6,
    fieldSize: 1024
  }
});

// パスごとに params や state の型が異なるので、登録時はハンドラーの型を問わない（中身は APIRoute で検査される）
// oxlint-disable-next-line typescript/no-explicit-any
type Handler = Middleware<any, any, any>;
type TypedRouter = Record<
  'get' | 'post' | 'patch' | 'delete',
  (path: string, ...handlers: Handler[]) => unknown
>;

export const router = (): Router => {
  const router = new Router();
  const route: TypedRouter = router;

  route.get('/', ctx => {
    (ctx as Context).redirect('https://youtu.be/8C7s7BiRxdA');
  });

  route.get('/v1/about', getV1About);

  route.get('/v1/auth/server', getV1AuthServer);

  route.get('/v1/auth/mastodon/login', v1AuthMastodonLogin);
  route.get('/v1/auth/mastodon/callback/:domain', v1AuthMastodonCallback);
  route.post('/v1/auth/mastodon/token', v1AuthMastodonToken);
  route.post('/v1/auth/mastodon/refresh', v1AuthMastodonRefresh);
  route.post('/v1/auth/mastodon/revoke', v1AuthMastodonRevoke);

  route.get('/v1/auth/misskey/login', v1AuthMisskeyLogin);
  route.get('/v1/auth/misskey/client/:domain', v1AuthMisskeyClient);
  route.get('/v1/auth/misskey/callback/:domain', v1AuthMisskeyCallback);
  route.post('/v1/auth/misskey/token', v1AuthMisskeyToken);
  route.post('/v1/auth/misskey/refresh', v1AuthMisskeyRefresh);
  route.post('/v1/auth/misskey/revoke', v1AuthMisskeyRevoke);

  route.get('/v1/auth/mycroblog/login', v1AuthMycroblogLogin);
  route.get('/v1/auth/mycroblog/client/:domain', v1AuthMycroblogClient);
  route.get('/v1/auth/mycroblog/callback/:domain', v1AuthMycroblogCallback);
  route.post('/v1/auth/mycroblog/token', v1AuthMycroblogToken);
  route.post('/v1/auth/mycroblog/refresh', v1AuthMycroblogRefresh);
  route.post('/v1/auth/mycroblog/revoke', v1AuthMycroblogRevoke);
  route.post('/v1/auth/mycroblog/statuses', v1AuthMycroblogStatuses);

  route.get('/v1/tenants/find/:key', getV1TenantsOnce);
  route.get('/v1/tenants/find/:key/lives', getV1TenantsLives);
  route.get('/v1/tenants', middlewareAuthorizeUser, getV1TenantsMe);
  route.post('/v1/tenants', middlewareAuthorizeUser, postV1Tenants);
  route.patch(
    '/v1/tenants/:tenantId',
    middlewareAuthorizeUser,
    middlewareTenant,
    middlewareMyTenant,
    patchV1Tenants
  );
  route.get(
    '/v1/tenants/:tenantId',
    middlewareAuthorizeUser,
    middlewareTenant,
    middlewareMyTenant,
    getV1TenantsMeOnce
  );
  route.get(
    '/v1/tenants/:tenantId/auto-mod',
    middlewareAuthorizeUser,
    middlewareTenant,
    middlewareMyTenant,
    getV1TenantsAutoMod
  );
  route.post(
    '/v1/tenants/:tenantId/auto-mod',
    middlewareAuthorizeUser,
    middlewareTenant,
    middlewareMyTenant,
    postV1TenantsAutoMod
  );
  route.delete(
    '/v1/tenants/:tenantId/auto-mod/:id',
    middlewareAuthorizeUser,
    middlewareTenant,
    middlewareMyTenant,
    deleteV1TenantsAutoMod
  );

  route.get('/v1/users/me', middlewareAuthorizeUser, getV1UsersMe);
  route.get('/v1/users/:userId', getV1UsersOnce);

  route.get('/v1/lives/find/:slug/:liveIdInTenant', getV1LivesFindById);
  route.get('/v1/lives/explore', getV1LivesExplore);
  route.get('/v1/lives/:liveId', middlewareLive, getV1Lives);
  route.get('/v1/lives/:liveId/url', middlewareLive, getV1LivesUrl);
  route.get('/v1/lives/:liveId/count', middlewareLive, getV1LivesCount);
  route.get('/v1/lives/:liveId/comments', getV1LivesComment);
  route.post(
    '/v1/lives/:liveId/comments',
    middlewareAuthorizeUser,
    middlewareLive,
    postV1LivesComment
  );
  route.delete(
    '/v1/lives/:liveId/comments',
    middlewareAuthorizeUser,
    middlewareLive,
    deleteV1LivesComment
  );
  route.post('/v1/lives/:liveId/check-relation', postV1LivesCheckRelation);

  route.get('/v1/videos/:liveId', middlewareLive, getV1Video);
  route.post('/v1/videos/:liveId/event', middlewareLive, postV1VideoEvent);

  route.post('/v1/streams', middlewareAuthorizeUser, postV1Streams);
  route.post(
    '/v1/streams/thumbnail',
    middlewareAuthorizeUser,
    multer.single('file'),
    postV1StreamsThumbnail
  );
  route.get(
    '/v1/streams/:liveId',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    getV1Streams
  );
  route.patch(
    '/v1/streams/:liveId',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    patchV1Streams
  );
  route.get(
    '/v1/streams/:liveId/url',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    getV1StreamsUrl
  );
  route.get(
    '/v1/streams/:liveId/comment-viewer-url',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    getV1StreamsCommentViewerUrl
  );
  route.post(
    '/v1/streams/:liveId/action',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    postV1StreamsAction
  );
  route.post(
    '/v1/streams/:liveId/recording',
    middlewareAuthorizeUser,
    middlewareLive,
    middlewareMyStream,
    postV1StreamsRecording
  );

  route.get('/v1/invites', middlewareAuthorizeUser, getV1InvitesGetList);
  route.post('/v1/invites', middlewareAuthorizeUser, postV1Invites);

  route.get('/v1/internals/edge/jwt', getV1InternalsEdgeJwt);
  route.get('/v1/internals/web-internal/jwt', getV1InternalsWebInternalJwt);
  route.post(
    '/v1/internals/push/check-token',
    middlewareAuthorizeServer,
    postV1InternalsPushCheckToken
  );
  route.post(
    '/v1/internals/push/action',
    middlewareAuthorizeServer,
    postV1InternalsPushAction
  );

  route.post(
    '/v1/internals/video/check-outdated',
    middlewareAuthorizeServer,
    postV1InternalsVideoCheckOutdated
  );
  route.post(
    '/v1/internals/video/signal',
    middlewareAuthorizeServer,
    postV1InternalsVideoSignal
  );

  return router;
};
