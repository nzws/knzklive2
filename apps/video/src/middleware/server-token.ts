import { Middleware } from 'koa';
import { verifyServerToken } from '../utils/server-token';

export const middlewareAuthorizeServer: Middleware = async (ctx, next) => {
  const token = (ctx.request.body as Record<string, unknown>)?.serverToken;

  if (!verifyServerToken(token)) {
    ctx.status = 403;
    ctx.body = {
      errorCode: 'forbidden'
    };
    return;
  }

  await next();
};
