import { verifyServerToken } from '../utils/server-token';
import { APIRoute } from '../utils/types';

export const middlewareAuthorizeServer: APIRoute<
  never,
  never,
  {
    serverToken?: string;
  }
> = async (ctx, next) => {
  if (!verifyServerToken(ctx.request.body?.serverToken)) {
    ctx.status = 403;
    ctx.body = {
      errorCode: 'forbidden'
    };
    return;
  }

  await next();
};
