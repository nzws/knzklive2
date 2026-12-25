import { AuthMycroblog } from '../../../../services/auth-providers/mycroblog';
import type { APIRoute } from '../../../../utils/types';

export const v1AuthMycroblogClient: APIRoute<'domain'> = ctx => {
  let provider: AuthMycroblog;
  try {
    provider = new AuthMycroblog(ctx.params.domain || '');
  } catch {
    ctx.status = 404;
    ctx.body = {
      errorCode: 'not_found'
    };
    return;
  }

  ctx.body = provider.getClientMetadata();
};
