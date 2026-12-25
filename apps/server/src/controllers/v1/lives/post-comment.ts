import { JSONSchemaType } from 'ajv';
import { Methods } from 'api-types/api/v1/lives/_liveId@number/comments';
import { comments } from '../../../models';
import { checkRateLimit } from '../../../services/redis/rate-limit';
import { APIRoute, LiveState, UserState } from '../../../utils/types';
import { validateWithType } from '../../../utils/validate';

type Request = Methods['post']['reqBody'];
type Response = Methods['post']['resBody'];

const reqBodySchema: JSONSchemaType<Request> = {
  type: 'object',
  properties: {
    content: {
      type: 'string',
      minLength: 1,
      maxLength: 100
    }
  },
  required: ['content'],
  additionalProperties: false
};

export const postV1LivesComment: APIRoute<
  never,
  never,
  Request,
  Response,
  UserState & LiveState
> = async ctx => {
  if (!validateWithType(reqBodySchema, ctx.request.body)) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  if (
    ctx.state.live.endedAt &&
    new Date(ctx.state.live.endedAt).getTime() < Date.now() - 30 * 1000 &&
    ctx.state.user.id !== ctx.state.live.userId
  ) {
    ctx.status = 403;
    ctx.body = {
      errorCode: 'forbidden',
      message: '配信は終了済みです'
    };
    return;
  }

  const content = ctx.request.body.content.trim();

  if (content.length <= 0) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  if (!(await checkRateLimit(`comment:${ctx.state.user.id}`, 20, 10))) {
    ctx.status = 429;
    ctx.body = {
      errorCode: 'invalid_request',
      message:
        'コメントの間隔が短すぎます。しばらく待ってから投稿してください。'
    };
    return;
  }

  const result = await comments.createViaLocal(
    ctx.state.user,
    ctx.state.live,
    content
  );

  if (!result) {
    ctx.status = 500;
    ctx.body = {
      errorCode: 'internal_server_error'
    };
    return;
  }

  ctx.body = result;
};
