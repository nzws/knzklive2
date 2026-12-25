import { AuthMisskey } from '../../../../services/auth-providers/misskey';
import type { APIRoute } from '../../../../utils/types';

export const v1AuthMisskeyClient: APIRoute<'domain'> = ctx => {
  let provider: AuthMisskey;
  try {
    provider = new AuthMisskey(ctx.params.domain || '');
  } catch {
    ctx.status = 404;
    ctx.body = {
      errorCode: 'not_found'
    };
    return;
  }

  ctx.type = 'html';
  ctx.body = provider.getClientPage();
};
