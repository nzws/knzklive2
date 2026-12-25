import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/mycroblog/statuses';
import {
  AuthMycroblog,
  ReauthorizationRequiredError
} from '../../../../services/auth-providers/mycroblog';
import { MycroblogSession } from '../../../../services/redis/mycroblog-session';
import { ProviderToken } from '../../../../services/redis/provider-token';
import { checkRateLimit } from '../../../../services/redis/rate-limit';
import type { APIRoute } from '../../../../utils/types';
import { validateWithType } from '../../../../utils/validate';

type Params = Methods['post']['reqBody'];
type Response = Methods['post']['resBody'];

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    domain: {
      type: 'string',
      minLength: 1
    },
    token: {
      type: 'string',
      minLength: 1
    },
    text: {
      type: 'string',
      minLength: 1,
      maxLength: 5000
    },
    visibility: {
      type: 'string',
      enum: ['public', 'unlisted']
    }
  },
  required: ['domain', 'token', 'text', 'visibility'],
  additionalProperties: false
};

const providerToken = new ProviderToken();

/** mycroblog の API はほかのサイトのページから呼べないので、代わりに投稿する */
export const v1AuthMycroblogStatuses: APIRoute<
  never,
  never,
  Params,
  Response
> = async ctx => {
  if (!validateWithType(schema, ctx.request.body)) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }
  const { domain, token, text, visibility } = ctx.request.body;

  const userId = await providerToken.getUserId(domain, token);
  if (!userId) {
    ctx.status = 401;
    ctx.body = {
      errorCode: 'unauthorized'
    };
    return;
  }

  if (!(await checkRateLimit(`mycroblogStatus:${userId}`, 20, 10))) {
    ctx.status = 429;
    ctx.body = {
      errorCode: 'too_many_requests'
    };
    return;
  }

  try {
    const accessToken = await new MycroblogSession(domain).getAccessToken(
      token
    );
    await new AuthMycroblog(domain).createStatus(accessToken, text, visibility);
  } catch (e) {
    if (e instanceof ReauthorizationRequiredError) {
      ctx.status = 401;
      ctx.body = {
        errorCode: 'unauthorized'
      };
      return;
    }
    console.warn(e);

    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_response_from_provider'
    };
    return;
  }

  ctx.body = {
    success: true
  };
};
